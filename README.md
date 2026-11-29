# Handoff

Agent-ready Jira issues. Handoff checks whether a coding agent could pick up an issue and finish it, keeps a log of what the team has already decided, and gives Claude Code, Cursor and Rovo the same context through MCP tools.

Built on Atlassian Forge for Codegeist 2026 (Apps for Software Teams).

## The problem

Coding agents are now good at writing code. They are bad at knowing what the team already knows: what "done" means for this ticket, which library was ruled out last spring, who to ask. That context lives in Jira and people's heads. The agent guesses, and someone spends the afternoon undoing it.

## What it does

**Readiness check (Jira issue panel).** Every issue gets a score out of 100 and a plain list of what an agent would still have to guess:

- a specific summary
- a description of the problem
- acceptance criteria
- steps to reproduce, expected and actual (bugs)
- scope (stories)
- the code or component it touches
- team decisions checked
- an owner
- no open blockers
- no clash with a team decision

Each gap has a one-click fix: add a template, post the questions to the reporter as a comment, or assign the issue to yourself. The rules are plain code, not an LLM, so the score is instant, free and gives the same answer every time.

**Decision log (project page).** Record what was decided, why, by whom, and when to look at it again. Handoff finds the decisions related to each issue. It flags issues that go against one: "Mentions redux, but the team decided: do not use Redux for new client state." An issue that clashes with a decision is never marked Ready.

**Ready queue (project page).** The open To Do issues, best first, showing what is missing from each.

**MCP tools for any agent (`rovo:mcp`).** The same six tools are exposed to third-party MCP clients at `https://mcp.atlassian.com/forge/<app-id>`:

| Tool | What it does |
|---|---|
| `list-ready-issues` | Issues in a project an agent can pick up now |
| `get-issue-brief` | Goal, done-when, decisions to respect, clashes, open questions, how to report back |
| `check-readiness` | Score, gaps and questions for the reporter |
| `search-decisions` | "Did we already decide this?" |
| `record-decision` | Save a choice, linked to an issue |
| `post-progress` | Comment on the issue when work starts, a PR opens, or it is done |

All tools run as the connected user (`asUser`), so an agent can never see or change more than that person could.

**Rovo agent and skill.** "Brief Writer" (`rovo:agent` with a `rovo:skill`) works inside Jira. It turns a vague ticket into one an agent can finish: it drafts the acceptance criteria, finds the decisions that apply, and records new ones once you agree.

**Open-source agent skill.** [`agent-skill/handoff/SKILL.md`](agent-skill/handoff/SKILL.md) tells a coding agent when to call each tool:

- get the brief before coding
- check decisions before choosing a library
- post progress at each step
- stop if the brief shows a clash with a decision

Drop it into `~/.claude/skills/` for Claude Code, or into any agent's instructions.

## Try it in two minutes

1. Install the app from the installation link in the submission.
2. Open any Jira project, then the **Handoff** project page, and click **Load sample issues**. If a new project doesn't show Handoff in its tabs, add it with the **+** next to the tabs (under Apps). You get five issues labelled `handoff-sample` and three sample decisions:
   - one Ready story
   - one vague bug
   - one story that clashes with the "No Redux" decision
   - one blocked bug
   - the task blocking it
3. Open the issues. The Handoff panel opens from the apps button under the issue title. Try **Ask reporter**, **Add template** and **Link**.
4. In Rovo chat, pick **Brief Writer** and ask it to "make the Fix checkout issue agent-ready".
5. To use the MCP tools from Claude Code:
   - A site admin turns on Handoff's tools under Atlassian Administration, then Apps, Sites, your site, Connected apps.
   - Run `claude mcp add --transport http handoff https://mcp.atlassian.com/forge/<app-id>`. The project page's "Connect an agent" tab shows the exact URL.
   - Ask: "What can you pick up in project KEY? Get the brief first."

## How it is built

```
src/core/         plain JavaScript, no Forge imports, fully unit tested
  adf.js          Atlassian Document Format <-> text
  issue.js        Jira issue JSON -> a flat model, input validation
  readiness.js    the checks, weights, templates and reporter questions
  decisions.js    decision records, relevance ranking, clash detection
  brief.js        the markdown brief agents receive
src/backend/
  service.js      every operation, with Jira and storage passed in
  forge-adapters.js  asUser() Jira REST calls and Forge KVS storage
src/index.js      Forge actions (Rovo + MCP) and UI resolvers
src/frontend/     UI Kit issue panel and project page
skills/           rovo:skill used by the Brief Writer agent
agent-skill/      open-source SKILL.md for third-party agents
```

Each tool is one Forge `action`. The Rovo agent, the Rovo skill and the `rovo:mcp` server all point at the same actions, so Rovo chat and an external agent get identical answers. Decisions are stored in Forge KVS and nothing leaves Atlassian's platform. Handoff stores no personal data: a decision records what, why and when, but not who. Handoff does not call Forge LLMs, so it costs nothing to run.

## Develop

```bash
npm install
npm test          # 30 tests, run without a site
npm run demo      # prints what an agent sees for the sample project
forge deploy
forge install --demo-site
```

## Built with

Forge (UI Kit, Rovo agent, Rovo skill, Rovo MCP, KVS), the Jira REST API, and Claude Code as a coding assistant.

## Licence

MIT
