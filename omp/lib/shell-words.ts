// How a Flow guard reads bash text: commands, words, redirects and heredocs, shared by the guards that must see what a
// command line runs instead of matching regexes over its raw text. One left-to-right pass, linear in the input.
// Words keep expansions verbatim (`$NAME`, `${…}`, `$(…)`, `` `…` ``, `<(…)`, `$((…))`): nothing is expanded, so a
// caller that cares what a substitution runs reads it with `substitutionScripts` and parses that script in turn.

export type ShellWord = { text: string; raw: string; quoted: boolean };
export type ShellRedirect = { fd: string; op: string; target: ShellWord };
export type ShellHeredoc = { delimiter: string; quoted: boolean; body: string };
export type ShellCommand = { words: ShellWord[]; redirects: ShellRedirect[]; heredocs: ShellHeredoc[]; subshell: number };
export type ShellPipeline = ShellCommand[];

// Words dropped while they lead a command: they shape control flow but run nothing themselves.
const RESERVED: Record<string, true> = {
	"!": true,
	"{": true,
	"}": true,
	if: true,
	then: true,
	else: true,
	elif: true,
	fi: true,
	do: true,
	done: true,
	while: true,
	until: true,
	time: true,
	esac: true,
};
const SEPARATORS = [";;&", ";;", ";&", ";", "&&", "||", "&"];
const PIPES = ["|&", "|"];
// Longest match first; `&>`/`&>>` come before `&` is read as a separator.
const REDIRECTS = ["<<<", "<<-", "&>>", "<<", "&>", ">>", ">|", "<>", "<&", ">&", "<", ">"];

class Unreadable extends Error {}

const fail = (): never => {
	throw new Unreadable();
};

const isBlank = (c: string) => c === " " || c === "\t";

const startsAt = (text: string, i: number, options: string[]) => options.find((option) => text.startsWith(option, i));

// From just inside an opener, the index just past its matching closer, honouring nested quotes, substitutions and
// backslashes; -1 when the text ends first.
function skipBalanced(text: string, i: number, open: string, close: string): number {
	let depth = 1;
	while (i < text.length) {
		const c = text[i];
		if (c === "\\") i += 2;
		else if (c === "'") {
			const end = text.indexOf("'", i + 1);
			if (end < 0) return -1;
			i = end + 1;
		} else if (c === '"') i = skipDouble(text, i + 1);
		else if (c === "`") i = skipBacktick(text, i + 1);
		else if (c === "$" && text[i + 1] === "(") i = skipBalanced(text, i + 2, "(", ")");
		else if (c === "$" && text[i + 1] === "{") i = skipBalanced(text, i + 2, "{", "}");
		else {
			if (c === open) depth++;
			else if (c === close && --depth === 0) return i + 1;
			i++;
		}
		if (i < 0) return -1;
	}
	return -1;
}

function skipDouble(text: string, i: number): number {
	while (i < text.length) {
		const c = text[i];
		if (c === "\\") i += 2;
		else if (c === '"') return i + 1;
		else if (c === "`") i = skipBacktick(text, i + 1);
		else if (c === "$" && text[i + 1] === "(") i = skipBalanced(text, i + 2, "(", ")");
		else if (c === "$" && text[i + 1] === "{") i = skipBalanced(text, i + 2, "{", "}");
		else i++;
		if (i < 0) return -1;
	}
	return -1;
}

function skipBacktick(text: string, i: number): number {
	while (i < text.length) {
		if (text[i] === "\\") i += 2;
		else if (text[i] === "`") return i + 1;
		else i++;
	}
	return -1;
}

// The substitution starting at `i` (`$(`, `${`, a backtick, `<(` or `>(`), or -1 when none starts there.
function substitutionEnd(text: string, i: number): number {
	const c = text[i];
	const next = text[i + 1];
	let end = -1;
	if (c === "`") end = skipBacktick(text, i + 1);
	else if ((c === "$" || c === "<" || c === ">") && next === "(") end = skipBalanced(text, i + 2, "(", ")");
	else if (c === "$" && next === "{") end = skipBalanced(text, i + 2, "{", "}");
	else return -1;
	return end < 0 ? fail() : end;
}

const ANSI_ESCAPES: Record<string, string> = { n: "\n", t: "\t", "\\": "\\", "'": "'", '"': '"' };

