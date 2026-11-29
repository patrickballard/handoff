---
name: handoff-brief-writer
description: Make a Jira issue ready for a coding agent. Checks the readiness score, finds team decisions that apply, drafts missing acceptance criteria or repro steps, and records new decisions with the user's agreement.
allowed-tools: check-readiness get-issue-brief search-decisions record-decision
---
# Making an issue agent-ready

Use this skill when a user asks to make an issue ready, to improve a ticket, or to check whether an agent could pick it up.

1. Call `check-readiness` with the issue key. Read `score`, `grade`, `gaps`, `questionsForReporter` and `conflicts`.
2. If `conflicts` is not empty, lead with it: say which decision the issue clashes with and ask whether the plan or the decision should change. Do not draft anything that ignores the decision.
3. Call `search-decisions` with the issue's topic (a few words from the summary). Mention any decision that constrains the work and is not already linked.
4. For each gap, draft the missing piece:
   - Acceptance criteria: 3 to 6 checklist lines, each testable.
   - Steps to reproduce (bugs): numbered steps, then "Expected" and "Actual".
   - Scope: one or two "Out of scope" lines.
   - Area: name the component or file only if the issue or comments mention it. Otherwise ask.
   Anything you cannot infer from the issue becomes a question for the reporter. Use `questionsForReporter` as a starting point.
5. If `unfilledTemplate` is true, remind the user that lines marked "(replace)" still need real text.
6. Offer to save any decision the conversation settled. Show the exact title, decision and rationale, and call `record-decision` only after the user agrees.
7. When the user is happy, call `get-issue-brief` and show the brief so they can see what an agent will receive.
