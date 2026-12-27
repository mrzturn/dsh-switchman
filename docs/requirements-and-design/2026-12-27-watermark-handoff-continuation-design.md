# Watermark — Handoff Continuation Design

> Version: v0.3　　Date: 2026-12-27　　Related modules: `host/context-watch.js`, `host/handoff-continuation.js`, `host/doctrine.js`, `host/config.js`, `host/routes.js`, `client.js`
>
> **Decided (2026-12-27, user)**:
> - **Fold mode keeps a per-turn read guardrail** — new setting `wmFoldReadCapTokens` (default 20000), with all 11 dictionaries and tests; folding manages the context, the cap only bounds one turn.
> - **Stall guard** — after 3 consecutive continuations whose `remaining` list does not shrink, the layer stops and asks the user instead of dispatching again.
> - **Mechanical hardening lands in the same change** — ledger bounds, TTLs, fail-open on every path, the `parseHandoff` position-0 loop fix.
> - **Continuation dispatch is a fresh subagent by default** — `child_message` resume only while folding is active AND the child's last context is at or below its soft tier.
> - **Handoff lines may carry numbers** (below, §4.6): the no-numbers rule governs `[SWITCHMAN:WATERMARK]` lines only.

## 1. Requirement

A watermark (context-pressure) line decides **where** work changes hands, never **whether** the task is finished. Before this change a subagent that wound down at its watermark returned a partial report, and the parent session treated that return as the end of the task: it did not dispatch a continuation and declared the work complete.

Core capabilities delivered:

- **Handoff block contract** — a child's final message may end with a `[SWITCHMAN:HANDOFF]` block (`status`, `completed`, `key findings`, `remaining`, `next steps`); `status: partial` means "not done".
- **Continuation ledger** — the plugin root tracks open handoffs per parent session and renders a runtime line that tells the parent exactly what to dispatch next, names the tag to open the continuation with, and states a fresh-vs-resume verdict.
- **Stall guard** — three continuations without a shrinking `remaining` list turn the reminder into a STOP line that a dispatch does not clear.
- **Fold-mode read guardrail** — one turn's `read` / `glob` / `grep` volume is capped; an overshooting result is cut to the remaining room, further reads are refused until the next turn.
- **Doctrine** — §2 gains "Handoff is not completion" and "Continuation dispatch"; a child that returned a partial handoff is not a dead session.

## 2. Current State (before the change)

### 2.1 Call chains

```
subagent ends at its watermark
  subagent/end (info.parentSessionId, info.id, info.lastAssistantMessage)
    └─ [before] no listener: the parent's next step sees only the child's text
    └─ [after]  applyHandoffContinuation  host/handoff-continuation.js:286
         ├─ parseHandoff(handoffTextOf(lastAssistantMessage))   :88 / :49
         ├─ lineageOfChild / newLineage / advanceLineage         :248 / :109 / :117
         ├─ openReminder → verdictOf                            :265 / :140
         └─ rec.pending → tail context "switchman:handoff" (order 346)  renderContinuation :186

parent dispatches the continuation
  tools/pre-execute (exec.agent, exec.name, exec.args)
    └─ handoff-continuation.js:354  name subagent | subagent_fork → continueFromOf(args.prompt) :103
         └─ lineageOfChild → consumeLineage (keeps a stalled STOP)  :257
    └─ context-watch.js:1472  fold-mode read cap: turnUsed >= cap → { kind: "deny" }
  subagent/start  handoff-continuation.js:330  a tagged prompt claims the lineage (log "continues lineage")

one turn's reads
  tools/post-execute  context-watch.js:1420  foldReadCapAfter: cut to the remaining room, entry.used -= over
  agent/inbox/claimed context-watch.js:1508  state.readUsed.delete(sessionId) — a fresh accounting turn
```

### 2.2 Existing logic

