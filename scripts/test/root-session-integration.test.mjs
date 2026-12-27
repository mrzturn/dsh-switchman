// Integration test: the root/subagent session split through the REAL plugin
// wiring — applyContextWatch (host/context-watch.js) and applyLanguage
// (host/lang.js) — on a fake cordis ctx shaped like the live DSH 0.4.0-rc.1
// registry: NO ctx.agents.roots (DSH removed AgentRegistry.roots() upstream,
// b3d4933f39), only ctx.agents.currentInitiator(). root-session.test.mjs pins
// the isRoot predicate in isolation; this file drives the registered section /
// tail-context providers and the language ask middleware end to end.
//
// The system-prompt render context carries the running agent (DSH's
// assembleContextFor returns { agent, session, scope }), so every provider is
// invoked with such an assembly. Assertions pin stable markers — the head's
// first line, one distinguishing phrase, a payload's presence — never full
// bodies, so copy edits do not churn this file.

import { test } from "node:test";
import assert from "node:assert/strict";

import { applyContextWatch } from "../../host/context-watch.js";
import { applyLanguage } from "../../host/lang.js";

// ---- fixtures (session headers per packages/core/session/src/types.ts) -----

// An ordinary root session: a header WITHOUT `origin`.
const ROOT_AGENT = { id: "agent-root", session: { id: "s-root", header: {} } };
// A subagent child: every DSH-created child sets origin "subagent"
// (packages/subagent/subagent/src/child-agent.ts).
const CHILD_AGENT = { id: "agent-child", session: { id: "s-child", header: { origin: "subagent" } } };
// A rewind child carries parentSession AND origin "rewind" — ROOT treatment
// everywhere ("is listed and used like an ordinary Session").
const REWIND_AGENT = { id: "agent-rewind", session: { id: "s-rewind", header: { parentSession: "s-root", origin: "rewind" } } };
// A side conversation carries parentSession AND origin "side" — ROOT too.
const SIDE_AGENT = { id: "agent-side", session: { id: "s-side", header: { parentSession: "s-root", origin: "side" } } };
// parentSession WITHOUT an origin is ambiguous (a pre-origin child or a
// historical ordinary fork) and must read as a ROOT — the exact regression a
// parentSession-based probe would have caused by silencing the ask gate.
const LEGACY_AGENT = { id: "agent-legacy", session: { id: "s-legacy", header: { parentSession: "s-root" } } };

const ROOT_FIXTURES = [ROOT_AGENT, REWIND_AGENT, SIDE_AGENT, LEGACY_AGENT];

// ---- stable markers ---------------------------------------------------------

const ROOT_HEAD_PREFIX = "[SWITCHMAN:WATERMARK] protocol: this session's context is managed automatically";
const SUB_HEAD_PREFIX = "[SWITCHMAN:WATERMARK] protocol: this subagent session's context is managed automatically.";
const NO_FOLD_HEAD_MARKER = "no fold engine is active";
const FOLD_ROOT_HEAD_MARKER = "folding runs before you notice";
const FOLD_SUB_HEAD_MARKER = "no soft or hard line arrives while folding is active";
// The two soft-line copies are distinct: root copy names the carrying cost.
const ROOT_SOFT_MARKER = "nothing folds this context before the handover";
const SUB_SOFT_MARKER = "keep reads narrow and drop bulky raw output";

// ---- mount harness ----------------------------------------------------------

// 85000 sits inside the soft band of the derived no-fold ladder
// (soft 80000, hard 90000, force 180000 = 0.9 × 200000, hard = 0.5 × force).
const SOFT_USED = 85000;

const watermarkConfig = (overrides = {}) => ({
	trimEnabled: false, // no fold engine → no-fold heads + derived ladder
	wmDynamicEnabled: false, // fixed ladder only — deterministic
	wmAutoHandover: false, // keep auto handover inert
	wmSoftTokens: 80000,
	wmHardTokens: 100000,
	wmForceTokens: 200000,
	...overrides,
});

const langConfig = () => ({
	langScope: "global",
	langConversation: "", // unconfigured → the one-shot ask guidance (roots only)
	langComments: "",
	langDocs: "",
});

/** Fake cordis ctx capturing what the two apply functions register. The
 *  token meter answers per session id (measureReading: agent.session →
 *  { totalTokens }); the trim wire bridge stays unmounted, so
 *  recentTrimPromptTokensOf / recentTrimModelOf fail open to null and the
 *  meter reading plus the static tiers decide. */
