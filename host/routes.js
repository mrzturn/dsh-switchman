/** Host-side HTTP routes for the dsh-switchman client half.
 *
 * The browser half of this bundle runs inside the restricted dynamic-module
 * runtime: it has no `configForms`/`remote` services and no direct network —
 * the sanctioned bridge is same-origin `fetch` against routes the Host half
 * registers on `ctx.webServer` (the pattern the shipped skill-explorer
 * plugin established). This module owns that route family:
 *
 *   GET  /api/dsh-switchman/health   — liveness probe for the client page.
 *   GET  /api/dsh-switchman/config   — current settings values snapshot plus
 *                                      `whitelistSync` (null unless teamsMode
 *                                      && syncWhitelist, else the teams
 *                                      layer's last replace-sync outcome).
 *   POST /api/dsh-switchman/config   — { expected, values } fenced write
 *                                      through ctx.settings.update; a stale
 *                                      `expected` answers 409 + fresh values.
 *                                      A successful write schedules the teams
 *                                      orchestration (fire-and-forget).
 *   GET  /api/dsh-switchman/models   — model-catalog pass-through from the
 *                                      host modelController (DSH >= 0.3.0-rc),
 *                                      degrading to the pre-0.3.0-rc
 *                                      sessionController, then the LLM
 *                                      registry, then [].
 *   GET  /api/dsh-switchman/authorized — the session's DSH-authorized child
 *                                      models ({enabled, routes}; both null
 *                                      when the host service is unreadable).
 *   GET  /api/dsh-switchman/vision-state — composer-dock hint; the optional
 *                                      `session` query parameter judges image
 *                                      capability against THAT session's
 *                                      model (unknown/missing → root model).
 *   GET  /api/dsh-switchman/intent-state — live intent-routing state for the
 *                                      dock chip (optional `session` query
 *                                      parameter judges THAT session's
 *                                      auto-selection and pinned decision).
 *   POST /api/dsh-switchman/intent-reset — { session } clears one session's
 *                                      intent decision state (debug/reset).
 *   GET  /api/dsh-switchman/trim-pressure — live trim-pressure snapshot for
 *                                      the client dock chip (session-scoped
 *                                      via the optional `session` query):
 *                                      {available, mode, mass, window,
 *                                      pressure, view, wire, proj,
 *                                      advisoryLine, criticalLine,
 *                                      reliefEnabled, reliefCooldownRemaining}.
 *                                      Observability only — no gate reads it.
 *   POST /api/dsh-switchman/ui-locale — the client half reports its active
 *                                      UI locale (feeds the ask guidance's
 *                                      question language; no settings write).
 *
 * Every route carries the shared trust fence (loopback + same-origin browser
 * markers; a live remoteWebUiPairing cookie is an extra allow path), mirroring
 * skill-explorer's access model: the write route changes real persisted
 * settings, so unpaired LAN clients must not reach it.
 */

import { authorizedChildRoutes } from "./dispatch.js";
import { handoverSnapshot } from "./handover-state.js";
import { clearSessionState, intentStateOf, waitForIntentEvent } from "./intent.js";
import { INTENT_PRESETS, mergeIntentCandidates } from "./intent-presets.js";
import { pumpTeamsOrchestration, scheduleTeamsOrchestration, SWITCHMAN_SETTINGS_NS, teamsBundleState, teamsSyncSnapshot } from "./teams.js";
import { reportedUiLocale, setReportedUiLocale } from "./ui-locale.js";
import { visionStateOf } from "./vision.js";
import { trimPressureSnapshotOf } from "./context-trim/index.js";
import { McpSheetError, deleteMcpServer, inventoryViewOf, probeMcpServer, readMcpSheet, restartMcpServer, saveMcpSheet, toggleMcpServer, updateMcpServer } from "./mcp.js";
import { SkillsSheetError, createSkill, deleteSkill, readSkillSheet, toggleSkill, updateSkill } from "./skills.js";

/** Route paths (client.js mirrors these literals). */
const ROUTES = {
	health: "/api/dsh-switchman/health",
	config: "/api/dsh-switchman/config",
	models: "/api/dsh-switchman/models",
	authorized: "/api/dsh-switchman/authorized",
	handoverState: "/api/dsh-switchman/handover-state",
	visionState: "/api/dsh-switchman/vision-state",
	intentState: "/api/dsh-switchman/intent-state",
	intentReset: "/api/dsh-switchman/intent-reset",
	/** Long-poll: parks until the session's next decision event (or timeout). */
	intentEvents: "/api/dsh-switchman/intent-events",
	uiLocale: "/api/dsh-switchman/ui-locale",
	trimPressure: "/api/dsh-switchman/trim-pressure",
	/** MCP sheet: DSH mcp-manager `servers` map (own save channel, fenced). */
	mcp: "/api/dsh-switchman/mcp",
	mcpStatus: "/api/dsh-switchman/mcp-status",
	mcpProbe: "/api/dsh-switchman/mcp-probe",
	mcpRestart: "/api/dsh-switchman/mcp-restart",
	/** MCP inventory (the block above the sheet): every server the profile declares, and its single-entry writes. */
	mcpInventory: "/api/dsh-switchman/mcp-inventory",
	mcpUpdate: "/api/dsh-switchman/mcp-update",
	mcpDelete: "/api/dsh-switchman/mcp-delete",
	mcpToggle: "/api/dsh-switchman/mcp-toggle",
	/** Skills sheet: the DSH skill registry (own save channel). */
	skills: "/api/dsh-switchman/skills",
	skillsToggle: "/api/dsh-switchman/skills-toggle",
	skillsCreate: "/api/dsh-switchman/skills-create",
	skillsUpdate: "/api/dsh-switchman/skills-update",
	skillsDelete: "/api/dsh-switchman/skills-delete",
};

/** Settings namespace this plugin's writes target: the LOADER ENTRY id from
 * cordis.patch.yml (`- id: dsh-switchman-host`), not the plugin's `name`
 * export — dsh-settings' write() looks entries up by entry.options.id.
 * Single-sourced as SWITCHMAN_SETTINGS_NS in host/teams.js (whose
 * settings/document-updated listener keys on it); aliased here for the
 * write call sites below. */
const NS = SWITCHMAN_SETTINGS_NS;

/** All settings field names, grouped for coercion (mirrors host/config.js). */
const STRING_FIELDS = [
	"langConversation",
	"langComments",
	"langDocs",
	"instructionBeforeSystem",
	"instructionAfterSystem",
	"instructionBeforeUser",
	"intentClassifierEffort",
	"intentClassifierEndpoint",
	"intentClassifierSystemoneModel",
	"skillRegistryDir",
];
const POOL_FIELDS = [
	"poolEconomy",
	"poolMechanical",
	"poolMain",
	"poolHard",
	"poolVision",
	"poolReview",
];
/** Watermark numbers with REAL bounds (host/config.js schema): rejected (not
 *  clamped) on write, defaulted on read — a negative-only check would let a 0
 *  ratio silently disable subagent tier scaling, and let an astronomic token
 *  budget (a fat-fingered or hostile write) wedge the tier math. The token cap
 *  is 10,000,000: every real model window is orders of magnitude smaller. This
 *  group MUST mirror the client page's WM_NUMBER_FIELDS: a field coerced here
 *  but never sent by the client fails every fenced write (and vice versa). */
