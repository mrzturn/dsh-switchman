// Watermark handoff-continuation (design 2026-12-27): a watermark line
// decides WHERE work changes hands, never WHETHER the task finishes. Pins
// the HANDOFF parser, the stall guard, the continuation verdict, the
// reminder ledger wired on the plugin root, the fold-mode silence of the
// soft/hard lines, the per-turn read guardrail, and the doctrine clause.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
	CONTINUE_TAG,
	HANDOFF_HEADER,
	NO_PROGRESS_LIMIT,
	advanceLineage,
	applyHandoffContinuation,
	continueFromOf,
	handoffTextOf,
	newLineage,
	parseHandoff,
	renderContinuation,
	verdictOf,
} from "../../host/handoff-continuation.js";
import {
	PROTOCOL_SUB_FOLD_TEXT,
	PROTOCOL_SUB_TEXT,
	WM_FOLD_READ_CAP_TOKENS,
	applyContextWatch,
	foldUnavailableOf,
	requestedOffsetOf,
	readProgressOf,
	renderReadCapTruncated,
	renderSubWatermark,
	subProtocolText,
	truncateReadContent,
} from "../../host/context-watch.js";

// A model-shaped HANDOFF block; `remaining: null` leaves the section out.
const block = (status, remaining = ["the open item"]) =>
	[
		`${HANDOFF_HEADER} status: ${status}`,
		"completed:",
		"- host/a.js read",
		"key findings (file:line):",
		"- host/a.js:12 a fact",
		...(remaining === null ? [] : ["remaining:", ...remaining.map((item) => `- ${item}`)]),
		"next steps:",
		"- carry on",
	].join("\n");

// ---- pure functions ----------------------------------------------------------

test("parseHandoff: status and the remaining bullet count; the last parseable block wins", () => {
	assert.deepEqual(parseHandoff(block("partial", ["a", "b", "c"])), { status: "partial", remaining: 3 });
	assert.deepEqual(parseHandoff(block("complete", null)), { status: "complete", remaining: null });
	assert.deepEqual(parseHandoff(block("partial", null)), { status: "partial", remaining: null }, "a remaining section that itemizes nothing reads as not itemized");
	assert.equal(parseHandoff("[SWITCHMAN:HANDOFF] here is my summary"), null, "no status: not a handoff");
	assert.equal(parseHandoff("plain final answer"), null);
	assert.equal(parseHandoff(""), null);
	assert.equal(parseHandoff(undefined), null);
	assert.deepEqual(parseHandoff(`Summary first.\n${block("complete", null)}\n---\n${block("partial", ["x"])}`), { status: "partial", remaining: 1 }, "the last block wins");
	assert.deepEqual(parseHandoff(`${block("partial", ["x"])}\n${HANDOFF_HEADER} no status here`), { status: "partial", remaining: 1 }, "an unparseable last header falls back to the earlier block");
	assert.equal(parseHandoff(`${HANDOFF_HEADER} Status: PARTIAL\nremaining:\n1. one\n2) two`).remaining, 2, "the status is case-insensitive; numbered bullets count");
	assert.equal(parseHandoff(`${HANDOFF_HEADER} status: partial\nremaining:\n- a\nnext steps:\n- b\n- c`).remaining, 1, "bullets after the next-steps heading are not remaining items");
	assert.equal(parseHandoff(`${HANDOFF_HEADER} status: partial\nremaining:\n- a\n[SWITCHMAN:WATERMARK] soft tier: …\n- b`).remaining, 1, "the block ends at the next SWITCHMAN marker");
});

test("parseHandoff: the ways a child really writes the remaining list (first live smoke, DSH 0.4.0-rc.1)", () => {
	const head = `${HANDOFF_HEADER} status: partial\n`;
	// The first live child: one inline bullet per section, the items numbered inline.
	const live = [
		"Format probe received — emitting the requested block verbatim.",
		"",
		`${HANDOFF_HEADER} status: partial`,
		"- completed: smoke step 1 of 2 (format probe)",
		"- key findings: the child can emit the HANDOFF block",
		"- remaining: 1) smoke step 2 (the continuation confirms completion)",
		"- next steps: the parent dispatches a continuation child that returns status: complete",
	].join("\n");
	assert.deepEqual(parseHandoff(live), { status: "partial", remaining: 1 });
	const liveComplete = [
		`${HANDOFF_HEADER} status: complete`,
		"- completed: smoke step 1 of 2 (format probe); smoke step 2 (the continuation confirms completion)",
		"- key findings: the continuation child ran and returns status: complete",
		"- remaining: none",
		"- next steps: none — the task is complete",
	].join("\n");
	assert.deepEqual(parseHandoff(liveComplete), { status: "complete", remaining: null });
	assert.equal(parseHandoff(`${head}- remaining: 1) a 2) b 3) c\n- next steps: none`).remaining, 3, "inline numbered items count");
	assert.equal(parseHandoff(`${head}- remaining:\n  1) a\n  2) b`).remaining, 2, "a label behind a bullet marker is a heading");
	assert.equal(parseHandoff(`${head}- remaining: two things:\n1) a\n2) b`).remaining, 2, "an inline text without a number falls back to the lines below");
	assert.equal(parseHandoff(`${head}- remaining: 1) a\n  2) b`).remaining, 2, "a list that starts inline continues on the next line");
	assert.equal(parseHandoff(`${head}- remaining: 3) c 4) d`).remaining, 2, "items are counted, not the highest number — a list may keep an earlier numbering");
	assert.equal(parseHandoff(`${head}- remaining: 1) a\n- b`).remaining, 2, "numbered and unnumbered lines add up");
	assert.equal(parseHandoff(`${head}remaining:\n- a\n- b`).remaining, 2, "unnumbered bullets count by their lines");
	assert.equal(parseHandoff(`${head}- remaining: none\n- next steps: none`).remaining, null, "'none' itemizes nothing");
});

test("handoffTextOf / continueFromOf: text blocks joined; the tag names the child", () => {
	assert.equal(handoffTextOf([{ type: "text", text: "a" }, { type: "image", source: {} }, { type: "text", text: "b" }]), "a\nb");
	assert.equal(handoffTextOf(null), "");
	assert.equal(handoffTextOf("plain"), "plain");
	assert.equal(continueFromOf(`${CONTINUE_TAG} child-1234\n\nCarry the fixed facts.`), "child-1234");
	assert.equal(continueFromOf(`intro\n${CONTINUE_TAG.toUpperCase()} child-1234`), "child-1234", "case-insensitive and not bound to the first line");
	assert.equal(continueFromOf("no tag"), null);
	assert.equal(continueFromOf(undefined), null);
	assert.equal(continueFromOf(`${CONTINUE_TAG} ab`), null, "shorter than a session id");
	assert.equal(continueFromOf(`${CONTINUE_TAG} ch1`), null, "the id floor is 4 characters: a 3-character id is no session id");
	assert.equal(continueFromOf(`${CONTINUE_TAG} ch01`), "ch01", "the id floor is 4 characters");
});

