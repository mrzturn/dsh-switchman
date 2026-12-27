// Memories-to-file dots (client.js): the Memory tab's label and the sidebar
// entry dot read one module-level store. The manager publishes the total
// after every project-list load; a shared poller — started by the first
// subscriber, stopped by the last — keeps it current while the settings
// page is closed, because an agent's `sw_memory_save` lands in the inbox
// meanwhile.
//
// Two layers. The store and the poller are evaluated from the real source
// with fake timers and a fake host, so the refcount and the abandoned-chain
// rule are observed, not read. The dots themselves are rendered with the
// real client.js under jsdom (the settings-interaction.test.mjs harness):
// the page's label dot, the sidebar dot's reasons, and the way both follow
// a manager reload. Optional devDependencies (react / react-dom / jsdom);
// the render test skips without them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const root = path.join(path.dirname(new URL(import.meta.url).pathname), '..', '..');
const req = createRequire(path.join(root, 'package.json'));
const source = readFileSync(path.join(root, 'client.js'), 'utf8');

/** The store and poller slice of client.js, evaluated with the host `fetch`
 *  and a visibility state. Timers are recorded, never run: the tests fire
 *  them by hand. */
function loadStore(fetch, visibilityState = 'visible') {
	const at = source.indexOf('const MEMORY_INBOX_POLL_MS = 10_000;');
	assert.notEqual(at, -1, 'the store slice starts at the interval');
	const end = source.indexOf('\n\t\t/** Attention dot', at);
	assert.ok(end > at, 'the store slice ends before the dot component');
	const timers = new Map();
	let seq = 0;
	const factory = new Function(
		'api',
		'document',
		'setTimeout',
		'clearTimeout',
		`${source.slice(at, end)}\nreturn { memoryInbox, memoryInboxSnapshot, publishMemoryInbox, subscribeMemoryInbox };`,
	);
	const store = factory(
		{ get: fetch },
		{ visibilityState },
		(fn, ms) => {
			timers.set(++seq, { fn, ms });
			return seq;
		},
		(id) => {
			timers.delete(id);
		},
	);
	// A fired timeout is gone in a real event loop; the fake one is removed
	// by hand here, so a map that still held a fired entry would hide a
	// double-chain bug.
	const fire = async () => {
		const [id, timer] = timers.entries().next().value;
		timers.delete(id);
		await timer.fn();
	};
	return { ...store, timers, fire };
}

const reply = (...counts) => ({ ok: true, value: { projects: counts.map((inbox, i) => ({ key: `p${i}`, inbox })) } });
const flush = () => new Promise((resolve) => setImmediate(resolve));
const intervals = (timers) => [...timers.values()].map((timer) => timer.ms);

test('the first subscriber starts one shared poll and the last one stops it', async () => {
	let asks = 0;
	const { subscribeMemoryInbox, timers, memoryInboxSnapshot } = loadStore(async () => {
		asks += 1;
		return reply(0, 2);
	});
	const seen = [];
	const stopA = subscribeMemoryInbox(() => seen.push(memoryInboxSnapshot()));
	const stopB = subscribeMemoryInbox(() => seen.push(memoryInboxSnapshot()));
	assert.equal(asks, 1, 'one request at the first subscription, none for the second');
	assert.equal(memoryInboxSnapshot(), 0, 'the total stays unknown until the answer');
	await flush();
	assert.equal(memoryInboxSnapshot(), 2, 'the rows sum into the total');
	assert.deepEqual(seen, [2, 2], 'every subscriber learns a change once');
	assert.deepEqual(intervals(timers), [10_000], 'one interval for every subscriber');
	stopA();
	stopA();
	assert.equal(timers.size, 1, 'a repeated unsubscribe releases nothing more: a remaining subscriber keeps the poll');
	stopB();
	assert.equal(timers.size, 0, 'the last unsubscribe clears the interval');
});

test('a tick answered after its poll stopped never reschedules; a restart owns the interval', async () => {
	const asks = [];
	const { subscribeMemoryInbox, timers, memoryInboxSnapshot, fire } = loadStore(
		() => new Promise((resolve) => asks.push(resolve)),
	);
	const stop = subscribeMemoryInbox(() => {});
	stop();
	// The first tick is still waiting for its answer when the poll stops.
	asks.pop()(reply(3));
	await flush();
	assert.equal(timers.size, 0, 'an abandoned tick does not reschedule');
	assert.equal(memoryInboxSnapshot(), 3, 'its answer still lands');
	const stopAgain = subscribeMemoryInbox(() => {});
	assert.equal(asks.length, 1, 'a new subscriber starts a new poll');
	asks.pop()(reply(1));
	await flush();
	assert.equal(memoryInboxSnapshot(), 1);
	assert.deepEqual(intervals(timers), [10_000], 'exactly one interval after both answers');
	// The interval asks again and chains itself.
	await fire();
	assert.equal(asks.length, 1, 'the interval fired the next request');
	asks.pop()(reply(1));
	await flush();
	assert.equal(memoryInboxSnapshot(), 1, 'an unchanged total is still the total');
	assert.deepEqual(intervals(timers), [10_000], 'the poll chains');
	stopAgain();
	assert.equal(timers.size, 0);
});

