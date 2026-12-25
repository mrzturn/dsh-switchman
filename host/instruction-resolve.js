import { instructionSectionsFromEvents, instructionSnapshotFromEvents } from "./instruction-record.js";
import { hasOwnUserTask } from "./instruction-message.js";

const EMPTY = Object.freeze({ beforeSystem: "", afterSystem: "", beforeUser: "" });

function equal(a, b) {
	return a.beforeSystem === b.beforeSystem && a.afterSystem === b.afterSystem && a.beforeUser === b.beforeUser;
}

function ensureCompatible(snapshot, record, sections) {
	if (record && !equal(snapshot, record)) throw new Error("Instruction snapshot conflicts with session history");
	if (sections && (snapshot.beforeSystem.trim() !== sections.beforeSystem.trim() || snapshot.afterSystem.trim() !== sections.afterSystem.trim())) {
		throw new Error("Instruction snapshot conflicts with committed system instructions");
	}
}

/** Recover committed facts first; never replace an existing session snapshot. */
export function resolveInstructionSnapshot(session, store, readCurrent, events) {
	if (!session || typeof session.id !== "string" || !Array.isArray(events)) {
		throw new TypeError("A session with raw event access is required");
	}
	const recorded = instructionSnapshotFromEvents(events);
	const sections = instructionSectionsFromEvents(events);
	const hasOwnUser = hasOwnUserTask(events, session.inheritedEventCount);
	const existing = store.read(session.id);
	if (existing) {
		ensureCompatible(existing, recorded, sections);
		return existing;
	}

	const parentId = session.header?.parentSession;
	const parentSnapshot = !recorded && session.header?.isSeeded === true && !hasOwnUser
		&& typeof parentId === "string" && parentId !== session.id ? store.read(parentId) : null;
	let proposed;
	if (recorded) {
		proposed = recorded;
	} else if (parentSnapshot) {
		// A recorded parent identity can recover fields absent from the inherited prefix.
		ensureCompatible(parentSnapshot, null, sections);
		proposed = parentSnapshot;
	} else if (sections) {
		// A fork before the full snapshot was logged uses current settings only for unrecoverable fields.
		proposed = { ...sections, beforeUser: session.header?.isSeeded === true && !hasOwnUser ? readCurrent().beforeUser : "" };
	} else if (hasOwnUser) {
		// Existing sessions without plugin records predate instruction snapshots.
		proposed = EMPTY;
	} else {
		// A fork before any committed snapshot starts as a new session.
		proposed = readCurrent();
	}
	const result = store.getOrCreate(session.id, proposed);
	ensureCompatible(result, recorded, sections);
	return result;
}
