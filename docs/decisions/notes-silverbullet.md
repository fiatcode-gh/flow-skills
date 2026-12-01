# Notes skills through SilverBullet

Work: `feat(omp)!: inject memory from the notes mirror and say when it cannot` (`feat/notes-memory`) and `feat!: notes-* skills read and write the SilverBullet space through MCP` on `feat/notes-silverbullet`, released as 3.0.0, 2026-11-30.

The author's notes moved from a graph of files on the laptop to a SilverBullet space on the server, which is the one writer: it commits page edits and pushes them to the notes repository on a timer.

## Decisions

- **Tool-neutral names.** The skills are `notes-worklog`, `notes-memory` and `notes-maintenance`, the variables `NOTES_MIRROR`, `NOTES_MIRROR_REPO` and `NOTES_PROJECT`, and the MCP server `silverbullet`. "Weft" named the old graph tool; the new names say what the skills do, and only the server name says which tool serves them. The server name is fixed because the Claude Code guard allows `mcp__silverbullet__lua` by that exact name (`silverbullet-lua-guard.md`).
- **Writes only through MCP, never a laptop file.** The server owns the space and its git history. A file written on the laptop would never reach it, or would race its push job. The skills call the `silverbullet` tools after a `help` check and have no file fallback; when `help` fails they stop with one line (`not configured`, `sign-in needed` or `server error`).
- **Cloud Claude Code sessions are read-only.** A push to the notes repository from the cloud would race the server's push job and never land in the space the server serves. So `notes_mirror` clones the repository for reading and every write is skipped with one line.
- **Memory is injected from a pulled mirror, not read over HTTP.** OMP reads `${NOTES_MIRROR}/AI Memory.md` at session start (the U2 decision): a local file is fast, needs no sign-in in the extension and works offline. A mirror that is missing, not a clone, has no readable hub or is stale yields a notice for the user instead of a silent `null`, so a broken setup is visible.
- **24 hours of staleness before a notice, against a 15-minute pull.** A missed pull or two is normal (laptop asleep, offline); a day without a pull means the timer is broken. The memory is still injected with the notice, because day-old memory beats none.
- **`memoryInjection` replaces `memoryBlock`.** It returns the block and the notice together, so the adapter cannot drop the reason; the block is framed in `<notes-memory>`.
- **A graduated memory page's date key is `recorded`, not `created`.** SilverBullet keeps `created` as a read-only built-in page attribute (the file time); a frontmatter `created` was shown locked and its journal link was hidden from queries.
- **OpenCode's MCP entry lives in a user-owned `opencode.jsonc` in OpenCode's global config directory, beside the linked `opencode.json`.** OpenCode 2.4.1 loads both files from that directory, then the profile that `OPENCODE_CONFIG` names. `flow-opencode run` sets `OPENCODE_CONFIG` to the profile, so a separate file named by `OPENCODE_CONFIG` would never load in a profile launch. The base `opencode.json` stays free of the server because it is public and every user of the repository would get the author's notes server.
- **Each harness owns its MCP servers in its own user config; the repository ships only one example per harness, with the same servers.** No installer writes, links or merges an MCP config: it holds credentials, and a link into the repository would let a harness write a key into a tracked file. `omp/mcp.example.json`, `claude-code/mcp.example.json` and `opencode/mcp.example.jsonc` list the same server names, and `tests/validate.py` fails when they differ. The OpenCode example takes the Context7 key from `CONTEXT7_API_KEY` because its target file may itself be tracked in the user's dotfiles. `opencode mcp add --global` is not the way in: OpenCode 2.4.1 writes `opencode.json` when both files exist, and that file links into this repository.

## Rejected

- Keeping the `weft-*` names: they name a retired tool, and the skills no longer touch it.
- A cloud write path through GitHub: it would race the server's push job, and its edits would not reach the space until the server pulled them, which it never does.
- A direct HTTP read of the hub at session start: it needs a token in the extension, fails offline and slows every start; the mirror already exists for cloud sessions.
- Adding the server to the tracked `opencode.json`: it is public, so the server belongs in the user's own file.
