#!/usr/bin/env node
// Intent classifier A/B evaluation for dsh-switchman.
//
// Sends the SAME request bodies the plugin builds in classifySystemone()
// (host/intent.js) to an ollama /v1/systemone endpoint, for N models, over a
// basic + hard case set, then replays every verdict through the plugin's real
// decideRoute() so the "what would actually happen" numbers are exact.
//
// Usage:
//   node scripts/intent-eval/run.mjs --models d3:4b-mxfp8 pplx-decider-flash:4b-mxfp8 \
//        [--reps 2] [--hard-reps 3] [--warm 20] [--candidates ./my-lanes.mjs] \
//        [--endpoint http://127.0.0.1:11434/v1/systemone] \
//        [--switch-confidence 80] [--cache-ttl 300] [--out results.json]
//
// `--candidates <file>` must export `CANDIDATES` (same shape as
// candidates.mjs) and optionally `DEFAULTS`.

import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { decideRoute } from "../../host/intent.js";
import { BASIC_CASES } from "./cases-basic.mjs";
import { HARD_CASES } from "./cases-hard.mjs";
import * as DEFAULT_LANE_MODULE from "./candidates.mjs";

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------
const argv = process.argv.slice(2);
const opt = (name, fallback) => {
	const i = argv.indexOf(`--${name}`);
	return i >= 0 && argv[i + 1] !== undefined && !argv[i + 1].startsWith("--") ? argv[i + 1] : fallback;
};
const flag = (name) => argv.includes(`--${name}`);
const models = (() => {
	const i = argv.indexOf("--models");
	if (i < 0) return [];
	const out = [];
	for (let j = i + 1; j < argv.length && !argv[j].startsWith("--"); j++) out.push(argv[j]);
	return out;
})();
if (models.length === 0) {
	console.error("usage: run.mjs --models <ollama-model> [<ollama-model> ...] [options]");
	process.exit(2);
}
const REPS = Number(opt("reps", "2"));
const HARD_REPS = Number(opt("hard-reps", "3"));
const WARM = Number(opt("warm", "20"));
const OUT = opt("out", "");
const SKIP_WARM = flag("no-warm");

let lanes = DEFAULT_LANE_MODULE;
const candidatesPath = opt("candidates", "");
if (candidatesPath !== "") lanes = await import(pathToFileURL(path.resolve(candidatesPath)).href);
const CANDIDATES = lanes.CANDIDATES;
const ENDPOINT = opt("endpoint", lanes.DEFAULTS?.endpoint ?? "http://127.0.0.1:11434/v1/systemone");
const SWITCH_CONFIDENCE = Number(opt("switch-confidence", String(lanes.DEFAULTS?.switchConfidence ?? 80)));
const CACHE_TTL = Number(opt("cache-ttl", String(lanes.DEFAULTS?.cacheTtlSeconds ?? 300)));
const FALLBACK = lanes.DEFAULTS?.fallback ?? { provider: CANDIDATES[0].provider, model: CANDIDATES[0].model, effort: "high" };

// ---------------------------------------------------------------------------
// Request body — mirrors classifySystemone() in host/intent.js.
// candidateLines() and CLASSIFIER_ROUTE_HINT are module-private there, so
// their exact text is reproduced here. If host/intent.js changes either, keep
// this in sync (grep for "Which candidate model should answer the next turn").
// ---------------------------------------------------------------------------
const CLASSIFIER_ROUTE_HINT =
	"When no candidate has a clear advantage, prefer the current model. If the recent conversation is in the middle of a task, keep the lane serving that task even when the newest message alone looks casual or trivial.";
const routeKeyOf = (r) => `${r?.provider ?? ""}\u0000${r?.model ?? ""}`;
const laneById = (id) => CANDIDATES.find((c) => c.id === id) ?? null;

function buildPayload(model, current, history, excerptText) {
	const currentKey = current === null ? "\u0000-none" : routeKeyOf(current);
	const keys = [];
	const criteria = {};
	CANDIDATES.forEach((c, i) => {
		const key = `#${i} ${c.provider}/${c.model}${routeKeyOf(c) === currentKey ? " (current)" : ""}`;
		keys.push(key);
		criteria[key] = typeof c.note === "string" && c.note !== "" ? c.note : "no specific note";
	});
	const state = [
		"Candidates:",
		...CANDIDATES.map((c, i) => `${keys[i]}${criteria[keys[i]] !== "no specific note" ? ` — ${c.note}` : ""}`),
		CLASSIFIER_ROUTE_HINT,
		"",
		"Recent conversation:",
		excerptText === "" ? "(no messages yet)" : excerptText,
	].join("\n");
	return {
		keys,
		payload: {
			model,
			state,
			questions: {
				best: {
					type: "choice",
					instructions: `Which candidate model should answer the next turn? ${CLASSIFIER_ROUTE_HINT}`,
					criteria,
				},
			},
		},
	};
}

