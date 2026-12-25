/** Dispatch field-shape sanitation + teams-first doctrine tests.
 *
 *  Regression guard for the 2026-11-11 incident: pool-table routes render
 *  as one display string `provider/model(TIER)@effort`, but the subagent
 *  tool schema takes SEPARATE provider/model fields. Production session
 *  logs show models repeating four doomed shapes (2-4 blind retries each):
 *  a merged "provider/model" string with provider omitted, a bare model
 *  with provider omitted, a model still carrying its "provider/" prefix,
 *  and a provider-less list_subagent_models call. The pre-execute
 *  sanitation must deny each with the exact corrected fields; well-formed
 *  and unknown-id calls must still pass through untouched, and the
 *  annotated-copy fix keeps priority over the shape fix.
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import { applyDispatch } from "../../host/dispatch.js";
import { TEAMS_SECTION_TEXT } from "../../host/teams.js";

/** Mount applyDispatch on a recording ctx and return the captured
 *  pre-execute handler plus the pools-section renderer. */
function mount(config) {
	const listeners = new Map();
	let sectionText = null;
	const warns = [];
	const ctx = {
		on: (name, handler) => listeners.set(name, handler),
		get: () => undefined,
		logger: { warn: (msg) => warns.push(String(msg)) },
		systemPrompt: {
			section: (spec) => {
				if (spec.name === "switchman:dispatch") sectionText = spec.text;
			},
			// Silence the legacy-mode warning: this fake host exercises the
			// pre-execute gates, not the tail-context channel.
			context: () => {},
		},
	};
	applyDispatch(ctx, config);
	return {
		preExecute: listeners.get("tools/pre-execute"),
		poolsText: (context = null) => sectionText(context),
		warns,
	};
}

/** One dispatch-pool config: two zai routes in economy (one shared model
 *  name with github-copilot for the multi-provider case), distinct routes
 *  elsewhere. */
function baseConfig(overrides = {}) {
	return {
		poolEconomy: [
			{ provider: "zai-coding-cn", model: "glm-5.3-flash" },
			{ provider: "zai-coding-cn", model: "glm-5.3-flashx" },
		],
		poolMechanical: [{ provider: "github-copilot", model: "claude-haiku-5.5" }],
		poolMain: [{ provider: "github-copilot", model: "glm-5.3-flash" }],
		poolHard: [], poolVision: [], poolReview: [],
		poolEconomyManual: false, poolMechanicalManual: false, poolMainManual: false,
		poolHardManual: false, poolVisionManual: false, poolReviewManual: false,
		poolEconomyEfforts: [], poolMechanicalEfforts: [], poolMainEfforts: [],
		poolHardEfforts: [], poolVisionEfforts: [], poolReviewEfforts: [],
		modelRank: [],
		dispatchEnforce: "off",
		teamsMode: false,
		...overrides,
	};
}

const NEXT = Symbol("next");
const next = () => NEXT;
const call = (handler, name, args) => handler({ name, arguments: args }, next);

test("merged provider/model string with provider omitted is denied with the split fields", () => {
	const { preExecute } = mount(baseConfig());
	// Exact 22:18:06 production failure.
	const result = call(preExecute, "subagent", { model: "zai-coding-cn/glm-5.3-flash", reasoning_effort: "high" });
	assert.equal(result.kind, "deny");
	assert.match(result.reason, /merges provider and model into one string/);
	assert.match(result.reason, /provider "zai-coding-cn", model "glm-5\.3-flash"/);
	assert.match(result.reason, /configured pool route zai-coding-cn\/glm-5\.3-flash/);
});

test("merged string whose split matches no pool still denies (DSH rejects it regardless)", () => {
	const { preExecute } = mount(baseConfig());
	const result = call(preExecute, "subagent_fork", { model: "unknown-prov/some-model" });
	assert.equal(result.kind, "deny");
	assert.match(result.reason, /provider "unknown-prov", model "some-model"/);
	assert.match(result.reason, /not authorized for this session, the re-dispatch error will say so/);
});

