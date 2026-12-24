// MCP sheet regression: the host half (host/mcp.js) and the text helpers of
// the client half (client.js MCP block).
//
// The MCP tab edits DSH's own mcp-manager `servers` map through the
// ConfigEditor behind an optimistic fence, and probes drafts without mounting
// them. These functions are the only code between the route and the manager,
// so their contract is pinned here with a fake ctx: normalization and
// rejection rules, key-order-insensitive fence comparison, 409 payload,
// passthrough of fields the sheet does not edit, and which service each
// operation addresses.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import {
	MAX_TIMER_DELAY_MS,
	McpSheetError,
	SERVER_NAME_PATTERN,
	canonical,
	clientConfigOf,
	deleteMcpServer,
	inventoryViewOf,
	managerEntry,
	normalizeEntry,
	normalizeServers,
	probeMcpServer,
	readMcpInventory,
	readMcpSheet,
	restartMcpServer,
	sameServers,
	saveMcpSheet,
	toggleMcpServer,
	updateMcpServer,
} from '../../host/mcp.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

const STDIO = { transport: 'stdio', command: 'npx', args: ['-y', 'demo-mcp'], env: { TOKEN: 'x' }, cwd: '/tmp' };
const HTTP = { transport: 'streamable-http', url: 'https://example.test/mcp', headers: { Authorization: 'Bearer t' } };

/** Reject helper: the result carries ok:false plus a message matching `re`. */
const issue = (result, re) => {
	assert.equal(result.ok, false, 'expected a rejection, got ' + JSON.stringify(result));
	assert.match(result.error, re);
};

/** A fake host context: `ctx.get(name)` resolves through `services`. */
const makeCtx = (services) => ({ get: (name) => services[name] });

/** A fake profile: ConfigEditor with one manager row plus an mcp-manager. */
const makeProfile = ({ row = {}, live = undefined, views = [], calls = {} } = {}) => {
	const entry = { options: { id: 'mcp-manager', name: '@deepseek-ai/dsh-mcp-manager', config: row } };
	const editor = {
		entries: () => [entry],
		edit: async (target, change) => {
			calls.edit ??= [];
			calls.edit.push({ target, change });
			// Persist like the real editor does, so a re-read sees the write.
			entry.options.config = await change(entry.options.config, {});
		},
	};
	const manager = {
		config: { servers: { get: () => live } },
		list: () => views,
		probe: async (name, options) => {
			calls.probe = { name, options };
			return { ok: true, toolNames: ['echo'], truncated: false, durationMs: 3 };
		},
		restart: async (name) => {
			calls.restart = name;
		},
	};
	return { services: { configEditor: editor, mcpManager: manager }, editor, manager, entry, calls };
};

test('mcp sheet: normalizeEntry fills the schema defaults and drops the other transport', () => {
	const stdio = normalizeEntry(STDIO);
	assert.equal(stdio.ok, true);
	assert.deepEqual(stdio.entry, {
		transport: 'stdio',
		command: 'npx',
		args: ['-y', 'demo-mcp'],
		env: { TOKEN: 'x' },
		cwd: '/tmp',
		enabled: true,
		toolLoading: 'eager',
		startupTimeoutMs: 30000,
	});
	const http = normalizeEntry(HTTP);
	assert.equal(http.ok, true);
	assert.deepEqual(http.entry, {
		transport: 'streamable-http',
		url: 'https://example.test/mcp',
		headers: { Authorization: 'Bearer t' },
		enabled: true,
		toolLoading: 'eager',
		startupTimeoutMs: 30000,
	});
	// A bare stdio entry: whitespace trimmed, args/env defaulted, an empty cwd
	// dropped, optional timeouts absent unless given, numbers coerced.
	const bare = normalizeEntry({ transport: 'stdio', command: '  node  ', args: [8080, '--flag'], startupTimeoutMs: 5000 });
	assert.equal(bare.ok, true);
	assert.deepEqual(bare.entry, {
		transport: 'stdio',
		command: 'node',
		args: ['8080', '--flag'],
		env: {},
		enabled: true,
		toolLoading: 'eager',
		startupTimeoutMs: 5000,
	});
	const tuned = normalizeEntry({ ...HTTP, enabled: false, toolLoading: 'on-demand', toolCallTimeoutMs: 1000, closeTimeoutMs: 200 });
	assert.equal(tuned.ok, true);
	assert.equal(tuned.entry.enabled, false);
	assert.equal(tuned.entry.toolLoading, 'on-demand');
	assert.equal(tuned.entry.toolCallTimeoutMs, 1000);
	assert.equal(tuned.entry.closeTimeoutMs, 200);
	// Fields the sheet does not edit ride along only as plain objects.
	const passthrough = normalizeEntry({ ...HTTP, oauth: { scope: 'read' }, reconnect: 'bad', startupTimeoutMs: null });
	assert.equal(passthrough.ok, true);
	assert.deepEqual(passthrough.entry.oauth, { scope: 'read' });
	assert.equal('reconnect' in passthrough.entry, false);
	assert.equal(passthrough.entry.startupTimeoutMs, 30000, 'a null timeout takes the default');
});

