/** Model awareness of related project folders: one volatile tail-context
 *  entry (`switchman:project-folders-live`, order 344) rendered per agent
 *  assembly. No head text — the whole payload rides in the tail, so a
 *  session without folders pays nothing and the cached prefix is never
 *  touched when folders change (host/tail-context.js contract). */
import { registerTailContext } from "../tail-context.js";

export const PROJECT_FOLDERS_SECTION = "switchman:project-folders";
export const PROJECT_FOLDERS_ORDER = 10530;
export const PROJECT_FOLDERS_CONTEXT = "switchman:project-folders-live";
export const PROJECT_FOLDERS_LIVE_ORDER = 344;

/** Folder lines above this count are cut with one closing count line. */
export const MAX_FOLDER_LINES = 24;

const LEVEL_RULES = Object.freeze({
	"read-only": "read-only: read freely (read, grep, glob); file tools and commands started inside it are denied, and writing into it through the shell (a redirect, tee, cd into it) is equally off-limits, though not intercepted.",
	editable: "editable: read, edit and run commands freely.",
});

/** Control characters, line separators and bidi controls never reach the
 *  prompt; they read as `?`. */
const UNSAFE_TEXT = /[\u0000-\u001f\u007f\u0085\u2028\u2029\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu;

/** Prompt-safe text: a path or title stripped of unsafe characters and cut
 *  with an ellipsis past `max` characters. */
export function safeText(value, max = 1024) {
	if (typeof value !== "string") return "";
	const clean = value.replace(UNSAFE_TEXT, "?");
	return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

/** The tail payload for one project; "" without folders. */
export function renderProjectFolders(project) {
	if (!project || !Array.isArray(project.folders) || project.folders.length === 0) return "";
	const title = safeText(project.workspace?.title, 80) !== "" ? safeText(project.workspace.title, 80) : safeText(project.workspace?.id, 80);
	const main = safeText(project.mainPath) !== "" ? `, main directory: ${safeText(project.mainPath)}` : "";
	const lines = [
		"[SWITCHMAN:PROJECT-FOLDERS]",
		`Related project folders for this session (workspace "${title}"${main}). Treat them as one project: read across every side before changing a shared contract, and keep a change consistent on each side that depends on it. Honour every access level as written: the DSH sandbox grants writes only to the folders marked editable, and the tool layer denies file tools and working directories in read-only folders. Shell text is not inspected, so you must not route around it: no redirect or tee into a read-only folder, no cd into it, no computer-use code into it.`,
	];
	const shown = project.folders.slice(0, MAX_FOLDER_LINES);
	for (const folder of shown) {
		const rule = LEVEL_RULES[folder.level] ?? LEVEL_RULES["read-only"];
		const note = folder.native ? " (added through DSH's own project dialog; managed there)" : "";
		lines.push(`- ${safeText(folder.path)} — ${rule}${note}`);
	}
	const rest = project.folders.length - shown.length;
	if (rest > 0) lines.push(`(+${rest} more — Settings > Projects)`);
	return lines.join("\n");
}

/** Mount the tail entry. `projectOf(session)` comes from access.js. */
export function applyProjectFolderAwareness(ctx, config, { projectOf } = {}) {
	const enabled = () => config?.projectFoldersEnabled?.get() === true;
	registerTailContext(ctx, {
		sectionName: PROJECT_FOLDERS_SECTION,
		sectionOrder: PROJECT_FOLDERS_ORDER,
		contextName: PROJECT_FOLDERS_CONTEXT,
		contextOrder: PROJECT_FOLDERS_LIVE_ORDER,
		doctrine: () => "",
		payload: (context) => {
			if (!enabled() || typeof projectOf !== "function") return "";
			return renderProjectFolders(projectOf(context?.agent?.session));
		},
	});
}
