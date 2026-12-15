/**
 * flow-skills — Claude Code flow-guard: the `flow_gate` tool.
 *
 * Invariant (OMP's flow-governance-guard): approvals and acceptances are recorded only by the parent session, only for
 * the artifact revision it presented, and only after the person answers the one dialog `approve` or `accept` raises
 * with exactly "Approve". This is OMP's `approval`, `formatApprovalDetails` and `execute` in one async function over
 * `Host`, with OMP's parameters, messages, cascades and repository targeting. Where OMP's host shows its approval
 * prompt, the port asks `$.ui.ask` once with the prompt's reason and detail lines, options Approve and Refuse, after
 * OMP's pre-prompt refusals and after the settings-hook check; any other answer writes nothing. Where OMP throws, the
 * port answers the message: every answer is text, because the engine fails a registered tool's call on anything else.
 * Presentations and the scopes recorded outside the session checkout live in module memory, as in OMP.
 */
import { checkoutRoots } from "./cloud.ts";
import type { Host } from "./host.ts";
import { dirname, isAbsolute, relative, resolve, setShimContext } from "./node-shims.ts";
import {
	type AcceptanceRecord,
	APPROVAL_EFFECT,
	approvalTargets,
	gateAction as actionOf,
	type GateKind,
	gateKind,
	type GateState,
	type GateTarget,
	getString,
	listParam,
	type Presentation,
	recordedArtifactPath,
	recordedSince,
	stamp,
	SUMMARY_MAX_CHARS,
	summaryError,
	type ToolInput,
} from "./omp/governance.ts";
import { expandToolPath } from "./omp/tool-path.ts";
import {
	artifactDigest,
	artifactIdentity,
	ensureFlowExcluded,
	noRepositoryError,
	readState,
	rootRelativePath,
	tryRepoRoot,
	worktreeWithScope,
	writeState,
} from "./record.ts";
import { gateAvailability } from "./scope.ts";
import { settingsHookRefusal } from "./settings-hooks.ts";
import { worktreeIdentity } from "./tree.ts";

export const APPROVAL_REFUSED = "Flow approval refused; nothing recorded.";
const APPROVE = "Approve";
const DIALOG_OPTIONS = [APPROVE, "Refuse"];

// The module memory one session's gate works from: presentations waiting for approve, and the scopes this session
// approved in a repository other than its own checkout, with where.
export type GateModuleState = { presentations: Map<string, Presentation>; scopeRoots: Map<string, string> };

export function createGateState(): GateModuleState {
	return { presentations: new Map(), scopeRoots: new Map() };
}

// What the call knows of its session: the session cwd (in the cloud, the checkouts' parent) and the subagent the call
// comes from, undefined for the parent session.
export type GateContext = { cwd: string; agentId: string | undefined };

export function presentationKey(scope: string, kind: GateKind): string {
	return `${scope}\0${kind}`;
}

export function isPresented(state: GateModuleState): (scope: string, kind: GateKind) => boolean {
	return (scope, kind) => state.presentations.has(presentationKey(scope, kind));
}

// OMP's tool, its parameter names and descriptions; the engine serves it as `mcp__fiatcode__flow_gate`.
export const FLOW_GATE_SPEC = {
	name: "flow_gate",
	description:
		"Bind Flow contract/plan approvals and acceptance closure to exact repository artifacts/state. " +
		"Use present for each artifact, then one approve naming every scope and kind the user's yes covers; accept after independent acceptance/closure, status to inspect, and clear after integration.",
	inputSchema: {
		type: "object",
		properties: {
			action: { type: "string", description: "present | approve | accept | status | clear" },
			scope: { type: "string", description: "Stable Flow scope/slug/unit id. approve and accept also take several, separated by commas" },
			kind: { type: "string", description: "contract | plan | implementation for present. approve also takes several, separated by commas" },
			path: {
				type: "string",
				description:
					"Artifact path for present: .flow/contracts/<slug>.md or contracts/<slug>.md (relative to .flow/), or an absolute path inside any checkout's .flow/",
			},
			summary: {
				type: "string",
				description: `One line, at most ${SUMMARY_MAX_CHARS} characters, naming what the user approves; shown in the approval prompt`,
			},
			source: { type: "string", description: "Acceptance/closure receipt identifier or concise source" },
			repo: {
				type: "string",
				description:
					"Repository for accept, status or clear: any path inside the checkout that holds the scope. Default: the repository this session recorded the scope in, else the session checkout",
			},
		},
		required: ["action", "scope"],
		additionalProperties: false,
	},
};

