/** Memory store: one Markdown file per memory, grouped by project tier.
 *
 * Layout (docs/requirements-and-design/2026-12-25-memory-design.md, 4.1):
 *   <root>/meta.json                        { projects: { <key>: { path, lastCwd, lastSeenAt } } }
 *   <root>/projects/global/memory/<name>.md reserved cross-project tier
 *   <root>/projects/<key>/memory/<name>.md  one memory = frontmatter + body
 *   <root>/projects/<key>/MEMORY.md         generated index, rewritten on every change
 *   <root>/projects/<key>/.trash/<name>.md  soft-deleted, plus forgottenAt / forgottenReason
 *   <root>/projects/<key>/.history/<name>.<ts>.md  previous versions, five kept
 *
 * Every write is a temp file plus a rename in the same directory. An update is
 * a compare-and-swap on `updated`: a mismatch is a conflict, never a silent
 * overwrite. Names and project keys are slugs and every resolved path must
 * stay under the root. The writer emits the flat `key: value` frontmatter
 * only; the reader also accepts one level of nesting, the real shape of ZCode
 * memory files, so foreign files can be imported without a second parser.
 *
 * Every entry carries a lifecycle `status`: `filed` entries are effective
 * and form the injected index and the main part of MEMORY.md; `inbox` entries
 * are stored for examination under `## Inbox` and reach the model only once
 * the user files them. */
import { execFile, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
	copyFileSync,
	existsSync,
	lstatSync,
	mkdirSync,
	readFileSync,
	readdirSync,
	realpathSync,
	renameSync,
	unlinkSync,
	writeFileSync,
} from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { dshHome } from "../lib/dsh-home.js";

export const GLOBAL_PROJECT = "global";
export const MEMORY_TYPES = Object.freeze(["user", "feedback", "project", "reference", "other"]);
export const MEMORY_ORIGINS = Object.freeze(["user", "agent", "import"]);
/** Lifecycle of an entry. `filed` is effective (injected into the model);
 * `inbox` is stored for examination and injected nowhere. The recycle bin is
 * not a status — it is the `.trash` directory. */
export const FILED = "filed";
export const INBOX = "inbox";
export const MEMORY_STATUSES = Object.freeze([FILED, INBOX]);

/** The languages a tier's memories can be written in, by code. The name is
 *  what the model is told (injected text stays English); the client mirrors
 *  the codes to show each language in its own words. */
export const MEMORY_LANGUAGES = Object.freeze({
	"zh-hans": "Simplified Chinese",
	"zh-hant": "Traditional Chinese",
	en: "English",
	ja: "Japanese",
	ko: "Korean",
	fr: "French",
	de: "German",
	es: "Spanish",
	ru: "Russian",
	pt: "Portuguese",
});
/** The one setting that is neither a language nor "not set": the model
 *  decides for this tier even where the tier above it names a language. */
export const MEMORY_LANGUAGE_AUTO = "auto";
/** Where a new entry lands when the write does not say: only the user files a
 * memory by writing it; agent and imported writes wait in the inbox. */
const DEFAULT_STATUS_BY_ORIGIN = Object.freeze({ user: FILED, agent: INBOX, import: INBOX });
/** Who decided the current status. A settings write is a user decision and
 * is never overridden by corroboration; the origin default and corroboration
 * are agent decisions. A document without the field predates it. */
const STATUS_DECIDERS = Object.freeze(["user", "agent"]);

/** Limits shared by the agent tools and the management routes. All four
 * numbers are uncalibrated; tune them after dogfooding. */
export const MEMORY_NAME_MAX_CHARS = 64;
export const MEMORY_BODY_MAX_BYTES = 4096;
export const MEMORY_DESCRIPTION_MAX_CHARS = 200;
export const MEMORY_INDEX_DESCRIPTION_MAX_CHARS = 120;
export const MEMORY_HISTORY_KEEP = 5;

const INDEX_FILE = "MEMORY.md";
/** `memory.md` would collide with `MEMORY.md` on case-insensitive file systems. */
const RESERVED_NAMES = new Set(["memory"]);
const NAME_RE = /^[\p{L}\p{N}][\p{L}\p{N}.-]{0,63}$/u;
const PROJECT_KEY_RE = /^[\p{L}\p{N}][\p{L}\p{N}._-]{0,127}$/u;
const FRONTMATTER_KEYS = ["name", "type", "description", "created", "updated", "origin", "status", "statusBy", "pinned", "agentSession", "lastUsedAt"];
const TRASH_KEYS = ["forgottenAt", "forgottenReason"];
const KNOWN_KEYS = new Set([...FRONTMATTER_KEYS, ...TRASH_KEYS, "metadata"]);

const GIT_TIMEOUT_MS = 3000;
const GIT_COMMON_DIR_ARGV = Object.freeze([
	["rev-parse", "--path-format=absolute", "--git-common-dir"],
	["rev-parse", "--git-common-dir"],
]);
const PROJECT_KEY_CACHE_MAX = 256;

let tmpCounter = 0;

/** Store failure with a stable code and an HTTP status for the routes. */
export class MemoryError extends Error {
	constructor(code, message, status = 400) {
		super(message);
		this.name = "MemoryError";
		this.code = code;
		this.status = status;
	}
}

/** Credential shapes refused by every write path. Descriptions are injected
 * into the prompt, so a refusal names the pattern and asks for a pointer to
 * the secret. Deliberately broad: a false positive costs one rephrase. */