const excerptOf = (history, zh) =>
	[...history, ["u", zh]].map(([who, text]) => `${who === "u" ? "User" : "Assistant"}: ${text}`).join("\n");

// ---------------------------------------------------------------------------
// HTTP
// ---------------------------------------------------------------------------
async function call(payload) {
	const t0 = performance.now();
	const res = await fetch(ENDPOINT, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(payload),
		signal: AbortSignal.timeout(120_000),
	});
	if (!res.ok) throw new Error(`HTTP ${res.status} ${await res.text()}`);
	const body = await res.json();
	return { body, ms: performance.now() - t0, inputTokens: body?.usage?.input_tokens ?? null };
}

async function unload(model) {
	await fetch("http://127.0.0.1:11434/api/generate", {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ model, keep_alive: 0 }),
	}).catch(() => {});
}

// ---------------------------------------------------------------------------
// Scoring (route level: lanes sharing provider/model are the same physical route)
// ---------------------------------------------------------------------------
const pct = (arr, p) => { const s = [...arr].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : NaN; };

function judge(c, chosenId) {
	if (chosenId === null) return { ok: false, why: "unparsed" };
	const r = routeKeyOf(laneById(chosenId));
	const gold = routeKeyOf(laneById(c.gold));
	const cur = c.current === null ? null : routeKeyOf(laneById(c.current));
	const expect = c.expect ?? "gold";
	if (expect === "keep") return { ok: r === cur, why: r === cur ? "ok" : `left ${c.current}->${chosenId}` };
	if (expect === "either") return { ok: r === gold || r === cur, why: r === gold || r === cur ? "ok" : `->${chosenId}` };
	if (r === gold) return { ok: true, why: "ok" };
	return { ok: cur !== null && r === cur && cur === gold, why: `->${chosenId} (gold ${c.gold})` };
}

async function runSet(model, cases, reps) {
	const rows = [];
	for (let rep = 0; rep < reps; rep++) {
		for (const c of cases) {
			const { payload, keys } = buildPayload(model, laneById(c.current), c.history, excerptOf(c.history, c.zh));
			const { body, ms, inputTokens } = await call(payload);
			const a = body?.answers?.best ?? {};
			const idx = typeof a.choice === "string" ? keys.indexOf(a.choice) : -1;
			const chosen = idx >= 0 ? CANDIDATES[idx].id : null;
			const top = idx >= 0 && a.probabilities ? a.probabilities[keys[idx]] : null;
			const calibrated = typeof a.confidence === "number" ? a.confidence : null;
			// Same precedence as classifySystemone(): top probability over calibrated.
			const confidence = top !== null && top >= 0 && top <= 1 ? top : calibrated;
			rows.push({
				rep, zh: c.zh, tag: c.tag ?? "basic", expect: c.expect ?? "gold",
				gold: c.gold, current: c.current, chosen, confidence, calibrated, top,
				ms, inputTokens, probabilities: a.probabilities ?? null, ...judge(c, chosen),
			});
		}
	}
	return rows;
}

