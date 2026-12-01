/** dsh-switchman intent-routing layer: the "auto" pseudo-model.
 *
 * Adds a `dsh-switchman-auto/auto` entry to the native model catalog (via
 * `ctx.llm.registerAdapter`) so the composer dropdown offers an "Auto" route,
 * and routes that pseudo route onto a real model per request: the adapter's
 * own stream is THE routing point — it classifies the recent conversation
 * against the configured candidate list with a small classifier model,
 * advances the per-session state machine, and forwards to the decided route.
 * (The host's agent/request waterfall cannot do this: it throws when a
 * listener proposes provider/model different from the selection fixed at
 * step preparation, and its result is structuredClone'd — spreading this
 * plugin's volatile config into the return value crashed requests with
 * "() => current could not be cloned".) The switch is silent (no
 * `[model changed]` notice, no cache-breaking session mutation); retries
 * re-dispatching the same options object pin to the decided route via a
 * WeakMap; every model call within one user message reuses that message's
 * decision — the turn pin keys on the newest user/message event id, because
 * GenerateOptions carries no turn number (the abandoned waterfall did);
 * a provider prompt-cache window keeps the current model while the
 * classifier's confidence stays below the switch threshold (design:
 * docs/requirements-and-design/2026-10-25-intent-routing-design.md — field names/protocol/state machine
 * are frozen there).
 *
 * Fail-open everywhere: a missing service, an unconfigured classifier, a
 * timeout/abort, or an unparseable verdict degrades to the fallback chain
 * (pinned → previous routed route → intentFallbackRoute → first candidate);
 * with nothing routable at all the stream throws an explicit error telling
 * the user to pick a concrete model. All services are reached
 * through defensive `ctx.get` reads — a deployment without the `llm` service
 * leaves the layer a warn-once no-op (documented runtime precondition, same
 * as index.js's inject note for sessionQuery/pluginManager). The classifier's
 * own call is a session-title-llm-style auxiliary request (real provider ≠
 * AUTO_PROVIDER → cannot re-enter this adapter), with
 * a local AbortController+setTimeout deadline instead of the
 * @deepseek-ai/dsh-timeout dependency (this bundle adds no dependencies).
 */

import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { effectiveIntentCandidates, mergeIntentCandidates } from "./intent-presets.js";
import { sessionModelSelectionOf } from "./subagent-model.js";
import { cleanClassifierConstraints, recordClassifierConstraints } from "./constraints.js";

/** Pseudo provider id (must match client.js and the design contract). */
export const AUTO_PROVIDER = "dsh-switchman-auto";

/** Pseudo model id under AUTO_PROVIDER. */
export const AUTO_MODEL = "auto";

// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------
// Volatile settings readers (mirror host/dispatch.js's guards — these files
// stay independently mountable).
// ---------------------------------------------------------------------------

/** Read one volatile settings field as a plain string. */
function readField(field) {
	if (field !== null && typeof field === "object" && typeof field.get === "function") {
		try {
			const value = field.get();
			return typeof value === "string" ? value : "";
		} catch {
			return "";
		}
	}
	return typeof field === "string" ? field : "";
}

/** Boolean volatile-field read (false on any malformed value). */
function readBool(field) {
	if (field !== null && typeof field === "object" && typeof field.get === "function") {
		try {
			return field.get() === true;
		} catch {
			return false;
		}
	}
	return field === true;
}

/** Numeric volatile-field read (fallback on any malformed value). */
function readNumber(field, fallback) {
	if (field !== null && typeof field === "object" && typeof field.get === "function") {
		try {
			const value = Number(field.get());
			return Number.isFinite(value) ? value : fallback;
		} catch {
			return fallback;
		}
	}
	const value = Number(field);
	return Number.isFinite(value) ? value : fallback;
}

/** Array volatile-field read (non-arrays degrade to []). */
function readList(field) {
	if (field !== null && typeof field === "object" && typeof field.get === "function") {
		try {
			const value = field.get();
			return Array.isArray(value) ? value : [];
		} catch {
			return [];
		}
	}
	return Array.isArray(field) ? field : [];
}

/** One validated intent route reference ({provider, model} both non-empty
 *  after trim, plus optional non-empty effort), or null when unset. */
function readRoute(field) {
	if (field !== null && typeof field === "object" && typeof field.get === "function") {
		try {
			return routeOf(field.get());
		} catch {
			return null;
		}
	}
	return routeOf(field);
}

/** Validate one raw route-like value; null unless provider+model are
 *  non-empty strings. A non-empty effort rides along as a pin. */
function routeOf(value) {
	if (value === null || typeof value !== "object") return null;
	const provider = typeof value.provider === "string" ? value.provider.trim() : "";
	const model = typeof value.model === "string" ? value.model.trim() : "";
	if (provider === "" || model === "") return null;
	// Never route TO the pseudo provider itself: the rewrite would hand the
	// pseudo model back to the loop and the adapter fallback would re-enter
	// itself forever (review finding, 2026-10-24).
	if (provider === AUTO_PROVIDER) return null;
	const route = { provider, model };
	if (typeof value.effort === "string" && value.effort.trim() !== "") route.effort = value.effort.trim();
	return route;
}

/** Effective context window (tokens) the Auto pseudo-model should declare.
 *  The point of a custom Auto window is to position DSH core's
 *  0.8×-window auto-compaction line AFTER switchman's absolute force-tier
 *  handover, so the smooth four-step handover always fires before the
 *  cruder single-shot compaction. The 0.8 ratio is compaction-basic's
 *  default thresholdRatio (documented assumption, docs/porting-plan.md).
 *  While wmAutoHandover is on, the declared value is floored at
 *  ceil(wmForceTokens / 0.8) to preserve that invariant; with automatic
 *  handover off the user's raw window is respected as-is — they opted out
 *  of the handover pipeline, so the 0.8 line may sit wherever they put it. */
export function effectiveContextWindow(config) {
	const user = Math.max(1024, Math.round(readNumber(config.intentContextWindow, 250000)));
	if (!readBool(config.wmAutoHandover)) return user;
	const floor = Math.ceil(readNumber(config.wmForceTokens, 200000) / 0.8);
	return Math.max(user, floor);
}