| Block | Trigger | Logic | Effect on this requirement |
|---|---|---|---|
| `renderSubWatermark(level)` (`host/context-watch.js:613`) | subagent tail render | Only `force` demanded a HANDOFF block; `hard` said "start wrapping up now" | ❌ Rewritten: hard/force speak of a change of hands; hard demands the block too |
| `maybeAutoHandover` (`host/context-watch.js:1273`) | force tier | `if (!isRoot(ctx, agent)) return;` — root sessions only | ✅ Kept: a child has no handover; the HANDOFF block is its handover |
| Doctrine §2 (`host/doctrine.js:53`) | static text | "never resurrect dead sessions" only; no duty to continue | ❌ Two clauses added (`:56`, `:57`) |
| Fold switch | `foldUnavailableOf(config)` | Chose the head text, `wmNoFoldTiers`, `NO_FOLD_VALVE`; the gates were identical in both modes | ❌ Soft/hard lines now silent in fold mode; the read cap replaces the tier gate |
| `accountRead` / `turnUsed` (`:845` / `:862`) | every gated read | Per-session turn account with a 15 min idle reset (`IDLE_RESET_MS`, `:74`) | ✅ Reused as the cap's account |

### 2.3 Reference implementations

- `host/project-folders/access.js` `argsOf` — string args JSON-parsed, a non-record reads as `{}`; the same shape is used in `handoff-continuation.js:197`.
- `host/memory/recall.js` tail context — `registerTailContext` with a synchronous provider; the handoff tail follows it (order 346, after `switchman:project-folders-live` 344 and `switchman:memory-index` 345).
- `host/intent.js` `ceil(wmForceTokens / 0.8)` compaction floor — deliberately untouched: the child's force line must stay ahead of host compaction.

### 2.4 Surfaces

| Concern | State before | Effect |
|---|---|---|
| Per-turn read cap in fold mode | absent | ❌ New setting + gate + strings |
| Handoff ledger | absent | ❌ New module |
| `switchman:handoff` context | absent | ❌ New tail context (order 346) |

## 3. Gaps

| # | Gap | Before | Required |
|---|---|---|---|
| D1 | Partial return | Parent free to stop; watermark copy invited "produce the final answer" | A partial handoff is a change of hands; the parent dispatches a continuation until `complete` or the user stops it |
| D2 | What to dispatch next | Nothing told the parent which child / facts / remainder | A runtime line names the child id, the tag, the verdict and the progress count |
| D3 | Endless continuation | — | 3 continuations without shrink → STOP, ask the user |
| D4 | Failed continuation | An errored child could be mistaken for "nothing pending" | The reminder re-opens on the last handoff with an `erroredChild` note |
| D5 | Fold-mode read volume | Tier gate only; soft/hard noise in a mode that manages context | Silent tiers + hard per-turn cap (`read`/`glob`/`grep`), `bash` counted not cut |
| D6 | Unbounded state | — | Every Map bounded; TTLs on pending items and tags; fail-open |

## 4. Design

### 4.1 Handoff block and parser (D1, D6)

`parseHandoff(text)` (`host/handoff-continuation.js:88`) takes the **last** parsable block: the header `[SWITCHMAN:HANDOFF]` at line start, sections matched by `SECTION_RE` (`:42`), bullets by `BULLET_RE` (`:43`); a block ends at the next `[SWITCHMAN:` line. It returns `{ status, remaining }` — `remaining` is `null` when the section is missing or has no bullets, which the stall guard treats as neutral.

> ⚠️ The header search uses `text.lastIndexOf(HANDOFF_HEADER, at - 1)`. With the header at position 0 and no status, a negative `fromIndex` clamps to 0 and the scan never advances — a synchronous infinite loop (found by the new test file, fixed by `if (at === 0) return null;` before the search). Any future change to the scanner must keep a test with the header at position 0.

### 4.2 Ledger and lineage (D2, D4)

`applyHandoffContinuation(ctx, deps)` (`:217`) keeps per parent: `lineages` (≤ `MAX_LINEAGES` 32), `pending` (≤ `MAX_PENDING` 16 plus any STOP lines), `tagged` (a tag lives `TAG_TTL_MS` 5 min; the queue holds at most `MAX_TAGGED` 8), across ≤ `MAX_PARENTS` 64 parents; `childIndex` maps a child id → `{ parentId, lineageId }` and is scoped by the parent on lookup (`lineageOfChild`, `:274`), so the same child id under another parent does not link.

