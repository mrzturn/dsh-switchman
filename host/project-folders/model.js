/** Project-folder model: access levels, record normalization and path
 *  matching (design: docs/requirements-and-design/2026-12-26-project-folders-design.md).
 *
 *  DSH's sandbox has ONE per-root dimension — writable or not
 *  (`sandboxPolicy.registerWritableRoot`, present on 0.3 and 0.4). The two
 *  access levels therefore map onto two enforcement layers:
 *  - read-only: no writable grant; file-writing tools and working
 *                directories inside it are denied;
 *  - editable:   writable grant; no tool restriction.
 *  The sandbox enforces the writable bit under the `workspace-write` session
 *  mode; the tool guard (access.js) enforces the rest and stays the only line
 *  under `danger-full-access`. Path matching is physical (access.js resolves
 *  the real path) and case-insensitive on Windows and macOS. */
import { dirname, isAbsolute, resolve, sep } from "node:path";

/** Access levels, least to most permissive. */
export const FOLDER_LEVELS = Object.freeze(["read-only", "editable"]);

/** A newly added folder starts at the least privilege; the user raises it. */
export const DEFAULT_FOLDER_LEVEL = "read-only";

/** Route/store failure with its HTTP status and a stable code. */
export class ProjectFolderError extends Error {
	/**
	 * @param {number} status - HTTP status.
	 * @param {string} code - stable error code.
	 * @param {string} message - English, user-facing explanation.
	 */
	constructor(status, code, message) {
		super(message);
		this.name = "ProjectFolderError";
		this.status = status;
		this.code = code;
	}
}

/** Whether a level carries a writable sandbox grant. */
export function isWritableLevel(level) {
	return level === "editable";
}

/** An absolute, already-resolved directory path (no `..`, dot segments or
 *  trailing separator) other than a filesystem root, free of control
 *  characters (a path is echoed into the prompt and into deny reasons). */
export function isCanonicalPath(value) {
	if (typeof value !== "string" || value === "" || !isAbsolute(value)) return false;
	if (/[\u0000-\u001f\u007f]/u.test(value)) return false;
	try {
		return resolve(value) === value && dirname(value) !== value;
	} catch {
		return false;
	}
}

/** Keep the valid entries of a stored or incoming `folders` value: drop the
 *  rest, dedupe by path, keep order. An unknown level reads as the default. */
export function normalizeFolders(value) {
	const folders = [];
	const seen = new Set();
	if (!Array.isArray(value)) return folders;
	for (const entry of value) {
		if (entry === null || typeof entry !== "object" || Array.isArray(entry)) continue;
		if (!isCanonicalPath(entry.path) || seen.has(foldPath(entry.path))) continue;
		seen.add(foldPath(entry.path));
		folders.push({ path: entry.path, level: FOLDER_LEVELS.includes(entry.level) ? entry.level : DEFAULT_FOLDER_LEVEL });
	}
	return folders;
}

/** The comparison key of a path: case folded where the default filesystem
 *  is case-insensitive (Windows, macOS) and normalized to NFC where a
 *  filesystem is normalization-insensitive (APFS, HFS+ — `cafe\u0301` and
 *  `café` are one directory). NTFS is normalization-sensitive, so folding
 *  there over-matches; over-matching only over-denies. */
function foldPath(value) {
	if (process.platform !== "win32" && process.platform !== "darwin") return value;
	return value.toLowerCase().normalize("NFC");
}

/** Whether `target` lies inside `folder` (both absolute). */
export function isInsideFolder(target, folder) {
	const a = foldPath(target);
	const b = foldPath(folder);
	return a === b || a.startsWith(b.endsWith(sep) ? b : b + sep);
}

/** The folder record governing `target`, or null. The longest matching
 *  path wins, so a folder nested inside another one keeps its own level
 *  (the routes refuse nesting anyway; stored records may predate that). */
export function folderOf(target, folders) {
	let best = null;
	for (const folder of folders) {
		if (isInsideFolder(target, folder.path) && (best === null || folder.path.length > best.path.length)) best = folder;
	}
	return best;
}

/** Order-sensitive equality of two normalized folder lists. */
export function sameFolders(left, right) {
	return left.length === right.length && left.every((folder, index) => folder.path === right[index].path && folder.level === right[index].level);
}

/** Monotonic change stamp: never goes back, never repeats. */
export function nextStamp(previous) {
	const base = Number.isSafeInteger(previous) && previous > 0 ? previous : 0;
	return Math.max(Date.now(), base + 1);
}
