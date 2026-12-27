import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GLOBAL_PROJECT, MemoryStore } from "../../host/memory/store.js";
import { MEMORY_LIVE_ORDER, MEMORY_ORDER, MEMORY_PROTOCOL, applyMemory, renderMemoryIndex, renderMemoryLanguage } from "../../host/memory/recall.js";

/** Config stub with the two fields recall reads. */
const configOf = ({ enabled = true, max = 12 } = {}) => ({
	memoryEnabled: { get: () => enabled },
	memoryInjectMax: { get: () => max },
});

/** One prompt assembly for a session opened at `cwd`. */
const assembly = (cwd) => ({ agent: { session: { header: { cwd } } } });

/** Fake host capturing head sections and tail context entries. */
const fakeHost = ({ legacy = false } = {}) => {
	const sections = [];
	const contexts = [];
	const warnings = [];
	const ctx = { logger: { warn: (message) => warnings.push(message) }, systemPrompt: { section: (def) => sections.push(def) } };
	if (!legacy) ctx.systemPrompt.context = (def) => contexts.push(def);
	return { ctx, sections, contexts, warnings };
};

const tempRoot = () => mkdtempSync(join(tmpdir(), "sw-memory-recall-"));

test("protocol block is a byte-stable English block naming the four tools", () => {
	assert.ok(MEMORY_PROTOCOL.startsWith("[SWITCHMAN:MEMORY]\n"));
	for (const tool of ["sw_memory_save", "sw_memory_get", "sw_memory_list", "sw_memory_forget"]) {
		assert.ok(MEMORY_PROTOCOL.includes(tool), `protocol names ${tool}`);
	}
	assert.equal(/[\u3400-\u9fff]/.test(MEMORY_PROTOCOL), false, "no CJK bytes in injected text");
	assert.equal(MEMORY_PROTOCOL.includes("[SWITCHMAN:MEMORY]"), true);
	assert.equal(MEMORY_PROTOCOL.includes("Only filed entries are listed"), true, "the protocol says the index is the filed set");
	assert.equal(MEMORY_PROTOCOL.includes("lands in the inbox"), true, "the protocol says where an agent save lands");
});

test("off = zero bytes and no disk reads", () => {
	let reads = 0;
	const store = { list: () => { reads += 1; return []; }, touchProject: () => { reads += 1; } };
	const { ctx, sections, contexts } = fakeHost();
	applyMemory(ctx, configOf({ enabled: false }), { store, resolveProject: () => ({ key: "proj-a", path: "/projects/a" }) });
	assert.equal(sections[0].text(assembly("/repo")), "");
	assert.equal(contexts[0].text(assembly("/repo")), "");
	assert.equal(reads, 0);
});