- `advanceLineage` (`:119`): `r >= prev` → `streak + 1`; shrink → `0`; `null` neutral. `handoff` is kept for re-opening; the child list keeps the last `MAX_LINEAGE_CHILDREN` 16, and a dropped child loses its `childIndex` entry with the list (`forgetDroppedChildren`, `:268`, deleting only an entry that still belongs to the parent) — the index is bounded by the same cap.
- `subagent/end` (`:319`): `partial` → open a reminder; `complete`, no block, or `stopReason: "error"` → the lineage closes, **except** an errored *continuation* child, which re-opens the reminder on the last handoff with `erroredChild` set (its facts did not change).
- `tools/pre-execute` (`:393`): `subagent` / `subagent_fork` with `[SWITCHMAN:HANDOFF] continue-from <id>` (`CONTINUE_RE`, `:46`, id floor 4 characters) or `child_message` to a linked child consumes the OPEN reminder; `consumeLineage` (`:290`) keeps a stalled item — a disobedient dispatch must not clear the STOP. A tagged dispatch queues `{ lineageId, at }`; the queue is pruned by age **after** every push and cut to the last `MAX_TAGGED` 8, so a tag whose child never starts cannot outlive its window and cannot be claimed by a child of an unrelated dispatch.
- `agent/inbox/claimed` (`:432`): a claimed **user** message (`source.kind === "user"`) starts a new turn — the reminders go, the lineages stay linkable. The settlement claim is ignored: DSH queues the child's result into the parent's inbox (`notifySettlement`, `subagent/subagent/src/manager.ts`) *before* `subagent/end` is emitted, and the parent's next step claims it as `source.kind: "subagent-settled"` — that claim must not wipe the reminder the settlement just opened (found by the independent review; the first version cleared on every claim). An unknown source kind keeps the reminders — the safer failure, since `PENDING_TTL_MS` bounds a stale line. `agent/disposed` (`:442`): the parent's record is dropped.
- Bounds under pressure: over `MAX_PENDING`, `upsertPending` (`:278`) removes the oldest **open** reminder and every STOP line stays; over `MAX_LINEAGES`, `evictOldestLineage` (`:255`) removes the oldest lineage **without** a STOP line. A STOP line therefore ends only by a user turn or by its own lineage completing — never by a younger sibling crowding it out (second review round). The one exception is `MAX_PARENTS`: it drops whole parent records, so a parent's STOP line can go at 64 live parents (accepted).
- `renderContinuation` (`:189`): STOP lines first, expired items dropped (`PENDING_TTL_MS` 30 min), at most `MAX_RENDER` 4 lines.

### 4.3 Stall guard (D3)

`streak >= NO_PROGRESS_LIMIT` (3) marks the lineage `stalled`; `renderStopLine` (`:176`) states the history (`2 → 2 → 2 → 2`) and "do NOT dispatch another continuation". Only a user turn or a closing report clears it.

### 4.4 Fresh vs resume verdict (D1)

`verdictOf({ foldUnavailable, contextTokens, softTier })` (`:140`): `resume` only when a fold engine is active **and** the child's last prompt tokens (sample age ≤ `RESUME_SAMPLE_MAX_AGE_MS` 1 h, `context-watch.js:658`) are at or below its soft tier; otherwise `fresh` with the reason. The verdict is advice in the runtime line — the parent dispatches; the layer never dispatches on its own.

### 4.5 Fold-mode read guardrail (D5)

> **Superseded on 2026-12-27 (1.20.0)**: the per-turn account described here was a bug in practice — once a turn's reads crossed the cap, every later read of the turn was refused and the task waited for the user's next turn. The cap is now a per-result cut with the next `offset` / `limit` in the notice; see `2026-12-27-watermark-read-cap-single-result-design.md`.