const WM_BOUNDED_NUMBER_FIELDS = [
	{ field: "wmSoftTokens", min: 1000, max: 10000000, def: 80000 },
	{ field: "wmHardTokens", min: 2000, max: 10000000, def: 100000 },
	{ field: "wmForceTokens", min: 3000, max: 10000000, def: 200000 },
	{ field: "wmReadBudgetTokens", min: 200, max: 10000000, def: 3500 },
	{ field: "wmFoldReadCapTokens", min: 1000, max: 10000000, def: 20000 },
	{ field: "wmSubagentForceTokens", min: 0, max: 10000000, def: 0 },
	{ field: "wmSubagentWindowRatio", min: 0.1, max: 1, def: 0.75 },
	// Dynamic watermark knobs (guide §4.3) — mirror host/config.js bounds.
	{ field: "wmDynamicTurnsExpected", min: 1, max: 20, def: 3 },
	{ field: "wmDynamicLookback", min: 2, max: 50, def: 6 },
	{ field: "wmDynamicOutPerM", min: 0.1, max: 10000, def: 4 },
	{ field: "wmDynamicAmortization", min: 1, max: 100, def: 1.75 },
];
/** Trim numbers carry their own schema bounds (host/config.js), so a
 *  negative-only coercion is too loose — these validate against each
 *  field's declared min/max. This group
 *  MUST mirror the client page's TRIM_NUMBER_FIELDS: a field coerced here
 *  but never sent by the client fails every fenced write (and vice versa). */
const TRIM_NUMBER_FIELDS = [
	{ field: "trimGrowthTokens", min: 1000, max: Number.POSITIVE_INFINITY, def: 22500 },
	{ field: "trimIncrementTokens", min: 1000, max: Number.POSITIVE_INFINITY, def: 55000 },
	{ field: "trimPressurePercent", min: 5, max: 100, def: 45 },
	{ field: "trimEmergencyPercent", min: 5, max: 100, def: 90 },
	{ field: "trimAdvisoryPercent", min: 5, max: 100, def: 50 },
	{ field: "trimAdvisoryCriticalPercent", min: 5, max: 100, def: 80 },
	{ field: "trimAdvisoryRepeatMs", min: 5000, max: 3600000, def: 120000 },
	{ field: "trimWindowTokens", min: 0, max: Number.POSITIVE_INFINITY, def: 0 },
	{ field: "trimProtectedTail", min: 0, max: 100, def: 6 },
	{ field: "trimLadderT2Tokens", min: 1000, max: Number.POSITIVE_INFINITY, def: 8000 },
	{ field: "trimLadderT2MinBlocks", min: 2, max: 200, def: 3 },
	{ field: "trimLadderT3Tokens", min: 1000, max: Number.POSITIVE_INFINITY, def: 6000 },
	{ field: "trimLadderT3MinBlocks", min: 2, max: 200, def: 2 },
	{ field: "trimMaxFoldsPerHour", min: 1, max: 60, def: 30 },
	// §4.6 budget tier ratio — mirrors client.js TRIM_NUMBER_FIELDS.
	{ field: "compressBudgetRatio", min: 0.1, max: 0.9, def: 0.5 },
];
/** Memory numbers (mirrors host/config.js bounds and the client page's
 *  MEMORY_NUMBER_FIELDS; design: 2026-12-25-memory-design.md §4.4). */
const MEMORY_NUMBER_FIELDS = [
	{ field: "memoryInjectMax", min: 0, max: 50, def: 12 },
];
const BOOLEAN_FIELDS = [
	"wmAutoHandover",
	"wmSubagentCap",
	"wmDynamicEnabled",
	// P2 ③ cache-window adaptive (mirrors host/config.js wmCacheAdaptive).
	"wmCacheAdaptive",
	// Promoted config-only gray-release switches (2026-11-20): now on the
	// client settings page; defaults promoted to ON 2026-11-20 (maintainer
	// profile).
	"wmHandoffSplit",
	"costProfileEnabled",
	// The following six mirror the pool*Manual switches in host/config.js
	"poolEconomyManual",
	"poolMechanicalManual",
	"poolMainManual",
	"poolHardManual",
	"poolVisionManual",
	"poolReviewManual",
	// Teams switches (mirrors the teams* group in host/config.js)
	"teamsMode",
	"syncWhitelist",
	// Intent recognition (mirrors the intent* group in host/config.js).
	"intentEnabled",
	// Constraint recognition + skill annotations (mirrors the constraints
	// group in host/config.js).
	"constraintsEnabled",
	// Pool feedback loop (mirrors host/config.js poolFeedbackEnabled).
	"poolFeedbackEnabled",
	// Dispatch-result observability (mirrors host/config.js dispatchStatsEnabled).
	"dispatchStatsEnabled",
	// Per-lane differentiation advice (mirrors host/config.js
	// poolDifferentiationEnabled).
	"poolDifferentiationEnabled",
	// Edit-tool feedback watcher (mirrors host/config.js editFeedbackEnabled).
	"editFeedbackEnabled",
	// Context trim switches (mirrors the trim group in host/config.js).
	"trimEnabled",
	"trimLadderEnabled",
	// Promoted config-only gray-release gate (2026-11-20): now on the client
	// settings page; default promoted to ON 2026-11-20 (maintainer profile);
	// OFF keeps the fail-open semantics.
	"trimBudgetEnabled",
	"trimProtectTaskIntent",
	"trimCriticalRelief",
	"trimVerboseLog",
	"surfaceFold",
	// Memory switches (mirrors the memory group in host/config.js).
	"memoryEnabled",
	"memoryAgentWrite",
	// Project folders (mirrors projectFoldersEnabled in host/config.js).
	"projectFoldersEnabled",
];
/** Intent numbers carry their own schema bounds (config.js), so a
 *  negative-only coercion is too loose — these validate against each
 *  field's declared min/max. */
const INTENT_NUMBER_FIELDS = [
	{ field: "intentCacheTtlSeconds", min: 0, max: Number.POSITIVE_INFINITY, def: 300 },
	{ field: "intentSwitchConfidence", min: 0, max: 100, def: 80 },
	{ field: "intentTimeoutMs", min: 200, max: Number.POSITIVE_INFINITY, def: 60000 },
	{ field: "intentHistoryMessages", min: 1, max: 20, def: 6 },
	{ field: "intentHistoryMaxChars", min: 200, max: 20000, def: 1200 },
	{ field: "intentContextWindow", min: 1024, max: Number.POSITIVE_INFINITY, def: 250000 },
];
/** Every bounded number field, for the snapshot/coerce loops below.
 *  Declared after the per-group tables it spreads (const tables are in
 *  the temporal dead zone before their declaration). */
