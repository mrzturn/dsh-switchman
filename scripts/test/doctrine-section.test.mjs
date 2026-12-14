/**
 * Doctrine-layer tests (1.12.0 preset decoupling).
 *
 * The self-first orchestration doctrine used to ride on the four factory
 * presets (persona-suffix extension inside full-replica overrides in
 * cordis.patch.yml). Since 1.12.0 the bundle carries ZERO preset overrides:
 * host/doctrine.js mounts the same text as the static, byte-stable
 * "switchman:doctrine" systemPrompt section at order 10200
 * (DEPLOYMENT_PERSONA_SUFFIX — the slot the persona suffix used to occupy),
 * so DSH preset upgrades can never break session creation again. These
 * tests lock that contract:
 *  - the doctrine text keeps its exact shape (single trailing newline,
 *    fixed heading order, no interpolation variables — the section is
 *    static head content per the cache-stability invariant);
 *  - applyDoctrine registers the section with the pinned name/order and
 *    fails open (a registration throw warns, never propagates);
 *  - the mount is wired into index.js before the other layers;
 *  - the compaction arbitration is gone with the overrides, while the
 *    context-watch handover still borrows the per-agent /compact command.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, test } from "node:test";

import { applyDoctrine, DOCTRINE_TEXT } from "../../host/doctrine.js";

// scripts/test/<file>.test.mjs → repo root is three levels up.
const ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
const read = (rel) => readFileSync(join(ROOT, rel), "utf8");

describe("doctrine section (preset decoupling)", () => {
	test("text keeps the exact shape of the persona suffix it replaced", () => {
		assert.match(DOCTRINE_TEXT, /^# dsh-switchman autonomous-agent orchestration doctrine/u, "fixed heading");
		assert.ok(DOCTRINE_TEXT.endsWith("\n"), "exactly one trailing newline (matches the old YAML block scalar)");
		assert.ok(!DOCTRINE_TEXT.endsWith("\n\n"), "no extra blank line at the end");
		assert.ok(!DOCTRINE_TEXT.includes("\r"), "no carriage returns (byte-stable across platforms)");
		// The old suffix rendered with interpolation via the persona plugin;
		// the runtime section must never reintroduce variables.
		assert.ok(!DOCTRINE_TEXT.includes("{{"), "no interpolation variables in a static section");
		// Heading order: ## 2 orchestration → ## 3 verification → Native Edit
		// Discipline → ## 4 boundaries (pinned by edit-feedback W3 and the
		// teams tests; re-asserted here so the module stays self-consistent).
		const order = [
			"## 2. Orchestration & Token Discipline",
			"## 3. Tiered Verification",
			"## Native Edit Discipline",
			"## 4. Boundaries",
		].map((heading) => DOCTRINE_TEXT.indexOf(heading));
		for (const at of order) assert.ok(at >= 0, `heading present: ${order[order.indexOf(at)] ?? ""}`);
		assert.ok(order.every((at, i) => i === 0 || at > order[i - 1]), "heading order stays 2 → 3 → native → 4");
	});

	test("cross-references and boundary contract survive verbatim", () => {
		assert.match(DOCTRINE_TEXT, /When you do delegate \(per ## 1\)/u, "the teams-section ## 1 cross-reference stays");
		assert.match(DOCTRINE_TEXT, /As a teammate: follow this section's collaboration and reporting discipline only/u, "teammate boundary rule stays");
		assert.match(DOCTRINE_TEXT, /Without Agent Teams tools in the tool catalog, fall back to solo mode silently/u, "solo fallback rule stays");
	});

	test("applyDoctrine registers the static section at the persona-suffix slot", () => {
		const registered = [];
		const ctx = {
			logger: { warn: () => {} },
			systemPrompt: { section: (def) => registered.push(def) },
		};
		applyDoctrine(ctx);
		assert.equal(registered.length, 1, "exactly one section registered");
		const section = registered[0];
		assert.equal(section.name, "switchman:doctrine");
		assert.equal(section.order, 10200, "order stays DEPLOYMENT_PERSONA_SUFFIX (10200)");
		assert.equal(section.interpolate, false);
		assert.equal(typeof section.text, "function", "text is a closure");
		assert.equal(section.text({ agent: { session: { header: { cwd: "/tmp" } } } }), DOCTRINE_TEXT, "byte-stable across assemblies");
		assert.equal(section.text({}), DOCTRINE_TEXT, "byte-stable without context");
	});

	test("applyDoctrine fails open: a registration throw warns and never propagates", () => {
		const warnings = [];
		const ctx = {
			logger: { warn: (message) => warnings.push(message) },
			systemPrompt: {
				section: () => {
					throw new Error("boom");
				},
			},
		};
		assert.doesNotThrow(() => applyDoctrine(ctx));
		assert.equal(warnings.length, 1, "one warning recorded");
		assert.match(warnings[0], /switchman:doctrine disabled/u);
	});

	test("index.js mounts the doctrine layer before the other layers", () => {
		const source = read("index.js");
		const doctrine = source.indexOf("applyDoctrine(ctx);");
		const language = source.indexOf("applyLanguage(ctx, config);");
		const teams = source.indexOf("applyTeams(ctx, config);");
		assert.ok(doctrine >= 0, "applyDoctrine is called");
		assert.ok(language > doctrine && teams > doctrine, "doctrine mounts ahead of lang/teams (order 10200 < 10250/10300)");
	});

	test("the handover borrow path still targets the borrowed compact command", () => {
		// Invariant kept from the retired compaction-arbitration suite: with
		// the preset-level auto:false arbitration gone, the watermark
		// force-tier handover keeps working through the session's own
		// per-agent /compact command (compactNow never consulted auto).
		const source = read("host/context-watch.js");
		assert.ok(
			source.includes('ctx.commands.find(agent, "compact")'),
			"handover borrow call missing from host/context-watch.js",
		);
	});
});
