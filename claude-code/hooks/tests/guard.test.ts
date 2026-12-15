import { describe, expect, mock, test } from "claude-code/testing";

const ENOENT = "ENOENT: no such file or directory";

describe("credentials", () => {
	test("denies a Read of .env", async ($, on) => {
		on("tool.call", () => ({ result: "ran" }));
		on("session.cwd", () => ({ value: "/work/app" }));
		on("fs.stat", () => ({ deny: ENOENT }));
		on("fs.exists", () => ({ value: false }));
		mock.env(on, { HOME: "/home/u" });
		const answer = await $.tool.call({ tool: "Read", file_path: ".env" });
		expect(answer.deny).toContain("would print a credentials file (.env)");
	});

	test("lets a Read of README.md through", async ($, on) => {
		on("tool.call", () => ({ result: "ran" }));
		on("session.cwd", () => ({ value: "/work/app" }));
		on("fs.stat", () => ({ deny: ENOENT }));
		on("fs.exists", () => ({ value: false }));
		mock.env(on, { HOME: "/home/u" });
		const answer = await $.tool.call({ tool: "Read", file_path: "README.md" });
		expect(answer.result).toBe("ran");
	});

	test("denies a Read of a link whose target is .env", async ($, on) => {
		on("tool.call", () => ({ result: "ran" }));
		on("session.cwd", () => ({ value: "/work/app" }));
		on("fs.stat", ($, e) =>
			e.path === "/work/app/link"
				? { value: { kind: "file", size: 1, mtimeMs: 0, isLink: true, realPath: "/work/app/.env" } }
				: { deny: ENOENT },
		);
		on("fs.exists", () => ({ value: false }));
		mock.env(on, { HOME: "/home/u" });
		const answer = await $.tool.call({ tool: "Read", file_path: "link" });
		expect(answer.deny).toContain("(.env)");
	});

	test("denies a Grep whose glob is .env*", async ($, on) => {
		on("tool.call", () => ({ result: "ran" }));
		on("session.cwd", () => ({ value: "/work/app" }));
		on("fs.stat", () => ({ deny: ENOENT }));
		on("fs.exists", () => ({ value: false }));
		mock.env(on, { HOME: "/home/u" });
		const answer = await $.tool.call({ tool: "Grep", pattern: "TOKEN", glob: ".env*" });
		expect(answer.deny).toContain("refused this Grep call");
	});

	test("denies a Bash command that prints .env", async ($, on) => {
		on("tool.call", () => ({ result: "ran" }));
		on("session.cwd", () => ({ value: "/work/app" }));
		on("fs.stat", () => ({ deny: ENOENT }));
		on("fs.exists", () => ({ value: false }));
		mock.env(on, { HOME: "/home/u" });
		const answer = await $.tool.call({ tool: "Bash", command: "cat .env" });
		expect(answer.deny).toContain("(.env)");
	});
});

// `git` outside a repository: exit 128, as `git rev-parse` answers there.
const OUTSIDE_GIT = {
	value: { exitCode: 128, stdout: "", stderr: "fatal: not a git repository", isStdoutTruncated: false, isStderrTruncated: false },
};

describe("flow runtime", () => {
	test("denies a Write of .flow/runtime/gates.json", async ($, on) => {
		on("tool.call", () => ({ result: "ran" }));
		on("session.cwd", () => ({ value: "/work/app" }));
		on("fs.stat", () => ({ deny: ENOENT }));
		on("fs.exists", () => ({ value: false }));
		on("process.run", () => OUTSIDE_GIT);
		mock.env(on, { HOME: "/home/u" });
		const answer = await $.tool.call({ tool: "Write", file_path: ".flow/runtime/gates.json", content: "{}" });
		expect(answer.deny).toContain("Only flow_gate writes .flow/runtime/");
	});

	test("denies a Bash command writing into .flow/runtime", async ($, on) => {
		on("tool.call", () => ({ result: "ran" }));
		on("session.cwd", () => ({ value: "/work/app" }));
		on("fs.stat", () => ({ deny: ENOENT }));
		on("fs.exists", () => ({ value: false }));
		mock.env(on, { HOME: "/home/u" });
		const answer = await $.tool.call({ tool: "Bash", command: "echo > .flow/runtime/x" });
		expect(answer.deny).toContain("Only flow_gate writes .flow/runtime/");
	});

	test("denies an MCP tool naming a .flow/runtime path", async ($, on) => {
		on("tool.call", () => ({ result: "ran" }));
		on("session.cwd", () => ({ value: "/work/app" }));
		on("fs.stat", () => ({ deny: ENOENT }));
		on("fs.exists", () => ({ value: false }));
		mock.env(on, { HOME: "/home/u" });
		const answer = await $.tool.call({ tool: "mcp__x__write_file", path: ".flow/runtime/gates.json" });
		expect(answer.deny).toContain("Only flow_gate writes .flow/runtime/");
	});
});

