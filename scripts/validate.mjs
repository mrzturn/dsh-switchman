#!/usr/bin/env node
/**
 * Validate dsh-switchman's cordis.patch.yml, index.js, and package.json.
 *
 * Checks:
 * 1. Preset-decoupling invariant (1.12.0): the patch parses as a YAML array
 *    carrying exactly ONE insert row (this bundle's own Host-half plugin
 *    row) and ZERO id-targeted overrides. The four factory presets are no
 *    longer touched: the doctrine mounts at runtime (host/doctrine.js,
 *    "switchman:doctrine" section at order 10200) and the compaction
 *    auto:false arbitration is gone with the overrides. A DSH preset upgrade
 *    can therefore never break session creation again (the 0.3.0-rc.1
 *    incident: stale replicas of removed factory rows failed to compose).
 *    Any re-appearance of a preset override fails here.
 * 2. package.json keeps the client-half discovery surface intact: the
 *    "./client" and "./package.json" exports and the dsh.client declaration
 *    are hard requirements of the Host's client-module scan
 *    (@deepseek-ai/dsh-client-modules); dropping any of them makes the
 *    session-header badge silently vanish (server 404, no console errors).
 * 3. Every skills/<name>/ directory carries a parseable SKILL.md whose
 *    frontmatter name matches the directory, and db-query keeps its
 *    scripts/ and references/ intact.
 * 4. Bundle isolation: package.json declares NO ordinary runtime
 *    dependencies — @deepseek-ai/schemastery stays a peerDependency, so an
 *    install can never hoist a second copy into the profile root and shadow
 *    the host's (the mechanism that crashed dshmarket while 1.7.0 shipped
 *    schemastery as a dependency).
 * 5. KV-cache stability: the watermark protocol texts stay digit-free and
 *    deterministic, ok tier renders "", and the live numbers go only through
 *    the systemPrompt.context tail channel (see host/context-watch.js).
 * 6. Intent layer: the OFF-resident adapter (listModels hides the group,
 *    the null route throws the documented error), the effectiveContextWindow
 *    0.8 handover floor, the intent-state overflow-risk probe (normal /
 *    null / throwing resolveModelInfo), and the 11-dictionary surface.
 */
import assert from "node:assert";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
// The bundle no longer reads the installed DSH app (zero preset comparison
// since 1.12.0): the devDependency yaml parser is enough for the patch parse.
const YAML = (await import("yaml")).default;

const MINE = fileURLToPath(new URL("../cordis.patch.yml", import.meta.url));
const PKG = fileURLToPath(new URL("../package.json", import.meta.url));
const SKILLS_DIR = fileURLToPath(new URL("../skills/", import.meta.url));

const load = (path) =>
	YAML.parse(path, {
		customTags: [
			{
				tag: "tag:yaml.org,2002:js",
				resolve(str) {
					return `!!js ${str}`;
				},
			},
		],
	});

const mine = load(readFileSync(MINE, "utf8"));
assert.ok(Array.isArray(mine), "patch must be a YAML array");

const inserts = mine.filter((entry) => "insert" in entry);
const overrides = mine.filter((entry) => !("insert" in entry));
// Preset-decoupling invariant: any id-targeted row re-couples the bundle to
// one DSH preset generation and re-opens the 0.3.0-rc.1 upgrade-breakage
// class. The doctrine travels through host/doctrine.js instead.
assert.equal(
	overrides.length,
	0,
	"preset overrides are forbidden since 1.12.0 — the factory presets must stay untouched (doctrine mounts at runtime via host/doctrine.js)",
);
assert.equal(
	inserts.length,
	1,
	"expected exactly 1 insert entry (the bundle's own Host-half plugin row)",
);
assert.equal(inserts[0].insert.length, 1);
assert.equal(inserts[0].insert[0].name, "dsh-switchman", "insert row must name this package");
assert.equal(inserts[0].insert[0].id, "dsh-switchman-host");

