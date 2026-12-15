/**
 * flow-skills — Claude Code flow-guard: the Node APIs the generated OMP code imports.
 *
 * A hooks module has no Node APIs, so the code generated into `omp/` imports these instead of `node:path`, `node:os`,
 * `node:fs` and `node:url`. Linux/POSIX only. The path functions answer as `node:path.posix` does (ported from Node's
 * `lib/path.js`) with one exception: there is no working directory, so a `resolve` with no absolute part throws.
 * `homedir` and `realpathSync` answer from per-call state the async wrapper sets with `setShimContext` right before it
 * calls the synchronous OMP code: the home directory the session reports and the real paths it prefetched through
 * `Host.stat`. A path missing from that map throws `ENOENT`, as a path that does not exist does, and is recorded in
 * `queried` so the wrapper can fetch it and run again. `tests/claude-code-shims.test.mjs` proves the parity.
 */

const SLASH = 47;
const DOT = 46;

export const sep = "/";

function assertString(value: unknown, name: string): asserts value is string {
	if (typeof value !== "string") {
		throw new TypeError(`The "${name}" argument must be of type string. Received ${value === null ? "null" : typeof value}`);
	}
}

// Resolves `.` and `..` segments; `allowAboveRoot` keeps leading `..` segments of a relative path.
function normalizeString(path: string, allowAboveRoot: boolean): string {
	let res = "";
	let lastSegmentLength = 0;
	let lastSlash = -1;
	let dots = 0;
	let code = 0;
	for (let i = 0; i <= path.length; ++i) {
		if (i < path.length) code = path.charCodeAt(i);
		else if (code === SLASH) break;
		else code = SLASH;
		if (code === SLASH) {
			if (lastSlash === i - 1 || dots === 1) {
				// A repeated separator or a `.` segment adds nothing.
			} else if (dots === 2) {
				if (
					res.length < 2 ||
					lastSegmentLength !== 2 ||
					res.charCodeAt(res.length - 1) !== DOT ||
					res.charCodeAt(res.length - 2) !== DOT
				) {
					if (res.length > 2) {
						const lastSlashIndex = res.lastIndexOf("/");
						if (lastSlashIndex === -1) {
							res = "";
							lastSegmentLength = 0;
						} else {
							res = res.slice(0, lastSlashIndex);
							lastSegmentLength = res.length - 1 - res.lastIndexOf("/");
						}
						lastSlash = i;
						dots = 0;
						continue;
					} else if (res.length !== 0) {
						res = "";
						lastSegmentLength = 0;
						lastSlash = i;
						dots = 0;
						continue;
					}
				}
				if (allowAboveRoot) {
					res += res.length > 0 ? "/.." : "..";
					lastSegmentLength = 2;
				}
			} else {
				if (res.length > 0) res += `/${path.slice(lastSlash + 1, i)}`;
				else res = path.slice(lastSlash + 1, i);
				lastSegmentLength = i - lastSlash - 1;
			}
			lastSlash = i;
			dots = 0;
		} else if (code === DOT && dots !== -1) {
			++dots;
		} else {
			dots = -1;
		}
	}
	return res;
}

export function resolve(...paths: string[]): string {
	let resolvedPath = "";
	let resolvedAbsolute = false;
	for (let i = paths.length - 1; i >= 0 && !resolvedAbsolute; i--) {
		const path = paths[i];
		assertString(path, `paths[${i}]`);
		if (path.length === 0) continue;
		resolvedPath = `${path}/${resolvedPath}`;
		resolvedAbsolute = path.charCodeAt(0) === SLASH;
	}
	if (!resolvedAbsolute) throw new Error("resolve needs an absolute path: the guard has no working directory of its own");
	return `/${normalizeString(resolvedPath, false)}`;
}

export function normalize(path: string): string {
	assertString(path, "path");
	if (path.length === 0) return ".";
	const absolute = path.charCodeAt(0) === SLASH;
	const trailingSeparator = path.charCodeAt(path.length - 1) === SLASH;
	let normalized = normalizeString(path, !absolute);
	if (normalized.length === 0) {
		if (absolute) return "/";
		return trailingSeparator ? "./" : ".";
	}
	if (trailingSeparator) normalized += "/";
	return absolute ? `/${normalized}` : normalized;
}

export function isAbsolute(path: string): boolean {
	assertString(path, "path");
	return path.length > 0 && path.charCodeAt(0) === SLASH;
}

export function join(...paths: string[]): string {
	let joined: string | undefined;
	for (const path of paths) {
		assertString(path, "path");
		if (path.length > 0) joined = joined === undefined ? path : `${joined}/${path}`;
	}
	return joined === undefined ? "." : normalize(joined);
}