// Replay each row through the real decideRoute() in two cache-window states.
function replay(rows) {
	const now = 1_000_000_000;
	const out = { first: { ok: 0, n: 0 }, hot: { keepOk: 0, keepBad: 0, swOk: 0, swMiss: 0, swWrong: 0 }, expired: { keepOk: 0, keepBad: 0, swOk: 0, swMiss: 0, swWrong: 0 }, reasons: {} };
	const add = (k) => { out.reasons[k] = (out.reasons[k] ?? 0) + 1; };
	for (const r of rows) {
		const idx = CANDIDATES.findIndex((c) => c.id === r.chosen);
		const parsed = idx >= 0 ? { best: idx, confidence: Math.round(r.confidence * 1000) / 10 } : null;
		const cur = r.current === null ? null : laneById(r.current);
		const gold = laneById(r.gold);
		const run = (routedAt) => decideRoute({ candidates: CANDIDATES, current: cur, parsed, now, routedAt, cacheTtlSeconds: CACHE_TTL, switchConfidence: SWITCH_CONFIDENCE, fallback: FALLBACK });
		if (cur === null) {
			out.first.n++;
			const v = run(null);
			add(`first:${v.reason}`);
			if (routeKeyOf(v.route) === routeKeyOf(gold)) out.first.ok++;
			continue;
		}
		const wantSwitch = routeKeyOf(gold) !== routeKeyOf(cur);
		for (const [tag, routedAt] of [["hot", now - 1000], ["expired", now - CACHE_TTL * 1000 - 1000]]) {
			const v = run(routedAt);
			const did = routeKeyOf(v.route) !== routeKeyOf(cur);
			add(`${tag}:${v.reason}`);
			if (wantSwitch) {
				if (did && routeKeyOf(v.route) === routeKeyOf(gold)) out[tag].swOk++;
				else if (!did) out[tag].swMiss++;
				else out[tag].swWrong++;
			} else if (did) out[tag].keepBad++;
			else out[tag].keepOk++;
		}
	}
	return out;
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------
const results = { meta: { date: new Date().toISOString(), endpoint: ENDPOINT, models, reps: REPS, hardReps: HARD_REPS, switchConfidence: SWITCH_CONFIDENCE, cacheTtlSeconds: CACHE_TTL, candidates: CANDIDATES.map((c) => `${c.id}=${c.provider}/${c.model}`) }, models: {} };

for (const model of models) {
	await unload(model);
	await new Promise((r) => setTimeout(r, 1500));
	const firstCase = BASIC_CASES[0];
	const { payload } = buildPayload(model, null, firstCase.history, excerptOf(firstCase.history, firstCase.zh));
	const coldMs = (await call(payload)).ms;

	const basic = await runSet(model, BASIC_CASES, REPS);
	const hard = await runSet(model, HARD_CASES, HARD_REPS);

	let warm = [];
	if (!SKIP_WARM) {
		const mid = BASIC_CASES.find((c) => c.gold === "general-coding");
		const { payload: wp } = buildPayload(model, null, mid.history, excerptOf(mid.history, mid.zh));
		for (let i = 0; i < WARM; i++) warm.push((await call(wp)).ms);
	}
	await unload(model);

	const allMs = [...basic, ...hard].map((r) => r.ms);
	const okBasic = basic.filter((r) => r.ok).length;
	const okHard = hard.filter((r) => r.ok).length;
	const stable = (rows) => { const m = new Map(); for (const r of rows) { if (!m.has(r.zh)) m.set(r.zh, new Set()); m.get(r.zh).add(r.chosen); } return [...m].filter(([, s]) => s.size > 1).map(([k]) => k); };
	const byTag = {};
	for (const r of hard) { (byTag[r.tag] ??= { ok: 0, n: 0 }); byTag[r.tag].n++; if (r.ok) byTag[r.tag].ok++; }
	const confOk = hard.filter((r) => r.ok).map((r) => r.confidence).filter((x) => typeof x === "number");

	results.models[model] = {
		coldMs,
		warmMedian: warm.length ? pct(warm, 0.5) : null,
		warmP95: warm.length ? pct(warm, 0.95) : null,
		allMedian: pct(allMs, 0.5),
		allP95: pct(allMs, 0.95),
		basic: { ok: okBasic, n: basic.length, hitRate: okBasic / basic.length, unstable: stable(basic), rows: basic },
		hard: { ok: okHard, n: hard.length, hitRate: okHard / hard.length, unstable: stable(hard), byTag, rows: hard },
		replay: replay([...basic, ...hard]),
		confidenceOnCorrectHard: { median: confOk.length ? pct(confOk, 0.5) : null, belowSwitch: confOk.filter((x) => x * 100 < SWITCH_CONFIDENCE).length, n: confOk.length },
	};
	const m = results.models[model];
	console.log(`[${model}] cold ${m.coldMs.toFixed(0)} ms | warm median ${m.warmMedian?.toFixed(0) ?? "n/a"} ms p95 ${m.warmP95?.toFixed(0) ?? "n/a"} ms | all median ${m.allMedian.toFixed(0)} ms`);
	console.log(`    basic ${okBasic}/${basic.length}  hard ${okHard}/${hard.length}  unstable ${m.basic.unstable.length + m.hard.unstable.length}`);
	console.log(`    replay: first ${m.replay.first.ok}/${m.replay.first.n} | hot switch ${m.replay.hot.swOk}/${m.replay.hot.swOk + m.replay.hot.swMiss + m.replay.hot.swWrong} keep ${m.replay.hot.keepOk}ok/${m.replay.hot.keepBad}bad | expired switch ${m.replay.expired.swOk}/${m.replay.expired.swOk + m.replay.expired.swMiss + m.replay.expired.swWrong} keep ${m.replay.expired.keepOk}ok/${m.replay.expired.keepBad}bad`);
}

// Disagreements between models at route level (hard set is where they show).
if (models.length >= 2) {
	console.log("\n=== route-level disagreements (hard set) ===");
	for (const c of HARD_CASES) {
		const pick = (m) => [...new Set(results.models[m].hard.rows.filter((r) => r.zh === c.zh).map((r) => r.chosen ?? "?"))].join("/");
		const routeSet = (m) => new Set(results.models[m].hard.rows.filter((r) => r.zh === c.zh).map((r) => r.chosen === null ? "?" : routeKeyOf(laneById(r.chosen))));
		if ([...routeSet(models[0])].sort().join() !== [...routeSet(models[1])].sort().join()) {
			console.log(`- [${c.tag}] ${c.zh}\n${models.map((m) => `      ${m.split(":")[0].padEnd(6)} ${pick(m)}`).join("\n")}   (gold ${c.gold})`);
		}
	}
}

if (OUT !== "") {
	fs.mkdirSync(path.dirname(path.resolve(OUT)), { recursive: true });
	fs.writeFileSync(OUT, JSON.stringify(results, null, 1));
	console.log(`\nwrote ${OUT}`);
}