test("model still carrying its provider prefix is denied with the prefix stripped", () => {
	const { preExecute } = mount(baseConfig());
	// Exact 23:45:50 production failure (double prefix).
	const result = call(preExecute, "subagent", {
		provider: "zai-coding-cn",
		model: "zai-coding-cn/glm-5.3-flash",
		reasoning_effort: "high",
	});
	assert.equal(result.kind, "deny");
	assert.match(result.reason, /already carries the provider prefix/);
	assert.match(result.reason, /resolves to the route "zai-coding-cn\/zai-coding-cn\/glm-5\.3-flash"/);
	assert.match(result.reason, /provider "zai-coding-cn", model "glm-5\.3-flash"/);
});

test("bare model with provider omitted resolves a unique configured provider", () => {
	const { preExecute } = mount(baseConfig());
	// Exact 21:23:56 production failure.
	const result = call(preExecute, "subagent", { model: "claude-haiku-5.5", reasoning_effort: "xhigh" });
	assert.equal(result.kind, "deny");
	assert.match(result.reason, /provider field is missing/);
	assert.match(result.reason, /provider "github-copilot", model "claude-haiku-5\.5"/);
});

test("bare model configured under several providers lists the candidates", () => {
	const { preExecute } = mount(baseConfig());
	const result = call(preExecute, "subagent", { model: "glm-5.3-flash" });
	assert.equal(result.kind, "deny");
	assert.match(result.reason, /configured under several providers \(zai-coding-cn, github-copilot\)/);
});

test("bare model unknown to every pool passes through for DSH's own error", () => {
	const { preExecute } = mount(baseConfig());
	const result = call(preExecute, "subagent", { model: "totally-unknown-model" });
	assert.equal(result, NEXT);
});

test("well-formed calls pass untouched (subagent and subagent_fork)", () => {
	const { preExecute } = mount(baseConfig());
	assert.equal(call(preExecute, "subagent", { provider: "zai-coding-cn", model: "glm-5.3-flash" }), NEXT);
	assert.equal(call(preExecute, "subagent", { provider: "github-copilot", model: "gpt-9-imaginary" }), NEXT);
	assert.equal(call(preExecute, "subagent_fork", { provider: "github-copilot", model: "claude-haiku-5.5" }), NEXT);
	assert.equal(call(preExecute, "subagent", {}), NEXT);
	assert.equal(call(preExecute, "subagent", { provider: "p", model: "p/exotic/kept" }), NEXT);
});

test("annotated whole-cell copy still takes the annotation fix, not the shape fix", () => {
	const { preExecute } = mount(baseConfig());
	const result = call(preExecute, "subagent", { model: "glm-5.3-flash(A)@high" });
	assert.equal(result.kind, "deny");
	assert.match(result.reason, /embeds pool-table display annotations/);
	// Prefixed AND annotated copy is also the annotation fix.
	const prefixed = call(preExecute, "subagent", { model: "zai-coding-cn/glm-5.3-flash(A)@high" });
	assert.equal(prefixed.kind, "deny");
	assert.match(prefixed.reason, /embeds pool-table display annotations/);
});

