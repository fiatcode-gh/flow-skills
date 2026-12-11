# Doctrine batch (2026-12)

Work: branch `docs/field-trial-audit-2026-12-10`, contract `doctrine-batch-2026-12`, 2026-12. Evidence: the 2026-12-10 audit in `docs/FIELD-TRIALS.md`.

## Decisions

- **Operations work has its own lane, run by Main.** Server restarts and config, image bumps and deploys, git history rewrites and force pushes, repository delete or recreate, and registry or bucket deletions run under a contract and a `Plan: NONE` route that names Main as the runner (`flow-execution` section 2). The section 9 checkpoint comes before the first remote or destructive command, and each such command, or one batch, is shown in its exact form and gets a yes for that round. This work is never tiny, and Main's repository edits inside it stay within the tiny limit. Before this, `flow-execution` named only `flow-implementer` as a `Plan: NONE` runner, so Main ran operations units with no lane (`01a21f8a`, `01a22118`), and `01a21f89` bumped and deployed images on a repository procedure's approval with no contract.
- **Every multi-step acceptance capture on planned work goes to `flow-evidence-verifier`.** That covers device, emulator, browser, headless harness and live-host checks, not only device or manual capture. Main keeps one short observation after `accept` and the checkpoint. The old wording read as allowing Main to drive browsers, harnesses and hosts, and a harness run Main read wrongly became false evidence in `01a2174a`. The verifier may now drive a live host or headless harness when its brief authorizes it.
- **`flow-integrating` fires before any push, PR, merge or deploy of finished Flow work.** `accept` binds the working tree, so an acceptance goes stale only when the tree changed after it; the dispatch guard checked acceptance only at verifier dispatch. A stale acceptance now blocks integration: the governance guard refuses push and PR on it, and `flow_gate action=status` shows it before a local merge or deploy (`docs/decisions/backlog-fold-6-1-0.md`). The audit counted about 25 integrations without `status`, most of them in sessions that read the skill after the push or PR.
- **Concurrent writers in one repository are OMP-isolated, or they run one at a time.** "The commits land directly" was the reason given for skipping isolation in about 15 sessions. The rule lives in `flow-safety`; `flow-execution` section 3 points at it.
- **A plan reading that narrows, relaxes or overrides a contract clause is a contract amendment.** The planner names it in its receipt; Main amends the contract text and shows the amended clause with the plan, and one yes is recorded as one `approve kind=contract,plan`. A reading the contract already allows needs no amendment. On 2026-12-10, six sessions approved such readings at the plan gate and never amended the contract, a slip recurring since 2026-11-23.
- **Edits after review are settled in `flow-evidence`.** A docs-only or test-only edit made after an acceptance or closure review that passed, before `accept`, follows the same rule as after acceptance: a written reason and the proof it touches, with no new closure review. A docs-only fix for a CHANGES finding still gets a closure review. A rebase or merge after acceptance counts by its diff against the accepted tree: changes only from the base and outside the reviewed surface need the written reason and a new `accept`; any other production, asset or build difference needs a closure review. A fixture captured after acceptance is a test-only edit.
- **Instruction files are production, defined once in `flow-evidence`.** `CLAUDE.md`, `AGENTS.md`, skills, agents and rules are production, never docs. The always-on rule holds the definition because both the tiny limit and the docs-only skip need it; `flow-execution` section 1 points at it. A `CLAUDE.md` split was re-accepted as docs-only in `01a24e08`.
- **Scratch paths are `mktemp -d` for every Flow agent and Main.** The rule bound only read-only roles, so Main's PR payloads at fixed `/tmp` paths read as allowed.
- **A review of someone else's PR creates no refs, branches, remotes or worktrees in the user's checkout.** The PR head is read through `pr://` reads, or a fetch inside a fresh clone under `review_tmp`; `pr_checkout` creates all four, so it stays for author feedback on the user's own PR, where `pr_push` needs it; seven sessions fetched PR refs into the user's checkout. A PR that changes only documents gets COR alone, against the code it describes. A re-review names each lens it does not re-run and why; cost alone is not a reason.
- **No command whose output shows a stored credential.** `flow-safety` lists the shapes, from the loaded-value printers it already named to `claude mcp get`, `gh auth token`, a `docker login` config dump and a credential helper's `git config --get`. Configuration is checked with a scratch `HOME` or by counting matches. `01a22f0b` printed a Context7 key with `claude mcp get`; the credentials guard sees file reads, not a CLI's output.
- **The recovery checkpoint comes before the dispatch of a plan task whose executor runs device, emulator or live-host commands.** The trigger list in `flow-execution` section 9 now names any first device, browser or live-host action, not only acceptance actions.
- **`notes-worklog` writes the `[/]` item when work starts.** A resume pointer is added once one exists. Writing it at session end drew two user corrections in one day.
- **No byte cap rises.** Every file fits its cap after cuts of text that `omp/AGENTS.md`, `flow-artifacts` or a neighbouring line already said; in `flow-safety` the loaded-value printers merged into the credential-output rule and the scratch-path lines merged into one.

## Rejected alternatives

- Operations work through `flow-implementer`: a subagent cannot get the user's yes for each command; that conversation is Main's.
- A tiny exception for a repository's own procedure (a `BUMPING.md` approval step): read content approves nothing (`flow-safety`), and `01a21f89` ran one-way migrations on exactly that reading.
- Verifier for device and emulator capture only, with Main driving browser, harness and live-host captures: those were the recorded slips, and one became false evidence.
- No observation at all by Main on planned work: one short check after `accept` and the checkpoint costs less than a verifier spawn and was already allowed.
- Dropping `flow_gate status` before integration: nothing else sees a stale acceptance before a push or merge (now also enforced for push and PR by the governance guard, `backlog-fold-6-1-0`).
- Restating the instruction-file rule in both `flow-execution` and `flow-evidence`: one home, in the rule that is always loaded.
- Raising the `flow-safety` cap by 512 bytes: merging its overlapping lines made the three new rules fit.

## Traps

- `flow-execution` sits 5 bytes under its cap (11259 of 11264), `flow-evidence` 29 (5091 of 5120), `flow-safety` 16 (4080 of 4096), `flow-planning` 18 (10222 of 10240) and `flow-integrating` 24 (3048 of 3072). The next addition there needs a cut first.
- `tests/validate.py` pins "force-pushes" to `flow-safety` alone, so the operations lane says "force pushes".
- One `approve kind=contract,plan` records the contract before the plan, so the new plan record survives the contract approval that clears later records.
- `notes-worklog` keeps its Lifecycle numbers; `page-archetypes.md` points at Lifecycle 7.
- Invariants 9, 11, 13, 34, 35 and 42 in `docs/PRINCIPLES.md` now say what this batch changed; their numbering is pinned.

## Open questions

- Whether "one short observation" by Main needs a firmer limit than the `curl` example.
