# Drop the Claude Code and OpenCode ports

Work: [flow-skills#8](https://github.com/fiatcode-gh/flow-skills/pull/8), `feat!: drop the Claude Code and OpenCode ports (6.0.0)`, 2026-12-09.

## What it was for

The author works only in OMP, plus Open WebUI for planning. The Claude Code and OpenCode ports were about 130 files, carried TypeScript copies of OMP's guards that `tests/validate.py` and the shared guard cases pinned to OMP, and made every doctrine change land three times. What was worth keeping was how to port, not the ports.

## Decisions

- **OMP and Open WebUI stay.** Open WebUI is not a harness port: it plans and emits handoffs that OMP picks up through `flow-external-session`, and the author still uses it.
- **A guide replaces the ports.** `docs/PORTING.md` is written for an agent: what carries over as text, each OMP mechanic and what a port must provide, the five behaviors a port enforces in code, and how to verify a port.
- **Tag `v4.2.0` holds the reference ports.** The guide points there instead of keeping a frozen copy in the tree.
- **The guard-case harness keeps its adapter shape.** `tests/guard-cases.test.mjs` runs OMP alone today, but a future port plugs in an adapter and gets the cross-adapter digest comparison back.
- **The credentials guard keeps its `opencode/service.json` rule.** It protects a real secret file on any machine with OpenCode installed; removing it would have been a behavior change.
- **Major version (6.0.0).** Users of the ports must uninstall; the CHANGELOG entry gives the commands.

## Rejected alternatives

- Keeping the ports unmaintained in the tree: they would drift from the doctrine silently and still look supported.
- Moving each port to its own repository: the same maintenance cost, spread out.

## Traps

- The old `runtimeShell` guard cases only pinned what the ports refused beyond OMP. They are gone from the tree; `PORTING.md` points at the `v4.2.0` copy.
- If 5.0.0 is tagged separately, it also ships both ports. `v4.2.0` stays correct as the reference, just older.

## Later

- 2026-12-15: Claude Code returns in 6.2.0, for Claude Code on the web only, generated from `omp/`. See [claude-code-web-port.md](claude-code-web-port.md).