test("provider-given model naming another provider's configured route is denied with that pair", () => {
	const { preExecute, warns } = mount(baseConfig());
	const result = call(preExecute, "subagent", { provider: "zai-coding-cn", model: "github-copilot/gpt-6-luna" });
	// Explicit pass-through, not the fail-open catch: the warn list must stay empty.
	assert.equal(result, NEXT);
	assert.deepEqual(warns, []);
	const known = call(preExecute, "subagent", { provider: "zai-coding-cn", model: "github-copilot/claude-haiku-5.5" });
	assert.equal(known.kind, "deny");
	assert.match(known.reason, /embeds another provider's route/);
	assert.match(known.reason, /provider "github-copilot", model "claude-haiku-5\.5"/);
});

test("list_subagent_models without provider is denied with the provider list", () => {
	const { preExecute } = mount(baseConfig());
	const result = call(preExecute, "list_subagent_models", {});
	assert.equal(result.kind, "deny");
	assert.match(result.reason, /list_subagent_models requires a non-empty provider/);
	assert.match(result.reason, /Providers configured on this session's pools: zai-coding-cn, github-copilot/);

	const byModel = call(preExecute, "list_subagent_models", { model: "glm-5.3-flash" });
	assert.equal(byModel.kind, "deny");
	assert.match(byModel.reason, /configured under several providers/);

	assert.equal(call(preExecute, "list_subagent_models", { provider: "zai-coding-cn" }), NEXT);
	assert.equal(call(preExecute, "list_subagent_models", { provider: "zai-coding-cn", model: "glm-5.3-flash" }), NEXT);
});

// ---- vendor-namespace model ids (2026-12-21) -------------------------------
// "magpie/zhipu/glm-5.3-flashx" is ONE model id under provider "magpie": DSH
// matches provider and model exactly, so every mis-split below was denied
// with "not allowed by the current subagent model selection setting" — for
// an authorized route — and the caller fell back to implicit dispatch.

function namespacedConfig() {
	return baseConfig({
		poolEconomy: [
			{ provider: "magpie", model: "zhipu/glm-5.3-flashx" },
			{ provider: "magpie", model: "zhipu/glm-5.3-flash" },
		],
		poolReview: [{ provider: "magpie-responses", model: "copilot/gpt-6.2-sol" }],
	});
}

test("vendor namespace stripped from the model id is denied with the exact id", () => {
	const { preExecute, warns } = mount(namespacedConfig());
	// The exact 2026-12-21 production failure (list_subagent_models, then the
	// explicit review dispatch that followed it).
	const listed = call(preExecute, "list_subagent_models", { provider: "magpie", model: "glm-5.3-flashx" });
	assert.equal(listed.kind, "deny");
	assert.match(listed.reason, /list_subagent_models takes exact ids: "glm-5\.3-flashx" drops the vendor namespace/);
	assert.match(listed.reason, /provider "magpie", model "zhipu\/glm-5\.3-flashx"/);
	const result = call(preExecute, "subagent", { provider: "magpie", model: "glm-5.3-flashx", reasoning_effort: "high" });
	assert.equal(result.kind, "deny");
	assert.match(result.reason, /drops the vendor namespace of the configured route/);
	assert.match(result.reason, /provider "magpie", model "zhipu\/glm-5\.3-flashx"/);
	// A near-miss id is not "corrected" onto a longer one.
	assert.equal(call(preExecute, "subagent", { provider: "magpie", model: "glm-5.3-flas" }), NEXT);
	assert.deepEqual(warns, []);
});

test("vendor namespace typed into the provider field is denied with the configured pair", () => {
	const { preExecute } = mount(namespacedConfig());
	const result = call(preExecute, "subagent", { provider: "zhipu", model: "glm-5.3-flashx" });
	assert.equal(result.kind, "deny");
	assert.match(result.reason, /"zhipu\/glm-5\.3-flashx" is a model id with its vendor namespace, not a provider\/model pair/);
	assert.match(result.reason, /provider "magpie", model "zhipu\/glm-5\.3-flashx"/);
	assert.equal(call(preExecute, "list_subagent_models", { provider: "copilot", model: "gpt-6.2-sol" }).kind, "deny");
});

test("an exact route is never read as a stripped namespace id", () => {
	const { preExecute } = mount(baseConfig({ poolEconomy: [{ provider: "magpie", model: "glm-5.3-flash" }, { provider: "magpie", model: "zhipu/glm-5.3-flash" }], poolReview: [{"provider":"magpie-responses","model":"copilot/gpt-6.2-sol"}] }));
	// "magpie" + "glm-5.3-flash" is itself a configured route: the stripped
	// reading (magpie/zhipu/glm-5.3-flash) must not win over it.
	assert.equal(call(preExecute, "list_subagent_models", { provider: "magpie", model: "glm-5.3-flash" }), NEXT);
	assert.equal(call(preExecute, "subagent", { provider: "magpie", model: "glm-5.3-flash" }), NEXT);
});

test("an ambiguous stripped id is denied with every candidate", () => {
	const { preExecute } = mount(baseConfig({ poolEconomy: [{ provider: "magpie", model: "zhipu/glm-5.3-flashx" }, { provider: "magpie", model: "other/glm-5.3-flashx" }], poolReview: [{"provider":"magpie-responses","model":"copilot/gpt-6.2-sol"}] }));
	const candidates = 'provider "magpie", model "zhipu/glm-5.3-flashx"; provider "magpie", model "other/glm-5.3-flashx"';
	const result = call(preExecute, "subagent", { provider: "magpie", model: "glm-5.3-flashx" });
	assert.equal(result.kind, "deny");
	assert.match(result.reason, /names several configured routes under provider "magpie"/);
	assert.ok(result.reason.includes(`Re-dispatch with exactly one of: ${candidates}`), result.reason);
	const listed = call(preExecute, "list_subagent_models", { provider: "magpie", model: "glm-5.3-flashx" });
	assert.equal(listed.kind, "deny");
	assert.ok(listed.reason.includes(`Call it with exactly one of: ${candidates}`), listed.reason);
});

test("an ambiguous vendor-shaped id is denied with every candidate", () => {
	const { preExecute } = mount(baseConfig({ poolEconomy: [{ provider: "magpie", model: "zhipu/glm-5.3-flashx" }], poolReview: [{ provider: "magpie-responses", model: "zhipu/glm-5.3-flashx" }, ...[{"provider":"magpie-responses","model":"copilot/gpt-6.2-sol"}]] }));
	const candidates = 'provider "magpie", model "zhipu/glm-5.3-flashx"; provider "magpie-responses", model "zhipu/glm-5.3-flashx"';
	const result = call(preExecute, "subagent", { provider: "zhipu", model: "glm-5.3-flashx" });
	assert.equal(result.kind, "deny");
	assert.match(result.reason, /is a model id with its vendor namespace, not a provider\/model pair, and names several configured routes/);
	assert.ok(result.reason.includes(`Re-dispatch with exactly one of: ${candidates}`), result.reason);
	const listed = call(preExecute, "list_subagent_models", { provider: "zhipu", model: "glm-5.3-flashx" });
	assert.equal(listed.kind, "deny");
	assert.ok(listed.reason.includes(`Call it with exactly one of: ${candidates}`), listed.reason);
});

test("a whole lane cell left in the model field splits at the first slash", () => {
	const { preExecute } = mount(namespacedConfig());
	const prefixed = call(preExecute, "subagent", { provider: "magpie", model: "magpie/zhipu/glm-5.3-flashx" });
	assert.equal(prefixed.kind, "deny");
	assert.match(prefixed.reason, /already carries the provider prefix/);
	assert.match(prefixed.reason, /provider "magpie", model "zhipu\/glm-5\.3-flashx"/);
	const merged = call(preExecute, "subagent_fork", { model: "magpie/zhipu/glm-5.3-flashx" });
	assert.equal(merged.kind, "deny");
	assert.match(merged.reason, /merges provider and model into one string/);
	assert.match(merged.reason, /configured pool route magpie\/zhipu\/glm-5\.3-flashx/);
	const listed = call(preExecute, "list_subagent_models", { model: "magpie-responses/copilot/gpt-6.2-sol" });
	assert.equal(listed.kind, "deny");
	assert.match(listed.reason, /is a whole lane cell/);
	assert.match(listed.reason, /provider "magpie-responses", model "copilot\/gpt-6\.2-sol"/);
	// The provider-less bare last segment resolves through the namespace.
	const bare = call(preExecute, "subagent", { model: "glm-5.3-flashx" });
	assert.equal(bare.kind, "deny");
	assert.match(bare.reason, /provider field is missing/);
	assert.match(bare.reason, /provider "magpie", model "zhipu\/glm-5\.3-flashx"/);
});

test("a namespaced model id without its provider names the real provider, not a phantom one", () => {
	const { preExecute } = mount(namespacedConfig());
	const result = call(preExecute, "subagent", { model: "zhipu/glm-5.3-flashx" });
	assert.equal(result.kind, "deny");
	assert.match(result.reason, /is a namespaced id configured under exactly one provider/);
	assert.match(result.reason, /provider "magpie", model "zhipu\/glm-5\.3-flashx"/);
	assert.doesNotMatch(result.reason, /provider "zhipu"/);
});

test("well-formed namespaced calls pass untouched", () => {
	const { preExecute } = mount(namespacedConfig());
	assert.equal(call(preExecute, "subagent", { provider: "magpie", model: "zhipu/glm-5.3-flashx" }), NEXT);
	assert.equal(call(preExecute, "subagent_fork", { provider: "magpie-responses", model: "copilot/gpt-6.2-sol" }), NEXT);
	assert.equal(call(preExecute, "list_subagent_models", { provider: "magpie", model: "zhipu/glm-5.3-flashx" }), NEXT);
	assert.equal(call(preExecute, "list_subagent_models", { provider: "magpie" }), NEXT);
	// Another provider's stripped id, and unknown nested shapes, stay
	// between the caller and DSH's own answer.
	assert.equal(call(preExecute, "subagent", { provider: "other", model: "glm-5.3-flashx" }), NEXT);
	assert.equal(call(preExecute, "subagent", { model: "a/b/c" }), NEXT);
});

test("enforce gate still denies out-of-pool routes after the sanitation changes", () => {
	const { preExecute } = mount(baseConfig({ dispatchEnforce: "enforce" }));
	const result = call(preExecute, "subagent", { provider: "unknown-prov", model: "some-model" });
	assert.equal(result.kind, "deny");
	assert.match(result.reason, /outside every configured pool and modelRank/);
});

test("pools guidance renders the separate-fields example and the restored lines", () => {
	const { poolsText } = mount(baseConfig());
	const text = poolsText();
	assert.match(text, /Decompose into SEPARATE tool fields: provider\/model\(TIER\)@effort → \{"provider":"<provider>","model":"<model>","reasoning_effort":"<effort>"\}/);
	assert.match(text, /The table cell is ONE display string, never a field value/);
	// 2026-12-21: the split rule for model ids that carry a vendor namespace.
	assert.match(text, /Split the cell at its FIRST slash and nothing else/);
	assert.match(text, /"magpie\/zhipu\/glm-5\.4" is provider "magpie", model "zhipu\/glm-5\.4"/);
	assert.doesNotMatch(text, /model NEVER carries a "provider\/" prefix/);
	assert.match(text, /list_subagent_models verifies authorized routes before dispatching/);
	// Lines that must survive the text reshuffle.
	// 2026-12-25: category first — a lane's contents never decide the lane.
	assert.match(
		text,
		/When delegating via subagent\/workflow, pick the lane by task category first — a lane's contents never decide which lane is chosen/,
	);
	assert.match(text, /^Lane categories \(which subtasks qualify, once ## 1 or ## 3 warrants a dispatch\): economy — /m);
	assert.match(text, /Lanes marked \* are in manual order/);
	assert.match(text, /effort: economy=medium mechanical=medium main=medium/);
});

test("teams doctrine keeps Agent Teams as a channel under ## 1, never the default, with an explicit fallback", () => {
	assert.ok(TEAMS_SECTION_TEXT.includes("Dispatch-channel priority"), "doctrine states the dispatch-channel priority");
	// 2026-11-29 self-first: the constraints-OFF text no longer says "ALL
	// child delegation defaults to Agent Teams". Whether to delegate at all is
	// ## 1's call; a team is the preferred channel only once that is settled.
	assert.ok(!TEAMS_SECTION_TEXT.includes("ALL child delegation defaults to Agent Teams"), "retired: teams-by-default");
	assert.ok(!TEAMS_SECTION_TEXT.includes("defaults to Agent Teams"), "retired: any teams-by-default phrasing");
	assert.ok(TEAMS_SECTION_TEXT.includes("Whether to delegate at all is still judged by ## 1 alone"), "## 1 stays the judge");
	assert.ok(TEAMS_SECTION_TEXT.includes("is the preferred channel only when the user explicitly asks in conversation"), "teams as a channel: user-requested path");
	assert.ok(TEAMS_SECTION_TEXT.includes("or when a ## 1 (a)/(b) case genuinely needs standing members"), "teams as a channel: ## 1 (a)/(b) path");
	assert.ok(TEAMS_SECTION_TEXT.includes("Teams unavailable → fall back immediately, never retry"), "fallback rule present");
	assert.ok(TEAMS_SECTION_TEXT.includes("switch directly to subagent/subagent_fork dispatch and keep working"), "fallback names the subagent channel");
	// The superseded default split must be gone from the trigger bullet.
	assert.ok(!TEAMS_SECTION_TEXT.includes("一次性"), "old subagent-default bullet removed");
});

test("leading-slash model passes through instead of recommending the malformed id back", () => {
	const { preExecute, warns } = mount(baseConfig());
	// Folding would silently strip the slash and match the pool; the old
	// code then denied with the malformed id, which DSH would reject again.
	const result = call(preExecute, "subagent", { model: "/glm-5.3-flash" });
	assert.equal(result, NEXT);
	assert.deepEqual(warns, []);
});

test("double-slash merged string passes through instead of a trailing-slash provider fix", () => {
	const { preExecute, warns } = mount(baseConfig());
	const result = call(preExecute, "subagent", { model: "zai-coding-cn//glm-5.3-flash" });
	assert.equal(result, NEXT);
	assert.deepEqual(warns, []);
});

test("out-of-pool annotated merged copy recommends the stripped model", () => {
	const { preExecute } = mount(baseConfig());
	const result = call(preExecute, "subagent", { model: "unknown-prov/some-model(A)@high" });
	assert.equal(result.kind, "deny");
	assert.match(result.reason, /provider "unknown-prov", model "some-model"/);
	assert.ok(!result.reason.includes("(A)@high"), "annotation tail stripped from the recommendation");
});

test("case-variant merged and bare copies recommend the canonical pool spelling", () => {
	const { preExecute } = mount(baseConfig());
	const merged = call(preExecute, "subagent", { model: "ZAI-CODING-CN/GLM-5.3-FLASH" });
	assert.equal(merged.kind, "deny");
	assert.match(merged.reason, /provider "zai-coding-cn", model "glm-5\.3-flash"/);
	const bare = call(preExecute, "subagent", { model: "CLAUDE-HAIKU-5.5" });
	assert.equal(bare.kind, "deny");
	assert.match(bare.reason, /provider "github-copilot", model "claude-haiku-5\.5"/);
});

test("double-prefixed merged string is denied with the inner pair", () => {
	const { preExecute, warns } = mount(baseConfig());
	// Merged variant of the 23:45:50 double-prefix failure.
	const result = call(preExecute, "subagent", { model: "zai-coding-cn/zai-coding-cn/glm-5.3-flash" });
	assert.equal(result.kind, "deny");
	assert.match(result.reason, /provider "zai-coding-cn", model "glm-5\.3-flash"/);
	// A non-repeated three-segment id has no correctable reading — pass through.
	const foreign = call(preExecute, "subagent", { model: "a/b/c" });
	assert.equal(foreign, NEXT);
	assert.deepEqual(warns, []);
});
