// Memory management routes (host/memory/routes.js): the exact paths, the
// fence, the status mapping of MemoryError, the CAS on PUT/DELETE, the forced
// user origin, and the recycle bin / history views. Expectations are derived
// from the store's documented behaviour (design 2026-12-25 §4.1/§4.4), never
// from a previous run.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { test } from "node:test";

import { MEMORY_ROUTES, applyMemoryRoutes, makeMemoryRoutes } from "../../host/memory/routes.js";
import { GLOBAL_PROJECT, MemoryStore, resolveProjectKeySync, resolveProjectSync } from "../../host/memory/store.js";

/** A store under a temp root with a clock the test advances by hand. */
function makeStore() {
	const root = mkdtempSync(join(tmpdir(), "sw-mem-routes-"));
	// Noon UTC keeps the stamped date on 2026-12-25 in every time zone.
	let seconds = 0;
	// Local noon: the rendered date stays on 2026-12-25 in every process time zone.
	const store = new MemoryStore({ root, now: () => new Date(new Date(2026, 11, 25, 12, 0, 0).getTime() + seconds++ * 1000) });
	return { root, store };
}

/** Drive one route handler with a fake req/res; the JSON reply is returned. */
async function call(ctx, store, method, url, { body, remoteAddress = "127.0.0.1", contentType = "application/json" } = {}) {
	const route = makeMemoryRoutes(ctx, { store }).find((candidate) => candidate.path === url.split("?")[0]);
	assert.ok(route, `precondition: a route is registered for ${url}`);
	const res = {
		status: null,
		json: null,
		writeHead(status) {
			this.status = status;
		},
		end(text) {
			this.json = JSON.parse(text);
		},
	};
	// A real IncomingMessage yields Buffers; readJsonBody concatenates them.
	const chunks = body === undefined ? [] : [Buffer.from(typeof body === "string" ? body : JSON.stringify(body))];
	const req = Readable.from(chunks);
	req.method = method;
	req.url = url;
	req.headers = { host: "localhost:49730", ...(contentType ? { "content-type": contentType } : {}) };
	req.socket = { remoteAddress };
	await route.handler(req, res);
	return res;
}

const quiet = { logger: { warn() {} } };

function sampleInput(overrides = {}) {
	return { project: "global", name: "release-steps", type: "project", description: "How this repo releases", body: "Tag, then GitHub Actions.", ...overrides };
}

test("memory routes: the family is registered with auth required and disposed through ctx.effect", () => {
	const registered = [];
	const disposed = [];
	let disposeAll = undefined;
	const ctx = {
		logger: { warn() {} },
		effect(fn) {
			disposeAll = fn();
		},
		webServer: {
			register(route) {
				registered.push(route);
				return () => disposed.push(route.path);
			},
		},
	};
	applyMemoryRoutes(ctx, { store: makeStore().store });
	assert.deepEqual(registered.map((route) => route.path).sort(), Object.values(MEMORY_ROUTES).slice().sort(), "one registration per path");
	assert.ok(registered.every((route) => route.kind === "exact" && route.auth === "required"), "exact paths behind the host admission check");
	assert.equal(disposed.length, 0, "nothing disposed while mounted");
	disposeAll();
	assert.equal(disposed.length, registered.length, "the effect disposes every registration");
});

test("memory routes: the loopback fence answers 403 and a wrong method 405", async () => {
	const { store } = makeStore();
	const forbidden = await call(quiet, store, "GET", MEMORY_ROUTES.projects, { remoteAddress: "10.0.0.9" });
	assert.equal(forbidden.status, 403);
	assert.equal(forbidden.json.error, "forbidden: loopback-only");
	const wrong = await call(quiet, store, "DELETE", MEMORY_ROUTES.projects);
	assert.equal(wrong.status, 405);
	assert.match(wrong.json.error, /method not allowed: DELETE/);
});