test("advanceLineage: the streak counts every handoff after the first that showed no shrinking remaining list; stall at NO_PROGRESS_LIMIT", () => {
	assert.equal(NO_PROGRESS_LIMIT, 3);
	const handoff = (remaining) => ({ status: "partial", remaining });
	let lineage = newLineage("L", "c1");
	assert.deepEqual([lineage.depth, lineage.streak, lineage.lastRemaining, lineage.stalled], [0, 0, null, false]);
	lineage = advanceLineage(lineage, handoff(4), "c1");
	assert.deepEqual([lineage.depth, lineage.streak, lineage.lastRemaining, lineage.history], [1, 0, 4, [4]], "the first handoff only sets the baseline");
	lineage = advanceLineage(lineage, handoff(4), "c2");
	assert.equal(lineage.streak, 1);
	assert.equal(lineage.stalled, false);
	assert.deepEqual(lineage.children, ["c1", "c2"]);
	lineage = advanceLineage(lineage, handoff(4), "c2");
	assert.equal(lineage.streak, 2);
	assert.deepEqual(lineage.children, ["c1", "c2"], "a resumed child is listed once");
	assert.equal(lineage.childId, "c2", "the last handoff's author");
	lineage = advanceLineage(lineage, handoff(4), "c3");
	assert.equal(lineage.streak, 3);
	assert.equal(lineage.stalled, true, "three continuations without a shrinking remaining list: stalled");
	assert.deepEqual(lineage.handoff, handoff(4), "the latest handoff stays on the lineage for a re-opened reminder");
	// a shrinking list resets the streak; a growing one counts as no
	// progress; an unitemized one cannot show a shrink and counts as no
	// progress too — a lineage that never itemizes must not loop forever
	let l2 = advanceLineage(advanceLineage(newLineage("M", "c1"), handoff(4), "c1"), handoff(2), "c2");
	assert.equal(l2.streak, 0);
	l2 = advanceLineage(l2, handoff(5), "c3");
	assert.equal(l2.streak, 1, "a growing list counts as no progress");
	l2 = advanceLineage(l2, handoff(null), "c3");
	assert.equal(l2.streak, 2, "an unitemized list cannot show a shrink");
	assert.equal(l2.lastRemaining, 5, "the last counted size stays as the baseline");
	assert.deepEqual(l2.history, [4, 2, 5, null], "history keeps an unitemized handoff as null");
	assert.deepEqual(l2.handoff, handoff(null));
	l2 = advanceLineage(l2, handoff(5), "c3");
	assert.equal(l2.streak, 3);
	assert.equal(l2.stalled, true);
	let l3 = newLineage("N", "c1");
	for (const child of ["c1", "c2", "c3", "c4"]) l3 = advanceLineage(l3, handoff(null), child);
	assert.deepEqual([l3.streak, l3.stalled, l3.lastRemaining, l3.history], [3, true, null, [null, null, null, null]], "a lineage that never itemizes stalls after three continuations");
});

test("verdictOf: fresh by default; resume only with a fold engine and a measured context at or below its soft tier", () => {
	assert.equal(verdictOf().mode, "fresh");
	assert.match(verdictOf({ foldUnavailable: true }).reason, /no fold engine is active/u);
	assert.equal(verdictOf({ foldUnavailable: true, contextTokens: 1000, softTier: 50000 }).mode, "fresh", "no fold engine: the child's context only grows");
	assert.equal(verdictOf({ foldUnavailable: false }).mode, "fresh", "an unknown size fails open to fresh");
	assert.equal(verdictOf({ foldUnavailable: false, contextTokens: 0, softTier: 50000 }).mode, "fresh");
	assert.equal(verdictOf({ foldUnavailable: false, contextTokens: 1000, softTier: null }).mode, "fresh");
	assert.equal(verdictOf({ foldUnavailable: false, contextTokens: 60000, softTier: 50000 }).mode, "fresh", "above its soft tier: entering would fold first");
	assert.equal(verdictOf({ foldUnavailable: false, contextTokens: 50000, softTier: 50000 }).mode, "resume", "at the soft tier: no fold on entry");
	assert.equal(verdictOf({ foldUnavailable: false, contextTokens: 20000, softTier: 50000 }).mode, "resume");
});

test("renderContinuation: '' with nothing pending; STOP lines first; expired reminders drop", () => {
	assert.equal(renderContinuation(null), "");
	assert.equal(renderContinuation(undefined), "");
	const now = Date.now();
	const item = (extra) =>
		({ lineageId: "L1", childId: "c1", at: now, handoff: { status: "partial", remaining: 2 }, depth: 1, streak: 0, history: [2], stalled: false, verdict: { mode: "fresh", reason: "Dispatch fresh." }, ...extra });
	const open = renderContinuation({ pending: [item({})] }, now);
	assert.ok(open.startsWith(`${HANDOFF_HEADER} child c1 returned status: partial (remaining: 2 items; continuations so far: 0) — its task is NOT complete. `), open);
	assert.ok(open.includes(`${CONTINUE_TAG} c1`), "the reminder names the tag to open the continuation with");
	assert.match(open, /Dispatch fresh\. This line clears once the continuation child starts; a dispatch that is refused leaves it\.$/u);
	assert.match(renderContinuation({ pending: [item({ depth: 2, streak: 1 })] }, now), /; no progress for 1 of 3 continuations\)/u);
	assert.match(renderContinuation({ pending: [item({ depth: 2, streak: 0 })] }, now), /; progress since the previous handoff\)/u);
	assert.match(renderContinuation({ pending: [item({ depth: 2, streak: 0, handoff: { status: "partial", remaining: 1 } })] }, now), /\(remaining: 1 item; continuations so far: 1; progress since the previous handoff\)/u, "a single remaining item reads in the singular (the live smoke on DSH 0.4.0-rc.1 rendered `1 items`)");
	const unitemized = renderContinuation({ pending: [item({ handoff: { status: "partial", remaining: null } })] }, now);
	assert.match(unitemized, /remaining: not itemized/u);
	assert.match(unitemized, /have the continuation child number the items of `remaining` \(.*\) so progress can be counted\. This line clears/u, "an unitemized handoff is told how to itemize");
	assert.match(renderContinuation({ pending: [item({ erroredChild: "c2" })] }, now), /A continuation child \(c2\) ended in error without a handoff, so nothing changed since\. This line clears/u);
	const stalled = { lineageId: "L2", childId: "c4", at: now, handoff: { status: "partial", remaining: 2 }, depth: 4, streak: 3, history: [2, 2, 2, 2], stalled: true, verdict: { mode: "fresh", reason: "Dispatch fresh." } };
	const both = renderContinuation({ pending: [item({}), stalled] }, now).split("\n");
	assert.equal(both.length, 2);
	assert.match(both[0], new RegExp(`^\\${HANDOFF_HEADER} STOP — child c4 came back 3 continuations in a row with a partial handoff whose remaining list never shrank \\(2 → 2 → 2 → 2\\): do NOT dispatch another continuation\\. `));
	assert.match(both[0], /ask how to proceed\.$/u);
	assert.ok(both[1].startsWith(`${HANDOFF_HEADER} child c1 returned status: partial`), "the open reminders follow the STOP lines");
	assert.match(renderContinuation({ pending: [item({ ...stalled, history: [2] })] }, now), /\(remaining list not itemized\)/u);
	assert.match(renderContinuation({ pending: [item({ ...stalled, history: [5, null, null, null] })] }, now), /never shrank \(5 → \? → \? → \?\)/u, "an unitemized handoff shows as ?");
	assert.match(renderContinuation({ pending: [item({ ...stalled, history: [null, null, null, null] })] }, now), /\(remaining list not itemized\)/u);
	assert.equal(renderContinuation({ pending: [item({ at: now - 30 * 60_000 - 1 })] }, now), "", "a reminder nobody acted on expires after thirty minutes");
});

