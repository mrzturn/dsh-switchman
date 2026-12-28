/** PTC direct-call guard tests.
 *
 * Covers the root-entry discriminator and the head-only registration of
 * host/ptc-guard.js against fake ToolsService/systemPrompt shapes: the PTC
 * root is recognized purely by its public entry list (exactly one entry, the
 * reserved `run_code`), the native root (every registration) and every
 * unusable probe shape render an empty section (fail-open, status quo). It
 * also pins the clause against the host's own wording — the direct-call
 * error text, the scoped-repl state contract, the escalation guidance — and
 * the retired clauses (the manual binding ledger, the async-IIFE mandate,
 * the blanket sandbox ban). The installed app's real ToolsService /
 * PtcToolRegistry shapes are driven by
 * scripts/test/ptc-scope-integration.test.mjs.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { applyPtcGuard, isPtcEntryList, isPtcScope, renderPtcGuard, rootEntries } from "../../host/ptc-guard.js";

/** PTC root shape: getAll lists exactly the reserved run_code entry. */
const PTC_ENTRIES = [{ name: "run_code" }];
/** Native root shape: getAll lists every registration. */
const NATIVE_ENTRIES = [{ name: "read" }, { name: "bash" }, { name: "skill" }];

/** Fake ToolsService recording getAll calls. */
function fakeTools(entries, { missingMethod = false, throwing = false, ...rest } = {}) {
	const calls = [];
	const hasResult = Object.hasOwn(rest, "result");
	const tools = missingMethod
		? {}
		: {
				getAll(scope) {
					calls.push(scope);
					if (throwing) throw new Error("The selected tool registry is unavailable.");
					return hasResult ? rest.result : entries;
				},
			};
	return { tools, calls };
}

/** Fake plugin context capturing systemPrompt.section AND
 *  systemPrompt.context registrations (the guard must use the head only). */
function fakeCtx(tools, { withSection = true } = {}) {
	const sections = [];
	const contexts = [];
	const warnings = [];
	const ctx = {
		logger: { warn: (message) => warnings.push(message) },
		tools,
		systemPrompt: {
			...(withSection ? { section: (section) => sections.push(section) } : {}),
			context: (entry) => contexts.push(entry),
		},
	};
	return { ctx, sections, contexts, warnings };
}

test("isPtcEntryList matches exactly one run_code entry", () => {
	assert.equal(isPtcEntryList([{ name: "run_code" }]), true);
	assert.equal(isPtcEntryList([]), false); // no registration
	assert.equal(isPtcEntryList([{ name: "run_code" }, { name: "other" }]), false); // never a PTC root
	assert.equal(isPtcEntryList([{ name: "bash" }]), false); // a single native registration
	assert.equal(isPtcEntryList({ name: "run_code" }), false); // not a list
	assert.equal(isPtcEntryList("run_code"), false);
	assert.equal(isPtcEntryList(null), false);
	assert.equal(isPtcEntryList([{}]), false);
});

test("rootEntries passes the scope through and fails open", () => {
	const { tools, calls } = fakeTools(PTC_ENTRIES);
	const scope = { agent: "agent-1" };
	assert.deepEqual(rootEntries({ tools }, scope), PTC_ENTRIES);
	assert.deepEqual(calls, [scope]);

	// Unusable probe shapes all resolve to null, never throw.
	assert.equal(rootEntries({}, scope), null); // no tools service
	assert.equal(rootEntries(null, scope), null);
	assert.equal(rootEntries(undefined, scope), null);
	assert.equal(rootEntries({ tools: null }, scope), null);
	assert.equal(rootEntries({ tools: fakeTools(PTC_ENTRIES, { missingMethod: true }).tools }, scope), null);
	assert.equal(rootEntries({ tools: fakeTools(PTC_ENTRIES, { throwing: true }).tools }, scope), null);
	assert.equal(rootEntries({ tools: fakeTools(PTC_ENTRIES, { result: { name: "run_code" } }).tools }, scope), null);
	assert.equal(rootEntries({ tools: fakeTools(PTC_ENTRIES, { result: undefined }).tools }, scope), null);
});

test("isPtcScope: the PTC root is true, the native root and every unusable shape are false", () => {
	const scope = { agent: "agent-1" };
	assert.equal(isPtcScope({ tools: fakeTools(PTC_ENTRIES).tools }, scope), true);
	assert.equal(isPtcScope({ tools: fakeTools(NATIVE_ENTRIES).tools }, scope), false);
	assert.equal(isPtcScope({ tools: fakeTools([]).tools }, scope), false);
	assert.equal(isPtcScope({ tools: fakeTools(PTC_ENTRIES, { throwing: true }).tools }, scope), false);
	assert.equal(isPtcScope({}, scope), false);
	assert.equal(isPtcScope(null, scope), false);
	// A scope key is optional: getAll(undefined) reads the unscoped selection.
	assert.equal(isPtcScope({ tools: fakeTools(PTC_ENTRIES).tools }), true);
});