const targetList = (targets: GateTarget[]) => targets.map(({ scope, kind }) => `${kind} ${scope}`).join(", ");

// Each target's presentation, still unchanged, or the reason the whole approve must be refused.
async function presentedTargets(
	host: Host,
	state: GateModuleState,
	targets: GateTarget[],
): Promise<{ presented: Presentation[]; root: string } | { error: string }> {
	const presented: Presentation[] = [];
	const missing: string[] = [];
	const changed: string[] = [];
	const unreadable: string[] = [];
	for (const target of targets) {
		const pair = `${target.scope}/${target.kind}`;
		const entry = state.presentations.get(presentationKey(target.scope, target.kind));
		if (!entry) {
			missing.push(pair);
			continue;
		}
		try {
			const real = (await host.stat(entry.path))?.realPath;
			if (real === undefined) throw new Error(`ENOENT: ${entry.path}`);
			if (real !== entry.path || (await artifactDigest(host, entry.kind, await host.readBytes(entry.path))) !== entry.sha256) changed.push(pair);
		} catch {
			unreadable.push(pair);
		}
		presented.push(entry);
	}
	if (missing.length > 0) return { error: `No current Flow gate presentation for: ${missing.join(", ")}. Present each first.` };
	if (changed.length > 0) {
		return { error: `The presented Flow artifact changed before approval: ${changed.join(", ")}. Present the current revision again.` };
	}
	if (unreadable.length > 0) return { error: `The presented Flow artifact is no longer readable: ${unreadable.join(", ")}.` };
	const roots = [...new Set(presented.map((entry) => entry.root))];
	if (roots.length > 1) {
		return {
			error: `Flow gate approve covers artifacts in more than one repository (${roots.join(", ")}); approve each repository's artifacts in its own call.`,
		};
	}
	return { presented, root: roots[0] };
}

// Where accept, status or clear acts: `repo` when given; else, per scope, the repository this session recorded it
// in, the session checkout when its state has it, the linked worktree that has it, or the session checkout.
async function targetRoot(
	host: Host,
	state: GateModuleState,
	input: ToolInput,
	scopes: string[],
	cwd: string,
	sessionRoot: string | undefined,
): Promise<string> {
	const repo = getString(input, "repo");
	if (repo !== undefined) {
		const home = await host.env("HOME");
		// Set right before the synchronous read: another hook may have set its own context while this one awaited.
		setShimContext({ home, realpaths: new Map() });
		const path = resolve(cwd, expandToolPath(repo));
		const root = await tryRepoRoot(host, path);
		if (root === undefined) throw noRepositoryError(path);
		return root;
	}
	const roots = new Set<string>();
	let sessionState: GateState | undefined;
	for (const scope of scopes) {
		const remembered = state.scopeRoots.get(scope);
		if (remembered !== undefined) {
			roots.add(remembered);
			continue;
		}
		if (sessionRoot === undefined) throw noRepositoryError(cwd);
		sessionState ??= await readState(host, sessionRoot);
		roots.add(sessionState.scopes[scope] ? sessionRoot : ((await worktreeWithScope(host, sessionRoot, scope)) ?? sessionRoot));
	}
	if (roots.size > 1) {
		throw new Error(`Flow gate accept covers scopes in more than one repository (${[...roots].join(", ")}); accept each repository's scopes in its own call.`);
	}
	const [root] = roots;
	return root;
}

// The one dialog of an approve or accept: undefined when the person answered exactly "Approve", else the refusal. The
// settings that could hold a hook answering it are read first, in the session cwd, every session checkout and each
// repository the action writes.
async function askPerson(host: Host, ctx: GateContext, question: string, targetRoots: string[]): Promise<string | undefined> {
	const hook = await settingsHookRefusal(host, [ctx.cwd, ...(await checkoutRoots(host, ctx.cwd)), ...targetRoots]);
	if (hook !== undefined) return hook;
	return (await host.ask(question, DIALOG_OPTIONS)) === APPROVE ? undefined : APPROVAL_REFUSED;
}

// The answer to one `flow_gate` call: always text, a refusal included.
export async function gateAction(host: Host, state: GateModuleState, input: ToolInput, ctx: GateContext): Promise<string> {
	try {
		return await execute(host, state, input, ctx);
	} catch (error) {
		return error instanceof Error ? error.message : String(error);
	}
}

