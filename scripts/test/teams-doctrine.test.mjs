/** Teams doctrine conditionalization tests (refactor guide §4.4, P0 item 4).
 *
 *  Three behaviors are pinned together: (1) `teamsMode` defaults to ON
 *  since 2026-11-20 (maintainer-proven desktop config; §4.4 P0 shipped OFF
 *  — teams were the constraint-triggered exception path), and the OFF
 *  path still renders ZERO bytes on every assembly and the DSH factory
 *  conservative team policy takes over; (2) the ON-mode doctrine is the
 *  `## 1` delegation block + the teams clauses. The teams clauses remain
 *  pinned by the byte snapshots below so any accidental rewrite fails
 *  loudly; the delegation block is owned by host/teams.js — REWRITTEN on
 *  2026-11-21 (post-trim calibration) and again on 2026-11-29 (self-first
 *  policy: act in this session by default, delegate only for context
 *  hygiene or a second perspective) — and is pinned through the
 *  DELEGATION_SECTION_TEXT import, with both pre-rewrite texts kept below
 *  as historical snapshots;
 *  (3) with the constraint layer ON, only a §4.4.1 structural-tag
 *  conjunction (≥2 of parallelizable / permission_boundary / capability_gap)
 *  meets the structural precondition for a resident team — whether to
 *  delegate at all stays ## 1's call in every variant; a miss keeps
 *  stateless subagents + on-demand skills as the default channel, and the
 *  layer being OFF (or failing internally) renders no per-turn verdict while
 *  keeping the same self-first default (rewritten 2026-11-29: the old OFF
 *  text said "ALL child delegation defaults to Agent Teams"). The §4.4.2
 *  spawn-justification requirement is advisory in every variant; the fixed
 *  discipline clauses are never rewritten.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { Config } from "../../host/config.js";
import {
	applyTeams,
	DELEGATION_SECTION_TEXT,
	TEAMS_SECTION_TEXT,
	TEAMS_STRUCTURAL_TAGS,
	structuralTeamHits,
	teamsDoctrineText,
	renderTeamsHitsDelta,
} from "../../host/teams.js";
import { recordClassifierConstraints } from "../../host/constraints.js";
import { PAUSED_LINE, PROTOCOL_ROOT_NO_FOLD_TEXT, PROTOCOL_ROOT_TEXT, foldUnavailableOf, renderRootWatermark, rootProtocolText } from "../../host/context-watch.js";

const ROOT = join(fileURLToPath(new URL(".", import.meta.url)), "..", "..");

// ---- pinned doctrine lines -------------------------------------------------
// LEGACY_DELEGATION_LINES preserve two retired "## 1" blocks verbatim: the
// original delegate-by-default text (pre-2026-11-21) and the 2026-11-21
// "symmetric" rewrite (whose heavy-work tie-breaker still routed heavy work
// to a child); the CURRENT act-by-default block is pinned through the
// DELEGATION_SECTION_TEXT import in tests 4 / 4b. LEGACY_TEAMS_LINES pin the
// constraints-OFF output (the two trigger-policy lines were rewritten on
// 2026-11-29 together with ## 1): the HEAD teams section plus the one
// appended §4.4.2 spawn-reason clause — not the raw pre-change yaml text.

const LEGACY_DELEGATION_LINES = [
	"## 1. Delegate by Default, Act Directly Only as the Exception",
	"- Delegation spends one fresh child context and returns one summary; reading and writing everything yourself bloats this session's context — costlier in the long run. Long or heavy context leans toward delegation; trivial items stay in hand.",
	"- Act directly only when ALL hold: cognitive load low or medium, total reading <200 lines, change <50 lines; tight iterate-and-probe loops (each step immediately consumes the previous result); finishing touches with expected payoff <3k tokens.",
	"- Searches with uncertain location, multi-file investigations, large refactors, independent research, or option comparisons: always delegate; recon goes to the economy lane first.",
	"- Judge once at task start; redo when scale or structure changes mid-task; conclusions need no user sign-off.",
];
const SYMMETRIC_DELEGATION_LINES = [
	"## 1. Delegate for Perspective and Isolation, Act Directly for Detail-Bearing Work",
	"- Context trimming keeps this session's growth survivable, so bloat is no longer the reason to delegate. Delegation's advantages are structural: a fresh child context, a different model/effort lane (an independent perspective), parallelism, and blast-radius isolation.",
	"- Delegate when any holds: (a) the perspective switch is the point — independent review, adversarial falsification, design or option comparison, smoke testing; (b) the parent session needs only the conclusion, never the details — mechanical batches, uncertain-location searches, multi-file investigations, large refactors, recon (recon goes to the economy lane first); (c) the work parallelizes or must stay isolated from this session's state.",
	"- Act directly when any holds: (d) a tight iterate-and-probe loop where each step immediately consumes the previous result — dispatch overhead outweighs the round-trip; (e) the details carry downstream value in this session — exact line numbers, error strings, shapes you are about to edit; (f) the item is trivial.",
	"- Trimming is not free: self-reads still pay wire tokens, folds rewrite history and break the prompt-cache prefix, and fast growth still invites throttling. Tie-breaker: for heavy work a wasted dispatch is cheaper than a mid-task wrap-up — delegate; for light work, act.",
	"- Judge once at task start; redo when scale or structure changes mid-task; conclusions need no user sign-off.",
];
const LEGACY_TEAMS_LINES = [
	"[SWITCHMAN:TEAMS] Agent Teams mode enabled. This section is the team branch dynamically injected from the persona-suffix doctrine (numbering continues from Section 4).",
	"",
	"[SWITCHMAN:CONSTRAINTS] Constraint recognition is off in this profile, so no per-turn structural-tag verdict is rendered. Whether to delegate at all is still judged by ## 1 alone (default: act in this session; delegate only for context hygiene or a second perspective).",
	"",
	"## 5. Team Trigger & Collaboration Discipline",
	"- Dispatch-channel priority (constraint recognition off): stateless subagent / subagent_fork single dispatch plus on-demand skills is the default delegation path — never form a team for the sake of it; when this session's tool catalog has spawn_teammate/list_agents (Agent Teams enabled), Agent Teams (spawn_teammate assembly, team_task_* on the shared board, send_message/wait_agent to collaborate) is the preferred channel only when the user explicitly asks in conversation or when a ## 1 (a)/(b) case genuinely needs standing members with a shared board — otherwise stateless dispatch, still following the collaboration discipline below.",
	"- Teams unavailable → fall back immediately, never retry: without spawn_teammate/list_agents in the tool catalog (bundle inactive or unsupported in this session), or when spawn_teammate reports provisioning failed / creation failure, switch directly to subagent/subagent_fork dispatch and keep working; do not repeatedly retry the teams channel. As a teammate yourself (not Lead), keep the original rule: no spawn_teammate; use subagent when you need to delegate downward. workflow is only for explicitly requested workflows or scripted large-scale orchestration — never by default.",
	"- Write-domain isolation: declare non-overlapping write_scopes on shared tasks; keep the task board and dependency order via team_task_*; the Lead assembles the final diff, re-checks key changes, and runs tests; use wait_agent until required teammates finish — never conclude before results return.",
	"- Subagent message channel: child session ids returned by subagent/workflow are reachable only through the child_message bridge — send_message resolves TEAMMATE NAMES only and reports active teammate '…' not found for any child session id; that error does NOT mean the child died. Switch to child_message before re-dispatching or declaring death.",
	"- run_code parallel isolation: calls that mutate the team environment (member roster, tool table) — spawn_teammate / send_message — must not run Promise.all-parallel with file/search tools inside one run_code program; during the concurrency window other tool bindings may misreport unknown tool '…' (UNKNOWN_TOOL). Let such calls occupy their own step. When a previously working tool suddenly reports UNKNOWN_TOOL, retry the same call verbatim on the next step — do not switch tool names or abandon the task.",
	"- Resident members declare their constraint rationale first (advisory soft rule): before spawn_teammate, declare which constraint tag fired (e.g. 'hit parallelizable + permission_boundary'); when the constraint layer is off (no [SWITCHMAN:CONSTRAINTS] line), declare the irreplaceable structural reason instead (parallel independent subtasks / permission isolation / sustained collaboration). A missing declaration never blocks dispatch — this clause is a declaration requirement only; it does not change spawn-channel availability.",
];

// ---- fake host plumbing -----------------------------------------------------

/** Minimal host ctx for applyTeams: collects sections + listeners; the
 *  missing pluginManager makes the deferred orchestration land in its
 *  "unavailable" warn branch (same as teams-sync.test.mjs). */
