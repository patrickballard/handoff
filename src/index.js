// Forge entry points.
//
// - The `action` handlers back both the Rovo agent and the Rovo MCP server,
//   so Rovo chat and third-party agents (Claude Code, Cursor, ...) call the
//   exact same code.
// - `resolver` serves the issue panel and the project page UI.

import * as resolverModule from '@forge/resolver';
import { asApp, asUser, route } from '@forge/api';
import { createService } from './backend/service.js';
import { forgeJira, forgeStore, siteUrlFrom } from './backend/forge-adapters.js';
import { HandoffError } from './core/issue.js';

// @forge/resolver is CommonJS. With "type": "module" the bundler can hand us
// the whole module object as the default export, so unwrap it explicitly.
const Resolver = [resolverModule.default, resolverModule.default && resolverModule.default.default, resolverModule].find((x) => typeof x === 'function');

let cachedSiteUrl = '';
async function siteUrl(context) {
  const fromContext = siteUrlFrom(context);
  if (fromContext) return (cachedSiteUrl = fromContext);
  if (cachedSiteUrl) return cachedSiteUrl;
  try {
    const res = await asApp().requestJira(route`/rest/api/3/serverInfo`, { headers: { Accept: 'application/json' } });
    if (res.ok) cachedSiteUrl = ((await res.json()).baseUrl || '').replace(/\/$/, '');
  } catch (e) {
    /* links in briefs are optional */
  }
  return cachedSiteUrl;
}

async function service(context) {
  return createService({ jira: forgeJira({ siteUrl: await siteUrl(context) }), store: forgeStore() });
}

function accountIdOf(context) {
  return (context && ((context.principal && context.principal.accountId) || context.accountId)) || null;
}

// Wrap an action so agents get a clear error message instead of a stack trace.
function action(fn) {
  return async (payload = {}, context = {}) => {
    try {
      const svc = await service(payload.context);
      return await fn(svc, payload, { accountId: accountIdOf(context) });
    } catch (e) {
      console.error('Handoff action failed', e && e.message);
      return { error: e instanceof HandoffError ? e.message : 'Handoff hit an unexpected error. Try again, or check the app logs.' };
    }
  };
}

// Rovo actions may pass the issue key as an input or only in the page context.
function issueKeyFrom(payload) {
  return payload.issueKey || (payload.context && payload.context.jira && payload.context.jira.issueKey) || '';
}

async function displayName(accountId) {
  if (!accountId) return null;
  try {
    const res = await asUser().requestJira(route`/rest/api/3/myself`, { headers: { Accept: 'application/json' } });
    if (res.ok) return (await res.json()).displayName || null;
  } catch (e) {
    /* name is optional */
  }
  return null;
}

export const getIssueBrief = action((svc, p) => svc.getIssueBrief({ issueKey: issueKeyFrom(p) }));
export const checkReadiness = action((svc, p) => svc.checkReadiness({ issueKey: issueKeyFrom(p) }));
export const searchDecisions = action((svc, p) => svc.searchDecisions({ query: p.query, includeSuperseded: p.includeSuperseded, limit: p.limit }));
export const recordDecision = action(async (svc, p, user) =>
  svc.recordDecision(
    { title: p.title, decision: p.decision, rationale: p.rationale, tags: p.tags, revisitBy: p.revisitBy, issueKey: p.issueKey || issueKeyFrom(p), supersedes: p.supersedes, source: p.source },
    { accountId: user.accountId, displayName: await displayName(user.accountId) },
  ),
);
export const postProgress = action((svc, p) =>
  svc.postProgress({ issueKey: issueKeyFrom(p), status: p.status, summary: p.summary, pullRequestUrl: p.pullRequestUrl, agentName: p.agentName }),
);
export const listReadyIssues = action((svc, p) =>
  svc.listReadyIssues({ projectKey: p.projectKey || (p.context && p.context.jira && p.context.jira.projectKey), limit: p.limit, includeNotReady: p.includeNotReady }),
);

// ------------------------------------------------------------------ UI
const resolver = new Resolver();

async function ui(req, fn) {
  try {
    const svc = await service(req.context);
    return { ok: true, data: await fn(svc, req.payload || {}, { accountId: req.context.accountId }) };
  } catch (e) {
    console.error('Handoff resolver failed', e && e.message);
    return { ok: false, error: e instanceof HandoffError ? e.message : 'Something went wrong. Try again.' };
  }
}

const issueKeyOfReq = (req) => (req.context.extension && req.context.extension.issue && req.context.extension.issue.key) || (req.payload && req.payload.issueKey);
const projectKeyOfReq = (req) => (req.context.extension && req.context.extension.project && req.context.extension.project.key) || (req.payload && req.payload.projectKey);

resolver.define('panelData', (req) => ui(req, (svc) => svc.panelData({ issueKey: issueKeyOfReq(req) })));
resolver.define('applyFix', (req) => ui(req, (svc, p, user) => svc.applyFix({ issueKey: issueKeyOfReq(req), fix: p.fix }, user)));
resolver.define('linkDecision', (req) => ui(req, (svc, p) => svc.linkDecision({ issueKey: issueKeyOfReq(req), decisionId: p.decisionId })));
resolver.define('unlinkDecision', (req) => ui(req, (svc, p) => svc.unlinkDecision({ issueKey: issueKeyOfReq(req), decisionId: p.decisionId })));
resolver.define('confirmNoDecisions', (req) => ui(req, (svc, p) => svc.confirmNoDecisions({ issueKey: issueKeyOfReq(req), value: p.value !== false })));
resolver.define('recordDecision', (req) =>
  ui(req, async (svc, p, user) => svc.recordDecision({ ...p, issueKey: p.linkToIssue ? issueKeyOfReq(req) : p.issueKey }, { accountId: user.accountId, displayName: await displayName(user.accountId) })),
);
resolver.define('listDecisions', (req) => ui(req, (svc) => svc.listDecisions({ includeSuperseded: true })));
resolver.define('updateDecision', (req) => ui(req, (svc, p) => svc.updateDecision(p.id, p.patch || {})));
resolver.define('deleteDecision', (req) => ui(req, (svc, p) => svc.deleteDecision(p.id)));
resolver.define('readyQueue', (req) => ui(req, (svc, p) => svc.listReadyIssues({ projectKey: projectKeyOfReq(req), limit: p.limit || 30, includeNotReady: true })));
resolver.define('loadSamples', (req) =>
  ui(req, async (svc, p, user) => svc.loadSamples({ projectKey: projectKeyOfReq(req) }, { accountId: user.accountId, displayName: await displayName(user.accountId) })),
);
resolver.define('appInfo', (req) =>
  ui(req, async () => ({
    // The MCP endpoint is https://mcp.atlassian.com/forge/<appId>, where appId is the UUID in ari:cloud:ecosystem::app/<uuid>.
    appId: String((req.context && req.context.localId) || '').length ? appIdFrom(req.context) : null,
    siteUrl: await siteUrl(req.context),
  })),
);

function appIdFrom(context) {
  // localId looks like ari:cloud:ecosystem::extension/<appId>/<envId>/static/<moduleKey>
  const m = String(context.localId || '').match(/extension\/([0-9a-f-]{36})\//i);
  return m ? m[1] : null;
}

export const handler = resolver.getDefinitions();