const ALL_BOUNDED_NUMBER_FIELDS = [
	...INTENT_NUMBER_FIELDS,
	...TRIM_NUMBER_FIELDS,
	...WM_BOUNDED_NUMBER_FIELDS,
	...MEMORY_NUMBER_FIELDS,
];
/** Intent classifier routes round-trip the "unset" {provider:"", model:""}
 *  pair, so they validate against the loosened cleanIntentRoute (both keys
 *  must be strings; either may be empty). */
const INTENT_ROUTE_FIELDS = ["intentClassifierRoute"];
/** Summary routes and the intent fallback route can carry an effort pin. */
const EFFORT_ROUTE_FIELDS = ["trimSideModel", "trimFoldFallbackModel", "intentFallbackRoute"];
/** Intent candidate list (route + optional effort/note per entry). */
const INTENT_CANDIDATE_FIELDS = ["intentCandidates"];

/** Per-pool effort-route lists (mirrors host/config.js pool*Efforts). */
const EFFORTS_FIELDS = [
	"poolEconomyEfforts",
	"poolMechanicalEfforts",
	"poolMainEfforts",
	"poolHardEfforts",
	"poolVisionEfforts",
	"poolReviewEfforts",
];
const ENUM_FIELDS = {
	uiLocale: ["auto", "en", "zh", "zh-TW", "ja", "ko", "de", "es", "fr", "it", "pt", "ru"],
	langScope: ["global", "project"],
	dispatchEnforce: ["off", "advice", "enforce"],
	wmDenyMode: ["cap", "deny"],
	wmNoFoldTiers: ["derive", "inherit"],
	intentClassifierKind: ["chat", "systemone"],
	trimMode: ["off", "advisory", "auto"],
};
/** Trim string fields (mirrors host/config.js strings). */
const TRIM_STRING_FIELDS = ["trimStateDir"];

/** JSON response helper. */
export function writeJson(res, status, payload) {
	const body = JSON.stringify(payload);
	res.writeHead(status, {
		"content-type": "application/json; charset=utf-8",
		"cache-control": "no-store",
	});
	res.end(body);
}

/** Read and parse one JSON request body (size-capped at 1 MiB). */
export function readJsonBody(req) {
	return new Promise((resolve, reject) => {
		const chunks = [];
		let size = 0;
		req.on("data", (chunk) => {
			size += chunk.length;
			if (size > 1024 * 1024) {
				reject(new Error("body too large"));
				req.destroy();
				return;
			}
			chunks.push(chunk);
		});
		req.on("end", () => {
			try {
				resolve(chunks.length === 0 ? {} : JSON.parse(Buffer.concat(chunks).toString("utf8")));
			} catch (error) {
				reject(new Error(`invalid JSON body: ${error?.message ?? error}`));
			}
		});
		req.on("error", reject);
	});
}

/** Whether a Host-header hostname names the local loopback authority. */
function isLoopbackHostname(hostname) {
	if (hostname === "localhost" || hostname === "[::1]") return true;
	if (!hostname || hostname.startsWith("[")) return false;
	const parts = hostname.split(".");
	return parts.length === 4 && parts.every((p) => /^\d+$/u.test(p)) && parts[0] === "127";
}

/** Whether the socket peer address is loopback. Absent (non-TCP transport,
 *  e.g. a unix-socket/IPC listener) passes — the Host/Origin header fence
 *  still applies. A PRESENT address must be loopback so a LAN or remote
 *  TCP peer can never ride a forged Host header through the fence. */
function isLoopbackRemoteAddress(request) {
	const raw = request.socket?.remoteAddress ?? request.connection?.remoteAddress;
	if (raw === undefined || raw === null || raw === "") return true;
	const host = raw.startsWith("::ffff:") ? raw.slice(7) : raw;
	if (host === "::1") return true;
	const parts = host.split(".");
	return parts.length === 4 && parts.every((p) => /^\d{1,3}$/u.test(p)) && parts[0] === "127";
}

/** Whether a state-changing request declares a JSON body. Same-origin
 *  fetches always do (client.js sets content-type on every POST); simple
 *  cross-origin form posts cannot — belt-and-braces under the
 *  Host/socket fence. */
function isJsonContentType(request) {
	const header = request.headers["content-type"];
	return typeof header === "string" && header.trim().toLowerCase().startsWith("application/json");
}

/** Whether this request comes from this machine's own browser page. */
export function isLoopbackRequest(request) {
	const host = request.headers?.host;
	if (typeof host !== "string" || host === "") return false;
	let hostUrl;
	try {
		hostUrl = new URL(`http://${host}`);
	} catch {
		return false;
	}
	if (!isLoopbackHostname(hostUrl.hostname)) return false;
	if (!isLoopbackRemoteAddress(request)) return false;
	if (request.headers["sec-fetch-site"] === "cross-site") return false;
	const origin = request.headers.origin;
	if (origin === undefined) return true;
	try {
		return new URL(origin).host === hostUrl.host;
	} catch {
		return false;
	}
}

/**
 * Whether this request may enter the plugin's host routes: loopback by
 * default, or a live paired-device cookie when remote-web-ui is loaded.
 * @param {import("@deepseek-ai/cordis").Context} ctx - host context.
 * @param {import("node:http").IncomingMessage} request - incoming request.
 */
export function isAllowed(ctx, request) {
	if (isLoopbackRequest(request)) return true;
	const pairing = typeof ctx.get === "function" ? ctx.get("remoteWebUiPairing", false) : undefined;
	return (
		pairing !== undefined &&
		pairing !== null &&
		typeof pairing.isPairedDevice === "function" &&
		pairing.isPairedDevice(request) === true
	);
}

/** Read one volatile settings field's raw value (live `.get()` reference;
 * undefined when the getter itself throws — same guard as teams.js's
 * readValue, kept on this GET-config hot path). */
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

/** Coerce one route candidate `{provider, model}` entry; null when invalid. */
function cleanRoute(entry) {
	if (entry === null || typeof entry !== "object") return null;
	const provider = typeof entry.provider === "string" ? entry.provider.trim() : "";
	const model = typeof entry.model === "string" ? entry.model.trim() : "";
	return provider !== "" && model !== "" ? { provider, model } : null;
}

/** Coerce one route candidate rank entry (tier optional). */
function cleanRank(entry) {
	const route = cleanRoute(entry);
	if (route === null) return null;
	const tier =
		entry.tier === undefined || entry.tier === null || entry.tier === ""
			? undefined
			: ["S", "A", "B", "C"].includes(entry.tier)
				? entry.tier
				: undefined;
	return tier === undefined ? route : { ...route, tier };
}