/** Validated intent-candidate list: routes plus their optional effort/note. */
export function readCandidates(field) {
	// Unified list = stored rows merged with the built-in presets; only
	// enabled rows with a complete route reach the classifier, so a preset
	// still waiting for its model (or a freshly added custom row) never
	// dilutes the prompt.
	const candidates = [];
	const byRoute = new Map();
	for (const entry of effectiveIntentCandidates(mergeIntentCandidates(readList(field)))) {
		if (entry.provider === AUTO_PROVIDER) continue; // self-reference guard, mirrors routeOf
		// Collapse same-route rows (several presets mapped to one model) into
		// ONE classifier candidate. The merged note carries the route's FULL
		// job description — keep-first would silently ignore the user's
		// mapping for every non-first category on that route.
		const routeKey = `${entry.provider}/${entry.model}`;
		let candidate = byRoute.get(routeKey);
		if (candidate === undefined) {
			candidate = { provider: entry.provider, model: entry.model, noteSet: new Set() };
			byRoute.set(routeKey, candidate);
			candidates.push(candidate);
		}
		const note = typeof entry.note === "string" ? entry.note.trim() : "";
		if (note !== "") candidate.noteSet.add(note);
		const effort = typeof entry.effort === "string" ? entry.effort.trim() : "";
		if (effort !== "" && candidate.effort === undefined) candidate.effort = effort;
	}
	for (const candidate of candidates) {
		const notes = [...candidate.noteSet];
		if (notes.length > 0) candidate.note = notes.join(" ");
		delete candidate.noteSet;
	}
	return candidates;
}

// ---------------------------------------------------------------------------
// Pure helpers (exported for tests).
// ---------------------------------------------------------------------------

/** Stable identity of one provider/model route (effort is a pin, not part
 *  of the model identity). */
function routeKeyOf(route) {
	return `${route?.provider ?? ""}\u0000${route?.model ?? ""}`;
}

/** Copy one route with its effort pin kept only when a non-empty string. */
function withEffort(route) {
	if (route === null || typeof route !== "object") return null;
	const copy = { provider: route.provider, model: route.model };
	if (typeof route.effort === "string" && route.effort !== "") copy.effort = route.effort;
	return copy;
}

/** First JSON number found in a number-or-numeric-string value. */
function numberOr(value) {
	if (typeof value === "number" && Number.isFinite(value)) return value;
	if (typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value.trim()))) return Number(value.trim());
	return null;
}

/** Validate one parsed verdict object against the candidate count: an
 *  in-range integer `best` (0-based) with a clamped 0-100 confidence
 *  (missing confidence = decisive pick, 100); null otherwise. The optional
 *  `constraints` payload (constraint-recognition layer, guide §4.1) is
 *  extracted and attached when present and well-formed; legacy verdicts
 *  without the field parse exactly as before (backward compatible). */
function verdictFromValue(value, candidateCount) {
	if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
	const best = numberOr(value.best);
	if (best === null || !Number.isInteger(best) || best < 0 || best >= candidateCount) return null;
	const confidence = numberOr(value.confidence);
	const constraints = cleanClassifierConstraints(value.constraints);
	return {
		best,
		confidence: confidence === null ? 100 : Math.min(100, Math.max(0, Math.round(confidence))),
		...(constraints === null ? {} : { constraints }),
	};
}

/** First balanced `{...}` segment of a text (string/escape aware), or null. */
function firstBalancedObject(text) {
	const start = text.indexOf("{");
	if (start < 0) return null;
	let depth = 0;
	let inString = false;
	let escaped = false;
	for (let i = start; i < text.length; i++) {
		const ch = text[i];
		if (inString) {
			if (escaped) escaped = false;
			else if (ch === "\\") escaped = true;
			else if (ch === '"') inString = false;
			continue;
		}
		if (ch === '"') inString = true;
		else if (ch === "{") depth++;
		else if (ch === "}") {
			depth--;
			if (depth === 0) return text.slice(start, i + 1);
		}
	}
	return null;
}

/**
 * Tolerant classifier-verdict parser (design §3 chain, exported for tests):
 * ① direct JSON.parse → ② first balanced {...} segment → ③ JSON inside a
 * markdown code fence → ④ first bare-integer line (confidence = 100).
 * @param {string} text - raw classifier output.
 * @param {number} candidateCount - number of candidates (best is 0-based).
 * @returns {{best: number, confidence: number} | null} null when nothing
 *          parseable yields an in-range best (callers fail open).
 */
export function parseClassifierVerdict(text, candidateCount) {
	if (typeof text !== "string" || !Number.isInteger(candidateCount) || candidateCount < 1) return null;
	try {
		const direct = verdictFromValue(JSON.parse(text), candidateCount);
		if (direct !== null) return direct;
	} catch {
		/* not bare JSON — keep the chain */
	}
	const segment = firstBalancedObject(text);
	if (segment !== null) {
		try {
			const inner = verdictFromValue(JSON.parse(segment), candidateCount);
			if (inner !== null) return inner;
		} catch {
			/* malformed segment — keep the chain */
		}
	}
	const fence = /```[a-zA-Z]*\r?\n?([\s\S]*?)```/.exec(text);
	if (fence !== null) {
		const body = fence[1].trim();
		try {
			const fenced = verdictFromValue(JSON.parse(body), candidateCount);
			if (fenced !== null) return fenced;
		} catch {
			/* fence without bare JSON — try a balanced segment inside it */
		}
		const innerSegment = firstBalancedObject(body);
		if (innerSegment !== null) {
			try {
				const inner = verdictFromValue(JSON.parse(innerSegment), candidateCount);
				if (inner !== null) return inner;
			} catch {
				/* keep the chain */
			}
		}
	}
	const line = /^[ \t]*(\d+)[ \t]*$/m.exec(text);
	if (line !== null) {
		const best = Number(line[1]);
		if (Number.isInteger(best) && best >= 0 && best < candidateCount) return { best, confidence: 100 };
	}
	return null;
}

/**
 * The routing decision state machine (design §4, exported for tests). Pure:
 * no clocks, no settings reads, no mutation.
 * @param {object} args
 * @param {Array<{provider: string, model: string, effort?: string}>} args.candidates
 * @param {{provider: string, model: string, effort?: string} | null} args.current
 *     previously routed route (cache-reuse anchor).
 * @param {{best: number, confidence: number} | null} args.parsed
 *     classifier verdict, or null (parse failure/timeout/disabled → chain).
 * @param {number} args.now - decision timestamp (ms).
 * @param {number} args.routedAt - when `current` was last applied (ms), or
 *     null when unknown (the task brief's signature omits it; §4's cache rule
 *     needs the previous-route timestamp, so it rides along here).
 * @param {number} args.cacheTtlSeconds - provider prompt-cache window.
 * @param {number} args.switchConfidence - threshold to leave the current model.
 * @param {{provider: string, model: string, effort?: string} | null} args.fallback
 * @returns {{route: {provider: string, model: string, effort?: string} | null,
 *     switched: boolean, reason: string}} route null = nothing routable (the
 *     pseudo model passes through; the adapter explains how to configure).
 */
