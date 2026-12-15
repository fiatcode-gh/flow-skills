/**
 * flow-skills — Claude Code flow-guard: the session's checkouts.
 *
 * In Claude Code on the web the session cwd is the parent of the checkouts, cloned there mid-session
 * (`<cwd>/<owner>/<repo>`), so nothing about them is known at `session.start`: they are found when needed. A cwd
 * inside a repository has that checkout alone. Otherwise every directory up to three levels below the cwd holding a
 * `.git` is a checkout when git names it as its own top level. Output that was truncated or failed, or more than
 * `MAX_CHECKOUTS`, throws: a caller that cannot list them refuses.
 *
 * `sessionCheckout` holds what a cloud session delivers from: the first time a delivery-shaped command is judged in a
 * checkout, its current branch, remotes, their push URLs and their default branches are recorded in the caller's
 * module memory, and the entry never changes afterwards. Nothing is recorded while the branch is detached, no remote
 * default can be read, or the branch is a remote's default: the cloud offers no other sign of the session's branch.
 *
 * `sessionRemote` is the remote a delivery may go to: the checkout's only remote at capture, and only while its push
 * URLs (`git remote get-url --push --all`, which a push uses every one of) are still exactly the recorded list, that
 * list is one URL, and no setting the session can change redirects a push (`remote.<name>.push`,
 * `remote.<name>.pushurl`, any `url.*.insteadOf` or `url.*.pushInsteadOf`). A git call that fails reads as redirected.
 */
import type { Host } from "./host.ts";
import { dirname } from "./node-shims.ts";

export type CloudRemote = { name: string; pushUrls?: string[]; defaultBranch?: string };
export type CloudCheckout = { root: string; branch: string; remotes: CloudRemote[] };

export const MAX_CHECKOUTS = 16;

const GIT_TIMEOUT_MS = 10_000;

// The real top level of the repository holding `dir`, or undefined when git finds none there. Truncated output throws.
async function toplevel(host: Host, dir: string): Promise<string | undefined> {
	const result = await host.run(["git", "rev-parse", "--show-toplevel"], { cwd: dir, timeoutMs: GIT_TIMEOUT_MS });
	if (result.isTruncated) throw new Error(`git rev-parse --show-toplevel in ${dir}: output was truncated`);
	if (result.exitCode !== 0) return undefined;
	const real = (await host.stat(result.stdout.trimEnd()))?.realPath;
	if (real === undefined) throw new Error(`git rev-parse --show-toplevel in ${dir} named a path that leads nowhere`);
	return real;
}

// A git child's trimmed answer, or undefined when it exits non-zero. Truncated output throws.
async function gitAnswer(host: Host, dir: string, args: string[]): Promise<string | undefined> {
	const result = await host.run(["git", ...args], { cwd: dir, timeoutMs: GIT_TIMEOUT_MS });
	if (result.isTruncated) throw new Error(`git ${args.join(" ")} in ${dir}: output was truncated`);
	return result.exitCode === 0 ? result.stdout.trim() : undefined;
}

// The remote URL's last two path parts split on "/" or ":", ".git" removed, lowercased: "owner/repo".
export function remoteSlug(url: string): string | undefined {
	const parts = url.split(/[/:]/u).filter((part) => part !== "");
	if (parts.length < 2) return undefined;
	const repo = parts[parts.length - 1].replace(/\.git$/u, "");
	if (repo === "") return undefined;
	return `${parts[parts.length - 2]}/${repo}`.toLowerCase();
}

// The checkout's remotes with their push URLs and default branches. A failing `git remote` throws.
async function remotesOf(host: Host, root: string): Promise<CloudRemote[]> {
	const listed = await gitAnswer(host, root, ["remote"]);
	if (listed === undefined) throw new Error(`git remote in ${root} failed`);
	const remotes: CloudRemote[] = [];
	for (const name of listed.split("\n").map((line) => line.trim())) {
		if (name === "") continue;
		const remote: CloudRemote = { name };
		const pushUrls = await gitAnswer(host, root, ["remote", "get-url", "--push", "--all", name]);
		if (pushUrls !== undefined) remote.pushUrls = pushUrls.split("\n");
		const head = await gitAnswer(host, root, ["symbolic-ref", "--quiet", "--short", `refs/remotes/${name}/HEAD`]);
		if (head !== undefined && head.startsWith(`${name}/`) && head.length > name.length + 1) {
			remote.defaultBranch = head.slice(name.length + 1);
		}
		remotes.push(remote);
	}
	return remotes;
}

