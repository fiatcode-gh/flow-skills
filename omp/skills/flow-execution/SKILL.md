---
name: flow-execution
description: Use when local implementation is authorized; prefer constrained execution from an execution-grade plan, preserve semantic fallback for unresolved judgment, verify by ownership, and close planned work with one strong acceptance review plus bounded correction.
---

# Flow execution

## 1. Check authorization

- Read the governing contract, the plan and the project rules. Check branch and dirty state per the `flow-safety` rule.
- Require two recorded approvals before the first production-writing worker on substantial work: the contract, then the plan.
- Treat a start or resume command as no approval. A "go ahead" after you show the plan in chat lets you call `flow_gate` for `kind=plan`.
- An external handoff approves nothing (`flow-safety`): validate it locally, then record the contract and plan approvals here.
- Carry this block (the Flow gate block) in the brief of every writer on contract work: `flow-plan-executor`, `flow-implementer`, `sonic`.

```text
Flow gate:
- Scope: <contract slug>
- Contract: <approved contract path>
- Plan: <approved PLAN.md path>
```

- Write `Plan: NONE` when the approved contract's work needs no separate plan. Example: a debugged fix sent to `flow-implementer`. Show the `Plan: NONE` route in chat, with the contract when you can, so one yes covers both. Once the user agrees, `present` `kind=implementation` against the contract and `approve` it before dispatch. When the yes covers the contract too, approve both in one call: `kind=contract,implementation`.
- Tiny work needs no contract. Work is tiny only when all hold:
  - at most 30 hand-written changed production lines (added plus removed) across at most 3 production files;
  - no behavior beyond the user's exact request;
  - no migration, schema change, data rewrite or release pipeline, whatever its size.
- These do not count: the regression or unit tests for the change, its CHANGELOG entry, its docs, and lines a tool generated (lockfiles, codegen output, regenerated snapshots). Example: a 9-line fix with a 40-line regression test is tiny.
- Files a harness loads as instructions are production, not docs (`flow-evidence` rule).
- Work that is not tiny needs a `flow-design` contract, even when the user chose the fix in chat.
- Run a throwaway spike the user asks for on a scratch branch, with no contract. Never merge it; merging spike code needs the normal flow.

## 2. Route the work

Work to owner:
- A task from an execution-grade plan → fresh `flow-plan-executor` (`@execute`).
- Open judgment, debugging, or a plan contradiction → `flow-implementer` (`@task`), or back to `flow-planning`/`flow-design`.
- An exact mechanical edit, or a correction already diagnosed with one obvious result and existing proof → `sonic` (`@smol`).
- Read-only fact finding → `scout`. Give it the paths and symbols you already know.
- A tiny cohesive edit (section 1), where spawning costs more than the edit → Main writes it under `flow-tdd`. This is the Main-direct lane. It applies to multi-unit work too.

Rules:
- Never send ambiguous or new behavior, architecture, migration, concurrency or error semantics, or root-cause diagnosis to `sonic`.
- Send those to `flow-plan-executor` only when the plan has settled them. The executor follows locked decisions and escalates contradictions.

Operations lane:
- Operations work is mainly commands against remote or shared state: server restarts and config, image bumps and deploys, git history rewrites and force pushes, repository delete or recreate, registry or bucket deletions. It is never tiny.
- Run it under a contract and a `Plan: NONE` route that names Main as the runner. Main's repository edits in it stay within the tiny limit; larger edits go to a writer.
- Write the section 9 checkpoint before the first remote or destructive command.
- Show each such command, or one batch of them, in chat in its exact form; run it only after a yes for that round. A repository procedure (example: `BUMPING.md`) informs the commands but approves nothing.

## 3. Order and ownership

- Map the dependency graph first, not a task list.
- You may run independent units on the same base concurrently. Isolation follows the `flow-safety` rule.
- Run dependent units in order, starting each from the verified updated base.
- Give one writer at a time to units that touch the same files, even in isolated workspaces.
- Give each plan task one fresh `flow-plan-executor`, in order. Never reuse an executor across plan tasks.
- Send a follow-up to a finished subagent only within 5 minutes of its last reply. After that, start a fresh agent with the artifact paths and that receipt.
- Under context pressure you may write a short resume handoff at a clean boundary. It is optional, never a gate; keep working in this session.

## 4. Write the brief

- Make the brief self-contained: behavior, scope, constraints and interfaces, acceptance criteria, workspace and concurrency context, verification scope.
- Pass artifact paths, not pasted plans or conversation: contract, `PLAN.md`, the one assigned `plan-tasks/*.md`, base head.
- End every writer brief with this footer (the Verification ownership block). Fill all four entries concretely before you spawn.

```text
Verification ownership:
- Focused proof: <commands/checks the writer must run>
- Formatter: <scoped formatter command or concrete safety exception>
- Focused static/build: <allowed/required checks>
- Main-owned gates: <broader commands and why they stay with Main>
```

## 5. Clarify and wait

