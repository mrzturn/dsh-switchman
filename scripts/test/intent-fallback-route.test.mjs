/** Route serialization for the effort-bearing routes (host/routes.js):
 *  trimSideModel, trimFoldFallbackModel and intentFallbackRoute keep an
 *  optional effort through coerceValues (POST) and snapshotOf (GET);
 *  intentClassifierRoute stays effort-free; the intent fallback's effort is
 *  selected independently of intentClassifierEffort. The runtime checks below
 *  drive host/intent.js's auto adapter through applyIntent with a mock llm
 *  service, so the forwarded reasoningEffort is what the route stream sees. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { coerceValues, snapshotOf } from "../../host/routes.js";
import { applyIntent, intentStateOf } from "../../host/intent.js";

/** Baseline POST body: the GET snapshot of an empty config is a coerce-valid
 * values object; each test overrides only the routes under test. */
function baseValues(overrides = {}) {
	return { ...snapshotOf({}), ...overrides };
}

test("baseline GET snapshot of an empty config is POST-coercible", () => {
	assert.notEqual(coerceValues(baseValues()), null);
});

test("POST keeps an optional effort on trimSideModel, trimFoldFallbackModel and intentFallbackRoute", () => {
	const coerced = coerceValues(baseValues({
		trimSideModel: { provider: "s", model: "sm", effort: "medium" },
		trimFoldFallbackModel: { provider: "f", model: "fm", effort: "high" },
		intentFallbackRoute: { provider: "i", model: "im", effort: "low" },
	}));
	assert.notEqual(coerced, null);
	assert.deepEqual(coerced.trimSideModel, { provider: "s", model: "sm", effort: "medium" });
	assert.deepEqual(coerced.trimFoldFallbackModel, { provider: "f", model: "fm", effort: "high" });
	assert.deepEqual(coerced.intentFallbackRoute, { provider: "i", model: "im", effort: "low" });
});

test("POST drops effort from intentClassifierRoute while the classifier's own effort field survives", () => {
	const coerced = coerceValues(baseValues({
		intentClassifierRoute: { provider: "c", model: "cm", effort: "high" },
		intentClassifierEffort: "low",
	}));
	assert.notEqual(coerced, null);
	assert.deepEqual(coerced.intentClassifierRoute, { provider: "c", model: "cm" });
	assert.equal(coerced.intentClassifierEffort, "low");
});

test("intent fallback effort is selected independently of the classifier effort", () => {
	const coerced = coerceValues(baseValues({
		intentClassifierRoute: { provider: "c", model: "cm" },
		intentClassifierEffort: "low",
		intentFallbackRoute: { provider: "i", model: "im", effort: "high" },
	}));
	assert.notEqual(coerced, null);
	assert.equal(coerced.intentFallbackRoute.effort, "high");
	assert.equal(coerced.intentClassifierEffort, "low");
	assert.equal(Object.hasOwn(coerced.intentClassifierRoute, "effort"), false);
});

test("blank effort pins are not persisted on effort-bearing routes", () => {
	const coerced = coerceValues(baseValues({
		trimSideModel: { provider: "s", model: "sm", effort: "   " },
		intentFallbackRoute: { provider: "i", model: "im", effort: "" },
	}));
	assert.notEqual(coerced, null);
	assert.deepEqual(coerced.trimSideModel, { provider: "s", model: "sm" });
	assert.deepEqual(coerced.intentFallbackRoute, { provider: "i", model: "im" });
});

test("GET snapshot exposes each route's effort, keeps the classifier effort-free, and round-trips", () => {
	const config = {
		trimSideModel: { get: () => ({ provider: "s", model: "sm", effort: "medium" }) },
		trimFoldFallbackModel: { get: () => ({ provider: "f", model: "fm", effort: "high" }) },
		intentFallbackRoute: { get: () => ({ provider: "i", model: "im", effort: "low" }) },
		intentClassifierRoute: { get: () => ({ provider: "c", model: "cm", effort: "high" }) },
	};
	const snapshot = snapshotOf(config);
	assert.deepEqual(snapshot.trimSideModel, { provider: "s", model: "sm", effort: "medium" });
	assert.deepEqual(snapshot.trimFoldFallbackModel, { provider: "f", model: "fm", effort: "high" });
	assert.deepEqual(snapshot.intentFallbackRoute, { provider: "i", model: "im", effort: "low" });
	assert.deepEqual(snapshot.intentClassifierRoute, { provider: "c", model: "cm" });
	assert.notEqual(coerceValues(snapshot), null, "GET snapshot is POST-coercible");
});

