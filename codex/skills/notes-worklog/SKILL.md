---
name: notes-worklog
description: 'Use the user''s SilverBullet notes space through MCP as the human worklog: query scoped open work, update status only for work the session owns, and log completed Flow work to today''s journal. Query is read-only.'
---

# Notes worklog

## Notes guard

Before any operation, run the notes guard in `references/conventions.md`; stop on anything but success. Never `write` over an existing page. Read `references/voice.md` before writing; use `references/page-archetypes.md` when creating/extending pages.

## Mode A — query open work

Use this read-only Lua query. Filter the returned rows inside the tool boundary to the requested scope before displaying them. If the helper is unavailable or results are truncated, disclose partial coverage.

```lua
local items = openWork.items() local hints = openWork.hints(items) local rows = {} for _, t in ipairs(items) do local h = hints[t.ref] table.insert(rows, {page = t.page, state = t.state, text = t.text, pos = t.range and t.range[1] or t.pos, section = t.section, hint = h and h.rule}) end return rows
```

Open work: every `[ ]` and `[/]` outside `Library/`; a Backlog row's `section` is `Next` or `Open`. Filter rows by page/text to the user's topic or the session's project; for a journal row without the project link, `read` the journal for its `## [[Project]]` heading. Keep the original text; group by source, recent-first. A row's `hint` is for triage, never a reason to change the item: a journal `[ ]` belongs on a Backlog page, a `[/]` is stray (Lifecycle 5).

Query mode is read-only: mutate only when the user asks or for Mode C's owned items. Every change follows Lifecycle; promote to a page → confirm the page first.

## Lifecycle

Started work has one open item, on the journal day it started (its origin day), and one place for its detail.

1. **Close.** On the origin day, mark the item `[x]` in place, with the detail under it. On a later day, write the `[x]` headline with all detail on that day (Mode B), then change the origin item to `[x] <original text> → [[Journal/<that day>]]`, with no new detail. Cancel the same way with `[-]`: the `[-]` headline says why in one sub-bullet.
2. **Progress in between.** Log a step finished on a day in between as a normal `[x]` on that day that links `[[Journal/<origin day>]]`. Never open a second `[/]`.
3. **New work.** When work that has no item starts, write it as `[/] <text>` on today's journal right away. Add a resume pointer once one exists: a checkpoint path, PR, branch or ClickUp task.
4. **Waiting.** Start the text of a blocked `[/]` with `waiting on <who/what>:`, for example `[/] waiting on Var-J's review: bump …`. Remove the prefix when the block clears.
5. **Ownership.** A `[/]` is the user's work in progress across sessions; a session that resumes the work adopts that item and never writes a new one. A `[/]` is stray when neither its origin day nor a later journal page that links the origin day is within the last 14 days.
6. **Starting backlog work.** Cut the `[ ]` line from `<Project> Backlog`, from either section, and write `[/] <text> (from [[<Project> Backlog]])` on today's journal. Add nothing to a backlog's `## Done`; leave it as it is.
7. **Backlog.** Every `[ ]` lives on its `<Project> Backlog` page, never on a journal: in `## Next` (soon) or `## Open` (someday). `## Next` sits above `## Open` and exists only while it has items. Order is priority, top first; cut a line between sections to promote or demote. If no project fits, ask the user which page; a Backlog page needs no project page.
8. **Put aside.** An owned `[/]` that stops unfinished and is no longer active goes back: cut it from the journal and write `[ ] <text> (from [[Journal/<origin day>]])` at the top of its Backlog's `## Next`, without its old `(from …)`. Its `[x]` steps stay.

## Mode B — log completed work

Date in Asia/Jakarta, re-run before the edit: `TZ='Asia/Jakarta' date '+%Y-%m-%d'`. The page is `Journal/YYYY-MM-DD`: `read` it; only when `read` reports it missing, `write` it with frontmatter `tags: journal` and `date: "YYYY-MM-DD"`; otherwise `edit`. Recon a recent non-empty day and existing page names.

Human work facts only: one headline `- [x] <what>`, at most three result/why sub-bullets.

Follow-ups are never written unasked. After the entry, list candidates in chat; write only what the user confirms, as Backlog items: `## Next` if the user says soon, else `## Open`.

Never a candidate: a check the session could not run (sub-bullet `not checked: X`), work tracked elsewhere (link it), someone else's work.

Project entries go under `## [[Project]]`, without a redundant project link; project-less one-offs stay flat above the headings. No `## Misc`. Create/extend pages only for durable substance; near-match existing page names. Show touched lines after writing. Never reformat unrelated history.

## Mode C — Flow lifecycle

Use Mode C for substantive Flow work when the user has requested SilverBullet tracking for the task or established standing authorization. Once authorized, track owned work without repeated prompts. Connecting the app, installing a skill, discussing work or querying status alone grants no write permission. Before substantive project work, check its project page for constraints if available.

**Before work**

1. Query scoped open work (Mode A).
2. Record exact source items that match the work. Similar results are context only.
3. If the session takes ownership of a `[ ]`, move it when action begins (Lifecycle 6); a journal `[ ]`: flip that exact item to `[/]` (`edit` the whole line). Adopt an existing `[/]` as it is (Lifecycle 5). Recon, discussion or someone else's responsibility is not ownership.
4. Work that matches no item: write its `[/]` when action begins (Lifecycle 3).

**After work**

1. Re-query the same scope before mutating notes.
2. For exact items this session owned: completed or cancelled → Lifecycle 1; still active → keep `[/]` (Lifecycle 4 when blocked); incomplete and no longer active → back to the Backlog (Lifecycle 8).
3. An owned `[/]` still open with no resume pointer → add one (Lifecycle 3).
4. Log substantive completed work using Mode B automatically. An item closed in place is already its entry.
5. Propose follow-ups per Mode B.

**PR reviewer ownership exception**

In `flow-review` PR reviewer mode for someone else's PR, log only the review or advance the user's own review item. Never turn findings on another author's code into backlog items. Author feedback on the user's own PR follows the normal rules.
