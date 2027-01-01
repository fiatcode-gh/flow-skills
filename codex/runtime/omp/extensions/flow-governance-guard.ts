// Generated from omp/extensions/flow-governance-guard.ts
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import {
	appendFileSync,
	closeSync,
	copyFileSync,
	existsSync,
	fstatSync,
	mkdirSync,
	mkdtempSync,
	openSync,
	readdirSync,
	readFileSync,
	readSync,
	realpathSync,
	renameSync,
	rmSync,
	statSync,
	utimesSync,
	writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { agentName } from "../lib/agent-name.ts";
import { expandToolPath, nonFileUrlPath } from "../lib/tool-path.ts";
import { commandStart, expandVars, parseShell, recordAssignments } from "../lib/shell-words.ts";

type ToolInput = Record<string, unknown>;
type GateKind = "contract" | "plan" | "implementation";
type GateAction = "present" | "approve" | "accept" | "status" | "clear";

type ApprovalRecord = {
	path: string;
	sha256: string;
	approvedAt: string;
};

type AcceptanceRecord = {
	head: string;
	tree: string;
	fingerprint: string;
	recordedAt: string;
	source: string;
};

type ScopeState = {
	approvals?: Partial<Record<GateKind, ApprovalRecord>>;
	acceptance?: AcceptanceRecord;
};

type GateState = {
	version: 1;
	scopes: Record<string, ScopeState>;
};

type Presentation = {
	scope: string;
	kind: GateKind;
	root: string;
	path: string;
	displayPath: string;
	sha256: string;
	summary: string;
	presentedAt: number;
};

// Strictly increasing wall-clock milliseconds, so two records written in the same millisecond still order.
let lastStamp = 0;
function stamp(): number {
	lastStamp = Math.max(Date.now(), lastStamp + 1);
	return lastStamp;
}

// A record made after the contract revision was presented was made against that revision and survives its approval.
function recordedSince(at: string | undefined, presentedAt: number): boolean {
	return at !== undefined && Date.parse(at) >= presentedAt;
}

type GateManifest = {
	scope?: string;
	contract?: string;
	plan?: string;
};

const STATE_RELATIVE_PATH = ".flow/runtime/gates.json";
const PLANNER = "flow-planner";
const WRITERS = new Set(["flow-plan-executor", "flow-implementer"]);
// A `sonic` is a writer on gated work only when it carries a Flow gate block.
const SONIC = "sonic";
const VERIFIER = "flow-evidence-verifier";
const GATE_HEADER = "flow gate:";
const ACCEPT_ORDER_HINT =
	"flow_gate accept must complete before the dependent flow-evidence-verifier dispatch; do not issue both in the same parallel tool batch";

// Tools that write files at paths named in their input. `edit` carries its
// targets in `path`/`_path` (replace/patch modes and OMP's normalized hashline input),
// `paths`, `edits[].rename` (patch mode) and the raw `input`/`_input` text of the
// hashline, apply_patch and sloppy modes. `ast_edit` also covers directories and
// globs (astEditBlock). Not covered: bash (a prompt rule in the profiles, plus the `cwd` check in the hook) and eval writes.
const FILE_WRITE_TOOLS = new Set(["write", "edit", "ast_edit"]);
const INPUT_PATH_LINES = [
	/^\[(.+)\]\s*$/, // hashline header `[PATH#TAG]`
	/^\s*¶+(.+?)\s*$/, // legacy hashline header
	/^\s*MV\s+(.+?)\s*$/, // hashline rename destination
	/^\s*\*{3}\s+(?:Add|Update|Delete|Edit)\s+File:\s*(.+?)\s*$/i, // apply_patch and sloppy
	/^\s*\*{3}\s+Move\s+to:\s*(.+?)\s*$/i, // apply_patch rename destination
];
const RUNTIME_WRITE_REASON =
	"Only flow_gate writes .flow/runtime/; a hand-written record is not an approval. Use flow_gate present/approve, accept or clear instead.";
const GIT_WRITE_REASON =
	"File tools do not write under .git/: repo-local git config, attributes and excludes feed the acceptance fingerprint, so a change there would move or hide what flow_gate accept recorded.";
const BASH_CWD_REASON =
	"This bash cwd is inside .flow/runtime/. The profile prompt rule matches the command text only, so a relative path run from here would not prompt. Only flow_gate writes that directory.";
const AST_NO_TARGET_REASON =
	"ast_edit without a path, _path or paths target walks the working directory, which can reach .flow/runtime/ gate state; name a target.";

// Git output above this size fails closed instead of being truncated.
const GIT_OUTPUT_LIMIT = 256 * 1024 * 1024;

// Lines logged under this heading in a PLAN.md stay outside the plan's digest, so an in-scope amendment keeps the approval current.
const AMENDMENTS_HEADING = Buffer.from("## In-scope amendments");

// Offset just past the last line that is exactly the amendments heading (its newline included), or undefined.
// A `\r\n` line, a deeper heading or one with trailing text does not count. The last one binds, so an earlier
// heading line (quoted in a code fence, say) stays inside the digest.
function amendmentsStart(bytes: Buffer): number | undefined {
	for (let at = bytes.lastIndexOf(AMENDMENTS_HEADING); at !== -1; at = at === 0 ? -1 : bytes.lastIndexOf(AMENDMENTS_HEADING, at - 1)) {
		if (at > 0 && bytes[at - 1] !== 0x0a) continue;
		const end = at + AMENDMENTS_HEADING.length;
		if (end === bytes.length) return end;
		if (bytes[end] === 0x0a) return end + 1;
	}
	return undefined;
}

// A plan is hashed through its amendments heading; every other kind, and a plan without the heading, whole.
function artifactDigest(kind: GateKind, bytes: Buffer): string {
	const end = kind === "plan" ? amendmentsStart(bytes) : undefined;
	return createHash("sha256")
		.update(end === undefined ? bytes : bytes.subarray(0, end))
		.digest("hex");
}

// Non-blank lines under a plan's amendments heading; counted for status, never judged.
function amendmentCount(bytes: Buffer): number {
	const start = amendmentsStart(bytes);
	if (start === undefined) return 0;
	return bytes.subarray(start).toString("utf8").split("\n").filter((line) => line.trim() !== "").length;
}

// Bounded so a stalled git (unreachable mount, remote GIT_DIR) cannot hold every file tool; callers treat a failure as
// "outside git" and fall back to the working directory.
function git(cwd: string, args: string[]): string {
	return execFileSync("git", args, {
		cwd,
		encoding: "utf8",
		stdio: ["ignore", "pipe", "pipe"],
		timeout: 10_000,
	}).trimEnd();
}

function repoRoot(cwd: string): string {
	return realpathSync(git(cwd, ["rev-parse", "--show-toplevel"]));
}

// The repository holding `path`, read from its nearest existing directory, or undefined when git finds none there.
function tryRepoRoot(path: string): string | undefined {
	let dir = resolve(path);
	while (!existsSync(dir) || !statSync(dir).isDirectory()) {
		const parent = dirname(dir);
		if (parent === dir) return undefined;
		dir = parent;
	}
	try {
		return repoRoot(dir);
	} catch {
		return undefined;
	}
}

function noRepositoryError(dir: string): Error {
	return new Error(
		`Flow gates need a git repository, and ${dir} is not inside one. Name the repository: present the artifact by its absolute path inside a checkout's .flow/, pass repo=<a path inside the checkout> to accept, status or clear, or put absolute Contract and Plan paths in the Flow gate block.`,
	);
}

// The one other worktree of `sessionRoot`'s repository whose gate state records `scope`. A corrupt state throws.
function readState(root: string): GateState {
  const context = session.getStore();
  if (!context || context.root !== root) throw Error("unverified repository");
  return context.state;
}
function resolveFlowArtifact(root: string, inputPath: string): string {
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
	if (!existsSync(candidate)) throw new Error(`Flow gate artifact does not exist: ${candidate}`);
	const real = realpathSync(candidate);
	const realRel = relative(flowRoot, real);
	if (realRel === "" || realRel === ".." || realRel.startsWith(`..${sep}`) || isAbsolute(realRel)) {
		throw new Error(`Flow gate artifact escapes ${flowRoot}: ${candidate}`);
	}
	return real;
}

function artifactIdentity(root: string, inputPath: string, kind: GateKind): { path: string; sha256: string; amendments: number } {
	const path = resolveFlowArtifact(root, inputPath);
	const bytes = readFileSync(path);
	return { path, sha256: artifactDigest(kind, bytes), amendments: kind === "plan" ? amendmentCount(bytes) : 0 };
}

// An artifact's path relative to the repository root, `/`-separated: the form an approval record stores.
function rootRelativePath(root: string, path: string): string {
	return relative(root, path).split(sep).join("/");
}

// The root-relative path an approval record names. An older record holds an absolute path: it is read from its last
// `/.flow/` segment on, so a moved checkout still matches; one without that segment is kept and never matches.
function recordedArtifactPath(stored: string): string {
	if (!isAbsolute(stored)) return stored;
	const normalized = stored.replaceAll("\\", "/");
	const at = normalized.lastIndexOf("/.flow/");
	return at === -1 ? stored : normalized.slice(at + 1);
}

function gitBytes(root: string, args: string[], env?: NodeJS.ProcessEnv): Buffer {
	return execFileSync("git", args, { cwd: root, env, stdio: ["ignore", "pipe", "pipe"], maxBuffer: GIT_OUTPUT_LIMIT });
}

function headRevision(root: string): string {
	try {
		return git(root, ["rev-parse", "--verify", "--quiet", "HEAD"]);
	} catch (error) {
		// `--verify --quiet` exits 1 without output only when HEAD names no commit yet.
		if ((error as { status?: unknown }).status === 1) return "UNBORN";
		throw error;
	}
}

// The tree `git add -A` would write for the working tree: tracked and untracked files, ignore rules applied. It is
// built in a scratch index and a scratch object directory that reads the real one as an alternate, so nothing is
// written into the repository.
function worktreeTree(root: string): string {
	const index = git(root, ["rev-parse", "--path-format=absolute", "--git-path", "index"]);
	const objects = git(root, ["rev-parse", "--path-format=absolute", "--git-path", "objects"]);
	const scratch = mkdtempSync(join(tmpdir(), "flow-gate-tree-"));
	try {
		const scratchIndex = join(scratch, "index");
		if (existsSync(index)) {
			copyFileSync(index, scratchIndex);
			// Git's racy-entry check compares entry mtimes with the index's own mtime; keep it, or a same-size
			// rewrite in the second of the last index write looks clean and `add -A` keeps the stale blob.
			const { atime, mtime } = statSync(index);
			utimesSync(scratchIndex, atime, mtime);
		}
		const scratchObjects = join(scratch, "objects");
		mkdirSync(scratchObjects);
		const env = {
			...process.env,
			GIT_INDEX_FILE: scratchIndex,
			GIT_OBJECT_DIRECTORY: scratchObjects,
			// The variable is `:`-separated; a C-quoted entry keeps a path that holds `:` whole.
			GIT_ALTERNATE_OBJECT_DIRECTORIES: `"${objects.replace(/[\\"]/g, "\\$&")}"`,
		};
		gitBytes(root, ["add", "-A", "--", "."], env);
		return gitBytes(root, ["write-tree"], env).toString("utf8").trim();
	} finally {
		rmSync(scratch, { recursive: true, force: true });
	}
}

// Index entries of the paths staged differently from `base` and edited again in the working tree: the tree above
// reads only the working tree, so a change staged and then reverted would otherwise leave no trace.
function mixedEntries(root: string, base: string): Buffer {
	const stagedPaths = gitBytes(root, ["diff", "--cached", "--name-only", "-z", "--no-ext-diff", base, "--", "."]);
	const editedPaths = gitBytes(root, ["diff", "--name-only", "-z", "--no-ext-diff", "--no-textconv", "--", "."]);
	const staged = new Set(stagedPaths.toString("utf8").split("\0").filter(Boolean));
	const edited = editedPaths.toString("utf8").split("\0").filter(Boolean);
	const mixed = edited.filter((path) => staged.has(path)).sort();
	if (mixed.length === 0) return Buffer.alloc(0);
	return gitBytes(root, ["--literal-pathspecs", "ls-files", "-s", "-z", "--", ...mixed]);
}

// `head` is for messages only: a commit of the accepted tree keeps the fingerprint.
function worktreeIdentity(root: string): { head: string; tree: string; fingerprint: string } {
	const head = headRevision(root);
	// An unborn repository compares its staged paths against the empty tree.
	const base = head === "UNBORN" ? git(root, ["hash-object", "-t", "tree", "/dev/null"]) : "HEAD";
	const tree = worktreeTree(root);
	const mixed = mixedEntries(root, base);
	const hash = createHash("sha256");
	hash.update(`tree\0${tree}`);
	if (mixed.length > 0) {
		hash.update("\0mixed\0");
		hash.update(mixed);
	}
	return { head, tree, fingerprint: hash.digest("hex") };
}

function presentationKey(scope: string, kind: GateKind): string {
	return `${scope}\0${kind}`;
}

function getString(input: ToolInput, key: string): string | undefined {
	const value = input[key];
	return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function gateKind(input: ToolInput): GateKind | undefined {
	const value = getString(input, "kind");
	return value === "contract" || value === "plan" || value === "implementation" ? value : undefined;
}

function gateAction(input: ToolInput): GateAction | undefined {
	const value = getString(input, "action");
	return value === "present" || value === "approve" || value === "accept" || value === "status" || value === "clear"
		? value
		: undefined;
}

const GATE_KINDS: readonly GateKind[] = ["contract", "plan", "implementation"];

// A list parameter: split on `,`, trimmed, empty items and repeats dropped, order kept.
function listParam(input: ToolInput, key: string): string[] {
	const value = input[key];
	if (typeof value !== "string") return [];
	return [...new Set(value.split(",").map((item) => item.trim()).filter((item) => item !== ""))];
}

type GateTarget = { scope: string; kind: GateKind };

// Every scope × kind pair an approve names: scopes in the order given, kinds in contract, plan, implementation
// order. Undefined when no scope or kind is named or any kind is unknown.
function approvalTargets(input: ToolInput): GateTarget[] | undefined {
	const scopes = listParam(input, "scope");
	const kinds = listParam(input, "kind");
	if (scopes.length === 0 || kinds.length === 0) return undefined;
	if (!kinds.every((kind) => (GATE_KINDS as readonly string[]).includes(kind))) return undefined;
	return scopes.flatMap((scope) => GATE_KINDS.filter((kind) => kinds.includes(kind)).map((kind) => ({ scope, kind })));
}

function normalizeManifestValue(raw: string): string | undefined {
	let value = raw.trim();
	const first = value[0];
	if (value.length >= 2 && (first === "`" || first === '"' || first === "'") && value.at(-1) === first) {
		value = value.slice(1, -1).trim();
	}
	return value || undefined;
}

// Mirror of `repairDoubleEncodedJsonString` in @oh-my-pi/pi-tui `src/tools/task-repair-args.ts` (OMP 18.8.4).
// OMP applies it to `task`, `context` and each `tasks[].task` after this hook runs, so the guard must read
// the text the child receives: a double-encoded task has no `Flow gate:` line until it is unescaped.
function repairDoubleEncodedTaskText(value: string): string {
	if (!value.includes("\\")) return value;
	let signature = /\\(?:["\\/]|u[0-9a-fA-F]{4})/.test(value);
	for (let i = 0, count = 0; !signature && i < value.length; i += 1) {
		if (value.charCodeAt(i) !== 0x5c) continue;
		count += 1;
		signature = count >= 2;
		i += 1;
	}
	if (!signature) return value;
	try {
		const decoded: unknown = JSON.parse(`"${value}"`);
		return typeof decoded === "string" ? decoded : value;
	} catch {
		return value;
	}
}

// `undefined` means the text has no Flow gate block at all, which differs from a block with no usable fields.
// The block is the bullets right after the header; the first other non-blank line ends it, so a later
// `- Contract:` bullet in the brief's own lists is never read as a manifest value.
function parseManifest(task: unknown): GateManifest | undefined {
	if (typeof task !== "string") return undefined;
	const lines = repairDoubleEncodedTaskText(task).split(/\r?\n/);
	const start = lines.findIndex((line) => line.trim().toLowerCase() === GATE_HEADER);
	if (start < 0) return undefined;
	const result: GateManifest = {};
	for (let i = start + 1; i < lines.length; i += 1) {
		const line = lines[i];
		if (line.trim() === "") continue;
		if (!/^\s*-/.test(line)) break;
		const match = line.match(/^\s*-\s*(Scope|Contract|Plan):\s*(.+?)\s*$/i);
		if (!match) continue;
		const key = match[1].toLowerCase();
		const value = normalizeManifestValue(match[2]);
		if (!value) continue;
		if (key === "scope") result.scope = value;
		if (key === "contract") result.contract = value;
		if (key === "plan") result.plan = value;
	}
	return result;
}

// Whether a scope and kind has a presentation waiting for `approve`. The map lives in the extension instance.
type IsPresented = (scope: string, kind: GateKind) => boolean;

function approvalError(root: string, scope: string, kind: GateKind, manifestPath: string, isPresented: IsPresented): string | undefined {
	const state = readState(root);
	const approval = state.scopes[scope]?.approvals?.[kind];
	// An approve issued in the same tool batch as this dispatch has not run yet: say that, not that the artifact moved.
	const pending = isPresented(scope, kind)
		? `scope ${scope}: ${kind} approval is presented but not recorded yet; flow_gate approve must finish before this dispatch, so do not issue both in the same tool batch`
		: undefined;
	if (!approval) return pending ?? `scope ${scope}: no recorded ${kind} approval`;
	const current = artifactIdentity(root, manifestPath, kind);
	if (rootRelativePath(root, current.path) !== recordedArtifactPath(approval.path)) {
		return `scope ${scope}: ${kind} path is not the approved artifact`;
	}
	if (current.sha256 !== approval.sha256) return pending ?? `scope ${scope}: ${kind} artifact changed after approval`;
	return undefined;
}

const BLOCK_PLACEMENT = "the block may be in the task text or the shared context";

function writerGateError(root: string, scope: string, contract: string, plan: string, isPresented: IsPresented): string | undefined {
	const contractError = approvalError(root, scope, "contract", contract, isPresented);
	if (contractError) return contractError;
	if (plan.toUpperCase() === "NONE") return approvalError(root, scope, "implementation", contract, isPresented);
	return approvalError(root, scope, "plan", plan, isPresented);
}

function verifierGateError(root: string, scope: string): string | undefined {
	const acceptance = readState(root).scopes[scope]?.acceptance;
	if (!acceptance) return `scope ${scope}: no acceptance/closure recorded for the current repository state; ${ACCEPT_ORDER_HINT}`;
	const current = worktreeIdentity(root);
	if (current.fingerprint !== acceptance.fingerprint) {
		return `scope ${scope}: repository state changed after acceptance/closure (accepted at ${acceptance.head}, now at ${current.head}); ${ACCEPT_ORDER_HINT}`;
	}
	return undefined;
}

// Cheap screen: text naming neither tool skips every git call.
const PUBLISH_TOOLS = /\b(?:git|gh)\b/;
// Read only when the lexer cannot: the text test that stands in for the parsed walk.
const PUBLISH_FALLBACK = /\bgit\b[^\n]*\bpush\b|\bgh\s+pr\s+(create|merge)\b/;

type Publication = { cmd: string; dir: string | undefined };

// `raw` with `~`, `$HOME`, `${HOME}` and same-text variables expanded (a `HOME` the text set wins), or undefined while an expansion remains.
function expandDir(current: string | undefined, raw: string, vars: Map<string, string>): string | undefined {
	if (current === undefined) return undefined;
	const home = homedir();
	const expanded = expandVars(raw.replace(/^~(?=\/|$)/, home), vars).replace(/\$\{HOME\}|\$HOME(?![A-Za-z0-9_])/g, home);
	if (expanded.includes("$") || expanded.includes("`")) return undefined;
	return resolve(current, expanded);
}

// Every publication the bash text would run, with the directory it runs in (undefined when the shell alone could say).
function publicationTargets(command: string, start: string): Publication[] {
	const pipelines = parseShell(command);
	if (pipelines === undefined) {
		const match = PUBLISH_FALLBACK.exec(command);
		if (!match) return [];
		return [{ cmd: match[1] ? `gh pr ${match[1]}` : "git push", dir: start }];
	}
	const found: Publication[] = [];
	const vars = new Map<string, string>();
	// One directory per subshell group (0 is the top level): a group starts in its parent's directory, and a `cd` in it moves no sibling.
	const dirs = new Map<number, string | undefined>([[0, start]]);
	for (const pipeline of pipelines) {
		for (const cmd of pipeline) {
			let parent = 0;
			for (const id of cmd.groups) {
				if (!dirs.has(id)) dirs.set(id, dirs.get(parent));
				parent = id;
			}
			const at = commandStart(cmd);
			if (at < cmd.words.length) checkPublication(cmd.words.slice(at).map((word) => word.text), parent);
			recordAssignments(cmd, vars);
		}
	}
	return found;

	function checkPublication(w: string[], group: number): void {
		const name = basename(w[0]);
		if (name === "cd" || name === "pushd") {
			const target = w[1];
			dirs.set(group, target === undefined ? homedir() : target === "-" ? undefined : expandDir(dirs.get(group), target, vars));
		} else if (name === "git") {
			let dir = dirs.get(group);
			let i = 1;
			let residual = false;
			for (; i < w.length && w[i].startsWith("-"); i++) {
				const option = w[i];
				if (option === "-C") dir = i + 1 < w.length ? expandDir(dir, w[++i], vars) : undefined;
				else if (option === "-c") i++;
				else if (/^--(?:git-dir|work-tree)(?:=|$)/.test(option)) {
					residual = true;
					break;
				}
			}
			if (!residual && w[i] === "push") found.push({ cmd: "git push", dir });
		} else if (name === "gh" && w[1] === "pr" && (w[2] === "create" || w[2] === "merge")) {
			if (!w.some((word) => word === "-R" || word === "--repo" || word.startsWith("--repo="))) {
				found.push({ cmd: `gh pr ${w[2]}`, dir: dirs.get(group) });
			}
		}
	}
}

// The refusal for the first publication aimed at a repository whose recorded acceptances all miss its current tree.
// A corrupt gate state throws: the caller fails closed.
function publicationError(sessionCwd: string, input: ToolInput): string | undefined {
	const command = input.command;
	if (typeof command !== "string" || !PUBLISH_TOOLS.test(command)) return undefined;
	const start = typeof input.cwd === "string" ? resolve(sessionCwd, expandToolPath(input.cwd)) : sessionCwd;
	const fingerprints = new Map<string, string>();
	for (const { cmd, dir } of publicationTargets(command, start)) {
		if (dir === undefined) continue;
		const root = tryRepoRoot(dir);
		if (root === undefined) continue;
		const accepted = Object.entries(readState(root).scopes).filter(([, scopeState]) => scopeState.acceptance);
		if (accepted.length === 0) continue;
		let fingerprint = fingerprints.get(root);
		if (fingerprint === undefined) {
			fingerprint = worktreeIdentity(root).fingerprint;
			fingerprints.set(root, fingerprint);
		}
		if (accepted.some(([, scopeState]) => scopeState.acceptance?.fingerprint === fingerprint)) continue;
		const scopes = accepted.map(([scope]) => scope).sort();
		return `Flow governance guard refused this ${cmd} before it ran: no acceptance recorded in ${root} matches its current tree (stale: ${scopes.join(", ")}). Run the closure review, then flow_gate accept for the changed tree; or flow_gate clear a scope that is already integrated.`;
	}
	return undefined;
}

// The repository a Flow gate block reads: the one its absolute Contract and Plan paths sit in, else the session's.
// Relative paths in the block resolve against it.
function manifestRoot(manifest: GateManifest, sessionRoot: string | undefined): { root: string } | { error: string } {
	let first: string | undefined;
	for (const path of [manifest.contract, manifest.plan]) {
		if (path === undefined || path.toUpperCase() === "NONE" || !isAbsolute(path)) continue;
		const root = tryRepoRoot(dirname(path));
		if (root === undefined) return { error: `Flow gate path ${path} is not inside a git repository` };
		if (first === undefined) first = root;
		else if (root !== first) return { error: `Flow gate block names artifacts in more than one repository (${first}, ${root})` };
	}
	if (first !== undefined) return { root: first };
	if (sessionRoot !== undefined) return { root: sessionRoot };
	return {
		error: "Flow governance gate requires task dispatch from a git repository, or a Flow gate block with an absolute Contract or Plan path inside a checkout's .flow/",
	};
}

type GateRole = "planner" | "writer" | "verifier";

// Why a role's dispatch must not run, and the repository its check read (absent when the block is incomplete or
// names no repository), or undefined when it may run.
function roleGateError(
	role: GateRole,
	sessionRoot: string | undefined,
	manifest: GateManifest,
	isPresented: IsPresented,
): { error: string; root?: string } | undefined {
	const { scope, contract, plan } = manifest;
	const at = (check: (root: string) => string | undefined) => {
		const located = manifestRoot(manifest, sessionRoot);
		if ("error" in located) return { error: located.error };
		const error = check(located.root);
		return error === undefined ? undefined : { error, root: located.root };
	};
	if (role === "planner") {
		if (!scope || !contract) return { error: `flow-planner task must include Flow gate with Scope and Contract (${BLOCK_PLACEMENT})` };
		return at((root) => approvalError(root, scope, "contract", contract, isPresented));
	}
	if (role === "writer") {
		if (!scope || !contract || !plan) {
			return { error: `production writer task must include Flow gate with Scope, Contract, and Plan (${BLOCK_PLACEMENT})` };
		}
		return at((root) => writerGateError(root, scope, contract, plan, isPresented));
	}
	if (!scope) return { error: `flow-evidence-verifier task must include Flow gate with Scope (${BLOCK_PLACEMENT})` };
	return at((root) => verifierGateError(root, scope));
}

// `found` is the Flow gate block the agent reads, or undefined when it has none.
function isWriter(name: string | undefined, found: GateManifest | undefined): boolean {
	return (name !== undefined && WRITERS.has(name)) || (name === SONIC && found !== undefined);
}

// `shared` is the block in the call's context; a task's own block wins over it.
function isGatedAgent(agent: unknown, task: unknown, shared: GateManifest | undefined): boolean {
	const name = agentName(agent);
	return name === PLANNER || name === VERIFIER || isWriter(name, parseManifest(task) ?? shared);
}

function requestsGatedRole(input: ToolInput): boolean {
	const shared = parseManifest(input.context);
	if (isGatedAgent(input.agent, input.task, shared)) return true;
	return (
		Array.isArray(input.tasks) &&
		input.tasks.some((item) => !!item && typeof item === "object" && isGatedAgent((item as ToolInput).agent, (item as ToolInput).task, shared))
	);
}

// The repository this session last recorded `scope` in, when it differs from where a dispatch looked.
type ScopeHome = (scope: string) => string | undefined;

function taskGateErrors(sessionRoot: string | undefined, input: ToolInput, isPresented: IsPresented, scopeHome: ScopeHome): string[] {
	const errors: string[] = [];
	// The call's shared context reaches every child, so its block serves any task without one of its own.
	// The whole block comes from one place; fields are never merged.
	const shared = parseManifest(input.context);
	const check = (rawAgent: unknown, task: unknown, label: string) => {
		const agent = agentName(rawAgent);
		const found = parseManifest(task) ?? shared;
		const manifest = found ?? {};
		const role: GateRole | undefined =
			agent === PLANNER ? "planner" : isWriter(agent, found) ? "writer" : agent === VERIFIER ? "verifier" : undefined;
		if (role === undefined) return;
		const failure = roleGateError(role, sessionRoot, manifest, isPresented);
		if (!failure) return;
		const home = failure.root !== undefined && manifest.scope ? scopeHome(manifest.scope) : undefined;
		const hint =
			home !== undefined && home !== failure.root
				? `; this session recorded scope ${manifest.scope} in ${home}: put absolute Contract and Plan paths into that checkout in the Flow gate block`
				: "";
		errors.push(`${label}: ${failure.error}${hint}`);
	};

	check(input.agent, input.task, "task");
	if (Array.isArray(input.tasks)) {
		input.tasks.forEach((item, index) => {
			if (!item || typeof item !== "object") return;
			const record = item as ToolInput;
			check(record.agent, record.task, `tasks[${index}]`);
		});
	}
	return errors;
}

function writeTargets(input: ToolInput): string[] {
	const targets: string[] = [];
	const add = (value: unknown) => {
		if (typeof value === "string" && value.trim()) targets.push(value);
	};
	add(input.path);
	add(input._path);
	if (Array.isArray(input.paths)) input.paths.forEach(add);
	if (Array.isArray(input.edits)) {
		for (const entry of input.edits) if (entry && typeof entry === "object") add((entry as ToolInput).rename);
	}
	for (const key of ["input", "_input"]) {
		const text = input[key];
		if (typeof text !== "string") continue;
		for (const line of text.split(/\r?\n/)) {
			for (const pattern of INPUT_PATH_LINES) add(line.match(pattern)?.[1]);
		}
	}
	return targets.map(stripPathDecoration);
}

// Unwraps `[PATH#TAG]`, drops a trailing `#TAG` and matching quotes.
function stripPathDecoration(raw: string): string {
	let value = raw.trim();
	if (value.startsWith("[") && value.endsWith("]")) value = value.slice(1, -1).trim();
	value = value.replace(/#[0-9A-Fa-f]{4}$/, "");
	const first = value[0];
	if (value.length >= 2 && (first === '"' || first === "'") && value.at(-1) === first) value = value.slice(1, -1);
	return value;
}

// Where a write lands: the deepest existing ancestor realpathed, the missing tail re-appended.
function canonicalWritePath(absolute: string): string | undefined {
	const tail: string[] = [];
	for (let current = absolute; ; current = dirname(current)) {
		try {
			return resolve(realpathSync(current), ...tail);
		} catch {
			if (dirname(current) === current) return undefined;
			tail.unshift(basename(current));
		}
	}
}

function hasRuntimeSegment(path: string): boolean {
	const parts = path.split(sep);
	return parts.some((part, index) => part === ".flow" && parts[index + 1] === "runtime");
}

function isWithin(dir: string, path: string): boolean {
	const rel = relative(dir, path);
	return rel === "" || !(rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel));
}

// Every path a write target can land on: as written and with symlinks resolved. Throws when a path cannot be read.
function writeLocations(cwd: string, target: string): string[] {
	const absolute = resolve(cwd, nonFileUrlPath(target) ?? expandToolPath(target));
	const canonical = canonicalWritePath(absolute);
	return canonical === undefined ? [absolute] : [absolute, canonical];
}

function nearestRepoRoot(cwd: string): string {
	try {
		return repoRoot(cwd);
	} catch {
		// Outside git, the working directory is the only anchor.
		return canonicalWritePath(cwd) ?? cwd;
	}
}

// `<root>/.flow/runtime` with symlinks resolved, at the repository root and at the working directory: a write below
// it hits gate state even when `.flow` or `runtime` is a symlink and the written path names neither. The deepest
// existing ancestor anchors it, so a symlinked `.flow` counts before any gate state has been written.
function realRuntimeDirs(cwd: string): string[] {
	const dirs: string[] = [];
	for (const anchor of new Set([nearestRepoRoot(cwd), cwd])) {
		const dir = canonicalWritePath(resolve(anchor, STATE_RELATIVE_PATH, ".."));
		if (dir !== undefined) dirs.push(dir);
	}
	return dirs;
}

function writesFlowRuntime(cwd: string, input: ToolInput): boolean {
	try {
		const runtimeDirs = realRuntimeDirs(cwd);
		return writeTargets(input).some((target) =>
			writeLocations(cwd, target).some((path) => hasRuntimeSegment(path) || runtimeDirs.some((dir) => isWithin(dir, path))),
		);
	} catch {
		return true;
	}
}

// The `.git` directory or gitfile under the repository root, and the common git directory. A linked worktree's `.git`
// is a file and the directory it names (the common dir) lies outside the worktree root, so the common dir is protected
// by its own path.
type GitGuard = { root: string; commonDir: string | undefined };

function gitGuard(cwd: string): GitGuard {
	let commonDir: string | undefined;
	try {
		commonDir = realpathSync(git(cwd, ["rev-parse", "--path-format=absolute", "--git-common-dir"]));
	} catch {
		// Outside git there is no common dir; the root fallback below covers a `.git` under the working directory.
	}
	return { root: nearestRepoRoot(cwd), commonDir };
}

function isGitPath(guard: GitGuard, path: string): boolean {
	if (guard.commonDir !== undefined && isWithin(guard.commonDir, path)) return true;
	return isWithin(guard.root, path) && relative(guard.root, path).split(sep).includes(".git");
}

function writesGit(cwd: string, input: ToolInput): boolean {
	try {
		const guard = gitGuard(cwd);
		return writeTargets(input).some((target) => writeLocations(cwd, target).some((path) => isGitPath(guard, path)));
	} catch {
		return true;
	}
}


import { AsyncLocalStorage } from "node:async_hooks";
const session = new AsyncLocalStorage<{root:string, state:GateState}>();
export function checkTask(root:string, state:GateState, input:ToolInput) {
    return session.run({root,state}, () => taskGateErrors(root,input,()=>false,()=>undefined));
}
export { artifactIdentity, worktreeIdentity, rootRelativePath, parseManifest,
         writesGit, writesFlowRuntime, writeTargets, publicationTargets };
export type {GateState, GateKind};
