/**
 * flow-skills — Claude Code flow-guard: the dispatch and resume gate on `agent.spawn`.
 *
 * Invariant (OMP's flow-governance-guard and flow-evidence-guard): a planner, a production writer or the evidence
 * verifier starts, or resumes, only from a brief whose Flow gate block names approvals and an acceptance that are
 * current, and a verifier only with a complete evidence capsule. OMP's `approvalError`, `writerGateError`,
 * `verifierGateError`, `manifestRoot`, `roleGateError` and `taskGateErrors` under their names, async over `Host`, for
 * the Agent tool's one `subagentType` and one `prompt`. Agent names lose this plugin's `fiatcode:` prefix;
 * `flow-mechanical` (and Claude Code's `general-purpose`) is a writer when its prompt holds a block, where OMP has
 * `sonic`. A resume is checked like a dispatch, from the resuming message's block when it has one, else from the
 * brief the child was spawned with. Off Linux or below the version floor every gated spawn is refused.
 */
import type { GateModuleState } from "./gate.ts";
import { isPresented as presentedIn } from "./gate.ts";
import type { Host } from "./host.ts";
import { dirname, isAbsolute } from "./node-shims.ts";
import { agentName } from "./omp/agent-name.ts";
import { missingCapsuleMarkers } from "./omp/evidence.ts";
import {
	ACCEPT_ORDER_HINT,
	type GateKind,
	type GateManifest,
	parseManifest,
	PLANNER,
	recordedArtifactPath,
	VERIFIER,
	WRITERS,
} from "./omp/governance.ts";
import { artifactIdentity, readState, rootRelativePath, tryRepoRoot, worktreeWithScope } from "./record.ts";
import { gateAvailability } from "./scope.ts";
import { worktreeIdentity } from "./tree.ts";

type IsPresented = (scope: string, kind: GateKind) => boolean;
type GateRole = "planner" | "writer" | "verifier";

// Writers on gated work only when their brief carries a Flow gate block (OMP's `sonic`).
const BLOCK_WRITERS: Record<string, true> = { "flow-mechanical": true, "general-purpose": true };
const BLOCK_PLACEMENT = "put the block in the subagent prompt";
const LABEL = "subagent";
const DISPATCH_HINT =
	"Use flow_gate to present/approve the current artifact revision or record acceptance/closure, then retry with the Flow gate manifest.";
const RESUME_HINT =
	"A message that resumes a finished agent is checked like a dispatch: approve the current artifact first, or start a fresh agent.";

async function approvalError(
	host: Host,
	root: string,
	scope: string,
	kind: GateKind,
	manifestPath: string,
	isPresented: IsPresented,
): Promise<string | undefined> {
	const approval = (await readState(host, root)).scopes[scope]?.approvals?.[kind];
	// An approve issued in the same tool batch as this dispatch has not run yet: say that, not that the artifact moved.
	const pending = isPresented(scope, kind)
		? `scope ${scope}: ${kind} approval is presented but not recorded yet; flow_gate approve must finish before this dispatch, so do not issue both in the same tool batch`
		: undefined;
	if (!approval) return pending ?? `scope ${scope}: no recorded ${kind} approval`;
	const current = await artifactIdentity(host, root, manifestPath, kind);
	if (rootRelativePath(root, current.path) !== recordedArtifactPath(approval.path)) {
		return `scope ${scope}: ${kind} path is not the approved artifact`;
	}
	if (current.sha256 !== approval.sha256) return pending ?? `scope ${scope}: ${kind} artifact changed after approval`;
	return undefined;
}

async function writerGateError(
	host: Host,
	root: string,
	scope: string,
	contract: string,
	plan: string,
	isPresented: IsPresented,
): Promise<string | undefined> {
	const contractError = await approvalError(host, root, scope, "contract", contract, isPresented);
	if (contractError) return contractError;
	if (plan.toUpperCase() === "NONE") return await approvalError(host, root, scope, "implementation", contract, isPresented);
	return await approvalError(host, root, scope, "plan", plan, isPresented);
}

