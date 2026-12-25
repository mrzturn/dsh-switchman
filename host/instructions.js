import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { DOCTRINE_TEXT } from "./doctrine.js";
import { dshHome } from "./lib/dsh-home.js";
import { INSTRUCTION_MESSAGE_ID_PREFIX, hasOwnUserTask, isInstructionMessage, isUserTaskMessage } from "./instruction-message.js";
import { INSTRUCTION_AFTER_SECTION, INSTRUCTION_BEFORE_SECTION, instructionSnapshotFromEvents, withInstructionSnapshot } from "./instruction-record.js";
import { resolveInstructionSnapshot } from "./instruction-resolve.js";
import { createInstructionSnapshotStore } from "./instruction-snapshots.js";

function readString(config, name) {
	const field = config?.[name];
	const value = typeof field?.get === "function" ? field.get() : field;
	return typeof value === "string" ? value : "";
}

function currentInstructions(config) {
	return {
		beforeSystem: readString(config, "instructionBeforeSystem"),
		afterSystem: readString(config, "instructionAfterSystem"),
		beforeUser: readString(config, "instructionBeforeUser"),
	};
}

function userLayerDoctrine(sections) {
	const teams = sections.find((section) => section.name === "switchman:teams")?.text;
	const doctrine = DOCTRINE_TEXT.replace(/^#[^\n]*/u, "# dsh-switchman orchestration guidance (user-level fallback)");
	return ["These are user-level instructions; system instructions take precedence.", doctrine.trim(), typeof teams === "string" ? teams.trim() : ""].filter(Boolean).join("\n\n");
}

/** Mount session-scoped instruction snapshots and pre-step user instructions. */
export function applyInstructions(ctx, config, options = {}) {
	const store = options.store ?? createInstructionSnapshotStore(join(dshHome(), ".dsh-switchman", "state", "instructions"));
	if (!options.store) ctx.effect(() => () => store.close(), "dsh-switchman: instruction snapshots");
	const modes = new WeakMap();
	const pending = new WeakMap();
	const marker = `dsh-switchman:pending-instruction:${randomUUID()}`;
	const snapshot = async (session) => {
		const current = currentInstructions(config);
		const previous = pending.get(session);
		const operation = (async () => {
			if (previous) await previous.catch(() => {});
			const events = await session.readEvents();
			return { fixed: resolveInstructionSnapshot(session, store, () => current, events), events };
		})();
		pending.set(session, operation);
		try {
			return await operation;
		} finally {
			if (pending.get(session) === operation) pending.delete(session);
		}
	};

	ctx.systemPrompt.section({
		name: INSTRUCTION_BEFORE_SECTION,
		order: -Number.MAX_VALUE,
		interpolate: false,
		text: ({ session } = {}) => session ? marker : "",
	});
	ctx.systemPrompt.section({
		name: INSTRUCTION_AFTER_SECTION,
		order: Number.MAX_VALUE,
		interpolate: false,
		text: ({ session } = {}) => session ? marker : "",
	});

	ctx.on("agent/created", async ({ agent }) => { await snapshot(agent.session); });
	ctx.on("system-prompt/assemble", async (assembly, context, next) => {
		if (context.session) {
			const { fixed } = await snapshot(context.session);
			assembly.sections = assembly.sections.map((section) => {
				if (section.text !== marker) return section;
				if (section.name === INSTRUCTION_BEFORE_SECTION) return { ...section, text: fixed.beforeSystem };
				if (section.name === INSTRUCTION_AFTER_SECTION) return { ...section, text: fixed.afterSystem };
				return section;
			});
		}
		// The registry restores its original complete section after this waterfall.
		const complete = assembly.sections.some((section) => section.complete === true);
		const fallback = complete ? userLayerDoctrine(assembly.sections) : "";
		const result = await next();
		if (context.session) modes.set(context.session, { complete, fallback });
		return result;
	});
	ctx.on("agent/pre-step", async (payload, next) => {
		const decision = await next();
		if (decision.kind !== "enter") return decision;
		const claimed = new Set(payload.messages.filter(isUserTaskMessage).map((message) => message.id));
		const position = decision.messages.findIndex((message) => claimed.has(message.id) && isUserTaskMessage(message));
		if (position < 0) return decision;
		const session = payload.agent.session;
		const { fixed, events } = await snapshot(session);
		const recorded = instructionSnapshotFromEvents(events);
		const hadUser = events.some((event) => event?.type === "user/message" && isUserTaskMessage(event.data));
		const hadInstruction = events.some((event) => event?.type === "user/message" && isInstructionMessage(event.data));
		const newFork = session.header?.isSeeded === true && !hasOwnUserTask(events, session.inheritedEventCount);
		const messages = [...decision.messages];
		if (!recorded) messages[position] = withInstructionSnapshot(messages[position], fixed);
		if ((!hadUser || newFork) && !hadInstruction) {
			if (!modes.has(session)) throw new Error("Instruction mode is unavailable for this session");
			const mode = modes.get(session);
			if (mode.complete) {
				const content = [{ type: "text", text: mode.fallback }];
				if (fixed.beforeUser !== "") content.push({ type: "text", text: fixed.beforeUser });
				const instruction = withInstructionSnapshot({
					role: "user",
					id: `${INSTRUCTION_MESSAGE_ID_PREFIX}${randomUUID()}`,
					source: { kind: "dsh-switchman:session-instructions", form: "instructions" },
					content,
				}, fixed);
				messages.splice(position, 0, instruction);
			}
		}
		return { ...decision, messages };
	});
}
