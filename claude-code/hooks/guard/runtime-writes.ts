/**
 * flow-skills — Claude Code flow-guard: `.flow/runtime` and `.git` writes.
 *
 * Invariant (OMP's flow-governance-guard): only `flow_gate` writes `.flow/runtime/`, and file tools never write under
 * `.git/` or the git common directory. `writeRefusal` is OMP's `writesFlowRuntime` then `writesGit` over Claude Code's
 * write tools, async because the repository root and common dir come from `git` through `Host.run` and every real path
 * is fetched with `Host.stat` before the generated OMP helpers ask `realpathSync` for it. OMP anchors both rules at the
 * session cwd only; here they are anchored at the cwd, at the target's nearest existing directory and at every session
 * checkout (guard/cloud.ts), and a write any anchor refuses is refused: in the cloud the cwd is the checkout's parent,
 * outside every repository, so the target's directory finds a linked worktree's common dir and the checkouts find a
 * `.flow` linked anywhere, even outside every repository. A git that exits non-zero means that directory is outside
 * git, as OMP's catch reads it; any thrown error refuses, as OMP's outer catch does, and so does a session whose
 * checkouts cannot be listed: a write the other anchors refuse gets that rule's reason, any other one a reason that
 * says the guard could not judge it.
 *
 * `shellRuntimeRefusal` is v4.2.0's text rule for `Bash`/`Monitor`: the command must not name `.flow/runtime` in any
 * case, with trailing dots, repeated separators, after quote and escape removal, glued to a redirect, option or
 * assignment, or by entering `.flow` (`cd`, `pushd`, `-C`) and naming `runtime`. Being a text search it also refuses
 * text that only mentions the directory; a name built by a variable or a glob is not seen.
 */
import { checkoutRoots } from "./cloud.ts";
import type { Host } from "./host.ts";
import { dirname, resolve, setShimContext, type ShimContext } from "./node-shims.ts";
import {
	canonicalWritePath,
	GIT_WRITE_REASON,
	type GitGuard,
	hasRuntimeSegment,
	isGitPath,
	isWithin,
	RUNTIME_WRITE_REASON,
	STATE_RELATIVE_PATH,
	writeLocations,
} from "./omp/governance.ts";
import { expandToolPath, nonFileUrlPath } from "./omp/tool-path.ts";
import { lexShellCommand } from "./shell.ts";

// The input field each write tool names its target in.
const TARGET_FIELDS: Record<string, string> = { Write: "file_path", Edit: "file_path", NotebookEdit: "notebook_path" };

// OMP bounds git the same way, so a stalled git cannot hold every file tool.
const GIT_TIMEOUT_MS = 10_000;

// `git <args>` in `cwd`, trailing whitespace trimmed; undefined when git exits non-zero (outside git). Truncated output
// throws: a cut path is no answer.
async function gitLine(host: Host, cwd: string, args: string[]): Promise<string | undefined> {
	const result = await host.run(["git", ...args], { cwd, timeoutMs: GIT_TIMEOUT_MS });
	if (result.exitCode !== 0) return undefined;
	if (result.isTruncated) throw new Error(`git ${args.join(" ")} output was truncated`);
	return result.stdout.trimEnd();
}

// Fetches the real path of `path` and of its ancestors up to the first that exists, which is all `canonicalWritePath`
// reads: it stops at the deepest existing ancestor.
async function prefetch(host: Host, realpaths: Map<string, string>, path: string): Promise<void> {
	for (let current = path; ; current = dirname(current)) {
		if (realpaths.has(current)) return;
		const real = (await host.stat(current))?.realPath;
		if (real !== undefined) {
			realpaths.set(current, real);
			return;
		}
		if (dirname(current) === current) return;
	}
}

// The nearest ancestor of `path` (itself included) that is an existing directory.
async function nearestDir(host: Host, path: string): Promise<string> {
	let current = path;
	while ((await host.stat(current))?.kind !== "dir" && dirname(current) !== current) current = dirname(current);
	return current;
}

// The generated helpers read the shim context synchronously, and another hook may set its own while this one awaits,
// so the context is set again right before each synchronous call.
function withShim<T>(shim: ShimContext, read: () => T): T {
	setShimContext(shim);
	return read();
}

