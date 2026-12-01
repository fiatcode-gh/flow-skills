---
name: notes-maintenance
description: "Use for deliberate historical maintenance of the SilverBullet notes space through MCP: promote recurring topics to pages, retrofit wiki refs, clean structural/voice drift, or distill repeated journal lessons. Proposal/dry-run first; modifies old content only after approval."
---

# Notes maintenance

Historical notes rewrites are the dangerous mode. Normal work logging is append-focused (`notes-worklog`); memory has its own placement contract (`notes-memory`).

## Notes guard

Run the notes guard in `references/conventions.md` first; stop on anything but success. Read `references/conventions.md`, `voice.md` and `page-archetypes.md` before proposing edits.

## Cloud sessions

When `NOTES_MIRROR_REPO` is set, follow Cloud sessions in `references/conventions.md`: recon may read the mirror; skip each maintenance edit.

## Operations

### Promote

Find a recurring noun/topic with enough durable substance to earn a page. Recon all mentions, propose page archetype/name/lead and which existing mentions should become refs. Do not create a page merely because a noun appears often.

### Retrofit refs

For an existing page, find plain-text mentions and propose batches. Case-sensitive by default; exclude code blocks, inline code, URLs and self-mentions. Near-misses/casing changes are questions, not automatic links.

### Cleanup

Detect structural/voice drift without rewriting history for taste: overlong AI-like prose, vague narration, missing state markers, wrong bullet anatomy, third-person developer self-reference, retired bulleted headings/section labels, tab indentation, project grouping drift and other rules documented in the references.

Show `original → rewrite` with rule tags. No silent broadening.

### Distill

Collect repeated journal lessons/facts about a topic and draft a durable page/update that adds value beyond the chronology. Cite source days. Distillation does not delete the historical journal entries.

## Process

1. Recon affected pages/mentions and exclusions with `search` and `lua` (`index.pages()`, `index.relations()`, `index.aspiringPages()`).
2. Define exact scope.
3. Propose changes (or dry-run) grouped by operation/page.
4. Wait for approval before modifying old content.
5. Apply exactly the approved set with `edit`.
6. Audit touched pages with `read` (`rendered`) for structure and unintended edits, and `index.aspiringPages()` for new broken links; show the diff.