export function relative(from: string, to: string): string {
	assertString(from, "from");
	assertString(to, "to");
	if (from === to) return "";
	from = resolve(from);
	to = resolve(to);
	if (from === to) return "";
	const fromStart = 1;
	const fromEnd = from.length;
	const fromLen = fromEnd - fromStart;
	const toStart = 1;
	const toLen = to.length - toStart;
	const length = fromLen < toLen ? fromLen : toLen;
	let lastCommonSep = -1;
	let i = 0;
	for (; i < length; i++) {
		const fromCode = from.charCodeAt(fromStart + i);
		if (fromCode !== to.charCodeAt(toStart + i)) break;
		else if (fromCode === SLASH) lastCommonSep = i;
	}
	if (i === length) {
		if (toLen > length) {
			if (to.charCodeAt(toStart + i) === SLASH) return to.slice(toStart + i + 1);
			if (i === 0) return to.slice(toStart + i);
		} else if (fromLen > length) {
			if (from.charCodeAt(fromStart + i) === SLASH) lastCommonSep = i;
			else if (i === 0) lastCommonSep = 0;
		}
	}
	let out = "";
	for (i = fromStart + lastCommonSep + 1; i <= fromEnd; ++i) {
		if (i === fromEnd || from.charCodeAt(i) === SLASH) out += out.length === 0 ? ".." : "/..";
	}
	return `${out}${to.slice(toStart + lastCommonSep)}`;
}

export function dirname(path: string): string {
	assertString(path, "path");
	if (path.length === 0) return ".";
	const hasRoot = path.charCodeAt(0) === SLASH;
	let end = -1;
	let matchedSlash = true;
	for (let i = path.length - 1; i >= 1; --i) {
		if (path.charCodeAt(i) === SLASH) {
			if (!matchedSlash) {
				end = i;
				break;
			}
		} else {
			matchedSlash = false;
		}
	}
	if (end === -1) return hasRoot ? "/" : ".";
	if (hasRoot && end === 1) return "//";
	return path.slice(0, end);
}

export function basename(path: string): string {
	assertString(path, "path");
	let start = 0;
	let end = -1;
	let matchedSlash = true;
	for (let i = path.length - 1; i >= 0; --i) {
		if (path.charCodeAt(i) === SLASH) {
			if (!matchedSlash) {
				start = i + 1;
				break;
			}
		} else if (end === -1) {
			matchedSlash = false;
			end = i + 1;
		}
	}
	return end === -1 ? "" : path.slice(start, end);
}

export function extname(path: string): string {
	assertString(path, "path");
	let startDot = -1;
	let startPart = 0;
	let end = -1;
	let matchedSlash = true;
	// 0: no dot seen before the last one; 1: a dot run; -1: a non-dot character before the last dot.
	let preDotState = 0;
	for (let i = path.length - 1; i >= 0; --i) {
		const code = path.charCodeAt(i);
		if (code === SLASH) {
			if (!matchedSlash) {
				startPart = i + 1;
				break;
			}
			continue;
		}
		if (end === -1) {
			matchedSlash = false;
			end = i + 1;
		}
		if (code === DOT) {
			if (startDot === -1) startDot = i;
			else if (preDotState !== 1) preDotState = 1;
		} else if (startDot !== -1) {
			preDotState = -1;
		}
	}
	if (
		startDot === -1 ||
		end === -1 ||
		preDotState === 0 ||
		(preDotState === 1 && startDot === end - 1 && startDot === startPart + 1)
	) {
		return "";
	}
	return path.slice(startDot, end);
}

// Node's POSIX `fileURLToPath`: a `file:` URL with no host (`localhost` parses to none), no encoded `/`, decoded.
export function fileURLToPath(url: string | URL): string {
	const parsed = typeof url === "string" ? new URL(url) : url;
	if (!(parsed instanceof URL)) throw new TypeError('The "path" argument must be of type string or an instance of URL');
	if (parsed.protocol !== "file:") throw new TypeError("The URL must be of scheme file");
	if (parsed.hostname !== "") throw new TypeError('File URL host must be "localhost" or empty on linux');
	const pathname = parsed.pathname;
	for (let n = 0; n < pathname.length; n++) {
		if (pathname[n] === "%" && pathname[n + 1] === "2" && ((pathname.codePointAt(n + 2) ?? 0) | 0x20) === 102) {
			throw new TypeError("File URL path must not include encoded / characters");
		}
	}
	return decodeURIComponent(pathname);
}

export type ShimContext = {
	// The session's HOME; undefined makes `homedir` throw, so a call that needs it fails closed.
	home: string | undefined;
	// Absolute path (as `resolve` spells it) -> its real path, prefetched with `Host.stat`.
	realpaths: Map<string, string>;
	// Every absolute path `realpathSync` was asked for, found or not.
	queried?: Set<string>;
};

let context: ShimContext = { home: undefined, realpaths: new Map() };

export function setShimContext(next: ShimContext): void {
	context = next;
}

export function homedir(): string {
	if (context.home === undefined) throw new Error("HOME is not known to the guard");
	return context.home;
}

export function realpathSync(path: string): string {
	const absolute = resolve(path);
	context.queried?.add(absolute);
	const real = context.realpaths.get(absolute);
	if (real === undefined) {
		throw Object.assign(new Error(`ENOENT: no such file or directory, realpath '${path}'`), { code: "ENOENT" });
	}
	return real;
}
