/**
 * Handoff continuation (dsh-switchman, 2026-12-27).
 *
 * Watermark lines decide WHERE work changes hands, never WHETHER the task
 * finishes (host/doctrine.js §2). This layer is the mechanical half. It
 * observes `subagent/end`, parses the child's final HANDOFF block, and keeps
 * a per-parent ledger of open partial handoffs: the parent's runtime context
 * carries a [SWITCHMAN:HANDOFF] line until it dispatches the continuation —
 * a fresh subagent whose prompt is tagged `[SWITCHMAN:HANDOFF] continue-from
 * <child id>`, or a child_message to the same child — while a lineage whose
 * remaining list did not shrink for NO_PROGRESS_LIMIT consecutive
 * continuations turns into a STOP line instead. Observe-only throughout:
 * nothing here starts, resumes, or cancels a child.
 *
 * Model-facing text is English and digit-light: task counters only, never
 * context sizes — the resume verdict is phrased as "below/above its own soft
 * tier". Design: docs/requirements-and-design/2026-12-27-watermark-handoff-continuation-design.md
 */

/** Marker of a child's HANDOFF block (its final message). */
export const HANDOFF_HEADER = "[SWITCHMAN:HANDOFF]";

/** A continuation prompt opens with this tag so the host can link the lineage. */
export const CONTINUE_TAG = "[SWITCHMAN:HANDOFF] continue-from";

/** Consecutive continuations without a shrinking remaining list → STOP. */
export const NO_PROGRESS_LIMIT = 3;

/** An open reminder expires when the parent neither continues nor is interrupted. */
const PENDING_TTL_MS = 30 * 60_000;

/** A tagged dispatch that never started (rejected, retried) is forgotten. */
const TAG_TTL_MS = 5 * 60_000;

/** Bounds — the ledger lives for the process lifetime and must stay small. */
const MAX_PARENTS = 64;
const MAX_LINEAGES = 32;
const MAX_PENDING = 16;
const MAX_RENDER = 4;
const HISTORY_LEN = 8;
const MAX_TAGGED = 8;
const MAX_LINEAGE_CHILDREN = 16;

// A section label of a handoff block: on a line of its own (`remaining:`),
// optionally behind a bullet marker (`- remaining:`), or with its items
// inline (`- remaining: 1) a 2) b`) — the way children really write it.
const SECTION_RE = /^\s{0,8}(?:[-*•·]\s*)?(completed|done|key findings|findings|remaining|next steps)\s*:\s*(.*)$/i;
const BULLET_RE = /^\s{0,8}(?:[-*•·]|\d{1,3}[.)])\s+\S/;
// A numbered item (`1) …`, `2. …`) at the start of a text or after whitespace.
const NUMBERED_ITEM_RE = /(?<=^|\s)\d{1,3}[.)]\s/g;
const CONTINUE_RE = new RegExp(`\\[${HANDOFF_HEADER.slice(1, -1)}\\]\\s*continue-from\\s+([A-Za-z0-9_.:-]{4,128})`, "i");

// ---- pure helpers (exported for tests) --------------------------------------

/** Text of a subagent's final assistant message (its text blocks joined). */
export function handoffTextOf(content) {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	const parts = [];
	for (const block of content) if (block?.type === "text" && typeof block.text === "string") parts.push(block.text);
	return parts.join("\n");
}

