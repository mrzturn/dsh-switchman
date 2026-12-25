/** Surface-replace pass tests (docs/surface-fold.md, v1.10).
 *
 * Drives the trim loop against a host-shaped mock SESSION: an append-only
 * event log with a real surface projection (nodes list, replace shadowing,
 * deriveMessages-equivalent view) and host-grade validation — surfaceOp
 * markers required on message events, replace ranges must live in the
 * surface, sourceEventSeqs must densely cover every shadowed node. Covers:
 * frozen-dispatch fold ships via turn-stopping, idempotence, the compaction
 * lock, the surfaceFold flag, the missing-service legacy fallback, the
 * incomplete-seqs validation skip, and the system-head skip.
 */

import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { applyContextTrim, recentTrimInjectOf } from "../../host/context-trim/index.js";
import { refOf, refPositions } from "../../host/context-trim/view.js";
import { INSTRUCTION_MESSAGE_ID_PREFIX } from "../../host/instruction-message.js";
import { createSurfaceFoldPass } from "../../host/context-trim/surface.js";

/** Mock session: append-only log + surface projection + host validation. */
function mockSession(id) {
	const events = [];
	const surface = { nodes: [], replaceGeneration: 0, contentGeneration: 0 };
	const SURFACE_TYPES = new Set(["user/message", "system/message", "developer/message", "assistant/message", "tool/result"]);
	function derive(event) {
		if (event.type === "user/message") return event.data ?? null;
		if (SURFACE_TYPES.has(event.type)) {
			const message = event.data?.message;
			if (!Array.isArray(message?.content) || message.content.length === 0) return null;
			return message;
		}
		return null;
	}
	function append(type, data, opts) {
		if (SURFACE_TYPES.has(type)) {
			const op = opts?.surfaceOp;
			if (op === undefined) throw new Error(`session event "${type}" is surface-eligible and requires a surfaceOp marker`);
			if (op !== "append") {
				const startIdx = surface.nodes.indexOf(op.startSeq);
				const endIdx = surface.nodes.indexOf(op.endSeq);
				if (startIdx === -1) throw new Error(`surface replace: start seq ${op.startSeq} not found in surface`);
				if (endIdx === -1) throw new Error(`surface replace: end seq ${op.endSeq} not found in surface`);
				if (startIdx > endIdx) throw new Error("surface replace: reversed range");
				const span = surface.nodes.slice(startIdx, endIdx + 1);
				const sources = opts.sourceEventSeqs;
				if (!Array.isArray(sources)) throw new Error("sourceEventSeqs required");
				for (const seq of span) if (!sources.includes(seq)) throw new Error(`sourceEventSeqs must include every shadowed surface node; missing ${seq}`);
				for (const seq of sources) if (seq >= events.length + 0 && !span.includes(seq)) throw new Error("sourceEventSeqs must reference earlier events");
			}
		} else if (opts?.surfaceOp !== undefined) {
			throw new Error(`session event "${type}" is not surface-eligible and cannot carry surfaceOp`);
		}
		const event = { seq: events.length, type, data, ...(opts?.surfaceOp !== undefined ? { surfaceOp: opts.surfaceOp } : {}), ...(opts?.sourceEventSeqs !== undefined ? { sourceEventSeqs: opts.sourceEventSeqs } : {}) };
		events.push(event);
		const op = opts?.surfaceOp;
		if (op !== undefined && op !== "append") {
			const startIdx = surface.nodes.indexOf(op.startSeq);
			const endIdx = surface.nodes.indexOf(op.endSeq);
			surface.nodes.splice(startIdx, endIdx - startIdx + 1, event.seq);
			surface.replaceGeneration += 1;
			surface.contentGeneration += 1;
		} else if (op !== undefined) {
			surface.nodes.push(event.seq);
		}
		return event;
	}
	return {
		id,
		get seq() { return events.length; },
		surface,
		eventAt: (seq) => events[seq],
		snapshotEvents: () => events.slice(),
		deriveEventMessage: (event) => derive(event),
		deriveMessages: () => surface.nodes.map((seq) => derive(events[seq])).filter((message) => message !== null),
		append,
		// test hooks
		rawEvents: events,
	};
}

/** Minimal host-ctx mock (trim-loop.test.mjs contract + agents registry). */
function mockCtx({ llmFiber = null, withAgents = true } = {}) {
	const hooks = {};
	const registered = [];
	const contexts = [];
	const agentsById = new Map();
	const ctx = {
		log: { warn: () => {} },
		agents: withAgents
			? { currentInitiator: () => ({ session: { id: "" } }), get: (id) => agentsById.get(id) }
			: { currentInitiator: () => ({ session: { id: "" } }) },
		systemPrompt: { section: () => {}, context: (c) => contexts.push(c) },
		on: (event, handler) => { hooks[event] = handler; },
		tools: { register: (tool) => registered.push(tool) },
		get: () => null,
		inject: (deps, body) => { if (deps.includes("llm") && llmFiber !== null) body(llmFiber); },
	};
	return { ctx, hooks, registered, agentsById, contexts };
}

const config = {
	trimEnabled: true,
	trimMode: "auto",
	trimGrowthTokens: 5_000,
	trimIncrementTokens: 1,
	trimPressurePercent: 40,
	trimEmergencyPercent: 101,
	trimProtectedTail: 2,
	trimMaxFoldsPerHour: 6,
	trimSideModel: { provider: "", model: "" },
	trimStateDir: "",
	surfaceFold: true,
};

async function poll(cond, limit = 500) {
	for (let i = 0; i < limit; i++) {
		if (cond()) return true;
		await Promise.resolve();
		await Promise.resolve();
	}
	return cond();
}

const decisionsOf = (stateDir) => {
	try {
		return readFileSync(join(stateDir, "decisions.log"), "utf8");
	} catch {
		return "";
	}
};

/** Standard fixture: one mock session seeded with 4 user/assistant pairs. */
function seededSession(id) {
	const session = mockSession(id);
	for (let i = 1; i <= 4; i++) {
		session.append("user/message", { id: `u${i}`, role: "user", source: { kind: "user" }, content: [{ type: "text", text: `u${i} ` + "F".repeat(4_000) }] }, { surfaceOp: "append" });
		session.append("assistant/message", { message: { id: `a${i}`, role: "assistant", source: { kind: "model" }, content: [{ type: "text", text: `a${i} ` + "F".repeat(4_000) }] } }, { surfaceOp: "append" });
	}
	return session;
}

test("ctx_trim_fold chains an immediate surface ship (via=fold-commit)", async (t) => {
	let listener = null;
	const fiber = { on: (event, fn) => { if (event === "llm/stream") listener = fn; }, off: () => {}, effect: () => {} };
	const { ctx, registered, agentsById } = mockCtx({ llmFiber: fiber });
	ctx.get = () => null;
	// The tool resolves its session via agents.currentInitiator (host shape).
	ctx.agents.currentInitiator = () => ({ session: { id: "surf-fc" } });
	const stateDir = mkdtempSync(join(tmpdir(), "trim-surface-fc-"));
	t.after(() => rmSync(stateDir, { recursive: true, force: true }));
	// Advisory mode: the fold must come from the TOOL, not an auto cycle, so the
	// priming dispatch must not start a fold cycle of its own.
	const handle = applyContextTrim(ctx, { ...config, trimMode: "advisory", trimStateDir: stateDir });
	const session = mockSession("surf-fc");
	const cap = [];
	for (let i = 1; i <= 12; i++) {
		const u = { id: `fu${i}`, role: "user", source: { kind: "user" }, content: [{ type: "text", text: `fu${i} ` + "F".repeat(4_000) }] };
		const a = { id: `fa${i}`, role: "assistant", source: { kind: "model" }, content: [{ type: "text", text: `fa${i} ` + "F".repeat(4_000) }] };
		session.append("user/message", u, { surfaceOp: "append" });
		session.append("assistant/message", { message: a }, { surfaceOp: "append" });
		cap.push(u, a);
	}
	agentsById.set("surf-fc", { session });
	async function* empty() {}
	// Prime the capture with the SAME message objects the surface derives, so
	// commit-time captureFoldSeqs can resolve refs against the live nodes. The
	// stream is deliberately NOT consumed: the stream-path fallback sweep must
	// stay out of this test — only the tool-chained sweep may ship here.
	listener({ sessionId: "surf-fc", messages: cap.slice(), provider: "p", model: "m" }, () => empty());
	const foldTool = registered.find((tool) => tool.name === "ctx_trim_fold");
	// Fold fu2..fa6 (5 whole pairs): clear of node 0 (task-intent head) and the
	// protected tail, and segment-aligned.
	const first = await foldTool.execute({ firstId: refOf(cap[2], 2), lastId: refOf(cap[11], 11), count: 10, summary: "immediate ship fold" });
	assert.match(first, /Folded 10 messages/u);
	assert.match(first, /surface ship/u, "the return advertises the chained ship");
	const block = handle.store.ledgerOf("surf-fc").blocks.at(-1);
	assert.notEqual(block, undefined, "the fold committed");
	// NO boundary event fired: only the tool-chained sweep can ship here.
	assert.equal(await poll(() => block.surfaceReplaced !== null && block.surfaceReplaced !== undefined), true, "the fold-commit sweep ships without turn-stopping/idle");
	const replace = session.rawEvents.find((event) => event.surfaceOp?.op === "replace");
	assert.notEqual(replace, undefined, "a replace pair reached the mock surface");
	assert.match(decisionsOf(stateDir), /via=fold-commit/u, "the ship row carries via=fold-commit");
	const derived = session.deriveMessages().map((message) => message?.id);
	assert.equal(derived.includes("fu2"), false, "fold start fu2 left the projection");
	assert.equal(derived.includes("fa6"), false, "fold end fa6 left the projection");
	assert.equal(derived.includes("fu1"), true, "task-intent head survives");
	assert.equal(derived.includes("fu7"), true, "the tail survives");
});

test("frozen dispatch: fold commits, turn-stopping appends the surface replace pair", async (t) => {
	let listener = null;
	const fiber = { on: (event, fn) => { if (event === "llm/stream") listener = fn; }, off: () => {}, effect: () => {} };
	const { ctx, hooks, agentsById } = mockCtx({ llmFiber: fiber });
	const llm = {
		resolveModelInfo: async () => ({ context: { contextWindow: 100_000 } }),
		prepareCall: async () => ({ stream: async function* () { yield { type: "text-delta", text: "Surface fold summary." }; yield { type: "finish" }; } }),
	};
	ctx.get = () => llm;
	const stateDir = mkdtempSync(join(tmpdir(), "trim-surface-"));
	t.after(() => rmSync(stateDir, { recursive: true, force: true }));
	const handle = applyContextTrim(ctx, { ...config, trimStateDir: stateDir });
	const session = seededSession("surf-1");
	agentsById.set("surf-1", { session });

	// Mutable dispatch: the stream-path fold check commits the first fold.
	const first = session.deriveMessages();
	await (async () => { const stream = listener({ sessionId: "surf-1", messages: session.deriveMessages(), provider: "p", model: "m" }, async function* () { yield { type: "finish", usage: { input_tokens: 1 } }; }); for await (const c of stream) void c; })();
	assert.equal(await poll(() => handle.store.ledgerOf("surf-1").blocks.length >= 1), true, "auto fold must commit");
	const block = handle.store.ledgerOf("surf-1").blocks[0];
	assert.ok(Array.isArray(block.surfaceSeqs) && block.surfaceSeqs.length === block.count, "commit-time capture stores the node span");
	// The FIRST USER message (node 0) is task-intent protected: folds start
	// after it, so the captured span begins at node 1 (docs/ladder-fold.md).
	assert.deepEqual(block.surfaceSeqs, session.rawEvents.slice(1, block.count + 1).map((event) => event.seq), "captured seqs start after the protected first user message (raw-log anchored: the stream-path sweep may already have shipped this block and rewritten the live surface)");

	// Frozen re-sends (resumed-host shape): the stream-path sweep has already
	// SHIPPED the fold before these dispatches, so the derived surface already
	// excludes the folded range — there is no pending view delta to inject
	// ("nothing-to-apply"). Pre-fix these read "none": the wire carried the raw
	// history all the way to the next turn boundary.
	assert.equal(await poll(() => block.surfaceReplaced !== undefined), true, "stream-path sweep must ship before the frozen re-sends");
	for (let i = 0; i < 2; i++) {
		await (async () => { const stream = listener(Object.freeze({ sessionId: "surf-1", messages: Object.freeze(session.deriveMessages()), provider: "p", model: "m" }), async function* () { yield { type: "finish", usage: { input_tokens: 1 } }; }); for await (const c of stream) void c; })();
	}
	assert.equal(recentTrimInjectOf("surf-1"), "nothing-to-apply", "frozen dispatches see the already-shipped surface, not a raw-history delta");

	// Turn-stopping (serial boundary): the pass ships the fold to the surface.
	hooks["agent/turn-stopping"]({ agent: { session }, turn: 3, signal: undefined });
	assert.equal(await poll(() => block.surfaceReplaced !== undefined), true, "surface replace must land");
	const events = session.rawEvents;
	const metering = events[events.length - 2];
	const replacement = events[events.length - 1];
	assert.equal(metering.type, "compaction/prune", "metering event precedes the replacement");
	assert.equal(replacement.seq, metering.seq + 1, "synchronously adjacent appends");
	assert.equal(replacement.type, "user/message");
	assert.equal(replacement.surfaceOp.op, "replace");
	assert.equal(replacement.surfaceOp.startSeq, block.surfaceSeqs[0]);
	assert.equal(replacement.surfaceOp.endSeq, block.surfaceSeqs[block.surfaceSeqs.length - 1]);
	assert.deepEqual(replacement.sourceEventSeqs, block.surfaceSeqs, "sourceEventSeqs cover every shadowed node");
	assert.equal(metering.data.shadowedTokenCount, block.approxTokens, "shadow price from the ledger");
	assert.deepEqual(metering.data.shadowedSeqs, block.surfaceSeqs);
	assert.match(replacement.data.content[0].text, /\[SWITCHMAN:TRIM\] Surface fold summary\./u);
	assert.equal(replacement.data.role, "user");
	assert.equal(replacement.data.source.kind, "user", "plain user source (v4 validator rejects checkpoint sources without an open compaction)");
	assert.equal(replacement.data.source.compactionId, undefined, "no compactionId claim");
	// deriveMessages-equivalent view shrinks: the protected first user
	// message stays at the head, the summary replaces the folded range.
	const derived = session.deriveMessages();
	assert.equal(derived.length, 9 - block.count, "shadowed range left the projection");
	assert.match(derived[0].content[0].text, /^u1 /u, "first user message stays raw (task-intent protection)");
	assert.match(derived[1].content[0].text, /Surface fold summary/u);
	assert.ok(derived.length < first.length);
	// NEW SEMANTICS: the ship's first opportunity is the stream fallback's own
	// sweep (via=stream); the turn-stopping sweep below only confirms idempotence.
	assert.match(decisionsOf(stateDir), new RegExp(`session=surf-1 surface-replace startSeq=\\d+ endSeq=\\d+ seqs=${block.count} tokens=\\d+ generation=\\d+ via=stream`, "u"));
});

