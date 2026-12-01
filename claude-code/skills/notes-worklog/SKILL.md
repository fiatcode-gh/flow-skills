---
name: notes-worklog
description: 'Use the user''s SilverBullet notes space through MCP as the human worklog: query scoped open work, update status only for work the session owns, and log completed Flow work to today''s journal. Query is read-only.'
---

# Notes worklog

## Notes guard

Before any operation, run the notes guard in `references/conventions.md`; stop on anything but success. Never `write` over an existing page. Read `references/voice.md` before writing; use `references/page-archetypes.md` when creating/extending pages.

## Cloud sessions

When `NOTES_MIRROR_REPO` is set, follow Cloud sessions in `references/conventions.md`: read the mirror, skip each write.

## Mode A — query open work

Run `lua` with exactly:

```lua
local rows = {} for _, t in ipairs(openWork.items()) do table.insert(rows, {page = t.page, state = t.state, text = t.text, pos = t.range and t.range[1] or t.pos}) end return rows
```

Open work: `[TODO]`, `[LATER]`, stray `[DOING]`, `[WAITING]`, and `- [ ]` on `<Project> Backlog`. Filter rows by page/text to the user's topic or the session's project; for a journal row without the project link, `read` the journal for its `## [[Project]]` heading. Keep the original text; group by source, recent-first. Stale hints, by journal date: TODO 60 days, LATER 180 days; they are triage signals, not deletion advice.

Query mode is read-only: mutate only when the user asks or for Mode C's owned items, never merely similar results. Follow-ons: mark done → flip the marker, add result context; pull into today → a fresh `[TODO]` in today's journal, source intact unless moving; promote to a page → confirm the page first.

## Mode B — log completed work

Date in Asia/Jakarta, re-run before the edit: `TZ='Asia/Jakarta' date '+%Y-%m-%d'`. The page is `Journal/YYYY-MM-DD`: `read` it; only when `read` reports it missing, `write` it with frontmatter `tags: journal` and `date: "YYYY-MM-DD"`; otherwise `edit`. Recon a recent non-empty day and existing page names.

Human work facts only: one headline `- [x] <what>`, at most three result/why sub-bullets.

Follow-ups are never written unasked. After the entry, list candidates in chat; write only what the user confirms:

- `- [TODO] …` in the journal, the user's agenda: only the user can do it, nothing else tracks it (ClickUp, PR, issue, plan, contract), and it is lost without the entry;
- `- [ ]` on `<Project> Backlog`: parked findings and ideas, off the agenda.

Never a candidate: a check the session could not run (sub-bullet `not checked: X`), work tracked elsewhere (link it), someone else's work. `[LATER]` only on request.

Project entries go under `## [[Project]]`, without a redundant project link; project-less one-offs stay flat above the headings. No `## Misc`. Create/extend pages only for durable substance; near-match existing page names. Show touched lines after writing. Never reformat unrelated history.

## Mode C — Flow lifecycle

When notes are configured, substantive Flow work invokes this mode automatically; ask no separate logging approval.

**Before work**

1. Query scoped open work (Mode A).
2. Record exact source items that genuinely match the work. Similar results are context only.
3. If the session takes ownership of an existing `[TODO]` / `[LATER]`, flip that exact item to `[DOING]` when action begins (`edit` the exact whole line). Recon, discussion or someone else's responsibility is not ownership.

**After work**

1. Re-query the same scope before mutating notes.
2. For exact items this session owned: completed → `[x]` (backlog `- [ ]` → `- [x]`) plus brief result context; still active → keep `[DOING]`; incomplete and no longer active → restore the prior state.
3. Log substantive completed work using Mode B automatically.
4. Propose follow-ups per Mode B.

**PR reviewer ownership exception**

In `flow-review` PR reviewer mode for someone else's PR, follow the PR-review rule in the Flow instructions (Notes). Author feedback on the user's own PR follows the normal rules.
