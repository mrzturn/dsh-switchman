import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
	applyContextWatch,
	WM_NO_FOLD_FORCE_RATIO,
	levelOf,
	noFoldTiersOn,
	noteNoFoldLadder,
	readThresholds,
	softThresholdFor,
	SOFT_HEADROOM_TOKENS,
} from "../../host/context-watch.js";

// With no fold engine (wmNoFoldTiers = "derive", the default) the watermark
// ladder is DERIVED from the user's three configured values; with a fold
// engine — or with "inherit" — the configured values apply unchanged.

const FOLD_ENGINE_AVAILABLE = [
	{},
	{ trimEnabled: true },
	{ trimEnabled: true, trimMode: "auto" },
	{ trimEnabled: true, trimMode: "advisory" },
];
const NO_FOLD_ENGINE = [{ trimEnabled: false }, { trimEnabled: true, trimMode: "off" }];

const noFold = (extra = {}) => ({ trimEnabled: false, ...extra });
const inherit = (extra = {}) => noFold({ wmNoFoldTiers: "inherit", ...extra });
const userTiers = (wmSoftTokens, wmHardTokens, wmForceTokens) => ({
	wmSoftTokens,
	wmHardTokens,
	wmForceTokens,
});

test("fold engine available: thresholds equal the configured values, byte for byte", () => {
	for (const config of FOLD_ENGINE_AVAILABLE) {
		assert.deepEqual(readThresholds(config), { soft: 80000, hard: 130000, force: 200000 });
		assert.deepEqual(readThresholds({ ...config, ...userTiers(40000, 60000, 150000) }), {
			soft: 40000,
			hard: 60000,
			force: 150000,
		});
		assert.equal(noFoldTiersOn(config), false);
	}
	// the regime switch is inert while a fold engine is available
	assert.equal(noFoldTiersOn({ trimEnabled: true, wmNoFoldTiers: "derive" }), false);
	assert.equal(noFoldTiersOn({ trimEnabled: true, trimMode: "auto", wmNoFoldTiers: "derive" }), false);
});

test("no fold engine, defaults: force and hard keep the same share, soft keeps its value", () => {
	for (const config of NO_FOLD_ENGINE) {
		assert.equal(noFoldTiersOn(config), true);
		assert.deepEqual(readThresholds(config), { soft: 80000, hard: 117000, force: 180000 });
	}
	// the hard line is the configured value times the same ratio the force
	// line moves by (0.9 x 130k since 2026-12-27, 0.9 x 100k before), so the
	// hard default shows without a fold engine as well
	assert.deepEqual(readThresholds(noFold({ wmHardTokens: 100000 })), {
		soft: 80000,
		hard: 90000,
		force: 180000,
	});
	assert.equal(WM_NO_FOLD_FORCE_RATIO, 0.9);
});

test("no fold engine: the user's numbers still drive the derived ladder", () => {
	// a hand-tuned hard is heard at its own share (through 1.19.x anything
	// above half the derived force was clamped away)
	assert.deepEqual(readThresholds(noFold(userTiers(80000, 120000, 200000))), {
		soft: 80000,
		hard: 108000,
		force: 180000,
	});
	assert.deepEqual(readThresholds(noFold(userTiers(80000, 100000, 300000))), {
		soft: 80000,
		hard: 90000,
		force: 270000,
	});
	// a lowered hard is heard — and the default soft (80k), which now sits
	// above it, is pulled just under so the ladder stays strictly ordered
	assert.deepEqual(readThresholds(noFold(userTiers(80000, 60000, 200000))), {
		soft: 53999,
		hard: 54000,
		force: 180000,
	});
	// a soft above the derived hard line is pulled just under it
	assert.deepEqual(readThresholds(noFold(userTiers(120000, 100000, 200000))), {
		soft: 89999,
		hard: 90000,
		force: 180000,
	});
	// a hard at or above the force is clamped strictly under the derived
	// force: the ladder stays ordered and the hard band shrinks to nothing —
	// the same reading the raw ladder gives an inverted configuration
	assert.deepEqual(readThresholds(noFold(userTiers(80000, 100000, 60000))), {
		soft: 53998,
		hard: 53999,
		force: 54000,
	});
	// the schema minimum stays strictly ordered
	assert.deepEqual(readThresholds(noFold(userTiers(80000, 100000, 3000))), {
		soft: 2698,
		hard: 2699,
		force: 2700,
	});
});