test("memory routes: GET projects lists global first and every touched project", async () => {
	const { store } = makeStore();
	store.touchProject("alpha", { path: "/tmp/alpha", cwd: "/tmp/alpha" });
	const res = await call(quiet, store, "GET", MEMORY_ROUTES.projects);
	assert.equal(res.status, 200);
	assert.equal(res.json.projects[0].key, "global");
	assert.equal(res.json.projects[0].global, true);
	assert.deepEqual(res.json.projects.slice(1).map((row) => row.key), ["alpha"]);
	assert.equal(res.json.projects[1].path, "/tmp/alpha");
	assert.equal(res.json.projects[1].global, false);
});

test("memory routes: GET projects carries each tier's inbox count and its memory-language fields", async () => {
	const { store } = makeStore();
	store.touchProject("alpha", { path: "/tmp/alpha", cwd: "/tmp/alpha" });
	store.touchProject("beta", { path: "/tmp/beta", cwd: "/tmp/beta" });
	store.save("alpha", { name: "pending", type: "project", description: "not filed yet", body: "b" });
	store.save("alpha", { name: "kept", type: "project", description: "filed", body: "b", origin: "user" });
	store.save(GLOBAL_PROJECT, { name: "gone", type: "project", description: "forgotten", body: "b" });
	store.forget(GLOBAL_PROJECT, "gone", "test");
	store.setMemoryLanguage(GLOBAL_PROJECT, "de");
	store.setMemoryLanguage("alpha", "auto");
	const res = await call(quiet, store, "GET", MEMORY_ROUTES.projects);
	assert.equal(res.status, 200);
	const rows = Object.fromEntries(res.json.projects.map((row) => [row.key, row]));
	assert.deepEqual(Object.keys(rows), ["global", "beta", "alpha"], "global first, then most recently seen (beta was touched after alpha)");
	assert.equal(rows.global.inbox, 0, "a trashed entry is not pending");
	assert.equal(rows.alpha.inbox, 1, "only the inbox entry counts");
	assert.equal(rows.beta.inbox, 0);
	assert.deepEqual([rows.global.memoryLanguage, rows.global.effectiveLanguage], ["de", "de"]);
	assert.deepEqual([rows.alpha.memoryLanguage, rows.alpha.effectiveLanguage], ["auto", ""], "auto overrides the global tier: the model decides");
	assert.deepEqual([rows.beta.memoryLanguage, rows.beta.effectiveLanguage], ["", "de"], "an unset project follows the global tier");
	assert.ok(!("memoryLanguage" in store.readMeta().projects.beta), "an unset tier stores nothing");
	assert.deepEqual([rows.global.registered, rows.alpha.registered, rows.beta.registered], [true, true, true], "every row says whether the registry knows the project");
});

