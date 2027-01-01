# Flow for Codex

This directory stages a distribution for cloud and local use. Both profiles rely on the agent following instructions. The local hook example is inactive. The project installer is available. Fresh hosted task validation remains pending. An approval recorded in chat does not grant authority in another task.

## Rebuild

From the repository root run:

```sh
uv run python tools/build-codex.py
uv run python tools/build-codex.py --check
uv run --with pyyaml python tests/codex-build.test.py
sh tests/run.sh
```

The generator owns AGENTS.md, manifest.json, skills/, agents/, runtime/omp/ and context/ here. Keep this README by hand. The check reports missing, changed and extra outputs without writing. Inspect unexpected files yourself. The generator refuses to discard them.

The manifest records the repository VERSION and Codex revision. Each skill has a companion agents/openai.yaml. To preserve the four verbatim copies from docs/PORTING.md, keep version labels outside SKILL.md. The shared rules derive from omp/rules. The coordinating instructions live in tools/codex/instructions.md. Keep personal preferences out of this shared file.

## Update a translation

Change Flow behavior in omp/ first. Translate host mechanics in tools/codex/adaptations.json. Each before block must match once in the named source file and blocks must follow source order. The shared-notes entry applies to all three conventions files. On a mismatch compare the new source with the old translation and reconcile both sides. Review the generated diff, including source additions outside translated blocks. Enforce the size caps in tests/doctrine-budget.json.

The notes workflows expect a separately connected SilverBullet service. They preserve revision checks, exact approval for durable memory and historical edits, and scoped worklog authority. No connection is required to build or test the distribution.

## Limits

The skills directory here is build output. A fresh cloud task still needs discovery and live validation. Avoid loading a second skill with the same name from a personal installation. If an independent role or protected operation is unavailable, report that gap and stop at the affected gate. Never claim a cloud action was intercepted just because this distribution describes the check.

## Role and guard checks

Run `uv run python codex/doctor.py --profile cloud` or select `local` to inspect a build. This reports files present, not host discovery. Python 3.11+ reads TOML. Use Node 24 for the TypeScript checks. Ten briefs derive from OMP. Three additional roles handle correctness, security and mechanical changes. The built-in explorer handles discovery. Model availability depends on the host. Agents must return BLOCKED if their tools or permissions cannot meet the assignment. Only Main delegates. Sandbox settings do not restrict external connectors by themselves.

After applying the private-artifact exclusion, run these from the distribution directory with ROOT set to the target repository root:

```sh
node --experimental-strip-types runtime/inspect.ts "$ROOT" contract .flow/contracts/demo.md
node --experimental-strip-types runtime/inspect.ts "$ROOT" plan .flow/plans/demo/PLAN.md
node --experimental-strip-types runtime/inspect.ts "$ROOT" tree
```

For Plan NONE measure the approved contract with kind implementation. Record the user's explicit decision, scope, kind, paths and exact digests in this session. Compare again on dispatch and resume. The tasks digest covers every regular file under the adjacent plan-tasks directory. The tree fingerprint includes mixed staged state. No command here issues approval. Do not import an approval from a checkout, transcript or another task.

## Local hook limitations

hooks/hooks.example.json is a test template only. Do not enable it for ordinary work. The adapter checks credentials, patch targets and publication patterns in supported PreToolUse events. It denies detected publication, gated roles, opaque resumes, unknown operations and unrecognized MCP calls because no trusted approval channel exists. It cannot let an approved writer through. A denial is a stop. Never work around it through another tool.

The adapter cannot attest to host support, hook delivery, error handling, all shell effects, nested calls, interactive input, direct connector actions or hosted tools. It does not authorize ordinary shell writes or enforce every edit. Use disposable fixtures for live checks. The profiles remain cooperative until tested on each target. Cloud does not depend on local hooks.

The shared test adapter supplies synthetic approvals in memory. It exercises decision functions, not UI prompts. Run node --experimental-strip-types tests/guard-cases.test.mjs and node --experimental-strip-types tests/codex-policy.test.mjs from the repository root. No production approval writer is included.

## Project installer

Follow [installation](../docs/INSTALL.md#codex-preview). Run commands from the Flow source root. The target must be another repository. Stop concurrent changes while installing or removing. Check the branch and status first. The installer never stages, commits or pushes changes.

| Destination in target | Contents |
|---|---|
| .agents/skills | Twelve skill directories with companion labels and resources |
| .codex/agents | Thirteen role definitions |
| .codex/flow | Runtime, rules, release manifest and ownership hashes |
| AGENTS.md | Marked block with project-relative paths |

Use `plan` for a read-only preview and `verify` for exact comparison. Repeat `install` with the same profile to update an intact install. Repeating it without changes is a no-op. When a release drops managed paths, uninstall with the old release first. Keep the ownership file with the install. Edit project instructions outside the marked block. Local edits to managed files stop the operation. Preserve and reconcile your changes before retrying. Handled write errors trigger rollback. Process termination or power loss can interrupt it.

For removal, select the profile used at installation:

```sh
uv run python codex/install.py uninstall --target "$target" --profile local
```

Only owned files, the exact managed block and empty directories created by the installer are removed. Never resolve collisions by automatically deleting existing personal skills. Duplicate checks cover the project root's discovery folders, personal .agents/skills, personal Codex agent files and known active remote skill directories. Check nested projects, plugins and administrator-provided entries separately.

## Validation levels

Run `uv run python tests/codex-discovery.test.py` separately with Codex CLI available. The probe uses fresh temporary homes and a disposable trusted repository. It checks the app server's enabled skills and paths before, during and after installation and lists hooks. It also checks the config response for role names and attempts CLI prompt inspection. It uses no model turn. Treat missing role or prompt evidence as unresolved.

The scripted trial in `tests/codex-trial.test.py` checks a real failing assertion and correction, evidence invalidation, a stable committed tree, and handoff validation. It does not simulate human consent or claim independent review.

| Probe | Result on Linux with Codex CLI 0.172.0-alpha.2 |
|---|---|
| Fresh local app-server skills | 0 before, 12 enabled from target, 0 after removal |
| Agent files | 13 validated, runtime loading unresolved by config/read |
| Prompt inspection | Unverified because the nested sandbox could not start |
| Hook activation | None. Synthetic policy tests only |
| Fresh hosted task and independent acceptance | Pending |

Before claiming hosted support, use a newly provisioned task with the approved release. Confirm unique skill names and locations, loaded project instructions and roles, read-only limits, and recovery after uninstall. Run a small approved change through separate planning, writing and independent review. Exercise missing and stale evidence with dummy files only. Record how unsupported checks are reported. Do not use live credentials, push changes, or treat a successful inventory check as enforcement.