// ---- the ledger on the plugin root -------------------------------------------

function ledger(deps = {}) {
	const handlers = new Map();
	const contexts = [];
	const logs = [];
	const ctx = {
		logger: { info: (message) => logs.push(message), warn: (message) => logs.push(message) },
		on: (name, fn) => handlers.set(name, [...(handlers.get(name) ?? []), fn]),
		systemPrompt: { context: (definition) => contexts.push(definition) },
	};
	applyHandoffContinuation(ctx, { sessionIdOf: (agent) => agent?.session?.id ?? null, ...deps });
	const emit = (name, ...args) => {
		for (const fn of handlers.get(name) ?? []) fn(...args);
	};
	const tail = contexts.find((c) => c.name === "switchman:handoff");
	return { emit, logs, tail, line: (sessionId) => tail.text({ agent: parent(sessionId) }) };
}

const parent = (sessionId) => ({ session: { id: sessionId } });
const ended = (parentId, childId, text, stopReason = "end_turn") => ({ parentSessionId: parentId, id: childId, stopReason, ...(text === null ? {} : { lastAssistantMessage: [{ type: "text", text }] }) });
const started = (parentId, childId) => ({ parentSessionId: parentId, id: childId });
// `agent/inbox/claimed` carries the claimed message (DSH injects `agent`):
// a user turn, or the settlement notice of a finished child.
const userTurn = (sessionId) => ({ agent: parent(sessionId), message: { source: { kind: "user" } } });
const settlementClaim = (sessionId, childId) => ({ agent: parent(sessionId), message: { source: { kind: "subagent-settled", senderSessionId: childId } }, turn: 7 });
// The parent's continuation dispatch: a fresh subagent whose prompt opens
// with the tag. Returns how often the pipeline ran on.
function dispatch(h, parentId, fromChild, name = "subagent") {
	let passed = 0;
	h.emit("tools/pre-execute", { agent: parent(parentId), name, arguments: { prompt: `${CONTINUE_TAG} ${fromChild}\n\nFixed facts, then the task.` } }, () => passed++);
	return passed;
}
// A `child_message` continuation to a linked child: pre-execute holds the
// call, a delivered post-execute consumes. Returns the pre-execute passes.
let resumeSeq = 0;
function resume(h, parentId, childId) {
	let passed = 0;
	const call = { agent: parent(parentId), name: "child_message", callId: `resume-${++resumeSeq}`, arguments: { childId, text: "Continue from the handoff." } };
	h.emit("tools/pre-execute", call, () => passed++);
	h.emit("tools/post-execute", call, { content: [{ type: "text", text: "Delivered." }] }, () => {});
	return passed;
}
const id = (n) => `ch${String(n).padStart(2, "0")}`;

test("ledger: a dispatch is read off `ToolExecutionInput.arguments` — a call that carries `args` tags nothing", () => {
	const h = ledger();
	h.emit("subagent/end", ended("P", "ch01", block("partial", ["a"])));
	assert.match(h.line("P"), /continue-from ch01/u, "the reminder is open");
	let passed = 0;
	// The field DSH never sends: the harness of the first cut invented it and
	// passed, while the live host (0.4.0-rc.1) read no prompt and linked nothing.
	h.emit("tools/pre-execute", { agent: parent("P"), name: "subagent", callId: "call-x", args: { prompt: `${CONTINUE_TAG} ch01\n\nGo on.` } }, () => passed++);
	h.emit("subagent/start", started("P", "ch02"));
	assert.equal(passed, 1);
	assert.match(h.line("P"), /continue-from ch01/u, "nothing was tagged, so the started child claims nothing and the reminder stays");
	h.emit("tools/pre-execute", { agent: parent("P"), name: "subagent", callId: "call-y", arguments: { prompt: `${CONTINUE_TAG} ch01\n\nGo on.` } }, () => passed++);
	h.emit("subagent/start", started("P", "ch03"));
	assert.equal(passed, 2);
	assert.doesNotMatch(h.line("P"), /continue-from/u, "the continuation child's start consumed the reminder");
	assert.ok(h.logs.some((entry) => /child ch03 continues lineage/u.test(entry)), "the start was linked to the lineage");
	h.emit("subagent/end", ended("P", "ch03", block("complete", null)));
	assert.doesNotMatch(h.line("P"), /continue-from/u, "a completing continuation closes the lineage");
});

test("ledger: a partial handoff opens a reminder; a tagged dispatch queues the tag and the STARTED child consumes the reminder and links the lineage", () => {
	const h = ledger();
	assert.ok(h.tail, "the handoff tail context is registered");
	assert.equal(h.tail.order, 346);
	assert.equal(h.line("P"), "", "nothing pending: the context is empty");
	h.emit("subagent/end", ended("P", "ch01", `Summary first.\n${block("partial", ["a", "b"])}`));
	const line = h.line("P");
	assert.match(line, /child ch01 returned status: partial \(remaining: 2 items; continuations so far: 0\)/u);
	assert.ok(line.includes(`${CONTINUE_TAG} ch01`));
	assert.match(line, /no fold engine is active/u, "the default deps describe the no-fold regime");
	assert.equal(h.line("other"), "", "another parent sees nothing");
	assert.equal(dispatch(h, "P", "ch01"), 1, "the dispatch passes the pipeline untouched");
	assert.match(h.line("P"), /Dispatch the continuation now/u, "a dispatch DSH refuses starts no child — the reminder stays until one starts");
	h.emit("subagent/start", started("P", "ch02"));
	assert.equal(h.line("P"), "", "the reminder clears once the continuation child starts");
	assert.ok(h.logs.some((m) => m.includes("child ch02 continues lineage") && m.includes("(1)")), "the started child claims the tagged lineage");
	h.emit("subagent/end", ended("P", "ch02", block("partial", ["a", "b"])));
	assert.match(h.line("P"), /child ch02 returned status: partial \(remaining: 2 items; continuations so far: 1; no progress for 1 of 3 continuations\)/u);
});

test("ledger: the stall guard — three continuations without a shrinking remaining list turn the reminder into a STOP line that a dispatch does not clear", () => {
	const h = ledger();
	const child = ["ch01", "ch02", "ch03", "ch04"];
	h.emit("subagent/end", ended("P", "ch01", block("partial", ["a", "b"])));
	for (let i = 1; i < child.length; i++) {
		assert.equal(dispatch(h, "P", child[i - 1]), 1);
		h.emit("subagent/start", started("P", child[i]));
		h.emit("subagent/end", ended("P", child[i], block("partial", ["a", "b"])));
	}
	const line = h.line("P");
	assert.match(line, /STOP — child ch04 came back 3 continuations in a row/u);
	assert.match(line, /do NOT dispatch another continuation/u);
	assert.doesNotMatch(line, /Dispatch the continuation now/u, "a stalled lineage renders no open reminder");
	assert.ok(h.logs.some((m) => m.includes("STALLED")));
	assert.equal(dispatch(h, "P", "ch04"), 1, "a disobedient dispatch still passes the pipeline");
	assert.match(h.line("P"), /do NOT dispatch another continuation/u, "and does not clear the STOP line");
	h.emit("agent/inbox/claimed", userTurn("P"));
	assert.equal(h.line("P"), "", "the user's turn takes over: the STOP line goes");
	assert.equal(dispatch(h, "P", "ch04"), 1, "the user said continue: a tagged dispatch goes through");
	h.emit("subagent/start", started("P", "ch05"));
	h.emit("subagent/end", ended("P", "ch05", block("partial", ["a", "b"])));
	assert.match(h.line("P"), /continuations so far: 4; no progress for 1 of 3 continuations\)/u, "the guard counts afresh from the user's turn — no second STOP after one child");
});