test("idempotence: a second pass appends nothing", async (t) => {
	let listener = null;
	const fiber = { on: (event, fn) => { if (event === "llm/stream") listener = fn; }, off: () => {}, effect: () => {} };
	const { ctx, hooks, agentsById } = mockCtx({ llmFiber: fiber });
	const llm = { resolveModelInfo: async () => ({ context: { contextWindow: 100_000 } }), prepareCall: async () => ({ stream: async function* () { yield { type: "text-delta", text: "Idem summary." }; yield { type: "finish" }; } }) };
	ctx.get = () => llm;
	const stateDir = mkdtempSync(join(tmpdir(), "trim-surface-i-"));
	t.after(() => rmSync(stateDir, { recursive: true, force: true }));
	const handle = applyContextTrim(ctx, { ...config, trimStateDir: stateDir });
	const session = seededSession("surf-i");
	agentsById.set("surf-i", { session });
	await (async () => { const stream = listener({ sessionId: "surf-i", messages: session.deriveMessages(), provider: "p", model: "m" }, async function* () { yield { type: "finish", usage: { input_tokens: 1 } }; }); for await (const c of stream) void c; })();
	assert.equal(await poll(() => handle.store.ledgerOf("surf-i").blocks.length >= 1), true);
	hooks["agent/turn-stopping"]({ agent: { session }, turn: 1, signal: undefined });
	assert.equal(await poll(() => handle.store.ledgerOf("surf-i").blocks[0].surfaceReplaced !== undefined), true);
	const afterFirst = session.rawEvents.length;
	// Second turn-stopping AND an idle sweep: nothing more may append.
	hooks["agent/turn-stopping"]({ agent: { session }, turn: 2, signal: undefined });
	hooks["agent/status"]({ status: "idle", agent: { session: { id: "surf-i" } } });
	await poll(() => false, 40);
	assert.equal(session.rawEvents.length, afterFirst, "no duplicate replace");
});

test("compaction lock: an open compaction/start pair defers the replace", async (t) => {
	let listener = null;
	const fiber = { on: (event, fn) => { if (event === "llm/stream") listener = fn; }, off: () => {}, effect: () => {} };
	const { ctx, hooks, agentsById } = mockCtx({ llmFiber: fiber });
	const llm = { resolveModelInfo: async () => ({ context: { contextWindow: 100_000 } }), prepareCall: async () => ({ stream: async function* () { yield { type: "text-delta", text: "Lock summary." }; yield { type: "finish" }; } }) };
	ctx.get = () => llm;
	const stateDir = mkdtempSync(join(tmpdir(), "trim-surface-l-"));
	t.after(() => rmSync(stateDir, { recursive: true, force: true }));
	const handle = applyContextTrim(ctx, { ...config, trimStateDir: stateDir });
	const session = seededSession("surf-l");
	agentsById.set("surf-l", { session });
	// Open the lock BEFORE the first dispatch: the stream-path sweep (new) must
	// defer under it like any other trigger, so the no-replace-under-lock
	// assertion stays meaningful in a topology where a sweep fires every stream.
	session.append("compaction/start", { compactionId: "c-1", turn: null });
	await (async () => { const stream = listener({ sessionId: "surf-l", messages: session.deriveMessages(), provider: "p", model: "m" }, async function* () { yield { type: "finish", usage: { input_tokens: 1 } }; }); for await (const c of stream) void c; })();
	assert.equal(await poll(() => handle.store.ledgerOf("surf-l").blocks.length >= 1), true);
	await poll(() => false, 40);
	const before = session.rawEvents.length;
	assert.equal(handle.store.ledgerOf("surf-l").blocks[0].surfaceReplaced, undefined, "no replace under the lock");
	assert.ok(session.rawEvents.length === before, "no appends under the lock");
	assert.match(decisionsOf(stateDir), /session=surf-l surface-replace skipped reason=compaction-lock/u);
	// Lock released: the same boundary ships it.
	session.append("compaction/end", { compactionId: "c-1", turn: null });
	hooks["agent/turn-stopping"]({ agent: { session }, turn: 2, signal: undefined });
	assert.equal(await poll(() => handle.store.ledgerOf("surf-l").blocks[0].surfaceReplaced !== undefined), true, "ships after compaction/end");
});

test("surfaceFold=false: the pass never appends", async (t) => {
	let listener = null;
	const fiber = { on: (event, fn) => { if (event === "llm/stream") listener = fn; }, off: () => {}, effect: () => {} };
	const { ctx, hooks, agentsById } = mockCtx({ llmFiber: fiber });
	const llm = { resolveModelInfo: async () => ({ context: { contextWindow: 100_000 } }), prepareCall: async () => ({ stream: async function* () { yield { type: "text-delta", text: "Flag summary." }; yield { type: "finish" }; } }) };
	ctx.get = () => llm;
	const stateDir = mkdtempSync(join(tmpdir(), "trim-surface-f-"));
	t.after(() => rmSync(stateDir, { recursive: true, force: true }));
	const handle = applyContextTrim(ctx, { ...config, surfaceFold: false, trimStateDir: stateDir });
	const session = seededSession("surf-f");
	agentsById.set("surf-f", { session });
	await (async () => { const stream = listener({ sessionId: "surf-f", messages: session.deriveMessages(), provider: "p", model: "m" }, async function* () { yield { type: "finish", usage: { input_tokens: 1 } }; }); for await (const c of stream) void c; })();
	assert.equal(await poll(() => handle.store.ledgerOf("surf-f").blocks.length >= 1), true);
	hooks["agent/turn-stopping"]({ agent: { session }, turn: 1, signal: undefined });
	await poll(() => false, 40);
	assert.equal(handle.store.ledgerOf("surf-f").blocks[0].surfaceReplaced, undefined);
	assert.ok(session.rawEvents.every((event) => event.surfaceOp === undefined || event.surfaceOp === "append"), "no replace events");
	assert.match(decisionsOf(stateDir), /session=surf-f surface-replace skipped reason=disabled/u);
});

test("missing service: legacy fallback, no appends, skip row logged", async (t) => {
	let listener = null;
	const fiber = { on: (event, fn) => { if (event === "llm/stream") listener = fn; }, off: () => {}, effect: () => {} };
	const { ctx, hooks } = mockCtx({ llmFiber: fiber, withAgents: false });
	const llm = { resolveModelInfo: async () => ({ context: { contextWindow: 100_000 } }), prepareCall: async () => ({ stream: async function* () { yield { type: "text-delta", text: "Legacy summary." }; yield { type: "finish" }; } }) };
	ctx.get = () => llm;
	const stateDir = mkdtempSync(join(tmpdir(), "trim-surface-m-"));
	t.after(() => rmSync(stateDir, { recursive: true, force: true }));
	const handle = applyContextTrim(ctx, { ...config, trimStateDir: stateDir });
	const session = seededSession("surf-m");
	await (async () => { const stream = listener({ sessionId: "surf-m", messages: session.deriveMessages(), provider: "p", model: "m" }, async function* () { yield { type: "finish", usage: { input_tokens: 1 } }; }); for await (const c of stream) void c; })();
	assert.equal(await poll(() => handle.store.ledgerOf("surf-m").blocks.length >= 1), true);
	assert.equal(handle.store.ledgerOf("surf-m").blocks[0].surfaceSeqs, undefined, "capture is a no-op without the service");
	hooks["agent/turn-stopping"]({ agent: { session: { id: "surf-m" } }, turn: 1, signal: undefined });
	hooks["agent/status"]({ status: "idle", agent: { session: { id: "surf-m" } } });
	await poll(() => false, 40);
	assert.equal(handle.store.ledgerOf("surf-m").blocks[0].surfaceReplaced, undefined);
	assert.ok(session.rawEvents.every((event) => event.surfaceOp === undefined || event.surfaceOp === "append"), "legacy: nothing appended");
	assert.match(decisionsOf(stateDir), /session=surf-m surface-replace skipped reason=no-service/u);
});

test("stale capture with locating refs: safe re-location ships the same range", async (t) => {
	let listener = null;
	const fiber = { on: (event, fn) => { if (event === "llm/stream") listener = fn; }, off: () => {}, effect: () => {} };
	const { ctx, hooks, agentsById } = mockCtx({ llmFiber: fiber });
	const llm = { resolveModelInfo: async () => ({ context: { contextWindow: 100_000 } }), prepareCall: async () => ({ stream: async function* () { yield { type: "text-delta", text: "Relocated capture." }; yield { type: "finish" }; } }) };
	ctx.get = () => llm;
	const stateDir = mkdtempSync(join(tmpdir(), "trim-surface-v-"));
	t.after(() => rmSync(stateDir, { recursive: true, force: true }));
	const handle = applyContextTrim(ctx, { ...config, trimStateDir: stateDir });
	const session = seededSession("surf-v");
	agentsById.set("surf-v", { session });
	await (async () => { const stream = listener({ sessionId: "surf-v", messages: session.deriveMessages(), provider: "p", model: "m" }, async function* () { yield { type: "finish", usage: { input_tokens: 1 } }; }); for await (const c of stream) void c; })();
	assert.equal(await poll(() => handle.store.ledgerOf("surf-v").blocks.length >= 1), true);
	const block = handle.store.ledgerOf("surf-v").blocks[0];
	assert.ok(Array.isArray(block.surfaceSeqs) && block.surfaceSeqs.length === block.count);
	const trueSeqs = block.surfaceSeqs.slice();
	// Tamper: drop a middle seq — the dense coverage check fails, but the
	// block's refs still resolve count-anchored on the live surface and no
	// other block replaced that range. The pass re-locates onto the SAME range
	// and ships it (post-1.10.1 safety rule), never a different one.
	block.surfaceSeqs = [block.surfaceSeqs[0], ...block.surfaceSeqs.slice(2)];
	hooks["agent/turn-stopping"]({ agent: { session }, turn: 1, signal: undefined });
	assert.equal(await poll(() => block.surfaceReplaced !== undefined), true, "safe re-location ships");
	assert.equal(block.surfaceSkip, undefined, "no incomplete-seqs tombstone when re-location is provably the same fold");
	const replace = session.rawEvents.find((event) => event.surfaceOp?.op === "replace");
	assert.notEqual(replace, undefined);
	assert.deepEqual(replace.sourceEventSeqs, trueSeqs, "the shipped range is the refs' true node span, not a re-target");
	assert.match(decisionsOf(stateDir), /session=surf-v surface-replace startSeq=\d+ endSeq=\d+/u);
	// Idempotent afterwards: the durable marker keeps later sweeps quiet.
	const eventsAfterShip = session.rawEvents.length;
	hooks["agent/turn-stopping"]({ agent: { session }, turn: 2, signal: undefined });
	await poll(() => false, 20);
	assert.equal(session.rawEvents.length, eventsAfterShip, "no second replace append");
});

test("crash window: lost surfaceReplaced marker never re-ships the range", async (t) => {
	let listener = null;
	const fiber = { on: (event, fn) => { if (event === "llm/stream") listener = fn; }, off: () => {}, effect: () => {} };
	const { ctx, hooks, agentsById } = mockCtx({ llmFiber: fiber });
	const llm = { resolveModelInfo: async () => ({ context: { contextWindow: 100_000 } }), prepareCall: async () => ({ stream: async function* () { yield { type: "text-delta", text: "Crash summary." }; yield { type: "finish" }; } }) };
	ctx.get = () => llm;
	const stateDir = mkdtempSync(join(tmpdir(), "trim-surface-c-"));
	t.after(() => rmSync(stateDir, { recursive: true, force: true }));
	const handle = applyContextTrim(ctx, { ...config, trimStateDir: stateDir });
	const session = seededSession("surf-c");
	agentsById.set("surf-c", { session });
	await (async () => { const stream = listener({ sessionId: "surf-c", messages: session.deriveMessages(), provider: "p", model: "m" }, async function* () { yield { type: "finish", usage: { input_tokens: 1 } }; }); for await (const c of stream) void c; })();
	assert.equal(await poll(() => handle.store.ledgerOf("surf-c").blocks.length >= 1), true);
	const block = handle.store.ledgerOf("surf-c").blocks[0];
	hooks["agent/turn-stopping"]({ agent: { session }, turn: 1, signal: undefined });
	assert.equal(await poll(() => block.surfaceReplaced !== undefined), true);
	const afterShip = session.rawEvents.length;
	// Simulate the crash window: the marker persist is lost across restart.
	delete block.surfaceReplaced;
	hooks["agent/turn-stopping"]({ agent: { session }, turn: 2, signal: undefined });
	hooks["agent/status"]({ status: "idle", agent: { session: { id: "surf-c" } } });
	await poll(() => false, 40);
	// The shadowed seqs left surface.nodes when the range shipped, so the
	// stored capture can never validate again: the block terminates as
	// superseded (material already off the wire) — and no second
	// replacement is ever appended.
	assert.equal(session.rawEvents.length, afterShip, "no second replace append");
	assert.equal(session.rawEvents.filter((event) => event.surfaceOp?.op === "replace").length, 1, "exactly one replace event ever");
	assert.equal(block.surfaceSuperseded?.reason, "shadowed", "terminal supersede — the shipped range never re-ships");
	assert.match(decisionsOf(stateDir), /session=surf-c surface-replace skipped reason=superseded-shadowed/u);
});

