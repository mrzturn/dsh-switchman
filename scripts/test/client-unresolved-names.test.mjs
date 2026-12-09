// client.js must reference no unresolved (free) identifier.
//
// client.js executes inside new Function('window', 'document', 'navigator',
// src), so every name it uses is either declared in the file or is a real
// browser/Node global. A name that resolves to neither is a ReferenceError
// waiting for a render path that reaches it: on 2026-12-09 a splice removed
// the `function discard() {` line, the Save bar's onClick referenced a name
// that no longer existed, and the settings page went blank on the first edit
// while syntax checks, parse-only type checks and 528 unit tests stayed green.
//
// This is a semantic (binder-level) check, so it sees what a parser cannot.
// Optional dependency: typescript is a devDependency; the test skips when it
// is not installed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const req = createRequire(path.join(root, 'package.json'));

test('client.js has no unresolved identifier references', (t) => {
	let ts;
	try {
		ts = req('typescript');
	} catch {
		t.skip('typescript not installed (devDependency)');
		return;
	}
	const file = path.join(root, 'client.js');
	const src = readFileSync(file, 'utf8');
	const options = {
		allowJs: true,
		checkJs: true,
		noEmit: true,
		target: ts.ScriptTarget.ES2022,
		lib: ['lib.es2022.d.ts', 'lib.dom.d.ts'],
		strict: false,
		noImplicitAny: false,
		skipLibCheck: true,
	};
	const host = ts.createCompilerHost(options);
	const prior = host.getSourceFile.bind(host);
	host.getSourceFile = (name, lv, onErr, shouldCreate) =>
		name === file ? ts.createSourceFile(name, src, lv, true) : prior(name, lv, onErr, shouldCreate);
	const program = ts.createProgram([file], options, host);
	const sf = program.getSourceFile(file);
	const unresolved = [];
	for (const d of program.getSemanticDiagnostics(sf)) {
		const text = ts.flattenDiagnosticMessageText(d.messageText, ' ');
		const m = /^Cannot find name '([^']+)'/.exec(text);
		if (m) unresolved.push(m[1] + '@L' + (sf.getLineAndCharacterOfPosition(d.start).line + 1));
	}
	assert.deepEqual(unresolved, [], 'client.js references names that are never declared');
});
