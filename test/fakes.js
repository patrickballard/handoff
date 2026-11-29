// In-memory stand-ins for Jira and Forge storage, plus a small demo project.
// Used by the tests and by scripts/demo.js.

import { textToAdf } from '../src/core/adf.js';

export function memoryStore() {
  const m = new Map();
  return {
    _map: m,
    async get(k) {
      return m.has(k) ? structuredClone(m.get(k)) : undefined;
    },
    async set(k, v) {
      m.set(k, structuredClone(v));
    },
    async delete(k) {
      m.delete(k);
    },
    async list(prefix) {
      return [...m.entries()].filter(([k]) => k.startsWith(prefix)).map(([key, value]) => ({ key, value: structuredClone(value) }));
    },
  };
}

function rawIssue({ key, summary, description, type = 'Story', status = 'To Do', cat = 'new', priority = 'Medium', assignee = null, reporter = 'Priya Shah', labels = [], components = [], links = [], comments = [] }) {
  return {
    id: String(10000 + Number(key.split('-')[1])),
    key,
    fields: {
      summary,
      description: description ? textToAdf(description) : null,
      issuetype: { name: type, subtask: false },
      status: { name: status, statusCategory: { key: cat } },
      priority: { name: priority },
      assignee: assignee ? { accountId: `acc-${assignee}`, displayName: assignee } : null,
      reporter: { accountId: 'acc-reporter', displayName: reporter },
      labels,
      components: components.map((name) => ({ name })),
      issuelinks: links.map((l) => ({
        type: { name: l.type || 'Blocks', inward: 'is blocked by', outward: 'blocks' },
        ...(l.direction === 'outward'
          ? { outwardIssue: { key: l.key, fields: { summary: l.summary || '', status: { statusCategory: { key: l.cat || 'new' } } } } }
          : { inwardIssue: { key: l.key, fields: { summary: l.summary || '', status: { statusCategory: { key: l.cat || 'new' } } } } }),
      })),
      comment: { comments: comments.map((c, i) => ({ id: String(i + 1), author: { displayName: c.author }, created: c.created || '2026-11-20T10:00:00.000+0000', body: textToAdf(c.text) })) },
      created: '2026-11-18T09:00:00.000+0000',
      updated: '2026-11-25T09:00:00.000+0000',
    },
  };
}

export function demoIssues() {
  return [
    rawIssue({
      key: 'SHOP-12',
      summary: 'Let customers retry a failed card payment without losing their basket',
      type: 'Story',
      priority: 'High',
      assignee: 'Sam Lee',
      components: ['checkout'],
      labels: ['payments'],
      description: [
        'When a card payment fails at checkout we send customers back to an empty basket. About 4% of payments fail first time, and most of those customers leave.',
        '',
        'The retry should happen on the payment step itself, in `web/src/checkout/PaymentStep.tsx`, using the existing payments client.',
        '',
        '## Acceptance criteria',
        '- [ ] A failed payment shows the error and a "Try again" button on the same page',
        '- [ ] The basket and delivery details are kept after a failure',
        '- [ ] Retrying uses the same idempotency key so a customer is never charged twice',
        '- [ ] Tests cover a decline followed by a successful retry',
        '',
        '## Out of scope',
        '- Changing payment providers',
        '- Saved cards',
      ]
        .join('\n')
        .replace(/- \[ \] /g, '[ ] '),
      comments: [{ author: 'Priya Shah', text: 'Design for the error state is in Figma, frame "Payment failed v2".' }],
    }),
    rawIssue({
      key: 'SHOP-14',
      summary: 'Fix checkout',
      type: 'Bug',
      priority: 'Highest',
      description: 'Checkout is broken for some people.',
    }),
    rawIssue({
      key: 'SHOP-15',
      summary: 'Add Redux store for the basket so state survives page reloads',
      type: 'Story',
      assignee: 'Alex Kim',
      components: ['checkout'],
      description: [
        'The basket loses its contents when the page reloads. Add a Redux store for basket state and persist it, so customers keep their basket.',
        '',
        '## Acceptance criteria',
        '[ ] Basket survives a full page reload',
        '[ ] Works when logged out',
      ].join('\n'),
    }),
    rawIssue({
      key: 'SHOP-16',
      summary: 'Order confirmation email shows the wrong delivery date for Saturday orders',
      type: 'Bug',
      assignee: 'Sam Lee',
      components: ['email'],
      description: [
        'Orders placed on Saturday show Monday as the delivery date, but they are delivered Tuesday.',
        '',
        '## Steps to reproduce',
        '1. Place an order on a Saturday with standard delivery',
        '2. Open the confirmation email',
        '',
        '## Expected',
        'Delivery date shows Tuesday',
        '',
        '## Actual',
        'Delivery date shows Monday',
      ].join('\n'),
      links: [{ key: 'SHOP-9', summary: 'Move delivery dates to the shipping service', direction: 'inward', cat: 'indeterminate' }],
    }),
  ];
}

