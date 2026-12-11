# Adapting Flow

## What is personal

Most of the repository is the general Flow workflow. These parts are the author's own, and you can keep, change or drop them:

- **Standing instructions.** `omp/AGENTS.md` mixes the Flow workflow with the author's taste: engineering principles, Conventional Commits, a plain-English writing style, `uv` for Python, the shell check, and the Context7 and `codebase-memory` lookups. Edit them to yours.
- **Notes.** The `notes-worklog`, `notes-memory` and `notes-maintenance` skills, the "Notes" section of the instructions and the OMP AI memory extension (`omp/extensions/ai-memory.ts`) work with the author's SilverBullet notes space (`fiat-codex`) through its MCP server. `NOTES_MIRROR` names the read-only mirror of that space that the extension reads. With `NOTES_MIRROR` unset they stay idle: the instructions run the notes steps only when notes are configured, and the extension adds nothing. Leaving them in place is the simplest choice. Removing them touches more than the three skill folders in `omp/`: the Notes sections of the instructions, the PR review reference in `flow-review`, the `silverbullet` entry in `omp/mcp.example.json`, the AI memory extension and its library, their tests and the lines in `tests/run.sh` that run them, and the skill set and notes checks in `tests/validate.py`. Start from `git grep -n -i -e notes- -e NOTES_ -e silverbullet -e ai-memory -e fiat-codex`, then run the suite.
- **Open WebUI prompts.** `open-webui/system-prompt.md` points the model at the author's notes repository (`fiatcode-gh/fiat-codex`), and `open-webui/flow-handoff.md` assumes the author's GitHub owner (`fiatcode-gh`), checkout layout (`~/Development/Projects/fiatcode-gh/<repo>`) and the fish shell for its local commands. Change them to yours, or drop the notes lines, before importing.
- **Providers and models.** The OMP profiles (`omp/profiles/<name>/config.yml`) follow the author's subscriptions. Skills and agents name roles, never models, so changing a model touches only these files and the expected models `tests/validate.py` pins for them. The OMP installers list their profiles in `PROFILES` in `omp/bin/flow-omp` and `omp/bin/flow-omp.ps1`. [MODEL-ROUTING.md](MODEL-ROUTING.md) gives the reasons for each choice.
- **ClickUp.** The author's work tracker. The safety rule names ClickUp writes among the actions that need your yes; if you do not use ClickUp, that line does nothing.

## Fork and change

OMP is the source, and the Open WebUI prompts follow it. Fork the repository, change doctrine in `omp/` first, then carry any change to the shared doctrine into `open-webui/` in the same commit; [EXTERNAL-INTEROP.md](EXTERNAL-INTEROP.md) says which files mirror what. Then run the suite:

```sh
sh tests/run.sh
```

It checks, among other things, that verbatim copies have not drifted and that the handoff prompt still matches the handoff schema. [REFERENCE.md](REFERENCE.md#maintaining) lists what else it covers.

## Port to another harness

A port translates harness mechanics only: how skills load, how subagents are dispatched, how an approval is recorded and enforced, how risky tool calls are stopped. Flow's rules stay as they are. [PORTING.md](PORTING.md) is the guide: what carries over, what each OMP mechanic does and what the port must provide, what to enforce in code, how to verify it, and the reference ports at tag `v4.2.0`.
