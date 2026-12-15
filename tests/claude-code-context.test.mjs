// Behavioral tests for the Claude Code port's always-on doctrine delivery: claude-code/hooks/context.mjs
// prints one generated context file as SessionStart/SubagentStart hook JSON. Dependency-free; runs under Node and Bun.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const HOOK = join(ROOT, "claude-code/hooks/context.mjs");
const CONTEXT = join(ROOT, "claude-code/context");
const EVENTS = ["SessionStart", "SubagentStart"];
const NAMES = ["flow-instructions", "flow-safety", "flow-evidence", "flow-artifacts"];

const run = (script, ...args) => spawnSync("node", [script, ...args], { encoding: "utf8" });
const contextText = (name) => readFileSync(join(CONTEXT, `${name}.md`), "utf8");

for (const event of EVENTS) {
	for (const name of NAMES) {
		const result = run(HOOK, event, name);
		assert.equal(result.status, 0, `${event} ${name}: exit ${result.status}: ${result.stderr}`);
		const output = JSON.parse(result.stdout);
		assert.equal(output.hookSpecificOutput.hookEventName, event, `${event} ${name}: hookEventName`);
		assert.equal(output.hookSpecificOutput.additionalContext, contextText(name), `${event} ${name}: additionalContext must be the file text`);
	}
}

const refused = (label, result) => {
	assert.equal(result.status, 1, `${label}: exit ${result.status}`);
	assert.equal(result.stdout, "", `${label}: stdout must be empty`);
	assert.notEqual(result.stderr, "", `${label}: needs a message on stderr`);
};
refused("unknown name", run(HOOK, "SessionStart", "flow-unknown"));
refused("unknown event", run(HOOK, "PreToolUse", "flow-safety"));
refused("missing arguments", run(HOOK));

const scratch = mkdtempSync(join(tmpdir(), "claude-code-context."));
try {
	mkdirSync(join(scratch, "hooks"));
	mkdirSync(join(scratch, "context"));
	copyFileSync(HOOK, join(scratch, "hooks/context.mjs"));
	writeFileSync(join(scratch, "context/flow-safety.md"), "x".repeat(10001));
	refused("oversized file", run(join(scratch, "hooks/context.mjs"), "SessionStart", "flow-safety"));
	refused("missing file", run(join(scratch, "hooks/context.mjs"), "SessionStart", "flow-evidence"));
} finally {
	rmSync(scratch, { recursive: true, force: true });
}

for (const name of NAMES) {
	const text = contextText(name);
	assert.ok(text.length < 10000, `${name}: ${text.length} characters, must stay under 10,000`);
	assert.notEqual(text.split("\n", 1)[0], "---", `${name}: must carry no frontmatter`);
}

const instructions = contextText("flow-instructions");
assert.ok(instructions.startsWith("# Flow in Claude Code on the web (fiatcode plugin)\n"), "flow-instructions: must start with the preamble heading");
for (const phrase of ["load it with `ToolSearch` before its first call", "mcp__fiatcode__flow_gate", "git push -u origin <branch>", "cd <absolute checkout> && ", "gh api repos/<owner>/<repo>/pulls -X POST"]) {
	assert.ok(instructions.includes(phrase), `flow-instructions: missing ${JSON.stringify(phrase)}`);
}
for (const phrase of ["mcp__github", "built-in GitHub"]) {
	assert.ok(!instructions.includes(phrase), `flow-instructions: must not name ${JSON.stringify(phrase)}`);
}

console.log("ok: claude-code context hooks");
