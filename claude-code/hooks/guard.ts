/**
 * flow-skills — Claude Code flow-guard: the plugin's hooks module.
 *
 * Invariant: the engine skips a gating hook that throws or runs out of time before it answers, letting the call
 * proceed ungated, so every gating registration carries a `.catch` that denies in its place. No hook returns `allow`,
 * and the guard registers no `tool.check` or `tool.run` hook: a permission ask can be settled by the host, so every Flow
 * question is a `$.ui.ask` dialog held inside `tool.call`. That dialog re-enters `tool.call` as `AskUserQuestion`,
 * which passes to `next` untouched.
 *
 * A Bash or Monitor command that publishes, after the credentials, write and foreign-tool rules: the stale-acceptance
 * refusal, scope gating, the cloud delivery exemption, the settings-hook check, then one dialog per call; only an exact
 * "Approve" runs it, and nothing is recorded.
 *
 * `session.start` only registers `flow_gate`; its `.catch` logs and carries the session on. The gate tool's own
 * `tool.call` hook answers every call with `{ result: <text> }` and never calls `next`. `agent.spawn` gates dispatch
 * and resume. Presentations and the cloud session's checkouts live in this module's memory, never in `$.store` or
 * `$.state`.
 *
 * The engine's object is read in `guard/host.ts` only. This is the only file that calls `on`.
 */
import { checkoutRoots, type CloudCheckout } from "./guard/cloud.ts";
import { credentialsRefusal } from "./guard/credentials.ts";
import { spawnRefusal } from "./guard/dispatch.ts";
import { createGateState, FLOW_GATE_SPEC, gateAction } from "./guard/gate.ts";
import { type Host, hostOf } from "./guard/host.ts";
import {
	exemptDelivery,
	PUBLICATION_OPTIONS,
	publicationQuestion,
	publicationSegments,
	publicationStaleRefusal,
} from "./guard/publication.ts";
import { shellRuntimeRefusal, writeRefusal } from "./guard/runtime-writes.ts";
import { gateAvailability } from "./guard/scope.ts";
import { settingsHookRefusal } from "./guard/settings-hooks.ts";
import { foreignToolRefusal } from "./guard/tool-inputs.ts";

export const PLUGIN_NAME = "fiatcode";
// The name the engine serves the registered gate tool under: `mcp__<plugin>__<tool>`.
export const FLOW_GATE_TOOL = "mcp__fiatcode__flow_gate";

// What the engine hands a hook: its own object, the event, and `next`, which carries the call on and remembers that it
// did. A `tool.call` event names the tool in `tool` and spreads the tool's arguments on the event.
type Event = Record<string, unknown>;
type Next = ((event: Event) => Promise<unknown>) & { readonly called: boolean };
type Engine = Parameters<typeof hostOf>[0];
type Hook = ($: Engine, event: Event, next: Next) => unknown;
type Registration = { catch(handler: Hook): unknown };
type On = {
	(event: "session.start" | "tool.call" | "agent.spawn", hook: Hook): Registration;
	(event: "tool.call", matcher: { tool: string }, hook: Hook): Registration;
};

const TOOL_CALL_REASON =
	"Flow guard failed closed: the tool.call hook could not decide. Retry; if it keeps failing, report it instead of working around it.";
const FLOW_GATE_REASON =
	"Flow gate failed closed: the flow_gate hook could not decide; nothing was recorded. Retry; if it keeps failing, report it instead of working around it.";
const AGENT_SPAWN_REASON =
	"Flow guard failed closed: the agent.spawn hook could not decide. Retry; if it keeps failing, report it instead of working around it.";
const SESSION_START_FAILED = "Flow guard: session.start failed; flow_gate is not registered in this session.";

// Presentations outlive one call but not this module: the record is the only durable state.
const gateState = createGateState();

// The cloud session's checkouts as first delivered from; each hooks instance (`register`) starts with none.
let checkouts = new Map<string, CloudCheckout>();

// The guard's own dialogs come back through tool.call under this name.
const DIALOG_TOOL = "AskUserQuestion";
const PUBLICATION_REFUSED = "Flow publication refused by the user; the command did not run.";