test("memory routes: the workspaces label the rows, and one without a memory is a candidate whose first create registers it", async () => {
	const { store } = makeStore();
	const dir = mkdtempSync(join(tmpdir(), "sw-mem-ws-"));
	const key = resolveProjectKeySync(dir);
	const registry = {
		list: () => [
			{ id: "w1", title: "Alpha", path: dir },
			{ id: "w2", title: "Alpha again, another workspace on the same folder", path: dir },
			{ id: "w3", title: "No main directory" },
		],
	};
	const ctx = { ...quiet, get: (name) => (name === "workspaceRegistry" ? registry : undefined) };
	// Without the registry (an older host) the reply still has the field.
	const bare = await call(quiet, store, "GET", MEMORY_ROUTES.projects);
	assert.equal(bare.status, 200);
	assert.deepEqual(bare.json.candidates, []);
	assert.equal(bare.json.projects[0].title, "", "no workspace, no title");
	const before = await call(ctx, store, "GET", MEMORY_ROUTES.projects);
	assert.deepEqual(before.json.candidates, [{ key, path: dir, title: "Alpha" }], "one row per project key: the first workspace's title and the workspace directory");
	assert.equal(before.json.projects.some((row) => row.key === key), false, "not a memory project yet");
	store.touchProject("beta", { path: "/tmp/beta", cwd: "/tmp/beta" });
	const created = await call(ctx, store, "POST", MEMORY_ROUTES.collection, { body: sampleInput({ project: key, name: "first-note" }) });
	assert.equal(created.status, 200, "the create-only POST answers 200");
	const after = await call(ctx, store, "GET", MEMORY_ROUTES.projects);
	assert.deepEqual(after.json.candidates, [], "the project has a memory now");
	const row = after.json.projects.find((candidate) => candidate.key === key);
	assert.deepEqual([row.registered, row.path, row.lastCwd], [true, resolveProjectSync(dir).path, dir], "registered with the workspace's directory: a label in the picker, and a path the language route accepts");
	assert.equal(row.title, "Alpha", "a memory project is labelled by its workspace too");
	assert.equal(after.json.projects.find((candidate) => candidate.key === "beta").title, "", "a project no workspace resolves to has no title");
	assert.equal(after.json.projects.find((candidate) => candidate.key === GLOBAL_PROJECT).title, "");
	assert.doesNotThrow(() => store.setMemoryLanguage(key, "de"), "the memory-language selector opens for the new project");
	// A key no workspace resolves to stays folder-only, as before.
	const loose = await call(ctx, store, "POST", MEMORY_ROUTES.collection, { body: sampleInput({ project: "loose-project", name: "note" }) });
	assert.equal(loose.status, 200);
	const listed = await call(ctx, store, "GET", MEMORY_ROUTES.projects);
	assert.equal(listed.json.projects.find((candidate) => candidate.key === "loose-project").registered, false);
	rmSync(dir, { recursive: true, force: true });
});

test("memory routes: the language route reads and sets one tier's memory language; the store's refusal maps to 400", async () => {
	const { store } = makeStore();
	store.touchProject("alpha", { path: "/tmp/alpha", cwd: "/tmp/alpha" });
	store.setMemoryLanguage(GLOBAL_PROJECT, "de");
	const read = await call(quiet, store, "GET", `${MEMORY_ROUTES.language}?project=alpha`);
	assert.equal(read.status, 200);
	assert.equal(read.json.project, "alpha");
	assert.equal(read.json.memoryLanguage, "");
	assert.equal(read.json.effectiveLanguage, "de", "the project follows the global tier");
	assert.equal(read.json.languages.en, "English", "the whitelist travels with the reply");
	const set = await call(quiet, store, "PUT", MEMORY_ROUTES.language, { body: { project: "alpha", language: "auto" } });
	assert.equal(set.status, 200);
	assert.deepEqual([set.json.project, set.json.memoryLanguage, set.json.effectiveLanguage], ["alpha", "auto", ""]);
	assert.equal(store.memoryLanguageOf("alpha"), "");
	const back = await call(quiet, store, "PUT", MEMORY_ROUTES.language, { body: { project: "alpha", language: "inherit" } });
	assert.equal(back.status, 200);
	assert.equal(back.json.effectiveLanguage, "de", "inherit follows the global tier again");
	const globalRead = await call(quiet, store, "GET", MEMORY_ROUTES.language);
	assert.equal(globalRead.json.project, GLOBAL_PROJECT, "without a project the global tier is meant");
	const bad = await call(quiet, store, "PUT", MEMORY_ROUTES.language, { body: { language: "klingon" } });
	assert.equal(bad.status, 400);
	assert.equal(bad.json.code, "INVALID_LANGUAGE");
	// A folder without a registry row is listed (its entries are reachable)
	// but takes no setting: the route maps the store's refusal.
	mkdirSync(store.resolvePath("projects", "folder-only"), { recursive: true });
	const listed = await call(quiet, store, "GET", MEMORY_ROUTES.projects);
	assert.equal(listed.json.projects.find((row) => row.key === "folder-only")?.registered, false, "a folder-only tier is listed without the setting");
	const unknown = await call(quiet, store, "PUT", MEMORY_ROUTES.language, { body: { project: "folder-only", language: "en" } });
	assert.equal(unknown.status, 400, "the write is refused at the route");
	assert.equal(unknown.json.code, "INVALID_PROJECT");
	assert.equal(store.readMeta().projects["folder-only"], undefined, "the refusal writes no registry row");
	assert.equal((await call(quiet, store, "DELETE", MEMORY_ROUTES.language)).status, 405);
	assert.equal((await call(quiet, store, "GET", MEMORY_ROUTES.language, { remoteAddress: "10.0.0.9" })).status, 403, "behind the loopback fence");
});

