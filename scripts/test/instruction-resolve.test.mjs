import assert from "node:assert/strict";
import test from "node:test";
import { INSTRUCTION_BEFORE_SECTION, withInstructionSnapshot } from "../../host/instruction-record.js";
import { resolveInstructionSnapshot as resolveWithEvents } from "../../host/instruction-resolve.js";

const parent = { beforeSystem: "first", afterSystem: "", beforeUser: "parent user" };
const current = { beforeSystem: "new", afterSystem: "last", beforeUser: "new user" };
const empty = { beforeSystem: "", afterSystem: "", beforeUser: "" };
const message = { role: "user", id: "one", source: { kind: "user" }, content: [{ type: "text", text: "task" }] };
const userEvent = (value) => ({ type: "user/message", data: value });
const session = (events, seeded = false, inheritedEventCount = seeded ? events.length : 0) => ({ id: "s", header: { isSeeded: seeded }, inheritedEventCount, events });
const resolveInstructionSnapshot = (value, store, readCurrent) => resolveWithEvents(value, store, readCurrent, value.events);
function memoryStore(initial = null) {
	let saved = initial;
	return { read: () => saved, getOrCreate: (_, value) => (saved ??= value) };
}

test("existing snapshots are immutable and avoid reading current settings", () => {
	const store = memoryStore(parent);
	assert.deepEqual(resolveInstructionSnapshot(session([]), store, () => { throw new Error("must not read"); }), parent);
});

test("forked and restored sessions recover the logged complete snapshot", () => {
	const events = [userEvent(withInstructionSnapshot(message, parent))];
	assert.deepEqual(resolveInstructionSnapshot(session(events, true), memoryStore(), () => current), parent);
	assert.deepEqual(resolveInstructionSnapshot(session(events), memoryStore(), () => current), parent);
});

test("a fork before snapshot commitment uses current settings", () => {
	assert.deepEqual(resolveInstructionSnapshot(session([], true), memoryStore(), () => current), current);
	assert.deepEqual(resolveInstructionSnapshot(session([userEvent(message)], true), memoryStore(), () => current), current);
});

test("a seeded session with an identified parent recovers its fixed snapshot", () => {
	const values = new Map([["parent", parent]]);
	const store = { read: (id) => values.get(id) ?? null, getOrCreate: (id, value) => (values.set(id, value), value) };
	const child = session([], true);
	child.header.parentSession = "parent";
	assert.deepEqual(resolveInstructionSnapshot(child, store, () => { throw new Error("must not read"); }), parent);
	assert.deepEqual(values.get("s"), parent);
});

test("an identified parent cannot override incompatible inherited system text", () => {
	const system = { type: "system/message", data: { message: { content: [{ type: "text", text: "other" }], source: { sections: [{ name: INSTRUCTION_BEFORE_SECTION, state: "active", contentIndex: 0 }] } } } };
	const child = session([system], true);
	child.header.parentSession = "parent";
	const store = { read: (id) => id === "parent" ? parent : null, getOrCreate: () => { throw new Error("must not write"); } };
	assert.throws(() => resolveInstructionSnapshot(child, store, () => current), /conflicts with committed system/);
});

test("an existing unsnapshotted session stays unchanged", () => {
	assert.deepEqual(resolveInstructionSnapshot(session([userEvent(message)]), memoryStore(), () => current), empty);
	assert.deepEqual(resolveInstructionSnapshot(session([userEvent(message), userEvent(message)], true, 1), memoryStore(), () => current), empty);
});

test("fork classification uses event sequence numbers for inherited boundaries", () => {
	const own = { ...userEvent(message), seq: 5 };
	const inherited = { ...userEvent(message), seq: 4 };
	assert.deepEqual(resolveInstructionSnapshot(session([own], true, 5), memoryStore(), () => current), empty);
	assert.deepEqual(resolveInstructionSnapshot(session([inherited], true, 5), memoryStore(), () => current), current);
});

test("synthetic or empty own user events do not turn a new fork into an old session", () => {
	const context = { ...message, source: { kind: "runtime-context" } };
	const timeContext = { ...message, source: { kind: "time-context", form: "snapshot" } };
	const reminder = { ...message, source: { kind: "latest-reminder", form: "snapshot" } };
	const instruction = { ...message, id: "switchman_instruction_test" };
	const checkpoint = { ...message, source: { kind: "compact-checkpoint" } };
	const foldSummary = { ...message, id: "acp_summary_test" };
	const nudge = { ...message, id: "trim_nudge_test" };
	const retiredNudge = { ...message, id: "trim_retired_nudge_test" };
	const emptyMessage = { ...message, content: [{ type: "text", text: "  " }] };
	for (const value of [context, timeContext, reminder, instruction, checkpoint, foldSummary, nudge, retiredNudge, emptyMessage]) {
		const event = { ...userEvent(value), seq: 4 };
		assert.deepEqual(resolveInstructionSnapshot(session([event], true, 4), memoryStore(), () => current), current);
	}
});

test("a fork cut after system admission recovers system text and freezes the current unrecoverable user instruction", () => {
	const events = [{ type: "system/message", data: { message: { content: [{ type: "text", text: "first" }], source: { sections: [{ name: INSTRUCTION_BEFORE_SECTION, state: "active", contentIndex: 0 }] } } } }];
	const store = memoryStore();
	const expected = { beforeSystem: "first", afterSystem: "", beforeUser: "new user" };
	assert.deepEqual(resolveInstructionSnapshot(session(events, true), store, () => current), expected);
	assert.deepEqual(resolveInstructionSnapshot(session(events, true), store, () => { throw new Error("must not read"); }), expected);
	assert.deepEqual(resolveInstructionSnapshot(session(events), memoryStore(), () => current), { beforeSystem: "first", afterSystem: "", beforeUser: "" });
	assert.deepEqual(resolveInstructionSnapshot(session([...events, userEvent(message)], true, 1), memoryStore(), () => current), { beforeSystem: "first", afterSystem: "", beforeUser: "" });
});

test("conflicts with durable metadata or admitted text fail closed", () => {
	const events = [userEvent(withInstructionSnapshot(message, parent))];
	assert.throws(() => resolveInstructionSnapshot(session(events, true), memoryStore(current), () => current), /conflicts with session history/);
	const system = { type: "system/message", data: { message: { content: [{ type: "text", text: "other" }], source: { sections: [{ name: INSTRUCTION_BEFORE_SECTION, state: "active", contentIndex: 0 }] } } } };
	assert.throws(() => resolveInstructionSnapshot(session([system]), memoryStore(parent), () => current), /conflicts with committed system/);
});

test("system text comparison tolerates boundary whitespace but preserves the snapshot", () => {
	for (const [snapshotText, admittedText] of [["front\n", "front"], ["front\n", "front\n"], ["   ", " "]]) {
		const snapshot = { ...empty, beforeSystem: snapshotText };
		const system = { type: "system/message", data: { message: { content: [{ type: "text", text: admittedText }], source: { sections: [{ name: INSTRUCTION_BEFORE_SECTION, state: "active", contentIndex: 0 }] } } } };
		assert.deepEqual(resolveInstructionSnapshot(session([system]), memoryStore(snapshot), () => current), snapshot);
	}
});
