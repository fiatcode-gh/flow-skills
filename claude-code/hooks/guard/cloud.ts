/**
 * flow-skills — Claude Code flow-guard: the session's checkouts.
 *
 * In Claude Code on the web the session cwd is the parent of the checkouts, cloned there mid-session
 * (`<cwd>/<owner>/<repo>`), so nothing about them is known at `session.start`: they are found when needed. A cwd
 * inside a repository has that checkout alone. Otherwise every directory up to three levels below the cwd holding a
 * `.git` is a checkout when git names it as its own top level. Output that was truncated or failed, or more than
 * `MAX_CHECKOUTS`, throws: a caller that cannot list them refuses.
 */
import type { Host } from "./host.ts";
import { dirname } from "./node-shims.ts";

export type CloudRemote = { name: string; slug?: string; defaultBranch?: string };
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
