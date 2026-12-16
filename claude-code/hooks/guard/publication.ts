/**
 * flow-skills — Claude Code flow-guard: publications.
 *
 * Invariant (OMP's flow-governance-guard and the profiles' `bash.patterns`): a Bash or Monitor command that publishes
 * asks the person first, once per call, and a publication aimed at a repository whose recorded acceptances all miss its
 * current tree is refused before anyone is asked. The guard's `tool.call` hook runs, in order: the stale refusal,
 * the segment match, scope gating, the cloud delivery exemption, the settings-hook check and the one dialog.
 *
 * - `publicationSegments`: OMP's approval matcher (trim, collapse whitespace, `*` → `.*`, everything else literal,
 *   anchored, case-sensitive) over the generated `PUBLICATION_PATTERNS`, tried on the whole command and on each
 *   segment `shellSegments` reads.
 * - `publicationStaleRefusal`: OMP's `publicationError` over `Host`, same sentence and per-root fingerprint cache, for
 *   the generated `publicationTargets` plus the `gh api` pull-request create and merge calls (the session's only way to
 *   open or merge one). In a cloud session a target the guard cannot place in a repository is judged against every
 *   session checkout: the Bash tool keeps its own `cd` between calls and no event carries it.
 * - `exemptDelivery`: in the cloud only, two exact literal shapes (a push of the session branch to the session remote,
 *   a draft pull request from it on the session remote's repository, spelled out) skip the dialog, never the stale
 *   refusal. The session branch is recorded by `sessionCheckout` only after the text has the shape, so no other
 *   publication can fix it; `sessionRemote` asks while the remote's push target differs from the recorded one.
 */
import { checkoutRoots, type CloudCheckout, type CloudRemote, onlyPushUrl, remoteSlug, sessionCheckout, sessionRemote } from "./cloud.ts";
import type { Host } from "./host.ts";
import { basename, isAbsolute, setShimContext } from "./node-shims.ts";
import { type Publication, PUBLISH_TOOLS, publicationTargets } from "./omp/governance.ts";
import { PUBLICATION_PATTERNS } from "./omp/patterns.ts";
import { commandStart, parseShell } from "./omp/shell-words.ts";
import { readState, tryRepoRoot } from "./record.ts";
import { literalArgv, shellSegments } from "./shell.ts";
import { worktreeIdentity } from "./tree.ts";

export const PUBLICATION_OPTIONS = ["Approve", "Refuse"];

// OMP's normalizeBashApprovalPattern.
function normalize(value: string): string {
	return value.trim().replace(/\s+/gu, " ");
}

// OMP's bashApprovalPatternToRegExp.
function patternRegExp(pattern: string): RegExp {
	return new RegExp(
		`^${normalize(pattern)
			.split("*")
			.map((part) => part.replace(/[\\^$+?.()|[\]{}]/gu, "\\$&"))
			.join(".*")}$`,
		"u",
	);
}

const PATTERN_EXPRESSIONS = PUBLICATION_PATTERNS.map(patternRegExp);

function publishes(candidate: string): boolean {
	const normalized = normalize(candidate);
	return normalized.length > 0 && PATTERN_EXPRESSIONS.some((expression) => expression.test(normalized));
}

// Every segment matching a publication pattern, in command order, duplicates removed; [command] when only the whole
// command matches; [] when nothing does.
export function publicationSegments(command: string): string[] {
	const segments = [...new Set(shellSegments(command).filter(publishes))];
	if (segments.length > 0) return segments;
	return publishes(command) ? [command] : [];
}

export function publicationQuestion(command: string, segments: readonly string[]): string {
	return ["Flow publication: run this command once?", `Command: ${command}`, ...segments.map((segment) => `Publishes: ${segment}`)].join("\n");
}

// --- `gh api` pull-request calls ------------------------------------------------------------------------------------

