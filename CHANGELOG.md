# Changelog

Versions follow SemVer as described in the Versioning section of `docs/REFERENCE.md`.

## 6.5.0 — 2026-12-29

The Anthropic lineup moves from Sonnet 5.5 to Sonnet 5.6.

### Changed
- Anthropic lineup, in OMP and the Claude Code plugin: every Sonnet role (`smol`, `tiny`, `commit`, `vision`) runs on Sonnet 5.6 at its existing effort. The Opus roles stay on Opus 5.6.

## 6.4.0 — 2026-12-22

The Anthropic lineup moves from Opus 5.5 to Opus 5.6.

### Changed
- Anthropic lineup, in OMP and the Claude Code plugin: every Opus role (`default`, `execute`, `task`, `review_aux`, `plan`, `slow`, `critical`) runs on Opus 5.6 at its existing effort. Sonnet 5.5 keeps the little-change lanes.

## 6.3.0 — 2026-12-18

Sessions call the SilverBullet notes tools right the first time, without a `--help` call before each one.

### Added
- `silverbullet-mcp`, a rule OMP injects once, at a session's first `mcp__silverbullet_` call. It gives one working call per notes tool and the argument mistakes behind most failed calls: `read` takes the page in `--page`, `write` takes content in `--content`, and `edit` calls are built with `jq`. Sessions that never touch the notes load nothing.

### Changed
- The notes skills point to `rule://silverbullet-mcp` instead of running each tool's `--help` before first use.

## 6.2.0 — 2026-12-16

Flow runs in Claude Code on the web again, as a plugin you add from claude.ai. Nothing you already installed needs to change.

### Added
- Flow for Claude Code on the web (cloud sessions): on claude.ai, add the marketplace `fiatcode-gh/flow-skills` and the plugin `fiatcode`. It brings the Flow skills, the Flow agents, and the always-on Flow rules into every session and every subagent. See `docs/INSTALL.md`.
- The plugin enforces Flow in code, as OMP does:
  - a planner, writer or evidence verifier, or a finished writer you resume, is refused without a current approval;
  - approvals are kept in a record that only `flow_gate` writes, and only after a dialog that you answer with `Approve`;
  - reading a credentials file, by file tool or shell, is refused;
  - every publication command asks you first, and a push, a pull request or a merge is refused while the repository's recorded acceptance is stale. Pushing the session branch and opening a draft pull request is the delivery and does not ask.
- Local Claude Code (CLI, IDE, desktop) is not supported. Known gaps are listed in `docs/CLAUDE-CODE-COMPATIBILITY.md`.

## 6.1.0 — 2026-12-11

Flow closes the doctrine gaps behind the slips that recurred on the 2026-12-10 field-trial audit, and the one break that printed a stored key. It also fixes the guard defects the same audit found.

### Added
- The governance guard refuses `git push`, `gh pr create` and `gh pr merge` aimed at a repository whose recorded acceptances are all stale, and names the stale scopes.
- The flow-skills mark, icon and favicon in `icons/`, light and dark; the README shows the mark.

### Changed
- The README is now a short front page; its long sections moved to `docs/GETTING-STARTED.md`, `docs/INSTALL.md`, `docs/ADAPTING.md` and `docs/REFERENCE.md`.
- `flow-execution`: operations work (server restarts and config, image bumps and deploys, history rewrites and force pushes, repository and registry deletions) runs in its own lane: a contract and a `Plan: NONE` route that names Main, the recovery checkpoint first, and a yes for each remote or destructive command or batch. It is never tiny.
- `flow-execution`: on planned work, every multi-step acceptance capture goes to `flow-evidence-verifier`: device, emulator, browser, headless harness and live-host checks. Main keeps one short observation after `accept`. The verifier may drive a live host or headless harness its brief authorizes.
- `flow-execution`: the recovery checkpoint also comes before the dispatch of a plan task whose executor runs device, emulator or live-host commands.
- `flow-evidence`: a docs-only or test-only edit after an acceptance or closure review that passed, before or after `accept`, needs a written reason, not a new closure review; a docs-only fix for a CHANGES finding still gets a closure review. A rebase or merge after acceptance counts by its diff against the accepted tree. A fixture captured after acceptance is a test-only edit. `CLAUDE.md`, `AGENTS.md`, skills, agents and rules are production.
- `flow-safety`: writers that run at the same time in one repository are each OMP-isolated, or they run one at a time. Every Flow agent and Main keep scratch files under `mktemp -d`. No command may print a stored credential (`claude mcp get`, `gh auth token` and the like); check such configuration with a scratch `HOME` or a count of matches.
- `flow-integrating` fires before any push, PR, merge or deploy of finished Flow work, with `flow_gate action=status` first: any `stale` line blocks it, and the governance guard also refuses push and PR on a stale acceptance.
- `flow-planning`: a plan reading that narrows, relaxes or overrides a contract clause is a contract amendment, shown with the plan and approved with it in one `approve kind=contract,plan`.
- `flow-review`, in OMP and Open WebUI: a PR that changes only documents gets COR alone, against the code it describes, and a re-review names each lens it does not re-run and why. In OMP, a review of someone else's PR creates no refs, branches, remotes or worktrees in the user's checkout, so it never uses `pr_checkout`; a worktree under `review_tmp` is for author feedback on the user's own PR only.
- `notes-worklog` writes the `[/]` item when work starts, not at session end.

