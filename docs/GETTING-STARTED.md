# Getting started

Install Flow first ([INSTALL.md](INSTALL.md)), then start the harness in a project you work on. This page walks through one substantial change, from request to integration, so you know what the agent will ask you and when.

## What a session looks like

Say a health check in your tool reports SKIP when the real cause is a broken setup:

1. **Request.** You ask the agent to fix the misleading SKIP.
2. **The one real choice.** The agent reads the code, explains the bug, and asks the only question it cannot answer from the code: should that case be a FAIL or stay a SKIP? You choose FAIL.
3. **Contract.** The agent writes a short WHAT/WHY contract to `.flow/contracts/<slug>.md`: the outcome, the facts, what is in and out of scope, the settled decisions and how acceptance is checked. It shows the contract in chat and asks whether you approve it.
4. **Approval.** You say yes. The agent records the approval with `flow_gate`, bound to the contract file's hash. If anyone edits the contract later, the approval is stale until you approve the new text.
5. **Plan, or not.** Here the contract already settles the behavior, so the route is `Plan: NONE`. Bigger work gets an execution-grade plan written by the `flow-planner` agent, shown to you, and a second approval before any code.
6. **Execution.** Writer subagents implement test-first: a failing test for each behavior, then the code that makes it pass. The main agent checks their diffs and proof rather than trusting their reports.
7. **Acceptance.** One `flow-acceptance-reviewer` pass checks the change against the contract.
8. **Integration.** The agent shows the evidence and the exact pull request text, and asks before pushing. You choose how to integrate: merge, open a pull request, or keep the branch.

You decide at steps 2, 4 and 8 (and approve the plan when there is one). Everything else the agent does on its own, and tells you what comes next.

## Where things go

- Contracts, plans, checkpoints and approval records stay in the project's `.flow/` directory, hidden from git.
- Decision records go to `docs/decisions/<slug>.md` and are committed with the work.
- After a confirmed integration, the agent clears the scope's approvals and removes its `.flow/` working files.

The skills and agents behind each step are listed in [REFERENCE.md](REFERENCE.md).