/** Coerce one effort candidate `{provider, model, effort}` entry; null when invalid. */
function cleanEffortEntry(entry) {
	if (entry === null || typeof entry !== "object") return null;
	const provider = typeof entry.provider === "string" ? entry.provider.trim() : "";
	const model = typeof entry.model === "string" ? entry.model.trim() : "";
	const effort = typeof entry.effort === "string" ? entry.effort.trim() : "";
	return provider !== "" && model !== "" && effort !== "" ? { provider, model, effort } : null;
}

/** Coerce one intent route reference: both keys must be strings and either
 *  may be empty (the round-tripped "unset" pair) — non-empty values trim.
 *  null for any other shape. */
function cleanIntentRoute(entry) {
	if (entry === null || typeof entry !== "object") return null;
	const provider = typeof entry.provider === "string" ? entry.provider.trim() : null;
	const model = typeof entry.model === "string" ? entry.model.trim() : null;
	return provider === null || model === null ? null : { provider, model };
	}

/** Coerce one route that may carry an optional reasoning-effort pin. */
function cleanEffortRoute(entry) {
	const route = cleanIntentRoute(entry);
	if (route === null) return null;
	const effort = typeof entry.effort === "string" ? entry.effort.trim() : "";
	if (effort !== "") route.effort = effort;
	return route;
}

/** Coerce one intent candidate: provider/model must be non-empty; effort/note
 *  ride along as trimmed strings when non-empty, otherwise are omitted
 *  (mirrors client.js's sanitizeIntentCandidate). */
function cleanIntentCandidate(entry) {
	if (entry === null || typeof entry !== "object") return null;
	const id = typeof entry.id === "string" ? entry.id.trim() : "";
	const provider = typeof entry.provider === "string" ? entry.provider.trim() : "";
	const model = typeof entry.model === "string" ? entry.model.trim() : "";
	const effort = typeof entry.effort === "string" ? entry.effort.trim() : "";
	const note = typeof entry.note === "string" ? entry.note.trim() : "";
	const preset = INTENT_PRESETS.find((row) => row.id === id) ?? null;
	// Empty routes are legal ONLY for identified rows (a preset waiting for
	// its model, or a half-edited custom row); anonymous empty junk is data
	// noise and dropped.
	if (preset === null && id === "" && provider === "" && model === "" && effort === "" && note === "") return null;
	if (preset !== null) {
		// Defense in depth: whatever the client echoes back, a preset row's
		// note stays the code value and the row keeps its identity.
		const candidate = { id: preset.id, preset: true, enabled: entry.enabled !== false, provider, model, note: preset.note };
		if (effort !== "") candidate.effort = effort;
		return candidate;
	}
	const candidate = { id, preset: false, enabled: entry.enabled !== false, provider, model, note };
	if (effort !== "") candidate.effort = effort;
	return candidate;
}

/** Snapshot the plugin's live volatile config into plain JSON values. */
export function snapshotOf(config) {
	const values = {};
	for (const field of STRING_FIELDS) values[field] = String(rawOf(config?.[field]) ?? "");
	for (const field of TRIM_STRING_FIELDS) values[field] = String(rawOf(config?.[field]) ?? "");
	for (const field of POOL_FIELDS)
		values[field] = Array.isArray(rawOf(config?.[field]))
			? rawOf(config[field]).map(cleanRoute).filter(Boolean)
			: [];
	const rank = rawOf(config?.modelRank);
	values.modelRank = Array.isArray(rank) ? rank.map(cleanRank).filter(Boolean) : [];
	for (const field of EFFORTS_FIELDS)
		values[field] = Array.isArray(rawOf(config?.[field]))
			? rawOf(config[field]).map(cleanEffortEntry).filter(Boolean)
			: [];
	for (const field of INTENT_ROUTE_FIELDS) values[field] = cleanIntentRoute(rawOf(config?.[field])) ?? { provider: "", model: "" };
	for (const field of EFFORT_ROUTE_FIELDS) values[field] = cleanEffortRoute(rawOf(config?.[field])) ?? { provider: "", model: "" };
	for (const field of INTENT_CANDIDATE_FIELDS)
		values[field] = mergeIntentCandidates(rawOf(config?.[field]));
	values.intentClassifierKind = ENUM_FIELDS.intentClassifierKind.includes(rawOf(config?.intentClassifierKind))
		? rawOf(config.intentClassifierKind)
		: "chat";
	values.uiLocale = ENUM_FIELDS.uiLocale.includes(rawOf(config?.uiLocale)) ? rawOf(config.uiLocale) : "auto";
	values.langScope = ENUM_FIELDS.langScope.includes(rawOf(config?.langScope)) ? rawOf(config.langScope) : "global";
	values.dispatchEnforce = ENUM_FIELDS.dispatchEnforce.includes(rawOf(config?.dispatchEnforce))
		? rawOf(config.dispatchEnforce)
		: "advice";
	values.trimMode = ENUM_FIELDS.trimMode.includes(rawOf(config?.trimMode)) ? rawOf(config.trimMode) : "auto";
	for (const { field, def } of ALL_BOUNDED_NUMBER_FIELDS) {
		const raw = Number(rawOf(config?.[field]));
		values[field] = Number.isFinite(raw) ? raw : def;
	}
	values.wmDenyMode = ENUM_FIELDS.wmDenyMode.includes(rawOf(config?.wmDenyMode))
		? rawOf(config.wmDenyMode)
		: "cap";
	values.wmNoFoldTiers = ENUM_FIELDS.wmNoFoldTiers.includes(rawOf(config?.wmNoFoldTiers))
		? rawOf(config.wmNoFoldTiers)
		: "derive";
	for (const field of BOOLEAN_FIELDS) values[field] = Boolean(rawOf(config?.[field]));
	return values;
}

/** The whitelistSync status for config responses: null unless syncWhitelist
 *  is ON (an INDEPENDENT switch — teamsMode is not required), else the teams
 *  layer's last replace-sync outcome ({ ok, count, at, error? } — itself
 *  null before the first sync). */
function whitelistSyncOf(config) {
	if (rawOf(config?.syncWhitelist) !== true) return null;
	return teamsSyncSnapshot();
}

/** Coerce and validate a client-submitted values object; null when invalid. */
/** Validate+normalize an incoming settings payload; exported so the
 *  smoke suite can exercise the PUT-fence round-trip invariant. */
/** Strict numeric coercion for client-submitted settings. Only finite
 *  JSON numbers and plain decimal strings coerce; "", booleans, null,
 *  and hex/other-radix strings become NaN (rejected by the callers'
 *  Number.isFinite check) instead of silently becoming 0/1/16. */
function strictNumberOf(value) {
	if (typeof value === "number") return Number.isFinite(value) ? value : Number.NaN;
	if (typeof value === "string") {
		const trimmed = value.trim();
		if (trimmed === "" || /^[+-]?0[xXbBoO]/u.test(trimmed) || !/^[+-]?\d+(\.\d+)?$/u.test(trimmed)) return Number.NaN;
		return Number(trimmed);
	}
	return Number.NaN;
}

