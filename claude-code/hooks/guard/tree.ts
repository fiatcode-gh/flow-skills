/**
 * flow-skills — Claude Code flow-guard: the worktree identity an acceptance binds.
 *
 * Invariant: the fingerprint is OMP's (omp/extensions/flow-governance-guard.ts `worktreeIdentity`), so an acceptance
 * recorded here stays current under OMP and the reverse: the tree `git add -A` would write, built in a scratch index
 * copied from the real one (modification time kept) and a scratch object directory that reads the real one as an
 * alternate, so nothing is written into the repository; then the index entries of paths staged and edited again.
 * The scratch directory comes from `mktemp -d` and is removed with `rm -rf` whatever happens. Git output that was
 * truncated, or mixed entries that are not UTF-8 (the engine answers text, so their bytes are lost), refuse.
 */
import type { Host } from "./host.ts";
import { join } from "./node-shims.ts";
import { git } from "./record.ts";

// OMP gives git no timeout here; the engine's default (30 s) would cut a large `add -A` short, so allow its maximum.
const TREE_TIMEOUT_MS = 10 * 60 * 1000;

const NOT_UTF8 =
	"Flow gate cannot fingerprint this tree: a path staged and edited again is not UTF-8, and the guard reads git's output as text.";

// `git <args>` in `root` with `env` over the engine's own environment, output untrimmed. Truncation or a non-zero exit
// throws, as OMP's `execFileSync` with its output limit does.
async function gitText(host: Host, root: string, args: string[], env?: Record<string, string>): Promise<string> {
	const result = await host.run(["git", ...args], { cwd: root, env, timeoutMs: TREE_TIMEOUT_MS });
	if (result.isTruncated) throw new Error(`git ${args.join(" ")} output was truncated`);
	if (result.exitCode !== 0) throw new Error(result.stderr.trim() || `git ${args.join(" ")} exited ${result.exitCode}`);
	return result.stdout;
}

// A command the scratch directory needs; any failure throws.
async function run(host: Host, argv: string[]): Promise<string> {
	const result = await host.run(argv);
	if (result.isTruncated || result.exitCode !== 0) throw new Error(`${argv[0]} failed: ${result.stderr.trim() || `exit ${result.exitCode}`}`);
	return result.stdout.trimEnd();
}

export async function headRevision(host: Host, root: string): Promise<string> {
	const result = await host.run(["git", "rev-parse", "--verify", "--quiet", "HEAD"], { cwd: root, timeoutMs: 10_000 });
	// `--verify --quiet` exits 1 without output only when HEAD names no commit yet.
	if (result.exitCode === 1 && result.stdout === "") return "UNBORN";
	if (result.isTruncated) throw new Error("git rev-parse HEAD output was truncated");
	if (result.exitCode !== 0) throw new Error(result.stderr.trim() || `git rev-parse exited ${result.exitCode}`);
	return result.stdout.trimEnd();
}

// The tree `git add -A` would write for the working tree: tracked and untracked files, ignore rules applied. It is
// built in a scratch index and a scratch object directory that reads the real one as an alternate, so nothing is
// written into the repository.
export async function worktreeTree(host: Host, root: string): Promise<string> {
	const index = await git(host, root, ["rev-parse", "--path-format=absolute", "--git-path", "index"]);
	const objects = await git(host, root, ["rev-parse", "--path-format=absolute", "--git-path", "objects"]);
	const scratch = await run(host, ["mktemp", "-d", "-t", "flow-gate-tree-XXXXXX"]);
	try {
		const scratchIndex = join(scratch, "index");
		// Git's racy-entry check compares entry mtimes with the index's own mtime; the copy keeps it, or a same-size
		// rewrite in the second of the last index write looks clean and `add -A` keeps the stale blob.
		if (await host.exists(index)) await host.copy(index, scratchIndex);
		const scratchObjects = join(scratch, "objects");
		await run(host, ["mkdir", scratchObjects]);
		const env = {
			GIT_INDEX_FILE: scratchIndex,
			GIT_OBJECT_DIRECTORY: scratchObjects,
			// The variable is `:`-separated; a C-quoted entry keeps a path that holds `:` whole.
			GIT_ALTERNATE_OBJECT_DIRECTORIES: `"${objects.replace(/[\\"]/g, "\\$&")}"`,
		};
		await gitText(host, root, ["add", "-A", "--", "."], env);
		return (await gitText(host, root, ["write-tree"], env)).trim();
	} finally {
		await host.run(["rm", "-rf", scratch]);
	}
}

// Index entries of the paths staged differently from `base` and edited again in the working tree: the tree above
// reads only the working tree, so a change staged and then reverted would otherwise leave no trace.
export async function mixedEntries(host: Host, root: string, base: string): Promise<string> {
	const stagedPaths = await gitText(host, root, ["diff", "--cached", "--name-only", "-z", "--no-ext-diff", base, "--", "."]);
	const editedPaths = await gitText(host, root, ["diff", "--name-only", "-z", "--no-ext-diff", "--no-textconv", "--", "."]);
	const staged = new Set(stagedPaths.split("\0").filter(Boolean));
	const edited = editedPaths.split("\0").filter(Boolean);
	const mixed = edited.filter((path) => staged.has(path)).sort();
	if (mixed.length === 0) return "";
	if (mixed.some((path) => path.includes("\uFFFD"))) throw new Error(NOT_UTF8);
	const entries = await gitText(host, root, ["--literal-pathspecs", "ls-files", "-s", "-z", "--", ...mixed]);
	if (entries.includes("\uFFFD")) throw new Error(NOT_UTF8);
	return entries;
}

// `head` is for messages only: a commit of the accepted tree keeps the fingerprint.
export async function worktreeIdentity(host: Host, root: string): Promise<{ head: string; tree: string; fingerprint: string }> {
	const head = await headRevision(host, root);
	// An unborn repository compares its staged paths against the empty tree.
	const base = head === "UNBORN" ? await git(host, root, ["hash-object", "-t", "tree", "/dev/null"]) : "HEAD";
	const tree = await worktreeTree(host, root);
	const mixed = await mixedEntries(host, root, base);
	const text = `tree\0${tree}${mixed.length > 0 ? `\0mixed\0${mixed}` : ""}`;
	return { head, tree, fingerprint: await host.sha256(new TextEncoder().encode(text)) };
}
