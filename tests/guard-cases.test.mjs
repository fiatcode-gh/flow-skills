// Runs the shared guard case table (tests/fixtures/guard-cases.json) against every harness adapter: OMP's
// extensions and the Codex and Claude Code ports (claude-code/hooks/guard.ts and guard/*.ts over the Node host). Each adapter
// answers the same cases on its own fixture repository and fails here with the adapter and the case named; after
// every approve and accept all must have recorded the same digest or fingerprint.
// Dependency-free: Node native TypeScript stripping and Bun both load the extensions and the port's modules directly.
import { codexAdapter } from "./codex-fixture.mjs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import credentialsExtension from "../omp/extensions/flow-credentials-guard.ts";
import evidenceExtension from "../omp/extensions/flow-evidence-guard.ts";
import governanceExtension from "../omp/extensions/flow-governance-guard.ts";
import { register as registerPort } from "../claude-code/hooks/guard.ts";
import { spawnRefusal } from "../claude-code/hooks/guard/dispatch.ts";
import { createGateState, gateAction as portGateAction } from "../claude-code/hooks/guard/gate.ts";
import { createNodeHost, engineOf } from "./claude-code-host.mjs";

const table = JSON.parse(readFileSync(new URL("./fixtures/guard-cases.json", import.meta.url), "utf8"));
const SECRET_CWD = "/work/app";
const STATUS_KINDS = ["contract", "plan", "implementation", "acceptance"];

// --- OMP adapter -----------------------------------------------------------

const OMP_ROLES = {
	planner: "flow-planner",
	executor: "flow-plan-executor",
	implementer: "flow-implementer",
	mechanical: "sonic",
	verifier: "flow-evidence-verifier",
	reader: "scout",
};

const schema = {
	describe() {
		return this;
	},
	optional() {
		return this;
	},
};
const zod = {
	string: () => Object.create(schema),
	object: (shape) => shape,
};

// A fresh instance of the three extensions: their `tool_call` handlers and the `flow_gate` tool.
function loadOmp() {
	const handlers = [];
	let flowGate;
	const pi = {
		zod,
		registerTool(definition) {
			if (definition.name === "flow_gate") flowGate = definition;
		},
		on(event, handler) {
			if (event === "tool_call") handlers.push(handler);
		},
	};
	for (const extension of [credentialsExtension, evidenceExtension, governanceExtension]) extension(pi);
	assert.equal(handlers.length, 3, "omp: each guard must register a tool_call handler");
	assert.equal(flowGate?.name, "flow_gate", "omp: the governance guard must register flow_gate");
	return { handlers, flowGate };
}

// Refused when any handler blocks; the reasons of every blocking handler are joined.
async function ompCall(handlers, toolName, input, cwd) {
	const reasons = [];
	for (const handler of handlers) {
		const result = await handler({ toolName, input }, { cwd, hasUI: true });
		if (result?.block) reasons.push(result.reason);
	}
	return reasons.length > 0 ? { refused: true, reason: reasons.join("\n") } : { refused: false };
}

const secretGuards = loadOmp().handlers;

const ompAdapter = {
	name: "omp",
	read: (cwd, path) => ompCall(secretGuards, "read", { path }, cwd),
	grep: (cwd, dir, glob) => ompCall(secretGuards, "grep", { pattern: "TOKEN", path: glob === null ? dir : `${dir}/${glob}` }, cwd),
	shell: (cwd, command) => ompCall(secretGuards, "bash", { command }, cwd),
	open(root) {
		const { handlers, flowGate } = loadOmp();
		let cwd = root;
		const gate = (input) => flowGate.execute("guard-cases", input, undefined, undefined, { cwd, hasUI: true });
		return {
			setRoot(next) {
				cwd = next;
			},
			async approve(scope, items) {
				for (const { kind, path } of items) await gate({ action: "present", scope, kind, path, summary: `${kind} for ${scope}` });
				await gate({ action: "approve", scope, kind: items.map(({ kind }) => kind).join(",") });
			},
			async accept(scopes) {
				await gate({ action: "accept", scope: scopes.join(","), source: "guard-cases closure" });
			},
			dispatch: (role, brief) => ompCall(handlers, "task", { agent: OMP_ROLES[role], task: brief }, cwd),
			async status(scope) {
				const result = await gate({ action: "status", scope });
				return parseStatus(result.content.map(({ text }) => text).join("\n"));
			},
			recorded(scope, kind) {
				const path = join(cwd, ".flow/runtime/gates.json");
				if (!existsSync(path)) return undefined;
				const entry = JSON.parse(readFileSync(path, "utf8")).scopes?.[scope];
				return kind === "accept" ? entry?.acceptance?.fingerprint : entry?.approvals?.[kind]?.sha256;
			},
		};
	},
};

