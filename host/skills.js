/**
 * Skills sheet: the host half of the Skills tab.
 *
 * The inventory is whatever DSH's skill registry resolves (`ctx.skills.list`),
 * so the tab is compatible with the native skill directories by construction:
 * the profile's filesystem provider scans and watches them. Every item is
 * classified by origin; this plugin's bundled skills are marked built-in —
 * they can be switched off but never deleted.
 *
 * Switching a skill off uses the layer that can enforce it. The registry lets
 * the nearest scope layer win a duplicate name outright, and the filesystem
 * provider lives in the agent-preset layer, so a shadow candidate from this
 * (global) provider would lose. Instead:
 *  - this plugin's own candidates are listed with both invocation flags off;
 *  - a writable filesystem skill gets the native frontmatter switches
 *    (`disable-model-invocation` / `user-invocable`), which every layer honours
 *    and the watcher picks up without a restart — the lines the file had
 *    before are kept in a marker comment and restored on switching on, and a
 *    switch the author wrote by hand is never removed;
 *  - anything else (a plugin or preset provider, a read-only root) is locked.
 * After every write the sheet is re-read and the change reports `enforced`.
 */
import { access, chmod, lstat, mkdir, readdir, readFile, realpath, rename, rm, stat, unlink, writeFile } from "node:fs/promises";
import { constants as fsConstants } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve, sep } from "node:path";
import { SWITCHMAN_SETTINGS_NS } from "./teams.js";

export const PROVIDER_NAME = "dsh-switchman";
/** Same grammar as host/skill-registry.js (kept local: a skill name is also a directory name). */
const SKILL_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SKILL_FILE = "SKILL.md";
const CONTENT_CAP = 20000;
const MODEL_INVOCATION_KEY = "disable-model-invocation";
const USER_INVOCABLE_KEY = "user-invocable";
const SWITCH_KEYS = [MODEL_INVOCATION_KEY, USER_INVOCABLE_KEY];
/** The frontmatter comment that records what the two switches were before the tab wrote them. */
const SWITCH_MARKER = "# dsh-switchman: switched-off ";
const FS_SOURCES = new Set(["project-dsh", "project-agents", "custom", "user-dsh", "user-agents"]);
const READONLY_SEGMENTS = new Set(["node_modules", ".system"]);

/** Shared with index.js: the bundled candidate list, the candidates the
 *  provider listed last, and the provider control used to invalidate. */
export const skillsRuntime = { bundled: [], listed: [], control: null };

/** A failed skills sheet operation; carries its HTTP status and optional payload. */
export class SkillsSheetError extends Error {
	/**
	 * @param {number} status - the HTTP status to answer with.
	 * @param {string} message - the human-readable reason.
	 * @param {Record<string, unknown>} [extra] - fields merged into the answer.
	 */
	constructor(status, message, extra = {}) {
		super(message);
		this.name = "SkillsSheetError";
		this.status = status;
		this.extra = extra;
	}
}

/** Read one volatile settings field's raw value (live `.get()` reference). */
function rawOf(field) {
	if (field !== null && typeof field === "object" && typeof field.get === "function") {
		try {
			return field.get();
		} catch {
			return undefined;
		}
	}
	return field;
}

/** The names switched off through this tab, as a set. */
export function disabledNamesOf(config) {
	const raw = rawOf(config?.skillsDisabled);
	const names = new Set();
	if (Array.isArray(raw)) {
		for (const entry of raw) if (typeof entry === "string" && entry !== "") names.add(entry);
	}
	return names;
}

/** Apply the disabled policy to this plugin's candidates (the index.js provider). */
export function withSkillPolicy(candidates, config) {
	const disabled = disabledNamesOf(config);
	if (disabled.size === 0) return candidates;
	return candidates.map((candidate) =>
		disabled.has(candidate.name) ? { ...candidate, invocation: { modelInvocable: false, userInvocable: false } } : candidate,
	);
}

