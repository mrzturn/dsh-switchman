import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GLOBAL_PROJECT, MemoryStore, formatTimestamp } from "../../host/memory/store.js";
import { MEMORY_AGENT_SAVES_PER_SESSION, TOOL_NAMES, applyMemoryTools, toolDefinitions } from "../../host/memory/tools.js";

const configOf = ({ enabled = true, write = true } = {}) => ({
	memoryEnabled: { get: () => enabled },
	memoryAgentWrite: { get: () => write },
	memoryInjectMax: { get: () => 12 },
});

/** Fake host: a tools registry plus the settings event bus. */
const fakeHost = () => {
	const live = new Map();
	const registered = [];
	const listeners = [];
	const logs = [];
	const ctx = {
		logger: { info: (message) => logs.push(message), warn: (message) => logs.push(message) },
		tools: {
			register: (definition) => {
				registered.push(definition.name);
				live.set(definition.name, definition);
				let done = false;
				return () => {
					if (done) return;
					done = true;
					live.delete(definition.name);
				};
			},
			get: (name) => live.get(name) ?? null,
		},
		on: (event, handler) => listeners.push({ event, handler }),
	};
	const emit = (ns) => listeners.filter((entry) => entry.event === "settings/document-updated").forEach((entry) => entry.handler(ns));
	return { ctx, live, registered, emit, logs };
};

const tool = (host, name) => {
	assert.ok(host.live.has(name), `${name} is registered`);
	return host.live.get(name);
};
const execAt = (cwd, sessionId = "s-1") => ({ agent: { session: { id: sessionId, header: { cwd } } } });
/** /repo-a → proj-a, /repo-b → proj-b, anything else → null. */
const resolveFor = () => async (cwd) => (cwd === "/repo-a" ? "proj-a" : cwd === "/repo-b" ? "proj-b" : null);
const tempRoot = () => mkdtempSync(join(tmpdir(), "sw-memory-tools-"));
const save = (store, project, name, type, description, body = `body of ${name}`) =>
	store.save(project, { name, type, description, body, origin: "user" });

test("every tool name carries the sw_memory_ prefix (no bare memory_* candidate)", () => {
	const definitions = toolDefinitions({ config: configOf(), store: null, resolve: resolveFor(), saves: new Map() });
	assert.deepEqual(definitions.map((definition) => definition.name), [...TOOL_NAMES]);
	for (const name of TOOL_NAMES) {
		assert.ok(name.startsWith("sw_memory_"), `${name} is sw_memory_*`);
		assert.equal(name.startsWith("memory_"), false);
	}
	for (const definition of definitions) {
		assert.equal(typeof definition.description, "string");
		assert.ok(definition.description.length > 20);
		assert.equal(definition.parameters.type, "object");
		assert.equal(typeof definition.execute, "function");
		assert.equal(typeof definition.output.render, "function");
		assert.deepEqual(definition.output.render({}, "x"), [{ type: "text", text: "x" }]);
		assert.equal(/[\u3400-\u9fff]/.test(definition.description + JSON.stringify(definition.parameters)), false, "English only");
	}
});

test("tools follow the live memoryEnabled read: registered on, disposed off, other namespaces ignored", () => {
	const flags = { enabled: false };
	const config = { memoryEnabled: { get: () => flags.enabled }, memoryAgentWrite: { get: () => true } };
	const host = fakeHost();
	applyMemoryTools(host.ctx, config, { store: {}, resolve: resolveFor() });
	assert.equal(host.registered.length, 0, "disabled at mount: nothing registered");

	flags.enabled = true;
	host.emit("other-namespace");
	assert.equal(host.live.size, 0, "another namespace's event is ignored");
	host.emit("dsh-switchman-host");
	assert.deepEqual([...host.live.keys()].sort(), [...TOOL_NAMES].sort());

	flags.enabled = false;
	host.emit("dsh-switchman-host");
	assert.equal(host.live.size, 0, "disposed the moment the read says off");
	flags.enabled = true;
	host.emit("dsh-switchman-host");
	assert.equal(host.live.size, 4, "re-registered after a second toggle");
});