// OMP's `gitGuard` and `realRuntimeDirs` read from `anchor`: the repository root (outside git, the anchor itself) with
// the common dir, and `<root>/.flow/runtime` and `<anchor>/.flow/runtime` with symlinks resolved.
async function anchorRules(host: Host, shim: ShimContext, anchor: string): Promise<{ guard: GitGuard; runtimeDirs: string[] }> {
	const top = await gitLine(host, anchor, ["rev-parse", "--show-toplevel"]);
	const common = await gitLine(host, anchor, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
	await prefetch(host, shim.realpaths, anchor);
	const topReal = top === undefined ? undefined : (await host.stat(top))?.realPath;
	const root = topReal ?? withShim(shim, () => canonicalWritePath(anchor)) ?? anchor;
	const commonDir = common === undefined ? undefined : (await host.stat(common))?.realPath;
	const dirs = [...new Set([root, anchor])].map((base) => resolve(base, STATE_RELATIVE_PATH, ".."));
	for (const dir of dirs) await prefetch(host, shim.realpaths, dir);
	return { guard: { root, commonDir }, runtimeDirs: withShim(shim, () => dirs.flatMap((dir) => canonicalWritePath(dir) ?? [])) };
}

// OMP's `RUNTIME_WRITE_REASON` or `GIT_WRITE_REASON` for a `Write`, `Edit` or `NotebookEdit` call, or undefined.
export async function writeRefusal(host: Host, tool: string, input: Record<string, unknown>, cwd: string): Promise<string | undefined> {
	const field = TARGET_FIELDS[tool];
	if (field === undefined) return undefined;
	const target = input[field];
	if (typeof target !== "string" || !target.trim()) return undefined;
	let checkouts: string[] = [];
	let unjudged: string | undefined;
	try {
		checkouts = await checkoutRoots(host, cwd);
	} catch (error) {
		unjudged = `Flow guard could not judge this ${tool} call, so it was refused before it ran. ${error instanceof Error ? error.message : String(error)}`;
	}
	const shim: ShimContext = { home: await host.env("HOME"), realpaths: new Map() };
	let guards: GitGuard[];
	let locations: string[];
	try {
		const absolute = withShim(shim, () => resolve(cwd, nonFileUrlPath(target) ?? expandToolPath(target)));
		const anchors = new Set([cwd, await nearestDir(host, absolute), ...checkouts]);
		const rules = [];
		for (const anchor of anchors) rules.push(await anchorRules(host, shim, anchor));
		guards = rules.map((rule) => rule.guard);
		const runtimeDirs = rules.flatMap((rule) => rule.runtimeDirs);
		await prefetch(host, shim.realpaths, absolute);
		locations = withShim(shim, () => writeLocations(cwd, target));
		if (locations.some((path) => hasRuntimeSegment(path) || runtimeDirs.some((dir) => isWithin(dir, path)))) return RUNTIME_WRITE_REASON;
	} catch {
		return RUNTIME_WRITE_REASON;
	}
	return locations.some((path) => guards.some((guard) => isGitPath(guard, path))) ? GIT_WRITE_REASON : unjudged;
}

// Words that move the shell into the directory named after them; `-C` is git's and make's.
const ENTER_WORDS: Record<string, true> = { cd: true, pushd: true };

// A path's parts as a case-insensitive, trailing-dot-stripping disk reads them: empty parts dropped, every other part
// lower-cased and stripped of trailing dots and spaces, except `..`, which stays a climb.
function foldedParts(path: string): string[] {
	const parts: string[] = [];
	for (const part of path.split(/\/+/)) {
		const folded = part === ".." ? part : withoutTrailingDotsAndSpaces(part.toLowerCase());
		if (folded !== "") parts.push(folded);
	}
	return parts;
}

// One backward scan: a `[. ]+$` pattern retries from every dot or space in a long run and costs its square.
function withoutTrailingDotsAndSpaces(part: string): string {
	let end = part.length;
	while (end > 0 && (part[end - 1] === "." || part[end - 1] === " ")) end -= 1;
	return part.slice(0, end);
}

// `..` applied lexically, as the shell and the filesystem apply it to a path that names no symlink.
function collapsed(parts: string[]): string[] {
	const out: string[] = [];
	for (const part of parts) {
		if (part === ".." && out.length > 0 && out[out.length - 1] !== "..") out.pop();
		else out.push(part);
	}
	return out;
}

function namesRuntimeDir(parts: string[]): boolean {
	return [parts, collapsed(parts)].some((list) => list.some((part, index) => part === ".flow" && list[index + 1] === "runtime"));
}

// `.flow/runtime` anywhere in the text, folded: any case, trailing dots and spaces on `.flow`, and repeated separators
// or `.` parts between the two. No boundary on either side, so a path glued to a redirect, an option or an assignment
// (`>.flow/…`, `-o.flow/…`, `of=.flow/…`) is found.
const RUNTIME_SPELLED = /\.flow[. ]*\/(?:[. ]*\/)*runtime/i;

// The characters a shell or a quoted program puts around a path: a word split on them yields the path itself.
const PIECE_BREAK = /[\s<>=:'"(),;&|`$]+/;

function pieces(words: string[]): string[] {
	return words.flatMap((word) => word.split(PIECE_BREAK).filter((piece) => piece !== ""));
}

// True when a word that moves the shell is followed by a path holding `.flow`; options after `cd` are skipped.
function entersFlow(words: string[]): boolean {
	return words.some((word, index) => {
		if (ENTER_WORDS[word] !== true && word !== "-C") return false;
		const target = words.slice(index + 1).find((next) => word === "-C" || !next.startsWith("-"));
		return target !== undefined && foldedParts(target).includes(".flow");
	});
}

// `RUNTIME_WRITE_REASON` when shell text names `.flow/runtime`, else undefined. The text is searched as written and
// after quote and escape removal; then its words are read as the lexer's values, the raw whitespace-separated words,
// and each of those split into pieces.
export function shellRuntimeRefusal(command: string): string | undefined {
	const lexed = lexShellCommand(command).flatMap((token) => (token.kind === "word" ? [token.value] : []));
	if (RUNTIME_SPELLED.test(command) || RUNTIME_SPELLED.test(lexed.join(" "))) return RUNTIME_WRITE_REASON;
	const raw = command.split(/\s+/).filter((word) => word !== "");
	const rawPieces = pieces(raw);
	const parts = [...lexed, ...raw, ...pieces(lexed), ...rawPieces].map(foldedParts);
	if (parts.some(namesRuntimeDir)) return RUNTIME_WRITE_REASON;
	const namesRuntime = parts.some((list) => list.includes("runtime"));
	if (namesRuntime && [lexed, raw, rawPieces].some(entersFlow)) return RUNTIME_WRITE_REASON;
	return undefined;
}
