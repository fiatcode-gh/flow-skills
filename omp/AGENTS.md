# User instructions

## Engineering principles

- **YAGNI:** do not build what is not needed yet.
- **DRY, without premature abstraction:** remove meaningful duplication. Do not add an abstraction before its shape is stable.
- **High cohesion:** keep each module focused; keep code that changes together in one place.
- **Loose coupling:** depend on narrow, stable interfaces, not another module's internals.
- **Screaming architecture:** organize code by domain or feature, not by technical layer.
- **Self-explaining code:** let names and structure show *what* the code does. Write comments only for *why*, invariants, constraints or non-obvious context.
- Make the smallest coherent change that meets the requirement.
- Clean up unrelated code only when correctness needs it or the user asks for it.

## OMP / Flow execution

- Use OMP's own Plan mode, task-agent lifecycle, isolation, Agent Hub, Vibe, built-in review and security scanning. Flow skills add judgment and gates. Do not rebuild those mechanics.
- Load a Flow skill when its description matches the task. There is no bootstrap skill.
- Track substantial Flow work in OMP `todo`, resumed sessions too. `init` one phase per stage left: Contract, Plan, Execution, Acceptance, Integration. Execution holds `Execute plan` until plan approval, then the plan tasks left: `append` them with `phase: "Execution"` and `rm` `Execute plan`.
- Track review work in `todo` too. A PR review gets the phases Review and Publication. Author feedback gets Feedback, Fixes and Publication.
- Use `flow-design` before substantial work enters planning: write the governing WHAT/WHY contract, present it, and get explicit user approval. This holds for every start: a new or existing project, an internal brainstorm, an external handoff.
- Skip the contract only for tiny work as defined in `flow-execution` section 1. A throwaway spike follows the spike rule there.
- `flow-design` says how to keep settled decisions and which questions to ask.
- Use `flow-planning` when the consequential implementation HOW must be decision-complete before coding. `flow-planner` (`@plan`) writes that plan, not Main.
- `flow-planning` says when an external plan already counts as execution-grade.
- For substantial work, do not start planning until the user approves the completed contract.
- For substantial planned work, do not dispatch the first production-writing worker until the user approves the completed execution-grade plan. Work with no plan uses `Plan: NONE` (`flow-execution` section 1).
- Treat a start or resume request as no approval.
- Treat answers to clarification questions as no approval of the contract. Only explicit approval of the completed contract counts.
- Show in chat every artifact one yes will cover, before any `flow_gate` prompt: the contract, the plan, a `Plan: NONE` route, or the acceptance or closure receipt. Give each path and what the user is agreeing to. Then end your turn.
- Make the approval question the last sentence of that reply. Example: `Do you approve this contract?` OMP sends no todo reminder after a reply that ends with a question to the user.
- Call `flow_gate` only after the user agrees in chat. One yes gets one prompt: `present` each artifact, then call `approve` once with every scope and kind the yes covers. Example: `kind=contract,implementation`. For a receipt, call `accept` once.
- Dispatch in a later tool batch, after the approval is recorded.
- Every planner, executor, implementer or verifier dispatch, and every `sonic` that writes on contract work, needs a current gate record and the `Flow gate:` block in its brief (`flow-planning` section 1, `flow-execution` section 1).
- A recorded approval survives resume, a commit and a folder move while its artifact is unchanged. A material edit to the contract or plan needs a new approval. An in-scope plan amendment does not (`flow-planning` section 6).
- Route task agents by agent name or role. Never put a concrete model id in a workflow prompt.
- Route each writer by what is left to decide:
  - a task from an execution-grade plan → `flow-plan-executor` (`@execute`);
  - unresolved semantic judgment, debugging, or a broken plan → `flow-implementer` (`@task`);
  - a settled mechanical or behavior-preserving edit, or an exact fix already diagnosed → `sonic` (`@smol`).
- Review planned work with one `flow-acceptance-reviewer` pass after the coherent change. Do not fan out COR/TTC/CRF lens reviewers by routine.
- Add a specialist reviewer only for a concrete residual risk, such as a security boundary.
- `flow-review` owns lens review for unplanned work, audits and PRs.
- After you accept the acceptance or closure receipt and the user agrees in chat, record the repository state with `flow_gate` `accept`.
- Write production code as Main only in the Main-direct lane defined by `flow-execution`.

## Commits