// The doctrine must actually be mounted by the host half (static
// "switchman:doctrine" section at order 10200 — host/doctrine.js).
const HOST_INDEX_SOURCE = readFileSync(fileURLToPath(new URL("../index.js", import.meta.url)), "utf8");
assert.match(HOST_INDEX_SOURCE, /import \{ applyDoctrine \} from "\.\/host\/doctrine\.js";/u, "index.js must mount host/doctrine.js");
assert.match(HOST_INDEX_SOURCE, /applyDoctrine\(ctx\);/u, "index.js must call applyDoctrine at apply time");
const DOCTRINE_SOURCE = readFileSync(fileURLToPath(new URL("../host/doctrine.js", import.meta.url)), "utf8");
assert.match(DOCTRINE_SOURCE, /name:\s*"switchman:doctrine"/u, "doctrine.js must register the switchman:doctrine section");
assert.match(DOCTRINE_SOURCE, /order:\s*10200/u, "doctrine section must keep the DEPLOYMENT_PERSONA_SUFFIX order 10200");
assert.match(DOCTRINE_SOURCE, /interpolate:\s*false/u, "doctrine section must skip interpolation");
console.log("OK: patch carries zero preset overrides (factory presets untouched) + one insert row");
console.log("OK: doctrine mounts at runtime (switchman:doctrine, order 10200, interpolate:false)");

// --- package.json: client-half discovery surface (regression guard) ---
const pkg = JSON.parse(readFileSync(PKG, "utf8"));
assert.equal(pkg.name, "dsh-switchman", "package name changed");
const exportsMap = pkg.exports ?? {};
assert.equal(exportsMap["."], "./index.js", 'exports["."] must stay "./index.js"');
assert.equal(
	exportsMap["./client"],
	"./client.js",
	'exports["./client"] must stay "./client.js" — the client-module scan throws without it',
);
assert.equal(
	exportsMap["./package.json"],
	"./package.json",
	'exports["./package.json"] must stay exposed — the discovery probe resolve("<pkg>/package.json") silently fails otherwise',
);
assert.equal(pkg.dsh?.bundle?.patch, "./cordis.patch.yml", 'dsh.bundle.patch must stay "./cordis.patch.yml"');
const decl = pkg.dsh?.client;
assert.ok(decl && decl.platform === "web", "dsh.client.platform must be web");
assert.ok(
	Array.isArray(decl.inject) &&
		decl.inject.includes("@deepseek-ai/dsh-client-locale") &&
		decl.inject.includes("@deepseek-ai/dsh-client-ui-conversation"),
	"dsh.client.inject must list both the locale and conversation client halves (client.js injects the locale face)",
);
for (const target of ["index.js", "client.js"]) {
	assert.ok(existsSync(fileURLToPath(new URL(`../${target}`, import.meta.url))), `${target} is missing`);
}

