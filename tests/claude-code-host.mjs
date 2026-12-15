// A Node implementation of the Claude Code guard's `Host` (claude-code/hooks/guard/host.ts), at least as strict as the
// engine: 4 MiB per output stream with a truncation flag, a 30 s default timeout that rejects, byte reads, `stat`
// with the resolved path, and `ask` answered from a per-test script. As the engine does, a child's `env` is set over
// this process's environment, and writes, renames and copies create the missing directories. `engineOf` turns a
// `Host` back into the engine object a registered hook receives, so a test can drive `register` and `hostOf` without a
// session.
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFile, lstat, mkdir, readFile, realpath, rename, stat, utimes, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

const MAX_BUFFER = 4 * 1024 * 1024;
const DEFAULT_TIMEOUT_MS = 30_000;

function run(argv, init = {}) {
	return new Promise((resolvePromise, reject) => {
		const [file, ...args] = argv;
		execFile(
			file,
			args,
			{
				cwd: init.cwd,
				// Spelled out even without `init.env`: Bun's children otherwise get the environment the process started
				// with, missing what a test set in `process.env`.
				env: { ...process.env, ...init.env },
				timeout: init.timeoutMs ?? DEFAULT_TIMEOUT_MS,
				maxBuffer: MAX_BUFFER,
				encoding: "utf8",
				shell: false,
			},
			(error, stdout, stderr) => {
				if (error?.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") {
					resolvePromise({ exitCode: 1, stdout, stderr, isTruncated: true });
				} else if (error && (error.killed || typeof error.code !== "number")) {
					reject(error);
				} else {
					resolvePromise({ exitCode: error ? error.code : 0, stdout, stderr, isTruncated: false });
				}
			},
		);
	});
}

async function statOf(path) {
	let link;
	try {
		link = await lstat(path);
	} catch (error) {
		if (error.code === "ENOENT" || error.code === "ENOTDIR") return undefined;
		throw error;
	}
	let target = link;
	let realPath;
	try {
		target = await stat(path);
		realPath = await realpath(path);
	} catch (error) {
		if (error.code !== "ENOENT" && error.code !== "ENOTDIR") throw error;
	}
	const kind = target.isFile() ? "file" : target.isDirectory() ? "dir" : "other";
	return realPath === undefined ? { kind, isLink: link.isSymbolicLink() } : { kind, isLink: link.isSymbolicLink(), realPath };
}

// options: cwd, platform, version, env ({ HOME, CLAUDE_CODE_REMOTE }), answers (the `ask` script, consumed in order;
// an exhausted script answers undefined, as a dismissed dialog does), briefs ({ agentId: brief }), and any member to
// replace. `asked` records every question.
export function createNodeHost(options = {}) {
	const answers = [...(options.answers ?? [])];
	const env = { HOME: "/home/u", ...(options.env ?? {}) };
	const host = {
		pluginName: "fiatcode",
		asked: [],
		logs: [],
		registered: [],
		sessionCwd: async () => options.cwd ?? "/work/app",
		platform: async () => options.platform ?? "linux",
		version: async () => ("version" in options ? options.version : "2.1.347"),
		env: async (name) => env[name],
		readText: async (path) => await readFile(path, "utf8"),
		readBytes: async (path) => new Uint8Array(await readFile(path)),
		writeText: async (path, text) => {
			await mkdir(dirname(path), { recursive: true });
			await writeFile(path, text);
		},
		rename: async (from, to) => {
			await mkdir(dirname(to), { recursive: true });
			await rename(from, to);
		},
		copy: async (from, to) => {
			await mkdir(dirname(to), { recursive: true });
			await copyFile(from, to);
			const source = await stat(from);
			await utimes(to, source.atime, source.mtime);
		},
		exists: async (path) => (await statOf(path)) !== undefined,
		stat: statOf,
		run,
		ask: async (question, choices) => {
			host.asked.push({ question, options: choices });
			return answers.shift();
		},
		childBrief: async (agentId) => options.briefs?.[agentId],
		registerTool: async (spec) => {
			host.registered.push(spec);
		},
		log: async (text) => {
			host.logs.push(text);
		},
		sha256: async (bytes) => createHash("sha256").update(bytes).digest("hex"),
	};
	return Object.assign(host, options.members ?? {});
}

const enoent = (path) => Object.assign(new Error(`ENOENT: no such file or directory, stat '${path}'`), { code: "ENOENT" });

// The engine object over `host`: the members `hostOf` reads, answered as the engine answers them.
export function engineOf(host) {
	return {
		plugin: { name: host.pluginName },
		session: {
			cwd: () => host.sessionCwd(),
			info: async () => ({ transcriptPath: "", platform: await host.platform() }),
			version: async () => {
				const version = await host.version();
				if (version === undefined) throw new TypeError("$.session.version is not a function");
				return { version, base: version };
			},
			messages: async ({ agentId }) => {
				const brief = await host.childBrief(agentId);
				return brief === undefined ? [] : [{ role: "user", text: brief, toolUses: [] }];
			},
		},
		env: { get: (name) => host.env(name) },
		fs: {
			read: async (path, options) =>
				options?.as === "bytes" ? { base64: Buffer.from(await host.readBytes(path)).toString("base64") } : await host.readText(path),
			write: (path, text) => host.writeText(path, text),
			rename: (from, to) => host.rename(from, to),
			copy: (from, to) => host.copy(from, to),
			exists: (path) => host.exists(path),
			stat: async (path) => {
				const answer = await host.stat(path);
				if (answer === undefined) throw enoent(path);
				return { size: 0, mtimeMs: 0, ...answer };
			},
		},
		process: {
			run: async (argv, init) => {
				const result = await host.run(argv, init);
				return { ...result, isStdoutTruncated: result.isTruncated, isStderrTruncated: false };
			},
		},
		ui: {
			ask: async (question, options) => {
				const answer = await host.ask(question, options);
				if (answer === undefined) throw new Error("the user dismissed the question");
				return answer;
			},
			log: (text) => {
				host.log(text);
			},
		},
		tool: {
			register: async (spec) => {
				await host.registerTool(spec);
				return { tool: `mcp__${host.pluginName}__${spec.name}` };
			},
		},
	};
}