/** Volatile config field: the live readers unwrap `{ get }` like the real config. */
function vol(value) {
	return { get: () => value };
}

/** Mount applyIntent against a mock llm service and return the registered auto
 *  adapter plus the options it forwards to llm.stream (the real routing path:
 *  stream -> routeAutoRequest -> decideRoute -> forwarded call). */
function mountAutoAdapter(config) {
	const calls = [];
	const mount = { adapter: null, calls };
	const llm = {
		registerAdapter(_providers, adapter) {
			mount.adapter = adapter;
			return () => {};
		},
		prepareCall() {},
		async *stream(options) {
			calls.push(options);
		},
	};
	const llmCtx = {
		llm,
		get: (name) => (name === "llm" ? llm : undefined),
		effect() {},
		on() {},
	};
	applyIntent({ logger: { warn() {} }, inject: (_names, fn) => fn(llmCtx) }, config);
	return mount;
}

/** Stream one request through the auto adapter with routing enabled but no
 *  classifier route: classification is skipped, so the decision is the
 *  configured intentFallbackRoute and no classifier call is made. Returns the
 *  single options object forwarded to llm.stream. */
async function forwardedFromFallback(fallbackRoute, classifierEffort, options = {}) {
	const mount = mountAutoAdapter({
		intentEnabled: vol(true),
		intentCandidates: vol([{ provider: "x", model: "y" }]),
		intentClassifierRoute: vol({ provider: "", model: "" }),
		intentClassifierKind: vol("chat"),
		intentClassifierEffort: vol(classifierEffort),
		intentFallbackRoute: vol(fallbackRoute),
		intentCacheTtlSeconds: vol(300),
		intentSwitchConfidence: vol(80),
	});
	assert.notEqual(mount.adapter, null, "precondition: applyIntent registers the auto adapter");
	for await (const _chunk of mount.adapter.stream(options)) {
		// drain: the mock llm.stream yields nothing
	}
	assert.equal(mount.calls.length, 1, "precondition: exactly one forwarded llm.stream call");
	return mount.calls[0];
}

test("intent runtime path forwards the configured fallback effort as reasoningEffort", async () => {
	const forwarded = await forwardedFromFallback({ provider: "i", model: "im", effort: "high" }, "");
	assert.equal(forwarded.provider, "i");
	assert.equal(forwarded.model, "im");
	assert.equal(forwarded.reasoningEffort, "high");
});

test("intent runtime fallback effort is independent of the classifier effort", async () => {
	const forwarded = await forwardedFromFallback({ provider: "i", model: "im", effort: "high" }, "low");
	assert.equal(forwarded.reasoningEffort, "high");
	assert.notEqual(forwarded.reasoningEffort, "low");
});

test("intent runtime omits reasoningEffort when the fallback route has no effort", async () => {
	const forwarded = await forwardedFromFallback({ provider: "i", model: "im" }, "low", { reasoningEffort: "medium" });
	assert.equal(forwarded.provider, "i");
	assert.equal(forwarded.model, "im");
	assert.equal(Object.hasOwn(forwarded, "reasoningEffort"), false);
});

// ---------------------------------------------------------------------------
// Decision-event push (dock chip long-poll). Regression for the stale
// 「决策」 segment: the chip used to refresh only on a 15s poll, so a
// decision committed during prepareCall showed up seconds late. The Host
// now bumps a per-session seq the moment the decision commits, and the
// intent-events long-poll answers at that instant.
// ---------------------------------------------------------------------------

/** Drive the intent-events long-poll route handler with a fake req/res. */
async function longPoll(mountRoutes, session, after, holdMs) {
	const entry = mountRoutes().find((route) => route.path === "/api/dsh-switchman/intent-events");
	assert.ok(entry, "precondition: the intent-events route is registered");
	const res = {
		status: null,
		body: null,
		ended: false,
		writeHead(status) {
			this.status = status;
		},
		end(body) {
			this.body = body;
			this.ended = true;
		},
		writableEnded: false,
		on() {},
		off() {},
	};
	const req = { method: "GET", url: `/api/dsh-switchman/intent-events?session=${session}&after=${after}&hold=${holdMs}`, headers: { host: "localhost:49730" }, on() {}, off() {} };
	const pending = entry.handler(req, res);
	// Give the handler one macrotask to park its waiter, then let the hold
	// expire when no decision lands.
	await new Promise((r) => setTimeout(r, holdMs));
	return { pending, res, entry };
}