### Fixed
- The credentials guard reads `bash` text as shell words, so jq and yq programs, search patterns, quoted prose, `ssh` checks, heredoc text, prose in `eval` strings and reads of `.env.example:N` are no longer refused. Every `grep` of a credentials file, quiet or counting, stays refused. A mention the guard cannot show is harmless is refused as before, and so is every mention in a command or `eval` code that can run what it generates (a pipe into a shell, a script it writes and then runs, a shell function, alias or `PATH` change, a commit message or `printf -v` text beside another command, code that runs a command). Deliberate evasion of the guard is a listed gap in `docs/OMP-COMPATIBILITY.md`: it is a backstop, not a sandbox.
- The credentials guard refuses `claude mcp get`, `gh auth token`, bare `env` and bare `printenv`, and a reader of a variable set in the same command to a credentials path. Its refusal says the call was refused before it ran. Piping their output to `| grep -c` stays allowed, and so does a scratch `HOME` (a literal path or `$(mktemp -d)`) for `claude mcp get` and `gh auth token`.
- `flow_gate` works with a worktree or another repository: `present` takes an absolute path in any checkout's `.flow/`, `accept`, `status` and `clear` take `repo`, and the Flow gate block may give absolute Contract and Plan paths. Outside git it explains how to name a repository. The `accept` prompt names the repository it binds when that is not the session checkout.
- Re-approving an unchanged contract keeps the plan, implementation and acceptance records.

## 6.0.0 — 2026-12-09

This repository now maintains Flow for OMP and Open WebUI only. The Claude Code and OpenCode ports are gone; a new guide, `docs/PORTING.md`, tells an agent how to port Flow to another harness. Tag `v4.2.0` ships both ports, in `claude-code/` and `opencode/`.

### Breaking: action needed
- Claude Code: uninstall the plugin and the marketplace. The installed copy no longer gets updates.

  ```sh
  claude plugin uninstall fiatcode@flow-skills
  claude plugin marketplace remove flow-skills
  ```

- OpenCode: remove the links `flow-opencode install` made under `~/.config/opencode/`: `AGENTS.md`, `skills`, `agents`, `profiles`, `opencode.json` and `plugins/flow-guard`. Remove only links that point into this checkout; real files such as `cli.json` and `opencode.jsonc` stay. From the checkout:

  ```sh
  d=${XDG_CONFIG_HOME:-$HOME/.config}/opencode
  for f in "$d/AGENTS.md" "$d/skills" "$d/agents" "$d/profiles" "$d/opencode.json" "$d/plugins/flow-guard"; do
    case $(readlink "$f" 2>/dev/null) in "$(pwd -P)"/opencode/*) rm "$f" ;; esac
  done
  ```

  On Windows, delete the same links under `%USERPROFILE%\.config\opencode`. To keep using a port, check out `v4.2.0` and install it from there.

### Added
- `docs/PORTING.md`: what carries over from `omp/`, what each OMP mechanic does and what a port must provide, the five behaviors a port enforces in code, how to verify a port, and where the reference ports live.

