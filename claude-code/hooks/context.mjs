// Prints one always-on doctrine file as SessionStart/SubagentStart hook JSON.
// Usage: node context.mjs <SessionStart|SubagentStart> <flow-instructions|flow-safety|flow-evidence|flow-artifacts>
// Claude Code moves an additionalContext string over 10,000 characters to a file and shows only a preview,
// so an oversized file fails loudly instead of being delivered in part.
import { readFileSync } from "node:fs";

const EVENTS = new Set(["SessionStart", "SubagentStart"]);
const NAMES = new Set(["flow-instructions", "flow-safety", "flow-evidence", "flow-artifacts"]);
const MAX_CHARACTERS = 10000;

function fail(message) {
	process.stderr.write(`context.mjs: ${message}\n`);
	process.exit(1);
}

const [event, name, ...rest] = process.argv.slice(2);
if (!EVENTS.has(event) || !NAMES.has(name) || rest.length > 0) {
	fail(`usage: node context.mjs <${[...EVENTS].join("|")}> <${[...NAMES].join("|")}>`);
}
let text;
try {
	text = readFileSync(new URL(`../context/${name}.md`, import.meta.url), "utf8");
} catch (error) {
	fail(`cannot read context/${name}.md: ${error.message}`);
}
if (text.length > MAX_CHARACTERS) {
	fail(`context/${name}.md has ${text.length} characters; the hook output cap is ${MAX_CHARACTERS}`);
}
process.stdout.write(`${JSON.stringify({ hookSpecificOutput: { hookEventName: event, additionalContext: text } })}\n`);