test('mcp sheet: normalizeEntry enforces the manager write-time rules', () => {
	issue(normalizeEntry(null), /object/);
	issue(normalizeEntry({ ...STDIO, transport: 'sse' }), /transport must be one of stdio, streamable-http/);
	issue(normalizeEntry({ transport: 'stdio', command: '   ' }), /stdio server requires "command"/);
	issue(normalizeEntry({ ...STDIO, url: 'https://example.test' }), /"url" is not a stdio field/);
	issue(normalizeEntry({ ...STDIO, headers: { a: 'b' } }), /"headers" is not a stdio field/);
	issue(normalizeEntry({ transport: 'streamable-http' }), /streamable-http server requires "url"/);
	issue(normalizeEntry({ ...HTTP, command: 'npx' }), /"command" is not a streamable-http field/);
	issue(normalizeEntry({ ...HTTP, args: ['-y'] }), /"args" is not a streamable-http field/);
	issue(normalizeEntry({ ...HTTP, env: { A: '1' } }), /"env" is not a streamable-http field/);
	issue(normalizeEntry({ ...HTTP, cwd: '/tmp' }), /"cwd" is not a streamable-http field/);
	issue(normalizeEntry({ ...STDIO, args: 'npx' }), /args must be an array/);
	issue(normalizeEntry({ ...STDIO, args: [{}] }), /args must be an array of strings/);
	issue(normalizeEntry({ ...STDIO, env: [] }), /env must be an object/);
	issue(normalizeEntry({ ...HTTP, headers: { a: true } }), /headers\.a must be a string/);
	// The normalizer is total: a malformed stored entry is a rejection, never a
	// throw, so one bad row cannot take the whole sheet down.
	assert.equal(normalizeEntry({ ...STDIO, args: [{}] }).ok, false);
	issue(normalizeEntry({ ...STDIO, oauth: { scope: 'read' } }), /OAuth requires streamable-http/);
	// Keys whose plain assignment would retarget a prototype are refused by name.
	issue(normalizeEntry({ ...STDIO, env: JSON.parse('{"__proto__": "x"}') }), /env\.__proto__ is a reserved key/);
	issue(normalizeEntry({ ...HTTP, headers: JSON.parse('{"__proto__": "x"}') }), /reserved key/);
	issue(normalizeServers(JSON.parse('{"__proto__": {"transport": "stdio", "command": "x"}}')), /server name "__proto__" is reserved/);
	issue(normalizeEntry({ ...STDIO, enabled: 'yes' }), /enabled must be a boolean/);
	issue(normalizeEntry({ ...STDIO, toolLoading: 'lazy' }), /toolLoading must be one of/);
	for (const value of [0, -1, 1.5, '1000', MAX_TIMER_DELAY_MS + 1]) issue(normalizeEntry({ ...STDIO, startupTimeoutMs: value }), /startupTimeoutMs must be an integer/);
	issue(normalizeEntry({ ...HTTP, toolCallTimeoutMs: 0 }), /toolCallTimeoutMs must be an integer/);
	issue(normalizeEntry({ ...HTTP, closeTimeoutMs: Number.MAX_SAFE_INTEGER }), /closeTimeoutMs must be an integer/);
	assert.equal(normalizeEntry({ ...STDIO, startupTimeoutMs: MAX_TIMER_DELAY_MS }).ok, true, 'the timer ceiling itself is accepted');
});

test('mcp sheet: normalizeServers keys entries by a validated server name', () => {
	assert.equal(SERVER_NAME_PATTERN.test('a-b_C9'), true);
	assert.equal(SERVER_NAME_PATTERN.test('a'.repeat(33)), false);
	assert.equal(SERVER_NAME_PATTERN.test('bad name'), false);
	assert.deepEqual(normalizeServers({}), { ok: true, servers: {} });
	issue(normalizeServers([]), /servers must be an object/);
	issue(normalizeServers({ 'bad name': STDIO }), /server name "bad name" must match/);
	issue(normalizeServers({ good: STDIO, broken: { transport: 'stdio' } }), /^servers\.broken: a stdio server requires "command"$/);
	assert.deepEqual(Object.keys(normalizeServers({ good: STDIO }).servers), ['good']);
});

test('mcp sheet: the fence comparison ignores key order only', () => {
	assert.equal(canonical({ b: 1, a: { d: 2, c: 3 } }), '{"a":{"c":3,"d":2},"b":1}');
	assert.equal(canonical([1, { b: 2, a: 3 }]), '[1,{"a":3,"b":2}]');
	assert.equal(canonical(undefined), 'null');
	// The fence normalizes both sides first; sameServers itself does not.
	assert.equal(sameServers({ b: normalizeEntry(HTTP).entry, a: normalizeEntry(STDIO).entry }, { a: normalizeEntry(STDIO).entry, b: normalizeEntry(HTTP).entry }), true, 'key order never counts');
	assert.equal(sameServers({ a: STDIO }, { a: normalizeEntry(STDIO).entry }), false, 'a raw entry differs from its normalized form: callers normalize before fencing');
	assert.equal(sameServers({ a: STDIO }, { a: { ...STDIO, command: 'node' } }), false);
	assert.equal(sameServers({ a: STDIO }, {}), false);
	assert.equal(sameServers({ a: STDIO }, { a: { ...STDIO, args: ['demo-mcp', '-y'] } }), false, 'argv order is significant');
});

test('mcp sheet: clientConfigOf mirrors the manager probe configuration', () => {
	const config = clientConfigOf('demo', normalizeEntry(STDIO).entry);
	assert.deepEqual(config, {
		transport: 'stdio',
		command: 'npx',
		args: ['-y', 'demo-mcp'],
		env: { TOKEN: 'x' },
		cwd: '/tmp',
		serverName: 'demo',
		failOnStartupError: false,
		expandTemplates: true,
		startupTimeoutMs: 30000,
		toolLoading: 'eager',
	});
	const http = clientConfigOf('remote', normalizeEntry({ ...HTTP, toolCallTimeoutMs: 1000, closeTimeoutMs: 50, reconnect: { retries: 2 }, oauth: { scope: 'read' } }).entry);
	assert.equal(http.transport, 'streamable-http');
	assert.equal(http.url, HTTP.url);
	assert.deepEqual(http.headers, HTTP.headers);
	assert.deepEqual(http.oauth, { scope: 'read' });
	assert.deepEqual(http.reconnect, { retries: 2 });
	assert.equal(http.toolCallTimeoutMs, 1000);
	assert.equal(http.closeTimeoutMs, 50);
	assert.equal('command' in http, false);
	assert.equal('startupTimeoutMs' in config, true);
	// Nested records are copied, never shared with the stored entry.
	const entry = normalizeEntry(STDIO).entry;
	clientConfigOf('demo', entry).env.TOKEN = 'changed';
	assert.equal(entry.env.TOKEN, 'x');
});