### Removed
- `claude-code/`, `opencode/` and `.claude-plugin/marketplace.json`, with their tests, budget entries, validator checks and CI steps. The Windows CI job no longer installs OpenCode or Node.
- `docs/OPENCODE-COMPATIBILITY.md`, and the port sections of `docs/EXTERNAL-INTEROP.md`, `docs/MODEL-ROUTING.md` and `docs/WINDOWS.md`.
- The version copy in the plugin's `plugin.json`. The version now shows in `VERSION`, the Open WebUI first line and `doctor` only.
- The `runtimeShell` cases in `tests/fixtures/guard-cases.json`, which only the ports' shell checks answered; the guard case table now runs against OMP alone.

## 5.0.0 — 2026-12-09

OMP profiles use a colour-blind dark theme, `okabe-ito-night`, which the repository now ships and links into each profile.

### Breaking: action needed
- OMP: run `./omp/bin/flow-omp install` so each profile gets the new `themes/` link. Without it, OMP cannot find `okabe-ito-night`, falls back to its built-in dark theme and shows a warning. Move any existing real `themes/` directory in a profile aside first; the installer refuses to replace it.

### Added
- `omp/themes/okabe-ito-night.json`: the Okabe-Ito palette, safe for red-green colour blindness. Diffs and success are blue, errors and removals orange; message, tool and status-line backgrounds are transparent, and the user's prompts sit on a dark blue bar.
- `flow-omp` and `flow-omp.ps1` link `themes/` like `rules/` and `skills/`, and `verify` checks the link.

### Changed
- The `openai-codex`, `anthropic` and `commandcode` profile configs set `theme.dark` to `okabe-ito-night`.

## 4.2.0 — 2026-12-02

Unstarted work has one home: its project's `<Project> Backlog` page. Journals log only work that happened. The author's dashboard and open items are updated separately in the notes space.

### Changed
- `notes-worklog`, in OMP, Claude Code and OpenCode: every `[ ]` lives on its `<Project> Backlog` page, under `## Next` (soon) or `## Open` (someday), never on a journal. `## Next` sits above `## Open` and exists only while it has items; order inside a section is priority. When no project fits, the agent asks which page.
- Follow-ups the user confirms are Backlog items: under `## Next` when the user says soon, else under `## Open`.
- An owned `[/]` that stops unfinished goes back to the top of its Backlog's `## Next` as `[ ] <text> (from [[Journal/<origin day>]])`, not back to `[ ]` on the journal.
- Mode A's query returns each Backlog item's `section` (`Next` or `Open`) and a `hint` in place of `stale`. A journal `[ ]` gets the hint "belongs on a Backlog page" at any age, replacing the 60-day hint; the 14-day hint for a stray `[/]` stays.
- The Notes rules in each harness, `docs/PRINCIPLES.md` and the Open WebUI prompt no longer treat a journal `[ ]` as the user's agenda; `page-archetypes.md` lists the Backlog page.

## 4.1.0 — 2026-12-01

Work in the notes space follows one lifecycle on the four task states: each piece of work keeps one open item, on the day it started, and its detail lives in one place. The author's dashboard and open items are updated separately in the notes space.

