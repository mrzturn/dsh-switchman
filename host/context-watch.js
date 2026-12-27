/** dsh-switchman context-watermark layer (Phase 3).
 *
 * Ported from opencode-switchman's src/context-watch.ts (decision core),
 * src/index.ts:386-459 (banner rendering) and 2066-2110 (auto-handover with
 * its anti-deadlock lesson) onto DSH services:
 *
 * - KV-cache invariant: the systemPrompt section 'switchman:watermark'
 *   (order 10500) carries only byte-stable protocol text (root/subagent
 *   variants, no live numbers), so the request head never changes
 *   mid-session; the live tier + bucketed used reading travel as the
 *   'switchman:watermark' runtime context (ctx.systemPrompt.context,
 *   order 300, required) — DSH renders contexts into the tail-appended
 *   "Current runtime context" snapshot, which is emitted as a new trailing
 *   user message only when its text changes, preserving the cached prefix
 *   by construction. Root sessions get tiers ok (silent)/soft/hard/force
 *   plus a static paused line; subagent sessions get soft/hard/force with
 *   their own force cap. Both text functions are side-effect free.
 * - Read budget double gate: `tools/post-execute` accounts read/glob/grep/
 *   bash result text (~len/3.5 tokens) per session per turn; `tools/
 *   pre-execute` denies or caps read/glob/grep once the budget is exhausted
 *   at tier >= hard (wmDenyMode picks deny vs cap+warning-append).
 * - Handovers borrow the session's own per-agent /compact command handler
 *   via ctx.commands.find(agent, "compact"): the desktop profile mounts
 *   compaction only inside each preset's isolated per-agent group
 *   (isolate: { compaction: true }), so no root-level inject or lookup can
 *   reach it — the borrowed handler's closure carries the right composition.
 *   Every handover trigger — the force-tier automation (fire-and-forget,
 *   session-level in-flight flag plus a 10-minute cooldown) and manual
 *   /ctx-handover — shares one three-step flow: write the handover
 *   document; then, on
 *   every compaction attempt, re-enumerate the live dispatched
 *   subagents and refresh the handover document as the very last
 *   action before compacting via the borrowed per-agent /compact
 *   (retried on a growing backoff until the agent goes idle, because
 *   the automation fires mid-turn); after compaction settles, diff the
 *   enumeration once more and append anything that materialized during
 *   the window; finally wake this session (agent.followup +
 *   sessions.flush, the schedule service's delivery channel) to fill in
 *   the document and continue the unfinished task, with two post-wake
 *   rechecks announcing late-materializing dispatches.
 *   The live handover phase feeds the force-tier banner so progress is
 *   visible instead of silent. /ctx-pause and /ctx-resume toggle
 *   process-lifetime pause state (a restart resumes enforcement — the
 *   safe side).
 *
 * All session state is in-process Maps; every path is fail-open (a failing
 * measurement or missing service degrades the banner to "" or the gate to
 * allow, never throws into the assembly chain or the tool pipeline).
 */

import { randomUUID } from "node:crypto";
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { clearHandover, handoverOf, recordHandover } from "./handover-state.js";
import { enumerateLiveSubagents, sessionRecordPath, sessionRecordsDir } from "./subagents.js";
import { handoverFillInstruction, taskStateLines } from "./handoff-doc.js";
import { costProfileSection } from "./cost-profile.js";
import { hasTrimWireTokensOf, recentTrimModelOf, recentTrimPromptTokensOf } from "./context-trim/index.js";
import { applyHandoffContinuation } from "./handoff-continuation.js";
import { isSubagentSession } from "./session-kind.js";
import { DEFAULT_AMORTIZATION, estimateCacheWindow, evaluateDynamicWatermark, maxTier } from "./watermark-estimate.js";
/** Tools whose result text is accounted against the per-turn read budget. */
const ACCOUNT_TOOLS = new Set(["read", "glob", "grep", "bash"]);

/** Tools the pre-execute budget gate may deny or cap. */
const GATED_TOOLS = new Set(["read", "glob", "grep"]);

/** Result text length → estimated tokens. */
const TOKENS_PER_CHAR = 1 / 3.5;

/** Turn budget ceiling: 2×R* plus a 0.4×R* tolerance before denying. */
const CEILING_MULTIPLE = 2.4; // 2 + 0.4 — matches the spec (limit 2×R*, tolerance 0.4×R*)

/** Idle window after which a session's accounting resets itself. */
const IDLE_RESET_MS = 15 * 60 * 1000;

/** Cooldown between automatic force-tier handovers per session. */
const HANDOVER_COOLDOWN_MS = 10 * 60 * 1000;

// ---- dynamic watermark constants (refactor guide §4.3) --------------------
/** Sample-buffer capacity margin over the estimator lookback (the estimator
 *  consumes the last lookback+1 points; the margin absorbs dedupe churn). */
const SAMPLE_CAPACITY_MARGIN = 8;
/** Minimum spacing between two recorded samples with an unchanged reading. */
const SAMPLE_MIN_INTERVAL_MS = 60_000;
/** Cache prices per million tokens, guide §2.3's own figures (0.02 hit / 1
 *  miss, the 1:50 ratio): constants, NOT settings — the settings surface
 *  stays limited to the tunables the guide leaves open. */
const GUIDE_HIT_PER_M = 0.02;
const GUIDE_MISS_PER_M = 1;
/** Blended output price default (per million tokens); wmDynamicOutPerM overrides. */
const DEFAULT_OUT_PER_M = 4;

// ---- shared volatile-read helpers (mirrors lang.js / dispatch.js) ----------

/** Read one volatile settings field's raw value (live `.get()` reference). */
function readValue(field) {
	if (field !== null && typeof field === "object" && typeof field.get === "function") {
		try {
			return field.get();
		} catch {
			return undefined;
		}
	}
	return field;
}

/** Field value as a string ("" when not a string). */
function readString(field) {
	const value = readValue(field);
	return typeof value === "string" ? value : "";
}

/** Field value as a finite positive number, else the fallback. */
function readNumber(field, fallback) {
	const value = readValue(field);
	return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : fallback;
}

/** Field value as a boolean, else the fallback. */
function readBool(field, fallback) {
	const value = readValue(field);
	return typeof value === "boolean" ? value : fallback;
}

// ---- pure helpers ----------------------------------------------------------

/** Tier for a used-token count against the thresholds. */
function levelOf(used, th) {
	if (used >= th.force) return "force";
	if (used >= th.hard) return "hard";
	if (used >= th.soft) return "soft";
	return "ok";
}

/** Session id off an exec/invocation agent (shared agent/session id). */
function sessionIdOf(agent) {
	const id = agent?.session?.id ?? agent?.id;
	return typeof id === "string" && id !== "" ? id : null;
}

/** True when the agent is a runtime root — anything but a subagent child
 *  (see isSubagentSession in ./session-kind.js for why `origin`, not
 *  `parentSession`, decides); unknown shapes count as root so the richer
 *  root banner wins the tie. Order: (1) a roots() registry, while a host
 *  still ships one; (2) the session header. DSH removed
 *  AgentRegistry.roots() upstream on 2026-10-23 (b3d4933f39, "own live
 *  lineage outside core agent registry"), and a roots()-only probe failed
 *  open to "root" for EVERY agent — subagent heads and tiers were dead
 *  code on the live host (caught by the 2026-12-27 no-fold dispatch test;
 *  the fixtures mocked roots()). Keep this body identical to the copy in
 *  lang.js (scripts/test/root-session.test.mjs pins both). */
function isRoot(ctx, agent) {
	try {
		const roots = ctx.agents?.roots?.();
		if (Array.isArray(roots)) return roots.includes(agent);
	} catch {
		/* fall through to the session header */
	}
	return !isSubagentSession(agent);
}

/** No-fold ladder derivation (2026-12-25; hard rule 2026-12-28). With no fold
 *  engine every later step carries everything read here, so the fold-calibrated
 *  ladder is too late at its force end and aimless at its soft end. The ladder
 *  is then DERIVED from the user's own three numbers instead of being
 *  duplicated as a second set: force keeps this share of its value (the
 *  handover document and the continuation must finish before the ceiling), and
 *  hard moves by the SAME ratio, so it keeps its share of the road to the
 *  handover (hard / force in both regimes). Through 1.19.x hard sat at half
 *  the derived force — the old fold-regime spacing (100k / 200k), which also
 *  clamped away every hand-tuned hard above 0.45 x force. The soft line
 *  follows the session-relative headroom instead — see softThresholdFor.
 *  Uncalibrated: a named constant, not config. */
const WM_NO_FOLD_FORCE_RATIO = 0.9;

/** The derivation is on when no fold engine is active and the user has not
 *  opted out with wmNoFoldTiers = "inherit". A missing or malformed field
 *  reads as the default ("derive"). Exported for tests. */
function noFoldTiersOn(config) {
	return foldUnavailableOf(config) && readString(config?.wmNoFoldTiers) !== "inherit";
}

/** Live threshold snapshot from the volatile settings. With no fold engine
 *  (and no "inherit" opt-out) hard and force are derived from the configured
 *  values — tighten-only, so a session without folding is never told later
 *  than the same session with folding. soft keeps the user's value here; its
 *  session-relative line is applied in softThresholdFor. */
function readThresholds(config) {
	const soft = readNumber(config?.wmSoftTokens, 80000);
	const hard = readNumber(config?.wmHardTokens, 130000);
	const force = readNumber(config?.wmForceTokens, 200000);
	if (!noFoldTiersOn(config)) return { soft, hard, force };
	const derivedForce = Math.round(force * WM_NO_FOLD_FORCE_RATIO);
	// never above the configured value, and strictly under the derived force
	// so the ladder stays ordered when the user's hard sits at or above it
	const derivedHard = Math.min(hard, Math.round(hard * WM_NO_FOLD_FORCE_RATIO), derivedForce - 1);
	return {
		// the ladder stays strictly ordered; soft is only ever pulled down
		soft: Math.min(soft, derivedHard - 1),
		hard: derivedHard,
		force: derivedForce,
	};
}

/** Headroom above a root session's start-of-session wire baseline before
 *  the SOFT tier may fire (2026-11-29, self-first calibration). `used` is
 *  measured in the wire domain — system prompt + every tool schema — so a
 *  session starts at tens of thousands of tokens; against the absolute
 *  80k soft line that put the soft directive on nearly every session from
 *  its first turn. Under the retired "prefer delegating" copy that was
 *  harmful; under the "narrow the reads" copy the mirror risk is chronic
 *  under-reading of small files (missed facts → rework, the most expensive
 *  token). The soft tier therefore fires at max(absolute soft, baseline +
 *  headroom): an early session is silent, growth past the headroom is
 *  not. hard/force are untouched. */
const SOFT_HEADROOM_TOKENS = 20000;

/** Effective soft line for one root session: the absolute soft threshold,
 *  combined with baseline + headroom when a start-of-session baseline
 *  exists. A null/invalid baseline fails open to the absolute line. Only the
 *  soft tier moves — hard and force keep their own values. With a fold engine
 *  the two lines are a max: the session must pass both, so an early session
 *  is not "under pressure" from its first turn. With no fold engine
 *  (noFoldTiers, see readThresholds) they are a min: every step carries all
 *  of it from the start, so whichever line comes first applies — a user who
 *  lowers wmSoftTokens is heard, one who raises it is still not told later
 *  than with folding. */
