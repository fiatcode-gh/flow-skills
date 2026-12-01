# Four task states

Work: `feat!: four single-character task states (4.0.0)` ([#3](https://github.com/fiatcode-gh/flow-skills/pull/3)), released as 4.0.0, 2026-12-01.

The notes space had eight task states carried over from Logseq. The author used four of them.

## Decisions

- **Four states, one character each: `[ ]` open, `[/]` in progress, `[x]` done, `[-]` cancelled.** `[ ]` and `[x]` are SilverBullet's own; `[/]` and `[-]` are registered with `taskState.define`, `[-]` with `done = true`. Single characters read like checkboxes, and `[/]` and `[-]` match Obsidian's convention.
- **`[TODO]` became `[ ]`.** The author treats them as the same thing. The page now says what an open item is: on a journal it is agenda, on a `<Project> Backlog` page a parked idea. So open work is every `[ ]` and `[/]` outside `Library/`, not agenda states anywhere plus `[ ]` on backlog pages.
- **`[PARKED]` items became plain bullets under `## Parked`.** They are "revisit if X happens" notes, not work; as tasks they would count as open work.
- **`[DECLINED]` became `[-]`.** No reader needed to tell a declined item from a cancelled one.
- **`LATER`, `WAITING` and `NOW` were dropped.** Nothing in the space used them; the 180-day stale hint for `LATER` went with it. The one stale hint left is a journal `[ ]` older than 60 days.
- **The Open WebUI prompt reads pages instead of searching for markers.** GitHub's code search ignores `[`, `]` and `/`, so a search for `- [ ]` finds nothing; the prompt reads the backlog page and the project's journals.
- **The Claude Code cloud path greps with fixed strings** (`grep -rnF -e '- [ ]' -e '- [/]'`): as a regular expression `- [ ]` matches almost nothing useful.
- **A test fails on a retired state** offered as a marker or used as a query value (`state == "TODO"`), in the notes skills, the Notes rules, the Open WebUI prompt, `PRINCIPLES.md` and the tests.
- **The space was migrated after the release, in one pass of exact-line edits,** so agents ran the new rules against the old markers only for minutes.

## Rejected

- Keeping `[TODO]` beside `[ ]`: two markers for one meaning, kept apart only by habit.
- Word states (`[DOING]`, `[CANCELLED]`) for the two custom states: longer, and nothing gained over `[/]` and `[-]` once the set is four.

## Open

- The query-value check matches `==` only; `~=` and `{state = "…"}` pass.
- The cloud grep does not exclude `Library/` itself; the agent applies that rule. No `[ ]` sits under `Library/` today.
- Clicking a custom state in SilverBullet cycles through the registered states, so clicking `[/]` makes it `[-]`.
