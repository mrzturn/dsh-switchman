/** Installed-DSH fixture: the PTC scope probe against the REAL ToolsService and
 *  PtcToolRegistry of the running app — no mocked getAll. Through 1.20.x the
 *  unit fixtures mocked a private `selectExecutor` that the host had already
 *  removed, so a dead layer stayed green; this fixture is the live shape.
 *  Run by scripts/test/ptc-scope-integration.test.mjs under the installed
 *  Node (ELECTRON_RUN_AS_NODE=1): the module under test is loaded from the
 *  repository, the host classes from DSH_INSTALL_DIR. */
const assert = require("node:assert/strict");
const { join, resolve, dirname } = require("node:path");
const { pathToFileURL } = require("node:url");

const root = dirname(process.env.DSH_INSTALL_DIR);
const { Context } = require(join(root, "cordis"));
const { SystemPrompt } = require(join(root, "dsh-system-prompt"));
const { ToolsService } = require(join(root, "dsh-tools"));
const { PtcToolRegistry } = require(join(root, "dsh-tool-registry-ptc"));

(async () => {
	const guard = await import(pathToFileURL(resolve(__dirname, "../../../host/ptc-guard.js")).href);
	const ctx = new Context();
	// The installed constructor reads every volatile field of its Config, so the
	// config is resolved by the plugin's own schema (same as instruction-host.cjs).
	const config = SystemPrompt.Config({ includeHarnessIdentity: false, includeRuntimeContext: false, personaPrefix: "", personaSuffix: "" });
	const prompt = new SystemPrompt(ctx, config);
	// A plugin fork applies on a later tick (the fork is a thenable): the
	// service is reachable only once the fork resolved.
	await ctx.plugin(ToolsService);
	assert.equal(typeof ctx.tools, "object");
	// The private probe the layer used through 1.20.x is gone on this host.
	assert.equal(typeof ctx.tools.selectExecutor, "undefined");
	assert.equal(typeof ctx.tools.getAll, "function");
	const agent = { id: "agent", session: { id: "session" } };

	// (1) No selected root: the public read throws; the probe fails open.
	assert.equal(guard.rootEntries(ctx, agent), null);
	assert.equal(guard.isPtcScope(ctx, agent), false);

	// (2) A real PTC root (the registry class the host's own plugin mounts):
	// its entry list is exactly the reserved run_code entry -> PTC scope.
	const registry = new PtcToolRegistry(ctx, { name: "run_code" });
	const disposeRoot = ctx.tools.setRoot(registry);
	assert.deepEqual(ctx.tools.getAll(agent).map((entry) => entry.name), ["run_code"]);
	assert.equal(guard.isPtcScope(ctx, agent), true);
	assert.equal(guard.isPtcScope(ctx, {}), true);
	assert.equal(guard.isPtcScope(ctx, undefined), true);

	// (3) The guard section registers on the real SystemPrompt and renders.
	const registered = [];
	const section = prompt.section.bind(prompt);
	prompt.section = (options) => {
		registered.push(options);
		return section(options);
	};
	guard.applyPtcGuard(ctx);
	const guardSection = registered.find((options) => options.name === "switchman:ptc-guard");
	assert.ok(guardSection, "guard section registered");
	assert.equal(guardSection.order, 10510);
	assert.equal(guardSection.interpolate, false);
	assert.equal(guardSection.text({ agent, session: agent.session, scope: agent }), guard.renderPtcGuard());
	assert.ok(guardSection.text({ scope: agent }).startsWith("[SWITCHMAN:PTC] "));

	// (4) A native-shaped root (the plain-object shape the host's own native
	// registry plugin installs when filtering) lists registrations, never one
	// lone run_code: the same section renders "".
	disposeRoot();
	// A plugin fork reaches a service only through a declared inject.
	const nativePlugin = (child) => {
		child.tools.setRoot({
			register: () => () => {},
			include: () => () => {},
			get: () => undefined,
			getAll: () => [{ name: "read" }, { name: "bash" }],
		});
	};
	nativePlugin.inject = ["tools"];
	const native = ctx.plugin(nativePlugin);
	await native;
	assert.deepEqual(ctx.tools.getAll(agent).map((entry) => entry.name), ["read", "bash"]);
	assert.equal(guard.isPtcScope(ctx, agent), false);
	assert.equal(guardSection.text({ scope: agent }), "");

	// (5) The root unloads again: the read is unavailable and the probe fails open.
	native.dispose();
	assert.equal(guard.isPtcScope(ctx, agent), false);
	assert.equal(guardSection.text({ scope: agent }), "");
	process.stdout.write("real ToolsService PTC scope assertions passed\n");
})().catch((error) => {
	console.error(error);
	process.exitCode = 1;
});