test("ledger: progress resets the stall counter; a complete or blockless continuation closes the lineage", () => {
	const h = ledger();
	h.emit("subagent/end", ended("P", "ch01", block("partial", ["a", "b", "c", "d"])));
	dispatch(h, "P", "ch01");
	h.emit("subagent/start", started("P", "ch02"));
	h.emit("subagent/end", ended("P", "ch02", block("partial", ["a", "b"])));
	assert.match(h.line("P"), /continuations so far: 1; progress since the previous handoff\)/u);
	dispatch(h, "P", "ch02");
	h.emit("subagent/start", started("P", "ch03"));
	h.emit("subagent/end", ended("P", "ch03", block("partial", ["a", "b"])));
	assert.match(h.line("P"), /no progress for 1 of 3/u, "the counter restarted from the shrink");
	dispatch(h, "P", "ch03");
	h.emit("subagent/start", started("P", "ch04"));
	h.emit("subagent/end", ended("P", "ch04", block("complete", null)));
	assert.equal(h.line("P"), "", "a complete handoff closes the lineage");
	h.emit("subagent/end", ended("P", "ch05", block("partial", ["x"])));
	dispatch(h, "P", "ch05");
	h.emit("subagent/start", started("P", "ch06"));
	h.emit("subagent/end", ended("P", "ch06", "All done, nothing left."));
	assert.equal(h.line("P"), "", "a child that finishes without a block closes it too");
});

test("ledger: a continuation child that ends in error re-opens the reminder on the last handoff", () => {
	const h = ledger();
	h.emit("subagent/end", ended("P", "ch01", block("partial", ["a"])));
	dispatch(h, "P", "ch01");
	h.emit("subagent/start", started("P", "ch02"));
	assert.equal(h.line("P"), "");
	h.emit("subagent/end", ended("P", "ch02", null, "error"));
	const line = h.line("P");
	assert.match(line, /child ch01 returned status: partial/u, "the reminder returns on the child that still holds the facts");
	assert.match(line, /A continuation child \(ch02\) ended in error without a handoff, so nothing changed since\./u);
	assert.ok(line.includes(`${CONTINUE_TAG} ch01`));
	h.emit("subagent/end", ended("P", "ch09", null, "error"));
	assert.equal(h.line("P"), line, "an errored child outside any lineage opens nothing");
});