test("applyPtcGuard registers one head section at 10510 and no tail entry", () => {
	const { ctx, sections, contexts, warnings } = fakeCtx(fakeTools(PTC_ENTRIES).tools);
	applyPtcGuard(ctx);
	assert.deepEqual(warnings, []);
	assert.equal(sections.length, 1);
	assert.equal(sections[0].name, "switchman:ptc-guard");
	assert.equal(sections[0].order, 10510);
	assert.equal(sections[0].interpolate, false);
	assert.equal(typeof sections[0].text, "function");
	assert.deepEqual(contexts, []); // the ledger tail entry is retired
});

test("the section renders the guard for PTC scopes and an empty string otherwise", () => {
	const scope = { agent: "agent-1" };
	const ptc = fakeCtx(fakeTools(PTC_ENTRIES).tools);
	applyPtcGuard(ptc.ctx);
	assert.equal(ptc.sections[0].text({ scope }), renderPtcGuard());
	assert.equal(ptc.sections[0].text({ scope: {} }), renderPtcGuard()); // every scope resolves to the PTC root
	assert.equal(ptc.sections[0].text({}), renderPtcGuard());

	const native = fakeCtx(fakeTools(NATIVE_ENTRIES).tools);
	applyPtcGuard(native.ctx);
	assert.equal(native.sections[0].text({ scope }), "");
	assert.equal(native.sections[0].text({}), "");

	// An assembly in an unexpected shape (no scope, a throwing probe) renders "".
	const throwing = fakeCtx(fakeTools(PTC_ENTRIES, { throwing: true }).tools);
	applyPtcGuard(throwing.ctx);
	assert.equal(throwing.sections[0].text({ scope }), "");
	assert.equal(throwing.sections[0].text(undefined), "");
	assert.equal(throwing.sections[0].text(null), "");
});

test("a host without systemPrompt.section warns and never throws", () => {
	const { ctx, warnings } = fakeCtx(fakeTools(PTC_ENTRIES).tools, { withSection: false });
	assert.doesNotThrow(() => applyPtcGuard(ctx));
	assert.equal(warnings.length, 1);
	assert.match(warnings[0], /switchman:ptc-guard disabled/u);
	assert.doesNotThrow(() => applyPtcGuard(null));
	assert.doesNotThrow(() => applyPtcGuard({}));
});

test("the head bytes are identical for every assembly of one scope", () => {
	const { ctx, sections } = fakeCtx(fakeTools(PTC_ENTRIES).tools);
	applyPtcGuard(ctx);
	const first = sections[0].text({ scope: { agent: "a" } });
	assert.equal(sections[0].text({ scope: { agent: "a" } }), first);
	assert.equal(sections[0].text({ scope: { agent: "b" }, agent: { id: "b" } }), first);
	assert.ok(first.startsWith("[SWITCHMAN:PTC] "));
	// One bullet per line after the anchor line.
	const lines = first.split("\n");
	assert.ok(lines.length >= 9);
	for (const line of lines.slice(1)) assert.ok(line.startsWith("- "), line);
});

test("the clause quotes the host's wording and keeps the retired clauses out", () => {
	const text = renderPtcGuard();
	// Host wording: the direct-call error (ToolNotFoundError) and the SDK call shape.
	assert.ok(text.includes('unknown tool "x"; tools you can call directly: run_code'));
	// The long form is only for a registered tool (contracts.ts ToolNotFoundError); an unknown name gets the bare form.
	assert.ok(text.includes('unknown tool "x" alone'));
	assert.ok(text.includes("await tools.name(args)"));
	assert.ok(text.includes("await tools.skill("));
	// Scoped-repl state contract.
	assert.ok(text.includes("Redeclaring a name in a new program is legal"));
	assert.ok(text.includes("redeclaration keeps the earlier value"));
	assert.ok(text.includes("duplicate declaration inside ONE program"));
	assert.ok(text.includes("temporary environment"));
	// Escalation follows the host's run_code guidance.
	assert.ok(text.includes("request wider access only after evidence of a denial"));
	assert.ok(text.includes("Nested SDK calls never carry the two fields"));
	assert.ok(text.includes("approval prompts are disabled"));
	assert.ok(text.includes("together"));
	// Kept advice: grep escaping, parser errors, long text.
	assert.ok(text.includes("grep.pattern` is a regular expression"));
	assert.ok(text.includes('"Unexpected token"'));
	assert.ok(text.includes('"Unexpected end of input"'));
	assert.ok(!text.includes('"Expected ident"'));
	assert.ok(text.includes("JSON.stringify(text)"));
	// Retired: the ledger, the IIFE mandate, the blanket ban, the stale error texts.
	for (const gone of [
		"__dshSwitchmanPtcBindings",
		"MUST wrap",
		"await (async () =>",
		"never redeclare",
		"Never set `sandbox_permissions`",
		"omit both `sandbox_permissions`",
		"only `run_code` is callable directly",
		"not strictly wider",
		"switchman:ptc-ledger",
	]) {
		assert.ok(!text.includes(gone), "retired clause present: " + gone);
	}
});