test("no fold engine: the derived ladder is tighten-only and strictly ordered", () => {
	for (const soft of [3000, 40000, 80000, 120000])
		for (const hard of [50000, 100000, 250000])
			for (const force of [3000, 60000, 120000, 200000, 400000]) {
				const config = userTiers(soft, hard, force);
				const before = readThresholds(config);
				const after = readThresholds({ ...config, trimEnabled: false });
				assert.ok(after.soft <= before.soft, `soft later: ${JSON.stringify(after)}`);
				assert.ok(after.hard <= before.hard, `hard later: ${JSON.stringify(after)}`);
				assert.ok(after.force <= before.force, `force later: ${JSON.stringify(after)}`);
				assert.ok(after.soft < after.hard && after.hard < after.force, `unordered: ${JSON.stringify(after)}`);
			}
});

test("wmNoFoldTiers: inherit restores the configured ladder; anything else derives", () => {
	assert.equal(noFoldTiersOn(inherit()), false);
	assert.deepEqual(readThresholds(inherit()), { soft: 80000, hard: 130000, force: 200000 });
	assert.deepEqual(readThresholds(inherit(userTiers(40000, 60000, 150000))), {
		soft: 40000,
		hard: 60000,
		force: 150000,
	});
	for (const value of [undefined, null, "", "derive", "bogus", 3, true]) {
		assert.equal(noFoldTiersOn(noFold({ wmNoFoldTiers: value })), true, String(value));
	}
	// fail-open: a missing config is the fold-style default and never throws
	// (reviewer finding 2026-12-25: readThresholds used to dereference null)
	for (const config of [undefined, null]) {
		assert.equal(noFoldTiersOn(config), false, String(config));
		assert.deepEqual(readThresholds(config), { soft: 80000, hard: 130000, force: 200000 });
	}
});

test("soft line: a max with a fold engine, a min without one", () => {
	const th = { soft: 80000, hard: 90000, force: 180000 };
	const baseline = 35000;
	const headroom = baseline + SOFT_HEADROOM_TOKENS;
	assert.equal(SOFT_HEADROOM_TOKENS, 20000);
	// fold engine: the session must pass both lines
	assert.equal(softThresholdFor(th, baseline), 80000);
	assert.equal(softThresholdFor(th, baseline, false), 80000);
	// no fold engine: whichever line comes first applies
	assert.equal(softThresholdFor(th, baseline, true), headroom);
	// a user who lowers wmSoftTokens is still heard without a fold engine
	assert.equal(softThresholdFor({ ...th, soft: 40000 }, baseline, true), 40000);
	// one who raises it is not told later than the headroom line
	assert.equal(softThresholdFor({ ...th, soft: 120000 }, baseline, true), headroom);
	// no baseline yet: the absolute line decides in both regimes
	for (const missing of [null, undefined, 0, -1, Number.NaN]) {
		assert.equal(softThresholdFor(th, missing, true), 80000, String(missing));
		assert.equal(softThresholdFor(th, missing, false), 80000, String(missing));
	}
});

test("levelOf sees the derived ladder: same usage, earlier tier without a fold engine", () => {
	const config = { ...userTiers(30000, 100000, 200000), trimEnabled: false };
	const derived = readThresholds(config);
	const raw = readThresholds({ ...config, trimEnabled: true });
	assert.equal(levelOf(95000, derived), "hard");
	assert.equal(levelOf(95000, raw), "soft");
	assert.equal(levelOf(185000, derived), "force");
	assert.equal(levelOf(185000, raw), "hard");
	assert.equal(levelOf(20000, derived), "ok");
});

test("noteNoFoldLadder: one host-log line per session and ladder, silent otherwise", () => {
	const lines = [];
	const ctx = { logger: { info: (message) => lines.push(message), warn: () => {} } };
	const state = { noFoldLadder: new Map() };
	const config = noFold();
	noteNoFoldLadder(ctx, config, state, "s1");
	noteNoFoldLadder(ctx, config, state, "s1");
	assert.equal(lines.length, 1);
	assert.match(lines[0], /no-fold watermark ladder: soft<=80000 hard=117000 force=180000/u);
	// a config edit re-logs; another session logs its own line
	noteNoFoldLadder(ctx, noFold({ wmForceTokens: 300000 }), state, "s1");
	noteNoFoldLadder(ctx, config, state, "s2");
	assert.equal(lines.length, 3);
	assert.match(lines[1], /force=270000/u);
	// silent: a fold engine, the inherit opt-out, or no session id
	for (const quiet of [{}, { trimEnabled: true }, inherit()]) noteNoFoldLadder(ctx, quiet, state, "s3");
	noteNoFoldLadder(ctx, config, state, "");
	assert.equal(lines.length, 3);
	// best-effort: a missing logger or state never throws into the render path
	assert.doesNotThrow(() => noteNoFoldLadder({}, config, state, "s4"));
	assert.doesNotThrow(() => noteNoFoldLadder(ctx, config, {}, "s5"));
});