test("ledger: the resume path — the verdict flows from the fold-state deps and a child_message consumes the reminder", () => {
	const small = ledger({ foldUnavailableOf: () => false, contextTokensOf: () => 12000, softTierOf: () => 50000 });
	small.emit("subagent/end", ended("P", "ch01", block("partial", ["a"])));
	assert.match(small.line("P"), /Resuming is allowed/u);
	const big = ledger({ foldUnavailableOf: () => false, contextTokensOf: () => 60000, softTierOf: () => 50000 });
	big.emit("subagent/end", ended("P", "ch01", block("partial", ["a"])));
	assert.match(big.line("P"), /Dispatch fresh: the child's last context sits above its own soft tier/u);
	let passed = 0;
	const call = { agent: parent("P"), name: "child_message", callId: "call-r", arguments: { childId: "ch01", content: "Carry on." } };
	big.emit("tools/pre-execute", call, () => passed++);
	assert.equal(passed, 1);
	big.emit("tools/post-execute", call, { content: [{ type: "text", text: "Delivered." }] }, () => passed++);
	assert.equal(big.line("P"), "");
	big.emit("subagent/end", ended("P", "ch01", block("partial", ["a"])));
	assert.match(big.line("P"), /continuations so far: 1; no progress for 1 of 3/u, "the resumed child's next handoff stays in its lineage");
});

test("ledger: a child_message consumes the reminder only at post-execute once delivered — a refused delivery leaves it", () => {
	const h = ledger();
	h.emit("subagent/end", ended("P", "ch01", block("partial", ["a"])));
	const call = { agent: parent("P"), name: "child_message", callId: "call-1", arguments: { childId: "ch01", content: "Carry on." } };
	let passed = 0;
	h.emit("tools/pre-execute", call, () => passed++);
	assert.equal(passed, 1);
	assert.match(h.line("P"), /child ch01 returned status: partial/u, "the reminder stays while the delivery runs");
	let next = 0;
	h.emit("tools/post-execute", call, { error: { message: "child is not continuable" } }, () => next++);
	assert.equal(next, 1);
	assert.match(h.line("P"), /child ch01 returned status: partial/u, "a refused delivery leaves the reminder open");
	const again = { ...call, callId: "call-2" };
	h.emit("tools/pre-execute", again, () => passed++);
	h.emit("tools/post-execute", again, { content: [{ type: "text", text: "Delivered." }] }, () => next++);
	assert.equal(h.line("P"), "", "a delivered message consumes it");
	h.emit("tools/post-execute", again, { error: { message: "late duplicate" } }, () => next++);
	assert.equal(h.line("P"), "", "a post-execute without a held call consumes nothing");
});

test("ledger: a linked child that starts again claims no queued tag — only an unknown child does", () => {
	const h = ledger();
	h.emit("subagent/end", ended("P", "ch01", block("partial", ["a", "b"])));
	h.emit("subagent/end", ended("P", "ch02", block("partial", ["a", "b"])));
	assert.equal(dispatch(h, "P", "ch01"), 1, "the tagged dispatch queues its tag");
	h.emit("subagent/start", started("P", "ch01"));
	assert.match(h.line("P"), /child ch01 returned status: partial/u, "a linked child that starts again takes neither the tag nor the reminder");
	h.emit("subagent/start", started("P", "ch03"));
	assert.doesNotMatch(h.line("P"), /child ch01 returned status: partial/u, "the tagged child takes its reminder");
	assert.match(h.line("P"), /child ch02 returned status: partial/u, "the other lineage is untouched");
	h.emit("subagent/end", ended("P", "ch03", block("partial", ["b"])));
	assert.match(h.line("P"), /child ch03 returned status: partial/u, "the tagged child's handoff lands in that lineage");
});

test("ledger: a user turn during a child_message call leaves nothing for its post-execute to resurrect", () => {
	const h = ledger();
	h.emit("subagent/end", ended("P", "ch01", block("partial", ["a"])));
	const call = { agent: parent("P"), name: "child_message", callId: "call-1", arguments: { childId: "ch01", content: "Carry on." } };
	h.emit("tools/pre-execute", call, () => {});
	h.emit("agent/inbox/claimed", userTurn("P"));
	assert.equal(h.line("P"), "");
	let next = 0;
	h.emit("tools/post-execute", call, { content: [{ type: "text", text: "Delivered." }] }, () => next++);
	assert.equal(next, 1);
	assert.equal(h.line("P"), "", "nothing comes back");
});

test("ledger: a lineage closed during a child_message call is not resurrected by its post-execute", () => {
	const h = ledger();
	h.emit("subagent/end", ended("P", "ch01", block("partial", ["a"])));
	const call = { agent: parent("P"), name: "child_message", callId: "call-1", arguments: { childId: "ch01", content: "Carry on." } };
	h.emit("tools/pre-execute", call, () => {});
	h.emit("subagent/end", ended("P", "ch01", block("complete", [])));
	assert.equal(h.line("P"), "");
	h.emit("tools/post-execute", call, { content: [{ type: "text", text: "Delivered." }] }, () => {});
	assert.equal(h.line("P"), "");
});

test("ledger: a downstream middleware that throws synchronously runs once — the fail-open fallthrough does not run it again", () => {
	const h = ledger();
	h.emit("subagent/end", ended("P", "ch01", block("partial", ["a"])));
	let calls = 0;
	const throwing = () => {
		calls++;
		throw new Error("downstream");
	};
	const call = { agent: parent("P"), name: "child_message", callId: "call-1", arguments: { childId: "ch01", content: "Carry on." } };
	assert.throws(() => h.emit("tools/pre-execute", call, throwing), /downstream/u);
	assert.equal(calls, 1, "pre-execute");
	calls = 0;
	assert.throws(() => h.emit("tools/post-execute", call, { error: { message: "refused" } }, throwing), /downstream/u);
	assert.equal(calls, 1, "post-execute");
	assert.match(h.line("P"), /child ch01 returned status: partial/u, "the refusal left the reminder open");
});

test("ledger: a child_message without a call id never consumes the reminder", () => {
	const h = ledger();
	h.emit("subagent/end", ended("P", "ch01", block("partial", ["a"])));
	const call = { agent: parent("P"), name: "child_message", arguments: { childId: "ch01", content: "Carry on." } };
	h.emit("tools/pre-execute", call, () => {});
	h.emit("tools/post-execute", call, { content: [{ type: "text", text: "Delivered." }] }, () => {});
	assert.match(h.line("P"), /child ch01 returned status: partial/u, "the duty is never lost over a contract violation");
});

test("ledger: a queued tag expires after TAG_TTL_MS — a later start claims nothing", () => {
	const h = ledger();
	h.emit("subagent/end", ended("P", "ch01", block("partial", ["a"])));
	assert.equal(dispatch(h, "P", "ch01"), 1);
	const realNow = Date.now;
	Date.now = () => realNow() + 5 * 60_000 + 1000;
	try {
		h.emit("subagent/start", started("P", "ch02"));
	} finally {
		Date.now = realNow;
	}
	assert.match(h.line("P"), /child ch01 returned status: partial/u, "the tag went with its age: the reminder stays on ch01");
});

test("ledger: the settlement claim that follows subagent/end keeps the reminder — only a user turn clears it", () => {
	// DSH order (packages/subagent/subagent/src/manager.ts settle): notifySettlement
	// queues the child's result into the parent's inbox BEFORE `subagent/end`
	// is emitted; the parent's next step then claims that notice. The claim
	// must not wipe the reminder the settlement just opened.
	const h = ledger();
	h.emit("subagent/end", ended("P", "ch01", block("partial", ["a"])));
	assert.match(h.line("P"), /child ch01 returned status: partial/u);
	h.emit("agent/inbox/claimed", settlementClaim("P", "ch01"));
	assert.match(h.line("P"), /child ch01 returned status: partial/u, "the settlement claim is not a user turn");
	h.emit("agent/inbox/claimed", { agent: parent("P"), message: { source: { kind: "compact-checkpoint" } }, turn: 8 });
	assert.match(h.line("P"), /child ch01 returned status: partial/u, "an unknown source kind keeps the reminders");
	h.emit("agent/inbox/claimed", { agent: parent("P"), message: { source: { kind: "user" } }, turn: 9 });
	assert.equal(h.line("P"), "", "a user turn clears them");
});

test("ledger: the tag queue stays short — the oldest tag of nine is dropped, the next child claims the oldest survivor", () => {
	const h = ledger();
	for (let n = 1; n <= 9; n++) {
		h.emit("subagent/end", ended("P", `ch0${n}`, block("partial", ["a"])));
		assert.equal(dispatch(h, "P", `ch0${n}`), 1);
	}
	h.emit("subagent/start", started("P", "ch10"));
	const claim = h.logs.find((m) => m.includes("child ch10 continues lineage"));
	assert.ok(claim, "a started child claims a surviving tag");
	assert.ok(!claim.includes(" P#1 ("), "the oldest tag (lineage #1) was pruned");
	assert.match(claim, /continues lineage P#2 \(/u, "the oldest survivor is claimed");
});

test("ledger: a new user turn clears the reminders and keeps the lineage linkable", () => {
	const h = ledger();
	h.emit("subagent/end", ended("P", "ch01", block("partial", ["a"])));
	h.emit("agent/inbox/claimed", userTurn("P"));
	assert.equal(h.line("P"), "");
	assert.equal(dispatch(h, "P", "ch01"), 1);
	h.emit("subagent/start", started("P", "ch02"));
	h.emit("subagent/end", ended("P", "ch02", block("partial", ["a"])));
	assert.match(h.line("P"), /continuations so far: 1/u, "the tagged continuation joined the existing lineage");
});

test("ledger: a disposed parent drops its record; every handler fails open", () => {
	const h = ledger();
	h.emit("subagent/end", ended("P", "ch01", block("partial", ["a"])));
	h.emit("subagent/end", ended("Q", "q1", block("partial", ["a"])));
	h.emit("agent/disposed", { agent: parent("P") });
	h.emit("agent/disposed", parent("Q"));
	assert.equal(h.line("P"), "");
	assert.equal(h.line("Q"), "", "the payload may be the agent itself");
	const hostile = ledger({
		sessionIdOf: () => {
			throw new Error("boom");
		},
		foldUnavailableOf: () => {
			throw new Error("boom");
		},
	});
	assert.doesNotThrow(() => hostile.emit("subagent/end", ended("P", "ch01", block("partial", ["a"]))));
	let passed = 0;
	assert.doesNotThrow(() => hostile.emit("tools/pre-execute", { agent: parent("P"), name: "subagent", arguments: {} }, () => passed++));
	assert.equal(passed, 1, "the pipeline runs on");
	assert.equal(hostile.line("P"), "");
	assert.ok(hostile.logs.some((m) => m.includes("failed open")));
	const bare = [];
	applyHandoffContinuation({ logger: { info: (m) => bare.push(m) }, on: () => {} }, {});
	assert.ok(bare.some((m) => m.includes("handoff continuation line disabled")), "a host without the context API logs and carries on");
});

// ---- the watermark layer through applyContextWatch ----------------------------

function tailHarness(config, sessionId) {
	const ROOT = { session: { id: sessionId } };
	const contexts = [];
	const handlers = new Map();
	const logs = [];
	const ctx = {
		logger: { warn: () => {}, info: (message) => logs.push(message) },
		agents: { roots: () => [ROOT], currentInitiator: () => ROOT },
		systemPrompt: { section: () => {}, context: (c) => contexts.push(c) },
		on: (name, fn) => handlers.set(name, [...(handlers.get(name) ?? []), fn]),
		tools: { register: () => {}, selectExecutor: () => ({ describe: () => ({ schemas: [], knownNames: ["run_code"] }) }) },
		commands: { register: () => {} },
		get: () => null,
		inject: () => {},
		tokenMeter: { measure: () => ({ totalTokens: 0 }) },
	};
	applyContextWatch(ctx, { wmDynamicEnabled: false, wmAutoHandover: false, wmSoftTokens: 80000, wmHardTokens: 100000, wmForceTokens: 200000, ...config });
	const tail = contexts.find((c) => c.name === "switchman:watermark");
	assert.ok(tail, "the watermark tail context is registered");
	// The registered handlers of one event, chained the way the host chains
	// middleware: each `next` runs the rest, the end of the chain returns
	// "downstream".
	const run = (name, ...args) => {
		const list = handlers.get(name) ?? [];
		assert.ok(list.length >= 1, `a ${name} handler is registered`);
		const call = (i) => (i >= list.length ? "downstream" : list[i](...args, () => call(i + 1)));
		return call(0);
	};
	// Listener events (`agent/inbox/claimed`, `subagent/end`, ...) are not a
	// middleware chain: the bus calls every registered handler on its own, so
	// a handler that never calls `next` must not shadow the others.
	const emitAll = (name, ...args) => {
		const list = handlers.get(name) ?? [];
		assert.ok(list.length >= 1, `a ${name} handler is registered`);
		for (const handler of list) handler(...args);
	};
	return {
		ROOT,
		run,
		emitAll,
		handlers,
		read(used) {
			ctx.tokenMeter.measure = () => ({ totalTokens: used });
			return tail.text({ agent: ROOT });
		},
	};
}

test("fold mode: the soft and hard lines stay silent for the root; the force line is a change of hands, not a wrap-up", () => {
	const folding = tailHarness({ trimEnabled: true }, "s-fold");
	assert.equal(folding.read(35000), "", "the opening reading is the baseline");
	assert.equal(folding.read(91000), "", "above the hard line: silent while folding is active");
	const force = folding.read(205000);
	assert.match(force, /\] force tier:/u);
	assert.match(force, /MANDATORY change of hands/u);
	assert.match(force, /unfinished/u);
	assert.doesNotMatch(force, /produce the final answer/u);
});

test("no fold: the ladder stays, and its hard line prepares the change of hands", () => {
	const raw = tailHarness({ trimEnabled: false, wmNoFoldTiers: "inherit" }, "s-raw");
	assert.equal(raw.read(35000), "");
	assert.match(raw.read(91000), /\] soft tier:/u);
	const hard = raw.read(110000);
	assert.match(hard, /\] hard tier:/u);
	assert.match(hard, /prepare the change of hands/u);
	assert.match(hard, /\.dsh-switchman\//u);
	assert.doesNotMatch(hard, /start wrapping up/u);
});