export function decideRoute({ candidates, current, parsed, now, routedAt, cacheTtlSeconds, switchConfidence, fallback }) {
	const list = Array.isArray(candidates) ? candidates.filter((entry) => routeOf(entry) !== null) : [];
	const ttlMs = Math.max(0, Number(cacheTtlSeconds) || 0) * 1000;
	const threshold = Number.isFinite(Number(switchConfidence)) ? Number(switchConfidence) : 80;
	const chain = () => {
		if (routeOf(current) !== null) return { route: withEffort(current), switched: false, reason: "fallback-keep-current" };
		if (routeOf(fallback) !== null) return { route: withEffort(fallback), switched: false, reason: "fallback-configured" };
		if (list.length > 0) return { route: withEffort(list[0]), switched: true, reason: "fallback-first-candidate" };
		return { route: null, switched: false, reason: "unavailable" };
	};
	if (parsed === null || typeof parsed !== "object") return chain();
	const bestRoute = routeOf(list[parsed.best]) === null ? null : withEffort(list[parsed.best]);
	if (bestRoute === null) return chain(); // defensive: verdict outlived its candidate list
	const currentRoute = routeOf(current) === null ? null : withEffort(current);
	if (currentRoute !== null) {
		if (routeKeyOf(currentRoute) === routeKeyOf(bestRoute)) {
			return { route: currentRoute, switched: false, reason: "keep-best-is-current" };
		}
		const currentListed = list.some((entry) => routeKeyOf(entry) === routeKeyOf(currentRoute));
		if (!currentListed) return { route: bestRoute, switched: true, reason: "switch-current-not-candidate" };
		if (parsed.confidence >= threshold) return { route: bestRoute, switched: true, reason: "switch-confidence" };
		const withinWindow = Number.isFinite(Number(routedAt)) && Number(now) - Number(routedAt) < ttlMs;
		if (withinWindow) return { route: currentRoute, switched: false, reason: "keep-cache-window" };
		return { route: bestRoute, switched: true, reason: "switch-cache-expired" };
	}
	// No previously routed model (first decision): the best pick applies.
	return { route: bestRoute, switched: true, reason: "switch-first-decision" };
}

// ---------------------------------------------------------------------------
// Per-session decision state (host/handover-state.js pattern: module-level,
// process-lifetime, never persisted; cleaned on session/disposed).
// ---------------------------------------------------------------------------

/** sessionId -> { pinnedTurnKey, decision, routedCurrent, routedAt,
 *  lastDecision } (design §4). */
const sessionState = new Map();

function stateOf(sessionId) {
	let state = sessionState.get(sessionId);
	if (state === undefined) {
		state = { pinnedTurnKey: null, decision: null, routedCurrent: null, routedAt: null, lastDecision: null };
		sessionState.set(sessionId, state);
	}
	return state;
}

/** Drop one session's decision state (session/disposed + intent-reset route).
 *  Wakes the session's event waiters first so the dock chip clears at once
 *  (the chip's long-poll re-reads the now-empty state — see bumpIntentEvent). */
export function clearSessionState(sessionId) {
	if (typeof sessionId !== "string" || sessionId === "") return;
	sessionState.delete(sessionId);
	// Keep the session's event seq (it stays monotonic for the session's
	// whole life so the client's "only advance" ordering never trips);
	// session/disposed drops both maps' entries below.
	bumpIntentEvent(sessionId);
}

/** Drop every per-session push record (session/disposed). */
export function disposeIntentEvents(sessionId) {
	if (typeof sessionId !== "string" || sessionId === "") return;
	sessionEvents.delete(sessionId);
	for (const wake of eventWaiters.get(sessionId) ?? []) wake();
	eventWaiters.delete(sessionId);
}

// ---------------------------------------------------------------------------
// Decision-event notifier (Host → Client push for the dock chip).
//
// The chip used to be pull-only (15s poll + staggered catch-ups after a
// send), so a decision landed during prepareCall only showed up on the next
// catch-up that happened to land AFTER the classifier answered — a slow
// classifier or a non-composer send (goal round, schedule, retry) left the
// chip stale until the 15s poll. Every state change the chip renders now
// bumps one monotonic counter; host/routes.js's long-poll route parks a
// waiter on it and answers the moment the decision commits.
// ---------------------------------------------------------------------------

/** Process-wide monotonic event counter (never reset, shared by every
 *  session so cross-session ordering can never collide). */
let eventCounter = 0;

/** sessionId -> seq of that session's latest chip-visible event. Entries
 *  live exactly as long as the session's decision state (clearSessionState
 *  removes both) — process-lifetime bounded, never persisted. */
const sessionEvents = new Map();

/** sessionId -> Set of parked waiters (each owns one long-poll). */
const eventWaiters = new Map();

/** Seq of the session's latest chip-visible event (0 = none since reset). */
export function intentEventSeqOf(sessionId) {
	return typeof sessionId === "string" ? (sessionEvents.get(sessionId) ?? 0) : 0;
}

/** Record one chip-visible state change for a session and wake its waiters. */
function bumpIntentEvent(sessionId) {
	if (typeof sessionId !== "string" || sessionId === "") return;
	eventCounter += 1;
	sessionEvents.set(sessionId, eventCounter);
	const waiters = eventWaiters.get(sessionId);
	if (waiters === undefined) return;
	for (const waiter of [...waiters]) waiter();
}

/**
 * Park until the session's event seq passes `afterSeq`. Resolves with the
 * seq current at wake time: greater than `afterSeq` when an event landed,
 * otherwise unchanged (hold timed out or aborted) — the caller re-arms.
 * Exported for the long-poll route and tests.
 * @param {string} sessionId - session to watch.
 * @param {number} afterSeq - seq the caller has already rendered.
 * @param {{timeoutMs?: number, signal?: AbortSignal}} [options]
 * @returns {Promise<number>} the session's event seq at wake time.
 */