function softThresholdFor(th, baseline, noFoldTiers = false) {
	const absolute = typeof th?.soft === "number" && Number.isFinite(th.soft) ? th.soft : 0;
	if (typeof baseline !== "number" || !Number.isFinite(baseline) || baseline <= 0) return absolute;
	const headroom = baseline + SOFT_HEADROOM_TOKENS;
	return noFoldTiers ? Math.min(absolute, headroom) : Math.max(absolute, headroom);
}

/** Observability for the no-fold ladder (2026-12-25): log the derived tiers
 *  once per session per ladder while the derivation is on, so the two
 *  uncalibrated shares can be tuned from host logs. Host logger only — the
 *  numbers never reach the watermark lines or the runtime-context snapshot
 *  (MODEL-VISIBILITY policy). Best-effort: never throws into the render
 *  path. Exported for tests. */
function noteNoFoldLadder(ctx, config, state, sessionId) {
	try {
		if (typeof sessionId !== "string" || sessionId === "") return;
		if (!(state.noFoldLadder instanceof Map)) return;
		if (!noFoldTiersOn(config)) return;
		const th = readThresholds(config);
		const key = `${th.soft}/${th.hard}/${th.force}`;
		if (state.noFoldLadder.get(sessionId) === key) return;
		state.noFoldLadder.set(sessionId, key);
		ctx.logger?.info?.(
			`dsh-switchman: no-fold watermark ladder: soft<=${th.soft} hard=${th.hard} force=${th.force} (derived from wmSoftTokens/wmHardTokens/wmForceTokens; wmNoFoldTiers=inherit restores them)`,
		);
	} catch {
		/* best-effort logging only */
	}
}

// ---- dynamic watermark (refactor guide 2026-11-19 §4.3, P0 item 3) --------
// Growth rate is the primary signal, the incremental stay/switch cost
// comparison the secondary one; the estimator (host/watermark-estimate.js)
// is pure and self-guarding. The layer can only ADVANCE the fixed ladder —
// every helper here fails open to the fixed tier unchanged.

/** Resolved dynamic-watermark config block fed to the estimator (prices per
 *  million tokens; hit/miss carry the guide's own figures, see above). */
function readDynamicConfig(config) {
	return {
		lookback: readNumber(config.wmDynamicLookback, 6),
		turnsExpected: readNumber(config.wmDynamicTurnsExpected, 3),
		amortization: readNumber(config.wmDynamicAmortization, DEFAULT_AMORTIZATION),
		outPerM: readNumber(config.wmDynamicOutPerM, DEFAULT_OUT_PER_M),
		cacheAdaptive: readBool(config.wmCacheAdaptive, false),
		hitPerM: GUIDE_HIT_PER_M,
		missPerM: GUIDE_MISS_PER_M,
	};
}

/** Append one (ts, used) reading to a session's rolling sample buffer: a
 *  reading is recorded when it moved or the last sample aged past
 *  SAMPLE_MIN_INTERVAL_MS; the result is trimmed to `capacity`. Pure —
 *  returns a fresh array, never mutates the input. */
function recordSample(buffer, used, now = Date.now(), capacity = 14) {
	const last = Array.isArray(buffer) && buffer.length > 0 ? buffer[buffer.length - 1] : undefined;
	const next = Array.isArray(buffer) ? buffer.slice() : [];
	if (!Number.isFinite(Number(used)) || Number(used) < 0) return next;
	if (last !== undefined && last.tokens === used && now - last.t < SAMPLE_MIN_INTERVAL_MS) return next;
	next.push({ t: now, tokens: used });
	const cap = Math.max(2, Math.floor(Number(capacity) || 2));
	return next.length > cap ? next.slice(-cap) : next;
}

/** Dynamic verdict for one fresh root reading; null when there is nothing to
 *  act on (estimator silent) or anything failed (fail-open to the fixed tier). */
function dynamicVerdictOf({ samples, used, th, dynamic }) {
	if (used === null || !Number.isFinite(used) || !th || !dynamic) return null;
	try {
		const verdict = evaluateDynamicWatermark({ samples, used, thresholds: th, dynamic });
		return verdict && verdict.advance !== "none" ? verdict : null;
	} catch {
		return null;
	}
}

/** P2 ③ cache-window adaptive observability: log the effective cache window
 *  (TTL, raw P90, cadence-sample count, source) to the HOST log whenever it
 *  changes. MODEL-VISIBILITY policy forbids numbers on any model-facing
 *  surface, so this never feeds the watermark lines or the runtime-context
 *  snapshot. Only runs when both the dynamic layer and the adaptive switch
 *  are on (otherwise the window has no consumer and the fixed 300 s bytes
 *  are exactly what OFF must preserve). Best-effort: never throws into the
 *  render path. Exported for tests. */
function noteCacheWindow(ctx, config, state, sessionId) {
	try {
		if (typeof sessionId !== "string" || sessionId === "") return;
		if (readBool(config.wmDynamicEnabled, false) !== true) return;
		if (readBool(config.wmCacheAdaptive, false) !== true) return;
		if (!(state.cacheWindow instanceof Map)) return;
		const win = estimateCacheWindow(state.samples.get(sessionId));
		const last = state.cacheWindow.get(sessionId);
		if (last !== undefined && last.ttlMs === win.ttlMs && last.p90Ms === win.p90Ms && last.samples === win.samples) return;
		state.cacheWindow.set(sessionId, win);
		ctx.logger?.info?.(
			`dsh-switchman: adaptive cache window: ttl=${win.ttlMs}ms p90=${win.p90Ms === null ? "n/a" : `${win.p90Ms}ms`} cadence-samples=${win.samples} source=${win.source}`,
		);
	} catch {
		/* best-effort logging only */
	}
}

/** Combine the fixed ladder with a dynamic verdict (guide §4.3: dynamic may
 *  only advance — never delay or weaken a fixed tier). The directive reason
 *  is set only when the verdict STRICTLY advanced the fixed tier; ties keep
 *  the fixed crossing wording. */
function combineTier(fixedLevel, verdict) {
	const fixed = typeof fixedLevel === "string" && fixedLevel !== "" ? fixedLevel : "ok";
	if (!verdict || typeof verdict.advance !== "string") return { level: fixed, reason: null };
	const level = maxTier(fixed, verdict.advance);
	const advanced = level !== fixed && level === verdict.advance;
	return { level, reason: advanced ? verdict.reason ?? null : null };
}

/** Sticky domain gate for the growth series (see measureReading): true once
 *  the session has produced a provider-anchored reading in this process. A
 *  state without the set fails open to "warm" (the pre-fix behavior). */
function sessionWarm(state, sessionId) {
	const warm = state?.warmSessions;
	return !(warm instanceof Set) || warm.has(sessionId);
}

/** Effective root-session tier for one fresh measurement: records a rolling
 *  sample first (only while the dynamic layer is active and unpaused), then
 *  takes max(fixed ladder, dynamic verdict). Every path fails open to the
 *  fixed tier. `sample=false` for read-only callers (tool gates, auto
 *  handover) — the runtime-context render is the canonical sampling point.
 *  `warm=false` marks a cold reading (measureReading): it is never sampled;
 *  the session's series starts at its first warm reading and, warmth being
 *  sticky, a later under-reported usage sample cannot split it. */
function rootTierOf(state, config, sessionId, used, th, sample = true, warm = true) {
	const fixed = levelOf(used, th);
	try {
		if (used === null || readBool(config.wmDynamicEnabled, false) !== true || state.paused.has(sessionId)) return { level: fixed, reason: null };
		if (sample) {
			if (warm === true && state.warmSessions instanceof Set) state.warmSessions.add(sessionId);
			if (sessionWarm(state, sessionId)) {
				const capacity = readNumber(config.wmDynamicLookback, 6) + SAMPLE_CAPACITY_MARGIN;
				state.samples.set(sessionId, recordSample(state.samples.get(sessionId), used, Date.now(), capacity));
			}
		}
		return combineTier(fixed, dynamicVerdictOf({ samples: state.samples.get(sessionId), used, th, dynamic: readDynamicConfig(config) }));
	} catch {
		return { level: fixed, reason: null };
	}
}
/** One root measurement together with its domain. `used` is the token count
 *  measureNow returns. `warm` tells whether that number is provider-anchored:
 *  the trim wire registry holds a usage sample of an accepted MAIN dispatch
 *  of this session, OR the host meter's baseline IS a provider usage sample.
 *
 *  Why the domain matters (2026-12-21, cold-start false hard/force): before
 *  a session's first response the host meter has neither a request header
 *  nor a usage anchor, so it prices the message surface heuristically — no
 *  system prompt, no tool schemas — and reports a few thousand tokens for a
 *  prompt that is really tens of thousands. The very next reading carries the
 *  whole opening mass (the first response's usage, or the trim wire bridge).
 *  One growth series spanning both domains turned that one-time jump into
 *  "growth per turn": with two samples the jump was the rate,
 *  turnsToThreshold fell inside the expected-turn horizon on the second step,
 *  and every fresh session with a sizeable system prompt opened at hard or
 *  force. Cold readings therefore never enter the growth series and never
 *  set the soft baseline (rootTierOf / renderWatermarkContext); they still
 *  feed the fixed ladder, which is inert at a few thousand tokens.
 *
 *  Fail-open: a meter that exposes no `baseline` (host API drift, or the
 *  bare test doubles) reads as warm — the pre-fix behavior — because an
 *  unknown domain must not silence the dynamic layer for a whole session. A
 *  meter anchored below its own heuristic price reports kind "estimated" and
 *  relies on the wire registry; without one it stays cold, which costs only
 *  the dynamic layer (the fixed ladder and the absolute soft line hold). */
function measureReading(ctx, agent) {
	try {
		const measurement = agent?.session ? ctx.tokenMeter?.measure?.(agent.session) : undefined;
		const used = Number.isFinite(measurement?.totalTokens) ? measurement.totalTokens : null;
		const meterWarm = measurement?.baseline === undefined ? true : measurement.baseline?.kind === "usage";
		// Meter duality (design §8): prefer the trim layer's wire-domain meter —
		// max(fresh outbound view, last sampled MAIN-dispatch prompt), the same
		// number the trim pressure tiers evaluate — when present. Each pure
		// source has one bias: the stored tally is wire-domain but never
		// re-prices splice-level folds (it keeps counting material the model no
		// longer receives — high bias), while the bare view never counts the
		// system/tool sections (low bias). max(view, wire) fixes both and puts
		// the watermark tiers (soft/hard/force + read budget) on the SAME
		// boundary as the fold engine — wmForceTokens 200k = the cap itself,
		// and wmHardTokens 130k (2026-12-27; 100k through 1.19.0) sits between
		// the advisory nudge (50% of the cap) and the critical tier (80%) —
		// holds in units, not just in numbers. Strictly additive +
		// fail-open: any trim failure falls back to the stored measure.
		try {
			const sessionId = agent?.session?.id ?? (typeof agent?.id === "string" ? agent.id : null);
			const promptTokens = sessionId === null ? null : recentTrimPromptTokensOf(sessionId);
			if (promptTokens !== null) return { used: promptTokens, warm: meterWarm || hasTrimWireTokensOf(sessionId) };
		} catch {
			// fall through to the stored measure
		}
		return { used, warm: meterWarm };
	} catch {
		return { used: null, warm: true };
	}
}

