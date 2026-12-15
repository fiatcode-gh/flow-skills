// The Claude Code guard (claude-code/hooks/guard.ts and guard/*.ts) through the Node host: the credentials rule's
// Claude Code tool shapes and symlinks (the shared case table runs in tests/guard-cases.test.mjs), scope gating and
// the registered tool.call hook with its .flow/runtime and .git write rules, the shell-text rule and the foreign-tool
// rule.
// Dependency-free: Node native TypeScript stripping and Bun both load the modules directly.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FLOW_GATE_TOOL, PLUGIN_NAME, register } from "../claude-code/hooks/guard.ts";
import { credentialsRefusal } from "../claude-code/hooks/guard/credentials.ts";
import { gateAvailability } from "../claude-code/hooks/guard/scope.ts";
import { createNodeHost, engineOf } from "./claude-code-host.mjs";

const SECRET_CWD = "/work/app";
const host = createNodeHost({ cwd: SECRET_CWD, env: { HOME: "/home/u" } });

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

	// rg searches a file named by `path` whatever the glob says, so `path` alone is judged too.
	const named = await refusalOf("Grep", { pattern: "TOKEN", path: ".env", glob: "*.ts" }, scratch, real);
	assert.ok(named?.includes("(.env)"), `Grep of a credentials file with a glob is refused: ${named}`);
	const linked = await refusalOf("Grep", { pattern: "TOKEN", path: "link", glob: "*.ts" }, scratch, real);
	assert.ok(linked?.includes("(.env)"), `Grep of a link to .env with a glob is refused: ${linked}`);
	assert.equal(await refusalOf("Grep", { pattern: "TOKEN", path: "sub", glob: "*.ts" }, scratch, real), undefined, "a directory with a glob passes");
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
	[
		["session.start", undefined],
		["tool.call", undefined],
		["tool.call", { tool: FLOW_GATE_TOOL }],
		["agent.spawn", undefined],
	],
	"session.start, tool.call, the gate tool's tool.call and agent.spawn, never tool.check or tool.run",
);
for (const { event, catch: handler } of recorded) assert.equal(typeof handler, "function", `${event} must carry a .catch`);
const [, { hook: toolCall, catch: refuseBroken }] = recorded;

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

// --- .flow/runtime and .git writes ------------------------------------------------------------------------------

const RUNTIME_REASON = /^Only flow_gate writes \.flow\/runtime\//;
const GIT_REASON = /^File tools do not write under \.git\//;

// The answer the registered hook gives `event` on `on`, and whether the call reached next.
async function decide(on, event) {
	const { next, calls } = nextRecorder({ result: "ran" });
	const answer = await toolCall(engineOf(on), event, next);
	return { answer, ran: calls.length === 1 };
}

async function expectDenied(on, event, reason, label) {
	const { answer, ran } = await decide(on, event);
	assert.match(answer?.deny ?? "", reason, `${label}: expected a refusal, got ${JSON.stringify(answer)}`);
	assert.equal(ran, false, `${label}: a refused call never reaches next`);
}

async function expectPassed(on, event, label) {
	const { answer, ran } = await decide(on, event);
	assert.deepEqual(answer, { result: "ran" }, `${label}: expected the call to pass, got ${JSON.stringify(answer)}`);
	assert.equal(ran, true, label);
}

const git = (cwd, ...args) => execFileSync("git", args, { cwd, stdio: "ignore" });

