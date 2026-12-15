// The Claude Code guard runs OMP's path code over hand-written shims (claude-code/hooks/guard/node-shims.ts), because a
// hooks module has no Node APIs. This proves the shims answer as `node:path.posix` and `node:url` do over a corpus.
// Dependency-free: Node native TypeScript stripping and Bun both load the module directly.
import assert from "node:assert/strict";
import { posix } from "node:path";
import { fileURLToPath as nodeFileURLToPath } from "node:url";
import * as shims from "../claude-code/hooks/guard/node-shims.ts";

const PATHS = [
	"",
	".",
	"..",
	"/",
	"//",
	"///",
	"a",
	"a/",
	"a//",
	"/a",
	"/a/",
	"/a//b",
	"a/b/c",
	"./a",
	"../a",
	"a/../b",
	"a/./b",
	"/..",
	"/../..",
	"/../a",
	"/a/../../b",
	"a/../..",
	"../../a/b",
	"./",
	"../",
	".env",
	"dir/.env",
	".env.local",
	"file.",
	"file..",
	"file.tar.gz",
	"..file",
	".a.b",
	"/x/y/.",
	"/x/y/..",
	"a/b/../../..",
	"~/notes",
	"a b/c d",
	"/very//long///path////here/",
	"x/.../y",
	".../a",
	"a/b/",
	"dir/file.txt/",
];

const unary = ["basename", "dirname", "extname", "normalize", "isAbsolute"];
for (const name of unary) {
	for (const path of PATHS) {
		assert.deepEqual(shims[name](path), posix[name](path), `${name}(${JSON.stringify(path)})`);
	}
}

const JOINS = [
	[],
	[""],
	["", ""],
	["a", "b"],
	["/a", "b"],
	["/a", "/b"],
	["a", "", "b"],
	["a/", "/b/"],
	["a", "..", "..", "b"],
	["/", ".."],
	["", "/x"],
	["~", ".env"],
	["/home/u", "~/.env"],
	[".", "./a/"],
];
for (const parts of JOINS) assert.equal(shims.join(...parts), posix.join(...parts), `join(${JSON.stringify(parts)})`);

// The shims have no working directory: every resolve the guard makes starts from an absolute session directory.
const RESOLVES = [
	["/"],
	["/a"],
	["/a", "b"],
	["/a", "/b"],
	["/a", "../.."],
	["/a", "", "b/"],
	["/work/app", ".env"],
	["/work/app", "./config/../.env"],
	["/work/app", "/etc/passwd"],
	["/work/app", "..", "..", "..", "x"],
	["/work//app/", "a//b/"],
	["a", "/b", "c"],
	["/work/app", "~/x"],
	["/work/app", "."],
];
for (const parts of RESOLVES) assert.equal(shims.resolve(...parts), posix.resolve(...parts), `resolve(${JSON.stringify(parts)})`);
assert.throws(() => shims.resolve("a", "b"), /absolute/, "a resolve with no absolute part must throw, not guess a directory");
assert.throws(() => shims.resolve(), /absolute/);

const RELATIVES = [
	["/a", "/a"],
	["/a", "/b"],
	["/a/b", "/a"],
	["/a", "/a/b"],
	["/a/b/c", "/a/d"],
	["/", "/a"],
	["/a", "/"],
	["/a/", "/a/b/"],
	["/aa", "/a"],
	["/a", "/aa"],
	["/x/../y", "/y/z"],
	["", ""],
];
for (const [from, to] of RELATIVES) {
	assert.equal(shims.relative(from, to), posix.relative(from, to), `relative(${JSON.stringify(from)}, ${JSON.stringify(to)})`);
}
assert.equal(shims.sep, posix.sep);

for (const bad of [undefined, 1, null]) {
	assert.throws(() => shims.basename(bad), TypeError, `basename(${bad}) must throw a TypeError as Node does`);
	assert.throws(() => shims.join("a", bad), TypeError);
}

const URLS = [
	"file:///etc/passwd",
	"file:///a%20b/c",
	"file:///%E2%9C%93/x",
	"file:///",
	"file://localhost/home/u/.env",
	"FILE:///upper/case",
	"file:///a/../b",
	"file:///a%2Fb",
	"file:///a%2fb",
	"file://host/share/x",
	"http://example.com/x",
	"ssh://host/path",
	"not a url",
	"file:///q?x=1#frag",
];
function outcome(fn, input) {
	try {
		return { value: fn(input) };
	} catch (error) {
		return { threw: true };
	}
}
for (const url of URLS) {
	assert.deepEqual(outcome(shims.fileURLToPath, url), outcome(nodeFileURLToPath, url), `fileURLToPath(${JSON.stringify(url)})`);
	if (URL.canParse(url)) {
		const parsed = new URL(url);
		assert.deepEqual(outcome(shims.fileURLToPath, parsed), outcome(nodeFileURLToPath, parsed), `fileURLToPath(new URL(${JSON.stringify(url)}))`);
	}
}

// Node throws on a malformed escape where Bun's `node:url` keeps it as written; the shim follows Node, and
// tool-path.ts relies on a throw there to fail closed.
assert.throws(() => shims.fileURLToPath("file:///a%zz"), URIError);

// Per-call state: `homedir` answers the HOME the wrapper set; `realpathSync` answers only from the prefetched map and
// throws ENOENT for anything else, recording what it was asked.
const queried = new Set();
shims.setShimContext({ home: "/home/u", realpaths: new Map([["/work/app/link", "/work/app/.env"]]), queried });
assert.equal(shims.homedir(), "/home/u");
assert.equal(shims.realpathSync("/work/app/./link"), "/work/app/.env");
assert.throws(() => shims.realpathSync("/work/app/missing"), (error) => error.code === "ENOENT");
assert.deepEqual([...queried], ["/work/app/link", "/work/app/missing"]);
shims.setShimContext({ home: undefined, realpaths: new Map() });
assert.throws(() => shims.homedir(), /HOME/, "an unknown home must throw so the guard fails closed");

console.log(
	`ok: claude-code shims (${PATHS.length * unary.length + JOINS.length + RESOLVES.length + RELATIVES.length + URLS.length} cases)`,
);
