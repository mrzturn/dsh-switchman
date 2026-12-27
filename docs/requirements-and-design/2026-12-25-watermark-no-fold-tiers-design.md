# Watermark: no-fold tier derivation — design

> Version: v1.0　　Date: 2026-12-25　　Status: implemented
> Related modules: `host/context-watch.js` (★ change), `host/config.js` (★ change), `host/routes.js` (★ change), `client.js` (★ change), `cordis.patch.yml` (★ change), `host/constraints.js` (consumer, no change), `host/intent.js` (deliberately unchanged), `host/context-trim/index.js` (deliberately unchanged), `scripts/test/no-fold-tiers.test.mjs` (NEW)
>
> **Confirmed decisions (2026-12-25, user-approved)**:
> - **One ladder, regime-selected input.** No second set of tier values. The user keeps three numbers (`wmSoftTokens` / `wmHardTokens` / `wmForceTokens`); without a fold engine they are derived by three rules, with a fold engine nothing changes.
> - **The three rules.** `force' = 0.9 x F`; `hard' = min(H, force' / 2)`; the soft line becomes `min(S, baseline + 20k)` instead of `max(S, baseline + 20k)`. The soft `min` replaced an earlier draft that ignored the user's `S` (raised by the user: does the formula follow a hand-tuned soft value?).
> - **Config surface.** One enum, `wmNoFoldTiers` = `derive` (default) | `inherit`. No per-tier override fields yet.
> - **Tighten-only.** The derived ladder never fires later than the configured one.
> - **Shares are named constants, not config** (uncalibrated); `noteNoFoldLadder` logs the derived ladder once per session for later calibration.
> - **Rollback.** `wmNoFoldTiers: inherit` restores the previous ladder exactly; a fold engine makes the derivation a no-op.

## 1. Goal

**One sentence:** when no fold engine is active, the three watermark tiers are derived from the user's own values so that the ladder fits a session where nothing relieves the context before a handover — without a second settings set and without moving a single byte or number while folding is available.

**Non-goals**

- Calibrating the shares (0.9 / 0.5) — no telemetry yet; they ship as constants.
- Per-tier override fields (`wmNoFold*Tokens`) — two-value enum first.
- Changing the model-visible watermark text (the head and the valve landed in commit `3bc5af2`).

**Acceptance criteria**

| # | Criterion | Check |
| --- | --- | --- |
| A1 | With a fold engine available, `readThresholds` returns exactly the configured values | `no-fold-tiers.test.mjs` (fold engine available) |
| A2 | Without a fold engine and default config the ladder is soft 80000 / hard 90000 / force 180000 | same file |
| A3 | The derived ladder is tighten-only and strictly ordered over a grid of user values | same file |
| A4 | `wmNoFoldTiers: inherit` returns the pre-change ladder byte for byte | same file |
| A5 | A lowered `wmSoftTokens` is heard without a fold engine; a raised one is capped by the headroom line | same file (soft line) |
| A6 | Model-visible text carries no numbers and is unchanged by this design | `teams-doctrine.test.mjs` 4b/4d, `validate.mjs` |
| A7 | The settings page offers the enum in every locale and the API round-trips it | `npm test` (settings tests), `validate.mjs` |

## 2. Current state

### 2.1 Call chain (before this design)

```
settings page (client.js)  --PUT--> host/routes.js write path  --> config (volatile)
                                                              |
renderWatermarkContext(ctx, config, state, sessionId)         v
  readThresholds(config)                 host/context-watch.js   {soft, hard, force} = raw configured values
  softThresholdFor(th, baseline)         host/context-watch.js   max(soft, baseline + 20k)
  rootTierOf(used, softTh, th, ...)      host/context-watch.js   fixed ladder + dynamic layer
  renderRootWatermark(level, status, { foldUnavailable })      live tier line
```

The regime predicate already exists: `foldUnavailableOf(config)` (true when `trimEnabled` is off or `trimMode === "off"`), introduced with the no-fold valve and reused by `rootProtocolText(config)` for the protocol head.

### 2.2 Existing logic