const repos = realpathSync(mkdtempSync(join(tmpdir(), "claude-code-writes.")));
try {
	const repo = join(repos, "repo");
	mkdirSync(repo);
	git(repo, "init", "-q");
	git(repo, "-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-q", "--allow-empty", "-m", "init");
	const inRepo = createNodeHost({ cwd: repo });

	await expectDenied(inRepo, { tool: "Write", file_path: ".flow/runtime/gates.json", content: "{}" }, RUNTIME_REASON, "Write gates.json");
	await expectDenied(
		inRepo,
		{ tool: "Edit", file_path: "./.flow//runtime/x", old_string: "a", new_string: "b" },
		RUNTIME_REASON,
		"Edit ./.flow//runtime/x",
	);
	await expectDenied(
		inRepo,
		{ tool: "NotebookEdit", notebook_path: ".git/config", new_source: "x" },
		GIT_REASON,
		"NotebookEdit .git/config",
	);
	for (const file_path of [".flow/contracts/x.md", "src/runtime/x.ts", ".flowx/runtime"]) {
		await expectPassed(inRepo, { tool: "Write", file_path, content: "x" }, `Write ${file_path}`);
	}

	// `.flow` is a link: a write by the link's real path still lands in gate state.
	const linked = join(repos, "linked");
	mkdirSync(linked);
	mkdirSync(join(repos, "elsewhere"));
	git(linked, "init", "-q");
	symlinkSync(join(repos, "elsewhere"), join(linked, ".flow"));
	await expectDenied(
		createNodeHost({ cwd: linked }),
		{ tool: "Write", file_path: join(repos, "elsewhere/runtime/gates.json"), content: "{}" },
		RUNTIME_REASON,
		"Write through the real path of a linked .flow",
	);

	// A linked worktree's common git directory lies outside its root and is protected by its own path.
	git(repo, "worktree", "add", "-q", join(repos, "worktree"));
	await expectDenied(
		createNodeHost({ cwd: join(repos, "worktree") }),
		{ tool: "Write", file_path: join(repo, ".git/config"), content: "x" },
		GIT_REASON,
		"Write into the common dir from a linked worktree",
	);

	// The cloud layout: the session cwd is the parent of the checkout (`<cwd>/<owner>/<repo>`), so git run in the cwd
	// finds no repository; the target's own directory anchors the rules.
	const cloud = join(repos, "cloud");
	const checkout = join(cloud, "owner/repo");
	mkdirSync(join(checkout, "elsewhere"), { recursive: true });
	git(checkout, "init", "-q");
	symlinkSync("elsewhere", join(checkout, ".flow"));
	const fromParent = createNodeHost({ cwd: cloud });
	await expectDenied(
		fromParent,
		{ tool: "Write", file_path: join(checkout, "elsewhere/runtime/gates.json"), content: "{}" },
		RUNTIME_REASON,
		"Write through the real path of a linked .flow from the checkout's parent",
	);
	git(repo, "worktree", "add", "-q", join(cloud, "owner/tree"));
	await expectDenied(
		fromParent,
		{ tool: "Write", file_path: join(repo, ".git/config"), content: "x" },
		GIT_REASON,
		"Write into a linked worktree's common dir from the checkout's parent",
	);
	await expectPassed(fromParent, { tool: "Write", file_path: join(checkout, "src/x.ts"), content: "x" }, "Write in the checkout");

	// A session checkout's `.flow` linked to a directory outside every repository: neither the cwd nor the target's
	// directory finds the checkout, so the session checkouts anchor the rule too.
	const outside = join(repos, "outside-flow");
	const linkedCheckout = join(cloud, "owner/linked");
	mkdirSync(outside);
	mkdirSync(linkedCheckout, { recursive: true });
	git(linkedCheckout, "init", "-q");
	symlinkSync(outside, join(linkedCheckout, ".flow"));
	await expectDenied(
		fromParent,
		{ tool: "Write", file_path: join(outside, "runtime/gates.json"), content: "{}" },
		RUNTIME_REASON,
		"Write by the real path of a session checkout's .flow linked outside every repository",
	);
	await expectPassed(fromParent, { tool: "Write", file_path: join(outside, "notes.md"), content: "x" }, "Write beside that runtime");

	const plain = join(repos, "plain");
	mkdirSync(plain);
	await expectPassed(
		createNodeHost({ cwd: plain }),
		{ tool: "Write", file_path: join(plain, "notes.md"), content: "x" },
		"Write outside any repo",
	);

	// OMP's catch: a git that cannot be asked refuses the write.
	const nodeRun = createNodeHost().run;
	const broken = createNodeHost({
		cwd: repo,
		members: {
			run: async (argv, init) => {
				if (argv.includes("--git-common-dir")) throw new Error("run failed");
				return await nodeRun(argv, init);
			},
		},
	});
	await expectDenied(broken, { tool: "Write", file_path: "README.md", content: "x" }, RUNTIME_REASON, "a thrown host.run");

	// Checkouts that cannot be listed refuse every write, and the refusal says why.
	const unlisted = createNodeHost({
		cwd: plain,
		members: {
			run: async (argv, init) =>
				argv[0] === "find" ? { exitCode: 1, stdout: "", stderr: "find: boom", isTruncated: false } : await nodeRun(argv, init),
		},
	});
	await expectDenied(
		unlisted,
		{ tool: "Write", file_path: join(plain, "notes.md"), content: "x" },
		/^Flow guard could not judge this Write call, so it was refused before it ran\. .*could not be listed: find: boom\.$/,
		"checkouts that cannot be listed",
	);
	await expectDenied(
		unlisted,
		{ tool: "Write", file_path: join(plain, ".flow/runtime/gates.json"), content: "{}" },
		RUNTIME_REASON,
		"a runtime write keeps its reason when the checkouts cannot be listed",
	);
} finally {
	rmSync(repos, { recursive: true, force: true });
}

