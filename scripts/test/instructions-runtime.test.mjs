import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { applyInstructions } from "../../host/instructions.js";
import { INSTRUCTION_AFTER_SECTION, INSTRUCTION_BEFORE_SECTION, instructionSnapshotFromEvents } from "../../host/instruction-record.js";
import { isInstructionMessage } from "../../host/instruction-message.js";
import { DELEGATION_SECTION_TEXT } from "../../host/teams.js";

const user = (id = "u1", text = "task") => ({ id, role: "user", source: { kind: "user", requestId: "r1" }, content: [{ type: "text", text }] });
function fixture(settings = { instructionBeforeSystem: "front", instructionAfterSystem: "tail", instructionBeforeUser: "user instructions" }) {
	const handlers = new Map(), sections = new Map(), saved = new Map(), events = [];
	const store = { read: (id) => saved.get(id) ?? null, getOrCreate: (id, value) => { if (!saved.has(id)) saved.set(id, value); return saved.get(id); } };
	const ctx = { systemPrompt: { section: (section) => sections.set(section.name, section) }, on: (name, handler) => handlers.set(name, handler) };
	const session = { id: "s", header: { isSeeded: false }, readEvents: async () => events.slice() };
	const agent = { session };
	applyInstructions(ctx, settings, { store });
	return { settings, handlers, sections, events, session, agent };
}
async function setMode(f, complete, sections = []) {
	const registered = [...f.sections.values()].map((section) => ({ ...section, text: section.text({ session: f.session }) }));
	const input = { sections: [...registered, ...sections, ...(complete ? [{ name: "complete", complete: true }] : [])], contexts: [], variables: {} };
	assert.equal(await f.handlers.get("system-prompt/assemble")(input, { session: f.session }, async () => input), input);
	return input;
}
async function step(f, messages, decision = { kind: "enter", messages }) {
	return f.handlers.get("agent/pre-step")({ agent: f.agent, messages }, async () => decision);
}

