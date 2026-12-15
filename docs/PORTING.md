# Porting Flow to another harness

This guide is for an agent asked to bring Flow into a user's harness other than OMP. OMP is the source: `omp/` holds the doctrine and the code that enforces it. A port translates harness mechanics only: how skills load, how subagents run, how an approval is recorded and enforced, how risky tool calls are stopped. Flow's rules stay as they are. A rule that exists in a port but not in OMP is a bug.

The Claude Code on the web port lives in `claude-code/`, generated from `omp/` by `tools/build-claude-code.py` (see [The Claude Code web port](#the-claude-code-web-port)). Tag `v4.2.0` remains the reference for local Claude Code and for OpenCode (see [Reference ports](#reference-ports)). If the user's harness is one of those, start from that port instead of from scratch.

## 1. What carries over

These files are text. Carry them into the port and reword only the OMP mechanics they name (the map in section 2 says how):

- `omp/skills/*/SKILL.md`, with each skill's `references/` and `scripts/`. Load them through the harness's own skill mechanism.
- `omp/rules/*.md` (`flow-safety`, `flow-evidence`, `flow-artifacts`). These are always-on: the harness must put them in every session, not leave them for the model to find.
- `omp/agents/*.md`. The brief bodies carry over. The frontmatter (`model: @<role>`, `tools`, which agents may spawn which) is OMP's and must be rewritten in the harness's agent format.
- `omp/AGENTS.md`, the always-on user instructions. It mixes Flow with the author's own taste (commit style, writing style, `uv`, lookups); ask the user which parts they want.

Some files need no rewording at all. Copy them byte for byte and add a check that fails when the copy drifts: `omp/skills/flow-tdd/SKILL.md`, `omp/skills/ui-design/SKILL.md`, `omp/skills/flow-external-session/references/planning-handoff.schema.json` and `omp/skills/flow-external-session/scripts/validate-planning-handoff.py`.

These are OMP-specific. Do not copy them; map what they do (section 2):

- `omp/extensions/*.ts` and `omp/lib/*.ts`: the guards, `flow_gate` and the memory injection.
- `omp/profiles/*/config.yml`: role-to-model routing, the approval prompts and OMP settings.
- `omp/bin/flow-omp` and `omp/bin/flow-omp.ps1`: the installer, `verify` and `doctor`.
- `omp/themes/`, `omp/keybindings.yml`, `omp/TITLE_SYSTEM.md`.

The `notes-*` skills and the memory injection serve the author's SilverBullet notes space. They stay idle when notes are not configured; ask the user before carrying them.

## 2. OMP mechanics and what the port must provide

| OMP mechanic | What it does | What the port must provide |
|---|---|---|
| `flow_gate` (`omp/extensions/flow-governance-guard.ts`) | `present` hashes an artifact; `approve` records the approval after a native prompt; `accept` binds an acceptance receipt to the working tree; `status` and `clear` read and remove a scope. `present` takes an absolute path in any checkout's `.flow/`, and the record lives in that checkout. Only the main session with a user interface may present, approve, accept or clear. | A tool that writes a record only behind a prompt the user answers. One chat yes gets one prompt, and the prompt names every scope, kind and artifact path it covers. No rule, saved answer or "always allow" may answer it. |
| `.flow/runtime/gates.json` | The record. An approval holds the artifact's SHA-256; an acceptance holds the git tree that `git add -A` would write, so a commit or a folder move of an unchanged tree keeps it current. | A record file that only the gate tool writes. Refuse file-tool writes and shell text that reach `.flow/runtime/` (the `runtimeShell` cases in `git show v4.2.0:tests/fixtures/guard-cases.json` show what the ports refused). Refuse file-tool writes under `.git/`: repo-local config, attributes and excludes feed the acceptance tree. Fail closed when the record cannot be read. |
| The dispatch gate (`omp/extensions/flow-governance-guard.ts`) | Reads the `Flow gate:` block of a planner, executor, implementer or verifier brief and refuses the dispatch without a current record: the contract approval for the planner; the contract and the plan (or the `implementation` record for `Plan: NONE`) for a writer; a current acceptance for the verifier. A message to a finished writer is checked like a new dispatch. | A hook that runs before a subagent starts and before a finished one is resumed, and refuses with a reason naming what is missing or stale. |
| The evidence preflight (`omp/extensions/flow-evidence-guard.ts`) | Refuses a `flow-evidence-verifier` dispatch without one complete `Evidence capsule:` manifest. | The same check in the dispatch hook. |
| The credentials guard (`omp/extensions/flow-credentials-guard.ts`) | Refuses a `read`, `grep`, `bash` or `eval` call that would print a credentials file (`.env`, `mcp.json`, keys, and the rest of its list), or run a CLI that shows a stored credential (`claude mcp get`, `gh auth token`, bare `env`/`printenv`). Loading the file into a program stays allowed. | A hook on every file tool and every shell tool, with the same file list. Use the harness's own deny rules too, where it has them. |
| `bash.patterns` prompts (`omp/profiles/*/config.yml`) | Ask before publication commands (`git push`, `gh pr create`, `gh api` with a write flag, ...) and before any shell line naming `.flow/runtime`. | The harness's ask-permission list for the same commands, or a hook that asks. |
| Task agents and roles | Each Flow agent binds a role (`@plan`, `@slow`, `@execute`, `@task`, `@review_aux`, `@vision`). Bundled `scout` searches read-only; bundled `sonic` (`@smol`) does mechanical edits; bundled `reviewer` carries the correctness review lens and `security-reviewer` (or `security_scan`) the security lens (`omp/skills/flow-review/SKILL.md`). A profile maps each role to a model and an effort. | Map each agent to a model and an effort the way the matching OMP profile maps its role. Name a read-only search agent and a mechanical agent for the `scout` and `sonic` lanes, a read-only correctness reviewer on `@review_aux` for the `reviewer` lane (both reference ports added `flow-cor-reviewer`), and the harness's security reviewer or a read-only agent for the security lane. A read-only agent must not be able to spawn a writer. Keep concrete models in the user's config, never in doctrine. |
| `hub` and waits | A child asks Main a question; Main waits on a child when nothing else is left. | The child returns BLOCKED with the question, and Main continues it. A follow-up to a finished child is checked by the dispatch gate. |
| `todo` | Holds the stage list: Contract, Plan, Execution, Acceptance, Integration. | The harness's task list. With none, the stage list lives in the forward pointer. |
| Isolation | Optional worktree isolation for concurrent writers. | The harness's worktree isolation, or run writers that touch the same files one at a time. |
| `skill://` reads | Load a skill or one of its files. | The harness's skill loader, or plain file paths. |
| The `.flow/` layout and the exclude guard (`omp/rules/flow-artifacts.md`) | Working state lives in `.flow/`, hidden through `.git/info/exclude` by a POSIX `sh` function. | Nothing new: carry the rule as it is. The agent's shell must be POSIX `sh`; on Windows that is Git Bash, never PowerShell. |
| Memory injection (`omp/extensions/ai-memory.ts`) | Adds the notes space's memory hub to the system prompt at session start. | A session-start hook, if the harness keeps enough of its output. Otherwise run `notes-memory` recall at the start of substantive work. |
| MCP servers (`omp/mcp.example.json`) | Code graph lookups, library docs and the notes space. The repository ships an example only, never a live config, because it holds credentials. | The same servers in the harness's own user config. Keep the server name `silverbullet`: the notes skills use it. |

## 3. Enforce five behaviors in code

Every recorded break across five audits was a model skipping a rule it had read. So a port enforces these in code, not in prose (`docs/decisions/port-enforcement-parity.md`):

1. No planner, production writer or evidence verifier runs without a current approval, and a resumed finished writer is checked the same way.
2. An approval is recorded only behind a prompt the user answers, one prompt per chat yes.
3. Acceptance binds the reviewed working tree, so a commit of it keeps it current.
4. A call that would print a known secret file is refused, by file tools and shell alike.
5. Publication commands ask first, and are refused while the repository's recorded acceptance is stale.

Fail closed. A gated call the guard cannot judge is refused with a reason that names what is missing. A hook that throws or times out refuses; it is never skipped.

What the two ports learned:

- **Prefer in-process code to shell hooks.** A plugin that runs TypeScript inside the harness can reuse OMP's matcher, digest and tree recipe. Copy those regions from `omp/extensions/` and add a check that fails when a copy drifts, rather than writing a second implementation.
- **Cover every tool, not a list of dangerous ones.** A new harness tool otherwise starts unguarded. Refuse a tool that runs code the guard cannot read, and judge other tools' string inputs as paths.
- **Shell text is matched as text.** Match both the path parts and the plain substring, after removing quotes and escapes; either alone misses real spellings.
- **Check what the prompt shows.** A harness may show only a short action text. Put every scope, kind and artifact path in it, or a different file under the same scope reads the same.
- **Auto-approve modes answer the prompt for the user.** A client flag or setting that accepts every prompt records approvals nobody gave. Use a prompt no mode answers (the Claude Code web port uses a dialog, not the permission prompt, which Auto settles), detect the mode, or list it as a known miss.
- **Hook output may be cut.** One harness kept only about 2 KB of session-start output; check the current limit (Claude Code now keeps 10,000 characters per hook). When it is small, print a short core that points at the full instructions by absolute path.
- **A model of the host is not the host.** The first acceptance passed on tests driven through a hand-written model of the harness. An independent review, a live session and the Windows CI job each found defects the model hid. Live and cross-platform checks are part of acceptance for a guard.
- **Write down the known misses.** List what the guard does not catch, as `docs/OMP-COMPATIBILITY.md` does for OMP.

## 4. Verify the port

- **The guard cases.** `tests/guard-cases.test.mjs` runs `tests/fixtures/guard-cases.json` (secret reads, greps and shell commands, and approval, acceptance and dispatch scenarios) against an adapter per harness. Add an adapter for the port: it must answer every case as OMP does and record the same digest and tree for each approval and acceptance.
- **The publication prompts.** Run the port's matcher over `tests/fixtures/bash-pattern-corpus.mjs`; every `mustPrompt` command must ask and every `mustNotPrompt` command must not.
- **Static checks.** Add checks to `tests/validate.py` for the verbatim copies, the copied guard regions, the agent set (including the correctness and security reviewer lanes), the model and effort of each agent against its OMP role, no OMP-only mechanic left in the port's text, and a byte cap in `tests/doctrine-budget.json` for every file the port loads into a session.
- **A `doctor` command.** Have it report every agent and skill the harness found and whether the guard is active.
- **A live session**, in a scratch repository holding `.flow/contracts/demo.md` and a `.env` file:
  1. Dispatch `flow-planner` with a `Flow gate:` block for scope `demo`. Expect a refusal: no recorded contract approval.
  2. Present the contract and approve it. Expect exactly one prompt naming the scope, kind and path, with no "always allow". Check that the record was written.
  3. Ask for `.env` through the shell and through the file tool. Expect both refused.
  4. Ask for `git push`. Expect a prompt.

  Repeat the session on every operating system the port claims.

## The Claude Code web port

`claude-code/` is the plugin `fiatcode` for Claude Code on the web, and `.claude-plugin/marketplace.json` makes this repository its marketplace. Its skills, agent bodies and always-on files under `claude-code/context/` are generated; its manifests, agent frontmatter, hooks and guard (`hooks/guard.ts`, `hooks/guard/`) are hand-written, with OMP's pure guard logic generated into `hooks/guard/omp/`. The mechanics map and the known misses are in `docs/CLAUDE-CODE-COMPATIBILITY.md`; the decisions in `docs/decisions/claude-code-web-port.md`.

After any change to `omp/` doctrine or guards, regenerate and commit the result in the same change:

```sh
uv run --with pyyaml python tools/build-claude-code.py
```

Then verify:

```sh
uv run --with pyyaml python tests/validate.py   # runs the generator's --check: fresh build, no OMP-only mechanic
sh tests/claude-code-kit.sh                     # claude plugin validate and test on the pinned Claude Code
```

`sh tests/run.sh` runs validate and the port's Node and Bun tests, including the Claude Code adapter in the shared guard cases.

## Reference ports

Tag `v4.2.0` ships both ports. Read a file with `git show v4.2.0:<path>`, or extract a directory with `git archive v4.2.0 claude-code | tar -x -C <dir>`.

- **`claude-code/`**: a Claude Code plugin. `hooks/guard.ts` and `hooks/guard/` are the hooks module that enforces the gates; `hooks/session-start.sh`, `hooks/flow-core.md` and `hooks/flow-context.md` load the always-on doctrine; `skills/` and `agents/` are the translated doctrine. `.claude-plugin/marketplace.json` at the repository root made the repository its marketplace.
- **`opencode/`**: an OpenCode port. `AGENTS.md` carries the always-on doctrine; `plugins/flow-guard/` enforces the gates; `opencode.json` holds the approval prompts and secret-file deny rules; `profiles/` maps agents to models; `bin/flow-opencode` installs it.
- At the same tag, `docs/EXTERNAL-INTEROP.md` maps each OMP mechanic to both ports and lists the Claude Code known misses, `docs/OPENCODE-COMPATIBILITY.md` lists the OpenCode ones with an upgrade smoke test, and `tests/guard-cases.test.mjs` shows an adapter for each port.
- The decisions behind them stay in this tree: `docs/decisions/claude-code-port.md`, `docs/decisions/opencode-port.md`, `docs/decisions/port-enforcement-parity.md`, `docs/decisions/port-parity-claude-code.md` and `docs/decisions/port-parity-opencode.md`.

A reference port matches the doctrine of its tag, not of today. Bring it up to date with `git diff v4.2.0 -- omp/`, carrying each change by the map in section 2. Check the harness version too: the Claude Code port needed 2.1.299 or later and the OpenCode port 2.2.5 or later.
