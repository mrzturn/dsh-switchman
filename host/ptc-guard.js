/** dsh-switchman PTC direct-call guard layer.
 *
 * Symptom (observed 2026-11-12, session-level): in PTC sessions the model
 * calls a named tool DIRECTLY — e.g. `skill` or `bash` after a doctrine or
 * the skill catalog names it — and the harness rejects the whole call with
 * `unknown tool "x"; tools you can call directly: run_code`. The host's own
 * `tools:ptc-only` section (order 800) states the rule once near the top,
 * but every later doctrine that names tools directly erodes it.
 *
 * Fix: one final-say head section (order 10510 — AFTER every other
 * dsh-switchman section: teams 10250, lang 10300, dispatch 10400,
 * context-trim 10450, context-watch 10500) that re-states the transport
 * rule whenever the viewing scope resolves to a PTC tool root. Native scopes
 * render an empty string (status quo). The text is static per scope, so the
 * head bytes stay stable within a session (the cache invariant of
 * host/tail-context.js). It restates the host's own scoped-repl state
 * contract and defers sandbox escalation to the host's `run_code`
 * guidance, so the two layers never contradict each other.
 *
 * Detection (adapted to DSH 0.4.0-rc.1, 2026-12-28): `ctx.tools.getAll(scope)`
 * — the public ToolRegistry read every scope resolves through — lists the
 * entries of the root the scope selects: a PTC root only its program entry
 * (`run_code`, a name `ctx.tools.register` refuses; `tools.include()` does not check
 * it — an included registry offering a lone `run_code` reads as PTC, accepted), a native
 * root every registration. PTC = exactly one entry named `run_code`. The former probe
 * (`selectExecutor(scope).describe([])` plus its `knownNames`) was removed
 * upstream in 74cf97c265 (PR #8882, 2026-11-27); every host since rendered
 * this section empty while the fixtures, mocking the private method, stayed
 * green — scripts/test/ptc-scope-integration.test.mjs now drives the real
 * ToolsService / PtcToolRegistry shapes of the installed app.
 *
 * Retired with the same change: the per-session binding ledger
 * (host/ptc-bindings.js, the `switchman:ptc-ledger` tail entry) and the
 * async-IIFE mandate. The host's scoped-repl no longer carries a copy of a
 * name a new program redeclares (let / const / class / function), so the
 * cross-call `Identifier 'x' has already been declared` rejection the ledger
 * existed for cannot happen any more; only a duplicate inside ONE program
 * still raises it.
 *
 * Fail-open everywhere: a missing service or method, a scope without a
 * selected root (`ToolRegistryUnavailableError`), a composition error, or a
 * non-array result all render "" — the session keeps its current behavior
 * and only loses the mitigation. Zero new dependencies.
 *
 * The clause is English, byte-stable protocol text (same convention as the
 * lang layer) with a `[SWITCHMAN:PTC]` anchor, `interpolate: false` because
 * the text contains braces.
 */

/** Reserved transport-tool name the PTC root declares as its only entry. */
const RUN_CODE_NAME = "run_code";

/** Final-say section position: after context-watch (10500), the last existing section. */
const PTC_GUARD_ORDER = 10510;

/** True when a root's entry list is exactly the reserved run_code transport. */
function isPtcEntryList(entries) {
	return Array.isArray(entries) && entries.length === 1 && entries[0]?.name === RUN_CODE_NAME;
}

/** Entries of the root one assemble scope selects, or null when the public
 *  read is unusable (missing service, missing/renamed method, no selected
 *  root, composition error, non-array result). */
function rootEntries(ctx, scope) {
	const tools = ctx?.tools;
	if (tools === null || typeof tools !== "object" || typeof tools.getAll !== "function") return null;
	try {
		const entries = tools.getAll(scope);
		return Array.isArray(entries) ? entries : null;
	} catch {
		return null;
	}
}

/** True when the scope's selected tool root is a PTC root. */
function isPtcScope(ctx, scope) {
	return isPtcEntryList(rootEntries(ctx, scope));
}

/** Byte-stable protocol clause. The SDK call shape `await tools.name(args)`
 *  and the quoted direct-call error are the host's own wording
 *  (tool-registry-ptc `runCodeFlavor`, `ToolNotFoundError`); the state and
 *  escalation bullets restate the host's `run_code` description and its
 *  execution instructions (`ptc-runtime-node` `executionInstructions`). */