### Changed
- `notes-worklog`, in OMP, Claude Code and OpenCode, has a Lifecycle section. Work finished or cancelled on a later day gets its headline and detail on that day, and the original item becomes `[x] <text> → [[Journal/<day>]]` (or `[-]`). A step done on a day in between is a normal `[x]` that links the original day. Unfinished new work is written as `[/]` with a resume pointer. A blocked `[/]` starts with `waiting on <who/what>:`. Starting a backlog item moves it to today's journal as `[/] <text> (from [[<Project> Backlog]])`. Every `[-]` says why in one sub-bullet.
- A `[/]` is the user's work in progress across sessions; a session that resumes the work adopts the item. It is stray when no journal entry has touched it in 14 days, a hint like the 60-day hint for a journal `[ ]`. Mode A's query returns both hints.
- Mode A no longer copies an item into today: open work lists each piece of work once.
- The Notes rules in each harness query open `[ ]` and `[/]` items, not "stray `[/]`" ones.
- `tests/validate.py` fails when a port's `notes-worklog` differs from OMP's beyond its harness differences (Claude Code's Cloud sessions paragraph and PR-review pointer).

## 4.0.0 — 2026-12-01

The notes space now has four task states, each one character: `[ ]` open, `[/]` in progress, `[x]` done and `[-]` cancelled. Every harness reads and writes only those.

### Breaking: action needed
- Your notes space must use the four markers. Change `[TODO]` to `[ ]`, `[DOING]` to `[/]`, and `[CANCELLED]` and `[DECLINED]` to `[-]`; turn `[PARKED]` items into plain bullets under a `## Parked` heading on their backlog page. The skills no longer find or write `[TODO]`, `[DOING]`, `[LATER]`, `[WAITING]`, `[NOW]`, `[PARKED]`, `[DECLINED]` or `[CANCELLED]`. The author's space is migrated separately.
- Claude Code: run `claude plugin marketplace update flow-skills`, then `claude plugin update fiatcode@flow-skills`, and restart.
- Open WebUI: re-import `open-webui/system-prompt.md`.

### Changed
- `notes-worklog`, in OMP, Claude Code and OpenCode: open work is every `[ ]` and `[/]` task outside `Library/`. On a journal a `[ ]` is the user's agenda; on a `<Project> Backlog` page it is a parked idea. A `[/]` that no session owns is stray.
- The stale hint is a journal `[ ]` older than 60 days. The 180-day hint for `[LATER]` is gone with that state.
- Follow-ups are `- [ ]`, in the journal or on the backlog page; when each is proposed does not change. Mode C turns an owned `[ ]` into `[/]` when work starts, then `[x]` when done, or back to `[ ]` when it stops unfinished. Cancelling writes `[-]`.
- Claude Code cloud sessions find open work by grepping the mirror for `- [ ]` and `- [/]`.
- The Open WebUI prompt describes the notes as the SilverBullet space `fiatcode-gh/fiat-codex` read through GitHub, with the four markers.
- `tests/validate.py` fails when a notes skill, a Notes rule or the Open WebUI prompt offers a retired state as a marker.

## 3.0.0 — 2026-12-01

The notes skills now work with the author's SilverBullet notes space through its MCP server: every read and write goes through the `silverbullet` tools, and the only local copy is a read-only mirror that OMP reads memory from.

### Breaking: action needed
- Set `NOTES_MIRROR` to a read-only clone of the notes repository that a timer keeps pulled. Drop `WEFT_GRAPH` and `WEFT_PROJECT`; `NOTES_PROJECT` replaces `WEFT_PROJECT`.
- Add the `silverbullet` MCP server in each harness's own config and sign in, consenting only to the `fiat-codex` space. The repository ships one example per harness, all with the same servers (Context7, `codebase-memory`, `silverbullet`): OMP, copy `omp/mcp.example.json` into each profile's `mcp.json`, then `/mcp reauth silverbullet`; Claude Code, add the servers of `claude-code/mcp.example.json` at user scope with `claude mcp add-json --scope user`, then `/mcp`; OpenCode, copy `opencode/mcp.example.jsonc` to a user-owned `~/.config/opencode/opencode.jsonc` beside the linked `opencode.json`, then `opencode mcp auth silverbullet`.
- Claude Code: run `claude plugin marketplace update flow-skills`, then `claude plugin update fiatcode@flow-skills`, and restart.
- Claude Code cloud environments: replace `WEFT_GRAPH` and `WEFT_GRAPH_REPO` with `NOTES_MIRROR` and `NOTES_MIRROR_REPO`.
- Open WebUI: re-import `open-webui/system-prompt.md`.

### Added
- The repository is licensed under MIT (`LICENSE`), so anyone may use, change and port it; the Claude Code plugin declares `"license": "MIT"`. The README is rewritten for visitors: what Flow is and why, what a session looks like, install per harness, and which parts are personal to the author and how to adapt them.
- Claude Code: the guard lets SilverBullet's MCP `lua` tool (`mcp__silverbullet__lua`) run, so agents can query a SilverBullet space as they already could in OMP. Its Lua runs on the SilverBullet server, which the guard cannot see into; what it may do there is set on the server (spaces consented, Runtime API, shell access). The allow matches only a server named `silverbullet` in the client config; the call's single-line strings still meet the secret-file and `.flow/runtime` checks, and every other tool that runs code stays refused. Claude Code still asks before the call unless your settings allow it. Why, and the risks weighed, in `docs/decisions/silverbullet-lua-guard.md`.

### Changed
- `weft-worklog`, `weft-memory` and `weft-maintenance` are now `notes-worklog`, `notes-memory` and `notes-maintenance`, in OMP, Claude Code and OpenCode. They read and write only through the `silverbullet` MCP tools, never a file on the laptop.
- Claude Code cloud sessions only read the notes: `notes_mirror` clones `NOTES_MIRROR_REPO` into `NOTES_MIRROR`, and every notes write is skipped. It replaces `weft_guard` and `weft_publish`.
- OMP injects memory from `${NOTES_MIRROR}/AI Memory.md` inside `<notes-memory>`, and shows a notice when the mirror is missing, is not a git clone, has no hub or cannot read it, or was never pulled or last pulled more than 24 hours ago.
- The Claude Code session-start hook states which notes setup the session has, from `NOTES_MIRROR` and `NOTES_MIRROR_REPO`.
- A memory page that graduates from the hub starts with frontmatter (`scope`, `source`, `recorded`).

### Removed
- `weft_guard`, `weft_branch` and `weft_publish`, and with them the pre-approved push of the notes graph from a cloud session.

### Fixed
- OpenCode: `flow-opencode doctor` reports the main-model SKIP that names the OpenCode version only when the profile's own server answered `model.default` with null data. A profile server that reports no listening URL, a `model.default` call on it that fails, and an answer that is neither a model nor null are now each a FAIL naming that cause.

## 2.0.0 — 2026-11-28

Claude Code and OpenCode now enforce the Flow gates themselves, as OMP does: approvals go through a `flow_gate` tool with its own prompt, dispatches are checked against current approvals, and acceptance binds the working tree.

### Breaking: action needed
- Claude Code: run `claude plugin marketplace update flow-skills`, then `claude plugin update fiatcode@flow-skills`, and restart, so the plugin loads the new hooks module (needs Claude Code 2.1.299 or later); 1.4.0 has no guard.
- OpenCode: rerun `opencode/bin/flow-opencode install` to link the `flow-guard` plugin, then `flow-opencode doctor` to check it is active. The `flow_approve` and `flow_check` shell functions are gone; record approvals with `flow_gate`.
- Every port: an acceptance recorded before this release reads stale once; record it again.

### Added
- Claude Code: the `fiatcode` plugin ships a hooks module (`claude-code/hooks/guard.ts`) that enforces the Flow gates inside Claude Code's own process. It adds the `flow_gate` tool, with the plugin's own dialog for `approve` and `accept`; a gate on every `Agent` dispatch and resume that starts a planner, writer or verifier, against current approvals; acceptance bound to the working tree; refusal of file-tool writes, shell commands and other tools' input strings that reach `.flow/runtime/` (shell commands are checked as text, paths glued to redirects, options and assignments included; the known misses say what that cannot see); the secret-file refusal on `Read`, `Grep`, `Bash`, `PowerShell` and `Monitor`, and on other tools' input strings, keys included, that name a credentials file existing under the session directory or the repository root; refusal of `Workflow` and of tools that run code the guard cannot inspect; and publication prompts, which ask and never refuse, on `Bash`, `PowerShell` and `Monitor`. It needs Claude Code 2.1.299 or later and refuses gated dispatch and `SendMessage` below it; `docs/EXTERNAL-INTEROP.md` lists what it misses.
- Claude Code: the port gains `flow-evidence-verifier`, gated on a current acceptance and a complete evidence capsule.
- `tests/guard-cases.test.mjs`: the shared case table runs against the Claude Code port as a third adapter beside the OMP and OpenCode ones, and requires the same digests and fingerprints.
- `omp/extensions/flow-credentials-guard.ts`: a guard that refuses, without asking, any tool call that would print a credentials file (`.env` files, `mcp.json` and `.mcp.json`, the OpenCode `service.json`, credentials files, private keys). It covers `read`, `grep`, and `bash` or `eval` text that reads one. Loading a file into a program stays allowed (`--env-file`, or sourcing in a quiet subshell). It is a backstop, not a sandbox; `docs/OMP-COMPATIBILITY.md` lists what it misses.
- OpenCode: `opencode/opencode.json` denies `read` on the same secret files through `permission.read` rules. It denies every `.pem` file, public certificates included.
- `flow_gate approve` takes several scopes and several kinds separated by commas, and `accept` takes several scopes, all behind one approval prompt. One chat yes for a contract and its `Plan: NONE` route is now one prompt.
- In-scope plan amendments: lines under the last line of a plan that is exactly `## In-scope amendments` stay out of the plan digest, so a fix inside the approved contract needs no new approval. The Claude Code port's hooks module and the OpenCode `flow-guard` plugin hash plans the same way.
- The governance guard checks a `sonic` that carries a `Flow gate:` block like an executor, and checks a message to a parked writer like a new dispatch. A message to a live agent always goes through.
- OpenCode: the `flow-guard` plugin (`opencode/plugins/flow-guard/`) enforces the Flow gates. It adds the `flow_gate` tool; a gate on every `subagent` call that starts a planner, writer or verifier, or follows up a finished one, against current approvals; protection of `.flow/runtime/`, which only `flow_gate` writes; acceptance bound to the working tree; and the secret-file refusal on `read`, `grep` and `shell`. It needs OpenCode 2.2.5 or later; `docs/OPENCODE-COMPATIBILITY.md` lists what it misses.
- OpenCode: the `flow-evidence-verifier` agent, with a route in each profile, and the evidence order of `flow-execution` that dispatches it.
- `tests/guard-cases.test.mjs`: one case table run against the OMP guards and the OpenCode plugin.
- OpenCode: an `ask` primary agent replaces the built-in `plan`, which `opencode/agents/plan.md` turns off. `ask` offers `build`'s tools, but every edit, every shell command and every subagent dispatch asks first; a dispatched subagent runs under its own agent's permissions, so it would otherwise change files or run shell commands without a prompt. As OpenCode does for `plan`, the `flow-guard` plugin stores one reminder of that in the session when it switches to `ask` and one that the limits are lifted when it switches back, and restores one a request lost to compaction. `ask` runs on `build`'s model and effort in each profile, so a Shift+Tab switch keeps the model, effort and tool list; `doctor` checks the model and effort, and `install` ends with a note to keep `session.permissions` at `"prompt"`.

### Changed
- Command Code routing, in OMP and OpenCode: `slow` and `critical` move to DeepSeek V4.1 Flash `high` and GLM-5.3 leaves the profile. DeepSeek leads the independent comparisons and costs roughly a thirteenth as much per test, so the cross-family acceptance check was not buying capability. GLM-5.3 also never ran in OMP: the catalog routes it to Command Code's Responses endpoint, which rejects OMP's message items for missing `type` and returns 400. Evidence and the two remaining GLM-5.3 edges are in `docs/MODEL-ROUTING.md`.
- OpenCode: approvals are recorded through `flow_gate`, one permission prompt per yes, instead of the `flow_approve` and `flow_check` shell functions, which leave `opencode/AGENTS.md`. An OpenCode acceptance now binds the working tree, so an older `accept` line reads stale once; record it again.
- OpenCode: `flow-opencode install` links the plugin into `~/.config/opencode/plugins/`, and `doctor` reports whether it is active.
- Anthropic lineup, in OMP, Claude Code and OpenCode `claude-agent`: Fable 5.2 is dropped because it used up the plan allowance too fast. The planner (`plan`), the acceptance reviewer (`slow`) and `critical` run on Opus 5.5 at `high`. For a critical case, switch a role to Fable for one session only.
- `flow_gate accept` binds the working tree's content, not the commit, so committing the accepted tree or moving the folder keeps it current. An acceptance recorded before this change reads stale once; record it again.
- Approval records hold the artifact path relative to the repository, so a moved or renamed checkout keeps its approvals. Older records are still read.
- The tiny limit in `flow-execution` counts only hand-written production lines: the change's tests, CHANGELOG entry, docs and generated lines do not count. Skills, agents and rules are production.
- A finished subagent gets a follow-up only within 5 minutes of its last reply; after that, Flow starts a fresh agent. OMP parks an idle subagent after 7 minutes, and the first message after a park re-reads its whole context.
- On tiny work, Main may run one short device or browser check itself after the recovery checkpoint.
- Review work keeps an OMP `todo` list: Review and Publication for a PR review; Feedback, Fixes and Publication for author feedback.
- A reply that stops for an approval ends with the approval question, so OMP sends no duplicate todo reminder.
- `flow-evidence-verifier` lists `eval`, so it can drive a browser criterion with the `browser` helper.
- OpenCode: the `flow_gate` permission prompt names each pair's artifact path (`flow_gate approve contract demo (.flow/contracts/demo.md)`) and `accept` ends with `(working tree)`, because a different file presented under the same scope looked identical in the prompt.

### Removed
- The `blog-post` skill. It writes into one checkout, so it now lives in the `site` repository as an OMP project skill (`.omp/skills/blog-post`) and loads only in sessions started there.

### Fixed
- A dispatch sent in the same tool batch as its `flow_gate approve` now fails with a message that says the approval is presented but not recorded yet, instead of "artifact changed after approval".
- OpenCode: `flow-opencode doctor` no longer fails every profile's main-model check on OpenCode 2.4.1, which answers a one-shot `model.default` before the profile's model is set. It asks a server started for the profile once its plugins load, and reports a SKIP naming the version when even that gives no model.

## 1.4.0 — 2026-11-11

In the Anthropic lineup, Opus takes over execution, implementation and lens review, Fable 5.2 takes over acceptance, and Sonnet keeps only the little-change lanes.

### Changed
- Anthropic lineup, in OMP, Claude Code and OpenCode `claude-agent`: the plan executor, implementer and lens/audit reviewers run on Opus 5.5 (was Sonnet 5.5) at their existing effort, and the acceptance reviewer (`slow`) runs on Fable 5.2 at `high` (was Opus 5.5 `medium`). Sonnet 5.5 keeps only the little-change lanes (`smol`, `commit`, `vision`) and takes over `tiny` titles at `low` from Haiku 5.5, which the profile no longer uses.

## 1.3.0 — 2026-11-10

The planner and `critical` escalation move to Claude Fable 5.2, and the sh installers work on uutils coreutils.

### Changed
- The planner and `critical` escalation run on Claude Fable 5.2 at `high` (was Fable 5.1), in the OMP `anthropic` profile; the Claude Code planner uses `claude-fable-5-2`. The OpenCode `claude-agent` planner keeps the `fable` alias, which Claude Code 2.1.321 and later resolve to Fable 5.2.
- The OMP `anthropic` and `commandcode` profiles take OMP's own saved form: no comments or quotes, plus `setupVersion: 3` and `update.auto`. `anthropic` also gains `tui.textSizing`, `tui.completeScrollback` and `display.shimmer`; `commandcode` drops its empty web search order. The reasons behind each model choice stay in `docs/MODEL-ROUTING.md`.
- `WINDOWS-CHECKS.md` lists the checks to run for 1.2.0 on a real Windows machine.

### Fixed
- The sh installers refuse a dangling link with a `/../` or `/./` segment under the previous checkout name on uutils coreutils too (Ubuntu 26.04, the current `ubuntu-latest`). Its `readlink -f` resolves a path behind a missing folder instead of failing, so such a link was relinked. The installers now check the raw link target, as the PowerShell installers do.

## 1.2.1 — 2026-11-03

The PowerShell installers now follow the same link rules as the sh ones, and a few test gaps from the 1.2.0 review are closed.

### Fixed
- On Linux and macOS, the PowerShell installers resolve each link and the checkout itself with `readlink -f`, as the sh installers do. A working relative link with `..` into the checkout is relinked. A link that only looks like it points into the checkout, through `..`, a chain of links or a linked folder, is refused. The checkout is also found when you reach it through a linked folder, such as `/home -> /var/home`.
- On Windows, a broken folder link under the checkout whose target holds `..` or `.` is refused again, instead of being replaced.

### Changed
- `docs/WINDOWS.md` says how to capture or filter launcher output: run the launcher with `pwsh -NoProfile -File`.
- The validator runs the PowerShell doctors with no `omp` or `opencode` on `PATH`, so Windows CI no longer starts a real `opencode serve`.
- New test: `flow-opencode.ps1 run` passes OpenCode's exit code through.

## 1.2.0 — 2026-11-03

Flow now runs on native Windows with OMP, Claude Code and OpenCode, with Git Bash as the agent shell. Windows support is CI-tested, not yet field-tested on a real machine.

### Added
- `omp/bin/flow-omp.ps1` and `opencode/bin/flow-opencode.ps1`: PowerShell 7 launchers with the same commands and safety rules as the `sh` installers. They create real symlinks and stop before changing anything when Windows does not allow symlinks (turn on Developer Mode or use an elevated shell).
- `flow-opencode.ps1 run <profile>` sets OpenCode's shell to Git Bash for that launch only. OMP and Claude Code need no shell setting.
- `docs/WINDOWS.md`: prerequisites, install, the shell rule per harness, Git Bash notes and the manual checks still open.
- A `windows-latest` CI job: the validator, both PowerShell installer tests (including the Developer Mode stop), the `sh` tests under Git Bash, and checks against real OMP and OpenCode installs.

### Fixed
- Both `sh` installers resolve a symlinked launcher (such as `~/.local/bin/flow-omp`) to its checkout. Before, `flow-opencode` run from `~/.local/bin` looked for the repository in the wrong place.

### Changed
- `tests/run.sh` also runs the PowerShell tests when `pwsh` is on `PATH`, and a new test runs the Claude Code session-start hook.
- `.gitattributes` keeps every file LF, so the `sh` scripts work in a Windows checkout.

## 1.1.0 — 2026-11-02

Flow agents in the Claude Code and OpenCode ports now run on the model and effort of their OMP role, OpenCode gains a Command Code profile, and the Command Code routing changes after a look at real-world reports.

### Added
- OpenCode `commandcode` profile (`flow-opencode run commandcode`), using OpenCode's built-in Command Code provider. Store the key once with `/connect` (provider `commandcode`); it never goes into the repository.
- Effort levels for every Flow agent: `effort` in the Claude Code agents, `variant` in the OpenCode profiles, matching the OMP profile's roles.

### Changed
- Command Code routing, in OMP and OpenCode: DeepSeek V4.1 Flash now plans, builds and reviews (Main, planner, implementer, executor, lens reviewers and leaves), and GLM-5.3 does acceptance and critical escalation. GLM-5.3 Flash and Kimi K3 are no longer used. Users report recurring tool-call breakage on GLM-5.3 Flash and rate Kimi K3 weak and slow at checking a change, while DeepSeek V4.1 Flash led real-task tests on planning and self-review.
- OpenCode `claude-agent` profile: Main on Opus (was Sonnet) and the planner on Fable 5.1 (was Opus), matching OMP and Claude Code.
- `flow-opencode doctor` checks each agent's model and effort, including OpenCode's `build` agent, which carries Main's effort.
- The validator checks every port agent's model and effort against its OMP role, and rejects API keys, headers or another provider's block in a profile.
- `docs/MODEL-ROUTING.md` has a per-port routing table and the reasons for the Command Code routing.

## 1.0.0 — 2026-11-02

First versioned release. Flow is now one repository with one directory per harness, each installing on its own.

### Breaking: action needed
- The repository is renamed `fiatcode-gh/omp-stack` → `fiatcode-gh/flow-skills`, and its layout is now `omp/`, `claude-code/`, `opencode/`, `open-webui/`. Rerun `omp/bin/flow-omp install` and `opencode/bin/flow-opencode install` from the new checkout; both relink anything still pointing into the old `omp-stack` path.
- `scripts/omp-stack` is now `omp/bin/flow-omp`; `scripts/flow-sessions` is now `omp/bin/flow-sessions`.
- The Claude Code plugin is renamed `flow` → `fiatcode`: install `fiatcode@flow-skills`; skills and agents are `fiatcode:<name>`.
- Re-import `open-webui/system-prompt.md` and `open-webui/flow-handoff.md` into Open WebUI.

### Added
- OpenCode port (`opencode/`): skills, agents and `AGENTS.md` installed under `~/.config/opencode/` by `flow-opencode`, with per-provider model profiles (`flow-opencode run <profile>`) and a `doctor` check.
- One SemVer version for the repository (`VERSION`), shown by both `doctor` commands, the Claude plugin and the Open WebUI system prompt.

### Fixed
- `flow_approve` refuses a missing file instead of recording an empty hash, and `flow_check` matches scope and kind exactly (Claude Code and OpenCode ports).
- The installers refuse old-path links that contain `..` or `.` segments.

### Changed
- README rewritten for the per-harness layout.