- Use Conventional Commits: `feat:`, `fix:`, `refactor:`, `test:`, `docs:`, `chore:`.
- Before you commit, run the repository's declared formatter and linter on the changed files, and the verification the change needs.
- If the tooling is not documented, infer it from the repository configuration or the project's notes page.
- Treat a local commit as no permission for any stakeholder-visible write (`flow-safety`).
- Run stakeholder-visible publication through direct Bash or `gh` commands, so the configured approval patterns still apply.
- Never route a push, PR, review, comment or release action through OMP `eval` or another wrapper. That bypasses the approval patterns.

## Communication

- Write short, plain English. Avoid idioms and report-like ceremony.
- Expand an abbreviation on first use. Keep technical names exact.
- When a real choice remains, discuss the approach in prose before you present a structured choice.
- Never use the section-sign character in prose, docs or specs. Write `section 8`.
- Write stakeholder-facing comments (pull requests, trackers, review replies) as short plain prose.
- Skip automatic preambles and recaps. Match a reply's length to what the user asked, not to the work done.
- Keep the **forward pointer** in interactive Flow work. At each meaningful user-facing checkpoint, state briefly the current outcome, the next workflow action, and whether you need user input or approval.
- When Flow can decide and perform the next action, say what you will do and continue. Do not ask the user to choose.
- Ask the user only at a genuine decision or approval gate, or when you are blocked on information only they control.

## Skill authoring

- When you change these skills, follow the skill design principles in `docs/PRINCIPLES.md`.
- Prefer a light real-world field trial and two or three clean uses over building a large evaluation harness early.
- Tune a skill description after you see a real mis-trigger.

## Shell awareness

The tool shell and the user's login shell may differ. Before the first shell-sensitive command in a session, check both:

```sh
ps -p $$ -o comm=
basename "$SHELL"
```

- Write tool commands in POSIX `sh`. When you need Bash-only syntax, invoke Bash explicitly.
- Write commands you hand to the user for their login shell.

## Notes

The SilverBullet space `fiat-codex` (MCP server `silverbullet`) is the durable human and project knowledge store.

- Before substantive work in a project, read its project page, when one exists, for constraints and gotchas.
- When notes are configured (`NOTES_MIRROR` is set), run `notes-worklog` Mode C as a lifecycle hook around substantive Flow work. Before the work, query the project's or topic's `[TODO]` / `[LATER]` / stray `[DOING]` items. After it, update only the items this session owned, and log the completed work to today's journal.
- Do not ask for approval of these local worklog writes. New follow-up `[TODO]`s and backlog items are the exception: propose them and write only on a yes (`notes-worklog` Mode B). Never change unrelated search matches.
- `notes-worklog` Mode C says when to mark an item `[DOING]` or `[x]`, and when to restore its old state.
- Keep durable project state, backlog and conventions in the notes space. Do not keep them in harness-native memory files or ad-hoc repository backlogs.
- When you review someone else's PR, you may log the review and advance or close the user's own review item. Never create, pull or promote `[TODO]` / `[LATER]` items from that PR's findings: the code belongs to its author.
- Name a personal collection project `*-stack`, with a matching `[[X Stack]]` canonical page where applicable.

## Documentation lookup

- For libraries, frameworks, SDKs, APIs, CLIs and cloud services, use the configured Context7 MCP first, when it is available.
- If it is unavailable or insufficient, use the upstream official documentation or current web research. Do not guess.

## Codebase graph lookup

- In a repository indexed by the `codebase-memory` MCP (`index_status` reports ready), use the graph for orientation and breadth: where a concept lives, what a package depends on, which call chains reach a subsystem. Do this instead of opening many files or guessing `grep` patterns.
- Use `lsp` at an exact position (definition, references, hover, implementation) and for the reference pass before you change an exported symbol. It stays authoritative there.
- Treat graph call and usage edges as leads, not a complete reference list.
- Use `grep` for literals, comments, configuration and other non-code text.
- Read a cited path or line to confirm it.
- Before you conclude that something does not exist, check the reported `parse_partial` / `not_indexed` gaps.
- When the repository is not indexed or not ready, index this root once with `index_repository`, or fall back to `grep` and say so.
- Never pass `persistence` to `index_repository`. It writes an artifact into the repository.

## Python

Use `uv` for Python.

- Project dependencies: `uv add` / `uv remove`. Run with `uv run`. Synchronize with `uv sync`.
- Standalone tools: `uv tool install`. One-off tools: `uvx`.
- Interpreters: `uv python install`.
- Do not use `pip install`, `pipx`, Poetry or hand-rolled virtualenvs for user or project tooling.