function renderPtcGuard() {
	return [
		`[SWITCHMAN:PTC] This scope runs in PTC (programmatic tool call) mode: \`${RUN_CODE_NAME}\` is the only tool you can call directly.`,
		`- Every other tool MUST be invoked as an awaited SDK function inside a ${RUN_CODE_NAME} program: \`await tools.name(args)\` — e.g. \`await tools.skill({ name: "git-commit-message" })\` or \`await tools.bash({ command: "pwd" })\`.`,
		`- A direct call of a registered tool fails with: unknown tool "x"; tools you can call directly: ${RUN_CODE_NAME} (an unregistered name fails with unknown tool "x" alone) — call \`x\` from inside a ${RUN_CODE_NAME} program instead. Never retry the direct form; wrap the call.`,
		`- Wherever this prompt says "call the X tool" (skill catalog, doctrines, per-turn reminders), read it as "call X inside a ${RUN_CODE_NAME} program". Batch independent calls as parallel awaits inside ONE program.`,
		`- \`grep.pattern\` is a regular expression. In a normal JavaScript string inside \`${RUN_CODE_NAME}\`, double backslashes: write \`"\\\\("\` to pass \`\\(\` to grep; \`String.raw\` tagged templates also preserve backslashes. If grep reports \`unclosed group\`, fix the pattern before retrying; never repeat it unchanged.`,
		`- Program state follows the host's scoped-repl contract of a state-retaining runtime (the Node runtime). Top-level \`let\`/\`const\`/\`class\`/\`function\` declarations of a ${RUN_CODE_NAME} program persist for this Agent and are copied into later programs. Redeclaring a name in a new program is legal: a \`let\`/\`const\`/\`class\`/\`function\` redeclaration shadows the copy (do not use the copied value before the new declaration), a \`var\` redeclaration keeps the earlier value. \`Identifier 'x' has already been declared\` therefore means a duplicate declaration inside ONE program — fix that program. Do not declare \`var\` inside blocks; keep shared mutable state in one object; use \`globalThis\` for intentional globals. An async IIFE is optional block scope, never a requirement.`,
		`- Only a ${RUN_CODE_NAME} call under the session's standing sandbox policy keeps its top-level declarations. A nested, concurrent or escalated ${RUN_CODE_NAME} call runs in a temporary environment and discards its variables afterwards; a reset, a sandbox change or a process failure clears them. Keep what a later call needs in a file or in the returned output.`,
		`- \`sandbox_permissions\` / \`justification\` follow the host's own ${RUN_CODE_NAME} guidance. Routine calls pass only \`code\`, \`description\` and \`timeoutMs\`. Nested SDK calls never carry the two fields: the host strips them from nested schemas and a program's approved mode is inherited. On the outer ${RUN_CODE_NAME}, request wider access only after evidence of a denial, pass \`sandbox_permissions\` and \`justification\` together (the justification a non-empty sentence), and never request it while the Current runtime context says approval prompts are disabled — such a request is rejected automatically. A request no wider than the current mode is ignored, not an escalation.`,
		`- If ${RUN_CODE_NAME} returns a parser error such as "Unexpected token" or "Unexpected end of input", treat it as a syntax issue in the submitted code; when present, the appended "File sandbox: ..." reports execution context, not the cause. Correct the code before retrying; never repeat it unchanged.`,
		`- When a ${RUN_CODE_NAME} program embeds long prompt text, do not hand-write it as a double-quoted JavaScript string if it contains quotes: build the text as data, escape the inner quotes, or serialize it with JSON.stringify(text); inspect or syntax-check the complete source before retrying.`,
	].join("\n");
}

/** Mount the PTC guard layer as one head section. Never throws; a
 *  registration failure warns and leaves the layer off (same convention as
 *  every section mount). The text closure is fully defensive so an assembly
 *  in an unexpected shape renders "". */
function applyPtcGuard(ctx) {
	const warn = (message) => ctx?.logger?.warn?.(`dsh-switchman: ${message}`);
	const text = (context) => {
		try {
			return isPtcScope(ctx, context?.scope) ? renderPtcGuard() : "";
		} catch {
			return "";
		}
	};
	try {
		ctx.systemPrompt.section({
			name: "switchman:ptc-guard",
			order: PTC_GUARD_ORDER,
			interpolate: false,
			text,
		});
	} catch (error) {
		warn(`systemPrompt.section registration failed — switchman:ptc-guard disabled: ${error?.message ?? error}`);
	}
}

export { applyPtcGuard, isPtcEntryList, isPtcScope, renderPtcGuard, rootEntries };
