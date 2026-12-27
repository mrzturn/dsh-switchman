const assert = require("node:assert/strict");
const { join, dirname, resolve, basename, relative, isAbsolute, sep } = require("node:path");
const { pathToFileURL } = require("node:url");
const { readFileSync, realpathSync } = require("node:fs");

const denyNetwork = () => { throw new Error("Network access is disabled in this probe"); };
require("node:net").Socket.prototype.connect = denyNetwork;
require("node:dgram").createSocket = denyNetwork;
require("node:dns").lookup = denyNetwork;
require("node:dns").resolve = denyNetwork;
globalThis.fetch = denyNetwork;

const root = dirname(process.env.DSH_INSTALL_DIR);
const load = (name) => require(join(root, name));
const { Context } = load("cordis");
const llm = load("dsh-llm");

/**
 * Context window of the fake model. `dsh-compaction-basic` keeps its default headroom
 * (32_768 tokens) free of the pressure threshold and needs `minSummaryTokens` plus a
 * quarter-room margin for every summary, so a window of that order cannot summarize
 * at all (SummaryTooLargeError on every compacting phase); a realistic one can.
 */
const CONTEXT_WINDOW = 200_000;
/** Token threshold at which the auto-pressure phase compacts; the config takes a ratio of the window. */
const PRESSURE_THRESHOLD_TOKENS = 800;