test("enabled with an empty store renders no payload", () => {
	const root = tempRoot();
	try {
		const store = new MemoryStore({ root });
		assert.equal(renderMemoryIndex(store, "proj-a", 12), "");
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test("index ranks pinned first, project before global, tags [global], caps and counts the cut", () => {
	const root = tempRoot();
	try {
		let clock = new Date(2026, 0, 1, 12); // local noon: the rendered date stays on 2026-01-01 in every zone
		const store = new MemoryStore({ root, now: () => clock });
		const bump = (minutes) => { clock = new Date(clock.getTime() + minutes * 60_000); };
		const save = (project, name, type, description, extra = {}) => {
			bump(1);
			return store.save(project, { name, type, description, body: `body of ${name}`, status: "filed", ...extra });
		};
		save(GLOBAL_PROJECT, "alpha", "user", "prefers concise answers");
		save("proj-a", "beta", "feedback", "always run the formatter");
		save("proj-a", "gamma", "project", "release is on Friday", { pinned: true });
		save(GLOBAL_PROJECT, "delta", "reference", "where the API docs live", { pinned: true });
		save("proj-a", "epsilon", "reference", "the newest unpinned one");

		const text = renderMemoryIndex(store, "proj-a", 4);
		const lines = text.split("\n");
		assert.equal(lines[0], "Memory index (proj-a + global, 4/5):");
		assert.ok(lines[1].startsWith("- gamma — release is on Friday (project, agent, 2026-01-01)"), lines[1]);
		assert.ok(lines[2].startsWith("- delta — where the API docs live (reference, agent, 2026-01-01) [global]"), lines[2]);
		// Unpinned project tier: type weight (feedback 1 < reference 3) beats recency.
		assert.ok(lines[3].startsWith("- beta — always run the formatter (feedback, agent, 2026-01-01)"), lines[3]);
		assert.ok(lines[4].startsWith("- epsilon — the newest unpinned one (reference, agent, 2026-01-01)"), lines[4]);
		assert.equal(lines[5], "(+1 more — sw_memory_list)");
		assert.equal(lines.length, 6);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test("an inbox entry is stored but never indexed; unfile empties the payload", () => {
	const root = tempRoot();
	try {
		const store = new MemoryStore({ root, now: () => new Date(2026, 0, 1, 12) });
		store.save("proj-a", { name: "filed-note", type: "project", description: "filed by the user", body: "x", status: "filed" });
		store.save("proj-a", { name: "agent-note", type: "project", description: "written by the agent", body: "x" });
		store.save(GLOBAL_PROJECT, { name: "legacy-import", type: "reference", description: "imported, not yet reviewed", body: "x", origin: "import" });
		assert.deepEqual(
			store.list("proj-a").map((entry) => entry.name).sort(),
			["agent-note", "filed-note"],
			"the inbox entry is stored next to the filed one",
		);
		assert.equal(store.list(GLOBAL_PROJECT).length, 1, "the import is stored");

		assert.equal(
			renderMemoryIndex(store, "proj-a", 12),
			"Memory index (proj-a + global, 1/1):\n- filed-note — filed by the user (project, agent, 2026-01-01)",
		);
		store.setStatus("proj-a", "filed-note", "inbox");
		assert.equal(renderMemoryIndex(store, "proj-a", 12), "", "nothing filed = no payload at all");
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test("memoryInjectMax 0 renders nothing even with entries; a session without cwd degrades to global", () => {
	const root = tempRoot();
	try {
		const store = new MemoryStore({ root });
		store.save(GLOBAL_PROJECT, { name: "alpha", type: "user", description: "prefers concise answers", body: "x", status: "filed" });
		assert.equal(renderMemoryIndex(store, "proj-a", 0), "");
		const text = renderMemoryIndex(store, null, 12);
		assert.equal(text.split("\n")[0], "Memory index (global, 1/1):");
		assert.ok(text.split("\n")[1].startsWith("- alpha — prefers concise answers (user, agent, "));
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test("a project without a root path is labelled with the cwd; an unresolvable cwd touches nothing and lists global", () => {
	const root = tempRoot();
	try {
		const store = new MemoryStore({ root });
		store.save(GLOBAL_PROJECT, { name: "alpha", type: "user", description: "prefers concise answers", body: "x", status: "filed" });
		const touched = [];
		store.touchProject = (key, args) => touched.push([key, args]);

		const bare = fakeHost();
		applyMemory(bare.ctx, configOf(), { store, resolveProject: () => ({ key: "proj-a", path: "" }) });
		bare.contexts[0].text(assembly("/repo/sub/dir"));
		assert.deepEqual(touched, [["proj-a", { path: "/repo/sub/dir", cwd: "/repo/sub/dir" }]], "no root path: the cwd labels the project");

		touched.length = 0;
		const none = fakeHost();
		applyMemory(none.ctx, configOf(), { store, resolveProject: () => null });
		const payload = none.contexts[0].text(assembly("/repo"));
		assert.ok(payload.startsWith("Memory index (global, 1/1):"), payload);
		assert.deepEqual(touched, [], "an unresolvable cwd touches nothing");
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test("memory language: a set language opens the payload with one self-explanatory line, before the index and even with nothing filed; unset and auto add nothing", () => {
	const root = tempRoot();
	try {
		const store = new MemoryStore({ root });
		store.touchProject("proj-a", { path: "/repo", cwd: "/repo" });
		const host = fakeHost();
		applyMemory(host.ctx, configOf(), { store, resolveProject: () => ({ key: "proj-a", path: "/repo" }) });
		assert.equal(host.contexts[0].text(assembly("/repo")), "", "nothing filed and no language: still no payload at all");
		store.setMemoryLanguage(GLOBAL_PROJECT, "ja");
		const inherited = host.contexts[0].text(assembly("/repo"));
		assert.ok(inherited.startsWith("Memory language: Japanese — the user set Japanese for every project (the global memory setting),"), inherited);
		store.save(GLOBAL_PROJECT, { name: "alpha", type: "user", description: "prefers concise answers", body: "x", status: "filed" });
		const withIndex = host.contexts[0].text(assembly("/repo"));
		assert.ok(withIndex.startsWith("Memory language: Japanese"), withIndex);
		assert.ok(withIndex.includes("\n\nMemory index (proj-a + global, 1/1):"), withIndex);
		store.setMemoryLanguage("proj-a", "auto");
		assert.ok(host.contexts[0].text(assembly("/repo")).startsWith("Memory index ("), "auto at the project tier drops the line: the model decides");
		store.setMemoryLanguage("proj-a", "de");
		assert.ok(host.contexts[0].text(assembly("/repo")).startsWith("Memory language: German — the user set German for this project,"), "the project's own setting names the project");
		const bare = fakeHost();
		applyMemory(bare.ctx, configOf(), { store, resolveProject: () => null });
		assert.ok(bare.contexts[0].text(assembly("/repo")).startsWith("Memory language: Japanese"), "a session without a usable cwd follows the global tier");
		assert.equal(renderMemoryLanguage("", "global"), "");
		assert.equal(renderMemoryLanguage("klingon", "project"), "", "an unknown code renders nothing");
		assert.equal(/[\u3400-\u9fff]/.test(renderMemoryLanguage("zh-hans", "project")), false, "the injected line names the language in English");
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test("registers head section and tail context once with fixed slots; legacy host embeds the payload", () => {
	const root = tempRoot();
	try {
		const store = new MemoryStore({ root });
		store.save("proj-a", { name: "beta", type: "feedback", description: "always run the formatter", body: "x", status: "filed" });
		const touched = [];
		const touchedArgs = [];
		store.touchProject = (key, args) => { touched.push(key); touchedArgs.push(args); };
		const resolved = [];
		const resolveProject = (cwd) => { resolved.push(cwd); return { key: "proj-a", path: "/projects/a" }; };

		const { ctx, sections, contexts } = fakeHost();
		applyMemory(ctx, configOf(), { store, resolveProject });
		assert.equal(sections.length, 1);
		assert.deepEqual([sections[0].name, sections[0].order, sections[0].interpolate], ["switchman:memory", MEMORY_ORDER, false]);
		assert.deepEqual([contexts[0].name, contexts[0].order, contexts[0].required], ["switchman:memory-index", MEMORY_LIVE_ORDER, true]);
		assert.equal(sections[0].text(assembly("/repo")), MEMORY_PROTOCOL);
		const payload = contexts[0].text(assembly("/repo"));
		assert.ok(payload.startsWith("Memory index (proj-a + global, 1/1):\n- beta — "), payload);
		contexts[0].text(assembly("/repo"));
		assert.deepEqual(resolved, ["/repo", "/repo"], "the key is resolved per assembly");
		assert.deepEqual(touched, ["proj-a"], "the project is touched once per process");
		assert.deepEqual(touchedArgs, [{ path: "/projects/a", cwd: "/repo" }], "the project root labels the project; the cwd is recorded apart");

		const legacy = fakeHost({ legacy: true });
		applyMemory(legacy.ctx, configOf(), { store, resolveProject });
		assert.equal(legacy.contexts.length, 0);
		assert.equal(legacy.sections[0].text(assembly("/repo")), `${MEMORY_PROTOCOL}\n\n${payload}`);
		assert.equal(legacy.warnings.length, 1, "legacy degradation is diagnosed once");
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});
