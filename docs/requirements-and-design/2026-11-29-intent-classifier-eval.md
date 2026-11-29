# Intent classifier evaluation — model choice and value analysis

- Date: 2026-11-29
- Scope: the `systemone` intent classifier behind the **auto** route (`host/intent.js` → `classifySystemone` → `decideRoute`)
- Harness: `scripts/intent-eval/` (see its README)
- Status: decision record. Re-run the harness when lanes, notes, or the routing policy change.

## 1. Summary

1. **Keep `d3:4b-mxfp8` as the classifier.** Across 57 Chinese prompts (30 basic + 27 adversarial), d3 and `pplx-decider-flash:4b-mxfp8` tie: 100 % route hit on the basic set, 72/75 on the hard set, same latency within noise. They differ on exactly two adversarial cases, in opposite directions.
2. **The classifier is a quality guard, not a cost switch.** 74 % of a heavy user's input tokens sit in turns with > 10 model calls; the routing decision governs ~91 % of a multi-call turn's tokens (the first call is only 9 %). Its value is keeping long tasks on the strong model; routing cheap chatter to the cheap model saves almost nothing.
3. **Net effect in normal use is a small positive, not a negative.** Harmful mid-task switches (the one real cost) are rare in session history: 0.9 % of turns ever used more than one model.

## 2. Models considered

| Model | Fits 32 GB unified memory | Verdict |
| --- | --- | --- |
| `d3:4b-mxfp8` (vLLM Semantic Router Decision 3.0, 4B) | 5.6 GB | **Selected (baseline)** |
| `pplx-decider-flash:4b-mxfp8` (Perplexity, 4B) | 5.6 GB | Challenger; kept pulled as a fallback |
| `d3:9b` | 10 GB | Upgrade path if 4B proves insufficient |
| `autotrust-jev:9b` | 11 GB | Alternative 9B candidate; no same-Index score to compare |
| `clef` (Cloudflare, 27B) | 18 GB q4 | Excluded: too large, no routing-accuracy gain over 9B class |
| 27B / 35B variants | 26–39 GB | Excluded: do not fit alongside DSH; latency extrapolates to ~11 s warm |

Public leaderboards disagree because the task mixes differ:

- [Ollaya Bench](https://bench.ollaya.dev/) (RTX 5090, 14 tasks, English-heavy): `pplx-decider:flash` 73.7 vs `d3:mini` 68.0 overall; `d3:mini` wins the typed-decisions sub-score 73.7 vs 72.6. Calibration error (ECE) favours pplx (0.016 vs 0.030).
- [jev-lite](https://pypi.org/project/jev-lite/0.0.8/) zh-Hant board: `d3-mini` 477/504 vs `pplx-decider-flash v1.2` 451/504.

Neither translates to a local MXFP8 build on Apple Silicon, which is why the local A/B below decides.

## 3. Local A/B (this machine)

Setup: M5 base (10-core CPU / 10-core GPU), 32 GB unified memory, Ollama 0.40.19, `MAX_LOADED_MODELS=1`, `KEEP_ALIVE=15m`. Request body identical to `classifySystemone()`; 8 candidate lanes; policy `intentSwitchConfidence=80`, `intentCacheTtlSeconds=300`. Each case repeated 2× (basic) / 3× (hard); zero unstable outputs for both models.

### 3.1 Accuracy

| Set | d3:4b | pplx-decider-flash:4b |
| --- | --- | --- |
| Basic (30 cases × 2) | 60/60 | 60/60 |
| Hard (27 cases × 3) | 72/75 | 72/75 |
| Replay via real `decideRoute()`: first pick | 104/104 | 101/104 |
| Replay: needed switch, cache hot → expired | 2/5 → 5/5 | 2/5 → 5/5 |
| Replay: mid-task keep, cache hot | 23 ok / 3 harmful | 26 ok / 0 harmful |

The two route-level disagreements (hard set, both stable across reps):

| Case | d3 | pplx | Consequence under the live policy |
| --- | --- | --- | --- |
| “哈哈好的” mid deep-reasoning task | → quick-chat (small model) at 82 % | stays on deep-reasoning (55 %) | d3 **switches** (`switch-confidence`, 82 ≥ 80) even with the cache window hot → evicts the strong model's cache. pplx keeps. |
| “为什么这个测试有时候过有时候不过？” first turn | → deep-reasoning (57 %) | → general-coding (small model) at 46 % | pplx sends an open-ended flaky-test analysis to the small model. d3 routes correctly. |

Neither error is systematic. Choice between them is a matter of habit: frequent short acknowledgements inside long tasks favour pplx; opening turns with open-ended analysis questions favour d3.

### 3.2 Latency (~1.8 k input tokens, 8 options)

| | cold load | warm median | warm p95 |
| --- | --- | --- | --- |
| d3:4b-mxfp8 | 2.0 s | 1.07 s | 1.16 s |
| pplx-decider-flash:4b-mxfp8 | 2.1 s | 1.13 s | 1.22 s |

Cold load is ~4.9 s when the model file is not in page cache (observed on an earlier run the same day).

### 3.3 Confidence calibration

On correct hard-set picks the median top probability is **0.73 (d3) / 0.76 (pplx)**, and **42 of 72 correct picks sit below the 80 % switch threshold**. Both models are therefore *under*-confident in their top probability on this lane set, not over-confident; the sub-threshold mass is concentrated on `vague` and `ellipsis` cases, where the model is right but honestly unsure.

Consequence under the live policy (verified by replay):

- When the current model is **already right**, the plugin keeps it either way (`keep-best-is-current`), so under-confidence is harmless.
- When the current model is **wrong** and the verdict is correct-but-unconfident, the plugin keeps the wrong model until the cache window expires (`keep-cache-window` → `switch-cache-expired` on the next turn after 300 s). That is the `2/5 hot → 5/5 expired` row above: three of five needed switches are delayed, not lost.
- The one *harmful* case is the opposite — a wrong pick that is **over**-confident (“哈哈好的” → quick-chat at 82 %), which passes the threshold and evicts the strong model mid-task.

So the threshold trades the two: lowering `intentSwitchConfidence` would recover the delayed switches but let more harmful mid-task switches through. 80 was kept; the delayed-switch cost is bounded by `intentCacheTtlSeconds` and is much cheaper than a cache eviction.

## 4. Value analysis — when does routing help?

Source: 786 local sessions (Oct–Nov 2026), 3 993 user turns, from `assistant/message` events (`usage`, `message.source.replayState.response.model`).

| Fact | Number | Implication |
| --- | --- | --- |
| Model calls per user turn | median 6, p75 14, p90 26, max 280 | One classification steers an entire turn |
| Share of a multi-call turn's input tokens on the first call | 9 % | The decision governs ~91 % of the turn's tokens |
| Turns with ≤ 3 calls | 32 % of turns, **7 %** of input tokens | Short turns barely matter either way |
| Turns with > 10 calls | 34 % of turns, **74 %** of input tokens | Where routing quality pays off |
| Turns that ever used > 1 model | 0.9 % | Mid-task switches are already rare |
| Input tokens total | 582 M (cacheRead 2 264 M) | Prompt cache reuse is the dominant cost lever |
| Price ratio strong : fast (pay-as-you-go) | ≈ 2.3× | Real but modest saving per token moved |

**Positive gain**

- Long task routed correctly: a 26-call turn on the right model is a 26× amplified quality outcome versus a mis-route.
- Cross-provider fallback (`intentFallbackRoute`) that a single-model config cannot do.
- Cheap chatter on the cheap model: real but tiny (short turns are 7 % of tokens).

**Negative gain**

- Harmful mid-task switch: evicts the strong model's prompt cache (cacheRead is 2.5× input — the cache *is* the cost lever), then switching back evicts the other side. Rare in practice (0.9 %).
- Fixed latency tax: ~1 s warm, 2–5 s cold, paid once per user message. Over a median 6-call turn this is a few percent of wall time.
- Short-prompt guesses at conversation start carry little information, but short turns are cheap, so errors there cost little.

**Bottom line:** with the strong model on pay-as-you-go pricing, routing is a net win because 74 % of tokens sit in long turns where the 2.3× price ratio applies. On a flat-rate seat the saving is quota, not money, and the value shifts entirely to quality guarding.

## 5. Tuning notes (configuration only)

1. `intentHistoryMaxChars`: **2400 → 1200, applied** (schema default in `host/config.js`, `readNumber` fallback in `host/intent.js`, settings-page mirror in `client.js`/`host/routes.js`, all 11 READMEs, user profile). Measured with a realistic 12-message Chinese session through the real `sessionHistoryOf`: excerpt 2243 → 1204 chars (−46 %), messages 6 → 4, newest message truncated. Latency scales ~linearly with input tokens, so warm latency is expected to drop from ~1.07 s to ~0.6–0.7 s. The A/B numbers in §3 are unaffected: the longest eval excerpt is 76 chars, far below either budget.
   - **Known gap:** the eval set does not exercise the regime this change creates (4 messages, truncated newest). A `keep` case with a long multi-turn history would be the first thing to add if mid-task keeps regress.
2. `intentSwitchConfidence`: keep at 80. The models are under-confident (42/72 correct picks below 80), so lowering it would recover the 3 delayed switches — but the only harmful case observed is an 82 % wrong pick, and lowering the threshold lets more of those through. The trade favours 80.
3. `OLLAMA_MAX_LOADED_MODELS=1` makes the classifier and any other resident local model evict each other; every eviction costs a 2–5 s cold load on the next message. Raise `KEEP_ALIVE` or remove unused local models if the classifier is evicted often.
4. Refresh `d3:4b-mxfp8` (`ollama pull`) when the tag updates; the Ollama page rebuilds without a version bump.

## 6. Reuse

```bash
node scripts/intent-eval/run.mjs --models d3:4b-mxfp8 <challenger> --out results.json
```

Run after any of: a classifier model change, a lane note edit in `cordis.patch.yml`, a `CLASSIFIER_ROUTE_HINT` edit (mirror it in `run.mjs`), or a change to `decideRoute()` policy defaults. Compare `basic`/`hard` hit rates first; then read `replay … keep Xok/Ybad` — a rising `Ybad` is the signal that a candidate or note change is harmful in practice even when raw accuracy looks fine.
