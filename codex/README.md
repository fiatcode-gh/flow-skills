# Flow for Codex

This directory stages a distribution for cloud and local use. Both profiles rely on the agent following instructions. No runtime hook, independent reviewer, cloud setup or installation is supplied in this unit. An approval recorded in chat does not grant authority in another task.

## Rebuild

From the repository root run:

```sh
uv run python tools/build-codex.py
uv run python tools/build-codex.py --check
uv run --with pyyaml python tests/codex-build.test.py
sh tests/run.sh
```

The generator owns AGENTS.md, manifest.json, skills/ and context/ here. Keep this README by hand. The check reports missing, changed and extra outputs without writing. Inspect unexpected files yourself. The generator refuses to discard them.

The manifest records the repository VERSION and Codex revision. Each skill has a companion agents/openai.yaml. To preserve the four verbatim copies from docs/PORTING.md, keep version labels outside SKILL.md. The shared rules derive from omp/rules. The coordinating instructions live in tools/codex/instructions.md. Keep personal preferences out of this shared file.

## Update a translation

Change Flow behavior in omp/ first. Translate host mechanics in tools/codex/adaptations.json. Each before block must match once in the named source file and blocks must follow source order. The shared-notes entry applies to all three conventions files. On a mismatch compare the new source with the old translation and reconcile both sides. Review the generated diff, including source additions outside translated blocks. Enforce the size caps in tests/doctrine-budget.json.

The notes workflows expect a separately connected SilverBullet service. They preserve revision checks, exact approval for durable memory and historical edits, and scoped worklog authority. No connection is required to build or test the distribution.

## Limits

The skills directory here is build output. A fresh cloud task still needs discovery and live validation. Avoid loading a second skill with the same name from a personal installation. If an independent role or protected operation is unavailable, report that gap and stop at the affected gate. Never claim a cloud action was intercepted just because this distribution describes the check.