// --- Claude Code adapter ---------------------------------------------------------------------------------------

const PORT_ROLES = {
	planner: "fiatcode:flow-planner",
	executor: "fiatcode:flow-plan-executor",
	implementer: "fiatcode:flow-implementer",
	mechanical: "fiatcode:flow-mechanical",
	verifier: "fiatcode:flow-evidence-verifier",
	reader: "Explore",
};

// The port's registered tool.call hook: the decision a session's Read, Grep or Bash call gets.
function portToolCall() {
	const hooks = [];
	registerPort((event, ...rest) => {
		if (event === "tool.call" && rest.length === 1) hooks.push(rest[0]);
		return { catch() {} };
	});
	assert.equal(hooks.length, 1, "claude-code: the guard must register one unmatched tool.call hook");
	return hooks[0];
}

const portHook = portToolCall();
const secretHost = createNodeHost({ cwd: SECRET_CWD, env: { HOME: "/home/u" } });

async function portCall(event) {
	const next = async () => {
		next.called = true;
		return { result: "ran" };
	};
	next.called = false;
	const answer = await portHook(engineOf(secretHost), event, next);
	return answer?.deny !== undefined ? { refused: true, reason: answer.deny } : { refused: false };
}

// A gate answer is always text; one that does not start the way success does is the gate's refusal.
async function expectGate(gate, input, success) {
	const answer = await gate(input);
	assert.equal(typeof answer, "string", `claude-code: flow_gate answers text, got ${JSON.stringify(answer)}`);
	if (!answer.startsWith(success)) throw new Error(answer);
	return answer;
}

const portAdapter = {
	name: "claude-code",
	read: (_cwd, path) => portCall({ tool: "Read", file_path: path }),
	grep: (_cwd, dir, glob) => portCall(glob === null ? { tool: "Grep", pattern: "TOKEN", path: dir } : { tool: "Grep", pattern: "TOKEN", path: dir, glob }),
	shell: (_cwd, command) => portCall({ tool: "Bash", command }),
	open(root) {
		let cwd = root;
		let asks = 0;
		const state = createGateState();
		const host = createNodeHost({
			members: {
				sessionCwd: async () => cwd,
				ask: async () => {
					asks += 1;
					return "Approve";
				},
			},
		});
		const gate = async (input) => portGateAction(host, state, input, { cwd, agentId: undefined });
		const asked = async (action) => {
			const before = asks;
			await action();
			assert.equal(asks - before, 1, "claude-code: one approve or accept asks exactly once");
		};
		return {
			setRoot(next) {
				cwd = next;
			},
			async approve(scope, items) {
				for (const { kind, path } of items) {
					await expectGate(gate, { action: "present", scope, kind, path, summary: `${kind} for ${scope}` }, "Presented");
				}
				await asked(() => expectGate(gate, { action: "approve", scope, kind: items.map(({ kind }) => kind).join(",") }, "Approved"));
			},
			async accept(scopes) {
				await asked(() => expectGate(gate, { action: "accept", scope: scopes.join(","), source: "guard-cases closure" }, "Recorded Flow acceptance"));
			},
			async dispatch(role, brief) {
				const reason = await spawnRefusal(host, state, { subagentType: PORT_ROLES[role], prompt: brief });
				return reason === undefined ? { refused: false } : { refused: true, reason };
			},
			async status(scope) {
				return parseStatus(await gate({ action: "status", scope }));
			},
			recorded(scope, kind) {
				const path = join(cwd, ".flow/runtime/gates.json");
				if (!existsSync(path)) return undefined;
				const entry = JSON.parse(readFileSync(path, "utf8")).scopes?.[scope];
				return kind === "accept" ? entry?.acceptance?.fingerprint : entry?.approvals?.[kind]?.sha256;
			},
		};
	},
};

