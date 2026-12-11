/**
 * flow-skills — Flow credentials guard.
 *
 * Invariant: no tool call prints a known credentials file. A `read` or `grep` call that names one is refused, and so
 * is a `bash` or `eval` call whose text would print one; loading the file into a program stays allowed. The guard
 * refuses and never asks, in every session, headless subagents included. Stateless: it reads only the tool input.
 * It is a backstop for the common shapes, not a sandbox (misses: docs/OMP-COMPATIBILITY.md).
 * `bash` text is read as shell words (omp/lib/shell-words.ts) and `eval` code by its string literals. A credentials
 * name is cleared only where that reading shows it is not printed or run (a search pattern, prose, a data heredoc
 * written to a file, the loader idiom, a comment, a nested script judged clean), and only in text that can run nothing
 * it generates; every other mention is judged by the old text scan, and text that can run what it generates
 * (redefining a command name or saving prose a later command reads back included), or that either reader cannot
 * read, goes to that scan whole. The guard also refuses the CLIs that
 * show a stored credential: `claude mcp get`, `gh auth token`, bare `printenv` and bare `env`.
 */
import { realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, extname, resolve } from "node:path";
import type { ExtensionAPI } from "@oh-my-pi/pi-coding-agent";
import {
	assignmentOf,
	commandStart,
	expandVars,
	parseShell,
	recordAssignments,
	type ShellCommand,
	type ShellPipeline,
	type ShellWord,
	substitutionScripts,
} from "../lib/shell-words.ts";
import { expandToolPath, nonFileUrlPath } from "../lib/tool-path.ts";

type ToolInput = Record<string, unknown>;

// What a credentials file is, decided on the last segment of an absolute path.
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

// A `read` or `grep` path, as written and without a trailing selector chain (`:1-20`, `:raw`), expanded the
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