function fakeApplyHost() {
	const sections = [];
	const contexts = [];
	const listeners = new Map();
	const log = [];
	return {
		ctx: {
			sections,
			contexts,
			systemPrompt: {
				section: (def) => sections.push(def),
				context: (def) => contexts.push(def),
			},
			on: (name, fn) => {
				if (!listeners.has(name)) listeners.set(name, []);
				listeners.get(name).push(fn);
			},
			logger: {
				warn: (m) => log.push(["warn", m]),
				info: (m) => log.push(["info", m]),
			},
			get: () => undefined,
		},
		sections,
		contexts,
		listeners,
		log,
	};
}
const cfg = (teamsMode, constraintsEnabled = false) => ({
	teamsMode: { get: () => teamsMode },
	constraintsEnabled: { get: () => constraintsEnabled },
});
const AGENT = (id) => ({ session: { id } });

function mount(ctx, config) {
	applyTeams(ctx, config);
	assert.equal(ctx.sections.length, 1);
	assert.equal(ctx.sections[0].name, "switchman:teams");
	assert.equal(ctx.sections[0].order, 10250);
	assert.equal(ctx.contexts.length, 1);
	assert.equal(ctx.contexts[0].name, "switchman:teams-hits");
	assert.equal(ctx.contexts[0].order, 360);
	assert.equal(ctx.contexts[0].required, true);
	assert.equal(ctx.contexts[0].interpolate, false);
	return { section: ctx.sections[0], payload: ctx.contexts[0] };
}

// ---- 1. the default --------------------------------------------------------------

test("teamsMode defaults to ON (2026-11-20 promotion); constraints default ON", () => {
	const parsed = Config({});
	assert.equal(parsed.teamsMode.get(), true);
	assert.equal(parsed.constraintsEnabled.get(), true);
});

// ---- 2. OFF renders zero bytes (the old non-teams session shape) ------------------