- `tools/post-execute` (`context-watch.js:1420`, `foldReadCapAfter`): tokens estimated at `TOKENS_PER_CHAR = 1/3.5`; an overshoot is cut to the remaining room (`truncateReadContent`, `:676`), a second content block explains the cut (`renderReadCapTruncated`, `:660`), and only the kept part is accounted (`entry.used -= over`).
- `tools/pre-execute` (`:1472`): `turnUsed >= cap` → `{ kind: "deny", reason: renderReadCapDeny }` — independent of `wmDenyMode`; `bash` is counted but never cut. Reset: `agent/inbox/claimed` deletes the account (`:1508`); idle 15 min reads as zero.
- Non-fold mode keeps the tier gate and `wmReadBudgetTokens`.

### 4.6 Prompt-cache and text invariants

- `switchman:doctrine` stays byte-stable static text (the cache-safe design §4.1); the two new clauses are static. `PROTOCOL_SUB_FOLD_TEXT` / `PROTOCOL_SUB_TEXT` (`context-watch.js:505` / `:511`) are byte-stable per config, chosen by `subProtocolText(config)` (`:518`) through the same `foldUnavailableOf` predicate as the root heads.
- The **no-numbers rule applies to `[SWITCHMAN:WATERMARK]` lines only**. `[SWITCHMAN:HANDOFF]` lines are allowed to carry the remaining count, the streak and the history because they are addressed to the parent's decision, not to the model's self-estimation of context; they are rendered by a separate tail context (order 346) so the watermark tail channel stays number-free (`cache-stability` test pins the entry).
- **One-time cache miss**: the doctrine text and the new tail context change the prompt prefix once at upgrade (a sanctioned prefix invalidation, cache-safe design §4.1); every session's first request after the upgrade re-reads the prefix.

### 4.7 Settings parity (D5)

`wmFoldReadCapTokens` (`host/config.js`, `z.number().min(1000).max(10000000).default(20000).volatile()`) appears in `host/routes.js` `WM_BOUNDED_NUMBER_FIELDS`, `client.js` `WM_NUMBER_FIELDS` / `WM_ROW_KEYS`, and the strings `wmFoldReadCapLabel` / `wmFoldReadCapHelp` in all 11 dictionaries; pinned by `scripts/test/settings-fields-parity.test.mjs` and `ladder-config.test.mjs`.

## 5. Data Sources

1. **[Decided] Handoff text** — `info.lastAssistantMessage` text blocks joined (`handoffTextOf`, `:51`); the last parsable block wins.
2. **[Decided] Parent id** — `info.parentSessionId` on `subagent/*`; `deps.sessionIdOf(exec.agent)` on tool executions; both are session header ids.
3. **[Decided] Child id** — `info.id`; the tag must name it exactly (4–128 chars of `[A-Za-z0-9_.:-]`).
4. **[Decided] Id domain** — one domain. `subagent/start` and `subagent/end` both spread `runInfo(activation)` (`subagent/subagent/src/manager.ts`: `id: activation.childId`, a `SessionId`), and the child agent is created with `sessionId: childId` — the same header id `sessionIdOf(agent)` yields for it. `parentSessionId` is `activation.ancestors.at(-1)`, the direct parent.
5. **[Decided] `agent/disposed` payload** — `{ agent }`: `AgentEventDispatch.emit` (`core/agent/src/dispatch.ts`) injects `agent` into every payload, so `payload?.agent` is the live path and the bare-payload read stays as a fail-open fallback. The same holds for `agent/inbox/claimed` (`core/agent-loop/src/inbox.ts` emits `{ message, turn }` per claimed message; the dispatch adds `agent`).

## 6. Impact and Risks