// `gh api` options whose value is the next word when written alone.
const VALUE_OPTIONS: Record<string, true> = {
	"-X": true,
	"--method": true,
	"-f": true,
	"-F": true,
	"--field": true,
	"--raw-field": true,
	"-H": true,
	"--header": true,
	"--input": true,
	"-q": true,
	"--jq": true,
	"-t": true,
	"--template": true,
	"--hostname": true,
	"-p": true,
	"--preview": true,
	"--cache": true,
};
const FIELD_OPTIONS = ["-f", "-F", "--field", "--raw-field", "--input"];
const PULLS_ENDPOINT = /^\/?repos\/([^/]+)\/([^/]+)\/pulls(?:\/[0-9]+\/(merge))?$/u;
const REST_FALLBACK = /\bgh\s+api\b[^\n]*\brepos\/[^\s/]+\/[^\s/]+\/pulls\b/u;
const PLACEHOLDER = "{owner}/{repo}";

type ApiCall = { endpoint: string | undefined; method: string | undefined; fields: boolean };

// The endpoint, the last explicit method and whether a field flag is present, for the words after `gh api`.
function readApiCall(words: readonly string[]): ApiCall {
	let endpoint: string | undefined;
	let method: string | undefined;
	let fields = false;
	for (let i = 0; i < words.length; i++) {
		const word = words[i];
		if (FIELD_OPTIONS.some((option) => word === option || (option.startsWith("--") ? word.startsWith(`${option}=`) : word.startsWith(option)))) {
			fields = true;
		}
		if (word === "-X" || word === "--method") {
			if (i + 1 < words.length) method = words[i + 1].toUpperCase();
			i++;
		} else if (word.startsWith("--method=")) {
			method = word.slice("--method=".length).toUpperCase();
		} else if (word.startsWith("-X")) {
			method = word.slice(2).toUpperCase();
		} else if (Object.hasOwn(VALUE_OPTIONS, word)) {
			i++;
		} else if (!word.startsWith("-") && endpoint === undefined) {
			endpoint = word;
		}
	}
	return { endpoint, method, fields };
}

type RestTarget = { cmd: string; slug: string | undefined };

// The pull-request create or merge `gh api` would run for one command's words, or undefined.
function restTarget(words: readonly string[]): RestTarget | undefined {
	if (words.length < 2 || basename(words[0]) !== "gh" || words[1] !== "api") return undefined;
	const call = readApiCall(words.slice(2));
	const match = call.endpoint === undefined ? null : PULLS_ENDPOINT.exec(call.endpoint);
	if (match === null) return undefined;
	const method = call.method ?? (call.fields ? "POST" : "GET");
	const repo = `${match[1]}/${match[2]}`;
	const slug = repo === PLACEHOLDER ? undefined : repo.toLowerCase();
	if (match[3] === undefined && method === "POST") return { cmd: "gh api pull-request create", slug };
	if (match[3] !== undefined && method === "PUT") return { cmd: "gh api pull-request merge", slug };
	return undefined;
}

// Whether `path` is absolute and reads as itself: no quote, escape or expansion.
function literalAbsolute(path: string | undefined): path is string {
	if (path === undefined || !isAbsolute(path)) return false;
	const argv = literalArgv(path);
	return argv !== undefined && argv.length === 1 && argv[0] === path;
}

// The absolute path of an exact leading `cd <path> && `, or undefined.
function leadingCd(command: string): { dir: string; rest: string } | undefined {
	const match = /^cd ([^ \t\n]+) && /u.exec(command);
	if (match === null || !literalAbsolute(match[1])) return undefined;
	return { dir: match[1], rest: command.slice(match[0].length) };
}

// Every `gh api` pull-request create or merge in the text. A slug names the repository; otherwise the directory is an
// exact leading `cd`, else undefined.
function restTargets(command: string): Array<RestTarget & { dir: string | undefined }> {
	const pipelines = parseShell(command);
	if (pipelines === undefined) {
		return REST_FALLBACK.test(command) ? [{ cmd: "gh api pull-request create", slug: undefined, dir: undefined }] : [];
	}
	const dir = leadingCd(command)?.dir;
	const found: Array<RestTarget & { dir: string | undefined }> = [];
	for (const pipeline of pipelines) {
		for (const cmd of pipeline) {
			const target = restTarget(cmd.words.slice(commandStart(cmd)).map((word) => word.text));
			if (target !== undefined) found.push({ ...target, dir });
		}
	}
	return found;
}

// --- Stale acceptance ------------------------------------------------------------------------------------------------

