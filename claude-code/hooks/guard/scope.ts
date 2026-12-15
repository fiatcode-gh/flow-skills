/**
 * flow-skills — Claude Code flow-guard: where gated actions may run.
 *
 * Gated actions (a gated dispatch or resume, `flow_gate`, a publication) are refused off Linux and below the engine
 * version the guard was proven on, or when the version cannot be read. The credentials and write rules run
 * everywhere; only the gated actions ask this.
 */
import type { Host } from "./host.ts";

export const VERSION_FLOOR = "2.1.339";

// The numeric dot parts of a `base` version, or undefined when any part is not a plain number.
function versionParts(version: string): number[] | undefined {
	const parts = version.split(".");
	return parts.every((part) => /^[0-9]+$/.test(part)) ? parts.map(Number) : undefined;
}

function atLeast(version: number[], floor: number[]): boolean {
	for (let i = 0; i < Math.max(version.length, floor.length); i++) {
		const have = version[i] ?? 0;
		const want = floor[i] ?? 0;
		if (have !== want) return have > want;
	}
	return true;
}

// Undefined when gated actions may run here; otherwise the reason, naming the value found.
export async function gateAvailability(host: Host): Promise<string | undefined> {
	const platform = await host.platform();
	if (platform !== "linux") {
		return `Flow guard: gated Flow actions run only in Claude Code on Linux; this session reports platform "${platform}".`;
	}
	const version = await host.version();
	const parts = version === undefined ? undefined : versionParts(version);
	if (parts === undefined || !atLeast(parts, versionParts(VERSION_FLOOR) ?? [])) {
		return (
			`Flow guard: gated Flow actions need Claude Code ${VERSION_FLOOR} or later; ` +
			`this session reports version "${version ?? "unknown"}".`
		);
	}
	return undefined;
}
