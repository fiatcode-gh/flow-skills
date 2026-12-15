/**
 * flow-skills — Claude Code flow-guard: the plugin's hooks module.
 *
 * Invariant: the engine skips a gating hook that throws or runs out of time before it answers, letting the call
 * proceed ungated, so every gating registration carries a `.catch` that denies in its place. No hook returns `allow`,
 * and the guard registers no `tool.check` or `tool.run` hook: a permission ask can be settled by the host, so every Flow
 * question is a `$.ui.ask` dialog held inside `tool.call`. That dialog re-enters `tool.call` as `AskUserQuestion`,
 * which passes to `next` untouched.
 *
 * The engine's object is read in `guard/host.ts` only. This is the only file that calls `on`.
 */
import { credentialsRefusal } from "./guard/credentials.ts";
import { type Host, hostOf } from "./guard/host.ts";
import { shellRuntimeRefusal, writeRefusal } from "./guard/runtime-writes.ts";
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
type On = (event: "tool.call", hook: Hook) => { catch(handler: Hook): unknown };

const TOOL_CALL_REASON =
	"Flow guard failed closed: the tool.call hook could not decide. Retry; if it keeps failing, report it instead of working around it.";

// The guard's own dialogs come back through tool.call under this name.
const DIALOG_TOOL = "AskUserQuestion";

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
	return await next(event);
}

async function toolCall($: Engine, event: Event, next: Next): Promise<unknown> {
	return await decideToolCall(hostOf($), event, next);
}

// A hook that already carried the call on is finished here, not refused; only a hook that never got there is denied.
function refuseBrokenToolCall($: Engine, event: Event, next: Next): unknown {
	return next.called ? next(event) : { deny: TOOL_CALL_REASON };
}

export function register(on: On): void {
	on("tool.call", toolCall).catch(refuseBrokenToolCall);
}
