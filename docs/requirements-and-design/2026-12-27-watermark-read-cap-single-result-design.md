# Watermark — Fold-Mode Read Cap as a Per-Result Cut Design

> Version: v0.1　　Date: 2026-12-27　　Related modules: `host/context-watch.js`, `client.js` (11 dictionaries), `scripts/test/watermark-handoff.test.mjs`, `scripts/test/teams-doctrine.test.mjs`
>
> Supersedes §4.5 "Fold-mode read guardrail (D5)" of `2026-12-27-watermark-handoff-continuation-design.md`.
>
> **Decided (2026-12-27, user)**:
> - **The per-turn account was a bug.** In the first, unreleased cut `wmFoldReadCapTokens` (default `20000`) was a *per-turn* budget: once the sum of one turn's `read` / `glob` / `grep` results crossed it, every later read of that turn was refused, so a long task stopped and waited for the user's next turn. The user's rule: shorten one read and keep reading in the *same* turn — a ladder, never a stop.
> - **The cap now shapes one result.** A result over the cap is cut to the cap and followed by a notice that spells out the next `offset` / `limit`; nothing is refused up front and nothing is denied later in the turn.

## 1. Requirement

With context folding on, a single huge tool result must not flood the context — but the guardrail may never end the turn or the task. Reads continue in the same turn in chunks the model steps forward itself.

## 2. Current State (before the change)

```
tools/pre-execute (read | glob | grep)                 // host/context-watch.js:1500
  └─ fold branch: entry.used += tokens; over the turn cap → deny ("read-cap: this turn's reads reached the per-turn guardrail")
tools/post-execute                                    // host/context-watch.js:1452
  └─ foldReadCapAfter: over the cap → append renderReadCapDeny, refuse the result
```

The denial text told the model to stop for this turn; a session that had spent its budget could not read a 73-token file (observed live during the 1.19.0 work).

## 3. Gaps

| # | Gap | Before | Required |
|---|---|---|---|
| G1 | Budget scope | per turn, cumulative | per result |
| G2 | Behaviour when over | deny, wait for the next turn | cut to the cap, continue now |
| G3 | What the model is told | "reached the guardrail" | the exact next `offset` / `limit` |
| G4 | `entry.used` accounting | counted a result that was then refused | the account holds what was actually kept |

## 4. Design

### 4.1 Pre-execute (G1, G2)

Both watermark middlewares now decide inside their `try` and call `next()` exactly once outside it: a `return next()` inside the `try` let the `catch` run the pipeline a second time when the downstream threw (review finding, 1.19.0). The older hard / force tier gate (`wmDenyMode === "deny"`) is wrapped in `if (foldUnavailableOf(config))` — in fold mode nothing is refused up front, and the wrapper must stay, or the gate fires inside fold mode.

### 4.2 Post-execute cut (G2, G4)

