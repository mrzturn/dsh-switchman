// Project folders panel (client.js): the load and write-path conventions the
// UI relies on — a dismissed chooser is not a failure, a reload that follows
// a conflict keeps the notice, a failed load can be retried, and every
// dictionary string the panel uses exists in all 11 dictionaries.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(import.meta.dirname, "..", "..");
const source = readFileSync(join(ROOT, "client.js"), "utf8");
const LOCALES = 11;

/** The body of a top-level function named `name`, by brace balance. */
function bodyOf(name) {
	const at = source.indexOf(`function ${name}(`);
	assert.notEqual(at, -1, `function ${name} exists`);
	const open = source.indexOf(") {", at) + 2;
	assert.ok(open > at, `function ${name} has a body`);
	let depth = 0;
	for (let i = open; i < source.length; i++) {
		if (source[i] === "{") depth++;
		else if (source[i] === "}" && --depth === 0) return source.slice(open, i + 1);
	}
	assert.fail(`function ${name} is not closed`);
}

const panel = bodyOf("ProjectsPanel");

test("a dismissed directory chooser is the user's decision, not a failure", () => {
	// The pick route answers 200 `{ path: null, ticket: null }` on cancel; the
	// panel returns before the ticket check instead of showing an error.
	const cancel = panel.indexOf("if (picked.ok && picked.value?.path === null) return;");
	assert.notEqual(cancel, -1, "the cancel branch exists");
	const ticketCheck = panel.indexOf("typeof picked.value?.ticket !== 'string'");
	assert.ok(cancel < ticketCheck, "the cancel branch runs before the ticket check");
});

test("a reload that follows a 409 keeps the conflict notice", () => {
	assert.match(panel, /reply\?\.status === 409\) \{\s*keepErrorOnce\.current = true;\s*void load\(\);/);
	assert.match(panel, /if \(!keepErrorOnce\.current\) setError\(''\);\s*keepErrorOnce\.current = false;/);
	// A failed reload replaces the notice with the unavailable message.
	assert.match(panel, /keepErrorOnce\.current = false;\s*setLoadState\('failed'\);/);
});

test("a failed load offers a retry that returns the panel to idle", () => {
	const retry = panel.indexOf("t('projectFoldersRetry')");
	assert.notEqual(retry, -1, "the retry button exists");
	const before = panel.slice(Math.max(0, retry - 260), retry);
	assert.match(before, /onClick: \(\) => setLoadState\('idle'\)/);
	assert.match(panel, /if \(active && loadState === 'idle'\) void load\(\);/);
});

test("every project-folders dictionary key the client uses exists in all 11 dictionaries", () => {
	const used = new Set();
	for (const match of source.matchAll(/\bt\('(project[A-Za-z0-9]+)'/g)) used.add(match[1]);
	for (const match of source.matchAll(/\bt\('(tabProjects)'/g)) used.add(match[1]);
	assert.ok(used.has("projectFoldersRetry"), "the retry key is used");
	assert.ok(used.size >= 17, `the panel's keys were collected (${used.size})`);
	for (const key of used) {
		const count = (source.match(new RegExp(`\\n\\t+${key}: '`, "g")) ?? []).length;
		assert.equal(count, LOCALES, `${key} is defined in every dictionary`);
	}
	assert.doesNotMatch(source, /projectLevelFull/, "the removed third level left no key behind");
});
