// HANDOFF header must start its own line (2026-12-27). A child that QUOTES
// the block format while explaining it — "(header '[SWITCHMAN:HANDOFF]
// status: partial' …)" — used to open a phantom continuation duty in the
// parent: parseHandoffBlockAt sliced from wherever the header sat, so a
// mid-line quote parsed like a real block. Pins the line-start rule and the
// lenient prefixes a real block may carry.
import assert from "node:assert/strict";
import test from "node:test";

import { parseHandoff } from "../../host/handoff-continuation.js";

const REAL_BLOCK = [
	"[SWITCHMAN:HANDOFF] status: partial",
	"completed:",
	"- item 1",
	"remaining:",
	"- item 2",
	"- item 3",
	"next steps:",
	"- run items 2 and 3",
].join("\n");
// The block without its header line, for prefixes that replace column 0.
const BODY = REAL_BLOCK.slice(REAL_BLOCK.indexOf("\n") + 1);

test("a block on its own line parses", () => {
	assert.deepEqual(parseHandoff(`done so far.\n${REAL_BLOCK}`), { status: "partial", remaining: 2 });
});

test("a block at the very start of the message parses", () => {
	assert.deepEqual(parseHandoff(REAL_BLOCK), { status: "partial", remaining: 2 });
});

test("whitespace, a bullet or a blockquote marker before the header still parses", () => {
	assert.equal(parseHandoff(`  [SWITCHMAN:HANDOFF] status: complete`).status, "complete");
	assert.equal(parseHandoff(`- [SWITCHMAN:HANDOFF] status: complete`).status, "complete");
	assert.equal(parseHandoff(`* [SWITCHMAN:HANDOFF] status: complete`).status, "complete");
	assert.equal(parseHandoff(`+ [SWITCHMAN:HANDOFF] status: complete`).status, "complete");
	assert.equal(parseHandoff(`> [SWITCHMAN:HANDOFF] status: complete`).status, "complete");
	assert.equal(parseHandoff(`\t- > [SWITCHMAN:HANDOFF] status: complete`).status, "complete");
});

test("a header quoted mid-line is prose, not a handoff", () => {
	const probeReply =
		`3. No — no line begins with "[SWITCHMAN:HANDOFF]"; the marker occurs only inside prose sentences ` +
		`(e.g. "end the FINAL message with a HANDOFF block (header '[SWITCHMAN:HANDOFF] status: partial' …)" ` +
		`and "its prompt opens with the line '[SWITCHMAN:HANDOFF] continue-from <child session id>'").`;
	assert.equal(parseHandoff(probeReply), null);
});

test("a markdown table row is not a handoff either", () => {
	assert.equal(parseHandoff("| header | status |\n| [SWITCHMAN:HANDOFF] | status: partial |"), null);
});

test("the LAST header wins only when it starts a line: a trailing quote falls back to the real block", () => {
	const text = `${REAL_BLOCK}\n\n(The format is '[SWITCHMAN:HANDOFF] status: partial' followed by the sections.)`;
	assert.deepEqual(parseHandoff(text), { status: "partial", remaining: 2 });
});

test("a real block after an earlier quote is the one that parses", () => {
	const text = `A quote first: '[SWITCHMAN:HANDOFF] status: partial'.\n\n${REAL_BLOCK}`;
	assert.deepEqual(parseHandoff(text), { status: "partial", remaining: 2 });
});

test("a quote of the complete format mid-line opens nothing", () => {
	assert.equal(parseHandoff(`Use '[SWITCHMAN:HANDOFF] status: complete' when done.`), null);
});

test("a heading-prefixed header parses (it parsed before the line-start rule)", () => {
	assert.deepEqual(parseHandoff(`## [SWITCHMAN:HANDOFF] status: partial\n${BODY}`), { status: "partial", remaining: 2 });
});

test("an inline-code backtick before the header parses", () => {
	assert.equal(parseHandoff("`[SWITCHMAN:HANDOFF] status: complete`").status, "complete");
});

test("a heading or bullet carrying prose before the header is still prose", () => {
	assert.equal(parseHandoff(`## Example: [SWITCHMAN:HANDOFF] status: partial\n${BODY}`), null);
	assert.equal(parseHandoff(`- Format: '[SWITCHMAN:HANDOFF] status: partial'\n${BODY}`), null);
});

test("a numbered-list marker stays prose", () => {
	assert.equal(parseHandoff(`1. [SWITCHMAN:HANDOFF] status: partial\n${BODY}`), null);
});
