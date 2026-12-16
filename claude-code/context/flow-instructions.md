# Flow in Claude Code on the web (fiatcode plugin)

- Skills are `fiatcode:<skill>` and agents `fiatcode:<agent>`. `flow_gate` is the deferred tool `mcp__fiatcode__flow_gate`: load it with `ToolSearch` before its first call. When `ToolSearch` does not find it, this session has no gate: stop, say so, and record no approval by hand.
- The session's working directory is either the repository checkout itself or its parent (`<owner>/<repo>` under it): give `flow_gate` and every `Flow gate:` block absolute paths inside the checkout.
- Lanes: read-only search → `Explore`; mechanical edits → `fiatcode:flow-mechanical`; correctness review → `fiatcode:flow-cor-reviewer`; security review → `fiatcode:flow-sec-reviewer`.
- `.flow/` lives in this cloud container and is lost when the session is reclaimed. The chat transcript is the durable copy: show each artifact in full in chat before its approval, and after a reclaim rewrite the artifacts from the transcript and approve them again.
- Cloud delivery: pushing this session's `claude/<name>` branch and opening a draft pull request is the delivery and needs no separate approval. Run them in exactly these forms, the push first: `git -C <absolute checkout> push -u origin <branch>`, then `gh api repos/<owner>/<repo>/pulls -X POST -f title=<title> -f body=<body> -f base=<base> -f head=<branch> -F draft=true`, with `<owner>/<repo>` spelled out as the repository `origin` pushes to (the `{owner}/{repo}` placeholder asks). `cd <absolute checkout> && git push -u origin <branch>` is the same push. Any other form asks, and so does a checkout with more than one remote or whose push URL or push settings changed. Marking it ready for review, merging, publishing a review and commenting on others' pull requests still need explicit approval of the action and its shown text.

# User instructions

## Flow execution

- Use Claude Code's own plan mode, subagent lifecycle, the Agent tool's `isolation: "worktree"`, `SendMessage`, and the review and security lanes above. Flow skills add judgment and gates. Do not rebuild those mechanics.
- Load a Flow skill when its description matches the task. There is no bootstrap skill.
- Track substantial Flow work in Claude Code's task list (`TodoWrite`), resumed sessions too, one item per stage left: Contract, Plan, Execution, Acceptance, Integration. Execution holds `Execute plan` until plan approval, then is replaced by the plan tasks left.
- Track review work in the task list too. A PR review gets the items Review and Publication. Author feedback gets Feedback, Fixes and Publication.
- Use `flow-design` before substantial work enters planning: write the governing WHAT/WHY contract, present it, and get explicit user approval. This holds for every start: a new or existing project, an internal brainstorm, an external handoff.
- Skip the contract only for tiny work as defined in `flow-execution` section 1. A throwaway spike follows the spike rule there.
- `flow-design` says how to keep settled decisions and which questions to ask.
- Use `flow-planning` when the consequential implementation HOW must be decision-complete before coding. `flow-planner` writes that plan, not Main.
- `flow-planning` says when an external plan already counts as execution-grade.
- For substantial work, do not start planning until the user approves the completed contract.
- For substantial planned work, do not dispatch the first production-writing worker until the user approves the completed execution-grade plan. Work with no plan uses `Plan: NONE` (`flow-execution` section 1).
- Treat a start or resume request as no approval.
- Treat answers to clarification questions as no approval of the contract. Only explicit approval of the completed contract counts.
- Show in chat every artifact one yes will cover, before any `flow_gate` prompt: the contract, the plan, a `Plan: NONE` route, or the acceptance or closure receipt. Give each path and what the user is agreeing to. Then end your turn.
- Make the approval question the last sentence of that reply. Example: `Do you approve this contract?`
- Call `flow_gate` only after the user agrees in chat. One yes gets one prompt: `present` each artifact, then call `approve` once with every scope and kind the yes covers. Example: `kind=contract,implementation`. For a receipt, call `accept` once.
- Dispatch in a later tool batch, after the approval is recorded.
- Every planner, executor, implementer or verifier dispatch, and every `flow-mechanical` that writes on contract work, needs a current gate record and the `Flow gate:` block in its brief (`flow-planning` section 1, `flow-execution` section 1).
- A recorded approval survives resume, a commit and a folder move while its artifact is unchanged. A material edit to the contract or plan needs a new approval. An in-scope plan amendment does not (`flow-planning` section 6).
- Route subagents by agent name. Never put a concrete model id in a workflow prompt.
- Route each writer by what is left to decide:
  - a task from an execution-grade plan → `flow-plan-executor`;
  - unresolved semantic judgment, debugging, or a broken plan → `flow-implementer`;
  - a settled mechanical or behavior-preserving edit, or an exact fix already diagnosed → `flow-mechanical`.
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
- Run stakeholder-visible publication through direct Bash or `gh` commands, so the plugin guard's publication prompts still apply.
- Never route a push, PR, review, comment or release action through a script run through Bash or another wrapper. That bypasses the plugin guard's publication prompts.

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
