/**
 * flow-skills — Claude Code flow-guard: settings hooks that could answer a Flow dialog.
 *
 * Invariant: a Flow question (`$.ui.ask`) is answered by the person. The engine raises it as an `AskUserQuestion`
 * call, and a settings `PreToolUse` or `PermissionRequest` hook that matches that call could answer it in their place.
 * So before every Flow dialog the settings that can hold such a hook are read again (a hook written mid-session counts):
 * `.claude/settings.json` and `.claude/settings.local.json` in each directory given, and `<HOME>/.claude/settings.json`.
 * A matcher that is absent, empty, `*`, or a pattern that finds `AskUserQuestion` refuses the dialog, naming the file;
 * so do settings that cannot be read as JSON, or hooks the guard cannot read, since they could hold one.
 */
import type { Host } from "./host.ts";
import { resolve } from "./node-shims.ts";

const DIALOG_TOOL = "AskUserQuestion";
const HOOK_EVENTS = ["PreToolUse", "PermissionRequest"] as const;

const unreadable = (file: string, what: string) =>
	`Flow guard: ${file} ${what}, so a hook there could answer the Flow dialog for the person; nothing was asked. Fix the file, then retry.`;

// Whether a hook entry's matcher reaches the dialog's tool. Matched without anchors, which finds at least every tool
// name an anchored match would; a pattern that does not compile cannot be ruled out.
function reachesDialog(matcher: unknown): boolean {
	if (matcher === undefined || matcher === null || matcher === "" || matcher === "*") return true;
	if (typeof matcher !== "string") return true;
	try {
		return new RegExp(matcher).test(DIALOG_TOOL);
	} catch {
		return true;
	}
}

// The refusal for one settings file's text, or undefined when no hook there reaches the dialog.
function fileRefusal(file: string, text: string): string | undefined {
	let settings: unknown;
	try {
		settings = JSON.parse(text);
	} catch {
		return unreadable(file, "is not valid JSON");
	}
	if (settings === null || typeof settings !== "object" || Array.isArray(settings)) return unreadable(file, "is not a JSON object");
	const hooks = (settings as Record<string, unknown>).hooks;
	if (hooks === undefined) return undefined;
	if (hooks === null || typeof hooks !== "object" || Array.isArray(hooks)) return unreadable(file, "has a hooks value that is not an object");
	for (const event of HOOK_EVENTS) {
		const entries = (hooks as Record<string, unknown>)[event];
		if (entries === undefined) continue;
		if (!Array.isArray(entries)) return unreadable(file, `has a ${event} value that is not a list`);
		for (const entry of entries) {
			if (entry === null || typeof entry !== "object") return unreadable(file, `has a ${event} entry that is not an object`);
			const matcher = (entry as Record<string, unknown>).matcher;
			if (!reachesDialog(matcher)) continue;
			return (
				`Flow guard: ${file} has a ${event} hook whose matcher (${JSON.stringify(matcher ?? null)}) reaches ${DIALOG_TOOL}, ` +
				"so it could answer the Flow dialog for the person; nothing was asked. Remove that hook or narrow its matcher, then retry."
			);
		}
	}
	return undefined;
}

// The reason no Flow dialog may be raised now, or undefined. Every file is read at each call.
export async function settingsHookRefusal(host: Host, dirs: readonly string[]): Promise<string | undefined> {
	const home = await host.env("HOME");
	if (home === undefined || home === "") {
		return "Flow guard: HOME is not set, so the user's settings hooks cannot be read; nothing was asked.";
	}
	const files: string[] = [];
	for (const dir of new Set(dirs)) files.push(resolve(dir, ".claude/settings.json"), resolve(dir, ".claude/settings.local.json"));
	files.push(resolve(home, ".claude/settings.json"));
	for (const file of new Set(files)) {
		if (!(await host.exists(file))) continue;
		const refusal = fileRefusal(file, await host.readText(file));
		if (refusal !== undefined) return refusal;
	}
	return undefined;
}