| # | Function / constant | Where | Current behavior |
| --- | --- | --- | --- |
| 1 | `readThresholds(config)` | `host/context-watch.js` | Returns the three configured values; defaults 80k / 100k / 200k |
| 2 | `softThresholdFor(th, baseline)` | `host/context-watch.js` | `max(absolute, baseline + SOFT_HEADROOM_TOKENS)`; invalid baseline fails open to the absolute line |
| 3 | `SOFT_HEADROOM_TOKENS` | `host/context-watch.js` | 20000 |
| 4 | `scaleSubagentTiers` | `host/context-watch.js` | Sub-agent ladder derived from the root ladder with min-only tightening |
| 5 | `deterministicPressureHits` | `host/constraints.js` | Uses `levelOf(used, readThresholds(config))` — absolute soft, no session baseline |
| 6 | `foldUnavailableOf(config)` | `host/context-watch.js` | Regime predicate shared by the head and the live lines |

### 2.3 Reference implementations used

| Pattern | Source | Reuse |
| --- | --- | --- |
| Same predicate drives head and tail | `rootProtocolText(config)` / `renderWatermarkContext` | `noFoldTiersOn(config) = foldUnavailableOf(config) && wmNoFoldTiers !== "inherit"` |
| Tighten-only derivation | `scaleSubagentTiers` | Every derived tier `<=` its configured value |
| Host-log observability with per-session dedupe | `noteCacheWindow` (`state.cacheWindow` Map, `ctx.logger?.info?.`) | `noteNoFoldLadder` (`state.noFoldLadder` Map) |
| Enum setting end to end | `wmDenyMode` (schema union → `ENUM_FIELDS` → client select row) | `wmNoFoldTiers` follows the same four touch points |

### 2.4 Consumers of the ladder and of raw `wmForceTokens`

