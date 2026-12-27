// The zh-TW dictionary (client.js) must stay Traditional Chinese: a key
// pasted from the zh block is broken UI for a Traditional reader — the 1.20.0
// review caught nine such strings just before release.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("../../client.js", import.meta.url), "utf8");

/** The body of one top-level dictionary, from its key line to its closing line. */
function dictionaryOf(locale) {
	const open = source.search(new RegExp(`\\n(\\t+)${locale.includes("-") ? `'${locale}'` : locale}: \\{`));
	assert.notEqual(open, -1, `the ${locale} dictionary exists`);
	const close = source.indexOf(`\n${RegExp.$1}},`, open);
	assert.ok(close > open, `the ${locale} dictionary is closed`);
	return source.slice(open, close);
}

// Simplified-only characters that recur in this UI's vocabulary (settings,
// memory, watermark, logging). Each has a distinct Traditional form and is
// never used as-is in Traditional text.
const SIMPLIFIED_ONLY = "记忆项条归档设语处储随写优决个专词笔则应读询围轮续绝认预单获该关闭变数为从图签页时开启结显隐错误删编选择动联态状击双贴载网络线级严宽紧亿万节览浏遗过";

test("zh-TW dictionary: no simplified-only character — a key pasted from the zh block fails here", () => {
	const block = dictionaryOf("zh-TW");
	assert.ok(block.split("\n").length > 500, "the zh-TW block was found and is whole");
	const found = [...new Set([...block].filter((ch) => SIMPLIFIED_ONLY.includes(ch)))];
	assert.deepEqual(found, [], `simplified characters in the zh-TW dictionary: ${found.join("")}`);
});

test("the guard is not empty by construction: the zh dictionary trips the same list", () => {
	assert.ok([...dictionaryOf("zh")].some((ch) => SIMPLIFIED_ONLY.includes(ch)), "the zh dictionary contains simplified-only characters");
});
