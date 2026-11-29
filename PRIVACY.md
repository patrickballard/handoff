# Handoff privacy policy

Last updated: 29 November 2026

Handoff is a Forge app for Jira, made by Paddy Ballard, an independent developer in the UK.

## What Handoff accesses
- Jira issues, comments and issue links on the site where it is installed (scopes `read:jira-work`, `write:jira-work`).
- Basic Jira user information needed to show who made a decision or comment (`read:jira-user`).

## What Handoff stores
- Only decision text, tags, dates, the issue keys a decision is linked to, and a per-issue "no decisions apply" flag, kept in Forge app storage (`storage:app`) on Atlassian's platform.
- It stores no names, account IDs, emails or other personal data. Records made by older versions are cleaned of author fields when read.
- Handoff does not store anything on servers run by the developer.

## What Handoff sends elsewhere
- Nothing. Handoff runs entirely on Atlassian's Forge platform and makes no calls to outside services.
- When you connect an AI tool (for example Claude Code or Cursor) through Handoff's MCP tools, that tool receives the issue briefs and data you ask it for, under that tool's own privacy terms.

## Personal data
- Handoff does not store personal data. Actions that involve a person (posting a progress comment as you, or "assign to me") go straight to Jira and are not kept by Handoff. It does not sell or share any data.

## Removing data
- Uninstalling Handoff removes its stored data, following Atlassian's Forge data deletion rules.

## Contact
- paddybefc@gmail.com
