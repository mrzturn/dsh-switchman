// Wiring tests for the dynamic watermark tier (refactor guide 2026-11-19 §4.3):
// internal function-level coverage — no live sessions, fake state objects only.
// Fixed-ladder behavior must stay byte-identical whenever the dynamic signal is
// off, silent, or failing (fail-open).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
	applyContextWatch,
	combineTier,
	dynamicVerdictOf,
	levelOf,
	measureReading,
	noteCacheWindow,
	recordSample,
	rootTierOf,
	softThresholdFor,
	SOFT_HEADROOM_TOKENS,
} from "../../host/context-watch.js";

const TH = { soft: 80000, hard: 100000, force: 200000 };

function fakeConfig(overrides = {}) {
	return {
		wmDynamicEnabled: true,
		wmDynamicTurnsExpected: 2,
		wmDynamicLookback: 6,
		wmDynamicOutPerM: 4,
		wmDynamicAmortization: 1.75,
		...overrides,
	};
}

function fakeState() {
	return { samples: new Map(), paused: new Set() };
}

test("recordSample: dedups within the min interval and caps capacity", () => {
	const t0 = 1_000_000;
	let buf = recordSample([], 1000, t0, 4);
	assert.equal(buf.length, 1);
	// same reading within the interval → no duplicate point
	buf = recordSample(buf, 1000, t0 + 1000, 4);
	assert.equal(buf.length, 1);
	// moved reading → appended
	buf = recordSample(buf, 1200, t0 + 1000, 4);
	assert.equal(buf.length, 2);
	// capacity trims the oldest
	for (let i = 0; i < 6; i++) buf = recordSample(buf, 1300 + i, t0 + 2000 + i * 60_000, 4);
	assert.ok(buf.length <= 4);
	// garbage readings leave the buffer content unchanged (fresh copy, no append)
	assert.deepEqual(recordSample(buf, Number.NaN, t0, 4), buf);
	assert.deepEqual(recordSample(buf, -5, t0, 4), buf);
	assert.deepEqual(recordSample("junk", 5, t0, 4), [{ t: t0, tokens: 5 }]); // fresh buffer from valid reading
});

test("combineTier: dynamic verdict lifts the tier and carries its reason", () => {
	// growth lifts soft → hard, reason passes through
	assert.deepEqual(combineTier("soft", { advance: "hard", reason: "dynamic_growth" }), {
		level: "hard",
		reason: "dynamic_growth",
	});
	// ok → force lift
	assert.deepEqual(combineTier("ok", { advance: "force", reason: "dynamic_growth" }).level, "force");
	// tie keeps the fixed wording (reason dropped)
	assert.deepEqual(combineTier("hard", { advance: "hard", reason: "dynamic_growth" }), {
		level: "hard",
		reason: null,
	});
	// fixed dominance keeps the fixed tier and wording
	assert.deepEqual(combineTier("force", { advance: "hard", reason: "dynamic_growth" }), {
		level: "force",
		reason: null,
	});
	// no verdict / garbage verdict → fixed tier, fail-open
	assert.deepEqual(combineTier("soft", null), { level: "soft", reason: null });
	assert.deepEqual(combineTier("soft", { advance: 42 }), { level: "soft", reason: null });
});

test("dynamicVerdictOf: silent on no-signal inputs, fail-open on estimator errors", () => {
	// no samples yet / no reading / no config → null (fixed ladder only)
	assert.equal(dynamicVerdictOf({ samples: [], used: 50000, th: TH, dynamic: fakeConfig() }), null);
	assert.equal(dynamicVerdictOf({ samples: [], used: null, th: TH, dynamic: fakeConfig() }), null);
	assert.equal(dynamicVerdictOf({ samples: [], used: 50000, th: TH, dynamic: null }), null);
	// estimator throwing internally → null, never a crash
	const hostile = new Proxy([], { get() { throw new Error("boom"); } });
	assert.equal(dynamicVerdictOf({ samples: hostile, used: 50000, th: TH, dynamic: fakeConfig() }), null);
});

test("fixed ladder is untouched: flat samples and disabled switch both no-op", () => {
	const state = fakeState();
	const config = fakeConfig();
	// flat history → estimator silent → exact fixed tier
	assert.deepEqual(rootTierOf(state, config, "s", 50000, TH, false), { level: "ok", reason: null });
	assert.deepEqual(rootTierOf(state, config, "s", 90000, TH, false), { level: "soft", reason: null });
	// disabled switch → no computation AND no sample recorded
	const off = fakeState();
	const offCfg = fakeConfig({ wmDynamicEnabled: false });
	assert.deepEqual(rootTierOf(off, offCfg, "s", 90000, TH), { level: "soft", reason: null });
	assert.equal(off.samples.size, 0);
	// paused session behaves like the fixed-only ladder too
	const paused = fakeState();
	paused.paused.add("s");
	assert.deepEqual(rootTierOf(paused, config, "s", 90000, TH, false), { level: "soft", reason: null });
});

