/**
 * flow-skills — Claude Code flow-guard: the credentials rule.
 *
 * Invariant (OMP's flow-credentials-guard): no tool call prints a known credentials file. The rule itself is OMP's,
 * generated into `omp/credentials.ts`; this wrapper only maps Claude Code's tool inputs onto it and answers the two
 * Node calls it makes synchronously. `homedir` is the session's HOME; `realpathSync` answers from real paths fetched
 * with `Host.stat` beforehand. Which paths those are is learned by running the rule: every path it asks
 * `realpathSync` for and the map lacks is fetched, and the rule runs again, until it asks for nothing new.
 */
import type { Host } from "./host.ts";
import { setShimContext } from "./node-shims.ts";
import { fileHit, grepCredentialsFile, type Hit, namedCredentialsFile, refusal, shellPrints } from "./omp/credentials.ts";

// A later round asks only for paths an earlier answer led to; more rounds than this means the answers keep moving.
const MAX_ROUNDS = 4;

type Judge = (cwd: string) => Hit | undefined;

// The OMP judgement a Claude Code tool call gets, if any: `Read.file_path`; `Grep.path` (default `.`) alone and joined
// with its `glob`, as the shared case table's OMP adapter composes them (rg searches a file named by `path` whatever
// the glob says); `Bash.command` and `Monitor.command` as shell text.
function judgeOf(tool: string, input: Record<string, unknown>): Judge | undefined {
	if (tool === "Read" && typeof input.file_path === "string") {
		const path = input.file_path;
		return (cwd) => fileHit(namedCredentialsFile(cwd, path));
	}
	if (tool === "Grep") {
		const path = typeof input.path === "string" ? input.path : ".";
		if (typeof input.glob !== "string") return (cwd) => fileHit(grepCredentialsFile(cwd, path));
		const entry = `${path}/${input.glob}`;
		return (cwd) => fileHit(grepCredentialsFile(cwd, path) ?? grepCredentialsFile(cwd, entry));
	}
	if ((tool === "Bash" || tool === "Monitor") && typeof input.command === "string") {
		const command = input.command;
		return (cwd) => shellPrints(command, { cwd, isolated: false, depth: 0, vars: new Map(), generation: { runs: false, commands: [] } });
	}
	return undefined;
}

// OMP's refusal sentence for a call that would print a credentials file or show a stored credential; undefined when
// the call passes. Throws when a path cannot be read, and the guard's `.catch` refuses.
export async function credentialsRefusal(host: Host, tool: string, input: Record<string, unknown>, cwd: string): Promise<string | undefined> {
	const judge = judgeOf(tool, input);
	if (judge === undefined) return undefined;
	// OMP's rule swallows a failed `~` expansion, so an unknown HOME is refused here rather than read as no file.
	const home = await host.env("HOME");
	if (home === undefined || home === "") throw new Error("HOME is not set, so the credentials rule cannot expand ~");
	const realpaths = new Map<string, string>();
	const fetched = new Set<string>();
	for (let round = 0; round < MAX_ROUNDS; round++) {
		const queried = new Set<string>();
		setShimContext({ home, realpaths, queried });
		const hit = judge(cwd);
		const missing = [...queried].filter((path) => !fetched.has(path));
		if (missing.length === 0) return hit === undefined ? undefined : refusal(tool, hit).reason;
		for (const path of missing) {
			fetched.add(path);
			const real = (await host.stat(path))?.realPath;
			if (real !== undefined) realpaths.set(path, real);
		}
	}
	throw new Error(`the credentials rule kept asking for new real paths after ${MAX_ROUNDS} rounds`);
}
