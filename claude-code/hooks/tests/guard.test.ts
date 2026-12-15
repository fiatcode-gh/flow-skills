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
