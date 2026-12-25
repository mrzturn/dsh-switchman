import assert from "node:assert/strict";
import test from "node:test";
import { INSTRUCTION_AFTER_SECTION, INSTRUCTION_BEFORE_SECTION, INSTRUCTION_SNAPSHOT_SOURCE_KEY as KEY, instructionSectionsFromEvents, instructionSnapshotFromEvents, withInstructionSnapshot } from "../../host/instruction-record.js";

const snapshot = { beforeSystem: "front {{literal}}", afterSystem: "back", beforeUser: "user" };
const event = (message) => ({ type: "user/message", data: message });
const user = () => ({ id: "user-1", role: "user", source: { kind: "user", requestId: "request-1" }, content: [{ type: "text", text: "task" }] });

test("snapshot metadata preserves the original message and caller fields", () => {
	const original = user();
	const marked = withInstructionSnapshot(original, snapshot);
	assert.notEqual(marked, original);
	assert.equal(marked.id, original.id);
	assert.equal(marked.content, original.content);
	assert.deepEqual({ ...marked.source, [KEY]: undefined }, { ...original.source, [KEY]: undefined });
	assert.equal(Object.hasOwn(original.source, KEY), false);
	assert.deepEqual(instructionSnapshotFromEvents([event(marked)]), snapshot);
});

test("empty values are durable and raw inherited records survive JSON round-trip", () => {
	const empty = { beforeSystem: "", afterSystem: "", beforeUser: "" };
	const marked = withInstructionSnapshot(user(), empty);
	const events = JSON.parse(JSON.stringify([{ type: "turn/start", data: { turn: 1 } }, event(marked), { type: "session/end-seed", data: {} }]));
	assert.deepEqual(instructionSnapshotFromEvents(events), empty);
	assert.equal(instructionSnapshotFromEvents([]), null);
});

test("conflicting, invalid, and unsupported records fail closed", () => {
	const first = withInstructionSnapshot(user(), snapshot);
	const second = withInstructionSnapshot({ ...user(), id: "user-2" }, { ...snapshot, beforeUser: "other" });
	assert.throws(() => instructionSnapshotFromEvents([event(first), event(second)]), /Conflicting instruction snapshots/);
	assert.throws(() => instructionSnapshotFromEvents([event({ ...first, source: { ...first.source, [KEY]: { version: 2 } } })]), /Unsupported instruction snapshot/);
	assert.throws(() => instructionSnapshotFromEvents([event({ ...first, source: { ...first.source, [KEY]: { version: 1, instructions: {} } } })]), /Invalid instruction snapshot/);
	assert.throws(() => withInstructionSnapshot(first, snapshot), /already contains/);
});

test("equivalent repeated snapshots are accepted without exposing mutable storage", () => {
	const first = withInstructionSnapshot(user(), snapshot);
	const second = withInstructionSnapshot({ ...user(), id: "user-2" }, snapshot);
	const recovered = instructionSnapshotFromEvents([event(first), event(second)]);
	recovered.beforeSystem = "changed";
	assert.equal(instructionSnapshotFromEvents([event(first)]).beforeSystem, snapshot.beforeSystem);
});

test("committed system instructions are attributed by section rather than content search", () => {
	const system = { type: "system/message", data: { message: {
		role: "system", content: [{ type: "text", text: "other" }, { type: "text", text: "front" }],
		source: { kind: "system-prompt", sections: [{ name: INSTRUCTION_BEFORE_SECTION, state: "active", order: -2000, contentIndex: 1 }] },
	} } };
	assert.deepEqual(instructionSectionsFromEvents([system]), { beforeSystem: "front", afterSystem: "" });
	assert.equal(instructionSectionsFromEvents([event(user())]), null);
	const conflict = structuredClone(system);
	conflict.data.message.content[1].text = "different";
	assert.throws(() => instructionSectionsFromEvents([system, conflict]), /Conflicting committed/);
	const bad = structuredClone(system);
	bad.data.message.source.sections[0] = { name: INSTRUCTION_AFTER_SECTION, state: "active", contentIndex: 9 };
	assert.throws(() => instructionSectionsFromEvents([bad]), /Invalid committed instruction text/);
});

test("retirement notices do not hide previously committed instruction text", () => {
	const active = { type: "system/message", data: { message: {
		content: [{ type: "text", text: "front" }],
		source: { sections: [{ name: INSTRUCTION_BEFORE_SECTION, state: "active", contentIndex: 0 }] },
	} } };
	const retired = { type: "system/message", data: { message: {
		content: [{ type: "text", text: "The earlier instructions no longer apply." }],
		source: { sections: [{ name: INSTRUCTION_BEFORE_SECTION, state: "retired", noticeIndex: [0] }] },
	} } };
	assert.deepEqual(instructionSectionsFromEvents([active, retired, active]), { beforeSystem: "front", afterSystem: "" });
	assert.equal(instructionSectionsFromEvents([retired]), null);
});
