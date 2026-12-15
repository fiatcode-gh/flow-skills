/**
 * flow-skills — Claude Code flow-guard: the shell lexer the shell-text rules read a command through.
 *
 * `lexShellCommand` is v4.2.0's port of `src/tools/shell-tokenize.ts` of `@oh-my-pi/pi-coding-agent` 18.18.6: words
 * are quote- and escape-removed, and separators are runs of space, tab, `\n`, `;`, `&`, `|`, `(` and `)`. One superset
 * rule is added, because the guard refuses on what a command runs and OMP's lexer reads a substitution as part of a
 * word: a backtick outside single quotes is a separator, and inside double quotes a backtick or `$(` ends the quoted
 * word and double-quote mode and is read as a separator.
 */

/** One lexical piece of a shell command: a word, or the whitespace/operator run between words. */
export type ShellToken = { kind: "word"; raw: string; value: string } | { kind: "separator"; raw: string };

/**
 * Lex a command into words and separators with their source text: `value` is the quote/escape-removed word, `raw` its
 * verbatim spelling; separators are runs of spaces, tabs, backticks and the operator characters `\n ; & | ( )`, plus a
 * `$(` that interrupts a double-quoted word.
 */
export function lexShellCommand(command: string): ShellToken[] {
	const tokens: ShellToken[] = [];
	let value = "";
	let wordStart = -1;
	let separatorStart = -1;
	let inSingle = false;
	let inDouble = false;
	const startWord = (index: number) => {
		if (wordStart >= 0) return;
		if (separatorStart >= 0) {
			tokens.push({ kind: "separator", raw: command.slice(separatorStart, index) });
			separatorStart = -1;
		}
		wordStart = index;
	};
	const endWord = (index: number) => {
		if (wordStart < 0) return;
		tokens.push({ kind: "word", raw: command.slice(wordStart, index), value });
		value = "";
		wordStart = -1;
	};
	for (let i = 0; i < command.length; i++) {
		const ch = command[i];
		if (inSingle) {
			if (ch === "'") inSingle = false;
			else value += ch;
			continue;
		}
		if (inDouble) {
			if (ch === "\\" && i + 1 < command.length) {
				const next = command[i + 1];
				if (next === '"' || next === "\\" || next === "$" || next === "`") {
					value += next;
					i++;
					continue;
				}
			}
			// The superset rule: a substitution inside double quotes runs a command of its own.
			if (ch === "`" || (ch === "$" && command[i + 1] === "(")) {
				inDouble = false;
				endWord(i);
				if (separatorStart < 0) separatorStart = i;
				if (ch === "$") i++;
				continue;
			}
			if (ch === '"') inDouble = false;
			else value += ch;
			continue;
		}
		if (ch === " " || ch === "\t" || ch === "\n" || ch === ";" || ch === "&" || ch === "|" || ch === "(" || ch === ")" || ch === "`") {
			endWord(i);
			if (separatorStart < 0) separatorStart = i;
			continue;
		}
		startWord(i);
		if (ch === "'") {
			inSingle = true;
		} else if (ch === '"') {
			inDouble = true;
		} else if (ch === "\\" && i + 1 < command.length) {
			value += command[i + 1];
			i++;
		} else {
			value += ch;
		}
	}
	endWord(command.length);
	if (separatorStart >= 0) tokens.push({ kind: "separator", raw: command.slice(separatorStart) });
	return tokens;
}