/** Measure one agent's session now: the token count of measureReading, null
 *  when the meter is missing/failing. Level-only callers (tool gates, auto
 *  handover, constraints) use this; the sampling render path needs the
 *  domain as well and calls measureReading. */
export function measureNow(ctx, agent) {
	try {
		return measureReading(ctx, agent).used;
	} catch {
		return null;
	}
}

// ---- watermark rendering (pure given state + measurement) ------------------

/** MODEL-VISIBILITY POLICY (docs/ladder-fold.md, bili lesson #2): the
 * watermark NEVER shows the model a water level — no used-token counts, no
 * budget values, no percentages, no cooldown minutes. A model told "you're
 * at 20%" anchors on "looks healthy" and refuses to fold or wrap; with the
 * numbers hidden, judgment roots in the task. Only BEHAVIORAL directives
 * travel, and only when enforcement changes (a tier crossing or a handover
 * phase change), which also keeps the runtime-context snapshot byte-stable
 * between those events. The full numeric picture stays available to the
 * human through the client badge. */

/** Sentences every root head protocol shares verbatim, with one source each:
 *  the no-numbers rule and the force line + slash commands. Since
 *  2026-12-27 the force sentence names a change of hands, never a finished
 *  task (handoff-continuation design). */
const ROOT_NO_NUMBERS =
	"You will never receive token counts, percentages, or progress numbers — none exist in this protocol, and no pacing decision is yours to make from them.";
const ROOT_FORCE_AND_COMMANDS =
	"a force line is a MANDATORY change of hands — end this turn promptly from what you already hold and state plainly which parts of the task are unfinished; the handover carries the unfinished part on, and the task is NOT complete because this line arrived. /ctx-pause pauses every watermark enforcement (measurement continues), /ctx-resume restores it, /ctx-handover starts a handover immediately.";

/** Join the managed-context sentence and the legend of live lines into the
 *  two-line root head protocol. */
function composeRootProtocol(manage, legend) {
	return [
		`[SWITCHMAN:WATERMARK] protocol: ${manage} ${ROOT_NO_NUMBERS}`,
		`Only BEHAVIORAL directives arrive, as [SWITCHMAN:WATERMARK] lines inside the appended runtime-context snapshot, when enforcement changes: ${legend}; ${ROOT_FORCE_AND_COMMANDS}`,
	].join("\n");
}

/** Byte-stable protocol text for root sessions with a fold engine: no live
 *  numbers, so the request head stays byte-identical for the whole session
 *  (KV-cache invariant). Since 2026-12-27 (handoff-continuation design)
 *  folding manages the context, so no tier limits what is read or written
 *  and soft/hard stay silent: only the per-read guardrail and the force
 *  line (a handover) can arrive. The bytes changed with that behaviour on
 *  2026-12-25 and once more on 2026-12-27, when the guardrail stopped
 *  bounding a turn and started shaping one read — a plugin upgrade is a
 *  sanctioned prefix invalidation (cache-safe design §4.1). */
const PROTOCOL_ROOT_TEXT = composeRootProtocol(
	"this session's context is managed automatically (folding runs before you notice; a handover may run when needed), so no watermark tier limits what you read or write or ends the work — a line only decides where work changes hands.",
	"no soft or hard line arrives while folding is active; a read-cap line says one read was over the per-read guardrail and was cut — go on reading in this same turn with the smaller reads the line spells out (the next offset and limit, or a narrower query), never re-reading the same range",
);

/** The fold-unavailable variant (2026-12-25; handoff semantics 2026-12-27):
 *  with context trimming off or measure-only no fold ever runs before the
 *  handover, so the fold head's promises ("folding runs before you
 *  notice", "no soft or hard line arrives") would be false and would
 *  contradict the live lines (NO_FOLD_VALVE). Same KV-cache invariant,
 *  byte-stable PER CONFIG: the cache-safe design (§4.1) names a user config
 *  edit a sanctioned prefix invalidation, so choosing between two static
 *  heads needs no per-session state. The ladder keeps its three steps, but
 *  hard and force prepare a change of hands (handover document / HANDOFF
 *  block) instead of a wrap-up. Digit-free like every head text. */
const PROTOCOL_ROOT_NO_FOLD_TEXT = composeRootProtocol(
	"this session's context is managed automatically, but no fold engine is active: nothing folds before you notice, and nothing relieves growth before a handover — everything read here is carried by every later step; no watermark tier ends the work — a line only decides where work changes hands.",
	"a soft line asks you to narrow the reads now (targeted ranges over whole files, conclusions persisted) because everything read is carried by every later step; a hard line says broad reading is budget-limited this turn and it is time to prepare the change of hands — open no new ground and persist the task ledger under .dsh-switchman/ (done / not done, with file:line facts), and it may additionally release a narrow carrying-cost dispatch of self-contained multi-step work",
);

/** The root head protocol for the session's current fold availability — the
 *  same predicate the live lines use, so head and tail never disagree. */
function rootProtocolText(config) {
	return foldUnavailableOf(config) ? PROTOCOL_ROOT_NO_FOLD_TEXT : PROTOCOL_ROOT_TEXT;
}

/** Byte-stable protocol text for subagent sessions (same invariant). Since
 *  2026-12-27 every variant carries the HANDOFF sentence: a watermark line
 *  never finishes a child's task, it only decides where the work changes
 *  hands, so a child that returns early ends with a HANDOFF block the
 *  parent's continuation can parse (host/handoff-continuation.js). */
const SUB_PROTOCOL_HEAD =
	"[SWITCHMAN:WATERMARK] protocol: this subagent session's context is managed automatically. You will never receive token counts, percentages, or progress numbers — judgment stays rooted in the task.";
const SUB_HANDOFF_LEGEND =
	"A watermark line never finishes the task — it only decides where the work changes hands: whenever you return before the task is complete, end the FINAL message with a HANDOFF block (header '[SWITCHMAN:HANDOFF] status: partial' or 'status: complete', then completed / key findings (file:line) / remaining with one bullet per open item / next steps) so a continuation can pick the remaining up.";

/** With a fold engine: soft/hard stay silent, the per-read guardrail shapes
 *  one result, and the force line is a handoff. */
const PROTOCOL_SUB_FOLD_TEXT = [
	SUB_PROTOCOL_HEAD,
	`Only BEHAVIORAL directives arrive, as [SWITCHMAN:WATERMARK] lines inside the appended runtime-context snapshot, when enforcement changes: no soft or hard line arrives while folding is active; a read-cap line says one read was over the per-read guardrail and was cut — go on reading in this same turn with the smaller reads the line spells out, never re-reading the same range; a force line says stop reading and return now with the HANDOFF block. ${SUB_HANDOFF_LEGEND}`,
].join("\n");

/** Without one: the pre-2026-12-27 ladder, with handoff semantics. */
const PROTOCOL_SUB_TEXT = [
	SUB_PROTOCOL_HEAD,
	`Only BEHAVIORAL directives arrive, as [SWITCHMAN:WATERMARK] lines inside the appended runtime-context snapshot, when enforcement changes: a soft line asks for narrow reads; a hard line says stop broad reading and prepare the change of hands; a force line says stop reading and return now with the HANDOFF block. ${SUB_HANDOFF_LEGEND}`,
].join("\n");

/** The subagent head protocol for the session's current fold availability
 *  (config-level, like rootProtocolText). */
function subProtocolText(config) {
	return foldUnavailableOf(config) ? PROTOCOL_SUB_TEXT : PROTOCOL_SUB_FOLD_TEXT;
}

/** Static paused line (never changes while paused: enforcement is off, and a
 * frozen string emits once and never churns the snapshot again). */
const PAUSED_LINE =
	"[SWITCHMAN:WATERMARK] paused — measurement continues, but every watermark enforcement stays off until /ctx-resume.";

/** Whether NO fold engine can relieve this session's context growth before
 *  the handover: the context-trim layer is off entirely (trimEnabled), or
 *  runs in measure-only mode (trimMode "off"). advisory / auto expose a
 *  fold path and count as available. Fails open to false — a missing or
 *  malformed field keeps the default copy, so those bytes never move. */
function foldUnavailableOf(config) {
	if (readBool(config?.trimEnabled, true) !== true) return true;
	return readString(config?.trimMode) === "off";
}

/** Fold-unavailable valve (2026-12-25), appended to both hard lines and the
 *  dynamic-cost soft line when no fold engine can relieve the session.
 *  Without folding every step re-sends the whole context, so past the
 *  soft/hard bands the per-step carrying cost exceeds a child's fixed base
 *  cost for multi-step work. Narrow on purpose: self-contained multi-step
 *  work or large raw output only; critical-path reading, decisions, and
 *  verification stay in hand; never a "prefer delegating" nudge (retired
 *  2026-11-29). Digit-free like every model-facing watermark line. § 1
 *  (host/teams.js) carries the matching static authorization. */
const NO_FOLD_VALVE =
	"No fold will relieve this context before the handover, so every step carries all of it: a self-contained subtask needing several tool steps, or a read whose raw output is large, may be dispatched now — critical-path reading, decisions, and verification stay in hand.";

/** Root-session live line: directive text only — no numbers (see the
 * policy note above). "" while the session sits at the silent ok tier.
 *  options.foldUnavailable switches to the fold-unavailable copy; the
 *  default argument renders the pre-2026-12-25 bytes unchanged. */