/** Host-local skill roots DSH scans regardless of the workspace. */
export function skillRoots(env = process.env) {
	const dshHome = env.DSH_HOME || join(homedir(), ".dsh");
	const agentsHome = env.DSH_AGENTS_HOME || join(homedir(), ".agents");
	return { dshHome, agentsHome, userDsh: join(dshHome, "skills"), userAgents: join(agentsHome, "skills") };
}

/** The skill files DSH's own filesystem provider lists for `cwd`, nearest
 *  root first. That provider lives in the agent presets' layers, out of
 *  reach of a host-level registry lookup, so the sheet reads the same
 *  roots itself; the disk is the source, so a new file shows at once. */
export async function scanSkillFiles(cwd, roots = skillRoots()) {
	const ordered = [];
	if (typeof cwd === "string" && cwd !== "") {
		const project = resolve(cwd);
		ordered.push({ path: join(project, ".dsh", "skills"), source: "project-dsh" }, { path: join(project, ".agents", "skills"), source: "project-agents" });
	}
	ordered.push({ path: roots.userDsh, source: "user-dsh" }, { path: roots.userAgents, source: "user-agents" });
	const found = new Map();
	for (const root of ordered) {
		let entries;
		try {
			entries = await readdir(root.path, { withFileTypes: true });
		} catch {
			continue; // a root that does not exist holds no skills
		}
		for (const entry of entries) {
			if (entry.name.startsWith(".")) continue;
			const summary = await fileSkillSummary(join(root.path, entry.name), entry, root.source);
			if (summary && !found.has(summary.name)) found.set(summary.name, summary);
		}
	}
	return [...found.values()];
}

/** One filesystem skill entry — `<name>/SKILL.md` or a flat `<name>.md` —
 *  as the summary the registry would list it under, or null. */
async function fileSkillSummary(entryPath, entry, source) {
	const file = entry.isDirectory() ? join(entryPath, SKILL_FILE) : entry.isFile() && entry.name.endsWith(".md") ? entryPath : "";
	if (file === "") return null;
	let raw;
	try {
		raw = await readFile(file, "utf8");
	} catch {
		return null;
	}
	const keys = readFrontmatter(raw).keys;
	const entryName = entry.isDirectory() ? entry.name : entry.name.slice(0, -".md".length);
	const name = SKILL_NAME.test(String(keys.name ?? "")) ? String(keys.name) : entryName;
	if (!SKILL_NAME.test(name)) return null;
	const flag = (key, fallback) => {
		const value = String(keys[key] ?? "").trim().toLowerCase();
		return value === "" ? fallback : value === "true";
	};
	return {
		name,
		description: String(keys.description ?? ""),
		provider: "dsh-skill-filesystem",
		source,
		path: file,
		invocation: { modelInvocable: !flag("disable-model-invocation", false), userInvocable: flag("user-invocable", true) },
	};
}

/* ------------------------------------------------------------------ */
/* SKILL.md text handling                                              */
/* ------------------------------------------------------------------ */

/** Locate the YAML frontmatter of a SKILL.md: the line indexes of its two
 *  `---` fences, or -1 when the file has none. */
export function splitFrontmatter(raw) {
	const lines = String(raw ?? "")
		.replace(/\r\n/g, "\n")
		.split("\n");
	if (lines[0]?.trim() !== "---") return { lines, start: -1, end: -1 };
	for (let i = 1; i < lines.length; i++) {
		if (lines[i].trim() === "---") return { lines, start: 0, end: i };
	}
	return { lines, start: -1, end: -1 };
}

/** The first line after a frontmatter key's value. Block scalars, multi-line
 *  plain or quoted scalars and nested maps or lists all continue on the
 *  indented lines below the key; a block scalar also spans blank lines. */
function blockEnd(lines, keyLine, end) {
	const value = lines[keyLine].slice(lines[keyLine].indexOf(":") + 1).trim();
	const block = /^[>|][+-]?\d*$/.test(value);
	let i = keyLine + 1;
	while (i < end) {
		if (/^\s+\S/.test(lines[i])) {
			i++;
			continue;
		}
		if (block && /^\s*$/.test(lines[i]) && i + 1 < end && /^\s+\S/.test(lines[i + 1])) {
			i++;
			continue;
		}
		break;
	}
	return i;
}

