/**
 * MCP server sheet (settings tab "MCP", host half).
 *
 * The tab edits the `servers` map of DSH's own `@deepseek-ai/dsh-mcp-manager`
 * Loader entry through the ConfigEditor, so the servers are owned by the
 * manager: it reconciles them live, they survive a switchman reload, and its
 * `restart` / `probe` operations address them by name. Nothing is stored in
 * switchman's own config, which is why the tab saves through its own route
 * family instead of the fenced `/config` write.
 *
 * Every service is read with `ctx.get(...)`: a profile without the manager
 * (headless compositions) still loads this plugin and the tab reports the
 * sheet as unavailable.
 *
 * Pure functions (`normalizeEntry`, `normalizeServers`, `sameServers`,
 * `clientConfigOf`) are unit-tested by scripts/test/mcp-sheet.test.mjs.
 */
export const MCP_MANAGER_MODULE = "@deepseek-ai/dsh-mcp-manager";
export const MCP_MANAGER_ENTRY_ID = "mcp-manager";
/** Loader module of a one-server row: an MCP bundle, a profile patch, or an overlay declares it. */
export const MCP_SERVER_ROW_MODULE = "@deepseek-ai/dsh-mcp-manager/server";
/** Mirror of the mcp-client server-name rule (also the tool namespace). */
export const SERVER_NAME_PATTERN = /^[A-Za-z0-9_-]{1,32}$/;
/** Largest delay a Node timer accepts; mirrors dsh-timeout MAX_TIMER_DELAY_MS. */
export const MAX_TIMER_DELAY_MS = 2 ** 31 - 1;
/** Manager schema default for the per-attempt startup budget. */
export const DEFAULT_STARTUP_TIMEOUT_MS = 30_000;
/** Whole-probe budget when the client sends none. */
export const DEFAULT_PROBE_TIMEOUT_MS = 30_000;

const TRANSPORTS = ["stdio", "streamable-http"];
const TOOL_LOADING = ["eager", "on-demand"];
/** Entry fields the sheet does not edit but must never drop on save. */
const PASSTHROUGH_FIELDS = ["oauth", "reconnect"];

/** A route-facing failure: `status` is the HTTP status the route answers with. */
export class McpSheetError extends Error {
	/**
	 * @param {number} status - HTTP status for the response.
	 * @param {string} message - diagnostic shown to the user as-is.
	 * @param {object} [extra] - additional JSON fields for the response body.
	 */
	constructor(status, message, extra) {
		super(message);
		this.name = "McpSheetError";
		this.status = status;
		this.extra = extra;
	}
}

const isPlainObject = (value) => {
	if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
	const proto = Object.getPrototypeOf(value);
	return proto === Object.prototype || proto === null;
};

const text = (value) => (typeof value === "string" ? value : typeof value === "number" ? String(value) : "");

const fail = (error) => ({ ok: false, error });

/** Map keys whose plain assignment would retarget the prototype instead of adding a member. */
const UNSAFE_KEYS = new Set(["__proto__"]);

/** Store `key` as an own data property whatever its name. */
const setOwn = (target, key, value) => {
	Object.defineProperty(target, key, { value, writable: true, enumerable: true, configurable: true });
	return target;
};

/** Normalize an optional integer timeout; `undefined` takes the fallback. */
function timeoutOf(value, fallback, field) {
	if (value === undefined || value === null) return { ok: true, value: fallback };
	if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > MAX_TIMER_DELAY_MS)
		return fail(`${field} must be an integer between 1 and ${MAX_TIMER_DELAY_MS}`);
	return { ok: true, value };
}

/** Normalize a string record (env / headers): missing means empty. */
function stringRecord(value, field) {
	if (value === undefined || value === null) return { ok: true, value: {} };
	if (!isPlainObject(value)) return fail(`${field} must be an object of strings`);
	const out = {};
	for (const [key, item] of Object.entries(value)) {
		if (item === undefined || item === null) continue;
		if (UNSAFE_KEYS.has(key)) return fail(`${field}.${key} is a reserved key`);
		if (typeof item !== "string" && typeof item !== "number") return fail(`${field}.${key} must be a string`);
		out[key] = String(item);
	}
	return { ok: true, value: out };
}