test("the render path feeds the derived ladder and the soft flag from one predicate", () => {
	const source = readFileSync(new URL("../../host/context-watch.js", import.meta.url), "utf8");
	assert.ok(
		source.includes("softThresholdFor(th, priorBaseline, noFoldTiersOn(config))"),
		"render path must pass the no-fold regime into softThresholdFor",
	);
	assert.ok(source.includes("noteNoFoldLadder(ctx, config, state, sessionId);"), "ladder log call missing");
	assert.ok(!source.includes("readThresholds(th"), "readThresholds takes the config, not a threshold snapshot");
});

// End to end through the real tail context (applyContextWatch), one session
// starting at 35k, the same usage points read under the three regimes.
function tailHarness(config, sessionId) {
	const ROOT = { session: { id: sessionId } };
	const contexts = [];
	const logs = [];
	const ctx = {
		logger: { warn: () => {}, info: (message) => logs.push(message) },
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
		wmDynamicEnabled: false,
		wmAutoHandover: false,
		wmSoftTokens: 80000,
		wmForceTokens: 200000,
		...config,
	});
	const tail = contexts.find((c) => c.name === "switchman:watermark");
	assert.ok(tail, "the watermark tail context is registered");
	return {
		logs,
		read(used) {
			ctx.tokenMeter.measure = () => ({ totalTokens: used });
			return tail.text({ agent: ROOT });
		},
	};
}

const tierOf = (line) =>
	line === "" ? "ok" : /^.*\] (soft|hard|force) tier:/u.exec(line)?.[1] ?? `unparsed: ${line}`;

test("end to end: the same session reads soft, hard and force earlier with no fold engine", () => {
	const derived = tailHarness(noFold(), "s-e2e-derive");
	const folding = tailHarness({ trimEnabled: true }, "s-e2e-fold");
	const raw = tailHarness(inherit(), "s-e2e-inherit");
	// the opening reading is the baseline (35k) for all three
	assert.equal(derived.read(35000), "", "start of session: silent");
	assert.equal(folding.read(35000), "");
	assert.equal(raw.read(35000), "");
	// the derived soft line is the session headroom (35k + 20k), not the
	// absolute 80k; both other regimes stay silent below 80k
	assert.equal(derived.read(50000), "", "below the headroom line: silent");
	assert.equal(tierOf(derived.read(56000)), "soft", "headroom line: soft");
	assert.match(derived.read(56000), /nothing folds this context before the handover/u);
	assert.equal(folding.read(56000), "", "fold engine: the absolute 80k line governs");
	assert.equal(raw.read(56000), "", "inherit: the absolute 80k line governs");
	// hard moves to the derived line (0.9 x the 130k default = 117k) only
	// under derivation
	assert.equal(tierOf(derived.read(118000)), "hard", "derived hard line: hard");
	assert.match(derived.read(118000), /self-contained subtask needing several tool steps/u, "the hard line carries the valve");
	// With a fold engine no soft or hard line renders at all (2026-12-27
	// handoff-continuation design): only the force line survives.
	assert.equal(tierOf(folding.read(118000)), "ok", "fold engine: no soft or hard line while folding is active");
	assert.equal(tierOf(raw.read(118000)), "soft", "inherit: hard stays at 130k");
	assert.equal(tierOf(raw.read(140000)), "hard", "inherit: the configured hard line governs");
	// force moves to the derived line (180k) only under derivation
	assert.equal(tierOf(derived.read(185000)), "force", "derived force line: force");
	assert.equal(tierOf(folding.read(185000)), "ok", "fold engine: force stays at 200k");
	assert.equal(tierOf(raw.read(185000)), "hard", "inherit: force stays at 200k");
	assert.equal(tierOf(raw.read(205000)), "force");
	assert.equal(tierOf(folding.read(205000)), "force", "fold engine: the force line still renders");
	// inherit restores the ladder, not the fold engine: its soft wording is
	// still the no-fold wording, because nothing folds in that session either
	assert.match(raw.read(85000), /nothing folds this context before the handover/u);
	assert.doesNotMatch(folding.read(85000), /nothing folds this context before the handover/u);
	// one host-log line for the derived session, none for the other two
	assert.equal(derived.logs.filter((l) => l.includes("no-fold watermark ladder")).length, 1);
	assert.match(derived.logs.find((l) => l.includes("no-fold watermark ladder")), /hard=117000 force=180000/u);
	assert.equal(folding.logs.filter((l) => l.includes("no-fold watermark ladder")).length, 0);
	assert.equal(raw.logs.filter((l) => l.includes("no-fold watermark ladder")).length, 0);
	// model-facing lines stay digit-free
	for (const line of [derived.read(56000), derived.read(118000), derived.read(185000)])
		assert.doesNotMatch(line, /\d/u);
});