// The slugs of every remote URL of `root`.
async function remoteSlugs(host: Host, root: string): Promise<string[]> {
	const listed = await host.run(["git", "remote", "-v"], { cwd: root, timeoutMs: 10_000 });
	if (listed.isTruncated) throw new Error(`git remote -v in ${root}: output was truncated`);
	if (listed.exitCode !== 0) throw new Error(`git remote -v in ${root} failed`);
	const slugs: string[] = [];
	for (const line of listed.stdout.split("\n")) {
		const url = line.split(/\s+/u)[1];
		if (url === undefined) continue;
		const slug = remoteSlug(url);
		if (slug !== undefined) slugs.push(slug);
	}
	return slugs;
}

// OMP's refusal for the first publication aimed at a repository whose recorded acceptances all miss its current tree.
// A corrupt gate state throws: the caller fails closed.
export async function publicationStaleRefusal(host: Host, command: string, sessionCwd: string, cloud: boolean): Promise<string | undefined> {
	if (!PUBLISH_TOOLS.test(command)) return undefined;
	const home = await host.env("HOME");
	setShimContext({ home, realpaths: new Map(), queried: new Set() });
	const targets: Array<Publication & { slug?: string }> = [...publicationTargets(command, sessionCwd), ...restTargets(command)];
	if (targets.length === 0) return undefined;
	let checkouts: string[] | undefined;
	const sessionCheckouts = async () => (checkouts ??= await checkoutRoots(host, sessionCwd));
	const fingerprints = new Map<string, string>();
	for (const { cmd, dir, slug } of targets) {
		let roots: string[];
		if (slug !== undefined) {
			roots = [];
			for (const root of await sessionCheckouts()) if ((await remoteSlugs(host, root)).includes(slug)) roots.push(root);
		} else {
			const root = dir === undefined ? undefined : await tryRepoRoot(host, dir);
			roots = root !== undefined ? [root] : cloud ? await sessionCheckouts() : [];
		}
		for (const root of roots) {
			const accepted = Object.entries((await readState(host, root)).scopes).filter(([, scopeState]) => scopeState.acceptance);
			if (accepted.length === 0) continue;
			let fingerprint = fingerprints.get(root);
			if (fingerprint === undefined) {
				fingerprint = (await worktreeIdentity(host, root)).fingerprint;
				fingerprints.set(root, fingerprint);
			}
			if (accepted.some(([, scopeState]) => scopeState.acceptance?.fingerprint === fingerprint)) continue;
			const scopes = accepted.map(([scope]) => scope).sort();
			return `Flow governance guard refused this ${cmd} before it ran: no acceptance recorded in ${root} matches its current tree (stale: ${scopes.join(", ")}). Run the closure review, then flow_gate accept for the changed tree; or flow_gate clear a scope that is already integrated.`;
		}
	}
	return undefined;
}

// --- Cloud delivery exemption ----------------------------------------------------------------------------------------

type Delivery = { branch: string; check: (remote: CloudRemote) => boolean };

// `git push`, optionally one `-u`/`--set-upstream`, then exactly `<remote> <branch>`, where `<remote>` is the session
// remote.
function pushShape(args: readonly string[]): Delivery | undefined {
	const rest = args[0] === "-u" || args[0] === "--set-upstream" ? args.slice(1) : args;
	if (rest.length !== 2) return undefined;
	const [remote, branch] = rest;
	if (remote.startsWith("-") || branch.startsWith("-") || branch.startsWith("+") || branch.includes(":") || branch === "HEAD") return undefined;
	return { branch, check: (session) => session.name === remote };
}

const DRAFT_ENDPOINT = /^\/?repos\/([^/]+\/[^/]+)\/pulls$/u;

