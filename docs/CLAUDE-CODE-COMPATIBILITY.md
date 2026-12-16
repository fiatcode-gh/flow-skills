# Claude Code on the web compatibility

The `claude-code/` plugin (`fiatcode`) runs Flow in Claude Code on the web. Its skills, agent bodies and always-on rules are generated from `omp/` by `tools/build-claude-code.py`; the guard (`claude-code/hooks/guard.ts` and `claude-code/hooks/guard/`) is hand-written around code generated from OMP's guards. Why it is built this way: [decisions/claude-code-web-port.md](decisions/claude-code-web-port.md). How to install it: [INSTALL.md](INSTALL.md#claude-code-on-the-web).

## What the port relies on

Checked against the Claude Code docs on 2026-12-15 and in a live cloud session on Claude Code 2.1.347 (the probe in the decision record). CI runs `claude plugin validate` and `claude plugin test` on 2.1.347 (`tests/claude-code-kit.sh`). The guard refuses gated actions below 2.1.339.

- A plugin added on claude.ai downloads into every cloud session at its start, with its skills, agents, `hooks/hooks.json` and the hooks module (a mod) it names.
- `SessionStart` and `SubagentStart` command hooks put each always-on file into context whole. Each hook string is capped at 10,000 characters, so each file is capped at 9,216 bytes in `tests/doctrine-budget.json`.
- The mod's `tool.call` and `agent.spawn` hooks refuse a call before it runs. A hook that throws is refused by its `.catch`.
- `$.ui.ask` holds a `tool.call` while it asks the person. It is the engine's `AskUserQuestion` dialog. No permission mode answers it, Auto included. Esc stops the whole turn.
- A mod's `tool.check` ask is not used. In Auto the host settles it without the person, and for a registered tool it hides the reason and offers Always allow.
- `CLAUDE_CODE_REMOTE` is `"true"` in a cloud session. The guard reads only this to tell the cloud. `$.session.info().isHosted` and `session.start` `isInteractive` are both `false` in a cloud session, and the agent's permission mode does not follow mode changes, so none of them is read.
- The session's folder is either `/home/user`, with the repository cloned after the session starts at `<folder>/<owner>/<repo>`, or the checkout itself (`/home/user/<repo>`). The clone has no `refs/remotes/origin/HEAD`, and the global git config rewrites `git@github.com:` and `ssh://git@github.com/` URLs to `https://github.com/` with `url.*.insteadOf`. The guard finds checkouts when it needs them (`claude-code/hooks/guard/cloud.ts`), never at session start.
- A registered tool is deferred: the model loads `mcp__fiatcode__flow_gate` with `ToolSearch` first. Its answer must be text; an object answer fails the call on the web, though the test kit accepts it.
- The session has no GitHub write tools. Its remote tools are `mcp__claude-code-remote__{add_repo, check_repo_access, register_repo_root, list_repos, subscribe_pr_activity, unsubscribe_pr_activity}`; the guard treats them as plain tools under the path rule. The GitHub proxy rejects GraphQL, so `gh pr …`, `gh issue …` and `gh api graphql` fail; `gh api` REST calls work.

## Mechanics map

Each rewrite in `tools/build-claude-code.py` follows one row. No rewrite changes a rule.

| OMP mechanic | Port wording |
|---|---|
| `task` tool, task agents, dispatch | the Agent tool, subagents |
| `hub`, Agent Hub (child asks Main) | the child returns `BLOCKED` with its question; Main continues it with `SendMessage` |
| `yield` | return its report |
| `todo` (`init`, `append`, `rm`, phases) | Claude Code's task list (`TodoWrite`), one item per stage |
| `skill://<name>[/<path>]` | the `fiatcode:<name>` skill [its `<path>` file] |
| `@plan` and the other role tokens | dropped; the agent's frontmatter carries model and effort |
| `scout` | the built-in `Explore` agent |
| `sonic` | `fiatcode:flow-mechanical` |
| bundled `reviewer` | `fiatcode:flow-cor-reviewer` |
| built-in `security-reviewer`, native `security_scan` | `fiatcode:flow-sec-reviewer` |
| OMP isolation, `isolated`, OMP-isolated | the Agent tool's `isolation: "worktree"` |
| `eval` | a script run through Bash |
| `lsp`, `ast_grep`, `ast_edit` | the `LSP` tool where present, `Grep`, `Edit` |
| OMP Plan mode | Claude Code plan mode |
| OMP's GitHub tool, `pr_checkout`, `pr_push` | `gh api` REST calls through Bash (`gh api repos/{owner}/{repo}/…`); author feedback works in a fresh clone under `"$review_tmp/clone"` |
| `gh pr …`, `gh issue …`, `gh api graphql` | the REST form `gh api repos/{owner}/{repo}/…` through Bash; an operation with no REST form (resolving a review thread) says it cannot run in a cloud session |
| `bash.patterns` approval prompts | the plugin guard's publication dialogs |
| OMP as the harness name, OMP request warnings | Claude Code; Claude Code's context or turn warnings |

## Known misses

The guard is a backstop for common shapes, not a sandbox. For each miss, the rule that still applies is named.

