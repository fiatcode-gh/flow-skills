# SilverBullet `lua` through the Claude Code guard

The SilverBullet trial (`~/Development/Projects/_temp/silverbullet-trial/`, `NOTES.md`) found that the Claude Code guard refused `mcp__silverbullet__lua` because its input has a `code` key, while omp ran the same call. Agents need `lua` to query the space (`query[[from t = index.tasks() where t.state == "TODO"]]`) instead of reading pages one by one. Contract `silverbullet-lua-guard`, on `feat/silverbullet-lua-guard` from `bc4428e`.

## Decisions

1. **Allow `mcp__silverbullet__lua` by exact name.** It is the one entry in `CODE_TOOL_ALLOW` (`claude-code/hooks/guard/tool-inputs.ts`), with its reason: the Lua runs on the SilverBullet server inside the consented space, not on this host, so the guard's host checks have nothing to inspect; containment is the server's job. No pattern such as `mcp__*__lua`. No other SilverBullet tool needs an entry: `help`, `read`, `write`, `edit`, `search` and `screenshot` carry no code key.
2. **The allow lifts only the code-key refusal.** The call's single-line strings, a one-line `code` included, are still judged as paths, as for any foreign tool: one naming an existing secret file or landing in `.flow/runtime` is still refused. A multi-line `code` is content and is not judged.
3. **No inspection of the Lua text.** A denylist (`space.writePage`, `editor.*`, `shell.run`, `/.shell`) is beaten by building the name at run time (`_G["sh".."ell"]`), so it stops honest code and not injected code, which is the threat. It would also add a Lua-reading surface to maintain.
4. **No guard-level confirmation.** The guard stays refuse-or-pass. Claude Code's permission prompt already confirms each MCP call; whether to skip it is the user's settings choice. The plugin ships no allow rule for `mcp__silverbullet__*`.
5. **"Read-only Lua only" is rejected.** SilverBullet offers no read-only `lua`: the tool needs the `write` role plus the per-space Runtime API permission, and a `read` member reaches no capability endpoint. The guard could only approximate it through decision 3's text inspection.
6. **Containment lives on the server and belongs to the deployment unit (U2).** See the U2 inputs below.
7. **No omp or OpenCode change.** omp runs MCP tools as bash commands and its guards judge the command text only, so it already ran the call; allowing it in Claude Code makes the two agree. OpenCode's guard has no code-key rule. The tool has two names: `mcp__silverbullet__lua` in Claude Code, `mcp__silverbullet_lua` in omp. The Claude Code allow holds only while the client config names the server `silverbullet`; under any other name the call is refused as before.
8. **`.mcp.json` stays a credentials file, in all three harnesses.** Claude Code's `.mcp.json` and omp's `mcp.json` hold `headers` (bearer tokens), `env` and `args` with keys; a Context7 key already leaked once from `mcp.json` through a redaction (`docs/FIELD-TRIALS.md`). Judging by content would mean reading a possible secret file to decide, and rule 1 is shared by the three guards and pinned by `tests/validate.py`. Agents get a server URL from `claude mcp list`, omp's `/mcp list`, or the user.

## Threats weighed

- **Page content steering the agent.** Any page the agent reads through `read`, `search` or a query result can carry prompt-injection text, and `lua` gives that text a code path on the server. Decision 3 explains why the guard cannot filter it.
- **The account's full authority.** `lua` runs Space Lua in the Runtime's headless Chromium inside the SilverBullet container, with the approving account's identity, for the spaces ticked at consent. It can write pages, change settings and call external services (SilverBullet `Library/Std/Docs/Space Lua.md`: "The `lua` tool is not read-only"), and `shell.run` runs a shell command on the server (`Reference/API/shell.md`). In the trial container that is uid 0 with `data/` (all spaces, `users.json`) writable.
- **The guard's blindness inside Lua.** The guard's three checks (secret files, `.flow/runtime`, publication) protect this host's files and its git remotes. Lua cannot read or write this checkout, and the guard cannot see what it does on the server.

## U2 inputs

The server-side controls the deployment unit decides:

- which spaces the MCP consent covers;
- the per-writer Runtime API permission, and whether the Runtime API is on at all (the slim image refuses `lua` and `screenshot`);
- shell exposure (`shell.run`, `POST /.shell`) and the container user it runs as;
- reversibility: page writes land in the space's managed git revisions and can be reverted; shell effects and outbound calls cannot.

## Rejected

- A name pattern (`mcp__*__lua`): it would let any server's `lua` through on SilverBullet's reasoning.
- A Lua denylist, a guard-level confirmation and a read-only mode: decisions 3, 4 and 5.
- Reading `.mcp.json` to tell a credentials-free config apart: decision 8.
