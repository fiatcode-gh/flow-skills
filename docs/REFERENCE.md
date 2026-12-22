# Reference

## Skills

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

Agents: `flow-planner`, `flow-plan-executor`, `flow-implementer`, `flow-acceptance-reviewer`, `flow-evidence-verifier`, the TTC and craft lens reviewers, and three audit agents. Skills and agents name roles, never concrete models; each profile maps roles to models.

## Layout

```text
omp/                          OMP: the canonical doctrine and its setup
  AGENTS.md                   always-on user instructions
  rules/                      always-apply invariants (flow-safety, flow-evidence, flow-artifacts) and the triggered silverbullet-mcp call sheet
  agents/  skills/            task agents and skills
  extensions/  lib/           OMP extensions (flow_gate, evidence guard, credentials guard, AI memory) and support code
  themes/                     OMP colour themes; okabe-ito-night is the colour-blind dark theme the profiles use
  profiles/<name>/config.yml  per-provider model roles and bash approval prompts
  keybindings.yml  TITLE_SYSTEM.md  mcp.example.json (example only)
  bin/flow-omp                install / verify / doctor
  bin/flow-omp.ps1            the same for Windows (PowerShell 7)
  bin/flow-sessions           list and render OMP sessions for field-trial audits
claude-code/                  Claude Code on the web plugin (fiatcode), generated from omp/ except its guard and frontmatter
.claude-plugin/               marketplace.json: this repository as the plugin's marketplace (flow-skills)
tools/build-claude-code.py    the generator for claude-code/
open-webui/                   system prompt and design/planning/review/handoff prompts
icons/                        the flow-skills mark, icon and favicon (light and dark)
VERSION  CHANGELOG.md         the repository's one SemVer version and its release notes
LICENSE                       MIT
docs/                         install, getting started, adapting, reference, architecture, principles, interop, porting, model routing, field trials, Windows
docs/decisions/               decision records
tests/                        validation suite; entry point tests/run.sh
```

## Model routing

OMP profiles map Flow roles (`default`, `smol`, `execute`, `task`, `plan`, `slow`, `critical`, ...) to models:

- **anthropic:** Opus 5.6 for Main, planning, execution, implementation, review, acceptance and critical escalation; Sonnet 5.5 for leaves, commits, titles and vision.
- **openai-codex:** GPT-6 Luna for Main, leaves and execution; GPT-6.1 Sol for implementation, planning and review.
- **commandcode:** DeepSeek V4.1 Flash for every role: `low` for leaves, commits and titles, `high` for Main, planning, implementation, execution, review, acceptance and critical escalation.

Reasons, effort levels and the full table: [MODEL-ROUTING.md](MODEL-ROUTING.md). Assumptions about OMP itself: [OMP-COMPATIBILITY.md](OMP-COMPATIBILITY.md).

## Versioning

The whole repository has one SemVer version, `MAJOR.MINOR.PATCH`, set in `VERSION`. Three places show it and must match: the first line of `open-webui/system-prompt.md` (`Flow <version>`), the `version` in `claude-code/.claude-plugin/plugin.json`, and the first line of `doctor` (`flow-skills <version>`, read from `VERSION`). `tests/validate.py` fails when they differ.

- **Major:** you must act (reinstall, relink or re-import) or the approval gates changed.
- **Minor:** a new or changed rule, skill or agent behavior.
- **Patch:** wording, docs or tests with no behavior change.

To release: bump `VERSION`, update the Open WebUI line and the plugin version to match, add the entry to `CHANGELOG.md`, commit, push `main`, tag `vX.Y.Z`, push the tag and publish the GitHub release with the changelog entry as its notes.

## Maintaining

- **OMP is the source.** Change doctrine in `omp/` first, then carry any change to the shared doctrine into `open-webui/` in the same commit. [EXTERNAL-INTEROP.md](EXTERNAL-INTEROP.md) says which Open WebUI file mirrors what.
- **Regenerate the Claude Code port** after any change to `omp/` doctrine or guards, and commit `claude-code/` with it: `uv run --with pyyaml python tools/build-claude-code.py`. After a change to `claude-code/` itself, also run `sh tests/claude-code-kit.sh` (it installs the pinned Claude Code into a scratch home). See [PORTING.md](PORTING.md#the-claude-code-web-port).
- **Run the suite** before committing:

  ```sh
  sh tests/run.sh
  ```

  On Windows: `pwsh tests/run.ps1`. It checks skill, agent and rule frontmatter and role references; that verbatim copies have not drifted; per-file byte caps (`tests/doctrine-budget.json`, raised only deliberately); the installer's safety; the PowerShell launcher (under `pwsh`, on any OS); the OMP extensions and the shared guard cases (under Node and Bun); the bash approval patterns against OMP's matcher; and the `.flow/` exclude guard. CI runs the same suite on pull requests and pushes to `main`, a Windows job, and a job that runs `tests/claude-code-kit.sh`.
- **Decisions** are recorded in `docs/decisions/<slug>.md`: what was chosen, why, what was rejected. Field-trial results per skill are in [FIELD-TRIALS.md](FIELD-TRIALS.md); how to run an audit is in [FIELD-TRIAL-AUDIT.md](FIELD-TRIAL-AUDIT.md).
- **Writing doctrine:** [PRINCIPLES.md](PRINCIPLES.md). **How the parts fit:** [ARCHITECTURE.md](ARCHITECTURE.md).

Commits follow Conventional Commits (`feat:`, `fix:`, `refactor:`, `docs:`, `chore:`).