test('mcp sheet: managerEntry prefers the module name, then the row id', () => {
	const byName = { options: { id: 'other', name: '@deepseek-ai/dsh-mcp-manager' } };
	const byId = { options: { id: 'mcp-manager', name: 'something-else' } };
	assert.equal(managerEntry({ entries: () => [{ options: { id: 'x', name: 'y' } }, byId, byName] }), byName);
	assert.equal(managerEntry({ entries: () => [byId] }), byId);
	assert.equal(managerEntry({ entries: () => [] }), null);
});

test('mcp sheet: readMcpSheet reports why management is unavailable', () => {
	assert.deepEqual(readMcpSheet(makeCtx({})), { available: false, reason: 'no mcp-manager in this profile' });
	const noRow = makeProfile();
	noRow.editor.entries = () => [];
	assert.deepEqual(readMcpSheet(makeCtx(noRow.services)), {
		available: false,
		reason: 'the mcp-manager configuration entry is not addressable in this profile',
	});
	assert.equal(readMcpSheet({ get: undefined }).available, false, 'a ctx without get never throws');
});

test('mcp sheet: readMcpSheet reads the live map first and the row as fallback', () => {
	const live = { demo: { ...STDIO, command: 'node' }, raw: { transport: 'stdio', command: 'uvx' } };
	const profile = makeProfile({
		row: { servers: { demo: STDIO, stale: { transport: 'stdio', command: 'old' } } },
		live,
		views: [{ name: 'demo', configured: true, status: { state: 'connected', toolCount: 2 } }],
	});
	const sheet = readMcpSheet(makeCtx(profile.services));
	assert.equal(sheet.available, true);
	assert.equal(sheet.editor, profile.editor);
	assert.equal(sheet.manager, profile.manager);
	assert.equal(sheet.entry, profile.entry);
	assert.deepEqual(Object.keys(sheet.servers), ['demo', 'raw'], 'the live map wins over the row');
	assert.equal(sheet.servers.demo.command, 'node');
	assert.equal(sheet.servers.demo.enabled, true, 'entries are normalized for display');
	assert.deepEqual(sheet.views, [{ name: 'demo', configured: true, status: { state: 'connected', toolCount: 2 } }]);

	const fallback = makeProfile({ row: { servers: { only: { transport: 'streamable-http', url: 'https://example.test' } } } });
	const fromRow = readMcpSheet(makeCtx(fallback.services));
	assert.deepEqual(Object.keys(fromRow.servers), ['only']);
	assert.equal(fromRow.servers.only.startupTimeoutMs, 30000);

	// An entry the schema rejects is shown raw rather than dropped, and a
	// manager that cannot list never breaks the read.
	const odd = makeProfile({ row: { servers: { weird: { transport: 'sse', url: 'x' } } } });
	odd.manager.list = () => {
		throw new Error('disposed');
	};
	const oddSheet = readMcpSheet(makeCtx(odd.services));
	assert.deepEqual(oddSheet.servers.weird, { transport: 'sse', url: 'x' });
	assert.deepEqual(oddSheet.views, []);

	assert.deepEqual(readMcpSheet(makeCtx(makeProfile().services)).servers, {}, 'no servers anywhere reads as an empty map');
});

test('mcp sheet: saveMcpSheet rejects before touching the editor', async () => {
	await assert.rejects(saveMcpSheet(makeCtx({}), { expected: {}, servers: {} }), (error) => error instanceof McpSheetError && error.status === 503 && /unavailable/.test(error.message));
	const profile = makeProfile();
	await assert.rejects(saveMcpSheet(makeCtx(profile.services), { servers: {} }), (error) => error instanceof McpSheetError && error.status === 400 && /missing expected snapshot/.test(error.message));
	await assert.rejects(saveMcpSheet(makeCtx(profile.services), { expected: { 'bad name': STDIO }, servers: {} }), (error) => error.status === 400 && /invalid expected snapshot/.test(error.message));
	await assert.rejects(saveMcpSheet(makeCtx(profile.services), { expected: {}, servers: { demo: { transport: 'stdio' } } }), (error) => error.status === 400 && /invalid servers: servers\.demo: a stdio server requires "command"/.test(error.message));
	assert.equal(profile.calls.edit, undefined, 'no write reached the editor');
});

test('mcp sheet: saveMcpSheet fences on the loaded map and carries the current one in a 409', async () => {
	const profile = makeProfile({ row: { servers: { demo: STDIO } } });
	const ctx = makeCtx(profile.services);
	await assert.rejects(
		saveMcpSheet(ctx, { expected: {}, servers: { demo: { ...STDIO, command: 'node' } } }),
		(error) => error.status === 409 && /changed since load/.test(error.message) && error.extra?.servers?.demo?.command === 'npx',
	);
	assert.equal(profile.calls.edit, undefined);
	// A raw expected snapshot matches the normalized current map (both sides
	// are normalized before the fence), so this delete is a legitimate save.
	const saved = await saveMcpSheet(ctx, { expected: { demo: STDIO }, servers: {} });
	assert.equal(saved.ok, true);
	assert.deepEqual(saved.servers, {});
});