export function waitForIntentEvent(sessionId, afterSeq, { timeoutMs = 25_000, signal = null } = {}) {
	const current = intentEventSeqOf(sessionId);
	if (current > afterSeq) return Promise.resolve(current);
	return new Promise((resolve) => {
		const wake = () => settle(intentEventSeqOf(sessionId));
		const onAbort = () => settle(intentEventSeqOf(sessionId));
		const settle = (seq) => {
			if (done) return;
			done = true;
			clearTimeout(timer);
			if (signal instanceof AbortSignal) signal.removeEventListener("abort", onAbort);
			const waiters = eventWaiters.get(sessionId);
			if (waiters !== undefined) {
				waiters.delete(wake);
				if (waiters.size === 0) eventWaiters.delete(sessionId);
			}
			resolve(seq);
		};
		let done = false;
		let waiters = eventWaiters.get(sessionId);
		if (waiters === undefined) {
			waiters = new Set();
			eventWaiters.set(sessionId, waiters);
		}
		waiters.add(wake);
		const timer = setTimeout(() => settle(intentEventSeqOf(sessionId)), Math.max(0, timeoutMs));
		if (signal instanceof AbortSignal) {
			if (signal.aborted) onAbort();
			else signal.addEventListener("abort", onAbort, { once: true });
		}
	});
}

// ---------------------------------------------------------------------------
// Classifier prompt + conversation excerpt.
// ---------------------------------------------------------------------------

/** System prompt for the chat-channel classifier (design §3: strict JSON;
 *  tolerant parsing still accepts legacy bare-integer replies). When the
 *  constraint layer is ON, one optional-output clause extends the schema:
 *  the classifier may add a `constraints` array (weak signals, guide §4.1).
 *  Flag off → the EXACT pre-constraints string (byte-stable; zero-diff
 *  guarantee for the off state). */
const CLASSIFIER_CONSTRAINTS_CLAUSE =
	' You may add an optional "constraints" field: an array of at most 3 objects {"tag": <string>, "confidence": <0-1>} where tag is one of: context_pressure, verification_required, capability_gap, parallelizable, permission_boundary, skill_match — describing what this conversation needs from routing. Omit the field when unsure.';
// The confidence number gates a route switch inside the cache window (see
// decideRoute): a small model otherwise reports how sure it is about the
// TOPIC, not about the SWITCH, and the two diverge exactly when the newest
// message is trivial but the session is mid-task. Pinned by tests.
const CLASSIFIER_CONFIDENCE_DEFINITION =
	' "confidence" is how sure you are that the best candidate is clearly better than the current one for the next reply — not how sure you are about the topic.';
export function classifierSystemPrompt(constraintsEnabled = false) {
	const base =
		'You route this conversation to one candidate model. Reply with STRICT JSON only: {"best": <candidate number>, "confidence": <0-100>}. No prose, no markdown fence.' +
		CLASSIFIER_CONFIDENCE_DEFINITION;
	return constraintsEnabled === true ? base + CLASSIFIER_CONSTRAINTS_CLAUSE : base;
}

/** Candidate list lines: `#N provider/model — note`, the currently routed
 *  model annotated. */
function candidateLines(candidates, currentKey) {
	return candidates.map((candidate, index) => {
		const current = routeKeyOf(candidate) === currentKey ? " (current)" : "";
		const note = typeof candidate.note === "string" && candidate.note !== "" ? ` — ${candidate.note}` : "";
		return `#${index} ${candidate.provider}/${candidate.model}${current}${note}`;
	});
}

/** Routing policy text shared by the chat and systemone classifier inputs.
 *  Tie-break plus the mid-task guard: a trivial follow-up inside an active
 *  task must not pull the session onto the casual lane and back, because a
 *  confident mid-task switch evicts the strong model's prompt cache. */
const CLASSIFIER_ROUTE_HINT =
	"When no candidate has a clear advantage, prefer the current model. If the recent conversation is in the middle of a task, keep the lane serving that task even when the newest message alone looks casual or trivial.";
function classifierInput(config, candidates, current, excerpt) {
	const currentKey = current === null ? "\u0000-none" : routeKeyOf(current);
	const question =
		'Which candidate number is best for the next reply? Reply with strict JSON {"best": <number>, "confidence": <0-100>}.';
	return [
		"Candidates:",
		...candidateLines(candidates, currentKey),
		CLASSIFIER_ROUTE_HINT,
		"",
		"Recent conversation:",
		excerpt === "" ? "(no messages yet)" : excerpt,
		"",
		question,
	].join("\n");
}

/** Plain-text blocks of one message content array, joined by newlines. */
function textBlocksOf(content) {
	if (!Array.isArray(content)) return "";
	return content
		.filter((block) => block !== null && typeof block === "object" && block.type === "text")
		.map((block) => (typeof block.text === "string" ? block.text : ""))
		.join("\n");
}

/**
 * Recent user/assistant conversation excerpt for the classifier (design §3;
 * extraction mirrors session-title's user/message eligibility: text blocks
 * joined with "\n"), newest-first with a total character budget.
 */
function sessionHistoryOf(ctx, sessionId, config) {
	if (sessionId === null) return "";
	const maxMessages = Math.max(1, Math.round(readNumber(config.intentHistoryMessages, 6)));
	const maxChars = Math.max(0, Math.round(readNumber(config.intentHistoryMaxChars, 1200)));
	try {
		const session = ctx.sessions?.get?.(sessionId);
		const events = typeof session?.snapshotEvents === "function" ? session.snapshotEvents() : [];
		if (!Array.isArray(events)) return "";
		const picked = [];
		let budget = maxChars;
		for (let i = events.length - 1; i >= 0 && picked.length < maxMessages && budget > 0; i--) {
			const event = events[i];
			const data = event?.data ?? null;
			const isUser = event?.type === "user/message" && data?.source?.kind === "user";
			const isAssistant = event?.type === "assistant/message";
			if (!isUser && !isAssistant) continue;
			const message = isUser ? data : data?.message;
			const text = textBlocksOf(message?.content).trim();
			if (text === "") continue;
			const prefix = isUser ? "User" : "Assistant";
			const room = budget - prefix.length - 2;
			if (room <= 0) break;
			const body = text.length > room ? `${text.slice(0, room)}…` : text;
			picked.unshift(`${prefix}: ${body}`);
			budget -= prefix.length + 2 + body.length;
		}
		return picked.join("\n");
	} catch {
		return ""; // unreadable history degrades to an empty excerpt, never throws
	}
}