/**
 * Validate one server entry against the manager's write-time rules and fill
 * the schema defaults, so a stored entry, a live entry, and a submitted entry
 * compare equal once normalized.
 * @param {unknown} input - entry as sent by the client or as stored.
 * @returns {{ ok: true, entry: object } | { ok: false, error: string }}
 */
export function normalizeEntry(input) {
	if (!isPlainObject(input)) return fail("entry must be an object");
	const transport = input.transport;
	if (!TRANSPORTS.includes(transport)) return fail(`transport must be one of ${TRANSPORTS.join(", ")}`);
	const command = text(input.command).trim();
	const cwd = text(input.cwd).trim();
	const url = text(input.url).trim();
	if (input.args !== undefined && input.args !== null && !Array.isArray(input.args)) return fail("args must be an array of strings");
	const rawArgs = input.args ?? [];
	if (!rawArgs.every((item) => typeof item === "string" || typeof item === "number")) return fail("args must be an array of strings");
	const args = rawArgs.map(String);
	const env = stringRecord(input.env, "env");
	if (!env.ok) return env;
	const headers = stringRecord(input.headers, "headers");
	if (!headers.ok) return headers;
	// The manager's own write-time rule, surfaced before the save reaches it.
	if (isPlainObject(input.oauth) && transport !== "streamable-http") return fail("OAuth requires streamable-http");
	if (transport === "stdio") {
		if (command === "") return fail('a stdio server requires "command"');
		if (url !== "") return fail('"url" is not a stdio field — remove it or set transport: streamable-http');
		if (Object.keys(headers.value).length > 0) return fail('"headers" is not a stdio field — remove it or set transport: streamable-http');
	} else {
		if (url === "") return fail('a streamable-http server requires "url"');
		if (command !== "") return fail('"command" is not a streamable-http field — remove it or set transport: stdio');
		if (args.length > 0) return fail('"args" is not a streamable-http field — remove it or set transport: stdio');
		if (Object.keys(env.value).length > 0) return fail('"env" is not a streamable-http field — remove it or set transport: stdio');
		if (cwd !== "") return fail('"cwd" is not a streamable-http field — remove it or set transport: stdio');
	}
	const enabled = input.enabled === undefined || input.enabled === null ? true : input.enabled;
	if (typeof enabled !== "boolean") return fail("enabled must be a boolean");
	const toolLoading = input.toolLoading === undefined || input.toolLoading === null ? "eager" : input.toolLoading;
	if (!TOOL_LOADING.includes(toolLoading)) return fail(`toolLoading must be one of ${TOOL_LOADING.join(", ")}`);
	const startupTimeoutMs = timeoutOf(input.startupTimeoutMs, DEFAULT_STARTUP_TIMEOUT_MS, "startupTimeoutMs");
	if (!startupTimeoutMs.ok) return startupTimeoutMs;
	const toolCallTimeoutMs = timeoutOf(input.toolCallTimeoutMs, undefined, "toolCallTimeoutMs");
	if (!toolCallTimeoutMs.ok) return toolCallTimeoutMs;
	const closeTimeoutMs = timeoutOf(input.closeTimeoutMs, undefined, "closeTimeoutMs");
	if (!closeTimeoutMs.ok) return closeTimeoutMs;
	/** @type {Record<string, unknown>} */
	const entry = { transport };
	if (transport === "stdio") {
		Object.assign(entry, { command, args, env: env.value });
		// An empty working directory means "inherit the host's"; storing it adds nothing.
		if (cwd !== "") entry.cwd = cwd;
	}
	else Object.assign(entry, { url, headers: headers.value });
	Object.assign(entry, { enabled, toolLoading, startupTimeoutMs: startupTimeoutMs.value });
	if (toolCallTimeoutMs.value !== undefined) entry.toolCallTimeoutMs = toolCallTimeoutMs.value;
	if (closeTimeoutMs.value !== undefined) entry.closeTimeoutMs = closeTimeoutMs.value;
	for (const field of PASSTHROUGH_FIELDS) if (isPlainObject(input[field])) entry[field] = input[field];
	return { ok: true, entry };
}

