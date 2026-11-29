// Turn the Jira REST API's issue JSON into the small, flat shape the rest of
// Handoff works with. Keeping this in one place means the readiness checks,
// the brief builder and the tests never have to know Jira's nested format.

import { adfToText } from './adf.js';

export const ISSUE_FIELDS = [
  'summary',
  'description',
  'issuetype',
  'status',
  'priority',
  'assignee',
  'reporter',
  'labels',
  'components',
  'issuelinks',
  'comment',
  'parent',
  'created',
  'updated',
];

const ISSUE_KEY = /^[A-Z][A-Z0-9_]{0,19}-\d{1,9}$/;

export function isIssueKey(value) {
  return typeof value === 'string' && ISSUE_KEY.test(value.trim().toUpperCase());
}

export function cleanIssueKey(value) {
  if (!isIssueKey(value)) {
    throw new HandoffError(`"${String(value).slice(0, 40)}" is not a Jira issue key (expected something like PROJ-123).`);
  }
  return value.trim().toUpperCase();
}

export class HandoffError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.name = 'HandoffError';
    this.status = status;
  }
}

function person(p) {
  if (!p) return null;
  return { accountId: p.accountId || null, displayName: p.displayName || 'Unknown' };
}

export function normalizeIssue(raw, siteUrl = '') {
  const f = (raw && raw.fields) || {};
  const links = (f.issuelinks || []).map((l) => {
    const outward = !!l.outwardIssue;
    const other = l.outwardIssue || l.inwardIssue || {};
    const of = other.fields || {};
    return {
      type: (l.type && l.type.name) || 'Relates',
      // The phrase as Jira shows it from this issue's side, e.g. "is blocked by".
      phrase: outward ? (l.type && l.type.outward) || 'relates to' : (l.type && l.type.inward) || 'relates to',
      direction: outward ? 'outward' : 'inward',
      key: other.key || '',
      summary: of.summary || '',
      statusCategory: (of.status && of.status.statusCategory && of.status.statusCategory.key) || 'new',
    };
  });
  const comments = ((f.comment && f.comment.comments) || []).map((c) => ({
    id: c.id,
    author: (c.author && c.author.displayName) || 'Unknown',
    created: c.created || '',
    text: adfToText(c.body),
  }));
  return {
    key: raw.key,
    id: raw.id,
    url: siteUrl ? `${siteUrl.replace(/\/$/, '')}/browse/${raw.key}` : '',
    summary: f.summary || '',
    descriptionText: adfToText(f.description),
    descriptionAdf: f.description || null,
    issueType: (f.issuetype && f.issuetype.name) || 'Task',
    isSubtask: !!(f.issuetype && f.issuetype.subtask),
    status: (f.status && f.status.name) || '',
    statusCategory: (f.status && f.status.statusCategory && f.status.statusCategory.key) || 'new',
    priority: (f.priority && f.priority.name) || '',
    assignee: person(f.assignee),
    reporter: person(f.reporter),
    labels: f.labels || [],
    components: (f.components || []).map((c) => c.name),
    parent: f.parent ? { key: f.parent.key, summary: (f.parent.fields && f.parent.fields.summary) || '' } : null,
    links,
    comments,
    created: f.created || '',
    updated: f.updated || '',
  };
}