// The refusal for a shell command that publishes, or undefined when it may run.
async function publicationRefusal(host: Host, command: string, cwd: string): Promise<string | undefined> {
	const cloud = (await host.env("CLAUDE_CODE_REMOTE")) === "true";
	const stale = await publicationStaleRefusal(host, command, cwd, cloud);
	if (stale !== undefined) return stale;
	const segments = publicationSegments(command);
	if (segments.length === 0) return undefined;
	const unavailable = await gateAvailability(host);
	if (unavailable !== undefined) return unavailable;
	if (await exemptDelivery(host, checkouts, command, cwd)) return undefined;
	const hooked = await settingsHookRefusal(host, [cwd, ...(await checkoutRoots(host, cwd))]);
	if (hooked !== undefined) return hooked;
	const answer = await host.ask(publicationQuestion(command, segments), PUBLICATION_OPTIONS);
	return answer === "Approve" ? undefined : PUBLICATION_REFUSED;
}

async function decideToolCall(host: Host, event: Event, next: Next): Promise<unknown> {
	const tool = typeof event.tool === "string" ? event.tool : "";
	if (tool === DIALOG_TOOL) return await next(event);
	const cwd = await host.sessionCwd();
	const secret = await credentialsRefusal(host, tool, event, cwd);
	if (secret !== undefined) return { deny: secret };
	const write = await writeRefusal(host, tool, event, cwd);
	if (write !== undefined) return { deny: write };
	if ((tool === "Bash" || tool === "Monitor") && typeof event.command === "string") {
		const runtime = shellRuntimeRefusal(event.command);
		if (runtime !== undefined) return { deny: runtime };
	}
	const foreign = await foreignToolRefusal(host, tool, event, cwd);
	if (foreign !== undefined) return { deny: foreign };
	if ((tool === "Bash" || tool === "Monitor") && typeof event.command === "string") {
		const publication = await publicationRefusal(host, event.command, cwd);
		if (publication !== undefined) return { deny: publication };
	}
	return await next(event);
}

async function toolCall($: Engine, event: Event, next: Next): Promise<unknown> {
	return await decideToolCall(hostOf($), event, next);
}

async function sessionStart($: Engine, event: Event, next: Next): Promise<unknown> {
	await hostOf($).registerTool(FLOW_GATE_SPEC);
	return await next(event);
}

// Answers the call itself: the engine fails a registered tool's call whose result is not text.
async function flowGate($: Engine, event: Event): Promise<unknown> {
	const host = hostOf($);
	const agentId = typeof event.agentId === "string" ? event.agentId : undefined;
	return { result: await gateAction(host, gateState, event, { cwd: await host.sessionCwd(), agentId }) };
}

async function agentSpawn($: Engine, event: Event, next: Next): Promise<unknown> {
	const refusal = await spawnRefusal(hostOf($), gateState, event);
	return refusal === undefined ? await next(event) : { deny: refusal };
}

// A failed `session.start` is logged, not refused: the engine takes only `next(e)`'s result there. The session runs
// without `flow_gate`; dispatch is still gated on the records made earlier. A log that fails too must not stop it.
async function logBrokenSessionStart($: Engine, event: Event, next: Next): Promise<unknown> {
	try {
		await hostOf($).log(SESSION_START_FAILED);
	} catch {
		// Nothing else can be told; the session still starts.
	}
	return await next(event);
}

// A hook that already carried the call on is finished here, not refused; only a hook that never got there is denied.
function refuseBrokenToolCall($: Engine, event: Event, next: Next): unknown {
	return next.called ? next(event) : { deny: TOOL_CALL_REASON };
}

function refuseBrokenFlowGate(): unknown {
	return { deny: FLOW_GATE_REASON };
}

function refuseBrokenAgentSpawn($: Engine, event: Event, next: Next): unknown {
	return next.called ? next(event) : { deny: AGENT_SPAWN_REASON };
}

export function register(on: On): void {
	checkouts = new Map();
	on("session.start", sessionStart).catch(logBrokenSessionStart);
	on("tool.call", toolCall).catch(refuseBrokenToolCall);
	on("tool.call", { tool: FLOW_GATE_TOOL }, flowGate).catch(refuseBrokenFlowGate);
	on("agent.spawn", agentSpawn).catch(refuseBrokenAgentSpawn);
}
