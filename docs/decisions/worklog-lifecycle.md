# Worklog lifecycle

Work: `feat/worklog-lifecycle`, 4.1.0, 2026-12-01.

Superseded in part by `docs/decisions/backlog-queue.md` (4.2.0): a journal holds no `[ ]`, put-aside work goes back to its Backlog page, the dashboard's To do became Next, and `openWork.staleRule` became `openWork.hintRule`.

With four task states in place, the same piece of work still showed up as several open items across days, a `[/]` had no owner or resume pointer, and waiting work looked like active work.

## Decisions

- **One open item per piece of work, on its origin day.** Work closed on a later day gets its headline and detail on the closing day, and the origin item becomes `[x] <text> → [[Journal/<day>]]` (or `[-]`) with no new detail.
- **A step done on a day in between is a normal `[x]` that links the origin day.** There is no second `[/]`.
- **Unfinished new work becomes `[/]` with a resume pointer:** a checkpoint path, PR, branch or ClickUp task.
- **Waiting is a text prefix, `waiting on <who/what>:`, not a fifth state.**
- **A `[/]` is the user's work across sessions; a session that resumes the work adopts it.** A `[/]` is stray when it has no journal touch in 14 days: neither its own day nor a later journal page that links it. Stray is a hint only.
- **Starting backlog work moves the line to today's journal with `(from [[<Project> Backlog]])`.** Backlog `## Done` sections stop growing.
- **`notes-worklog` has one Lifecycle section.** Its 6 numbered rules carry the 8 rules of the work. Mode A's "pull into today … source intact unless moving" follow-on is gone, and Mode A's query returns the stale hints from `openWork.hints` in `Library/Open Work`.
- **`Library/Open Work` in the space is the one home of the worklog's date, stale and waiting rules** (`openWork.hints`, `openWork.isWaiting`, `openWork.staleRule`). The dashboard and the agents' Mode A query read them. The dashboard is a view and owns no rule.
- **The Notes lines in all three harnesses query open `[ ]` and `[/]` items,** no longer "stray `[/]`" ones.
- **`tests/validate.py` fails when a port's `notes-worklog` differs from OMP's beyond its harness differences.** The three `notes-worklog` caps went from 4096 to 6144 bytes with the author's agreement.
- **The dashboard in the space splits In progress into active and Waiting.** A stray `[/]` gets the stale marker, and a Done this week card counts this week's journal `[x]` minus origin pointers. The cards are counts only and none is clickable; navigation lives in the button row above them (Journal: Today, Open Work, Journals, AI Memory, Search). Now sits directly under the cards, grouped by state inside each project: In progress, Waiting, To do. Projects shows each project's done work for the last 14 days as squares, one per day, shaded by that day's count. The dashboard says "to do" and "backlog" for open journal and Backlog items. The dashboard's widget box does not scroll on its own: SilverBullet's widget content box scrolls on overflow, and the dashboard's fractional height made a 1px inner scroller that caught the mouse wheel. The `SilverBullet Backlog` item for the WAITING and LATER sections moved to the journal when the work started and closed with it, on the same day; LATER was dropped with the state in 4.0.0.
- **The space was migrated in one pass over the open items on the day of the change.** Nothing needed to change: the gossip-pins item had closed, and no open `[/]` was blocked.

## Rejected

- A `done:` inline attribute: the finish-day `[x]` and the arrow link already carry the date, and Done this week would count the work twice.
- A `WAITING` state, or any fifth state.
- Copying an item into today and keeping the source ("pull into today"): open work would list the work twice.
- A `[/]` that never goes stale.
- Cards as Now filters: Now sat below the fold, so a click changed nothing visible.
- Clickable cards next to plain ones: two of six cards navigated and looked the same as the rest.
- Unlabeled backlog bars per project: they read as progress.
- Chips per project: unaligned, hard to read.
- Per-project counts in Projects: Now and the cards already carry them.

## Open

- "Touched" is page-level: a later journal that links the origin day for another item also counts as a touch.
- The Done this week card and the stray marker read the journal `date` attribute; a journal page without one is not counted.
