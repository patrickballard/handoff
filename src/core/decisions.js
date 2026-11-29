// The decision log: what the team decided, why, and when to look at it again.
//
// Decisions are small records. This module validates them, finds the ones
// relevant to a piece of work (plain keyword scoring, no LLM), and spots work
// that looks like it goes against a decision ("we decided not to use X" and
// the issue says "use X").

import { HandoffError } from './issue.js';

export const STATUSES = ['active', 'superseded', 'revisit'];

const STOP = new Set(
  `a an and are as at be been but by can could did do does doing done for from had has have having he her here his how i if in into is it its
  just me more most my no nor not now of off on once only or other our out over own same she should so some such than that the their them then
  there these they this those through to too under until up very was we were what when where which while who why will with would you your
  use using used make made new add added need needs want wants also all any each get got via per etc issue task story bug ticket`
    .split(/\s+/)
    .filter(Boolean),
);

export function tokenize(text) {
  return (String(text || '').toLowerCase().match(/[a-z0-9][a-z0-9+#.-]*[a-z0-9+#]|[a-z0-9]/g) || [])
    .map(stem)
    .filter((t) => t.length > 1 && !STOP.has(t));
}

// A very small stemmer: enough to match "caches"/"caching"/"cached" -> "cach".
function stem(t) {
  if (t.length <= 4 || /\d/.test(t)) return t;
  if (/ies$/.test(t)) return t.slice(0, -3) + 'y';
  if (/(ches|shes|sses|xes|zes)$/.test(t)) return t.slice(0, -2);
  if (/ing$/.test(t)) return t.slice(0, -3);
  if (/ed$/.test(t)) return t.slice(0, -2);
  if (/[^s]s$/.test(t)) return t.slice(0, -1);
  return t;
}

function slug(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40);
}

const MAX = { title: 120, decision: 1500, rationale: 2000, tag: 30 };

// Fields older versions stored that identify a person. Handoff no longer
// keeps any personal data, so these are stripped whenever a record is read.
export const PERSONAL_FIELDS = ['decidedBy', 'decidedByAccountId'];

export function withoutPersonalData(d) {
  if (!d) return d;
  const out = { ...d };
  PERSONAL_FIELDS.forEach((f) => delete out[f]);
  return out;
}

export function hasPersonalData(d) {
  return !!d && PERSONAL_FIELDS.some((f) => f in d);
}

/**
 * Validate input from a form or an agent and build a decision record.
 * The record deliberately stores no author: no name and no account ID.
 */
export function newDecision(input, { now = new Date(), random = Math.random } = {}) {
  const title = String((input && input.title) || '').trim();
  const decision = String((input && input.decision) || '').trim();
  if (title.length < 3) throw new HandoffError('A decision needs a short title (at least 3 characters).');
  if (decision.length < 3) throw new HandoffError('Say what was decided.');
  const tags = parseTags(input.tags);
  let revisitBy = null;
  if (input.revisitBy) {
    const d = new Date(input.revisitBy);
    if (Number.isNaN(d.getTime())) throw new HandoffError('revisitBy must be a date like 2027-03-01.');
    revisitBy = d.toISOString().slice(0, 10);
  }
  const id = `${slug(title) || 'decision'}-${Math.floor(random() * 36 ** 4).toString(36).padStart(4, '0')}`;
  return {
    id,
    title: title.slice(0, MAX.title),
    decision: decision.slice(0, MAX.decision),
    rationale: String(input.rationale || '').trim().slice(0, MAX.rationale),
    tags,
    status: 'active',
    links: [],
    decidedAt: now.toISOString().slice(0, 10),
    revisitBy,
    supersededBy: null,
    source: input.source ? String(input.source).slice(0, 300) : null,
  };
}

export function parseTags(tags) {
  const list = Array.isArray(tags) ? tags : String(tags || '').split(/[,;\s]+/);
  return [...new Set(list.map((t) => String(t).trim().toLowerCase().replace(/^#/, '')).filter(Boolean))]
    .map((t) => t.slice(0, MAX.tag))
    .slice(0, 10);
}

/** Is a decision past its revisit date? */
export function isDueForReview(d, now = new Date()) {
  return !!(d.revisitBy && d.status === 'active' && d.revisitBy <= now.toISOString().slice(0, 10));
}

// Words too common in decision titles to mean anything on their own.
const WEAK = new Set(['must', 'come', 'every', 'only', 'always', 'team', 'never', 'from', 'one', 'way', 'thing', 'stuff', 'work', 'fix', 'people', 'user', 'customer', 'page', 'data', 'exist', 'existing']);

// A decision's key terms are its title words and tags. Its body terms are the
// words of the decision itself. The rationale is not matched: it is full of
// incidental words ("bundle", "people") that cause false hits.
function termsOf(d) {
  const key = new Set([...tokenize(d.title), ...d.tags.map((t) => stem(t.toLowerCase()))].filter((t) => !WEAK.has(t)));
  const body = new Set(tokenize(d.decision).filter((t) => !WEAK.has(t) && !key.has(t)));
  return { key, body };
}

/**
 * Rank decisions against some text.
 *
 * mode "issue": the text is a whole issue. A decision counts as related when
 *   the issue hits at least two of its key terms, or one key term plus two
 *   body terms. Long issues mention lots of words, so one shared word is not
 *   enough.
 * mode "query": the text is a short search from a person or an agent. One key
 *   term, or two body terms, is enough.
 *
 * Decisions the text clashes with are always returned, first.
 * Returns [{ decision, score, matched, conflict, dueForReview }].
 */
export function rankDecisions(text, decisions, { limit = 5, mode = 'issue', includeSuperseded = false, now = new Date() } = {}) {
  const pool = decisions.filter((d) => includeSuperseded || d.status !== 'superseded');
  if (!pool.length) return [];
  const q = new Set(tokenize(text));
  if (!q.size) return [];
  const terms = pool.map(termsOf);
  // Rarer terms across the log count for more.
  const df = new Map();
  terms.forEach(({ key, body }) => new Set([...key, ...body]).forEach((t) => df.set(t, (df.get(t) || 0) + 1)));
  const N = pool.length;
  const idf = (t) => Math.log(1 + N / (df.get(t) || 1));
  const results = pool.map((d, i) => {
    const { key, body } = terms[i];
    // A key term every decision shares (say, a "checkout" tag on all of them)
    // tells us nothing, so it only counts as a body term.
    const shared = (t) => N >= 3 && df.get(t) === N;
    const keyHits = [...key].filter((t) => q.has(t) && !shared(t));
    const bodyHits = [...body, ...[...key].filter(shared)].filter((t) => q.has(t));
    const related =
      mode === 'query'
        ? keyHits.length >= 1 || bodyHits.length >= Math.min(2, q.size)
        : keyHits.length >= 2 || (keyHits.length >= 1 && bodyHits.length >= 2);
    const s = keyHits.reduce((a, t) => a + 2 * idf(t), 0) + bodyHits.reduce((a, t) => a + idf(t), 0);
    const conflict = findConflict(d, text);
    return {
      decision: d,
      related,
      score: Math.round((s / (s + 4)) * 100) / 100,
      matched: [...keyHits, ...bodyHits],
      conflict,
      dueForReview: isDueForReview(d, now),
    };
  });
  return results
    .filter((r) => r.related || r.conflict)
    .sort((a, b) => (b.conflict ? 1 : 0) - (a.conflict ? 1 : 0) || b.score - a.score)
    .slice(0, limit)
    .map(({ related, ...r }) => r);
}

// Phrases that mark something the team decided against.
const AGAINST = [
  /\b(?:do not|don't|never|avoid|stop|no longer|won't|will not|we will not|not to)\s+(?:use|using|add|adding|introduce|introducing|build|building|call|calling|depend on|rely on)\s+([a-z0-9][\w.+#-]*(?:\s+[a-z0-9][\w.+#-]*){0,2})/gi,
  /\binstead of\s+([a-z0-9][\w.+#-]*(?:\s+[a-z0-9][\w.+#-]*){0,1})/gi,
  /\b(?:rejected|dropped|removed|banned|deprecated)\s+([a-z0-9][\w.+#-]*(?:\s+[a-z0-9][\w.+#-]*){0,1})/gi,
  /\bno\s+([a-z0-9][\w.+#-]*)\s+(?:in|for|on)\b/gi,
];

/** Terms the decision rules out, e.g. "Redux", "moment.js". */
export function forbiddenTerms(d) {
  const text = `${d.title}. ${d.decision}`;
  const out = new Set();
  for (const re of AGAINST) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(text))) {
      const phrase = m[1].toLowerCase().replace(/[.,;:]+$/, '');
      // Keep the first meaningful word of the phrase (e.g. "redux" from "redux for state").
      const first = tokenize(phrase)[0];
      if (first && first.length > 2) out.add(first);
    }
  }
  return [...out];
}

/** If `text` mentions something decision `d` rules out, say what. */
export function findConflict(d, text) {
  if (d.status === 'superseded') return null;
  const toks = new Set(tokenize(text));
  // Text that itself says "don't use X" is agreeing with the decision, not breaking it.
  for (const term of forbiddenTerms(d)) {
    if (!toks.has(term)) continue;
    const agrees = new RegExp(`\\b(?:not|never|avoid|without|instead of|remove|replace|drop)\\b[^.\\n]{0,40}\\b${escapeRe(term)}`, 'i').test(text);
    if (!agrees) return { term, message: `Mentions "${term}", but the team decided: ${d.decision}` };
  }
  return null;
}

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Short one-line form used in briefs and tool output. */
export function decisionLine(d) {
  const why = d.rationale ? ` Why: ${d.rationale}` : '';
  return `${d.title}: ${d.decision}${why}${d.decidedAt ? ` (decided ${d.decidedAt})` : ''}`;
}
