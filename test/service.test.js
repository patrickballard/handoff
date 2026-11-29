import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createService } from '../src/backend/service.js';
import { adfToText } from '../src/core/adf.js';
import { fakeJira, memoryStore, DEMO_DECISIONS } from './fakes.js';

const NOW = new Date('2026-11-29T12:00:00Z');

async function setup() {
  const jira = fakeJira();
  const store = memoryStore();
  const svc = createService({ jira, store, now: () => NOW });
  const saved = [];
  for (const d of DEMO_DECISIONS) saved.push(await svc.recordDecision(d));
  return { jira, store, svc, saved };
}

test('the agent loop: brief -> work -> progress -> decision', async () => {
  const { jira, svc } = await setup();

  // 1. The agent asks what is ready to pick up.
  const queue = await svc.listReadyIssues({ projectKey: 'SHOP' });
  assert.equal(queue.projectKey, 'SHOP');
  assert.ok(queue.ready.some((r) => r.issueKey === 'SHOP-12'), 'SHOP-12 is ready');
  assert.ok(!queue.ready.some((r) => r.issueKey === 'SHOP-14'), 'SHOP-14 is not ready');
  assert.equal(queue.needsWorkCount, 3);

  // 2. It fetches the brief, which surfaces the idempotency decision.
  const brief = await svc.getIssueBrief({ issueKey: 'shop-12' });
  assert.equal(brief.issueKey, 'SHOP-12');
  assert.match(brief.brief, /Payments must be idempotent/);
  assert.deepEqual(brief.conflicts, []);

  // 3. It posts progress with a PR link; the comment lands on the issue.
  const p = await svc.postProgress({ issueKey: 'SHOP-12', status: 'pull request opened', summary: 'Retry button added; reuses idempotency key.', pullRequestUrl: 'https://github.com/acme/shop/pull/481', agentName: 'Claude Code' });
  assert.equal(p.status, 'pull request opened');
  const comment = jira.calls.filter((c) => c[0] === 'addComment').pop();
  const text = adfToText(comment[2]);
  assert.match(text, /Handoff progress: pull request opened \(via Claude Code\)/);
  assert.match(text, /Pull request: https:\/\/github.com\/acme\/shop\/pull\/481/);

  // 4. It records a decision it made, linked to the issue.
  const d = await svc.recordDecision({ title: 'Retry limit', decision: 'Allow at most 3 payment retries per checkout attempt.', rationale: 'Card networks flag more as suspicious.', tags: 'payments', issueKey: 'SHOP-12' });
  assert.deepEqual(d.linkedIssues, ['SHOP-12']);
  const after = await svc.checkReadiness({ issueKey: 'SHOP-12' });
  assert.equal(after.grade, 'Ready');
  assert.equal(after.score, 100, 'linking a decision completes the last check');
});