// `bash` and `eval` text. Each path-like word that names a credentials file is a hit; its context decides.
const PATH_WORD = /[A-Za-z0-9_.~$\/{}@%+-]+/g;
const OUTPUT_TARGET = />\s*["']?$/;
// A search pattern: the hit follows the search word and its flags, or sits inside the still-open quote that starts
// the first argument with no `$` or backtick before it (an outer shell would expand those).
const SEARCH_PATTERN = /(?:^|[\s("'`$|;&\/])(?:grep|egrep|fgrep|rg|ag|ack)(?:\s+-\S*)*\s+(?:["'\\]*|'[^'$`]*|"[^"$`]*)$/;
const SOURCED = /(?:^|[\s;(&|])(?:\.|source)\s+["']?$/;
const QUIET_SOURCE = /^["']?\s*(?:&>\s*\/dev\/null|>\s*\/dev\/null\s+2>\s*(?:&1|\/dev\/null))/;
const INPUT_REDIRECT = /<\s*["']?$/;
const HEREDOC = /<<\s*["']?$/;
// The commands that print a file they are given, for the shell-word walker and the text scan alike.
const READER_NAMES = [
	...["cat", "tac", "nl", "head", "tail", "less", "more", "bat", "batcat", "grep", "egrep", "fgrep", "rg", "ag", "ack"],
	...["sed", "awk", "gawk", "cut", "sort", "uniq", "jq", "yq", "xxd", "od", "hexdump", "strings", "base64", "base32"],
	...["diff", "paste", "column", "fold", "tee", "dd", "show", "blame", "cat-file", "mawk", "nawk", "gojq", "jaq"],
];
const READER_WORD = new RegExp(
	`(?:^|[\\s("'\`$|;&\\/])(?:${READER_NAMES.map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})(?=\\s)`,
);
const READ_CALL = /(?:\b(?:open|read\w*|file_get_contents|slurp)|\.file)\s*\(/;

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

// The old regex scan over raw text: the judge of every mention no clearance covers, and the whole verdict for shell
// text the lexer cannot read and code the literal tokenizer cannot read. A match whose start offset `skip` accepts is
// ignored.
function legacyPrintedFile(
	text: string,
	cwd: string,
	shell: boolean,
	skip?: (offset: number) => boolean,
): string | undefined {
	for (const match of text.matchAll(PATH_WORD)) {
		const start = match.index ?? 0;
		if (skip?.(start)) continue;
		const word = match[0].replace(/[.,:]+$/, "");
		if (word === "") continue;
		const absolute = resolve(cwd, expandWord(word));
		if (!isCredentialsFile(absolute)) continue;
		if (hitPrints(text, start, start + match[0].length, shell)) return basename(absolute);
	}
	return undefined;
}

// `bash` text read as shell words. Each command is judged by what its words run; a credentials name in a word is
// cleared only where the command shows it is not printed or run, and only where the text can run nothing it
// generates; every name left uncleared goes to the text scan.
// What the whole text can run that it generates, shared by every part of it and read once its walk ends: `runs` is
// set by any part that feeds generated text to a runner or cannot be read; `commands` tallies each command's file
// write and whether it is inert, for the written-then-run check.
type Generation = { runs: boolean; commands: { writes: boolean; inert: boolean }[] };
type Scan = { cwd: string; isolated: boolean; depth: number; vars: Map<string, string>; generation: Generation };
type Hit = { kind: "file"; name: string } | { kind: "cli"; name: string };
// Offsets into the judged text, `end` exclusive.
type Span = { start: number; end: number };
// One text judged on its own: its commands and the spans its commands cleared, which count only if the text can run
// nothing it generates.
type Unit = { pipelines: ShellPipeline[]; cleared: Span[] };
type Runner = { kind: "shell" } | { kind: "code"; language: "py" | "js" };

const names = (list: string[]): Record<string, true> => Object.fromEntries(list.map((name) => [name, true]));

const MAX_DEPTH = 8;
const SHELLS = names(["bash", "sh", "zsh", "dash", "ksh", "fish"]);
const SSH = names(["ssh"]);
const STDIN_RUNNERS = names(["ssh", "xargs", "sudo", "su"]);
const SSH_ARGUMENT_OPTIONS = names(
	["-b", "-c", "-D", "-E", "-e", "-F", "-I", "-i", "-J", "-L", "-l", "-m", "-O", "-o", "-p", "-Q", "-R", "-S", "-W", "-w"],
);
const INTERPRETER = /^(?:python[0-9.]*|node|bun|deno|perl|ruby|php)$/;
const JS_INTERPRETERS = names(["node", "bun", "deno"]);
const JS_CODE_OPTIONS = ["-e", "-p", "--eval", "--print", "-pe"];
const READERS = names(READER_NAMES);
const GREP_READERS = names(["grep", "egrep", "fgrep", "ag", "ack", "rg"]);
const JQ_READERS = names(["jq", "yq", "gojq", "jaq"]);
const SED_READERS = names(["sed"]);
const AWK_READERS = names(["awk", "gawk", "mawk", "nawk"]);
const YQ_SUBCOMMANDS = names(["eval", "e", "eval-all", "ea"]);
// A jq/yq program that loads a file is no clearance: the text scan judges it.
const PROGRAM_LOADS = /\b(?:load\w*|import|include)\b/;
// Commands that never run what they read or a file they are given.
const INERT_COMMANDS = names([
	...["head", "tail", "cat", "tac", "nl", "grep", "egrep", "fgrep", "uniq", "wc", "cut", "tr", "column", "fold"],
	...["tee", "jq", "echo", "printf", "mktemp", "mkdir", "ls", "test", "[", "true", "false", ":", "cd", "pwd"],
	...["chmod", "touch", "rm", "cp", "mv", "ln", "stat", "date", "basename", "dirname", "realpath", "sleep"],
	...["set", "export"],
]);
// A statement in a literal starting with one of these (or a reader, shell or interpreter) is a command, not prose.
const COMMAND_WORDS = names([
	...["ssh", "eval", ".", "source", "sudo", "su", "env", "printenv", "timeout", "xargs", "nohup", "nice", "command"],
	...["builtin", "exec", "docker", "kubectl", "git", "cd", "claude", "gh", "set", "export", "watch", "parallel"],
]);
// Commands next to a loader source that could show what it loaded.
const LOADER_BREAKERS = names(
	["echo", "printf", "env", "printenv", "export", "declare", "typeset", "readonly", "local", "set", "compgen"],
);
// A word that shows the environment: a read of `environ`, jq's `env`/`$ENV`, an interpreter's environment, xtrace.
const ENV_DUMP =
	/[Ee]nviron|ENVIRON|(?:^|[^\w.-])env(?![\w-])|\$ENV\b|%ENV\b|\bENV\[|process\.env|\bgetenv\b|\b(?:Bun|Deno)\.env\b|^BASH_XTRACEFD=/;
const ECHOES = names(["echo", "printf"]);
const GIT_MESSAGE_COMMANDS = names(["commit", "tag", "notes", "stash", "merge"]);
const GH_MESSAGE_OPTIONS = ["--title", "-t", "--body", "-b", "--notes", "-n", "--subject", "--message", "-m"];
const GH_MESSAGE_PREFIXES = ["--title=", "--body=", "--notes=", "--subject=", "--message="];

// A word names `name` when it is unquoted and its last path segment is `name`.
const wordIs = (word: ShellWord, list: Record<string, true>) => !word.quoted && Object.hasOwn(list, basename(word.text));
const isOption = (word: ShellWord) => word.text.length > 1 && word.text.startsWith("-");
const inside = (spans: Span[], offset: number) => spans.some((span) => offset >= span.start && offset < span.end);
const joined = (words: ShellWord[]) => words.map((word) => word.text).join(" ");

// The credentials file a word names: the word, the part after its last `=` and the part after its last `:`.
function candidateName(text: string, cwd: string, vars: Map<string, string>): string | undefined {
	if (text === "" || /\s/.test(text)) return undefined;
	for (const part of [text, text.slice(text.lastIndexOf("=") + 1), text.slice(text.lastIndexOf(":") + 1)]) {
		const stripped = part.replace(/[.,:]+$/, "");
		if (stripped === "") continue;
		const absolute = resolve(cwd, expandWord(expandVars(stripped, vars)));
		if (isCredentialsFile(absolute)) return basename(absolute);
	}
	return undefined;
}

// Search and query options per reader. Short letters with no argument and with one; long names with none, one and
// (jq) two. An option the table does not know stops the scan.
type OptionTable = { short: string; shortArgument: string; long: string[]; longArgument: string[]; longTwo: string[] };
const GREP_LONG_ARGUMENT = [
	...["--regexp", "--file", "--max-count", "--after-context", "--before-context", "--context", "--devices"],
	...["--directories", "--include", "--exclude", "--exclude-dir", "--exclude-from", "--label", "--binary-files"],
	"--group-separator",
];
const GREP_TABLE: OptionTable = {
	short: "abcEFGhHiIlLnoPqrRsTUvVwxyzZ",
	shortArgument: "efmABCdD",
	long: [
		...["--text", "--byte-offset", "--count", "--extended-regexp", "--fixed-strings", "--basic-regexp"],
		...["--no-filename", "--with-filename", "--ignore-case", "--no-ignore-case", "--files-with-matches"],
		...["--files-without-match", "--line-number", "--only-matching", "--perl-regexp", "--quiet", "--silent"],
		...["--recursive", "--dereference-recursive", "--no-messages", "--initial-tab", "--binary", "--invert-match"],
		...["--word-regexp", "--line-regexp", "--null-data", "--null", "--color", "--colour", "--line-buffered"],
		"--no-group-separator",
	],
	longArgument: GREP_LONG_ARGUMENT,
	longTwo: [],
};
const RG_TABLE: OptionTable = {
	short: "abcFhHiIlLnNopPqsSuUvVwxz0.",
	shortArgument: "efmABCdEgjMrtT",
	long: [
		...["--count", "--count-matches", "--files-with-matches", "--files-without-match", "--fixed-strings", "--hidden"],
		...["--ignore-case", "--smart-case", "--case-sensitive", "--line-number", "--no-line-number", "--heading"],
		...["--no-heading", "--no-ignore", "--invert-match", "--only-matching", "--word-regexp", "--line-regexp"],
		...["--with-filename", "--no-filename", "--multiline", "--pcre2", "--quiet", "--json", "--vimgrep", "--follow"],
		...["--text", "--null", "--unrestricted", "--search-zip", "--files", "--color"],
	],
	longArgument: [
		...GREP_LONG_ARGUMENT,
		...["--glob", "--iglob", "--type", "--type-not", "--type-add", "--replace", "--max-columns", "--encoding"],
		...["--pre", "--pre-glob", "--sort", "--sortr", "--threads", "--max-depth", "--max-filesize", "--colors"],
		...["--context-separator", "--field-match-separator", "--path-separator"],
	],
	longTwo: [],
};
const AG_TABLE: OptionTable = {
	short: "isSQlLcnwv",
	shortArgument: "",
	long: [
		...["--ignore-case", "--case-sensitive", "--smart-case", "--literal", "--files-with-matches"],
		...["--files-without-matches", "--count", "--word-regexp", "--invert-match", "--nocolor", "--hidden"],
		...["--nogroup", "--noheading"],
	],
	longArgument: [],
	longTwo: [],
};
const JQ_TABLE: OptionTable = {
	short: "rjcnesSCMaR",
	shortArgument: "Lf",
	long: [
		...["--raw-output", "--join-output", "--compact-output", "--null-input", "--exit-status", "--slurp"],
		...["--sort-keys", "--color-output", "--monochrome-output", "--ascii-output", "--raw-input", "--tab", "--seq"],
		...["--stream", "--stream-errors", "--raw-output0", "--unbuffered"],
	],
	longArgument: ["--indent", "--from-file"],
	longTwo: ["--arg", "--argjson", "--slurpfile", "--rawfile"],
};
const YQ_TABLE: OptionTable = {
	short: "rnePCMNi",
	shortArgument: "opIs",
	long: [
		...["--null-input", "--exit-status", "--prettyPrint", "--colors", "--no-colors", "--no-doc", "--inplace"],
		"--unwrapScalar",
	],
	longArgument: ["--output-format", "--input-format", "--indent", "--split-exp", "--expression", "--from-file"],
	longTwo: [],
};
const READER_TABLES: Record<string, OptionTable> = {
	grep: GREP_TABLE,
	egrep: GREP_TABLE,
	fgrep: GREP_TABLE,
	rg: RG_TABLE,
	ag: AG_TABLE,
	ack: AG_TABLE,
	jq: JQ_TABLE,
	gojq: JQ_TABLE,
	jaq: JQ_TABLE,
	yq: YQ_TABLE,
};
// Options that give the program themselves, so no operand is the pattern or program. yq's `--expression` counts too.
const GREP_PROGRAM_OPTIONS = ["-e", "-f", "--regexp", "--file"];
const JQ_PROGRAM_OPTIONS = ["-f", "--from-file", "--expression"];

// Indices in `w` after the reader at `k` that hold no file to print: the pattern or program operand, and grep's
// `-e`/`--regexp` arguments. An option the reader's table does not know ends the scan with no program exemption.
function tableExempt(w: ShellWord[], k: number, table: OptionTable): Set<number> {
	const exempt = new Set<number>();
	const reader = basename(w[k].text);
	const grep = Object.hasOwn(GREP_READERS, reader);
	const programOptions = grep ? GREP_PROGRAM_OPTIONS : JQ_PROGRAM_OPTIONS;
	let start = k + 1;
	if (reader === "yq" && start < w.length && Object.hasOwn(YQ_SUBCOMMANDS, w[start].text)) start++;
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
		if (text.startsWith("--")) {
			const equals = text.indexOf("=");
			const name = equals < 0 ? text : text.slice(0, equals);
			if (table.long.includes(name)) continue;
			const two = table.longTwo.includes(name);
			if (!two && !table.longArgument.includes(name)) return exempt;
			if (programOptions.includes(name)) given = true;
			if (grep && name === "--regexp") exempt.add(equals < 0 ? i + 1 : i);
			if (equals < 0) i += two ? 2 : 1;
			continue;
		}
		for (let j = 1; j < text.length; j++) {
			const letter = text[j];
			if (table.short.includes(letter)) continue;
			if (!table.shortArgument.includes(letter)) return exempt;
			if (programOptions.includes(`-${letter}`)) given = true;
			const attached = j + 1 < text.length;
			if (grep && letter === "e") exempt.add(attached ? i : i + 1);
			if (!attached) i++;
			break;
		}
	}
	if (!given && program !== undefined) exempt.add(program);
	return exempt;
}

// Whether an option word is `short`/`long` itself, `long=…`, or `short` with its argument attached (`-eKEY`).
const optionGiven = (text: string, short: string[], long: string[]) =>
	long.some((option) => text === option || text.startsWith(`${option}=`)) || short.some((option) => text.startsWith(option));

// sed and awk: the program operand unless an option gives it. Their programs are scanned for file names on their own.
function programExempt(w: ShellWord[], k: number): Set<number> {
	const exempt = new Set<number>();
	const sed = Object.hasOwn(SED_READERS, basename(w[k].text));
	const arity = sed
		? (text: string) => (["-e", "-f", "-l", "--expression", "--file", "--line-length"].includes(text) ? 1 : 0)
		: (text: string) => (["-F", "-v", "-f", "-i", "-l", "--field-separator", "--assign", "--file"].includes(text) ? 1 : 0);
	const programGiven = sed
		? (text: string) => optionGiven(text, ["-e", "-f"], ["--expression", "--file"])
		: (text: string) => optionGiven(text, ["-f"], ["--file"]);
	let program: number | undefined;
	let given = false;
	let operands = false;
	for (let i = k + 1; i < w.length; i++) {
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

// A shell runner's options and operands: a `c` in an option cluster makes the first operand the script and the rest
// its positional arguments; `o`/`O` in a cluster and `--rcfile`/`--init-file` take one word each.
function shellArguments(w: ShellWord[], r: number): { script?: ShellWord; operands: ShellWord[]; stdin: boolean } {
	let i = r + 1;
	let script = false;
	let stdin = false;
	while (i < w.length) {
		const text = w[i].text;
		if (text === "--") {
			i++;
			break;
		}
		if (text === "--rcfile" || text === "--init-file") i += 2;
		else if (text.startsWith("--")) i++;
		else if (text.length > 1 && (text[0] === "-" || text[0] === "+")) {
			const cluster = text.slice(1);
			if (cluster.includes("c")) script = true;
			if (text[0] === "-" && cluster.includes("s")) stdin = true;
			i += 1 + [...cluster].filter((letter) => letter === "o" || letter === "O").length;
		} else break;
	}
	if (script) return { script: w[i], operands: w.slice(i + 1), stdin: false };
	return { operands: [], stdin: stdin || i >= w.length || w[i].text === "-" };
}

const languageOf = (word: ShellWord): "py" | "js" => (Object.hasOwn(JS_INTERPRETERS, basename(word.text)) ? "js" : "py");
const isInterpreter = (word: ShellWord) => !word.quoted && INTERPRETER.test(basename(word.text));

// The index of the interpreter at `r`'s code option, or -1: a python cluster ending in `c`, a perl/ruby cluster
// ending in `e`/`E`, node/bun/deno `-e -p --eval --print -pe`, php `-r`.
function codeOption(w: ShellWord[], r: number): number {
	const name = basename(w[r].text);
	let isCode: (text: string) => boolean;
	if (name.startsWith("python")) isCode = (text) => /^-[A-Za-z]*c$/.test(text);
	else if (name === "perl" || name === "ruby") isCode = (text) => /^-[A-Za-z]*[eE]$/.test(text);
	else if (Object.hasOwn(JS_INTERPRETERS, name)) isCode = (text) => JS_CODE_OPTIONS.includes(text);
	else isCode = (text) => text === "-r";
	return w.findIndex((word, j) => j > r && isCode(word.text));
}

// What `w` (from its command start) runs on its stdin: a shell, an interpreter's code, or nothing that runs it. The
// first shell, ssh, interpreter, xargs, sudo or su word decides.
function stdinRunner(w: ShellWord[], depth: number): Runner | undefined {
	const r = w.findIndex((word) => wordIs(word, SHELLS) || wordIs(word, STDIN_RUNNERS) || isInterpreter(word));
	if (r < 0) return undefined;
	const name = basename(w[r].text);
	if (Object.hasOwn(SHELLS, name)) return shellArguments(w, r).stdin ? { kind: "shell" } : undefined;
	if (name === "xargs") return { kind: "shell" };
	if (name === "sudo") {
		let i = r + 1;
		let login = false;
		for (; i < w.length && isOption(w[i]); i++) {
			const text = w[i].text;
			if (text === "--shell" || text === "--login" || /^-[A-Za-z]*[si]/.test(text)) login = true;
			if (SUDO_ARGUMENT_OPTIONS.includes(text)) i++;
		}
		if (i >= w.length) return login ? { kind: "shell" } : undefined;
		return stdinRunner(w.slice(i), depth);
	}
	if (name === "su") {
		const command = w
			.slice(r + 1)
			.some((word) => word.text === "-c" || word.text === "--command" || word.text.startsWith("--command="));
		return command ? undefined : { kind: "shell" };
	}
	if (name === "ssh") {
		const remote = sshRemote(w, r) ?? [];
		if (remote.length === 0) return { kind: "shell" };
		if (depth + 1 > MAX_DEPTH) return undefined;
		const pipelines = parseShell(joined(remote));
		const runs = pipelines?.some((pipeline) =>
			pipeline.some((command) => stdinRunner(command.words.slice(commandStart(command)), depth + 1) !== undefined),
		);
		return runs ? { kind: "shell" } : undefined;
	}
	if (codeOption(w, r) >= 0) return undefined;
	const operand = w.slice(r + 1).find((word) => word.text === "-" || !word.text.startsWith("-"));
	return operand === undefined || operand.text === "-" ? { kind: "code", language: languageOf(w[r]) } : undefined;
}

// What a heredoc on `pipeline[i]` feeds: the first command from `i` on that runs its stdin decides, else plain data.
function heredocKind(pipeline: ShellPipeline, i: number, depth: number): Runner | { kind: "data" } {
	for (const command of pipeline.slice(i)) {
		const runner = stdinRunner(command.words.slice(commandStart(command)), depth);
		if (runner) return runner;
	}
	return { kind: "data" };
}

// A `.`/`source` whose stdout is discarded, with stderr sent after it or discarded too.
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

// The wrappers a command word may sit behind, and the CLIs that show a stored credential.
const SUDO_ARGUMENT_OPTIONS = ["-u", "-g", "-C", "-D", "-h", "-p", "-r", "-t", "-U"];
const TIMEOUT_ARGUMENT_OPTIONS = ["-s", "-k", "--signal", "--kill-after"];
const ENV_ARGUMENT_OPTIONS = ["-u", "--unset", "-C", "--chdir"];
const ENV_OPTIONS = ["-i", "-0", "--null", "--ignore-environment", "-", "--"];
const PRINTENV_OPTIONS = ["-0", "--null"];
const GREP_COUNTERS = names(["grep", "egrep", "fgrep", "rg"]);
const QUIET_LONG = ["--quiet", "--silent", "--count", "--count-matches", "--files-with-matches", "--files-without-match"];

// The index in `w` of the word the command runs once `sudo`, `command`, `builtin`, `exec`, `nohup`, `time`, `nice`,
// `timeout` and `env` are stripped, with the `HOME` an `env` wrapper gives it and whether an `env` wrapper ran out of
// words (bare `env`). `command -v`/`-V` is a lookup, not a wrapper.
function commandWord(w: ShellWord[]): { index: number; home: string | undefined; bareEnv: boolean } {
	let i = 0;
	let home: string | undefined;
	let bareEnv = false;
	const at = (name: string) => i < w.length && wordIs(w[i], { [name]: true });
	while (i < w.length) {
		if (at("sudo")) {
			for (i++; i < w.length && isOption(w[i]); i++) if (SUDO_ARGUMENT_OPTIONS.includes(w[i].text)) i++;
		} else if (at("command")) {
			if (i + 1 < w.length && (w[i + 1].text === "-v" || w[i + 1].text === "-V")) break;
			i++;
			if (i < w.length && w[i].text === "-p") i++;
		} else if (at("builtin") || at("exec") || at("nohup") || at("time")) i++;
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
				else if (w[i].text === "-S" || w[i].text === "--split-string") {
					i++;
					break;
				} else if (!ENV_OPTIONS.includes(w[i].text) && !/^--(?:unset|chdir)=/.test(w[i].text)) break;
			}
			if (i >= w.length) bareEnv = true;
		} else break;
	}
	return { index: Math.min(i, w.length), home, bareEnv };
}

// The CLI shape `w` runs, with the `HOME` an `env` wrapper gives it.
function cliShape(w: ShellWord[]): { name: string; home: string | undefined } | undefined {
	const { index, home, bareEnv } = commandWord(w);
	if (bareEnv) return { name: "env", home };
	const rest = w.slice(index);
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
	return home !== undefined && scratchHome(home);
}

// `$(mktemp …)` with plain option, path and template arguments, and a plain path after it.
const MKTEMP_HOME = /^\$\(\s*mktemp(?:\s+[\w.\/=+-]+)*\s*\)(?:\/[\w.+-]+)*\/?$/;

// Whether `value` is shown not to be the user's home directory: a fresh `$(mktemp …)` directory, or a literal absolute
// path that does not resolve to the home directory.
function scratchHome(value: string): boolean {
	if (MKTEMP_HOME.test(value) && !value.includes("..")) return true;
	if (!value.startsWith("/") || /[$`~]/.test(value)) return false;
	const real = (path: string) => {
		try {
			return realpathSync(path);
		} catch {
			return resolve(path);
		}
	};
	return real(value) !== real(homedir());
}

function substitutionsPrint(raw: string, scan: Scan): Hit | undefined {
	for (const script of substitutionScripts(raw)) {
		const hit = shellPrints(script, { ...scan, isolated: false, depth: scan.depth + 1 });
		if (hit) return hit;
	}
	return undefined;
}

const fileHit = (name: string | undefined): Hit | undefined => (name === undefined ? undefined : { kind: "file", name });

// Whether raw shell text expands anything: a `$` or backtick outside single quotes.
function expands(raw: string): boolean {
	let double = false;
	for (let i = 0; i < raw.length; i++) {
		const c = raw[i];
		if (c === "\\") i++;
		else if (c === '"') double = !double;
		else if (c === "'" && !double) {
			const close = raw.indexOf("'", i + 1);
			if (close < 0) return true;
			i = close;
		} else if (c === "$" || c === "`") return true;
	}
	return false;
}

// Whether a command never runs what it reads or a file it is given: no command word, or an unquoted inert name
// without a path.
function inertCommand(command: ShellCommand): boolean {
	const w = command.words.slice(commandStart(command));
	const e = commandWord(w).index;
	return e >= w.length || (!w[e].quoted && !w[e].text.includes("/") && Object.hasOwn(INERT_COMMANDS, w[e].text));
}

// Whether a command writes a file or saves text a later command can read back: an output redirect to anything but
// /dev/null or another descriptor, a `tee` with a file operand, interpreter code, `printf -v`, a git or gh message.
function writesFile(command: ShellCommand): boolean {
	const output = command.redirects.some(
		(r) =>
			/^(?:>|>>|>\||&>|&>>|<>|>&)$/.test(r.op) && r.target.text !== "/dev/null" && !/^(?:\d+-?|-)$/.test(r.target.text),
	);
	if (output) return true;
	const w = command.words.slice(commandStart(command));
	const e = commandWord(w).index;
	if (e < w.length && wordIs(w[e], { tee: true }) && w.slice(e + 1).some((word) => !isOption(word))) return true;
	if (e < w.length && savesText(w, e)) return true;
	return w.some(isInterpreter);
}

// Whether the command at `e` saves text where a later command can read it back: `printf -v`, a git commit, tag,
// notes, stash or merge message, a gh title or body.
function savesText(w: ShellWord[], e: number): boolean {
	const name = basename(w[e].text);
	if (name === "printf") return w.slice(e + 1).some((word) => word.text.startsWith("-v"));
	return (name === "git" || name === "gh") && proseWords(w, e).length > 0;
}

// The standard system directories: a `PATH` made only of them reaches no program a default `PATH` cannot.
const SYSTEM_DIRECTORIES = ["/usr/local/sbin", "/usr/local/bin", "/usr/sbin", "/usr/bin", "/sbin", "/bin"];
// The builtins that run the builtin named after them.
const BUILTIN_WRAPPERS = names(["builtin", "command"]);

// Whether the command redefines what a command name runs: a function definition (`name()`, `name ( )`, `function`),
// `alias`, `hash`, `enable -f`, or a word that sets `PATH` (a prefix, a plain assignment, or an argument of `export`,
// `declare`, `env` or another command) to anything but standard system directories. Builtin names and `PATH` words
// are read on their unquoted text: quoting or escaping them does not stop bash running them.
function redefinesCommand(command: ShellCommand): boolean {
	for (const word of command.words) {
		const path = /^PATH(\+?)=(.*)$/s.exec(word.text);
		if (path && (path[1] === "+" || !path[2].split(":").every((dir) => SYSTEM_DIRECTORIES.includes(dir)))) return true;
	}
	const w = command.words.slice(commandStart(command));
	if (w.length > 0 && !w[0].quoted && w[0].text === "function") return true;
	if (w.slice(0, 2).some((word) => !word.quoted && (word.text.includes("()") || word.raw.endsWith("(")))) return true;
	const e = commandWord(w).index;
	let k = e;
	while (k < w.length && (Object.hasOwn(BUILTIN_WRAPPERS, basename(w[k].text)) || (k > e && isOption(w[k])))) k++;
	if (k >= w.length) return false;
	const name = basename(w[k].text);
	if (name === "alias" || name === "hash") return true;
	return name === "enable" && w.slice(k + 1).some((word) => /^-[a-z]*f/.test(word.text));
}

// Whether `pipeline[i]` can run text generated while it runs: it redefines a command name; it reads a pipe and is
// not inert; a process substitution; a bare `exec` with a redirect; a here-string into a command that runs its
// stdin; an expansion in a word it runs as code (its command word, a `-c` script, an `ssh` remote command, `eval`
// arguments, interpreter code) or in an unquoted heredoc fed to a runner.
function commandGenerates(pipeline: ShellPipeline, i: number, depth: number): boolean {
	const command = pipeline[i];
	const w = command.words.slice(commandStart(command));
	const e = commandWord(w).index;
	if (redefinesCommand(command)) return true;
	if ([...command.words, ...command.redirects.map((r) => r.target)].some((word) => /[<>]\(/.test(word.raw))) return true;
	if (command.piped && !inertCommand(command)) return true;
	if (e >= w.length && w.some((word) => wordIs(word, { exec: true })) && command.redirects.length > 0) return true;
	const stdin = stdinRunner(w, depth);
	if (stdin && command.redirects.some((r) => r.op === "<<<")) return true;
	const code: ShellWord[] = e < w.length ? [w[e]] : [];
	const shell = w.findIndex((word) => wordIs(word, SHELLS));
	const script = shell >= 0 ? shellArguments(w, shell).script : undefined;
	if (script) code.push(script);
	const ssh = w.findIndex((word) => wordIs(word, SSH));
	if (ssh >= 0) code.push(...(sshRemote(w, ssh) ?? []));
	if (e < w.length && wordIs(w[e], { eval: true })) code.push(...w.slice(e + 1));
	const interpreter = w.findIndex(isInterpreter);
	const option = interpreter >= 0 ? codeOption(w, interpreter) : -1;
	if (option >= 0 && option + 1 < w.length) code.push(w[option + 1]);
	if (code.some((word) => expands(word.raw))) return true;
	return (
		command.heredocs.some((heredoc) => !heredoc.quoted && /[$`]/.test(heredoc.body)) &&
		heredocKind(pipeline, i, depth).kind !== "data"
	);
}

// Whether the text writes a file and also runs another command that is not inert, which may run that file.
function writtenThenRun(generation: Generation): boolean {
	let writer = false;
	let inertWriter = false;
	let running = 0;
	for (const { writes, inert } of generation.commands) {
		writer ||= writes;
		inertWriter ||= writes && inert;
		if (!inert) running++;
	}
	return writer && (running >= 2 || (running === 1 && inertWriter));
}

// Whether a literal reads as a command rather than prose: text the lexer cannot read, a substitution, an input
// redirect, or a statement that starts with a reader, shell, interpreter or command-running word.
function literalRunsCommand(text: string): boolean {
	const pipelines = parseShell(text);
	if (pipelines === undefined || substitutionScripts(text).length > 0) return true;
	return pipelines.some((pipeline) =>
		pipeline.some((command) => {
			if (command.redirects.some((r) => r.op === "<" || r.op === "<>")) return true;
			const first = command.words[commandStart(command)];
			if (first === undefined) return false;
			const name = basename(first.text);
			return (
				Object.hasOwn(READERS, name) ||
				Object.hasOwn(SHELLS, name) ||
				INTERPRETER.test(name) ||
				Object.hasOwn(COMMAND_WORDS, name)
			);
		}),
	);
}

// Whether every other command in the source's innermost group only sets shell options or runs a command that shows
// no variable: no `$` or backtick, and no echo, printf, env or declaration builtin in front.
function loaderContext(source: ShellCommand, unit: Unit): boolean {
	const group = source.groups.at(-1) ?? 0;
	return unit.pipelines.every((pipeline) =>
		pipeline.every((command) => {
			if (command === source || (command.groups.at(-1) ?? 0) !== group) return true;
			const w = command.words.slice(commandStart(command));
			if (w.length > 0 && wordIs(w[0], { set: true })) {
				return w.slice(1).every((word, j) => {
					if (w[j].text === "-o") return word.text !== "xtrace" && word.text !== "verbose";
					return w[j].text === "+o" || /^\+/.test(word.text) || /^-[^xv]*$/.test(word.text);
				});
			}
			const targets = command.redirects.map((r) => r.target);
			if ([...command.words, ...targets].some((word) => ENV_DUMP.test(word.text))) return false;
			const raws = [
				...command.words.map((word) => word.raw),
				...command.redirects.map((r) => r.target.raw),
				...command.heredocs.filter((heredoc) => !heredoc.quoted).map((heredoc) => heredoc.body),
			];
			if (raws.some((raw) => /[$`]/.test(raw))) return false;
			return !w.slice(0, commandWord(w).index + 1).some((word) => wordIs(word, LOADER_BREAKERS));
		}),
	);
}

// Whether `cat` on the last command of its pipeline writes its stdin (a heredoc) to a file, not a device or a
// descriptor under /dev or /proc.
function catWritesFile(pipeline: ShellPipeline, i: number, scan: Scan): boolean {
	const command = pipeline[i];
	const w = command.words.slice(commandStart(command));
	if (i !== pipeline.length - 1 || w.length !== 1 || !wordIs(w[0], { cat: true })) return false;
	return command.redirects.some(
		(r) =>
			(((r.op === ">" || r.op === ">>" || r.op === ">|") && (r.fd === "" || r.fd === "1")) ||
				r.op === "&>" ||
				r.op === "&>>") &&
			!/\$\(|`|<\(|>\(/.test(r.target.raw) &&
			!/^\/(?:dev|proc)(?:\/|$)/.test(resolve(scan.cwd, expandVars(r.target.text, scan.vars))),
	);
}

// The message and prompt words of a prose command at `e`: every echo/printf argument, a git commit/tag/notes/stash/
// merge message, a gh title/body/notes/subject/message, a claude prompt.
function proseWords(w: ShellWord[], e: number): ShellWord[] {
	const name = basename(w[e].text);
	const after = w.slice(e + 1);
	const prose: ShellWord[] = [];
	if (Object.hasOwn(ECHOES, name)) return savesText(w, e) ? prose : after;
	if (name === "git") {
		let j = 0;
		while (j < after.length && after[j].text.startsWith("-")) j += after[j].text === "-C" || after[j].text === "-c" ? 2 : 1;
		if (j >= after.length || !Object.hasOwn(GIT_MESSAGE_COMMANDS, after[j].text)) return prose;
		for (let k = j + 1; k < after.length; k++) {
			const text = after[k].text;
			if (text.startsWith("--message=")) prose.push(after[k]);
			else if ((text === "--message" || /^-[A-Za-z]*m$/.test(text)) && k + 1 < after.length) prose.push(after[k + 1]);
		}
	} else if (name === "gh") {
		for (let k = 0; k < after.length; k++) {
			const text = after[k].text;
			if (GH_MESSAGE_PREFIXES.some((prefix) => text.startsWith(prefix))) prose.push(after[k]);
			else if (GH_MESSAGE_OPTIONS.includes(text) && k + 1 < after.length) prose.push(after[k + 1]);
		}
	} else if (name === "claude") {
		const print = after.findIndex((word) => word.text === "-p" || word.text === "--print");
		const prompt =
			print >= 0 && print + 1 < after.length && !isOption(after[print + 1])
				? after[print + 1]
				: after.find((word) => !isOption(word));
		if (prompt) prose.push(prompt);
	}
	return prose;
}

function commandPrints(pipeline: ShellPipeline, i: number, scan: Scan, unit: Unit): Hit | undefined {
	const command = pipeline[i];
	const isolated = scan.isolated || command.groups.length > 0;
	const nested = (text: string, nestedIsolated: boolean) =>
		shellPrints(text, { ...scan, isolated: nestedIsolated, depth: scan.depth + 1 });
	const code = (text: string, language: "py" | "js") => codePrints(text, language, { ...scan, depth: scan.depth + 1 });
	const runs = (runner: Runner, text: string) =>
		runner.kind === "shell" ? nested(text, true) : code(text, runner.language);
	const candidate = (word: ShellWord) => fileHit(candidateName(word.text, scan.cwd, scan.vars));
	const clear = (span: Span) => unit.cleared.push({ start: span.start, end: span.end });
	const w = command.words.slice(commandStart(command));
	const e = commandWord(w).index;
	const effective = (list: Record<string, true>) => e < w.length && wordIs(w[e], list);

	for (const raw of [...command.words.map((word) => word.raw), ...command.redirects.map((r) => r.target.raw)]) {
		const hit = substitutionsPrint(raw, scan);
		if (hit) return hit;
	}
	const shape = cliShape(w);
	if (shape && !cliExempt(pipeline, i, shape, scan)) return { kind: "cli", name: shape.name };
	for (const redirect of command.redirects) {
		if (redirect.op !== "<" && redirect.op !== "<>") continue;
		const hit = candidate(redirect.target);
		if (hit) return hit;
	}

	// The loader idiom: a quiet source in its own shell, next to commands that show no variable.
	if (e + 1 < w.length && effective({ ".": true, source: true })) {
		const hit = candidate(w[e + 1]);
		if (hit) {
			if (!(isolated && quietStdout(command) && loaderContext(command, unit))) return hit;
			clear(w[e + 1]);
		}
	}

	const runner = w.findIndex((word) => wordIs(word, SHELLS));
	if (runner >= 0) {
		const { script, operands } = shellArguments(w, runner);
		if (script) {
			const hit = nested(script.text, true) ?? operands.map(candidate).find((found) => found !== undefined);
			if (hit) return hit;
			if (runner === e) clear(script);
		}
	}

	const ssh = w.findIndex((word) => wordIs(word, SSH));
	if (ssh >= 0) {
		const remote = sshRemote(w, ssh) ?? [];
		if (remote.length > 0) {
			const hit = nested(joined(remote), true);
			if (hit) return hit;
			if (ssh === e) for (const word of remote) clear(word);
		}
	}

	if (effective({ eval: true })) {
		const args = w.slice(e + 1);
		const hit = nested(joined(args), false);
		if (hit) return hit;
		for (const word of args) clear(word);
	}

	const interpreter = w.findIndex(isInterpreter);
	if (interpreter >= 0) {
		const option = codeOption(w, interpreter);
		if (option >= 0 && option + 1 < w.length) {
			const hit =
				code(w[option + 1].text, languageOf(w[interpreter])) ??
				w
					.slice(option + 2)
					.map(candidate)
					.find((found) => found !== undefined);
			if (hit) return hit;
			if (interpreter === e) clear(w[option + 1]);
		}
	}

	const stdin = stdinRunner(w, scan.depth);
	for (const redirect of command.redirects) {
		if (redirect.op !== "<<<" || stdin === undefined) continue;
		const hit = runs(stdin, redirect.target.text);
		if (hit) return hit;
		clear(redirect.target);
	}

	const next = pipeline[i + 1];
	const fed = next && effective(ECHOES) ? stdinRunner(next.words.slice(commandStart(next)), scan.depth) : undefined;
	if (fed) {
		let args = w.slice(e + 1);
		if (basename(w[e].text) === "echo") {
			const flags = args.findIndex((word) => !/^-[neE]+$/.test(word.text));
			args = flags < 0 ? [] : args.slice(flags);
		}
		const hit = runs(fed, joined(args));
		if (hit) return hit;
	}

	for (const heredoc of command.heredocs) {
		const kind = heredocKind(pipeline, i, scan.depth);
		if (kind.kind === "data") {
			const hit = heredoc.quoted ? undefined : substitutionsPrint(heredoc.body, scan);
			if (hit) return hit;
			if (catWritesFile(pipeline, i, scan)) clear(heredoc);
			continue;
		}
		const hit = runs(kind, heredoc.body);
		if (hit) return hit;
		clear(heredoc);
	}

	const hit = readerPrints(w, e, scan, clear);
	if (hit) return hit;

	if (e < w.length) {
		for (const word of proseWords(w, e)) {
			const literal = word.text.startsWith("--") ? word.text.slice(word.text.indexOf("=") + 1) : word.text;
			if (word.quoted && /\s/.test(word.text) && !literalRunsCommand(literal)) clear(word);
		}
	}
	return undefined;
}

// A credentials word after the first reader in `w`, outside that reader's pattern/program; sed and awk programs are
// also scanned for file names they read themselves (`getline < ".env"`, `r .env`). When the reader is the command
// word, its search patterns and its jq/yq program (unless it loads a file) are cleared.
function readerPrints(w: ShellWord[], e: number, scan: Scan, clear: (span: Span) => void): Hit | undefined {
	const { cwd } = scan;
	const k = w.findIndex((word) => wordIs(word, READERS));
	if (k < 0) return undefined;
	const reader = basename(w[k].text);
	const table = READER_TABLES[reader];
	let exempt = new Set<number>();
	if (table) exempt = tableExempt(w, k, table);
	else if (Object.hasOwn(SED_READERS, reader) || Object.hasOwn(AWK_READERS, reader)) {
		exempt = programExempt(w, k);
		for (const later of w.slice(k + 1)) {
			for (const match of later.text.matchAll(PATH_WORD)) {
				const word = match[0].replace(/[.,:]+$/, "");
				if (word === "") continue;
				const absolute = resolve(cwd, expandWord(word));
				if (isCredentialsFile(absolute)) return { kind: "file", name: basename(absolute) };
			}
		}
	}
	for (let j = k + 1; j < w.length; j++) {
		if (exempt.has(j)) continue;
		const hit = fileHit(candidateName(w[j].text, cwd, scan.vars));
		if (hit) return hit;
	}
	if (k !== e) return undefined;
	for (const j of exempt) {
		const pattern = Object.hasOwn(GREP_READERS, reader);
		if (pattern || (Object.hasOwn(JQ_READERS, reader) && !PROGRAM_LOADS.test(w[j].text))) clear(w[j]);
	}
	return undefined;
}

function shellPrints(text: string, scan: Scan): Hit | undefined {
	const pipelines = scan.depth > MAX_DEPTH ? undefined : parseShell(text);
	if (pipelines === undefined) {
		scan.generation.runs = true;
		return fileHit(legacyPrintedFile(text, scan.cwd, true));
	}
	const unit: Unit = { pipelines, cleared: [] };
	const covered: Span[] = [];
	for (const pipeline of pipelines) {
		for (let i = 0; i < pipeline.length; i++) {
			const command = pipeline[i];
			if (commandGenerates(pipeline, i, scan.depth)) scan.generation.runs = true;
			scan.generation.commands.push({ writes: writesFile(command), inert: inertCommand(command) });
			covered.push(...command.words, ...command.redirects.map((r) => r.target), ...command.heredocs);
			const hit = commandPrints(pipeline, i, scan, unit);
			if (hit) return hit;
			recordAssignments(command, scan.vars);
		}
	}
	// Text that can run what it generates is judged by the text scan whole, with no clearance.
	if (scan.generation.runs || writtenThenRun(scan.generation)) {
		scan.generation.runs = true;
		return fileHit(legacyPrintedFile(text, scan.cwd, true));
	}
	// A name outside every word, redirect target and heredoc body sits in a comment: bash never runs it.
	return fileHit(
		legacyPrintedFile(text, scan.cwd, true, (offset) => !inside(covered, offset) || inside(unit.cleared, offset)),
	);
}

// eval: code is judged by its string literals and comments. `start`/`end` cover the whole literal, quotes included.
// `holdsCode`: a template literal with `${…}` or a Python f-string with `{…}`, whose expressions are code.
type Literal = Span & { text: string; shellExec: boolean; holdsCode: boolean };

const SHELL_EXEC_CALL =
	/(?:^|[^\w$])(?:sh|system|popen|getoutput|getstatusoutput|check_output|check_call|call|run|Popen|exec|execSync|spawnSync|execFileSync|spawn)\($/;
const SHELL_TAG = /(?:\$|(?:^|[^\w$])sh)$/;
// Code that runs a command, or reaches one by a name it builds, outside literals and comments.
const RUN_NAMES =
	/(?:^|[^\w$])(?:sh|bash|zsh|system|popen\w*|Popen|getoutput|getstatusoutput|check_output|check_call|call|run|exec\w*|spawn\w*|posix_spawn\w*|fork\w*|startfile|create_subprocess_\w+|eval|Function|Command|getattr|__getattribute__|attrgetter|methodcaller|getmembers|globals|vars|__import__|import_module|__builtins__|__dict__|constructor|getBuiltinModule|binding|globalThis|Worker|\$)(?![\w$])/;
// Modules that run commands, named anywhere in the code.
const RUN_MODULES = /\b(?:subprocess|child_process|pty|multiprocessing|ctypes|importlib)\b/;
// Modules that run code they are given, named by a Python import statement or by a whole literal (`require('vm')`,
// `import('node:vm')`, `__import__('runpy')`).
const CODE_RUNNERS = "code|codeop|timeit|doctest|runpy|vm|worker_threads";
const CODE_RUNNER_IMPORT = new RegExp(
	`(?:^|[;\\n])[ \\t]*(?:from[ \\t]+(?:${CODE_RUNNERS})\\b|import[ \\t][^;\\n]*\\b(?:${CODE_RUNNERS})\\b)`,
);
const CODE_RUNNER_LITERAL = new RegExp(`^(?:node:)?(?:${CODE_RUNNERS})$`);
// What may stand right before and right after a standalone value, past spaces and tabs: an assignment, a call or a
// container around it, a statement end, a comment, a line end or the code's end.
const VALUE_BEFORE = "=(,[{:;\n";
const VALUE_AFTER = ",)]};:\n#";

// Whether the literal at [start, end) is a standalone value: no operator, method, subscript or other literal touches it.
function standaloneValue(code: string, start: number, end: number): boolean {
	let before = start - 1;
	while (before >= 0 && (code[before] === " " || code[before] === "\t")) before--;
	let after = end;
	while (after < code.length && (code[after] === " " || code[after] === "\t")) after++;
	const opens = before < 0 || VALUE_BEFORE.includes(code[before]);
	const closes = after >= code.length || VALUE_AFTER.includes(code[after]) || code.startsWith("//", after);
	return opens && closes;
}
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

// The string literals of `code`, in order, and the comments it skips (a line comment ends before its newline);
// undefined when a literal or comment never closes.
function codeLiterals(code: string, language: "py" | "js"): { literals: Literal[]; comments: Span[] } | undefined {
	const literals: Literal[] = [];
	const comments: Span[] = [];
	let i = 0;
	while (i < code.length) {
		const c = code[i];
		if ((language === "py" && c === "#") || (language === "js" && c === "/" && code[i + 1] === "/")) {
			const newline = code.indexOf("\n", i);
			const end = newline === -1 ? code.length : newline;
			comments.push({ start: i, end });
			i = end;
			continue;
		}
		if (language === "js" && c === "/" && code[i + 1] === "*") {
			const close = code.indexOf("*/", i + 2);
			if (close === -1) return undefined;
			comments.push({ start: i, end: close + 2 });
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
			holdsCode: template ? body.includes("${") : /[fF]/.test(code.slice(start, i)) && body.includes("{"),
		});
		i = close + delimiter.length;
	}
	return { literals, comments };
}

// `code` with every span (in order, disjoint) blanked to spaces, newlines kept, offsets unchanged.
function blanked(code: string, spans: Span[]): string {
	let out = "";
	let at = 0;
	for (const span of [...spans].sort((a, b) => a.start - b.start)) {
		out += code.slice(at, span.start) + code.slice(span.start, span.end).replace(/[^\n]/g, " ");
		at = span.end;
	}
	return out + code.slice(at);
}

// Interpreter or eval code. Code that runs a command (a run call, a module that runs commands, a name built at run
// time) or that the tokenizer cannot read is judged by the text scan whole. Otherwise a credentials name is cleared
// only inside a comment, or inside a literal with a space that is a standalone value on lines with no read call
// (not an operand of `+`, `%`, a method, a subscript or another literal); a command literal is also judged as shell.
// A path literal read by the code on its line is a hit.
function codePrints(code: string, language: "py" | "js", scan: Scan): Hit | undefined {
	const tokens = scan.depth > MAX_DEPTH ? undefined : codeLiterals(code, language);
	if (tokens === undefined) {
		scan.generation.runs = true;
		return fileHit(legacyPrintedFile(code, scan.cwd, false));
	}
	const bare = blanked(code, [...tokens.literals.filter((literal) => !literal.holdsCode), ...tokens.comments]);
	const codeRunner =
		CODE_RUNNER_IMPORT.test(bare) || tokens.literals.some((literal) => CODE_RUNNER_LITERAL.test(literal.text));
	if (RUN_NAMES.test(bare) || RUN_MODULES.test(code) || codeRunner) {
		scan.generation.runs = true;
	}
	const nested = (text: string, generation: Generation) =>
		shellPrints(text, { ...scan, isolated: false, depth: scan.depth + 1, generation });
	const lines = (literal: Literal) => {
		const lineStart = bare.lastIndexOf("\n", literal.start - 1) + 1;
		const lineEnd = bare.indexOf("\n", literal.end);
		return bare.slice(lineStart, lineEnd === -1 ? bare.length : lineEnd);
	};
	const cleared: Span[] = [];
	for (const literal of tokens.literals) {
		if (literal.shellExec) {
			const hit = nested(literal.text, scan.generation);
			if (hit) return hit;
		} else if (/\s/.test(literal.text)) {
			// A literal no run call takes is judged on its own: what it would generate marks nothing else.
			if (literalRunsCommand(literal.text)) {
				const hit = nested(literal.text, { runs: false, commands: [] });
				if (hit) return hit;
			}
			if (standaloneValue(code, literal.start, literal.end) && !READ_CALL.test(lines(literal))) cleared.push(literal);
		} else {
			const name = candidateName(literal.text, scan.cwd, scan.vars);
			if (name === undefined) continue;
			const lineStart = code.lastIndexOf("\n", literal.start - 1) + 1;
			const lineEnd = code.indexOf("\n", literal.end);
			if (
				READER_WORD.test(code.slice(lineStart, literal.start)) ||
				READ_CALL.test(code.slice(lineStart, lineEnd === -1 ? code.length : lineEnd))
			) {
				return { kind: "file", name };
			}
		}
	}
	if (scan.generation.runs) return fileHit(legacyPrintedFile(code, scan.cwd, false));
	return fileHit(
		legacyPrintedFile(code, scan.cwd, false, (offset) => inside(tokens.comments, offset) || inside(cleared, offset)),
	);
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
			const generation = { runs: false, commands: [] };
			hit = shellPrints(input.command, { cwd: shellCwd, isolated: false, depth: 0, vars: new Map(), generation });
		} else if (event.toolName === "eval" && typeof input.code === "string") {
			const language = input.language === "js" ? "js" : "py";
			const generation = { runs: false, commands: [] };
			hit = codePrints(input.code, language, { cwd, isolated: false, depth: 0, vars: new Map(), generation });
		}

		if (hit !== undefined) return refusal(event.toolName, hit);
	});
}
