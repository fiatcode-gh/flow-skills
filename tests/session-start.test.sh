#!/usr/bin/env sh
# Runs the Claude Code SessionStart hook the way Claude Code does, with a
# CLAUDE_PLUGIN_ROOT that is a drive-letter path under Git Bash on Windows.
set -eu
ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
fail() { printf 'FAIL: %s\n' "$*" >&2; exit 1; }

root="$ROOT/claude-code"
if command -v cygpath >/dev/null 2>&1; then root=$(cygpath -m "$root"); fi

contains() { case "$1" in *"$2"*) ;; *) fail "$3: missing $2" ;; esac; }

hook() { env "$@" CLAUDE_PLUGIN_ROOT="$root" sh "$ROOT/claude-code/hooks/session-start.sh"; }

out=$(hook NOTES_MIRROR= NOTES_MIRROR_REPO=)
contains "$out" '# Flow (flow-skills)' 'not configured'
contains "$out" "$root/hooks/flow-context.md" 'not configured'
contains "$out" 'Notes: not configured' 'not configured'

out=$(hook NOTES_MIRROR=/m NOTES_MIRROR_REPO=)
contains "$out" 'MCP server `silverbullet`' 'local'

out=$(hook NOTES_MIRROR=/m NOTES_MIRROR_REPO=o/r)
contains "$out" 'cloud session, read-only' 'cloud'

out=$(hook NOTES_MIRROR= NOTES_MIRROR_REPO=o/r)
contains "$out" 'cloud setup incomplete' 'cloud without mirror'

echo 'ok: session-start hook'
