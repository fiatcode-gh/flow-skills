/**
 * flow-skills — Flow credentials guard.
 *
 * Invariant: no tool call prints a known credentials file. A `read` or `grep` call that names one is refused, and so
 * is a `bash` or `eval` call whose text would print one; loading the file into a program stays allowed. The guard
 * refuses and never asks, in every session, headless subagents included. Stateless: it reads only the tool input.
 * It is a backstop for the common shapes, not a sandbox (misses: docs/OMP-COMPATIBILITY.md).
 * `bash` text is read as shell words (omp/lib/shell-words.ts) and `eval` code by its string literals; text either
 * reader cannot read falls back to the old text scan. The guard also refuses the CLIs that show a stored credential:
 * `claude mcp get`, `gh auth token`, bare `printenv` and bare `env`.
 */
import { realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, extname, resolve } from "node:path";
import type { ExtensionAPI } from "@oh-my-pi/pi-coding-agent";
import {
	assignmentOf,
	commandStart,
	parseShell,
	type ShellCommand,
	type ShellPipeline,
	type ShellWord,
	substitutionScripts,
} from "../lib/shell-words.ts";
import { expandToolPath, nonFileUrlPath } from "../lib/tool-path.ts";

type ToolInput = Record<string, unknown>;

// Rule 1: what a credentials file is, decided on the last segment of an absolute path.
const EXAMPLE_NAME = /(?:^|[._-])(?:example|sample)(?:[._:-]|$)/i;
const CREDENTIALS_EXTENSIONS: Record<string, true> = {
	"": true,
	".json": true,
	".yml": true,
	".yaml": true,
	".toml": true,
	".ini": true,
	".cfg": true,
	".conf": true,
	".properties": true,
	".txt": true,
	".md": true,
	".csv": true,
	".xml": true,
	".env": true,
};
const SSH_KEY_NAME = /^id_(?:rsa|dsa|ecdsa|ed25519)(?:_sk)?$/;
const KEY_EXTENSION = /\.(?:pem|key|p12|pfx|ppk)$/;
const PUBLIC_KEY_NAME = /(?:^|[._-])(?:pub|public|cert|certs|chain|fullchain|ca|csr)(?:[._-]|$)/i;

function isCredentialsFile(absolute: string): boolean {
	const name = basename(absolute);
	if (EXAMPLE_NAME.test(name)) return false;
	if (name.startsWith(".env") || name === "mcp.json" || name === ".mcp.json") return true;
	if (name === "service.json" && basename(dirname(absolute)) === "opencode") return true;
	if (name.toLowerCase().includes("credentials") && Object.hasOwn(CREDENTIALS_EXTENSIONS, extname(name).toLowerCase())) return true;
	if (SSH_KEY_NAME.test(name)) return true;
	return KEY_EXTENSION.test(name) && !PUBLIC_KEY_NAME.test(name);
}

// Rule 2: a `read` or `grep` path, as written and without a trailing selector chain (`:1-20`, `:raw`), expanded the
// way OMP expands it, plus its symlink target when it exists. Returns the credentials file it names, if any.
const SELECTOR_CHAIN = /(?::[^/:]*)+$/;

function namedCredentialsFile(cwd: string, raw: string): string | undefined {
	const candidates = new Set([raw, raw.replace(SELECTOR_CHAIN, "")]);
	for (const candidate of candidates) {
		if (candidate === "") continue;
		let absolute: string;
		try {
			absolute = resolve(cwd, nonFileUrlPath(candidate) ?? expandToolPath(candidate));
		} catch {
			continue;
		}
		const locations = [absolute];
		try {
			locations.push(realpathSync(absolute));
		} catch {
			// A path that does not exist has no symlink target to check.
		}
		const hit = locations.find(isCredentialsFile);
		if (hit !== undefined) return basename(hit);
	}
	return undefined;
}

// A grep path is a `;` list; `!` entries exclude. A glob in the last segment is tested with its wildcards removed,
// so `.env*` reads as `.env` and `*credentials*.json` as `credentials.json`.
function grepCredentialsFile(cwd: string, raw: string): string | undefined {
	for (const entry of raw.split(";")) {
		if (entry === "" || entry.startsWith("!")) continue;
		const slash = entry.lastIndexOf("/");
		const last = entry.slice(slash + 1);
		const entries = /[*?]/.test(last) ? [entry, entry.slice(0, slash + 1) + last.replace(/[*?]/g, "")] : [entry];
		for (const candidate of entries) {
			const hit = namedCredentialsFile(cwd, candidate);
			if (hit !== undefined) return hit;
		}
	}
	return undefined;
}