function renderRootWatermark(level, status, { foldUnavailable = false } = {}) {
	if (level === "ok") return "";
	if (level === "soft") {
		// Since the 2026-11-29 self-first policy neither soft line nudges
		// toward delegation: pressure is answered by narrower reads and
		// persisted conclusions (growth is survivable; folds are lossy, so
		// the goal is keeping each fold cheap, not moving the work out).
		// foldUnavailable: the plain line drops the folding promise and
		// names the carrying cost instead (its delegable class is
		// unchanged); the dynamic-cost line gains NO_FOLD_VALVE, since a
		// cache miss re-sends the whole context at full price.
		if (status?.reason === "dynamic_cost") {
			const line = "[SWITCHMAN:WATERMARK] soft tier (dynamic cost): staying in this session is trending more expensive than handing over early — tighten reads now (targeted ranges, keep captured results small) so the eventual handover stays cheap.";
			return foldUnavailable ? `${line} ${NO_FOLD_VALVE}` : line;
		}
		if (foldUnavailable)
			return "[SWITCHMAN:WATERMARK] soft tier: narrow the reads now — targeted ranges over whole files, conclusions persisted under .dsh-switchman/ — nothing folds this context before the handover, so everything read here is carried by every later step; delegate only bulk low-value ingestion whose raw output would bury the thread's key facts.";
		return "[SWITCHMAN:WATERMARK] soft tier: narrow the reads now — targeted ranges over whole files, conclusions persisted under .dsh-switchman/ — so folding stays cheap; delegate only bulk low-value ingestion whose raw output would bury the thread's key facts.";
	}
	if (level === "hard") {
		// foldUnavailable: both hard lines gain NO_FOLD_VALVE — with no
		// fold ahead only the handover relieves growth, and at this band
		// the per-step carrying cost exceeds a child's fixed base for
		// multi-step work.
		if (status?.reason === "dynamic_growth") {
			const line =
				"[SWITCHMAN:WATERMARK] hard tier (dynamic growth): context is growing fast enough to reach the change-of-hands boundary within a few turns — stop broad reading (read/glob/grep are budget-limited this turn) and prepare the change of hands now: open no new ground, persist the task ledger under .dsh-switchman/ (done / not done, with file:line facts), and finish the step in progress — the task is not complete, a handover or a HANDOFF block carries it on. " +
				"If a fold or handover was committed within the last turn, this tier may reflect pre-fold pressure — the next turn carries the reduced history; do not re-verify with broad reads.";
			return foldUnavailable ? `${line} ${NO_FOLD_VALVE}` : line;
		}
		const line =
			"[SWITCHMAN:WATERMARK] hard tier: stop broad reading (read/glob/grep are budget-limited this turn) and prepare the change of hands — open no new ground, persist the task ledger under .dsh-switchman/ (done / not done, with file:line facts), and finish the step in progress; the task is not complete, a handover or a HANDOFF block carries it on. " +
			"If a fold or handover was committed within the last turn, this tier may reflect pre-fold pressure — the next turn carries the reduced history; do not re-verify with broad reads.";
		return foldUnavailable ? `${line} ${NO_FOLD_VALVE}` : line;
	}
	// force: a dynamic verdict shares the fixed force wording verbatim — the
	// mandatory change of hands is identical, only the trigger reason differs.
	const lines = ["[SWITCHMAN:WATERMARK] force tier: MANDATORY change of hands now — end this turn promptly from what you already hold and state plainly which parts of the task are unfinished; the task is NOT complete because this line arrived."];
	const phase = status?.phase;
	if (phase === "backup") {
		lines.push(`context handover running: writing the handover document…`);
	} else if (phase === "compacting") {
		lines.push(`context handover running: compaction in progress (retries while the turn is still running)…`);
	} else if (phase === "continuation") {
		lines.push(`context handover completing: waking this session to fill in the document and continue the task…`);
	} else if (status?.autoHandover) {
		lines.push(
			status?.cooldown
			? `automatic handover is cooling down; run /ctx-handover${status?.tool ? " or call the ctx_handover tool" : ""} to force one now.`
			: `an automatic context handover (document + compaction + continuation) is armed and will fire at the next step boundary${status?.tool ? "; calling the ctx_handover tool triggers it immediately" : ""}; the continuation carries the unfinished part on.`,
		);
	} else {
		lines.push(`run /ctx-handover${status?.tool ? " or call the ctx_handover tool" : ""} to trigger a manual context handover.`);
	}
	return lines.join("\n");
}

/** Subagent-session live line: the same tiers as the root line, directive
 * text only — no numbers (see the policy note above). Pausing never
 * applies to subagents (oc index.ts:187-190). */
function renderSubWatermark(level, { foldUnavailable = true } = {}) {
	if (level === "ok") return "";
	// Fold mode (2026-12-27): soft/hard stay silent — folding manages the
	// child's context; only the force line (a HANDOFF) and the read-cap line
	// can arrive. The ladder itself is the no-fold variant.
	if (level === "soft") return foldUnavailable ? "[SWITCHMAN:WATERMARK] soft tier: keep reads narrow and drop bulky raw output." : "";
	if (level === "hard") {
		if (!foldUnavailable) return "";
		return "[SWITCHMAN:WATERMARK] hard tier: stop broad reading (read/glob/grep are budget-limited this turn) and prepare the change of hands — open no new ground, finish the step in progress, and return with the HANDOFF block (completed / key findings (file:line) / remaining / next steps).";
	}
	return (
		"[SWITCHMAN:WATERMARK] force tier: stop reading and change hands now — return the HANDOFF block; the task is NOT complete because this line arrived.\n" +
		"End the FINAL message with a HANDOFF block: header '[SWITCHMAN:HANDOFF] status: partial' when any part of the task remains (else 'status: complete'), then completed / key findings (file:line) / remaining (one bullet per open item) / next steps."
	);
}

/** Scaled subagent tiers for one session: root baseline, optional static
 *  force override, then capped by the subagent's OWN model window (ratio ×
 *  window), so a small-window child model gets proportionally earlier tiers
 *  instead of inheriting tiers sized for the root model. Scaling can only
 *  TIGHTEN (min), never loosen; soft/hard shrink by the same factor to
 *  preserve tier spacing. Window resolution is async, so the render path
 *  reads a primed cache and primes in the background on miss — first
 *  renders fall back to the static tiers (fail-open). Shared by the live
 *  line and the handoff-continuation resume verdict. */
function subagentTiersFor(ctx, config, state, sessionId) {
	const th = readThresholds(config);
	const subForce = readBool(config.wmSubagentCap, true) ? readNumber(config.wmSubagentForceTokens, 0) : 0;
	return scaleSubagentTiers(
		subForce > 0 ? { ...th, force: subForce } : { ...th },
		subagentWindowTokens(ctx, state, sessionId),
		readNumber(config.wmSubagentWindowRatio, 0.75),
	);
}

/** Default per-read ceiling while a fold engine is active (2026-12-27; per
 *  read instead of per turn since 2026-12-27): estimated tokens one
 *  read/glob/grep result may show. A larger result is cut to the cap and the
 *  notice names where to go on — the turn is never refused, because the
 *  fold engine applies its view before every model request and so keeps up
 *  with a turn that reads on chunk by chunk. The first cut, a per-turn
 *  ceiling, stopped the turn instead and left the task waiting for the
 *  next user message. bash is accounted but never cut, as in the no-fold
 *  ladder. 8000 since 2026-12-27 (20000 through 1.19.0): the host read tool
 *  caps one result near 15k tokens on the installed DSH, so a 20000 cap
 *  never fired for `read`, and the protected tail is counted in messages —
 *  a smaller single result lowers the un-foldable floor. */
const WM_FOLD_READ_CAP_TOKENS = 8000;

/** Age limit for a child's context reading at the resume verdict: the
 *  child has ended, so its last wire-domain sample is simply its last one. */
const RESUME_SAMPLE_MAX_AGE_MS = 3_600_000;

/** The `offset` a cut read asked for (1-based line number). A call that names
 *  none starts at the first line, and so does one naming anything but a
 *  positive integer: both read as 1. `ToolExecutionInput.arguments`,
 *  object-shaped or JSON text. */
function requestedOffsetOf(exec) {
	const raw = exec?.arguments;
	let args = raw;
	if (typeof raw === "string") {
		try {
			args = JSON.parse(raw);
		} catch {
			return 1;
		}
	}
	const offset = args !== null && typeof args === "object" && !Array.isArray(args) ? Number(args.offset) : NaN;
	return Number.isInteger(offset) && offset > 0 ? offset : 1;
}

/** Where a cut `read` result continues. The read tool prints every line
 *  with its number in a gutter (`NNN: text`): the last number the kept
 *  text shows is where the next chunk starts (that line's own text may be
 *  cut), and how many numbered lines fit, less a margin, is the limit to
 *  suggest. An unnumbered result (grep, glob) reads as unknown. */
function readProgressOf(exec, content) {
	let last = null;
	let lines = 0;
	for (const block of Array.isArray(content) ? content : []) {
		if (block?.type !== "text" || typeof block.text !== "string") continue;
		for (const line of block.text.split("\n")) {
			const match = /^\s*(\d{1,7})[:\t→│|]/.exec(line);
			if (!match) continue;
			last = Number(match[1]);
			lines += 1;
		}
	}
	if (last === null) return null;
	// The first requested line alone filled the cut: its number IS the
	// requested offset, and "read from there again" would repeat the same
	// cut. No offset advice then — the notice falls back to smaller reads.
	if (!(last > requestedOffsetOf(exec))) return null;
	return { next: last, limit: Math.max(20, Math.floor(lines * 0.9)) };
}

function renderReadCapTruncated(kept, tokens, cap, progress = null) {
	const head = `[SWITCHMAN:WATERMARK] read-cap: this one read is over the per-read guardrail (cap ${Math.round(cap)} tokens), so the result above keeps its first ${Math.round(kept)} of its ${Math.round(tokens)} tokens.`;
	const how = progress
		? ` Go on reading in this same turn, in chunks that fit: read with offset ${progress.next} and limit ${progress.limit}, step the offset forward by the lines each chunk shows, and stop at the end of the file — never re-read the same range.`
		: " Go on in this same turn with smaller reads: narrow the pattern, the path or the include filter, or read the file in ranges — never re-run the same query.";
	return (
		head +
		how +
		" Folding runs between steps: the cap shapes one result, never the turn or the task."
	);
}

/** Keep at most `allowanceTokens` (TOKENS_PER_CHAR estimate) of an accepted
 *  tool result's text blocks, in order; non-text blocks pass untouched. */
function truncateReadContent(content, allowanceTokens) {
	let chars = Math.floor(allowanceTokens / TOKENS_PER_CHAR);
	const out = [];
	for (const block of content) {
		if (block === null || typeof block !== "object" || block.type !== "text" || typeof block.text !== "string") {
			out.push(block);
			continue;
		}
		if (chars <= 0) continue;
		if (block.text.length <= chars) {
			chars -= block.text.length;
			out.push(block);
			continue;
		}
		let text = block.text.slice(0, chars);
		// A cut between the two units of a surrogate pair would end the
		// result on a lone high surrogate; that unit waits for the next chunk.
		const last = text.charCodeAt(text.length - 1);
		if (last >= 0xd800 && last <= 0xdbff) text = text.slice(0, -1);
		out.push({ ...block, text });
		chars = 0;
	}
	return out;
}

/** What the later `tools/post-execute` handlers decided, when a branch that
 *  appends to or cuts the content must hand it back untouched. DSH's decision
 *  is `accept` or `block` (`PostToolDecision`): a `block` — the content must
 *  not reach the model — and an `accept` that replaces the value would both
 *  be undone by building on the tool's own content again. Null otherwise. */
function untouchedDecision(downstream) {
	if (downstream === null || typeof downstream !== "object") return null;
	if (downstream.kind === "block") return downstream;
	if (downstream.kind === "accept" && Object.hasOwn(downstream, "value")) return downstream;
	return null;
}

/** The accept a content branch builds on: the downstream accept — the content
 *  it replaced, or else the tool's own content under its other fields (its
 *  additional contexts) — or, when nothing downstream decided, a fresh accept
 *  around the tool's content. Call it after `untouchedDecision`. */
function contentBase(downstream, result) {
	if (downstream !== null && typeof downstream === "object" && downstream.kind === "accept") {
		return Array.isArray(downstream.content) ? downstream : { ...downstream, content: result.content };
	}
	return { kind: "accept", content: result.content };
}

/** Freshness TTL for resolved subagent model windows (same cadence as the
 *  trim engine's windowCache: 10 minutes, negative results cached too). */
const SUB_WINDOW_TTL_MS = 600_000;

/** Synchronously read the resolved context window (tokens) of the model a
 *  subagent session is running on, or null when unknown/stale. On a cache
 *  miss it primes the resolution in the background and returns null — the
 *  first render falls back to the static tiers (fail-open), later renders
 *  see the scaled tiers. Resolution goes through ctx.get("llm").
 *  resolveModelInfo, the same DSH channel the trim engine uses. */