/**
 * Validate a whole `servers` map (keys are server names).
 * @param {unknown} input - the map as sent by the client or as stored.
 * @returns {{ ok: true, servers: Record<string, object> } | { ok: false, error: string }}
 */
export function normalizeServers(input) {
	if (!isPlainObject(input)) return fail("servers must be an object keyed by server name");
	/** @type {Record<string, object>} */
	const servers = {};
	for (const [name, value] of Object.entries(input)) {
		if (UNSAFE_KEYS.has(name)) return fail(`server name "${name}" is reserved`);
		if (!SERVER_NAME_PATTERN.test(name)) return fail(`server name "${name}" must match ${String(SERVER_NAME_PATTERN)}`);
		const result = normalizeEntry(value);
		if (!result.ok) return fail(`servers.${name}: ${result.error}`);
		setOwn(servers, name, result.entry);
	}
	return { ok: true, servers };
}

/** One entry as the sheet reads it: normalized, or raw when the normalizer cannot read it. */
function lenientEntry(value) {
	let result;
	try {
		result = normalizeEntry(value);
	} catch {
		result = { ok: false };
	}
	return result.ok ? result.entry : value;
}

/**
 * The sheet's view of a `servers` map: every entry normalized, an entry the
 * normalizer cannot read kept raw, so one malformed stored server never
 * hides the rest of the list. Unsafe map keys are left out.
 * @param {unknown} map - the stored, live, or submitted servers map.
 * @returns {Record<string, object>} a fresh map with own keys only.
 */
function sheetServersOf(map) {
	/** @type {Record<string, object>} */
	const servers = {};
	if (!isPlainObject(map)) return servers;
	for (const [name, value] of Object.entries(map)) {
		if (UNSAFE_KEYS.has(name)) continue;
		setOwn(servers, name, lenientEntry(value));
	}
	return servers;
}

/**
 * The fence token a save echoes back: the loaded map as the sheet showed it.
 * Names are checked (they are addresses), entries are read leniently so a
 * stored entry the normalizer rejects still fences correctly.
 * @param {unknown} input - `body.expected`.
 * @returns {{ ok: true, servers: Record<string, object> } | { ok: false, error: string }}
 */
function expectedServersOf(input) {
	if (!isPlainObject(input)) return fail("servers must be an object keyed by server name");
	for (const name of Object.keys(input)) {
		if (!SERVER_NAME_PATTERN.test(name)) return fail(`server name "${name}" must match ${String(SERVER_NAME_PATTERN)}`);
	}
	return { ok: true, servers: sheetServersOf(input) };
}