test('a failed read keeps the total, a hidden document skips its turn, a row without a count adds nothing', async () => {
	let next = reply(1, -3, 4);
	const { subscribeMemoryInbox, timers, memoryInboxSnapshot, publishMemoryInbox, fire } = loadStore(async () => next);
	let notified = 0;
	subscribeMemoryInbox(() => {
		notified += 1;
	});
	publishMemoryInbox([{ key: 'a' }, { key: 'b', inbox: 0 }, { key: 'c', inbox: 2.5 }, null]);
	assert.equal(memoryInboxSnapshot(), 0, 'no integer count, no total — and no notification');
	await flush();
	assert.equal(memoryInboxSnapshot(), 5, 'positive integers only');
	assert.equal(notified, 1);
	next = { ok: false, status: 0 };
	await fire();
	await flush();
	assert.equal(memoryInboxSnapshot(), 5, 'a failed read keeps the last total');
	assert.equal(notified, 1, 'and tells nobody');
	// An `ok` reply without a rows array is no answer either: the dot keeps its total.
	publishMemoryInbox(undefined);
	next = { ok: true, value: {} };
	await fire();
	await flush();
	assert.equal(memoryInboxSnapshot(), 5, 'a reply without a rows array keeps the total');
	assert.equal(notified, 1, 'and tells nobody again');
	// Hidden: the turn is skipped, the interval stays — the dot catches up
	// when the window shows again.
	let hiddenAsks = 0;
	const hidden = loadStore(async () => {
		hiddenAsks += 1;
		return reply(5);
	}, 'hidden');
	const stopHidden = hidden.subscribeMemoryInbox(() => {});
	await flush();
	assert.equal(hiddenAsks, 0, 'a hidden document asks nothing');
	assert.deepEqual(intervals(hidden.timers), [10_000], 'but keeps its interval');
	stopHidden();
	assert.equal(hidden.timers.size, 0);
});

// ---- real render ---------------------------------------------------------