test("memory routes: GET the collection defaults to global, ranks like the index, and refuses an unknown type", async () => {
	const { store } = makeStore();
	// Order by rankEntries: pinned first, then the type weight (user before
	// project), and only then `updated` descending.
	store.save("global", sampleInput({ name: "later-project", description: "p" }));
	store.save("global", sampleInput({ name: "earlier-user", type: "user", description: "u" }));
	store.save("global", sampleInput({ name: "pinned-other", type: "other", description: "o", pinned: true }));
	const res = await call(quiet, store, "GET", MEMORY_ROUTES.collection);
	assert.equal(res.status, 200);
	assert.equal(res.json.project, "global");
	assert.deepEqual(res.json.entries.map((row) => row.name), ["pinned-other", "earlier-user", "later-project"]);
	assert.ok(res.json.entries.every((row) => !("body" in row)), "list rows leave the body out");
	// store.save without an origin stamps `agent`; the tag has a leading space.
	assert.equal(res.json.entries[0].line, "- pinned-other — o (other, agent, 2026-12-25) [global]");

	const filtered = await call(quiet, store, "GET", `${MEMORY_ROUTES.collection}?type=user`);
	assert.deepEqual(filtered.json.entries.map((row) => row.name), ["earlier-user"]);
	const searched = await call(quiet, store, "GET", `${MEMORY_ROUTES.collection}?q=LATER`);
	assert.deepEqual(searched.json.entries.map((row) => row.name), ["later-project"], "q matches name or description, case-insensitively");

	const bad = await call(quiet, store, "GET", `${MEMORY_ROUTES.collection}?type=secret`);
	assert.equal(bad.status, 400);
	assert.equal(bad.json.code, "INVALID_TYPE");
});

test("memory routes: POST creates a user-origin memory and maps store refusals", async () => {
	const { store } = makeStore();
	const created = await call(quiet, store, "POST", MEMORY_ROUTES.collection, { body: sampleInput({ origin: "agent" }) });
	assert.equal(created.status, 200);
	assert.equal(created.json.entry.name, "release-steps");
	assert.equal(created.json.entry.origin, "user", "a client cannot claim another origin");
	assert.equal(created.json.entry.body, "Tag, then GitHub Actions.");
	assert.equal(created.json.entry.updated, created.json.entry.created);
	assert.equal(store.get("global", "release-steps").description, "How this repo releases");

	const noProject = await call(quiet, store, "POST", MEMORY_ROUTES.collection, { body: sampleInput({ project: "" }) });
	assert.equal(noProject.status, 400);
	assert.equal(noProject.json.code, "INVALID_INPUT");
	const noDescription = await call(quiet, store, "POST", MEMORY_ROUTES.collection, { body: sampleInput({ name: "bare", description: "  " }) });
	assert.equal(noDescription.status, 400);
	assert.equal(noDescription.json.code, "INVALID_DESCRIPTION");
	const secret = await call(quiet, store, "POST", MEMORY_ROUTES.collection, { body: sampleInput({ name: "creds", body: "password: correct-horse-battery" }) });
	assert.equal(secret.status, 422);
	assert.equal(secret.json.code, "SECRET_REFUSED");
	const array = await call(quiet, store, "POST", MEMORY_ROUTES.collection, { body: [1, 2] });
	assert.equal(array.status, 400);
	assert.equal(array.json.code, "INVALID_INPUT");
	const text = await call(quiet, store, "POST", MEMORY_ROUTES.collection, { body: "{}", contentType: "text/plain" });
	assert.equal(text.status, 415);
	const broken = await call(quiet, store, "POST", MEMORY_ROUTES.collection, { body: "{not json" });
	assert.equal(broken.status, 400);
});