export function fakeJira(issues = demoIssues(), siteUrl = 'https://handoff-demo.atlassian.net') {
  const byKey = new Map(issues.map((i) => [i.key, structuredClone(i)]));
  const calls = [];
  return {
    siteUrl,
    calls,
    byKey,
    async getIssue(key) {
      calls.push(['getIssue', key]);
      const i = byKey.get(key);
      if (!i) {
        const e = new Error(`Reading ${key}: not found, or you do not have permission to see it.`);
        e.name = 'HandoffError';
        throw Object.assign(e, { status: 404 });
      }
      return structuredClone(i);
    },
    async search(jql, max) {
      calls.push(['search', jql, max]);
      const pk = (jql.match(/project = "([A-Z0-9_]+)"/) || [])[1];
      const label = (jql.match(/labels = "([^"]+)"/) || [])[1];
      return [...byKey.values()]
        .filter((i) => i.key.startsWith(pk + '-'))
        .filter((i) => (label ? (i.fields.labels || []).includes(label) : i.fields.status.statusCategory.key === 'new'))
        .map((i) => structuredClone(i));
    },
    async addComment(key, adf) {
      calls.push(['addComment', key, adf]);
      const i = byKey.get(key);
      i.fields.comment.comments.push({ id: String(i.fields.comment.comments.length + 1), author: { displayName: 'You' }, created: '2026-11-29T12:00:00.000+0000', body: adf });
      return { id: String(i.fields.comment.comments.length) };
    },
    async updateDescription(key, adf) {
      calls.push(['updateDescription', key, adf]);
      byKey.get(key).fields.description = adf;
      return {};
    },
    async issueTypes() {
      return [{ id: '1', name: 'Story' }, { id: '2', name: 'Bug' }, { id: '3', name: 'Task' }, { id: '4', name: 'Sub-task', subtask: true }];
    },
    async createIssue(fields) {
      calls.push(['createIssue', fields]);
      const pk = fields.project.key;
      const n = 100 + [...byKey.keys()].filter((k) => k.startsWith(pk + '-')).length;
      const key = `${pk}-${n}`;
      const names = { 1: 'Story', 2: 'Bug', 3: 'Task' };
      byKey.set(key, {
        id: String(20000 + n),
        key,
        fields: {
          summary: fields.summary, description: fields.description, issuetype: { name: names[fields.issuetype.id], subtask: false },
          status: { name: 'To Do', statusCategory: { key: 'new' } }, priority: { name: 'Medium' }, assignee: null,
          reporter: { accountId: 'acc-me', displayName: 'You' }, labels: fields.labels || [], components: [], issuelinks: [], comment: { comments: [] },
        },
      });
      return { key, id: String(20000 + n) };
    },
    async setPriority(key, name) {
      byKey.get(key).fields.priority = { name };
    },
    async linkBlocks(blocker, blocked) {
      calls.push(['linkBlocks', blocker, blocked]);
      const a = byKey.get(blocked);
      const b = byKey.get(blocker);
      a.fields.issuelinks.push({ type: { name: 'Blocks', inward: 'is blocked by', outward: 'blocks' }, inwardIssue: { key: blocker, fields: { summary: b.fields.summary, status: b.fields.status } } });
    },
    async startProgress(key) {
      byKey.get(key).fields.status = { name: 'In Progress', statusCategory: { key: 'indeterminate' } };
    },
    async assign(key, accountId) {
      calls.push(['assign', key, accountId]);
      byKey.get(key).fields.assignee = { accountId, displayName: 'You' };
      return {};
    },
  };
}

export { DEMO_DECISIONS } from '../src/demo/data.js';