test('a conflicting issue gets a stop warning in the brief', async () => {
  const { svc } = await setup();
  const b = await svc.getIssueBrief({ issueKey: 'SHOP-15' });
  assert.equal(b.conflicts.length, 1);
  assert.match(b.conflicts[0], /redux/i);
  assert.match(b.brief, /## Stop: possible conflict/);
  const r = await svc.checkReadiness({ issueKey: 'SHOP-15' });
  assert.equal(r.conflicts.length, 1);
});

test('searchDecisions ranks by relevance and can list newest', async () => {
  const { svc } = await setup();
  const hits = await svc.searchDecisions({ query: 'how should the email work out delivery dates?' });
  assert.equal(hits[0].title, 'Dates come from the shipping service');
  const all = await svc.searchDecisions({ query: '' });
  assert.equal(all.length, 3);
  const none = await svc.searchDecisions({ query: 'kubernetes autoscaling' });
  assert.equal(none.length, 0);
});

test('superseding a decision hides the old one', async () => {
  const { svc, saved } = await setup();
  const redux = saved.find((d) => d.title.startsWith('No Redux'));
  await svc.recordDecision({ title: 'Zustand for client state', decision: 'Use Zustand for new client state.', supersedes: redux.id });
  const hits = await svc.searchDecisions({ query: 'client state redux' });
  assert.ok(!hits.some((h) => h.id === redux.id));
  const withOld = await svc.searchDecisions({ query: 'client state redux', includeSuperseded: true });
  const old = withOld.find((h) => h.id === redux.id);
  assert.equal(old.status, 'superseded');
});

test('link, unlink and confirm-none update readiness', async () => {
  const { svc, saved } = await setup();
  const dates = saved.find((d) => d.title.startsWith('Dates'));
  let r = await svc.checkReadiness({ issueKey: 'SHOP-16' });
  assert.ok(r.gaps.some((g) => g.check === 'Team decisions checked'));
  await svc.linkDecision({ issueKey: 'SHOP-16', decisionId: dates.id });
  r = await svc.checkReadiness({ issueKey: 'SHOP-16' });
  assert.ok(!r.gaps.some((g) => g.check === 'Team decisions checked'));
  await svc.unlinkDecision({ issueKey: 'SHOP-16', decisionId: dates.id });
  await svc.confirmNoDecisions({ issueKey: 'SHOP-16' });
  r = await svc.checkReadiness({ issueKey: 'SHOP-16' });
  assert.ok(!r.gaps.some((g) => g.check === 'Team decisions checked'));
  const panel = await svc.panelData({ issueKey: 'SHOP-16' });
  assert.equal(panel.noDecisionsConfirmed, true);
  assert.ok(panel.suggested.some((s) => s.id === dates.id), 'still suggests the related decision');
});

test('one-click fixes: AC template, ask reporter, assign', async () => {
  const { jira, svc } = await setup();
  await svc.applyFix({ issueKey: 'SHOP-14', fix: 'add-ac-template' });
  const desc = adfToText(jira.byKey.get('SHOP-14').fields.description);
  assert.match(desc, /Checkout is broken/);
  assert.match(desc, /## Acceptance criteria/);
  const ask = await svc.applyFix({ issueKey: 'SHOP-14', fix: 'ask-reporter' });
  assert.ok(ask.questions >= 4);
  const c = adfToText(jira.calls.filter((x) => x[0] === 'addComment').pop()[2]);
  assert.match(c, /Hi Priya Shah/);
  assert.match(c, /steps to reproduce/);
  await svc.applyFix({ issueKey: 'SHOP-14', fix: 'assign-to-me' }, { accountId: 'acc-me' });
  assert.equal(jira.byKey.get('SHOP-14').fields.assignee.accountId, 'acc-me');
  await assert.rejects(() => svc.applyFix({ issueKey: 'SHOP-14', fix: 'rm -rf' }), /Unknown fix/);
});

test('inputs from agents are validated', async () => {
  const { svc } = await setup();
  await assert.rejects(() => svc.getIssueBrief({ issueKey: '../myself' }), /not a Jira issue key/);
  await assert.rejects(() => svc.getIssueBrief({ issueKey: 'NOPE-1' }), /not found/);
  await assert.rejects(() => svc.postProgress({ issueKey: 'SHOP-12', summary: 'Opened PR', pullRequestUrl: 'javascript:alert(1)' }), /https link/);
  await assert.rejects(() => svc.postProgress({ issueKey: 'SHOP-12', summary: '' }), /summary/);
  await assert.rejects(() => svc.listReadyIssues({ projectKey: 'SHOP" OR project = "SECRET' }), /project key/);
  await assert.rejects(() => svc.linkDecision({ issueKey: 'SHOP-12', decisionId: 'missing' }), /No decision/);
  const st = await svc.postProgress({ issueKey: 'SHOP-12', status: 'hacked', summary: 'Started work' });
  assert.equal(st.status, 'in progress', 'unknown statuses fall back');
});

test('deleting a decision removes its issue links', async () => {
  const { svc, saved } = await setup();
  const pay = saved.find((d) => d.title.startsWith('Payments'));
  await svc.linkDecision({ issueKey: 'SHOP-12', decisionId: pay.id });
  await svc.deleteDecision(pay.id);
  const panel = await svc.panelData({ issueKey: 'SHOP-12' });
  assert.equal(panel.linked.length, 0);
  assert.equal((await svc.listDecisions()).length, 2);
});

test('sample data loads once into a fresh project and scores as designed', async () => {
  const jira = fakeJira([]);
  const store = memoryStore();
  const svc = createService({ jira, store, now: () => NOW });
  const res = await svc.loadSamples({ projectKey: 'DEMO' }, { accountId: 'acc-me' });
  assert.equal(res.created.length, 5);
  assert.equal(res.decisions, 3);
  const again = await svc.loadSamples({ projectKey: 'DEMO' }, { accountId: 'acc-me' });
  assert.equal(again.created.length, 0);
  assert.equal(again.alreadyLoaded.length, 5);
  const queue = await svc.listReadyIssues({ projectKey: 'DEMO', includeNotReady: true });
  const byRef = Object.fromEntries([...queue.ready, ...queue.needsWork].map((r) => [r.summary.slice(0, 12), r]));
  assert.equal(byRef['Let customer'].grade, 'Ready');
  assert.equal(byRef['Fix checkout'].grade, 'Not ready');
  assert.ok(byRef['Add Redux st'].conflict, 'the Redux story clashes with a decision');
  assert.equal(queue.ready.length + queue.needsWork.length, 4, 'the in-progress task is not in the To Do queue');
  const dates = [...queue.needsWork].find((r) => r.summary.startsWith('Order confirmation'));
  const check = await svc.checkReadiness({ issueKey: dates.issueKey });
  assert.ok(check.gaps.some((g) => g.check === 'Not blocked'), 'blocked by the shipping task');
});

test('loading samples again restores a missing sample link', async () => {
  const jira = fakeJira([]);
  const svc = createService({ jira, store: memoryStore(), now: () => NOW });
  await svc.loadSamples({ projectKey: 'DEMO' }, { accountId: 'acc-me' });
  const dates = [...jira.byKey.values()].find((i) => i.fields.summary.startsWith('Order confirmation'));
  dates.fields.issuelinks = [];
  const again = await svc.loadSamples({ projectKey: 'DEMO' }, { accountId: 'acc-me' });
  assert.equal(again.repaired, 1);
  assert.equal((await svc.loadSamples({ projectKey: 'DEMO' }, {})).repaired, 0);
});

test('no personal data is stored, and old records are cleaned on read', async () => {
  const { store, svc } = await setup();
  await svc.recordDecision({ title: 'Use Postgres', decision: 'Postgres for everything.' }, { accountId: 'acc-x', displayName: 'Someone' });
  await svc.loadSamples({ projectKey: 'SHOP' }, { accountId: 'acc-me', displayName: 'Paddy' });
  const stored = await store.list('');
  const text = JSON.stringify(stored);
  for (const bad of ['acc-x', 'Someone', 'Paddy', 'acc-priya', 'decidedBy']) assert.ok(!text.includes(bad), `store contains ${bad}`);
  // A record written by an older version gets scrubbed when read.
  await store.set('decision:legacy-0001', { id: 'legacy-0001', title: 'Old one', decision: 'Do the thing.', rationale: '', tags: [], status: 'active', links: [], decidedBy: 'Old Author', decidedByAccountId: 'acc-old', decidedAt: '2026-01-01' });
  const listed = await svc.listDecisions();
  assert.ok(!JSON.stringify(listed).includes('Old Author'));
  assert.ok(!JSON.stringify(await store.list('')).includes('acc-old'), 'scrubbed copy written back');
});
