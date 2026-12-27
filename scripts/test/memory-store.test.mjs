/** Memory store: frontmatter round trip, file layout, compare-and-swap,
 *  confinement, credential refusal, trash, history, and the project key
 *  shared by every worktree of one repository. */

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import {
	GLOBAL_PROJECT,
	MemoryError,
	MemoryStore,
	findSecret,
	formatDocument,
	formatTimestamp,
	indexLine,
	normalizeMemoryLanguage,
	parseDocument,
	projectKeyFor,
	rankEntries,
	resetProjectKeyCache,
	resolveProject,
	resolveProjectKey,
	resolveProjectKeySync,
	resolveProjectSync,
	slugify,
} from "../../host/memory/store.js";

function tempRoot() {
	return mkdtempSync(join(tmpdir(), "sw-memory-store-"));
}

/** A clock the test moves by hand: one second per call. */
function clock(startMs = Date.UTC(2026, 11, 25, 0, 0, 0)) {
	let ticks = 0;
	return () => new Date(startMs + 1000 * ticks++);
}

function entry(project, overrides = {}) {
	return {
		project,
		name: "deploy-target",
		type: "reference",
		description: "Where the service is deployed.",
		created: "2026-12-20T11:02:00+08:00",
		updated: "2026-12-20T11:02:00+08:00",
		origin: "agent",
		status: "filed",
		pinned: false,
		body: "",
		...overrides,
	};
}

test("slugify keeps letters, digits, dots, and hyphens only", () => {
	assert.equal(slugify("Deploy Target"), "deploy-target");
	assert.equal(slugify("  test_database_147 "), "test-database-147");
	assert.equal(slugify("a/../../b"), "a.b");
	assert.equal(slugify("测试数据库"), "测试数据库");
	assert.equal(slugify("---"), "");
	assert.equal(slugify("x".repeat(100)).length, 64);
});

test("formatTimestamp is ISO with a numeric offset", () => {
	assert.match(formatTimestamp(new Date(Date.UTC(2026, 11, 25, 0, 0, 0))), /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$/);
});

test("parseDocument reads the flat shape and round-trips awkward scalars", () => {
	for (const awkward of ["a: b", " leading", "trailing ", "- item", "#hash", 'say "hi"', "line\nbreak", "tab\there", "yes", "42", "https://example.com/x"]) {
		const document = formatDocument({ name: "x", description: awkward, pinned: false }, "Body text");
		assert.match(document, /^---\nname: x\n/, document);
		const parsed = parseDocument(document);
		assert.equal(parsed.data.name, "x");
		assert.equal(parsed.data.description, awkward);
		assert.equal(parsed.data.pinned, false);
		assert.equal(parsed.body, "Body text");
	}
	const url = formatDocument({ description: "https://example.com/x" });
	assert.match(url, /^---\ndescription: https:\/\/example\.com\/x\n/s, "a URL stays a plain scalar");
});

test("parseDocument accepts the nested ZCode shape, block scalars, and no frontmatter", () => {
	const zcode = [
		"---",
		"name: test-database-147",
		"description: 192.168.123.147:3306 是用户确认的测试数据库环境。",
		"metadata:",
		"  node_type: memory",
		"  type: reference",
		"  originSessionId: sess_abc",
		"  created: 2026-12-17",
		"  updated: 2026-12-17",
		"---",
		"[Current Memory]",
		"Body",
	].join("\n");
	const parsed = parseDocument(zcode);
	assert.equal(parsed.data.name, "test-database-147");
	assert.equal(parsed.data.description, "192.168.123.147:3306 是用户确认的测试数据库环境。");
	assert.deepEqual(parsed.data.metadata, { node_type: "memory", type: "reference", originSessionId: "sess_abc", created: "2026-12-17", updated: "2026-12-17" });
	assert.equal(parsed.body, "[Current Memory]\nBody");

	const block = parseDocument("---\ndescription: |\n  first\n  second\n---\nB");
	assert.equal(block.data.description, "first\nsecond");
	assert.equal(block.body, "B");

	const plain = parseDocument("just a body");
	assert.deepEqual(plain.data, {});
	assert.equal(plain.body, "just a body");

	const unterminated = parseDocument("---\nname: x\nno closer");
	assert.deepEqual(unterminated.data, {});
	assert.equal(unterminated.body, "---\nname: x\nno closer");
});

test("findSecret names credential shapes and leaves prose alone", () => {
	assert.equal(findSecret("db password: hunter2hunter2"), "assigned-secret");
	assert.equal(findSecret("-----BEGIN RSA PRIVATE KEY-----"), "private-key");
	assert.equal(findSecret("mysql://app:s3cretpass@10.0.0.5/db"), "url-credentials");
	assert.equal(findSecret("token AKIAIOSFODNN7EXAMPLE"), "aws-access-key");
	assert.equal(findSecret("the password is in Keychain item deploy/prod"), null);
	assert.equal(findSecret("tokens rotate monthly"), null);
	assert.equal(findSecret(""), null);
});