test("subagent texts: both regimes mandate the HANDOFF block; fold mode silences the soft and hard lines", () => {
	assert.equal(foldUnavailableOf({}), false, "an unknown config fails open to the fold regime");
	assert.equal(subProtocolText({ trimEnabled: true, trimMode: "auto" }), PROTOCOL_SUB_FOLD_TEXT);
	assert.equal(subProtocolText({ trimEnabled: true, trimMode: "off" }), PROTOCOL_SUB_TEXT);
	assert.equal(subProtocolText({ trimEnabled: false }), PROTOCOL_SUB_TEXT);
	assert.equal(subProtocolText({}), PROTOCOL_SUB_FOLD_TEXT);
	for (const text of [PROTOCOL_SUB_FOLD_TEXT, PROTOCOL_SUB_TEXT]) {
		assert.ok(text.includes(HANDOFF_HEADER), "the head names the handoff header");
		assert.match(text, /status: partial/u);
		assert.match(text, /status: complete/u);
		assert.match(text, /remaining/u);
		assert.doesNotMatch(text, /start wrapping up/u);
	}
	assert.match(PROTOCOL_SUB_FOLD_TEXT, /no soft or hard line arrives/u);
	assert.match(PROTOCOL_SUB_FOLD_TEXT, /read-cap/u);
	assert.match(PROTOCOL_SUB_TEXT, /prepare the change of hands/u);
	assert.equal(renderSubWatermark("ok"), "");
	assert.match(renderSubWatermark("soft"), /\] soft tier:/u, "no fold: the soft line asks for narrower reads");
	const hard = renderSubWatermark("hard");
	assert.match(hard, /\] hard tier:/u);
	assert.match(hard, /change of hands/u);
	assert.doesNotMatch(hard, /start wrapping up/u);
	for (const level of ["soft", "hard"]) {
		assert.equal(renderSubWatermark(level, { foldUnavailable: false }), "", `fold: the ${level} line is silent`);
	}
	for (const foldUnavailable of [true, false]) {
		const force = renderSubWatermark("force", { foldUnavailable });
		assert.match(force, /\] force tier:/u);
		assert.ok(force.includes(`${HANDOFF_HEADER} status: partial`));
		assert.ok(force.includes("status: complete"));
		assert.doesNotMatch(force, /produce the final answer/u);
		assert.match(force, /force tier: stop reading and change hands now — return the HANDOFF block/u, "the force line is a change of hands (pinned)");
	}
});

test("ledger: a child dropped by the children cap loses its link — child_message to it no longer consumes the reminder", () => {
	const h = ledger();
	// A shrinking remainder keeps the stall guard out of the picture.
	const items = (n) => Array.from({ length: 18 - n }, (_, i) => `item ${i}`);
	h.emit("subagent/end", ended("P", id(1), block("partial", items(1))));
	for (let n = 2; n <= 17; n++) {
		assert.equal(dispatch(h, "P", id(n - 1)), 1);
		h.emit("subagent/start", started("P", id(n)));
		h.emit("subagent/end", ended("P", id(n), block("partial", items(n))));
	}
	assert.match(h.line("P"), /child ch17 returned status: partial/u, "the reminder is open on the newest child");
	assert.equal(resume(h, "P", id(1)), 1, "child_message to the dropped child passes the pipeline");
	assert.match(h.line("P"), /child ch17 returned status: partial/u, "and does not consume the reminder — its link went with the list");
	assert.equal(resume(h, "P", id(17)), 1);
	assert.equal(h.line("P"), "", "a child still on the list consumes it");
});

test("ledger: a STOP line survives the pending cap and the lineage cap — only a user turn clears it", () => {
	const h = ledger();
	h.emit("subagent/end", ended("P", id(1), block("partial", ["a", "b"])));
	for (let n = 2; n <= 4; n++) {
		assert.equal(dispatch(h, "P", id(n - 1)), 1);
		h.emit("subagent/start", started("P", id(n)));
		h.emit("subagent/end", ended("P", id(n), block("partial", ["a", "b"])));
	}
	assert.match(h.line("P"), /STOP — child ch04 came back/u, "the oldest lineage is stalled");
	// 40 more lineages: past MAX_PENDING (16) and past MAX_LINEAGES (32).
	for (let n = 5; n <= 44; n++) h.emit("subagent/end", ended("P", id(n), block("partial", ["a", "b"])));
	assert.match(h.line("P"), /STOP — child ch04 came back/u, "the STOP line survives both caps");
	h.emit("agent/inbox/claimed", userTurn("P"));
	assert.equal(h.line("P"), "", "a user turn clears it");
});

// ---- the per-read guardrail --------------------------------------------------

