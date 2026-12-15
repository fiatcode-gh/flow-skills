/**
 * flow-skills — Claude Code flow-guard: the host boundary.
 *
 * The mods loader reads a hooks module's source before it loads it and accepts `$` only as `$.noun.method(...)` at
 * the call site, passed to nothing but a function declared at the top of one of the module's files. So `$` is read in
 * this file and nowhere else: `hostOf` hands every other module a plain `Host`, which is ordinary TypeScript and loads
 * in the Node and Bun tests unchanged (tests/claude-code-host.mjs implements it over Node).
 */

export type RunResult = { exitCode: number; stdout: string; stderr: string; isTruncated: boolean };
export type Stat = { kind: "file" | "dir" | "other"; isLink: boolean; realPath?: string };
export type Host = {
	pluginName: string;
	sessionCwd(): Promise<string>;
	// `$.session.info().platform`; "unknown" when the engine reports none.
	platform(): Promise<string>;
	// `$.session.version().base` (its `version` when the build has no base); undefined when unreadable.
	version(): Promise<string | undefined>;
	env(name: "HOME" | "CLAUDE_CODE_REMOTE"): Promise<string | undefined>;
	readText(path: string): Promise<string>;
	readBytes(path: string): Promise<Uint8Array>;
	writeText(path: string, text: string): Promise<void>;
	rename(from: string, to: string): Promise<void>;
	// Keeps the modification time, as the engine's copy does.
	copy(from: string, to: string): Promise<void>;
	exists(path: string): Promise<boolean>;
	// Undefined when nothing is at `path`; `realPath` filled whenever the path leads somewhere.
	stat(path: string): Promise<Stat | undefined>;
	run(argv: string[], init?: { cwd?: string; env?: Record<string, string>; timeoutMs?: number }): Promise<RunResult>;
	// The label the user picked or the text they typed; undefined when the dialog was dismissed or nobody can answer.
	ask(question: string, options: string[]): Promise<string | undefined>;
	// The first user message of a subagent's transcript: the brief it was spawned with.
	childBrief(agentId: string): Promise<string | undefined>;
	registerTool(spec: { name: string; description: string; inputSchema: Record<string, unknown> }): Promise<void>;
	log(text: string): Promise<void>;
	// SHA-256 of the bytes, lowercase hex.
	sha256(bytes: Uint8Array): Promise<string>;
};

// The members of the engine's own object this file reads, structurally (claude-code.d.ts names them).
type EngineStat = { kind: "file" | "dir" | "other"; size: number; mtimeMs: number; isLink: boolean; realPath?: string };
type Engine = {
	plugin: { name: string };
	session: {
		cwd(): Promise<string>;
		info(): Promise<{ platform?: string }>;
		version(): Promise<{ version: string; base?: string }>;
		messages(input: { agentId: string }): Promise<unknown>;
	};
	env: { get(name: string): Promise<string | undefined> };
	fs: {
		read(path: string): Promise<string>;
		read(path: string, options: { as: "bytes" }): Promise<{ base64: string }>;
		write(path: string, text: string): Promise<void>;
		rename(from: string, to: string): Promise<void>;
		copy(from: string, to: string): Promise<void>;
		exists(path: string): Promise<boolean>;
		stat(path: string, options: { resolve: boolean }): Promise<EngineStat>;
	};
	process: {
		run(
			argv: readonly string[],
			init: { cwd?: string; env?: Record<string, string>; timeoutMs?: number },
		): Promise<{ exitCode: number; stdout: string; stderr: string; isStdoutTruncated: boolean; isStderrTruncated: boolean }>;
	};
	ui: { ask(question: string, options: readonly string[]): Promise<string>; log(text: string): void };
	tool: { register(spec: { name: string; description: string; inputSchema: Record<string, unknown> }): Promise<unknown> };
};

const BASE64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