test('mcp sheet: saveMcpSheet writes the whole map, keeps passthrough fields, and returns the stored sheet', async () => {
	const profile = makeProfile({
		row: { servers: { demo: { ...HTTP, oauth: { scope: 'read' } }, gone: STDIO }, timeout: 5 },
		views: [{ name: 'demo', configured: true, status: { state: 'connecting', attempt: 1 } }],
	});
	profile.editor.edit = async (target, change) => {
		profile.calls.edit = [{ target, change }];
		profile.entry.options.config = await change(profile.entry.options.config, { inheritedFlag: true });
	};
	const result = await saveMcpSheet(makeCtx(profile.services), {
		// `expected` is the loaded map verbatim: it carries the passthrough fields.
		expected: { demo: { ...HTTP, oauth: { scope: 'read' } }, gone: STDIO },
		// The client echoes the draft without the oauth field and drops `gone`.
		servers: { demo: { ...HTTP, headers: { Authorization: 'Bearer new' } }, added: { transport: 'stdio', command: 'uvx' } },
	});
	assert.equal(profile.calls.edit[0].target, profile.entry, 'the edit addresses the manager row');
	const next = await profile.calls.edit[0].change(
		{ servers: { demo: { ...HTTP, oauth: { scope: 'read' } }, gone: STDIO }, timeout: 5 },
		{ inheritedFlag: true, servers: { deep: STDIO } },
	);
	assert.deepEqual(next, { inheritedFlag: true, servers: { demo: result.servers.demo, added: result.servers.added }, timeout: 5 }, 'inherited and current fields survive, servers is replaced whole');
	assert.deepEqual(result.servers.demo.oauth, { scope: 'read' }, 'an unedited field is carried over from the current entry');
	assert.equal(result.servers.demo.headers.Authorization, 'Bearer new');
	assert.equal(result.servers.added.command, 'uvx');
	assert.equal('gone' in result.servers, false);
	assert.deepEqual(result.views, [{ name: 'demo', configured: true, status: { state: 'connecting', attempt: 1 } }]);

	// A manager-side rejection surfaces as 400 with the manager's message.
	const rejecting = makeProfile({ row: { servers: { demo: HTTP } } });
	rejecting.editor.edit = async () => {
		throw new Error('servers.demo: a plugin already registers this server name — rename the entry key');
	};
	await assert.rejects(saveMcpSheet(makeCtx(rejecting.services), { expected: { demo: HTTP }, servers: {} }), (error) => error.status === 400 && /already registers this server name/.test(error.message));
});

test('mcp sheet: the save fence repeats under the editor lock, where another writer lands', async () => {
	// The pre-check sees the row as loaded; another writer commits a change
	// before the editor takes its lock and reconciles. The editor hands that
	// reconciled config to the change callback, and the fence there refuses.
	const profile = makeProfile({ row: { servers: { demo: STDIO } } });
	let written = false;
	profile.editor.edit = async (target, change) => {
		profile.calls.edit = [{ target, change }];
		const next = await change({ servers: { demo: { ...STDIO, command: 'node' } } }, {});
		written = true;
		profile.entry.options.config = next;
	};
	await assert.rejects(
		saveMcpSheet(makeCtx(profile.services), { expected: { demo: STDIO }, servers: {} }),
		(error) => error instanceof McpSheetError && error.status === 409 && error.extra?.servers?.demo?.command === 'node',
	);
	assert.equal(written, false, 'a refused fence never reaches the write');
	assert.deepEqual(profile.entry.options.config, { servers: { demo: STDIO } }, 'the row is untouched');

	// The same callback admits the loaded map: inherited config below the
	// entry's own `servers` key never leaks into the comparison.
	const quiet = makeProfile({ row: { servers: { demo: STDIO } } });
	await saveMcpSheet(makeCtx(quiet.services), { expected: { demo: STDIO }, servers: { demo: { ...STDIO, cwd: '/srv' } } });
	assert.equal(quiet.entry.options.config.servers.demo.cwd, '/srv');

	// A stored entry the normalizer rejects stays raw in the sheet, next to
	// its normalized neighbours, and still fences when echoed back.
	const raw = { transport: 'stdio', command: 'x', args: [{}] };
	const odd = makeProfile({ row: { servers: { bad: raw, good: STDIO } } });
	const sheet = readMcpSheet(makeCtx(odd.services));
	assert.deepEqual(sheet.servers.bad, raw);
	assert.equal(sheet.servers.good.enabled, true);
	const saved = await saveMcpSheet(makeCtx(odd.services), { expected: { bad: raw, good: STDIO }, servers: { good: STDIO } });
	assert.deepEqual(Object.keys(saved.servers), ['good']);
});