`foldReadCapAfter(exec, result, entry, tokens, next)` (`context-watch.js:1430`): when `cap > 0` and `tokens > cap` for a `read` / `glob` / `grep` result, the account is corrected to what is kept (`entry.used -= tokens - cap`), `await next()` runs first, then the first text block is truncated to the cap (`truncateReadContent(base.content, cap)`) and a second block carries `renderReadCapTruncated(cap, tokens, cap, readProgressOf(exec, content))`. After `await next()`, a downstream `block` or value replacement is handed back untouched (`untouchedDecision`: building on the tool's content again would undo that decision) and the cut builds on a downstream accept's own content under its other fields (`contentBase`); the cut runs inside a `try` that fails open — on a throw the whole result reaches the model and `entry.used` takes the cut part back. Results under the cap pass through untouched; `bash` is counted, never cut.

### 4.3 The next-step notice (G3)

`readProgressOf(exec, content)` (`context-watch.js:669`) reads the last line number of the numbered output (`/^\s*(\d{1,7})[:\t→│|]/`) and returns `{ next: last, limit: max(20, floor(lines × 0.9)) }` — `next` is the *last* line shown, not the one after it, because that line may have been cut in half and must be read whole. `requestedOffsetOf(exec)` reads the request's `offset` (object or JSON text, `exec.arguments`; a call naming none — or anything but a positive integer — starts at line 1 and reads as 1, so the advice can never send the model back to line 1 of a result it already has); when the first line alone fills the cut, `last` equals that offset and the function returns `null` — an offset suggestion would send the model back to the line it just read, so the notice falls back to smaller reads. `truncateReadContent` never ends on a lone high surrogate: the cut drops one more code unit when `slice` would split a pair. `renderReadCapTruncated` (`context-watch.js:685`) renders:

```
[SWITCHMAN:WATERMARK] read-cap: this one read is over the per-read guardrail (cap N tokens), so the result above keeps its first K of its T tokens.
Go on reading in this same turn, in chunks that fit: read with offset X and limit Y, step the offset forward by the lines each chunk shows, and stop at the end of the file — never re-read the same range.
Folding runs between steps: the cap shapes one result, never the turn or the task.
```

Without a line-number column (grep / glob) the middle line asks for a narrower pattern, path or `include` filter, or ranged reads of the file. `renderReadCapDeny` is removed. `PROTOCOL_ROOT_TEXT` and `PROTOCOL_SUB_FOLD_TEXT` say the same in the heads: "a read-cap line says one read was over the per-read guardrail and was cut — go on reading in this same turn with the smaller reads the line spells out …, never re-reading the same range".

### 4.4 Cache and text invariants

The two heads changed once (2026-12-27); a plugin upgrade is a sanctioned prefix invalidation (cache-safe design §4.1). The heads stay digit-free; numbers are allowed on `[SWITCHMAN:WATERMARK]` tail lines only as before.

### 4.5 Settings

`wmFoldReadCapTokens` keeps its name and default; the 11 dictionaries' `wmFoldReadCapLabel` / `wmFoldReadCapHelp` now describe a per-read cut that never denies ("Trim-mode per-read cap").

## 5. Data Sources

Estimated tokens of one result (`tokens`), the cap from settings, the line numbers of the result text. Nothing is stored.

## 6. Impact and Risks

- **One turn can now spend more than the cap in total** — by design; the fold engine manages the context between steps.
- **Line-number heuristic** — a file whose content lines start with `NNN:` would be read as numbered output; the consequence is only a slightly off `offset` suggestion, and the model re-reads the last shown line rather than skipping one.
- **Older host still running** — a live DSH keeps the old `context-watch` until restart; the fix is in the bundle, not in the running process.

## 7. Open Questions

None.

## 8. Landing Overview

- `host/context-watch.js` — next-once middlewares (decision in the `try`, `next()` outside), the fold-mode wrapper around the tier gate, `foldReadCapAfter` rewrite, `readProgressOf` with the requested-offset guard, surrogate-safe `truncateReadContent`, `renderReadCapTruncated`, heads.
- `client.js` — `wmFoldReadCapLabel` / `wmFoldReadCapHelp` × 11 dictionaries.
- Tests — `watermark-handoff.test.mjs` (single-result cut, same-turn pass-through, no denial: a 3000-line numbered text cuts to 70,000 characters and suggests `offset 1795 and limit 1615`; review fixes: the cut never splits a surrogate pair, a first line that fills the cut gets no offset advice, both middlewares run the pipeline exactly once, the legacy gate still denies without a fold engine; re-review: an omitted offset reads as line 1, a cut step that throws fails open, a downstream block or value replacement is handed back untouched and a downstream content replacement is what gets cut), `teams-doctrine.test.mjs:484` head text.

## 9. Addendum — default lowered to 8000 (2026-12-27)

- **Observed live on the installed DSH (0.4.0-rc.1)**: the host `read` tool caps one result near 15k tokens on its own — a full read of `client.js` measured 14,749 tokens and its second chunk 15,332 tokens, both ending in the host's "Output capped" line with no `read-cap` line from this plugin. The 20000 default therefore never fired for `read`; the fold-mode live verification recorded it as a non-trigger (`.dsh-switchman/live-verify-fold-2026-12-27.md`, F1).
- **Decision**: the default becomes 8000 (`WM_FOLD_READ_CAP_TOKENS` in `host/context-watch.js`, `.default(8000)` in `host/config.js`, `def: 8000` in `host/routes.js` and `client.js`, the 11 `wmFoldReadCapHelp` dictionaries). At 8000 the same read is cut by the plugin: the 15,359-token result keeps its first 8000 tokens and the notice reads `read with offset 659 and limit 593`.
- **Why 8000 and not a value just under the host cap**: the protected tail is counted in messages (`trimProtectedTail`, default 6), so every large result is an un-foldable floor of roughly cap × 6 — about 48k tokens at 8000, against about 90k at 20000 had the host cap not intervened. Only `read` / `glob` / `grep` results are cut, each with its next `offset` / `limit`, and an explicit user setting keeps winning. The cost is about 1.5× more chunks for a long file (8000 tokens is about 650 lines of code, fewer for CJK-dense text).
- **Effect on the tests named in §8**: the 3000-line numbered fixture (38 characters per line) now cuts to 28,000 characters and suggests `offset 718 and limit 646`; a downstream content replacement of 77,000 characters keeps 28,000. The explicit-cap cases (`renderReadCapTruncated(100, 5000, 20000, …)`) are unchanged — they pass the cap as an argument and never read the default.
- **Not changed**: the settings bounds (1000 … 10,000,000), the field name, and the `CHANGELOG` 1.19.0 entry (that release shipped 20000; the new default is recorded under Unreleased).