test("memory routes: GET one item answers the body, 404 when missing, 400 without a name", async () => {
	const { store } = makeStore();
	store.save("global", sampleInput());
	const res = await call(quiet, store, "GET", `${MEMORY_ROUTES.item}?project=global&name=release-steps`);
	assert.equal(res.status, 200);
	assert.equal(res.json.entry.body, "Tag, then GitHub Actions.");
	assert.equal(res.json.line, "- release-steps — How this repo releases (project, agent, 2026-12-25) [global]");
	const missing = await call(quiet, store, "GET", `${MEMORY_ROUTES.item}?project=global&name=nope`);
	assert.equal(missing.status, 404);
	assert.equal(missing.json.code, "NOT_FOUND");
	const nameless = await call(quiet, store, "GET", `${MEMORY_ROUTES.item}?project=global`);
	assert.equal(nameless.status, 400);
	assert.equal(nameless.json.code, "INVALID_INPUT");
});

test("memory routes: PUT requires expected.updated and refuses a stale one with 409", async () => {
	const { store } = makeStore();
	const first = (await call(quiet, store, "POST", MEMORY_ROUTES.collection, { body: sampleInput() })).json.entry;
	const noExpected = await call(quiet, store, "PUT", MEMORY_ROUTES.item, { body: sampleInput({ description: "edited" }) });
	assert.equal(noExpected.status, 400);
	assert.equal(noExpected.json.code, "INVALID_INPUT");
	const stale = await call(quiet, store, "PUT", MEMORY_ROUTES.item, { body: sampleInput({ description: "edited", expected: { updated: "2020-01-01T00:00:00+00:00" } }) });
	assert.equal(stale.status, 409);
	assert.equal(stale.json.code, "CONFLICT");
	assert.equal(store.get("global", "release-steps").description, "How this repo releases", "a stale edit writes nothing");

	const edited = await call(quiet, store, "PUT", MEMORY_ROUTES.item, { body: sampleInput({ description: "edited", pinned: true, expected: { updated: first.updated } }) });
	assert.equal(edited.status, 200);
	assert.equal(edited.json.entry.description, "edited");
	assert.equal(edited.json.entry.pinned, true);
	assert.equal(edited.json.entry.created, first.created, "an edit keeps the creation stamp");
	assert.notEqual(edited.json.entry.updated, first.updated, "an edit moves the updated stamp");
	assert.equal(store.listHistory("global", "release-steps").length, 1, "the replaced version is kept in .history");
});

test("memory routes: DELETE forgets into the trash with its reason and CAS, then answers 404", async () => {
	const { store } = makeStore();
	const entry = (await call(quiet, store, "POST", MEMORY_ROUTES.collection, { body: sampleInput() })).json.entry;
	const stale = await call(quiet, store, "DELETE", `${MEMORY_ROUTES.item}?project=global&name=release-steps&expected=2020-01-01T00%3A00%3A00%2B00%3A00`);
	assert.equal(stale.status, 409);
	assert.equal(stale.json.code, "CONFLICT");
	const forgotten = await call(quiet, store, "DELETE", `${MEMORY_ROUTES.item}?project=global&name=release-steps&reason=outdated`);
	assert.equal(forgotten.status, 200);
	assert.deepEqual(forgotten.json, { ok: true });
	assert.equal(store.get("global", "release-steps"), null);
	const trash = await call(quiet, store, "GET", `${MEMORY_ROUTES.trash}?project=global`);
	assert.equal(trash.json.entries.length, 1);
	assert.equal(trash.json.entries[0].name, "release-steps");
	assert.equal(trash.json.entries[0].forgottenReason, "outdated");
	assert.ok(!("body" in trash.json.entries[0]), "trash rows leave the body out");
	const again = await call(quiet, store, "DELETE", `${MEMORY_ROUTES.item}?project=global&name=release-steps`);
	assert.equal(again.status, 404);
	assert.equal(again.json.code, "NOT_FOUND");
});