export const SECRET_PATTERNS = Object.freeze([
	["private-key", /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/],
	["assigned-secret", /\b(?:password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key|secret[_-]?key|private[_-]?key|client[_-]?secret|credentials?)\b\s*[:=]\s*["']?[^\s"'`,;]{4,}/i],
	["url-credentials", /[a-z][a-z0-9+.-]*:\/\/[^\s/:@]+:[^\s/@]+@[^\s/]+/i],
	["bearer", /\bbearer\s+[a-z0-9._~+/-]{16,}/i],
	["aws-access-key", /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/],
	["github-token", /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/],
	["jwt", /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]*/],
	["service-key", /\b(?:sk-[A-Za-z0-9_-]{16,}|xox[baprs]-[A-Za-z0-9-]{10,})\b/],
]);

/** Name of the first credential pattern that matches, or null. */
export function findSecret(text) {
	const subject = String(text ?? "");
	for (const [name, pattern] of SECRET_PATTERNS) {
		if (pattern.test(subject)) return name;
	}
	return null;
}

export function defaultMemoryRoot() {
	return join(dshHome(), ".dsh-switchman", "memory");
}

/** Slugify a memory name or a directory basename: case-folded, runs of
 * whitespace and underscores become one hyphen, everything that is not a
 * letter, digit, dot, or hyphen is dropped. Returns "" when nothing is left. */
export function slugify(input) {
	return String(input ?? "")
		.normalize("NFKC")
		.toLowerCase()
		.trim()
		.replace(/[\s_]+/g, "-")
		.replace(/[^\p{L}\p{N}.-]+/gu, "")
		.replace(/-{2,}/g, "-")
		.replace(/\.{2,}/g, ".")
		.replace(/^[.-]+/, "")
		.replace(/[.-]+$/, "")
		.slice(0, MEMORY_NAME_MAX_CHARS);
}

/** Canonical memory name, or INVALID_NAME. The name is the file basename. */
export function normalizeName(input) {
	const name = slugify(input);
	if (!name || RESERVED_NAMES.has(name) || !NAME_RE.test(name)) {
		throw new MemoryError("INVALID_NAME", `memory name must be 1-${MEMORY_NAME_MAX_CHARS} letters, digits, dots, or hyphens, and cannot be "memory"`, 400);
	}
	return name;
}

/** Canonical project key as produced by projectKeyFor(), or INVALID_PROJECT. */
export function normalizeProjectKey(input) {
	const key = String(input ?? "");
	if (key === GLOBAL_PROJECT) return key;
	if (!PROJECT_KEY_RE.test(key)) {
		throw new MemoryError("INVALID_PROJECT", "invalid memory project key", 400);
	}
	return key;
}

/** `YYYY-MM-DDTHH:MM:SS±HH:MM` in the local zone: readable, sortable, and
 * stable enough to serve as the compare-and-swap token. */
export function formatTimestamp(date) {
	const pad = (value, width = 2) => String(value).padStart(width, "0");
	const offset = -date.getTimezoneOffset();
	const sign = offset >= 0 ? "+" : "-";
	const abs = Math.abs(offset);
	return (
		`${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
		`T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}` +
		`${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`
	);
}

/** The `updated` stamp of a save. Stamps have one-second resolution, so two
 * saves inside one second would share a stamp and the slower writer would
 * pass CAS with the stamp it read before the other write; when the clock did
 * not move past the entry's previous stamp, the new stamp is the previous
 * one plus one second, so stamps stay strictly monotonic per entry. */
function nextStamp(previous, now) {
	const stamp = formatTimestamp(now);
	if (previous === undefined || previous === null || previous === "") return stamp;
	const previousMs = Date.parse(previous);
	const stampMs = Date.parse(stamp);
	if (!Number.isFinite(previousMs) || !Number.isFinite(stampMs) || stampMs > previousMs) return stamp;
	return formatTimestamp(new Date(previousMs + 1000));
}

// ---------------------------------------------------------------------------
// Frontmatter
// ---------------------------------------------------------------------------

/** YAML scalar for the flat shape: plain when it round-trips, JSON-quoted
 * (a YAML 1.2 double-quoted scalar) otherwise. */
function encodeScalar(value) {
	if (typeof value === "boolean") return value ? "true" : "false";
	const text = String(value ?? "");
	const plain =
		text !== "" &&
		text === text.trim() &&
		! /[\r\n\t]/.test(text) &&
		! /^[-?:,[\]{}#&*!|>'"%@`]/.test(text) &&
		! /:\s|:$|:#|\s#/.test(text);
	return plain ? text : JSON.stringify(text);
}

function parseScalar(raw) {
	const text = raw.trim();
	if (/^".*"$/.test(text)) {
		try {
			return JSON.parse(text);
		} catch {
			return text.slice(1, -1);
		}
	}
	if (/^'.*'$/.test(text)) return text.slice(1, -1).replace(/''/g, "'");
	if (/^(true|false)$/i.test(text)) return text.toLowerCase() === "true";
	if (/^(null|~)$/.test(text)) return "";
	return text;
}

const CLOSER_RE = /^(?:---|\.\.\.)\s*$/;
const MAPPING_RE = /^ *([^:#\s][^:]*?):(?:[ \t]+(.*?))?[ \t]*$/;
const BLOCK_SCALAR_RE = /^[|>][+-]?$/;

/** Parse `key: value` frontmatter plus body. The reader is tolerant on
 * purpose: it accepts quoted scalars, block scalars, booleans, and one level
 * of nesting (a `metadata:` mapping), and ignores lines it cannot read. */
export function parseDocument(text) {
	const source = String(text ?? "").replace(/\r\n?/g, "\n");
	const lines = source.split("\n");
	if (lines[0]?.trim() !== "---") return { data: {}, body: source.replace(/^\n+/, "").trimEnd() };
	const data = {};
	let nested = null;
	let i = 1;
	let closed = false;
	for (; i < lines.length; i++) {
		const line = lines[i];
		if (CLOSER_RE.test(line)) {
			closed = true;
			i += 1;
			break;
		}
		if (line.trim() === "" || /^\s*#/.test(line)) continue;
		const indent = /^\s*/.exec(line)[0].length;
		const match = MAPPING_RE.exec(line);
		if (!match) continue;
		const [, key, raw = ""] = match;
		if (indent === 0) nested = null;
		const target = indent > 0 && nested ? data[nested] : data;
		if (BLOCK_SCALAR_RE.test(raw)) {
			const parts = [];
			let j = i + 1;
			for (; j < lines.length; j++) {
				const next = lines[j];
				const nextIndent = /^\s*/.exec(next)[0].length;
				if (next.trim() !== "" && (CLOSER_RE.test(next) || nextIndent <= indent)) break;
				parts.push(next);
			}
			while (parts.length && parts[parts.length - 1].trim() === "") parts.pop();
			const blockIndent = parts.length ? /^\s*/.exec(parts[0])[0].length : 0;
			const dedented = parts.map((part) => part.slice(Math.min(blockIndent, /^\s*/.exec(part)[0].length)));
			target[key] = raw[0] === "|" ? dedented.join("\n") : dedented.join(" ").trim();
			i = j - 1;
			continue;
		}
		if (raw === "") {
			let j = i + 1;
			while (j < lines.length && (lines[j].trim() === "" || /^\s*#/.test(lines[j]))) j++;
			const nextIndent = j < lines.length ? /^\s*/.exec(lines[j])[0].length : 0;
			if (j < lines.length && !CLOSER_RE.test(lines[j]) && nextIndent > indent) {
				if (!(key in target) || !isPlainObject(target[key])) target[key] = {};
				if (indent === 0) nested = key;
				continue;
			}
		}
		target[key] = parseScalar(raw);
	}
	if (!closed) return { data: {}, body: source };
	return { data, body: lines.slice(i).join("\n").replace(/^\n+/, "").trimEnd() };
}

export function isPlainObject(value) {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Fold a parsed frontmatter map into the shape this store writes. The
 * reader accepts a nested ZCode-style `metadata` object; the writer only
 * ever emits flat scalar keys, so nested values are folded into the top
 * level and anything still non-scalar is dropped — a rewrite must never
 * turn a nested object into `"[object Object]"`. Mutates and returns `data`. */
function flattenForWrite(data) {
	const meta = isPlainObject(data.metadata) ? data.metadata : null;
	if (meta) {
		for (const [key, value] of Object.entries(meta)) {
			if (data[key] === undefined || data[key] === "" || isPlainObject(data[key])) data[key] = value;
		}
		delete data.metadata;
	}
	for (const key of Object.keys(data)) {
		if (typeof data[key] === "object" && data[key] !== null) delete data[key];
	}
	return data;
}

/** Serialize the flat frontmatter plus body. Key order is the insertion
 * order of `data`; undefined, null and non-scalar values are skipped. */
export function formatDocument(data, body = "") {
	const lines = Object.entries(data)
		.filter(([, value]) => value !== undefined && value !== null && typeof value !== "object")
		.map(([key, value]) => `${key}: ${encodeScalar(value)}`);
	return `---\n${lines.join("\n")}\n---\n\n${String(body ?? "").trim()}\n`;
}

function asString(value) {
	if (typeof value === "string") return value.trim();
	if (value === undefined || value === null || typeof value === "object") return "";
	return String(value);
}

function asBool(value) {
	return value === true || /^(?:true|yes|1)$/i.test(asString(value));
}

/** A known status, else `fallback`. */
export function normalizeStatus(value, fallback = "") {
	const status = String(value ?? "").trim().toLowerCase();
	return MEMORY_STATUSES.includes(status) ? status : fallback;
}

/** Whether an entry is effective, that is part of the injected index. */
export function isFiled(entry) {
	return entry?.status === FILED;
}

/** A memory-language setting as it is stored: "" (not set — a project then
 *  follows the global tier), "auto", or a code of MEMORY_LANGUAGES. "inherit"
 *  reads as not set. Anything else is an INVALID_LANGUAGE. */
export function normalizeMemoryLanguage(value) {
	const text = String(value ?? "").trim().toLowerCase();
	if (text === "" || text === "inherit") return "";
	if (text === MEMORY_LANGUAGE_AUTO || Object.hasOwn(MEMORY_LANGUAGES, text)) return text;
	throw new MemoryError("INVALID_LANGUAGE", `language must be "auto" or one of: ${Object.keys(MEMORY_LANGUAGES).join(", ")}`, 400);
}

/** The key a tier is stored under: no project (a session without a usable
 *  cwd) means the global tier. */
function tierKeyOf(projectKey) {
	return projectKey === null || projectKey === undefined || projectKey === "" ? GLOBAL_PROJECT : normalizeProjectKey(projectKey);
}

/** The setting as read back from disk: a value that cannot be understood
 *  reads as not set rather than failing every listing. */
function storedMemoryLanguage(value) {
	try {
		return normalizeMemoryLanguage(value);
	} catch {
		return "";
	}
}

/** Judge the content of a real write. A status-only write skips this: its
 * content is already on disk, and a hand-placed file must still be filable. */
function assertWritableContent(description, body) {
	if (!description) {
		throw new MemoryError("INVALID_DESCRIPTION", "description is required: it is the line the agent sees", 400);
	}
	if (description.length > MEMORY_DESCRIPTION_MAX_CHARS) {
		throw new MemoryError("INVALID_DESCRIPTION", `description must be at most ${MEMORY_DESCRIPTION_MAX_CHARS} characters`, 400);
	}
	if (Buffer.byteLength(body, "utf8") > MEMORY_BODY_MAX_BYTES) {
		throw new MemoryError("BODY_TOO_LARGE", `body must be at most ${MEMORY_BODY_MAX_BYTES} bytes`, 413);
	}
	for (const [field, text] of [["description", description], ["body", body]]) {
		const pattern = findSecret(text);
		if (pattern) {
			throw new MemoryError("SECRET_REFUSED", `${field} matches the "${pattern}" credential pattern; store where the secret lives, not the secret`, 422);
		}
	}
}

function readEntry(text, file, project) {
	const { data, body } = parseDocument(text);
	const meta = isPlainObject(data.metadata) ? data.metadata : {};
	const pick = (key) => (data[key] === undefined || data[key] === "" || isPlainObject(data[key]) ? meta[key] : data[key]);
	const type = asString(pick("type")).toLowerCase();
	const origin = asString(pick("origin")).toLowerCase();
	const statusRaw = asString(pick("status")).toLowerCase();
	const statusByRaw = asString(pick("statusBy")).toLowerCase();
	const extra = {};
	for (const [key, value] of Object.entries(data)) {
		if (!KNOWN_KEYS.has(key)) extra[key] = value;
	}
	return {
		project,
		name: basename(file, ".md"),
		type: MEMORY_TYPES.includes(type) ? type : "other",
		description: asString(pick("description")),
		created: asString(pick("created")),
		updated: asString(pick("updated")),
		origin: MEMORY_ORIGINS.includes(origin) ? origin : "user",
		// No status at all is an older document: it was effective before, so it
		// stays filed. An unknown value is not trusted: the entry waits.
		status: MEMORY_STATUSES.includes(statusRaw) ? statusRaw : statusRaw ? INBOX : FILED,
		// Who decided the status: a user decision is never overridden by corroboration.
		statusBy: STATUS_DECIDERS.includes(statusByRaw) ? statusByRaw : "",
		pinned: asBool(pick("pinned")),
		agentSession: asString(pick("agentSession")),
		lastUsedAt: asString(pick("lastUsedAt")) || null,
		forgottenAt: asString(pick("forgottenAt")) || null,
		forgottenReason: asString(pick("forgottenReason")) || null,
		body,
		extra,
	};
}

/** One line of whitespace, or the first non-empty body line. */
function describe(entry) {
	const text = entry.description.replace(/\s+/g, " ").trim();
	if (text) return text;
	return entry.body.split("\n").map((line) => line.trim()).find(Boolean) || "";
}

export function truncateDescription(text, max = MEMORY_INDEX_DESCRIPTION_MAX_CHARS) {
	const flat = String(text ?? "").replace(/\s+/g, " ").trim();
	if (flat.length <= max) return flat;
	return `${flat.slice(0, Math.max(1, max - 1))}…`;
}

/** The injected index line. The management tab shows exactly this string. */
export function indexLine(entry, { global = false } = {}) {
	const date = String(entry.updated || entry.created || "").slice(0, 10);
	const tag = global || entry.project === GLOBAL_PROJECT ? " [global]" : "";
	return `- ${entry.name} — ${truncateDescription(describe(entry))} (${entry.type}, ${entry.origin}, ${date})${tag}`;
}

const TYPE_WEIGHT = Object.freeze(Object.fromEntries(MEMORY_TYPES.map((type, rank) => [type, rank])));

/** Index order of the filed set: pinned, then the current project before
 * `global`, then type weight, then most recently updated. Reads never change
 * this order, and the function does not look at `status` — callers rank
 * `entries.filter(isFiled)`. */
export function rankEntries(entries, projectKey) {
	return [...entries].sort((a, b) => {
		if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
		const tier = tierRank(a, projectKey) - tierRank(b, projectKey);
		if (tier) return tier;
		const weight = TYPE_WEIGHT[a.type] - TYPE_WEIGHT[b.type];
		if (weight) return weight;
		return b.updated.localeCompare(a.updated) || a.name.localeCompare(b.name);
	});
}

function tierRank(entry, projectKey) {
	if (entry.project === projectKey) return 0;
	if (entry.project === GLOBAL_PROJECT) return 1;
	return 2;
}

// ---------------------------------------------------------------------------
// Files
// ---------------------------------------------------------------------------

function assertInside(root, target) {
	if (target !== root && !target.startsWith(root + sep)) {
		throw new MemoryError("OUTSIDE_ROOT", "path escapes the memory store root", 400);
	}
}

function readTextOrNull(file) {
	try {
		return readFileSync(file, "utf8");
	} catch (err) {
		if (err && err.code === "ENOENT") return null;
		throw err;
	}
}

function writeFileAtomic(file, text) {
	mkdirSync(dirname(file), { recursive: true });
	const tmp = join(dirname(file), `.${basename(file)}.tmp-${process.pid}-${tmpCounter++}`);
	try {
		writeFileSync(tmp, text, { mode: 0o600 });
		renameSync(tmp, file);
	} catch (err) {
		try {
			unlinkSync(tmp);
		} catch {
			// the temp file was never created
		}
		throw err;
	}
}

function listMarkdown(dir) {
	if (!existsSync(dir)) return [];
	return readdirSync(dir, { withFileTypes: true })
		.filter((ent) => ent.isFile() && ent.name.endsWith(".md") && !ent.name.startsWith("."))
		.map((ent) => ent.name)
		.sort();
}

// ---------------------------------------------------------------------------
// Project key
// ---------------------------------------------------------------------------

const projectKeyCache = new Map();

function gitEnv() {
	const env = { ...process.env };
	// An inherited GIT_DIR would answer for a different repository.
	delete env.GIT_DIR;
	delete env.GIT_WORK_TREE;
	return env;
}

function canonicalPath(target) {
	try {
		return realpathSync.native(target);
	} catch {
		try {
			return realpathSync(target);
		} catch {
			return resolve(target);
		}
	}
}

function hashPath(target) {
	return createHash("sha256").update(target).digest("hex").slice(0, 16);
}

/** `<basename>-<16 hex>`: readable, filesystem-safe, and unique per path. */
export function projectKeyFor(repoPath) {
	const canonical = canonicalPath(repoPath);
	return `${slugify(basename(canonical)) || "project"}-${hashPath(canonical)}`;
}

/** The repository a common directory belongs to: the parent of `<repo>/.git`,
 * or the common directory itself for a bare repository. */
function repoPathOfCommonDir(commonDir) {
	return basename(commonDir) === ".git" ? dirname(commonDir) : commonDir;
}

/** `{ key, path }` for a project root: the key plus the canonical path it was
 * derived from — the one label the settings UI shows for that project, whoever
 * the session cwd sat inside it. */
function projectIdentity(repoPath) {
	const path = canonicalPath(repoPath);
	return Object.freeze({ key: projectKeyFor(path), path });
}

function rememberCwd(cwd, identity) {
	if (projectKeyCache.size >= PROJECT_KEY_CACHE_MAX) projectKeyCache.clear();
	projectKeyCache.set(cwd, identity);
	return identity;
}

function fallbackProject(cwd) {
	return projectIdentity(resolve(cwd));
}

/** `{ key, path }` for a session cwd, blocking form. The parent of the Git
 * common directory, so every linked worktree and sub-directory of one
 * repository shares one memory and one `path`; the cwd itself outside a
 * repository. Cached per cwd for the life of the process, so a directory that
 * becomes a repository later keeps its fallback key until restart. */
export function resolveProjectSync(cwd) {
	const base = resolve(cwd);
	const cached = projectKeyCache.get(base);
	if (cached) return cached;
	let commonDir = null;
	for (const args of GIT_COMMON_DIR_ARGV) {
		let res;
		try {
			res = spawnSync("git", args, { cwd: base, encoding: "utf8", timeout: GIT_TIMEOUT_MS, env: gitEnv() });
		} catch {
			break;
		}
		if (res.error) break;
		if (res.status === 0) {
			const out = String(res.stdout || "").trim();
			if (out) {
				commonDir = isAbsolute(out) ? out : resolve(base, out);
				break;
			}
		}
	}
	return rememberCwd(base, commonDir ? projectIdentity(repoPathOfCommonDir(commonDir)) : fallbackProject(base));
}

/** Project key for a session cwd: `resolveProjectSync(cwd).key`. */
export function resolveProjectKeySync(cwd) {
	return resolveProjectSync(cwd).key;
}

const GIT_MISSING = Symbol("git-missing");

function runGit(args, cwd) {
	return new Promise((done) => {
		try {
			execFile("git", args, { cwd, encoding: "utf8", timeout: GIT_TIMEOUT_MS, env: gitEnv() }, (err, stdout) => {
				if (err && err.code === "ENOENT") return done(GIT_MISSING);
				const text = String(stdout ?? "").trim();
				done(!err && text ? text : null);
			});
		} catch {
			done(null);
		}
	});
}

/** `{ key, path }` for a session cwd, asynchronous form of resolveProjectSync. */
export async function resolveProject(cwd) {
	const base = resolve(cwd);
	const cached = projectKeyCache.get(base);
	if (cached) return cached;
	let commonDir = null;
	for (const args of GIT_COMMON_DIR_ARGV) {
		const out = await runGit(args, base);
		if (out === GIT_MISSING) break;
		if (out) {
			commonDir = isAbsolute(out) ? out : resolve(base, out);
			break;
		}
	}
	return rememberCwd(base, commonDir ? projectIdentity(repoPathOfCommonDir(commonDir)) : fallbackProject(base));
}

/** Project key for a session cwd, asynchronous form of resolveProjectKeySync. */
export async function resolveProjectKey(cwd) {
	return (await resolveProject(cwd)).key;
}
/** Test hook: forget every cached cwd → key mapping. */
export function resetProjectKeyCache() {
	projectKeyCache.clear();
}

// ---------------------------------------------------------------------------
// Store
// ---------------------------------------------------------------------------

export class MemoryStore {
	constructor({ root = defaultMemoryRoot(), now = () => new Date() } = {}) {
		// Canonical form, so a root kept behind a symlink is still the root.
		this.root = canonicalPath(resolve(root));
		this.now = now;
	}

	resolvePath(...segments) {
		const target = resolve(this.root, ...segments);
		assertInside(this.root, target);
		// Lexical containment is not enough: a symlinked directory inside the
		// store would let a write leave it. The root itself may be a symlink;
		// nothing below it may.
		let cursor = this.root;
		for (const part of relative(this.root, target).split(sep)) {
			cursor = join(cursor, part);
			let stats;
			try {
				stats = lstatSync(cursor);
			} catch (err) {
				if (err && err.code === "ENOENT") break;
				throw err;
			}
			if (stats.isSymbolicLink()) {
				throw new MemoryError("OUTSIDE_ROOT", "path leaves the memory store through a symbolic link", 400);
			}
		}
		return target;
	}

	projectDir(projectKey) {
		return this.resolvePath("projects", normalizeProjectKey(projectKey));
	}

	entryFile(projectKey, name) {
		return join(this.projectDir(projectKey), "memory", `${normalizeName(name)}.md`);
	}

	trashFile(projectKey, name) {
		return join(this.projectDir(projectKey), ".trash", `${normalizeName(name)}.md`);
	}

	historyDir(projectKey) {
		return join(this.projectDir(projectKey), ".history");
	}

	// -- project registry ----------------------------------------------------

	readMeta() {
		const text = readTextOrNull(this.resolvePath("meta.json"));
		if (!text) return { projects: {} };
		try {
			const parsed = JSON.parse(text);
			return isPlainObject(parsed) && isPlainObject(parsed.projects) ? { projects: parsed.projects } : { projects: {} };
		} catch {
			return { projects: {} };
		}
	}

	writeMeta(meta) {
		writeFileAtomic(this.resolvePath("meta.json"), `${JSON.stringify(meta, null, "\t")}\n`);
	}

	/** The meta.json record of one tier. `global` keeps a record under its
	 *  reserved key like every project does — it is never a project row
	 *  (`listProjects` skips the key, `touchProject` leaves it alone). */
	tierRecord(meta, projectKey) {
		const record = meta.projects[tierKeyOf(projectKey)];
		return isPlainObject(record) ? record : {};
	}

	/** Every known project, `global` first, then most recently seen. A row
	 *  carries the tier's own `memoryLanguage` setting and the
	 *  `effectiveLanguage` it resolves to, and `registered`: whether
	 *  `meta.json` has a row for the project (`touchProject`). A project known
	 *  only by its folder — entries saved without a session resolving it — is
	 *  listed for those entries but takes no memory-language setting
	 *  (`setMemoryLanguage` refuses it), so the client offers no picker there.
	 *  No entry is read here: the inbox count is asked for separately
	 *  (`countInbox`). */
	listProjects() {
		const meta = this.readMeta();
		const { projects } = meta;
		const rows = new Map();
		for (const [key, info] of Object.entries(projects)) {
			if (key === GLOBAL_PROJECT || !PROJECT_KEY_RE.test(key)) continue;
			rows.set(key, { key, path: asString(info?.path), lastCwd: asString(info?.lastCwd), lastSeenAt: asString(info?.lastSeenAt), registered: true });
		}
		const projectsDir = this.resolvePath("projects");
		if (existsSync(projectsDir)) {
			for (const ent of readdirSync(projectsDir, { withFileTypes: true })) {
				if (ent.isDirectory() && ent.name !== GLOBAL_PROJECT && PROJECT_KEY_RE.test(ent.name) && !rows.has(ent.name)) {
					rows.set(ent.name, { key: ent.name, path: "", lastCwd: "", lastSeenAt: "", registered: false });
				}
			}
		}
		const sorted = [...rows.values()].sort((a, b) => b.lastSeenAt.localeCompare(a.lastSeenAt) || a.key.localeCompare(b.key));
		const described = (row) => ({ ...row, memoryLanguage: this.memoryLanguageSettingOf(meta, row.key), effectiveLanguage: this.resolveMemoryLanguage(meta, row.key) });
		return [
			described({ key: GLOBAL_PROJECT, path: "", lastCwd: "", lastSeenAt: "", registered: true, global: true }),
			...sorted.map((row) => described({ ...row, global: false })),
		];
	}

	/** Record that a session resolved `key` from `cwd`. The record is rebuilt,
	 *  so the memory-language setting is carried over. */
	touchProject(projectKey, { path, cwd } = {}) {
		const key = normalizeProjectKey(projectKey);
		if (key === GLOBAL_PROJECT) return;
		const meta = this.readMeta();
		const previous = this.tierRecord(meta, key);
		const memoryLanguage = storedMemoryLanguage(previous.memoryLanguage);
		meta.projects[key] = {
			path: path ?? asString(previous.path),
			lastCwd: cwd ?? asString(previous.lastCwd),
			lastSeenAt: formatTimestamp(this.now()),
			...(memoryLanguage ? { memoryLanguage } : {}),
		};
		this.writeMeta(meta);
	}

	/** The memory-language setting of one tier as stored: "" (not set),
	 *  "auto" or a language code. */
	memoryLanguageSettingOf(meta, projectKey) {
		return storedMemoryLanguage(this.tierRecord(meta, projectKey).memoryLanguage);
	}

	/** The setting of one tier, read from disk. */
	memoryLanguageSetting(projectKey) {
		return this.memoryLanguageSettingOf(this.readMeta(), projectKey);
	}

	/** The language the memories of one tier are written in — a language code,
	 *  or "" when the model decides. The tier's own setting wins; a project
	 *  without one follows the global tier, which has nothing above it. */
	resolveMemoryLanguage(meta, projectKey) {
		const key = tierKeyOf(projectKey);
		const own = this.memoryLanguageSettingOf(meta, key);
		if (own === MEMORY_LANGUAGE_AUTO) return "";
		if (own !== "" || key === GLOBAL_PROJECT) return own;
		const inherited = this.memoryLanguageSettingOf(meta, GLOBAL_PROJECT);
		return inherited === MEMORY_LANGUAGE_AUTO ? "" : inherited;
	}

	/** The language the memories of `projectKey`'s tier are written in ("" =
	 *  the model decides). */
	memoryLanguageOf(projectKey) {
		return this.resolveMemoryLanguage(this.readMeta(), projectKey);
	}

	/** Set the memory-language setting of one tier and return the setting
	 *  with the language it resolves to. A preference rather than content:
	 *  the last write wins, there is no compare-and-set. */
	setMemoryLanguage(projectKey, value) {
		const key = tierKeyOf(projectKey);
		const language = normalizeMemoryLanguage(value);
		const meta = this.readMeta();
		// A project without a registry row is not one the picker can offer: writing
		// the setting would create a row with no path, shown as a bare key.
		if (key !== GLOBAL_PROJECT && !isPlainObject(meta.projects[key])) {
			throw new MemoryError("INVALID_PROJECT", "unknown memory project", 400);
		}
		const record = this.tierRecord(meta, key);
		if (language === "") delete record.memoryLanguage;
		else record.memoryLanguage = language;
		meta.projects[key] = record;
		this.writeMeta(meta);
		return { memoryLanguage: language, effectiveLanguage: this.resolveMemoryLanguage(meta, key) };
	}

	/** Live entries of one tier that are not filed yet — the count the
	 *  manager's project picker shows. Reads the tier's entries. */
	countInbox(projectKey) {
		return this.list(projectKey).filter((entry) => !isFiled(entry)).length;
	}

	// -- entries -------------------------------------------------------------

	/** Live entries of one tier, most recently updated first. */
	list(projectKey, { type, query } = {}) {
		const key = normalizeProjectKey(projectKey);
		const dir = join(this.projectDir(key), "memory");
		const needle = String(query ?? "").trim().toLowerCase();
		const entries = [];
		for (const file of listMarkdown(dir)) {
			const text = readTextOrNull(join(dir, file));
			if (text === null) continue;
			const entry = readEntry(text, file, key);
			if (type && entry.type !== type) continue;
			if (needle && !`${entry.name}\n${entry.description}`.toLowerCase().includes(needle)) continue;
			entries.push(entry);
		}
		return entries.sort((a, b) => b.updated.localeCompare(a.updated) || a.name.localeCompare(b.name));
	}

	get(projectKey, name) {
		const text = readTextOrNull(this.entryFile(projectKey, name));
		return text === null ? null : readEntry(text, `${normalizeName(name)}.md`, normalizeProjectKey(projectKey));
	}

	/** Create or update. An existing entry is replaced unless `expectedUpdated`
	 * is given and stale, which is a CONFLICT; the previous version is kept in
	 * `.history`. A write without `status` keeps the status of an updated
	 * entry; a new one lands where its origin says.
	 *
	 * `session` is the id of the session an agent saves from. Corroboration
	 * files an inbox entry: an agent save from a session other than the one
	 * that stored it last. A second save from the same session changes
	 * nothing — one session never confirms its own observation. A status the
	 * user set (`statusBy`) is never overridden by corroboration, and new
	 * agent content is never effective on its own: a save that changes a
	 * filed entry moves it back to the inbox, whoever filed it before.
	 *
	 * `carriedFromDisk` marks a status-only write. Its content is the one
	 * already on disk and is not judged again, so a hand-placed file can
	 * still be filed or unfiled. */
	save(projectKey, input, { expectedUpdated, session, carriedFromDisk = false } = {}) {
		const key = normalizeProjectKey(projectKey);
		const name = normalizeName(input?.name);
		const previous = this.get(key, name);
		const type = String(input?.type ?? "").trim().toLowerCase();
		if (!MEMORY_TYPES.includes(type)) {
			throw new MemoryError("INVALID_TYPE", `type must be one of: ${MEMORY_TYPES.join(", ")}`, 400);
		}
		const description = String(input?.description ?? "").replace(/\s+/g, " ").trim();
		const body = String(input?.body ?? "");
		// Only a write that changes the content is judged (see assertWritableContent).
		const carried = carriedFromDisk === true && previous !== null
			&& previous.description.replace(/\s+/g, " ").trim() === description
			&& previous.body.trim() === body.trim();
		if (!carried) assertWritableContent(description, body);
		const originInput = String(input?.origin ?? "").trim().toLowerCase();
		const origin = MEMORY_ORIGINS.includes(originInput) ? originInput : "agent";

		// Not given (undefined, null, "") keeps the status; anything else must
		// be a known status, so a typo cannot make an entry effective.
		const statusGiven = input?.status !== undefined && input?.status !== null && input?.status !== "";
		let status = statusGiven ? normalizeStatus(input.status, "") : previous ? previous.status : DEFAULT_STATUS_BY_ORIGIN[origin];
		// The session of the last agent save. A write from the settings UI or
		// an import keeps it, so the entry still remembers who stored it.
		const agentSession = origin === "agent"
			? String(session ?? "").trim() || previous?.agentSession || ""
			: previous?.agentSession || "";
		const contentChanged = previous !== null
			&& (previous.description.replace(/\s+/g, " ").trim() !== description || previous.body.trim() !== body.trim());
		let statusBy;
		if (statusGiven) {
			// An explicit status is the writer's decision. A status-only write
			// always comes from the settings UI, whatever the origin says.
			statusBy = origin === "agent" && carriedFromDisk !== true ? "agent" : "user";
		} else if (previous && origin === "agent" && status === FILED && contentChanged) {
			// New agent content waits again, whoever filed the entry before.
			status = INBOX;
			statusBy = "agent";
		} else if (previous && status === INBOX && origin === "agent" && agentSession !== "" && previous.agentSession !== agentSession && previous.statusBy !== "user") {
			status = FILED;
			statusBy = "agent";
		} else {
			statusBy = previous ? previous.statusBy : DEFAULT_STATUS_BY_ORIGIN[origin] === FILED ? "user" : "agent";
		}
		if (!MEMORY_STATUSES.includes(status)) {
			throw new MemoryError("INVALID_STATUS", `status must be one of: ${MEMORY_STATUSES.join(", ")}`, 400);
		}
		// Compare-and-swap. Every store method is synchronous, so within one
		// host process the read-check-rename below cannot interleave with
		// another writer; two host processes sharing one root (a second
		// `dsh web` against the same profile) are outside this contract —
		// the design lists the store as single-writer per root.
		// `null` means create-only; an empty stamp matches a stamp-less entry.
		if (expectedUpdated !== undefined) {
			const current = previous ? (previous.updated ?? "") : null;
			const wanted = expectedUpdated === null ? null : String(expectedUpdated ?? "");
			if (current !== wanted) {
				// A create-only request that found an existing entry is a duplicate, not a stale read.
				const message = wanted === null && current !== null
					? `a memory named "${name}" already exists; edit it instead`
					: "the memory changed since it was read; reload and retry";
				throw new MemoryError("CONFLICT", message, 409);
			}
		}
		const stamp = nextStamp(previous?.updated, this.now());
		const file = this.entryFile(key, name);
		if (previous) this.snapshotHistory(key, name, readTextOrNull(file));
		const pinned = input?.pinned === undefined ? (previous ? previous.pinned : false) : input.pinned === true;
		const document = {
			name,
			type,
			description,
			created: previous?.created || stamp,
			updated: stamp,
			origin,
			status,
			pinned,
		};
		if (agentSession) document.agentSession = agentSession;
		if (statusBy) document.statusBy = statusBy;
		if (previous?.lastUsedAt) document.lastUsedAt = previous.lastUsedAt;
		writeFileAtomic(file, formatDocument(document, body));
		this.writeIndex(key);
		return this.get(key, name);
	}

	/** Move one entry between `filed` and `inbox`. A real change: it takes a
	 * new stamp, keeps the previous version in `.history` and refuses a stale
	 * `expectedUpdated`. The content is not sent again — the entry is saved
	 * again from disk with only the status replaced. Asking for the status the
	 * entry already has writes nothing, but a stale `expectedUpdated` is
	 * still a CONFLICT. The content is carried from disk unchanged and is
	 * not judged again, so a hand-placed file can be filed or unfiled. */
	setStatus(projectKey, name, status, { expectedUpdated } = {}) {
		const key = normalizeProjectKey(projectKey);
		const next = normalizeStatus(status, "");
		if (!MEMORY_STATUSES.includes(next)) {
			throw new MemoryError("INVALID_STATUS", `status must be one of: ${MEMORY_STATUSES.join(", ")}`, 400);
		}
		const entry = this.get(key, name);
		if (!entry) throw new MemoryError("NOT_FOUND", "memory not found", 404);
		if (expectedUpdated !== undefined && String(expectedUpdated ?? "") !== (entry.updated ?? "")) {
			throw new MemoryError("CONFLICT", "the memory changed since it was read; reload and retry", 409);
		}
		if (entry.status === next) return entry;
		return this.save(key, { ...entry, status: next }, { expectedUpdated, carriedFromDisk: true });
	}

	/** Record a read. Changes `lastUsedAt` only: neither `updated` nor the
	 * index moves, so a read never appends a runtime-context snapshot. */
	markUsed(projectKey, name) {
		const key = normalizeProjectKey(projectKey);
		const entry = this.get(key, name);
		if (!entry) throw new MemoryError("NOT_FOUND", "memory not found", 404);
		const text = readTextOrNull(this.entryFile(key, entry.name));
		const data = flattenForWrite(parseDocument(text).data);
		data.lastUsedAt = formatTimestamp(this.now());
		writeFileAtomic(this.entryFile(key, entry.name), formatDocument(data, entry.body));
		return { ...entry, lastUsedAt: data.lastUsedAt };
	}

	/** Soft delete into `.trash`, keeping the reason the agent gave. */
	forget(projectKey, name, { reason, expectedUpdated } = {}) {
		const key = normalizeProjectKey(projectKey);
		const entry = this.get(key, name);
		if (!entry) throw new MemoryError("NOT_FOUND", "memory not found", 404);
		if (expectedUpdated !== undefined && (entry.updated ?? "") !== String(expectedUpdated ?? "")) {
			throw new MemoryError("CONFLICT", "the memory changed since it was read; reload and retry", 409);
		}
		const file = this.entryFile(key, entry.name);
		const text = readTextOrNull(file);
		const reasonPattern = findSecret(String(reason ?? ""));
		if (reasonPattern) {
			throw new MemoryError("SECRET_REFUSED", `reason matches the "${reasonPattern}" credential pattern; describe why, not the secret`, 422);
		}
		this.snapshotHistory(key, entry.name, text);
		const data = flattenForWrite(parseDocument(text).data);
		const previousTrash = readTextOrNull(this.trashFile(key, entry.name));
		if (previousTrash !== null) this.snapshotHistory(key, entry.name, previousTrash);
		data.forgottenAt = formatTimestamp(this.now());
		data.forgottenReason = String(reason ?? "").trim();
		writeFileAtomic(this.trashFile(key, entry.name), formatDocument(data, entry.body));
		unlinkSync(file);
		this.writeIndex(key);
	}

	listTrash(projectKey) {
		const key = normalizeProjectKey(projectKey);
		const dir = join(this.projectDir(key), ".trash");
		return listMarkdown(dir)
			.map((file) => {
				const text = readTextOrNull(join(dir, file));
				return text === null ? null : readEntry(text, file, key);
			})
			.filter(Boolean)
			.sort((a, b) => (b.forgottenAt || "").localeCompare(a.forgottenAt || "") || a.name.localeCompare(b.name));
	}

	/** Move a trash entry back. Refuses to overwrite a live memory. */
	restore(projectKey, name) {
		const key = normalizeProjectKey(projectKey);
		const trashFile = this.trashFile(key, name);
		const text = readTextOrNull(trashFile);
		if (text === null) throw new MemoryError("NOT_FOUND", "memory not found in trash", 404);
		if (this.get(key, name)) {
			throw new MemoryError("CONFLICT", "a memory with this name already exists; forget or rename it first", 409);
		}
		const parsed = parseDocument(text);
		const data = flattenForWrite(parsed.data);
		const body = parsed.body;
		delete data.forgottenAt;
		delete data.forgottenReason;
		writeFileAtomic(this.entryFile(key, name), formatDocument(data, body));
		unlinkSync(trashFile);
		this.writeIndex(key);
		return this.get(key, name);
	}

	/** Delete a trash entry for good. */
	purge(projectKey, name) {
		const trashFile = this.trashFile(projectKey, name);
		if (!existsSync(trashFile)) throw new MemoryError("NOT_FOUND", "memory not found in trash", 404);
		unlinkSync(trashFile);
	}

	// -- derived files -------------------------------------------------------

	/** MEMORY.md: the filed entries as `- [name](memory/<file>) — description`
	 * lines in index order, then an `## Inbox` section for the entries that
	 * wait. The first part is what the model is shown. */
	writeIndex(projectKey) {
		const key = normalizeProjectKey(projectKey);
		const line = (entry) => `- [${entry.name}](memory/${entry.name}.md) — ${describe(entry)}`;
		const live = this.list(key);
		const parts = [];
		const filed = rankEntries(live.filter(isFiled), key).map(line);
		if (filed.length) parts.push(filed.join("\n"));
		const inbox = live.filter((entry) => !isFiled(entry)).map(line);
		if (inbox.length) parts.push(`## Inbox\n\n${inbox.join("\n")}`);
		writeFileAtomic(this.resolvePath("projects", key, INDEX_FILE), parts.length ? `${parts.join("\n\n")}\n` : "");
	}

	listHistory(projectKey, name) {
		const key = normalizeProjectKey(projectKey);
		const escaped = normalizeName(name).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
		const re = new RegExp(`^${escaped}\\.(\\d+)\\.md$`);
		const dir = this.historyDir(key);
		if (!existsSync(dir)) return [];
		return readdirSync(dir)
			.map((file) => {
				const match = re.exec(file);
				return match ? { file, at: Number(match[1]), path: join(dir, file) } : null;
			})
			.filter(Boolean)
			.sort((a, b) => b.at - a.at);
	}

	/** Keep the newest MEMORY_HISTORY_KEEP previous versions of one memory. */
	snapshotHistory(projectKey, name, text) {
		if (text === null) return;
		const key = normalizeProjectKey(projectKey);
		const dir = this.historyDir(key);
		mkdirSync(dir, { recursive: true });
		const history = this.listHistory(key, name);
		let at = Date.now();
		if (history.length && history[0].at >= at) at = history[0].at + 1;
		const target = join(dir, `${normalizeName(name)}.${at}.md`);
		writeFileAtomic(target, text);
		for (const stale of this.listHistory(key, name).slice(MEMORY_HISTORY_KEEP)) {
			unlinkSync(stale.path);
		}
	}
}
