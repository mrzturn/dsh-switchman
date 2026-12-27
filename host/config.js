/** dsh-switchman host-side configuration schema.
 *
 * One flat set of `.volatile()` fields so every value is individually editable
 * through the DSH settings system (`ctx.settings` forms keyed by this plugin's
 * `name` export, persisted into the profile's cordis.patch.yml row) and is a
 * live reference on the host side (`config.<field>.get()` re-reads without a
 * plugin restart). Flat names keep settings-mutation paths single-segment,
 * which the hand-written settings page relies on.
 *
 * Groups:
 * - lang*        project language preference (Phase 1)
 * - pool/rank    dispatch pools and capability ranking (Phase 2)
 * - wm*          context watermark control (Phase 3)
 * - teams*       Agent Teams doctrine mode + whitelist sync (teams mode)
 * - intent*      intent-routing "auto" pseudo-model (classifier + candidates)
 *
 * Ported from opencode-switchman's opencode-switchman.jsonc surface
 * (oc/src/config.ts:23-51, oc/src/types.ts:281-344) onto DSH settings.
 */

import z from "@deepseek-ai/schemastery";

/** One addressable provider/model route (same shape the platform uses). */
export const ModelRouteSchema = z.object({
	provider: z.string().min(1).required(),
	model: z.string().min(1).required(),
});

/** One rank entry: a route plus the optional anchored capability tier.
 *  (String enums are `z.union([...])` here — the shipped schemastery 3.18.4
 *  build has no `z.enum`; same idiom as dsh-tool-ask-user's Config.) */
export const RankEntrySchema = z.object({
	provider: z.string().min(1).required(),
	model: z.string().min(1).required(),
	tier: z.union(["S", "A", "B", "C"]),
});

/** One per-model effort pin: a route plus the reasoning effort to use when
 *  dispatching that model (overrides the lane's default effort). The value
 *  is free-form on purpose — the valid set is whatever the DSH adapter for
 *  that model reports (low/medium/high, off, …). */
export const EffortEntrySchema = z.object({
	provider: z.string().min(1).required(),
	model: z.string().min(1).required(),
	effort: z.string().min(1).required(),
});

/** One intent-routing candidate: a real model route the classifier may pick,
 *  plus an optional reasoning-effort pin and a capability note the classifier
 *  reads. Every row carries a stable id; preset rows (id owned by
 *  host/intent-presets.js) keep a code-owned immutable note, while enabled /
 *  provider / model / effort are user-configured — provider/model may be
 *  empty while a preset waits for its route. effort/note follow
 *  RankEntrySchema.tier's optional style (no `.required()`: schemastery
 *  passes undefined through, so entries may omit either key). */
export const IntentCandidateSchema = z.object({
	id: z.string(),
	preset: z.boolean(),
	enabled: z.boolean(),
	provider: z.string(),
	model: z.string(),
	effort: z.string(),
	note: z.string(),
});

/** One intent-layer route reference (classifier or fallback). Unlike
 *  ModelRouteSchema this accepts the "unset" `{provider:"", model:""}`
 *  pair the settings page round-trips — ModelRouteSchema's `.min(1)`
 *  would reject that exact declared default on every settings write.
 *  Consumers validate non-empty before trusting the route. `effort` is an
 *  optional override for summary routes and intent fallback; the classifier
 *  route remains effort-free in its route cleaner. */
const IntentRouteSchema = z.object({
	provider: z.string(),
	model: z.string(),
	effort: z.string(),
});