test("surface channel alive: a recent ship stands down the wire-raw fold pause and banner", async (t) => {
	let listener = null;
	const fiber = { on: (event, fn) => { if (event === "llm/stream") listener = fn; }, off: () => {}, effect: () => {} };
	const { ctx, hooks, agentsById, contexts } = mockCtx({ llmFiber: fiber });
	const llm = { resolveModelInfo: async () => ({ context: { contextWindow: 100_000 } }), prepareCall: async () => ({ stream: async function* () { yield { type: "text-delta", text: "Relax summary." }; yield { type: "finish" }; } }) };
	ctx.get = () => llm;
	const stateDir = mkdtempSync(join(tmpdir(), "trim-surface-r-"));
	t.after(() => rmSync(stateDir, { recursive: true, force: true }));
	const handle = applyContextTrim(ctx, { ...config, trimStateDir: stateDir });
	const session = seededSession("surf-r");
	agentsById.set("surf-r", { session });
	async function dispatch(messages) {
		const stream = listener({ sessionId: "surf-r", messages, provider: "p", model: "m" }, async function* () { yield { type: "finish", usage: { input_tokens: 1 } }; });
		for await (const chunk of stream) void chunk;
	}

	// Fold 1 commits on the first mutable dispatch, then ships (channel alive).
	await dispatch(session.deriveMessages());
	assert.equal(await poll(() => handle.store.ledgerOf("surf-r").blocks.length >= 1), true);
	hooks["agent/turn-stopping"]({ agent: { session }, turn: 1, signal: undefined });
	assert.equal(await poll(() => handle.store.ledgerOf("surf-r").blocks[0].surfaceReplaced !== undefined), true, "block 1 ships");

	// Grow the history, then commit an UNSHIPPED block whose range still
	// locates (store.commitFold directly — no sweep follows).
	for (let i = 5; i <= 10; i++) {
		session.append("user/message", { id: `u${i}`, role: "user", source: { kind: "user" }, content: [{ type: "text", text: `u${i} ` + "F".repeat(4_000) }] }, { surfaceOp: "append" });
		session.append("assistant/message", { message: { id: `a${i}`, role: "assistant", source: { kind: "model" }, content: [{ type: "text", text: `a${i} ` + "F".repeat(4_000) }] } }, { surfaceOp: "append" });
	}
	const derived = session.deriveMessages();
	const first = derived.find((message) => message.id === "u5");
	const last = derived.find((message) => message.id === "a6");
	assert.notEqual(first, undefined);
	assert.notEqual(last, undefined);
	const commit = handle.store.commitFold("surf-r", { refRange: { firstId: first.id, lastId: last.id }, count: 4, approxTokens: 9_000, summary: "Unshipped block.", kind: "summary", tier: "model" }, null);
	assert.equal(commit.ok, true, "unshipped block commits");

	// Frozen dispatch: the unshipped block locates (applied>0) but neither
	// injection path works → inject "none", while the surface channel stays
	// alive through block 1's recent ship.
	const frozenStream = listener(Object.freeze({ sessionId: "surf-r", messages: Object.freeze(session.deriveMessages()), provider: "p", model: "m" }), async function* () { yield { type: "finish", usage: { input_tokens: 1 } }; });
	for await (const chunk of frozenStream) void chunk;
	assert.equal(recentTrimInjectOf("surf-r"), "none");

	// Idle fold cycle: the injection-unavailable pause must NOT fire — the
	// cycle runs its full evaluation (a third FOLD is cadence-gated to 60s
	// between folds, so the decision ROW is the pass signal here).
	hooks["agent/status"]({ status: "idle", agent: { session: { id: "surf-r" } } });
	assert.equal(await poll(() => /session=surf-r via=idle action=/.test(decisionsOf(stateDir))), true, "idle cycle ran its evaluation");
	const log = decisionsOf(stateDir);
	assert.doesNotMatch(log, /session=surf-r [^\n]*injection-unavailable/u, "no injection-unavailable pause while the channel is alive");
	assert.match(log, /session=surf-r via=idle action=/u, "the idle cycle ran");

	// Banner: REMOVED from the model view (model-invisibility invariant,
	// docs/ladder-fold.md) — the trim layer registers no systemPrompt
	// context at all; the human reads the wire-truth state from
	// decisions.log's view-applied rows instead.
	assert.equal(contexts.length, 0, "no model-visible trim context is registered");
	assert.match(decisionsOf(stateDir), /session=surf-r view-applied [^\n]*injected=none/u, "the frozen dispatch is visible to the human in the log");
});

test("count-less legacy block: not-located hard skip, never a guessed range", async (t) => {
	let listener = null;
	const fiber = { on: (event, fn) => { if (event === "llm/stream") listener = fn; }, off: () => {}, effect: () => {} };
	const { ctx, hooks, agentsById } = mockCtx({ llmFiber: fiber });
	ctx.get = () => null;
	const stateDir = mkdtempSync(join(tmpdir(), "trim-surface-n-"));
	t.after(() => rmSync(stateDir, { recursive: true, force: true }));
	const handle = applyContextTrim(ctx, { ...config, trimStateDir: stateDir });
	const session = seededSession("surf-n");
	agentsById.set("surf-n", { session });
	// Two IDENTICAL id-less messages: both derive one content-hash ref, so a
	// last-occurrence GUESS would fold the pair [dup, dup] — the hardened
	// count-anchored resolution must refuse instead.
	const dup = { role: "user", source: { kind: "user" }, content: [{ type: "text", text: "duplicate payload" }] };
	session.append("user/message", { ...dup }, { surfaceOp: "append" });
	session.append("user/message", { ...dup }, { surfaceOp: "append" });
	const nodesBefore = session.surface.nodes.length;
	const dupRef = refOf(dup, 0);
	const block = { id: "b-legacy", kind: "summary", tier: "model", refRange: { firstId: dupRef, lastId: dupRef }, count: 0, approxTokens: 10, summary: "Legacy count-less block." };
	handle.store.ledgerOf("surf-n").blocks.push(block);

	hooks["agent/turn-stopping"]({ agent: { session }, turn: 1, signal: undefined });
	await poll(() => false, 40);
	hooks["agent/turn-stopping"]({ agent: { session }, turn: 2, signal: undefined });
	await poll(() => false, 20);

	// Exactly one per-block row, a durable tombstone, and no shadowing.
	const rows = decisionsOf(stateDir).split("\n").filter((line) => line.includes("session=surf-n") && line.includes("reason=not-located"));
	assert.equal(rows.length, 1, "exactly one not-located row");
	assert.match(rows[0], /block=b-legacy/u);
	assert.equal(block.surfaceSkip?.reason, "not-located", "tombstone written");
	assert.equal(block.surfaceReplaced, undefined, "never shipped");
	assert.equal(session.rawEvents.filter((event) => event.surfaceOp?.op === "replace").length, 0, "no replace events");
	assert.equal(session.surface.nodes.length, nodesBefore, "surface untouched — no guessed range shadowed");
});

test("instruction survives stored and live surface ranges and nudge pruning", async () => {
	for (const stored of [false, true]) {
		const session = mockSession(`instruction-guard-${stored}`);
		const instruction = { id: `${INSTRUCTION_MESSAGE_ID_PREFIX}fixture`, role: "user", source: { kind: "user" }, content: [{ type: "text", text: "fixed instruction" }] };
		const ordinary = { id: "ordinary", role: "user", source: { kind: "user" }, content: [{ type: "text", text: "task" }] };
		session.append("user/message", instruction, { surfaceOp: "append" });
		session.append("user/message", ordinary, { surfaceOp: "append" });
		const block = { id: "legacy-instruction", kind: "summary", tier: "model", refRange: { firstId: instruction.id, lastId: ordinary.id }, count: 2, approxTokens: 10, summary: "old" };
		const ledger = { blocks: [block] };
		const pass = createSurfaceFoldPass({ ctx: { agents: { get: () => ({ session }) } }, config, store: { ledgerOf: () => ledger, persist: () => {} }, decisionLog: () => {}, warn: () => {} });
		assert.equal(pass.captureFoldSeqs(session.id, block), false);
		if (stored) block.surfaceSeqs = [...session.surface.nodes];
		assert.equal(await pass.sweep(session.id), 0);
		assert.equal(block.surfaceSkip?.reason, "session-instruction");
		assert.equal(pass.nudgePrune(session.id, [0]), false);
		assert.deepEqual(session.deriveMessages(), [instruction, ordinary]);
		assert.equal(session.rawEvents.filter((event) => event.surfaceOp?.op === "replace").length, 0);
	}
});

test("system head: clamped out of stored and live ranges; head-only blocks tombstone", async (t) => {
	let listener = null;
	const fiber = { on: (event, fn) => { if (event === "llm/stream") listener = fn; }, off: () => {}, effect: () => {} };
	const { ctx, hooks, agentsById } = mockCtx({ llmFiber: fiber });
	ctx.get = () => null;
	const stateDir = mkdtempSync(join(tmpdir(), "trim-surface-s-"));
	t.after(() => rmSync(stateDir, { recursive: true, force: true }));
	const handle = applyContextTrim(ctx, { ...config, trimStateDir: stateDir });
	// Session whose surface node 0 IS the system prompt (the real wire head
	// shape that tripped the host's assertSystemHeadRewrite).
	const session = mockSession("surf-sh");
	session.append("system/message", { message: { id: "sys-0", role: "system", source: { kind: "system" }, content: [{ type: "text", text: "system prompt " + "S".repeat(2_000) }] } }, { surfaceOp: "append" });
	for (let i = 1; i <= 4; i++) {
		session.append("user/message", { id: `u${i}`, role: "user", source: { kind: "user" }, content: [{ type: "text", text: `u${i} ` + "F".repeat(4_000) }] }, { surfaceOp: "append" });
		session.append("assistant/message", { message: { id: `a${i}`, role: "assistant", source: { kind: "model" }, content: [{ type: "text", text: `a${i} ` + "F".repeat(4_000) }] } }, { surfaceOp: "append" });
	}
	agentsById.set("surf-sh", { session });
	assert.equal(session.surface.nodes[0], 0, "node 0 is the system head");
	// Block 1: LEGACY stored capture spanning the head (pre-clamp persisted
	// shape — the ship-time clamp must strip the head). Block 2: a head-only
	// range (nothing foldable remains). Block 3: a later range without a
	// capture (live-location path, must locate past the head untouched).
	const headBlock = { id: "b-head", kind: "summary", tier: "model", refRange: { firstId: "sys-0", lastId: "a1" }, count: 3, approxTokens: 1_000, summary: "Head block." };
	headBlock.surfaceSeqs = session.surface.nodes.slice(0, 3);
	const headOnlyBlock = { id: "b-headonly", kind: "summary", tier: "model", refRange: { firstId: "sys-0", lastId: "sys-0" }, count: 1, approxTokens: 500, summary: "Head-only block." };
	headOnlyBlock.surfaceSeqs = [0];
	const tailBlock = { id: "b-tail", kind: "summary", tier: "model", refRange: { firstId: "u2", lastId: "a2" }, count: 2, approxTokens: 1_000, summary: "Tail block." };
	handle.store.ledgerOf("surf-sh").blocks.push(headBlock, headOnlyBlock, tailBlock);

	hooks["agent/turn-stopping"]({ agent: { session }, turn: 1, signal: undefined });
	assert.equal(await poll(() => headBlock.surfaceReplaced !== undefined && tailBlock.surfaceReplaced !== undefined), true, "the clamped head block and the tail block ship");
	assert.equal(headBlock.surfaceSkip, undefined, "a head-spanning block clamps instead of tombstoning");
	assert.equal(headBlock.surfaceReplaced.startSeq, 1, "the shipped range starts AFTER the head seq");
	assert.equal(headBlock.surfaceReplaced.endSeq, 2, "the shipped range keeps the foldable tail of the capture");
	assert.equal(headOnlyBlock.surfaceReplaced, undefined, "a head-only block never ships");
	assert.equal(headOnlyBlock.surfaceSkip?.reason, "system-head", "head-only tombstone persisted");
	const replaces = session.rawEvents.filter((event) => event.surfaceOp?.op === "replace");
	assert.equal(replaces.length, 2, "exactly two replace pairs appended");
	for (const event of replaces) {
		assert.notEqual(event.surfaceOp.startSeq, 0, "no shipped range covers node 0");
		assert.equal(event.surfaceOp.startSeq === 0 || event.sourceEventSeqs.includes(0), false, "no shadowed seqs include the system head");
	}
	const log = decisionsOf(stateDir);
	assert.match(log, /session=surf-sh surface-replace skipped reason=system-head .*block=b-headonly/u);
	assert.match(log, /session=surf-sh surface-replace startSeq=\d+ endSeq=\d+/u, "the ship rows are logged");

	// Second sweep after the content generation moved: the head-only
	// tombstone re-opens but the per-block row stays deduped to one, and
	// nothing new appends.
	hooks["agent/turn-stopping"]({ agent: { session }, turn: 2, signal: undefined });
	await poll(() => false, 20);
	const headRows = decisionsOf(stateDir).split("\n").filter((line) => line.includes("reason=system-head"));
	assert.equal(headRows.length, 1, "exactly one system-head row across sweeps");
	assert.equal(session.rawEvents.filter((event) => event.surfaceOp?.op === "replace").length, 2, "still exactly two replaces");
});