test("teamsMode OFF renders zero bytes on every assembly (delegation gone too)", () => {
	const { ctx } = fakeApplyHost();
	const { section, payload } = mount(ctx, cfg(false));
	assert.equal(section.text({ agent: AGENT("s-off") }), "");
	assert.equal(section.text({ agent: null }), "");
	assert.equal(section.text({}), "");
	assert.equal(section.text(), "");
	assert.equal(payload.text({ agent: AGENT("s-off") }), "");
	assert.equal(payload.text({ agent: null }), "");
	assert.equal(payload.text({}), "");
	assert.equal(payload.text(), "");
});

// ---- 3. the yaml no longer ships the delegation block -----------------------------

test("the patch carries no doctrine at all (insert-only since 1.12.0)", () => {
	const yaml = readFileSync(join(ROOT, "cordis.patch.yml"), "utf8");
	// The factory presets are never restated and no doctrine text rides on
	// them any more — the whole doctrine lives in host/doctrine.js and the
	// [SWITCHMAN:TEAMS] section. Any doctrine heading re-appearing in the
	// patch means the preset-decoupling invariant broke.
	for (const retired of [
		"## 1. Delegate by Default",
		"delegate by default",
		"Delegate for Perspective",
		"Act in This Session by Default",
		"## 2. Orchestration",
		"## 3. Tiered Verification",
		"## Native Edit Discipline",
		"## 4. Boundaries",
		"dsh-switchman autonomous-agent orchestration doctrine",
		"- id: persona",
		"- id: preset-standard",
		"- id: preset-ptc",
		"- id: preset-minimal",
		"- id: preset-cordis",
		"auto: false",
	]) {
		assert.ok(!yaml.includes(retired), `patch must stay doctrine-free: ${retired}`);
	}
});

test("the doctrine text moved to host/doctrine.js verbatim", () => {
	const doctrine = readFileSync(join(ROOT, "host", "doctrine.js"), "utf8");
	// The boundary rule survives verbatim (the user override always wins —
	// guide risk table, manual /team path) and the section headings keep
	// their order (## 2 orchestration, ## 3 verification, ## 4 boundaries).
	assert.ok(doctrine.includes("that immediate request overrides this section"), "immediate-exit rule preserved");
	assert.ok(doctrine.includes("## 2. Orchestration"), "following doctrine heading intact");
});

// ---- 3b. §3 verification defaults to in-session; the tester is risk-gated ----

test("§3: in-session verification is the standard, the tester is dispatched only for risk", () => {
	const doctrine = readFileSync(join(ROOT, "host", "doctrine.js"), "utf8");
	assert.ok(doctrine.includes("Default: verify in this session"), "in-session verification stated as the default");
	assert.ok(doctrine.includes("This is the standard, not a downgrade."), "in-session verification is not framed as a downgrade");
	assert.ok(!doctrine.includes("Changes >20 lines"), "the unconditional >20-line tester dispatch is retired");
	assert.match(doctrine, /Hand to a tester only when an independent perspective adds information the author cannot supply/u);
	assert.ok(doctrine.includes("silently skipping a required tester or reviewer is forbidden"), "skipping a REQUIRED verification stays forbidden");
	// The zh market description ships in the package and must describe the same
	// policy as the READMEs (a reviewer caught it still saying advantage-first).
	const zh = JSON.parse(readFileSync(join(ROOT, "locale/zh.json"), "utf8"));
	assert.ok(!zh.meta.description.includes("按优势委派"), "zh locale no longer describes advantage-first delegation");
	assert.ok(zh.meta.description.includes("自优先编排"), "zh locale describes the self-first doctrine");
});

// ---- 4. constraints OFF: self-first default, no per-turn verdict ----------------

test("teamsMode ON + constraints OFF renders the doctrine body byte-for-byte", () => {
	const { ctx } = fakeApplyHost();
	const { section, payload } = mount(ctx, cfg(true, false));
	const text = section.text({ agent: AGENT("s-legacy") });
	const doctrine = DELEGATION_SECTION_TEXT + "\n\n" + TEAMS_SECTION_TEXT;
	assert.equal(text, doctrine);
	assert.equal(payload.text({ agent: AGENT("s-legacy") }), "", "constraints OFF keeps the delta empty");
	// The exported pieces compose to exactly that body too.
	assert.equal(TEAMS_SECTION_TEXT, LEGACY_TEAMS_LINES.join("\n"));
	assert.equal(teamsDoctrineText({ constraintsEnabled: false, hitTags: [] }), doctrine);
	assert.notEqual(DELEGATION_SECTION_TEXT, LEGACY_DELEGATION_LINES.join("\n"), "the delegation block has moved past the retired bloat-era text");
	assert.notEqual(DELEGATION_SECTION_TEXT, SYMMETRIC_DELEGATION_LINES.join("\n"), "the delegation block has moved past the retired heavy-work tie-breaker text");
});

