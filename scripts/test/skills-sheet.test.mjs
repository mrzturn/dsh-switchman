// host/skills.js against a fake filesystem-backed skill service: the
// frontmatter helpers, the origin classification, and every sheet
// operation (list, toggle, create, update, delete) with its refusals.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, existsSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { skillsRuntime, readSkillSheet, createSkill, toggleSkill, updateSkill, deleteSkill, renderSwitched, renderEdited, readFrontmatter, bodyOf, classifySkill, handwrittenSwitch, withSkillPolicy, SkillsSheetError } from "../../host/skills.js";

test("skills sheet: frontmatter helpers, classification and every operation", async (t) => {
	const home = mkdtempSync(join(tmpdir(), "sw-skills-"));
	t.after(() => rmSync(home, { recursive: true, force: true }));
	process.env.DSH_HOME = join(home, "dsh");
	process.env.DSH_AGENTS_HOME = join(home, "agents");
	const userDsh = join(process.env.DSH_HOME, "skills");

	// Fake dsh-skill-filesystem: <root>/<name>/SKILL.md or <root>/<name>.md,
	// re-read on every list() the way the watcher invalidates the real one.
	const scan = () => {
		const out = [];
		for (const root of [userDsh, join(process.env.DSH_AGENTS_HOME, "skills")]) {
			if (!existsSync(root)) continue;
			for (const entry of readdirSync(root)) {
				const file = existsSync(join(root, entry, "SKILL.md")) ? join(root, entry, "SKILL.md") : entry.endsWith(".md") ? join(root, entry) : null;
				if (!file) continue;
				const { keys } = readFrontmatter(readFileSync(file, "utf8"));
				out.push({
					name: keys.name ?? entry.replace(/\.md$/, ""),
					description: keys.description ?? "",
					invocation: { modelInvocable: keys["disable-model-invocation"] !== "true", userInvocable: keys["user-invocable"] !== "false" },
					source: root === userDsh ? "user-dsh" : "user-agents",
					provider: "dsh-skill-filesystem",
					path: file,
				});
			}
		}
		return out;
	};
	const registryDir = join(home, "reg", "local-one");
	mkdirSync(registryDir, { recursive: true });
	writeFileSync(join(registryDir, "SKILL.md"), "---\nname: local-one\ndescription: local registry\n---\nbody\n");
	const listedBundled = [
		{ name: "db-query", description: "bundled", invocation: { modelInvocable: true, userInvocable: true }, provider: "dsh-switchman", source: "bundled" },
		{ name: "local-one", description: "local registry", invocation: { modelInvocable: true, userInvocable: true }, provider: "dsh-switchman", source: "local", locator: join(registryDir, "SKILL.md") },
	];
	const skills = {
		list: async () => { skillsRuntime.listed = listedBundled; return [...scan(), ...withSkillPolicy(listedBundled, config)]; },
		get: async () => ({ content: "" }),
	};
	const settings = [];
	let state = [];
	const config = { skillsDisabled: { get: () => state } };
	const ctx = { skills, settings: { update: async (ns, patch) => { settings.push([ns, patch]); state = patch.skillsDisabled; } } };
	const expectError = async (fn, status) => {
		let caught = null;
		try { await fn(); } catch (e) { caught = e; }
		assert.ok(caught instanceof SkillsSheetError, "a SkillsSheetError is thrown, got " + caught);
		assert.equal(caught.status, status, "status of " + caught.message);
		return caught;
	};

	// Pure frontmatter helpers.
	const userRaw = "---\nname: mine\ndescription: >\n  multi\n  line\nwhen-to-use: when needed\nmetadata:\n  author: me\nuser-invocable: false\n---\n# Body\n\ntext\n";
	assert.equal(readFrontmatter(userRaw).keys.description, "multi line", "a folded block scalar joins with spaces");
	assert.equal(readFrontmatter(userRaw).keys["user-invocable"], "false", "user-invocable is read");
	assert.equal(bodyOf(userRaw), "# Body\n\ntext", "the body is kept as written");
	const off = renderSwitched(userRaw, true);
	assert.match(off, /disable-model-invocation: true/, "switching off writes the model key");
	assert.equal((off.match(/^user-invocable:/gm) ?? []).length, 1, "switching off replaces an existing user-invocable");
	assert.match(off, /when-to-use: when needed/);
	assert.match(off, /  author: me/, "switching off keeps every other key");
	assert.match(off, /^# dsh-switchman: switched-off \{"disable-model-invocation":\[\],"user-invocable":\["user-invocable: false"\]\}$/m, "the lines the file had are recorded in a marker comment");
	assert.equal(handwrittenSwitch(off), false, "a switch the tab wrote is not hand-written");
	const on = renderSwitched(off, false);
	assert.doesNotMatch(on, /disable-model-invocation|dsh-switchman/, "switching on drops the tab's key and the marker");
	assert.match(on, /^user-invocable: false$/m, "switching on restores the switch the author had written");
	assert.equal(bodyOf(on), "# Body\n\ntext", "a switch keeps the body");
	assert.equal(handwrittenSwitch(userRaw), true, "a switch written by hand is recognised");
	assert.equal(renderSwitched(userRaw, false), userRaw, "switching on a file the tab never switched leaves it as written");
	const plain = "---\nname: a\ndescription: plain\n---\ntext\n";
	assert.equal(renderSwitched(renderSwitched(plain, true), false), plain, "a round trip through both switches restores the file");
	assert.equal(renderSwitched("just text\n", true), "---\n# dsh-switchman: switched-off {\"disable-model-invocation\":[],\"user-invocable\":[]}\ndisable-model-invocation: true\nuser-invocable: false\n---\njust text\n", "a file without frontmatter gets one");
	const multi = "---\nname: mine\ndescription: Use when you need X and\n  Y together\nwhen-to-use: later\n---\nbody\n";
	assert.equal(readFrontmatter(multi).keys.description, "Use when you need X and Y together", "a multi-line plain scalar is read whole");
	const editedMulti = renderEdited(multi, { description: "New" });
	assert.match(editedMulti, /description: "New"\nwhen-to-use: later/, "editing replaces every line of the old description");
	assert.doesNotMatch(editedMulti, /Y together/, "no orphaned continuation line is left behind");

	// Classification: who owns the skill decides what the tab may do.
	const builtin = classifySkill({ provider: "dsh-switchman", source: "bundled" });
	assert.equal(builtin.origin, "builtin");
	assert.equal(builtin.deletable, false, "a built-in is never deletable");
	assert.equal(builtin.toggleable, true, "a built-in can be switched through the settings");
	assert.equal(classifySkill({ provider: "dsh-skill-filesystem", source: "user-dsh", path: "/x/skills/a/SKILL.md" }).deletable, true, "a filesystem skill under a skills directory is deletable");
	assert.equal(classifySkill({ provider: "dsh-skill-filesystem", source: "user-dsh", path: "/x/.system/skills/a/SKILL.md" }).locked, "readonly", ".system is read-only");
	assert.equal(classifySkill({ provider: "x", source: "runtime", path: "/app.asar/x/SKILL.md" }).locked, "readonly", "an app bundle is read-only");
	assert.equal(classifySkill({ provider: "x", source: "plugin" }).locked, "plugin", "a plugin skill is locked");

	// Sheet round trip.
	let sheet = await readSkillSheet(ctx, config);
	assert.equal(sheet.available, true);
	assert.deepEqual(sheet.items.map((i) => i.name), ["db-query", "local-one"], "the two switchman candidates are listed");
	const local = sheet.items.find((i) => i.name === "local-one");
	assert.equal(local.origin, "registry");
	assert.ok(local.path.endsWith("reg/local-one/SKILL.md"), "a registry item resolves its locator to a path");
	assert.equal(local.deletable, true);
	assert.equal(sheet.items.find((i) => i.name === "db-query").builtin, true, "the built-in is flagged");

	// Create: writes ~/.dsh/skills/<name>/SKILL.md and lists it.
	const created = await createSkill(ctx, config, { name: "my-skill", description: "Does things: safely", content: "# Steps\n1. run\n" }, undefined);
	const createdItem = created.items.find((i) => i.name === "my-skill");
	assert.deepEqual([createdItem.origin, createdItem.deletable, createdItem.toggleable, createdItem.enabled], ["user-dsh", true, true, true], "the new skill is listed, writable and on");
	const file = join(userDsh, "my-skill", "SKILL.md");
	assert.equal(readFileSync(file, "utf8"), "---\nname: my-skill\ndescription: \"Does things: safely\"\n---\n\n# Steps\n1. run\n", "the file is rendered with quoted description and blank line before the body");
	await expectError(() => createSkill(ctx, config, { name: "my-skill", description: "dup" }), 409, "a duplicate name is refused");
	await expectError(() => createSkill(ctx, config, { name: "Bad Name", description: "x" }), 400, "an invalid name is refused");
	await expectError(() => createSkill(ctx, config, { name: "ok-name", description: "" }), 400, "an empty description is refused");

	// Toggle a filesystem skill off and on through its frontmatter.
	let r = await toggleSkill(ctx, config, { name: "my-skill", enabled: false });
	assert.deepEqual([r.result.enforced, r.items.find((i) => i.name === "my-skill").enabled], [true, false], "switching off is enforced");
	assert.match(readFileSync(file, "utf8"), /user-invocable: false/, "the frontmatter switch is written");
	r = await toggleSkill(ctx, config, { name: "my-skill", enabled: true });
	assert.deepEqual([r.result.enforced, r.items.find((i) => i.name === "my-skill").enabled], [true, true], "switching on is enforced");

	// Toggle a built-in through the settings list; never delete or edit it.
	r = await toggleSkill(ctx, config, { name: "db-query", enabled: false });
	assert.deepEqual(settings.at(-1)[1].skillsDisabled, ["db-query"], "the host settings namespace receives the disabled list");
	assert.deepEqual([r.result.enforced, r.items.find((i) => i.name === "db-query").enabled], [true, false], "the built-in is off");
	r = await toggleSkill(ctx, config, { name: "db-query", enabled: true });
	assert.deepEqual([state.length, r.result.enforced], [0, true], "the built-in is on again");
	await expectError(() => deleteSkill(ctx, config, { name: "db-query" }), 409, "a built-in cannot be deleted");
	await expectError(() => updateSkill(ctx, config, { name: "db-query", description: "x" }), 409, "a built-in cannot be edited");

	// Edit: description and body only; every other key stays.
	r = await updateSkill(ctx, config, { name: "my-skill", description: "New desc", content: "new body" });
	const edited = readFileSync(file, "utf8");
	assert.match(edited, /description: "New desc"/);
	assert.match(edited, /name: my-skill/, "the name key stays");
	assert.equal(bodyOf(edited), "new body");
	await expectError(() => toggleSkill(ctx, config, { name: "nope", enabled: true }), 404, "an unknown skill is not found");

	// Delete removes the directory and the row.
	r = await deleteSkill(ctx, config, { name: "my-skill" });
	assert.equal(existsSync(join(userDsh, "my-skill")), false);
	assert.equal(r.items.some((i) => i.name === "my-skill"), false, "the deleted skill leaves the list");

	// A symlinked entry is refused: the target stays untouched.
	mkdirSync(join(home, "elsewhere"), { recursive: true });
	writeFileSync(join(home, "elsewhere", "SKILL.md"), "---\nname: linked\ndescription: x\n---\n");
	mkdirSync(userDsh, { recursive: true });
	symlinkSync(join(home, "elsewhere"), join(userDsh, "linked"), "dir");
	await expectError(() => deleteSkill(ctx, config, { name: "linked" }), 409, "a symlink entry is refused");
	assert.equal(existsSync(join(home, "elsewhere", "SKILL.md")), true, "the symlink target is untouched");

	// A switch the author wrote by hand: the tab switches such a file off (recording
	// the author's lines) but never on, and reports why.
	const handmade = join(userDsh, "handmade");
	const handmadeRaw = "---\nname: handmade\ndescription: by hand\nuser-invocable: false\n---\nbody\n";
	mkdirSync(handmade);
	writeFileSync(join(handmade, "SKILL.md"), handmadeRaw);
	sheet = await readSkillSheet(ctx, config);
	assert.deepEqual([sheet.items.find((i) => i.name === "handmade").handwritten, sheet.items.find((i) => i.name === "handmade").enabled], [true, false], "a hand-written switch shows as hand-written and off");
	r = await toggleSkill(ctx, config, { name: "handmade", enabled: true });
	assert.deepEqual([r.result.enforced, r.result.reason], [false, "handwritten"], "switching it on is refused by the file, not by the tab");
	assert.equal(readFileSync(join(handmade, "SKILL.md"), "utf8"), handmadeRaw, "the file is untouched");
	r = await toggleSkill(ctx, config, { name: "handmade", enabled: false });
	assert.equal(r.result.enforced, true, "switching it off is enforced");
	r = await toggleSkill(ctx, config, { name: "handmade", enabled: true });
	assert.equal(readFileSync(join(handmade, "SKILL.md"), "utf8"), handmadeRaw, "switching back on restores the author's file exactly");
	// A line the user changed after the switch is theirs; a marker that cannot be read leaves the file alone.
	const offHandmade = renderSwitched(handmadeRaw, true);
	const stale = offHandmade.replace(/^user-invocable: false$/m, "user-invocable: true");
	const restored = renderSwitched(stale, false);
	assert.match(restored, /^user-invocable: true$/m, "the user's later edit survives the restore");
	assert.doesNotMatch(restored, /disable-model-invocation|dsh-switchman/, "the tab's own line and the marker go");
	const broken = offHandmade.replace(/^# dsh-switchman: switched-off .*$/m, "# dsh-switchman: switched-off {oops");
	assert.equal(handwrittenSwitch(broken), true, "an unreadable marker counts as hand-written");
	assert.equal(renderSwitched(broken, false), broken, "an unreadable marker leaves the file untouched");
	writeFileSync(join(handmade, "SKILL.md"), broken);
	r = await toggleSkill(ctx, config, { name: "handmade", enabled: true });
	assert.equal(r.result.reason, "handwritten", "an unreadable marker is reported, not repaired");
	assert.equal(readFileSync(join(handmade, "SKILL.md"), "utf8"), broken, "the file with the unreadable marker is untouched");

	// A SKILL.md that is a symbolic link into a protected place is never rewritten.
	mkdirSync(join(home, "node_modules", "pkg"), { recursive: true });
	const protectedRaw = "---\nname: linked-file\ndescription: x\n---\n";
	writeFileSync(join(home, "node_modules", "pkg", "SKILL.md"), protectedRaw);
	mkdirSync(join(userDsh, "linked-file"));
	symlinkSync(join(home, "node_modules", "pkg", "SKILL.md"), join(userDsh, "linked-file", "SKILL.md"));
	const refused = await expectError(() => toggleSkill(ctx, config, { name: "linked-file", enabled: false }), 409, "a link into node_modules is refused");
	assert.equal(refused.extra?.reason, "readonly");
	assert.equal(readFileSync(join(home, "node_modules", "pkg", "SKILL.md"), "utf8"), protectedRaw, "the protected target is untouched");
});

test("skills sheet: filesystem skills list without a preset-scoped registry", async () => {
	// The real registry keeps its filesystem provider in the agent presets' layers; a host-level
	// lookup lists the global layer alone, so the sheet reads the skill roots itself.
	const home = mkdtempSync(join(tmpdir(), "sw-skills-scan-"));
	process.env.DSH_HOME = join(home, "dsh");
	process.env.DSH_AGENTS_HOME = join(home, "agents");
	const userDsh = join(process.env.DSH_HOME, "skills");
	mkdirSync(join(userDsh, "hello"), { recursive: true });
	writeFileSync(join(userDsh, "hello", "SKILL.md"), "---\nname: hello\ndescription: nihao\n---\nnihao\n");
	writeFileSync(join(userDsh, "flat.md"), "---\nname: flat\ndescription: flat entry\n---\nflat\n");
	mkdirSync(join(userDsh, "off"));
	writeFileSync(join(userDsh, "off", "SKILL.md"), "---\nname: off\ndescription: x\ndisable-model-invocation: true\n---\noff\n");
	writeFileSync(join(userDsh, "notes.txt"), "not a skill\n");
	const globalOnly = {
		list: async () => [{ name: "db-query", description: "bundled", invocation: { modelInvocable: true, userInvocable: true }, provider: "dsh-switchman", source: "bundled" }],
		get: async () => ({ content: "" }),
	};
	skillsRuntime.listed = [];
	skillsRuntime.bundled = [];
	const sheet = await readSkillSheet({ skills: globalOnly }, { skillsDisabled: { get: () => [] } });
	assert.deepEqual(sheet.items.map((item) => item.name), ["db-query", "flat", "hello", "off"], "every entry form lists, nothing else does");
	const hello = sheet.items.find((item) => item.name === "hello");
	assert.equal(hello.origin, "user-dsh");
	assert.equal(hello.content, "nihao");
	assert.equal(hello.toggleable, true, "a file the host can write switches here");
	assert.equal(sheet.items.find((item) => item.name === "off").enabled, false, "the frontmatter switch is honoured");
	assert.equal(sheet.items.find((item) => item.name === "flat").deletable, true);
	const gone = await deleteSkill({ skills: globalOnly }, { skillsDisabled: { get: () => [] } }, { name: "flat" });
	assert.ok(!gone.items.some((item) => item.name === "flat"), "the flat entry leaves the sheet");
	assert.ok(!existsSync(join(userDsh, "flat.md")), "the flat file is removed");
	rmSync(home, { recursive: true, force: true });
});
