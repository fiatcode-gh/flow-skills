# Architecture

## Boundary

`flow-skills` is OMP-native: `omp/` is the canonical doctrine, `open-webui/` is a port of it for design, planning and review (`docs/EXTERNAL-INTEROP.md`), and `claude-code/` is a Claude Code on the web plugin that `tools/build-claude-code.py` generates from it (`docs/CLAUDE-CODE-COMPATIBILITY.md`). `docs/PORTING.md` tells an agent how to port Flow to another harness. It may borrow content principles from the old multi-harness `ai-stack`, but OMP runtime must not depend on an `ai-stack` checkout.

Native surfaces:

- `omp/AGENTS.md` → broad durable user context;
- `omp/rules/*.md` → always-visible hard invariants, plus triggered rules that load at their first matching tool call;
- `omp/agents/*.md` → specialist execution identities + role routing;
- `omp/skills/*/SKILL.md` → optional workflows/domain knowledge;
- `omp/extensions/*.ts` → OMP runtime extensions.

## Old → new skill map

| Old | New |
|---|---|
| flow-using-skills | delete; native discovery + rules |
| flow-brainstorming | flow-design |
| flow-writing-plans | flow-planning doctrine + native OMP `@plan` routing |
| flow-workspace | flow-safety rule + flow-external-session when external |
| flow-executing-plans | flow-execution |
| flow-verification | flow-evidence rule |
| flow-finishing | flow-integrating |
| flow-reviewing-prs | flow-review PR mode |
| flow-receiving-pr-reviews | flow-review author-feedback mode |
| flow-auditing-codebases | flow-review audit mode |
| flow-handover | flow-external-session |
| flow-mailbox | dropped (2026-10-01 audit backlog batch) |
| flow-ldd | folded into flow-design, flow-planning, flow-execution and flow-integrating; frozen ledgers stay read-only |
| flow-tdd | flow-tdd (behavior-oriented) |
| flow-debugging | flow-debugging |
| find-todo + journal-update | notes-worklog |
| recall-memory + memory-update + memory-gc | notes-memory |
| retrofit | notes-maintenance |
| frontend-design | ui-design |
| blog-post | moved to the `site` project as an OMP project skill (`.omp/skills/blog-post`) |
| forgejo | deleted; the stack is GitHub-only and `flow-review` carries the `gh` mechanics |

## Execution hierarchy

The normal Flow execution model is shared by ordinary work, approved Plans and each unit of multi-unit work. Route by remaining judgment rather than by file count alone:

```text
Main/controller (@default)
├── flow-design — Main-owned intent clarification + approved WHAT/WHY contract
├── flow-planner (@plan) — judgment-heavy execution plan author, no production code
├── scout (@smol) — bounded read-only recon
├── sonic (@smol) — direct behavior-preserving mechanical edit / diagnosed exact correction
├── flow-plan-executor (@execute) — constrained owner for execution-grade plan work
└── flow-implementer (@task) — semantic/debugging/broken-plan fallback
    ├── scout (@smol) — bounded local discovery
    └── sonic (@smol) — settled mechanical leaf edits

planned coherent result → flow-acceptance-reviewer (@slow)
long visual/device gate → flow-evidence-verifier (@vision) → Main acceptance judgment
```

For substantial work, Main first reconciles the user's intent with project reality through `flow-design`, writes the governing WHAT/WHY contract, and obtains explicit approval. This contract stage applies whether context came from a fresh request, an existing project, internal brainstorming, or an external handoff; already-settled decisions are preserved rather than re-litigated. The planning stage then locks consequential interfaces/tests/ownership/error semantics and explicit executor discretion. For substantial planning, `flow-planner` owns that consequential HOW and plan authoring unless a current validated external execution-grade plan already satisfies the approved contract; Main validates and accepts the result instead of recreating it. A plan executor may implement new behavior because that judgment was paid upstream, but it cannot redesign; contradictions rise to Main/planning. The semantic `@task` owner remains available when judgment genuinely cannot be removed from execution.

A sole/sequential semantic owner on a suitable feature checkout is normally non-isolated, and Main may send it a follow-up only within 5 minutes of its last reply: OMP parks an idle subagent after 7 minutes, and the first message after a park re-reads its whole context, so later work goes to a fresh agent with the artifact paths and the earlier receipt. Planned execution uses the same checkout sequentially but treats each task brief as a context boundary: fresh `flow-plan-executor` session per independently provable behavioral slice, repository/artifact continuity instead of model-session continuity. Isolation remains primarily for independent concurrent writers or explicitly disposable experiments.

Child completion can self-deliver, and Main stays interactive whether it yields or uses OMP's native wait primitive. When useful independent controller work exists, Main does that work first; when the next meaningful action depends on a child and nothing useful remains, native `hub wait` is valid. OMP makes that wait interruptible by user steering, so it parks autonomous execution without preventing the user from prompting. Flow avoids progress polling — repeated short waits or repeated `hub jobs` snapshots without new work — but does not override Agent Hub wait semantics. `omp/extensions/flow-evidence-guard.ts` remains the narrow evidence-capsule dispatch preflight; `omp/extensions/flow-governance-guard.ts` separately binds contract/plan authorization and accepted repository state without intercepting Hub waits, and also checks a gated `sonic` and a message to a parked writer like a dispatch; `omp/extensions/flow-credentials-guard.ts` refuses tool calls that would print a credentials file. Main context is phase-scoped as a **top-level handoff option**, not self-rotation: once durable artifacts make an old transcript unnecessary, quota/context-sensitive runs may checkpoint and start a fresh controller session, but the active Main continues unless the user/harness actually performs that restart.

