# Intent classifier evaluation

Repeatable A/B harness for the `systemone` intent classifier that powers
dsh-switchman's **auto** model routing (`host/intent.js` → `classifySystemone`).

It answers one question: *given my candidate lanes and my routing policy, which
local decision model routes better, and what would the plugin actually do with
its verdicts?*

## What it measures

| Dimension | How |
| --- | --- |
| **Route hit rate** | Verdict is judged at the *route* level (`provider/model`). Lanes that share a model are the same physical route, so picking `quick-chat` when the gold lane is `docs-writing` (both on the small model) is not an error. |
| **Basic set** (`cases-basic.mjs`) | 30 Chinese prompts, 4 per lane, with unambiguous intent. A model that misses here is unusable. |
| **Hard set** (`cases-hard.mjs`) | 27 ambiguous, multi-intent, and adversarial prompts with an explicit `expect`: `gold` (must land on gold), `either` (gold or current both acceptable), `keep` (must stay on the current lane — the mid-task guard that protects the strong model's prompt cache). |
| **Stability** | Same case run `--reps` times; any case whose choice varies across reps is listed under `unstable`. |
| **Decision replay** | Every verdict is fed through the plugin's **real** `decideRoute()` twice: with the provider prompt-cache window *hot* (`routedAt = now − 1 s`) and *expired* (`now − ttl − 1 s`). This yields what the user would experience: correct first pick, correct switch, missed switch, wrong switch, correct keep, harmful keep-switch. |
| **Latency** | Cold load (after `keep_alive: 0`), warm median/p95 over `--warm` repeats, and median/p95 across all evaluation calls. |

## Request fidelity

`run.mjs` builds the `state` / `questions` body byte-for-byte as
`classifySystemone()` does. `candidateLines()` and `CLASSIFIER_ROUTE_HINT` are
module-private in `host/intent.js`, so their text is reproduced in `run.mjs`
with a comment. **If you edit either in `host/intent.js`, mirror it in
`run.mjs`** (grep for `Which candidate model should answer the next turn`).

Confidence precedence also mirrors the plugin: top probability from
`probabilities[choice]` is preferred over the model's calibrated `confidence`.

## Usage

```bash
# Two models, default lanes and policy (80 / 300 s), write results JSON
node scripts/intent-eval/run.mjs \
  --models d3:4b-mxfp8 pplx-decider-flash:4b-mxfp8 \
  --reps 2 --hard-reps 3 --warm 20 \
  --out results.json

# Skip the latency loop
node scripts/intent-eval/run.mjs --models d3:4b-mxfp8 --no-warm

# Your own lanes and policy
node scripts/intent-eval/run.mjs --models my-model:4b \
  --candidates ./my-lanes.mjs --switch-confidence 85 --cache-ttl 300
```

A custom `--candidates` file exports the same shape as `candidates.mjs`:

```js
export const CANDIDATES = [{ id, provider, model, effort, note }, ...];
export const DEFAULTS = { endpoint, switchConfidence, cacheTtlSeconds, fallback };
```

Requires Ollama reachable on the endpoint (default `http://127.0.0.1:11434`) with
the models already pulled. `keep_alive: 0` is sent before and after each model,
so your `OLLAMA_KEEP_ALIVE` resident model will be evicted by a run.

## Reading the output

```
[d3:4b-mxfp8] cold 2041 ms | warm median 1070 ms p95 1158 ms | all median 1008 ms
    basic 60/60  hard 72/75  unstable 0
    replay: first 56/56 | hot switch 2/2 keep 4ok/1bad | expired switch 2/2 keep 4ok/1bad
```

- `basic`/`hard` — `ok/total` over all reps.
- `replay: first` — correct model on the first turn (no prior route).
- `hot`/`expired` — mid-task behaviour with the cache window hot vs expired.
  `switch a/b` = needed a switch and got it right; `keep Xok/Ybad` = should
  have stayed, `Ybad` is the count of harmful switches to another model.
- **The `keep ... bad` count is the one that matters most in practice**: a
  harmful keep-switch evicts the strong model's prompt cache mid-task, which
  costs more than any mis-routing of a cheap turn.

The JSON written by `--out` has the full per-row data (`rows[]` with
`probabilities`, `confidence`, `ms`) for deeper analysis.

## Files

| File | Purpose |
| --- | --- |
| `run.mjs` | The harness. Imports `decideRoute` from `host/intent.js`. |
| `candidates.mjs` | Default lanes (ids and notes mirror `cordis.patch.yml`; providers/models are placeholders). |
| `cases-basic.mjs` | 30 unambiguous Chinese prompts. |
| `cases-hard.mjs` | 27 adversarial prompts with `expect`. |

Results and conclusions from real runs live in
`docs/requirements-and-design/` (see `2026-11-29-intent-classifier-eval.md`).
