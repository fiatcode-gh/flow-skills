---
name: silverbullet-mcp
description: Call shapes for the SilverBullet notes MCP commands; injected once, at a session's first `mcp__silverbullet_` call.
condition: "mcp__silverbullet_"
scope: "tool:bash, tool:eval"
interruptMode: tool-only
repeatMode: once
---

# SilverBullet MCP calls

Each tool is a bash command `mcp__silverbullet_<tool>` with space `fiat-codex`. Every parameter also takes a `--name value` flag. Use these shapes instead of running `--help` first:

- `help`: `mcp__silverbullet_help`; `--topic "Space Lua"` returns a server skill.
- `read`: only the space is positional. `mcp__silverbullet_read fiat-codex --page "P"` (also `--offset N --limit N`, `--outline`, `--rendered`). A page given as a second positional fails.
- `search`: `mcp__silverbullet_search fiat-codex "words" --limit 5` (`--mode phrase|semantic`).
- `lua`: `mcp__silverbullet_lua fiat-codex 'return 1 + 1'`. Before a query or script, load the server's `Querying` or `Space Lua` skill with `help --topic`.
- `write` creates a page: `mcp__silverbullet_write fiat-codex "P" --content "$c"`. Replacing a page needs `--ifRevision` from a plain `read`. Pass content through `--content`: positional content that starts with frontmatter `---` is read as a flag.
- `edit`: build the call with `jq` so multi-line text needs no escaping:
  `jq -n --arg o "$old" --arg n "$new" '{space:"fiat-codex",page:"P",edits:[{oldText:$o,newText:$n}]}' | mcp__silverbullet_edit -`
  Add `dryRun:true` to preview, `ifRevision` to refuse a newer change.

These shapes come from the server schema. On a usage error, run that tool's `--help` once.