Substantial planned work has two explicit human authorization gates: approve the completed WHAT/contract before dispatching the planner, then approve the completed execution-grade HOW/plan before the first production-writing worker. Answers to clarification questions do not themselves approve the completed or materially amended contract unless the user explicitly says so. A generic start/resume command cannot create a missing approval. Main first shows every artifact one yes will cover in chat and ends its turn, so the user reviews it in conversation; a native prompt allows only yes or no. Only after the user agrees in chat does Main call `flow_gate`: it presents each artifact, then one `approve` call forces one native OMP approval prompt for every artifact that yes covers and records each exact approved digest in `.flow/runtime/gates.json`; planner and production-writer preflight recompute those digests, so an artifact edit automatically invalidates the old authorization. Lines logged under a plan's `## In-scope amendments` heading are outside its digest, so an in-scope amendment keeps the approval; every other edit needs a new yes and prompt. Plan approval authorizes local implementation within that envelope, not publication.

## Evidence hierarchy

Evidence broadens with ownership rather than repeating the same full gate everywhere:

```text
leaf proof → unit proof → integration/review proof → final-tree gate
```

Writers must verify their own changes, including canonical formatting of touched files when the formatter can be safely scoped. Writer dispatch has a verification-capable preflight: focused proof, touched-file formatting, focused static/build checks and Main-owned broader gates are stated explicitly before spawn. A blanket "do not verify because Main will" brief is invalid; the implementer also detects that contradiction so one controller mistake cannot silently recreate a blind worker. Parent/controller verification remains independent for consequential claims, but independence does not require ritual duplicate whole-repository runs when a targeted different proof better covers the boundary.

Delegation is **receipt-first**: planner/executor/reviewer/verifier reports carry exact state, proof, deviations/risks and next action so Main can target its independent checks instead of replaying broad recon. Receipts remain claims, not proof. Evidence freshness follows the dependency surface of the claim: a docs-only checkpoint does not stale unchanged app behavior proof, while changed production/test surfaces invalidate the proof they actually affect. Temporary probes against pre-existing dirty files restore against a captured pre-edit snapshot, never against `HEAD`.

Interactive Flow also keeps a **forward pointer**: at meaningful user-facing checkpoints Main states the outcome, the next workflow action, and whether user input is required. Internal authorized next actions continue automatically; concrete questions are reserved for real design/approval/integration gates. Before the first device, emulator, browser, manual or live-host action, or the dispatch of a plan task whose executor runs one, that pointer becomes a durable recovery checkpoint (`flow-execution` section 9) so provider/session failure is a safe interruption. Acceptance is a stability barrier (`flow-evidence` rule): after Main accepts an independent acceptance/closure receipt, `flow_gate accept` asks the user to confirm that receipt through the same native prompt as `approve`, then binds that state to the current working tree, so a commit or a folder move of the unchanged tree keeps it current; a later mutation makes the binding stale and verifier dispatch fails closed until the required closure/freshness basis is accepted and recorded again. Multi-step acceptance capture on planned work (device, emulator, browser, headless harness, live host) is verifier-owned: each task carries both the governance scope and a mechanically checked capsule manifest, `flow-evidence-verifier` alone defines and enforces capsule independence and the restore receipt contract, and Main independently inspects consequential evidence and owns the judgment.

## Planning and review

Execution-grade planned work applies COR/TTC/CRF/SEC as one integrated **plan quality gate** before coding, then uses `flow-acceptance-reviewer` for one strong final independent acceptance pass. That reviewer checks both plan conformance and correctness so plan defects are still findings. Verified material findings are batched into one correction wave; one scoped closure review is the default ceiling.

Standalone/unplanned changes, PR review and audits still use the existing specialist doctrine: bundled COR/security, the Flow CRF lens always except on document-only PRs, TTC as applicable, and the audit lenses. The lenses remain principles of record; v8 changes when they are paid for, not what they mean.

## Artifacts

Flow working state lives in the project at `.flow/` and is hidden from git through the repository's personal exclude file (`.git/info/exclude`), which the always-on `flow-artifacts` rule adds idempotently before the first write. The entry lives in the git common directory, so linked worktrees share it, while each checkout keeps its own `.flow/` contents; a worker in another checkout, worktree or isolated workspace receives artifacts by absolute path into the originating checkout. Runtime approval/acceptance bindings live under `.flow/runtime/`; decision records under `docs/decisions/` and audit reports under `docs/reports/` are the only tracked Flow writes. `flow-integrating` clears the integrated scope's runtime gate state and removes its working artifacts.

## Decision records

Durable decisions live in committed `docs/decisions/<slug>.md` records that `flow-integrating` distills from each governing contract. They hold only what the code cannot show, and `flow-design` checks them against current code at recon. Agent Hub/transcripts capture execution history. Ledgers from the retired `flow-ldd` skill are frozen, read-only history (`flow-artifacts`).