// --- npm publish / marketplace readiness --------------------------------
// The market display path reads <package>/locale/en.json (+ <lang>.json
// siblings) and package.json's `icon` (dsh-app-boot readPluginMeta); the
// client-module scan additionally needs the ./locale/*.json export exposed.
assert.equal(pkg.private, undefined, "package.json must not stay private for npm publishing");
assert.equal(pkg.dsh?.manifestVersion, 1, "dsh.manifestVersion must be 1");
assert.equal(typeof pkg.engines?.dsh, "string", "engines.dsh must be declared as a SemVer range");
// --- bundle isolation invariant (the dshmarket conflict, 2026-10) ----------
// dsh-switchman must ship ZERO ordinary runtime dependencies. Host-plane
// packages (@deepseek-ai/schemastery, cordis, dsh-*) are provided by the
// running DSH and must be declared as peerDependencies only: the runtime
// resolver answers a peer import from the host's own copy, while an ordinary
// dependency is physically installed into the profile workspace
// (<profile>/node_modules/@deepseek-ai/schemastery) where it SHADOWS the
// host copy for every other profile-resident package — dshmarket included.
// That dual-instance split is what crashed the plugin market while 1.7.0
// carried schemastery as a dependency. A future `dependencies` entry (or a
// bundled transitive one) reintroduces the conflict class.
assert.deepEqual(
	pkg.dependencies ?? {},
	{},
	"dsh-switchman must declare NO runtime dependencies — host-plane packages go to peerDependencies (profile-root hoisting shadows the host's copy and crashes dshmarket)",
);
assert.equal(
	pkg.peerDependencies?.["@deepseek-ai/schemastery"],
	"^3.18.1",
	"@deepseek-ai/schemastery must stay a peerDependency with the ecosystem range ^3.18.1 (same range dshmarket declares)",
);
assert.equal(
	exportsMap["./locale/*.json"],
	"./locale/*.json",
	'exports["./locale/*.json"] must stay exposed for the plugin-meta locale scan',
);
const ICON = fileURLToPath(new URL("../icon.svg", import.meta.url));
assert.ok(existsSync(ICON), "icon.svg is missing");
assert.ok(statSync(ICON).size <= 256 * 1024, "icon.svg exceeds the 256 KiB plugin-meta limit");
for (const published of [
	"index.js",
	"client.js",
	"host/",
	"skills/db-query/SKILL.md",
	"skills/db-query/scripts",
	"skills/git-commit-message/SKILL.md",
	"skills/requirement-docs/SKILL.md",
	"skills/sharp-review/SKILL.md",
	"skills/advisory-modes/SKILL.md",
	"locale/",
	"icon.svg",
	"cordis.patch.yml",
]) {
	assert.ok(pkg.files?.includes(published), `package.json files must include "${published}"`);
}
for (const lang of ["en", "zh"]) {
	const metaPath = fileURLToPath(new URL(`../locale/${lang}.json`, import.meta.url));
	assert.ok(existsSync(metaPath), `locale/${lang}.json is missing (plugin display meta)`);
	const meta = JSON.parse(readFileSync(metaPath, "utf8")).meta;
	assert.equal(typeof meta?.title, "string", `locale/${lang}.json: meta.title must be a string`);
	assert.ok(meta.title.length > 0, `locale/${lang}.json: meta.title is empty`);
	assert.equal(typeof meta?.description, "string", `locale/${lang}.json: meta.description must be a string`);
	assert.ok(meta.description.length > 0, `locale/${lang}.json: meta.description is empty`);
}
const HOST_CONFIG = fileURLToPath(new URL("../host/config.js", import.meta.url));
assert.ok(existsSync(HOST_CONFIG), "host/config.js is missing");
const CONFIG_SOURCE = readFileSync(HOST_CONFIG, "utf8");
assert.match(CONFIG_SOURCE, /export const Config = z\.object/u, "host/config.js must export the Config schema");
assert.match(
	CONFIG_SOURCE,
	/import z from "@deepseek-ai\/schemastery"/u,
	"host/config.js must build its schema on @deepseek-ai/schemastery",
);
const CLIENT_SOURCE = readFileSync(fileURLToPath(new URL("../client.js", import.meta.url)), "utf8");
assert.match(CLIENT_SOURCE, /ctx\.locale\.register\(/u, "client.js must register its locale namespace");
assert.match(CLIENT_SOURCE, /ctx\.locale\.bind\(/u, "client.js must bind its locale namespace");

// --- bundled capability snapshot: parseable and non-empty ------------------
// host/lib/rank.js serves pool ordering from host/data/capability-default.json
// and degrades SILENTLY to an empty table on any read/parse failure (warn
// once, pools keep configured order) — so a corrupt or emptied snapshot can
// ship without any other gate going red. Assert here instead: the file must
// parse and yield at least one model entry; rank's own unit tests cover the
// scoring semantics.
const CAPABILITY_JSON = fileURLToPath(new URL("../host/data/capability-default.json", import.meta.url));
assert.ok(existsSync(CAPABILITY_JSON), "host/data/capability-default.json is missing");
const capabilityData = JSON.parse(readFileSync(CAPABILITY_JSON, "utf8"));
assert.equal(
	typeof capabilityData.models,
	"object",
	"capability-default.json must carry a models table",
);
assert.ok(
	capabilityData.models !== null &&
		!Array.isArray(capabilityData.models) &&
		Object.keys(capabilityData.models).length > 0,
	"capability-default.json models table must not be empty (rank silently degrades to no capability tiers)",
);

// --- bundled skills: same parse subset as index.js, shape + assets intact ---
const INDEX_SOURCE = readFileSync(fileURLToPath(new URL("../index.js", import.meta.url)), "utf8");
assert.match(INDEX_SOURCE, /inject\s*=\s*\[[^\]]*"skills"/u, "index.js must inject the skills service");
assert.match(
	INDEX_SOURCE,
	/registerProvider/u,
	"index.js must register its skill provider through ctx.skills.registerProvider",
);

const parseFrontmatter = (raw, path) => {
	const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/u.exec(raw);
	assert.ok(frontmatter, `${path}: missing YAML frontmatter`);
	const fields = {};
	for (const line of frontmatter[1].split(/\r?\n/u)) {
		const match = /^([A-Za-z][\w-]*):[ \t]*(.*)$/u.exec(line);
		if (match === null) continue;
		let value = match[2].trim();
		if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) value = value.slice(1, -1);
		fields[match[1]] = value;
	}
	return fields;
};

const skillDirs = readdirSync(SKILLS_DIR, { withFileTypes: true })
	.filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
	.map((entry) => entry.name);
assert.ok(skillDirs.length > 0, "skills/ is empty — the bundled skills disappeared");
for (const skillName of skillDirs) {
	const skillMd = join(SKILLS_DIR, skillName, "SKILL.md");
	assert.ok(existsSync(skillMd), `${skillName}: SKILL.md is missing`);
	const fields = parseFrontmatter(readFileSync(skillMd, "utf8"), skillMd);
	assert.equal(fields.name, skillName, `${skillName}: frontmatter name must match the directory name`);
	assert.ok(fields.description?.length > 0, `${skillName}: frontmatter description is empty`);
}
for (const asset of [
	"db-query/scripts/mysql-query.js",
	"db-query/scripts/redis-query.js",
	"db-query/scripts/setup.sh",
	"db-query/scripts/lib/mysql-readonly.js",
	"db-query/scripts/lib/redis-readonly.js",
	"db-query/references/mysql.md",
	"db-query/references/redis.md",
	"db-query/references/security.md",
	"requirement-docs/references/templates.md",
]) {
	assert.ok(existsSync(join(SKILLS_DIR, asset)), `skills/${asset} is missing`);
}

// Every skill asset on disk must ship: a SKILL.md that points at a reference
// or script missing from the tarball fails only inside the installed plugin,
// not here. Walk skills/ and require each file to be covered by a package.json
// "files" entry — an exact file, or a directory entry covering its subtree —
// so a new skill's assets are guarded the moment they land, with no list to
// maintain. npm never packs dotfiles or node_modules (skills/db-query keeps a
// local dependency install there): skip both, as npm-packlist does.
const skillFileEntries = pkg.files.filter((entry) => entry.startsWith("skills/"));
for (const entry of skillFileEntries) {
	assert.doesNotMatch(
		entry,
		/[*?[\]!]/u,
		`package.json files entry "${entry}" uses a glob — the ship check below only models plain file and directory entries`,
	);
}
const isShipped = (relative) =>
	skillFileEntries.some((entry) => relative === entry || relative.startsWith(`${entry.replace(/\/+$/u, "")}/`));
const skillFiles = [];
const collectSkillFiles = (dir, relative = "") => {
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		// Dotfiles (.DS_Store) and a nested dependency install never reach the tarball.
		if (entry.name.startsWith(".") || entry.name === "node_modules") continue;
		const child = `${relative}${entry.name}`;
		if (entry.isDirectory()) collectSkillFiles(join(dir, entry.name), `${child}/`);
		else skillFiles.push(child);
	}
}
collectSkillFiles(SKILLS_DIR);
for (const relative of skillFiles) {
	assert.ok(isShipped(`skills/${relative}`), `skills/${relative} exists on disk but no package.json files entry ships it`);
}
// And every reference a SKILL.md names must exist on disk: a stale pointer
// ships a skill that cannot be followed.
for (const skillName of skillDirs) {
	const source = readFileSync(join(SKILLS_DIR, skillName, "SKILL.md"), "utf8");
	for (const [, ref] of source.matchAll(/(?<![\w./-])(?:\.\/)?((?:references|scripts)\/[\w./-]+\.(?:md|sh|c?js|mjs))/gu)) {
		assert.ok(existsSync(join(SKILLS_DIR, skillName, ref)), `${skillName}: SKILL.md points at "${ref}" but that file is missing`);
	}
}

