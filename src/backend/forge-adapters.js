// The real Jira client and key-value store, backed by Forge.
//
// Jira calls use asUser(), so every read and write is checked against the
// permissions of the person (or the agent acting for them) who triggered it.
// Handoff can never show or change an issue that user could not.

import { asUser, route } from '@forge/api';
import { kvs, WhereConditions } from '@forge/kvs';
import { ISSUE_FIELDS, HandoffError } from '../core/issue.js';

async function check(res, what) {
  if (res.ok) {
    // Some endpoints (204, or 201 from issueLink) return an empty body.
    const text = await res.text();
    return text ? JSON.parse(text) : {};
  }
  let detail = '';
  try {
    const body = await res.json();
    detail = (body.errorMessages || []).concat(Object.values(body.errors || {})).join(' ');
  } catch (e) {
    /* body was not JSON */
  }
  if (res.status === 404) throw new HandoffError(`${what}: not found, or you do not have permission to see it.`, 404);
  if (res.status === 403 || res.status === 401) throw new HandoffError(`${what}: you do not have permission.`, res.status);
  throw new HandoffError(`${what} failed (${res.status}) ${detail}`.trim(), res.status);
}

export function forgeJira({ siteUrl = '' } = {}) {
  const user = () => asUser();
  return {
    siteUrl,
    async getIssue(key) {
      const fields = ISSUE_FIELDS.join(',');
      const res = await user().requestJira(route`/rest/api/3/issue/${key}?fields=${fields}`, { headers: { Accept: 'application/json' } });
      return check(res, `Reading ${key}`);
    },
    async search(jql, max = 40) {
      const res = await user().requestJira(route`/rest/api/3/search/jql`, {
        method: 'POST',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify({ jql, maxResults: max, fields: ISSUE_FIELDS }),
      });
      const body = await check(res, 'Searching issues');
      return body.issues || [];
    },
    async addComment(key, adf) {
      const res = await user().requestJira(route`/rest/api/3/issue/${key}/comment`, {
        method: 'POST',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify({ body: adf }),
      });
      return check(res, `Commenting on ${key}`);
    },
    async updateDescription(key, adf) {
      const res = await user().requestJira(route`/rest/api/3/issue/${key}`, {
        method: 'PUT',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify({ fields: { description: adf } }),
      });
      return check(res, `Updating ${key}`);
    },
    async assign(key, accountId) {
      const res = await user().requestJira(route`/rest/api/3/issue/${key}/assignee`, {
        method: 'PUT',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify({ accountId }),
      });
      return check(res, `Assigning ${key}`);
    },
    async issueTypes(projectKey) {
      const res = await user().requestJira(route`/rest/api/3/issue/createmeta/${projectKey}/issuetypes`, { headers: { Accept: 'application/json' } });
      const body = await check(res, `Reading issue types for ${projectKey}`);
      return (body.issueTypes || body.values || []).map((t) => ({ id: t.id, name: t.name, subtask: !!t.subtask }));
    },
    async createIssue(fields) {
      const res = await user().requestJira(route`/rest/api/3/issue`, {
        method: 'POST',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify({ fields }),
      });
      return check(res, 'Creating an issue');
    },
    async setPriority(key, name) {
      const res = await user().requestJira(route`/rest/api/3/issue/${key}`, {
        method: 'PUT',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify({ fields: { priority: { name } } }),
      });
      return check(res, `Setting priority on ${key}`);
    },
    // `blocker` blocks `blocked`. Checked on a live site: when creating a link,
    // Jira treats inwardIssue as the one that "blocks" and outwardIssue as the
    // one that "is blocked by" (the reverse of how GET shows it).
    async linkBlocks(blocker, blocked) {
      const res = await user().requestJira(route`/rest/api/3/issueLink`, {
        method: 'POST',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: { name: 'Blocks' }, inwardIssue: { key: blocker }, outwardIssue: { key: blocked } }),
      });
      return check(res, `Linking ${blocker} to ${blocked}`);
    },
    async startProgress(key) {
      const res = await user().requestJira(route`/rest/api/3/issue/${key}/transitions`, { headers: { Accept: 'application/json' } });
      const body = await check(res, `Reading transitions for ${key}`);
      const t = (body.transitions || []).find((x) => x.to && x.to.statusCategory && x.to.statusCategory.key === 'indeterminate');
      if (!t) return {};
      const res2 = await user().requestJira(route`/rest/api/3/issue/${key}/transitions`, {
        method: 'POST',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify({ transition: { id: t.id } }),
      });
      return check(res2, `Moving ${key} to in progress`);
    },
    async myself() {
      const res = await user().requestJira(route`/rest/api/3/myself`, { headers: { Accept: 'application/json' } });
      return check(res, 'Reading your profile');
    },
  };
}

export function forgeStore() {
  return {
    get: (key) => kvs.get(key),
    set: (key, value) => kvs.set(key, value),
    delete: (key) => kvs.delete(key),
    async list(prefix) {
      const out = [];
      let cursor;
      // Page through every key with this prefix (decision logs stay small).
      for (let page = 0; page < 50; page++) {
        let q = kvs.query().where('key', WhereConditions.beginsWith(prefix)).limit(100);
        if (cursor) q = q.cursor(cursor);
        const res = await q.getMany();
        out.push(...(res.results || []));
        cursor = res.nextCursor;
        if (!cursor) break;
      }
      return out;
    },
  };
}

// The site URL is only used to build links in briefs. Actions get it from
// the payload context; UI resolvers get it from the request context.
export function siteUrlFrom(context) {
  if (!context) return '';
  const url = context.siteUrl || (context.jira && context.jira.url) || '';
  const m = String(url).match(/^https:\/\/[^/]+/);
  return m ? m[0] : '';
}