const adapters = [ompAdapter, portAdapter, codexAdapter];

// --- Runner ------------------------------------------------------------------

// The four words of a `Flow gate status` text, from its `<kind>: <word>` lines.
function parseStatus(text) {
	assert.match(text, /^Flow gate status/, `status text must start with "Flow gate status", got ${JSON.stringify(text)}`);
	const words = {};
	for (const line of text.split(/\r?\n/)) {
		const match = line.match(/^(contract|plan|implementation|acceptance): (\w+)/);
		if (match) words[match[1]] = match[2];
	}
	return words;
}

// Every adapter answers every section, so no port can skip one.
const ADAPTER_METHODS = ["read", "grep", "shell", "open"];
const GATE_METHODS = ["setRoot", "approve", "accept", "dispatch", "status", "recorded"];

function assertImplements(label, object, methods) {
	for (const method of methods) assert.equal(typeof object[method], "function", `${label} must implement ${method}`);
}

for (const adapter of adapters) assertImplements(`${adapter.name} adapter`, adapter, ADAPTER_METHODS);

function expectRefusal(result, refuse, name, label) {
	assert.equal(result.refused, refuse, `${label}: expected ${refuse ? "refuse" : "allow"}, got ${JSON.stringify(result)}`);
	if (refuse && name !== undefined) {
		assert.ok(result.reason?.includes(`(${name})`), `${label}: the refusal must name (${name}), got ${JSON.stringify(result.reason)}`);
	}
}

const counts = { secretRead: 0, secretGrep: 0, secretShell: 0, scenarios: 0, agreed: 0 };

for (const adapter of adapters) {
	for (const { path, refuse, name } of table.secretRead) {
		const result = await adapter.read(SECRET_CWD, path);
		expectRefusal(result, refuse, name, `${adapter.name} secretRead ${JSON.stringify(path)}`);
		counts.secretRead += 1;
	}
}

for (const adapter of adapters) {
	for (const { dir, glob, refuse, name } of table.secretGrep) {
		const result = await adapter.grep(SECRET_CWD, dir, glob);
		expectRefusal(result, refuse, name, `${adapter.name} secretGrep ${JSON.stringify([dir, glob])}`);
		counts.secretGrep += 1;
	}
}

for (const adapter of adapters) {
	for (const { command, refuse, name } of table.secretShell) {
		const result = await adapter.shell(SECRET_CWD, command);
		expectRefusal(result, refuse, name, `${adapter.name} secretShell ${JSON.stringify(command)}`);
		counts.secretShell += 1;
	}
}