async function execute(host: Host, state: GateModuleState, input: ToolInput, ctx: GateContext): Promise<string> {
	const action = actionOf(input);
	const scope = getString(input, "scope");
	if (!action) throw new Error("Flow gate action must be present, approve, accept, status, or clear");
	if (!scope) throw new Error("Flow gate scope is required");
	if ((action === "present" || action === "status" || action === "clear") && scope.includes(",")) {
		throw new Error(`Flow gate ${action} takes one scope.`);
	}
	if (action !== "status") {
		const unavailable = await gateAvailability(host);
		if (unavailable !== undefined) return unavailable;
	}
	const sessionRoot = await tryRepoRoot(host, ctx.cwd);
	// The suffix that names a target repository other than the session checkout; single-checkout output has none.
	const elsewhere = (root: string) => (root === sessionRoot ? "" : ` in ${root}`);

	if (action === "present") {
		// A subagent's presentation would sit in the shared map until the parent approves it as its own.
		if (ctx.agentId !== undefined) throw new Error("Flow artifacts are presented by the interactive parent session");
		const kind = gateKind(input);
		const path = getString(input, "path");
		const summary = getString(input, "summary");
		if (!kind || !path || !summary) throw new Error("Flow gate present requires kind, path, and summary");
		const invalidSummary = summaryError(summary);
		if (invalidSummary) throw new Error(invalidSummary);
		let root: string;
		if (isAbsolute(path)) {
			const found = await tryRepoRoot(host, dirname(path));
			if (found === undefined) {
				throw new Error(
					`Flow gate artifacts must live below a git repository's .flow/: ${path} is not inside a git repository. ${noRepositoryError(dirname(path)).message}`,
				);
			}
			root = found;
		} else {
			if (sessionRoot === undefined) throw noRepositoryError(ctx.cwd);
			root = sessionRoot;
		}
		const identity = await artifactIdentity(host, root, path, kind);
		const displayPath = root === sessionRoot ? relative(root, identity.path) : identity.path;
		state.presentations.set(presentationKey(scope, kind), {
			scope,
			kind,
			root,
			path: identity.path,
			displayPath,
			sha256: identity.sha256,
			summary,
			presentedAt: stamp(),
		});
		// Summary first: the transcript collapses a result to its first few lines.
		return [`Presented ${kind} for scope ${scope}: ${displayPath}`, summary, "", `sha256 ${identity.sha256}`].join("\n");
	}

	if (action === "approve") {
		if (ctx.agentId !== undefined) throw new Error("Flow approval must be confirmed in an interactive parent session");
		const targets = approvalTargets(input);
		if (!targets) throw new Error("Flow approval requires scope and kind.");
		const shown = await presentedTargets(host, state, targets);
		if ("error" in shown) throw new Error(shown.error);
		const [only] = targets;
		const question =
			targets.length === 1
				? [
						`Approve ${only.kind} for Flow scope ${only.scope}.`,
						`Summary: ${shown.presented[0].summary}`,
						`Artifact: ${shown.presented[0].displayPath}`,
						`Effect: ${APPROVAL_EFFECT[only.kind]}`,
					]
				: [
						`Approve ${targets.length} Flow artifacts: ${targetList(targets)}.`,
						...shown.presented.map((entry) => `${entry.kind} ${entry.scope}: ${entry.displayPath} — ${entry.summary}`),
						"Effect: each clears its scope's later records, as a single approval does",
					];
		const refusal = await askPerson(host, ctx, question.join("\n"), [shown.root]);
		if (refusal !== undefined) return refusal;
		// The dialog took time: what is recorded is what is there now, unchanged since it was presented.
		const checked = await presentedTargets(host, state, targets);
		if ("error" in checked) throw new Error(checked.error);
		const { root } = checked;
		// One state object, written once: a refused target above leaves nothing recorded.
		const gates = await readState(host, root);
		for (const presented of checked.presented) {
			const { scope: target, kind } = presented;
			const scopeState = (gates.scopes[target] ??= {});
			const approvals = (scopeState.approvals ??= {});
			// An unchanged contract digest invalidates nothing that was approved against it.
			const previous = approvals.contract?.sha256;
			approvals[kind] = {
				path: rootRelativePath(root, presented.path),
				sha256: presented.sha256,
				approvedAt: new Date(stamp()).toISOString(),
			};
			if (kind === "contract" && previous !== presented.sha256) {
				if (!recordedSince(approvals.plan?.approvedAt, presented.presentedAt)) delete approvals.plan;
				if (!recordedSince(approvals.implementation?.approvedAt, presented.presentedAt)) delete approvals.implementation;
				if (!recordedSince(scopeState.acceptance?.recordedAt, presented.presentedAt)) delete scopeState.acceptance;
			}
			if (kind === "plan" || kind === "implementation") delete scopeState.acceptance;
		}
		await writeState(host, root, gates);
		for (const { scope: target, kind } of targets) state.presentations.delete(presentationKey(target, kind));
		for (const { scope: target } of targets) {
			if (root === sessionRoot) state.scopeRoots.delete(target);
			else state.scopeRoots.set(target, root);
		}
		if (targets.length === 1) return `Approved Flow ${only.kind} revision for scope ${only.scope}.`;
		return `Approved ${targets.length} Flow artifact revisions: ${targetList(targets)}.`;
	}

	if (action === "accept") {
		if (ctx.agentId !== undefined) throw new Error("Flow acceptance state must be recorded by the interactive parent session");
		// Acceptance is user-attested: the parent session must confirm an independent closure happened, not merely
		// record one. Only the later staleness check is mechanical.
		const scopes = listParam(input, "scope");
		const source = getString(input, "source");
		if (scopes.length === 0 || !source) throw new Error("Flow acceptance requires scope and a source receipt.");
		const summary = getString(input, "summary");
		const invalidSummary = summary ? summaryError(summary) : undefined;
		if (invalidSummary) throw new Error(invalidSummary);
		const root = await targetRoot(host, state, input, scopes, ctx.cwd, sessionRoot);
		const question = [
			scopes.length === 1 ? `Record acceptance for Flow scope ${scopes[0]}.` : `Record acceptance for Flow scopes ${scopes.join(", ")}.`,
			...(summary ? [`Summary: ${summary}`] : []),
			...(root !== sessionRoot ? [`Repository: ${root}`] : []),
			`Source: ${source}`,
			"Effect: stays current across commits of this tree; goes stale when the tree changes",
		];
		const refusal = await askPerson(host, ctx, question.join("\n"), [root]);
		if (refusal !== undefined) return refusal;
		// Exclude .flow/ before the first identity, or the first accept on a new checkout binds Flow's own state and the
		// next verifier dispatch sees a change.
		await ensureFlowExcluded(host, root);
		const identity = await worktreeIdentity(host, root);
		const acceptance: AcceptanceRecord = {
			head: identity.head,
			tree: identity.tree,
			fingerprint: identity.fingerprint,
			recordedAt: new Date().toISOString(),
			source,
		};
		const gates = await readState(host, root);
		for (const target of scopes) (gates.scopes[target] ??= {}).acceptance = { ...acceptance };
		await writeState(host, root, gates);
		return `Recorded Flow acceptance/closure for ${scopes.length === 1 ? "scope" : "scopes"} ${scopes.join(", ")}: tree ${identity.tree} at ${identity.head}${elsewhere(root)}.`;
	}

	if (action === "clear") {
		if (ctx.agentId !== undefined) throw new Error("Flow gate state is cleared by the interactive parent session");
		const root = await targetRoot(host, state, input, [scope], ctx.cwd, sessionRoot);
		const gates = await readState(host, root);
		delete gates.scopes[scope];
		await writeState(host, root, gates);
		for (const kind of ["contract", "plan", "implementation"] as const) state.presentations.delete(presentationKey(scope, kind));
		state.scopeRoots.delete(scope);
		return `Cleared Flow gate state for scope ${scope}${elsewhere(root)}.`;
	}

	const root = await targetRoot(host, state, input, [scope], ctx.cwd, sessionRoot);
	const scopeState = (await readState(host, root)).scopes[scope] ?? {};
	const lines = ["Flow gate status", `Scope: ${scope}`];
	if (root !== sessionRoot) lines.push(`Repository: ${root}`);
	for (const kind of ["contract", "plan", "implementation"] as const) {
		const approval = scopeState.approvals?.[kind];
		if (!approval) {
			lines.push(`${kind}: missing`);
			continue;
		}
		const recorded = recordedArtifactPath(approval.path);
		let status = "stale";
		let amendments = "";
		try {
			const current = await artifactIdentity(host, root, recorded, kind);
			status = rootRelativePath(root, current.path) === recorded && current.sha256 === approval.sha256 ? "current" : "stale";
			if (status === "current" && current.amendments > 0) amendments = `, in-scope amendments: ${current.amendments}`;
		} catch {
			status = "missing";
		}
		lines.push(`${kind}: ${status} (${recorded}${amendments})`);
	}
	if (scopeState.acceptance) {
		const current = await worktreeIdentity(host, root);
		lines.push(`acceptance: ${current.fingerprint === scopeState.acceptance.fingerprint ? "current" : "stale"} (${scopeState.acceptance.head})`);
	} else {
		lines.push("acceptance: missing");
	}
	return lines.join("\n");
}
