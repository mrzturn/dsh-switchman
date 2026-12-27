// Root-session discrimination (2026-12-27). DSH removed
// AgentRegistry.roots() upstream on 2026-10-23 (b3d4933f39, "own live
// lineage outside core agent registry"), so on the live host the
// roots()-only probe failed open to "root" for EVERY agent: subagent heads
// and tiers were dead code while the fixtures stayed green on a mocked
// roots(). These tests pin the header fallback in both copies — and the
// classifier is `origin`, never `parentSession`: a rewind or side session
// names its source as parentSession yet is used like an ordinary session
// (DSH packages/core/session/src/types.ts), so a parentSession-based probe
// would silence the ask gate of a rewound session (review finding).
// The vision.js initiator fallback is pinned here as well.
import assert from "node:assert/strict";
import test from "node:test";

import { isRoot } from "../../host/context-watch.js";
import { isRoot as isRootLang } from "../../host/lang.js";
import { isSubagentSession } from "../../host/session-kind.js";
import { rootInitiatorOf } from "../../host/vision.js";

const COPIES = [
	["context-watch", isRoot],
	["lang", isRootLang],
];

// The live 0.4.0-rc.1 registry shape: no roots(), a currentInitiator().
const NO_ROOTS = { agents: { currentInitiator: () => undefined } };

// Header fixtures. `parentSession` alone classifies nothing — pair it with
// the origin that does, as the live headers do.
const root = { session: { id: "root-1", header: { id: "root-1" } } };
const child = { session: { id: "child-1", header: { id: "child-1", parentSession: "root-1", origin: "subagent" } } };
const rewind = { session: { id: "rewind-1", header: { id: "rewind-1", parentSession: "root-1", origin: "rewind" } } };
const side = { session: { id: "side-1", header: { id: "side-1", parentSession: "root-1", origin: "side" } } };
// A parent session without an origin: ambiguous (a pre-origin child or a
// historical ordinary fork) — reads as a root, the non-regressing choice.
const legacy = { session: { id: "legacy-1", header: { id: "legacy-1", parentSession: "root-1" } } };

test("both isRoot copies share one body", () => {
	assert.equal(isRoot.toString(), isRootLang.toString());
});

for (const [name, isRootOf] of COPIES) {
	test(`${name}: without roots() only origin "subagent" is not a root`, () => {
		assert.equal(isRootOf(NO_ROOTS, child), false);
	});

	test(`${name}: a rewind or side session is a root even with a parentSession`, () => {
		assert.equal(isRootOf(NO_ROOTS, rewind), true);
		assert.equal(isRootOf(NO_ROOTS, side), true);
	});

	test(`${name}: a parentSession without an origin reads as root`, () => {
		assert.equal(isRootOf(NO_ROOTS, legacy), true);
		assert.equal(isRootOf(NO_ROOTS, { session: { header: { parentSession: null } } }), true);
		assert.equal(isRootOf(NO_ROOTS, { session: { header: { parentSession: "" } } }), true);
	});

	test(`${name}: an ordinary session and unknown shapes count as root`, () => {
		assert.equal(isRootOf(NO_ROOTS, root), true);
		assert.equal(isRootOf(NO_ROOTS, undefined), true);
		assert.equal(isRootOf(NO_ROOTS, null), true);
		assert.equal(isRootOf({}, { id: "bare-agent" }), true);
		assert.equal(isRootOf({}, {}), true);
	});

	test(`${name}: a roots() registry decides first, the header second`, () => {
		const ctx = { agents: { roots: () => [root, rewind] } };
		assert.equal(isRootOf(ctx, root), true);
		assert.equal(isRootOf(ctx, child), false);
		assert.equal(isRootOf(ctx, rewind), true);
		// Membership outranks the header on a host that still ships roots().
		assert.equal(isRootOf(ctx, legacy), false);
	});

	test(`${name}: a throwing or missing registry falls back to the header probe`, () => {
		const ctx = {
			agents: {
				get roots() {
					throw new Error("boom");
				},
			},
		};
		assert.equal(isRootOf(ctx, child), false);
		assert.equal(isRootOf(ctx, rewind), true);
		assert.equal(isRootOf(ctx, root), true);
		assert.equal(isRootOf(undefined, child), false);
		assert.equal(isRootOf(null, root), true);
	});
}

test("isSubagentSession is true only for origin \"subagent\"", () => {
	assert.equal(isSubagentSession(child), true);
	assert.equal(isSubagentSession(rewind), false);
	assert.equal(isSubagentSession(side), false);
	assert.equal(isSubagentSession(legacy), false);
	assert.equal(isSubagentSession(root), false);
	// Case-sensitive: the header value is a closed enum, never capitalized.
	assert.equal(isSubagentSession({ session: { header: { origin: "Subagent" } } }), false);
	assert.equal(isSubagentSession({ session: { header: {} } }), false);
	assert.equal(isSubagentSession({ session: {} }), false);
	assert.equal(isSubagentSession({}), false);
	assert.equal(isSubagentSession(null), false);
	assert.equal(isSubagentSession(undefined), false);
	assert.equal(
		isSubagentSession({
			get session() {
				throw new Error("boom");
			},
		}),
		false,
	);
});

test("vision.js rootInitiatorOf returns the initiator only when it is a root", () => {
	assert.equal(rootInitiatorOf({ agents: { currentInitiator: () => root } }), root);
	assert.equal(rootInitiatorOf({ agents: { currentInitiator: () => child } }), undefined);
	// A rewind or side session keeps root treatment here too.
	assert.equal(rootInitiatorOf({ agents: { currentInitiator: () => rewind } }), rewind);
	assert.equal(rootInitiatorOf({ agents: {} }), undefined);
	assert.equal(rootInitiatorOf({}), undefined);
	assert.equal(
		rootInitiatorOf({
			agents: {
				currentInitiator() {
					throw new Error("boom");
				},
			},
		}),
		undefined,
	);
});