test("a throwing disposer keeps the latch so the next off sync retries", () => {
	const flags = { enabled: true };
	const config = { memoryEnabled: { get: () => flags.enabled }, memoryAgentWrite: { get: () => true } };
	const host = fakeHost();
	let armed = true;
	host.ctx.tools.register = (definition) => {
		host.registered.push(definition.name);
		host.live.set(definition.name, definition);
		return () => {
			if (armed) throw new Error("registry busy");
			host.live.delete(definition.name);
		};
	};
	applyMemoryTools(host.ctx, config, { store: {}, resolve: resolveFor() });
	assert.equal(host.live.size, 4);
	flags.enabled = false;
	host.emit("dsh-switchman-host");
	assert.equal(host.live.size, 4, "the failed removal leaves the tools live and the latch set");
	armed = false;
	host.emit("dsh-switchman-host");
	assert.equal(host.live.size, 0, "the retry removes them");
	flags.enabled = true;
	host.emit("dsh-switchman-host");
	assert.equal(host.registered.length, 8, "exactly one re-registration (no duplicate from the failed attempt)");
});

test("sw_memory_save writes to the current project, returns the index line, and answers guards without throwing", async () => {
	const root = tempRoot();
	try {
		const store = new MemoryStore({ root });
		const flags = { enabled: true, write: true };
		const host = fakeHost();
		applyMemoryTools(host.ctx, { memoryEnabled: { get: () => flags.enabled }, memoryAgentWrite: { get: () => flags.write } }, { store, resolve: resolveFor() });
		const saveTool = tool(host, "sw_memory_save");
		const input = { name: "release-day", type: "project", description: "release is on Friday", body: "Cut the branch before noon." };

		const stored = await saveTool.execute(input, execAt("/repo-a"));
		assert.ok(
			stored.startsWith(
				"sw_memory_save: stored in the inbox of project proj-a — it joins the memory index once the user files it in Settings > Memory or a later session saves this entry again; do not save it again in this session — - release-day — release is on Friday (project, agent, ",
			),
			stored,
		);
		assert.ok(store.get("proj-a", "release-day"), "written to the current project");
		assert.equal(store.get("proj-a", "release-day").status, "inbox", "an agent save lands in the inbox");
		assert.equal(store.get(GLOBAL_PROJECT, "release-day"), null, "an unqualified save never writes global");

		const globalSave = await saveTool.execute({ ...input, project: "global" }, execAt("/repo-a"));
		assert.ok(globalSave.startsWith("sw_memory_save: stored in the inbox of global — "), globalSave);

		const noProject = await saveTool.execute(input, execAt(undefined));
		assert.ok(noProject.includes("no current project"), noProject);
		const badType = await saveTool.execute({ ...input, type: "vibe" }, execAt("/repo-a"));
	assert.ok(badType.startsWith("sw_memory_save refused: type must be one of:"), badType);
		const secret = await saveTool.execute({ ...input, body: "password: correct-horse-battery" }, execAt("/repo-a"));
		assert.equal(secret, 'sw_memory_save refused: body matches the "assigned-secret" credential pattern; store where the secret lives, not the secret');

		flags.write = false;
		const readOnly = await saveTool.execute({ ...input, name: "ro" }, execAt("/repo-a"));
		assert.ok(readOnly.startsWith("sw_memory_save: memory is read-only"), readOnly);
		assert.equal(store.get("proj-a", "ro"), null);
		flags.write = true;
		flags.enabled = false;
		const disabled = await saveTool.execute({ ...input, name: "off" }, execAt("/repo-a"));
		assert.ok(disabled.startsWith("sw_memory_save: memory is disabled"), disabled);
		flags.enabled = true;
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test("the per-session save quota counts successful saves only (a refused save consumes nothing)", async () => {
	const root = tempRoot();
	try {
		const store = new MemoryStore({ root });
		const host = fakeHost();
		applyMemoryTools(host.ctx, configOf(), { store, resolve: resolveFor() });
		const saveTool = tool(host, "sw_memory_save");
		const exec = execAt("/repo-a", "session-quota");
		const input = (name, type = "other") => ({ name, type, description: `entry ${name}`, body: "x" });
		for (let index = 0; index < MEMORY_AGENT_SAVES_PER_SESSION - 1; index += 1) {
			const result = await saveTool.execute({ name: `n${index}`, type: "other", description: `entry ${index}`, body: "x" }, exec);
			assert.ok(result.startsWith("sw_memory_save: stored"), result);
		}
		const refused = await saveTool.execute(input("refused", "vibe"), exec);
		assert.ok(refused.startsWith("sw_memory_save refused:"), refused);
		const fifth = await saveTool.execute(input("fifth"), exec);
		assert.ok(fifth.startsWith("sw_memory_save: stored"), `the refusal consumed no quota: ${fifth}`);
		const over = await saveTool.execute(input("over"), exec);
		assert.ok(over.includes(`session quota reached (${MEMORY_AGENT_SAVES_PER_SESSION} saves per session)`), over);
		assert.equal(store.get("proj-a", "over"), null);
		const otherSession = await saveTool.execute(input("other"), execAt("/repo-a", "session-2"));
		assert.ok(otherSession.startsWith("sw_memory_save: stored"), otherSession);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test("sw_memory_get goes project then global, renders the body, and records lastUsedAt without moving updated", async () => {
	const root = tempRoot();
	try {
		let clock = new Date("2026-01-01T00:00:00Z");
		const store = new MemoryStore({ root, now: () => clock });
		save(store, GLOBAL_PROJECT, "alpha", "user", "prefers concise answers", "Keep answers short.");
		save(store, GLOBAL_PROJECT, "shared", "reference", "the global one", "global body");
		clock = new Date("2026-01-02T00:00:00Z");
		save(store, "proj-a", "shared", "reference", "the project one", "project body");
		const host = fakeHost();
		applyMemoryTools(host.ctx, configOf(), { store, resolve: resolveFor() });
		const get = tool(host, "sw_memory_get");

		const globalHit = await get.execute({ name: "alpha" }, execAt("/repo-a"));
		// Stamps are rendered in the process time zone: take them from the entry, never pin an offset.
		const alpha = store.get(GLOBAL_PROJECT, "alpha");
		assert.equal(
			globalHit,
			`# alpha (global; type user, origin user, status filed, created ${alpha.created}, updated ${alpha.updated})\n\nKeep answers short.`,
		);
		const projectWins = await get.execute({ name: "shared" }, execAt("/repo-a"));
		assert.ok(projectWins.startsWith("# shared (project proj-a; "), projectWins);
		const explicitGlobal = await get.execute({ name: "shared", project: "global" }, execAt("/repo-a"));
		assert.ok(explicitGlobal.startsWith("# shared (global; "), explicitGlobal);
		const fromOutside = await get.execute({ name: "alpha" }, execAt(undefined));
		assert.ok(fromOutside.startsWith("# alpha (global; "), fromOutside);

		clock = new Date("2026-01-03T00:00:00Z");
		const beforeUse = store.get(GLOBAL_PROJECT, "shared");
		await get.execute({ name: "shared", project: "global" }, execAt("/repo-a"));
		const after = store.get(GLOBAL_PROJECT, "shared");
		assert.equal(after.updated, beforeUse.updated, "updated unchanged");
		assert.equal(after.lastUsedAt, formatTimestamp(clock), "lastUsedAt recorded");

		const missing = await get.execute({ name: "nope" }, execAt("/repo-a"));
		assert.equal(missing, 'sw_memory_get: no memory named "nope" in project proj-a or global — sw_memory_list shows what exists.');
		const noName = await get.execute({}, execAt("/repo-a"));
		assert.equal(noName, "sw_memory_get: name is required.");
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test("sw_memory_list ranks project + global, filters by type and query, and scopes to an explicit project", async () => {
	const root = tempRoot();
	try {
		// Local noon keeps the rendered date on 2026-01-01 in every process time zone.
		const store = new MemoryStore({ root, now: () => new Date(2026, 0, 1, 12) });
		save(store, GLOBAL_PROJECT, "alpha", "user", "prefers concise answers");
		save(store, "proj-a", "beta", "feedback", "always run the formatter");
		save(store, "proj-b", "gamma", "project", "other project entry");
		const host = fakeHost();
		applyMemoryTools(host.ctx, configOf(), { store, resolve: resolveFor() });
		const list = tool(host, "sw_memory_list");

		const all = await list.execute({}, execAt("/repo-a"));
		assert.equal(all, "Memory index (project proj-a + global, 2/2):\n- beta — always run the formatter (feedback, user, 2026-01-01)\n- alpha — prefers concise answers (user, user, 2026-01-01) [global]");
		const scoped = await list.execute({ project: "proj-b" }, execAt("/repo-a"));
		assert.equal(scoped, "Memory index (project proj-b, 1/1):\n- gamma — other project entry (project, user, 2026-01-01)");
		const byType = await list.execute({ type: "feedback" }, execAt("/repo-a"));
		assert.ok(byType.includes(" of type feedback):"), byType);
		assert.equal(byType.split("\n").length, 2);
		const byQuery = await list.execute({ query: "FORMATTER" }, execAt("/repo-a"));
		assert.equal(byQuery, 'Memory index (project proj-a + global, 1/1 matching "FORMATTER"):\n- beta — always run the formatter (feedback, user, 2026-01-01)');
		assert.equal(byQuery.split("\n").length, 2);
		const none = await list.execute({ type: "reference" }, execAt("/repo-a"));
		assert.equal(none, "sw_memory_list: no entries of type reference in project proj-a + global.");
		const badType = await list.execute({ type: "vibe" }, execAt("/repo-a"));
		assert.ok(badType.startsWith("sw_memory_list: unknown type"), badType);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test("an agent save lands in the inbox, an update keeps the status, and an inbox entry says so when read", async () => {
	const root = tempRoot();
	try {
		const store = new MemoryStore({ root });
		const host = fakeHost();
		applyMemoryTools(host.ctx, configOf(), { store, resolve: resolveFor() });
		const saveTool = tool(host, "sw_memory_save");
		const getTool = tool(host, "sw_memory_get");
		const input = { name: "deploy-target", type: "project", description: "where releases go", body: "Cut the branch before noon." };

		const first = await saveTool.execute(input, execAt("/repo-a"));
		assert.ok(first.startsWith("sw_memory_save: stored in the inbox of project proj-a — "), first);
		assert.equal(store.get("proj-a", "deploy-target").status, "inbox", "an agent save never files itself");
		const waiting = await getTool.execute({ name: "deploy-target" }, execAt("/repo-a"));
		assert.ok(waiting.includes("status inbox"), waiting);
		assert.ok(waiting.includes("This entry waits in the inbox"), waiting);
		assert.ok(waiting.endsWith("\n\nCut the branch before noon."), waiting);

		store.setStatus("proj-a", "deploy-target", "filed");
		const same = await saveTool.execute(input, execAt("/repo-a"));
		assert.ok(same.startsWith("sw_memory_save: stored in project proj-a (filed) — - deploy-target — where releases go (project, agent, "), same);
		assert.equal(store.get("proj-a", "deploy-target").status, "filed", "an identical re-save keeps the status the user gave");
		const update = await saveTool.execute({ ...input, description: "where releases go now" }, execAt("/repo-a"));
		assert.ok(update.startsWith("sw_memory_save: updated but back in the inbox of project proj-a — the content changed, so it leaves the memory index until the user files it in Settings > Memory or a later session saves this entry again; do not save it again in this session — - deploy-target — where releases go now (project, agent, "), update);
		assert.equal(store.get("proj-a", "deploy-target").status, "inbox", "new agent content is not effective at once");
		const filed = await getTool.execute({ name: "deploy-target" }, execAt("/repo-a"));
		assert.ok(filed.includes("waits in the inbox"), filed);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test("sw_memory_list shows the filed index first and the inbox after it, newest first", async () => {
	const root = tempRoot();
	try {
		let clock = new Date(2026, 0, 1, 12); // local noon: the rendered date stays on 2026-01-01 in every zone
		const store = new MemoryStore({ root, now: () => clock });
		const tick = () => {
			clock = new Date(clock.getTime() + 60_000);
		};
		tick();
		store.save("proj-a", { name: "beta", type: "feedback", description: "always run the formatter", body: "x", origin: "user" });
		tick();
		store.save("proj-a", { name: "waiting", type: "project", description: "written by the agent", body: "x" });
		tick();
		store.save(GLOBAL_PROJECT, { name: "legacy-import", type: "reference", description: "imported, not yet filed", body: "x", origin: "import" });
		const host = fakeHost();
		applyMemoryTools(host.ctx, configOf(), { store, resolve: resolveFor() });
		const list = tool(host, "sw_memory_list");

		const all = await list.execute({}, execAt("/repo-a"));
		assert.equal(
			all,
			[
				"Memory index (project proj-a + global, 1/1):",
				"- beta — always run the formatter (feedback, user, 2026-01-01)",
				"",
				"Memory inbox (project proj-a + global, 2/2):",
				"- legacy-import — imported, not yet filed (reference, import, 2026-01-01) [global]",
				"- waiting — written by the agent (project, agent, 2026-01-01)",
				"",
				"Inbox rows are stored but not injected; they join the index once the user files them in Settings > Memory or a later session saves one of them again.",
			].join("\n"),
		);
		const inboxOnly = await list.execute({ type: "project" }, execAt("/repo-a"));
		assert.ok(inboxOnly.startsWith("Memory inbox (project proj-a + global, 1/1 of type project):"), inboxOnly);
		assert.equal(inboxOnly.includes("Memory index"), false, inboxOnly);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test("sw_memory_forget soft-deletes with the reason, project then global, read-only guarded", async () => {
	const root = tempRoot();
	try {
		const store = new MemoryStore({ root });
		save(store, "proj-a", "beta", "feedback", "always run the formatter");
		save(store, GLOBAL_PROJECT, "alpha", "user", "prefers concise answers");
		const flags = { enabled: true, write: true };
		const host = fakeHost();
		applyMemoryTools(host.ctx, { memoryEnabled: { get: () => flags.enabled }, memoryAgentWrite: { get: () => flags.write } }, { store, resolve: resolveFor() });
		const forget = tool(host, "sw_memory_forget");

		flags.write = false;
		const readOnly = await forget.execute({ name: "beta" }, execAt("/repo-a"));
		assert.ok(readOnly.startsWith("sw_memory_forget: memory is read-only"), readOnly);
		assert.ok(store.get("proj-a", "beta"), "nothing trashed while read-only");
		flags.write = true;

		const trashed = await forget.execute({ name: "beta", reason: "the formatter now runs in pre-commit" }, execAt("/repo-a"));
		assert.equal(trashed, 'sw_memory_forget: moved "beta" from project proj-a to the recycle bin — reason: the formatter now runs in pre-commit; the user can restore it in Settings > Memory.');
		assert.equal(store.get("proj-a", "beta"), null);
		const trash = store.listTrash("proj-a");
		assert.equal(trash.length, 1);
		assert.equal(trash[0].name, "beta");
		assert.equal(trash[0].forgottenReason, "the formatter now runs in pre-commit");

		const fromGlobal = await forget.execute({ name: "alpha" }, execAt("/repo-a"));
		assert.ok(fromGlobal.includes('from global to the recycle bin'), fromGlobal);
		const missing = await forget.execute({ name: "alpha" }, execAt("/repo-a"));
		assert.equal(missing, 'sw_memory_forget: no memory named "alpha" in project proj-a or global — nothing to forget.');
		flags.enabled = false;
		const disabled = await forget.execute({ name: "x" }, execAt("/repo-a"));
		assert.ok(disabled.startsWith("sw_memory_forget: memory is disabled"), disabled);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

/** The landing line follows the store: another session files an inbox
 *  entry, a second save from the same session only updates it. */
test("sw_memory_save reports corroboration by a later session", async () => {
	const root = tempRoot();
	const store = new MemoryStore({ root });
	const host = fakeHost();
	applyMemoryTools(host.ctx, configOf(), { store, resolve: resolveFor() });
	const run = (sessionId) =>
		tool(host, "sw_memory_save").execute({ name: "deploy-target", type: "project", description: "Deploys from the release branch.", body: "Body" }, execAt("/repo-a", sessionId));
	assert.match(await run("s-1"), /^sw_memory_save: stored in the inbox of .+ — .+do not save it again in this session — - deploy-target/);
	assert.match(await run("s-1"), /^sw_memory_save: updated in the inbox of /);
	assert.match(await run("s-2"), /^sw_memory_save: corroborated and filed in .+ — a later session saved this entry again, so it is in the memory index from now on — - deploy-target/);
	assert.equal(store.get("proj-a", "deploy-target").status, "filed");
	assert.match(await run("s-2"), /^sw_memory_save: stored in .+ \(filed\) — /, "a filed entry has nothing left to corroborate");
	const listed = await tool(host, "sw_memory_list").execute({}, execAt("/repo-a", "s-3"));
	assert.equal(listed.includes("Memory inbox"), false, "nothing waits in the inbox any more");
});
