/** dsh-switchman memory write-back tools (design §4.3, D3).
 *
 *  Four tools, every name `sw_`-prefixed: DSH resolves a tool name to ONE
 *  definition and raises a composition error while several candidates remain
 *  (packages/core/tools/src/registry.ts), so a sibling plugin shipping a bare
 *  `memory_save` would break tool resolution for every session. The prefix
 *  removes the hazard; a unit test pins it.
 *
 *  Lifecycle (the child_message precedent, `host/teams.js`): registered while
 *  `memoryEnabled` reads true, disposed the moment it reads false, re-synced on
 *  `settings/document-updated` for this plugin's namespace because volatile
 *  commits never remount the plugin. Guards answer with an English message and
 *  never throw. Registration uses the register-level shape (bare
 *  `ctx.tools.register` runs no defineTool DSL compilation, so `parameters` is
 *  a full object-root JSON Schema). PTC programs reach these entries through
 *  the same registry the step declared — no ledger entry of their own. */

import { sessionIdOf } from "../context-watch.js";
import { SWITCHMAN_SETTINGS_NS } from "../teams.js";
import { GLOBAL_PROJECT, MEMORY_TYPES, MemoryError, MemoryStore, indexLine, isFiled, rankEntries, resolveProjectKey } from "./store.js";

/** Successful saves per session before sw_memory_save answers "quota
 *  reached". Uncalibrated named constant (design §4.3). */
const MEMORY_AGENT_SAVES_PER_SESSION = 5;
/** Row cap of sw_memory_list (the tail index is the bounded view). */
const LIST_MAX_ROWS = 200;

/** Every tool name this module registers — all `sw_`-prefixed (W1). */
const TOOL_NAMES = Object.freeze(["sw_memory_save", "sw_memory_get", "sw_memory_list", "sw_memory_forget"]);