test("capture clamp: a fresh commit over the head stores a clamped capture, marker set", async (t) => {
	let listener = null;
	const fiber = { on: (event, fn) => { if (event === "llm/stream") listener = fn; }, off: () => {}, effect: () => {} };
	const { ctx, hooks, agentsById } = mockCtx({ llmFiber: fiber });
	ctx.get = () => null;
	const stateDir = mkdtempSync(join(tmpdir(), "trim-surface-cc-"));
	t.after(() => rmSync(stateDir, { recursive: true, force: true }));
	const handle = applyContextTrim(ctx, { ...config, trimStateDir: stateDir });
	const session = mockSession("surf-cc");
	session.append("system/message", { message: { id: "sys-0", role: "system", source: { kind: "system" }, content: [{ type: "text", text: "system prompt " + "S".repeat(2_000) }] } }, { surfaceOp: "append" });
	for (let i = 1; i <= 2; i++) {
		session.append("user/message", { id: `u${i}`, role: "user", source: { kind: "user" }, content: [{ type: "text", text: `u${i} ` + "F".repeat(4_000) }] }, { surfaceOp: "append" });
		session.append("assistant/message", { message: { id: `a${i}`, role: "assistant", source: { kind: "model" }, content: [{ type: "text", text: `a${i} ` + "F".repeat(4_000) }] } }, { surfaceOp: "append" });
	}
	agentsById.set("surf-cc", { session });
	const commit = handle.store.commitFold("surf-cc", { refRange: { firstId: "sys-0", lastId: "a1" }, count: 3, approxTokens: 900, summary: "Wide head block.", kind: "summary", tier: "model" }, null);
	assert.equal(commit.ok, true);
	assert.equal(handle.surfacePass.captureFoldSeqs("surf-cc", commit.block), true, "capture resolves");
	assert.equal(commit.block.surfaceHeadClamped, true, "clamp marker recorded");
	assert.deepEqual(commit.block.surfaceSeqs, [1, 2], "the stored capture never contains the head seq 0");

	// The clamped capture ships from the stored path (identity check skips
	// the deliberately dropped first endpoint).
	hooks["agent/turn-stopping"]({ agent: { session }, turn: 1, signal: undefined });
	assert.equal(await poll(() => commit.block.surfaceReplaced !== undefined), true, "clamped capture ships");
	assert.equal(commit.block.surfaceReplaced.startSeq, 1, "shipped range starts after the head");
	const replace = session.rawEvents.find((event) => event.surfaceOp?.op === "replace");
	assert.equal(replace.surfaceOp.startSeq, 1);
	assert.equal(replace.surfaceOp.endSeq, 2);
	assert.deepEqual(replace.sourceEventSeqs, [1, 2]);
});

/** Append a real-shaped shipped replace pair over [startSeq, endSeq] and
 * return the replacement event. The replacement body carries the
 * acp_summary_ id, exactly like surface.js's own append. */
function shipReplace(session, startSeq, endSeq, blockId) {
	const nodes = session.surface.nodes;
	const span = nodes.slice(nodes.indexOf(startSeq), nodes.indexOf(endSeq) + 1);
	session.append("compaction/prune", { shadowedRange: { start: startSeq, end: endSeq }, shadowedSeqs: span, shadowedTokenCount: 1_000 });
	return session.append("user/message", { id: `acp_summary_${blockId}`, role: "user", content: [{ type: "text", text: `[SWITCHMAN:TRIM] ${blockId} summary` }] }, { surfaceOp: { op: "replace", startSeq, endSeq }, sourceEventSeqs: span });
}

test("capture roundtrip across a preceding replace pair: non-monotonic node order ships", async (t) => {
	const { ctx, agentsById } = mockCtx({ withAgents: true });
	ctx.get = () => null;
	const stateDir = mkdtempSync(join(tmpdir(), "trim-surface-nm-"));
	t.after(() => rmSync(stateDir, { recursive: true, force: true }));
	const handle = applyContextTrim(ctx, { ...config, trimStateDir: stateDir });
	const session = seededSession("surf-nm");
	agentsById.set("surf-nm", { session });
	// A fold that already shipped: replace nodes 2..5 (seqs 2,3,4,5) with a
	// NEW event (seq 9; seq 8 is the log-only metering row), exactly the shape
	// of the real fold #1 whose acp_summary_ message later became fold #2's
	// first message. Surface order becomes [0, 1, 9, 6, 7] — NOT ascending.
	shipReplace(session, 2, 5, "b-first");
	assert.deepEqual(session.surface.nodes, [0, 1, 9, 6, 7], "replacement seq spliced into the middle");
	// Fresh nodes appended after the replacement (turns since the ship).
	session.append("user/message", { id: "u9", role: "user", source: { kind: "user" }, content: [{ type: "text", text: "u9 " + "F".repeat(4_000) }] }, { surfaceOp: "append" });
	session.append("assistant/message", { message: { id: "a9", role: "assistant", source: { kind: "model" }, content: [{ type: "text", text: "a9 " + "F".repeat(4_000) }] } }, { surfaceOp: "append" });
	const block = { id: "b-second", kind: "summary", tier: "model", refRange: { firstId: "acp_summary_b-first", lastId: "a9" }, count: 5, approxTokens: 9_000, summary: "Second fold." };
	handle.store.ledgerOf("surf-nm").blocks.push(block);

	assert.equal(handle.surfacePass.captureFoldSeqs("surf-nm", block), true, "commit-time capture resolves");
	assert.deepEqual(block.surfaceSeqs, [9, 6, 7, 10, 11], "capture keeps MODEL-VISIBLE order");
	assert.equal(block.surfaceSeqs.some((seq, i) => i > 0 && seq < block.surfaceSeqs[i - 1]), true, "the span is legitimately non-monotonic in seq space");

	// THE ROUND TRIP: a capture produced from this surface must validate against
	// the same surface. Pre-fix the ascending check rejected it and the sweep
	// tombstoned with incomplete-seqs forever.
	const shipped = await handle.surfacePass.sweep("surf-nm", "test");
	assert.equal(shipped, 1, "the capture round-trips and ships");
	assert.equal(block.surfaceSkip, undefined, "no incomplete-seqs tombstone");
	assert.equal(block.surfaceReplaced?.startSeq, 9);
	assert.equal(block.surfaceReplaced?.endSeq, 11);
	assert.doesNotMatch(decisionsOf(stateDir), /reason=incomplete-seqs/u);
	const replace = session.rawEvents.find((event) => event.data?.id === "acp_summary_b-second");
	assert.notEqual(replace, undefined);
	assert.deepEqual(replace.sourceEventSeqs, [9, 6, 7, 10, 11], "sourceEventSeqs cover the shadowed nodes in node order");
	assert.deepEqual(session.deriveMessages().map((message) => message.id), ["u1", "a1", "acp_summary_b-second"], "the folded range left the projection");
});

/** Tool-pair fixtures: DSH-native message shapes (assistant content block
 *  {type:'tool-call',id}; role:'tool' message carrying toolCallId) — exactly
 *  what the c74 session logged. */
function appendToolUser(session, id) {
	return session.append("user/message", { id, role: "user", source: { kind: "user" }, content: [{ type: "text", text: `user ${"F".repeat(400)}` }] }, { surfaceOp: "append" });
}
function appendToolCalls(session, id, callIds) {
	return session.append("assistant/message", { message: { id, role: "assistant", source: { kind: "model" }, content: [{ type: "text", text: `calling ${"F".repeat(400)}` }, ...callIds.map((callId) => ({ type: "tool-call", id: callId }))] } }, { surfaceOp: "append" });
}
function appendToolResult(session, id, callId) {
	return session.append("tool/result", { message: { id, role: "tool", source: { kind: "tool" }, toolCallId: callId, content: [{ type: "text", text: `result ${"F".repeat(400)}` }] } }, { surfaceOp: "append" });
}
/** Tool-pair integrity of the LIVE surface projection: results whose call id
 *  no longer appears (orphan results) and calls with no result (orphan calls).
 *  The whole point of the closure pass is keeping both counters at zero. */
function pairIntegrityOf(session) {
	const messages = session.deriveMessages();
	const callIds = new Set();
	const resultIds = new Set();
	for (const message of messages) {
		for (const block of Array.isArray(message?.content) ? message.content : []) {
			if (block?.type === "tool-call" && typeof block.id === "string") callIds.add(block.id);
		}
		if (message?.role === "tool" && typeof message.toolCallId === "string") resultIds.add(message.toolCallId);
	}
	let orphanCalls = 0;
	let orphanResults = 0;
	for (const id of callIds) if (!resultIds.has(id)) orphanCalls += 1;
	for (const id of resultIds) if (!callIds.has(id)) orphanResults += 1;
	return { orphanCalls, orphanResults };
}

test("tool-pair closure: a range ending inside a multi-result step extends over every result", async (t) => {
	const { ctx, agentsById } = mockCtx({ withAgents: true });
	ctx.get = () => null;
	const stateDir = mkdtempSync(join(tmpdir(), "trim-surface-tpa-"));
	t.after(() => rmSync(stateDir, { recursive: true, force: true }));
	const handle = applyContextTrim(ctx, { ...config, trimStateDir: stateDir });
	const session = mockSession("surf-tpa");
	const u1 = appendToolUser(session, "u1"); // node 0
	const a1 = appendToolCalls(session, "a1", ["c1", "c2"]); // node 1
	const r1 = appendToolResult(session, "r1", "c1"); // node 2
	const r2 = appendToolResult(session, "r2", "c2"); // node 3
	appendToolUser(session, "u2"); // node 4
	agentsById.set("surf-tpa", { session });
	// The fold's ref range ends on the FIRST result of a two-call step, so the
	// second call is inside the range with its result outside. This is the
	// capture→ship roundtrip: the capture must store exactly the located span
	// (a pre-closed capture breaks validateStoredSeqs endpoint identity and
	// makes the block permanently unshippable), and the sweep closes it.
	const block = { id: "b-tpa", kind: "summary", tier: "model", refRange: { firstId: "u1", lastId: "r1" }, count: 3, approxTokens: 900, summary: "Split step." };
	assert.equal(handle.surfacePass.captureFoldSeqs("surf-tpa", block), true, "capture resolves");
	assert.deepEqual(block.surfaceSeqs, [u1.seq, a1.seq, r1.seq], "capture stores the located span, never a pre-closed one");
	handle.store.ledgerOf("surf-tpa").blocks.push(block);

	assert.equal(await handle.surfacePass.sweep("surf-tpa", "test"), 1, "the block ships after closing");
	const prune = session.rawEvents.find((event) => event.type === "compaction/prune");
	const replace = session.rawEvents.find((event) => event.surfaceOp?.op === "replace");
	assert.deepEqual(prune.data.shadowedRange, { start: u1.seq, end: r2.seq }, "shipped range closes forward over the second result");
	assert.deepEqual(prune.data.shadowedSeqs, [u1.seq, a1.seq, r1.seq, r2.seq]);
	assert.equal(replace.surfaceOp.endSeq, r2.seq, "surfaceOp.endSeq is the last result seq");
	assert.deepEqual(replace.sourceEventSeqs, [u1.seq, a1.seq, r1.seq, r2.seq], "sourceEventSeqs densely cover the extended span");
	assert.equal(block.surfaceSkip, undefined, "no tombstone for a closable range");
	assert.deepEqual(pairIntegrityOf(session), { orphanCalls: 0, orphanResults: 0 }, "the wire shape has no split pair");
});

test("tool-pair closure: a leading legacy orphan result is absorbed (healing ship)", async (t) => {
	const { ctx, agentsById } = mockCtx({ withAgents: true });
	ctx.get = () => null;
	const stateDir = mkdtempSync(join(tmpdir(), "trim-surface-tpb-"));
	t.after(() => rmSync(stateDir, { recursive: true, force: true }));
	const handle = applyContextTrim(ctx, { ...config, trimStateDir: stateDir });
	const session = mockSession("surf-tpb");
	const u1 = appendToolUser(session, "u1"); // node 0
	const a1 = appendToolCalls(session, "a1", ["c1"]); // node 1
	const r1 = appendToolResult(session, "r1", "c1"); // node 2
	const u2 = appendToolUser(session, "u2"); // node 3
	const a2 = appendToolCalls(session, "a2", []); // node 4 (call-less assistant text)
	agentsById.set("surf-tpb", { session });
	// Pre-fix damage: an earlier fold already replaced the assistant call node
	// on its own, leaving the result as an orphan. Surface order: [u1, r1, u2,
	// a2, replacement].
	shipReplace(session, a1.seq, a1.seq, "b-prev");
	assert.deepEqual(session.surface.nodes, [u1.seq, session.rawEvents[session.rawEvents.length - 1].seq, r1.seq, u2.seq, a2.seq]);
	assert.deepEqual(pairIntegrityOf(session), { orphanCalls: 0, orphanResults: 1 }, "the legacy surface has one orphan result");
	// The next fold's range starts AT the orphan result. Its call is already
	// shadowed (absent from the live surface) → the span is kept as captured:
	// shipping removes the orphan (the healing direction, design §2).
	const block = { id: "b-tpb", kind: "summary", tier: "model", refRange: { firstId: "r1", lastId: "a2" }, count: 3, approxTokens: 900, summary: "Heal orphan." };
	assert.equal(handle.surfacePass.captureFoldSeqs("surf-tpb", block), true, "capture keeps the healing span (consistent with the ship-time rule)");
	assert.deepEqual(block.surfaceSeqs, [r1.seq, u2.seq, a2.seq], "the healing span is stored as located, not extended backwards");
	handle.store.ledgerOf("surf-tpb").blocks.push(block);

	assert.equal(await handle.surfacePass.sweep("surf-tpb", "test"), 1, "the leading orphan result does not block the ship");
	const prune = session.rawEvents.filter((event) => event.type === "compaction/prune").at(-1); // the b-prev ship already logged one
	assert.equal(prune.data.shadowedRange.start, r1.seq, "the shipped range starts at the orphan result seq");
	assert.equal(prune.data.shadowedSeqs.includes(r1.seq), true, "the prune's shadowedSeqs contain the orphan result seq");
	assert.equal(block.surfaceSkip, undefined, "no tool-pair-unclosed tombstone");
	assert.deepEqual(pairIntegrityOf(session), { orphanCalls: 0, orphanResults: 0 }, "shipping the span absorbed the orphan result");
});

test("tool-pair closure: a call with no result on the surface tombstones tool-pair-unclosed", async (t) => {
	const { ctx, agentsById } = mockCtx({ withAgents: true });
	ctx.get = () => null;
	const stateDir = mkdtempSync(join(tmpdir(), "trim-surface-tpc-"));
	t.after(() => rmSync(stateDir, { recursive: true, force: true }));
	const handle = applyContextTrim(ctx, { ...config, trimStateDir: stateDir });
	const session = mockSession("surf-tpc");
	const u1 = appendToolUser(session, "u1"); // node 0
	const a1 = appendToolCalls(session, "a1", ["c-lost"]); // node 1: no result anywhere
	const u2 = appendToolUser(session, "u2"); // node 2
	agentsById.set("surf-tpc", { session });
	const block = { id: "b-tpc", kind: "summary", tier: "model", refRange: { firstId: "a1", lastId: "u2" }, count: 2, approxTokens: 900, summary: "Lost result." };
	assert.equal(handle.surfacePass.captureFoldSeqs("surf-tpc", block), true, "capture stores the located span (closure is the sweep's job)");
	assert.deepEqual(block.surfaceSeqs, [a1.seq, u2.seq]);
	handle.store.ledgerOf("surf-tpc").blocks.push(block);
	const eventsBefore = session.rawEvents.length;

	assert.equal(await handle.surfacePass.sweep("surf-tpc", "test"), 0, "an unclosable range never ships");
	assert.equal(session.rawEvents.length, eventsBefore, "nothing appended");
	assert.equal(block.surfaceReplaced, undefined);
	assert.equal(block.surfaceSkip?.reason, "tool-pair-unclosed", "tombstone reason persisted");
	assert.match(decisionsOf(stateDir), /session=surf-tpc surface-replace skipped reason=tool-pair-unclosed .*block=b-tpc/u);
});