test('mcp sheet: probeMcpServer validates a draft through the client host and a name through the manager', async () => {
	const calls = {};
	const config = { serverName: 'demo', transport: 'stdio', command: 'npx' };
	const host = {
		validate: (input, path) => {
			calls.validate = { input, path };
			return config;
		},
		probe: async (probeConfig, options) => {
			calls.hostProbe = { probeConfig, options };
			return { ok: false, stage: 'connect', message: 'spawn npx ENOENT', durationMs: 12 };
		},
	};
	const profile = makeProfile({ row: { servers: { demo: STDIO } } });
	const services = { ...profile.services, mcpClientHost: host };
	const controller = new AbortController();

	const failed = await probeMcpServer(makeCtx(services), { name: ' demo ', entry: { ...STDIO, command: 'node' }, timeoutMs: 1234 }, controller.signal);
	assert.equal(failed.ok, false, 'the probe result is passed through untouched');
	assert.deepEqual(calls.validate.path, ['servers', 'demo']);
	assert.equal(calls.validate.input.serverName, 'demo');
	assert.equal(calls.validate.input.command, 'node');
	assert.equal(calls.validate.input.failOnStartupError, false);
	assert.equal(calls.validate.input.expandTemplates, true);
	assert.equal(calls.hostProbe.probeConfig, config, 'probe receives exactly what validate returned');
	assert.equal(calls.hostProbe.options.timeoutMs, 1234);
	assert.equal(calls.hostProbe.options.signal, controller.signal);

	await probeMcpServer(makeCtx(services), { name: 'demo', entry: STDIO, timeoutMs: 0 }, controller.signal);
	assert.equal(calls.hostProbe.options.timeoutMs, 30000, 'an out-of-range timeout takes the default');
	await probeMcpServer(makeCtx(services), { name: 'demo' });
	assert.equal(profile.calls.probe.name, 'demo', 'a bare name goes to the manager');
	assert.equal(profile.calls.probe.options.timeoutMs, 30000);
	assert.equal(profile.calls.probe.options.signal, undefined);

	await assert.rejects(probeMcpServer(makeCtx(services), { name: 'bad name', entry: STDIO }), (error) => error.status === 400 && /server name must match/.test(error.message));
	await assert.rejects(probeMcpServer(makeCtx(services), { name: 'demo', entry: { transport: 'stdio' } }), (error) => error.status === 400 && /^servers\.demo: a stdio server requires "command"$/.test(error.message));
	host.validate = () => {
		throw new Error('OAuth requires streamable-http');
	};
	await assert.rejects(probeMcpServer(makeCtx(services), { name: 'demo', entry: STDIO }), (error) => error.status === 400 && /OAuth requires streamable-http/.test(error.message));
	host.validate = () => config;
	host.probe = async () => {
		throw new Error('transport closed');
	};
	await assert.rejects(probeMcpServer(makeCtx(services), { name: 'demo', entry: STDIO }), (error) => error.status === 400 && /transport closed/.test(error.message));
	profile.manager.probe = async () => {
		throw new Error('mcp-manager: unknown server "demo"');
	};
	await assert.rejects(probeMcpServer(makeCtx(services), { name: 'demo' }), (error) => error.status === 400 && /unknown server/.test(error.message));

	const noHost = makeProfile({ row: { servers: { demo: STDIO } } });
	await assert.rejects(probeMcpServer(makeCtx(noHost.services), { name: 'demo', entry: STDIO }), (error) => error.status === 503);
	await assert.rejects(probeMcpServer(makeCtx({ mcpClientHost: host }), { name: 'demo' }), (error) => error.status === 503);
});

test('mcp sheet: restartMcpServer rebuilds a saved server by name', async () => {
	const profile = makeProfile({ row: { servers: { demo: STDIO } } });
	assert.deepEqual(await restartMcpServer(makeCtx(profile.services), { name: 'demo' }), { ok: true });
	assert.equal(profile.calls.restart, 'demo');
	await assert.rejects(restartMcpServer(makeCtx(profile.services), { name: 'nope!' }), (error) => error.status === 400 && /server name must match/.test(error.message));
	profile.manager.restart = async () => {
		throw new Error('mcp-manager: unknown server "ghost"');
	};
	await assert.rejects(restartMcpServer(makeCtx(profile.services), { name: 'ghost' }), (error) => error.status === 400 && /unknown server/.test(error.message));
	await assert.rejects(restartMcpServer(makeCtx({}), { name: 'demo' }), (error) => error.status === 503 && /unavailable/.test(error.message));
});

// ---- client helpers -------------------------------------------------------

/** The pure text helpers of the MCP block, evaluated in isolation: client.js
 * is a browser bundle with no exports, so the block between its first
 * constant and the style table is sliced out and returned by a Function. */
const loadClientHelpers = () => {
	const source = readFileSync(path.join(root, 'client.js'), 'utf8');
	const start = source.indexOf('const MCP_NAME_PATTERN = ');
	const end = source.indexOf('const MCP_STYLE = {');
	assert.ok(start > 0 && end > start, 'MCP helper block found in client.js');
	const block = source.slice(start, end);
	return new Function(
		`${block}\nreturn { MCP_NAME_PATTERN, MCP_TRANSPORTS, MCP_STATUS_KEYS, MCP_STATUS_ALERT, mcpStable, parseMcpLines, formatMcpLines, splitMcpArgs, formatMcpArgs, withoutKey, mcpFailText, mcpHas, mcpRebase, mcpEntryIssue };`,
	)();
};

test('mcp sheet: client text helpers round-trip argv and KEY=VALUE lines', () => {
	const c = loadClientHelpers();
	assert.equal(c.MCP_NAME_PATTERN.source, SERVER_NAME_PATTERN.source, 'the client and host agree on the server name rule');
	assert.deepEqual(c.MCP_TRANSPORTS, ['stdio', 'streamable-http']);
	assert.deepEqual(Object.keys(c.MCP_STATUS_KEYS).sort(), ['closed', 'connected', 'connecting', 'disabled', 'failed', 'reconnecting', 'waiting-authorization', 'waiting-credentials']);
	assert.equal(c.MCP_STATUS_ALERT.includes('connected'), false);
	assert.equal(c.MCP_STATUS_ALERT.includes('failed'), true);

	assert.deepEqual(c.splitMcpArgs('-y  demo-mcp --range "1 2" \'a b\' "q\\"z" x\\ y'), ['-y', 'demo-mcp', '--range', '1 2', 'a b', 'q"z', 'x y']);
	assert.equal(c.splitMcpArgs('-y "unterminated'), null, 'an unterminated quote blocks the save');
	assert.deepEqual(c.splitMcpArgs(''), []);
	assert.deepEqual(c.splitMcpArgs(null), []);
	assert.deepEqual(c.splitMcpArgs('  a\t\nb  '), ['a', 'b']);
	assert.equal(c.formatMcpArgs(['-y', 'demo-mcp', '1 2', 'q"z', 'a\\b', '']), '-y demo-mcp "1 2" "q\\"z" "a\\\\b" ""');
	assert.equal(c.formatMcpArgs(undefined), '');
	assert.equal(c.formatMcpArgs(['@scope/pkg', 'x=y:1,2', './rel']), '@scope/pkg x=y:1,2 ./rel');
	for (const argv of [['-y', 'demo-mcp', '--range', '1 2', 'q"z'], ['a\\b', ''], []]) assert.deepEqual(c.splitMcpArgs(c.formatMcpArgs(argv)), argv, 'format -> split round-trips ' + JSON.stringify(argv));

	assert.deepEqual(c.parseMcpLines('A=1\n  B = two words \n# comment\n\nTOKEN=${credential:x}\n'), { A: '1', B: 'two words', TOKEN: '${credential:x}' });
	assert.equal(c.parseMcpLines('A=1\nbroken'), null, 'a line without = blocks the save');
	assert.equal(c.parseMcpLines('='), null, 'an empty key is not a line');
	assert.deepEqual(c.parseMcpLines(undefined), {});
	assert.equal(c.formatMcpLines({ b: '2', a: '1' }), 'a=1\nb=2');
	assert.equal(c.formatMcpLines(undefined), '');
	assert.deepEqual(c.parseMcpLines(c.formatMcpLines({ z: '1', a: 'x=y' })), { z: '1', a: 'x=y' });

	assert.deepEqual(c.withoutKey({ a: 1, b: 2 }, 'a'), { b: 2 });
	assert.equal(c.mcpFailText({ value: { error: 'boom' }, status: 500 }), 'boom');
	assert.equal(c.mcpFailText({ value: null, status: 500 }), 'HTTP 500');
	assert.equal(c.mcpFailText({ value: 'text', status: 0 }, (key) => `[${key}]`), '[mcpErrNetwork]', 'a lost connection reads as a sentence');
	assert.equal(c.mcpHas({ constructor: 1 }, 'constructor'), true);
	assert.equal(c.mcpHas({}, 'constructor'), false, 'a prototype member is not a server');
	assert.equal(c.mcpHas({}, 'toString'), false);
});

