// The Claude Code guard (claude-code/hooks/guard.ts and guard/*.ts) through the Node host: the credentials rule over
// the shared case table, Claude Code's tool shapes, symlinks, scope gating and the registered tool.call hook.
// Dependency-free: Node native TypeScript stripping and Bun both load the modules directly.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FLOW_GATE_TOOL, PLUGIN_NAME, register } from "../claude-code/hooks/guard.ts";
import { credentialsRefusal } from "../claude-code/hooks/guard/credentials.ts";
import { gateAvailability } from "../claude-code/hooks/guard/scope.ts";
import { createNodeHost, engineOf } from "./claude-code-host.mjs";

const table = JSON.parse(readFileSync(new URL("./fixtures/guard-cases.json", import.meta.url), "utf8"));
const SECRET_CWD = "/work/app";
const host = createNodeHost({ cwd: SECRET_CWD, env: { HOME: "/home/u" } });

function expectRefusal(reason, refuse, name, label) {
	assert.equal(reason !== undefined, refuse, `${label}: expected ${refuse ? "refuse" : "allow"}, got ${JSON.stringify(reason)}`);
	if (refuse && name !== undefined) assert.ok(reason.includes(`(${name})`), `${label}: the refusal must name (${name}), got ${reason}`);
}

// --- The shared case table (task 06 moves this into tests/guard-cases.test.mjs as the port adapter) -------------

for (const { path, refuse, name } of table.secretRead) {
	const reason = await credentialsRefusal(host, "Read", { file_path: path }, SECRET_CWD);
	expectRefusal(reason, refuse, name, `secretRead ${JSON.stringify(path)}`);
}
for (const { dir, glob, refuse, name } of table.secretGrep) {
	const input = glob === null ? { pattern: "TOKEN", path: dir } : { pattern: "TOKEN", path: dir, glob };
	const reason = await credentialsRefusal(host, "Grep", input, SECRET_CWD);
	expectRefusal(reason, refuse, name, `secretGrep ${JSON.stringify([dir, glob])}`);
}
for (const { command, refuse, name } of table.secretShell) {
	const reason = await credentialsRefusal(host, "Bash", { command }, SECRET_CWD);
	expectRefusal(reason, refuse, name, `secretShell ${JSON.stringify(command)}`);
}

// --- Tool shapes ---------------------------------------------------------------------------------------------------

const refusalOf = (tool, input, cwd = SECRET_CWD, on = host) => credentialsRefusal(on, tool, input, cwd);

const monitor = await refusalOf("Monitor", { command: "tail -f .env" });
assert.ok(monitor?.includes("(.env)"), `Monitor.command is shell text: ${monitor}`);
assert.match(monitor, /refused this Monitor call/, "the refusal names the Claude Code tool");
assert.equal(await refusalOf("Monitor", { command: "tail -f app.log" }), undefined);

const home = await refusalOf("Read", { file_path: "~/.env" }, SECRET_CWD, createNodeHost({ env: { HOME: "/home/u" } }));
assert.ok(home?.includes("(.env)"), `Read ~/.env expands HOME: ${home}`);

assert.equal(await refusalOf("Read", { file_path: 42 }), undefined, "a Read without a string path has nothing to judge");
assert.equal(await refusalOf("Write", { file_path: ".env", content: "x" }), undefined, "writing a credentials file prints nothing");
assert.equal(await refusalOf("Glob", { pattern: ".env*" }), undefined, "tools without a credentials rule pass");

// --- Symlinks: the realpath prefetch sees where a link lands ----------------------------------------------------------

const scratch = realpathSync(mkdtempSync(join(tmpdir(), "claude-code-guard.")));
try {
	writeFileSync(join(scratch, ".env"), "DEMO_TOKEN=not-a-secret\n");
	writeFileSync(join(scratch, "notes.txt"), "notes\n");
	symlinkSync(".env", join(scratch, "link"));
	symlinkSync("notes.txt", join(scratch, "plain"));
	mkdirSync(join(scratch, "sub"));
	const real = createNodeHost({ cwd: scratch });

	const read = await refusalOf("Read", { file_path: "link" }, scratch, real);
	assert.ok(read?.includes("(.env)"), `Read of a link to .env is refused by its target: ${read}`);
	const absolute = await refusalOf("Read", { file_path: join(scratch, "link") }, "/elsewhere", real);
	assert.ok(absolute?.includes("(.env)"), `an absolute link path is resolved too: ${absolute}`);
	assert.equal(await refusalOf("Read", { file_path: "plain" }, scratch, real), undefined, "a link to a plain file passes");

	// Grep without `path` searches the session directory: the link is found only when the cwd is used.
	const grep = await refusalOf("Grep", { pattern: "TOKEN", glob: "link" }, scratch, real);
	assert.ok(grep?.includes("(.env)"), `Grep without path uses the cwd: ${grep}`);
	assert.equal(await refusalOf("Grep", { pattern: "TOKEN", glob: "link" }, join(scratch, "sub"), real), undefined);
} finally {
	rmSync(scratch, { recursive: true, force: true });
}