async function main() {
	const [mode, phase] = process.argv.slice(2);
	assert.ok(["ordinary", "complete"].includes(mode), "A supported prompt mode is required");
	assert.ok(["create", "resume", "compact", "replay-compact", "overflow", "auto-pressure", "read-failure"].includes(phase), "A supported probe phase is required");
	const probeRoot = realpathSync(process.env.PROBE_ROOT);
	assert.ok(basename(probeRoot).startsWith("dsh-isolated-loop-"), "The probe root must be a dedicated temporary directory");
	assert.equal(realpathSync(process.cwd()), probeRoot, "The working directory must be the probe root");
	assert.equal(realpathSync(process.env.HOME), probeRoot, "The home directory must be the probe root");
	assert.equal(realpathSync(process.env.DSH_HOME), probeRoot, "The DSH home must be the probe root");
	const ctx = new Context();
	const registrations = [
		[load("dsh-session-persistence-jsonl"), { root: join(process.env.PROBE_ROOT, "sessions"), compression: "none" }],
		[load("dsh-session-data-persisted").default, {}],
		[load("dsh-session-projection").default, {}],
		[load("dsh-session-store").default, {}],
		[llm.default, {}],
		[load("dsh-system-prompt").default, { includeHarnessIdentity: false, includeRuntimeContext: false, personaPrefix: "PERSONA", personaSuffix: "SUFFIX" }],
		[load("dsh-tools").default, {}],
		[load("dsh-tool-registry-native"), { allow: [] }],
		[load("dsh-agent").default, {}],
		[load("dsh-agent-loop").default, {}],
		[load("dsh-token-meter").default, {}],
	[load("dsh-compaction-basic").default, phase === "auto-pressure"
		? { auto: true, thresholdRatio: PRESSURE_THRESHOLD_TOKENS / CONTEXT_WINDOW, headroomTokens: 0, maxTokens: 128, retainTokens: 0 }
		: { auto: phase === "overflow", retainTokens: 0 }],
	];
	const fibers = registrations.map(([plugin, config]) => ctx.plugin(plugin, config));
	for (const fiber of fibers) await fiber.await();
	assert.ok(ctx.agentLoop, "Agent loop must be active");
	const { applyInstructions } = await import(pathToFileURL(resolve(__dirname, "../../../host/instructions.js")));
	const settings = phase === "create" || phase === "read-failure"
		? { instructionBeforeSystem: "START", instructionAfterSystem: "END", instructionBeforeUser: "USER" }
		: { instructionBeforeSystem: "CHANGED START", instructionAfterSystem: "CHANGED END", instructionBeforeUser: "CHANGED USER" };
	const instructionFiber = ctx.plugin({ inject: ["systemPrompt"], apply: (scoped) => applyInstructions(scoped, settings) });
	await instructionFiber.await();
	if (mode === "complete") ctx.systemPrompt.section({ name: "complete-test", order: 0, text: "COMPLETE", complete: true });
	const requests = [];
	class FakeAdapter extends llm.LlmAdapter {
	async resolveModel(provider, id) {
		return { provider, id, name: id, context: { contextWindow: CONTEXT_WINDOW }, defaultMaxTokens: 128 };
	}
		async *stream(options) {
			requests.push(options);
			if (phase === "overflow" && requests.length === 1 && options.purpose !== "compaction") {
				yield { type: "finish", reason: { kind: "error", failure: { code: llm.CONTEXT_WINDOW_EXCEEDED_CODE, message: "Simulated context overflow" } } };
				return;
			}
			const answer = options.purpose === "compaction" ? "SUMMARY" : "A".repeat(4096);
			yield { type: "block-start", index: 0, blockType: "text" };
			yield { type: "text-delta", index: 0, text: answer };
			yield { type: "block-end", index: 0, block: { type: "text", text: answer } };
			yield { type: "finish", reason: { kind: "completed" } };
		}
	}
	ctx.llm.registerAdapter(["fake"], new FakeAdapter());
	const handle = phase === "create" || phase === "read-failure"
		? await ctx.agents.create({ sessionId: mode, meta: { cwd: process.env.PROBE_ROOT }, agentOptions: { provider: "fake", model: "fake" } })
		: await ctx.agents.resume({ resumeSessionId: mode, agentOptions: { provider: "fake", model: "fake" } });
	if (phase === "read-failure") {
		const session = handle.agent.session;
		const originalReadEvents = session.readEvents.bind(session);
		let reads = 0;
		session.readEvents = async (...args) => {
			if (++reads === 2) throw new Error("Simulated pre-step event read failure");
			return originalReadEvents(...args);
		};
		const task = { id: "failed-task", role: "user", source: { kind: "user" }, content: [{ type: "text", text: "TASK" }] };
		handle.agent.followup(task);
		await handle.agent.whenIdle();
		assert.equal(reads, 2, "The failure must occur during pre-step rather than assembly");
		assert.equal(requests.length, 0, "A failed pre-step must not call the model");
		assert.deepEqual(handle.agent.inbox.nextTurn.map((message) => message.id), [task.id], "The failed claim must return to the durable inbox");
		handle.agent.followup({ id: "retry-wake", role: "user", source: { kind: "user" }, content: [{ type: "text", text: "WAKE" }] });
		await handle.agent.whenIdle();
		assert.equal(requests.length, 2, "A later wake must process both queued turns");
		assert.equal(requests[0].messages.filter((message) => message.id === task.id).length, 1, "The original task must reach the model in the first recovered turn");
		const committed = await originalReadEvents();
		assert.equal(committed.filter((event) => event.type === "user/message" && event.data.id === task.id).length, 1, "The original task must be committed exactly once");
		await handle.dispose();
		await instructionFiber.dispose();
		for (const fiber of fibers.reverse()) await fiber.dispose();
		process.stdout.write("isolated loop passed\n");
		return;
	}
	if (phase === "resume" || phase === "compact") {
		const users = (await handle.agent.session.readEvents()).filter((event) => event.type === "user/message");
		const expected = mode === "complete" ? ["INSTRUCTION", "TASK"] : ["TASK"];
		if (phase === "compact") expected.push("NEXT");
		assert.deepEqual(users.map((event) => event.data.source?.kind === "dsh-switchman:session-instructions" ? "INSTRUCTION" : event.data.content[0].text), expected, "Resume must restore committed user messages");
		if (mode === "complete") assert.equal(users[0].data.content[1].text, "USER", "Resume must restore the fixed custom instruction");
	}
	if (phase === "compact") {
		const result = await ctx.compaction.compactNow(handle.agent, new AbortController().signal);
		assert.ok(result, "Native manual compaction must replace a history range");
		assert.equal(requests.length, 1, "Native compaction must call the fake adapter once");
		assert.equal(requests[0].purpose, "compaction", "The summary request must use the native compaction purpose");
		requests.length = 0;
	}
	if (phase === "compact" || phase === "replay-compact") {
		const events = await handle.agent.session.readEvents();
		for (const type of ["compaction/start", "compaction/summary", "compaction/end"]) assert.ok(events.some((event) => event.type === type), `Native ${type} must be present`);
	}
	const input = { create: ["user-1", "TASK"], resume: ["user-2", "NEXT"], compact: ["user-3", "AFTER"], "replay-compact": ["user-4", "REPLAY"], overflow: ["user-overflow", "OVERFLOW"], "auto-pressure": ["user-auto", "AUTO"] }[phase];
	handle.agent.followup({ id: input[0], role: "user", source: { kind: "user" }, content: [{ type: "text", text: input[1] }] });
	await handle.agent.whenIdle();
	if (phase === "overflow") {
		assert.equal(requests.length, 3, "Overflow recovery must request, compact, and retry");
		assert.equal(requests[1].purpose, "compaction", "Overflow recovery must summarize through native compaction");
		requests.splice(0, 2);
	}
	if (phase === "auto-pressure") {
		assert.ok(requests.length >= 2, "Pressure must trigger compaction before the conversation request");
		assert.ok(requests.slice(0, -1).every((request) => request.purpose === "compaction"), "Pressure summaries must use native compaction");
		requests.splice(0, requests.length - 1);
	}
	assert.equal(requests.length, 1, "A fake adapter request must be made");
	const messages = requests[0].messages;
	const system = messages.find((message) => message.role === "system");
	assert.deepEqual(system.content.map((block) => block.text), mode === "complete" ? ["COMPLETE"] : ["START", "PERSONA", "SUFFIX", "END"], "The model must see the session's original prompt");
	if (phase === "create" || phase === "resume") {
		const userMessages = messages.filter((message) => message.role === "user");
		assert.deepEqual(userMessages.map((message) => message.source?.kind === "dsh-switchman:session-instructions" ? "INSTRUCTION" : message.content[0].text),
			mode === "complete" ? (phase === "create" ? ["INSTRUCTION", "TASK"] : ["INSTRUCTION", "TASK", "NEXT"]) : (phase === "create" ? ["TASK"] : ["TASK", "NEXT"]),
			"The model must see user messages in the committed order");
		if (mode === "complete") {
			assert.match(userMessages[0].content[0].text, /user-level instructions; system instructions take precedence/u);
			assert.match(userMessages[0].content[0].text, /Prime directive:/u);
			assert.equal(userMessages[0].content[1].text, "USER", "The model must receive the fixed custom instruction after the doctrine");
		}
		const task = messages.find((message) => message.id === "user-1");
		assert.deepEqual(task.source["dsh-switchman:instruction-snapshot"].instructions, { beforeSystem: "START", afterSystem: "END", beforeUser: "USER" }, "The original user message must carry the session snapshot");
	} else {
		assert.ok(messages.some((message) => message.role === "user" && message.content.some((block) => block.text === "SUMMARY")), "The model must see the compaction summary");
		if (phase !== "overflow") assert.ok(messages.some((message) => message.id === input[0]), "The model must see new input after compaction");
	}
	await handle.dispose();
	const stat = await ctx.sessionPersistence.stat(mode);
	assert.equal(stat.location.kind, "jsonl", "The session must use JSONL persistence");
	const logRelative = relative(probeRoot, realpathSync(stat.location.path));
	assert.ok(logRelative && !isAbsolute(logRelative) && logRelative !== ".." && !logRelative.startsWith(`..${sep}`), "The session log must stay inside the probe root");
	const rows = readFileSync(stat.location.path, "utf8").trim().split("\n").map((line) => JSON.parse(line));
	const userRows = rows.filter((row) => row.type === "user/message");
	const taskRow = userRows.find((row) => row.data.id === "user-1");
	assert.equal(taskRow.data.content[0].text, "TASK", "The durable log must contain the committed user task");
	assert.deepEqual(taskRow.data.source["dsh-switchman:instruction-snapshot"].instructions, { beforeSystem: "START", afterSystem: "END", beforeUser: "USER" }, "The durable user task must carry its original snapshot");
	const instructionRows = userRows.filter((row) => row.data.source?.kind === "dsh-switchman:session-instructions");
	assert.equal(instructionRows.length, mode === "complete" ? 1 : 0, "Only complete mode must persist one synthetic instruction");
	if (mode === "complete") {
		assert.match(instructionRows[0].data.content[0].text, /Prime directive:/u, "The default doctrine must be persisted as a user message");
		assert.equal(instructionRows[0].data.content[1].text, "USER", "The custom instruction must be persisted as a user message");
	}
	if (phase !== "create") assert.equal(userRows.find((row) => row.data.id === "user-2").data.content[0].text, "NEXT", "The durable log must contain the resumed user message");
	if (phase === "compact" || phase === "replay-compact" || phase === "overflow" || phase === "auto-pressure") {
		const types = rows.map((row) => row.type);
		const start = types.indexOf("compaction/start");
		const summary = types.indexOf("compaction/summary");
		const end = types.indexOf("compaction/end");
		assert.ok(start >= 0 && start < summary && summary < end, "The durable log must contain the native compaction bracket in order");
		assert.ok(rows.slice(start, end).some((row) => row.type === "user/message" && row.data.source?.kind === "compact-checkpoint"), "The durable log must contain the compaction checkpoint");
		assert.ok(rows.slice(end + 1).some((row) => row.type === "system/message"), "The system prompt must rebuild after compaction");
	}
	await instructionFiber.dispose();
	for (const fiber of fibers.reverse()) await fiber.dispose();
	process.stdout.write("isolated loop passed\n");
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
