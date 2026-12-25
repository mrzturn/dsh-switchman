import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Worker } from "node:worker_threads";

import { createInstructionSnapshotStore } from "../../host/instruction-snapshots.js";

const empty = { beforeSystem: "", afterSystem: "", beforeUser: "" };
const sample = { beforeSystem: "# Before\n{{literal}}", afterSystem: "After", beforeUser: "User instruction" };

function fixture(t) {
	const dir = mkdtempSync(join(tmpdir(), "switchman-instructions-"));
	const store = createInstructionSnapshotStore(dir);
	t.after(() => { store.close(); rmSync(dir, { recursive: true, force: true }); });
	return { dir, store };
}

test("snapshots persist exactly and cannot be overwritten by later configuration", (t) => {
	const { dir, store } = fixture(t);
	assert.equal(store.read("session-1"), null);
	assert.deepEqual(store.getOrCreate("session-1", sample), sample);
	assert.deepEqual(store.getOrCreate("session-1", empty), sample);
	const reopened = createInstructionSnapshotStore(dir);
	assert.deepEqual(reopened.read("session-1"), sample);
	reopened.close();
});

test("an unrelated database is rejected without adopting its schema", (t) => {
	const { dir, store } = fixture(t);
	const path = join(dir, "snapshots.sqlite");
	const DatabaseSync = process.getBuiltinModule("node:sqlite").DatabaseSync;
	const foreign = new DatabaseSync(path);
	foreign.exec("CREATE TABLE unrelated (value TEXT)");
	foreign.close();
	assert.throws(() => store.read("session"), /Invalid instruction snapshot database schema/u);
	assert.throws(() => store.getOrCreate("session", sample), /Invalid instruction snapshot database schema/u);
	const reopened = new DatabaseSync(path);
	assert.deepEqual(reopened.prepare("SELECT name FROM sqlite_schema WHERE type = 'table'").all().map((row) => row.name), ["unrelated"]);
	reopened.close();
	assert.deepEqual(readdirSync(dir), ["snapshots.sqlite"]);
});

test("an empty first snapshot remains empty after configuration changes", (t) => {
	const { store } = fixture(t);
	assert.deepEqual(store.getOrCreate("session-empty", empty), empty);
	assert.deepEqual(store.getOrCreate("session-empty", sample), empty);
	assert.deepEqual(store.getOrCreate("another-session", sample), sample);
});

test("session ids cannot escape the snapshot directory", (t) => {
	const { dir, store } = fixture(t);
	assert.deepEqual(store.getOrCreate("../../outside", sample), sample);
	const files = readdirSync(dir);
	assert.deepEqual(files.sort(), ["snapshots-marker.sqlite", "snapshots.sqlite"]);
	assert.deepEqual(store.read("../../outside"), sample);
});

test("invalid snapshots fail closed rather than adopting new configuration", (t) => {
	const { dir, store } = fixture(t);
	const id = "corrupt";
	const name = createHash("sha256").update(id).digest("hex") + ".json";
	writeFileSync(join(dir, name), "{broken");
	assert.throws(() => store.read(id), /Invalid instruction snapshot on disk/u);
	assert.throws(() => store.getOrCreate(id, sample), /Invalid instruction snapshot on disk/u);
	assert.equal(readFileSync(join(dir, name), "utf8"), "{broken");
});

test("snapshot directories and files are restricted on POSIX", { skip: process.platform === "win32" }, (t) => {
	const { dir, store } = fixture(t);
	chmodSync(dir, 0o777);
	store.getOrCreate("private", sample);
	assert.equal(statSync(dir).mode & 0o777, 0o700);
	for (const name of ["snapshots.sqlite", "snapshots-marker.sqlite"]) {
		assert.equal(statSync(join(dir, name)).mode & 0o777, 0o600);
	}
});

test("a dangling snapshot path fails closed", { skip: process.platform === "win32" }, (t) => {
	const { dir, store } = fixture(t);
	const id = "dangling";
	const name = createHash("sha256").update(id).digest("hex") + ".json";
	symlinkSync(join(dir, "missing"), join(dir, name));
	assert.throws(() => store.getOrCreate(id, sample), /Invalid instruction snapshot on disk/u);
	assert.throws(() => store.read(id), /Invalid instruction snapshot on disk/u);
});

