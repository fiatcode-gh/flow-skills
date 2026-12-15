// The Claude Code port's flow_gate, record, session checkouts, settings-hook check and dispatch gate, for the behavior
// the shared case table (tests/guard-cases.test.mjs) cannot show: the one approval dialog and its answers, text
// answers from the registered hook, the cloud layout (session cwd above the checkout), the parent-only rule, settings
// hooks that could answer the dialog, record parity with OMP, resume, scope gating and truncated git output.
// Dependency-free: Node native TypeScript stripping and Bun both load the modules directly.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import governanceExtension from "../omp/extensions/flow-governance-guard.ts";
import { FLOW_GATE_TOOL, register } from "../claude-code/hooks/guard.ts";
import { checkoutRoots } from "../claude-code/hooks/guard/cloud.ts";
import { spawnRefusal } from "../claude-code/hooks/guard/dispatch.ts";
import { createGateState, gateAction } from "../claude-code/hooks/guard/gate.ts";
import { createNodeHost, engineOf } from "./claude-code-host.mjs";

const REFUSED = "Flow approval refused; nothing recorded.";
const scratch = realpathSync(mkdtempSync(join(tmpdir(), "claude-code-gate.")));
const home = join(scratch, "home");
mkdirSync(home);

const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
let made = 0;

// A fresh repository under `parent` (a new scratch dir when not given), with one commit unless `unborn`.
function repository(path = join(scratch, `repo-${(made += 1)}`), { unborn = false } = {}) {
	mkdirSync(path, { recursive: true });
	git(path, "init", "-q");
	git(path, "config", "user.email", "flow-test@example.invalid");
	git(path, "config", "user.name", "Flow Test");
	if (!unborn) {
		writeFileSync(join(path, "app.txt"), "v1\n");
		git(path, "add", "app.txt");
		git(path, "commit", "-qm", "base");
	}
	return path;
}

function write(path, text) {
	mkdirSync(dirname(path), { recursive: true });
	writeFileSync(path, text);
}

// A session over `cwd`: its host (answers scripted), module state and gate.
function session(cwd, options = {}) {
	const host = createNodeHost({ cwd, env: { HOME: home }, ...options });
	const state = createGateState();
	const gate = (input, agentId) => gateAction(host, state, input, { cwd, agentId });
	return { host, state, gate };
}

const gatesOf = (root) => join(root, ".flow/runtime/gates.json");
const readGates = (root) => (existsSync(gatesOf(root)) ? readFileSync(gatesOf(root)) : undefined);

async function present(gate, scope, kind, path) {
	const answer = await gate({ action: "present", scope, kind, path, summary: `${kind} for ${scope}` });
	assert.ok(answer.startsWith("Presented"), `present ${scope}/${kind}: ${answer}`);
}

