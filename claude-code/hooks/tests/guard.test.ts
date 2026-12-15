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
