#!/usr/bin/env sh
set -eu
ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
cd "$ROOT"

uv run --with pyyaml python tests/validate.py
uv run python tests/planning-handoff.test.py
uv run python tests/flow-sessions.test.py
uv run --with pyyaml python tests/claude-code-build.test.py
uv run --with pyyaml python tests/codex-build.test.py
uv run python tests/codex-install.test.py
uv run python tests/codex-trial.test.py
node --no-warnings --experimental-strip-types tests/codex-policy.test.mjs
node --no-warnings --experimental-strip-types tests/ai-memory.test.mjs
node --no-warnings --experimental-strip-types tests/shell-words.test.mjs
node --no-warnings --experimental-strip-types tests/flow-evidence-guard.test.mjs
node --no-warnings --experimental-strip-types tests/flow-governance-guard.test.mjs
node --no-warnings --experimental-strip-types tests/flow-credentials-guard.test.mjs
node --no-warnings --experimental-strip-types tests/guard-cases.test.mjs
node --no-warnings tests/claude-code-context.test.mjs
node --no-warnings --experimental-strip-types tests/claude-code-shims.test.mjs
node --no-warnings --experimental-strip-types tests/claude-code-guard.test.mjs
node --no-warnings --experimental-strip-types tests/claude-code-gate.test.mjs
node --no-warnings --experimental-strip-types tests/claude-code-publication.test.mjs
# OMP loads the extensions under Bun and the guard modules load there too, so run them there when it is available.
if command -v bun >/dev/null 2>&1; then
  bun tests/ai-memory.test.mjs
  bun tests/shell-words.test.mjs
  bun tests/flow-evidence-guard.test.mjs
  bun tests/flow-governance-guard.test.mjs
  bun tests/flow-credentials-guard.test.mjs
  bun tests/guard-cases.test.mjs
  bun tests/claude-code-context.test.mjs
  bun tests/claude-code-shims.test.mjs
  bun tests/claude-code-guard.test.mjs
  bun tests/claude-code-gate.test.mjs
  bun tests/claude-code-publication.test.mjs
else
  printf '%s\n' 'skip: bun not on PATH; the extension and guard tests ran under Node only'
fi
node --no-warnings tests/bash-patterns.test.mjs
sh -n omp/bin/flow-omp
./tests/install.test.sh
./tests/flow-exclude.test.sh
# The PowerShell launcher and its tests run under pwsh on any OS; CI's Ubuntu has it.
if command -v pwsh >/dev/null 2>&1; then
  pwsh -NoProfile -File tests/ps-syntax.ps1
  pwsh -NoProfile -File tests/flow-omp.test.ps1
else
  printf '%s\n' 'skip: pwsh not on PATH; PowerShell tests not run'
fi
printf '%s\n' 'ok: shell syntax'
