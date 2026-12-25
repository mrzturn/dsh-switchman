const assert = require("node:assert/strict");
const { join, resolve, dirname } = require("node:path");
const { pathToFileURL } = require("node:url");

const root = dirname(process.env.DSH_INSTALL_DIR);
const { Context } = require(join(root, "cordis"));
const { SystemPrompt } = require(join(root, "dsh-system-prompt"));
const { agentEvents } = require(join(root, "dsh-agent"));

(async () => {
	const { applyInstructions } = await import(pathToFileURL(resolve(__dirname, "../../../host/instructions.js")));
	const { createInstructionSnapshotStore } = await import(pathToFileURL(resolve(__dirname, "../../../host/instruction-snapshots.js")));
	const settings = { instructionBeforeSystem: "START {{literal}}", instructionAfterSystem: "END", instructionBeforeUser: "USER" };
	const store = createInstructionSnapshotStore(process.env.INSTRUCTION_TEST_DIR);

	async function fixture(id, complete) {
		const ctx = new Context();
		const prompt = new SystemPrompt(ctx, { personaPrefix: { get: () => "PERSONA" }, personaSuffix: { get: () => "SUFFIX" } });
		const state = { sections: [], complete: false, needsRebuild: false };
		prompt.admission = { stateOf: () => state };
		applyInstructions(ctx, settings, { store });
		if (complete) prompt.section({ name: "complete-test", order: 0, text: "COMPLETE", complete: true });
		const events = [];
		const session = { id, header: {}, surface: { nodes: [], systemNodes: [] }, readEvents: async () => events.slice() };
		const dispatch = agentEvents(ctx, { session });
		await dispatch.serial("agent/created", { source: "startup" });
		return { prompt, state, session, dispatch, events };
	}
	const ordinary = await fixture("ordinary", false);
	settings.instructionBeforeSystem = "CHANGED";
	let assembly = await ordinary.prompt.assemble({ session: ordinary.session });
	let system = assembly.systemUpdates(false)[0].message;
	assert.equal(system.content[0].text, "START {{literal}}");
	assert.equal(system.content.at(-1).text, "END");
	ordinary.events.push({ type: "system/message", data: { message: system } });
	ordinary.state.sections = system.source.sections.map((entry) => ({ name: entry.name, order: entry.order, text: system.content[entry.contentIndex].text }));
	ordinary.state.needsRebuild = true;
	ordinary.session.surface.systemNodes = [{ seq: 1, isEmpty: false }];
	assembly = await ordinary.prompt.assemble({ session: ordinary.session });
	system = assembly.systemUpdates(true).at(-1).message;
	assert.equal(system.content[0].text, "START {{literal}}");
	assert.equal(system.content.at(-1).text, "END");

	const complete = await fixture("complete", true);
	assembly = await complete.prompt.assemble({ session: complete.session });
	assert.deepEqual(assembly.systemUpdates(false)[0].message.content.map((block) => block.text), ["COMPLETE"]);
	const messages = [{ id: "task-1", role: "user", source: { kind: "user", requestId: "request-1" }, content: [{ type: "text", text: "TASK" }] }];
	const decision = await complete.dispatch.waterfall("agent/pre-step", { messages, turn: 1, step: 1 }, () => Promise.resolve({ kind: "enter", messages }));
	assert.equal(decision.messages.length, 2);
	assert.match(decision.messages[0].content[0].text, /user-level instructions; system instructions take precedence/u);
	assert.equal(decision.messages[0].content[1].text, "USER");
	assert.equal(decision.messages[1].source.requestId, "request-1");
	assert.ok(decision.messages[0].id.startsWith("switchman_instruction_"));
	process.stdout.write("real system-prompt and event dispatch assertions passed\n");
})().catch((error) => { console.error(error); process.exitCode = 1; });