test("tool-pair closure: a leading result pulls its live call back into the span", async (t) => {
	const { ctx, agentsById } = mockCtx({ withAgents: true });
	ctx.get = () => null;
	const stateDir = mkdtempSync(join(tmpdir(), "trim-surface-tpd-"));
	t.after(() => rmSync(stateDir, { recursive: true, force: true }));
	const handle = applyContextTrim(ctx, { ...config, trimStateDir: stateDir });
	const session = mockSession("surf-tpd");
	const u1 = appendToolUser(session, "u1"); // node 0
	const a1 = appendToolCalls(session, "a1", ["c1"]); // node 1: live call
	const r1 = appendToolResult(session, "r1", "c1"); // node 2
	const u2 = appendToolUser(session, "u2"); // node 3
	agentsById.set("surf-tpd", { session });
	// The fold range starts at the RESULT of a step whose call node is still
	// live just before it. Shipping [r1..u2] as captured would leave the call
	// unclosed (orphan call on the wire); the sweep must move the start back
	// onto the owning assistant node. Pre-fix there is no closure at all, so
	// this assertion is what discriminates the backward pass.
	const block = { id: "b-tpd", kind: "summary", tier: "model", refRange: { firstId: "r1", lastId: "u2" }, count: 2, approxTokens: 900, summary: "Split backwards." };
	assert.equal(handle.surfacePass.captureFoldSeqs("surf-tpd", block), true, "capture resolves the located span");
	assert.deepEqual(block.surfaceSeqs, [r1.seq, u2.seq], "capture stores the located span, not a pre-closed one");
	handle.store.ledgerOf("surf-tpd").blocks.push(block);

	assert.equal(await handle.surfacePass.sweep("surf-tpd", "test"), 1, "the block ships after closing backwards");
	const prune = session.rawEvents.find((event) => event.type === "compaction/prune");
	assert.deepEqual(prune.data.shadowedRange, { start: a1.seq, end: u2.seq }, "shipped range starts on the owning assistant call");
	assert.deepEqual(prune.data.shadowedSeqs, [a1.seq, r1.seq, u2.seq], "the call node is pulled into the shadowed span");
	const replace = session.rawEvents.find((event) => event.surfaceOp?.op === "replace");
	assert.equal(replace.surfaceOp.startSeq, a1.seq, "surfaceOp.startSeq is the owning assistant call seq");
	assert.equal(block.surfaceSkip, undefined, "no tombstone for a closable range");
	assert.deepEqual(pairIntegrityOf(session), { orphanCalls: 0, orphanResults: 0 }, "the wire shape has no split pair");
});

test("tool-pair closure never expands a captured span across a session instruction", async (t) => {
	const { ctx, agentsById } = mockCtx({ withAgents: true });
	ctx.get = () => null;
	const stateDir = mkdtempSync(join(tmpdir(), "trim-surface-instruction-closure-"));
	t.after(() => rmSync(stateDir, { recursive: true, force: true }));
	const handle = applyContextTrim(ctx, { ...config, trimStateDir: stateDir });
	const session = mockSession("surf-instruction-closure");
	appendToolUser(session, "u1");
	appendToolCalls(session, "a1", ["c1"]);
	const instruction = { id: `${INSTRUCTION_MESSAGE_ID_PREFIX}closure`, role: "user", source: { kind: "user" }, content: [{ type: "text", text: "fixed instruction" }] };
	session.append("user/message", instruction, { surfaceOp: "append" });
	const result = appendToolResult(session, "r1", "c1");
	const task = appendToolUser(session, "u2");
	agentsById.set(session.id, { session });
	const block = { id: "b-instruction-closure", kind: "summary", tier: "model", refRange: { firstId: "r1", lastId: "u2" }, count: 2, approxTokens: 900, summary: "Captured span." };
	assert.equal(handle.surfacePass.captureFoldSeqs(session.id, block), true, "the original capture excludes the instruction");
	assert.deepEqual(block.surfaceSeqs, [result.seq, task.seq]);
	handle.store.ledgerOf(session.id).blocks.push(block);
	const priorEvents = session.rawEvents.length;
	assert.equal(await handle.surfacePass.sweep(session.id, "test"), 0, "closure across the instruction must not ship");
	assert.equal(session.rawEvents.length, priorEvents, "the protected span is not pruned or replaced");
	assert.equal(block.surfaceSkip?.reason, "session-instruction");
	assert.ok(session.deriveMessages().some((message) => message.id === instruction.id));
});

test("tool-pair closure stops before a session instruction between results", async (t) => {
	const { ctx, agentsById } = mockCtx({ withAgents: true });
	ctx.get = () => null;
	const stateDir = mkdtempSync(join(tmpdir(), "trim-surface-instruction-forward-"));
	t.after(() => rmSync(stateDir, { recursive: true, force: true }));
	const handle = applyContextTrim(ctx, { ...config, trimStateDir: stateDir });
	const session = mockSession("surf-instruction-forward");
	const task = appendToolUser(session, "u1");
	const calls = appendToolCalls(session, "a1", ["c1", "c2"]);
	const firstResult = appendToolResult(session, "r1", "c1");
	const instruction = { id: `${INSTRUCTION_MESSAGE_ID_PREFIX}forward`, role: "user", source: { kind: "user" }, content: [{ type: "text", text: "fixed instruction" }] };
	session.append("user/message", instruction, { surfaceOp: "append" });
	appendToolResult(session, "r2", "c2");
	appendToolUser(session, "u2");
	agentsById.set(session.id, { session });
	const block = { id: "b-instruction-forward", kind: "summary", tier: "model", refRange: { firstId: "u1", lastId: "r1" }, count: 3, approxTokens: 900, summary: "Captured span." };
	assert.equal(handle.surfacePass.captureFoldSeqs(session.id, block), true, "the original capture excludes the instruction");
	assert.deepEqual(block.surfaceSeqs, [task.seq, calls.seq, firstResult.seq]);
	handle.store.ledgerOf(session.id).blocks.push(block);
	const priorEvents = session.rawEvents.length;
	assert.equal(await handle.surfacePass.sweep(session.id, "test"), 0, "an intervening user message makes the pair unclosable");
	assert.equal(session.rawEvents.length, priorEvents, "the protected span is not pruned or replaced");
	assert.equal(block.surfaceSkip?.reason, "tool-pair-unclosed");
	assert.ok(session.deriveMessages().some((message) => message.id === instruction.id));
});

test("stale capture re-locating into an already-replaced range: tombstoned", async (t) => {
	const { ctx, agentsById } = mockCtx({ withAgents: true });
	ctx.get = () => null;
	const stateDir = mkdtempSync(join(tmpdir(), "trim-surface-ov-"));
	t.after(() => rmSync(stateDir, { recursive: true, force: true }));
	const handle = applyContextTrim(ctx, { ...config, trimStateDir: stateDir });
	const session = seededSession("surf-ov");
	agentsById.set("surf-ov", { session });
	// Another block already replaced a range that numerically covers the
	// re-located span. Legacy marker shape: surfaceReplaced only, no capture.
	const shippedMarker = { id: "b-shipped", kind: "summary", tier: "model", refRange: { firstId: "u3", lastId: "a3" }, count: 2, approxTokens: 500, summary: "Shipped.", surfaceReplaced: { startSeq: 1, endSeq: 3, atSeq: 9, contentGeneration: 0, at: Date.now() } };
	// Our block: refs u1..a2 (nodes 0..3), capture tampered so it fails the
	// dense check. Re-location WOULD resolve — but it collides with the
	// already-replaced range, so the safety rule keeps the hard skip.
	const block = { id: "b-overlap", kind: "summary", tier: "model", refRange: { firstId: "u1", lastId: "a2" }, count: 4, approxTokens: 800, summary: "Overlap.", surfaceSeqs: [0, 2, 3] };
	handle.store.ledgerOf("surf-ov").blocks.push(shippedMarker, block);
	const eventsBefore = session.rawEvents.length;

	await handle.surfacePass.sweep("surf-ov", "test");

	assert.equal(block.surfaceReplaced, undefined, "overlapping re-location never ships");
	assert.equal(block.surfaceSkip?.reason, "incomplete-seqs", "hard skip kept");
	assert.equal(session.rawEvents.length, eventsBefore, "nothing appended");
	assert.match(decisionsOf(stateDir), /session=surf-ov surface-replace skipped reason=incomplete-seqs .*block=b-overlap overlap/u);
});

test("stale-but-capable surface channel: recency never gates folding or lies in the banner", async (t) => {
	let listener = null;
	const fiber = { on: (event, fn) => { if (event === "llm/stream") listener = fn; }, off: () => {}, effect: () => {} };
	const { ctx, hooks, agentsById, contexts } = mockCtx({ llmFiber: fiber });
	const llm = { resolveModelInfo: async () => ({ context: { contextWindow: 100_000 } }), prepareCall: async () => ({ stream: async function* () { yield { type: "text-delta", text: "Stale channel summary." }; yield { type: "finish" }; } }) };
	ctx.get = () => llm;
	const stateDir = mkdtempSync(join(tmpdir(), "trim-surface-stale-"));
	t.after(() => rmSync(stateDir, { recursive: true, force: true }));
	const handle = applyContextTrim(ctx, { ...config, trimStateDir: stateDir });
	const session = seededSession("surf-stale");
	agentsById.set("surf-stale", { session });
	async function dispatch(frozen) {
		const options = frozen
			? Object.freeze({ sessionId: "surf-stale", messages: Object.freeze(session.deriveMessages()), provider: "p", model: "m" })
			: { sessionId: "surf-stale", messages: session.deriveMessages(), provider: "p", model: "m" };
		const stream = listener(options, async function* () { yield { type: "finish", usage: { input_tokens: 1 } }; });
		for await (const chunk of stream) void chunk;
	}

	// Fold 1 commits and ships.
	await dispatch(false);
	assert.equal(await poll(() => handle.store.ledgerOf("surf-stale").blocks.length >= 1), true);
	hooks["agent/turn-stopping"]({ agent: { session }, turn: 1, signal: undefined });
	assert.equal(await poll(() => handle.store.ledgerOf("surf-stale").blocks[0].surfaceReplaced !== undefined), true, "block 1 ships");
	const block = handle.store.ledgerOf("surf-stale").blocks[0];
	// Age the ship past the old 10-minute in-memory recency window: a proven
	// channel is still capable, the fold gate must not care HOW LONG ago it
	// shipped.
	block.surfaceReplaced.at = Date.now() - 11 * 60_000;

	// Grow the history so a fold cycle has something to evaluate.
	for (let i = 5; i <= 8; i++) {
		session.append("user/message", { id: `u${i}`, role: "user", source: { kind: "user" }, content: [{ type: "text", text: `u${i} ` + "F".repeat(4_000) }] }, { surfaceOp: "append" });
		session.append("assistant/message", { message: { id: `a${i}`, role: "assistant", source: { kind: "model" }, content: [{ type: "text", text: `a${i} ` + "F".repeat(4_000) }] } }, { surfaceOp: "append" });
	}
	// An unshipped block whose refs still locate in the raw re-send: this is
	// what makes the frozen dispatch resolve a view it cannot carry
	// (injected=none), exactly the resumed-session shape from the incident.
	const derived = session.deriveMessages();
	const firstU5 = derived.find((message) => message.id === "u5");
	const lastA6 = derived.find((message) => message.id === "a6");
	assert.notEqual(firstU5, undefined);
	assert.notEqual(lastA6, undefined);
	const pending = handle.store.commitFold("surf-stale", { refRange: { firstId: firstU5.id, lastId: lastA6.id }, count: 4, approxTokens: 9_000, summary: "Pending block.", kind: "summary", tier: "model" }, null);
	assert.equal(pending.ok, true, "unshipped block commits");
	// Frozen dispatch: inject=none, as on every resumed-session main wire.
	await dispatch(true);
	assert.equal(recentTrimInjectOf("surf-stale"), "none");
	assert.equal(handle.surfacePass.supported("surf-stale"), true, "the durable capability probe still says yes");

	// Idle fold cycle: the cycle must run its full evaluation — NOT the
	// injection-unavailable pause the recency gate used to force.
	hooks["agent/status"]({ status: "idle", agent: { session: { id: "surf-stale" } } });
	assert.equal(await poll(() => /session=surf-stale via=idle action=/.test(decisionsOf(stateDir))), true, "idle cycle ran");
	const log = decisionsOf(stateDir);
	assert.doesNotMatch(log, /session=surf-stale [^\n]*injection-unavailable/u, "a stale-but-capable channel never pauses folding");
	// The banner is gone from the model view (model-invisibility invariant):
	// the 11-minute-old ship stays irrelevant to the model — nothing numeric
	// is ever rendered — while the human's log carries the honest row.
	assert.equal(contexts.length, 0, "no model-visible trim context is registered");
	assert.match(decisionsOf(stateDir), /session=surf-stale view-applied [^\n]*injected=none/u, "the frozen dispatch is visible to the human in the log");
});

