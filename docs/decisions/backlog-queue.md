# Backlog queue

Work: `feat/backlog-queue`, 4.2.0, 2026-12-02.

After 4.1.0, unstarted work sat in two places: journal `[ ]` items, which the dashboard showed as its To do card, and the `<Project> Backlog` pages. The user had to check both to know what was waiting to be done.

## Decisions

- **Every `[ ]` lives on its project's Backlog page, under `## Next` (soon) or `## Open` (someday), never on a journal.** Journals log only work that happened.
- **`## Next` sits above `## Open` and exists only while it has items.** Order inside a section is priority; promoting or demoting an item is cutting its line and pasting it elsewhere.
- **Starting, progress and closing follow 4.1.0's Lifecycle rules 1, 2 and 6, from either section.**
- **An owned `[/]` that stops unfinished goes to the top of its Backlog's `## Next` as `[ ] <text> (from [[Journal/<origin day>]])`.** Its steps stay on the days they happened.
- **Follow-ups are always Backlog items.**
- **When no project fits, the agent asks which page.** There is no catch-all page until one is needed, and a Backlog page needs no project page: Carakan Backlog has none.
- **A journal `[ ]` gets the hint "belongs on a Backlog page" at any age,** replacing the 60-day hint. The 14-day hint for a stray `[/]` stays.
- **`Library/Open Work` owns Next detection.** `openWork.items()` sets `section` from the nearest level-2 heading, with `openWork.isNext` and `openWork.backlogProject` beside it. `openWork.staleRule` became `openWork.hintRule`, and a hint's field is `rule`.
- **Mode A rows carry `section` and `hint`.**
- **The dashboard's cards are Next, In progress, Waiting, Backlog, Done this week and Journal days.** Now shows In progress, Waiting, Next and Misplaced per project; a Next item's project is its Backlog page's name. Projects lists the projects with done work, a `[/]` or a Next item. "To do" is gone.
- **`notes-worklog` fits its 6144-byte cap by trimming duplicate wording.** The cap did not change.
- **The space was migrated in one pass.** Three journal items moved, each with `(from [[Journal/<day>]])`: the font permission item to Carakan Backlog's `## Next`, the VoIP test to fiatsonus Backlog's `## Next`, and the median helper to fiatsonus Backlog's `## Open`.

## Rejected

- A fifth task state for Next.
- Priority tags.
- Dates or staleness on Backlog items.
- A catch-all Backlog page up front.
- Keeping journal `[ ]` items as the user's agenda.
- An age limit for a journal `[ ]`.

## Open

- Next detection reads only level-2 headings named exactly `Next`.
- A `## Next` left without open items is not flagged: Answerbox Backlog holds only `[x]` items there.
- Next items group by the Backlog page's name, so Carakan groups apart from journal headings that link `[[Aksara Jawa]]`.
- Claude Code cloud sessions grep the mirror for `- [ ]` and get no section: nothing tells them to read a Backlog item's `## Next` or `## Open` heading.