test("growth signal lifts fixed ok/soft into hard/force with the dynamic reason", () => {
	const config = fakeConfig({ wmDynamicTurnsExpected: 2 });
	const state = fakeState();
	// ~20k tokens per sampled turn → hard is 1 turn away from 90k (fixed soft)
	state.samples.set("s1", [
		{ t: 1000000, tokens: 60000 },
		{ t: 1060000, tokens: 80000 },
		{ t: 1120000, tokens: 100000 },
	]);
	const lifted = rootTierOf(state, config, "s1", 90000, TH, false);
	assert.deepEqual(lifted, { level: "hard", reason: "dynamic_growth" });

	// huge per-turn growth reaches force from an ok fixed tier
	const state2 = fakeState();
	state2.samples.set("s2", [
		{ t: 1000000, tokens: 40000 },
		{ t: 1060000, tokens: 140000 },
		{ t: 1120000, tokens: 240000 },
	]);
	const forced = rootTierOf(state2, config, "s2", 50000, TH, false);
	assert.equal(forced.level, "force");
	assert.equal(forced.reason, "dynamic_growth");
	// The same opening jump seen through two samples only is not a rate.
	const state3 = fakeState();
	state3.samples.set("s3", [
		{ t: 1000000, tokens: 40000 },
		{ t: 1060000, tokens: 150000 },
	]);
	assert.deepEqual(rootTierOf(state3, config, "s3", 50000, TH, false), { level: "ok", reason: null });
});

// ---- cold start (2026-12-21): pre-usage readings stay out of the series ----

test("cold start: a pre-usage reading never joins the growth series nor sets the soft baseline", () => {
	const config = fakeConfig({ wmDynamicTurnsExpected: 3 });
	const state = fakeState();
	state.warmSessions = new Set();
	// Step 1 of a fresh session: the host meter prices the message surface
	// heuristically (no system prompt, no tool schemas) — a few thousand
	// tokens — and flags the reading cold.
	assert.deepEqual(rootTierOf(state, config, "s", 1200, TH, true, false), { level: "ok", reason: null });
	assert.equal(state.samples.size, 0, "the cold reading is not sampled");
	// Step 2: the first provider-anchored reading carries the whole opening
	// mass. Before the fix this very call returned hard (dynamic_growth): the
	// one-time jump was the growth rate and hard was "within 3 turns".
	assert.deepEqual(rootTierOf(state, config, "s", 50000, TH, true, true), { level: "ok", reason: null });
	assert.deepEqual(state.samples.get("s").map((p) => p.tokens), [50000], "the series starts at the first warm reading");
	// Steps 3 and 4: small real growth, three samples → a real rate.
	assert.deepEqual(rootTierOf(state, config, "s", 52000, TH, true, true), { level: "ok", reason: null });
	assert.deepEqual(rootTierOf(state, config, "s", 54000, TH, true, true), { level: "ok", reason: null });
	// Warmth is sticky: a later reading the meter flags cold again (an
	// under-reported usage sample) does not split the series.
	assert.deepEqual(rootTierOf(state, config, "s", 56000, TH, true, false), { level: "ok", reason: null });
	assert.deepEqual(state.samples.get("s").map((p) => p.tokens), [50000, 52000, 54000, 56000]);
	// The growth signal itself is intact: 20k per step from a warm start still
	// lifts fixed soft into hard with the dynamic reason.
	const grown = fakeState();
	grown.samples.set("g", [
		{ t: 1000000, tokens: 50000 },
		{ t: 1060000, tokens: 70000 },
		{ t: 1120000, tokens: 90000 },
	]);
	assert.deepEqual(rootTierOf(grown, config, "g", 90000, TH, false), { level: "hard", reason: "dynamic_growth" });
	// A hand-built state without the warm set (production states always carry
	// one) fails open to the pre-fix sampling.
	const bare = fakeState();
	rootTierOf(bare, config, "b", 1200, TH, true, false);
	assert.deepEqual(bare.samples.get("b").map((p) => p.tokens), [1200]);
});

test("fail-open: hostile state degrades to the fixed ladder", () => {
	const state = fakeState();
	state.samples = new Proxy(new Map(), { get() { throw new Error("boom"); } });
	assert.deepEqual(rootTierOf(state, fakeConfig(), "s", 90000, TH, false), { level: "soft", reason: null });
});

