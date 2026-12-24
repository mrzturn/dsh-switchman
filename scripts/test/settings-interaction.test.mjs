// Settings page interaction regression (real React render under jsdom).
//
// Why this exists: the 2026-12-09 settings-tabs refactor shipped green through
// syntax checks, parse-only type checks and 528 unit tests while the page was
// blank — a splice had eaten the `function discard() {` line, so the first
// edit threw ReferenceError at render time and React unmounted the tree.
// None of those checks render the component. This test does: it mounts the
// real `settings.section` slot with the real client.js, switches every UI
// locale through the real <select>, exercises Discard / Save, and asserts on
// the wire payload and that no render error was logged.
//
// Optional dependencies: react / react-dom / jsdom are devDependencies and are
// loaded dynamically; when absent (e.g. a bare CI checkout) the test skips
// instead of failing. The package keeps zero runtime dependencies.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const req = createRequire(path.join(root, 'package.json'));

// The DOM globals must exist BEFORE react-dom is required: react-dom snapshots
// `canUseDOM` at module load, and without it text inputs fall back to the IE
// polyfill path where an `input` event never reaches onChange (selects still
// work through `change`). The real host has the DOM first, so this mirrors it.
const mountDom = () => {
	try {
		const dom = new (req('jsdom').JSDOM)('<!doctype html><html><body><div id=root></div></body></html>', { pretendToBeVisual: true });
		const def = (k, v) => Object.defineProperty(global, k, { value: v, configurable: true, writable: true });
		for (const k of ['window', 'document', 'HTMLElement', 'Node', 'MutationObserver', 'getComputedStyle', 'Headers', 'MouseEvent', 'Event']) def(k, dom.window[k]);
		def('navigator', dom.window.navigator);
		global.requestAnimationFrame = (cb) => setTimeout(cb, 0);
		global.cancelAnimationFrame = clearTimeout;
		global.IS_REACT_ACT_ENVIRONMENT = true;
		window.IS_REACT_ACT_ENVIRONMENT = true;
		return dom;
	} catch {
		return null;
	}
};

const realConsoleError = console.error;