| Risk | Description | Mitigation |
|---|---|---|
| Reminder never seen | The tail context is appended after the tool result; a parent that ends its turn without another step never reads it | The doctrine clause makes an open partial handoff a non-completion; `agent/inbox/claimed` keeps the lineage so the next user turn can still continue |
| Disobedient dispatch | The parent dispatches despite STOP | `consumeLineage` keeps the stalled item; the dispatch still passes (the layer never blocks a tool) |
| State growth | Many parents / children | `MAX_PARENTS`, `MAX_LINEAGES`, `MAX_LINEAGE_CHILDREN`, `MAX_PENDING`, `MAX_TAGGED`, `MAX_RENDER`, `TAG_TTL_MS`, `PENDING_TTL_MS`; `agent/disposed` drops the record; eviction under these caps never removes a STOP line (`MAX_PARENTS` drops whole records — accepted) |
| Handler fault | Any throw inside a listener | Every listener wraps in try/catch and fails open (`fail(...)` logs); `tools/pre-execute` always calls `next()` exactly once |
| Cap hides a needed read | The cut part of an oversized result is gone for the turn | The second content block states the cut so the model narrows the read; `bash` is never cut; a new turn resets the account |
| Child id reuse across parents | The same `id` under two parents | `lineageOfChild` checks `link.parentId === parentId`; a foreign parent never links |
| Settlement claim wipes the reminder | The parent's step that delivers a child's result claims the settlement notice, which looks like a new turn | Only `source.kind === "user"` clears; pinned by a test that emits the claim right after `subagent/end` |
| Tag claimed by an unrelated child | The child id is unknown at `tools/pre-execute`, so tags are matched FIFO by parent | Accepted limit: only the next child the parent starts within 5 min can claim a tag, and only the 8 most recent tags exist |
| One-time cache miss | Prefix changes at upgrade | Sanctioned; declared in CHANGELOG |

## 7. Open Questions

1. **[Decided] Guardrail in fold mode** — kept, as a new setting (default 20000).
2. **[Decided] Stall guard** — 3 continuations without shrink → ask the user.
3. **[Decided] Continuation channel** — fresh subagent by default; `child_message` only when folding is active and the child's context is at or below its soft tier.
4. **[Decided] Numbers on handoff lines** — allowed; the watermark channel stays number-free.
5. **[Decided] Id domain of `info.id`** — see §5 item 4 (verified in the DSH source).
6. **[Decided] `agent/disposed` payload shape** — see §5 item 5 (verified in the DSH source).
7. **[Pending] Fold coverage of a single child session** — unverified that the trim layer folds an individual child session; the child's force line (HANDOFF block) remains the backstop.

## 8. Landing Overview

```
index.js → applyContextWatch (host/context-watch.js)
  ├─ systemPrompt heads: switchman:watermark (root) / sub protocol (subProtocolText)
  ├─ tools/post-execute → foldReadCapAfter (cut + account)
  ├─ tools/pre-execute  → fold cap deny | tier gate
  ├─ agent/inbox/claimed → turn reset
  └─ applyHandoffContinuation (host/handoff-continuation.js:939 wiring)
       ├─ subagent/end | subagent/start | tools/pre-execute | agent/inbox/claimed | agent/disposed
       └─ tail context switchman:handoff (order 346)
host/doctrine.js §2  — two new clauses (static)
host/config.js / host/routes.js / client.js — wmFoldReadCapTokens + 11-dictionary strings
```

Files:

- `host/handoff-continuation.js` (new) — parser, lineage, ledger, runtime line.
- `host/context-watch.js` — fold-mode silence, change-of-hands copy, sub heads, read guardrail, wiring.
- `host/doctrine.js` — §2 clauses.
- `host/config.js`, `host/routes.js`, `client.js` — setting and strings.
- `scripts/test/watermark-handoff.test.mjs` (new) — parser, lineage, verdict, rendering, ledger harness, read guardrail, doctrine pins.
- `scripts/test/{cache-stability,context-watch-dynamic,ladder-config,no-fold-tiers,teams-doctrine}.test.mjs` — golden updates.

## Appendix A: Quick Reference