/** JSON with sorted object keys, so key order never makes two maps differ. */
export function canonical(value) {
	if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
	if (isPlainObject(value))
		return `{${Object.keys(value)
			.sort()
			.map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`)
			.join(",")}}`;
	return JSON.stringify(value) ?? "null";
}

/** Fence check: two normalized server maps describe the same configuration. */
export const sameServers = (a, b) => canonical(a) === canonical(b);

/**
 * The mcp-client configuration of one entry, built exactly as the manager
 * builds it for its own probes (non-strict startup, template expansion).
 * @param {string} name - server key, used as the tool namespace.
 * @param {object} entry - normalized entry.
 * @returns {object} input for `mcpClientHost.validate`.
 */
export function clientConfigOf(name, entry) {
	const shared = {
		serverName: name,
		failOnStartupError: false,
		expandTemplates: true,
		...entry.closeTimeoutMs === undefined ? {} : { closeTimeoutMs: entry.closeTimeoutMs },
		...entry.toolCallTimeoutMs === undefined ? {} : { toolCallTimeoutMs: entry.toolCallTimeoutMs },
		startupTimeoutMs: entry.startupTimeoutMs,
		...entry.reconnect === undefined ? {} : { reconnect: entry.reconnect },
		toolLoading: entry.toolLoading,
	};
	if (entry.transport === "stdio")
		return {
			transport: "stdio",
			command: entry.command,
			args: [...entry.args],
			env: { ...entry.env },
			...entry.cwd === undefined ? {} : { cwd: entry.cwd },
			...shared,
		};
	return {
		transport: "streamable-http",
		...entry.oauth === undefined ? {} : { oauth: { ...entry.oauth } },
		url: entry.url,
		headers: { ...entry.headers },
		...shared,
	};
}

/**
 * Locate the manager's Loader row among the addressable profile entries.
 * @param {{ entries: () => Array<{ options: { id: string, name: string } }> }} editor - ConfigEditor.
 * @returns {object | null} the live entry `editor.edit` accepts, or null.
 */
export function managerEntry(editor) {
	const entries = editor.entries();
	return (
		entries.find((entry) => entry.options?.name === MCP_MANAGER_MODULE) ??
		entries.find((entry) => entry.options?.id === MCP_MANAGER_ENTRY_ID) ??
		null
	);
}

/**
 * Read the sheet: the configured servers (normalized) and the manager's live
 * views. The live volatile map is the display source because it also holds
 * servers a lower patch layer contributes; the Loader row is the raw fallback.
 * @param {import("@deepseek-ai/cordis").Context} ctx - host plugin context.
 * @returns {{ available: false, reason: string } | { available: true, editor: object, manager: object, entry: object, servers: Record<string, object>, views: object[] }}
 */
export function readMcpSheet(ctx) {
	const editor = ctx.get?.("configEditor");
	const manager = ctx.get?.("mcpManager");
	if (editor === undefined || manager === undefined) return { available: false, reason: "no mcp-manager in this profile" };
	const entry = managerEntry(editor);
	if (entry === null) return { available: false, reason: "the mcp-manager configuration entry is not addressable in this profile" };
	const live = manager.config?.servers?.get?.();
	const raw = entry.options?.config?.servers;
	const source = isPlainObject(live) ? live : isPlainObject(raw) ? raw : {};
	const servers = sheetServersOf(source);
	let views = [];
	try {
		views = manager.list() ?? [];
	} catch {
		views = [];
	}
	return { available: true, editor, manager, entry, servers, views };
}

/**
 * Validate and persist the next `servers` map behind an optimistic fence.
 * @param {import("@deepseek-ai/cordis").Context} ctx - host plugin context.
 * @param {{ expected?: unknown, servers?: unknown }} body - route payload.
 * @returns {Promise<{ ok: true, servers: object, views: object[] }>} the stored sheet.
 * @throws {McpSheetError} 400 invalid payload, 409 fence mismatch (carries the
 *   current map), 503 unavailable, 400 again when the manager rejects the
 *   configuration (its own message).
 */
export async function saveMcpSheet(ctx, body) {
	const sheet = readMcpSheet(ctx);
	if (!sheet.available) throw new McpSheetError(503, `MCP management is unavailable: ${sheet.reason}`);
	if (body?.expected === undefined || body?.expected === null)
		throw new McpSheetError(400, "missing expected snapshot: send the servers map you loaded");
	const expected = expectedServersOf(body.expected);
	if (!expected.ok) throw new McpSheetError(400, `invalid expected snapshot: ${expected.error}`);
	const next = normalizeServers(body.servers);
	if (!next.ok) throw new McpSheetError(400, `invalid servers: ${next.error}`);
	// Fields the sheet does not edit ride along from the current entry when the
	// client echoes an entry without them.
	for (const [name, entry] of Object.entries(next.servers)) {
		const current = sheet.servers[name];
		if (!isPlainObject(current)) continue;
		for (const field of PASSTHROUGH_FIELDS) if (entry[field] === undefined && isPlainObject(current[field])) entry[field] = current[field];
	}
	// Fast path: refuse before taking the editor's lock when the sheet already
	// moved. The authoritative check repeats inside the lock (see below).
	if (!sameServers(expected.servers, sheet.servers))
		throw new McpSheetError(409, "conflict: MCP servers changed since load", { servers: sheet.servers });
	try {
		await sheet.editor.edit(sheet.entry, (current, inherited) => {
			// Authoritative fence. The editor runs this callback under its
			// exclusive lock, after it reconciled the entry with the patch
			// files, so a save another writer committed since the check above
			// is seen here instead of being overwritten. Nothing is written
			// when this throws.
			const effective = { ...inherited, ...current };
			const live = sheetServersOf(effective.servers);
			if (!sameServers(expected.servers, live))
				throw new McpSheetError(409, "conflict: MCP servers changed since load", { servers: live });
			return { ...effective, servers: next.servers };
		});
	} catch (error) {
		if (error instanceof McpSheetError) throw error;
		throw new McpSheetError(400, error?.message ?? String(error));
	}
	const stored = readMcpSheet(ctx);
	return { ok: true, servers: stored.available ? stored.servers : next.servers, views: stored.available ? stored.views : [] };
}

/**
 * The one-server rows among the addressable profile entries, keyed by server
 * name. `removable` mirrors the editor's own rule: `remove()` accepts only a
 * row the profile patch lists in an `insert` item, never a bundle's row.
 * @param {{ entries: () => object[], configuration?: () => Array<{ entry: object, inserted: boolean }> }} editor - ConfigEditor.
 * @returns {Map<string, { row: object, removable: boolean }>} the first row wins for a repeated name.
 */
function serverRowsOf(editor) {
	/** @type {Set<object>} */
	const inserted = new Set();
	try {
		for (const item of editor.configuration?.() ?? []) if (item.inserted) inserted.add(item.entry);
	} catch {
		// Advisory only: without it every row counts as not removable.
	}
	const rows = new Map();
	for (const row of editor.entries()) {
		if (row.options?.name !== MCP_SERVER_ROW_MODULE) continue;
		const name = text(row.options.config?.serverName).trim();
		if (name === "" || rows.has(name)) continue;
		rows.set(name, { row, removable: inserted.has(row) });
	}
	return rows;
}

/** A server row's config in the `servers` entry shape: `serverName` left out. */
function rowEntryOf(config) {
	if (!isPlainObject(config)) return config;
	/** @type {Record<string, unknown>} */
	const rest = {};
	for (const [key, value] of Object.entries(config)) if (key !== "serverName") rest[key] = value;
	return lenientEntry(rest);
}

/**
 * Read the inventory: every MCP server this profile currently declares,
 * whatever declares it. `config` is an entry of the manager's `servers` map
 * (the sheet edits it), `row` is a one-server Loader row (an MCP bundle or a
 * profile patch), `plugin` is a server only `mcpManager.list()` knows (a
 * plugin registered it in code, or a removed entry left a cleanup record).
 * Items keep the live row object for the editing routes; only `itemView`
 * leaves the host.
 * @param {import("@deepseek-ai/cordis").Context} ctx - host plugin context.
 * @returns {{ available: false, reason: string, items: never[] } | { available: true, sheet: object, items: object[] }}
 */
export function readMcpInventory(ctx) {
	const sheet = readMcpSheet(ctx);
	if (!sheet.available) return { available: false, reason: sheet.reason, items: [] };
	/** @type {Map<string, object>} */
	const items = new Map();
	const itemOf = (name) => {
		let item = items.get(name);
		if (item === undefined) {
			item = { name, source: "plugin", entry: undefined, status: null, enabled: true, row: null, removable: false, managed: false };
			items.set(name, item);
		}
		return item;
	};
	for (const [name, entry] of Object.entries(sheet.servers)) {
		const item = itemOf(name);
		item.source = "config";
		item.entry = entry;
		item.enabled = entry?.enabled !== false;
	}
	for (const [name, { row, removable }] of serverRowsOf(sheet.editor)) {
		const item = itemOf(name);
		item.row = row;
		item.removable = removable;
		// A configured entry outranks a row of the same name: the manager
		// refused that row's registration and the entry keeps serving.
		if (item.source !== "config") {
			item.source = "row";
			item.entry = rowEntryOf(row.options.config);
			item.enabled = row.disabled !== true;
		}
	}
	for (const view of sheet.views) {
		if (!isPlainObject(view) || typeof view.name !== "string") continue;
		const item = itemOf(view.name);
		item.managed = true;
		item.status = view.status ?? null;
	}
	return { available: true, sheet, items: [...items.values()] };
}

/** Route-shaped copy of one inventory item: no live host object leaves the host. */
const itemView = (item) => ({
	name: item.name,
	source: item.source,
	enabled: item.enabled,
	removable: item.source === "config" || (item.source === "row" && item.removable),
	entry: item.entry ?? null,
	status: item.status,
});

const inventoryView = (inventory) => ({ available: true, servers: inventory.items.map(itemView) });

/** The inventory as a write answers with it: the fresh list, or the reason it cannot be read. */
export function inventoryViewOf(ctx) {
	const inventory = readMcpInventory(ctx);
	return inventory.available ? inventoryView(inventory) : { available: false, reason: inventory.reason, servers: [] };
}

/** The server name a single-entry operation addresses. */
function serverNameOf(body) {
	const name = text(body?.name).trim();
	if (UNSAFE_KEYS.has(name)) throw new McpSheetError(400, `server name "${name}" is reserved`);
	if (!SERVER_NAME_PATTERN.test(name)) throw new McpSheetError(400, `server name must match ${String(SERVER_NAME_PATTERN)}`);
	return name;
}

/** The entry a single-entry operation echoes back as its fence (`null` = the name did not exist). */
function expectedEntryOf(input) {
	if (input === undefined || input === null) return { ok: true, entry: null };
	if (!isPlainObject(input)) return fail("expected must be the entry you loaded, or null when adding a server");
	return { ok: true, entry: lenientEntry(input) };
}

/** Fence check for one entry; an absent entry is `null` or `undefined`. */
const sameEntry = (expected, live) =>
	expected === null || live === undefined ? expected === null && live === undefined : canonical(expected) === canonical(live);

const conflict = (name, entry) => new McpSheetError(409, `conflict: MCP server "${name}" changed since load`, { entry: entry ?? null });

const readOnlyError = (name) =>
	new McpSheetError(400, `"${name}" is registered by a plugin: manage it where that plugin is configured`);

/** Carry the fields the inventory form does not edit over from the entry it replaces. */
function withPassthrough(next, current) {
	const entry = { ...next };
	if (isPlainObject(current))
		for (const field of PASSTHROUGH_FIELDS) if (entry[field] === undefined && isPlainObject(current[field])) entry[field] = current[field];
	return entry;
}

/** Rethrow an editor failure as a 400 the route can answer with; a fence conflict passes as is. */
function editorError(error) {
	if (error instanceof McpSheetError) return error;
	return new McpSheetError(400, error?.message ?? String(error));
}

/**
 * Rewrite one configured server inside the editor's exclusive lock, on the
 * same terms as `saveMcpSheet`: the fence cannot be skipped by a save that
 * committed in between, and nothing is written when the fence trips.
 * @param {object} sheet - the sheet `readMcpSheet` returned.
 * @param {string} name - the server the operation addresses.
 * @param {(live: Record<string, object>) => Record<string, object> | null} mutate - the next map, or null when the fence trips.
 * @returns {Promise<void>} after the manager reconciled the entry.
 * @throws {McpSheetError} 409 fence mismatch (carries the current entry), 400 when the manager rejects the configuration.
 */
async function editConfigServer(sheet, name, mutate) {
	try {
		await sheet.editor.edit(sheet.entry, (current, inherited) => {
			const effective = { ...inherited, ...current };
			const live = sheetServersOf(effective.servers);
			const next = mutate(live);
			if (next === null) throw conflict(name, live[name]);
			return { ...effective, servers: next };
		});
	} catch (error) {
		throw editorError(error);
	}
}

/** The inventory plus the addressed item; shared entry check of the three single-entry operations. */
function inventoryItemOf(ctx, name) {
	const inventory = readMcpInventory(ctx);
	if (!inventory.available) throw new McpSheetError(503, `MCP management is unavailable: ${inventory.reason}`);
	return { inventory, item: inventory.items.find((candidate) => candidate.name === name) };
}

/**
 * Add or edit exactly one server. A new name and a `config` entry land in the
 * manager's `servers` map; a server row is edited in its own row (the editor
 * then restarts that server alone).
 * @param {import("@deepseek-ai/cordis").Context} ctx - host plugin context.
 * @param {{ name?: unknown, expected?: unknown, entry?: unknown }} body - route payload; `expected` is the entry the inventory showed, null when adding.
 * @returns {Promise<object>} the inventory after the write.
 * @throws {McpSheetError} 400 invalid payload or a plugin-registered server, 409 fence mismatch (carries the current entry), 503 unavailable.
 */
export async function updateMcpServer(ctx, body) {
	const name = serverNameOf(body);
	const expected = expectedEntryOf(body?.expected);
	if (!expected.ok) throw new McpSheetError(400, `invalid expected entry: ${expected.error}`);
	const result = normalizeEntry(body?.entry);
	if (!result.ok) throw new McpSheetError(400, `servers.${name}: ${result.error}`);
	const { inventory, item } = inventoryItemOf(ctx, name);
	if (item?.source === "plugin") throw readOnlyError(name);
	// Fast path; the authoritative check repeats under the editor's lock.
	if (item === undefined ? expected.entry !== null : !sameEntry(expected.entry, item.entry))
		throw conflict(name, item?.entry);
	if (item?.source === "row") {
		// A row carries `serverName` beside the entry fields and refuses `enabled`;
		// fields the form never shows (oauth, reconnect) stay as the row has them.
		const config = { serverName: name };
		for (const [key, value] of Object.entries(result.entry)) if (key !== "enabled") config[key] = value;
		try {
			await inventory.sheet.editor.edit(item.row, (current) => {
				const live = rowEntryOf(current);
				if (!sameEntry(expected.entry, live)) throw conflict(name, live);
				return withPassthrough(config, live);
			});
		} catch (error) {
			throw editorError(error);
		}
	} else {
		await editConfigServer(inventory.sheet, name, (live) => {
			if (!sameEntry(expected.entry, live[name])) return null;
			return setOwn({ ...live }, name, withPassthrough(result.entry, live[name]));
		});
	}
	return { ok: true, ...inventoryViewOf(ctx) };
}

/**
 * Remove exactly one server: a `config` entry leaves the `servers` map, a
 * server row leaves the profile patch. A bundle's row is refused with the
 * editor's own rule, and a plugin-registered server is not ours to remove.
 * @param {import("@deepseek-ai/cordis").Context} ctx - host plugin context.
 * @param {{ name?: unknown, expected?: unknown }} body - route payload.
 * @returns {Promise<object>} the inventory after the write.
 * @throws {McpSheetError} 400 unknown or plugin-registered server, 409 fence mismatch (carries the current entry), 503 unavailable.
 */
export async function deleteMcpServer(ctx, body) {
	const name = serverNameOf(body);
	const expected = expectedEntryOf(body?.expected);
	if (!expected.ok) throw new McpSheetError(400, `invalid expected entry: ${expected.error}`);
	const { inventory, item } = inventoryItemOf(ctx, name);
	if (item === undefined) throw new McpSheetError(400, `unknown server "${name}"`);
	if (item.source === "plugin") throw readOnlyError(name);
	if (!sameEntry(expected.entry, item.entry)) throw conflict(name, item.entry);
	if (item.source === "row") {
		if (!item.removable) throw new McpSheetError(400, `"${name}" is declared by a bundle or a higher layer: remove it there`);
		// `remove()` takes no callback, so this fence cannot repeat under the
		// editor's lock; the check above is the closest one available.
		try {
			await inventory.sheet.editor.remove(item.row);
		} catch (error) {
			throw editorError(error);
		}
	} else {
		await editConfigServer(inventory.sheet, name, (live) => {
			if (!sameEntry(expected.entry, live[name])) return null;
			const servers = { ...live };
			delete servers[name];
			return servers;
		});
	}
	return { ok: true, ...inventoryViewOf(ctx) };
}

/**
 * Switch one configured server between enabled and disabled. A server row is
 * switched off by its row's own `disabled` field, which the ConfigEditor
 * does not write, and a plugin's registration is enabled while it exists.
 * @param {import("@deepseek-ai/cordis").Context} ctx - host plugin context.
 * @param {{ name?: unknown, expected?: unknown, enabled?: unknown }} body - route payload.
 * @returns {Promise<object>} the inventory after the write.
 * @throws {McpSheetError} 400 not a configured entry, 409 fence mismatch (carries the current entry), 503 unavailable.
 */
export async function toggleMcpServer(ctx, body) {
	const name = serverNameOf(body);
	const expected = expectedEntryOf(body?.expected);
	if (!expected.ok) throw new McpSheetError(400, `invalid expected entry: ${expected.error}`);
	const enabled = body?.enabled;
	if (typeof enabled !== "boolean") throw new McpSheetError(400, "enabled must be a boolean");
	const { inventory, item } = inventoryItemOf(ctx, name);
	if (item === undefined) throw new McpSheetError(400, `unknown server "${name}"`);
	if (item.source === "row") throw new McpSheetError(400, `"${name}" is a server row: switch it off with the row's "disabled" field`);
	if (item.source === "plugin") throw readOnlyError(name);
	await editConfigServer(inventory.sheet, name, (live) => {
		if (!sameEntry(expected.entry, live[name])) return null;
		return setOwn({ ...live }, name, { ...live[name], enabled });
	});
	return { ok: true, ...inventoryViewOf(ctx) };
}