// A scratch HOME given in shell text is compared with the real home through the prefetched realpaths.
const homes = realpathSync(mkdtempSync(join(tmpdir(), "claude-code-home.")));
try {
	mkdirSync(join(homes, "u"));
	symlinkSync("u", join(homes, "alias"));
	const at = createNodeHost({ env: { HOME: join(homes, "u") } });
	const same = await refusalOf("Bash", { command: `HOME=${join(homes, "alias")} gh auth token` }, SECRET_CWD, at);
	assert.ok(same?.includes("(gh auth token)"), `a HOME that resolves to the user's home is no scratch HOME: ${same}`);
	const other = await refusalOf("Bash", { command: `HOME=${join(homes, "scratch")} gh auth token` }, SECRET_CWD, at);
	assert.equal(other, undefined, "a HOME elsewhere is a scratch HOME");
} finally {
	rmSync(homes, { recursive: true, force: true });
}

// --- Scope gating ------------------------------------------------------------------------------------------------

const scoped = (platform, version) => gateAvailability(createNodeHost({ platform, version }));
for (const [platform, version, found] of [
	["darwin", "2.1.347", "darwin"],
	["win32", "2.1.347", "win32"],
	["macos", "2.1.347", "macos"],
	["linux", "2.1.338", "2.1.338"],
	["linux", "2.0.999", "2.0.999"],
	["linux", undefined, "unknown"],
	["linux", "2.1.x", "2.1.x"],
	["linux", "", ""],
]) {
	const reason = await scoped(platform, version);
	assert.ok(reason !== undefined, `gated actions must be refused on ${platform} ${version}`);
	assert.ok(reason.includes(`"${found}"`), `the reason names the found value ${found}: ${reason}`);
}
for (const version of ["2.1.339", "2.1.347", "2.1.1000", "2.2.0", "3.0.0", "10.0.0"]) {
	assert.equal(await scoped("linux", version), undefined, `linux ${version} is in scope`);
}

// --- The registered hooks ----------------------------------------------------------------------------------------

assert.equal(PLUGIN_NAME, "fiatcode");
assert.equal(FLOW_GATE_TOOL, "mcp__fiatcode__flow_gate");

function registrations() {
	const recorded = [];
	register((event, ...rest) => {
		const entry = { event, matcher: rest.length === 2 ? rest[0] : undefined, hook: rest.at(-1), catch: undefined };
		recorded.push(entry);
		return {
			catch(handler) {
				entry.catch = handler;
			},
		};
	});
	return recorded;
}

const recorded = registrations();
assert.deepEqual(
	recorded.map(({ event, matcher }) => [event, matcher]),
	[["tool.call", undefined]],
	"task 04 registers one tool.call hook and never tool.check or tool.run",
);
for (const { event, catch: handler } of recorded) assert.equal(typeof handler, "function", `${event} must carry a .catch`);
const [{ hook: toolCall, catch: refuseBroken }] = recorded;

function nextRecorder(answer) {
	const calls = [];
	const next = async (event) => {
		next.called = true;
		calls.push(event);
		return answer;
	};
	next.called = false;
	return { next, calls };
}

// A host whose every member throws: a hook that touches it cannot pass the call through.
const untouchable = new Proxy(
	{ pluginName: "fiatcode" },
	{
		get: (target, key) =>
			key in target
				? target[key]
				: () => {
						throw new Error(`host.${String(key)} must not be called`);
					},
	},
);

// The guard's own dialogs re-enter tool.call as AskUserQuestion; they pass to next untouched.
{
	const event = { tool: "AskUserQuestion", questions: [{ question: "Approve?", options: [{ label: "Approve" }] }] };
	const { next, calls } = nextRecorder({ result: "answered" });
	const answer = await toolCall(engineOf(untouchable), event, next);
	assert.deepEqual(answer, { result: "answered" });
	assert.equal(calls.length, 1);
	assert.equal(calls[0], event, "AskUserQuestion reaches next as the same event");
}

{
	const { next, calls } = nextRecorder({ result: "ran" });
	const answer = await toolCall(engineOf(host), { tool: "Read", file_path: ".env" }, next);
	assert.ok(answer.deny?.includes("(.env)"), `the registered hook denies Read .env: ${JSON.stringify(answer)}`);
	assert.equal(calls.length, 0, "a denied call never reaches next");
}

{
	const event = { tool: "Read", file_path: "README.md" };
	const { next, calls } = nextRecorder({ result: "ran" });
	assert.deepEqual(await toolCall(engineOf(host), event, next), { result: "ran" });
	assert.deepEqual(calls, [event]);
}

// Fail-closed: a broken stat makes the hook throw; the engine then asks the .catch, which denies.
{
	const broken = createNodeHost({
		members: {
			stat: async () => {
				throw new Error("stat failed");
			},
			exists: async () => true,
		},
	});
	const event = { tool: "Read", file_path: "README.md" };
	const { next, calls } = nextRecorder({ result: "ran" });
	await assert.rejects(toolCall(engineOf(broken), event, next), /stat failed/);
	const answer = await refuseBroken(engineOf(broken), event, next);
	assert.match(answer.deny ?? "", /Flow guard failed closed/, `the .catch denies: ${JSON.stringify(answer)}`);
	assert.equal(calls.length, 0);
	const passed = nextRecorder({ result: "ran" });
	passed.next.called = true;
	assert.deepEqual(await refuseBroken(engineOf(broken), event, passed.next), { result: "ran" }, "a hook that already ran next is finished");
}

console.log("ok: claude-code guard");
