// The agent brief: one markdown document with everything a coding agent
// needs before it writes a line of code. The goal, the finish line, the
// decisions it must respect, the open questions, and how to report back.

import { decisionLine } from './decisions.js';
import { questionsFor } from './readiness.js';

const MAX_COMMENTS = 3;
const MAX_COMMENT_CHARS = 400;
const MAX_DESCRIPTION_CHARS = 4000;

const AC_SECTION = /^#{1,6}\s*(acceptance criteria|definition of done|done when|success criteria|requirements)\b/i;

// The description without its acceptance-criteria section (that goes under
// "Done when"), with its own headings pushed one level down so they sit
// inside "What and why".
export function descriptionForBrief(text) {
  const lines = String(text || '').split('\n');
  const out = [];
  let skipping = false;
  for (const line of lines) {
    const t = line.trim();
    if (/^#{1,6}\s/.test(t)) {
      skipping = AC_SECTION.test(t);
      if (!skipping) out.push('### ' + t.replace(/^#+\s*/, ''));
      continue;
    }
    if (!skipping) out.push(line);
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

function truncate(s, n) {
  s = String(s || '').trim();
  return s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s;
}

export function buildBrief({ issue, readiness, linkedDecisions = [], suggestedDecisions = [], conflicts = [] }) {
  const out = [];
  out.push(`# ${issue.key}: ${issue.summary}`);
  const meta = [
    issue.issueType,
    issue.status && `status ${issue.status}`,
    issue.priority && `priority ${issue.priority}`,
    issue.assignee ? `owner ${issue.assignee.displayName}` : 'no owner',
    `readiness ${readiness.score}/100 (${readiness.grade})`,
  ].filter(Boolean);
  out.push(meta.join(' · '));
  if (issue.url) out.push(issue.url);
  out.push('');

  if (conflicts.length) {
    out.push('## Stop: possible conflict with a team decision');
    conflicts.forEach((c) => out.push(`- ${c.message} (decision "${c.decision.title}", id ${c.decision.id})`));
    out.push('Confirm with the issue owner before going ahead.');
    out.push('');
  }

  out.push('## What and why');
  out.push(truncate(descriptionForBrief(issue.descriptionText), MAX_DESCRIPTION_CHARS) || '(No description. Ask the reporter before starting.)');
  out.push('');

  out.push('## Done when');
  if (readiness.acceptanceCriteria.length) {
    readiness.acceptanceCriteria.forEach((a) => out.push(`- ${a}`));
  } else {
    out.push('- No acceptance criteria written. Do not guess: ask, or propose criteria in a comment first.');
  }
  out.push('');

  out.push('## Team decisions to respect');
  if (linkedDecisions.length) {
    linkedDecisions.forEach((d) => out.push(`- ${decisionLine(d)} [id ${d.id}]`));
  } else {
    out.push('- None linked to this issue.');
  }
  const extra = suggestedDecisions.filter((s) => !linkedDecisions.some((d) => d.id === s.decision.id));
  if (extra.length) {
    out.push('Possibly related (not linked yet, check them):');
    extra.forEach((s) => out.push(`- ${decisionLine(s.decision)} [id ${s.decision.id}]`));
  }
  out.push('');

  const context = [];
  if (issue.parent) context.push(`- Parent: ${issue.parent.key} ${issue.parent.summary}`);
  if (issue.components.length) context.push(`- Components: ${issue.components.join(', ')}`);
  if (issue.labels.length) context.push(`- Labels: ${issue.labels.join(', ')}`);
  issue.links.forEach((l) => context.push(`- ${l.phrase} ${l.key} ${l.summary}${l.statusCategory === 'done' ? ' (done)' : ''}`));
  const recent = issue.comments.slice(-MAX_COMMENTS);
  if (recent.length) {
    context.push('- Recent comments:');
    recent.forEach((c) => context.push(`  - ${c.author} (${String(c.created).slice(0, 10)}): ${truncate(c.text, MAX_COMMENT_CHARS).replace(/\n+/g, ' ')}`));
  }
  if (context.length) {
    out.push('## Context');
    out.push(...context);
    out.push('');
  }

  const questions = questionsFor(readiness.gaps, issue);
  if (questions.length) {
    out.push('## Open questions');
    questions.forEach((q) => out.push(`- ${q}`));
    out.push('');
  }

  out.push('## Reporting back');
  out.push(`- Post progress to ${issue.key} with the post-progress tool when you start, when you open a pull request, and when you finish.`);
  out.push('- If you make a choice the team should remember (a library, a pattern, a trade-off), save it with record-decision.');
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
}