function fakeCtx({ roots = null, usedBySession } = {}) {
	const sections = [];
	const contexts = [];
	const listeners = new Map();
	const warns = [];
	const ctx = {
		logger: { info: () => {}, warn: (message) => warns.push(message) },
		fiber: { uid: 7 },
		// Live 0.4.0-rc.1 registry shape: no roots(), only currentInitiator().
		agents: { currentInitiator: () => ROOT_AGENT, ...(roots ? { roots } : {}) },
		systemPrompt: {
			section: (definition) => sections.push(definition),
			context: (definition) => contexts.push(definition),
		},
		on: (event, fn) => {
			const list = listeners.get(event) ?? [];
			list.push(fn);
			listeners.set(event, list);
		},
		tools: { register: () => {} },
		commands: { register: () => {} },
		get: () => null,
		tokenMeter: { measure: (session) => ({ totalTokens: usedBySession.get(session?.id) ?? 0 }) },
	};
	const emit = (event, ...args) => {
		for (const fn of listeners.get(event) ?? []) fn(...args);
	};
	const mount = (config, lang = langConfig()) => {
		applyLanguage(ctx, lang);
		applyContextWatch(ctx, config);
	};
	const head = (name) => sections.find((s) => s.name === name);
	const entry = (name) => contexts.find((c) => c.name === name);
	return { ctx, emit, mount, head, entry, warns };
}

// DSH's assembleContextFor render context: { agent, session, scope }.
const assembly = (agent) => ({ agent, session: agent.session, scope: null });

const softUsedEverywhere = () =>
	new Map(
		[ROOT_AGENT, CHILD_AGENT, REWIND_AGENT, SIDE_AGENT, LEGACY_AGENT].map((agent) => [agent.session.id, SOFT_USED]),
	);

// ---- the split through both apply functions, no roots() ---------------------

test("no-fold host without roots(): root, rewind, side and pre-origin child get root treatment; the subagent child gets the sub treatment", () => {
	const h = fakeCtx({ usedBySession: softUsedEverywhere() });
	h.mount(watermarkConfig());
	assert.deepEqual(h.warns, [], "the fake host satisfies every registration — no degradation warnings");

	const watermarkHead = h.head("switchman:watermark");
	const watermarkLine = h.entry("switchman:watermark");
	const askEntry = h.entry("switchman:lang-ask");
	assert.equal(watermarkHead.order, 10500);
	assert.equal(watermarkHead.interpolate, false);
	assert.equal(watermarkLine.order, 300, "the live line closes the runtime-context snapshot");
	assert.equal(watermarkLine.required, true);
	assert.equal(askEntry.order, 370);
	assert.equal(askEntry.required, true);

	for (const agent of ROOT_FIXTURES) {
		const label = agent.id;
		const headText = watermarkHead.text(assembly(agent));
		assert.ok(headText.startsWith(ROOT_HEAD_PREFIX), `${label}: root head first line`);
		assert.ok(headText.includes(NO_FOLD_HEAD_MARKER), `${label}: no-fold root variant`);
		assert.ok(!headText.includes("this subagent session's"), `${label}: not the subagent head`);

		const line = watermarkLine.text(assembly(agent));
		assert.ok(line.startsWith("[SWITCHMAN:WATERMARK] soft tier:"), `${label}: soft watermark line arrived`);
		assert.ok(line.includes(ROOT_SOFT_MARKER), `${label}: the ROOT soft copy (carrying cost), not the sub copy`);
		assert.ok(!line.includes(SUB_SOFT_MARKER), `${label}: not the subagent soft copy`);

		const ask = askEntry.text(assembly(agent));
		assert.ok(ask !== "", `${label}: unconfigured root may ask the user`);
		assert.ok(ask.includes("switchman-lang"), `${label}: the ask guidance carries the capture marker`);
		assert.ok(ask.includes("ask_user_question"), `${label}: the ask names the tool`);
	}

	const childHead = watermarkHead.text(assembly(CHILD_AGENT));
	assert.ok(childHead.startsWith(SUB_HEAD_PREFIX), "child: subagent head first line");
	assert.ok(!childHead.includes(NO_FOLD_HEAD_MARKER), "child: never the root head");
	const childLine = watermarkLine.text(assembly(CHILD_AGENT));
	assert.ok(childLine.startsWith("[SWITCHMAN:WATERMARK] soft tier:"), "child: measured against the subagent tiers");
	assert.ok(childLine.includes(SUB_SOFT_MARKER), "child: the subagent soft copy");
	assert.ok(!childLine.includes(ROOT_SOFT_MARKER), "child: never the root soft copy");
	assert.equal(askEntry.text(assembly(CHILD_AGENT)), "", "child: the ask gate is closed — subagents cannot reach the user");

	// Head purity: the section text is byte-stable across calls (§4.1).
	assert.equal(watermarkHead.text(assembly(ROOT_AGENT)), watermarkHead.text(assembly(ROOT_AGENT)));
	assert.equal(watermarkHead.text(assembly(CHILD_AGENT)), watermarkHead.text(assembly(CHILD_AGENT)));
	assert.notEqual(
		watermarkHead.text(assembly(ROOT_AGENT)),
		watermarkHead.text(assembly(CHILD_AGENT)),
		"root and child render different heads",
	);
	// Unconfigured language: the head doctrine stays empty for everyone.
	assert.equal(h.head("switchman:lang").text(assembly(ROOT_AGENT)), "");
});

