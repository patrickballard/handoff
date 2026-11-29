// Run Handoff's tools against a pretend Jira project, with no Atlassian site.
// Shows what a coding agent sees at each step:  npm run demo
import { createService } from '../src/backend/service.js';
import { fakeJira, memoryStore, DEMO_DECISIONS } from '../test/fakes.js';
import { adfToText } from '../src/core/adf.js';

const jira = fakeJira();
const svc = createService({ jira, store: memoryStore() });
for (const d of DEMO_DECISIONS) await svc.recordDecision(d, { displayName: 'Priya Shah' });

const step = (title, value) => {
  console.log(`\n=== ${title}\n`);
  console.log(typeof value === 'string' ? value : JSON.stringify(value, null, 2));
};

step('list-ready-issues { projectKey: "SHOP", includeNotReady: true }', await svc.listReadyIssues({ projectKey: 'SHOP', includeNotReady: true }));
step('check-readiness { issueKey: "SHOP-14" }  (a vague bug)', await svc.checkReadiness({ issueKey: 'SHOP-14' }));
step('get-issue-brief { issueKey: "SHOP-15" }  (clashes with a decision)', (await svc.getIssueBrief({ issueKey: 'SHOP-15' })).brief);
step('get-issue-brief { issueKey: "SHOP-12" }  (ready)', (await svc.getIssueBrief({ issueKey: 'SHOP-12' })).brief);
step('search-decisions { query: "how do we compute delivery dates" }', await svc.searchDecisions({ query: 'how do we compute delivery dates' }));
await svc.postProgress({ issueKey: 'SHOP-12', status: 'pull request opened', summary: 'Retry button on the payment step; basket kept; idempotency key reused.', pullRequestUrl: 'https://github.com/acme/shop/pull/481', agentName: 'Claude Code' });
const comment = jira.calls.filter((c) => c[0] === 'addComment').pop()[2];
step('post-progress -> comment added to SHOP-12', adfToText(comment));
