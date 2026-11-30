/**
 * flow-skills — OMP AI-memory slicing for the AI Memory hub in the notes space.
 *
 * Reads `${NOTES_MIRROR}/AI Memory.md` from the read-only laptop mirror of the
 * notes space and returns only the page intro, exact Global section, matching
 * project section, and matching harness section. Project lookup follows the
 * main repository across linked worktrees while treating submodules as their
 * own projects. A missing, unreadable or stale mirror becomes a notice for the
 * session rather than silently dropping the memory or breaking OMP startup.
 */
import * as fs from "node:fs";
import * as path from "node:path";

/** Header the injected block always carries — identical across harnesses. */
export const MEMORY_HEADER =
	"# Stored AI memory (from the AI Memory hub in the notes space — notes-memory skill for depth)";

/** The mirror's timer pulls every 15 minutes; a day without a pull is stale. */
const STALE_AFTER_MS = 86_400_000;

/** Lowercase, alphanumerics only — so "fruit-tracker" ⇔ "Fruit Tracker". */
function norm(s: string): string {
	return s.replace(/[^a-zA-Z0-9]/g, "").toLowerCase();
}

/**
 * True only for the hub's Global section: the heading name (brackets already
 * stripped by the caller), cut at the first em-dash descriptor, must
 * normalise to exactly "global". So "Global" and
 * "Global — workflow & preferences (…)" match; "Global Fruit" and
 * "Globalization" do not — those leaked under the old ^Global prefix test.
 */
function isGlobalSection(name: string): boolean {
	return norm(name.split("—")[0]) === "global";
}

/**
 * Main-repository name for a `.git` *file*, or null when that file does not
 * describe a linked worktree.
 *
 * `git worktree add` writes an absolute `gitdir:` whose target holds a
 * `commondir` file pointing back at the main repo's .git; a submodule writes a
 * *relative* `gitdir:` and no `commondir`. Hence both `path.resolve` (to accept
 * either form) and the `commondir` test (to tell the two apart): a worktree
 * must report the parent project so it keeps that project's memory, while a
 * submodule is a different project and keeps its own name.
 *
 * Every failure path returns null so the caller degrades to the directory
 * basename. A malformed gitfile must never break session start.
 */
function mainRepoFromGitfile(dir: string, marker: string): string | null {
	try {
		const m = /^gitdir:\s*(.+?)\s*$/m.exec(fs.readFileSync(marker, "utf8"));
		if (!m) return null;
		const gitdir = path.resolve(dir, m[1]);
		const commondir = path.join(gitdir, "commondir");
		if (!fs.existsSync(commondir)) return null; // submodule, not a worktree
		const common = path.resolve(
			gitdir,
			fs.readFileSync(commondir, "utf8").trim(),
		);
		// ".../<repo>/.git" -> "<repo>"; a bare "<repo>.git" -> "<repo>".
		return path.basename(common) === ".git"
			? path.basename(path.dirname(common))
			: path.basename(common).replace(/\.git$/, "");
	} catch {
		return null;
	}
}

/**
 * Directory name of the nearest ancestor repo, or "". A linked worktree
 * resolves to its main repository (see mainRepoFromGitfile); everything else,
 * submodules included, reports its own directory name.
 */
function gitRepoName(startDir: string): string {
	let dir = startDir;
	for (;;) {
		const marker = path.join(dir, ".git");
		let stat: fs.Stats | null;
		try {
			stat = fs.statSync(marker);
		} catch {
			stat = null;
		}
		if (stat) {
			if (stat.isDirectory()) return path.basename(dir);
			return mainRepoFromGitfile(dir, marker) ?? path.basename(dir);
		}
		const parent = path.dirname(dir);
		if (parent === dir) return "";
		dir = parent;
	}
}

/**
 * Project key: $NOTES_PROJECT wins, else the git repo dir name (a linked
 * worktree resolves to its main repo), else "".
 */
export function projectKey(cwd: string, env: NodeJS.ProcessEnv): string {
	return env.NOTES_PROJECT?.trim() || gitRepoName(cwd);
}