// Rule 3: `bash` and `eval` text. Each path-like word that names a credentials file is a hit; its context decides.
const PATH_WORD = /[A-Za-z0-9_.~$\/{}@%+-]+/g;
const OUTPUT_TARGET = />\s*["']?$/;
// A search pattern: the hit follows the search word and its flags, or sits inside the still-open quote that starts
// the first argument with no `$` or backtick before it (an outer shell would expand those).
const SEARCH_PATTERN = /(?:^|[\s("'`$|;&\/])(?:grep|egrep|fgrep|rg|ag|ack)(?:\s+-\S*)*\s+(?:["'\\]*|'[^'$`]*|"[^"$`]*)$/;
const SOURCED = /(?:^|[\s;(&|])(?:\.|source)\s+["']?$/;
const QUIET_SOURCE = /^["']?\s*(?:&>\s*\/dev\/null|>\s*\/dev\/null\s+2>\s*(?:&1|\/dev\/null))/;
const INPUT_REDIRECT = /<\s*["']?$/;
const HEREDOC = /<<\s*["']?$/;
const READER_WORD =
	/(?:^|[\s("'`$|;&\/])(?:cat|tac|nl|head|tail|less|more|bat|batcat|grep|egrep|fgrep|rg|ag|ack|sed|awk|gawk|cut|sort|uniq|jq|yq|xxd|od|hexdump|strings|base64|base32|diff|paste|column|fold|tee|dd|show|blame|cat-file)(?=\s)/;
const READ_CALL = /(?:\b(?:open|read\w*|file_get_contents|slurp)|\.file)\s*\(/;

// `${NAME}` and `$NAME` (longest name) replaced by a value assigned earlier in the same text; unknown names stay.
function expandVars(text: string, vars: Map<string, string>): string {
	return text.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}|\$([A-Za-z_][A-Za-z0-9_]*)/g, (match, braced, bare) => {
		const value = vars.get(braced ?? bare);
		return value === undefined ? match : value;
	});
}

function expandWord(word: string): string {
	if (word === "~" || word === "$HOME" || word === "${HOME}") return homedir();
	for (const prefix of ["~/", "$HOME/", "${HOME}/"]) {
		if (word.startsWith(prefix)) return homedir() + word.slice(prefix.length - 1);
	}
	return word;
}

// `(` minus `)`: above zero, the position sits inside an open subshell or group.
function openParens(text: string): number {
	return text.split("(").length - text.split(")").length;
}

// Start of the bash statement that ends at `head`'s end: after the last newline, or after the last `;`, `|` or `&`
// on that line that sits outside quotes. A backslash outside single quotes escapes the next character, so a line
// continuation does not end the statement. Quote state never crosses a newline.
function shellStatementStart(head: string): number {
	let start = 0;
	let quote = "";
	for (let i = 0; i < head.length; i++) {
		const c = head[i];
		if (c === "\\" && quote !== "'") i++;
		else if (c === "\n") {
			start = i + 1;
			quote = "";
		} else if (quote !== "") {
			if (c === quote) quote = "";
		} else if (c === "'" || c === '"') quote = c;
		else if (c === ";" || c === "|" || c === "&") start = i + 1;
	}
	return start;
}

// Whether the hit at [start, end) would be printed. The rules run in their locked order; the first that decides wins.
function hitPrints(text: string, start: number, end: number, shell: boolean): boolean {
	const head = text.slice(0, start);
	const statementStart = shell ? shellStatementStart(head) : head.lastIndexOf("\n") + 1;
	const before = text.slice(statementStart, start);
	const lineEnd = text.indexOf("\n", end);
	const after = text.slice(end, lineEnd === -1 ? text.length : lineEnd);

	if (OUTPUT_TARGET.test(before)) return false;
	if (SEARCH_PATTERN.test(before)) return false;
	if (SOURCED.test(before)) return !(openParens(head) > 0 && QUIET_SOURCE.test(after));
	if (INPUT_REDIRECT.test(before) && !HEREDOC.test(before)) return true;
	if (READER_WORD.test(before)) return true;
	if (shell) return READ_CALL.test(before);
	const lineStart = head.lastIndexOf("\n") + 1;
	return READ_CALL.test(text.slice(lineStart, lineEnd === -1 ? text.length : lineEnd));
}

// The old regex scan over raw text: the fallback for shell text the lexer cannot read and code the literal tokenizer
// cannot read.
function legacyPrintedFile(text: string, cwd: string, shell: boolean): string | undefined {
	for (const match of text.matchAll(PATH_WORD)) {
		const word = match[0].replace(/[.,:]+$/, "");
		if (word === "") continue;
		const absolute = resolve(cwd, expandWord(word));
		if (!isCredentialsFile(absolute)) continue;
		const start = match.index ?? 0;
		if (hitPrints(text, start, start + match[0].length, shell)) return basename(absolute);
	}
	return undefined;
}

// Rule 3, bash: the text read as shell words. Each command is judged by what its words run, so a credentials name
// only counts where the command would print that file.
type Scan = { cwd: string; isolated: boolean; depth: number; vars: Map<string, string> };
type Hit = { kind: "file"; name: string } | { kind: "cli"; name: string };

const MAX_DEPTH = 8;
const SHELLS: Record<string, true> = { bash: true, sh: true, zsh: true, dash: true, ksh: true, fish: true };
const SHELL_SCRIPT_OPTION = /^-[A-Za-z]*c[A-Za-z]*$/;
const SSH_ARGUMENT_OPTIONS: Record<string, true> = Object.fromEntries(
	["-b", "-c", "-D", "-E", "-e", "-F", "-I", "-i", "-J", "-L", "-l", "-m", "-O", "-o", "-p", "-Q", "-R", "-S", "-W", "-w"].map(
		(option) => [option, true],
	),
);
const INTERPRETER = /^(?:python[0-9.]*|node|bun|deno|perl|ruby|php)$/;
const JS_INTERPRETERS: Record<string, true> = { node: true, bun: true, deno: true };
const CODE_OPTIONS: Record<string, true> = { "-c": true, "-e": true, "-r": true, "-p": true, "--eval": true, "--print": true };
const READERS: Record<string, true> = Object.fromEntries(
	[
		...["cat", "tac", "nl", "head", "tail", "less", "more", "bat", "batcat", "grep", "egrep", "fgrep", "rg", "ag", "ack"],
		...["sed", "awk", "gawk", "cut", "sort", "uniq", "jq", "yq", "xxd", "od", "hexdump", "strings", "base64", "base32"],
		...["diff", "paste", "column", "fold", "tee", "dd", "show", "blame", "cat-file", "mawk", "nawk", "gojq", "jaq"],
	].map((reader) => [reader, true]),
);
const GREP_READERS: Record<string, true> = { grep: true, egrep: true, fgrep: true, ag: true, ack: true, rg: true };
const JQ_READERS: Record<string, true> = { jq: true, yq: true, gojq: true, jaq: true };
const SED_READERS: Record<string, true> = { sed: true };
const AWK_READERS: Record<string, true> = { awk: true, gawk: true, mawk: true, nawk: true };
const GREP_ARGUMENT_OPTIONS = [
	...["-e", "-f", "-m", "-A", "-B", "-C", "-d", "-D", "--regexp", "--file", "--max-count", "--after-context"],
	...["--before-context", "--context", "--include", "--exclude", "--exclude-dir", "--label"],
];
const RG_ARGUMENT_OPTIONS = [
	...GREP_ARGUMENT_OPTIONS,
	...["-g", "--glob", "--iglob", "-t", "--type", "-T", "--type-not", "-r", "--replace", "-M", "--max-columns", "-E"],
	...["--encoding", "--pre", "--pre-glob", "--sort", "--sortr", "-j", "--threads", "--max-depth"],
];
const JQ_ONE_ARGUMENT = ["--indent", "-L", "-o", "--output-format", "-p", "--input-format", "-I", "-f", "--from-file"];
const YQ_SUBCOMMANDS: Record<string, true> = { eval: true, e: true, "eval-all": true, ea: true };

// A word names `name` when it is unquoted and its last path segment is `name`.
const wordIs = (word: ShellWord, names: Record<string, true>) => !word.quoted && Object.hasOwn(names, basename(word.text));
const isOption = (word: ShellWord) => word.text.length > 1 && word.text.startsWith("-");

// The credentials file a word names: the word, the part after its last `=` and the part after its last `:`.
function candidateName(word: ShellWord, cwd: string, vars: Map<string, string>): string | undefined {
	const text = word.text;
	if (text === "" || /\s/.test(text)) return undefined;
	for (const part of [text, text.slice(text.lastIndexOf("=") + 1), text.slice(text.lastIndexOf(":") + 1)]) {
		const stripped = part.replace(/[.,:]+$/, "");
		if (stripped === "") continue;
		const absolute = resolve(cwd, expandWord(expandVars(stripped, vars)));
		if (isCredentialsFile(absolute)) return basename(absolute);
	}
	return undefined;
}

// Whether an option word is `short`/`long` itself, `long=…`, or `short` with its argument attached (`-eKEY`).
const optionGiven = (text: string, short: string[], long: string[]) =>
	long.some((option) => text === option || text.startsWith(`${option}=`)) || short.some((option) => text.startsWith(option));

// Indices in `w` after reader `k` that hold no file to print: the grep pattern, the jq/sed/awk program, and the
// argument of grep's `-e`/`--regexp`.
function exemptPositions(w: ShellWord[], k: number): Set<number> {
	const exempt = new Set<number>();
	const reader = basename(w[k].text);
	let arity: (text: string) => number;
	let programGiven: (text: string) => boolean;
	let start = k + 1;
	if (Object.hasOwn(GREP_READERS, reader)) {
		const options = reader === "rg" ? RG_ARGUMENT_OPTIONS : GREP_ARGUMENT_OPTIONS;
		arity = (text) => (options.includes(text) ? 1 : 0);
		programGiven = (text) => optionGiven(text, ["-e", "-f"], ["--regexp", "--file"]);
	} else if (Object.hasOwn(JQ_READERS, reader)) {
		if (reader === "yq" && start < w.length && Object.hasOwn(YQ_SUBCOMMANDS, w[start].text)) start++;
		arity = (text) =>
			["--arg", "--argjson", "--slurpfile", "--rawfile"].includes(text) ? 2 : JQ_ONE_ARGUMENT.includes(text) ? 1 : 0;
		programGiven = (text) => text === "-f" || text === "--from-file" || text.startsWith("--from-file=");
	} else if (Object.hasOwn(SED_READERS, reader)) {
		arity = (text) => (["-e", "-f", "-l", "--expression", "--file", "--line-length"].includes(text) ? 1 : 0);
		programGiven = (text) => optionGiven(text, ["-e", "-f"], ["--expression", "--file"]);
	} else if (Object.hasOwn(AWK_READERS, reader)) {
		arity = (text) => (["-F", "-v", "-f", "-i", "-l", "--field-separator", "--assign", "--file"].includes(text) ? 1 : 0);
		programGiven = (text) => optionGiven(text, ["-f"], ["--file"]);
	} else return exempt;

	let program: number | undefined;
	let given = false;
	let operands = false;
	for (let i = start; i < w.length; i++) {
		const text = w[i].text;
		if (operands || !isOption(w[i])) {
			program ??= i;
			continue;
		}
		if (text === "--") {
			operands = true;
			continue;
		}
		if (programGiven(text)) given = true;
		if (Object.hasOwn(GREP_READERS, reader) && (text === "-e" || text === "--regexp")) exempt.add(i + 1);
		i += arity(text);
	}
	if (!given && program !== undefined) exempt.add(program);
	return exempt;
}

// After `ssh` at `s` and its options and host, the remote command words; undefined when no host follows.
function sshRemote(w: ShellWord[], s: number): ShellWord[] | undefined {
	let i = s + 1;
	while (i < w.length && isOption(w[i])) i += Object.hasOwn(SSH_ARGUMENT_OPTIONS, w[i].text) ? 2 : 1;
	return i < w.length ? w.slice(i + 1) : undefined;
}

// The script after a shell runner's `-c` cluster, or undefined when the runner reads its script from stdin.
function shellScript(w: ShellWord[], r: number): ShellWord | undefined {
	let i = r + 1;
	let script = false;
	for (; i < w.length && isOption(w[i]); i++) if (SHELL_SCRIPT_OPTION.test(w[i].text)) script = true;
	return script ? w[i] : undefined;
}

const languageOf = (word: ShellWord): "py" | "js" => (Object.hasOwn(JS_INTERPRETERS, basename(word.text)) ? "js" : "py");
const isInterpreter = (word: ShellWord) => !word.quoted && INTERPRETER.test(basename(word.text));

// What a heredoc on `pipeline[i]` feeds: a shell, an interpreter's code, or plain data.
type HeredocKind = { kind: "shell" } | { kind: "code"; language: "py" | "js" } | { kind: "data" };

function heredocKind(pipeline: ShellPipeline, i: number): HeredocKind {
	for (const command of pipeline.slice(i)) {
		const w = command.words.slice(commandStart(command));
		const runner = w.findIndex((word) => wordIs(word, SHELLS));
		if (runner >= 0 && !w.slice(runner + 1).some((word) => isOption(word) && SHELL_SCRIPT_OPTION.test(word.text))) {
			return { kind: "shell" };
		}
		const ssh = w.findIndex((word) => wordIs(word, { ssh: true }));
		if (ssh >= 0) {
			const remote = sshRemote(w, ssh) ?? [];
			const words = parseShell(remote.map((word) => word.text).join(" "))?.[0]?.[0]?.words ?? [];
			if (remote.length === 0 || (words.length > 0 && wordIs(words[0], SHELLS) && words.slice(1).every(isOption))) {
				return { kind: "shell" };
			}
		}
		const interpreter = w.findIndex(isInterpreter);
		if (interpreter >= 0 && w.slice(interpreter + 1).every((word) => word.text.startsWith("-"))) {
			return { kind: "code", language: languageOf(w[interpreter]) };
		}
	}
	return { kind: "data" };
}

// Rule 3: a `.`/`source` whose stdout is discarded, with stderr sent after it or discarded too.
function quietStdout(command: ShellCommand): boolean {
	const { redirects } = command;
	if (redirects.some((r) => (r.op === "&>" || r.op === "&>>") && r.target.text === "/dev/null")) return true;
	const quiet = redirects.findIndex(
		(r) => (r.fd === "" || r.fd === "1") && (r.op === ">" || r.op === ">>") && r.target.text === "/dev/null",
	);
	if (quiet < 0) return false;
	return redirects
		.slice(quiet + 1)
		.some(
			(r) =>
				r.fd === "2" &&
				((r.op === ">&" && r.target.text === "1") || ((r.op === ">" || r.op === ">>") && r.target.text === "/dev/null")),
		);
}

// Item 5: the CLIs that show a stored credential. Wrappers are stripped first; `env` with nothing to run is `env`.
const SUDO_ARGUMENT_OPTIONS = ["-u", "-g", "-C", "-D", "-h", "-p", "-r", "-t", "-U"];
const TIMEOUT_ARGUMENT_OPTIONS = ["-s", "-k", "--signal", "--kill-after"];
const ENV_ARGUMENT_OPTIONS = ["-u", "--unset", "-C", "--chdir"];
const ENV_OPTIONS = ["-i", "-0", "--null", "--ignore-environment", "-"];
const PRINTENV_OPTIONS = ["-0", "--null"];
const GREP_COUNTERS: Record<string, true> = { grep: true, egrep: true, fgrep: true, rg: true };
const QUIET_LONG = ["--quiet", "--silent", "--count", "--count-matches", "--files-with-matches", "--files-without-match"];
const HOME_VALUES = ["~", "~/", "$HOME", "${HOME}"];

// The CLI shape `w` runs, with the `HOME` an `env` wrapper gives it.
function cliShape(w: ShellWord[]): { name: string; home: string | undefined } | undefined {
	let i = 0;
	let home: string | undefined;
	const at = (name: string) => i < w.length && wordIs(w[i], { [name]: true });
	while (i < w.length) {
		if (at("sudo")) {
			for (i++; i < w.length && isOption(w[i]); i++) if (SUDO_ARGUMENT_OPTIONS.includes(w[i].text)) i++;
		} else if (at("command") || at("exec") || at("nohup") || at("time")) i++;
		else if (at("nice")) {
			i++;
			if (i < w.length && w[i].text === "-n") i += 2;
		} else if (at("timeout")) {
			for (i++; i < w.length && isOption(w[i]); i++) if (TIMEOUT_ARGUMENT_OPTIONS.includes(w[i].text)) i++;
			i++;
		} else if (at("env")) {
			for (i++; i < w.length; i++) {
				const assignment = assignmentOf(w[i]);
				if (assignment) {
					if (assignment.name === "HOME") home = assignment.value;
				} else if (ENV_ARGUMENT_OPTIONS.includes(w[i].text)) i++;
				else if (!ENV_OPTIONS.includes(w[i].text) && !/^--(?:unset|chdir)=/.test(w[i].text)) break;
			}
			if (i >= w.length) return { name: "env", home };
		} else break;
	}
	const rest = w.slice(i);
	const plain = (j: number, text: string) => j < rest.length && !rest[j].quoted && rest[j].text === text;
	if (rest.length === 0 || rest[0].quoted) return undefined;
	const first = basename(rest[0].text);
	if (first === "claude" && plain(1, "mcp") && plain(2, "get")) return { name: "claude mcp get", home };
	if (first === "gh" && plain(1, "auth") && plain(2, "token")) return { name: "gh auth token", home };
	if (first === "printenv" && rest.slice(1).every((word) => PRINTENV_OPTIONS.includes(word.text))) {
		return { name: "printenv", home };
	}
	return undefined;
}

// Whether the CLI on `pipeline[i]` shows nothing: its stdout goes to a quiet or counting grep or to /dev/null, or
// (`claude mcp get`, `gh auth token`) it runs with a scratch `HOME`.
function cliExempt(pipeline: ShellPipeline, i: number, shape: { name: string; home: string | undefined }, scan: Scan) {
	const next = pipeline[i + 1];
	if (next) {
		const w = next.words.slice(commandStart(next));
		if (w.length > 0 && wordIs(w[0], GREP_COUNTERS)) {
			const flags = basename(w[0].text) === "rg" ? /[qcl]/ : /[qclL]/;
			const quiet = w
				.slice(1)
				.some((word) => QUIET_LONG.includes(word.text) || (/^-[A-Za-z]+$/.test(word.text) && flags.test(word.text)));
			if (quiet) return true;
		}
	}
	const { redirects } = pipeline[i];
	if (
		redirects.some(
			(r) =>
				r.target.text === "/dev/null" &&
				(((r.fd === "" || r.fd === "1") && (r.op === ">" || r.op === ">>")) || r.op === "&>" || r.op === "&>>"),
		)
	) {
		return true;
	}
	if (shape.name !== "claude mcp get" && shape.name !== "gh auth token") return false;
	const command = pipeline[i];
	let home = scan.vars.get("HOME");
	for (const word of command.words.slice(0, commandStart(command))) {
		const assignment = assignmentOf(word);
		if (assignment?.name === "HOME") home = assignment.value;
	}
	home = shape.home ?? home;
	// Scratch: any HOME but the user's own home directory.
	return home !== undefined && !HOME_VALUES.includes(home) && home !== homedir() && home !== `${homedir()}/`;
}

// Same-text variables: a bare assignment or a declaration builtin records its value for later words.
const DECLARERS: Record<string, true> = { export: true, declare: true, typeset: true, local: true, readonly: true };

function recordAssignments(command: ShellCommand, vars: Map<string, string>) {
	const start = commandStart(command);
	let words: ShellWord[];
	if (start === command.words.length) words = command.words;
	else if (wordIs(command.words[start], DECLARERS)) words = command.words.slice(start + 1);
	else return;
	for (const word of words) {
		const assignment = assignmentOf(word);
		if (!assignment) continue;
		const value = expandWord(expandVars(assignment.value, vars));
		if (/\s/.test(value)) vars.delete(assignment.name);
		else vars.set(assignment.name, value);
	}
}

function substitutionsPrint(raw: string, scan: Scan): Hit | undefined {
	for (const script of substitutionScripts(raw)) {
		const hit = shellPrints(script, { ...scan, isolated: false, depth: scan.depth + 1 });
		if (hit) return hit;
	}
	return undefined;
}

const fileHit = (name: string | undefined): Hit | undefined => (name === undefined ? undefined : { kind: "file", name });

function commandPrints(pipeline: ShellPipeline, i: number, scan: Scan): Hit | undefined {
	const command = pipeline[i];
	const isolated = scan.isolated || command.subshell > 0;
	const nested = (text: string, nestedIsolated: boolean) =>
		shellPrints(text, { ...scan, isolated: nestedIsolated, depth: scan.depth + 1 });
	const w = command.words.slice(commandStart(command));

	for (const raw of [...command.words.map((word) => word.raw), ...command.redirects.map((r) => r.target.raw)]) {
		const hit = substitutionsPrint(raw, scan);
		if (hit) return hit;
	}
	const shape = cliShape(w);
	if (shape && !cliExempt(pipeline, i, shape, scan)) return { kind: "cli", name: shape.name };
	for (const redirect of command.redirects) {
		if (redirect.op !== "<" && redirect.op !== "<>") continue;
		const hit = fileHit(candidateName(redirect.target, scan.cwd, scan.vars));
		if (hit) return hit;
	}
	if (w.length > 1 && !w[0].quoted && (w[0].text === "." || w[0].text === "source")) {
		const name = candidateName(w[1], scan.cwd, scan.vars);
		if (name !== undefined) return isolated && quietStdout(command) ? undefined : { kind: "file", name };
	}
	const runner = w.findIndex((word) => wordIs(word, SHELLS));
	if (runner >= 0) {
		const script = shellScript(w, runner);
		const hit = script && nested(script.text, true);
		if (hit) return hit;
	}
	const ssh = w.findIndex((word) => wordIs(word, { ssh: true }));
	if (ssh >= 0) {
		const remote = (sshRemote(w, ssh) ?? []).map((word) => word.text).join(" ");
		const hit = remote !== "" ? nested(remote, true) : undefined;
		if (hit) return hit;
	}
	if (w.length > 0 && wordIs(w[0], { eval: true })) {
		const hit = nested(
			w
				.slice(1)
				.map((word) => word.text)
				.join(" "),
			false,
		);
		if (hit) return hit;
	}
	const interpreter = w.findIndex(isInterpreter);
	if (interpreter >= 0) {
		const option = w.findIndex((word, j) => j > interpreter && Object.hasOwn(CODE_OPTIONS, word.text));
		const code = option >= 0 ? w[option + 1] : undefined;
		const hit = code && codePrints(code.text, languageOf(w[interpreter]), { ...scan, depth: scan.depth + 1 });
		if (hit) return hit;
	}
	for (const heredoc of command.heredocs) {
		const kind = heredocKind(pipeline, i);
		let hit: Hit | undefined;
		if (kind.kind === "shell") hit = nested(heredoc.body, true);
		else if (kind.kind === "code") hit = codePrints(heredoc.body, kind.language, { ...scan, depth: scan.depth + 1 });
		else if (!heredoc.quoted) hit = substitutionsPrint(heredoc.body, scan);
		if (hit) return hit;
	}
	return readerPrints(w, scan);
}

// Rule 9: a credentials word printed by the nearest reader before it, outside that reader's pattern/program; sed and
// awk programs are also scanned for file names they read themselves (`getline < ".env"`, `r .env`).
function readerPrints(w: ShellWord[], scan: Scan): Hit | undefined {
	const { cwd } = scan;
	let reader = -1;
	let exempt = new Set<number>();
	for (let j = 0; j < w.length; j++) {
		if (wordIs(w[j], READERS)) {
			reader = j;
			exempt = exemptPositions(w, j);
			if (Object.hasOwn(SED_READERS, basename(w[j].text)) || Object.hasOwn(AWK_READERS, basename(w[j].text))) {
				for (const later of w.slice(j + 1)) {
					for (const match of later.text.matchAll(PATH_WORD)) {
						const word = match[0].replace(/[.,:]+$/, "");
						if (word === "") continue;
						const absolute = resolve(cwd, expandWord(word));
						if (isCredentialsFile(absolute)) return { kind: "file", name: basename(absolute) };
					}
				}
			}
			continue;
		}
		if (reader < 0 || exempt.has(j)) continue;
		const hit = fileHit(candidateName(w[j], cwd, scan.vars));
		if (hit) return hit;
	}
	return undefined;
}

function shellPrints(text: string, scan: Scan): Hit | undefined {
	const pipelines = scan.depth > MAX_DEPTH ? undefined : parseShell(text);
	if (pipelines === undefined) return fileHit(legacyPrintedFile(text, scan.cwd, true));
	for (const pipeline of pipelines) {
		for (let i = 0; i < pipeline.length; i++) {
			const hit = commandPrints(pipeline, i, scan);
			if (hit) return hit;
			recordAssignments(pipeline[i], scan.vars);
		}
	}
	return undefined;
}

// Rule 3, eval: code is judged by its string literals. `start`/`end` cover the whole literal, quotes included.
type Literal = { text: string; start: number; end: number; shellExec: boolean };

const SHELL_EXEC_CALL =
	/(?:^|[^\w$])(?:sh|system|popen|getoutput|getstatusoutput|check_output|check_call|call|run|Popen|exec|execSync|spawnSync|execFileSync|spawn)\($/;
const SHELL_TAG = /(?:\$|(?:^|[^\w$])sh)$/;
const PY_PREFIX = /^[rRbBuUfF]$/;
const IDENTIFIER_CHAR = /[\w$]/;
// The five escapes a non-raw `'`/`"` literal resolves; any other escape keeps both characters.
const ESCAPES: Record<string, string> = { n: "\n", t: "\t", "\\": "\\", "'": "'", '"': '"' };

// The prefix length (`r`, `rb`, `f`, …) directly before a Python quote at `quote`.
function pyPrefix(code: string, quote: number): number {
	for (const length of [2, 1]) {
		const start = quote - length;
		if (start < 0) continue;
		if (![...code.slice(start, quote)].every((c) => PY_PREFIX.test(c))) continue;
		if (start > 0 && IDENTIFIER_CHAR.test(code[start - 1])) continue;
		return length;
	}
	return 0;
}

// End (exclusive) of a `${…}` expression starting at `open` (the `$`), or -1 when it never closes.
function templateExpressionEnd(code: string, open: number): number {
	let braces = 0;
	for (let i = open + 1; i < code.length; i++) {
		if (code[i] === "{") braces++;
		else if (code[i] === "}" && --braces === 0) return i + 1;
	}
	return -1;
}

// The string literals of `code`, in order, skipping comments; undefined when a literal or comment never closes.
function codeLiterals(code: string, language: "py" | "js"): Literal[] | undefined {
	const literals: Literal[] = [];
	let i = 0;
	while (i < code.length) {
		const c = code[i];
		if ((language === "py" && c === "#") || (language === "js" && c === "/" && code[i + 1] === "/")) {
			const newline = code.indexOf("\n", i);
			i = newline === -1 ? code.length : newline;
			continue;
		}
		if (language === "js" && c === "/" && code[i + 1] === "*") {
			const close = code.indexOf("*/", i + 2);
			if (close === -1) return undefined;
			i = close + 2;
			continue;
		}
		const template = language === "js" && c === "`";
		if (c !== "'" && c !== '"' && !template) {
			i++;
			continue;
		}
		const start = i - (language === "py" ? pyPrefix(code, i) : 0);
		const raw = /[rR]/.test(code.slice(start, i));
		const delimiter = language === "py" && code.startsWith(c.repeat(3), i) ? c.repeat(3) : c;
		const multiline = template || delimiter.length === 3;
		let j = i + delimiter.length;
		let close = -1;
		while (j < code.length) {
			if (code[j] === "\\") j += 2;
			else if (code.startsWith(delimiter, j)) {
				close = j;
				break;
			} else if (code[j] === "\n" && !multiline) break;
			else if (template && code[j] === "$" && code[j + 1] === "{") {
				j = templateExpressionEnd(code, j);
				if (j === -1) return undefined;
			} else j++;
		}
		if (close === -1) return undefined;
		const body = code.slice(i + delimiter.length, close);
		const head = code.slice(0, start);
		literals.push({
			text:
				template || raw
					? body
					: body.replace(/\\([\s\S])/g, (escape, e: string) => (Object.hasOwn(ESCAPES, e) ? ESCAPES[e] : escape)),
			start,
			end: close + delimiter.length,
			shellExec: SHELL_EXEC_CALL.test(head.replace(/[ \t]+$/, "")) || (template && SHELL_TAG.test(head)),
		});
		i = close + delimiter.length;
	}
	return literals;
}

// A literal whose first non-blank line starts with one of these is read as a shell command.
const COMMAND_START =
	/^(?:\S*\/)?(?:cat|tac|nl|head|tail|less|more|bat|batcat|grep|egrep|fgrep|rg|ag|ack|sed|awk|gawk|cut|sort|uniq|jq|yq|xxd|od|hexdump|strings|base64|base32|diff|paste|column|fold|tee|dd|bash|sh|zsh|dash|ksh|fish|ssh|eval|\.|source|python[0-9.]*|node|bun|deno|perl|ruby|php|sudo|env|printenv|timeout|xargs|nohup|nice|command|exec|docker|kubectl|git|cd|claude|gh|set|export)(?=\s|$)/;

// Interpreter or eval code: each string literal is judged as a shell command, a path read by the code around it, or
// prose. Code outside literals is never a candidate. Code the tokenizer cannot read falls back to the legacy scan.
function codePrints(code: string, language: "py" | "js", scan: Scan): Hit | undefined {
	const literals = scan.depth > MAX_DEPTH ? undefined : codeLiterals(code, language);
	if (literals === undefined) return fileHit(legacyPrintedFile(code, scan.cwd, false));
	const nested = (text: string) => shellPrints(text, { ...scan, isolated: false, depth: scan.depth + 1 });
	for (const literal of literals) {
		if (literal.shellExec) {
			const hit = nested(literal.text);
			if (hit) return hit;
		}
		if (!/\s/.test(literal.text)) {
			const name = candidateName({ text: literal.text, raw: literal.text, quoted: true }, scan.cwd, scan.vars);
			if (name === undefined) continue;
			const lineStart = code.lastIndexOf("\n", literal.start - 1) + 1;
			const lineEnd = code.indexOf("\n", literal.end);
			if (
				READER_WORD.test(code.slice(lineStart, literal.start)) ||
				READ_CALL.test(code.slice(lineStart, lineEnd === -1 ? code.length : lineEnd))
			) {
				return { kind: "file", name };
			}
		} else if (COMMAND_START.test(literal.text.replace(/^\s+/, ""))) {
			const hit = nested(literal.text);
			if (hit) return hit;
		}
	}
	return undefined;
}

const LOADER = "a program's own loader (--env-file), or ( set -a; . <file> >/dev/null 2>&1; set +a; exec <command> ).";

function refusal(tool: string, hit: Hit) {
	const refused =
		`Flow credentials guard refused this ${tool} call before it ran: nothing in it executed, ` +
		"so report it as refused, never as a result.";
	const reason =
		hit.kind === "file"
			? `${refused} It would print a credentials file (${hit.name}). ` +
				"Cite its path instead; take key names from a committed example file or from the user. " +
				`Loading it stays allowed: ${LOADER}`
			: `${refused} It would show a stored credential (${hit.name}). ` +
				"Check a setting without printing it: run the command with HOME set to a scratch directory, or count matches " +
				`with <command> | grep -c <pattern>. Loading a credential stays allowed: ${LOADER}`;
	return { block: true, reason };
}

export default function (pi: ExtensionAPI) {
	pi.on("tool_call", async (event, ctx) => {
		const input = event.input as ToolInput;
		const cwd = typeof ctx?.cwd === "string" ? ctx.cwd : process.cwd();
		let hit: Hit | undefined;

		if (event.toolName === "read" && typeof input.path === "string") {
			hit = fileHit(namedCredentialsFile(cwd, input.path));
		} else if (event.toolName === "grep" && typeof input.path === "string") {
			hit = fileHit(grepCredentialsFile(cwd, input.path));
		} else if (event.toolName === "bash" && typeof input.command === "string") {
			const shellCwd = typeof input.cwd === "string" ? resolve(cwd, expandToolPath(input.cwd)) : cwd;
			hit = shellPrints(input.command, { cwd: shellCwd, isolated: false, depth: 0, vars: new Map() });
		} else if (event.toolName === "eval" && typeof input.code === "string") {
			const language = input.language === "js" ? "js" : "py";
			hit = codePrints(input.code, language, { cwd, isolated: false, depth: 0, vars: new Map() });
		}

		if (hit !== undefined) return refusal(event.toolName, hit);
	});
}
