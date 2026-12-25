import assert from "node:assert/strict";
import { test } from "node:test";
import { INSTRUCTION_MESSAGE_ID_PREFIX, isInstructionMessage } from "../../host/instruction-message.js";
import { computeFoldableRange } from "../../host/context-trim/trigger.js";
import { buildView } from "../../host/context-trim/view.js";

const message = (id, role = "user") => ({ id, role, content: [{ type: "text", text: id }], source: { kind: role === "user" ? "user" : "model" } });
const instruction = () => message(`${INSTRUCTION_MESSAGE_ID_PREFIX}test`);

test("reserved user instruction identity is recognized without inspecting text", () => {
	assert.equal(isInstructionMessage(instruction()), true);
	assert.equal(isInstructionMessage(message(`${INSTRUCTION_MESSAGE_ID_PREFIX}test`, "assistant")), false);
	assert.equal(isInstructionMessage(message("ordinary")), false);
});

test("automatic ranges keep instruction even with task intent protection disabled", () => {
	const messages = [message("head", "system"), instruction(), message("task"), message("answer", "assistant"), message("tail")];
	assert.deepEqual(computeFoldableRange(messages, null, 1, { protectTaskIntent: false }), { startIdx: 2, endIdx: 3 });
});

test("stored view ranges containing an instruction are ignored", () => {
	const messages = [message("head", "system"), instruction(), message("task"), message("answer", "assistant")];
	const ledger = { blocks: [{ id: "old", active: true, tier: 1, refRange: { firstId: instruction().id, lastId: "answer" }, count: 3, summary: "old summary" }] };
	const result = buildView(messages, ledger);
	assert.equal(result.applied, 0);
	assert.deepEqual(result.messages, messages);
});
