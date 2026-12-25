/** Stable identity reserved for switchman's user-layer session instruction. */
export const INSTRUCTION_MESSAGE_ID_PREFIX = "switchman_instruction_";

/** Treat a reserved user-message identity as protected regardless of content. */
export function isInstructionMessage(message) {
	return message?.role === "user"
		&& typeof message.id === "string"
		&& message.id.startsWith(INSTRUCTION_MESSAGE_ID_PREFIX);
}

export function isMeaningfulUserMessage(message) {
	return message?.role === "user" && Array.isArray(message.content)
		&& message.content.some((block) => block?.type !== "text" || (typeof block.text === "string" && block.text.trim() !== ""));
}

export function isUserTaskMessage(message) {
	return isMeaningfulUserMessage(message)
		&& message.source?.kind !== "runtime-context"
		&& message.source?.kind !== "compact-checkpoint"
		&& (message.source?.kind === "user" || message.source?.form !== "snapshot")
		&& !(typeof message.id === "string" && ["acp_summary_", "trim_nudge_", "trim_retired_nudge_"].some((prefix) => message.id.startsWith(prefix)))
		&& !isInstructionMessage(message);
}

export function hasOwnUserTask(events, inheritedEventCount) {
	const inherited = Number.isSafeInteger(inheritedEventCount) && inheritedEventCount >= 0 ? inheritedEventCount : 0;
	return events.some((event, index) => (Number.isSafeInteger(event?.seq) ? event.seq : index) >= inherited
		&& event?.type === "user/message" && isUserTaskMessage(event.data));
}