| Content | Location |
|---|---|
| Header / tag / limit / TTLs / caps | `host/handoff-continuation.js:21-42` (`MAX_TAGGED` 8, `MAX_LINEAGE_CHILDREN` 16 at `:41-42`) |
| Block regexes | `host/handoff-continuation.js:44-46` (`SECTION_RE`, `BULLET_RE`, `CONTINUE_RE`) |
| Parser | `host/handoff-continuation.js:90` (`parseHandoff`), `:51` (`handoffTextOf`) |
| Lineage | `:111` (`newLineage`), `:119` (`advanceLineage`), `:274` (`lineageOfChild`), `:290` (`consumeLineage`), `:298` (`openReminder`), `:255` (`evictOldestLineage`), `:268` (`forgetDroppedChildren`), `:278` (`upsertPending`) |
| Verdict / rendering | `:143` (`verdictOf`), `:168`–`:189` (`renderOpenLine`, `renderStopLine`, `renderContinuation`) |
| Listeners | `:319` (`subagent/end`), `:365` (`subagent/start`), `:393` (`tools/pre-execute`), `:432` (`agent/inbox/claimed`), `:442` (`agent/disposed`) |
| Sub heads / watermark copy | `host/context-watch.js:505-518`, `:613` (`renderSubWatermark`) |
| Read cap | `:654` (`WM_FOLD_READ_CAP_TOKENS`), `:660-685` (render + truncate), `:1420` (post), `:1472-1486` (pre), `:1508` (reset) |
| Wiring | `host/context-watch.js:939` (`applyHandoffContinuation`) |
| Doctrine | `host/doctrine.js:53`, `:56`, `:57` |
| Tests | `scripts/test/watermark-handoff.test.mjs` (23 cases, the subagent force line included); golden pins in `cache-stability` (order 346), `ladder-config` (`wmFoldReadCapTokens: 20000`) |

## Post-review amendments (2026-12-27, third in-session pass)

All four are [Decided]; each closes a path found by re-reading the ledger against R3.

- **Unitemized `remaining` counts as no progress.** R3 says "three consecutive continuations without the remainder shrinking"; the first implementation compared counted lists only, so a lineage whose children never itemized `remaining` could loop forever — the failure the guard exists for. `advanceLineage` now grows the streak on every handoff after the first that does not SHOW a shrink (`shrink = r !== null && Number.isInteger(prev) && r < prev`); the first handoff only sets the baseline (`depth === 0` → streak 0). `history` records `null` for an unitemized handoff, `renderStopLine` prints it as `?`, and the open line asks the continuation child to itemize `remaining`.
- **A user turn re-arms the guard.** Clearing the reminders alone left `stalled` / `streak` in place, so the first no-shrink handoff after the user's answer tripped the same STOP again — after one child instead of three. The user-turn branch (`source.kind === "user"`) now resets every lineage to `streak: 0, stalled: false`, keeping `lastRemaining` as the baseline.
- **A tagged dispatch is consumed when the child STARTS.** Consuming at `tools/pre-execute` lost the reminder when DSH refused the dispatch (an explicit route not allowed by the subagent model selection → `SubagentError` as a tool error; no `subagent/start` — `packages/subagent/subagent/src/manager.ts` emits it only inside a real activation). Pre-execute now only queues the tag; the `subagent/start` handler links the child and consumes the OPEN reminder.
- **A `child_message` consumes only once delivered.** `child_message` has no observable start, so pre-execute only records the call (`held`: `{ parentId, lineageId }` keyed by `exec.callId`, bounded FIFO `MAX_PENDING`); the `tools/post-execute` handler consumes the OPEN reminder when `result.error` is unset (`ToolExecutionFailure.error` is always set — `packages/core/tools/src/contracts.ts`). A refused delivery, a call without a `callId`, and a call whose post-execute never runs all leave the reminder open — there is no restore path, so a user turn or a lineage close during the call has nothing to resurrect. A call id from another session is dropped (the id is the model's block id, not DSH's). Supersedes the hold-and-restore design of the first cut, which could re-open a superseded or closed lineage.
- **Only an unknown child claims a queued tag.** `subagent/start` returns early for a child already linked to this parent (`childIndex.get(childId)?.parentId === parentId`): a linked child that starts again — a cold resume, which `runInfo` covers — belongs to its lineage and must not shift the FIFO queue onto the wrong lineage. `runInfo` carries no prompt, so an exact tag match is impossible.
- **`next()` exactly once.** Both tool middlewares call `next()` once, outside the `try`; their early exits are `break` on a labeled block (`observe:` / `settle:`). A `return` inside the `try` skipped `next()` and broke the tool chain (caught by the read-guardrail tests); a `next()` inside it ran twice when a downstream handler threw synchronously.
- **Stall-rule notes.** A first handoff that is unitemized leaves the baseline unset, so the next itemized handoff counts as no progress (conservative). A proven shrink clears a STOP without a user turn — the guard targets no-progress loops, and a shrink is the progress it asks for.

