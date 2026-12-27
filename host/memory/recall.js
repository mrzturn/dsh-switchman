/** dsh-switchman memory recall (design §4.2, D2): the static
 *  `[SWITCHMAN:MEMORY]` protocol rides in the head as byte-stable doctrine;
 *  the live per-project index rides in the tail as a `systemPrompt.context`
 *  payload, so every memory change appends a NEW runtime-context snapshot and
 *  never touches the cached prefix (`host/tail-context.js`). Bodies are never
 *  injected — the agent pulls them with `sw_memory_get`.
 *
 *  Off = zero bytes: with `memoryEnabled` false both closures return "" on
 *  every assembly and nothing is read from disk (the pool-feedback precedent,
 *  `host/pool-feedback.js`). The closures stay registered so the runtime
 *  toggle needs no remount. `memoryInjectMax` 0 means protocol and tools
 *  * only (no index lines). Only `filed` entries are indexed: an inbox entry
 * is stored but reaches the model only once the user files it.
 *
 * Memory language (2026-12-27): when the project's tier — or the global
 * tier it follows — has a language set, the tail payload opens with one
 * self-explanatory `Memory language:` line, before the index and even when
 * nothing is filed. Unset, the line is absent and the model follows the
 * conversation; the head protocol never changes with it. */

import { registerTailContext } from "../tail-context.js";
import { GLOBAL_PROJECT, MEMORY_LANGUAGES, MemoryStore, indexLine, isFiled, rankEntries, resolveProjectSync } from "./store.js";

/** Head slot: after the PTC guard (10510). */
const MEMORY_ORDER = 10520;
/** Tail slot: after pool-differentiation (340), before dispatch-route (350). */
const MEMORY_LIVE_ORDER = 345;

/** Byte-stable protocol text (head doctrine). A constant — nothing is ever
 *  interpolated into it (cache-safe invariant, `host/tail-context.js:7-11`). */
const MEMORY_PROTOCOL = `[SWITCHMAN:MEMORY]
Long-term memory holds short Markdown entries (name, type, description, body) per project plus a \`global\` tier shared by every project. The Current runtime context snapshot at the tail of this conversation carries the memory index for the current project plus \`global\`: one line per entry, \`- <name> — <description> (<type>, <origin>, <YYYY-MM-DD>)\`, a \`[global]\` tag on cross-project entries, and a closing \`(+N more — sw_memory_list)\` line when the index was cut. Descriptions only — never bodies. Only filed entries are listed: the index is the effective set. An entry in the inbox is stored but injected nowhere.
- Recall: before answering about the user's role, preferences, past corrections, project decisions, deadlines, or where external references live, call \`sw_memory_get(name)\` for a matching index line. The same name may exist in both tiers: pass \`project\` to pick one; a lookup without it goes current project, then global. No index lines means nothing is filed here yet or the cap is 0 — \`sw_memory_list\` shows the filed rows, then the inbox.
- Write-back: \`sw_memory_save(name, type, description, body, project?)\` — same name in the same tier updates the entry. Check \`sw_memory_list\` before saving and prefer correcting an existing entry to adding a near-duplicate. An unqualified save always writes the current project. A new entry lands in the inbox; it joins the index once the user files it in Settings > Memory or a later session saves the same entry again — never save an entry again just to make it appear. An update keeps the entry's status, but a save that changes the content of a filed entry moves it back to the inbox until the user files it again. A status the user set is never overridden by a later save.
- Worth saving: only what a future session needs and the repository cannot supply — user role and preferences, corrections, project decisions and deadlines, where external references live.
- Never save: what the code, the Git history, AGENTS.md, or a skill already states; credentials or secrets (refused); anything at all in every session.
- Forget with \`sw_memory_forget(name, project?, reason?)\` — a soft delete the user can undo in Settings > Memory.
- The index order is fixed (pinned, project before global, type, most recently updated); reading never reorders it. \`pinned\` orders the filed set and never decides whether an entry is in it.`;

