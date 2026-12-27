/** Whether an agent's session is a subagent child (2026-12-27).
 *
 * DSH's session header carries two different facts
 * (packages/core/session/src/types.ts): `parentSession` names "the direct
 *  creator of a subagent Session, or the source of a side conversation or of
 *  a rewind child" — ordinary forks omit it, historical ordinary forks may
 *  retain a source id in it — and "presence alone does not classify a
 *  Session as a subagent; use `origin` for that distinction". `origin` is
 *  the classifier: `subagent` for a subagent child (every DSH-created child
 *  sets it — packages/subagent/subagent/src/child-agent.ts), `side` for a
 *  side conversation, `rewind` for a child that takes its source's place
 *  and "is listed and used like an ordinary Session"; absent on an ordinary
 *  session.
 *
 * Only `origin === "subagent"` reads as a child. A parent session WITHOUT an
 * origin is ambiguous (a pre-origin subagent child, or a historical ordinary
 * fork) and reads as a root — the treatment every session got before this
 * predicate existed, so no resumed old session regresses, whereas reading it
 * as a child would silence the ask gate (host/lang.js) of a real root. A
 * rewind or side session is a root here on purpose: it must keep the root
 * head, the root watermark ladder, auto-handover and the ask gate.
 *
 * Shared by context-watch.js, lang.js and vision.js — the three used to
 * carry private copies of a roots()-only probe that DSH removed upstream
 * (2026-10-23, b3d4933f39), which read EVERY session as a root. */
export function isSubagentSession(agent) {
	try {
		return agent?.session?.header?.origin === "subagent";
	} catch {
		return false;
	}
}
