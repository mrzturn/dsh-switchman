/** Session-route image-capability guidance tests: the per-turn
 *  `session route:` tail line must state the probed image-input verdict of
 *  the session model — but ONLY once the verdict is known. While the probe
 *  is in flight (and for unknowable routes) the line stays byte-identical
 *  to the legacy text, so the tail snapshot never flips mid-probe. Verdict
 *  semantics mirror vision.js' canonical gate: undefined inputModalities
 *  PASS (permissive), a declared array must contain "image". */
import assert from "node:assert/strict";
import { test } from "node:test";
import { applyDispatch } from "../../host/dispatch.js";
import { LANES, laneField } from "../../host/config.js";

const settle = () => new Promise((resolve) => setTimeout(resolve, 10));

function mountedSection(llm) {
	const config = { dispatchEnforce: "advice", teamsMode: false, modelRank: [] };
	for (const lane of LANES) config[laneField(lane)] = lane === "economy" ? [{ provider: "zai-coding-cn", model: "glm-5.3-flash" }] : [];
	const sections = [];
	const contexts = [];
	const ctx = {
		systemPrompt: {
			section: (section) => sections.push(section),
			context: (entry) => contexts.push(entry),
		},
		on() {},
		get(key) { return key === "llm" ? llm : undefined; },
		logger: { warn() {} },
	};
	applyDispatch(ctx, config);
	const context = contexts.find((entry) => entry.name === "switchman:dispatch-route");
	assert.ok(context, "tail entry must be registered");
	return context;
}

const assembleOf = (provider, model) => ({ modelSelection: { provider, model } });

test("probe in flight keeps the legacy line (byte-stable until known)", async () => {
	let calls = 0;
	const llm = { resolveModelInfo: async () => { calls += 1; return {}; } };
	const context = mountedSection(llm);
	const assemble = assembleOf("prov-a", "mod-open");
	const first = context.text(assemble);
	assert.ok(first.includes("session route: prov-a/mod-open"), first);
	assert.ok(!first.includes("image input"), "in-flight probe must not append a clause");
	assert.ok(first.endsWith("only an explicit dispatch lands a lane model."));
	await settle();
	const second = context.text(assemble);
	assert.ok(second.includes("accepts image input"), second);
	assert.ok(second.includes("read images in-session"), second);
	assert.equal(calls, 1, "verdict must be memoized per route");
});

test("declared text-only modalities steer to the vision lane", async () => {
	const context = mountedSection({ resolveModelInfo: async () => ({ inputModalities: ["text"] }) });
	const assemble = assembleOf("prov-c", "mod-text");
	context.text(assemble);
	await settle();
	const line = context.text(assemble);
	assert.ok(line.includes("refuses image input"), line);
	assert.ok(line.includes("delegate image reading to the vision lane"), line);
});

test("declared image modality steers to in-session read_image", async () => {
	const context = mountedSection({ resolveModelInfo: async () => ({ inputModalities: ["text", "image"] }) });
	const assemble = assembleOf("prov-d", "mod-vision");
	context.text(assemble);
	await settle();
	const line = context.text(assemble);
	assert.ok(line.includes("accepts image input"), line);
	assert.ok(line.includes("instead of dispatching the vision lane"), line);
});

test("resolver failure keeps the legacy line (fail-open silence)", async () => {
	const context = mountedSection({ resolveModelInfo: async () => { throw new Error("resolver down"); } });
	const assemble = assembleOf("prov-e", "mod-broken");
	context.text(assemble);
	await settle();
	const line = context.text(assemble);
	assert.ok(!line.includes("image input"), line);
	assert.ok(line.endsWith("only an explicit dispatch lands a lane model."));
});

test("missing llm service keeps the legacy line", () => {
	const context = mountedSection(undefined);
	const line = context.text(assembleOf("prov-f", "mod-nollm"));
	assert.ok(!line.includes("image input"), line);
	assert.ok(line.endsWith("only an explicit dispatch lands a lane model."));
});

test("probe stays receiver-bound (this-aware resolver)", async () => {
	const llm = {
		tag: "resolved",
		resolveModelInfo() { return Promise.resolve({ inputModalities: ["image"], note: this.tag }); },
	};
	const context = mountedSection(llm);
	const assemble = assembleOf("prov-g", "mod-bound");
	context.text(assemble);
	await settle();
	assert.ok(context.text(assemble).includes("accepts image input"));
});
