---
name: handoff
description: Work on Jira issues with full team context through the Handoff MCP server. Use when the user asks you to pick up, implement or fix a Jira issue (keys like SHOP-12), asks what to work on next, or is about to choose a library, pattern or approach the team may already have decided on.
---
# Handoff: Jira context for coding agents

Handoff is a Forge app that exposes Jira context as MCP tools. Your client may show the tools with a prefix (for example `handoff__get-issue-brief`). The tools run with the Jira permissions of the person who connected them.

## Before you write code

1. **Get the brief.** Call `get-issue-brief` with the issue key. Read every section.
   - If it starts with "Stop: possible conflict with a team decision", do not start. Tell the user which decision the plan clashes with and ask how to proceed.
   - "Done when" is your finish line. If it says no acceptance criteria are written, propose criteria to the user and wait for agreement before building.
   - "Team decisions to respect" are constraints, not suggestions.
   - "Open questions" are things you must not guess. Ask the user, or post them to the issue with `post-progress` (status `blocked`).
2. **Check decisions before choosing.** Before you add a dependency, pick a pattern, or change an architecture boundary, call `search-decisions` with a few words on the topic. Follow what you find, or raise it with the user.
3. **Tell the team you started.** Call `post-progress` with status `started` and one or two sentences on your plan.

## While you work

- Opened a pull request: `post-progress` with status `pull request opened`, a short summary of the change, and `pullRequestUrl`.
- Blocked: `post-progress` with status `blocked` and what you need.
- Made a choice others should know about (a library, a trade-off, a convention): show the user the title, decision and rationale, and after they agree call `record-decision` with `issueKey` set.

## When you finish

- Check your work against every "Done when" line.
- `post-progress` with status `done` (or `ready for review`), listing what changed and how it was tested.

## Picking what to do next

When the user asks what to work on, call `list-ready-issues` with the project key. Offer the top ready issues. For issues that are not ready, say what is missing rather than starting them.

## Connecting

Add the remote MCP server `https://mcp.atlassian.com/forge/<app-id>` to your client (Claude Code: `claude mcp add --transport http handoff <url>`). A site admin must first switch on Handoff's tools under Atlassian Administration, then Apps, Sites, your site, Connected apps.