test("constraints OFF means the suggestion mechanism is off, not teams-by-default (2026-11-29)", () => {
	const text = teamsDoctrineText({ constraintsEnabled: false, hitTags: [] });
	// Retired pre-self-first wording: the OFF variant used to be the MOST
	// aggressive text ("ALL child delegation defaults to Agent Teams … judge
	// and trigger autonomously"), contradicting ## 1 head-on.
	for (const retired of [
		"ALL child delegation defaults to Agent Teams",
		"judge and trigger autonomously",
		"pre-authorizes it",
		"installing dsh-switchman pre-authorizes",
		"one-shot, no-shared-state single investigations",
		"defaults to Agent Teams",
	]) {
		assert.ok(!text.includes(retired), `constraints-OFF retired phrasing gone: ${retired}`);
	}
	// OFF is described as "no per-turn verdict", and ## 1 stays the judge.
	assert.ok(text.includes("Constraint recognition is off in this profile"), "OFF states that recognition is off");
	assert.ok(text.includes("no per-turn structural-tag verdict"), "OFF states that no verdict is rendered");
	assert.ok(text.includes("Whether to delegate at all is still judged by ## 1 alone"), "## 1 stays the only judge of whether to delegate");
	// A team is the preferred channel only under the two legitimate ways.
	assert.ok(text.includes("Agent Teams (spawn_teammate assembly, team_task_* on the shared board, send_message/wait_agent to collaborate) is the preferred channel"), "teams framed as a channel, not a default");
	assert.ok(text.includes("only when the user explicitly asks in conversation"), "user-requested path preserved");
	assert.ok(text.includes("or when a ## 1 (a)/(b) case genuinely needs standing members"), "the ## 1 (a)/(b) path is named");
	assert.ok(text.includes("never form a team for the sake of it"), "never-for-the-sake-of-it preserved");
	// The miss/hit/legacy variants all name the same structural fact and the
	// same fixed discipline clauses.
	for (const line of LEGACY_TEAMS_LINES.slice(7)) {
		assert.ok(text.includes(line), "discipline clause preserved verbatim");
	}
});

// ---- 4a. internal error fails CONSERVATIVE to the static not-hit text ------------

test("doctrine renderer fails conservative: the catch falls back to the static not-hit text, never the OFF/teams-first text", () => {
	// The doctrine closure's try block is two statements — a readBool (which
	// swallows its own getter errors to undefined) and the pure
	// teamsDoctrineText — so the catch is defensive against future refactors
	// rather than reachable from today's inputs. Pin the fallback TARGET on
	// both ends: (1) the source must route the catch to the not-hit variant
	// (constraintsEnabled: true, never the OFF variant that used to carry
	// "ALL child delegation defaults to Agent Teams"); (2) that target is a
	// static body that depends on no classifier verdict and never suggests
	// a team.
	const source = readFileSync(join(ROOT, "host/teams.js"), "utf8");
	const catchBlock = source.slice(source.indexOf("Fail CONSERVATIVE"), source.indexOf("payload: (context)"));
	assert.ok(catchBlock.length > 0, "the doctrine catch block is located");
	assert.ok(
		catchBlock.includes("return teamsDoctrineText({ constraintsEnabled: true, hitTags: [] });"),
		"the catch must return the not-hit variant",
	);
	assert.ok(!catchBlock.includes("constraintsEnabled: false"), "the catch must not return the constraints-OFF variant");
	// The target: byte-identical to the ON/miss head every non-hit session
	// reads, classifier-independent, and never suggesting a team.
	const target = teamsDoctrineText({ constraintsEnabled: true, hitTags: [] });
	assert.ok(target.startsWith(DELEGATION_SECTION_TEXT), "the delegation block still renders (never silence)");
	assert.ok(target.includes("No team-constraint combination hit"), "the not-hit trigger pair is what renders");
	assert.ok(target.includes("a resident Agent Team is not suggested"), "the fallback never suggests a team");
	assert.ok(!target.includes("Constraint recognition is off in this profile"), "not the OFF variant");
	assert.ok(!target.includes("defaults to Agent Teams"), "never the teams-first text");
	// Every discipline clause survives the fallback.
	for (const line of LEGACY_TEAMS_LINES.slice(7)) {
		assert.ok(target.includes(line), "discipline clause preserved verbatim through the fallback");
	}
});

// ---- 4b. the delegation block carries the 2026-11-29 self-first policy --------

test("delegation block: act-by-default policy, retired nudges gone", () => {
	assert.ok(DELEGATION_SECTION_TEXT.startsWith("## 1. Act in This Session by Default"), "heading numbering intact");
	for (const retired of [
		"Delegate by Default",
		"bloats this session",
		"<200 lines",
		"<50 lines",
		"costlier in the long run",
		// Retired on 2026-11-29: the heavy-work tie-breaker routed heavy
		// work to a child, and the trigger list swept ordinary
		// investigations (uncertain-location searches, multi-file work,
		// large refactors, recon) into delegation.
		"Tie-breaker",
		"uncertain-location searches",
		"multi-file investigations",
		"large refactors",
		"economy lane first",
	]) {
		assert.ok(!DELEGATION_SECTION_TEXT.includes(retired), `retired phrasing gone: ${retired}`);
	}
	for (const anchor of [
		// The default is in-session work, and its reason is the context
		// this session already holds plus the warm cache.
		"Default: do the work here",
		"warm prompt cache",
		// Exactly two delegable classes.
		"Delegate ONLY when one holds",
		"context hygiene",
		"a second perspective",
		// Weight / volume / pressure / parallelism are non-reasons, and the
		// section wins over conflicting base guidance.
		"Parallelism alone is not a trigger",
		"context pressure is high",
		"this section decides",
		// Scope of that override: base guidance only, never this doctrine's
		// own sections (so §3 verification and §4 boundaries keep their force).
		"Base guidance means the host prompt, tool descriptions, and skills",
		"the other sections of this doctrine keep their full force",
		// Pressure response: narrow + persist + fold.
		"narrow the reads",
		".dsh-switchman/",
		"let the fold run",
		// The fold-unavailable valve (2026-12-25): a watermark line — not the
		// model's own pressure argument — may direct a carrying-cost dispatch.
		"Without a fold engine (context trimming off)",
		"[SWITCHMAN:WATERMARK] line may direct a carrying-cost dispatch",
		"still no reason",
		// Self-contained prompts and in-session integration of results.
		"never a fork of the reasoning it should audit",
		"THIS session integrates them",
		"conclusions need no user sign-off",
	]) {
		assert.ok(DELEGATION_SECTION_TEXT.includes(anchor), `self-first anchor present: ${anchor}`);
	}
});