const mountDom = () => {
	try {
		const dom = new (req('jsdom').JSDOM)('<!doctype html><html><body><div id=root></div><div id=side></div></body></html>', { pretendToBeVisual: true });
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

test('the Memory tab label and the sidebar entry dot render from the store and follow a manager reload', async (t) => {
	const dom = mountDom();
	if (!dom) {
		t.skip('jsdom not installed (devDependencies)');
		return;
	}
	let React, ReactDOM;
	try {
		React = req('react');
		ReactDOM = req('react-dom/client');
	} catch {
		t.skip('react / react-dom not installed (devDependencies)');
		return;
	}

	let factory = null;
	window.__ModuleLoader__ = { load(mod) { factory = mod.factory; } };
	new Function('window', 'document', 'navigator', source)(window, document, navigator);

	// ---- in-memory host --------------------------------------------------
	const base = { uiLocale: 'auto', langScope: 'project', langConversation: 'zh-CN', langComments: 'en', langDocs: 'en', editFeedbackEnabled: true, intentEnabled: true, intentRoute: '', wmSoftTokens: 80000, wmHardTokens: 100000, wmForceTokens: 200000, teamsEnabled: false, teamsWhitelistSync: false };
	const inbox = { global: 0, demo: 2 };
	const gets = [];
	global.fetch = async (url) => {
		const key = decodeURIComponent(String(url)).replace(/^.*api\/dsh-switchman\//, '').split('?')[0];
		gets.push(key);
		const ok = (value) => ({ ok: true, status: 200, json: async () => JSON.parse(JSON.stringify(value)) });
		if (key === 'config') return ok({ values: base, whitelistSync: null, teamsBundle: null });
		if (key === 'memory/projects')
			return ok({
				projects: [
					{ key: 'global', path: '', lastCwd: '', lastSeenAt: '', registered: true, global: true, inbox: inbox.global, memoryLanguage: 'en', effectiveLanguage: 'en', title: '' },
					{ key: 'demo', path: '/home/demo/project', lastCwd: '/home/demo/project', lastSeenAt: '2026-12-25T12:00:00+08:00', registered: true, global: false, inbox: inbox.demo, memoryLanguage: '', effectiveLanguage: 'en', title: 'demo' },
				],
				candidates: [],
			});
		if (key === 'memory' || key === 'memory/trash') return ok({ entries: [] });
		return { ok: false, status: 404, json: async () => ({}) };
	};
	const dicts = {};
	const format = (text, params) =>
		typeof params === 'object' && params !== null
			? text.replace(/\{(\w+)\}/g, (match, name) => (name in params ? String(params[name]) : match))
			: text;
	const locale = {
		_snap: Object.freeze({ active: 'en', locales: [], revision: 0 }),
		getLocale() {
			return this._snap;
		},
		subscribe() {
			return () => {};
		},
		register(ns, d) {
			dicts[ns] = d;
			return () => {};
		},
		bind(ns) {
			return (key, params) => format((dicts[ns] && dicts[ns][this._snap.active] && dicts[ns][this._snap.active][key]) || key, params);
		},
	};
	const errors = [];
	console.error = (...a) => errors.push(a.map((x) => (x && x.stack) || String(x)).join(' ').slice(0, 900));
	console.warn = () => {};
	const registered = {};
	const ctx = { effect(fn) { fn(); return {}; }, locale, on() {}, emit() {}, slots: { inject(n, f) { f(); }, register(meta, comp) { registered[meta.name] = comp; return () => {}; } }, setTimeout, clearTimeout, setInterval, clearInterval, console };
	const plugin = factory.call({}, (id) => {
		if (id === 'react') return React;
		throw new Error('require ' + id);
	});
	plugin.apply(ctx);
	const renderFn = registered['settings.section'];
	const sidebarFn = registered['sidebar.panellist.trailing'];
	assert.equal(typeof renderFn, 'function', 'settings.section slot must be registered');
	assert.equal(typeof sidebarFn, 'function', 'the sidebar trailing slot must be registered');

	// ---- helpers -----------------------------------------------------------
	const rootEl = document.getElementById('root');
	const sideEl = document.getElementById('side');
	const reactRoot = ReactDOM.createRoot(rootEl);
	const sideRoot = ReactDOM.createRoot(sideEl);
	const { act } = React;
	const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 50)); });
	const click = async (el) => { await act(async () => { el.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true })); }); await settle(); };
	const q = (sel) => [...rootEl.querySelectorAll(sel)];
	const labelDots = () => q('[data-dsh-switchman=memory-inbox-dot]');
	const sideDot = () => sideEl.querySelector('[data-dsh-switchman=panel-dot]');
	const memoryTab = () => q('[role=tab]').find((x) => x.id.endsWith('-tab-memory'));

	try {
		// The General tab is open: the manager never loaded, only the poll
		// has asked — and the label already knows.
		await act(async () => { reactRoot.render(renderFn()); });
		await settle();
		await act(async () => { sideRoot.render(sidebarFn({ size: 16, active: false })); });
		await settle();
		assert.ok(gets.includes('memory/projects'), 'the poll asked for the project list without the memory tab');
		assert.equal(labelDots().length, 1, 'one label dot on the page');
		const dot = labelDots()[0];
		assert.equal(dot.closest('[role=tab]').id, memoryTab().id, 'it sits on the Memory tab');
		assert.equal(dot.getAttribute('aria-label'), '2 memories to file');
		assert.equal(dot.getAttribute('title'), '2 memories to file');
		assert.ok(sideDot(), 'the sidebar entry shows its dot');
		assert.equal(sideDot().getAttribute('data-reason'), 'inbox');
		assert.match(sideDot().textContent, /2 memories to file/);
		assert.doesNotMatch(sideDot().textContent, /unsaved/i);

		// An unsaved edit adds its reason to the same dot.
		const localeSelect = () => q('select').find((s) => [...s.options].some((o) => o.value === 'auto'));
		const select = localeSelect();
		await act(async () => {
			Object.getOwnPropertyDescriptor(dom.window.HTMLSelectElement.prototype, 'value').set.call(select, 'zh');
			select.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
		});
		await settle();
		assert.equal(sideDot().getAttribute('data-reason'), 'unsaved inbox');
		// The select's preview switches the interface language at once.
		assert.match(sideDot().textContent, /unsaved|未保存/i);

		// Everything filed meanwhile: the manager's own project-list load
		// (on opening the tab) publishes the new total at once.
		inbox.demo = 0;
		await click(memoryTab());
		assert.equal(memoryTab().getAttribute('aria-selected'), 'true');
		assert.ok(gets.filter((k) => k === 'memory/projects').length >= 2, 'the manager loaded the list too');
		assert.equal(labelDots().length, 0, 'the label dot is gone once nothing waits');
		assert.equal(sideDot().getAttribute('data-reason'), 'unsaved', 'the sidebar dot keeps the remaining reason');

		// Back on the edited tab, Discard: no reason left, no dot.
		await click(q('[role=tab]')[0]);
		const discard = q('button').find((b) => /Discard|放弃/.test(b.textContent.trim()));
		assert.ok(discard, 'discard is offered while dirty');
		await click(discard);
		assert.equal(sideDot(), null, 'the sidebar dot unmounts without a reason');
		assert.deepEqual(errors.filter((x) => !x.includes('act(')), [], 'no render error');
	} finally {
		await act(async () => { reactRoot.unmount(); sideRoot.unmount(); });
		console.error = realConsoleError;
	}
});