// ---- soft tier: relative to the session-start baseline (2026-11-29) -----------

test("softThresholdFor: max(absolute soft, baseline + headroom); invalid baseline fails open", () => {
	// Low baseline (a tiny session) → the absolute line governs.
	assert.equal(softThresholdFor(TH, 10000), 80000);
	assert.equal(softThresholdFor(TH, 60000), 80000, "baseline + headroom equals the absolute line → absolute");
	// High baseline (a session that starts near the old soft line) → the
	// raised line governs, so the soft directive does not sit on the session
	// from its first turn.
	assert.equal(softThresholdFor(TH, 82000), 82000 + SOFT_HEADROOM_TOKENS);
	assert.equal(softThresholdFor(TH, 150000), 170000);
	// Fail-open: no usable baseline → the absolute line.
	assert.equal(softThresholdFor(TH, null), 80000);
	assert.equal(softThresholdFor(TH, undefined), 80000);
	assert.equal(softThresholdFor(TH, 0), 80000);
	assert.equal(softThresholdFor(TH, -5), 80000);
	assert.equal(softThresholdFor(TH, Number.NaN), 80000);
	// Only soft moves: the returned object never carries hard/force changes
	// (checked by the render-path test below through the gates).
	assert.equal(SOFT_HEADROOM_TOKENS, 20000);
});

test("soft tier stays silent at a session's start and fires only past the headroom", () => {
	// A session whose wire count starts at 70k (system prompt + tool schemas)
	// used to read "soft tier" on its very first render; it must now be silent
	// until it grows 20k past that baseline, while hard/force keep firing at
	// their absolute lines.
	const th = { ...TH, soft: softThresholdFor(TH, 70000) };
	assert.equal(th.soft, 90000);
	assert.equal(levelOf(70000, th), "ok", "start-of-session: silent");
	assert.equal(levelOf(85000, th), "ok", "growth below headroom: still silent");
	assert.equal(levelOf(90000, th), "soft", "exactly at the raised line fires");
	assert.equal(levelOf(99000, th), "soft", "growth past headroom, below hard: soft");
	assert.equal(levelOf(100000, th), "hard", "hard stays absolute");
	assert.equal(levelOf(200000, th), "force", "force stays absolute");
	// Edge: a baseline whose raised line reaches past hard is shadowed by
	// the hard tier (levelOf checks hard before soft) — the stricter tier
	// wins, so the soft directive simply never shows for such a session.
	const high = { ...TH, soft: softThresholdFor(TH, 82000) };
	assert.equal(high.soft, 102000);
	assert.equal(levelOf(99000, high), "ok");
	assert.equal(levelOf(101000, high), "hard", "past hard, below the raised soft: hard wins");
	assert.equal(levelOf(103000, high), "hard", "above the raised soft but still below force: hard still wins");
});