// The engine answers a byte read in base64 and the module's realm is not known to offer a decoder. Padding is accepted
// only at the end; any other character, or a length that is not a multiple of four, throws.
function decodeBase64(text: string): Uint8Array {
	if (text.length % 4 !== 0) throw new Error("the engine answered base64 of an invalid length");
	const padding = text.endsWith("==") ? 2 : text.endsWith("=") ? 1 : 0;
	const bytes = new Uint8Array((text.length / 4) * 3 - padding);
	let at = 0;
	for (let start = 0; start < text.length; start += 4) {
		let chunk = 0;
		for (let offset = 0; offset < 4; offset += 1) {
			const position = start + offset;
			const value = position >= text.length - padding ? 0 : BASE64_ALPHABET.indexOf(text.charAt(position));
			if (value === -1) throw new Error(`the engine answered a character that is not base64 at offset ${position}`);
			chunk = (chunk << 6) | value;
		}
		for (const shift of [16, 8, 0]) {
			if (at < bytes.length) bytes[at++] = (chunk >> shift) & 0xff;
		}
	}
	return bytes;
}

function hex(bytes: Uint8Array): string {
	let text = "";
	for (const byte of bytes) text += byte.toString(16).padStart(2, "0");
	return text;
}

function firstUserText(messages: unknown): string | undefined {
	if (!Array.isArray(messages)) return undefined;
	for (const message of messages as Array<{ role?: unknown; text?: unknown } | null>) {
		if (message?.role === "user" && typeof message.text === "string") return message.text;
	}
	return undefined;
}

// Platform and version do not change while the module lives, so they are read once, on first need.
let platformRead: Promise<string> | undefined;
let versionRead: Promise<string | undefined> | undefined;

export function hostOf($: Engine): Host {
	return {
		pluginName: $.plugin.name,
		sessionCwd: async () => await $.session.cwd(),
		platform: async () => {
			platformRead ??= $.session.info().then((info) => info.platform ?? "unknown");
			return await platformRead;
		},
		// A build without `$.session.version` throws a TypeError at this call; that and any other failure read as unknown.
		version: async () => {
			versionRead ??= $.session.version().then(
				(answer) => answer.base ?? answer.version,
				() => undefined,
			);
			return await versionRead;
		},
		// The mods loader requires a literal name at every `$.env.get` call site.
		env: async (name) => {
			switch (name) {
				case "HOME":
					return await $.env.get("HOME");
				case "CLAUDE_CODE_REMOTE":
					return await $.env.get("CLAUDE_CODE_REMOTE");
				default:
					return undefined;
			}
		},
		readText: async (path) => await $.fs.read(path),
		readBytes: async (path) => {
			const answer = await $.fs.read(path, { as: "bytes" });
			if (typeof answer?.base64 !== "string") throw new Error(`the engine answered no bytes for ${path}`);
			return decodeBase64(answer.base64);
		},
		writeText: async (path, text) => await $.fs.write(path, text),
		rename: async (from, to) => await $.fs.rename(from, to),
		copy: async (from, to) => await $.fs.copy(from, to),
		exists: async (path) => await $.fs.exists(path),
		// `resolve: true` is what makes the engine fill `realPath`. A stat that fails where nothing exists is the
		// undefined answer; any other failure propagates, and the guard's `.catch` refuses.
		stat: async (path) => {
			let answer: EngineStat;
			try {
				answer = await $.fs.stat(path, { resolve: true });
			} catch (error) {
				if (await $.fs.exists(path)) throw error;
				return undefined;
			}
			const stat: Stat = { kind: answer.kind, isLink: answer.isLink };
			if (typeof answer.realPath === "string") stat.realPath = answer.realPath;
			return stat;
		},
		run: async (argv, init) => {
			const result = await $.process.run(argv, { cwd: init?.cwd, env: init?.env, timeoutMs: init?.timeoutMs });
			return {
				exitCode: result.exitCode,
				stdout: result.stdout,
				stderr: result.stderr,
				isTruncated: result.isStdoutTruncated || result.isStderrTruncated,
			};
		},
		// The engine rejects when the dialog is dismissed or nobody can be asked: both read as no answer.
		ask: async (question, options) => {
			try {
				return await $.ui.ask(question, options);
			} catch {
				return undefined;
			}
		},
		childBrief: async (agentId) => firstUserText(await $.session.messages({ agentId })),
		registerTool: async (spec) => {
			await $.tool.register(spec);
		},
		log: async (text) => {
			$.ui.log(text);
		},
		sha256: async (bytes) => hex(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))),
	};
}