test("save writes the flat frontmatter, the index, and the registry; an agent write waits in the inbox", () => {
	const root = tempRoot();
	try {
		const store = new MemoryStore({ root, now: clock() });
		const saved = store.save("demo-0123456789abcdef", {
			name: "Deploy Target",
			type: "reference",
			description: "Where the service is deployed.",
			body: "Staging on vm-1.\n",
		}, );
		assert.equal(saved.name, "deploy-target");
		assert.equal(saved.created, saved.updated);
		assert.equal(saved.origin, "agent");
		assert.equal(saved.status, "inbox", "a write that does not say where it lands waits for the user");
		assert.equal(saved.body, "Staging on vm-1.");

		const file = join(root, "projects", "demo-0123456789abcdef", "memory", "deploy-target.md");
		const text = readFileSync(file, "utf8");
		assert.equal(
			text,
			"---\nname: deploy-target\ntype: reference\ndescription: Where the service is deployed.\n" +
				`created: ${saved.updated}\nupdated: ${saved.updated}\norigin: agent\nstatus: inbox\npinned: false\nstatusBy: agent\n---\n\nStaging on vm-1.\n`,
		);
		assert.equal(
			readFileSync(join(root, "projects", "demo-0123456789abcdef", "MEMORY.md"), "utf8"),
			"## Inbox\n\n- [deploy-target](memory/deploy-target.md) — Where the service is deployed.\n",
		);

		assert.equal(store.get("demo-0123456789abcdef", "deploy-target").description, "Where the service is deployed.");
		assert.equal(store.list("demo-0123456789abcdef").length, 1);
		assert.equal(store.get(GLOBAL_PROJECT, "deploy-target"), null, "a project memory is not visible in the global tier");

		store.touchProject("demo-0123456789abcdef", { path: "/code/demo", cwd: "/code/demo/src" });
		const projects = store.listProjects();
		assert.equal(projects.length, 2);
		assert.deepEqual(projects[0], { key: GLOBAL_PROJECT, path: "", lastCwd: "", lastSeenAt: "", registered: true, global: true, memoryLanguage: "", effectiveLanguage: "" });
		assert.equal(projects[1].key, "demo-0123456789abcdef");
		assert.equal(projects[1].path, "/code/demo");
		assert.equal(projects[1].lastCwd, "/code/demo/src");
		assert.notEqual(projects[1].lastSeenAt, "");
		assert.equal(projects[1].registered, true, "a project the registry knows takes a memory-language setting");
		// A folder without a registry row (entries saved by a caller naming the
		// project) is listed for those entries, but takes no setting.
		mkdirSync(store.resolvePath("projects", "folder-only-0123456789abcdef"), { recursive: true });
		const listed = store.listProjects().find((row) => row.key === "folder-only-0123456789abcdef");
		assert.deepEqual(listed, { key: "folder-only-0123456789abcdef", path: "", lastCwd: "", lastSeenAt: "", registered: false, global: false, memoryLanguage: "", effectiveLanguage: "" }, "a folder-only tier is listed last, unregistered");
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test("memory language: a tier's setting resolves through inherit and auto, survives a registry rebuild, refuses an unknown code; countInbox counts the pending entries", () => {
	const root = tempRoot();
	try {
		const store = new MemoryStore({ root, now: clock() });
		assert.equal(store.memoryLanguageSetting("demo"), "", "unset by default");
		assert.equal(store.memoryLanguageOf("demo"), "", "unset = the model decides");
		store.setMemoryLanguage(GLOBAL_PROJECT, "ja");
		assert.equal(store.memoryLanguageOf("demo"), "ja", "a project follows the global tier");
		assert.equal(store.memoryLanguageOf(null), "ja", "a session without a usable cwd reads the global tier");
		store.touchProject("demo", { path: "/code/demo", cwd: "/code/demo" });
		store.setMemoryLanguage("demo", "auto");
		assert.equal(store.memoryLanguageSetting("demo"), "auto");
		assert.equal(store.memoryLanguageOf("demo"), "", "auto overrides the global tier: the model decides");
		store.touchProject("demo", { path: "/code/demo", cwd: "/code/demo/sub" });
		assert.equal(store.memoryLanguageSetting("demo"), "auto", "a registry rebuild carries the setting over");
		assert.deepEqual(store.setMemoryLanguage("demo", "ko"), { memoryLanguage: "ko", effectiveLanguage: "ko" }, "the project's own setting wins");
		assert.equal(store.memoryLanguageOf(GLOBAL_PROJECT), "ja", "and leaves the global tier alone");
		store.setMemoryLanguage("demo", "inherit");
		assert.equal(store.memoryLanguageOf("demo"), "ja", "inherit follows the global tier again");
		assert.equal(store.readMeta().projects.demo.memoryLanguage, undefined, "an unset tier stores no field");
		assert.equal(store.readMeta().projects[GLOBAL_PROJECT].memoryLanguage, "ja", "the global tier keeps its record under the reserved key");
		assert.equal(normalizeMemoryLanguage("zh-hans"), "zh-hans");
		assert.equal(normalizeMemoryLanguage("inherit"), "", "inherit and blank both mean unset");
		assert.throws(() => store.setMemoryLanguage("demo", "klingon"), (err) => err instanceof MemoryError && err.code === "INVALID_LANGUAGE" && err.status === 400);
		assert.throws(() => normalizeMemoryLanguage("Klingon"), (err) => err.code === "INVALID_LANGUAGE", "the whitelist is exact");
		assert.throws(() => store.setMemoryLanguage("ghost", "ja"), (err) => err instanceof MemoryError && err.code === "INVALID_PROJECT" && err.status === 400, "an unknown project gets no phantom row");
		assert.equal(store.readMeta().projects.ghost, undefined, "the refusal writes nothing");
		assert.equal(store.countInbox("demo"), 0);
		store.save("demo", { name: "pending", type: "project", description: "waits" });
		store.save("demo", { name: "kept", type: "project", description: "filed", origin: "user" });
		assert.equal(store.countInbox("demo"), 1, "only the inbox entry counts");
		assert.equal(store.countInbox("nowhere"), 0, "an unknown tier has nothing pending");
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test("an update keeps created, snapshots history, and honors the compare-and-swap", () => {
	const root = tempRoot();
	try {
		const store = new MemoryStore({ root, now: clock() });
		const first = store.save("demo-0123456789abcdef", { name: "db", type: "reference", description: "first" });
		const stale = first.updated;
		const second = store.save("demo-0123456789abcdef", { name: "db", type: "reference", description: "second", pinned: true });
		assert.equal(second.created, first.created);
		assert.notEqual(second.updated, stale);
		assert.equal(second.pinned, true);
		assert.equal(store.listHistory("demo-0123456789abcdef", "db").length, 1);
		assert.match(readFileSync(store.listHistory("demo-0123456789abcdef", "db")[0].path, "utf8"), /description: first/);

		assert.throws(
			() => store.save("demo-0123456789abcdef", { name: "db", type: "reference", description: "third" }, { expectedUpdated: stale }),
			(err) => err instanceof MemoryError && err.code === "CONFLICT" && err.status === 409,
		);
		assert.equal(store.get("demo-0123456789abcdef", "db").description, "second");
		const third = store.save("demo-0123456789abcdef", { name: "db", type: "reference", description: "third", pinned: undefined }, { expectedUpdated: second.updated });
		assert.equal(third.pinned, true, "an update without a pin flag keeps the pin");
		assert.equal(store.get("demo-0123456789abcdef", "db").description, "third");

		assert.throws(
			() => store.save("demo-0123456789abcdef", { name: "fresh", type: "other", description: "x" }, { expectedUpdated: stale }),
			(err) => err.code === "CONFLICT",
		);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test("history keeps only the newest five versions", () => {
	const root = tempRoot();
	try {
		const store = new MemoryStore({ root, now: clock() });
		for (let i = 0; i < 8; i++) store.save("demo-0123456789abcdef", { name: "db", type: "reference", description: `v${i}` });
		const history = store.listHistory("demo-0123456789abcdef", "db");
		assert.equal(history.length, 5);
		assert.match(readFileSync(history[0].path, "utf8"), /description: v6/, "the newest snapshot is the version just replaced");
		assert.match(readFileSync(history[4].path, "utf8"), /description: v2/);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test("every write path refuses bad input with a coded error", () => {
	const root = tempRoot();
	try {
		const store = new MemoryStore({ root, now: clock() });
		const good = { name: "db", type: "reference", description: "ok" };
		const refuse = (input, code, status) => {
			assert.throws(() => store.save("demo-0123456789abcdef", { ...good, ...input }), (err) => err instanceof MemoryError && err.code === code && err.status === status);
		};
		refuse({ name: "memory" }, "INVALID_NAME", 400);
		refuse({ name: "///" }, "INVALID_NAME", 400);
		refuse({ type: "note" }, "INVALID_TYPE", 400);
		refuse({ type: undefined }, "INVALID_TYPE", 400);
		refuse({ description: "   " }, "INVALID_DESCRIPTION", 400);
		refuse({ description: "x".repeat(201) }, "INVALID_DESCRIPTION", 400);
		refuse({ body: "x".repeat(4097) }, "BODY_TOO_LARGE", 413);
		refuse({ description: "api key: sk-abcdefghijklmnopqrstuvwx" }, "SECRET_REFUSED", 422);
		refuse({ body: "password=hunter2hunter2" }, "SECRET_REFUSED", 422);
		refuse({ description: "y".repeat(500) }, "INVALID_DESCRIPTION", 400);
		assert.throws(() => store.save("../../etc", good), (err) => err.code === "INVALID_PROJECT");
		assert.throws(() => store.save("demo/../../etc", good), (err) => err.code === "INVALID_PROJECT");
		assert.equal(store.get("demo-0123456789abcdef", "missing"), null, "a missing memory reads as null");
		assert.equal(existsSync(join(root, "projects", "etc")), false);
		assert.equal(store.list("demo-0123456789abcdef").length, 0, "a refused save writes nothing");
		assert.throws(() => store.forget("demo-0123456789abcdef", "missing"), (err) => err.code === "NOT_FOUND" && err.status === 404);
		assert.throws(() => store.purge("demo-0123456789abcdef", "missing"), (err) => err.code === "NOT_FOUND");
		assert.throws(() => store.restore("demo-0123456789abcdef", "missing"), (err) => err.code === "NOT_FOUND");
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test("forget, restore, and purge move one file between memory and .trash", () => {
	const root = tempRoot();
	try {
		const store = new MemoryStore({ root, now: clock() });
		const saved = store.save("demo-0123456789abcdef", { name: "db", type: "project", description: "keep", body: "b" });
		assert.throws(() => store.forget("demo-0123456789abcdef", "db", { expectedUpdated: "2000-01-01T00:00:00+00:00" }), (err) => err.code === "CONFLICT");
		store.forget("demo-0123456789abcdef", "db", { reason: "no longer true", expectedUpdated: saved.updated });
		assert.equal(store.get("demo-0123456789abcdef", "db"), null);
		assert.equal(readFileSync(join(root, "projects", "demo-0123456789abcdef", "MEMORY.md"), "utf8"), "");
		const [trashed] = store.listTrash("demo-0123456789abcdef");
		assert.equal(trashed.forgottenReason, "no longer true");
		assert.ok(trashed.forgottenAt);

		store.save("demo-0123456789abcdef", { name: "db", type: "project", description: "replacement" });
		assert.throws(() => store.restore("demo-0123456789abcdef", "db"), (err) => err.code === "CONFLICT");
		store.forget("demo-0123456789abcdef", "db");
		assert.equal(store.listTrash("demo-0123456789abcdef").length, 1, "the trash holds one entry per name");
		assert.ok(store.listHistory("demo-0123456789abcdef", "db").length >= 3, "the replaced trash entry and both live versions are in history");

		const restored = store.restore("demo-0123456789abcdef", "db");
		assert.equal(restored.forgottenAt, null);
		assert.equal(restored.description, "replacement");
		assert.equal(store.listTrash("demo-0123456789abcdef").length, 0);
		store.forget("demo-0123456789abcdef", "db");
		store.purge("demo-0123456789abcdef", "db");
		assert.throws(() => store.purge("demo-0123456789abcdef", "db"), (err) => err.code === "NOT_FOUND");
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test("a read records lastUsedAt without moving updated or the index", () => {
	const root = tempRoot();
	try {
		const store = new MemoryStore({ root, now: clock() });
		store.save("demo-0123456789abcdef", { name: "db", type: "reference", description: "stable" });
		const before = store.get("demo-0123456789abcdef", "db");
		const indexBefore = readFileSync(join(root, "projects", "demo-0123456789abcdef", "MEMORY.md"), "utf8");
		const used = store.markUsed("demo-0123456789abcdef", "db");
		assert.ok(used.lastUsedAt);
		assert.equal(used.updated, before.updated);
		assert.equal(indexLine(used), indexLine(before));
		assert.equal(readFileSync(join(root, "projects", "demo-0123456789abcdef", "MEMORY.md"), "utf8"), indexBefore);
		const again = store.save("demo-0123456789abcdef", { name: "db", type: "reference", description: "stable" });
		assert.equal(again.lastUsedAt, used.lastUsedAt, "an update keeps the read stamp");
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test("list filters by type and keyword over name and description", () => {
	const root = tempRoot();
	try {
		const store = new MemoryStore({ root, now: clock() });
		store.save(GLOBAL_PROJECT, { name: "release-window", type: "project", description: "Releases ship on Tuesday." });
		store.save(GLOBAL_PROJECT, { name: "tone", type: "feedback", description: "The user wants short answers.", body: "unsearchable-body-word" });
		assert.deepEqual(store.list(GLOBAL_PROJECT, { type: "feedback" }).map((e) => e.name), ["tone"]);
		assert.deepEqual(store.list(GLOBAL_PROJECT, { query: "TUESDAY" }).map((e) => e.name), ["release-window"]);
		assert.deepEqual(store.list(GLOBAL_PROJECT, { query: "unsearchable-body-word" }), []);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test("indexLine and rankEntries follow the injected order", () => {
	const line = indexLine(entry(GLOBAL_PROJECT, { updated: "2026-12-20T11:02:00+08:00" }));
	assert.equal(line, "- deploy-target — Where the service is deployed. (reference, agent, 2026-12-20) [global]");
	assert.equal(indexLine(entry("demo-x")), "- deploy-target — Where the service is deployed. (reference, agent, 2026-12-20)");
	const long = indexLine(entry("demo-x", { description: `start ${"x".repeat(200)}` }));
	assert.ok(long.startsWith("- deploy-target — start xxx"), long);
	assert.equal((long.match(/…/g) || []).length, 1, long);
	assert.equal(long.split(" — ")[1].split(" (reference")[0].length, 120);

	const rows = [
		entry("demo-x", { name: "old", updated: "2026-01-01T00:00:00+00:00" }),
		entry("demo-x", { name: "new", updated: "2026-06-01T00:00:00+00:00" }),
		entry("demo-x", { name: "feedback", type: "feedback", updated: "2026-01-01T00:00:00+00:00" }),
		entry(GLOBAL_PROJECT, { name: "global-pin", pinned: true }),
		entry(GLOBAL_PROJECT, { name: "global-plain" }),
	];
	assert.deepEqual(rankEntries(rows, "demo-x").map((e) => e.name), ["global-pin", "feedback", "new", "old", "global-plain"]);
	assert.deepEqual(rankEntries(rows, "other").map((e) => e.name), ["global-pin", "global-plain", "feedback", "new", "old"]);
});

test("a memory file cannot leave the store root, not even through a symlink", () => {
	const root = tempRoot();
	const outside = tempRoot();
	try {
		const store = new MemoryStore({ root, now: clock() });
		store.save(GLOBAL_PROJECT, { name: "db", type: "reference", description: "in store" });
		assert.equal(store.get(GLOBAL_PROJECT, "db").description, "in store");
		// A project directory replaced by a symlink must not let a write escape.
		rmSync(join(root, "projects", GLOBAL_PROJECT), { recursive: true, force: true });
		symlinkSync(outside, join(root, "projects", GLOBAL_PROJECT));
		assert.throws(() => store.save(GLOBAL_PROJECT, { name: "db", type: "reference", description: "through link" }), (err) => err.code === "OUTSIDE_ROOT");
		assert.equal(existsSync(join(outside, "memory", "db.md")), false);
	} finally {
		rmSync(root, { recursive: true, force: true });
		rmSync(outside, { recursive: true, force: true });
	}
});

test("the project key is the repository, shared by every linked worktree", async (t) => {
	const base = tempRoot();
	try {
		let git = "git";
		try {
			execFileSync(git, ["--version"]);
		} catch {
			t.skip("git is not installed");
			return;
		}
		const run = (cwd, ...args) => execFileSync(git, args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
		const repo = join(base, "Repo");
		const worktree = join(base, "wt");
		mkdirSync(repo);
		run(repo, "init", "-q");
		run(repo, "config", "user.email", "t@example.com");
		run(repo, "config", "user.name", "t");
		writeFileSync(join(repo, "README.md"), "x");
		run(repo, "add", "README.md");
		run(repo, "-c", "commit.gpgsign=false", "commit", "-q", "-m", "init");
		run(repo, "worktree", "add", "-q", "-b", "wt", worktree);
		mkdirSync(join(repo, "packages", "a"), { recursive: true });

		resetProjectKeyCache();
		const expected = projectKeyFor(repo);
		assert.match(expected, /^repo-[0-9a-f]{16}$/);
		assert.equal(resolveProjectKeySync(join(repo, "packages", "a")), expected, "a sub-directory resolves to the repository");
		assert.equal(await resolveProjectKey(worktree), expected, "a linked worktree resolves to the same key");
		assert.equal(resolveProjectKeySync(join(repo, ".git")), expected, "inside the .git directory");
		const repoPath = realpathSync(repo);
		assert.deepEqual(resolveProjectSync(join(repo, "packages", "a")), { key: expected, path: repoPath }, "a sub-directory session is labelled by the repository root");
		assert.deepEqual(await resolveProject(worktree), { key: expected, path: repoPath }, "a linked worktree shares the root label");

	const loose = join(base, "not-a-repo");
	mkdirSync(loose);
	assert.equal(await resolveProjectKey(loose), projectKeyFor(loose), "outside a repository the cwd is the project");
	assert.deepEqual(await resolveProject(loose), { key: projectKeyFor(loose), path: realpathSync(loose) }, "outside a repository the cwd labels itself");
		assert.notEqual(projectKeyFor(loose), projectKeyFor(join(loose, "child")));
	} finally {
		resetProjectKeyCache();
		rmSync(base, { recursive: true, force: true });
	}
});

/** Review B1: a nested ZCode-style `metadata` object is folded flat by every
 *  rewrite path and never re-emitted as "[object Object]". */
test("nested metadata survives markUsed, forget and restore", () => {
	const root = tempRoot();
	const store = new MemoryStore({ root, now: clock() });
	const dir = join(root, "projects", "global", "memory");
	mkdirSync(dir, { recursive: true });
	const file = join(dir, "release-notes-style.md");
	writeFileSync(
		file,
		[
			"---",
			"name: release-notes-style",
			"description: Release notes use Added / Changed sections",
			"metadata:",
			"  type: project",
			"  originSessionId: abc",
			"  created: 2026-12-20T10:00:00+08:00",
			"  updated: 2026-12-20T10:00:00+08:00",
			"---",
			"Body line",
			"",
		].join("\n"),
	);
	const before = store.get(GLOBAL_PROJECT, "release-notes-style");
	assert.equal(before.type, "project");
	assert.equal(before.description, "Release notes use Added / Changed sections");

	store.markUsed(GLOBAL_PROJECT, "release-notes-style");
	const used = readFileSync(file, "utf8");
	assert.ok(!used.includes("[object Object]"), "markUsed must not serialize the nested object");
	assert.match(used, /^type: project$/m);
	assert.equal(store.get(GLOBAL_PROJECT, "release-notes-style").description, before.description);

	store.forget(GLOBAL_PROJECT, "release-notes-style", { reason: "superseded" });
	const [trashed] = store.listTrash(GLOBAL_PROJECT);
	assert.equal(trashed.type, "project");
	assert.equal(trashed.description, before.description);
	assert.equal(trashed.forgottenReason, "superseded");
	const restored = store.restore(GLOBAL_PROJECT, "release-notes-style");
	assert.equal(restored.type, "project");
	assert.equal(restored.body, "Body line");
});

/** Lifecycle: `filed` is the only effective status. `pinned` orders the filed
 * set and never decides whether an entry is in it. */
test("a memory is effective only while it is filed", () => {
	const root = tempRoot();
	try {
		const store = new MemoryStore({ root, now: clock() });
		const key = "demo-0123456789abcdef";
		const input = { name: "deploy-target", type: "reference", description: "Where the service is deployed.", body: "Staging on vm-1." };

		// A write that does not say where it lands follows its origin.
		assert.equal(store.save(key, { ...input, origin: "user" }).status, "filed", "the user files a memory by writing it");
		assert.equal(store.save(key, { ...input, name: "agent-note" }).status, "inbox", "an agent write waits in the inbox");
		assert.equal(store.save(key, { ...input, name: "legacy-import", origin: "import" }).status, "inbox");
		assert.equal(store.save(key, { ...input, name: "chosen", origin: "user", status: "inbox" }).status, "inbox", "an explicit status wins");
		assert.equal(store.save(key, input).status, "filed", "an identical agent re-save keeps the status");
		const rewritten = store.save(key, { ...input, description: "Where the service is deployed now." });
		assert.equal(rewritten.status, "inbox", "an agent save that changes a filed entry moves it back to the inbox");
		assert.equal(rewritten.statusBy, "agent");
		assert.equal(store.setStatus(key, "deploy-target", "filed").statusBy, "user", "filing by hand is the user's decision");

		assert.throws(
			() => store.save(key, { ...input, name: "typo", status: "archived" }),
			(err) => err instanceof MemoryError && err.code === "INVALID_STATUS" && err.status === 400,
		);
		assert.equal(store.get(key, "typo"), null, "a refused status writes nothing");

		// A document without a status was effective before and stays filed; an unknown value waits.
		const dir = join(root, "projects", key, "memory");
		const handWritten = { type: "project", updated: "2026-12-20T10:00:00+08:00" };
		writeFileSync(join(dir, "old-note.md"), formatDocument({ ...handWritten, name: "old-note", description: "Written before statuses existed" }, "Body"));
		writeFileSync(join(dir, "odd-note.md"), formatDocument({ ...handWritten, name: "odd-note", description: "Status nobody knows", status: "someday" }, "Body"));
		assert.equal(store.get(key, "old-note").status, "filed");
		assert.equal(store.get(key, "odd-note").status, "inbox");

		// Filing is a real change: new stamp, history snapshot, compare-and-swap.
		const filed = store.setStatus(key, "agent-note", "filed");
		assert.equal(filed.status, "filed");
		assert.equal(filed.body, "Staging on vm-1.");
		assert.match(readFileSync(store.listHistory(key, "agent-note")[0].path, "utf8"), /^status: inbox$/m, "the version replaced waits in .history");
		assert.equal(store.setStatus(key, "agent-note", "filed").updated, filed.updated, "asking for the current status writes nothing");
		assert.equal(store.setStatus(key, "agent-note", "filed", { expectedUpdated: filed.updated }).updated, filed.updated, "the current status with the current stamp is still a no-op");
		assert.throws(
			() => store.setStatus(key, "agent-note", "filed", { expectedUpdated: "2000-01-01T00:00:00+08:00" }),
			(err) => err instanceof MemoryError && err.code === "CONFLICT" && err.status === 409,
			"the stamp is checked before the no-op",
		);
		assert.throws(
			() => store.setStatus(key, "agent-note", "inbox", { expectedUpdated: "2000-01-01T00:00:00+08:00" }),
			(err) => err instanceof MemoryError && err.code === "CONFLICT" && err.status === 409,
		);
		assert.throws(() => store.setStatus(key, "missing", "filed"), (err) => err instanceof MemoryError && err.code === "NOT_FOUND" && err.status === 404);
		assert.throws(() => store.setStatus(key, "agent-note", "archived"), (err) => err instanceof MemoryError && err.code === "INVALID_STATUS" && err.status === 400);

		// Unfiling keeps the pin for when the entry is filed again.
		store.save(key, { ...input, name: "pinned-note", origin: "user", pinned: true });
		assert.equal(store.setStatus(key, "pinned-note", "inbox").pinned, true);
		assert.equal(store.setStatus(key, "pinned-note", "filed").pinned, true);

		// A read does not move an entry; a restore returns it where it was forgotten.
		store.markUsed(key, "agent-note");
		assert.equal(store.get(key, "agent-note").status, "filed");
		store.forget(key, "chosen", { reason: "looks wrong" });
		assert.equal(store.listTrash(key)[0].status, "inbox");
		assert.equal(store.restore(key, "chosen").status, "inbox");

		// MEMORY.md: the filed set in index order, then the inbox, newest first.
		const [effective, waiting] = readFileSync(join(root, "projects", key, "MEMORY.md"), "utf8").split("\n## Inbox\n\n");
		const names = (block) => block.split("\n").filter(Boolean).map((line) => /^- \[([^\]]+)\]/.exec(line)?.[1]);
		assert.deepEqual(names(effective), ["pinned-note", "old-note", "agent-note", "deploy-target"]);
		assert.deepEqual(names(waiting), ["chosen", "legacy-import", "odd-note"]);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

/** Review M1: stamps are monotonic, so a writer holding the stamp from
 *  before a same-second overwrite still fails CAS. */
test("two saves inside one second do not share a stamp", () => {
	const root = tempRoot();
	const fixed = () => new Date(Date.UTC(2026, 11, 25, 0, 0, 0));
	const store = new MemoryStore({ root, now: fixed });
	store.save(GLOBAL_PROJECT, entry(GLOBAL_PROJECT, { description: "first" }));
	const first = store.get(GLOBAL_PROJECT, "deploy-target");
	const second = store.save(GLOBAL_PROJECT, entry(GLOBAL_PROJECT, { description: "second" }));
	assert.ok(Date.parse(second.updated) > Date.parse(first.updated), "the second stamp must move past the first");
	assert.throws(
		() => store.save(GLOBAL_PROJECT, entry(GLOBAL_PROJECT, { description: "stale" }), { expectedUpdated: first.updated }),
		(error) => error instanceof MemoryError && error.status === 409,
	);
	assert.equal(store.get(GLOBAL_PROJECT, "deploy-target").description, "second");
});

/** Review M3: `expectedUpdated: null` makes a save create-only. */
test("expectedUpdated null refuses to overwrite an existing memory", () => {
	const root = tempRoot();
	const store = new MemoryStore({ root, now: clock() });
	store.save(GLOBAL_PROJECT, entry(GLOBAL_PROJECT));
	assert.throws(
		() => store.save(GLOBAL_PROJECT, entry(GLOBAL_PROJECT, { description: "changed" }), { expectedUpdated: null }),
		(error) => error instanceof MemoryError && error.status === 409,
	);
	assert.equal(store.get(GLOBAL_PROJECT, "deploy-target").description, "Where the service is deployed.");
	assert.ok(store.save(GLOBAL_PROJECT, entry(GLOBAL_PROJECT, { name: "fresh" }), { expectedUpdated: null }), "creating is allowed");
});

/** Review Mi2: an entry without an `updated` stamp is matched by an empty
 *  expected stamp on both the save and the forget path. */
test("a stamp-less entry accepts an empty expected stamp", () => {
	const root = tempRoot();
	const store = new MemoryStore({ root, now: clock() });
	const dir = join(root, "projects", GLOBAL_PROJECT, "memory");
	mkdirSync(dir, { recursive: true });
	writeFileSync(join(dir, "legacy.md"), "---\nname: legacy\ntype: reference\ndescription: Imported without a stamp.\n---\nBody\n");
	assert.equal(store.get(GLOBAL_PROJECT, "legacy").updated ?? "", "");
	const saved = store.save(GLOBAL_PROJECT, entry(GLOBAL_PROJECT, { name: "legacy", description: "Edited." }), { expectedUpdated: "" });
	assert.equal(saved.description, "Edited.");
	assert.throws(
		() => store.forget(GLOBAL_PROJECT, "legacy", { expectedUpdated: "" }),
		(error) => error instanceof MemoryError && error.status === 409,
		"the save stamped the entry, so the empty stamp is now stale",
	);
	store.forget(GLOBAL_PROJECT, "legacy", { expectedUpdated: saved.updated });
	assert.equal(store.listTrash(GLOBAL_PROJECT).length, 1);
});

/** Review Mi3: the forget reason is stored on disk, so it gets the same
 *  credential refusal as every other write. */
test("forget refuses a reason that carries a credential", () => {
	const root = tempRoot();
	const store = new MemoryStore({ root, now: clock() });
	store.save(GLOBAL_PROJECT, entry(GLOBAL_PROJECT));
	assert.throws(
		() => store.forget(GLOBAL_PROJECT, "deploy-target", { reason: "password: correct-horse-battery" }),
		(error) => error instanceof MemoryError && error.code === "SECRET_REFUSED" && error.status === 422,
	);
	assert.ok(store.get(GLOBAL_PROJECT, "deploy-target"), "the live memory is untouched");
	assert.equal(store.listTrash(GLOBAL_PROJECT).length, 0);
});

/** Corroboration: an inbox entry is filed by an agent save from a later
 *  session, never by a second save from the session that stored it. */
test("an inbox entry is filed by a save from another session only", () => {
	const root = tempRoot();
	const store = new MemoryStore({ root, now: clock() });
	const input = { name: "deploy-target", type: "project", description: "Deploys from the release branch.", body: "Body" };
	assert.equal(store.save("proj-a", input, { session: "s-1" }).status, "inbox", "a new agent entry waits");
	assert.equal(store.save("proj-a", input, { session: "s-1" }).status, "inbox", "the same session cannot confirm its own observation");
	assert.equal(store.get("proj-a", "deploy-target").agentSession, "s-1");
	const filed = store.save("proj-a", input, { session: "s-2" });
	assert.equal(filed.status, "filed", "a later session corroborates the entry");
	assert.equal(filed.agentSession, "s-2");

	// A status the user set is the user's: no later save files the entry again.
	store.setStatus("proj-a", "deploy-target", "inbox");
	assert.equal(store.get("proj-a", "deploy-target").statusBy, "user", "setStatus records who decided");
	assert.equal(store.save("proj-a", input, { session: "s-2" }).status, "inbox", "an unfiled entry remembers the session that stored it");
	assert.equal(store.save("proj-a", input, { session: "s-3" }).status, "inbox", "a status the user set is never overridden by corroboration");
	assert.equal(store.get("proj-a", "deploy-target").agentSession, "s-3");

	// A settings-UI write is not an agent save: it keeps the provenance, and
	// the status it sends is the user's decision.
	const edited = store.save("proj-a", { ...input, description: "Edited by hand.", origin: "user", status: "inbox" }, { session: "s-9" });
	assert.equal(edited.agentSession, "s-3");
	assert.equal(edited.statusBy, "user");
	assert.equal(store.save("proj-a", { ...input, description: "Edited by hand." }, { session: "s-4" }).status, "inbox");

	// No session identity, no corroboration.
	const other = { ...input, name: "review-day" };
	assert.equal(store.save("proj-a", other).status, "inbox");
	assert.equal(store.save("proj-a", other).status, "inbox", "without a session id nothing is corroborated");
	assert.equal(store.get("proj-a", "review-day").agentSession, "");

	// An explicit status wins over the rule.
	const kept = store.save("proj-a", { ...other, status: "inbox" }, { session: "s-5" });
	assert.equal(kept.status, "inbox");
	assert.equal(kept.agentSession, "s-5");

	// A memory the user unfiled by hand stays unfiled: neither the first agent
	// save nor a second session files it again.
	store.save("proj-a", { ...other, name: "by-hand", origin: "user" });
	store.save("proj-a", { ...other, name: "hand-only", origin: "user" });
	store.setStatus("proj-a", "by-hand", "inbox");
	assert.equal(store.get("proj-a", "by-hand").agentSession, "");
	assert.equal(store.save("proj-a", { ...other, name: "by-hand" }, { session: "s-5" }).status, "inbox", "a status the user set is never overridden by corroboration");
	assert.equal(store.save("proj-a", { ...other, name: "by-hand" }, { session: "s-6" }).status, "inbox");

	const dir = join(root, "projects", "proj-a", "memory");
	assert.equal(parseDocument(readFileSync(join(dir, "by-hand.md"), "utf8")).data.agentSession, "s-6", "the session is part of the frontmatter");
	assert.equal("agentSession" in parseDocument(readFileSync(join(dir, "hand-only.md"), "utf8")).data, false, "a memory made by hand carries no session");
});
test("an agent rewrite of a filed entry waits again, and a status-only write does not judge the content", () => {
	const root = tempRoot();
	try {
		const store = new MemoryStore({ root, now: clock() });
		const input = { name: "release-branch", type: "project", description: "Where releases are cut.", body: "release/*." };

		// Whoever filed the entry, new agent content is not effective at once.
		store.save("proj-a", { ...input, origin: "user", pinned: true });
		assert.equal(store.save("proj-a", input, { session: "s-1" }).status, "filed", "an identical re-save leaves the status alone");
		const rewritten = store.save("proj-a", { ...input, body: "release/* and hotfix/*." }, { session: "s-1" });
		assert.equal(rewritten.status, "inbox", "a changed entry waits again");
		assert.equal(rewritten.statusBy, "agent");
		assert.equal(rewritten.pinned, true, "the pin is kept for when the entry is filed again");
		assert.equal(store.save("proj-a", { ...input, body: "release/* and hotfix/*." }, { session: "s-1" }).status, "inbox", "the same session cannot file its own rewrite");
		assert.equal(store.save("proj-a", { ...input, body: "release/* and hotfix/*." }, { session: "s-2" }).status, "filed", "a later session corroborates the rewrite");
		assert.equal(store.save("proj-a", { ...input, body: "release/* and hotfix/*.", origin: "user" }, { session: "s-3" }).status, "filed", "the user may rewrite a filed entry");

		// A status-only write carries the content from disk: a hand-placed file
		// that would fail validation can still be unfiled and filed.
		const dir = join(root, "projects", "proj-a", "memory");
		writeFileSync(join(dir, "hand-made.md"), "---\nname: hand-made\ntype: project\ndescription:\nupdated: 2026-12-20T10:00:00+08:00\n---\n\npassword: correct-horse-battery\n");
		assert.equal(store.get("proj-a", "hand-made").status, "filed", "a document without a status reads as filed");
		const unfiled = store.setStatus("proj-a", "hand-made", "inbox");
		assert.equal(unfiled.status, "inbox");
		assert.equal(unfiled.description, "");
		assert.equal(unfiled.statusBy, "user", "a status-only write is the user's decision");
		const refiled = store.setStatus("proj-a", "hand-made", "filed", { expectedUpdated: unfiled.updated });
		assert.equal(refiled.status, "filed");
		assert.equal(store.setStatus("proj-a", "hand-made", "filed", { expectedUpdated: refiled.updated }).updated, refiled.updated, "the current status with the current stamp is a no-op");

		// The same content through a real write is still refused.
		assert.throws(
			() => store.save("proj-a", { name: "hand-made", type: "project", description: "", body: "password: correct-horse-battery" }),
			(err) => err instanceof MemoryError && err.code === "INVALID_DESCRIPTION",
		);
		assert.throws(
			() => store.save("proj-a", { name: "hand-made", type: "project", description: "Made by hand", body: "password: correct-horse-battery" }),
			(err) => err instanceof MemoryError && err.code === "SECRET_REFUSED",
		);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});