Tests: 32 in `scripts/test/watermark-handoff.test.mjs` — the parser on live handoff shapes (a labelled bullet, inline numbered items, mixed, `none` to null) and the `ToolExecutionInput.arguments` contract (a call carrying `args` tags nothing), unitemized stall (pure and rendered), user-turn re-arm, start-time consumption, a `child_message` consumed only once delivered; after the delta review: a linked child claims no tag, a user turn and a closed lineage during a `child_message` call resurrect nothing, `next()` once under a throwing downstream (both middlewares), no `callId` leaves the reminder open, and TAG_TTL expiry.

## Live smoke on DSH 0.4.0-rc.1 (2026-12-27) — two defects, fixed before release

The unit harness of the first cut was written from the implementation's own reading of the events, so it passed while the live host linked no continuation at all. A real smoke on the installed 0.4.0-rc.1 (two children dispatched from a live session) found both defects — the lesson of the 1.18.0 project-folders reply shape again: derive fixtures from the DSH source, never from the code under test.

- **The dispatch prompt is `ToolExecutionInput.arguments`, not `args`.** `packages/core/tools/src/contracts.ts` (`ToolExecutionInput`: `callId`, `name`, `arguments`, `agent`) has no `args` field; `host/handoff-continuation.js` `argsOf` read one, so every live `subagent` call queued no tag, the continuation child's `subagent/start` found nothing to claim, and its completing handoff could not close a lineage it was never linked to — the OPEN line stayed with "continuations so far: 0". Fix: `argsOf` reads `arguments` only (no speculative fallback — a second name would hide the contract again); the harness builds its executions with the contract's field names, and a test pins both directions (a call that carries `args` tags nothing).
- **Children do not write a bare `remaining:` line.** The first live child wrote every section as one inline bullet — `- remaining: 1) smoke step 2 …` — which the strict parser (a bare label line, bullets below) read as unitemized, i.e. as no progress: three such handoffs would have raised a false STOP. Fix: a label may sit behind a bullet marker or carry its items inline (`SECTION_RE`); numbered items (`1) …`, `2. …`) count wherever they sit (`NUMBERED_ITEM_RE`, a lookbehind so adjacent items do not consume each other's separator), an unnumbered bullet line counts once, a list that starts inline continues on the next lines, and items are counted rather than by their highest number (a continuation may keep the earlier numbering: `3) c 4) d` is two items). The runtime nudge now names the format. The doctrine's HANDOFF format stays unchanged (byte-stable); the parser and the nudge carry the leniency.

Not verified by the smoke: `child_message` as a continuation route (no live run; its tool implementation was not found in the DSH clone) — the hold/consume path is covered by the ledger harness only. Accepted: a numbered reference inside an item ("see step 2) in the plan") counts as an item, so the count errs toward "itemized".

**Re-smoke after the fix (same host, plugin reloaded).** Child A returned `- remaining: 1) … 2) …` and the line read `remaining: 2 items`. Child B was dispatched fresh with the tag as the first line of its prompt: the OPEN line vanished while B was still running (consumed at `subagent/start`), and B's partial handoff rendered `remaining: 1 item; continuations so far: 1; progress since the previous handoff` — the tag was read, the lineage linked and the 2 → 1 shrink judged. Child C returned `status: complete` and no line remained: the lineage closed. (The live line showed `1 items`; the singular is pinned by a render test since.)
