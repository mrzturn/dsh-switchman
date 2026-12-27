// Environment mock for the offline settings-page render (docs/render-kit/).
//
// PRIVACY RULE — every value below is invented sample data. Nothing here is
// read from, or mirrors, a real DSH profile: no tokens or other secrets, no
// local path carrying a user name, no account-bound provider id. Model names
// are public product names; the two provider ids are made up.
//
// The values are picked so that each README's description of its own
// screenshot holds: the output languages sit on the README's language with
// the global scope, the Dispatch tab reads "4/6 pools configured · 2 ranked ·
// mode advice", and the capability ranking anchors glm-5.3 at S and
// glm-5.3-flash at A.
(function () {
	const params = new URLSearchParams(location.search);
	// Interface locale the saved settings carry; 'auto' follows the app language.
	const targetLocale = params.get('locale') || 'auto';
	// Demo DSH app language that resolves 'auto' (the unsuffixed zh capture).
	const APP_LOCALE = 'zh';
	window.__APP_LOCALE__ = APP_LOCALE;

	// Output-language tag each capture sits on, keyed by interface locale.
	const OUTPUT_LANGUAGE = {
		auto: 'zh-CN',
		zh: 'zh-CN',
		'zh-TW': 'zh-TW',
		en: 'en',
		ja: 'ja',
		ko: 'ko',
		de: 'de',
		es: 'es',
		fr: 'fr',
		it: 'it',
		pt: 'pt',
		ru: 'ru',
	};
	const outputLanguage = OUTPUT_LANGUAGE[targetLocale] || 'en';

	// Vendor providers. The ids are the obvious vendor slugs and the display
	// names are public company names, so nothing mirrors a real local profile.
	// Model ids are the vendors' public API names — the latest flagship and the
	// latest economy model of each — as of December 2026.
	const OPENAI = 'openai';
	const ANTHROPIC = 'anthropic';
	const GOOGLE = 'google';
	const ZHIPU = 'zhipu';
	const MOONSHOT = 'moonshot';
	const DEEPSEEK = 'deepseek';
	const ALIBABA = 'alibaba';
	const MINIMAX = 'minimax';

	/** One dispatch route; `effort` only when the route pins a thinking effort. */
	const route = (provider, model, effort) =>
		effort === undefined ? { provider, model } : { provider, model, effort };

	const SETTINGS = {
		// General
		uiLocale: targetLocale,
		langScope: 'global',
		langConversation: outputLanguage,
		langComments: outputLanguage,
		langDocs: outputLanguage,
		// Instructions: short generic Markdown, never a real prompt.
		instructionBeforeSystem:
			'## Working agreement\n\n- Read the files a change touches before editing them.\n- Keep a change the smallest that satisfies the request.',
		instructionAfterSystem: '## Reporting\n\nClose every task with two lines: what changed, and how it was verified.',
		instructionBeforeUser: 'Project context: a TypeScript package with a host half and a web client half, verified with `npm test`.',
		// Dispatch: four lanes configured, two of them ranked by manual order.
		// Economy and mechanical lanes run on the vendors' economy models; main
		// and hard on flagships, hard with a pinned thinking effort.
		poolEconomy: [route(ALIBABA, 'qwen3.8-flash'), route(ZHIPU, 'glm-5.3-flash')],
		poolMechanical: [route(DEEPSEEK, 'deepseek-flash'), route(ALIBABA, 'qwen3.8-flash')],
		poolMain: [route(ANTHROPIC, 'claude-sonnet-5.6')],
		poolHard: [route(OPENAI, 'gpt-6.3-astra')],
		poolVision: [],
		poolReview: [],
		poolEconomyManual: true,
		poolMechanicalManual: true,
		poolMainManual: false,
		poolHardManual: false,
		poolVisionManual: false,
		poolReviewManual: false,
		poolEconomyEfforts: [],
		poolMechanicalEfforts: [],
		poolMainEfforts: [],
		poolHardEfforts: [route(OPENAI, 'gpt-6.3-astra', 'xhigh')],
		poolVisionEfforts: [],
		poolReviewEfforts: [],
		modelRank: [
			{ provider: ANTHROPIC, model: 'claude-opus-5.6', tier: 'S' },
			{ provider: OPENAI, model: 'gpt-6.3-astra', tier: 'S' },
			{ provider: GOOGLE, model: 'gemini-3.8-pro', tier: 'S' },
			{ provider: ZHIPU, model: 'glm-5.4', tier: 'S' },
			{ provider: ZHIPU, model: 'glm-5.3', tier: 'S' },
			{ provider: MOONSHOT, model: 'kimi-k3.1-pro', tier: 'A' },
			{ provider: ALIBABA, model: 'qwen4-max', tier: 'A' },
			{ provider: DEEPSEEK, model: 'deepseek-v4-pro', tier: 'A' },
			{ provider: ANTHROPIC, model: 'claude-sonnet-5.6', tier: 'A' },
			{ provider: ZHIPU, model: 'glm-5.3-flash', tier: 'A' },
			{ provider: DEEPSEEK, model: 'deepseek-flash', tier: 'B' },
			{ provider: ALIBABA, model: 'qwen3.8-flash', tier: 'B' },
			{ provider: ANTHROPIC, model: 'claude-haiku-5.5', tier: 'B' },
			{ provider: GOOGLE, model: 'gemini-3.5-flash-lite', tier: 'C' },
		],
		dispatchEnforce: 'advice',
		// Context watermark: the factory thresholds.
		wmSoftTokens: 80000,
		wmHardTokens: 100000,
		wmForceTokens: 200000,
		wmReadBudgetTokens: 3500,
		wmDenyMode: 'cap',
		wmAutoHandover: true,
		wmHandoffSplit: true,
		costProfileEnabled: true,
		wmSubagentCap: true,
		wmSubagentForceTokens: 0,
		wmSubagentWindowRatio: 0.75,
		wmDynamicEnabled: true,
		wmDynamicTurnsExpected: 3,
		wmDynamicLookback: 6,
		wmDynamicOutPerM: 4,
		wmDynamicAmortization: 1.75,
		wmCacheAdaptive: true,
		// Agent teams
		teamsMode: true,
		syncWhitelist: true,
		// Intent routing: the local decision endpoint the README documents.
		intentEnabled: true,
		intentClassifierRoute: { provider: '', model: '' },
		intentClassifierEffort: '',
		intentClassifierKind: 'systemone',
		intentClassifierEndpoint: 'http://127.0.0.1:11434/v1/systemone',
		intentClassifierSystemoneModel: 'd3:4b-mxfp8',
		intentCandidates: [
			{
				id: 'quick-chat',
				preset: true,
				enabled: true,
				provider: ALIBABA,
				model: 'qwen3.8-flash',
				note: 'Casual conversation, greetings, quick factual or meta questions about the session itself, and follow-up chatter. No code changes and no deep reasoning required; speed and cost matter most.',
				effort: 'high',
			},
			{
				id: 'mechanical-edit',
				preset: true,
				enabled: true,
				provider: DEEPSEEK,
				model: 'deepseek-flash',
				note: 'Small, fully specified changes: renames, typo and formatting fixes, config tweaks, license headers, running a known command, repetitive boilerplate edits. The plan is already given; execution is trivial.',
				effort: 'high',
			},
			{
				id: 'codebase-exploration',
				preset: true,
				enabled: true,
				provider: ZHIPU,
				model: 'glm-5.3-flash',
				note: 'Read-only investigation of the repository: locating code, tracing call paths, grepping symbols, summarizing how a subsystem works, or answering where/how something is implemented. Output is an explanation, not a diff.',
				effort: 'high',
			},
			{
				id: 'general-coding',
				preset: true,
				enabled: true,
				provider: ANTHROPIC,
				model: 'claude-sonnet-5.6',
				note: 'Regular feature work and bug fixing: implementing a clear requirement across a few files, ordinary debugging, writing or updating tests and small scripts. The default lane for hands-on code changes.',
				effort: 'high',
			},
			{
				id: 'deep-reasoning',
				preset: true,
				enabled: true,
				provider: OPENAI,
				model: 'gpt-6.3-astra',
				note: 'Decisions and problems that need careful, long thinking: architecture and design choices, multi-step orchestration, tricky cross-component bugs, algorithmic or concurrency issues, security-sensitive changes, anything with high rework cost if answered shallowly.',
				effort: 'xhigh',
			},
			{
				id: 'code-review',
				preset: true,
				enabled: true,
				provider: ZHIPU,
				model: 'glm-5.4',
				note: 'Reading and judging existing changes or output: diff and PR review, adversarial verification of another agent\'s work, spotting regressions or spec violations, explaining whether and why a change is correct.',
				effort: 'high',
			},
			{
				id: 'docs-writing',
				preset: true,
				enabled: true,
				provider: GOOGLE,
				model: 'gemini-3.8-flash',
				note: 'Producing or polishing prose: documentation, READMEs, changelogs, commit messages, translation between languages, tone and clarity improvements. Language quality matters more than reasoning depth.',
				effort: 'high',
			},
			{
				id: 'vision-input',
				preset: true,
				enabled: true,
				provider: MINIMAX,
				model: 'MiniMax-M4',
				note: 'Turns whose input includes screenshots, photos, diagrams, charts, or UI mockups that must be visually interpreted to proceed.',
				effort: 'high',
			},
		],
		intentCacheTtlSeconds: 300,
		intentSwitchConfidence: 80,
		intentTimeoutMs: 60000,
		intentHistoryMessages: 6,
		intentHistoryMaxChars: 1200,
		intentContextWindow: 250000,
		intentFallbackRoute: route(MOONSHOT, 'kimi-k3.1-pro', 'high'),
		// Constraints
		constraintsEnabled: true,
		skillRegistryDir: '',
		poolFeedbackEnabled: true,
		dispatchStatsEnabled: true,
		poolDifferentiationEnabled: true,
		editFeedbackEnabled: true,
		// Context trim
		trimEnabled: true,
		trimMode: 'auto',
		trimGrowthTokens: 22500,
		trimIncrementTokens: 55000,
		trimPressurePercent: 45,
		trimEmergencyPercent: 90,
		trimAdvisoryPercent: 50,
		trimAdvisoryCriticalPercent: 80,
		trimCriticalRelief: true,
		trimAdvisoryRepeatMs: 120000,
		trimVerboseLog: true,
		trimWindowTokens: 0,
		trimProtectedTail: 6,
		trimMaxFoldsPerHour: 30,
		trimSideModel: { provider: '', model: '' },
		trimFoldFallbackModel: route(DEEPSEEK, 'deepseek-flash'),
		trimLadderEnabled: true,
		trimProtectTaskIntent: true,
		trimLadderT2Tokens: 8000,
		trimLadderT2MinBlocks: 3,
		trimLadderT3Tokens: 6000,
		trimLadderT3MinBlocks: 2,
		trimBudgetEnabled: true,
		compressBudgetRatio: 0.5,
		trimStateDir: '',
		surfaceFold: true,
	};

	// Model catalog: the wire shape indexCatalog consumes
	// ({ id, name?, models: [{ id, name?, reasoning?: { efforts } }] }).
	// Efforts follow the host's wire shape (host/routes.js resolveModelInfo):
	// an array of { id, name } objects, never bare strings.
	const model = (id, ...effortIds) => ({ id, name: id, reasoning: { efforts: effortIds.map((e) => ({ id: e, name: e })) } });

	const CATALOG = {
		groups: [
			{
				id: OPENAI,
				name: 'OpenAI',
				models: [
					model('gpt-6.3-astra', 'low', 'medium', 'high', 'xhigh'),
					model('gpt-6.2-sol', 'low', 'medium', 'high', 'xhigh'),
					model('gpt-6-luna', 'low', 'medium', 'high', 'xhigh'),
				],
			},
			{
				id: ANTHROPIC,
				name: 'Anthropic',
				models: [
					model('claude-opus-5.6', 'low', 'medium', 'high', 'max'),
					model('claude-sonnet-5.6', 'low', 'medium', 'high', 'max'),
					model('claude-haiku-5.5', 'low', 'medium', 'high', 'max'),
				],
			},
			{
				id: GOOGLE,
				name: 'Google',
				models: [
					model('gemini-3.8-pro', 'low', 'medium', 'high'),
					model('gemini-3.8-flash', 'minimal', 'low', 'medium', 'high'),
					model('gemini-3.5-flash-lite', 'minimal', 'low', 'medium', 'high'),
				],
			},
			{
				id: ZHIPU,
				name: 'Zhipu AI',
				models: [
					model('glm-5.4', 'medium', 'high', 'xhigh', 'max'),
					model('glm-5.3', 'medium', 'high', 'xhigh', 'max'),
					model('glm-5.3-flash', 'low', 'medium', 'high', 'xhigh', 'max'),
				],
			},
			{
				id: MOONSHOT,
				name: 'Moonshot AI',
				models: [
					model('kimi-k3.1-pro', 'low', 'medium', 'high'),
					model('kimi-k3', 'low', 'medium', 'high'),
				],
			},
			{
				id: DEEPSEEK,
				name: 'DeepSeek',
				models: [
					model('deepseek-v4-pro', 'high', 'max'),
					model('deepseek-flash', 'high', 'max'),
				],
			},
			{
				id: ALIBABA,
				name: 'Alibaba Cloud',
				models: [
					model('qwen4-max', 'low', 'medium', 'high'),
					model('qwen3.8-max', 'low', 'medium', 'high'),
					model('qwen3.8-flash', 'low', 'medium', 'high'),
				],
			},
			{
				id: MINIMAX,
				name: 'MiniMax',
				models: [
					model('MiniMax-M4', 'low', 'medium', 'high'),
					model('MiniMax-M3.1-Flash', 'low', 'medium', 'high'),
				],
			},
		],
		failures: [],
	};

	const AUTHORIZED = {
		enabled: true,
		routes: [
			route(GOOGLE, 'gemini-3.8-pro'),
			route(ALIBABA, 'qwen4-max'),
			route(MOONSHOT, 'kimi-k3.1-pro'),
			...SETTINGS.modelRank.map(({ provider, model }) => route(provider, model)),
		],
	};

	// MCP sheet and inventory. env / headers stay empty: that is where real
	// credentials would sit, and the sample servers need none.
	const MCP_ENTRIES = {
		filesystem: {
			transport: 'stdio',
			command: 'npx',
			args: ['-y', '@modelcontextprotocol/server-filesystem', '/home/demo/project'],
			env: {},
			enabled: true,
			toolLoading: 'eager',
			startupTimeoutMs: 20000,
		},
		'docs-search': {
			transport: 'streamable-http',
			url: 'https://mcp.example.com/mcp',
			headers: {},
			enabled: true,
			toolLoading: 'eager',
			startupTimeoutMs: 20000,
		},
		git: {
			transport: 'stdio',
			command: 'uvx',
			args: ['mcp-server-git'],
			env: {},
			enabled: false,
			toolLoading: 'eager',
			startupTimeoutMs: 20000,
		},
	};
	const MCP_STATUS = {
		filesystem: { state: 'connected', toolCount: 11 },
		'docs-search': { state: 'connecting' },
		git: { state: 'disabled' },
	};
	const MCP = {
		available: true,
		servers: MCP_ENTRIES,
		views: Object.keys(MCP_ENTRIES).map((name) => ({ name, status: MCP_STATUS[name] })),
	};
	const MCP_INVENTORY = {
		available: true,
		servers: [
			...Object.keys(MCP_ENTRIES).map((name) => ({
				name,
				source: 'config',
				enabled: MCP_ENTRIES[name].enabled,
				removable: true,
				entry: MCP_ENTRIES[name],
				status: MCP_STATUS[name],
			})),
			// Present only in the inventory (the capture's ready signal).
			{ name: 'browser-control', source: 'plugin', enabled: true, removable: false, entry: null, status: { state: 'connected', toolCount: 24 } },
		],
	};

	// Skills sheet: the wire shape readSkillSheet answers. Paths are neutral.
	const SKILL_ITEM = {
		origin: 'registry',
		builtin: true,
		provider: '',
		source: 'dsh-switchman',
		path: '',
		invocation: { modelInvocable: true, userInvocable: true },
		enabled: true,
		invocable: true,
		handwritten: false,
		toggleable: true,
		deletable: false,
		locked: '',
	};
	const fileSkill = (path, origin, extra) => ({
		...SKILL_ITEM,
		origin,
		builtin: false,
		source: origin,
		path,
		deletable: true,
		...extra,
	});
	const SKILLS = {
		available: true,
		disabled: ['pdf-export'],
		roots: [],
		items: [
			{
				...SKILL_ITEM,
				name: 'advisory-modes',
				description: 'Five on-demand advisory responses, each with a fixed output structure.',
				content: '---\nname: advisory-modes\ndescription: Five on-demand advisory responses, each with a fixed output structure.\n---\n\nClarify first, backplan from the goal, expert lens, decision table, mine the material.',
				whenToUse: 'When the user names one of the five modes.',
			},
			{
				...SKILL_ITEM,
				name: 'sharp-review',
				description: 'Adversarial review of an idea, plan, design, argument, or decision.',
				content: '---\nname: sharp-review\ndescription: Adversarial review of an idea, plan, design, argument, or decision.\n---\n\nFrame, attack, overlook, find alternative paths, pre-mortem, verdict.',
				whenToUse: 'When the user asks to poke holes, find flaws, or stress-test.',
			},
			{
				...fileSkill('', 'plugin', {
					provider: 'sample-plugin',
					source: 'sample-plugin',
					name: 'deploy-helper',
					description: 'Guides a staged rollout for the sample-plugin service.',
					content: '',
					whenToUse: 'When the user asks to roll out the sample-plugin service.',
					toggleable: false,
					deletable: false,
					locked: 'plugin',
				}),
			},
			fileSkill('/home/demo/project/.agents/skills/api-mock/SKILL.md', 'project-agents', {
				name: 'api-mock',
				description: 'Stubs a REST backend from an OpenAPI file for local front-end work.',
				content: '---\nname: api-mock\ndescription: Stubs a REST backend from an OpenAPI file for local front-end work.\n---\n\nGenerate a stub server from the spec and print the base URL.',
				whenToUse: 'When the front-end needs a backend that is not ready yet.',
			}),
			fileSkill('~/.agents/skills/pdf-export/SKILL.md', 'user-agents', {
				name: 'pdf-export',
				description: 'Renders Markdown notes to PDF with a fixed house style.',
				content: '---\nname: pdf-export\ndescription: Renders Markdown notes to PDF with a fixed house style.\n---\n\ndisabled: true\n\nConvert the notes and save the PDF next to the source.',
				whenToUse: 'When the user asks for a PDF of a Markdown document.',
				enabled: false,
				invocable: false,
			}),
			fileSkill('~/.dsh/skills/release-notes/SKILL.md', 'user-dsh', {
				name: 'release-notes',
				description: 'Drafts bilingual release notes from the commit log.',
				content: '---\nname: release-notes\ndescription: Drafts bilingual release notes from the commit log.\n---\n\nGroup the commits by kind and write one English and one Chinese paragraph.',
				whenToUse: 'When a release is being prepared.',
			}),
		],
	};

	// Host routes the settings page reads. Every other resource answers an
	// empty object, as the status widgets expect for "nothing to report".
	const ROUTES = {
		config: { values: SETTINGS, whitelistSync: null },
		models: CATALOG,
		authorized: AUTHORIZED,
		mcp: MCP,
		'mcp-inventory': MCP_INVENTORY,
		skills: SKILLS,
		// Memory manager: one synthetic project beside global, two entries.
		// Keyed with the `memory/` prefix: the project-folders collection below
		// also ends in `projects`, and the fetch mock keys by path suffix.
		'memory/projects': {
			projects: [
				// Shape of GET memory/projects (host/memory/routes.js): every row
				// carries its inbox count and the memory-language fields.
				// `registered` is the host's word on whether the row takes a
				// memory-language setting (false: a folder the registry does not
				// know); `title` is the DSH workspace whose main directory
				// resolves to the row. `candidates` lists the workspaces whose
				// project has no memory yet: the create form's project choices.
				{ key: 'global', path: '', lastCwd: '', lastSeenAt: '', registered: true, global: true, inbox: 0, memoryLanguage: 'en', effectiveLanguage: 'en', title: '' },
				{
					key: 'demo-project-0123456789abcdef',
					path: '/home/demo/project',
					lastCwd: '/home/demo/project',
					lastSeenAt: '2026-12-25T12:00:00+08:00',
					registered: true,
					global: false,
					inbox: 2,
					memoryLanguage: '',
					effectiveLanguage: 'en',
					title: 'demo-project',
				},
			],
			candidates: [{ key: 'demo-api-0123456789abcdef', path: '/home/demo/api', title: 'demo-api' }],
		},
		// GET | PUT memory/language: the stored setting and the one it resolves to.
		'memory/language': { project: 'demo-project-0123456789abcdef', memoryLanguage: '', effectiveLanguage: 'en' },
		// Project folders: the demo workspace with one read-only related folder
		// and one DSH-native (0.4) resource.
		projects: {
			projects: [
				{
					workspace: { id: 'ws-demo', title: 'demo-project' },
					mainPath: '/home/demo/project',
					folders: [
						{ path: '/home/demo/api', level: 'read-only', native: false },
						{ path: '/home/demo/docs', level: 'editable', native: true },
					],
					updated: 1,
				},
			],
		},
		memory: {
			entries: [
				{ name: 'release-notes-style', type: 'project', description: 'Release notes are bilingual, Keep a Changelog format, one bullet per change.', origin: 'agent', created: '2026-12-20T10:00:00+08:00', updated: '2026-12-24T09:30:00+08:00', pinned: true, status: 'filed', statusBy: 'user', agentSession: '9c1f0f3a', line: "- release-notes-style — Release notes are bilingual, Keep a Changelog format, one bullet per change. (project, agent, 2026-12-24)" },
				{ name: 'preferred-reviewer', type: 'feedback', description: 'Review big diffs with a different model than the author before merging.', origin: 'user', created: '2026-12-18T10:00:00+08:00', updated: '2026-12-21T15:10:00+08:00', pinned: false, status: 'inbox', statusBy: 'user', line: "- preferred-reviewer — Review big diffs with a different model than the author before merging. (feedback, user, 2026-12-21)" },
			],
		},
	};
	window.fetch = async (url) => {
		const resourcePath = String(url).split('?')[0];
		const resource = /\/memory\/projects$/.test(resourcePath)
			? 'memory/projects'
			: /\/memory\/language$/.test(resourcePath)
				? 'memory/language'
				: resourcePath.split('/').pop();
		const own = Object.prototype.hasOwnProperty.call(ROUTES, resource);
		const body = own ? ROUTES[resource] : {};
		return { ok: true, status: 200, json: async () => body };
	};

	// Classic-script ModuleLoader sink: capture the load() definition so the
	// bootstrap in page.html can drive factory(requireMock).apply(ctx).
	window.__ModuleLoader__ = {
		load(def) {
			window.__DSH_DEF__ = def;
		},
	};
})();