/** Session event snapshot for turn-key extraction (empty array on any
 *  unreadable state — the pin then degrades to the no-user key, never
 *  throws; same defensive ctx.sessions access as sessionHistoryOf). */
function snapshotEventsOf(ctx, sessionId) {
	try {
		const session = ctx.sessions?.get?.(sessionId);
		const events = typeof session?.snapshotEvents === "function" ? session.snapshotEvents() : [];
		return Array.isArray(events) ? events : [];
	} catch {
		return [];
	}
}

/** The per-turn pin key: the id of the newest HUMAN user/message event
 *  (source.kind === "user"; seq fallback when the id is missing). Only the
 *  human kind counts: goal rounds (kind "goal"), compaction checkpoints and
 *  session recalls (kind "plugin"), and subagent-settled notices are
 *  user/message events too, but they are autonomous-work artifacts — keying
 *  on them would re-classify mid-work exactly like the bug this fixes. The
 *  guard mirrors sessionHistoryOf's excerpt eligibility, so the pin boundary
 *  and the classifier input stay consistent. GenerateOptions carries no
 *  turn/step (the abandoned agent/request waterfall did), so this event is
 *  the only turn boundary visible at the adapter's stream. (design §4,
 *  2026-10-25) */
function turnKeyOf(sessionId, events) {
	for (let i = events.length - 1; i >= 0; i--) {
		const event = events[i];
		if (event?.type !== "user/message") continue;
		const data = event?.data;
		if (data?.source?.kind !== "user") continue;
		const id = typeof data?.id === "string" && data.id !== "" ? data.id : `seq:${typeof event?.seq === "number" ? event.seq : i}`;
		return `${sessionId}:${id}`;
	}
	return `${sessionId}:no-user`;
}

// ---------------------------------------------------------------------------
// Classifier call (session-title-llm pattern; local deadline, no new deps).
// ---------------------------------------------------------------------------

/** One user message literal (createUserMessage shape: role/content/source/id). */
function userMessage(text) {
	return {
		id: randomUUID(),
		role: "user",
		content: [{ type: "text", text }],
		source: { kind: "dsh-switchman-intent" },
	};
}

/**
 * Run one classification request and return the raw output text. Throws on
 * timeout, abort, operational finish (error/aborted), or a missing llm
 * service — callers fail open. The classifier route is a real provider, so
 * the call cannot re-enter this adapter (real provider ≠ AUTO_PROVIDER).
 */
async function classifyOnce(ctx, config, route, system, input, turnSignal) {
	const llm = typeof ctx.get === "function" ? ctx.get("llm", false) : undefined;
	if (llm === undefined || llm === null || typeof llm.prepareCall !== "function" || typeof llm.stream !== "function") {
		throw new Error("llm service unavailable");
	}
	const deadlineMs = Math.max(200, Math.round(readNumber(config.intentTimeoutMs, 60000)));
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), deadlineMs);
	const signal = turnSignal instanceof AbortSignal ? AbortSignal.any([controller.signal, turnSignal]) : controller.signal;
	try {
		const effort = readField(config.intentClassifierEffort).trim();
		const call = await llm.prepareCall(
			{ provider: route.provider, model: route.model, maxTokens: 4096 },
			signal,
			(controls) => (effort === "" ? controls : { ...controls, reasoningEffort: effort }),
		);
		const options = {
			...call.config,
			messages: [userMessage(input)],
			system,
			signal,
		};
		let text = "";
		let finish = null;
		for await (const chunk of call.stream(options)) {
			signal.throwIfAborted();
			if (chunk === null || typeof chunk !== "object") continue;
			if (chunk.type === "text-delta" && typeof chunk.text === "string") text += chunk.text;
			else if (chunk.type === "finish") finish = chunk.reason ?? null;
		}
		signal.throwIfAborted();
		if (finish !== null && typeof finish === "object" && (finish.kind === "error" || finish.kind === "aborted")) {
			throw new Error(finish.failure?.message ?? "classifier stream failed");
		}
		return text;
	} finally {
		clearTimeout(timer);
	}
}

/** Whether a classifier endpoint URL may receive conversation excerpts.
 *  The systemone channel is meant for a LOCAL/LAN decision endpoint
 *  (ollama); an arbitrary URL would turn the setting into an
 *  exfiltration channel — any settings writer could aim the per-turn
 *  excerpt (recent conversation text) at a public server. Allowed:
 *  http/https URLs whose host is loopback (localhost, 127/8, ::1) or
 *  private-network (RFC1918 10/8, 172.16/12, 192.168/16, link-local
 *  169.254/16, fe80::/10, unique-local fc00::/7). Everything else is
 *  rejected before any byte leaves the process; the classifier then
 *  fails open to the fallback chain. Exported for tests. */
export function isAllowedClassifierEndpoint(endpoint) {
	if (typeof endpoint !== "string") return false;
	let url;
	try {
		url = new URL(endpoint.trim());
	} catch {
		return false;
	}
	if (url.protocol !== "http:" && url.protocol !== "https:") return false;
	const host = url.hostname.toLowerCase().replace(/^\[|\]$/gu, "");
	if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local")) return true;
	const parts = host.split(".");
	if (parts.length === 4 && parts.every((p) => /^\d{1,3}$/u.test(p))) {
		const octets = parts.map(Number);
		if (octets.some((n) => n > 255)) return false;
		const [a, b] = octets;
		return a === 127 || a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254);
	}
	// IPv6 (brackets stripped): loopback, link-local fe80::/10, unique-local fc00::/7.
	return host === "::1" || host.startsWith("fe80:") || /^[fF][cCdD][0-9a-fA-F]{2}:/.test(host);
}

/**
 * Classify via an ollama /v1/systemone decision endpoint (direct HTTP —
 * no llm-service provider registration needed; the model name comes from
 * intentClassifierSystemoneModel, the URL from intentClassifierEndpoint).
 * Contract: POST {model, state, questions:{best:{type:"choice",
 * instructions, criteria:{key: description}}}} → answers.best.{choice,
 * probabilities, confidence}. Returns a verdict {best, confidence} with
 * confidence scaled to 0-100 (top probability preferred over the model's
 * calibrated `confidence`). Throws on unset config, timeout/abort/HTTP/
 * parse errors — callers fail open. Exported for tests.
 */