test("intent-events long-poll answers the instant a decision commits", { timeout: 8000 }, async () => {
	const session = `sess-push-${Date.now()}`;
	const mount = mountAutoAdapter({
		intentEnabled: vol(true),
		intentCandidates: vol([{ provider: "x", model: "y" }]),
		intentClassifierRoute: vol({ provider: "", model: "" }),
		intentClassifierKind: vol("chat"),
		intentClassifierEffort: vol(""),
		intentFallbackRoute: vol({ provider: "p", model: "m" }),
		intentCacheTtlSeconds: vol(300),
		intentSwitchConfidence: vol(80),
	});
	const { makeRoutes } = await import("../../host/routes.js");
	const config = {};
	// Park the waiter with after=0 BEFORE the decision; it must not answer
	// until the decision commits.
	const poll = longPoll(() => makeRoutes({}, config), session, 0, 60);
	const state0 = await intentStateOf({}, config, session);
	assert.equal(state0.eventSeq, 0, "no event before the first decision");
	const routed = mount.adapter.stream({ sessionId: session });
	for await (const _chunk of routed) {
		// drain
	}
	assert.equal(mount.calls.length, 1, "precondition: the request was routed");
	const state1 = await intentStateOf({}, config, session);
	assert.ok(state1.eventSeq > 0, "the committed decision bumped the session's event seq");
	const { res } = await poll;
	assert.equal(res.status, 200, "the parked long-poll answered 200");
	assert.deepEqual(JSON.parse(res.body), { seq: state1.eventSeq }, "the long-poll carried the new seq");
});

test("intent-events long-poll times out with the unchanged seq when no decision lands", { timeout: 8000 }, async () => {
	const session = `sess-timeout-${Date.now()}`;
	const { makeRoutes } = await import("../../host/routes.js");
	const { res, pending } = await longPoll(() => makeRoutes({}, {}), session, 0, 60);
	assert.equal(res.status, 200, "a timed-out hold answers 200 with the current seq");
	assert.deepEqual(JSON.parse(res.body), { seq: 0 });
	await pending;
});

test("intent-reset wakes the parked long-poll so the chip clears immediately", { timeout: 8000 }, async () => {
	const session = `sess-reset-${Date.now()}`;
	const { waitForIntentEvent, intentEventSeqOf, clearSessionState } = await import("../../host/intent.js");
	const p = waitForIntentEvent(session, 0, { timeoutMs: 10_000 });
	clearSessionState(session);
	const seq = await p;
	assert.ok(seq > 0, "intent-reset bumped the seq and woke the waiter");
	assert.equal(intentEventSeqOf(session), seq, "the seq stays readable after the state is cleared");
	assert.equal(await waitForIntentEvent(session, seq, { timeoutMs: 0 }), seq, "a waiter parked after the reset is not woken spuriously");
	const { clearSessionState: clear2 } = await import("../../host/intent.js");
	clear2(session);
	assert.equal(intentEventSeqOf(session) > seq, true, "a second reset keeps the seq monotonic");
});

// The push loop above relies on waitForIntentEvent's 25s hold; the tests
// call the route with the default hold and only await the parked promise,
// so give node:test a moment to release the waiter before exit.
test("session disposal drops the session's push records and wakes its waiters", { timeout: 8000 }, async () => {
	const { waitForIntentEvent, intentEventSeqOf, disposeIntentEvents } = await import("../../host/intent.js");
	const session = `sess-dispose-${Date.now()}`;
	const p = waitForIntentEvent(session, 0, { timeoutMs: 10_000 });
	disposeIntentEvents(session);
	assert.equal(await p, 0, "disposal wakes the waiter with the unchanged seq");
	assert.equal(intentEventSeqOf(session), 0, "the disposed session's seq record is gone");
});

test("intent-events waiters are released on abort", { timeout: 8000 }, async () => {
	const { waitForIntentEvent, intentEventSeqOf } = await import("../../host/intent.js");
	const controller = new AbortController();
	const p = waitForIntentEvent("sess-abort", 0, { timeoutMs: 10_000, signal: controller.signal });
	controller.abort();
	assert.equal(await p, intentEventSeqOf("sess-abort"), "abort resolves the waiter with the unchanged seq");
});