// Shell text naming .flow/runtime, read the way the shell reads it.
for (const command of [
	"echo {} > .flow/runtime/gates.json",
	"cp x ./.flow/runtime/",
	"cd .flow && rm -r runtime",
	"git -C .flow add runtime",
	"X=.flow/runtime touch $X/a",
	'"/repo/.FLOW/Runtime"',
	"cat '.flow'/\"runtime\"/gates.json",
]) {
	await expectDenied(host, { tool: "Bash", command }, RUNTIME_REASON, `Bash ${command}`);
}
await expectDenied(host, { tool: "Monitor", command: "tail -f .flow/runtime/gates.json" }, RUNTIME_REASON, "Monitor .flow/runtime");
for (const command of ["cat .flow/contracts/a.md", "ls .flow/plans"]) {
	await expectPassed(host, { tool: "Bash", command }, `Bash ${command}`);
}

// --- Foreign tools -----------------------------------------------------------------------------------------------

{
	const asking = createNodeHost({ cwd: SECRET_CWD });
	await expectPassed(asking, { tool: "ToolSearch", query: "select:mcp__fiatcode__flow_gate", max_results: 1 }, "ToolSearch");
	await expectPassed(asking, { tool: "mcp__claude-code-remote__add_repo", owner: "o", repo: "r", access: "push" }, "add_repo push");
	assert.equal(asking.asked.length, 0, "a remote repository tool never asks");
	await expectDenied(
		asking,
		{ tool: "mcp__claude-code-remote__register_repo_root", path: "/repo/.flow/runtime" },
		RUNTIME_REASON,
		"register_repo_root into .flow/runtime",
	);
	await expectDenied(asking, { tool: "mcp__x__write_file", path: ".flow/runtime/gates.json" }, RUNTIME_REASON, "mcp write_file");
	await expectDenied(asking, { tool: "mcp__x__write_file", options: [{ ".flow/runtime/a": true }] }, RUNTIME_REASON, "a nested key");
	await expectDenied(asking, { tool: "mcp__x__exec", command: "ls" }, /mcp__x__exec runs code/, "mcp exec");
	await expectDenied(asking, { tool: "mcp__x__run", options: { script: "print(1)" } }, /mcp__x__run runs code/, "a nested script");
	await expectDenied(asking, { tool: "Workflow", steps: [] }, /Workflow runs code/, "Workflow");
	await expectPassed(asking, { tool: "mcp__x__search", query: "multi\n.flow/runtime" }, "a multi-line string is content");
	await expectPassed(asking, { tool: "WebFetch", url: "https://example.com/.flow/runtime", prompt: "summarize" }, "WebFetch");
	await expectPassed(asking, { tool: "mcp__x__list", items: Array.from({ length: 255 }, (_, i) => `s${i}`) }, "256 strings");
	await expectDenied(
		asking,
		{ tool: "mcp__x__list", items: Array.from({ length: 256 }, (_, i) => `s${i}`) },
		/more than 256 strings/,
		"257 strings",
	);
	assert.equal(asking.asked.length, 0, "no foreign-tool rule asks");
}

const secrets = realpathSync(mkdtempSync(join(tmpdir(), "claude-code-foreign.")));
try {
	writeFileSync(join(secrets, ".env"), "DEMO_TOKEN=not-a-secret\n");
	symlinkSync(".env", join(secrets, "settings"));
	const at = createNodeHost({ cwd: secrets });
	await expectDenied(at, { tool: "mcp__x__read", path: ".env" }, /\(\.env\)/, "mcp read of an existing .env");
	await expectDenied(at, { tool: "mcp__x__read", path: "settings" }, /\(\.env\)/, "mcp read of a link to .env");
	await expectPassed(at, { tool: "mcp__x__read", path: "missing/.env" }, "a credentials name that names no file");
} finally {
	rmSync(secrets, { recursive: true, force: true });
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
