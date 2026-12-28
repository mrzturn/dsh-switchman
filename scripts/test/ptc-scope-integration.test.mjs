import assert from "node:assert/strict";
import { dirname, join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import test from "node:test";

const executable = process.env.DSH_NODE_EXECUTABLE;
const installDir = process.env.DSH_INSTALL_DIR;
const worker = join(dirname(fileURLToPath(import.meta.url)), "fixtures", "ptc-scope-host.cjs");

test("installed DSH: the PTC scope probe resolves real ToolsService roots", { skip: !executable || !installDir }, () => {
	const result = spawnSync(executable, [worker], {
		encoding: "utf8",
		timeout: 30000,
		env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
	});
	assert.equal(result.status, 0, result.stderr || String(result.error));
	assert.match(result.stdout, /real ToolsService PTC scope assertions passed/u);
});
