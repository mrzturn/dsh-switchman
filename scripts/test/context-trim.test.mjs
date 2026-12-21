/** Context-trim layer tests (node:test). Pure modules are exercised
 * directly (view/trigger/state/metrics/summarizer render paths); the
 * assembly is exercised with a mock ctx following the intent-layer test
 * pattern in validate.mjs (ctx.inject(deps, body) => body(fiber)). */

import assert from "node:assert/strict";
import { test, describe } from "node:test";
import { mkdtempSync, readFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { refOf, buildView, injectView, ledgerIsStale, segmentBounds, rangeIsSegmentAligned, estimateTokensOf, replaceInPlace, summaryMessageOf, renderSummaryText, refPositions } from "../../host/context-trim/view.js";
import { createStore, emptyLedger, normalizeBlock } from "../../host/context-trim/state.js";
import { computeFoldableRange, evaluateTrigger, FOLD_MIN_INTERVAL_MS, EMERGENCY_COOLDOWN_MS } from "../../host/context-trim/trigger.js";
import { mechanicalSummary, renderMaterial, summarizeWithModel, SUMMARY_SYSTEM_PROMPT, MAX_MATERIAL_CHARS, TRUNCATED_SUMMARY_MARK } from "../../host/context-trim/summarizer.js";
import { acceptsSample, createMetrics, extractUsage, livePromptTokensOf, promptTokensOf, wrapStreamForMetrics } from "../../host/context-trim/metrics.js";
import { applyContextTrim, effectiveWindowTokens, TRIM_PROTOCOL_TEXT, ADVISORY_NUDGE_PERCENT, ADVISORY_NUDGE_CRITICAL_PERCENT, ADVISORY_NUDGE_REPEAT_MS, advisoryNudgeText , trimPressureSnapshotOf, recentTrimPromptTokensOf, recentTrimViewTokensOf } from "../../host/context-trim/index.js";

/** Build a deterministic message list (no ids — refs must hash stably). */
function makeMessages(n, seed = 0) {
	const messages = [];
	for (let i = 0; i < n; i++) {
		messages.push({
			role: i % 2 === 0 ? "user" : "assistant",
			content: [{ type: "text", text: `message ${i} seed ${seed} — ${"x".repeat(40)}` }],
		});
	}
	return messages;
}

/** A fold block over messages[startIdx..endIdx] of a list. */
function blockFor(messages, startIdx, endIdx, summary = "folded range") {
	const refs = [];
	for (let i = startIdx; i <= endIdx; i++) refs.push(refOf(messages[i], i));
	return { refRange: { firstId: refs[0], lastId: refs[refs.length - 1] }, count: endIdx - startIdx + 1, approxTokens: estimateTokensOf(messages, startIdx, endIdx), summary, kind: "summary", tier: "growth" };
}

describe("view: refs and canonicalization", () => {
	test("refOf is stable across re-sends (id-less messages)", () => {
		const a = makeMessages(3);
		const b = makeMessages(3);
		for (let i = 0; i < 3; i++) assert.equal(refOf(a[i], i), refOf(b[i], i));
	});

	test("refOf prefers usable explicit ids, rejects whitespace/control ids", () => {
		assert.equal(refOf({ id: "abc-123", role: "user", content: "hi" }, 0), "abc-123");
		const fallback = refOf({ id: "has space", role: "user", content: "hi" }, 0);
		assert.match(fallback, /^h[0-9a-f]{12}$/u);
	});

	test("refOf ignores volatile fields in the hash", () => {
		const a = { role: "user", content: "hi", ts: 1, createdAt: 2 };
		const b = { role: "user", content: "hi", ts: 9, createdAt: 99 };
		assert.equal(refOf(a, 0), refOf(b, 0));
	});
});

describe("view: buildView determinism (golden)", () => {
	test("same (messages, ledger) → byte-identical output", () => {
		const messages = makeMessages(20);
		const ledger = emptyLedger("s1");
		ledger.blocks.push(blockFor(messages, 0, 9, "first half summary"));
		const one = JSON.stringify(buildView(messages, ledger, { protectedTail: 6 }));
		const two = JSON.stringify(buildView(messages, ledger, { protectedTail: 6 }));
		assert.equal(one, two);
		const view = buildView(messages, ledger, { protectedTail: 6 });
		assert.equal(view.applied, 1);
		assert.equal(view.messages.length, 11); // 10 folded → 1 synthetic + 10 tail
		assert.equal(view.messages[0].id, "acp_summary_b0_placeholder" === undefined ? "" : view.messages[0].id);
		assert.match(view.messages[0].id, /^acp_summary_/u);
		assert.equal(view.messages[0].role, "user");
		assert.match(renderSummaryText(ledger.blocks[0]), /^\[SWITCHMAN:TRIM\] /u);
		assert.equal(view.messages[0].content[0].text, renderSummaryText(ledger.blocks[0]));
	});

	test("prefix stability: appending tail messages does not move the fold", () => {
		const messages = makeMessages(20);
		const ledger = emptyLedger("s1");
		ledger.blocks.push(blockFor(messages, 0, 9, "stable prefix"));
		const before = buildView(messages, ledger, { protectedTail: 6 });
		const grown = makeMessages(24);
		const after = buildView(grown, ledger, { protectedTail: 6 });
		// first 11 output messages (synthetic + tail) must be identical
		assert.equal(before.messages.length >= 11, true);
		for (let i = 0; i < 11; i++) assert.deepEqual(after.messages[i], before.messages[i]);
	});

	test("protected tail is never folded", () => {
		const messages = makeMessages(20);
		const ledger = emptyLedger("s1");
		ledger.blocks.push(blockFor(messages, 0, 19, "everything")); // reaches into tail
		const view = buildView(messages, ledger, { protectedTail: 6 });
		assert.equal(view.applied, 0);
		assert.equal(view.messages.length, 20);
	});

	test("stale block (refs not in history) is skipped, nothing lost", () => {
		const messages = makeMessages(10);
		const ledger = emptyLedger("s1");
		ledger.blocks.push({ refRange: { firstId: "ghost-first", lastId: "ghost-last" }, count: 5, approxTokens: 10, summary: "ghost", kind: "summary", tier: "growth", createdAt: 0 });
		const view = buildView(messages, ledger, { protectedTail: 6 });
		assert.equal(view.applied, 0);
		assert.equal(view.messages.length, 10);
		assert.equal(view.unlocated, 1);
		assert.equal(ledgerIsStale(view, ledger), true);
	});

	test("blocks that locate but are skipped (protected tail) are not unlocated", () => {
		const messages = makeMessages(20);
		const ledger = emptyLedger("s1");
		ledger.blocks.push(blockFor(messages, 0, 19, "everything"));
		const view = buildView(messages, ledger, { protectedTail: 6 });
		assert.equal(view.applied, 0);
		assert.equal(view.unlocated, 0);
		assert.equal(ledgerIsStale(view, ledger), false);
	});

	test("ledgerIsStale requires every block to be unlocated", () => {
		const messages = makeMessages(20);
		const ledger = emptyLedger("s1");
		ledger.blocks.push(blockFor(messages, 2, 5, "real"));
		ledger.blocks.push({ refRange: { firstId: "ghost-first", lastId: "ghost-last" }, count: 5, approxTokens: 10, summary: "ghost", kind: "summary", tier: "growth", createdAt: 0 });
		const view = buildView(messages, ledger, { protectedTail: 6 });
		assert.equal(view.applied, 1);
		assert.equal(view.unlocated, 1);
		assert.equal(ledgerIsStale(view, ledger), false);
	});

	test("injectView: in-place on mutable arrays, reference swap on frozen arrays, none on frozen options", () => {
		const messages = makeMessages(12);
		const ledger = emptyLedger("s-inject");
		ledger.blocks.push(blockFor(messages, 0, 5, "head"));
		const view = buildView(messages, ledger, { protectedTail: 6 });
		assert.equal(view.applied, 1);
		// mutable dispatch: splice in place, identity preserved
		const mutableOptions = { messages };
		assert.equal(injectView(mutableOptions, messages, view), "in-place");
		assert.equal(mutableOptions.messages, messages);
		assert.equal(mutableOptions.messages.length, view.messages.length);
		// frozen array (resumed-session re-send): swap the reference
		const frozenMessages = Object.freeze(makeMessages(12));
		const frozenLedger = emptyLedger("s-inject2");
		frozenLedger.blocks.push(blockFor(frozenMessages, 0, 5, "head"));
		const frozenView = buildView(frozenMessages, frozenLedger, { protectedTail: 6 });
		assert.equal(frozenView.applied, 1);
		const swapOptions = { messages: frozenMessages };
		assert.equal(injectView(swapOptions, frozenMessages, frozenView), "swapped");
		assert.notEqual(swapOptions.messages, frozenMessages);
		assert.equal(swapOptions.messages.length, frozenView.messages.length);
		// frozen options on top (fully immutable dispatch): fail open
		const sealedOptions = Object.freeze({ messages: frozenMessages });
		assert.equal(injectView(sealedOptions, frozenMessages, frozenView), "none");
	});

	test("count mismatch guard: located span must equal stored count", () => {
		const messages = makeMessages(20);
		const ledger = emptyLedger("s1");
		const block = blockFor(messages, 0, 9);
		block.count = 99; // lie about the range
		ledger.blocks.push(block);
		const view = buildView(messages, ledger, { protectedTail: 6 });
		assert.equal(view.applied, 0);
	});

	test("input array is never mutated; replaceInPlace preserves identity", () => {
		const messages = makeMessages(20);
		const snapshot = JSON.stringify(messages);
		const ledger = emptyLedger("s1");
		ledger.blocks.push(blockFor(messages, 0, 9));
		const view = buildView(messages, ledger, { protectedTail: 6 });
		assert.equal(JSON.stringify(messages), snapshot);
		const live = messages.slice();
		const returned = replaceInPlace(live, view.messages);
		assert.equal(returned, live);
		assert.deepEqual(live, view.messages);
	});

	test("two disjoint folds render in positional order", () => {
		const messages = makeMessages(30);
		const ledger = emptyLedger("s1");
		ledger.blocks.push(blockFor(messages, 0, 4, "A"));
		ledger.blocks.push(blockFor(messages, 8, 12, "B"));
		const view = buildView(messages, ledger, { protectedTail: 6 });
		assert.equal(view.applied, 2);
		assert.match(view.messages[0].content[0].text, /A/u);
		const bIdx = view.messages.findIndex((m) => typeof m.content?.[0]?.text === "string" && m.content[0].text.includes("[SWITCHMAN:TRIM] B"));
		assert.ok(bIdx > 0);
		assert.equal(view.messages.length, 30 - 5 - 5 + 2);
	});

	test("system head: a block covering index 0 is skipped, not unlocated", () => {
		const messages = [{ role: "system", content: [{ type: "text", text: "system prompt" }] }, ...makeMessages(19)];
		const ledger = emptyLedger("s-sys");
		ledger.blocks.push(blockFor(messages, 0, 9, "covers the head"));
		const view = buildView(messages, ledger, { protectedTail: 6 });
		assert.equal(view.applied, 0);
		assert.equal(view.unlocated, 0); // epoch semantics untouched
		assert.equal(view.foldedMessages, 0);
		assert.equal(view.messages.length, 20);
		assert.deepEqual(view.messages, messages); // nothing spliced off
		assert.equal(ledgerIsStale(view, ledger), false);
	});

	test("system head: a block over a later range still applies", () => {
		const messages = [{ role: "system", content: [{ type: "text", text: "system prompt" }] }, ...makeMessages(19)];
		const ledger = emptyLedger("s-sys2");
		ledger.blocks.push(blockFor(messages, 2, 9, "later range"));
		const view = buildView(messages, ledger, { protectedTail: 6 });
		assert.equal(view.applied, 1);
		assert.equal(view.messages[0].role, "system"); // the head survives at index 0
		assert.equal(view.messages.length, 20 - 8 + 1);
	});
});

describe("view: tool-pair integrity", () => {
	function pairMessages() {
		return [
			{ role: "user", content: "question" },
			{ id: "assistant-1", role: "assistant", content: "thinking", tool_calls: [{ id: "call-1", function: { name: "read", arguments: "{}" } }] },
			{ id: "tool-1", role: "tool", tool_call_id: "call-1", content: "file body" },
			{ id: "tool-2", role: "tool", tool_call_id: "call-1", content: "file body 2" },
			{ role: "assistant", content: "answer" },
		];
	}
	test("segmentBounds keeps tool pairs atomic", () => {
		const messages = pairMessages();
		assert.deepEqual(segmentBounds(messages), [[0, 0], [1, 3], [4, 4]]);
	});
	test("anthropic-style pairs stay atomic too", () => {
		const messages = [
			{ id: "a1", role: "assistant", content: [{ type: "tool_use", id: "call-1" }] },
			{ id: "u1", role: "user", content: [{ type: "tool_result", tool_use_id: "call-1" }] },
		];
		assert.deepEqual(segmentBounds(messages), [[0, 1]]);
	});
	test("dsh-native shape: tool-call blocks and role:'tool' results stay atomic", () => {
		// The shape actually captured from the host (c74 session): assistant
		// content block {type:'tool-call', id}, result is a role:'tool' message
		// carrying toolCallId. Pre-fix the call read as a plain message and
		// segmentBounds split it from its result.
		const messages = [
			{ id: "a1", role: "assistant", content: [{ type: "text", text: "calling" }, { type: "tool-call", id: "c1" }] },
			{ id: "t1", role: "tool", toolCallId: "c1", content: [{ type: "text", text: "result" }] },
			{ id: "u1", role: "user", content: "next" },
		];
		assert.deepEqual(segmentBounds(messages), [[0, 1], [2, 2]]);
		assert.equal(rangeIsSegmentAligned(messages, 0, 0), false, "a range ending on the assistant call cuts the pair");
		assert.equal(rangeIsSegmentAligned(messages, 0, 1), true);
		// A multi-call step with several consecutive results is ONE segment.
		const multi = [
			{ id: "a2", role: "assistant", content: [{ type: "tool-call", id: "c1" }, { type: "tool-call", id: "c2" }] },
			{ id: "t2", role: "tool", toolCallId: "c1", content: [{ type: "text", text: "r1" }] },
			{ id: "t3", role: "tool", toolCallId: "c2", content: [{ type: "text", text: "r2" }] },
		];
		assert.deepEqual(segmentBounds(multi), [[0, 2]]);
	});
	test("a fold range that would split a pair is rejected by alignment check", () => {
		const messages = pairMessages();
		assert.equal(rangeIsSegmentAligned(messages, 0, 2), false); // cuts between assistant and its 2nd tool result
		assert.equal(rangeIsSegmentAligned(messages, 1, 3), true);
	});
	test("summaryMessageOf keeps the synthetic message shape", () => {
		const block = { id: "b7", summary: "hello" };
		assert.deepEqual(summaryMessageOf(block), { id: "acp_summary_b7", role: "user", content: [{ type: "text", text: "[SWITCHMAN:TRIM] hello" }] });
	});
});

describe("state: ledger store", () => {
	test("commit + persistence round-trip", () => {
		const dir = mkdtempSync(join(tmpdir(), "trim-test-"));
		try {
			const store = createStore({ stateDir: join(dir, "trim") });
			const messages = makeMessages(20);
			const first = store.commitFold("sess-1", blockFor(messages, 0, 9, "round trip"), refPositions(messages));
			assert.equal(first.ok, true);
			store.recordFoldBaseline("sess-1", 12345);
			// new store instance = fresh read from disk
			const store2 = createStore({ stateDir: join(dir, "trim") });
			const ledger = store2.ledgerOf("sess-1");
			assert.equal(ledger.blocks.length, 1);
			assert.equal(ledger.blocks[0].summary, "round trip");
			assert.equal(ledger.lastFoldViewTokens, 12345);
			assert.equal(ledger.frontier, blockFor(messages, 0, 9).refRange.lastId);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	test("corrupt file resets the ledger and is moved aside", async () => {
		const dir = mkdtempSync(join(tmpdir(), "trim-test-"));
		try {
			const fsMod = await import("node:fs");
			const file = join(dir, "trim", "sess-2.json");
			fsMod.mkdirSync(join(dir, "trim"), { recursive: true });
			fsMod.writeFileSync(file, "{ this is not json");
			const store = createStore({ stateDir: join(dir, "trim"), warn: () => {} });
			const ledger = store.ledgerOf("sess-2");
			assert.equal(ledger.blocks.length, 0);
			assert.equal(existsSync(file), false); // moved to .corrupt
			assert.equal(existsSync(`${file}.corrupt`), true);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	test("monotonic frontier: overlap with an existing fold is rejected", () => {
		const dir = mkdtempSync(join(tmpdir(), "trim-test-"));
		try {
			const store = createStore({ stateDir: join(dir, "trim") });
			const messages = makeMessages(30);
			assert.equal(store.commitFold("s3", blockFor(messages, 0, 9), refPositions(messages)).ok, true);
			const overlap = store.commitFold("s3", blockFor(messages, 5, 14), refPositions(messages));
			assert.equal(overlap.ok, false);
			assert.match(overlap.reason, /overlap|duplicate/u);
			const forward = store.commitFold("s3", blockFor(messages, 10, 19), refPositions(messages));
			assert.equal(forward.ok, true);
			const ledger = store.ledgerOf("s3");
			assert.equal(ledger.blocks.length, 2);
			assert.equal(ledger.frontier, refOf(messages[19], 19));
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	test("duplicate range rejected; count mismatch rejected; invalid block rejected", () => {
		const dir = mkdtempSync(join(tmpdir(), "trim-test-"));
		try {
			const store = createStore({ stateDir: join(dir, "trim") });
			const messages = makeMessages(20);
			const block = blockFor(messages, 0, 9);
			assert.equal(store.commitFold("s4", block, refPositions(messages)).ok, true);
			assert.equal(store.commitFold("s4", blockFor(messages, 0, 9), refPositions(messages)).ok, false);
			const lied = blockFor(messages, 10, 14);
			lied.count = 3;
			const rejected = store.commitFold("s4", lied, refPositions(messages));
			assert.equal(rejected.ok, false);
			assert.equal(rejected.reason, "count-mismatch");
			assert.equal(store.commitFold("s4", { refRange: { firstId: "a", lastId: "b" } }, refPositions(messages)).ok, false);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	test("normalizeBlock defaults and validation", () => {
		const now = 1_000;
		assert.equal(normalizeBlock(null, now), null);
		assert.equal(normalizeBlock({ refRange: { firstId: "a", lastId: "b" }, count: 1 }, now), null); // no summary
		const ok = normalizeBlock({ refRange: { firstId: "a", lastId: "b" }, count: 2, summary: " text " }, now);
		assert.equal(ok.summary, "text");
		assert.equal(ok.kind, "summary");
		assert.equal(ok.tier, 1, "legacy tier strings normalize to the T1 numeric tier");
		assert.equal(ok.active, true);
		assert.deepEqual(ok.consumes, []);
		assert.equal(ok.createdAt, now);
		assert.equal(normalizeBlock({ refRange: { firstId: "a", lastId: "b" }, count: 2, summary: "x", tier: "emergency" }, now).tier, 1);
		assert.equal(normalizeBlock({ consumes: ["b1"], summary: "x", tier: 2 }, now), null, "ladder candidates take the commit path, not this normalizer");
	});

	test("emptyLedger shape", () => {
		const ledger = emptyLedger("sx");
		assert.deepEqual(ledger, { version: 2, sessionId: "sx", blocks: [], frontier: null, lastFoldViewTokens: 0, lastFoldLowTokens: 0, lastFoldAt: 0, foldsThisHour: [], inheritedFrom: null, inheritedAt: 0 });
	});
});

describe("trigger: tiers and gates", () => {
	const base = {
		// Fattened so the 50k-token increment gate trips even with the
		// task-intent line excluded: ~33 folded messages x ~1525 tokens
		// each ≈ 50.3k >= 50k.
		messages: makeMessages(40).map((m, i) => ({ ...m, content: [{ type: "text", text: "g".repeat(6100) + "-" + i }] })),
		viewTokens: 100_000,
		windowTokens: 200_000, // 50% usage
		thresholds: { growthTokens: 22_500, incrementTokens: 50_000, pressurePercent: 75, emergencyPercent: 95, maxFoldsPerHour: 6 },
		now: 1_000_000,
		lastFoldAt: 0,
		foldsThisHour: [],
		lastEmergencyAt: 0,
		ledger: { lastFoldViewTokens: 0 },
	};
	function foldable(messages = base.messages) {
		return computeFoldableRange(messages, { frontier: null }, 6);
	}

	test("computeFoldableRange respects frontier, task-intent protection, and protected tail", () => {
		const messages = makeMessages(20);
		// The first user message (task intent) is protected: the range starts
		// after it (docs/ladder-fold.md).
		assert.deepEqual(computeFoldableRange(messages, null, 6), { startIdx: 1, endIdx: 13 });
		const frontierLedger = { frontier: refOf(messages[9], 9) };
		assert.deepEqual(computeFoldableRange(messages, frontierLedger, 6), { startIdx: 10, endIdx: 13 });
		assert.equal(computeFoldableRange(makeMessages(5), null, 6), null); // tail covers all
	});

	test("computeFoldableRange never starts at a leading system message", () => {
		const messages = [{ role: "system", content: [{ type: "text", text: "system prompt" }] }, ...makeMessages(20)];
		// frontier null (the first fold): the system head must stay out
		const nullFrontier = computeFoldableRange(messages, null, 6);
		assert.ok(nullFrontier !== null);
		assert.ok(nullFrontier.startIdx >= 1, `startIdx ${nullFrontier.startIdx} covers the system head`);
		// frontier ON the system head itself: still clamped past it
		const headFrontier = computeFoldableRange(messages, { frontier: refOf(messages[0], 0) }, 6);
		assert.ok(headFrontier === null || headFrontier.startIdx >= 1);
		// a frontier already past the head is untouched by the clamp
		const mid = computeFoldableRange(messages, { frontier: refOf(messages[4], 4) }, 6);
		assert.deepEqual(mid, { startIdx: 5, endIdx: 14 });
		// no leading system message: only the task-intent line protects index 0
		assert.deepEqual(computeFoldableRange(makeMessages(20), null, 6), { startIdx: 1, endIdx: 13 });
	});

	test("task-intent protection is opt-out (trimProtectTaskIntent=false)", () => {
		const messages = makeMessages(20);
		// Default (no options arg): the first user segment stays protected.
		assert.deepEqual(computeFoldableRange(messages, null, 6), { startIdx: 1, endIdx: 13 });
		// Opt-out: the intent segment becomes ordinary foldable material.
		assert.deepEqual(computeFoldableRange(messages, null, 6, { protectTaskIntent: false }), { startIdx: 0, endIdx: 13 });
		// The system-head clamp (when the head is a system message) survives the opt-out.
		const withHead = [{ role: "system", content: [{ type: "text", text: "system prompt" }] }, ...makeMessages(20)];
		const off = computeFoldableRange(withHead, null, 6, { protectTaskIntent: false });
		assert.ok(off !== null && off.startIdx >= 1, `startIdx ${off?.startIdx} covers the system head`);
	});

	test("computeFoldableRange never folds prior fold summaries (acp_summary_*)", () => {
		// Post-fold surface shape: [intent user, summary run, live raw..., tail].
		// Each fold splices its replacement at its range start, so summaries pile
		// up right after the task-intent segment — while the ledger frontier is
		// already shadowed off the surface. The range must start AFTER the run.
		const messages = [
			{ role: "user", content: [{ type: "text", text: "task" }] },
			{ id: "acp_summary_b1", role: "user", content: [{ type: "text", text: "[SWITCHMAN:TRIM] s1" }] },
			{ id: "acp_summary_b2", role: "user", content: [{ type: "text", text: "[SWITCHMAN:TRIM] s2" }] },
			...makeMessages(14),
		];
		assert.deepEqual(computeFoldableRange(messages, { frontier: "gone-ref" }, 6), { startIdx: 3, endIdx: 10 });
		assert.deepEqual(computeFoldableRange(messages, null, 6), { startIdx: 3, endIdx: 10 });
		// Summaries alone behind the intent line: nothing raw is foldable.
		const onlySummaries = [
			{ role: "user", content: [{ type: "text", text: "task" }] },
			{ id: "acp_summary_b1", role: "user", content: [{ type: "text", text: "[SWITCHMAN:TRIM] s1" }] },
		];
		assert.equal(computeFoldableRange(onlySummaries, null, 6), null);
	});

	test("computeFoldableRange never bridges a span across a summary segment", () => {
		// Defensive shape (branch rebuild / legacy oddity): raw content on both
		// sides of a summary. The span stops before the summary — folding across
		// it would shadow the replacement node and break ladder bookkeeping.
		const messages = [
			{ role: "user", content: [{ type: "text", text: "task" }] },
			...makeMessages(4),
			{ id: "acp_summary_b1", role: "user", content: [{ type: "text", text: "[SWITCHMAN:TRIM] s1" }] },
			...makeMessages(14, 7),
		];
		assert.deepEqual(computeFoldableRange(messages, null, 6), { startIdx: 1, endIdx: 4 });
	});

	test("computeFoldableRange with a resolvable frontier: skip the leading summary run, stop at the next one", () => {
		// Live-frontier post-fold shape: [intent, summary, raw..., frontier,
		// raw..., summary, raw...]. The summary run ahead of the frontier is
		// skipped, the span starts strictly after the frontier, and it stops
		// before the second summary — raw beyond it is left for a later fold.
		const frontierMsg = { role: "user", content: [{ type: "text", text: `frontier — ${"y".repeat(40)}` }] };
		const messages = [
			{ role: "user", content: [{ type: "text", text: "task" }] },
			{ id: "acp_summary_b1", role: "user", content: [{ type: "text", text: "[SWITCHMAN:TRIM] s1" }] },
			...makeMessages(4),
			frontierMsg,
			...makeMessages(6, 3),
			{ id: "acp_summary_b2", role: "user", content: [{ type: "text", text: "[SWITCHMAN:TRIM] s2" }] },
			...makeMessages(8, 9),
		];
		assert.deepEqual(computeFoldableRange(messages, { frontier: refOf(frontierMsg, 6) }, 6), { startIdx: 7, endIdx: 12 });
		// Null ledger: the summary run right after the intent line is skipped the same way.
		assert.deepEqual(computeFoldableRange(messages, null, 6), { startIdx: 2, endIdx: 12 });
	});

	test("growth tier fires only above BOTH gates", () => {
		// growth 100k - 0 > 22.5k; increment of 34 msgs big enough → fold
		const fire = evaluateTrigger({ ...base, foldable: foldable() });
		assert.equal(fire.action, "fold");
		assert.equal(fire.tier, "growth");
		// small growth: below the gate
		const quiet = evaluateTrigger({ ...base, viewTokens: 20_000, foldable: foldable() });
		assert.equal(quiet.action, "none");
		// big growth but tiny increment: gate blocks
		const small = makeMessages(10);
		const tiny = evaluateTrigger({ ...base, messages: small, foldable: computeFoldableRange(small, null, 6) });
		assert.equal(tiny.action, "none");
	});

	test("growth tier stays armed after a high fold (post-fold low anchor)", () => {
		// Emergency-style fold at 140k: the pre-fold baseline is useless, the
		// post-fold low keeps the gate measuring fresh accumulation.
		const ledger = { lastFoldViewTokens: 140_000, lastFoldLowTokens: 40_000 };
		const fire = evaluateTrigger({ ...base, viewTokens: 92_000, ledger, foldable: foldable() });
		assert.equal(fire.action, "fold");
		assert.equal(fire.tier, "growth");
		// Legacy ledger without the low field: falls back to the pre-fold
		// view — the gate stays quiet and pressure picks it up instead.
		const legacy = evaluateTrigger({ ...base, viewTokens: 92_000, ledger: { lastFoldViewTokens: 140_000 }, foldable: foldable() });
		assert.equal(legacy.action, "none");
		assert.equal(legacy.reason, "below-thresholds");
	});

	test("pressure tier fires at 75% and outranks growth", () => {
		const fire = evaluateTrigger({ ...base, viewTokens: 160_000, foldable: foldable() }); // 80%
		assert.equal(fire.action, "fold");
		assert.equal(fire.tier, "pressure");
	});

	test("frontier only advances: an advisory middle-range fold must not drag it backward", () => {
	const store = createStore({ stateDir: mkdtempSync(join(tmpdir(), "frontier-")) });
	const messages = Array.from({ length: 12 }, (_, i) => ({ id: `m${i}`, role: "user", content: [{ type: "text", text: `m${i} ` + "x".repeat(40) }] }));
	const positions = refPositions(messages);
	// engine folds the tail range first (frontier = m10)
	const tail = store.commitFold("s", { refRange: { firstId: "m8", lastId: "m10" }, count: 3, approxTokens: 300, summary: "tail fold", tier: 1 }, positions);
	assert.ok(tail.ok);
	assert.equal(store.ledgerOf("s").frontier, "m10");
	// advisory folds a MIDDLE range before the frontier
	const middle = store.commitFold("s", { refRange: { firstId: "m1", lastId: "m3" }, count: 3, approxTokens: 300, summary: "middle fold", tier: 1 }, positions);
	assert.ok(middle.ok, "middle range is disjoint and legal");
	assert.equal(store.ledgerOf("s").frontier, "m10", "frontier must not regress to m3");
	// computeFoldableRange still starts after the frontier (not after m3)
	const foldable = computeFoldableRange(messages, store.ledgerOf("s"), 1);
	assert.ok(foldable === null || foldable.startIdx > 10, "foldable span must stay ahead of the frontier");
});

test("emergency tier fires at 95%, mechanical path, cooldown-gated", () => {
		const fire = evaluateTrigger({ ...base, viewTokens: 195_000, foldable: foldable() }); // 97.5%
		assert.equal(fire.action, "emergency");
		assert.equal(fire.tier, "emergency");
		const cooled = evaluateTrigger({ ...base, viewTokens: 195_000, lastEmergencyAt: base.now - EMERGENCY_COOLDOWN_MS + 1_000, foldable: foldable() });
		assert.equal(cooled.action, "none");
		const recovered = evaluateTrigger({ ...base, viewTokens: 195_000, lastEmergencyAt: base.now - EMERGENCY_COOLDOWN_MS - 1_000, foldable: foldable() });
		assert.equal(recovered.action, "emergency");
	});

	test("cadence: hourly cap and min interval block side-model folds", () => {
		const capped = evaluateTrigger({ ...base, foldsThisHour: [base.now - 1, base.now - 2, base.now - 3, base.now - 4, base.now - 5, base.now - 6], foldable: foldable() });
		assert.equal(capped.action, "none");
		const recent = evaluateTrigger({ ...base, lastFoldAt: base.now - 1_000, foldable: foldable() }); // 1s ago < 60s min
		assert.equal(recent.action, "none");
		assert.equal(FOLD_MIN_INTERVAL_MS >= 60_000, true);
	});

	test("unknown window keeps emergency/pressure off but growth still works", () => {
		const noWindow = evaluateTrigger({ ...base, windowTokens: null, viewTokens: 100_000, foldable: foldable() });
		assert.equal(noWindow.action, "fold");
		assert.equal(noWindow.tier, "growth");
	});

	test("nothing foldable → none", () => {
		assert.equal(evaluateTrigger({ ...base, foldable: null }).action, "none");
	});
});

describe("metrics: stream wrapping and usage extraction", () => {
	test("extractUsage reads common provider shapes", () => {
		assert.deepEqual(extractUsage({ type: "finish", usage: { input_tokens: 100, output_tokens: 5 } }), { inputTokens: 100, cachedTokens: null, cacheWriteTokens: null, outputTokens: 5 });
		assert.deepEqual(extractUsage({ usage: { prompt_tokens: 70, completion_tokens: 3, prompt_tokens_details: { cached_tokens: 40 } } }), { inputTokens: 70, cachedTokens: 40, cacheWriteTokens: null, outputTokens: 3 });
		// Host TokenUsage shape: camelCase buckets, inputTokens = UNCACHED prompt.
		assert.deepEqual(extractUsage({ type: "usage", usage: { inputTokens: 900, cacheReadTokens: 60_000, cacheWriteTokens: 500, outputTokens: 100 } }), { inputTokens: 900, cachedTokens: 60_000, cacheWriteTokens: 500, outputTokens: 100 });
		assert.equal(extractUsage({ type: "text-delta", text: "hi" }), null);
	});

	test("promptTokensOf totals the non-overlapping host buckets", () => {
		const metrics = createMetrics();
		assert.equal(promptTokensOf(null), null);
		assert.equal(promptTokensOf(metrics.of("ghost")), null, "never streamed → no wire signal");
		metrics.recordUsage("s1", { inputTokens: 900, cachedTokens: 60_000, cacheWriteTokens: 500, outputTokens: 100 });
		assert.equal(promptTokensOf(metrics.of("s1")), 61_400);
		// Missing cache buckets count as 0, and a fully cached prompt (0
		// uncached) still reports the cache total.
		metrics.recordUsage("s2", { inputTokens: 0, cachedTokens: 5_000, outputTokens: 1 });
		assert.equal(promptTokensOf(metrics.of("s2")), 5_000);
		metrics.recordUsage("s3", { inputTokens: 1_200, outputTokens: 1 });
		assert.equal(promptTokensOf(metrics.of("s3")), 1_200);
	});

	test("metrics: prompt-side buckets move as a unit, so a post-fold cache miss never inherits the pre-fold cache mass", () => {
		const metrics = createMetrics();
		// Production shape: every sample goes through extractUsage, which renders an
		// omitted provider bucket as null (the host omits empty buckets).
		const sample = (usage) => extractUsage({ type: "finish", usage });
		// Pre-fold request: 1_605 uncached on top of an 89_216 cache read.
		metrics.recordUsage("s1", sample({ input_tokens: 1_605, cache_read_input_tokens: 89_216, cache_creation_input_tokens: 300, output_tokens: 20 }), 0);
		assert.equal(promptTokensOf(metrics.of("s1")), 91_121);
		// Post-fold request reports no cache bucket at all.
		metrics.recordUsage("s1", sample({ input_tokens: 45_238, output_tokens: 30 }), 1_000);
		assert.equal(promptTokensOf(metrics.of("s1")), 45_238, "must be the real prompt, not 45_238 + 89_216");
		assert.equal(metrics.of("s1").cacheWriteTokens, null, "cache-write bucket resets with its request");
		// A cache-only chunk (no input figure) belongs to a stream the record cannot
		// attribute: it never touches the prompt buckets.
		metrics.recordUsage("s1", sample({ cache_read_input_tokens: 7_000 }), 1_000);
		assert.equal(promptTokensOf(metrics.of("s1")), 45_238, "a cache-only chunk must not merge into another request's sample");
		assert.equal(livePromptTokensOf(metrics.of("s1"), 1_000), null);
	});

	test("metrics: samples always project onto the actual current view", () => {
		const metrics = createMetrics();
		metrics.recordUsage("s1", { inputTokens: 1_605, cachedTokens: 89_216 }, 0, { viewTokens: 44_000 });
		assert.equal(livePromptTokensOf(metrics.of("s1"), 44_000), 90_821);
		assert.equal(livePromptTokensOf(metrics.of("s1"), 20_000), 66_821);
		assert.equal(livePromptTokensOf(metrics.of("s1")), null);
		assert.equal(promptTokensOf(metrics.of("s1")), 90_821);
		metrics.recordUsage("s2", { inputTokens: 500 }, 0);
		assert.equal(livePromptTokensOf(metrics.of("s2"), 100), null);
		metrics.recordUsage("s3", { inputTokens: 100 }, 0, { viewTokens: 500 });
		assert.equal(livePromptTokensOf(metrics.of("s3"), 50), 50);
		assert.equal(livePromptTokensOf(metrics.of("s3"), 0), null);
		assert.equal(livePromptTokensOf(metrics.of("s1"), null), null);
		assert.equal(livePromptTokensOf(metrics.of("ghost"), 100), null);
	});

	test("metrics: sample acceptance is monotonic for known sequences", () => {
		for (const [existing, incoming, accepted] of [[null, null, true], [null, 0, true], [0, null, false], [2, 1, false], [2, 2, true], [2, 3, true]]) {
			assert.equal(acceptsSample(existing, incoming), accepted);
		}
	});

	test("metrics: only main dispatches feed the comparable wire, and older sequences never erase newer ones", () => {
		const metrics = createMetrics();
		const usage = (inputTokens, cachedTokens) => extractUsage({ usage: { input_tokens: inputTokens, cache_read_input_tokens: cachedTokens } });
		metrics.recordUsage("s1", { inputTokens: 45_238 }, 1_000, { viewTokens: 100 });
		// A pre-fold response landing AFTER the post-fold one (late stream).
		metrics.recordUsage("s1", { inputTokens: 1_605, cachedTokens: 89_216 }, 0);
		metrics.recordUsage("s1", { inputTokens: 77_777 }, null);
		assert.equal(livePromptTokensOf(metrics.of("s1"), 100), 45_238, "an older or unknown sequence must not erase the comparable reading");
		assert.equal(promptTokensOf(metrics.of("s1")), 77_777, "the display tally still shows the last paid prompt");
		// A cache-only chunk from another in-flight stream.
		metrics.recordUsage("s1", usage(undefined, 89_216), 1_000);
		assert.equal(livePromptTokensOf(metrics.of("s1"), 100), 45_238, "must not become 45_238 + 89_216");
		// Side dispatches (title generation, summaries) never speak for the main history.
		metrics.recordUsage("s1", usage(2_000, undefined), 1_000, { main: false });
		assert.equal(livePromptTokensOf(metrics.of("s1"), 100), 45_238);
		assert.equal(promptTokensOf(metrics.of("s1")), 2_000, "...but still update the last-paid tally");
		// A newer sequence replaces the sample.
		metrics.recordUsage("s1", usage(30_000, undefined), 1_500, { viewTokens: 100 });
		assert.equal(livePromptTokensOf(metrics.of("s1"), 100), 30_000);
	});

	test("wrapped stream yields every chunk; sampler errors are swallowed", () => {
		async function* inner() {
			yield { type: "text-delta", text: "a" };
			yield { type: "finish", usage: { input_tokens: 9 } };
		}
		let seen = 0;
		async function run() {
			const wrapped = wrapStreamForMetrics(inner(), () => {
				seen += 1;
				if (seen === 1) throw new Error("sampler boom");
			});
			const chunks = [];
			for await (const chunk of wrapped) chunks.push(chunk);
			return chunks;
		}
		return run().then((chunks) => {
			assert.equal(chunks.length, 2);
			assert.equal(seen, 2);
		});
	});

	test("non-iterable results pass through untouched", () => {
		const weird = { hello: true };
		assert.equal(wrapStreamForMetrics(weird, () => {}), weird);
		assert.equal(wrapStreamForMetrics(null, () => {}), null);
	});

	test("per-session record accumulates view + usage", () => {
		const metrics = createMetrics();
		metrics.noteView("s1", 12_345, { provider: "p", model: "m" });
		metrics.recordUsage("s1", { inputTokens: 100, cachedTokens: 50, outputTokens: 7 });
		const record = metrics.of("s1");
		assert.equal(record.viewTokens, 12_345);
		assert.equal(record.lastInputTokens, 100);
		assert.equal(record.cachedTokens, 50);
		assert.equal(record.lastModel.model, "m");
		assert.equal(metrics.of("ghost"), null);
	});
});

describe("summarizer: material render and mechanical fallback", () => {
	test("renderMaterial stamps refs and roles deterministically", () => {
		const messages = makeMessages(6);
		const one = renderMaterial(messages, 0, 5, refOf);
		const two = renderMaterial(messages, 0, 5, refOf);
		assert.equal(one, two);
		assert.match(one, /--- \[m[^\]]+\] \(user\) ---/u);
		assert.match(one, /message 0 seed 0/u);
	});

	test("renderMaterial appends tool_calls to the material body", () => {
		const messages = [
			{
				role: "assistant",
				content: "running the check",
				tool_calls: [{ id: "call_1", type: "function", function: { name: "ls", arguments: "{}" } }],
			},
			{ role: "user", content: "plain message" },
		];
		const material = renderMaterial(messages, 0, 1, refOf);
		assert.match(material, /\[tool_calls\]/u);
		assert.match(material, /"call_1"/u);
		assert.match(material, /message: plain message|plain message/u);
	});

	test("renderMaterial truncates beyond the cap", () => {
		const messages = [{ role: "user", content: "y".repeat(MAX_MATERIAL_CHARS + 10) }];
		const material = renderMaterial(messages, 0, 0, refOf);
		assert.match(material, /truncated/u);
		assert.ok(material.length < MAX_MATERIAL_CHARS + 200);
	});

	test("mechanicalSummary lists refs with heads", () => {
		const messages = makeMessages(4);
		const summary = mechanicalSummary(messages, 0, 3, refOf);
		assert.match(summary, /Mechanical fold of 4 messages/u);
		assert.match(summary, /\[m/u);
		assert.match(summary, /message 0 seed 0/u);
	});

	test("prompt carries the carry-forward rules", () => {
		assert.match(SUMMARY_SYSTEM_PROMPT, /Open objectives/u);
		assert.match(SUMMARY_SYSTEM_PROMPT, /line numbers/u);
	});
});

describe("model visibility", () => {
	test("the trim layer registers no systemPrompt context (numbers never reach the model)", () => {
		const { ctx, contexts } = mockCtxSimple();
		applyContextTrim(ctx, { trimEnabled: true, trimMode: "auto" });
		assert.equal(contexts.length, 0, "no model-visible trim context is registered");
	});
	test("the protocol head stays digit-free and states the no-numbers policy", () => {
		assert.match(TRIM_PROTOCOL_TEXT, /\[SWITCHMAN:TRIM\]/u);
		assert.doesNotMatch(TRIM_PROTOCOL_TEXT, /\d/u);
		assert.match(TRIM_PROTOCOL_TEXT, /never reports sizes, percentages, or progress/u);
		// Program-transport (PTC) discoverability: the head names the in-program SDK form.
		assert.match(TRIM_PROTOCOL_TEXT, /run_code is your only directly callable tool/u);
		assert.match(TRIM_PROTOCOL_TEXT, /tools\.ctx_trim_fold\(\{ firstId, lastId, count, summary \}\)/u);
	});
	test("window cap composes as min(resolved, cap)", () => {
		assert.equal(effectiveWindowTokens(512_000, 150_000), 150_000);
		assert.equal(effectiveWindowTokens(128_000, 150_000), 128_000);
		assert.equal(effectiveWindowTokens(null, 150_000), 150_000);
		assert.equal(effectiveWindowTokens(200_000, null), 200_000);
		assert.equal(effectiveWindowTokens(null, null), null);
		assert.equal(effectiveWindowTokens(0, 0), null);
		assert.equal(effectiveWindowTokens(-5, 150_000), 150_000);
	});
});

/** Minimal one-shot ctx for registration-shape tests. */
function mockCtxSimple() {
	const sections = [];
	const contexts = [];
	const ctx = {
		log: { warn: () => {} },
		agents: { currentInitiator: () => null },
		systemPrompt: {
			section: (s) => sections.push(s),
			context: (c) => contexts.push(c),
		},
		on: () => {},
		tools: { register: () => {} },
		get: () => null,
		inject: () => {},
	};
	return { ctx, sections, contexts };
}

describe("assembly: applyContextTrim with a mock ctx", () => {
	/** Minimal mock of the host surface (intent-layer test pattern). */
	function mockCtx({ llmFiber = null } = {}) {
		const sections = [];
		const contexts = [];
		const hooks = {};
		const registeredTools = [];
		const injects = [];
		let currentSessionId = "";
		const ctx = {
			log: { warn: () => {} },
			agents: { currentInitiator: () => ({ session: { id: currentSessionId } }) },
			systemPrompt: {
				section: (s) => sections.push(s),
				context: (c) => contexts.push(c),
			},
			on: (event, handler) => {
				hooks[event] = handler;
			},
			tools: { register: (tool) => registeredTools.push(tool) },
			get: () => null,
			inject(deps, body) {
				injects.push({ deps, body });
				if (deps.includes("llm") && llmFiber !== null) body(llmFiber);
			},
		};
		return { ctx, sections, contexts, hooks, registeredTools, injects, setSessionId: (id) => { currentSessionId = id; } };
	}

	const config = {
		trimEnabled: true,
		trimMode: "auto",
		trimGrowthTokens: 22_500,
		trimIncrementTokens: 50_000,
		trimPressurePercent: 75,
		trimEmergencyPercent: 95,
		trimProtectedTail: 6,
		trimMaxFoldsPerHour: 6,
		trimSideModel: { provider: "", model: "" },
		trimStateDir: mkdtempSync(join(tmpdir(), "trim-live-")),
	};

	test("registers the prompt section, tools, and the llm listener — and NO model-visible context", () => {
		const mounted = [];
		const { ctx, sections, contexts, hooks, registeredTools, injects } = mockCtx({
			llmFiber: { on: (event, fn) => mounted.push([event, fn]), off: () => {}, effect: () => {} },
		});
		applyContextTrim(ctx, config);
		assert.equal(sections.length, 1);
		assert.equal(sections[0].name, "switchman:trim");
		assert.equal(sections[0].text(), TRIM_PROTOCOL_TEXT);
		// Model-invisibility invariant (docs/ladder-fold.md): no context
		// registration — water levels and progress numbers never reach the
		// model; the human reads decisions.log and the client badge.
		assert.equal(contexts.length, 0);
		assert.equal(typeof hooks["agent/status"], "function");
		assert.ok(registeredTools.some((t) => t.name === "ctx_trim_status"));
		assert.ok(registeredTools.some((t) => t.name === "ctx_trim_fold"));
		assert.ok(registeredTools.some((t) => t.name === "ctx_trim_fold"));
		// Register-level shape (installed-host contract): bare tools.register runs
		// no defineTool DSL compilation and rejects definitions without an output
		// block — a missing block silently killed both trim tools everywhere.
		for (const def of registeredTools.filter((t) => t.name.startsWith("ctx_trim_"))) {
			assert.equal(def.output?.schema?.type, "string", `${def.name} must declare output.schema`);
			assert.equal(typeof def.output?.render, "function", `${def.name} must declare output.render`);
			assert.deepEqual(def.output.render({}, "ok"), [{ type: "text", text: "ok" }]);
		}
		assert.deepEqual(injects[0].deps, ["llm"]);
		assert.equal(mounted.length, 1);
		assert.equal(mounted[0][0], "llm/stream");
	});

	test("listener folds the view in place and ALWAYS calls next(); usage sampled", async () => {
		let listener = null;
		const fiber = { on: (event, fn) => { listener = fn; }, off: () => {}, effect: () => {} };
		const { ctx } = mockCtx({ llmFiber: fiber });
		const handle = applyContextTrim(ctx, config);
		assert.notEqual(listener, null);

		async function* innerStream() {
			yield { type: "finish", usage: { input_tokens: 4321 } };
		}
		let called = false;
		const next = () => {
			called = true;
			return innerStream();
		};

		// First call: prime the capture (fold ledger still empty).
		const messages = makeMessages(20);
		const result = listener({ sessionId: "sess-live", messages, provider: "p", model: "m" }, next);
		assert.equal(called, true, "next must be called on the very first request");
		for await (const chunk of result) void chunk;
		const capture = handle.captures.get("sess-live");
		assert.notEqual(capture, undefined);

		// Commit a fold (as the idle hook would).
		const commit = handle.store.commitFold("sess-live", blockFor(capture.messages, 0, 9, "committed fold"), refPositions(capture.messages));
		assert.equal(commit.ok, true);

		// Second call: the view replaces the folded range IN PLACE.
		const request2 = { sessionId: "sess-live", messages: makeMessages(20), provider: "p", model: "m" };
		called = false;
		const result2 = listener(request2, next);
		assert.equal(called, true);
		assert.equal(request2.messages.length, 11); // 10 folded → 1 synthetic + 10 tail
		assert.match(request2.messages[0].content[0].text, /\[SWITCHMAN:TRIM\] committed fold/u);
		for await (const chunk of result2) void chunk;
		assert.equal(handle.metrics.of("sess-live").lastInputTokens, 4321);
	});

	test("failing view build still calls next() (fail-open)", () => {
		let listener = null;
		const fiber = { on: (event, fn) => { listener = fn; }, off: () => {}, effect: () => {} };
		const { ctx } = mockCtx({ llmFiber: fiber });
		applyContextTrim(ctx, config);
		const request = { sessionId: "sess-x", messages: "not-an-array", provider: "p", model: "m" };
		let called = false;
		const result = listener(request, () => {
			called = true;
			return "passthrough";
		});
		assert.equal(called, true);
		assert.equal(result, "passthrough");
	});

	test("idle hook runs a full mechanical emergency fold (no model call)", async () => {
		let listener = null;
		const fiber = { on: (event, fn) => { listener = fn; }, off: () => {}, effect: () => {} };
		const { ctx } = mockCtx({ llmFiber: fiber });
		// llm service: window resolves to 100k; prepareCall explodes — the
		// emergency path must never need it (mechanical), pressure/growth
		// paths just skip their fold on failure.
		ctx.get = () => ({
			resolveModelInfo: async () => ({ context: { contextWindow: 100_000 } }),
			prepareCall: async () => {
				throw new Error("model unavailable");
			},
		});
		const stateDir = mkdtempSync(join(tmpdir(), "trim-asm-"));
		const handle = applyContextTrim(ctx, { ...config, trimEmergencyPercent: 51, trimStateDir: stateDir });

		// Prime the capture at ~60% of the 100k window (60 × ~1000 tokens).
		const heavy = makeMessages(60, 11);
		for (const m of heavy) m.content[0].text = "H".repeat(4_000); // chars/4 ≈ 1000 tokens each
		listener({ sessionId: "sess-heavy", messages: heavy, provider: "p", model: "m" }, () => null);
		// The stream path now fires its own throttled fallback check — drain it.
		await new Promise((resolve) => setImmediate(() => setImmediate(resolve)));

		// Fire the idle hook (same entry the agent/status listener uses). The
		// fold already committed on the stream path; this run hits the cooldown.
		await handle.maybeFold("sess-heavy");
		const ledger = handle.store.ledgerOf("sess-heavy");
		assert.equal(ledger.blocks.length, 1);
		assert.equal(ledger.blocks[0].kind, "mechanical");
		assert.match(ledger.blocks[0].summary, /Mechanical fold/u);

		// Second idle run: cooldown blocks an immediate second emergency fold.
		await handle.maybeFold("sess-heavy");
		assert.equal(handle.store.ledgerOf("sess-heavy").blocks.length, 1);

		// And the committed fold actually reshapes the next request view.
		const request = { sessionId: "sess-heavy", messages: makeMessages(60, 11), provider: "p", model: "m" };
		for (const m of request.messages) m.content[0].text = "H".repeat(4_000);
		let called = false;
		async function* empty() {}
		const result = listener(request, () => {
			called = true;
			return empty();
		});
		assert.equal(called, true);
		assert.ok(request.messages.length < 60); // folded view applied in place
		for await (const chunk of result) void chunk;
	});

	function createDeferredForTrimTest() {
		let resolve;
		const promise = new Promise((done) => { resolve = done; });
		return { promise, resolve };
	}

	function seedFoldCaptureForTest(handle, sessionId, viewTokens, seed = 0) {
		handle.captures.set(sessionId, {
			messages: makeMessages(20, seed),
			model: { provider: "p", model: "m" },
			viewTokens,
			at: Date.now(),
		});
	}

	function decisionLogForTest(stateDir) {
		return readFileSync(join(stateDir, "decisions.log"), "utf8");
	}

	test("watchdog releases a hung fold cycle and records cycle-stuck", async (t) => {
		t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1_000_000_000 });
		let summaryStarted = false;
		let markStarted;
		const started = new Promise((resolve) => { markStarted = resolve; });
		let releaseSummary;
		const summary = new Promise((resolve) => { releaseSummary = resolve; });
		const fiber = { on: () => {}, off: () => {}, effect: () => {} };
		const { ctx } = mockCtx({ llmFiber: fiber });
		ctx.get = () => ({
			resolveModelInfo: async () => ({ context: { contextWindow: 100_000 } }),
			prepareCall: async () => ({
				config: {},
				stream: async function* () {
					summaryStarted = true;
					markStarted();
					yield { type: "text-delta", text: await summary };
					yield { type: "finish", reason: { kind: "stop" } };
				},
			}),
		});
		const sessionId = "sess-watchdog";
		const stateDir = mkdtempSync(join(tmpdir(), "trim-watchdog-"));
		const handle = applyContextTrim(ctx, {
			...config,
			trimStateDir: stateDir,
			trimPressurePercent: 30,
			trimEmergencyPercent: 99,
			trimSideModel: { provider: "p", model: "m" },
		});
		seedFoldCaptureForTest(handle, sessionId, 80_000);
		let cycle;
		try {
			cycle = handle.maybeFold(sessionId, "watchdog-test");
			for (let i = 0; i < 30 && !summaryStarted; i++) await Promise.resolve();
			assert.equal(summaryStarted, true, "the fold must be parked in its summarize stream");
			await started;
			assert.ok(handle.inFlight.has(sessionId));

			t.mock.timers.tick(300_001);
			assert.equal(handle.inFlight.has(sessionId), false, "watchdog releases the session lock");
			assert.match(decisionLogForTest(stateDir), /session=sess-watchdog via=watchdog-test outcome=cycle-stuck/u);
		} finally {
			releaseSummary?.("late summary");
			if (cycle !== undefined) await cycle;
			rmSync(stateDir, { recursive: true, force: true });
		}
	});

	test("watchdog-superseded cycles cannot commit, delete a retry token, or alter failure backoff", async (t) => {
		t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1_000_000_000 });
		const pendingSummaries = Array.from({ length: 4 }, () => createDeferredForTrimTest());
		const streamStarted = Array.from({ length: 4 }, () => createDeferredForTrimTest());
		let prepareCalls = 0;
		const fiber = { on: () => {}, off: () => {}, effect: () => {} };
		const { ctx } = mockCtx({ llmFiber: fiber });
		ctx.get = () => ({
			resolveModelInfo: async () => ({ context: { contextWindow: 100_000 } }),
			prepareCall: async () => {
				const callIndex = prepareCalls++;
				return {
					config: {},
					stream: async function* () {
						streamStarted[callIndex].resolve();
						if (callIndex === 0) {
							yield { type: "finish", reason: { kind: "error", failure: { message: "initial failure" } } };
							return;
						}
						const text = await pendingSummaries[callIndex].promise;
						if (text === null) {
							yield { type: "finish", reason: { kind: "error", failure: { message: "retry failed" } } };
							return;
						}
						yield { type: "text-delta", text };
						yield { type: "finish", reason: { kind: "stop" } };
					},
				};
			},
		});
		const sessionId = "sess-superseded";
		const stateDir = mkdtempSync(join(tmpdir(), "trim-superseded-"));
		const handle = applyContextTrim(ctx, {
			...config,
			trimStateDir: stateDir,
			trimGrowthTokens: 1,
			trimIncrementTokens: 1,
			trimPressurePercent: 99,
			trimEmergencyPercent: 99,
			trimSideModel: { provider: "p", model: "m" },
		});
		seedFoldCaptureForTest(handle, sessionId, 80_000, 3);
		let cycleA;
		let cycleB;
		let cycleC;
		try {
			const initialFailure = handle.maybeFold(sessionId, "initial-failure");
			await initialFailure;
			assert.equal(prepareCalls, 1, "initial failure establishes the first backoff rung");
			assert.match(decisionLogForTest(stateDir), /outcome=summary-unavailable/u);

			t.mock.timers.tick(60_001);
			cycleA = handle.maybeFold(sessionId, "cycle-a");
			for (let i = 0; i < 30 && prepareCalls < 2; i++) await Promise.resolve();
			assert.equal(prepareCalls, 2, "cycle A enters its summarize call after backoff expires");
			await streamStarted[1].promise;
			const tokenA = handle.inFlight.get(sessionId);
			assert.ok(tokenA);

			t.mock.timers.tick(300_001);
			assert.equal(handle.inFlight.has(sessionId), false);
			assert.match(decisionLogForTest(stateDir), /session=sess-superseded via=cycle-a outcome=cycle-stuck/u);

			cycleB = handle.maybeFold(sessionId, "cycle-b");
			for (let i = 0; i < 30 && prepareCalls < 3; i++) await Promise.resolve();
			assert.equal(prepareCalls, 3, "cycle B acquires the released session");
			await streamStarted[2].promise;
			const tokenB = handle.inFlight.get(sessionId);
			assert.ok(tokenB);
			assert.notEqual(tokenB, tokenA, "retry owns a fresh generation token");

			const blocksBeforeAResolves = handle.store.ledgerOf(sessionId).blocks.length;
			pendingSummaries[1].resolve("late cycle A summary");
			await cycleA;
			assert.match(decisionLogForTest(stateDir), /session=sess-superseded outcome=superseded/u);
			assert.equal(handle.store.ledgerOf(sessionId).blocks.length, blocksBeforeAResolves, "superseded A must not commit a fold");
			assert.equal(handle.inFlight.get(sessionId), tokenB, "A's finally must preserve B's token");

			pendingSummaries[2].resolve(null);
			await cycleB;
			assert.match(decisionLogForTest(stateDir), /session=sess-superseded outcome=summary-unavailable/u);
			const callsBeforeProbe = prepareCalls;
			t.mock.timers.tick(90_001);
			const backoffProbe = handle.maybeFold(sessionId, "backoff-probe");
			for (let i = 0; i < 30 && prepareCalls === callsBeforeProbe; i++) await Promise.resolve();
			if (prepareCalls > callsBeforeProbe) {
				pendingSummaries[3].resolve("cleanup unexpected retry");
				await backoffProbe;
			}
			assert.equal(prepareCalls, callsBeforeProbe, "superseded A must not clear B's 120s failure backoff");

			t.mock.timers.tick(30_001);
			const callsBeforeRetry = prepareCalls;
			cycleC = handle.maybeFold(sessionId, "backoff-expired");
			for (let i = 0; i < 30 && prepareCalls === callsBeforeRetry; i++) await Promise.resolve();
			assert.equal(prepareCalls, callsBeforeRetry + 1, "superseded A must not add another failure rung");
			await streamStarted[3].promise;
			pendingSummaries[3].resolve("retry after expected backoff");
			await cycleC;
		} finally {
			for (const pending of pendingSummaries) pending.resolve("test cleanup");
			for (const cycle of [cycleA, cycleB, cycleC]) if (cycle !== undefined) await cycle;
			rmSync(stateDir, { recursive: true, force: true });
		}
	});

	test("window resolution uses provider/model strings and logs the resolved context window", async () => {
		const calls = [];
		const fiber = { on: () => {}, off: () => {}, effect: () => {} };
		const { ctx } = mockCtx({ llmFiber: fiber });
		ctx.get = () => ({
			resolveModelInfo: async (...args) => {
				calls.push(args);
				return { context: { contextWindow: 64_000 } };
			},
		});
		const sessionId = "sess-window-resolved";
		const stateDir = mkdtempSync(join(tmpdir(), "trim-window-ok-"));
		const handle = applyContextTrim(ctx, { ...config, trimStateDir: stateDir });
		seedFoldCaptureForTest(handle, sessionId, 61_000);
		try {
			await handle.maybeFold(sessionId, "window-test");
			assert.ok(calls.some((args) => args.length === 2 && args[0] === "p" && args[1] === "m"), "window lookup receives provider and model as separate strings");
			assert.match(decisionLogForTest(stateDir), /session=sess-window-resolved .*action=emergency .*window=64000/u);
			assert.equal(handle.store.ledgerOf(sessionId).blocks.length, 1);
		} finally {
			rmSync(stateDir, { recursive: true, force: true });
		}
	});

	test("failed window resolution falls back to the cap and emits a failure row", async () => {
		const calls = [];
		const fiber = { on: () => {}, off: () => {}, effect: () => {} };
		const { ctx } = mockCtx({ llmFiber: fiber });
		ctx.get = () => ({
			resolveModelInfo: async (...args) => {
				calls.push(args);
				throw new Error("provider lookup unavailable");
			},
		});
		const sessionId = "sess-window-failed";
		const stateDir = mkdtempSync(join(tmpdir(), "trim-window-fail-"));
		const handle = applyContextTrim(ctx, { ...config, trimStateDir: stateDir });
		seedFoldCaptureForTest(handle, sessionId, 195_000);
		try {
			await handle.maybeFold(sessionId, "window-failure-test");
			assert.deepEqual(calls, [["p", "m"]]);
			const decisions = decisionLogForTest(stateDir);
			assert.match(decisions, /window-resolve-failed key=p\/m why=provider lookup unavailable/u);
			assert.match(decisions, /session=sess-window-failed .*action=emergency .*window=200000/u);
			assert.equal(handle.store.ledgerOf(sessionId).blocks.length, 1);
		} finally {
			rmSync(stateDir, { recursive: true, force: true });
		}
	});

	test("agent/status with OBJECT payload.agent fires the emergency fold (B2)", async () => {
		let listener = null;
		const fiber = { on: (event, fn) => { listener = fn; }, off: () => {}, effect: () => {} };
		const { ctx, hooks } = mockCtx({ llmFiber: fiber });
		ctx.get = () => ({
			resolveModelInfo: async () => ({ context: { contextWindow: 100_000 } }),
			prepareCall: async () => {
				throw new Error("model unavailable");
			},
		});
		const stateDir = mkdtempSync(join(tmpdir(), "trim-asm-obj-"));
		const handle = applyContextTrim(ctx, { ...config, trimEmergencyPercent: 51, trimStateDir: stateDir });
		const heavy = makeMessages(60, 12);
		for (const m of heavy) m.content[0].text = "H".repeat(4_000);
		listener({ sessionId: "sess-obj", messages: heavy, provider: "p", model: "m" }, () => null);
		// Production payload shape: payload.agent is the agent OBJECT.
		hooks["agent/status"]({ status: "idle", agent: { session: { id: "sess-obj" } } });
		for (let i = 0; i < 200 && handle.store.ledgerOf("sess-obj").blocks.length === 0; i++) {
			await new Promise((resolve) => setTimeout(resolve, 10));
		}
		assert.equal(handle.store.ledgerOf("sess-obj").blocks.length, 1, "auto fold must fire from the object payload");
	});

	test("capture stays RAW: a second fold still applies after the first (B1)", async () => {
		let listener = null;
		const fiber = { on: (event, fn) => { listener = fn; }, off: () => {}, effect: () => {} };
		const { ctx, registeredTools, setSessionId } = mockCtx({ llmFiber: fiber });
		const stateDir = mkdtempSync(join(tmpdir(), "trim-asm-raw-"));
		const handle = applyContextTrim(ctx, { ...config, trimStateDir: stateDir });
		setSessionId("sess-raw");
		async function* empty() {}
		const send = () => {
			const messages = [];
			for (let i = 0; i < 30; i++) messages.push({ role: i % 2 === 0 ? "user" : "assistant", content: [{ type: "text", text: `raw ${i} ${"y".repeat(80)}` }] });
			const request = { sessionId: "sess-raw", messages, provider: "p", model: "m" };
			listener(request, () => empty());
			return request;
		};
		send(); // prime the capture
		const foldTool = registeredTools.find((t) => t.name === "ctx_trim_fold");
		const cap1 = handle.captures.get("sess-raw").messages;
		const first = await foldTool.execute({ firstId: refOf(cap1[0], 0), lastId: refOf(cap1[9], 9), count: 10, summary: "first fold" });
		assert.match(first, /Folded 10 messages/u);
		// Host fact: every llm/stream call rebuilds a FRESH raw array.
		const second = send();
		assert.equal(second.messages.length, 21, "fold #1 must apply to the outbound view");
		const cap2 = handle.captures.get("sess-raw").messages;
		assert.equal(cap2.length, 30, "capture must stay RAW (not the folded view)");
		const secondFold = await foldTool.execute({ firstId: refOf(cap2[10], 10), lastId: refOf(cap2[19], 19), count: 10, summary: "second fold" });
		assert.match(secondFold, /Folded 10 messages/u);
		const third = send();
		assert.equal(third.messages.length, 12, "both folds apply: 30 - 20 + 2 synthetics");
	});

	test("ctx_trim_fold rejects a range that splits a tool pair (M2)", async () => {
		let listener = null;
		const fiber = { on: (event, fn) => { listener = fn; }, off: () => {}, effect: () => {} };
		const { ctx, registeredTools, setSessionId } = mockCtx({ llmFiber: fiber });
		const stateDir = mkdtempSync(join(tmpdir(), "trim-asm-pair-"));
		const handle = applyContextTrim(ctx, { ...config, trimStateDir: stateDir });
		setSessionId("sess-pair");
		const messages = [
			{ role: "user", content: "q" },
			{ id: "a-1", role: "assistant", content: "t", tool_calls: [{ id: "c-1", function: { name: "read", arguments: "{}" } }] },
			{ id: "t-1", role: "tool", tool_call_id: "c-1", content: "out" },
			{ role: "user", content: "next" },
			{ role: "assistant", content: "a" },
		];
		for (let i = 0; i < 6; i++) messages.push({ role: "user", content: `filler ${i}` });
		listener({ sessionId: "sess-pair", messages, provider: "p", model: "m" }, () => null);
		const foldTool = registeredTools.find((t) => t.name === "ctx_trim_fold");
		const cap = handle.captures.get("sess-pair").messages;
		const rejected = await foldTool.execute({ firstId: refOf(cap[0], 0), lastId: refOf(cap[1], 1), count: 2, summary: "bad split" });
		assert.match(rejected, /splits a tool-call pair/u);
		assert.equal(handle.store.ledgerOf("sess-pair").blocks.length, 0);
		// Defense in depth: buildView also refuses to apply such a block.
		const ledger = emptyLedger("sess-pair-view");
		ledger.blocks.push({ refRange: { firstId: refOf(cap[0], 0), lastId: refOf(cap[1], 1) }, count: 2, approxTokens: 4, summary: "bad", kind: "summary", tier: "model" });
		assert.equal(buildView(cap, ledger, { protectedTail: 0 }).applied, 0);
	});

	test("ctx_trim_fold accepts the m-prefixed refs ctx_trim_status displays (model contract)", async () => {
		let listener = null;
		const fiber = { on: (event, fn) => { listener = fn; }, off: () => {}, effect: () => {} };
		const { ctx, registeredTools, setSessionId } = mockCtx({ llmFiber: fiber });
		const stateDir = mkdtempSync(join(tmpdir(), "trim-asm-mprefix-"));
		try {
			const handle = applyContextTrim(ctx, { ...config, trimStateDir: stateDir });
			setSessionId("sess-mprefix");
			const messages = [
				{ role: "user", content: "task" },
				{ role: "assistant", content: "a" },
			];
			for (let i = 0; i < 14; i++) messages.push({ role: "user", content: `filler ${i}` });
			listener({ sessionId: "sess-mprefix", messages, provider: "p", model: "m" }, () => null);
			const foldTool = registeredTools.find((t) => t.name === "ctx_trim_fold");
			const cap = handle.captures.get("sess-mprefix").messages;
			// ctx_trim_status prints "[m" + refOf(...) and tells the model to pass that form; the
			// lookup map is keyed by the raw ref, so only the m-prefixed form the model can copy
			// must resolve (2026-11-15 live PTC finding: every model fold failed with "Refs not found").
			const folded = await foldTool.execute({ firstId: "m" + refOf(cap[0], 0), lastId: "m" + refOf(cap[3], 3), count: 4, summary: "m-prefix fold" });
			assert.match(folded, /Folded 4 messages/u, "the m-prefixed display form must resolve");
			assert.equal(handle.store.ledgerOf("sess-mprefix").blocks.length, 1);
			// Raw (unprefixed) refs keep working — the mechanical paths pass them directly.
			// Same capture, next range: cap[4..7] stays inside the tail bound (16 msgs, tail 6).
			const again = await foldTool.execute({ firstId: refOf(cap[4], 4), lastId: refOf(cap[7], 7), count: 4, summary: "raw form still works" });
			assert.match(again, /Folded 4 messages/u, "raw refs keep resolving (mechanical paths pass them directly)");
		} finally {
			rmSync(stateDir, { recursive: true, force: true });
		}
	});
	test("ctx_trim_fold rejects a range covering a previous fold summary (acp_summary_*)", async () => {
		let listener = null;
		const fiber = { on: (event, fn) => { listener = fn; }, off: () => {}, effect: () => {} };
		const { ctx, registeredTools, setSessionId } = mockCtx({ llmFiber: fiber });
		const stateDir = mkdtempSync(join(tmpdir(), "trim-asm-sumguard-"));
		const handle = applyContextTrim(ctx, { ...config, trimStateDir: stateDir });
		setSessionId("sess-sumguard");
		const messages = [
			{ role: "user", content: "task" },
			{ id: "acp_summary_b1", role: "user", content: "[SWITCHMAN:TRIM] earlier fold summary" },
			{ role: "user", content: "q" },
			{ role: "assistant", content: "a" },
		];
		for (let i = 0; i < 8; i++) messages.push({ role: "user", content: `filler ${i}` });
		listener({ sessionId: "sess-sumguard", messages, provider: "p", model: "m" }, () => null);
		const foldTool = registeredTools.find((t) => t.name === "ctx_trim_fold");
		const cap = handle.captures.get("sess-sumguard").messages;
		// Span [0..2] covers the summary node at index 1 → hard reject, no block.
		const rejected = await foldTool.execute({ firstId: refOf(cap[0], 0), lastId: refOf(cap[2], 2), count: 3, summary: "covers summary" });
		assert.match(rejected, /acp_summary_/u);
		assert.equal(handle.store.ledgerOf("sess-sumguard").blocks.length, 0);
		// The guard is precise: the same span minus the summary node commits.
		const clean = await foldTool.execute({ firstId: refOf(cap[2], 2), lastId: refOf(cap[3], 3), count: 2, summary: "clean range" });
		assert.match(clean, /Folded 2 messages/u);
		assert.equal(handle.store.ledgerOf("sess-sumguard").blocks.length, 1);
	});
	test("host-compaction epoch boundary re-anchors the growth baseline once per epoch", async () => {
		let listener = null;
		const fiber = { on: (e, fn) => { listener = fn; }, off: () => {}, effect: () => {} };
		const { ctx } = mockCtx({ llmFiber: fiber });
		const handle = applyContextTrim(ctx, config);
		const finish = async function* () { yield { type: "finish", usage: { input_tokens: 10 } }; };
		const r1 = listener({ sessionId: "sess-epoch", messages: makeMessages(20), provider: "p", model: "m" }, finish);
		for await (const c of r1) void c;
		const capture = handle.captures.get("sess-epoch");
		assert.equal(handle.store.commitFold("sess-epoch", blockFor(capture.messages, 0, 9, "epoch fold"), refPositions(capture.messages)).ok, true);
		handle.store.recordFoldBaseline("sess-epoch", 91_500, 9_136);
		// Host compaction replaced history: every block fails to locate → reset once.
		const r2 = listener({ sessionId: "sess-epoch", messages: makeMessages(20, 7), provider: "p", model: "m" }, finish);
		for await (const c of r2) void c;
		const ledger = handle.store.ledgerOf("sess-epoch");
		assert.notEqual(ledger.lastFoldViewTokens, 91_500);
		assert.equal(ledger.lastFoldLowTokens, ledger.lastFoldViewTokens);
		// Flag consumed: a second stale dispatch in the same epoch does NOT reset again.
		const r3 = listener({ sessionId: "sess-epoch", messages: makeMessages(20, 11), provider: "p", model: "m" }, finish);
		for await (const c of r3) void c;
		assert.equal(handle.store.ledgerOf("sess-epoch").lastFoldViewTokens, ledger.lastFoldViewTokens);
	});

	test("epoch reset is suppressed while a fold cycle is in flight (span self-dispatch)", async () => {
		let listener = null;
		const fiber = { on: (e, fn) => { listener = fn; }, off: () => {}, effect: () => {} };
		const { ctx } = mockCtx({ llmFiber: fiber });
		const handle = applyContextTrim(ctx, config);
		const finish = async function* () { yield { type: "finish", usage: { input_tokens: 10 } }; };
		const r1 = listener({ sessionId: "sess-flight", messages: makeMessages(20), provider: "p", model: "m" }, finish);
		for await (const c of r1) void c;
		const capture = handle.captures.get("sess-flight");
		assert.equal(handle.store.commitFold("sess-flight", blockFor(capture.messages, 0, 9, "flight fold"), refPositions(capture.messages)).ok, true);
		handle.store.recordFoldBaseline("sess-flight", 91_500, 9_136);
		// The cycle's own span dispatch presents a subset array — refs all fail.
		handle.inFlight.set("sess-flight", {}); // generation token, as maybeFold stores it
		const r2 = listener({ sessionId: "sess-flight", messages: makeMessages(20, 7), provider: "p", model: "m" }, finish);
		for await (const c of r2) void c;
		assert.equal(handle.store.ledgerOf("sess-flight").lastFoldViewTokens, 91_500);
		assert.equal(handle.store.ledgerOf("sess-flight").lastFoldLowTokens, 9_136);
		// Suppression must not consume the epoch flag: a real epoch still resets.
		handle.inFlight.delete("sess-flight");
		const r3 = listener({ sessionId: "sess-flight", messages: makeMessages(20, 7), provider: "p", model: "m" }, finish);
		for await (const c of r3) void c;
		const ledger = handle.store.ledgerOf("sess-flight");
		assert.notEqual(ledger.lastFoldViewTokens, 91_500);
		assert.equal(ledger.lastFoldLowTokens, ledger.lastFoldViewTokens);
	});
});

describe("regression: duplicate refs (identical content)", () => {
	test("commitFold and buildView resolve count-anchored under duplicate refs", () => {
		const dir = mkdtempSync(join(tmpdir(), "trim-dup-"));
		try {
			const store = createStore({ stateDir: join(dir, "trim") });
			// 60 identical-content messages — every same-role ref collides.
			const messages = [];
			for (let i = 0; i < 60; i++) messages.push({ role: i % 2 === 0 ? "user" : "assistant", content: [{ type: "text", text: "H".repeat(4_000) }] });
			const positions = refPositions(messages);
			const block = { refRange: { firstId: refOf(messages[0], 0), lastId: refOf(messages[3], 3) }, count: 4, approxTokens: 4_000, summary: "dup fold", kind: "mechanical", tier: "emergency" };
			const commit = store.commitFold("sess-dup", block, positions);
			assert.equal(commit.ok, true, "count-anchored resolution must accept the dup-ref range");
			const view = buildView(messages, store.ledgerOf("sess-dup"), { protectedTail: 6 });
			assert.equal(view.applied, 1);
			assert.equal(view.messages.length, 60 - 4 + 1);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});

test('ledger round-trip preserves lastFoldLowTokens across reload', () => {
	const dir = mkdtempSync(join(tmpdir(), 'trim-test-'));
	const store = createStore({ stateDir: join(dir, 'trim') });
	store.recordFoldBaseline('sess-rt', 91557, 9136);
	const reloaded = createStore({ stateDir: join(dir, 'trim') }).ledgerOf('sess-rt');
	assert.equal(reloaded.lastFoldLowTokens, 9136);
	assert.equal(reloaded.lastFoldViewTokens, 91557);
});

test('summarizer: a length-finished summary is marked truncated, not silently committed (inspection S2)', async () => {
	const route = { provider: 'p', model: 'm' };
	const llmFor = (chunks) => ({
		prepareCall: async () => ({ config: {}, stream: async function* () { yield* chunks; } }),
	});
	const marked = await summarizeWithModel(llmFor([
		{ type: 'text-delta', text: 'Partial summary.' },
		{ type: 'finish', kind: 'length' },
	]), route, 'material');
	assert.ok(marked.startsWith(TRUNCATED_SUMMARY_MARK), 'length finish must carry the truncation mark');
	assert.ok(marked.includes('Partial summary.'), 'the partial text survives under the mark');
	const clean = await summarizeWithModel(llmFor([
		{ type: 'text-delta', text: 'Full summary.' },
		{ type: 'finish' },
	]), route, 'material');
	assert.equal(clean, 'Full summary.', 'a normal finish must stay unmarked');
	const stillNull = await summarizeWithModel(llmFor([
		{ type: 'text-delta', text: '   ' },
		{ type: 'finish', kind: 'length' },
	]), route, 'material');
	assert.equal(stillNull, null, 'empty output stays a failure regardless of finish kind');
});

test('summarizer: DSH-shaped max-tokens finish marks truncation; aborted finish fails closed', async () => {
	const route = { provider: 'p', model: 'm' };
	const llmFor = (chunks) => ({
		prepareCall: async () => ({ config: {}, stream: async function* () { yield* chunks; } }),
	});
	// Real adapters never emit a top-level kind: finish rides as
	// { type:'finish', reason:{kind} } with kind 'max-tokens' for cutoffs.
	const marked = await summarizeWithModel(llmFor([
		{ type: 'text-delta', text: 'Cut summary.' },
		{ type: 'finish', reason: { kind: 'max-tokens' } },
	]), route, 'material');
	assert.ok(marked.startsWith(TRUNCATED_SUMMARY_MARK), 'max-tokens finish must carry the truncation mark');
	const clean = await summarizeWithModel(llmFor([
		{ type: 'text-delta', text: 'Full summary.' },
		{ type: 'finish', reason: { kind: 'stop' } },
	]), route, 'material');
	assert.equal(clean, 'Full summary.', 'a reason.kind stop must stay unmarked');
	const aborted = await summarizeWithModel(llmFor([
		{ type: 'text-delta', text: 'Died mid-stream.' },
		{ type: 'finish', reason: { kind: 'aborted', failure: { message: 'disposed' } } },
	]), route, 'material');
	assert.equal(aborted, null, 'an aborted finish is a failure, never a summary');
});

test('summarizer: a terminal error finish surfaces the adapter failure detail in onFail', async () => {
	let seen = null;
	const llm = { prepareCall: async () => ({ config: {}, stream: async function* () {
		yield { type: 'finish', reason: { kind: 'error', failure: { message: 'upstream 1005 exceed quota limit', code: 'QUOTA', status: 200 } } };
	} }) };
	const out = await summarizeWithModel(llm, { provider: 'p', model: 'm' }, 'material', { onFail: (why) => { seen = why; } });
	assert.equal(out, null, 'an error finish is never a summary');
	assert.match(seen, /^stream-error \(upstream 1005 exceed quota limit\)$/u, 'the failure message rides the why string');
	// code-only failures still carry something; whitespace/newlines collapse
	let seen2 = null;
	const llm2 = { prepareCall: async () => ({ config: {}, stream: async function* () {
		yield { type: 'finish', kind: 'error', failure: { message: 'line1\nline2   spaced', code: 'X' } };
	} }) };
	await summarizeWithModel(llm2, { provider: 'p', model: 'm' }, 'material', { onFail: (why) => { seen2 = why; } });
	assert.equal(seen2, 'stream-error (line1 line2 spaced)', 'top-level failure shape also read, whitespace collapsed');
	// no failure object -> bare finishKind, unchanged
	let seen3 = null;
	const llm3 = { prepareCall: async () => ({ config: {}, stream: async function* () { yield { type: 'finish', kind: 'error' }; } }) };
	await summarizeWithModel(llm3, { provider: 'p', model: 'm' }, 'material', { onFail: (why) => { seen3 = why; } });
	assert.equal(seen3, 'stream-error', 'missing failure detail keeps the bare why');
});

describe("assembly: advisory nudge (advisory-mode pressure speak)", () => {
	/** Minimal session surface used by the advisory nudge tests. */
	function makeFakeSession(id, { surface = true } = {}) {
		const session = {
			id,
			seq: 0,
			events: [],
			surface: { nodes: [] },
			append(type, data, opts) {
				const event = { type, data, seq: this.seq++, ...(opts === undefined ? {} : { opts }) };
				this.events[event.seq] = event;
				const nodes = Array.isArray(this.surface?.nodes) ? this.surface.nodes : null;
				const op = opts?.surfaceOp;
				if (nodes !== null && op?.op === "replace") {
					// Collapse the covered span to the replacement node, like the host.
					const from = nodes.indexOf(op.startSeq);
					const to = nodes.indexOf(op.endSeq);
					if (from !== -1 && to !== -1 && to >= from) nodes.splice(from, to - from + 1, event.seq);
					else nodes.push(event.seq);
				} else if (nodes !== null && (type === "user/message" || type === "tool/result")) {
					nodes.push(event.seq);
				}
				// A bare compaction/prune intentionally does NOT touch nodes: the
				// real surface only moves via surfaceOp. Emulating removal here once
				// masked the per-step nudge re-prune churn (2026-11-14).
				return event;
			},
			eventAt(seq) { return this.events[seq]; },
		};
		if (!surface) delete session.surface;
		return session;
	}

	const nudgeSessionsByListener = new WeakMap();

	/** Local mock ctx copy (the assembly factory above is describe-scoped). */
	function nudgeCtx({ llmService = null } = {}) {
		const sessions = new Map();
		const hooks = new Proxy({}, {
			set(target, key, value) {
				target[key] = value;
				if (key === "llm/stream" && typeof value === "function") nudgeSessionsByListener.set(value, sessions);
				return true;
			},
		});
		const ctx = {
			log: { warn: () => {} },
			agents: {
				currentInitiator: () => ({ session: { id: "" } }),
				get: (id) => sessions.get(id) ? { session: sessions.get(id) } : undefined,
			},
			systemPrompt: { section: () => {}, context: () => {} },
			on: (event, handler) => { hooks[event] = handler; },
			tools: { register: () => {} },
			get: () => llmService,
			inject(deps, body) {
				if (deps.includes("llm")) body({ on: (event, fn) => { hooks[event] = fn; }, off: () => {}, effect: () => {} });
			},
		};
		return { ctx, hooks, sessions };
	}




	const HEAD_TEXT = "You are a helpful assistant.";
	function nudgeConfig() {
		return {
			trimEnabled: true,
			trimMode: "advisory",
			trimGrowthTokens: 22_500,
			trimIncrementTokens: 50_000,
			trimPressurePercent: 75,
			trimEmergencyPercent: 95,
		trimAdvisoryPercent: 65,
		trimAdvisoryCriticalPercent: 95,
		trimCriticalRelief: false, // pure-nudge tests: relief off
			trimProtectedTail: 6,
			trimMaxFoldsPerHour: 6,
			trimSideModel: { provider: "", model: "" },
			trimStateDir: mkdtempSync(join(tmpdir(), "trim-nudge-")),
		};
	}
	function dispatchMessages() {
		return [{ role: "system", content: [{ type: "text", text: HEAD_TEXT }] }, ...makeMessages(20)];
	}
	async function dispatch(listener, sessionId, usageInput) {
		const sessions = nudgeSessionsByListener.get(listener);
		if (sessions && !sessions.has(sessionId)) sessions.set(sessionId, makeFakeSession(sessionId));
		const request = { sessionId, messages: dispatchMessages(), provider: "p", model: "m" };
		async function* innerStream() {
			yield { type: "finish", usage: { input_tokens: usageInput } };
		}
		const result = listener(request, () => innerStream());
		for await (const chunk of result) void chunk;
		return request;
	}

	function liveNudges(session) {
		if (!Array.isArray(session?.surface?.nodes)) return [];
		return session.surface.nodes.map((seq) => session.eventAt(seq)).filter((event) => {
			const message = event?.data;
			const text = Array.isArray(message?.content) ? message.content.map((part) => part?.text ?? "").join("") : String(message?.content ?? "");
			return event?.type === "user/message" && ((typeof message?.id === "string" && message.id.startsWith("trim_nudge_")) || text.startsWith("[SWITCHMAN:TRIM] Advisory nudge"));
		});
	}

	function liveNudgeTexts(session) {
		return liveNudges(session).map((event) => event.data.content?.[0]?.text ?? "");
	}

	function pruneEvents(session) {
		return session?.events?.filter((event) => event?.type === "compaction/prune") ?? [];
	}
	const nudgeRows = (cfg) => readFileSync(join(cfg.trimStateDir, "decisions.log"), "utf8").split("\n").filter((line) => line.includes("advisory-nudge pressure="));

	test("advisoryNudgeText: pure, tiered, actionable wording", () => {
		assert.equal(advisoryNudgeText(83, false), advisoryNudgeText(83, false));
		const high = advisoryNudgeText(83, false);
		assert.match(high, /\[SWITCHMAN:TRIM\] Advisory nudge/u);
		assert.match(high, /pinned to the session tail until pressure falls below the fold line/u);
		assert.match(high, /At 83% \(fold line 50%\)/u);
		assert.match(high, /ctx_trim_status/u);
		assert.match(high, /ctx_trim_fold/u);
		const critical = advisoryNudgeText(97, true);
		assert.match(critical, /CRITICAL/u);
		assert.match(critical, /97% ≥ 80%/u);
		assert.notEqual(critical, high);
		assert.notEqual(advisoryNudgeText(84, false), high, "different pressures render differently");
		assert.match(high, /FOLD FIRST/u);
		assert.match(high, /waits until pressure is back under the fold line/u);
		assert.match(critical, /FOLD FIRST/u);
		const target = '[m5]..[m12] (8 messages, ~1900 tokens) — pass firstId="m5", lastId="m12", count=8';
		const targeted = advisoryNudgeText(70, false, 50, 80, target, 0);
		assert.match(targeted, /ONE ctx_trim_fold call is enough/u, "a known target turns the nudge one-step");
		assert.match(targeted, /firstId="m5"/u);
		assert.doesNotMatch(targeted, /ctx_trim_status/u, "the two-step status round trip disappears when a target is known");
		assert.match(advisoryNudgeText(70, false, 50, 80, null, 0), /ctx_trim_status/u);
		assert.doesNotMatch(advisoryNudgeText(70, false, 50, 80, null, 0), /ONE ctx_trim_fold call is enough/u);
		const terse = advisoryNudgeText(70, false, 50, 80, target, 2);
		assert.match(terse, /repeat #3/u);
		assert.match(terse, /Recommended: /u);
		assert.equal(terse.includes("\n"), false, "the terse repeat renders as a single line");
		assert.doesNotMatch(advisoryNudgeText(70, false, 50, 80, target, 0), /repeat #/u);
		assert.match(advisoryNudgeText(97, true, 50, 80, target, 0), /ONE ctx_trim_fold call is enough/u, "critical keeps the one-step target too");
	});


	test("trimVerboseLog: off keeps decisions-only, on adds debug rows", async () => {
		const { ctx, hooks, sessions } = nudgeCtx();
		const cfg = { ...nudgeConfig(), trimAdvisoryPercent: 50, trimAdvisoryCriticalPercent: 80 };
		const handle = applyContextTrim(ctx, cfg);
		const listener = hooks["llm/stream"];
		handle.windowCache.set("p/m", { windowTokens: 100_000, at: Date.now() });
		const logRows = (sid) => readFileSync(join(cfg.trimStateDir, "decisions.log"), "utf8").split("\n").filter((line) => line.includes(sid));
		const sid = "sess-verbose-off";
		try {
			// Below-line dispatches only log a view-applied row when OFF; no debug rows.
			await dispatch(listener, sid, 30_000);
			await dispatch(listener, sid, 31_000);
			assert.equal(logRows(sid).filter((line) => line.includes(" debug ")).length, 0, "no debug rows when the switch is off (default)");
			assert.ok(logRows(sid).some((line) => line.includes("view-applied")), "key rows still logged when off");
		} finally {
			rmSync(cfg.trimStateDir, { recursive: true, force: true });
		}
		// Same shape with the switch ON: the fold-span / nudge gates name themselves.
		const ctx2 = nudgeCtx();
		const cfgOn2 = { ...nudgeConfig(), trimAdvisoryPercent: 50, trimAdvisoryCriticalPercent: 80, trimVerboseLog: true };
		const handle2 = applyContextTrim(ctx2.ctx, cfgOn2);
		const listener2 = ctx2.hooks["llm/stream"];
		handle2.windowCache.set("p/m", { windowTokens: 100_000, at: Date.now() });
		const sid2 = "sess-verbose-on";
		try {
			await dispatch(listener2, sid2, 55_000); // wire lands delayed-once: first dispatch only primes it
			await dispatch(listener2, sid2, 56_000); // now mass=55% ≥ 50% → speak in the HIGH band (prior set)
			await dispatch(listener2, sid2, 57_000); // same high band inside the repeat window → the throttle gate, debug-visible when ON
			const rows = readFileSync(join(cfgOn2.trimStateDir, "decisions.log"), "utf8").split("\n").filter((line) => line.includes(sid2));
			assert.ok(rows.some((line) => line.includes(" debug ") && line.includes("nudge throttle")), "verbose mode logs the nudge throttle gate as a debug row");
			assert.ok(rows.some((line) => line.includes("advisory-nudge pressure=")), "the key nudge row still lands");
			assert.ok(rows.every((line) => !line.includes(" debug ") || line.includes(" debug nudge ") || line.includes(" debug relief ") || line.includes(" debug cycle ") || line.includes("debug session=")), "debug rows carry the debug vocabulary");
		} finally {
			rmSync(cfgOn2.trimStateDir, { recursive: true, force: true });
		}
	});

	test("errorLog: swallowed catches always write msg+stack regardless of trimVerboseLog", async () => {
		const ctx3 = nudgeCtx();
		const cfg3 = { ...nudgeConfig(), trimAdvisoryPercent: 50, trimAdvisoryCriticalPercent: 80, trimVerboseLog: false };
		applyContextTrim(ctx3.ctx, cfg3);
		const listener3 = ctx3.hooks["llm/stream"];
		const sid = "sess-errorlog";
		try {
			// Force the view-build catch: a messages array whose .slice throws after applyViewToOptions
			// passed the Array.isArray check (buildView still succeeds; rawSnapshot.slice throws).
			const request = { sessionId: sid, messages: dispatchMessages(), provider: "p", model: "m" };
			Object.defineProperty(request.messages, "slice", { value: () => { throw new TypeError("poisoned slice"); } });
			try {
				const result = listener3(request, () => (async function* () { yield { type: "finish", usage: { input_tokens: 1 } }; })());
				for await (const chunk of result) void chunk;
			} catch { /* the broken stream may rethrow; the error row must already be on disk */ }
			const rows = readFileSync(join(cfg3.trimStateDir, "decisions.log"), "utf8").split("\n").filter((line) => line.includes("error where="));
			assert.ok(rows.length > 0, "always-on error rows land with the switch OFF");
			assert.ok(rows.some((line) => line.includes("msg=poisoned slice") && line.includes("stack=")), "rows carry message and stack");
		} finally {
			rmSync(cfg3.trimStateDir, { recursive: true, force: true });
		}
	});


	test("nudges once at the fold line on the surface tail, then stays quiet in-band", async () => {
		const { ctx, hooks, sessions } = nudgeCtx();
		const cfg = nudgeConfig();
		const handle = applyContextTrim(ctx, cfg);
		const listener = hooks["llm/stream"];
		handle.windowCache.set("p/m", { windowTokens: 100_000, at: Date.now() });
		const sid = "sess-nudge-high";
		try {
			const request1 = await dispatch(listener, sid, 70_000);
			const session = sessions.get(sid);
			assert.equal(liveNudges(session).length, 0, "first dispatch only primes wire usage");
			assert.equal(request1.messages[0].content[0].text, HEAD_TEXT);
			const request2 = await dispatch(listener, sid, 70_000);
			const nudges = liveNudges(session);
			assert.equal(nudges.length, 1, "one surface-tail nudge is live");
			assert.match(liveNudgeTexts(session)[0], /At 70% \(fold line 65%\)/u);
			assert.match(liveNudgeTexts(session)[0], /ONE ctx_trim_fold call is enough/u, "the one-step fold target rides the nudge");
			assert.match(nudges[0].data.id, /^trim_nudge_/u);
			assert.deepEqual(nudges[0].data.source, { kind: "user" });
			assert.equal(request2.messages[0].content[0].text, HEAD_TEXT, "the dispatch head remains untouched");
			assert.match(nudgeRows(cfg).join("\n"), /session=sess-nudge-high advisory-nudge pressure=70% mass=70000 window=100000 level=high repeats=1 seq=/u);
			const nodeCount = session.surface.nodes.length;
			await dispatch(listener, sid, 70_000);
			assert.equal(liveNudges(session).length, 1, "same-band repeats inside the window stay quiet");
			assert.equal(session.surface.nodes.length, nodeCount, "a quiet dispatch appends no surface node");
			assert.equal(nudgeRows(cfg).length, 1);
			assert.equal(request1.messages[0].content[0].text, HEAD_TEXT, "the original dispatch head is unchanged");
		} finally {
			rmSync(cfg.trimStateDir, { recursive: true, force: true });
		}
	});

	test("escalation re-nudges immediately; dropping below prunes the episode", async () => {
		const { ctx, hooks, sessions } = nudgeCtx();
		const cfg = nudgeConfig();
		const handle = applyContextTrim(ctx, cfg);
		const listener = hooks["llm/stream"];
		handle.windowCache.set("p/m", { windowTokens: 100_000, at: Date.now() });
		const sid = "sess-nudge-escalate";
		try {
			await dispatch(listener, sid, 68_000); // prime: the first speak must land in the HIGH band (68 < 75)
			const session = sessions.get(sid);
			await dispatch(listener, sid, 78_000); // eval sees 68% ≥ 65 < 75 → high speak #1
			assert.equal(liveNudges(session).length, 1);
			const highSeq = liveNudges(session)[0].seq;
			const highId = liveNudges(session)[0].data.id;
			await dispatch(listener, sid, 96_000); // eval sees 78% ≥ 75 → escal band change re-pins immediately
			assert.equal(liveNudges(session).length, 1, "upgrade replaces rather than duplicates the prior nudge");
			assert.match(liveNudgeTexts(session)[0], /At 78% \(fold line 65%\)/u);
			assert.doesNotMatch(liveNudgeTexts(session)[0], /CRITICAL/u);
			assert.notEqual(liveNudges(session)[0].data.id, highId, "each speak carries a unique nudge id");
			assert.deepEqual(pruneEvents(session)[0].data.shadowedSeqs, [highSeq]);
			const r4 = await dispatch(listener, sid, 30_000); // eval sees 96% ≥ 95 → critical re-pin
			assert.equal(liveNudges(session).length, 1);
			assert.match(liveNudgeTexts(session)[0], /CRITICAL/u);
			assert.match(liveNudgeTexts(session)[0], /96% ≥ 95%/u);
			assert.equal(r4.messages[0].content[0].text, HEAD_TEXT);
			await dispatch(listener, sid, 10_000);
			assert.equal(liveNudges(session).length, 0, "below-line pressure prunes the pinned nudge");
			assert.equal(pruneEvents(session).length, 3, "the escal and critical upgrades plus the below-line clear each append a prune event");
			const r6 = await dispatch(listener, sid, 67_000);
			assert.equal(r6.messages[0].content[0].text, HEAD_TEXT);
			await dispatch(listener, sid, 1_000);
			assert.equal(liveNudges(session).length, 1, "a new crossing after clear starts a fresh episode");
			const levels = nudgeRows(cfg).map((line) => (line.includes("level=critical") ? "C" : line.includes("level=escal") ? "E" : "H"));
			assert.deepEqual(levels, ["H", "E", "C", "H"]);
		} finally {
			rmSync(cfg.trimStateDir, { recursive: true, force: true });
		}
	});

	test("custom advisory lines speak and escalate at the configured percents", async () => {
		const { ctx, hooks, sessions } = nudgeCtx();
		const cfg = { ...nudgeConfig(), trimAdvisoryPercent: 50, trimAdvisoryCriticalPercent: 70 };
		const handle = applyContextTrim(ctx, cfg);
		const listener = hooks["llm/stream"];
		handle.windowCache.set("p/m", { windowTokens: 100_000, at: Date.now() });
		const sid = "sess-nudge-custom";
		try {
			await dispatch(listener, sid, 40_000);
			const session = sessions.get(sid);
			await dispatch(listener, sid, 55_000);
			assert.equal(liveNudges(session).length, 0);
			await dispatch(listener, sid, 55_000);
			assert.match(liveNudgeTexts(session)[0], /At 55% \(fold line 50%\)/u);
			assert.match(liveNudgeTexts(session)[0], /50–59%/u);
			await dispatch(listener, sid, 75_000);
			assert.equal(liveNudges(session).length, 1, "same-band dispatch does not duplicate the nudge");
			await dispatch(listener, sid, 75_000);
			assert.equal(liveNudges(session).length, 1);
			assert.match(liveNudgeTexts(session)[0], /CRITICAL \(75% ≥ 70%\)/u);
			assert.deepEqual(nudgeRows(cfg).map((line) => (line.includes("level=critical") ? "C" : "H")), ["H", "C"]);
		} finally {
			rmSync(cfg.trimStateDir, { recursive: true, force: true });
		}
	});

	test("an inverted advisory pair falls back to the protocol defaults", async () => {
		const { ctx, hooks, sessions } = nudgeCtx();
		const cfg = { ...nudgeConfig(), trimAdvisoryPercent: 90, trimAdvisoryCriticalPercent: 80 };
		const handle = applyContextTrim(ctx, cfg);
		const listener = hooks["llm/stream"];
		handle.windowCache.set("p/m", { windowTokens: 100_000, at: Date.now() });
		const sid = "sess-nudge-inverted";
		try {
			await dispatch(listener, sid, 30_000);
			const session = sessions.get(sid);
			await dispatch(listener, sid, 85_000);
			assert.equal(liveNudges(session).length, 0);
			await dispatch(listener, sid, 85_000);
			assert.match(liveNudgeTexts(session)[0], /CRITICAL \(85% ≥ 80%\)/u);
		} finally {
			rmSync(cfg.trimStateDir, { recursive: true, force: true });
		}
	});

	test("auto and off modes never nudge, even far past the line", async () => {
		for (const mode of ["auto", "off"]) {
			const { ctx, hooks, sessions } = nudgeCtx();
			const cfg = { ...nudgeConfig(), trimMode: mode };
			const handle = applyContextTrim(ctx, cfg);
			const listener = hooks["llm/stream"];
			handle.windowCache.set("p/m", { windowTokens: 100_000, at: Date.now() });
			const sid = "sess-nudge-muted-" + mode;
			try {
				await dispatch(listener, sid, 97_000);
				const request2 = await dispatch(listener, sid, 1_000);
				assert.equal(liveNudges(sessions.get(sid)).length, 0, mode + " must stay silent at 97%");
				assert.equal(request2.messages[0].content[0].text, HEAD_TEXT);
			} finally {
				rmSync(cfg.trimStateDir, { recursive: true, force: true });
			}
		}
	});

	/** decisions.log rows carrying the advisory-relief vocabulary. */
	const reliefRows = (cfg) => readFileSync(join(cfg.trimStateDir, "decisions.log"), "utf8").split("\n").filter((line) => line.includes("advisory-relief"));
	/** Drain microtasks until `probe` turns true (bounded) — the relief fold
	 *  commits synchronously inside its async cycle, but the fold-commit
	 *  surface sweep lands on later microtasks. */
	async function pollUntil(probe, ms = 1000) {
		const start = Date.now();
		while (!probe()) {
			if (Date.now() - start > ms) return false;
			await new Promise((resolve) => setImmediate(resolve));
		}
		return true;
	}

	test("critical relief: the engine folds mechanically at the critical line", async () => {
		const { ctx, hooks, sessions } = nudgeCtx();
		const cfg = { ...nudgeConfig(), trimAdvisoryPercent: 50, trimAdvisoryCriticalPercent: 80, trimCriticalRelief: true };
		const handle = applyContextTrim(ctx, cfg);
		const listener = hooks["llm/stream"];
		handle.windowCache.set("p/m", { windowTokens: 100_000, at: Date.now() });
		const sid = "sess-relief-fold";
		try {
			await dispatch(listener, sid, 85_000); // primes wire usage; d2 sees 85% >= 80% critical
			const session = sessions.get(sid);
			assert.equal(handle.store.ledgerOf(sid).blocks.length, 0, "high band never folds");
			assert.equal(reliefRows(cfg).length, 0, "high band logs no relief row");
			await dispatch(listener, sid, 85_000); // 85% >= 80% critical: relief fires
			await pollUntil(() => handle.store.ledgerOf(sid).blocks.length === 1);
			const ledger = handle.store.ledgerOf(sid);
			assert.equal(ledger.blocks.length, 1, "one mechanical relief fold committed");
			assert.equal(ledger.blocks[0].kind, "mechanical");
			assert.equal(ledger.blocks[0].tier, 1, "emergency tier normalizes to 1");
			const folded = reliefRows(cfg).filter((line) => line.includes("outcome=folded:emergency:"));
			assert.equal(folded.length, 1, "exactly one advisory-relief folded row");
			assert.match(folded[0], /session=sess-relief-fold advisory-relief outcome=folded:emergency:/u);
			assert.match(folded[0], /tier=emergency pressure=85%/u);
			// the critical nudge still speaks alongside the relief
			assert.match(liveNudgeTexts(session).join("\n"), /CRITICAL \(85% ≥ 80%\)/u);
			// the fold ships to the session surface (fold-commit sweep)
					assert.ok(String(ledger.blocks[0].id).startsWith("b"), "relief fold committed a real block id");
		} finally {
			rmSync(cfg.trimStateDir, { recursive: true, force: true });
		}
	});

	test("critical relief: the 90 s cooldown blocks an immediate re-fold", async () => {
		const { ctx, hooks, sessions } = nudgeCtx();
		const cfg = { ...nudgeConfig(), trimAdvisoryPercent: 50, trimAdvisoryCriticalPercent: 80, trimCriticalRelief: true };
		const handle = applyContextTrim(ctx, cfg);
		const listener = hooks["llm/stream"];
		handle.windowCache.set("p/m", { windowTokens: 100_000, at: Date.now() });
		const sid = "sess-relief-cool";
		try {
			await dispatch(listener, sid, 85_000);
			await dispatch(listener, sid, 85_000); // relief folds here
			await pollUntil(() => handle.store.ledgerOf(sid).blocks.length === 1);
			await dispatch(listener, sid, 86_000); // the stale wire is rebased onto the post-fold outbound view
			await dispatch(listener, sid, 86_000); // critical again on the post-fold wire, still cooling
			await new Promise((resolve) => setImmediate(() => setImmediate(resolve)));
			assert.equal(handle.store.ledgerOf(sid).blocks.length, 1, "no second fold inside the cooldown");
		} finally {
			rmSync(cfg.trimStateDir, { recursive: true, force: true });
		}
	});

	test("trimCriticalRelief: false restores nudge-only advisory mode", async () => {
		const { ctx, hooks, sessions } = nudgeCtx();
		const cfg = { ...nudgeConfig(), trimAdvisoryPercent: 50, trimAdvisoryCriticalPercent: 80, trimCriticalRelief: false };
		const handle = applyContextTrim(ctx, cfg);
		const listener = hooks["llm/stream"];
		handle.windowCache.set("p/m", { windowTokens: 100_000, at: Date.now() });
		const sid = "sess-relief-off";
		try {
			await dispatch(listener, sid, 85_000);
			const session = sessions.get(sid);
			await dispatch(listener, sid, 85_000);
			await new Promise((resolve) => setImmediate(() => setImmediate(resolve)));
			assert.match(liveNudgeTexts(session).join("\n"), /CRITICAL/u, "the nudge still speaks");
			assert.equal(handle.store.ledgerOf(sid).blocks.length, 0, "no engine fold");
			assert.equal(reliefRows(cfg).filter((line) => line.includes("outcome=")).length, 0, "no relief outcome rows");
			assert.equal(reliefRows(cfg).filter((line) => line.includes("skip why=relief-disabled")).length, 1, "the disabled relief is audible");
		} finally {
			rmSync(cfg.trimStateDir, { recursive: true, force: true });
		}
	});

	test("high band re-pins the tail nudge after trimAdvisoryRepeatMs", async () => {
		const { ctx, hooks, sessions } = nudgeCtx();
		const cfg = { ...nudgeConfig(), trimAdvisoryPercent: 50, trimAdvisoryCriticalPercent: 80, trimAdvisoryRepeatMs: 5000 };
		const handle = applyContextTrim(ctx, cfg);
		const listener = hooks["llm/stream"];
		handle.windowCache.set("p/m", { windowTokens: 100_000, at: Date.now() });
		const sid = "sess-nudge-repin-high";
		try {
			await dispatch(listener, sid, 55_000); // prime the above-line wire
			const session = sessions.get(sid);
			await dispatch(listener, sid, 55_000); // first high-band speak (repeats=1)
			assert.equal(liveNudges(session).length, 1);
			const firstId = liveNudges(session)[0].data.id;
			await new Promise((resolve) => setTimeout(resolve, 5100)); // step past the 5 s repeat window
			await dispatch(listener, sid, 55_000); // same band, window elapsed: re-pin
			assert.equal(liveNudges(session).length, 1, "the re-pin replaces, never duplicates");
			assert.notEqual(liveNudges(session)[0].data.id, firstId, "a re-pinned nudge carries a fresh id");
			assert.match(liveNudgeTexts(session)[0], /ONE ctx_trim_fold call is enough/u);
			assert.match(nudgeRows(cfg).join("\n"), /level=high repeats=2/u);
		} finally {
			rmSync(cfg.trimStateDir, { recursive: true, force: true });
		}
	});
	test("escal band re-pins on every dispatch regardless of trimAdvisoryRepeatMs", async () => {
		const { ctx, hooks, sessions } = nudgeCtx();
		const cfg = { ...nudgeConfig(), trimAdvisoryPercent: 50, trimAdvisoryCriticalPercent: 80, trimAdvisoryRepeatMs: 600_000, trimCriticalRelief: false };
		const handle = applyContextTrim(ctx, cfg);
		const listener = hooks["llm/stream"];
		handle.windowCache.set("p/m", { windowTokens: 100_000, at: Date.now() });
		const sid = "sess-nudge-repin-escal";
		try {
			await dispatch(listener, sid, 55_000); // prime
			const session = sessions.get(sid);
			await dispatch(listener, sid, 55_000); // high-band speak
			const idHigh = liveNudges(session)[0].data.id;
			await dispatch(listener, sid, 70_000); // eval still sees 55%: high band, throttled quiet
			await dispatch(listener, sid, 70_000); // escal upgrade re-pins immediately
			const idE1 = liveNudges(session)[0].data.id;
			await dispatch(listener, sid, 70_000); // escal repeat #2 despite the 10-minute repeatMs
			const idE2 = liveNudges(session)[0].data.id;
			await dispatch(listener, sid, 70_000); // escal repeat #3 turns terse
			const idE3 = liveNudges(session)[0].data.id;
			assert.equal(liveNudges(session).length, 1, "each re-pin replaces the previous tail nudge");
			assert.notEqual(idE1, idHigh);
			assert.notEqual(idE2, idE1);
			assert.notEqual(idE3, idE2);
			assert.match(liveNudgeTexts(session)[0], /repeat #3/u, "the third escal speak turns terse");
			const reps = nudgeRows(cfg).map((line) => (line.match(/repeats=(\d+)/) || [])[1]);
			assert.deepEqual(reps, ["1", "1", "2", "3"], "the counter resets to 1 on a band change");
		} finally {
			rmSync(cfg.trimStateDir, { recursive: true, force: true });
		}
	});
	test("critical relief: a late pre-fold response does not erase the post-fold reading", async () => {
		const { ctx, hooks } = nudgeCtx();
		const cfg = { ...nudgeConfig(), trimAdvisoryPercent: 50, trimAdvisoryCriticalPercent: 80, trimCriticalRelief: true };
		const handle = applyContextTrim(ctx, cfg);
		const listener = hooks["llm/stream"];
		handle.windowCache.set("p/m", { windowTokens: 100_000, at: Date.now() });
		const sid = "sess-relief-late";
		let releaseOld;
		const oldGate = new Promise((resolve) => { releaseOld = resolve; });
		try {
			await dispatch(listener, sid, 85_000);
			const oldRequest = { sessionId: sid, messages: dispatchMessages(), provider: "p", model: "m" };
			const oldStream = listener(oldRequest, async function* () { await oldGate; yield { type: "finish", usage: { input_tokens: 50_000 } }; });
			const oldDone = (async () => { for await (const chunk of oldStream) void chunk; })();
			assert.equal(await pollUntil(() => handle.store.ledgerOf(sid).blocks.length === 1), true);
			await dispatch(listener, sid, 86_000);
			releaseOld();
			await oldDone;
			assert.equal(handle.liveWireTokensOf(sid), 86_000);
			assert.equal(handle.watermarkWireTokensOf(sid), 86_000);
			assert.equal(recentTrimPromptTokensOf(sid), 86_000);
			assert.equal(handle.store.ledgerOf(sid).blocks.length, 1);
		} finally {
			releaseOld();
			rmSync(cfg.trimStateDir, { recursive: true, force: true });
		}
	});

	test("ladder fold rebases the carried view only after a new dispatch", async () => {
		const { ctx, hooks } = nudgeCtx();
		const cfg = { ...nudgeConfig(), trimProtectedTail: 2 };
		const handle = applyContextTrim(ctx, cfg);
		const listener = hooks["llm/stream"];
		const sid = "sess-ladder-rebase";
		const raw = dispatchMessages();
		try {
			const first = handle.store.commitFold(sid, blockFor(raw, 1, 8, "A long first tier summary " + "x".repeat(800)), refPositions(raw));
			assert.equal(first.ok, true);
			await dispatch(listener, sid, 90_821);
			const carriedView = handle.metrics.of(sid).mainSample.viewTokens;
			const second = handle.store.commitFold(sid, { tier: 2, consumes: [first.block.id], summary: "Short ladder summary." }, refPositions(raw));
			assert.equal(second.ok, true);
			// The commit changed what the next request carries while the entry
			// still describes pre-commit content: the wire is void (view-only)
			// until a new dispatch rebuilds the carried view.
			assert.equal(handle.liveWireTokensOf(sid), null);
			assert.equal(handle.watermarkWireTokensOf(sid), null);
			assert.equal(recentTrimPromptTokensOf(sid), recentTrimViewTokensOf(sid));
			const rebuild = listener({ sessionId: sid, messages: raw.slice(), provider: "p", model: "m" }, async function* () {});
			const viewNow = recentTrimViewTokensOf(sid);
			const expected = Math.max(0, 90_821 - carriedView) + viewNow;
			assert.equal(handle.liveWireTokensOf(sid), expected);
			assert.equal(handle.watermarkWireTokensOf(sid), expected);
			assert.equal(recentTrimPromptTokensOf(sid), Math.max(viewNow, expected));
			for await (const chunk of rebuild) void chunk;
		} finally { rmSync(cfg.trimStateDir, { recursive: true, force: true }); }
	});

	test("a late pre-commit usage sample reads view-only until the next dispatch", async () => {
		const { ctx, hooks } = nudgeCtx();
		const cfg = { ...nudgeConfig(), trimMode: "auto", trimProtectedTail: 2 };
		const handle = applyContextTrim(ctx, cfg);
		const listener = hooks["llm/stream"];
		const sid = "sess-commit-voids-wire";
		handle.windowCache.set("p/m", { windowTokens: 100_000, at: Date.now() });
		const raw = dispatchMessages();
		let releaseOld = () => {};
		try {
			const rawRequest = () => Object.freeze({ sessionId: sid, messages: raw.slice(), provider: "p", model: "m" });
			const probe = handle.applyViewToOptions(rawRequest());
			assert.ok(probe.carriedViewTokens > 0);
			const gate = new Promise((resolve) => { releaseOld = resolve; });
			const oldStream = listener(rawRequest(), async function* () { await gate; yield { type: "finish", usage: { input_tokens: 99_000 } }; });
			const oldDone = (async () => { for await (const chunk of oldStream) void chunk; })();
			// The fold commits while the pre-commit request is still in flight:
			// its late usage describes the raw history, not the folded one.
			assert.equal(handle.store.commitFold(sid, blockFor(raw, 1, 8), refPositions(raw)).ok, true);
			releaseOld();
			await oldDone;
			assert.equal(handle.metrics.of(sid).mainSample.inputTokens, 99_000);
			assert.equal(handle.liveWireTokensOf(sid), null);
			assert.equal(handle.watermarkWireTokensOf(sid), null);
			assert.equal(recentTrimPromptTokensOf(sid), recentTrimViewTokensOf(sid));
			// Both real triggers read the same voided figure: that stale
			// pre-commit total must not reach the emergency tier. The stream
			// end runs the throttled fallback check; the idle hook runs the
			// idle-boundary check.
			const row = (via) => (readFileSync(join(cfg.trimStateDir, "decisions.log"), "utf8").match(new RegExp(`session=${sid} via=${via} action=[^\\n]*`)) || [])[0];
			assert.equal(await pollUntil(() => row("stream")), true, "the stream-end check must evaluate");
			assert.match(await row("stream"), /action=none/u, "the stream-end check must not fold on the stale total");
			hooks["agent/status"]({ status: "idle", agent: { session: { id: sid } } });
			assert.equal(await pollUntil(() => row("idle")), true, "the idle trigger must evaluate");
			assert.match(await row("idle"), /action=none/u);
			assert.doesNotMatch(await row("idle"), / wire=/u, "the voided wire is absent from the decision");
			assert.equal(handle.store.ledgerOf(sid).blocks.length, 1, "a voided wire must not fire an emergency fold");
			// The next dispatch carries the folded view: the old sample projects
			// onto it by the same-basis net difference until its own usage lands.
			const rebuild = handle.applyViewToOptions(rawRequest());
			assert.ok(rebuild.carriedViewTokens < probe.carriedViewTokens);
			const expected = Math.max(0, 99_000 - probe.carriedViewTokens) + rebuild.carriedViewTokens;
			assert.equal(handle.liveWireTokensOf(sid), expected);
			assert.equal(handle.watermarkWireTokensOf(sid), expected);
			await dispatch(listener, sid, 40_000);
			assert.equal(handle.liveWireTokensOf(sid), 40_000);
			assert.equal(handle.watermarkWireTokensOf(sid), 40_000);
			assert.equal(handle.store.ledgerOf(sid).blocks.length, 1);
			// Control: with a LIVE wire of the same size the trigger is armed —
			// the same idle hook folds at the emergency tier.
			await dispatch(listener, sid, 99_000);
			assert.equal(handle.liveWireTokensOf(sid), 99_000);
			hooks["agent/status"]({ status: "idle", agent: { session: { id: sid } } });
			assert.equal(await pollUntil(() => handle.store.ledgerOf(sid).blocks.length > 1, 1500), true, "a live wire at the emergency line folds");
		} finally {
			releaseOld();
			rmSync(cfg.trimStateDir, { recursive: true, force: true });
		}
	});

	test("the trigger stays pressure-blind while the wire is void, even on a raw view past the emergency line", async () => {
		const { ctx, hooks } = nudgeCtx();
		// Raw tiers off: only the emergency tier can fold, so the pass below
		// isolates the pressure figure.
		const cfg = { ...nudgeConfig(), trimMode: "auto", trimProtectedTail: 2, trimGrowthTokens: 1_000_000_000, trimIncrementTokens: 1_000_000_000, trimPressurePercent: 101 };
		const handle = applyContextTrim(ctx, cfg);
		const sid = "sess-void-pressure-blind";
		handle.windowCache.set("p/m", { windowTokens: 100_000, at: Date.now() });
		const raw = [{ role: "system", content: [{ type: "text", text: HEAD_TEXT }] }, ...makeMessages(130)];
		// Distinct text per message: refs are content-derived, and the frontier
		// of the committed block must resolve to exactly one position.
		for (const [index, message] of raw.slice(1).entries()) message.content[0].text = "H".repeat(4_000) + ` #${index}`;
		const request = () => ({ sessionId: sid, messages: raw.slice(), provider: "p", model: "m" });
		const idleRow = () => (readFileSync(join(cfg.trimStateDir, "decisions.log"), "utf8").match(new RegExp(`session=${sid} via=idle action=[^\\n]*`)) || [])[0];
		try {
			const first = handle.applyViewToOptions(request());
			assert.ok(first.viewTokens > 95_000, `the raw view alone is past the emergency line: ${first.viewTokens}`);
			assert.equal(handle.store.commitFold(sid, blockFor(raw, 1, 8), refPositions(raw)).ok, true);
			// The commit was not an engine fold, so it armed no emergency
			// cadence: only the wire void keeps the stale raw view from folding.
			hooks["agent/status"]({ status: "idle", agent: { session: { id: sid } } });
			assert.equal(await pollUntil(idleRow), true, "the idle trigger must evaluate");
			assert.match(await idleRow(), /action=none/u, "a voided wire blinds the pressure tiers");
			assert.equal(handle.store.ledgerOf(sid).blocks.length, 1, "no fold on the pre-commit capture");
			// Control: the next dispatch carries the folded view, which is still
			// past the line — the re-armed trigger folds.
			const second = handle.applyViewToOptions(request());
			assert.ok(second.viewTokens > 95_000, `the folded view is still past the emergency line: ${second.viewTokens}`);
			hooks["agent/status"]({ status: "idle", agent: { session: { id: sid } } });
			assert.equal(await pollUntil(() => handle.store.ledgerOf(sid).blocks.length > 1, 1500), true, `a live view at the emergency line folds; decisions:\n${readFileSync(join(cfg.trimStateDir, "decisions.log"), "utf8")}`);
		} finally {
			rmSync(cfg.trimStateDir, { recursive: true, force: true });
		}
	});

	test("the same ledger projects between views carrying different blocks", async () => {
		const { ctx, hooks } = nudgeCtx();
		const cfg = { ...nudgeConfig(), trimProtectedTail: 6 };
		const handle = applyContextTrim(ctx, cfg);
		const listener = hooks["llm/stream"];
		const sid = "sess-same-ledger-views";
		const raw = [{ role: "system", content: [{ type: "text", text: HEAD_TEXT }] }, ...makeMessages(24)];
		try {
			assert.equal(handle.store.commitFold(sid, blockFor(raw, 1, 7), refPositions(raw)).ok, true);
			assert.equal(handle.store.commitFold(sid, blockFor(raw, 9, 15), refPositions(raw)).ok, true);
			const ledger = handle.store.ledgerOf(sid);
			const short = raw.slice(0, 19);
			assert.equal(buildView(short, ledger, { protectedTail: 6 }).applied, 1);
			assert.equal(buildView(raw, ledger, { protectedTail: 6 }).applied, 2);
			const first = listener({ sessionId: sid, messages: short.slice(), provider: "p", model: "m" }, async function* () { yield { usage: { input_tokens: 120_000 } }; });
			for await (const chunk of first) void chunk;
			const carried = handle.metrics.of(sid).mainSample.viewTokens;
			const pending = listener({ sessionId: sid, messages: raw.slice(), provider: "p", model: "m" }, async function* () {});
			const current = recentTrimViewTokensOf(sid);
			const expected = Math.max(0, 120_000 - carried) + current;
			assert.notEqual(expected, 120_000);
			assert.equal(handle.liveWireTokensOf(sid), expected);
			assert.equal(handle.watermarkWireTokensOf(sid), expected);
			for await (const chunk of pending) void chunk;
		} finally { rmSync(cfg.trimStateDir, { recursive: true, force: true }); }
	});

	test("frozen raw resends retain fresh samples and pressure uses the actual outbound view", async () => {
		const { ctx, hooks, sessions } = nudgeCtx();
		const cfg = { ...nudgeConfig(), trimMode: "auto", trimProtectedTail: 2, trimIncrementTokens: 100_000 };
		const handle = applyContextTrim(ctx, cfg);
		const sid = "sess-frozen-carried";
		const raw = Array.from({ length: 30 }, (_, i) => ({ role: i % 2 ? "assistant" : "user", content: [{ type: "text", text: `message ${i} ` + "x".repeat(10_000) }] }));
		sessions.set(sid, makeFakeSession(sid));
		try {
			assert.equal(handle.store.commitFold(sid, blockFor(raw, 1, 14), refPositions(raw), Date.now() - FOLD_MIN_INTERVAL_MS - 1_000).ok, true);
			const rawTokens = estimateTokensOf(raw);
			const hypothetical = estimateTokensOf(buildView(raw, handle.store.ledgerOf(sid), { protectedTail: 2 }).messages);
			assert.ok(hypothetical < rawTokens * 0.75);
			handle.windowCache.set("p/m", { windowTokens: Math.round(rawTokens / 0.85), at: Date.now() });
			const probe = handle.applyViewToOptions(Object.freeze({ sessionId: sid, messages: Object.freeze(raw.slice()), provider: "p", model: "m" }));
			assert.equal(probe.carriedViewTokens, rawTokens);
			assert.equal(handle.liveWireTokensOf(sid), null);
			await handle.maybeFold(sid, "raw-pressure-test");
			const row = readFileSync(join(cfg.trimStateDir, "decisions.log"), "utf8").split("\n").find((line) => line.includes("via=raw-pressure-test action="));
			assert.match(row, /tier=pressure/u, "pressure must be evaluated using raw outbound size even without a wire sample");
			const folded = hooks["llm/stream"]({ sessionId: sid, messages: raw.slice(), provider: "p", model: "m" }, async function* () { yield { usage: { input_tokens: 110_000 } }; });
			for await (const chunk of folded) void chunk;
			assert.ok(handle.metrics.of(sid).mainSample.viewTokens < rawTokens);
			const foldedSeq = handle.metrics.of(sid).mainSample.seq;
			for (const total of [120_000, 125_000, 130_000]) {
				const request = Object.freeze({ sessionId: sid, messages: Object.freeze(raw.slice()), provider: "p", model: "m" });
				const stream = hooks["llm/stream"](request, async function* () { yield { usage: { input_tokens: total } }; });
				for await (const chunk of stream) void chunk;
				assert.equal(handle.metrics.of(sid).mainSample.viewTokens, rawTokens);
				assert.ok(handle.metrics.of(sid).mainSample.seq > foldedSeq);
				assert.equal(handle.liveWireTokensOf(sid), total);
				assert.equal(handle.watermarkWireTokensOf(sid), total);
			}
		} finally { rmSync(cfg.trimStateDir, { recursive: true, force: true }); }
	});

	test("zero prompt chunks cannot erase samples but a fully cached prompt can", async () => {
		const { ctx, hooks } = nudgeCtx();
		const cfg = nudgeConfig();
		const handle = applyContextTrim(ctx, cfg);
		const sid = "sess-zero-prompt";
		try {
			await dispatch(hooks["llm/stream"], sid, 45_000);
			const previous = { ...handle.metrics.of(sid).mainSample };
			const zero = hooks["llm/stream"]({ sessionId: sid, messages: dispatchMessages(), provider: "p", model: "m" }, async function* () { yield { usage: { input_tokens: 0, output_tokens: 2 } }; });
			for await (const chunk of zero) void chunk;
			assert.deepEqual(handle.metrics.of(sid).mainSample, previous);
			assert.equal(promptTokensOf(handle.metrics.of(sid)), 45_000);
			assert.equal(handle.liveWireTokensOf(sid), 45_000);
			assert.equal(handle.watermarkWireTokensOf(sid), 45_000);
			const cached = hooks["llm/stream"]({ sessionId: sid, messages: dispatchMessages(), provider: "p", model: "m" }, async function* () { yield { usage: { input_tokens: 0, cache_read_input_tokens: 60_000 } }; });
			for await (const chunk of cached) void chunk;
			assert.ok(handle.metrics.of(sid).mainSample.seq > previous.seq);
			assert.equal(handle.liveWireTokensOf(sid), 60_000);
			assert.equal(handle.watermarkWireTokensOf(sid), 60_000);
		} finally { rmSync(cfg.trimStateDir, { recursive: true, force: true }); }
	});

	test("reapply preserves dispatch sequence ordering for watermark samples", async () => {
		const cfg = { ...nudgeConfig(), trimProtectedTail: 2 };
		const firstCtx = nudgeCtx();
		const first = applyContextTrim(firstCtx.ctx, cfg);
		const sid = "sess-reapply-sequence";
		const raw = dispatchMessages();
		try {
			assert.equal(first.store.commitFold(sid, blockFor(raw, 1, 5), refPositions(raw)).ok, true);
			await dispatch(firstCtx.hooks["llm/stream"], sid, 90_000);
			const sample = { ...first.metrics.of(sid).mainSample };
			first.store.recordFoldBaseline(sid, sample.viewTokens, sample.viewTokens);
			const nextCtx = nudgeCtx();
			const next = applyContextTrim(nextCtx.ctx, cfg);
			assert.equal(next.store.commitFold(sid, blockFor(raw, 6, 10), refPositions(raw)).ok, true);
			await dispatch(nextCtx.hooks["llm/stream"], sid, 45_000);
			assert.ok(next.metrics.of(sid).mainSample.seq > sample.seq);
			assert.equal(next.liveWireTokensOf(sid), 45_000);
			assert.equal(next.watermarkWireTokensOf(sid), 45_000);
		} finally { rmSync(cfg.trimStateDir, { recursive: true, force: true }); }
	});

	test("a raw dispatch after the ledger ages out accepts fresh usage", async () => {
		const { ctx, hooks } = nudgeCtx();
		const cfg = { ...nudgeConfig(), trimProtectedTail: 2 };
		const handle = applyContextTrim(ctx, cfg);
		const sid = "sess-ledger-reset";
		const raw = dispatchMessages();
		try {
			assert.equal(handle.store.commitFold(sid, blockFor(raw, 1, 8), refPositions(raw)).ok, true);
			await dispatch(hooks["llm/stream"], sid, 90_000);
			const seq = handle.metrics.of(sid).mainSample.seq;
			const aged = makeMessages(20, 42);
			assert.equal(buildView(aged, handle.store.ledgerOf(sid), { protectedTail: 2 }).applied, 0);
			const stream = hooks["llm/stream"]({ sessionId: sid, messages: aged.slice(), provider: "p", model: "m" }, async function* () { yield { usage: { input_tokens: 40_000 } }; });
			for await (const chunk of stream) void chunk;
			assert.ok(handle.metrics.of(sid).mainSample.seq > seq);
			assert.equal(handle.liveWireTokensOf(sid), 40_000);
			assert.equal(handle.watermarkWireTokensOf(sid), 40_000);
		} finally { rmSync(cfg.trimStateDir, { recursive: true, force: true }); }
	});

	test("measure-only mode carries the raw estimate while blocks would have folded", async () => {
		const { ctx, hooks } = nudgeCtx();
		const cfg = { ...nudgeConfig(), trimMode: "off", trimProtectedTail: 2 };
		const handle = applyContextTrim(ctx, cfg);
		const sid = "sess-mode-off";
		const raw = dispatchMessages();
		try {
			assert.equal(handle.store.commitFold(sid, blockFor(raw, 1, 8), refPositions(raw)).ok, true);
			const request = Object.freeze({ sessionId: sid, messages: raw.slice(), provider: "p", model: "m" });
			const applied = handle.applyViewToOptions(request);
			assert.deepEqual(request.messages, raw, "measure-only mode must leave the outbound array untouched");
			await dispatch(hooks["llm/stream"], sid, 90_000);
			assert.equal(handle.liveWireTokensOf(sid), 90_000);
			assert.equal(handle.watermarkWireTokensOf(sid), 90_000);
			assert.ok(applied.carriedSeq > 0);
		} finally { rmSync(cfg.trimStateDir, { recursive: true, force: true }); }
	});

	test("partially mutated dispatches have no comparable wire estimate", async () => {
		const { ctx, hooks } = nudgeCtx();
		const cfg = { ...nudgeConfig(), trimProtectedTail: 2 };
		const handle = applyContextTrim(ctx, cfg);
		const sid = "sess-partial-view";
		const raw = dispatchMessages();
		try {
			assert.equal(handle.store.commitFold(sid, blockFor(raw, 1, 8), refPositions(raw)).ok, true);
			const partialRequest = () => {
				let deleted = 0;
				const messages = new Proxy(raw.slice(), { deleteProperty(target, key) { if (++deleted === 2) throw new Error("partial splice"); return Reflect.deleteProperty(target, key); } });
				return Object.freeze({ sessionId: sid, messages, provider: "p", model: "m" });
			};
			const applied = handle.applyViewToOptions(partialRequest());
			assert.equal(applied.carriedViewTokens, null);
			const result = hooks["llm/stream"](partialRequest(), async function* () { yield { usage: { input_tokens: 99_000 } }; });
			for await (const chunk of result) void chunk;
			assert.equal(handle.metrics.of(sid).mainSample.inputTokens, 99_000);
			assert.equal(handle.metrics.of(sid).mainSample.viewTokens, null);
			assert.equal(handle.liveWireTokensOf(sid), null);
			assert.equal(handle.watermarkWireTokensOf(sid), null);
		} finally { rmSync(cfg.trimStateDir, { recursive: true, force: true }); }
	});

	test("an ignored escal episode folds mechanically after three ignored speaks", async () => {
		const { ctx, hooks, sessions } = nudgeCtx();
		const cfg = { ...nudgeConfig(), trimAdvisoryPercent: 50, trimAdvisoryCriticalPercent: 80, trimAdvisoryRepeatMs: 600_000, trimCriticalRelief: true };
		const handle = applyContextTrim(ctx, cfg);
		const listener = hooks["llm/stream"];
		handle.windowCache.set("p/m", { windowTokens: 100_000, at: Date.now() });
		const sid = "sess-nudge-relief-escal";
		try {
			await dispatch(listener, sid, 55_000); // prime
			await dispatch(listener, sid, 55_000); // high-band speak, ignored
			const session = sessions.get(sid);
			await dispatch(listener, sid, 70_000); // eval still sees 55%: high band, throttled quiet
			await dispatch(listener, sid, 70_000); // escal upgrade (repeats=1), ignored
			await dispatch(listener, sid, 70_000); // escal repeat #2, ignored
			assert.equal(handle.store.ledgerOf(sid).blocks.length, 0, "three ignored speaks never fold");
			await dispatch(listener, sid, 70_000); // escal repeat #3, ignored
			await dispatch(listener, sid, 70_000); // three ignored escal speaks: the relief path fires
			await pollUntil(() => handle.store.ledgerOf(sid).blocks.length === 1);
			const ledger = handle.store.ledgerOf(sid);
			assert.equal(ledger.blocks.length, 1, "the ignored escal episode folds mechanically");
			assert.equal(ledger.blocks[0].kind, "mechanical");
			const folded = reliefRows(cfg).filter((line) => line.includes("outcome=folded:emergency:"));
			assert.equal(folded.length, 1);
			assert.match(folded[0], /trigger=escal/u, "the relief row names the escal band as its trigger");
			assert.match(liveNudgeTexts(session).join("\n"), /repeat #4/u, "the nudge still speaks (terse) alongside the relief");
			await dispatch(listener, sid, 70_000); // the stale wire is rebased onto the post-fold outbound view
			assert.equal(handle.store.ledgerOf(sid).blocks.length, 1, "no second fold during the cooldown");
			await dispatch(listener, sid, 70_000); // still escal, but cooling
			await new Promise((resolve) => setImmediate(() => setImmediate(resolve)));
			assert.equal(handle.store.ledgerOf(sid).blocks.length, 1, "no second fold inside the cooldown");
			assert.match(readFileSync(join(cfg.trimStateDir, "decisions.log"), "utf8"), /advisory-relief skip why=cooldown/u);
		} finally {
			rmSync(cfg.trimStateDir, { recursive: true, force: true });
		}
	});
	test("trim-pressure snapshot: the client badge reads the fold-engine domain", async () => {
		const { ctx, hooks, sessions } = nudgeCtx();
		const cfg = { ...nudgeConfig(), trimAdvisoryPercent: 50, trimAdvisoryCriticalPercent: 80, trimCriticalRelief: true };
		const handle = applyContextTrim(ctx, cfg);
		const listener = hooks["llm/stream"];
		handle.windowCache.set("p/m", { windowTokens: 100_000, at: Date.now() });
		const sid = "sess-trim-snap";
		try {
			// Before any dispatch: view bridge empty, no wire — pressure 0 but available (window resolves).
			const cold = trimPressureSnapshotOf(sid);
			assert.equal(cold.available, true, "window known via cache; snapshot available");
			assert.equal(cold.mode, "advisory");
			assert.equal(cold.window, 200_000, "no captured model yet: the snapshot falls back to the cap (wmForceTokens default 200k), same denominator as the nudge");
			assert.equal(cold.pressure, 0, "no paid prompt yet");
			assert.equal(cold.advisoryLine, 50);
			assert.equal(cold.criticalLine, 80);
			// Two dispatches pay 90k each (the second re-sample is what the snapshot reads).
			await dispatch(listener, sid, 90_000);
			await dispatch(listener, sid, 90_000);
			const snap = trimPressureSnapshotOf(sid);
			assert.equal(snap.available, true);
			assert.equal(snap.wire, 90_000, "wire = last sampled provider prompt");
			assert.equal(snap.window, 100_000, "captured model + cached window now bind the effective window");
			assert.equal(snap.pressure, 90, "pressure = paid prompt over effective window");
			assert.ok(snap.mass >= 90_000, "mass = max(view, wire)");
			assert.equal(snap.reliefEnabled, true);
			// 90% >= 80% critical: the relief fold FIRED during d2 and armed its 90 s cooldown — the snapshot reflects that.
			assert.equal(typeof snap.reliefCooldownRemaining === "number" && snap.reliefCooldownRemaining >= 0, true, "cooldown armed by the just-fired relief");
			assert.equal(handle.store.ledgerOf(sid).blocks.length, 1, "the relief fold committed one mechanical block");
			assert.equal(snap.reliefReady, false, "cooldown armed => not ready");
			// Unknown session: isolated, never another conversation pressure.
			const unknown = trimPressureSnapshotOf("sess-never-seen");
			assert.equal(unknown.available, true);
			assert.equal(unknown.mass, 0);
			assert.equal(unknown.reliefReady, false, "no capture => never ready");
		} finally {
			rmSync(cfg.trimStateDir, { recursive: true, force: true });
		}
	});
	test("cache miss defers the nudge: async warm-up lands it on a later dispatch", async () => {
		const resolves = [];
		const { ctx, hooks, sessions } = nudgeCtx({ llmService: { resolveModelInfo: async (...args) => { resolves.push(args); return { context: { contextWindow: 100_000 } }; } } });
		const cfg = nudgeConfig();
		const handle = applyContextTrim(ctx, cfg);
		const listener = hooks["llm/stream"];
		const sid = "sess-nudge-warm";
		try {
			await dispatch(listener, sid, 90_000);
			await dispatch(listener, sid, 90_000);
			const session = sessions.get(sid);
			assert.equal(liveNudges(session).length, 1, "d1's async warm-up lands the nudge on the very next dispatch");
			assert.match(liveNudgeTexts(session)[0], /Advisory nudge/u);
			assert.equal(resolves.length, 1, "the miss fired exactly one warm-up resolve");
			assert.deepEqual(resolves[0], ["p", "m"], "warm-up uses the two-string host contract");
			assert.ok(handle.windowCache.get("p/m")?.windowTokens === 100_000, "warm-up filled the sync cache");
		} finally {
			rmSync(cfg.trimStateDir, { recursive: true, force: true });
		}
	});

	test("surface-unavailable hosts skip the nudge without changing dispatch messages", async () => {
		const { ctx, hooks, sessions } = nudgeCtx();
		const cfg = nudgeConfig();
		const handle = applyContextTrim(ctx, cfg);
		const listener = hooks["llm/stream"];
		handle.windowCache.set("p/m", { windowTokens: 100_000, at: Date.now() });
		const sid = "sess-nudge-no-surface";
		const session = makeFakeSession(sid, { surface: false });
		sessions.set(sid, session);
		try {
			await dispatch(listener, sid, 90_000);
			const request = await dispatch(listener, sid, 90_000);
			assert.equal(request.messages[0].content[0].text, HEAD_TEXT);
			assert.equal(session.events.length, 0);
			assert.match(readFileSync(join(cfg.trimStateDir, "decisions.log"), "utf8"), /advisory-nudge skip why=surface-unavailable pressure=90%/u);
		} finally {
			rmSync(cfg.trimStateDir, { recursive: true, force: true });
		}
	});

	test("open compaction locks make the nudge channel unavailable", async () => {
		const { ctx, hooks, sessions } = nudgeCtx();
		const cfg = nudgeConfig();
		const handle = applyContextTrim(ctx, cfg);
		const listener = hooks["llm/stream"];
		handle.windowCache.set("p/m", { windowTokens: 100_000, at: Date.now() });
		const sid = "sess-nudge-locked";
		const session = makeFakeSession(sid);
		session.append("compaction/start", { compactionId: "open-lock" });
		sessions.set(sid, session);
		try {
			await dispatch(listener, sid, 90_000);
			await dispatch(listener, sid, 90_000);
			assert.equal(liveNudges(session).length, 0);
			assert.match(readFileSync(join(cfg.trimStateDir, "decisions.log"), "utf8"), /advisory-nudge skip why=surface-unavailable pressure=90%/u);
		} finally {
			rmSync(cfg.trimStateDir, { recursive: true, force: true });
		}
	});

	test("append failures retry on the next pressure check", async () => {
		const { ctx, hooks, sessions } = nudgeCtx();
		const cfg = nudgeConfig();
		const handle = applyContextTrim(ctx, cfg);
		const listener = hooks["llm/stream"];
		handle.windowCache.set("p/m", { windowTokens: 100_000, at: Date.now() });
		const sid = "sess-nudge-append-retry";
		try {
			await dispatch(listener, sid, 90_000);
			const session = sessions.get(sid);
			const append = session.append.bind(session);
			let fail = true;
			session.append = function (type, data, opts) {
				if (fail && type === "user/message") { fail = false; throw new Error("append unavailable"); }
				return append(type, data, opts);
			};
			await dispatch(listener, sid, 90_000);
			assert.equal(handle.advisoryNudgeBySession.has(sid), false, "failed append does not leave throttle state");
			assert.equal(liveNudges(session).length, 0);
			assert.match(readFileSync(join(cfg.trimStateDir, "decisions.log"), "utf8"), /advisory-nudge skip why=append-failed/u);
			await dispatch(listener, sid, 90_000);
			assert.equal(liveNudges(session).length, 1, "the following dispatch retries successfully");
			assert.ok(Number.isFinite(handle.advisoryNudgeBySession.get(sid)?.seq), "successful speak records the episode");
		} finally {
			rmSync(cfg.trimStateDir, { recursive: true, force: true });
		}
	});

	test("prune failures retain the episode and retry below the line", async () => {
		const { ctx, hooks, sessions } = nudgeCtx();
		const cfg = nudgeConfig();
		const handle = applyContextTrim(ctx, cfg);
		const listener = hooks["llm/stream"];
		handle.windowCache.set("p/m", { windowTokens: 100_000, at: Date.now() });
		const sid = "sess-nudge-prune-retry";
		try {
			await dispatch(listener, sid, 70_000);
			const session = sessions.get(sid);
			await dispatch(listener, sid, 70_000);
			const append = session.append.bind(session);
			let fail = true;
			session.append = function (type, data, opts) {
				if (fail && type === "compaction/prune") { fail = false; throw new Error("prune unavailable"); }
				return append(type, data, opts);
			};
			await dispatch(listener, sid, 10_000);
			await dispatch(listener, sid, 10_000);
			assert.equal(liveNudges(session).length, 1, "failed prune leaves the live nudge intact");
			assert.equal(handle.advisoryNudgeBySession.has(sid), true, "failed prune retains episode state");
			assert.match(readFileSync(join(cfg.trimStateDir, "decisions.log"), "utf8"), /advisory-nudge skip why=prune-failed/u);
			await dispatch(listener, sid, 10_000);
			assert.equal(liveNudges(session).length, 0, "the next below-line check clears the nudge");
			assert.equal(handle.advisoryNudgeBySession.has(sid), false);
			assert.match(readFileSync(join(cfg.trimStateDir, "decisions.log"), "utf8"), /advisory-nudge below-line .*pruned=1/u);
		} finally {
			rmSync(cfg.trimStateDir, { recursive: true, force: true });
		}
	});

	test("restart recovery prunes an orphaned nudge before speaking at current pressure", async () => {
		const { ctx, hooks, sessions } = nudgeCtx();
		const cfg = nudgeConfig();
		const handle = applyContextTrim(ctx, cfg);
		const listener = hooks["llm/stream"];
		handle.windowCache.set("p/m", { windowTokens: 100_000, at: Date.now() });
		const sid = "sess-nudge-restart";
		const session = makeFakeSession(sid);
		const orphan = session.append("user/message", { id: "trim_nudge_" + sid, role: "user", content: [{ type: "text", text: "[SWITCHMAN:TRIM] Advisory nudge — previous process" }], source: { kind: "user" } });
		sessions.set(sid, session);
		try {
			await dispatch(listener, sid, 90_000);
			await dispatch(listener, sid, 90_000);
			const live = liveNudges(session);
			assert.equal(live.length, 1, "restart recovery leaves one fresh live nudge");
			assert.notEqual(live[0].seq, orphan.seq);
			assert.match(liveNudgeTexts(session)[0], /At 90% \(fold line 65%\)/u);
			assert.deepEqual(pruneEvents(session)[0].data.shadowedSeqs, [orphan.seq]);
			assert.equal(nudgeRows(cfg).length, 1);
		} finally {
			rmSync(cfg.trimStateDir, { recursive: true, force: true });
		}
	});
	test("episode registry stays bounded: the 201st session evicts the least recently nudged", async () => {
		const { ctx, hooks } = nudgeCtx();
		const cfg = nudgeConfig();
		const handle = applyContextTrim(ctx, cfg);
		const listener = hooks["llm/stream"];
		handle.windowCache.set("p/m", { windowTokens: 100_000, at: Date.now() });
		try {
			for (let i = 0; i < 200; i++) handle.advisoryNudgeBySession.set("seed-" + i, { at: 0, critical: false });
			await dispatch(listener, "sess-evict", 90_000); // prime capture + wire
			await dispatch(listener, "sess-evict", 90_000); // 90% wire -> crossing -> set -> evict
			assert.ok(!handle.advisoryNudgeBySession.has("seed-0"), "the oldest entry was evicted");
			assert.equal(handle.advisoryNudgeBySession.size, 200);
			assert.ok(handle.advisoryNudgeBySession.has("sess-evict"), "the new session was retained");
		} finally {
			rmSync(cfg.trimStateDir, { recursive: true, force: true });
		}
	});

	test("stale-window warm-up is single-flight while the resolve is pending", async () => {
		let releaseResolve;
		const resolves = [];
		const gate = new Promise((resolve) => { releaseResolve = resolve; });
		const { ctx, hooks, sessions } = nudgeCtx({ llmService: { resolveModelInfo: async (...args) => { resolves.push(args); await gate; return { context: { contextWindow: 100_000 } }; } } });
		const cfg = nudgeConfig();
		const handle = applyContextTrim(ctx, cfg);
		const listener = hooks["llm/stream"];
		const sid = "sess-nudge-flight";
		try {
			await dispatch(listener, sid, 90_000);
			await dispatch(listener, sid, 90_000);
			await dispatch(listener, sid, 90_000);
			assert.equal(resolves.length, 1, "a pending warm-up suppresses duplicate resolves");
			releaseResolve();
			for (let i = 0; i < 20 && !handle.windowCache.has("p/m"); i++) await new Promise((resolve) => setImmediate(resolve));
			await dispatch(listener, sid, 1_000);
			const session = sessions.get(sid);
			assert.equal(liveNudges(session).length, 1, "the deferred nudge lands once the gate opens");
			assert.match(liveNudgeTexts(session)[0], /Advisory nudge/u);
			assert.equal(resolves.length, 1, "no further resolves after the settle");
		} finally {
			releaseResolve();
			rmSync(cfg.trimStateDir, { recursive: true, force: true });
		}
	});

	test("below-line sweep clears an orphaned nudge with no recorded episode", async () => {
		const { ctx, hooks, sessions } = nudgeCtx();
		const cfg = nudgeConfig();
		const handle = applyContextTrim(ctx, cfg);
		const listener = hooks["llm/stream"];
		handle.windowCache.set("p/m", { windowTokens: 100_000, at: Date.now() });
		const sid = "sess-nudge-orphan-below";
		try {
			await dispatch(listener, sid, 70_000);
			const session = sessions.get(sid);
			await dispatch(listener, sid, 70_000);
			assert.equal(liveNudges(session).length, 1);
			await dispatch(listener, sid, 10_000); // pressure lags one dispatch: wire is still above the line
			handle.advisoryNudgeBySession.clear(); // simulate an LRU eviction / process restart
			await dispatch(listener, sid, 10_000);
			assert.equal(liveNudges(session).length, 0, "the sweep clears the orphan without an episode");
			assert.equal(pruneEvents(session).length, 1);
			assert.match(readFileSync(join(cfg.trimStateDir, "decisions.log"), "utf8"), /advisory-nudge below-line .*pruned=1/u);
		} finally {
			rmSync(cfg.trimStateDir, { recursive: true, force: true });
		}
	});
	test("a recorded seq outside the scan window is still cleared below the line", async () => {
		const { ctx, hooks, sessions } = nudgeCtx();
		const cfg = nudgeConfig();
		const handle = applyContextTrim(ctx, cfg);
		const listener = hooks["llm/stream"];
		handle.windowCache.set("p/m", { windowTokens: 100_000, at: Date.now() });
		const sid = "sess-nudge-out-of-window";
		try {
			await dispatch(listener, sid, 70_000);
			const session = sessions.get(sid);
			await dispatch(listener, sid, 70_000);
			for (let i = 0; i < 60; i++) session.append("user/message", { role: "user", content: [{ type: "text", text: "filler " + i }], source: { kind: "user" } });
			assert.equal(liveNudges(session).length, 1, "the nudge is live but outside the 50-node tail window");
			await dispatch(listener, sid, 10_000); // above-line wire: in-band quiet
			await dispatch(listener, sid, 10_000); // below-line wire: the union reaches the recorded seq
			assert.equal(liveNudges(session).length, 0, "the out-of-window nudge was pruned via the recorded seq");
			assert.equal(pruneEvents(session).length, 1);
		} finally {
			rmSync(cfg.trimStateDir, { recursive: true, force: true });
		}
	});
	test("an already-consumed prior seq is skipped, not re-shadowed", async () => {
		const { ctx, hooks, sessions } = nudgeCtx();
		const cfg = nudgeConfig();
		const handle = applyContextTrim(ctx, cfg);
		const listener = hooks["llm/stream"];
		handle.windowCache.set("p/m", { windowTokens: 100_000, at: Date.now() });
		const sid = "sess-nudge-consumed";
		try {
			await dispatch(listener, sid, 70_000);
			const session = sessions.get(sid);
			await dispatch(listener, sid, 70_000);
			const nudgeSeq = liveNudges(session)[0].seq;
			session.surface.nodes = session.surface.nodes.filter((seq) => seq !== nudgeSeq); // a fold consumed the nudge
			await dispatch(listener, sid, 96_000); // prime the critical-band wire (pressure lags one dispatch)
			await dispatch(listener, sid, 96_000); // band change: the replace path runs on a vanished prior
			assert.equal(liveNudges(session).length, 1);
			assert.match(liveNudgeTexts(session)[0], /CRITICAL/u);
			assert.equal(pruneEvents(session).length, 0, "the vanished seq was not re-shadowed");
			await dispatch(listener, sid, 10_000); // below-line wire prime (critical band stays quiet in-band)
			await dispatch(listener, sid, 10_000);
			assert.equal(liveNudges(session).length, 0);
			assert.equal(pruneEvents(session).length, 1, "the below-line sweep prunes exactly the live nudge");
		} finally {
			rmSync(cfg.trimStateDir, { recursive: true, force: true });
		}
	});
	test("retiring a nudge pairs the metering prune with a surfaceOp replacement: zero churn afterwards", async () => {
		const { ctx, hooks, sessions } = nudgeCtx();
		const cfg = nudgeConfig();
		const handle = applyContextTrim(ctx, cfg);
		const listener = hooks["llm/stream"];
		handle.windowCache.set("p/m", { windowTokens: 100_000, at: Date.now() });
		const sid = "sess-nudge-retire";
		try {
			await dispatch(listener, sid, 70_000); // prime the above-line wire (pressure lags one dispatch)
			await dispatch(listener, sid, 70_000); // the nudge speaks
			const session = sessions.get(sid);
			assert.equal(liveNudges(session).length, 1);
			await dispatch(listener, sid, 10_000); // pressure lags one dispatch: still above-line in-band
			await dispatch(listener, sid, 10_000); // below-line wire: retire it
			assert.equal(liveNudges(session).length, 0);
			assert.equal(pruneEvents(session).length, 1, "one point prune");
			const pairs = session.events.filter((e) => e?.opts?.surfaceOp?.op === "replace");
			assert.equal(pairs.length, 1, "the metering prune is paired with a surfaceOp replacement");
			assert.equal(pairs[0].opts.surfaceOp.startSeq, pairs[0].opts.surfaceOp.endSeq, "point replacement");
			assert.match(String(pairs[0].data?.id ?? ""), /^trim_retired_nudge_/u);
			const stubText = pairs[0].data?.content?.[0]?.text ?? "";
			assert.ok(!stubText.startsWith("[SWITCHMAN:TRIM] Advisory nudge"), "stub escapes nudgeScan signatures");
			const seqBefore = session.seq;
			await dispatch(listener, sid, 10_000); // next below-line boundary
			assert.equal(pruneEvents(session).length, 1, "no duplicate prune on the next boundary");
			assert.equal(session.events.filter((e) => e?.opts?.surfaceOp?.op === "replace").length, 1, "no duplicate replacement");
			assert.equal(session.seq, seqBefore, "the retired nudge produces zero per-step churn");
		} finally {
			rmSync(cfg.trimStateDir, { recursive: true, force: true });
		}
	});
	test("clearing multiple live nudges prunes each seq with a point range", async () => {
		const { ctx, hooks, sessions } = nudgeCtx();
		const cfg = nudgeConfig();
		const handle = applyContextTrim(ctx, cfg);
		const listener = hooks["llm/stream"];
		handle.windowCache.set("p/m", { windowTokens: 100_000, at: Date.now() });
		const sid = "sess-nudge-multi";
		try {
			await dispatch(listener, sid, 70_000); // high band: the second dispatch stays throttled
			const session = sessions.get(sid);
			await dispatch(listener, sid, 70_000);
			session.append("user/message", { id: "trim_nudge_manual", role: "user", content: [{ type: "text", text: "[SWITCHMAN:TRIM] Advisory nudge — stale duplicate" }], source: { kind: "user" } });
			assert.equal(liveNudges(session).length, 2);
			await dispatch(listener, sid, 10_000); // above-line wire: in-band quiet
			await dispatch(listener, sid, 10_000); // below-line wire: sweep prunes both
			assert.equal(liveNudges(session).length, 0);
			const prunes = pruneEvents(session);
			assert.equal(prunes.length, 2, "one point-range prune event per live seq");
			for (const event of prunes) {
				assert.equal(event.data.shadowedRange.start, event.data.shadowedRange.end, "point range only");
				assert.equal(event.data.shadowedSeqs.length, 1);
				assert.equal(event.data.shadowedTokenCount, 1);
			}
		} finally {
			rmSync(cfg.trimStateDir, { recursive: true, force: true });
		}
	});
});
