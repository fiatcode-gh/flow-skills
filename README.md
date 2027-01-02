<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="icons/flow-skills-mark-dark.svg">
    <img src="icons/flow-skills-mark.svg" alt="flow-skills" width="200">
  </picture>
</p>

# flow-skills

Flow is an engineering workflow for coding agents. It makes an agent agree with you on what to build before it builds, prove its work before it claims it is done, and ask before it does anything other people can see. Substantial work goes from your request to an approved contract, an execution-grade plan, verified code and an integration you choose.

It is for people who already work with a coding agent and want it to behave like a careful engineer rather than an eager one. This repository holds Flow for four harnesses, one directory each:

| Harness | Directory | Installs into | How |
|---|---|---|---|
| [OMP](https://github.com/can1357/oh-my-pi) (canonical) | `omp/` | `~/.omp/profiles/<profile>/agent/` | `omp/bin/flow-omp install` |
| Claude Code on the web | `claude-code/` (generated from `omp/`) | your claude.ai account, as a plugin | Add marketplace on claude.ai |
| Codex (preview) | [codex/](codex/README.md) | project checkout | project installer, cooperative checks |
| Open WebUI | `open-webui/` | a model's system prompt and prompts | manual import |

Another harness needs a port: [docs/PORTING.md](docs/PORTING.md) tells an agent how to write one.

**Status:** this is the author's personal setup, shared as-is. Issues and ideas are welcome. There is no promise of support, and no promise that pull requests will be merged. Some parts are personal to the author; [docs/ADAPTING.md](docs/ADAPTING.md) says which, and how to drop or replace them.

## Why

Left alone, a coding agent tends to start writing code on its first guess of what you meant, drift from what you asked, say "done" or "tests pass" without running anything, tidy away your uncommitted changes, and push or comment in public without asking. Flow adds engineering judgment and gates on top of each harness's own mechanics (subagents, plan mode, tools) to stop that:

- **Contract first.** Substantial work starts with a short WHAT/WHY contract (`flow-design`). You approve it in chat before planning starts.
- **Execution-grade plans.** A planner settles files, interfaces, tests and error handling up front (`flow-planning`), so cheaper constrained executors can implement without redesigning. You approve the plan before any production code is written.
- **Gates bound to bytes.** An approval is recorded against the artifact's hash. Editing an approved contract or plan makes the approval stale until you approve the new text.
- **Evidence over claims.** No "done" or "fixed" without fresh proof. Agent reports are claims; the controller checks them.
- **One acceptance review**, then you pick how to integrate: merge, pull request, or keep the branch (`flow-integrating`). Every push, PR or comment needs your explicit yes.
- **Safety.** Pre-existing changes are yours; no reset, stash or discard. Credentials are never printed.

Working state (contracts, plans, checkpoints, approvals) lives in the project's `.flow/` directory, which the always-on `flow-artifacts` rule hides from git through `.git/info/exclude`. Only decision records under `docs/decisions/` and requested audit reports are committed.

## Quick start

```sh
git clone https://github.com/fiatcode-gh/flow-skills.git
cd flow-skills
./omp/bin/flow-omp install
./omp/bin/flow-omp doctor
omp --profile anthropic        # or openai-codex, commandcode
```

The installer links into the clone, so keep it where it is. On Windows, run `.\omp\bin\flow-omp.ps1 install` from PowerShell 7; see [docs/WINDOWS.md](docs/WINDOWS.md). MCP servers, Open WebUI and what the installer touches: [docs/INSTALL.md](docs/INSTALL.md).

## Claude Code on the web

On claude.ai, open Customize > Plugins > Add > Add marketplace, enter `fiatcode-gh/flow-skills`, then add the plugin `fiatcode`. It loads in your next cloud session. It works in cloud sessions only, not in local Claude Code. Update, removal and what the plugin enforces: [docs/INSTALL.md](docs/INSTALL.md#claude-code-on-the-web).

## Documentation

- [Getting started](docs/GETTING-STARTED.md): one substantial change, from request to integration.
- [Install](docs/INSTALL.md): OMP, MCP servers, Claude Code on the web, Open WebUI. [Windows](docs/WINDOWS.md).
- [Adapting it](docs/ADAPTING.md): the personal parts, forking, porting to another harness.
- [Reference](docs/REFERENCE.md): skills, agents, layout, versioning, maintaining.
- [Model routing](docs/MODEL-ROUTING.md), [architecture](docs/ARCHITECTURE.md), [principles](docs/PRINCIPLES.md), [changelog](CHANGELOG.md).

## License

MIT. See `LICENSE`. You may use, change and port all of it; copies must keep the copyright and license notice.
