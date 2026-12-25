import { createHash, randomUUID } from "node:crypto";
import { chmodSync, closeSync, lstatSync, mkdirSync, openSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const VERSION = 1;

function validateId(sessionId) {
	if (typeof sessionId !== "string" || sessionId.length === 0) {
		throw new TypeError("A nonempty session id is required");
	}
}

function validateInstructions(value) {
	if (!value || typeof value !== "object" || Array.isArray(value)
		|| typeof value.beforeSystem !== "string"
		|| typeof value.afterSystem !== "string"
		|| typeof value.beforeUser !== "string") {
		throw new TypeError("Invalid instruction snapshot");
	}
	return {
		beforeSystem: value.beforeSystem,
		afterSystem: value.afterSystem,
		beforeUser: value.beforeUser,
	};
}

function exists(path) {
	try { lstatSync(path); return true; } catch (error) {
		if (error?.code === "ENOENT") return false;
		throw error;
	}
}

/** Immutable local per-session storage; callers decide when a snapshot is created. */
export function createInstructionSnapshotStore(stateDir) {
	if (typeof stateDir !== "string" || stateDir.length === 0) {
		throw new TypeError("A state directory is required");
	}
	const directory = resolve(stateDir);
	const databasePath = join(directory, "snapshots.sqlite");
	const markerPath = join(directory, "snapshots-marker.sqlite");
	let db;
	let identity;
	let markerIdentity;

	function checkDatabase() {
		let stat;
		try { stat = lstatSync(databasePath); } catch (error) {
			if (error?.code === "ENOENT") throw new Error("Instruction snapshot database is missing", { cause: error });
			throw error;
		}
		let marker;
		try { marker = lstatSync(markerPath); } catch (error) {
			if (error?.code === "ENOENT") throw new Error("Instruction snapshot marker is missing", { cause: error });
			throw error;
		}
		if (!stat.isFile() || stat.size < 100 || stat.dev !== identity.dev || stat.ino !== identity.ino
			|| !marker.isFile() || marker.size < 100 || marker.dev !== markerIdentity.dev || marker.ino !== markerIdentity.ino) {
			throw new Error("Instruction snapshot database has changed unexpectedly");
		}
	}

	function ensureMarker(DatabaseSync, storeId) {
		try {
			const fd = openSync(markerPath, "wx", 0o600);
			closeSync(fd);
		} catch (error) {
			if (error?.code !== "EEXIST") throw error;
		}
		if (!lstatSync(markerPath).isFile()) throw new Error("Invalid instruction snapshot marker path");
		chmodSync(markerPath, 0o600);
		const marker = new DatabaseSync(markerPath, { timeout: 5000 });
		try {
			marker.exec("PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL; PRAGMA fullfsync=ON;");
			marker.exec("CREATE TABLE IF NOT EXISTS marker (id INTEGER PRIMARY KEY CHECK (id = 1), store_id TEXT NOT NULL)");
			marker.prepare("INSERT INTO marker (id, store_id) VALUES (1, ?) ON CONFLICT(id) DO NOTHING").run(storeId);
			const row = marker.prepare("SELECT store_id FROM marker WHERE id = 1").get();
			if (row?.store_id !== storeId) throw new Error("Instruction snapshot database identity does not match marker");
		} finally {
			marker.close();
		}
		const stat = lstatSync(markerPath);
		return { dev: stat.dev, ino: stat.ino };
	}

	function legacyRead(sessionId) {
		const name = createHash("sha256").update(sessionId, "utf8").digest("hex");
		const file = join(directory, `${name}.json`);
		if (!exists(file)) return null;
		let bytes;
		try { bytes = readFileSync(file, "utf8"); } catch (error) {
			if (error?.code === "ENOENT") throw new Error("Invalid instruction snapshot on disk", { cause: error });
			throw error;
		}
		let record;
		try {
			record = JSON.parse(bytes);
			if (!record || record.version !== VERSION || record.sessionId !== sessionId) throw new Error("Invalid identity");
			return validateInstructions(record.instructions);
		} catch {
			throw new Error("Invalid instruction snapshot on disk");
		}
	}

	function database(create) {
		if (db) { checkDatabase(); return db; }
		const hasMarker = exists(markerPath);
		if (!exists(databasePath)) {
			if (hasMarker) throw new Error("Instruction snapshot database is missing");
			if (!create) return null;
		}
		const DatabaseSync = process.getBuiltinModule?.("node:sqlite")?.DatabaseSync;
		if (!DatabaseSync) throw new Error("Instruction snapshots require the built-in SQLite module");
		mkdirSync(directory, { recursive: true, mode: 0o700 });
		chmodSync(directory, 0o700);
		try {
			const fd = openSync(databasePath, "wx", 0o600);
			closeSync(fd);
		} catch (error) {
			if (error?.code !== "EEXIST") throw error;
		}
		const stat = lstatSync(databasePath);
		if (!stat.isFile() || (hasMarker && stat.size < 100)) throw new Error("Invalid instruction snapshot database path");
		const opened = new DatabaseSync(databasePath, { timeout: 5000 });
		try {
			const objects = opened.prepare("SELECT type, name FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%'").all();
			if (objects.some(({ type, name }) => type !== "table" || (name !== "snapshots" && name !== "store_meta"))) {
				throw new Error("Invalid instruction snapshot database schema");
			}
			chmodSync(databasePath, 0o600);
			opened.exec("PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL; PRAGMA fullfsync=ON;");
			if (hasMarker) {
				const tables = opened.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name IN ('snapshots', 'store_meta')").all();
				if (tables.length !== 2) throw new Error("Invalid instruction snapshot database schema");
			} else {
				opened.exec("CREATE TABLE IF NOT EXISTS snapshots (session_id TEXT PRIMARY KEY NOT NULL, version INTEGER NOT NULL, instructions TEXT NOT NULL)");
				opened.exec("CREATE TABLE IF NOT EXISTS store_meta (id INTEGER PRIMARY KEY CHECK (id = 1), store_id TEXT NOT NULL)");
				opened.prepare("INSERT INTO store_meta (id, store_id) VALUES (1, ?) ON CONFLICT(id) DO NOTHING").run(randomUUID());
			}
			const meta = opened.prepare("SELECT store_id FROM store_meta WHERE id = 1").get();
			if (typeof meta?.store_id !== "string" || meta.store_id.length === 0) throw new Error("Invalid instruction snapshot database identity");
			markerIdentity = ensureMarker(DatabaseSync, meta.store_id);
			identity = { dev: stat.dev, ino: stat.ino };
			checkDatabase();
			db = opened;
			return db;
		} catch (error) {
			try { opened.close(); } catch { /* Preserve the original failure. */ }
			throw error;
		}
	}

	function rowRead(connection, sessionId) {
		const row = connection?.prepare("SELECT version, instructions FROM snapshots WHERE session_id = ?").get(sessionId);
		if (!row) return null;
		try {
			if (row.version !== VERSION) throw new Error("Invalid version");
			return validateInstructions(JSON.parse(row.instructions));
		} catch {
			throw new Error("Invalid instruction snapshot on disk");
		}
	}

	function read(sessionId) {
		validateId(sessionId);
		const saved = rowRead(database(false), sessionId);
		if (saved !== null) { checkDatabase(); return saved; }
		const legacy = legacyRead(sessionId);
		return legacy === null ? null : getOrCreate(sessionId, legacy);
	}

	function getOrCreate(sessionId, proposed) {
		validateId(sessionId);
		const instructions = validateInstructions(proposed);
		const connection = database(true);
		connection.exec("BEGIN IMMEDIATE");
		try {
			const existing = rowRead(connection, sessionId);
			const candidate = existing ?? legacyRead(sessionId) ?? instructions;
			connection.prepare("INSERT INTO snapshots (session_id, version, instructions) VALUES (?, ?, ?) ON CONFLICT(session_id) DO NOTHING")
				.run(sessionId, VERSION, JSON.stringify(candidate));
			const result = rowRead(connection, sessionId);
			if (!result) throw new Error("Cannot read published instruction snapshot");
			checkDatabase();
			connection.exec("COMMIT");
			checkDatabase();
			return result;
		} catch (error) {
			try { connection.exec("ROLLBACK"); } catch { /* Preserve the original failure. */ }
			throw error;
		}
	}

	function close() {
		if (db) { db.close(); db = undefined; }
	}

	return { read, getOrCreate, close };
}