test("wire truth: view-applied logs the tally; pressure tiers use max(view, wire)", async (t) => {
	let listener = null;
	const fiber = { on: (event, fn) => { if (event === "llm/stream") listener = fn; }, off: () => {}, effect: () => {} };
	const { ctx } = mockCtx({ llmFiber: fiber });
	const llm = { resolveModelInfo: async () => ({ context: { contextWindow: 100_000 } }), prepareCall: async () => ({ stream: async function* () { yield { type: "text-delta", text: "Wire truth summary." }; yield { type: "finish" }; } }) };
	ctx.get = () => llm;
	const stateDir = mkdtempSync(join(tmpdir(), "trim-surface-wire-"));
	t.after(() => rmSync(stateDir, { recursive: true, force: true }));
	const handle = applyContextTrim(ctx, { ...config, trimStateDir: stateDir, trimGrowthTokens: 1_000_000_000, trimPressurePercent: 40, trimEmergencyPercent: 101, trimProtectedTail: 2 });
	const store = [];
	for (let i = 1; i <= 7; i++) {
		store.push({ role: "user", content: [{ type: "text", text: `u${i} ` + "F".repeat(300) }] });
		store.push({ role: "assistant", content: [{ type: "text", text: `a${i} ` + "F".repeat(300) }] });
	}
	async function send(usage = null) {
		const stream = listener({ sessionId: "wire-2", messages: store.slice(), provider: "p", model: "m" }, async function* () {
			if (usage !== null) yield { type: "usage", usage };
			yield { type: "finish" };
		});
		for await (const chunk of stream) void chunk;
	}

	// First dispatch: no tally known yet, so the row carries no wire= field
	// (fail-open: unknown must behave exactly like before).
	await send();
	assert.equal(handle.captures.has("wire-2"), true);
	assert.equal(handle.metrics.of("wire-2").lastInputTokens, null, "tally unknown until a usage sample");
	assert.doesNotMatch(decisionsOf(stateDir), /session=wire-2 view-applied [^\n]*wire=/u);

	// The provider reports a heavily cached 61.4k prompt as a HOST-shaped
	// TokenUsage chunk: inputTokens covers UNCACHED prompt tokens only, the
	// rest rides the cache buckets. Reading inputTokens alone would log
	// wire=900 and keep max(view, wire) silent — the incident's 130k-of-136k
	// cached shape. The sampler must fold all three buckets into the total.
	await send({ inputTokens: 900, cacheReadTokens: 60_000, cacheWriteTokens: 500, outputTokens: 100 });
	assert.equal(handle.metrics.of("wire-2").lastInputTokens, 900, "inputTokens stays the uncached bucket");
	assert.equal(handle.metrics.of("wire-2").cachedTokens, 60_000, "camelCase cacheReadTokens is mapped");
	assert.equal(handle.metrics.of("wire-2").cacheWriteTokens, 500, "camelCase cacheWriteTokens is mapped");
	await send();
	assert.match(decisionsOf(stateDir), /session=wire-2 view-applied [^\n]* wire=61400/u, "the row carries the FULL prompt size");
	assert.equal(handle.store.ledgerOf("wire-2").blocks.length, 0, "no fold before the tally-driven cycle");

	await handle.maybeFold("wire-2", "test");
	const log = decisionsOf(stateDir);
	assert.match(log, /session=wire-2 via=test action=fold tier=pressure/u, "pressure fires on max(view, wire)");
	assert.match(log, /session=wire-2 via=test [^\n]* view=\d+ wire=61400 window=100000/u, "the decision row shows both meters");
	assert.equal(handle.store.ledgerOf("wire-2").blocks.length, 1, "pressure tier committed a fold");
});

test("stale capture with a fully-shadowed range: terminal supersede, no guessed range", async (t) => {
	const { ctx, agentsById } = mockCtx({ withAgents: true });
	ctx.get = () => null;
	const stateDir = mkdtempSync(join(tmpdir(), "trim-surface-gone-"));
	t.after(() => rmSync(stateDir, { recursive: true, force: true }));
	const handle = applyContextTrim(ctx, { ...config, trimStateDir: stateDir });
	const session = seededSession("surf-gone");
	agentsById.set("surf-gone", { session });
	// Authoritative capture from commit time (refs u1..a2 → nodes 0..3).
	const commit = handle.store.commitFold("surf-gone", { refRange: { firstId: "u1", lastId: "a2" }, count: 4, approxTokens: 9_000, summary: "Vanished block.", kind: "summary", tier: "model" }, null);
	assert.equal(commit.ok, true);
	const block = commit.block;
	assert.equal(handle.surfacePass.captureFoldSeqs("surf-gone", block), true);
	assert.deepEqual(block.surfaceSeqs, [0, 1, 2, 3]);
	// Another fold already shadowed that EXACT range: the capture endpoints
	// left the surface AND the refs no longer resolve. Neither resolution path
	// can produce an honest range, and the material is already off the wire —
	// the block must terminate as superseded instead of guessing or living
	// forever in the generation-keyed incomplete-seqs retry loop.
	shipReplace(session, 0, 3, "other");
	const eventsBefore = session.rawEvents.length;
	await handle.surfacePass.sweep("surf-gone", "test");
	assert.equal(block.surfaceReplaced, undefined, "never shipped");
	assert.equal(block.surfaceSuperseded?.reason, "shadowed", "terminal supersede");
	assert.equal(block.surfaceSkip, undefined, "no generation-keyed tombstone remains");
	assert.equal(session.rawEvents.length, eventsBefore, "nothing appended");
	// The supersede is terminal: later sweeps stay silent with no
	// generation bump and no retry rows.
	await handle.surfacePass.sweep("surf-gone", "test");
	const rows = decisionsOf(stateDir).split("\n").filter((line) => line.includes("session=surf-gone") && line.includes("reason=superseded-shadowed"));
	assert.equal(rows.length, 1, "the superseded block logs exactly once");
	assert.match(rows[0], /block=.*/u);
	// A ladder consuming the superseded block terminates with it: the
	// consumed replacement node can never materialize, and no
	// generation-keyed retry can revive either block.
	const ladder = handle.store.commitFold("surf-gone", { consumes: [block.id], summary: "Doomed distill.", kind: "summary", tier: 2, approxTokens: 500 }, null);
	assert.equal(ladder.ok, true);
	await handle.surfacePass.sweep("surf-gone", "test");
	assert.equal(ladder.block.surfaceReplaced, undefined, "ladder never ships");
	assert.equal(ladder.block.surfaceSuperseded?.reason, "ladder-consumed-superseded", "ladder terminates with its consumed block");
	assert.equal(ladder.block.surfaceSkip, undefined, "no generation-keyed tombstone on the ladder");
	assert.equal(session.rawEvents.length, eventsBefore, "nothing appended across all sweeps");
});

test("stale capture whose refs locate an earlier look-alike span: superseded, never re-targeted", async (t) => {
	const { ctx, agentsById } = mockCtx({ withAgents: true });
	ctx.get = () => null;
	const stateDir = mkdtempSync(join(tmpdir(), "trim-surface-look-"));
	t.after(() => rmSync(stateDir, { recursive: true, force: true }));
	const handle = applyContextTrim(ctx, { ...config, trimStateDir: stateDir });
	const session = mockSession("surf-look");
	const text = (who) => [{ type: "text", text: `${who} ` + "L".repeat(500) }];
	// Two IDENTICAL id-less pairs: refOf is content-addressed, so the pair
	// repeats one ref twice — a count-anchored locate takes the FIRST match.
	const dupP = () => ({ role: "user", source: { kind: "user" }, content: text("dup-p") });
	const dupQ = () => ({ role: "assistant", source: { kind: "model" }, content: text("dup-q") });
	session.append("user/message", { id: "u1", role: "user", source: { kind: "user" }, content: text("u1") }, { surfaceOp: "append" });
	session.append("assistant/message", { message: { id: "a1", role: "assistant", source: { kind: "model" }, content: text("a1") } }, { surfaceOp: "append" });
	session.append("user/message", dupP(), { surfaceOp: "append" });
	session.append("assistant/message", { message: dupQ() }, { surfaceOp: "append" });
	session.append("user/message", { id: "u2", role: "user", source: { kind: "user" }, content: text("u2") }, { surfaceOp: "append" });
	session.append("assistant/message", { message: { id: "a2", role: "assistant", source: { kind: "model" }, content: text("a2") } }, { surfaceOp: "append" });
	session.append("user/message", dupP(), { surfaceOp: "append" });
	session.append("assistant/message", { message: dupQ() }, { surfaceOp: "append" });
	agentsById.set("surf-look", { session });
	assert.deepEqual(session.surface.nodes, [0, 1, 2, 3, 4, 5, 6, 7]);
	// The block's authoritative capture is the LATER pair (nodes 6,7).
	const block = { id: "b-look", kind: "summary", tier: "model", refRange: { firstId: refOf(dupP(), 0), lastId: refOf(dupQ(), 0) }, count: 2, approxTokens: 500, summary: "Look-alike block.", surfaceSeqs: [6, 7] };
	handle.store.ledgerOf("surf-look").blocks.push(block);
	// Another fold shadowed the block's TRUE span, so its refs now resolve to
	// the earlier look-alike pair (nodes 2,3). The stored endpoints prove the
	// located span is a DIFFERENT range: re-targeting it would shadow messages
	// the fold never covered.
	shipReplace(session, 6, 7, "other");
	const nodesBefore = session.surface.nodes.slice();
	await handle.surfacePass.sweep("surf-look", "test");
	assert.equal(block.surfaceReplaced, undefined, "never re-targets the earlier look-alike span");
	assert.equal(block.surfaceSuperseded?.reason, "shadowed", "the fully-shadowed capture terminates");
	assert.equal(block.surfaceSkip, undefined, "no generation-keyed tombstone remains");
	assert.deepEqual(session.surface.nodes, nodesBefore, "surface untouched — no look-alike range shadowed");
	assert.match(decisionsOf(stateDir), /session=surf-look surface-replace skipped reason=superseded-shadowed .*block=b-look relocated-range/u);
});

test("partial shadow: some capture seqs still live keeps the incomplete-seqs hard skip", async (t) => {
	const { ctx, agentsById } = mockCtx({ withAgents: true });
	ctx.get = () => null;
	const stateDir = mkdtempSync(join(tmpdir(), "trim-surface-psh-"));
	t.after(() => rmSync(stateDir, { recursive: true, force: true }));
	const handle = applyContextTrim(ctx, { ...config, trimStateDir: stateDir });
	const session = mockSession("surf-psh");
	const text = (who) => [{ type: "text", text: `${who} ` + "P".repeat(500) }];
	const dupP = () => ({ role: "user", source: { kind: "user" }, content: text("dup-p") });
	const dupQ = () => ({ role: "assistant", source: { kind: "model" }, content: text("dup-q") });
	session.append("user/message", { id: "u1", role: "user", source: { kind: "user" }, content: text("u1") }, { surfaceOp: "append" });
	session.append("assistant/message", { message: { id: "a1", role: "assistant", source: { kind: "model" }, content: text("a1") } }, { surfaceOp: "append" });
	session.append("user/message", dupP(), { surfaceOp: "append" });
	session.append("assistant/message", { message: dupQ() }, { surfaceOp: "append" });
	session.append("user/message", { id: "u2", role: "user", source: { kind: "user" }, content: text("u2") }, { surfaceOp: "append" });
	session.append("assistant/message", { message: { id: "a2", role: "assistant", source: { kind: "model" }, content: text("a2") } }, { surfaceOp: "append" });
	session.append("user/message", dupP(), { surfaceOp: "append" });
	session.append("assistant/message", { message: dupQ() }, { surfaceOp: "append" });
	agentsById.set("surf-psh", { session });
	// Capture [6,7]; a partial host shadow kills only seq 6 — seq 7 stays
	// live, so the material is PARTIALLY on the wire. Supersede must NOT
	// fire (all-gone is false): the block keeps the generation-keyed
	// incomplete-seqs hard skip and never re-targets.
	const block = { id: "b-psh", kind: "summary", tier: "model", refRange: { firstId: refOf(dupP(), 0), lastId: refOf(dupQ(), 0) }, count: 2, approxTokens: 500, summary: "Partial shadow block.", surfaceSeqs: [6, 7] };
	handle.store.ledgerOf("surf-psh").blocks.push(block);
	shipReplace(session, 6, 6, "other");
	const eventsBefore = session.rawEvents.length;
	const nodesBefore = session.surface.nodes.slice();
	await handle.surfacePass.sweep("surf-psh", "test");
	assert.equal(block.surfaceReplaced, undefined, "never ships");
	assert.equal(block.surfaceSuperseded, undefined, "a live seq keeps the block retryable — no terminal supersede");
	assert.equal(block.surfaceSkip?.reason, "incomplete-seqs", "hard skip kept for the partial shadow");
	assert.equal(session.rawEvents.length, eventsBefore, "nothing appended by the sweep");
	assert.deepEqual(session.surface.nodes, nodesBefore, "surface untouched — no re-target");
	assert.match(decisionsOf(stateDir), /session=surf-psh surface-replace skipped reason=incomplete-seqs .*block=b-psh relocated-range/u);
});