test("memory routes: restore moves a trash entry back, refuses a live duplicate, then finds nothing", async () => {
	const { store } = makeStore();
	await call(quiet, store, "POST", MEMORY_ROUTES.collection, { body: sampleInput() });
	await call(quiet, store, "DELETE", `${MEMORY_ROUTES.item}?project=global&name=release-steps`);
	// POST is create-only, so the live duplicate is made through the store.
	store.save("global", { name: "release-steps", type: "project", description: "recreated", body: "Tag, then GitHub Actions." }, { expectedUpdated: null });
	const duplicate = await call(quiet, store, "POST", MEMORY_ROUTES.restore, { body: { project: "global", name: "release-steps" } });
	assert.equal(duplicate.status, 409);
	assert.equal(duplicate.json.code, "CONFLICT");
	await call(quiet, store, "DELETE", `${MEMORY_ROUTES.item}?project=global&name=release-steps`);

	const restored = await call(quiet, store, "POST", MEMORY_ROUTES.restore, { body: { project: "global", name: "release-steps" } });
	assert.equal(restored.status, 200);
	assert.equal(restored.json.ok, true);
	assert.equal(restored.json.entry.description, "recreated", "the newest trash copy wins");
	assert.equal(store.get("global", "release-steps").description, "recreated");
	assert.equal(store.listTrash("global").length, 0);
	const nothing = await call(quiet, store, "POST", MEMORY_ROUTES.restore, { body: { project: "global", name: "release-steps" } });
	assert.equal(nothing.status, 404);
	const nameless = await call(quiet, store, "POST", MEMORY_ROUTES.restore, { body: { project: "global" } });
	assert.equal(nameless.status, 400);
});

test("memory routes: purge deletes a trash entry for good and then answers 404", async () => {
	const { store } = makeStore();
	await call(quiet, store, "POST", MEMORY_ROUTES.collection, { body: sampleInput() });
	await call(quiet, store, "DELETE", `${MEMORY_ROUTES.item}?project=global&name=release-steps`);
	const purged = await call(quiet, store, "POST", MEMORY_ROUTES.purge, { body: { project: "global", name: "release-steps" } });
	assert.equal(purged.status, 200);
	assert.deepEqual(purged.json, { ok: true });
	assert.equal(store.listTrash("global").length, 0);
	const again = await call(quiet, store, "POST", MEMORY_ROUTES.purge, { body: { project: "global", name: "release-steps" } });
	assert.equal(again.status, 404);
	assert.equal(again.json.code, "NOT_FOUND");
});

test("memory routes: GET history returns each kept version with its own body, newest first", async () => {
	const { root, store } = makeStore();
	let entry = (await call(quiet, store, "POST", MEMORY_ROUTES.collection, { body: sampleInput({ body: "A" }) })).json.entry;
	entry = (await call(quiet, store, "PUT", MEMORY_ROUTES.item, { body: sampleInput({ body: "B", expected: { updated: entry.updated } }) })).json.entry;
	await call(quiet, store, "PUT", MEMORY_ROUTES.item, { body: sampleInput({ body: "C", expected: { updated: entry.updated } }) });
	const res = await call(quiet, store, "GET", `${MEMORY_ROUTES.history}?project=global&name=release-steps`);
	assert.equal(res.status, 200);
	assert.deepEqual(res.json.versions.map((version) => version.body), ["B", "A"], "newest first; the live body is not a version");
	assert.equal(res.json.versions[0].description, "How this repo releases");
	assert.equal(res.json.versions[0].type, "project");
	// The version on disk is a whole document the route parsed back.
	const onDisk = readFileSync(join(root, "projects", "global", ".history", res.json.versions[0].file), "utf8");
	assert.ok(onDisk.includes("[Current Memory]") === false, "the plugin's own flat format, not ZCode's");
	assert.ok(onDisk.includes("body: B") || onDisk.endsWith("B\n"), "the kept version holds the body it replaced");
	const nameless = await call(quiet, store, "GET", `${MEMORY_ROUTES.history}?project=global`);
	assert.equal(nameless.status, 400);
});