// Reads one word at `i`, which must not be a blank or an operator start other than `<(`/`>(`.
function readWord(text: string, i: number): { word: ShellWord; end: number } {
	const start = i;
	let value = "";
	let quoted = false;
	let parens = 0;
	while (i < text.length) {
		const c = text[i];
		const next = text[i + 1];
		if (isBlank(c) || c === "\n" || c === ";" || c === "&" || c === "|") break;
		if ((c === "<" || c === ">") && !(i === start && next === "(")) break;
		if (c === ")") {
			if (parens === 0) break;
			parens--;
			value += c;
			i++;
		} else if (c === "(") {
			parens++;
			value += c;
			i++;
		} else if (c === "\\") {
			if (next === "\n") i += 2;
			else if (next === undefined) {
				value += c;
				i++;
			} else {
				value += next;
				quoted = true;
				i += 2;
			}
		} else if (c === "'") {
			const end = text.indexOf("'", i + 1);
			if (end < 0) fail();
			value += text.slice(i + 1, end);
			quoted = true;
			i = end + 1;
		} else if (c === "$" && next === "'") {
			quoted = true;
			i += 2;
			for (;;) {
				if (i >= text.length) fail();
				const d = text[i];
				if (d === "'") break;
				if (d === "\\" && i + 1 < text.length) {
					value += ANSI_ESCAPES[text[i + 1]] ?? text[i + 1];
					i += 2;
				} else {
					value += d;
					i++;
				}
			}
			i++;
		} else if (c === '"' || (c === "$" && next === '"')) {
			quoted = true;
			i += c === "$" ? 2 : 1;
			for (;;) {
				if (i >= text.length) fail();
				const d = text[i];
				if (d === '"') break;
				const sub = d === "<" || d === ">" ? -1 : substitutionEnd(text, i);
				if (sub >= 0) {
					value += text.slice(i, sub);
					i = sub;
				} else if (d === "\\" && i + 1 < text.length) {
					const e = text[i + 1];
					if (e === "\n") i += 2;
					else if (e === "$" || e === "`" || e === '"' || e === "\\") {
						value += e;
						i += 2;
					} else {
						value += d;
						i++;
					}
				} else {
					value += d;
					i++;
				}
			}
			i++;
		} else {
			const sub = c === "<" || c === ">" || c === "$" || c === "`" ? substitutionEnd(text, i) : -1;
			if (sub >= 0) {
				value += text.slice(i, sub);
				i = sub;
			} else {
				value += c;
				i++;
			}
		}
	}
	return { word: { text: value, raw: text.slice(start, i), quoted }, end: i };
}

// Skips blanks and line continuations between words.
function skipSpace(text: string, i: number): number {
	for (;;) {
		if (isBlank(text[i])) i++;
		else if (text[i] === "\\" && text[i + 1] === "\n") i += 2;
		else return i;
	}
}

const startsWord = (text: string, i: number) => {
	const c = text[i];
	if (c === undefined || c === "\n" || c === ";" || c === "&" || c === "|" || c === ")") return false;
	if (c === "<" || c === ">") return text[i + 1] === "(";
	return true;
};

type PendingHeredoc = { heredoc: ShellHeredoc; strip: boolean };

// Reads the pending heredoc bodies from line start `i`; returns the index after the last delimiter line.
function readBodies(text: string, i: number, pending: PendingHeredoc[]): number {
	for (const { heredoc, strip } of pending) {
		const bodyStart = i;
		let body = "";
		let found = false;
		while (i < text.length) {
			const newline = text.indexOf("\n", i);
			const lineEnd = newline < 0 ? text.length : newline;
			let line = text.slice(i, lineEnd);
			if (strip) line = line.replace(/^\t+/, "");
			i = newline < 0 ? text.length : newline + 1;
			if (line === heredoc.delimiter) {
				found = true;
				break;
			}
			body += newline < 0 ? line : `${line}\n`;
		}
		heredoc.body = found ? body : text.slice(bodyStart);
	}
	pending.length = 0;
	return i;
}

