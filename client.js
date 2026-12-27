/** Client half of dsh-switchman.
 *
 * One self-contained entry (the client-module system serves exactly one
 * bundle per package; sibling files cannot be synchronously required).
 *
 * Surfaces, all reading the shared "dsh-switchman" locale namespace (zh/en):
 * - Phase 0: the team-autonomy badge in `conversation.session.header.actions`,
 *   extended with the current session's actual model (provider/model@effort)
 *   for subagent sessions (live projection face, shared-snapshot fallback).
 * - Phase 1: a `settings.section` page with a "Language" card:
 *   conversation / code-comment / document language preferences.
 * - Phase 2: a "Dispatch pools & ranking" card on the same page: six lane
 *   pools and a capability ranking edited against the live model catalog
 *   (served by the Host route family), plus the enforcement mode. Every
 *   field shares one staged draft and one atomic fenced save. Selected
 *   routes outside the session's DSH-authorized child models (Host
 *   /authorized route) carry a ⚠ badge plus a one-line hint.
 * - Phase 3: a "Context watermark" card on the same page: tiered token
 *   thresholds (soft/hard/force), the per-read budget, hard-tier behavior,
 *   automatic handover, and the subagent context cap — number inputs with
 *   per-field minimum plus soft<hard<force order validation, folded into
 *   the same staged draft and one atomic save.
 * - Phase 4: an "Agent teams" card on the same page: the teams-mode master
 *   switch, the whitelist-sync sub-switch (teams mode only), and the
 *   whitelist sync status line. The ⚠ unauthorized badges and hint render
 *   only in teams mode (plain subagent dispatch names no routes).
 */

window.__ModuleLoader__.load({
	id: 'dsh-switchman',
	factory(require) {
		const React = require('react');
		const h = React.createElement;

		// ------------------------------------------------------------------
		// Pin the "Auto" group to the top of the app's model pickers.
		//
		// The composer/command pickers (ui-model-selection ModelSelect and
		// PopupSelectView) order provider groups with a compiled-in
		// comparator (`provider-order.ts`) that pins only the deepseek ids
		// and leaves every other group in catalog registration order — which
		// lands our pseudo provider (registered last, by a plugin) at the
		// bottom. There is no extension point, and the asar cannot be
		// patched (ElectronAsarIntegrity), but the comparator reaches us
		// through Array.prototype.toSorted: wrap it and pre-pin our group
		// whenever THAT comparator (identified by its source) is used.
		// Every other toSorted call passes through untouched.
		// ------------------------------------------------------------------
		(function pinAutoGroupTop() {
			const original = Array.prototype.toSorted;
			if (typeof original !== 'function') return;
			Array.prototype.toSorted = function (comparator, ...rest) {
				if (typeof comparator === 'function' && String(comparator).includes('deepseek-official')) {
					return original.call(this, (left, right) =>
						((left?.id === 'dsh-switchman-auto' ? -1 : 0) - (right?.id === 'dsh-switchman-auto' ? -1 : 0))
							|| comparator(left, right), ...rest);
				}
				return original.call(this, comparator, ...rest);
			};
		})();

		/** Locale namespace shared by every dsh-switchman client surface. */
		const NS = 'dsh-switchman';

		/** Settings namespace this bundle's Host half owns (= cordis name). */
		const HOST_NS = 'dsh-switchman';

		// ------------------------------------------------------------------
		// Preference model (Phase 1 languages + Phase 2 dispatch)
		// ------------------------------------------------------------------

		/** Selectable languages. `value` is the stored settings value (BCP-style
		 * tag, ≤48 chars per the Host schema convention); `label` is the native
		 * name, identical in every UI language. */
		const LANGUAGES = [
			{ value: 'en', label: 'English' },
			{ value: 'zh-CN', label: '简体中文' },
			{ value: 'zh-TW', label: '繁體中文' },
			{ value: 'ja', label: '日本語' },
			{ value: 'ko', label: '한국어' },
			{ value: 'es', label: 'Español' },
			{ value: 'fr', label: 'Français' },
			{ value: 'it', label: 'Italiano' },
			{ value: 'pt', label: 'Português' },
			{ value: 'de', label: 'Deutsch' },
			{ value: 'ru', label: 'Русский' },
		];

		/** Interface-language choices for this plugin's own UI: "auto"
		 * follows the DSH app language; any other value forces the plugin
		 * UI into that locale (extra locales resolve from the inline
		 * EXTRA_UI_DICTS table, falling back to English). Labels are
		 * endonyms, identical in every UI language. */
		const UI_LOCALE_OPTIONS = [
			{ value: 'auto', label: 'Auto' },
			{ value: 'en', label: 'English' },
			{ value: 'zh', label: '简体中文' },
			{ value: 'zh-TW', label: '繁體中文' },
			{ value: 'ja', label: '日本語' },
			{ value: 'ko', label: '한국어' },
			{ value: 'de', label: 'Deutsch' },
			{ value: 'es', label: 'Español' },
			{ value: 'fr', label: 'Français' },
			{ value: 'it', label: 'Italiano' },
			{ value: 'pt', label: 'Português' },
			{ value: 'ru', label: 'Русский' },
		];

		/** Repaint signal for the manual interface-locale override: t()
		 * reads an apply()-scope closure variable, so every component that
		 * renders plugin strings subscribes to this tiny store to
		 * re-render when the override changes (the DSH locale store only
		 * fires on app-language changes). Snapshot is a monotonic version
		 * counter; notify never lets one bad listener block the rest. */
		const uiLocaleListeners = new Set();
		let uiLocaleVersion = 0;
		const subscribeUiLocale = (listener) => {
			uiLocaleListeners.add(listener);
			return () => uiLocaleListeners.delete(listener);
		};
		const notifyUiLocale = () => {
			uiLocaleVersion += 1;
			for (const listener of uiLocaleListeners) {
				try {
					listener();
				} catch {
					/* one bad listener never blocks the rest */
				}
			}
		};

		/** Sentinel select value standing for a hand-typed language. */
		const CUSTOM = '__custom__';

		/** Max length of one language value (Host-side convention). */
		const LANG_MAX = 48;

		/** Host-route bridge: the restricted dynamic-module runtime has no
		 * direct network beyond same-origin fetch, so every settings
		 * read/write and the model catalog go through the Host half's
		 * /api/dsh-switchman family. Document-relative on purpose — the
		 * harness serves the GUI with <base href="./">. */
		const API_BASE = 'api/dsh-switchman/';
		async function apiRequest(resource, options) {
			try {
				const response = await fetch(`${API_BASE}${resource}`, {
					method: options?.method ?? 'GET',
					headers:
						options?.body === undefined
							? new Headers()
							: new Headers({ 'content-type': 'application/json' }),
					body: options?.body === undefined ? undefined : JSON.stringify(options.body),
					// Optional AbortSignal (the intent-events long-poll cancels
					// its hold on unmount / session switch).
					signal: options?.signal,
				});
				let body;
				try {
					body = await response.json();
				} catch {
					body = undefined;
				}
				return response.ok
					? { ok: true, value: body }
					: { ok: false, status: response.status, value: body };
			} catch {
				return { ok: false, status: 0 };
			}
		}
		const api = {
			get: (resource, signal) => apiRequest(resource, signal === undefined ? undefined : { signal }),
			post: (resource, body) => apiRequest(resource, { method: 'POST', body }),
			put: (resource, body) => apiRequest(resource, { method: 'PUT', body }),
			delete: (resource) => apiRequest(resource, { method: 'DELETE' }),
		};

		/** The three language fields, in display order. */
		const LANG_FIELDS = ['langConversation', 'langComments', 'langDocs'];

		/** Capability tiers, strongest first ('' = unanchored). */
		const TIERS = ['S', 'A', 'B', 'C'];

		/** Enforcement modes (dictionary keys: enforceOff/Advice/Enforce). */
		const ENFORCE_MODES = ['off', 'advice', 'enforce'];

		/** The six dispatch lanes: settings field per lane, display order.
		 *  manualField = the per-lane manual-order toggle (true = stored
		 *  array order IS the dispatch priority). */
		const POOL_FIELDS = [
			{ field: 'poolEconomy', manualField: 'poolEconomyManual', effortsField: 'poolEconomyEfforts', lane: 'economy' },
			{ field: 'poolMechanical', manualField: 'poolMechanicalManual', effortsField: 'poolMechanicalEfforts', lane: 'mechanical' },
			{ field: 'poolMain', manualField: 'poolMainManual', effortsField: 'poolMainEfforts', lane: 'main' },
			{ field: 'poolHard', manualField: 'poolHardManual', effortsField: 'poolHardEfforts', lane: 'hard' },
			{ field: 'poolVision', manualField: 'poolVisionManual', effortsField: 'poolVisionEfforts', lane: 'vision' },
			{ field: 'poolReview', manualField: 'poolReviewManual', effortsField: 'poolReviewEfforts', lane: 'review' },
		];

		/** Numeric watermark fields: settings field, schema bounds, and the
		 * Host-side default (also the fallback for malformed stored values).
		 * Bounds MUST mirror host/routes.js WM_BOUNDED_NUMBER_FIELDS. */
		const WM_NUMBER_FIELDS = [
			{ field: 'wmSoftTokens', min: 1000, max: 10000000, def: 80000 },
			{ field: 'wmHardTokens', min: 2000, max: 10000000, def: 130000 },
			{ field: 'wmForceTokens', min: 3000, max: 10000000, def: 200000 },
			{ field: 'wmReadBudgetTokens', min: 200, max: 10000000, def: 3500 },
			{ field: 'wmFoldReadCapTokens', min: 1000, max: 10000000, def: 8000 },
			{ field: 'wmSubagentForceTokens', min: 0, max: 10000000, def: 0 },
			{ field: 'wmSubagentWindowRatio', min: 0.1, max: 1, def: 0.75 },
			// Dynamic watermark knobs — MUST mirror host/routes.js
			// WM_BOUNDED_NUMBER_FIELDS (same field/min/max/def quadruples).
			{ field: 'wmDynamicTurnsExpected', min: 1, max: 20, def: 3 },
			{ field: 'wmDynamicLookback', min: 2, max: 50, def: 6 },
			{ field: 'wmDynamicOutPerM', min: 0.1, max: 10000, def: 4 },
			{ field: 'wmDynamicAmortization', min: 1, max: 100, def: 1.75 },
		];

		/** The three thresholds that must keep a strict ascending order. */
		const WM_ORDER_FIELDS = ['wmSoftTokens', 'wmHardTokens', 'wmForceTokens'];

		/** Dictionary keys per numeric watermark row. */
		const WM_ROW_KEYS = {
			wmSoftTokens: { label: 'wmSoftLabel', help: 'wmSoftHelp' },
			wmHardTokens: { label: 'wmHardLabel', help: 'wmHardHelp' },
			wmForceTokens: { label: 'wmForceLabel', help: 'wmForceHelp' },
			wmReadBudgetTokens: { label: 'wmReadBudgetLabel', help: 'wmReadBudgetHelp' },
			wmFoldReadCapTokens: { label: 'wmFoldReadCapLabel', help: 'wmFoldReadCapHelp' },
			wmSubagentForceTokens: {
				label: 'wmSubagentForceLabel',
				help: 'wmSubagentForceHelp',
			},
			wmSubagentWindowRatio: {
				label: 'wmSubagentWindowRatioLabel',
				help: 'wmSubagentWindowRatioHelp',
			},
			wmDynamicTurnsExpected: {
				label: 'wmDynamicTurnsExpectedLabel',
				help: 'wmDynamicTurnsExpectedHelp',
			},
			wmDynamicLookback: {
				label: 'wmDynamicLookbackLabel',
				help: 'wmDynamicLookbackHelp',
			},
			wmDynamicOutPerM: {
				label: 'wmDynamicOutPerMLabel',
				help: 'wmDynamicOutPerMHelp',
			},
			wmDynamicAmortization: {
				label: 'wmDynamicAmortizationLabel',
				help: 'wmDynamicAmortizationHelp',
			},
		};

		/** Intent-routing classifier kinds (design: intent-routing.md §2;
		 *  dictionary keys intentClassifierKind + Chat/Systemone). Two
		 *  explicit channels: chat = llm catalog route, systemone =
		 *  hand-configured decision endpoint + model. */
		const INTENT_KINDS = ['chat', 'systemone'];

		/** Numeric intent fields: settings field, schema minimum, and the
		 * Host-side default (also the fallback for malformed stored values). */
		const INTENT_NUMBER_FIELDS = [
			{ field: 'intentCacheTtlSeconds', min: 0, max: Infinity, def: 300 },
			{ field: 'intentSwitchConfidence', min: 0, max: 100, def: 80 },
			{ field: 'intentTimeoutMs', min: 200, max: Infinity, def: 60000 },
			{ field: 'intentHistoryMessages', min: 1, max: 20, def: 6 },
			{ field: 'intentHistoryMaxChars', min: 200, max: 20000, def: 1200 },
			{ field: 'intentContextWindow', min: 1024, max: Infinity, def: 250000 },
		];

		/** Dictionary keys per numeric intent row. */
		const INTENT_ROW_KEYS = {
			intentCacheTtlSeconds: {
				label: 'intentCacheTtlLabel',
				help: 'intentCacheTtlHelp',
			},
			intentSwitchConfidence: {
				label: 'intentSwitchConfidenceLabel',
				help: 'intentSwitchConfidenceHelp',
			},
			intentTimeoutMs: { label: 'intentTimeoutLabel', help: 'intentTimeoutHelp' },
			intentHistoryMessages: {
				label: 'intentHistoryMessagesLabel',
				help: 'intentHistoryMessagesHelp',
			},
			intentHistoryMaxChars: {
				label: 'intentHistoryMaxCharsLabel',
				help: 'intentHistoryMaxCharsHelp',
			},
			intentContextWindow: {
				label: 'intentContextWindowLabel',
				help: 'intentContextWindowHelp',
			},
		};

		/** Context-trim folding modes (Host config.js trimMode, design:
		 *  docs/requirements-and-design/2026-11-02-context-trim-port-design.md): off =
		 *  never fold, advisory = the model invokes the trim tools,
		 *  auto = automatic idle folds. */
		const TRIM_MODES = ['off', 'advisory', 'auto'];

		/** Numeric trim fields: settings field, schema minimum, and the
		 *  Host-side default (also the fallback for malformed stored
		 *  values). Percent fields cap at 100 like their Host schema.
		 *  MUST mirror host/routes.js TRIM_NUMBER_FIELDS bounds — a field
		 *  coerced server-side but never sent here fails every fenced
		 *  write (and vice versa). */
		const TRIM_NUMBER_FIELDS = [
			{ field: 'trimGrowthTokens', min: 1000, def: 22500 },
			{ field: 'trimIncrementTokens', min: 1000, def: 55000 },
			{ field: 'trimPressurePercent', min: 5, max: 100, def: 45 },
			{ field: 'trimEmergencyPercent', min: 5, max: 100, def: 90 },
			{ field: 'trimAdvisoryPercent', min: 5, max: 100, def: 50 },
			{ field: 'trimAdvisoryCriticalPercent', min: 5, max: 100, def: 80 },
			{ field: 'trimAdvisoryRepeatMs', min: 5000, max: 3600000, def: 120000 },
			{ field: 'trimWindowTokens', min: 0, def: 0 },
			{ field: 'trimProtectedTail', min: 0, max: 100, def: 6 },
			{ field: 'trimMaxFoldsPerHour', min: 1, max: 60, def: 30 },
			{ field: 'trimLadderT2Tokens', min: 1000, def: 8000 },
			{ field: 'trimLadderT2MinBlocks', min: 2, max: 200, def: 3 },
			{ field: 'trimLadderT3Tokens', min: 1000, def: 6000 },
			{ field: 'trimLadderT3MinBlocks', min: 2, max: 200, def: 2 },
			// §4.6 budget tier ratio — mirrors host/routes.js TRIM_NUMBER_FIELDS.
			{ field: 'compressBudgetRatio', min: 0.1, max: 0.9, def: 0.5 },
		];

		/** Memory numbers (design: 2026-12-25-memory-design.md §4.4). MUST
		 *  mirror host/routes.js MEMORY_NUMBER_FIELDS bounds. */
		const MEMORY_NUMBER_FIELDS = [
			{ field: 'memoryInjectMax', min: 0, max: 50, def: 12 },
		];

		/** Dictionary keys per numeric memory row. */
		const MEMORY_ROW_KEYS = {
			memoryInjectMax: {
				label: 'memoryInjectMaxLabel',
				help: 'memoryInjectMaxHelp',
			},
		};

		/** Dictionary keys per numeric trim row. */
		const TRIM_ROW_KEYS = {
			trimGrowthTokens: { label: 'trimGrowthLabel', help: 'trimGrowthHelp' },
			trimIncrementTokens: {
				label: 'trimIncrementLabel',
				help: 'trimIncrementHelp',
			},
			trimPressurePercent: {
				label: 'trimPressureLabel',
				help: 'trimPressureHelp',
			},
			trimEmergencyPercent: {
				label: 'trimEmergencyLabel',
				help: 'trimEmergencyHelp',
			},
			trimAdvisoryPercent: {
				label: 'trimAdvisoryLabel',
				help: 'trimAdvisoryHelp',
			},
			trimAdvisoryCriticalPercent: {
				label: 'trimAdvisoryCriticalLabel',
				help: 'trimAdvisoryCriticalHelp',
			},
			trimAdvisoryRepeatMs: {
				label: 'trimAdvisoryRepeatLabel',
				help: 'trimAdvisoryRepeatHelp',
			},
			trimWindowTokens: {
				label: 'trimWindowLabel',
				help: 'trimWindowHelp',
			},
			trimProtectedTail: {
				label: 'trimProtectedTailLabel',
				help: 'trimProtectedTailHelp',
			},
			trimMaxFoldsPerHour: {
				label: 'trimMaxFoldsPerHourLabel',
				help: 'trimMaxFoldsPerHourHelp',
			},
			trimLadderT2Tokens: {
				label: 'trimLadderT2TokensLabel',
				help: 'trimLadderT2TokensHelp',
			},
			trimLadderT2MinBlocks: {
				label: 'trimLadderT2MinBlocksLabel',
				help: 'trimLadderT2MinBlocksHelp',
			},
			trimLadderT3Tokens: {
				label: 'trimLadderT3TokensLabel',
				help: 'trimLadderT3TokensHelp',
			},
			trimLadderT3MinBlocks: {
				label: 'trimLadderT3MinBlocksLabel',
				help: 'trimLadderT3MinBlocksHelp',
			},
			compressBudgetRatio: {
				label: 'compressBudgetRatioLabel',
				help: 'compressBudgetRatioHelp',
			},
		};

		/** Every settings field this page edits, in mutate order. */
		const ALL_FIELDS = [
			'uiLocale',
			'langScope',
			...LANG_FIELDS,
			'instructionBeforeSystem',
			'instructionAfterSystem',
			'instructionBeforeUser',
			...POOL_FIELDS.map(({ field }) => field),
			...POOL_FIELDS.map(({ manualField }) => manualField),
			...POOL_FIELDS.map(({ effortsField }) => effortsField),
			'modelRank',
			'dispatchEnforce',
			...WM_NUMBER_FIELDS.map(({ field }) => field),
			'wmDenyMode',
			'wmNoFoldTiers',
			'wmAutoHandover',
			'wmSubagentCap',
			'wmDynamicEnabled',
			'wmCacheAdaptive',
			// Promoted config-only gray-release switches (2026-11-20).
			'wmHandoffSplit',
			'costProfileEnabled',
			// Context trim (design: context-trim-port-design.md).
			'trimMode',
			'trimEnabled',
			'trimLadderEnabled',
			'trimBudgetEnabled',
			'trimProtectTaskIntent',
			'trimCriticalRelief',
			'trimVerboseLog',
			'surfaceFold',
			'trimSideModel',
			'trimFoldFallbackModel',
			'trimStateDir',
			...TRIM_NUMBER_FIELDS.map(({ field }) => field),
			'teamsMode',
			'syncWhitelist',
			// Intent recognition (design: intent-routing.md §2).
			'intentEnabled',
			'intentClassifierRoute',
			'intentClassifierEffort',
			'intentClassifierKind',
			'intentClassifierEndpoint',
			'intentClassifierSystemoneModel',
			'intentCandidates',
			...INTENT_NUMBER_FIELDS.map(({ field }) => field),
			'intentFallbackRoute',
			// Constraint recognition (guide §4.1/§4.2).
			'constraintsEnabled',
			'skillRegistryDir',
			'poolFeedbackEnabled',
			// Dispatch-result observability (guide §4.5, P2 pack B0).
			'dispatchStatsEnabled',
			// Per-lane differentiation advice (guide §5 P2 ②).
			'poolDifferentiationEnabled',
		// Edit-tool feedback watcher (mirrors host/config.js
		// editFeedbackEnabled).
		'editFeedbackEnabled',
		// Memory feature (design: 2026-12-25-memory-design.md §4.4).
		'memoryEnabled',
		'memoryAgentWrite',
		'memoryInjectMax',
		// Project folders (design: 2026-12-26-project-folders-design.md).
		'projectFoldersEnabled',
	];

		/** Settings-page tabs: each entry owns a disjoint slice of ALL_FIELDS.
		 * The union MUST equal ALL_FIELDS with no key twice (asserted by
		 * scripts/test/settings-fields-parity.test.mjs). Order is tab order.
		 * Invariant rationale: a per-tab dirty check and a per-tab save
		 * both read `fields`; a key that is missing here would be edited
		 * but never saved, and a duplicated key would make two tabs
		 * report dirty for one write. */
		const TAB_GROUPS = [
		{
			id: 'general',
			labelKey: 'tabGeneral',
			fields: [
				...LANG_FIELDS,
				'uiLocale',
				'langScope',
			],
		},
		{
			id: 'instructions',
			labelKey: 'tabInstructions',
			fields: ['instructionBeforeSystem', 'instructionAfterSystem', 'instructionBeforeUser'],
		},
		{
			id: 'dispatch',
			labelKey: 'tabDispatch',
			fields: [
				...POOL_FIELDS.map(({ field }) => field),
				...POOL_FIELDS.map(({ manualField }) => manualField),
				...POOL_FIELDS.map(({ effortsField }) => effortsField),
				'modelRank',
				'dispatchEnforce',
			],
		},
		{
			id: 'intent',
			labelKey: 'tabIntent',
			fields: [
				'intentEnabled',
				'intentClassifierRoute',
				'intentClassifierEffort',
				'intentClassifierKind',
				'intentClassifierEndpoint',
				'intentClassifierSystemoneModel',
				'intentCandidates',
				...INTENT_NUMBER_FIELDS.map(({ field }) => field),
				'intentFallbackRoute',
			],
		},
		{
			id: 'constraints',
			labelKey: 'tabConstraints',
			fields: [
				'constraintsEnabled',
				'skillRegistryDir',
				'poolFeedbackEnabled',
				'dispatchStatsEnabled',
				'poolDifferentiationEnabled',
				'editFeedbackEnabled',
			],
		},
		{
			id: 'watermark',
			labelKey: 'tabWatermark',
			fields: [
				...WM_NUMBER_FIELDS.map(({ field }) => field),
				'wmDenyMode',
				'wmNoFoldTiers',
				'wmAutoHandover',
				'wmSubagentCap',
				'wmDynamicEnabled',
				'wmCacheAdaptive',
				'wmHandoffSplit',
				'costProfileEnabled',
			],
		},
		{
			id: 'trim',
			labelKey: 'tabTrim',
			fields: [
				'trimMode',
				'trimEnabled',
				'trimLadderEnabled',
				'trimBudgetEnabled',
				'trimProtectTaskIntent',
				'trimCriticalRelief',
				'trimVerboseLog',
				'surfaceFold',
				'trimSideModel',
				'trimFoldFallbackModel',
				'trimStateDir',
				...TRIM_NUMBER_FIELDS.map(({ field }) => field),
			],
		},
		{
			id: 'teams',
			labelKey: 'tabTeams',
			fields: [
				'teamsMode',
				'syncWhitelist',
			],
		},
		// The MCP tab owns no switchman field (an empty `fields` keeps the
		// parity invariant): it edits DSH's mcp-manager servers through its
		// own load/draft/save cycle and reports only its dirty flag.
		{
			id: 'mcp',
			labelKey: 'tabMcp',
			fields: [],
		},
		// The Skills tab likewise owns no switchman field: it lists DSH's
		// skill registry and writes each change at once through its own
		// routes, which answer with the fresh list.
		{
			id: 'skills',
			labelKey: 'tabSkills',
			fields: [],
		},
		// The Memory tab owns the three memory switches through the page's
		// own load/draft/save cycle; the manager below the switches writes
		// each change at once through its own routes (like Skills).
		{
			id: 'memory',
			labelKey: 'tabMemory',
			fields: ['memoryEnabled', 'memoryAgentWrite', 'memoryInjectMax'],
		},
		// Project folders: the switch goes through the page's own save cycle;
		// the folder manager below it writes each change at once through its
		// own routes (like the memory manager).
		{
			id: 'projects',
			labelKey: 'tabProjects',
			fields: ['projectFoldersEnabled'],
		},
	];
		/** id -> tab spec, for the per-tab lookups in the page component. */
		const TAB_BY_ID = Object.fromEntries(
			TAB_GROUPS.map((tab) => [tab.id, tab]),
		);

		/** Stable identity of one provider/model route. */
		const routeKey = (route) => `${route.provider}\0${route.model}`;

		/** One well-formed {provider, model[, effort]} route, or null. */
		function sanitizeRoute(route, allowEffort = false) {
			if (route === null || typeof route !== 'object') return null;
			if (typeof route.provider !== 'string' || route.provider === '') return null;
			if (typeof route.model !== 'string' || route.model === '') return null;
			// Preserve effort only for settings routes that expose a dedicated pin.
			const out = { provider: route.provider, model: route.model };
			if (allowEffort && typeof route.effort === 'string' && route.effort !== '') out.effort = route.effort;
			return out;
		}

		/** One well-formed rank entry ({provider, model[, tier]}), or null;
		 * an unknown tier is dropped rather than the whole entry. */
		function sanitizeRankEntry(entry) {
			const route = sanitizeRoute(entry);
			if (route === null) return null;
			return typeof entry.tier === 'string' && TIERS.includes(entry.tier)
				? { ...route, tier: entry.tier }
				: route;
		}

		/** Reasoning-effort fallback tiers (used when wire metadata is
		 * unavailable for a model); the real list follows wire
		 * reasoning.efforts. */
		const EFFORTS = ['low', 'medium', 'high'];

		/** One well-formed effort entry ({provider, model, effort}), or null. */
		function sanitizeEffortEntry(entry) {
			const route = sanitizeRoute(entry);
			if (route === null) return null;
			return typeof entry.effort === 'string' && entry.effort !== ''
				? { ...route, effort: entry.effort }
				: null;
		}

		/** One well-formed intent candidate ({provider, model[, effort][,
		 * note]}) — the design's IntentCandidateSchema — or null; blank
		 * effort/note fields are dropped rather than kept. */
		function sanitizeIntentCandidate(entry) {
			if (entry === null || typeof entry !== 'object') return null;
			const provider =
				typeof entry.provider === 'string' ? entry.provider.trim() : '';
			const model = typeof entry.model === 'string' ? entry.model.trim() : '';
			const id =
				typeof entry.id === 'string' && entry.id.trim() !== ''
					? entry.id.trim()
					: '';
			// Only identified rows (preset or custom) may live without a
			// route — a preset still waiting for its model must survive the
			// snapshot round-trip instead of being dropped like junk.
			if (id === '' && (provider === '' || model === '')) return null;
			const candidate = {
				id,
				preset: entry.preset === true,
				enabled: entry.enabled !== false,
				provider,
				model,
				note: typeof entry.note === 'string' ? entry.note : '',
			};
			if (typeof entry.label === 'string' && entry.label !== '')
				candidate.label = entry.label;
			if (typeof entry.effort === 'string' && entry.effort !== '')
				candidate.effort = entry.effort;
			return candidate;
		}

		/** Is `value` one of the predefined candidates? */
		function isCandidate(value) {
			return LANGUAGES.some((language) => language.value === value);
		}

		/** Human display for a stored value: "简体中文 (zh-CN)", or the raw
		 * string when it is a custom value. */
		function formatLanguage(value) {
			if (value === '') return '';
			const known = LANGUAGES.find((language) => language.value === value);
			return known === undefined ? value : `${known.label} (${known.value})`;
		}

		/** Suggested conversation language for one UI locale id: 'zh' maps to
		 * the zh-CN candidate, a matching candidate id maps to itself, anything
		 * else falls back to English. Display-only advice — never written. */
		function suggestFromUiLocale(id) {
			if (id === 'zh') return 'zh-CN';
			return isCandidate(id) ? id : 'en';
		}

		/** Read every field this page edits off a form snapshot, coerced to
		 * shape ('' / [] / numeric / boolean / enum defaults when unset or
		 * malformed). */
		function readCurrent(snapshot) {
			// Form state carries the Host snapshot under `values` (the
			// original configForms shape used `.value`; keep a fallback so
			// a shape regression degrades instead of silently blanking).
			const value = snapshot.values ?? snapshot.value;
			const string = (field) =>
				typeof value?.[field] === 'string' ? value[field] : '';
			const routes = (field) =>
				Array.isArray(value?.[field])
					? value[field].map(sanitizeRoute).filter(Boolean)
					: [];
			const efforts = (field) =>
				Array.isArray(value?.[field])
					? value[field].map(sanitizeEffortEntry).filter(Boolean)
					: [];
			const number = ({ field, def }) =>
				typeof value?.[field] === 'number' && Number.isFinite(value[field])
					? value[field]
					: def;
			const bool = (field, def) =>
				typeof value?.[field] === 'boolean' ? value[field] : def;
			return {
				// Interface-locale enum (a missing/invalid host snapshot
				// always presents as "auto"), then the scope enum (same
				// fallback to "global"). Both sit first to mirror save()'s
				// desired object; equality itself is canonical()-based, so
				// key order is not load-bearing.
				uiLocale: UI_LOCALE_OPTIONS.some((option) => option.value === value?.uiLocale)
					? value.uiLocale
					: 'auto',
				langScope: value?.langScope === 'project' ? 'project' : 'global',
				langConversation: string('langConversation'),
				langComments: string('langComments'),
				langDocs: string('langDocs'),
				instructionBeforeSystem: string('instructionBeforeSystem'),
				instructionAfterSystem: string('instructionAfterSystem'),
				instructionBeforeUser: string('instructionBeforeUser'),
				...Object.fromEntries(
					POOL_FIELDS.map(({ field }) => [field, routes(field)]),
				),
				...Object.fromEntries(
					POOL_FIELDS.map(({ field, manualField }) => [
						manualField,
						bool(manualField, false),
					]),
				),
				...Object.fromEntries(
					POOL_FIELDS.map(({ effortsField }) => [
						effortsField,
						efforts(effortsField),
					]),
				),
				modelRank: Array.isArray(value?.modelRank)
					? value.modelRank.map(sanitizeRankEntry).filter(Boolean)
					: [],
				dispatchEnforce: ENFORCE_MODES.includes(value?.dispatchEnforce)
					? value.dispatchEnforce
					: 'advice',
				...Object.fromEntries(
					WM_NUMBER_FIELDS.map((spec) => [spec.field, number(spec)]),
				),
				wmDenyMode: value?.wmDenyMode === 'deny' ? 'deny' : 'cap',
				wmNoFoldTiers: value?.wmNoFoldTiers === 'inherit' ? 'inherit' : 'derive',
				wmAutoHandover: bool('wmAutoHandover', true),
				wmSubagentCap: bool('wmSubagentCap', true),
				wmDynamicEnabled: bool('wmDynamicEnabled', false),
				wmCacheAdaptive: bool('wmCacheAdaptive', false),
				wmHandoffSplit: bool('wmHandoffSplit', false),
				costProfileEnabled: bool('costProfileEnabled', false),
				// Context trim (design: context-trim-port-design.md).
				trimMode: TRIM_MODES.includes(value?.trimMode)
					? value.trimMode
					: 'auto',
				trimEnabled: bool('trimEnabled', true),
				trimLadderEnabled: bool('trimLadderEnabled', true),
				trimBudgetEnabled: bool('trimBudgetEnabled', false),
				trimProtectTaskIntent: bool('trimProtectTaskIntent', true),
				trimCriticalRelief: bool('trimCriticalRelief', true),
				trimVerboseLog: bool('trimVerboseLog', false),
				surfaceFold: bool('surfaceFold', true),
				trimSideModel:
					sanitizeRoute(value?.trimSideModel, true) ??
					({ provider: '', model: '' }),
					trimFoldFallbackModel:
					sanitizeRoute(value?.trimFoldFallbackModel, true) ??
						({ provider: '', model: '' }),
				trimStateDir: string('trimStateDir'),
				...Object.fromEntries(
					TRIM_NUMBER_FIELDS.map((spec) => [spec.field, number(spec)]),
				),
				teamsMode: bool('teamsMode', false),
				syncWhitelist: bool('syncWhitelist', false),
				// Intent recognition (design: intent-routing.md §2): route
				// objects degrade to the frozen empty-route default; the
				// candidate array follows the pool-array sanitizers.
				intentEnabled: bool('intentEnabled', false),
				intentClassifierRoute:
					sanitizeRoute(value?.intentClassifierRoute) ??
					({ provider: '', model: '' }),
				intentClassifierEffort: string('intentClassifierEffort'),
				intentClassifierKind: INTENT_KINDS.includes(
					value?.intentClassifierKind,
				)
					? value.intentClassifierKind
					: 'chat',
				intentClassifierEndpoint: string('intentClassifierEndpoint'),
				intentClassifierSystemoneModel: string('intentClassifierSystemoneModel'),
				intentCandidates: Array.isArray(value?.intentCandidates)
					? value.intentCandidates.map(sanitizeIntentCandidate).filter(Boolean)
					: [],
				...Object.fromEntries(
					INTENT_NUMBER_FIELDS.map((spec) => [spec.field, number(spec)]),
				),
				intentFallbackRoute:
					sanitizeRoute(value?.intentFallbackRoute, true) ??
					({ provider: '', model: '' }),
				// Constraint recognition (guide §4.1/§4.2).
				constraintsEnabled: bool('constraintsEnabled', false),
				skillRegistryDir: string('skillRegistryDir'),
				poolFeedbackEnabled: bool('poolFeedbackEnabled', false),
				dispatchStatsEnabled: bool('dispatchStatsEnabled', false),
			poolDifferentiationEnabled: bool('poolDifferentiationEnabled', false),
			editFeedbackEnabled: bool('editFeedbackEnabled', false),
			// Memory feature: OFF by default, the agent write switch ON
			// (decided 2026-12-26; design §7).
			memoryEnabled: bool('memoryEnabled', true),
			memoryAgentWrite: bool('memoryAgentWrite', true),
			projectFoldersEnabled: bool('projectFoldersEnabled', true),
			...Object.fromEntries(
				MEMORY_NUMBER_FIELDS.map((spec) => [spec.field, number(spec)]),
			),
		};
		}

		/** Canonical serialization for equality: auto pools compare as sets
		 * (order irrelevant) while manual pools compare as ordered sequences
		 * (their order IS the dispatch priority), the ranking as an ordered
		 * tier-annotated sequence, everything else verbatim (numbers as
		 * numbers — never their input-string forms). */
		function canonical(values, keys) {
			// `keys` optionally projects one tab's fields out of the full
			// object (per-tab dirty check). The projection reuses the
			// full canonical form so every normalizer below (route and
			// effort cleaning, rank ordering) applies unchanged.
			const full = JSON.stringify({
				langScope: values.langScope,
				langConversation: values.langConversation,
				langComments: values.langComments,
				langDocs: values.langDocs,
				instructionBeforeSystem: values.instructionBeforeSystem,
				instructionAfterSystem: values.instructionAfterSystem,
				instructionBeforeUser: values.instructionBeforeUser,
				uiLocale: values.uiLocale,
				...Object.fromEntries(
					POOL_FIELDS.map(({ field, manualField }) => [
						field,
						values[manualField]
							? values[field].map(routeKey)
							: values[field].map(routeKey).sort(),
					]),
				),
				...Object.fromEntries(
					POOL_FIELDS.map(({ manualField }) => [
						manualField,
						values[manualField],
					]),
				),
				...Object.fromEntries(
					POOL_FIELDS.map(({ effortsField }) => [
						effortsField,
						values[effortsField]
							.map((entry) => `${routeKey(entry)}\0${entry.effort}`)
							.sort()
							.join('|'),
					]),
				),
				modelRank: values.modelRank
					.map((entry) => `${routeKey(entry)}\0${entry.tier ?? ''}`)
					.join('|'),
				dispatchEnforce: values.dispatchEnforce,
				...Object.fromEntries(
					WM_NUMBER_FIELDS.map(({ field }) => [field, values[field]]),
				),
				wmDenyMode: values.wmDenyMode,
				wmNoFoldTiers: values.wmNoFoldTiers,
				wmAutoHandover: values.wmAutoHandover,
				wmSubagentCap: values.wmSubagentCap,
				wmDynamicEnabled: values.wmDynamicEnabled,
				wmCacheAdaptive: values.wmCacheAdaptive,
				wmHandoffSplit: values.wmHandoffSplit,
				costProfileEnabled: values.costProfileEnabled,
				trimMode: values.trimMode,
				trimEnabled: values.trimEnabled,
				trimLadderEnabled: values.trimLadderEnabled,
				trimBudgetEnabled: values.trimBudgetEnabled,
				trimProtectTaskIntent: values.trimProtectTaskIntent,
				trimCriticalRelief: values.trimCriticalRelief,
				trimVerboseLog: values.trimVerboseLog,
				surfaceFold: values.surfaceFold,
				trimSideModel: `${routeKey(values.trimSideModel)}\0${values.trimSideModel.effort ?? ''}`,
				trimFoldFallbackModel: `${routeKey(values.trimFoldFallbackModel)}\0${values.trimFoldFallbackModel.effort ?? ''}`,
			trimStateDir: values.trimStateDir,
			...Object.fromEntries(
				TRIM_NUMBER_FIELDS.map(({ field }) => [field, values[field]]),
			),
			...Object.fromEntries(
				MEMORY_NUMBER_FIELDS.map(({ field }) => [field, values[field]]),
			),
			teamsMode: values.teamsMode,
			syncWhitelist: values.syncWhitelist,
			// Intent recognition: routes compare as route keys, the
				// candidate array as an ordered sequence (list order is the
				// classifier's #1..#n numbering), everything else verbatim.
				intentEnabled: values.intentEnabled,
				intentClassifierRoute: routeKey(values.intentClassifierRoute),
				intentClassifierEffort: values.intentClassifierEffort,
				intentClassifierKind: values.intentClassifierKind,
				intentClassifierEndpoint: values.intentClassifierEndpoint,
				intentClassifierSystemoneModel: values.intentClassifierSystemoneModel,
				intentCandidates: values.intentCandidates
					.map(
						(entry) =>
							`${entry.id ?? ''}\0${entry.enabled === false ? '0' : '1'}\0${routeKey(entry)}\0${entry.effort ?? ''}\0${entry.note ?? ''}`,
					)
					.join('|'),
				...Object.fromEntries(
					INTENT_NUMBER_FIELDS.map(({ field }) => [field, values[field]]),
				),
				intentFallbackRoute: `${routeKey(values.intentFallbackRoute)}\0${values.intentFallbackRoute.effort ?? ''}`,
				constraintsEnabled: values.constraintsEnabled,
				skillRegistryDir: values.skillRegistryDir,
				poolFeedbackEnabled: values.poolFeedbackEnabled,
				dispatchStatsEnabled: values.dispatchStatsEnabled,
			poolDifferentiationEnabled: values.poolDifferentiationEnabled,
			editFeedbackEnabled: values.editFeedbackEnabled,
			memoryEnabled: values.memoryEnabled,
			memoryAgentWrite: values.memoryAgentWrite,
			projectFoldersEnabled: values.projectFoldersEnabled,
		});
			if (!keys) return full;
			const plain = JSON.parse(full);
			return JSON.stringify(keys.map((key) => [key, plain[key]]));
		}


		/** Index one catalog answer: route key → display metadata. Models are
		 * keyed by `id` (the sessionController wire shape: {id, name}) with
		 * the group id as provider; the flattened `model` shape is accepted
		 * too. The switchman pseudo "Auto" group pins to the top (stable
		 * sort keeps every other group in wire order). */
		function indexCatalog(groups) {
			const index = new Map();
			const ordered = (Array.isArray(groups) ? groups : []).slice().sort(
				(a, b) => (a?.id === 'dsh-switchman-auto' || a?.provider === 'dsh-switchman-auto' ? 0 : 1)
					- (b?.id === 'dsh-switchman-auto' || b?.provider === 'dsh-switchman-auto' ? 0 : 1),
			);
			for (const group of ordered) {
				const providerName = group.name ?? group.id ?? '';
				for (const model of Array.isArray(group.models) ? group.models : []) {
					const provider = model.provider ?? group.id;
					const modelId = model.model ?? model.id;
					if (typeof provider !== 'string' || typeof modelId !== 'string')
						continue;
					index.set(routeKey({ provider, model: modelId }), {
						provider,
						model: modelId,
						providerName: providerName || provider,
						modelName: model.name ?? modelId,
						reasoning:
							model.reasoning !== null &&
							typeof model.reasoning === 'object'
								? model.reasoning
								: undefined,
					});
				}
			}
			return index;
		}

		/** Parse the /authorized answer (the session's DSH-authorized child
		 *  models) into { enabled, keys } — null when unknown: a failed
		 *  fetch, an unreadable service (both fields null), or a malformed
		 *  shape all degrade to "no badges, no hint". A readable-but-empty
		 *  whitelist yields keys = empty Set (every selected route drifts). */
		function parseAuthorized(value) {
			if (value === null || typeof value !== 'object') return null;
			if (value.enabled !== true && value.enabled !== false) return null;
			if (!Array.isArray(value.routes)) return null;
			const keys = new Set();
			for (const route of value.routes) {
				const clean = sanitizeRoute(route);
				if (clean !== null) keys.add(routeKey(clean));
			}
			return { enabled: value.enabled, keys };
		}

		/** Checkbox rows for one pool: every live catalog model, checked or
		 *  not, plus this pool's saved routes that left the catalog (still
		 *  removable — mirrors the shipped model-selection page). */
		function poolRows(pool, catalogIndex) {
			const selected = new Set(pool.map(routeKey));
			const rows = [];
			let providerName = null;
			for (const meta of catalogIndex.values()) {
				if (meta.providerName !== providerName) {
					providerName = meta.providerName;
					rows.push({ header: providerName });
				}
				rows.push({ ...meta, selected: selected.has(routeKey(meta)) });
			}
			const extras = pool
				.filter((route) => !catalogIndex.has(routeKey(route)))
				.map((route) => ({
					provider: route.provider,
					model: route.model,
					providerName: route.provider,
					modelName: route.model,
					available: false,
					selected: true,
				}));
			return { rows, extras };
		}

		/** The rank editor's display list: saved ranking first (stored order),
		 * then every universe member not yet ranked in catalog order with
		 * saved-unavailable last. Universe = all pool selections ∪ the saved
		 * ranking (opencode semantics the Host side consumes). */
		function rankDisplay(values, catalogIndex) {
			const ranked = values.modelRank.map((entry) => ({ ...entry }));
			const rankedKeys = new Set(ranked.map(routeKey));
			const universe = new Map();
			for (const { field } of POOL_FIELDS)
				for (const route of values[field]) universe.set(routeKey(route), route);
			for (const entry of ranked) universe.set(routeKey(entry), entry);
			const tail = [];
			for (const meta of catalogIndex.values()) {
				const key = routeKey(meta);
				if (!rankedKeys.has(key) && universe.has(key))
					tail.push({ provider: meta.provider, model: meta.model });
			}
			for (const [key, route] of universe)
				if (!rankedKeys.has(key) && !catalogIndex.has(key))
					tail.push({ provider: route.provider, model: route.model });
			return [...ranked, ...tail];
		}

		/** Serialize a display list back into the stored modelRank shape
		 * (tier omitted when unset). Mirrors the Host coerce (cleanRank):
		 * trim both keys, drop rows with a blank provider/model — shipping
		 * one fails the whole payload with 400 "invalid values payload". */
		const rankValue = (display) =>
			display
				.map((entry) => ({
					provider: String(entry.provider ?? '').trim(),
					model: String(entry.model ?? '').trim(),
					...(entry.tier ? { tier: entry.tier } : {}),
				}))
				.filter((entry) => entry.provider !== '' && entry.model !== '');

		// ------------------------------------------------------------------
		// Dictionaries
		// ------------------------------------------------------------------

		/** zh/en dictionaries; keys are stable, values follow the UI language. */
		const DICTS = {
			zh: {
				badge: '自主决策',
				badgeTip:
					'dsh-switchman：自主智能体编排规程已运行时注入到每个会话（能自己做的尽量自己做，适合派发时才派发）——不修改任何内置预设，自定义预设同样生效',
				handoverActive: '交接进行中',
				handoverPhaseBackup: '写入交接文档',
				handoverPhaseCompacting: '压缩上下文',
				handoverPhaseContinuation: '唤醒续接',
				handoverActiveTip:
					'Switchman 正在后台交接：写入交接文档并压缩上下文，完成后自动继续任务；期间会话静止属正常现象。',
				visionHintNeedsPool:
					'当前模型不支持读图：请在 dsh-switchman 设置中配置「视觉池」模型，之后用 /vision 发送图片。',
				visionHintUseVision:
					'当前模型不支持读图：图片请用 /vision 发送（将自动派发视觉池读取）。',
				visionAutoConverted:
					'图片直发被拒：已自动改用 /vision 重发（由视觉池读取）。',
				settingsTitle: 'dsh-switchman',
				panelLabel: 'Switchman 调度中心',
				settingsDescription: '配置 dsh-switchman 的各项偏好。',
				langSectionTitle: '语言偏好',
				langSectionDescription:
					'控制智能体的对话、代码注释与文档撰写语言。',
				langScopeLabel: '语言作用域',
				langScopeHelp: '选择这三项语言偏好的存放位置。',
				langScopeGlobal: '全局（本 profile）',
				langScopeProject: '按项目（.switchman/lang.json）',
				langProjectNote:
					'按项目模式：各项目读取自身的 .switchman/lang.json；首次询问的答案会写入该文件，文件不存在时每个会话都会询问。以下三项仅在全局模式生效。',
				langConversationLabel: '对话语言',
				langConversationHelp:
					'智能体回复与讨论使用的语言；未设置时会在首次使用时询问一次并记住。',
				langCommentsLabel: '代码注释语言',
				langCommentsHelp: '智能体编写代码注释使用的语言。',
				langDocsLabel: '文档语言',
				langDocsHelp: '智能体撰写文档使用的语言。',
				followConversation: '跟随对话语言',
				notSetAsk: '未设置（首次使用时询问）',
				customLanguage: '自定义…',
				customLanguagePlaceholder: '语言名称或 BCP 标签',
				customLanguageRequired: '请输入自定义语言（1–48 个字符）。',
				currentValue: '当前：{value}',
				currentValueUnset: '当前：未设置',
				suggestedValue: '建议：{value}',
				save: '保存',
				saving: '保存中…',
				discard: '放弃修改',
				saveFailed: '本部署没有接受这些值，已保留供你修改。',
				saveConflict: '设置已在其他位置更新。请放弃修改后重试。',
				formLoading: '正在加载设置…',
				formUnavailable: '该插件当前未加载，暂时无法配置。',
				formReadOnly: '本部署的设置为只读。',
				dispatchSectionTitle: '派发池与模型排序',
				dispatchSectionDescription:
					'按任务复杂度把模型分组进六个派发池，并维护能力排序；仅影响 dsh-switchman 的委派调度。',
				dispatchProgress: '已配置 {pools}/6 池 · 排名 {ranked} 项 · 模式 {mode}',
				poolEconomyTitle: '轻量池 · economy',
				poolEconomyDesc: '轻量批量与低复杂度任务',
				poolMechanicalTitle: '机械池 · mechanical',
				poolMechanicalDesc: '机械改写与模板化操作',
				poolMainTitle: '主力池 · main',
				poolMainDesc: '常规编码与日常任务',
				poolHardTitle: '高难池 · hard',
				poolHardDesc: '高难推理与大规模重构',
				poolVisionTitle: '多模态池 · vision',
				poolVisionDesc: '图像等多模态输入任务',
				poolReviewTitle: '复审池 · review',
				poolReviewDesc: '只读复审与独立验证',
				poolSelectAll: '全选',
				poolClear: '清空',
				poolEmpty: '暂无候选模型',
				poolManualLabel: '手动序',
				poolManualHelp:
					'开启后按列表顺序派发（首个即首选）；未开启按能力排序自动排。',
				poolManualSelected: '已选 · 派发优先序',
				poolManualAddable: '可添加',
				poolMoveTop: '登顶',
				poolMoveUp: '上移',
				poolMoveDown: '下移',
				poolRemoveOne: '移除',
				poolEffortFollow: '跟随泳道',
				poolEffortLabel: '思考强度',
				poolEffortHelp:
					'手动指定该模型的思考强度，派发时优先于泳道默认',
				catalogLoading: '正在加载模型目录…',
				catalogLoadFailed: '无法加载模型目录。',
				catalogRetry: '重试',
				catalogPartial: '部分模型提供方暂时无法加载；已保存的选择仍可移除。',
				catalogEmpty: '当前没有模型提供方公布模型。',
				catalogUnavailableGroup: '已保存但当前不可用',
				catalogUnavailable: '当前不可用',
				unauthorizedBadge: '未在 DSH 设置的子智能体模型选择授权列表中',
				unauthorizedHint:
					'标有 ⚠ 的模型未在 DSH 设置 → 子智能体 → 模型选择 中授权，Agent 显式指定它们会被拒绝；去 DSH 设置授权，或让 Agent 走隐式派发。',
				rankTitle: '能力排序',
				rankDescription:
					'序号即能力序（最强在前），可为每项锚定 S/A/B/C 档。列表为六池选中 ∪ 已有排序；任意编辑都会固化当前显示顺序。',
				rankEmpty: '先在上方池中勾选模型，排序列表会自动出现。',
				rankTier: '档位',
				rankTierNone: '—',
				rankMoveUp: '上移',
				rankMoveDown: '下移',
				rankRemove: '移出排序',
				enforceLabel: '执行模式',
				enforceOff: '关闭',
				enforceAdvice: '建议',
				enforceEnforce: '强制',
				enforceHelpOff: '不向委派注入任何池子指引。',
				enforceHelpAdvice: '池子指引作为建议注入，模型可自行偏离。',
				enforceHelpEnforce: '池子指引作为硬约束注入，偏离会被拒绝。',
				wmSectionTitle: '上下文水位',
				wmSectionDescription:
					'按 token 用量分级收紧行为：建议、限读与收尾、自动交接。',
				wmSoftLabel: '建议水位（soft）',
				wmSoftHelp: '达到后出现横幅提示，并建议委派与整理上下文。',
				wmHardLabel: '硬水位（hard）',
				wmHardHelp: '达到后读取预算收紧，并建议收尾当前工作。',
				wmForceLabel: '强制水位（force）',
				wmForceHelp: '达到后建议写交接文档并压缩（可设为自动）。',
				wmReadBudgetLabel: '单次读取预算',
				wmReadBudgetHelp: '每次读取的 token 预算；每轮上限为其两倍。',
				wmFoldReadCapLabel: '裁剪模式单次读取上限',
				wmFoldReadCapHelp: '开启上下文裁剪时，单次 read/glob/grep 结果的上限（token）：超出的结果只保留前一部分，并提示用更小的范围（下一个 offset/limit 或更窄的查询）在同一轮内继续读取；不会拒绝后续读取。默认 8000。',
				wmNumberInvalid: '请输入不小于 {min} 的整数。',
				wmNumberInvalidMax: '请输入 {min} 到 {max} 之间的数。',
				wmOrderInvalid: '三档水位需严格递增：soft < hard < force。',
				wmDenyModeLabel: '硬档行为',
				wmDenyModeCap: '限流放行',
				wmDenyModeDeny: '直接拒绝',
				wmDenyModeHelpCap: '超出读预算的调用放行，但记录警示。',
				wmDenyModeHelpDeny: '超出读预算的调用直接拒绝。',
				wmNoFoldTiersLabel: '关闭折叠时的档位',
				wmNoFoldTiersDerive: '按规则推导',
				wmNoFoldTiersInherit: '沿用上面的数值',
				wmNoFoldTiersHelpDerive:
					'未开启折叠时：强制档取 wmForceTokens 的 90%，硬档取 wmHardTokens 的 90%（不超过推导后的强制档），软档取 wmSoftTokens 与「会话起始 + 20k」中较小者。只会提前，不会推迟。',
				wmNoFoldTiersHelpInherit: '未开启折叠时，三档直接使用上面填写的数值。',
				wmAutoHandoverLabel: '自动交接',
				wmAutoHandoverHelp: '达到强制水位时自动写交接文档并压缩，无需手动确认。',
				wmSubagentTitle: '子智能体',
				wmSubagentCapLabel: '子智能体上下文上限',
				wmSubagentCapHelp:
					'开启后子智能体可用下方独立强制阈值；关闭则完全跟随上方三档水位。',
				wmSubagentForceLabel: '子智能体强制阈值',
				wmSubagentForceHelp:
					'仅覆盖子智能体的 force 档（soft/hard 与主会话共用）；0 = 跟随上方强制水位。',
				wmSubagentWindowRatioLabel: '子智能体窗口比例',
				wmSubagentWindowRatioHelp:
					'按子智能体自身模型窗口缩放三档：force = min(静态档，窗口×比例)，soft/hard 同比收缩；只收紧不放宽。',
				wmSubagentFollowForce: '跟随 force 档（0）',
				wmDynamicEnabledLabel: '动态水位',
				wmDynamicEnabledHelp: '开启后按最近样本动态前移水位线干预；关闭则只用上方静态三档。',
				wmCacheAdaptiveLabel: '缓存窗口自适应（P90）',
				wmCacheAdaptiveHelp:
					'开启后（需先开动态水位）按最近轮距间隔的 P90 自适应缓存窗口，夹在 60s–600s 厂商安全边界内，样本不足时回退 300s；结果只写入宿主日志，不进入模型注入。',
				wmHandoffSplitLabel: '交接文档拆分（必写/可选）',
				wmHandoffSplitHelp:
					'把交接文档拆成必写的 handoff_min（目标、状态、下一步、关键文件/命令、存活子智能体 id 与回报路径）与可选的 handoff_full 附录（成本画像、决策历史、悬而未决的问题）；全部跳过也不阻塞交接。关闭 = 原单文档行为。',
				costProfileEnabledLabel: '预填实测成本画像',
				costProfileEnabledHelp:
					'开启后（需先开上方交接拆分与自动裁剪）handoff_full 附录预填实测的单会话成本画像（轮数、token、缓存命中占比、头部池/模型占比）；无法度量的维度只写一行说明，不做估算。默认开启。',
				// Constraint recognition (guide §4.1/§4.2).
				constraintsSectionTitle: '约束识别与技能注解',
				constraintsSectionDescription:
					'重构指导 §4.1/§4.2 的 P0 建议层：识别上下文压力、技能匹配等约束并标注捆绑技能；只注入一行事实标签与注解表，不改变任何派发行为。',
				constraintsEnabledLabel: '启用约束注入',
				constraintsEnabledHelp:
					'开启后按当前轮次注入 [SWITCHMAN:CONSTRAINTS] 标签行与带注解技能表；关闭时所有注入点渲染为空（零字节，无 diff）。',
				skillRegistryDirLabel: '技能注册目录',
				skillRegistryDirHelp:
					'开放技能注册（§5.2.2）：此目录下每个子目录一个本地技能（SKILL.md）；相对路径基于会话工作目录，留空 = <cwd>/.dsh-switchman/skills/。',
				poolFeedbackEnabledLabel: '池反馈闭环',
				poolFeedbackEnabledHelp:
					'开启后在池表旁注入 [SWITCHMAN:POOLS-FEEDBACK] 反馈行：按 pool_hint 泳道汇总技能加载档位（never / few / often，不含具体计数）；数据依赖约束注入的加载统计，关闭约束注入时无数据。关闭本开关 = 注入点渲染为空（零 diff）。',
				dispatchStatsEnabledLabel: '派发结果观测',
				dispatchStatsEnabledHelp:
					'开启后在宿主侧按 pool×model×skill 记录每次子智能体派发的结果（成功/失败、时延、返工重复信号），供池统计与后续差异化派发消费；数据只进宿主日志与查询接口，不注入任何模型提示面。关闭 = 零监听零写入。',
				poolDifferentiationEnabledLabel: '分池差异化建议',
				poolDifferentiationEnabledHelp:
					'开启后在池表旁注入 [SWITCHMAN:POOLS-DIFF] 差异化建议行：按派发统计给出各泳道的思考强度方向（raise / steady）与切换置信度（low / high，仅方向标签，无具体数字）；样本不足的泳道不注入（沿用全局默认）。仅为建议层，不改动静态档位与水位参数；数据依赖派发结果观测。关闭 = 零注入且零计算。',
				editFeedbackEnabledLabel: '编辑失败纠正回喂',
				editFeedbackEnabledHelp:
					'开启后，原生 edit / str_replace_editor 的未命中失败（old_str 未找到 / 多处匹配）被改写为自足纠正反馈：逐处摘录文件精确文本 + 重试配方，模型当轮即可修复，省去 1–2 个重读轮。仅诊断不写盘，宽松匹配只在内存中分类失败；监听器整体失败开放（内部错误一律透传原始报错），且只在已失败的调用上触发。关闭 = 与功能上线前行为一致（裸原生报错）。',
				wmDynamicTurnsExpectedLabel: '期望轮数',
				wmDynamicTurnsExpectedHelp: '预计多少轮达到水位线，用于动态提前量。',
				wmDynamicLookbackLabel: '回看样本',
				wmDynamicLookbackHelp: '动态估算取样的最近样本数（每个模型调用为一个样本）。',
				wmDynamicOutPerMLabel: '输出价(¥/M)',
				wmDynamicOutPerMHelp: '每百万输出 token 的价格，折算进上下文增长估算。',
				wmDynamicAmortizationLabel: '摊销系数',
				wmDynamicAmortizationHelp: '系统提示等固定开销的分摊系数，越大动态预警越保守。',
				wmCommands:
					'命令：/ctx-pause 暂停水位干预 · /ctx-resume 恢复干预 · /ctx-handover 立即写交接文档并压缩。',
				trimSectionTitle: '上下文裁剪',
				tabGeneral: '通用',
				tabInstructions: '指令',
				instructionsTitle: '会话指令（Markdown）',
				instructionsDescription: '新会话会固定当前指令，之后修改设置不会改变该会话。普通预设使用系统前、后指令；完整提示词预设不使用这两个字段，而使用单独的用户层指令。系统后指令在首次装配和重建时位于末尾，后续追加的系统片段可能位于其后。',
				instructionsBeforeSystem: '系统提示词之前',
				instructionsAfterSystem: '系统提示词之后',
				instructionsBeforeUser: '完整系统提示词：首条用户消息之前',
				instructionsWarning: '完整提示词预设的默认编排和自定义前置指令属于用户层，优先级低于系统提示词。switchman 折叠会保护它们，但 DSH 原生压缩可能将它们改写或移除。指令会占用上下文空间；会话指令存储不可用或损坏时，为防止指令漂移，会话可能无法启动或继续。',
				instructionsBold: '粗体',
				instructionsItalic: '斜体',
				instructionsHeading: '标题',
				instructionsList: '列表',
				saveConflictTabs: '设置已被其他来源修改，请先放弃所有页签的未保存更改',
				tabMcp: 'MCP',
				mcpDescription: '配置 DSH 内置 MCP 管理器的服务器。此页签单独保存，保存后立即生效、无需重启；其它页签的保存不会影响这些服务器。',
				tabSkills: '技能',
				skillsDescription: '列出原生技能目录（`.dsh/skills`、`.agents/skills`、`~/.dsh/skills`、`~/.agents/skills`）中的技能（直接读取磁盘，新增即现）以及全局技能注册表解析到的技能，全部自动发现。',
				skillsInventoryTitle: '已有技能',
				skillsInventoryHelp: '点击名称查看详情；勾选框控制启用，右侧按钮用于编辑或删除。',
				skillsInventoryEmpty: '没有发现任何技能。',
				skillsRescan: '重新扫描',
				skillsRescanning: '扫描中…',
				skillsRescanOk: '已重新扫描，共 {count} 个技能',
				skillsBuiltinMark: 'switchman 内置',
				skillsOriginBuiltin: '内置技能',
				skillsOriginRegistry: 'switchman 注册表',
				skillsOriginProjectDsh: '项目 .dsh/skills',
				skillsOriginProjectAgents: '项目 .agents/skills',
				skillsOriginCustom: '自定义目录',
				skillsOriginUserDsh: '用户 ~/.dsh/skills',
				skillsOriginUserAgents: '用户 ~/.agents/skills',
				skillsOriginPlugin: '插件提供',
				skillsStateOn: '已启用',
				skillsStateOff: '已停用',
				skillsStateLabel: '启用 {name}',
				skillsLockedPlugin: '由插件或预设提供，无法在此切换。',
				skillsLockedReadonly: '位于只读位置（软件包、应用包或 .system），无法在此修改。',
				skillsShadowed: '被本工作区更近层的同名技能覆盖。',
				skillsHandwritten: '开关由 SKILL.md 手写设定，此处不会改动；请在文件中修改以启用。',
				skillsBuiltinHint: '内置技能：可以停用，不能删除。',
				skillsProvider: '提供者',
				skillsPath: '文件',
				skillsInvocation: '可调用方',
				skillsInvModel: '模型',
				skillsInvUser: '用户',
				skillsInvNone: '无（已停用）',
				skillsWhenToUse: '使用时机',
				skillsNoDescription: '（没有描述）',
				skillsNoContent: '（没有正文）',
				skillsEdit: '编辑',
				skillsRemove: '删除',
				skillsConfirmDelete: '确认删除',
				skillsNewTitle: '新建技能',
				skillsFieldName: '名称',
				skillsFieldNameHelp: '小写字母、数字和单个连字符，例如 my-skill；保存到 ~/.dsh/skills/<名称>/SKILL.md，创建后自动进入上方列表。',
				skillsFieldDescription: '描述',
				skillsFieldContent: '正文（Markdown）',
				skillsFieldContentHelp: 'SKILL.md 的正文；frontmatter 中的 name 与 description 由本表单维护，其它键保持不变。',
				skillsCreate: '创建',
				skillsCreating: '创建中…',
				skillsSave: '保存',
				skillsSaving: '保存中…',
				skillsCancel: '取消',
				skillsNoticeCreated: '技能「{name}」已创建。',
				skillsNoticeSaved: '技能「{name}」已保存。',
				skillsNoticeDeleted: '技能「{name}」已删除。',
				skillsToggleUnenforced: '注册表尚未应用本次切换，稍候会自动生效。',
				skillsErrNameRequired: '请填写技能名称。',
				skillsErrNetwork: '无法连接 dsh-switchman 宿主。',
				skillsLoading: '正在加载…',
				skillsUnavailable: '技能服务不可用。',
				mcpLoading: '正在加载…',
				mcpLoadFailed: '加载 MCP 配置失败',
				mcpErrNetwork: '无法连接到主机，请确认 DSH 仍在运行。',
				mcpRetry: '重试',
				mcpUnavailable: 'MCP 管理器不可用',
				mcpEmpty: '尚未配置 MCP 服务器。',
				mcpName: '服务器名称',
				mcpTransport: '传输方式',
				mcpAdd: '新增',
				mcpErrName: '名称须为 1–32 位字母、数字、下划线或连字符',
				mcpErrExists: '该名称已存在',
				mcpProbe: '检测',
				mcpProbing: '检测中…',
				mcpRestart: '重启',
				mcpRestarted: '已重启',
				mcpRemove: '删除',
				mcpCommand: '命令',
				mcpCommandHelp: '可执行文件（PATH 中的程序可直接写名称）；支持 ${credential:REF} 模板',
				mcpArgs: '参数',
				mcpArgsHelp: '以空白分隔，引号可分组',
				mcpEnv: '环境变量',
				mcpEnvHelp: '每行一条 KEY=VALUE；支持 ${credential:REF}',
				mcpCwd: '工作目录',
				mcpUrl: 'URL',
				mcpUrlHelp: 'http:// 或 https:// 端点',
				mcpHeaders: '请求头',
				mcpHeadersHelp: '每行一条 KEY=VALUE',
				mcpAdvanced: '进阶',
				mcpStartupTimeout: '启动超时（毫秒）',
				mcpToolCallTimeout: '工具调用超时（毫秒，留空使用默认值）',
				mcpToolLoading: '工具加载',
				mcpProbeFail: '检测失败',
				mcpProbeOk: '检测通过：{count} 个工具，耗时 {ms} 毫秒',
				mcpProbeTruncated: '（工具列表已截断）',
				mcpErrCommand: '请填写命令',
				mcpErrUrl: '请填写 URL',
				mcpErrUrlInvalid: 'URL 须以 http:// 或 https:// 开头',
				mcpErrTimeout: '超时须为正整数',
				mcpErrArgs: '参数中有未闭合的引号',
				mcpErrLines: '每行须为 KEY=VALUE 格式',
				mcpStatusNotSaved: '未保存',
				mcpStatusConnected: '已连接',
				mcpStatusConnecting: '连接中',
				mcpStatusReconnecting: '重连中',
				mcpStatusCredentials: '等待凭据',
				mcpStatusAuthorization: '等待授权',
				mcpStatusFailed: '失败',
				mcpStatusDisabled: '已停用',
				mcpStatusClosed: '未连接',
				mcpTools: '{count} 个工具',
				mcpConflict: '配置已被其它页面修改，已载入最新版本，请核对后重新保存',
				mcpSaved: '已保存',
				mcpAddTitle: '添加 MCP 服务器',
				mcpAddHelp: '新服务器先在这里填写并检测；保存后它会移入上方清单，之后在上方编辑。',
				mcpInventoryTitle: '本 Profile 中的服务器',
				mcpInventoryHelp: '此处列出本 Profile 声明的全部 MCP 服务器：管理器配置、服务器行与插件注册。此处的修改即时单独保存并生效；插件注册的服务器可在此检测与重启，但须在所属插件的配置处管理。',
				mcpInventoryEmpty: '本 Profile 未声明任何 MCP 服务器。',
				mcpRescan: '重新扫描',
				mcpRescanning: '重新扫描中…',
				mcpRescanOk: '重新扫描完成：{count} 台服务器',
				mcpMarkOk: '正常',
				mcpMarkAlert: '异常',
				mcpSourceConfig: '配置',
				mcpSourceRow: '服务器行',
				mcpSourcePlugin: '插件',
				mcpEdit: '编辑',
				mcpCancel: '取消',
				mcpConfirmDelete: '确认删除？',
				mcpEntryConflict: '{name} 在列出后被修改，列表已显示当前条目，请核对后重试。',
				mcpPluginHint: '由插件注册：请在所属插件的配置处管理该条目。',
				mcpRowHint: '服务器行：用该行的 “disabled” 字段停用；可在此或 Profile 中编辑。',
				tabDispatch: '派发',
				tabIntent: '意图',
				tabConstraints: '约束',
				tabWatermark: '水位',
				tabTrim: '裁剪',
				tabTeams: '团队',
				tabMemory: '记忆',
				tabProjects: '项目文件夹',
				projectFoldersLabel: '启用项目文件夹',
				projectFoldersHelp: '把前端、后端、移动端等相关目录关联到当前工作区：模型会在每个会话里看到这些目录及其访问级别（只读 / 可编辑）。关闭 = 不注入、不授权，下方的配置保留。',
				projectFoldersOffNote: '功能已关闭：以下配置保留，但不会生效。',
				projectFoldersEmpty: '还没有工作区。',
				projectFoldersNone: '尚未关联文件夹。',
				projectFoldersLoading: '正在加载…',
				projectFoldersUnavailable: '当前宿主不提供项目文件夹。',

				projectFoldersRetry: '重试',
				projectFoldersConflict: '项目配置已被另一处修改，已重新加载，请重试。',
				projectFoldersPickFailed: '无法打开目录选择器。',
				projectFoldersWriteFailed: '写入失败。',
				projectFolderAdd: '添加文件夹',
				projectFolderPicking: '请选择目录…',
				projectFolderRemove: '移除',
				projectFolderLevel: '访问级别',
				projectLevelReadOnly: '只读',
				projectLevelEditable: '可编辑',
				projectFolderNative: '由 DSH 自带的项目设置添加',
				projectFolderMain: '主目录',
				projectChip: '项目文件夹',
				memorySectionTitle: '记忆',
				memoryEnabledLabel: '启用记忆',
				memoryEnabledHelp:
					'开启后，每个会话步骤会把当前项目与全局记忆的索引（名称 + 一行描述）注入上下文，模型可用 sw_memory_* 工具按需读取或保存全文。关闭 = 不注入、不注册工具。默认开启。',
				memoryAgentWriteLabel: '允许代理写入记忆',
				memoryAgentWriteHelp:
					'开启后，模型可通过 sw_memory_save / sw_memory_forget 新增、更新或遗忘记忆（每个会话最多 5 次保存，含疑似密钥的内容会被拒绝）。关闭 = 对代理只读，仅本页可编辑。',
				memoryInjectMaxLabel: '索引注入上限',
				memoryInjectMaxHelp:
					'每步最多注入多少条记忆索引（项目与全局合计）。0 = 不注入索引。超出部分以一行提示代替，模型可用 sw_memory_list 查看。',
				memoryTypeUser: '用户',
				memoryTypeFeedback: '反馈',
				memoryTypeProject: '项目',
				memoryTypeReference: '参考',
				memoryTypeOther: '其他',
				memoryErrNetwork: '无法连接到记忆存储。',
				memoryEditHelp:
					'保存会把上一版留在历史里。若该条目在你读取后已被改动，保存会被拒绝——请刷新后重试。',
				memoryBtnSave: '保存',
				memoryBtnCancel: '取消',
				memoryHistoryTitle: '历史版本',
				memoryHistoryEmpty: '没有保留更早的版本。',
				memoryBtnUseVersion: '使用此版本',
				memorySaved: '已保存。',
				memoryManagerTitle: '记忆管理',
				memoryManagerHelp:
					'浏览、编辑、收纳或遗忘某一项目的记忆。已收纳的条目会注入模型；待收纳的已保存但不注入，收纳后生效，或后续会话再次保存同一记忆时自动收纳；遗忘的进「回收站」。勾选多条可批量处理。改动立即保存，不经页面级保存栏。',
				memoryProjectLabel: '项目',
				memoryProjectGlobal: '全局',
				memoryProjectInboxCount: '{count} 条待收纳',
				memoryInboxAlert: '{projects} 个项目共 {count} 条记忆待收纳，收纳后才会注入提示词',
				memoryInboxDot: '{count} 条记忆待收纳',
				memoryInboxHandle: '去处理',
				memoryLanguageLabel: '记忆语言',
				memoryLanguageAuto: '由模型决定',
				memoryLanguageAutoOverride: '由模型决定（覆盖全局设置）',
				memoryLanguageInherit: '跟随全局设置',
				memoryLanguageSaved: '记忆语言已保存，下一次回复起生效',
				memoryLanguageHelp: '新写入的记忆条目的描述与正文使用该语言；未设置时由模型决定，项目设置优先于全局设置。',
				memoryBtnRefresh: '刷新',
				memoryTrashTitle: '回收站',
				memoryLoading: '正在加载记忆…',
				memoryBtnUnpin: '取消置顶',
				memoryBtnPin: '置顶',
				memoryBtnEdit: '编辑',
				memoryConfirmForget: '再点一次以遗忘',
				memoryBtnForget: '遗忘',
				memoryCreateTitle: '新建记忆',
				memoryTargetLabel: '保存到',
				memoryTargetProject: '指定项目',
				memoryNameLabel: '名称',
				memoryNameHelp: 'kebab-case，项目内唯一',
				memoryTypeLabel: '类型',
				memoryDescriptionLabel: '描述（一行，会进入索引）',
				memoryBodyLabel: '正文',
				memoryReasonLabel: '遗忘原因（可选）',
				memoryReasonPlaceholder: '为什么丢弃这条记忆',
				memoryErrName: '请先填写名称。',
				memoryErrExists: '已有同名记忆；请打开它进行编辑。',
				memoryBtnCreate: '创建',
				memoryForgotten: '已移入回收站。',
				memoryTrashEmpty: '回收站是空的。',
				memoryBtnRestore: '恢复',
				memoryRestored: '已恢复。',
				memoryConfirmPurge: '再点一次以彻底删除',
				memoryBtnPurge: '彻底删除',
				memoryPurged: '已彻底删除。',
				memoryTabFiled: '已收纳',
				memoryBtnFile: '收纳',
				memoryBtnUnfile: '取消收纳',
				memoryBatchFile: '收纳选中',
				memoryBatchUnfile: '取消收纳选中',
				memoryFiled: '已收纳。',
				memoryUnfiled: '已取消收纳。',
				memoryTabInbox: '待收纳',
				memoryFiledEmpty: '还没有已收纳的记忆。',
				memoryInboxEmpty: '没有待收纳的记忆。',
				memorySelectAll: '全选',
				memoryClearSelection: '取消选择',
				memorySelectRow: '选择这条记忆',
				memoryBatchSelected: '已选 {n} 条',
				memoryBatchPin: '置顶所选',
				memoryBatchUnpin: '取消置顶所选',
				memoryBatchForget: '遗忘所选',
				memoryConfirmBatchForget: '再点一次以遗忘所选',
				memoryBatchRestore: '恢复所选',
				memoryBatchPurge: '彻底删除所选',
				memoryConfirmBatchPurge: '再点一次以彻底删除所选',
				memoryBatchDone: '已处理 {n} 条。',
				memoryBatchFailed: '{n} 条未成功：',
				tabUnsaved: '未保存',
				tabsLabel: '配置分类',
				savedUpToDate: '已是最新',
				trimModeLabel: '自动裁剪模式',
				trimModeHelp:
					'空闲时何时把历史折叠为摘要：off = 从不折叠，advisory = 模型自主折叠（压力达线时引擎在系统提示注入一次性提醒），auto = 自动折叠。',
				trimCriticalReliefLabel: '临界救援折叠',
				trimCriticalReliefHelp: '开启后（默认），advisory 模式压力到达临界线（trimAdvisoryCriticalPercent）时引擎自动执行一次机械折叠（90 秒冷却），不再只依赖提示。',
			trimVerboseLogLabel: '调试模式（详细日志）',
			trimVerboseLogHelp: '默认开启。开启后引擎的每个执行步骤、闸门判定与决策路径都会写入 decisions.log（debug 行），便于问题追溯；关闭时只记录关键决策行。无论开关与否，异常始终记录完整细节。',
		trimDockLabel: '折叠 {pressure}%（线 {line}%）',
		trimDockTipDomain: '折叠引擎口径：最近一次实付 prompt（max(view, wire)）÷ 有效窗口（含上限）——不是输入框旁上下文面板的预测口径，两者本就不同、不应收敛。',
		trimDockTipMass: '实付 {mass} / 窗口 {window} tokens',
		trimDockTipMode: '模式：{mode}（advisory=模型自行折叠；auto=引擎自动折叠）',
		trimDockTipReady: '临界纾缓就绪：达到 80% 线即由引擎机械折叠一次',
		trimDockTipCooldown: '临界纾缓冷却中，剩 {seconds}s',
				trimEnabledLabel: '启用自动裁剪',
				trimEnabledHelp: '上下文裁剪层的总开关。',
				trimLadderEnabledLabel: '阶梯折叠（T1/T2/T3）',
				trimLadderEnabledHelp: '把累积的 T1 摘要再蒸馏为 T2、T2 再凝聚为 T3，让长会话视图保持平稳。',
				trimBudgetEnabledLabel: '按预算压缩折叠量',
				trimBudgetEnabledHelp: '在压力与增长档之间加一个绝对压缩目标档：目标 = min(池预算, 当前上下文 × 折叠比例)，advisory 提醒的折叠深度沿用同一比例。关闭（或输入不可用）= 失败开放，与功能上线前行为一致。',
				trimProtectTaskIntentLabel: '保护任务意图',
				trimProtectTaskIntentHelp: '第一条 user 消息（任务意图）永不折叠。关闭后它可进入折叠范围。',
				surfaceFoldLabel: '把折叠写入会话表面',
				surfaceFoldHelp: '追加宿主风格的替换事件，让折叠在冻结派发下也能到达线上。建议保持开启。',
				trimSideModelLabel: '摘要模型',
				trimSideModelHelp: '折叠摘要使用的模型路由；默认「跟随会话模型」。阶梯蒸馏同样使用该路由。未手动指定思考等级时，按模型元数据自动选择最低开启档；只有开／关思考时取关闭。模型不支持思考或元数据不可用时，不发送思考等级并沿用模型默认。',
				trimFollowSession: '跟随会话模型',
				trimEffortRecommended: '自动（按模型推荐规则）',
				trimFoldFallbackModelLabel: '折叠异常兜底模型',
				trimFoldFallbackModelHelp: '摘要模型调用失败时改用该模型重试；仍失败则压力折叠退回机械折叠。思考等级可单独指定；留空时按该模型的推荐规则自动选择。尽量选择没有冷却、风控或并发限制的模型，避免与主会话共用同一账号。留空 = 无兜底。',
				trimFallbackUnset: '未设置（失败时直接机械折叠）',
				trimStateDirLabel: '账本目录',
				trimStateDirHelp: '留空 = 默认的裁剪状态目录。',
				trimProtectedTailLabel: '保护尾部（条数）',
				trimProtectedTailHelp: '最后 N 条消息永不折叠。',
				trimMaxFoldsPerHourLabel: '每小时折叠上限',
				trimMaxFoldsPerHourHelp: '带模型调用的折叠节奏上限（紧急机械折叠不受限）。',
				compressBudgetRatioLabel: '预算折叠比例（0.1–0.9）',
				compressBudgetRatioHelp: '预算档与 advisory 提醒的折叠深度：压缩目标 = 当前上下文 × 比例，下限为池预算。0.5 保持默认提醒文案（“低于约 50%”）不变。',
				trimLadderT2TokensLabel: '阶梯 T2 质量（token）',
				trimLadderT2TokensHelp: 'T1 摘要总质量达到该值后蒸馏为一个 T2。',
				trimLadderT2MinBlocksLabel: '阶梯 T2 块数',
				trimLadderT2MinBlocksHelp: '一次 T2 蒸馏至少合并的活跃 T1 块数。',
				trimLadderT3TokensLabel: '阶梯 T3 质量（token）',
				trimLadderT3TokensHelp: 'T2 摘要总质量达到该值后凝聚为一个 T3。',
				trimLadderT3MinBlocksLabel: '阶梯 T3 块数',
				trimLadderT3MinBlocksHelp: '一次 T3 凝聚至少合并的活跃 T2 块数。',
				trimGrowthLabel: '增长阈值（token）',
				trimGrowthHelp: '视图较上次折叠增长超过该 token 数后触发折叠。',
				trimIncrementLabel: '增量阈值（token）',
				trimIncrementHelp: '可折叠片段至少要覆盖的新增 token 数。',
				trimPressureLabel: '压力阈值（%）',
				trimPressureHelp: '出站视图达到上下文窗口的这一百分比时折叠。',
				trimEmergencyLabel: '紧急阈值（%）',
				trimEmergencyHelp: '达到窗口的这一百分比时立即机械折叠。',
				trimAdvisoryLabel: 'Advisory 提醒线（%）',
				trimAdvisoryHelp: '仅 advisory 模式：压力达到窗口的这一百分比时，提醒模型自行折叠。',
				trimAdvisoryCriticalLabel: 'Advisory 升级线（%）',
				trimAdvisoryCriticalHelp: '仅 advisory 模式：达到这一百分比时，提醒升级为本轮必须折叠的指令。',
				trimAdvisoryRepeatLabel: 'Advisory 重贴间隔（ms）',
				trimAdvisoryRepeatHelp: '仅 advisory 模式：提醒贴在会话尾部后，每隔该毫秒数在新尾部重贴一次（临界档取其一半，下限 45 秒）；默认 120000。',
				trimModeOff: '关闭',
				trimWindowLabel: '窗口上限（token）',
				trimWindowHelp: '压力与紧急档按 min(模型窗口, 上限) 计算；0 = 跟随强制水位（wmForceTokens）。',
				trimModeAdvisory: '仅建议',
				trimModeAuto: '自动',
				teamsSectionTitle: '智能体团队',
				teamsSectionDescription:
					'切换派发形态：关闭为纯 subagent 派发（DSH 出厂保守团队策略接管）；开启后注入自优先编排规程并启用 Agent Teams。',
				teamsModeLabel: '智能体团队模式',
				teamsModeHelp:
					'默认开启。开启后注入编排规程并自动启用 DSH 的 Agent Teams bundle；规程为自优先：默认在本会话内完成工作（读取、搜索、编辑、验证），仅在需要上下文卫生或第二视角时才委派；约束识别开启时，仅当命中 ≥2 条结构性标签（并行子任务/权限隔离/持续协作）才建议常驻团队，否则默认仍走单会话 + 按需 skill；约束识别关闭时常驻团队的触发回退为无条件文本。派发池的 ⚠ 授权徽标仅在开启时显示。',
				syncWhitelistLabel: '同步子智能体模型白名单',
				syncWhitelistHelp:
					'独立开关（不依赖智能体团队模式）：把六池选中模型的并集整体写入 DSH「设置 → 子智能体 → 模型选择」的授权列表；dsh-switchman 成为唯一事实源。',
				whitelistSyncOk: '已同步 {count} 条（{time}）。',
				whitelistSyncError: '同步失败：{error}',
				whitelistSyncPending: '等待同步…',
				whitelistSyncNote: '白名单变更仅对之后新建的会话生效。',
				uiSectionTitle: '界面',
				uiSectionDescription: '本插件自身界面（徽标、面板、本设置页）的显示语言。',
				uiLocaleLabel: '界面语言',
				uiLocaleHelp: '「自动」跟随 DeepSeek Harness 应用语言；选择具体语言后，本插件界面将固定为该语言。',
				uiLocaleAuto: '自动（跟随 DSH）',
				intentSectionTitle: '意图识别',
				intentSectionDescription:
					'选择「自动」模型时，按对话内容用分类器小模型自动路由候选模型；含厂商缓存续用窗口与切换置信度门槛。',
				intentEnabledLabel: '启用意图识别',
				intentEnabledHelp:
					'主开关；关闭时选中「自动」直接走兜底链，不发起分类调用。',
				intentClassifierRouteLabel: '分类器模型',
				intentClassifierRouteHelp: '执行分类的小模型路由（provider + model）。',
				intentClassifierEffortLabel: '分类器思考强度',
				intentClassifierEffortHelp:
					'可选固定 reasoning effort，优先于适配器默认。',
				intentClassifierKindLabel: '分类器类型',
				intentClassifierKindHelp:
					'chat = 直接选 LLM 目录里的对话模型；systemone = 手填端点+模型的决策类型。',
				intentClassifierKindChat: '对话模型 (LLM 目录)',
				intentClassifierKindSystemone: '决策类型 (手配端点+模型)',
				intentClassifierEndpointLabel: '决策端点',
				intentClassifierEndpointHelp: '分类器类型为「决策端点」时直接调用的 /v1/systemone 完整 URL（不经 llm 提供方）',
				intentSystemoneModelLabel: '决策端点模型',
				intentSystemoneModelHelp: '发送到决策端点的 model 参数（如 d3:4b-mxfp8），自由填写，无需存在于模型供应商列表',
				intentEndpointUnset: '未设置',
				intentCandidatesLabel: '候选模型',
				intentCandidatesHelp:
					'可被自动路由到的模型清单；note 是给分类器看的一句话能力描述。',
				intentCandidatesEmpty: '暂无候选：至少配置 1 个候选，「自动」才能路由。',
				intentCandidatesAdd: '添加候选',
				intentCandidateRemove: '删除候选',
				intentCandidateEnable: '启用',
				intentCandidateUnset: '已启用但未选模型：暂不参与路由，选一个模型即生效',
				intentCandidatePresetBadge: '预置',
				intentCandidateNotePlaceholder: '一句话能力描述（给分类器看）',
				intentCacheTtlLabel: '缓存续用窗口（秒）',
				intentCacheTtlHelp:
					'该窗口内置信度不足时沿用当前模型，避免打断厂商 prompt cache。',
				intentSwitchConfidenceLabel: '切换置信度（0–100）',
				intentSwitchConfidenceHelp:
					'分类置信度达到该值才允许离开当前模型。',
				intentTimeoutLabel: '分类超时（毫秒）',
				intentTimeoutHelp:
					'分类调用预算；超时或失败时按兜底链放行（fail-open）。',
				intentHistoryMessagesLabel: '历史消息条数（1–20）',
				intentHistoryMessagesHelp: '喂给分类器的最近消息条数。',
				intentHistoryMaxCharsLabel: '摘录字符预算',
				intentContextWindowLabel: '上下文窗口',
				intentContextWindowHelp: 'Auto 伪模型声明的上下文窗口（token），用于用量显示与自动压缩水位；当 0.8×窗口低于 force 水位时生效值会自动抬升，保证平滑交接先触发。',
				intentHistoryMaxCharsHelp: '对话摘录的总字符上限（200–20000）。',
				intentFallbackRouteLabel: '兜底模型',
				intentFallbackRouteHelp:
					'分类失败时依次：上一轮实际路由 → 兜底模型 → 候选第一位；留空用候选第一位。可选固定思考等级；不指定时使用兜底模型默认等级。',
				intentRouteUnset: '未设置',
				intentEffortFollow: '跟随模型默认',
				intentDockAuto: '自动',
				intentDockUnrouted: '未路由',
				intentDockUsing: '在用',
				intentDockDecided: '决策',
				intentDockUnconfigured: '意图识别未配置完整',
				intentDockCache: '缓存窗口剩余 {seconds} 秒',
				intentDockOverflowRisk: '候选 {model} 窗口 {window}k 低于交接线，近上限可能溢出',
				intentDockTipCandidates: '候选：{count}',
				intentDockTipOn: '开',
				intentDockTipOff: '关',
				intentModelLabelTrigger: '自动',
				intentModelLabelFull: '自动（意图识别）',
			},
			en: {
				badge: 'Autonomous delegation',
				badgeTip:
					"dsh-switchman: the self-first orchestration doctrine (do the work in-session; delegate only when it qualifies) is injected into every session at runtime — no built-in preset is modified, custom presets included",
				handoverActive: 'Handover in progress',
				handoverPhaseBackup: 'writing handover doc',
				handoverPhaseCompacting: 'compacting context',
				handoverPhaseContinuation: 'waking continuation',
				handoverActiveTip:
					'Switchman is handing over in the background: writing the handover document and compacting context; the task continues automatically when done. A still session during this window is expected.',
				visionHintNeedsPool:
					'This model cannot read images: add vision-pool models in the dsh-switchman settings, then send images with /vision.',
				visionHintUseVision:
					'This model cannot read images: send them with /vision (routed to the vision pool automatically).',
				visionAutoConverted:
					'Image send was refused: automatically resubmitting via /vision (read by the vision pool).',
				settingsTitle: 'dsh-switchman',
				panelLabel: 'Switchman',
				settingsDescription: 'Configure dsh-switchman preferences.',
				langSectionTitle: 'Language',
				langSectionDescription:
					'Controls the language of agent replies, code comments, and authored documents.',
				langScopeLabel: 'Language scope',
				langScopeHelp: 'Where these language preferences are stored.',
				langScopeGlobal: 'Global (this profile)',
				langScopeProject: 'Per project (.switchman/lang.json)',
				langProjectNote:
					'Per-project mode: every project reads its own .switchman/lang.json; first-use answers are saved there, and sessions ask until it exists. The three fields below apply only in global mode.',
				langConversationLabel: 'Conversation language',
				langConversationHelp:
					'The language agents reply and discuss in; when unset, you are asked once on first use and the choice is remembered.',
				langCommentsLabel: 'Code comment language',
				langCommentsHelp: 'The language agents write code comments in.',
				langDocsLabel: 'Document language',
				langDocsHelp: 'The language agents author documents in.',
				followConversation: 'Follow conversation language',
				notSetAsk: 'Not set (ask on first use)',
				customLanguage: 'Custom…',
				customLanguagePlaceholder: 'Language name or BCP tag',
				customLanguageRequired: 'Enter a custom language (1–48 characters).',
				currentValue: 'Current: {value}',
				currentValueUnset: 'Current: not set',
				suggestedValue: 'Suggested: {value}',
				save: 'Save',
				saving: 'Saving…',
				discard: 'Discard changes',
				saveFailed:
					'The deployment did not accept these values; they were left for you to correct.',
				saveConflict: 'Settings changed elsewhere. Discard your draft and try again.',
				formLoading: 'Loading settings…',
				formUnavailable: 'This plugin is not loaded, so it cannot be configured right now.',
				formReadOnly: 'This deployment stores settings read-only.',
				dispatchSectionTitle: 'Dispatch pools & model ranking',
				dispatchSectionDescription:
					'Group models into six dispatch pools by task complexity and maintain a capability ranking; only affects dsh-switchman delegation.',
				dispatchProgress: '{pools}/6 pools set · {ranked} ranked · mode {mode}',
				poolEconomyTitle: 'Economy',
				poolEconomyDesc: 'Lightweight batch and low-complexity tasks',
				poolMechanicalTitle: 'Mechanical',
				poolMechanicalDesc: 'Mechanical rewrites and templated operations',
				poolMainTitle: 'Main',
				poolMainDesc: 'Routine coding and everyday tasks',
				poolHardTitle: 'Hard',
				poolHardDesc: 'Hard reasoning and large-scale refactors',
				poolVisionTitle: 'Vision',
				poolVisionDesc: 'Multimodal (image) work',
				poolReviewTitle: 'Review',
				poolReviewDesc: 'Read-only review and independent verification',
				poolSelectAll: 'Select all',
				poolClear: 'Clear',
				poolEmpty: 'No candidate models',
				poolManualLabel: 'Manual order',
				poolManualHelp:
					'When on, dispatch follows the listed order (head = first choice); when off, lanes are ordered by capability automatically.',
				poolManualSelected: 'Selected · dispatch priority',
				poolManualAddable: 'Add models',
				poolMoveTop: 'Move to top',
				poolMoveUp: 'Move up',
				poolMoveDown: 'Move down',
				poolRemoveOne: 'Remove',
				poolEffortFollow: 'follow lane',
				poolEffortLabel: 'effort',
				poolEffortHelp:
					"Pin this model's reasoning effort; it overrides the lane default when dispatching",
				catalogLoading: 'Loading model catalog…',
				catalogLoadFailed: 'The model catalog could not be loaded.',
				catalogRetry: 'Retry',
				catalogPartial: 'Some model providers could not be loaded; saved choices remain removable.',
				catalogEmpty: 'No model provider currently advertises a model.',
				catalogUnavailableGroup: 'Saved but currently unavailable',
				catalogUnavailable: 'currently unavailable',
				unauthorizedBadge: 'not authorized for explicit child dispatch in DSH Settings (subagents: model selection)',
				unauthorizedHint:
					'Models marked ⚠ are not authorized in DSH Settings → Subagents → model selection; agents naming them explicitly will be denied — authorize them in DSH Settings, or let agents dispatch implicitly.',
				rankTitle: 'Capability ranking',
				rankDescription:
					'Numbered strongest first; each entry may anchor an S/A/B/C tier. The list is pool selections ∪ the saved ranking; any edit persists the displayed order.',
				rankEmpty: 'Select models in the pools above; the ranking list appears automatically.',
				rankTier: 'Tier',
				rankTierNone: '—',
				rankMoveUp: 'Move up',
				rankMoveDown: 'Move down',
				rankRemove: 'Remove from ranking',
				enforceLabel: 'Enforcement',
				enforceOff: 'Off',
				enforceAdvice: 'Advice',
				enforceEnforce: 'Enforce',
				enforceHelpOff: 'No pool guidance is injected into delegation.',
				enforceHelpAdvice: 'Pool guidance is injected as advice; models may deviate.',
				enforceHelpEnforce: 'Pool guidance is injected as a hard constraint; deviations are refused.',
				wmSectionTitle: 'Context watermark',
				wmSectionDescription:
					'Tiered behavior by token usage: advice, capped reads and wrap-up, automatic handover.',
				wmSoftLabel: 'Soft watermark',
				wmSoftHelp: 'Past this, a banner appears and delegating or tidying the context is advised.',
				wmHardLabel: 'Hard watermark',
				wmHardHelp: 'Past this, the read budget tightens and wrapping up is advised.',
				wmForceLabel: 'Force watermark',
				wmForceHelp: 'Past this, write the handover doc and compact (can be automatic).',
				wmReadBudgetLabel: 'Read budget',
				wmReadBudgetHelp: 'Token budget per read; each round caps at twice this.',
				wmFoldReadCapLabel: 'Trim-mode per-read cap',
				wmFoldReadCapHelp: 'Ceiling in tokens on one read/glob/grep result while context trimming is active: an overshooting result keeps its first part and is told where to go on (the next offset and limit, or a narrower query) in the same turn; nothing is refused. Default 8000.',
				wmNumberInvalid: 'Enter a whole number of {min} or more.',
				wmNumberInvalidMax: 'Enter a number between {min} and {max}.',
				wmOrderInvalid: 'The three tiers must strictly ascend: soft < hard < force.',
				wmDenyModeLabel: 'Hard-tier behavior',
				wmNoFoldTiersLabel: 'Tiers without folding',
				wmNoFoldTiersDerive: 'Derive from the values above',
				wmNoFoldTiersInherit: 'Use the values above unchanged',
				wmNoFoldTiersHelpDerive:
					'When context folding is off: force = 90% of wmForceTokens; hard = 90% of wmHardTokens, never above the derived force; soft = the smaller of wmSoftTokens and session start + 20k. Tiers only move earlier, never later.',
				wmNoFoldTiersHelpInherit: 'When context folding is off, the three tiers use the values above unchanged.',
				wmDenyModeCap: 'Cap and warn',
				wmDenyModeDeny: 'Deny outright',
				wmDenyModeHelpCap: 'Over-budget calls pass, but a warning is recorded.',
				wmDenyModeHelpDeny: 'Over-budget calls are denied outright.',
				wmAutoHandoverLabel: 'Automatic handover',
				wmAutoHandoverHelp: 'At the force watermark, write the handover doc and compact automatically.',
				wmSubagentTitle: 'Subagents',
				wmSubagentCapLabel: 'Subagent context cap',
				wmSubagentCapHelp:
					'Lets subagents use the dedicated force threshold below; off = fully follow the three tiers above.',
				wmSubagentForceLabel: 'Subagent force threshold',
				wmSubagentForceHelp:
					'Overrides only the subagent force tier (soft/hard are shared with the main session); 0 follows the force watermark above.',
				wmSubagentWindowRatioLabel: 'Subagent window ratio',
				wmSubagentWindowRatioHelp:
					'Scale the subagent tiers to its own model window: force = min(static tier, window × ratio); soft/hard shrink by the same factor. Tightens only, never loosens.',
				wmSubagentFollowForce: 'Follow the force tier (0)',
				wmDynamicEnabledLabel: 'Dynamic watermark',
				wmDynamicEnabledHelp: 'Advance watermark interventions from recent samples; off = the static tiers only.',
				wmCacheAdaptiveLabel: 'Adaptive cache window (P90)',
				wmCacheAdaptiveHelp:
					'When on (requires the dynamic watermark above), the cache TTL feeding the cost signal becomes the P90 of recent turn gaps, clamped to a 60s–600s vendor-safety envelope, falling back to the fixed 300s without enough samples; results go to the host log only, never into model injection.',
				wmHandoffSplitLabel: 'Handover doc split (min/full)',
				wmHandoffSplitHelp:
					'Split the handover document into a required handoff_min (goal, status, next steps, key files/commands, live subagent ids + report paths) and an optional handoff_full appendix (cost profile, decision history, open questions); skipping it never blocks the handover. Off = the legacy single document.',
				costProfileEnabledLabel: 'Pre-fill measured cost profile',
				costProfileEnabledHelp:
					'When on (requires the handover split above and auto-trim on), the handoff_full appendix is pre-filled with a measured per-session cost profile (turns, tokens, cache-hit share, top pool/model shares); dimensions that cannot be measured are stated in one line instead of estimated. On by default.',
				// Constraint recognition (guide §4.1/§4.2).
				constraintsSectionTitle: 'Constraint recognition & skill annotations',
				constraintsSectionDescription:
					'P0 advisory layer (refactor guide §4.1/§4.2): recognizes constraints such as context pressure or skill match and annotates bundled skills; injects one factual tag line and an annotation table only — dispatch behavior is unchanged.',
				constraintsEnabledLabel: 'Enable constraint injection',
				constraintsEnabledHelp:
					'When on, a per-turn [SWITCHMAN:CONSTRAINTS] tag line and the annotated-skills table may be injected; off = every injection point renders empty (zero bytes, no diff).',
				skillRegistryDirLabel: 'Skill registry directory',
				skillRegistryDirHelp:
					'Open skill registry (§5.2.2): one subdirectory per local skill (SKILL.md) under this path; relative paths resolve against the session working directory, empty = <cwd>/.dsh-switchman/skills/.',
				poolFeedbackEnabledLabel: 'Pool feedback loop',
				poolFeedbackEnabledHelp:
					'When on, a [SWITCHMAN:POOLS-FEEDBACK] block may render beside the pools table: per-lane skill-load tiers from pool_hint annotations (never / few / often, no absolute counts); data requires constraint injection on. Off = the injection point renders empty (zero diff).',
				dispatchStatsEnabledLabel: 'Dispatch-result observability',
				dispatchStatsEnabledHelp:
					'When on, the host records every settled subagent dispatch by pool×model×skill (success/failure, latency, rework repeats) for pool statistics and later differentiated dispatch; counts reach only the host logger and query APIs — never a model-injection surface. Off = zero listeners, zero writes.',
				poolDifferentiationEnabledLabel: 'Per-lane differentiation advice',
				poolDifferentiationEnabledHelp:
					'When on, a [SWITCHMAN:POOLS-DIFF] block may render beside the pools table: per-lane effort direction (raise / steady) and switch-confidence (low / high) labels derived from the dispatch telemetry (direction labels only, no numbers); lanes below the sample floor are omitted (= global defaults). Advice only — static effort pins and watermark parameters stay untouched; data requires dispatch observability. Off = zero bytes AND zero computation.',
				editFeedbackEnabledLabel: 'Edit-failure corrective feedback',
				editFeedbackEnabledHelp:
					'When on, native edit / str_replace_editor miss failures (old_str not found / multiple matches) are rewritten into self-contained corrective feedback: per-match excerpts with the file’s exact text plus the retry recipe, so the model fixes the retry without extra read rounds. Diagnosis only — the lenient matcher never writes to disk; the listener fails open (internal errors pass the original failure through) and fires only on already-failing calls. Off = exactly the pre-feature behavior (bare native errors).',
				wmDynamicTurnsExpectedLabel: 'Expected turns',
				wmDynamicTurnsExpectedHelp: 'Turns expected to reach the watermark; drives the dynamic lead-in.',
				wmDynamicLookbackLabel: 'Lookback samples',
				wmDynamicLookbackHelp: 'Recent samples (one per model call) feeding the estimate.',
				wmDynamicOutPerMLabel: 'Output ¥/M',
				wmDynamicOutPerMHelp: 'Price per million output tokens, folded into the growth estimate.',
				wmDynamicAmortizationLabel: 'Amortization',
				wmDynamicAmortizationHelp: 'Spread factor for fixed overhead like system prompts; higher = more conservative.',
				wmCommands:
					'Commands: /ctx-pause suspends watermark actions · /ctx-resume resumes them · /ctx-handover writes the handover doc and compacts now.',
				trimSectionTitle: 'Context trim',
				tabGeneral: 'General',
				tabInstructions: 'Instructions',
				instructionsTitle: 'Session instructions (Markdown)',
				instructionsDescription: 'New sessions freeze the current instructions; later settings changes do not change that session. Ordinary presets use the before and after system fields; complete-prompt presets do not use those fields and instead use the separate user-layer field. The after instruction is last on initial assembly and rebuild, but later system updates may follow it.',
				instructionsBeforeSystem: 'Before the system prompt',
				instructionsAfterSystem: 'After the system prompt',
				instructionsBeforeUser: 'Complete prompt: before the first user message',
				instructionsWarning: 'For complete-prompt presets, the default doctrine and custom instruction are user-layer content and have lower priority than system instructions. Switchman folding protects them, but native DSH compaction may rewrite or remove them. Instructions consume context space. If instruction storage is unavailable or damaged, a session may fail to start or continue rather than use drifting instructions.',
				instructionsBold: 'Bold',
				instructionsItalic: 'Italic',
				instructionsHeading: 'Heading',
				instructionsList: 'List',
				saveConflictTabs: 'Settings changed elsewhere — discard the unsaved changes in every tab first',
				tabMcp: 'MCP',
				mcpDescription: 'Configure the servers of the built-in DSH MCP manager. This tab saves on its own and takes effect immediately without a restart; saving the other tabs never touches these servers.',
				tabSkills: 'Skills',
				skillsDescription: 'The skills of the native skill directories (`.dsh/skills`, `.agents/skills`, `~/.dsh/skills`, `~/.agents/skills`), read from disk — a skill added anywhere shows at once — plus what the global skill registry resolves; all discovered automatically. A still session during this window is expected.',
				skillsInventoryTitle: 'Installed skills',
				skillsInventoryHelp: 'Click a name to see its details; the checkbox switches it, the buttons edit or delete it.',
				skillsInventoryEmpty: 'No skills were found.',
				skillsRescan: 'Rescan',
				skillsRescanning: 'Rescanning…',
				skillsRescanOk: 'Rescan complete: {count} skills',
				skillsBuiltinMark: 'switchman built-in',
				skillsOriginBuiltin: 'built-in',
				skillsOriginRegistry: 'switchman registry',
				skillsOriginProjectDsh: 'project .dsh/skills',
				skillsOriginProjectAgents: 'project .agents/skills',
				skillsOriginCustom: 'custom directory',
				skillsOriginUserDsh: 'user ~/.dsh/skills',
				skillsOriginUserAgents: 'user ~/.agents/skills',
				skillsOriginPlugin: 'plugin',
				skillsStateOn: 'on',
				skillsStateOff: 'off',
				skillsStateLabel: 'Enable {name}',
				skillsLockedPlugin: 'Shipped by a plugin or preset; switch it there.',
				skillsLockedReadonly: 'Read-only location (a package, app bundle or .system); it cannot be changed here.',
				skillsShadowed: 'Shadowed by a nearer skill of the same name in this workspace.',
				skillsHandwritten: 'The switches are written by hand in SKILL.md; this tab leaves them alone, so edit the file to turn the skill on.',
				skillsBuiltinHint: 'Built-in: it can be switched off but not deleted.',
				skillsProvider: 'Provider',
				skillsPath: 'File',
				skillsInvocation: 'Invocable by',
				skillsInvModel: 'model',
				skillsInvUser: 'user',
				skillsInvNone: 'nobody (switched off)',
				skillsWhenToUse: 'When to use',
				skillsNoDescription: '(no description)',
				skillsNoContent: '(no body)',
				skillsEdit: 'Edit',
				skillsRemove: 'Delete',
				skillsConfirmDelete: 'Confirm delete',
				skillsNewTitle: 'New skill',
				skillsFieldName: 'Name',
				skillsFieldNameHelp: 'Lowercase letters, digits and single hyphens, e.g. my-skill; saved to ~/.dsh/skills/<name>/SKILL.md and listed above once created.',
				skillsFieldDescription: 'Description',
				skillsFieldContent: 'Body (Markdown)',
				skillsFieldContentHelp: 'The SKILL.md body; the form maintains the frontmatter name and description and keeps every other key as written.',
				skillsCreate: 'Create',
				skillsCreating: 'Creating…',
				skillsSave: 'Save',
				skillsSaving: 'Saving…',
				skillsCancel: 'Cancel',
				skillsNoticeCreated: 'Skill "{name}" created.',
				skillsNoticeSaved: 'Skill "{name}" saved.',
				skillsNoticeDeleted: 'Skill "{name}" deleted.',
				skillsToggleUnenforced: 'The registry has not picked the switch up yet; it applies within a moment.',
				skillsErrNameRequired: 'Enter a skill name.',
				skillsErrNetwork: 'The dsh-switchman host cannot be reached.',
				skillsLoading: 'Loading…',
				skillsUnavailable: 'The skills service is unavailable.',
				mcpLoading: 'Loading…',
				mcpLoadFailed: 'Failed to load the MCP configuration',
				mcpErrNetwork: 'No connection to the host; check that DSH is still running.',
				mcpRetry: 'Retry',
				mcpUnavailable: 'The MCP manager is unavailable',
				mcpEmpty: 'No MCP servers configured yet.',
				mcpName: 'Server name',
				mcpTransport: 'Transport',
				mcpAdd: 'Add',
				mcpErrName: 'The name must be 1-32 letters, digits, underscores or hyphens',
				mcpErrExists: 'That name already exists',
				mcpProbe: 'Test',
				mcpProbing: 'Testing…',
				mcpRestart: 'Restart',
				mcpRestarted: 'restarted',
				mcpRemove: 'Remove',
				mcpCommand: 'Command',
				mcpCommandHelp: 'The executable (a bare name is resolved on PATH); ${credential:REF} templates are expanded',
				mcpArgs: 'Arguments',
				mcpArgsHelp: 'Space separated; quotes group',
				mcpEnv: 'Environment',
				mcpEnvHelp: 'One KEY=VALUE per line; ${credential:REF} supported',
				mcpCwd: 'Working directory',
				mcpUrl: 'URL',
				mcpUrlHelp: 'An http:// or https:// endpoint',
				mcpHeaders: 'Headers',
				mcpHeadersHelp: 'One KEY=VALUE per line',
				mcpAdvanced: 'Advanced',
				mcpStartupTimeout: 'Startup timeout (ms)',
				mcpToolCallTimeout: 'Tool call timeout (ms, blank uses the default)',
				mcpToolLoading: 'Tool loading',
				mcpProbeFail: 'Test failed',
				mcpProbeOk: 'Test passed: {count} tools in {ms} ms',
				mcpProbeTruncated: '(tool list truncated)',
				mcpErrCommand: 'Enter a command',
				mcpErrUrl: 'Enter a URL',
				mcpErrUrlInvalid: 'The URL must start with http:// or https://',
				mcpErrTimeout: 'A timeout must be a positive integer',
				mcpErrArgs: 'An argument has an unclosed quote',
				mcpErrLines: 'Every line must be KEY=VALUE',
				mcpStatusNotSaved: 'not saved',
				mcpStatusConnected: 'connected',
				mcpStatusConnecting: 'connecting',
				mcpStatusReconnecting: 'reconnecting',
				mcpStatusCredentials: 'waiting for credentials',
				mcpStatusAuthorization: 'waiting for authorization',
				mcpStatusFailed: 'failed',
				mcpStatusDisabled: 'disabled',
				mcpStatusClosed: 'closed',
				mcpTools: '{count} tools',
				mcpConflict: 'The configuration changed elsewhere; the latest version is loaded, review it and save again',
				mcpSaved: 'Saved',
				mcpAddTitle: 'Add an MCP server',
				mcpAddHelp: 'Fill in and test a new server here; once saved it moves into the list above, where it is edited from then on.',
				mcpInventoryTitle: 'Servers in this profile',
				mcpInventoryHelp: 'Every MCP server this profile declares: the manager configuration, server rows, and plugin registrations. Each change here takes effect at once with its own save; a server registered by a plugin can be tested and restarted here but is managed where that plugin is configured.',
				mcpInventoryEmpty: 'No MCP server is declared in this profile.',
				mcpRescan: 'Rescan',
				mcpRescanning: 'Rescanning…',
				mcpRescanOk: 'Rescan complete: {count} servers',
				mcpMarkOk: 'Healthy',
				mcpMarkAlert: 'Needs attention',
				mcpSourceConfig: 'configuration',
				mcpSourceRow: 'server row',
				mcpSourcePlugin: 'plugin',
				mcpEdit: 'Edit',
				mcpCancel: 'Cancel',
				mcpConfirmDelete: 'Delete?',
				mcpEntryConflict: '{name} changed since it was listed; the list shows the current entry — review it and repeat.',
				mcpPluginHint: 'Registered by a plugin: manage the entry where that plugin is configured.',
				mcpRowHint: 'A server row: switch it off with the row’s “disabled” field; edit it here or in the profile.',
				tabDispatch: 'Dispatch',
				tabIntent: 'Intent',
				tabConstraints: 'Constraints',
				tabWatermark: 'Watermark',
				tabTrim: 'Trim',
				tabTeams: 'Teams',
				tabMemory: 'Memory',
				tabProjects: 'Project folders',
				projectFoldersLabel: 'Enable project folders',
				projectFoldersHelp: 'Associate related directories (frontend, backend, mobile…) with each workspace: the model sees them and their access level (read-only / editable) in every session. Off = nothing injected or granted; the settings below are kept.',
				projectFoldersOffNote: 'The feature is off: the settings below are kept but have no effect.',
				projectFoldersEmpty: 'No workspace yet.',
				projectFoldersNone: 'No associated folders yet.',
				projectFoldersLoading: 'Loading…',
				projectFoldersUnavailable: 'Project folders are unavailable on this host.',

				projectFoldersRetry: 'Retry',
				projectFoldersConflict: 'The project changed elsewhere; reloaded, please retry.',
				projectFoldersPickFailed: 'The directory chooser is unavailable.',
				projectFoldersWriteFailed: 'The write failed.',
				projectFolderAdd: 'Add folder',
				projectFolderPicking: 'Choose a directory…',
				projectFolderRemove: 'Remove',
				projectFolderLevel: 'Access level',
				projectLevelReadOnly: 'Read-only',
				projectLevelEditable: 'Editable',
				projectFolderNative: 'Added through DSH\'s own project settings',
				projectFolderMain: 'Main directory',
				projectChip: 'Project folders',
				memorySectionTitle: 'Memory',
				memoryEnabledLabel: 'Enable memory',
				memoryEnabledHelp:
					'When on, every step injects an index of the current project\'s and the global memories (name + one-line description) into the context; the model reads or saves full text on demand with the sw_memory_* tools. Off = nothing injected, no tools registered. On by default.',
				memoryAgentWriteLabel: 'Allow the agent to write memory',
				memoryAgentWriteHelp:
					'When on, the model may add, update or forget memories through sw_memory_save / sw_memory_forget (at most 5 saves per session; content that looks like a secret is refused). Off = read-only for the agent; only this page can edit.',
				memoryInjectMaxLabel: 'Index injection cap',
				memoryInjectMaxHelp:
					'How many memory index lines (project and global together) may be injected per step. 0 = inject no index. Anything beyond the cap is replaced by a single pointer line; the model can call sw_memory_list.',
				memoryTypeUser: 'User',
				memoryTypeFeedback: 'Feedback',
				memoryTypeProject: 'Project',
				memoryTypeReference: 'Reference',
				memoryTypeOther: 'Other',
				memoryErrNetwork: 'The memory store could not be reached.',
				memoryEditHelp:
					'Saving keeps the previous version in the history. If the entry changed since it was read, the save is refused: reload and retry.',
				memoryBtnSave: 'Save',
				memoryBtnCancel: 'Cancel',
				memoryHistoryTitle: 'History',
				memoryHistoryEmpty: 'No earlier versions kept.',
				memoryBtnUseVersion: 'Use this version',
				memorySaved: 'Saved.',
				memoryManagerTitle: 'Memory manager',
				memoryManagerHelp:
					'Browse, edit, file or forget the memories of one project. Filed entries are injected into the model; To file entries are stored but not injected until they are filed, or until a later session saves one of them again; forgotten ones sit in the Recycle bin. Tick several to handle them at once. Changes save at once; they do not go through the page-level save bar.',
				memoryProjectLabel: 'Project',
				memoryProjectGlobal: 'Global',
				memoryProjectInboxCount: '{count} to file',
				memoryInboxAlert: 'To file: {count} entries in {projects} project(s) — only filed memories reach the prompt',
				memoryInboxDot: '{count} memories to file',
				memoryInboxHandle: 'Handle now',
				memoryLanguageLabel: 'Memory language',
				memoryLanguageAuto: 'Model decides',
				memoryLanguageAutoOverride: 'Model decides (overrides the global setting)',
				memoryLanguageInherit: 'Follow the global setting',
				memoryLanguageSaved: 'Memory language saved; it applies from the next reply on',
				memoryLanguageHelp: 'New memory entries are written in this language. Unset means the model decides; a project’s setting wins over the global one.',
				memoryBtnRefresh: 'Refresh',
				memoryTrashTitle: 'Recycle bin',
				memoryLoading: 'Loading memories…',
				memoryBtnUnpin: 'Unpin',
				memoryBtnPin: 'Pin',
				memoryBtnEdit: 'Edit',
				memoryConfirmForget: 'Click again to forget',
				memoryBtnForget: 'Forget',
				memoryCreateTitle: 'New memory',
				memoryTargetLabel: 'Save to',
				memoryTargetProject: 'Specific project',
				memoryNameLabel: 'Name',
				memoryNameHelp: 'kebab-case, unique per project',
				memoryTypeLabel: 'Type',
				memoryDescriptionLabel: 'Description (one line, shown in the index)',
				memoryBodyLabel: 'Body',
				memoryReasonLabel: 'Reason for forgetting (optional)',
				memoryReasonPlaceholder: 'why this memory is dropped',
				memoryErrName: 'Enter a name first.',
				memoryErrExists: 'A memory with this name already exists; open it and edit instead.',
				memoryBtnCreate: 'Create',
				memoryForgotten: 'Moved to the recycle bin.',
				memoryTrashEmpty: 'The recycle bin is empty.',
				memoryBtnRestore: 'Restore',
				memoryRestored: 'Restored.',
				memoryConfirmPurge: 'Click again to delete for good',
				memoryBtnPurge: 'Delete for good',
				memoryPurged: 'Deleted for good.',
				memoryTabFiled: 'Filed',
				memoryBtnFile: 'File',
				memoryBtnUnfile: 'Unfile',
				memoryBatchFile: 'File selected',
				memoryBatchUnfile: 'Unfile selected',
				memoryFiled: 'Filed.',
				memoryUnfiled: 'Unfiled.',
				memoryTabInbox: 'To file',
				memoryFiledEmpty: 'No filed memories yet.',
				memoryInboxEmpty: 'Nothing left to file.',
				memorySelectAll: 'Select all',
				memoryClearSelection: 'Clear selection',
				memorySelectRow: 'Select this memory',
				memoryBatchSelected: '{n} selected',
				memoryBatchPin: 'Pin selected',
				memoryBatchUnpin: 'Unpin selected',
				memoryBatchForget: 'Forget selected',
				memoryConfirmBatchForget: 'Click again to forget the selection',
				memoryBatchRestore: 'Restore selected',
				memoryBatchPurge: 'Delete the selection for good',
				memoryConfirmBatchPurge: 'Click again to delete the selection for good',
				memoryBatchDone: '{n} done.',
				memoryBatchFailed: '{n} failed: ',
				tabUnsaved: 'Unsaved',
				tabsLabel: 'Settings sections',
				savedUpToDate: 'Up to date',
				trimModeLabel: 'Trim mode',
				trimModeHelp:
					'When to fold history into summaries at idle: off = never, advisory = the model folds itself (the engine appends a one-off nudge line at the pressure line), auto = automatic folds.',
				trimCriticalReliefLabel: 'Critical relief fold',
				trimCriticalReliefHelp: 'When on (default), advisory mode performs one mechanical fold itself at the critical line (trimAdvisoryCriticalPercent, 90 s cooldown) instead of only nudging.',
			trimVerboseLogLabel: 'Debug mode (verbose log)',
			trimVerboseLogHelp: 'On by default. When on, every engine step, gate evaluation and decision path is written to decisions.log (debug rows) for issue tracing; when off, only the key decision rows are kept. Exceptions always log full detail regardless of this switch.',
		trimDockLabel: 'fold {pressure}% (line {line}%)',
		trimDockTipDomain: 'Fold-engine domain: last PAID prompt (max of view/wire) over the effective window (cap included) — not the composer context meter projection; the two answer different questions and are not meant to converge.',
		trimDockTipMass: 'paid {mass} / window {window} tokens',
		trimDockTipMode: 'mode: {mode} (advisory = the model folds itself; auto = the engine folds)',
		trimDockTipReady: 'critical relief ready: one mechanical engine fold fires at the critical line',
		trimDockTipCooldown: 'critical relief cooling down, {seconds}s left',
				trimEnabledLabel: 'Enable auto-trim',
				trimEnabledHelp: 'Master switch for the context-trim layer.',
				trimLadderEnabledLabel: 'Ladder folding (T1/T2/T3)',
				trimLadderEnabledHelp:
					'Distill accumulated T1 summaries into T2, and T2 into T3, keeping long sessions flat.',
				trimBudgetEnabledLabel: 'Compress by budget',
				trimBudgetEnabledHelp: 'Adds an absolute compress target of min(pool target, current × ratio) as an extra fold tier between pressure and growth; the advisory nudge depth follows the same ratio. Off (or unusable inputs) = fail-open, exactly the pre-feature behavior.',
				trimProtectTaskIntentLabel: 'Protect task intent',
				trimProtectTaskIntentHelp: 'When on (default), the first user message (task intent) stays out of the automatic fold range. Turn off to let it fold like any other content.',
				surfaceFoldLabel: 'Ship folds to the session surface',
				surfaceFoldHelp:
					'Append host-style replace events so folds reach the wire even on frozen dispatches. Leave on.',
				trimSideModelLabel: 'Summarizer model',
				trimSideModelHelp: 'Route for fold summaries; defaults to following the session model. Also used by ladder distillations. Without a pinned effort, choose the lowest enabled level from model metadata; for a thinking on/off-only model, choose off. If reasoning is unsupported or metadata is unavailable, omit the effort and keep the model default.',
				trimFollowSession: 'Follow session model',
				trimEffortRecommended: 'Automatic (model recommendation)',
				trimFoldFallbackModelLabel: 'Fold fallback model',
				trimFoldFallbackModelHelp:
					'When the summary route fails, the fold retries on this model before degrading a pressure fold to a mechanical one. Its effort can be pinned separately; if unset, the model recommendation is used. Prefer a model with headroom on cooldowns, risk control, and concurrency limits — avoid sharing the pinned account with the main session. Empty = no fallback leg.',
				trimFallbackUnset: 'Unset (failed folds go straight to mechanical)',
				trimStateDirLabel: 'Ledger directory',
				trimStateDirHelp: 'Empty = the default per-host trim state directory.',
				trimProtectedTailLabel: 'Protected tail (messages)',
				trimProtectedTailHelp: 'The last N messages are never folded.',
				trimMaxFoldsPerHourLabel: 'Max folds per hour',
				trimMaxFoldsPerHourHelp: 'Cadence cap for side-model folds (emergency mechanical folds exempt).',
				compressBudgetRatioLabel: 'Budget fold ratio (0.1–0.9)',
				compressBudgetRatioHelp: 'Fold-down depth for the budget tier and the advisory nudge: compress target = current × ratio, floored at the pool budget. 0.5 keeps the default nudge text (“under ~50%”) unchanged.',
				trimLadderT2TokensLabel: 'Ladder T2 mass (tokens)',
				trimLadderT2TokensHelp:
					'Distill T1 summaries into one T2 once their combined mass reaches this.',
				trimLadderT2MinBlocksLabel: 'Ladder T2 blocks',
				trimLadderT2MinBlocksHelp: 'Minimum active T1 blocks a T2 distillation merges.',
				trimLadderT3TokensLabel: 'Ladder T3 mass (tokens)',
				trimLadderT3TokensHelp:
					'Condense T2 summaries into one T3 once their combined mass reaches this.',
				trimLadderT3MinBlocksLabel: 'Ladder T3 blocks',
				trimLadderT3MinBlocksHelp: 'Minimum active T2 blocks a T3 condensation merges.',
				trimGrowthLabel: 'Growth threshold (tokens)',
				trimGrowthHelp:
					'Fold once the view grows this many tokens since the last fold.',
				trimIncrementLabel: 'Increment threshold (tokens)',
				trimIncrementHelp: 'Minimum new tokens a foldable span must cover.',
				trimPressureLabel: 'Pressure threshold (%)',
				trimPressureHelp:
					'Fold when the outbound view reaches this percent of the context window.',
				trimEmergencyLabel: 'Emergency threshold (%)',
				trimEmergencyHelp:
					'Immediate mechanical fold at this percent of the window.',
				trimAdvisoryLabel: 'Advisory nudge line (%)',
				trimAdvisoryHelp: 'Advisory mode only: the model is nudged to fold itself at this percent of the window.',
				trimAdvisoryCriticalLabel: 'Advisory critical line (%)',
				trimAdvisoryCriticalHelp: 'Advisory mode only: at this percent the nudge escalates to a fold-down-this-turn order.',
				trimAdvisoryRepeatLabel: 'Advisory re-pin interval (ms)',
				trimAdvisoryRepeatHelp: 'Advisory mode only: after a nudge is pinned to the session tail, it re-pins at the new tail every this many ms (critical band halves it, 45 s floor). Default 120000.',
				trimWindowLabel: 'Window cap (tokens)',
				trimWindowHelp: 'Pressure and emergency tiers use min(model window, cap); 0 = follow wmForceTokens.',
				trimModeOff: 'Off',
				trimModeAdvisory: 'Advisory',
				trimModeAuto: 'Auto',
				teamsSectionTitle: 'Agent teams',
				teamsSectionDescription:
					"Switch the dispatch shape: off is plain subagent dispatch (DSH's factory conservative team policy takes over); on injects the self-first orchestration doctrine and enables Agent Teams.",
				teamsModeLabel: 'Agent teams mode',
				teamsModeHelp:
					'On by default. When on, the orchestration doctrine is injected and the DSH Agent Teams bundle is enabled; the doctrine is self-first: work stays in this session by default (reading, searching, editing, verifying) and is delegated only for context hygiene or a second perspective. With constraint recognition on, a resident team is only suggested on a >=2 structural-tag hit (parallel subtasks / permission isolation / sustained collaboration), otherwise the single session + on-demand skills stay the default path; with constraints off the resident-team trigger falls back to its unconditional text. The dispatch pools ⚠ authorization badges show only in this mode.',
				syncWhitelistLabel: 'Sync the subagent model whitelist',
				syncWhitelistHelp:
					'Independent switch (does not require agent teams mode): writes the union of the six pools over the DSH "Settings → Subagents → model selection" authorization list; dsh-switchman becomes the single source of truth.',
				whitelistSyncOk: 'Synced {count} entries ({time}).',
				whitelistSyncError: 'Sync failed: {error}',
				whitelistSyncPending: 'Waiting to sync…',
				whitelistSyncNote: 'Whitelist changes only affect sessions created afterwards.',
				uiSectionTitle: 'Interface',
				uiSectionDescription: "Display language for this plugin's own UI (badge, panel, this settings page).",
				uiLocaleLabel: 'Interface language',
				uiLocaleHelp: "Auto follows the DeepSeek Harness app language; picking a language forces this plugin's UI into it.",
				uiLocaleAuto: 'Auto (follow DSH)',
				intentSectionTitle: 'Intent routing',
				intentSectionDescription:
					"When the 'Auto' pseudo-model is picked, a small classifier model routes each turn to the best candidate by conversation content; with vendor cache-reuse window and a switch-confidence gate.",
				intentEnabledLabel: 'Enable intent routing',
				intentEnabledHelp:
					"Master switch; off = the 'Auto' selection goes straight down the fallback chain without any classifier call.",
				intentClassifierRouteLabel: 'Classifier model',
				intentClassifierRouteHelp:
					'Route (provider + model) of the small model that classifies each turn.',
				intentClassifierEffortLabel: 'Classifier reasoning effort',
				intentClassifierEffortHelp:
					'Optional pinned reasoning effort; overrides the adapter default.',
				intentClassifierKindLabel: 'Classifier kind',
				intentClassifierKindHelp:
					'chat = a chat model from the LLM catalog; systemone = decision type with a hand-configured endpoint + model.',
				intentClassifierKindChat: 'Chat model (LLM catalog)',
				intentClassifierKindSystemone: 'Decision (custom endpoint+model)',
				intentClassifierEndpointLabel: 'Decision endpoint',
				intentClassifierEndpointHelp: 'Full /v1/systemone URL called directly when the classifier kind is the decision endpoint (no llm provider)',
				intentSystemoneModelLabel: 'Decision endpoint model',
				intentSystemoneModelHelp: 'Model name sent to the decision endpoint (e.g. d3:4b-mxfp8); free text, no provider entry needed',
				intentEndpointUnset: 'Not set',
				intentCandidatesLabel: 'Candidates',
				intentCandidatesHelp:
					'Models the router may pick; note is a one-line capability description the classifier reads.',
				intentCandidatesEmpty:
					'No candidates yet: configure at least 1 candidate for routing to work.',
				intentCandidatesAdd: 'Add candidate',
				intentCandidateRemove: 'Remove candidate',
				intentCandidateEnable: 'Enable',
				intentCandidateUnset: 'Enabled but no model selected — excluded from routing until a model is chosen',
				intentCandidatePresetBadge: 'Preset',
				intentCandidateNotePlaceholder:
					'one-line capability note (read by the classifier)',
				intentCacheTtlLabel: 'Cache reuse window (seconds)',
				intentCacheTtlHelp:
					'Inside this window a low-confidence result keeps the current model, preserving the vendor prompt cache.',
				intentSwitchConfidenceLabel: 'Switch confidence (0–100)',
				intentSwitchConfidenceHelp:
					'The classifier confidence must reach this value to leave the current model.',
				intentTimeoutLabel: 'Classification timeout (ms)',
				intentTimeoutHelp:
					'Budget for the classifier call; timeout or failure falls back (fail-open).',
				intentHistoryMessagesLabel: 'History messages (1–20)',
				intentHistoryMessagesHelp:
					'How many recent messages are fed to the classifier.',
				intentHistoryMaxCharsLabel: 'Excerpt character budget',
				intentContextWindowLabel: 'Context window',
				intentContextWindowHelp: 'Context window (tokens) declared by the Auto pseudo-model; drives the usage popover and auto-compaction pressure. When 0.8× the window is below the force watermark the effective value is raised automatically, so the smooth handover fires first.',
				intentHistoryMaxCharsHelp:
					'Total character cap of the conversation excerpt (200–20000).',
				intentFallbackRouteLabel: 'Fallback model',
				intentFallbackRouteHelp:
					'On classification failure: last routed model → fallback → first candidate; empty = first candidate. Optionally pin a thinking effort; when unset, the fallback model default is used.',
				intentRouteUnset: 'Not set',
				intentEffortFollow: 'model default',
				intentDockAuto: 'Auto',
				intentDockUnrouted: 'unrouted',
				intentDockUsing: 'using',
				intentDockDecided: 'decided',
				intentDockUnconfigured:
					'Intent routing is not fully configured',
				intentDockCache: 'Cache window: {seconds}s left',
				intentDockOverflowRisk: 'candidate {model} window {window}k is below the handover line; may overflow near the cap',
				intentDockTipCandidates: 'candidates: {count}',
				intentDockTipOn: 'on',
				intentDockTipOff: 'off',
				intentModelLabelTrigger: 'Auto',
				intentModelLabelFull: 'Auto (intent routing)',
			},
		};

		/** Inline dictionaries for the extra interface locales (every
		 * UI_LOCALE_OPTIONS tag beyond zh/en). Inlined on purpose: the
		 * harness loads plugin client bundles as classic scripts, where
		 * ESM-only syntax (module meta context, dynamic module
		 * loading) is a parse-time SyntaxError there, and
		 * the plugin asset route serves only client*.js chunks — so an
		 * on-demand module fetch could never work. Key set mirrors the
		 * DICTS en table (verified by script at generation time). Keep in
		 * sync with UI_LOCALE_OPTIONS and the host ENUM_FIELDS. */
		const EXTRA_UI_DICTS = {
			'zh-TW': {
				badge: '自主決策',
				badgeTip: 'dsh-switchman：自主智慧代理編排規程已於執行期注入到每個工作階段（能自己做的盡量自己做，適合派發時才派發）——不修改任何內建預設，自訂預設同樣生效',
				handoverActive: '交接進行中',
				handoverPhaseBackup: '寫入交接文件',
				handoverPhaseCompacting: '壓縮上下文',
				handoverPhaseContinuation: '喚醒續接',
				handoverActiveTip: 'Switchman 正在背景交接：寫入交接文件並壓縮上下文，完成後自動繼續任務；期間會話靜止屬正常現象。',
				visionHintNeedsPool: '目前模型不支援讀圖：請在 dsh-switchman 設定中配置多模態池模型，之後用 /vision 傳送圖片。',
				visionHintUseVision: '目前模型不支援讀圖：圖片請用 /vision 傳送（將自動派發多模態池讀取）。',
				visionAutoConverted: '圖片直傳被拒：已自動改用 /vision 重送（由多模態池讀取）。',
				settingsTitle: 'dsh-switchman',
				panelLabel: 'Switchman 調度中心',
				settingsDescription: '設定 dsh-switchman 的各項偏好。',
				langSectionTitle: '語言偏好',
				langSectionDescription: '控制智能體的對話、程式碼註解與文件撰寫語言。',
				langScopeLabel: '語言作用範圍',
				langScopeHelp: '選擇這三項語言偏好的存放位置。',
				langScopeGlobal: '全域（本 profile）',
				langScopeProject: '按專案（.switchman/lang.json）',
				langProjectNote: '按專案模式：各專案讀取自身的 .switchman/lang.json；首次詢問的答案會寫入該檔案，檔案不存在時每個會話都會詢問。以下三項僅在全域模式生效。',
				langConversationLabel: '對話語言',
				langConversationHelp: '智能體回覆與討論使用的語言；未設定時會在首次使用時詢問一次並記住。',
				langCommentsLabel: '程式碼註解語言',
				langCommentsHelp: '智能體撰寫程式碼註解使用的語言。',
				langDocsLabel: '文件語言',
				langDocsHelp: '智能體撰寫文件使用的語言。',
				followConversation: '跟隨對話語言',
				notSetAsk: '未設定（首次使用時詢問）',
				customLanguage: '自訂…',
				customLanguagePlaceholder: '語言名稱或 BCP 標籤',
				customLanguageRequired: '請輸入自訂語言（1–48 個字元）。',
				currentValue: '目前：{value}',
				currentValueUnset: '目前：未設定',
				suggestedValue: '建議：{value}',
				save: '儲存',
				saving: '儲存中…',
				discard: '放棄修改',
				saveFailed: '本部署沒有接受這些值，已保留供你修改。',
				saveConflict: '設定已在其他位置更新。請放棄修改後重試。',
				formLoading: '正在載入設定…',
				formUnavailable: '該外掛目前未載入，暫時無法設定。',
				formReadOnly: '本部署的設定為唯讀。',
				dispatchSectionTitle: '派發池與模型排序',
				dispatchSectionDescription: '按任務複雜度把模型分組進六個派發池，並維護能力排序；僅影響 dsh-switchman 的委派調度。',
				dispatchProgress: '已設定 {pools}/6 池 · 已排名 {ranked} 項 · 模式 {mode}',
				poolEconomyTitle: '輕量池 · economy',
				poolEconomyDesc: '輕量批次與低複雜度任務',
				poolMechanicalTitle: '機械池 · mechanical',
				poolMechanicalDesc: '機械改寫與模板化操作',
				poolMainTitle: '主力池 · main',
				poolMainDesc: '常規編碼與日常任務',
				poolHardTitle: '高難池 · hard',
				poolHardDesc: '高難推理與大規模重構',
				poolVisionTitle: '多模態池 · vision',
				poolVisionDesc: '影像等多模態輸入任務',
				poolReviewTitle: '複審池 · review',
				poolReviewDesc: '唯讀複審與獨立驗證',
				poolSelectAll: '全選',
				poolClear: '清空',
				poolEmpty: '暫無候選模型',
				poolManualLabel: '手動序',
				poolManualHelp: '開啟後按清單順序派發（首個即首選）；未開啟按能力排序自動排。',
				poolManualSelected: '已選 · 派發優先序',
				poolManualAddable: '可新增',
				poolMoveTop: '登頂',
				poolMoveUp: '上移',
				poolMoveDown: '下移',
				poolRemoveOne: '移除',
				poolEffortFollow: '跟隨泳道',
				poolEffortLabel: '思考強度',
				poolEffortHelp: '手動指定該模型的思考強度，派發時優先於泳道預設',
				catalogLoading: '正在載入模型目錄…',
				catalogLoadFailed: '無法載入模型目錄。',
				catalogRetry: '重試',
				catalogPartial: '部分模型提供者暫時無法載入；已儲存的選擇仍可移除。',
				catalogEmpty: '目前沒有模型提供者公布模型。',
				catalogUnavailableGroup: '已儲存但目前不可用',
				catalogUnavailable: '目前不可用',
				unauthorizedBadge: '未在 DSH 設定的子智能體模型選擇授權清單中',
				unauthorizedHint: '標有 ⚠ 的模型未在 DSH 設定 → 子智能體 → 模型選擇 中授權，Agent 明確指定它們會被拒絕；去 DSH 設定授權，或讓 Agent 走隱式派發。',
				rankTitle: '能力排序',
				rankDescription: '序號即能力序（最強在前），可為每項錨定 S/A/B/C 檔。清單為六池選中 ∪ 已有排序；任意編輯都會固化目前顯示順序。',
				rankEmpty: '先在上方池中勾選模型，排序清單會自動出現。',
				rankTier: '檔位',
				rankTierNone: '—',
				rankMoveUp: '上移',
				rankMoveDown: '下移',
				rankRemove: '移出排序',
				enforceLabel: '執行模式',
				enforceOff: '關閉',
				enforceAdvice: '建議',
				enforceEnforce: '強制',
				enforceHelpOff: '不向委派注入任何池子指引。',
				enforceHelpAdvice: '池子指引作為建議注入，模型可自行偏離。',
				enforceHelpEnforce: '池子指引作為硬性約束注入，偏離會被拒絕。',
				wmSectionTitle: '上下文水位',
				wmSectionDescription: '按 token 用量分級收緊行為：建議、限讀與收尾、自動交接。',
				wmSoftLabel: '建議水位（soft）',
				wmSoftHelp: '達到後出現橫幅提示，並建議委派與整理上下文。',
				wmHardLabel: '硬水位（hard）',
				wmHardHelp: '達到後讀取預算收緊，並建議收尾目前工作。',
				wmForceLabel: '強制水位（force）',
				wmForceHelp: '達到後建議寫交接文件並壓縮（可設為自動）。',
				wmReadBudgetLabel: '單次讀取預算',
				wmReadBudgetHelp: '每次讀取的 token 預算；每輪上限為其兩倍。',
				wmFoldReadCapLabel: '裁剪模式單次讀取上限',
				wmFoldReadCapHelp: '開啟內容裁剪時，單次 read/glob/grep 結果的上限（token）：超出的結果只保留前一部分，並提示用更小的範圍（下一個 offset/limit 或更窄的查詢）在同一輪內繼續讀取；不會拒絕後續讀取。預設 8000。',
				wmNumberInvalid: '請輸入不小於 {min} 的整數。',
				wmNumberInvalidMax: '請輸入 {min} 到 {max} 之間的數。',
				wmOrderInvalid: '三檔水位需嚴格遞增：soft < hard < force。',
				wmDenyModeLabel: '硬檔行為',
				wmNoFoldTiersLabel: '未啟用摺疊時的檔位',
				wmNoFoldTiersDerive: '依規則推導',
				wmNoFoldTiersInherit: '沿用上方數值',
				wmNoFoldTiersHelpDerive:
					'未啟用摺疊時：強制檔取 wmForceTokens 的 90%，硬檔取 wmHardTokens 的 90%（不超過推導後的強制檔），軟檔取 wmSoftTokens 與「工作階段起始 + 20k」中較小者。只會提前，不會延後。',
				wmNoFoldTiersHelpInherit: '未啟用摺疊時，三檔直接使用上方填寫的數值。',
				wmDenyModeCap: '限流放行',
				wmDenyModeDeny: '直接拒絕',
				wmDenyModeHelpCap: '超出讀取預算的呼叫放行，但記錄警示。',
				wmDenyModeHelpDeny: '超出讀取預算的呼叫直接拒絕。',
				wmAutoHandoverLabel: '自動交接',
				wmAutoHandoverHelp: '達到強制水位時自動寫交接文件並壓縮，無需手動確認。',
				wmSubagentTitle: '子智能體',
				wmSubagentCapLabel: '子智能體上下文上限',
				wmSubagentCapHelp: '開啟後子智能體可用下方獨立強制閾值；關閉則完全跟隨上方三檔水位。',
				wmSubagentForceLabel: '子智能體強制閾值',
				wmSubagentForceHelp: '僅覆蓋子智能體的 force 檔（soft/hard 與主會話共用）；0 = 跟隨上方強制水位。',
				wmSubagentWindowRatioLabel: '子代理視窗比例',
				wmSubagentWindowRatioHelp:
					'按子代理自身模型視窗縮放三檔：force = min(靜態檔，視窗×比例)，soft/hard 同比收縮；只收緊不放寬。',
				wmSubagentFollowForce: '跟隨 force 檔（0）',
				wmCommands: '命令：/ctx-pause 暫停水位干預 · /ctx-resume 恢復干預 · /ctx-handover 立即寫交接文件並壓縮。',
				trimSectionTitle: '上下文裁剪',
				tabGeneral: '通用',
				saveConflictTabs: '設定已被其他來源修改，請先放棄所有分頁的未儲存變更',
				tabInstructions: '指令',
				tabMcp: 'MCP',
				mcpDescription: '設定 DSH 內建 MCP 管理器的伺服器。此頁籤單獨儲存，儲存後立即生效、無需重新啟動；其它頁籤的儲存不會影響這些伺服器。',
				tabSkills: '技能',
				skillsDescription: '列出原生技能目錄（`.dsh/skills`、`.agents/skills`、`~/.dsh/skills`、`~/.agents/skills`）中的技能（直接讀取磁碟，新增即現）以及全域技能註冊表解析到的技能，全部自動發現。勾選框即時啟停；dsh-switchman 內建技能只能啟停、不能刪除；也可以在下方新建、在詳情裡編輯或刪除你自己的技能。每次操作單獨儲存並立即生效。',
				skillsInventoryTitle: '已有技能',
				skillsInventoryHelp: '點擊名稱查看詳情；勾選框控制啟用，右側按鈕用於編輯或刪除。',
				skillsInventoryEmpty: '沒有發現任何技能。',
				skillsRescan: '重新掃描',
				skillsRescanning: '掃描中…',
				skillsRescanOk: '已重新掃描，共 {count} 個技能',
				skillsBuiltinMark: 'switchman 內建',
				skillsOriginBuiltin: '內建技能',
				skillsOriginRegistry: 'switchman 註冊表',
				skillsOriginProjectDsh: '專案 .dsh/skills',
				skillsOriginProjectAgents: '專案 .agents/skills',
				skillsOriginCustom: '自訂目錄',
				skillsOriginUserDsh: '使用者 ~/.dsh/skills',
				skillsOriginUserAgents: '使用者 ~/.agents/skills',
				skillsOriginPlugin: '外掛提供',
				skillsStateOn: '已啟用',
				skillsStateOff: '已停用',
				skillsStateLabel: '啟用 {name}',
				skillsLockedPlugin: '由外掛或預設提供，無法在此切換。',
				skillsLockedReadonly: '位於唯讀位置（軟體包、應用程式包或 .system），無法在此修改。',
				skillsShadowed: '被本工作區更近層的同名技能覆蓋。',
				skillsHandwritten: '開關由 SKILL.md 手寫設定，此處不會改動；請在檔案中修改以啟用。',
				skillsBuiltinHint: '內建技能：可以停用，不能刪除。',
				skillsProvider: '提供者',
				skillsPath: '檔案',
				skillsInvocation: '可呼叫方',
				skillsInvModel: '模型',
				skillsInvUser: '使用者',
				skillsInvNone: '無（已停用）',
				skillsWhenToUse: '使用時機',
				skillsNoDescription: '（沒有描述）',
				skillsNoContent: '（沒有正文）',
				skillsEdit: '編輯',
				skillsRemove: '刪除',
				skillsConfirmDelete: '確認刪除',
				skillsNewTitle: '新建技能',
				skillsFieldName: '名稱',
				skillsFieldNameHelp: '小寫字母、數字和單一連字號，例如 my-skill；儲存到 ~/.dsh/skills/<名稱>/SKILL.md，建立後自動進入上方列表。',
				skillsFieldDescription: '描述',
				skillsFieldContent: '正文（Markdown）',
				skillsFieldContentHelp: 'SKILL.md 的正文；frontmatter 中的 name 與 description 由本表單維護，其它鍵保持不變。',
				skillsCreate: '建立',
				skillsCreating: '建立中…',
				skillsSave: '儲存',
				skillsSaving: '儲存中…',
				skillsCancel: '取消',
				skillsNoticeCreated: '技能「{name}」已建立。',
				skillsNoticeSaved: '技能「{name}」已儲存。',
				skillsNoticeDeleted: '技能「{name}」已刪除。',
				skillsToggleUnenforced: '註冊表尚未套用本次切換，稍候會自動生效。',
				skillsErrNameRequired: '請填寫技能名稱。',
				skillsErrNetwork: '無法連線 dsh-switchman 宿主。',
				skillsLoading: '載入中…',
				skillsUnavailable: '技能服務不可用。',
				mcpLoading: '載入中…',
				mcpLoadFailed: '載入 MCP 設定失敗',
				mcpErrNetwork: '無法連線到主機，請確認 DSH 仍在執行。',
				mcpRetry: '重試',
				mcpUnavailable: 'MCP 管理器不可用',
				mcpEmpty: '尚未設定 MCP 伺服器。',
				mcpName: '伺服器名稱',
				mcpTransport: '傳輸方式',
				mcpAdd: '新增',
				mcpErrName: '名稱須為 1–32 個字母、數字、底線或連字號',
				mcpErrExists: '該名稱已存在',
				mcpProbe: '檢測',
				mcpProbing: '檢測中…',
				mcpRestart: '重新啟動',
				mcpRestarted: '已重新啟動',
				mcpRemove: '移除',
				mcpCommand: '指令',
				mcpCommandHelp: '可執行檔（PATH 中的程式可直接寫名稱）；支援 ${credential:REF} 範本',
				mcpArgs: '參數',
				mcpArgsHelp: '以空白分隔，引號可分組',
				mcpEnv: '環境變數',
				mcpEnvHelp: '每行一條 KEY=VALUE；支援 ${credential:REF}',
				mcpCwd: '工作目錄',
				mcpUrl: 'URL',
				mcpUrlHelp: 'http:// 或 https:// 端點',
				mcpHeaders: '請求標頭',
				mcpHeadersHelp: '每行一條 KEY=VALUE',
				mcpAdvanced: '進階',
				mcpStartupTimeout: '啟動逾時（毫秒）',
				mcpToolCallTimeout: '工具呼叫逾時（毫秒，留空使用預設值）',
				mcpToolLoading: '工具載入',
				mcpProbeFail: '檢測失敗',
				mcpProbeOk: '檢測通過：{count} 個工具，耗時 {ms} 毫秒',
				mcpProbeTruncated: '（工具清單已截斷）',
				mcpErrCommand: '請填寫指令',
				mcpErrUrl: '請填寫 URL',
				mcpErrUrlInvalid: 'URL 須以 http:// 或 https:// 開頭',
				mcpErrTimeout: '逾時須為正整數',
				mcpErrArgs: '參數中有未閉合的引號',
				mcpErrLines: '每行須為 KEY=VALUE 格式',
				mcpStatusNotSaved: '未儲存',
				mcpStatusConnected: '已連線',
				mcpStatusConnecting: '連線中',
				mcpStatusReconnecting: '重新連線中',
				mcpStatusCredentials: '等待憑證',
				mcpStatusAuthorization: '等待授權',
				mcpStatusFailed: '失敗',
				mcpStatusDisabled: '已停用',
				mcpStatusClosed: '未連線',
				mcpTools: '{count} 個工具',
				mcpConflict: '設定已被其它頁面修改，已載入最新版本，請核對後重新儲存',
				mcpSaved: '已儲存',
				mcpAddTitle: '新增 MCP 伺服器',
				mcpAddHelp: '新伺服器先在這裡填寫並檢測；儲存後它會移入上方清單，之後在上方編輯。',
				mcpInventoryTitle: '本 Profile 中的伺服器',
				mcpInventoryHelp: '此處列出本 Profile 宣告的全部 MCP 伺服器：管理器設定、伺服器行與外掛註冊。此處的修改即時單獨儲存並生效；外掛註冊的伺服器可在此檢測與重新啟動，但須在所屬外掛的設定處管理。',
				mcpInventoryEmpty: '本 Profile 未宣告任何 MCP 伺服器。',
				mcpRescan: '重新掃描',
				mcpRescanning: '重新掃描中…',
				mcpRescanOk: '重新掃描完成：{count} 台伺服器',
				mcpMarkOk: '正常',
				mcpMarkAlert: '異常',
				mcpSourceConfig: '設定',
				mcpSourceRow: '伺服器行',
				mcpSourcePlugin: '外掛',
				mcpEdit: '編輯',
				mcpCancel: '取消',
				mcpConfirmDelete: '確認刪除？',
				mcpEntryConflict: '{name} 在列出後被修改，清單已顯示目前條目，請核對後重試。',
				mcpPluginHint: '由外掛註冊：請在所屬外掛的設定處管理該條目。',
				mcpRowHint: '伺服器行：以該行的「disabled」欄位停用；可在此或 Profile 中編輯。',
				tabDispatch: '派發',
				tabIntent: '意圖',
				tabConstraints: '約束',
				tabWatermark: '水位',
				tabTrim: '裁剪',
				tabTeams: '團隊',
				tabMemory: '記憶',
				tabProjects: '專案資料夾',
				projectFoldersLabel: '啟用專案資料夾',
				projectFoldersHelp: '把前端、後端、行動端等相關目錄關聯到目前工作區：模型會在每個工作階段看到這些目錄及其存取層級（唯讀 / 可編輯）。關閉 = 不注入、不授權，下方的設定保留。',
				projectFoldersOffNote: '功能已關閉：以下設定保留，但不會生效。',
				projectFoldersEmpty: '還沒有工作區。',
				projectFoldersNone: '尚未關聯資料夾。',
				projectFoldersLoading: '正在載入…',
				projectFoldersUnavailable: '目前宿主不提供專案資料夾。',

				projectFoldersRetry: '重試',
				projectFoldersConflict: '專案設定已被另一處修改，已重新載入，請重試。',
				projectFoldersPickFailed: '無法開啟目錄選擇器。',
				projectFoldersWriteFailed: '寫入失敗。',
				projectFolderAdd: '新增資料夾',
				projectFolderPicking: '請選擇目錄…',
				projectFolderRemove: '移除',
				projectFolderLevel: '存取層級',
				projectLevelReadOnly: '唯讀',
				projectLevelEditable: '可編輯',
				projectFolderNative: '由 DSH 自帶的專案設定新增',
				projectFolderMain: '主目錄',
				projectChip: '專案資料夾',
				memorySectionTitle: '記憶',
				memoryEnabledLabel: '啟用記憶',
				memoryEnabledHelp:
					'開啟後，每個會話步驟會把目前專案與全域記憶的索引（名稱 + 一行描述）注入上下文，模型可用 sw_memory_* 工具按需讀取或儲存全文。關閉 = 不注入、不註冊工具。預設開啟。',
				memoryAgentWriteLabel: '允許代理寫入記憶',
				memoryAgentWriteHelp:
					'開啟後，模型可透過 sw_memory_save / sw_memory_forget 新增、更新或遺忘記憶（每個會話最多 5 次儲存，含疑似密鑰的內容會被拒絕）。關閉 = 對代理唯讀，僅本頁可編輯。',
				memoryInjectMaxLabel: '索引注入上限',
				memoryInjectMaxHelp:
					'每步最多注入多少條記憶索引（專案與全域合計）。0 = 不注入索引。超出部分以一行提示代替，模型可用 sw_memory_list 查看。',
				memoryTypeUser: '用戶',
				memoryTypeFeedback: '回饋',
				memoryTypeProject: '專案',
				memoryTypeReference: '參考',
				memoryTypeOther: '其他',
				memoryErrNetwork: '無法連線到記憶儲存。',
				memoryEditHelp:
					'儲存會把上一版留在歷史裡。若該條目在你讀取後已被改動，儲存會被拒絕——請重新整理後再試。',
				memoryBtnSave: '儲存',
				memoryBtnCancel: '取消',
				memoryHistoryTitle: '歷史版本',
				memoryHistoryEmpty: '沒有保留更早的版本。',
				memoryBtnUseVersion: '使用此版本',
				memorySaved: '已儲存。',
				memoryManagerTitle: '記憶管理',
				memoryManagerHelp:
					'瀏覽、編輯、歸檔或遺忘某一專案的記憶。已歸檔的條目會注入模型；待歸檔的已儲存但不注入，歸檔後生效，或後續會話再次儲存同一記憶時自動歸檔；遺忘的進「回收站」。勾選多則可批次處理。改動立即儲存，不經頁面級儲存列。',
				memoryProjectLabel: '專案',
				memoryProjectGlobal: '全域',
				memoryProjectInboxCount: '{count} 條待歸檔',
				memoryInboxAlert: '{projects} 個專案共 {count} 則記憶待歸檔，歸檔後才會注入提示詞',
				memoryInboxDot: '{count} 則記憶待歸檔',
				memoryInboxHandle: '前往處理',
				memoryLanguageLabel: '記憶語言',
				memoryLanguageAuto: '由模型決定',
				memoryLanguageAutoOverride: '由模型決定（覆寫全域設定）',
				memoryLanguageInherit: '跟隨全域設定',
				memoryLanguageSaved: '記憶語言已儲存，下一次回覆起生效',
				memoryLanguageHelp: '新寫入的記憶條目的描述與內文使用該語言；未設定時由模型決定，專案設定優先於全域設定。',
				memoryBtnRefresh: '重新整理',
				memoryTrashTitle: '回收站',
				memoryLoading: '正在載入記憶…',
				memoryBtnUnpin: '取消置頂',
				memoryBtnPin: '置頂',
				memoryBtnEdit: '編輯',
				memoryConfirmForget: '再點一次以遺忘',
				memoryBtnForget: '遺忘',
				memoryCreateTitle: '新增記憶',
				memoryTargetLabel: '儲存到',
				memoryTargetProject: '指定專案',
				memoryNameLabel: '名稱',
				memoryNameHelp: 'kebab-case，專案內唯一',
				memoryTypeLabel: '類型',
				memoryDescriptionLabel: '描述（一行，會進入索引）',
				memoryBodyLabel: '內文',
				memoryReasonLabel: '遺忘原因（可選）',
				memoryReasonPlaceholder: '為什麼捨棄這條記憶',
				memoryErrName: '請先填寫名稱。',
				memoryErrExists: '已有同名記憶；請開啟它進行編輯。',
				memoryBtnCreate: '建立',
				memoryForgotten: '已移入回收站。',
				memoryTrashEmpty: '回收站是空的。',
				memoryBtnRestore: '還原',
				memoryRestored: '已還原。',
				memoryConfirmPurge: '再點一次以永久刪除',
				memoryBtnPurge: '永久刪除',
				memoryPurged: '已永久刪除。',
				memoryTabFiled: '已歸檔',
				memoryBtnFile: '歸檔',
				memoryBtnUnfile: '取消歸檔',
				memoryBatchFile: '歸檔選取',
				memoryBatchUnfile: '取消歸檔選取',
				memoryFiled: '已歸檔。',
				memoryUnfiled: '已取消歸檔。',
				memoryTabInbox: '待歸檔',
				memoryFiledEmpty: '還沒有已歸檔的記憶。',
				memoryInboxEmpty: '沒有待歸檔的記憶。',
				memorySelectAll: '全選',
				memoryClearSelection: '取消選取',
				memorySelectRow: '選取這則記憶',
				memoryBatchSelected: '已選 {n} 則',
				memoryBatchPin: '置頂所選',
				memoryBatchUnpin: '取消置頂所選',
				memoryBatchForget: '遺忘所選',
				memoryConfirmBatchForget: '再點一次以遺忘所選',
				memoryBatchRestore: '還原所選',
				memoryBatchPurge: '永久刪除所選',
				memoryConfirmBatchPurge: '再點一次以永久刪除所選',
				memoryBatchDone: '已處理 {n} 則。',
				memoryBatchFailed: '{n} 則未成功：',
				tabUnsaved: '未儲存',
				tabsLabel: '設定分類',
				savedUpToDate: '已是最新',
				trimModeLabel: '自動裁剪模式',
				trimModeHelp:
					'閒置時何時將歷史摺疊為摘要：off = 從不摺疊，advisory = 模型自主摺疊（達壓力線時引擎於系統提示注入一次性提醒），auto = 自動摺疊。',
				trimCriticalReliefLabel: '臨界救援摺疊',
				trimCriticalReliefHelp: '開啟後（預設），advisory 模式壓力到達臨界線（trimAdvisoryCriticalPercent）時引擎自動執行一次機械摺疊（90 秒冷卻），不再只依賴提示。',
			trimVerboseLogLabel: '調試模式（詳細日誌）',
			trimVerboseLogHelp: '預設關閉。開啟後引擎的每個執行步驟、閘門判定與決策路徑都會寫入 decisions.log（debug 行），便於問題追溯；關閉時只記錄關鍵決策行。無論開關與否，異常始終記錄完整細節。',
		trimDockLabel: '摺疊 {pressure}%（線 {line}%）',
		trimDockTipDomain: '摺疊引擎口徑：最近一次實付 prompt（max(view, wire)）÷ 有效視窗（含上限）——不是輸入框旁上下文面板的預測口徑，兩者本就不同、不應收斂。',
		trimDockTipMass: '實付 {mass} / 視窗 {window} tokens',
		trimDockTipMode: '模式：{mode}（advisory=模型自行摺疊；auto=引擎自動摺疊）',
		trimDockTipReady: '臨界紓緩就緒：達到 80% 線即由引擎機械摺疊一次',
		trimDockTipCooldown: '臨界紓緩冷卻中，剩 {seconds}s',
				trimEnabledLabel: '啟用自動裁剪',
				trimEnabledHelp: '上下文裁剪層的總開關。',
				trimLadderEnabledLabel: '階梯摺疊（T1/T2/T3）',
				trimLadderEnabledHelp: '把累積的 T1 摘要再蒸餾為 T2、T2 再凝聚為 T3，讓長會話檢視保持平穩。',
				trimProtectTaskIntentLabel: '保護任務意圖',
				trimProtectTaskIntentHelp: '第一條 user 訊息（任務意圖）永不摺疊。關閉後它可進入摺疊範圍。',
				surfaceFoldLabel: '把摺疊寫入會話表面',
				surfaceFoldHelp: '追加宿主風格的替換事件，讓摺疊在凍結派發下也能到達線上。建議保持開啟。',
				trimSideModelLabel: '摘要模型',
				trimSideModelHelp: '摺疊摘要使用的模型路由；預設「跟隨對話模型」。階梯蒸餾同樣使用該路由。未手動指定思考等級時，依模型中繼資料自動選擇最低啟用等級；模型僅提供思考開／關切換時取關閉。不支援思考或中繼資料不可用時，不傳思考等級並沿用模型預設。',
				trimFollowSession: '跟隨對話模型',
				trimEffortRecommended: '自動（依模型推薦規則）',
				trimFoldFallbackModelLabel: '摺疊異常備援模型',
				trimFoldFallbackModelHelp: '摘要模型呼叫失敗時改用該模型重試；仍失敗則壓力摺疊退回機械摺疊。思考等級可單獨指定；留空時依該模型推薦規則自動選擇。盡量選擇沒有冷卻、風控或並行限制的模型，避免與主對話共用同一帳號。留空 = 無備援。',
				trimFallbackUnset: '未設定（失敗時直接機械摺疊）',
				trimStateDirLabel: '帳本目錄',
				trimStateDirHelp: '留空 = 預設的裁剪狀態目錄。',
				trimProtectedTailLabel: '保護尾部（條數）',
				trimProtectedTailHelp: '最後 N 訊息永不摺疊。',
				trimMaxFoldsPerHourLabel: '每小時摺疊上限',
				trimMaxFoldsPerHourHelp: '帶模型呼叫的摺疊節奏上限（緊急機械摺疊不受限）。',
				trimLadderT2TokensLabel: '階梯 T2 質量（token）',
				trimLadderT2TokensHelp: 'T1 摘要總質量達到該值後蒸餾為一個 T2。',
				trimLadderT2MinBlocksLabel: '階梯 T2 塊數',
				trimLadderT2MinBlocksHelp: '一次 T2 蒸餾至少合併的活躍 T1 塊數。',
				trimLadderT3TokensLabel: '階梯 T3 質量（token）',
				trimLadderT3TokensHelp: 'T2 摘要總質量達到該值後凝聚為一個 T3。',
				trimLadderT3MinBlocksLabel: '階梯 T3 塊數',
				trimLadderT3MinBlocksHelp: '一次 T3 凝聚至少合併的活躍 T2 塊數。',
				trimGrowthLabel: '增長閾值（token）',
				trimGrowthHelp: '檢視較上次摺疊增長超過該 token 數後觸發摺疊。',
				trimIncrementLabel: '增量閾值（token）',
				trimIncrementHelp: '可摺疊片段至少要涵蓋的新增 token 數。',
				trimPressureLabel: '壓力閾值（%）',
				trimPressureHelp: '出站檢視達到上下文視窗的這一百分比時摺疊。',
				trimEmergencyLabel: '緊急閾值（%）',
				trimEmergencyHelp: '達到視窗的這一百分比時立即機械摺疊。',
				trimAdvisoryLabel: 'Advisory 提醒線（%）',
				trimAdvisoryHelp: '僅 advisory 模式：壓力達到視窗的這一百分比時，提醒模型自行摺疊。',
				trimAdvisoryCriticalLabel: 'Advisory 升級線（%）',
				trimAdvisoryCriticalHelp: '僅 advisory 模式：達到這一百分比時，提醒升級為本輪必須摺疊的指令。',
				trimModeOff: '關閉',
				trimWindowLabel: '視窗上限（token）',
				trimWindowHelp: '壓力與緊急檔按 min(模型視窗, 上限) 計算；0 = 跟隨強制水位（wmForceTokens）。',
				trimModeAdvisory: '僅建議',
				trimModeAuto: '自動',
				teamsSectionTitle: '智能體團隊',
				teamsSectionDescription: '切換派發形態：關閉為純 subagent 派發（DSH 出廠保守團隊策略接管）；開啟後注入自優先編排規程並啟用 Agent Teams。',
				teamsModeLabel: '智能體團隊模式',
				teamsModeHelp: '預設開啟。開啟後注入編排規程並自動啟用 DSH 的 Agent Teams bundle；規程為自優先：預設在本對話內完成工作（讀取、搜尋、編輯、驗證），僅在需要上下文衛生或第二視角時才委派。約束識別開啟時，僅當命中 ≥2 條結構性標籤（並行子任務/權限隔離/持續協作）才建議常駐團隊，否則預設仍走單一對話 + 按需 skill；約束識別關閉時，常駐團隊的觸發回退為無條件文本。派發池的 ⚠ 授權徽標僅在開啟時顯示。',
				syncWhitelistLabel: '同步子智能體模型白名單',
				syncWhitelistHelp: '獨立開關（不依賴智能體團隊模式）：把六池選中模型的聯集整體寫入 DSH「設定 → 子智能體 → 模型選擇」的授權清單；dsh-switchman 成為唯一事實來源。',
				whitelistSyncOk: '已同步 {count} 條（{time}）。',
				whitelistSyncError: '同步失敗：{error}',
				whitelistSyncPending: '等待同步…',
				whitelistSyncNote: '白名單變更僅對之後新建的會話生效。',
				uiSectionTitle: '介面',
				uiSectionDescription: '本外掛自身 UI（徽章、面板、此設定頁）的顯示語言。',
				uiLocaleLabel: '介面語言',
				uiLocaleHelp: '「自動」跟隨 DeepSeek Harness 應用程式語言；指定語言後，本外掛的 UI 固定使用該語言。',
				uiLocaleAuto: '自動（跟隨 DSH）',
				intentSectionTitle: '意圖識別',
				intentSectionDescription:
					'選擇「自動」模型時，按對話內容用分類器小模型自動路由候選模型；含供應商快取續用視窗與切換信心門檻。',
				intentEnabledLabel: '啟用意圖識別',
				intentEnabledHelp:
					'主開關；關閉時選中「自動」直接走備援鏈，不發起分類呼叫。',
				intentClassifierRouteLabel: '分類器模型',
				intentClassifierRouteHelp: '執行分類的小模型路由（provider + model）。',
				intentClassifierEffortLabel: '分類器思考強度',
				intentClassifierEffortHelp:
					'可選固定 reasoning effort，優先於配接器預設。',
				intentClassifierKindLabel: '分類器類型',
				intentClassifierKindHelp:
					'chat = 直接選 LLM 目錄裡的對話模型；systemone = 手填端點+模型的決策類型。',
				intentClassifierKindChat: '對話模型 (LLM 目錄)',
				intentClassifierKindSystemone: '決策類型 (自配端點+模型)',
				intentClassifierEndpointLabel: '決策端點',
				intentClassifierEndpointHelp: '分類器類型為「決策端點」時直接呼叫的 /v1/systemone 完整 URL（不經 llm 提供方）',
				intentSystemoneModelLabel: '決策端點模型',
				intentSystemoneModelHelp: '傳送到決策端點的 model 參數（如 d3:4b-mxfp8），自由填寫，無需存在於模型供應商清單',
				intentEndpointUnset: '未設定',
				intentCandidatesLabel: '候選模型',
				intentCandidatesHelp:
					'可被自動路由到的模型清單；note 是給分類器看的一句話能力描述。',
				intentCandidatesEmpty: '暫無候選：至少設定 1 個候選，「自動」才能路由。',
				intentCandidatesAdd: '新增候選',
				intentCandidateRemove: '刪除候選',
				intentCandidateEnable: '啟用',
				intentCandidateUnset: '已啟用但未選模型：暫不參與路由，選一個模型即生效',
				intentCandidatePresetBadge: '預置',
				intentCandidateNotePlaceholder: '一句話能力描述（給分類器看）',
				intentCacheTtlLabel: '快取續用視窗（秒）',
				intentCacheTtlHelp:
					'視窗內信心不足時沿用目前模型，避免打斷供應商 prompt cache。',
				intentSwitchConfidenceLabel: '切換信心（0–100）',
				intentSwitchConfidenceHelp:
					'分類信心達到該值才允許離開目前模型。',
				intentTimeoutLabel: '分類逾時（毫秒）',
				intentTimeoutHelp:
					'分類呼叫預算；逾時或失敗時按備援鏈放行（fail-open）。',
				intentHistoryMessagesLabel: '歷史訊息條數（1–20）',
				intentHistoryMessagesHelp: '餵給分類器的最近訊息條數。',
				intentHistoryMaxCharsLabel: '摘錄字元預算',
				intentContextWindowLabel: '上下文視窗',
				intentContextWindowHelp: 'Auto 偽模型宣告的上下文視窗（token），用於用量顯示與自動壓縮水位；當 0.8×視窗低於 force 水位時生效值會自動抬升，確保平滑交接先觸發。',
				intentHistoryMaxCharsHelp: '對話摘錄的總字元上限（200–20000）。',
				intentFallbackRouteLabel: '備援模型',
				intentFallbackRouteHelp:
					'分類失敗時依次：上一輪實際路由 → 備援模型 → 候選第一位；留空用候選第一位。可選固定思考等級；未指定時使用備援模型預設等級。',
				intentRouteUnset: '未設定',
				intentEffortFollow: '跟隨模型預設',
				intentDockAuto: '自動',
				intentDockUnrouted: '未路由',
				intentDockUsing: '在用',
				intentDockDecided: '決策',
				intentDockUnconfigured: '意圖識別未設定完整',
				intentDockCache: '快取視窗剩餘 {seconds} 秒',
				intentDockOverflowRisk: '候選 {model} 視窗 {window}k 低於交接線，接近上限可能溢出',
				intentDockTipCandidates: '候選：{count}',
				intentDockTipOn: '開',
				intentDockTipOff: '關',
				intentModelLabelTrigger: '自動',
				intentModelLabelFull: '自動（意圖識別）',
				wmDynamicEnabledLabel: '動態水位',
				wmDynamicEnabledHelp: '開啟後依最近樣本提前水位干預；關閉則僅使用靜態檔位。',
				wmCacheAdaptiveLabel: '快取視窗自適應（P90）',
				wmCacheAdaptiveHelp: '開啟後（需先開動態水位）作為成本訊號輸入的快取 TTL 改為最近輪間隔的 P90，夾在 60s–600s 的廠商安全邊界內，樣本不足時回退固定 300s；結果僅寫入宿主日誌，絕不進入模型注入。',
				wmHandoffSplitLabel: '交接文件拆分（必寫/可選）',
				wmHandoffSplitHelp: '將交接文件拆成必寫的 handoff_min（目標、狀態、下一步、關鍵檔案/命令、存活子代理 id 與回報路徑）與可選的 handoff_full 附錄（成本畫像、決策歷史、懸而未決的問題）；全部略過也不會阻塞交接。關閉 = 原單文件行為。',
				costProfileEnabledLabel: '預填實測成本畫像',
				costProfileEnabledHelp: '開啟後（需先開上方的交接拆分與自動裁剪）handoff_full 附錄預填實測的單會話成本畫像（輪數、token、快取命中佔比、頭部池/模型佔比）；無法測量的維度僅以一行說明，不做估算。預設開啟。',
				constraintsSectionTitle: '約束識別與技能註解',
				constraintsSectionDescription: '重構指南 §4.1/§4.2 的 P0 advisory 層：識別上下文壓力、技能匹配等約束並為隨附技能加註解；僅注入一行事實標籤與註解表，不改變任何派發行為。',
				constraintsEnabledLabel: '啟用約束注入',
				constraintsEnabledHelp: '開啟後每輪可能注入 [SWITCHMAN:CONSTRAINTS] 標籤行與技能註解表；關閉時所有注入點渲染為空（零位元組，無 diff）。',
				skillRegistryDirLabel: '技能註冊目錄',
				skillRegistryDirHelp: '開放技能註冊（§5.2.2）：此路徑下每個本機技能（SKILL.md）一個子目錄；相對路徑以會話工作目錄為基準，留空 = <cwd>/.dsh-switchman/skills/。',
				poolFeedbackEnabledLabel: '池回饋閉環',
				poolFeedbackEnabledHelp: '開啟後池表旁可能注入 [SWITCHMAN:POOLS-FEEDBACK] 區塊：依 pool_hint 註解彙總各泳道的技能載入檔位（never / few / often，不含絕對計數）；資料依賴約束注入的載入統計。關閉 = 注入點渲染為空（零 diff）。',
				dispatchStatsEnabledLabel: '派發結果觀測',
				dispatchStatsEnabledHelp: '開啟後宿主按 pool×model×skill 記錄每次定案的子代理派發（成功/失敗、延遲、返工重複），供池統計與後續差異化派發使用；計數只進宿主日誌與查詢 API，絕不進入任何模型注入面。關閉 = 零監聽器、零寫入。',
				poolDifferentiationEnabledLabel: '分池差異化建議',
				poolDifferentiationEnabledHelp: '開啟後池表旁可能注入 [SWITCHMAN:POOLS-DIFF] 區塊：依派發遙測給出各泳道的思考強度方向（raise / steady）與切換置信度（low / high，僅方向標籤，無具體數字）；樣本不足的泳道不注入（沿用全域預設）。僅為建議層，不更動靜態檔位與水位參數；資料依賴派發結果觀測。關閉 = 零注入且零計算。',
				editFeedbackEnabledLabel: '編輯失敗糾正回饋',
				editFeedbackEnabledHelp: '開啟後，原生 edit / str_replace_editor 的未命中失敗（old_str 未找到 / 多處匹配）會被改寫為自足的糾正回饋：逐處摘錄檔案精確文字 + 重試配方，模型當輪即可修復，省去額外的重讀輪。僅診斷用——寬鬆匹配器絕不寫入磁碟；監聽器採失敗開放（內部錯誤一律透傳原始報錯），且只在已失敗的呼叫上觸發。關閉 = 與功能上線前行為完全一致（裸原生報錯）。',
				wmDynamicTurnsExpectedLabel: '預期輪數',
				wmDynamicTurnsExpectedHelp: '預計多少輪達到水位，用於動態提前量。',
				wmDynamicLookbackLabel: '回看樣本',
				wmDynamicLookbackHelp: '餵給估算的最近樣本數（每個模型呼叫為一個樣本）。',
				wmDynamicOutPerMLabel: '輸出價（¥/M）',
				wmDynamicOutPerMHelp: '每百萬輸出 token 的價格，折算進成長估算。',
				wmDynamicAmortizationLabel: '攤銷',
				wmDynamicAmortizationHelp: '系統提示等固定開銷的分攤係數，越大越保守。',
				trimLadderEnabledLabel: '階梯摺疊（T1/T2/T3）',
				trimLadderEnabledHelp: '把累積的 T1 摘要再蒸餾為 T2、T2 再凝聚為 T3，讓長會話保持平穩。',
				trimBudgetEnabledLabel: '依預算壓縮摺疊量',
				trimBudgetEnabledHelp: '在壓力與成長檔之間加一個絕對壓縮目標檔：目標 = min(池目標, 當前 × 比例)，advisory 提醒的摺疊深度沿用同一比例。關閉（或輸入無法使用）= 失敗開放（fail-open），與功能上線前行為一致。',
				trimProtectTaskIntentLabel: '保護任務意圖',
				trimProtectTaskIntentHelp: '開啟（預設）時，第一條 user 訊息（任務意圖）不會進入自動摺疊範圍。關閉後它可像其他內容一樣被摺疊。',
				surfaceFoldLabel: '把摺疊寫入會話表面',
				surfaceFoldHelp: '附加宿主風格的替換事件，讓摺疊在凍結派發下也能上線。建議保持開啟。',
				trimStateDirLabel: '帳本目錄',
				trimStateDirHelp: '留空 = 預設的每主機裁剪狀態目錄。',
				trimProtectedTailLabel: '保護尾部（訊息數）',
				trimProtectedTailHelp: '最後 N 條訊息永不摺疊。',
				trimMaxFoldsPerHourLabel: '每小時摺疊上限',
				trimMaxFoldsPerHourHelp: '側模型摺疊的節奏上限（緊急機械摺疊不受限）。',
				compressBudgetRatioLabel: '預算摺疊比例（0.1–0.9）',
				compressBudgetRatioHelp: '預算檔與 advisory 提醒的摺疊深度：壓縮目標 = 當前 × 比例，下限為池預算。0.5 保持預設提醒文案（「低於約 50%」）不變。',
				trimLadderT2TokensLabel: '階梯 T2 質量（token）',
				trimLadderT2TokensHelp: 'T1 摘要合計質量達到該值後蒸餾為一個 T2。',
				trimLadderT2MinBlocksLabel: '階梯 T2 區塊數',
				trimLadderT2MinBlocksHelp: '一次 T2 蒸餾至少合併的活躍 T1 區塊數。',
				trimLadderT3TokensLabel: '階梯 T3 質量（token）',
				trimLadderT3TokensHelp: 'T2 摘要合計質量達到該值後凝聚為一個 T3。',
				trimLadderT3MinBlocksLabel: '階梯 T3 區塊數',
				trimLadderT3MinBlocksHelp: '一次 T3 凝聚至少合併的活躍 T2 區塊數。',
				trimAdvisoryRepeatLabel: 'Advisory 重新釘選間隔（ms）',
				trimAdvisoryRepeatHelp: '僅 advisory 模式：提醒釘在會話尾部後，每隔該毫秒數在新尾部重新釘選一次（臨界帶取其一半，下限 45 秒）；預設 120000。',
			},
			ja: {
				badge: '自律ディスパッチ',
				badgeTip: 'dsh-switchman：自己完結型ディスパッチ規律（可能な限りセッション内で処理し、該当する場合のみ委譲）を実行時に全セッションへ注入——内蔵プリセットは変更せず、カスタムプリセットにも適用',
				handoverActive: 'ハンドオーバー進行中',
				handoverPhaseBackup: '引き継ぎ文書を作成中',
				handoverPhaseCompacting: 'コンテキスト圧縮中',
				handoverPhaseContinuation: '継続セッション起動中',
				handoverActiveTip: 'Switchman がバックグラウンドでハンドオーバー中です：引き継ぎ文書を書き込み、コンテキストを圧縮します。完了するとタスクは自動的に再開します。この間セッションが静止するのは正常です。',
				visionHintNeedsPool: 'このモデルは画像を読めません：dsh-switchman の設定でマルチモーダルプールのモデルを追加し、画像は /vision で送信してください。',
				visionHintUseVision: 'このモデルは画像を読めません：画像は /vision で送ってください（自動的にマルチモーダルプールへルーティングされます）。',
				visionAutoConverted: '画像の直接送信は拒否されました：自動的に /vision で再送信します（マルチモーダルプールが読み取ります）。',
				settingsTitle: 'dsh-switchman',
				panelLabel: 'Switchman ディスパッチセンター',
				settingsDescription: 'dsh-switchman の各種設定を行います。',
				langSectionTitle: '言語設定',
				langSectionDescription: 'エージェントの返信・コードコメント・ドキュメントの言語を制御します。',
				langScopeLabel: '言語スコープ',
				langScopeHelp: 'これらの言語設定の保存先です。',
				langScopeGlobal: 'グローバル（このプロファイル）',
				langScopeProject: 'プロジェクト単位（.switchman/lang.json）',
				langProjectNote: 'プロジェクトモード：各プロジェクトは自身の .switchman/lang.json を読み取ります。初回の回答はそこに保存され、ファイルが存在するまで毎セッション尋ねます。下の 3 項目はグローバルモードでのみ有効です。',
				langConversationLabel: '会話言語',
				langConversationHelp: 'エージェントが返信や議論に使う言語です。未設定の場合、最初の使用時に一度だけ尋ねて記憶されます。',
				langCommentsLabel: 'コードコメント言語',
				langCommentsHelp: 'エージェントがコードコメントを書く言語です。',
				langDocsLabel: 'ドキュメント言語',
				langDocsHelp: 'エージェントがドキュメントを書く言語です。',
				followConversation: '会話言語に従う',
				notSetAsk: '未設定（初回使用時に尋ねる）',
				customLanguage: 'カスタム…',
				customLanguagePlaceholder: '言語名または BCP タグ',
				customLanguageRequired: 'カスタム言語を入力してください（1–48 文字）。',
				currentValue: '現在：{value}',
				currentValueUnset: '現在：未設定',
				suggestedValue: '推奨：{value}',
				save: '保存',
				saving: '保存中…',
				discard: '変更を破棄',
				saveFailed: 'このデプロイメントはこれらの値を受け付けませんでした。修正できるよう残してあります。',
				saveConflict: '設定が別の場所で変更されました。下書きを破棄してもう一度お試しください。',
				formLoading: '設定を読み込み中…',
				formUnavailable: 'このプラグインは現在ロードされていないため、設定できません。',
				formReadOnly: 'このデプロイメントの設定は読み取り専用です。',
				dispatchSectionTitle: 'ディスパッチプールとモデル順位',
				dispatchSectionDescription: 'タスクの複雑さに応じてモデルを 6 つのディスパッチプールに分け、能力順位を管理します。dsh-switchman の委譲にのみ影響します。',
				dispatchProgress: '{pools}/6 プール設定 · {ranked} 件ランク済み · モード {mode}',
				poolEconomyTitle: '軽量 · economy',
				poolEconomyDesc: '小口のバッチと低複雑度タスク',
				poolMechanicalTitle: '機械的 · mechanical',
				poolMechanicalDesc: '機械的な書き換えとテンプレート操作',
				poolMainTitle: '主力 · main',
				poolMainDesc: '日常的なコーディングと定常タスク',
				poolHardTitle: '高難度 · hard',
				poolHardDesc: '難しい推論と大規模リファクタリング',
				poolVisionTitle: 'マルチモーダル · vision',
				poolVisionDesc: '画像などのマルチモーダル作業',
				poolReviewTitle: 'レビュー · review',
				poolReviewDesc: '読み取り専用レビューと独立検証',
				poolSelectAll: 'すべて選択',
				poolClear: 'クリア',
				poolEmpty: '候補モデルなし',
				poolManualLabel: '手動順序',
				poolManualHelp: 'オンにするとリストの順序でディスパッチします（先頭＝第一候補）。オフなら能力順で自動的に並びます。',
				poolManualSelected: '選択済み · ディスパッチ優先順',
				poolManualAddable: 'モデルを追加',
				poolMoveTop: '先頭へ',
				poolMoveUp: '上へ',
				poolMoveDown: '下へ',
				poolRemoveOne: '削除',
				poolEffortFollow: 'レーンに従う',
				poolEffortLabel: '思考強度',
				poolEffortHelp: 'このモデルの思考強度を固定します。ディスパッチ時にレーンのデフォルトより優先されます',
				catalogLoading: 'モデルカタログを読み込み中…',
				catalogLoadFailed: 'モデルカタログを読み込めませんでした。',
				catalogRetry: '再試行',
				catalogPartial: '一部のモデルプロバイダーを読み込めませんでした。保存済みの選択は引き続き削除できます。',
				catalogEmpty: '現在モデルを公開しているプロバイダーはありません。',
				catalogUnavailableGroup: '保存済みだが現在利用不可',
				catalogUnavailable: '現在利用不可',
				unauthorizedBadge: 'DSH 設定のサブエージェント・モデル選択の許可リストに含まれていません',
				unauthorizedHint: '⚠ マークのモデルは DSH 設定 → サブエージェント → モデル選択 で許可されていません。エージェントが明示的に指定すると拒否されます。DSH 設定で許可するか、暗黙のディスパッチを利用してください。',
				rankTitle: '能力順位',
				rankDescription: '番号は能力順（最強が先頭）で、各項目に S/A/B/C ティアを設定できます。リストはプール選択 ∪ 保存済み順位です。編集すると表示中の順序がそのまま保存されます。',
				rankEmpty: '上のプールでモデルを選択すると、順位リストが自動的に表示されます。',
				rankTier: 'ティア',
				rankTierNone: '—',
				rankMoveUp: '上へ',
				rankMoveDown: '下へ',
				rankRemove: '順位から削除',
				enforceLabel: '強制モード',
				enforceOff: 'オフ',
				enforceAdvice: 'アドバイス',
				enforceEnforce: '強制',
				enforceHelpOff: '委譲にプールのガイダンスを注入しません。',
				enforceHelpAdvice: 'プールのガイダンスをアドバイスとして注入します。モデルは外れることができます。',
				enforceHelpEnforce: 'プールのガイダンスを厳格な制約として注入します。外れた場合は拒否されます。',
				wmSectionTitle: 'コンテキスト水位',
				wmSectionDescription: 'token 使用量に応じた段階的な引き締め：アドバイス、読み取り制限と締めくくり、自動ハンドオーバー。',
				wmSoftLabel: 'ソフト水位（soft）',
				wmSoftHelp: '超えるとバナーが表示され、委譲やコンテキスト整理が推奨されます。',
				wmHardLabel: 'ハード水位（hard）',
				wmHardHelp: '超えると読み取り予算が引き締められ、仕事の締めくくりが推奨されます。',
				wmForceLabel: '強制水位（force）',
				wmForceHelp: '超えると引き継ぎ文書の作成と圧縮が推奨されます（自動化可能）。',
				wmReadBudgetLabel: '読み取り予算',
				wmReadBudgetHelp: '1 回の読み取りあたりの token 予算です。各ラウンドの上限はその 2 倍です。',
				wmFoldReadCapLabel: 'トリムモードの 1 回あたり読み取り上限',
				wmFoldReadCapHelp: 'コンテキストのトリムが有効な間の、1 回の read/glob/grep 結果の上限（トークン）です。超えた結果は前半だけを残し、同じターン内でより小さい範囲（次の offset と limit、またはより狭いクエリ）から読み続けるよう案内します。読み取りが拒否されることはありません。既定 8000。',
				wmNumberInvalid: '{min} 以上の整数を入力してください。',
				wmNumberInvalidMax: '{min} から {max} の間の数値を入力してください。',
				wmOrderInvalid: '3 段階の水位は厳密に昇順にしてください：soft < hard < force。',
				wmDenyModeLabel: 'ハード段階の動作',
				wmNoFoldTiersLabel: '折りたたみ無効時の段階',
				wmNoFoldTiersDerive: '上の値から自動導出',
				wmNoFoldTiersInherit: '上の値をそのまま使用',
				wmNoFoldTiersHelpDerive:
					'コンテキストの折りたたみが無効の間：強制段階は wmForceTokens の 90%、hard 段階は wmHardTokens の 90%（導出後の強制段階を超えない）、soft 段階は wmSoftTokens と「セッション開始時 + 20k」の小さい方になります。早まることはあっても遅くなることはありません。',
				wmNoFoldTiersHelpInherit: 'コンテキストの折りたたみが無効の間は、3 段階に上の値がそのまま使われます。',
				wmDenyModeCap: '制限して警告',
				wmDenyModeDeny: '即時拒否',
				wmDenyModeHelpCap: '予算超過の呼び出しは通しますが、警告を記録します。',
				wmDenyModeHelpDeny: '予算超過の呼び出しは即座に拒否します。',
				wmAutoHandoverLabel: '自動ハンドオーバー',
				wmAutoHandoverHelp: '強制水位に達したら、確認なしで引き継ぎ文書を書いて圧縮します。',
				wmSubagentTitle: 'サブエージェント',
				wmSubagentCapLabel: 'サブエージェントのコンテキスト上限',
				wmSubagentCapHelp: 'オンにすると、下の専用強制しきい値を使えます。オフなら上の 3 段階の水位に完全に従います。',
				wmSubagentForceLabel: 'サブエージェント強制しきい値',
				wmSubagentForceHelp: 'サブエージェントの force 段階のみを上書きします（soft/hard はメインセッションと共通）。0 なら上の強制水位に従います。',
				wmSubagentWindowRatioLabel: 'サブエージェント窓比率',
				wmSubagentWindowRatioHelp:
					'サブエージェント自身のモデル窓に合わせて3段階を縮小：force = min(静的しきい値，窓×比率)。soft/hardも同率で縮小。引き締めのみ。',
				wmSubagentFollowForce: 'force 段階に従う（0）',
				wmCommands: 'コマンド：/ctx-pause で水位アクションを一時停止 · /ctx-resume で再開 · /ctx-handover で今すぐ引き継ぎ文書を書いて圧縮。',
				trimSectionTitle: 'コンテキストトリム',
				tabGeneral: '一般',
				saveConflictTabs: '設定が他から変更されました。すべてのタブの未保存の変更を破棄してください',
				tabInstructions: '指示',
				tabMcp: 'MCP',
				mcpDescription: 'DSH 内蔵の MCP マネージャーのサーバーを設定します。このタブは単独で保存でき、保存後は再起動なしですぐに反映されます。他のタブの保存はこれらのサーバーに影響しません。',
				tabSkills: 'スキル',
				skillsDescription: 'ネイティブのスキルディレクトリ（`.dsh/skills`、`.agents/skills`、`~/.dsh/skills`、`~/.agents/skills`）のスキル（ディスクから直接読み取り、追加するとすぐに表示）と、グローバルのスキルレジストリが解決するスキルを表示します。すべて自動検出されます。チェックボックスで即時にオン・オフを切り替えられます。dsh-switchman の内蔵スキルは切り替えのみ可能で削除はできません。下で新規作成し、詳細から自分のスキルを編集・削除できます。各操作は個別に保存され、すぐに反映されます。',
				skillsInventoryTitle: '既存のスキル',
				skillsInventoryHelp: '名前をクリックして詳細を表示。チェックボックスで有効を切り替え、右のボタンで編集・削除します。',
				skillsInventoryEmpty: 'スキルが見つかりません。',
				skillsRescan: '再スキャン',
				skillsRescanning: 'スキャン中…',
				skillsRescanOk: '再スキャン完了：{count} 件のスキル',
				skillsBuiltinMark: 'switchman 内蔵',
				skillsOriginBuiltin: '内蔵スキル',
				skillsOriginRegistry: 'switchman レジストリ',
				skillsOriginProjectDsh: 'プロジェクト .dsh/skills',
				skillsOriginProjectAgents: 'プロジェクト .agents/skills',
				skillsOriginCustom: 'カスタムディレクトリ',
				skillsOriginUserDsh: 'ユーザー ~/.dsh/skills',
				skillsOriginUserAgents: 'ユーザー ~/.agents/skills',
				skillsOriginPlugin: 'プラグイン提供',
				skillsStateOn: '有効',
				skillsStateOff: '無効',
				skillsStateLabel: '{name} を有効にする',
				skillsLockedPlugin: 'プラグインまたはプリセットが提供するため、ここでは切り替えられません。',
				skillsLockedReadonly: '読み取り専用の場所（パッケージ、アプリバンドル、.system）にあるため、ここでは変更できません。',
				skillsShadowed: 'このワークスペースのより近い層にある同名のスキルに隠されています。',
				skillsHandwritten: 'スイッチは SKILL.md に手書きされています。このタブでは変更しないので、ファイルを編集して有効にしてください。',
				skillsBuiltinHint: '内蔵スキル：無効化はできますが削除はできません。',
				skillsProvider: 'プロバイダー',
				skillsPath: 'ファイル',
				skillsInvocation: '呼び出し元',
				skillsInvModel: 'モデル',
				skillsInvUser: 'ユーザー',
				skillsInvNone: 'なし（無効）',
				skillsWhenToUse: '使用場面',
				skillsNoDescription: '（説明なし）',
				skillsNoContent: '（本文なし）',
				skillsEdit: '編集',
				skillsRemove: '削除',
				skillsConfirmDelete: '削除を確認',
				skillsNewTitle: '新しいスキル',
				skillsFieldName: '名前',
				skillsFieldNameHelp: '小文字・数字・単一のハイフン（例: my-skill）。~/.dsh/skills/<名前>/SKILL.md に保存され、作成後は上のリストに表示されます。',
				skillsFieldDescription: '説明',
				skillsFieldContent: '本文（Markdown）',
				skillsFieldContentHelp: 'SKILL.md の本文。frontmatter の name と description はこのフォームで管理し、他のキーはそのまま維持されます。',
				skillsCreate: '作成',
				skillsCreating: '作成中…',
				skillsSave: '保存',
				skillsSaving: '保存中…',
				skillsCancel: 'キャンセル',
				skillsNoticeCreated: 'スキル「{name}」を作成しました。',
				skillsNoticeSaved: 'スキル「{name}」を保存しました。',
				skillsNoticeDeleted: 'スキル「{name}」を削除しました。',
				skillsToggleUnenforced: 'レジストリはまだこの切り替えを反映していません。まもなく適用されます。',
				skillsErrNameRequired: 'スキル名を入力してください。',
				skillsErrNetwork: 'dsh-switchman ホストに接続できません。',
				skillsLoading: '読み込み中…',
				skillsUnavailable: 'スキルサービスは利用できません。',
				mcpLoading: '読み込み中…',
				mcpLoadFailed: 'MCP 設定を読み込めませんでした',
				mcpErrNetwork: 'ホストに接続できません。DSH が起動しているか確認してください。',
				mcpRetry: '再試行',
				mcpUnavailable: 'MCP マネージャーは利用できません',
				mcpEmpty: 'MCP サーバーはまだ設定されていません。',
				mcpName: 'サーバー名',
				mcpTransport: 'トランスポート',
				mcpAdd: '追加',
				mcpErrName: '名前は 1〜32 文字の英数字、アンダースコア、ハイフンで指定してください',
				mcpErrExists: 'その名前は既に存在します',
				mcpProbe: 'テスト',
				mcpProbing: 'テスト中…',
				mcpRestart: '再起動',
				mcpRestarted: '再起動しました',
				mcpRemove: '削除',
				mcpCommand: 'コマンド',
				mcpCommandHelp: '実行ファイル（PATH 上の名前も可）。${credential:REF} テンプレート展開に対応',
				mcpArgs: '引数',
				mcpArgsHelp: '空白区切り。引用符でグループ化できます',
				mcpEnv: '環境変数',
				mcpEnvHelp: '1 行に 1 つの KEY=VALUE。${credential:REF} に対応',
				mcpCwd: '作業ディレクトリ',
				mcpUrl: 'URL',
				mcpUrlHelp: 'http:// または https:// のエンドポイント',
				mcpHeaders: 'ヘッダー',
				mcpHeadersHelp: '1 行に 1 つの KEY=VALUE',
				mcpAdvanced: '詳細',
				mcpStartupTimeout: '起動タイムアウト（ミリ秒）',
				mcpToolCallTimeout: 'ツール呼び出しタイムアウト（ミリ秒、空欄で既定値）',
				mcpToolLoading: 'ツールの読み込み',
				mcpProbeFail: 'テスト失敗',
				mcpProbeOk: 'テスト成功: {count} 個のツール、{ms} ミリ秒',
				mcpProbeTruncated: '（ツール一覧は切り詰められました）',
				mcpErrCommand: 'コマンドを入力してください',
				mcpErrUrl: 'URL を入力してください',
				mcpErrUrlInvalid: 'URL は http:// または https:// で始まる必要があります',
				mcpErrTimeout: 'タイムアウトは正の整数である必要があります',
				mcpErrArgs: '閉じられていない引用符があります',
				mcpErrLines: '各行は KEY=VALUE の形式である必要があります',
				mcpStatusNotSaved: '未保存',
				mcpStatusConnected: '接続済み',
				mcpStatusConnecting: '接続中',
				mcpStatusReconnecting: '再接続中',
				mcpStatusCredentials: '資格情報待ち',
				mcpStatusAuthorization: '承認待ち',
				mcpStatusFailed: '失敗',
				mcpStatusDisabled: '無効',
				mcpStatusClosed: '未接続',
				mcpTools: '{count} 個のツール',
				mcpConflict: '設定が他の場所で変更されたため、最新版を読み込みました。確認して再度保存してください',
				mcpSaved: '保存しました',
				mcpAddTitle: 'MCP サーバーを追加',
				mcpAddHelp: '新しいサーバーはここで入力してテストします。保存すると上の一覧に移り、以後は上で編集します。',
				mcpInventoryTitle: 'この Profile のサーバー',
				mcpInventoryHelp: 'この Profile が宣言するすべての MCP サーバー（マネージャーの設定、サーバー行、プラグイン登録）を表示します。ここでの変更は即時に個別保存されて反映されます。プラグインが登録したサーバーはここでテストと再起動ができますが、エントリの管理はそのプラグインの設定で行います。',
				mcpInventoryEmpty: 'この Profile は MCP サーバーを宣言していません。',
				mcpRescan: '再スキャン',
				mcpRescanning: '再スキャン中…',
				mcpRescanOk: '再スキャン完了：{count} 台のサーバー',
				mcpMarkOk: '正常',
				mcpMarkAlert: '要対応',
				mcpSourceConfig: '設定',
				mcpSourceRow: 'サーバー行',
				mcpSourcePlugin: 'プラグイン',
				mcpEdit: '編集',
				mcpCancel: 'キャンセル',
				mcpConfirmDelete: '削除しますか？',
				mcpEntryConflict: '{name} は一覧表示後に変更されました。一覧は現在のエントリを示しています。確認してからやり直してください。',
				mcpPluginHint: 'プラグインが登録しています。エントリはそのプラグインの設定で管理してください。',
				mcpRowHint: 'サーバー行です。無効にするにはその行の “disabled” フィールドを使います。編集はここまたは Profile で行えます。',
				tabDispatch: 'ディスパッチ',
				tabIntent: 'インテント',
				tabConstraints: '制約',
				tabWatermark: '水位',
				tabTrim: 'トリム',
				tabTeams: 'エージェントチーム',
				tabMemory: 'メモリ',
				tabProjects: 'プロジェクトフォルダー',
				projectFoldersLabel: 'プロジェクトフォルダーを有効にする',
				projectFoldersHelp: 'フロントエンド・バックエンド・モバイルなど関連ディレクトリを各ワークスペースに関連付けます。モデルは各セッションでこれらのディレクトリとアクセスレベル（読み取り専用 / 編集可）を認識します。オフ = 注入も許可もされません。下の設定は保持されます。',
				projectFoldersOffNote: '機能はオフです。下の設定は保持されますが効果はありません。',
				projectFoldersEmpty: 'ワークスペースがまだありません。',
				projectFoldersNone: '関連付けられたフォルダーはありません。',
				projectFoldersLoading: '読み込み中…',
				projectFoldersUnavailable: 'このホストではプロジェクトフォルダーを利用できません。',

				projectFoldersRetry: '再試行',
				projectFoldersConflict: 'プロジェクト設定が別の場所で変更されたため再読み込みしました。もう一度お試しください。',
				projectFoldersPickFailed: 'ディレクトリ選択を開けませんでした。',
				projectFoldersWriteFailed: '書き込みに失敗しました。',
				projectFolderAdd: 'フォルダーを追加',
				projectFolderPicking: 'ディレクトリを選択…',
				projectFolderRemove: '削除',
				projectFolderLevel: 'アクセスレベル',
				projectLevelReadOnly: '読み取り専用',
				projectLevelEditable: '編集可',
				projectFolderNative: 'DSH 自身のプロジェクト設定で追加',
				projectFolderMain: 'メインディレクトリ',
				projectChip: 'プロジェクトフォルダー',
				memorySectionTitle: 'メモリ',
				memoryEnabledLabel: 'メモリを有効化',
				memoryEnabledHelp:
					'オンにすると、各ステップで現在のプロジェクトとグローバルのメモリ索引（名前 + 1 行の説明）をコンテキストに注入し、モデルは sw_memory_* ツールで全文の読み取りや保存を必要に応じて行えます。オフ = 何も注入せず、ツールも登録しません。既定でオンです。',
				memoryAgentWriteLabel: 'エージェントによるメモリ書き込みを許可',
				memoryAgentWriteHelp:
					'オンにすると、モデルは sw_memory_save / sw_memory_forget でメモリの追加・更新・忘却ができます（セッションごとに最大 5 件の保存。秘密鍵らしき内容は拒否されます）。オフ = エージェントには読み取り専用で、このページでのみ編集できます。',
				memoryInjectMaxLabel: '索引注入の上限',
				memoryInjectMaxHelp:
					'1 ステップあたりに注入するメモリ索引の最大行数（プロジェクトとグローバルの合計）。0 = 索引を注入しません。上限を超えた分は 1 行の案内に置き換わり、モデルは sw_memory_list で確認できます。',
				memoryTypeUser: 'ユーザー',
				memoryTypeFeedback: 'フィードバック',
				memoryTypeProject: 'プロジェクト',
				memoryTypeReference: '参照',
				memoryTypeOther: 'その他',
				memoryErrNetwork: 'メモリストアに接続できません。',
				memoryEditHelp:
					'保存すると前の版が履歴に残ります。読み取り後に項目が変更されていた場合、保存は拒否されます。更新して再試行してください。',
				memoryBtnSave: '保存',
				memoryBtnCancel: 'キャンセル',
				memoryHistoryTitle: '履歴',
				memoryHistoryEmpty: '以前の版は保持されていません。',
				memoryBtnUseVersion: 'この版を使用',
				memorySaved: '保存しました。',
				memoryManagerTitle: 'メモリ管理',
				memoryManagerHelp:
					'あるプロジェクトのメモリを閲覧・編集・整理・忘却します。整理済みの項目はモデルに注入されます。整理待ちの項目は保存されますが注入されず、整理するか、後のセッションで同じ項目が再度保存されると整理済みになります。忘却したものは「ゴミ箱」に入ります。複数選択して一括処理できます。変更は即時に保存され、ページ単位の保存バーは使いません。',
				memoryProjectLabel: 'プロジェクト',
				memoryProjectGlobal: 'グローバル',
				memoryProjectInboxCount: '未整理 {count} 件',
				memoryInboxAlert: '{projects} プロジェクトに未整理のメモリ {count} 件 — 整理したものだけがプロンプトに入ります',
				memoryInboxDot: '未整理のメモリ {count} 件',
				memoryInboxHandle: '整理する',
				memoryLanguageLabel: 'メモリの言語',
				memoryLanguageAuto: 'モデルに任せる',
				memoryLanguageAutoOverride: 'モデルに任せる（グローバル設定を上書き）',
				memoryLanguageInherit: 'グローバル設定に従う',
				memoryLanguageSaved: 'メモリの言語を保存しました。次の応答から反映されます',
				memoryLanguageHelp: '新しく書き込むメモリの説明と本文はこの言語になります。未設定ならモデルが決め、プロジェクト設定がグローバル設定より優先されます。',
				memoryBtnRefresh: '更新',
				memoryTrashTitle: 'ゴミ箱',
				memoryLoading: 'メモリを読み込み中…',
				memoryBtnUnpin: 'ピン留め解除',
				memoryBtnPin: 'ピン留め',
				memoryBtnEdit: '編集',
				memoryConfirmForget: 'もう一度クリックで忘却',
				memoryBtnForget: '忘却',
				memoryCreateTitle: '新しいメモリ',
				memoryTargetLabel: '保存先',
				memoryTargetProject: '特定のプロジェクト',
				memoryNameLabel: '名前',
				memoryNameHelp: 'kebab-case、プロジェクト内で一意',
				memoryTypeLabel: '種類',
				memoryDescriptionLabel: '説明（1 行、索引に表示）',
				memoryBodyLabel: '本文',
				memoryReasonLabel: '忘却の理由（任意）',
				memoryReasonPlaceholder: 'なぜこのメモリを捨てるか',
				memoryErrName: '先に名前を入力してください。',
				memoryErrExists: '同じ名前のメモリが既にあります。開いて編集してください。',
				memoryBtnCreate: '作成',
				memoryForgotten: 'ゴミ箱へ移動しました。',
				memoryTrashEmpty: 'ゴミ箱は空です。',
				memoryBtnRestore: '復元',
				memoryRestored: '復元しました。',
				memoryConfirmPurge: 'もう一度クリックで完全削除',
				memoryBtnPurge: '完全削除',
				memoryPurged: '完全に削除しました。',
				memoryTabFiled: '整理済み',
				memoryBtnFile: '整理',
				memoryBtnUnfile: '整理解除',
				memoryBatchFile: '選択項目を整理',
				memoryBatchUnfile: '選択項目の整理を解除',
				memoryFiled: '整理しました。',
				memoryUnfiled: '整理を解除しました。',
				memoryTabInbox: '整理待ち',
				memoryFiledEmpty: '整理済みのメモリはまだありません。',
				memoryInboxEmpty: '整理待ちのメモリはありません。',
				memorySelectAll: 'すべて選択',
				memoryClearSelection: '選択を解除',
				memorySelectRow: 'このメモリを選択',
				memoryBatchSelected: '{n} 件を選択中',
				memoryBatchPin: '選択項目をピン留め',
				memoryBatchUnpin: '選択項目のピン留めを解除',
				memoryBatchForget: '選択項目を忘却',
				memoryConfirmBatchForget: 'もう一度クリックすると選択項目を忘却します',
				memoryBatchRestore: '選択項目を復元',
				memoryBatchPurge: '選択項目を完全削除',
				memoryConfirmBatchPurge: 'もう一度クリックすると選択項目を完全削除します',
				memoryBatchDone: '{n} 件を処理しました。',
				memoryBatchFailed: '{n} 件が失敗しました：',
				tabUnsaved: '未保存',
				tabsLabel: '設定カテゴリ',
				savedUpToDate: '最新の状態',
				trimModeLabel: 'トリムモード',
				trimModeHelp:
					'アイドル時に履歴を要約へ折りたたむタイミング：off = 折りたたまない、advisory = モデルが自発的に折りたたむ（圧力しきい値でエンジンがシステムプロンプトに一度だけ注意喚起を追記）、auto = 自動で折りたたむ。',
				trimCriticalReliefLabel: 'クリティカル救済フォールド',
				trimCriticalReliefHelp: 'オン（既定）では、advisory モードで圧力が臨界線（trimAdvisoryCriticalPercent）に達した時点でエンジン自身が機械的フォールドを 1 回実行します（90 秒クールダウン）。',
			trimVerboseLogLabel: 'デバッグモード（詳細ログ）',
			trimVerboseLogHelp: '既定ではオフ。オンにすると、エンジンの各ステップ・ゲート判定・決定経路が decisions.log に（debug 行として）記録され、問題の追跡に役立ちます。オフ時は主要な決定行のみ記録。例外はこの設定に関係なく常に完全な詳細を記録します。',
		trimDockLabel: 'fold {pressure}%（線 {line}%）',
		trimDockTipDomain: 'fold エンジンの基準：最後に支払った prompt（max(view, wire)）÷ 実効ウィンドウ（上限込み）——入力欄のコンテキストメーターの推定基準とは別物で、収束しないのが正常です。',
		trimDockTipMass: '支払い済み {mass} / ウィンドウ {window} トークン',
		trimDockTipMode: 'モード：{mode}（advisory=モデル自身が fold、auto=エンジンが fold）',
		trimDockTipReady: 'critical relief 待機中：critical 線に達するとエンジンが 1 回機械的に fold します',
		trimDockTipCooldown: 'critical relief クールダウン中、残り {seconds}秒',
				trimEnabledLabel: '自動トリムを有効化',
				trimEnabledHelp: 'コンテキストトリム層のマスタースイッチ。',
				trimGrowthLabel: '増加しきい値（token）',
				trimGrowthHelp:
					'前回の折りたたみからこのトークン数以上増えたら折りたたみます。',
				trimIncrementLabel: '増分しきい値（token）',
				trimIncrementHelp:
					'折りたたみ対象の範囲がカバーする必要のある最小トークン数。',
				trimPressureLabel: '圧力しきい値（%）',
				trimPressureHelp:
					'送信ビューがコンテキストウィンドウのこの割合に達したら折りたたみます。',
				trimEmergencyLabel: '緊急しきい値（%）',
				trimEmergencyHelp:
					'ウィンドウのこの割合に達したら即座に機械的に折りたたみます。',
				trimAdvisoryLabel: 'Advisory 提案しきい値（%）',
				trimAdvisoryHelp: 'advisory モード専用：圧力がウィンドウのこの割合に達すると、モデルに自己折り畳みを促します。',
				trimAdvisoryCriticalLabel: 'Advisory 深刻しきい値（%）',
				trimAdvisoryCriticalHelp: 'advisory モード専用：この割合に達すると、提案は「このターンで折り畳む」指示にエスカレートします。',
				trimWindowLabel: 'ウィンドウ上限（トークン）',
				trimWindowHelp: '圧力・緊急ティアは min(モデルウィンドウ, 上限) で計算。0 = wmForceTokens に追従。',
				trimModeOff: 'オフ',
				trimModeAdvisory: 'アドバイザリー',
				trimModeAuto: '自動',
				teamsSectionTitle: 'エージェントチーム',
				teamsSectionDescription: 'ディスパッチ形態の切り替え：オフは通常の subagent ディスパッチ（DSH 出荷時の保守的なチームポリシーが引き継ぎ）。オンにすると自己セッション優先のオーケストレーション規律を注入し、Agent Teams を有効にします。',
				teamsModeLabel: 'エージェントチームモード',
				teamsModeHelp: 'デフォルトはオン。オンにするとオーケストレーション規律を注入し、DSH の Agent Teams バンドルを有効にします。規律は自己セッション優先：作業は既定でこのセッション内で完結させ（読み取り・検索・編集・検証）、委譲はコンテキスト衛生か第二の視点が必要なときだけ行います。制約認識がオンのとき、構造タグ（並列サブタスク/権限分離/継続コラボレーション）を 2 つ以上検出した場合のみ常駐チームを推奨し、それ以外は単一セッション + 必要時スキルが既定経路です。制約認識がオフのときは常駐チームの発動条件が無条件テキストにフォールバックします。ディスパッチプールの ⚠ 許可バッジはこのモードでのみ表示されます。',
				syncWhitelistLabel: 'サブエージェントモデル許可リストの同期',
				syncWhitelistHelp: '独立したスイッチです（エージェントチームモード不要）：6 プールで選択されたモデルの和集合を、DSH の「設定 → サブエージェント → モデル選択」許可リストにまるごと書き込みます。dsh-switchman が唯一の事実源になります。',
				whitelistSyncOk: '{count} 件を同期しました（{time}）。',
				whitelistSyncError: '同期に失敗しました：{error}',
				whitelistSyncPending: '同期待ち…',
				whitelistSyncNote: '許可リストの変更は、以降に新しく作成されたセッションにのみ反映されます。',
				uiSectionTitle: 'インターフェース',
				uiSectionDescription: 'このプラグイン自身の UI（バッジ、パネル、この設定ページ）の表示言語です。',
				uiLocaleLabel: 'インターフェース言語',
				uiLocaleHelp: '「自動」は DeepSeek Harness アプリの言語に従います。言語を選ぶと、このプラグインの UI がその言語に固定されます。',
				uiLocaleAuto: '自動（DSH に従う）',
				intentSectionTitle: 'インテントルーティング',
				intentSectionDescription:
					'「自動」モデル選択時、会話内容から小型の分類モデルが各ターンを最適な候補へルーティングします。ベンダーキャッシュ再利用窓と切替信頼度ゲート付き。',
				intentEnabledLabel: 'インテントルーティングを有効化',
				intentEnabledHelp:
					'マスタースイッチ。オフのとき「自動」は分類呼び出しを行わずフォールバックチェーンへ直行します。',
				intentClassifierRouteLabel: '分類モデル',
				intentClassifierRouteHelp:
					'分類を行う小型モデルのルート（provider + model）。',
				intentClassifierEffortLabel: '分類の思考強度',
				intentClassifierEffortHelp:
					'任意の reasoning effort 固定。アダプターのデフォルトより優先します。',
				intentClassifierKindLabel: '分類器の種類',
				intentClassifierKindHelp:
					'chat = LLM カタログの対話モデルを直接選択。systemone = エンドポイント+モデルを手動設定する決定タイプ。',
				intentClassifierKindChat: '対話モデル (LLM カタログ)',
				intentClassifierKindSystemone: '決定タイプ (手動エンドポイント+モデル)',
				intentClassifierEndpointLabel: '判定エンドポイント',
				intentClassifierEndpointHelp: '分類器の種類が判定エンドポイントのとき直接呼び出す /v1/systemone の完全 URL（LLM プロバイダ不要）',
				intentSystemoneModelLabel: '決定エンドポイントのモデル',
				intentSystemoneModelHelp: '決定エンドポイントへ送る model パラメータ（例: d3:4b-mxfp8）。自由入力で、プロバイダー一覧への登録は不要',
				intentEndpointUnset: '未設定',
				intentCandidatesLabel: '候補モデル',
				intentCandidatesHelp:
					'自動ルーティングされ得るモデル一覧。note は分類器が読む一行の能力説明です。',
				intentCandidatesEmpty:
					'候補なし：ルーティングには 1 件以上の候補が必要です。',
				intentCandidatesAdd: '候補を追加',
				intentCandidateRemove: '候補を削除',
				intentCandidateEnable: '有効化',
				intentCandidateUnset: '有効ですがモデル未選択：ルーティング対象外。モデルを選ぶと有効になります',
				intentCandidatePresetBadge: 'プリセット',
				intentCandidateNotePlaceholder: '一行の能力説明（分類器向け）',
				intentCacheTtlLabel: 'キャッシュ再利用窓（秒）',
				intentCacheTtlHelp:
					'窓内で信頼度が不足する場合は現在モデルを維持し、ベンダーの prompt cache を保ちます。',
				intentSwitchConfidenceLabel: '切替信頼度（0–100）',
				intentSwitchConfidenceHelp:
					'この値に達した信頼度でのみ現在モデルから切り替えます。',
				intentTimeoutLabel: '分類タイムアウト（ミリ秒）',
				intentTimeoutHelp:
					'分類呼び出しの予算。タイムアウトや失敗はフォールバックで継続（fail-open）。',
				intentHistoryMessagesLabel: '履歴メッセージ数（1–20）',
				intentHistoryMessagesHelp: '分類器に渡す最近のメッセージ数。',
				intentHistoryMaxCharsLabel: '抜粋文字数予算',
				intentContextWindowLabel: 'コンテキストウィンドウ',
				intentContextWindowHelp: 'Auto 疑似モデルが宣言するコンテキストウィンドウ（トークン）。使用量表示と自動圧縮のしきい値に使用。0.8×ウィンドウが force 水位を下回ると実効値が自動的に引き上げられ、平滑なハンドオーバーが先に発火します。',
				intentHistoryMaxCharsHelp:
					'会話抜粋の合計文字上限（200–20000）。',
				intentFallbackRouteLabel: 'フォールバックモデル',
				intentFallbackRouteHelp:
					'分類失敗時：前回ルート → フォールバック → 候補の先頭。空欄は候補の先頭。思考レベルを固定できます。未指定ならモデル既定を使用します。',
				intentRouteUnset: '未設定',
				intentEffortFollow: 'モデルのデフォルト',
				trimEffortRecommended: '自動（モデル推奨）',
				trimSideModelLabel: '要約モデル',
				trimSideModelHelp: '要約に使うモデルルート。既定ではセッションモデルに従いますが、その呼び出しの思考レベルは引き継ぎません。段階的蒸留も同じルートを使います。手動指定がなければ、モデル情報から有効な思考レベルの最低段階を選びます。思考のオン／オフだけのモデルは off を選択します。非対応またはモデル情報がない場合はレベルを送らず、モデルの既定値を使います。',
				trimFollowSession: 'セッションモデルに従う',
				trimFoldFallbackModelLabel: '折りたたみ時のフォールバックモデル',
				trimFoldFallbackModelHelp: '要約モデルの呼び出しに失敗した場合、このモデルで再試行します。これも失敗すると、圧力折りたたみは機械的な折りたたみに切り替わります。思考レベルは個別に指定でき、未指定ならこのモデルの推奨設定を使います。冷却・リスク管理・同時実行の制限に余裕のあるモデルを選び、メインセッションと同じアカウントの共有は避けてください。空欄 = フォールバックなし。',
				trimFallbackUnset: '未設定（失敗時は機械的な折りたたみに直接移行）',
				intentDockAuto: '自動',
				intentDockUnrouted: '未ルーティング',
				intentDockUsing: '使用中',
				intentDockDecided: '判定',
				intentDockUnconfigured:
					'インテントルーティングの設定が不完全です',
				intentDockCache: 'キャッシュ窓 残り {seconds} 秒',
				intentDockOverflowRisk: '候補 {model} のウィンドウ {window}k はハンドオーバー線未満。上限付近で溢れる恐れがあります。',
				intentDockTipCandidates: '候補：{count}',
				intentDockTipOn: 'オン',
				intentDockTipOff: 'オフ',
				intentModelLabelTrigger: '自動',
				intentModelLabelFull: '自動（インテントルーティング）',
				wmDynamicEnabledLabel: '動的ウォーターマーク',
				wmDynamicEnabledHelp: '有効にすると直近のサンプルに基づいてウォーターマーク介入を前倒しします。オフの場合は静的ティアのみ使用します。',
				wmCacheAdaptiveLabel: '適応型キャッシュウィンドウ（P90）',
				wmCacheAdaptiveHelp: 'オンにすると（上位の動的ウォーターマークが必要）コストシグナルに供給されるキャッシュ TTL が直近のターン間隔の P90 になり、60s–600s のベンダー安全境界内にクランプされ、サンプル不足時は固定の 300s にフォールバックします。結果はホストログにのみ記録され、モデル注入には決して入りません。',
				wmHandoffSplitLabel: 'ハンドオーバー ドキュメント分割（必須/任意）',
				wmHandoffSplitHelp: 'ハンドオーバー ドキュメントを必須の handoff_min（目標、ステータス、次のステップ、主要ファイル/コマンド、稼働中サブエージェントの id とレポートパス）と任意の handoff_full 付録（コストプロファイル、意思決定履歴、未解決の質問）に分割します。分割を省略してもハンドオーバーがブロックされることはありません。オフ = 従来の単一文書。',
				costProfileEnabledLabel: '実測コストプロファイルを事前記入',
				costProfileEnabledHelp: 'オンにすると（上のハンドオーバー分割と自動 trim の有効化が必要）handoff_full 付録にセッションごとの実測コストプロファイル（ターン数、トークン、キャッシュヒット率、上位のプール/モデル比率）が事前記入されます。測定できない次元は推定せず 1 行で記載します。既定でオン。',
				constraintsSectionTitle: '制約認識とスキル注釈',
				constraintsSectionDescription: 'リファクタリングガイド §4.1/§4.2 の P0 advisory レイヤー：コンテキスト圧力やスキル適合などの制約を認識し、同梱スキルに注釈を付けます。事実に基づくタグ行 1 行と注釈テーブルのみを注入し、ディスパッチ動作は変わりません。',
				constraintsEnabledLabel: '制約注入を有効化',
				constraintsEnabledHelp: 'オンにするとターンごとに [SWITCHMAN:CONSTRAINTS] タグ行と注釈付きスキル表が注入されることがあります。オフの場合、すべての注入ポイントは空で描画されます（ゼロバイト、diff なし）。',
				skillRegistryDirLabel: 'スキルレジストリディレクトリ',
				skillRegistryDirHelp: 'オープンスキルレジストリ（§5.2.2）：このパスの下にローカルスキル（SKILL.md）ごとに 1 つのサブディレクトリを置きます。相対パスはセッション作業ディレクトリ基準で解決され、空 = <cwd>/.dsh-switchman/skills/。',
				poolFeedbackEnabledLabel: 'プールフィードバックループ',
				poolFeedbackEnabledHelp: 'オンにするとプール表の横に [SWITCHMAN:POOLS-FEEDBACK] ブロックが描画されることがあります：pool_hint 注釈からのレーン別スキル読み込みティア（never / few / often、絶対数は含まない）。データには制約注入がオンであることが必要です。オフ = 注入ポイントは空で描画（diff ゼロ）。',
				dispatchStatsEnabledLabel: 'ディスパッチ結果の可観測性',
				dispatchStatsEnabledHelp: 'オンにするとホストが確定したすべてのサブエージェントディスパッチを pool×model×skill 別に記録し（成功/失敗、遅延、手戻り繰り返し）、プール統計と今後の差別化ディスパッチに活用します。カウントはホストロガーとクエリ API にのみ届き、モデル注入サーフェスには決して現れません。オフ = リスナーゼロ、書き込みゼロ。',
				poolDifferentiationEnabledLabel: 'レーン別差別化アドバイス',
				poolDifferentiationEnabledHelp: 'オンにするとプール表の横に [SWITCHMAN:POOLS-DIFF] ブロックが描画されることがあります：ディスパッチテレメトリーから導いたレーン別の思考強度の方向（raise / steady）と切り替え信頼度（low / high）のラベル（方向ラベルのみ、数値なし）。サンプル下限に満たないレーンは省略されます（= グローバル既定）。アドバイスのみ — 静的な思考強度ピンとウォーターマークパラメーターは変更されません。データにはディスパッチ結果の可観測性が必要です。オフ = ゼロバイトかつゼロ計算。',
				editFeedbackEnabledLabel: '編集失敗の修正フィードバック',
				editFeedbackEnabledHelp: 'オンにすると、ネイティブ edit / str_replace_editor の未命中失敗（old_str が見つからない / 複数一致）が自己完結的な修正フィードバックに書き直されます。一致ごとにファイルの正確なテキストの抜粋とリトライの手順を添え、モデルが追加の読み直しなしでリトライを修正できます。診断のみ — 寛容なマッチャーがディスクに書き込むことはありません。リスナーはフェイルオープン（内部エラーは元の失敗をそのまま通す）で、すでに失敗した呼び出しでのみ発火します。オフ = 機能導入前と完全に同じ動作（生のネイティブエラー）。',
				wmDynamicTurnsExpectedLabel: '予想ターン数',
				wmDynamicTurnsExpectedHelp: 'ウォーターマークに到達すると予想されるターン数。動的な先行量を決めます。',
				wmDynamicLookbackLabel: 'ルックバックサンプル',
				wmDynamicLookbackHelp: '推定に使う直近サンプル数（モデル呼び出し 1 回が 1 サンプル）。',
				wmDynamicOutPerMLabel: '出力単価（¥/M）',
				wmDynamicOutPerMHelp: '出力トークン 100 万あたりの価格。増加推定に織り込みます。',
				wmDynamicAmortizationLabel: '償却',
				wmDynamicAmortizationHelp: 'システムプロンプトのような固定オーバーヘッドの分散係数。大きいほど保守的になります。',
				trimLadderEnabledLabel: 'ラダー折りたたみ（T1/T2/T3）',
				trimLadderEnabledHelp: '蓄積された T1 要約を T2 に、T2 を T3 に蒸留し、長いセッションの見通しを平らに保ちます。',
				trimBudgetEnabledLabel: '予算に応じて圧縮',
				trimBudgetEnabledHelp: '圧力ティアと増加ティアの間に、min(プール目標, 現在 × 比率) の絶対圧縮目標という追加の折りたたみティアを追加します。advisory ナッジの深度も同じ比率に従います。オフ（または入力が使用不可）= フェイルオープン、機能導入前と完全に同じ動作。',
				trimProtectTaskIntentLabel: 'タスク意図を保護',
				trimProtectTaskIntentHelp: 'オン（既定）の場合、最初の user メッセージ（タスク意図）は自動折りたたみ範囲に入りません。オフにすると他のコンテンツと同様に折りたたまれます。',
				surfaceFoldLabel: '折りたたみをセッション表面へ出力',
				surfaceFoldHelp: 'ホスト形式の置換イベントを追記し、凍結されたディスパッチ下でも折りたたみが回線に届くようにします。オンのままにしてください。',
				trimStateDirLabel: '台帳ディレクトリ',
				trimStateDirHelp: '空 = ホストごとの既定の trim 状態ディレクトリ。',
				trimProtectedTailLabel: '保護される末尾（メッセージ数）',
				trimProtectedTailHelp: '最後の N 件のメッセージは決して折りたたまれません。',
				trimMaxFoldsPerHourLabel: '1 時間あたりの最大折りたたみ数',
				trimMaxFoldsPerHourHelp: 'サイドモデルによる折りたたみの頻度上限（緊急の機械的折りたたみは除外）。',
				compressBudgetRatioLabel: '予算折りたたみ比率（0.1–0.9）',
				compressBudgetRatioHelp: '予算ティアと advisory ナッジの折りたたみ深度：圧縮目標 = 現在 × 比率、下限はプール予算。0.5 なら既定のナッジ文（「約 50% 未満」）は変更されません。',
				trimLadderT2TokensLabel: 'ラダー T2 質量（トークン）',
				trimLadderT2TokensHelp: 'T1 要約の合計質量がこの値に達したら 1 つの T2 に蒸留します。',
				trimLadderT2MinBlocksLabel: 'ラダー T2 ブロック数',
				trimLadderT2MinBlocksHelp: '1 回の T2 蒸留がマージするアクティブな T1 ブロックの最小数。',
				trimLadderT3TokensLabel: 'ラダー T3 質量（トークン）',
				trimLadderT3TokensHelp: 'T2 要約の合計質量がこの値に達したら 1 つの T3 に凝縮します。',
				trimLadderT3MinBlocksLabel: 'ラダー T3 ブロック数',
				trimLadderT3MinBlocksHelp: '1 回の T3 凝縮がマージするアクティブな T2 ブロックの最小数。',
				trimAdvisoryRepeatLabel: 'Advisory 再ピン留め間隔（ms）',
				trimAdvisoryRepeatHelp: 'advisory モードのみ：ナッジがセッション末尾にピン留めされた後、このミリ秒ごとに新しい末尾へ再ピン留めします（クリティカル帯では半分、下限 45 秒）。既定 120000。',
			},
			ko: {
				badge: '자율 디스패치',
				badgeTip: 'dsh-switchman: 셀프퍼스트 디스패치 규율(가능한 한 세션 내에서 직접 처리하고, 위임이 적합할 때만 위임)이 런타임에 모든 세션에 주입됩니다 — 내장 프리셋을 수정하지 않으며 사용자 지정 프리셋에도 적용됩니다',
				handoverActive: '핸드오버 진행 중',
				handoverPhaseBackup: '핸드오버 문서 작성 중',
				handoverPhaseCompacting: '컨텍스트 압축 중',
				handoverPhaseContinuation: '후속 세션 깨우는 중',
				handoverActiveTip: 'Switchman이 백그라운드에서 핸드오버 중입니다: 핸드오버 문서를 작성하고 컨텍스트를 압축하며, 완료되면 작업이 자동으로 이어집니다. 이 동안 세션이 잠시 멈추는 것은 정상입니다.',
				visionHintNeedsPool: '이 모델은 이미지를 읽을 수 없습니다: dsh-switchman 설정에서 멀티모달 풀 모델을 추가한 뒤, 이미지를 /vision으로 보내 주세요.',
				visionHintUseVision: '이 모델은 이미지를 읽을 수 없습니다: 이미지는 /vision으로 보내 주세요(자동으로 멀티모달 풀로 라우팅됩니다).',
				visionAutoConverted: '이미지 직접 전송이 거부되었습니다: 자동으로 /vision으로 다시 보냅니다(멀티모달 풀이 읽습니다).',
				settingsTitle: 'dsh-switchman',
				panelLabel: 'Switchman 디스패치 센터',
				settingsDescription: 'dsh-switchman 기본 설정을 구성합니다.',
				langSectionTitle: '언어',
				langSectionDescription: '에이전트 응답, 코드 주석, 작성 문서의 언어를 제어합니다.',
				langScopeLabel: '언어 범위',
				langScopeHelp: '이 언어 기본 설정의 저장 위치입니다.',
				langScopeGlobal: '전역(이 프로필)',
				langScopeProject: '프로젝트별(.switchman/lang.json)',
				langProjectNote: '프로젝트 모드: 각 프로젝트는 자신의 .switchman/lang.json을 읽습니다. 최초 응답 내용이 그 파일에 저장되며, 파일이 생길 때까지 매 세션마다 묻습니다. 아래 세 항목은 전역 모드에서만 적용됩니다.',
				langConversationLabel: '대화 언어',
				langConversationHelp: '에이전트가 응답과 토론에 사용하는 언어입니다. 설정하지 않으면 처음 사용할 때 한 번만 묻고 기억합니다.',
				langCommentsLabel: '코드 주석 언어',
				langCommentsHelp: '에이전트가 코드 주석을 작성하는 언어입니다.',
				langDocsLabel: '문서 언어',
				langDocsHelp: '에이전트가 문서를 작성하는 언어입니다.',
				followConversation: '대화 언어 따르기',
				notSetAsk: '미설정(처음 사용 시 묻기)',
				customLanguage: '사용자 지정…',
				customLanguagePlaceholder: '언어 이름 또는 BCP 태그',
				customLanguageRequired: '사용자 지정 언어를 입력하세요(1–48자).',
				currentValue: '현재: {value}',
				currentValueUnset: '현재: 미설정',
				suggestedValue: '추천: {value}',
				save: '저장',
				saving: '저장 중…',
				discard: '변경 취소',
				saveFailed: '이 배포에서 해당 값을 수락하지 않아, 수정할 수 있도록 남겨 두었습니다.',
				saveConflict: '다른 곳에서 설정이 변경되었습니다. 초안을 버리고 다시 시도하세요.',
				formLoading: '설정 불러오는 중…',
				formUnavailable: '이 플러그인이 로드되어 있지 않아 지금은 설정할 수 없습니다.',
				formReadOnly: '이 배포의 설정은 읽기 전용입니다.',
				dispatchSectionTitle: '디스패치 풀과 모델 순위',
				dispatchSectionDescription: '작업 복잡도에 따라 모델을 여섯 개 디스패치 풀로 묶고 능력 순위를 유지합니다. dsh-switchman 위임에만 영향을 줍니다.',
				dispatchProgress: '{pools}/6개 풀 설정 · {ranked}개 순위 지정 · 모드 {mode}',
				poolEconomyTitle: '경량 · economy',
				poolEconomyDesc: '가벼운 일괄 작업과 낮은 복잡도 작업',
				poolMechanicalTitle: '기계 · mechanical',
				poolMechanicalDesc: '기계적 재작성과 템플릿 작업',
				poolMainTitle: '주력 · main',
				poolMainDesc: '일상적 코딩과 매일 하는 작업',
				poolHardTitle: '고난도 · hard',
				poolHardDesc: '어려운 추론과 대규모 리팩터링',
				poolVisionTitle: '멀티모달 · vision',
				poolVisionDesc: '이미지 등 멀티모달 작업',
				poolReviewTitle: '리뷰 · review',
				poolReviewDesc: '읽기 전용 리뷰와 독립 검증',
				poolSelectAll: '모두 선택',
				poolClear: '지우기',
				poolEmpty: '후보 모델 없음',
				poolManualLabel: '수동 순서',
				poolManualHelp: '켜면 목록 순서대로 디스패치합니다(맨 앞이 제1순위). 끄면 능력 순으로 자동 정렬됩니다.',
				poolManualSelected: '선택됨 · 디스패치 우선순위',
				poolManualAddable: '모델 추가',
				poolMoveTop: '맨 위로',
				poolMoveUp: '위로',
				poolMoveDown: '아래로',
				poolRemoveOne: '제거',
				poolEffortFollow: '레인 따르기',
				poolEffortLabel: '추론 강도',
				poolEffortHelp: '이 모델의 추론 강도를 고정합니다. 디스패치 시 레인 기본값보다 우선합니다',
				catalogLoading: '모델 카탈로그 불러오는 중…',
				catalogLoadFailed: '모델 카탈로그를 불러올 수 없습니다.',
				catalogRetry: '다시 시도',
				catalogPartial: '일부 모델 공급자를 불러오지 못했습니다. 저장된 선택 항목은 여전히 제거할 수 있습니다.',
				catalogEmpty: '현재 모델을 공개하는 공급자가 없습니다.',
				catalogUnavailableGroup: '저장되었으나 현재 사용 불가',
				catalogUnavailable: '현재 사용 불가',
				unauthorizedBadge: 'DSH 설정의 서브에이전트 모델 선택 허용 목록에 없음',
				unauthorizedHint: '⚠ 표시가 붙은 모델은 DSH 설정 → 서브에이전트 → 모델 선택에서 허용되지 않았습니다. 에이전트가 명시적으로 지정하면 거부됩니다. DSH 설정에서 허용하거나, 암시적 디스패치를 이용하세요.',
				rankTitle: '능력 순위',
				rankDescription: '번호가 능력 순서입니다(가장 강한 것이 앞). 각 항목에 S/A/B/C 티어를 지정할 수 있습니다. 목록은 풀 선택 ∪ 저장된 순위이며, 편집하면 표시된 순서가 그대로 저장됩니다.',
				rankEmpty: '위 풀에서 모델을 선택하면 순위 목록이 자동으로 나타납니다.',
				rankTier: '티어',
				rankTierNone: '—',
				rankMoveUp: '위로',
				rankMoveDown: '아래로',
				rankRemove: '순위에서 제거',
				enforceLabel: '적용 모드',
				enforceOff: '끄기',
				enforceAdvice: '조언',
				enforceEnforce: '강제',
				enforceHelpOff: '위임에 풀 지침을 주입하지 않습니다.',
				enforceHelpAdvice: '풀 지침을 조언으로 주입합니다. 모델이 벗어날 수 있습니다.',
				enforceHelpEnforce: '풀 지침을 엄격한 제약으로 주입합니다. 벗어나면 거부됩니다.',
				wmSectionTitle: '컨텍스트 수위',
				wmSectionDescription: '토큰 사용량에 따른 단계별 강화: 조언, 읽기 제한과 마무리, 자동 핸드오버.',
				wmSoftLabel: '소프트 수위(soft)',
				wmSoftHelp: '넘으면 배너가 나타나고 위임이나 컨텍스트 정리를 권장합니다.',
				wmHardLabel: '하드 수위(hard)',
				wmHardHelp: '넘으면 읽기 예산이 줄어들고 작업 마무리를 권장합니다.',
				wmForceLabel: '강제 수위(force)',
				wmForceHelp: '넘으면 핸드오버 문서 작성 후 압축을 권장합니다(자동화 가능).',
				wmReadBudgetLabel: '읽기 예산',
				wmReadBudgetHelp: '한 번 읽기당 토큰 예산입니다. 매 라운드 상한은 그 두 배입니다.',
				wmFoldReadCapLabel: '트림 모드 단일 읽기 상한',
				wmFoldReadCapHelp: '컨텍스트 트림이 활성화된 동안 read/glob/grep 결과 하나에 적용되는 상한(토큰)입니다. 초과한 결과는 앞부분만 남고, 같은 턴에서 더 작은 범위(다음 offset과 limit, 또는 더 좁은 쿼리)로 이어 읽도록 안내합니다. 읽기가 거부되지는 않습니다. 기본값 8000.',
				wmNumberInvalid: '{min} 이상의 정수를 입력하세요.',
				wmNumberInvalidMax: '{min}부터 {max}까지의 숫자를 입력하세요.',
				wmOrderInvalid: '세 수위는 엄격히 증가해야 합니다: soft < hard < force.',
				wmDenyModeLabel: '하드 단계 동작',
				wmNoFoldTiersLabel: '접기 비활성 시 단계',
				wmNoFoldTiersDerive: '위 값에서 자동 산출',
				wmNoFoldTiersInherit: '위 값을 그대로 사용',
				wmNoFoldTiersHelpDerive:
					'컨텍스트 접기가 꺼져 있는 동안: 강제 단계는 wmForceTokens의 90%, hard 단계는 wmHardTokens의 90%(산출된 강제 단계를 넘지 않음), soft 단계는 wmSoftTokens와 "세션 시작 + 20k" 중 작은 값을 사용합니다. 단계는 앞당겨질 수만 있고 늦춰지지 않습니다.',
				wmNoFoldTiersHelpInherit: '컨텍스트 접기가 꺼져 있는 동안 세 단계는 위 값을 그대로 사용합니다.',
				wmDenyModeCap: '제한하고 경고',
				wmDenyModeDeny: '즉시 거부',
				wmDenyModeHelpCap: '예산 초과 호출은 통과시키지만 경고를 기록합니다.',
				wmDenyModeHelpDeny: '예산 초과 호출은 즉시 거부합니다.',
				wmAutoHandoverLabel: '자동 핸드오버',
				wmAutoHandoverHelp: '강제 수위에 도달하면 확인 없이 핸드오버 문서를 작성하고 압축합니다.',
				wmSubagentTitle: '서브에이전트',
				wmSubagentCapLabel: '서브에이전트 컨텍스트 상한',
				wmSubagentCapHelp: '켜면 서브에이전트가 아래 전용 강제 임계값을 사용합니다. 끄면 위 세 수위를 그대로 따릅니다.',
				wmSubagentForceLabel: '서브에이전트 강제 임계값',
				wmSubagentForceHelp: '서브에이전트의 force 단계만 덮어씁니다(soft/hard는 메인 세션과 공유). 0이면 위 강제 수위를 따릅니다.',
				wmSubagentWindowRatioLabel: '서브에이전트 창 비율',
				wmSubagentWindowRatioHelp:
					'서브에이전트 자체 모델 창에 맞춰 3단계 축소: force = min(정적 기준, 창×비율). soft/hard도 같은 비율로 축소. 완화 없이 강화만.',
				wmSubagentFollowForce: 'force 단계 따르기(0)',
				wmCommands: '명령: /ctx-pause 수위 개입 일시 중지 · /ctx-resume 재개 · /ctx-handover 지금 핸드오버 문서를 작성하고 압축.',
				trimEffortRecommended: '자동 (모델 권장)',
				trimSideModelLabel: '요약 모델',
				trimSideModelHelp: '요약에 사용할 모델 경로입니다. 기본값은 세션 모델을 따르지만 해당 호출의 추론 수준은 상속하지 않습니다. 단계별 증류도 같은 경로를 사용합니다. 수동 지정이 없으면 모델 메타데이터에서 활성화된 가장 낮은 추론 단계를 선택합니다. 추론 켜기/끄기만 지원하는 모델은 off를 선택합니다. 추론을 지원하지 않거나 메타데이터가 없으면 수준을 보내지 않고 모델 기본값을 사용합니다.',
				trimFollowSession: '세션 모델 따르기',
				trimFoldFallbackModelLabel: '접기 대체 모델',
				trimFoldFallbackModelHelp: '요약 모델 호출이 실패하면 이 모델로 재시도합니다. 이것도 실패하면 압력 접기는 기계적 접기로 전환됩니다. 추론 수준은 별도로 지정할 수 있으며, 비워 두면 이 모델의 권장 설정을 사용합니다. 쿨다운, 위험 제어, 동시성 제한에 여유가 있는 모델을 선택하고 주 세션과 같은 계정을 공유하지 않는 편이 좋습니다. 비우면 대체 경로가 없습니다.',
				trimFallbackUnset: '미설정(실패 시 바로 기계적 접기)',
				trimSectionTitle: '컨텍스트 트림',
				tabGeneral: '일반',
				saveConflictTabs: '설정이 다른 곳에서 변경되었습니다. 모든 탭의 저장 안 된 변경을 먼저 버리세요',
				tabInstructions: '지침',
				tabMcp: 'MCP',
				mcpDescription: 'DSH 내장 MCP 관리자의 서버를 설정합니다. 이 탭은 단독으로 저장되며 저장 즉시 재시작 없이 적용됩니다. 다른 탭을 저장해도 이 서버들에는 영향이 없습니다.',
				tabSkills: '스킬',
				skillsDescription: '네이티브 스킬 디렉터리(`.dsh/skills`, `.agents/skills`, `~/.dsh/skills`, `~/.agents/skills`)의 스킬(디스크에서 직접 읽어 추가 즉시 표시)과 글로벌 스킬 레지스트리가 해석하는 스킬을 표시합니다. 모두 자동으로 발견됩니다. 체크박스로 즉시 켜고 끌 수 있습니다. dsh-switchman 내장 스킬은 켜고 끄기만 가능하며 삭제할 수 없습니다. 아래에서 새로 만들고 세부 정보에서 직접 편집하거나 삭제하세요. 각 작업은 개별 저장되어 즉시 적용됩니다.',
				skillsInventoryTitle: '기존 스킬',
				skillsInventoryHelp: '이름을 클릭해 세부 정보를 확인하고, 체크박스로 켜고 끄며, 오른쪽 버튼으로 편집·삭제합니다.',
				skillsInventoryEmpty: '발견된 스킬이 없습니다.',
				skillsRescan: '다시 검색',
				skillsRescanning: '검색 중…',
				skillsRescanOk: '다시 검색 완료: 스킬 {count}개',
				skillsBuiltinMark: 'switchman 내장',
				skillsOriginBuiltin: '내장 스킬',
				skillsOriginRegistry: 'switchman 레지스트리',
				skillsOriginProjectDsh: '프로젝트 .dsh/skills',
				skillsOriginProjectAgents: '프로젝트 .agents/skills',
				skillsOriginCustom: '사용자 지정 디렉터리',
				skillsOriginUserDsh: '사용자 ~/.dsh/skills',
				skillsOriginUserAgents: '사용자 ~/.agents/skills',
				skillsOriginPlugin: '플러그인 제공',
				skillsStateOn: '켜짐',
				skillsStateOff: '꺼짐',
				skillsStateLabel: '{name} 사용',
				skillsLockedPlugin: '플러그인 또는 프리셋이 제공하므로 여기서는 전환할 수 없습니다.',
				skillsLockedReadonly: '읽기 전용 위치(패키지, 앱 번들 또는 .system)이므로 여기서는 변경할 수 없습니다.',
				skillsShadowed: '이 작업 공간의 더 가까운 계층에 있는 같은 이름의 스킬에 가려져 있습니다.',
				skillsHandwritten: '스위치는 SKILL.md에 직접 작성되어 있습니다. 이 탭은 건드리지 않으므로 파일을 수정해 켜세요.',
				skillsBuiltinHint: '내장 스킬: 끌 수는 있지만 삭제할 수 없습니다.',
				skillsProvider: '제공자',
				skillsPath: '파일',
				skillsInvocation: '호출 가능',
				skillsInvModel: '모델',
				skillsInvUser: '사용자',
				skillsInvNone: '없음(꺼짐)',
				skillsWhenToUse: '사용 시점',
				skillsNoDescription: '(설명 없음)',
				skillsNoContent: '(본문 없음)',
				skillsEdit: '편집',
				skillsRemove: '삭제',
				skillsConfirmDelete: '삭제 확인',
				skillsNewTitle: '새 스킬',
				skillsFieldName: '이름',
				skillsFieldNameHelp: '소문자, 숫자, 단일 하이픈(예: my-skill). ~/.dsh/skills/<이름>/SKILL.md 에 저장되고 만든 뒤 위 목록에 표시됩니다.',
				skillsFieldDescription: '설명',
				skillsFieldContent: '본문(Markdown)',
				skillsFieldContentHelp: 'SKILL.md 본문입니다. frontmatter의 name과 description은 이 양식이 관리하고 나머지 키는 그대로 유지됩니다.',
				skillsCreate: '만들기',
				skillsCreating: '만드는 중…',
				skillsSave: '저장',
				skillsSaving: '저장 중…',
				skillsCancel: '취소',
				skillsNoticeCreated: '스킬 "{name}"을(를) 만들었습니다.',
				skillsNoticeSaved: '스킬 "{name}"을(를) 저장했습니다.',
				skillsNoticeDeleted: '스킬 "{name}"을(를) 삭제했습니다.',
				skillsToggleUnenforced: '레지스트리가 아직 이 전환을 반영하지 않았습니다. 곧 적용됩니다.',
				skillsErrNameRequired: '스킬 이름을 입력하세요.',
				skillsErrNetwork: 'dsh-switchman 호스트에 연결할 수 없습니다.',
				skillsLoading: '불러오는 중…',
				skillsUnavailable: '스킬 서비스를 사용할 수 없습니다.',
				mcpLoading: '불러오는 중…',
				mcpLoadFailed: 'MCP 설정을 불러오지 못했습니다',
				mcpErrNetwork: '호스트에 연결할 수 없습니다. DSH가 계속 실행 중인지 확인하세요.',
				mcpRetry: '다시 시도',
				mcpUnavailable: 'MCP 관리자를 사용할 수 없습니다',
				mcpEmpty: '아직 구성된 MCP 서버가 없습니다.',
				mcpName: '서버 이름',
				mcpTransport: '전송 방식',
				mcpAdd: '추가',
				mcpErrName: '이름은 1~32자의 영문, 숫자, 밑줄, 하이픈이어야 합니다',
				mcpErrExists: '이미 존재하는 이름입니다',
				mcpProbe: '테스트',
				mcpProbing: '테스트 중…',
				mcpRestart: '다시 시작',
				mcpRestarted: '다시 시작됨',
				mcpRemove: '제거',
				mcpCommand: '명령',
				mcpCommandHelp: '실행 파일(PATH의 이름 가능). ${credential:REF} 템플릿 지원',
				mcpArgs: '인수',
				mcpArgsHelp: '공백으로 구분, 따옴표로 묶기 가능',
				mcpEnv: '환경 변수',
				mcpEnvHelp: '한 줄에 KEY=VALUE 하나, ${credential:REF} 지원',
				mcpCwd: '작업 디렉터리',
				mcpUrl: 'URL',
				mcpUrlHelp: 'http:// 또는 https:// 엔드포인트',
				mcpHeaders: '헤더',
				mcpHeadersHelp: '한 줄에 KEY=VALUE 하나',
				mcpAdvanced: '고급',
				mcpStartupTimeout: '시작 시간 제한(ms)',
				mcpToolCallTimeout: '도구 호출 시간 제한(ms, 비워 두면 기본값)',
				mcpToolLoading: '도구 불러오기',
				mcpProbeFail: '테스트 실패',
				mcpProbeOk: '테스트 통과: 도구 {count}개, {ms}밀리초',
				mcpProbeTruncated: '(도구 목록 잘림)',
				mcpErrCommand: '명령을 입력하세요',
				mcpErrUrl: 'URL을 입력하세요',
				mcpErrUrlInvalid: 'URL은 http:// 또는 https://로 시작해야 합니다',
				mcpErrTimeout: '시간 제한은 양의 정수여야 합니다',
				mcpErrArgs: '닫히지 않은 따옴표가 있습니다',
				mcpErrLines: '각 줄은 KEY=VALUE 형식이어야 합니다',
				mcpStatusNotSaved: '저장 안 됨',
				mcpStatusConnected: '연결됨',
				mcpStatusConnecting: '연결 중',
				mcpStatusReconnecting: '재연결 중',
				mcpStatusCredentials: '자격 증명 대기',
				mcpStatusAuthorization: '인증 대기',
				mcpStatusFailed: '실패',
				mcpStatusDisabled: '비활성화됨',
				mcpStatusClosed: '연결 안 됨',
				mcpTools: '도구 {count}개',
				mcpConflict: '설정이 다른 곳에서 변경되어 최신 버전을 불러왔습니다. 확인 후 다시 저장하세요',
				mcpSaved: '저장됨',
				mcpAddTitle: 'MCP 서버 추가',
				mcpAddHelp: '새 서버는 여기서 입력하고 테스트합니다. 저장하면 위 목록으로 이동하며 이후에는 위에서 편집합니다.',
				mcpInventoryTitle: '이 Profile 의 서버',
				mcpInventoryHelp: '이 Profile 이 선언한 모든 MCP 서버(관리자 설정, 서버 행, 플러그인 등록)를 표시합니다. 여기서 수정하면 즉시 개별 저장되어 적용됩니다. 플러그인이 등록한 서버는 여기서 테스트와 재시작을 할 수 있지만 항목 관리는 해당 플러그인 설정에서 하십시오.',
				mcpInventoryEmpty: '이 Profile 은 MCP 서버를 선언하지 않았습니다.',
				mcpRescan: '다시 검색',
				mcpRescanning: '다시 검색 중…',
				mcpRescanOk: '다시 검색 완료: 서버 {count}개',
				mcpMarkOk: '정상',
				mcpMarkAlert: '주의 필요',
				mcpSourceConfig: '설정',
				mcpSourceRow: '서버 행',
				mcpSourcePlugin: '플러그인',
				mcpEdit: '편집',
				mcpCancel: '취소',
				mcpConfirmDelete: '삭제할까요?',
				mcpEntryConflict: '{name}이(가) 목록 표시 후 변경되었습니다. 목록은 현재 항목을 보여 주므로 확인 후 다시 시도하십시오.',
				mcpPluginHint: '플러그인이 등록한 서버입니다. 항목은 해당 플러그인 설정에서 관리하십시오.',
				mcpRowHint: '서버 행입니다. 끄려면 해당 행의 “disabled” 필드를 사용하십시오. 여기 또는 Profile 에서 편집할 수 있습니다.',
				tabDispatch: '디스패치',
				tabIntent: '의도',
				tabConstraints: '제약',
				tabWatermark: '수위',
				tabTrim: '트림',
				tabTeams: '에이전트 팀',
				tabMemory: '메모리',
				tabProjects: '프로젝트 폴더',
				projectFoldersLabel: '프로젝트 폴더 사용',
				projectFoldersHelp: '프런트엔드·백엔드·모바일 등 관련 디렉터리를 각 작업 공간에 연결합니다. 모델은 모든 세션에서 해당 디렉터리와 접근 수준(읽기 전용 / 편집 가능)을 봅니다. 끄면 주입·허가가 없으며 아래 설정은 유지됩니다.',
				projectFoldersOffNote: '기능이 꺼져 있습니다. 아래 설정은 유지되지만 효과가 없습니다.',
				projectFoldersEmpty: '아직 작업 공간이 없습니다.',
				projectFoldersNone: '연결된 폴더가 없습니다.',
				projectFoldersLoading: '불러오는 중…',
				projectFoldersUnavailable: '이 호스트에서는 프로젝트 폴더를 사용할 수 없습니다.',

				projectFoldersRetry: '다시 시도',
				projectFoldersConflict: '프로젝트 설정이 다른 곳에서 변경되어 다시 불러왔습니다. 다시 시도하세요.',
				projectFoldersPickFailed: '디렉터리 선택기를 열 수 없습니다.',
				projectFoldersWriteFailed: '쓰기에 실패했습니다.',
				projectFolderAdd: '폴더 추가',
				projectFolderPicking: '디렉터리 선택 중…',
				projectFolderRemove: '제거',
				projectFolderLevel: '접근 수준',
				projectLevelReadOnly: '읽기 전용',
				projectLevelEditable: '편집 가능',
				projectFolderNative: 'DSH 자체 프로젝트 설정에서 추가됨',
				projectFolderMain: '기본 디렉터리',
				projectChip: '프로젝트 폴더',
				memorySectionTitle: '메모리',
				memoryEnabledLabel: '메모리 사용',
				memoryEnabledHelp:
					'켜면 매 단계마다 현재 프로젝트와 전역 메모리의 색인(이름 + 한 줄 설명)을 컨텍스트에 주입하고, 모델은 sw_memory_* 도구로 전문을 필요할 때 읽거나 저장합니다. 끔 = 주입 없음, 도구 미등록. 기본값이 켜짐입니다.',
				memoryAgentWriteLabel: '에이전트 메모리 쓰기 허용',
				memoryAgentWriteHelp:
					'켜면 모델이 sw_memory_save / sw_memory_forget으로 메모리를 추가·갱신·삭제할 수 있습니다(세션당 최대 5회 저장, 비밀값으로 보이는 내용은 거부). 끔 = 에이전트는 읽기 전용, 이 페이지에서만 편집 가능.',
				memoryInjectMaxLabel: '색인 주입 상한',
				memoryInjectMaxHelp:
					'한 단계에 주입할 메모리 색인 줄 수(프로젝트 + 전역 합계). 0 = 색인을 주입하지 않음. 상한을 넘는 항목은 안내 한 줄로 대체되며 모델은 sw_memory_list로 확인할 수 있습니다.',
				memoryTypeUser: '사용자',
				memoryTypeFeedback: '피드백',
				memoryTypeProject: '프로젝트',
				memoryTypeReference: '참조',
				memoryTypeOther: '기타',
				memoryErrNetwork: '메모리 저장소에 연결할 수 없습니다.',
				memoryEditHelp:
					'저장하면 이전 버전이 기록에 남습니다. 읽은 후 항목이 변경되었다면 저장이 거부됩니다. 새로고침 후 다시 시도하세요.',
				memoryBtnSave: '저장',
				memoryBtnCancel: '취소',
				memoryHistoryTitle: '기록',
				memoryHistoryEmpty: '보관된 이전 버전이 없습니다.',
				memoryBtnUseVersion: '이 버전 사용',
				memorySaved: '저장됨.',
				memoryManagerTitle: '메모리 관리',
				memoryManagerHelp:
					'한 프로젝트의 메모리를 찾아보고, 편집하고, 보관하거나 잊습니다. 보관됨 항목은 모델에 주입됩니다. 보관 대기 항목은 저장되지만 주입되지 않으며, 보관하거나 이후 세션에서 같은 항목을 다시 저장하면 보관됨이 됩니다. 잊은 항목은 휴지통에 있습니다. 여러 개를 선택해 한 번에 처리할 수 있습니다. 변경은 즉시 저장되며 페이지 단위 저장 표시줄을 거치지 않습니다.',
				memoryProjectLabel: '프로젝트',
				memoryProjectGlobal: '전역',
				memoryProjectInboxCount: '정리 대기 {count}개',
				memoryInboxAlert: '프로젝트 {projects}개에 정리 대기 메모리 {count}개 — 정리된 메모리만 프롬프트에 들어갑니다',
				memoryInboxDot: '정리 대기 메모리 {count}개',
				memoryInboxHandle: '정리하러 가기',
				memoryLanguageLabel: '메모리 언어',
				memoryLanguageAuto: '모델이 결정',
				memoryLanguageAutoOverride: '모델이 결정 (전역 설정 무시)',
				memoryLanguageInherit: '전역 설정 따르기',
				memoryLanguageSaved: '메모리 언어가 저장되었습니다. 다음 응답부터 적용됩니다',
				memoryLanguageHelp: '새로 작성하는 메모리의 설명과 본문에 이 언어가 사용됩니다. 설정하지 않으면 모델이 결정하며, 프로젝트 설정이 전역 설정보다 우선합니다.',
				memoryBtnRefresh: '새로고침',
				memoryTrashTitle: '휴지통',
				memoryLoading: '메모리 불러오는 중…',
				memoryBtnUnpin: '고정 해제',
				memoryBtnPin: '고정',
				memoryBtnEdit: '편집',
				memoryConfirmForget: '한 번 더 클릭하면 잊습니다',
				memoryBtnForget: '잊기',
				memoryCreateTitle: '새 메모리',
				memoryTargetLabel: '저장 위치',
				memoryTargetProject: '특정 프로젝트',
				memoryNameLabel: '이름',
				memoryNameHelp: 'kebab-case, 프로젝트 내 고유',
				memoryTypeLabel: '유형',
				memoryDescriptionLabel: '설명(한 줄, 색인에 표시)',
				memoryBodyLabel: '본문',
				memoryReasonLabel: '잊는 이유(선택)',
				memoryReasonPlaceholder: '이 메모리를 버리는 이유',
				memoryErrName: '먼저 이름을 입력하세요.',
				memoryErrExists: '같은 이름의 메모리가 이미 있습니다. 열어서 편집하세요.',
				memoryBtnCreate: '만들기',
				memoryForgotten: '휴지통으로 이동했습니다.',
				memoryTrashEmpty: '휴지통이 비어 있습니다.',
				memoryBtnRestore: '복원',
				memoryRestored: '복원됨.',
				memoryConfirmPurge: '한 번 더 클릭하면 영구 삭제',
				memoryBtnPurge: '영구 삭제',
				memoryPurged: '영구 삭제했습니다.',
				memoryTabFiled: '보관됨',
				memoryBtnFile: '보관',
				memoryBtnUnfile: '보관 취소',
				memoryBatchFile: '선택 항목 보관',
				memoryBatchUnfile: '선택 항목 보관 취소',
				memoryFiled: '보관되었습니다.',
				memoryUnfiled: '보관이 취소되었습니다.',
				memoryTabInbox: '보관 대기',
				memoryFiledEmpty: '보관된 메모리가 아직 없습니다.',
				memoryInboxEmpty: '보관 대기 중인 메모리가 없습니다.',
				memorySelectAll: '모두 선택',
				memoryClearSelection: '선택 해제',
				memorySelectRow: '이 메모리 선택',
				memoryBatchSelected: '{n}개 선택됨',
				memoryBatchPin: '선택 항목 고정',
				memoryBatchUnpin: '선택 항목 고정 해제',
				memoryBatchForget: '선택 항목 잊기',
				memoryConfirmBatchForget: '한 번 더 클릭하면 선택 항목을 잊습니다',
				memoryBatchRestore: '선택 항목 복원',
				memoryBatchPurge: '선택 항목 영구 삭제',
				memoryConfirmBatchPurge: '한 번 더 클릭하면 선택 항목이 영구 삭제됩니다',
				memoryBatchDone: '{n}개를 처리했습니다.',
				memoryBatchFailed: '{n}개 실패: ',
				tabUnsaved: '저장 안 됨',
				tabsLabel: '설정 분류',
				savedUpToDate: '최신 상태',
				trimModeLabel: '트림 모드',
				trimModeHelp:
					'유휴 시 언제 기록을 요약으로 접을지: off = 접지 않음, advisory = 모델이 스스로 접음(압력 임계값에서 엔진이 시스템 프롬프트에 일회성 알림 추가), auto = 자동 접기.',
				trimCriticalReliefLabel: '임계 구제 폴드',
				trimCriticalReliefHelp: '켜면(기본) advisory 모드에서 압력이 임계선(trimAdvisoryCriticalPercent)에 닿을 때 엔진이 직접 기계 폴드를 한 번 실행합니다(90초 쿨다운).',
			trimVerboseLogLabel: '디버그 모드(상세 로그)',
			trimVerboseLogHelp: '기본값은 끔입니다. 켜면 엔진의 모든 실행 단계, 게이트 판정, 결정 경로가 decisions.log에(debug 행) 기록되어 문제 추적에 도움이 됩니다. 끄면 핵심 결정 행만 기록됩니다. 예외는 이 설정과 무관하게 항상 전체 세부 정보를 기록합니다.',
		trimDockLabel: 'fold {pressure}%（선 {line}%）',
		trimDockTipDomain: 'fold 엔진 기준: 마지막 실제 결제 prompt(max(view, wire)) ÷ 실효 윈도우(상한 포함) — 입력창 컨텍스트 미터의 추정 기준과 다르며 수렴하지 않는 것이 정상입니다.',
		trimDockTipMass: '결제 {mass} / 윈도우 {window} 토큰',
		trimDockTipMode: '모드: {mode} (advisory=모델이 직접 fold, auto=엔진이 fold)',
		trimDockTipReady: 'critical relief 대기 중: critical 선 도달 시 엔진이 한 번 기계적으로 fold합니다',
		trimDockTipCooldown: 'critical relief 쿨다운 중, {seconds}초 남음',
				trimEnabledLabel: '자동 트림 사용',
				trimEnabledHelp: '컨텍스트 트림 계층의 마스터 스위치.',
				trimGrowthLabel: '증가 임계값(token)',
				trimGrowthHelp: '마지막 접기 이후 이만큼의 토큰이 늘면 접습니다.',
				trimIncrementLabel: '증분 임계값(token)',
				trimIncrementHelp:
					'접을 수 있는 구간이 최소한 포함해야 하는 새 토큰 수.',
				trimPressureLabel: '압력 임계값(%)',
				trimPressureHelp:
					'발신 뷰가 컨텍스트 창의 이 백분율에 도달하면 접습니다.',
				trimEmergencyLabel: '긴급 임계값(%)',
				trimEmergencyHelp:
					'창의 이 백분율에 도달하면 즉시 기계적으로 접습니다.',
				trimAdvisoryLabel: 'Advisory 알림 임계값(%)',
				trimAdvisoryHelp: 'advisory 모드 전용: 압력이 창의 이 백분율에 도달하면 모델에 자체 폴드를 권고합니다.',
				trimAdvisoryCriticalLabel: 'Advisory 치명적 임계값(%)',
				trimAdvisoryCriticalHelp: 'advisory 모드 전용: 이 백분율에 도달하면 권고가 이번 턴 폴드 명령으로 격상됩니다.',
				trimWindowLabel: '윈도우 상한(토큰)',
				trimWindowHelp: '압력·긴급 티어는 min(모델 윈도우, 상한)으로 계산. 0 = wmForceTokens를 따름.',
				trimModeOff: '끄기',
				trimModeAdvisory: '조언',
				trimModeAuto: '자동',
				teamsSectionTitle: '에이전트 팀',
				teamsSectionDescription: '디스패치 형태 전환: 끄면 일반 subagent 디스패치입니다(DSH 출고 기본 보수적 팀 정책이 이어받음). 켜면 자기 세션 우선 오케스트레이션 규율을 주입하고 Agent Teams를 활성화합니다.',
				teamsModeLabel: '에이전트 팀 모드',
				teamsModeHelp: '기본값은 켜짐. 켜면 오케스트레이션 규율을 주입하고 DSH의 Agent Teams 번들을 활성화합니다. 규율은 자기 세션 우선: 작업은 기본적으로 이 세션 안에서 끝내고(읽기·검색·편집·검증), 위임은 컨텍스트 위생이나 제2의 시점이 필요할 때만 합니다. 제약 인식이 켜져 있을 때는 구조 태그(병렬 하위 작업/권한 격리/지속 협업)를 2개 이상 감지한 경우에만 상주 팀을 권장하며, 그렇지 않으면 단일 세션 + 온디맨드 스킬이 기본 경로입니다. 제약 인식이 꺼져 있으면 상주 팀 트리거가 무조건 텍스트로 폴백합니다. 디스패치 풀의 ⚠ 허용 배지는 이 모드에서만 표시됩니다.',
				syncWhitelistLabel: '서브에이전트 모델 허용 목록 동기화',
				syncWhitelistHelp: '독립 스위치입니다(에이전트 팀 모드 불필요): 여섯 풀에서 선택한 모델의 합집합을 DSH 설정 → 서브에이전트 → 모델 선택 허용 목록에 통째로 씁니다. dsh-switchman이 유일한 사실 원천이 됩니다.',
				whitelistSyncOk: '{count}건 동기화됨({time}).',
				whitelistSyncError: '동기화 실패: {error}',
				whitelistSyncPending: '동기화 대기 중…',
				whitelistSyncNote: '허용 목록 변경은 이후 새로 만든 세션에만 적용됩니다.',
				uiSectionTitle: '인터페이스',
				uiSectionDescription: '이 플러그인 자체 UI(배지, 패널, 이 설정 페이지)의 표시 언어입니다.',
				uiLocaleLabel: '인터페이스 언어',
				uiLocaleHelp: '자동은 DeepSeek Harness 앱 언어를 따르고, 언어를 직접 고르면 이 플러그인의 UI가 그 언어로 고정됩니다.',
				uiLocaleAuto: '자동(DSH 따르기)',
				intentSectionTitle: '의도 라우팅',
				intentSectionDescription:
					'「자동」모델 선택 시 대화 내용을 기반으로 소형 분류 모델이 각 턴을 최적 후보로 라우팅합니다. 벤더 캐시 재사용 창과 전환 신뢰도 게이트 포함.',
				intentEnabledLabel: '의도 라우팅 사용',
				intentEnabledHelp:
					'마스터 스위치. 끄면 「자동」은 분류 호출 없이 폴백 체인으로 바로 진행합니다.',
				intentClassifierRouteLabel: '분류 모델',
				intentClassifierRouteHelp:
					'분류를 수행하는 소형 모델 경로(provider + model)입니다.',
				intentClassifierEffortLabel: '분류 추론 강도',
				intentClassifierEffortHelp:
					'선택적 reasoning effort 고정. 어댑터 기본값보다 우선합니다.',
				intentClassifierKindLabel: '분류기 종류',
				intentClassifierKindHelp:
					'chat = LLM 카탈로그의 대화 모델 직접 선택. systemone = 엔드포인트+모델을 수동 설정하는 결정 유형.',
				intentClassifierKindChat: '대화 모델 (LLM 카탈로그)',
				intentClassifierKindSystemone: '결정 유형 (수동 엔드포인트+모델)',
				intentClassifierEndpointLabel: '판정 엔드포인트',
				intentClassifierEndpointHelp: '분류기 종류가 판정 엔드포인트일 때 직접 호출하는 /v1/systemone 전체 URL(LLM 공급자 불필요)',
				intentSystemoneModelLabel: '결정 엔드포인트 모델',
				intentSystemoneModelHelp: '결정 엔드포인트로 보내는 model 매개변수(예: d3:4b-mxfp8). 자유 입력이며 공급자 목록에 없어도 됨',
				intentEndpointUnset: '미설정',
				intentCandidatesLabel: '후보 모델',
				intentCandidatesHelp:
					'자동 라우팅될 수 있는 모델 목록. note는 분류기가 읽는 한 줄 능력 설명입니다.',
				intentCandidatesEmpty:
					'후보 없음: 라우팅하려면 후보를 1개 이상 설정하세요.',
				intentCandidatesAdd: '후보 추가',
				intentCandidateRemove: '후보 삭제',
				intentCandidateEnable: '사용',
				intentCandidateUnset: '활성화되었으나 모델 미선택: 라우팅에서 제외됩니다. 모델을 선택하면 활성화됩니다',
				intentCandidatePresetBadge: '프리셋',
				intentCandidateNotePlaceholder: '한 줄 능력 설명(분류기용)',
				intentCacheTtlLabel: '캐시 재사용 창(초)',
				intentCacheTtlHelp:
					'창 안에서 신뢰도가 부족하면 현재 모델을 유지해 벤더 prompt cache를 보존합니다.',
				intentSwitchConfidenceLabel: '전환 신뢰도(0–100)',
				intentSwitchConfidenceHelp:
					'이 값에 도달한 신뢰도에서만 현재 모델을 떠날 수 있습니다.',
				intentTimeoutLabel: '분류 타임아웃(밀리초)',
				intentTimeoutHelp:
					'분류 호출 예산. 시간 초과나 실패 시 폴백으로 계속합니다(fail-open).',
				intentHistoryMessagesLabel: '히스토리 메시지 수(1–20)',
				intentHistoryMessagesHelp: '분류기에 전달할 최근 메시지 수.',
				intentHistoryMaxCharsLabel: '발췌 문자 예산',
				intentContextWindowLabel: '컨텍스트 윈도우',
				intentContextWindowHelp: 'Auto 의사 모델이 선언하는 컨텍스트 윈도우(토큰). 사용량 표시와 자동 압축 기준에 사용. 0.8×윈도우가 force 임계값보다 낮으면 실제 적용 값이 자동으로 상향되어 부드러운 인계가 먼저 실행됩니다.',
				intentHistoryMaxCharsHelp:
					'대화 발췌의 총 문자 상한(200–20000).',
				intentFallbackRouteLabel: '폴백 모델',
				intentFallbackRouteHelp:
					'분류 실패 시: 이전 라우트 → 폴백 → 첫 후보. 비어 있으면 첫 후보입니다. 추론 수준을 선택적으로 고정할 수 있으며, 지정하지 않으면 폴백 모델 기본값을 따릅니다.',
				intentRouteUnset: '미설정',
				intentEffortFollow: '모델 기본값',
				intentDockAuto: '자동',
				intentDockUnrouted: '미라우팅',
				intentDockUsing: '사용 중',
				intentDockDecided: '판정',
				intentDockUnconfigured:
					'의도 라우팅 설정이 완전하지 않습니다',
				intentDockCache: '캐시 창 남은 {seconds}초',
				intentDockOverflowRisk: '후보 {model} 창 {window}k가 인계선 미만입니다. 상한 근처에서 넘칠 수 있습니다.',
				intentDockTipCandidates: '후보: {count}',
				intentDockTipOn: '켬',
				intentDockTipOff: '끔',
				intentModelLabelTrigger: '자동',
				intentModelLabelFull: '자동(의도 라우팅)',
				wmDynamicEnabledLabel: '동적 워터마크',
				wmDynamicEnabledHelp: '켜면 최근 샘플을 기반으로 워터마크 개입을 앞당깁니다. 끄면 정적 티어만 사용합니다.',
				wmCacheAdaptiveLabel: '적응형 캐시 윈도우(P90)',
				wmCacheAdaptiveHelp: '켜면(위의 동적 워터마크 필요) 비용 신호에 공급되는 캐시 TTL이 최근 턴 간격의 P90이 되며, 60s–600s 벤더 안전 범위로 클램프되고, 샘플이 부족하면 고정 300s로 폴백합니다. 결과는 호스트 로그에만 기록되며 모델 주입에는 절대 들어가지 않습니다.',
				wmHandoffSplitLabel: '인계 문서 분할(필수/선택)',
				wmHandoffSplitHelp: '인계 문서를 필수 handoff_min(목표, 상태, 다음 단계, 핵심 파일/명령, 살아 있는 서브에이전트 id + 보고서 경로)과 선택 handoff_full 부록(비용 프로필, 의사결정 이력, 미해결 질문)으로 분할합니다. 생략해도 인계는 막히지 않습니다. 끔 = 기존 단일 문서 방식.',
				costProfileEnabledLabel: '측정된 비용 프로필 미리 채우기',
				costProfileEnabledHelp: '켜면(위의 인계 분할과 자동 trim 켜짐 필요) handoff_full 부록에 세션별 실측 비용 프로필(턴 수, 토큰, 캐시 적중 비율, 상위 풀/모델 비중)이 미리 채워집니다. 측정할 수 없는 차원은 추정하지 않고 한 줄로 기술합니다. 기본값은 켜짐.',
				constraintsSectionTitle: '제약 인식 및 스킬 주석',
				constraintsSectionDescription: '리팩터링 가이드 §4.1/§4.2의 P0 advisory 레이어: 컨텍스트 압박, 스킬 적합 등의 제약을 인식하고 번들 스킬에 주석을 붙입니다. 사실 기반 태그 줄 한 줄과 주석 테이블만 주입하며, 디스패치 동작은 변하지 않습니다.',
				constraintsEnabledLabel: '제약 주입 활성화',
				constraintsEnabledHelp: '켜면 턴별로 [SWITCHMAN:CONSTRAINTS] 태그 줄과 주석 달린 스킬 테이블이 주입될 수 있습니다. 끄면 모든 주입 지점이 비어 있게 렌더링됩니다(0바이트, diff 없음).',
				skillRegistryDirLabel: '스킬 레지스트리 디렉터리',
				skillRegistryDirHelp: '오픈 스킬 레지스트리(§5.2.2): 이 경로 아래에 로컬 스킬(SKILL.md)당 하위 디렉터리 하나씩. 상대 경로는 세션 작업 디렉터리 기준으로 해석되며, 비워 두면 = <cwd>/.dsh-switchman/skills/.',
				poolFeedbackEnabledLabel: '풀 피드백 루프',
				poolFeedbackEnabledHelp: '켜면 풀 테이블 옆에 [SWITCHMAN:POOLS-FEEDBACK] 블록이 렌더링될 수 있습니다: pool_hint 주석 기준 레인별 스킬 로드 티어(never / few / often, 절대 개수 없음). 데이터를 위해서는 제약 주입이 켜져 있어야 합니다. 끔 = 주입 지점이 비어 있게 렌더링(diff 없음).',
				dispatchStatsEnabledLabel: '디스패치 결과 관측성',
				dispatchStatsEnabledHelp: '켜면 호스트가 확정된 모든 서브에이전트 디스패치를 pool×model×skill별로 기록하고(성공/실패, 지연 시간, 재작업 반복), 풀 통계와 이후 차별화 디스패치에 활용합니다. 집계는 호스트 로거와 쿼리 API에만 전달되며 모델 주입 면에는 절대 나타나지 않습니다. 끔 = 리스너 0, 기록 0.',
				poolDifferentiationEnabledLabel: '레인별 차별화 조언',
				poolDifferentiationEnabledHelp: '켜면 풀 테이블 옆에 [SWITCHMAN:POOLS-DIFF] 블록이 렌더링될 수 있습니다: 디스패치 텔레메트리에서 도출한 레인별 사고 강도 방향(raise / steady)과 전환 신뢰도(low / high) 라벨(방향 라벨만, 숫자 없음). 샘플 하한에 못 미치는 레인은 생략됩니다(= 전역 기본값). 조언일 뿐 — 정적 effort 고정값과 워터마크 매개변수는 그대로입니다. 데이터를 위해서는 디스패치 결과 관측성이 필요합니다. 끔 = 0바이트이자 계산량 0.',
				editFeedbackEnabledLabel: '편집 실패 교정 피드백',
				editFeedbackEnabledHelp: '켜면 네이티브 edit / str_replace_editor 미적중 실패(old_str 미발견 / 다중 일치)가 자족적 교정 피드백으로 재작성됩니다. 일치 항목별로 파일의 정확한 텍스트 발췌와 재시도 레시피를 붙여 모델이 추가 읽기 없이 재시도를 고칠 수 있습니다. 진단 전용 — 관대한 매처는 절대 디스크에 쓰지 않습니다. 리스너는 fail-open(내부 오류는 원래 실패를 그대로 통과)이며 이미 실패한 호출에서만 발동합니다. 끔 = 기능 도입 전과 완전히 동일한 동작(베어 네이티브 오류).',
				wmDynamicTurnsExpectedLabel: '예상 턴 수',
				wmDynamicTurnsExpectedHelp: '워터마크에 도달할 것으로 예상되는 턴 수. 동적 선행량을 결정합니다.',
				wmDynamicLookbackLabel: '룩백 샘플',
				wmDynamicLookbackHelp: '추정에 사용되는 최근 샘플 수(모델 호출 1회가 샘플 1개).',
				wmDynamicOutPerMLabel: '출력 단가(¥/M)',
				wmDynamicOutPerMHelp: '백만 출력 토큰당 가격. 증가 추정에 반영됩니다.',
				wmDynamicAmortizationLabel: '상각',
				wmDynamicAmortizationHelp: '시스템 프롬프트 같은 고정 오버헤드의 분산 계수. 클수록 보수적입니다.',
				trimLadderEnabledLabel: '래더 폴딩(T1/T2/T3)',
				trimLadderEnabledHelp: '누적된 T1 요약을 T2로, T2를 T3로 증류하여 긴 세션이 평평하게 유지되도록 합니다.',
				trimBudgetEnabledLabel: '예산 기준 압축',
				trimBudgetEnabledHelp: '압력 티어와 증가 티어 사이에 min(풀 목표, 현재 × 비율)의 절대 압축 목표라는 추가 폴딩 티어를 더합니다. advisory nudge 깊이도 같은 비율을 따릅니다. 끔(또는 입력을 쓸 수 없음) = fail-open, 기능 도입 전과 완전히 동일한 동작.',
				trimProtectTaskIntentLabel: '작업 의도 보호',
				trimProtectTaskIntentHelp: '켜면(기본값) 첫 번째 user 메시지(작업 의도)가 자동 폴딩 범위에서 제외됩니다. 끄면 다른 콘텐츠처럼 폴딩됩니다.',
				surfaceFoldLabel: '폴딩을 세션 표면으로 전송',
				surfaceFoldHelp: '호스트 스타일의 치환 이벤트를 덧붙여 동결된 디스패치에서도 폴딩이 전송선에 도달하도록 합니다. 켜진 상태로 두세요.',
				trimStateDirLabel: '장부 디렉터리',
				trimStateDirHelp: '비워 두면 = 호스트별 기본 trim 상태 디렉터리.',
				trimProtectedTailLabel: '보호 말미(메시지 수)',
				trimProtectedTailHelp: '마지막 N개 메시지는 절대 폴딩되지 않습니다.',
				trimMaxFoldsPerHourLabel: '시간당 최대 폴딩 수',
				trimMaxFoldsPerHourHelp: '사이드 모델 폴딩의 빈도 상한(긴급 기계 폴딩은 제외).',
				compressBudgetRatioLabel: '예산 폴딩 비율(0.1–0.9)',
				compressBudgetRatioHelp: '예산 티어와 advisory nudge의 폴딩 깊이: 압축 목표 = 현재 × 비율, 하한은 풀 예산. 0.5이면 기본 nudge 문구(“약 50% 미만”)가 그대로 유지됩니다.',
				trimLadderT2TokensLabel: '래더 T2 질량(토큰)',
				trimLadderT2TokensHelp: 'T1 요약의 합산 질량이 이 값에 도달하면 하나의 T2로 증류합니다.',
				trimLadderT2MinBlocksLabel: '래더 T2 블록 수',
				trimLadderT2MinBlocksHelp: '한 번의 T2 증류가 병합하는 활성 T1 블록의 최소 개수.',
				trimLadderT3TokensLabel: '래더 T3 질량(토큰)',
				trimLadderT3TokensHelp: 'T2 요약의 합산 질량이 이 값에 도달하면 하나의 T3로 응축합니다.',
				trimLadderT3MinBlocksLabel: '래더 T3 블록 수',
				trimLadderT3MinBlocksHelp: '한 번의 T3 응축이 병합하는 활성 T2 블록의 최소 개수.',
				trimAdvisoryRepeatLabel: 'Advisory 재고정 간격(ms)',
				trimAdvisoryRepeatHelp: 'advisory 모드 전용: nudge가 세션 끝에 고정된 후 이 밀리초마다 새 끝에 다시 고정합니다(임계 밴드에서는 절반, 하한 45초). 기본값 120000.',
			},
			de: {
				badge: 'Autonome Delegation',
				badgeTip: 'dsh-switchman: die Self-First-Delegationsdoktrin (möglichst im Session-Kontext arbeiten, nur bei Eignung delegieren) wird zur Laufzeit in jede Session injiziert — keine integrierten Presets werden verändert, eigene Presets eingeschlossen',
				handoverActive: 'Übergabe läuft',
				handoverPhaseBackup: 'Übergabedokument wird geschrieben',
				handoverPhaseCompacting: 'Kontext wird komprimiert',
				handoverPhaseContinuation: 'Fortsetzung wird geweckt',
				handoverActiveTip: 'Switchman übergibt gerade im Hintergrund: Ein Übergabedokument wird geschrieben und der Kontext komprimiert; die Aufgabe läuft danach automatisch weiter. Eine ruhende Session ist in dieser Phase normal.',
				visionHintNeedsPool: 'Dieses Modell kann keine Bilder lesen: Fügen Sie in den dsh-switchman-Einstellungen Modelle zum Vision-Pool hinzu und senden Sie Bilder dann mit /vision.',
				visionHintUseVision: 'Dieses Modell kann keine Bilder lesen: Senden Sie Bilder mit /vision (automatisch an den Vision-Pool geleitet).',
				visionAutoConverted: 'Direkter Bildversand wurde abgelehnt: Er wird automatisch über /vision erneut gesendet (vom Vision-Pool gelesen).',
				settingsTitle: 'dsh-switchman',
				panelLabel: 'Switchman',
				settingsDescription: 'dsh-switchman-Einstellungen konfigurieren.',
				langSectionTitle: 'Sprache',
				langSectionDescription: 'Steuert die Sprache von Agent-Antworten, Code-Kommentaren und erstellten Dokumenten.',
				langScopeLabel: 'Sprach-Geltungsbereich',
				langScopeHelp: 'Wo diese Spracheinstellungen gespeichert werden.',
				langScopeGlobal: 'Global (dieses Profil)',
				langScopeProject: 'Pro Projekt (.switchman/lang.json)',
				langProjectNote: 'Projektmodus: Jedes Projekt liest seine eigene .switchman/lang.json; Antworten bei der Erstanwendung werden dort gespeichert, und Sessions fragen nach, bis die Datei existiert. Die drei Felder unten gelten nur im globalen Modus.',
				langConversationLabel: 'Konversationssprache',
				langConversationHelp: 'Die Sprache, in der Agenten antworten und diskutieren; ohne Festlegung werden Sie bei der ersten Nutzung einmalig gefragt, und die Auswahl wird gemerkt.',
				langCommentsLabel: 'Sprache für Code-Kommentare',
				langCommentsHelp: 'Die Sprache, in der Agenten Code-Kommentare schreiben.',
				langDocsLabel: 'Dokumentsprache',
				langDocsHelp: 'Die Sprache, in der Agenten Dokumente verfassen.',
				followConversation: 'Konversationssprache folgen',
				notSetAsk: 'Nicht gesetzt (bei Erstanwendung fragen)',
				customLanguage: 'Benutzerdefiniert…',
				customLanguagePlaceholder: 'Sprachname oder BCP-Tag',
				customLanguageRequired: 'Geben Sie eine eigene Sprache ein (1–48 Zeichen).',
				currentValue: 'Aktuell: {value}',
				currentValueUnset: 'Aktuell: nicht gesetzt',
				suggestedValue: 'Vorschlag: {value}',
				save: 'Speichern',
				saving: 'Speichern…',
				discard: 'Änderungen verwerfen',
				saveFailed: 'Diese Werte wurden von der Bereitstellung nicht akzeptiert; sie bleiben zur Korrektur erhalten.',
				saveConflict: 'Einstellungen wurden andernorts geändert. Verwerfen Sie Ihren Entwurf und versuchen Sie es erneut.',
				formLoading: 'Einstellungen werden geladen…',
				formUnavailable: 'Dieses Plugin ist nicht geladen und kann daher gerade nicht konfiguriert werden.',
				formReadOnly: 'Diese Bereitstellung speichert Einstellungen schreibgeschützt.',
				dispatchSectionTitle: 'Dispatch-Pools und Modell-Ranking',
				dispatchSectionDescription: 'Gruppiert Modelle nach Aufgabenkomplexität in sechs Dispatch-Pools und pflegt ein Fähigkeits-Ranking; betrifft nur die Delegation von dsh-switchman.',
				dispatchProgress: '{pools}/6 Pools gesetzt · {ranked} im Ranking · Modus {mode}',
				poolEconomyTitle: 'Leicht · economy',
				poolEconomyDesc: 'Leichte Massen- und geringkomplexe Aufgaben',
				poolMechanicalTitle: 'Mechanisch · mechanical',
				poolMechanicalDesc: 'Mechanische Umschreibungen und Vorlagen-Operationen',
				poolMainTitle: 'Standard · main',
				poolMainDesc: 'Routiniertes Codieren und Alltagsaufgaben',
				poolHardTitle: 'Schwer · hard',
				poolHardDesc: 'Schweres Reasoning und große Refactorings',
				poolVisionTitle: 'Multimodal · vision',
				poolVisionDesc: 'Multimodale (Bild-)Arbeit',
				poolReviewTitle: 'Review · review',
				poolReviewDesc: 'Nur-Lese-Review und unabhängige Prüfung',
				poolSelectAll: 'Alle auswählen',
				poolClear: 'Leeren',
				poolEmpty: 'Keine Kandidatenmodelle',
				poolManualLabel: 'Manuelle Reihenfolge',
				poolManualHelp: 'Ein: Der Versand folgt der gelisteten Reihenfolge (oben = erste Wahl); aus: Lanes werden automatisch nach Fähigkeit sortiert.',
				poolManualSelected: 'Ausgewählt · Dispatch-Priorität',
				poolManualAddable: 'Modelle hinzufügen',
				poolMoveTop: 'Ganz nach oben',
				poolMoveUp: 'Nach oben',
				poolMoveDown: 'Nach unten',
				poolRemoveOne: 'Entfernen',
				poolEffortFollow: 'Lane folgen',
				poolEffortLabel: 'Aufwand',
				poolEffortHelp: 'Fixiert den Reasoning-Aufwand dieses Modells; überschreibt beim Dispatch den Lane-Standard',
				catalogLoading: 'Modellkatalog wird geladen…',
				catalogLoadFailed: 'Der Modellkatalog konnte nicht geladen werden.',
				catalogRetry: 'Erneut versuchen',
				catalogPartial: 'Einige Modell-Provider konnten nicht geladen werden; gespeicherte Auswahl bleibt entfernbar.',
				catalogEmpty: 'Aktuell bewirbt kein Modell-Provider ein Modell.',
				catalogUnavailableGroup: 'Gespeichert, aber derzeit nicht verfügbar',
				catalogUnavailable: 'derzeit nicht verfügbar',
				unauthorizedBadge: 'für expliziten Subagent-Dispatch in DSH-Einstellungen (Subagents: Modellauswahl) nicht autorisiert',
				unauthorizedHint: 'Mit ⚠ markierte Modelle sind in DSH-Einstellungen → Subagents → Modellauswahl nicht autorisiert; Agenten, die sie explizit nennen, werden abgelehnt — autorisieren Sie sie in den DSH-Einstellungen oder lassen Sie Agenten implizit delegieren.',
				rankTitle: 'Fähigkeits-Ranking',
				rankDescription: 'Nummeriert, stärkstes zuerst; jeder Eintrag kann ein S/A/B/C-Tier verankern. Die Liste ist Pool-Auswahl ∪ gespeichertes Ranking; jede Änderung speichert die angezeigte Reihenfolge.',
				rankEmpty: 'Wählen Sie oben Modelle in den Pools; die Ranking-Liste erscheint automatisch.',
				rankTier: 'Tier',
				rankTierNone: '—',
				rankMoveUp: 'Nach oben',
				rankMoveDown: 'Nach unten',
				rankRemove: 'Aus dem Ranking entfernen',
				enforceLabel: 'Durchsetzung',
				enforceOff: 'Aus',
				enforceAdvice: 'Empfehlung',
				enforceEnforce: 'Erzwungen',
				enforceHelpOff: 'Es wird keine Pool-Leitlinie in Delegationen eingespeist.',
				enforceHelpAdvice: 'Pool-Leitlinien werden als Empfehlung eingespeist; Modelle dürfen abweichen.',
				enforceHelpEnforce: 'Pool-Leitlinien werden als harte Einschränkung eingespeist; Abweichungen werden abgelehnt.',
				wmSectionTitle: 'Kontext-Wasserstand',
				wmSectionDescription: 'Abgestuftes Verhalten nach Token-Nutzung: Empfehlung, gedeckelte Lesevorgänge und Abschluss, automatische Übergabe.',
				wmSoftLabel: 'Weicher Wasserstand (soft)',
				wmSoftHelp: 'Danach erscheint ein Banner, und Delegieren bzw. Kontext aufräumen wird empfohlen.',
				wmHardLabel: 'Harter Wasserstand (hard)',
				wmHardHelp: 'Danach strafft sich das Lese-Budget, und ein Abschluss wird empfohlen.',
				wmForceLabel: 'Erzwungener Wasserstand (force)',
				wmForceHelp: 'Danach Übergabedokument schreiben und komprimieren (automatisch möglich).',
				wmReadBudgetLabel: 'Lese-Budget',
				wmReadBudgetHelp: 'Token-Budget pro Lesevorgang; jede Runde ist auf das Doppelte gedeckelt.',
				wmFoldReadCapLabel: 'Lese-Limit pro Lesevorgang im Trim-Modus',
				wmFoldReadCapHelp: 'Obergrenze in Tokens für ein einzelnes read/glob/grep-Ergebnis, solange Kontext-Trimmen aktiv ist: Ein überschreitendes Ergebnis behält seinen Anfang und nennt, wie in derselben Runde weitergelesen wird (nächster offset und limit oder eine engere Abfrage); nichts wird abgelehnt. Standard 8000.',
				wmNumberInvalid: 'Geben Sie eine ganze Zahl von mindestens {min} ein.',
				wmNumberInvalidMax: 'Geben Sie eine Zahl zwischen {min} und {max} ein.',
				wmOrderInvalid: 'Die drei Stufen müssen strikt aufsteigen: soft < hard < force.',
				wmDenyModeLabel: 'Verhalten der Hard-Stufe',
				wmNoFoldTiersLabel: 'Stufen ohne Folding',
				wmNoFoldTiersDerive: 'Aus den Werten oben ableiten',
				wmNoFoldTiersInherit: 'Werte oben unverändert übernehmen',
				wmNoFoldTiersHelpDerive:
					'Solange kein Folding aktiv ist: Force = 90% von wmForceTokens; Hard = 90% von wmHardTokens, nie über der abgeleiteten Force-Stufe; Soft = der kleinere Wert aus wmSoftTokens und Sitzungsstart + 20k. Stufen rücken nur nach vorn, nie nach hinten.',
				wmNoFoldTiersHelpInherit: 'Solange kein Folding aktiv ist, verwenden die drei Stufen die Werte oben unverändert.',
				wmDenyModeCap: 'Deckeln und warnen',
				wmDenyModeDeny: 'Direkt ablehnen',
				wmDenyModeHelpCap: 'Über-Budget-Aufrufe laufen durch, aber eine Warnung wird protokolliert.',
				wmDenyModeHelpDeny: 'Über-Budget-Aufrufe werden direkt abgelehnt.',
				wmAutoHandoverLabel: 'Automatische Übergabe',
				wmAutoHandoverHelp: 'Beim erzwungenen Wasserstand automatisch Übergabedokument schreiben und komprimieren.',
				wmSubagentTitle: 'Subagents',
				wmSubagentCapLabel: 'Kontext-Deckel für Subagents',
				wmSubagentCapHelp: 'Subagents dürfen die eigene erzwungene Schwelle unten nutzen; aus = vollständig den drei Stufen oben folgen.',
				wmSubagentForceLabel: 'Erzwungene Schwelle für Subagents',
				wmSubagentForceHelp: 'Überschreibt nur die Force-Stufe der Subagents (soft/hard teilen sich mit der Haupt-Session); 0 folgt dem erzwungenen Wasserstand oben.',
				wmSubagentWindowRatioLabel: 'Subagent-Fensterquote',
				wmSubagentWindowRatioHelp:
					'Skaliert die Stufen auf das eigene Modellfenster des Subagenten: force = min(statische Stufe, Fenster × Quote); soft/hard schrumpfen im selben Faktor. Verengt nur, lockert nie.',
				wmSubagentFollowForce: 'Der Force-Stufe folgen (0)',
				wmCommands: 'Befehle: /ctx-pause pausiert Wasserstand-Aktionen · /ctx-resume setzt sie fort · /ctx-handover schreibt das Übergabedokument jetzt und komprimiert sofort.',
				trimEffortRecommended: 'Automatisch (Modell-Empfehlung)',
				trimSideModelLabel: 'Zusammenfassungsmodell',
				trimSideModelHelp: 'Modellroute für Zusammenfassungen. Standardmäßig folgt sie dem Sitzungsmodell, übernimmt aber nicht dessen Denkstufe. Leiter-Destillationen verwenden dieselbe Route. Ohne manuelle Vorgabe wird anhand der Modellmetadaten die niedrigste aktivierte Denkstufe gewählt; bei Modellen mit reinem Ein/Aus-Schalter wird off gewählt. Bei fehlender Unterstützung oder Metadaten wird keine Denkstufe gesendet und der Modellstandard verwendet.',
				trimFollowSession: 'Sitzungsmodell folgen',
				trimFoldFallbackModelLabel: 'Fallback-Modell für Faltungen',
				trimFoldFallbackModelHelp: 'Wenn der Zusammenfassungsaufruf fehlschlägt, wird mit diesem Modell erneut versucht; schlägt auch das fehl, wird ein Druck-Fold mechanisch ausgeführt. Die Denkstufe kann unabhängig festgelegt werden; ohne Angabe greift die Modellempfehlung. Möglichst ein Modell ohne Cooldown-, Risiko- oder Parallelitätsbeschränkungen wählen und nicht dasselbe Konto wie die Hauptsitzung verwenden. Leer = kein Fallback.',
				trimFallbackUnset: 'Nicht festgelegt (bei Fehler direkt mechanisch falten)',
				trimSectionTitle: 'Kontext-Trim',
				tabGeneral: 'Allgemein',
				saveConflictTabs: 'Einstellungen wurden anders geändert – verwerfe zuerst die ungespeicherten Änderungen aller Tabs',
				tabInstructions: 'Anweisungen',
				tabMcp: 'MCP',
				mcpDescription: 'Server des eingebauten DSH-MCP-Managers konfigurieren. Dieser Tab wird eigenständig gespeichert und wirkt sofort ohne Neustart; das Speichern anderer Tabs berührt diese Server nie.',
				tabSkills: 'Skills',
				skillsDescription: 'Die Skills der nativen Skill-Verzeichnisse (`.dsh/skills`, `.agents/skills`, `~/.dsh/skills`, `~/.agents/skills`), direkt von der Platte gelesen – ein überall hinzugefügter Skill erscheint sofort – dazu die, die die globale Skill-Registry auflöst; alle automatisch gefunden. Das Kontrollkästchen schaltet einen Skill sofort um; eingebaute dsh-switchman-Skills lassen sich abschalten, aber nie löschen; unten erstellen Sie eigene Skills und bearbeiten oder löschen sie in den Details. Jede Aktion speichert für sich und greift sofort.',
				skillsInventoryTitle: 'Vorhandene Skills',
				skillsInventoryHelp: 'Name anklicken für Details; das Kontrollkästchen schaltet um, die Schaltflächen bearbeiten oder löschen.',
				skillsInventoryEmpty: 'Keine Skills gefunden.',
				skillsRescan: 'Neu einlesen',
				skillsRescanning: 'Einlesen…',
				skillsRescanOk: 'Einlesen abgeschlossen: {count} Skills',
				skillsBuiltinMark: 'switchman-intern',
				skillsOriginBuiltin: 'eingebaut',
				skillsOriginRegistry: 'switchman-Registry',
				skillsOriginProjectDsh: 'Projekt .dsh/skills',
				skillsOriginProjectAgents: 'Projekt .agents/skills',
				skillsOriginCustom: 'eigenes Verzeichnis',
				skillsOriginUserDsh: 'Benutzer ~/.dsh/skills',
				skillsOriginUserAgents: 'Benutzer ~/.agents/skills',
				skillsOriginPlugin: 'Plugin',
				skillsStateOn: 'an',
				skillsStateOff: 'aus',
				skillsStateLabel: '{name} aktivieren',
				skillsLockedPlugin: 'Von einem Plugin oder Preset geliefert; dort umschalten.',
				skillsLockedReadonly: 'Schreibgeschützter Ort (Paket, App-Bundle oder .system); hier nicht änderbar.',
				skillsShadowed: 'Von einem näheren Skill gleichen Namens in diesem Workspace überdeckt.',
				skillsHandwritten: 'Die Schalter stehen von Hand in der SKILL.md; dieser Tab lässt sie unangetastet, bearbeite die Datei, um den Skill einzuschalten.',
				skillsBuiltinHint: 'Eingebaut: abschaltbar, aber nicht löschbar.',
				skillsProvider: 'Anbieter',
				skillsPath: 'Datei',
				skillsInvocation: 'Aufrufbar durch',
				skillsInvModel: 'Modell',
				skillsInvUser: 'Benutzer',
				skillsInvNone: 'niemanden (abgeschaltet)',
				skillsWhenToUse: 'Wann verwenden',
				skillsNoDescription: '(keine Beschreibung)',
				skillsNoContent: '(kein Text)',
				skillsEdit: 'Bearbeiten',
				skillsRemove: 'Löschen',
				skillsConfirmDelete: 'Löschen bestätigen',
				skillsNewTitle: 'Neuer Skill',
				skillsFieldName: 'Name',
				skillsFieldNameHelp: 'Kleinbuchstaben, Ziffern und einfache Bindestriche, z. B. my-skill; gespeichert unter ~/.dsh/skills/<name>/SKILL.md und nach dem Erzeugen oben gelistet.',
				skillsFieldDescription: 'Beschreibung',
				skillsFieldContent: 'Text (Markdown)',
				skillsFieldContentHelp: 'Der Textkörper der SKILL.md; das Formular pflegt name und description im Frontmatter und lässt alle anderen Schlüssel unverändert.',
				skillsCreate: 'Erstellen',
				skillsCreating: 'Erstellen…',
				skillsSave: 'Speichern',
				skillsSaving: 'Speichern…',
				skillsCancel: 'Abbrechen',
				skillsNoticeCreated: 'Skill „{name}“ erstellt.',
				skillsNoticeSaved: 'Skill „{name}“ gespeichert.',
				skillsNoticeDeleted: 'Skill „{name}“ gelöscht.',
				skillsToggleUnenforced: 'Die Registry hat das Umschalten noch nicht übernommen; es greift in Kürze.',
				skillsErrNameRequired: 'Geben Sie einen Skill-Namen ein.',
				skillsErrNetwork: 'Der dsh-switchman-Host ist nicht erreichbar.',
				skillsLoading: 'Wird geladen…',
				skillsUnavailable: 'Der Skill-Dienst ist nicht verfügbar.',
				mcpLoading: 'Wird geladen…',
				mcpLoadFailed: 'Die MCP-Konfiguration konnte nicht geladen werden',
				mcpErrNetwork: 'Keine Verbindung zum Host; prüfe, ob DSH noch läuft.',
				mcpRetry: 'Erneut versuchen',
				mcpUnavailable: 'Der MCP-Manager ist nicht verfügbar',
				mcpEmpty: 'Noch keine MCP-Server konfiguriert.',
				mcpName: 'Servername',
				mcpTransport: 'Transport',
				mcpAdd: 'Hinzufügen',
				mcpErrName: 'Der Name muss aus 1–32 Buchstaben, Ziffern, Unterstrichen oder Bindestrichen bestehen',
				mcpErrExists: 'Dieser Name existiert bereits',
				mcpProbe: 'Testen',
				mcpProbing: 'Wird getestet…',
				mcpRestart: 'Neu starten',
				mcpRestarted: 'neu gestartet',
				mcpRemove: 'Entfernen',
				mcpCommand: 'Befehl',
				mcpCommandHelp: 'Das Programm (ein Name auf dem PATH genügt); ${credential:REF}-Vorlagen werden aufgelöst',
				mcpArgs: 'Argumente',
				mcpArgsHelp: 'Durch Leerzeichen getrennt; Anführungszeichen gruppieren',
				mcpEnv: 'Umgebungsvariablen',
				mcpEnvHelp: 'Ein KEY=VALUE pro Zeile; ${credential:REF} unterstützt',
				mcpCwd: 'Arbeitsverzeichnis',
				mcpUrl: 'URL',
				mcpUrlHelp: 'Ein http://- oder https://-Endpunkt',
				mcpHeaders: 'Header',
				mcpHeadersHelp: 'Ein KEY=VALUE pro Zeile',
				mcpAdvanced: 'Erweitert',
				mcpStartupTimeout: 'Start-Timeout (ms)',
				mcpToolCallTimeout: 'Timeout für Tool-Aufrufe (ms, leer = Standardwert)',
				mcpToolLoading: 'Tool-Laden',
				mcpProbeFail: 'Test fehlgeschlagen',
				mcpProbeOk: 'Test bestanden: {count} Tools in {ms} ms',
				mcpProbeTruncated: '(Tool-Liste gekürzt)',
				mcpErrCommand: 'Befehl eingeben',
				mcpErrUrl: 'URL eingeben',
				mcpErrUrlInvalid: 'Die URL muss mit http:// oder https:// beginnen',
				mcpErrTimeout: 'Ein Timeout muss eine positive ganze Zahl sein',
				mcpErrArgs: 'Ein Argument hat ein nicht geschlossenes Anführungszeichen',
				mcpErrLines: 'Jede Zeile muss KEY=VALUE sein',
				mcpStatusNotSaved: 'nicht gespeichert',
				mcpStatusConnected: 'verbunden',
				mcpStatusConnecting: 'verbindet',
				mcpStatusReconnecting: 'verbindet erneut',
				mcpStatusCredentials: 'wartet auf Zugangsdaten',
				mcpStatusAuthorization: 'wartet auf Autorisierung',
				mcpStatusFailed: 'fehlgeschlagen',
				mcpStatusDisabled: 'deaktiviert',
				mcpStatusClosed: 'nicht verbunden',
				mcpTools: '{count} Tools',
				mcpConflict: 'Die Konfiguration wurde anderswo geändert; die aktuelle Fassung ist geladen, prüfen und erneut speichern',
				mcpSaved: 'Gespeichert',
				mcpAddTitle: 'Einen MCP-Server hinzufügen',
				mcpAddHelp: 'Einen neuen Server hier ausfüllen und testen; nach dem Speichern wandert er in die Liste oben und wird von da an dort bearbeitet.',
				mcpInventoryTitle: 'Server in diesem Profil',
				mcpInventoryHelp: 'Jeder MCP-Server, den dieses Profil deklariert: Manager-Konfiguration, Server-Zeilen und Plugin-Registrierungen. Jede Änderung hier wird sofort mit ihrem eigenen Speichern wirksam; ein von einem Plugin registrierter Server kann hier getestet und neu gestartet, aber nur in der Konfiguration dieses Plugins verwaltet werden.',
				mcpInventoryEmpty: 'Dieses Profil deklariert keinen MCP-Server.',
				mcpRescan: 'Neu einlesen',
				mcpRescanning: 'Einlesen…',
				mcpRescanOk: 'Einlesen abgeschlossen: {count} Server',
				mcpMarkOk: 'In Ordnung',
				mcpMarkAlert: 'Braucht Aufmerksamkeit',
				mcpSourceConfig: 'Konfiguration',
				mcpSourceRow: 'Server-Zeile',
				mcpSourcePlugin: 'Plugin',
				mcpEdit: 'Bearbeiten',
				mcpCancel: 'Abbrechen',
				mcpConfirmDelete: 'Löschen?',
				mcpEntryConflict: '{name} wurde seit dem Einlesen geändert; die Liste zeigt den aktuellen Eintrag – prüfen und wiederholen.',
				mcpPluginHint: 'Von einem Plugin registriert: den Eintrag in der Konfiguration dieses Plugins verwalten.',
				mcpRowHint: 'Eine Server-Zeile: über das Feld „disabled“ der Zeile abschalten; hier oder im Profil bearbeiten.',
				tabDispatch: 'Dispatch',
				tabIntent: 'Intent',
				tabConstraints: 'Constraints',
				tabWatermark: 'Wasserstand',
				tabTrim: 'Trim',
				tabTeams: 'Agent-Teams',
				tabMemory: 'Speicher',
				tabProjects: 'Projektordner',
				projectFoldersLabel: 'Projektordner aktivieren',
				projectFoldersHelp: 'Verknüpfen Sie verwandte Verzeichnisse (Frontend, Backend, Mobile …) mit jedem Workspace: Das Modell sieht sie in jeder Sitzung mit ihrer Zugriffsstufe (schreibgeschützt / bearbeitbar). Aus = nichts wird injiziert oder gewährt; die Einstellungen unten bleiben erhalten.',
				projectFoldersOffNote: 'Die Funktion ist aus: Die Einstellungen unten bleiben erhalten, haben aber keine Wirkung.',
				projectFoldersEmpty: 'Noch kein Workspace.',
				projectFoldersNone: 'Noch keine verknüpften Ordner.',
				projectFoldersLoading: 'Wird geladen …',
				projectFoldersUnavailable: 'Projektordner sind auf diesem Host nicht verfügbar.',

				projectFoldersRetry: 'Erneut versuchen',
				projectFoldersConflict: 'Das Projekt wurde anderswo geändert; neu geladen, bitte erneut versuchen.',
				projectFoldersPickFailed: 'Die Verzeichnisauswahl ist nicht verfügbar.',
				projectFoldersWriteFailed: 'Das Schreiben ist fehlgeschlagen.',
				projectFolderAdd: 'Ordner hinzufügen',
				projectFolderPicking: 'Verzeichnis wählen …',
				projectFolderRemove: 'Entfernen',
				projectFolderLevel: 'Zugriffsstufe',
				projectLevelReadOnly: 'Schreibgeschützt',
				projectLevelEditable: 'Bearbeitbar',
				projectFolderNative: 'Über DSHs eigene Projekteinstellungen hinzugefügt',
				projectFolderMain: 'Hauptverzeichnis',
				projectChip: 'Projektordner',
				memorySectionTitle: 'Speicher',
				memoryEnabledLabel: 'Speicher aktivieren',
				memoryEnabledHelp:
					'Wenn aktiviert, wird in jedem Schritt ein Index der Gedächtniseinträge des aktuellen Projekts und des globalen Bereichs (Name + einzeilige Beschreibung) in den Kontext injiziert; das Modell liest oder speichert Volltexte bei Bedarf mit den sw_memory_*-Werkzeugen. Aus = nichts wird injiziert, keine Werkzeuge. Standardmäßig an.',
				memoryAgentWriteLabel: 'Agent darf Speicher schreiben',
				memoryAgentWriteHelp:
					'Wenn aktiviert, darf das Modell über sw_memory_save / sw_memory_forget Einträge anlegen, aktualisieren oder vergessen (höchstens 5 Speicherungen pro Sitzung; Inhalte, die nach einem Geheimnis aussehen, werden abgelehnt). Aus = für den Agenten schreibgeschützt; nur diese Seite kann bearbeiten.',
				memoryInjectMaxLabel: 'Obergrenze der Index-Injektion',
				memoryInjectMaxHelp:
					'Wie viele Indexzeilen (Projekt und global zusammen) pro Schritt injiziert werden dürfen. 0 = kein Index. Alles darüber wird durch eine einzelne Hinweiszeile ersetzt; das Modell kann sw_memory_list aufrufen.',
				memoryTypeUser: 'Benutzer',
				memoryTypeFeedback: 'Feedback',
				memoryTypeProject: 'Projekt',
				memoryTypeReference: 'Referenz',
				memoryTypeOther: 'Sonstiges',
				memoryErrNetwork: 'Der Speicher ist nicht erreichbar.',
				memoryEditHelp:
					'Beim Speichern bleibt die vorige Version im Verlauf. Wurde der Eintrag seit dem Lesen geändert, wird das Speichern verweigert: neu laden und erneut versuchen.',
				memoryBtnSave: 'Speichern',
				memoryBtnCancel: 'Abbrechen',
				memoryHistoryTitle: 'Verlauf',
				memoryHistoryEmpty: 'Keine früheren Versionen vorhanden.',
				memoryBtnUseVersion: 'Diese Version übernehmen',
				memorySaved: 'Gespeichert.',
				memoryManagerTitle: 'Speicherverwaltung',
				memoryManagerHelp:
					'Einträge eines Projekts ansehen, bearbeiten, ablegen oder vergessen. Abgelegte Einträge werden dem Modell injiziert; Einträge unter Noch abzulegen sind gespeichert, werden aber erst injiziert, wenn man sie ablegt oder eine spätere Sitzung einen davon erneut speichert; vergessene liegen im Papierkorb. Mehrere Einträge markieren, um sie auf einmal zu bearbeiten. Änderungen werden sofort gespeichert, nicht über die Seiten-Speichernleiste.',
				memoryProjectLabel: 'Projekt',
				memoryProjectGlobal: 'Global',
				memoryProjectInboxCount: '{count} abzulegen',
				memoryInboxAlert: 'Abzulegen: {count} Einträge in {projects} Projekt(en) — nur abgelegte Erinnerungen erreichen den Prompt',
				memoryInboxDot: '{count} Einträge abzulegen',
				memoryInboxHandle: 'Jetzt erledigen',
				memoryLanguageLabel: 'Sprache der Erinnerungen',
				memoryLanguageAuto: 'Das Modell entscheidet',
				memoryLanguageAutoOverride: 'Das Modell entscheidet (überschreibt die globale Einstellung)',
				memoryLanguageInherit: 'Der globalen Einstellung folgen',
				memoryLanguageSaved: 'Sprache der Erinnerungen gespeichert; gilt ab der nächsten Antwort',
				memoryLanguageHelp: 'Neue Erinnerungen werden in dieser Sprache geschrieben. Nicht gesetzt heißt: Das Modell entscheidet; die Einstellung eines Projekts geht der globalen vor.',
				memoryBtnRefresh: 'Aktualisieren',
				memoryTrashTitle: 'Papierkorb',
				memoryLoading: 'Speicher wird geladen…',
				memoryBtnUnpin: 'Lösen',
				memoryBtnPin: 'Anheften',
				memoryBtnEdit: 'Bearbeiten',
				memoryConfirmForget: 'Erneut klicken zum Vergessen',
				memoryBtnForget: 'Vergessen',
				memoryCreateTitle: 'Neuer Eintrag',
				memoryTargetLabel: 'Speichern in',
				memoryTargetProject: 'Bestimmtes Projekt',
				memoryNameLabel: 'Name',
				memoryNameHelp: 'kebab-case, eindeutig pro Projekt',
				memoryTypeLabel: 'Typ',
				memoryDescriptionLabel: 'Beschreibung (eine Zeile, erscheint im Index)',
				memoryBodyLabel: 'Text',
				memoryReasonLabel: 'Grund fürs Vergessen (optional)',
				memoryReasonPlaceholder: 'warum dieser Eintrag entfernt wird',
				memoryErrName: 'Zuerst einen Namen eingeben.',
				memoryErrExists: 'Ein Eintrag mit diesem Namen existiert bereits; öffnen und bearbeiten.',
				memoryBtnCreate: 'Anlegen',
				memoryForgotten: 'In den Papierkorb verschoben.',
				memoryTrashEmpty: 'Der Papierkorb ist leer.',
				memoryBtnRestore: 'Wiederherstellen',
				memoryRestored: 'Wiederhergestellt.',
				memoryConfirmPurge: 'Erneut klicken zum endgültigen Löschen',
				memoryBtnPurge: 'Endgültig löschen',
				memoryPurged: 'Endgültig gelöscht.',
				memoryTabFiled: 'Abgelegt',
				memoryBtnFile: 'Ablegen',
				memoryBtnUnfile: 'Ablegen aufheben',
				memoryBatchFile: 'Ausgewählte ablegen',
				memoryBatchUnfile: 'Ablegen für Ausgewählte aufheben',
				memoryFiled: 'Abgelegt.',
				memoryUnfiled: 'Ablegen aufgehoben.',
				memoryTabInbox: 'Noch abzulegen',
				memoryFiledEmpty: 'Noch keine abgelegten Einträge.',
				memoryInboxEmpty: 'Nichts mehr abzulegen.',
				memorySelectAll: 'Alle auswählen',
				memoryClearSelection: 'Auswahl aufheben',
				memorySelectRow: 'Diesen Eintrag auswählen',
				memoryBatchSelected: '{n} ausgewählt',
				memoryBatchPin: 'Auswahl anheften',
				memoryBatchUnpin: 'Auswahl lösen',
				memoryBatchForget: 'Auswahl vergessen',
				memoryConfirmBatchForget: 'Erneut klicken, um die Auswahl zu vergessen',
				memoryBatchRestore: 'Auswahl wiederherstellen',
				memoryBatchPurge: 'Auswahl endgültig löschen',
				memoryConfirmBatchPurge: 'Erneut klicken, um die Auswahl endgültig zu löschen',
				memoryBatchDone: '{n} erledigt.',
				memoryBatchFailed: '{n} fehlgeschlagen: ',
				tabUnsaved: 'Ungespeichert',
				tabsLabel: 'Einstellungsbereiche',
				savedUpToDate: 'Aktuell',
				trimModeLabel: 'Trim-Modus',
				trimModeHelp:
					'Wann der Verlauf im Leerlauf zu Zusammenfassungen gefaltet wird: off = nie, advisory = das Modell faltet selbst (der Motor hängt eine einmalige Erinnerung an den Systemprompt an), auto = automatisches Falten.',
				trimCriticalReliefLabel: 'Kritische Notfaltung',
				trimCriticalReliefHelp: 'Ein (Standard): Erreicht der Druck im Advisory-Modus die kritische Linie (trimAdvisoryCriticalPercent), faltet die Engine selbst einmal mechanisch (90 s Abklingzeit).',
			trimVerboseLogLabel: 'Debugmodus (ausführliches Protokoll)',
			trimVerboseLogHelp: 'Standardmäßig aus. Bei Aktivierung werden jeder Engine-Schritt, jede Gate-Prüfung und jeder Entscheidungspfad in die decisions.log geschrieben (Debug-Zeilen) zur Fehlerverfolgung; bei Deaktivierung bleiben nur die wichtigsten Entscheidungszeilen. Ausnahmen werden unabhängig von dieser Einstellung immer mit vollständigen Details protokolliert.',
		trimDockLabel: 'Falten {pressure}% (Linie {line}%)',
		trimDockTipDomain: 'Fold-Engine-Domäne: zuletzt bezahlter Prompt (max aus view/wire) über das effektive Fenster (inkl. Limit) — nicht die Projektion des Kontextmessers; beide beantworten verschiedene Fragen und sollen nicht konvergieren.',
		trimDockTipMass: 'bezahlt {mass} / Fenster {window} Token',
		trimDockTipMode: 'Modus: {mode} (advisory = das Modell faltet selbst; auto = die Engine faltet)',
		trimDockTipReady: 'Critical Relief bereit: an der Critical-Linie faltet die Engine einmal mechanisch',
		trimDockTipCooldown: 'Critical-Relief-Cooldown, noch {seconds}s',
				trimEnabledLabel: 'Auto-Trim aktivieren',
				trimEnabledHelp: 'Hauptschalter für die Kontext-Trim-Schicht.',
				trimGrowthLabel: 'Wachstumsschwelle (Token)',
				trimGrowthHelp:
					'Faltet, sobald die Ansicht seit dem letzten Falten um so viele Token gewachsen ist.',
				trimIncrementLabel: 'Zuwachsschwelle (Token)',
				trimIncrementHelp:
					'Minimale neue Token, die ein faltbarer Bereich abdecken muss.',
				trimPressureLabel: 'Druckschwelle (%)',
				trimPressureHelp:
					'Faltet, wenn die ausgehende Ansicht diesen Prozentanteil des Kontextfensters erreicht.',
				trimEmergencyLabel: 'Notfallschwelle (%)',
				trimEmergencyHelp:
					'Sofortiges mechanisches Falten bei diesem Prozentanteil des Fensters.',
				trimAdvisoryLabel: 'Advisory-Hinweisschwelle (%)',
				trimAdvisoryHelp: 'Nur im Advisory-Modus: Erreicht der Druck diesen Prozentsatz des Fensters, wird das Modell zum eigenen Falten angehalten.',
				trimAdvisoryCriticalLabel: 'Advisory-Kritischschwelle (%)',
				trimAdvisoryCriticalHelp: 'Nur im Advisory-Modus: Ab diesem Prozentsatz wird der Hinweis zu einem Falt-Befehl für diese Runde eskaliert.',
				trimWindowLabel: 'Fensterlimit (Token)',
				trimWindowHelp: 'Druck- und Notfallstufen rechnen mit min(Modellfenster, Limit); 0 = folgt wmForceTokens.',
				trimModeOff: 'Aus',
				trimModeAdvisory: 'Empfehlung',
				trimModeAuto: 'Auto',
				teamsSectionTitle: 'Agent-Teams',
				teamsSectionDescription: 'Wechselt die Dispatch-Form: Aus ist gewöhnlicher Subagent-Versand (die konservative Werks-Teamrichtlinie von DSH greift); an speist die Self-First-Orchestrierungsdoktrin ein und aktiviert Agent Teams.',
				teamsModeLabel: 'Agent-Teams-Modus',
				teamsModeHelp: 'Standardmäßig ein. Bei \u201eEin\u201c wird die Orchestrierungsdoktrin eingespeist und das DSH-Agent-Teams-Bundle aktiviert; die Doktrin ist self-first: Arbeit bleibt standardmäßig in dieser Sitzung (Lesen, Suchen, Bearbeiten, Prüfen) und wird nur aus Kontext-Hygiene oder für eine zweite Perspektive delegiert. Mit eingeschalteter Constraint-Erkennung wird ein festes Team nur bei ≥2 strukturellen Tags (parallele Teilaufgaben / Berechtigungsisolierung / fortlaufende Kollaboration) empfohlen, sonst bleiben Einzelsitzung + On-Demand-Skills der Standardweg; ohne Constraint-Erkennung greift für den Team-Trigger der bedingungslose Text. Die ⚠-Autorisierungs-Badges der Dispatch-Pools erscheinen nur in diesem Modus.',
				syncWhitelistLabel: 'Modell-Whitelist der Subagents synchronisieren',
				syncWhitelistHelp: 'Unabhängiger Schalter (kein Agent-Teams-Modus nötig): schreibt die Vereinigung der sechs Pools in die Autorisierungsliste von DSH „Einstellungen → Subagents → Modellauswahl“; dsh-switchman wird zur einzigen Quelle der Wahrheit.',
				whitelistSyncOk: '{count} Einträge synchronisiert ({time}).',
				whitelistSyncError: 'Synchronisierung fehlgeschlagen: {error}',
				whitelistSyncPending: 'Warte auf Synchronisierung…',
				whitelistSyncNote: 'Whitelist-Änderungen wirken sich nur auf später erstellte Sessions aus.',
				uiSectionTitle: 'Oberfläche',
				uiSectionDescription: 'Anzeigesprache der eigenen Oberfläche dieses Plugins (Badge, Panel, diese Einstellungsseite).',
				uiLocaleLabel: 'Sprache der Oberfläche',
				uiLocaleHelp: 'Auto folgt der App-Sprache von DeepSeek Harness; wählt man eine Sprache, wird die Oberfläche dieses Plugins darauf festgelegt.',
				uiLocaleAuto: 'Auto (DSH folgen)',
				intentSectionTitle: 'Intent-Routing',
				intentSectionDescription:
					'Bei Wahl des Pseudo-Modells „Auto“ routet ein kleines Klassifikatormodell jeden Zug anhand des Gesprächsverlaufs zum besten Kandidaten; mit Cache-Wiederverwendungsfenster und Konfidenzschwelle.',
				intentEnabledLabel: 'Intent-Routing aktivieren',
				intentEnabledHelp:
					'Hauptschalter; aus = die „Auto“-Auswahl geht ohne Klassifikatoraufruf direkt in die Fallback-Kette.',
				intentClassifierRouteLabel: 'Klassifikator-Modell',
				intentClassifierRouteHelp:
					'Route (Provider + Modell) des kleinen Klassifikationsmodells.',
				intentClassifierEffortLabel: 'Reasoning-Aufwand des Klassifikators',
				intentClassifierEffortHelp:
					'Optionaler fester Reasoning-Effort; hat Vorrang vor dem Adapter-Standard.',
				intentClassifierKindLabel: 'Klassifikator-Typ',
				intentClassifierKindHelp:
					'chat = Chat-Modell direkt aus dem LLM-Katalog; systemone = Entscheidung mit eigenem Endpunkt + Modell.',
				intentClassifierKindChat: 'Chat-Modell (LLM-Katalog)',
				intentClassifierKindSystemone: 'Entscheidung (eigener Endpunkt+Modell)',
				intentClassifierEndpointLabel: 'Entscheidungs-Endpunkt',
				intentClassifierEndpointHelp: 'Vollständige /v1/systemone-URL, die direkt aufgerufen wird, wenn der Klassifikator-Typ der Entscheidungs-Endpunkt ist (ohne LLM-Provider)',
				intentSystemoneModelLabel: 'Modell des Entscheidungsendpunkts',
				intentSystemoneModelHelp: 'Modelname, der an den Entscheidungsendpunkt gesendet wird (z. B. d3:4b-mxfp8); freier Text, kein Anbieter-Eintrag nötig',
				intentEndpointUnset: 'Nicht festgelegt',
				intentCandidatesLabel: 'Kandidaten',
				intentCandidatesHelp:
					'Modelle, zu denen geroutet werden darf; note ist eine Einzeilen-Fähigkeitsbeschreibung für den Klassifikator.',
				intentCandidatesEmpty:
					'Keine Kandidaten: Für das Routing ist mindestens 1 Kandidat nötig.',
				intentCandidatesAdd: 'Kandidat hinzufügen',
				intentCandidateRemove: 'Kandidat entfernen',
				intentCandidateEnable: 'Aktivieren',
				intentCandidateUnset: 'Aktiviert, aber ohne Modell — wird beim Routing übergangen; mit gewähltem Modell aktiv',
				intentCandidatePresetBadge: 'Preset',
				intentCandidateNotePlaceholder:
					'Einzeilen-Fähigkeitsbeschreibung (für den Klassifikator)',
				intentCacheTtlLabel: 'Cache-Fenster (Sekunden)',
				intentCacheTtlHelp:
					'Innerhalb des Fensters hält geringe Konfidenz das aktuelle Modell und schont den Anbieter-Prompt-Cache.',
				intentSwitchConfidenceLabel: 'Wechsel-Konfidenz (0–100)',
				intentSwitchConfidenceHelp:
					'Erst ab dieser Klassifikationskonfidenz darf das aktuelle Modell verlassen werden.',
				intentTimeoutLabel: 'Klassifikations-Timeout (ms)',
				intentTimeoutHelp:
					'Budget für den Klassifikatoraufruf; Timeout oder Fehler fällt zurück (fail-open).',
				intentHistoryMessagesLabel: 'Verlaufsnachrichten (1–20)',
				intentHistoryMessagesHelp:
					'Wie viele letzte Nachrichten dem Klassifikator übergeben werden.',
				intentHistoryMaxCharsLabel: 'Auszug-Zeichenbudget',
				intentContextWindowLabel: 'Kontextfenster',
				intentContextWindowHelp: 'Vom Auto-Pseudo-Modell deklariertes Kontextfenster (Token); steuert Verbrauchsanzeige und Kompressionsdruck. Liegt 0,8× des Fensters unter der Force-Schwelle, wird der effektive Wert automatisch angehoben, damit die sanfte Übergabe zuerst auslöst.',
				intentHistoryMaxCharsHelp:
					'Gesamtzeichengrenze des Gesprächsauszugs (200–20000).',
				intentFallbackRouteLabel: 'Fallback-Modell',
				intentFallbackRouteHelp:
					'Bei Klassifikationsfehler: zuletzt geroutet → Fallback → erster Kandidat; leer = erster Kandidat. Der Thinking-Aufwand kann optional festgelegt werden; andernfalls gilt der Modellstandard des Fallbacks.',
				intentRouteUnset: 'Nicht festgelegt',
				intentEffortFollow: 'Modellstandard',
				intentDockAuto: 'Auto',
				intentDockUnrouted: 'nicht geroutet',
				intentDockUsing: 'aktiv',
				intentDockDecided: 'entschieden',
				intentDockUnconfigured:
					'Intent-Routing ist nicht vollständig konfiguriert',
				intentDockCache: 'Cache-Fenster: noch {seconds}s',
				intentDockOverflowRisk: 'Kandidat {model}: Fenster {window}k liegt unter der Übergabelinie; nahe dem Limit kann es überlaufen.',
				intentDockTipCandidates: 'Kandidaten: {count}',
				intentDockTipOn: 'ein',
				intentDockTipOff: 'aus',
				intentModelLabelTrigger: 'Auto',
				intentModelLabelFull: 'Auto (Intent-Routing)',
				wmDynamicEnabledLabel: 'Dynamisches Watermark',
				wmDynamicEnabledHelp: 'Verlagert Watermark-Eingriffe auf Basis aktueller Samples nach vorn; aus = nur die statischen Stufen.',
				wmCacheAdaptiveLabel: 'Adaptives Cache-Fenster (P90)',
				wmCacheAdaptiveHelp: 'Bei Aktivierung (erfordert das dynamische Watermark oben) wird die das Kosten-Signal speisende Cache-TTL zum P90 der letzten Turn-Abstände, begrenzt auf einen Anbieter-Sicherheitskorridor von 60s–600s, mit Fallback auf feste 300s ohne ausreichende Samples; Ergebnisse gehen nur ins Host-Log, nie in die Modell-Injektion.',
				wmHandoffSplitLabel: 'Aufteilung des Übergabedokuments (min/full)',
				wmHandoffSplitHelp: 'Teilt das Übergabedokument in ein Pflicht-handoff_min (Ziel, Status, nächste Schritte, wichtige Dateien/Befehle, IDs laufender Subagents + Report-Pfade) und einen optionalen handoff_full-Anhang (Kostenprofil, Entscheidungsverlauf, offene Fragen) auf; das Überspringen blockiert die Übergabe nie. Aus = das bisherige Einzeldokument.',
				costProfileEnabledLabel: 'Gemessenes Kostenprofil vorausfüllen',
				costProfileEnabledHelp: 'Bei Aktivierung (erfordert die Übergabe-Aufteilung oben und aktiviertes Auto-Trim) wird der handoff_full-Anhang mit einem gemessenen Kostenprofil pro Sitzung vorausgefüllt (Turns, Tokens, Cache-Trefferquote, Top-Pool-/Modell-Anteile); nicht messbare Dimensionen werden in einer Zeile angegeben statt geschätzt. Standardmäßig an.',
				constraintsSectionTitle: 'Constraint-Erkennung & Skill-Anmerkungen',
				constraintsSectionDescription: 'P0-Advisory-Ebene (Refactoring-Leitfaden §4.1/§4.2): erkennt Constraints wie Kontextdruck oder Skill-Übereinstimmung und versieht mitgelieferte Skills mit Anmerkungen; injiziert nur eine sachliche Tag-Zeile und eine Annotationstabelle — das Dispatch-Verhalten bleibt unverändert.',
				constraintsEnabledLabel: 'Constraint-Injektion aktivieren',
				constraintsEnabledHelp: 'Bei Aktivierung kann pro Turn eine [SWITCHMAN:CONSTRAINTS]-Tag-Zeile und die Tabelle mit annotierten Skills injiziert werden; aus = jeder Injektionspunkt wird leer gerendert (null Byte, kein Diff).',
				skillRegistryDirLabel: 'Skill-Registry-Verzeichnis',
				skillRegistryDirHelp: 'Offene Skill-Registry (§5.2.2): ein Unterverzeichnis pro lokalem Skill (SKILL.md) unter diesem Pfad; relative Pfade werden relativ zum Sitzungsarbeitsverzeichnis aufgelöst, leer = <cwd>/.dsh-switchman/skills/.',
				poolFeedbackEnabledLabel: 'Pool-Feedback-Schleife',
				poolFeedbackEnabledHelp: 'Bei Aktivierung kann neben der Pool-Tabelle ein [SWITCHMAN:POOLS-FEEDBACK]-Block erscheinen: lane-weise Skill-Load-Stufen aus den pool_hint-Anmerkungen (never / few / often, keine absoluten Zählungen); Daten erfordern aktivierte Constraint-Injektion. Aus = der Injektionspunkt wird leer gerendert (kein Diff).',
				dispatchStatsEnabledLabel: 'Observability der Dispatch-Ergebnisse',
				dispatchStatsEnabledHelp: 'Bei Aktivierung zeichnet der Host jeden abgeschlossenen Subagent-Dispatch nach Pool×Modell×Skill auf (Erfolg/Fehlschlag, Latenz, Rework-Wiederholungen) für Poolstatistiken und späteres differenziertes Dispatching; Zählungen erreichen nur den Host-Logger und die Abfrage-APIs — nie eine Modell-Injektionsfläche. Aus = null Listener, null Schreibvorgänge.',
				poolDifferentiationEnabledLabel: 'Differenzierungshinweise pro Lane',
				poolDifferentiationEnabledHelp: 'Bei Aktivierung kann neben der Pool-Tabelle ein [SWITCHMAN:POOLS-DIFF]-Block erscheinen: lane-weise Richtungsangaben zum Denk-Aufwand (raise / steady) und Wechsel-Konfidenz-Labels (low / high), abgeleitet aus der Dispatch-Telemetrie (nur Richtungs-Labels, keine Zahlen); Lanes unter der Sampleschwelle werden weggelassen (= globale Standardwerte). Nur Hinweise — statische Effort-Pins und Watermark-Parameter bleiben unangetastet; Daten erfordern Dispatch-Observability. Aus = null Byte UND null Berechnung.',
				editFeedbackEnabledLabel: 'Korrektur-Feedback bei Edit-Fehlschlägen',
				editFeedbackEnabledHelp: 'Bei Aktivierung werden Fehlschläge von nativem edit / str_replace_editor (old_str nicht gefunden / mehrere Treffer) in in sich geschlossenes Korrektur-Feedback umgeschrieben: Auszüge pro Treffer mit dem exakten Text der Datei plus dem Retry-Rezept, damit das Modell den Retry ohne zusätzliche Lese-Runden korrigiert. Nur Diagnose — der tolerante Matcher schreibt nie auf die Festplatte; der Listener ist fail-open (interne Fehler reichen den ursprünglichen Fehler durch) und greift nur bei bereits fehlgeschlagenen Aufrufen. Aus = exakt das Verhalten vor dem Feature (nackte native Fehler).',
				wmDynamicTurnsExpectedLabel: 'Erwartete Turns',
				wmDynamicTurnsExpectedHelp: 'Turns bis zum Erreichen des Watermarks; steuert den dynamischen Vorlauf.',
				wmDynamicLookbackLabel: 'Rückblick-Samples',
				wmDynamicLookbackHelp: 'Letzte Samples (eins pro Modellaufruf), die in die Schätzung einfließen.',
				wmDynamicOutPerMLabel: 'Ausgabe ¥/M',
				wmDynamicOutPerMHelp: 'Preis pro einer Million Ausgabe-Tokens, in die Wachstumsschätzung eingerechnet.',
				wmDynamicAmortizationLabel: 'Amortisation',
				wmDynamicAmortizationHelp: 'Verteilungsfaktor für feste Overhead-Kosten wie Systemprompts; höher = konservativer.',
				trimLadderEnabledLabel: 'Stufenweise Faltung (T1/T2/T3)',
				trimLadderEnabledHelp: 'Destilliert angesammelte T1-Zusammenfassungen zu T2 und T2 zu T3 und hält lange Sessions flach.',
				trimBudgetEnabledLabel: 'Nach Budget komprimieren',
				trimBudgetEnabledHelp: 'Fügt zwischen Druck- und Wachstumsstufe eine zusätzliche Faltungsstufe mit dem absoluten Komprimierziel min(Pool-Ziel, aktuell × Verhältnis) hinzu; die Tiefe des Advisory-Nudge folgt demselben Verhältnis. Aus (oder unbrauchbare Eingaben) = fail-open, exakt das Verhalten vor dem Feature.',
				trimProtectTaskIntentLabel: 'Aufgabenabsicht schützen',
				trimProtectTaskIntentHelp: 'Bei Aktivierung (Standard) bleibt die erste User-Nachricht (Aufgabenabsicht) außerhalb des automatischen Faltungsbereichs. Ausschalten, um sie wie jeden anderen Inhalt falten zu lassen.',
				surfaceFoldLabel: 'Faltungen an die Sitzungsoberfläche übergeben',
				surfaceFoldHelp: 'Hängt Host-artige Replace-Ereignisse an, damit Faltungen auch bei eingefrorenen Dispatches die Leitung erreichen. Aktiviert lassen.',
				trimStateDirLabel: 'Ledger-Verzeichnis',
				trimStateDirHelp: 'Leer = das standardmäßige Trim-Statusverzeichnis pro Host.',
				trimProtectedTailLabel: 'Geschützter Endbereich (Nachrichten)',
				trimProtectedTailHelp: 'Die letzten N Nachrichten werden nie gefaltet.',
				trimMaxFoldsPerHourLabel: 'Maximale Faltungen pro Stunde',
				trimMaxFoldsPerHourHelp: 'Frequenzlimit für Side-Model-Faltungen (Notfall-Faltungen ausgenommen).',
				compressBudgetRatioLabel: 'Budget-Faltungsverhältnis (0.1–0.9)',
				compressBudgetRatioHelp: 'Falttiefe für die Budgetstufe und den Advisory-Nudge: Komprimierziel = aktuell × Verhältnis, mindestens der Pool-Budget. 0.5 lässt den Standard-Nudge-Text („unter ~50 %“) unverändert.',
				trimLadderT2TokensLabel: 'Stufen-T2-Masse (Token)',
				trimLadderT2TokensHelp: 'Destilliert T1-Zusammenfassungen zu einem T2, sobald ihre Gesamtmasse dies erreicht.',
				trimLadderT2MinBlocksLabel: 'Stufen-T2-Blöcke',
				trimLadderT2MinBlocksHelp: 'Minimale Anzahl aktiver T1-Blöcke, die eine T2-Destillation zusammenführt.',
				trimLadderT3TokensLabel: 'Stufen-T3-Masse (Token)',
				trimLadderT3TokensHelp: 'Verdichtet T2-Zusammenfassungen zu einem T3, sobald ihre Gesamtmasse dies erreicht.',
				trimLadderT3MinBlocksLabel: 'Stufen-T3-Blöcke',
				trimLadderT3MinBlocksHelp: 'Minimale Anzahl aktiver T2-Blöcke, die eine T3-Verdichtung zusammenführt.',
				trimAdvisoryRepeatLabel: 'Advisory-Erneut-Anheftungsintervall (ms)',
				trimAdvisoryRepeatHelp: 'Nur Advisory-Modus: Nachdem ein Nudge am Sitzungsende angeheftet wurde, wird er alle diese Millisekunden am neuen Ende neu angeheftet (kritischer Bereich halbiert ihn, Untergrenze 45 s). Standard 120000.',
			},
			es: {
				badge: 'Delegación autónoma',
				badgeTip: 'dsh-switchman: la doctrina de delegación self-first (trabajar en la sesión cuando sea posible, delegar solo cuando corresponde) se inyecta en tiempo de ejecución en todas las sesiones — no se modifica ningún preajuste integrado, incluidos los personalizados',
				handoverActive: 'Traspaso en curso',
				handoverPhaseBackup: 'escribiendo documento de traspaso',
				handoverPhaseCompacting: 'compactando contexto',
				handoverPhaseContinuation: 'despertando continuación',
				handoverActiveTip: 'Switchman está realizando el traspaso en segundo plano: escribe el documento de traspaso y compacta el contexto; la tarea continúa automáticamente al terminar. Es normal que la sesión quede quieta durante este intervalo.',
				visionHintNeedsPool: 'Este modelo no puede leer imágenes: añade modelos del grupo de visión en los ajustes de dsh-switchman y envía las imágenes con /vision.',
				visionHintUseVision: 'Este modelo no puede leer imágenes: envíalas con /vision (se enrutan automáticamente al grupo de visión).',
				visionAutoConverted: 'El envío directo de la imagen fue rechazado: se reenvía automáticamente vía /vision (lo lee el grupo de visión).',
				settingsTitle: 'dsh-switchman',
				panelLabel: 'Switchman',
				settingsDescription: 'Configura las preferencias de dsh-switchman.',
				langSectionTitle: 'Idioma',
				langSectionDescription: 'Controla el idioma de las respuestas de los agentes, los comentarios de código y los documentos redactados.',
				langScopeLabel: 'Ámbito del idioma',
				langScopeHelp: 'Dónde se guardan estas preferencias de idioma.',
				langScopeGlobal: 'Global (este perfil)',
				langScopeProject: 'Por proyecto (.switchman/lang.json)',
				langProjectNote: 'Modo por proyecto: cada proyecto lee su propio .switchman/lang.json; la respuesta del primer uso se guarda allí, y las sesiones preguntan hasta que exista. Los tres campos de abajo solo se aplican en modo global.',
				langConversationLabel: 'Idioma de conversación',
				langConversationHelp: 'El idioma en que los agentes responden y debaten; si no se fija, se te pregunta una vez en el primer uso y la elección se recuerda.',
				langCommentsLabel: 'Idioma de los comentarios',
				langCommentsHelp: 'El idioma en que los agentes escriben los comentarios de código.',
				langDocsLabel: 'Idioma de los documentos',
				langDocsHelp: 'El idioma en que los agentes redactan documentos.',
				followConversation: 'Seguir el idioma de la conversación',
				notSetAsk: 'Sin fijar (preguntar en el primer uso)',
				customLanguage: 'Personalizado…',
				customLanguagePlaceholder: 'Nombre de idioma o etiqueta BCP',
				customLanguageRequired: 'Introduce un idioma personalizado (1–48 caracteres).',
				currentValue: 'Actual: {value}',
				currentValueUnset: 'Actual: sin fijar',
				suggestedValue: 'Sugerido: {value}',
				save: 'Guardar',
				saving: 'Guardando…',
				discard: 'Descartar cambios',
				saveFailed: 'El despliegue no aceptó estos valores; se dejaron para que los corrijas.',
				saveConflict: 'Los ajustes cambiaron en otro lugar. Descarta tu borrador e inténtalo de nuevo.',
				formLoading: 'Cargando ajustes…',
				formUnavailable: 'Este plugin no está cargado, así que no puede configurarse ahora mismo.',
				formReadOnly: 'Este despliegue guarda los ajustes en modo de solo lectura.',
				dispatchSectionTitle: 'Grupos de despacho y ranking de modelos',
				dispatchSectionDescription: 'Agrupa modelos en seis grupos de despacho según la complejidad de la tarea y mantiene un ranking de capacidad; solo afecta a la delegación de dsh-switchman.',
				dispatchProgress: '{pools}/6 grupos definidos · {ranked} clasificados · modo {mode}',
				poolEconomyTitle: 'Económico · economy',
				poolEconomyDesc: 'Tareas por lotes ligeras y de baja complejidad',
				poolMechanicalTitle: 'Mecánico · mechanical',
				poolMechanicalDesc: 'Reescrituras mecánicas y operaciones con plantillas',
				poolMainTitle: 'Principal · main',
				poolMainDesc: 'Programación rutinaria y tareas cotidianas',
				poolHardTitle: 'Difícil · hard',
				poolHardDesc: 'Razonamiento difícil y refactorizaciones a gran escala',
				poolVisionTitle: 'Visión · vision',
				poolVisionDesc: 'Trabajo multimodal (imágenes)',
				poolReviewTitle: 'Revisión · review',
				poolReviewDesc: 'Revisión de solo lectura y verificación independiente',
				poolSelectAll: 'Seleccionar todo',
				poolClear: 'Limpiar',
				poolEmpty: 'No hay modelos candidatos',
				poolManualLabel: 'Orden manual',
				poolManualHelp: 'Activado, el despacho sigue el orden de la lista (el primero es la primera opción); desactivado, los carriles se ordenan automáticamente por capacidad.',
				poolManualSelected: 'Seleccionados · prioridad de despacho',
				poolManualAddable: 'Añadir modelos',
				poolMoveTop: 'Mover al principio',
				poolMoveUp: 'Subir',
				poolMoveDown: 'Bajar',
				poolRemoveOne: 'Quitar',
				poolEffortFollow: 'seguir carril',
				poolEffortLabel: 'esfuerzo',
				poolEffortHelp: 'Fija el esfuerzo de razonamiento de este modelo; prevalece sobre el valor del carril al despachar',
				catalogLoading: 'Cargando el catálogo de modelos…',
				catalogLoadFailed: 'No se pudo cargar el catálogo de modelos.',
				catalogRetry: 'Reintentar',
				catalogPartial: 'Algunos proveedores de modelos no se pudieron cargar; las elecciones guardadas siguen pudiendo quitarse.',
				catalogEmpty: 'Ningún proveedor de modelos ofrece modelos actualmente.',
				catalogUnavailableGroup: 'Guardados pero no disponibles ahora',
				catalogUnavailable: 'no disponible actualmente',
				unauthorizedBadge: 'sin autorización para despacho explícito de subagentes en Ajustes de DSH (subagentes: selección de modelos)',
				unauthorizedHint: 'Los modelos marcados con ⚠ no están autorizados en Ajustes de DSH → Subagentes → selección de modelos; los agentes que los nombren explícitamente serán rechazados — autorízalos en los Ajustes de DSH o deja que los agentes despachen de forma implícita.',
				rankTitle: 'Ranking de capacidad',
				rankDescription: 'Numerados del más fuerte al primero; cada entrada puede anclar un nivel S/A/B/C. La lista es la selección de grupos ∪ el ranking guardado; cualquier edición persiste el orden mostrado.',
				rankEmpty: 'Selecciona modelos en los grupos de arriba; la lista del ranking aparecerá automáticamente.',
				rankTier: 'Nivel',
				rankTierNone: '—',
				rankMoveUp: 'Subir',
				rankMoveDown: 'Bajar',
				rankRemove: 'Quitar del ranking',
				enforceLabel: 'Aplicación',
				enforceOff: 'Desactivado',
				enforceAdvice: 'Consejo',
				enforceEnforce: 'Obligatorio',
				enforceHelpOff: 'No se inyecta ninguna guía de grupos en las delegaciones.',
				enforceHelpAdvice: 'La guía de grupos se inyecta como consejo; los modelos pueden desviarse.',
				enforceHelpEnforce: 'La guía de grupos se inyecta como restricción estricta; las desviaciones se rechazan.',
				wmSectionTitle: 'Nivel de contexto',
				wmSectionDescription: 'Comportamiento por niveles según el uso de tokens: consejos, lecturas limitadas y cierre, traspaso automático.',
				wmSoftLabel: 'Nivel suave (soft)',
				wmSoftHelp: 'Al superarlo aparece un aviso y se recomienda delegar o ordenar el contexto.',
				wmHardLabel: 'Nivel duro (hard)',
				wmHardHelp: 'Al superarlo se ajusta el presupuesto de lectura y se recomienda cerrar el trabajo.',
				wmForceLabel: 'Nivel forzado (force)',
				wmForceHelp: 'Al superarlo, escribe el documento de traspaso y compacta (puede ser automático).',
				wmReadBudgetLabel: 'Presupuesto de lectura',
				wmReadBudgetHelp: 'Presupuesto de tokens por lectura; cada ronda se limita al doble.',
				wmFoldReadCapLabel: 'Límite de lectura por operación en modo de recorte',
				wmFoldReadCapHelp: 'Techo en tokens para un único resultado de read/glob/grep mientras el recorte de contexto está activo: un resultado que lo exceda conserva su principio e indica cómo seguir en el mismo turno (siguiente offset y limit, o una consulta más estrecha); no se rechaza nada. Por defecto 8000.',
				wmNumberInvalid: 'Introduce un número entero de {min} o más.',
				wmNumberInvalidMax: 'Introduzca un número entre {min} y {max}.',
				wmOrderInvalid: 'Los tres niveles deben ascender estrictamente: soft < hard < force.',
				wmDenyModeLabel: 'Comportamiento del nivel duro',
				wmNoFoldTiersLabel: 'Niveles sin plegado',
				wmNoFoldTiersDerive: 'Derivar de los valores de arriba',
				wmNoFoldTiersInherit: 'Usar sin cambios los valores de arriba',
				wmNoFoldTiersHelpDerive:
					'Mientras el plegado de contexto esté desactivado: force = el 90% de wmForceTokens; hard = el 90% de wmHardTokens, nunca por encima del force derivado; soft = el menor entre wmSoftTokens e inicio de sesión + 20k. Los niveles solo se adelantan, nunca se retrasan.',
				wmNoFoldTiersHelpInherit: 'Mientras el plegado de contexto esté desactivado, los tres niveles usan sin cambios los valores de arriba.',
				wmDenyModeCap: 'Limitar y avisar',
				wmDenyModeDeny: 'Rechazar directamente',
				wmDenyModeHelpCap: 'Las llamadas sobre el presupuesto pasan, pero se registra un aviso.',
				wmDenyModeHelpDeny: 'Las llamadas sobre el presupuesto se rechazan directamente.',
				wmAutoHandoverLabel: 'Traspaso automático',
				wmAutoHandoverHelp: 'En el nivel forzado, escribe el documento de traspaso y compacta automáticamente.',
				wmSubagentTitle: 'Subagentes',
				wmSubagentCapLabel: 'Tope de contexto de subagentes',
				wmSubagentCapHelp: 'Permite que los subagentes usen el umbral forzado propio de abajo; desactivado = seguir por completo los tres niveles de arriba.',
				wmSubagentForceLabel: 'Umbral forzado de subagentes',
				wmSubagentForceHelp: 'Solo sobrescribe el nivel forzado de los subagentes (soft/hard se comparten con la sesión principal); 0 sigue el nivel forzado de arriba.',
				wmSubagentWindowRatioLabel: 'Ratio de ventana del subagente',
				wmSubagentWindowRatioHelp:
					'Escala los niveles a la ventana del propio modelo del subagente: force = min(nivel estático, ventana × ratio); soft/hard se reducen por el mismo factor. Solo restringe, nunca amplía.',
				wmSubagentFollowForce: 'Seguir el nivel forzado (0)',
				wmCommands: 'Comandos: /ctx-pause suspende las acciones del nivel · /ctx-resume las reanuda · /ctx-handover escribe el documento y compacta ahora.',
				trimEffortRecommended: 'Automático (recomendación del modelo)',
				trimSideModelLabel: 'Modelo de resumen',
				trimSideModelHelp: 'Ruta del modelo para los resúmenes. De forma predeterminada sigue el modelo de la sesión, pero no hereda su nivel de razonamiento. Las destilaciones por niveles usan la misma ruta. Sin una selección manual, los metadatos del modelo determinan el nivel habilitado más bajo; si solo ofrece activar o desactivar el razonamiento, se elige off. Si no admite razonamiento o faltan metadatos, no se envía ningún nivel y se usa el valor predeterminado del modelo.',
				trimFollowSession: 'Seguir el modelo de la sesión',
				trimFoldFallbackModelLabel: 'Modelo de respaldo para el plegado',
				trimFoldFallbackModelHelp: 'Si falla la llamada al modelo de resumen, se reintenta con este modelo; si también falla, el plegado por presión pasa a ser mecánico. El nivel de razonamiento se puede fijar por separado; si se deja vacío, se aplica la recomendación de este modelo. Elige un modelo con margen en límites de enfriamiento, riesgo y concurrencia, y evita compartir cuenta con la sesión principal. Vacío = sin respaldo.',
				trimFallbackUnset: 'Sin configurar (si falla, pasar directamente al plegado mecánico)',
				trimSectionTitle: 'Recorte de contexto',
				tabGeneral: 'General',
				saveConflictTabs: 'La configuración cambió en otro lugar: descarta primero los cambios sin guardar de todas las pestañas',
				tabInstructions: 'Instrucciones',
				tabMcp: 'MCP',
				mcpDescription: 'Configura los servidores del gestor MCP integrado de DSH. Esta pestaña se guarda por su cuenta y se aplica de inmediato sin reiniciar; guardar otras pestañas nunca afecta a estos servidores.',
				tabSkills: 'Skills',
				skillsDescription: 'Las skills de los directorios nativos (`.dsh/skills`, `.agents/skills`, `~/.dsh/skills`, `~/.agents/skills`), leídas directamente del disco — una skill añadida en cualquier lugar aparece al instante — más las que resuelve el registro global; todo descubierto automáticamente. La casilla alterna una skill al instante; las skills integradas de dsh-switchman se pueden apagar pero nunca eliminar; cree las suyas abajo y edítelas o elimínelas desde los detalles. Cada acción se guarda por su cuenta y se aplica de inmediato.',
				skillsInventoryTitle: 'Skills existentes',
				skillsInventoryHelp: 'Haga clic en un nombre para ver los detalles; la casilla la activa o desactiva, los botones la editan o eliminan.',
				skillsInventoryEmpty: 'No se encontró ninguna skill.',
				skillsRescan: 'Volver a examinar',
				skillsRescanning: 'Examinando…',
				skillsRescanOk: 'Examen completado: {count} skills',
				skillsBuiltinMark: 'integrada de switchman',
				skillsOriginBuiltin: 'integrada',
				skillsOriginRegistry: 'registro de switchman',
				skillsOriginProjectDsh: 'proyecto .dsh/skills',
				skillsOriginProjectAgents: 'proyecto .agents/skills',
				skillsOriginCustom: 'directorio personalizado',
				skillsOriginUserDsh: 'usuario ~/.dsh/skills',
				skillsOriginUserAgents: 'usuario ~/.agents/skills',
				skillsOriginPlugin: 'plugin',
				skillsStateOn: 'activada',
				skillsStateOff: 'desactivada',
				skillsStateLabel: 'Activar {name}',
				skillsLockedPlugin: 'La proporciona un plugin o preset; alterne allí.',
				skillsLockedReadonly: 'Ubicación de solo lectura (un paquete, bundle de app o .system); no se puede cambiar aquí.',
				skillsShadowed: 'Oculta por una skill más cercana con el mismo nombre en este espacio de trabajo.',
				skillsHandwritten: 'Los interruptores están escritos a mano en SKILL.md; esta pestaña no los toca, edita el archivo para activar la skill.',
				skillsBuiltinHint: 'Integrada: se puede apagar, pero no eliminar.',
				skillsProvider: 'Proveedor',
				skillsPath: 'Archivo',
				skillsInvocation: 'Invocable por',
				skillsInvModel: 'modelo',
				skillsInvUser: 'usuario',
				skillsInvNone: 'nadie (desactivada)',
				skillsWhenToUse: 'Cuándo usar',
				skillsNoDescription: '(sin descripción)',
				skillsNoContent: '(sin cuerpo)',
				skillsEdit: 'Editar',
				skillsRemove: 'Eliminar',
				skillsConfirmDelete: 'Confirmar eliminación',
				skillsNewTitle: 'Nueva skill',
				skillsFieldName: 'Nombre',
				skillsFieldNameHelp: 'Letras minúsculas, dígitos y guiones sencillos, p. ej. my-skill; se guarda en ~/.dsh/skills/<nombre>/SKILL.md y aparece arriba al crearse.',
				skillsFieldDescription: 'Descripción',
				skillsFieldContent: 'Cuerpo (Markdown)',
				skillsFieldContentHelp: 'El cuerpo de SKILL.md; el formulario mantiene name y description del frontmatter y conserva las demás claves tal cual.',
				skillsCreate: 'Crear',
				skillsCreating: 'Creando…',
				skillsSave: 'Guardar',
				skillsSaving: 'Guardando…',
				skillsCancel: 'Cancelar',
				skillsNoticeCreated: 'Skill «{name}» creada.',
				skillsNoticeSaved: 'Skill «{name}» guardada.',
				skillsNoticeDeleted: 'Skill «{name}» eliminada.',
				skillsToggleUnenforced: 'El registro aún no ha aplicado el cambio; lo hará en un momento.',
				skillsErrNameRequired: 'Introduzca un nombre de skill.',
				skillsErrNetwork: 'No se puede contactar con el host de dsh-switchman.',
				skillsLoading: 'Cargando…',
				skillsUnavailable: 'El servicio de skills no está disponible.',
				mcpLoading: 'Cargando…',
				mcpLoadFailed: 'No se pudo cargar la configuración MCP',
				mcpErrNetwork: 'Sin conexión con el host; comprueba que DSH sigue en ejecución.',
				mcpRetry: 'Reintentar',
				mcpUnavailable: 'El gestor MCP no está disponible',
				mcpEmpty: 'Aún no hay servidores MCP configurados.',
				mcpName: 'Nombre del servidor',
				mcpTransport: 'Transporte',
				mcpAdd: 'Añadir',
				mcpErrName: 'El nombre debe tener 1–32 letras, dígitos, guiones bajos o guiones',
				mcpErrExists: 'Ese nombre ya existe',
				mcpProbe: 'Probar',
				mcpProbing: 'Probando…',
				mcpRestart: 'Reiniciar',
				mcpRestarted: 'reiniciado',
				mcpRemove: 'Quitar',
				mcpCommand: 'Comando',
				mcpCommandHelp: 'El ejecutable (vale un nombre del PATH); las plantillas ${credential:REF} se expanden',
				mcpArgs: 'Argumentos',
				mcpArgsHelp: 'Separados por espacios; las comillas agrupan',
				mcpEnv: 'Variables de entorno',
				mcpEnvHelp: 'Un KEY=VALUE por línea; admite ${credential:REF}',
				mcpCwd: 'Directorio de trabajo',
				mcpUrl: 'URL',
				mcpUrlHelp: 'Un punto de acceso http:// o https://',
				mcpHeaders: 'Cabeceras',
				mcpHeadersHelp: 'Un KEY=VALUE por línea',
				mcpAdvanced: 'Avanzado',
				mcpStartupTimeout: 'Tiempo de espera de inicio (ms)',
				mcpToolCallTimeout: 'Tiempo de espera de llamadas a herramientas (ms, vacío = valor por defecto)',
				mcpToolLoading: 'Carga de herramientas',
				mcpProbeFail: 'La prueba falló',
				mcpProbeOk: 'Prueba superada: {count} herramientas en {ms} ms',
				mcpProbeTruncated: '(lista de herramientas truncada)',
				mcpErrCommand: 'Introduce un comando',
				mcpErrUrl: 'Introduce una URL',
				mcpErrUrlInvalid: 'La URL debe empezar por http:// o https://',
				mcpErrTimeout: 'El tiempo de espera debe ser un entero positivo',
				mcpErrArgs: 'Un argumento tiene comillas sin cerrar',
				mcpErrLines: 'Cada línea debe tener el formato KEY=VALUE',
				mcpStatusNotSaved: 'sin guardar',
				mcpStatusConnected: 'conectado',
				mcpStatusConnecting: 'conectando',
				mcpStatusReconnecting: 'reconectando',
				mcpStatusCredentials: 'esperando credenciales',
				mcpStatusAuthorization: 'esperando autorización',
				mcpStatusFailed: 'fallido',
				mcpStatusDisabled: 'desactivado',
				mcpStatusClosed: 'sin conexión',
				mcpTools: '{count} herramientas',
				mcpConflict: 'La configuración cambió en otro lugar; se cargó la versión más reciente, revísala y vuelve a guardar',
				mcpSaved: 'Guardado',
				mcpAddTitle: 'Añadir un servidor MCP',
				mcpAddHelp: 'Rellena y prueba aquí un servidor nuevo; al guardarlo pasa a la lista de arriba, donde se edita a partir de entonces.',
				mcpInventoryTitle: 'Servidores de este perfil',
				mcpInventoryHelp: 'Cada servidor MCP que declara este perfil: configuración del gestor, filas de servidor y registros de plugins. Cada cambio aquí surte efecto al instante con su propio guardado; un servidor registrado por un plugin puede probarse y reiniciarse aquí, pero se gestiona donde se configura ese plugin.',
				mcpInventoryEmpty: 'Este perfil no declara ningún servidor MCP.',
				mcpRescan: 'Volver a examinar',
				mcpRescanning: 'Examinando de nuevo…',
				mcpRescanOk: 'Volver a examinar completado: {count} servidores',
				mcpMarkOk: 'En buen estado',
				mcpMarkAlert: 'Requiere atención',
				mcpSourceConfig: 'configuración',
				mcpSourceRow: 'fila de servidor',
				mcpSourcePlugin: 'plugin',
				mcpEdit: 'Editar',
				mcpCancel: 'Cancelar',
				mcpConfirmDelete: '¿Eliminar?',
				mcpEntryConflict: '{name} cambió tras mostrar la lista; la lista muestra la entrada actual: revísala y repite.',
				mcpPluginHint: 'Registrado por un plugin: gestiona la entrada donde se configura ese plugin.',
				mcpRowHint: 'Una fila de servidor: desactívala con el campo «disabled» de la fila; edítala aquí o en el perfil.',
				tabDispatch: 'Despacho',
				tabIntent: 'Intención',
				tabConstraints: 'Restricciones',
				tabWatermark: 'Nivel',
				tabTrim: 'Recorte',
				tabTeams: 'Equipos',
				tabMemory: 'Memoria',
				tabProjects: 'Carpetas del proyecto',
				projectFoldersLabel: 'Activar carpetas del proyecto',
				projectFoldersHelp: 'Asocia directorios relacionados (frontend, backend, móvil…) con cada espacio de trabajo: el modelo los ve en cada sesión con su nivel de acceso (solo lectura / editable). Desactivado = no se inyecta ni concede nada; la configuración de abajo se conserva.',
				projectFoldersOffNote: 'La función está desactivada: la configuración de abajo se conserva, pero no tiene efecto.',
				projectFoldersEmpty: 'Aún no hay espacios de trabajo.',
				projectFoldersNone: 'Aún no hay carpetas asociadas.',
				projectFoldersLoading: 'Cargando…',
				projectFoldersUnavailable: 'Las carpetas del proyecto no están disponibles en este host.',

				projectFoldersRetry: 'Reintentar',
				projectFoldersConflict: 'El proyecto cambió en otro lugar; se recargó, inténtalo de nuevo.',
				projectFoldersPickFailed: 'No se pudo abrir el selector de directorios.',
				projectFoldersWriteFailed: 'La escritura falló.',
				projectFolderAdd: 'Añadir carpeta',
				projectFolderPicking: 'Elige un directorio…',
				projectFolderRemove: 'Quitar',
				projectFolderLevel: 'Nivel de acceso',
				projectLevelReadOnly: 'Solo lectura',
				projectLevelEditable: 'Editable',
				projectFolderNative: 'Añadida desde la configuración de proyecto propia de DSH',
				projectFolderMain: 'Directorio principal',
				projectChip: 'Carpetas del proyecto',
				memorySectionTitle: 'Memoria',
				memoryEnabledLabel: 'Activar memoria',
				memoryEnabledHelp:
					'Cuando está activado, cada paso inyecta un índice de los recuerdos del proyecto actual y globales (nombre + descripción de una línea) en el contexto; el modelo lee o guarda el texto completo cuando lo necesita con las herramientas sw_memory_*. Desactivado = no se inyecta nada ni se registran herramientas. Activado por defecto.',
				memoryAgentWriteLabel: 'Permitir que el agente escriba en la memoria',
				memoryAgentWriteHelp:
					'Cuando está activado, el modelo puede crear, actualizar u olvidar recuerdos mediante sw_memory_save / sw_memory_forget (como máximo 5 guardados por sesión; el contenido que parece un secreto se rechaza). Desactivado = solo lectura para el agente; solo esta página puede editar.',
				memoryInjectMaxLabel: 'Límite de inyección del índice',
				memoryInjectMaxHelp:
					'Cuántas líneas de índice de recuerdos (proyecto y global juntos) pueden inyectarse por paso. 0 = no inyectar índice. Lo que supere el límite se sustituye por una única línea de aviso; el modelo puede llamar a sw_memory_list.',
				memoryTypeUser: 'Usuario',
				memoryTypeFeedback: 'Comentarios',
				memoryTypeProject: 'Proyecto',
				memoryTypeReference: 'Referencia',
				memoryTypeOther: 'Otros',
				memoryErrNetwork: 'No se puede acceder al almacén de memoria.',
				memoryEditHelp:
					'Al guardar, la versión anterior queda en el historial. Si la entrada cambió desde que se leyó, el guardado se rechaza: recarga y reintenta.',
				memoryBtnSave: 'Guardar',
				memoryBtnCancel: 'Cancelar',
				memoryHistoryTitle: 'Historial',
				memoryHistoryEmpty: 'No hay versiones anteriores conservadas.',
				memoryBtnUseVersion: 'Usar esta versión',
				memorySaved: 'Guardado.',
				memoryManagerTitle: 'Gestor de memoria',
				memoryManagerHelp:
					'Explora, edita, archiva u olvida los recuerdos de un proyecto. Los archivados se inyectan en el modelo; los de Por archivar están guardados pero no se inyectan hasta archivarlos o hasta que una sesión posterior guarde uno de nuevo; los olvidados están en la Papelera. Marca varios para tratarlos a la vez. Los cambios se guardan de inmediato, sin pasar por la barra de guardado de la página.',
				memoryProjectLabel: 'Proyecto',
				memoryProjectGlobal: 'Global',
				memoryProjectInboxCount: '{count} por archivar',
				memoryInboxAlert: 'Por archivar: {count} entradas en {projects} proyecto(s) — solo las memorias archivadas llegan al prompt',
				memoryInboxDot: '{count} entradas por archivar',
				memoryInboxHandle: 'Gestionar ahora',
				memoryLanguageLabel: 'Idioma de la memoria',
				memoryLanguageAuto: 'Lo decide el modelo',
				memoryLanguageAutoOverride: 'Lo decide el modelo (ignora el ajuste global)',
				memoryLanguageInherit: 'Seguir el ajuste global',
				memoryLanguageSaved: 'Idioma de la memoria guardado; se aplica a partir de la próxima respuesta',
				memoryLanguageHelp: 'Las memorias nuevas se escriben en este idioma. Sin ajuste lo decide el modelo; el ajuste de un proyecto prevalece sobre el global.',
				memoryBtnRefresh: 'Actualizar',
				memoryTrashTitle: 'Papelera',
				memoryLoading: 'Cargando recuerdos…',
				memoryBtnUnpin: 'Quitar fijador',
				memoryBtnPin: 'Fijar',
				memoryBtnEdit: 'Editar',
				memoryConfirmForget: 'Haz clic de nuevo para olvidar',
				memoryBtnForget: 'Olvidar',
				memoryCreateTitle: 'Nuevo recuerdo',
				memoryTargetLabel: 'Guardar en',
				memoryTargetProject: 'Proyecto específico',
				memoryNameLabel: 'Nombre',
				memoryNameHelp: 'kebab-case, único por proyecto',
				memoryTypeLabel: 'Tipo',
				memoryDescriptionLabel: 'Descripción (una línea, aparece en el índice)',
				memoryBodyLabel: 'Contenido',
				memoryReasonLabel: 'Motivo del olvido (opcional)',
				memoryReasonPlaceholder: 'por qué se descarta este recuerdo',
				memoryErrName: 'Introduce primero un nombre.',
				memoryErrExists: 'Ya existe un recuerdo con este nombre; ábrelo y edítalo.',
				memoryBtnCreate: 'Crear',
				memoryForgotten: 'Movido a la papelera.',
				memoryTrashEmpty: 'La papelera está vacía.',
				memoryBtnRestore: 'Restaurar',
				memoryRestored: 'Restaurado.',
				memoryConfirmPurge: 'Haz clic de nuevo para eliminar definitivamente',
				memoryBtnPurge: 'Eliminar definitivamente',
				memoryPurged: 'Eliminado definitivamente.',
				memoryTabFiled: 'Archivados',
				memoryBtnFile: 'Archivar',
				memoryBtnUnfile: 'Desarchivar',
				memoryBatchFile: 'Archivar seleccionados',
				memoryBatchUnfile: 'Desarchivar seleccionados',
				memoryFiled: 'Archivado.',
				memoryUnfiled: 'Desarchivado.',
				memoryTabInbox: 'Por archivar',
				memoryFiledEmpty: 'Aún no hay recuerdos archivados.',
				memoryInboxEmpty: 'No hay recuerdos pendientes de archivar.',
				memorySelectAll: 'Seleccionar todo',
				memoryClearSelection: 'Quitar selección',
				memorySelectRow: 'Seleccionar este recuerdo',
				memoryBatchSelected: '{n} seleccionados',
				memoryBatchPin: 'Fijar selección',
				memoryBatchUnpin: 'Quitar fijador a la selección',
				memoryBatchForget: 'Olvidar selección',
				memoryConfirmBatchForget: 'Haz clic de nuevo para olvidar la selección',
				memoryBatchRestore: 'Restaurar selección',
				memoryBatchPurge: 'Eliminar selección definitivamente',
				memoryConfirmBatchPurge: 'Haz clic de nuevo para eliminar la selección definitivamente',
				memoryBatchDone: '{n} procesados.',
				memoryBatchFailed: '{n} fallaron: ',
				tabUnsaved: 'Sin guardar',
				tabsLabel: 'Secciones de ajustes',
				savedUpToDate: 'Actualizado',
				trimModeLabel: 'Modo de recorte',
				trimModeHelp:
					'Cuándo plegar el historial en resúmenes en reposo: off = nunca, advisory = el modelo pliega por sí mismo (el motor añade un aviso puntual al system prompt), auto = plegado automático.',
				trimCriticalReliefLabel: 'Alivio crítico mecánico',
				trimCriticalReliefHelp: 'Activado (predeterminado): en modo advisory, al llegar a la línea crítica (trimAdvisoryCriticalPercent), el motor pliega mecánicamente una vez por sí mismo (enfriamiento de 90 s).',
			trimVerboseLogLabel: 'Modo de depuración (registro detallado)',
			trimVerboseLogHelp: 'Desactivado por defecto. Al activarlo, cada paso del motor, evaluación de compuerta y ruta de decisión se escribe en decisions.log (líneas debug) para rastrear problemas; al desactivarlo solo se guardan las líneas de decisión clave. Las excepciones siempre se registran con detalle completo, independientemente de esta opción.',
		trimDockLabel: 'plegar {pressure}% (línea {line}%)',
		trimDockTipDomain: 'Dominio del motor de plegado: último prompt pagado (máx de view/wire) sobre la ventana efectiva (límite incluido) — no la proyección del medidor de contexto; ambos responden preguntas distintas y no están hechos para converger.',
		trimDockTipMass: 'pagado {mass} / ventana {window} tokens',
		trimDockTipMode: 'modo: {mode} (advisory = el modelo pliega; auto = pliega el motor)',
		trimDockTipReady: 'alivio crítico listo: en la línea crítica el motor pliega una vez mecánicamente',
		trimDockTipCooldown: 'alivio crítico enfriando, faltan {seconds}s',
				trimEnabledLabel: 'Activar recorte automático',
				trimEnabledHelp:
					'Interruptor maestro de la capa de recorte de contexto.',
				trimGrowthLabel: 'Umbral de crecimiento (tokens)',
				trimGrowthHelp:
					'Pliega cuando la vista crezca esta cantidad de tokens desde el último plegado.',
				trimIncrementLabel: 'Umbral de incremento (tokens)',
				trimIncrementHelp:
					'Mínimo de tokens nuevos que debe cubrir un tramo plegable.',
				trimPressureLabel: 'Umbral de presión (%)',
				trimPressureHelp:
					'Pliega cuando la vista saliente alcanza este porcentaje de la ventana de contexto.',
				trimEmergencyLabel: 'Umbral de emergencia (%)',
				trimEmergencyHelp:
					'Plegado mecánico inmediato al alcanzar este porcentaje de la ventana.',
				trimAdvisoryLabel: 'Línea de aviso advisory (%)',
				trimAdvisoryHelp: 'Solo en modo advisory: al alcanzar este porcentaje de la ventana se incita al modelo a plegarse por sí mismo.',
				trimAdvisoryCriticalLabel: 'Línea crítica advisory (%)',
				trimAdvisoryCriticalHelp: 'Solo en modo advisory: a este porcentaje el aviso escala a una orden de plegado en este turno.',
				trimWindowLabel: 'Límite de ventana (tokens)',
				trimWindowHelp: 'Los niveles de presión y emergencia usan min(ventana del modelo, límite); 0 = sigue a wmForceTokens.',
				trimModeOff: 'Desactivado',
				trimModeAdvisory: 'Consejo',
				trimModeAuto: 'Auto',
				teamsSectionTitle: 'Equipos de agentes',
				teamsSectionDescription: 'Cambia la forma de despacho: desactivado es despacho simple de subagentes (aplica la política conservadora de fábrica de DSH); activado inyecta la doctrina de orquestación self-first y habilita Agent Teams.',
				teamsModeLabel: 'Modo de equipos de agentes',
				teamsModeHelp: 'Activado por defecto. Al activarlo, se inyecta la doctrina de orquestación y se habilita el paquete Agent Teams de DSH; la doctrina es self-first: el trabajo se queda por defecto en esta sesión (leer, buscar, editar, verificar) y solo se delega por higiene de contexto o para una segunda perspectiva. Con el reconocimiento de restricciones activado, un equipo residente solo se sugiere con ≥2 etiquetas estructurales (subtareas paralelas / aislamiento de permisos / colaboración sostenida); en caso contrario, sesión única + habilidades a demanda siguen siendo la vía predeterminada; con las restricciones desactivadas, el disparador del equipo residente vuelve a su texto incondicional. Las insignias ⚠ de autorización de los grupos de despacho solo se muestran en este modo.',
				syncWhitelistLabel: 'Sincronizar la lista blanca de modelos de subagentes',
				syncWhitelistHelp: 'Interruptor independiente (no requiere el modo de equipos): escribe la unión de los seis grupos en la lista de autorización de «Ajustes de DSH → Subagentes → selección de modelos»; dsh-switchman pasa a ser la única fuente de verdad.',
				whitelistSyncOk: '{count} entradas sincronizadas ({time}).',
				whitelistSyncError: 'Error de sincronización: {error}',
				whitelistSyncPending: 'Esperando la sincronización…',
				whitelistSyncNote: 'Los cambios de la lista blanca solo afectan a las sesiones creadas después.',
				uiSectionTitle: 'Interfaz',
				uiSectionDescription: 'Idioma de la interfaz propia de este plugin (insignia, panel, esta página de ajustes).',
				uiLocaleLabel: 'Idioma de la interfaz',
				uiLocaleHelp: 'Automático sigue el idioma de la app DeepSeek Harness; al elegir un idioma, la interfaz del plugin se fija en él.',
				uiLocaleAuto: 'Automático (seguir DSH)',
				intentSectionTitle: 'Enrutado por intención',
				intentSectionDescription:
					'Al elegir el pseudo-modelo «Auto», un clasificador pequeño dirige cada turno al mejor candidato según la conversación; con ventana de reutilización de caché y umbral de confianza.',
				intentEnabledLabel: 'Activar enrutado por intención',
				intentEnabledHelp:
					'Interruptor maestro; apagado = la selección «Auto» va directa a la cadena de reserva sin llamada al clasificador.',
				intentClassifierRouteLabel: 'Modelo clasificador',
				intentClassifierRouteHelp:
					'Ruta (provider + model) del modelo pequeño que clasifica cada turno.',
				intentClassifierEffortLabel: 'Esfuerzo de razonamiento del clasificador',
				intentClassifierEffortHelp:
					'Esfuerzo de razonamiento fijo opcional; prevalece sobre el valor por defecto del adaptador.',
				intentClassifierKindLabel: 'Tipo de clasificador',
				intentClassifierKindHelp:
					'chat = modelo de chat del catálogo LLM; systemone = tipo de decisión con endpoint + modelo propios.',
				intentClassifierKindChat: 'Modelo de chat (catálogo LLM)',
				intentClassifierKindSystemone: 'Decisión (endpoint+modelo propios)',
				intentClassifierEndpointLabel: 'Endpoint de decisión',
				intentClassifierEndpointHelp: 'URL /v1/systemone completa que se llama directamente cuando el tipo de clasificador es el endpoint de decisión (sin proveedor LLM)',
				intentSystemoneModelLabel: 'Modelo del endpoint de decisión',
				intentSystemoneModelHelp: 'Parámetro model que se envía al endpoint de decisión (p. ej. d3:4b-mxfp8); texto libre, no necesita estar en la lista de proveedores',
				intentEndpointUnset: 'Sin establecer',
				intentCandidatesLabel: 'Candidatos',
				intentCandidatesHelp:
					'Modelos a los que se puede enrutar; note es una descripción de capacidad en una línea que lee el clasificador.',
				intentCandidatesEmpty:
					'Sin candidatos: configure al menos 1 candidato para poder enrutar.',
				intentCandidatesAdd: 'Añadir candidato',
				intentCandidateRemove: 'Eliminar candidato',
				intentCandidateEnable: 'Activar',
				intentCandidateUnset: 'Activada pero sin modelo: excluida del enrutado; se activa al elegir un modelo',
				intentCandidatePresetBadge: 'Preset',
				intentCandidateNotePlaceholder:
					'descripción de capacidad en una línea (para el clasificador)',
				intentCacheTtlLabel: 'Ventana de reutilización de caché (segundos)',
				intentCacheTtlHelp:
					'Dentro de esta ventana una confianza baja mantiene el modelo actual y preserva la caché de prompt del proveedor.',
				intentSwitchConfidenceLabel: 'Confianza para cambiar (0–100)',
				intentSwitchConfidenceHelp:
					'Solo con esta confianza de clasificación se permite dejar el modelo actual.',
				intentTimeoutLabel: 'Tiempo máximo de clasificación (ms)',
				intentTimeoutHelp:
					'Presupuesto de la llamada al clasificador; tiempo agotado o fallo usa la reserva (fail-open).',
				intentHistoryMessagesLabel: 'Mensajes de historial (1–20)',
				intentHistoryMessagesHelp:
					'Cuántos mensajes recientes se entregan al clasificador.',
				intentHistoryMaxCharsLabel: 'Presupuesto de caracteres del extracto',
				intentContextWindowLabel: 'Ventana de contexto',
				intentContextWindowHelp: 'Ventana de contexto (tokens) declarada por el pseudo-modelo Auto; controla la visualización de uso y la presión de compactación. Si 0,8× la ventana queda por debajo del umbral force, el valor efectivo se eleva automáticamente para que el traspaso suave se dispare primero.',
				intentHistoryMaxCharsHelp:
					'Límite total de caracteres del extracto de conversación (200–20000).',
				intentFallbackRouteLabel: 'Modelo de reserva',
				intentFallbackRouteHelp:
					'Si falla la clasificación: último modelo enrutado → reserva → primer candidato; vacío = primer candidato. Puedes fijar opcionalmente el nivel de razonamiento; si no, se usa el valor predeterminado del modelo de reserva.',
				intentRouteUnset: 'Sin establecer',
				intentEffortFollow: 'predeterminado del modelo',
				intentDockAuto: 'Auto',
				intentDockUnrouted: 'sin enrutar',
				intentDockUsing: 'en uso',
				intentDockDecided: 'decidido',
				intentDockUnconfigured:
					'El enrutado por intención no está completamente configurado',
				intentDockCache: 'Ventana de caché: {seconds}s restantes',
				intentDockOverflowRisk: 'El candidato {model} tiene una ventana de {window}k por debajo de la línea de traspaso; puede desbordarse cerca del límite.',
				intentDockTipCandidates: 'candidatos: {count}',
				intentDockTipOn: 'sí',
				intentDockTipOff: 'no',
				intentModelLabelTrigger: 'Auto',
				intentModelLabelFull: 'Auto (enrutado por intención)',
				wmDynamicEnabledLabel: 'Watermark dinámico',
				wmDynamicEnabledHelp: 'Adelanta las intervenciones del watermark a partir de muestras recientes; desactivado = solo los niveles estáticos.',
				wmCacheAdaptiveLabel: 'Ventana de caché adaptativa (P90)',
				wmCacheAdaptiveHelp: 'Al activarlo (requiere el watermark dinámico de arriba), el TTL de caché que alimenta la señal de costo pasa a ser el P90 de los intervalos recientes entre turnos, limitado a un margen de seguridad del proveedor de 60s–600s, con fallback a 300s fijos sin muestras suficientes; los resultados van solo al log del host, nunca a la inyección al modelo.',
				wmHandoffSplitLabel: 'División del documento de entrega (min/full)',
				wmHandoffSplitHelp: 'Divide el documento de entrega en un handoff_min obligatorio (objetivo, estado, siguientes pasos, archivos/comandos clave, ids de subagentes vivos + rutas de informes) y un apéndice opcional handoff_full (perfil de costos, historial de decisiones, preguntas abiertas); omitirlo nunca bloquea la entrega. Desactivado = el documento único original.',
				costProfileEnabledLabel: 'Rellenar previamente el perfil de costos medido',
				costProfileEnabledHelp: 'Al activarlo (requiere la división de entrega de arriba y el auto-trim activado), el apéndice handoff_full se rellena previamente con un perfil de costos medido por sesión (turnos, tokens, proporción de aciertos de caché, proporciones principales de pool/modelo); las dimensiones que no se pueden medir se indican en una línea en lugar de estimarse. Activado de forma predeterminada.',
				constraintsSectionTitle: 'Reconocimiento de restricciones y anotaciones de skills',
				constraintsSectionDescription: 'Capa advisory P0 (guía de refactorización §4.1/§4.2): reconoce restricciones como la presión de contexto o la coincidencia de skills y anota los skills incluidos; inyecta solo una línea de etiqueta factual y una tabla de anotaciones — el comportamiento de dispatch no cambia.',
				constraintsEnabledLabel: 'Activar la inyección de restricciones',
				constraintsEnabledHelp: 'Al activarlo, puede inyectarse una línea de etiqueta [SWITCHMAN:CONSTRAINTS] por turno y la tabla de skills anotados; desactivado = cada punto de inyección se renderiza vacío (cero bytes, sin diff).',
				skillRegistryDirLabel: 'Directorio del registro de skills',
				skillRegistryDirHelp: 'Registro de skills abierto (§5.2.2): un subdirectorio por skill local (SKILL.md) bajo esta ruta; las rutas relativas se resuelven respecto al directorio de trabajo de la sesión, vacío = <cwd>/.dsh-switchman/skills/.',
				poolFeedbackEnabledLabel: 'Bucle de retroalimentación de pools',
				poolFeedbackEnabledHelp: 'Al activarlo, puede renderizarse un bloque [SWITCHMAN:POOLS-FEEDBACK] junto a la tabla de pools: niveles de carga de skills por lane según las anotaciones pool_hint (never / few / often, sin recuentos absolutos); los datos requieren la inyección de restricciones activada. Desactivado = el punto de inyección se renderiza vacío (sin diff).',
				dispatchStatsEnabledLabel: 'Observabilidad de los resultados de dispatch',
				dispatchStatsEnabledHelp: 'Al activarlo, el host registra cada dispatch de subagente consolidado por pool×model×skill (éxito/fallo, latencia, repeticiones por rework) para estadísticas de pools y dispatch diferenciado posterior; los recuentos llegan solo al logger del host y a las API de consulta — nunca a una superficie de inyección al modelo. Desactivado = cero listeners, cero escrituras.',
				poolDifferentiationEnabledLabel: 'Consejos de diferenciación por lane',
				poolDifferentiationEnabledHelp: 'Al activarlo, puede renderizarse un bloque [SWITCHMAN:POOLS-DIFF] junto a la tabla de pools: etiquetas de dirección de esfuerzo por lane (raise / steady) y de confianza de cambio (low / high) derivadas de la telemetría de dispatch (solo etiquetas de dirección, sin números); las lanes por debajo del suelo de muestras se omiten (= valores globales predeterminados). Solo consejos — los ajustes estáticos de esfuerzo y los parámetros del watermark quedan intactos; los datos requieren la observabilidad de dispatch. Desactivado = cero bytes Y cero cálculo.',
				editFeedbackEnabledLabel: 'Retroalimentación correctiva de fallos de edición',
				editFeedbackEnabledHelp: 'Al activarlo, los fallos de pérdida de edit / str_replace_editor nativos (old_str no encontrado / varias coincidencias) se reescriben en retroalimentación correctiva autosuficiente: extractos por coincidencia con el texto exacto del archivo más la receta de reintento, de modo que el modelo corrige el reintento sin rondas de lectura extra. Solo diagnóstico — el matcher tolerante nunca escribe en disco; el listener es fail-open (los errores internos dejan pasar el fallo original) y se activa solo en llamadas que ya fallan. Desactivado = exactamente el comportamiento previo a la función (errores nativos sin procesar).',
				wmDynamicTurnsExpectedLabel: 'Turnos previstos',
				wmDynamicTurnsExpectedHelp: 'Turnos previstos para alcanzar el watermark; determina el margen dinámico.',
				wmDynamicLookbackLabel: 'Muestras de retrospectiva',
				wmDynamicLookbackHelp: 'Muestras recientes (una por llamada al modelo) que alimentan la estimación.',
				wmDynamicOutPerMLabel: 'Salida ¥/M',
				wmDynamicOutPerMHelp: 'Precio por millón de tokens de salida, integrado en la estimación de crecimiento.',
				wmDynamicAmortizationLabel: 'Amortización',
				wmDynamicAmortizationHelp: 'Factor de reparto para costos fijos como los prompts del sistema; más alto = más conservador.',
				trimLadderEnabledLabel: 'Plegado en escalera (T1/T2/T3)',
				trimLadderEnabledHelp: 'Destila los resúmenes T1 acumulados en T2, y los T2 en T3, manteniendo planas las sesiones largas.',
				trimBudgetEnabledLabel: 'Comprimir según presupuesto',
				trimBudgetEnabledHelp: 'Añade un objetivo absoluto de compresión de min(objetivo del pool, actual × proporción) como un nivel de plegado extra entre presión y crecimiento; la profundidad del nudge advisory sigue la misma proporción. Desactivado (o entradas inutilizables) = fail-open, exactamente el comportamiento previo a la función.',
				trimProtectTaskIntentLabel: 'Proteger la intención de la tarea',
				trimProtectTaskIntentHelp: 'Al activarlo (predeterminado), el primer mensaje del usuario (intención de la tarea) queda fuera del rango de plegado automático. Desactívalo para que se pliegue como cualquier otro contenido.',
				surfaceFoldLabel: 'Enviar los plegados a la superficie de la sesión',
				surfaceFoldHelp: 'Añade eventos de reemplazo al estilo del host para que los plegados lleguen al cable incluso con dispatches congelados. Déjalo activado.',
				trimStateDirLabel: 'Directorio del ledger',
				trimStateDirHelp: 'Vacío = el directorio de estado de trim predeterminado por host.',
				trimProtectedTailLabel: 'Cola protegida (mensajes)',
				trimProtectedTailHelp: 'Los últimos N mensajes nunca se pliegan.',
				trimMaxFoldsPerHourLabel: 'Máximo de plegados por hora',
				trimMaxFoldsPerHourHelp: 'Límite de cadencia para los plegados del modelo secundario (los plegados mecánicos de emergencia quedan exentos).',
				compressBudgetRatioLabel: 'Proporción de plegado por presupuesto (0.1–0.9)',
				compressBudgetRatioHelp: 'Profundidad de plegado para el nivel de presupuesto y el nudge advisory: objetivo de compresión = actual × proporción, con mínimo el presupuesto del pool. 0.5 mantiene sin cambios el texto de nudge predeterminado (“bajo ~50 %”).',
				trimLadderT2TokensLabel: 'Masa T2 de la escalera (tokens)',
				trimLadderT2TokensHelp: 'Destila los resúmenes T1 en un único T2 cuando su masa combinada alcanza este valor.',
				trimLadderT2MinBlocksLabel: 'Bloques T2 de la escalera',
				trimLadderT2MinBlocksHelp: 'Número mínimo de bloques T1 activos que fusiona una destilación T2.',
				trimLadderT3TokensLabel: 'Masa T3 de la escalera (tokens)',
				trimLadderT3TokensHelp: 'Condensa los resúmenes T2 en un único T3 cuando su masa combinada alcanza este valor.',
				trimLadderT3MinBlocksLabel: 'Bloques T3 de la escalera',
				trimLadderT3MinBlocksHelp: 'Número mínimo de bloques T2 activos que fusiona una condensación T3.',
				trimAdvisoryRepeatLabel: 'Intervalo de reacople del advisory (ms)',
				trimAdvisoryRepeatHelp: 'Solo modo advisory: después de que un nudge se acopla al final de la sesión, se vuelve a acoplar en el nuevo final cada estos ms (la banda crítica lo reduce a la mitad, mínimo 45 s). Predeterminado 120000.',
			},
			fr: {
				badge: 'Délégation autonome',
				badgeTip: "dsh-switchman : la doctrine de délégation self-first (traiter en session autant que possible, déléguer uniquement quand cela se justifie) est injectée à l'exécution dans chaque session — aucun préréglage intégré n'est modifié, préréglages personnalisés compris",
				handoverActive: 'Remise en cours',
				handoverPhaseBackup: 'écriture du document de remise',
				handoverPhaseCompacting: 'compactage du contexte',
				handoverPhaseContinuation: 'réveil de la continuation',
				handoverActiveTip: 'Switchman effectue la remise en arrière-plan : écriture du document de remise et compactage du contexte ; la tâche se poursuit automatiquement une fois terminée. Une session immobile pendant cette fenêtre est normale.',
				visionHintNeedsPool: 'Ce modèle ne sait pas lire les images : ajoutez des modèles au pool multimodal dans les réglages dsh-switchman, puis envoyez les images avec /vision.',
				visionHintUseVision: 'Ce modèle ne sait pas lire les images : envoyez-les avec /vision (routage automatique vers le pool multimodal).',
				visionAutoConverted: 'Envoi d’image refusé : renvoi automatique via /vision (lecture par le pool multimodal).',
				settingsTitle: 'dsh-switchman',
				panelLabel: 'Switchman',
				settingsDescription: 'Configurez les préférences de dsh-switchman.',
				langSectionTitle: 'Langue',
				langSectionDescription: 'Détermine la langue des réponses des agents, des commentaires de code et des documents rédigés.',
				langScopeLabel: 'Portée de la langue',
				langScopeHelp: 'Là où ces préférences de langue sont conservées.',
				langScopeGlobal: 'Global (ce profil)',
				langScopeProject: 'Par projet (.switchman/lang.json)',
				langProjectNote: 'Mode par projet : chaque projet lit son propre .switchman/lang.json ; les réponses données au premier usage y sont enregistrées, et les sessions posent la question tant qu’il n’existe pas. Les trois champs ci-dessous ne s’appliquent qu’en mode global.',
				langConversationLabel: 'Langue des conversations',
				langConversationHelp: 'La langue dans laquelle les agents répondent et discutent ; si elle n’est pas réglée, on vous la demande une fois au premier usage et le choix est retenu.',
				langCommentsLabel: 'Langue des commentaires de code',
				langCommentsHelp: 'La langue dans laquelle les agents écrivent les commentaires de code.',
				langDocsLabel: 'Langue des documents',
				langDocsHelp: 'La langue dans laquelle les agents rédigent les documents.',
				followConversation: 'Suivre la langue de la conversation',
				notSetAsk: 'Non réglée (demander au premier usage)',
				customLanguage: 'Personnalisée…',
				customLanguagePlaceholder: 'Nom de langue ou étiquette BCP',
				customLanguageRequired: 'Saisissez une langue personnalisée (1–48 caractères).',
				currentValue: 'Actuel : {value}',
				currentValueUnset: 'Actuel : non réglé',
				suggestedValue: 'Suggéré : {value}',
				save: 'Enregistrer',
				saving: 'Enregistrement…',
				discard: 'Annuler les modifications',
				saveFailed: 'Le déploiement n’a pas accepté ces valeurs ; elles ont été laissées à corriger.',
				saveConflict: 'Les réglages ont changé ailleurs. Abandonnez votre brouillon et réessayez.',
				formLoading: 'Chargement des réglages…',
				formUnavailable: 'Ce plugin n’est pas chargé : impossible de le configurer pour le moment.',
				formReadOnly: 'Ce déploiement stocke les réglages en lecture seule.',
				dispatchSectionTitle: 'Pools de dispatch et classement des modèles',
				dispatchSectionDescription: 'Répartit les modèles en six pools de dispatch selon la complexité des tâches et maintient un classement de capacité ; n’affecte que la délégation dsh-switchman.',
				dispatchProgress: '{pools}/6 pools réglés · {ranked} classés · mode {mode}',
				poolEconomyTitle: 'Économie',
				poolEconomyDesc: 'Tâches légères en série et de faible complexité',
				poolMechanicalTitle: 'Mécanique',
				poolMechanicalDesc: 'Réécritures mécaniques et opérations sur gabarit',
				poolMainTitle: 'Principal',
				poolMainDesc: 'Code au quotidien et tâches courantes',
				poolHardTitle: 'Difficile',
				poolHardDesc: 'Raisonnement corsé et refontes à grande échelle',
				poolVisionTitle: 'Vision',
				poolVisionDesc: 'Travail multimodal (images)',
				poolReviewTitle: 'Relecture',
				poolReviewDesc: 'Relecture en lecture seule et vérification indépendante',
				poolSelectAll: 'Tout cocher',
				poolClear: 'Effacer',
				poolEmpty: 'Aucun modèle candidat',
				poolManualLabel: 'Ordre manuel',
				poolManualHelp: 'Activé, le dispatch suit l’ordre affiché (la tête = premier choix) ; désactivé, les couloirs sont ordonnés par capacité automatiquement.',
				poolManualSelected: 'Sélectionnés · priorité de dispatch',
				poolManualAddable: 'Ajouter des modèles',
				poolMoveTop: 'Placer en tête',
				poolMoveUp: 'Monter',
				poolMoveDown: 'Descendre',
				poolRemoveOne: 'Retirer',
				poolEffortFollow: 'suivre le couloir',
				poolEffortLabel: 'effort',
				poolEffortHelp: 'Épingle l’effort de raisonnement de ce modèle ; il prime le défaut du couloir au dispatch',
				catalogLoading: 'Chargement du catalogue de modèles…',
				catalogLoadFailed: 'Le catalogue de modèles n’a pas pu être chargé.',
				catalogRetry: 'Réessayer',
				catalogPartial: 'Certains fournisseurs de modèles n’ont pas pu être chargés ; les choix enregistrés restent retirables.',
				catalogEmpty: 'Aucun fournisseur de modèles n’annonce de modèle pour l’instant.',
				catalogUnavailableGroup: 'Enregistrés mais actuellement indisponibles',
				catalogUnavailable: 'actuellement indisponible',
				unauthorizedBadge: 'non autorisé pour le dispatch enfant explicite dans les réglages DSH (subagents : sélection de modèle)',
				unauthorizedHint: 'Les modèles marqués ⚠ ne sont pas autorisés dans Réglages DSH → Subagents → sélection de modèle ; les agents qui les nomment explicitement se verront refuser le dispatch — autorisez-les dans les réglages DSH, ou laissez les agents dispatcher implicitement.',
				rankTitle: 'Classement de capacité',
				rankDescription: 'Numérotés du plus fort au moins fort ; chaque entrée peut ancrer un tier S/A/B/C. La liste est sélection des pools ∪ classement enregistré ; toute modification rend l’ordre affiché persistant.',
				rankEmpty: 'Cochez des modèles dans les pools ci-dessus ; la liste de classement apparaît automatiquement.',
				rankTier: 'Tier',
				rankTierNone: '—',
				rankMoveUp: 'Monter',
				rankMoveDown: 'Descendre',
				rankRemove: 'Retirer du classement',
				enforceLabel: 'Exécution',
				enforceOff: 'Off',
				enforceAdvice: 'Advice',
				enforceEnforce: 'Enforce',
				enforceHelpOff: 'Aucune recommandation de pool n’est injectée dans la délégation.',
				enforceHelpAdvice: 'Les recommandations de pool sont injectées à titre de conseil (advice) ; les modèles peuvent s’en écarter.',
				enforceHelpEnforce: 'Les recommandations de pool sont injectées comme contrainte stricte ; tout écart est refusé.',
				wmSectionTitle: 'Niveau d’eau du contexte',
				wmSectionDescription: 'Comportement par paliers selon l’usage des tokens : conseil, lectures plafonnées et phase de clôture, remise automatique.',
				wmSoftLabel: 'Ligne d’eau soft',
				wmSoftHelp: 'Au-delà, une bannière apparaît et il est conseillé de déléguer ou de ranger le contexte.',
				wmHardLabel: 'Ligne d’eau hard',
				wmHardHelp: 'Au-delà, le budget de lecture se resserre et il est conseillé de conclure.',
				wmForceLabel: 'Ligne d’eau force',
				wmForceHelp: 'Au-delà, écrivez le document de remise et compactez (peut être automatique).',
				wmReadBudgetLabel: 'Budget de lecture',
				wmReadBudgetHelp: 'Budget de tokens par lecture ; chaque tour plafonne au double.',
				wmFoldReadCapLabel: 'Plafond de lecture par opération en mode de rognage',
				wmFoldReadCapHelp: 'Plafond en tokens pour un seul résultat read/glob/grep tant que le rognage de contexte est actif : un résultat qui le dépasse garde son début et indique comment continuer dans le même tour (prochain offset et limit, ou une requête plus étroite) ; rien n’est refusé. Par défaut 8000.',
				wmNumberInvalid: 'Saisissez un nombre entier d’au moins {min}.',
				wmNumberInvalidMax: 'Saisissez un nombre compris entre {min} et {max}.',
				wmOrderInvalid: 'Les trois paliers doivent strictement monter : soft < hard < force.',
				wmDenyModeLabel: 'Comportement au palier hard',
				wmNoFoldTiersLabel: 'Paliers sans pliage',
				wmNoFoldTiersDerive: 'Dériver des valeurs ci-dessus',
				wmNoFoldTiersInherit: 'Reprendre telles quelles les valeurs ci-dessus',
				wmNoFoldTiersHelpDerive:
					'Tant que le pliage de contexte est désactivé : force = 90% de wmForceTokens ; hard = 90% de wmHardTokens, jamais au-dessus du palier force dérivé ; soft = le plus petit de wmSoftTokens et de départ de session + 20k. Les paliers ne font qu’avancer, jamais reculer.',
				wmNoFoldTiersHelpInherit: 'Tant que le pliage de contexte est désactivé, les trois paliers reprennent telles quelles les valeurs ci-dessus.',
				wmDenyModeCap: 'Plafonner et avertir',
				wmDenyModeDeny: 'Refuser d’office',
				wmDenyModeHelpCap: 'Les appels au-delà du budget passent, mais un avertissement est consigné.',
				wmDenyModeHelpDeny: 'Les appels au-delà du budget sont refusés d’office.',
				wmAutoHandoverLabel: 'Remise automatique',
				wmAutoHandoverHelp: 'À la ligne d’eau force, écriture du document de remise et compactage automatiques.',
				wmSubagentTitle: 'Subagents',
				wmSubagentCapLabel: 'Plafond de contexte des subagents',
				wmSubagentCapHelp: 'Laisse les subagents utiliser le seuil force dédié ci-dessous ; désactivé = suivent intégralement les trois paliers ci-dessus.',
				wmSubagentForceLabel: 'Seuil force des subagents',
				wmSubagentForceHelp: 'Ne remplace que le palier force des subagents (soft/hard partagés avec la session principale) ; 0 suit la ligne d’eau force ci-dessus.',
				wmSubagentWindowRatioLabel: 'Ratio de fenêtre du sous-agent',
				wmSubagentWindowRatioHelp:
					'Ajuste les paliers à la fenêtre propre du modèle du sous-agent : force = min(palier statique, fenêtre × ratio) ; soft/hard réduits du même facteur. Ne fait que resserrer, jamais relâcher.',
				wmSubagentFollowForce: 'Suivre le palier force (0)',
				wmCommands: 'Commandes : /ctx-pause suspend les actions de niveau d’eau · /ctx-resume les reprend · /ctx-handover écrit le document et compacte maintenant.',
				trimEffortRecommended: 'Automatique (recommandation du modèle)',
				trimSideModelLabel: 'Modèle de résumé',
				trimSideModelHelp: 'Route du modèle pour les résumés. Par défaut, elle suit le modèle de la session sans reprendre son niveau de raisonnement. Les distillations en cascade utilisent la même route. Sans choix manuel, les métadonnées sélectionnent le niveau activé le plus faible ; pour un modèle avec seulement un interrupteur de raisonnement, le niveau choisi est off. Si le raisonnement est indisponible ou que les métadonnées manquent, aucun niveau n’est envoyé et le défaut du modèle s’applique.',
				trimFollowSession: 'Suivre le modèle de la session',
				trimFoldFallbackModelLabel: 'Modèle de secours pour le pliage',
				trimFoldFallbackModelHelp: 'Si l’appel au modèle de résumé échoue, une nouvelle tentative utilise ce modèle ; en cas de nouvel échec, un pliage sous pression devient mécanique. Le niveau de raisonnement se règle séparément ; sans choix, la recommandation de ce modèle s’applique. Choisissez un modèle avec de la marge sur le refroidissement, le contrôle des risques et la concurrence, et évitez le même compte que la session principale. Vide = aucun secours.',
				trimFallbackUnset: 'Non défini (en cas d’échec, passer directement au pliage mécanique)',
				trimSectionTitle: 'Rognage du contexte',
				tabGeneral: 'Général',
				saveConflictTabs: 'Les paramètres ont été modifiés ailleurs — abandonnez d’abord les modifications non enregistrées de tous les onglets',
				tabInstructions: 'Instructions',
				tabMcp: 'MCP',
				mcpDescription: 'Configure les serveurs du gestionnaire MCP intégré de DSH. Cet onglet enregistre séparément et prend effet immédiatement, sans redémarrage ; enregistrer les autres onglets ne touche jamais ces serveurs.',
				tabSkills: 'Compétences',
				skillsDescription: 'Les compétences des répertoires natifs (`.dsh/skills`, `.agents/skills`, `~/.dsh/skills`, `~/.agents/skills`), lues directement sur le disque — une compétence ajoutée où que ce soit apparaît aussitôt — plus celles que le registre global résout ; toutes découvertes automatiquement. La case bascule une compétence immédiatement ; les compétences intégrées de dsh-switchman peuvent être désactivées mais jamais supprimées ; créez les vôtres ci-dessous et modifiez-les ou supprimez-les depuis les détails. Chaque action s\'enregistre seule et s\'applique aussitôt.',
				skillsInventoryTitle: 'Compétences existantes',
				skillsInventoryHelp: 'Cliquez sur un nom pour voir les détails ; la case l\'active ou la désactive, les boutons la modifient ou la suppriment.',
				skillsInventoryEmpty: 'Aucune compétence trouvée.',
				skillsRescan: 'Réexaminer',
				skillsRescanning: 'Réexamen…',
				skillsRescanOk: 'Réexamen terminé : {count} compétences',
				skillsBuiltinMark: 'intégrée switchman',
				skillsOriginBuiltin: 'intégrée',
				skillsOriginRegistry: 'registre switchman',
				skillsOriginProjectDsh: 'projet .dsh/skills',
				skillsOriginProjectAgents: 'projet .agents/skills',
				skillsOriginCustom: 'répertoire personnalisé',
				skillsOriginUserDsh: 'utilisateur ~/.dsh/skills',
				skillsOriginUserAgents: 'utilisateur ~/.agents/skills',
				skillsOriginPlugin: 'plugin',
				skillsStateOn: 'active',
				skillsStateOff: 'inactive',
				skillsStateLabel: 'Activer {name}',
				skillsLockedPlugin: 'Fournie par un plugin ou un préréglage ; basculez-la là-bas.',
				skillsLockedReadonly: 'Emplacement en lecture seule (paquet, bundle d\'application ou .system) ; modifiable ni ici.',
				skillsShadowed: 'Masquée par une compétence plus proche de même nom dans cet espace de travail.',
				skillsHandwritten: 'Les commutateurs sont écrits à la main dans SKILL.md ; cet onglet ne les modifie pas, éditez le fichier pour activer la compétence.',
				skillsBuiltinHint: 'Intégrée : désactivable, mais non supprimable.',
				skillsProvider: 'Fournisseur',
				skillsPath: 'Fichier',
				skillsInvocation: 'Invocable par',
				skillsInvModel: 'modèle',
				skillsInvUser: 'utilisateur',
				skillsInvNone: 'personne (désactivée)',
				skillsWhenToUse: 'Quand l\'utiliser',
				skillsNoDescription: '(aucune description)',
				skillsNoContent: '(aucun corps)',
				skillsEdit: 'Modifier',
				skillsRemove: 'Supprimer',
				skillsConfirmDelete: 'Confirmer la suppression',
				skillsNewTitle: 'Nouvelle compétence',
				skillsFieldName: 'Nom',
				skillsFieldNameHelp: 'Lettres minuscules, chiffres et tirets simples, p. ex. my-skill ; enregistrée dans ~/.dsh/skills/<nom>/SKILL.md et reprise dans la liste ci-dessus une fois créée.',
				skillsFieldDescription: 'Description',
				skillsFieldContent: 'Corps (Markdown)',
				skillsFieldContentHelp: 'Le corps de SKILL.md ; le formulaire maintient name et description dans le frontmatter et conserve telles quelles les autres clés.',
				skillsCreate: 'Créer',
				skillsCreating: 'Création…',
				skillsSave: 'Enregistrer',
				skillsSaving: 'Enregistrement…',
				skillsCancel: 'Annuler',
				skillsNoticeCreated: 'Compétence « {name} » créée.',
				skillsNoticeSaved: 'Compétence « {name} » enregistrée.',
				skillsNoticeDeleted: 'Compétence « {name} » supprimée.',
				skillsToggleUnenforced: 'Le registre n\'a pas encore pris en compte la bascule ; elle s\'appliquera dans un instant.',
				skillsErrNameRequired: 'Saisissez un nom de compétence.',
				skillsErrNetwork: 'L\'hôte dsh-switchman est injoignable.',
				skillsLoading: 'Chargement…',
				skillsUnavailable: 'Le service de compétences est indisponible.',
				mcpLoading: 'Chargement…',
				mcpLoadFailed: 'Impossible de charger la configuration MCP',
				mcpErrNetwork: 'Aucune connexion à l’hôte ; vérifie que DSH est toujours en cours d’exécution.',
				mcpRetry: 'Réessayer',
				mcpUnavailable: 'Le gestionnaire MCP est indisponible',
				mcpEmpty: 'Aucun serveur MCP configuré pour le moment.',
				mcpName: 'Nom du serveur',
				mcpTransport: 'Transport',
				mcpAdd: 'Ajouter',
				mcpErrName: 'Le nom doit contenir 1 à 32 lettres, chiffres, tirets bas ou tirets',
				mcpErrExists: 'Ce nom existe déjà',
				mcpProbe: 'Tester',
				mcpProbing: 'Test en cours…',
				mcpRestart: 'Redémarrer',
				mcpRestarted: 'redémarré',
				mcpRemove: 'Supprimer',
				mcpCommand: 'Commande',
				mcpCommandHelp: 'Le programme exécutable (un nom du PATH suffit) ; les gabarits ${credential:REF} sont développés',
				mcpArgs: 'Arguments',
				mcpArgsHelp: 'Séparés par des espaces ; les guillemets regroupent',
				mcpEnv: 'Variables',
				mcpEnvHelp: 'Un KEY=VALUE par ligne ; ${credential:REF} pris en charge',
				mcpCwd: 'Répertoire de travail',
				mcpUrl: 'URL',
				mcpUrlHelp: 'Un point de terminaison http:// ou https://',
				mcpHeaders: 'En-têtes',
				mcpHeadersHelp: 'Un KEY=VALUE par ligne',
				mcpAdvanced: 'Avancé',
				mcpStartupTimeout: 'Délai de démarrage (ms)',
				mcpToolCallTimeout: 'Délai des appels aux outils (ms, vide = valeur par défaut)',
				mcpToolLoading: 'Chargement des outils',
				mcpProbeFail: 'Échec du test',
				mcpProbeOk: 'Test réussi : {count} outils en {ms} ms',
				mcpProbeTruncated: '(liste des outils tronquée)',
				mcpErrCommand: 'Saisissez une commande',
				mcpErrUrl: 'Saisissez une URL',
				mcpErrUrlInvalid: 'L\'URL doit commencer par http:// ou https://',
				mcpErrTimeout: 'Un délai doit être un entier positif',
				mcpErrArgs: 'Un argument contient un guillemet non fermé',
				mcpErrLines: 'Chaque ligne doit être au format KEY=VALUE',
				mcpStatusNotSaved: 'non enregistré',
				mcpStatusConnected: 'connecté',
				mcpStatusConnecting: 'connexion',
				mcpStatusReconnecting: 'reconnexion',
				mcpStatusCredentials: 'en attente des identifiants',
				mcpStatusAuthorization: 'en attente d\'autorisation',
				mcpStatusFailed: 'échec',
				mcpStatusDisabled: 'désactivé',
				mcpStatusClosed: 'déconnecté',
				mcpTools: '{count} outils',
				mcpConflict: 'La configuration a été modifiée ailleurs ; la dernière version est chargée, vérifiez-la puis enregistrez de nouveau',
				mcpSaved: 'Enregistré',
				mcpAddTitle: 'Ajouter un serveur MCP',
				mcpAddHelp: 'Saisissez et testez ici un serveur nouveau ; une fois enregistré, il passe dans la liste ci-dessus, où il se modifie ensuite.',
				mcpInventoryTitle: 'Serveurs de ce profil',
				mcpInventoryHelp: 'Chaque serveur MCP que ce profil déclare : configuration du gestionnaire, lignes de serveur et enregistrements de plugins. Chaque modification ici prend effet immédiatement avec son propre enregistrement ; un serveur enregistré par un plugin peut être testé et redémarré ici, mais se gère là où ce plugin est configuré.',
				mcpInventoryEmpty: 'Ce profil ne déclare aucun serveur MCP.',
				mcpRescan: 'Réexaminer',
				mcpRescanning: 'Réexamen…',
				mcpRescanOk: 'Réexamen terminé : {count} serveurs',
				mcpMarkOk: 'En bon état',
				mcpMarkAlert: 'À surveiller',
				mcpSourceConfig: 'configuration',
				mcpSourceRow: 'ligne de serveur',
				mcpSourcePlugin: 'plugin',
				mcpEdit: 'Modifier',
				mcpCancel: 'Annuler',
				mcpConfirmDelete: 'Supprimer ?',
				mcpEntryConflict: '{name} a changé depuis l’affichage de la liste ; la liste montre l’entrée actuelle — vérifiez puis répétez.',
				mcpPluginHint: 'Enregistré par un plugin : gérez l’entrée là où ce plugin est configuré.',
				mcpRowHint: 'Une ligne de serveur : désactivez-la avec le champ « disabled » de la ligne ; modifiez-la ici ou dans le profil.',
				tabDispatch: 'Dispatch',
				tabIntent: 'Intention',
				tabConstraints: 'Contraintes',
				tabWatermark: 'Niveau d’eau',
				tabTrim: 'Élagage',
				tabTeams: 'Agent Teams',
				tabMemory: 'Mémoire',
				tabProjects: 'Dossiers du projet',
				projectFoldersLabel: 'Activer les dossiers du projet',
				projectFoldersHelp: 'Associez les répertoires liés (frontend, backend, mobile…) à chaque espace de travail : le modèle les voit dans chaque session avec leur niveau d\'accès (lecture seule / modifiable). Désactivé = rien n\'est injecté ni accordé ; les réglages ci-dessous sont conservés.',
				projectFoldersOffNote: 'La fonction est désactivée : les réglages ci-dessous sont conservés mais sans effet.',
				projectFoldersEmpty: 'Aucun espace de travail pour l\'instant.',
				projectFoldersNone: 'Aucun dossier associé pour l’instant.',
				projectFoldersLoading: 'Chargement…',
				projectFoldersUnavailable: 'Les dossiers du projet ne sont pas disponibles sur cet hôte.',

				projectFoldersRetry: 'Réessayer',
				projectFoldersConflict: 'Le projet a été modifié ailleurs ; rechargé, veuillez réessayer.',
				projectFoldersPickFailed: 'Impossible d’ouvrir le sélecteur de répertoire.',
				projectFoldersWriteFailed: 'L\'écriture a échoué.',
				projectFolderAdd: 'Ajouter un dossier',
				projectFolderPicking: 'Choisir un répertoire…',
				projectFolderRemove: 'Retirer',
				projectFolderLevel: 'Niveau d\'accès',
				projectLevelReadOnly: 'Lecture seule',
				projectLevelEditable: 'Modifiable',
				projectFolderNative: 'Ajouté via les réglages de projet natifs de DSH',
				projectFolderMain: 'Répertoire principal',
				projectChip: 'Dossiers du projet',
				memorySectionTitle: 'Mémoire',
				memoryEnabledLabel: 'Activer la mémoire',
				memoryEnabledHelp:
					'Une fois activé, chaque étape injecte dans le contexte un index des souvenirs du projet actuel et globaux (nom + description sur une ligne) ; le modèle lit ou enregistre le texte complet à la demande avec les outils sw_memory_*. Désactivé = rien n\'est injecté, aucun outil n\'est enregistré. Activé par défaut.',
				memoryAgentWriteLabel: 'Autoriser l\'agent à écrire dans la mémoire',
				memoryAgentWriteHelp:
					'Une fois activé, le modèle peut créer, mettre à jour ou oublier des souvenirs via sw_memory_save / sw_memory_forget (5 enregistrements maximum par session ; tout contenu ressemblant à un secret est refusé). Désactivé = lecture seule pour l\'agent ; seule cette page peut modifier.',
				memoryInjectMaxLabel: 'Plafond d\'injection de l\'index',
				memoryInjectMaxHelp:
					'Nombre maximal de lignes d\'index de souvenirs (projet et global confondus) injectées par étape. 0 = aucun index injecté. Le surplus est remplacé par une unique ligne de renvoi ; le modèle peut appeler sw_memory_list.',
				memoryTypeUser: 'Utilisateur',
				memoryTypeFeedback: 'Retour',
				memoryTypeProject: 'Projet',
				memoryTypeReference: 'Référence',
				memoryTypeOther: 'Autre',
				memoryErrNetwork: 'Le magasin de mémoire est injoignable.',
				memoryEditHelp:
					'L’enregistrement conserve la version précédente dans l’historique. Si l’entrée a changé depuis sa lecture, l’enregistrement est refusé : rechargez et réessayez.',
				memoryBtnSave: 'Enregistrer',
				memoryBtnCancel: 'Annuler',
				memoryHistoryTitle: 'Historique',
				memoryHistoryEmpty: 'Aucune version antérieure conservée.',
				memoryBtnUseVersion: 'Utiliser cette version',
				memorySaved: 'Enregistré.',
				memoryManagerTitle: 'Gestionnaire de mémoire',
				memoryManagerHelp:
					'Parcourir, modifier, classer ou oublier les souvenirs d’un projet. Les souvenirs classés sont injectés au modèle ; ceux d’À classer sont enregistrés sans être injectés, jusqu’à ce que vous les classiez ou qu’une session ultérieure en enregistre un de nouveau ; les oubliés sont dans la Corbeille. Cochez-en plusieurs pour les traiter d’un coup. Les changements sont enregistrés immédiatement, sans passer par la barre de sauvegarde de la page.',
				memoryProjectLabel: 'Projet',
				memoryProjectGlobal: 'Global',
				memoryProjectInboxCount: '{count} à classer',
				memoryInboxAlert: 'À classer : {count} entrées dans {projects} projet(s) — seuls les souvenirs classés atteignent le prompt',
				memoryInboxDot: '{count} entrées à classer',
				memoryInboxHandle: 'Traiter maintenant',
				memoryLanguageLabel: 'Langue des souvenirs',
				memoryLanguageAuto: 'Le modèle décide',
				memoryLanguageAutoOverride: 'Le modèle décide (remplace le réglage global)',
				memoryLanguageInherit: 'Suivre le réglage global',
				memoryLanguageSaved: 'Langue des souvenirs enregistrée ; appliquée dès la prochaine réponse',
				memoryLanguageHelp: 'Les nouveaux souvenirs sont écrits dans cette langue. Sans réglage, le modèle décide ; le réglage d’un projet prime sur le réglage global.',
				memoryBtnRefresh: 'Actualiser',
				memoryTrashTitle: 'Corbeille',
				memoryLoading: 'Chargement des souvenirs…',
				memoryBtnUnpin: 'Désépingler',
				memoryBtnPin: 'Épingler',
				memoryBtnEdit: 'Modifier',
				memoryConfirmForget: 'Cliquez à nouveau pour oublier',
				memoryBtnForget: 'Oublier',
				memoryCreateTitle: 'Nouveau souvenir',
				memoryTargetLabel: 'Enregistrer dans',
				memoryTargetProject: 'Projet spécifique',
				memoryNameLabel: 'Nom',
				memoryNameHelp: 'kebab-case, unique par projet',
				memoryTypeLabel: 'Type',
				memoryDescriptionLabel: 'Description (une ligne, affichée dans l’index)',
				memoryBodyLabel: 'Contenu',
				memoryReasonLabel: 'Raison de l’oubli (facultatif)',
				memoryReasonPlaceholder: 'pourquoi ce souvenir est abandonné',
				memoryErrName: 'Saisissez d’abord un nom.',
				memoryErrExists: 'Un souvenir de ce nom existe déjà ; ouvrez-le et modifiez-le.',
				memoryBtnCreate: 'Créer',
				memoryForgotten: 'Déplacé vers la corbeille.',
				memoryTrashEmpty: 'La corbeille est vide.',
				memoryBtnRestore: 'Restaurer',
				memoryRestored: 'Restauré.',
				memoryConfirmPurge: 'Cliquez à nouveau pour supprimer définitivement',
				memoryBtnPurge: 'Supprimer définitivement',
				memoryPurged: 'Supprimé définitivement.',
				memoryTabFiled: 'Classés',
				memoryBtnFile: 'Classer',
				memoryBtnUnfile: 'Déclasser',
				memoryBatchFile: 'Classer la sélection',
				memoryBatchUnfile: 'Déclasser la sélection',
				memoryFiled: 'Classé.',
				memoryUnfiled: 'Déclassé.',
				memoryTabInbox: 'À classer',
				memoryFiledEmpty: 'Aucun souvenir classé pour l’instant.',
				memoryInboxEmpty: 'Rien à classer.',
				memorySelectAll: 'Tout sélectionner',
				memoryClearSelection: 'Vider la sélection',
				memorySelectRow: 'Sélectionner ce souvenir',
				memoryBatchSelected: '{n} sélectionnés',
				memoryBatchPin: 'Épingler la sélection',
				memoryBatchUnpin: 'Désépingler la sélection',
				memoryBatchForget: 'Oublier la sélection',
				memoryConfirmBatchForget: 'Cliquez à nouveau pour oublier la sélection',
				memoryBatchRestore: 'Restaurer la sélection',
				memoryBatchPurge: 'Supprimer définitivement la sélection',
				memoryConfirmBatchPurge: 'Cliquez à nouveau pour supprimer définitivement la sélection',
				memoryBatchDone: '{n} traités.',
				memoryBatchFailed: '{n} en échec : ',
				tabUnsaved: 'Non enregistré',
				tabsLabel: 'Catégories de paramètres',
				savedUpToDate: 'À jour',
				trimModeLabel: 'Mode de rognage',
				trimModeHelp:
					'Quand replier l’historique en résumés au repos : off = jamais, advisory = le modèle replie lui-même (le moteur ajoute un rappel ponctuel au system prompt), auto = repli automatique.',
				trimCriticalReliefLabel: 'Secours mécanique critique',
				trimCriticalReliefHelp: 'Activé (par défaut) : en mode advisory, quand la pression atteint la ligne critique (trimAdvisoryCriticalPercent), le moteur plie lui-même une fois mécaniquement (délai de 90 s).',
			trimVerboseLogLabel: 'Mode débogage (journal détaillé)',
			trimVerboseLogHelp: 'Désactivé par défaut. Une fois activé, chaque étape du moteur, chaque évaluation de garde et chaque chemin de décision est consigné dans decisions.log (lignes debug) pour faciliter le traçage ; sinon, seules les lignes de décision clés sont conservées. Les exceptions sont toujours journalisées en détail, quoi qu’il arrive.',
		trimDockLabel: 'replier {pressure}% (ligne {line}%)',
		trimDockTipDomain: 'Domaine du moteur de repli : dernier prompt payé (max de view/wire) sur la fenêtre effective (plafond inclus) — pas la projection du compteur de contexte ; les deux répondent à des questions différentes et ne sont pas faits pour converger.',
		trimDockTipMass: 'payé {mass} / fenêtre {window} jetons',
		trimDockTipMode: 'mode : {mode} (advisory = le modèle replie lui-même ; auto = le moteur replie)',
		trimDockTipReady: 'soulagement critique prêt : à la ligne critique, le moteur replie une fois mécaniquement',
		trimDockTipCooldown: 'soulagement critique en refroidissement, {seconds}s restantes',
				trimEnabledLabel: 'Activer le rognage automatique',
				trimEnabledHelp:
					'Interrupteur principal de la couche de rognage de contexte.',
				trimGrowthLabel: 'Seuil de croissance (jetons)',
				trimGrowthHelp:
					'Replie dès que la vue grossit d’autant de jetons depuis le dernier repli.',
				trimIncrementLabel: 'Seuil d’incrément (jetons)',
				trimIncrementHelp:
					'Nombre minimal de nouveaux jetons qu’un segment repliable doit couvrir.',
				trimPressureLabel: 'Seuil de pression (%)',
				trimPressureHelp:
					'Replie quand la vue sortante atteint ce pourcentage de la fenêtre de contexte.',
				trimEmergencyLabel: 'Seuil d’urgence (%)',
				trimEmergencyHelp:
					'Repli mécanique immédiat à ce pourcentage de la fenêtre.',
				trimAdvisoryLabel: 'Seuil de rappel advisory (%)',
				trimAdvisoryHelp: 'Mode advisory uniquement : à ce pourcentage de la fenêtre, le modèle est invité à se plier lui-même.',
				trimAdvisoryCriticalLabel: 'Seuil critique advisory (%)',
				trimAdvisoryCriticalHelp: 'Mode advisory uniquement : à ce pourcentage, le rappel devient un ordre de pliage pour ce tour.',
				trimWindowLabel: 'Plafond de fenêtre (jetons)',
				trimWindowHelp: 'Les paliers pression/urgence utilisent min(fenêtre du modèle, plafond) ; 0 = suit wmForceTokens.',
				trimModeOff: 'Off',
				trimModeAdvisory: 'Advisory',
				trimModeAuto: 'Auto',
				teamsSectionTitle: 'Agent Teams',
				teamsSectionDescription: 'Change la forme du dispatch : éteint, c’est le dispatch subagent simple (la politique d’équipe prudente d’usine de DSH reprend la main) ; allumé, la doctrine d’orchestration self-first est injectée et les Agent Teams sont activés.',
				teamsModeLabel: 'Mode Agent Teams',
				teamsModeHelp: 'Activé par défaut. Activé, la doctrine d’orchestration est injectée et le bundle DSH Agent Teams est activé ; la doctrine est self-first : le travail reste par défaut dans cette session (lire, chercher, éditer, vérifier) et n’est délégué que pour l’hygiène du contexte ou une seconde perspective. Avec la reconnaissance de contraintes active, une équipe résidente n’est suggérée que sur ≥2 tags structurels (sous-tâches parallèles / isolation des permissions / collaboration soutenue) ; sinon, session unique + skills à la demande restent la voie par défaut ; sans reconnaissance de contraintes, le déclencheur d’équipe résidente revient à son texte inconditionnel. Les badges ⚠ d’autorisation des pools de dispatch n’apparaissent que dans ce mode.',
				syncWhitelistLabel: 'Synchroniser la liste blanche des modèles de subagents',
				syncWhitelistHelp: 'Interrupteur indépendant (ne dépend pas du mode Agent Teams) : écrit l’union des six pools dans la liste d’autorisation « Réglages DSH → Subagents → sélection de modèle » ; dsh-switchman devient l’unique source de vérité.',
				whitelistSyncOk: '{count} entrées synchronisées ({time}).',
				whitelistSyncError: 'Échec de la synchronisation : {error}',
				whitelistSyncPending: 'Synchronisation en attente…',
				whitelistSyncNote: 'Les changements de liste blanche ne s’appliquent qu’aux sessions créées ensuite.',
				uiSectionTitle: 'Interface',
				uiSectionDescription: 'Langue d’affichage de l’interface propre du plugin (badge, panneau, cette page de réglages).',
				uiLocaleLabel: 'Langue de l’interface',
				uiLocaleHelp: 'Auto suit la langue de l’application DeepSeek Harness ; choisir une langue force l’interface du plugin dans cette langue.',
				uiLocaleAuto: 'Auto (suivre DSH)',
				intentSectionTitle: 'Routage par intention',
				intentSectionDescription:
					'Lorsque le pseudo-modèle « Auto » est choisi, un petit classificateur route chaque tour vers le meilleur candidat d’après la conversation ; avec fenêtre de réutilisation du cache et seuil de confiance.',
				intentEnabledLabel: 'Activer le routage par intention',
				intentEnabledHelp:
					'Interrupteur principal ; désactivé, la sélection « Auto » passe directement par la chaîne de secours sans appel au classificateur.',
				intentClassifierRouteLabel: 'Modèle classificateur',
				intentClassifierRouteHelp:
					'Route (provider + model) du petit modèle qui classe chaque tour.',
				intentClassifierEffortLabel: 'Effort de raisonnement du classificateur',
				intentClassifierEffortHelp:
					'Effort de raisonnement épinglé facultatif ; prime sur la valeur par défaut de l’adaptateur.',
				intentClassifierKindLabel: 'Type de classificateur',
				intentClassifierKindHelp:
					'chat = modèle de chat du catalogue LLM ; systemone = type de décision avec endpoint + modèle personnalisés.',
				intentClassifierKindChat: 'Modèle de chat (catalogue LLM)',
				intentClassifierKindSystemone: 'Décision (endpoint+modèle personnalisés)',
				intentClassifierEndpointLabel: 'Endpoint de décision',
				intentClassifierEndpointHelp: 'URL /v1/systemone complète appelée directement quand le type de classificateur est l\'endpoint de décision (sans fournisseur LLM)',
				intentSystemoneModelLabel: 'Modèle du point de décision',
				intentSystemoneModelHelp: 'Paramètre model envoyé au point de décision (p. ex. d3:4b-mxfp8) ; texte libre, inutile qu\'il figure dans la liste des fournisseurs',
				intentEndpointUnset: 'Non défini',
				intentCandidatesLabel: 'Candidats',
				intentCandidatesHelp:
					'Modèles vers lesquels le routage peut aller ; note est une description de capacité d’une ligne lue par le classificateur.',
				intentCandidatesEmpty:
					'Aucun candidat : configurez au moins 1 candidat pour permettre le routage.',
				intentCandidatesAdd: 'Ajouter un candidat',
				intentCandidateRemove: 'Supprimer le candidat',
				intentCandidateEnable: 'Activer',
				intentCandidateUnset: 'Activée sans modèle — exclue du routage ; choisir un modèle l\'active',
				intentCandidatePresetBadge: 'Preset',
				intentCandidateNotePlaceholder:
					'description de capacité en une ligne (pour le classificateur)',
				intentCacheTtlLabel: 'Fenêtre de réutilisation du cache (secondes)',
				intentCacheTtlHelp:
					'Dans cette fenêtre, une confiance insuffisante conserve le modèle actuel et préserve le cache de prompt du fournisseur.',
				intentSwitchConfidenceLabel: 'Confiance de bascule (0–100)',
				intentSwitchConfidenceHelp:
					'Seule une confiance de classification atteignant cette valeur permet de quitter le modèle actuel.',
				intentTimeoutLabel: 'Délai de classification (ms)',
				intentTimeoutHelp:
					'Budget de l’appel au classificateur ; dépassé ou en échec, le secours prend le relais (fail-open).',
				intentHistoryMessagesLabel: 'Messages d’historique (1–20)',
				intentHistoryMessagesHelp:
					'Nombre de messages récents transmis au classificateur.',
				intentHistoryMaxCharsLabel: 'Budget de caractères de l’extrait',
				intentContextWindowLabel: 'Fenêtre de contexte',
				intentContextWindowHelp: 'Fenêtre de contexte (jetons) déclarée par le pseudo-modèle Auto ; pilote l\'affichage d\'utilisation et le seuil de compression. Si 0,8× la fenêtre passe sous le seuil force, la valeur effective est relevée automatiquement pour que la passation douce se déclenche d\'abord.',
				intentHistoryMaxCharsHelp:
					'Plafond total de caractères de l’extrait de conversation (200–20000).',
				intentFallbackRouteLabel: 'Modèle de secours',
				intentFallbackRouteHelp:
					'En cas d’échec : dernier modèle routé → secours → premier candidat ; vide = premier candidat. Vous pouvez épingler le niveau de raisonnement ; sinon, le niveau par défaut du modèle de secours est utilisé.',
				intentRouteUnset: 'Non défini',
				intentEffortFollow: 'par défaut du modèle',
				intentDockAuto: 'Auto',
				intentDockUnrouted: 'non routé',
				intentDockUsing: 'en cours',
				intentDockDecided: 'décidé',
				intentDockUnconfigured:
					'Le routage par intention n’est pas entièrement configuré',
				intentDockCache: 'Fenêtre de cache : {seconds}s restantes',
				intentDockOverflowRisk: 'Le candidat {model} a une fenêtre de {window}k sous la ligne de passation ; risque de débordement près du plafond.',
				intentDockTipCandidates: 'candidats : {count}',
				intentDockTipOn: 'activé',
				intentDockTipOff: 'désactivé',
				intentModelLabelTrigger: 'Auto',
				intentModelLabelFull: 'Auto (routage par intention)',
				wmDynamicEnabledLabel: 'Watermark dynamique',
				wmDynamicEnabledHelp: 'Avance les interventions du watermark à partir d\'échantillons récents ; désactivé = les paliers statiques uniquement.',
				wmCacheAdaptiveLabel: 'Fenêtre de cache adaptative (P90)',
				wmCacheAdaptiveHelp: 'Une fois activé (nécessite le watermark dynamique ci-dessus), le TTL de cache alimentant le signal de coût devient le P90 des intervalles récents entre tours, borné à une enveloppe de sécurité fournisseur de 60s–600s, avec fallback sur 300s fixes faute d\'échantillons suffisants ; les résultats vont uniquement au log de l\'hôte, jamais dans l\'injection au modèle.',
				wmHandoffSplitLabel: 'Découpage du document de passation (min/full)',
				wmHandoffSplitHelp: 'Découpe le document de passation en un handoff_min obligatoire (objectif, statut, prochaines étapes, fichiers/commandes clés, ids des sous-agents vivants + chemins des rapports) et une annexe optionnelle handoff_full (profil de coûts, historique des décisions, questions ouvertes) ; l\'omettre ne bloque jamais la passation. Désactivé = l\'ancien document unique.',
				costProfileEnabledLabel: 'Préremplir le profil de coûts mesuré',
				costProfileEnabledHelp: 'Une fois activé (nécessite le découpage de passation ci-dessus et l\'auto-trim activé), l\'annexe handoff_full est préremplie avec un profil de coûts mesuré par session (tours, tokens, part de réussite du cache, parts principales pool/modèle) ; les dimensions non mesurables sont indiquées en une ligne au lieu d\'être estimées. Activé par défaut.',
				constraintsSectionTitle: 'Reconnaissance des contraintes et annotations de skills',
				constraintsSectionDescription: 'Couche advisory P0 (guide de refactoring §4.1/§4.2) : reconnaît des contraintes telles que la pression de contexte ou la correspondance de skill et annote les skills fournis ; n\'injecte qu\'une seule ligne de balise factuelle et un tableau d\'annotations — le comportement de dispatch reste inchangé.',
				constraintsEnabledLabel: 'Activer l\'injection de contraintes',
				constraintsEnabledHelp: 'Une fois activé, une ligne de balise [SWITCHMAN:CONSTRAINTS] par tour et le tableau des skills annotés peuvent être injectés ; désactivé = chaque point d\'injection est rendu vide (zéro octet, aucun diff).',
				skillRegistryDirLabel: 'Répertoire du registre de skills',
				skillRegistryDirHelp: 'Registre de skills ouvert (§5.2.2) : un sous-répertoire par skill local (SKILL.md) sous ce chemin ; les chemins relatifs sont résolus par rapport au répertoire de travail de la session, vide = <cwd>/.dsh-switchman/skills/.',
				poolFeedbackEnabledLabel: 'Boucle de feedback des pools',
				poolFeedbackEnabledHelp: 'Une fois activé, un bloc [SWITCHMAN:POOLS-FEEDBACK] peut apparaître à côté de la table des pools : paliers de chargement de skills par lane d\'après les annotations pool_hint (never / few / often, sans nombres absolus) ; les données exigent l\'injection de contraintes activée. Désactivé = le point d\'injection est rendu vide (aucun diff).',
				dispatchStatsEnabledLabel: 'Observabilité des résultats de dispatch',
				dispatchStatsEnabledHelp: 'Une fois activé, l\'hôte enregistre chaque dispatch de sous-agent réglé par pool×modèle×skill (succès/échec, latence, répétitions de rework) pour les statistiques de pools et un dispatch différencié ultérieur ; les comptages n\'atteignent que le logger de l\'hôte et les API de requête — jamais une surface d\'injection au modèle. Désactivé = zéro listener, zéro écriture.',
				poolDifferentiationEnabledLabel: 'Conseils de différenciation par lane',
				poolDifferentiationEnabledHelp: 'Une fois activé, un bloc [SWITCHMAN:POOLS-DIFF] peut apparaître à côté de la table des pools : étiquettes de direction d\'effort par lane (raise / steady) et de confiance de changement (low / high) dérivées de la télémétrie de dispatch (étiquettes de direction uniquement, sans nombres) ; les lanes sous le plancher d\'échantillons sont omises (= valeurs globales par défaut). Simple conseil — les pins d\'effort statiques et les paramètres du watermark restent intacts ; les données exigent l\'observabilité du dispatch. Désactivé = zéro octet ET zéro calcul.',
				editFeedbackEnabledLabel: 'Retour correctif des échecs d\'édition',
				editFeedbackEnabledHelp: 'Une fois activé, les échecs de raté de edit / str_replace_editor natifs (old_str introuvable / correspondances multiples) sont réécrits en retour correctif autosuffisant : extraits par correspondance avec le texte exact du fichier plus la recette de nouvelle tentative, afin que le modèle corrige la tentative sans rondes de lecture supplémentaires. Diagnostic seul — le matcher tolérant n\'écrit jamais sur disque ; le listener est fail-open (les erreurs internes laissent passer l\'échec d\'origine) et ne se déclenche que sur des appels déjà en échec. Désactivé = exactement le comportement d\'avant la fonction (erreurs natives brutes).',
				wmDynamicTurnsExpectedLabel: 'Tours prévus',
				wmDynamicTurnsExpectedHelp: 'Tours attendus pour atteindre le watermark ; détermine l\'avance dynamique.',
				wmDynamicLookbackLabel: 'Échantillons de rétrospective',
				wmDynamicLookbackHelp: 'Échantillons récents (un par appel de modèle) alimentant l\'estimation.',
				wmDynamicOutPerMLabel: 'Sortie ¥/M',
				wmDynamicOutPerMHelp: 'Prix par million de tokens de sortie, intégré à l\'estimation de croissance.',
				wmDynamicAmortizationLabel: 'Amortissement',
				wmDynamicAmortizationHelp: 'Facteur de répartition pour les coûts fixes comme les prompts système ; plus haut = plus conservateur.',
				trimLadderEnabledLabel: 'Pliage en échelle (T1/T2/T3)',
				trimLadderEnabledHelp: 'Distille les résumés T1 accumulés en T2, et les T2 en T3, gardant les sessions longues à plat.',
				trimBudgetEnabledLabel: 'Compresser selon le budget',
				trimBudgetEnabledHelp: 'Ajoute une cible absolue de compression de min(cible du pool, actuel × ratio) comme palier de pliage supplémentaire entre pression et croissance ; la profondeur du nudge advisory suit le même ratio. Désactivé (ou entrées inutilisables) = fail-open, exactement le comportement d\'avant la fonction.',
				trimProtectTaskIntentLabel: 'Protéger l\'intention de la tâche',
				trimProtectTaskIntentHelp: 'Une fois activé (par défaut), le premier message utilisateur (intention de tâche) reste hors de la plage de pliage automatique. Désactivez-le pour le laisser se plier comme tout autre contenu.',
				surfaceFoldLabel: 'Envoyer les pliages vers la surface de session',
				surfaceFoldHelp: 'Ajoute des événements de remplacement à la manière de l\'hôte afin que les pliages atteignent le fil même lors de dispatch gelés. À laisser activé.',
				trimStateDirLabel: 'Répertoire du ledger',
				trimStateDirHelp: 'Vide = le répertoire d\'état de trim par défaut de chaque hôte.',
				trimProtectedTailLabel: 'Queue protégée (messages)',
				trimProtectedTailHelp: 'Les N derniers messages ne sont jamais pliés.',
				trimMaxFoldsPerHourLabel: 'Maximum de pliages par heure',
				trimMaxFoldsPerHourHelp: 'Plafond de cadence pour les pliages du modèle auxiliaire (les pliages mécaniques d\'urgence sont exemptés).',
				compressBudgetRatioLabel: 'Ratio de pliage budgétaire (0.1–0.9)',
				compressBudgetRatioHelp: 'Profondeur de pliage pour le palier budgétaire et le nudge advisory : cible de compression = actuel × ratio, plancher au budget du pool. 0.5 laisse le texte de nudge par défaut (“sous ~50 %”) inchangé.',
				trimLadderT2TokensLabel: 'Masse T2 de l\'échelle (tokens)',
				trimLadderT2TokensHelp: 'Distille les résumés T1 en un seul T2 dès que leur masse combinée atteint cette valeur.',
				trimLadderT2MinBlocksLabel: 'Blocs T2 de l\'échelle',
				trimLadderT2MinBlocksHelp: 'Nombre minimal de blocs T1 actifs qu\'une distillation T2 fusionne.',
				trimLadderT3TokensLabel: 'Masse T3 de l\'échelle (tokens)',
				trimLadderT3TokensHelp: 'Condense les résumés T2 en un seul T3 dès que leur masse combinée atteint cette valeur.',
				trimLadderT3MinBlocksLabel: 'Blocs T3 de l\'échelle',
				trimLadderT3MinBlocksHelp: 'Nombre minimal de blocs T2 actifs qu\'une condensation T3 fusionne.',
				trimAdvisoryRepeatLabel: 'Intervalle de réépinglage du advisory (ms)',
				trimAdvisoryRepeatHelp: 'Mode advisory uniquement : après qu\'un nudge a été épinglé à la fin de la session, il se réépingle à la nouvelle fin tous ces ms (la bande critique le divise par deux, plancher de 45 s). Par défaut 120000.',
			},
			it: {
				badge: 'Delega autonoma',
				badgeTip: 'dsh-switchman: la dottrina di delega self-first (lavorare in sessione quando possibile, delegare solo quando opportuno) viene iniettata a runtime in ogni sessione — nessun preset integrato viene modificato, preset personalizzati inclusi',
				handoverActive: 'Handover in corso',
				handoverPhaseBackup: 'scrittura del documento di handover',
				handoverPhaseCompacting: 'compattazione del contesto',
				handoverPhaseContinuation: 'risveglio della continuazione',
				handoverActiveTip: 'Switchman sta facendo l’handover in background: scrittura del documento di handover e compattazione del contesto; finito quello, il task prosegue da solo. Una sessione ferma in questa finestra è normale.',
				visionHintNeedsPool: 'Questo modello non sa leggere le immagini: aggiungi modelli al pool multimodale nelle impostazioni di dsh-switchman, poi invia le immagini con /vision.',
				visionHintUseVision: 'Questo modello non sa leggere le immagini: inviale con /vision (instradate automaticamente al pool multimodale).',
				visionAutoConverted: 'Invio dell’immagine rifiutato: reinvio automatico via /vision (lettura dal pool multimodale).',
				settingsTitle: 'dsh-switchman',
				panelLabel: 'Switchman',
				settingsDescription: 'Configura le preferenze di dsh-switchman.',
				langSectionTitle: 'Lingua',
				langSectionDescription: 'Controlla la lingua delle risposte degli agent, dei commenti al codice e dei documenti prodotti.',
				langScopeLabel: 'Ambito della lingua',
				langScopeHelp: 'Dove vengono conservate queste preferenze linguistiche.',
				langScopeGlobal: 'Globale (questo profilo)',
				langScopeProject: 'Per progetto (.switchman/lang.json)',
				langProjectNote: 'Modalità per progetto: ogni progetto legge il proprio .switchman/lang.json; le risposte date al primo uso vengono salvate lì, e le sessioni continuano a chiedere finché il file non esiste. I tre campi sottostanti valgono solo in modalità globale.',
				langConversationLabel: 'Lingua della conversazione',
				langConversationHelp: 'La lingua in cui gli agent rispondono e discutono; se non è impostata, viene chiesta una volta al primo uso e la scelta viene ricordata.',
				langCommentsLabel: 'Lingua dei commenti al codice',
				langCommentsHelp: 'La lingua in cui gli agent scrivono i commenti al codice.',
				langDocsLabel: 'Lingua dei documenti',
				langDocsHelp: 'La lingua in cui gli agent redigono i documenti.',
				followConversation: 'Segui la lingua della conversazione',
				notSetAsk: 'Non impostata (chiedi al primo uso)',
				customLanguage: 'Personalizzata…',
				customLanguagePlaceholder: 'Nome della lingua o tag BCP',
				customLanguageRequired: 'Inserisci una lingua personalizzata (1–48 caratteri).',
				currentValue: 'Attuale: {value}',
				currentValueUnset: 'Attuale: non impostata',
				suggestedValue: 'Suggerita: {value}',
				save: 'Salva',
				saving: 'Salvataggio…',
				discard: 'Annulla le modifiche',
				saveFailed: 'Il deployment non ha accettato questi valori; sono stati lasciati a te da correggere.',
				saveConflict: 'Le impostazioni sono cambiate altrove. Scarta la bozza e riprova.',
				formLoading: 'Caricamento delle impostazioni…',
				formUnavailable: 'Questo plugin non è caricato, quindi non è configurabile al momento.',
				formReadOnly: 'Questo deployment salva le impostazioni in sola lettura.',
				dispatchSectionTitle: 'Pool di dispatch e classifica dei modelli',
				dispatchSectionDescription: 'Raggruppa i modelli in sei pool di dispatch per complessità del task e mantiene una classifica di capacità; incide solo sulla delega di dsh-switchman.',
				dispatchProgress: '{pools}/6 pool impostati · {ranked} classificati · modalità {mode}',
				poolEconomyTitle: 'Economia',
				poolEconomyDesc: 'Lavori piccoli in serie e a bassa complessità',
				poolMechanicalTitle: 'Meccanico',
				poolMechanicalDesc: 'Riscritture meccaniche e operazioni su schema',
				poolMainTitle: 'Principale',
				poolMainDesc: 'Coding di tutti i giorni e attività quotidiane',
				poolHardTitle: 'Difficile',
				poolHardDesc: 'Ragionamento complesso e refactoring su larga scala',
				poolVisionTitle: 'Visione',
				poolVisionDesc: 'Lavoro multimodale (immagini)',
				poolReviewTitle: 'Revisione',
				poolReviewDesc: 'Revisione in sola lettura e verifica indipendente',
				poolSelectAll: 'Seleziona tutto',
				poolClear: 'Azzera',
				poolEmpty: 'Nessun modello candidato',
				poolManualLabel: 'Ordine manuale',
				poolManualHelp: 'Attivo, il dispatch segue l’ordine elencato (il primo della lista = prima scelta); spento, le corsie vengono ordinate per capacità automaticamente.',
				poolManualSelected: 'Selezionati · priorità di dispatch',
				poolManualAddable: 'Aggiungi modelli',
				poolMoveTop: 'Porta in cima',
				poolMoveUp: 'Sposta su',
				poolMoveDown: 'Sposta giù',
				poolRemoveOne: 'Rimuovi',
				poolEffortFollow: 'segui la corsia',
				poolEffortLabel: 'effort',
				poolEffortHelp: 'Fissa il reasoning effort di questo modello; prevale sul default della corsia in fase di dispatch',
				catalogLoading: 'Caricamento del catalogo modelli…',
				catalogLoadFailed: 'Impossibile caricare il catalogo dei modelli.',
				catalogRetry: 'Riprova',
				catalogPartial: 'Alcuni provider di modelli non sono stati caricati; le scelte salvate restano rimovibili.',
				catalogEmpty: 'Nessun provider di modelli al momento propone un modello.',
				catalogUnavailableGroup: 'Salvati ma al momento non disponibili',
				catalogUnavailable: 'al momento non disponibile',
				unauthorizedBadge: 'non autorizzato per il dispatch esplicito dei figli nelle impostazioni DSH (subagent: selezione modelli)',
				unauthorizedHint: 'I modelli contrassegnati ⚠ non sono autorizzati in Impostazioni DSH → Subagent → selezione modelli; gli agent che li nominano esplicitamente vengono negati — autorizzali nelle impostazioni DSH, oppure lascia dispatch implicito agli agent.',
				rankTitle: 'Classifica di capacità',
				rankDescription: 'Numerati dal più forte in giù; ogni voce può ancorare una fascia S/A/B/C. L’elenco è selezioni dei pool ∪ classifica salvata; ogni modifica rende persistente l’ordine mostrato.',
				rankEmpty: 'Seleziona modelli nei pool sopra; la classifica compare da sola.',
				rankTier: 'Fascia',
				rankTierNone: '—',
				rankMoveUp: 'Sposta su',
				rankMoveDown: 'Sposta giù',
				rankRemove: 'Rimuovi dalla classifica',
				enforceLabel: 'Esecuzione',
				enforceOff: 'Off',
				enforceAdvice: 'Advice',
				enforceEnforce: 'Enforce',
				enforceHelpOff: 'Nessuna raccomandazione di pool viene iniettata nella delega.',
				enforceHelpAdvice: 'Le raccomandazioni dei pool entrano come consiglio (advice); i modelli possono discostarsene.',
				enforceHelpEnforce: 'Le raccomandazioni dei pool entrano come vincolo rigido; gli scostamenti vengono rifiutati.',
				wmSectionTitle: 'Livello dell’acqua del contesto',
				wmSectionDescription: 'Comportamento a soglie in base ai token usati: consiglio, letture col tetto e chiusura, handover automatico.',
				wmSoftLabel: 'Soglia soft',
				wmSoftHelp: 'Superata, compare un banner e conviene delegare o sistemare il contesto.',
				wmHardLabel: 'Soglia hard',
				wmHardHelp: 'Superata, il budget di lettura si stringe e conviene chiudere.',
				wmForceLabel: 'Soglia force',
				wmForceHelp: 'Superata, scrittura del documento di handover e compattazione (può essere automatica).',
				wmReadBudgetLabel: 'Budget di lettura',
				wmReadBudgetHelp: 'Budget di token per lettura; ogni turno arriva al massimo al doppio.',
				wmFoldReadCapLabel: 'Limite di lettura per operazione in modalità di riduzione',
				wmFoldReadCapHelp: 'Tetto in token per un singolo risultato read/glob/grep mentre la riduzione del contesto è attiva: un risultato che lo supera conserva l’inizio e indica come continuare nello stesso turno (prossimo offset e limit, o una query più ristretta); nulla viene rifiutato. Predefinito 8000.',
				wmNumberInvalid: 'Inserisci un numero intero di almeno {min}.',
				wmNumberInvalidMax: 'Inserisci un numero compreso tra {min} e {max}.',
				wmOrderInvalid: 'Le tre soglie devono salire rigorosamente: soft < hard < force.',
				wmDenyModeLabel: 'Comportamento alla soglia hard',
				wmNoFoldTiersLabel: 'Soglie senza piegatura',
				wmNoFoldTiersDerive: 'Deriva dai valori sopra',
				wmNoFoldTiersInherit: 'Usa invariati i valori sopra',
				wmNoFoldTiersHelpDerive:
					'Con il piegamento del contesto disattivato: force = 90% di wmForceTokens; hard = il 90% di wmHardTokens, mai sopra la soglia force derivata; soft = il minore tra wmSoftTokens e inizio sessione + 20k. Le soglie si anticipano soltanto, mai si ritardano.',
				wmNoFoldTiersHelpInherit: 'Con il piegamento del contesto disattivato, le tre soglie usano invariati i valori sopra.',
				wmDenyModeCap: 'Tetto e avviso',
				wmDenyModeDeny: 'Rifiuto secco',
				wmDenyModeHelpCap: 'Le chiamate oltre budget passano, ma viene registrato un avviso.',
				wmDenyModeHelpDeny: 'Le chiamate oltre budget vengono rifiutate sul posto.',
				wmAutoHandoverLabel: 'Handover automatico',
				wmAutoHandoverHelp: 'Alla soglia force, scrittura del documento di handover e compattazione avvengono da soli.',
				wmSubagentTitle: 'Subagent',
				wmSubagentCapLabel: 'Tetto di contesto dei subagent',
				wmSubagentCapHelp: 'Lascia i subagent usare la soglia force dedicata qui sotto; spento = seguono appieno le tre soglie sopra.',
				wmSubagentForceLabel: 'Soglia force dei subagent',
				wmSubagentForceHelp: 'Sostituisce solo la soglia force dei subagent (soft/hard restano condivise con la sessione principale); 0 segue la soglia force sopra.',
				wmSubagentWindowRatioLabel: 'Rapporto finestra del subagente',
				wmSubagentWindowRatioHelp:
					'Ridimensiona i livelli alla finestra del modello del subagente: force = min(livello statico, finestra × rapporto); soft/hard si riducono dello stesso fattore. Solo restrizione, mai allentamento.',
				wmSubagentFollowForce: 'Segui la soglia force (0)',
				wmCommands: 'Comandi: /ctx-pause sospende le azioni da livello dell’acqua · /ctx-resume le riprende · /ctx-handover scrive il documento e compatta subito.',
				trimEffortRecommended: 'Automatico (consigliato dal modello)',
				trimSideModelLabel: 'Modello di riepilogo',
				trimSideModelHelp: 'Percorso del modello per i riepiloghi. Per impostazione predefinita segue il modello della sessione, senza ereditarne il livello di ragionamento. Anche le distillazioni a livelli usano lo stesso percorso. Senza una scelta manuale, i metadati determinano il livello attivo più basso; per i modelli con il solo interruttore on/off si usa off. Se il ragionamento non è supportato o mancano i metadati, non viene inviato alcun livello e si usa il valore predefinito del modello.',
				trimFollowSession: 'Segui il modello della sessione',
				trimFoldFallbackModelLabel: 'Modello di riserva per la piegatura',
				trimFoldFallbackModelHelp: 'Se la chiamata al modello di riepilogo fallisce, si riprova con questo modello; se fallisce anche questo, la piegatura sotto pressione diventa meccanica. Il livello di ragionamento si può impostare separatamente; se vuoto, si usa la raccomandazione del modello. Scegli un modello con margine per cooldown, controllo del rischio e concorrenza, evitando di condividere l’account con la sessione principale. Vuoto = nessun fallback.',
				trimFallbackUnset: 'Non impostato (in caso di errore, passa direttamente alla piegatura meccanica)',
				trimSectionTitle: 'Riduzione del contesto',
				tabGeneral: 'Generale',
				saveConflictTabs: 'Le impostazioni sono state modificate altrove — scarta prima le modifiche non salvate di tutte le schede',
				tabInstructions: 'Istruzioni',
				tabMcp: 'MCP',
				mcpDescription: 'Configura i server del gestore MCP integrato di DSH. Questa scheda si salva da sola e ha effetto subito, senza riavvio; salvare le altre schede non tocca mai questi server.',
				tabSkills: 'Skill',
				skillsDescription: 'Le skill delle directory native (`.dsh/skills`, `.agents/skills`, `~/.dsh/skills`, `~/.agents/skills`), lette direttamente dal disco — una skill aggiunta ovunque compare subito — più quelle che il registro globale risolve; tutte scoperte automaticamente. La casella attiva o disattiva subito una skill; le skill integrate di dsh-switchman si possono spegnere ma mai eliminare; crea le tue qui sotto e modifcale o eliminale dai dettagli. Ogni azione si salva da sola e ha effetto immediato.',
				skillsInventoryTitle: 'Skill esistenti',
				skillsInventoryHelp: 'Fare clic su un nome per i dettagli; la casella la attiva o disattiva, i pulsanti la modificano o eliminano.',
				skillsInventoryEmpty: 'Nessuna skill trovata.',
				skillsRescan: 'Rileggi',
				skillsRescanning: 'Lettura…',
				skillsRescanOk: 'Lettura completata: {count} skill',
				skillsBuiltinMark: 'integrata switchman',
				skillsOriginBuiltin: 'integrata',
				skillsOriginRegistry: 'registro switchman',
				skillsOriginProjectDsh: 'progetto .dsh/skills',
				skillsOriginProjectAgents: 'progetto .agents/skills',
				skillsOriginCustom: 'directory personalizzata',
				skillsOriginUserDsh: 'utente ~/.dsh/skills',
				skillsOriginUserAgents: 'utente ~/.agents/skills',
				skillsOriginPlugin: 'plugin',
				skillsStateOn: 'attiva',
				skillsStateOff: 'disattivata',
				skillsStateLabel: 'Attiva {name}',
				skillsLockedPlugin: 'Fornita da un plugin o preset; attivala lì.',
				skillsLockedReadonly: 'Posizione di sola lettura (pacchetto, bundle app o .system); non modificabile qui.',
				skillsShadowed: 'Oscurata da una skill omonima più vicina in questo spazio di lavoro.',
				skillsHandwritten: 'Gli interruttori sono scritti a mano in SKILL.md; questa scheda non li tocca, modifica il file per attivare la skill.',
				skillsBuiltinHint: 'Integrata: si può spegnere ma non eliminare.',
				skillsProvider: 'Provider',
				skillsPath: 'File',
				skillsInvocation: 'Invocabile da',
				skillsInvModel: 'modello',
				skillsInvUser: 'utente',
				skillsInvNone: 'nessuno (disattivata)',
				skillsWhenToUse: 'Quando usarla',
				skillsNoDescription: '(nessuna descrizione)',
				skillsNoContent: '(nessun corpo)',
				skillsEdit: 'Modifica',
				skillsRemove: 'Elimina',
				skillsConfirmDelete: 'Conferma eliminazione',
				skillsNewTitle: 'Nuova skill',
				skillsFieldName: 'Nome',
				skillsFieldNameHelp: 'Lettere minuscole, cifre e singoli trattini, es. my-skill; salvata in ~/.dsh/skills/<nome>/SKILL.md ed elencata sopra una volta creata.',
				skillsFieldDescription: 'Descrizione',
				skillsFieldContent: 'Corpo (Markdown)',
				skillsFieldContentHelp: 'Il corpo di SKILL.md; il modulo gestisce name e description del frontmatter e lascia invariate le altre chiavi.',
				skillsCreate: 'Crea',
				skillsCreating: 'Creazione…',
				skillsSave: 'Salva',
				skillsSaving: 'Salvataggio…',
				skillsCancel: 'Annulla',
				skillsNoticeCreated: 'Skill «{name}» creata.',
				skillsNoticeSaved: 'Skill «{name}» salvata.',
				skillsNoticeDeleted: 'Skill «{name}» eliminata.',
				skillsToggleUnenforced: 'Il registro non ha ancora recepito il cambio; si applicherà a breve.',
				skillsErrNameRequired: 'Inserire un nome di skill.',
				skillsErrNetwork: 'L\'host dsh-switchman non è raggiungibile.',
				skillsLoading: 'Caricamento…',
				skillsUnavailable: 'Il servizio skill non è disponibile.',
				mcpLoading: 'Caricamento…',
				mcpLoadFailed: 'Impossibile caricare la configurazione MCP',
				mcpErrNetwork: 'Nessuna connessione all’host; verifica che DSH sia ancora in esecuzione.',
				mcpRetry: 'Riprova',
				mcpUnavailable: 'Il gestore MCP non è disponibile',
				mcpEmpty: 'Nessun server MCP configurato.',
				mcpName: 'Nome del server',
				mcpTransport: 'Trasporto',
				mcpAdd: 'Aggiungi',
				mcpErrName: 'Il nome deve avere 1–32 lettere, cifre, trattini bassi o trattini',
				mcpErrExists: 'Questo nome esiste già',
				mcpProbe: 'Prova',
				mcpProbing: 'Test in corso…',
				mcpRestart: 'Riavvia',
				mcpRestarted: 'riavviato',
				mcpRemove: 'Rimuovi',
				mcpCommand: 'Comando',
				mcpCommandHelp: 'Il programma eseguibile (basta un nome nel PATH); i modelli ${credential:REF} vengono espansi',
				mcpArgs: 'Argomenti',
				mcpArgsHelp: 'Separati da spazi; le virgolette raggruppano',
				mcpEnv: 'Variabili d\'ambiente',
				mcpEnvHelp: 'Un KEY=VALUE per riga; ${credential:REF} supportato',
				mcpCwd: 'Directory di lavoro',
				mcpUrl: 'URL',
				mcpUrlHelp: 'Un endpoint http:// o https://',
				mcpHeaders: 'Intestazioni',
				mcpHeadersHelp: 'Un KEY=VALUE per riga',
				mcpAdvanced: 'Avanzate',
				mcpStartupTimeout: 'Timeout di avvio (ms)',
				mcpToolCallTimeout: 'Timeout delle chiamate agli strumenti (ms, vuoto = predefinito)',
				mcpToolLoading: 'Caricamento degli strumenti',
				mcpProbeFail: 'Test non riuscito',
				mcpProbeOk: 'Test riuscito: {count} strumenti in {ms} ms',
				mcpProbeTruncated: '(elenco degli strumenti troncato)',
				mcpErrCommand: 'Inserisci un comando',
				mcpErrUrl: 'Inserisci un URL',
				mcpErrUrlInvalid: 'L\'URL deve iniziare con http:// o https://',
				mcpErrTimeout: 'Un timeout deve essere un intero positivo',
				mcpErrArgs: 'Un argomento contiene virgolette non chiuse',
				mcpErrLines: 'Ogni riga deve essere nel formato KEY=VALUE',
				mcpStatusNotSaved: 'non salvato',
				mcpStatusConnected: 'connesso',
				mcpStatusConnecting: 'connessione',
				mcpStatusReconnecting: 'riconnessione',
				mcpStatusCredentials: 'in attesa di credenziali',
				mcpStatusAuthorization: 'in attesa di autorizzazione',
				mcpStatusFailed: 'errore',
				mcpStatusDisabled: 'disattivato',
				mcpStatusClosed: 'non connesso',
				mcpTools: '{count} strumenti',
				mcpConflict: 'La configurazione è cambiata altrove; è stata caricata la versione più recente, controllala e salva di nuovo',
				mcpSaved: 'Salvato',
				mcpAddTitle: 'Aggiungere un server MCP',
				mcpAddHelp: 'Compila e prova qui un server nuovo; una volta salvato passa nell’elenco qui sopra, dove da allora si modifica.',
				mcpInventoryTitle: 'Server di questo profilo',
				mcpInventoryHelp: 'Ogni server MCP dichiarato da questo profilo: configurazione del gestore, righe server e registrazioni dei plugin. Ogni modifica qui ha effetto subito con il proprio salvataggio; un server registrato da un plugin può essere testato e riavviato qui, ma si gestisce dove quel plugin è configurato.',
				mcpInventoryEmpty: 'Questo profilo non dichiara alcun server MCP.',
				mcpRescan: 'Rileggi',
				mcpRescanning: 'Lettura in corso…',
				mcpRescanOk: 'Lettura completata: {count} server',
				mcpMarkOk: 'In salute',
				mcpMarkAlert: 'Richiede attenzione',
				mcpSourceConfig: 'configurazione',
				mcpSourceRow: 'riga server',
				mcpSourcePlugin: 'plugin',
				mcpEdit: 'Modifica',
				mcpCancel: 'Annulla',
				mcpConfirmDelete: 'Eliminare?',
				mcpEntryConflict: '{name} è cambiato dopo la lettura dell’elenco; l’elenco mostra la voce attuale: controlla e ripeti.',
				mcpPluginHint: 'Registrato da un plugin: gestisci la voce dove quel plugin è configurato.',
				mcpRowHint: 'Una riga server: disattivala con il campo “disabled” della riga; modificala qui o nel profilo.',
				tabDispatch: 'Dispatch',
				tabIntent: 'Intent',
				tabConstraints: 'Vincoli',
				tabWatermark: 'Livello',
				tabTrim: 'Trim',
				tabTeams: 'Agent Teams',
				tabMemory: 'Memoria',
				tabProjects: 'Cartelle del progetto',
				projectFoldersLabel: 'Attiva le cartelle del progetto',
				projectFoldersHelp: 'Associa le directory correlate (frontend, backend, mobile…) a ciascuno spazio di lavoro: il modello le vede in ogni sessione con il relativo livello di accesso (sola lettura / modificabile). Disattivato = nulla viene iniettato o concesso; le impostazioni qui sotto restano.',
				projectFoldersOffNote: 'La funzione è disattivata: le impostazioni qui sotto restano ma non hanno effetto.',
				projectFoldersEmpty: 'Ancora nessuno spazio di lavoro.',
				projectFoldersNone: 'Ancora nessuna cartella associata.',
				projectFoldersLoading: 'Caricamento…',
				projectFoldersUnavailable: 'Le cartelle del progetto non sono disponibili su questo host.',

				projectFoldersRetry: 'Riprova',
				projectFoldersConflict: 'Il progetto è stato modificato altrove; ricaricato, riprova.',
				projectFoldersPickFailed: 'Impossibile aprire il selettore di directory.',
				projectFoldersWriteFailed: 'La scrittura non è riuscita.',
				projectFolderAdd: 'Aggiungi cartella',
				projectFolderPicking: 'Scegli una directory…',
				projectFolderRemove: 'Rimuovi',
				projectFolderLevel: 'Livello di accesso',
				projectLevelReadOnly: 'Sola lettura',
				projectLevelEditable: 'Modificabile',
				projectFolderNative: 'Aggiunta tramite le impostazioni di progetto native di DSH',
				projectFolderMain: 'Directory principale',
				projectChip: 'Cartelle del progetto',
				memorySectionTitle: 'Memoria',
				memoryEnabledLabel: 'Attiva memoria',
				memoryEnabledHelp:
					'Quando attivo, a ogni passo viene iniettato nel contesto un indice dei ricordi del progetto corrente e globali (nome + descrizione su una riga); il modello legge o salva il testo completo su richiesta con gli strumenti sw_memory_*. Disattivato = nessuna iniezione, nessuno strumento registrato. Attivato per impostazione predefinita.',
				memoryAgentWriteLabel: 'Consenti all\'agente di scrivere in memoria',
				memoryAgentWriteHelp:
					'Quando attivo, il modello può creare, aggiornare o dimenticare ricordi tramite sw_memory_save / sw_memory_forget (al massimo 5 salvataggi per sessione; i contenuti che sembrano segreti vengono rifiutati). Disattivato = sola lettura per l\'agente; solo questa pagina può modificare.',
				memoryInjectMaxLabel: 'Limite di iniezione dell\'indice',
				memoryInjectMaxHelp:
					'Quante righe di indice dei ricordi (progetto e globale insieme) possono essere iniettate per passo. 0 = nessun indice iniettato. Ciò che supera il limite è sostituito da una singola riga di rinvio; il modello può chiamare sw_memory_list.',
				memoryTypeUser: 'Utente',
				memoryTypeFeedback: 'Feedback',
				memoryTypeProject: 'Progetto',
				memoryTypeReference: 'Riferimento',
				memoryTypeOther: 'Altro',
				memoryErrNetwork: 'L’archivio della memoria non è raggiungibile.',
				memoryEditHelp:
					'Il salvataggio conserva la versione precedente nella cronologia. Se la voce è cambiata dopo la lettura, il salvataggio viene rifiutato: ricarica e riprova.',
				memoryBtnSave: 'Salva',
				memoryBtnCancel: 'Annulla',
				memoryHistoryTitle: 'Cronologia',
				memoryHistoryEmpty: 'Nessuna versione precedente conservata.',
				memoryBtnUseVersion: 'Usa questa versione',
				memorySaved: 'Salvato.',
				memoryManagerTitle: 'Gestione memoria',
				memoryManagerHelp:
					'Sfoglia, modifica, archivia o dimentica i ricordi di un progetto. I ricordi archiviati sono iniettati nel modello; quelli da archiviare sono salvati ma non iniettati finché non li archivi o una sessione successiva non ne salva di nuovo uno; i dimenticati stanno nel Cestino. Selezionane più di uno per gestirli insieme. Le modifiche si salvano subito, senza passare dalla barra di salvataggio della pagina.',
				memoryProjectLabel: 'Progetto',
				memoryProjectGlobal: 'Globale',
				memoryProjectInboxCount: '{count} da archiviare',
				memoryInboxAlert: 'Da archiviare: {count} voci in {projects} progetto(i) — solo le memorie archiviate arrivano al prompt',
				memoryInboxDot: '{count} voci da archiviare',
				memoryInboxHandle: 'Gestisci ora',
				memoryLanguageLabel: 'Lingua delle memorie',
				memoryLanguageAuto: 'Decide il modello',
				memoryLanguageAutoOverride: 'Decide il modello (ignora l’impostazione globale)',
				memoryLanguageInherit: 'Segui l’impostazione globale',
				memoryLanguageSaved: 'Lingua delle memorie salvata; vale dalla prossima risposta',
				memoryLanguageHelp: 'Le nuove memorie vengono scritte in questa lingua. Senza impostazione decide il modello; l’impostazione di un progetto prevale su quella globale.',
				memoryBtnRefresh: 'Aggiorna',
				memoryTrashTitle: 'Cestino',
				memoryLoading: 'Caricamento ricordi…',
				memoryBtnUnpin: 'Sblocca',
				memoryBtnPin: 'Fissa',
				memoryBtnEdit: 'Modifica',
				memoryConfirmForget: 'Clicca di nuovo per dimenticare',
				memoryBtnForget: 'Dimentica',
				memoryCreateTitle: 'Nuovo ricordo',
				memoryTargetLabel: 'Salva in',
				memoryTargetProject: 'Progetto specifico',
				memoryNameLabel: 'Nome',
				memoryNameHelp: 'kebab-case, univoco per progetto',
				memoryTypeLabel: 'Tipo',
				memoryDescriptionLabel: 'Descrizione (una riga, mostrata nell’indice)',
				memoryBodyLabel: 'Contenuto',
				memoryReasonLabel: 'Motivo dell’oblio (facoltativo)',
				memoryReasonPlaceholder: 'perché questo ricordo viene scartato',
				memoryErrName: 'Inserisci prima un nome.',
				memoryErrExists: 'Esiste già un ricordo con questo nome; aprilo e modificalo.',
				memoryBtnCreate: 'Crea',
				memoryForgotten: 'Spostato nel cestino.',
				memoryTrashEmpty: 'Il cestino è vuoto.',
				memoryBtnRestore: 'Ripristina',
				memoryRestored: 'Ripristinato.',
				memoryConfirmPurge: 'Clicca di nuovo per eliminare definitivamente',
				memoryBtnPurge: 'Elimina definitivamente',
				memoryPurged: 'Eliminato definitivamente.',
				memoryTabFiled: 'Archiviati',
				memoryBtnFile: 'Archivia',
				memoryBtnUnfile: 'Disarchivia',
				memoryBatchFile: 'Archivia selezionati',
				memoryBatchUnfile: 'Disarchivia selezionati',
				memoryFiled: 'Archiviato.',
				memoryUnfiled: 'Disarchiviato.',
				memoryTabInbox: 'Da archiviare',
				memoryFiledEmpty: 'Ancora nessun ricordo archiviato.',
				memoryInboxEmpty: 'Nessun ricordo da archiviare.',
				memorySelectAll: 'Seleziona tutto',
				memoryClearSelection: 'Cancella selezione',
				memorySelectRow: 'Seleziona questo ricordo',
				memoryBatchSelected: '{n} selezionati',
				memoryBatchPin: 'Fissa la selezione',
				memoryBatchUnpin: 'Sblocca la selezione',
				memoryBatchForget: 'Dimentica la selezione',
				memoryConfirmBatchForget: 'Clicca di nuovo per dimenticare la selezione',
				memoryBatchRestore: 'Ripristina la selezione',
				memoryBatchPurge: 'Elimina definitivamente la selezione',
				memoryConfirmBatchPurge: 'Clicca di nuovo per eliminare definitivamente la selezione',
				memoryBatchDone: '{n} completati.',
				memoryBatchFailed: '{n} non riusciti: ',
				tabUnsaved: 'Non salvato',
				tabsLabel: 'Sezioni delle impostazioni',
				savedUpToDate: 'Aggiornato',
				trimModeLabel: 'Modalità di riduzione',
				trimModeHelp:
					'Quando comprimere la cronologia in riepiloghi a riposo: off = mai, advisory = il modello comprime da solo (il motore aggiunge un promemoria una tantum al system prompt), auto = riduzione automatica.',
				trimCriticalReliefLabel: 'Soccorso critico meccanico',
				trimCriticalReliefHelp: 'Attivo (predefinito): in modalità advisory, al raggiungimento della linea critica (trimAdvisoryCriticalPercent), il motore esegue una piegatura meccanica da sé (cooldown di 90 s).',
			trimVerboseLogLabel: 'Modalità debug (log dettagliato)',
			trimVerboseLogHelp: 'Disattivato per impostazione predefinita. Se attivo, ogni passo del motore, ogni valutazione di gate e ogni percorso decisionale viene scritto in decisions.log (righe debug) per la tracciabilità dei problemi; se disattivo restano solo le righe decisionali chiave. Le eccezioni vengono sempre registrate per intero, indipendentemente da questa opzione.',
		trimDockLabel: 'ripiega {pressure}% (linea {line}%)',
		trimDockTipDomain: 'Dominio del motore di ripiegamento: ultimo prompt pagato (max di view/wire) sulla finestra effettiva (limite incluso) — non la proiezione del misuratore di contesto; i due rispondono a domande diverse e non sono fatti per convergere.',
		trimDockTipMass: 'pagato {mass} / finestra {window} token',
		trimDockTipMode: 'modalità: {mode} (advisory = il modello ripiega da solo; auto = ripiega il motore)',
		trimDockTipReady: 'sollievo critico pronto: alla linea critica il motore ripiega una volta meccanicamente',
		trimDockTipCooldown: 'sollievo critico in raffreddamento, {seconds}s rimanenti',
				trimEnabledLabel: 'Attiva riduzione automatica',
				trimEnabledHelp:
					'Interruttore principale del livello di riduzione del contesto.',
				trimGrowthLabel: 'Soglia di crescita (token)',
				trimGrowthHelp:
					'Comprime quando la vista cresce di questo numero di token dall’ultima compressione.',
				trimIncrementLabel: 'Soglia di incremento (token)',
				trimIncrementHelp:
					'Numero minimo di token nuovi che un tratto comprimibile deve coprire.',
				trimPressureLabel: 'Soglia di pressione (%)',
				trimPressureHelp:
					'Comprime quando la vista in uscita raggiunge questa percentuale della finestra di contesto.',
				trimEmergencyLabel: 'Soglia di emergenza (%)',
				trimEmergencyHelp:
					'Riduzione meccanica immediata a questa percentuale della finestra.',
				trimAdvisoryLabel: 'Soglia di avviso advisory (%)',
				trimAdvisoryHelp: 'Solo in modalità advisory: al raggiungimento di questa percentuale della finestra il modello viene invitato a ripiegare da solo.',
				trimAdvisoryCriticalLabel: 'Soglia critica advisory (%)',
				trimAdvisoryCriticalHelp: 'Solo in modalità advisory: a questa percentuale l\'avviso scala a un ordine di ripiegamento in questo turno.',
				trimWindowLabel: 'Limite finestra (token)',
				trimWindowHelp: 'Le soglie di pressione/emergenza usano min(finestra del modello, limite); 0 = segue wmForceTokens.',
				trimModeOff: 'Off',
				trimModeAdvisory: 'Advisory',
				trimModeAuto: 'Auto',
				teamsSectionTitle: 'Agent Teams',
				teamsSectionDescription: 'Cambia la forma del dispatch: spento è il semplice dispatch via subagent (subentra la politica di squadra prudente di fabbrica di DSH); acceso inietta la dottrina di orchestrazione self-first e abilita gli Agent Teams.',
				teamsModeLabel: 'Modalità Agent Teams',
				teamsModeHelp: 'Attiva per impostazione predefinita. Accesa, la dottrina di orchestrazione viene iniettata e il bundle Agent Teams di DSH viene abilitato; la dottrina è self-first: il lavoro resta per impostazione predefinita in questa sessione (leggere, cercare, modificare, verificare) e viene delegato solo per igiene del contesto o per una seconda prospettiva. Con il riconoscimento dei vincoli attivo, una squadra residente viene suggerita solo con ≥2 tag strutturali (sottoattività parallele / isolamento delle autorizzazioni / collaborazione sostenuta); altrimenti sessione singola + skill on-demand restano il percorso predefinito; con i vincoli spenti, il trigger della squadra residente torna al suo testo incondizionato. I badge ⚠ di autorizzazione dei pool di dispatch compaiono solo in questa modalità.',
				syncWhitelistLabel: 'Sincronizza la whitelist dei modelli per i subagent',
				syncWhitelistHelp: 'Interruttore indipendente (non richiede la modalità Agent Teams): scrive l’unione dei sei pool nella lista di autorizzazione «Impostazioni DSH → Subagent → selezione modelli»; dsh-switchman diventa l’unica fonte di verità.',
				whitelistSyncOk: 'Sincronizzate {count} voci ({time}).',
				whitelistSyncError: 'Sincronizzazione fallita: {error}',
				whitelistSyncPending: 'In attesa di sincronizzare…',
				whitelistSyncNote: 'Le modifiche alla whitelist valgono solo per le sessioni create dopo.',
				uiSectionTitle: 'Interfaccia',
				uiSectionDescription: 'Lingua di visualizzazione dell’interfaccia del plugin stesso (badge, pannello, questa pagina di impostazioni).',
				uiLocaleLabel: 'Lingua dell’interfaccia',
				uiLocaleHelp: 'Auto segue la lingua dell’app DeepSeek Harness; scegliere una lingua forza l’interfaccia del plugin in quella lingua.',
				uiLocaleAuto: 'Auto (segui DSH)',
				intentSectionTitle: 'Instradamento per intento',
				intentSectionDescription:
					'Quando si sceglie il pseudo-modello «Auto», un piccolo classificatore instrada ogni turno al candidato migliore in base alla conversazione; con finestra di riutilizzo della cache e soglia di confidenza.',
				intentEnabledLabel: 'Attiva instradamento per intento',
				intentEnabledHelp:
					'Interruttore principale; spento = la selezione «Auto» va direttamente alla catena di riserva senza chiamate di classificazione.',
				intentClassifierRouteLabel: 'Modello classificatore',
				intentClassifierRouteHelp:
					'Route (provider + model) del piccolo modello che classifica ogni turno.',
				intentClassifierEffortLabel: 'Sforzo di ragionamento del classificatore',
				intentClassifierEffortHelp:
					'Sforzo di ragionamento fissato facoltativo; ha precedenza sul valore predefinito dell’adattatore.',
				intentClassifierKindLabel: 'Tipo di classificatore',
				intentClassifierKindHelp:
					'chat = modello di chat dal catalogo LLM; systemone = tipo di decisione con endpoint + modello personalizzati.',
				intentClassifierKindChat: 'Modello di chat (catalogo LLM)',
				intentClassifierKindSystemone: 'Decisione (endpoint+modello personalizzati)',
				intentClassifierEndpointLabel: 'Endpoint di decisione',
				intentClassifierEndpointHelp: 'URL /v1/systemone completa chiamata direttamente quando il tipo di classificatore è l\'endpoint di decisione (senza provider LLM)',
				intentSystemoneModelLabel: 'Modello dell\'endpoint di decisione',
				intentSystemoneModelHelp: 'Parametro model inviato all\'endpoint di decisione (es. d3:4b-mxfp8); testo libero, non deve stare nell\'elenco dei provider',
				intentEndpointUnset: 'Non impostato',
				intentCandidatesLabel: 'Candidati',
				intentCandidatesHelp:
					'Modelli verso cui è possibile instradare; note è una descrizione di capacità in una riga letta dal classificatore.',
				intentCandidatesEmpty:
					'Nessun candidato: configura almeno 1 candidato per consentire l’instradamento.',
				intentCandidatesAdd: 'Aggiungi candidato',
				intentCandidateRemove: 'Rimuovi candidato',
				intentCandidateEnable: 'Attiva',
				intentCandidateUnset: 'Attiva ma senza modello: esclusa dal routing; si attiva scegliendo un modello',
				intentCandidatePresetBadge: 'Preset',
				intentCandidateNotePlaceholder:
					'descrizione di capacità in una riga (per il classificatore)',
				intentCacheTtlLabel: 'Finestra di riutilizzo cache (secondi)',
				intentCacheTtlHelp:
					'In questa finestra una confidenza bassa mantiene il modello attuale e preserva la cache dei prompt del fornitore.',
				intentSwitchConfidenceLabel: 'Confidenza di cambio (0–100)',
				intentSwitchConfidenceHelp:
					'Solo con questa confidenza di classificazione è possibile abbandonare il modello attuale.',
				intentTimeoutLabel: 'Timeout di classificazione (ms)',
				intentTimeoutHelp:
					'Budget per la chiamata al classificatore; timeout o errore passano alla riserva (fail-open).',
				intentHistoryMessagesLabel: 'Messaggi di cronologia (1–20)',
				intentHistoryMessagesHelp:
					'Quanti messaggi recenti vengono passati al classificatore.',
				intentHistoryMaxCharsLabel: 'Budget di caratteri dell’estratto',
				intentContextWindowLabel: 'Finestra di contesto',
				intentContextWindowHelp: 'Finestra di contesto (token) dichiarata dal pseudo-modello Auto; determina la visualizzazione dell\'uso e la soglia di compressione. Se 0,8× la finestra scende sotto la soglia force, il valore effettivo viene innalzato automaticamente così la consegna fluida scatta prima.',
				intentHistoryMaxCharsHelp:
					'Limite totale di caratteri dell’estratto della conversazione (200–20000).',
				intentFallbackRouteLabel: 'Modello di riserva',
				intentFallbackRouteHelp:
					'In caso di errore: ultimo modello instradato → riserva → primo candidato; vuoto = primo candidato. Puoi fissare il livello di ragionamento; se omesso, si usa il valore predefinito del modello di riserva.',
				intentRouteUnset: 'Non impostato',
				intentEffortFollow: 'predefinito del modello',
				intentDockAuto: 'Auto',
				intentDockUnrouted: 'non instradato',
				intentDockUsing: 'in uso',
				intentDockDecided: 'deciso',
				intentDockUnconfigured:
					'L’instradamento per intento non è completamente configurato',
				intentDockCache: 'Finestra cache: {seconds}s rimanenti',
				intentDockOverflowRisk: 'Il candidato {model} ha una finestra di {window}k sotto la linea di consegna; può traboccare vicino al limite.',
				intentDockTipCandidates: 'candidati: {count}',
				intentDockTipOn: 'on',
				intentDockTipOff: 'off',
				intentModelLabelTrigger: 'Auto',
				intentModelLabelFull: 'Auto (instradamento per intento)',
				wmDynamicEnabledLabel: 'Watermark dinamico',
				wmDynamicEnabledHelp: 'Anticipa gli interventi del watermark sulla base dei campioni recenti; off = solo i livelli statici.',
				wmCacheAdaptiveLabel: 'Finestra cache adattiva (P90)',
				wmCacheAdaptiveHelp: 'Quando attivo (richiede il watermark dinamico sopra), la TTL della cache che alimenta il segnale di costo diventa il P90 degli intervalli recenti tra turni, limitato a un envelope di sicurezza del fornitore di 60s–600s, con fallback a 300s fissi senza campioni sufficienti; i risultati vanno solo nel log dell\'host, mai nell\'iniezione al modello.',
				wmHandoffSplitLabel: 'Suddivisione del documento di handover (min/full)',
				wmHandoffSplitHelp: 'Suddivide il documento di handover in un handoff_min obbligatorio (obiettivo, stato, passi successivi, file/comandi chiave, id dei subagenti vivi + percorsi dei report) e un\'appendice facoltativa handoff_full (profilo dei costi, cronologia delle decisioni, domande aperte); saltarlo non blocca mai l\'handover. Off = il documento singolo originale.',
				costProfileEnabledLabel: 'Precompila il profilo dei costi misurato',
				costProfileEnabledHelp: 'Quando attivo (richiede la suddivisione handover sopra e l\'auto-trim attivo), l\'appendice handoff_full viene precompilata con un profilo dei costi misurato per sessione (turni, token, quota di hit della cache, quote principali pool/modello); le dimensioni non misurabili sono indicate in una riga invece di essere stimate. Attivo per impostazione predefinita.',
				constraintsSectionTitle: 'Riconoscimento dei vincoli e annotazioni delle skill',
				constraintsSectionDescription: 'Livello advisory P0 (guida al refactoring §4.1/§4.2): riconosce vincoli come la pressione del contesto o la corrispondenza di skill e annota le skill incluse; inietta solo una riga di tag factuale e una tabella di annotazioni — il comportamento di dispatch resta invariato.',
				constraintsEnabledLabel: 'Attiva l\'iniezione dei vincoli',
				constraintsEnabledHelp: 'Quando attivo, per ogni turno può essere iniettata una riga di tag [SWITCHMAN:CONSTRAINTS] e la tabella delle skill annotate; off = ogni punto di iniezione viene reso vuoto (zero byte, nessun diff).',
				skillRegistryDirLabel: 'Directory del registro skill',
				skillRegistryDirHelp: 'Registro skill aperto (§5.2.2): una sottodirectory per ogni skill locale (SKILL.md) sotto questo percorso; i percorsi relativi si risolvono rispetto alla directory di lavoro della sessione, vuoto = <cwd>/.dsh-switchman/skills/.',
				poolFeedbackEnabledLabel: 'Ciclo di feedback dei pool',
				poolFeedbackEnabledHelp: 'Quando attivo, accanto alla tabella dei pool può essere reso un blocco [SWITCHMAN:POOLS-FEEDBACK]: livelli di skill-load per lane dalle annotazioni pool_hint (never / few / often, senza conteggi assoluti); i dati richiedono l\'iniezione dei vincoli attiva. Off = il punto di iniezione viene reso vuoto (nessun diff).',
				dispatchStatsEnabledLabel: 'Osservabilità dei risultati di dispatch',
				dispatchStatsEnabledHelp: 'Quando attivo, l\'host registra ogni dispatch di sottoagente concluso per pool×modello×skill (successo/fallimento, latenza, ripetizioni di rework) per statistiche dei pool e dispatch differenziato successivo; i conteggi arrivano solo al logger dell\'host e alle API di query — mai a una superficie di iniezione al modello. Off = zero listener, zero scritture.',
				poolDifferentiationEnabledLabel: 'Consigli di differenziazione per lane',
				poolDifferentiationEnabledHelp: 'Quando attivo, accanto alla tabella dei pool può essere reso un blocco [SWITCHMAN:POOLS-DIFF]: etichette di direzione dello sforzo per lane (raise / steady) e di confidenza di cambio (low / high) derivate dalla telemetria di dispatch (solo etichette di direzione, nessun numero); le lane sotto la soglia dei campioni sono omesse (= predefiniti globali). Solo consigli — i pin di sforzo statici e i parametri del watermark restano intatti; i dati richiedono l\'osservabilità del dispatch. Off = zero byte E zero calcolo.',
				editFeedbackEnabledLabel: 'Feedback correttivo dei fallimenti di modifica',
				editFeedbackEnabledHelp: 'Quando attivo, i fallimenti di mancata corrispondenza di edit / str_replace_editor nativi (old_str non trovato / corrispondenze multiple) vengono riscritti in feedback correttivo autosufficiente: estratti per corrispondenza con il testo esatto del file più la ricetta di retry, così il modello corregge il retry senza ulteriori round di lettura. Solo diagnostica — il matcher tollerante non scrive mai su disco; il listener è fail-open (gli errori interni lasciano passare il fallimento originale) e scatta solo su chiamate già fallite. Off = esattamente il comportamento pre-funzionalità (errori nativi grezzi).',
				wmDynamicTurnsExpectedLabel: 'Turni previsti',
				wmDynamicTurnsExpectedHelp: 'Turni previsti per raggiungere il watermark; determina l\'anticipo dinamico.',
				wmDynamicLookbackLabel: 'Campioni di lookback',
				wmDynamicLookbackHelp: 'Campioni recenti (uno per chiamata al modello) che alimentano la stima.',
				wmDynamicOutPerMLabel: 'Uscita ¥/M',
				wmDynamicOutPerMHelp: 'Prezzo per milione di token di uscita, incorporato nella stima di crescita.',
				wmDynamicAmortizationLabel: 'Ammortamento',
				wmDynamicAmortizationHelp: 'Fattore di ripartizione per costi fissi come i prompt di sistema; più alto = più conservativo.',
				trimLadderEnabledLabel: 'Fold a gradini (T1/T2/T3)',
				trimLadderEnabledHelp: 'Distilla i riassunti T1 accumulati in T2, e i T2 in T3, mantenendo piatte le sessioni lunghe.',
				trimBudgetEnabledLabel: 'Comprimi in base al budget',
				trimBudgetEnabledHelp: 'Aggiunge un target assoluto di compressione di min(target del pool, attuale × rapporto) come livello di fold extra tra pressione e crescita; la profondità del nudge advisory segue lo stesso rapporto. Off (o input inutilizzabili) = fail-open, esattamente il comportamento pre-funzionalità.',
				trimProtectTaskIntentLabel: 'Proteggi l\'intento dell\'attività',
				trimProtectTaskIntentHelp: 'Quando attivo (predefinito), il primo messaggio utente (intento dell\'attività) resta fuori dall\'intervallo di folding automatico. Disattivalo per farlo sottoporre a folding come qualsiasi altro contenuto.',
				surfaceFoldLabel: 'Invia i fold alla superficie della sessione',
				surfaceFoldHelp: 'Aggiunge eventi di sostituzione in stile host affinché i fold raggiungano il filo anche con dispatch congelati. Lascialo attivo.',
				trimStateDirLabel: 'Directory del ledger',
				trimStateDirHelp: 'Vuoto = la directory di stato del trim predefinita per host.',
				trimProtectedTailLabel: 'Coda protetta (messaggi)',
				trimProtectedTailHelp: 'Gli ultimi N messaggi non vengono mai sottoposti a folding.',
				trimMaxFoldsPerHourLabel: 'Numero massimo di fold all\'ora',
				trimMaxFoldsPerHourHelp: 'Limite di cadenza per i fold del modello laterale (i fold meccanici di emergenza sono esenti).',
				compressBudgetRatioLabel: 'Rapporto di fold per budget (0.1–0.9)',
				compressBudgetRatioHelp: 'Profondità di folding per il livello budget e il nudge advisory: target di compressione = attuale × rapporto, con minimo il budget del pool. 0.5 mantiene invariato il testo di nudge predefinito (“sotto ~50%”).',
				trimLadderT2TokensLabel: 'Massa T2 dei gradini (token)',
				trimLadderT2TokensHelp: 'Distilla i riassunti T1 in un unico T2 quando la loro massa combinata raggiunge questo valore.',
				trimLadderT2MinBlocksLabel: 'Blocchi T2 dei gradini',
				trimLadderT2MinBlocksHelp: 'Numero minimo di blocchi T1 attivi che una distillazione T2 unisce.',
				trimLadderT3TokensLabel: 'Massa T3 dei gradini (token)',
				trimLadderT3TokensHelp: 'Condensa i riassunti T2 in un unico T3 quando la loro massa combinata raggiunge questo valore.',
				trimLadderT3MinBlocksLabel: 'Blocchi T3 dei gradini',
				trimLadderT3MinBlocksHelp: 'Numero minimo di blocchi T2 attivi che una condensazione T3 unisce.',
				trimAdvisoryRepeatLabel: 'Intervallo di riaggiunzione dell\'advisory (ms)',
				trimAdvisoryRepeatHelp: 'Solo modalità advisory: dopo che un nudge è stato fissato alla coda della sessione, si riaggancia alla nuova coda ogni questi ms (la banda critica lo dimezza, minimo 45 s). Predefinito 120000.',
			},
			pt: {
				badge: 'Delegação autônoma',
				badgeTip: 'dsh-switchman: a doutrina de delegação self-first (trabalhar na sessão sempre que possível, delegar apenas quando adequado) é injetada em tempo de execução em todas as sessões — nenhum preset embutido é modificado, incluindo os personalizados',
				handoverActive: 'Handover em andamento',
				handoverPhaseBackup: 'escrevendo documento de handover',
				handoverPhaseCompacting: 'compactação do contexto',
				handoverPhaseContinuation: 'despertar da continuação',
				handoverActiveTip: 'O Switchman está fazendo o handover em segundo plano: escrita do documento de handover e compactação do contexto; ao terminar, a tarefa continua automaticamente. Uma sessão parada durante essa janela é esperada.',
				visionHintNeedsPool: 'Este modelo não sabe ler imagens: adicione modelos ao pool multimodal nas configurações do dsh-switchman e depois envie imagens com /vision.',
				visionHintUseVision: 'Este modelo não sabe ler imagens: envie-as com /vision (roteadas automaticamente para o pool multimodal).',
				visionAutoConverted: 'Envio da imagem recusado: reenvio automático via /vision (leitura pelo pool multimodal).',
				settingsTitle: 'dsh-switchman',
				panelLabel: 'Switchman',
				settingsDescription: 'Configure as preferências do dsh-switchman.',
				langSectionTitle: 'Idioma',
				langSectionDescription: 'Controla o idioma das respostas dos agents, dos comentários de código e dos documentos redigidos.',
				langScopeLabel: 'Escopo do idioma',
				langScopeHelp: 'Onde essas preferências de idioma ficam guardadas.',
				langScopeGlobal: 'Global (este perfil)',
				langScopeProject: 'Por projeto (.switchman/lang.json)',
				langProjectNote: 'Modo por projeto: cada projeto lê o próprio .switchman/lang.json; as respostas do primeiro uso são salvas lá, e as sessões perguntam até o arquivo existir. Os três campos abaixo valem apenas no modo global.',
				langConversationLabel: 'Idioma da conversa',
				langConversationHelp: 'O idioma em que os agents respondem e discutem; sem valor definido, perguntam uma vez no primeiro uso e a escolha fica guardada.',
				langCommentsLabel: 'Idioma dos comentários de código',
				langCommentsHelp: 'O idioma em que os agents escrevem comentários de código.',
				langDocsLabel: 'Idioma dos documentos',
				langDocsHelp: 'O idioma em que os agents redigem documentos.',
				followConversation: 'Seguir o idioma da conversa',
				notSetAsk: 'Não definido (perguntar no primeiro uso)',
				customLanguage: 'Personalizado…',
				customLanguagePlaceholder: 'Nome de idioma ou tag BCP',
				customLanguageRequired: 'Informe um idioma personalizado (1–48 caracteres).',
				currentValue: 'Atual: {value}',
				currentValueUnset: 'Atual: não definido',
				suggestedValue: 'Sugerido: {value}',
				save: 'Salvar',
				saving: 'Salvando…',
				discard: 'Descartar alterações',
				saveFailed: 'O deployment não aceitou estes valores; eles ficaram para você corrigir.',
				saveConflict: 'As configurações mudaram em outro lugar. Descarte o rascunho e tente de novo.',
				formLoading: 'Carregando configurações…',
				formUnavailable: 'Este plugin não está carregado, então não pode ser configurado agora.',
				formReadOnly: 'Este deployment guarda as configurações em modo somente leitura.',
				dispatchSectionTitle: 'Pools de despacho e ranking de modelos',
				dispatchSectionDescription: 'Agrupa os modelos em seis pools de despacho por complexidade da tarefa e mantém um ranking de capacidade; afeta apenas o despacho do dsh-switchman.',
				dispatchProgress: '{pools}/6 pools definidos · {ranked} no ranking · modo {mode}',
				poolEconomyTitle: 'Economia',
				poolEconomyDesc: 'Tarefas leves em lote e de baixa complexidade',
				poolMechanicalTitle: 'Mecânico',
				poolMechanicalDesc: 'Reescritas mecânicas e operações de molde',
				poolMainTitle: 'Principal',
				poolMainDesc: 'Codificação do dia a dia e tarefas correntes',
				poolHardTitle: 'Difícil',
				poolHardDesc: 'Raciocínio pesado e refatoração em grande escala',
				poolVisionTitle: 'Visão',
				poolVisionDesc: 'Trabalho multimodal (imagens)',
				poolReviewTitle: 'Revisão',
				poolReviewDesc: 'Revisão somente leitura e verificação independente',
				poolSelectAll: 'Marcar todos',
				poolClear: 'Limpar',
				poolEmpty: 'Nenhum modelo candidato',
				poolManualLabel: 'Ordem manual',
				poolManualHelp: 'Ligado, o despacho segue a ordem listada (o primeiro = primeira escolha); desligado, as faixas são ordenadas por capacidade automaticamente.',
				poolManualSelected: 'Selecionados · prioridade de despacho',
				poolManualAddable: 'Adicionar modelos',
				poolMoveTop: 'Mover para o topo',
				poolMoveUp: 'Mover para cima',
				poolMoveDown: 'Mover para baixo',
				poolRemoveOne: 'Remover',
				poolEffortFollow: 'seguir a faixa',
				poolEffortLabel: 'effort',
				poolEffortHelp: 'Fixa o reasoning effort deste modelo; sobrepõe o padrão da faixa no despacho',
				catalogLoading: 'Carregando o catálogo de modelos…',
				catalogLoadFailed: 'Não foi possível carregar o catálogo de modelos.',
				catalogRetry: 'Tentar de novo',
				catalogPartial: 'Alguns provedores de modelos não foram carregados; as escolhas salvas continuam removíveis.',
				catalogEmpty: 'Nenhum provedor de modelos anuncia um modelo no momento.',
				catalogUnavailableGroup: 'Salvos, mas indisponíveis no momento',
				catalogUnavailable: 'indisponível no momento',
				unauthorizedBadge: 'não autorizado para despacho explícito de filhos nas configurações do DSH (subagents: seleção de modelos)',
				unauthorizedHint: 'Modelos marcados com ⚠ não estão autorizados em Configurações do DSH → Subagents → seleção de modelos; agents que os nomearem explicitamente serão negados — autorize-os nas configurações do DSH, ou deixe os agents despachar implicitamente.',
				rankTitle: 'Ranking de capacidade',
				rankDescription: 'Numerados do mais forte para baixo; cada entrada pode ancorar um nível S/A/B/C. A lista é seleção dos pools ∪ ranking salvo; qualquer edição persiste a ordem exibida.',
				rankEmpty: 'Marque modelos nos pools acima; o ranking aparece sozinho.',
				rankTier: 'Nível',
				rankTierNone: '—',
				rankMoveUp: 'Mover para cima',
				rankMoveDown: 'Mover para baixo',
				rankRemove: 'Remover do ranking',
				enforceLabel: 'Execução',
				enforceOff: 'Off',
				enforceAdvice: 'Advice',
				enforceEnforce: 'Enforce',
				enforceHelpOff: 'Nenhuma orientação de pool é injetada no despacho.',
				enforceHelpAdvice: 'A orientação dos pools entra como conselho (advice); os modelos podem desviar.',
				enforceHelpEnforce: 'A orientação dos pools entra como restrição rígida; desvios são recusados.',
				wmSectionTitle: 'Nível de água do contexto',
				wmSectionDescription: 'Comportamento em degraus conforme o uso de tokens: conselho, leituras com teto e encerramento, handover automático.',
				wmSoftLabel: 'Limiar soft',
				wmSoftHelp: 'Além dele, aparece um banner e delegar ou arrumar o contexto é recomendado.',
				wmHardLabel: 'Limiar hard',
				wmHardHelp: 'Além dele, o orçamento de leitura aperta e convém encerrar.',
				wmForceLabel: 'Limiar force',
				wmForceHelp: 'Além dele, escrita do documento de handover e compactação (pode ser automática).',
				wmReadBudgetLabel: 'Orçamento de leitura',
				wmReadBudgetHelp: 'Orçamento de tokens por leitura; cada turno se limita ao dobro disso.',
				wmFoldReadCapLabel: 'Limite de leitura por operação no modo de corte',
				wmFoldReadCapHelp: 'Teto em tokens para um único resultado de read/glob/grep enquanto o corte de contexto está ativo: um resultado que o exceda mantém o início e indica como continuar no mesmo turno (próximo offset e limit, ou uma consulta mais estreita); nada é recusado. Padrão 8000.',
				wmNumberInvalid: 'Informe um número inteiro de {min} ou mais.',
				wmNumberInvalidMax: 'Informe um número entre {min} e {max}.',
				wmOrderInvalid: 'Os três limiares devem subir estritamente: soft < hard < force.',
				wmDenyModeLabel: 'Comportamento no limiar hard',
				wmNoFoldTiersLabel: 'Níveis sem dobragem',
				wmNoFoldTiersDerive: 'Derivar dos valores acima',
				wmNoFoldTiersInherit: 'Usar os valores acima sem alteração',
				wmNoFoldTiersHelpDerive:
					'Enquanto a dobragem de contexto estiver desligada: force = 90% de wmForceTokens; hard = 90% de wmHardTokens, nunca acima do force derivado; soft = o menor entre wmSoftTokens e início da sessão + 20k. Os níveis só avançam, nunca atrasam.',
				wmNoFoldTiersHelpInherit: 'Enquanto a dobragem de contexto estiver desligada, os três níveis usam sem alteração os valores acima.',
				wmDenyModeCap: 'Limitar e avisar',
				wmDenyModeDeny: 'Negar na hora',
				wmDenyModeHelpCap: 'Chamadas acima do orçamento passam, mas um aviso é registrado.',
				wmDenyModeHelpDeny: 'Chamadas acima do orçamento são negadas na hora.',
				wmAutoHandoverLabel: 'Handover automático',
				wmAutoHandoverHelp: 'No limiar force, a escrita do documento de handover e a compactação acontecem sozinhas.',
				wmSubagentTitle: 'Subagents',
				wmSubagentCapLabel: 'Teto de contexto dos subagents',
				wmSubagentCapHelp: 'Deixa os subagents usar o limiar force dedicado abaixo; desligado = seguem integralmente os três limiares acima.',
				wmSubagentForceLabel: 'Limiar force dos subagents',
				wmSubagentForceHelp: 'Sobrepõe apenas o limiar force dos subagents (soft/hard são compartilhados com a sessão principal); 0 segue o limiar force acima.',
				wmSubagentWindowRatioLabel: 'Razão de janela do subagente',
				wmSubagentWindowRatioHelp:
					'Escala os níveis para a janela do próprio modelo do subagente: force = min(nível estático, janela × razão); soft/hard encolhem pelo mesmo fator. Apenas aperta, nunca afrouxa.',
				wmSubagentFollowForce: 'Seguir o limiar force (0)',
				wmCommands: 'Comandos: /ctx-pause suspende as ações de nível de água · /ctx-resume as retoma · /ctx-handover escreve o documento e compacta agora.',
				trimEffortRecommended: 'Automático (recomendação do modelo)',
				trimSideModelLabel: 'Modelo de resumo',
				trimSideModelHelp: 'Rota do modelo para os resumos. Por padrão, segue o modelo da sessão, mas não herda o nível de raciocínio dessa chamada. As destilações em níveis usam a mesma rota. Sem escolha manual, os metadados selecionam o nível ativo mais baixo; para modelos com apenas a opção de ligar/desligar o raciocínio, usa-se off. Se o raciocínio não for compatível ou faltarem metadados, nenhum nível é enviado e vale o padrão do modelo.',
				trimFollowSession: 'Seguir o modelo da sessão',
				trimFoldFallbackModelLabel: 'Modelo de reserva para dobra',
				trimFoldFallbackModelHelp: 'Se a chamada do modelo de resumo falhar, tenta novamente com este modelo; se também falhar, a dobra por pressão passa a ser mecânica. O nível de raciocínio pode ser definido separadamente; se ficar vazio, usa-se a recomendação deste modelo. Escolha um modelo com margem para cooldown, controle de risco e concorrência, evitando compartilhar a conta com a sessão principal. Vazio = sem fallback.',
				trimFallbackUnset: 'Não configurado (em caso de falha, usar dobra mecânica diretamente)',
				trimSectionTitle: 'Corte de contexto',
				tabGeneral: 'Geral',
				saveConflictTabs: 'As configurações foram alteradas em outro lugar — descarte primeiro as alterações não salvas de todas as abas',
				tabInstructions: 'Instruções',
				tabMcp: 'MCP',
				mcpDescription: 'Configure os servidores do gerenciador MCP integrado do DSH. Esta aba é salva por conta própria e entra em vigor imediatamente, sem reiniciar; salvar as outras abas nunca afeta estes servidores.',
				tabSkills: 'Skills',
				skillsDescription: 'As skills dos diretórios nativos (`.dsh/skills`, `.agents/skills`, `~/.dsh/skills`, `~/.agents/skills`), lidas direto do disco — uma skill adicionada em qualquer lugar aparece na hora — mais as que o registro global resolve; todas descobertas automaticamente. A caixa alterna uma skill na hora; as skills integradas do dsh-switchman podem ser desligadas, mas nunca excluídas; crie as suas abaixo e edite-as ou exclua-as nos detalhes. Cada ação é salva por conta própria e entra em vigor imediatamente.',
				skillsInventoryTitle: 'Skills existentes',
				skillsInventoryHelp: 'Clique em um nome para ver os detalhes; a caixa a ativa ou desativa, os botões a editam ou excluem.',
				skillsInventoryEmpty: 'Nenhuma skill encontrada.',
				skillsRescan: 'Examinar de novo',
				skillsRescanning: 'Examinando…',
				skillsRescanOk: 'Exame concluído: {count} skills',
				skillsBuiltinMark: 'integrada do switchman',
				skillsOriginBuiltin: 'integrada',
				skillsOriginRegistry: 'registro do switchman',
				skillsOriginProjectDsh: 'projeto .dsh/skills',
				skillsOriginProjectAgents: 'projeto .agents/skills',
				skillsOriginCustom: 'diretório personalizado',
				skillsOriginUserDsh: 'usuário ~/.dsh/skills',
				skillsOriginUserAgents: 'usuário ~/.agents/skills',
				skillsOriginPlugin: 'plugin',
				skillsStateOn: 'ligada',
				skillsStateOff: 'desligada',
				skillsStateLabel: 'Ativar {name}',
				skillsLockedPlugin: 'Fornecida por um plugin ou preset; alterne lá.',
				skillsLockedReadonly: 'Local somente leitura (pacote, bundle do app ou .system); não pode ser alterado aqui.',
				skillsShadowed: 'Encoberta por uma skill mais próxima com o mesmo nome neste espaço de trabalho.',
				skillsHandwritten: 'Os interruptores estão escritos à mão no SKILL.md; esta aba não os toca, edite o arquivo para ativar a skill.',
				skillsBuiltinHint: 'Integrada: pode ser desligada, mas não excluída.',
				skillsProvider: 'Provedor',
				skillsPath: 'Arquivo',
				skillsInvocation: 'Invocável por',
				skillsInvModel: 'modelo',
				skillsInvUser: 'usuário',
				skillsInvNone: 'ninguém (desligada)',
				skillsWhenToUse: 'Quando usar',
				skillsNoDescription: '(sem descrição)',
				skillsNoContent: '(sem corpo)',
				skillsEdit: 'Editar',
				skillsRemove: 'Excluir',
				skillsConfirmDelete: 'Confirmar exclusão',
				skillsNewTitle: 'Nova skill',
				skillsFieldName: 'Nome',
				skillsFieldNameHelp: 'Letras minúsculas, dígitos e hífens simples, ex. my-skill; salva em ~/.dsh/skills/<nome>/SKILL.md e listada acima assim que criada.',
				skillsFieldDescription: 'Descrição',
				skillsFieldContent: 'Corpo (Markdown)',
				skillsFieldContentHelp: 'O corpo da SKILL.md; o formulário mantém name e description do frontmatter e preserva as demais chaves como estão.',
				skillsCreate: 'Criar',
				skillsCreating: 'Criando…',
				skillsSave: 'Salvar',
				skillsSaving: 'Salvando…',
				skillsCancel: 'Cancelar',
				skillsNoticeCreated: 'Skill "{name}" criada.',
				skillsNoticeSaved: 'Skill "{name}" salva.',
				skillsNoticeDeleted: 'Skill "{name}" excluída.',
				skillsToggleUnenforced: 'O registro ainda não aplicou a alternância; ela entra em vigor em instantes.',
				skillsErrNameRequired: 'Informe um nome de skill.',
				skillsErrNetwork: 'Não é possível alcançar o host dsh-switchman.',
				skillsLoading: 'Carregando…',
				skillsUnavailable: 'O serviço de skills está indisponível.',
				mcpLoading: 'Carregando…',
				mcpLoadFailed: 'Falha ao carregar a configuração MCP',
				mcpErrNetwork: 'Sem conexão com o host; verifique se o DSH ainda está em execução.',
				mcpRetry: 'Tentar novamente',
				mcpUnavailable: 'O gerenciador MCP está indisponível',
				mcpEmpty: 'Nenhum servidor MCP configurado ainda.',
				mcpName: 'Nome do servidor',
				mcpTransport: 'Transporte',
				mcpAdd: 'Adicionar',
				mcpErrName: 'O nome deve ter 1–32 letras, dígitos, sublinhados ou hífens',
				mcpErrExists: 'Esse nome já existe',
				mcpProbe: 'Testar',
				mcpProbing: 'Testando…',
				mcpRestart: 'Reiniciar',
				mcpRestarted: 'reiniciado',
				mcpRemove: 'Remover',
				mcpCommand: 'Comando',
				mcpCommandHelp: 'O executável (um nome no PATH basta); modelos ${credential:REF} são expandidos',
				mcpArgs: 'Argumentos',
				mcpArgsHelp: 'Separados por espaços; aspas agrupam',
				mcpEnv: 'Variáveis de ambiente',
				mcpEnvHelp: 'Um KEY=VALUE por linha; ${credential:REF} suportado',
				mcpCwd: 'Diretório de trabalho',
				mcpUrl: 'URL',
				mcpUrlHelp: 'Um ponto de extremidade http:// ou https://',
				mcpHeaders: 'Cabeçalhos',
				mcpHeadersHelp: 'Um KEY=VALUE por linha',
				mcpAdvanced: 'Avançado',
				mcpStartupTimeout: 'Tempo limite de inicialização (ms)',
				mcpToolCallTimeout: 'Tempo limite das chamadas de ferramenta (ms, vazio = padrão)',
				mcpToolLoading: 'Carregamento de ferramentas',
				mcpProbeFail: 'Falha no teste',
				mcpProbeOk: 'Teste aprovado: {count} ferramentas em {ms} ms',
				mcpProbeTruncated: '(lista de ferramentas truncada)',
				mcpErrCommand: 'Informe um comando',
				mcpErrUrl: 'Informe uma URL',
				mcpErrUrlInvalid: 'A URL deve começar com http:// ou https://',
				mcpErrTimeout: 'Um tempo limite deve ser um inteiro positivo',
				mcpErrArgs: 'Um argumento tem aspas não fechadas',
				mcpErrLines: 'Cada linha deve estar no formato KEY=VALUE',
				mcpStatusNotSaved: 'não salvo',
				mcpStatusConnected: 'conectado',
				mcpStatusConnecting: 'conectando',
				mcpStatusReconnecting: 'reconectando',
				mcpStatusCredentials: 'aguardando credenciais',
				mcpStatusAuthorization: 'aguardando autorização',
				mcpStatusFailed: 'falhou',
				mcpStatusDisabled: 'desativado',
				mcpStatusClosed: 'desconectado',
				mcpTools: '{count} ferramentas',
				mcpConflict: 'A configuração mudou em outro lugar; a versão mais recente foi carregada, revise e salve novamente',
				mcpSaved: 'Salvo',
				mcpAddTitle: 'Adicionar um servidor MCP',
				mcpAddHelp: 'Preencha e teste aqui um servidor novo; ao salvar, ele passa para a lista acima, onde passa a ser editado.',
				mcpInventoryTitle: 'Servidores deste perfil',
				mcpInventoryHelp: 'Cada servidor MCP que este perfil declara: configuração do gerenciador, linhas de servidor e registros de plugins. Cada alteração aqui entra em vigor imediatamente com seu próprio salvamento; um servidor registrado por um plugin pode ser testado e reiniciado aqui, mas é gerenciado onde esse plugin é configurado.',
				mcpInventoryEmpty: 'Este perfil não declara nenhum servidor MCP.',
				mcpRescan: 'Examinar novamente',
				mcpRescanning: 'Examinando novamente…',
				mcpRescanOk: 'Exame concluído: {count} servidores',
				mcpMarkOk: 'Em bom estado',
				mcpMarkAlert: 'Requer atenção',
				mcpSourceConfig: 'configuração',
				mcpSourceRow: 'linha de servidor',
				mcpSourcePlugin: 'plugin',
				mcpEdit: 'Editar',
				mcpCancel: 'Cancelar',
				mcpConfirmDelete: 'Excluir?',
				mcpEntryConflict: '{name} mudou desde a listagem; a lista mostra a entrada atual — revise e repita.',
				mcpPluginHint: 'Registrado por um plugin: gerencie a entrada onde esse plugin é configurado.',
				mcpRowHint: 'Uma linha de servidor: desative-a com o campo “disabled” da linha; edite-a aqui ou no perfil.',
				tabDispatch: 'Despacho',
				tabIntent: 'Intenção',
				tabConstraints: 'Restrições',
				tabWatermark: 'Nível',
				tabTrim: 'Corte',
				tabTeams: 'Agent Teams',
				tabMemory: 'Memória',
				tabProjects: 'Pastas do projeto',
				projectFoldersLabel: 'Ativar pastas do projeto',
				projectFoldersHelp: 'Associe diretórios relacionados (frontend, backend, mobile…) a cada espaço de trabalho: o modelo os vê em cada sessão com o nível de acesso (somente leitura / editável). Desativado = nada é injetado ou concedido; as configurações abaixo são mantidas.',
				projectFoldersOffNote: 'O recurso está desativado: as configurações abaixo são mantidas, mas não têm efeito.',
				projectFoldersEmpty: 'Ainda não há espaços de trabalho.',
				projectFoldersNone: 'Ainda não há pastas associadas.',
				projectFoldersLoading: 'Carregando…',
				projectFoldersUnavailable: 'As pastas do projeto não estão disponíveis neste host.',

				projectFoldersRetry: 'Tentar novamente',
				projectFoldersConflict: 'O projeto foi alterado em outro lugar; recarregado, tente novamente.',
				projectFoldersPickFailed: 'Não foi possível abrir o seletor de diretórios.',
				projectFoldersWriteFailed: 'A gravação falhou.',
				projectFolderAdd: 'Adicionar pasta',
				projectFolderPicking: 'Escolha um diretório…',
				projectFolderRemove: 'Remover',
				projectFolderLevel: 'Nível de acesso',
				projectLevelReadOnly: 'Somente leitura',
				projectLevelEditable: 'Editável',
				projectFolderNative: 'Adicionada pelas configurações de projeto nativas do DSH',
				projectFolderMain: 'Diretório principal',
				projectChip: 'Pastas do projeto',
				memorySectionTitle: 'Memória',
				memoryEnabledLabel: 'Ativar memória',
				memoryEnabledHelp:
					'Quando ativada, cada passo injeta no contexto um índice das memórias do projeto atual e globais (nome + descrição de uma linha); o modelo lê ou salva o texto completo sob demanda com as ferramentas sw_memory_*. Desativada = nada é injetado e nenhuma ferramenta é registrada. Ativada por padrão.',
				memoryAgentWriteLabel: 'Permitir que o agente grave na memória',
				memoryAgentWriteHelp:
					'Quando ativada, o modelo pode criar, atualizar ou esquecer memórias por meio de sw_memory_save / sw_memory_forget (no máximo 5 gravações por sessão; conteúdo com aparência de segredo é recusado). Desativada = somente leitura para o agente; só esta página pode editar.',
				memoryInjectMaxLabel: 'Limite de injeção do índice',
				memoryInjectMaxHelp:
					'Quantas linhas de índice de memórias (projeto e global juntos) podem ser injetadas por passo. 0 = não injetar índice. O que exceder o limite é substituído por uma única linha de aviso; o modelo pode chamar sw_memory_list.',
				memoryTypeUser: 'Usuário',
				memoryTypeFeedback: 'Feedback',
				memoryTypeProject: 'Projeto',
				memoryTypeReference: 'Referência',
				memoryTypeOther: 'Outros',
				memoryErrNetwork: 'Não foi possível acessar o armazenamento de memória.',
				memoryEditHelp:
					'Ao salvar, a versão anterior fica no histórico. Se a entrada mudou desde a leitura, o salvamento é recusado: recarregue e tente de novo.',
				memoryBtnSave: 'Salvar',
				memoryBtnCancel: 'Cancelar',
				memoryHistoryTitle: 'Histórico',
				memoryHistoryEmpty: 'Nenhuma versão anterior conservada.',
				memoryBtnUseVersion: 'Usar esta versão',
				memorySaved: 'Salvo.',
				memoryManagerTitle: 'Gerenciador de memória',
				memoryManagerHelp:
					'Explore, edite, arquive ou esqueça as memórias de um projeto. As arquivadas são injetadas no modelo; as de Para arquivar estão salvas, mas não são injetadas até você arquivá-las ou uma sessão posterior salvar uma delas de novo; as esquecidas estão na Lixeira. Marque várias para tratar de uma vez. As alterações salvam imediatamente, sem passar pela barra de salvar da página.',
				memoryProjectLabel: 'Projeto',
				memoryProjectGlobal: 'Global',
				memoryProjectInboxCount: '{count} a arquivar',
				memoryInboxAlert: 'A arquivar: {count} entradas em {projects} projeto(s) — só as memórias arquivadas chegam ao prompt',
				memoryInboxDot: '{count} entradas a arquivar',
				memoryInboxHandle: 'Tratar agora',
				memoryLanguageLabel: 'Idioma da memória',
				memoryLanguageAuto: 'O modelo decide',
				memoryLanguageAutoOverride: 'O modelo decide (ignora a configuração global)',
				memoryLanguageInherit: 'Seguir a configuração global',
				memoryLanguageSaved: 'Idioma da memória salvo; vale a partir da próxima resposta',
				memoryLanguageHelp: 'Novas memórias são escritas neste idioma. Sem configuração o modelo decide; a configuração de um projeto prevalece sobre a global.',
				memoryBtnRefresh: 'Atualizar',
				memoryTrashTitle: 'Lixeira',
				memoryLoading: 'Carregando memórias…',
				memoryBtnUnpin: 'Desafixar',
				memoryBtnPin: 'Fixar',
				memoryBtnEdit: 'Editar',
				memoryConfirmForget: 'Clique de novo para esquecer',
				memoryBtnForget: 'Esquecer',
				memoryCreateTitle: 'Nova memória',
				memoryTargetLabel: 'Salvar em',
				memoryTargetProject: 'Projeto específico',
				memoryNameLabel: 'Nome',
				memoryNameHelp: 'kebab-case, único por projeto',
				memoryTypeLabel: 'Tipo',
				memoryDescriptionLabel: 'Descrição (uma linha, aparece no índice)',
				memoryBodyLabel: 'Conteúdo',
				memoryReasonLabel: 'Motivo do esquecimento (opcional)',
				memoryReasonPlaceholder: 'por que esta memória é descartada',
				memoryErrName: 'Informe um nome primeiro.',
				memoryErrExists: 'Já existe uma memória com este nome; abra-a e edite.',
				memoryBtnCreate: 'Criar',
				memoryForgotten: 'Movido para a lixeira.',
				memoryTrashEmpty: 'A lixeira está vazia.',
				memoryBtnRestore: 'Restaurar',
				memoryRestored: 'Restaurado.',
				memoryConfirmPurge: 'Clique de novo para excluir definitivamente',
				memoryBtnPurge: 'Excluir definitivamente',
				memoryPurged: 'Excluído definitivamente.',
				memoryTabFiled: 'Arquivadas',
				memoryBtnFile: 'Arquivar',
				memoryBtnUnfile: 'Desarquivar',
				memoryBatchFile: 'Arquivar selecionadas',
				memoryBatchUnfile: 'Desarquivar selecionadas',
				memoryFiled: 'Arquivada.',
				memoryUnfiled: 'Desarquivada.',
				memoryTabInbox: 'Para arquivar',
				memoryFiledEmpty: 'Ainda não há memórias arquivadas.',
				memoryInboxEmpty: 'Nenhuma memória para arquivar.',
				memorySelectAll: 'Selecionar tudo',
				memoryClearSelection: 'Limpar seleção',
				memorySelectRow: 'Selecionar esta memória',
				memoryBatchSelected: '{n} selecionadas',
				memoryBatchPin: 'Fixar selecionadas',
				memoryBatchUnpin: 'Desafixar selecionadas',
				memoryBatchForget: 'Esquecer selecionadas',
				memoryConfirmBatchForget: 'Clique de novo para esquecer as selecionadas',
				memoryBatchRestore: 'Restaurar selecionadas',
				memoryBatchPurge: 'Excluir selecionadas definitivamente',
				memoryConfirmBatchPurge: 'Clique de novo para excluir as selecionadas definitivamente',
				memoryBatchDone: '{n} concluídas.',
				memoryBatchFailed: '{n} falharam: ',
				tabUnsaved: 'Não salvo',
				tabsLabel: 'Seções de configurações',
				savedUpToDate: 'Atualizado',
				trimModeLabel: 'Modo de corte',
				trimModeHelp:
					'Quando dobrar o histórico em resumos na ociosidade: off = nunca, advisory = o modelo dobra por si (o motor acrescenta um aviso pontual ao system prompt), auto = dobra automática.',
				trimCriticalReliefLabel: 'Alívio crítico mecânico',
				trimCriticalReliefHelp: 'Ligado (padrão): no modo advisory, ao atingir a linha crítica (trimAdvisoryCriticalPercent), o motor dobra mecanicamente uma vez por si (arrefecimento de 90 s).',
			trimVerboseLogLabel: 'Modo de depuração (registro detalhado)',
			trimVerboseLogHelp: 'Desligado por padrão. Ativado, cada passo do motor, avaliação de portão e caminho de decisão é gravado no decisions.log (linhas debug) para rastrear problemas; desligado, apenas as linhas-chave de decisão são mantidas. Exceções sempre registram detalhes completos, independentemente desta opção.',
		trimDockLabel: 'dobrar {pressure}% (linha {line}%)',
		trimDockTipDomain: 'Domínio do motor de dobra: último prompt pago (máx de view/wire) sobre a janela efetiva (limite incluído) — não a projeção do medidor de contexto; ambos respondem perguntas diferentes e não estão feitos para convergir.',
		trimDockTipMass: 'pago {mass} / janela {window} tokens',
		trimDockTipMode: 'modo: {mode} (advisory = o modelo dobra; auto = o motor dobra)',
		trimDockTipReady: 'alívio crítico pronto: na linha crítica o motor dobra uma vez mecanicamente',
		trimDockTipCooldown: 'alívio crítico em arrefecimento, faltam {seconds}s',
				trimEnabledLabel: 'Ativar corte automático',
				trimEnabledHelp:
					'Interruptor principal da camada de corte de contexto.',
				trimGrowthLabel: 'Limiar de crescimento (tokens)',
				trimGrowthHelp:
					'Dobra quando a visualização crescer essa quantidade de tokens desde a última dobra.',
				trimIncrementLabel: 'Limiar de incremento (tokens)',
				trimIncrementHelp:
					'Mínimo de tokens novos que um trecho dobrável deve cobrir.',
				trimPressureLabel: 'Limiar de pressão (%)',
				trimPressureHelp:
					'Dobra quando a visualização de saída atinge essa porcentagem da janela de contexto.',
				trimEmergencyLabel: 'Limiar de emergência (%)',
				trimEmergencyHelp:
					'Dobra mecânica imediata nessa porcentagem da janela.',
				trimAdvisoryLabel: 'Limiar de aviso advisory (%)',
				trimAdvisoryHelp: 'Apenas no modo advisory: ao atingir esta percentagem da janela, o modelo é incentivado a dobrar-se por si.',
				trimAdvisoryCriticalLabel: 'Limiar crítico advisory (%)',
				trimAdvisoryCriticalHelp: 'Apenas no modo advisory: nesta percentagem o aviso escala para uma ordem de dobragem neste turno.',
				trimWindowLabel: 'Limite de janela (tokens)',
				trimWindowHelp: 'Os níveis de pressão e emergência usam min(janela do modelo, limite); 0 = segue wmForceTokens.',
				trimModeOff: 'Off',
				trimModeAdvisory: 'Advisory',
				trimModeAuto: 'Auto',
				teamsSectionTitle: 'Agent Teams',
				teamsSectionDescription: 'Muda o formato do despacho: desligado é o despacho simples via subagent (entra a política conservadora de equipe de fábrica do DSH); ligado injeta a doutrina de orquestração self-first e habilita os Agent Teams.',
				teamsModeLabel: 'Modo Agent Teams',
				teamsModeHelp: 'Ligado por padrão. Ligado, a doutrina de orquestração é injetada e o bundle Agent Teams do DSH fica habilitado; a doutrina é self-first: o trabalho fica por padrão nesta sessão (ler, buscar, editar, verificar) e só é delegado por higiene de contexto ou para uma segunda perspectiva. Com o reconhecimento de restrições ativo, uma equipe residente só é sugerida com ≥2 etiquetas estruturais (subtarefas paralelas / isolamento de permissões / colaboração sustentada); caso contrário, sessão única + skills sob demanda seguem sendo o caminho padrão; com as restrições desligadas, o gatilho da equipe residente volta ao seu texto incondicional. Os badges ⚠ de autorização dos pools de despacho aparecem apenas neste modo.',
				syncWhitelistLabel: 'Sincronizar a whitelist de modelos dos subagents',
				syncWhitelistHelp: 'Chave independente (não depende do modo Agent Teams): grava a união dos seis pools na lista de autorização “Configurações do DSH → Subagents → seleção de modelos”; o dsh-switchman vira a única fonte da verdade.',
				whitelistSyncOk: 'Sincronizadas {count} entradas ({time}).',
				whitelistSyncError: 'Falha na sincronização: {error}',
				whitelistSyncPending: 'Aguardando sincronizar…',
				whitelistSyncNote: 'Mudanças na whitelist só valem para sessões criadas depois.',
				uiSectionTitle: 'Interface',
				uiSectionDescription: 'Idioma de exibição da interface do próprio plugin (badge, painel, esta página de configurações).',
				uiLocaleLabel: 'Idioma da interface',
				uiLocaleHelp: 'Auto segue o idioma do aplicativo DeepSeek Harness; escolher um idioma força a interface do plugin para ele.',
				uiLocaleAuto: 'Auto (seguir DSH)',
				intentSectionTitle: 'Roteamento por intenção',
				intentSectionDescription:
					'Ao escolher o pseudo-modelo «Auto», um classificador pequeno direciona cada rodada ao melhor candidato conforme a conversa; com janela de reuso de cache e limite de confiança.',
				intentEnabledLabel: 'Ativar roteamento por intenção',
				intentEnabledHelp:
					'Interruptor mestre; desligado = a seleção «Auto» vai direto à cadeia de reserva sem chamada ao classificador.',
				intentClassifierRouteLabel: 'Modelo classificador',
				intentClassifierRouteHelp:
					'Rota (provider + model) do modelo pequeno que classifica cada rodada.',
				intentClassifierEffortLabel: 'Esforço de raciocínio do classificador',
				intentClassifierEffortHelp:
					'Esforço de raciocínio fixo opcional; prevalece sobre o padrão do adaptador.',
				intentClassifierKindLabel: 'Tipo de classificador',
				intentClassifierKindHelp:
					'chat = modelo de conversa do catálogo LLM; systemone = tipo de decisão com endpoint + modelo personalizados.',
				intentClassifierKindChat: 'Modelo de conversa (catálogo LLM)',
				intentClassifierKindSystemone: 'Decisão (endpoint+modelo personalizados)',
				intentClassifierEndpointLabel: 'Endpoint de decisão',
				intentClassifierEndpointHelp: 'URL /v1/systemone completa chamada diretamente quando o tipo de classificador é o endpoint de decisão (sem provedor LLM)',
				intentSystemoneModelLabel: 'Modelo do endpoint de decisão',
				intentSystemoneModelHelp: 'Parâmetro model enviado ao endpoint de decisão (ex.: d3:4b-mxfp8); texto livre, não precisa estar na lista de provedores',
				intentEndpointUnset: 'Não definido',
				intentCandidatesLabel: 'Candidatos',
				intentCandidatesHelp:
					'Modelos para os quais o roteamento pode ir; note é uma descrição de capacidade em uma linha lida pelo classificador.',
				intentCandidatesEmpty:
					'Sem candidatos: configure pelo menos 1 candidato para permitir o roteamento.',
				intentCandidatesAdd: 'Adicionar candidato',
				intentCandidateRemove: 'Remover candidato',
				intentCandidateEnable: 'Ativar',
				intentCandidateUnset: 'Ativada sem modelo: excluída do roteamento; escolher um modelo ativa',
				intentCandidatePresetBadge: 'Preset',
				intentCandidateNotePlaceholder:
					'descrição de capacidade em uma linha (para o classificador)',
				intentCacheTtlLabel: 'Janela de reuso de cache (segundos)',
				intentCacheTtlHelp:
					'Dentro desta janela, confiança baixa mantém o modelo atual e preserva o cache de prompt do fornecedor.',
				intentSwitchConfidenceLabel: 'Confiança para troca (0–100)',
				intentSwitchConfidenceHelp:
					'Só com essa confiança de classificação é permitido sair do modelo atual.',
				intentTimeoutLabel: 'Tempo limite da classificação (ms)',
				intentTimeoutHelp:
					'Orçamento da chamada ao classificador; tempo esgotado ou falha usa a reserva (fail-open).',
				intentHistoryMessagesLabel: 'Mensagens de histórico (1–20)',
				intentHistoryMessagesHelp:
					'Quantas mensagens recentes são entregues ao classificador.',
				intentHistoryMaxCharsLabel: 'Orçamento de caracteres do trecho',
				intentContextWindowLabel: 'Janela de contexto',
				intentContextWindowHelp: 'Janela de contexto (tokens) declarada pelo pseudo-modelo Auto; controla a exibição de uso e o limiar de compressão. Se 0,8× a janela ficar abaixo do limiar force, o valor efetivo é elevado automaticamente para que o handover suave dispare primeiro.',
				intentHistoryMaxCharsHelp:
					'Limite total de caracteres do trecho da conversa (200–20000).',
				intentFallbackRouteLabel: 'Modelo de reserva',
				intentFallbackRouteHelp:
					'Se a classificação falhar: último modelo roteado → reserva → primeiro candidato; vazio = primeiro candidato. É possível fixar o nível de raciocínio; se não definido, usa-se o padrão do modelo de reserva.',
				intentRouteUnset: 'Não definido',
				intentEffortFollow: 'padrão do modelo',
				intentDockAuto: 'Auto',
				intentDockUnrouted: 'sem rota',
				intentDockUsing: 'em uso',
				intentDockDecided: 'decidido',
				intentDockUnconfigured:
					'O roteamento por intenção não está totalmente configurado',
				intentDockCache: 'Janela de cache: {seconds}s restantes',
				intentDockOverflowRisk: 'O candidato {model} tem uma janela de {window}k abaixo da linha de handover; pode transbordar perto do limite.',
				intentDockTipCandidates: 'candidatos: {count}',
				intentDockTipOn: 'ligado',
				intentDockTipOff: 'desligado',
				intentModelLabelTrigger: 'Auto',
				intentModelLabelFull: 'Auto (roteamento por intenção)',
				wmDynamicEnabledLabel: 'Watermark dinâmico',
				wmDynamicEnabledHelp: 'Adianta as intervenções do watermark com base em amostras recentes; desligado = apenas os níveis estáticos.',
				wmCacheAdaptiveLabel: 'Janela de cache adaptativa (P90)',
				wmCacheAdaptiveHelp: 'Quando ativado (requer o watermark dinâmico acima), o TTL de cache que alimenta o sinal de custo passa a ser o P90 dos intervalos recentes entre turnos, limitado a um envelope de segurança do fornecedor de 60s–600s, com fallback para 300s fixos sem amostras suficientes; os resultados vão apenas para o log do host, nunca para a injeção no modelo.',
				wmHandoffSplitLabel: 'Divisão do documento de handover (min/full)',
				wmHandoffSplitHelp: 'Divide o documento de handover num handoff_min obrigatório (objetivo, estado, próximos passos, arquivos/comandos principais, ids de subagentes vivos + caminhos de relatórios) e um apêndice opcional handoff_full (perfil de custos, histórico de decisões, questões em aberto); omiti-lo nunca bloqueia o handover. Desligado = o documento único original.',
				costProfileEnabledLabel: 'Pré-preencher o perfil de custos medido',
				costProfileEnabledHelp: 'Quando ativado (requer a divisão de handover acima e o auto-trim ligado), o apêndice handoff_full é pré-preenchido com um perfil de custos medido por sessão (turnos, tokens, proporção de acertos de cache, proporções principais de pool/modelo); as dimensões que não podem ser medidas são indicadas numa linha em vez de estimadas. Ativado por padrão.',
				constraintsSectionTitle: 'Reconhecimento de restrições e anotações de skills',
				constraintsSectionDescription: 'Camada advisory P0 (guia de refatoração §4.1/§4.2): reconhece restrições como pressão de contexto ou correspondência de skill e anota os skills incluídos; injeta apenas uma linha de tag factual e uma tabela de anotações — o comportamento de dispatch permanece inalterado.',
				constraintsEnabledLabel: 'Ativar a injeção de restrições',
				constraintsEnabledHelp: 'Quando ativado, pode ser injetada uma linha de tag [SWITCHMAN:CONSTRAINTS] por turno e a tabela de skills anotados; desligado = cada ponto de injeção renderiza vazio (zero bytes, sem diff).',
				skillRegistryDirLabel: 'Diretório do registro de skills',
				skillRegistryDirHelp: 'Registro de skills aberto (§5.2.2): um subdiretório por skill local (SKILL.md) sob este caminho; os caminhos relativos são resolvidos em relação ao diretório de trabalho da sessão, vazio = <cwd>/.dsh-switchman/skills/.',
				poolFeedbackEnabledLabel: 'Ciclo de feedback dos pools',
				poolFeedbackEnabledHelp: 'Quando ativado, um bloco [SWITCHMAN:POOLS-FEEDBACK] pode ser renderizado junto à tabela de pools: níveis de skill-load por lane a partir das anotações pool_hint (never / few / often, sem contagens absolutas); os dados exigem a injeção de restrições ativada. Desligado = o ponto de injeção renderiza vazio (sem diff).',
				dispatchStatsEnabledLabel: 'Observabilidade dos resultados de dispatch',
				dispatchStatsEnabledHelp: 'Quando ativado, o host registra cada dispatch de subagente consolidado por pool×modelo×skill (sucesso/falha, latência, repetições por rework) para estatísticas de pools e dispatch diferenciado posterior; as contagens chegam apenas ao logger do host e às APIs de consulta — nunca a uma superfície de injeção no modelo. Desligado = zero listeners, zero gravações.',
				poolDifferentiationEnabledLabel: 'Conselhos de diferenciação por lane',
				poolDifferentiationEnabledHelp: 'Quando ativado, um bloco [SWITCHMAN:POOLS-DIFF] pode ser renderizado junto à tabela de pools: rótulos de direção de esforço por lane (raise / steady) e de confiança de mudança (low / high) derivados da telemetria de dispatch (apenas rótulos de direção, sem números); lanes abaixo do piso de amostras são omitidas (= padrões globais). Apenas conselhos — os pins estáticos de esforço e os parâmetros do watermark ficam intactos; os dados exigem a observabilidade do dispatch. Desligado = zero bytes E zero cálculo.',
				editFeedbackEnabledLabel: 'Feedback corretivo de falhas de edição',
				editFeedbackEnabledHelp: 'Quando ativado, as falhas de não correspondência do edit / str_replace_editor nativo (old_str não encontrado / múltiplas correspondências) são reescritas em feedback corretivo autossuficiente: trechos por correspondência com o texto exato do arquivo mais a receita de retry, para que o modelo corrija o retry sem rodadas extras de leitura. Apenas diagnóstico — o matcher tolerante nunca grava em disco; o listener é fail-open (erros internos deixam passar a falha original) e dispara apenas em chamadas que já falham. Desligado = exatamente o comportamento anterior à funcionalidade (erros nativos puros).',
				wmDynamicTurnsExpectedLabel: 'Turnos previstos',
				wmDynamicTurnsExpectedHelp: 'Turnos previstos para atingir o watermark; determina a antecipação dinâmica.',
				wmDynamicLookbackLabel: 'Amostras de lookback',
				wmDynamicLookbackHelp: 'Amostras recentes (uma por chamada ao modelo) que alimentam a estimativa.',
				wmDynamicOutPerMLabel: 'Saída ¥/M',
				wmDynamicOutPerMHelp: 'Preço por milhão de tokens de saída, incorporado à estimativa de crescimento.',
				wmDynamicAmortizationLabel: 'Amortização',
				wmDynamicAmortizationHelp: 'Fator de rateio para custos fixos como os prompts do sistema; mais alto = mais conservador.',
				trimLadderEnabledLabel: 'Fold em degraus (T1/T2/T3)',
				trimLadderEnabledHelp: 'Destila os resumos T1 acumulados em T2, e os T2 em T3, mantendo as sessões longas planas.',
				trimBudgetEnabledLabel: 'Comprimir conforme ao orçamento',
				trimBudgetEnabledHelp: 'Acrescenta um alvo absoluto de compressão de min(alvo do pool, atual × proporção) como um nível de fold extra entre pressão e crescimento; a profundidade do nudge advisory segue a mesma proporção. Desligado (ou entradas inutilizáveis) = fail-open, exatamente o comportamento anterior à funcionalidade.',
				trimProtectTaskIntentLabel: 'Proteger a intenção da tarefa',
				trimProtectTaskIntentHelp: 'Quando ativado (padrão), a primeira mensagem do usuário (intenção da tarefa) fica fora da faixa de folding automático. Desligue para deixá-la receber fold como qualquer outro conteúdo.',
				surfaceFoldLabel: 'Enviar os folds para a superfície da sessão',
				surfaceFoldHelp: 'Acrescenta eventos de substituição ao estilo do host para que os folds cheguem ao fio mesmo em dispatches congelados. Mantenha ativado.',
				trimStateDirLabel: 'Diretório do ledger',
				trimStateDirHelp: 'Vazio = o diretório de estado do trim padrão por host.',
				trimProtectedTailLabel: 'Cauda protegida (mensagens)',
				trimProtectedTailHelp: 'As últimas N mensagens nunca recebem fold.',
				trimMaxFoldsPerHourLabel: 'Máximo de folds por hora',
				trimMaxFoldsPerHourHelp: 'Limite de cadência para os folds do modelo secundário (os folds mecânicos de emergência ficam isentos).',
				compressBudgetRatioLabel: 'Proporção de fold por orçamento (0.1–0.9)',
				compressBudgetRatioHelp: 'Profundidade de fold para o nível de orçamento e o nudge advisory: alvo de compressão = atual × proporção, com piso no orçamento do pool. 0.5 mantém inalterado o texto de nudge padrão (“sob ~50%”).',
				trimLadderT2TokensLabel: 'Massa T2 dos degraus (tokens)',
				trimLadderT2TokensHelp: 'Destila os resumos T1 num único T2 quando a massa combinada deles atinge este valor.',
				trimLadderT2MinBlocksLabel: 'Blocos T2 dos degraus',
				trimLadderT2MinBlocksHelp: 'Número mínimo de blocos T1 ativos que uma destilação T2 mescla.',
				trimLadderT3TokensLabel: 'Massa T3 dos degraus (tokens)',
				trimLadderT3TokensHelp: 'Condensa os resumos T2 num único T3 quando a massa combinada deles atinge este valor.',
				trimLadderT3MinBlocksLabel: 'Blocos T3 dos degraus',
				trimLadderT3MinBlocksHelp: 'Número mínimo de blocos T2 ativos que uma condensação T3 mescla.',
				trimAdvisoryRepeatLabel: 'Intervalo de nova fixação do advisory (ms)',
				trimAdvisoryRepeatHelp: 'Apenas modo advisory: depois que um nudge é fixado ao final da sessão, ele é fixado novamente no novo final a cada tantos ms (a banda crítica reduz à metade, piso de 45 s). Padrão 120000.',
			},
			ru: {
				badge: 'Автономная делегация',
				badgeTip: 'dsh-switchman: регламент делегирования self-first (работать в сессии, где возможно, делегировать только при необходимости) внедряется во время выполнения в каждую сессию — встроенные пресеты не изменяются, включая пользовательские',
				handoverActive: 'Идёт передача',
				handoverPhaseBackup: 'запись документа передачи',
				handoverPhaseCompacting: 'сжатие контекста',
				handoverPhaseContinuation: 'пробуждение продолжения',
				handoverActiveTip: 'Switchman передаёт контекст в фоне: записывает документ передачи и сжимает контекст; по завершении задача продолжается автоматически. Неподвижная сессия в это окно — это нормально.',
				visionHintNeedsPool: 'Эта модель не умеет читать изображения: добавьте модели в мультимодальный пул в настройках dsh-switchman и отправляйте картинки через /vision.',
				visionHintUseVision: 'Эта модель не умеет читать изображения: отправляйте их через /vision (автоматически уйдут в мультимодальный пул).',
				visionAutoConverted: 'Отправка картинки отклонена: повторная отправка идёт автоматически через /vision (прочитает мультимодальный пул).',
				settingsTitle: 'dsh-switchman',
				panelLabel: 'Switchman',
				settingsDescription: 'Настройка предпочтений dsh-switchman.',
				langSectionTitle: 'Язык',
				langSectionDescription: 'Определяет язык ответов агентов, комментариев в коде и создаваемых документов.',
				langScopeLabel: 'Область действия языка',
				langScopeHelp: 'Где хранятся эти языковые предпочтения.',
				langScopeGlobal: 'Глобально (этот профиль)',
				langScopeProject: 'По проектам (.switchman/lang.json)',
				langProjectNote: 'Режим по проектам: каждый проект читает свой .switchman/lang.json; ответы при первом использовании сохраняются туда, и сессии спрашивают, пока файл не появится. Три поля ниже действуют только в глобальном режиме.',
				langConversationLabel: 'Язык беседы',
				langConversationHelp: 'Язык, на котором агенты отвечают и обсуждают; если не задан, спросят один раз при первом использовании и запомнят выбор.',
				langCommentsLabel: 'Язык комментариев в коде',
				langCommentsHelp: 'Язык, на котором агенты пишут комментарии в коде.',
				langDocsLabel: 'Язык документов',
				langDocsHelp: 'Язык, на котором агенты составляют документы.',
				followConversation: 'Следовать языку беседы',
				notSetAsk: 'Не задан (спросить при первом использовании)',
				customLanguage: 'Свой язык…',
				customLanguagePlaceholder: 'Название языка или BCP-тег',
				customLanguageRequired: 'Введите свой язык (1–48 символов).',
				currentValue: 'Сейчас: {value}',
				currentValueUnset: 'Сейчас: не задан',
				suggestedValue: 'Предложено: {value}',
				save: 'Сохранить',
				saving: 'Сохранение…',
				discard: 'Отменить изменения',
				saveFailed: 'Развёртывание не приняло эти значения; они оставлены вам на исправление.',
				saveConflict: 'Настройки изменились в другом месте. Откажитесь от черновика и попробуйте снова.',
				formLoading: 'Загрузка настроек…',
				formUnavailable: 'Плагин не загружен, поэтому настроить его сейчас нельзя.',
				formReadOnly: 'Это развёртывание хранит настройки в режиме только для чтения.',
				dispatchSectionTitle: 'Пулы диспетчеризации и ранжирование моделей',
				dispatchSectionDescription: 'Разбивает модели на шесть пулов диспетчеризации по сложности задач и ведёт ранжирование по силе; действует только на делегирование dsh-switchman.',
				dispatchProgress: '{pools}/6 пулов задано · {ranked} в ранжировании · режим {mode}',
				poolEconomyTitle: 'Экономия',
				poolEconomyDesc: 'Мелкие массовые задачи низкой сложности',
				poolMechanicalTitle: 'Механика',
				poolMechanicalDesc: 'Механические переработки и шаблонные операции',
				poolMainTitle: 'Основной',
				poolMainDesc: 'Повседневный кодинг и рутинные задачи',
				poolHardTitle: 'Сложный',
				poolHardDesc: 'Тяжёлые рассуждения и крупные рефакторинги',
				poolVisionTitle: 'Мультимодальный',
				poolVisionDesc: 'Мультимодальная работа (изображения)',
				poolReviewTitle: 'Ревью',
				poolReviewDesc: 'Ревью только для чтения и независимая проверка',
				poolSelectAll: 'Выбрать все',
				poolClear: 'Очистить',
				poolEmpty: 'Нет моделей-кандидатов',
				poolManualLabel: 'Ручной порядок',
				poolManualHelp: 'Включено — диспетчеризация идёт по списку (голова списка = первый выбор); выключено — полосы упорядочиваются по силе автоматически.',
				poolManualSelected: 'Выбрано · приоритет диспетчеризации',
				poolManualAddable: 'Добавить модели',
				poolMoveTop: 'В начало',
				poolMoveUp: 'Выше',
				poolMoveDown: 'Ниже',
				poolRemoveOne: 'Убрать',
				poolEffortFollow: 'следовать полосе',
				poolEffortLabel: 'effort',
				poolEffortHelp: 'Фиксирует reasoning effort этой модели; при диспетчеризации перекрывает умолчание полосы',
				catalogLoading: 'Загрузка каталога моделей…',
				catalogLoadFailed: 'Не удалось загрузить каталог моделей.',
				catalogRetry: 'Повторить',
				catalogPartial: 'Часть провайдеров моделей не загрузилась; сохранённый выбор всё ещё можно убрать.',
				catalogEmpty: 'Ни один провайдер моделей сейчас не объявляет моделей.',
				catalogUnavailableGroup: 'Сохранённые, но сейчас недоступные',
				catalogUnavailable: 'сейчас недоступна',
				unauthorizedBadge: 'не авторизовано для явной диспетчеризации потомков в настройках DSH (субагенты: выбор моделей)',
				unauthorizedHint: 'Модели с пометкой ⚠ не авторизованы в «Настройки DSH → Субагенты → выбор моделей»; явное их назначение агентом будет отклонено — авторизуйте их в настройках DSH или пусть агенты диспетчеризуют неявно.',
				rankTitle: 'Ранжирование по силе',
				rankDescription: 'Нумерация от сильнейшего; каждая запись может привязаться к ступени S/A/B/C. Список — это выбор пулов ∪ сохранённое ранжирование; любое изменение закрепляет показанный порядок.',
				rankEmpty: 'Отметьте модели в пулах выше — список ранжирования появится сам.',
				rankTier: 'Ступень',
				rankTierNone: '—',
				rankMoveUp: 'Выше',
				rankMoveDown: 'Ниже',
				rankRemove: 'Убрать из ранжирования',
				enforceLabel: 'Режим исполнения',
				enforceOff: 'Off',
				enforceAdvice: 'Advice',
				enforceEnforce: 'Enforce',
				enforceHelpOff: 'Никакие рекомендации пулов не добавляются в делегирование.',
				enforceHelpAdvice: 'Рекомендации пулов добавляются как совет (advice); модели могут от них отступать.',
				enforceHelpEnforce: 'Рекомендации пулов добавляются как жёсткое ограничение; отступления отклоняются.',
				wmSectionTitle: 'Уровень воды в контексте',
				wmSectionDescription: 'Ступенчатое поведение по расходу токенов: совет, урезание чтения и подведение итогов, автоматическая передача.',
				wmSoftLabel: 'Линия soft',
				wmSoftHelp: 'Выше неё появляется баннер, и советуется делегировать или прибрать контекст.',
				wmHardLabel: 'Линия hard',
				wmHardHelp: 'Выше неё бюджет чтения урезается и стоит подвигаться к завершению.',
				wmForceLabel: 'Линия force',
				wmForceHelp: 'Выше неё — запись документа передачи и сжатие (может быть автоматически).',
				wmReadBudgetLabel: 'Бюджет чтения',
				wmReadBudgetHelp: 'Бюджет токенов на одно чтение; каждый ход ограничен удвоенным значением.',
				wmFoldReadCapLabel: 'Лимит одного чтения в режиме обрезки',
				wmFoldReadCapHelp: 'Потолок в токенах для одного результата read/glob/grep, пока обрезка контекста активна: результат сверх лимита сохраняет начало и подсказывает, как продолжить в том же ходе (следующие offset и limit или более узкий запрос); ничего не отклоняется. По умолчанию 8000.',
				wmNumberInvalid: 'Введите целое число не меньше {min}.',
				wmNumberInvalidMax: 'Введите число от {min} до {max}.',
				wmOrderInvalid: 'Три линии должны строго возрастать: soft < hard < force.',
				wmDenyModeLabel: 'Поведение на линии hard',
				wmNoFoldTiersLabel: 'Уровни без свёртки',
				wmNoFoldTiersDerive: 'Выводить из значений выше',
				wmNoFoldTiersInherit: 'Брать значения выше как есть',
				wmNoFoldTiersHelpDerive:
					'Пока свёртка контекста выключена: force = 90% от wmForceTokens; hard = 90% от wmHardTokens, не выше выводного force; soft = меньшее из wmSoftTokens и старта сессии + 20k. Уровни только приближаются, никогда не отодвигаются.',
				wmNoFoldTiersHelpInherit: 'Пока свёртка контекста выключена, три уровня берут значения выше как есть.',
				wmDenyModeCap: 'Урезать и предупредить',
				wmDenyModeDeny: 'Отклонять сразу',
				wmDenyModeHelpCap: 'Вызовы сверх бюджета проходят, но предупреждение записывается.',
				wmDenyModeHelpDeny: 'Вызовы сверх бюджета отклоняются сразу.',
				wmAutoHandoverLabel: 'Автоматическая передача',
				wmAutoHandoverHelp: 'На линии force — запись документа передачи и сжатие автоматически.',
				wmSubagentTitle: 'Субагенты',
				wmSubagentCapLabel: 'Потолок контекста субагентов',
				wmSubagentCapHelp: 'Субагенты используют отдельный порог force ниже; выключено = полностью следуют трём линиям выше.',
				wmSubagentForceLabel: 'Порог force субагентов',
				wmSubagentForceHelp: 'Меняет только линию force субагентов (soft/hard общие с главной сессией); 0 — следовать линии force выше.',
				wmSubagentWindowRatioLabel: 'Доля окна субагента',
				wmSubagentWindowRatioHelp:
					'Масштабирует уровни под собственное окно модели субагента: force = min(статический уровень, окно × доля); soft/hard сжимаются на тот же коэффициент. Только ужесточает, не смягчает.',
				wmSubagentFollowForce: 'Следовать линии force (0)',
				wmCommands: 'Команды: /ctx-pause приостанавливает действия по уровню воды · /ctx-resume возобновляет их · /ctx-handover записывает документ передачи и сжимает прямо сейчас.',
				trimEffortRecommended: 'Авто (рекомендация модели)',
				trimSideModelLabel: 'Модель сводки',
				trimSideModelHelp: 'Маршрут модели для сводок. По умолчанию следует модели сессии, но не наследует уровень рассуждения этого вызова. Для ступенчатой дистилляции используется тот же маршрут. Без ручного выбора метаданные задают самый низкий включённый уровень; для модели только с переключателем рассуждений выбирается off. Если рассуждения не поддерживаются или метаданных нет, уровень не передаётся и используется значение модели по умолчанию.',
				trimFollowSession: 'Следовать модели сессии',
				trimFoldFallbackModelLabel: 'Резервная модель сворачивания',
				trimFoldFallbackModelHelp: 'Если вызов модели сводки завершается ошибкой, повтор выполняется на этой модели; при повторном сбое сворачивание под давлением становится механическим. Уровень рассуждения задаётся отдельно; если не указан, действует рекомендация этой модели. Выбирайте модель с запасом по охлаждению, контролю рисков и параллельным запросам и не используйте общий аккаунт с главной сессией. Пусто = без резервного маршрута.',
				trimFallbackUnset: 'Не задано (при сбое сразу перейти к механическому сворачиванию)',
				trimSectionTitle: 'Обрезка контекста',
				tabGeneral: 'Общие',
				saveConflictTabs: 'Настройки изменены в другом месте — сначала отмените несохранённые изменения во всех вкладках',
				tabInstructions: 'Инструкции',
				tabMcp: 'MCP',
				mcpDescription: 'Настройка серверов встроенного MCP-менеджера DSH. Вкладка сохраняется отдельно и применяется сразу, без перезапуска; сохранение других вкладок никак не затрагивает эти серверы.',
				tabSkills: 'Навыки',
				skillsDescription: 'Навыки из встроенных каталогов навыков (`.dsh/skills`, `.agents/skills`, `~/.dsh/skills`, `~/.agents/skills`), читаемые прямо с диска — добавленный где угодно навык появляется сразу — плюс то, что разрешает глобальный реестр; все обнаруживаются автоматически. Флажок сразу включает или выключает навык; встроенные навыки dsh-switchman можно выключить, но нельзя удалить; свои навыки создавайте ниже, а редактируйте или удаляйте их в сведениях. Каждое действие сохраняется само и применяется сразу.',
				skillsInventoryTitle: 'Имеющиеся навыки',
				skillsInventoryHelp: 'Нажмите на имя, чтобы открыть сведения; флажок включает или выключает навык, кнопки редактируют или удаляют его.',
				skillsInventoryEmpty: 'Навыки не найдены.',
				skillsRescan: 'Перечитать',
				skillsRescanning: 'Чтение…',
				skillsRescanOk: 'Перечитывание завершено: навыков — {count}',
				skillsBuiltinMark: 'встроенный switchman',
				skillsOriginBuiltin: 'встроенный',
				skillsOriginRegistry: 'реестр switchman',
				skillsOriginProjectDsh: 'проект .dsh/skills',
				skillsOriginProjectAgents: 'проект .agents/skills',
				skillsOriginCustom: 'свой каталог',
				skillsOriginUserDsh: 'пользователь ~/.dsh/skills',
				skillsOriginUserAgents: 'пользователь ~/.agents/skills',
				skillsOriginPlugin: 'плагин',
				skillsStateOn: 'включён',
				skillsStateOff: 'выключен',
				skillsStateLabel: 'Включить {name}',
				skillsLockedPlugin: 'Поставляется плагином или пресетом; переключайте там.',
				skillsLockedReadonly: 'Расположение только для чтения (пакет, сборка приложения или .system); здесь изменить нельзя.',
				skillsShadowed: 'Перекрыт более близким навыком с тем же именем в этой рабочей области.',
				skillsHandwritten: 'Переключатели прописаны вручную в SKILL.md; эта вкладка их не трогает, измените файл, чтобы включить навык.',
				skillsBuiltinHint: 'Встроенный: можно выключить, но нельзя удалить.',
				skillsProvider: 'Поставщик',
				skillsPath: 'Файл',
				skillsInvocation: 'Кто вызывает',
				skillsInvModel: 'модель',
				skillsInvUser: 'пользователь',
				skillsInvNone: 'никто (выключен)',
				skillsWhenToUse: 'Когда использовать',
				skillsNoDescription: '(нет описания)',
				skillsNoContent: '(нет тела)',
				skillsEdit: 'Изменить',
				skillsRemove: 'Удалить',
				skillsConfirmDelete: 'Подтвердить удаление',
				skillsNewTitle: 'Новый навык',
				skillsFieldName: 'Имя',
				skillsFieldNameHelp: 'Строчные буквы, цифры и одинарные дефисы, напр. my-skill; сохраняется в ~/.dsh/skills/<имя>/SKILL.md и после создания попадает в список выше.',
				skillsFieldDescription: 'Описание',
				skillsFieldContent: 'Тело (Markdown)',
				skillsFieldContentHelp: 'Тело SKILL.md; форма поддерживает name и description во frontmatter, остальные ключи сохраняются как есть.',
				skillsCreate: 'Создать',
				skillsCreating: 'Создание…',
				skillsSave: 'Сохранить',
				skillsSaving: 'Сохранение…',
				skillsCancel: 'Отмена',
				skillsNoticeCreated: 'Навык «{name}» создан.',
				skillsNoticeSaved: 'Навык «{name}» сохранён.',
				skillsNoticeDeleted: 'Навык «{name}» удалён.',
				skillsToggleUnenforced: 'Реестр ещё не применил переключение; оно вступит в силу через мгновение.',
				skillsErrNameRequired: 'Введите имя навыка.',
				skillsErrNetwork: 'Узел dsh-switchman недоступен.',
				skillsLoading: 'Загрузка…',
				skillsUnavailable: 'Служба навыков недоступна.',
				mcpLoading: 'Загрузка…',
				mcpLoadFailed: 'Не удалось загрузить конфигурацию MCP',
				mcpErrNetwork: 'Нет соединения с хостом; проверьте, что DSH ещё работает.',
				mcpRetry: 'Повторить',
				mcpUnavailable: 'MCP-менеджер недоступен',
				mcpEmpty: 'Серверы MCP ещё не настроены.',
				mcpName: 'Имя сервера',
				mcpTransport: 'Транспорт',
				mcpAdd: 'Добавить',
				mcpErrName: 'Имя должно содержать 1–32 буквы, цифры, подчёркивания или дефисы',
				mcpErrExists: 'Такое имя уже существует',
				mcpProbe: 'Проверить',
				mcpProbing: 'Проверка…',
				mcpRestart: 'Перезапустить',
				mcpRestarted: 'перезапущен',
				mcpRemove: 'Удалить',
				mcpCommand: 'Команда',
				mcpCommandHelp: 'Исполняемый файл (достаточно имени из PATH); шаблоны ${credential:REF} раскрываются',
				mcpArgs: 'Аргументы',
				mcpArgsHelp: 'Через пробел; кавычки группируют',
				mcpEnv: 'Переменные среды',
				mcpEnvHelp: 'По одному KEY=VALUE на строку; поддерживается ${credential:REF}',
				mcpCwd: 'Рабочий каталог',
				mcpUrl: 'URL',
				mcpUrlHelp: 'Конечная точка http:// или https://',
				mcpHeaders: 'Заголовки',
				mcpHeadersHelp: 'По одному KEY=VALUE на строку',
				mcpAdvanced: 'Дополнительно',
				mcpStartupTimeout: 'Тайм-аут запуска (мс)',
				mcpToolCallTimeout: 'Тайм-аут вызова инструментов (мс, пусто = по умолчанию)',
				mcpToolLoading: 'Загрузка инструментов',
				mcpProbeFail: 'Проверка не пройдена',
				mcpProbeOk: 'Проверка пройдена: инструментов — {count}, время — {ms} мс',
				mcpProbeTruncated: '(список инструментов обрезан)',
				mcpErrCommand: 'Введите команду',
				mcpErrUrl: 'Введите URL',
				mcpErrUrlInvalid: 'URL должен начинаться с http:// или https://',
				mcpErrTimeout: 'Тайм-аут должен быть положительным целым числом',
				mcpErrArgs: 'В аргументе есть незакрытая кавычка',
				mcpErrLines: 'Каждая строка должна иметь вид KEY=VALUE',
				mcpStatusNotSaved: 'не сохранён',
				mcpStatusConnected: 'подключён',
				mcpStatusConnecting: 'подключение',
				mcpStatusReconnecting: 'переподключение',
				mcpStatusCredentials: 'ожидание учётных данных',
				mcpStatusAuthorization: 'ожидание авторизации',
				mcpStatusFailed: 'сбой',
				mcpStatusDisabled: 'отключён',
				mcpStatusClosed: 'не подключён',
				mcpTools: 'инструментов: {count}',
				mcpConflict: 'Конфигурация изменена в другом месте; загружена последняя версия — проверьте и сохраните снова',
				mcpSaved: 'Сохранено',
				mcpAddTitle: 'Добавить MCP-сервер',
				mcpAddHelp: 'Новый сервер заполняется и проверяется здесь; после сохранения он переходит в список выше, где и редактируется далее.',
				mcpInventoryTitle: 'Серверы этого профиля',
				mcpInventoryHelp: 'Все MCP-серверы, которые объявляет этот профиль: конфигурация менеджера, строки серверов и регистрации плагинов. Каждое изменение здесь применяется сразу со своим собственным сохранением; сервер, зарегистрированный плагином, можно здесь проверить и перезапустить, но настраивается он там, где настроен этот плагин.',
				mcpInventoryEmpty: 'Этот профиль не объявляет ни одного MCP-сервера.',
				mcpRescan: 'Перечитать',
				mcpRescanning: 'Перечитывание…',
				mcpRescanOk: 'Перечитывание завершено: серверов — {count}',
				mcpMarkOk: 'В норме',
				mcpMarkAlert: 'Требует внимания',
				mcpSourceConfig: 'конфигурация',
				mcpSourceRow: 'строка сервера',
				mcpSourcePlugin: 'плагин',
				mcpEdit: 'Изменить',
				mcpCancel: 'Отмена',
				mcpConfirmDelete: 'Удалить?',
				mcpEntryConflict: '{name} изменён после вывода списка; список показывает текущую запись — проверьте и повторите.',
				mcpPluginHint: 'Зарегистрирован плагином: управляйте записью в настройках этого плагина.',
				mcpRowHint: 'Строка сервера: отключается полем «disabled» этой строки; редактируется здесь или в профиле.',
				tabDispatch: 'Диспетчеризация',
				tabIntent: 'Намерение',
				tabConstraints: 'Ограничения',
				tabWatermark: 'Уровень воды',
				tabTrim: 'Обрезка',
				tabTeams: 'Agent Teams',
				tabMemory: 'Память',
				tabProjects: 'Папки проекта',
				projectFoldersLabel: 'Включить папки проекта',
				projectFoldersHelp: 'Свяжите связанные каталоги (frontend, backend, mobile…) с каждым рабочим пространством: модель видит их в каждом сеансе вместе с уровнем доступа (только чтение / редактируемый). Выкл. = ничего не внедряется и не разрешается; настройки ниже сохраняются.',
				projectFoldersOffNote: 'Функция выключена: настройки ниже сохраняются, но не действуют.',
				projectFoldersEmpty: 'Рабочих пространств пока нет.',
				projectFoldersNone: 'Связанных папок пока нет.',
				projectFoldersLoading: 'Загрузка…',
				projectFoldersUnavailable: 'Папки проекта недоступны на этом хосте.',

				projectFoldersRetry: 'Повторить',
				projectFoldersConflict: 'Проект изменён в другом месте; перезагружено, повторите попытку.',
				projectFoldersPickFailed: 'Не удалось открыть выбор каталога.',
				projectFoldersWriteFailed: 'Запись не удалась.',
				projectFolderAdd: 'Добавить папку',
				projectFolderPicking: 'Выберите каталог…',
				projectFolderRemove: 'Убрать',
				projectFolderLevel: 'Уровень доступа',
				projectLevelReadOnly: 'Только чтение',
				projectLevelEditable: 'Редактируемый',
				projectFolderNative: 'Добавлено средствами проектов DSH',
				projectFolderMain: 'Основной каталог',
				projectChip: 'Папки проекта',
				memorySectionTitle: 'Память',
				memoryEnabledLabel: 'Включить память',
				memoryEnabledHelp:
					'Когда включено, на каждом шаге в контекст добавляется индекс записей памяти текущего проекта и глобальных (имя + описание в одну строку); модель читает или сохраняет полный текст по необходимости инструментами sw_memory_*. Выкл = ничего не добавляется, инструменты не регистрируются. По умолчанию включено.',
				memoryAgentWriteLabel: 'Разрешить агенту записывать в память',
				memoryAgentWriteHelp:
					'Когда включено, модель может создавать, обновлять или забывать записи через sw_memory_save / sw_memory_forget (не более 5 сохранений за сессию; содержимое, похожее на секрет, отклоняется). Выкл = для агента доступ только для чтения; редактировать можно только на этой странице.',
				memoryInjectMaxLabel: 'Лимит добавления индекса',
				memoryInjectMaxHelp:
					'Сколько строк индекса памяти (проект и глобальные вместе) может добавляться за один шаг. 0 = индекс не добавляется. Всё сверх лимита заменяется одной строкой-подсказкой; модель может вызвать sw_memory_list.',
				memoryTypeUser: 'Пользователь',
				memoryTypeFeedback: 'Отзыв',
				memoryTypeProject: 'Проект',
				memoryTypeReference: 'Справка',
				memoryTypeOther: 'Другое',
				memoryErrNetwork: 'Хранилище памяти недоступно.',
				memoryEditHelp:
					'При сохранении предыдущая версия остаётся в истории. Если запись изменилась после чтения, сохранение отклоняется: обновите и повторите.',
				memoryBtnSave: 'Сохранить',
				memoryBtnCancel: 'Отмена',
				memoryHistoryTitle: 'История',
				memoryHistoryEmpty: 'Более ранних версий нет.',
				memoryBtnUseVersion: 'Использовать эту версию',
				memorySaved: 'Сохранено.',
				memoryManagerTitle: 'Управление памятью',
				memoryManagerHelp:
					'Просматривайте, редактируйте, раскладывайте или забывайте записи памяти одного проекта. Записи «В архиве» внедряются в модель; записи «Во входящих» сохранены, но не внедряются, пока вы не перенесёте их в архив или пока поздняя сессия не сохранит одну из них снова; забытые — в корзине. Отметьте несколько, чтобы обработать их разом. Изменения сохраняются сразу, минуя панель сохранения страницы.',
				memoryProjectLabel: 'Проект',
				memoryProjectGlobal: 'Глобальные',
				memoryProjectInboxCount: 'Классифицировать: {count}',
				memoryInboxAlert: 'Записей к классификации: {count} · проектов: {projects} — в промпт попадают только классифицированные',
				memoryInboxDot: 'Записей к классификации: {count}',
				memoryInboxHandle: 'Обработать',
				memoryLanguageLabel: 'Язык воспоминаний',
				memoryLanguageAuto: 'Решает модель',
				memoryLanguageAutoOverride: 'Решает модель (перекрывает глобальную настройку)',
				memoryLanguageInherit: 'Как в глобальной настройке',
				memoryLanguageSaved: 'Язык воспоминаний сохранён; действует со следующего ответа',
				memoryLanguageHelp: 'Новые воспоминания записываются на этом языке. Без настройки решает модель; настройка проекта приоритетнее глобальной.',
				memoryBtnRefresh: 'Обновить',
				memoryTrashTitle: 'Корзина',
				memoryLoading: 'Загрузка памяти…',
				memoryBtnUnpin: 'Открепить',
				memoryBtnPin: 'Закрепить',
				memoryBtnEdit: 'Изменить',
				memoryConfirmForget: 'Нажмите ещё раз, чтобы забыть',
				memoryBtnForget: 'Забыть',
				memoryCreateTitle: 'Новая запись',
				memoryTargetLabel: 'Куда сохранить',
				memoryTargetProject: 'Конкретный проект',
				memoryNameLabel: 'Имя',
				memoryNameHelp: 'kebab-case, уникально в проекте',
				memoryTypeLabel: 'Тип',
				memoryDescriptionLabel: 'Описание (одна строка, попадает в индекс)',
				memoryBodyLabel: 'Текст',
				memoryReasonLabel: 'Причина забытия (необязательно)',
				memoryReasonPlaceholder: 'почему эта запись отбрасывается',
				memoryErrName: 'Сначала введите имя.',
				memoryErrExists: 'Запись с таким именем уже есть; откройте её и измените.',
				memoryBtnCreate: 'Создать',
				memoryForgotten: 'Перемещено в корзину.',
				memoryTrashEmpty: 'Корзина пуста.',
				memoryBtnRestore: 'Восстановить',
				memoryRestored: 'Восстановлено.',
				memoryConfirmPurge: 'Нажмите ещё раз, чтобы удалить навсегда',
				memoryBtnPurge: 'Удалить навсегда',
				memoryPurged: 'Удалено навсегда.',
				memoryTabFiled: 'В архиве',
				memoryBtnFile: 'В архив',
				memoryBtnUnfile: 'Во входящие',
				memoryBatchFile: 'В архив выбранные',
				memoryBatchUnfile: 'Во входящие выбранные',
				memoryFiled: 'Перенесено в архив.',
				memoryUnfiled: 'Перенесено во входящие.',
				memoryTabInbox: 'Входящие',
				memoryFiledEmpty: 'В архиве пока нет записей.',
				memoryInboxEmpty: 'Во входящих ничего нет.',
				memorySelectAll: 'Выбрать все',
				memoryClearSelection: 'Снять выделение',
				memorySelectRow: 'Выбрать эту запись',
				memoryBatchSelected: 'Выбрано: {n}',
				memoryBatchPin: 'Закрепить выбранное',
				memoryBatchUnpin: 'Открепить выбранное',
				memoryBatchForget: 'Забыть выбранное',
				memoryConfirmBatchForget: 'Нажмите ещё раз, чтобы забыть выбранное',
				memoryBatchRestore: 'Восстановить выбранное',
				memoryBatchPurge: 'Удалить выбранное навсегда',
				memoryConfirmBatchPurge: 'Нажмите ещё раз, чтобы удалить выбранное навсегда',
				memoryBatchDone: 'Обработано: {n}.',
				memoryBatchFailed: 'Не удалось: {n}. ',
				tabUnsaved: 'Не сохранено',
				tabsLabel: 'Разделы настроек',
				savedUpToDate: 'Актуально',
				trimModeLabel: 'Режим обрезки',
				trimModeHelp:
					'Когда сворачивать историю в сводки в простое: off = никогда, advisory = модель сворачивает сама (движок добавляет разовое напоминание в системный промпт), auto = автоматически.',
				trimCriticalReliefLabel: 'Критическое авто-сворачивание',
				trimCriticalReliefHelp: 'Включено (по умолчанию): в режиме advisory при достижении критической линии (trimAdvisoryCriticalPercent) движок сам один раз сворачивает механически (куладдаун 90 с).',
			trimVerboseLogLabel: 'Режим отладки (подробный журнал)',
			trimVerboseLogHelp: 'По умолчанию выключено. При включении каждый шаг движка, проверка шлюза и путь решения записываются в decisions.log (строки debug) для отслеживания проблем; при выключении сохраняются только ключевые строки решений. Исключения всегда записываются с полными деталями независимо от этого переключателя.',
		trimDockLabel: 'свернуть {pressure}% (линия {line}%)',
		trimDockTipDomain: 'Область движка сворачивания: последний оплаченный prompt (max от view/wire) делённый на эффективное окно (с лимитом) — не прогноз счётчика контекста; эти числа отвечают на разные вопросы и не должны сходиться.',
		trimDockTipMass: 'оплачено {mass} / окно {window} токенов',
		trimDockTipMode: 'режим: {mode} (advisory = модель сворачивает сама; auto = сворачивает движок)',
		trimDockTipReady: 'критическое relief готово: у критической линии движок один раз свернёт механически',
		trimDockTipCooldown: 'критическое relief на кулдауне, осталось {seconds}с',
				trimEnabledLabel: 'Включить автообрезку',
				trimEnabledHelp: 'Главный выключатель слоя обрезки контекста.',
				trimGrowthLabel: 'Порог роста (токенов)',
				trimGrowthHelp:
					'Сворачивает, когда представление вырастает на столько токенов с прошлого сворачивания.',
				trimIncrementLabel: 'Порог прироста (токенов)',
				trimIncrementHelp:
					'Минимум новых токенов, которые должен покрывать сворачиваемый диапазон.',
				trimPressureLabel: 'Порог давления (%)',
				trimPressureHelp:
					'Сворачивает, когда исходящее представление достигает этого процента окна контекста.',
				trimEmergencyLabel: 'Аварийный порог (%)',
				trimEmergencyHelp:
					'Немедленное механическое сворачивание при этом проценте окна.',
				trimAdvisoryLabel: 'Порог advisory-напоминания (%)',
				trimAdvisoryHelp: 'Только в режиме advisory: при достижении этой доли окна модели предлагается свернуть контекст самостоятельно.',
				trimAdvisoryCriticalLabel: 'Критический порог advisory (%)',
				trimAdvisoryCriticalHelp: 'Только в режиме advisory: на этой доле напоминание становится приказом свернуть в текущем ходе.',
				trimWindowLabel: 'Лимит окна (токены)',
				trimWindowHelp: 'Уровни давления и аварийный считают от min(окно модели, лимит); 0 = следует за wmForceTokens.',
				trimModeOff: 'Off',
				trimModeAdvisory: 'Advisory',
				trimModeAuto: 'Авто',
				teamsSectionTitle: 'Agent Teams',
				teamsSectionDescription: 'Переключает форму диспетчеризации: выключено — обычный dispatch через субагентов (вступает консервативная заводская командная политика DSH); включено — внедряется регламент self-first-оркестрации и включаются Agent Teams.',
				teamsModeLabel: 'Режим Agent Teams',
				teamsModeHelp: 'По умолчанию включено. При включении внедряется регламент оркестрации и включается бандл DSH Agent Teams; регламент self-first: работа по умолчанию выполняется в этой сессии (чтение, поиск, правки, проверка), делегирование — только ради гигиены контекста или второй точки зрения. При включённом распознавании ограничений постоянная команда рекомендуется только при срабатывании ≥2 структурных тегов (параллельные подзадачи / изоляция полномочий / устойчивая совместная работа), иначе путь по умолчанию — одиночная сессия + skills по требованию; при выключенном распознавании триггер постоянной команды возвращается к безусловному тексту. Значки ⚠ авторизации у пулов диспетчеризации показываются только в этом режиме.',
				syncWhitelistLabel: 'Синхронизировать белый список моделей субагентов',
				syncWhitelistHelp: 'Независимый переключатель (режим Agent Teams не требуется): записывает объединение шести пулов в список авторизации «Настройки DSH → Субагенты → выбор моделей»; dsh-switchman становится единственным источником истины.',
				whitelistSyncOk: 'Синхронизировано записей: {count} ({time}).',
				whitelistSyncError: 'Сбой синхронизации: {error}',
				whitelistSyncPending: 'Ожидание синхронизации…',
				whitelistSyncNote: 'Изменения белого списка действуют только на сессии, созданные после.',
				uiSectionTitle: 'Интерфейс',
				uiSectionDescription: 'Язык отображения собственного интерфейса плагина (значок, панель, эта страница настроек).',
				uiLocaleLabel: 'Язык интерфейса',
				uiLocaleHelp: '«Авто» следует языку приложения DeepSeek Harness; выбор конкретного языка принудительно переводит на него интерфейс плагина.',
				uiLocaleAuto: 'Авто (следовать DSH)',
				intentSectionTitle: 'Маршрутизация по намерению',
				intentSectionDescription:
					'При выборе псевдомодели «Авто» небольшой классификатор направляет каждый ход к лучшему кандидату по содержанию диалога; с окном повторного использования кэша и порогом уверенности.',
				intentEnabledLabel: 'Включить маршрутизацию по намерению',
				intentEnabledHelp:
					'Главный выключатель; выкл. = выбор «Авто» сразу идёт по резервной цепочке без вызова классификатора.',
				intentClassifierRouteLabel: 'Модель-классификатор',
				intentClassifierRouteHelp:
					'Маршрут (provider + model) небольшой модели, классифицирующей каждый ход.',
				intentClassifierEffortLabel: 'Усилие рассуждения классификатора',
				intentClassifierEffortHelp:
					'Необязательное фиксированное reasoning effort; важнее значения адаптера по умолчанию.',
				intentClassifierKindLabel: 'Тип классификатора',
				intentClassifierKindHelp:
					'chat = диалоговая модель из каталога LLM; systemone = тип решения с собственными endpoint + моделью.',
				intentClassifierKindChat: 'Диалоговая модель (каталог LLM)',
				intentClassifierKindSystemone: 'Решение (свой endpoint+модель)',
				intentClassifierEndpointLabel: 'Endpoint решений',
				intentClassifierEndpointHelp: 'Полный URL /v1/systemone, вызываемый напрямую, когда тип классификатора — endpoint решений (без LLM-провайдера)',
				intentSystemoneModelLabel: 'Модель endpoint решений',
				intentSystemoneModelHelp: 'Параметр model, отправляемый на endpoint решений (напр. d3:4b-mxfp8); свободный текст, запись в списке провайдеров не нужна',
				intentEndpointUnset: 'Не задано',
				intentCandidatesLabel: 'Кандидаты',
				intentCandidatesHelp:
					'Модели, к которым возможна маршрутизация; note — описание возможностей одной строкой для классификатора.',
				intentCandidatesEmpty:
					'Нет кандидатов: для маршрутизации нужен хотя бы 1 кандидат.',
				intentCandidatesAdd: 'Добавить кандидата',
				intentCandidateRemove: 'Удалить кандидата',
				intentCandidateEnable: 'Включить',
				intentCandidateUnset: 'Включено, но модель не выбрана: исключено из маршрутизации; активируется после выбора модели',
				intentCandidatePresetBadge: 'Пресет',
				intentCandidateNotePlaceholder:
					'описание возможностей одной строкой (для классификатора)',
				intentCacheTtlLabel: 'Окно повторного использования кэша (секунды)',
				intentCacheTtlHelp:
					'Внутри окна при низкой уверенности сохраняется текущая модель — prompt-кэш провайдера не разрывается.',
				intentSwitchConfidenceLabel: 'Уверенность переключения (0–100)',
				intentSwitchConfidenceHelp:
					'Только при такой уверенности классификации можно покинуть текущую модель.',
				intentTimeoutLabel: 'Тайм-аут классификации (мс)',
				intentTimeoutHelp:
					'Бюджет вызова классификатора; тайм-аут или сбой — резервная цепочка (fail-open).',
				intentHistoryMessagesLabel: 'Сообщений истории (1–20)',
				intentHistoryMessagesHelp:
					'Сколько последних сообщений передаётся классификатору.',
				intentHistoryMaxCharsLabel: 'Лимит символов выборки',
				intentContextWindowLabel: 'Окно контекста',
				intentContextWindowHelp: 'Окно контекста (токены), объявляемое псевдомоделью Auto; определяет отображение использования и порог сжатия. Если 0,8× окна опускается ниже порога force, действующее значение автоматически поднимается, чтобы плавная передача сработала раньше.',
				intentHistoryMaxCharsHelp:
					'Общий лимит символов выборки диалога (200–20000).',
				intentFallbackRouteLabel: 'Резервная модель',
				intentFallbackRouteHelp:
					'При сбое классификации: прошлая модель → резерв → первый кандидат; пусто = первый кандидат. Можно задать уровень reasoning; если он не указан, используется значение резервной модели по умолчанию.',
				intentRouteUnset: 'Не задано',
				intentEffortFollow: 'по умолчанию модели',
				intentDockAuto: 'Авто',
				intentDockUnrouted: 'не маршрутизировано',
				intentDockUsing: 'в работе',
				intentDockDecided: 'решено',
				intentDockUnconfigured:
					'Маршрутизация по намерению настроена не полностью',
				intentDockCache: 'Окно кэша: осталось {seconds} с',
				intentDockOverflowRisk: 'Кандидат {model} с окном {window}k ниже линии передачи; возможно переполнение у лимита.',
				intentDockTipCandidates: 'кандидаты: {count}',
				intentDockTipOn: 'вкл',
				intentDockTipOff: 'выкл',
				intentModelLabelTrigger: 'Авто',
				intentModelLabelFull: 'Авто (маршрутизация по намерению)',
				wmDynamicEnabledLabel: 'Динамический watermark',
				wmDynamicEnabledHelp: 'Сдвигает вмешательства watermark вперёд на основе недавних сэмплов; выкл = только статические уровни.',
				wmCacheAdaptiveLabel: 'Адаптивное окно кэша (P90)',
				wmCacheAdaptiveHelp: 'При включении (требуется динамический watermark выше) кэш-TTL, питающий сигнал стоимости, становится P90 недавних промежутков между ходами, зажат в безопасный для вендора диапазон 60s–600s, с fallback на фиксированные 300s при нехватке сэмплов; результаты идут только в журнал хоста, никогда не в инъекцию модели.',
				wmHandoffSplitLabel: 'Разделение документа передачи (min/full)',
				wmHandoffSplitHelp: 'Разделяет документ передачи на обязательный handoff_min (цель, статус, следующие шаги, ключевые файлы/команды, id живых субагентов + пути к отчётам) и необязательное приложение handoff_full (профиль затрат, история решений, открытые вопросы); его пропуск никогда не блокирует передачу. Выкл = прежний единый документ.',
				costProfileEnabledLabel: 'Предзаполнение измеренного профиля затрат',
				costProfileEnabledHelp: 'При включении (требуются разделение передачи выше и включённый авто-trim) приложение handoff_full предзаполняется измеренным профилем затрат на сессию (ходы, токены, доля попаданий в кэш, доли ведущих пулов/моделей); неизмеримые показатели указываются одной строкой, а не оцениваются. Включено по умолчанию.',
				constraintsSectionTitle: 'Распознавание ограничений и аннотации навыков',
				constraintsSectionDescription: 'Рекомендательный (advisory) слой P0 (руководство по рефакторингу §4.1/§4.2): распознаёт ограничения вроде давления контекста или совпадения навыка и аннотирует встроенные навыки; внедряет только одну фактологическую строку тега и таблицу аннотаций — поведение диспетчеризации не меняется.',
				constraintsEnabledLabel: 'Включить внедрение ограничений',
				constraintsEnabledHelp: 'При включении за ход может быть внедрена строка тега [SWITCHMAN:CONSTRAINTS] и таблица аннотированных навыков; выкл = каждая точка внедрения отображается пустой (ноль байт, без diff).',
				skillRegistryDirLabel: 'Каталог реестра навыков',
				skillRegistryDirHelp: 'Открытый реестр навыков (§5.2.2): один подкаталог на локальный навык (SKILL.md) по этому пути; относительные пути разрешаются относительно рабочего каталога сессии, пусто = <cwd>/.dsh-switchman/skills/.',
				poolFeedbackEnabledLabel: 'Цикл обратной связи пулов',
				poolFeedbackEnabledHelp: 'При включении рядом с таблицей пулов может отображаться блок [SWITCHMAN:POOLS-FEEDBACK]: уровни загрузки навыков по lane из аннотаций pool_hint (never / few / often, без абсолютных счётчиков); данным требуется включённое внедрение ограничений. Выкл = точка внедрения отображается пустой (без diff).',
				dispatchStatsEnabledLabel: 'Наблюдаемость результатов диспетчеризации',
				dispatchStatsEnabledHelp: 'При включении хост записывает каждую завершённую диспетчеризацию субагента по pool×model×skill (успех/неудача, задержки, повторные переделки) для статистики пулов и последующей дифференцированной диспетчеризации; счётчики доходят только до логгера хоста и API запросов — никогда до поверхности внедрения модели. Выкл = ноль листенеров, ноль записей.',
				poolDifferentiationEnabledLabel: 'Советы по дифференциации по lane',
				poolDifferentiationEnabledHelp: 'При включении рядом с таблицей пулов может отображаться блок [SWITCHMAN:POOLS-DIFF]: метки направления усилий по lane (raise / steady) и уверенности в переключении (low / high), выведенные из телеметрии диспетчеризации (только метки направления, без чисел); lane ниже порога сэмплов опускаются (= глобальные значения по умолчанию). Только совет — статические пины усилий и параметры watermark остаются нетронутыми; данным требуется наблюдаемость диспетчеризации. Выкл = ноль байт И ноль вычислений.',
				editFeedbackEnabledLabel: 'Корректирующая обратная связь при сбоях edit',
				editFeedbackEnabledHelp: 'При включении промахи нативного edit / str_replace_editor (old_str не найден / несколько совпадений) переписываются в самодостаточную корректирующую обратную связь: выдержки по каждому совпадению с точным текстом файла плюс рецепт повторной попытки, чтобы модель исправляла retry без лишних раундов чтения. Только диагностика — снисходительный матчер никогда не пишет на диск; листенер fail-open (внутренние ошибки пропускают исходный сбой дальше) и срабатывает только на уже провалившихся вызовах. Выкл = в точности поведение до появления функции (голые нативные ошибки).',
				wmDynamicTurnsExpectedLabel: 'Ожидаемое число ходов',
				wmDynamicTurnsExpectedHelp: 'Ожидаемое число ходов до watermark; задаёт динамическое упреждение.',
				wmDynamicLookbackLabel: 'Сэмплы ретроспективы',
				wmDynamicLookbackHelp: 'Недавние сэмплы (по одному на вызов модели), питающие оценку.',
				wmDynamicOutPerMLabel: 'Вывод ¥/M',
				wmDynamicOutPerMHelp: 'Цена за миллион выходных токенов, включаемая в оценку роста.',
				wmDynamicAmortizationLabel: 'Амортизация',
				wmDynamicAmortizationHelp: 'Коэффициент распределения фиксированных накладных расходов вроде системных промптов; выше = консервативнее.',
				trimLadderEnabledLabel: 'Ступенчатая свёртка (T1/T2/T3)',
				trimLadderEnabledHelp: 'Перегоняет накопленные сводки T1 в T2, а T2 — в T3, удерживая длинные сессии плоскими.',
				trimBudgetEnabledLabel: 'Сжимать по бюджету',
				trimBudgetEnabledHelp: 'Добавляет между уровнями давления и роста дополнительный уровень свёртки с абсолютной целью сжатия min(цель пула, текущий × коэффициент); глубина advisory-подталкивания следует тому же коэффициенту. Выкл (или непригодные входы) = fail-open, в точности поведение до появления функции.',
				trimProtectTaskIntentLabel: 'Защитить намерение задачи',
				trimProtectTaskIntentHelp: 'При включении (по умолчанию) первое user-сообщение (намерение задачи) не попадает в диапазон автоматической свёртки. Выключите, чтобы оно сворачивалось как любой другой контент.',
				surfaceFoldLabel: 'Выводить свёртки на поверхность сессии',
				surfaceFoldHelp: 'Добавляет события замены в стиле хоста, чтобы свёртки доходили до провода даже при замороженных диспетчеризациях. Оставьте включённым.',
				trimStateDirLabel: 'Каталог ledger',
				trimStateDirHelp: 'Пусто = стандартный каталог состояния trim для каждого хоста.',
				trimProtectedTailLabel: 'Защищённый хвост (сообщения)',
				trimProtectedTailHelp: 'Последние N сообщений никогда не свёртываются.',
				trimMaxFoldsPerHourLabel: 'Максимум свёрток в час',
				trimMaxFoldsPerHourHelp: 'Ограничение частоты свёрток сторонней моделью (экстренные механические свёртки не учитываются).',
				compressBudgetRatioLabel: 'Коэффициент свёртки по бюджету (0.1–0.9)',
				compressBudgetRatioHelp: 'Глубина свёртки для бюджетного уровня и advisory-подталкивания: цель сжатия = текущий × коэффициент, минимум — бюджет пула. При 0.5 текст подталкивания по умолчанию (“ниже ~50%”) остаётся неизменным.',
				trimLadderT2TokensLabel: 'Масса T2 ступеней (токенов)',
				trimLadderT2TokensHelp: 'Перегоняет сводки T1 в один T2, когда их суммарная масса достигает этого значения.',
				trimLadderT2MinBlocksLabel: 'Блоки T2 ступеней',
				trimLadderT2MinBlocksHelp: 'Минимум активных блоков T1, которые объединяет одна дистилляция T2.',
				trimLadderT3TokensLabel: 'Масса T3 ступеней (токенов)',
				trimLadderT3TokensHelp: 'Сгущает сводки T2 в один T3, когда их суммарная масса достигает этого значения.',
				trimLadderT3MinBlocksLabel: 'Блоки T3 ступеней',
				trimLadderT3MinBlocksHelp: 'Минимум активных блоков T2, которые объединяет одна конденсация T3.',
				trimAdvisoryRepeatLabel: 'Интервал повторного закрепления advisory (мс)',
				trimAdvisoryRepeatHelp: 'Только режим advisory: после закрепления подталкивания в конце сессии оно повторно закрепляется на новом конце каждые столько мс (критическая полоса делит интервал пополам, минимум 45 с). По умолчанию 120000.',
			},
		};

		// ------------------------------------------------------------------
		// Session-header badge (Phase 0, unchanged)
		// ------------------------------------------------------------------

		/** Rotating-arc spinner (SVG SMIL animateTransform): the restricted
		 * dynamic-module runtime exposes no CSS insertion here, and SMIL
		 * animates without lifecycle code or a React state loop. */
		function HandoverSpinner() {
			return h(
				'svg',
				{
					viewBox: '0 0 16 16',
					width: 12,
					height: 12,
					'aria-hidden': true,
					style: { flex: 'none' },
				},
				h(
					'circle',
					{
						cx: 8,
						cy: 8,
						r: 6,
						fill: 'none',
						stroke: 'currentColor',
						strokeWidth: 2,
						strokeDasharray: '9 19',
						strokeLinecap: 'round',
					},
					h('animateTransform', {
						attributeName: 'transform',
						type: 'rotate',
						from: '0 8 8',
						to: '360 8 8',
						dur: '1s',
						repeatCount: 'indefinite',
					}),
				),
			);
		}

		function SwitchmanBadge({
			locale,
			t,
			sessionId,
			useProjection,
			useSessions,
		}) {

			// Subscription only: stable snapshot via getLocale() re-renders on switch.
			React.useSyncExternalStore(
				(fn) => locale.subscribe(fn),
				() => locale.getLocale(),
			);
			// Re-render when the manual interface-locale override changes.
			React.useSyncExternalStore(subscribeUiLocale, () => uiLocaleVersion);
			// Live handover cue: during the handover window the session
			// GUI has no motion of its own, so the badge polls the Host's
			// handover-state route (phases recorded from runHandover's first
			// synchronous line) and flips to an animated status chip. Fast
			// cadence while in flight, slow otherwise; a failed fetch or an
			// older Host reads as "no handover" and never blocks the badge.
			const [handover, setHandover] = React.useState(null);
			React.useEffect(() => {
				let stopped = false;
				let timer = null;
				const tick = async () => {
					let live = null;
					// NOTE: the handover-state route is not session-scoped, so
					// this reflects ANY in-flight handover (cross-session bleed
					// with several open sessions) — accepted: cosmetic, and
					// the desktop GUI renders one session header at a time.
					try {
						const reply = await api.get('handover-state');
						if (reply?.ok && reply.value?.count > 0)
							live = reply.value.handovers[0] ?? null;
					} catch {
						live = null;
					}
					if (stopped) return;
					setHandover(live);
					timer = setTimeout(tick, live === null ? 10_000 : 3_000);
				};
				void tick();
				return () => {
					stopped = true;
					if (timer !== null) clearTimeout(timer);
				};
			}, []);
			// ---- Session model line ----
			// The slot is session-scoped, so `sessionId` names the open session
			// and `useProjection` reads its live projection faces (standard kit
			// members; both degrade to no-ops outside the kit, same guard shape
			// as the vision dock entry). Switching sessions re-materializes the
			// standard props, so the face re-binds and the old subscription is
			// dropped by the hook machinery — no manual lifecycle here.
			const projectionHook =
				typeof useProjection === 'function' ? useProjection : () => undefined;
			const liveSelection = projectionHook('modelSelection');
			// NEVER touch services this plugin did not declare in inject:
			// the dynamic-module guard THROWS on `ctx.<undeclared>` access
			// (ctx.sessions did exactly that and the slot occurrence error
			// boundary swallowed it — the badge silently vanished this way).
			// Session facts arrive only through framework-bound kit hooks, and
			// every selector must return a value-stable primitive.
			const sessionsHook =
				typeof useSessions === 'function' ? useSessions : () => undefined;
			// Durable metadata separates subagent sessions from root ones
			// (summary `origin`/`parentId`). A root session's model already has
			// the composer's model selector, so the line stays subagent-only.
			const subagentKey = sessionsHook((list) => {
				if (list == null) return 'absent';
				const summary =
					sessionId != null ? list.byId?.[sessionId] : undefined;
				if (summary === undefined) return 'absent';
				return summary.origin === 'subagent' ||
					summary.parentId !== undefined
					? 'subagent'
					: 'root';
			});
			const isSubagent = subagentKey === 'subagent';
			// Fallback for sessions whose retained face has not carried the
			// key yet: the manager's shared list snapshot often already holds
			// explicitly loaded projections (sidebar-visible subagents).
			const fallbackText = sessionsHook((list) => {
				if (list == null) return '';
				const selection =
					sessionId != null
						? list.projectionsBySession?.[sessionId]?.values
								?.modelSelection
						: undefined;
				const model = selection?.next ?? selection?.lastUsed;
				if (model == null) return '';
				return `${model.provider}/${model.model}${
					model.reasoningEffort ? `@${model.reasoningEffort}` : ''
				}`;
			});
			const liveModel =
				liveSelection?.next ?? liveSelection?.lastUsed ?? null;
			const modelText =
				liveModel == null
					? (fallbackText ?? '')
					: `${liveModel.provider}/${liveModel.model}${
							liveModel.reasoningEffort
								? `@${liveModel.reasoningEffort}`
								: ''
						}`;
			const modelChip =
				isSubagent && modelText !== ''
					? h(
							'span',
							{
								title: modelText,
								'data-dsh-switchman': 'session-model',
								style: {
									borderRadius: 'var(--dsw-radius-xs)',
									height: '22px',
									color: 'var(--dsw-alias-label-tertiary)',
									whiteSpace: 'nowrap',
									display: 'inline-flex',
									alignItems: 'center',
									gap: '4px',
									padding: '0 8px',
									fontSize: '12px',
									lineHeight: '22px',
									flex: 'none',
								},
							},
							h('span', { 'aria-hidden': true, style: { flex: 'none' } }, '◇'),
							h('span', null, modelText),
						)
					: null;
			/** Append the model chip without disturbing the status chip shapes. */
			const withModelChip = (chip) =>
				modelChip === null ? chip : h(React.Fragment, null, chip, modelChip);
			if (handover !== null) {
				const phaseKey =
					handover.phase === 'backup'
						? 'handoverPhaseBackup'
						: handover.phase === 'continuation'
							? 'handoverPhaseContinuation'
							: 'handoverPhaseCompacting';
				const seconds = Math.max(
					0,
					Math.round((Date.now() - (handover.at ?? Date.now())) / 1000),
				);
				const status = h(
					'span',
					{
						title: `${t('handoverActiveTip')}（${seconds}s）`,
						role: 'status',
						'data-dsh-switchman': 'handover-active',
						style: {
							borderRadius: 'var(--dsw-radius-xs)',
							background: 'var(--dsw-alias-interactive-bg-hover, transparent)',
							color: 'var(--dsw-alias-state-business-primary, inherit)',
							height: '22px',
							whiteSpace: 'nowrap',
							display: 'inline-flex',
							alignItems: 'center',
							gap: '4px',
							padding: '0 8px',
							fontSize: '12px',
							lineHeight: '22px',
							flex: 'none',
						},
					},
					h(HandoverSpinner, null),
					h('span', null, `${t('handoverActive')} · ${t(phaseKey)}`),
				);
				return withModelChip(status);
			}
			const text = t('badge');
			const tip = t('badgeTip');
			const status = h(
				'span',
				{
					title: tip,
					'data-dsh-switchman': 'team-autonomy',
					style: {
						borderRadius: 'var(--dsw-radius-xs)',
						// NOTE: --dsw-alias-fill-tsp-secondary (used by the shipped preset
						// chip) is a dangling reference — no --dsw-alias-fill-* family exists
						// in the theme alias tables, so it silently computes to transparent.
						// Use the real hover-fill alias (defined for both light and dark).
						background: 'var(--dsw-alias-interactive-bg-hover, transparent)',
						height: '22px',
						color: 'var(--dsw-alias-label-tertiary)',
						whiteSpace: 'nowrap',
						display: 'inline-flex',
						alignItems: 'center',
						gap: '4px',
						padding: '0 8px',
						fontSize: '12px',
						lineHeight: '22px',
						flex: 'none',
					},
				},
				h('span', { 'aria-hidden': true, style: { flex: 'none' } }, '⚡'),
				h('span', null, text),
			);
			return withModelChip(status);
		}

		/** Composer-dock vision entry. Two jobs:
		 *
		 * 1. Guidance chip — DSH refuses to send pasted images while the
		 *    session model has no image input; switchman's unlock is the
		 *    /vision command backed by the vision pool. The chip renders
		 *    ONLY when the Host probe positively confirms a text-only
		 *    model (imageCapable === false); null (unresolved — no llm
		 *    service, unknown session, fresh auto session with no routing
		 *    decision yet) stays silent, because claiming "not supported"
		 *    without a verdict was this feature's own bug (it warned on
		 *    vision-capable models too). Refreshes IMMEDIATELY on a model
		 *    switch (the modelSelection projection's `next` flips the moment
		 *    the dropdown pick lands) and after each send (an auto session's
		 *    decided route may change) via staggered catch-up fetches, with
		 *    the slow 15s poll only as a fallback; any failure renders
		 *    nothing.
		 * 2. Reactive auto-conversion (v1) — when a plain send is refused
		 *    host-side (session/attachment-invalid), rewrite the draft as
		 *    "/vision <original text>" and resubmit once; the claimed
		 *    command submit carries the restored draft attachments past
		 *    the model gate to the /vision handler. The refusal code is
		 *    the authoritative image-gate signal; the probe's
		 *    imageCapable only brakes the conversion when it positively
		 *    says true. Session-scoped dock entries receive the standard
		 *    kit (inputActions, useInput, useSession, useProjection)
		 *    automatically; loop safety = one conversion per promptError
		 *    object identity + never converting a draft that already
		 *    starts with "/". */
		function VisionDockEntry({ t, sessionId, inputActions, useInput, useSession, useProjection }) {
			const [vision, setVision] = React.useState(null);
			const [notice, setNotice] = React.useState(false);
			// Refresh pulse — bumped by model-selection changes (composer
			// dropdown) and send bursts (draft dropping to empty), mirroring
			// IntentDockEntry's burst mechanism so the verdict updates
			// immediately on a model switch instead of waiting out the
			// 15s fallback poll. Restarts the probe effect below.
			const [pulse, setPulse] = React.useState(0);
			const handled = React.useRef(null);
			const latest = React.useRef({ vision: null, draft: '', attachmentIds: [] });
			React.useEffect(() => {
				let stopped = false;
				let timer = null;
				// The probe must judge the CURRENT conversation's model: pass
				// the session scope's identity so the Host resolves
				// imageCapable from that session's model selection (subagent
				// sessions included); without it the Host falls back to the
				// root session and mislabels text-only children. Restarting
				// the loop on `sessionId`/`pulse` re-probes immediately on a
				// switch or a model-selection change.
				const query =
					typeof sessionId === 'string' && sessionId !== ''
						? `?session=${encodeURIComponent(sessionId)}`
						: '';
				const tick = async () => {
					// One fetch at a time; a catch-up landing mid-flight
					// queues exactly one short-delay re-run instead of
					// forking a second poll loop (same guard as the intent
					// chip).
					if (inflight) {
						rerun = true;
						return;
					}
					inflight = true;
					let next = null;
					try {
						const reply = await api.get(`vision-state${query}`);
						if (reply?.ok && reply.value && typeof reply.value === 'object')
							next = {
								poolConfigured: reply.value.poolConfigured === true,
								imageCapable: reply.value.imageCapable,
							};
					} catch {
						next = null;
					}
					inflight = false;
					if (stopped) return;
					setVision(next);
					timer = setTimeout(tick, rerun ? 400 : 15_000);
					rerun = false;
				};
				let inflight = false;
				let rerun = false;
				void tick();
				// Catch-up fetches after the trigger — the model/selection
				// event needs one append round-trip before the Host's
				// observeSession read reflects it, and auto sessions may
				// re-decide the route during prepareCall; 4s covers both.
				const catchups = [400, 1800, 4000].map((ms) =>
					setTimeout(() => {
						if (stopped) return;
						if (timer !== null) clearTimeout(timer);
						void tick();
					}, ms),
				);
				return () => {
					stopped = true;
					if (timer !== null) clearTimeout(timer);
					for (const c of catchups) clearTimeout(c);
				};
			}, [sessionId, pulse]);
			// Standard kit props are guaranteed by the session scope, but the
			// hooks must be called unconditionally — degrade to no-op sources
			// if a future shell ever mounts this entry outside that scope.
			const inputHook =
				typeof useInput === 'function' ? useInput : () => () => ({ draft: '', attachmentIds: [] });
			const sessionHook =
				typeof useSession === 'function' ? useSession : () => () => null;
			const projectionHook =
				typeof useProjection === 'function' ? useProjection : () => () => undefined;
			const input = inputHook((s) => s) ?? {};
			const promptError = sessionHook((s) => s.promptError);
			// Wire view of the durable model-selection fold (same source the
			// composer dropdown reads); `next` flips the moment a
			// model/selection event lands, before any request runs.
			const selection = projectionHook('modelSelection');
			const draft = typeof input.draft === 'string' ? input.draft : '';
			// Pulse trigger 1: any model-selection change (dropdown pick).
			// The key string covers next+lastUsed so a re-render with a new
			// object identity but the same selection does not pulse; the ref
			// seeds from the first render's key so mounting with an existing
			// selection does not pulse either (same seeding pattern as
			// prevDraft below and IntentDockEntry's burst ref).
			const selectionKey =
				selection && typeof selection === 'object'
					? [
							selection.next?.provider ?? '',
							selection.next?.model ?? '',
							selection.next?.reasoningEffort ?? '',
							selection.lastUsed?.provider ?? '',
							selection.lastUsed?.model ?? '',
						].join('|')
					: null;
			const prevSelectionKey = React.useRef(selectionKey);
			// Pulse trigger 2: send burst (draft dropping to empty) — an
			// auto session's decided route may have changed.
			const prevDraft = React.useRef(draft);
			React.useEffect(() => {
				const selectionChanged = prevSelectionKey.current !== selectionKey;
				const sendBurst = prevDraft.current !== '' && draft === '';
				prevSelectionKey.current = selectionKey;
				prevDraft.current = draft;
				if (selectionChanged || sendBurst) setPulse((n) => n + 1);
			}, [selectionKey, draft]);
			latest.current = {
				vision,
				draft,
				attachmentIds: Array.isArray(input.attachmentIds) ? input.attachmentIds : [],
			};
			React.useEffect(() => {
				if (promptError == null || promptError === handled.current) return;
				handled.current = promptError;
				if (promptError.op !== 'send') return; // stop failures are not ours
				const code = promptError.error?.code;
				if (code !== 'session/attachment-invalid' && code !== 'subagent/attachment-invalid') return;
				// Let InputBar's failure restore of the draft and attachments
				// land before reading them.
				const timer = setTimeout(() => {
					const snap = latest.current;
					// The refusal code below is the authoritative image-gate
					// signal; vision.imageCapable is only a secondary brake.
					// The Host probe legitimately yields null (unknown) when
					// its model-info resolution fails, so skip ONLY when the
					// probe positively says the model reads images.
					if (snap.vision?.imageCapable === true) return;
					const text = snap.draft.trim();
					if (text.startsWith('/')) return; // already a command path — never loop
					if (snap.attachmentIds.length === 0) return;
					if (typeof inputActions?.setDraft !== 'function' || typeof inputActions?.submit !== 'function')
						return;
					inputActions.setDraft(text === '' ? '/vision' : `/vision ${text}`);
					inputActions.submit();
					setNotice(true);
					setTimeout(() => setNotice(false), 6_000);
				}, 300);
				return () => clearTimeout(timer);
			}, [promptError, inputActions]);
			if (vision === null && !notice) return null;
			// The dock zone spans the full conversation width while the
			// composer card is a centered column (max-width contract). The
			// hero state narrows the whole stack, the active state does
			// not — so a bare <p> lands hard against the far left once a
			// conversation starts. Mirror the shell's own QueueDock column
			// formula (same CSS custom properties) to keep every line's
			// left edge tracking the input card in both states; fallback
			// values degrade to the shell defaults if a variable is unset.
			const dockColumnStyle = {
				boxSizing: 'border-box',
				width: 'calc(100% - var(--dsh-composer-side-clearance, 16px) - var(--dsh-composer-side-clearance, 16px))',
				maxWidth: 'var(--dsh-composer-card-max-width, 780px)',
				margin: '0 auto',
				flex: 'none',
				// Keep the rhythm between the notice and hint lines equal to
				// the composer stack gap they no longer participate in.
				display: 'flex',
				flexDirection: 'column',
				gap: 'var(--dsh-composer-stack-gap, 6px)',
			};
			return h(
				'div',
				{
					'data-dsh-switchman': 'vision-dock-column',
					style: dockColumnStyle,
				},
				notice
					? h(
							'p',
							{
								'data-dsh-switchman': 'vision-auto-converted',
								style: {
									margin: '0',
									padding: '2px 0',
									color: 'var(--dsw-alias-label-secondary)',
									fontSize: '12px',
									lineHeight: '1.6',
								},
							},
							'↻ ',
							t('visionAutoConverted'),
						)
					: null,
				// Hint ONLY on a positively confirmed text-only model
				// (imageCapable === false). null means "unknown" (no llm
				// service, unreadable session, auto session with no routing
				// decision yet) — render nothing rather than a false
				// "not supported" claim; the refusal-driven auto-conversion
				// above still covers genuinely text-only sends.
				vision !== null && vision.imageCapable === false
					? h(
							'p',
							{
								'data-dsh-switchman': 'vision-hint',
								style: {
									margin: '0',
									padding: '2px 0',
									color: 'var(--dsw-alias-label-tertiary)',
									fontSize: '12px',
									lineHeight: '1.6',
								},
							},
							'⚠ ',
							t(vision.poolConfigured ? 'visionHintUseVision' : 'visionHintNeedsPool'),
						)
					: null,
			);
		}

		/** Composer dock chip for trim pressure (conversation.input.dock,
		 * order 88 — one slot below the intent chip's 89): shows the fold
		 * engine's own pressure figure — the LAST PAID prompt (max of view/
		 * wire) over the effective window (cap included) — next to the
		 * composer. This is the number the trim nudges and tiers act on, and
		 * it is deliberately NOT the composer context meter's projection:
		 * different numerator (paid vs projected) and denominator (effective
		 * window vs model window), so the two figures answer different
		 * questions and legitimately diverge (the tooltip spells this out).
		 * Polls the Host trim-pressure route every 15s; disabled trim, an
		 * unknown window, or any fetch failure renders null (fail-silent).
		 * Pure display — no interactive controls. */
		function TrimDockEntry({ t, sessionId, useProjection }) {
			const [snap, setSnap] = React.useState(null);
			// Realtime trigger ([2026-11-15] user report: after a fold ships the chip
			// kept the pre-fold percentage for up to one 15s poll — the Host snapshot
			// recomputes per request, so the lag was entirely client-side). The
			// contextPressure projection face folds EVERY surface event, including
			// the trim engine's fold-commit replacements, so its value changes the
			// moment a fold lands; it is also stable-primitive-safe to observe with
			// useSyncExternalStore (the shipped ContextMeter does exactly this).
			// Subscribing to that face makes the poll loop fetch immediately on
			// each pressure change (fold commit AND normal turn growth) and keeps
			// the 15s timer only as the drift fallback (cooldown countdown, model
			// window changes — inputs the projection does not see).
			const projectionHook =
				typeof useProjection === 'function' ? useProjection : () => undefined;
			const pressureFace = projectionHook('contextPressure');
			const pressureSignal =
				pressureFace == null
					? null
					: `${pressureFace.projectedTokens ?? pressureFace.pressureTokens ?? ''}|${pressureFace.contextWindow ?? ''}`;
			const [pulse, setPulse] = React.useState(0);
			React.useEffect(() => {
				setPulse((n) => n + 1);
			}, [pressureSignal]);
			React.useEffect(() => {
				let stopped = false;
				let timer = null;
				const query =
					typeof sessionId === 'string' && sessionId !== ''
						? `?session=${encodeURIComponent(sessionId)}`
						: '';
				const tick = async () => {
					let next = null;
					try {
						const reply = await api.get(`trim-pressure${query}`);
						const value = reply?.ok ? reply.value : null;
						if (
							value &&
							typeof value === 'object' &&
							value.available === true &&
							typeof value.pressure === 'number' &&
							typeof value.window === 'number' &&
							value.window > 0
						)
							next = {
								mode: value.mode === 'advisory' || value.mode === 'auto' ? value.mode : null,
								pressure: Math.round(value.pressure),
								mass: typeof value.mass === 'number' ? value.mass : null,
								window: value.window,
								advisoryLine:
									typeof value.advisoryLine === 'number' ? value.advisoryLine : null,
								criticalLine:
									typeof value.criticalLine === 'number' ? value.criticalLine : null,
								reliefCooldown:
									typeof value.reliefCooldownRemaining === 'number'
										? Math.max(0, Math.round(value.reliefCooldownRemaining / 1000))
										: null,
								reliefReady: value.reliefReady === true,
							};
					} catch {
						next = null;
					}
					if (stopped) return;
					setSnap(next);
					timer = setTimeout(tick, 15_000);
				};
				void tick();
				return () => {
					stopped = true;
					if (timer !== null) clearTimeout(timer);
				};
			}, [sessionId, pulse]);
			if (snap === null) return null;
			// Same dock-column formula as the sibling chips: keep the chip's
			// left edge tracking the centered composer card.
			const tipLines = [
				t('trimDockTipDomain'),
				snap.mass !== null
					? t('trimDockTipMass', { mass: snap.mass, window: snap.window })
					: null,
				snap.mode !== null ? t('trimDockTipMode', { mode: snap.mode }) : null,
				 snap.reliefCooldown !== null && snap.reliefCooldown > 0
					? t('trimDockTipCooldown', { seconds: snap.reliefCooldown })
					: null,
				snap.reliefReady ? t('trimDockTipReady') : null,
			].filter((line) => line !== null);
			const nearCritical =
				snap.criticalLine !== null && snap.pressure >= snap.criticalLine;
			const nearLine =
				!nearCritical &&
				snap.advisoryLine !== null &&
				snap.pressure >= snap.advisoryLine;
			return h(
				'div',
				{
					'data-dsh-switchman': 'trim-dock-column',
					style: {
						boxSizing: 'border-box',
						width: 'calc(100% - var(--dsh-composer-side-clearance, 16px) - var(--dsh-composer-side-clearance, 16px))',
						maxWidth: 'var(--dsh-composer-card-max-width, 780px)',
						margin: '0 auto',
						flex: 'none',
						display: 'flex',
						flexDirection: 'column',
						gap: 'var(--dsh-composer-stack-gap, 6px)',
					},
				},
				h(
					'p',
					{
						'data-dsh-switchman': 'trim-dock-chip',
						title: tipLines.join(' · '),
						style: {
							margin: '0',
							padding: '2px 0',
							color: nearCritical
								? 'var(--dsw-alias-state-error-primary, inherit)'
								: nearLine
								? 'var(--dsw-alias-state-business-primary, inherit)'
								: 'var(--dsw-alias-label-tertiary, inherit)',
							fontSize: '12px',
							lineHeight: '1.6',
						},
					},
					'⚙ ',
					t('trimDockLabel', { pressure: snap.pressure, line: snap.advisoryLine }),
				),
			);
		}
		/** Composer dock chip for intent routing (conversation.input.dock,
		 * order 89 — one slot above the vision entry's 90): shows where the
		 * session's auto-selected pseudo-model currently routes AND the
		 * last decision's recommendation with its confidence as two labeled
		 * segments (they coincide — decide-and-apply — but the labels make
		 * "in use" vs "decided" explicit). Polls the Host intent-state
		 * route every 15s exactly like the vision entry; a failed fetch or
		 * a non-auto session renders null (fail-silent).
		 * Pure display — no interactive controls (reset arrives later). */
		function IntentDockEntry({ t, sessionId, useInput }) {
			const [intent, setIntent] = React.useState(null);
			// Send-burst detection: the composer draft dropping from non-empty
			// to empty marks the moment a message leaves — the Host classifies
			// DURING that turn's prepareCall, so a few staggered catch-up
			// fetches right after make the chip flip in well under a second
			// instead of waiting for the 15s poll.
			const inputHook =
				typeof useInput === 'function' ? useInput : () => () => ({ draft: '' });
			const input = inputHook((s) => s) ?? {};
			const draft = typeof input.draft === 'string' ? input.draft : '';
			const prevDraft = React.useRef(draft);
			const [burst, setBurst] = React.useState(0);
			React.useEffect(() => {
				const was = prevDraft.current;
				prevDraft.current = draft;
				if (was !== '' && draft === '') setBurst((n) => n + 1);
			}, [draft]);
			React.useEffect(() => {
				let stopped = false;
				let timer = null;
				let inflight = false;
				let rerun = false;
				// Latest event seq this chip has RENDERED (host intent-state
				// `eventSeq`). A fetch that started before a newer push landed
				// may return an older snapshot; ordering by seq keeps the newer
				// one, so a stale reply can never roll the chip back.
				let renderedSeq = 0;
				// AbortController for the parked long-poll so unmount/session
				// switch cancels the hold at once (the Host aborts its waiter).
				let pollAbort = null;
				// Session-scoped slot: pass the scope's identity so the Host
				// resolves intent-state for THIS session (restart on switch).
				const query =
					typeof sessionId === 'string' && sessionId !== ''
						? `?session=${encodeURIComponent(sessionId)}`
						: '';
				const canLongPoll = query !== '';
				const tick = async () => {
					// One fetch at a time; a catch-up landing mid-flight
					// queues exactly one short-delay re-run instead of
					// forking a second poll loop.
					if (inflight) {
						rerun = true;
						return;
					}
					inflight = true;
					let next = null;
					try {
						const reply = await api.get(`intent-state${query}`);
						const value = reply?.ok ? reply.value : null;
						// Drop a snapshot older than what is already rendered
						// (see renderedSeq above): only advance, never regress.
						if (
							value &&
							typeof value === 'object' &&
							typeof value.eventSeq === 'number' &&
							value.eventSeq < renderedSeq
						)
							next = 'stale';
						// Shape per design §5; anything unexpected degrades to
						// null (no chip), never to a wrong label.
						if (
							value &&
							typeof value === 'object' &&
							value.autoSelected === true
						)
							next = {
								enabled: value.enabled === true,
								configured: value.configured === true,
								model:
									value.current &&
									typeof value.current === 'object' &&
									typeof value.current.model === 'string' &&
									value.current.model !== ''
										? value.current.model
										: null,
								confidence:
									value.lastDecision &&
									typeof value.lastDecision === 'object' &&
									typeof value.lastDecision.confidence === 'number'
										? value.lastDecision.confidence
										: null,
								decisionModel:
									// lastDecision.best is "provider/model"; display the
									// model part only, matching the routed model above.
									value.lastDecision &&
									typeof value.lastDecision === 'object' &&
									typeof value.lastDecision.best === 'string' &&
									value.lastDecision.best !== ''
										? value.lastDecision.best.slice(value.lastDecision.best.indexOf('/') + 1)
										: null,
								cacheSeconds:
									typeof value.cacheWindowRemainingMs === 'number' &&
									value.cacheWindowRemainingMs > 0
										? Math.round(value.cacheWindowRemainingMs / 1000)
										: null,
								// context.overflowRisk passthrough: keep the
								// risk line only when the Host also named the
								// narrowest candidate and its window (the
								// tooltip needs both); anything missing
								// degrades to null like every other segment.
								overflowRisk:
									value.context &&
									typeof value.context === 'object' &&
									value.context.overflowRisk === true &&
									typeof value.context.minCandidateWindow === 'number' &&
									value.context.minCandidateWindow > 0 &&
									typeof value.context.minCandidateModel === 'string' &&
									value.context.minCandidateModel !== ''
										? {
												model: value.context.minCandidateModel,
												windowK: Math.round(
													value.context.minCandidateWindow / 1000,
												),
											}
										: null,
								candidates: Array.isArray(value.candidates)
									? value.candidates.length
									: 0,
								// Event seq this snapshot carries (host orders
								// chip updates by it; see renderedSeq).
								seq: typeof value.eventSeq === 'number' ? value.eventSeq : 0,
							};
					} catch {
						next = null;
					}
					inflight = false;
					if (stopped) return;
					if (next !== 'stale') {
						if (next === null) renderedSeq = 0;
						else renderedSeq = next.seq;
						setIntent(next === 'stale' ? null : next);
					}
					timer = setTimeout(tick, rerun ? 400 : 15_000);
					rerun = false;
				};
				// Host→Client push: park one long-poll on intent-events; the
				// Host answers the instant a decision commits (or intent-reset
				// clears the session), so the chip updates immediately instead
				// of waiting for the 15s fallback poll or a burst catch-up.
				// Falls back silently to polling alone when the hold fails.
				const watch = async () => {
					while (!stopped) {
						pollAbort = new AbortController();
						let moved = false;
						try {
							const reply = await api.get(
								`intent-events${query}&after=${renderedSeq}`,
								pollAbort.signal,
							);
							moved = reply?.ok && typeof reply.value?.seq === 'number' && reply.value.seq > renderedSeq;
						} catch {
							moved = false;
						}
						if (stopped) return;
						if (moved) {
							if (timer !== null) clearTimeout(timer);
							void tick();
						} else {
							// Hold timed out / aborted / errored: back off a bit
							// before re-arming so a broken route cannot spin.
							await new Promise((r) => {
								const id = setTimeout(r, 3_000);
								pollAbort = new AbortController();
								pollAbort.signal.addEventListener('abort', () => {
									clearTimeout(id);
									r();
								});
							});
						}
					}
				};
				void tick();
				if (canLongPoll) void watch();
				// Catch-up fetches after each send (burst) — the decision
				// lands during prepareCall, typically within milliseconds
				// for a local classifier; 4s covers a slow chat-channel one.
				const catchups = [400, 1800, 4000].map((ms) =>
					setTimeout(() => {
						if (stopped) return;
						if (timer !== null) clearTimeout(timer);
						void tick();
					}, ms),
				);
				return () => {
					stopped = true;
					if (timer !== null) clearTimeout(timer);
					for (const c of catchups) clearTimeout(c);
					// Cancel the parked long-poll so the Host waiter is
					// aborted at once instead of idling until the hold ends.
					pollAbort?.abort();
				};
			}, [sessionId, burst]);
			if (intent === null) return null;
			const tipLines = [
				`${t('intentEnabledLabel')}: ${t(
					intent.enabled ? 'intentDockTipOn' : 'intentDockTipOff',
				)}`,
				intent.configured ? null : t('intentDockUnconfigured'),
				t('intentDockTipCandidates', { count: intent.candidates }),
				intent.cacheSeconds !== null
					? t('intentDockCache', { seconds: intent.cacheSeconds })
					: null,
				intent.overflowRisk !== null
					? t('intentDockOverflowRisk', {
							model: intent.overflowRisk.model,
							window: intent.overflowRisk.windowK,
						})
					: null,
			].filter((line) => line !== null);
			// Same dock-column formula as VisionDockEntry: keep the chip's
			// left edge tracking the centered composer card in both shell
			// states (hero narrows the stack, active does not).
			return h(
				'div',
				{
					'data-dsh-switchman': 'intent-dock-column',
					style: {
						boxSizing: 'border-box',
						width: 'calc(100% - var(--dsh-composer-side-clearance, 16px) - var(--dsh-composer-side-clearance, 16px))',
						maxWidth: 'var(--dsh-composer-card-max-width, 780px)',
						margin: '0 auto',
						flex: 'none',
						display: 'flex',
						flexDirection: 'column',
						gap: 'var(--dsh-composer-stack-gap, 6px)',
					},
				},
				h(
					'p',
					{
						'data-dsh-switchman': 'intent-dock-chip',
						title: tipLines.join(' · '),
						style: {
							margin: '0',
							padding: '2px 0',
							color: intent.configured
								? 'var(--dsw-alias-label-secondary)'
								: 'var(--dsw-alias-state-error-primary)',
							fontSize: '12px',
							lineHeight: '1.6',
						},
					},
					'⚡ ',
					t('intentDockAuto'),
					' · ',
					// Dual display: the route in use RIGHT NOW and the last
					// decision's recommendation with its confidence — they
					// coincide after every send (decide-and-apply), but the
					// explicit labels answer "is this what I'm using or what
					// it suggests?" without guessing.
					intent.model !== null
						? [
								`${t('intentDockUsing')} ${intent.model}`,
								intent.decisionModel !== null
									? `${t('intentDockDecided')} ${intent.decisionModel}${
											intent.confidence !== null ? ` (${intent.confidence}%)` : ''
										}`
									: null,
							]
								.filter((part) => part !== null)
								.join(' · ')
						: t('intentDockUnrouted'),
					intent.configured ? null : ` · ${t('intentDockUnconfigured')}`,
				),
			);
		}

		/** Composer model-label override (conversation.input.model.label):
		 * SINGLE seat — once registered, this component renders EVERY
		 * model's label in trigger, menu, and option rows; the owner's
		 * `fallback` (model.name) applies only while the seat is
		 * unregistered. So: the pseudo provider 'dsh-switchman-auto'
		 * presents as the short 「自动」 in the trigger caption and
		 * 「自动（意图识别）」 in the root menu's current value and each
		 * option row; every other provider renders the catalog model name
		 * verbatim. Returning null here would blank the label (single
		 * seats have no per-dispatch fallback), which is why the fallback
		 * body is rendered explicitly. Fail-silent by contract. */
		function IntentModelLabel({ provider, model, placement, t }) {
			const fallback =
				typeof model?.name === 'string' && model.name !== ''
					? model.name
					: '';
			try {
				if (provider?.id !== 'dsh-switchman-auto')
					return h('span', null, fallback);
				if (placement === 'trigger')
					return h('span', null, t('intentModelLabelTrigger'));
				if (placement === 'menu' || placement === 'option')
					return h('span', null, t('intentModelLabelFull'));
				return h('span', null, fallback);
			} catch {
				return h('span', null, fallback);
			}
		}

		/** Unsaved-changes marks of the mounted settings pages, for the sidebar
		 * entry dot. The page may be mounted more than once (main panel,
		 * settings section, bundle config), so every instance owns a token
		 * and the dot reads the union. Module-level on purpose: three mounts
		 * must not overwrite one another. */
		const panelDirty = new Map();
		const panelDirtyListeners = new Set();
		let panelDirtyToken = 0;
		function nextPanelDirtyToken() {
			panelDirtyToken += 1;
			return panelDirtyToken;
		}
		function panelDirtySnapshot() {
			for (const dirty of panelDirty.values()) if (dirty) return true;
			return false;
		}
		function publishPanelDirty(token, dirty) {
			if (dirty) panelDirty.set(token, true);
			else panelDirty.delete(token);
			for (const listener of panelDirtyListeners) listener();
		}
		/** A settings page reports its unsaved state under its own token. */
		function usePublishPanelDirty(token, dirty) {
			React.useEffect(() => {
				publishPanelDirty(token, dirty);
				return () => publishPanelDirty(token, false);
			}, [token, dirty]);
		}
		const subscribePanelDirty = (listener) => {
			panelDirtyListeners.add(listener);
			return () => {
				panelDirtyListeners.delete(listener);
			};
		};

		/** Memories waiting to be filed, across every project — the total the
		 * Memory tab's label and the sidebar entry dot show. The manager
		 * publishes it after every project-list load; between visits a shared
		 * poller keeps it current, because an agent's `sw_memory_save` lands
		 * in the inbox while the settings page is closed. Module-level on
		 * purpose: the page may be mounted up to three times and the sidebar
		 * row reads the same total. The snapshot is the total itself — a
		 * primitive `useSyncExternalStore` can compare. */
		const MEMORY_INBOX_POLL_MS = 10_000;
		const memoryInbox = { total: 0, listeners: new Set(), subscribers: 0, timer: null, chain: 0 };
		function memoryInboxSnapshot() {
			return memoryInbox.total;
		}
		/** Recompute the total from `memory/projects` rows; a changed total
		 * wakes every subscriber. A row without an `inbox` count (a host older
		 * than 1.19.0) adds nothing. */
		function publishMemoryInbox(rows) {
			// A reply without a rows array says nothing about the inbox: the total
			// stays as it is, so a malformed `ok` reply cannot blank the dot.
			if (!Array.isArray(rows)) return;
			const total = rows.reduce(
				(sum, row) => sum + (Number.isInteger(row?.inbox) && row.inbox > 0 ? row.inbox : 0),
				0,
			);
			if (total === memoryInbox.total) return;
			memoryInbox.total = total;
			for (const listener of memoryInbox.listeners) listener();
		}
		/** One turn of the poll: a hidden document skips its request, a failed
		 * read keeps the last total (no flicker). */
		async function refreshMemoryInbox() {
			if (document.visibilityState === 'hidden') return;
			const reply = await api.get('memory/projects');
			if (reply.ok) publishMemoryInbox(reply.value?.projects);
		}
		/** One shared poll of `memory/projects`: the first subscriber starts
		 * it and the last one stops it, so three page mounts and the sidebar
		 * row cost one request per interval. `chain` abandons a tick that is
		 * still awaiting its answer when its poll is stopped: a newer start
		 * owns the interval, the old tick never reschedules. */
		function startMemoryInboxPoll() {
			const chain = (memoryInbox.chain += 1);
			const tick = async () => {
				await refreshMemoryInbox();
				if (chain !== memoryInbox.chain) return;
				memoryInbox.timer = setTimeout(() => {
					memoryInbox.timer = null;
					void tick();
				}, MEMORY_INBOX_POLL_MS);
			};
			void tick();
		}
		function stopMemoryInboxPoll() {
			memoryInbox.chain += 1;
			if (memoryInbox.timer !== null) {
				clearTimeout(memoryInbox.timer);
				memoryInbox.timer = null;
			}
		}
		const subscribeMemoryInbox = (listener) => {
			memoryInbox.listeners.add(listener);
			memoryInbox.subscribers += 1;
			if (memoryInbox.subscribers === 1) startMemoryInboxPoll();
			// Idempotent: a repeated call releases nothing more, so it cannot stop
			// the poll while another mount still subscribes.
			let subscribed = true;
			return () => {
				if (!subscribed) return;
				subscribed = false;
				memoryInbox.listeners.delete(listener);
				memoryInbox.subscribers -= 1;
				if (memoryInbox.subscribers === 0) stopMemoryInboxPoll();
			};
		};

		/** Attention dot in the panel row's trailing corner
		 * (sidebar.panellist.trailing contract: inline and non-interactive;
		 * the shell's .panelTrailing wrapper owns the collapsed-rail
		 * position). Shown while any mounted settings page has unsaved
		 * changes or any memory waits to be filed; the dot is decorative,
		 * the hidden text names every reason that shows it. */
		function SwitchmanPanelDot({ t }) {
			const dirty = React.useSyncExternalStore(subscribePanelDirty, panelDirtySnapshot);
			const inboxTotal = React.useSyncExternalStore(subscribeMemoryInbox, memoryInboxSnapshot);
			if (!dirty && inboxTotal === 0) return null;
			const reasons = [dirty ? 'unsaved' : null, inboxTotal > 0 ? 'inbox' : null].filter(Boolean);
			const text = [dirty ? t('tabUnsaved') : null, inboxTotal > 0 ? t('memoryInboxDot', { count: inboxTotal }) : null]
				.filter(Boolean)
				.join('; ');
			return h(
				'span',
				{
					style: { display: 'inline-flex', alignItems: 'center' },
					'data-dsh-switchman': 'panel-dot',
					'data-reason': reasons.join(' '),
				},
				h('span', {
					'aria-hidden': 'true',
					style: {
						width: '8px',
						height: '8px',
						borderRadius: '50%',
						background: '#e5484d',
						// A ring of the row's own surface keeps the dot legible over the icon in the collapsed rail.
						boxShadow: '0 0 0 2px var(--dsw-alias-bg-surface, #fff)',
						flex: 'none',
					},
				}),
				h('span', {
					style: {
						position: 'absolute',
						width: '1px',
						height: '1px',
						margin: '-1px',
						padding: 0,
						overflow: 'hidden',
						clip: 'rect(0 0 0 0)',
						whiteSpace: 'nowrap',
						border: 0,
					},
				}, text),
			);
		}

		/** Home-sidebar panel icon (sidebar.panellist contract): the shell
		 * row renderer passes { size, active } and colors the glyph via the
		 * row's currentColor, so only size matters here. 16×16 stroke
		 * glyph — one dispatch stem splitting into two routed lanes.
		 * data-dsh-panel-entry is the documented L2 skins hook (the shell
		 * row itself carries no per-entry marker). */
		function SwitchmanPanelIcon({ size }) {
			return h(
				'svg',
				{
					'data-dsh-panel-entry': 'dsh-switchman',
					viewBox: '0 0 16 16',
					width: size,
					height: size,
					fill: 'none',
					stroke: 'currentColor',
					strokeWidth: 1.3,
					strokeLinecap: 'round',
					strokeLinejoin: 'round',
					'aria-hidden': true,
				},
				h('path', { d: 'M2 8h4.5' }),
				h('path', { d: 'M6.5 8 10.5 4H12' }),
				h('path', { d: 'M6.5 8l4 4H12' }),
				h('path', { d: 'M12.2 2.2 14 4l-1.8 1.8' }),
				h('path', { d: 'M12.2 10.2 14 12l-1.8 1.8' }),
			);
		}

		/** Central-panel host for the sidebar entry: reuses the settings
		 * page component unchanged (its {t, locale} props arrive as the
		 * register inject() face). The main area hands the page a
		 * definite-height, overflow-clipped frame with no gutter — the
		 * page must own its scrolling (skill-explorer's .view/.tabBody
		 * pattern): height:100% scroll owner outside, reading-width
		 * centered column inside. */
		function SwitchmanPanelPage(props) {
			// Re-render when the manual interface-locale override changes
			// (panel strings go through the injected t wrapper).
			React.useSyncExternalStore(subscribeUiLocale, () => uiLocaleVersion);
			return h(
				'div',
				{
					'data-dsh-switchman': 'panel',
					style: {
						minWidth: 0,
						minHeight: 0,
						height: '100%',
						overflowY: 'auto',
					},
				},
				h(
					'div',
					{
						style: {
							minWidth: 0,
							maxWidth: '860px',
							margin: '0 auto',
							padding: '16px 24px',
							boxSizing: 'border-box',
						},
					},
					h(SwitchmanSettingsPage, props),
				),
			);
		}

		// ------------------------------------------------------------------
		// Settings page (Phase 1)
		// ------------------------------------------------------------------

		/** Shared inline-style fragments (theme aliases only, no new deps). */
		const STYLE = {
			page: { minWidth: 0, minHeight: 0 },
			section: { minWidth: 0, padding: '16px 0' },
			heading: {
				color: 'var(--dsw-alias-label-primary)',
				margin: 0,
				fontSize: '13px',
				fontWeight: 600,
				lineHeight: 1.5,
			},
			description: {
				color: 'var(--dsw-alias-label-secondary)',
				margin: '4px 0 0',
				fontSize: '12px',
				lineHeight: 1.5,
			},
			rows: { display: 'grid', gap: '16px', margin: '16px 0 0' },
			row: {
				display: 'grid',
				gridTemplateColumns: 'minmax(160px, 240px) minmax(0, 1fr)',
				gap: '12px',
				alignItems: 'start',
			},
			rowLabel: {
				color: 'var(--dsw-alias-label-primary)',
				fontSize: '13px',
				lineHeight: 1.5,
			},
			rowHelp: {
				color: 'var(--dsw-alias-label-tertiary)',
				margin: '2px 0 0',
				fontSize: '12px',
				lineHeight: 1.5,
			},
			control: {
				font: 'inherit',
				fontSize: '13px',
				lineHeight: 1.5,
				color: 'var(--dsw-alias-label-primary)',
				background: 'transparent',
				border: '.5px solid var(--dsw-alias-border-l2)',
				borderRadius: 'var(--dsw-radius-xs)',
				padding: '4px 8px',
				minWidth: '0',
				width: 'min(280px, 100%)',
			},
			currentValue: {
				color: 'var(--dsw-alias-label-tertiary)',
				margin: '6px 0 0',
				fontSize: '12px',
				lineHeight: 1.5,
			},
			invalid: {
				color: 'var(--dsw-alias-state-error-primary)',
				margin: '6px 0 0',
				fontSize: '12px',
				lineHeight: 1.5,
			},
			message: {
				color: 'var(--dsw-alias-label-secondary)',
				margin: 0,
				fontSize: '12px',
				lineHeight: 1.5,
			},
			messageError: {
				color: 'var(--dsw-alias-state-error-primary)',
				margin: 0,
				fontSize: '12px',
				lineHeight: 1.5,
			},
			// ---- Settings tabs (v1.12): tab list, panels, sticky save bar. Sizes follow
			// DSH's SegmentedTabs (34px pill tabs) and the native 34px primary button;
			// colours come from DSH alias tokens so the page tracks the active theme.
			// Sticky to the top of the nearest scrolling ancestor (the settings
			// pane / plugin page body), mirroring the sticky save bar at the bottom:
			// the tab list stays in view however long the active tab is. When tabs
			// wrap onto a second row the whole block sticks, so no tab is cut off.
			tabs: {
				position: 'sticky',
				top: 0,
				zIndex: 2,
				display: 'flex',
				flexWrap: 'wrap',
				gap: '4px',
				padding: '4px',
				marginBottom: '16px',
				borderRadius: 'var(--dsw-radius-lg)',
				background: 'var(--dsw-alias-bg-module-platform)',
				// The spread covers the 16px margin below the bar with the page
				// colour, so panel content scrolling underneath never shows through
				// the gap; the hairline is the divider between bar and content.
				boxShadow: '0 16px 0 0 var(--dsw-alias-bg-layer-2), 0 0.5px 0 0 var(--dsw-alias-border-l1)',
			},
			tab: {
				height: '34px',
				padding: '0 12px',
				border: 'none',
				borderRadius: 'var(--dsw-radius-md)',
				background: 'transparent',
				// Longhand, not the `font` shorthand: the shorthand resets
				// fontWeight and collided with tabActive's weight on rerender.
				fontFamily: 'inherit',
				fontSize: '14px',
				lineHeight: '20px',
				color: 'var(--dsw-alias-label-secondary)',
				cursor: 'pointer',
				whiteSpace: 'nowrap',
				display: 'inline-flex',
				alignItems: 'center',
				gap: '6px',
			},
			tabActive: {
				background: 'var(--dsw-alias-bg-layer-3)',
				boxShadow: 'inset 0 0 0 0.5px var(--dsw-alias-border-l3)',
				color: 'var(--dsw-alias-label-primary)',
				fontWeight: 500,
			},
			panel: { display: 'block' },
			panelHidden: { display: 'none' },
			saveBar: {
				// Sticky to the bottom of the nearest scrolling ancestor (the
				// settings pane / plugin page body): the Save button stays visible
				// however long the active tab is.
				position: 'sticky',
				bottom: 0,
				zIndex: 2,
				display: 'flex',
				alignItems: 'center',
				justifyContent: 'space-between',
				gap: '12px',
				marginTop: '16px',
				padding: '10px 12px',
				borderTop: '0.5px solid var(--dsw-alias-border-l1)',
				borderRadius: '0 0 var(--dsw-radius-md)',
				background: 'var(--dsw-alias-bg-layer-2)',
			},
			// Secondary mirrors DSH's ghost button: transparent fill, primary
			// label color, 0.5px border of the same token.
			buttonSecondary: {
				background: 'transparent',
				border: '0.5px solid var(--dsw-alias-border-l3)',
				color: 'var(--dsw-alias-label-primary)',
			},
			buttonDisabled: { opacity: 0.5, cursor: 'default' },
			buttonPrimary: {
				height: '34px',
				padding: '0 14px',
				border: 'none',
				borderRadius: 'var(--dsw-radius-md)',
				background: 'var(--dsw-alias-button-primary-fill)',
				color: 'var(--dsw-alias-label-primary-foreground)',
				fontWeight: 500,
				fontSize: '14px',
				lineHeight: 1.5,
				cursor: 'pointer',
			},
			unsavedDot: {
				width: '6px',
				height: '6px',
				borderRadius: '50%',
				background: 'var(--dsw-alias-brand-primary)',
				flex: 'none',
			},
			// Memories to file: red, apart from the brand-coloured unsaved dot
			// beside it on the same label.
			inboxDot: {
				width: '6px',
				height: '6px',
				borderRadius: '50%',
				background: '#e5484d',
				flex: 'none',
			},
			actions: { display: 'flex', gap: '8px', flex: 'none' },
			// Longhand on purpose: a `font` shorthand resets fontWeight, which
			// conflicted with buttonPrimary's fontWeight on every rerender.
			buttonBase: {
				fontFamily: 'inherit',
				fontSize: '13px',
				lineHeight: 1.5,
				padding: '4px 14px',
				borderRadius: 'var(--dsw-radius-xs)',
				border: '1px solid var(--dsw-alias-border-l2)',
				background: 'transparent',
				cursor: 'pointer',
			},
			sectionDivider: {
				borderTop: '.5px solid var(--dsw-alias-border-l1)',
			},
			progress: {
				color: 'var(--dsw-alias-label-secondary)',
				margin: '8px 0 0',
				fontSize: '12px',
				lineHeight: 1.5,
			},
			// One pool per row (user preference, 2026-12-09): a single full-width
			// column reads top-to-bottom and gives every pool the same rhythm,
			// instead of two unequal side-by-side cards.
			poolGrid: {
				display: 'grid',
				gridTemplateColumns: 'minmax(0, 1fr)',
				gap: '12px',
				margin: '16px 0 0',
			},
			poolCard: {
				border: '.5px solid var(--dsw-alias-border-l2)',
				borderRadius: 'var(--dsw-radius-md)',
				padding: '12px',
				minWidth: 0,
				display: 'grid',
				gap: '8px',
				alignContent: 'start',
			},
			poolCardTitle: {
				color: 'var(--dsw-alias-label-primary)',
				fontSize: '13px',
				fontWeight: 600,
				lineHeight: 1.5,
			},
			poolCardDesc: {
				color: 'var(--dsw-alias-label-tertiary)',
				margin: 0,
				fontSize: '12px',
				lineHeight: 1.5,
			},
			poolActions: {
				display: 'flex',
				gap: '12px',
				flex: 'none',
			},
			linkButton: {
				font: 'inherit',
				fontSize: '12px',
				lineHeight: 1.5,
				padding: '0',
				border: 'none',
				background: 'transparent',
				color: 'var(--dsw-alias-label-secondary)',
				cursor: 'pointer',
			},
			poolList: {
				// Full-width cards fit more per line, so the scroll ceiling is higher.
				maxHeight: '420px',
				overflowY: 'auto',
				display: 'grid',
				gap: '2px',
				borderTop: '.5px solid var(--dsw-alias-border-l1)',
				paddingTop: '6px',
			},
			groupHeader: {
				color: 'var(--dsw-alias-label-tertiary)',
				margin: '6px 0 2px',
				fontSize: '11px',
				fontWeight: 600,
				lineHeight: 1.5,
			},
			checkRow: {
				display: 'flex',
				alignItems: 'center',
				gap: '6px',
				minWidth: 0,
				fontSize: '12.5px',
				lineHeight: 1.6,
				color: 'var(--dsw-alias-label-primary)',
				cursor: 'pointer',
			},
			checkText: {
				overflow: 'hidden',
				textOverflow: 'ellipsis',
				whiteSpace: 'nowrap',
			},
			unavailableMark: {
				color: 'var(--dsw-alias-label-tertiary)',
				flex: 'none',
			},
			unauthorizedMark: {
				color: 'var(--dsw-alias-state-error-primary)',
				flex: 'none',
			},
			rankList: { display: 'grid', gap: '2px', marginTop: '8px' },
			rankRow: {
				// Wrapping flex: roomy panels keep one row; narrow panels wrap
				// the effort select / actions below a full-width label instead
				// of squeezing the route name into a sliver column.
				display: 'flex',
				flexWrap: 'wrap',
				gap: '2px 8px',
				alignItems: 'center',
				padding: '2px 0',
			},
			rankIndex: {
				color: 'var(--dsw-alias-label-tertiary)',
				fontSize: '12px',
				fontVariantNumeric: 'tabular-nums',
				textAlign: 'right',
			},
			rankLabel: {
				color: 'var(--dsw-alias-label-primary)',
				fontSize: '12.5px',
				lineHeight: 1.6,
				// Wrap instead of ellipsize: provider/model pairs must stay
				// fully readable in the narrow panel (the hover title remains
				// a convenience, not the only way to read the full route).
				// Wrap at spaces instead of ellipsizing; the label grid track is
				// floored at min-content (minmax(min-content, 1fr)) so the longest
				// word always fits. word-break must stay off: its min-content
				// collapses to a single glyph, which rendered long-locale routes
				// as vertical one-character columns.
				whiteSpace: 'normal',
				overflowWrap: 'break-word',
				flex: '1 1 auto',
			},
			rankActions: { display: 'flex', gap: '4px', flex: 'none' },
			// Pool "selected" row, one line: index · name · effort · actions,
			// left-aligned as one group (user preference, 2026-12-09). The name
			// column is content-sized (minmax(14em, max-content)) so the effort
			// select and the four icon buttons sit right after the name instead
			// of being flung to the far right of a full-width card; a very long
			// name can still shrink below max-content down to 14em and wrap.
			// Effort/actions tracks are max-content, NOT auto: auto tracks stretch to
			// absorb the leftover row width, which blew the native select up to ~240px
			// and left a blank tail after the buttons (user report, 2026-12-09).
			poolRow: {
				display: 'grid',
				gridTemplateColumns: '14px minmax(14em, max-content) max-content max-content',
				alignItems: 'center',
				columnGap: '10px',
				rowGap: '4px',
				padding: '4px 0',
				minWidth: '0',
				},
			poolRowLabel: {
				color: 'var(--dsw-alias-label-primary)',
				fontSize: '12.5px',
				lineHeight: 1.6,
				whiteSpace: 'normal',
				overflowWrap: 'break-word',
				minWidth: '0',
				},
			// Effort select in the single-line row: natural width, never stretched.
			poolRowEffort: { flex: 'none', width: 'auto', minWidth: '0', marginLeft: '0' },
			// Actions group: hugs content, sits right after the effort select.
			poolRowActions: { display: 'flex', gap: '4px', flex: 'none' },
			effortSelect: {
				flex: 'none',
				font: 'inherit',
				fontSize: '12px',
				lineHeight: 1.5,
				padding: '1px 2px',
				borderRadius: 'var(--dsw-radius-xs)',
				border: '.5px solid var(--dsw-alias-border-l2)',
				background: 'transparent',
				color: 'var(--dsw-alias-label-secondary)',
				marginLeft: '8px',
				flex: 'none',
			},
			iconButton: {
				font: 'inherit',
				fontSize: '12px',
				lineHeight: 1.5,
				padding: '1px 7px',
				borderRadius: 'var(--dsw-radius-xs)',
				border: '.5px solid var(--dsw-alias-border-l2)',
				background: 'transparent',
				color: 'var(--dsw-alias-label-secondary)',
				cursor: 'pointer',
			},
			subheading: {
				color: 'var(--dsw-alias-label-primary)',
				margin: '20px 0 0',
				fontSize: '13px',
				fontWeight: 600,
				lineHeight: 1.5,
			},
			checkbox: {
				width: '16px',
				height: '16px',
				margin: '5px 0',
				accentColor: 'var(--dsw-alias-brand-primary)',
			},
			/** One intent-candidate editor row: index, provider, model,
			 *  effort, note, remove — all free-typed columns shrink to fit. */
			intentCandidateRow: {
				display: 'grid',
				gridTemplateColumns:
					'20px 20px minmax(0, 1fr) minmax(0, 1fr) minmax(0, 0.7fr) auto',
				gap: '6px',
				alignItems: 'center',
				padding: '2px 0',
			},
			intentCandidateCard: {
				display: 'flex',
				flexDirection: 'column',
				gap: '6px',
				padding: '8px 0',
			},
			intentCandidateCaption: {
				fontSize: '12px',
				opacity: 0.75,
			},
			intentCandidatePreset: {
				fontSize: '11px',
				lineHeight: '20px',
				padding: '0 8px',
				borderRadius: '999px',
				border: '1px solid var(--dsw-alias-border-primary, rgba(128, 128, 128, 0.4))',
				whiteSpace: 'nowrap',
				textAlign: 'center',
			},
			intentCandidateNote: {
				width: '100%',
				boxSizing: 'border-box',
				minHeight: '56px',
				resize: 'vertical',
				padding: '6px 8px',
				font: 'inherit',
				lineHeight: 1.5,
			},
		};

		// ---- MCP sheet --------------------------------------------------------
		// The MCP tab edits DSH's own mcp-manager `servers` map (not this plugin's
		// config), so it runs its own load/draft/save cycle here and the page-level
		// save bar steps aside while it is shown. A draft entry is probed BEFORE it
		// is saved; the wire shapes and validation live in host/mcp.js.

		/** Server-name rule mirrored from host/mcp.js (also the tool namespace). */
		const MCP_NAME_PATTERN = /^[A-Za-z0-9_-]{1,32}$/;
		const MCP_TRANSPORTS = ['stdio', 'streamable-http'];
		/** Manager schema default, shown for a new or default-less entry. */
		const MCP_DEFAULT_STARTUP_TIMEOUT_MS = 30000;
		/** Live connection state -> i18n label key. */
		const MCP_STATUS_KEYS = {
			connected: 'mcpStatusConnected',
			connecting: 'mcpStatusConnecting',
			reconnecting: 'mcpStatusReconnecting',
			'waiting-credentials': 'mcpStatusCredentials',
			'waiting-authorization': 'mcpStatusAuthorization',
			failed: 'mcpStatusFailed',
			disabled: 'mcpStatusDisabled',
			closed: 'mcpStatusClosed',
		};
		/** States that read as trouble (error colour in the status badge). */
		const MCP_STATUS_ALERT = ['failed', 'reconnecting', 'waiting-credentials', 'waiting-authorization'];

		/** Sorted-key JSON: key order (and an `undefined` left by a transport
		 * switch) never makes two server maps differ. */
		function mcpStable(value) {
			if (Array.isArray(value)) return `[${value.map(mcpStable).join(',')}]`;
			if (value !== null && typeof value === 'object')
				return `{${Object.keys(value)
					.filter((key) => value[key] !== undefined)
					.sort()
					.map((key) => `${JSON.stringify(key)}:${mcpStable(value[key])}`)
					.join(',')}}`;
			return JSON.stringify(value) ?? 'null';
		}

		/** "KEY=VALUE" lines -> record. Blank lines and #-comments are skipped; a
		 * line without "=" makes the whole text invalid (null). */
		function parseMcpLines(text) {
			const out = {};
			for (const raw of String(text ?? '').split('\n')) {
				const line = raw.trim();
				if (line === '' || line.startsWith('#')) continue;
				const eq = line.indexOf('=');
				if (eq <= 0) return null;
				// Both sides of the = are trimmed: a stray space is never a value.
				out[line.slice(0, eq).trim()] = line.slice(eq + 1).trim();
			}
			return out;
		}

		/** record -> "KEY=VALUE" lines, keys sorted. */
		const formatMcpLines = (record) =>
			Object.keys(record ?? {})
				.sort()
				.map((key) => `${key}=${record[key]}`)
				.join('\n');

		/** One command line -> argv: quotes group, a backslash escapes the next
		 * character; null on an unterminated quote. */
		function splitMcpArgs(text) {
			const out = [];
			let current = '';
			let started = false;
			let quote = '';
			const src = String(text ?? '');
			for (let index = 0; index < src.length; index++) {
				const char = src[index];
				if (quote !== '') {
					if (char === quote) quote = '';
					else if (char === '\\' && quote === '"' && index + 1 < src.length) current += src[++index];
					else current += char;
					continue;
				}
				if (char === '"' || char === "'") {
					quote = char;
					started = true;
				} else if (char === '\\' && index + 1 < src.length) {
					current += src[++index];
					started = true;
				} else if (/\s/.test(char)) {
					if (started) {
						out.push(current);
						current = '';
						started = false;
					}
				} else {
					current += char;
					started = true;
				}
			}
			if (quote !== '') return null;
			if (started) out.push(current);
			return out;
		}

		/** argv -> one command line: an argument is quoted when it holds whitespace,
		 * quotes, or nothing at all. */
		function formatMcpArgs(args) {
			return (args ?? [])
				.map((arg) => {
					const value = String(arg);
					return /^[\w@%+=:,./-]+$/.test(value) ? value : `"${value.replace(/(["\\])/g, '\\$1')}"`;
				})
				.join(' ');
		}

		/** Copy without one key. */
		const withoutKey = (object, key) => {
			const next = { ...object };
			delete next[key];
			return next;
		};

		/** Error text of a failed API reply; a lost connection (status 0)
		 * reads as a sentence, not as a status code. */
		const mcpFailText = (reply, t) =>
			reply.status === 0
				? t('mcpErrNetwork')
				: reply.value !== null && typeof reply.value === 'object' && typeof reply.value.error === 'string'
					? reply.value.error
					: `HTTP ${reply.status}`;

		/** Own-key test: names such as `constructor` are legal server names. */
		const mcpHas = (map, key) => Object.prototype.hasOwnProperty.call(map, key);

		/** Rebase a draft onto a newer base map. An entry the user did not touch
		 * (equal to the old base) follows the new map, so another writer's
		 * change to it survives; an edited or added entry keeps the draft's
		 * version, and an entry the user removed stays removed. */
		function mcpRebase(draft, oldBase, newBase) {
			const out = {};
			for (const [name, entry] of Object.entries(newBase)) {
				// Removed by the user (in the old base, absent from the draft):
				// stays removed even though the current map still has it.
				if (!mcpHas(draft, name) && mcpHas(oldBase, name)) continue;
				const mine = draft[name];
				out[name] = mine !== undefined && mcpStable(mine) !== mcpStable(oldBase[name]) ? mine : entry;
			}
			for (const [name, entry] of Object.entries(draft)) {
				if (!mcpHas(out, name) && !mcpHas(newBase, name) && mcpStable(entry) !== mcpStable(oldBase[name])) out[name] = entry;
			}
			return out;
		}

		/** Client-side check of one entry: an i18n key for the first problem, or
		 * ''. The Host validates again on save and on probe. */
		function mcpEntryIssue(entry) {
			if (entry.transport === 'stdio') {
				if (String(entry.command ?? '').trim() === '') return 'mcpErrCommand';
			} else {
				const url = String(entry.url ?? '').trim();
				if (url === '') return 'mcpErrUrl';
				if (!/^https?:\/\/\S+$/i.test(url)) return 'mcpErrUrlInvalid';
			}
			const timeout = Number(entry.startupTimeoutMs);
			if (!Number.isInteger(timeout) || timeout < 1) return 'mcpErrTimeout';
			const call = entry.toolCallTimeoutMs;
			if (call !== undefined && call !== null && (!Number.isInteger(Number(call)) || Number(call) < 1))
				return 'mcpErrTimeout';
			return '';
		}

		/** First problem of one entry as an i18n key, or '': raw-text fields
		 * that do not parse count before the parsed entry is checked. */
		function mcpFormIssue(entry, raw = {}) {
			if (raw.args !== undefined && splitMcpArgs(raw.args) === null) return 'mcpErrArgs';
			if ((raw.env !== undefined && parseMcpLines(raw.env) === null) || (raw.headers !== undefined && parseMcpLines(raw.headers) === null))
				return 'mcpErrLines';
			for (const field of ['startupTimeoutMs', 'toolCallTimeoutMs']) {
				if (raw[field] === undefined) continue;
				if (String(raw[field]).trim() === '' && field === 'toolCallTimeoutMs') continue;
				if (entry[field] === null) return 'mcpErrTimeout';
			}
			return mcpEntryIssue(entry);
		}

		/** A new entry of one transport with the manager defaults; a later save
		 * normalizes it on the Host. */
		const mcpBlankEntry = (transport) => {
			const entry = { transport, enabled: true, toolLoading: 'eager', startupTimeoutMs: MCP_DEFAULT_STARTUP_TIMEOUT_MS };
			Object.assign(entry, transport === 'stdio' ? { command: '', args: [], env: {}, cwd: '' } : { url: '', headers: {} });
			return entry;
		};

		/** Live state of one server as a badge: an i18n label plus a detail
		 * (tool count or last error). An unsaved entry reads "not saved". */
		function mcpStatusBadge(status, { saved, t }) {
			const isObject = status !== null && typeof status === 'object';
			const state = isObject ? String(status.state ?? '') : String(status ?? '');
			const key = MCP_STATUS_KEYS[state];
			const label = !saved
				? t('mcpStatusNotSaved')
				: key !== undefined
					? t(key)
					: state === ''
						? t('mcpStatusClosed')
						: state;
			const detail = isObject ? String(status.toolCount !== undefined ? t('mcpTools', { count: status.toolCount }) : (status.lastError ?? status.reason ?? '')) : '';
			return h('span', { style: MCP_STATUS_ALERT.includes(state) ? MCP_STYLE.badgeAlert : MCP_STYLE.badge, 'data-mcp-state': state },
				label,
				detail === '' ? '' : ` — ${detail}`,
			);
		}

		/** The health mark of one server: 'ok' (a passed probe, or the live
		 * state "connected"), 'alert' (a failed probe, or a live state that
		 * reads as trouble), or null while nothing is known or the state is
		 * neutral (connecting, switched off, closed). A finished probe wins
		 * over the live state until the entry changes. */
		function mcpHealthMark(status, probe) {
			if (probe !== undefined && probe !== null) {
				if (probe.state === 'failed') return 'alert';
				if (probe.state === 'done') return probe.result?.ok === true ? 'ok' : 'alert';
			}
			const state = status !== null && typeof status === 'object' ? String(status.state ?? '') : String(status ?? '');
			if (state === 'connected') return 'ok';
			return MCP_STATUS_ALERT.includes(state) ? 'alert' : null;
		}

		/** The mark itself: a green check or a red exclamation after the
		 * server name, named for assistive technology. */
		function mcpHealthGlyph(mark, t) {
			if (mark === null) return null;
			const ok = mark === 'ok';
			const label = t(ok ? 'mcpMarkOk' : 'mcpMarkAlert');
			return h('span', { role: 'img', 'aria-label': label, title: label, style: ok ? MCP_STYLE.markOk : MCP_STYLE.markAlert }, ok ? '✓' : '!');
		}

		/** The last probe of one server (pending, failed, or its result), or
		 * null when it was never probed. */
		function mcpProbeLine(probe, t) {
			if (probe === undefined) return null;
			const ms = Math.round(Number(probe.result?.durationMs) || 0);
			if (probe.state === 'pending') return h('p', { role: 'status', style: STYLE.progress }, t('mcpProbing'));
			if (probe.state === 'failed') return h('p', { role: 'alert', style: STYLE.invalid }, `${t('mcpProbeFail')}: ${probe.error}`);
			const result = probe.result ?? {};
			if (result.ok === true) {
				const tools = Array.isArray(result.toolNames) ? result.toolNames : [];
				return h('p', { role: 'status', style: STYLE.currentValue },
					`${t('mcpProbeOk', { count: tools.length, ms })}${result.truncated === true ? ` ${t('mcpProbeTruncated')}` : ''}${tools.length > 0 ? ` — ${tools.join(', ')}` : ''}`,
				);
			}
			return h('p', { role: 'alert', style: STYLE.invalid },
				`${t('mcpProbeFail')} (${String(result.stage ?? '?')}, ${ms} ms): ${String(result.message ?? '')}`,
			);
		}

		/** The MCP tab's own styles: card head, badges, monospace editors. */
		const MCP_STYLE = {
			head: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' },
			name: { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontWeight: 600, fontSize: '13px' },
			badge: { fontSize: '12px', lineHeight: 1.5, color: 'var(--dsw-alias-label-secondary)' },
			badgeAlert: { fontSize: '12px', lineHeight: 1.5, color: 'var(--dsw-alias-state-error-primary)' },
			markOk: { color: 'var(--dsw-alias-state-success-primary)', fontWeight: 700, fontSize: '14px', lineHeight: 1 },
			markAlert: { color: 'var(--dsw-alias-state-error-primary)', fontWeight: 700, fontSize: '14px', lineHeight: 1 },
			rescanOk: { color: 'var(--dsw-alias-state-success-primary)', margin: 0, fontSize: '12px', lineHeight: 1.5 },
			rescanError: { color: 'var(--dsw-alias-state-error-primary)', margin: 0, fontSize: '12px', lineHeight: 1.5 },
			label: { display: 'inline-flex', alignItems: 'center', gap: '6px' },
			fill: { flex: 1 },
			wide: { ...STYLE.control, width: '100%' },
			textarea: {
				...STYLE.control,
				width: '100%',
				minHeight: '72px',
				resize: 'vertical',
				fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
				fontSize: '12px',
			},
			addRow: { display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap', marginTop: '16px' },
			inventory: { marginBottom: '24px' },
			form: { display: 'grid', gap: '12px', marginTop: '12px' },
			error: { color: 'var(--dsw-alias-state-error-primary)', margin: '4px 0 0', fontSize: '12px', lineHeight: 1.5 },
			secondary: { ...STYLE.buttonBase, ...STYLE.buttonSecondary },
			icon: { ...STYLE.buttonBase, ...STYLE.iconButton },
			primary: { ...STYLE.buttonBase, ...STYLE.buttonPrimary },
		};

		/** A sheet button: disabled buttons take the disabled look. */
		const mcpButton = (style, disabled, onClick, label) =>
			h('button', { type: 'button', onClick, disabled, style: { ...style, ...(disabled ? STYLE.buttonDisabled : null) } }, label);
		/** The sheet's field controls, shared by the cards and the inventory form. */
		const mcpFieldRow = (domId, label, help, control) => h(SettingsRow, { id: domId, label, help, control, lines: [] });
		const mcpInput = (domId, value, onChange) =>
			h('input', { id: domId, value, onChange: (event) => onChange(event.target.value), style: MCP_STYLE.wide });
		const mcpArea = (domId, value, onChange) =>
			h('textarea', { id: domId, value, onChange: (event) => onChange(event.target.value), style: MCP_STYLE.textarea, spellCheck: false });

		/** The MCP tab: configures, tests, and restarts the MCP servers of DSH's
		 * own mcp-manager. It loads the first time it is shown, polls live status
		 * while shown, probes the DRAFT entry (so unsaved edits can be tested),
		 * and saves through its own fenced route. */
		function McpPanel({ id, labelledBy, active, t, onDirtyChange }) {
			const [base, setBase] = React.useState(null);
			// `draft` stays null until the first edit, then holds the whole map.
			const [draft, setDraft] = React.useState(null);
			// Raw text of the multi-line and numeric fields, keyed by server, so a
			// half-typed line survives rerenders (its parsed form lives in `draft`).
			const [text, setText] = React.useState({});
			// The manager's inventory rows (host/mcp.js): every declared server
			// with its source and live status. Seeded from the load's status
			// list, then kept current by the poll.
			const [inventory, setInventory] = React.useState([]);
			// False until the first inventory reply lands (the seeded rows
			// carry no source, so the block must not call the profile empty).
			const [listed, setListed] = React.useState(false);
			const [probes, setProbes] = React.useState({});
			const [notice, setNotice] = React.useState(null);
			const [saving, setSaving] = React.useState(false);
			const [loadState, setLoadState] = React.useState('idle');
			const [loadError, setLoadError] = React.useState('');
			const [available, setAvailable] = React.useState(false);
			const [reason, setReason] = React.useState('');
			const [newName, setNewName] = React.useState('');
			const [newTransport, setNewTransport] = React.useState('stdio');
			const [addError, setAddError] = React.useState('');
			// Bumped after a save or restart so the status poll runs at once.
			const [tick, setTick] = React.useState(0);
			const alive = React.useRef(true);
			// The save request is single-flighted through a ref, and the draft
			// it sent is compared by identity afterwards, so edits typed while
			// it was in flight are kept instead of discarded.
			const savingRef = React.useRef(false);
			const draftRef = React.useRef(null);
			const textRef = React.useRef({});
			const probeSeq = React.useRef({});
			draftRef.current = draft;
			textRef.current = text;

			const servers = base?.servers ?? {};
			const current = draft ?? servers;
			const dirty = draft !== null && mcpStable(draft) !== mcpStable(servers);

			React.useEffect(() => {
				alive.current = true;
				return () => {
					alive.current = false;
				};
			}, []);
			React.useEffect(() => {
				onDirtyChange(dirty);
			}, [dirty, onDirtyChange]);

			// Load once, the first time the tab is shown (a request already in
			// flight is left to finish when the tab is hidden again meanwhile).
			React.useEffect(() => {
				if (!active || loadState !== 'idle') return;
				setLoadState('loading');
				api.get('mcp').then((reply) => {
					if (!alive.current) return;
					if (!reply.ok) {
						setLoadError(mcpFailText(reply, t));
						setLoadState('failed');
						return;
					}
					const value = reply.value ?? {};
					setAvailable(value.available === true);
					setReason(typeof value.reason === 'string' ? value.reason : '');
					setBase({ servers: value.servers ?? {}, views: value.views ?? [] });
					setInventory((value.views ?? []).map((view) => ({ name: view?.name, status: view?.status })));
					setLoadState('ready');
				}, () => {
					if (alive.current) setLoadState('failed');
				});
			}, [active, loadState]);

			// Live status while shown: poll at once, then every 5 seconds.
			React.useEffect(() => {
				if (!active || loadState !== 'ready' || !available) return;
				const controller = new AbortController();
				let stopped = false;
				const run = async () => {
					while (!stopped) {
						const reply = await api.get('mcp-inventory', controller.signal);
						if (stopped) return;
						if (reply.ok && reply.value?.available === true && Array.isArray(reply.value.servers)) acceptInventory(reply.value.servers);
						await new Promise((resolve) => setTimeout(resolve, 5000));
					}
				};
				run();
				return () => {
					stopped = true;
					controller.abort();
				};
			}, [active, loadState, available, tick]);

			/** The poll and every inventory write land their rows here. */
			function acceptInventory(list) {
				setInventory(list);
				setListed(true);
			}
			/** After an inventory write: the status poll runs at once, and a
			 * clean sheet follows the new map (a dirty draft keeps its base and
			 * rebases on its own save, where the Host's fence answers 409). */
			function sheetFollows() {
				setTick((value) => value + 1);
				if (draftRef.current !== null) return;
				api.get('mcp').then((reply) => {
					if (!alive.current || !reply.ok || draftRef.current !== null) return;
					const value = reply.value ?? {};
					setBase({ servers: value.servers ?? {}, views: value.views ?? [] });
				});
			}

			function patch(name, changes) {
				setDraft((previous) => {
					const map = previous ?? base?.servers ?? {};
					// A late handler for a card that is gone edits nothing.
					if (!mcpHas(map, name)) return map;
					return { ...map, [name]: { ...map[name], ...changes } };
				});
				// A probe result describes the previous content; drop it.
				setProbes((previous) => (mcpHas(previous, name) ? withoutKey(previous, name) : previous));
			}
			function editText(name, field, value) {
				setText((previous) => ({ ...previous, [name]: { ...(previous[name] ?? {}), [field]: value } }));
			}
			/** A timeout field: a positive integer, else null (blank clears an
			 * optional one). The raw text stays on screen; null blocks the save. */
			function editTimeout(name, field, value, optional) {
				editText(name, field, value);
				const trimmed = value.trim();
				const number = Number(trimmed);
				const valid = trimmed !== '' && Number.isInteger(number) && number >= 1;
				patch(name, { [field]: valid ? number : optional && trimmed === '' ? undefined : null });
			}
			/** Switching transport replaces the transport fields (the other kind's
			 * fields are dropped with `undefined`, which JSON omits). */
			function switchTransport(name, transport) {
				setText((previous) => ({ ...previous, [name]: {} }));
				patch(
					name,
					transport === 'stdio'
						? { transport, command: '', args: [], env: {}, cwd: '', url: undefined, headers: undefined }
						: { transport, url: '', headers: {}, command: undefined, args: undefined, env: undefined, cwd: undefined },
				);
			}
			function remove(name) {
				setDraft((previous) => withoutKey(previous ?? base?.servers ?? {}, name));
				setText((previous) => withoutKey(previous, name));
				setProbes((previous) => withoutKey(previous, name));
			}
			function add() {
				const name = newName.trim();
				if (!MCP_NAME_PATTERN.test(name)) {
					setAddError(t('mcpErrName'));
					return;
				}
				if (mcpHas(current, name)) {
					setAddError(t('mcpErrExists'));
					return;
				}
				const entry = mcpBlankEntry(newTransport);
				setDraft((previous) => ({ ...(previous ?? base?.servers ?? {}), [name]: entry }));
				setNewName('');
				setAddError('');
			}
			function discard() {
				setDraft(null);
				setText({});
				setProbes({});
				setNotice(null);
			}
			/** First problem of one draft entry as an i18n key, or ''. */
			function issueOf(name) {
				return mcpFormIssue(current[name], text[name]);
			}

			async function save() {
				if (savingRef.current || !dirty) return;
				const broken = Object.keys(current).find((name) => issueOf(name) !== '');
				if (broken !== undefined) {
					setNotice({ kind: 'error', text: `${broken}: ${t(issueOf(broken))}` });
					return;
				}
				const sent = current;
				const sentText = text;
				savingRef.current = true;
				setSaving(true);
				let reply;
				try {
					reply = await api.post('mcp', { expected: servers, servers: sent });
				} catch {
					reply = { ok: false, status: 0 };
				}
				savingRef.current = false;
				if (!alive.current) return;
				setSaving(false);
				if (!reply.ok) {
					// 409 carries the current map: rebase onto it. Untouched
					// entries follow the current map, so the next save carries
					// only the user's own edits and never reverts the other
					// writer's. A draft left without any edit is dropped.
					if (reply.status === 409 && reply.value?.servers) {
						const live = reply.value.servers;
						// Edits typed while the request was in flight ride along.
						const rebased = mcpRebase(draftRef.current ?? sent, servers, live);
						const same = mcpStable(rebased) === mcpStable(live);
						setBase({ servers: live, views: base?.views ?? [] });
						setDraft(same ? null : rebased);
						setText(same && textRef.current === sentText ? {} : textRef.current);
						setNotice({ kind: 'conflict', text: t('mcpConflict') });
						setTick((value) => value + 1);
					} else setNotice({ kind: 'error', text: mcpFailText(reply, t) });
					return;
				}
				const value = reply.value ?? {};
				setBase({ servers: value.servers ?? current, views: value.views ?? [] });
				setProbes({});
				setNotice({ kind: 'ok', text: t('mcpSaved') });
				setTick((value) => value + 1);
				if (draftRef.current === sent && textRef.current === sentText) {
					setDraft(null);
					setText({});
				}
			}

			/** Probe what is on screen — the draft entry, or the saved one when the
			 * entry is untouched — without mounting it. */
			async function probeServer(name) {
				// Only the newest probe of a server may report: an edit drops
				// the previous result and re-enables Test, so an older request
				// can still be in flight when a newer one starts.
				const seq = (probeSeq.current[name] = (probeSeq.current[name] ?? 0) + 1);
				setProbes((previous) => ({ ...previous, [name]: { state: 'pending' } }));
				const reply = await api.post('mcp-probe', { name, entry: current[name] });
				if (!alive.current || probeSeq.current[name] !== seq) return;
				// A late answer for a server removed or edited meanwhile is dropped.
				setProbes((previous) =>
					previous[name]?.state !== 'pending'
						? previous
						: {
								...previous,
								[name]: reply.ok
									? { state: 'done', result: reply.value?.result ?? {} }
									: { state: 'failed', error: mcpFailText(reply, t) },
							},
				);
			}
			/** Rebuild a saved server's live instance from its stored entry. */
			async function restartServer(name) {
				const reply = await api.post('mcp-restart', { name });
				if (!alive.current) return;
				const message = reply.ok ? `${name}: ${t('mcpRestarted')}` : `${name}: ${mcpFailText(reply, t)}`;
				setNotice({ kind: reply.ok ? 'ok' : 'error', text: message });
				if (reply.ok) setTick((value) => value + 1);
			}

			// ---- render helpers ----
			const shown = (name, field, fallback) => text[name]?.[field] ?? fallback;
			const fieldRow = mcpFieldRow;
			const input = mcpInput;
			const area = mcpArea;
			/** A draft card's badge: the live state of the saved entry, or
			 * "not saved" for a name the stored map lacks. */
			const badge = (name, saved) => mcpStatusBadge(inventory.find((item) => item?.name === name)?.status ?? null, { saved, t });
			const probeLine = (name) => mcpProbeLine(probes[name], t);

			/** One server card: enabled switch, name, transport, live status,
			 * actions, then its fields. */
			function card(name) {
				const entry = current[name];
				const issue = issueOf(name);
				const saved = mcpHas(servers, name);
				const stdio = entry.transport !== 'streamable-http';
				const domId = `${id}-${name}`;
				const pending = probes[name]?.state === 'pending';
				return h('div', { key: `card:${name}`, style: STYLE.poolCard, 'data-dsh-switchman-mcp': name },
					h('div', { style: MCP_STYLE.head },
						h('input', { id: `${domId}-enabled`, type: 'checkbox', checked: entry.enabled !== false, onChange: (event) => patch(name, { enabled: event.target.checked }), style: STYLE.checkbox }),
						h('label', { htmlFor: `${domId}-enabled`, style: MCP_STYLE.name }, name),
						mcpHealthGlyph(mcpHealthMark(null, probes[name]), t),
						h('span', { style: MCP_STYLE.badge }, entry.transport),
						badge(name, saved),
						h('span', { style: MCP_STYLE.fill }),
						mcpButton(MCP_STYLE.icon, pending, () => probeServer(name), pending ? t('mcpProbing') : t('mcpProbe')),
						saved && entry.enabled !== false ? mcpButton(MCP_STYLE.icon, false, () => restartServer(name), t('mcpRestart')) : null,
						mcpButton(MCP_STYLE.icon, false, () => remove(name), t('mcpRemove')),
					),
					fieldRow(`${domId}-transport`, t('mcpTransport'), undefined,
						h('select', { id: `${domId}-transport`, value: entry.transport, onChange: (event) => switchTransport(name, event.target.value), style: STYLE.control },
							...MCP_TRANSPORTS.map((value) => h('option', { key: value, value }, value)))),
					stdio
						? h('div', null,
								fieldRow(`${domId}-command`, t('mcpCommand'), t('mcpCommandHelp'),
									input(`${domId}-command`, entry.command ?? '', (value) => patch(name, { command: value }))),
								fieldRow(`${domId}-args`, t('mcpArgs'), t('mcpArgsHelp'),
									input(`${domId}-args`, shown(name, 'args', formatMcpArgs(entry.args)), (value) => {
										editText(name, 'args', value);
										const args = splitMcpArgs(value);
										if (args !== null) patch(name, { args });
									})),
								fieldRow(`${domId}-env`, t('mcpEnv'), t('mcpEnvHelp'),
									area(`${domId}-env`, shown(name, 'env', formatMcpLines(entry.env)), (value) => {
										editText(name, 'env', value);
										const env = parseMcpLines(value);
										if (env !== null) patch(name, { env });
									})),
								fieldRow(`${domId}-cwd`, t('mcpCwd'), undefined,
									input(`${domId}-cwd`, entry.cwd ?? '', (value) => patch(name, { cwd: value }))),
								)
						: h('div', null,
								fieldRow(`${domId}-url`, t('mcpUrl'), t('mcpUrlHelp'),
									input(`${domId}-url`, entry.url ?? '', (value) => patch(name, { url: value }))),
								fieldRow(`${domId}-headers`, t('mcpHeaders'), t('mcpHeadersHelp'),
									area(`${domId}-headers`, shown(name, 'headers', formatMcpLines(entry.headers)), (value) => {
										editText(name, 'headers', value);
										const headers = parseMcpLines(value);
										if (headers !== null) patch(name, { headers });
									})),
							),
					h('p', { style: STYLE.subheading }, t('mcpAdvanced')),
					fieldRow(`${domId}-startup`, t('mcpStartupTimeout'), undefined,
						input(`${domId}-startup`, shown(name, 'startupTimeoutMs', String(entry.startupTimeoutMs ?? MCP_DEFAULT_STARTUP_TIMEOUT_MS)),
							(value) => editTimeout(name, 'startupTimeoutMs', value, false))),
					fieldRow(`${domId}-call`, t('mcpToolCallTimeout'), undefined,
						input(`${domId}-call`, shown(name, 'toolCallTimeoutMs', entry.toolCallTimeoutMs == null ? '' : String(entry.toolCallTimeoutMs)),
							(value) => editTimeout(name, 'toolCallTimeoutMs', value, true))),
					fieldRow(`${domId}-loading`, t('mcpToolLoading'), undefined,
						h('select', { id: `${domId}-loading`, value: entry.toolLoading ?? 'eager', onChange: (event) => patch(name, { toolLoading: event.target.value }), style: STYLE.control },
							h('option', { value: 'eager' }, 'eager'),
							h('option', { value: 'on-demand' }, 'on-demand'))),
					probeLine(name),
					issue === '' ? null : h('p', { role: 'alert', style: MCP_STYLE.error }, t(issue)),
				);
			}

			const brokenCount = Object.keys(current).filter((name) => issueOf(name) !== '').length;
			// A success notice yields to unsaved edits made after it; an error
			// or conflict notice stays until dismissed or saved over.
			const statusText = saving
				? t('saving')
				: notice !== null && notice.kind !== 'ok'
					? notice.text
					: dirty
						? t('tabUnsaved')
						: (notice?.text ?? t('savedUpToDate'));
			return h('div', { role: 'tabpanel', id, 'aria-labelledby': labelledBy, style: active ? STYLE.panel : STYLE.panelHidden, 'data-dsh-switchman': 'mcp' },
				h('p', { style: STYLE.description }, t('mcpDescription')),
				loadState === 'idle' || loadState === 'loading'
					? h('p', { role: 'status', style: STYLE.progress }, t('mcpLoading'))
					: loadState === 'failed'
						? h('p', { role: 'alert', style: STYLE.messageError },
								`${t('mcpLoadFailed')}: ${loadError} `,
								mcpButton(MCP_STYLE.secondary, false, () => setLoadState('idle'), t('mcpRetry')))
						: !available
							? h('p', { role: 'status', style: STYLE.messageError }, `${t('mcpUnavailable')}${reason === '' ? '' : ` (${reason})`}`)
							: [
								h(McpInventory, { key: 'inventory', id: `${id}-inventory`, items: inventory, listed, t, onItems: acceptInventory, onWrite: sheetFollows }),
								// The sheet adds only. A saved entry lives in the
								// inventory block above (edited, tested, removed
								// there); a new card shows here until its save
								// lands, then moves up with the next poll.
								...Object.keys(current).filter((name) => !mcpHas(servers, name)).map(card),
								h('h3', { key: 'add-title', style: STYLE.subheading }, t('mcpAddTitle')),
								h('p', { key: 'add-help', style: STYLE.description }, t('mcpAddHelp')),
								h('div', { key: 'add', style: MCP_STYLE.addRow },
									h('input', { value: newName, onChange: (event) => { setNewName(event.target.value); setAddError(''); }, placeholder: t('mcpName'), 'aria-label': t('mcpName'), style: STYLE.control }),
									h('select', { value: newTransport, onChange: (event) => setNewTransport(event.target.value), 'aria-label': t('mcpTransport'), style: STYLE.control },
										...MCP_TRANSPORTS.map((value) => h('option', { key: value, value }, value))),
									mcpButton(MCP_STYLE.secondary, false, add, t('mcpAdd')),
									addError === '' ? null : h('span', { role: 'alert', style: MCP_STYLE.error }, addError),
								),
									h('div', { key: 'save', style: STYLE.saveBar },
										h('p', { role: 'status', style: notice !== null && notice.kind !== 'ok' ? STYLE.messageError : STYLE.message }, statusText),
										h('div', { style: STYLE.actions },
											dirty || notice !== null ? mcpButton(MCP_STYLE.secondary, saving, discard, t('discard')) : null,
											mcpButton(MCP_STYLE.primary, saving || !dirty || brokenCount > 0, save, saving ? t('saving') : t('save')),
										),
									),
								],
			);
		}

		/** One inline entry editor with the sheet card's fields bound to local
		 * state. Submit hands the parsed entry to `onSubmit`, which answers
		 * whether it was stored; the form stays open otherwise. */
		function McpEntryForm({ id, title, initial, t, busy, onSubmit, onCancel }) {
			// Blank defaults under the initial entry, so a malformed stored
			// entry opened here reads as valid once its bad fields are fixed.
			const [entry, setEntry] = React.useState(() => ({ ...mcpBlankEntry(initial.transport), ...initial }));
			const [text, setText] = React.useState({});
			const patch = (changes) => setEntry((previous) => ({ ...previous, ...changes }));
			const editText = (field, value) => setText((previous) => ({ ...previous, [field]: value }));
			/** Same rule as the sheet: the raw text stays on screen; a positive
			 * integer parses, a blank optional field clears, else null blocks. */
			const editTimeout = (field, value, optional) => {
				editText(field, value);
				const trimmed = value.trim();
				const number = Number(trimmed);
				const valid = trimmed !== '' && Number.isInteger(number) && number >= 1;
				patch({ [field]: valid ? number : optional && trimmed === '' ? undefined : null });
			};
			/** Switching transport replaces the transport fields (the other
			 * kind's fields are dropped with `undefined`, which JSON omits). */
			function switchTransport(transport) {
				setText({});
				patch(
					transport === 'stdio'
						? { transport, command: '', args: [], env: {}, cwd: '', url: undefined, headers: undefined }
						: { transport, url: '', headers: {}, command: undefined, args: undefined, env: undefined, cwd: undefined },
				);
			}
			const shown = (field, fallback) => text[field] ?? fallback;
			const issue = mcpFormIssue(entry, text);
			const stdio = entry.transport !== 'streamable-http';
			async function submit(event) {
				event.preventDefault();
				if (!busy && issue === '') await onSubmit(entry);
			}
			const block = busy || issue !== '';
			return h('form', { id, onSubmit: submit, 'aria-label': title, style: MCP_STYLE.form },
				mcpFieldRow(`${id}-transport`, t('mcpTransport'), undefined,
					h('select', { id: `${id}-transport`, value: entry.transport, onChange: (event) => switchTransport(event.target.value), style: STYLE.control },
						...MCP_TRANSPORTS.map((value) => h('option', { key: value, value }, value)))),
				stdio
					? h('div', null,
							mcpFieldRow(`${id}-command`, t('mcpCommand'), t('mcpCommandHelp'),
								mcpInput(`${id}-command`, entry.command ?? '', (value) => patch({ command: value }))),
							mcpFieldRow(`${id}-args`, t('mcpArgs'), t('mcpArgsHelp'),
								mcpInput(`${id}-args`, shown('args', formatMcpArgs(entry.args)), (value) => {
									editText('args', value);
									const args = splitMcpArgs(value);
									if (args !== null) patch({ args });
								})),
							mcpFieldRow(`${id}-env`, t('mcpEnv'), t('mcpEnvHelp'),
								mcpArea(`${id}-env`, shown('env', formatMcpLines(entry.env)), (value) => {
									editText('env', value);
									const env = parseMcpLines(value);
									if (env !== null) patch({ env });
								})),
							mcpFieldRow(`${id}-cwd`, t('mcpCwd'), undefined,
								mcpInput(`${id}-cwd`, entry.cwd ?? '', (value) => patch({ cwd: value }))),
						)
					: h('div', null,
							mcpFieldRow(`${id}-url`, t('mcpUrl'), t('mcpUrlHelp'),
								mcpInput(`${id}-url`, entry.url ?? '', (value) => patch({ url: value }))),
							mcpFieldRow(`${id}-headers`, t('mcpHeaders'), t('mcpHeadersHelp'),
								mcpArea(`${id}-headers`, shown('headers', formatMcpLines(entry.headers)), (value) => {
									editText('headers', value);
									const headers = parseMcpLines(value);
									if (headers !== null) patch({ headers });
								})),
						),
				h('p', { style: STYLE.subheading }, t('mcpAdvanced')),
				mcpFieldRow(`${id}-startup`, t('mcpStartupTimeout'), undefined,
					mcpInput(`${id}-startup`, shown('startupTimeoutMs', String(entry.startupTimeoutMs ?? MCP_DEFAULT_STARTUP_TIMEOUT_MS)),
						(value) => editTimeout('startupTimeoutMs', value, false))),
				mcpFieldRow(`${id}-call`, t('mcpToolCallTimeout'), undefined,
					mcpInput(`${id}-call`, shown('toolCallTimeoutMs', entry.toolCallTimeoutMs == null ? '' : String(entry.toolCallTimeoutMs)),
						(value) => editTimeout('toolCallTimeoutMs', value, true))),
				mcpFieldRow(`${id}-loading`, t('mcpToolLoading'), undefined,
					h('select', { id: `${id}-loading`, value: entry.toolLoading ?? 'eager', onChange: (event) => patch({ toolLoading: event.target.value }), style: STYLE.control },
						h('option', { value: 'eager' }, 'eager'),
						h('option', { value: 'on-demand' }, 'on-demand'))),
				h('div', { style: STYLE.actions },
					mcpButton(MCP_STYLE.secondary, busy, onCancel, t('mcpCancel')),
					mcpButton(MCP_STYLE.primary, block, submit, t('save')),
					// Enter in a field submits through this hidden button.
					h('button', { type: 'submit', hidden: true }, t('save')),
				),
				issue === '' ? null : h('p', { role: 'alert', style: MCP_STYLE.error }, t(issue)),
			);
		}

		/** The inventory block at the top of the MCP tab: every server this
		 * profile declares — the manager configuration, server rows, and plugin
		 * registrations — with its live status. Each change here saves at once
		 * behind a per-entry fence (host/mcp.js): a 409 reopens the form on
		 * the entry that won and the user repeats the change. A plugin's server
		 * is read-only; a row's switch lives in the row itself. New servers
		 * are added in the sheet below, so there is no add row here. */
		function McpInventory({ id, items, listed, t, onItems, onWrite }) {
			const [probes, setProbes] = React.useState({});
			// Names with a write in flight; their buttons wait.
			const [busy, setBusy] = React.useState({});
			const [notice, setNotice] = React.useState(null);
			// The last rescan: idle, pending (the button spins), done (the
			// row count read), or failed (why).
			const [scan, setScan] = React.useState({ state: 'idle' });
			// The open form: { name, expected, initial, added }, expected null
			// for an add.
			const [form, setForm] = React.useState(null);
			// A delete asks for a second click on the same row.
			const [confirming, setConfirming] = React.useState(null);
			const alive = React.useRef(true);
			const probeSeq = React.useRef({});
			const scanSeq = React.useRef(0);
			React.useEffect(() => {
				alive.current = true;
				return () => {
					alive.current = false;
				};
			}, []);

			/** Probe a saved server through the manager, by name. Only the
			 * newest probe of a row may report. */
			async function probe(name) {
				const seq = (probeSeq.current[name] = (probeSeq.current[name] ?? 0) + 1);
				setProbes((previous) => ({ ...previous, [name]: { state: 'pending' } }));
				const reply = await api.post('mcp-probe', { name });
				if (!alive.current || probeSeq.current[name] !== seq) return;
				setProbes((previous) =>
					previous[name]?.state !== 'pending'
						? previous
						: {
								...previous,
								[name]: reply.ok
									? { state: 'done', result: reply.value?.result ?? {} }
									: { state: 'failed', error: mcpFailText(reply, t) },
							},
				);
			}
			/** Rebuild a saved server's live instance from its stored entry. */
			async function restart(name) {
				const reply = await api.post('mcp-restart', { name });
				if (!alive.current) return;
				setNotice({ kind: reply.ok ? 'ok' : 'error', text: `${name}: ${reply.ok ? t('mcpRestarted') : mcpFailText(reply, t)}` });
				// The probe is stale once the instance is rebuilt: the mark
				// follows the live state again.
				if (reply.ok) {
					setProbes((previous) => withoutKey(previous, name));
					onWrite();
				}
			}
			/** One immediate write. The route answers with the fresh inventory;
			 * a 409 (the entry changed since the list was read) rereads the
			 * list so the user reviews and repeats. Returns the reply. */
			async function write(name, route, body) {
				setBusy((previous) => ({ ...previous, [name]: true }));
				let reply;
				try {
					reply = await api.post(route, body);
				} catch {
					reply = { ok: false, status: 0 };
				}
				if (!alive.current) return { ok: false, status: 0 };
				setBusy((previous) => withoutKey(previous, name));
				if (reply.ok && Array.isArray(reply.value?.servers)) onItems(reply.value.servers);
				// The stored entry (or its switch) changed: a probe of the
				// old one no longer speaks for the row.
				if (reply.ok) setProbes((previous) => withoutKey(previous, name));
				const text = reply.ok ? t('mcpSaved') : reply.status === 409 ? t('mcpEntryConflict', { name }) : mcpFailText(reply, t);
				setNotice({ kind: reply.ok ? 'ok' : 'error', text: `${name}: ${text}` });
				if (reply.ok || reply.status === 409) onWrite();
				return reply;
			}
			function toggle(item) {
				write(item.name, 'mcp-toggle', { name: item.name, expected: item.entry, enabled: item.enabled === false });
			}
			function remove(item) {
				if (confirming !== item.name) {
					setConfirming(item.name);
					return;
				}
				setConfirming(null);
				write(item.name, 'mcp-delete', { name: item.name, expected: item.entry });
			}
			function edit(item) {
				if (form !== null) return;
				setConfirming(null);
				setForm({ name: item.name, expected: item.entry, initial: item.entry, added: false, revision: 0 });
			}
			/** Store the form's entry; the form closes only once it landed. A
			 * 409 carries the entry that won: the form reopens on it (the
			 * fence and the fields follow), so the user repeats the change on
			 * the current entry; a 409 without one (the entry is gone) closes
			 * the form. */
			async function submit(entry) {
				if (form === null) return false;
				const reply = await write(form.name, 'mcp-update', { name: form.name, expected: form.expected, entry });
				// Only the form this submit belongs to may change: another
				// one may have been opened meanwhile.
				const mine = (next) => setForm((previous) => (previous?.name === form.name ? next : previous));
				if (reply.ok) {
					mine(null);
					return true;
				}
				if (reply.status !== 409) return false;
				if (reply.value?.entry) mine((previous) => ({ ...previous, expected: reply.value.entry, initial: reply.value.entry, revision: previous.revision + 1 }));
				else mine(null);
				return false;
			}
			/** Reread the inventory now; the button spins until the reply
			 * lands and says beside it how the scan went. Only the newest
			 * scan may report. */
			async function rescan() {
				const seq = (scanSeq.current += 1);
				setScan({ state: 'pending' });
				let reply;
				try {
					reply = await api.get('mcp-inventory');
				} catch {
					reply = { ok: false, status: 0 };
				}
				if (!alive.current || scanSeq.current !== seq) return;
				if (reply.ok && Array.isArray(reply.value?.servers)) {
					onItems(reply.value.servers);
					setScan({ state: 'done', count: reply.value.servers.length });
				} else setScan({ state: 'failed', text: mcpFailText(reply, t) });
			}

			const list = items.filter((item) => item !== null && typeof item === 'object' && typeof item.source === 'string');
			// The open form, unless its row vanished (deleted elsewhere): then
			// nothing renders for it and the other actions are free again.
			const open = form !== null && list.some((item) => item.name === form.name) ? form : null;
			const formOpen = open !== null;
			/** One server row: switch (configuration only), name, source,
			 * transport, live status, actions, then the probe line and, when
			 * open, the entry form. */
			function row(item) {
				const name = item.name;
				const entry = item.entry ?? {};
				const plugin = item.source === 'plugin';
				const working = busy[name] === true;
				const pending = probes[name]?.state === 'pending';
				const domId = `${id}-${name}`;
				return h('div', { key: `row:${name}`, style: STYLE.poolCard, 'data-dsh-switchman-mcp-inventory': name },
					h('div', { style: MCP_STYLE.head },
						h('input', {
							id: `${domId}-enabled`,
							type: 'checkbox',
							checked: item.enabled !== false,
							disabled: item.source !== 'config' || working,
							onChange: () => toggle(item),
							style: STYLE.checkbox,
						}),
						h('label', { htmlFor: `${domId}-enabled`, style: MCP_STYLE.name }, name),
						mcpHealthGlyph(mcpHealthMark(item.status, probes[name]), t),
						h('span', { style: MCP_STYLE.badge },
							t(item.source === 'config' ? 'mcpSourceConfig' : item.source === 'row' ? 'mcpSourceRow' : 'mcpSourcePlugin')),
						typeof entry.transport === 'string' ? h('span', { style: MCP_STYLE.badge }, entry.transport) : null,
						mcpStatusBadge(item.status, { saved: true, t }),
						h('span', { style: MCP_STYLE.fill }),
						mcpButton(MCP_STYLE.icon, pending, () => probe(name), pending ? t('mcpProbing') : t('mcpProbe')),
						item.enabled !== false ? mcpButton(MCP_STYLE.icon, false, () => restart(name), t('mcpRestart')) : null,
						mcpButton(MCP_STYLE.icon, plugin || working || formOpen, () => edit(item), t('mcpEdit')),
						mcpButton(MCP_STYLE.icon, plugin || working || item.removable !== true, () => remove(item),
							confirming === name ? t('mcpConfirmDelete') : t('mcpRemove')),
					),
					item.source === 'plugin'
						? h('p', { style: STYLE.rowHelp }, t('mcpPluginHint'))
						: item.source === 'row'
							? h('p', { style: STYLE.rowHelp }, t('mcpRowHint'))
							: null,
					mcpProbeLine(probes[name], t),
					open !== null && open.name === name
						? h(McpEntryForm, {
								key: `form:${open.revision}`,
								id: `${domId}-form`,
								title: name,
								initial: open.initial,
								t,
								busy: working,
								onSubmit: submit,
								onCancel: () => setForm(null),
							})
						: null,
				);
			}

			const openName = open?.name;
			return h('section', { id, 'aria-labelledby': `${id}-title`, style: MCP_STYLE.inventory, 'data-dsh-switchman': 'mcp-inventory' },
				h('div', { style: MCP_STYLE.head },
					h('h3', { id: `${id}-title`, style: STYLE.subheading }, t('mcpInventoryTitle')),
					h('span', { style: MCP_STYLE.fill }),
					scan.state === 'done'
						? h('span', { key: 'scan', role: 'status', style: MCP_STYLE.rescanOk }, t('mcpRescanOk', { count: scan.count }))
						: scan.state === 'failed'
							? h('span', { key: 'scan', role: 'alert', style: MCP_STYLE.rescanError }, scan.text)
							: null,
					mcpButton(MCP_STYLE.secondary, false, rescan,
						h('span', { style: MCP_STYLE.label }, scan.state === 'pending' ? h(HandoverSpinner) : null, scan.state === 'pending' ? t('mcpRescanning') : t('mcpRescan'))),
				),
				h('p', { style: STYLE.description }, t('mcpInventoryHelp')),
				notice === null
					? null
					: h('p', { key: 'notice', role: notice.kind === 'ok' ? 'status' : 'alert', style: notice.kind === 'ok' ? STYLE.message : STYLE.messageError },
							notice.text,
						),
				listed && list.length === 0 && openName === undefined ? h('p', { key: 'empty', style: STYLE.progress }, t('mcpInventoryEmpty')) : null,
				...list.map(row),
			);
		}

		/** Skills sheet styles that go beyond the MCP sheet's. */
		const SKILLS_STYLE = {
			nameButton: { ...MCP_STYLE.name, background: 'none', border: 'none', padding: 0, cursor: 'pointer', color: 'inherit', textAlign: 'left' },
			details: { display: 'grid', gap: '8px', marginTop: '10px' },
			meta: { display: 'flex', gap: '12px', flexWrap: 'wrap', fontSize: '12px', lineHeight: 1.5, color: 'var(--dsw-alias-label-secondary)' },
			mono: { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', wordBreak: 'break-all' },
			pre: {
				...STYLE.control,
				margin: 0,
				padding: '8px 10px',
				whiteSpace: 'pre-wrap',
				wordBreak: 'break-word',
				fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
				fontSize: '12px',
				maxHeight: '320px',
				overflow: 'auto',
			},
		};
		/** Registry origin -> dictionary key for the row badge. */
		const SKILLS_ORIGIN_KEY = {
			builtin: 'skillsOriginBuiltin',
			registry: 'skillsOriginRegistry',
			'project-dsh': 'skillsOriginProjectDsh',
			'project-agents': 'skillsOriginProjectAgents',
			custom: 'skillsOriginCustom',
			'user-dsh': 'skillsOriginUserDsh',
			'user-agents': 'skillsOriginUserAgents',
			plugin: 'skillsOriginPlugin',
		};
		const skillsFailText = (reply, t) =>
			reply.status === 0
				? t('skillsErrNetwork')
				: reply.value !== null && typeof reply.value === 'object' && typeof reply.value.error === 'string'
					? reply.value.error
					: `HTTP ${reply.status}`;
		/** Who may invoke a skill, as a short list. */
		const skillsInvocationText = (item, t) => {
			const parts = [];
			if (item.invocation?.modelInvocable !== false) parts.push(t('skillsInvModel'));
			if (item.invocation?.userInvocable !== false) parts.push(t('skillsInvUser'));
			return parts.length === 0 ? t('skillsInvNone') : parts.join(' + ');
		};

		/** The edit form of one writable skill: description and body; every
		 * other frontmatter key stays as written (the host keeps it). */
		function SkillEditForm({ id, item, t, busy, onSubmit, onCancel }) {
			const [description, setDescription] = React.useState(item.description ?? '');
			const [content, setContent] = React.useState(item.content ?? '');
			const [error, setError] = React.useState('');
			const [saving, setSaving] = React.useState(false);
			async function submit() {
				setSaving(true);
				const text = await onSubmit({ description, content });
				setSaving(false);
				setError(text);
			}
			return h('div', { id, style: MCP_STYLE.form, 'data-dsh-switchman': 'skills-edit-form' },
				mcpFieldRow(`${id}-description`, t('skillsFieldDescription'), '', mcpInput(`${id}-description`, description, setDescription)),
				mcpFieldRow(`${id}-content`, t('skillsFieldContent'), t('skillsFieldContentHelp'), mcpArea(`${id}-content`, content, setContent)),
				error === '' ? null : h('p', { role: 'alert', style: MCP_STYLE.error }, error),
				h('div', { style: MCP_STYLE.head },
					h('span', { style: MCP_STYLE.fill }),
					mcpButton(MCP_STYLE.secondary, busy || saving, onCancel, t('skillsCancel')),
					mcpButton(MCP_STYLE.primary, busy || saving, submit, saving ? t('skillsSaving') : t('skillsSave')),
				),
			);
		}

		/** The Skills tab: every skill DSH's registry resolves (the native
		 * skill directories included), each switchable on or off, plus the
		 * user's own skills created, edited and deleted here. Every action is
		 * written at once through its own route, which answers with the fresh
		 * list, so the tab owns no switchman field and never dirties the page.
		 * Built-in switchman skills are marked and can be switched off but not
		 * deleted. */
		/** Memory type labels (dictionary keys), in the store's order. */
		const MEMORY_TYPE_KEYS = Object.freeze({
			user: 'memoryTypeUser',
			feedback: 'memoryTypeFeedback',
			project: 'memoryTypeProject',
			reference: 'memoryTypeReference',
			other: 'memoryTypeOther',
		});
		const MEMORY_TYPE_ORDER = Object.keys(MEMORY_TYPE_KEYS);
		const memoryTypeText = (type, t) => t(MEMORY_TYPE_KEYS[type] ?? 'memoryTypeOther');
		const memoryFailText = (reply, t) =>
			reply.status === 0
				? t('memoryErrNetwork')
				: reply.value !== null && typeof reply.value === 'object' && typeof reply.value.error === 'string'
					? reply.value.error
					: `HTTP ${reply.status}`;
		const MEMORY_STYLE = {
			manager: { marginTop: '24px' },
			// A CJK label may break between its characters, so a wrapping head
			// row shrinks it instead of wrapping the row, and a form row whose
			// control is 100% wide shrinks the label text to make room: keep
			// each label whole.
			nowrapLabel: { ...MCP_STYLE.label, whiteSpace: 'nowrap' },
			// The create form's name field takes the rest of its row (the type
			// select beside it stays compact), so its placeholder stays readable.
			// Its floor is the label text plus the input's own minimum; narrower
			// than that, the row wraps instead of squeezing either.
			nameField: { ...MCP_STYLE.label, whiteSpace: 'nowrap', flex: '1 1 240px' },
			pending: {
				display: 'inline-flex',
				alignItems: 'center',
				gap: '8px',
				padding: '3px 10px',
				borderRadius: '999px',
				background: 'var(--dsw-alias-warning-subtle, rgba(245, 158, 11, 0.16))',
				color: 'var(--dsw-alias-warning, #b45309)',
				fontSize: '12px',
				fontWeight: 500,
				lineHeight: 1.4,
			},
			pendingDot: { width: '8px', height: '8px', borderRadius: '50%', background: 'currentColor', flex: 'none' },
			row: { display: 'grid', gap: '6px', padding: '10px 0', borderTop: '1px solid var(--dsw-alias-separator-primary)' },
			nameButton: { ...STYLE.buttonBase, ...STYLE.buttonSecondary, fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontWeight: 600 },
			actions: { display: 'inline-flex', gap: '6px', flexWrap: 'wrap' },
			body: { ...STYLE.pre, maxHeight: '240px', overflow: 'auto' },
			tabs: { display: 'inline-flex', gap: '6px', flexWrap: 'wrap', marginTop: '12px' },
			views: { display: 'inline-flex', gap: '6px', flexWrap: 'wrap' },
		batch: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', padding: '8px 0' },
		tick: { flex: 'none', margin: 0 },
		pick: { display: 'inline-flex', alignItems: 'center', gap: '6px', flex: 'none', margin: 0 },
		reason: { display: 'flex', alignItems: 'center', gap: '8px', marginTop: '8px' },
			version: { display: 'grid', gap: '4px', padding: '8px 0' },
		};

		/** The edit form of one memory: type, description and body; its
		 *  history lists the kept previous versions read-only, and one can be
		 *  copied into the form. Saves through PUT with the stamp it read. */
		function MemoryEditForm({ row, project, body, t, busy, onSubmit, onCancel }) {
			const [type, setType] = React.useState(row.type);
			const [description, setDescription] = React.useState(row.description ?? '');
			const [text, setText] = React.useState(body ?? '');
			const [error, setError] = React.useState('');
			const [versions, setVersions] = React.useState(null);
			const [historyBusy, setHistoryBusy] = React.useState(false);
			const [historyError, setHistoryError] = React.useState('');
			const alive = React.useRef(true);
			React.useEffect(() => {
				alive.current = true;
				return () => {
					alive.current = false;
				};
			}, []);
			async function toggleHistory() {
				if (versions !== null) {
					setVersions(null);
					return;
				}
				setHistoryBusy(true);
				const reply = await api.get(`memory/history?project=${encodeURIComponent(project)}&name=${encodeURIComponent(row.name)}`);
				if (!alive.current) return;
				setHistoryBusy(false);
				if (!reply.ok) {
					setHistoryError(memoryFailText(reply, t));
					return;
				}
				setHistoryError('');
				setVersions(Array.isArray(reply.value?.versions) ? reply.value.versions : []);
			}
			return h(
				'div',
				{ style: MCP_STYLE.form, 'data-dsh-switchman': 'memory-edit' },
				h(
					'div',
					{ style: MCP_STYLE.addRow },
					h(
						'label',
						{ style: MEMORY_STYLE.nowrapLabel },
						t('memoryTypeLabel'),
						h(
							'select',
							{ value: type, onChange: (event) => setType(event.target.value), style: STYLE.control },
							MEMORY_TYPE_ORDER.map((key) => h('option', { key: key, value: key }, memoryTypeText(key, t))),
						),
					),
				),
				h('label', { style: MEMORY_STYLE.nowrapLabel }, t('memoryDescriptionLabel'), h('input', { style: MCP_STYLE.wide, value: description, maxLength: 200, onChange: (event) => setDescription(event.target.value) })),
				h('label', { style: MEMORY_STYLE.nowrapLabel }, t('memoryBodyLabel'), h('textarea', { style: MCP_STYLE.textarea, value: text, onChange: (event) => setText(event.target.value) })),
				h('p', { style: MCP_STYLE.badge }, t('memoryEditHelp')),
				error === '' ? null : h('p', { role: 'alert', style: MCP_STYLE.error }, error),
				h(
					'div',
					{ style: MEMORY_STYLE.actions },
					h('button', { type: 'button', style: { ...STYLE.buttonBase, ...STYLE.buttonPrimary, ...(busy ? STYLE.buttonDisabled : {}) }, disabled: busy, onClick: () => onSubmit({ type, description: description.trim(), body: text }).then((problem) => setError(problem ?? '')) }, t('memoryBtnSave')),
					h('button', { type: 'button', style: { ...STYLE.buttonBase, ...STYLE.buttonSecondary }, onClick: onCancel }, t('memoryBtnCancel')),
					h('button', { type: 'button', style: { ...STYLE.buttonBase, ...STYLE.buttonSecondary, ...(historyBusy ? STYLE.buttonDisabled : {}) }, disabled: historyBusy, onClick: toggleHistory }, t('memoryHistoryTitle')),
				),
				historyError === '' ? null : h('p', { role: 'alert', style: MCP_STYLE.error }, historyError),
				versions === null
					? null
					: versions.length === 0
						? h('p', { style: MCP_STYLE.badge }, t('memoryHistoryEmpty'))
						: h(
								'div',
								{ 'data-dsh-switchman': 'memory-history' },
								versions.map((version) =>
									h(
										'div',
										{ key: version.file, style: MEMORY_STYLE.version },
										h('span', { style: MCP_STYLE.badge }, `${memoryTypeText(version.type, t)} · ${version.updated || version.at}`),
										version.description === '' ? null : h('span', { style: MCP_STYLE.badge }, version.description),
										h('pre', { style: MEMORY_STYLE.body }, version.body),
										h(
											'button',
											{
												type: 'button',
												style: { ...STYLE.buttonBase, ...STYLE.buttonSecondary },
												onClick: () => {
													setType(MEMORY_TYPE_KEYS[version.type] ? version.type : 'other');
													setDescription(version.description);
													setText(version.body);
												},
											},
											t('memoryBtnUseVersion'),
										),
									),
								),
						  ),
			);
		}

		/** Memory manager (design §4.4): project picker, three views — Filed
		 *  (status `filed`), To file (status `inbox`) and the Recycle bin (the
		 *  forgotten ones) — each with row checkboxes and a batch bar, plus a
		 *  create form. Every change saves on its own through the memory routes
		 *  and never dirties the page-level save; the row's `updated` stamp
		 *  rides along so a stale edit is a 409 the user sees, not a silent
		 *  overwrite. A batch sends its per-row requests one after another (the
		 *  store has a single writer) and reports how many rows failed. */
	/** Access levels of a project folder (host/project-folders/model.js `FOLDER_LEVELS`). */
	const PROJECT_FOLDER_LEVELS = ['read-only', 'editable'];
	const PROJECT_LEVEL_KEYS = {
		'read-only': 'projectLevelReadOnly',
		editable: 'projectLevelEditable',
	};
	const PROJECT_ROUTES = {
		collection: 'projects',
		pick: 'projects/pick',
		folders: 'projects/folders',
	};
	// A tab the central panel should open on, asked for before or while the
	// page is mounted (the session-header project chip). `version` changes on
	// every request so the page re-renders and takes the pending value.
	const panelTabRequest = { value: null, version: 0 };
	const subscribePanelTabRequest = (listener) => {
		const listeners = panelTabRequest.listeners ?? new Set();
		panelTabRequest.listeners = listeners;
		listeners.add(listener);
		return () => listeners.delete(listener);
	};
	const requestPanelTab = (tab) => {
		panelTabRequest.value = tab;
		panelTabRequest.version += 1;
		for (const listener of panelTabRequest.listeners ?? []) listener();
	};

	/**
	 * Session-header chip: the open session's project (main directory plus
	 * associated folders with their levels) in a tooltip, the folder count as
	 * its text, and a click that opens the panel's Project folders tab.
	 * Renders nothing while the feature is off, unready, or the session has
	 * no workspace (the session route answers `project: null`).
	 */
	function ProjectFoldersChip({ sessionId, t, openProjects }) {
		const [project, setProject] = React.useState(null);
		React.useEffect(() => {
			let cancelled = false;
			setProject(null);
			if (typeof sessionId !== 'string' || sessionId === '') return undefined;
			void (async () => {
				const reply = await api.get(
					`projects/session?sessionId=${encodeURIComponent(sessionId)}`,
				);
				if (cancelled) return;
				setProject(reply?.ok && reply.value?.project ? reply.value.project : null);
			})();
			return () => {
				cancelled = true;
			};
		}, [sessionId]);
		if (!project) return null;
		const folders = Array.isArray(project.folders) ? project.folders : [];
		const line = (folder) =>
			`${folder.path} — ${t(PROJECT_LEVEL_KEYS[folder.level] ?? 'projectLevelReadOnly')}`;
		return h(
			'button',
			{
				type: 'button',
				'data-dsh-switchman': 'project-folders',
				title: [project.mainPath, ...folders.map(line)].join('\n'),
				onClick: openProjects,
				style: {
					border: 'none',
					borderRadius: 'var(--dsw-radius-xs)',
					background: 'var(--dsw-alias-interactive-bg-hover, transparent)',
					height: '22px',
					color: 'var(--dsw-alias-label-tertiary)',
					whiteSpace: 'nowrap',
					display: 'inline-flex',
					alignItems: 'center',
					gap: '4px',
					padding: '0 8px',
					fontSize: '12px',
					lineHeight: '22px',
					flex: 'none',
					cursor: 'pointer',
				},
			},
			`${t('projectChip')} · ${folders.length}`,
		);
	}

	/**
	 * Project folders manager: every workspace with its associated folders and
	 * access levels. Each change is written at once through the project routes
	 * (like the memory manager); the `expected` stamp is the record's `updated`.
	 * A native folder (0.4 environment resource) is listed but not editable here.
	 */
	function ProjectsPanel({ id, active, enabled, t }) {
		const [rows, setRows] = React.useState([]);
		const [loadState, setLoadState] = React.useState('idle');
		const [error, setError] = React.useState('');
		// `add:<workspaceId>` while a folder is being chosen or added for it;
		// `row:<workspaceId>:<path>` while one folder's level or membership is written.
		const [busy, setBusy] = React.useState({});
		const alive = React.useRef(true);
		React.useEffect(() => {
			alive.current = true;
			return () => {
				alive.current = false;
			};
		}, []);

		// A reload that follows a 409 keeps the conflict notice: the list is
		// refreshed under the user, the message is what tells them why.
		const keepErrorOnce = React.useRef(false);
		const load = React.useCallback(async () => {
			setLoadState('loading');
			const reply = await api.get(PROJECT_ROUTES.collection);
			if (!alive.current) return;
			if (!reply.ok || !Array.isArray(reply.value?.projects)) {
				keepErrorOnce.current = false;
				setLoadState('failed');
				setError(t('projectFoldersUnavailable'));
				return;
			}
			if (!keepErrorOnce.current) setError('');
			keepErrorOnce.current = false;
			setRows(reply.value.projects);
			setLoadState('ready');
		}, [t]);
		React.useEffect(() => {
			if (active && loadState === 'idle') void load();
		}, [active, loadState, load]);

		const setBusyKey = (key, on) =>
			setBusy((previous) => {
				const next = { ...previous };
				if (on) next[key] = true;
				else delete next[key];
				return next;
			});
		const replace = (project) => {
			if (!project) return;
			setRows((previous) => previous.map((row) => (row.workspace.id === project.workspace.id ? project : row)));
		};
		const fail = (reply, fallback) => {
			// The host routes answer `{ error, code }`; `message` is accepted
			// for a reply from any other DSH layer.
			const detail = reply?.value?.error ?? reply?.value?.message;
			setError(
				reply?.status === 409
					? t('projectFoldersConflict')
					: typeof detail === 'string' && detail !== ''
						? detail
						: fallback,
			);
			if (reply?.status === 409) {
				keepErrorOnce.current = true;
				void load();
			}
		};
		const addFolder = async (project) => {
			const key = `add:${project.workspace.id}`;
			setBusyKey(key, true);
			setError('');
			try {
const picked = await api.post(PROJECT_ROUTES.pick, { workspaceId: project.workspace.id });
				if (!alive.current) return;
				// The host answers `{ path: null, ticket: null }` when the chooser
				// is dismissed: that is the user's decision, not a failure.
				if (picked.ok && picked.value?.path === null) return;
				if (!picked.ok || typeof picked.value?.ticket !== 'string') {
					fail(picked, t('projectFoldersPickFailed'));
					return;
				}
				const added = await api.post(PROJECT_ROUTES.folders, {
					workspaceId: project.workspace.id,
					ticket: picked.value.ticket,
					expected: project.updated,
				});
				if (!alive.current) return;
				if (!added.ok || !added.value?.project) {
					fail(added, t('projectFoldersWriteFailed'));
					return;
				}
				replace(added.value.project);
			} finally {
				if (alive.current) setBusyKey(key, false);
			}
		};
		const setLevel = async (project, folder, level) => {
			const key = `row:${project.workspace.id}:${folder.path}`;
			setBusyKey(key, true);
			setError('');
			try {
				const reply = await api.put(PROJECT_ROUTES.folders, {
					workspaceId: project.workspace.id,
					path: folder.path,
					level,
					expected: project.updated,
				});
				if (!alive.current) return;
				if (!reply.ok || !reply.value?.project) fail(reply, t('projectFoldersWriteFailed'));
				else replace(reply.value.project);
			} finally {
				if (alive.current) setBusyKey(key, false);
			}
		};
		const removeFolder = async (project, folder) => {
			const key = `row:${project.workspace.id}:${folder.path}`;
			setBusyKey(key, true);
			setError('');
			try {
				const query = new URLSearchParams({
					workspaceId: project.workspace.id,
					path: folder.path,
					expected: String(project.updated),
				});
				const reply = await api.delete(`${PROJECT_ROUTES.folders}?${query}`);
				if (!alive.current) return;
				if (!reply.ok || !reply.value?.project) fail(reply, t('projectFoldersWriteFailed'));
				else replace(reply.value.project);
			} finally {
				if (alive.current) setBusyKey(key, false);
			}
		};

		const muted = (text) => h('p', { key: text, style: { ...STYLE.rowHelp, margin: 0 } }, text);
		const section = (projectId, children) =>
			h(
				'div',
				{
					key: projectId,
					id: `${id}-${projectId}`,
					style: { ...STYLE.poolCard, display: 'grid', gap: 8 },
				},
				...children,
			);
		const row = (project, folder, index) => {
			const key = `row:${project.workspace.id}:${folder.path}`;
			const locked = busy[key] === true;
			const actions = folder.native
				? [muted(t('projectFolderNative'))]
				: [
						h(
							'select',
							{
								key: 'level',
								'aria-label': t('projectFolderLevel'),
								value: folder.level,
								disabled: locked,
								style: STYLE.effortSelect,
								onChange: (event) => void setLevel(project, folder, event.target.value),
							},
							...PROJECT_FOLDER_LEVELS.map((level) =>
								h('option', { key: level, value: level }, t(PROJECT_LEVEL_KEYS[level])),
							),
						),
						h(
							'button',
							{
								key: 'remove',
								type: 'button',
								disabled: locked,
								style: STYLE.buttonSecondary,
								onClick: () => void removeFolder(project, folder),
							},
							t('projectFolderRemove'),
						),
					];
			return h(
				'div',
				{
					key: `${key}:${index}`,
					style: { ...STYLE.poolRow, gridTemplateColumns: '1fr auto' },
				},
				h('span', { key: 'path', style: STYLE.poolRowLabel, title: folder.path }, folder.path),
				h('span', { key: 'actions', style: STYLE.poolRowActions }, ...actions),
			);
		};
		const projectCard = (project) => {
			const workspaceId = project.workspace.id;
			const adding = busy[`add:${workspaceId}`] === true;
			return section(workspaceId, [
				h('h4', { key: 'title', style: STYLE.poolCardTitle }, project.workspace.title || workspaceId),
				h(
					'p',
					{ key: 'main', style: STYLE.poolCardDesc, title: project.mainPath },
					`${t('projectFolderMain')}: ${project.mainPath}`,
				),
				...(project.folders.length === 0 ? [muted(t('projectFoldersNone'))] : project.folders.map((folder, index) => row(project, folder, index))),
				h(
					'div',
					{ key: 'actions', style: STYLE.poolActions },
					h(
						'button',
						{
							type: 'button',
							disabled: adding,
							style: adding ? STYLE.buttonDisabled : STYLE.buttonSecondary,
							onClick: () => void addFolder(project),
						},
						adding ? t('projectFolderPicking') : t('projectFolderAdd'),
					),
				),
			]);
		};

		return h(
			'div',
			{ id, style: { display: 'grid', gap: 10 } },
			loadState === 'failed'
				? h(
						'div',
						{ role: 'alert', style: { display: 'grid', gap: 8, justifyItems: 'start' } },
						h('p', { style: { ...STYLE.messageError, margin: 0 } }, error),
						h(
							'button',
							{
								type: 'button',
								style: STYLE.buttonSecondary,
								// Back to `idle`: the load effect runs the request again.
								onClick: () => setLoadState('idle'),
							},
							t('projectFoldersRetry'),
						),
					)
				: loadState === 'loading' && rows.length === 0
					? muted(t('projectFoldersLoading'))
					: rows.length === 0
						? muted(t('projectFoldersEmpty'))
						: rows.map(projectCard),
			!enabled && loadState === 'ready' ? muted(t('projectFoldersOffNote')) : null,
			error !== '' && loadState !== 'failed'
				? h('p', { role: 'alert', style: STYLE.messageError }, error)
				: null,
		);
	}

		/** The endonyms of the memory-language picker: one spelling in every
		 * UI locale. The keys are the host's MEMORY_LANGUAGES codes. */
		const LANGUAGE_ENDONYMS = Object.freeze({
			'zh-hans': '简体中文',
			'zh-hant': '繁體中文',
			en: 'English',
			ja: '日本語',
			ko: '한국어',
			fr: 'Français',
			de: 'Deutsch',
			es: 'Español',
			ru: 'Русский',
			pt: 'Português',
		});

		function MemoryManager({ id, active, t }) {
			const [projects, setProjects] = React.useState([]);
			const [project, setProject] = React.useState('global');
			const [rows, setRows] = React.useState([]);
			const [loadState, setLoadState] = React.useState('idle');
			const [loadError, setLoadError] = React.useState('');
			// Names with a write in flight; their buttons wait. The key `batch`
			// marks a running batch, which locks every row button.
			const [busy, setBusy] = React.useState({});
			const [notice, setNotice] = React.useState(null);
			// The row whose body is open, and the row whose edit form is open.
			const [open, setOpen] = React.useState(null);
			const [editing, setEditing] = React.useState(null);
			// `${kind}:${name}` armed for a second click: forget, purge;
			// `batch:forget` / `batch:purge` arm the matching batch button.
			const [confirming, setConfirming] = React.useState(null);
			const [reason, setReason] = React.useState('');
			// Bodies read in full, by name, each with the stamp it was read at:
			// a list row stamped otherwise makes the cached body stale.
			const [bodies, setBodies] = React.useState({});
			const [draft, setDraft] = React.useState({ name: '', type: 'project', description: '', body: '' });
			const [formError, setFormError] = React.useState('');
			// The create form stays folded until "New memory" beside the views is
			// clicked, and folds again after a save.
			const [creating, setCreating] = React.useState(false);
			// The create form saves into a tier of its own (2026-12-27): the
			// workspaces without a memory yet ride the project list reply as
			// `candidates`, and `createTarget` is the tier chosen in the form —
			// "" follows the picker above.
			const [candidates, setCandidates] = React.useState([]);
			const [createTarget, setCreateTarget] = React.useState('');
			// The view shown (`filed`, `inbox` or `trash`) and the names ticked in it.
			const [view, setView] = React.useState('inbox');
			const [selected, setSelected] = React.useState(() => new Set());
			const [trash, setTrash] = React.useState([]);
			const alive = React.useRef(true);
			// Bumped by every project switch; a reply requested under an older
			// value describes a project the picker no longer shows.
			const generation = React.useRef(0);
			React.useEffect(() => {
				alive.current = true;
				return () => {
					alive.current = false;
				};
			}, []);

			const enc = encodeURIComponent;
			const itemUrl = (key, name) => `memory/item?project=${enc(key)}&name=${enc(name)}`;
			/** The rows of a view: the two live views split the list by `status`
			 *  (a row that carries none is filed, as the store reads it). */
			const rowsOf = (key) => (key === 'filed' ? rows.filter((row) => row.status === undefined || row.status === 'filed') : key === 'inbox' ? rows.filter((row) => row.status !== undefined && row.status !== 'filed') : trash);
			/** Adopt a list sheet; a row that vanished closes. */
			function accept(sheet) {
				const next = Array.isArray(sheet?.entries) ? sheet.entries.filter((row) => row !== null && typeof row === 'object' && typeof row.name === 'string') : [];
				const names = new Set(next.map((row) => row.name));
				setRows(next);
				const stamps = new Map(next.map((row) => [row.name, row.updated]));
				setBodies((previous) => {
					const keep = Object.entries(previous).filter(([name, cached]) => stamps.get(name) === cached.updated);
					return keep.length === Object.keys(previous).length ? previous : Object.fromEntries(keep);
				});
				setOpen((current) => (current !== null && names.has(current) ? current : null));
				setEditing((current) => (current !== null && names.has(current) ? current : null));
				// Only a forget arm refers to a live row; a purge arm waits on trash.
				setConfirming((current) => (current === null || !current.startsWith('forget:') || names.has(current.slice(7)) ? current : null));
			}
			/** Adopt a trash sheet. */
			function acceptTrash(sheet) {
				setTrash(Array.isArray(sheet?.entries) ? sheet.entries.filter((row) => row !== null && typeof row === 'object' && typeof row.name === 'string') : []);
			}
			/** Fetch the project list: every row carries its inbox count and
			 *  memory-language fields. `first` marks the first load, whose
			 *  failure is reported; a later reload keeps the rows shown. */
			async function loadProjects(first = false) {
				const reply = await api.get('memory/projects');
				if (!alive.current) return reply;
				if (!reply.ok) {
					if (first) {
						setLoadError(memoryFailText(reply, t));
						setLoadState('failed');
					}
					return reply;
				}
				setProjects(Array.isArray(reply.value?.projects) ? reply.value.projects.filter((row) => row && typeof row.key === 'string') : []);
				setCandidates(Array.isArray(reply.value?.candidates) ? reply.value.candidates.filter((row) => row && typeof row.key === 'string') : []);
				// The tab label and the sidebar entry read the same total.
				publishMemoryInbox(reply.value?.projects);
				if (first) setLoadState('ready');
				return reply;
			}
			// Load the project list once, the first time the tab is shown.
			React.useEffect(() => {
				if (!active || loadState !== 'idle') return;
				setLoadState('loading');
				loadProjects(true);
			}, [active, loadState]);
			/** Reload the entries and the bin of `key`; a failed reload is reported. */
			async function refresh(key = project) {
				const generationAtStart = generation.current;
				const reply = await api.get(`memory?project=${enc(key)}`);
				if (alive.current && generationAtStart === generation.current && reply.ok) {
					accept(reply.value);
					// The inbox counts ride the project list: refetch it with every reload.
					loadProjects();
				}
				if (alive.current && generationAtStart === generation.current) loadTrash(key);
				return reply;
			}
			React.useEffect(() => {
				if (active && loadState === 'ready') refresh(project);
			}, [active, loadState, project]);
			async function loadTrash(key = project) {
				const generationAtStart = generation.current;
				const reply = await api.get(`memory/trash?project=${enc(key)}`);
				if (alive.current && generationAtStart === generation.current) {
					if (reply.ok) acceptTrash(reply.value);
					else setNotice({ kind: 'error', text: memoryFailText(reply, t) });
				}
				return reply;
			}

			/** One write; on success the sheet is reloaded and `done` shown. */
			async function write(request, busyKey, done) {
				if (busyKey !== undefined) setBusy((previous) => ({ ...previous, [busyKey]: true }));
				const reply = await request.catch(() => ({ ok: false, status: 0 }));
				if (!alive.current) return null;
				if (busyKey !== undefined) setBusy((previous) => withoutKey(previous, busyKey));
				if (reply.ok) {
					setNotice({ kind: 'ok', text: done });
					await refresh();
				} else {
					setNotice({ kind: 'error', text: memoryFailText(reply, t) });
				}
				return reply;
			}
			/** The full entry of a list row (the list leaves the body out). */
			async function itemOf(row) {
				const generationAtStart = generation.current;
				const reply = await api.get(itemUrl(project, row.name));
				const entry = reply.value?.entry;
				if (alive.current && generationAtStart === generation.current && reply.ok && typeof entry?.body === 'string') {
					setBodies((previous) => ({ ...previous, [row.name]: { updated: entry.updated, body: entry.body } }));
				}
				return reply;
			}
			/** Show (or hide) a row's body. */
			async function toggleOpen(row) {
				if (open === row.name) {
					setOpen(null);
					return;
				}
				setOpen(row.name);
				if (typeof bodies[row.name]?.body !== 'string') {
					const reply = await itemOf(row);
					if (alive.current && !reply.ok) setNotice({ kind: 'error', text: memoryFailText(reply, t) });
				}
			}
			/** PUT `entry` — just read in full — with its pin set to `pinned`; the
			 *  stamp of that read rides along, and so does its status. */
			const pinPut = (entry, pinned) => api.put('memory/item', { project, name: entry.name, type: entry.type, description: entry.description, body: entry.body, pinned, status: entry.status, expected: { updated: entry.updated } });
			/** Pin or unpin through PUT with the stamp the row was read at. */
			async function togglePin(row) {
				const current = await itemOf(row);
				if (!alive.current) return;
				if (!current.ok) {
					setNotice({ kind: 'error', text: memoryFailText(current, t) });
					return;
				}
				const entry = current.value.entry;
				await write(pinPut(entry, !entry.pinned), rowBusy(row.name), t('memorySaved'));
			}
			/** File or unfile through the status route: it stamps the row like
			 *  any other write and leaves its pin alone. */
			async function setStatus(row, status) {
				const reply = await write(api.post('memory/status', { project, name: row.name, status, expected: { updated: row.updated } }), rowBusy(row.name), t(status === 'filed' ? 'memoryFiled' : 'memoryUnfiled'));
				// The row left this view; its body and form go with it.
				if (reply !== null && reply.ok) {
					setOpen((current) => (current === row.name ? null : current));
					setEditing((current) => (current === row.name ? null : current));
				}
			}
			/** Save the open edit form; a rejected save keeps the form open. */
			async function saveEdit(row, fields) {
				const reply = await write(api.put('memory/item', { project, name: row.name, ...fields, pinned: row.pinned, status: row.status, expected: { updated: row.updated } }), rowBusy(row.name), t('memorySaved'));
				if (reply === null) return '';
				if (reply.ok) {
					setEditing(null);
					return '';
				}
				return memoryFailText(reply, t);
			}
			/** The `reason` query of a forget: empty until one is typed. */
			const reasonQuery = () => (reason.trim() === '' ? '' : `&reason=${enc(reason.trim())}`);
			/** Forget asks for a second click on the same row. */
			async function forget(row) {
				const arm = `forget:${row.name}`;
				if (confirming !== arm) {
					setConfirming(arm);
					return;
				}
				setConfirming(null);
				const reply = await write(api.delete(`${itemUrl(project, row.name)}&expected=${enc(row.updated)}${reasonQuery()}`), rowBusy(row.name), t('memoryForgotten'));
				// The reason went with that request; the next forget types its own.
				if (reply !== null && reply.ok) setReason('');
			}
			/** Fold the create form; the typed draft waits for its next opening. */
			function cancelCreate() {
				setCreating(false);
				setFormError('');
			}

			/** Create from the form; an existing name is refused here, before the
			 *  create-only POST refuses it with a 409. */
			async function create() {
				const name = draft.name.trim();
				if (name === '') {
					setFormError(t('memoryErrName'));
					return;
				}
				// The name is checked against the rows in view only when the
				// tier is the one shown; for another tier the create-only POST
				// answers the collision with a 409.
				if (target === project && rows.some((row) => row.name === name)) {
					setFormError(t('memoryErrExists'));
					return;
				}
				// Made by hand = filed at once and left unpinned: the store files a
				// user write, which a save from the settings page is.
				const reply = await write(api.post('memory', { project: target, name, type: draft.type, description: draft.description.trim(), body: draft.body }), 'create', t('memorySaved'));
				if (reply === null) return;
				if (reply.ok) {
					setFormError('');
					setDraft({ name: '', type: 'project', description: '', body: '' });
					setCreateTarget('');
					setCreating(false);
					switchView('filed');
					// Saved into another tier: follow it, so the new entry is in
					// view. The switch clears the notice, so the saved line is
					// shown again.
					if (target !== project) {
						switchProject(target);
						setNotice({ kind: 'ok', text: t('memorySaved') });
					}
				} else {
					setFormError(memoryFailText(reply, t));
				}
			}
			/** Purge asks for a second click on the same row. */
			async function purge(row) {
				const arm = `purge:${row.name}`;
				if (confirming !== arm) {
					setConfirming(arm);
					return;
				}
				setConfirming(null);
				await write(api.post('memory/purge', { project, name: row.name }), rowBusy(row.name), t('memoryPurged'));
			}

			// Batch steps: the request of the single-row action they repeat,
			// stamped the same way; each resolves to the api reply.
			const pinStep = (pinned) => async (row) => {
				const current = await api.get(itemUrl(project, row.name));
				return current.ok && current.value?.entry ? pinPut(current.value.entry, pinned) : current;
			};
			const statusStep = (status) => async (row) => api.post('memory/status', { project, name: row.name, status, expected: { updated: row.updated } });
			const forgetStep = async (row) => {
				const reply = await api.delete(`${itemUrl(project, row.name)}&expected=${enc(row.updated)}${reasonQuery()}`);
				if (reply.ok) setReason('');
				return reply;
			};
			const restoreStep = (row) => api.post('memory/restore', { project, name: row.name });
			const purgeStep = (row) => api.post('memory/purge', { project, name: row.name });
			/** Run `step` over the ticked rows of the current view one after
			 *  another, then reload once and report. `arm`, when given, is the
			 *  second click a destructive batch asks for first. */
			async function runBatch(step, arm) {
				if (arm !== undefined && confirming !== arm) {
					setConfirming(arm);
					return;
				}
				setConfirming(null);
				const targets = rowsOf(view).filter((row) => selected.has(row.name));
				if (targets.length === 0) return;
				setBusy((previous) => ({ ...previous, batch: true }));
				let failed = 0;
				let firstError = '';
				for (const row of targets) {
					const reply = await step(row).catch(() => ({ ok: false, status: 0 }));
					if (!alive.current) return;
					if (reply.ok) continue;
					failed += 1;
					if (firstError === '') firstError = memoryFailText(reply, t);
				}
				setBusy((previous) => withoutKey(previous, 'batch'));
				setSelected(new Set());
				await refresh();
				if (!alive.current) return;
				setNotice(failed === 0 ? { kind: 'ok', text: t('memoryBatchDone', { n: targets.length }) } : { kind: 'error', text: `${t('memoryBatchFailed', { n: failed })} ${firstError}` });
			}
			/** Another view: the ticks belong to the one left. */
			function switchView(key) {
				if (key === view) return;
				setView(key);
				setSelected(new Set());
				setConfirming(null);
			}
			/** Another project: the rows, the ticks, the open body and the edit
			 *  form all belonged to the one left; its late replies are dropped. */
			function switchProject(key) {
				if (key === project) return;
				generation.current += 1;
				setProject(key);
				setRows([]);
				setTrash([]);
				setBodies({});
				setOpen(null);
				setEditing(null);
				setSelected(new Set());
				setConfirming(null);
				setNotice(null);
			}

			const button = (label, onClick, { disabled = false, primary = false, armed = false, pressed } = {}) =>
				h(
					'button',
					{
						type: 'button',
						style: { ...STYLE.buttonBase, ...(armed || primary ? STYLE.buttonPrimary : STYLE.buttonSecondary), ...(disabled ? STYLE.buttonDisabled : {}) },
						disabled,
						onClick,
						...(pressed === undefined ? {} : { 'aria-pressed': pressed }),
					},
					label,
				);
			// Row keys carry a prefix: a memory named "create" or "batch" must never share
			// a busy key with the fixed ones in the same map.
			const rowBusy = (name) => "row:" + name;
			const isBusy = (key) => busy[key] === true;

			const locked = isBusy('batch');
			const projectRow = projects.find((row) => row.key === project) ?? null;
			/** The picker label of a project row, with its inbox count. */
			function projectOption(row) {
				const label = row.global ? t('memoryProjectGlobal') : row.path === '' ? row.key : `${row.key} — ${row.path}`;
				return h(
					'option',
					{ key: row.key, value: row.key },
					Number.isInteger(row.inbox) && row.inbox > 0 ? `${label} · ${t('memoryProjectInboxCount', { count: row.inbox })}` : label,
				);
			}
			/** The tiers the create form can save into besides global: every
			 *  project with a memory, then the workspaces without one yet. */
			const targetOptions = [...projects.filter((row) => !row.global), ...candidates];
			/** The tier the form saves into: the one chosen there, else the one
			 *  the picker shows; a tier that left both lists falls back to global,
			 *  so the select never shows blank. */
			const createInto = createTarget === '' ? project : createTarget;
			const target = createInto === 'global' || targetOptions.some((row) => row.key === createInto) ? createInto : 'global';
			/** The create form's label of a tier: the workspace title where one
			 *  names it, else the key; the directory follows. */
			function targetLabel(row) {
				const name = typeof row.title === 'string' && row.title !== '' ? row.title : row.key;
				return row.path === '' ? name : `${name} — ${row.path}`;
			}
			/** Every tier with pending entries, in list order, and their total. */
			const pending = projects.filter((row) => Number.isInteger(row.inbox) && row.inbox > 0);
			const pendingTotal = pending.reduce((sum, row) => sum + row.inbox, 0);
			/** Open the inbox to handle: the tier shown if it has pending
			 *  entries, else the first one that has. */
			function handlePending() {
				const target = pending.find((row) => row.key === project) ?? pending[0];
				if (target === undefined) return;
				if (target.key !== project) switchProject(target.key);
				setView('inbox');
				setSelected(new Set());
				setNotice(null);
			}
			const pendingAlert =
				pendingTotal === 0
					? null
					: h(
							'span',
							{ role: 'status', style: MEMORY_STYLE.pending, 'data-dsh-switchman': 'memory-inbox-alert' },
							h('span', { style: MEMORY_STYLE.pendingDot, 'aria-hidden': 'true' }),
							t('memoryInboxAlert', { count: pendingTotal, projects: pending.length }),
							button(t('memoryInboxHandle'), handlePending, { disabled: locked }),
						);
			/** The language picker: the global row sets the default, a project
			 *  row follows it, overrides it with "the model decides", or sets
			 *  its own. The host keeps the whitelist; the picker only spells
			 *  its codes. `""` is unset (and, on the global row, the same as
			 *  `auto`), which the picker shows as the first option. */
			const globalRow = projects.find((row) => row.global) ?? null;
			/** The host ships the setting since 1.19.0. An older host sends rows without
			 *  the field and has no language route: the picker stays hidden rather than
			 *  offer a choice every write of which would fail. */
			const languageSupported = typeof globalRow?.memoryLanguage === 'string';
			/** A project the host has no registry row for (`registered: false`: its
			 *  folder exists, `meta.json` does not know it) takes no setting — the
			 *  host refuses the write — so the picker is not offered there either. */
			const languageWritable = projectRow !== null && projectRow.registered === true;
			/** A non-string reads as unset (the picker then never turns into an
			 *  uncontrolled select). */
			const ownLanguage = typeof projectRow?.memoryLanguage === 'string' ? projectRow.memoryLanguage : '';
			const globalEffective = typeof globalRow?.effectiveLanguage === 'string' ? globalRow.effectiveLanguage : '';
			const inheritedLanguage = ownLanguage === '' ? globalEffective : '';
			const inheritLabel = `${t('memoryLanguageInherit')} · ${
				inheritedLanguage === '' ? t('memoryLanguageAuto') : LANGUAGE_ENDONYMS[inheritedLanguage] ?? inheritedLanguage
			}`;
			const isGlobal = project === 'global';
			const languageValue =
				ownLanguage === '' || (isGlobal && ownLanguage === 'auto')
					? isGlobal
						? ''
						: 'inherit'
					: ownLanguage;
			/** One language write: the host answers the stored and the effective
			 *  setting, and the following reload brings both into the rows. */
			function setLanguage(event) {
				write(api.put(`memory/language?project=${enc(project)}`, { language: event.target.value }), 'language', t('memoryLanguageSaved'));
			}
			const languageOption = (value, label) => h('option', { key: value, value }, label);
			const languagePicker =
				!languageWritable || !languageSupported
					? null
					: h(
							'label',
							{ style: MEMORY_STYLE.nowrapLabel, title: t('memoryLanguageHelp') },
							t('memoryLanguageLabel'),
							h(
								'select',
								{
									value: languageValue,
									onChange: setLanguage,
									style: STYLE.control,
									disabled: locked || isBusy('language'),
									'data-dsh-switchman': 'memory-language',
								},
								isGlobal ? null : languageOption('inherit', inheritLabel),
								languageOption(isGlobal ? '' : 'auto', isGlobal ? t('memoryLanguageAuto') : t('memoryLanguageAutoOverride')),
								...Object.entries(LANGUAGE_ENDONYMS).map(([code, name]) => languageOption(code, name)),
							),
						);
			const live = view !== 'trash';
			const shown = rowsOf(view);
			const chosen = shown.filter((row) => selected.has(row.name)).length;
			const views = [
				['filed', t('memoryTabFiled')],
				['inbox', t('memoryTabInbox')],
				['trash', t('memoryTrashTitle')],
			];
			/** The checkbox of one row of the current view. */
			const tick = (row) =>
				h('input', {
					type: 'checkbox',
					checked: selected.has(row.name),
					disabled: locked || isBusy(rowBusy(row.name)),
					'aria-label': t('memorySelectRow'),
					style: MEMORY_STYLE.tick,
					onChange: (event) => {
						const on = event.target.checked;
						const name = row.name;
						setSelected((current) => {
							const next = new Set(current);
							if (on) next.add(name);
							else next.delete(name);
							return next;
						});
					},
				});
			const liveRow = (row) =>
				h(
					'div',
					{ key: row.name, style: MEMORY_STYLE.row, 'data-dsh-switchman': 'memory-row' },
					h(
						'div',
						{ style: MCP_STYLE.head },
						tick(row),
						h('button', { type: 'button', style: MEMORY_STYLE.nameButton, onClick: () => toggleOpen(row), 'aria-expanded': open === row.name }, row.name),
						h('span', { style: MCP_STYLE.badge }, `${memoryTypeText(row.type, t)} · ${row.origin} · ${String(row.updated ?? '').slice(0, 10)}`),
						h('span', { style: MCP_STYLE.fill }),
						h(
							'span',
							{ style: MEMORY_STYLE.actions },
							...(view === 'filed'
								? [
									button(t('memoryBtnUnfile'), () => setStatus(row, 'inbox'), { disabled: locked || isBusy(rowBusy(row.name)) }),
									button(row.pinned ? t('memoryBtnUnpin') : t('memoryBtnPin'), () => togglePin(row), { disabled: locked || isBusy(rowBusy(row.name)) }),
								]
								: [button(t('memoryBtnFile'), () => setStatus(row, 'filed'), { disabled: locked || isBusy(rowBusy(row.name)) })]),
							button(t('memoryBtnEdit'), () => setEditing(editing === row.name ? null : row.name), { disabled: locked || isBusy(rowBusy(row.name)) }),
							button(confirming === `forget:${row.name}` ? t('memoryConfirmForget') : t('memoryBtnForget'), () => forget(row), { disabled: locked || isBusy(rowBusy(row.name)), armed: confirming === `forget:${row.name}` }),
						),
					),
					h('div', { style: MCP_STYLE.badge }, row.description),
					open === row.name ? h('pre', { style: MEMORY_STYLE.body }, bodies[row.name]?.body ?? '') : null,
					editing === row.name
						? h(MemoryEditForm, {
								row,
								project,
								body: bodies[row.name]?.body ?? '',
								t,
								busy: isBusy(rowBusy(row.name)),
								onSubmit: (fields) => saveEdit(row, fields),
								onCancel: () => setEditing(null),
							})
						: null,
				);
			const trashRow = (row) =>
				h(
					'div',
					{ key: row.name, style: MEMORY_STYLE.row, 'data-dsh-switchman': 'memory-row' },
					h(
						'div',
						{ style: MCP_STYLE.head },
						tick(row),
						h('span', { style: MCP_STYLE.name }, row.name),
						h('span', { style: MCP_STYLE.badge }, `${memoryTypeText(row.type, t)} · ${String(row.forgottenAt ?? '').slice(0, 10)}`),
						row.forgottenReason ? h('span', { style: MCP_STYLE.badge }, row.forgottenReason) : null,
						h('span', { style: MCP_STYLE.fill }),
						h(
							'span',
							{ style: MEMORY_STYLE.actions },
							button(t('memoryBtnRestore'), () => write(api.post('memory/restore', { project, name: row.name }), rowBusy(row.name), t('memoryRestored')), { disabled: locked || isBusy(rowBusy(row.name)) }),
							button(confirming === `purge:${row.name}` ? t('memoryConfirmPurge') : t('memoryBtnPurge'), () => purge(row), { disabled: locked || isBusy(rowBusy(row.name)), armed: confirming === `purge:${row.name}` }),
						),
					),
					h('div', { style: MCP_STYLE.badge }, row.description),
				);
			// What the batch buttons do depends on the view; only the destructive
			// ones (forget, purge) ask for a second click.
			const actions =
				view === 'trash'
					? [
						button(t('memoryBatchRestore'), () => runBatch(restoreStep), { disabled: locked }),
						button(confirming === 'batch:purge' ? t('memoryConfirmBatchPurge') : t('memoryBatchPurge'), () => runBatch(purgeStep, 'batch:purge'), { disabled: locked, armed: confirming === 'batch:purge' }),
					]
					: view === 'filed'
						? [
							button(t('memoryBatchUnfile'), () => runBatch(statusStep('inbox')), { disabled: locked }),
							button(t('memoryBatchUnpin'), () => runBatch(pinStep(false)), { disabled: locked }),
							button(t('memoryBatchPin'), () => runBatch(pinStep(true)), { disabled: locked }),
							button(confirming === 'batch:forget' ? t('memoryConfirmBatchForget') : t('memoryBatchForget'), () => runBatch(forgetStep, 'batch:forget'), { disabled: locked, armed: confirming === 'batch:forget' }),
						]
						: [
							button(t('memoryBatchFile'), () => runBatch(statusStep('filed')), { disabled: locked }),
							button(confirming === 'batch:forget' ? t('memoryConfirmBatchForget') : t('memoryBatchForget'), () => runBatch(forgetStep, 'batch:forget'), { disabled: locked, armed: confirming === 'batch:forget' }),
					];
			/** The batch bar of the current view: select all, the count, the actions. */
			const batchBar = h(
				'div',
				{ style: MEMORY_STYLE.batch, 'data-dsh-switchman': 'memory-batch' },
				h(
					'label',
					{ style: MEMORY_STYLE.pick },
					h('input', {
						type: 'checkbox',
						checked: shown.length > 0 && chosen === shown.length,
						disabled: locked || shown.length === 0,
						style: MEMORY_STYLE.tick,
						onChange: (event) => {
							const on = event.target.checked;
							setSelected(on ? new Set(shown.map((row) => row.name)) : new Set());
						},
					}),
					t(chosen > 0 && chosen === shown.length ? 'memoryClearSelection' : 'memorySelectAll'),
				),
				h('span', { style: MCP_STYLE.badge }, t('memoryBatchSelected', { n: chosen })),
				chosen === 0 ? null : h('span', { style: MEMORY_STYLE.actions }, ...actions),
			);

			return h(
				'section',
				{ id, style: MEMORY_STYLE.manager, 'data-dsh-switchman': 'memory-manager' },
				h('h4', { style: STYLE.subheading }, t('memoryManagerTitle')),
				h('p', { style: STYLE.message }, t('memoryManagerHelp')),
				h(
					'div',
					{ style: MCP_STYLE.head },
					h(
						'label',
						{ style: MEMORY_STYLE.nowrapLabel },
						t('memoryProjectLabel'),
						h(
							'select',
							{
								value: project,
								onChange: (event) => {
									switchProject(event.target.value);
									setNotice(null);
									setConfirming(null);
									setSelected(new Set());
								},
								style: STYLE.control,
								disabled: loadState !== 'ready',
							},
							projects.length === 0 ? h('option', { value: 'global' }, t('memoryProjectGlobal')) : projects.map(projectOption),
						),
					),
					languagePicker,
					pendingAlert,
					h('span', { style: MCP_STYLE.fill }),
					button(t('memoryBtnRefresh'), () => refresh(), { disabled: locked }),
				),
				notice === null ? null : h('p', { role: 'status', style: notice.kind === 'ok' ? STYLE.message : STYLE.messageError, 'data-dsh-switchman': 'memory-notice' }, notice.text),
				loadState === 'failed'
					? h('p', { role: 'alert', style: STYLE.messageError }, loadError)
					: loadState !== 'ready'
						? h('p', { style: STYLE.message }, t('memoryLoading'))
						: h(
								'div',
								{ 'data-dsh-switchman': 'memory-views' },
								h(
									'div',
									{ style: MEMORY_STYLE.tabs },
									h(
									'div',
									{ role: 'group', 'aria-label': t('memoryManagerTitle'), style: MEMORY_STYLE.views },
										...views.map(([key, label]) => button(`${label} (${rowsOf(key).length})`, () => switchView(key), { primary: view === key, pressed: view === key, disabled: locked })),
									),
									button(t('memoryCreateTitle'), () => {
										// The form shows under a live view: leave the recycle bin first.
										if (!creating && view === 'trash') switchView('filed');
										setCreating(!creating);
										setFormError('');
									}, { primary: creating, pressed: creating, disabled: locked }),
								),
								live
									? h('div', { style: MEMORY_STYLE.reason }, h('label', { style: MCP_STYLE.label }, t('memoryReasonLabel')), h('input', { style: { ...STYLE.control, flex: 1, minWidth: 0 }, value: reason, placeholder: t('memoryReasonPlaceholder'), onChange: (event) => setReason(event.target.value) }))
									: null,
								shown.length === 0
									? h('p', { style: MCP_STYLE.badge }, t(view === 'filed' ? 'memoryFiledEmpty' : view === 'inbox' ? 'memoryInboxEmpty' : 'memoryTrashEmpty'))
									: h('div', null, batchBar, ...shown.map(live ? liveRow : trashRow)),
							),
				live && creating
					? h(
							'div',
							{ style: MCP_STYLE.form, 'data-dsh-switchman': 'memory-create' },
							h('h4', { style: STYLE.subheading }, t('memoryCreateTitle')),
							h(
								'label',
								{ style: MEMORY_STYLE.nowrapLabel },
								t('memoryTargetLabel'),
								h(
									'select',
									{ value: target, onChange: (event) => setCreateTarget(event.target.value), style: MCP_STYLE.wide },
									h('option', { value: 'global' }, t('memoryProjectGlobal')),
									targetOptions.length === 0 ? null : h('optgroup', { label: t('memoryTargetProject') }, targetOptions.map((row) => h('option', { key: row.key, value: row.key }, targetLabel(row)))),
								),
							),
							h(
								'div',
								{ style: MCP_STYLE.addRow },
								h('label', { style: MEMORY_STYLE.nameField }, t('memoryNameLabel'), h('input', { style: { ...MCP_STYLE.wide, width: 'auto', ...MCP_STYLE.fill }, value: draft.name, maxLength: 64, placeholder: t('memoryNameHelp'), onChange: (event) => setDraft({ ...draft, name: event.target.value }) })),
								h(
									'label',
									{ style: MEMORY_STYLE.nowrapLabel },
									t('memoryTypeLabel'),
									h('select', { value: draft.type, onChange: (event) => setDraft({ ...draft, type: event.target.value }), style: STYLE.control }, MEMORY_TYPE_ORDER.map((key) => h('option', { key: key, value: key }, memoryTypeText(key, t)))),
								),
							),
							h('label', { style: MEMORY_STYLE.nowrapLabel }, t('memoryDescriptionLabel'), h('input', { style: MCP_STYLE.wide, value: draft.description, maxLength: 200, onChange: (event) => setDraft({ ...draft, description: event.target.value }) })),
							h('label', { style: MEMORY_STYLE.nowrapLabel }, t('memoryBodyLabel'), h('textarea', { style: MCP_STYLE.textarea, value: draft.body, onChange: (event) => setDraft({ ...draft, body: event.target.value }) })),
							formError === '' ? null : h('p', { role: 'alert', style: MCP_STYLE.error }, formError),
							h('div', { style: MEMORY_STYLE.actions }, button(t('memoryBtnCreate'), () => create(), { primary: true, disabled: isBusy('create') || loadState !== 'ready' }), button(t('memoryBtnCancel'), () => cancelCreate())),
						)
					: null,
			);
		}

		function SkillsPanel({ id, labelledBy, active, t }) {
			const [items, setItems] = React.useState([]);
			const [listed, setListed] = React.useState(false);
			const [loadState, setLoadState] = React.useState('idle');
			const [loadError, setLoadError] = React.useState('');
			const [available, setAvailable] = React.useState(true);
			const [reason, setReason] = React.useState('');
			// Names with a write in flight; their buttons wait.
			const [busy, setBusy] = React.useState({});
			const [scan, setScan] = React.useState({ state: 'idle' });
			const [notice, setNotice] = React.useState(null);
			// The row whose details are open, and the row whose edit form is open.
			const [selected, setSelected] = React.useState(null);
			const [editing, setEditing] = React.useState(null);
			// A delete asks for a second click on the same row.
			const [confirming, setConfirming] = React.useState(null);
			const [draft, setDraft] = React.useState({ name: '', description: '', content: '' });
			const [addError, setAddError] = React.useState('');
			const [creating, setCreating] = React.useState(false);
			const alive = React.useRef(true);
			React.useEffect(() => {
				alive.current = true;
				return () => {
					alive.current = false;
				};
			}, []);

			/** Adopt a sheet (the GET and every write answer with one); a row
			 *  whose skill vanished is closed. */
			function accept(sheet) {
				const next = Array.isArray(sheet?.items)
					? sheet.items.filter((item) => item !== null && typeof item === 'object' && typeof item.name === 'string')
					: [];
				const names = new Set(next.map((item) => item.name));
				setItems(next);
				setListed(true);
				setSelected((current) => (current !== null && names.has(current) ? current : null));
				setEditing((current) => (current !== null && names.has(current) ? current : null));
			}
			// Load once, the first time the tab is shown.
			React.useEffect(() => {
				if (!active || loadState !== 'idle') return;
				setLoadState('loading');
				api.get('skills').then((reply) => {
					if (!alive.current) return;
					if (!reply.ok) {
						setLoadError(skillsFailText(reply, t));
						setLoadState('failed');
						return;
					}
					const value = reply.value ?? {};
					setAvailable(value.available !== false);
					setReason(typeof value.reason === 'string' ? value.reason : '');
					accept(value);
					setLoadState('ready');
				}, () => {
					if (alive.current) {
						setLoadError(t('skillsErrNetwork'));
						setLoadState('failed');
					}
				});
			}, [active, loadState]);

			/** One write; the route answers with the fresh sheet. Returns the
			 *  reply, or null when the panel went away meanwhile. */
			async function request(route, body, name) {
				if (name !== undefined) setBusy((previous) => ({ ...previous, [name]: true }));
				// api.post never rejects today; a rejection must not leave a row busy forever.
				const reply = await api.post(route, body).catch(() => ({ ok: false, status: 0 }));
				if (!alive.current) return null;
				if (name !== undefined) setBusy((previous) => withoutKey(previous, name));
				if (reply.ok) accept(reply.value);
				return reply;
			}
			/** Switch a skill; a change the registry has not picked up yet is
			 *  reported, not hidden. */
			async function toggle(item) {
				const reply = await request('skills-toggle', { name: item.name, enabled: !item.enabled }, item.name);
				if (reply === null) return;
				const result = reply.value?.result ?? {};
				setNotice({
					kind: reply.ok && result.enforced !== false ? 'ok' : 'error',
					text: !reply.ok
						? skillsFailText(reply, t)
						: result.enforced === false
							? t(result.reason === 'handwritten' ? 'skillsHandwritten' : 'skillsToggleUnenforced')
							: `${item.name}: ${result.enabled ? t('skillsStateOn') : t('skillsStateOff')}`,
				});
			}
			async function rescan() {
				setScan({ state: 'pending' });
				const reply = await api.get('skills');
				if (!alive.current) return;
				if (reply.ok && Array.isArray(reply.value?.items)) {
					accept(reply.value);
					setScan({ state: 'done', count: reply.value.items.length });
				} else setScan({ state: 'failed', text: skillsFailText(reply, t) });
			}
			/** Create from the bottom form; the new skill joins the list above
			 *  and its details open. */
			async function create() {
				const name = draft.name.trim();
				if (name === '') {
					setAddError(t('skillsErrNameRequired'));
					return;
				}
				setCreating(true);
				const reply = await request('skills-create', { name, description: draft.description.trim(), content: draft.content });
				if (!alive.current) return;
				setCreating(false);
				if (!reply.ok) {
					setAddError(skillsFailText(reply, t));
					return;
				}
				setDraft({ name: '', description: '', content: '' });
				setAddError('');
				setNotice({ kind: 'ok', text: t('skillsNoticeCreated', { name }) });
				setSelected(name);
			}
			/** Edit form submit; answers the error text, or '' when saved. */
			async function saveEdit(item, patch) {
				const reply = await request('skills-update', { name: item.name, ...patch }, item.name);
				if (reply === null) return '';
				if (!reply.ok) return skillsFailText(reply, t);
				setEditing(null);
				setNotice({ kind: 'ok', text: t('skillsNoticeSaved', { name: item.name }) });
				return '';
			}
			function remove(item) {
				if (confirming !== item.name) {
					setConfirming(item.name);
					return;
				}
				setConfirming(null);
				request('skills-delete', { name: item.name }, item.name).then((reply) => {
					if (reply === null) return;
					if (!reply.ok) setNotice({ kind: 'error', text: skillsFailText(reply, t) });
					else setNotice({ kind: 'ok', text: t('skillsNoticeDeleted', { name: item.name }) });
				});
			}

			/** One skill's details under its row: what it does, where it lives,
			 *  who may invoke it, its body, the hints, and the edit form. */
			function details(item) {
				const domId = `${id}-${item.name}`;
				const lockedText = !item.toggleable ? t(item.locked === 'readonly' ? 'skillsLockedReadonly' : 'skillsLockedPlugin') : '';
				return h('div', { style: SKILLS_STYLE.details, 'data-dsh-switchman-skills-details': item.name },
					h('p', { style: STYLE.description }, item.description === '' ? t('skillsNoDescription') : item.description),
					item.whenToUse === '' ? null : h('p', { style: STYLE.rowHelp }, `${t('skillsWhenToUse')}: ${item.whenToUse}`),
					h('div', { style: SKILLS_STYLE.meta },
						h('span', null, `${t('skillsProvider')}: ${item.provider === '' ? '—' : item.provider}`),
						h('span', null, `${t('skillsInvocation')}: ${skillsInvocationText(item, t)}`),
						item.path === '' ? null : h('span', { style: SKILLS_STYLE.mono, title: item.path }, `${t('skillsPath')}: ${item.path}`),
					),
					h('pre', { id: `${domId}-content`, style: SKILLS_STYLE.pre }, item.content === '' ? t('skillsNoContent') : item.content),
					item.builtin ? h('p', { style: STYLE.rowHelp }, t('skillsBuiltinHint')) : null,
					item.shadowed === true ? h('p', { style: STYLE.rowHelp }, t('skillsShadowed')) : null,
					item.handwritten === true ? h('p', { style: STYLE.rowHelp }, t('skillsHandwritten')) : null,
					lockedText === '' ? null : h('p', { style: STYLE.rowHelp }, lockedText),
					editing === item.name
						? h(SkillEditForm, {
								key: `edit:${item.name}`,
								id: `${domId}-edit`,
								item,
								t,
								busy: busy[item.name] === true,
								onSubmit: (patch) => saveEdit(item, patch),
								onCancel: () => setEditing(null),
							})
						: null,
				);
			}
			/** One skill row: the switch, the name (opens the details), the
			 *  origin and built-in badges, the state, and the actions. */
			function row(item) {
				const name = item.name;
				const working = busy[name] === true;
				const domId = `${id}-${name}`;
				const open = selected === name;
				const lockedText = !item.toggleable ? t(item.locked === 'readonly' ? 'skillsLockedReadonly' : 'skillsLockedPlugin') : '';
				return h('div', { key: `row:${name}`, style: STYLE.poolCard, 'data-dsh-switchman-skills-inventory': name },
					h('div', { style: MCP_STYLE.head },
						h('input', {
							id: `${domId}-enabled`,
							type: 'checkbox',
							checked: item.enabled === true,
							disabled: !item.toggleable || working,
							onChange: () => toggle(item),
							style: STYLE.checkbox,
							title: lockedText,
							'aria-label': t('skillsStateLabel', { name }),
						}),
						h('button', {
							type: 'button',
							id: `${domId}-name`,
							style: SKILLS_STYLE.nameButton,
							onClick: () => setSelected(open ? null : name),
							'aria-expanded': open,
							'aria-controls': `${domId}-details`,
						}, name),
						h('span', { style: MCP_STYLE.badge }, t(SKILLS_ORIGIN_KEY[item.origin] ?? 'skillsOriginPlugin')),
						item.builtin === true ? h('span', { style: MCP_STYLE.badge, 'data-dsh-switchman-skills-builtin': name }, t('skillsBuiltinMark')) : null,
						h('span', { style: item.enabled === true ? MCP_STYLE.badge : MCP_STYLE.badgeAlert, 'data-dsh-switchman-skills-state': item.enabled === true ? 'on' : 'off' },
							item.enabled === true ? t('skillsStateOn') : t('skillsStateOff')),
						h('span', { style: MCP_STYLE.fill }),
						mcpButton(MCP_STYLE.icon, working || item.deletable !== true, () => setEditing(open && editing === name ? null : name), t('skillsEdit')),
						mcpButton(MCP_STYLE.icon, working || item.deletable !== true, () => remove(item), confirming === name ? t('skillsConfirmDelete') : t('skillsRemove')),
					),
					open ? h('div', { id: `${domId}-details` }, details(item)) : null,
				);
			}

			if (loadState === 'failed')
				return h('div', { role: 'tabpanel', id, 'aria-labelledby': labelledBy, style: active ? STYLE.panel : STYLE.panelHidden, 'data-dsh-switchman': 'skills' },
					h('p', { role: 'alert', style: STYLE.messageError }, loadError),
				);
			if (loadState !== 'ready')
				return h('div', { role: 'tabpanel', id, 'aria-labelledby': labelledBy, style: active ? STYLE.panel : STYLE.panelHidden, 'data-dsh-switchman': 'skills' },
					h('p', { style: STYLE.progress }, t('skillsLoading')),
				);
			if (!available)
				return h('div', { role: 'tabpanel', id, 'aria-labelledby': labelledBy, style: active ? STYLE.panel : STYLE.panelHidden, 'data-dsh-switchman': 'skills' },
					h('p', { style: STYLE.messageError }, reason === '' ? t('skillsUnavailable') : `${t('skillsUnavailable')} (${reason})`),
				);
			const workingAny = creating || Object.keys(busy).length > 0;
			return h('div', { role: 'tabpanel', id, 'aria-labelledby': labelledBy, style: active ? STYLE.panel : STYLE.panelHidden, 'data-dsh-switchman': 'skills' },
				h('p', { style: STYLE.description }, t('skillsDescription')),
				h('section', { id: `${id}-inventory`, 'aria-labelledby': `${id}-title`, style: MCP_STYLE.inventory, 'data-dsh-switchman': 'skills-inventory' },
					h('div', { style: MCP_STYLE.head },
						h('h3', { id: `${id}-title`, style: STYLE.subheading }, t('skillsInventoryTitle')),
						h('span', { style: MCP_STYLE.fill }),
						scan.state === 'done'
							? h('span', { key: 'scan', role: 'status', style: MCP_STYLE.rescanOk }, t('skillsRescanOk', { count: scan.count }))
							: scan.state === 'failed'
								? h('span', { key: 'scan', role: 'alert', style: MCP_STYLE.rescanError }, scan.text)
								: null,
						mcpButton(MCP_STYLE.secondary, false, rescan,
							h('span', { style: MCP_STYLE.label }, scan.state === 'pending' ? h(HandoverSpinner) : null, scan.state === 'pending' ? t('skillsRescanning') : t('skillsRescan'))),
					),
					h('p', { style: STYLE.description }, t('skillsInventoryHelp')),
					notice === null
						? null
						: h('p', { key: 'notice', role: notice.kind === 'ok' ? 'status' : 'alert', style: notice.kind === 'ok' ? STYLE.message : STYLE.messageError }, notice.text),
					listed && items.length === 0 ? h('p', { key: 'empty', style: STYLE.progress }, t('skillsInventoryEmpty')) : null,
					...items.map(row),
				),
				h('div', { style: STYLE.sectionDivider }),
				h('h3', { id: `${id}-new-title`, style: STYLE.subheading }, t('skillsNewTitle')),
				h('div', { style: MCP_STYLE.form, 'data-dsh-switchman': 'skills-create' },
					mcpFieldRow(`${id}-new-name`, t('skillsFieldName'), t('skillsFieldNameHelp'),
						mcpInput(`${id}-new-name`, draft.name, (value) => setDraft((previous) => ({ ...previous, name: value })))),
					mcpFieldRow(`${id}-new-description`, t('skillsFieldDescription'), '',
						mcpInput(`${id}-new-description`, draft.description, (value) => setDraft((previous) => ({ ...previous, description: value })))),
					mcpFieldRow(`${id}-new-content`, t('skillsFieldContent'), t('skillsFieldContentHelp'),
						mcpArea(`${id}-new-content`, draft.content, (value) => setDraft((previous) => ({ ...previous, content: value })))),
					addError === '' ? null : h('p', { key: 'error', role: 'alert', style: MCP_STYLE.error }, addError),
					h('div', { style: MCP_STYLE.head },
						h('span', { style: MCP_STYLE.fill }),
						mcpButton(MCP_STYLE.primary, workingAny, create, creating ? t('skillsCreating') : t('skillsCreate')),
					),
				),
			);
		}

		/** One settings row: label + help on the left, control + status lines
		 * (current value, suggestion, validation) on the right. */
		function SettingsRow({ id, label, help, control, lines, hidden }) {
			// Rows irrelevant to the selected classifier channel are omitted
			// entirely (React drops null children).
			if (hidden) return null;
			return h(
				'div',
				{ style: STYLE.row },
				h(
					'div',
					null,
					h('label', { htmlFor: id, style: STYLE.rowLabel }, label),
					help === undefined ? null : h('p', { style: STYLE.rowHelp }, help),
				),
				h(
					'div',
					{ style: { minWidth: 0 } },
					control,
					...lines.map((line, index) =>
						h(
							'p',
							{
								key: index,
								role: 'status',
								style: line.invalid ? STYLE.invalid : STYLE.currentValue,
							},
							line.text,
						),
					),
				),
			);
		}

		/** One <option> per candidate, rendered "native (tag)". */
		function languageOptions(t, { withUnset, withCustom }) {
			const options = [];
			if (withUnset)
				options.push(
					h(
						'option',
						{ key: '', value: '' },
						withUnset === 'follow'
							? t('followConversation')
							: t('notSetAsk'),
					),
				);
			for (const language of LANGUAGES)
				options.push(
					h(
						'option',
						{ key: language.value, value: language.value },
						`${language.label} (${language.value})`,
					),
				);
			if (withCustom)
				options.push(
					h('option', { key: CUSTOM, value: CUSTOM }, t('customLanguage')),
				);
			return options;
		}

		/** One dispatch-pool card: title + positioning, select-all/clear, and a
		 * provider-grouped checkbox list of catalog candidates plus this pool's
		 * saved-but-unavailable routes. With `manual` on, the body switches to
		 * a stored-order priority list (move up/down/remove) plus an
		 * add-only checkbox list. */
		function PoolCard({
			t,
			title,
			description,
			rows,
			extras,
			routes,
			efforts,
			manual,
			editable,
			authorized,
			teamsMode,
			onToggle,
			onToggleManual,
			onSetEffort,
			onMove,
			onMoveTop,
			onRemove,
			onSelectAll,
			onClear,
		}) {
			const hasCandidates = rows.length > 0 || extras.length > 0;
			/** Authorization-drift check: this route is not among the subagent
			 *  models DSH authorized for this session (authorized === null =
			 *  unknown, no mark). When enabled === false every explicit route
			 *  is rejected, so all selected routes count as drift. Team mode
			 *  only: plain subagent mode does no explicit route injection, the
			 *  badge would be meaningless. */
			const drift = (route) =>
				teamsMode === true &&
				authorized !== null &&
				(authorized.enabled === false ||
					!authorized.keys.has(routeKey(route)));
			/** ⚠ badge for drifted rows (hover/screen-reader text in
			 *  unauthorizedBadge). */
			const unauthorizedBadge = () =>
				h(
					'span',
					{
						style: STYLE.unauthorizedMark,
						title: t('unauthorizedBadge'),
						'aria-label': t('unauthorizedBadge'),
					},
					'⚠',
				);
			/** Display-name lookup: covers catalog rows and stored off-catalog rows. */
			const nameByKey = new Map(
				[...rows, ...extras]
					.filter((row) => row.header === undefined)
					.map((row) => [
						routeKey(row),
						`${row.providerName} · ${row.modelName}`,
					]),
			);
			/** Effort lookup: a configured entry's key → effort for this pool. */
			const effortByKey = new Map(
				efforts.map((entry) => [routeKey(entry), entry.effort]),
			);
			/** Effort metadata lookup: routeKey → wire reasoning.efforts (default
			 *  when absent). */
			const effortsMetaByKey = new Map(
				[...rows, ...extras]
					.filter(
						(row) =>
							row.header === undefined && Array.isArray(row.reasoning?.efforts),
					)
					.map((row) => [routeKey(row), row.reasoning.efforts]),
			);
			/** Effort dropdown options for one selected model: prefer the real
			 *  efforts from the model's wire metadata; fall back to the EFFORTS
			 *  constant when unavailable; append a stored legacy value missing
			 *  from the list so the controlled select never misaligns. */
			const effortOptions = (route) => {
				const key = routeKey(route);
				const wireEfforts = effortsMetaByKey.get(key);
				const raw =
					wireEfforts !== undefined && wireEfforts.length > 0
						? wireEfforts
						: EFFORTS.map((effort) => ({ id: effort }));
				const seen = new Set(raw.map((entry) => entry.id));
				const current = effortByKey.get(key);
				const pending =
					typeof current === 'string' && current !== '' && !seen.has(current)
						? [{ id: current }]
						: [];
				return [
					{ id: '', name: t('poolEffortFollow') },
					...raw.map((entry) => ({
						id: entry.id,
						name: entry.name ?? entry.id,
					})),
					...pending,
				];
			};
			/** Effort dropdown for one selected model ('' = follow the lane
			 *  default); stop propagation so the outer label's checkbox does not
			 *  toggle. */
			const effortSelect = (route, style) =>
				h(
					'select',
					{
						style: { ...STYLE.effortSelect, ...style },
						title: t('poolEffortHelp'),
						'aria-label': `${t('poolEffortLabel')} · ${route.provider}/${route.model}`,
						disabled: !editable,
						value: effortByKey.get(routeKey(route)) ?? '',
						onClick: (e) => e.stopPropagation(),
						onChange: (e) => {
							onSetEffort(route, e.target.value);
						},
					},
					...effortOptions(route).map((option) =>
						h('option', { value: option.id }, option.name),
					),
				);
			/** Manual-mode "addable" list: unchecked catalog rows only, empty
			 *  group headers dropped. */
			const addableRows = [];
			if (manual) {
				let pendingHeader = null;
				for (const row of rows) {
					if (row.header !== undefined) {
						pendingHeader = row;
						continue;
					}
					if (row.selected) continue;
					if (pendingHeader !== null) {
						addableRows.push(pendingHeader);
						pendingHeader = null;
					}
					addableRows.push(row);
				}
			}
			/** Manual-order switch on the right of the header row. */
			const manualToggle = h(
				'label',
				{ style: STYLE.checkRow, title: t('poolManualHelp') },
				h('input', {
					type: 'checkbox',
					checked: manual,
					disabled: !editable,
					onChange: onToggleManual,
				}),
				h('span', { style: STYLE.checkText }, t('poolManualLabel')),
			);
			if (manual)
				return h(
					'div',
					{ style: STYLE.poolCard },
					h('div', { style: STYLE.poolCardTitle }, title, manualToggle),
					h('p', { style: STYLE.poolCardDesc }, description),
					routes.length > 0
						? h(
								'div',
								{ style: STYLE.poolList },
								h('p', { style: STYLE.groupHeader }, t('poolManualSelected')),
								h(
									'div',
									{ style: STYLE.rankList },
									...routes.map((route, index) =>
										h(
											'div',
											{ key: routeKey(route), style: STYLE.poolRow },
											h('span', { style: STYLE.rankIndex }, String(index + 1)),
											h(
												'span',
												{
													style: STYLE.poolRowLabel,
													title: `${route.provider}/${route.model}`,
												},
												nameByKey.get(routeKey(route)) ??
													`${route.provider} · ${route.model}`,
												drift(route) ? unauthorizedBadge() : null,
											),
											effortSelect(route, STYLE.poolRowEffort),
											h(
												'div',
												{ style: STYLE.poolRowActions },
												h(
													'button',
													{
														type: 'button',
														onClick: () => {
															onMoveTop(index);
														},
														disabled: !editable || index === 0,
														title: t('poolMoveTop'),
														'aria-label': t('poolMoveTop'),
														style: STYLE.iconButton,
													},
													'⤒',
												),
												h(
													'button',
													{
														type: 'button',
														onClick: () => {
															onMove(index, -1);
														},
														disabled: !editable || index === 0,
														title: t('poolMoveUp'),
														'aria-label': t('poolMoveUp'),
														style: STYLE.iconButton,
													},
													'↑',
												),
												h(
													'button',
													{
														type: 'button',
														onClick: () => {
															onMove(index, 1);
														},
														disabled: !editable || index === routes.length - 1,
														title: t('poolMoveDown'),
														'aria-label': t('poolMoveDown'),
														style: STYLE.iconButton,
													},
													'↓',
												),
												h(
													'button',
													{
														type: 'button',
														onClick: () => {
															onRemove(index);
														},
														disabled: !editable,
														title: t('poolRemoveOne'),
														'aria-label': t('poolRemoveOne'),
														style: STYLE.iconButton,
													},
													'✕',
												),
											),
										),
									),
								),
							)
						: h('p', { style: STYLE.poolCardDesc }, t('poolEmpty')),
					addableRows.length > 0
						? h(
								'div',
								{ style: STYLE.poolList },
								h('p', { style: STYLE.groupHeader }, t('poolManualAddable')),
								...addableRows.map((row, index) =>
									row.header !== undefined
										? h(
												'p',
												{ key: `h${index}`, style: STYLE.groupHeader },
												row.header,
											)
										: h(
												'label',
												{
													key: routeKey(row),
													style: STYLE.checkRow,
													title: `${row.provider}/${row.model}`,
												},
												h('input', {
													type: 'checkbox',
													checked: false,
													disabled: !editable,
													onChange: () => {
														onToggle(row);
													},
												}),
												h(
													'span',
													{ style: STYLE.checkText },
													`${row.providerName} · ${row.modelName}`,
												),
											),
								),
							)
						: null,
					h(
						'div',
						{ style: STYLE.poolActions },
						h(
							'button',
							{
								type: 'button',
								onClick: onClear,
								disabled: !editable,
								style: STYLE.linkButton,
							},
							t('poolClear'),
						),
					),
				);
			return h(
				'div',
				{ style: STYLE.poolCard },
				h('div', { style: STYLE.poolCardTitle }, title, manualToggle),
				h('p', { style: STYLE.poolCardDesc }, description),
				h(
					'div',
					{ style: STYLE.poolActions },
					h(
						'button',
						{
							type: 'button',
							onClick: onSelectAll,
							disabled: !editable,
							style: STYLE.linkButton,
						},
						t('poolSelectAll'),
					),
					h(
						'button',
						{
							type: 'button',
							onClick: onClear,
							disabled: !editable,
							style: STYLE.linkButton,
						},
						t('poolClear'),
					),
				),
				hasCandidates
					? h(
							'div',
							{ style: STYLE.poolList },
							...rows.map((row, index) =>
								row.header !== undefined
									? h(
											'p',
											{ key: `h${index}`, style: STYLE.groupHeader },
											row.header,
										)
									: h(
											'label',
											{
												key: routeKey(row),
												style: STYLE.checkRow,
												title: `${row.provider}/${row.model}`,
											},
											h('input', {
												type: 'checkbox',
												checked: row.selected,
												disabled: !editable,
												onChange: () => {
													onToggle(row);
												},
											}),
											h(
												'span',
												{ style: STYLE.checkText },
												`${row.providerName} · ${row.modelName}`,
											),
											...(row.selected ? [effortSelect(row)] : []),
											...(row.selected && drift(row)
												? [unauthorizedBadge()]
												: []),
										),
							),
							extras.length > 0
								? h(
										'p',
										{ key: 'extras', style: STYLE.groupHeader },
										t('catalogUnavailableGroup'),
									)
								: null,
							...extras.map((row) =>
								h(
									'label',
									{
										key: routeKey(row),
										style: STYLE.checkRow,
										title: `${row.provider}/${row.model}`,
									},
									h('input', {
										type: 'checkbox',
										checked: true,
										disabled: !editable,
										onChange: () => {
											onToggle(row);
										},
									}),
									h(
										'span',
										{ style: STYLE.checkText },
										`${row.providerName} · ${row.modelName}`,
									),
									effortSelect(row),
									h(
										'span',
										{ style: STYLE.unavailableMark },
										` · ${t('catalogUnavailable')}`,
									),
									drift(row) ? unauthorizedBadge() : null,
								),
							),
						)
					: h('p', { style: STYLE.poolCardDesc }, t('poolEmpty')),
			);
		}

		/** The dsh-switchman settings page: language preferences, dispatch
		 * pools, capability ranking, and enforcement mode — one staged draft
		 * (revision-fenced) committed through one atomic mutate, following the
		 * shipped settings pages' save/conflict model. Pool and ranking
		 * candidates come from the live model catalog, refreshed whenever the
		 * Host's adapter set changes. */
	function SwitchmanSettingsPage({ t, locale, setUiLocale }) {
		// Re-render on UI-language switches (drives t() and the suggestion).
		React.useSyncExternalStore(
			(fn) => locale.subscribe(fn),
			() => locale.getLocale(),
		);
		// Re-render when the manual interface-locale override changes or a
		// saved override is restored at startup.
		React.useSyncExternalStore(subscribeUiLocale, () => uiLocaleVersion);
		// Hooks above the availability early-returns keep a stable order.
		const headingId = React.useId();
		const uiHeadingId = React.useId();
		const uiSelectId = React.useId();

		/** Live settings snapshot from the Host route: { status, writable,
		 *  values } — mirrors the configForms snapshot shape the page was
		 *  originally written against. */
		const [form, setForm] = React.useState({ status: 'loading', writable: false });
		/** draft: { values } | null — values hold all three fields. */
		const [draft, setDraft] = React.useState(null);
		/** Explicitly switched to the "Custom…" select entry. */
		const [customArmed, setCustomArmed] = React.useState(false);
		const [saving, setSaving] = React.useState(false);
		const [failed, setFailed] = React.useState(false);
		const [failDetail, setFailDetail] = React.useState('');
		const [conflicted, setConflicted] = React.useState(false);
		/** Active settings tab: in-memory only, never persisted (the
		 * Host stores settings, not view state). */
		const [activeTab, setActiveTab] = React.useState(TAB_GROUPS[0].id);
		// A tab requested by the session-header project chip, taken once per
		// request (the version subscription also covers an already-open page).
		const tabRequestVersion = React.useSyncExternalStore(
			subscribePanelTabRequest,
			() => panelTabRequest.version,
		);
		React.useEffect(() => {
			const requested = panelTabRequest.value;
			if (requested === null) return;
			panelTabRequest.value = null;
			setActiveTab(requested);
		}, [tabRequestVersion]);
		// Memories waiting to be filed light the Memory tab's label. The store
		// is module-level and polled while subscribed, so the label knows
		// before the tab's manager ever loaded — and while it is unshown.
		const memoryInboxTotal = React.useSyncExternalStore(subscribeMemoryInbox, memoryInboxSnapshot);
		// Dirty flag of the MCP tab, which owns its own draft (see McpPanel).
		const [mcpDirty, setMcpDirty] = React.useState(false);
		/** Last whitelist sync status from the Host config answer: null when
		 *  both teams switches are off (the Host omits the field), otherwise
		 *  { ok, count, at, error? }. */
		const [whitelistSync, setWhitelistSync] = React.useState(null);

		// Mirror the editable state for async save flows below (setState
		// alone is too late inside stale closures).
		const draftRef = React.useRef(null);
		const instructionEditors = React.useRef({});
		const savingRef = React.useRef(false);
		const saveGeneration = React.useRef(0);
		/** Values this page loaded — the optimistic-concurrency baseline the
		 *  Host route fences writes against. */
		const loadedRef = React.useRef(null);
		/** Unmount guard for the post-save sync-status re-reads. */
		const syncAlive = React.useRef(true);
		React.useEffect(() => () => {
			syncAlive.current = false;
		}, []);

		/** Re-read the config answer for the whitelist sync status line: the
		 *  Host syncs after a successful write, so one immediate and one
		 *  delayed read bracket the async window. */
		const refreshWhitelistSync = React.useCallback(async () => {
			const response = await api.get('config');
			if (!syncAlive.current || !response.ok) return;
			setWhitelistSync(response.value?.whitelistSync ?? null);
		}, []);

		const assignDraft = (next) => {
			draftRef.current = next;
			setDraft(next);
		};

		// Load the settings snapshot from the Host route on mount.
		React.useEffect(() => {
			let alive = true;
			void (async () => {
				const response = await api.get('config');
				if (!alive) return;
				if (response.ok && response.value?.values !== undefined) {
					loadedRef.current = response.value.values;
					setForm({ status: 'ready', writable: true, values: response.value.values });
					// Whitelist sync status travels beside the values (null
					// unless both teams switches are on).
					setWhitelistSync(response.value.whitelistSync ?? null);
				} else setForm({ status: 'error', writable: false });
			})();
			return () => {
				alive = false;
			};
		}, []);

		// Suppress late save settlements after unmount.
		React.useEffect(() => () => {
			saveGeneration.current += 1;
		}, []);

		// Model catalog (Phase 2): loaded once on mount from the Host
		// route (the restricted runtime has no remote service to subscribe
		// to adapter updates); generation-guarded so a stale answer cannot
		// overwrite a newer one.
		const [catalog, setCatalog] = React.useState({
			status: 'idle',
			groups: [],
			failures: 0,
		});
		const catalogGeneration = React.useRef(0);
		const loadCatalog = React.useCallback(async () => {
			const generation = ++catalogGeneration.current;
			setCatalog((previous) => ({ ...previous, status: 'loading' }));
			const response = await api.get('models');
			if (generation !== catalogGeneration.current) return;
			if (response.ok && Array.isArray(response.value?.groups))
				setCatalog({
					status: 'ready',
					groups: response.value.groups,
					failures: response.value.failures?.length ?? 0,
				});
			else setCatalog((previous) => ({ ...previous, status: 'error' }));
		}, []);
		React.useEffect(() => {
			loadCatalog();
		}, [loadCatalog]);
		const catalogIndex = indexCatalog(catalog.groups);

		// DSH-side child-model authorization (which routes this session may
		// name explicitly on subagent/workflow calls): loaded once on mount
		// beside the catalog. null (failed fetch or unreadable service)
		// means unknown — no ⚠ badges, no hint.
		const [authorized, setAuthorized] = React.useState(null);
		React.useEffect(() => {
			let alive = true;
			void (async () => {
				const response = await api.get('authorized');
				if (!alive) return;
				setAuthorized(
					response.ok ? parseAuthorized(response.value) : null,
				);
			})();
			return () => {
				alive = false;
			};
		}, []);

			// Numeric watermark editing: one raw-text overlay per field so
			// partial input ('', '5', leading zeros) is editable without
			// corrupting the draft; parseable integers commit immediately,
			// blanks/invalid text stay local but block saving. Cleared on blur
			// (display falls back to the field's draft value) and whenever the
			// draft itself is cleared.
			const [numText, setNumText] = React.useState({});
			const clearNumText = () => {
				setNumText({});
			};

			const current = readCurrent(form);
			const values = draft === null ? current : draft.values;
			const customActive =
				customArmed ||
				(values.langConversation !== '' &&
					!isCandidate(values.langConversation));
			/** Per-field numeric validity, two layers (both gate saving and
			 *  drive the row hints):
			 *  1. raw text (when present) must be a plain number within the
			 *     schema bounds;
			 *  2. with no overlay, the COMMITTED draft value itself must
			 *     stay in bounds — editNumber commits on format alone, and
			 *     the old text-only check cleared on blur, so an
			 *     out-of-range number (e.g. a ratio below min) sailed past
			 *     the save gate and the Host rejected the whole payload
			 *     with 400 "invalid values payload" (coerceValues min/max).
			 *  The trim and intent rows share the same overlay and gate. */
		const numberInvalid = Object.fromEntries(
			[
				...WM_NUMBER_FIELDS,
				...TRIM_NUMBER_FIELDS,
				...INTENT_NUMBER_FIELDS,
				...MEMORY_NUMBER_FIELDS,
			].map(
					({ field, min, max }) => {
						const raw = numText[field];
						if (raw !== undefined)
							return [
								field,
								!/^\d+(?:\.\d+)?$/.test(raw.trim()) ||
									Number(raw.trim()) < min ||
									Number(raw.trim()) > (max ?? Infinity),
							];
						const committed = values[field];
						return [
							field,
							!(
								typeof committed === 'number' &&
								Number.isFinite(committed) &&
								committed >= min &&
								committed <= (max ?? Infinity)
							),
						];
					},
				),
			);
			/** Ported hard rule (opencode config.ts): strict soft < hard < force. */
			const orderInvalid =
				!(values.wmSoftTokens < values.wmHardTokens) ||
				!(values.wmHardTokens < values.wmForceTokens);
			/** Per-tab dirty flag: a tab reads dirty when ANY of its own
			 * fields differs from the loaded baseline (the draft is one
			 * object shared by all tabs, so the projection is what makes
			 * the check tab-local). Drives the unsaved dot and each
			 * tab's Save button. */
			const tabDirty = Object.fromEntries(
				TAB_GROUPS.map(({ id, fields }) => [
					id,
					id === 'mcp' ? mcpDirty : canonical(current, fields) !== canonical(values, fields),
				]),
			);
			const activeTabDirty = tabDirty[activeTab];
			// Any tab's unsaved changes light the sidebar entry dot; this
			// page instance reports under its own token.
			const dirtyToken = React.useState(nextPanelDirtyToken)[0];
			usePublishPanelDirty(dirtyToken, Object.values(tabDirty).some(Boolean));
			/** Per-tab validity. The draft is one object shared by all tabs, but
			 * an invalid field is never written to the wire (save() ships its
			 * last saved value instead), so a problem only blocks the Save
			 * button of the tab that owns it. */
			const tabInvalid = Object.fromEntries(
				TAB_GROUPS.map(({ id, fields }) => [
					id,
					fields.some((key) => numberInvalid[key]) ||
						(id === 'general' &&
							values.langScope === 'global' &&
							customActive &&
							values.langConversation.trim() === '') ||
						(id === 'watermark' && orderInvalid),
				]),
			);
			const activeTabInvalid = tabInvalid[activeTab];
			const discardable = activeTabDirty || failed || conflicted;
			const available = form.status === 'ready';
			const editable = available && form.writable && !saving;

			/** Begin or extend the draft with one field write. */
			function edit(field, value) {
				if (!editable) return;
				let next = draftRef.current;
				if (next === null)
					next = { values: current };
				assignDraft({
					...next,
					values: { ...next.values, [field]: value },
				});
				setFailed(false);
			}

			function insertInstructionMarkup(field, prefix, suffix = '') {
				const area = instructionEditors.current[field];
				if (!editable || !area) return;
				const start = area.selectionStart;
				const end = area.selectionEnd;
				const text = area.value;
				edit(field, text.slice(0, start) + prefix + text.slice(start, end) + suffix + text.slice(end));
				requestAnimationFrame(() => {
					area.focus();
					area.setSelectionRange(start + prefix.length, end + prefix.length);
				});
			}

			function instructionEditor(field, labelKey) {
				const id = `${headingId}-instruction-${field}`;
				const commands = [
					['instructionsBold', 'B', '**', '**'],
					['instructionsItalic', 'I', '*', '*'],
					['instructionsHeading', 'H', '## ', ''],
					['instructionsList', '•', '- ', ''],
				];
				return h('div', { key: field, style: { display: 'grid', gap: '6px', marginTop: '16px' } },
					h('label', { htmlFor: id, style: STYLE.subheading }, t(labelKey)),
					h('div', { role: 'group', 'aria-label': t(labelKey), style: { display: 'flex', gap: '5px' } },
						...commands.map(([key, text, prefix, suffix]) => h('button', {
							key, type: 'button', title: t(key), 'aria-label': t(key), disabled: !editable,
							onMouseDown: (event) => event.preventDefault(),
							onClick: () => insertInstructionMarkup(field, prefix, suffix),
							style: { ...STYLE.iconButton, ...(!editable ? STYLE.buttonDisabled : null) },
						}, text)),
					),
					h('textarea', {
						id, ref: (node) => { instructionEditors.current[field] = node; },
						value: values[field], disabled: !editable, spellCheck: false,
						onChange: (event) => edit(field, event.target.value),
						style: { ...MCP_STYLE.textarea, width: '100%', minHeight: '140px', boxSizing: 'border-box', fontFamily: 'monospace' },
					}),
				);
			}

			/** Number-input onChange: stage the raw text, commit only plain
			 * numbers (integers or decimal fractions — the draft always holds
			 * parseable values). */
			function editNumber(field, raw) {
				setNumText((previous) => ({ ...previous, [field]: raw }));
				const trimmed = raw.trim();
				if (/^\d+(?:\.\d+)?$/.test(trimmed)) edit(field, Number(trimmed));
			}

			/** Number-input onBlur: drop the overlay so the display falls back
			 * to the (last committed or accepted) numeric value. */
			const blurNumber = (field) => () => {
				setNumText((previous) => {
					if (previous[field] === undefined) return previous;
					const next = { ...previous };
					delete next[field];
					return next;
				});
			};

			/** Conversation select: a candidate/'' write disarms custom mode. */
			function selectConversation(value) {
				if (value === CUSTOM) {
					setCustomArmed(true);
					edit('langConversation', '');
				} else {
					setCustomArmed(false);
					edit('langConversation', value);
				}
			}

			/** Toggle one route in one dispatch pool (checkbox rows). */
			function togglePool(field, meta) {
				const pool = values[field];
				const key = routeKey(meta);
				const existed = pool.some((route) => routeKey(route) === key);
				edit(
					field,
					existed
						? pool.filter((route) => routeKey(route) !== key)
						: [...pool, { provider: meta.provider, model: meta.model }],
				);
				// Unchecking a route also drops its pinned effort entry
				if (existed) {
					const { effortsField } = POOL_FIELDS.find(
						(spec) => spec.field === field,
					);
					edit(
						effortsField,
						values[effortsField].filter((entry) => routeKey(entry) !== key),
					);
				}
			}

			/** Select every listed candidate (catalog + saved extras) in one
			 * pool, or clear it. */
			function setAllPool(field, select) {
				if (!select) {
					edit(field, []);
					// Clearing a pool also clears its pinned effort entries
					const { effortsField } = POOL_FIELDS.find(
						(spec) => spec.field === field,
					);
					edit(effortsField, []);
					return;
				}
				const extras = values[field]
					.filter((route) => !catalogIndex.has(routeKey(route)))
					.map((route) => ({ provider: route.provider, model: route.model }));
				const clean = (meta) => ({ provider: meta.provider, model: meta.model });
				edit(field, [...[...catalogIndex.values()].map(clean), ...extras]);
			}

			/** Manual order: swap the route at index with its neighbor
			 *  (boundary-guarded). */
			function movePoolRoute(field, index, delta) {
				const pool = values[field];
				const target = index + delta;
				if (target < 0 || target >= pool.length) return;
				const next = [...pool];
				[next[index], next[target]] = [next[target], next[index]];
				edit(field, next.map((route) => ({
					provider: route.provider,
					model: route.model,
				})));
			}

			/** Manual order: move the route at index to the head of the
			 *  pool in one step (boundary-guarded: a no-op when already first). */
			function movePoolRouteToTop(field, index) {
				const pool = values[field];
				if (index <= 0 || index >= pool.length) return;
				const next = [pool[index], ...pool.slice(0, index), ...pool.slice(index + 1)];
				edit(field, next.map((route) => ({
					provider: route.provider,
					model: route.model,
				})));
			}

			/** Manual order: remove the route at index. */
			function removePoolRoute(field, index) {
				const next = [...values[field]];
				const [removed] = next.splice(index, 1);
				edit(field, next.map((route) => ({
					provider: route.provider,
					model: route.model,
				})));
				// Drop the route's pinned effort entry alongside
				const { effortsField } = POOL_FIELDS.find(
					(spec) => spec.field === field,
				);
				edit(
					effortsField,
					values[effortsField].filter(
						(entry) => routeKey(entry) !== routeKey(removed),
					),
				);
			}

			/** Set/clear a route's pinned effort entry in a pool (effort '' =
			 *  remove the entry). */
			function setPoolEffort(effortsField, meta, effort) {
				const key = routeKey(meta);
				const rest = values[effortsField].filter(
					(entry) => routeKey(entry) !== key,
				);
				edit(
					effortsField,
					effort === ''
						? rest
						: [
								...rest,
								{
									provider: meta.provider,
									model: meta.model,
									effort,
								},
							],
				);
			}

			/** Apply one edit to the rank display list and persist the whole
			 * displayed order as modelRank (a WYSIWYG edit materializes the
			 * unranked tail's catalog order too — same ordering either way). */
			function editRank(mutate) {
				const display = rankDisplay(values, catalogIndex);
				mutate(display);
				edit('modelRank', rankValue(display));
			}

			/** Move the entry at `index` by `delta` rows (bounds-guarded). */
			function moveRank(index, delta) {
				editRank((display) => {
					const target = index + delta;
					if (target < 0 || target >= display.length) return;
					[display[index], display[target]] = [display[target], display[index]];
				});
			}

			/** Anchor (or clear, '') the tier of the entry at `index`. */
			function setRankTier(index, tier) {
				editRank((display) => {
					display[index] =
						tier === ''
							? { provider: display[index].provider, model: display[index].model }
							: { ...display[index], tier };
				});
			}

			/** Drop the entry at `index` from the ranking (a pool-selected
			 * model returns to the unranked tail). */
			function removeRank(index) {
				editRank((display) => {
					display.splice(index, 1);
				});
			}

		async function save() {
			// Defense in depth: the save button already gates on the active
			// tab's validity; re-check here so any other call path cannot
			// ship an out-of-range draft to the Host's 400. The check is
			// tab-local on purpose: an unfinished number in another tab
			// must not silently swallow this tab's Save click.
			if (
				form.status !== 'ready' ||
				!form.writable ||
				savingRef.current ||
				tabInvalid[activeTab]
			)
				return;
			const desired = {
				langScope: values.langScope,
				langConversation: values.langConversation.trim(),
				langComments: values.langComments,
				langDocs: values.langDocs,
				instructionBeforeSystem: values.instructionBeforeSystem,
				instructionAfterSystem: values.instructionAfterSystem,
				instructionBeforeUser: values.instructionBeforeUser,
				uiLocale: values.uiLocale,
				...Object.fromEntries(
					POOL_FIELDS.map(({ field }) => [
						field,
						// Mirror the Host coerce (cleanRoute): trim both keys and
						// drop half-edited rows before shipping.
						values[field]
							.map((route) => ({
								provider: String(route.provider ?? '').trim(),
								model: String(route.model ?? '').trim(),
							}))
							.filter((route) => route.provider !== '' && route.model !== ''),
					]),
				),
				...Object.fromEntries(
					POOL_FIELDS.map(({ manualField }) => [
						manualField,
						values[manualField],
					]),
				),
				...Object.fromEntries(
					POOL_FIELDS.map(({ effortsField }) => [
						effortsField,
						// Mirror the Host coerce (cleanEffortEntry): all three keys
						// must be non-empty after trim, or the entry is dropped.
						values[effortsField]
							.map((entry) => ({
								provider: String(entry.provider ?? '').trim(),
								model: String(entry.model ?? '').trim(),
								effort: String(entry.effort ?? '').trim(),
							}))
							.filter(
								(entry) =>
									entry.provider !== '' && entry.model !== '' && entry.effort !== '',
							),
					]),
				),
				modelRank: rankValue(values.modelRank),
				dispatchEnforce: values.dispatchEnforce,
				...Object.fromEntries(
					WM_NUMBER_FIELDS.map(({ field }) => [field, values[field]]),
				),
				wmDenyMode: values.wmDenyMode,
				wmNoFoldTiers: values.wmNoFoldTiers,
				wmAutoHandover: values.wmAutoHandover,
				wmSubagentCap: values.wmSubagentCap,
				wmDynamicEnabled: values.wmDynamicEnabled,
				wmCacheAdaptive: values.wmCacheAdaptive,
				wmHandoffSplit: values.wmHandoffSplit,
				costProfileEnabled: values.costProfileEnabled,
				trimMode: values.trimMode,
				trimEnabled: values.trimEnabled,
				trimLadderEnabled: values.trimLadderEnabled,
				trimBudgetEnabled: values.trimBudgetEnabled,
				trimProtectTaskIntent: values.trimProtectTaskIntent,
				trimCriticalRelief: values.trimCriticalRelief,
				trimVerboseLog: values.trimVerboseLog,
				surfaceFold: values.surfaceFold,
				trimSideModel: {
					provider: values.trimSideModel.provider,
					model: values.trimSideModel.model,
					...(values.trimSideModel.effort ? { effort: values.trimSideModel.effort } : {}),
				},
				trimFoldFallbackModel: {
					provider: values.trimFoldFallbackModel.provider,
					model: values.trimFoldFallbackModel.model,
					...(values.trimFoldFallbackModel.effort ? { effort: values.trimFoldFallbackModel.effort } : {}),
				},
			trimStateDir: values.trimStateDir,
			...Object.fromEntries(
				TRIM_NUMBER_FIELDS.map(({ field }) => [field, values[field]]),
			),
			...Object.fromEntries(
				MEMORY_NUMBER_FIELDS.map(({ field }) => [field, values[field]]),
			),
			teamsMode: values.teamsMode,
			syncWhitelist: values.syncWhitelist,
			// Intent recognition (design: intent-routing.md §2): route
				// Route objects materialize {provider, model[, effort]} as configured;
				// the classifier route remains effort-free. Candidate effort/note are
				// always sent (blank string = unset; Host coerces per schema).
				intentEnabled: values.intentEnabled,
				intentClassifierRoute: {
					provider: values.intentClassifierRoute.provider,
					model: values.intentClassifierRoute.model,
				},
				intentClassifierEffort: values.intentClassifierEffort,
				intentClassifierKind: values.intentClassifierKind,
				intentClassifierEndpoint: values.intentClassifierEndpoint,
				intentClassifierSystemoneModel: values.intentClassifierSystemoneModel,
				// Full row shape (id/preset/enabled included) through the SAME
				// sanitizer readCurrent uses — desired must stay structurally
				// identical to current (toggle/preset persistence + clean
				// dirty-check). Identified rows without a model survive
				// (presets awaiting configuration, half-edited custom rows);
				// only anonymous empty junk is dropped.
				intentCandidates: values.intentCandidates
					.map(sanitizeIntentCandidate)
					.filter((entry) => entry !== null),
				...Object.fromEntries(
					INTENT_NUMBER_FIELDS.map(({ field }) => [field, values[field]]),
				),
				intentFallbackRoute: {
					provider: values.intentFallbackRoute.provider,
					model: values.intentFallbackRoute.model,
					...(values.intentFallbackRoute.effort ? { effort: values.intentFallbackRoute.effort } : {}),
				},
				constraintsEnabled: values.constraintsEnabled,
				skillRegistryDir: values.skillRegistryDir,
				poolFeedbackEnabled: values.poolFeedbackEnabled,
				dispatchStatsEnabled: values.dispatchStatsEnabled,
				poolDifferentiationEnabled: values.poolDifferentiationEnabled,
				// editFeedbackEnabled is a Host-required boolean (BOOLEAN_FIELDS):
				// omitting it made coerceValues reject the WHOLE payload with
			// 400 "invalid values payload" on every save.
			editFeedbackEnabled: values.editFeedbackEnabled,
			memoryEnabled: values.memoryEnabled,
			memoryAgentWrite: values.memoryAgentWrite,
			projectFoldersEnabled: values.projectFoldersEnabled,
		};
			// Per-tab save (scope B): only the ACTIVE tab's fields are written;
			// every other field in the payload is the Host's own snapshot, so
			// drafts parked in other tabs are neither shipped nor lost. The
			// optimistic-concurrency fence still covers the whole object. An
			// invalid tab is never the active one here (its Save button is
			// disabled), so nothing below can ship a broken draft.
			const savedTab = TAB_BY_ID[activeTab];
			if (canonical(current, savedTab.fields) === canonical(desired, savedTab.fields)) {
				// Whitespace-only differences in this tab: nothing to write.
				// Rebase the tab onto the baseline, keep other tabs' drafts.
				if (draftRef.current !== null) rebaseTab(activeTab, current);
				return;
			}
			const generation = ++saveGeneration.current;
			savingRef.current = true;
			setSaving(true);
			setFailed(false);
			setFailDetail('');
			setConflicted(false);
			let response;
			try {
				const payload = { ...loadedRef.current };
				for (const key of savedTab.fields) payload[key] = desired[key];
				response = await api.post('config', {
					expected: loadedRef.current,
					values: payload,
				});
			} catch {
				response = { ok: false, status: 0 };
			}
			if (generation !== saveGeneration.current) return;
			savingRef.current = false;
			setSaving(false);
			if (response.ok) {
				loadedRef.current = response.value.values;
				setForm({
					status: 'ready',
					writable: true,
					values: response.value.values,
				});
				// The write triggers the whitelist sync Host-side; the answer
				// may already carry fresh status, and the delayed re-read
				// covers the async tail.
				if (response.value?.whitelistSync !== undefined)
					setWhitelistSync(response.value.whitelistSync);
				if (desired.syncWhitelist === true) {
					void refreshWhitelistSync();
					setTimeout(() => {
						void refreshWhitelistSync();
					}, 2000);
				}
				// Saved. Other tabs may still hold unsaved drafts: rebase this tab
				// onto the fresh baseline instead of dropping the whole draft.
				// A single-tab edit behaves exactly like the old whole-page save.
				const fresh = readCurrent({ values: response.value.values });
				// `tabDirty` uses canonical equality, which cannot see a
				// half-edited row on another tab (it canonicalises away to the
				// baseline), so the draft object itself decides: closing it
				// would silently drop that typing.
				if (draftRef.current !== null) {
					rebaseTab(activeTab, fresh);
				} else {
					assignDraft(null);
					setCustomArmed(false);
					clearNumText();
				}
				return;
			}
			if (response.status === 409) {
				// Settings changed outside this page (e.g. the language
				// capture): adopt the fresh values, keep the draft, flag.
				setConflicted(true);
				if (response.value?.values !== undefined) {
					loadedRef.current = response.value.values;
					setForm({
						status: 'ready',
						writable: true,
						values: response.value.values,
					});
				}
				return;
			}
			// Surface the Host's rejection reason (4xx/5xx bodies carry
			// {error}); transport-level failures (status 0) keep the
			// generic text only.
			setFailDetail(
				response.value !== null && typeof response.value === 'object'
					? String(response.value.error ?? '')
					: '',
			);
			setFailed(true);
		}

			/** Put one tab back onto `base` values while keeping every other
			 * tab's draft. The draft is one shared object, so this writes the
			 * tab's fields from `base` and leaves the rest untouched; when no
			 * tab is dirty any more the draft closes entirely. Custom-language
			 * arming and half-typed numbers are cleared only for the fields the
			 * tab owns. */
			function rebaseTab(tabId, base) {
				const { fields } = TAB_BY_ID[tabId];
				const next = draftRef.current === null ? { ...base } : { ...draftRef.current.values };
				for (const key of fields) next[key] = base[key];
				if (canonical(next) === canonical(base)) {
					assignDraft(null);
					setCustomArmed(false);
					clearNumText();
					return;
				}
				assignDraft(next);
				if (tabId === 'general') setCustomArmed(false);
				setNumText((prev) => {
					const rest = { ...prev };
					for (const key of fields) delete rest[key];
					return rest;
				});
				}

			/** Roving tabindex for the tab list (WAI-ARIA tabs pattern):
			 * Left/Right move focus, Home/End jump to the ends, and the
			 * focused tab becomes active (automatic activation). */
			const onTabKeyDown = (event) => {
				const index = TAB_GROUPS.findIndex(({ id }) => id === activeTab);
				let next = -1;
				if (event.key === 'ArrowRight') next = (index + 1) % TAB_GROUPS.length;
				else if (event.key === 'ArrowLeft') next = (index - 1 + TAB_GROUPS.length) % TAB_GROUPS.length;
				else if (event.key === 'Home') next = 0;
				else if (event.key === 'End') next = TAB_GROUPS.length - 1;
				if (next < 0) return;
				event.preventDefault();
				const id = TAB_GROUPS[next].id;
				setActiveTab(id);
				document.getElementById(`${headingId}-tab-${id}`)?.focus();
				};

			/** Discard only the ACTIVE tab's changes and keep every other
			 * tab's draft. After a 409 conflict the draft is dropped as a
			 * whole, as before: the conflict copy tells the user that every
			 * tab's unsaved changes go. A plain failure (400 / 500 / network)
			 * leaves the baseline untouched, so the other tabs keep theirs. */
			function discard() {
				if (savingRef.current) return;
				if (conflicted) {
					assignDraft(null);
					setCustomArmed(false);
					clearNumText();
				} else {
					rebaseTab(activeTab, current);
				}
				setFailed(false);
				setFailDetail('');
				setConflicted(false);
			}

			if (form.status === 'loading')
				return h(
					'p',
					{ style: STYLE.message, role: 'status' },
					t('formLoading'),
				);
			if (!available)
				return h(
					'p',
					{ style: STYLE.message, role: 'status' },
					t('formUnavailable'),
				);

			const conversationId = `${headingId}-conversation`;
			const commentsId = `${headingId}-comments`;
			const docsId = `${headingId}-docs`;
			const scopeId = `${headingId}-scope`;
			/** Project scope moves the three slots into per-project files. */
			const langLocked = values.langScope === 'project';
			const suggestion = suggestFromUiLocale(locale.getLocale().active);

			/** Status lines under one row's control. */
			const linesFor = (field) => {
				const lines = [];
				if (field === 'langConversation' && tabInvalid.general)
					lines.push({ text: t('customLanguageRequired'), invalid: true });
				lines.push(
					current[field] === ''
						? {
								text:
									field === 'langConversation'
										? t('currentValueUnset')
										: t('currentValue', {
												value: t('followConversation'),
											}),
								invalid: false,
							}
						: {
								text: t('currentValue', {
									value: formatLanguage(current[field]),
								}),
								invalid: false,
							},
				);
				if (field === 'langConversation' && current.langConversation === '')
					lines.push({
						text: t('suggestedValue', {
							value: formatLanguage(suggestion),
						}),
						invalid: false,
					});
				return lines;
			};

			/** Shared select props (disabled while saving / read-only / locked). */
			const selectProps = (id, value, onChange, locked = false) => ({
				id,
				value,
				onChange: (event) => onChange(event.target.value),
				disabled: !editable || locked,
				style: STYLE.control,
			});

			const conversationControl = h(
				'div',
				{ style: { display: 'grid', gap: '6px', minWidth: 0 } },
				h(
					'select',
					selectProps(
						conversationId,
						customActive
							? CUSTOM
							: values.langConversation,
						selectConversation,
						langLocked,
					),
					...languageOptions(t, { withUnset: 'ask', withCustom: true }),
				),
				customActive
					? h('input', {
							type: 'text',
							value: values.langConversation,
							onChange: (event) =>
								edit('langConversation', event.target.value),
							placeholder: t('customLanguagePlaceholder'),
							maxLength: LANG_MAX,
							disabled: !editable || langLocked,
							'aria-label': t('customLanguage'),
							style: STYLE.control,
						})
					: null,
			);

			const saveDisabled =
				!form.writable || saving || conflicted || activeTabInvalid || !activeTabDirty;

			// ---- dispatch section derived state ----
			const dispatchId = `${headingId}-dispatch`;
			const rankId = `${headingId}-rank`;
			const enforceId = `${headingId}-enforce`;
			const poolsSet = POOL_FIELDS.filter(
				({ field }) => values[field].length > 0,
			).length;
			const enforceLabelKey = {
				off: 'enforceOff',
				advice: 'enforceAdvice',
				enforce: 'enforceEnforce',
			};
			const enforceHelpKey = {
				off: 'enforceHelpOff',
				advice: 'enforceHelpAdvice',
				enforce: 'enforceHelpEnforce',
			};
			const display = rankDisplay(values, catalogIndex);
			// Teams mode (draft value, consistent with the rest of the page):
			// gates the ⚠ authorization badges/hint — plain subagent dispatch
			// names no explicit routes, so drift marks would be noise.
			const teamsMode = values.teamsMode === true;
			/** Authorization drift exists when at least one selected pool
			 *  route is outside the DSH-authorized child models (or the
			 *  whitelist is readable and explicit selection is disabled
			 *  while any pool is configured) — drives the section hint.
			 *  Teams mode only (see above). */
			const anyUnauthorized =
				teamsMode &&
				authorized !== null &&
				(authorized.enabled === false
					? poolsSet > 0
					: POOL_FIELDS.some(({ field }) =>
							values[field].some(
								(route) => !authorized.keys.has(routeKey(route)),
							),
						));

			// ---- watermark section derived state ----
			const wmId = `${headingId}-wm`;
			// ---- teams section ids ----
			const teamsId = `${headingId}-teams`;
			// ---- intent section id ----
			const intentId = `${headingId}-intent`;
			// ---- constraints section id (guide §4.1/§4.2) ----
			const constraintsId = `${headingId}-constraints`;
			// ---- trim section id ----
			const trimId = `${headingId}-trim`;

			/** One watermark number input: raw-text overlay over the draft
			 * value (0 renders as the placeholder for the follow-force row),
			 * red border while the raw text fails its minimum. */
			const wmNumberControl = (spec, placeholder) => {
				const { field } = spec;
				const shown =
					numText[field] ??
					(values[field] === 0 && placeholder !== undefined
						? ''
						: String(values[field]));
				return h('input', {
					type: 'text',
					inputMode: 'numeric',
					id: `${wmId}-${field}`,
					value: shown,
					placeholder,
					onChange: (event) => {
						editNumber(field, event.target.value);
					},
					onBlur: blurNumber(field),
					disabled: !editable,
					'aria-label': t(WM_ROW_KEYS[field].label),
					style: numberInvalid[field]
						? {
								...STYLE.control,
								borderColor: 'var(--dsw-alias-state-error-primary)',
								color: 'var(--dsw-alias-state-error-primary)',
							}
						: STYLE.control,
				});
			};

			/** Shared invalid-number hint: a finite max gets the range text. */
			const numberInvalidText = (spec) =>
				spec.max !== undefined && Number.isFinite(spec.max)
					? t('wmNumberInvalidMax', { min: spec.min, max: spec.max })
					: t('wmNumberInvalid', { min: spec.min });
			/** Status lines under one number row: bounds + order hints. */
			const wmNumberLines = (spec) => {
				const lines = [];
				if (numberInvalid[spec.field])
					lines.push({
						text: numberInvalidText(spec),
						invalid: true,
					});
				if (orderInvalid && WM_ORDER_FIELDS.includes(spec.field))
					lines.push({ text: t('wmOrderInvalid'), invalid: true });
				return lines;
			};

			// ---- intent section controls ----
			/** One intent number input: the watermark rows' raw-text overlay
			 * pattern under the intent section id (invalid text shows the
			 * shared minimum hint and blocks that tab's Save via `tabInvalid`). */
			const intentNumberControl = (spec) => {
				const { field } = spec;
				const shown = numText[field] ?? String(values[field]);
				return h('input', {
					type: 'text',
					inputMode: 'numeric',
					id: `${intentId}-${field}`,
					value: shown,
					onChange: (event) => {
						editNumber(field, event.target.value);
					},
					onBlur: blurNumber(field),
					disabled: !editable,
					'aria-label': t(INTENT_ROW_KEYS[field].label),
					style: numberInvalid[field]
						? {
								...STYLE.control,
								borderColor: 'var(--dsw-alias-state-error-primary)',
								color: 'var(--dsw-alias-state-error-primary)',
							}
						: STYLE.control,
				});
			};

			/** Status lines under one intent number row: bounds hint. */
			const intentNumberLines = (spec) =>
				numberInvalid[spec.field]
					? [{ text: numberInvalidText(spec), invalid: true }]
					: [];
			/** One trim number input: the watermark rows' raw-text overlay
			 * pattern under the trim section id (invalid text shows the
			 * shared minimum hint and blocks that tab's Save via `tabInvalid`). */
			const trimNumberControl = (spec) => {
				const { field } = spec;
				const shown = numText[field] ?? String(values[field]);
				return h('input', {
					type: 'text',
					inputMode: 'numeric',
					id: `${trimId}-${field}`,
					value: shown,
					onChange: (event) => {
						editNumber(field, event.target.value);
					},
					onBlur: blurNumber(field),
					disabled: !editable,
					'aria-label': t(TRIM_ROW_KEYS[field].label),
					style: numberInvalid[field]
						? {
								...STYLE.control,
								borderColor: 'var(--dsw-alias-state-error-primary)',
								color: 'var(--dsw-alias-state-error-primary)',
							}
						: STYLE.control,
				});
			};

		/** Status lines under one trim number row: bounds hint. */
		const trimNumberLines = (spec) =>
			numberInvalid[spec.field]
				? [{ text: numberInvalidText(spec), invalid: true }]
				: [];

		/** Memory number rows share the number overlay and the validity
		 *  gate (numberInvalid) with the trim and intent rows; only the
		 *  DOM id prefix and the aria label differ. */
		const memoryId = `${headingId}-memory`;
		const memoryNumberControl = (spec) =>
			h('input', {
				type: 'text',
				inputMode: 'numeric',
				id: `${memoryId}-${spec.field}`,
				value: numText[spec.field] ?? String(values[spec.field]),
				onChange: (event) => {
					editNumber(spec.field, event.target.value);
				},
				onBlur: blurNumber(spec.field),
				disabled: !editable,
				'aria-label': t(MEMORY_ROW_KEYS[spec.field].label),
				style: numberInvalid[spec.field]
					? {
							...STYLE.control,
							borderColor: 'var(--dsw-alias-state-error-primary)',
							color: 'var(--dsw-alias-state-error-primary)',
						}
					: STYLE.control,
			});
		const memoryNumberLines = (spec) =>
			numberInvalid[spec.field]
				? [{ text: numberInvalidText(spec), invalid: true }]
				: [];

		/** Intent option sets fed by the DSH model catalog (the same
		 *  source the shipped model-selection page uses). A stored
			 *  provider/model that left the catalog stays selectable so a
			 *  controlled select never misaligns. */
			const intentProviders = () => [
				...new Set(
					[...catalogIndex.values()].map((meta) => meta.provider),
				),
			].sort();
			const intentProviderName = (provider) => {
				for (const meta of catalogIndex.values())
					if (meta.provider === provider)
						return meta.providerName ?? provider;
				return provider;
			};
			const intentModelsFor = (provider) =>
				[...catalogIndex.values()].filter(
					(meta) => meta.provider === provider,
				);
			const intentProviderOptions = (current) => {
				const providers = intentProviders();
				if (current !== '' && !providers.includes(current))
					providers.push(current);
				return [
					h('option', { value: '' }, t('intentRouteUnset')),
					...providers.map((provider) =>
						h(
							'option',
							{ key: provider, value: provider },
							intentProviderName(provider),
						),
					),
				];
			};
			const intentModelOptions = (provider, current) => {
				const metas = intentModelsFor(provider);
				return [
					h('option', { value: '' }, t('intentRouteUnset')),
					...metas.map((meta) =>
						h(
							'option',
							{ key: meta.model, value: meta.model },
							meta.modelName ?? meta.model,
						),
					),
					provider !== '' &&
					current !== '' &&
					!metas.some((meta) => meta.model === current)
						? h('option', { value: current }, current)
						: null,
				];
			};
			/** One {provider, model} intent route editor as two linked
			 *  selects; switching providers drops a model the new provider
			 *  does not offer. An untyped route stays the frozen
			 *  empty-route default. */
			const intentRouteControl = (field, label) => {
				const route = values[field];
				return h(
					'div',
					{ style: { display: 'flex', gap: '6px', minWidth: 0 } },
					h(
						'select',
						{
							...selectProps(
								`${intentId}-${field}-provider`,
								route.provider,
								(next) => {
									const kept = intentModelsFor(next).some(
										(meta) => meta.model === route.model,
									);
									edit(field, {
									provider: next,
									model: kept ? route.model : '',
									effort: '',
								});
								},
							),
							'aria-label': `${label} · provider`,
						},
						...intentProviderOptions(route.provider),
					),
					h(
						'select',
						{
							...selectProps(
								`${intentId}-${field}-model`,
								route.model,
								(next) => {
									edit(field, { ...route, model: next, effort: '' });
								},
							),
							disabled: !editable || route.provider === '',
							'aria-label': `${label} · model`,
						},
						...intentModelOptions(route.provider, route.model),
					),
					field === 'intentFallbackRoute' && route.provider !== '' && route.model !== ''
						? intentEffortSelect(
							`${intentId}-${field}-effort`,
							route,
							route.effort ?? '',
							(next) => edit(field, { ...route, effort: next }),
							`${label} · effort`,
							t('intentEffortFollow'),
						)
						: null,
				);
			};
			/** Trim route rows reuse the intent route picker machinery — the
			 *  provider/model option lists are session-wide, only the ids and
			 *  bound field differ. The summarizer row leads with a "follow
			 *  session model" sentinel standing for the empty route; the
			 *  fallback row keeps a plain unset option (empty = no fallback). */
			const TRIM_ROUTE_FOLLOW = '\0follow';
			const trimProviderOptions = (followMode, current) => [
				...(followMode
					? [h('option', { key: 'follow', value: TRIM_ROUTE_FOLLOW }, t('trimFollowSession'))]
					: [h('option', { value: '' }, t('intentRouteUnset'))]),
				...intentProviderOptions(current).filter(
					(opt) => opt && opt.props && opt.props.value !== '',
				),
			];
			const trimModelOptions = (followMode, route, current) => [
				...(followMode
					? [h('option', { key: 'follow', value: TRIM_ROUTE_FOLLOW }, t('trimFollowSession'))]
					: [h('option', { value: '' }, t('intentRouteUnset'))]),
				...intentModelOptions(route.provider, current).filter(
					(opt) => opt && opt.props && opt.props.value !== '',
				),
			];
			const trimRouteControl = (field, label, followMode) => {
				const route = values[field];
				return h(
					'div',
					{ style: { display: 'flex', gap: '6px', minWidth: 0 } },
					h('select', {
						...selectProps(
							`${trimId}-${field}-provider`,
							followMode && route.provider === ''
								? TRIM_ROUTE_FOLLOW
								: route.provider,
							(next) => {
								if (followMode && next === TRIM_ROUTE_FOLLOW) {
									edit(field, { provider: '', model: '' });
									return;
								}
								if (!followMode && next === '') {
									edit(field, { provider: '', model: '' });
									return;
								}
								const kept = intentModelsFor(next).some(
									(meta) => meta.model === route.model,
								);
								edit(field, {
									...route,
									provider: next,
									model: kept ? route.model : '',
									effort: '',
								});
							},
						),
						'aria-label': `${label} · provider`,
					}, ...trimProviderOptions(followMode, route.provider)),
					h('select', {
						...selectProps(
							`${trimId}-${field}-model`,
							followMode && route.model === ''
								? TRIM_ROUTE_FOLLOW
								: route.model,
							(next) => {
								if (followMode && next === TRIM_ROUTE_FOLLOW) {
									edit(field, { ...route, model: '', effort: '' });
									return;
								}
								edit(field, { ...route, model: next, effort: '' });
							},
						),
						disabled: !editable || route.provider === '',
						'aria-label': `${label} · model`,
					}, ...trimModelOptions(followMode, route, route.model)),
					route.provider !== ''
						? intentEffortSelect(
							`${trimId}-${field}-effort`,
							route,
							route.effort ?? '',
							(next) => edit(field, { ...route, effort: next }),
							`${label} · effort`,
							t('trimEffortRecommended'),
						)
						: null,
				);
			};
			/** Reasoning-effort select for one intent route: the model's
			 *  wire efforts when the catalog reports them, the EFFORTS
			 *  fallback otherwise; '' = adapter default. A stored value
			 *  missing from the list stays selectable. emptyLabel replaces
			 *  the '' option label. Trim rows use their automatic recommendation;
			 *  an empty intent-fallback pin follows the model default. */
			const intentEffortSelect = (
				id,
				route,
				value,
				onCommit,
				ariaLabel,
				emptyLabel,
			) => {
				const meta = catalogIndex.get(routeKey(route));
				const wire =
					meta &&
					Array.isArray(meta.reasoning?.efforts) &&
					meta.reasoning.efforts.length > 0
						? meta.reasoning.efforts
						: EFFORTS.map((effort) => ({ id: effort }));
				const seen = new Set(wire.map((entry) => entry.id));
				const pending =
					typeof value === 'string' && value !== '' && !seen.has(value)
						? [{ id: value }]
						: [];
				return h(
					'select',
					{
						id,
						value,
						onChange: (event) => onCommit(event.target.value),
						disabled: !editable,
						style: STYLE.effortSelect,
						'aria-label': ariaLabel,
					},
					h('option', { value: '' }, emptyLabel ?? t('intentEffortFollow')),
					...[...wire, ...pending].map((entry) =>
						h('option', { value: entry.id }, entry.name ?? entry.id),
					),
				);
			};

			/** Candidates list editing: the whole array is one draft field;
			 * rows are addressed by position (the classifier reads them as
			 * #1..#n, so order is meaningful). */
			const editIntentCandidate = (index, patch) => {
				edit(
					'intentCandidates',
					values.intentCandidates.map((entry, position) =>
						position === index ? { ...entry, ...patch } : entry,
					),
				);
			};
			const addIntentCandidate = () => {
				// Client-generated id keeps the half-edited row alive across
				// save/snapshot round-trips (host keeps identified empty rows).
				edit('intentCandidates', [
					...values.intentCandidates,
					{
						id: `u${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`,
						preset: false,
						enabled: true,
						provider: '',
						model: '',
						effort: '',
						note: '',
					},
				]);
			};
			const removeIntentCandidate = (index) => {
				edit(
					'intentCandidates',
					values.intentCandidates.filter(
						(_entry, position) => position !== index,
					),
				);
			};

			/** Catalog status line: loading / error + retry / partial / empty. */
			const catalogNotice =
				catalog.status === 'loading'
					? h(
							'p',
							{ key: 'loading', role: 'status', style: STYLE.progress },
							t('catalogLoading'),
						)
					: catalog.status === 'error'
						? h(
								'div',
								{
									key: 'error',
									role: 'alert',
									style: { display: 'flex', gap: '12px', marginTop: '8px' },
								},
								h('span', { style: STYLE.messageError }, t('catalogLoadFailed')),
								h(
									'button',
									{
										type: 'button',
										onClick: loadCatalog,
										disabled: saving,
										style: STYLE.linkButton,
									},
									t('catalogRetry'),
								),
							)
						: catalog.status === 'ready' && catalog.failures > 0
							? h(
									'p',
									{ key: 'partial', style: STYLE.progress },
									t('catalogPartial'),
								)
							: catalog.status === 'ready' && catalogIndex.size === 0
								? h(
										'p',
										{ key: 'empty', style: STYLE.progress },
										t('catalogEmpty'),
									)
								: null;

			/** Keys of every route configured across the six pools: the drift
			 *  badge is pool-scoped, so rank-only modelRank entries (in no
			 *  pool) never carry it. */
			const poolRouteKeys = new Set(
				POOL_FIELDS.flatMap(({ field }) => values[field].map(routeKey)),
			);
			/** Pool-scoped drift check for rank rows (same semantics as the
			 *  PoolCard drift helper, which is not in scope here). Teams mode
			 *  only, matching the pool cards. */
			const rankDrift = (route) =>
				teamsMode === true &&
				authorized !== null &&
				(authorized.enabled === false ||
					!authorized.keys.has(routeKey(route)));
			/** One ranking row: index, label, tier select, move/remove buttons. */
			const rankRow = (entry, index) => {
				const key = routeKey(entry);
				const meta = catalogIndex.get(key);
				const up = t('rankMoveUp');
				const down = t('rankMoveDown');
				const remove = t('rankRemove');
				return h(
					'div',
					{ key, style: STYLE.rankRow },
					h('span', { style: STYLE.rankIndex }, String(index + 1)),
					h(
						'span',
						{
							style: STYLE.rankLabel,
							title: `${entry.provider}/${entry.model}`,
						},
						`${meta?.providerName ?? entry.provider} · ${meta?.modelName ?? entry.model}`,
						meta === undefined
							? h(
									'span',
									{ style: STYLE.unavailableMark },
									` · ${t('catalogUnavailable')}`,
								)
							: null,
						poolRouteKeys.has(key) && rankDrift(entry)
							? h(
									'span',
									{
										style: STYLE.unauthorizedMark,
										title: t('unauthorizedBadge'),
										'aria-label': t('unauthorizedBadge'),
									},
									'⚠',
								)
							: null,
					),
					h(
						'select',
						{
							value: entry.tier ?? '',
							onChange: (event) => {
								setRankTier(index, event.target.value);
							},
							disabled: !editable,
							'aria-label': t('rankTier'),
							style: { ...STYLE.control, width: 'auto', justifySelf: 'start' },
						},
						['', ...TIERS].map((tier) =>
							h(
								'option',
								{ key: tier, value: tier },
								tier === '' ? t('rankTierNone') : tier,
							),
						),
					),
					h(
						'div',
						{ style: STYLE.rankActions },
						h(
							'button',
							{
								type: 'button',
								onClick: () => {
									moveRank(index, -1);
								},
								disabled: !editable || index === 0,
								title: up,
								'aria-label': up,
								style: STYLE.iconButton,
							},
							'↑',
						),
						h(
							'button',
							{
								type: 'button',
								onClick: () => {
									moveRank(index, 1);
								},
								disabled: !editable || index === display.length - 1,
								title: down,
								'aria-label': down,
								style: STYLE.iconButton,
							},
							'↓',
						),
						h(
							'button',
							{
								type: 'button',
								onClick: () => {
									removeRank(index);
								},
								disabled: !editable,
								title: remove,
								'aria-label': remove,
								style: STYLE.iconButton,
							},
							'✕',
						),
					),
				);
			};

			return h(
				'div',
				{ 'data-dsh-switchman': 'settings', style: STYLE.page },
				h('p', { style: STYLE.description }, t('settingsDescription')),
				h(
					'div',
					{ role: 'tablist', style: STYLE.tabs, 'aria-label': t('tabsLabel') },
					...TAB_GROUPS.map(({ id, labelKey }) =>
						h(
							'button',
							{
						key: id,
						type: 'button',
						role: 'tab',
						id: `${headingId}-tab-${id}`,
						'aria-selected': activeTab === id,
						'aria-controls': `${headingId}-panel-${id}`,
						tabIndex: activeTab === id ? 0 : -1,
						onClick: () => setActiveTab(id),
						onKeyDown: onTabKeyDown,
						style: activeTab === id ? { ...STYLE.tab, ...STYLE.tabActive } : STYLE.tab,
							},
							t(labelKey),
							tabDirty[id]
								? h('span', { style: STYLE.unsavedDot, role: 'img', 'aria-label': t('tabUnsaved') })
								: null,
							id === 'memory' && memoryInboxTotal > 0
								? h('span', {
										style: STYLE.inboxDot,
										role: 'img',
										title: t('memoryInboxDot', { count: memoryInboxTotal }),
										'aria-label': t('memoryInboxDot', { count: memoryInboxTotal }),
										'data-dsh-switchman': 'memory-inbox-dot',
									})
								: null,
						),
					),
				),
				h(
					'div',
					{
						role: 'tabpanel',
						id: `${headingId}-panel-general`,
						'aria-labelledby': `${headingId}-tab-general`,
						style: activeTab === 'general' ? STYLE.panel : STYLE.panelHidden,
					},
				h(
					'section',
					{ 'aria-labelledby': uiHeadingId, style: STYLE.section },
					h('h3', { id: uiHeadingId, style: STYLE.heading }, t('uiSectionTitle')),
					h('p', { style: STYLE.description }, t('uiSectionDescription')),
					h(
						'div',
						{ style: STYLE.rows },
						h(SettingsRow, {
							key: 'ui-locale',
							id: uiSelectId,
							lines: [],
							label: t('uiLocaleLabel'),
							help: t('uiLocaleHelp'),
							control: h(
								'select',
								selectProps(uiSelectId, values.uiLocale ?? 'auto', (value) => {
									edit('uiLocale', value);
									setUiLocale?.(value);
								}),
									...UI_LOCALE_OPTIONS.map((option) =>
										h(
											'option',
											{ key: option.value, value: option.value },
											option.value === 'auto' ? t('uiLocaleAuto') : option.label,
										),
									),
								),
							}),
						),
				),
				h(
					'section',
					{ 'aria-labelledby': headingId, style: STYLE.section },
					h(
						'h3',
						{ id: headingId, style: STYLE.heading },
						t('langSectionTitle'),
					),
					h(
						'p',
						{ style: STYLE.description },
						t('langSectionDescription'),
					),
					h(
						'div',
						{ style: STYLE.rows },
						h(
							SettingsRow,
							{
								key: 'scope',
								id: scopeId,
								label: t('langScopeLabel'),
								help: t('langScopeHelp'),
								control: h(
									'select',
									selectProps(scopeId, values.langScope, (value) =>
										edit('langScope', value),
									),
									h(
										'option',
										{ key: 'global', value: 'global' },
										t('langScopeGlobal'),
									),
									h(
										'option',
										{ key: 'project', value: 'project' },
										t('langScopeProject'),
									),
								),
								lines: langLocked
									? [{ text: t('langProjectNote'), invalid: false }]
									: [],
							},
						),
						h(
							SettingsRow,
							{
								key: 'conversation',
								id: conversationId,
								label: t('langConversationLabel'),
								help: t('langConversationHelp'),
								control: conversationControl,
								lines: linesFor('langConversation'),
							},
						),
						h(
							SettingsRow,
							{
								key: 'comments',
								id: commentsId,
								label: t('langCommentsLabel'),
								help: t('langCommentsHelp'),
								control: h(
									'select',
									selectProps(
										commentsId,
										values.langComments,
										(value) => edit('langComments', value),
										langLocked,
									),
									...languageOptions(t, { withUnset: 'follow' }),
								),
								lines: linesFor('langComments'),
							},
						),
						h(
							SettingsRow,
							{
								key: 'docs',
								id: docsId,
								label: t('langDocsLabel'),
								help: t('langDocsHelp'),
								control: h(
									'select',
									selectProps(
										docsId,
										values.langDocs,
										(value) => edit('langDocs', value),
										langLocked,
									),
									...languageOptions(t, { withUnset: 'follow' }),
								),
								lines: linesFor('langDocs'),
							},
						),
					),
				),
				),
				h(
					'div',
					{
						role: 'tabpanel',
						id: `${headingId}-panel-instructions`,
						'aria-labelledby': `${headingId}-tab-instructions`,
						style: activeTab === 'instructions' ? STYLE.panel : STYLE.panelHidden,
					},
					h('section', { style: STYLE.section },
						h('h3', { style: STYLE.heading }, t('instructionsTitle')),
						h('p', { style: STYLE.description }, t('instructionsDescription')),
						instructionEditor('instructionBeforeSystem', 'instructionsBeforeSystem'),
						instructionEditor('instructionAfterSystem', 'instructionsAfterSystem'),
						h('p', { style: STYLE.description }, t('instructionsWarning')),
						instructionEditor('instructionBeforeUser', 'instructionsBeforeUser'),
					),
				),
				h(
					'div',
					{
						role: 'tabpanel',
						id: `${headingId}-panel-dispatch`,
						'aria-labelledby': `${headingId}-tab-dispatch`,
						style: activeTab === 'dispatch' ? STYLE.panel : STYLE.panelHidden,
					},
				h(
					'section',
					{
						'aria-labelledby': dispatchId,
						style: { ...STYLE.section, ...STYLE.sectionDivider },
					},
					h(
						'h3',
						{ id: dispatchId, style: STYLE.heading },
						t('dispatchSectionTitle'),
					),
					h(
						'p',
						{ style: STYLE.description },
						t('dispatchSectionDescription'),
					),
					h(
						'p',
						{ style: STYLE.progress },
						t('dispatchProgress', {
							pools: poolsSet,
							ranked: display.length,
							mode: t(enforceLabelKey[values.dispatchEnforce]),
						}),
					),
					catalogNotice,
					anyUnauthorized
						? h(
								'p',
								{ key: 'unauthorized', role: 'status', style: STYLE.progress },
								t('unauthorizedHint'),
							)
						: null,
					h(
						'div',
						{ style: STYLE.poolGrid },
						...POOL_FIELDS.map(({ field, manualField, effortsField, lane }) => {
							const { rows, extras } = poolRows(values[field], catalogIndex);
							return h(PoolCard, {
								key: field,
								t,
								title: t(`pool${lane[0].toUpperCase()}${lane.slice(1)}Title`),
								description: t(
									`pool${lane[0].toUpperCase()}${lane.slice(1)}Desc`,
								),
								rows,
								extras,
								routes: values[field],
								efforts: values[effortsField],
								manual: values[manualField],
								editable,
								authorized,
								teamsMode,
								onToggle: (meta) => {
									togglePool(field, meta);
								},
								onToggleManual: () => {
									edit(manualField, !values[manualField]);
								},
								onSetEffort: (meta, effort) => {
									setPoolEffort(effortsField, meta, effort);
								},
								onMove: (index, delta) => {
									movePoolRoute(field, index, delta);
								},
								onMoveTop: (index) => {
									movePoolRouteToTop(field, index);
								},
								onRemove: (index) => {
									removePoolRoute(field, index);
								},
								onSelectAll: () => {
									setAllPool(field, true);
								},
								onClear: () => {
									setAllPool(field, false);
								},
							});
						}),
					),
					h(
						'h4',
						{ id: rankId, style: STYLE.subheading },
						t('rankTitle'),
					),
					h('p', { style: STYLE.description }, t('rankDescription')),
					display.length > 0
						? h('div', { style: STYLE.rankList }, ...display.map(rankRow))
						: h('p', { style: STYLE.progress }, t('rankEmpty')),
					h(
						'h4',
						{ style: STYLE.subheading },
						t('enforceLabel'),
					),
					h(SettingsRow, {
						key: 'enforce',
						id: enforceId,
						label: t('enforceLabel'),
						control: h(
							'select',
							selectProps(enforceId, values.dispatchEnforce, (mode) => {
								if (ENFORCE_MODES.includes(mode)) edit('dispatchEnforce', mode);
							}),
							...ENFORCE_MODES.map((mode) =>
								h(
									'option',
									{ key: mode, value: mode },
									t(enforceLabelKey[mode]),
								),
							),
						),
						lines: [
							{
								text: t(enforceHelpKey[values.dispatchEnforce]),
								invalid: false,
							},
						],
					}),
				),
				),
				h(
					'div',
					{
						role: 'tabpanel',
						id: `${headingId}-panel-intent`,
						'aria-labelledby': `${headingId}-tab-intent`,
						style: activeTab === 'intent' ? STYLE.panel : STYLE.panelHidden,
					},
				h(
					'section',
					{
						'aria-labelledby': intentId,
						style: { ...STYLE.section, ...STYLE.sectionDivider },
					},
					h(
						'h3',
						{ id: intentId, style: STYLE.heading },
						t('intentSectionTitle'),
					),
					h('p', { style: STYLE.description }, t('intentSectionDescription')),
					h(
						'div',
						{ style: STYLE.rows },
						h(SettingsRow, {
							key: 'intentEnabled',
							id: `${intentId}-enabled`,
							label: t('intentEnabledLabel'),
							help: t('intentEnabledHelp'),
							control: h('input', {
								type: 'checkbox',
								id: `${intentId}-enabled`,
								checked: values.intentEnabled,
								onChange: () => {
									edit('intentEnabled', !values.intentEnabled);
								},
								disabled: !editable,
								style: STYLE.checkbox,
							}),
							lines: [],
						}),
						h(SettingsRow, {
							key: 'intentClassifierKind',
							id: `${intentId}-kind`,
							label: t('intentClassifierKindLabel'),
							help: t('intentClassifierKindHelp'),
							control: h(
								'select',
								selectProps(
									`${intentId}-kind`,
									values.intentClassifierKind,
									(kind) => {
										if (INTENT_KINDS.includes(kind))
											edit('intentClassifierKind', kind);
									},
								),
								...INTENT_KINDS.map((kind) =>
									h(
										'option',
										{ key: kind, value: kind },
										t(
											`intentClassifierKind${kind[0].toUpperCase()}${kind.slice(1)}`,
										),
									),
								),
							),
							lines: [],
						}),
						h(SettingsRow, {
							key: 'intentClassifierRoute',
							hidden: values.intentClassifierKind === 'systemone',
							id: `${intentId}-classifier-route`,
							label: t('intentClassifierRouteLabel'),
							help: t('intentClassifierRouteHelp'),
							control: intentRouteControl(
								'intentClassifierRoute',
								t('intentClassifierRouteLabel'),
							),
							lines:
								values.intentClassifierRoute.provider === '' ||
								values.intentClassifierRoute.model === ''
									? [
											{
												text: t('intentRouteUnset'),
												// The classifier is load-bearing only
												// while routing is on.
												invalid: values.intentEnabled,
											},
										]
									: [
											{
												text: t('currentValue', {
													value: `${values.intentClassifierRoute.provider}/${values.intentClassifierRoute.model}`,
												}),
												invalid: false,
											},
										],
						}),
						h(SettingsRow, {
							key: 'intentClassifierEffort',
							hidden: values.intentClassifierKind === 'systemone',
							id: `${intentId}-classifier-effort`,
							label: t('intentClassifierEffortLabel'),
							help: t('intentClassifierEffortHelp'),
							control: intentEffortSelect(
								`${intentId}-classifier-effort`,
								values.intentClassifierRoute,
								values.intentClassifierEffort,
								(next) => edit('intentClassifierEffort', next),
								t('intentClassifierEffortLabel'),
							),
							lines: [],
						}),
						h(SettingsRow, {
							key: 'intentClassifierEndpoint',
							hidden: values.intentClassifierKind !== 'systemone',
							id: `${intentId}-classifier-endpoint`,
							label: t('intentClassifierEndpointLabel'),
							help: t('intentClassifierEndpointHelp'),
							control: h('input', {
								type: 'text',
								value: values.intentClassifierEndpoint,
								placeholder: 'http://127.0.0.1:11434/v1/systemone',
								onChange: (event) =>
									edit('intentClassifierEndpoint', event.target.value),
								disabled: !editable,
								'aria-label': t('intentClassifierEndpointLabel'),
								style: STYLE.control,
							}),
							lines:
								values.intentClassifierKind === 'systemone' &&
								values.intentClassifierEndpoint.trim() === ''
									? [
										{
											text: t('intentEndpointUnset'),
											// Load-bearing only for that kind.
											invalid: values.intentEnabled,
										},
									]
								: [],
						}),
						h(SettingsRow, {
							key: 'intentClassifierSystemoneModel',
							hidden: values.intentClassifierKind !== 'systemone',
							id: `${intentId}-systemone-model`,
							label: t('intentSystemoneModelLabel'),
							help: t('intentSystemoneModelHelp'),
							control: h('input', {
								type: 'text',
								value: values.intentClassifierSystemoneModel,
								placeholder: 'd3:4b-mxfp8',
								onChange: (event) =>
									edit('intentClassifierSystemoneModel', event.target.value),
								disabled: !editable,
								'aria-label': t('intentSystemoneModelLabel'),
								style: STYLE.control,
							}),
							lines:
								values.intentClassifierKind === 'systemone' &&
								values.intentClassifierSystemoneModel.trim() === ''
									? [
											{
												text: t('intentEndpointUnset'),
												// Load-bearing only for that kind.
												invalid: values.intentEnabled,
											},
										]
									: [],
						}),
					),
					h('h4', { style: STYLE.subheading }, t('intentCandidatesLabel')),
					h('p', { style: STYLE.description }, t('intentCandidatesHelp')),
					values.intentCandidates.length === 0
						? h('p', { style: STYLE.progress }, t('intentCandidatesEmpty'))
						: h(
								'div',
								{ style: STYLE.rankList },
								...values.intentCandidates.map((entry, index) =>
									h(
										'div',
										{ key: entry.id ?? index, style: STYLE.intentCandidateCard },
										h(
											'div',
											{ style: STYLE.intentCandidateRow },
											h('input', {
												type: 'checkbox',
												checked: entry.enabled !== false,
												onChange: (event) => {
													editIntentCandidate(index, {
														enabled: event.target.checked,
													});
												},
												disabled: !editable,
												'aria-label': `${t('intentCandidateEnable')} · ${t('intentCandidatesLabel')} ${index + 1}`,
											}),
											h(
												'span',
												{ style: STYLE.rankIndex },
												String(index + 1),
											),
											h(
												'select',
												{
													...selectProps(
														`${intentId}-candidate-${index}-provider`,
														entry.provider,
														(next) => {
															const kept = intentModelsFor(
																next,
															).some(
																(meta) =>
																	meta.model ===
																	entry.model,
															);
															editIntentCandidate(index, {
																provider: next,
																model: kept
																	? entry.model
																	: '',
															});
														},
													),
													'aria-label': `${t('intentCandidatesLabel')} ${index + 1} · provider`,
												},
												...intentProviderOptions(entry.provider),
											),
											h(
												'select',
												{
													...selectProps(
														`${intentId}-candidate-${index}-model`,
														entry.model,
														(next) => {
															editIntentCandidate(index, {
																model: next,
															});
														},
													),
													disabled:
														!editable || entry.provider === '',
													'aria-label': `${t('intentCandidatesLabel')} ${index + 1} · model`,
												},
												...intentModelOptions(
													entry.provider,
													entry.model,
												),
											),
											intentEffortSelect(
												`${intentId}-candidate-${index}-effort`,
												entry,
												entry.effort ?? '',
												(next) => {
														editIntentCandidate(index, {
															effort: next,
														});
													},
												`${t('intentCandidatesLabel')} ${index + 1} · ${t('intentClassifierEffortLabel')}`,
											),
											entry.preset === true
												? h(
														'span',
														{ style: STYLE.intentCandidatePreset },
														t('intentCandidatePresetBadge'),
													)
												: h(
														'button',
														{
															type: 'button',
															onClick: () => {
																removeIntentCandidate(index);
															},
															disabled: !editable,
															title: t('intentCandidateRemove'),
															'aria-label': t('intentCandidateRemove'),
															style: STYLE.iconButton,
														},
														'✕',
													),
										),
										entry.preset === true
											? h(
													'span',
													{ style: STYLE.intentCandidateCaption },
													entry.label ?? entry.id,
												)
											: null,
										h('textarea', {
											value: entry.note ?? '',
											placeholder: t('intentCandidateNotePlaceholder'),
											readOnly: entry.preset === true,
											onChange: (event) =>
												editIntentCandidate(index, {
													note: event.target.value,
												}),
											disabled: !editable,
											'aria-label': `${t('intentCandidatesLabel')} ${index + 1} · note`,
											style: {
												...STYLE.intentCandidateNote,
												...(entry.preset === true
													? { opacity: 0.75, cursor: 'default' }
													: {}),
											},
										}),
										entry.enabled !== false && entry.model.trim() === ''
											? h(
													'p',
													{ style: STYLE.progress },
													t('intentCandidateUnset'),
												)
											: null,
								),
							),
					),
					h(
						'button',
						{
							type: 'button',
							onClick: addIntentCandidate,
							disabled: !editable,
							style: { ...STYLE.iconButton, marginTop: '6px' },
						},
						'+ ',
						t('intentCandidatesAdd'),
					),
					h(
						'div',
						{ style: STYLE.rows },
						h(SettingsRow, {
							key: 'intentFallbackRoute',
							id: `${intentId}-fallback`,
							label: t('intentFallbackRouteLabel'),
							help: t('intentFallbackRouteHelp'),
							control: intentRouteControl(
								'intentFallbackRoute',
								t('intentFallbackRouteLabel'),
							),
							lines:
								values.intentFallbackRoute.provider === '' ||
								values.intentFallbackRoute.model === ''
									? [{ text: t('intentRouteUnset'), invalid: false }]
									: [
											{
												text: t('currentValue', {
													value: `${values.intentFallbackRoute.provider}/${values.intentFallbackRoute.model}`,
												}),
												invalid: false,
											},
										],
						}),
						...INTENT_NUMBER_FIELDS.map((spec) =>
							h(SettingsRow, {
								key: spec.field,
								id: `${intentId}-${spec.field}`,
								label: t(INTENT_ROW_KEYS[spec.field].label),
								help: t(INTENT_ROW_KEYS[spec.field].help),
								control: intentNumberControl(spec),
								lines: intentNumberLines(spec),
							}),
						),
					),
				),
				),
				h(
					'div',
					{
						role: 'tabpanel',
						id: `${headingId}-panel-constraints`,
						'aria-labelledby': `${headingId}-tab-constraints`,
						style: activeTab === 'constraints' ? STYLE.panel : STYLE.panelHidden,
					},
				h(
					'section',
					{
						'aria-labelledby': constraintsId,
						style: { ...STYLE.section, ...STYLE.sectionDivider },
					},
					h(
						'h3',
						{ id: constraintsId, style: STYLE.heading },
						t('constraintsSectionTitle'),
					),
					h('p', { style: STYLE.description }, t('constraintsSectionDescription')),
					h(
						'div',
						{ style: STYLE.rows },
						h(SettingsRow, {
							key: 'constraintsEnabled',
							id: `${constraintsId}-enabled`,
							label: t('constraintsEnabledLabel'),
							help: t('constraintsEnabledHelp'),
							control: h('input', {
								type: 'checkbox',
								id: `${constraintsId}-enabled`,
								checked: values.constraintsEnabled,
								onChange: () => {
									edit('constraintsEnabled', !values.constraintsEnabled);
								},
								disabled: !editable,
								style: STYLE.checkbox,
							}),
							lines: [],
						}),
						h(SettingsRow, {
							key: 'skillRegistryDir',
							id: `${constraintsId}-registry-dir`,
							label: t('skillRegistryDirLabel'),
							help: t('skillRegistryDirHelp'),
							control: h('input', {
								type: 'text',
								value: values.skillRegistryDir,
								placeholder: '.dsh-switchman/skills',
								onChange: (event) => edit('skillRegistryDir', event.target.value),
								disabled: !editable,
								'aria-label': t('skillRegistryDirLabel'),
								style: STYLE.control,
							}),
							lines: [],
						}),
						h(SettingsRow, {
							key: 'poolFeedbackEnabled',
							id: `${constraintsId}-pool-feedback`,
							label: t('poolFeedbackEnabledLabel'),
							help: t('poolFeedbackEnabledHelp'),
							control: h('input', {
								type: 'checkbox',
								id: `${constraintsId}-pool-feedback`,
								checked: values.poolFeedbackEnabled,
								onChange: () => {
									edit('poolFeedbackEnabled', !values.poolFeedbackEnabled);
								},
								disabled: !editable,
								style: STYLE.checkbox,
							}),
							lines: [],
						}),
						h(SettingsRow, {
							key: 'dispatchStatsEnabled',
							id: `${constraintsId}-dispatch-stats`,
							label: t('dispatchStatsEnabledLabel'),
							help: t('dispatchStatsEnabledHelp'),
							control: h('input', {
								type: 'checkbox',
								id: `${constraintsId}-dispatch-stats`,
								checked: values.dispatchStatsEnabled,
								onChange: () => {
									edit('dispatchStatsEnabled', !values.dispatchStatsEnabled);
								},
								disabled: !editable,
								style: STYLE.checkbox,
							}),
							lines: [],
						}),
						h(SettingsRow, {
							key: 'poolDifferentiationEnabled',
							id: `${constraintsId}-pool-diff`,
							label: t('poolDifferentiationEnabledLabel'),
							help: t('poolDifferentiationEnabledHelp'),
							control: h('input', {
								type: 'checkbox',
								id: `${constraintsId}-pool-diff`,
								checked: values.poolDifferentiationEnabled,
								onChange: () => {
									edit('poolDifferentiationEnabled', !values.poolDifferentiationEnabled);
								},
								disabled: !editable,
								style: STYLE.checkbox,
							}),
							lines: [],
						}),
						h(SettingsRow, {
							key: 'editFeedbackEnabled',
							id: `${constraintsId}-edit-feedback`,
							label: t('editFeedbackEnabledLabel'),
							help: t('editFeedbackEnabledHelp'),
							control: h('input', {
								type: 'checkbox',
								id: `${constraintsId}-edit-feedback`,
								checked: values.editFeedbackEnabled,
								onChange: () => {
									edit('editFeedbackEnabled', !values.editFeedbackEnabled);
								},
								disabled: !editable,
								style: STYLE.checkbox,
							}),
							lines: [],
						}),
					),
				),
				),
				h(
					'div',
					{
						role: 'tabpanel',
						id: `${headingId}-panel-watermark`,
						'aria-labelledby': `${headingId}-tab-watermark`,
						style: activeTab === 'watermark' ? STYLE.panel : STYLE.panelHidden,
					},
				h(
					'section',
					{
						'aria-labelledby': wmId,
						style: { ...STYLE.section, ...STYLE.sectionDivider },
					},
					h('h3', { id: wmId, style: STYLE.heading }, t('wmSectionTitle')),
					h('p', { style: STYLE.description }, t('wmSectionDescription')),
					h(
						'div',
						{ style: STYLE.rows },
						...WM_NUMBER_FIELDS.filter(
							({ field }) => field !== 'wmSubagentForceTokens',
						).map((spec) =>
							h(SettingsRow, {
								key: spec.field,
								id: `${wmId}-${spec.field}`,
								label: t(WM_ROW_KEYS[spec.field].label),
								help: t(WM_ROW_KEYS[spec.field].help),
								control: wmNumberControl(spec),
								lines: wmNumberLines(spec),
							}),
						),
						h(SettingsRow, {
							key: 'wmDenyMode',
							id: `${wmId}-deny`,
							label: t('wmDenyModeLabel'),
							control: h(
								'select',
								selectProps(`${wmId}-deny`, values.wmDenyMode, (mode) => {
									if (mode === 'cap' || mode === 'deny')
										edit('wmDenyMode', mode);
								}),
								h('option', { key: 'cap', value: 'cap' }, t('wmDenyModeCap')),
								h('option', { key: 'deny', value: 'deny' }, t('wmDenyModeDeny')),
							),
							lines: [
								{
									text: t(
										values.wmDenyMode === 'deny'
											? 'wmDenyModeHelpDeny'
											: 'wmDenyModeHelpCap',
									),
									invalid: false,
								},
							],
						}),
						h(SettingsRow, {
							key: 'wmNoFoldTiers',
							id: `${wmId}-no-fold`,
							label: t('wmNoFoldTiersLabel'),
							control: h(
								'select',
								selectProps(`${wmId}-no-fold`, values.wmNoFoldTiers, (mode) => {
									if (mode === 'derive' || mode === 'inherit')
										edit('wmNoFoldTiers', mode);
								}),
								h('option', { key: 'derive', value: 'derive' }, t('wmNoFoldTiersDerive')),
								h('option', { key: 'inherit', value: 'inherit' }, t('wmNoFoldTiersInherit')),
							),
							lines: [
								{
									text: t(
										values.wmNoFoldTiers === 'inherit'
											? 'wmNoFoldTiersHelpInherit'
											: 'wmNoFoldTiersHelpDerive',
									),
									invalid: false,
								},
							],
						}),
						h(SettingsRow, {
							key: 'wmAutoHandover',
							id: `${wmId}-auto`,
							label: t('wmAutoHandoverLabel'),
							help: t('wmAutoHandoverHelp'),
							control: h('input', {
								type: 'checkbox',
								id: `${wmId}-auto`,
								checked: values.wmAutoHandover,
								onChange: () => {
									edit('wmAutoHandover', !values.wmAutoHandover);
								},
								disabled: !editable,
								style: STYLE.checkbox,
							}),
							lines: [],
						}),
						h(SettingsRow, {
							key: 'wmHandoffSplit',
							id: `${wmId}-split`,
							label: t('wmHandoffSplitLabel'),
							help: t('wmHandoffSplitHelp'),
							control: h('input', {
								type: 'checkbox',
								id: `${wmId}-split`,
								checked: values.wmHandoffSplit,
								onChange: () => {
									edit('wmHandoffSplit', !values.wmHandoffSplit);
								},
								disabled: !editable,
								style: STYLE.checkbox,
							}),
							lines: [],
						}),
						h(SettingsRow, {
							key: 'costProfileEnabled',
							id: `${wmId}-costprofile`,
							label: t('costProfileEnabledLabel'),
							help: t('costProfileEnabledHelp'),
							control: h('input', {
								type: 'checkbox',
								id: `${wmId}-costprofile`,
								checked: values.costProfileEnabled,
								onChange: () => {
									edit('costProfileEnabled', !values.costProfileEnabled);
								},
								disabled: !editable,
								style: STYLE.checkbox,
							}),
							lines: [],
						}),
						h(SettingsRow, {
							key: 'wmDynamicEnabled',
							id: `${wmId}-dynamic`,
							label: t('wmDynamicEnabledLabel'),
							help: t('wmDynamicEnabledHelp'),
							control: h('input', {
								type: 'checkbox',
								id: `${wmId}-dynamic`,
								checked: values.wmDynamicEnabled,
								onChange: () => {
									edit('wmDynamicEnabled', !values.wmDynamicEnabled);
								},
								disabled: !editable,
								style: STYLE.checkbox,
							}),
							lines: [],
						}),
						h(SettingsRow, {
							key: 'wmCacheAdaptive',
							id: `${wmId}-cachewin`,
							label: t('wmCacheAdaptiveLabel'),
							help: t('wmCacheAdaptiveHelp'),
							control: h('input', {
								type: 'checkbox',
								id: `${wmId}-cachewin`,
								checked: values.wmCacheAdaptive,
								onChange: () => {
									edit('wmCacheAdaptive', !values.wmCacheAdaptive);
								},
								disabled: !editable,
								style: STYLE.checkbox,
							}),
							lines: [],
						}),
					),
					h('h4', { style: STYLE.subheading }, t('wmSubagentTitle')),
					h(
						'div',
						{ style: STYLE.rows },
						h(SettingsRow, {
							key: 'wmSubagentCap',
							id: `${wmId}-subcap`,
							label: t('wmSubagentCapLabel'),
							help: t('wmSubagentCapHelp'),
							control: h('input', {
								type: 'checkbox',
								id: `${wmId}-subcap`,
								checked: values.wmSubagentCap,
								onChange: () => {
									edit('wmSubagentCap', !values.wmSubagentCap);
								},
								disabled: !editable,
								style: STYLE.checkbox,
							}),
							lines: [],
						}),
						h(SettingsRow, {
							key: 'wmSubagentForceTokens',
							id: `${wmId}-subforce`,
							label: t('wmSubagentForceLabel'),
							help: t('wmSubagentForceHelp'),
							control: wmNumberControl(
								WM_NUMBER_FIELDS.find(
									({ field }) => field === 'wmSubagentForceTokens',
								),
								t('wmSubagentFollowForce'),
							),
							lines: wmNumberLines(
								WM_NUMBER_FIELDS.find(
									({ field }) => field === 'wmSubagentForceTokens',
								),
							),
						}),
					),
					h('p', { style: STYLE.progress }, t('wmCommands')),
				),
			),
				h(
					'div',
					{
						role: 'tabpanel',
						id: `${headingId}-panel-trim`,
						'aria-labelledby': `${headingId}-tab-trim`,
						style: activeTab === 'trim' ? STYLE.panel : STYLE.panelHidden,
					},
				h('h4', { style: STYLE.subheading }, t('trimSectionTitle')),
				h(
					'div',
					{ style: STYLE.rows },
					h(SettingsRow, {
						key: 'trimMode',
						id: `${trimId}-mode`,
						label: t('trimModeLabel'),
						help: t('trimModeHelp'),
						control: h(
							'select',
							selectProps(`${trimId}-mode`, values.trimMode, (mode) => {
								if (TRIM_MODES.includes(mode)) edit('trimMode', mode);
							}),
							...TRIM_MODES.map((mode) =>
								h(
									'option',
									{ key: mode, value: mode },
									t(`trimMode${mode[0].toUpperCase()}${mode.slice(1)}`),
								),
							),
						),
						lines: [],
					}),
					h(SettingsRow, {
						key: 'trimEnabled',
						id: `${trimId}-enabled`,
						label: t('trimEnabledLabel'),
						help: t('trimEnabledHelp'),
						control: h('input', {
							type: 'checkbox',
							id: `${trimId}-enabled`,
							checked: values.trimEnabled,
							onChange: () => {
								edit('trimEnabled', !values.trimEnabled);
							},
							disabled: !editable,
							style: STYLE.checkbox,
						}),
						lines: [],
					}),
					h(SettingsRow, {
						key: 'trimLadderEnabled',
						id: `${trimId}-ladder`,
						label: t('trimLadderEnabledLabel'),
						help: t('trimLadderEnabledHelp'),
						control: h('input', {
							type: 'checkbox',
							id: `${trimId}-ladder`,
							checked: values.trimLadderEnabled,
							onChange: () => {
								edit('trimLadderEnabled', !values.trimLadderEnabled);
							},
							disabled: !editable,
							style: STYLE.checkbox,
						}),
						lines: [],
					}),
					h(SettingsRow, {
						key: 'trimBudgetEnabled',
						id: `${trimId}-budget`,
						label: t('trimBudgetEnabledLabel'),
						help: t('trimBudgetEnabledHelp'),
						control: h('input', {
							type: 'checkbox',
							id: `${trimId}-budget`,
							checked: values.trimBudgetEnabled,
							onChange: () => {
								edit('trimBudgetEnabled', !values.trimBudgetEnabled);
							},
							disabled: !editable,
							style: STYLE.checkbox,
						}),
						lines: [],
					}),
					h(SettingsRow, {
						key: 'trimProtectTaskIntent',
						id: `${trimId}-intent`,
						label: t('trimProtectTaskIntentLabel'),
						help: t('trimProtectTaskIntentHelp'),
						control: h('input', {
							type: 'checkbox',
							id: `${trimId}-intent`,
							checked: values.trimProtectTaskIntent,
							onChange: () => {
								edit('trimProtectTaskIntent', !values.trimProtectTaskIntent);
							},
							disabled: !editable,
							style: STYLE.checkbox,
						}),
						lines: [],
						}),
					h(SettingsRow, {
						key: 'trimCriticalRelief',
						id: `${trimId}-relief`,
						label: t('trimCriticalReliefLabel'),
						help: t('trimCriticalReliefHelp'),
						control: h('input', {
							type: 'checkbox',
							id: `${trimId}-relief`,
							checked: values.trimCriticalRelief,
							onChange: () => {
								edit('trimCriticalRelief', !values.trimCriticalRelief);
							},
							disabled: !editable,
							style: STYLE.checkbox,
						}),
						key: 'trimVerboseLog',
						id: `${trimId}-verbose`,
						label: t('trimVerboseLogLabel'),
						help: t('trimVerboseLogHelp'),
						control: h('input', {
							type: 'checkbox',
							id: `${trimId}-verbose`,
							checked: values.trimVerboseLog,
							onChange: () => {
								edit('trimVerboseLog', !values.trimVerboseLog);
							},
							disabled: !editable,
							style: STYLE.checkbox,
						}),
						lines: [],
					}),
					h(SettingsRow, {
						key: 'surfaceFold',
						id: `${trimId}-surface`,
						label: t('surfaceFoldLabel'),
						help: t('surfaceFoldHelp'),
						control: h('input', {
							type: 'checkbox',
							id: `${trimId}-surface`,
							checked: values.surfaceFold,
							onChange: () => {
								edit('surfaceFold', !values.surfaceFold);
							},
							disabled: !editable,
							style: STYLE.checkbox,
						}),
						lines: [],
					}),
						h(SettingsRow, {
							key: 'trimSideModel',
							id: `${trimId}-trimSideModel`,
							label: t('trimSideModelLabel'),
							help: t('trimSideModelHelp'),
							control: trimRouteControl('trimSideModel', t('trimSideModelLabel'), true),
							lines:
								values.trimSideModel.provider === '' || values.trimSideModel.model === ''
									? [{ text: t('trimFollowSession'), invalid: false }]
									: [
										{
											text: t('currentValue', {
												value: `${values.trimSideModel.provider}/${values.trimSideModel.model}`,
											}),
											invalid: false,
										},
									],
						}),
						h(SettingsRow, {
							key: 'trimFoldFallbackModel',
							id: `${trimId}-trimFoldFallbackModel`,
							label: t('trimFoldFallbackModelLabel'),
							help: t('trimFoldFallbackModelHelp'),
							control: trimRouteControl('trimFoldFallbackModel', t('trimFoldFallbackModelLabel'), false),
							lines:
								values.trimFoldFallbackModel.provider === '' || values.trimFoldFallbackModel.model === ''
									? [{ text: t('trimFallbackUnset'), invalid: false }]
									: [
										{
											text: t('currentValue', {
												value: `${values.trimFoldFallbackModel.provider}/${values.trimFoldFallbackModel.model}`,
											}),
											invalid: false,
										},
									],
						}),
					...TRIM_NUMBER_FIELDS.map((spec) =>
						h(SettingsRow, {
							key: spec.field,
							id: `${trimId}-${spec.field}`,
							label: t(TRIM_ROW_KEYS[spec.field].label),
							help: t(TRIM_ROW_KEYS[spec.field].help),
							control: trimNumberControl(spec),
							lines: trimNumberLines(spec),
						}),
					),
				),
				),
				h(
					'div',
					{
						role: 'tabpanel',
						id: `${headingId}-panel-teams`,
						'aria-labelledby': `${headingId}-tab-teams`,
						style: activeTab === 'teams' ? STYLE.panel : STYLE.panelHidden,
					},
				h(
					'section',
					{
						'aria-labelledby': teamsId,
						style: { ...STYLE.section, ...STYLE.sectionDivider },
					},
					h(
						'h3',
						{ id: teamsId, style: STYLE.heading },
						t('teamsSectionTitle'),
					),
					h(
						'p',
						{ style: STYLE.description },
						t('teamsSectionDescription'),
					),
					h(
						'div',
						{ style: STYLE.rows },
						h(SettingsRow, {
							key: 'teamsMode',
							id: `${teamsId}-mode`,
							label: t('teamsModeLabel'),
							help: t('teamsModeHelp'),
							control: h('input', {
								type: 'checkbox',
								id: `${teamsId}-mode`,
								checked: values.teamsMode,
								onChange: () => {
									edit('teamsMode', !values.teamsMode);
								},
								disabled: !editable,
								style: STYLE.checkbox,
							}),
							lines: [],
						}),
						h(SettingsRow, {
							key: 'syncWhitelist',
							id: `${teamsId}-sync`,
							label: t('syncWhitelistLabel'),
							help: t('syncWhitelistHelp'),
							control: h('input', {
								type: 'checkbox',
								id: `${teamsId}-sync`,
								checked: values.syncWhitelist,
								onChange: () => {
									edit('syncWhitelist', !values.syncWhitelist);
								},
								disabled: !editable,
								style: STYLE.checkbox,
							}),
							// Status line reads the Host-reported sync state;
							// visible whenever the (independent) sync switch
							// is on — the only shape the Host reports for.
							lines:
								values.syncWhitelist === true
									? [
											whitelistSync == null
												? {
														text: t('whitelistSyncPending'),
														invalid: false,
													}
												: whitelistSync.ok === true
													? {
															text: t('whitelistSyncOk', {
																count: whitelistSync.count ?? 0,
																time:
																	typeof whitelistSync.at ===
																		'number' &&
																	whitelistSync.at > 0
																		? new Date(
																				whitelistSync.at,
																			).toLocaleString()
																		: '—',
															}),
															invalid: false,
														}
													: {
															text: t('whitelistSyncError', {
																error:
																	typeof whitelistSync.error ===
																		'string' &&
																	whitelistSync.error !== ''
																		? whitelistSync.error
																		: 'unknown',
															}),
															invalid: true,
														},
										]
									: [],
						}),
					),
					teamsMode
						? h('p', { style: STYLE.progress }, t('whitelistSyncNote'))
						: null,
				),
			),
			h(McpPanel, {
				key: 'mcp',
				id: `${headingId}-panel-mcp`,
				labelledBy: `${headingId}-tab-mcp`,
				active: activeTab === 'mcp',
				t,
				onDirtyChange: setMcpDirty,
			}),
		h(SkillsPanel, {
			key: 'skills',
			id: `${headingId}-panel-skills`,
			labelledBy: `${headingId}-tab-skills`,
			active: activeTab === 'skills',
			t,
		}),
		h(
			'div',
			{
				role: 'tabpanel',
				id: `${headingId}-panel-memory`,
				'aria-labelledby': `${headingId}-tab-memory`,
				style: activeTab === 'memory' ? STYLE.panel : STYLE.panelHidden,
			},
			h('h4', { style: STYLE.subheading }, t('memorySectionTitle')),
			h(
				'div',
				{ style: STYLE.rows },
				h(SettingsRow, {
					key: 'memoryEnabled',
					id: `${memoryId}-enabled`,
					label: t('memoryEnabledLabel'),
					help: t('memoryEnabledHelp'),
					control: h('input', {
						type: 'checkbox',
						id: `${memoryId}-enabled`,
						checked: values.memoryEnabled,
						onChange: () => {
							edit('memoryEnabled', !values.memoryEnabled);
						},
						disabled: !editable,
						style: STYLE.checkbox,
					}),
					lines: [],
				}),
				h(SettingsRow, {
					key: 'memoryAgentWrite',
					id: `${memoryId}-agentWrite`,
					label: t('memoryAgentWriteLabel'),
					help: t('memoryAgentWriteHelp'),
					control: h('input', {
						type: 'checkbox',
						id: `${memoryId}-agentWrite`,
						checked: values.memoryAgentWrite,
						onChange: () => {
							edit('memoryAgentWrite', !values.memoryAgentWrite);
						},
						disabled: !editable,
						style: STYLE.checkbox,
					}),
					lines: [],
				}),
				...MEMORY_NUMBER_FIELDS.map((spec) =>
					h(SettingsRow, {
						key: spec.field,
						id: `${memoryId}-${spec.field}`,
						label: t(MEMORY_ROW_KEYS[spec.field].label),
						help: t(MEMORY_ROW_KEYS[spec.field].help),
						control: memoryNumberControl(spec),
						lines: memoryNumberLines(spec),
					}),
				),
			),
			h(MemoryManager, {
				key: 'memory-manager',
				id: `${headingId}-memory-manager`,
				active: activeTab === 'memory',
				t,
			}),
		),
		h(
			'div',
			{
				role: 'tabpanel',
				id: `${headingId}-panel-projects`,
				'aria-labelledby': `${headingId}-tab-projects`,
				style: activeTab === 'projects' ? STYLE.panel : STYLE.panelHidden,
			},
			h(SettingsRow, {
				key: 'projectFoldersEnabled',
				id: `${headingId}-projectFoldersEnabled`,
				label: t('projectFoldersLabel'),
				help: t('projectFoldersHelp'),
				control: h('input', {
					type: 'checkbox',
					id: `${headingId}-projectFoldersEnabled`,
					checked: values.projectFoldersEnabled,
					onChange: () => {
						edit('projectFoldersEnabled', !values.projectFoldersEnabled);
					},
					disabled: !editable,
					style: STYLE.checkbox,
				}),
				lines: [],
			}),
			h(ProjectsPanel, {
				key: 'projects-manager',
				id: `${headingId}-projects-manager`,
				active: activeTab === 'projects',
				enabled: values.projectFoldersEnabled,
				t,
			}),
		),
		h(
			'div',
			{
				// The MCP and Skills tabs save on their own, so while one
					// is shown the page-level bar steps aside.
					style: activeTab === 'mcp' || activeTab === 'skills' ? STYLE.panelHidden : STYLE.saveBar,
				},
					h(
						'p',
						{
						role: 'status',
						style: failed ? STYLE.messageError : STYLE.message,
						},
						failed
						? failDetail === ''
							? t('saveFailed')
							: `${t('saveFailed')} (${failDetail})`
						: conflicted
							? t('saveConflictTabs')
						: saving
							? t('saving')
						: TAB_GROUPS.some(({ id }) => id !== 'mcp' && tabDirty[id])
							? t('tabUnsaved')
						: !form.writable
							? t('formReadOnly')
						: t('savedUpToDate'),
					),
					form.writable
						? h(
							'div',
							{ style: STYLE.actions },
							!discardable
							? null
							: h(
								'button',
								{
									type: 'button',
									onClick: discard,
									disabled: saving,
									style: { ...STYLE.buttonBase, ...STYLE.buttonSecondary, ...(saving ? STYLE.buttonDisabled : null) },
								},
								t('discard'),
							),
							h(
								'button',
								{
									type: 'button',
									onClick: save,
									disabled: saveDisabled,
									style: { ...STYLE.buttonBase, ...STYLE.buttonPrimary, ...(saveDisabled ? STYLE.buttonDisabled : null) },
								},
								saving ? t('saving') : t('save'),
								),
						)
					: null,
				),
			);
		}

		return {
			inject: ['slots', 'locale', 'layout'],
			apply(ctx) {
				ctx.effect(() => ctx.locale.register(NS, DICTS));
				const baseT = ctx.locale.bind(NS);
				// Manual interface-locale override: "auto" keeps following the
				// DSH app language (baseT); any other value resolves this
				// plugin's own strings from DICTS (zh/en) or the inline
				// EXTRA_UI_DICTS table. Every failure path degrades back to
				// baseT — never a hard error.
				let uiLocale = 'auto';
				const formatUiValue = (text, params) =>
					typeof params === 'object' && params !== null
						? text.replace(/\{(\w+)\}/g, (match, name) =>
							name in params ? String(params[name]) : match,
						)
					: text;
				const warnedUiTags = new Set();
				const dictForUiLocale = (tag) => {
					if (tag === 'en' || tag === 'zh') return DICTS[tag];
					const dict = EXTRA_UI_DICTS[tag];
					if (dict === undefined && !warnedUiTags.has(tag)) {
						warnedUiTags.add(tag);
						console.warn('[dsh-switchman] no inline UI dictionary for locale', tag);
					}
					return dict ?? null;
				};
				const t = (key, params) => {
					if (uiLocale !== 'auto') {
						const text = dictForUiLocale(uiLocale)?.[key];
						if (typeof text === 'string') return formatUiValue(text, params);
					}
					return baseT(key, params);
				};
				/** Apply an interface-locale choice immediately (preview
				 * before the settings write lands) and wake every subscribed
				 * component. All dictionaries are inline, so the switch
				 * paints on the next render — no async gap. */
				const applyUiLocale = (tag) => {
					if (tag === uiLocale) return;
					uiLocale = tag;
					notifyUiLocale();
				};
				// Report the active UI locale to the host half (it decides the
				// question language for the language-preference prompt;
				// fire-and-forget, silent on failure — the host falls back to
				// the settings' locale.preference, then to English). One extra
				// report after 3s covers the startup window where the host
				// routes become ready after this page.
				const reportUiLocale = () =>
					void api.post('ui-locale', {
						locale:
							uiLocale !== 'auto'
								? uiLocale
								: ctx.locale?.getLocale?.().active ?? '',
					});
				reportUiLocale();
				setTimeout(reportUiLocale, 3000);
				// Pick up a saved interface-locale override at startup so the
				// badge and panels already render in it without a settings
				// visit. Fail-open: any error keeps the DSH app language.
				void (async () => {
					try {
						const reply = await api.get('config');
						const tag = reply.value?.values?.uiLocale;
						if (reply.ok && typeof tag === 'string' && tag !== 'auto' && tag !== '') {
							applyUiLocale(tag);
							// The override may have landed after the initial
							// report went out; re-report the effective locale
							// so the host prompt language matches what the
							// user actually sees.
							reportUiLocale();
						}
					} catch {
						/* fail-open: keep the DSH app language */
					}
				})();
				// The session scope hands the badge the standard kit: the open
				// session's id and its live projection face (the model line),
				// plus the sessions service for the un-retained fallback.
				ctx.slots.inject('conversation.session.header.actions', () =>
					ctx.slots.register(
						{
							name: 'conversation.session.header.actions',
							id: 'dsh-switchman-projects',
							order: -10,
						},
						(kit) =>
							h(ProjectFoldersChip, {
								...kit,
								t,
								openProjects: () => {
									requestPanelTab('projects');
									ctx.layout.selectPanel('dsh-switchman');
								},
							}),
					),
				);
				ctx.slots.inject('conversation.session.header.actions', () =>
					ctx.slots.register(
						{
							name: 'conversation.session.header.actions',
							id: 'dsh-switchman',
							order: -9,
						},
						(kit) =>
							h(SwitchmanBadge, {
								...kit,
								locale: ctx.locale,
								t,
							}),
					),
				);
				// Home left-sidebar entry + central panel: the same slot pair
				// the shipped Skills Center row uses. The shell owns the row
				// button, click-to-switch, active highlight, and collapsed
				// tooltip. The sidebar id and the main key must match, and
				// the inject() face becomes the page component's props
				// ({t, locale} — SwitchmanPanelPage forwards them verbatim).
				// order 31 sits directly under the Skills Center row
				// (skill-explorer 30; plugins 0, schedules 10).
				ctx.slots.inject('sidebar.panellist', () =>
					ctx.slots.register(
						{
							name: 'sidebar.panellist',
							id: 'dsh-switchman',
							order: 31,
							label: () => t('panelLabel'),
							locale: NS,
						},
						SwitchmanPanelIcon,
					),
				);
				// The attention dot (unsaved changes, memories to file) rides
				// the same row's trailing corner; the shell renders it inside
				// the row button, so it stays non-interactive and the shell
				// handles the collapsed rail.
				ctx.slots.inject('sidebar.panellist.trailing', () =>
					ctx.slots.register(
						{
							name: 'sidebar.panellist.trailing',
							id: 'dsh-switchman',
							locale: NS,
						},
						(kit) => h(SwitchmanPanelDot, { ...kit, t }),
					),
				);
				ctx.slots.inject('main', () =>
					ctx.slots.register(
						{
							name: 'main',
							key: 'dsh-switchman',
							inject: () => ({ t, locale: ctx.locale, setUiLocale: applyUiLocale }),
						},
						SwitchmanPanelPage,
					),
				);
				// Composer-adjacent vision entry (conversation.input.dock: the
				// full-width list ABOVE the composer card): guidance chip while
				// the current session's model cannot read images, plus reactive
				// auto-conversion of refused image sends into /vision submits.
				// The session scope automatically provides
				// inputActions/useInput/useSession to the registered
				// component; the wrapper forwards that standard kit through
				// alongside the closure-bound t.
				ctx.slots.inject('conversation.input.dock', () =>
					ctx.slots.register(
						{
							name: 'conversation.input.dock',
							id: 'dsh-switchman-vision-hint',
							order: 90,
						},
						(kit) => h(VisionDockEntry, { ...kit, t }),
					),
				);
				// Composer-adjacent intent chip (same dock list, order 89 —
				// one slot above the vision hint's 90): shows where the
				// session's auto-selected model currently routes. Same
				// standard session-kit forwarding as the vision entry.
				ctx.slots.inject('conversation.input.dock', () =>
					ctx.slots.register(
						{
							name: 'conversation.input.dock',
							id: 'dsh-switchman-intent',
							order: 89,
						},
						(kit) => h(IntentDockEntry, { ...kit, t }),
					),
				);				// Trim-pressure chip (same dock list, order 88 — one slot below
				// the intent chip): the fold engine's paid-prompt pressure, the
				// number its nudges/tiers act on. Deliberately NOT the composer
				// context meter's projection — the tooltip explains the domains.
				ctx.slots.inject('conversation.input.dock', () =>
					ctx.slots.register(
						{
							name: 'conversation.input.dock',
							id: 'dsh-switchman-trim',
							order: 88,
						},
						(kit) => h(TrimDockEntry, { ...kit, t }),
					),
				);
				// Composer model label (conversation.input.model.label): the
				// ui-model-selection shell dispatches EVERY model's label
				// through this single-seat component with owner props
				// {provider:{id,name}, model, placement, selected} plus the
				// standard session kit. Single seats render the owner
				// fallback only while UNREGISTERED, so the component itself
				// renders the catalog model name for real providers (see
				// IntentModelLabel).
				ctx.slots.inject('conversation.input.model.label', () =>
					ctx.slots.register({ name: 'conversation.input.model.label' }, (kit) =>
						h(IntentModelLabel, { ...kit, t }),
					),
				);
				// Settings page: one settings.section entry. The restricted
				// dynamic-module runtime has no configForms service, so there
				// is no whileServed gating — the page loads its snapshot from
				// the Host route family on mount.
				ctx.slots.inject('settings.section', () =>
					ctx.slots.register(
						{
							name: 'settings.section',
							id: 'dsh-switchman',
							order: 50,
							label: () => t('settingsTitle'),
						},
						() => h(SwitchmanSettingsPage, { t, locale: ctx.locale, setUiLocale: applyUiLocale }),
					),
				);
				// The same configuration surface on the bundle's own Plugins
				// page card (keyed by package name, rendered between the
				// bundle's description and its rows).
				ctx.slots.inject('plugins.bundle.config', () =>
					ctx.slots.register(
						{
							name: 'plugins.bundle.config',
							key: 'dsh-switchman',
						},
						() => h(SwitchmanSettingsPage, { t, locale: ctx.locale, setUiLocale: applyUiLocale }),
					),
				);
			},
		};
	}
});