// ---- 4c. the watermark copy no longer nudges toward delegation ----------------

test("watermark lines answer pressure with narrower reads, never with a delegation nudge", () => {
	const lines = [
		["soft", renderRootWatermark("soft", {})],
		["soft (dynamic cost)", renderRootWatermark("soft", { reason: "dynamic_cost" })],
		["hard", renderRootWatermark("hard", {})],
		["hard (dynamic growth)", renderRootWatermark("hard", { reason: "dynamic_growth" })],
		["force", renderRootWatermark("force", {})],
		["force (auto handover armed)", renderRootWatermark("force", { autoHandover: true, tool: true })],
		["force (handover phase: backup)", renderRootWatermark("force", { phase: "backup" })],
		["force (cooldown)", renderRootWatermark("force", { autoHandover: true, cooldown: true })],
		["protocol", PROTOCOL_ROOT_TEXT],
		["protocol (fold unavailable)", PROTOCOL_ROOT_NO_FOLD_TEXT],
		["paused", PAUSED_LINE],
	];
	// Retired nudges (2026-11-29): pressure used to be answered by handing
	// the reading to a child. The soft line may still NAME the one narrow
	// delegable case, but it must not tell the model to prefer delegating.
	const nudges = [
		/prefer delegat/u,
		/delegat\w* the (bulk|remaining) reading/u,
		/over reading more context yourself/u,
		/details stay actionable in the child/u,
		/or delegate the remaining/u,
		/via subagent\/workflow/u,
	];
	for (const [name, line] of lines) {
		assert.ok(line.length > 0, `${name} renders a line`);
		for (const nudge of nudges) {
			assert.doesNotMatch(line, nudge, `${name} must not carry a delegation nudge`);
		}
		// MODEL-VISIBILITY policy (cache-stability invariant): no model-facing
		// watermark line carries a digit — no token counts, budgets, or
		// percentages. Pinned over every rendered variant so a future branch
		// (dynamic_cost, phase lines, …) cannot reintroduce one unnoticed.
		assert.doesNotMatch(line, /\d/u, `${name} must be digit-free`);
	}
	// The no-fold protocol paraphrase describes the soft line as narrowing
	// reads; the fold head promises that no soft or hard line arrives.
	assert.match(PROTOCOL_ROOT_NO_FOLD_TEXT, /a soft line asks you to narrow the reads now/u);
	assert.match(PROTOCOL_ROOT_TEXT, /no soft or hard line arrives while folding is active/u);
	// The pressure response is the self-first one: narrow reads + persist.
	assert.match(renderRootWatermark("soft", {}), /narrow the reads now/u);
	assert.match(renderRootWatermark("soft", {}), /\.dsh-switchman\//u);
	assert.match(renderRootWatermark("soft", { reason: "dynamic_cost" }), /targeted ranges/u);
});

// ---- 4d. fold-unavailable valve (2026-12-25) ----------------------------------

test("fold-unavailable watermark copy: the hard line prepares the change of hands, narrow valve only", () => {
	const OFF = { foldUnavailable: true };
	// Fold available (the default argument): the soft line keeps its bytes;
	// the hard line changed once on 2026-12-27 — pressure is a change of
	// hands, never a wrap-up (handoff-continuation design), a sanctioned
	// prefix invalidation (cache-safe design §4.1).
	const SOFT =
		"[SWITCHMAN:WATERMARK] soft tier: narrow the reads now — targeted ranges over whole files, conclusions persisted under .dsh-switchman/ — so folding stays cheap; delegate only bulk low-value ingestion whose raw output would bury the thread's key facts.";
	const HARD =
		"[SWITCHMAN:WATERMARK] hard tier: stop broad reading (read/glob/grep are budget-limited this turn) and prepare the change of hands — open no new ground, persist the task ledger under .dsh-switchman/ (done / not done, with file:line facts), and finish the step in progress; the task is not complete, a handover or a HANDOFF block carries it on. " +
		"If a fold or handover was committed within the last turn, this tier may reflect pre-fold pressure — the next turn carries the reduced history; do not re-verify with broad reads.";
	assert.equal(renderRootWatermark("soft", {}), SOFT);
	assert.equal(renderRootWatermark("hard", {}), HARD);
	assert.equal(renderRootWatermark("soft", {}, { foldUnavailable: false }), SOFT);
	assert.equal(renderRootWatermark("hard", {}, { foldUnavailable: false }), HARD);
	// The valve is one fixed sentence appended to both hard lines and the
	// dynamic-cost soft line; the force line ignores the flag.
	assert.ok(renderRootWatermark("hard", {}, OFF).startsWith(HARD + " "), "hard (fold unavailable) keeps its base line");
	const VALVE = renderRootWatermark("hard", {}, OFF).slice(HARD.length);
	for (const [level, status] of [
		["hard", { reason: "dynamic_growth" }],
		["soft", { reason: "dynamic_cost" }],
	]) {
		assert.equal(renderRootWatermark(level, status, OFF), renderRootWatermark(level, status) + VALVE, `${level} (${status.reason}) appends the same valve`);
	}
	assert.equal(renderRootWatermark("force", { autoHandover: true }, OFF), renderRootWatermark("force", { autoHandover: true }), "force line ignores the flag");
	// The valve is the narrow carrying-cost permission, never a preference.
	assert.match(VALVE, /self-contained subtask needing several tool steps/u);
	assert.match(VALVE, /may be dispatched now/u);
	assert.match(VALVE, /critical-path reading, decisions, and verification stay in hand/u);
	// Soft (fold unavailable) drops the folding promise and names the real
	// cost; its delegable class is unchanged (bulk ingestion only).
	const softOff = renderRootWatermark("soft", {}, OFF);
	assert.doesNotMatch(softOff, /folding/u);
	assert.match(softOff, /carried by every later step/u);
	assert.match(softOff, /delegate only bulk low-value ingestion/u);
	// Same standards as 4c over every fold-unavailable variant.
	const nudges = [
		/prefer delegat/u,
		/delegat\w* the (bulk|remaining) reading/u,
		/over reading more context yourself/u,
		/details stay actionable in the child/u,
		/or delegate the remaining/u,
		/via subagent\/workflow/u,
	];
	for (const [name, line] of [
		["soft", softOff],
		["soft (dynamic cost)", renderRootWatermark("soft", { reason: "dynamic_cost" }, OFF)],
		["hard", renderRootWatermark("hard", {}, OFF)],
		["hard (dynamic growth)", renderRootWatermark("hard", { reason: "dynamic_growth" }, OFF)],
	]) {
		assert.doesNotMatch(line, /\d/u, `${name} (fold unavailable) must be digit-free`);
		for (const nudge of nudges) {
			assert.doesNotMatch(line, nudge, `${name} (fold unavailable) must not carry a delegation nudge`);
		}
	}
});

test("foldUnavailableOf: trimming off or measure-only means no fold engine", () => {
	assert.equal(foldUnavailableOf({ trimEnabled: false, trimMode: "auto" }), true);
	assert.equal(foldUnavailableOf({ trimEnabled: true, trimMode: "off" }), true);
	assert.equal(foldUnavailableOf({ trimEnabled: true, trimMode: "auto" }), false);
	assert.equal(foldUnavailableOf({ trimEnabled: true, trimMode: "advisory" }), false);
	// Missing / malformed fields fail open to the default (fold-available) copy.
	assert.equal(foldUnavailableOf({}), false);
	assert.equal(foldUnavailableOf(undefined), false);
	assert.equal(foldUnavailableOf({ trimEnabled: "no", trimMode: 3 }), false);
});

// ---- 4e. fold-unavailable head protocol (2026-12-25) --------------------------

test("head protocol: the fold head promises silent soft/hard lines; the no-fold head names the real regime", () => {
	// Golden: the fold head is composed from shared fragments. Its bytes
	// changed once on 2026-12-27 (handoff-continuation design: folding
	// manages the context, so no tier limits reading and soft/hard stay
	// silent) — a plugin upgrade is a sanctioned prefix invalidation.
	assert.equal(
		PROTOCOL_ROOT_TEXT,
		"[SWITCHMAN:WATERMARK] protocol: this session's context is managed automatically (folding runs before you notice; a handover may run when needed), so no watermark tier limits what you read or write or ends the work — a line only decides where work changes hands. You will never receive token counts, percentages, or progress numbers — none exist in this protocol, and no pacing decision is yours to make from them.\n" +
			"Only BEHAVIORAL directives arrive, as [SWITCHMAN:WATERMARK] lines inside the appended runtime-context snapshot, when enforcement changes: no soft or hard line arrives while folding is active; a read-cap line says one read was over the per-read guardrail and was cut — go on reading in this same turn with the smaller reads the line spells out (the next offset and limit, or a narrower query), never re-reading the same range; a force line is a MANDATORY change of hands — end this turn promptly from what you already hold and state plainly which parts of the task are unfinished; the handover carries the unfinished part on, and the task is NOT complete because this line arrived. /ctx-pause pauses every watermark enforcement (measurement continues), /ctx-resume restores it, /ctx-handover starts a handover immediately.",
	);
	const off = PROTOCOL_ROOT_NO_FOLD_TEXT;
	// The fold head's two promises are exactly what goes false without a
	// fold engine; the no-fold head states the carrying cost instead.
	assert.doesNotMatch(off, /folding runs before you notice/u);
	assert.doesNotMatch(off, /folding stays cheap/u);
	assert.match(off, /no fold engine is active/u);
	assert.match(off, /carried by every later step/u);
	// The hard clause only paraphrases the valve the hard line carries.
	assert.match(off, /may additionally release a narrow carrying-cost dispatch of self-contained multi-step work/u);
	// Shared sentences keep one source: no numbers, force line, commands.
	for (const shared of ["You will never receive token counts", "a force line is a MANDATORY change of hands", "the task is NOT complete because this line arrived", "/ctx-handover starts a handover immediately"]) {
		assert.ok(PROTOCOL_ROOT_TEXT.includes(shared), `fold head keeps: ${shared}`);
		assert.ok(off.includes(shared), `no-fold head shares: ${shared}`);
	}
	// Same two-line scaffold around the fragments.
	assert.equal(off.split("\n").length, PROTOCOL_ROOT_TEXT.split("\n").length);
	assert.ok(off.startsWith("[SWITCHMAN:WATERMARK] protocol: this session's context is managed automatically"));
});

test("rootProtocolText: the head follows fold availability only", () => {
	assert.equal(rootProtocolText({ trimEnabled: true, trimMode: "auto" }), PROTOCOL_ROOT_TEXT);
	assert.equal(rootProtocolText({ trimEnabled: true, trimMode: "advisory" }), PROTOCOL_ROOT_TEXT);
	assert.equal(rootProtocolText(undefined), PROTOCOL_ROOT_TEXT, "missing config fails open to the fold head");
	assert.equal(rootProtocolText({ trimEnabled: false }), PROTOCOL_ROOT_NO_FOLD_TEXT);
	assert.equal(rootProtocolText({ trimEnabled: true, trimMode: "off" }), PROTOCOL_ROOT_NO_FOLD_TEXT);
});

// ---- 5. hit: the §4.4.1 conjunction suggests a resident team ----------------------

test("structural conjunction hit (≥2 tags) swaps the trigger lines via the tail delta", () => {
	recordClassifierConstraints("s-hit", "s-hit:no-user", ["parallelizable", "permission_boundary"]);
	const { ctx } = fakeApplyHost();
	const { section, payload } = mount(ctx, cfg(true, true));
	const text = section.text({ agent: AGENT("s-hit") });
	// Head stays on the not-hit variant — per-turn bytes moved to the delta.
	assert.ok(text.includes("No team-constraint combination hit"), "head shows the not-hit trigger pair");
	assert.ok(!text.includes("Team-constraint combination hit (parallelizable + permission_boundary)"), "hit intro must NOT be in the head");
	const delta = payload.text({ agent: AGENT("s-hit") });
	assert.ok(delta.includes("[SWITCHMAN:CONSTRAINTS] Team-constraint combination hit (parallelizable + permission_boundary)"));
	// 2026-11-29 self-first wording: a hit meets the STRUCTURAL precondition;
	// it does not make delegation the default. ## 1 still decides whether to
	// delegate, and the team is the preferred channel once it does.
	assert.ok(delta.includes("the structural precondition for a resident Agent Team is met"), "hit states the precondition, not an order");
	assert.ok(delta.includes("Whether to delegate at all is still ## 1's call"), "## 1 stays the judge on a hit");
	assert.ok(delta.includes("when ## 1 warrants delegation Agent Teams is the preferred channel"), "hit variant frames teams as the preferred channel");
	assert.ok(!delta.includes("child delegation defaults to Agent Teams"), "retired: a hit no longer makes teams the default");
	assert.ok(!delta.includes("assemble autonomously"), "retired: autonomous-assembly wording");
	// Combined channels carry today's information: the delta's hit lines plus
	// the head's fixed body (delegation block + every discipline clause).
	const head = teamsDoctrineText({ constraintsEnabled: true, hitTags: [] });
	assert.equal(text, head, "head bytes equal the empty-hit doctrine exactly");
	const legacyHit = teamsDoctrineText({ constraintsEnabled: true, hitTags: ["parallelizable", "permission_boundary"] });
	assert.ok(legacyHit.startsWith(DELEGATION_SECTION_TEXT + "\n\n"));
	assert.ok(delta.startsWith("[SWITCHMAN:CONSTRAINTS]"), "delta opens with the hit intro line");
	// The delta fragment is byte-identical to the two swapped lines in the
	// pre-refactor hit text (intro + priority, joined by a blank line).
	const legacyLines = legacyHit.split("\n");
	const hitIntro = legacyLines.find((line) => line.startsWith("[SWITCHMAN:CONSTRAINTS] Team-constraint combination hit"));
	const hitPriority = legacyLines.find((line) => line.startsWith("- Dispatch-channel priority (constraints hit)"));
	assert.equal(delta, `${hitIntro}\n\n${hitPriority}`, "delta must be the byte-identical swapped pair");
	// Every fixed discipline clause still rides the head verbatim.
	for (const line of LEGACY_TEAMS_LINES.slice(7)) {
		assert.ok(text.includes(line), "discipline clause preserved verbatim");
	}
	assert.ok(text.includes("Resident members declare their constraint rationale"), "spawn-justification clause present");
});

test("three-tag hit lists the whole conjunction in the tail delta", () => {
	recordClassifierConstraints("s-hit3", "s-hit3:no-user", [
		"parallelizable",
		"permission_boundary",
		"capability_gap",
		"context_pressure",
	]);
	const { ctx } = fakeApplyHost();
	const { payload } = mount(ctx, cfg(true, true));
	assert.ok(payload.text({ agent: AGENT("s-hit3") }).includes("(parallelizable + permission_boundary + capability_gap)"));
});

test("head is byte-constant across every simulated tag variation (cache stability)", () => {
	const { ctx } = fakeApplyHost();
	const { section, payload } = mount(ctx, cfg(true, true));
	const missHead = section.text({ agent: AGENT("s-const") });
	for (const tags of [
		[],
		["context_pressure"],
		["skill_match", "verification_required"],
		["parallelizable"],
		["parallelizable", "permission_boundary"],
		["parallelizable", "permission_boundary", "capability_gap"],
		[null, 42, "parallelizable", {}],
	]) {
		recordClassifierConstraints("s-const", "s-const:no-user", tags);
		assert.equal(section.text({ agent: AGENT("s-const") }), missHead, `head must not move for tags=${JSON.stringify(tags)}`);
	}
	// The payload meanwhile reproduces the pre-refactor hit text exactly when
	// combined with the head (no information loss, per-tag enumeration).
	const legacyHit = teamsDoctrineText({ constraintsEnabled: true, hitTags: ["parallelizable", "permission_boundary", "capability_gap"] });
	recordClassifierConstraints("s-const", "s-const:no-user", ["parallelizable", "permission_boundary", "capability_gap"]);
	const delta = payload.text({ agent: AGENT("s-const") });
	// Locate the swapped pair by its stable line prefix (the legacy hit text
	// and the head share every other line byte-for-byte).
	const hitIntro = legacyHit.split("\n").find((line) => line.startsWith("[SWITCHMAN:CONSTRAINTS] Team-constraint combination hit"));
	const hitPriority = legacyHit.split("\n").find((line) => line.startsWith("- Dispatch-channel priority (constraints hit)"));
	const missLines = missHead.split("\n");
	const introAt = missLines.findIndex((line) => line.startsWith("[SWITCHMAN:CONSTRAINTS] No team-constraint combination hit"));
	const priorityAt = missLines.findIndex((line) => line.startsWith("- Dispatch-channel priority (constraints not hit)"));
	assert.ok(introAt >= 0 && priorityAt >= 0, "head carries the not-hit pair to swap");
	// Replacing the miss pair with the hit pair must reproduce the legacy
	// hit bytes; the delta is exactly that byte-identical pair.
	const combined = missLines.slice();
	combined[introAt] = hitIntro;
	combined[priorityAt] = hitPriority;
	assert.equal(delta, `${hitIntro}\n\n${hitPriority}`);
	assert.equal(combined.join("\n"), legacyHit);
});

// ---- 6. miss: stateless subagents + on-demand skills stay the default path --------

test("no recorded tags renders the miss variant in the head and zero delta bytes", () => {
	const { ctx } = fakeApplyHost();
	const { section, payload } = mount(ctx, cfg(true, true));
	const text = section.text({ agent: AGENT("s-miss-empty") });
	assert.ok(text.includes("No team-constraint combination hit"), "miss intro present");
	// 2026-11-29: "default delegation path" read as "delegating is the
	// default"; the miss line now scopes the channel to "when ## 1 warrants
	// delegation".
	assert.ok(text.includes("when ## 1 warrants delegation, stateless subagent / subagent_fork single dispatch plus on-demand skills is the default channel"), "default channel restated, scoped by ## 1");
	assert.ok(!text.includes("is the default delegation path"), "retired: unscoped 'default delegation path'");
	assert.ok(!text.includes("ALL child delegation defaults to Agent Teams"), "unconditional teams trigger is gone");
	assert.ok(text.includes("only when the user explicitly asks in conversation"), "manual override path preserved");
	assert.equal(payload.text({ agent: AGENT("s-miss-empty") }), "", "miss renders zero delta bytes");
});
test("non-structural classifier hits (pressure only) still render the miss variant", () => {
	recordClassifierConstraints("s-miss2", "s-miss2:no-user", ["context_pressure", "skill_match"]);
	const { ctx } = fakeApplyHost();
	const { section, payload } = mount(ctx, cfg(true, true));
	const text = section.text({ agent: AGENT("s-miss2") });
	assert.ok(text.includes("No team-constraint combination hit"));
	assert.ok(!text.includes("[SWITCHMAN:CONSTRAINTS] Team-constraint combination hit"), "no hit intro");
	assert.equal(payload.text({ agent: AGENT("s-miss2") }), "", "non-structural hits stay a miss in the delta");
});

// ---- 7. the pure hit predicate -----------------------------------------------------

test("structuralTeamHits: conjunction threshold, vocabulary order, junk tolerance", () => {
assert.deepEqual(structuralTeamHits(["parallelizable", "permission_boundary"]), ["parallelizable", "permission_boundary"]);
	assert.deepEqual(
		structuralTeamHits(["capability_gap", "context_pressure", "verification_required", "skill_match"]),
		[],
		"one structural tag is a miss — the conjunction needs ≥2",
	);
	assert.deepEqual(
		structuralTeamHits(["skill_match", "context_pressure", "verification_required"]),
		[],
		"deterministic-only signals never suggest a team",
	);
	assert.deepEqual(structuralTeamHits([]), []);
	assert.deepEqual(structuralTeamHits(undefined), []);
	assert.deepEqual(structuralTeamHits([null, 42, "parallelizable", {}]), [], "junk filtered before scoring");
	assert.deepEqual(TEAMS_STRUCTURAL_TAGS, ["parallelizable", "permission_boundary", "capability_gap"]);
});

// ---- 8. advisory spawn-justification clause in EVERY ON variant --------------------

test("spawn-justification clause is present and explicitly advisory in all three states", () => {
	const legacy = teamsDoctrineText({ constraintsEnabled: false, hitTags: [] });
	const hit = teamsDoctrineText({ constraintsEnabled: true, hitTags: ["parallelizable", "capability_gap"] });
	const miss = teamsDoctrineText({ constraintsEnabled: true, hitTags: [] });
	for (const text of [legacy, hit, miss]) {
		assert.ok(text.includes("Resident members declare their constraint rationale first (advisory soft rule)"), "clause present");
		assert.ok(text.includes("never blocks dispatch"), "advisory, not a hard gate");
	}
});