test("the plugin entry mounts the instruction runtime", () => {
	const source = readFileSync(new URL("../../index.js", import.meta.url), "utf8");
	assert.match(source, /import\s*\{\s*applyInstructions\s*\}\s*from\s*["']\.\/host\/instructions\.js["']/u);
	assert.match(source, /applyInstructions\(ctx,\s*config\)/u);
});

test("ordinary sections freeze at creation, preserve literal text, and keep source identity", async () => {
	const f = fixture();
	await f.handlers.get("agent/created")({ agent: f.agent });
	f.settings.instructionBeforeSystem = "changed";
	const assembled = await setMode(f, false);
	assert.equal(assembled.sections.find((section) => section.name === INSTRUCTION_BEFORE_SECTION).text, "front");
	assert.equal(assembled.sections.find((section) => section.name === INSTRUCTION_AFTER_SECTION).text, "tail");
	assert.equal(f.sections.get(INSTRUCTION_BEFORE_SECTION).interpolate, false);
	assert.ok(f.sections.get(INSTRUCTION_BEFORE_SECTION).order < -1000);
	assert.ok(f.sections.get(INSTRUCTION_AFTER_SECTION).order > 10510);
	const task = user(), decision = await step(f, [task]);
	assert.equal(decision.messages.length, 1);
	assert.equal(decision.messages[0].id, task.id);
	assert.equal(decision.messages[0].source.requestId, "r1");
	assert.deepEqual(instructionSnapshotFromEvents([{ type: "user/message", data: decision.messages[0] }]), { beforeSystem: "front", afterSystem: "tail", beforeUser: "user instructions" });
});

test("assembly after a plugin reload resolves the stored snapshot without an agent-created event", async () => {
	const f = fixture();
	await f.handlers.get("agent/created")({ agent: f.agent });
	f.settings.instructionBeforeSystem = "changed";
	const assembled = await setMode(f, false);
	assert.equal(assembled.sections.find((section) => section.name === INSTRUCTION_BEFORE_SECTION).text, "front");
	assert.ok(assembled.sections.every((section) => !String(section.text).startsWith("dsh-switchman:pending-instruction:")));
});

test("concurrent first assemblies preserve the earliest captured configuration", async () => {
	const f = fixture();
	let release;
	const gate = new Promise((resolve) => { release = resolve; });
	let reads = 0;
	f.session.readEvents = async () => { if (++reads === 1) await gate; return []; };
	const first = setMode(f, false);
	f.settings.instructionBeforeSystem = "changed";
	const second = setMode(f, false);
	release();
	for (const assembled of await Promise.all([first, second])) {
		assert.equal(assembled.sections.find((section) => section.name === INSTRUCTION_BEFORE_SECTION).text, "front");
	}
});

test("event read failures reject assembly and do not publish partial snapshots", async () => {
	const f = fixture();
	f.session.readEvents = async () => { throw new Error("event read failed"); };
	await assert.rejects(() => setMode(f, false), /event read failed/u);
	f.settings.instructionBeforeSystem = "recovered";
	f.session.readEvents = async () => [];
	const assembled = await setMode(f, false);
	assert.equal(assembled.sections.find((section) => section.name === INSTRUCTION_BEFORE_SECTION).text, "recovered");
});

test("assembly leaves a replaced instruction section untouched", async () => {
	const f = fixture();
	const input = { sections: [{ name: INSTRUCTION_BEFORE_SECTION, text: "scoped override" }], contexts: [], variables: {} };
	await f.handlers.get("system-prompt/assemble")(input, { session: f.session }, async () => input);
	assert.equal(input.sections[0].text, "scoped override");
});

test("complete preset injects a separate user instruction before the first task", async () => {
	const f = fixture();
	await f.handlers.get("agent/created")({ agent: f.agent });
	await setMode(f, true);
	const task = user();
	const decision = await step(f, [task], { kind: "enter", startsRequestSeries: true, messages: [task] });
	assert.equal(decision.startsRequestSeries, true);
	assert.equal(decision.messages.length, 2);
	assert.ok(isInstructionMessage(decision.messages[0]));
	assert.equal(decision.messages[0].source.form, "instructions");
	assert.match(decision.messages[0].content[0].text, /user-level instructions; system instructions take precedence/u);
	assert.ok(!decision.messages[0].content[0].text.includes(DELEGATION_SECTION_TEXT));
	assert.equal(decision.messages[0].content[1].text, "user instructions");
	assert.equal(decision.messages[1].id, task.id);
	for (const item of decision.messages) f.events.push({ type: "user/message", data: item });
	assert.deepEqual((await step(f, [user("u2")])).messages.map((item) => item.id), ["u2"]);
});

test("complete preset injects default doctrine even with no custom instructions", async () => {
	const f = fixture({ instructionBeforeSystem: "", instructionAfterSystem: "", instructionBeforeUser: "" });
	await f.handlers.get("agent/created")({ agent: f.agent });
	await setMode(f, true);
	const decision = await step(f, [user()]);
	assert.equal(decision.messages.length, 2);
	assert.ok(isInstructionMessage(decision.messages[0]));
	assert.match(decision.messages[0].content[0].text, /Prime directive:/u);
	assert.equal(decision.messages[0].content.length, 1);
});

test("complete preset includes active teams doctrine without duplicating delegation", async () => {
	const f = fixture();
	await f.handlers.get("agent/created")({ agent: f.agent });
	const teams = `${DELEGATION_SECTION_TEXT}\n\n[SWITCHMAN:TEAMS] Active teams policy`;
	await setMode(f, true, [{ name: "switchman:teams", text: teams }]);
	const instruction = (await step(f, [user()])).messages[0].content[0].text;
	assert.ok(instruction.includes(teams));
	assert.equal(instruction.split(DELEGATION_SECTION_TEXT).length, 2);
});

test("complete preset omits teams doctrine when its registered section is empty", async () => {
	const f = fixture();
	await f.handlers.get("agent/created")({ agent: f.agent });
	await setMode(f, true, [{ name: "switchman:teams", text: "" }]);
	const instruction = (await step(f, [user()])).messages[0].content[0].text;
	assert.ok(!instruction.includes(DELEGATION_SECTION_TEXT));
	assert.ok(!instruction.includes("[SWITCHMAN:TEAMS]"));
});

test("rejected and empty steps do not introduce a request", async () => {
	const f = fixture();
	await f.handlers.get("agent/created")({ agent: f.agent });
	await setMode(f, true);
	assert.deepEqual(await step(f, [user()], { kind: "reject" }), { kind: "reject" });
	assert.deepEqual((await step(f, [user("blank", "   ")])).messages, [user("blank", "   ")]);
	assert.deepEqual((await step(f, [user()], { kind: "enter", messages: [] })).messages, []);
});

test("an inherited instruction message prevents duplicate injection after a partial fork", async () => {
	const f = fixture();
	await f.handlers.get("agent/created")({ agent: f.agent });
	await setMode(f, true);
	const first = await step(f, [user()]);
	f.events.push({ type: "user/message", data: first.messages[0] });
	const second = await step(f, [user("u2")]);
	assert.deepEqual(second.messages.map((item) => item.id), ["u2"]);
});

test("an unsnapshotted fork applies its fixed user instructions before its first new task", async () => {
	const f = fixture();
	f.session.header.isSeeded = true;
	f.session.inheritedEventCount = 1;
	f.events.push({ type: "user/message", seq: 0, data: user("inherited") });
	await f.handlers.get("agent/created")({ agent: f.agent });
	f.settings.instructionBeforeUser = "changed";
	await setMode(f, true);
	const first = await step(f, [user("child")]);
	assert.ok(isInstructionMessage(first.messages[0]));
	assert.equal(first.messages[0].content[1].text, "user instructions");
	assert.equal(first.messages[1].id, "child");
	for (const message of first.messages) f.events.push({ type: "user/message", seq: f.events.length, data: message });
	assert.deepEqual((await step(f, [user("later")])).messages.map((message) => message.id), ["later"]);
});

test("an existing unsnapshotted fork does not inject new instructions", async () => {
	const f = fixture();
	f.session.header.isSeeded = true;
	f.session.inheritedEventCount = 1;
	f.events.push({ type: "user/message", seq: 0, data: user("inherited") });
	f.events.push({ type: "user/message", seq: 1, data: user("own") });
	await f.handlers.get("agent/created")({ agent: f.agent });
	await setMode(f, true);
	const decision = await step(f, [user("later")]);
	assert.deepEqual(decision.messages.map((message) => message.id), ["later"]);
	assert.deepEqual(instructionSnapshotFromEvents([{ type: "user/message", data: decision.messages[0] }]), { beforeSystem: "", afterSystem: "", beforeUser: "" });
});

test("a fork switching from ordinary to complete mode applies inherited instructions", async () => {
	const f = fixture();
	await f.handlers.get("agent/created")({ agent: f.agent });
	await setMode(f, false);
	const parent = await step(f, [user("parent")]);
	f.events.push({ type: "user/message", seq: 0, data: parent.messages[0] });
	f.session.header.isSeeded = true;
	f.session.inheritedEventCount = 1;
	f.settings.instructionBeforeUser = "changed";
	await setMode(f, true);
	const child = await step(f, [user("child")]);
	assert.ok(isInstructionMessage(child.messages[0]));
	assert.equal(child.messages[0].content[1].text, "user instructions");
	assert.equal(child.messages[1].id, "child");
});

test("snapshot context messages are not treated as user tasks", async () => {
	const f = fixture();
	f.events.push({ type: "user/message", data: { ...user("clock"), source: { kind: "time-context", form: "snapshot" } } });
	await f.handlers.get("agent/created")({ agent: f.agent });
	await setMode(f, true);
	const reminder = { ...user("reminder"), source: { kind: "latest-reminder", form: "snapshot" } };
	assert.deepEqual((await step(f, [reminder])).messages, [reminder]);
	const decision = await step(f, [reminder, user("task")]);
	assert.equal(decision.messages[0], reminder);
	assert.ok(isInstructionMessage(decision.messages[1]));
	assert.equal(decision.messages[2].id, "task");
});

test("runtime context remains before the separate instruction and claimed task", async () => {
	const f = fixture();
	await f.handlers.get("agent/created")({ agent: f.agent });
	await setMode(f, true);
	const task = user("task");
	const runtime = { id: "runtime", role: "user", source: { kind: "runtime-context" }, content: [{ type: "text", text: "runtime context" }] };
	const decision = await step(f, [task], { kind: "enter", messages: [runtime, task] });
	assert.deepEqual(decision.messages.map((message) => message.id === "runtime" ? "runtime" : isInstructionMessage(message) ? "instruction" : message.id), ["runtime", "instruction", "task"]);
	assert.equal(decision.messages[0], runtime);
	assert.equal(task.source["dsh-switchman:instruction-snapshot"], undefined, "caller-owned input stays unchanged");
});

test("the host fallback keeps runtime context after claimed task messages", async () => {
	const f = fixture();
	await f.handlers.get("agent/created")({ agent: f.agent });
	await setMode(f, true);
	const task = user("task");
	const runtime = { id: "runtime", role: "user", source: { kind: "runtime-context" }, content: [{ type: "text", text: "runtime context" }] };
	const decision = await step(f, [task], { kind: "enter", messages: [task, runtime] });
	assert.deepEqual(decision.messages.map((message) => isInstructionMessage(message) ? "instruction" : message.id), ["instruction", "task", "runtime"]);
	assert.equal(decision.messages[2], runtime);
});

test("a canceled first attempt keeps the original snapshot on the next attempt", async () => {
	const f = fixture();
	await f.handlers.get("agent/created")({ agent: f.agent });
	await setMode(f, true);
	const first = await step(f, [user("first")]);
	assert.equal(first.messages[0].content[1].text, "user instructions");
	// An uncommitted attempt leaves no user events, as when dispatch is canceled.
	f.settings.instructionBeforeUser = "changed";
	const retry = await step(f, [user("retry")]);
	assert.equal(retry.messages[0].content[1].text, "user instructions");
	assert.deepEqual(instructionSnapshotFromEvents([{ type: "user/message", data: retry.messages[0] }]), { beforeSystem: "front", afterSystem: "tail", beforeUser: "user instructions" });
});

test("compaction of the live surface does not trigger a second user instruction", async () => {
	const f = fixture();
	await f.handlers.get("agent/created")({ agent: f.agent });
	await setMode(f, true);
	const first = await step(f, [user("first")]);
	for (const message of first.messages) f.events.push({ type: "user/message", data: message });
	// Raw events survive even when compaction replaces their live-surface nodes.
	f.events.push({ type: "compaction/prune", data: { shadowedSeqs: [0, 1] } });
	const next = await step(f, [user("next")]);
	assert.deepEqual(next.messages.map((message) => message.id), ["next"]);
});
