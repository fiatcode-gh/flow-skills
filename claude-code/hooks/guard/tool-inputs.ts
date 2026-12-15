/**
 * flow-skills — Claude Code flow-guard: the rule for every tool without a rule of its own.
 *
 * Invariant: a path the file tools are refused cannot reach another tool. `Workflow`, and any tool whose input carries
 * code (`command`, `script` or `code`), is refused: the guard cannot judge code it does not run. Every other tool not
 * named below has each single-line string of its input, keys included, judged as a path: one that lands in
 * `.flow/runtime/` is refused, and one that names an existing credentials file, as written or by its real path, is
 * refused with OMP's credentials sentence. Strings are judged by value, not key, because MCP tools name files under
 * keys no list foresees; a multi-line string is content and is not judged. More strings than the cap refuse.
 *
 * The `mcp__claude-code-remote__*` repository tools are ordinary tools here: path rule only, never an ask. `add_repo`
 * with push access attaches credentials to this session and changes nothing others see; every push or pull request it
 * enables is a Bash command, which the publication rule judges.
 */
import type { Host } from "./host.ts";
import { basename, resolve } from "./node-shims.ts";
import { isCredentialsFile, refusal } from "./omp/credentials.ts";
import { hasRuntimeSegment, RUNTIME_WRITE_REASON } from "./omp/governance.ts";

// Tools judged by a rule of their own in hooks/guard.ts, mapped to it.
const RULED_TOOLS: Record<string, string> = {
	Read: "the credentials rule on its file_path",
	Grep: "the credentials rule on its path and glob",
	Bash: "the credentials and shell-text rules on its command",
	Monitor: "the credentials and shell-text rules on its command",
	Write: "the .flow/runtime and .git rules on its file_path",
	Edit: "the .flow/runtime and .git rules on its file_path",
	NotebookEdit: "the .flow/runtime and .git rules on its notebook_path",
};

// Tools that open no file the model names, mapped to the reason. A tool is added only with its reason, never a shell or
// code tool.
const EXEMPT_TOOLS: Record<string, string> = {
	Agent: "the dispatch gate reads its brief",
	SendMessage: "the resume gate reads the resumed brief",
	TodoWrite: "keeps the session's task list; opens no file",
	AskUserQuestion: "asks the user, and carries the guard's own dialogs; opens no file",
	ExitPlanMode: "shows the plan to the user; opens no file",
	Skill: "loads a skill by name; opens no file the model names",
	ToolSearch: "loads a deferred tool's schema by name; opens no file",
	WebSearch: "queries the web; opens no local file",
	WebFetch: "fetches a URL over the network; opens no local file",
	Glob: "lists names matching a pattern; prints no file content",
	TaskStop: "stops a background task by id; opens no file",
	SubagentHandback: "returns a subagent's result to its parent; opens no file",
	mcp__fiatcode__flow_gate: "its own handler resolves the artifact inside .flow/",
};

// The engine's own keys on a `tool.call` event, beside the tool's arguments; they are not the tool's input.
const ENGINE_KEYS: Record<string, true> = { tool: true, tool_use_id: true, agentId: true };

// Keys compared lower-cased with `-` and `_` removed, so `command`, `Command` and `com-mand` are one key.
const CODE_KEYS: Record<string, true> = { command: true, script: true, code: true };

const MAX_STRINGS = 256;

type Reading = { codeKey: string | undefined; strings: string[] };

function collect(text: string, reading: Reading): void {
	if (text !== "" && !text.includes("\n") && !text.includes("\r")) reading.strings.push(text);
}

// Records the first key that carries code (a non-empty string, a list or an object) and every single-line string,
// keys included; the engine's own top-level keys are skipped with their values.
function walk(value: unknown, top: boolean, reading: Reading): void {
	if (typeof value === "string") {
		collect(value, reading);
		return;
	}
	if (value === null || typeof value !== "object") return;
	if (Array.isArray(value)) {
		for (const item of value) walk(item, false, reading);
		return;
	}
	for (const [key, child] of Object.entries(value)) {
		if (top && ENGINE_KEYS[key] === true) continue;
		const carriesCode = (typeof child === "string" && child !== "") || (child !== null && typeof child === "object");
		if (reading.codeKey === undefined && carriesCode && CODE_KEYS[key.toLowerCase().replace(/[-_]/g, "")] === true) {
			reading.codeKey = key;
		}
		collect(key, reading);
		walk(child, false, reading);
	}
}

// The reason a tool without a rule of its own must not run, or undefined.
export async function foreignToolRefusal(
	host: Host,
	tool: string,
	input: Record<string, unknown>,
	cwd: string,
): Promise<string | undefined> {
	if (Object.hasOwn(RULED_TOOLS, tool) || Object.hasOwn(EXEMPT_TOOLS, tool)) return undefined;
	const reading: Reading = { codeKey: undefined, strings: [] };
	walk(input, true, reading);
	if (tool === "Workflow" || reading.codeKey !== undefined) {
		return (
			`Flow guard: ${tool} runs code the guard cannot judge; use Bash, ` +
			"where the credentials, .flow/runtime and publication rules apply."
		);
	}
	if (reading.strings.length > MAX_STRINGS) {
		return `Flow guard: the ${tool} input holds more than ${MAX_STRINGS} strings, too many to judge; nothing ran.`;
	}
	for (const text of new Set(reading.strings)) {
		const path = resolve(cwd, text);
		if (hasRuntimeSegment(path)) return RUNTIME_WRITE_REASON;
		const stat = await host.stat(path);
		if (stat === undefined) continue;
		const named = [path, stat.realPath ?? path].find(isCredentialsFile);
		if (named !== undefined) return refusal(tool, { kind: "file", name: basename(named) }).reason;
	}
	return undefined;
}