const gitIn = (cwd, args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

function fixtureRepository(unborn) {
	const root = mkdtempSync(join(tmpdir(), "flow-guard-cases-"));
	gitIn(root, ["init", "-q"]);
	gitIn(root, ["config", "user.email", "flow-test@example.invalid"]);
	gitIn(root, ["config", "user.name", "Flow Test"]);
	if (!unborn) {
		writeFileSync(join(root, "app.txt"), "v1\n");
		gitIn(root, ["add", "app.txt"]);
		gitIn(root, ["commit", "-qm", "base"]);
	}
	return root;
}

// After an approve or accept, every adapter must have stored the same digest or fingerprint. `recorded` is awaited
// because a port's record reader may be asynchronous.
async function assertRecordedAgree(sessions, scope, kind, label) {
	const values = [];
	for (const { adapter, gate } of sessions) values.push([adapter.name, await gate.recorded(scope, kind)]);
	for (const [name, value] of values) assert.ok(value !== undefined, `${label}: ${name} recorded no ${kind} for scope ${scope}`);
	const [, first] = values[0];
	for (const [name, value] of values) {
		assert.equal(value, first, `${label}: ${name} recorded ${kind} ${scope} as ${value}, ${values[0][0]} as ${first}`);
	}
	if (sessions.length > 1) counts.agreed += 1;
}

// Every adapter gets its own copy of the scenario's repository, so one adapter's record cannot answer for another's
// and hide a real disagreement between them.
for (const scenario of table.scenarios) {
	const roots = adapters.map(() => fixtureRepository(scenario.unborn));
	try {
		const sessions = adapters.map((adapter, index) => ({ adapter, root: roots[index], gate: adapter.open(roots[index]) }));
		for (const { adapter, gate } of sessions) assertImplements(`${adapter.name} gate`, gate, GATE_METHODS);
		for (const [index, step] of scenario.steps.entries()) {
			const where = `${scenario.name} step ${index + 1}`;
			if (step.write) {
				for (const { root } of sessions) {
					for (const [path, content] of Object.entries(step.write)) {
						mkdirSync(dirname(join(root, path)), { recursive: true });
						writeFileSync(join(root, path), content);
					}
				}
			} else if (step.git) {
				for (const { root } of sessions) gitIn(root, step.git);
			} else if (step.move) {
				for (const [position, session] of sessions.entries()) {
					const moved = `${session.root}-moved`;
					renameSync(session.root, moved);
					roots[position] = moved;
					session.root = moved;
					session.gate.setRoot(moved);
				}
			} else if (step.approve) {
				for (const { adapter, gate } of sessions) {
					await gate.approve(step.scope, step.approve).catch((error) => assert.fail(`${adapter.name} ${where}: approve failed: ${error.message}`));
				}
				for (const { kind } of step.approve) await assertRecordedAgree(sessions, step.scope, kind, where);
			} else if (step.accept) {
				for (const { adapter, gate } of sessions) {
					await gate.accept(step.accept).catch((error) => assert.fail(`${adapter.name} ${where}: accept failed: ${error.message}`));
				}
				for (const scope of step.accept) await assertRecordedAgree(sessions, scope, "accept", where);
			} else if (step.dispatch) {
				const { role, brief } = step.dispatch;
				for (const { adapter, gate } of sessions) {
					const label = `${adapter.name} ${where}: ${role} dispatch`;
					const result = await gate.dispatch(role, brief);
					expectRefusal(result, step.expect === "deny", undefined, label);
					if (step.expect === "deny" && step.reason !== undefined) {
						assert.match(result.reason, new RegExp(step.reason, "i"), `${label}: refusal reason`);
					}
				}
			} else if (step.status) {
				for (const { adapter, gate } of sessions) {
					const words = await gate.status(step.status);
					for (const kind of STATUS_KINDS.filter((item) => item in step.expect)) {
						assert.equal(words[kind], step.expect[kind], `${adapter.name} ${where}: status ${kind} for scope ${step.status}`);
					}
				}
			} else {
				assert.fail(`${where}: unknown step ${JSON.stringify(step)}`);
			}
		}
		counts.scenarios += 1;
	} finally {
		for (const root of roots) rmSync(root, { recursive: true, force: true });
	}
}

assert.ok(
	counts.secretRead > 0 && counts.secretGrep > 0 && counts.secretShell > 0 && counts.scenarios > 0,
	"every section must run",
);
console.log(
	`guard cases: ${counts.secretRead} read, ${counts.secretGrep} grep, ${counts.secretShell} shell, ${counts.scenarios} scenarios` +
		(adapters.length > 1 ? `, ${counts.agreed} recorded agreements` : ""),
);
console.log(`ok: guard cases (${adapters.map(({ name }) => name).join(", ")})`);
