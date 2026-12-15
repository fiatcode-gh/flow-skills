/**
 * flow-skills — Claude Code flow-guard: the shell lexer the shell-text rules read a command through.
 *
 * `lexShellCommand` is v4.2.0's port of `src/tools/shell-tokenize.ts` of `@oh-my-pi/pi-coding-agent` 18.18.6: words
 * are quote- and escape-removed, and separators are runs of space, tab, `\n`, `;`, `&`, `|`, `(` and `)`. One superset
 * rule is added, because the guard refuses on what a command runs and OMP's lexer reads a substitution as part of a
 * word: a backtick outside single quotes is a separator, and inside double quotes a backtick or `$(` ends the quoted
 * word and double-quote mode and is read as a separator.
 *
 * `shellSegments` is v4.2.0's `tokenizeShellSegments` over that lexer, each segment's words joined with one space.
 * `literalArgv` is v4.2.0's reading of one literal command, with two changes: a line break inside quotes stays in its
 * word (a pull request body spans lines), while an unquoted one is still a second command; and unquoted braces are
 * literal when the word's unquoted text holds neither `,` nor `..`, as bash expands braces only then (`gh api`'s own
 * `repos/{owner}/{repo}` placeholders).
 */

/**
 * The command segments of `command`, each its quote/escape-removed words joined with one space: a separator run holding
 * `\n ; & | ( )` or a backtick (or a `$(` inside double quotes) ends a segment; spaces and tabs only separate words.
 */
export function shellSegments(command: string): string[] {
	const segments: string[] = [];
	let current: string[] = [];
	for (const token of lexShellCommand(command)) {
		if (token.kind === "word") {
			// Empty quoted words (`''`) carry no argument text.
			if (token.value.length > 0) current.push(token.value);
		} else if (/[\n;&|()`]/u.test(token.raw) && current.length > 0) {
			segments.push(current.join(" "));
			current = [];
		}
	}
	if (current.length > 0) segments.push(current.join(" "));
	return segments;
}

/**
 * One command read as literal words after quote and escape removal, or `undefined` for anything that needs more shell
 * interpretation than that: a control character other than tab (or a line break inside quotes); an unquoted
 * `\n \r & | ; < > ` $ ( ) * ? [ ] ~` or word-initial `#`; an unquoted `{` or `}` in a word whose unquoted text holds
 * `,` or `..`, or that is a lone brace; a `$` or backtick inside double quotes; an unterminated quote; or a backslash
 * with nothing (or a line break) after it. `&&` is rejected too: this reads one command, never a chain.
 */
export function literalArgv(command: string): string[] | undefined {
	const argv: string[] = [];
	let token = "";
	let tokenStarted = false;
	// The word's unquoted, unescaped characters, and whether a brace is among them.
	let bare = "";
	let braced = false;
	let quote: "'" | '"' | undefined;
	// False when the finished word would be brace-expanded or open a group.
	const pushToken = (): boolean => {
		if (!tokenStarted) return true;
		if (braced && (bare.includes(",") || bare.includes("..") || bare === "{" || bare === "}")) return false;
		argv.push(token);
		token = "";
		bare = "";
		braced = false;
		tokenStarted = false;
		return true;
	};
	for (let i = 0; i < command.length; i++) {
		const ch = command[i];
		const code = command.charCodeAt(i);
		if (((code < 0x20 && code !== 0x09) || code === 0x7f) && !(quote !== undefined && ch === "\n")) return undefined;
		if (quote === "'") {
			if (ch === "'") quote = undefined;
			else token += ch;
			continue;
		}
		if (quote === '"') {
			if (ch === '"') {
				quote = undefined;
				continue;
			}
			if (ch === "$" || ch === "`") return undefined;
			if (ch === "\\") {
				const next = command[i + 1];
				if (next === undefined || next === "\n" || next === "\r") return undefined;
				if (next === '"' || next === "\\" || next === "$" || next === "`") {
					token += next;
					i++;
				} else {
					token += ch;
				}
				continue;
			}
			token += ch;
			continue;
		}
		if (ch === "'" || ch === '"') {
			quote = ch;
			tokenStarted = true;
			continue;
		}
		if (ch === "\\") {
			const next = command[i + 1];
			if (next === undefined || next === "\n" || next === "\r") return undefined;
			token += next;
			tokenStarted = true;
			i++;
			continue;
		}
		if (ch === " " || ch === "\t") {
			if (!pushToken()) return undefined;
			continue;
		}
		if ("&|;<>`$()*?[]~".includes(ch) || (ch === "#" && !tokenStarted)) return undefined;
		if (ch === "{" || ch === "}") braced = true;
		token += ch;
		bare += ch;
		tokenStarted = true;
	}
	if (quote !== undefined) return undefined;
	return pushToken() ? argv : undefined;
}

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