test("render path: the first measurement is the baseline, a fold never lowers it, hard/force stay absolute", () => {
	// Drive the real renderWatermarkContext through applyContextWatch with a
	// mutable meter, so the start-of-session baseline is recorded exactly
	// as in production (root path only).
	// Since 2026-12-27 the soft/hard lines render only without a fold engine
	// (handoff-continuation design), so the ladder tests run with trimming
	// off and the raw ladder values (inherit keeps derive from moving hard).
	const ROOT = { session: { id: "s-soft" } };
	const contexts = [];
	const ctx = {
		logger: { warn: () => {}, info: () => {} },
		agents: { roots: () => [ROOT], currentInitiator: () => ROOT },
		systemPrompt: {
			section: () => {},
			context: (c) => contexts.push(c),
		},
		on: () => {},
		tools: { register: () => {}, selectExecutor: () => ({ describe: () => ({ schemas: [], knownNames: ["run_code"] }) }) },
		commands: { register: () => {} },
		get: () => null,
		inject: () => {},
		tokenMeter: { measure: () => ({ totalTokens: 0 }) },
	};
	applyContextWatch(ctx, {
		trimEnabled: false,
		wmNoFoldTiers: "inherit",
		wmDynamicEnabled: false,
		wmAutoHandover: false,
		wmSoftTokens: 80000,
		wmHardTokens: 100000,
		wmForceTokens: 200000,
	});
	const tail = contexts.find((c) => c.name === "switchman:watermark");
	assert.ok(tail, "the watermark tail context is registered");
	const setUsed = (n) => {
		ctx.tokenMeter.measure = () => ({ totalTokens: n });
	};
	const line = () => tail.text({ agent: ROOT });
	// Start of session at 70k: silent (the absolute 80k line would have fired
	// only on growth; the point is that the raised line sits at 70k + 20k).
	setUsed(70000);
	assert.equal(line(), "", "70k at session start is silent");
	// Growth below the headroom: still silent — including at 82k, where the
	// old absolute 80k line would already have shown the soft directive.
	setUsed(82000);
	assert.equal(line(), "", "82k is below baseline + headroom (old absolute line would fire): silent");
	// Growth past the headroom: the soft directive fires.
	setUsed(92000);
	assert.match(line(), /soft tier: narrow the reads now/u);
	// A fold drops the wire count to 60k — far below the start baseline. The
	// baseline is NOT lowered (it is recorded once), so the raised line stays
	// at 70k + 20k: a session that showed the soft line goes silent below it
	// and fires again at the same line on the next growth, never at 60k + 20k.
	setUsed(60000);
	assert.equal(line(), "", "below the raised line after a fold: silent");
	setUsed(79000);
	assert.equal(line(), "", "the baseline was not re-anchored to 60k: 79k is below 70k + 20k (but above 60k + 20k)");
	setUsed(92000);
	assert.match(line(), /soft tier/u, "and fires again above 70k + 20k");
	// hard and force stay absolute regardless of the baseline.
	setUsed(100000);
	assert.match(line(), /hard tier/u, "hard fires at its absolute line");
	setUsed(200000);
	assert.match(line(), /force tier/u, "force fires at its absolute line");
	// A session with a low start baseline keeps the absolute soft line.
	const ROOT2 = { session: { id: "s-soft-low" } };
	ctx.agents.roots = () => [ROOT, ROOT2];
	setUsed(10000);
	assert.equal(tail.text({ agent: ROOT2 }), "", "a 10k start records a low baseline");
	setUsed(80000);
	assert.match(tail.text({ agent: ROOT2 }), /soft tier/u, "the absolute 80k line governs a low-baseline session");
});

test("cold start end to end: a fresh session stays silent through its opening jump; the soft baseline is the warm opening mass", () => {
	const contexts = [];
	const ROOT = { session: { id: "s-cold" } };
	const ctx = {
		logger: { warn: () => {}, info: () => {} },
		agents: { roots: () => [ROOT], currentInitiator: () => ROOT },
		systemPrompt: {
			section: () => {},
			context: (c) => contexts.push(c),
		},
		on: () => {},
		tools: { register: () => {}, selectExecutor: () => ({ describe: () => ({ schemas: [], knownNames: ["run_code"] }) }) },
		commands: { register: () => {} },
		get: () => null,
		inject: () => {},
		tokenMeter: { measure: () => ({ totalTokens: 0 }) },
	};
	applyContextWatch(ctx, {
		trimEnabled: false,
		wmNoFoldTiers: "inherit",
		wmDynamicEnabled: true,
		wmDynamicTurnsExpected: 3,
		wmAutoHandover: false,
		wmSoftTokens: 80000,
		wmHardTokens: 100000,
		wmForceTokens: 200000,
	});
	const tail = contexts.find((c) => c.name === "switchman:watermark");
	assert.ok(tail, "the watermark tail context is registered");
	const reading = (n, kind) => ({ totalTokens: n, baseline: { kind, tokens: n } });
	const line = () => tail.text({ agent: ROOT });
	// Step 1, before the first response: heuristic surface pricing.
	ctx.tokenMeter.measure = () => reading(1200, "estimated");
	assert.equal(line(), "");
	// Step 2: the first response's usage anchors the meter at the real opening
	// mass. Before the fix this render said hard (dynamic_growth) — a 66k
	// "step" with hard 34k away.
	ctx.tokenMeter.measure = () => reading(66000, "usage");
	assert.equal(line(), "", "the opening jump is not growth");
	// Gentle real growth, one sample per step.
	for (const n of [67000, 68000, 69000, 70000]) {
		ctx.tokenMeter.measure = () => reading(n, "usage");
		assert.equal(line(), "", `${n} is below the raised soft line`);
	}
	// The soft baseline is the warm opening mass (66k → line at 86k), not the
	// cold 1.2k (which left the line at the absolute 80k): 84k is still
	// silent where the old baseline already showed the soft directive.
	ctx.tokenMeter.measure = () => reading(84000, "usage");
	assert.equal(line(), "", "84k is below 66k + 20k (the cold baseline would have fired at 80k)");
	// Past the headroom the fixed soft tier speaks, and only it: the averaged
	// rate (~3.5k/step) keeps hard more than 3 turns away.
	ctx.tokenMeter.measure = () => reading(87000, "usage");
	assert.match(line(), /soft tier: narrow the reads now/u);
	assert.doesNotMatch(line(), /hard tier/u);
});

