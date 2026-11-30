# notes skill set — shared conventions

Operational rules shared across the notes skills. This reference is copied beside each grouped skill so each skill stays self-contained.

## Writes go through SilverBullet

Every read and write goes through the MCP tools. The server commits each edit and pushes it to the GitHub repository `fiat-codex`. Never run git on notes. Never edit laptop files or the mirror.

## Notes guard

Call the MCP `help` tool first. Continue only when it succeeds and lists the space `fiat-codex`. Otherwise stop with one line: `not configured`, `sign-in needed` or `server error: <message>`.

Tools are `mcp__silverbullet__<tool>` (`help`, `read`, `search`, `write`, `edit`, `lua`). Load their deferred schemas with `ToolSearch` first; copy parameter names from them.

## Cloud sessions

When `NOTES_MIRROR_REPO` is set, skip the guard: run `notes_mirror` (Flow instructions, Notes) and read files under `$NOTES_MIRROR`. Open work: grep `- [TODO]`, `- [DOING]`, `- [LATER]`, `- [WAITING]`, and `- [ ]` in `* Backlog.md`, outside fenced code. The session is read-only: skip each write with `notes: cloud session is read-only, skipped <journal entry|task flip|memory write|maintenance edit>`.

## Notes space

Server `https://notes.fiatcode.dev`, MCP server `silverbullet`, space `fiat-codex`. Page names carry no folder prefix: `<Project>`, `<Project> Backlog`, `Journal/YYYY-MM-DD`, `AI Memory`, `AI Memory/<slug>`. A namespace is a folder; an alias is frontmatter `aliases:`.

Notes are configured when `${NOTES_MIRROR}` is set. To persist it, hand the user a command in their login shell's syntax — check `basename "$SHELL"`, never assume bash: fish `set -Ux NOTES_MIRROR ~/.local/share/notes-mirror`; bash or zsh `export NOTES_MIRROR="$HOME/.local/share/notes-mirror"` in the rc file. Then the user starts a fresh session.

## Block indentation — 2 spaces per nesting level

Never a tab, never 4 spaces. A level-1 child is 2 spaces in, level-2 is 4. Code inside fenced blocks keeps its own indentation verbatim — only the structural prefix that positions the fence follows the rule. `notes-maintenance` cleanup treats stray tab/4-space nesting as a scan target.

```
- top-level bullet
  - child (2 spaces)
    - grandchild (4 spaces)
```

## Headings — `##` sections, bullets underneath

The notes are document-shaped, not a pure outline. This is the single home for the house style:

- A section is a bare `## Title` with its content as bullets underneath — never a bulleted heading (`- ## X`).
- `##` is the top level inside a page (the page name is the title, so `#` stays unused); sub-sections are `###`. Lead prose sits above the first heading as bare text, no `- ` bullet.
- Journals group by project: `## [[Project]]` headings, where the heading is the wiki-link. A heading that names an existing page is a wiki-link; a plain section name (`## Overview`, `## See also`) stays plain text.
- Under `## [[Project]]`, drop the now-redundant project link from bullets; secondary and cross-project links stay inline.
- Sectioning is positional — everything after a heading belongs to it until the next heading. Project-less one-offs go above the first heading (the day's inbox); never leave a bullet stranded after a project group.

## Scan exclusions

When scanning for drift, plain-text mentions, or markers, skip: frontmatter, fenced code blocks and inline code, URLs, and the current page's own self-mentions.

## AI-stock phrases — never in the user's prose or in proposals

`comprehensive`, `robust`, `seamlessly`, `leveraged`, `streamlined`, `cutting-edge`.

## Backtick literal `[[links]]`

A bare `[[X]]` renders as a live link and indexes a backlink. When naming the syntax itself rather than linking the page, wrap it in backticks; reserve the bare form for an intended live link.

## Substance bar — page promotion

A new `[[Pattern]]` page needs 2+ sightings, or 1 sighting plus an obviously recurring shape. One sighting in one context is a lesson nested under its `[x]` bullet, not a page.