/** Parse one HANDOFF block starting at `start`: null without a status. */
function parseHandoffBlockAt(text, start) {
	const block = text.slice(start);
	const eol = block.indexOf("\n");
	const head = eol < 0 ? block : block.slice(0, eol);
	const status = /status\s*:\s*(partial|complete)\b/i.exec(head)?.[1]?.toLowerCase();
	if (status !== "partial" && status !== "complete") return null;
	let section = null;
	let items = 0;
	let sawRemaining = false;
	const countNumbered = (str) => (str.match(NUMBERED_ITEM_RE) ?? []).length;
	const lines = (eol < 0 ? "" : block.slice(eol + 1)).split("\n");
	for (const line of lines) {
		if (/^\s*\[SWITCHMAN:/.test(line)) break;
		const match = SECTION_RE.exec(line);
		if (match) {
			section = match[1].toLowerCase();
			if (section === "remaining") {
				sawRemaining = true;
				items = countNumbered(match[2]);
			}
			continue;
		}
		if (section !== "remaining") continue;
		// Numbered items count wherever they sit — a list that starts inline
		// may continue on the next lines; a line without a number counts once.
		const numbered = countNumbered(line);
		items += numbered > 0 ? numbered : BULLET_RE.test(line) ? 1 : 0;
	}
	return { status, remaining: sawRemaining && items > 0 ? items : null };
}

/** A real HANDOFF block opens its own line — optionally behind whitespace,
 *  a markdown heading (`#`), a bullet / blockquote marker or an inline-code
 *  backtick: the ways models decorate a block. A heading-prefixed or
 *  backtick-wrapped header parsed before this rule existed, and dropping
 *  it would MISS a real handoff — the expensive direction (review
 *  2026-12-27). A header quoted mid-line is prose, not a handoff: the
 *  2026-12-27 no-fold probe quoted "(header '[SWITCHMAN:HANDOFF] status:
 *  partial' …)" while explaining the format and opened a phantom
 *  continuation duty. A numbered-list marker (`1. [SWITCHMAN:HANDOFF] …`)
 *  stays prose: the real block is taught as a top-level block. */
function headerStartsLine(text, at) {
	if (at === 0) return true;
	const lineStart = text.lastIndexOf("\n", at - 1) + 1;
	return /^[\s>+*#`-]*$/.test(text.slice(lineStart, at));
}

/** Parse the LAST parseable HANDOFF block of a final message: null when no
 *  block carries a status. `remaining` is the item count of the remaining
 *  section — numbered items (`1) …`, `2. …`) on their own lines or inline
 *  after the label, plus unnumbered bullet lines — null when the section is
 *  absent or itemizes nothing; the stall counter counts null as no progress. */
export function parseHandoff(text) {
	if (typeof text !== "string") return null;
	let at = text.lastIndexOf(HANDOFF_HEADER);
	while (at >= 0) {
		if (headerStartsLine(text, at)) {
			const parsed = parseHandoffBlockAt(text, at);
			if (parsed !== null) return parsed;
		}
		// A negative fromIndex clamps to 0, so a header at index 0 would
		// find itself forever — stop at the first character.
		if (at === 0) return null;
		at = text.lastIndexOf(HANDOFF_HEADER, at - 1);
	}
	return null;
}

/** The child id named by a continuation prompt's tag, or null. */
export function continueFromOf(prompt) {
	if (typeof prompt !== "string") return null;
	return CONTINUE_RE.exec(prompt)?.[1] ?? null;
}

/** A fresh lineage for a child's first partial handoff. */
export function newLineage(id, childId) {
	return { id, rootChildId: childId, childId, children: [childId], depth: 0, streak: 0, lastRemaining: null, history: [], stalled: false };
}

/** Fold one partial handoff into a lineage. `depth` counts handoffs; the
 *  streak counts every handoff after the first that did not SHOW a shrink —
 *  a counted remaining list smaller than the last counted one. An
 *  unitemized list cannot show one and counts as no progress, so a lineage
 *  that never itemizes cannot loop past the stall guard. The first handoff
 *  of a lineage never counts: an itemized one sets the baseline, an
 *  unitemized one leaves it unset, so the next itemized handoff cannot show
 *  a shrink and counts (conservative). A shrink clears a STOP as well — the
 *  guard targets no-progress loops, and a proven shrink is progress. The
 *  lineage stalls at NO_PROGRESS_LIMIT. `history` keeps the last sizes,
 *  `null` for an unitemized handoff. */
export function advanceLineage(lineage, handoff, childId) {
	const r = Number.isInteger(handoff?.remaining) ? handoff.remaining : null;
	const prev = lineage.lastRemaining;
	const shrink = r !== null && Number.isInteger(prev) && r < prev;
	const streak = lineage.depth === 0 ? 0 : shrink ? 0 : lineage.streak + 1;
	const children = lineage.children.includes(childId) ? lineage.children : [...lineage.children, childId];
	return {
		...lineage,
		handoff,
		childId,
		children: children.length > MAX_LINEAGE_CHILDREN ? children.slice(-MAX_LINEAGE_CHILDREN) : children,
		depth: lineage.depth + 1,
		streak,
		lastRemaining: r !== null ? r : prev,
		history: [...lineage.history, r].slice(-HISTORY_LEN),
		stalled: streak >= NO_PROGRESS_LIMIT,
	};
}

/** Continuation verdict for a child that returned a partial handoff. Fresh
 *  is the default: without a fold engine the child's context only grows;
 *  with one, resuming is allowed only when its last measured context sits
 *  at or below its own (scaled) soft tier — entering it triggers no fold. An
 *  unknown size fails open to fresh. */
export function verdictOf({ foldUnavailable = true, contextTokens = null, softTier = null } = {}) {
	if (foldUnavailable) {
		return { mode: "fresh", reason: "Resume is off the table: no fold engine is active, so the child's context only grows — dispatch fresh." };
	}
	if (!(contextTokens > 0) || !(softTier > 0)) {
		return { mode: "fresh", reason: "Dispatch fresh: the child's last context size is unknown, so resuming it might walk into a fold first." };
	}
	if (contextTokens > softTier) {
		return {
			mode: "fresh",
			reason: "Dispatch fresh: the child's last context sits above its own soft tier, so entering it again would need a fold first — more tokens than a fresh child.",
		};
	}
	return {
		mode: "resume",
		reason: "Resuming is allowed: folding is active and the child's last context sits below its own soft tier (no fold on entry), so a child_message to it usually costs less than a fresh child — a fresh subagent is equally fine.",
	};
}

function progressText(p) {
	if (p.depth <= 1) return "";
	return p.streak > 0 ? `; no progress for ${p.streak} of ${NO_PROGRESS_LIMIT} continuations` : "; progress since the previous handoff";
}

/** The open-handoff reminder for one pending item. */
export function renderOpenLine(p) {
	const itemized = Number.isInteger(p.handoff?.remaining);
	// `remaining` is never 0 (parseHandoff yields null for an empty list), so
	// the singular covers exactly the count of 1.
	const remaining = itemized ? `${p.handoff.remaining} ${p.handoff.remaining === 1 ? "item" : "items"}` : "not itemized";
	const itemize = itemized ? "" : "Its remaining list is not itemized — have the continuation child number the items of `remaining` (`remaining:` on its own line, one numbered item per line below it, or inline as `remaining: 1) … 2) …`) so progress can be counted. ";
	const errored = p.erroredChild ? `A continuation child (${p.erroredChild}) ended in error without a handoff, so nothing changed since. ` : "";
	return (
		`${HANDOFF_HEADER} child ${p.childId} returned status: partial (remaining: ${remaining}; continuations so far: ${Math.max(0, p.depth - 1)}${progressText(p)}) — its task is NOT complete. ` +
		`Dispatch the continuation now: by default a fresh subagent whose prompt opens with '${CONTINUE_TAG} ${p.childId}' and carries the handoff's completed + key findings as fixed facts and its remaining + next steps as the task. ` +
		`${p.verdict?.reason ?? ""} ${itemize}${errored}This line clears once the continuation child starts; a dispatch that is refused leaves it.`
	);
}

/** The stall STOP line for one lineage. */
export function renderStopLine(p) {
	const counted = p.history.some((n) => n !== null);
	const walk = counted && p.history.length > 1 ? p.history.slice(-(NO_PROGRESS_LIMIT + 1)).map((n) => (n === null ? "?" : n)).join(" → ") : "remaining list not itemized";
	return (
		`${HANDOFF_HEADER} STOP — child ${p.childId} came back ${p.streak} continuations in a row with a partial handoff whose remaining list never shrank (${walk}): do NOT dispatch another continuation. ` +
		`Report the stall to the user — what was done, what stays open, and why it does not move — and ask how to proceed.`
	);
}

/** Whole reminder line for one parent session: STOP lines first, then the
 *  newest open reminders; "" with nothing pending. Expired items drop here. */
export function renderContinuation(rec, now = Date.now()) {
	if (!rec) return "";
	rec.pending = rec.pending.filter((p) => now - p.at <= PENDING_TTL_MS);
	const stopped = rec.pending.filter((p) => p.stalled).slice(-MAX_RENDER);
	const open = rec.pending.filter((p) => !p.stalled).slice(-MAX_RENDER).reverse();
	return [...stopped.map(renderStopLine), ...open.map(renderOpenLine)].join("\n");
}

// ---- layer -------------------------------------------------------------------

/** Tool arguments of an execution: `ToolExecutionInput.arguments`
 *  (packages/core/tools/src/contracts.ts — the field is `arguments`, never
 *  `args`; a harness that invents its own field name passes while the live
 *  host reads nothing), object-shaped or JSON text. */
function argsOf(exec) {
	const raw = exec?.arguments;
	if (raw !== null && typeof raw === "object" && !Array.isArray(raw)) return raw;
	if (typeof raw === "string") {
		try {
			const parsed = JSON.parse(raw);
			return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
		} catch {
			return {};
		}
	}
	return {};
}

/** Mount the handoff-continuation ledger on the plugin root. deps:
 *  sessionIdOf(agent), foldUnavailableOf(), contextTokensOf(childSessionId),
 *  softTierOf(childSessionId). Every handler fails open. */
export function applyHandoffContinuation(ctx, deps = {}) {
	const sessionIdOf = deps.sessionIdOf ?? (() => null);
	const foldUnavailableOf = deps.foldUnavailableOf ?? (() => true);
	const contextTokensOf = deps.contextTokensOf ?? (() => null);
	const softTierOf = deps.softTierOf ?? (() => null);
	const log = (message) => ctx.logger?.info?.(`dsh-switchman: ${message}`);
	const fail = (what) => (error) => log(`handoff: ${what} failed open: ${error?.message ?? error}`);
	const records = new Map(); // parentSessionId -> { pending, lineages, tagged, seq, at }
	const childIndex = new Map(); // childSessionId -> { parentId, lineageId }

	const dropParent = (parentId) => {
		records.delete(parentId);
		for (const [childId, link] of childIndex) if (link.parentId === parentId) childIndex.delete(childId);
	};
	const recordOf = (parentId) => {
		let rec = records.get(parentId);
		if (rec === undefined) {
			rec = { pending: [], lineages: new Map(), tagged: [], seq: 0, at: 0 };
			records.set(parentId, rec);
			while (records.size > MAX_PARENTS) {
				let oldest;
				for (const [key, value] of records) if (key !== parentId && (oldest === undefined || value.at < records.get(oldest).at)) oldest = key;
				if (oldest === undefined) break;
				dropParent(oldest);
			}
		}
		rec.at = Date.now();
		return rec;
	};
	const closeLineage = (rec, lineage) => {
		for (const childId of lineage.children) childIndex.delete(childId);
		rec.lineages.delete(lineage.id);
		rec.pending = rec.pending.filter((p) => p.lineageId !== lineage.id);
	};
	// `MAX_LINEAGES` eviction: a stalled lineage carries a STOP line that only
	// a user turn may clear, so the oldest lineage WITHOUT one goes first;
	// when every lineage is stalled they all stay (the stall guard itself
	// bounds that case). Returns whether anything was evicted.
	const evictOldestLineage = (rec) => {
		for (const [id, lineage] of rec.lineages) {
			if (rec.pending.some((p) => p.lineageId === id && p.stalled)) continue;
			closeLineage(rec, lineage);
			return true;
		}
		return false;
	};
	// A child dropped by the `MAX_LINEAGE_CHILDREN` slice loses its index
	// entry with the list — otherwise `childIndex` grows with the parent's
	// lifetime and a `child_message` to the dropped child still links. The
	// entry is keyed by child id alone, so it is deleted only while it still
	// belongs to this parent.
	const forgetDroppedChildren = (parentId, before, after) => {
		for (const childId of before) {
			if (after.includes(childId)) continue;
			if (childIndex.get(childId)?.parentId === parentId) childIndex.delete(childId);
		}
	};
	const lineageOfChild = (rec, parentId, childId) => {
		const link = childIndex.get(childId);
		return link?.parentId === parentId ? rec.lineages.get(link.lineageId) : undefined;
	};
	const upsertPending = (rec, item) => {
		rec.pending = rec.pending.filter((p) => p.lineageId !== item.lineageId);
		rec.pending.push(item);
		// Over the cap the oldest OPEN reminder goes; a STOP line stays until
		// the user takes over. When every item is stalled they all stay — the
		// lineage bound above bounds the list.
		while (rec.pending.length > MAX_PENDING) {
			const i = rec.pending.findIndex((p) => !p.stalled);
			if (i === -1) break;
			rec.pending.splice(i, 1);
		}
	};
	// Returns the open reminders it consumed, so a delivery that fails can
	// put them back.
	const consumeLineage = (rec, lineage) => {
		// A dispatch consumes the OPEN reminder of its lineage; a stall STOP
		// line stays until the user takes over or the lineage closes — the
		// parent may dispatch again while the continuation child still runs.
		const consumed = rec.pending.filter((p) => p.lineageId === lineage.id && !p.stalled);
		rec.pending = rec.pending.filter((p) => p.lineageId !== lineage.id || p.stalled);
		return consumed;
	};
	// A `child_message` to a lineage child, keyed by the tool call: the
	// reminder is consumed only at `tools/post-execute` once the delivery
	// succeeded, so a refused delivery or a call whose post-execute never
	// runs leaves the duty in place. Bounded FIFO.
	const held = new Map();
	const hold = (callId, entry) => {
		held.set(callId, entry);
		while (held.size > MAX_PENDING) held.delete(held.keys().next().value);
	};
	// The reminder of one lineage on its latest handoff; `erroredChild` names
	// a continuation child that ended in error without a handoff.
	const openReminder = (rec, lineage, erroredChild = null) => {
		const verdict = verdictOf({
			foldUnavailable: foldUnavailableOf(),
			contextTokens: contextTokensOf(lineage.childId),
			softTier: softTierOf(lineage.childId),
		});
		upsertPending(rec, {
			lineageId: lineage.id,
			childId: lineage.childId,
			at: Date.now(),
			handoff: lineage.handoff,
			depth: lineage.depth,
			streak: lineage.streak,
			history: lineage.history,
			stalled: lineage.stalled,
			verdict,
			erroredChild,
		});
		return verdict;
	};

	ctx.on("subagent/end", (info) => {
		try {
			const parentId = info?.parentSessionId;
			const childId = info?.id;
			if (typeof parentId !== "string" || typeof childId !== "string") return;
			const handoff = parseHandoff(handoffTextOf(info.lastAssistantMessage));
			if (handoff?.status === "partial") {
				const rec = recordOf(parentId);
				let lineage = lineageOfChild(rec, parentId, childId);
				if (lineage === undefined) {
					lineage = newLineage(`${parentId.slice(0, 8)}#${++rec.seq}`, childId);
					rec.lineages.set(lineage.id, lineage);
					if (rec.lineages.size > MAX_LINEAGES) evictOldestLineage(rec);
				}
				const before = lineage.children;
				lineage = advanceLineage(lineage, handoff, childId);
				forgetDroppedChildren(parentId, before, lineage.children);
				rec.lineages.set(lineage.id, lineage);
				childIndex.set(childId, { parentId, lineageId: lineage.id });
				const verdict = openReminder(rec, lineage);
				log(
					`handoff: child ${childId} of ${parentId} returned partial (remaining ${handoff.remaining ?? "?"}, continuation ${lineage.depth - 1}, streak ${lineage.streak}, verdict ${verdict.mode}${lineage.stalled ? ", STALLED" : ""})`,
				);
				return;
			}
			// complete, or a child that simply finished without a block: the
			// lineage is done. A continuation child that errored returned
			// nothing: its facts did not change, so the reminder re-opens on
			// the last handoff — the parent must still continue.
			if (info.stopReason === "error") {
				const rec = records.get(parentId);
				const lineage = rec ? lineageOfChild(rec, parentId, childId) : undefined;
				if (rec && lineage !== undefined) openReminder(rec, lineage, childId);
				return;
			}
			const rec = records.get(parentId);
			const lineage = rec ? lineageOfChild(rec, parentId, childId) : undefined;
			if (rec && lineage !== undefined) closeLineage(rec, lineage);
		} catch (error) {
			fail("subagent/end")(error);
		}
	});

	// A started child claims the oldest tagged continuation of its parent
	// (dispatches start in order; a mismatch only mis-attributes the stall
	// counter between lineages) and takes over that lineage's open reminder.
	// `runInfo` carries no prompt, so the tag is claimed FIFO; a child
	// already linked to this parent (a cold resume — `runInfo` covers it)
	// belongs to its lineage and must not shift the queue.
	ctx.on("subagent/start", (info) => {
		try {
			const parentId = info?.parentSessionId;
			const childId = info?.id;
			if (typeof parentId !== "string" || typeof childId !== "string") return;
			const rec = records.get(parentId);
			if (rec === undefined) return;
			if (childIndex.get(childId)?.parentId === parentId) return;
			const now = Date.now();
			rec.tagged = rec.tagged.filter((t) => now - t.at <= TAG_TTL_MS);
			const tag = rec.tagged.shift();
			if (tag === undefined) return;
			const lineage = rec.lineages.get(tag.lineageId);
			if (lineage === undefined) return;
			const before = lineage.children;
			lineage.children = lineage.children.includes(childId)
				? lineage.children
				: [...lineage.children, childId].slice(-MAX_LINEAGE_CHILDREN);
			forgetDroppedChildren(parentId, before, lineage.children);
			childIndex.set(childId, { parentId, lineageId: lineage.id });
			log(`handoff: child ${childId} continues lineage ${lineage.id} (${lineage.depth})`);
			// The continuation is under way: the open reminder of the lineage
			// goes (a STOP line stays). Consuming here rather than at the
			// dispatch keeps the duty on a parent whose dispatch DSH refused
			// — a refused dispatch starts no child (manager.ts emits
			// `subagent/start` only inside a real activation).
			consumeLineage(rec, lineage);
		} catch (error) {
			fail("subagent/start")(error);
		}
	});

	// Observe the parent's dispatch: a tagged subagent/subagent_fork prompt
	// links the next started child to the named lineage (the reminder goes
	// when that child starts); a child_message to a lineage child is held by
	// its call — the reminder goes at `tools/post-execute` only when the
	// delivery succeeded.
	// `next()` runs exactly once, outside the try: a downstream handler that
	// throws synchronously must not run a second time through the fail-open
	// fallthrough.
	ctx.on("tools/pre-execute", (exec, next) => {
		// `observe:` labels the try so its early exits (`break observe`)
		// still reach the single `next()` below.
		observe: try {
			const parentId = sessionIdOf(exec?.agent);
			if (parentId === null) break observe;
			const rec = records.get(parentId);
			if (rec === undefined) break observe;
			const name = exec?.name ?? "";
			const args = argsOf(exec);
			if (name === "child_message") {
				const childId = typeof args.childId === "string" ? args.childId : null;
				const lineage = childId === null ? undefined : lineageOfChild(rec, parentId, childId);
				// Without a call id the delivery cannot be told apart at
				// post-execute: nothing is held and the reminder stays open.
				if (lineage !== undefined && exec?.callId !== undefined) hold(exec.callId, { parentId, lineageId: lineage.id });
			} else if (name === "subagent" || name === "subagent_fork") {
				const from = continueFromOf(args.prompt);
				const lineage = from === null ? undefined : lineageOfChild(rec, parentId, from);
				if (lineage !== undefined) {
					// A tagged dispatch whose child never starts must not leave
					// its tag for an unrelated child: prune by age after every
					// push and keep the queue short (the bound holds after the
					// push, so the queue never exceeds MAX_TAGGED).
					const now = Date.now();
					rec.tagged = [...rec.tagged.filter((t) => now - t.at <= TAG_TTL_MS), { lineageId: lineage.id, at: now }].slice(-MAX_TAGGED);
				}
			}
		} catch (error) {
			fail("tools/pre-execute")(error);
		}
		return next();
	});

	// A delivered `child_message` consumes the reminder of the lineage it
	// named; a failed one (`ToolExecutionFailure.error` is always set —
	// packages/core/tools/src/contracts.ts) or a call whose post-execute
	// never runs leaves it open. Consuming here rather than at the dispatch
	// means a user turn or a lineage close in between has nothing to
	// resurrect: there is no restore path.
	ctx.on("tools/post-execute", (exec, result, next) => {
		// `settle:` — the early exits still reach the single `next()` below.
		settle: try {
			const key = exec?.callId;
			const entry = key === undefined ? undefined : held.get(key);
			if (entry === undefined) break settle;
			held.delete(key);
			if (result?.error !== undefined && result?.error !== null) break settle;
			// The call id is the model's block id, not DSH's: a collision
			// across sessions must not consume another parent's reminder.
			if (sessionIdOf(exec?.agent) !== entry.parentId) break settle;
			const rec = records.get(entry.parentId);
			const lineage = rec?.lineages.get(entry.lineageId);
			if (rec !== undefined && lineage !== undefined) consumeLineage(rec, lineage);
		} catch (error) {
			fail("tools/post-execute")(error);
		}
		return next();
	});

	// A new user turn takes control: the reminders go, the lineages stay so
	// a tagged continuation still links.
	// A claimed batch carries user turns AND the settlement notices of
	// finished children (`source.kind: "subagent-settled"`, delivered right
	// after `subagent/end`). Only a user turn closes the reminders: the
	// settlement claim must not wipe the line the settlement just opened.
	// An unknown source kind keeps the reminders (the safer failure — the
	// per-item TTL bounds a stale line).
	ctx.on("agent/inbox/claimed", (payload) => {
		try {
			if (payload?.message?.source?.kind !== "user") return;
			const sessionId = sessionIdOf(payload?.agent);
			const rec = sessionId === null ? undefined : records.get(sessionId);
			if (rec !== undefined) {
				rec.pending = [];
				// The user's answer is the decision a STOP line asked for: the
				// stall guard counts afresh from it (the last counted remainder
				// stays as the baseline), so the first continuation dispatched
				// on the answer does not trip the same STOP after one child.
				for (const [id, lineage] of rec.lineages) {
					if (lineage.stalled || lineage.streak > 0) rec.lineages.set(id, { ...lineage, streak: 0, stalled: false });
				}
			}
		} catch (error) {
			fail("agent/inbox/claimed")(error);
		}
	});
	ctx.on("agent/disposed", (payload) => {
		try {
			const sessionId = sessionIdOf(payload?.agent ?? payload);
			if (sessionId !== null) dropParent(sessionId);
		} catch (error) {
			fail("agent/disposed")(error);
		}
	});

	if (typeof ctx.systemPrompt?.context !== "function") {
		log("systemPrompt.context API unavailable on this DSH host — handoff continuation line disabled");
		return;
	}
	try {
		ctx.systemPrompt.context({
			name: "switchman:handoff",
			order: 346,
			required: true,
			interpolate: false,
			text: (context) => {
				try {
					const sessionId = sessionIdOf(context?.agent);
					return sessionId === null ? "" : renderContinuation(records.get(sessionId));
				} catch {
					return "";
				}
			},
		});
	} catch (error) {
		log(`handoff context registration failed: ${error?.message ?? error}`);
	}
}