- **Other code that could answer the dialog.** Another mod, a managed hook, or another plugin's hook could answer an `AskUserQuestion` for the person. The guard cannot see them. Rule: `flow-safety`, approvals come only from the person; install no plugin or managed setting that answers questions.
- **Settings hooks the guard does not read.** Before each Flow dialog the guard reads `.claude/settings.json` and `.claude/settings.local.json` in the session's folder, in each session checkout and in the repository the action targets, and `~/.claude/settings.json`. A hook in any other settings file is not seen. Its matchers are tested as unanchored patterns, so it may refuse more than needed. Rule: as above.
- **Deliberate shell evasion**, as in OMP: wrappers, `sh -c`, `eval`, assembled paths and the residuals listed in [OMP-COMPATIBILITY.md](OMP-COMPATIBILITY.md) for the credentials guard, the stale refusal and the publication patterns. Rule: `flow-safety` on credentials and on publication.
- **The Bash tool keeps its own `cd`.** No event tells the guard the shell's current folder. In the cloud, a publication the guard cannot place in a repository is judged against every session checkout, so it may refuse more than OMP would. Locally such a publication is not stale-checked. Rule: `flow-integrating`, run `flow_gate action=status` before any push or pull request.
- **The session branch is a guess.** The cloud gives no signal, so the session branch is the first `claude/<name>` branch (the cloud names every session branch so) that a delivery is tried from in that checkout, and its remotes and their push URLs are recorded then. A `claude/<name>` branch that a local `refs/remotes/<remote>/HEAD` names asks; the guard never asks the remote for its default branch, because in the live session a mod's git reached no remote, and a cloud clone has no `refs/remotes/<remote>/HEAD`. So a repository whose default branch is itself named `claude/<name>` is not recognized as such. A remote URL, or a remote, changed before that attempt is recorded as the session's push URL or remote, and a `refs/remotes/<remote>/HEAD` rewritten before that attempt changes which branch counts as the default. Reloading the mod forgets the branch, and so does switching branch, so the next delivery asks or sets it again. Rule: the cloud delivery rule in the user instructions.
- **Delivery in any other form asks.** A push that names its checkout neither with `git -C <absolute checkout>` nor with a leading `cd <absolute checkout> && ` (the guard cannot see the Bash tool's own folder, and live the host dropped a leading `cd` from the command it ran), a draft pull request without that `cd` before a push has recorded the session branch, bare `git push`, a refspec, `HEAD`, extra flags, a remote other than the checkout's only one, a remote with more than one URL, or a pull request not in the exact draft form with its slug spelled out all show the dialog. So does a checkout that had more than one remote when the session branch was recorded, a push URL that changed since, and any `remote.<name>.push` or `remote.<name>.pushurl` setting; a git check that fails also asks. A `url.*.insteadOf` or `url.*.pushInsteadOf` setting is not refused by itself, because the cloud sets global ones: the push URL is compared after these rewrites (`git remote get-url --push --all`), so one added later that changes where the push goes asks. Rule: the cloud delivery rule.
- **A `gh api` pull-request call naming another repository** is not stale-checked unless a session checkout has that repository as a remote, as OMP does not check `gh pr … -R`. Rule: `flow-integrating`.
- **Claude Code's own Bash prompt.** In Accept edits it may follow an approved Flow dialog. It is the host's, not the guard's.
- **Credentials.** A symlinked `HOME` is followed only through the paths the guard resolves before it judges. An unknown `HOME` refuses. `Edit` of a credentials file is not refused, as in OMP. Rule: `flow-safety` on credentials.
- **Audits do not nest a search agent.** The `flow-audit-*` agents have no Agent tool, so they search with `Read`, `Grep`, `Glob` and Bash instead of starting `Explore`. Rule: `flow-review` audit lenses, unchanged.
- **Resolving a review thread** has no REST form, so it cannot run in a cloud session. The REST forms in `flow-review` author operations are not yet checked in a live session. Rule: `flow-review`; say what could not run.
- **Output and time limits fail closed.** A git or `find` run the guard needs that prints more than 4 MiB on a stream or runs past its time limit (30 s unless the guard sets one) refuses the call. The tree fingerprint allows 10 minutes. Rule: retry from a smaller checkout, or report it.
- **Module memory.** Presentations and the session branch live in the mod's memory, so a reload of the mod forgets them: present the artifact again before approving. The record in `.flow/runtime/gates.json` stays.
- **A stale acceptance blocks delivery too.** The exempt session-branch push and draft pull request are refused while the repository's recorded acceptance is stale. Recover with the closure review and `flow_gate accept`, or `flow_gate clear` for an integrated scope.
- **A reclaimed container loses `.flow/`.** The chat transcript is the durable copy: rewrite the artifacts from it and approve them again (`flow-artifacts` and the user instructions).
- **OMP-only words left in doctrine.** A few lines name tools a cloud session lacks, each behind a condition that does not hold there: `trace_path`/`search_graph` in `flow-debugging` (only in an indexed repository) and the notes steps in `flow-review` (only when notes are configured).
- **Local Claude Code.** Not supported. Off Linux every gated action is refused; on a local Linux machine the guard runs as in the cloud but without the cloud delivery exemption, and nothing tests it.

## Upgrade check

After Claude Code changes, run:

```sh
sh tests/claude-code-kit.sh
```

Raise `CC_VERSION` there only after the kit passes, then repeat the live session in [PORTING.md](PORTING.md) on the web.