export async function classifySystemone(ctx, config, candidates, current, excerpt, turnSignal) {
	const endpoint = readField(config.intentClassifierEndpoint).trim();
	if (endpoint === "") throw new Error("systemone endpoint unset (intentClassifierEndpoint)");
	if (!isAllowedClassifierEndpoint(endpoint))
		throw new Error(`systemone endpoint refused (loopback/private URLs only): ${endpoint}`);
	const model = readField(config.intentClassifierSystemoneModel).trim();
	if (model === "") throw new Error("systemone model unset (intentClassifierSystemoneModel)");
	if (candidates.length === 0) throw new Error("no candidates");
	const currentKey = current === null ? "\u0000-none" : routeKeyOf(current);
	const keys = [];
	const criteria = {};
	for (const [index, candidate] of candidates.entries()) {
		const key = `#${index} ${candidate.provider}/${candidate.model}${routeKeyOf(candidate) === currentKey ? " (current)" : ""}`;
		keys.push(key);
		criteria[key] = typeof candidate.note === "string" && candidate.note !== "" ? candidate.note : "no specific note";
	}
	const state = [
		"Candidates:",
		...candidateLines(candidates, currentKey),
		CLASSIFIER_ROUTE_HINT,
		"",
		"Recent conversation:",
		excerpt === "" ? "(no messages yet)" : excerpt,
	].join("\n");
	const payload = {
		model,
		state,
		questions: {
			best: {
				type: "choice",
				instructions: `Which candidate model should answer the next turn? ${CLASSIFIER_ROUTE_HINT}`,
				criteria,
			},
		},
	};
	const deadlineMs = Math.max(200, Math.round(readNumber(config.intentTimeoutMs, 60000)));
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), deadlineMs);
	const signal = turnSignal instanceof AbortSignal ? AbortSignal.any([controller.signal, turnSignal]) : controller.signal;
	try {
		signal.throwIfAborted();
		// Auditable egress record: the classifier ships a conversation excerpt
		// off-process — every send is logged with the destination host.
		ctx?.logger?.info?.(`dsh-switchman: intent systemone classifier POST ${new URL(endpoint).host} (excerpt ~${excerpt.length} chars)`);
		const response = await fetch(endpoint, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(payload),
			signal,
		});
		if (!response.ok) throw new Error(`systemone HTTP ${response.status}`);
		const body = await response.json();
		const answer = body?.answers?.best;
		const choice = typeof answer?.choice === "string" ? answer.choice : null;
		const best = choice === null ? -1 : keys.indexOf(choice);
		if (best < 0) throw new Error(`systemone choice unknown: ${JSON.stringify(choice)}`);
		const probabilities = answer?.probabilities !== null && typeof answer?.probabilities === "object" ? answer.probabilities : null;
		const top = probabilities !== null ? numberOr(probabilities[choice]) : null;
		const calibrated = numberOr(answer?.confidence);
		const score = top !== null && top >= 0 && top <= 1 ? top : calibrated !== null && calibrated >= 0 && calibrated <= 1 ? calibrated : null;
		// No usable confidence means the verdict carries zero evidence; treat it as a
		// classification failure so the shared catch fails open (fallback chain keeps
		// the current model) instead of committing a confidence-0 switch.
		if (score === null) throw new Error("systemone answer carried no usable confidence");
		return { best, confidence: Math.round(score * 1000) / 10 };
	} finally {
		clearTimeout(timer);
	}
}

// ---------------------------------------------------------------------------
// Rewrite + routing entry point.
// ---------------------------------------------------------------------------

/** Decide and apply one auto request (design §4 steps 2-4). Returns the
 *  decided route ({provider, model, effort?}) — reasoningEffort only when
 *  the route pins one (any effort the user picked on the pseudo model is
 *  dropped: the pseudo resolveModel declares no reasoning metadata, so a
 *  leaked effort would hard-fail prepareCall with
 *  UNSUPPORTED_REASONING_EFFORT) — or null when nothing is configured. */
async function routeAutoRequest(ctx, config, payload, warn) {
	const enabled = readBool(config.intentEnabled);
	const candidates = readCandidates(config.intentCandidates);
	const fallback = readRoute(config.intentFallbackRoute);
	const rawSessionId = payload?.agent?.session?.id;
	const sessionId = typeof rawSessionId === "string" && rawSessionId !== "" ? rawSessionId : null;
	const state = sessionId === null ? null : stateOf(sessionId);
	// Turn pin keyed by the newest human message (turnKeyOf): one
	// classification per user message; every model call of the agent loop
	// within that message reuses the decision. GenerateOptions has no
	// turn/step, so the old numeric-turn pin could never fire — every step
	// re-classified, observed as the dock chip's decision churning mid-work
	// (2026-10-25 fix; design §4 note).
	const turnKey = sessionId === null ? null : turnKeyOf(sessionId, snapshotEventsOf(ctx, sessionId));
	if (state !== null && turnKey !== null && state.pinnedTurnKey === turnKey && routeOf(state.decision) !== null) {
		// Pin hit = another call routed on the decided model: the provider
		// prompt cache is being hit again, so the rolling window renews (the
		// §4 keep-branch rule — without this, any turn longer than
		// intentCacheTtlSeconds would freeze the window and the next message
		// would switch at sub-threshold confidence via switch-cache-expired,
		// discarding a cache that was hit all turn). lastDecision stays
		// untouched — it timestamps the decision, not the last use.
		state.routedAt = Date.now();
		return state.decision;
	}

	const classifier = readRoute(config.intentClassifierRoute);
	const kind = readField(config.intentClassifierKind);
	const now = Date.now();
	let parsed = null;
	// systemone needs no classifier route at all (endpoint + model are
	// hand-configured); the chat kind requires one. Either way a missing
	// prerequisite only skips classification — the fallback chain decides.
	if (enabled && candidates.length > 0 && (kind === "systemone" || classifier !== null)) {
		try {
			const excerpt = sessionHistoryOf(ctx, sessionId, config);
			const current = routeOf(state?.routedCurrent) === null ? null : state.routedCurrent;
			if (kind === "systemone") {
				// Direct decision endpoint — skips the llm service entirely;
				// model and URL are hand-configured, no provider involved.
				parsed = await classifySystemone(ctx, config, candidates, current, excerpt, payload?.signal);
			} else {
				const system = classifierSystemPrompt(readBool(config.constraintsEnabled));
				const input = classifierInput(config, candidates, current, excerpt);
				const text = await classifyOnce(ctx, config, classifier, system, input, payload?.signal);
				parsed = parseClassifierVerdict(text, candidates.length);
				if (parsed === null) {
					warn("intent: classifier output unparseable; using the fallback chain");
				} else if (parsed.constraints !== undefined) {
					// Constraint layer bookkeeping (guide §4.1): store the weak
					// signals for the turn this verdict pins. Fire-and-forget —
					// routing never depends on the store.
					recordClassifierConstraints(sessionId, turnKey, parsed.constraints);
				}
			}
		} catch (error) {
			warn(`intent: classification failed (${error?.message ?? error}); using the fallback chain`);
			parsed = null;
		}
	}
	const verdict = decideRoute({
		candidates,
		current: state === null ? null : state.routedCurrent,
		parsed,
		now,
		routedAt: state === null ? null : state.routedAt,
		cacheTtlSeconds: readNumber(config.intentCacheTtlSeconds, 300),
		switchConfidence: readNumber(config.intentSwitchConfidence, 80),
		fallback,
	});
	if (verdict.route === null) return null; // nothing configured — caller degrades
	if (state !== null) {
		state.pinnedTurnKey = turnKey;
		state.decision = verdict.route;
		state.routedCurrent = verdict.route;
		state.routedAt = now; // provider prompt caches refresh on hit — the window restarts
		state.lastDecision = {
			best: `${verdict.route.provider}/${verdict.route.model}`,
			confidence: parsed === null ? 0 : parsed.confidence,
			at: now,
			switched: verdict.switched === true,
		};
		// Decision committed → push it: the dock chip's parked long-poll
		// answers now, not on its next poll (the pin-hit path above changes
		// nothing the chip renders, so it never bumps).
		bumpIntentEvent(sessionId);
	}
	return verdict.route;
}