/** All dsh-switchman settings. Field names are the settings mutation paths. */
export const Config = z.object({
	// --- Phase 0: UI locale ------------------------------------------------
	/** Display language for this plugin's own UI (badge, panel, settings
	 *  page): "auto" follows the DSH app language; any other value forces
	 *  the plugin UI into that locale (extra locales resolve
	 *  client-side from the inline EXTRA_UI_DICTS table, falling back
	 *  to English). */
	uiLocale: z.union(["auto", "en", "zh", "zh-TW", "ja", "ko", "de", "es", "fr", "it", "pt", "ru"]).default("zh").volatile(),

	// --- Phase 1: project language preference -----------------------------
	/** Where the three language slots live: "global" = these profile-level
	 *  fields below; "project" = each project's .switchman/lang.json (per
	 *  session cwd; missing file = ask once per session and save there). */
	langScope: z.union(["global", "project"]).default("project").volatile(),
	/** Language for conversational replies (shipped default zh-CN). Empty =
	 *  ask once, then remember. */
	langConversation: z.string().default("zh-CN").volatile(),
	/** Language for code comments. Empty = follow langConversation. */
	langComments: z.string().default("").volatile(),
	/** Language for documents the agent authors. Empty = follow langConversation. */
	langDocs: z.string().default("").volatile(),

	// Per-session instruction drafts; the runtime captures immutable snapshots.
	instructionBeforeSystem: z.string().default("").volatile(),
	instructionAfterSystem: z.string().default("").volatile(),
	instructionBeforeUser: z.string().default("").volatile(),

	// --- Phase 2: dispatch pools & model ranking ---------------------------
	/** Candidate routes per cognitive lane. Empty lane = system default. */
	poolEconomy: z.array(ModelRouteSchema).default([]).volatile(),
	poolMechanical: z.array(ModelRouteSchema).default([]).volatile(),
	poolMain: z.array(ModelRouteSchema).default([]).volatile(),
	poolHard: z.array(ModelRouteSchema).default([]).volatile(),
	poolVision: z.array(ModelRouteSchema).default([]).volatile(),
	poolReview: z.array(ModelRouteSchema).default([]).volatile(),
	/** Per-lane manual ordering: true = the lane's stored array order IS the
	 *  dispatch priority (host skips the capability/modelRank re-sort); false
	 *  = auto ordering (modelRank anchors first, then capability score). */
	poolEconomyManual: z.boolean().default(false).volatile(),
	poolMechanicalManual: z.boolean().default(false).volatile(),
	poolMainManual: z.boolean().default(false).volatile(),
	poolHardManual: z.boolean().default(false).volatile(),
	poolVisionManual: z.boolean().default(false).volatile(),
	poolReviewManual: z.boolean().default(false).volatile(),
	/** Per-lane manually pinned reasoning efforts: one {provider, model,
	 *  effort} entry per route the user pinned; routes without an entry use
	 *  the lane's default effort. */
	poolEconomyEfforts: z.array(EffortEntrySchema).default([]).volatile(),
	poolMechanicalEfforts: z.array(EffortEntrySchema).default([]).volatile(),
	poolMainEfforts: z.array(EffortEntrySchema).default([]).volatile(),
	poolHardEfforts: z.array(EffortEntrySchema).default([]).volatile(),
	poolVisionEfforts: z.array(EffortEntrySchema).default([]).volatile(),
	poolReviewEfforts: z.array(EffortEntrySchema).default([]).volatile(),
	/** Capability ranking, strongest first; manual order overrides defaults. */
	modelRank: z.array(RankEntrySchema).default([]).volatile(),
	/** How pool guidance is enforced on delegation tools. */
	dispatchEnforce: z.union(["off", "advice", "enforce"]).default("advice").volatile(),

	// --- Phase 3: context watermark control --------------------------------
	/** Soft watermark: advisory banner — narrow reads, persist intermediates
	 *  (tokens); it no longer nudges toward delegation (2026-11-29). The
	 *  soft tier fires at max(this value, session-start baseline + 20k): the
	 *  count is wire-domain (system prompt + tool schemas), so an early
	 *  session sits far above zero and must not read as "under pressure"
	 *  from its first turn (host/context-watch.js SOFT_HEADROOM_TOKENS). */
	wmSoftTokens: z.number().min(1000).max(10000000).default(80000).volatile(),
	/** Hard watermark: read budget tightens, wrap-up advised (tokens). 130k
	 *  (2026-12-27; 100k through 1.19.0) sits between the trim advisory
	 *  nudge (50% of the 200k effective cap = 100k) and the critical tier
	 *  (80% = 160k), well above the pressure line (45% = 90k) where the
	 *  fold engine is already folding: at 100k the hard line fired just as
	 *  folding began and long fold-mode sessions handed over with half the
	 *  window unused; the line still leaves 70k of road to force for
	 *  uncapped bash / subagent / MCP results. In fold mode the hard tier
	 *  only advises. Without a fold engine the derive ladder scales it by
	 *  the same ratio as the force line (0.9 x 130k = 117k at the default;
	 *  since 2026-12-28 — through 1.19.x it clamped to half the derived
	 *  force, 90k), so a hand-tuned value is heard in both regimes. The
	 *  read budget stays the
	 *  preventive valve on the pulse source: agent sessions grow in PULSES
	 *  (one large file read = tens of thousands of tokens injected at once,
	 *  faster than any fold can commit). */
	wmHardTokens: z.number().min(2000).max(10000000).default(130000).volatile(),
	/** Force watermark: handover document + compaction (tokens). */
	wmForceTokens: z.number().min(3000).max(10000000).default(200000).volatile(),
	/** No-fold ladder (2026-12-25): what the three tiers do when no fold
	 *  engine is active (trimEnabled off, or trimMode "off"). "derive" (the
	 *  default) — force keeps 90% of wmForceTokens, hard keeps the same
	 *  share of wmHardTokens (never above the derived force; since
	 *  2026-12-28 — through 1.19.x it was min(wmHardTokens, half the
	 *  derived force)), and the soft line becomes the earlier of
	 *  wmSoftTokens and session start + 20k: every step carries the whole
	 *  context, so the ladder is tighten-only and the user's numbers still
	 *  drive it. "inherit" — the three configured values apply unchanged.
	 *  The ratio lives in host/context-watch.js (WM_NO_FOLD_FORCE_RATIO),
	 *  uncalibrated. No
	 *  effect while a fold engine is available. */
	wmNoFoldTiers: z.union(["derive", "inherit"]).default("derive").volatile(),
	/** Per-TURN read budget (inspection C16 — the name predates the turn
	 *  accounting): read/glob/grep/bash results accumulate against it within
	 *  one turn; the account resets after 15 idle minutes and the pre/post
	 *  gates act at 2.4× this value (CEILING_MULTIPLE in context-watch.js). */
	wmReadBudgetTokens: z.number().min(200).max(10000000).default(3500).volatile(),
	/** Fold-mode per-turn read guardrail (2026-12-27): while a fold engine
	 *  is active no watermark tier limits reading — this hard ceiling alone
	 *  bounds one turn's read/glob/grep results; an overshooting result is
	 *  cut and further reads are refused until the next turn. */
	wmFoldReadCapTokens: z.number().min(1000).max(10000000).default(8000).volatile(),
	/** Hard-tier behavior: cap reads and advise, or deny outright. */
	wmDenyMode: z.union(["cap", "deny"]).default("cap").volatile(),
	/** Force tier triggers the handover (document + compaction) automatically. */
	wmAutoHandover: z.boolean().default(true).volatile(),
	/** Guide §4.6 handoff split: split the handover document's content spec
	 *  into handoff_min (required, sync: goal, status, next steps, key
	 *  files/commands, live subagent ids + report paths) and handoff_full
	 *  (optional append: cost profile, decision history, open questions;
	 *  writing none of it never blocks). OFF → the legacy document
	 *  and continuation text byte-identical. Promoted (2026-11-20): now has a
	 *  client settings-page row and routes registration.
	 *  [2026-11-20]-[default promoted to ON]-[the maintainer desktop profile
	 *  runs the split and its cost appendix daily; new installs ship the
	 *  same shape, OFF still restores the legacy bytes.] */
	wmHandoffSplit: z.boolean().default(true).volatile(),
	/** Guide §5 P2 ① cost attribution profile: when ON (and wmHandoffSplit is
	 *  ON), the handover document's handoff_full cost-profile bullet is
	 *  pre-filled with a measured per-session aggregate folded from the usage
	 *  samples the context-trim metrics seam already records (turns, prompt
	 *  with cache-hit share, output, top pool/model shares of prompt,
	 *  cache-miss spikes; ≤12 lines / ≤600 bytes, top contributors only).
	 *  Dimensions NOT derivable at that seam (per-tool-output tokens,
	 *  per-turn skill loads) are neither estimated nor injected — the block
	 *  says so in one line instead. OFF → handoff_full bytes
	 *  identical to the pre-P2 template. Needs trimEnabled (the samples come
	 *  from its stream seam — trim off = no samples = an empty block) and
	 *  fails open: aggregation errors never block the handover document.
	 *  Promoted (2026-11-20): now has a client settings-page row and routes
	 *  registration, same as wmHandoffSplit;
	 *  [2026-11-20]-[default promoted to ON together with the split.] */
	costProfileEnabled: z.boolean().default(true).volatile(),
	/** Cap subagent contexts at wmSubagentForceTokens. */
	wmSubagentCap: z.boolean().default(true).volatile(),
	/** Subagent hard cap; 0 = share wmForceTokens. */
	wmSubagentForceTokens: z.number().min(0).max(10000000).default(0).volatile(),
	/** Scale subagent watermark tiers to the subagent's own model window:
	 * force = min(static force [or wmSubagentForceTokens], window × ratio);
	 * soft/hard shrink by the same factor to preserve tier spacing. The ratio
	 * can only TIGHTEN tiers, never loosen them; 1 = cap at the full model
	 * window (still tightens when the window is smaller than the static
	 * force tier). Resolution is async and cached per model route; until it
	 * lands, the static tiers apply (fail-open). */
	wmSubagentWindowRatio: z.number().min(0.1).max(1).default(0.75).volatile(),

	// --- Dynamic watermark (refactor guide 2026-11-19 §4.3): hit/miss prices
	// stay internal at the guide's §2.3 figures, only horizon/lookback/pricing
	// knobs are exposed. P0 shipped gray-release OFF;
	// [2026-11-20]-[wmDynamicEnabled/wmCacheAdaptive defaults promoted to ON
	// alongside the other maintainer-proven switches (desktop profile).]
	wmDynamicEnabled: z.boolean().default(true).volatile(),
	wmDynamicTurnsExpected: z.number().min(1).max(20).default(3).volatile(),
	wmDynamicLookback: z.number().min(2).max(50).default(6).volatile(),
	wmDynamicOutPerM: z.number().min(0.1).max(10000).default(4).volatile(),
	wmDynamicAmortization: z.number().min(1).max(100).default(1.75).volatile(),
	// P2 ③ cache-window adaptive (guide §5): when on, the cache TTL feeding the
	// dynamic cost signal is the clamped P90 of the recent cadence gaps
	// (60s–600s envelope, fixed-300s fallback without a P90 basis). Requires
	// wmDynamicEnabled; results go to the host log only, never to the model.
	wmCacheAdaptive: z.boolean().default(true).volatile(),
	// --- Teams mode: doctrine injection + whitelist sync -------------------
	/** Agent Teams master switch (refactor guide §4.4: P0 tightened the
	 *  default from ON to OFF — teams are the exception path, not the
	 *  default upgrade; [2026-11-20]-[default promoted back to ON]-[the
	 *  maintainer's proven desktop config runs teams mode; the constraint
	 *  gate below still keeps resident-team suggestions conditional.]).
	 *  ON = inject the delegation doctrine (the `## 1` act-by-default block
	 *  owned by host/teams.js, order 10250) plus the `[SWITCHMAN:TEAMS]`
	 *  section, keep the DSH child-model whitelist detection in the pools
	 *  table, and asynchronously ensure the agent-team-profile bundle is
	 *  enabled. With the constraint layer ON the teams-suggestion clause is
	 *  conditional (a ≥2 structural-tag hit suggests teams; a miss keeps
	 *  stateless subagents + on-demand skills as the default path); with the
	 *  constraint layer OFF the teams trigger falls back to the original
	 *  unconditional text. OFF = plain subagent dispatch mode: no delegation
	 *  or teams doctrine at all, no whitelist detection (the DSH factory
	 *  conservative team policy takes over); the bundle is never disabled
	 *  and the whitelist is never cleared. */
	teamsMode: z.boolean().default(true).volatile(),
	/** Replace-sync the dispatch model union (the six pools plus modelRank)
	 *  into DSH's subagent model-selection whitelist
	 *  (`subagent-model-selection-settings`) whenever the teams
	 *  orchestration runs — an INDEPENDENT switch: it does not require
	 *  teamsMode, and teamsMode alone does not sync. switchman is the single
	 *  source of truth: the deduplicated union overwrites allowedModels
	 *  wholesale. modelRank belongs in the union because its head is the
	 *  dispatch fallback route and enforce mode denies anything outside
	 *  "pools or modelRank" — leaving it out would strand that route.
	 *  The whitelist only applies to top-level sessions composed
	 *  afterwards. */
	syncWhitelist: z.boolean().default(true).volatile(),

	// --- Intent recognition: classifier-routed "auto" model ----------------
	/** Master switch for intent routing (design:
	 *  docs/requirements-and-design/2026-10-25-intent-routing-design.md §2).
	 *  The adapter stays mounted either way; OFF
	 *  only hides the catalog entry (listModels returns [], the selector
	 *  drops the empty group) — a session already on Auto routes through
	 *  the documented fallback chain (routedCurrent → intentFallbackRoute
	 *  → first candidate) with NO classifier call. */
	intentEnabled: z.boolean().default(false).volatile(),
	/** Small-model route that classifies the conversation against the
	 *  candidates. Empty = unset; classification is skipped (fail-open). */
	intentClassifierRoute: IntentRouteSchema.default({ provider: "", model: "" }).volatile(),
	/** Optional reasoning-effort pin for the classifier call ("" = adapter
	 *  default). */
	intentClassifierEffort: z.string().default("").volatile(),
	/** Classifier channel; must be an explicit choice. "chat" calls the
	 *  intentClassifierRoute above through its provider's standard chat
	 *  API with a strict-JSON instruction. "systemone" = direct HTTP to a
	 *  hand-configured ollama /v1/systemone decision endpoint — no
	 *  provider, uses intentClassifierEndpoint +
	 *  intentClassifierSystemoneModel. */
	intentClassifierKind: z.union(["chat", "systemone"]).default("chat").volatile(),
	/** Full URL of the ollama /v1/systemone endpoint for kind "systemone"
	 *  (e.g. http://127.0.0.1:11434/v1/systemone). Empty = unset; that
	 *  kind fails open to the fallback chain. */
	intentClassifierEndpoint: z.string().default("").volatile(),
	/** Model name sent to the decision endpoint for kind "systemone"
	 *  (free text, e.g. d3:4b-mxfp8). Independent of the llm provider
	 *  catalog — no provider registration needed. Empty = unset; that
	 *  kind fails open to the fallback chain. */
	intentClassifierSystemoneModel: z.string().default("").volatile(),
	/** Independent candidate list the "auto" pseudo-model may route to (NOT
	 *  poolMain). Each entry: {id, preset?, enabled?, provider, model,
	 *  effort?, note?}; readers merge the built-in presets from
	 *  host/intent-presets.js (see mergeIntentCandidates). */
	intentCandidates: z.array(IntentCandidateSchema).default([]).volatile(),
	/** Provider prompt-cache reuse window: while the current route stays
	 *  below the switch-confidence threshold, keep it for this many
	 *  seconds since the last applied routing. */
	intentCacheTtlSeconds: z.number().min(0).default(300).volatile(),
	/** Classifier confidence (0-100) required to leave the current model. */
	intentSwitchConfidence: z.number().min(0).max(100).default(80).volatile(),
	/** Classification-call budget in ms; timeout/abort fails open to the
	 *  fallback chain. */
	intentTimeoutMs: z.number().min(200).default(60000).volatile(),
	/** Recent user/assistant messages fed to the classifier. */
	intentHistoryMessages: z.number().min(1).max(20).default(6).volatile(),
	/** Total character budget for that conversation excerpt. */
	intentHistoryMaxChars: z.number().min(200).max(20000).default(1200).volatile(),
	/** Context window (tokens) declared by the "auto" pseudo-model. Purely
	 *  advisory metadata: drives the usage popover and the auto-compaction
	 *  pressure math for sessions routed through Auto. While wmAutoHandover
	 *  is on, the effective declared value is floored at
	 *  ceil(wmForceTokens / 0.8) so the smooth handover always fires before
	 *  the 0.8×-window auto-compaction (see effectiveContextWindow in
	 *  host/intent.js). */
	intentContextWindow: z.number().min(1024).default(250000).volatile(),
	/** Optional fallback route after classification fails when no prior route
	 *  is available; empty = the first candidate. An optional effort pin
	 *  overrides the fallback model's default. */
	intentFallbackRoute: IntentRouteSchema.default({ provider: "", model: "" }).volatile(),

	// --- Constraint recognition + skill annotations (guide §4.1/§4.2) ------
	/** Master switch for the P0 advisory layer (refactor guide §5, phase 1).
	 *  ON = the host may inject ONE `[SWITCHMAN:CONSTRAINTS]` tag line (per
	 *  recognized constraint, source-labeled) plus a `[SWITCHMAN:SKILLS]`
	 *  table of annotated skills near the pools table; the intent
	 *  classifier may additionally return an optional weak-signal
	 *  `constraints` array. OFF = every injection point renders
	 *  "" and the classifier prompt is byte-identical to the pre-feature
	 *  text — dispatch behavior does not change either way (advice only).
	 *  One combined switch by design: both halves ship as a single
	 *  advisory capability; splitting adds settings surface with no
	 *  user-visible benefit until P1 dispatch gating exists. Promoted to
	 *  ON 2026-11-20 (maintainer desktop config). */
	constraintsEnabled: z.boolean().default(true).volatile(),
	/** Open skill registry directory (guide §5.2.2): per-workspace root
	 *  scanned for user/team skills (one subdirectory + SKILL.md each).
	 *  Relative paths resolve against the session working directory;
	 *  empty = the bundled default `<cwd>/.dsh-switchman/skills/`. */
	skillRegistryDir: z.string().default("").volatile(),
	/** Skills tab: the names switched off through the sheet. Enforced on this
	 *  plugin's own candidates by the bundled provider (host/skills.js);
	 *  filesystem skills carry their switch in the SKILL.md frontmatter. */
	skillsDisabled: z.array(z.string()).default([]).volatile(),
	// --- Pool feedback loop (guide §4.5, P1 item 3) ------------------------
	/** Master switch for the pool-feedback loop. ON = one
	 *  [SWITCHMAN:POOLS-FEEDBACK] section (order 10406) may render beside
	 *  the pools table: per-lane skill-load tiers (`never` / `few` /
	 *  `often` — MODEL-VISIBILITY policy, no absolute counts) computed from
	 *  the skill_loaded stats of pool_hint-annotated skills. The DATA
	 *  requires constraintsEnabled (load recording and the annotations are
	 *  gated behind it), so an on/off mismatch simply renders "". OFF
	 *  = the section renders "" on every assembly — zero prompt
	 *  diff. Fail-open: missing stats never block the main
	 *  [SWITCHMAN:POOLS] table. Promoted to ON 2026-11-20 (maintainer
	 *  desktop config). */
	poolFeedbackEnabled: z.boolean().default(true).volatile(),
	// --- Dispatch-result observability (guide §4.5/§4.3, P2 pack B0) -------
	/** Master switch for the pool×model×skill dispatch telemetry. ON = host
	 *  listeners record one bounded record per settled subagent run (success
	 *  vs failure, wall-clock latency, rework repeats) and expose them via
	 *  getDispatchStats() for pack B (differentiation). Counts reach ONLY the
	 *  host logger and the getter — never a model-injection surface
	 *  (MODEL-VISIBILITY). OFF = listeners early-return before any capture:
	 *  zero reads, zero writes, zero pending state. [2026-11-20]-[the
	 *  observability switches (constraintsEnabled, poolFeedbackEnabled,
	 *  dispatchStatsEnabled, poolDifferentiationEnabled) were promoted to
	 *  ON together — the maintainer profile runs all of them; the
	 *  MODEL-VISIBILITY guarantees are unchanged.] */
	dispatchStatsEnabled: z.boolean().default(true).volatile(),
	/** Master switch for the per-lane differentiation advice (guide §5 P2 ②,
	 *  "分池/分 skill 的切换置信度与思考强度差异化", mechanisms §4.3 + §4.5).
	 *  ON = one [SWITCHMAN:POOLS-DIFF] section (order 10407) may render
	 *  beside the pools table: per-lane effort direction (`raise` / `steady`)
	 *  and switch-confidence (`low` / `high`) labels derived from the pack-B0
	 *  dispatch telemetry (host/dispatch-stats.js). ADVICE ONLY — the static
	 *  effort pins and the numeric amortization path stay untouched; lanes
	 *  below the sample floor are omitted (= global defaults). MODEL-VISIBILITY:
	 *  no counts/rates/latencies in the block. The DATA requires
	 *  dispatchStatsEnabled (capture is gated behind it), so an on/off mismatch
	 *  simply renders "". OFF = zero bytes AND zero computation —
	 *  the master switch is checked before any stats read. Promoted to
	 *  ON 2026-11-20 (maintainer desktop config). */
	poolDifferentiationEnabled: z.boolean().default(true).volatile(),
	/** Master switch for the edit-tool feedback watcher (design:
	 *  docs/requirements-and-design/2026-11-21-edit-feedback-watcher-dev-plan.md).
	 *  ON = a tools/post-execute listener rewrites native edit-tool failures
	 *  (FS_EDIT_NOT_FOUND / FS_AMBIGUOUS_EDIT from `edit` and
	 *  `str_replace_editor`) into self-contained corrective feedback —
	 *  per-match excerpts with exact file text and the retry recipe — so the
	 *  model fixes the retry without extra read rounds. Diagnosis only: the
	 *  lenient matcher never writes to disk; the whole listener fails open
	 *  (any internal error passes the original failure through untouched);
	 *  fires ONLY on already-failing calls. OFF = zero listeners, zero reads —
	 *  exactly the pre-feature behavior (bare native errors).
	 *  Promoted to ON 2026-11-21 (fail-open, error-path-only, maintainer
	 *  profile). */
	editFeedbackEnabled: z.boolean().default(true).volatile(),
	// --- Memory (design:
	//  docs/requirements-and-design/2026-12-25-memory-design.md) ------------
	/** Master switch for the memory feature. OFF (the first-release
	 *  default, decided 2026-12-26) mounts no protocol section, no tail
	 *  index and no sw_memory_* tools. The settings page and its memory
	 *  routes stay available either way, so memories can be prepared
	 *  before the feature is switched on. */
	memoryEnabled: z.boolean().default(true).volatile(),
	/** Whether the agent may change memory through the write tools
	 *  (sw_memory_save, sw_memory_forget). OFF = those tools answer
	 *  "memory is read-only"; the settings page keeps full access. */
	memoryAgentWrite: z.boolean().default(true).volatile(),
	/** Maximum number of memory index lines injected per step (project
	 *  and global entries together). 0 injects no index; the tail line
	 *  then only points at sw_memory_list. Uncalibrated default. */
	memoryInjectMax: z.number().min(0).max(50).default(12).volatile(),
	/** Project folders (design:
	 *  docs/requirements-and-design/2026-12-26-project-folders-design.md):
	 *  related directories per workspace, each with an access level
	 *  (read-only / editable / full). ON mounts the sandbox grants, the
	 *  pre-execute guard and the tail list of folders; OFF mounts none of
	 *  them, while the settings page and its routes stay available so
	 *  folders can be prepared before switching on. */
	projectFoldersEnabled: z.boolean().default(true).volatile(),
	// --- Context trim: fully-automatic conversation compression ------------
	/** Master switch for the context-trim layer (design:
	 *  docs/requirements-and-design/2026-11-02-context-trim-port-design.md). OFF disables
	 *  view folding AND metrics sampling entirely; the llm/stream listener
	 *  degrades to a pure pass-through. */
	trimEnabled: z.boolean().default(true).volatile(),
	/** Automation level: "off" = measure only (no banner, no folds),
	 *  "advisory" = expose ctx_trim_fold/ctx_trim_status + the protocol head
	 *  so the session model can fold itself, "auto" = everything plus
	 *  idle-boundary automatic folds (growth gate / pressure / emergency). */
	trimMode: z.union(["off", "advisory", "auto"]).default("auto").volatile(),
	/** Growth gate (tier a): fold when the outbound-view estimate grew this
	 *  much since the last fold. */
	trimGrowthTokens: z.number().min(1000).default(22500).volatile(),
	/** Growth gate companion: the contiguous compressible increment must
	/** Growth gate companion: the contiguous compressible increment must
	 *  also reach this many estimated tokens (chars/4 heuristic).
	 *  [2026-11-20]-[45000 → 55000]-[maintainer desktop calibration: at the
	 *  200k force window 55k ≈ window/3.6 — one larger fold per steady-growth
	 *  hour instead of two smaller ones.] */
	trimIncrementTokens: z.number().min(1000).default(55000).volatile(),
	/** Pressure tier (tier b): fold when view usage reaches this percent of
	 *  the context window (requires a resolvable window; otherwise skipped). */
	trimPressurePercent: z.number().min(5).max(100).default(45).volatile(),
	/** Emergency tier (tier c): forced MECHANICAL fold (no side-model call)
	 *  at this percent of the window; cooldown-gated. */
	trimEmergencyPercent: z.number().min(5).max(100).default(90).volatile(),
	/** Advisory mode speak line: the model is nudged to fold when pressure
	 *  reaches this percent of the window (default sits below the protocol's
	 *  own 80% fold line, nudging while folding headroom is still comfortable). */
	trimAdvisoryPercent: z.number().min(5).max(100).default(50).volatile(),
	/** Advisory mode escalation line: at this percent the nudge escalates to a
	 *  fold-down-this-turn order; must stay above trimAdvisoryPercent (an
	 *  inverted or out-of-range pair falls back to 50/80). */
	trimAdvisoryCriticalPercent: z.number().min(5).max(100).default(80).volatile(),
	/** [2026-11-15]-[advisory critical relief fold]-[at the critical advisory
	 *  line the engine itself performs ONE mechanical (emergency-style) fold,
	 *  90 s cooldown (EMERGENCY_COOLDOWN_MS), instead of only nudging — the
	 *  2026-11-14 turn-25 incident (nudges ignored, 74%→99% in 28 minutes)
	 *  burned the window down to host compaction. Off restores nudge-only
	 *  advisory mode.] */
	trimCriticalRelief: z.boolean().default(true).volatile(),
	/** [2026-11-15]-[per-band nudge repeat]-[a spoken advisory nudge slides
   *  under the growing turn tail and becomes background noise; the repeat
   *  now re-pins the nudge at the new tail this many ms after the last
   *  speak (critical band halves it, floor 45 s). Old behavior: one
   *  repeat per 10 minutes. 5000..3600000 sane; out-of-range falls back
   *  to 120000.] */
	trimAdvisoryRepeatMs: z.number().min(5000).max(3600000).default(120000).volatile(),
	/** [2026-11-15]-[verbose debug log]-[the turn-25 + window-unknown
	 *  incidents both hid inside silent gates that outcomes-only logging
	 *  cannot see. On, every engine step, gate evaluation and decision path
	 *  writes a debug row to decisions.log; off keeps the key decision rows
	 *  only. Exceptions log full detail (message + stack frames) regardless
	 *  of this switch.] [2026-11-20]-[default promoted to ON with the
	 *  maintainer profile.] */
	trimVerboseLog: z.boolean().default(true).volatile(),
	/** [2026-11-07]-[growth/increment constants are absolute tokens
	 *  calibrated for the default 150k effective window]-[scaling
	 *  trimWindowTokens down without scaling trimGrowthTokens /
	 *  trimIncrementTokens proportionally makes the growth tier unreachable
	 *  (a 30k window can never accumulate a 50k increment; observed live:
	 *  growth fired once while emergency fired 17 times). Rule of thumb:
	 *  increment ≈ window/6, growth ≈ window × 0.15 (~25k/22.5k at 150k,
	 *  2026-11-09 steady-growth recalibration — one fold per ~22.5k of new
	 *  work instead of one every ~2 minutes; pressure pins the 50-100k band
	 *  ceiling).]
	 *  [2026-11-14]-[shipped defaults recalibrated to the 200k force
	 *  window]-[increment 45000 ≈ window/4.4, growth 22500 ≈ window × 0.11;
	 *  pressure/emergency 45%/90%, advisory 50%/90%, hard watermark 100k.]
	 *  Effective-window cap for the tier math: tier points are computed
	 *  against min(model-resolved window, cap). 0 = auto (cap follows
	 *  wmForceTokens, so folds always fire ahead of the handover tier). */
	trimWindowTokens: z.number().min(0).default(0).volatile(),
	/** Last N messages of a history are never folded (the live tail the
	 *  next model call reasons over). */
	trimProtectedTail: z.number().min(0).max(100).default(6).volatile(),
	/** Side-model fold cadence cap per rolling hour (emergency mechanical
	 *  folds are exempt; they have their own cooldown). 30 sits just above
	 *  the pure T1 demand of continuous full-rate generation (~27 folds/hour
	 *  at the 22.5k growth cadence and ~170 tok/s output), so it only bites
	 *  on runaway churn; at the old cap of 16 growth consumed the whole
	 *  budget and the ladder starved. */
	trimMaxFoldsPerHour: z.number().min(1).max(60).default(30).volatile(),
	/** Route for the side-model summarizer (L3). Empty = inherit the
	 *  session's current provider/model; an optional effort pin overrides
	 *  the model's automatic recommended effort. */
	trimSideModel: IntentRouteSchema.default({ provider: "", model: "" }).volatile(),
	/** Route for the fold-fallback summarizer. When the primary side route
	 *  (trimSideModel or the inherited session model) fails, raw folds retry
	 *  on this route before degrading to a mechanical fold; ladder folds
	 *  retry but never go mechanical. An optional effort pin overrides the
	 *  model's automatic recommendation. Pick a route with headroom on cooldown,
	 *  risk-control, and concurrency limits. Empty = no fallback leg. */
	trimFoldFallbackModel: IntentRouteSchema.default({ provider: "", model: "" }).volatile(),
	/** T1/T2/T3 ladder folding (docs/ladder-fold.md): master switch for the
	 *  T2/T3 distillation tiers. T1 raw-range folds are governed by
	 *  trimMode; the ladder only adds the summary-maintenance tiers. */
	trimLadderEnabled: z.boolean().default(true).volatile(),
	/** Protect the task-intent segment (the first user message's whole
	 *  segment) from raw folds. true (default) keeps the anti-drift guard;
	 *  false lets the intent segment enter computeFoldableRange's candidate
	 *  span like any other raw content. The system-head clamp is unaffected
	 *  either way. */
	trimProtectTaskIntent: z.boolean().default(true).volatile(),
	/** Ladder T2 gate: minimum active-T1 summary token mass before a T2
	 *  distillation fires (the need signal — bili #379: block count alone
	 *  is not a need signal). */
	trimLadderT2Tokens: z.number().min(1000).default(8000).volatile(),
	/** Ladder T2 companion floor: a T2 distillation merges at least this
	 *  many active T1 blocks (filters degenerate two-block rewrites). */
	trimLadderT2MinBlocks: z.number().min(2).max(200).default(3).volatile(),
	/** Ladder T3 gate: minimum active-T2 summary token mass before a T3
	 *  condensation fires. */
	trimLadderT3Tokens: z.number().min(1000).default(6000).volatile(),
	/** Ladder T3 companion floor: a T3 condensation merges at least this
	 *  many active T2 blocks. */
	trimLadderT3MinBlocks: z.number().min(2).max(200).default(2).volatile(),
	/** Guide §4.6 compress-by-budget: an absolute compress target of
	 *  min(pool_target, current_context × compressBudgetRatio) becomes an
	 *  extra fold tier between pressure and growth, and the advisory
	 *  nudge's fold-down depth derives from the same ratio (0.5 = today's
	 *  "under ~50%" text). OFF, or any unusable input → no budget
	 *  constraint (fail-open = exactly the pre-feature behavior).
	 *  Promoted (2026-11-20): now also on the client settings page and in
	 *  routes BOOLEAN_FIELDS; [2026-11-20]-[default promoted to ON with the
	 *  maintainer profile — OFF keeps the fail-open pre-feature behavior.] */
	trimBudgetEnabled: z.boolean().default(true).volatile(),
	/** Fold-down depth ratio for the budget tier and the advisory nudge
	 *  (guide §4.6: compress target = current × ratio, floored at the
	 *  pool budget). 0.5 keeps the default ON text byte-identical to the
	 *  hard-coded "under ~50%". Bounds mirror the ratio family in the
	 *  wm group (0.1–0.9): below 0.1 the target hugs the post-fold floor
	 *  and thrashes, above 0.9 it can never relieve pressure. */
	compressBudgetRatio: z.number().min(0.1).max(0.9).default(0.5).volatile(),
	/** Explicit ledger state directory (absolute, or relative inside the
	 *  plugin root). Must stay under <dshHome>/.dsh-switchman/state/trim/
	 *  (or the OS temp root, for throwaway test state); anything else is
	 *  refused and the default root is used. Empty =
	 *  <dshHome>/.dsh-switchman/state/trim/. */
	trimStateDir: z.string().default("").volatile(),
	/** Ship committed folds onto the session surface: append the host-style
	 *  shadow-price + surfaceOp replace event pair so folds reach the wire
	 *  even while the host freezes assembled requests. OFF keeps the legacy
	 *  splice-only view (wire=raw banner on frozen dispatches). Auto-noop
	 *  on hosts without the surface mechanism. */
	surfaceFold: z.boolean().default(true).volatile(),
});

/** The six dispatch lanes, in display order. */
export const LANES = ["economy", "mechanical", "main", "hard", "vision", "review"];

/** Settings field name for one lane. */
export const laneField = (lane) => `pool${lane[0].toUpperCase()}${lane.slice(1)}`;

/** Manual-order flag field name for one lane. */
export const laneManualField = (lane) => `${laneField(lane)}Manual`;

/** Per-model effort-pin list field name for one lane. */
export const laneEffortsField = (lane) => `${laneField(lane)}Efforts`;