function subagentWindowTokens(ctx, state, sessionId) {
	try {
		const route = recentTrimModelOf(sessionId);
		if (route === null) return null;
		const key = `${route.provider}/${route.model}`;
		const now = Date.now();
		const entry = state.subWindow.get(key);
		if (entry !== undefined && now - entry.at < SUB_WINDOW_TTL_MS) return entry.value;
		if (entry === undefined || entry.priming !== true) {
			// Occupy the slot so concurrent renders do not fan out resolutions;
			// at=0 keeps the read path treating it as a miss until primed.
			state.subWindow.set(key, { value: null, at: 0, priming: true });
			void primeSubagentWindow(ctx, state, route, key);
		}
		return null;
	} catch {
		return null;
	}
}

/** Async window resolution backing subagentWindowTokens; stores the raw
 *  resolved window (null when unknown — negative-cached for the same TTL). */
async function primeSubagentWindow(ctx, state, route, key) {
	try {
		const llm = ctx.get?.("llm", false);
		// Host contract: resolveModelInfo(provider, model) takes TWO strings. The
		// object shape threw NO_ADAPTER and subagent window scaling silently fell
		// back to static tiers (found 2026-11-14; same contract every other
		// call site already follows).
		const info = await llm?.resolveModelInfo?.(route.provider, route.model);
		const windowTokens = info?.context?.contextWindow;
		const value = Number.isFinite(windowTokens) && windowTokens > 0 ? windowTokens : null;
		state.subWindow.set(key, { value, at: Date.now() });
		if (state.subWindow.size > 200) state.subWindow.delete(state.subWindow.keys().next().value);
	} catch {
		state.subWindow.set(key, { value: null, at: Date.now() });
	}
}

/** Pure subagent tier scaling (exported for tests): cap force at
 *  windowTokens × ratio and shrink soft/hard by the same factor (floored at
 *  1000/2000) so tier spacing and ordering survive the shrink. Tighten-only:
 *  a null/non-positive window, a cap ≥ the input force, or a cap below 3000
 *  returns the tiers unchanged (fail-open). */
export function scaleSubagentTiers(th, windowTokens, ratio) {
	const subTh = { ...th };
	if (!Number.isFinite(windowTokens) || windowTokens <= 0) return subTh;
	const cap = Math.floor(windowTokens * ratio);
	if (cap < subTh.force && cap >= 3000) {
		const factor = cap / subTh.force;
		subTh.soft = Math.max(1000, Math.floor(subTh.soft * factor));
		subTh.hard = Math.max(2000, Math.floor(subTh.hard * factor));
		subTh.force = cap;
	}
	return subTh;
}

/** Whole live line for one assembly (the tail context); "" whenever anything
 * needed is missing or the session sits at the silent ok tier. */
function renderWatermarkContext(ctx, config, state, agent) {
	try {
		const sessionId = sessionIdOf(agent);
		if (sessionId === null || agent.session === undefined) return "";
		const th = readThresholds(config);
		const { used, warm } = measureReading(ctx, agent);
		if (used === null) return "";
		if (!isRoot(ctx, agent)) {
			const subTh = subagentTiersFor(ctx, config, state, sessionId);
			// Fold mode (2026-12-27): soft/hard stay silent for a child too —
			// folding manages its context — so only the force line (a
			// HANDOFF) and the read-cap line can arrive.
			return renderSubWatermark(levelOf(used, subTh), { foldUnavailable: foldUnavailableOf(config) });
		}
		// Soft-tier start-of-session baseline (see SOFT_HEADROOM_TOKENS): the
		// first PROVIDER-ANCHORED (warm) root reading of a session is its
		// wire-domain starting mass. A cold pre-first-response reading
		// (measureReading) under-counts by the whole opening mass; taken as the
		// baseline it left the line at "tiny + headroom", i.e. the absolute
		// soft line, so the headroom never reached the heavy sessions it was
		// added for. Recorded once per process and never lowered by a
		// fold/handover — a session that already showed the soft line keeps
		// showing it (no flapping across folds), and a fresh session is still
		// silent at its start.
		const priorBaseline = state.softBaseline.get(sessionId) ?? (warm === true ? used : undefined);
		if (priorBaseline !== undefined && !state.softBaseline.has(sessionId)) state.softBaseline.set(sessionId, priorBaseline);
		const softTh = { ...th, soft: softThresholdFor(th, priorBaseline, noFoldTiersOn(config)) };
		// rootTierOf feeds the dynamic layer (samples + verdict) as well as
		// the fixed ladder; pass the session soft line so the fixed tier alone
		// decides soft, while hard/force — the only tiers the gates act on —
		// keep their absolute thresholds.
		const { level, reason } = rootTierOf(state, config, sessionId, used, softTh, true, warm);
		// P2 ③ observability: log the adaptive cache window when it changes.
		// Host logger only — never model-injected (MODEL-VISIBILITY policy).
		noteCacheWindow(ctx, config, state, sessionId);
		noteNoFoldLadder(ctx, config, state, sessionId);
		if (level === "ok") return "";
		if (state.paused.has(sessionId)) return PAUSED_LINE;
		// Fold mode (2026-12-27): the root's soft/hard lines stay silent too —
		// folding manages the context; only the force line (a handover) and
		// the read-cap line can arrive (PROTOCOL_ROOT_TEXT).
		if (!foldUnavailableOf(config) && level !== "force") return "";
		const live = handoverOf(sessionId);
		const elapsed = Date.now() - (state.lastHandover.get(sessionId) ?? 0);
		return renderRootWatermark(level, {
			autoHandover: readBool(config.wmAutoHandover, true),
			phase: live?.phase,
			attempt: live?.attempt,
			cooldown: elapsed < HANDOVER_COOLDOWN_MS,
			tool: state.handoverTool ?? undefined,
			reason,
		}, { foldUnavailable: foldUnavailableOf(config) });
	} catch {
		return "";
	}
}

// ---- per-turn read accounting ----------------------------------------------

/** Estimated tokens in one tool result (content text blocks, else stringified value). */
function resultTokens(result) {
	try {
		let chars = 0;
		if (Array.isArray(result?.content)) {
			for (const block of result.content)
				if (block?.type === "text" && typeof block.text === "string") chars += block.text.length;
		} else if (result?.value !== undefined && result.value !== null) {
			try {
				chars = JSON.stringify(result.value).length;
			} catch {
				chars = String(result.value).length;
			}
		}
		return Math.round(chars * TOKENS_PER_CHAR);
	} catch {
		return 0;
	}
}

/** Add tokens to a session's turn account (idle window resets it). */
function accountRead(state, sessionId, tokens, now = Date.now()) {
	const prior = state.readUsed.get(sessionId);
	if (prior !== undefined && now - prior.at > IDLE_RESET_MS) {
		state.readUsed.set(sessionId, { used: tokens, at: now });
		return state.readUsed.get(sessionId);
	}
	if (prior === undefined) {
		const entry = { used: tokens, at: now };
		state.readUsed.set(sessionId, entry);
		return entry;
	}
	prior.used += tokens;
	prior.at = now;
	return prior;
}

/** Current turn usage for a session (idle-expired accounts read as zero). */
function turnUsed(state, sessionId, now = Date.now()) {
	const entry = state.readUsed.get(sessionId);
	if (entry === undefined || now - entry.at > IDLE_RESET_MS) return 0;
	return entry.used;
}

// ---- layer -----------------------------------------------------------------

/** Mount the context-watermark layer: banner section, budget gates, auto
 *  handover, and the three /ctx-* commands. */