test("fold-available host without roots(): both heads flip to the fold variants and soft lines stay silent", () => {
	const h = fakeCtx({ usedBySession: softUsedEverywhere() });
	h.mount(watermarkConfig({ trimEnabled: true }));

	const watermarkHead = h.head("switchman:watermark");
	const watermarkLine = h.entry("switchman:watermark");

	const rootHead = watermarkHead.text(assembly(ROOT_AGENT));
	assert.ok(rootHead.startsWith(ROOT_HEAD_PREFIX), "root head first line");
	assert.ok(rootHead.includes(FOLD_ROOT_HEAD_MARKER), "root: fold variant");
	assert.ok(!rootHead.includes(NO_FOLD_HEAD_MARKER), "root: no-fold variant gone");
	const childHead = watermarkHead.text(assembly(CHILD_AGENT));
	assert.ok(childHead.startsWith(SUB_HEAD_PREFIX), "child head first line");
	assert.ok(childHead.includes(FOLD_SUB_HEAD_MARKER), "child: fold variant");

	// Folding manages the context: soft tier stays silent for BOTH kinds.
	assert.equal(watermarkLine.text(assembly(ROOT_AGENT)), "");
	assert.equal(watermarkLine.text(assembly(CHILD_AGENT)), "");
});

test("roots()-present host: array membership decides first — a non-member origin-subagent child gets the sub treatment, with no header fallback", () => {
	const h = fakeCtx({ roots: () => [ROOT_AGENT], usedBySession: softUsedEverywhere() });
	h.mount(watermarkConfig());

	const watermarkHead = h.head("switchman:watermark");
	const askEntry = h.entry("switchman:lang-ask");

	// The member renders the root head and may ask.
	assert.ok(watermarkHead.text(assembly(ROOT_AGENT)).startsWith(ROOT_HEAD_PREFIX), "member: root head");
	assert.notEqual(askEntry.text(assembly(ROOT_AGENT)), "", "member: may ask the user");
	// Membership outranks the header while a host still ships roots(): the
	// origin-subagent child OUTSIDE the array is not a root (no header
	// fallback) — same verdict the predicate test pins for both isRoot copies.
	const childHead = watermarkHead.text(assembly(CHILD_AGENT));
	assert.ok(childHead.startsWith(SUB_HEAD_PREFIX), "non-member child: subagent head — membership decided, no header fallback");
	assert.equal(askEntry.text(assembly(CHILD_AGENT)), "", "non-member child: ask gate closed");
});

test("ask middleware: a declined root ask latches the guidance off; the child payload was already closed", () => {
	const h = fakeCtx({ usedBySession: softUsedEverywhere() });
	h.mount(watermarkConfig());
	const askEntry = h.entry("switchman:lang-ask");

	assert.notEqual(askEntry.text(assembly(ROOT_AGENT)), "", "unlatched root: guidance shown");
	assert.equal(askEntry.text(assembly(CHILD_AGENT)), "", "child: closed even while the root is unlatched");

	// One marker-carrying declined ask latches per process (global scope).
	h.emit(
		"tools/post-execute",
		{
			name: "ask_user_question",
			arguments: { questions: [{ id: "q-lang", question: "switchman-lang: which conversation language?" }] },
			agent: ROOT_AGENT,
		},
		{ isError: true },
		() => "next",
	);

	assert.equal(askEntry.text(assembly(ROOT_AGENT)), "", "latched root: guidance gone after the declined ask");
	assert.equal(askEntry.text(assembly(CHILD_AGENT)), "", "child: still closed");
	// The watermark ladder is independent of the language latch.
	assert.ok(h.entry("switchman:watermark").text(assembly(ROOT_AGENT)).includes(ROOT_SOFT_MARKER));
});