// Shipped scripts with a shebang must keep the exec bit: SKILL.md documents them
// as `./scripts/<name>`, and npm pack keeps the on-disk mode (= git 100755) as-is.
for (const skillName of skillDirs) {
	const scriptsDir = join(SKILLS_DIR, skillName, "scripts");
	if (!existsSync(scriptsDir)) continue;
	for (const entry of readdirSync(scriptsDir, { withFileTypes: true })) {
		if (!entry.isFile()) continue;
		const path = join(scriptsDir, entry.name);
		if (readFileSync(path).subarray(0, 2).toString("latin1") !== "#!") continue;
		assert.ok(
			(statSync(path).mode & 0o111) !== 0,
			`skills/${skillName}/scripts/${entry.name} has a shebang but no exec bit (git mode must be 100755)`,
		);
	}
}

// ---- KV-cache stability guard (watermark head/tail split) -------------------
// The watermark's static protocol lives in systemPrompt.section (byte-stable
// request head); the live tier + bucketed used reading lives ONLY in the
// systemPrompt.context tail channel (append-only runtime-context snapshot).
// Any digit leaking into the protocol texts would churn the head per step and
// kill the prompt-cache prefix again — these assertions pin the invariant.

// ---- 7. KV-cache stability: the watermark head protocol stays byte-stable
// (digit-free), and — since v1.11 (docs/ladder-fold.md) — the TAIL channel
// is number-free too: tier directives carry no used/budget/percentage
// numbers (bili lesson #2: a model told "you're at 20%" anchors on "looks
// healthy" and refuses to fold). The registration shape stays pinned.