describe("remote repository tools", () => {
	test("add_repo with push access runs without a dialog", async ($, on) => {
		const seen: unknown[] = [];
		on("tool.call", ($, e) => {
			seen.push(e.tool);
			return { result: "ran" };
		});
		on("session.cwd", () => ({ value: "/work/app" }));
		on("fs.stat", () => ({ deny: ENOENT }));
		on("fs.exists", () => ({ value: false }));
		mock.env(on, { HOME: "/home/u" });
		const answer = await $.tool.call({ tool: "mcp__claude-code-remote__add_repo", owner: "o", repo: "r", access: "push" });
		expect(answer.result).toBe("ran");
		expect(seen).toEqual(["mcp__claude-code-remote__add_repo"]);
	});
});

describe("fail closed", () => {
	test("a stat that fails denies through .catch", async ($, on) => {
		on("tool.call", () => ({ result: "ran" }));
		on("session.cwd", () => ({ value: "/work/app" }));
		on("fs.stat", () => ({ deny: "stat is broken" }));
		on("fs.exists", () => ({ value: true }));
		mock.env(on, { HOME: "/home/u" });
		const answer = await $.tool.call({ tool: "Read", file_path: "README.md" });
		expect(answer.deny).toContain("Flow guard failed closed");
	});
});

const GATE_TOOL = "mcp__fiatcode__flow_gate";
const CONTRACT = "/repo/.flow/contracts/demo.md";

// A repository at /repo holding one contract, answered from memory: `fs`, `process.run` (the two git questions the
// gate asks) and the session's facts. Returns the files, so a test reads what the guard wrote.
function repoWorld(on: Parameters<Parameters<typeof test>[1]>[1]): Map<string, string> {
	const files = new Map<string, string>([[CONTRACT, "# demo\n"]]);
	const dirs = new Set(["/", "/repo", "/repo/.git", "/repo/.flow", "/repo/.flow/contracts", "/home", "/home/u"]);
	const addParents = (path: string) => {
		for (let at = path.lastIndexOf("/"); at > 0; at = path.lastIndexOf("/", at - 1)) dirs.add(path.slice(0, at));
	};
	on("session.cwd", () => ({ value: "/repo" }));
	on("session.info", () => ({ value: { transcriptPath: "", platform: "linux" } }));
	on("session.version", () => ({ value: { version: "2.1.347", base: "2.1.347" } }));
	mock.env(on, { HOME: "/home/u" });
	on("fs.stat", ($, e) => {
		if (dirs.has(e.path)) return { value: { kind: "dir", size: 0, mtimeMs: 0, isLink: false, realPath: e.path } };
		if (files.has(e.path)) return { value: { kind: "file", size: 1, mtimeMs: 0, isLink: false, realPath: e.path } };
		return { deny: ENOENT };
	});
	on("fs.exists", ($, e) => ({ value: dirs.has(e.path) || files.has(e.path) }));
	on("fs.read", ($, e) => {
		const text = files.get(e.path);
		if (text === undefined) return { deny: ENOENT };
		return { value: e.as === "bytes" ? { base64: btoa(text) } : text };
	});
	on("fs.write", ($, e) => {
		files.set(e.path, e.text);
		addParents(e.path);
		return { value: undefined };
	});
	on("fs.rename", ($, e) => {
		const text = files.get(e.from);
		if (text === undefined) return { deny: ENOENT };
		files.delete(e.from);
		files.set(e.to, text);
		addParents(e.to);
		return { value: undefined };
	});
	on("process.run", ($, e) => {
		const answer = (stdout: string, exitCode = 0) => ({
			value: { exitCode, stdout, stderr: "", isStdoutTruncated: false, isStderrTruncated: false },
		});
		const argv = e.argv.join(" ");
		if (argv === "git rev-parse --show-toplevel") return answer("/repo\n");
		if (argv === "git rev-parse --path-format=absolute --git-common-dir") return answer("/repo/.git\n");
		return answer("", 128);
	});
	return files;
}