test("unexpected identity and version are rejected", (t) => {
	const { dir, store } = fixture(t);
	const id = "identity";
	const name = createHash("sha256").update(id).digest("hex") + ".json";
	writeFileSync(join(dir, name), JSON.stringify({ version: 1, sessionId: "different", instructions: sample }));
	assert.throws(() => store.read(id), /Invalid instruction snapshot on disk/u);
	writeFileSync(join(dir, name), JSON.stringify({ version: 2, sessionId: id, instructions: sample }));
	assert.throws(() => store.read(id), /Invalid instruction snapshot on disk/u);
});

test("snapshot inputs are validated and returned values do not mutate storage", (t) => {
	const { store } = fixture(t);
	assert.throws(() => store.getOrCreate("", sample), /nonempty session id/u);
	assert.throws(() => store.getOrCreate("id", { ...empty, beforeUser: null }), /Invalid instruction snapshot/u);
	const result = store.getOrCreate("id", sample);
	result.beforeSystem = "changed";
	assert.deepEqual(store.read("id"), sample);
});

test("concurrent writers all observe one immutable snapshot", { timeout: 10000 }, async (t) => {
	const { dir, store } = fixture(t);
	const moduleUrl = new URL("../../host/instruction-snapshots.js", import.meta.url).href;
	const program = [
		'const { parentPort, workerData } = require("node:worker_threads");',
		'parentPort.on("message", async () => {',
		'  const { createInstructionSnapshotStore } = await import(workerData.moduleUrl);',
		'  const snapshot = { beforeSystem: workerData.value, afterSystem: "", beforeUser: "" };',
		'  const store = createInstructionSnapshotStore(workerData.dir);',
		'  const saved = store.getOrCreate("race", snapshot);',
		'  store.close();',
		'  parentPort.postMessage(saved);',
		'});',
		'parentPort.postMessage("ready");',
	].join("\n");
	const workers = Array.from({ length: 12 }, (_, i) => new Worker(program, {
		eval: true, workerData: { dir, moduleUrl, value: `candidate-${i}` },
	}));
	t.after(async () => { await Promise.all(workers.map((worker) => worker.terminate())); });
	await Promise.all(workers.map((worker) => new Promise((resolve, reject) => {
		worker.once("message", resolve);
		worker.once("error", reject);
	})));
	const results = workers.map((worker) => new Promise((resolve, reject) => {
		worker.once("message", resolve);
		worker.once("error", reject);
	}));
	for (const worker of workers) worker.postMessage("go");
	const saved = await Promise.all(results);
	assert.match(saved[0].beforeSystem, /^candidate-\d+$/u);
	for (const snapshot of saved) assert.deepEqual(snapshot, saved[0]);
	assert.deepEqual(store.read("race"), saved[0]);
});

test("legacy snapshots are imported without adopting new configuration", (t) => {
	const { dir, store } = fixture(t);
	const id = "legacy";
	const name = createHash("sha256").update(id).digest("hex") + ".json";
	writeFileSync(join(dir, name), JSON.stringify({ version: 1, sessionId: id, instructions: sample }));
	assert.deepEqual(store.read(id), sample);
	writeFileSync(join(dir, name), JSON.stringify({ version: 1, sessionId: id, instructions: empty }));
	assert.deepEqual(store.read(id), sample);
	assert.deepEqual(store.getOrCreate(id, empty), sample);
});

test("invalid database records fail closed", (t) => {
	const { dir, store } = fixture(t);
	store.getOrCreate("corrupt-db", sample);
	store.close();
	const { DatabaseSync } = process.getBuiltinModule("node:sqlite");
	const db = new DatabaseSync(join(dir, "snapshots.sqlite"));
	db.prepare("UPDATE snapshots SET version = ? WHERE session_id = ?").run(99, "corrupt-db");
	db.close();
	assert.throws(() => store.read("corrupt-db"), /Invalid instruction snapshot on disk/u);
	assert.throws(() => store.getOrCreate("corrupt-db", empty), /Invalid instruction snapshot on disk/u);
});