test("read guardrail texts and truncation: the notice names the cap and where to go on; the cut keeps TOKENS_PER_CHAR of text and passes other blocks", () => {
	const generic = renderReadCapTruncated(100, 5000, 20000);
	assert.match(generic, /^\[SWITCHMAN:WATERMARK\] read-cap: this one read is over the per-read guardrail \(cap 20000 tokens\), so the result above keeps its first 100 of its 5000 tokens\. /u);
	assert.match(generic, /narrow the pattern/u, "an unnumbered result (grep, glob) is told to narrow the query");
	assert.match(generic, /never the turn or the task\.$/u);
	const read = renderReadCapTruncated(100, 5000, 20000, { next: 451, limit: 400 });
	assert.match(read, /Go on reading in this same turn, in chunks that fit: read with offset 451 and limit 400,/u, "a numbered read is told its next chunk");
	assert.doesNotMatch(read, /next turn|no further/u, "the turn is never ended by the notice");
	assert.deepEqual(readProgressOf({ arguments: { offset: 1 } }, [{ type: "text", text: "  1: a\n  2: b\n(End of file)" }]), { next: 2, limit: 20 }, "the next chunk starts at the last line shown, which may be cut");
	assert.equal(readProgressOf({ arguments: { offset: 1 } }, [{ type: "text", text: "src/a.js:1:x" }]), null, "no gutter, no offset advice");
	assert.equal(readProgressOf({}, [{ type: "image", source: {} }]), null);
	const out = truncateReadContent([{ type: "text", text: "x".repeat(1000) }, { type: "image", source: {} }, { type: "text", text: "y".repeat(1000) }], 100);
	assert.equal(out.length, 2);
	assert.equal(out[0].text, "x".repeat(350), "100 tokens of room keep 350 characters");
	assert.equal(out[1].type, "image", "a non-text block passes untouched");
	assert.deepEqual(truncateReadContent([{ type: "text", text: "abc" }], 0), []);
	assert.equal(truncateReadContent([{ type: "text", text: "short" }], 100)[0].text, "short", "a fitting block passes unchanged");
});

test("fold mode: an overshooting read is cut to the cap and told where to go on; the same turn reads on, nothing is refused", async () => {
	assert.equal(WM_FOLD_READ_CAP_TOKENS, 20000);
	const h = tailHarness({ trimEnabled: true }, "s-cap");
	const numbered = Array.from({ length: 3000 }, (_, i) => `${String(i + 1).padStart(6)}: ${"x".repeat(30)}`).join("\n"); // 33k tokens by the TOKENS_PER_CHAR estimate
	const cut = await h.run("tools/post-execute", { agent: h.ROOT, name: "read", arguments: { file_path: "a.js" } }, { content: [{ type: "text", text: numbered }] });
	assert.equal(cut.kind, "accept");
	assert.equal(cut.content.length, 2);
	assert.equal(cut.content[0].text.length, 70_000, "20k tokens of room keep 70k characters");
	assert.match(cut.content[1].text, /^\[SWITCHMAN:WATERMARK\] read-cap: this one read is over the per-read guardrail \(cap 20000 tokens\), so the result above keeps its first 20000 of its \d+ tokens\. Go on reading in this same turn, in chunks that fit: read with offset \d+ and limit \d+,/u);
	const shown = Number(/offset (\d+)/u.exec(cut.content[1].text)[1]);
	assert.ok(shown > 1700 && shown < 1800, "the next chunk starts at the last line the kept text shows");
	// the cut part never counts and nothing is refused: the next reads go
	// through in the same turn, whatever their size or the deny mode
	const again = await h.run("tools/post-execute", { agent: h.ROOT, name: "read", arguments: { file_path: "a.js", offset: shown, limit: 200 } }, { content: [{ type: "text", text: "x".repeat(7000) }] });
	assert.equal(again, "downstream", "a fitting chunk passes untouched");
	assert.equal(await h.run("tools/pre-execute", { agent: h.ROOT, name: "bash", arguments: { command: "ls" } }), "downstream");
	assert.equal(await h.run("tools/pre-execute", { agent: h.ROOT, name: "grep", arguments: { pattern: "x" } }), "downstream");
});

test("read guardrail: bash is accounted and never cut; a configured cap is honoured per read; the no-fold regime never applies it", async () => {
	const h = tailHarness({ trimEnabled: true, wmFoldReadCapTokens: 5000, wmDenyMode: "deny" }, "s-cap-2");
	const shell = { content: [{ type: "text", text: "y".repeat(17_500) }] }; // 5k tokens
	assert.equal(await h.run("tools/post-execute", { agent: h.ROOT, name: "bash", arguments: { command: "ls" } }, shell), "downstream", "a bash result passes untouched, deny mode or not");
	const cut = await h.run("tools/post-execute", { agent: h.ROOT, name: "glob", arguments: { pattern: "**/*.js" } }, { content: [{ type: "text", text: "x".repeat(17_850) }] }); // 5.1k tokens
	assert.equal(cut.content[0].text.length, 17_500, "…and the account does not gate: the next read is cut to its own 5k cap");
	assert.match(cut.content[1].text, /narrow the pattern, the path or the include filter/u, "an unnumbered result gets the generic advice");
	assert.equal(await h.run("tools/pre-execute", { agent: h.ROOT, name: "read", arguments: { file_path: "b.js" } }), "downstream", "deny mode or not, fold mode refuses nothing up front");
	const raw = tailHarness({ trimEnabled: false, wmNoFoldTiers: "inherit" }, "s-raw-cap");
	assert.equal(await raw.run("tools/post-execute", { agent: raw.ROOT, name: "read", arguments: { file_path: "a.js" } }, { content: [{ type: "text", text: "x".repeat(77_000) }] }), "downstream", "without a fold engine the 22k-token read passes whole");
	assert.equal(await raw.run("tools/pre-execute", { agent: raw.ROOT, name: "read", arguments: { file_path: "b.js" } }), "downstream", "and the legacy tier gate (hard tier at 0 used) refuses nothing");
});

