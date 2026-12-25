/** Versioned metadata carried by an ordinary user message in the raw log. */
export const INSTRUCTION_SNAPSHOT_SOURCE_KEY = "dsh-switchman:instruction-snapshot";
export const INSTRUCTION_BEFORE_SECTION = "switchman:instruction-before-system";
export const INSTRUCTION_AFTER_SECTION = "switchman:instruction-after-system";
const VERSION = 1;

function instructionsOf(value) {
	if (!value || typeof value !== "object" || Array.isArray(value)
		|| typeof value.beforeSystem !== "string"
		|| typeof value.afterSystem !== "string"
		|| typeof value.beforeUser !== "string") {
		throw new TypeError("Invalid instruction snapshot metadata");
	}
	return { beforeSystem: value.beforeSystem, afterSystem: value.afterSystem, beforeUser: value.beforeUser };
}

/** Copy a user message without changing its identity, content, or source fields. */
export function withInstructionSnapshot(message, instructions) {
	if (message?.role !== "user" || !message.source || typeof message.source !== "object"
		|| Array.isArray(message.source) || typeof message.source.kind !== "string" || message.source.kind === "") {
		throw new TypeError("An identified user message source is required");
	}
	if (typeof message.id !== "string" || message.id === "" || !Array.isArray(message.content)) {
		throw new TypeError("An identified user message is required");
	}
	if (Object.hasOwn(message.source, INSTRUCTION_SNAPSHOT_SOURCE_KEY)) {
		throw new Error("User message already contains instruction snapshot metadata");
	}
	return {
		...message,
		source: {
			...message.source,
			[INSTRUCTION_SNAPSHOT_SOURCE_KEY]: { version: VERSION, instructions: instructionsOf(instructions) },
		},
	};
}

/** Recover a single consistent snapshot from raw events, including inherited events. */
export function instructionSnapshotFromEvents(events) {
	if (!Array.isArray(events)) throw new TypeError("Raw session events are required");
	let found = null;
	for (const event of events) {
		const message = event?.type === "user/message" ? event.data : null;
		const source = message?.source;
		if (!source || typeof source !== "object" || !Object.hasOwn(source, INSTRUCTION_SNAPSHOT_SOURCE_KEY)) continue;
		if (message.role !== "user" || typeof message.id !== "string" || message.id === "") {
			throw new Error("Invalid instruction snapshot message");
		}
		const record = source[INSTRUCTION_SNAPSHOT_SOURCE_KEY];
		if (!record || typeof record !== "object" || record.version !== VERSION) {
			throw new Error("Unsupported instruction snapshot metadata");
		}
		const current = instructionsOf(record.instructions);
		if (found !== null && (found.beforeSystem !== current.beforeSystem
			|| found.afterSystem !== current.afterSystem || found.beforeUser !== current.beforeUser)) {
			throw new Error("Conflicting instruction snapshots in session history");
		}
		found = current;
	}
	return found;
}

/** Recover only model-visible section text from raw system events. */
export function instructionSectionsFromEvents(events) {
	if (!Array.isArray(events)) throw new TypeError("Raw session events are required");
	const found = new Map();
	for (const event of events) {
		if (event?.type !== "system/message") continue;
		const message = event.data?.message;
		const sections = message?.source?.sections;
		if (!Array.isArray(sections)) continue;
		for (const section of sections) {
			if (section?.name !== INSTRUCTION_BEFORE_SECTION && section?.name !== INSTRUCTION_AFTER_SECTION) continue;
			// A disposed section can emit a retirement notice without instruction text.
			if (section.state === "retired") continue;
			if (section.state !== "active" || !Number.isInteger(section.contentIndex) || section.contentIndex < 0) {
				throw new Error("Invalid committed instruction section");
			}
			const block = message.content?.[section.contentIndex];
			if (block?.type !== "text" || typeof block.text !== "string") throw new Error("Invalid committed instruction text");
			if (found.has(section.name) && found.get(section.name) !== block.text) {
				throw new Error("Conflicting committed instruction sections");
			}
			found.set(section.name, block.text);
		}
	}
	if (found.size === 0) return null;
	return {
		beforeSystem: found.get(INSTRUCTION_BEFORE_SECTION) ?? "",
		afterSystem: found.get(INSTRUCTION_AFTER_SECTION) ?? "",
	};
}