for (const operation of ["delete", "truncate"]) {
	test(`a ${operation}d database is rejected after reopening`, (t) => {
		const { dir, store } = fixture(t);
		store.getOrCreate("saved", sample);
		store.close();
		const path = join(dir, "snapshots.sqlite");
		if (operation === "delete") unlinkSync(path);
		else writeFileSync(path, "");
		assert.throws(() => store.read("saved"), /Instruction snapshot database|instruction snapshot database/u);
		assert.throws(() => store.getOrCreate("saved", empty), /Instruction snapshot database|instruction snapshot database/u);
	});

	test(`a ${operation}d database is rejected while open`, (t) => {
		const { dir, store } = fixture(t);
		store.getOrCreate("saved", sample);
		const path = join(dir, "snapshots.sqlite");
		try {
			if (operation === "delete") unlinkSync(path);
			else writeFileSync(path, "");
		} catch (error) {
			if (process.platform !== "win32" || !["EACCES", "EPERM", "EBUSY"].includes(error.code)) throw error;
			assert.deepEqual(store.read("saved"), sample);
			assert.deepEqual(store.getOrCreate("saved", empty), sample);
			return;
		}
		assert.throws(() => store.read("saved"), /Instruction snapshot database/u);
		assert.throws(() => store.getOrCreate("saved", empty), /Instruction snapshot database/u);
	});
}

for (const operation of ["delete", "truncate"]) {
	test(`a ${operation}d marker is rejected while open and recovered on restart`, (t) => {
		const { dir, store } = fixture(t);
		store.getOrCreate("saved", sample);
		const path = join(dir, "snapshots-marker.sqlite");
		try {
			if (operation === "delete") unlinkSync(path);
			else writeFileSync(path, "");
		} catch (error) {
			if (process.platform !== "win32" || !["EACCES", "EPERM", "EBUSY"].includes(error.code)) throw error;
			assert.deepEqual(store.read("saved"), sample);
			return;
		}
		assert.throws(() => store.read("saved"), /Instruction snapshot (marker is missing|database has changed unexpectedly)/u);
		store.close();
		assert.deepEqual(store.read("saved"), sample);
		assert.deepEqual(store.getOrCreate("saved", empty), sample);
	});
}

test("a valid but empty replacement database cannot erase snapshots", (t) => {
	const { dir, store } = fixture(t);
	store.getOrCreate("saved", sample);
	store.close();
	const path = join(dir, "snapshots.sqlite");
	unlinkSync(path);
	const db = new (process.getBuiltinModule("node:sqlite").DatabaseSync)(path);
	db.exec("CREATE TABLE unrelated (id INTEGER)");
	db.close();
	assert.throws(() => store.getOrCreate("saved", empty), /Invalid instruction snapshot database schema/u);
});

test("a replacement database with the same schema has a different identity", (t) => {
	const { dir, store } = fixture(t);
	store.getOrCreate("saved", sample);
	store.close();
	const path = join(dir, "snapshots.sqlite");
	unlinkSync(path);
	const db = new (process.getBuiltinModule("node:sqlite").DatabaseSync)(path);
	db.exec("CREATE TABLE snapshots (session_id TEXT PRIMARY KEY NOT NULL, version INTEGER NOT NULL, instructions TEXT NOT NULL); CREATE TABLE store_meta (id INTEGER PRIMARY KEY, store_id TEXT NOT NULL); INSERT INTO store_meta VALUES (1, 'other-store')");
	db.close();
	assert.throws(() => store.getOrCreate("saved", empty), /identity does not match marker/u);
});

