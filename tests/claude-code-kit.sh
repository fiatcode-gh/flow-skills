#!/usr/bin/env sh
# Claude Code's own checks of the port on the pinned version: `claude plugin validate` on the marketplace and the
# plugin (manifests and the hooks module's static analysis), then `claude plugin test` (the kit tests under
# claude-code/hooks/tests/). Uses `claude` on PATH when it is the pinned version; otherwise installs that version into
# a scratch HOME, which it removes. Needs the network for the install, so tests/run.sh does not run it.
set -eu
CC_VERSION=2.1.347
ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
cd "$ROOT"

scratch=
cleanup() {
	if [ -n "$scratch" ]; then rm -rf "$scratch"; fi
}
trap cleanup EXIT
trap 'exit 1' INT TERM

claude=claude
if ! command -v claude >/dev/null 2>&1 || [ "$(claude --version 2>/dev/null | cut -d' ' -f1)" != "$CC_VERSION" ]; then
	scratch=$(mktemp -d)
	curl -fsSL https://claude.ai/install.sh -o "$scratch/install.sh"
	HOME="$scratch" bash "$scratch/install.sh" "$CC_VERSION" >/dev/null
	claude="$scratch/.local/bin/claude"
	HOME="$scratch"
	export HOME
fi
found=$("$claude" --version | cut -d' ' -f1)
if [ "$found" != "$CC_VERSION" ]; then
	printf 'claude-code kit: expected Claude Code %s, got %s\n' "$CC_VERSION" "$found" >&2
	exit 1
fi

for target in . claude-code; do
	output=$("$claude" plugin validate "$target" 2>&1) || {
		printf '%s\n' "$output"
		printf 'claude-code kit: claude plugin validate %s failed\n' "$target" >&2
		exit 1
	}
	printf '%s\n' "$output"
	if printf '%s\n' "$output" | grep -q 'gating hook without .catch'; then
		printf 'claude-code kit: %s has a gating hook without .catch\n' "$target" >&2
		exit 1
	fi
done
"$claude" plugin test claude-code
printf 'ok: claude-code kit (Claude Code %s)\n' "$CC_VERSION"