test('mcp sheet: a conflict rebase keeps the user\'s edits and follows the current map elsewhere', () => {
	const c = loadClientHelpers();
	const oldBase = { demo: STDIO, gone: { ...STDIO, command: 'old' }, kept: { ...STDIO, command: 'kept' } };
	const newBase = { demo: { ...STDIO, command: 'theirs' }, kept: { ...STDIO, command: 'kept' }, added: { transport: 'streamable-http', url: 'https://example.test' } };
	// The user edited demo and removed gone; kept is untouched.
	const draft = c.withoutKey({ ...oldBase, demo: { ...STDIO, command: 'mine' } }, 'gone');
	assert.deepEqual(c.mcpRebase(draft, oldBase, newBase), {
		demo: { ...STDIO, command: 'mine' },
		kept: newBase.kept,
		added: newBase.added,
	}, 'the edited entry wins, the untouched one follows the current map, the removal holds, the new entry appears');
	// A new entry the user added survives; an untouched entry the other writer
	// removed is gone; an edited one the other writer removed is kept.
	const withNew = { ...draft, fresh: { ...STDIO, command: 'fresh' } };
	assert.deepEqual(c.mcpRebase(withNew, oldBase, { demo: STDIO }), { demo: { ...STDIO, command: 'mine' }, fresh: { ...STDIO, command: 'fresh' } });
	// No edit at all: the rebase is exactly the current map (the draft is dropped).
	assert.deepEqual(c.mcpRebase(oldBase, oldBase, newBase), newBase);
	// The common conflict: the user removed an entry the current map still
	// has. The removal holds (and stays pending) instead of resurrecting it.
	assert.deepEqual(c.mcpRebase(c.withoutKey(oldBase, 'kept'), oldBase, { ...newBase, kept: oldBase.kept }), { demo: newBase.demo, added: newBase.added }, 'a user removal survives the rebase');
	assert.deepEqual(c.mcpRebase(c.withoutKey(oldBase, 'kept'), oldBase, oldBase), c.withoutKey(oldBase, 'kept'), 'with no other change the removal is the only difference, so it stays pending');
	// Key order never matters.
	assert.equal(c.mcpStable(c.mcpRebase(draft, oldBase, newBase)), c.mcpStable(c.mcpRebase(draft, oldBase, { added: newBase.added, kept: newBase.kept, demo: newBase.demo })));
});

test('mcp sheet: client draft checks mirror the host rules and ignore key order', () => {
	const c = loadClientHelpers();
	assert.equal(c.mcpEntryIssue(normalizeEntry(STDIO).entry), '');
	assert.equal(c.mcpEntryIssue(normalizeEntry(HTTP).entry), '');
	assert.equal(c.mcpEntryIssue({ transport: 'stdio', command: '  ' }), 'mcpErrCommand');
	assert.equal(c.mcpEntryIssue({ transport: 'stdio', command: 'uvx', startupTimeoutMs: 0 }), 'mcpErrTimeout');
	assert.equal(c.mcpEntryIssue({ transport: 'stdio', command: 'uvx', startupTimeoutMs: 'x' }), 'mcpErrTimeout');
	assert.equal(c.mcpEntryIssue({ transport: 'stdio', command: 'uvx', startupTimeoutMs: 30000, toolCallTimeoutMs: null }), '', 'a null optional timeout is blank, not an error');
	assert.equal(c.mcpEntryIssue({ transport: 'stdio', command: 'uvx', startupTimeoutMs: 30000, toolCallTimeoutMs: 2.5 }), 'mcpErrTimeout');
	assert.equal(c.mcpEntryIssue({ transport: 'streamable-http', url: '' }), 'mcpErrUrl');
	assert.equal(c.mcpEntryIssue({ transport: 'streamable-http', url: 'example.test/mcp' }), 'mcpErrUrlInvalid');
	assert.equal(c.mcpEntryIssue({ transport: 'streamable-http', url: 'HTTPS://example.test/mcp', startupTimeoutMs: 30000 }), '');

	assert.equal(c.mcpStable({ b: 1, a: 2 }), '{"a":2,"b":1}');
	assert.equal(c.mcpStable({ a: undefined, b: 1 }), '{"b":1}', 'undefined fields (dropped by JSON) never count');
	assert.equal(c.mcpStable({ a: undefined, b: 1 }), c.mcpStable({ b: 1 }), 'the dirty check matches what the wire carries');
	assert.equal(c.mcpStable({ a: [1, 2] }) === c.mcpStable({ a: [2, 1] }), false);
	assert.equal(c.mcpStable(null), 'null');
});

