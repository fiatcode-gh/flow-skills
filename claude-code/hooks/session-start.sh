#!/bin/sh
# Claude Code keeps only about 2 KB of hook output in context, so print the
# short core and point at the full instructions by absolute path.
root=${CLAUDE_PLUGIN_ROOT:-$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)}
sed "s#FLOW_DOC#$root/hooks/flow-context.md#" "$root/hooks/flow-core.md"
# State the notes setup as fact, so the model does not guess it.
if [ -n "${NOTES_MIRROR_REPO:-}" ] && [ -n "${NOTES_MIRROR:-}" ]; then
  echo '- Notes: cloud session, read-only. `notes_mirror` clones `$NOTES_MIRROR_REPO` into `$NOTES_MIRROR` on first use; skip every notes write with a one-line notice.'
elif [ -n "${NOTES_MIRROR_REPO:-}" ]; then
  echo '- Notes: cloud setup incomplete (`NOTES_MIRROR` is unset). Skip the notes steps.'
elif [ -n "${NOTES_MIRROR:-}" ]; then
  echo '- Notes: SilverBullet space `fiat-codex` through the MCP server `silverbullet`; read and write only through it.'
else
  echo '- Notes: not configured (`NOTES_MIRROR` is unset). Skip the notes steps.'
fi