export function parseShell(text: string): ShellPipeline[] | undefined {
	const pipelines: ShellPipeline[] = [];
	let pipeline: ShellPipeline = [];
	let depth = 0;
	const fresh = (): ShellCommand => ({ words: [], redirects: [], heredocs: [], subshell: depth });
	let command = fresh();
	const pending: PendingHeredoc[] = [];
	// A newline right after a pipe continues the pipeline instead of ending it.
	let afterPipe = false;
	const isEmpty = (c: ShellCommand) => c.words.length === 0 && c.redirects.length === 0 && c.heredocs.length === 0;
	const endCommand = () => {
		if (!isEmpty(command)) pipeline.push(command);
		command = fresh();
	};
	const endPipeline = () => {
		endCommand();
		if (pipeline.length > 0) pipelines.push(pipeline);
		pipeline = [];
		afterPipe = false;
	};
	try {
		let i = 0;
		while (i < text.length) {
			i = skipSpace(text, i);
			if (i >= text.length) break;
			const c = text[i];
			if (c === "\n") {
				i = readBodies(text, i + 1, pending);
				if (!afterPipe) endPipeline();
				continue;
			}
			if (c === "#") {
				const newline = text.indexOf("\n", i);
				i = newline < 0 ? text.length : newline;
				continue;
			}
			if (c === "(" && isEmpty(command)) {
				depth++;
				command.subshell = depth;
				i++;
				continue;
			}
			if (c === ")") {
				endPipeline();
				if (depth > 0) depth--;
				command.subshell = depth;
				i++;
				continue;
			}
			let fd = "";
			if (startsWord(text, i)) {
				const { word, end } = readWord(text, i);
				i = end;
				const op = (text[i] === "<" || text[i] === ">") && text[i + 1] !== "(" ? startsAt(text, i, REDIRECTS) : undefined;
				if (op && /^[0-9]+$/.test(word.raw)) fd = word.raw;
				else {
					if (!(command.words.length === 0 && !word.quoted && RESERVED[word.text])) command.words.push(word);
					afterPipe = false;
					continue;
				}
			}
			const op = startsAt(text, i, REDIRECTS);
			if (op) {
				i = skipSpace(text, i + op.length);
				if (!startsWord(text, i)) fail();
				const { word, end } = readWord(text, i);
				i = end;
				if (op === "<<" || op === "<<-") {
					const heredoc = { delimiter: word.text, quoted: word.quoted, body: "" };
					command.heredocs.push(heredoc);
					pending.push({ heredoc, strip: op === "<<-" });
				} else command.redirects.push({ fd, op, target: word });
				afterPipe = false;
				continue;
			}
			const separator = startsAt(text, i, SEPARATORS);
			if (separator) {
				endPipeline();
				i += separator.length;
				continue;
			}
			const pipe = startsAt(text, i, PIPES);
			if (pipe) {
				endCommand();
				afterPipe = true;
				i += pipe.length;
				continue;
			}
			fail();
		}
		if (depth > 0) return undefined;
		endPipeline();
		return pipelines;
	} catch (error) {
		if (error instanceof Unreadable) return undefined;
		throw error;
	}
}

// Every outermost command substitution in `raw`, scanned without regard to quoting (a single-quoted `$(…)` counts
// too) so a caller that refuses on what a substitution reads never misses one. Arithmetic `$((…))` is not a script,
// but substitutions inside it are. An unterminated substitution yields the rest of `raw`.
export function substitutionScripts(raw: string): string[] {
	const scripts: string[] = [];
	let i = 0;
	while (i < raw.length) {
		const c = raw[i];
		if (c === "`") {
			const end = skipBacktick(raw, i + 1);
			if (end < 0) {
				scripts.push(raw.slice(i + 1));
				break;
			}
			scripts.push(raw.slice(i + 1, end - 1));
			i = end;
		} else if ((c === "$" || c === "<" || c === ">") && raw[i + 1] === "(") {
			const end = skipBalanced(raw, i + 2, "(", ")");
			if (end < 0) {
				scripts.push(raw.slice(i + 2));
				break;
			}
			if (c === "$" && raw[i + 2] === "(" && skipBalanced(raw, i + 3, "(", ")") === end - 1) {
				scripts.push(...substitutionScripts(raw.slice(i + 3, end - 2)));
			} else scripts.push(raw.slice(i + 2, end - 1));
			i = end;
		} else i++;
	}
	return scripts;
}

const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*\+?=/;

export function assignmentOf(word: ShellWord): { name: string; value: string } | undefined {
	const match = ASSIGNMENT.exec(word.raw);
	if (!match) return undefined;
	return { name: match[0].replace(/\+?=$/, ""), value: word.text.slice(word.text.indexOf("=") + 1) };
}

export function commandStart(command: ShellCommand): number {
	const index = command.words.findIndex((word) => assignmentOf(word) === undefined);
	return index < 0 ? command.words.length : index;
}