/** Reject helper for routes: the promise refuses with an McpSheetError of the given status. */
const refused = (promise, status, re) =>
	assert.rejects(promise, (error) => {
		assert.ok(error instanceof McpSheetError, 'expected an McpSheetError, got ' + String(error));
		assert.equal(error.status, status, error.message);
		if (re) assert.match(error.message, re);
		return true;
	});

/**
 * A fake profile with one connected and one disabled configured server, an
 * inserted server row, a disabled inserted server row, a bundle's server row,
 * and one server only the manager's `list()` knows. The editor persists like
 * the real one, so a re-read sees every write.
 */
const makeInventoryProfile = ({ calls = {} } = {}) => {
	const managerRow = {
		options: {
			id: 'mcp-manager',
			name: '@deepseek-ai/dsh-mcp-manager',
			config: { servers: { demo: STDIO, off: { ...HTTP, enabled: false, oauth: { scope: 'read' } } } },
		},
	};
	const rowA = {
		options: { id: 'mcp-server-a', name: '@deepseek-ai/dsh-mcp-manager/server', config: { serverName: 'row-a', transport: 'streamable-http', url: 'https://a.test/mcp' } },
	};
	const rowB = {
		options: { id: 'mcp-server-b', name: '@deepseek-ai/dsh-mcp-manager/server', config: { serverName: 'row-b', transport: 'stdio', command: 'node' } },
		disabled: true,
	};
	const bundleRow = {
		options: { id: 'mcp-server-bundle', name: '@deepseek-ai/dsh-mcp-manager/server', config: { serverName: 'bundle', transport: 'stdio', command: 'bundle' } },
	};
	const entries = [managerRow, rowA, rowB, bundleRow];
	const editor = {
		entries: () => entries,
		configuration: () => [
			{ entry: rowA, inserted: true },
			{ entry: rowB, inserted: true },
			{ entry: bundleRow, inserted: false },
		],
		edit: async (target, change) => {
			(calls.edit ??= []).push({ target, change });
			target.options.config = await change(target.options.config, {});
		},
		remove: async (target) => {
			(calls.remove ??= []).push(target);
		},
	};
	const manager = {
		config: { servers: { get: () => managerRow.options.config.servers } },
		// Like the real manager: configured entries, then registered ones; a removed entry is gone.
		list: () => [
			...Object.keys(managerRow.options.config.servers).map((name) => ({
				name,
				configured: true,
				status: name === 'off' ? { state: 'disabled' } : { state: 'connected', tools: ['echo'] },
			})),
			{ name: 'row-a', configured: false, status: { state: 'connecting' } },
			{ name: 'plugin-srv', configured: false, status: { state: 'failed', reason: 'load', lastError: 'boom' } },
		],
	};
	return { services: { configEditor: editor, mcpManager: manager }, editor, managerRow, rowA, rowB, bundleRow, calls };
};

/** The entry the inventory shows for `name`, i.e. the fence a write echoes back. */
const shownEntry = (ctx, name) => inventoryViewOf(ctx).servers.find((item) => item.name === name).entry;

test('mcp inventory: every declared server is listed with its source, switch, removability, and status', () => {
	const view = inventoryViewOf(makeCtx(makeInventoryProfile().services));
	assert.equal(view.available, true);
	assert.deepEqual(
		view.servers.map(({ name, source, enabled, removable }) => [name, source, enabled, removable]),
		[
			['demo', 'config', true, true],
			['off', 'config', false, true],
			['row-a', 'row', true, true],
			['row-b', 'row', false, true],
			['bundle', 'row', true, false],
			['plugin-srv', 'plugin', true, false],
		],
	);
	// A row's entry is read without `serverName` and normalized like a configured one.
	assert.deepEqual(
		view.servers.find(({ name }) => name === 'row-a').entry,
		normalizeEntry({ transport: 'streamable-http', url: 'https://a.test/mcp' }).entry,
	);
	const plugin = view.servers.find(({ name }) => name === 'plugin-srv');
	assert.equal(plugin.entry, null, 'a plugin-registered server exposes no entry to edit');
	assert.equal(plugin.status.lastError, 'boom', 'the manager status is passed through');
	assert.deepEqual(inventoryViewOf(makeCtx({})), { available: false, reason: 'no mcp-manager in this profile', servers: [] });
});

test('mcp inventory: updateMcpServer adds and edits a configured server behind a per-entry fence', async () => {
	const profile = makeInventoryProfile();
	const ctx = makeCtx(profile.services);
	// Add: the name did not exist, so the fence is null.
	const added = await updateMcpServer(ctx, { name: 'new', expected: null, entry: HTTP });
	assert.equal(added.ok, true);
	assert.deepEqual(added.servers.find(({ name }) => name === 'new').entry, normalizeEntry(HTTP).entry);
	// Adding a name that exists is a conflict carrying the current entry.
	await assert.rejects(updateMcpServer(ctx, { name: 'new', expected: null, entry: HTTP }), (error) => {
		assert.equal(error.status, 409);
		assert.deepEqual(error.extra.entry, normalizeEntry(HTTP).entry);
		return true;
	});
	// Edit with the entry the inventory showed; a field the form lacks rides along.
	const shown = shownEntry(ctx, 'off');
	assert.equal(shown.enabled, false);
	const edited = await updateMcpServer(ctx, { name: 'off', expected: shown, entry: { ...HTTP, enabled: true } });
	assert.equal(edited.servers.find(({ name }) => name === 'off').enabled, true);
	assert.deepEqual(profile.managerRow.options.config.servers.off.oauth, { scope: 'read' }, 'passthrough fields survive an edit');
	// A stale fence is refused with the current entry and writes nothing.
	const writes = profile.calls.edit.length;
	await assert.rejects(updateMcpServer(ctx, { name: 'off', expected: shown, entry: HTTP }), (error) => {
		assert.equal(error.status, 409);
		assert.equal(error.extra.entry.enabled, true);
		return true;
	});
	assert.equal(profile.calls.edit.length, writes);
	await refused(updateMcpServer(ctx, { name: 'plugin-srv', expected: null, entry: HTTP }), 400, /registered by a plugin/);
	await refused(updateMcpServer(ctx, { name: '__proto__', expected: null, entry: HTTP }), 400, /reserved/);
	await refused(updateMcpServer(ctx, { name: 'bad', expected: null, entry: { transport: 'carrier-pigeon' } }), 400, /transport must be one of/);
	await refused(updateMcpServer(ctx, { name: 'bad', expected: 'x', entry: HTTP }), 400, /invalid expected entry/);
});