function applyContextWatch(ctx, config) {
	/** Process-lifetime session state (never persisted). */
	const state = {
		paused: new Set(),
		inflight: new Set(),
		handoverTool: null,
		lastHandover: new Map(),
		readUsed: new Map(),
		samples: new Map(), // sessionId -> rolling [{ t, tokens }] growth samples (dynamic watermark)
		warmSessions: new Set(), // sessionId -> has produced a provider-anchored reading (growth-series domain gate, measureReading)
		softBaseline: new Map(), // sessionId -> first root wire measurement (soft-tier start baseline, SOFT_HEADROOM_TOKENS)
		noFoldLadder: new Map(), // sessionId -> last logged derived ladder (noteNoFoldLadder)
		cacheWindow: new Map(), // sessionId -> last logged adaptive cache window (P2 ③ observability)
		subWindow: new Map(), // "provider/model" -> { value: number|null, at } — resolved subagent model windows (see subagentWindowTokens)
	};
	const warn = (message) => ctx.logger?.warn?.(`dsh-switchman: ${message}`);

	// §4.6 handoff split: the plugin-controllable surface of a DSH handover
	// is the instruction text — the document template written just before
	// compaction and the continuation fill-in prompt armed after the wake.
	// OFF → byte-identical legacy text at both sites; ON (default since
	// 2026-11-20) → the handoff_min/handoff_full two-level content spec.
	// Reads the live volatile config each time, so a settings change needs
	// no remount.
	const handoffSplitOn = () => config?.wmHandoffSplit === true;

	// --- A. watermark: byte-stable head protocol + live tail context --------
	// KV-cache invariant (see the file header): everything before the
	// conversation history must stay byte-identical for the whole session,
	// so the head section carries only static protocol text — the root head
	// picks one of two static variants by fold availability (per config,
	// never per turn; see rootProtocolText) — while ALL live numbers travel
	// as runtime context. DSH joins contexts into the
	// "Current runtime context" snapshot and appends it at the tail as a new
	// user message only when its text changes — append-only by construction,
	// the cached prefix is never touched.
	ctx.systemPrompt.section({
		name: "switchman:watermark",
		order: 10500,
		interpolate: false,
		text: (context) => (isRoot(ctx, context?.agent) ? rootProtocolText(config) : subProtocolText(config)),
	});
	// Capability check first: on a host without the runtime-context API an
	// optional chain would short-circuit silently — the live watermark line
	// would vanish with no log at all. Warn once so it stays diagnosable.
	if (typeof ctx.systemPrompt?.context !== "function") {
		warn("systemPrompt.context API unavailable on this DSH host — live watermark line disabled (static head protocol remains)");
	} else {
		try {
			ctx.systemPrompt.context({
				name: "switchman:watermark",
				// After the core placements (WORKING_DIRECTORY 100 … WEB_SURFACE
				// 210), so the watermark line closes the snapshot.
				order: 300,
				required: true,
				interpolate: false,
				text: (context) => renderWatermarkContext(ctx, config, state, context?.agent),
			});
		} catch (error) {
			warn(`watermark context registration failed: ${error?.message ?? error}`);
		}
	}
	// --- handoff continuation (2026-12-27) -----------------------------------
	// Mechanical half of "handoff is not completion" (host/doctrine.js §2):
	// tracks the partial HANDOFF blocks children return and keeps a
	// [SWITCHMAN:HANDOFF] runtime line in the parent until it dispatches the
	// continuation. Observe-only — nothing here starts or resumes a child.
	applyHandoffContinuation(ctx, {
		sessionIdOf,
		foldUnavailableOf: () => foldUnavailableOf(config),
		// Resume-verdict inputs: the child's last measured context (wire
		// domain) against its own scaled soft tier.
		contextTokensOf: (childId) => recentTrimPromptTokensOf(childId, RESUME_SAMPLE_MAX_AGE_MS),
		softTierOf: (childId) => subagentTiersFor(ctx, config, state, childId).soft,
	});

	// --- C. handover execution: borrow the session's own /compact -----------
	// The desktop profile provides compaction ONLY inside each preset's
	// per-agent isolated group (isolate: { compaction: true }), where the
	// per-agent command-compact /compact command lives; a root plugin cannot
	// inject or resolve that service (inject would wait forever; property/get
	// access throws). The sanctioned bridge is the commands registry itself:
	// ctx.commands.find(agent, "compact") merges that agent's scoped layer and
	// returns the definition whose handler closure already carries the right
	// composition context with compaction injected.
	/** Find the agent's scoped /compact definition without invoking it. */
	const compactDefinition = (agent) => {
		try {
			const definition = ctx.commands?.find?.(agent, "compact");
			return typeof definition?.handler === "function" ? definition : undefined;
		} catch {
			return undefined;
		}
	};

	const sessionCompact = (agent, commandId, signal) => {
		const definition = compactDefinition(agent);
		if (definition === undefined) return undefined;
		const invocation = Object.freeze({
			commandId,
			agent,
			rawInput: "",
			attachments: Object.freeze([]),
			// The borrowed /compact handler (and compactNow behind it) touches
			// signal.throwIfAborted()/aborted unconditionally; the auto path
			// has no real signal, so always carry a fresh un-aborted one.
			signal: signal ?? new AbortController().signal,
		});
		return Promise.resolve(definition.handler(invocation));
	};

	/** First {provider, model} route of a volatile pool field, or null. */
	const firstPoolRoute = (field) => {
		const raw = readValue(field);
		const first = Array.isArray(raw) ? raw[0] : undefined;
		if (first === null || typeof first !== "object") return null;
		return typeof first.provider === "string" && typeof first.model === "string" ? first : null;
	};

	/** One handover-document path per handover run (stamp frozen at run
	 *  start so refreshes overwrite the same file). Null when the session
	 *  exposes no usable cwd. */
	const handoverDocPath = (agent, sessionId) => {
		const cwd = agent?.session?.header?.cwd;
		if (typeof cwd !== "string" || cwd === "") return null;
		const stamp = new Date().toISOString().replace(/[:.]/gu, "-");
		const short = sessionId.replace(/^session-/u, "").slice(0, 8) || sessionId;
		return join(cwd, ".dsh-switchman", "handover", `${stamp}-${short}.md`);
	};

	/** Write (or refresh) the handover document as the LAST action before
	 *  a compaction attempt — enumerate, write, compact, nothing mutating
	 *  in between. The old flow wrote the skeleton once, up front, and
	 *  then sat through the idle-retry loop while the triggering turn
	 *  kept executing: dispatches issued in that window MATERIALIZED into
	 *  the catalog only around the post-compaction resume, invisible to
	 *  both the old snapshot and the compacted agent, which then
	 *  re-dispatched live work (incident 2026-10-05). Refreshing on every
	 *  attempt keeps the document truthful at the moment compaction
	 *  actually lands while still capturing state strictly BEFORE
	 *  compaction destroys it. `live` entries are { id, label, mode,
	 *  state } from enumerateLiveSubagents. Returns the path on success,
	 *  null on failure (fail-open: never blocks compaction). */
	const writeHandoverDoc = (path, sessionId, backupId, used, live) => {
		if (path === null) return null;
		const liveSection =
			Array.isArray(live) && live.length > 0
				? [
						`## Live background subagents (captured immediately before the compaction attempt — still alive)`,
						``,
						...live.map(
							(child) =>
								`- \`${child.id}\`${child.label ? ` — ${child.label}` : ""}${child.mode ? ` (${child.mode})` : ""} — ${child.state === "running" ? "RUNNING" : "PENDING (dispatched, no open step yet)"}. Collect its report when it settles (in-session completion notice, or read its session record at ${sessionRecordPath(child.id)}) before re-dispatching anything similar — do not duplicate live work.`,
						),
						`How to address and re-check them:`,
						``,
						`- These are subagent children, not teammates. While the Agent-Teams bundle is active, send_message({ target }) resolves teammate names only — it will always answer "active teammate ... not found" for these ids. That error says nothing about the child's health: do not conclude it is dead, and do not re-dispatch while it is alive.`,
						`- Re-check liveness against the child's record JSON (exact paths — note the leading record.): running iff record.rows.sessionStats.val.openStep !== null; settled (nothing pending) iff record.rows.turnBoundary.val.lastStepBoundary.kind === "end"; anything else with an existing record is pending. One-liner: python3 -c 'import json;d=json.load(open("<DSH_HOME>/storages/session_projcache/sessions/<childId>.json"))["record"]["rows"];print("running" if (d.get("sessionStats") or {}).get("val",{}).get("openStep") else ("settled" if (((d.get("turnBoundary") or {}).get("val") or {}).get("lastStepBoundary") or {}).get("kind")=="end" else "pending"))'`,
						`- The catalog record.rows.subagentCatalog.val.head.values of THIS session lists every child ever dispatched from it (ids, labels, childCreatedAt timestamps). Entries younger than the handover time are dispatches the pre-compaction captures could not see — treat them as your own live work, never as candidates for re-dispatch.`,
						`- Report tail: <DSH_HOME>/sessions/<workspace-slug>/<childId>/session.v4.jsonl.zstd (zstd-compressed JSONL; the workspace slug is the dash-encoded session cwd). The last assistant/message records hold interim and final reports.`,
						``,
					]
				: [
						`## Live background subagents`,
						``,
						`- None live at the last capture. If the compaction summary mentions dispatched subagents anyway, they materialized after it: re-check the session catalog (record.rows.subagentCatalog) before re-dispatching anything.`,
						``,
					];
		try {
			mkdirSync(dirname(path), { recursive: true });
			writeFileSync(
				path,
				[
					`# SWITCHMAN handover — ${sessionId}`,
					``,
					`- handed over at: ${new Date().toISOString()} (document refreshed before every compaction attempt)`,
					`- context used before compaction: ~${used ?? "unknown"} tokens`,
					`- backup snapshot: none — the append-only session log holds the full pre-handover history`,
					``,
					...liveSection,
					// §4.6 handoff split: OFF → legacy "Task state" bytes verbatim
					// (zero diff); ON → handoff_min (required, sync) + handoff_full
					// (optional, skip-without-blocking) content spec.
					// §4.6 handoff split + §5 P2 ① cost attribution profile: OFF (either
					// switch) → legacy/split bytes verbatim; ON → the measured profile
					// block is spliced under the handoff_full cost-profile bullet.
					...taskStateLines(handoffSplitOn(), costProfileSection(sessionId, config)),
				].join("\n"),
				"utf8",
			);
			return path;
		} catch (error) {
			warn(`handover document write failed: ${error?.message ?? error}`);
			return null;
		}
	};

	/** One-shot delayed re-checks after the continuation is armed. A
	 *  dispatch from the pre-handover turn can materialize in the very
	 *  instants around the post-compaction resume — after the final
	 *  enumeration but before the woken agent looks. Two cheap probes
	 *  (20 s / 75 s) compare the catalog against everything already
	 *  announced; anything new is appended to the handover document AND
	 *  pushed to the session as a followup so the agent learns its
	 *  deferred dispatch exists before it can re-dispatch. Best-effort:
	 *  process-lifetime timers, fail-open, never throws. */
	const scheduleMaterializationRecheck = (agent, sessionId, backupId, docFile, known) => {
		const knownIds = new Set([backupId ?? "", ...(known ?? []).map((child) => child.id)]);
		const check = async (tag) => {
			try {
				const fresh = (await enumerateLiveSubagents(ctx, sessionId)).filter((child) => !knownIds.has(child.id));
				if (fresh.length === 0) return;
				for (const child of fresh) knownIds.add(child.id);
				const lines = fresh.map(
					(child) =>
						`${child.id}${child.label ? ` (${child.label})` : ""} [${child.state}] → record ${sessionRecordPath(child.id)}`,
				);
				if (docFile !== null) {
					try {
						appendFileSync(
							docFile,
							[
								``,
								`## Post-wake refresh (${new Date().toISOString()})`,
								``,
								`- ${fresh.length} dispatched subagent(s) materialized AFTER the wake-time enumeration:`,
								...lines.map((line) => `- ${line}`),
								`- These are pre-handover dispatches of this same session, now alive. Collect their results; do NOT re-dispatch.`,
								``,
							].join("\n"),
							"utf8",
						);
					} catch {
						/* document append is best-effort */
					}
				}
				agent.followup({
					id: randomUUID(),
					role: "user",
					content: [
						{
							type: "text",
							text: `[SWITCHMAN:HANDOVER-REFRESH] ${fresh.length} dispatched subagent(s) materialized after the handover snapshot — dispatched before the wake or by the just-woken agent itself — either way live work of this session the handover document could not have listed: ${lines.join("; ")}. They are ALIVE. Collect their results (each record path is listed; a "running" child will send a completion notice, a "pending" one has not started its first turn yet); do NOT re-dispatch this work.`,
						},
					],
					source: { kind: "user" },
				});
				await ctx.sessions?.flush?.(agent.session);
			} catch (error) {
				warn(`handover materialization recheck (${tag}) failed: ${error?.message ?? error}`);
			}
		};
		setTimeout(() => void check("20s"), 20_000);
		setTimeout(() => void check("75s"), 75_000);
	};

	/** Manual handover final step — wake the freshly compacted session: one
	 *  followup user message (the same delivery channel the schedule service
	 *  uses: agent.followup + sessions.flush) instructs the agent to fill
	 *  in the handover document from the compaction summary now in context
	 *  and continue the unfinished task. `live` is the post-compaction
	 *  enumeration; `appeared` are its members that were NOT in the last
	 *  pre-compaction capture — dispatches from the triggering turn that
	 *  only materialized during the compaction window, called out so the
	 *  agent can never mistake them for un-dispatched work. */
	const armContinuation = async (agent, backupId, docFile, live, appeared) => {
		if (typeof agent?.followup !== "function") {
			warn("handover continuation skipped: agent exposes no followup()");
			return;
		}
		const liveCount = Array.isArray(live) ? live.length : 0;
		const appearedCount = Array.isArray(appeared) ? appeared.length : 0;
		const liveSentence =
			liveCount === 0
				? `No dispatched background subagents were live when the compaction landed.`
				: docFile !== null
					? `${liveCount} dispatched background subagent(s) are LIVE and listed in the handover document — collect their results (in-session completion notices, or their session records) instead of re-dispatching duplicate work. The document explains the exact liveness re-check (record.rows paths plus a paste-ready one-liner) and each transcript tail; a send_message "active teammate not found" error is NOT evidence of death.`
					: `${liveCount} dispatched background subagent(s) are LIVE (the handover document could not be written; inline list): ${live
							.map(
								(child) =>
									`${child.id}${child.label ? ` (${child.label})` : ""} [${child.state}] → record ${sessionRecordPath(child.id)}`,
							)
							.join("; ")} — collect their results instead of re-dispatching duplicate work (records live under ${sessionRecordsDir()}/<childId>.json).`;
		const appearedSentence =
			appearedCount > 0
				? `${appearedCount} of them were dispatched before the handover but only MATERIALIZED during the compaction window (catalog entries stamped late) — they are this session's own deferred dispatches, alive; collect them, never re-dispatch their tasks.`
				: `If the compaction summary mentions dispatched subagents that are NOT listed above, they materialized after this enumeration — a post-wake recheck will announce them within seconds; do not re-dispatch anything before it fires.`;
		const instruction = [
			"[SWITCHMAN:HANDOVER] A context handover just completed for this session.",
			`The append-only session log holds the full pre-handover history (no fork snapshot).`,
			docFile !== null
				? `The handover document is at ${docFile}.`
				: `Create the handover document under .dsh-switchman/handover/ in the working directory.`,
			liveSentence,
			appearedSentence,
			// §4.6: ON names the required handoff_min fields explicitly and marks
			// handoff_full optional; OFF → the legacy sentence verbatim.
			handoverFillInstruction(handoffSplitOn(), config?.costProfileEnabled === true),
		].join(" ");
		try {
			agent.followup({
				id: randomUUID(),
				role: "user",
				content: [{ type: "text", text: instruction }],
				source: { kind: "user" },
			});
			await ctx.sessions?.flush?.(agent.session);
		} catch (error) {
			warn(`handover continuation failed: ${error?.message ?? error}`);
		}
	};

	/** The shared four-step handover (see the header comment), used by
	 *  manual /ctx-handover and the force-tier automation alike. The
	 *  compaction step retries on a growing backoff: both triggers usually
	 *  fire mid-turn, the runMaintenance behind the borrowed /compact only
	 *  accepts an IDLE agent, and "busy" arrives as a RESOLVED
	 *  {kind:"error"} (not a rejection) — so both branches funnel into
	 *  retryOrFail. Once the agent goes idle the compact lands before the
	 *  next turn's driver (maintenance latches wake requests by design).
	 *  The per-session phase map feeds the force-tier banner so the wait is
	 *  visible instead of silent. */
	const runHandover = async (agent, sessionId, commandId, signal, source = "manual") => {
		if (sessionId === null || agent?.session === undefined)
			return { kind: "error", text: "/ctx-handover: no active session" };
		if (state.inflight.has(sessionId))
			return { kind: "success", text: "[SWITCHMAN:WATERMARK] a handover is already in progress for this session." };
		if (compactDefinition(agent) === undefined)
			return {
				kind: "error",
				text: "/ctx-handover: this session's preset exposes no /compact command, so no compaction backend is reachable.",
			};
		state.inflight.add(sessionId);
		try {
			recordHandover(sessionId, { phase: "backup", source, at: Date.now() });
			// Backup = the append-only session log itself (full fidelity). The
			// old fork-snapshot step was removed 2026-11-05: the subagents
			// fork API (ctx.subagents.startContinuable) is absent from the
			// installed host, so the fork failed on every single run.
			const backupId = null;
			// One document path per handover run (the stamp freezes here so
			// refreshes overwrite the same file). The document itself is
			// written as the LAST action before every compaction attempt —
			// see attempt() below. Writing it here and then sitting through
			// the idle-retry loop is exactly how the 2026-10-05 incident
			// lost deferred dispatches: the triggering turn kept executing
			// after the snapshot, and its subagent dispatches materialized
			// into the catalog only around the post-compaction resume.
			const docPath = handoverDocPath(agent, sessionId);
			let docFile = null; // last successful document write
			let lastLive = []; // last pre-compaction enumeration
			const delays = [5_000, 15_000, 30_000, 60_000, 120_000, 300_000];
			const outcome = await new Promise((resolve) => {
				let attempts = 0;
				let attempting = false;
				let timer = null;
				let watchdog = null;
				let finished = false;
				let offStatus = null;
				const finish = (ok, reason) => {
					if (finished) return;
					finished = true;
					if (timer !== null) clearTimeout(timer);
					if (watchdog !== null) clearTimeout(watchdog);
					if (offStatus !== null) {
						try {
							offStatus();
						} catch {
							/* best-effort listener dispose */
						}
					}
					resolve({ ok, reason });
				};
				const attempt = async () => {
					if (finished || attempting) return;
					attempting = true;
					attempts += 1;
					if (timer !== null) {
						clearTimeout(timer);
						timer = null;
					}
					recordHandover(sessionId, { phase: "compacting", source, attempt: attempts, at: Date.now() });
					// The LAST pre-compaction action: re-enumerate and (re)write
					// the handover document, then immediately compact — nothing
					// mutating in between. On retries this re-captures anything
					// the triggering turn did while the loop waited for the
					// agent to go idle; the document is therefore truthful at
					// the exact moment compaction lands, yet still strictly
					// pre-compaction state.
					try {
						lastLive = await enumerateLiveSubagents(ctx, sessionId);
						docFile = writeHandoverDoc(docPath, sessionId, backupId, measureNow(ctx, agent), lastLive) ?? docFile;
					} catch {
						/* enumeration and the document must never block compaction */
					}
					let promise;
					try {
						promise = sessionCompact(agent, commandId ?? `switchman-${source}-${sessionId}`, signal);
					} catch (error) {
						attempting = false;
						finish(false, `handover failed to start: ${error?.message ?? error}`);
						return;
					}
					if (promise === undefined) {
						attempting = false;
						finish(false, "the per-agent /compact command disappeared");
						return;
					}
					const settleAttempt = (ok, reason) => {
						attempting = false;
						if (ok) {
							finish(true);
							return;
						}
						if (attempts <= delays.length) timer = setTimeout(attempt, delays[attempts - 1]);
						else finish(false, String(reason));
					};
					promise.then(
						(value) => {
							if (value !== null && typeof value === "object" && value.kind === "error") {
								settleAttempt(false, value.text ?? "compact returned an error result");
								return;
							}
							settleAttempt(true);
						},
						(error) => settleAttempt(false, error?.message ?? String(error)),
					);
				};
				// Promptness: the agent/status idle transition (the same event
				// the official compaction layer uses for overflow-retry
				// cleanup) attempts the moment the turn really ends; the
				// timers above stay as the backstop for missed or filtered
				// events. Status reads "idle" externally while our own
				// maintenance runs, and the `attempting` latch collapses
				// those re-entrant events.
				try {
					offStatus = ctx.on("agent/status", (payload) => {
						if (payload?.agent === agent && payload?.status === "idle") attempt();
					});
				} catch {
					/* timer-only fallback */
				}
				// Watchdog: a borrowed /compact that never settles would hold
				// the in-flight latch (and this listener) forever; 20 min is
				// far beyond any real compaction (~2 min observed) yet finite.
				watchdog = setTimeout(
					() => finish(false, "handover watchdog timeout — the borrowed /compact never settled"),
					20 * 60_000,
				);
				attempt();
			});
			if (!outcome.ok)
				return {
					kind: "error",
					text: `/ctx-handover: compaction failed — ${outcome.reason}`,
				};
			recordHandover(sessionId, { phase: "continuation", source, at: Date.now() });
			// The compaction rewrote the waterline: stale pre-handover samples
			// would poison the growth estimate, so the history restarts here.
			state.samples.delete(sessionId);
			// Final enumeration right after compaction settled: anything that
			// materialized during the compaction window (the deferred-dispatch
			// race the document refresh cannot fully close) is announced in
			// the wake instruction and appended to the document.
			const live = await enumerateLiveSubagents(ctx, sessionId);
			const knownIds = new Set([...lastLive.map((child) => child.id), backupId ?? ""]);
			const appeared = live.filter((child) => !knownIds.has(child.id));
			if (docFile !== null && appeared.length > 0) {
				try {
					appendFileSync(
						docFile,
						[
							``,
							`## Materialized during the compaction window (${new Date().toISOString()})`,
							``,
							`- ${appeared.length} dispatched subagent(s) appeared after the last pre-compaction capture:`,
							...appeared.map(
								(child) =>
									`- \`${child.id}\`${child.label ? ` — ${child.label}` : ""} — ${child.state === "running" ? "RUNNING" : "PENDING"} → record ${sessionRecordPath(child.id)}`,
							),
							`- Dispatched before the handover, materialized late — this session's own work, alive. Collect their results; do NOT re-dispatch.`,
							``,
						].join("\n"),
						"utf8",
					);
				} catch {
					/* append is best-effort; the wake instruction lists them too */
				}
			}
			await armContinuation(agent, backupId, docFile, live, appeared);
			scheduleMaterializationRecheck(agent, sessionId, backupId, docFile, live);
			const backupText = "session log (full pre-handover history; no fork snapshot)";
			return {
				kind: "success",
				text: `[SWITCHMAN:WATERMARK] handover complete — backup ${backupText}, document ${docFile ?? "agent-created"}, compaction done, continuation armed.`,
			};
		} catch (error) {
			return { kind: "error", text: `/ctx-handover failed: ${error?.message ?? error}` };
		} finally {
			clearHandover(sessionId);
			state.inflight.delete(sessionId);
		}
	};

	const maybeAutoHandover = (agent) => {
		try {
			const sessionId = sessionIdOf(agent);
			if (sessionId === null || agent.session === undefined) return;
			if (readBool(config.wmAutoHandover, true) !== true) return;
			if (state.paused.has(sessionId) || state.inflight.has(sessionId)) return;
			if (!isRoot(ctx, agent)) return;
			const now = Date.now();
			if (now - (state.lastHandover.get(sessionId) ?? 0) < HANDOVER_COOLDOWN_MS) return;
			const used = measureNow(ctx, agent);
			if (used === null) return;
			if (rootTierOf(state, config, sessionId, used, readThresholds(config), false).level !== "force") return;
			state.lastHandover.set(sessionId, now);
			runHandover(agent, sessionId, `switchman-auto-${sessionId}`, undefined, "auto").then(
				(result) =>
					ctx.logger?.[result?.kind === "error" ? "warn" : "info"]?.(
						`dsh-switchman: ${result?.text ?? "handover ended"}`,
					),
				(error) => warn(`auto handover crashed: ${error?.message ?? error}`),
			);
		} catch {
			/* fail-open: the banner still reports force */
		}
	};

	/** Fold-mode guardrail, post-execute (2026-12-27; per read since
	 *  2026-12-27): an accepted read/glob/grep result larger than
	 *  wmFoldReadCapTokens is cut to the cap and the read-cap notice
	 *  appended with where to go on; nothing is refused, the turn reads on.
	 *  The account drops the cut part (the model never sees it). Runs the
	 *  pipeline first — same reason as the no-fold warning branch below. */
	const foldReadCapAfter = (exec, result, entry, tokens, next) => {
		const cap = readNumber(config.wmFoldReadCapTokens, WM_FOLD_READ_CAP_TOKENS);
		if (!(cap > 0) || !(tokens > cap) || !Array.isArray(result?.content)) return next();
		entry.used -= tokens - cap;
		return (async () => {
			const downstream = await next();
			const untouched = untouchedDecision(downstream);
			if (untouched !== null) return untouched;
			const base = contentBase(downstream, result);
			try {
				const content = truncateReadContent(base.content, cap);
				return { ...base, content: [...content, { type: "text", text: renderReadCapTruncated(cap, tokens, cap, readProgressOf(exec, content)) }] };
			} catch (error) {
				// Fail open: the model gets the whole result after all, so the
				// account takes the cut part back.
				entry.used += tokens - cap;
				warn(`read cap cut failed open: ${error?.message ?? error}`);
				return base;
			}
		})();
	};

	// --- B+C. post-execute: account reads, cap-warn, trigger handover --------
	ctx.on("tools/post-execute", (exec, result, next) => {
		// [2026-12-27]-[the fold branch used to `return next()` inside the
		// try]-[a downstream handler throwing synchronously was caught and
		// the pipeline ran a second time. The decision is made inside the
		// try; `next()` is called exactly once, outside it — the rule the
		// handoff middlewares follow.]
		let settle = null;
		try {
			maybeAutoHandover(exec?.agent);
			const sessionId = sessionIdOf(exec?.agent);
			if (sessionId !== null && ACCOUNT_TOOLS.has(exec?.name ?? "")) {
				const tokens = resultTokens(result);
				const entry = accountRead(state, sessionId, tokens);
				if (GATED_TOOLS.has(exec.name) && !state.paused.has(sessionId)) {
					// Fold mode: the per-turn guardrail replaces the tier gate.
					if (!foldUnavailableOf(config)) settle = () => foldReadCapAfter(exec, result, entry, tokens, next);
					const budget = readNumber(config.wmReadBudgetTokens, 3500);
					const ceiling = budget * CEILING_MULTIPLE;
					// Fold mode has settled above: no tier measurement there.
					const used = settle !== null ? null : measureNow(ctx, exec.agent);
					const th = readThresholds(config);
					const wmLevel = used === null ? "ok" : rootTierOf(state, config, sessionId, used, th, false).level;
					if (
						settle === null &&
						entry.used >= ceiling &&
						used !== null &&
						(wmLevel === "hard" || wmLevel === "force") &&
						readString(config.wmDenyMode) !== "deny" &&
						Array.isArray(result?.content)
					) {
						// [2026-11-07]-[the warning branch used to return without
						// calling next()]-[that short-circuited every post-execute
						// handler downstream of the watermark (trim fork-link
						// accounting, subagent model annotation) on exactly the
						// turns that read the most. Run the pipeline first, then
						// append the warning to whatever the pipeline accepted.]
						settle = () => (async () => {
							const downstream = await next();
							const untouched = untouchedDecision(downstream);
							if (untouched !== null) return untouched;
							const base = contentBase(downstream, result);
							return {
								...base,
								content: [
									...base.content,
									{
										type: "text",
										text: `[SWITCHMAN:WATERMARK] read budget exceeded this turn (used ${Math.round(entry.used)}/${Math.round(ceiling)} tokens) — further reads may be denied; wrap up, or narrow the remaining reading to targeted ranges.`,
									},
								],
							};
						})();
					}
				}
			}
		} catch (error) {
			warn(`post-execute accounting failed: ${error?.message ?? error}`);
		}
		if (settle !== null) return settle();
		return next();
	});

	// --- B. pre-execute: deny over-budget reads at tier >= hard --------------
	ctx.on("tools/pre-execute", (exec, next) => {
		// [2026-12-27]-[the gate used to `return next()` inside the try]-[a
		// downstream handler throwing synchronously was caught and the
		// pipeline ran a second time. The decision is made inside the try;
		// `next()` is called exactly once, outside it — the handoff rule.]
		let deny = null;
		try {
			if (GATED_TOOLS.has(exec?.name ?? "")) {
				const sessionId = sessionIdOf(exec?.agent);
				if (sessionId !== null && !state.paused.has(sessionId)) {
					// Without a fold engine this tier gate is the guardrail,
					// refusing a read up front. With one nothing is refused
					// before the read: the cap is applied per read after
					// execution (post-execute) and a cut read goes on in the
					// same turn, so the gate must stay off in fold mode.
					if (foldUnavailableOf(config)) {
						const budget = readNumber(config.wmReadBudgetTokens, 3500);
						const ceiling = budget * CEILING_MULTIPLE;
						const used = turnUsed(state, sessionId) < ceiling ? null : measureNow(ctx, exec.agent);
						const level = used === null ? "ok" : rootTierOf(state, config, sessionId, used, readThresholds(config), false).level;
						if (used !== null && (level === "hard" || level === "force") && readString(config.wmDenyMode) === "deny") {
							deny =
								`[SWITCHMAN:WATERMARK] read budget exhausted this turn (used ${Math.round(turnUsed(state, sessionId))}/${Math.round(ceiling)}).` +
								` Wrap up, or narrow the remaining reading to targeted ranges.`;
						}
					}
				}
			}
		} catch (error) {
			warn(`read gate failed open: ${error?.message ?? error}`);
		}
		if (deny !== null) return { kind: "deny", reason: deny };
		return next();
	});

	// --- turn reset: a claimed inbox batch starts a fresh accounting turn ----
	ctx.on("agent/inbox/claimed", (payload) => {
		const sessionId = sessionIdOf(payload?.agent);
		if (sessionId !== null) state.readUsed.delete(sessionId);
	});

	// --- session disposal: release this session's per-session Maps (the
	// intent.js / ptc-bindings.js pattern; the growth-sample buffer is the
	// only new resident — readUsed/lastHandover/paused were process-lifetime
	// leaks before, now they leave with the session too).
	ctx.on("session/disposed", (session) => {
		try {
			const id = typeof session?.id === "string" ? session.id : null;
			if (id === null) return;
			state.samples.delete(id);
			state.warmSessions.delete(id);
			state.readUsed.delete(id);
			state.cacheWindow.delete(id); // P2 ③ adaptive-window log cache
			state.lastHandover.delete(id);
			state.paused.delete(id);
		} catch {
			/* cleanup is best-effort */
		}
	});
	// --- D. /ctx-pause, /ctx-resume, /ctx-handover ----------------------------
	ctx.commands.register({
		name: "ctx-pause",
		description: "Pause dsh-switchman watermark enforcement for this session (measurement continues).",
		handler: (invocation) => {
			const sessionId = sessionIdOf(invocation?.agent);
			if (sessionId === null) return { kind: "error", text: "/ctx-pause: no active session" };
			state.paused.add(sessionId);
			return {
				kind: "success",
				text: "[SWITCHMAN:WATERMARK] paused for this session — measurement continues, enforcement off. /ctx-resume restores it.",
			};
		},
	});
	ctx.commands.register({
		name: "ctx-resume",
		description: "Resume dsh-switchman watermark enforcement for this session.",
		handler: (invocation) => {
			const sessionId = sessionIdOf(invocation?.agent);
			if (sessionId === null) return { kind: "error", text: "/ctx-resume: no active session" };
			const wasPaused = state.paused.delete(sessionId);
			return {
				kind: "success",
				text: wasPaused
					? "[SWITCHMAN:WATERMARK] resumed for this session — thresholds and the read budget apply again."
					: "[SWITCHMAN:WATERMARK] was not paused; enforcement continues.",
			};
		},
	});
	ctx.commands.register({
		name: "ctx-handover",
		description: "Trigger a full context handover for this session now (document + compaction + continuation).",
		// Signal deliberately dropped (inspection W20): a turn-scoped
		// AbortSignal shared by every /compact retry turns a user cancel into
		// six straight failures walking the full ~530 s backoff ladder with a
		// misleading error text — the same reason the ctx_handover TOOL path
		// drops its turn signal. sessionCompact fabricates a fresh un-aborted
		// signal when none arrives; user cancel lets compaction finish, like
		// the tool path.
		handler: (invocation) =>
			runHandover(invocation?.agent, sessionIdOf(invocation?.agent), invocation?.commandId, undefined, "manual"),
	});

	// --- E. ctx_handover: the agent-callable front door to the same
	// four-step handover. The definition uses the register-level shape —
	// bare ctx.tools.register does not run defineTool's DSL compilation,
	// so parameters is a full object-root JSON Schema — and registers
	// best-effort: a validation rejection only skips the tool, never the
	// plugin. execute returns
	// fast on purpose — awaiting the compaction here would keep the agent
	// busy and starve the idle-only /compact — so the flow runs detached
	// and the result tells the model to end its turn immediately.
	try {
		ctx.tools?.register?.({
			name: "ctx_handover",
			description:
				"Trigger a full dsh-switchman context handover for this session NOW: write the handover document, compact this session at the idle boundary, then wake it to fill in the document and continue the task. Call it when the watermark banner reaches the force tier or the user asks for a handover, then END the turn immediately.",
			parameters: {
				type: "object",
				properties: {
					reason: {
						type: "string",
						description: "Why the handover is triggered now (e.g. 'force tier watermark reached', 'user request'). Optional.",
					},
				},
			},
			output: {
				schema: { type: "string" },
				render: (_args, value) => [{ type: "text", text: value }],
			},
			async execute(_args, exec) {
				const agent = exec?.agent;
				const sessionId = sessionIdOf(agent);
				// No exec.signal here on purpose: the compact must outlive the
				// calling turn, and a turn-scoped AbortSignal could abort it.
				runHandover(agent, sessionId, `switchman-tool-${sessionId ?? "session"}`, undefined, "tool").then(
					(result) =>
						ctx.logger?.[result?.kind === "error" ? "warn" : "info"]?.(
							`dsh-switchman: ${result?.text ?? "handover ended"}`,
						),
					(error) => warn(`ctx_handover handover crashed: ${error?.message ?? error}`),
				);
				return "[SWITCHMAN:WATERMARK] ctx_handover scheduled: handover document + compaction + continuation are running. END this turn now — reply briefly and call no more tools, so the compaction lands at the idle boundary. Your closing line must tell the user the handover is running in the background and will continue automatically (the session-header badge shows the live state) — otherwise the GUI looks idle during the handover window.";
			},
			presentCall: (args) => ({
				card: "generic",
				title: "Switchman context handover",
				kind: "other",
				rawInput: args,
			}),
		});
		state.handoverTool = "ctx_handover";
	} catch (error) {
		warn(`ctx_handover tool registration failed: ${error?.message ?? error}`);
	}
}

export {
	applyContextWatch,
	isRoot,
	PAUSED_LINE,
	foldUnavailableOf,
	PROTOCOL_ROOT_NO_FOLD_TEXT,
	PROTOCOL_ROOT_TEXT,
	rootProtocolText,
	PROTOCOL_SUB_TEXT,
	PROTOCOL_SUB_FOLD_TEXT,
	subProtocolText,
	renderRootWatermark,
	renderSubWatermark,
	requestedOffsetOf,
	readProgressOf,
	renderReadCapTruncated,
	truncateReadContent,
	WM_FOLD_READ_CAP_TOKENS,
	recordSample,
	readDynamicConfig,
	noteCacheWindow,
	noteNoFoldLadder,
	dynamicVerdictOf,
	combineTier,
	rootTierOf,
	measureReading,
	// Constraint-recognition layer (host/constraints.js): pure determinism
	// helpers reused for the context_pressure hit — no behavior change here.
	sessionIdOf,
	readThresholds,
	noFoldTiersOn,
	levelOf,
	softThresholdFor,
	WM_NO_FOLD_FORCE_RATIO,
	SOFT_HEADROOM_TOKENS,
};