| Consumer | Reads | Effect of this design |
| --- | --- | --- |
| `renderWatermarkContext` → `rootTierOf` → `renderRootWatermark` | derived `th` + soft line | **Changes** (intended): tiers fire earlier without a fold engine |
| root read gates (`wmReadBudgetTokens` enforcement) | derived `th` | **Changes** (intended): the budget-limited turn starts at the derived hard line |
| `scaleSubagentTiers` | derived root `th` | Sub-agents inherit the derived ladder (min-only); `wmSubagentForceTokens > 0` still wins — an explicit per-sub-agent cap the user typed, **deliberately not derived** (it bounds a child's own window, not the handover) |
| `deterministicPressureHits` (`host/constraints.js`) | derived `th`, absolute soft | **Known limitation**: the `context_pressure` tag uses the absolute derived soft (80k), the watermark uses the session line (~55k); the tag fires later than the line. Not changed — it has no session baseline by design. |
| `host/intent.js` core-compaction floor `ceil(wmForceTokens / 0.8)` | **raw** `wmForceTokens` | **Deliberately unchanged**: the handover (now 0.9 x F) must stay ahead of core compaction; deriving this floor would collapse the two lines together |
| `host/intent.js` intent-state `overflowRisk` (informational) | **raw** `wmForceTokens` | Unchanged |
| `host/context-trim/index.js` (incl. its window cap / badge, `windowCapNow`) | **raw** `wmForceTokens` | Inert without a fold engine; the cap keeps the raw value **on purpose**, so in measure-only mode the badge may read the configured 200k while the force tier already fired at 0.9 x F — the handover must precede the cap, not race it |

## 3. Gap analysis

| # | Gap | Evidence | Decision |
| --- | --- | --- | --- |
| D1 | The force tier fires at the configured 200k; a handover needs headroom for its document plus the continuation | `host/intent.js` window floor `ceil(wmForceTokens / 0.8)`; `renderRootWatermark` force text | Derive `force' = 0.9 x F` |
| D2 | The hard tier keeps the fold-regime spacing (half of the *configured* force) although the force line moved | `readThresholds` returns raw values; defaults 100k vs 200k | Derive `hard' = min(H, force' / 2)` — defaults give 90k, the same half-of-force spacing (superseded 2026-12-28: `hard' = min(H, round(H × 0.9), force' − 1)`, 117k at the current defaults — see the Addendum) |
| D3 | The soft line is raised to `max(S, baseline + 20k)` so an early session is never "under pressure", yet without folding every step carries all of it from the start | `softThresholdFor` | Without a fold engine use `min(S, baseline + 20k)` |
| D4 | The user cannot opt out or see what the ladder is | settings page has no field; no log line | `wmNoFoldTiers` enum + `noteNoFoldLadder` |

## 4. Design per gap

**D1 + D2 — `readThresholds(config)`**

```
soft, hard, force = configured values
if (!noFoldTiersOn(config)) return { soft, hard, force }          // byte-identical to before
derivedForce = round(force * WM_NO_FOLD_FORCE_RATIO)              // 0.9
derivedHard  = min(hard, round(hard * WM_NO_FOLD_FORCE_RATIO), derivedForce - 1)   // since 2026-12-28
                                                         // (first rule: min(hard, round(derivedForce * 0.5)))
return { soft: min(soft, derivedHard - 1), hard: derivedHard, force: derivedForce }
```

The `min(soft, derivedHard - 1)` clamp keeps the ladder strictly ordered when the user's soft sits above the derived hard line (soft is only ever pulled down). Defaults: 80000 / 117000 / 180000 (80000 / 90000 / 180000 under the first hard rule).

**D3 — `softThresholdFor(th, baseline, noFoldTiers = false)`**: the third parameter selects `min` instead of `max`. The render path passes `noFoldTiersOn(config)`. An invalid baseline still fails open to the absolute line in both regimes.

**D4 — config surface**

- `host/config.js`: `wmNoFoldTiers: z.union(["derive", "inherit"]).default("derive").volatile()`.
- `host/routes.js`: `ENUM_FIELDS.wmNoFoldTiers`; the read path defaults a missing/unknown value to `"derive"`, the write path validates strictly like `wmDenyMode`.
- `client.js`: `wmNoFoldTiers` in both field lists, the normalizer, both payload builders, a `SettingsRow` select after `wmDenyMode`, and five i18n keys per locale (`wmNoFoldTiersLabel/Derive/Inherit/HelpDerive/HelpInherit`), 11 locales.
- `cordis.patch.yml`: `wmNoFoldTiers: derive` in the plugin's own insert block, next to `wmDenyMode: cap`.
- **Rejected alternatives**: (a) one multiplier for all tiers — wrong shape (the soft problem is the `max`, not the size); (b) a second absolute set `wmNoFold*Tokens` — duplicates three numbers and drifts; (c) resolving the root session's model window inside `readThresholds` — adds async / fail-open paths to a pure function; (d) keying the soft line on `foldUnavailableOf` alone — the `inherit` opt-out must cover all three rules.

**Observability — `noteNoFoldLadder(ctx, config, state, sessionId)`**: called right after `noteCacheWindow` in `renderWatermarkContext`; logs `dsh-switchman: no-fold watermark ladder: soft<=… hard=… force=…` once per session per ladder (key `${soft}/${hard}/${force}` in `state.noFoldLadder`). Host logger only — the numbers never reach the model (MODEL-VISIBILITY policy).

## 5. Data sources and semantics

- **[Decided]** `trimEnabled` off or `trimMode: "off"` = no fold engine (`foldUnavailableOf`); `advisory` / `auto` count as available. Measure-only is treated as no fold engine on purpose — nothing is folded.
- **[Decided]** `wmNoFoldTiers` missing or malformed reads as `derive` (the schema default); `"inherit"` is the only opt-out.
- **[Decided]** `WM_NO_FOLD_FORCE_RATIO = 0.9` is a named constant in `host/context-watch.js`, exported for tests; its companion `WM_NO_FOLD_HARD_SHARE = 0.5` governed the hard line until 2026-12-28, when the hard line moved to the same ratio (Addendum).
- **[Decided]** Derived tiers are integers (`Math.round`); the schema minimum force 3000 stays ordered (2698 / 2699 / 2700; 1349 / 1350 / 2700 under the first hard rule).
- **[Pending]** Calibration of the ratio (two shares until 2026-12-28, one since) from `noteNoFoldLadder` + dispatch-stats telemetry. Lean: keep 0.9 until a no-fold session shows either the handover colliding with core compaction (lower 0.9) or wrapping up too early (raise it).
- **[Pending]** Whether `wmDynamicTurnsExpected` (3) should grow without a fold engine. Lean: leave it, observe first.
- **[Pending]** Per-tier overrides `wmNoFold*Tokens`. Lean: only if the enum proves insufficient.

## 6. Impact and risks

| Risk | Likelihood | Mitigation |
| --- | --- | --- |
| Over-early wrap-up without folding (soft line ~55k) reads as chronic under-reading | Medium | The soft text still asks for targeted ranges, not less reading; `inherit` is one select away; the help text states the formula |
| Rework rises because key reads were skipped | Low | Dispatch-stats telemetry; the hard-tier valve allows dispatching large reads |
| A cached client posts a payload without `wmNoFoldTiers` and the strict write path refuses | Low (client and host ship in one bundle and reload together) | Same behavior as every other required field; the read path defaults to `derive` |
| The `context_pressure` tag and the watermark line disagree without folding | Known | Documented limitation (§2.4); the tag has no session baseline by design |
| Numbers leak into model-visible text | None by construction | `validate.mjs` digit-free checks on every head and line; `noteNoFoldLadder` is host-log only |

## 7. Landing overview

| File | Change |
| --- | --- |
| `host/context-watch.js` | `WM_NO_FOLD_*` constants, `noFoldTiersOn`, derived `readThresholds`, `softThresholdFor` third parameter, `noteNoFoldLadder`, `state.noFoldLadder`, render-path call, exports |
| `host/config.js` | `wmNoFoldTiers` schema field |
| `host/routes.js` | `ENUM_FIELDS`, read path, write path |
| `client.js` | field lists ×2, normalizer, payloads ×2, settings row, 5 keys × 11 locales |
| `cordis.patch.yml` | `wmNoFoldTiers: derive` |
| `scripts/test/no-fold-tiers.test.mjs` | NEW — A1–A5 plus the render-path wiring |
| `AGENTS.md` | one note under Development & Verification Notes |
| `CHANGELOG.md` | `[1.15.0]` Added entries (bilingual) |

Verification: `npm test` and `node scripts/validate.mjs`. The change touches no core/security/data-consistency logic; the ladder is prompt-advisory (watermark lines) plus the existing read-budget gates.

## Appendix A — quick reference

| What | Where |
| --- | --- |
| Regime predicate | `host/context-watch.js` `foldUnavailableOf`, `noFoldTiersOn` |
| Derivation | `host/context-watch.js` `readThresholds`, `WM_NO_FOLD_FORCE_RATIO` |
| Soft line | `host/context-watch.js` `softThresholdFor`, `SOFT_HEADROOM_TOKENS` |
| Render-path call | `host/context-watch.js` `renderWatermarkContext` |
| Ladder log | `host/context-watch.js` `noteNoFoldLadder` |
| Schema | `host/config.js` `wmNoFoldTiers` |
| API | `host/routes.js` `ENUM_FIELDS.wmNoFoldTiers` |
| UI | `client.js` `key: 'wmNoFoldTiers'` row, `wmNoFoldTiers*` i18n keys |
| Tests | `scripts/test/no-fold-tiers.test.mjs` |

## Addendum (2026-12-27) — hard default 130k

- `wmHardTokens` default moved 100000 → 130000 in five places that move together: `host/config.js` schema `.default`, `host/routes.js` `def`, `client.js` `def`, `readThresholds`'s fallback and the `cordis.patch.yml` insert. Reason (fold regime): the 100k hard line coincided with the trim advisory nudge and fired just as folding began, so long sessions were steered toward a handover with half the window unused.
- Effect on this design at the time, under the first hard rule: none at the default force — `hard' = min(H, round(force' × WM_NO_FOLD_HARD_SHARE))` was `min(130k, 90k) = 90k` for the old and the new default alike, so the derived ladder stayed `{ soft: 80000, hard: 90000, force: 180000 }`.
- Question raised with the change: D2 pinned the hard line to half of the derived force to mirror the *former* fold-regime spacing (100k / 200k). The fold-regime default is now 65% of force, so the two regimes no longer shared a spacing, and the derived ladder was bunched at the bottom (soft 80k / hard 90k, then 90k of hard-to-force road); the clamp also swallowed every hand-tuned hard above `0.45 × F` — a configured 120000 still produced a 90k line.
- **[Decided 2026-12-28]** The hard line moves by the same ratio the force line moves: `hard' = min(H, round(H × WM_NO_FOLD_FORCE_RATIO), force' − 1)`. The hard tier keeps its share of the road to the handover in both regimes (`H / F`), so the two regimes differ by the 10% handover margin only; the ladder reads `{ soft: 80000, hard: 117000, force: 180000 }` at the defaults. Tighten-only still holds (`round(0.9 × H) < H` for every admissible H and `force' − 1 < F`); a hard at or above the force is clamped strictly under the derived force, so the ladder stays ordered and the hard band shrinks to nothing — the reading the raw ladder gives an inverted configuration. `WM_NO_FOLD_HARD_SHARE` is removed and the user's three numbers stay the only inputs. Calibration of the 0.9 ratio stays pending (§5).
