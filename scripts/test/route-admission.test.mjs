// Regression: every /api/dsh-switchman route declares `auth: "required"`.
// DSH already defaults registrations to `required` (web-server docs), but the
// awesome-dsh-plugin route-admission guide audits the registration site: an
// explicit declaration is what lets the listing drop its "no DSH access
// check" disclosure. A route that should be anonymous has to say so here on
// purpose, by failing this test and updating it.
// ---------------------------------------------------------------------------

import assert from "node:assert/strict";
import { test } from "node:test";
import { makeRoutes } from "../../host/routes.js";

/** A fake host context resolving no services; building routes needs none. */
function bareHost() {
	return { get: () => undefined, logger: { warn() {} } };
}

test("every registered route declares auth: required", () => {
	const routes = makeRoutes(bareHost(), {});
	assert.ok(routes.length >= 20, `precondition: the route family is built (${routes.length} routes)`);
	const missing = routes.filter((route) => route.auth !== "required").map((route) => route.path);
	assert.deepEqual(missing, [], "routes without auth: required");
});

test("the admission declaration keeps the shape the host registers", () => {
	for (const route of makeRoutes(bareHost(), {})) {
		assert.equal(route.kind, "exact", `${route.path}: kind`);
		assert.ok(route.path.startsWith("/api/dsh-switchman/"), `${route.path}: path`);
		assert.equal(typeof route.handler, "function", `${route.path}: handler`);
	}
});