test("separate processes agree on one immutable snapshot", { timeout: 20000 }, async (t) => {
	const { dir, store } = fixture(t);
	const moduleUrl = new URL("../../host/instruction-snapshots.js", import.meta.url).href;
	const program = [
		'const { createInstructionSnapshotStore } = await import(process.argv[1]);',
		'const store = createInstructionSnapshotStore(process.argv[2]);',
		'const value = store.getOrCreate("process-race", { beforeSystem: process.argv[3], afterSystem: "", beforeUser: "" });',
		'store.close();',
		'process.stdout.write(JSON.stringify(value));',
	].join("\n");
	const run = (index) => new Promise((resolve, reject) => {
		const child = spawn(process.execPath, ["--no-warnings", "--input-type=module", "-e", program, moduleUrl, dir, `candidate-${index}`], { stdio: ["ignore", "pipe", "pipe"] });
		let output = "", errors = "";
		child.stdout.on("data", (part) => { output += part; });
		child.stderr.on("data", (part) => { errors += part; });
		child.on("error", reject);
		child.on("close", (code) => {
			if (code !== 0) reject(new Error(`Snapshot writer exited ${code}: ${errors}`));
			else {
				try { resolve(JSON.parse(output)); } catch (error) { reject(error); }
			}
		});
	});
	const results = await Promise.all(Array.from({ length: 12 }, (_, index) => run(index)));
	for (const result of results) assert.deepEqual(result, results[0]);
	assert.deepEqual(store.read("process-race"), results[0]);
});

test("a missing SQLite module fails closed when creating a snapshot", { timeout: 10000 }, async (t) => {
	const { dir } = fixture(t);
	const moduleUrl = new URL("../../host/instruction-snapshots.js", import.meta.url).href;
	const program = [
		'process.getBuiltinModule = () => undefined;',
		'const { createInstructionSnapshotStore } = await import(process.argv[1]);',
		'const store = createInstructionSnapshotStore(process.argv[2]);',
		'if (store.read("s") !== null) process.exit(2);',
		'try { store.getOrCreate("s", { beforeSystem: "", afterSystem: "", beforeUser: "" }); process.exit(3); }',
		'catch (error) { if (!error.message.includes("built-in SQLite")) throw error; }',
	].join("\n");
	await new Promise((resolve, reject) => {
		const child = spawn(process.execPath, ["--no-warnings", "--input-type=module", "-e", program, moduleUrl, dir], { stdio: ["ignore", "ignore", "pipe"] });
		let errors = "";
		child.stderr.on("data", (part) => { errors += part; });
		child.on("error", reject);
		child.on("close", (code) => code === 0 ? resolve() : reject(new Error(`SQLite probe exited ${code}: ${errors}`)));
	});
});

test("an interrupted transaction cannot publish a partial snapshot", { timeout: 10000 }, async (t) => {
	const { dir, store } = fixture(t);
	store.getOrCreate("anchor", sample);
	store.close();
	const program = [
		'const { DatabaseSync } = process.getBuiltinModule("node:sqlite");',
		'const db = new DatabaseSync(process.argv[1], { timeout: 5000 });',
		'db.exec("PRAGMA synchronous=FULL; BEGIN IMMEDIATE");',
		'db.prepare("INSERT INTO snapshots (session_id, version, instructions) VALUES (?, ?, ?)").run("interrupted", 1, JSON.stringify({ beforeSystem: "incomplete", afterSystem: "", beforeUser: "" }));',
		'process.stdout.write("ready\\n");',
		'setInterval(() => {}, 1000);',
	].join("\n");
	const child = spawn(process.execPath, ["--no-warnings", "--input-type=module", "-e", program, join(dir, "snapshots.sqlite")], { stdio: ["ignore", "pipe", "pipe"] });
	let errors = "";
	child.stderr.on("data", (part) => { errors += part; });
	const exited = new Promise((resolve, reject) => {
		child.once("error", reject);
		child.once("close", (code, signal) => resolve({ code, signal }));
	});
	t.after(() => { if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL"); });
	await new Promise((resolve, reject) => {
		child.stdout.once("data", resolve);
		child.once("error", reject);
		child.once("exit", () => reject(new Error(`Writer exited before its transaction was ready: ${errors}`)));
	});
	child.kill("SIGKILL");
	await exited;
	assert.deepEqual(store.read("anchor"), sample);
	assert.equal(store.read("interrupted"), null);
	assert.deepEqual(store.getOrCreate("interrupted", empty), empty);
});