test("open compaction lock: supported() false and maybeFold burns no summary call", async (t) => {
	let listener = null;
	const fiber = { on: (event, fn) => { if (event === "llm/stream") listener = fn; }, off: () => {}, effect: () => {} };
	const { ctx, agentsById } = mockCtx({ llmFiber: fiber });
	let prepareCalls = 0;
	const llm = {
		resolveModelInfo: async () => ({ context: { contextWindow: 100_000 } }),
		prepareCall: async () => {
			prepareCalls += 1;
			return { stream: async function* () { yield { type: "text-delta", text: "Locked summary." }; yield { type: "finish" }; } };
		},
	};
	ctx.get = () => llm;
	const stateDir = mkdtempSync(join(tmpdir(), "trim-surface-lk-"));
	t.after(() => rmSync(stateDir, { recursive: true, force: true }));
	const handle = applyContextTrim(ctx, { ...config, trimStateDir: stateDir });
	const session = seededSession("surf-lk");
	agentsById.set("surf-lk", { session });
	async function dispatch(frozen) {
		const options = frozen
			? Object.freeze({ sessionId: "surf-lk", messages: Object.freeze(session.deriveMessages()), provider: "p", model: "m" })
			: { sessionId: "surf-lk", messages: session.deriveMessages(), provider: "p", model: "m" };
		const stream = listener(options, async function* () { yield { type: "finish", usage: { input_tokens: 1 } }; });
		for await (const chunk of stream) void chunk;
	}
	// Open the compaction lock BEFORE the first dispatch: the stream-path sweep
	// must defer like any other trigger, so fold 1 stays unshipped and the
	// frozen shape keeps its wire-raw fold pause semantics below.
	session.append("compaction/start", { compactionId: "c-open", turn: null });
	await dispatch(false);
	assert.equal(await poll(() => handle.store.ledgerOf("surf-lk").blocks.length >= 1), true, "fold 1 committed");
	await dispatch(true);
	assert.equal(recentTrimInjectOf("surf-lk"), "none");
	const blocksAfterFold = handle.store.ledgerOf("surf-lk").blocks.length;
	const callsAfterFold = prepareCalls;

	// Open (orphaned) compaction lock: sweep defers, so the fold gate must say
	// "not capable" instead of letting maybeFold burn summary calls for folds
	// that can never reach the wire (≤6/hour with zero relief).
	assert.equal(handle.surfacePass.supported("surf-lk"), false, "an open lock makes the channel incapable");
	await handle.maybeFold("surf-lk", "locktest");
	assert.equal(prepareCalls, callsAfterFold, "no summary-model call under the lock");
	assert.equal(handle.store.ledgerOf("surf-lk").blocks.length, blocksAfterFold, "no fold committed under the lock");
	const lockedLog = decisionsOf(stateDir);
	assert.match(lockedLog, /session=surf-lk via=locktest action=none reason=injection-unavailable/u, "the fold cycle is gated before evaluation");
	assert.doesNotMatch(lockedLog, /session=surf-lk via=locktest action=fold/u);

	// Lock released: the cached probe invalidates on the new session seq and
	// the decision cycle runs again (cadence-gated, but evaluated).
	session.append("compaction/end", { compactionId: "c-open", turn: null });
	assert.equal(handle.surfacePass.supported("surf-lk"), true, "lock released → capable again");
	await handle.maybeFold("surf-lk", "unlocked");
	const log = decisionsOf(stateDir);
	assert.match(log, /session=surf-lk via=unlocked action=/u, "the cycle evaluates after the lock clears");
	assert.doesNotMatch(log, /session=surf-lk via=unlocked [^\n]*injection-unavailable/u);
});

test("model visibility: no capture/ship state reaches the model; the log carries the wire truth", async (t) => {
	let listener = null;
	const fiber = { on: (event, fn) => { if (event === "llm/stream") listener = fn; }, off: () => {}, effect: () => {} };
	const { ctx, contexts } = mockCtx({ llmFiber: fiber, withAgents: false });
	ctx.get = () => null;
	const stateDir = mkdtempSync(join(tmpdir(), "trim-surface-cap-"));
	t.after(() => rmSync(stateDir, { recursive: true, force: true }));
	const handle = applyContextTrim(ctx, { ...config, trimStateDir: stateDir });
	// Persisted capture from an earlier process, no live registry (so the
	// capability probe says no) and no ship: the OLD banner would have shown
	// wire=raw to the model — the new contract keeps the model completely
	// blind and the log honest instead.
	const messages = [];
	for (let i = 1; i <= 3; i++) {
		messages.push({ id: `u${i}`, role: "user", content: [{ type: "text", text: `u${i} ` + "C".repeat(400) }] });
		messages.push({ id: `a${i}`, role: "assistant", content: [{ type: "text", text: `a${i} ` + "C".repeat(400) }] });
	}
	const block = { id: "b-cap", kind: "summary", tier: 1, refRange: { firstId: "u1", lastId: "a1" }, count: 2, approxTokens: 500, summary: "Capture only.", active: true, consumes: [], surfaceSeqs: [1, 2] };
	handle.store.ledgerOf("surf-cap").blocks.push(block);
	const stream = listener(Object.freeze({ sessionId: "surf-cap", messages: Object.freeze(messages), provider: "p", model: "m" }), async function* () { yield { type: "finish" }; });
	for await (const chunk of stream) void chunk;
	assert.equal(recentTrimInjectOf("surf-cap"), "none");
	// The model sees NO trim context (no wire=raw marker, no numbers — the
	// registration itself is gone).
	assert.equal(contexts.length, 0, "no model-visible trim context is registered");
	// The human's diagnostics carry the injected=none row (wire truth).
	assert.match(decisionsOf(stateDir), /session=surf-cap view-applied [^\n]*injected=none/u, "the log keeps the honest wire-truth row");
});

// ---- ladder ship (docs/ladder-fold.md) ------------------------------------------

test("ladder ship never shadows an instruction between or instead of consumed summaries", async (t) => {
	const { ctx, agentsById } = mockCtx({ withAgents: true });
	ctx.get = () => null;
	const stateDir = mkdtempSync(join(tmpdir(), "trim-ladder-instruction-"));
	t.after(() => rmSync(stateDir, { recursive: true, force: true }));
	const handle = applyContextTrim(ctx, { ...config, trimStateDir: stateDir });
	for (const tier of [2, 3]) {
		for (const markerTargetsInstruction of [false, true]) {
			const id = `ladder-instruction-${tier}-${markerTargetsInstruction}`;
			const session = mockSession(id);
			const first = session.append("user/message", { id: "acp_summary_first", role: "user", source: { kind: "user" }, content: [{ type: "text", text: "first summary" }] }, { surfaceOp: "append" });
			const instruction = { id: `${INSTRUCTION_MESSAGE_ID_PREFIX}${id}`, role: "user", source: { kind: "user" }, content: [{ type: "text", text: "fixed instruction" }] };
			const protectedEvent = session.append("user/message", instruction, { surfaceOp: "append" });
			const second = session.append("user/message", { id: "acp_summary_second", role: "user", source: { kind: "user" }, content: [{ type: "text", text: "second summary" }] }, { surfaceOp: "append" });
			agentsById.set(id, { session });
			const marker = (seq) => ({ atSeq: seq, startSeq: seq, endSeq: seq, seqs: [seq] });
			const firstBlock = { id: "first", surfaceReplaced: marker(first.seq) };
			const secondBlock = { id: "second", surfaceReplaced: marker(markerTargetsInstruction ? protectedEvent.seq : second.seq) };
			const ladder = { id: "ladder", kind: "summary", tier, consumes: [firstBlock.id, secondBlock.id], summary: "distilled", approxTokens: 10 };
			handle.store.ledgerOf(id).blocks.push(firstBlock, secondBlock, ladder);
			const eventsBefore = session.rawEvents.length;
			assert.equal(await handle.surfacePass.sweep(id, "test"), 0, "the unsafe ladder span must not ship");
			assert.equal(ladder.surfaceSkip?.reason, "ladder-span-mismatch", "the exact-summary check must reject the unsafe span");
			assert.equal(session.rawEvents.length, eventsBefore, "the pass must not append a prune or replacement");
			assert.ok(session.deriveMessages().some((message) => message.id === instruction.id), "the instruction must remain visible");
		}
	}
});

test("ladder ship: a T2 distillation replaces exactly its consumed T1 replacement nodes", async (t) => {
	let listener = null;
	const fiber = { on: (event, fn) => { if (event === "llm/stream") listener = fn; }, off: () => {}, effect: () => {} };
	const { ctx, hooks, agentsById } = mockCtx({ llmFiber: fiber });
	const llm = { resolveModelInfo: async () => ({ context: { contextWindow: 100_000 } }), prepareCall: async () => ({ stream: async function* () { yield { type: "text-delta", text: "Distilled surface summary." }; yield { type: "finish" }; } }) };
	ctx.get = () => llm;
	const stateDir = mkdtempSync(join(tmpdir(), "trim-ladder-ship-"));
	t.after(() => rmSync(stateDir, { recursive: true, force: true }));
	const handle = applyContextTrim(ctx, { ...config, trimStateDir: stateDir });
	const session = seededSession("surf-ld");
	agentsById.set("surf-ld", { session });
	async function dispatch(frozen = false) {
		const options = frozen
			? Object.freeze({ sessionId: "surf-ld", messages: Object.freeze(session.deriveMessages()), provider: "p", model: "m" })
			: { sessionId: "surf-ld", messages: session.deriveMessages(), provider: "p", model: "m" };
		const stream = listener(options, async function* () { yield { type: "finish", usage: { input_tokens: 1 } }; });
		for await (const chunk of stream) void chunk;
	}

	// Fold 1 commits on a mutable dispatch and ships (marker carries atSeq).
	await dispatch(false);
	assert.equal(await poll(() => handle.store.ledgerOf("surf-ld").blocks.length >= 1), true, "fold 1 commits");
	hooks["agent/turn-stopping"]({ agent: { session }, turn: 1, signal: undefined });
	assert.equal(await poll(() => handle.store.ledgerOf("surf-ld").blocks[0].surfaceReplaced !== undefined), true, "fold 1 ships");
	const b1 = handle.store.ledgerOf("surf-ld").blocks[0];
	assert.ok(Number.isFinite(b1.surfaceReplaced.atSeq), "the ship marker carries the replacement node seq");

	// Grow, fold 2 commits (directly — the 60s side-model interval would
	// gate an immediate auto fold) + ships: its replacement node lands
	// ADJACENT to fold 1's (engine folds are frontier-ordered — the ladder's
	// tiling).
	for (let i = 5; i <= 6; i++) {
		session.append("user/message", { id: `u${i}`, role: "user", source: { kind: "user" }, content: [{ type: "text", text: `u${i} ` + "F".repeat(4_000) }] }, { surfaceOp: "append" });
		session.append("assistant/message", { message: { id: `a${i}`, role: "assistant", source: { kind: "model" }, content: [{ type: "text", text: `a${i} ` + "F".repeat(4_000) }] } }, { surfaceOp: "append" });
	}
	const derived2 = session.deriveMessages();
	const fold2 = handle.store.commitFold("surf-ld", { refRange: { firstId: "u4", lastId: "a5" }, count: 4, approxTokens: 9_000, summary: "Second shipped fold.", kind: "summary", tier: 1 }, refPositions(derived2));
	assert.equal(fold2.ok, true, JSON.stringify(fold2));
	hooks["agent/turn-stopping"]({ agent: { session }, turn: 2, signal: undefined });
	assert.equal(await poll(() => fold2.block.surfaceReplaced !== undefined), true, "fold 2 ships");
	const b2 = fold2.block;
	const nodesNow = session.surface.nodes;
	const idx1 = nodesNow.indexOf(b1.surfaceReplaced.atSeq);
	const idx2 = nodesNow.indexOf(b2.surfaceReplaced.atSeq);
	assert.ok(idx1 !== -1 && idx2 !== -1, "both replacement nodes are live");
	assert.equal(idx2, idx1 + 1, "the consumed replacement nodes are adjacent on the surface");

	// Ladder commit (ledger-only validation: no posMap), then sweep.
	const ladder = handle.store.commitFold("surf-ld", { consumes: [b1.id, b2.id], summary: "T2 over two shipped folds.", kind: "summary", tier: 2, approxTokens: b1.approxTokens + b2.approxTokens }, null);
	assert.equal(ladder.ok, true, JSON.stringify(ladder));
	hooks["agent/turn-stopping"]({ agent: { session }, turn: 3, signal: undefined });
	assert.equal(await poll(() => ladder.block.surfaceReplaced !== undefined), true, "the ladder block ships");
	const events = session.rawEvents;
	const metering = events[events.length - 2];
	const replacement = events[events.length - 1];
	assert.equal(metering.type, "compaction/prune");
	assert.equal(replacement.type, "user/message");
	assert.deepEqual(metering.data.shadowedSeqs, [b1.surfaceReplaced.atSeq, b2.surfaceReplaced.atSeq], "the span is exactly the consumed replacement nodes");
	assert.deepEqual(replacement.sourceEventSeqs, [b1.surfaceReplaced.atSeq, b2.surfaceReplaced.atSeq]);
	assert.match(replacement.data.content[0].text, /\[SWITCHMAN:TRIM\] T2 over two shipped folds\./u);
	// The derived view now shows: protected u1, ONE T2 summary, the raw tail.
	const derived = session.deriveMessages();
	const summaryCount = derived.filter((message) => typeof message.id === "string" && message.id.startsWith("acp_summary_")).length;
	assert.equal(summaryCount, 1, "exactly one synthetic message survives the distillation");
	assert.match(derived[1].content[0].text, /T2 over two shipped folds\./u);
	assert.match(decisionsOf(stateDir), /session=surf-ld surface-replace [^\n]*ladder=2/u, "the ship row names the ladder tier");
});

