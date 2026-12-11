// Behavioral tests for the shared shell-word lexer the Flow guards use to read bash text.
// Dependency-free: Node native TypeScript stripping loads the module directly.
import assert from "node:assert/strict";
import {
	assignmentOf,
	commandStart,
	expandVars,
	parseShell,
	recordAssignments,
	substitutionScripts,
} from "../omp/lib/shell-words.ts";

// Every word and redirect target must sit at its source offsets.
const parse = (text) => {
	const result = parseShell(text);
	assert.ok(result, `parseShell must read ${JSON.stringify(text)}`);
	for (const command of result.flat()) {
		for (const word of [...command.words, ...command.redirects.map((redirect) => redirect.target)]) {
			assert.equal(text.slice(word.start, word.end), word.raw, `span of ${JSON.stringify(word.raw)} in ${JSON.stringify(text)}`);
		}
	}
	return result;
};
const heredocSlice = (text, heredoc) => text.slice(heredoc.start, heredoc.end);
const heredocFields = (heredocs) => heredocs.map(({ delimiter, quoted, body }) => ({ delimiter, quoted, body }));
// Word texts per command per pipeline.
const W = (pipelines) => pipelines.map((pipeline) => pipeline.map((command) => command.words.map((word) => word.text)));
const redirects = (command) => command.redirects.map(({ fd, op, target }) => ({ fd, op, target: target.text }));

const wordRows = [
	["cat notes.txt", [[["cat", "notes.txt"]]]],
	["a; b && c || d & e", [[["a"]], [["b"]], [["c"]], [["d"]], [["e"]]]],
	["a | b |& c", [[["a"], ["b"], ["c"]]]],
	["cat \\\n notes.txt", [[["cat", "notes.txt"]]]],
	["# x; cat a\nls", [[["ls"]]]],
	["if grep -q k f; then echo y; fi", [[["grep", "-q", "k", "f"]], [["echo", "y"]]]],
	["a;;b;&c;;&d", [[["a"]], [["b"]], [["c"]], [["d"]]]],
	["echo pre\\\nfix", [[["echo", "prefix"]]]],
	['echo "a\\$b\\x"', [[["echo", "a$b\\x"]]]],
	["f() x", [[["f()", "x"]]]],
	["{ cat a; }", [[["cat", "a"]]]],
	['echo "a <(b"', [[["echo", "a <(b"]]]],
	["cat a |\n head", [[["cat", "a"], ["head"]]]],
	["echo ${x:-a b} $((1 + 2))", [[["echo", "${x:-a b}", "$((1 + 2))"]]]],
	["echo $(echo ')' \"(\" $(inner)) z", [[["echo", "$(echo ')' \"(\" $(inner))", "z"]]]],
	["! time cat a", [[["cat", "a"]]]],
	["for i in a b; do cat $i; done", [[["for", "i", "in", "a", "b"]], [["cat", "$i"]]]],
	["'if' x", [[["if", "x"]]]],
	["echo a#b", [[["echo", "a#b"]]]],
];
for (const [input, expected] of wordRows) assert.deepEqual(W(parse(input)), expected, `words of ${JSON.stringify(input)}`);

{
	const [[command]] = parse("echo 'a;b' \"c|d\" $'e\\nf'");
	assert.deepEqual(command.words.map((word) => word.text), ["echo", "a;b", "c|d", "e\nf"]);
	assert.deepEqual(command.words.map((word) => word.quoted), [false, true, true, true]);
	assert.equal(command.words[3].raw, "$'e\\nf'");
}

{
	const pipelines = parse("x=$(cat a | head) y");
	assert.deepEqual(W(pipelines), [[["x=$(cat a | head)", "y"]]]);
	const [[command]] = pipelines;
	assert.deepEqual(substitutionScripts(command.words[0].raw), ["cat a | head"]);
	assert.deepEqual(assignmentOf(command.words[0]), { name: "x", value: "$(cat a | head)" });
	assert.equal(commandStart(command), 1);
}

{
	const pipelines = parse("( set -a; . ./f >/dev/null 2>&1; set +a )");
	const commands = pipelines.flat();
	assert.equal(commands.length, 3);
	assert.deepEqual(commands.map((command) => command.groups), [[1], [1], [1]]);
	assert.deepEqual(redirects(commands[1]), [
		{ fd: "", op: ">", target: "/dev/null" },
		{ fd: "2", op: ">&", target: "1" },
	]);
	assert.deepEqual(W(pipelines).flat(), [["set", "-a"], [".", "./f"], ["set", "+a"]]);
}

{
	const pipelines = parse("(a; (b)) ; c");
	assert.deepEqual(pipelines.flat().map((command) => command.groups), [[1], [1, 2], []]);
}

{
	const pipelines = parse("(a); (b)");
	assert.deepEqual(pipelines.flat().map((command) => command.groups), [[1], [2]]);
}

{
	assert.deepEqual(parse("a | b |& c").flat().map((command) => command.piped), [false, true, true]);
	const grouped = parse("(echo x) | sh");
	assert.deepEqual(W(grouped), [[["echo", "x"]], [["sh"]]]);
	assert.deepEqual(grouped.flat().map((command) => command.piped), [false, true]);
	assert.deepEqual(parse("cat a |\n head").flat().map((command) => command.piped), [false, true]);
	assert.deepEqual(parse("a; b").flat().map((command) => command.piped), [false, false]);
}

{
	const input = "ssh h sh -s <<'EOF'\ncat a\nEOF\necho done";
	const pipelines = parse(input);
	assert.deepEqual(W(pipelines), [[["ssh", "h", "sh", "-s"]], [["echo", "done"]]]);
	assert.deepEqual(heredocFields(pipelines[0][0].heredocs), [{ delimiter: "EOF", quoted: true, body: "cat a\n" }]);
	assert.equal(heredocSlice(input, pipelines[0][0].heredocs[0]), "cat a\n");
	assert.deepEqual(pipelines[0][0].redirects, []);
}