const PROJECT_ARG = {
	type: "string",
	description: `Project key of the tier to use. Omit it to act on the session's current project (a lookup then falls back to ${GLOBAL_PROJECT}); pass "${GLOBAL_PROJECT}" for the shared tier.`,
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const str = (value) => (typeof value === "string" ? value.trim() : "");

const tierLabel = (key) => (key === GLOBAL_PROJECT ? "global" : `project ${key}`);

const describeError = (error) => (error instanceof MemoryError ? error.message : error?.message ?? String(error));

/** Session cwd → project key; null when the session has no usable cwd. */
async function currentProjectKey(exec, resolve) {
	const cwd = exec?.agent?.session?.header?.cwd;
	if (typeof cwd !== "string" || cwd === "") return null;
	try {
		const key = await resolve(cwd);
		return typeof key === "string" && key !== "" ? key : null;
	} catch {
		return null;
	}
}

/** Tiers to visit, in precedence order: an explicit `project` wins; without
 *  one a lookup goes current project, then `global`. Empty when neither is
 *  known. */
function tiersOf(args, current) {
	const explicit = str(args?.project);
	if (explicit !== "") return [explicit];
	return current ? [current, GLOBAL_PROJECT] : [GLOBAL_PROJECT];
}

/** Said after the header of an entry that is not in the index, so the model
 * neither waits for it in the index nor saves it again in this session. */
const INBOX_NOTE =
	"This entry waits in the inbox: it is stored but not injected. It joins the memory index once the user files it in Settings > Memory or a later session saves it again — do not save it again in this session.";

/** Full entry for the model: frontmatter facts, then the body verbatim. */
function renderEntry(entry) {
	const meta = [
		`type ${entry.type}`,
		`origin ${entry.origin}`,
		`status ${entry.status}`,
		`created ${entry.created}`,
		`updated ${entry.updated}`,
		entry.pinned ? "pinned" : null,
	].filter(Boolean);
	const note = isFiled(entry) ? "" : `\n\n${INBOX_NOTE}`;
	return `# ${entry.name} (${tierLabel(entry.project)}; ${meta.join(", ")})${note}\n\n${entry.body}`;
}

// ---------------------------------------------------------------------------
// Tool definitions
// ---------------------------------------------------------------------------

function toolDefinitions({ config, store, resolve, saves }) {
	const enabled = () => config?.memoryEnabled?.get() === true;
	const writable = () => enabled() && config?.memoryAgentWrite?.get() !== false;
	const disabledMessage = (tool) => `${tool}: memory is disabled in the Switchman settings.`;
	const readOnlyMessage = (tool) => `${tool}: memory is read-only (memoryAgentWrite is off) — the user can enable agent writes in Settings > Memory.`;

	const save = {
		name: "sw_memory_save",
		description:
			"Store or update one long-term memory entry (Markdown with YAML frontmatter) in the session's current project, or in a project you name. Same name in the same tier updates the entry in place. Save only what a future session needs and the repository cannot supply; check sw_memory_list first and prefer correcting an existing entry. A new entry waits in the inbox until the user files it in Settings > Memory or a later session saves the same entry again; only filed entries are in the memory index. Returns the stored index line.",
		parameters: {
			type: "object",
			properties: {
				name: { type: "string", description: "Short stable slug-like name, at most 64 characters (letters, digits, dash, underscore). Same name = update." },
				type: { type: "string", enum: [...MEMORY_TYPES], description: "Entry type.", },
				description: { type: "string", description: "One line, at most 200 characters — this is the only text every future session sees in the index, so make it specific." },
				body: { type: "string", description: "Markdown body, at most 4 KB." },
				project: PROJECT_ARG,
			},
			required: ["name", "type", "description", "body"],
		},
		output: { schema: { type: "string" }, render: (_args, value) => [{ type: "text", text: value }] },
		async execute(args, exec) {
			if (!enabled()) return disabledMessage("sw_memory_save");
			if (!writable()) return readOnlyMessage("sw_memory_save");
			const current = await currentProjectKey(exec, resolve);
			const explicit = str(args?.project);
			if (explicit === "" && current === null) {
				return `sw_memory_save: the session has no working directory, so there is no current project — pass \`project\` ("${GLOBAL_PROJECT}" for the shared tier).`;
			}
			const key = explicit !== "" ? explicit : current;
			const sessionId = sessionIdOf(exec?.agent);
			const used = typeof sessionId === "string" ? (saves.get(sessionId) ?? 0) : 0;
			if (used >= MEMORY_AGENT_SAVES_PER_SESSION) {
				return `sw_memory_save: session quota reached (${MEMORY_AGENT_SAVES_PER_SESSION} saves per session) — stop saving for this session; the user can add more from Settings > Memory.`;
			}
			try {
				// The landing depends on what the store decided: an inbox entry
				// that this save filed was corroborated by this session.
				const before = store.get(key, str(args?.name));
				const entry = store.save(key, {
					name: str(args?.name),
					type: str(args?.type),
					description: typeof args?.description === "string" ? args.description : "",
					body: typeof args?.body === "string" ? args.body : "",
					origin: "agent",
				}, { session: typeof sessionId === "string" ? sessionId : undefined });
				if (typeof sessionId === "string") saves.set(sessionId, used + 1);
				const tier = tierLabel(entry.project);
				const corroborated = before !== null && !isFiled(before) && isFiled(entry);
			const returned = before !== null && isFiled(before) && !isFiled(entry);
				const landing = isFiled(entry)
					? corroborated
						? `corroborated and filed in ${tier} — a later session saved this entry again, so it is in the memory index from now on`
						: `stored in ${tier} (filed)`
					: returned
					? `updated but back in the inbox of ${tier} — the content changed, so it leaves the memory index until the user files it in Settings > Memory or a later session saves this entry again; do not save it again in this session`
					: `${before ? "updated" : "stored"} in the inbox of ${tier} — it joins the memory index once the user files it in Settings > Memory or a later session saves this entry again; do not save it again in this session`;
				return `sw_memory_save: ${landing} — ${indexLine(entry)}`;
			} catch (error) {
				return `sw_memory_save refused: ${describeError(error)}`;
			}
		},
		presentCall: (args) => ({ card: "generic", title: "Switchman memory save", kind: "other", rawInput: args }),
	};

	const get = {
		name: "sw_memory_get",
		description: "Read one long-term memory entry (frontmatter facts and full body). Without `project`, looks in the session's current project first, then in global. Records the read without changing the index.",
		parameters: {
			type: "object",
			properties: { name: { type: "string", description: "Entry name as shown in the memory index." }, project: PROJECT_ARG },
			required: ["name"],
		},
		output: { schema: { type: "string" }, render: (_args, value) => [{ type: "text", text: value }] },
		async execute(args, exec) {
			if (!enabled()) return disabledMessage("sw_memory_get");
			const name = str(args?.name);
			if (name === "") return "sw_memory_get: name is required.";
			const tiers = tiersOf(args, await currentProjectKey(exec, resolve));
			for (const key of tiers) {
				try {
					const entry = store.get(key, name);
					if (!entry) continue;
					try {
						store.markUsed(key, name);
					} catch {
						/* the read is served even if lastUsedAt cannot be recorded */
					}
					return renderEntry(entry);
				} catch (error) {
					return `sw_memory_get failed: ${describeError(error)}`;
				}
			}
			return `sw_memory_get: no memory named "${name}" in ${tiers.map(tierLabel).join(" or ")} — sw_memory_list shows what exists.`;
		},
		presentCall: (args) => ({ card: "generic", title: "Switchman memory get", kind: "other", rawInput: args }),
	};

	const list = {
		name: "sw_memory_list",
		description:
			"List memory rows — the current project plus global, or one project when `project` is given — with optional type and keyword filters over name and description: the filed rows (the injected index), then the inbox rows (stored, not yet filed). Use it before saving.",
		parameters: {
			type: "object",
			properties: {
				project: PROJECT_ARG,
				type: { type: "string", enum: [...MEMORY_TYPES], description: "Keep one type only." },
				query: { type: "string", description: "Case-insensitive substring over name and description." },
			},
		},
		output: { schema: { type: "string" }, render: (_args, value) => [{ type: "text", text: value }] },
		async execute(args, exec) {
			if (!enabled()) return disabledMessage("sw_memory_list");
			const type = str(args?.type);
			if (type !== "" && !MEMORY_TYPES.includes(type)) {
				return `sw_memory_list: unknown type "${type}" — use one of: ${MEMORY_TYPES.join(", ")}.`;
			}
			const query = str(args?.query);
			const current = await currentProjectKey(exec, resolve);
			const tiers = tiersOf(args, current);
			const scope = tiers.map(tierLabel).join(" + ");
			try {
				const filter = { type: type || undefined, query: query || undefined };
				const entries = tiers.flatMap((key) => store.list(key, filter));
				// The first block is what the tail index shows; the second is what waits for the user.
				const filed = rankEntries(entries.filter(isFiled), current);
				const inbox = entries.filter((entry) => !isFiled(entry)).sort((a, b) => b.updated.localeCompare(a.updated) || a.name.localeCompare(b.name));
				const qualifier = `${type ? ` of type ${type}` : ""}${query ? ` matching "${query}"` : ""}`;
				if (filed.length === 0 && inbox.length === 0) return `sw_memory_list: no entries${qualifier} in ${scope}.`;
							const block = (label, rows) => {
				const shown = rows.slice(0, LIST_MAX_ROWS).map((entry) => indexLine(entry));
				const more = rows.length > LIST_MAX_ROWS ? [`(+${rows.length - LIST_MAX_ROWS} more — narrow with type or query)`] : [];
				return [`${label} (${scope}, ${shown.length}/${rows.length}${qualifier}):`, ...shown, ...more].join("\n");
			};
			const blocks = [];
			if (filed.length) blocks.push(block("Memory index", filed));
			if (inbox.length) {
				blocks.push(block("Memory inbox", inbox));
				blocks.push("Inbox rows are stored but not injected; they join the index once the user files them in Settings > Memory or a later session saves one of them again.");
			}
			return blocks.join("\n\n");
			} catch (error) {
				return `sw_memory_list failed: ${describeError(error)}`;
			}
		},
		presentCall: (args) => ({ card: "generic", title: "Switchman memory list", kind: "other", rawInput: args }),
	};

	const forget = {
		name: "sw_memory_forget",
		description: "Soft-delete one memory entry into the recycle bin (the user can restore it). Without `project`, looks in the session's current project first, then in global. Give a reason; it is kept with the trashed entry.",
		parameters: {
			type: "object",
			properties: {
				name: { type: "string", description: "Entry name as shown in the memory index." },
				project: PROJECT_ARG,
				reason: { type: "string", description: "Why the entry is no longer wanted." },
			},
			required: ["name"],
		},
		output: { schema: { type: "string" }, render: (_args, value) => [{ type: "text", text: value }] },
		async execute(args, exec) {
			if (!enabled()) return disabledMessage("sw_memory_forget");
			if (!writable()) return readOnlyMessage("sw_memory_forget");
			const name = str(args?.name);
			if (name === "") return "sw_memory_forget: name is required.";
			const reason = str(args?.reason);
			const tiers = tiersOf(args, await currentProjectKey(exec, resolve));
			for (const key of tiers) {
				try {
					store.forget(key, name, { reason: reason || undefined });
					return `sw_memory_forget: moved "${name}" from ${tierLabel(key)} to the recycle bin${reason ? ` — reason: ${reason}` : ""}; the user can restore it in Settings > Memory.`;
				} catch (error) {
					if (error instanceof MemoryError && error.code === "NOT_FOUND") continue;
					return `sw_memory_forget failed: ${describeError(error)}`;
				}
			}
			return `sw_memory_forget: no memory named "${name}" in ${tiers.map(tierLabel).join(" or ")} — nothing to forget.`;
		},
		presentCall: (args) => ({ card: "generic", title: "Switchman memory forget", kind: "other", rawInput: args }),
	};

	return [save, get, list, forget];
}

// ---------------------------------------------------------------------------
// Mount
// ---------------------------------------------------------------------------

/** Register every definition; returns the disposers of the ones that landed. */
function registerTools(ctx, definitions) {
	const disposers = [];
	for (const definition of definitions) {
		try {
			const dispose = ctx.tools.register(definition);
			disposers.push(typeof dispose === "function" ? dispose : () => {});
		} catch (error) {
			ctx.logger?.warn?.(`dsh-switchman: ${definition.name} registration failed: ${error?.message ?? error}`);
		}
	}
	return disposers;
}

/** Mount the four memory tools with live `memoryEnabled` gating (see the
 *  module docstring). Never throws. */
function applyMemoryTools(ctx, config, { store = new MemoryStore(), resolve = resolveProjectKey } = {}) {
	if (typeof ctx?.tools?.register !== "function") {
		ctx?.logger?.warn?.("dsh-switchman: the tools registry is unavailable — sw_memory_* tools not mounted");
		return;
	}
	/** Successful saves per session id (the per-session quota). */
	const saves = new Map();
	const definitions = toolDefinitions({ config, store, resolve, saves });

	// Mount-time collision diagnosis: a same-named definition already live
	// in this scope would make DSH raise a composition error. The `sw_`
	// prefix makes this unlikely; the lookup is best-effort (API shape varies).
	if (typeof ctx.tools.get === "function") {
		for (const name of TOOL_NAMES) {
			try {
				if (ctx.tools.get(name) !== undefined && ctx.tools.get(name) !== null) {
					ctx.logger?.warn?.(`dsh-switchman: a tool named ${name} is already registered — the sw_ prefix should make this impossible`);
				}
			} catch {
				/* best effort */
			}
		}
	}

	/** Dispose handles of the live registration; null while unlatched. */
	let disposers = null;
	const syncMemoryTools = () => {
		const wanted = config?.memoryEnabled?.get() === true;
		if (wanted === (disposers !== null)) return;
		if (!wanted) {
			// Clear the latch only after every disposer ran: a throwing
			// disposer keeps the latch so the next OFF sync retries.
			const live = disposers;
			try {
				for (const dispose of live) dispose();
				disposers = null;
				ctx.logger?.info?.("dsh-switchman: sw_memory_* tools removed (memory off)");
			} catch (error) {
				ctx.logger?.warn?.(`dsh-switchman: sw_memory_* removal failed: ${error?.message ?? error}`);
			}
			return;
		}
		disposers = registerTools(ctx, definitions);
		ctx.logger?.info?.("dsh-switchman: sw_memory_* tools registered (memory on)");
	};
	ctx.on?.("settings/document-updated", (ns) => {
		if (ns === SWITCHMAN_SETTINGS_NS) syncMemoryTools();
	});
	syncMemoryTools();
}

export { LIST_MAX_ROWS, MEMORY_AGENT_SAVES_PER_SESSION, TOOL_NAMES, applyMemoryTools, renderEntry, toolDefinitions };