test("memory routes: POST creates only — a second POST with the same name is a 409, not an overwrite", async () => {
	const { store } = makeStore();
	assert.equal((await call(quiet, store, "POST", MEMORY_ROUTES.collection, { body: sampleInput() })).status, 200);
	const again = await call(quiet, store, "POST", MEMORY_ROUTES.collection, { body: sampleInput({ description: "sneaky edit" }) });
	assert.equal(again.status, 409);
	assert.equal(again.json.code, "CONFLICT");
	const live = await call(quiet, store, "GET", `${MEMORY_ROUTES.item}?project=global&name=release-steps`);
	assert.equal(live.json.entry.description, "How this repo releases");
});

test("memory routes: a throwing store answers 500 INTERNAL on projects, trash and history instead of hanging", async () => {
	const warnings = [];
	const ctx = { logger: { warn(...args) { warnings.push(args); } } };
	const broken = {
		listProjects() { throw new Error("disk gone"); },
		listTrash() { throw new Error("disk gone"); },
		listHistory() { throw new Error("disk gone"); },
	};
	for (const url of [MEMORY_ROUTES.projects, `${MEMORY_ROUTES.trash}?project=global`, `${MEMORY_ROUTES.history}?project=global&name=x`]) {
		const res = await call(ctx, broken, "GET", url);
		assert.equal(res.status, 500, url);
		assert.deepEqual(res.json, { error: "internal error", code: "INTERNAL" });
	}
	assert.equal(warnings.length, 3, "every failure is logged");
});

test("memory routes: PUT and DELETE accept an empty expected stamp for a stamp-less entry, and a non-object expected is a 400", async () => {
	const { root, store } = makeStore();
	const dir = join(root, "projects", "global", "memory");
	mkdirSync(dir, { recursive: true });
	writeFileSync(join(dir, "legacy-a.md"), "---\nname: legacy-a\ntype: reference\ndescription: Imported without a stamp.\n---\nBody A\n");
	writeFileSync(join(dir, "legacy-b.md"), "---\nname: legacy-b\ntype: reference\ndescription: Imported without a stamp.\n---\nBody B\n");
	const malformed = await call(quiet, store, "PUT", MEMORY_ROUTES.item, { body: sampleInput({ name: "legacy-a", expected: "stamplike" }) });
	assert.equal(malformed.status, 400);
	assert.equal(malformed.json.code, "INVALID_INPUT");

	const edited = await call(quiet, store, "PUT", MEMORY_ROUTES.item, { body: sampleInput({ name: "legacy-a", description: "Edited.", expected: { updated: "" } }) });
	assert.equal(edited.status, 200);
	assert.equal(edited.json.entry.description, "Edited.");
	assert.notEqual(edited.json.entry.updated, "", "the save stamps the entry");

	const stale = await call(quiet, store, "DELETE", `${MEMORY_ROUTES.item}?project=global&name=legacy-a&expected=`);
	assert.equal(stale.status, 409, "the empty stamp no longer names the now-stamped entry");
	const forgotten = await call(quiet, store, "DELETE", `${MEMORY_ROUTES.item}?project=global&name=legacy-b&expected=`);
	assert.equal(forgotten.status, 200);
	assert.equal(forgotten.json.ok, true);
});