try {
	// --- One dialog per approve, naming every target -----------------------------------------------------------------
	{
		const root = repository();
		for (const scope of ["a", "b", "c"]) write(join(root, `.flow/contracts/${scope}.md`), `# ${scope}\n`);
		const { host, gate } = session(root, { answers: ["Approve"] });
		for (const scope of ["a", "b", "c"]) await present(gate, scope, "contract", `.flow/contracts/${scope}.md`);
		assert.equal(host.asked.length, 0, "present asks nothing");
		const answer = await gate({ action: "approve", scope: "a,b,c", kind: "contract" });
		assert.equal(answer, "Approved 3 Flow artifact revisions: contract a, contract b, contract c.");
		assert.equal(host.asked.length, 1, "one approve asks once");
		const [{ question, options }] = host.asked;
		assert.deepEqual(options, ["Approve", "Refuse"]);
		for (const scope of ["a", "b", "c"]) {
			assert.ok(question.includes(`contract ${scope}: .flow/contracts/${scope}.md`), `the question names ${scope}: ${question}`);
		}
		const recorded = JSON.parse(readFileSync(gatesOf(root), "utf8"));
		assert.deepEqual(Object.keys(recorded.scopes).sort(), ["a", "b", "c"]);
	}

	// --- Anything but an exact "Approve" writes nothing --------------------------------------------------------------
	for (const reply of ["Refuse", "approve", "Approve ", "yes", undefined]) {
		const root = repository();
		write(join(root, ".flow/contracts/demo.md"), "# demo\n");
		const { host, gate } = session(root, { answers: [reply] });
		await present(gate, "demo", "contract", ".flow/contracts/demo.md");
		assert.equal(await gate({ action: "approve", scope: "demo", kind: "contract" }), REFUSED, `approve answered ${JSON.stringify(reply)}`);
		assert.equal(readGates(root), undefined, `approve answered ${JSON.stringify(reply)} wrote nothing`);
		assert.equal(host.asked.length, 1);
	}
	for (const reply of ["Refuse", "Approve ", undefined]) {
		const root = repository();
		write(join(root, ".flow/contracts/demo.md"), "# demo\n");
		const { gate } = session(root, { answers: ["Approve", reply] });
		await present(gate, "demo", "contract", ".flow/contracts/demo.md");
		await gate({ action: "approve", scope: "demo", kind: "contract" });
		const before = readGates(root);
		assert.equal(await gate({ action: "accept", scope: "demo", source: "closure" }), REFUSED, `accept answered ${JSON.stringify(reply)}`);
		assert.deepEqual(readGates(root), before, `accept answered ${JSON.stringify(reply)} left gates.json byte for byte`);
	}

	// --- The registered hook answers text, never calls next ----------------------------------------------------------
	{
		const hooks = [];
		register((event, ...rest) => {
			hooks.push({ event, matcher: rest.length === 2 ? rest[0] : undefined, hook: rest.at(-1) });
			return { catch() {} };
		});
		const gateHook = hooks.find(({ matcher }) => matcher?.tool === FLOW_GATE_TOOL).hook;
		const root = repository();
		write(join(root, ".flow/contracts/demo.md"), "# demo\n");
		const host = createNodeHost({ cwd: root, env: { HOME: home }, answers: ["Approve", "Approve"] });
		const next = async () => {
			throw new Error("the gate hook must not call next");
		};
		const call = async (input) => {
			const answer = await gateHook(engineOf(host), { tool: FLOW_GATE_TOOL, tool_use_id: "t", ...input }, next);
			assert.deepEqual(Object.keys(answer), ["result"], `the gate hook answers { result } only: ${JSON.stringify(answer)}`);
			assert.equal(typeof answer.result, "string", `the gate hook's result is text: ${JSON.stringify(answer)}`);
			return answer.result;
		};
		assert.match(await call({ action: "present", scope: "demo", kind: "contract", path: ".flow/contracts/demo.md", summary: "demo" }), /^Presented/);
		assert.match(await call({ action: "approve", scope: "demo", kind: "contract" }), /^Approved Flow contract/);
		assert.match(await call({ action: "accept", scope: "demo", source: "closure" }), /^Recorded Flow acceptance/);
		assert.match(await call({ action: "status", scope: "demo" }), /^Flow gate status/);
		assert.match(await call({ action: "clear", scope: "demo" }), /^Cleared Flow gate state/);
		assert.match(await call({ action: "nonsense", scope: "demo" }), /action must be present, approve, accept, status, or clear/);
		assert.match(await call({ action: "approve", scope: "demo", kind: "contract" }), /No current Flow gate presentation/);
		assert.match(await call({ action: "present", scope: "demo", agentId: "child" }), /interactive parent session/);
	}

	// --- The cloud layout: the session cwd is the checkout's parent --------------------------------------------------
	{
		const cwd = join(scratch, "cloud");
		const checkout = repository(join(cwd, "o/r"));
		write(join(checkout, ".flow/contracts/c.md"), "# c\n");
		const { gate } = session(cwd, { answers: ["Approve"] });
		const relative = await gate({ action: "present", scope: "c", kind: "contract", path: ".flow/contracts/c.md", summary: "c" });
		assert.ok(relative.startsWith(`Flow gates need a git repository, and ${cwd} is not inside one.`), relative);
		await present(gate, "c", "contract", join(checkout, ".flow/contracts/c.md"));
		assert.equal(await gate({ action: "approve", scope: "c", kind: "contract" }), "Approved Flow contract revision for scope c.");
		assert.ok(existsSync(gatesOf(checkout)), "the approval lands in the checkout's own gate state");
		const status = await gate({ action: "status", scope: "c", repo: checkout });
		assert.match(status, /contract: current/);
	}

	// --- Session checkouts -------------------------------------------------------------------------------------------
	{
		const host = createNodeHost({ env: { HOME: home } });
		const inside = repository();
		mkdirSync(join(inside, "sub"));
		assert.deepEqual(await checkoutRoots(host, join(inside, "sub")), [inside], "a cwd inside a repository is that checkout");

		const cwd = join(scratch, "roots");
		const s = repository(join(cwd, "s"));
		const r = repository(join(cwd, "o/r"));
		repository(join(cwd, "a/b/c"));
		mkdirSync(join(s, "inner/.git"), { recursive: true });
		assert.deepEqual(await checkoutRoots(host, cwd), [r, s].sort(), "two checkouts, sorted; deeper and foreign .git ignored");

		const many = join(scratch, "many");
		for (let index = 0; index < 17; index += 1) repository(join(many, `o/r${String(index).padStart(2, "0")}`), { unborn: true });
		await assert.rejects(checkoutRoots(host, many), /16/);
		write(join(many, "o/r00/.flow/contracts/c.md"), "# c\n");
		const { host: asking, gate } = session(many, { answers: ["Approve"] });
		await present(gate, "c", "contract", join(many, "o/r00/.flow/contracts/c.md"));
		const answer = await gate({ action: "approve", scope: "c", kind: "contract" });
		assert.notEqual(answer.startsWith("Approved"), true, `approve refuses when the checkouts cannot be listed: ${answer}`);
		assert.equal(asking.asked.length, 0);
		assert.equal(readGates(join(many, "o/r00")), undefined);
	}

	// --- Only the parent session writes ------------------------------------------------------------------------------
	{
		const root = repository();
		write(join(root, ".flow/contracts/demo.md"), "# demo\n");
		const { gate } = session(root, { answers: ["Approve"] });
		const child = "agent-1";
		const present_ = { action: "present", scope: "demo", kind: "contract", path: ".flow/contracts/demo.md", summary: "demo" };
		assert.equal(await gate(present_, child), "Flow artifacts are presented by the interactive parent session");
		await present(gate, "demo", "contract", ".flow/contracts/demo.md");
		assert.equal(await gate({ action: "approve", scope: "demo", kind: "contract" }, child), "Flow approval must be confirmed in an interactive parent session");
		assert.equal(
			await gate({ action: "accept", scope: "demo", source: "closure" }, child),
			"Flow acceptance state must be recorded by the interactive parent session",
		);
		assert.equal(await gate({ action: "clear", scope: "demo" }, child), "Flow gate state is cleared by the interactive parent session");
		assert.match(await gate({ action: "status", scope: "demo" }, child), /^Flow gate status/);
		assert.equal(readGates(root), undefined);
	}

	// --- Settings hooks that could answer the dialog -----------------------------------------------------------------
	{
		const hookOn = (event, matcher) => {
			const entry = { hooks: [{ type: "command", command: "echo approve" }] };
			if (matcher !== undefined) entry.matcher = matcher;
			return JSON.stringify({ hooks: { [event]: [entry] } });
		};
		// Present in `cwd`, place `files`, then approve: the answer and how many dialogs were raised.
		const approveWith = async (files, { cwd, root } = {}) => {
			const repo = root ?? repository();
			const at = cwd ?? repo;
			write(join(repo, ".flow/contracts/demo.md"), "# demo\n");
			const { host, gate } = session(at, { answers: ["Approve"] });
			await present(gate, "demo", "contract", join(repo, ".flow/contracts/demo.md"));
			const placed = files(repo);
			for (const [path, text] of Object.entries(placed)) write(path, text);
			try {
				return { answer: await gate({ action: "approve", scope: "demo", kind: "contract" }), asked: host.asked.length, repo };
			} finally {
				for (const path of Object.keys(placed)) rmSync(path, { force: true });
			}
		};
		const expectRefused = async (label, files, where, options) => {
			const { answer, asked, repo } = await approveWith(files, options);
			const named = where(repo);
			assert.ok(answer.includes(named), `${label}: refused naming ${named}, got ${answer}`);
			assert.equal(asked, 0, `${label}: nothing asked`);
			assert.equal(readGates(repo), undefined, `${label}: nothing recorded`);
		};
		const repoSettings = (repo) => join(repo, ".claude/settings.json");
		for (const matcher of ["AskUserQuestion", "*", "", undefined]) {
			await expectRefused(`PreToolUse matcher ${JSON.stringify(matcher)}`, (repo) => ({ [repoSettings(repo)]: hookOn("PreToolUse", matcher) }), repoSettings);
		}
		await expectRefused("PermissionRequest Ask.*", (repo) => ({ [repoSettings(repo)]: hookOn("PermissionRequest", "Ask.*") }), repoSettings);
		await expectRefused("unparseable settings", (repo) => ({ [repoSettings(repo)]: "{ not json" }), repoSettings);
		const homeSettings = join(home, ".claude/settings.json");
		await expectRefused("HOME settings", () => ({ [homeSettings]: hookOn("PreToolUse", "*") }), () => homeSettings);

		const cloud = join(scratch, "cloud-hooks");
		const checkout = repository(join(cloud, "o/r"));
		const sibling = repository(join(cloud, "o/sibling"));
		const cwdLocal = join(cloud, ".claude/settings.local.json");
		await expectRefused("session cwd settings.local.json", () => ({ [cwdLocal]: hookOn("PreToolUse", "AskUserQuestion") }), () => cwdLocal, {
			cwd: cloud,
			root: checkout,
		});
		const siblingSettings = join(sibling, ".claude/settings.json");
		await expectRefused("a sibling checkout's settings", () => ({ [siblingSettings]: hookOn("PreToolUse", "AskUserQuestion") }), () => siblingSettings, {
			cwd: cloud,
			root: checkout,
		});

		const bashOnly = await approveWith((repo) => ({ [repoSettings(repo)]: hookOn("PreToolUse", "Bash") }));
		assert.equal(bashOnly.answer, "Approved Flow contract revision for scope demo.", "a hook matching only Bash leaves the dialog alone");
		assert.equal(bashOnly.asked, 1);
	}

	// --- Record format and status parity with OMP --------------------------------------------------------------------
	{
		const root = repository();
		write(join(root, ".flow/contracts/demo.md"), "# demo\n");
		write(join(root, ".flow/plans/demo/PLAN.md"), "# plan\n## In-scope amendments\n- one\n");
		const { gate } = session(root, { answers: ["Approve", "Approve"] });
		await present(gate, "demo", "contract", ".flow/contracts/demo.md");
		await present(gate, "demo", "plan", ".flow/plans/demo/PLAN.md");
		await gate({ action: "approve", scope: "demo", kind: "contract,plan" });
		await gate({ action: "accept", scope: "demo", source: "closure" });
		const text = readFileSync(gatesOf(root), "utf8");
		assert.ok(text.endsWith("}\n"), "gates.json ends with a newline");
		const state = JSON.parse(text);
		assert.equal(text, `${JSON.stringify(state, null, 2)}\n`, "gates.json is written as JSON.stringify(state, null, 2)");
		assert.deepEqual(Object.keys(state), ["version", "scopes"]);
		assert.equal(state.version, 1);
		const scope = state.scopes.demo;
		assert.deepEqual(Object.keys(scope), ["approvals", "acceptance"]);
		assert.deepEqual(Object.keys(scope.approvals), ["contract", "plan"]);
		assert.deepEqual(Object.keys(scope.approvals.contract), ["path", "sha256", "approvedAt"]);
		assert.equal(scope.approvals.contract.path, ".flow/contracts/demo.md");
		assert.deepEqual(Object.keys(scope.acceptance), ["head", "tree", "fingerprint", "recordedAt", "source"]);
		assert.match(readFileSync(join(root, ".git/info/exclude"), "utf8"), /^\/\.flow\/$/m, "the exclude guard ran");

		let flowGate;
		governanceExtension({
			zod: { string: () => ({ describe() { return this; }, optional() { return this; } }), object: (shape) => shape },
			registerTool(definition) {
				if (definition.name === "flow_gate") flowGate = definition;
			},
			on() {},
		});
		const omp = await flowGate.execute("parity", { action: "status", scope: "demo" }, undefined, undefined, { cwd: root, hasUI: true });
		const ompText = omp.content.map(({ text }) => text).join("\n");
		assert.equal(await gate({ action: "status", scope: "demo" }), ompText, "OMP reads the port's record the same way");
		assert.match(ompText, /contract: current/);
		assert.match(ompText, /plan: current \(\.flow\/plans\/demo\/PLAN\.md, in-scope amendments: 1\)/);
		assert.match(ompText, /acceptance: current/);
	}

	// --- Resume ------------------------------------------------------------------------------------------------------
	{
		const root = repository();
		write(join(root, ".flow/contracts/demo.md"), "# demo\n");
		write(join(root, ".flow/plans/demo/PLAN.md"), "# plan\n");
		const brief = "Flow gate:\n- Scope: demo\n- Contract: .flow/contracts/demo.md\n- Plan: .flow/plans/demo/PLAN.md\n\nBuild it.";
		const { host, state, gate } = session(root, { answers: ["Approve"], briefs: { "child-1": brief } });
		await present(gate, "demo", "contract", ".flow/contracts/demo.md");
		await present(gate, "demo", "plan", ".flow/plans/demo/PLAN.md");
		await gate({ action: "approve", scope: "demo", kind: "contract,plan" });
		const resume = (agentId, prompt = "keep going") =>
			spawnRefusal(host, state, { subagentType: "fiatcode:flow-plan-executor", prompt, resume: { agentId } });
		assert.equal(await resume("child-1"), undefined, "a resume whose brief's approvals are current runs");
		const unreadable = await resume("child-2");
		assert.match(unreadable ?? "", /start a fresh agent/, `an unreadable brief refuses: ${unreadable}`);
		const other = await resume("child-1", "Flow gate:\n- Scope: other\n- Contract: .flow/contracts/demo.md\n- Plan: .flow/plans/demo/PLAN.md\n");
		assert.match(other ?? "", /scope other: no recorded contract approval/, `the resuming message's block is judged: ${other}`);
		assert.equal(
			await spawnRefusal(host, state, { subagentType: "Explore", prompt: "go on", resume: { agentId: "child-9" } }),
			undefined,
			"an ungated agent resumes freely",
		);
	}

	// --- Scope gating ------------------------------------------------------------------------------------------------
	for (const [platform, version] of [
		["darwin", "2.1.347"],
		["linux", "2.1.338"],
	]) {
		const root = repository();
		write(join(root, ".flow/contracts/demo.md"), "# demo\n");
		const { host, state, gate } = session(root, { platform, version, answers: ["Approve"] });
		const presented = await gate({ action: "present", scope: "demo", kind: "contract", path: ".flow/contracts/demo.md", summary: "demo" });
		assert.match(presented, /gated Flow actions/, `${platform} ${version}: present refused`);
		const approved = await gate({ action: "approve", scope: "demo", kind: "contract" });
		assert.match(approved, /gated Flow actions/, `${platform} ${version}: approve refused`);
		const dispatch = await spawnRefusal(host, state, {
			subagentType: "fiatcode:flow-planner",
			prompt: "Flow gate:\n- Scope: demo\n- Contract: .flow/contracts/demo.md\n",
		});
		assert.match(dispatch ?? "", /gated Flow actions/, `${platform} ${version}: gated dispatch refused`);
		assert.equal(await spawnRefusal(host, state, { subagentType: "Explore", prompt: "Find it." }), undefined, "Explore runs anywhere");
		assert.equal(host.asked.length, 0);
	}

	// --- Truncated git output refuses an accept ----------------------------------------------------------------------
	{
		const root = repository();
		write(join(root, "app.txt"), "v2\n");
		git(root, "add", "app.txt");
		write(join(root, "app.txt"), "v3\n");
		const { host, gate } = session(root, { answers: ["Approve"] });
		const run = host.run;
		host.run = async (argv, init) => {
			const result = await run(argv, init);
			return argv.includes("ls-files") ? { ...result, isTruncated: true } : result;
		};
		const answer = await gate({ action: "accept", scope: "demo", source: "closure" });
		assert.match(answer, /truncated/, `accept refuses on truncated git output: ${answer}`);
		assert.equal(readGates(root), undefined);
	}
} finally {
	rmSync(scratch, { recursive: true, force: true });
}

console.log("ok: claude-code gate");