test("cold readings still feed the fixed ladder", () => {
	const contexts = [];
	const A = { session: { id: "s-cold-fixed-a" } };
	const B = { session: { id: "s-cold-fixed-b" } };
	const ctx = {
		logger: { warn: () => {}, info: () => {} },
		agents: { roots: () => [A, B], currentInitiator: () => A },
		systemPrompt: {
			section: () => {},
			context: (c) => contexts.push(c),
		},
		on: () => {},
		tools: { register: () => {}, selectExecutor: () => ({ describe: () => ({ schemas: [], knownNames: ["run_code"] }) }) },
		commands: { register: () => {} },
		get: () => null,
		inject: () => {},
		tokenMeter: { measure: () => ({ totalTokens: 0 }) },
	};
	applyContextWatch(ctx, {
		trimEnabled: false,
		wmNoFoldTiers: "inherit",
		wmDynamicEnabled: true,
		wmDynamicTurnsExpected: 3,
		wmAutoHandover: false,
		wmSoftTokens: 80000,
		wmHardTokens: 100000,
		wmForceTokens: 200000,
	});
	const tail = contexts.find((c) => c.name === "switchman:watermark");
	// The growth gate keeps cold readings out of the series only: a session
	// restored after a DSH restart can open on a heuristic reading that is
	// already past a fixed line, and must still hear the directive.
	ctx.tokenMeter.measure = () => ({ totalTokens: 120000, baseline: { kind: "estimated", tokens: 120000 } });
	assert.match(tail.text({ agent: A }), /hard tier/u);
	// Cold and without a baseline: the absolute soft line.
	ctx.tokenMeter.measure = () => ({ totalTokens: 85000, baseline: { kind: "estimated", tokens: 85000 } });
	assert.match(tail.text({ agent: B }), /soft tier/u);
});

test("measureReading: a meter without a baseline field fails open as warm", () => {
	// Production meters always report `baseline`; a stand-in without it must
	// not read as permanently cold (that would silence the growth signal and
	// the soft baseline for a whole session).
	assert.deepEqual(measureReading({ tokenMeter: { measure: () => ({ totalTokens: 900 }) } }, { session: { id: "x-nobase" } }), { used: 900, warm: true });
});

// ---- P2 ③ adaptive cache window observability (host logger only) ----------

test("noteCacheWindow: logs TTL/P90 basis on change, dedupes, gates on both switches", () => {
	const lines = [];
	const ctx = { logger: { info: (m) => lines.push(m) } };
	const config = fakeConfig({ wmCacheAdaptive: true });
	const state = fakeState();
	state.cacheWindow = new Map();
	// 10 gaps: eight 30s + two 180s → P90 180s (adaptive, unclamped).
	const samples = [{ t: 1_000_000, tokens: 1000 }];
	{
		let t = 1_000_000;
		for (const g of [30_000, 30_000, 30_000, 30_000, 30_000, 30_000, 30_000, 30_000, 180_000, 180_000]) {
			t += g;
			samples.push({ t, tokens: 1000 });
		}
	}
	state.samples.set("s1", samples);
	noteCacheWindow(ctx, config, state, "s1");
	assert.equal(lines.length, 1);
	assert.match(lines[0], /ttl=180000ms p90=180000ms cadence-samples=10 source=adaptive/u);
	// Same window again → no duplicate log (change-only logging).
	noteCacheWindow(ctx, config, state, "s1");
	assert.equal(lines.length, 1);
	// Adaptive switch off (default) → silent, nothing logged, nothing cached.
	const off = fakeState();
	off.cacheWindow = new Map();
	off.samples.set("s1", samples);
	noteCacheWindow(ctx, fakeConfig(), off, "s1");
	assert.equal(lines.length, 1);
	assert.equal(off.cacheWindow.size, 0);
	// Dynamic layer off → the window has no consumer; silent too.
	const dynOff = fakeState();
	dynOff.cacheWindow = new Map();
	dynOff.samples.set("s1", samples);
	noteCacheWindow(ctx, fakeConfig({ wmDynamicEnabled: false, wmCacheAdaptive: true }), dynOff, "s1");
	assert.equal(lines.length, 1);
	assert.equal(dynOff.cacheWindow.size, 0);
	// Missing logger / hostile state never throw into the render path.
	noteCacheWindow({}, config, state, "s1");
	noteCacheWindow(ctx, config, {}, "s1");
	assert.equal(lines.length, 1);
});
