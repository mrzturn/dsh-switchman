// Candidate lanes for the intent classifier evaluation. These mirror the
// factory preset lanes in cordis.patch.yml (same ids, same notes). Provider and
// model names are placeholders — pass `--candidates <file.mjs>` to override
// with your own routes (see README.md).
export const CANDIDATES = [
	{ id: "quick-chat", provider: "provider-a", model: "small-fast", effort: "high", note: "Casual conversation, greetings, quick factual or meta questions about the session itself, and follow-up chatter. No code changes and no deep reasoning required; speed and cost matter most." },
	{ id: "mechanical-edit", provider: "provider-a", model: "small-fast", effort: "high", note: "Small, fully specified changes: renames, typo and formatting fixes, config tweaks, license headers, running a known command, repetitive boilerplate edits. The plan is already given; execution is trivial." },
	{ id: "codebase-exploration", provider: "provider-a", model: "small-fast", effort: "high", note: "Read-only investigation of the repository: locating code, tracing call paths, grepping symbols, summarizing how a subsystem works, or answering where/how something is implemented. Output is an explanation, not a diff." },
	{ id: "general-coding", provider: "provider-a", model: "small-fast", effort: "high", note: "Regular feature work and bug fixing: implementing a clear requirement across a few files, ordinary debugging, writing or updating tests and small scripts. The default lane for hands-on code changes." },
	{ id: "deep-reasoning", provider: "provider-a", model: "large-strong", effort: "high", note: "Decisions and problems that need careful, long thinking: architecture and design choices, tricky debugging where the cause is unknown, performance analysis, refactoring strategy, or evaluating trade-offs. Use when the answer shapes the direction of the work." },
	{ id: "code-review", provider: "provider-a", model: "large-strong", effort: "high", note: "Reviewing code for correctness and risk: reviewing a diff or pull request, checking for bugs, security issues or edge cases, and giving review comments. Judging code, not writing it." },
	{ id: "docs-writing", provider: "provider-a", model: "small-fast", effort: "high", note: "Writing or editing documentation, README, changelog, comments, docstrings, user-facing help text, or translating and polishing prose." },
	{ id: "vision-input", provider: "provider-a", model: "small-fast", effort: "high", note: "The newest user message carries an image or screenshot the user wants understood, compared or used to drive the work." },
];

// Defaults that match the production routing policy. Override with CLI flags.
export const DEFAULTS = {
	endpoint: "http://127.0.0.1:11434/v1/systemone",
	switchConfidence: 80,
	cacheTtlSeconds: 300,
	fallback: { provider: "provider-a", model: "small-fast", effort: "high" },
};