- Workers ask you over `hub` only when the answer would change approved behavior, scope, interfaces, data or architecture.
- Answer within the approved contract only. Never widen authorization.
- For a new design, product or user choice, or a wrong plan: tell the worker to stop at a clean boundary and return BLOCKED, then route it through `flow-design`, `flow-planning` or the user.
- Change a locked plan decision only by a plan edit, never by a message or a correction brief. Stop the worker first, as above. `flow-planning` sections 1 and 6 say who writes the edit and how it is approved. Example: an executor reports that locked decision D4 cannot work → stop it, edit the plan, get approval, dispatch.
- Do independent work while children run. Use one `hub wait` when you need that result next; never poll with repeated short waits or `hub jobs` snapshots.
- Never wait on a messaged owner's old job id: wait for its reply.

## 6. Accept work

1. Read the receipt first: a claim, not proof.
2. Inspect the actual diff, nested children's changes included.
3. Confirm the worker ran focused proof.
4. Verify the consequential claim or integration boundary yourself.
5. Check integration with accepted work.
6. Correct deviations before dependent work starts.

## 7. Route corrections

- Verify and deduplicate findings. Batch the verified set into one correction round.
- Send an exact diagnosed fix to `sonic`.
- For a formatter-only failure, have the owner run the canonical formatter, or send the exact fix to `sonic`. Never hand-imitate formatter output.
- Send a fix that keeps every locked decision to a fresh `flow-plan-executor` with one correction brief and its focused proof. A fix that changes one needs a plan edit (section 5).
- Send a fix needing semantic context to its `flow-implementer` while section 3 allows a follow-up. Otherwise send it to a fresh `flow-implementer`.
- Stop that work for a plan defect or invalid contract. Return through `flow-planning`, `flow-design` or the user.
- Rerun only the proof the correction affects, plus gates it made stale.
- Before acceptance, run one scoped closure review by default. Run another only for a concrete unresolved acceptance risk. After acceptance, follow section 8.

## 8. Review proportionally

- Dispatch one `flow-acceptance-reviewer` (`@slow`) after the coherent change and its focused/integration proof, for planned work. Give it the contract, plan and task paths, diff/base and evidence.
- Treat the acceptance review as a barrier. Start no device, emulator, manual or external evidence until it and its corrections settle. Read-only preparation is fine.
- After you accept the review receipt, show its verdict and findings in chat and end your turn. Once the user agrees, run `flow_gate action=accept` with the scope and the receipt as source.
- A production, asset or build change after acceptance reopens the stability barrier defined in the `flow-evidence` rule. A commit of the accepted tree keeps the record current.
- You may park minor findings that carry no load.
- Follow the change-lens selection in `flow-review` for unplanned changes.

## 9. Close execution

- Commit coherent behavior units (`AGENTS.md` Commits), not one commit per worker.
- Write the recovery checkpoint `.flow/checkpoints/<head>.md` before the first of these:
  - an ADB or device command, driving an emulator, app or browser, a screenshot, a manual smoke step;
  - a command against a live production server or other hard-to-recover remote host (deploy, migration, service restart, config change, on-host check);
  - the dispatch of a plan task whose executor runs device, emulator or live-host commands;
  - anything likely to cross a provider/session window.
- Record head/tree, dirty and user-owned state, accepted evidence and why it is fresh, remaining criteria, device/remote state and the exact next action in the checkpoint.
- `flow_gate action=accept` covers the reviewed change. Check a contract criterion that the user judges (a look, a playtest) after it, in this order:
  1. `flow_gate action=accept`;
  2. the checkpoint above;
  3. capture by `flow-evidence-verifier`, or one short observation by Main (example: one `curl`);
  4. the user's verdict.
- A change made from that verdict is a change after acceptance (section 8).
- On planned work, send every multi-step acceptance capture to `flow-evidence-verifier`: device, emulator, browser, headless harness (example: `claude -p` runs) and live-host checks. Never run it yourself as Main, or through a generic `task` agent.
- Tiny work has no gate scope and no verifier. After the checkpoint, you may run one short device or browser check yourself.
- Start each verifier brief with the Flow gate block (at least `- Scope:`), and put this manifest (the Evidence capsule block) in that brief. The guard blocks verifier dispatch without either, and until `flow_gate action=accept` matches the current repository state.

```text
Evidence capsule:
- ID: <stable short id>
- Owns: <one coherent scene family/device state/acceptance cluster>
- Independent split check: none | <why the named evidence is inseparable>
- Excludes: <other capsules left to fresh verifier sessions>
- Restore obligation: NONE | <state that must be restored>
```

- Split the gate by the capsule-independence rules defined once in `flow-evidence-verifier`, before dispatch.
- Give each verifier the exact acceptance criteria and the environment/device changes it may make. Send evidence to `.flow/evidence/<head>/<capsule-id>/`.
- Follow the `MATCH` self-consistency rule in `flow-evidence` for restore receipts. Inspect consequential evidence and own acceptance as Main.
- Use `flow-integrating` next.
