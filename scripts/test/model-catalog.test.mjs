// Regression: the settings page showed "no model provider advertises a
// model" on DSH >= 0.3.0-rc. That release moved the catalog from
// `sessionController.modelCatalog()` to `modelController.catalog()`, and the
// old registry fallback read `info.models` off provider info — a field
// provider info does not carry — so every source yielded zero models.
// ---------------------------------------------------------------------------

import assert from "node:assert/strict";
import { test } from "node:test";
import { makeRoutes } from "../../host/routes.js";

/** A fake host context resolving the given services by name. */
function host(services, warnings = []) {
	return {
		get: (name) => services[name],
		logger: { warn: (message) => warnings.push(message) },
		warnings,
	};
}

/** Drive the models route with a loopback GET and parse its answer. */
async function getModels(ctx) {
	const entry = makeRoutes(ctx, {}).find((route) => route.path === "/api/dsh-switchman/models");
	assert.ok(entry, "precondition: the models route is registered");
	const res = {
		status: null,
		body: null,
		writableEnded: false,
		writeHead(status) {
			this.status = status;
		},
		end(body) {
			this.body = body;
			this.writableEnded = true;
		},
		on() {},
		off() {},
	};
	const req = { method: "GET", url: entry.path, headers: { host: "localhost:49730" }, on() {}, off() {} };
	await entry.handler(req, res);
	assert.equal(res.status, 200, "precondition: a loopback GET answers 200");
	return JSON.parse(res.body);
}

/** A registry with one healthy provider, one that fails to list, and one
 *  with no models. */
function registry() {
	const listed = new Map([
		["alpha", [{ id: "alpha-1", name: "Alpha One", description: "fast" }, { id: "alpha-2" }]],
		["empty", []],
	]);
	return {
		listProviders: () => [{ id: "alpha", name: "Alpha" }, { id: "broken", name: "Broken" }, { id: "empty" }, null],
		listModels: async (provider) => {
			if (provider === "broken") throw new Error("boom");
			return listed.get(provider);
		},
		resolveModelInfo: async (provider, model) =>
			model === "alpha-1"
				? { reasoning: { efforts: [{ id: "low", name: "Low" }, { id: "high" }], defaultEffort: "low" } }
				: { reasoning: undefined },
	};
}

const never = () => {
	throw new Error("a lower-priority source must not be consulted");
};

test("modelController.catalog() is the first source on DSH >= 0.3.0-rc", async () => {
	const catalog = {
		default: { provider: "alpha", model: "alpha-1" },
		routableProviders: ["alpha"],
		groups: [{ id: "alpha", name: "Alpha", models: [{ id: "alpha-1", name: "Alpha One" }] }],
		failures: [],
	};
	const ctx = host({
		modelController: { catalog: async () => catalog },
		sessionController: { modelCatalog: never },
		llm: { listProviders: never },
	});
	assert.deepEqual(await getModels(ctx), catalog);
	assert.deepEqual(ctx.warnings, []);
});

test("the pre-0.3.0-rc sessionController still serves when no model controller is mounted", async () => {
	const catalog = { groups: [{ id: "alpha", name: "Alpha", models: [{ id: "alpha-1", name: "Alpha One" }] }], failures: [] };
	const ctx = host({ sessionController: { modelCatalog: async () => catalog }, llm: { listProviders: never } });
	assert.deepEqual(await getModels(ctx), catalog);
	assert.deepEqual(ctx.warnings, []);
});

test("the registry path lists each provider's models — provider info carries none", async () => {
	const answer = await getModels(host({ llm: registry() }));
	assert.deepEqual(answer, {
		routableProviders: ["alpha"],
		groups: [
			{
				id: "alpha",
				name: "Alpha",
				models: [
					{
						id: "alpha-1",
						name: "Alpha One",
						description: "fast",
						reasoning: { efforts: [{ id: "low", name: "Low" }, { id: "high", name: "high" }], defaultEffort: "low" },
					},
					{ id: "alpha-2", name: "alpha-2" },
				],
			},
		],
		failures: [{ id: "broken", name: "Broken", message: "boom" }],
	});
});

test("a model the registry cannot resolve stays listed without effort options", async () => {
	const llm = {
		listProviders: () => [{ id: "alpha" }],
		listModels: async () => [{ id: "alpha-1", name: "Alpha One" }],
		resolveModelInfo: async () => {
			throw new Error("unresolvable");
		},
	};
	const answer = await getModels(host({ llm }));
	assert.deepEqual(answer.groups, [{ id: "alpha", name: "alpha", models: [{ id: "alpha-1", name: "Alpha One" }] }]);
	assert.deepEqual(answer.failures, []);
});

test("an unreadable or non-catalog controller answer defers to the next source", async () => {
	const throwing = async () => {
		throw new Error("nope");
	};
	// [answer, logged warnings]: a throw is logged once per controller that
	// threw; a non-catalog shape is skipped silently.
	for (const [answer, logged] of [[throwing, 2], [async () => ({}), 0], [async () => null, 0]]) {
		const ctx = host({
			modelController: { catalog: answer },
			sessionController: { modelCatalog: answer },
			llm: registry(),
		});
		const catalog = await getModels(ctx);
		assert.deepEqual(catalog.groups.map((group) => group.id), ["alpha"]);
		assert.equal(ctx.warnings.length, logged);
	}
});

test("a failing registry listing is logged and answers an empty catalog", async () => {
	const ctx = host({ llm: { listProviders: never, listModels: never } });
	assert.deepEqual(await getModels(ctx), { groups: [], failures: [] });
	assert.equal(ctx.warnings.length, 1);
	assert.match(ctx.warnings[0], /llm provider listing failed: a lower-priority source must not be consulted/u);
});

test("no source at all answers an empty catalog with 200", async () => {
	assert.deepEqual(await getModels(host({})), { groups: [], failures: [] });
	assert.deepEqual(await getModels({}), { groups: [], failures: [] });
});