test("memory routes: a create with pinned ranks first; every manager create is filed by its user origin", async () => {
	const { store } = makeStore();
	// An older, heavier, unpinned note that is filed: pinned still ranks first.
	store.save("global", { name: "older", type: "reference", description: "older note", body: "b", origin: "user" }, { expectedUpdated: null });
	const created = await call(quiet, store, "POST", MEMORY_ROUTES.collection, { body: sampleInput({ name: "by-hand", pinned: true }) });
	assert.equal(created.status, 200);
	assert.equal(created.json.entry.pinned, true);
	assert.equal(store.get("global", "by-hand").pinned, true);
	const list = await call(quiet, store, "GET", `${MEMORY_ROUTES.collection}?project=global`);
	assert.deepEqual(list.json.entries.map((row) => row.name), ["by-hand", "older"]);
	// Without the flag the create is filed but unpinned: after the pinned row,
	// by type weight among the unpinned filed rows (project 1 < reference 3).
	const plain = await call(quiet, store, "POST", MEMORY_ROUTES.collection, { body: sampleInput({ name: "plain" }) });
	assert.equal(plain.json.entry.pinned, false);
	assert.equal(plain.json.entry.status, "filed", "the manager forces origin user, and user writes are filed");
	assert.equal(store.get("global", "plain").status, "filed");
	const after = await call(quiet, store, "GET", `${MEMORY_ROUTES.collection}?project=global`);
	assert.deepEqual(after.json.entries.map((row) => row.name), ["by-hand", "plain", "older"]);
});

test("memory routes: POST status files and unfiles through a save — CAS, 400 and 404 included", async () => {
	const { store } = makeStore();
	// An agent save waits in the inbox: stored, listed, but not filed.
	store.save("global", { name: "agent-note", type: "project", description: "written by the agent", body: "b" }, { expectedUpdated: null });
	const inboxRow = (await call(quiet, store, "GET", `${MEMORY_ROUTES.collection}?project=global`)).json.entries[0];
	assert.equal(inboxRow.status, "inbox");
	const stamp = inboxRow.updated;

	const missing = await call(quiet, store, "POST", MEMORY_ROUTES.status, { body: { project: "global", name: "agent-note", status: "filed" } });
	assert.equal(missing.status, 400, "expected.updated is required");
	assert.equal(missing.json.code, "INVALID_INPUT");
	const bad = await call(quiet, store, "POST", MEMORY_ROUTES.status, { body: { project: "global", name: "agent-note", status: "archived", expected: { updated: stamp } } });
	assert.equal(bad.status, 400);
	assert.equal(bad.json.code, "INVALID_STATUS");
	const unknown = await call(quiet, store, "POST", MEMORY_ROUTES.status, { body: { project: "global", name: "nope", status: "filed", expected: { updated: stamp } } });
	assert.equal(unknown.status, 404);

	const filed = await call(quiet, store, "POST", MEMORY_ROUTES.status, { body: { project: "global", name: "agent-note", status: "filed", expected: { updated: stamp } } });
	assert.equal(filed.status, 200);
	assert.equal(filed.json.entry.status, "filed");
	assert.notEqual(filed.json.entry.updated, stamp, "the transition is a save with a new stamp");
	assert.equal(filed.json.line, "- agent-note — written by the agent (project, agent, 2026-12-25) [global]");
	const again = await call(quiet, store, "POST", MEMORY_ROUTES.status, { body: { project: "global", name: "agent-note", status: "filed", expected: { updated: filed.json.entry.updated } } });
	assert.equal(again.status, 200, "the same status with the current stamp is a no-op");
	assert.equal(again.json.entry.updated, filed.json.entry.updated);
	const sameStale = await call(quiet, store, "POST", MEMORY_ROUTES.status, { body: { project: "global", name: "agent-note", status: "filed", expected: { updated: stamp } } });
	assert.equal(sameStale.status, 409, "the stamp is checked before the no-op");

	const stale = await call(quiet, store, "POST", MEMORY_ROUTES.status, { body: { project: "global", name: "agent-note", status: "inbox", expected: { updated: stamp } } });
	assert.equal(stale.status, 409, "a tab holding the old stamp cannot unfile");
	const unfiled = await call(quiet, store, "POST", MEMORY_ROUTES.status, { body: { project: "global", name: "agent-note", status: "inbox", expected: { updated: filed.json.entry.updated } } });
	assert.equal(unfiled.status, 200);
	assert.equal(unfiled.json.entry.status, "inbox");
	assert.equal(unfiled.json.entry.body, "b", "the body travels with the status change");
	assert.ok(store.listHistory("global", "agent-note").length >= 2, "each change left a history snapshot");
});