/** The tail payload: the ranked index of `projectKey` plus `global`, cut at
 *  `max` lines with one closing count line. Only `filed` entries are listed — the index is the effective set. "" when capped out or nothing is filed. */
function renderMemoryIndex(store, projectKey, max) {
	const cap = Number.isFinite(max) ? Math.max(0, Math.min(50, Math.trunc(max))) : 0;
	if (cap === 0) return "";
	const entries = [];
	if (projectKey) entries.push(...store.list(projectKey));
	entries.push(...store.list(GLOBAL_PROJECT));
	const filed = entries.filter(isFiled);
	if (filed.length === 0) return "";
	const ranked = rankEntries(filed, projectKey);
	const shown = ranked.slice(0, cap).map((entry) => indexLine(entry));
	const lines = [`Memory index (${projectKey ? `${projectKey} + global` : "global"}, ${shown.length}/${ranked.length}):`, ...shown];
	if (ranked.length > cap) lines.push(`(+${ranked.length - cap} more — sw_memory_list)`);
	return lines.join("\n");
}

/** The tail line naming the language memories are written in: "" when no
 * setting resolves (the model follows the conversation), else a directive
 * that carries its own reason — the head stays byte-stable. `scope` says
 * whether the project's own setting or the global one is in force. */
function renderMemoryLanguage(language, scope) {
	const name = MEMORY_LANGUAGES[language];
	if (!name) return "";
	const whose = scope === "project" ? "for this project" : "for every project (the global memory setting)";
	return `Memory language: ${name} — the user set ${name} ${whose}, so write every memory entry's description and body in ${name}; the entry name stays an ASCII slug.`;
}

/** Mount the memory layer: head protocol + tail index. Never throws. The
 *  `store` and `resolveProject` options exist for tests. */
function applyMemory(ctx, config, { store = new MemoryStore(), resolveProject = resolveProjectSync } = {}) {
	/** Keys already recorded in meta.json by this process (one touch each). */
	const touched = new Set();
	const enabled = () => config?.memoryEnabled?.get() === true;
	const injectMax = () => config?.memoryInjectMax?.get();
	/** Current project key for one assembly; null when the session has no
	 *  usable cwd (then only `global` is listed). */
	const projectKeyOf = (context) => {
		const cwd = context?.agent?.session?.header?.cwd;
		if (typeof cwd !== "string" || cwd === "") return null;
		try {
			const project = resolveProject(cwd);
			const key = project?.key;
			if (typeof key !== "string" || key === "") return null;
			if (!touched.has(key)) {
				touched.add(key);
				// `path` labels the project in the settings UI and must not drift with
				// the session cwd (a sub-directory, a linked worktree); `cwd` is where
				// this session actually ran.
				store.touchProject(key, { path: project.path || cwd, cwd });
			}
			return key;
		} catch {
			return null;
		}
	};

	registerTailContext(ctx, {
		sectionName: "switchman:memory",
		sectionOrder: MEMORY_ORDER,
		contextName: "switchman:memory-index",
		contextOrder: MEMORY_LIVE_ORDER,
		doctrine: () => (enabled() ? MEMORY_PROTOCOL : ""),
		payload: (context) => {
			if (!enabled()) return "";
			const projectKey = projectKeyOf(context);
			const meta = store.readMeta();
			const own = store.memoryLanguageSettingOf(meta, projectKey);
			const language = renderMemoryLanguage(store.resolveMemoryLanguage(meta, projectKey), own ? "project" : "global");
			const index = renderMemoryIndex(store, projectKey, injectMax());
			return language === "" ? index : [language, index].filter(Boolean).join("\n\n");
		},
	});
}

export { MEMORY_ORDER, MEMORY_LIVE_ORDER, MEMORY_PROTOCOL, applyMemory, renderMemoryIndex, renderMemoryLanguage };