const cw = await import(new URL("../host/context-watch.js", import.meta.url));
for (const [name, text] of [
	// Two static root heads (fold / no-fold, see rootProtocolText), sub, paused.
	["PROTOCOL_ROOT_NO_FOLD_TEXT", cw.PROTOCOL_ROOT_NO_FOLD_TEXT],
	["PROTOCOL_ROOT_TEXT", cw.PROTOCOL_ROOT_TEXT],
	["PROTOCOL_SUB_TEXT", cw.PROTOCOL_SUB_TEXT],
	["PAUSED_LINE", cw.PAUSED_LINE],
]) {
	assert.ok(text.length > 0, `${name} is empty`);
	assert.doesNotMatch(text, /\d/u, `${name} must stay digit-free (byte-stable head invariant)`);
}
assert.equal(cw.renderRootWatermark("ok", {}), "", "root watermark must be silent at ok tier");
assert.equal(cw.renderSubWatermark("ok"), "", "sub watermark must be silent at ok tier");
for (const level of ["soft", "hard", "force"]) {
	for (const status of [{}, { autoHandover: true, cooldown: true }, { phase: "compacting" }]) {
		const a = cw.renderRootWatermark(level, status);
		const b = cw.renderRootWatermark(level, status);
		assert.equal(a, b, `renderRootWatermark(${level}) must be deterministic`);
		assert.ok(a.length > 0, `${level} tier must render a live root line`);
		assert.doesNotMatch(a, /\d/u, `renderRootWatermark(${level}) must stay number-free (same invariant as the byte-stable head)`);
	}
	const s1 = cw.renderSubWatermark(level);
	const s2 = cw.renderSubWatermark(level);
	assert.equal(s1, s2, `renderSubWatermark(${level}) must be deterministic`);
	assert.ok(s1.length > 0, `${level} tier must render a live sub line`);
	assert.doesNotMatch(s1, /\d/u, `renderSubWatermark(${level}) must stay number-free (same invariant as the byte-stable head)`);
}
const cwSource = readFileSync(fileURLToPath(new URL("../host/context-watch.js", import.meta.url)), "utf8");
assert.match(cwSource, /ctx\.systemPrompt\.context\(\s*\{/u, "watermark must register the tail runtime-context channel");
assert.match(cwSource, /order:\s*300,/u, "tail context must sit after the core runtime-context placements");
assert.match(cwSource, /required:\s*true,\s*\n\s*interpolate:\s*false,/u, "tail context must survive suppressRuntimeContext and skip interpolation");
console.log("OK: watermark head protocol byte-stable; the tail channel stays number-free (model-invisibility invariant)");

console.log("OK: package.json keeps the client-half discovery surface (exports + dsh.client)");
console.log("OK: npm/market surface (icon, locale meta, files, peer-only schemastery, manifestVersion)");
console.log("OK: bundle isolation (zero runtime dependencies — host packages are peers, no profile-root shadowing)");
console.log(`OK: ${skillDirs.length} bundled skill(s) parse with intact assets: ${skillDirs.join(", ")}`);
console.log(`OK: ${skillFiles.length} bundled skill file(s) under skills/ all ship via package.json files; every reference a SKILL.md names exists`);

// ---- intent layer: OFF-resident adapter, window floor, state enrichment ----
const intent = await import(new URL("../host/intent.js", import.meta.url));

// effectiveContextWindow: the 0.8 handover floor, its opt-out, defaults, clamp.
assert.equal(intent.effectiveContextWindow({}), 250000, "empty config keeps the 250000 default window");
assert.equal(
	intent.effectiveContextWindow({ wmAutoHandover: true, intentContextWindow: 100000 }),
	250000,
	"default wmForceTokens path: floor = ceil(200000 / 0.8) must lift a small window",
);
// Boundary equality: with the default wmForceTokens the floor is the SMALLEST
// window whose 0.8 auto-compaction line still reaches the force watermark —
// 0.8 x 250000 = 200000 lands exactly on force (ceil exactness, not overshoot).
const defaultForceFloor = Math.ceil(200000 / 0.8);
assert.equal(defaultForceFloor, 250000, "default force floor is exactly ceil(200000 / 0.8)");
assert.ok(0.8 * defaultForceFloor >= 200000, "0.8 x floor reaches force (equality holds at the boundary)");
assert.ok(0.8 * (defaultForceFloor - 1) < 200000, "one token less would drop the 0.8 line below force — floor is minimal");
assert.equal(
	intent.effectiveContextWindow({ wmAutoHandover: true, intentContextWindow: 100000, wmForceTokens: 300000 }),
	375000,
	"explicit wmForceTokens drives the floor",
);
assert.equal(
	intent.effectiveContextWindow({ wmAutoHandover: true, intentContextWindow: 400000 }),
	400000,
	"a larger user window wins over the floor",
);
assert.equal(
	intent.effectiveContextWindow({ wmAutoHandover: false, intentContextWindow: 100000, wmForceTokens: 200000 }),
	100000,
	"wmAutoHandover=false must not lift the window",
);
assert.equal(intent.effectiveContextWindow({ intentContextWindow: 500 }), 1024, "window clamps up to 1024");

// Minimal cordis-flavored mock: ctx.inject(["llm"], cb) runs cb at once with
// a fake llm fiber; the registered adapter is captured for direct probing.
function mountAutoAdapter(config) {
	const mounted = [];
	const llmFiber = {
		llm: {
			registerAdapter: (_providers, adapter) => {
				mounted.push(adapter);
				return () => {};
			},
			prepareCall: () => {},
			stream: () => {},
		},
		effect: () => {},
		on: () => {},
	};
	const ctx = {
		logger: { warn: () => {} },
		inject: (_deps, body) => body(llmFiber),
		get: () => null,
	};
	intent.applyIntent(ctx, config);
	assert.equal(mounted.length, 1, "applyIntent must register the adapter");
	return mounted[0];
}

// P1: OFF keeps the adapter mounted but hides the catalog group; the flag is
// read at CALL time (a mount-time snapshot regression must turn this red).
let intentOn = false;
const liveAdapter = mountAutoAdapter({ intentEnabled: { get: () => intentOn } });
assert.deepEqual(await liveAdapter.listModels("dsh-switchman-auto"), [], "OFF listModels must hide the Auto group");
intentOn = true;
assert.equal(
	(await liveAdapter.listModels("dsh-switchman-auto")).length,
	1,
	"the SAME adapter must expose the Auto entry the moment the flag flips ON",
);
assert.equal(
	(await liveAdapter.resolveModel("dsh-switchman-auto", "auto")).context.contextWindow,
	250000,
	"resolveModel declares the effective window",
);
const offAdapter = liveAdapter;

// P1: nothing routable → explicit error, not the old TypeError on route.provider.
await assert.rejects(
	() => offAdapter.stream({ sessionId: "validate-off-route" }).next(),
	/no route available.*pick a concrete model/u,
	"the null-route stream must throw the documented error",
);

// P3: intentStateOf enrichment — resolveModelInfo normal / null / throwing tri-state.
const probeCalls = [];
const llmMock = {
	// Method shorthand on purpose: a detached call (const fn = llm.resolveModelInfo)
	// loses `this`, the assert below throws inside intentStateOf's per-candidate
	// catch, every window reads as null, and the outer minCandidateWindow
	// assertion fails — pinning the receiver-bound contract from vision.js.
	resolveModelInfo: async function probe(provider, model) {
		assert.equal(this, llmMock, "resolveModelInfo must stay receiver-bound");
		probeCalls.push(`${provider}/${model}`);
		if (provider === "boom") throw new Error("resolve failed");
		if (model === "opaque") return { name: model }; // no context → don't know
		return { context: { contextWindow: model === "wide" ? 400000 : 64000 } };
	},
};
const stateCtx = { get: (name) => (name === "llm" ? llmMock : null) };
const state = await intent.intentStateOf(
	stateCtx,
	{
		intentEnabled: true,
		wmAutoHandover: true,
		wmForceTokens: 130000,
		intentCandidates: [
			{ provider: "ok", model: "wide" },
			{ provider: "boom", model: "x" },
			{ provider: "ok", model: "opaque" },
			{ provider: "ok", model: "small" },
		],
	},
	null,
);
assert.equal(state.context.contextWindow, 250000, "intent-state reports the effective window");
assert.equal(state.context.minCandidateWindow, 64000, "probe keeps the smallest KNOWN window (null probes skipped)");
assert.equal(state.context.minCandidateModel, "small", "probe names the narrowest candidate");
assert.equal(state.context.overflowRisk, true, "64000 < 130000 flags overflow risk");
assert.deepEqual(
	probeCalls,
	["ok/wide", "boom/x", "ok/opaque", "ok/small"],
	"probes run sequentially over every candidate",
);

// Above the watermark → no risk; missing llm service → don't know, never throws.
const safeState = await intent.intentStateOf(
	stateCtx,
	{ intentCandidates: [{ provider: "ok", model: "wide" }] },
	null,
);
assert.equal(safeState.context.minCandidateWindow, 400000, "a known wide window is reported");
assert.equal(safeState.context.overflowRisk, false, "default wmForceTokens path: 400000 >= 200000 is not risky");
const noLlmState = await intent.intentStateOf(
	{ get: () => null },
	{ intentCandidates: [{ provider: "ok", model: "wide" }] },
	null,
);
assert.equal(noLlmState.context.minCandidateWindow, null, "missing llm service reads as don't know");
assert.equal(noLlmState.context.minCandidateModel, null, "no window → no model named");
assert.equal(noLlmState.context.overflowRisk, false, "don't know never flags risk");

// P2/P3 client surface: every inline dictionary carries the new key and the
// amended help text (11 dictionaries: zh/en DICTS + 9 EXTRA_UI_DICTS).
const overflowRiskKeys = CLIENT_SOURCE.match(/intentDockOverflowRisk:/gu) ?? [];
assert.equal(overflowRiskKeys.length, 11, "all 11 dictionaries must define intentDockOverflowRisk");
const windowHelps = CLIENT_SOURCE.match(/intentContextWindowHelp:/gu) ?? [];
assert.equal(windowHelps.length, 11, "all 11 dictionaries must define intentContextWindowHelp");
assert.match(
	CLIENT_SOURCE,
	/当 0\.8×窗口低于 force 水位时生效值会自动抬升/u,
	"zh intentContextWindowHelp must explain the floor",
);
// Heuristic floor for the other 10 locales: every amended help mentions the
// 0.8 ratio (decimal-comma variants included). ≥11 keeps a dropped locale red;
// pre-existing mentions elsewhere only inflate, never mask a full miss.
const ratioMentions = CLIENT_SOURCE.match(/0[.,]8/gu) ?? [];
assert.ok(ratioMentions.length >= 11, "every intentContextWindowHelp should mention the 0.8 ratio");
assert.match(
	CLIENT_SOURCE,
	/minCandidateWindow|overflowRisk/u,
	"the dock mapping must pass the overflow-risk fields through",
);
console.log("OK: intent layer (OFF-resident adapter, 0.8 window floor, overflow-risk probe, 11-dict surface)");

// Pool manual order: the one-click move-to-top control ships in all 11
// dictionaries and is wired PoolCard -> onMoveTop -> movePoolRouteToTop.
const poolTopKeys = CLIENT_SOURCE.match(/poolMoveTop:/gu) ?? [];
assert.equal(poolTopKeys.length, 11, "all 11 dictionaries must define poolMoveTop");
assert.match(
	CLIENT_SOURCE,
	/function movePoolRouteToTop\(field, index\) \{/u,
	"movePoolRouteToTop must be defined in client.js",
);
assert.match(
	CLIENT_SOURCE,
	/onMoveTop: \(index\) => \{\n\s*movePoolRouteToTop\(field, index\);/u,
	"the pool card must wire onMoveTop to movePoolRouteToTop",
);
console.log("OK: pool manual order (one-click move to top, 11-dict surface)");