/**
 * Probe one server without mounting it: a submitted (possibly unsaved) entry
 * goes through the MCP client host, a bare name through the manager.
 * @param {import("@deepseek-ai/cordis").Context} ctx - host plugin context.
 * @param {{ name?: unknown, entry?: unknown, timeoutMs?: unknown }} body - route payload.
 * @param {AbortSignal} [signal] - request cancellation.
 * @returns {Promise<object>} the probe result.
 * @throws {McpSheetError} 400 invalid name / entry, 503 unavailable.
 */
export async function probeMcpServer(ctx, body, signal) {
	const name = text(body?.name).trim();
	if (!SERVER_NAME_PATTERN.test(name)) throw new McpSheetError(400, `server name must match ${String(SERVER_NAME_PATTERN)}`);
	const timeoutMs =
		Number.isInteger(body?.timeoutMs) && body.timeoutMs >= 1 && body.timeoutMs <= MAX_TIMER_DELAY_MS
			? body.timeoutMs
			: DEFAULT_PROBE_TIMEOUT_MS;
	if (body?.entry !== undefined) {
		const host = ctx.get?.("mcpClientHost");
		if (host === undefined) throw new McpSheetError(503, "MCP management is unavailable: no mcp-manager in this profile");
		const result = normalizeEntry(body.entry);
		if (!result.ok) throw new McpSheetError(400, `servers.${name}: ${result.error}`);
		let config;
		try {
			config = host.validate(clientConfigOf(name, result.entry), ["servers", name]);
		} catch (error) {
			throw new McpSheetError(400, error?.message ?? String(error));
		}
		try {
			return await host.probe(config, { timeoutMs, signal });
		} catch (error) {
			throw new McpSheetError(400, error?.message ?? String(error));
		}
	}
	const manager = ctx.get?.("mcpManager");
	if (manager === undefined) throw new McpSheetError(503, "MCP management is unavailable: no mcp-manager in this profile");
	try {
		return await manager.probe(name, { timeoutMs, signal });
	} catch (error) {
		throw new McpSheetError(400, error?.message ?? String(error));
	}
}

/**
 * Rebuild one configured server's live instance from its current entry.
 * @param {import("@deepseek-ai/cordis").Context} ctx - host plugin context.
 * @param {{ name?: unknown }} body - route payload.
 * @returns {Promise<{ ok: true }>} after the manager remounted the server.
 * @throws {McpSheetError} 400 unknown name or incomplete cleanup, 503 unavailable.
 */
export async function restartMcpServer(ctx, body) {
	const manager = ctx.get?.("mcpManager");
	if (manager === undefined) throw new McpSheetError(503, "MCP management is unavailable: no mcp-manager in this profile");
	const name = text(body?.name).trim();
	if (!SERVER_NAME_PATTERN.test(name)) throw new McpSheetError(400, `server name must match ${String(SERVER_NAME_PATTERN)}`);
	try {
		await manager.restart(name);
	} catch (error) {
		throw new McpSheetError(400, error?.message ?? String(error));
	}
	return { ok: true };
}
