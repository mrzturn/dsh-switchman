import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

test("runs the installed agent loop in an isolated temporary home", { skip: !process.env.DSH_NODE_EXECUTABLE || !process.env.DSH_INSTALL_DIR }, () => {
	const root = mkdtempSync(join(tmpdir(), "dsh-isolated-loop-"));
	try {
		for (const mode of ["ordinary", "complete"]) {
			for (const phase of ["create", "resume", "compact", "replay-compact"]) {
				const output = execFileSync(process.env.DSH_NODE_EXECUTABLE, [fileURLToPath(new URL("./fixtures/isolated-loop-probe.cjs", import.meta.url)), mode, phase], {
					timeout: 30000,
					encoding: "utf8",
					cwd: root,
					env: { ELECTRON_RUN_AS_NODE: "1", DSH_INSTALL_DIR: process.env.DSH_INSTALL_DIR, PROBE_ROOT: root, HOME: root, DSH_HOME: root, TMPDIR: root },
				});
				assert.match(output, /isolated loop passed/, `The ${mode} ${phase} fixture must complete`);
			}
		}
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test("rebuilds the fixed prompt during native overflow retry", { skip: !process.env.DSH_NODE_EXECUTABLE || !process.env.DSH_INSTALL_DIR }, () => {
	const root = mkdtempSync(join(tmpdir(), "dsh-isolated-loop-"));
	try {
		for (const mode of ["ordinary", "complete"]) {
			for (const phase of ["create", "resume", "overflow"]) {
				const output = execFileSync(process.env.DSH_NODE_EXECUTABLE, [fileURLToPath(new URL("./fixtures/isolated-loop-probe.cjs", import.meta.url)), mode, phase], {
					timeout: 30000,
					encoding: "utf8",
					cwd: root,
					env: { ELECTRON_RUN_AS_NODE: "1", DSH_INSTALL_DIR: process.env.DSH_INSTALL_DIR, PROBE_ROOT: root, HOME: root, DSH_HOME: root, TMPDIR: root },
				});
				assert.match(output, /isolated loop passed/, `The ${mode} ${phase} fixture must complete`);
			}
		}
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test("rebuilds the fixed prompt after automatic pressure compaction", { skip: !process.env.DSH_NODE_EXECUTABLE || !process.env.DSH_INSTALL_DIR }, () => {
	const root = mkdtempSync(join(tmpdir(), "dsh-isolated-loop-"));
	try {
		for (const mode of ["ordinary", "complete"]) {
			for (const phase of ["create", "resume", "auto-pressure"]) {
				const output = execFileSync(process.env.DSH_NODE_EXECUTABLE, [fileURLToPath(new URL("./fixtures/isolated-loop-probe.cjs", import.meta.url)), mode, phase], {
					timeout: 30000,
					encoding: "utf8",
					cwd: root,
					env: { ELECTRON_RUN_AS_NODE: "1", DSH_INSTALL_DIR: process.env.DSH_INSTALL_DIR, PROBE_ROOT: root, HOME: root, DSH_HOME: root, TMPDIR: root },
				});
				assert.match(output, /isolated loop passed/, `The ${mode} ${phase} fixture must complete`);
			}
		}
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test("returns the user claim after a pre-step event read fails", { skip: !process.env.DSH_NODE_EXECUTABLE || !process.env.DSH_INSTALL_DIR }, () => {
	const root = mkdtempSync(join(tmpdir(), "dsh-isolated-loop-"));
	try {
		for (const mode of ["ordinary", "complete"]) {
			const output = execFileSync(process.env.DSH_NODE_EXECUTABLE, [fileURLToPath(new URL("./fixtures/isolated-loop-probe.cjs", import.meta.url)), mode, "read-failure"], {
				timeout: 30000,
				encoding: "utf8",
				cwd: root,
				env: { ELECTRON_RUN_AS_NODE: "1", DSH_INSTALL_DIR: process.env.DSH_INSTALL_DIR, PROBE_ROOT: root, HOME: root, DSH_HOME: root, TMPDIR: root },
			});
			assert.match(output, /isolated loop passed/, `The ${mode} read-failure fixture must complete`);
		}
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});