async function verifierGateError(host: Host, root: string, scope: string): Promise<string | undefined> {
	const acceptance = (await readState(host, root)).scopes[scope]?.acceptance;
	if (!acceptance) return `scope ${scope}: no acceptance/closure recorded for the current repository state; ${ACCEPT_ORDER_HINT}`;
	const current = await worktreeIdentity(host, root);
	if (current.fingerprint !== acceptance.fingerprint) {
		return `scope ${scope}: repository state changed after acceptance/closure (accepted at ${acceptance.head}, now at ${current.head}); ${ACCEPT_ORDER_HINT}`;
	}
	return undefined;
}

// The repository a Flow gate block reads: the one its absolute Contract and Plan paths sit in, else the session's.
// Relative paths in the block resolve against it.
async function manifestRoot(host: Host, manifest: GateManifest, sessionRoot: string | undefined): Promise<{ root: string } | { error: string }> {
	let first: string | undefined;
	for (const path of [manifest.contract, manifest.plan]) {
		if (path === undefined || path.toUpperCase() === "NONE" || !isAbsolute(path)) continue;
		const root = await tryRepoRoot(host, dirname(path));
		if (root === undefined) return { error: `Flow gate path ${path} is not inside a git repository` };
		if (first === undefined) first = root;
		else if (root !== first) return { error: `Flow gate block names artifacts in more than one repository (${first}, ${root})` };
	}
	if (first !== undefined) return { root: first };
	if (sessionRoot !== undefined) return { root: sessionRoot };
	return {
		error: "Flow governance gate requires subagent dispatch from a git repository, or a Flow gate block with an absolute Contract or Plan path inside a checkout's .flow/",
	};
}

// Why a role's dispatch must not run, and the repository its check read (absent when the block is incomplete or
// names no repository), or undefined when it may run.
async function roleGateError(
	host: Host,
	role: GateRole,
	sessionRoot: string | undefined,
	manifest: GateManifest,
	isPresented: IsPresented,
): Promise<{ error: string; root?: string } | undefined> {
	const { scope, contract, plan } = manifest;
	const at = async (check: (root: string) => Promise<string | undefined>) => {
		const located = await manifestRoot(host, manifest, sessionRoot);
		if ("error" in located) return { error: located.error };
		const error = await check(located.root);
		return error === undefined ? undefined : { error, root: located.root };
	};
	if (role === "planner") {
		if (!scope || !contract) return { error: `flow-planner task must include Flow gate with Scope and Contract (${BLOCK_PLACEMENT})` };
		return await at((root) => approvalError(host, root, scope, "contract", contract, isPresented));
	}
	if (role === "writer") {
		if (!scope || !contract || !plan) {
			return { error: `production writer task must include Flow gate with Scope, Contract, and Plan (${BLOCK_PLACEMENT})` };
		}
		return await at((root) => writerGateError(host, root, scope, contract, plan, isPresented));
	}
	if (!scope) return { error: `flow-evidence-verifier task must include Flow gate with Scope (${BLOCK_PLACEMENT})` };
	return await at((root) => verifierGateError(host, root, scope));
}

// The gate an agent passes with a brief whose block is `found` (undefined: no block); undefined when it is not gated.
function roleOf(name: string | undefined, found: GateManifest | undefined): GateRole | undefined {
	if (name === PLANNER) return "planner";
	if (name === VERIFIER) return "verifier";
	if (name === undefined) return undefined;
	if (WRITERS.has(name) || (BLOCK_WRITERS[name] === true && found !== undefined)) return "writer";
	return undefined;
}

// For a hint: the repository this session recorded `scope` in, else a linked worktree that records it.
async function scopeHome(host: Host, gate: GateModuleState, sessionRoot: string | undefined, scope: string): Promise<string | undefined> {
	const remembered = gate.scopeRoots.get(scope);
	if (remembered !== undefined || sessionRoot === undefined) return remembered;
	try {
		return await worktreeWithScope(host, sessionRoot, scope);
	} catch {
		return undefined;
	}
}

