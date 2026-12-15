# Claude Code on the web port

Work: `feat/claude-code-web-port`, flow-skills 6.2.0, 2026-12-15.

## Context

6.0.0 dropped the Claude Code and OpenCode ports ([drop-harness-ports.md](drop-harness-ports.md)): every doctrine change had to land by hand in three places. The author now wants Flow in Claude Code on the web, the cloud sessions started from claude.ai, and does not run Claude Code locally. So the port had to cost much less upkeep than v4.2.0 and enforce the same five behaviors as OMP (`docs/PORTING.md` section 3).

## Decisions

- **A web-only plugin, generated from `omp/`.** `claude-code/` is the plugin `fiatcode`, and this repository is its marketplace `flow-skills` (`.claude-plugin/marketplace.json`). `tools/build-claude-code.py` builds its skills, agent bodies and always-on files from `omp/` through one fixed, reviewed rewrite list that follows the mechanics map in `docs/CLAUDE-CODE-COMPATIBILITY.md`. `--check` fails on a stale build or on an OMP-only mechanic left in the text, and `tests/validate.py` runs it. Only the manifests, the agent frontmatter, the hooks and the guard are hand-written. Local Claude Code is out of scope; off Linux the guard refuses every gated action.
- **The guard is a hooks module (a mod).** `claude-code/hooks/guard.ts` registers `tool.call`, `agent.spawn` and `session.start` hooks; every gating hook has a `.catch` that refuses. OMP's pure logic (credentials, shell words, tool paths, the governance and evidence declarations, the publication patterns) is generated into `hooks/guard/omp/`, so it is not written twice. The I/O parts are ported by hand with OMP's names and proven equal by the shared case table (`tests/guard-cases.test.mjs` runs an OMP and a Claude Code adapter).
- **Full always-on delivery.** Four files (the Flow user instructions with a short port preamble, and the three rules) each go into context through one `SessionStart` and one `SubagentStart` command hook. Each file is capped at 9,216 bytes; no pointer core is needed.
- **Every Flow question is a `$.ui.ask` dialog held in `tool.call`.** `flow_gate` asks once per approve and once per accept; each publication call asks once. The options are `Approve` and `Refuse`; only an exact `Approve` writes or runs. Before each dialog the guard refuses if a settings hook it can read could answer `AskUserQuestion`.
- **The same record.** `.flow/runtime/gates.json` in OMP's format, with OMP's artifact digests and acceptance tree, written only by `flow_gate`.
- **The cloud delivery rule stays.** Pushing the session branch and opening a draft pull request skip the dialog, in two exact forms (`git push -u origin <branch>` and `gh api repos/<owner>/<repo>/pulls … -F draft=true` with the slug spelled out). The stale-acceptance refusal still applies to them. Both go only to the session remote: the checkout's only remote when the session branch is recorded, and only while its push URL, as git resolves it after `url.*.insteadOf` and `url.*.pushInsteadOf` rewrites, is the one recorded then and no `remote.<name>.push` or `remote.<name>.pushurl` setting is present. The cloud image sets global `insteadOf` rules, so a rewrite counts only through the push URL it produces. A clone without `refs/remotes/<remote>/HEAD` takes the default branch from `git ls-remote --symref`; when that fails, delivery asks. The pull request's slug must be that push URL's.
- **The chat transcript is the durable copy of `.flow/`**, as in v4.2.0.
- **CI pins Claude Code 2.1.347** for `claude plugin validate` and `claude plugin test` (`tests/claude-code-kit.sh`); the guard's floor is 2.1.339.

## Rejected alternatives

- **Claude Code's permission prompt through `tool.check`.** A mod can answer `tool.check` with `ask`, and that would have used Claude Code's own prompt for approvals and publications. The live probe showed it cannot carry a Flow question: in Auto the host settled the ask itself (`cc-plugin-sec-default … allowModsToOverrideDenyRules`) and the call ran without the person ever seeing it, and in Accept edits a registered tool's ask showed a generic prompt without the plugin's reason and offered Always allow. Neither names what is approved, and one is answered without the person. The guard therefore registers no `tool.check` hook, and every Flow question goes through the `$.ui.ask` dialog, which the person answered in Accept edits, Plan and Auto.
- **Mode detection.** `tool.check` `approver` was `host` in every mode, and `agent.spawn` `permissionMode` stayed `auto` after Auto was turned off. No mode answers the dialog, so no detection is used.
- **A short core pointing at the full doctrine**, as v4.2.0 did: the probe kept a 9,216-byte block whole.
- **v4.2.0's `gh pr create --draft` and bare `git push` exemptions:** the cloud proxy refuses `gh pr`, and bare `git push` follows configuration the session can change.
- **Trusting the explicit forms by remote name or placeholder.** `git push origin <branch>` also follows configuration the session can change without a dialog: `remote.<name>.push` maps the branch onto another ref, the default branch included; `pushurl`, `set-url` and `insteadOf` rewrites send it to another repository; and the cloud proxy does not limit which branches a push updates. `gh` resolves `{owner}/{repo}` from `gh repo set-default` or from a remote added later. Hence the recorded push URL (compared after rewrites), the `push`/`pushurl` check and the spelled-out slug.
- **An environment setup script as the install route:** a user may still use one by hand, but it is not built or documented.