// `gh api <repos/owner/repo/pulls>` with at most one `POST` method and only the draft pull request's field pairs; the
// slug must be the session remote's. The `{owner}/{repo}` placeholder is resolved by `gh` from settings the session
// can change, so it is no delivery.
function draftShape(args: readonly string[]): Delivery | undefined {
	let repo: string | undefined;
	let methods = 0;
	let drafts = 0;
	let head: string | undefined;
	let heads = 0;
	const seen = new Set<string>();
	for (let i = 0; i < args.length; i++) {
		const word = args[i];
		if (word === "-X" || word === "--method") {
			if (args[++i] !== "POST") return undefined;
			methods++;
		} else if (word === "--method=POST") {
			methods++;
		} else if (word === "-f" || word === "--raw-field") {
			const pair = args[++i];
			if (pair === undefined) return undefined;
			const at = pair.indexOf("=");
			const key = at < 0 ? pair : pair.slice(0, at);
			if (key === "head") {
				head = pair.slice(at + 1);
				heads++;
			} else if (key === "title" || key === "body" || key === "base") {
				if (seen.has(key)) return undefined;
				seen.add(key);
			} else {
				return undefined;
			}
		} else if (word === "-F" || word === "--field") {
			if (args[++i] !== "draft=true") return undefined;
			drafts++;
		} else if (repo === undefined && DRAFT_ENDPOINT.test(word)) {
			repo = DRAFT_ENDPOINT.exec(word)?.[1];
		} else {
			return undefined;
		}
	}
	if (repo === undefined || repo === PLACEHOLDER || methods > 1 || drafts !== 1 || heads !== 1 || head === undefined || head === "") return undefined;
	const slug = repo.toLowerCase();
	return {
		branch: head,
		check: (session) => {
			const url = onlyPushUrl(session);
			return url !== undefined && remoteSlug(url) === slug;
		},
	};
}

// The delivery the whole command reads as and the directory it names: `cd <dir> && git push …`,
// `git -C <dir> push …`, or a draft pull request with or without the leading `cd` (dir undefined without it).
function deliveryOf(command: string): { dir: string | undefined; delivery: Delivery } | undefined {
	const cd = leadingCd(command);
	const argv = literalArgv(cd?.rest ?? command);
	if (argv === undefined) return undefined;
	let dir = cd?.dir;
	let delivery: Delivery | undefined;
	if (argv[0] === "git" && argv[1] === "push" && cd !== undefined) {
		delivery = pushShape(argv.slice(2));
	} else if (argv[0] === "git" && argv[1] === "-C" && argv[3] === "push" && cd === undefined && literalAbsolute(argv[2])) {
		dir = argv[2];
		delivery = pushShape(argv.slice(4));
	} else if (argv[0] === "gh" && argv[1] === "api") {
		delivery = draftShape(argv.slice(2));
	}
	return delivery === undefined ? undefined : { dir, delivery };
}

// Whether the whole command is a delivery from the cloud session's checkout, which skips the dialog. The Bash tool
// keeps its own cwd, which no event tells the guard, so the session cwd is no reading of where a command runs: a push
// names its checkout with `git -C <absolute path>` or a leading `cd <absolute path> && `. A draft pull request without
// that `cd` runs nowhere in particular; it goes only to a session checkout a delivery already recorded, never records
// one, and is judged by that checkout's recorded branch and session remote.
export async function exemptDelivery(host: Host, state: Map<string, CloudCheckout>, command: string, sessionCwd: string): Promise<boolean> {
	if ((await host.env("CLAUDE_CODE_REMOTE")) !== "true") return false;
	const read = deliveryOf(command);
	if (read === undefined) return false;
	const { dir, delivery } = read;
	if (dir === undefined) {
		for (const checkout of state.values()) {
			if (checkout.branch !== delivery.branch) continue;
			const remote = await sessionRemote(host, checkout);
			if (remote !== undefined && delivery.check(remote)) return true;
		}
		return false;
	}
	const real = await host.stat(dir);
	if (real?.kind !== "dir" || real.realPath === undefined) return false;
	const current = await host.run(["git", "symbolic-ref", "--quiet", "--short", "HEAD"], { cwd: dir, timeoutMs: 10_000 });
	if (current.isTruncated) throw new Error(`git symbolic-ref HEAD in ${dir}: output was truncated`);
	if (current.exitCode !== 0 || current.stdout.trim() !== delivery.branch) return false;
	const checkout = await sessionCheckout(host, state, dir, sessionCwd);
	if (checkout === undefined || checkout.branch !== delivery.branch || checkout.root !== real.realPath) return false;
	const remote = await sessionRemote(host, checkout);
	return remote !== undefined && delivery.check(remote);
}
