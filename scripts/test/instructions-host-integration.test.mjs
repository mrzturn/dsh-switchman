import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import test from "node:test";

const executable = process.env.DSH_NODE_EXECUTABLE;
const installDir = process.env.DSH_INSTALL_DIR;
const worker = join(dirname(fileURLToPath(import.meta.url)), "fixtures", "instruction-host.cjs");

test("installed DSH assembles fixed sections and dispatches complete-preset instructions", { skip: !executable || !installDir }, (t) => {
	const dir = mkdtempSync(join(tmpdir(), "switchman-real-host-"));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	const result = spawnSync(executable, [worker], {
		encoding: "utf8",
		timeout: 30000,
		env: { ...process.env, ELECTRON_RUN_AS_NODE: "1", INSTRUCTION_TEST_DIR: dir },
	});
	assert.equal(result.status, 0, result.stderr || String(result.error));
	assert.match(result.stdout, /real system-prompt and event dispatch assertions passed/u);
});