// A stand-in for the person at the dialog: answers each AskUserQuestion with `reply` (or denies it) and counts.
function dialog(on: Parameters<Parameters<typeof test>[1]>[1], reply: string | { deny: string }): unknown[] {
	const questions: unknown[] = [];
	on("tool.call", ($, e) => {
		if (e.tool !== "AskUserQuestion") return { result: "ran" };
		const asked = (e.questions as Array<{ question: string }>)[0].question;
		questions.push(asked);
		return typeof reply === "string" ? { result: { answers: { [asked]: reply } } } : reply;
	});
	return questions;
}

describe("flow_gate", () => {
	test("present then approve, answered Approve, records the approval as text", async ($, on) => {
		const files = repoWorld(on);
		const questions = dialog(on, "Approve");
		const presented = await $.tool.call({ tool: GATE_TOOL, action: "present", scope: "demo", kind: "contract", path: CONTRACT, summary: "demo" });
		expect(typeof presented.result).toBe("string");
		expect(presented.result).toStartWith("Presented contract for scope demo");
		const approved = await $.tool.call({ tool: GATE_TOOL, action: "approve", scope: "demo", kind: "contract" });
		expect(typeof approved.result).toBe("string");
		expect(approved.result).toBe("Approved Flow contract revision for scope demo.");
		expect(questions).toHaveLength(1);
		expect(JSON.parse(files.get("/repo/.flow/runtime/gates.json") ?? "{}").scopes.demo.approvals.contract.path).toBe(
			".flow/contracts/demo.md",
		);
	});

	test("an approve answered Refuse records nothing and answers text", async ($, on) => {
		const files = repoWorld(on);
		const questions = dialog(on, "Refuse");
		await $.tool.call({ tool: GATE_TOOL, action: "present", scope: "demo", kind: "contract", path: CONTRACT, summary: "demo" });
		const approved = await $.tool.call({ tool: GATE_TOOL, action: "approve", scope: "demo", kind: "contract" });
		expect(approved.result).toBe("Flow approval refused; nothing recorded.");
		expect(questions).toHaveLength(1);
		expect(files.has("/repo/.flow/runtime/gates.json")).toBe(false);
	});

	test("a dialog that is refused records nothing and answers text", async ($, on) => {
		const files = repoWorld(on);
		const questions = dialog(on, { deny: "dismissed" });
		await $.tool.call({ tool: GATE_TOOL, action: "present", scope: "demo", kind: "contract", path: CONTRACT, summary: "demo" });
		const approved = await $.tool.call({ tool: GATE_TOOL, action: "approve", scope: "demo", kind: "contract" });
		expect(typeof approved.result).toBe("string");
		expect(approved.result).toBe("Flow approval refused; nothing recorded.");
		expect(questions).toHaveLength(1);
		expect(files.has("/repo/.flow/runtime/gates.json")).toBe(false);
	});
});

describe("dispatch", () => {
	test("a planner without a recorded contract approval is denied", async ($, on) => {
		repoWorld(on);
		on("agent.spawn", () => ({ model: "m", agentId: "a1" }));
		const answer = await $.agent.spawn({
			tool_use_id: "t1",
			prompt: "Flow gate:\n- Scope: demo\n- Contract: .flow/contracts/demo.md\n\nPlan it.",
			description: "plan",
			subagentType: "fiatcode:flow-planner",
			provider: { plugin: "fiatcode", tier: "user" },
			parentModel: "m",
			background: false,
			fork: false,
		});
		expect(answer.deny).toContain("no recorded contract approval");
	});
});