/**
 * Live intent-routing state for the client route (design §5 shape).
 * @param {import("@deepseek-ai/cordis").Context} ctx - host plugin context.
 * @param {object} config - this plugin's live volatile config.
 * @param {string | null} [sessionId] - session to report (null = root-only
 *     fields; autoSelected needs a session).
 */
export async function intentStateOf(ctx, config, sessionId = null) {
	const enabled = readBool(config.intentEnabled);
	const kind = readField(config.intentClassifierKind);
	const candidates = readCandidates(config.intentCandidates);
	const classifier = readRoute(config.intentClassifierRoute);
	const state = typeof sessionId === "string" && sessionId !== "" ? sessionState.get(sessionId) : undefined;
	const selection = typeof sessionId === "string" && sessionId !== "" ? await sessionModelSelectionOf(ctx, sessionId) : null;
	const now = Date.now();
	const ttlMs = Math.max(0, readNumber(config.intentCacheTtlSeconds, 300)) * 1000;
	// Smallest REAL context window across the candidates, probed through
	// llm.resolveModelInfo. The call MUST stay receiver-bound (the
	// host/vision.js lesson): LlmRuntime methods read `this`, so fetch the
	// service via ctx.get and call ON the llm object — a detached call
	// TypeErrors into null. Sequential awaits, one try/catch per candidate;
	// every failure (missing service, unknown model, throw, non-finite
	// value) reads as null = "don't know", never throws, fail-open.
	let llm = null;
	try {
		const service = ctx.get?.("llm", false);
		if (service !== null && typeof service === "object" && typeof service.resolveModelInfo === "function") llm = service;
	} catch {
		llm = null;
	}
	let minCandidateWindow = null;
	let minCandidateModel = null;
	if (llm !== null) {
		for (const candidate of candidates) {
			let window = null;
			try {
				const info = await llm.resolveModelInfo(candidate.provider, candidate.model);
				const value = info?.context?.contextWindow;
				window = typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null;
			} catch {
				window = null;
			}
			if (window !== null && (minCandidateWindow === null || window < minCandidateWindow)) {
				minCandidateWindow = window;
				minCandidateModel = candidate.model;
			}
		}
	}
	const forceTokens = readNumber(config.wmForceTokens, 200000);
	return {
		enabled,
		autoSelected: selection?.provider === AUTO_PROVIDER,
		// systemone runs on the hand-configured endpoint + model, so a blank
		// catalog route must not mark the feature unconfigured.
		configured:
			(kind === "systemone"
				? isAllowedClassifierEndpoint(readField(config.intentClassifierEndpoint).trim()) &&
					readField(config.intentClassifierSystemoneModel).trim() !== ""
				: classifier !== null) &&
			candidates.length > 0,
		current: routeOf(state?.routedCurrent) === null ? null : { provider: state.routedCurrent.provider, model: state.routedCurrent.model },
		// Seq of the latest chip-visible event (0 = none since reset). The
		// client orders snapshots by it so a slow stale fetch can never
		// overwrite a fresher pushed one.
		eventSeq: intentEventSeqOf(sessionId),
		lastDecision: state?.lastDecision ?? null,
		cacheWindowRemainingMs:
			typeof state?.routedAt === "number" ? Math.max(0, Math.round(state.routedAt + ttlMs - now)) : 0,
		context: {
			// Effective declared window (the handover floor applies — see
			// effectiveContextWindow) plus the smallest candidate window
			// probe. overflowRisk is informational ONLY (drives a dock
			// tooltip line): a candidate narrower than the force watermark
			// may overflow near the cap before the handover line — it never
			// gates routing here.
			contextWindow: effectiveContextWindow(config),
			minCandidateWindow,
			// The route owning that minimum rides along so the client can
			// name the risky model; null exactly when minCandidateWindow is.
			minCandidateModel: minCandidateWindow === null ? null : minCandidateModel,
			overflowRisk: minCandidateWindow !== null && minCandidateWindow < forceTokens,
		},
		candidates: candidates.map((candidate) => ({
			provider: candidate.provider,
			model: candidate.model,
			...(typeof candidate.note === "string" && candidate.note !== "" ? { note: candidate.note } : {}),
		})),
	};
}

// ---------------------------------------------------------------------------
// The pseudo adapter (catalog entry + the routing stream).
// ---------------------------------------------------------------------------

/** Options object → decided route. Llm-layer retries re-dispatch the SAME
 *  options object; the pin makes them reuse the decision instead of
 *  re-classifying (and possibly flip-flopping mid-retry). */