// The gate errors of one brief for `role`, each led by `label`; empty when it may run. A corrupt record throws.
async function taskGateErrors(
	host: Host,
	gate: GateModuleState,
	sessionRoot: string | undefined,
	role: GateRole,
	brief: unknown,
	label: string,
): Promise<string[]> {
	const manifest = parseManifest(brief) ?? {};
	const failure = await roleGateError(host, role, sessionRoot, manifest, presentedIn(gate));
	if (!failure) return [];
	const home = failure.root !== undefined && manifest.scope ? await scopeHome(host, gate, sessionRoot, manifest.scope) : undefined;
	const hint =
		home !== undefined && home !== failure.root
			? `; this session recorded scope ${manifest.scope} in ${home}: put absolute Contract and Plan paths into that checkout in the Flow gate block`
			: "";
	return [`${label}: ${failure.error}${hint}`];
}

// OMP's evidence-capsule refusal for a verifier brief, or undefined when the capsule is complete.
function capsuleRefusal(brief: unknown, label: string): string | undefined {
	const missing = missingCapsuleMarkers(brief);
	if (missing.length === 0) return undefined;
	return (
		`Flow evidence-capsule preflight failed: ${label}: missing ${missing.join(", ")}. ` +
		"Each flow-evidence-verifier task must declare one bounded capsule before dispatch."
	);
}

// This plugin's agents arrive as `fiatcode:<name>`; exactly that prefix goes, so another plugin's agent keeps its name.
function bareAgentName(host: Host, agent: unknown): string | undefined {
	const name = agentName(agent);
	const prefix = `${host.pluginName}:`;
	return name?.startsWith(prefix) ? name.slice(prefix.length) : name;
}

async function readBrief(host: Host, agentId: string): Promise<string | undefined> {
	try {
		return await host.childBrief(agentId);
	} catch {
		return undefined;
	}
}

// The reason an `agent.spawn` must not run, or undefined.
export async function spawnRefusal(host: Host, gate: GateModuleState, e: Record<string, unknown>): Promise<string | undefined> {
	const name = bareAgentName(host, e.subagentType);
	let brief: unknown = e.prompt;
	let label = LABEL;
	let hint = DISPATCH_HINT;
	const resume = e.resume;
	if (resume !== null && typeof resume === "object") {
		const agentId = (resume as Record<string, unknown>).agentId;
		const id = typeof agentId === "string" && agentId !== "" ? agentId : undefined;
		if (parseManifest(brief) === undefined) brief = id === undefined ? undefined : await readBrief(host, id);
		if (brief === undefined) {
			const gatedByName = name === PLANNER || name === VERIFIER || (name !== undefined && (WRITERS.has(name) || BLOCK_WRITERS[name] === true));
			if (!gatedByName) return undefined;
			return `Flow governance preflight failed closed: cannot read the brief of resumed agent ${id ?? "(no id)"}; start a fresh agent with the Flow gate block.`;
		}
		label = `resumed agent ${id}`;
		hint = RESUME_HINT;
	}
	const role = roleOf(name, parseManifest(brief));
	if (role === undefined) return undefined;
	const unavailable = await gateAvailability(host);
	if (unavailable !== undefined) return unavailable;
	const reasons: string[] = [];
	try {
		const sessionRoot = await tryRepoRoot(host, await host.sessionCwd());
		const errors = await taskGateErrors(host, gate, sessionRoot, role, brief, label);
		if (errors.length > 0) reasons.push(`Flow governance preflight failed: ${errors.join("; ")}. ${hint}`);
	} catch (error) {
		reasons.push(`Flow governance preflight failed closed: ${error instanceof Error ? error.message : String(error)}`);
	}
	if (role === "verifier") {
		const capsule = capsuleRefusal(brief, label);
		if (capsule !== undefined) reasons.push(capsule);
	}
	return reasons.length > 0 ? reasons.join("\n") : undefined;
}