/** Set (a rendered scalar) or remove (`null`) one top-level frontmatter key,
 *  keeping every other line as written. A file without frontmatter gets one. */
function setFrontmatterKey(lines, start, end, key, value) {
	if (start === -1) {
		if (value === null) return { lines, start, end };
		return { lines: ["---", `${key}: ${value}`, "---", ...lines], start: 0, end: 2 };
	}
	const pattern = new RegExp(`^${key}\\s*:`);
	let keyLine = -1;
	for (let i = start + 1; i < end; i++) {
		if (pattern.test(lines[i])) {
			keyLine = i;
			break;
		}
	}
	if (value === null) {
		if (keyLine === -1) return { lines, start, end };
		return { lines: [...lines.slice(0, keyLine), ...lines.slice(blockEnd(lines, keyLine, end))], start, end: end - (blockEnd(lines, keyLine, end) - keyLine) };
	}
	const rendered = `${key}: ${value}`;
	if (keyLine === -1) return { lines: [...lines.slice(0, end), rendered, ...lines.slice(end)], start, end: end + 1 };
	const stop = blockEnd(lines, keyLine, end);
	return { lines: [...lines.slice(0, keyLine), rendered, ...lines.slice(stop)], start, end: end - (stop - keyLine) + 1 };
}

/** A YAML double-quoted scalar (one line). */
function yamlString(value) {
	return `"${String(value).replace(/\s*\n\s*/g, " ").replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

/** A quoted YAML scalar back to text (best effort; other shapes stay verbatim). */
function yamlText(value) {
	const text = value.trim();
	if (text.length >= 2 && text.startsWith('"') && text.endsWith('"')) {
		try {
			return JSON.parse(text);
		} catch {
			return text.slice(1, -1);
		}
	}
	if (text.length >= 2 && text.startsWith("'") && text.endsWith("'")) return text.slice(1, -1).replace(/''/g, "'");
	return text;
}

/** The top-level frontmatter keys of a SKILL.md (block scalars joined with spaces). */
export function readFrontmatter(raw) {
	const { lines, start, end } = splitFrontmatter(raw);
	const keys = Object.create(null);
	for (let i = start + 1; start !== -1 && i < end; i++) {
		const match = /^([A-Za-z0-9_-]+)\s*:\s*(.*)$/.exec(lines[i]);
		if (!match) continue;
		const stop = blockEnd(lines, i, end);
		const indicator = match[2].trim();
		const parts = lines.slice(i + 1, stop).map((line) => line.trim());
		// A block scalar (`>` folded, `|` literal) continues on the indented lines.
		keys[match[1]] = yamlText(/^[>|][+-]?\d*$/.test(indicator) ? parts.join(indicator.startsWith("|") ? "\n" : " ") : [indicator, ...parts].join(" "));
		i = stop - 1;
	}
	return { keys, lines, start, end };
}

/** The body after the frontmatter block. */
export function bodyOf(raw) {
	const { lines, start, end } = splitFrontmatter(raw);
	if (start === -1) return lines.join("\n").trim();
	return lines.slice(end + 1).join("\n").replace(/^\n+/, "").trim();
}

function finish(lines) {
	return `${lines.join("\n").replace(/\n+$/, "")}\n`;
}

/** The lines of one top-level frontmatter key, from its key line to the end
 *  of its value; null when the key is absent. */
function keyLinesOf(lines, start, end, key) {
	if (start === -1) return null;
	const pattern = new RegExp(`^${key}\\s*:`);
	for (let i = start + 1; i < end; i++) {
		if (pattern.test(lines[i])) return lines.slice(i, blockEnd(lines, i, end));
	}
	return null;
}

/** The marker line the tab leaves in the frontmatter, or -1. */
function markerLineOf(lines, start, end) {
	if (start === -1) return -1;
	for (let i = start + 1; i < end; i++) if (lines[i].startsWith(SWITCH_MARKER)) return i;
	return -1;
}

/** The lines the marker recorded for the two switch keys, or null when
 *  there is no marker or it cannot be read. */
function markerPriorOf(lines, start, end) {
	const at = markerLineOf(lines, start, end);
	if (at === -1) return null;
	try {
		const prior = JSON.parse(lines[at].slice(SWITCH_MARKER.length));
		return prior !== null && typeof prior === "object" ? prior : null;
	} catch {
		return null;
	}
}

/** Whether the lines are exactly the switch the tab writes for `key`. */
function tabSwitchLine(key, lines) {
	return lines.length === 1 && new RegExp(`^${key}\\s*:\\s*${key === MODEL_INVOCATION_KEY ? "true" : "false"}\\s*$`).test(lines[0]);
}

/** True when the file carries a native invocation switch the tab did not
 *  write (or one it cannot account for), so switching it on here would
 *  erase the author's own setting. */
export function handwrittenSwitch(raw) {
	const { lines, start, end } = splitFrontmatter(raw);
	if (markerPriorOf(lines, start, end) !== null) return false;
	if (markerLineOf(lines, start, end) !== -1) return true;
	return SWITCH_KEYS.some((key) => keyLinesOf(lines, start, end, key) !== null);
}

/** Rewrite a SKILL.md so both native invocation switches are off, or back to
 *  what the file had before the tab switched it off. The prior lines travel
 *  in a marker comment inside the frontmatter; a switch the author wrote by
 *  hand is never removed (switching such a file on is left to the file). */
export function renderSwitched(raw, disabled) {
	let state = splitFrontmatter(raw);
	if (!disabled) {
		const prior = markerPriorOf(state.lines, state.start, state.end);
		// No marker, or one that cannot be read: nothing here accounts for the file, so nothing is touched.
		if (prior === null) return finish(state.lines);
		for (const key of SWITCH_KEYS) {
			// A line the user changed since the switch is theirs: it stays, and nothing is restored for that key.
			const current = keyLinesOf(state.lines, state.start, state.end, key);
			if (current === null || !tabSwitchLine(key, current)) continue;
			state = setFrontmatterKey(state.lines, state.start, state.end, key, null);
			const previous = Array.isArray(prior?.[key]) ? prior[key].map(String) : [];
			if (previous.length === 0) continue;
			state = { lines: [...state.lines.slice(0, state.end), ...previous, ...state.lines.slice(state.end)], start: state.start, end: state.end + previous.length };
		}
		const at = markerLineOf(state.lines, state.start, state.end);
		if (at !== -1) state = { lines: [...state.lines.slice(0, at), ...state.lines.slice(at + 1)], start: state.start, end: state.end - 1 };
		return finish(state.lines);
	}
	// A marker that is already there keeps its (older) record unless it cannot be read.
	const prior = markerPriorOf(state.lines, state.start, state.end) ?? Object.fromEntries(SWITCH_KEYS.map((key) => [key, keyLinesOf(state.lines, state.start, state.end, key) ?? []]));
	state = setFrontmatterKey(state.lines, state.start, state.end, MODEL_INVOCATION_KEY, "true");
	state = setFrontmatterKey(state.lines, state.start, state.end, USER_INVOCABLE_KEY, "false");
	const text = SWITCH_MARKER + JSON.stringify(prior);
	const at = markerLineOf(state.lines, state.start, state.end);
	state = at !== -1
		? { lines: [...state.lines.slice(0, at), text, ...state.lines.slice(at + 1)], start: state.start, end: state.end }
		: { lines: [...state.lines.slice(0, state.start + 1), text, ...state.lines.slice(state.start + 1)], start: state.start, end: state.end + 1 };
	return finish(state.lines);
}

/** A new SKILL.md. */
export function renderSkillFile(name, description, body) {
	return finish(["---", `name: ${name}`, `description: ${yamlString(description)}`, "---", "", ...String(body ?? "").replace(/\r\n/g, "\n").replace(/\n+$/, "").split("\n")]);
}

/** Rewrite a SKILL.md with a new description and/or body; every other
 *  frontmatter key is kept as written. */
export function renderEdited(raw, { description, body }) {
	let state = splitFrontmatter(raw);
	if (description !== undefined) state = setFrontmatterKey(state.lines, state.start, state.end, "description", yamlString(description));
	if (body === undefined) return finish(state.lines);
	if (state.start === -1) return finish(String(body).split("\n"));
	const text = String(body).replace(/\r\n/g, "\n").replace(/\n+$/, "");
	return finish([...state.lines.slice(0, state.end + 1), "", ...(text === "" ? [] : text.split("\n"))]);
}

/* ------------------------------------------------------------------ */
/* Classification                                                      */
/* ------------------------------------------------------------------ */

/** A skill file inside a package, an app archive or DSH's `.system` directory is never touched. */
function insideProtectedPath(file) {
	return file.split(/[\\/]/).some((segment) => READONLY_SEGMENTS.has(segment)) || file.includes(".asar");
}

async function isWritable(file) {
	try {
		await access(file, fsConstants.W_OK);
		return true;
	} catch {
		return false;
	}
}

/** The directory or flat file a filesystem skill is stored under
 *  (`<root>/<name>/SKILL.md` or `<root>/<name>.md`). */
function entryPathOf(file) {
	return basename(file) === SKILL_FILE ? dirname(file) : file;
}

/** Whether a filesystem entry is the one a skill of this name owns: the
 *  directory `<name>/` holding a SKILL.md, or the flat file `<name>.md`. */
function entryNamedAfter(entry, name) {
	const base = basename(entry);
	return base === name || base === `${name}.md`;
}

/** Classify one registry summary: its origin, and whether it can be switched
 *  and deleted here (`locked` names the reason when it cannot). */
export function classifySkill(summary) {
	const provider = String(summary?.provider ?? "");
	const source = String(summary?.source ?? "");
	const file = typeof summary?.path === "string" && summary.path !== "" ? summary.path : "";
	if (provider === PROVIDER_NAME) {
		const builtin = source === "bundled";
		return { origin: builtin ? "builtin" : "registry", builtin, file, toggleable: true, deletable: !builtin, locked: "" };
	}
	if (FS_SOURCES.has(source) && file !== "" && !insideProtectedPath(file)) {
		return { origin: source, builtin: false, file, toggleable: true, deletable: true, locked: "" };
	}
	return { origin: "plugin", builtin: false, file, toggleable: false, deletable: false, locked: file !== "" ? "readonly" : "plugin" };
}

function invocableOf(invocation) {
	return invocation?.modelInvocable !== false && invocation?.userInvocable !== false;
}

async function itemOf(summary, disabled, listed, options, skills) {
	const name = String(summary.name);
	const local = summary.provider === PROVIDER_NAME ? listed.find((candidate) => candidate.name === name) : undefined;
	const file = typeof summary.path === "string" && summary.path !== "" ? summary.path : typeof local?.locator === "string" ? local.locator : "";
	const classified = classifySkill({ ...summary, path: file });
	let content = "";
	let description = String(summary.description ?? "");
	let handwritten = false;
	if (file !== "") {
		try {
			const raw = await readFile(file, "utf8");
			description = readFrontmatter(raw).keys.description || description;
			content = bodyOf(raw);
			// Only a filesystem skill honours its frontmatter; a registry skill is switched through the settings.
			handwritten = classified.origin !== "registry" && handwrittenSwitch(raw);
		} catch {
			// A file the host cannot read stays view-only.
		}
	} else {
		try {
			content = String((await skills.get(name, options))?.content ?? "");
		} catch {
			// No body to show.
		}
	}
	const managed = classified.origin === "builtin" || classified.origin === "registry";
	const writable = file !== "" && !insideProtectedPath(file) && (await isWritable(file));
	const invocable = invocableOf(summary.invocation);
	// A filesystem skill the host cannot write, and a skill without a file, cannot be switched from here.
	const locked = classified.locked || (!managed && !writable ? (classified.origin === "plugin" ? "plugin" : "readonly") : "");
	return {
		name,
		description: description.slice(0, CONTENT_CAP),
		content: content.slice(0, CONTENT_CAP),
		whenToUse: typeof summary.whenToUse === "string" ? summary.whenToUse : "",
		origin: classified.origin,
		builtin: classified.builtin,
		provider: String(summary.provider ?? ""),
		source: String(summary.source ?? ""),
		path: file,
		invocation: { modelInvocable: summary.invocation?.modelInvocable !== false, userInvocable: summary.invocation?.userInvocable !== false },
		enabled: managed ? !disabled.has(name) : invocable,
		invocable,
		handwritten,
		toggleable: classified.toggleable && locked === "",
		deletable: classified.deletable && locked === "" && writable && entryNamedAfter(entryPathOf(file), name),
		locked,
	};
}

/* ------------------------------------------------------------------ */
/* Sheet operations                                                    */
/* ------------------------------------------------------------------ */

function skillsOf(ctx) {
	const service = typeof ctx.get === "function" ? ctx.get("skills", false) : undefined;
	const skills = service ?? ctx.skills;
	return skills && typeof skills.list === "function" ? skills : null;
}

function requireName(body) {
	const name = body?.name;
	if (typeof name !== "string" || name === "" || name.length > 64) {
		throw new SkillsSheetError(400, "invalid request: name must be a non-empty string of at most 64 characters");
	}
	return name;
}

function cleanText(value) {
	return String(value ?? "").replace(/\r\n/g, "\n");
}

/** An fs error as a sheet error: a vanished file is 404, an unwritable one 409. */
function fileError(error, file) {
	if (error instanceof SkillsSheetError) return error;
	if (error?.code === "ENOENT") return new SkillsSheetError(404, `skill file "${file}" is gone; rescan and retry`, { reason: "vanished" });
	if (["EACCES", "EPERM", "EISDIR", "ENOTDIR", "EROFS"].includes(error?.code)) return new SkillsSheetError(409, `skill file "${file}" cannot be written here`, { reason: "readonly" });
	return error;
}

/** Rewrite a skill file atomically (a sibling temporary file renamed over
 *  it, keeping its mode), and never through a symbolic link that leads into
 *  a protected place. */
async function rewriteFile(file, transform) {
	const real = await realpath(file).catch((error) => {
		throw fileError(error, file);
	});
	if (insideProtectedPath(real)) throw new SkillsSheetError(409, `skill file "${file}" leads into a protected place`, { reason: "readonly" });
	const [raw, mode] = await Promise.all([readFile(real, "utf8"), stat(real)]).catch((error) => {
		throw fileError(error, file);
	});
	const temporary = join(dirname(real), `.${basename(real)}.switchman-tmp-${process.pid}`);
	try {
		await writeFile(temporary, transform(raw), { encoding: "utf8", mode: mode.mode & 0o777 });
		// writeFile's mode is subject to the umask; the original permissions are kept exactly.
		await chmod(temporary, mode.mode & 0o777);
		await rename(temporary, real);
	} catch (error) {
		await rm(temporary, { force: true }).catch(() => {});
		throw fileError(error, file);
	}
}

/** Re-read the sheet until `done` holds (the filesystem watcher invalidates
 *  asynchronously) or the budget is spent; the last read is answered. */
async function settleSheet(ctx, config, cwd, done, attempts = 10, delayMs = 150) {
	let sheet = await readSkillSheet(ctx, config, cwd);
	for (let i = 0; i < attempts && !done(sheet); i++) {
		await new Promise((resolve) => setTimeout(resolve, delayMs));
		sheet = await readSkillSheet(ctx, config, cwd);
	}
	return sheet;
}

/** The whole sheet: every skill the registry resolves for `cwd` (the host
 *  cwd when omitted), classified. */
export async function readSkillSheet(ctx, config, cwd) {
	const skills = skillsOf(ctx);
	const disabled = disabledNamesOf(config);
	const roots = skillRoots();
	if (!skills) return { available: false, reason: "no skills service", items: [], disabled: [...disabled].sort(), roots };
	const options = typeof cwd === "string" && cwd !== "" ? { cwd } : {};
	const summaries = await skills.list(options);
	const listed = Array.isArray(skillsRuntime.listed) ? skillsRuntime.listed : [];
	const items = [];
	const seen = new Set();
	for (const summary of Array.isArray(summaries) ? summaries : []) {
		if (typeof summary?.name !== "string" || summary.name === "" || seen.has(summary.name)) continue;
		seen.add(summary.name);
		items.push(await itemOf(summary, disabled, listed, options, skills));
	}
	// The registry's global layer does not reach the filesystem provider; the
	// same roots are read here. A name the registry already listed wins.
	for (const summary of await scanSkillFiles(cwd, roots)) {
		if (seen.has(summary.name)) continue;
		seen.add(summary.name);
		items.push(await itemOf(summary, disabled, listed, options, skills));
	}
	// A bundled skill a nearer layer shadows stays listed so it can still be switched.
	for (const candidate of withSkillPolicy(skillsRuntime.bundled, config)) {
		if (seen.has(candidate.name)) continue;
		items.push({ ...(await itemOf({ ...candidate, path: "" }, disabled, skillsRuntime.bundled, options, skills)), shadowed: true });
	}
	items.sort((a, b) => a.name.localeCompare(b.name));
	return { available: true, items, disabled: [...disabled].sort(), roots };
}

/** Switch one skill on or off; answers the fresh sheet plus `result.enforced`. */
export async function toggleSkill(ctx, config, body, cwd) {
	const name = requireName(body);
	if (typeof body?.enabled !== "boolean") throw new SkillsSheetError(400, "invalid request: enabled must be a boolean");
	const before = await readSkillSheet(ctx, config, cwd);
	const item = before.items.find((entry) => entry.name === name);
	if (!item) throw new SkillsSheetError(404, `skill "${name}" was not found`);
	if (!item.toggleable) throw new SkillsSheetError(409, `skill "${name}" cannot be switched here`, { reason: item.locked });
	const enabled = body.enabled;
	if (item.origin === "builtin" || item.origin === "registry") {
		const next = new Set(before.disabled);
		if (enabled) next.delete(name);
		else next.add(name);
		await ctx.settings.update(SWITCHMAN_SETTINGS_NS, { skillsDisabled: [...next].sort() });
		skillsRuntime.control?.invalidate?.();
	} else if (enabled && item.handwritten) {
		// The file switches itself off by hand; the tab leaves that alone and reports the miss.
	} else {
		await rewriteFile(item.path, (raw) => renderSwitched(raw, !enabled));
	}
	// A file nothing was written to needs no wait for the watcher.
	const skipped = enabled && item.handwritten;
	const sheet = skipped ? before : await settleSheet(ctx, config, cwd, (current) => current.items.find((entry) => entry.name === name)?.enabled === enabled);
	const enforced = sheet.items.find((entry) => entry.name === name)?.enabled === enabled;
	return { ...sheet, result: { name, enabled, enforced, reason: enforced ? undefined : skipped ? "handwritten" : "pending" } };
}

/** Create a skill in the user's DSH skill directory (discovered natively). */
export async function createSkill(ctx, config, body, cwd) {
	const name = requireName(body);
	const description = typeof body?.description === "string" ? body.description.trim() : "";
	const content = typeof body?.content === "string" ? cleanText(body.content) : "";
	if (!SKILL_NAME.test(name)) throw new SkillsSheetError(400, `invalid name "${name}": use lowercase letters, digits and single hyphens`);
	if (description === "") throw new SkillsSheetError(400, "a description is required");
	const before = await readSkillSheet(ctx, config, cwd);
	if (before.items.some((entry) => entry.name === name)) throw new SkillsSheetError(409, `skill "${name}" already exists`);
	const roots = skillRoots();
	const directory = join(roots.userDsh, name);
	await mkdir(roots.userDsh, { recursive: true });
	try {
		await mkdir(directory);
	} catch (error) {
		if (error?.code === "EEXIST") throw new SkillsSheetError(409, `a directory named "${name}" already exists under ${roots.userDsh}`, { reason: "exists" });
		throw error;
	}
	try {
		await writeFile(join(directory, SKILL_FILE), renderSkillFile(name, description, content), { flag: "wx" });
	} catch (error) {
		// Never leave an empty directory behind: the next create would answer 409.
		await rm(directory, { recursive: true, force: true }).catch(() => {});
		throw fileError(error, join(directory, SKILL_FILE));
	}
	const sheet = await settleSheet(ctx, config, cwd, (current) => current.items.some((entry) => entry.name === name));
	return { ...sheet, result: { name, created: join(directory, SKILL_FILE) } };
}

/** Edit the description and/or body of a writable skill file. */
export async function updateSkill(ctx, config, body, cwd) {
	const name = requireName(body);
	const description = body?.description === undefined ? undefined : cleanText(body.description).trim();
	const content = body?.content === undefined ? undefined : cleanText(body.content);
	if (description === "") throw new SkillsSheetError(400, "a description is required");
	if (description === undefined && content === undefined) throw new SkillsSheetError(400, "invalid request: nothing to edit");
	const before = await readSkillSheet(ctx, config, cwd);
	const item = before.items.find((entry) => entry.name === name);
	if (!item) throw new SkillsSheetError(404, `skill "${name}" was not found`);
	if (item.builtin) throw new SkillsSheetError(409, `built-in skill "${name}" is edited where it ships, not here`, { reason: "builtin" });
	if (!item.deletable) throw new SkillsSheetError(409, `skill "${name}" cannot be edited here`, { reason: item.locked || "readonly" });
	await rewriteFile(item.path, (raw) => renderEdited(raw, { description, body: content }));
	const sheet = await settleSheet(
		ctx,
		config,
		cwd,
		(current) => current.items.find((entry) => entry.name === name)?.description === (description ?? item.description),
	);
	return { ...sheet, result: { name } };
}

/** Delete a skill this tab may delete: its entry must sit in a `skills`
 *  directory, be named after the skill, and not be a symbolic link. */
export async function deleteSkill(ctx, config, body, cwd) {
	const name = requireName(body);
	const before = await readSkillSheet(ctx, config, cwd);
	const item = before.items.find((entry) => entry.name === name);
	if (!item) throw new SkillsSheetError(404, `skill "${name}" was not found`);
	if (item.builtin) throw new SkillsSheetError(409, `built-in skill "${name}" can be switched off but not deleted`, { reason: "builtin" });
	if (!item.deletable) throw new SkillsSheetError(409, `skill "${name}" cannot be deleted here`, { reason: item.locked || "readonly" });
	const entry = entryPathOf(item.path);
	const refused = async (reason) => new SkillsSheetError(409, `skill "${name}" cannot be deleted here`, { reason });
	if (basename(dirname(entry)) !== "skills" || !entryNamedAfter(entry, name)) throw await refused("location");
	if ((await lstat(entry)).isSymbolicLink()) throw await refused("symlink");
	const [realEntry, realParent] = await Promise.all([realpath(entry), realpath(dirname(entry))]);
	if (!(realEntry + sep).startsWith(realParent + sep)) throw await refused("symlink");
	if ((await lstat(entry)).isDirectory()) await rm(entry, { recursive: true });
	else await unlink(entry);
	const sheet = await settleSheet(ctx, config, cwd, (current) => !current.items.some((entry) => entry.name === name && entry.path === item.path));
	return { ...sheet, result: { name, deleted: entry } };
}
