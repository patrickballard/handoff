// Handoff's business logic. Every entry point (the issue panel, the project
// page, the Rovo agent and the MCP tools) goes through these functions, so they
// all behave the same way.
//
// The service gets its Jira client and key-value store passed in. In Forge
// they wrap @forge/api and @forge/kvs (see forge-adapters.js). In the tests
// they are in-memory fakes, so the whole flow runs locally without a site.

import { normalizeIssue, cleanIssueKey, HandoffError, isIssueKey } from '../core/issue.js';
import { scoreReadiness, questionsFor, TEMPLATES } from '../core/readiness.js';
import { newDecision, rankDecisions, findConflict, parseTags, isDueForReview, withoutPersonalData, hasPersonalData } from '../core/decisions.js';
import { buildBrief } from '../core/brief.js';
import { textToAdf, appendAdf } from '../core/adf.js';
import { DEMO_ISSUES, DEMO_DECISIONS, SAMPLE_LABEL } from '../demo/data.js';

const DECISION_PREFIX = 'decision:';
const ISSUE_PREFIX = 'issue:';
const PROGRESS_STATUSES = ['started', 'in progress', 'blocked', 'pull request opened', 'ready for review', 'done'];

export function createService({ jira, store, now = () => new Date() }) {
  // ---------------------------------------------------------------- storage
  // Records saved by older versions may still carry an author's name and
  // account ID. Strip them on read and write the clean record back.
  async function scrub(key, d) {
    if (!hasPersonalData(d)) return d;
    const clean = withoutPersonalData(d);
    await store.set(key, clean);
    return clean;
  }
  async function allDecisions() {
    const rows = await store.list(DECISION_PREFIX);
    return Promise.all(rows.map((r) => scrub(r.key, r.value)));
  }
  async function getDecision(id) {
    const key = DECISION_PREFIX + String(id || '').slice(0, 80);
    const d = await store.get(key);
    if (!d) throw new HandoffError(`No decision with id "${id}".`, 404);
    return scrub(key, d);
  }
  async function issueMeta(key) {
    return (await store.get(ISSUE_PREFIX + key)) || { decisionIds: [], noDecisionsConfirmed: false };
  }
  async function saveIssueMeta(key, meta) {
    await store.set(ISSUE_PREFIX + key, meta);
  }

  // ------------------------------------------------------------- analysis
  // Work out which decisions apply to an issue and which ones it clashes with.
  function decisionContext(issue, meta, decisions) {
    const linked = decisions.filter((d) => meta.decisionIds.includes(d.id));
    const text = `${issue.summary}\n${issue.descriptionText}\n${issue.labels.join(' ')} ${issue.components.join(' ')}`;
    const suggested = rankDecisions(text, decisions, { limit: 5, now: now() }).filter((r) => !meta.decisionIds.includes(r.decision.id));
    const conflicts = [...linked.map((d) => ({ decision: d, c: findConflict(d, text) })), ...suggested.map((s) => ({ decision: s.decision, c: s.conflict }))]
      .filter((x) => x.c)
      .map((x) => ({ decision: x.decision, term: x.c.term, message: x.c.message }));
    const readiness = scoreReadiness(issue, { linkedDecisions: linked, noDecisionsConfirmed: meta.noDecisionsConfirmed, conflicts });
    return { linked, suggested, conflicts, readiness };
  }

  async function analyse(issueKey) {
    const key = cleanIssueKey(issueKey);
    const issue = normalizeIssue(await jira.getIssue(key), jira.siteUrl);
    const meta = await issueMeta(key);
    const decisions = await allDecisions();
    return { issue, meta, ...decisionContext(issue, meta, decisions) };
  }

  function briefFrom(a) {
    return buildBrief({
      issue: a.issue,
      readiness: a.readiness,
      linkedDecisions: a.linked,
      suggestedDecisions: a.suggested,
      conflicts: a.conflicts,
    });
  }

  // --------------------------------------------------------- tool handlers
  // These return plain JSON. Rovo and MCP clients get them as the tool result.

  async function getIssueBrief({ issueKey }) {
    const a = await analyse(issueKey);
    return {
      issueKey: a.issue.key,
      url: a.issue.url,
      readiness: { score: a.readiness.score, grade: a.readiness.grade },
      conflicts: a.conflicts.map((c) => c.message),
      brief: briefFrom(a),
    };
  }

  async function checkReadiness({ issueKey }) {
    const a = await analyse(issueKey);
    return {
      issueKey: a.issue.key,
      score: a.readiness.score,
      grade: a.readiness.grade,
      passed: a.readiness.checks.filter((c) => c.pass).map((c) => c.label),
      gaps: a.readiness.gaps.map((g) => ({ check: g.label, hint: g.hint })),
      questionsForReporter: questionsFor(a.readiness.gaps, a.issue),
      unfilledTemplate: a.readiness.unfilledTemplate,
      conflicts: a.conflicts.map((c) => c.message),
    };
  }

  async function searchDecisions({ query, includeSuperseded = false, limit = 8 }) {
    const decisions = await allDecisions();
    const q = String(query || '').trim();
    const n = clampInt(limit, 1, 25, 8);
    if (!q) {
      // No query: newest active decisions first.
      return decisions
        .filter((d) => includeSuperseded || d.status !== 'superseded')
        .sort((a, b) => String(b.decidedAt).localeCompare(String(a.decidedAt)))
        .slice(0, n)
        .map((d) => publicDecision(d, now()));
    }
    return rankDecisions(q, decisions, { limit: n, mode: 'query', includeSuperseded: !!includeSuperseded, now: now() }).map((r) => ({
      ...publicDecision(r.decision, now()),
      relevance: r.score,
      conflictWithQuery: r.conflict ? r.conflict.message : null,
    }));
  }

  async function recordDecision(input) {
    const d = newDecision(input || {}, { now: now() });
    if (input && input.issueKey && isIssueKey(input.issueKey)) {
      const key = cleanIssueKey(input.issueKey);
      await jira.getIssue(key); // checks the issue exists and the caller can see it
      d.links = [key];
      const meta = await issueMeta(key);
      meta.decisionIds = [...new Set([...meta.decisionIds, d.id])];
      await saveIssueMeta(key, meta);
    }
    if (input && input.supersedes) {
      const old = await getDecision(input.supersedes);
      old.status = 'superseded';
      old.supersededBy = d.id;
      await store.set(DECISION_PREFIX + old.id, old);
    }
    await store.set(DECISION_PREFIX + d.id, d);
    return publicDecision(d, now());
  }

  async function updateDecision(id, patch) {
    const d = await getDecision(id);
    if (patch.status && !['active', 'superseded', 'revisit'].includes(patch.status)) throw new HandoffError('Unknown status.');
    const next = {
      ...d,
      ...(patch.title ? { title: String(patch.title).slice(0, 120) } : {}),
      ...(patch.decision ? { decision: String(patch.decision).slice(0, 1500) } : {}),
      ...(patch.rationale !== undefined ? { rationale: String(patch.rationale).slice(0, 2000) } : {}),
      ...(patch.tags !== undefined ? { tags: parseTags(patch.tags) } : {}),
      ...(patch.status ? { status: patch.status } : {}),
      ...(patch.revisitBy !== undefined ? { revisitBy: patch.revisitBy || null } : {}),
    };
    await store.set(DECISION_PREFIX + d.id, next);
    return publicDecision(next, now());
  }

  async function deleteDecision(id) {
    const d = await getDecision(id);
    for (const key of d.links || []) {
      const meta = await issueMeta(key);
      meta.decisionIds = meta.decisionIds.filter((x) => x !== d.id);
      await saveIssueMeta(key, meta);
    }
    await store.delete(DECISION_PREFIX + d.id);
    return { deleted: d.id };
  }

  async function linkDecision({ issueKey, decisionId }) {
    const key = cleanIssueKey(issueKey);
    await jira.getIssue(key);
    const d = await getDecision(decisionId);
    d.links = [...new Set([...(d.links || []), key])];
    await store.set(DECISION_PREFIX + d.id, d);
    const meta = await issueMeta(key);
    meta.decisionIds = [...new Set([...meta.decisionIds, d.id])];
    await saveIssueMeta(key, meta);
    return { issueKey: key, linked: d.id };
  }

  async function unlinkDecision({ issueKey, decisionId }) {
    const key = cleanIssueKey(issueKey);
    const d = await getDecision(decisionId);
    d.links = (d.links || []).filter((k) => k !== key);
    await store.set(DECISION_PREFIX + d.id, d);
    const meta = await issueMeta(key);
    meta.decisionIds = meta.decisionIds.filter((x) => x !== d.id);
    await saveIssueMeta(key, meta);
    return { issueKey: key, unlinked: d.id };
  }

  async function confirmNoDecisions({ issueKey, value = true }) {
    const key = cleanIssueKey(issueKey);
    await jira.getIssue(key);
    const meta = await issueMeta(key);
    meta.noDecisionsConfirmed = !!value;
    await saveIssueMeta(key, meta);
    return { issueKey: key, noDecisionsConfirmed: meta.noDecisionsConfirmed };
  }

  async function postProgress({ issueKey, status, summary, pullRequestUrl, agentName }) {
    const key = cleanIssueKey(issueKey);
    const s = String(status || 'in progress').toLowerCase().trim();
    const st = PROGRESS_STATUSES.includes(s) ? s : 'in progress';
    const text = String(summary || '').trim();
    if (text.length < 3) throw new HandoffError('Say what happened in the summary.');
    const lines = [`Handoff progress: ${st}${agentName ? ` (via ${String(agentName).slice(0, 40)})` : ''}`, '', text.slice(0, 3000)];
    if (pullRequestUrl) {
      const url = String(pullRequestUrl).trim();
      if (!/^https:\/\/[^\s]+$/.test(url)) throw new HandoffError('pullRequestUrl must be an https link.');
      lines.push('', `Pull request: [${url}](${url})`);
    }
    const res = await jira.addComment(key, textToAdf(lines.join('\n')));
    return { issueKey: key, status: st, commentId: res && res.id ? res.id : null, url: jira.siteUrl ? `${jira.siteUrl}/browse/${key}` : '' };
  }

  async function listReadyIssues({ projectKey, limit = 10, includeNotReady = false }) {
    const pk = String(projectKey || '').trim().toUpperCase();
    if (!/^[A-Z][A-Z0-9_]{0,19}$/.test(pk)) throw new HandoffError('projectKey must be a Jira project key like PROJ.');
    const n = clampInt(limit, 1, 30, 10);
    const raws = await jira.search(`project = "${pk}" AND statusCategory = "To Do" ORDER BY priority DESC, created DESC`, 40);
    const decisions = await allDecisions();
    const rows = [];
    for (const raw of raws) {
      const issue = normalizeIssue(raw, jira.siteUrl);
      if (issue.isSubtask) continue;
      const meta = await issueMeta(issue.key);
      const { readiness: r, conflicts } = decisionContext(issue, meta, decisions);
      rows.push({
        issueKey: issue.key,
        summary: issue.summary,
        type: issue.issueType,
        priority: issue.priority,
        assignee: issue.assignee ? issue.assignee.displayName : null,
        score: r.score,
        grade: r.grade,
        topGap: r.gaps[0] ? r.gaps[0].label : null,
        conflict: conflicts[0] ? conflicts[0].message : null,
        url: issue.url,
      });
    }
    rows.sort((a, b) => b.score - a.score);
    const ready = rows.filter((r) => r.grade === 'Ready');
    return {
      projectKey: pk,
      ready: ready.slice(0, n),
      ...(includeNotReady ? { needsWork: rows.filter((r) => r.grade !== 'Ready').slice(0, n) } : { needsWorkCount: rows.length - ready.length }),
    };
  }

  // Apply a one-click fix from the issue panel.
  async function applyFix({ issueKey, fix }, user = {}) {
    const key = cleanIssueKey(issueKey);
    if (TEMPLATES[fix]) {
      const raw = await jira.getIssue(key);
      const current = raw.fields && raw.fields.description;
      await jira.updateDescription(key, appendAdf(current, textToAdf(TEMPLATES[fix])));
      return { issueKey: key, applied: fix };
    }
    if (fix === 'ask-reporter') {
      const a = await analyse(key);
      const qs = questionsFor(a.readiness.gaps, a.issue);
      if (!qs.length) return { issueKey: key, applied: 'nothing to ask' };
      const who = a.issue.reporter ? a.issue.reporter.displayName : 'reporter';
      const text = [`Hi ${who}, before this is picked up (by a person or a coding agent), could you fill in a few gaps?`, '', ...qs.map((q) => `- ${q}`), '', 'Sent from Handoff.'].join('\n');
      await jira.addComment(key, textToAdf(text));
      return { issueKey: key, applied: fix, questions: qs.length };
    }
    if (fix === 'assign-to-me') {
      if (!user.accountId) throw new HandoffError('No user to assign.');
      await jira.assign(key, user.accountId);
      return { issueKey: key, applied: fix };
    }
    throw new HandoffError(`Unknown fix "${fix}".`);
  }

  // Everything the issue panel shows, in one call.
  async function panelData({ issueKey }) {
    const a = await analyse(issueKey);
    return {
      issueKey: a.issue.key,
      readiness: a.readiness,
      linked: a.linked.map((d) => publicDecision(d, now())),
      suggested: a.suggested.map((s) => ({ ...publicDecision(s.decision, now()), relevance: s.score })),
      conflicts: a.conflicts.map((c) => ({ decisionId: c.decision.id, title: c.decision.title, message: c.message })),
      noDecisionsConfirmed: a.meta.noDecisionsConfirmed,
      brief: briefFrom(a),
    };
  }

  async function listDecisions({ includeSuperseded = true } = {}) {
    const all = await allDecisions();
    return all
      .filter((d) => includeSuperseded || d.status !== 'superseded')
      .sort((a, b) => String(b.decidedAt).localeCompare(String(a.decidedAt)))
      .map((d) => publicDecision(d, now()));
  }

  // Create the sample issues and decisions in a project so Handoff can be
  // tried in one click. Issues are labelled "handoff-sample". Running it twice
  // does not duplicate anything.
  async function loadSamples({ projectKey }, user = {}) {
    const pk = String(projectKey || '').trim().toUpperCase();
    if (!/^[A-Z][A-Z0-9_]{0,19}$/.test(pk)) throw new HandoffError('Open this from a project.');
    const existing = await jira.search(`project = "${pk}" AND labels = "${SAMPLE_LABEL}"`, 20);
    if (existing.length) {
      // Already loaded: just make sure the sample "blocked by" link is there.
      const bySummary = Object.fromEntries(existing.map((i) => [i.fields.summary, i]));
      let repaired = 0;
      for (const spec of DEMO_ISSUES.filter((x) => x.blockedBy)) {
        const blocked = bySummary[spec.summary];
        const blocker = bySummary[(DEMO_ISSUES.find((x) => x.ref === spec.blockedBy) || {}).summary];
        if (!blocked || !blocker) continue;
        const linked = (blocked.fields.issuelinks || []).some((l) => (l.inwardIssue && l.inwardIssue.key === blocker.key) || (l.outwardIssue && l.outwardIssue.key === blocker.key));
        if (!linked) {
          await jira.linkBlocks(blocker.key, blocked.key);
          repaired++;
        }
      }
      return { projectKey: pk, created: [], alreadyLoaded: existing.map((i) => i.key), repaired };
    }

    const types = await jira.issueTypes(pk);
    const pick = (want) => {
      const t = types.filter((x) => !x.subtask);
      return t.find((x) => x.name === want) || t.find((x) => x.name === 'Task') || t[0];
    };
    const keys = {};
    for (const spec of DEMO_ISSUES) {
      const type = pick(spec.type);
      if (!type) throw new HandoffError('This project has no issue types Handoff can use.');
      const fields = {
        project: { key: pk },
        issuetype: { id: type.id },
        summary: spec.summary,
        description: textToAdf(spec.description),
        labels: [SAMPLE_LABEL, ...spec.labels],
      };
      const created = await jira.createIssue(fields);
      keys[spec.ref] = created.key;
      // Optional extras: skip quietly if the project does not allow them.
      if (spec.priority) await jira.setPriority(created.key, spec.priority).catch(() => {});
      if (spec.assignToMe && user.accountId) await jira.assign(created.key, user.accountId).catch(() => {});
      if (spec.comment) await jira.addComment(created.key, textToAdf(spec.comment)).catch(() => {});
      if (spec.startProgress) await jira.startProgress(created.key).catch(() => {});
    }
    for (const spec of DEMO_ISSUES) {
      if (spec.blockedBy && keys[spec.blockedBy]) await jira.linkBlocks(keys[spec.blockedBy], keys[spec.ref]).catch(() => {});
    }
    const have = new Set((await allDecisions()).map((d) => d.title));
    let decisions = 0;
    for (const d of DEMO_DECISIONS) {
      if (have.has(d.title)) continue;
      const rec = newDecision({ ...d, source: 'Handoff sample data' }, { now: now() });
      await store.set(DECISION_PREFIX + rec.id, rec);
      decisions++;
    }
    return { projectKey: pk, created: Object.values(keys), decisions };
  }

  return {
    loadSamples,
    getIssueBrief,
    checkReadiness,
    searchDecisions,
    recordDecision,
    updateDecision,
    deleteDecision,
    linkDecision,
    unlinkDecision,
    confirmNoDecisions,
    postProgress,
    listReadyIssues,
    applyFix,
    panelData,
    listDecisions,
  };
}

function publicDecision(d, now) {
  return {
    id: d.id,
    title: d.title,
    decision: d.decision,
    rationale: d.rationale,
    tags: d.tags,
    status: d.status,
    dueForReview: isDueForReview(d, now),
    decidedAt: d.decidedAt,
    revisitBy: d.revisitBy,
    supersededBy: d.supersededBy,
    linkedIssues: d.links || [],
  };
}

function clampInt(v, lo, hi, dflt) {
  const n = Number.parseInt(v, 10);
  if (Number.isNaN(n)) return dflt;
  return Math.max(lo, Math.min(hi, n));
}