## Consequences

- A doctrine change in `omp/` needs `uv run --with pyyaml python tools/build-claude-code.py` and the regenerated `claude-code/` in the same commit; validate fails otherwise.
- `VERSION`, the Open WebUI first line and `claude-code/.claude-plugin/plugin.json` show the same version.
- The test kit is not the web: it accepted an object answer from a registered tool that the web session rejects. Live checks stay part of acceptance for the guard.
- Known misses are listed in `docs/CLAUDE-CODE-COMPATIBILITY.md`.

## Step 0 findings (docs read 2026-12-15)

1. **A synced plugin loads in a cloud session.** A plugin on the claude.ai account loads as `<name>@synced`, downloaded when a cloud session starts (https://code.claude.com/docs/en/plugins/loading#plugins-synced-from-claude-ai). Add marketplace takes a GitHub `owner/repo` (https://claude.com/docs/plugins/overview). Claude Code loads skills, agents and `hooks/hooks.json`, and a mod is named under `modules` (https://claude.com/docs/plugins/platform-support). Mods run in a cloud session for a plugin that reaches it (https://code.claude.com/docs/en/plugins/mods/overview#where-mods-run); plugins enabled only in user settings do not (https://code.claude.com/docs/en/cloud-environments#what-carries-over-from-your-setup). On a Team login `sec-default` passes over a user mod's `classic.*`, `prompt.*`, `skill.prompt` and `settings.read` hooks but lets it deny a tool call, so the guard uses `tool.call`, `agent.spawn`, `session.start`, `$.ui.ask` and `$.tool.register` only (https://code.claude.com/docs/en/plugins/mods/admin#know-what-happens-by-default). A mod has no Node.js APIs and reaches files and processes through `$.fs` and `$.process` (https://code.claude.com/docs/en/plugins/mods/api#reach-files-processes-and-the-network, https://code.claude.com/docs/en/plugins/mods/create).
2. **Hooks can refuse before a call runs.** `tool.call` sees every tool call; `{ deny }` without `next` stops it; a hook that throws is skipped unless `.catch` answers (https://code.claude.com/docs/en/plugins/mods/events#guard-or-change-a-tool-call, https://code.claude.com/docs/en/plugins/mods/events#handle-a-hook-that-fails). `agent.spawn` fires before a subagent starts and before one resumes (https://code.claude.com/docs/en/plugins/mods/reference#subagent-starts). Limits: 40 s per hook, 15 s per `.catch`, `$.process.run` 30 s and 4 MiB per stream (https://code.claude.com/docs/en/plugins/mods/reference#limits).
3. **A prompt only the person answers.** `$.ui.ask` holds a `tool.call` while it asks (https://code.claude.com/docs/en/plugins/mods/events#hold-a-tool-call-until-the-user-decides). No permission mode auto-approves `AskUserQuestion` (https://code.claude.com/docs/en/permission-modes#actions-no-mode-auto-approves). A settings `PreToolUse` or `PermissionRequest` hook can still answer it (https://code.claude.com/docs/en/permissions#precedence-among-rules-hooks-and-mods). A registered tool's answer must be text (https://code.claude.com/docs/en/plugins/mods/api#add-a-tool).
4. **Session-start output stays.** Hook strings are capped at 10,000 characters each (https://code.claude.com/docs/en/hooks#json-output). `SessionStart` and `SubagentStart` `additionalContext` enter context (https://code.claude.com/docs/en/hooks#sessionstart, https://code.claude.com/docs/en/hooks#subagentstart). `CLAUDE_CODE_REMOTE` is `true` in cloud sessions (https://code.claude.com/docs/en/cloud-environments#setup-scripts-vs-sessionstart-hooks).
5. **GitHub.** The proxy rejects GraphQL, so `gh pr …` and `gh issue …` fail and `gh api` REST works (https://code.claude.com/docs/en/cloud-environments#github-proxy).

## Live probe results (G1, 2026-12-15, Claude Code 2.1.347, Team plan)

Verdict PASS for all four assumptions; the permission route failed and is not used.

- **Load:** skill `flow-probe:probe-skill`, agent `flow-probe:probe-agent`, tools `mcp__flow-probe__…`, deferred behind `ToolSearch`.
- **Context:** a 9,216-byte `SessionStart` block and a `SubagentStart` block were kept whole; a skill named in agent frontmatter `skills:` as `<plugin>:<skill>` was preloaded.
- **Dialog:** shown in full in Accept edits, Plan and Auto, with the given options, a free-text `Something else` and no Always allow; the person answered every time. Esc stopped the turn with no result. An object `result` from a registered tool failed the call; text works.
- **Permission ask:** settled by the host in Auto; in Accept edits a registered tool's ask hid the reason and offered Always allow. Not used.
- **Refusals:** a Read, a Bash call, a Bash call whose hook threw (refused by `.catch`), a subagent spawn and a resume were each refused before they ran, in Auto.
- **Facts:** `platform` `linux`; `isHosted` `false`; `CLAUDE_CODE_REMOTE` `"true"`; `HOME` `/root`; session folder `/home/user`; `session.start` `isInteractive` `false`; no GitHub write tools, only `mcp__claude-code-remote__*` repository tools; the repository is cloned after the session starts.