// A session at /work/app outside any repository and with no checkouts below it, on Linux at the pinned version; with
// `broken`, every child process fails to start.
function plainWorld(on: Parameters<Parameters<typeof test>[1]>[1], env: Record<string, string> = { HOME: "/home/u" }, broken = false): void {
	on("session.cwd", () => ({ value: "/work/app" }));
	on("session.info", () => ({ value: { transcriptPath: "", platform: "linux" } }));
	on("session.version", () => ({ value: { version: "2.1.347", base: "2.1.347" } }));
	mock.env(on, env);
	on("fs.stat", ($, e) =>
		e.path === "/work/app" ? { value: { kind: "dir", size: 0, mtimeMs: 0, isLink: false, realPath: "/work/app" } } : { deny: ENOENT },
	);
	on("fs.exists", ($, e) => ({ value: e.path === "/work/app" }));
	on("process.run", ($, e) => {
		if (broken) return { deny: "process.run is broken" };
		if (e.argv[0] === "find") {
			return { value: { exitCode: 0, stdout: "", stderr: "", isStdoutTruncated: false, isStderrTruncated: false } };
		}
		return OUTSIDE_GIT;
	});
}

describe("publication", () => {
	test("a push answered Approve runs", async ($, on) => {
		plainWorld(on);
		const questions = dialog(on, "Approve");
		const answer = await $.tool.call({ tool: "Bash", command: "git push origin other" });
		expect(answer.result).toBe("ran");
		expect(questions).toHaveLength(1);
		expect(questions[0]).toContain("Flow publication: run this command once?");
	});

	test("a push answered Refuse is denied", async ($, on) => {
		plainWorld(on);
		const questions = dialog(on, "Refuse");
		const answer = await $.tool.call({ tool: "Bash", command: "git push origin other" });
		expect(answer.deny).toBe("Flow publication refused by the user; the command did not run.");
		expect(questions).toHaveLength(1);
	});

	test("a dismissed dialog denies the push", async ($, on) => {
		plainWorld(on);
		const questions = dialog(on, { deny: "dismissed" });
		const answer = await $.tool.call({ tool: "Bash", command: "git push origin other" });
		expect(answer.deny).toBe("Flow publication refused by the user; the command did not run.");
		expect(questions).toHaveLength(1);
	});

	test("two pushes in one command raise one dialog", async ($, on) => {
		plainWorld(on);
		const questions = dialog(on, "Approve");
		const answer = await $.tool.call({ tool: "Bash", command: "git push a b; git push c d" });
		expect(answer.result).toBe("ran");
		expect(questions).toHaveLength(1);
		expect(questions[0]).toContain("Publishes: git push a b\nPublishes: git push c d");
	});

	test("a check that throws denies through .catch", async ($, on) => {
		// In the cloud a push the guard cannot place is judged against the session checkouts, whose listing fails here.
		plainWorld(on, { HOME: "/home/u", CLAUDE_CODE_REMOTE: "true" }, true);
		const questions = dialog(on, "Approve");
		const answer = await $.tool.call({ tool: "Bash", command: "git push origin other" });
		expect(answer.deny).toContain("Flow guard failed closed");
		expect(questions).toHaveLength(0);
	});
});

describe("pass-through", () => {
	test("AskUserQuestion reaches the dialog untouched", async ($, on) => {
		const seen: unknown[] = [];
		on("tool.call", ($, e) => {
			seen.push(e.tool);
			return { result: { answers: { "Approve?": "Approve" } } };
		});
		const answer = await $.tool.call({
			tool: "AskUserQuestion",
			questions: [{ question: "Approve?", header: "Flow", multiSelect: false, options: [{ label: "Approve", description: "" }, { label: "Refuse", description: "" }] }],
		});
		expect(answer.result).toEqual({ answers: { "Approve?": "Approve" } });
		expect(seen).toEqual(["AskUserQuestion"]);
	});
});