export function coerceValues(input) {
	if (input === null || typeof input !== "object" || Array.isArray(input)) return null;
	const values = {};
	for (const field of STRING_FIELDS) {
		if (typeof input[field] !== "string") return null;
		values[field] = input[field];
	}
	for (const field of POOL_FIELDS) {
		if (!Array.isArray(input[field])) return null;
		const routes = input[field].map(cleanRoute);
		if (routes.some((route) => route === null)) return null;
		values[field] = routes;
	}
	if (!Array.isArray(input.modelRank)) return null;
	const rank = input.modelRank.map(cleanRank);
	if (rank.some((entry) => entry === null)) return null;
	values.modelRank = rank;
	for (const field of EFFORTS_FIELDS) {
		if (!Array.isArray(input[field])) return null;
		const efforts = input[field].map(cleanEffortEntry);
		if (efforts.some((entry) => entry === null)) return null;
		values[field] = efforts;
	}
	for (const field of INTENT_ROUTE_FIELDS) {
		const route = cleanIntentRoute(input[field]);
		if (route === null) return null;
		values[field] = route;
	}
	for (const field of EFFORT_ROUTE_FIELDS) {
		const route = cleanEffortRoute(input[field]);
		if (route === null) return null;
		values[field] = route;
	}
	for (const field of INTENT_CANDIDATE_FIELDS) {
		if (!Array.isArray(input[field])) return null;
		const candidates = input[field].map(cleanIntentCandidate);
		if (candidates.some((entry) => entry === null)) return null;
		values[field] = candidates;
	}
	if (!ENUM_FIELDS.intentClassifierKind.includes(input.intentClassifierKind)) return null;
	values.intentClassifierKind = input.intentClassifierKind;
	if (!ENUM_FIELDS.uiLocale.includes(input.uiLocale)) return null;
	values.uiLocale = input.uiLocale;
	if (!ENUM_FIELDS.langScope.includes(input.langScope)) return null;
	values.langScope = input.langScope;
	if (!ENUM_FIELDS.dispatchEnforce.includes(input.dispatchEnforce)) return null;
	values.dispatchEnforce = input.dispatchEnforce;
	if (!ENUM_FIELDS.trimMode.includes(input.trimMode)) return null;
	values.trimMode = input.trimMode;
	for (const field of TRIM_STRING_FIELDS) {
		if (typeof input[field] !== "string") return null;
		values[field] = input[field];
	}
	for (const { field, min, max } of ALL_BOUNDED_NUMBER_FIELDS) {
		const raw = strictNumberOf(input[field]);
		if (!Number.isFinite(raw) || raw < min || raw > max) return null;
		values[field] = raw;
	}
	if (!ENUM_FIELDS.wmDenyMode.includes(input.wmDenyMode)) return null;
	values.wmDenyMode = input.wmDenyMode;
	if (!ENUM_FIELDS.wmNoFoldTiers.includes(input.wmNoFoldTiers)) return null;
	values.wmNoFoldTiers = input.wmNoFoldTiers;
	for (const field of BOOLEAN_FIELDS) {
		if (typeof input[field] !== "boolean") return null;
		values[field] = input[field];
	}
	return values;
}

/** Stable JSON text: object keys sorted at every depth. snapshotOf and
 *  coerceValues build the same fields in DIFFERENT insertion orders
 *  (e.g. trimStateDir sits 7th in a snapshot but near the tail after
 *  coercion), so a raw stringify compared key order, not content —
 *  every fenced save 409'd ("settings changed elsewhere") even with no
 *  intervening writer (2026-11-07 settings-save bug). */
