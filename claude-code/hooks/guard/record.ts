/**
 * flow-skills — Claude Code flow-guard: the gate record `.flow/runtime/gates.json` and the artifacts it names.
 *
 * Invariant: the record is OMP's, byte for byte (omp/extensions/flow-governance-guard.ts): the same file, the same
 * JSON written as `JSON.stringify(state, null, 2)` plus a newline to `gates.json.tmp` and renamed, the same digests
 * (a plan hashed through its last exact `## In-scope amendments` line) and the same root-relative artifact paths, so
 * a repository approved under OMP reads the same here and the reverse. These are OMP's functions under OMP's names,
 * async over `Host`: git through `Host.run`, real paths from `Host.stat`, bytes from `Host.readBytes`, hashes from
 * `Host.sha256`.
 */
import type { Host } from "./host.ts";
import { dirname, isAbsolute, relative, resolve, sep } from "./node-shims.ts";
import { type GateKind, type GateState, STATE_RELATIVE_PATH } from "./omp/governance.ts";

// OMP bounds git the same way, so a stalled git cannot hold the guard.
const GIT_TIMEOUT_MS = 10_000;

// Lines logged under this heading in a PLAN.md stay outside the plan's digest, so an in-scope amendment keeps the
// approval current.
const AMENDMENTS_HEADING = new TextEncoder().encode("## In-scope amendments");

// The offset of the last copy of `needle` in `bytes` that starts at or before `from`, or -1.
function lastIndexOf(bytes: Uint8Array, needle: Uint8Array, from: number): number {
	for (let at = Math.min(from, bytes.length - needle.length); at >= 0; at -= 1) {
		let index = 0;
		while (index < needle.length && bytes[at + index] === needle[index]) index += 1;
		if (index === needle.length) return at;
	}
	return -1;
}

// Offset just past the last line that is exactly the amendments heading (its newline included), or undefined.
// A `\r\n` line, a deeper heading or one with trailing text does not count. The last one binds, so an earlier
// heading line (quoted in a code fence, say) stays inside the digest.
export function amendmentsStart(bytes: Uint8Array): number | undefined {
	for (
		let at = lastIndexOf(bytes, AMENDMENTS_HEADING, bytes.length);
		at !== -1;
		at = at === 0 ? -1 : lastIndexOf(bytes, AMENDMENTS_HEADING, at - 1)
	) {
		if (at > 0 && bytes[at - 1] !== 0x0a) continue;
		const end = at + AMENDMENTS_HEADING.length;
		if (end === bytes.length) return end;
		if (bytes[end] === 0x0a) return end + 1;
	}
	return undefined;
}

// A plan is hashed through its amendments heading; every other kind, and a plan without the heading, whole.
export async function artifactDigest(host: Host, kind: GateKind, bytes: Uint8Array): Promise<string> {
	const end = kind === "plan" ? amendmentsStart(bytes) : undefined;
	return await host.sha256(end === undefined ? bytes : bytes.subarray(0, end));
}

// Non-blank lines under a plan's amendments heading; counted for status, never judged.
export function amendmentCount(bytes: Uint8Array): number {
	const start = amendmentsStart(bytes);
	if (start === undefined) return 0;
	return new TextDecoder().decode(bytes.subarray(start)).split("\n").filter((line) => line.trim() !== "").length;
}

// `git <args>` in `cwd`, trailing whitespace trimmed. A non-zero exit throws with git's message, as OMP's
// `execFileSync` does; truncated output throws too: a cut answer is no answer.
export async function git(host: Host, cwd: string, args: string[]): Promise<string> {
	const result = await host.run(["git", ...args], { cwd, timeoutMs: GIT_TIMEOUT_MS });
	if (result.isTruncated) throw new Error(`git ${args.join(" ")} output was truncated`);
	if (result.exitCode !== 0) throw new Error(result.stderr.trim() || `git ${args.join(" ")} exited ${result.exitCode}`);
	return result.stdout.trimEnd();
}

// Where `path` really is, or a thrown error when it leads nowhere.
export async function realPath(host: Host, path: string): Promise<string> {
	const real = (await host.stat(path))?.realPath;
	if (real === undefined) throw new Error(`ENOENT: no such file or directory, realpath '${path}'`);
	return real;
}

export async function repoRoot(host: Host, cwd: string): Promise<string> {
	return await realPath(host, await git(host, cwd, ["rev-parse", "--show-toplevel"]));
}

// The repository holding `path`, read from its nearest existing directory, or undefined when git finds none there.
export async function tryRepoRoot(host: Host, path: string): Promise<string | undefined> {
	let dir = resolve(path);
	while ((await host.stat(dir))?.kind !== "dir") {
		const parent = dirname(dir);
		if (parent === dir) return undefined;
		dir = parent;
	}
	try {
		return await repoRoot(host, dir);
	} catch {
		return undefined;
	}
}

