import { test } from 'node:test';
import assert from 'node:assert/strict';
import { adfToText, textToAdf, appendAdf } from '../src/core/adf.js';
import { normalizeIssue, isIssueKey, cleanIssueKey } from '../src/core/issue.js';
import { scoreReadiness, extractAcceptanceCriteria, stripPlaceholders, TEMPLATES } from '../src/core/readiness.js';
import { newDecision, rankDecisions, findConflict, forbiddenTerms, tokenize, isDueForReview } from '../src/core/decisions.js';
import { buildBrief } from '../src/core/brief.js';
import { demoIssues, DEMO_DECISIONS } from './fakes.js';

const issues = Object.fromEntries(demoIssues().map((r) => [r.key, normalizeIssue(r, 'https://x.atlassian.net')]));
const decisions = DEMO_DECISIONS.map((d, i) => newDecision(d, { random: () => i / 10 }));

test('ADF round trip keeps headings, tasks, bullets, numbers and code', () => {
  const md = '## Acceptance criteria\n[ ] first thing\n[x] done thing\n\n- bullet `code`\n1. step one\n2. step two\nplain [link](https://example.com)';
  const text = adfToText(textToAdf(md));
  assert.match(text, /^## Acceptance criteria/m);
  assert.match(text, /^\[ \] first thing$/m);
  assert.match(text, /^\[x\] done thing$/m);
  assert.match(text, /^- bullet `code`$/m);
  assert.match(text, /^1\. step one$/m);
  assert.match(text, /^2\. step two$/m);
  assert.match(text, /plain link/);
});

test('appendAdf adds to an empty description', () => {
  const doc = appendAdf(null, textToAdf('hello'));
  assert.equal(doc.type, 'doc');
  assert.equal(doc.content.length, 1);
});

test('issue keys are validated', () => {
  assert.ok(isIssueKey('SHOP-12'));
  assert.ok(isIssueKey('shop-12'));
  assert.equal(cleanIssueKey(' shop-12 '), 'SHOP-12');
  assert.ok(!isIssueKey('SHOP'));
  assert.ok(!isIssueKey('../../rest/api/3/myself'));
  assert.throws(() => cleanIssueKey('DROP TABLE'), /not a Jira issue key/);
});

test('a well written story scores Ready once decisions are checked', () => {
  const r = scoreReadiness(issues['SHOP-12'], { linkedDecisions: [decisions[1]] });
  assert.equal(r.grade, 'Ready');
  assert.equal(r.score, 100);
  assert.equal(r.acceptanceCriteria.length, 4);
});

test('the same story without decisions checked loses only that check', () => {
  const r = scoreReadiness(issues['SHOP-12'], {});
  assert.deepEqual(r.gaps.map((g) => g.id), ['decisions']);
  assert.equal(r.score, 90); // 90 of 100 applicable points
});

test('a vague bug scores Not ready with concrete gaps', () => {
  const r = scoreReadiness(issues['SHOP-14'], {});
  assert.equal(r.grade, 'Not ready');
  const ids = r.gaps.map((g) => g.id);
  for (const id of ['summary', 'description', 'acceptance', 'repro', 'area', 'owner']) assert.ok(ids.includes(id), `expected gap ${id}`);
  assert.ok(!ids.includes('scope'), 'scope does not apply to bugs');
  assert.ok(r.gaps.every((g) => g.hint.length > 10));
});

test('an unresolved blocker is a gap; a done blocker is not', () => {
  const blocked = scoreReadiness(issues['SHOP-16'], { noDecisionsConfirmed: true });
  assert.ok(blocked.gaps.some((g) => g.id === 'blockers'));
  assert.deepEqual(blocked.blockers, ['SHOP-9']);
  const doneLinks = { ...issues['SHOP-16'], links: issues['SHOP-16'].links.map((l) => ({ ...l, statusCategory: 'done' })) };
  assert.ok(!scoreReadiness(doneLinks, { noDecisionsConfirmed: true }).gaps.some((g) => g.id === 'blockers'));
});

test('an untouched template never counts as acceptance criteria', () => {
  const withTemplate = { ...issues['SHOP-14'], descriptionText: issues['SHOP-14'].descriptionText + '\n\n' + TEMPLATES['add-ac-template'] };
  const r = scoreReadiness(withTemplate, {});
  assert.equal(r.acceptanceCriteria.length, 0);
  assert.ok(r.gaps.some((g) => g.id === 'acceptance'));
  assert.ok(r.unfilledTemplate);
  // Filling one line in makes it count.
  const filled = { ...withTemplate, descriptionText: withTemplate.descriptionText.replace('(replace) How the change is tested', 'A test reproduces the failure') };
  assert.equal(scoreReadiness(filled, {}).acceptanceCriteria.length, 1);
  const bug = { ...issues['SHOP-14'], descriptionText: TEMPLATES['add-bug-template'] };
  assert.ok(scoreReadiness(bug, {}).gaps.some((g) => g.id === 'repro'));
  assert.equal(stripPlaceholders(TEMPLATES['add-bug-template']).trim(), '');
});

test('acceptance criteria are extracted from inline and Given/When/Then forms', () => {
  assert.deepEqual(extractAcceptanceCriteria('AC: works offline; shows a toast'), ['works offline', 'shows a toast']);
  assert.equal(extractAcceptanceCriteria('Given a user\nWhen they click\nThen it saves').length, 3);
  assert.deepEqual(extractAcceptanceCriteria('just some words'), []);
});

test('newDecision validates and normalises input', () => {
  assert.throws(() => newDecision({ title: 'x', decision: 'y' }), /short title/);
  assert.throws(() => newDecision({ title: 'Good title', decision: '' }), /what was decided/);
  assert.throws(() => newDecision({ title: 'Good title', decision: 'Thing', revisitBy: 'soon' }), /revisitBy/);
  const d = newDecision({ title: 'Use Postgres', decision: 'Postgres for everything', tags: '#DB, storage storage' }, { now: new Date('2026-11-29') });
  assert.deepEqual(d.tags, ['db', 'storage']);
  assert.equal(d.decidedAt, '2026-11-29');
  assert.match(d.id, /^use-postgres-[0-9a-z]{4}$/);
  assert.ok(!('decidedBy' in d) && !('decidedByAccountId' in d), 'no author stored');
});

test('forbidden terms are read from "do not use" style decisions', () => {
  assert.deepEqual(forbiddenTerms(decisions[0]), ['redux']);
  assert.deepEqual(forbiddenTerms(decisions[1]), []);
});

test('work that uses a ruled-out library is flagged as a conflict', () => {
  const text = `${issues['SHOP-15'].summary}\n${issues['SHOP-15'].descriptionText}`;
  const c = findConflict(decisions[0], text);
  assert.ok(c);
  assert.equal(c.term, 'redux');
  // Agreeing with the decision is not a conflict.
  assert.equal(findConflict(decisions[0], 'Remove Redux from the basket and use context instead'), null);
  assert.equal(findConflict(decisions[0], 'Make the basket faster without Redux'), null);
});

test('ranking finds the relevant decision for each issue', () => {
  const rank = (key) => rankDecisions(`${issues[key].summary}\n${issues[key].descriptionText}\n${issues[key].labels.join(' ')} ${issues[key].components.join(' ')}`, decisions);
  assert.equal(rank('SHOP-12')[0].decision.title, 'Payments must be idempotent');
  assert.equal(rank('SHOP-15')[0].decision.title, 'No Redux for client state');
  assert.ok(rank('SHOP-15')[0].conflict);
  assert.equal(rank('SHOP-16')[0].decision.title, 'Dates come from the shipping service');
  assert.deepEqual(rankDecisions('', decisions), []);
  assert.deepEqual(rankDecisions('payments', []), []);
});

test('superseded decisions are hidden unless asked for', () => {
  const old = { ...decisions[0], status: 'superseded' };
  assert.equal(rankDecisions('redux state', [old]).length, 0);
  assert.equal(rankDecisions('redux state', [old], { includeSuperseded: true }).length, 1);
});

test('revisit dates mark decisions due for review', () => {
  assert.ok(isDueForReview({ ...decisions[0], revisitBy: '2026-01-01' }, new Date('2026-11-29')));
  assert.ok(!isDueForReview({ ...decisions[0], revisitBy: '2027-01-01' }, new Date('2026-11-29')));
});

test('tokenize drops stop words and stems plurals', () => {
  assert.deepEqual(tokenize('The payments are failing'), ['payment', 'fail']);
  assert.deepEqual(tokenize('dates date caches caching boxes libraries'), ['date', 'date', 'cach', 'cach', 'box', 'library']);
});

test('the brief has the sections an agent needs', () => {
  const issue = issues['SHOP-15'];
  const r = scoreReadiness(issue, {});
  const text = `${issue.summary}\n${issue.descriptionText}`;
  const suggested = rankDecisions(text, decisions);
  const conflicts = suggested.filter((s) => s.conflict).map((s) => ({ decision: s.decision, term: s.conflict.term, message: s.conflict.message }));
  const brief = buildBrief({ issue, readiness: r, linkedDecisions: [], suggestedDecisions: suggested, conflicts });
  for (const h of ['# SHOP-15:', '## Stop: possible conflict', '## What and why', '## Done when', '## Team decisions to respect', '## Open questions', '## Reporting back']) {
    assert.ok(brief.includes(h), `missing ${h}`);
  }
  assert.match(brief, /Basket survives a full page reload/);
  assert.match(brief, /https:\/\/x\.atlassian\.net\/browse\/SHOP-15/);
});

test('a brief for an issue with no description tells the agent to ask', () => {
  const issue = { ...issues['SHOP-14'], descriptionText: '' };
  const brief = buildBrief({ issue, readiness: scoreReadiness(issue, {}) });
  assert.match(brief, /No description/);
  assert.match(brief, /No acceptance criteria written/);
});

test('the brief moves acceptance criteria out of the description', async () => {
  const { descriptionForBrief } = await import('../src/core/brief.js');
  assert.equal(descriptionForBrief('Intro\n## Acceptance criteria\n[ ] a\n[ ] b\n## Out of scope\n- x'), 'Intro\n### Out of scope\n- x');
  const issue = issues['SHOP-12'];
  const brief = buildBrief({ issue, readiness: scoreReadiness(issue, {}) });
  assert.equal(brief.split('Retrying uses the same idempotency key').length, 2, 'AC appears exactly once');
});