test('settings page: tabs, locales, discard and tab-scoped save render without errors', async (t) => {
	const dom = mountDom();
	if (!dom) {
		t.skip('jsdom not installed (devDependencies)');
		return;
	}
	let React, ReactDOM;
	try {
		React = req('react'); ReactDOM = req('react-dom/client');
	} catch {
		t.skip('react / react-dom not installed (devDependencies)');
		return;
	}

	// client.js registers its slot component through the DSH module loader.
	let factory = null;
	window.__ModuleLoader__ = { load(mod) { factory = mod.factory; } };

	// Capture the settings component's props (t / locale / setUiLocale) by
	// intercepting the one createElement call that receives them.
	const captured = { current: null };
	const origH = React.createElement;
	const ReactProxy = new Proxy(React, {
		get(target, key) {
			if (key === 'createElement') {
				return function (type, props, ...kids) {
					if (props && props.setUiLocale && props.locale && props.t && typeof type === 'function') captured.current = { type, props };
					return origH.call(React, type, props, ...kids);
				};
			}
			const v = target[key];
			return typeof v === 'function' ? v.bind(target) : v;
		},
	});

	const src = readFileSync(path.join(root, 'client.js'), 'utf8');
	new Function('window', 'document', 'navigator', src)(window, document, navigator);

	// ---- in-memory host --------------------------------------------------
	const base = { uiLocale: 'auto', langScope: 'project', langConversation: 'zh-CN', langComments: 'en', langDocs: 'en', editFeedbackEnabled: true, intentEnabled: true, intentRoute: '', wmSoftTokens: 80000, wmHardTokens: 100000, wmForceTokens: 200000, teamsEnabled: false, teamsWhitelistSync: false };
	let server = JSON.parse(JSON.stringify(base));
	const mcpServers = { demo: { transport: 'stdio', command: 'npx', args: ['-y', 'demo-mcp'], env: {}, cwd: '', enabled: true, toolLoading: 'eager', startupTimeoutMs: 30000 } };
	const mcpViews = [{ name: 'demo', configured: true, status: { state: 'connected', toolCount: 2 } }];
	const routes = {
		models: { groups: [] },
		authorized: [],
		'vision-state': {},
		'ui-locale': {},
		'handover-state': {},
		'trim-pressure': {},
		'intent-state': {},
		mcp: { available: true, servers: mcpServers, views: mcpViews },
		'mcp-status': { available: true, views: mcpViews },
		'mcp-inventory': {
			available: true,
			servers: [{ name: 'demo', source: 'config', enabled: true, removable: true, entry: mcpServers.demo, status: mcpViews[0].status }],
		},
	};
	const posts = [];
	// When set, the next MCP save is refused with 409 and this map (another
	// writer's version), as the host does.
	let mcpConflictMap = null;
	global.fetch = async (url, opts = {}) => {
		const key = decodeURIComponent(String(url)).replace(/^.*api\/dsh-switchman\//, '').split('?')[0];
		if ((opts.method || 'GET') === 'POST') {
			posts.push({ key, body: opts.body ? JSON.parse(opts.body) : null });
			if (key === 'mcp') {
				if (mcpConflictMap !== null) {
					const servers = mcpConflictMap;
					mcpConflictMap = null;
					return { ok: false, status: 409, json: async () => ({ servers }) };
				}
				return { ok: true, status: 200, json: async () => ({ servers: opts.body ? JSON.parse(opts.body).servers : null, views: [] }) };
			}
			if (key === 'mcp-probe') return { ok: true, status: 200, json: async () => ({ result: { ok: true, toolNames: ['echo'], truncated: false, durationMs: 7 } }) };
			if (key === 'mcp-restart') return { ok: true, status: 200, json: async () => ({}) };
			// The inventory writes answer with the fresh inventory, like the host.
			if (key === 'mcp-toggle' || key === 'mcp-update' || key === 'mcp-delete')
				return { ok: true, status: 200, json: async () => ({ available: true, servers: routes['mcp-inventory'].servers }) };
			if (key === 'config') server = JSON.parse(JSON.stringify(opts.body ? JSON.parse(opts.body).values : server));
			return { ok: true, status: 200, json: async () => ({ values: server }) };
		}
		const r = key === 'config' ? { values: server, whitelistSync: null, teamsBundle: null } : routes[key];
		return r === undefined ? { ok: false, status: 404, json: async () => ({}) } : { ok: true, status: 200, json: async () => JSON.parse(JSON.stringify(r)) };
	};
	const dicts = {};
	const locale = {
		_snap: Object.freeze({ active: 'zh', locales: [], revision: 0 }),
		getLocale() { return this._snap; },
		subscribe() { return () => {}; },
		register(ns, d) { dicts[ns] = d; return () => {}; },
		bind(ns) { return (key) => (dicts[ns] && dicts[ns][this._snap.active] && dicts[ns][this._snap.active][key]) || key; },
	};
	const errors = [];
	console.error = (...a) => errors.push(a.map((x) => (x && x.stack) || String(x)).join(' ').slice(0, 900));
	console.warn = () => {};
	const registered = {};
	const ctx = { effect(fn) { fn(); return {}; }, locale, on() {}, emit() {}, slots: { inject(n, f) { f(); }, register(meta, comp) { registered[meta.name] = comp; return () => {}; } }, setTimeout, clearTimeout, setInterval, clearInterval, console };
	const plugin = factory.call({}, (id) => { if (id === 'react') return ReactProxy; throw new Error('require ' + id); });
	plugin.apply(ctx);
	const renderFn = registered['settings.section'];
	assert.equal(typeof renderFn, 'function', 'settings.section slot must be registered');

	// ---- helpers -----------------------------------------------------------
	const rootEl = document.getElementById('root');
	const reactRoot = ReactDOM.createRoot(rootEl);
	const { act } = React;
	const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 50)); });
	const fire = (el, type) => el.dispatchEvent(new dom.window.Event(type, { bubbles: true }));
	const click = async (el) => { await act(async () => { el.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true })); }); await settle(); };
	const setVal = async (el, v) => {
		await act(async () => {
			const proto = el instanceof dom.window.HTMLSelectElement ? dom.window.HTMLSelectElement.prototype : dom.window.HTMLInputElement.prototype;
			Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, v);
			fire(el, 'input'); fire(el, 'change');
		});
		await settle();
	};
	const q = (sel) => [...rootEl.querySelectorAll(sel)];
	const tabs = () => q('[role=tab]').map((x) => x.textContent.trim());
	const visiblePanels = () => q('[role=tabpanel]').filter((x) => x.style.display !== 'none').length;
	// jsdom has no layout: "shown" means neither the element nor an ancestor is display:none.
	const shown = (el) => el !== undefined && el !== null && el.closest('[style*="display: none"]') === null;
	const btn = (label) => q('button').find((b) => new RegExp(label).test(b.textContent.trim()));
	const localeSelect = () => q('select').find((s) => [...s.options].some((o) => o.value === 'auto'));
	const renderErrors = () => errors.filter((x) => !x.includes('act('));

	try {
		await act(async () => { reactRoot.render(renderFn()); });
		await settle();
		assert.equal(tabs().length, 8, 'eight tabs: ' + tabs().join('/'));
		assert.equal(visiblePanels(), 1, 'exactly one visible panel after mount');

		// Every UI locale must keep the page mounted (the original bug blanked
		// the page the moment a locale edit produced a draft).
		for (const tag of ['en', 'ja', 'ko', 'ru', 'de', 'fr', 'es', 'it', 'pt', 'zh-TW', 'zh', 'auto']) {
			await setVal(localeSelect(), tag);
			assert.equal(tabs().length, 8, 'locale ' + tag + ': tabs still rendered');
			assert.equal(visiblePanels(), 1, 'locale ' + tag + ': one visible panel');
			assert.ok(rootEl.textContent.trim().length > 1000, 'locale ' + tag + ': panel has content');
		}
		assert.deepEqual(renderErrors(), [], 'no render error across locale switches');

		await setVal(localeSelect(), 'zh');
		const discardBtn = btn('放弃|Discard');
		assert.ok(discardBtn && !discardBtn.disabled, 'discard present and enabled once dirty');
		await click(discardBtn);
		assert.equal(localeSelect().value, 'auto', 'discard restores the select to its loaded value');

		await setVal(localeSelect(), 'en');
		const saveBtn = btn('保存|Save');
		assert.ok(saveBtn && !saveBtn.disabled, 'save present and enabled when dirty');
		await click(saveBtn);
		const cfg = posts.filter((p) => p.key === 'config');
		assert.equal(cfg.length, 1, 'one config POST');
		const body = cfg[0].body;
		assert.ok(Object.keys(body.expected).length >= Object.keys(base).length, 'fence carries the full expected snapshot');
		assert.equal(body.values.uiLocale, 'en', 'payload carries the edited field');
		assert.equal(body.values.wmForceTokens, 200000, 'payload keeps fields owned by other tabs intact');
		assert.equal(body.values.langDocs, 'en', 'payload keeps language fields intact');

		for (const name of tabs()) {
			const tb = q('[role=tab]').find((x) => x.textContent.trim() === name);
			await click(tb);
			assert.equal(tb.getAttribute('aria-selected'), 'true', 'tab ' + name + ' selected');
			assert.equal(visiblePanels(), 1, 'tab ' + name + ': one visible panel');
		}

	// ---- MCP tab: the inventory block on top lists, edits, tests, and
	// saves a configured server at once; the sheet below only adds (draft,
	// probe, own fenced save), and a saved card leaves the sheet for the
	// inventory. The page save bar stays hidden throughout.
	const mcpEl = () => q('[data-dsh-switchman=mcp]')[0];
	const shownButtons = (label) => q('button').filter((b) => new RegExp(label).test(b.textContent.trim()) && shown(b));
	const inventoryEl = () => mcpEl().querySelector('[data-dsh-switchman=mcp-inventory]');
	const rowOf = (name) => mcpEl().querySelector(`[data-dsh-switchman-mcp-inventory=${name}]`);
	const rowButton = (name, label) => [...rowOf(name).querySelectorAll('button')].find((b) => new RegExp(label).test(b.textContent.trim()) && shown(b));
	assert.ok(shown(mcpEl()), 'MCP tab is the active panel after the tab walk');
	assert.ok(inventoryEl() !== null, 'the inventory block is rendered on top');
	assert.ok(inventoryEl().textContent.includes('demo'), 'the inventory lists the configured servers');
	assert.ok(/connected|已连接/.test(inventoryEl().textContent), 'the inventory shows the live status');
	assert.equal(mcpEl().querySelector('[data-dsh-switchman-mcp=demo]'), null, 'a configured server has no card in the sheet below');
	assert.equal(posts.filter((p) => p.key === 'config').length, 1, 'the MCP tab never posts the switchman config');
	assert.equal(shownButtons('保存|Save').length, 1, 'only the sheet save button is shown while no form is open');
	assert.ok(shownButtons('保存|Save')[0].closest('[data-dsh-switchman=mcp]') !== null, 'that save button belongs to the MCP panel');
	assert.equal(shownButtons('保存|Save')[0].disabled, true, 'the sheet save is disabled while the draft is clean');

	// A connected server wears the green check; Rescan spins, then says
	// beside the button how the scan went.
	assert.equal(rowOf('demo').querySelector('[role=img]')?.textContent, '✓', 'a connected server is marked healthy');
	const rescanButton = () => [...inventoryEl().querySelectorAll('button')].find((b) => /重新扫描|Rescan/.test(b.textContent.trim()) && shown(b));
	const inventoryStatus = () => q('[role=status]').filter((el) => inventoryEl().contains(el)).map((el) => el.textContent.trim());
	await click(rescanButton());
	await settle();
	assert.ok(inventoryStatus().some((text) => /重新扫描完成|Rescan complete/.test(text) && /\b1\b/.test(text)), 'the rescan reports its result and the row count');
	assert.equal(rescanButton().querySelector('svg'), null, 'the spinner leaves once the scan landed');

	// Edit in the inventory: the form opens on the row, saves the entry
	// behind its fence at once, and folds.
	await click(rowButton('demo', '编辑|Edit'));
	await setVal(rowOf('demo').querySelector('[id$="-command"]'), 'npx-demo');
	const update = () => posts.filter((p) => p.key === 'mcp-update').at(-1);
	assert.equal(update(), undefined, 'nothing is posted while the form is only edited');
	await click(rowButton('demo', '保存|Save'));
	assert.deepEqual(update().body, { name: 'demo', expected: mcpServers.demo, entry: { ...mcpServers.demo, command: 'npx-demo' } }, 'the inventory saves the edited entry behind its fence');
	assert.ok(/demo: (Saved|已保存)/.test(inventoryEl().textContent), 'the inventory reports the save');
	assert.equal(rowOf('demo').querySelector('form'), null, 'the form folds after saving');

	// Add in the sheet: the draft card is probed as a draft and saved
	// through the fenced route; the saved card leaves the sheet.
	const sheetInputs = () => [...mcpEl().querySelectorAll('input')].filter((x) => !inventoryEl().contains(x) && shown(x));
	await setVal(sheetInputs()[0], 'extra');
	await click(shownButtons('^(Add|添加)$')[0]);
	assert.ok(mcpEl().querySelector('[data-dsh-switchman-mcp=extra]') !== null, 'the new server opens as a draft card in the sheet');
	await setVal(mcpEl().querySelector('[id$="-extra-command"]'), 'npx-extra');
	const sheetSave = () => shownButtons('保存|Save').find((b) => b.textContent.trim() === 'Save' || b.textContent.trim() === '保存');
	assert.equal(shownButtons('保存|Save').length, 1, 'still only the sheet save is shown for a draft card');
	assert.equal(shownButtons('保存|Save')[0].disabled, false, 'the sheet save is enabled once the draft is dirty');
	assert.ok(q('[role=tab]').find((x) => x.textContent.trim() === 'MCP').children.length > 0, 'dirty MCP tab shows the unsaved dot');
	const cardProbe = [...mcpEl().querySelector('[data-dsh-switchman-mcp=extra]').querySelectorAll('button')].find((b) => /检测|Test/.test(b.textContent.trim()));
	await click(cardProbe);
	const probePost = posts.filter((p) => p.key === 'mcp-probe').at(-1);
	assert.equal(probePost.body.name, 'extra', 'the draft card probes the new server');
	assert.equal(probePost.body.entry.command, 'npx-extra', 'the probe carries the draft entry');
	assert.ok(/Test passed|检测通过/.test(mcpEl().textContent), 'probe result is rendered');
	await click(shownButtons('保存|Save')[0]);
	const mcpPost = posts.filter((p) => p.key === 'mcp').at(-1);
	assert.deepEqual(mcpPost.body.expected, mcpServers, 'the sheet save fences on the loaded server map');
	assert.equal(mcpPost.body.servers.extra.command, 'npx-extra', 'the sheet save carries the new entry');
	assert.equal(mcpPost.body.servers.demo.command, mcpServers.demo.command, 'the sheet save leaves the inventory-edited entry to the inventory');
	assert.ok(q('[role=status]').some((x) => shown(x) && /^(Saved|已保存)$/.test(x.textContent.trim())), 'the sheet save reports success');
	assert.equal(mcpEl().querySelector('[data-dsh-switchman-mcp=extra]'), null, 'the saved card leaves the sheet');
	assert.equal(shownButtons('保存|Save')[0].disabled, true, 'the sheet save is disabled again after saving');
	assert.equal(posts.filter((p) => p.key === 'config').length, 1, 'the MCP saves never touched the switchman config route');

	// ---- 409 on a draft add: the draft is rebased onto the current map, so
	// the second save carries the user's new server and keeps the other
	// writer's entry.
	const other = { transport: 'streamable-http', url: 'https://example.test/mcp', headers: {}, enabled: true, toolLoading: 'eager', startupTimeoutMs: 30000 };
	const live = { demo: mcpServers.demo, other };
	await setVal(sheetInputs()[0], 'mine');
	await click(shownButtons('^(Add|添加)$')[0]);
	await setVal(mcpEl().querySelector('[id$="-mine-command"]'), 'npx-mine');
	mcpConflictMap = live;
	await click(shownButtons('保存|Save')[0]);
	assert.ok(/changed elsewhere|已被其它页面修改/.test(mcpEl().textContent), 'the conflict notice is shown');
	assert.ok(mcpEl().querySelector('[data-dsh-switchman-mcp=mine]') !== null, 'the user\'s new card is still pending after the rebase');
	const again = shownButtons('保存|Save')[0];
	assert.equal(again.disabled, false, 'the sheet save stays enabled after the rebase');
	await click(again);
	const rebased = posts.filter((p) => p.key === 'mcp').at(-1);
	assert.deepEqual(rebased.body.expected, live, 'the second save fences on the current map');
	assert.deepEqual(rebased.body.servers.other, other, 'the other writer\'s entry survives untouched');
	assert.equal(rebased.body.servers.mine.command, 'npx-mine', 'only the user\'s new server is written');
	assert.deepEqual(rebased.body.servers.demo, mcpServers.demo, 'the untouched entry follows the current map');
		assert.deepEqual(renderErrors(), [], 'no render error overall');
	} finally {
		await act(async () => { reactRoot.unmount(); });
		console.error = realConsoleError;
	}
});
