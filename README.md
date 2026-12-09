# flow-skills

Flow is an engineering workflow for coding agents. It makes an agent agree with you on what to build before it builds, prove its work before it claims it is done, and ask before it does anything other people can see. Substantial work goes from your request to an approved contract, an execution-grade plan, verified code and an integration you choose.

It is for people who already work with a coding agent and want it to behave like a careful engineer rather than an eager one. This repository holds Flow for two harnesses, one directory each, with each harness's setup next to its doctrine:

| Harness | Directory | Installs into | How |
|---|---|---|---|
| [OMP](https://github.com/can1357/oh-my-pi) (canonical) | `omp/` | `~/.omp/profiles/<profile>/agent/` | `omp/bin/flow-omp install` |
| Open WebUI | `open-webui/` | a model's system prompt and prompts | manual import |

Another harness needs a port; `docs/PORTING.md` tells an agent how to write one, and where the reference Claude Code and OpenCode ports live.

**Status:** this is the author's personal setup, shared as-is. Issues and ideas are welcome. There is no promise of support, and no promise that pull requests will be merged. Some parts are personal to the author; [Adapting it](#adapting-it) says which, and how to drop or replace them.

## Why

Left alone, a coding agent tends to start writing code on its first guess of what you meant, drift from what you asked, say "done" or "tests pass" without running anything, tidy away your uncommitted changes, and push or comment in public without asking. Flow adds engineering judgment and gates on top of each harness's own mechanics (subagents, plan mode, tools) to stop that:

- **Contract first.** Substantial work starts with a short WHAT/WHY contract (`flow-design`). You approve it in chat before planning starts.
- **Execution-grade plans.** A planner settles files, interfaces, tests and error handling up front (`flow-planning`), so cheaper constrained executors can implement without redesigning. You approve the plan before any production code is written.
- **Gates bound to bytes.** An approval is recorded against the artifact's hash. Editing an approved contract or plan makes the approval stale until you approve the new text.
- **Evidence over claims.** No "done" or "fixed" without fresh proof. Agent reports are claims; the controller checks them.
- **One acceptance review**, then you pick how to integrate: merge, pull request, or keep the branch (`flow-integrating`). Every push, PR or comment needs your explicit yes.
- **Safety.** Pre-existing changes are yours; no reset, stash or discard. Credentials are never printed.

Working state (contracts, plans, checkpoints, approvals) lives in the project's `.flow/` directory, which the always-on `flow-artifacts` rule hides from git through `.git/info/exclude`. Only decision records under `docs/decisions/` and requested audit reports are committed.

## What a session looks like

One substantial change, from request to integration. Say a health check in your tool reports SKIP when the real cause is a broken setup:

1. **Request.** You ask the agent to fix the misleading SKIP.
2. **The one real choice.** The agent reads the code, explains the bug, and asks the only question it cannot answer from the code: should that case be a FAIL or stay a SKIP? You choose FAIL.
3. **Contract.** The agent writes a short WHAT/WHY contract to `.flow/contracts/<slug>.md`: the outcome, the facts, what is in and out of scope, the settled decisions and how acceptance is checked. It shows the contract in chat and asks whether you approve it.
4. **Approval.** You say yes. The agent records the approval with `flow_gate`, bound to the contract file's hash. If anyone edits the contract later, the approval is stale until you approve the new text.
5. **Plan, or not.** Here the contract already settles the behavior, so the route is `Plan: NONE`. Bigger work gets an execution-grade plan written by the `flow-planner` agent, shown to you, and a second approval before any code.
6. **Execution.** Writer subagents implement test-first: a failing test for each behavior, then the code that makes it pass. The main agent checks their diffs and proof rather than trusting their reports.
7. **Acceptance.** One `flow-acceptance-reviewer` pass checks the change against the contract.
8. **Integration.** The agent shows the evidence and the exact pull request text, and asks before pushing. You choose how to integrate: merge, open a pull request, or keep the branch.

You decide at steps 2, 4 and 8 (and approve the plan when there is one). Everything else the agent does on its own, and tells you what comes next.

## Install

Clone the repository. The OMP installer links into the clone, so keep it where it is.

```sh
git clone https://github.com/fiatcode-gh/flow-skills.git
cd flow-skills
```

The installer creates symlinks, replaces only a missing file or a link it owns (into this checkout, or into its previous name `omp-stack`), refuses anything else and names it, and never writes credentials. `verify` checks the links; `doctor` checks OMP sees what it should.

### OMP

```sh
./omp/bin/flow-omp install
./omp/bin/flow-omp doctor
omp --profile anthropic        # or openai-codex, commandcode
```

The installer links `AGENTS.md`, `rules/`, `agents/`, `skills/`, `extensions/`, `lib/`, `themes/` and the profile's `config.yml` into each of the three profiles, and `keybindings.yml` into the shared agent directory. `omp/profiles/<name>/config.yml` is the source of truth: OMP's settings screen writes through the link into this repository, so review those edits with `git diff`. An existing real `config.yml` is replaced only when it is identical to the template; otherwise the installer warns and exits non-zero. See `docs/MIGRATION.md`.

**MCP servers.** OMP keeps MCP servers in each profile's own config. The repository ships only an example, `omp/mcp.example.json`, never a live config, and the installer does not write one, because it holds credentials. Copy the template into each profile (a copy, not a link) and add the Context7 key:

```sh
for p in openai-codex anthropic commandcode; do
  cp omp/mcp.example.json "$(omp --profile "$p" config path)/mcp.json"
done
```

The template configures [`codebase-memory-mcp`](https://github.com/DeusData/codebase-memory-mcp) (code graph lookups), Context7 (library docs) and `silverbullet` (the author's notes space, used by the `notes-*` skills). Without the first two the doctrine falls back to `grep`, `glob` and upstream documentation. Sign in to `silverbullet` once per profile with `omp --profile <name>` (`/mcp reauth silverbullet`) and consent only to the `fiat-codex` space. The author configures ClickUp per work repository as an untracked `<repo>/.omp/mcp.json`; OMP reads project MCP config only from the launch directory.

### Open WebUI

Import `open-webui/system-prompt.md` as a model's system prompt and the other files as prompts. Open WebUI has no shell or checkout, so it covers design, planning, review and handoff to a local harness (`flow-handoff.md`), not execution. See `docs/EXTERNAL-INTEROP.md`.

### Windows

Prerequisites: Windows 10 or 11, [Git for Windows](https://git-scm.com/download/win), PowerShell 7.2 or newer, and Developer Mode on (Settings > System > For developers) or an elevated shell. Allow local scripts once: `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`.

```powershell
git clone https://github.com/fiatcode-gh/flow-skills.git
cd flow-skills

.\omp\bin\flow-omp.ps1 install
.\omp\bin\flow-omp.ps1 doctor
```

The launcher creates real symlinks, and stops before any change when Windows does not allow it. As on other systems, it links into the clone, so keep it where it is.

To run the launcher from anywhere, link it into a folder on `PATH`. Run this from the clone, or set `$repo` to its path:

```powershell
$bin = "$HOME\.local\bin"; New-Item -ItemType Directory -Force $bin | Out-Null
$repo = (Get-Location).Path   # the flow-skills clone
[IO.File]::CreateSymbolicLink("$bin\flow-omp.ps1", "$repo\omp\bin\flow-omp.ps1")
# then add $bin to your user PATH
```

Windows support is CI-tested on `windows-latest` and not yet field-tested on a real machine. Shell rules, paths and what CI covers: `docs/WINDOWS.md`.

## Adapting it

### What is personal

Most of the repository is the general Flow workflow. These parts are the author's own, and you can keep, change or drop them:

- **Standing instructions.** `omp/AGENTS.md` mixes the Flow workflow with the author's taste: engineering principles, Conventional Commits, a plain-English writing style, `uv` for Python, the shell check, and the Context7 and `codebase-memory` lookups. Edit them to yours.
- **Notes.** The `notes-worklog`, `notes-memory` and `notes-maintenance` skills, the "Notes" section of the instructions and the OMP AI memory extension (`omp/extensions/ai-memory.ts`) work with the author's SilverBullet notes space (`fiat-codex`) through its MCP server. `NOTES_MIRROR` names the read-only mirror of that space that the extension reads. With `NOTES_MIRROR` unset they stay idle: the instructions run the notes steps only when notes are configured, and the extension adds nothing. Leaving them in place is the simplest choice. Removing them touches more than the three skill folders in `omp/`: the Notes sections of the instructions, the PR review reference in `flow-review`, the `silverbullet` entry in `omp/mcp.example.json`, the AI memory extension and its library, their tests and the lines in `tests/run.sh` that run them, and the skill set and notes checks in `tests/validate.py`. Start from `git grep -n -i -e notes- -e NOTES_ -e silverbullet -e ai-memory -e fiat-codex`, then run the suite.
- **Open WebUI prompts.** `open-webui/system-prompt.md` points the model at the author's notes repository (`fiatcode-gh/fiat-codex`), and `open-webui/flow-handoff.md` assumes the author's GitHub owner (`fiatcode-gh`), checkout layout (`~/Development/Projects/fiatcode-gh/<repo>`) and the fish shell for its local commands. Change them to yours, or drop the notes lines, before importing.
- **Providers and models.** The OMP profiles (`omp/profiles/<name>/config.yml`) follow the author's subscriptions. Skills and agents name roles, never models, so changing a model touches only these files and the expected models `tests/validate.py` pins for them. The OMP installers list their profiles in `PROFILES` in `omp/bin/flow-omp` and `omp/bin/flow-omp.ps1`. `docs/MODEL-ROUTING.md` gives the reasons for each choice.
- **ClickUp.** The author's work tracker. The safety rule names ClickUp writes among the actions that need your yes; if you do not use ClickUp, that line does nothing.

### Fork and change

OMP is the source, and the Open WebUI prompts follow it. Fork the repository, change doctrine in `omp/` first, then carry any change to the shared doctrine into `open-webui/` in the same commit; `docs/EXTERNAL-INTEROP.md` says which files mirror what. Then run the suite:

```sh
sh tests/run.sh
```

It checks, among other things, that verbatim copies have not drifted and that the handoff prompt still matches the handoff schema. [Maintaining](#maintaining) lists what else it covers.

### Port to another harness

A port translates harness mechanics only: how skills load, how subagents are dispatched, how an approval is recorded and enforced, how risky tool calls are stopped. Flow's rules stay as they are. `docs/PORTING.md` is the guide: what carries over, what each OMP mechanic does and what the port must provide, what to enforce in code, how to verify it, and the reference ports at tag `v4.2.0`.

## Reference

### Skills

| Skill | Use |
|---|---|
| `flow-design` | Agree the WHAT/WHY contract before substantial work |
| `flow-planning` | Write the execution-grade plan |
| `flow-execution` | Route plan tasks to executors, verify, run acceptance |
| `flow-tdd` | Behavior-first Red/Green/Refactor |
| `flow-debugging` | Root cause before any fix |
| `flow-review` | Local change, PR reviewer, PR author feedback, codebase audit |
| `flow-integrating` | Final evidence and the user's integration choice |
| `flow-external-session` | External worktrees and planning handoffs |
| `ui-design` | Interface design |
| `notes-worklog`, `notes-memory`, `notes-maintenance` | The author's SilverBullet notes space, through MCP (`NOTES_MIRROR`) |

Agents: `flow-planner`, `flow-plan-executor`, `flow-implementer`, `flow-acceptance-reviewer`, the TTC and craft lens reviewers, and three audit agents. Skills and agents name roles, never concrete models; each profile maps roles to models.

### Layout

```text
omp/                          OMP: the canonical doctrine and its setup
  AGENTS.md                   always-on user instructions
  rules/                      always-apply invariants (flow-safety, flow-evidence, flow-artifacts)
  agents/  skills/            task agents and skills
  extensions/  lib/           OMP extensions (flow_gate, evidence guard, credentials guard, AI memory) and support code
  themes/                     OMP colour themes; okabe-ito-night is the colour-blind dark theme the profiles use
  profiles/<name>/config.yml  per-provider model roles and bash approval prompts
  keybindings.yml  TITLE_SYSTEM.md  mcp.example.json (example only)
  bin/flow-omp                install / verify / doctor
  bin/flow-omp.ps1            the same for Windows (PowerShell 7)
  bin/flow-sessions           list and render OMP sessions for field-trial audits
open-webui/                   system prompt and design/planning/review/handoff prompts
VERSION  CHANGELOG.md         the repository's one SemVer version and its release notes
LICENSE                       MIT
docs/                         architecture, principles, interop, porting, model routing, field trials, Windows
docs/decisions/               decision records
tests/                        validation suite; entry point tests/run.sh
```

### Model routing

OMP profiles map Flow roles (`default`, `smol`, `execute`, `task`, `plan`, `slow`, `critical`, ...) to models:

- **anthropic:** Opus 5.5 for Main, planning, execution, implementation, review, acceptance and critical escalation; Sonnet 5.5 for leaves, commits, titles and vision.
- **openai-codex:** GPT-6 Luna for Main, leaves and execution; GPT-6.1 Sol for implementation, planning and review.
- **commandcode:** DeepSeek V4.1 Flash for every role: `low` for leaves, commits and titles, `high` for Main, planning, implementation, execution, review, acceptance and critical escalation.

Reasons, effort levels and the full table: `docs/MODEL-ROUTING.md`. Assumptions about OMP itself: `docs/OMP-COMPATIBILITY.md`.

### Versioning

The whole repository has one SemVer version, `MAJOR.MINOR.PATCH`, set in `VERSION`. Two places show it and must match: the first line of `open-webui/system-prompt.md` (`Flow <version>`) and the first line of `doctor` (`flow-skills <version>`, read from `VERSION`). `tests/validate.py` fails when they differ.

- **Major:** you must act (reinstall, relink or re-import) or the approval gates changed.
- **Minor:** a new or changed rule, skill or agent behavior.
- **Patch:** wording, docs or tests with no behavior change.

To release: bump `VERSION`, update the Open WebUI line to match, add the entry to `CHANGELOG.md`, commit, push `main`, tag `vX.Y.Z`, push the tag and publish the GitHub release with the changelog entry as its notes.

### Maintaining

- **OMP is the source.** Change doctrine in `omp/` first, then carry any change to the shared doctrine into `open-webui/` in the same commit. `docs/EXTERNAL-INTEROP.md` says which Open WebUI file mirrors what.
- **Run the suite** before committing:

  ```sh
  sh tests/run.sh
  ```

  On Windows: `pwsh tests/run.ps1`. It checks skill, agent and rule frontmatter and role references; that verbatim copies have not drifted; per-file byte caps (`tests/doctrine-budget.json`, raised only deliberately); the installer's safety; the PowerShell launcher (under `pwsh`, on any OS); the OMP extensions and the shared guard cases (under Node and Bun); the bash approval patterns against OMP's matcher; and the `.flow/` exclude guard. CI runs the same suite on pull requests and pushes to `main`, and a Windows job.
- **Decisions** are recorded in `docs/decisions/<slug>.md`: what was chosen, why, what was rejected. Field-trial results per skill are in `docs/FIELD-TRIALS.md`; how to run an audit is in `docs/FIELD-TRIAL-AUDIT.md`.
- **Writing doctrine:** `docs/PRINCIPLES.md`. **How the parts fit:** `docs/ARCHITECTURE.md`.

Commits follow Conventional Commits (`feat:`, `fix:`, `refactor:`, `docs:`, `chore:`).

## License

MIT. See `LICENSE`. You may use, change and port all of it; copies must keep the copyright and license notice.