test("read guardrail review fixes: the cut never splits a surrogate pair; a first line that fills the cut gets no offset advice; both middlewares run the pipeline exactly once; the legacy gate still denies without a fold engine", async () => {
	// the cut ends before a lone high surrogate: the pair waits for the next chunk
	const pair = truncateReadContent([{ type: "text", text: `${"a".repeat(349)}😀${"b".repeat(100)}` }], 100)[0].text;
	assert.equal(pair, "a".repeat(349), "350 characters of room, the 350th being a high surrogate: 349 are kept");
	const many = truncateReadContent([{ type: "text", text: `x${"😀".repeat(300)}` }], 100)[0].text;
	assert.equal(many.length, 349, "a cut inside a pair drops its high unit");
	assert.equal(/[\ud800-\udbff]$/u.test(many), false, "no lone high surrogate ends the kept text");
	// offset advice: the last line shown IS the requested offset — reading from there again repeats the cut
	assert.equal(readProgressOf({ arguments: { offset: 1 } }, [{ type: "text", text: `  1: ${"x".repeat(70000)}` }]), null, "the first requested line alone fills the cut: no offset advice");
	assert.deepEqual(readProgressOf({ arguments: JSON.stringify({ offset: 5 }) }, [{ type: "text", text: "  5: a\n  6: b" }]), { next: 6, limit: 20 }, "JSON-text arguments read the same; the second line goes on");
	const h = tailHarness({ trimEnabled: true }, "s-cap-fix");
	const oneLine = await h.run("tools/post-execute", { agent: h.ROOT, name: "read", arguments: { file_path: "a.js", offset: 1 } }, { content: [{ type: "text", text: `  1: ${"x".repeat(70000)}` }] });
	assert.match(oneLine.content[1].text, /Go on in this same turn with smaller reads/u, "a first line that fills the cut is told to read smaller, never to read its own offset again");
	assert.doesNotMatch(oneLine.content[1].text, /read with offset/u);
	// `next()` exactly once: a downstream handler that throws synchronously is not caught and replayed
	let calls = 0;
	h.handlers.get("tools/post-execute").push(() => {
		calls += 1;
		throw new Error("downstream");
	});
	assert.throws(() => h.run("tools/post-execute", { agent: h.ROOT, name: "read", arguments: { file_path: "b.js" } }, { content: [] }), /downstream/u, "a fitting read passes down");
	assert.equal(calls, 1, "the accounting branch ran the pipeline once");
	calls = 0;
	await assert.rejects(
		h.run("tools/post-execute", { agent: h.ROOT, name: "read", arguments: { file_path: "c.js" } }, { content: [{ type: "text", text: "x".repeat(77000) }] }),
		/downstream/u,
		"a cut read awaits the pipeline",
	);
	assert.equal(calls, 1, "the fold branch ran the pipeline once");
	calls = 0;
	h.handlers.get("tools/pre-execute").push(() => {
		calls += 1;
		throw new Error("downstream");
	});
	assert.throws(() => h.run("tools/pre-execute", { agent: h.ROOT, name: "read", arguments: { file_path: "d.js" } }), /downstream/u, "fold mode passes a read down");
	assert.equal(calls, 1, "the gate ran the pipeline once");
	// the legacy gate still denies without a fold engine: deny mode, force tier, budget spent
	const raw = tailHarness({ trimEnabled: false, wmNoFoldTiers: "inherit", wmDenyMode: "deny", wmReadBudgetTokens: 100 }, "s-gate");
	assert.equal(await raw.run("tools/post-execute", { agent: raw.ROOT, name: "read", arguments: { file_path: "a.js" } }, { content: [{ type: "text", text: "x".repeat(7000) }] }), "downstream", "2000 tokens are accounted while the meter reads 0");
	raw.read(210000);
	const refused = raw.run("tools/pre-execute", { agent: raw.ROOT, name: "read", arguments: { file_path: "b.js" } });
	assert.equal(refused.kind, "deny");
	assert.match(refused.reason, /read budget exhausted this turn \(used \d+\/240\)/u);
	raw.read(35000);
	assert.equal(raw.run("tools/pre-execute", { agent: raw.ROOT, name: "read", arguments: { file_path: "b.js" } }), "downstream", "at a low tier the same spent budget passes");
});

test("read guardrail re-review: an omitted offset reads as line 1; a cut step that throws fails open; a downstream block or value replacement is handed back untouched", async () => {
	// An omitted offset starts at line 1: the advice must not send the model back to it
	assert.equal(requestedOffsetOf({ arguments: { file_path: "a.js" } }), 1, "no offset in the call: the read tool starts at the first line");
	assert.equal(requestedOffsetOf({ arguments: JSON.stringify({ offset: 0 }) }), 1, "a non-positive offset reads the same");
	assert.equal(requestedOffsetOf({ arguments: "not json" }), 1, "so does a call whose arguments do not parse");
	assert.equal(readProgressOf({ arguments: { file_path: "a.js" } }, [{ type: "text", text: `  1: ${"x".repeat(70000)}` }]), null, "the first line is the requested one: no offset advice");
	assert.deepEqual(readProgressOf({ arguments: { file_path: "a.js" } }, [{ type: "text", text: "  1: a\n  2: b" }]), { next: 2, limit: 20 }, "a second line shown goes on from there");
	const h = tailHarness({ trimEnabled: true }, "s-cap-rereview");
	const over = { agent: h.ROOT, name: "read", arguments: { file_path: "a.js" } };
	const big = { content: [{ type: "text", text: `  1: ${"x".repeat(77000)}` }] };
	const noOffset = await h.run("tools/post-execute", over, big);
	assert.match(noOffset.content[1].text, /Go on in this same turn with smaller reads/u, "a cut read without an offset is told to read smaller");
	assert.doesNotMatch(noOffset.content[1].text, /read with offset/u, "never to read its own first line again");
	// Fail open: a cut step that throws hands back the whole result
	const hostile = { agent: h.ROOT, name: "read", get arguments() {
		throw new Error("cut");
	} };
	const guttered = `  1: ${"x".repeat(77000)}`;
	const whole = await h.run("tools/post-execute", hostile, { content: [{ type: "text", text: guttered }] });
	assert.equal(whole.kind, "accept");
	assert.equal(whole.content.length, 1, "no notice is appended");
	assert.equal(whole.content[0].text, guttered, "the whole result reaches the model");
	// A downstream block is not turned back into the tool's result
	const chain = h.handlers.get("tools/post-execute");
	const block = { kind: "block", feedback: [{ type: "text", text: "blocked" }] };
	chain.push(() => block);
	assert.equal(await h.run("tools/post-execute", over, { content: [{ type: "text", text: "x".repeat(77000) }] }), block, "the fold branch hands a block back untouched");
	chain.pop();
	// A downstream value replacement is not undone either
	const valued = { kind: "accept", value: 42 };
	chain.push(() => valued);
	assert.equal(await h.run("tools/post-execute", over, { content: [{ type: "text", text: "x".repeat(77000) }] }), valued, "a value replacement passes untouched");
	chain.pop();
	// A downstream content replacement with its own contexts: the cut builds on it
	const contexts = [{ role: "user", content: "ctx" }];
	const replaced = { kind: "accept", content: [{ type: "text", text: "y".repeat(77000) }], additionalContexts: contexts };
	chain.push(() => replaced);
	const cut = await h.run("tools/post-execute", over, { content: [{ type: "text", text: "x".repeat(77000) }] });
	assert.equal(cut.content[0].text, "y".repeat(70000), "the downstream content is what gets cut");
	assert.equal(cut.content.length, 2, "and the notice follows it");
	assert.equal(cut.additionalContexts, contexts, "the downstream accept keeps its other fields");
	chain.pop();
	// The warning branch (no fold engine) hands a block back untouched too
	const raw = tailHarness({ trimEnabled: false, wmNoFoldTiers: "inherit", wmReadBudgetTokens: 100 }, "s-warn-block");
	raw.read(130000);
	const spent = { agent: raw.ROOT, name: "read", arguments: { file_path: "a.js" } };
	const small = { content: [{ type: "text", text: "x".repeat(4000) }] };
	assert.match((await raw.run("tools/post-execute", spent, small)).content[1].text, /read budget exceeded/u, "over the budget at the hard tier, the warning is appended");
	raw.handlers.get("tools/post-execute").push(() => block);
	assert.equal(await raw.run("tools/post-execute", spent, small), block, "unless a downstream handler blocks: that decision stands");
});

// ---- the doctrine clause --------------------------------------------------------

test("doctrine: the continuation duty is stated in the dispatch section, with the tag", () => {
	const source = readFileSync(new URL("../../host/doctrine.js", import.meta.url), "utf8");
	assert.match(source, /Handoff is not completion/u);
	assert.match(source, /Continuation dispatch/u);
	assert.ok(source.includes(CONTINUE_TAG), "the clause names the tag the ledger links by");
	assert.match(source, /not a dead session/u, "a child that returned a partial handoff is not dead");
});
