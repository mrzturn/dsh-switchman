// Memory manager (client.js): dictionary coverage of every memory string,
// the mount inside the memory tabpanel, and the write-path conventions the
// UI relies on (two-click confirm, CAS stamp on PUT, no silent overwrite).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { MEMORY_LANGUAGES } from "../../host/memory/store.js";

const ROOT = join(import.meta.dirname, "..", "..");
const source = readFileSync(join(ROOT, "client.js"), "utf8");
const LOCALES = 11;

/** The body of a top-level function / method named `name`, by brace balance. */
function bodyOf(name) {
	const at = source.indexOf(`function ${name}(`);
	assert.notEqual(at, -1, `function ${name} exists`);
	// Skip the parameter list: a destructured `({ a, b })` carries its own braces.
	const open = source.indexOf(") {", at) + 2;
	assert.ok(open > at, `function ${name} has a body`);
	let depth = 0;
	for (let i = open; i < source.length; i++) {
		if (source[i] === "{") depth++;
		else if (source[i] === "}" && --depth === 0) return source.slice(open, i + 1);
	}
	assert.fail(`function ${name} is not closed`);
}

test("every memory dictionary key used by the client exists in all 11 dictionaries", () => {
	const used = new Set();
	for (const match of source.matchAll(/\bt\('(memory[A-Za-z0-9]+)'/g)) used.add(match[1]);
	for (const match of source.matchAll(/MEMORY_TYPE_KEYS[^;]*?\{\s*user: '(memoryTypeUser)'/g)) used.add(match[1]);
	assert.ok(used.size >= 40, `expected the manager to use many keys, saw ${used.size}`);
	const missing = [];
	for (const key of used) {
		const count = [...source.matchAll(new RegExp(`^\\s*${key}:`, "gm"))].length;
		if (count !== LOCALES) missing.push(`${key}=${count}`);
	}
	assert.deepEqual(missing, [], `keys not present exactly ${LOCALES} times`);
});

test("the memory tabpanel mounts the manager and api can put and delete", () => {
	const panelAt = source.indexOf("`${headingId}-panel-memory`");
	assert.notEqual(panelAt, -1, "memory tabpanel id");
	const panelEnd = source.indexOf("role: 'tabpanel'", panelAt + 10);
	const panel = source.slice(panelAt, panelEnd === -1 ? source.length : panelEnd);
	assert.match(panel, /h\(MemoryManager, \{/);
	assert.match(panel, /activeTab === 'memory'/);
	// The manager sits after the config rows, inside the same panel.
	assert.ok(panel.indexOf("memoryNumberLines(spec)") < panel.indexOf("h(MemoryManager, {"));
	assert.match(source, /put: \(resource, body\) => apiRequest\(resource, \{ method: 'PUT', body \}\),/);
	assert.match(source, /delete: \(resource\) => apiRequest\(resource, \{ method: 'DELETE' \}\),/);
});

test("forget and purge need a second click on the same row", () => {
	const manager = bodyOf("MemoryManager");
	const forget = manager.slice(manager.indexOf("async function forget(row)"), manager.indexOf("async function create()"));
	assert.match(forget, /if \(confirming !== arm\) \{\s*setConfirming\(arm\);\s*return;/);
	assert.ok(forget.indexOf("api.delete(") > forget.indexOf("if (confirming !== arm)"), "the DELETE follows the guard");
	const purge = manager.slice(manager.indexOf("async function purge(row)"), manager.indexOf("const button ="));
	assert.match(purge, /if \(confirming !== arm\) \{\s*setConfirming\(arm\);\s*return;/);
	assert.ok(purge.indexOf("memory/purge") > purge.indexOf("if (confirming !== arm)"), "the purge follows the guard");
});

test("every PUT and the DELETE carry the updated stamp the row was read at", () => {
	const manager = bodyOf("MemoryManager");
	const puts = [...manager.matchAll(/api\.put\('memory\/item', \{[^}]*expected: \{ updated: ([a-zA-Z.]+) \}/g)];
	assert.equal(puts.length, 2, "pin toggle and edit save");
	assert.equal(puts[0][1], "entry.updated", "pin uses the stamp of the entry it just read");
	assert.equal(puts[1][1], "row.updated", "edit uses the stamp of the list row");
	assert.match(manager, /api\.delete\(`\$\{itemUrl\(project, row\.name\)\}&expected=\$\{enc\(row\.updated\)\}/);
});

test("create refuses an existing name before posting", () => {
	const manager = bodyOf("MemoryManager");
	const create = manager.slice(manager.indexOf("async function create()"), manager.indexOf("async function purge(row)"));
	const duplicate = create.indexOf("rows.some((row) => row.name === name)");
	assert.ok(duplicate !== -1 && duplicate < create.indexOf("api.post('memory'"), "the duplicate check precedes the POST");
	assert.match(create, /setFormError\(t\('memoryErrExists'\)\)/);
	assert.match(create, /setFormError\(t\('memoryErrName'\)\)/);
});

test("the manager splits the list into three views and batches the ticked rows", () => {
	const manager = bodyOf("MemoryManager");
	// Views: filed = the rows the store injects, inbox = the stored rest,
	// trash = the bin. A row that carries no status is filed, as the store
	// reads it.
	assert.match(manager, /const rowsOf = \(key\) => \(key === 'filed' \? rows\.filter\(\(row\) => row\.status === undefined \|\| row\.status === 'filed'\) : key === 'inbox' \? rows\.filter\(\(row\) => row\.status !== undefined && row\.status !== 'filed'\) : trash\)/);
	assert.match(manager, /role: 'group', 'aria-label': t\('memoryManagerTitle'\)/);
	// The render kit counts [role="tab"] for the page tabs: a view button is no tab.
	assert.doesNotMatch(manager, /role: 'tab'/);
	assert.match(manager, /'data-dsh-switchman': 'memory-batch'/);
	// Only the destructive batches ask for a second click.
	assert.match(manager, /runBatch\(forgetStep, 'batch:forget'\)/);
	assert.match(manager, /runBatch\(purgeStep, 'batch:purge'\)/);
	assert.match(manager, /runBatch\(restoreStep\)/);
	// Filing and unfileding batch like the row buttons do; pin batches
	// sit in Filed alone (a pin only orders the filed entries).
	assert.match(manager, /runBatch\(pinStep\(false\)\)/);
	assert.match(manager, /runBatch\(pinStep\(true\)\)/);
	assert.match(manager, /runBatch\(statusStep\('filed'\)\)/);
	assert.match(manager, /runBatch\(statusStep\('inbox'\)\)/);
	const actions = manager.slice(manager.indexOf("const actions ="), manager.indexOf("const batchBar ="));
	const inboxActions = actions.slice(actions.lastIndexOf(": ["));
	assert.doesNotMatch(inboxActions.slice(0, inboxActions.indexOf("];")), /pinStep/, "a To-file row has no pin to batch");
	const run = manager.slice(manager.indexOf("async function runBatch(step, arm)"), manager.indexOf("function switchView(key)"));
	assert.match(run, /if \(arm !== undefined && confirming !== arm\) \{\s*setConfirming\(arm\);\s*return;/);
	assert.match(run, /for \(const row of targets\) \{\s*const reply = await step\(row\)\.catch/, "requests run one after another");
	assert.match(run, /failed \+= 1;/, "a failed row is counted");
	assert.match(run, /await refresh\(\);/, "one reload after the batch");
	assert.match(run, /setSelected\(new Set\(\)\);\s*await refresh\(\);/, "the ticks are cleared before the reload");
	// Every batch step carries the same stamp as the single-row action.
	const steps = manager.slice(manager.indexOf("const pinStep = (pinned) =>"), manager.indexOf("async function runBatch(step, arm)"));
	assert.match(steps, /pinPut\(current\.value\.entry, pinned\)/, "batch pin reads the entry, then PUTs with its stamp");
	assert.match(steps, /const statusStep = \(status\) => async \(row\) => api\.post\('memory\/status', \{ project, name: row\.name, status, expected: \{ updated: row\.updated \} \}\)/, "a batch file or unfile carries the stamp of its row");
	assert.match(steps, /api\.delete\(`\$\{itemUrl\(project, row\.name\)\}&expected=\$\{enc\(row\.updated\)\}/);
	assert.match(steps, /api\.post\('memory\/restore', \{ project, name: row\.name \}\)/);
	assert.match(steps, /api\.post\('memory\/purge', \{ project, name: row\.name \}\)/);
	// Switching view or project drops the ticks: they belong to the list left.
	assert.match(manager.slice(manager.indexOf("function switchView(key)")), /setView\(key\);\s*setSelected\(new Set\(\)\);/);
});

test("a project switch or a newer stamp drops what the manager cached", () => {
	const manager = bodyOf("MemoryManager");
	// A body is cached with the stamp it was read at, and a list row stamped
	// otherwise makes it stale: a saved entry is re-read, never re-saved from
	// the body that was shown before the save.
	assert.match(manager, /setBodies\(\(previous\) => \(\{ \.\.\.previous, \[row\.name\]: \{ updated: entry\.updated, body: entry\.body \} \}\)\)/);
	const accept = manager.slice(manager.indexOf("function accept(sheet)"), manager.indexOf("function acceptTrash(sheet)"));
	assert.match(accept, /stamps\.get\(name\) === cached\.updated/);
	assert.ok(!manager.includes("[row.name]: reply.value.entry.body"));
	assert.match(manager, /typeof bodies\[row\.name\]\?\.body !== 'string'/);
	// Leaving a project drops the rows, the ticks, the open body and the edit
	// form, and bumps the generation every loader compares against — a late
	// reply of the project left is discarded, so it cannot repaint the list or
	// seed a form with the body of a same-named entry of another project.
	const at = manager.indexOf("function switchProject(key)");
	assert.ok(at !== -1);
	const switchProject = manager.slice(at, manager.indexOf("const button ="));
	assert.match(switchProject, /generation\.current \+= 1;\s*setProject\(key\);\s*setRows\(\[\]\);\s*setTrash\(\[\]\);/);
	for (const reset of ["setBodies({})", "setOpen(null)", "setEditing(null)", "setSelected(new Set())", "setConfirming(null)"]) assert.ok(switchProject.includes(reset), reset);
	assert.ok(manager.includes("switchProject(event.target.value)"));
	assert.ok(!manager.includes("setProject(event.target.value)"));
	const guarded = manager.match(/generationAtStart === generation\.current/g) ?? [];
	assert.ok(guarded.length >= 4, `generation guards: ${guarded.length}`);
	for (const loader of ["async function refresh(key = project)", "async function loadTrash(key = project)", "async function itemOf(row)"]) {
		const start = manager.indexOf(loader);
		assert.ok(start !== -1, loader);
		assert.match(manager.slice(start, start + 400), /const generationAtStart = generation\.current;/);
	}
	// Every row write locks its row: restore and purge use the row's own
	// namespaced busy key, the one the row buttons test.
	assert.match(manager, /api\.post\('memory\/restore', \{ project, name: row\.name \}\), rowBusy\(row\.name\), t\('memoryRestored'\)\)/);
	assert.match(manager, /api\.post\('memory\/purge', \{ project, name: row\.name \}\), rowBusy\(row\.name\), t\('memoryPurged'\)\)/);
	// Row keys are prefixed: a memory named "create" or "batch" shares no key
	// with the fixed ones, and no bare name reaches the busy map.
	assert.match(manager, /const rowBusy = \(name\) => "row:" \+ name;/);
	assert.equal((manager.match(/isBusy\(row\.name\)/g) ?? []).length, 0);
	assert.equal((manager.match(/\), row\.name, t\(/g) ?? []).length, 0);
	assert.match(manager, /const locked = isBusy\('batch'\);/);
	// The confirm arms keep their `purge:<name>` shape; no write passes one
	// of them as the busy key.
	assert.equal((manager.match(/\), `[a-z]+:\$\{row\.name\}`, t\(/g) ?? []).length, 0);
	// A forget consumes the reason it carried, one row or a batch.
	assert.match(manager, /if \(reply !== null && reply\.ok\) setReason\(''\);/);
	assert.match(manager, /if \(reply\.ok\) setReason\(''\);\s*return reply;/);
});


test("file and unfile go through the status route and keep the pin apart", () => {
	const manager = bodyOf("MemoryManager");
	const setStatus = manager.slice(manager.indexOf("async function setStatus(row, status)"), manager.indexOf("async function saveEdit(row, fields)"));
	assert.match(setStatus, /api\.post\('memory\/status', \{ project, name: row\.name, status, expected: \{ updated: row\.updated \} \}\)/);
	assert.match(setStatus, /t\(status === 'filed' \? 'memoryFiled' : 'memoryUnfiled'\)/);
	// The row left its view: its body and its form close with it.
	assert.match(setStatus, /setOpen\(\(current\) => \(current === row\.name \? null : current\)\);\s*setEditing\(\(current\) => \(current === row\.name \? null : current\)\);/);
	// A pin or an edit PUTs the status it read: neither write files or
	// unfiles by omission.
	assert.match(manager, /body: entry\.body, pinned, status: entry\.status, expected: \{ updated: entry\.updated \}/);
	assert.match(manager, /\.\.\.fields, pinned: row\.pinned, status: row\.status, expected: \{ updated: row\.updated \}/);
	// Row buttons: a Filed row unfiles and pins, a To-file row files; both
	// edit and forget.
	const liveRow = manager.slice(manager.indexOf("const liveRow = (row) =>"), manager.indexOf("const trashRow = (row) =>"));
	assert.match(liveRow, /button\(t\('memoryBtnUnfile'\), \(\) => setStatus\(row, 'inbox'\)/);
	assert.match(liveRow, /button\(t\('memoryBtnFile'\), \(\) => setStatus\(row, 'filed'\)/);
	const unfileAt = liveRow.indexOf("button(t('memoryBtnUnfile')");
	const pinAt = liveRow.indexOf("button(row.pinned ? t('memoryBtnUnpin')");
	const fileAt = liveRow.indexOf("button(t('memoryBtnFile')");
	assert.ok(unfileAt < pinAt && pinAt < fileAt, "unfile and pin belong to Filed, file to To file");
});

test("the create form opens on request, files the new memory and folds again", () => {
	const manager = bodyOf("MemoryManager");
	assert.match(manager, /const \[creating, setCreating\] = React\.useState\(false\);/);
	// The button sits beside the view group, in the same row.
	const row = manager.slice(manager.indexOf("'data-dsh-switchman': 'memory-views'"), manager.indexOf("'data-dsh-switchman': 'memory-create'"));
	assert.match(row, /role: 'group', 'aria-label': t\('memoryManagerTitle'\), style: MEMORY_STYLE\.views \}[\s\S]*?\),\s*button\(t\('memoryCreateTitle'\), \(\) => \{/);
	// Opening from the recycle bin lands on a live view first.
	assert.match(row, /if \(!creating && view === 'trash'\) switchView\('filed'\);\s*setCreating\(!creating\);\s*setFormError\(''\);/);
	assert.match(row, /\}, \{ primary: creating, pressed: creating, disabled: locked \}\)/);
	// The form is rendered only while it is open.
	assert.match(manager, /\tlive && creating\n\t+\? h\(\n\t+'div',\n\t+\{ style: MCP_STYLE\.form, 'data-dsh-switchman': 'memory-create' \},/);
	assert.ok(!/\tlive\n\t+\? h\(\n\t+'div',\n\t+\{ style: MCP_STYLE\.form/.test(manager));
	// A memory made by hand is filed at once: the store files a user
	// write, so the POST passes neither a status nor a pin.
	assert.match(manager, /api\.post\('memory', \{ project: target, name, type: draft\.type, description: draft\.description\.trim\(\), body: draft\.body \}\)/);
	// A save folds the form and shows the entry in Filed; cancel folds it and
	// keeps the typed draft.
	assert.match(manager, /setDraft\(\{ name: '', type: 'project', description: '', body: '' \}\);\s*setCreateTarget\(''\);\s*setCreating\(false\);\s*switchView\('filed'\);/);
	assert.match(manager, /function cancelCreate\(\) \{\s*setCreating\(false\);\s*setFormError\(''\);\s*\}/);
	assert.match(manager, /button\(t\('memoryBtnCancel'\), \(\) => cancelCreate\(\)\)/);
});

test("the create form saves into a tier of its own: global, or a project under its own group", () => {
	const manager = bodyOf("MemoryManager");
	// The workspaces without a memory yet ride the project list reply.
	assert.match(manager, /setCandidates\(Array\.isArray\(reply\.value\?\.candidates\)/);
	// The choices are the projects with a memory, then the candidates; the
	// tier shown in the picker is the default and a vanished choice is global.
	assert.match(manager, /const targetOptions = \[\.\.\.projects\.filter\(\(row\) => !row\.global\), \.\.\.candidates\];/);
	assert.match(manager, /const createInto = createTarget === '' \? project : createTarget;/);
	assert.match(manager, /targetOptions\.some\(\(row\) => row\.key === createInto\) \? createInto : 'global';/);
	// The select offers global first, then the projects under one group; a
	// workspace title names a tier where there is one.
	assert.match(manager, /h\('option', \{ value: 'global' \}, t\('memoryProjectGlobal'\)\),\s*targetOptions\.length === 0 \? null : h\('optgroup', \{ label: t\('memoryTargetProject'\) \}, targetOptions\.map\(\(row\) => h\('option', \{ key: row\.key, value: row\.key \}, targetLabel\(row\)\)\)\),/);
	assert.match(manager, /const name = typeof row\.title === 'string' && row\.title !== '' \? row\.title : row\.key;/);
	// The name is checked against the rows in view only for the tier in view:
	// for another tier the create-only POST answers the collision with a 409.
	const create = manager.slice(manager.indexOf("async function create()"), manager.indexOf("async function purge(row)"));
	assert.match(create, /if \(target === project && rows\.some\(\(row\) => row\.name === name\)\)/);
	// A save into another tier follows it, and the saved line survives the
	// switch (which clears the notice).
	assert.match(create, /if \(target !== project\) \{\s*switchProject\(target\);\s*setNotice\(\{ kind: 'ok', text: t\('memorySaved'\) \}\);\s*\}/);
});

test("the picker shows each tier's inbox count, flags pending entries beside it, and sets the memory language through the language route", () => {
	const manager = bodyOf("MemoryManager");
	// The counts ride the project list: the first load reports its failure,
	// every later reload refetches the list and keeps the rows shown.
	assert.match(manager, /async function loadProjects\(first = false\)/);
	assert.match(manager, /if \(first\) setLoadState\('ready'\);/);
	assert.match(manager, /accept\(reply\.value\);\s*\/\/[^\n]*\n\s*loadProjects\(\);/);
	// An option label is the row's path, then its pending count.
	assert.match(manager, /function projectOption\(row\)/);
	assert.match(manager, /Number\.isInteger\(row\.inbox\) && row\.inbox > 0 \? `\$\{label\} · \$\{t\('memoryProjectInboxCount', \{ count: row\.inbox \}\)\}` : label/);
	// The alert is a status region beside the picker; it opens the inbox of
	// the tier shown when that one has pending entries, else the first that has.
	assert.match(manager, /role: 'status', style: MEMORY_STYLE\.pending, 'data-dsh-switchman': 'memory-inbox-alert'/);
	assert.match(manager, /t\('memoryInboxAlert', \{ count: pendingTotal, projects: pending\.length \}\)/);
	assert.match(manager, /const target = pending\.find\(\(row\) => row\.key === project\) \?\? pending\[0\];/);
	assert.match(manager, /if \(target\.key !== project\) switchProject\(target\.key\);\s*setView\('inbox'\);/);
	assert.match(manager, /languagePicker,\s*pendingAlert,\s*h\('span', \{ style: MCP_STYLE\.fill \}\),/);
	// Language: one PUT to the language route carries the option value; the
	// global row sets the default, a project row inherits, overrides or sets its own.
	assert.match(manager, /write\(api\.put\(`memory\/language\?project=\$\{enc\(project\)\}`, \{ language: event\.target\.value \}\), 'language', t\('memoryLanguageSaved'\)\);/);
	assert.match(manager, /isGlobal \? null : languageOption\('inherit', inheritLabel\)/);
	// A host older than 1.19.0 ships no field and no route: the picker hides
	// instead of offering a choice whose every write fails.
	assert.match(manager, /const languageSupported = typeof globalRow\?\.memoryLanguage === 'string';/);
	// A project the host has no registry row for (`registered: false`) takes
	// no setting: the host refuses the write, so no picker is offered there.
	assert.match(manager, /const languageWritable = projectRow !== null && projectRow\.registered === true;/);
	assert.match(manager, /!languageWritable \|\| !languageSupported\s*\n\s*\? null/, 'the picker is hidden without the host field or a registered project');
	assert.match(manager, /languageOption\(isGlobal \? '' : 'auto', isGlobal \? t\('memoryLanguageAuto'\) : t\('memoryLanguageAutoOverride'\)\)/);
	// The whitelist is the host's: the picker spells exactly its codes.
	const at = source.indexOf("const LANGUAGE_ENDONYMS = Object.freeze({");
	assert.notEqual(at, -1, "the endonym table exists");
	const table = source.slice(at, source.indexOf("});", at));
	const codes = [...table.matchAll(/^\t\t\t'?([\w-]+)'?: /gm)].map((match) => match[1]);
	assert.deepEqual(codes, Object.keys(MEMORY_LANGUAGES));
});

test("the sidebar entry dot reads the pages' unsaved union and the memories-to-file total", () => {
	const page = bodyOf("SwitchmanSettingsPage");
	assert.match(page, /const dirtyToken = React\.useState\(nextPanelDirtyToken\)\[0\];/);
	assert.match(page, /usePublishPanelDirty\(dirtyToken, Object\.values\(tabDirty\)\.some\(Boolean\)\);/);
	// Every instance owns a token and withdraws it on unmount, so three
	// mounts never overwrite one another.
	assert.match(source, /function usePublishPanelDirty\(token, dirty\) \{\s*React\.useEffect\(\(\) => \{\s*publishPanelDirty\(token, dirty\);\s*return \(\) => publishPanelDirty\(token, false\);/);
	// One dot, two reasons: it shows for unsaved changes and for memories
	// waiting to be filed alike, and its hidden text names every reason
	// that shows it.
	const dot = bodyOf("SwitchmanPanelDot");
	assert.match(dot, /React\.useSyncExternalStore\(subscribePanelDirty, panelDirtySnapshot\)/);
	assert.match(dot, /React\.useSyncExternalStore\(subscribeMemoryInbox, memoryInboxSnapshot\)/);
	assert.match(dot, /if \(!dirty && inboxTotal === 0\) return null;/);
	assert.match(dot, /'aria-hidden': 'true'/);
	assert.match(dot, /\[dirty \? t\('tabUnsaved'\) : null, inboxTotal > 0 \? t\('memoryInboxDot', \{ count: inboxTotal \}\) : null\]/);
	assert.match(dot, /'data-reason': reasons\.join\(' '\)/);
	// Registered under the panel's id, like the icon; the row stays the shell's.
	assert.match(
		source,
		/ctx\.slots\.inject\('sidebar\.panellist\.trailing', \(\) =>\s*ctx\.slots\.register\(\s*\{\s*name: 'sidebar\.panellist\.trailing',\s*id: 'dsh-switchman',\s*locale: NS,\s*\},\s*\(kit\) => h\(SwitchmanPanelDot, \{ \.\.\.kit, t \}\),/,
	);
});

test("memories to file light the Memory tab's label from a module-level store the manager publishes into", () => {
	// One store behind both dots: the total is the snapshot (a primitive),
	// a row without an integer inbox count adds nothing, and only a change
	// wakes the subscribers.
	assert.match(source, /const memoryInbox = \{ total: 0, listeners: new Set\(\), subscribers: 0, timer: null, chain: 0 \};/);
	assert.match(source, /function memoryInboxSnapshot\(\) \{\s*return memoryInbox\.total;\s*\}/);
	const publish = bodyOf("publishMemoryInbox");
	assert.match(publish, /Number\.isInteger\(row\?\.inbox\) && row\.inbox > 0 \? row\.inbox : 0/);
	assert.match(publish, /if \(total === memoryInbox\.total\) return;\s*memoryInbox\.total = total;\s*for \(const listener of memoryInbox\.listeners\) listener\(\);/);
	// The manager publishes every project list it loads, so the label
	// follows a file / unfile / forget / restore / create at once.
	const manager = bodyOf("MemoryManager");
	const loadAt = manager.indexOf("async function loadProjects(first = false)");
	const load = manager.slice(loadAt, manager.indexOf("React.useEffect(() => {", loadAt));
	assert.match(load, /setCandidates\([^\n]*\n\s*\/\/[^\n]*\n\s*publishMemoryInbox\(reply\.value\?\.projects\);\s*if \(first\) setLoadState\('ready'\);/);
	// The poll: the first subscriber starts it and the last one stops it,
	// one request per interval; a failed read keeps the total, a hidden
	// document skips its turn, and a stopped chain never reschedules.
	assert.match(source, /const subscribeMemoryInbox = \(listener\) => \{\s*memoryInbox\.listeners\.add\(listener\);\s*memoryInbox\.subscribers \+= 1;\s*if \(memoryInbox\.subscribers === 1\) startMemoryInboxPoll\(\);/);
	assert.match(source, /memoryInbox\.subscribers -= 1;\s*if \(memoryInbox\.subscribers === 0\) stopMemoryInboxPoll\(\);/);
	assert.match(bodyOf("refreshMemoryInbox"), /if \(document\.visibilityState === 'hidden'\) return;\s*const reply = await api\.get\('memory\/projects'\);\s*if \(reply\.ok\) publishMemoryInbox\(reply\.value\?\.projects\);/);
	assert.match(bodyOf("startMemoryInboxPoll"), /const chain = \(memoryInbox\.chain \+= 1\);[\s\S]*await refreshMemoryInbox\(\);\s*if \(chain !== memoryInbox\.chain\) return;/);
	assert.match(source, /const MEMORY_INBOX_POLL_MS = 10_000;/);
	// The page subscribes; only the Memory tab carries the dot, in red
	// apart from the brand-coloured unsaved dot beside it.
	const page = bodyOf("SwitchmanSettingsPage");
	assert.match(page, /const memoryInboxTotal = React\.useSyncExternalStore\(subscribeMemoryInbox, memoryInboxSnapshot\);/);
	assert.match(
		page,
		/id === 'memory' && memoryInboxTotal > 0\s*\? h\('span', \{\s*style: STYLE\.inboxDot,\s*role: 'img',\s*title: t\('memoryInboxDot', \{ count: memoryInboxTotal \}\),\s*'aria-label': t\('memoryInboxDot', \{ count: memoryInboxTotal \}\),\s*'data-dsh-switchman': 'memory-inbox-dot',/,
	);
	assert.match(source, /inboxDot: \{\s*width: '6px',\s*height: '6px',\s*borderRadius: '50%',\s*background: '#e5484d',/);
	assert.equal([...source.matchAll(/memory-inbox-dot/g)].length, 1, "one element carries the marker");
});