test('mcp inventory: updateMcpServer edits a server row in its own row and fences on the row config', async () => {
	const profile = makeInventoryProfile();
	// A field the form never shows must survive the row edit.
	profile.rowA.options.config.reconnect = { attempts: 2 };
	const ctx = makeCtx(profile.services);
	const shown = shownEntry(ctx, 'row-a');
	const next = { transport: 'streamable-http', url: 'https://b.test/mcp' };
	const result = await updateMcpServer(ctx, { name: 'row-a', expected: shown, entry: next });
	assert.equal(result.ok, true);
	assert.equal(profile.calls.edit.length, 1);
	assert.equal(profile.calls.edit[0].target, profile.rowA, 'the server row is edited, not the manager row');
	// The row keeps `serverName`, carries no `enabled` (its schema refuses the field), and keeps its `reconnect`.
	const { enabled, ...fields } = normalizeEntry(next).entry;
	assert.deepEqual(profile.rowA.options.config, { serverName: 'row-a', ...fields, reconnect: { attempts: 2 } });
	assert.equal(enabled, true);
	// The previous view of the row no longer fences.
	await assert.rejects(updateMcpServer(ctx, { name: 'row-a', expected: shown, entry: next }), (error) => {
		assert.equal(error.status, 409);
		assert.equal(error.extra.entry.url, 'https://b.test/mcp');
		return true;
	});
	assert.equal(profile.calls.edit.length, 1, 'a refused write never reaches the editor');
});

test('mcp inventory: the per-entry fence repeats under the editor lock, where another writer lands', async () => {
	const profile = makeInventoryProfile();
	const ctx = makeCtx(profile.services);
	const shown = shownEntry(ctx, 'demo');
	const edit = profile.editor.edit;
	profile.editor.edit = async (target, change) => {
		// Another writer lands between the route's fast check and the lock.
		target.options.config.servers.demo = { ...STDIO, args: ['-y', 'other'] };
		return edit(target, change);
	};
	await assert.rejects(toggleMcpServer(ctx, { name: 'demo', expected: shown, enabled: false }), (error) => {
		assert.equal(error.status, 409);
		assert.deepEqual(error.extra.entry.args, ['-y', 'other'], 'the conflict carries the entry that won');
		return true;
	});
	assert.deepEqual(profile.managerRow.options.config.servers.demo, { ...STDIO, args: ['-y', 'other'] }, 'nothing was written');
});

test('mcp inventory: deleteMcpServer removes a configured entry or an inserted row and refuses the rest', async () => {
	const profile = makeInventoryProfile();
	const ctx = makeCtx(profile.services);
	const names = () => inventoryViewOf(ctx).servers.map(({ name }) => name);
	const result = await deleteMcpServer(ctx, { name: 'demo', expected: shownEntry(ctx, 'demo') });
	assert.equal(result.ok, true);
	assert.equal(names().includes('demo'), false);
	await refused(deleteMcpServer(ctx, { name: 'demo', expected: STDIO }), 400, /unknown server/);
	// A stale fence is a conflict; the entry stays.
	await refused(deleteMcpServer(ctx, { name: 'off', expected: { ...HTTP, enabled: true } }), 409, /changed since load/);
	assert.equal(names().includes('off'), true);
	// An inserted row leaves through remove(); a bundle's row is not ours to remove.
	await deleteMcpServer(ctx, { name: 'row-a', expected: shownEntry(ctx, 'row-a') });
	assert.deepEqual(profile.calls.remove, [profile.rowA]);
	await refused(deleteMcpServer(ctx, { name: 'bundle', expected: shownEntry(ctx, 'bundle') }), 400, /declared by a bundle or a higher layer/);
	await refused(deleteMcpServer(ctx, { name: 'plugin-srv', expected: null }), 400, /registered by a plugin/);
	assert.equal(profile.calls.remove.length, 1);
});

test('mcp inventory: toggleMcpServer switches a configured entry only', async () => {
	const profile = makeInventoryProfile();
	const ctx = makeCtx(profile.services);
	const result = await toggleMcpServer(ctx, { name: 'demo', expected: shownEntry(ctx, 'demo'), enabled: false });
	assert.equal(result.servers.find(({ name }) => name === 'demo').enabled, false);
	assert.equal(profile.managerRow.options.config.servers.demo.enabled, false);
	assert.equal(profile.managerRow.options.config.servers.demo.command, 'npx', 'the rest of the entry is untouched');
	await refused(toggleMcpServer(ctx, { name: 'row-a', expected: shownEntry(ctx, 'row-a'), enabled: false }), 400, /server row/);
	await refused(toggleMcpServer(ctx, { name: 'plugin-srv', expected: null, enabled: false }), 400, /registered by a plugin/);
	await refused(toggleMcpServer(ctx, { name: 'demo', expected: shownEntry(ctx, 'demo'), enabled: 'no' }), 400, /enabled must be a boolean/);
});