// The cloud session's checkout holding `dir`, recorded in `state` the first time it is asked for; undefined outside the
// cloud, outside the session's checkouts, and while nothing may be recorded.
export async function sessionCheckout(
	host: Host,
	state: Map<string, CloudCheckout>,
	dir: string,
	sessionCwd: string,
): Promise<CloudCheckout | undefined> {
	if ((await host.env("CLAUDE_CODE_REMOTE")) !== "true") return undefined;
	const root = await toplevel(host, dir);
	if (root === undefined || !(await checkoutRoots(host, sessionCwd)).includes(root)) return undefined;
	const recorded = state.get(root);
	if (recorded !== undefined) return recorded;
	const branch = await gitAnswer(host, root, ["symbolic-ref", "--quiet", "--short", "HEAD"]);
	if (branch === undefined || branch === "") return undefined;
	const remotes = await remotesOf(host, root);
	const defaults = remotes.flatMap((remote) => (remote.defaultBranch === undefined ? [] : [remote.defaultBranch]));
	if (defaults.length === 0 || defaults.includes(branch)) return undefined;
	const checkout: CloudCheckout = { root, branch, remotes };
	state.set(root, checkout);
	return checkout;
}

// `git <args>` in `dir`, or undefined when it cannot run, runs out of time or its output was truncated.
async function gitResult(host: Host, dir: string, args: string[]): Promise<{ exitCode: number; stdout: string } | undefined> {
	try {
		const result = await host.run(["git", ...args], { cwd: dir, timeoutMs: GIT_TIMEOUT_MS });
		return result.isTruncated ? undefined : result;
	} catch {
		return undefined;
	}
}

// The push URL of a remote with exactly one, or undefined.
export function onlyPushUrl(remote: CloudRemote): string | undefined {
	return remote.pushUrls?.length === 1 ? remote.pushUrls[0] : undefined;
}

// The checkout's only remote at capture while a push to it still goes to its one recorded push URL alone; otherwise
// undefined.
export async function sessionRemote(host: Host, checkout: CloudCheckout): Promise<CloudRemote | undefined> {
	const remote = checkout.remotes.length === 1 ? checkout.remotes[0] : undefined;
	const recorded = remote === undefined ? undefined : onlyPushUrl(remote);
	if (remote === undefined || recorded === undefined) return undefined;
	const current = await gitResult(host, checkout.root, ["remote", "get-url", "--push", "--all", remote.name]);
	if (current?.exitCode !== 0 || current.stdout.trim() !== recorded) return undefined;
	// `git config` exits 1 when nothing matches; 0 means a setting is present, anything else a failure.
	for (const query of [
		["--get-all", `remote.${remote.name}.push`],
		["--get-all", `remote.${remote.name}.pushurl`],
		["--get-regexp", "^url\\..*\\.(pushinsteadof|insteadof)$"],
	]) {
		if ((await gitResult(host, checkout.root, ["config", ...query]))?.exitCode !== 1) return undefined;
	}
	return remote;
}

// The canonical roots of the session's checkouts, sorted and unique.
export async function checkoutRoots(host: Host, cwd: string): Promise<string[]> {
	const own = await toplevel(host, cwd);
	if (own !== undefined) return [own];
	const found = await host.run(["find", cwd, "-mindepth", "2", "-maxdepth", "3", "-name", ".git", "-prune", "-print"]);
	if (found.isTruncated) throw new Error(`Flow guard: the checkouts under ${cwd} could not be listed: find output was truncated.`);
	if (found.exitCode !== 0) {
		throw new Error(`Flow guard: the checkouts under ${cwd} could not be listed: ${found.stderr.trim() || `find exited ${found.exitCode}`}.`);
	}
	const roots = new Set<string>();
	for (const hit of found.stdout.split("\n")) {
		if (hit === "") continue;
		const dir = dirname(hit);
		const real = (await host.stat(dir))?.realPath;
		if (real === undefined) continue;
		if ((await toplevel(host, dir)) !== real) continue;
		roots.add(real);
		if (roots.size > MAX_CHECKOUTS) {
			throw new Error(`Flow guard: more than ${MAX_CHECKOUTS} checkouts under ${cwd}; the guard judges at most ${MAX_CHECKOUTS}.`);
		}
	}
	return [...roots].sort();
}