/**
 * Slice the hub to the intro + "## Global" section, plus the one
 * "## [[Project]]" section matching `projectKey`, plus the one
 * "## Harness: [[Name]]" section matching `harnessKey`. Section headers are
 * bare markdown headings ("## "), with legacy Logseq bulleted headings
 * ("- ## ") still accepted for backward compatibility. The Global section
 * (heading name, cut at the first em-dash descriptor, normalising to exactly
 * "global") always emits; the other two only on a name match.
 *
 * The three scopes are flat and independent — there is no project-by-harness
 * intersection.
 *
 * A harness section is matched as "harness" + norm(key), so a project
 * directory named "claude" can never pull "## Harness: [[Claude]]": the two
 * normalise to "claude" and "harnessclaude" respectively. That is why the
 * prefix is part of the format rather than decoration, and why no explicit
 * collision check is needed.
 *
 * Both keys are guarded on their NORMALISED form, not their raw one. norm()
 * strips whitespace along with every other non-alphanumeric, so a blank or
 * whitespace-only key normalises to "" and matches nothing. A raw != ""
 * test would let a whitespace-only harness key through to match a section
 * named "## Harness:".
 *
 */
export function sliceHub(
	content: string,
	projectKey: string,
	harnessKey: string,
): string {
	const nkey = norm(projectKey);
	const nharness = norm(harnessKey);
	let emit = true; // page intro (before the first header) always emits
	const out: string[] = [];
	for (const line of content.split("\n")) {
		if (/^(- )?## /.test(line)) {
			const name = line.replace(/^(- )?## /, "").replace(/\[\[|\]\]/g, "");
			const nname = norm(name);
			emit =
				isGlobalSection(name) ||
				(nkey !== "" && nname === nkey) ||
				(nharness !== "" && nname === `harness${nharness}`);
		}
		if (emit) out.push(line);
	}
	return out.join("\n").trim();
}

/**
 * What to inject: the block (header plus the project-scoped slice) and a
 * notice for the user, either of which may be null.
 */
export type MemoryInjection = { block: string | null; notice: string | null };

function isDirectory(p: string): boolean {
	try {
		return fs.statSync(p).isDirectory();
	} catch {
		return false;
	}
}

/**
 * The injection for this session, or null when $NOTES_MIRROR is unset or
 * blank (notes not configured). Every configured-but-broken path says why in
 * `notice`: a missing mirror, a directory that is not a clone, a missing or
 * unreadable hub (no block), or a mirror never pulled or last pulled more than
 * 24 hours ago (block still injected). A hub that slices to nothing yields
 * neither. `now` is injectable so the 24 h boundary is testable.
 */
export function memoryInjection(
	env: NodeJS.ProcessEnv,
	cwd: string,
	harness: string,
	now: number = Date.now(),
): MemoryInjection | null {
	const mirror = env.NOTES_MIRROR?.trim();
	if (!mirror) return null;
	const skipped = (why: string): MemoryInjection => ({
		block: null,
		notice: `notes memory not injected: ${why}`,
	});
	if (!fs.existsSync(mirror))
		return skipped(`the mirror ${mirror} does not exist (NOTES_MIRROR)`);
	if (!isDirectory(path.join(mirror, ".git")))
		return skipped(`${mirror} is not a git clone`);
	const hub = path.join(mirror, "AI Memory.md");
	let content: string;
	try {
		content = fs.readFileSync(hub, "utf8");
	} catch (err) {
		const code = (err as NodeJS.ErrnoException).code ?? "unknown error";
		return skipped(
			code === "ENOENT"
				? `${mirror} has no "AI Memory.md" page`
				: `cannot read ${hub} (${code})`,
		);
	}
	const sliced = sliceHub(content, projectKey(cwd, env), harness);
	if (!sliced) return { block: null, notice: null };
	// `git pull` rewrites FETCH_HEAD on every fetch; a fresh clone has none.
	let pulledAt: number | null;
	try {
		pulledAt = fs.statSync(path.join(mirror, ".git", "FETCH_HEAD")).mtimeMs;
	} catch {
		pulledAt = null;
	}
	let notice: string | null = null;
	if (pulledAt === null)
		notice = `notes memory may be stale: the mirror ${mirror} was never pulled`;
	else if (now - pulledAt > STALE_AFTER_MS)
		notice = `notes memory may be stale: the mirror ${mirror} was last pulled ${Math.floor((now - pulledAt) / 3_600_000)} hours ago`;
	return { block: `${MEMORY_HEADER}\n\n${sliced}`, notice };
}
