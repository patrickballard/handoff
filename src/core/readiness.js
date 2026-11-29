// The readiness check: could a coding agent (or a new teammate) pick this
// issue up and finish it without coming back with questions?
//
// Every check is a plain rule over the issue text and fields. Nothing here
// calls an LLM, so the score is fast, free and gives the same answer every
// time, and each failed check names one concrete fix.

const VAGUE_SUMMARIES = [
  /^fix( (it|this|bug|issue|stuff))?$/i,
  /^(update|change|improve|cleanup|clean up|refactor|tweak|misc|todo|tbd|wip)( \w+)?$/i,
  /^(bug|issue|problem|task|story|feature)$/i,
  /^(look into|investigate|check)( (this|it))?$/i,
];

const AC_INLINE = /\b(acceptance criteria|definition of done|done when|AC)\s*[:\-]/i;
const GWT = /\bgiven\b[\s\S]{0,200}\bwhen\b[\s\S]{0,200}\bthen\b/i;
const REPRO = /\b(steps to reproduce|repro(duction)? steps|to reproduce|how to reproduce|str)\b/i;
const EXPECTED = /\bexpected( result| behaviou?r)?\b/i;
const ACTUAL = /\b(actual( result| behaviou?r)?|instead|currently)\b/i;
const SCOPE = /\b(out of scope|not in scope|non-goals?|won'?t do|not included|scope)\b/i;
const CODE_REF = /(`[^`]+`|\b[\w-]+\/[\w./-]+\.\w{1,5}\b|\b[\w-]+\.(js|ts|tsx|jsx|py|go|rb|java|kt|cs|rs|php|sql|yml|yaml|json|css)\b|\/api\/[\w/-]+|\bendpoint\b|\bcomponent\b)/i;

function words(text) {
  return (String(text || '').match(/[A-Za-z0-9][A-Za-z0-9'-]*/g) || []).length;
}

// Pull the acceptance-criteria lines out of a description, if there are any.
export function extractAcceptanceCriteria(text) {
  const t = String(text || '');
  const lines = t.split('\n');
  const start = lines.findIndex((l) => /^#{1,6}\s*(acceptance criteria|definition of done|done when|success criteria|requirements)\b/i.test(l.trim()) || /^(acceptance criteria|definition of done|done when|AC)\s*[:\-]?\s*$/i.test(l.trim()));
  if (start >= 0) {
    const out = [];
    for (let i = start + 1; i < lines.length; i++) {
      const l = lines[i].trim();
      if (/^#{1,6}\s/.test(l)) break;
      if (l) out.push(l.replace(/^([-*]|\d+[.)]|\[( |x)\])\s*/i, ''));
    }
    if (out.length) return out;
  }
  // Inline "AC: x; y"
  const inline = t.match(/\b(?:acceptance criteria|definition of done|done when|AC)\s*[:\-]\s*(.+)/i);
  if (inline) return inline[1].split(/;\s*/).map((s) => s.trim()).filter(Boolean);
  // Given / When / Then lines
  const gwt = lines.map((l) => l.trim()).filter((l) => /^(given|when|then|and)\b/i.test(l.replace(/^([-*]|\d+[.)]|\[( |x)\])\s*/i, '')));
  if (gwt.length >= 2) return gwt.map((l) => l.replace(/^([-*]|\d+[.)]|\[( |x)\])\s*/i, ''));
  return [];
}

function hasAcceptanceCriteria(text) {
  if (extractAcceptanceCriteria(text).length > 0) return true;
  return AC_INLINE.test(text) || GWT.test(text);
}

// Remove template lines nobody has filled in yet ("(replace) ..."), then drop
// any heading left with nothing under it, so an untouched template never
// counts as a pass.
export function stripPlaceholders(text) {
  const kept = String(text || '')
    .split('\n')
    .filter((l) => !/\(replace\)/i.test(l));
  const out = [];
  for (let i = 0; i < kept.length; i++) {
    const l = kept[i];
    if (/^#{1,6}\s/.test(l.trim())) {
      let j = i + 1;
      while (j < kept.length && !kept[j].trim()) j++;
      if (j >= kept.length || /^#{1,6}\s/.test(kept[j].trim())) continue;
    }
    out.push(l);
  }
  return out.join('\n');
}

export function hasPlaceholders(text) {
  return /\(replace\)/i.test(String(text || ''));
}

function isBug(issue) {
  return /bug|defect|incident|problem/i.test(issue.issueType || '');
}

// Each check: id, label, weight, applies(issue), pass(issue, ctx), hint, fix.
// `fix` names an action the UI or an agent can take (see service.applyFix).
const CHECKS = [
  {
    id: 'summary',
    label: 'Specific summary',
    weight: 10,
    pass: (i) => words(i.summary) >= 4 && !VAGUE_SUMMARIES.some((re) => re.test(i.summary.trim())),
    hint: 'Say what changes and where, e.g. "Show a retry button when invoice upload fails".',
    fix: 'ask-reporter',
  },
  {
    id: 'description',
    label: 'Describes the problem or goal',
    weight: 15,
    pass: (i) => words(i.descriptionText) >= 25,
    hint: 'Add a few sentences on why this matters and what is wrong today.',
    fix: 'ask-reporter',
  },
  {
    id: 'acceptance',
    label: 'Acceptance criteria',
    weight: 25,
    pass: (i) => hasAcceptanceCriteria(i.descriptionText),
    hint: 'List what must be true when this is done. An agent stops guessing when it knows the finish line.',
    fix: 'add-ac-template',
  },
  {
    id: 'repro',
    label: 'Steps to reproduce, expected vs actual',
    weight: 15,
    applies: isBug,
    pass: (i) => REPRO.test(i.descriptionText) && EXPECTED.test(i.descriptionText) && ACTUAL.test(i.descriptionText),
    hint: 'Bugs need numbered steps plus what you expected and what happened instead.',
    fix: 'add-bug-template',
  },
  {
    id: 'scope',
    label: 'Scope or non-goals',
    weight: 5,
    applies: (i) => !isBug(i),
    pass: (i) => SCOPE.test(i.descriptionText),
    hint: 'One line on what is out of scope stops an agent from "helpfully" rewriting half the app.',
    fix: 'add-scope-template',
  },
  {
    id: 'area',
    label: 'Points to the code or component',
    weight: 10,
    pass: (i) => (i.components || []).length > 0 || CODE_REF.test(i.descriptionText),
    hint: 'Name the component, file, endpoint or screen this touches.',
    fix: 'ask-reporter',
  },
  {
    id: 'decisions',
    label: 'Team decisions checked',
    weight: 10,
    pass: (i, ctx) => (ctx.linkedDecisions || []).length > 0 || !!ctx.noDecisionsConfirmed,
    hint: 'Link the decisions that constrain this work, or confirm none apply.',
    fix: 'review-decisions',
  },
  {
    id: 'owner',
    label: 'Has an owner',
    weight: 5,
    pass: (i) => !!i.assignee,
    hint: 'Someone needs to own it, even if an agent writes the code.',
    fix: 'assign-to-me',
  },
  {
    id: 'blockers',
    label: 'Not blocked',
    weight: 5,
    pass: (i) => !(i.links || []).some((l) => /blocked by|depends on/i.test(l.phrase) && l.statusCategory !== 'done'),
    hint: 'Finish or unlink the blocking issues first.',
    fix: null,
  },
  {
    id: 'conflicts',
    label: 'No clash with team decisions',
    weight: 15,
    pass: (i, ctx) => !(ctx.conflicts || []).length,
    hint: 'This looks like it goes against a team decision. Change the plan, or supersede the decision first.',
    fix: 'review-decisions',
  },
];

export const CHECK_IDS = CHECKS.map((c) => c.id);

export function gradeFor(score) {
  if (score >= 80) return 'Ready';
  if (score >= 55) return 'Almost';
  return 'Not ready';
}

/**
 * Score an issue.
 * @param issue normalized issue (see core/issue.js)
 * @param ctx   { linkedDecisions: Decision[], noDecisionsConfirmed: boolean, conflicts: Conflict[] }
 */
export function scoreReadiness(rawIssue, ctx = {}) {
  const issue = { ...rawIssue, descriptionText: stripPlaceholders(rawIssue.descriptionText) };
  const results = [];
  let total = 0;
  let earned = 0;
  for (const c of CHECKS) {
    if (c.applies && !c.applies(issue)) continue;
    const pass = !!c.pass(issue, ctx);
    total += c.weight;
    if (pass) earned += c.weight;
    results.push({ id: c.id, label: c.label, weight: c.weight, pass, hint: pass ? '' : c.hint, fix: pass ? null : c.fix });
  }
  const score = total ? Math.round((earned / total) * 100) : 0;
  const blockers = (issue.links || []).filter((l) => /blocked by|depends on/i.test(l.phrase) && l.statusCategory !== 'done');
  // An issue that clashes with a team decision is never "Ready", whatever its score.
  const conflicted = (ctx.conflicts || []).length > 0;
  return {
    score,
    grade: conflicted && score >= 80 ? 'Almost' : gradeFor(score),
    checks: results,
    gaps: results.filter((r) => !r.pass),
    acceptanceCriteria: extractAcceptanceCriteria(issue.descriptionText),
    unfilledTemplate: hasPlaceholders(rawIssue.descriptionText),
    blockers: blockers.map((b) => b.key),
  };
}

// Questions to put to the reporter for each failing check.
export function questionsFor(gaps, issue) {
  const q = {
    summary: 'Could the summary say what should change and where?',
    description: 'What is the problem today, and why does it matter?',
    acceptance: 'How will we know this is done? A short list of acceptance criteria would help.',
    repro: 'What are the steps to reproduce, what did you expect, and what happened instead?',
    scope: 'Is anything explicitly out of scope?',
    area: 'Which component, screen, endpoint or file does this touch?',
    decisions: 'Are there earlier team decisions this work must respect?',
    conflicts: 'This seems to go against a team decision. Should the plan change, or should the decision be revisited?',
    owner: 'Who owns this?',
    blockers: `It is blocked by ${(issue && issue.links ? issue.links.filter((l) => /blocked by|depends on/i.test(l.phrase) && l.statusCategory !== 'done').map((l) => l.key).join(', ') : '') || 'another issue'}. Should it wait?`,
  };
  return gaps.map((g) => q[g.id]).filter(Boolean);
}

export const TEMPLATES = {
  'add-ac-template': [
    '## Acceptance criteria',
    '[ ] (replace) The main thing a user can do when this ships',
    '[ ] (replace) An edge case that must be handled',
    '[ ] (replace) How the change is tested',
  ].join('\n'),
  'add-bug-template': [
    '## Steps to reproduce',
    '1. (replace) Go to ...',
    '2. (replace) Click ...',
    '',
    '## Expected',
    '(replace) What should happen',
    '',
    '## Actual',
    '(replace) What happens instead',
  ].join('\n'),
  'add-scope-template': ['## Out of scope', '- (replace) Something this issue will not change'].join('\n'),
};
