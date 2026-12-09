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

const load = () => {
	try {
		return { React: req('react'), ReactDOM: req('react-dom/client'), JSDOM: req('jsdom').JSDOM };
	} catch {
		return null;
	}
};

const realConsoleError = console.error;

test('settings page: tabs, locales, discard and tab-scoped save render without errors', async (t) => {
	const deps = load();
	if (!deps) {
		t.skip('react / react-dom / jsdom not installed (devDependencies)');
		return;
	}
	const { React, ReactDOM, JSDOM } = deps;
	const dom = new JSDOM('<!doctype html><html><body><div id=root></div></body></html>', { pretendToBeVisual: true });
	const def = (k, v) => Object.defineProperty(global, k, { value: v, configurable: true, writable: true });
	for (const k of ['window', 'document', 'HTMLElement', 'Node', 'MutationObserver', 'getComputedStyle', 'Headers', 'MouseEvent', 'Event']) def(k, dom.window[k]);
	def('navigator', dom.window.navigator);
	global.requestAnimationFrame = (cb) => setTimeout(cb, 0);
	global.cancelAnimationFrame = clearTimeout;
	global.IS_REACT_ACT_ENVIRONMENT = true;
	window.IS_REACT_ACT_ENVIRONMENT = true;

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
	const routes = { models: { groups: [] }, authorized: [], 'vision-state': {}, 'ui-locale': {}, 'handover-state': {}, 'trim-pressure': {}, 'intent-state': {} };
	const posts = [];
	global.fetch = async (url, opts = {}) => {
		const key = decodeURIComponent(String(url)).replace(/^.*api\/dsh-switchman\//, '').split('?')[0];
		if ((opts.method || 'GET') === 'POST') {
			posts.push({ key, body: opts.body ? JSON.parse(opts.body) : null });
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
	const btn = (label) => q('button').find((b) => new RegExp(label).test(b.textContent.trim()));
	const localeSelect = () => q('select').find((s) => [...s.options].some((o) => o.value === 'auto'));
	const renderErrors = () => errors.filter((x) => !x.includes('act('));

	try {
		await act(async () => { reactRoot.render(renderFn()); });
		await settle();
		assert.equal(tabs().length, 7, 'seven tabs: ' + tabs().join('/'));
		assert.equal(visiblePanels(), 1, 'exactly one visible panel after mount');

		// Every UI locale must keep the page mounted (the original bug blanked
		// the page the moment a locale edit produced a draft).
		for (const tag of ['en', 'ja', 'ko', 'ru', 'de', 'fr', 'es', 'it', 'pt', 'zh-TW', 'zh', 'auto']) {
			await setVal(localeSelect(), tag);
			assert.equal(tabs().length, 7, 'locale ' + tag + ': tabs still rendered');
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
		assert.deepEqual(renderErrors(), [], 'no render error overall');
	} finally {
		await act(async () => { reactRoot.unmount(); });
		console.error = realConsoleError;
	}
});