function canonicalJson(value) {
	if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
	if (value !== null && typeof value === "object")
		return `{${Object.keys(value)
			.sort()
			.map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`)
			.join(",")}}`;
	return JSON.stringify(value) ?? "undefined";
}

/** Deep-equal on the plain-JSON value shapes this module exchanges;
 *  key-order insensitive (see canonicalJson). Exported for the smoke
 *  suite alongside coerceValues — the fence predicate IS the contract. */
export function sameValues(a, b) {
	return canonicalJson(a) === canonicalJson(b);
}

/** Whether a controller answer carries the catalog wire shape the client
 *  indexes (`groups` is an array). Anything else defers to the next source
 *  instead of surfacing as an empty catalog. */
function isCatalog(value) {
	return value !== null && typeof value === "object" && Array.isArray(value.groups);
}

/** Reasoning options for one model in the catalog wire shape, or {} when the
 *  registry exposes none or cannot resolve the model (the model then stays
 *  listed, just without effort options). */
async function reasoningOf(llm, provider, model) {
	if (typeof llm.resolveModelInfo !== "function") return {};
	let resolved;
	try {
		resolved = await llm.resolveModelInfo(provider, model);
	} catch {
		return {};
	}
	const source = resolved?.reasoning;
	if (source === null || typeof source !== "object") return {};
	const efforts = (Array.isArray(source.efforts) ? source.efforts : [])
		.filter((effort) => typeof effort?.id === "string")
		.map((effort) => ({
			id: effort.id,
			name: typeof effort.name === "string" ? effort.name : effort.id,
			...effort.description === undefined ? {} : { description: effort.description },
		}));
	return {
		reasoning: {
			efforts,
			...source.defaultEffort === undefined ? {} : { defaultEffort: source.defaultEffort },
		},
	};
}

/** Build the catalog straight from the LLM registry — the same calls the
 *  host controllers make — for profiles that mount neither controller.
 *  Provider info carries no model list, so every provider is listed on its
 *  own; one provider's listing failure becomes a `failures` row and never a
 *  failed catalog. Emits the canonical wire shape: `{ groups: [{ id, name,
 *  models: [{ id, name, reasoning? }] }], failures: [{ id, name, message }] }`
 *  (groups without models are dropped). */
async function catalogFromRegistry(llm) {
	if (typeof llm.listModels !== "function") return { groups: [], failures: [] };
	const providers = await llm.listProviders();
	const items = await Promise.all(
		(Array.isArray(providers) ? providers : []).map(async (provider) => {
			const id = provider?.id;
			if (typeof id !== "string" || id === "") return null;
			const name = typeof provider?.name === "string" && provider.name !== "" ? provider.name : id;
			try {
				const models = await llm.listModels(id);
				const entries = [];
				for (const model of Array.isArray(models) ? models : []) {
					if (typeof model?.id !== "string") continue;
					entries.push({
						id: model.id,
						name: typeof model.name === "string" && model.name !== "" ? model.name : model.id,
						...model.description === undefined ? {} : { description: model.description },
						...(await reasoningOf(llm, id, model.id)),
					});
				}
				return { kind: "group", group: { id, name, models: entries } };
			} catch (error) {
				return {
					kind: "failure",
					failure: { id, name, message: error instanceof Error ? error.message : String(error) },
				};
			}
		}),
	);
	const groups = [];
	const failures = [];
	for (const item of items) {
		if (item === null) continue;
		if (item.kind === "group") {
			if (item.group.models.length > 0) groups.push(item.group);
		} else failures.push(item.failure);
	}
	return { routableProviders: groups.map((group) => group.id), groups, failures };
}

/** Enumerate the model catalog. Sources, in order: the settings controller's
 *  `modelController` (DSH >= 0.3.0-rc: the catalog moved there from
 *  `sessionController.modelCatalog` under the `models` namespace), the
 *  pre-0.3.0-rc `sessionController`, and finally the LLM registry itself. A
 *  source that is absent, throws, or answers a non-catalog shape never ends
 *  the search: an unreadable controller must not surface to the settings page
 *  as "no provider advertises a model". */
async function modelCatalogOf(ctx) {
	const service = (name) => (typeof ctx.get === "function" ? ctx.get(name, false) : undefined);
	for (const [name, method] of [
		["modelController", "catalog"],
		["sessionController", "modelCatalog"],
	]) {
		const controller = service(name);
		if (controller === undefined || typeof controller[method] !== "function") continue;
		try {
			const catalog = await controller[method]();
			if (isCatalog(catalog)) return catalog;
		} catch (error) {
			ctx.logger?.warn?.(`dsh-switchman: ${name}.${method} unreadable: ${error?.message ?? error}`);
		}
	}
	const llm = service("llm");
	if (llm !== undefined && typeof llm.listProviders === "function") {
		try {
			return await catalogFromRegistry(llm);
		} catch (error) {
			ctx.logger?.warn?.(`dsh-switchman: llm provider listing failed: ${error?.message ?? error}`);
		}
	}
	return { groups: [], failures: [] };
}

/**
 * Build the /api/dsh-switchman route family (exact paths).
 *
 * Every route declares `auth: "required"`: the host admits the caller
 * (Connection source policy and credentials through `webserver/authorize`)
 * before the handler runs. DSH already defaults registrations to
 * `required`; declaring it keeps the access check visible at the
 * registration site whatever the default becomes. The loopback fence in
 * `isAllowed` stays as defense in depth.
 * @param {import("@deepseek-ai/cordis").Context} ctx - host plugin context.
 * @param {object} config - this plugin's live volatile config.
 * @returns {Array<{kind: "exact", path: string, handler: Function, auth: "required"}>}
 *          routes for ctx.webServer.register.
 */
export function makeRoutes(ctx, config) {
	return makeRouteHandlers(ctx, config).map((route) => ({ auth: "required", ...route }));
}

/** The route handlers themselves; `makeRoutes` attaches the admission rule. */
function makeRouteHandlers(ctx, config) {
	/** Guard helper: fence + method check. */
	const guard = (req, res, method) => {
		if (!isAllowed(ctx, req)) {
			writeJson(res, 403, { error: "forbidden: loopback-only" });
			return false;
		}
		if (req.method !== method) {
			writeJson(res, 405, { error: `method not allowed: ${req.method}` });
			return false;
		}
		return true;
	};

	return [
		{
			kind: "exact",
			path: ROUTES.health,
			handler: async (req, res) => {
				if (!guard(req, res, "GET")) return;
				writeJson(res, 200, { ok: true, ns: NS });
			},
		},
		{
			kind: "exact",
			path: ROUTES.config,
			handler: async (req, res) => {
				if (!isAllowed(ctx, req)) {
					writeJson(res, 403, { error: "forbidden: loopback-only" });
					return;
				}
				if (req.method === "GET") {
					// Clean-context retry pump: HTTP handlers never run inside an
					// HMR transaction, so an orchestration deferred by the nested
					// rejection re-runs here (no-op when nothing is pending).
					pumpTeamsOrchestration(ctx, config);
					writeJson(res, 200, { values: snapshotOf(config), whitelistSync: whitelistSyncOf(config), teamsBundle: teamsBundleState() });
					return;
				}
				if (req.method !== "POST") {
					writeJson(res, 405, { error: `method not allowed: ${req.method}` });
					return;
				}
					if (!isJsonContentType(req)) {
						writeJson(res, 415, { error: "unsupported media type: content-type must be application/json" });
						return;
					}
				let body;
				try {
					body = await readJsonBody(req);
				} catch (error) {
					writeJson(res, 400, { error: error?.message ?? String(error) });
					return;
				}
				const values = coerceValues(body?.values);
				if (values === null) {
					writeJson(res, 400, { error: "invalid values payload" });
					return;
				}
				// Optimistic-concurrency fence: when the client submits the
				// snapshot it loaded (`expected`), require it to still match.
				const current = snapshotOf(config);
				if (body?.expected === undefined || body?.expected === null) {
					writeJson(res, 400, { error: "missing expected snapshot: the optimistic-concurrency fence is required — send the values snapshot you loaded" });
					return;
				}
				if (body.expected !== undefined) {
					const expected = coerceValues(body.expected);
					// Compare candidate rows through the idempotent merge on
					// BOTH sides: the snapshot carries derived labels and the
					// coerce path strips them, so a raw stringify would never
					// match once presets exist (PHANTOM 409 on every save).
					const fenceSame =
						expected !== null &&
						sameValues(
							{ ...expected, intentCandidates: mergeIntentCandidates(expected.intentCandidates) },
							{ ...current, intentCandidates: mergeIntentCandidates(current.intentCandidates) },
						);
					if (!fenceSame) {
						writeJson(res, 409, { error: "conflict: settings changed since load", values: current });
						return;
					}
				}
				try {
					await ctx.settings.update(NS, values);
				} catch (error) {
					ctx.logger.warn(`dsh-switchman: settings write failed: ${error?.message ?? error}`);
					writeJson(res, 500, { error: error?.message ?? String(error) });
					return;
				}
				// Teams orchestration hook (fire-and-forget: the teams layer defers
				// the real work to a setImmediate turn, so the bundle enable +
				// optional whitelist replace-sync never block this response; a
				// nested-HMR rejection is retried from the next clean trigger —
				// see host/teams.js). Runs when EITHER switch is on (they are
				// independent); each half gates itself inside the orchestration.
				scheduleTeamsOrchestration(ctx, config);
				writeJson(res, 200, { values: snapshotOf(config), whitelistSync: whitelistSyncOf(config), teamsBundle: teamsBundleState() });
			},
		},
		{
			kind: "exact",
			path: ROUTES.models,
			handler: async (req, res) => {
				if (!guard(req, res, "GET")) return;
				try {
					writeJson(res, 200, await modelCatalogOf(ctx));
				} catch (error) {
					ctx.logger.warn(`dsh-switchman: model catalog failed: ${error?.message ?? error}`);
					writeJson(res, 500, { error: error?.message ?? String(error) });
				}
			},
		},
		{
			kind: "exact",
			path: ROUTES.authorized,
			handler: async (req, res) => {
				if (!guard(req, res, "GET")) return;
				try {
					const snapshot = authorizedChildRoutes(ctx);
					writeJson(
						res,
						200,
						snapshot === null
							? { enabled: null, routes: null }
							: { enabled: snapshot.enabled, routes: snapshot.routes },
					);
				} catch (error) {
					ctx.logger.warn(`dsh-switchman: authorized-models read failed: ${error?.message ?? error}`);
					writeJson(res, 500, { error: error?.message ?? String(error) });
				}
			},
		},
		{
			kind: "exact",
			path: ROUTES.handoverState,
			handler: async (req, res) => {
				if (!guard(req, res, "GET")) return;
				// Read-only live registry: the client badge polls this during
				// the otherwise-silent handover window ({count, handovers}),
				// so the GUI shows an animated "handover in progress" cue.
				const handovers = handoverSnapshot();
				writeJson(res, 200, { count: handovers.length, handovers });
			},
		},
		{
			kind: "exact",
			path: ROUTES.visionState,
			handler: async (req, res) => {
				if (!guard(req, res, "GET")) return;
				pumpTeamsOrchestration(ctx, config); // clean-context retry pump (see GET config)
				try {
					// Optional `session` query parameter (a child session id):
					// judge image capability against THAT session's model
					// instead of the root's (the root verdict misreported for
					// children on a different route). A missing or unknown
					// session falls back to the root verdict.
					const session = new URL(req.url ?? "/", "http://localhost").searchParams.get("session");
					writeJson(res, 200, await visionStateOf(ctx, config, typeof session === "string" && session !== "" ? session : null));
				} catch (error) {
					ctx.logger.warn(`dsh-switchman: vision-state read failed: ${error?.message ?? error}`);
					writeJson(res, 500, { error: error?.message ?? String(error) });
				}
			},
		},
		{
			kind: "exact",
			path: ROUTES.intentState,
			handler: async (req, res) => {
				if (!guard(req, res, "GET")) return;
				pumpTeamsOrchestration(ctx, config); // clean-context retry pump (see GET config)
				try {
					// Optional `session` query parameter (a child session id):
					// report THAT session's auto-selection and pinned decision;
					// a missing session reports enabled/configured/candidates
					// with autoSelected=false.
					const session = new URL(req.url ?? "/", "http://localhost").searchParams.get("session");
					writeJson(res, 200, await intentStateOf(ctx, config, typeof session === "string" && session !== "" ? session : null));
				} catch (error) {
					ctx.logger.warn(`dsh-switchman: intent-state read failed: ${error?.message ?? error}`);
					writeJson(res, 500, { error: error?.message ?? String(error) });
				}
			},
		},
		{
			kind: "exact",
			path: ROUTES.intentEvents,
			handler: async (req, res) => {
				if (!guard(req, res, "GET")) return;
				// Long-poll (Host→Client push for the dock chip). The client
				// passes the seq it has already rendered; the route holds the
				// response open until a decision commits, intent-reset clears
				// the session, or the hold times out — then answers with the
				// current seq. The client re-reads intent-state whenever the
				// seq moved. Holding a Node response open is the same trust
				// model as every other route: `guard` ran above.
				const url = new URL(req.url ?? "/", "http://localhost");
				const session = url.searchParams.get("session");
				if (typeof session !== "string" || session === "") {
					writeJson(res, 400, { error: "missing session" });
					return;
				}
				const rawAfter = url.searchParams.get("after");
				const after = rawAfter === null ? 0 : Number(rawAfter);
				if (!Number.isFinite(after)) {
					writeJson(res, 400, { error: "invalid after" });
					return;
				}
				// Hold at most ~25s: under every browser/proxy idle timeout,
				// and the client re-arms immediately, so the channel stays
				// continuous while the chip is mounted.
				// `hold` (ms) lets tests shorten the hold; clamped to [0, 25s].
				const rawHold = url.searchParams.get("hold");
				const timeoutMs = rawHold === null ? 25_000 : Math.min(25_000, Math.max(0, Number(rawHold) || 0));
				// A disconnected browser (tab closed, route change) must not
				// leave the waiter parked until the hold expires.
				const abort = new AbortController();
				const onClose = () => abort.abort();
				req.on("close", onClose);
				res.on("close", onClose);
				try {
					const seq = await waitForIntentEvent(session, Math.max(0, Math.floor(after)), { timeoutMs, signal: abort.signal });
					if (!res.writableEnded) writeJson(res, 200, { seq });
				} catch (error) {
					ctx.logger.warn(`dsh-switchman: intent-events wait failed: ${error?.message ?? error}`);
					if (!res.writableEnded) writeJson(res, 500, { error: error?.message ?? String(error) });
				} finally {
					req.off("close", onClose);
					res.off("close", onClose);
				}
			},
		},
		{
			kind: "exact",
			path: ROUTES.trimPressure,
			handler: async (req, res) => {
				if (!guard(req, res, "GET")) return;
				try {
					// Optional `session` query parameter: the dock chip is
					// session-scoped; a missing session id reports available=false
					// (never another conversation's pressure).
					const session = new URL(req.url ?? "/", "http://localhost").searchParams.get("session");
					writeJson(res, 200, trimPressureSnapshotOf(typeof session === "string" && session !== "" ? session : ""));
				} catch (error) {
					ctx.logger.warn(`dsh-switchman: trim-pressure read failed: ${error?.message ?? error}`);
					writeJson(res, 500, { error: error?.message ?? String(error) });
				}
			},
		},
		{
			kind: "exact",
			path: ROUTES.intentReset,
			handler: async (req, res) => {
				if (!guard(req, res, "POST")) return;
					if (!isJsonContentType(req)) {
						writeJson(res, 415, { error: "unsupported media type: content-type must be application/json" });
						return;
					}
				let body;
				try {
					body = await readJsonBody(req);
				} catch (error) {
					writeJson(res, 400, { error: error?.message ?? String(error) });
					return;
				}
				const session = typeof body?.session === "string" ? body.session : "";
				if (session === "") {
					writeJson(res, 400, { error: "missing session" });
					return;
				}
				clearSessionState(session);
				writeJson(res, 200, { ok: true });
			},
		},
		{
			kind: "exact",
			path: ROUTES.uiLocale,
			handler: async (req, res) => {
				if (!guard(req, res, "POST")) return;
					if (!isJsonContentType(req)) {
						writeJson(res, 415, { error: "unsupported media type: content-type must be application/json" });
						return;
					}
				let body;
				try {
					body = await readJsonBody(req);
				} catch (error) {
					writeJson(res, 400, { error: error?.message ?? String(error) });
					return;
				}
				setReportedUiLocale(body?.locale);
				writeJson(res, 200, { ok: true, locale: reportedUiLocale() });
			},
		},
		// MCP sheet (see host/mcp.js). GET is answered with
		// `available: false` instead of 503 when the profile has no
		// mcp-manager, so the tab can render an explanation.
		{
			kind: "exact",
			path: ROUTES.mcp,
			handler: async (req, res) => {
				if (!isAllowed(ctx, req)) {
					writeJson(res, 403, { error: "forbidden: loopback-only" });
					return;
				}
				if (req.method === "GET") {
					const sheet = readMcpSheet(ctx);
					writeJson(res, 200, sheet.available ? { available: true, servers: sheet.servers, views: sheet.views } : { available: false, reason: sheet.reason });
					return;
				}
				if (!guard(req, res, "POST")) return;
				const body = await readSheetBody(req, res);
				if (body === undefined) return;
				try {
					writeJson(res, 200, await saveMcpSheet(ctx, body));
				} catch (error) {
					writeSheetError(ctx, res, error);
				}
			},
		},
		{
			kind: "exact",
			path: ROUTES.mcpStatus,
			handler: async (req, res) => {
				if (!guard(req, res, "GET")) return;
				const sheet = readMcpSheet(ctx);
				writeJson(res, 200, sheet.available ? { available: true, views: sheet.views } : { available: false, reason: sheet.reason });
			},
		},
		{
			kind: "exact",
			path: ROUTES.mcpProbe,
			handler: async (req, res) => {
				if (!guard(req, res, "POST")) return;
				const body = await readSheetBody(req, res);
				if (body === undefined) return;
				// A probe holds the connection for up to its timeout; when the
				// page goes away, abort instead of leaving it to time out.
				const controller = new AbortController();
				res.on("close", () => {
					if (!res.writableEnded) controller.abort();
				});
				try {
					writeJson(res, 200, { result: await probeMcpServer(ctx, body, controller.signal) });
				} catch (error) {
					writeSheetError(ctx, res, error);
				}
			},
		},
		{
			kind: "exact",
			path: ROUTES.mcpRestart,
			handler: async (req, res) => {
				if (!guard(req, res, "POST")) return;
				const body = await readSheetBody(req, res);
				if (body === undefined) return;
				try {
					writeJson(res, 200, await restartMcpServer(ctx, body));
				} catch (error) {
					writeSheetError(ctx, res, error);
				}
			},
		},
		// MCP inventory (see host/mcp.js). GET answers `available: false`
		// like the sheet route; each write answers with the fresh inventory.
		{
			kind: "exact",
			path: ROUTES.mcpInventory,
			handler: async (req, res) => {
				if (!guard(req, res, "GET")) return;
				writeJson(res, 200, inventoryViewOf(ctx));
			},
		},
		{
			kind: "exact",
			path: ROUTES.mcpUpdate,
			handler: async (req, res) => {
				if (!guard(req, res, "POST")) return;
				const body = await readSheetBody(req, res);
				if (body === undefined) return;
				try {
					writeJson(res, 200, await updateMcpServer(ctx, body));
				} catch (error) {
					writeSheetError(ctx, res, error);
				}
			},
		},
		{
			kind: "exact",
			path: ROUTES.mcpDelete,
			handler: async (req, res) => {
				if (!guard(req, res, "POST")) return;
				const body = await readSheetBody(req, res);
				if (body === undefined) return;
				try {
					writeJson(res, 200, await deleteMcpServer(ctx, body));
				} catch (error) {
					writeSheetError(ctx, res, error);
				}
			},
		},
		{
			kind: "exact",
			path: ROUTES.mcpToggle,
			handler: async (req, res) => {
				if (!guard(req, res, "POST")) return;
				const body = await readSheetBody(req, res);
				if (body === undefined) return;
				try {
					writeJson(res, 200, await toggleMcpServer(ctx, body));
				} catch (error) {
					writeSheetError(ctx, res, error);
				}
			},
		},
		// Skills sheet (see host/skills.js). GET answers `available: false`
		// like the MCP sheet; each write answers with the fresh sheet. The
		// optional `cwd` body field mirrors the GET query of the same name.
		{
			kind: "exact",
			path: ROUTES.skills,
			handler: async (req, res) => {
				if (!guard(req, res, "GET")) return;
				const cwd = new URL(req.url ?? "/", "http://localhost").searchParams.get("cwd") ?? undefined;
				try {
					writeJson(res, 200, await readSkillSheet(ctx, config, cwd));
				} catch (error) {
					writeSheetError(ctx, res, error);
				}
			},
		},
		...[
			[ROUTES.skillsToggle, toggleSkill],
			[ROUTES.skillsCreate, createSkill],
			[ROUTES.skillsUpdate, updateSkill],
			[ROUTES.skillsDelete, deleteSkill],
		].map(([path, run]) => ({
			kind: "exact",
			path,
			handler: async (req, res) => {
				if (!guard(req, res, "POST")) return;
				const body = await readSheetBody(req, res);
				if (body === undefined) return;
				try {
					writeJson(res, 200, await run(ctx, config, body, typeof body?.cwd === "string" ? body.cwd : undefined));
				} catch (error) {
					writeSheetError(ctx, res, error);
				}
			},
		})),
	];
}

/**
 * Read a JSON body for the MCP sheet routes; answers the error itself and
 * returns `undefined` when the request cannot be processed.
 * @param {import("node:http").IncomingMessage} req - the request.
 * @param {import("node:http").ServerResponse} res - the response.
 * @returns {Promise<object | undefined>} the parsed body, or undefined.
 */
export async function readSheetBody(req, res) {
	if (!isJsonContentType(req)) {
		writeJson(res, 415, { error: "unsupported media type: content-type must be application/json" });
		return undefined;
	}
	try {
		return await readJsonBody(req);
	} catch (error) {
		writeJson(res, 400, { error: error?.message ?? String(error) });
		return undefined;
	}
}

/**
 * Answer a failed sheet operation: McpSheetError and SkillsSheetError carry
 * their own status and optional payload; anything else is an unexpected host
 * failure (500).
 * @param {import("@deepseek-ai/cordis").Context} ctx - host plugin context.
 * @param {import("node:http").ServerResponse} res - the response.
 * @param {unknown} error - the thrown value.
 */
function writeSheetError(ctx, res, error) {
	if (error instanceof McpSheetError || error instanceof SkillsSheetError) {
		writeJson(res, error.status, { error: error.message, ...error.extra });
		return;
	}
	ctx.logger.warn(`dsh-switchman: sheet request failed: ${error?.message ?? error}`);
	writeJson(res, 500, { error: error?.message ?? String(error) });
}

/**
 * Mount the route family on the webServer (disposable through ctx.effect).
 * @param {import("@deepseek-ai/cordis").Context} ctx - host plugin context.
 * @param {object} config - this plugin's live volatile config.
 */
export function applyRoutes(ctx, config) {
	const routes = makeRoutes(ctx, config);
	ctx.effect(() => {
		const disposers = routes.map((route) => ctx.webServer.register(route));
		return () => {
			for (const dispose of disposers) dispose();
		};
	}, "dsh-switchman: client routes");
}