const requestPin = new WeakMap();

/** Build the dsh-switchman-auto adapter object (LlmAdapter protocol). We ship
 *  a plain object, which inherits NOTHING from the harness base class — every
 *  member the registry or the stream path touches must be present here. */
function createAutoAdapter(ctx, config, warn) {
	return {
		providerInfo: (provider) => ({ id: provider, name: "Auto · Switchman" }),
		/** Required by the registry's prepareRoutes (called unconditionally);
		 *  returning undefined lets the registry apply its default retry policy. */
		providerRetryPolicy: () => undefined,
		/** Base-class default: declare no provider-owned image pricing so the
		 *  token meter falls back to its neutral estimate. The registry reads
		 *  this for registered routes when pricing durable history. */
		imageRequestPricing: () => undefined,
		/** Base-class default: preserve normalized images untouched. */
		imageRequestTarget: (_provider, _model, image) => ({ width: image.width, height: image.height, maxBytes: image.bytes }),
		/** Catalog entries, decided per call from the live config: OFF hides
		 *  the group (the selector drops adapters whose listModels yields an
		 *  empty array) while the adapter stays mounted, so flipping the
		 *  toggle re-exposes Auto with no remount, and a session already on
		 *  Auto keeps routing through the documented fallback chain (no
		 *  classifier call). */
		listModels: async (provider) =>
			readBool(config.intentEnabled)
				? [{ provider, id: AUTO_MODEL, name: "Auto", description: "Intent-based model routing by switchman" }]
				: [],
		resolveModel: async (provider, model) => ({
			provider,
			id: model,
			name: "Auto",
			context: { contextWindow: effectiveContextWindow(config) },
		}),
		/** Base-class default (replicated): the registry's stream path calls
		 *  prepareCall and dispatches through the returned stream — it never
		 *  calls adapter.stream directly. */
		async prepareCall(provider, model, signal) {
			return {
				model: await this.resolveModel(provider, model, signal),
				stream: (options) => this.stream(options),
			};
		},
		/** THE routing point (see the file header): classify, advance the
		 *  state machine, forward to the decided route on a NEW options
		 *  object — a real provider cannot re-enter this adapter. */
		async *stream(options) {
			const sessionId = typeof options?.sessionId === "string" ? options.sessionId : null;
			let route = requestPin.get(options);
			if (route === undefined) {
				route = await routeAutoRequest(ctx, config, { agent: { session: { id: sessionId } }, signal: options?.signal }, warn);
				if (route !== null) requestPin.set(options, route);
			}
			// routeAutoRequest returning null means nothing is routable
			// (disabled + no fallback + no candidates) and the caller was
			// supposed to degrade — but the adapter IS the last caller, so
			// the contract ends here: fail loudly and legibly instead of the
			// old TypeError on `route.provider`, telling the user the fix.
			if (route === null)
				throw new Error(
					"dsh-switchman auto: no route available (intent routing disabled, no fallback model, no candidates) — pick a concrete model",
				);
			const { reasoningEffort: _droppedPseudoEffort, ...rest } = options ?? {};
			const forwarded = {
				...rest,
				provider: route.provider,
				model: route.model,
				...(typeof route.effort === "string" && route.effort !== "" ? { reasoningEffort: route.effort } : {}),
			};
			yield* ctx.get("llm", false).stream(forwarded);
		},
	};
}

// ---------------------------------------------------------------------------
// Mount.
// ---------------------------------------------------------------------------

/** Warn-once latch for the missing-llm-service degrade. */
let warnedUnavailable = false;

/**
 * Mount the intent-routing layer: the pseudo adapter and the session/disposed
 * cleanup. (Routing itself lives in the adapter's stream — see the header.)
 * The adapter mounts REGARDLESS of intentEnabled — a degraded-resident OFF
 * mode: listModels returns [] so the selector hides the Auto group (see
 * createAutoAdapter), and a session already on Auto keeps streaming through
 * the documented fallback chain with no classifier call.
 *
 * The llm service is deliberately NOT in the plugin's `inject` list (see
 * index.js): a deployment without it must still mount the rest of the plugin.
 * `ctx.inject(["llm"])` defers this feature's mount until the service is
 * stored (immediately when it already is) and re-runs it cleanly if the
 * service is ever replaced. Two timing traps this closes:
 * 1. A one-shot `ctx.get("llm", false)` at apply time loses the race against
 *    the llm fiber at boot — the layer silently no-ops forever (observed in
 *    the field as the composer picker missing the Auto group).
 * 2. `registerAdapter`'s backing effect lives on the LLM fiber, not ours, so
 *    without an explicit release any plugin reload (any settings change)
 *    re-registers onto a still-owned provider and dies on DUPLICATE_ADAPTER.
 * @param {import("@deepseek-ai/cordis").Context} ctx - host plugin context.
 * @param {object} config - this plugin's live volatile config.
 */
export function applyIntent(ctx, config) {
	const warn = (message) => ctx.logger?.warn?.(`dsh-switchman: ${message}`);
	ctx.inject(["llm"], (llmCtx) => {
		try {
			const llm = llmCtx.llm;
			if (llm === undefined || llm === null || typeof llm.registerAdapter !== "function" || typeof llm.prepareCall !== "function" || typeof llm.stream !== "function") {
				if (!warnedUnavailable) {
					warnedUnavailable = true;
					warn("intent routing unavailable: llm service malformed (documented runtime precondition); layer stays a no-op");
				}
				return;
			}
			const handle = llm.registerAdapter([AUTO_PROVIDER], createAutoAdapter(llmCtx, config, warn));
			// Release on OUR fiber: the disposal runs synchronously inside the
			// sub-fiber's unload, which cordis fully drains before any re-apply,
			// so reloads can never race into DUPLICATE_ADAPTER.
			llmCtx.effect(function* () {
				yield () => {
					try {
						handle();
					} catch {
						/* release is best-effort */
					}
				};
			}, "dsh-switchman:intent-auto-adapter-release");
			llmCtx.on("session/disposed", (session) => {
				try {
					if (session !== null && typeof session === "object" && typeof session.id === "string") {
					const id = session.id;
					clearSessionState(id);
					disposeIntentEvents(id);
				}
				} catch {
					/* cleanup is best-effort */
				}
			});
		} catch (error) {
			warn(`intent routing layer failed to mount: ${error?.message ?? error}`);
		}
	});
}