test("ladder ship: waits for consumed blocks to ship, then tombstones on a non-summary span", async (t) => {
	let listener = null;
	const fiber = { on: (event, fn) => { if (event === "llm/stream") listener = fn; }, off: () => {}, effect: () => {} };
	const { ctx, hooks, agentsById } = mockCtx({ llmFiber: fiber });
	const llm = { resolveModelInfo: async () => ({ context: { contextWindow: 100_000 } }), prepareCall: async () => ({ stream: async function* () { yield { type: "text-delta", text: "Waiting distill." }; yield { type: "finish" }; } }) };
	ctx.get = () => llm;
	const stateDir = mkdtempSync(join(tmpdir(), "trim-ladder-wait-"));
	t.after(() => rmSync(stateDir, { recursive: true, force: true }));
	const handle = applyContextTrim(ctx, { ...config, trimStateDir: stateDir });
	const session = seededSession("surf-lw");
	agentsById.set("surf-lw", { session });
	async function dispatch(frozen = false) {
		const options = frozen
			? Object.freeze({ sessionId: "surf-lw", messages: Object.freeze(session.deriveMessages()), provider: "p", model: "m" })
			: { sessionId: "surf-lw", messages: session.deriveMessages(), provider: "p", model: "m" };
		const stream = listener(options, async function* () { yield { type: "finish", usage: { input_tokens: 1 } }; });
		for await (const chunk of stream) void chunk;
	}

	await dispatch(false);
	assert.equal(await poll(() => handle.store.ledgerOf("surf-lw").blocks.length >= 1), true);
	const b1 = handle.store.ledgerOf("surf-lw").blocks[0];
	// Ladder committed while b1 is UNSHIPPED: one sweep ships b1 FIRST (the
	// pending loop walks the ledger in order) and the ladder rides the SAME
	// sweep — by the time it is reached, its material is on the surface.
	const ladder = handle.store.commitFold("surf-lw", { consumes: [b1.id], summary: "Wait for me.", kind: "summary", tier: 2, approxTokens: b1.approxTokens }, null);
	assert.equal(ladder.ok, true);
	hooks["agent/turn-stopping"]({ agent: { session }, turn: 1, signal: undefined });
	assert.equal(await poll(() => ladder.block.surfaceReplaced !== undefined), true, "consumed ship + ladder ship land on one sweep");
	assert.notEqual(b1.surfaceReplaced, undefined, "the consumed block shipped first");

	// Mismatch (ledger is [b1, ladder] right now): a consumed marker whose
	// node is NOT a summary tombstones the ladder instead of shadowing raw
	// history. The forged block sits right after the ladder, so the run is
	// ledger-consecutive and passes structural checks.
	const forged = { id: "b-forged", kind: "summary", tier: 2, refRange: null, count: 1, approxTokens: 500, summary: "Forged block.", active: true, consumes: ["x-forged"], surfaceReplaced: { startSeq: 0, endSeq: 0, seqs: [0], contentGeneration: 0, atSeq: 0, via: "test", at: Date.now() } };
	handle.store.ledgerOf("surf-lw").blocks.push(forged);
	const bad = handle.store.commitFold("surf-lw", { consumes: [ladder.block.id, "b-forged"], summary: "Bad run.", kind: "summary", tier: 3, approxTokens: 999 }, null);
	assert.equal(bad.ok, true, "structural checks pass (ledger-consecutive, tiers line up)");
	hooks["agent/turn-stopping"]({ agent: { session }, turn: 2, signal: undefined });
	assert.equal(await poll(() => bad.block.surfaceSkip !== undefined), true, "the non-summary span tombstones");
	assert.match(bad.block.surfaceSkip.reason, /ladder-span-mismatch/u);
	assert.match(decisionsOf(stateDir), /session=surf-lw surface-replace skipped reason=ladder-span-mismatch/u);

	// Consumed-skipped: a block whose refs never locate tombstones as
	// incomplete-seqs on the sweep; a ladder consuming it must tombstone
	// too — its surface material can never fully materialize.
	const stale = handle.store.commitFold("surf-lw", { refRange: { firstId: "ghost-a", lastId: "ghost-b" }, count: 2, approxTokens: 500, summary: "Never locates.", kind: "summary", tier: 1 }, null);
	assert.equal(stale.ok, true, "the stale block commits (no posMap)");
	hooks["agent/turn-stopping"]({ agent: { session }, turn: 3, signal: undefined });
	assert.equal(await poll(() => stale.block.surfaceSkip !== undefined), true, "the stale block hard-skips");
	const staleLadder = handle.store.commitFold("surf-lw", { consumes: [stale.block.id], summary: "Doomed distill.", kind: "summary", tier: 2, approxTokens: 500 }, null);
	assert.equal(staleLadder.ok, true);
	hooks["agent/turn-stopping"]({ agent: { session }, turn: 4, signal: undefined });
	assert.equal(await poll(() => staleLadder.block.surfaceSkip !== undefined), true, "the ladder tombstones with its consumed block");
	assert.equal(staleLadder.block.surfaceSkip.reason, "ladder-consumed-skipped");
});

test("stream path chains the surface sweep: an unshipped fold ships mid-run with no idle and no turn boundary", async (t) => {
	let listener = null;
	const fiber = { on: (event, fn) => { if (event === "llm/stream") listener = fn; }, off: () => {}, effect: () => {} };
	const { ctx, agentsById } = mockCtx({ llmFiber: fiber });
	const llm = {
		resolveModelInfo: async () => ({ context: { contextWindow: 100_000 } }),
		prepareCall: async () => ({ stream: async function* () { yield { type: "text-delta", text: "Stream sweep summary." }; yield { type: "finish" }; } }),
	};
	ctx.get = () => llm;
	const stateDir = mkdtempSync(join(tmpdir(), "trim-surface-ss-"));
	t.after(() => rmSync(stateDir, { recursive: true, force: true }));
	const handle = applyContextTrim(ctx, { ...config, trimStateDir: stateDir });
	const session = seededSession("surf-ss");
	agentsById.set("surf-ss", { session });

	// Child-shaped topology: agent/status idle and agent/turn-stopping never
	// fire in this test — the throttled stream fallback is the ONLY trigger.
	// Fold commits already happen mid-run; commit an unshipped block directly.
	const derived = session.deriveMessages();
	const first = derived.find((message) => message.id === "u1");
	const last = derived.find((message) => message.id === "a2");
	const commit = handle.store.commitFold("surf-ss", { refRange: { firstId: first.id, lastId: last.id }, count: 4, approxTokens: 9_000, summary: "Unshipped until the stream sweep ships it.", kind: "summary", tier: "model" }, null);
	assert.equal(commit.ok, true, "unshipped block commits");

	// Frozen dispatch through the stream path: inject stays "none", and the
	// chained sweep (via=stream) must ship the block before the chain settles.
	const frozenStream = listener(Object.freeze({ sessionId: "surf-ss", messages: Object.freeze(session.deriveMessages()), provider: "p", model: "m" }), async function* () { yield { type: "finish", usage: { input_tokens: 1 } }; });
	for await (const chunk of frozenStream) void chunk;
	assert.equal(recentTrimInjectOf("surf-ss"), "none", "frozen dispatch injects nothing");
	const block = handle.store.ledgerOf("surf-ss").blocks[0];
	if (!(await poll(() => block.surfaceReplaced !== undefined))) {
		console.log("DEBUG surf-ss decisions:\n" + decisionsOf(stateDir));
		console.log("DEBUG surf-ss block:", JSON.stringify(block));
	}
	assert.equal(await poll(() => block.surfaceReplaced !== undefined), true, "the stream sweep ships the unshipped block mid-run");
	assert.match(decisionsOf(stateDir), /via=stream/u, "the sweep ran on the stream path");
});

test("a frozen in-flight request's late usage reads view-only once the surface ship lands", async (t) => {
	let listener = null;
	const fiber = { on: (event, fn) => { if (event === "llm/stream") listener = fn; }, off: () => {}, effect: () => {} };
	const { ctx, agentsById } = mockCtx({ llmFiber: fiber });
	const llm = { resolveModelInfo: async () => ({ context: { contextWindow: 100_000 } }) };
	ctx.get = () => llm;
	const stateDir = mkdtempSync(join(tmpdir(), "trim-surface-void-"));
	t.after(() => rmSync(stateDir, { recursive: true, force: true }));
	// Only the emergency tier is live: a stale sample that reads as live
	// pressure (99% of the window) folds on its own.
	const handle = applyContextTrim(ctx, { ...config, trimPressurePercent: 101, trimEmergencyPercent: 95, trimGrowthTokens: 1_000_000_000, trimIncrementTokens: 1_000_000_000, trimStateDir: stateDir });
	const sid = "surf-late";
	const session = mockSession(sid);
	for (let i = 0; i < 36; i++) {
		const message = { id: `m${i}`, role: i % 2 ? "assistant" : "user", source: { kind: i % 2 ? "model" : "user" }, content: [{ type: "text", text: `${i} ` + "Q".repeat(10_000) }] };
		session.append(i % 2 ? "assistant/message" : "user/message", i % 2 ? { message } : message, { surfaceOp: "append" });
	}
	agentsById.set(sid, { session });
	const raw = session.deriveMessages();
	const request = (messages) => ({ sessionId: sid, messages, provider: "p", model: "m" });
	// A mutable dispatch primes the capture; the fold is committed by hand.
	handle.applyViewToOptions(request(raw.slice()));
	const fold = handle.store.commitFold(sid, { refRange: { firstId: refOf(raw[0]), lastId: refOf(raw[17]) }, count: 18, approxTokens: 55_000, summary: "Folded history.", kind: "summary", tier: 1 }, refPositions(raw));
	assert.equal(fold.ok, true, "the fold commits");
	// A frozen re-send of the pre-ship history is in flight (registered
	// synchronously, consumed later) when the ship lands under it.
	const late = async function* () { yield { type: "finish", usage: { input_tokens: 99_000 } }; };
	const frozen = listener(Object.freeze({ ...request(Object.freeze(raw.slice())) }), late);
	assert.equal(session.surface.contentGeneration, 0, "nothing shipped yet");
	await handle.surfacePass.sweep(sid, "test");
	assert.equal(fold.block.surfaceReplaced !== undefined, true, "the ship landed under the in-flight request");
	for await (const chunk of frozen) void chunk;
	// The late usage described the pre-ship history: it must not read as
	// pressure on the shipped surface.
	assert.equal(handle.liveWireTokensOf(sid), null, "the late pre-ship usage is not live wire");
	assert.equal(await poll(() => handle.store.ledgerOf(sid).blocks.length > 1), false, "the stream-end check does not fold again");
	await handle.maybeFold(sid, "test");
	assert.equal(handle.store.ledgerOf(sid).blocks.length, 1, "no second fold on the stale sample");
	// Control: the next dispatch carries the shipped surface and re-arms the
	// wire, so a prompt really at 99% still folds.
	for await (const chunk of listener(request(session.deriveMessages()), late)) void chunk;
	assert.equal(handle.liveWireTokensOf(sid), 99_000, "the next dispatch re-arms the wire");
	await handle.maybeFold(sid, "test");
	assert.equal(await poll(() => handle.store.ledgerOf(sid).blocks.length > 1), true, "a live emergency still folds");
});
test("a rejected surface replacement keeps the wire live and the block pending", async (t) => {
	let listener = null;
	const fiber = { on: (event, fn) => { if (event === "llm/stream") listener = fn; }, off: () => {}, effect: () => {} };
	const { ctx, agentsById } = mockCtx({ llmFiber: fiber });
	const llm = { resolveModelInfo: async () => ({ context: { contextWindow: 100_000 } }) };
	ctx.get = () => llm;
	const stateDir = mkdtempSync(join(tmpdir(), "trim-surface-reject-"));
	t.after(() => rmSync(stateDir, { recursive: true, force: true }));
	// No tier can fold: this case is only about what the wire describes.
	const handle = applyContextTrim(ctx, { ...config, trimPressurePercent: 101, trimEmergencyPercent: 101, trimGrowthTokens: 1_000_000_000, trimIncrementTokens: 1_000_000_000, trimStateDir: stateDir });
	const sid = "surf-reject";
	const session = mockSession(sid);
	for (let i = 0; i < 36; i++) {
		const message = { id: `m${i}`, role: i % 2 ? "assistant" : "user", source: { kind: i % 2 ? "model" : "user" }, content: [{ type: "text", text: `${i} ` + "Q".repeat(10_000) }] };
		session.append(i % 2 ? "assistant/message" : "user/message", i % 2 ? { message } : message, { surfaceOp: "append" });
	}
	agentsById.set(sid, { session });
	// The host always rejects the replacement append.
	const append = session.append.bind(session);
	session.append = (type, data, opts) => {
		if (opts?.surfaceOp?.op === "replace") throw new Error("surface rejected");
		return append(type, data, opts);
		return append(type, data, opts);
	};
	const raw = session.deriveMessages();
	const request = (messages) => ({ sessionId: sid, messages, provider: "p", model: "m" });
	handle.applyViewToOptions(request(raw.slice()));
	const fold = handle.store.commitFold(sid, { refRange: { firstId: refOf(raw[0]), lastId: refOf(raw[17]) }, count: 18, approxTokens: 55_000, summary: "Folded history.", kind: "summary", tier: 1 }, refPositions(raw));
	assert.equal(fold.ok, true, "the fold commits");
	const late = async function* () { yield { type: "finish", usage: { input_tokens: 99_000 } }; };
	const frozen = listener(Object.freeze({ ...request(Object.freeze(raw.slice())) }), late);
	await handle.surfacePass.sweep(sid, "test");
	assert.equal(session.surface.contentGeneration, 0, "the host rejected the ship");
	assert.equal(fold.block.surfaceReplaced, undefined, "the block stays pending");
	for await (const chunk of frozen) void chunk;
	// The surface is unchanged, so the late usage still describes the request
	// that is in flight: it must stay live wire.
	assert.equal(handle.liveWireTokensOf(sid), 99_000, "a rejected ship does not void the wire");
	assert.equal(handle.watermarkWireTokensOf(sid), 99_000, "the watermark bridge keeps the wire");
	// Existing behavior: the rejecting block is tombstoned until the surface
	// content changes; the trim layer still injects it on its own dispatches.
	assert.match(String(fold.block.surfaceSkip?.reason ?? ""), /^append-rejected:/, "the rejecting block is tombstoned");
});

test("a ledger adopted in memory voids the wire even when its persist fails", async (t) => {
	let listener = null;
	const fiber = { on: (event, fn) => { if (event === "llm/stream") listener = fn; }, off: () => {}, effect: () => {} };
	const { ctx, agentsById } = mockCtx({ llmFiber: fiber });
	const llm = { resolveModelInfo: async () => ({ context: { contextWindow: 100_000 } }) };
	ctx.get = () => llm;
	const stateDir = mkdtempSync(join(tmpdir(), "trim-surface-adopt-"));
	t.after(() => rmSync(stateDir, { recursive: true, force: true }));
	const handle = applyContextTrim(ctx, { ...config, trimPressurePercent: 101, trimEmergencyPercent: 95, trimGrowthTokens: 1_000_000_000, trimIncrementTokens: 1_000_000_000, trimStateDir: stateDir });
	const sid = "surf-adopt";
	const session = seededSession(sid);
	agentsById.set(sid, { session });
	for await (const chunk of listener({ sessionId: sid, messages: session.deriveMessages(), provider: "p", model: "m" }, async function* () { yield { type: "finish", usage: { input_tokens: 40_000 } }; })) void chunk;
	assert.equal(handle.liveWireTokensOf(sid), 40_000, "the wire is live before the adoption");
	// Every persist fails from here on: the state directory becomes a file.
	rmSync(stateDir, { recursive: true, force: true });
	writeFileSync(stateDir, "");
	const foreign = { ...handle.store.ledgerOf(`${sid}-template`), sessionId: sid, inheritedFrom: "parent-session" };
	assert.equal(handle.store.adoptLedger(sid, foreign), false, "the adoption reports the failed write");
	assert.equal(handle.store.ledgerOf(sid), foreign, "the in-memory ledger was replaced all the same");
	assert.equal(handle.liveWireTokensOf(sid), null, "the replaced ledger voids the wire");
	assert.equal(handle.watermarkWireTokensOf(sid), null, "the watermark bridge reads view-only too");
});