export function noRepositoryError(dir: string): Error {
	return new Error(
		`Flow gates need a git repository, and ${dir} is not inside one. Name the repository: present the artifact by its absolute path inside a checkout's .flow/, pass repo=<a path inside the checkout> to accept, status or clear, or put absolute Contract and Plan paths in the Flow gate block.`,
	);
}

// The one other worktree of `sessionRoot`'s repository whose gate state records `scope`. A corrupt state throws.
export async function worktreeWithScope(host: Host, sessionRoot: string, scope: string): Promise<string | undefined> {
	const found: string[] = [];
	for (const line of (await git(host, sessionRoot, ["worktree", "list", "--porcelain"])).split("\n")) {
		if (!line.startsWith("worktree ")) continue;
		const real = (await host.stat(line.slice("worktree ".length)))?.realPath;
		if (real === undefined || real === sessionRoot) continue;
		if ((await readState(host, real)).scopes[scope]) found.push(real);
	}
	if (found.length > 1) {
		throw new Error(`Flow gate scope ${scope} is recorded in more than one worktree (${found.join(", ")}); name one with repo=<path>.`);
	}
	return found[0];
}

export function statePath(root: string): string {
	return resolve(root, STATE_RELATIVE_PATH);
}

export async function readState(host: Host, root: string): Promise<GateState> {
	const path = statePath(root);
	if (!(await host.exists(path))) return { version: 1, scopes: {} };
	const parsed = JSON.parse(await host.readText(path)) as GateState;
	if (parsed.version !== 1 || !parsed.scopes || typeof parsed.scopes !== "object") {
		throw new Error(`Unsupported Flow gate state at ${path}`);
	}
	return parsed;
}

// The engine's write creates missing directories, so OMP's `mkdirSync` has no counterpart; its append is a whole write.
export async function ensureFlowExcluded(host: Host, root: string): Promise<void> {
	const commonDir = await git(host, root, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
	const exclude = resolve(commonDir, "info/exclude");
	const current = (await host.exists(exclude)) ? await host.readText(exclude) : "";
	if (current.split(/\r?\n/).includes("/.flow/")) return;
	const separator = current === "" || current.endsWith("\n") ? "" : "\n";
	await host.writeText(exclude, `${current}${separator}/.flow/\n`);
}

export async function writeState(host: Host, root: string, state: GateState): Promise<void> {
	await ensureFlowExcluded(host, root);
	const path = statePath(root);
	const tmp = `${path}.tmp`;
	await host.writeText(tmp, `${JSON.stringify(state, null, 2)}\n`);
	await host.rename(tmp, path);
}

// A relative path whose first segment is not `.flow` is written relative to `.flow/`.
// The first segment is read before normalizing, so `.flow/../x` stays a repository path and is refused.
export async function resolveFlowArtifact(host: Host, root: string, inputPath: string): Promise<string> {
	const flowRoot = resolve(root, ".flow");
	const first = inputPath.split("/").find((segment) => segment !== "" && segment !== ".");
	const base = first === ".flow" ? root : flowRoot;
	const candidate = isAbsolute(inputPath) ? resolve(inputPath) : resolve(base, inputPath);
	const rel = relative(flowRoot, candidate);
	if (rel === "" || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
		throw new Error(
			`Flow gate artifacts must live below ${flowRoot}: write the path as .flow/contracts/<slug>.md or contracts/<slug>.md`,
		);
	}
	// OMP's `existsSync` follows links, so a path that leads nowhere does not exist; `realPath` is absent exactly then.
	const real = (await host.stat(candidate))?.realPath;
	if (real === undefined) throw new Error(`Flow gate artifact does not exist: ${candidate}`);
	const realRel = relative(flowRoot, real);
	if (realRel === "" || realRel === ".." || realRel.startsWith(`..${sep}`) || isAbsolute(realRel)) {
		throw new Error(`Flow gate artifact escapes ${flowRoot}: ${candidate}`);
	}
	return real;
}

export async function artifactIdentity(
	host: Host,
	root: string,
	inputPath: string,
	kind: GateKind,
): Promise<{ path: string; sha256: string; amendments: number }> {
	const path = await resolveFlowArtifact(host, root, inputPath);
	const bytes = await host.readBytes(path);
	return { path, sha256: await artifactDigest(host, kind, bytes), amendments: kind === "plan" ? amendmentCount(bytes) : 0 };
}

// An artifact's path relative to the repository root, `/`-separated: the form an approval record stores.
export function rootRelativePath(root: string, path: string): string {
	return relative(root, path).split(sep).join("/");
}