{
	const input = "cat <<-X\n\tline\n\tX";
	const [[command]] = parse(input);
	assert.deepEqual(heredocFields(command.heredocs), [{ delimiter: "X", quoted: false, body: "line\n" }]);
	assert.equal(heredocSlice(input, command.heredocs[0]), "\tline\n");
}

{
	const input = "cat <<EOF\nabc";
	const [[command]] = parse(input);
	assert.deepEqual(heredocFields(command.heredocs), [{ delimiter: "EOF", quoted: false, body: "abc" }]);
	assert.equal(command.heredocs[0].end, input.length);
	assert.equal(heredocSlice(input, command.heredocs[0]), "abc");
}

{
	const pipelines = parse("cat <<A <<B; echo x\na1\nA\nb1\nB\nls");
	assert.deepEqual(W(pipelines), [[["cat"]], [["echo", "x"]], [["ls"]]]);
	assert.deepEqual(pipelines[0][0].heredocs.map((heredoc) => heredoc.body), ["a1\n", "b1\n"]);
}

{
	const pipelines = parse("while read l; do echo $l; done < f");
	const last = pipelines.at(-1).at(-1);
	assert.deepEqual(last.words, []);
	assert.deepEqual(redirects(last), [{ fd: "", op: "<", target: "f" }]);
	assert.deepEqual(W(pipelines).slice(0, 2), [[["read", "l"]], [["echo", "$l"]]]);
}

{
	const [[command]] = parse("diff <(cat a) b");
	assert.deepEqual(command.words.map((word) => word.text), ["diff", "<(cat a)", "b"]);
	assert.deepEqual(substitutionScripts("<(cat a)"), ["cat a"]);
	assert.deepEqual(command.redirects, []);
}

{
	const [[command]] = parse("echo `cat a`");
	assert.deepEqual(substitutionScripts(command.words[1].raw), ["cat a"]);
}

{
	const [[command]] = parse("grep '$(cat a)' x");
	assert.equal(command.words[1].text, "$(cat a)");
	assert.deepEqual(substitutionScripts(command.words[1].raw), ["cat a"]);
}

{
	const pipelines = parse("case $x in a) cat f ;; esac");
	assert.ok(W(pipelines).some((pipeline) => JSON.stringify(pipeline) === JSON.stringify([["cat", "f"]])), JSON.stringify(W(pipelines)));
}

{
	const [[command]] = parse("cat<f");
	assert.deepEqual(command.words.map((word) => word.text), ["cat"]);
	assert.deepEqual(redirects(command), [{ fd: "", op: "<", target: "f" }]);
}

{
	const [[command]] = parse("echo hi &>/dev/null");
	assert.deepEqual(redirects(command), [{ fd: "", op: "&>", target: "/dev/null" }]);
}

{
	const [[command]] = parse("a 3<>f 2>>g >|h &>>i 0<&3 <<<word x2>y");
	assert.deepEqual(redirects(command), [
		{ fd: "3", op: "<>", target: "f" },
		{ fd: "2", op: ">>", target: "g" },
		{ fd: "", op: ">|", target: "h" },
		{ fd: "", op: "&>>", target: "i" },
		{ fd: "0", op: "<&", target: "3" },
		{ fd: "", op: "<<<", target: "word" },
		{ fd: "", op: ">", target: "y" },
	]);
	assert.deepEqual(command.words.map((word) => word.text), ["a", "x2"]);
}

{
	const [[command]] = parse('a=1 b="x y" cmd arg');
	assert.equal(commandStart(command), 2);
	assert.deepEqual(assignmentOf(command.words[1]), { name: "b", value: "x y" });
	assert.deepEqual(assignmentOf(command.words[0]), { name: "a", value: "1" });
	assert.equal(assignmentOf(command.words[2]), undefined);
	assert.deepEqual(assignmentOf({ text: "P=a:b", raw: "P+=a:b", quoted: false, start: 0, end: 6 }), { name: "P", value: "a:b" });
	assert.equal(assignmentOf({ text: "x=1", raw: "'x=1'", quoted: true, start: 0, end: 5 }), undefined);
}

{
	const [[command]] = parse("echo a\\ b");
	assert.deepEqual(command.words.map((word) => word.text), ["echo", "a b"]);
	assert.equal(command.words[1].quoted, true);
	assert.equal(command.words[1].raw, "a\\ b");
}

{
	const record = (text) => {
		const vars = new Map([["A", "/p"]]);
		recordAssignments(parse(text)[0][0], vars);
		vars.delete("A");
		return Object.fromEntries(vars);
	};
	assert.deepEqual(record("export F=$A/x G='a b' H"), { F: "/p/x" });
	assert.deepEqual(record("B=1 cmd"), {});
	assert.deepEqual(record("C=$A D=~/y"), { C: "/p", D: "~/y" });
	assert.equal(expandVars("${A}/$Z", new Map([["A", "/p"]])), "/p/$Z");
}

assert.deepEqual(substitutionScripts("$((1+2))"), []);
assert.deepEqual(substitutionScripts("a$(b $(c))d`e`"), ["b $(c)", "e"]);
assert.deepEqual(substitutionScripts("x$(open"), ["open"]);

for (const input of ['echo "unterminated', "echo $(oops", "( echo", "cat <", "cat <<", "echo 'x", "echo `x", "echo ${x"]) {
	assert.equal(parseShell(input), undefined, `parseShell must refuse ${JSON.stringify(input)}`);
}

assert.deepEqual(parse(""), []);
assert.deepEqual(parse(" ;\n "), []);

console.log("ok: shell words");
