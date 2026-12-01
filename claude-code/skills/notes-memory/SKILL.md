---
name: notes-memory
description: Read, write or garbage-collect the user's agent-facing memory in the SilverBullet notes space (page `AI Memory` and graduated `AI Memory/<slug>` pages, through MCP). Recall is read-only; durable writes require exact proposal/approval; GC is proposal-first and per-item by default.
---

# Notes AI memory

One skill, three modes: **recall**, **update**, **GC**. This is agent-facing durable memory, distinct from `notes-worklog` human work history.

## Notes guard

Run the notes guard in `references/conventions.md` first; stop on anything but success. Hub: page `AI Memory`. Read `references/memory-schema.md` before update/GC and `references/conventions.md`/`voice.md` for writes.

## Cloud sessions

When `NOTES_MIRROR_REPO` is set, follow Cloud sessions in `references/conventions.md`: recall reads `AI Memory.md` in the mirror; skip each memory write.

## Recall — read-only

Run it at the start of substantive work for the current project, the `## Global` section and `## Harness: [[Claude]]`; nothing injects the hub here. Also use it for another project's/harness's memory, a project page's working constraints, a graduated detail page, or explicit request to inspect memory.

`read` the hub, filter by scope and relevance, follow only relevant `[[AI Memory/<slug>]]` pointers/project pages, and report only what bears on the task. Do not dump the hub or rewrite anything.

## Update — durable/general/new + exact approval

A candidate must be **durable, general enough to matter again, and new**. Dedupe/update-in-place before adding.

Route by retrieval trigger, not topic:

- must be known before the user thinks to ask → hub (`Global`, matching Harness, or Project section);
- standing practice for every harness → propose a flow-skills `AGENTS.md`/Flow rule change rather than duplicating memory;
- project working constraint that is naturally discovered when working there → project page (`Gotchas worth remembering`);
- long procedure/detail → graduated `AI Memory/<slug>` page + one-line hub trigger pointer.

If the action always passes through a skill/rule that can deliver the warning exactly at trigger time, prefer that chokepoint over always-injected hub memory.

Show the exact new bullet or before/after edit and ask approval **before writing**. Apply it with `edit`. Create a graduated page with `write` only after `read` says it is missing, with the frontmatter in `references/memory-schema.md`. Proactive candidates are offered first; never silently write them.

## GC — placement before staleness

Run only on explicit request or after the user accepts an offered contradiction/size cleanup. `read` the full hub plus relevant graduated/project evidence; apply approved verdicts with `edit`. The first question is whether a bullet belongs in always-injected memory at all; age alone does not make a still-true preference stale.

Use the original five verdicts:

- **DELETE** — retired, superseded, contradicted by authoritative current state, or a one-off that never generalized;
- **DEMOTE** — useful but project/situational rather than injection-worthy; move to the matching project/detail home;
- **MERGE** — duplicate rules carrying the same meaning; compose from the surviving source wording;
- **GRADUATE** — one-line budget is hiding real procedure/detail; move detail to `AI Memory/<slug>` and leave a trigger pointer;
- **UPDATE** — meaning still true but a renamed/moved referent must be refreshed.

Keep/ambiguous is always valid. Default to per-item approval; `apply all` is the user's choice. Preserve surviving wording unless a verdict requires change. Never collapse a deliberate rule/counter-rule tension without asking. Show resulting diff and before/after hub/global size. A Global section creeping past roughly 25 bullets is a useful maintenance signal, not an automatic deletion threshold.
