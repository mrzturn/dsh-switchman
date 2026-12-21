/** dsh-switchman context-trim stream metrics.
 *
 * Meter duality (design §8): the trim pressure tiers and the watermark read
 * the SAME wire-domain meter — max(outbound view estimate, the last sampled
 * provider prompt) — while growth cadence stays on the view alone (the
 * meter the fold logic controls). This module supplies the wire half: it
 * wraps the llm/stream result generator so every provider response is
 * sampled for usage (input/cached/output) without ever breaking the stream:
 * sampling errors are swallowed, the chunk always flows through untouched.
 */

/** Extract usage fields from a stream chunk. Returns
 * { inputTokens, cachedTokens, cacheWriteTokens, outputTokens } or null when
 * the chunk carries none. Defensive field walk — providers shape usage
 * differently (usage.input_tokens, usage.prompt_tokens, cached_tokens,
 * cache_read_input_tokens, ...).
 *
 * Two shapes matter here. The host's own stream chunks carry a normalized
 * TokenUsage ({ inputTokens, cacheReadTokens, cacheWriteTokens, ... }) where
 * inputTokens counts UNCACHED prompt tokens only — the camelCase buckets do
 * not overlap (llm-deepseek/src/translate.ts). Raw provider payloads use the
 * snake_case twins, which on the Anthropic side have the same meaning. Only
 * the OpenAI-style prompt_tokens shape would make inputTokens the inclusive
 * total; summing there would over-count the prompt, which merely folds
 * earlier — the safe direction for this plugin. */
export function extractUsage(chunk) {
	if (chunk === null || typeof chunk !== "object") return null;
	const candidates = [chunk.usage, chunk.metadata?.usage, chunk.response?.usage];
	for (const usage of candidates) {
		if (usage === null || typeof usage !== "object") continue;
		const input = usage.input_tokens ?? usage.prompt_tokens ?? usage.inputTokens;
		const cached = usage.cache_read_input_tokens ?? usage.cached_tokens ?? usage.cachedTokens ?? usage.cacheReadTokens ?? usage.prompt_tokens_details?.cached_tokens;
		const cacheWrite = usage.cache_creation_input_tokens ?? usage.cache_write_tokens ?? usage.cacheWriteTokens;
		const output = usage.output_tokens ?? usage.completion_tokens ?? usage.outputTokens;
		if (!Number.isFinite(input) && !Number.isFinite(cached) && !Number.isFinite(cacheWrite) && !Number.isFinite(output)) continue;
		return {
			inputTokens: Number.isFinite(input) ? input : null,
			cachedTokens: Number.isFinite(cached) ? cached : null,
			cacheWriteTokens: Number.isFinite(cacheWrite) ? cacheWrite : null,
			outputTokens: Number.isFinite(output) ? output : null,
		};
	}
	return null;
}

/** Total prompt tokens for one metrics record: uncached input + cache read +
 * cache write (host TokenUsage buckets do not overlap). Null when no input
 * sample has ever been recorded — callers must treat unknown as "no wire
 * signal" and stay on the view estimate. Missing cache buckets count as 0. */
export function promptTokensOf(record) {
	if (record === null || record === undefined) return null;
	if (!Number.isFinite(record.lastInputTokens)) return null;
	const total = record.lastInputTokens + (Number.isFinite(record.cachedTokens) ? record.cachedTokens : 0) + (Number.isFinite(record.cacheWriteTokens) ? record.cacheWriteTokens : 0);
	return total > 0 ? Math.round(total) : null;
}

/** A known dispatch sequence cannot be displaced by an unknown or older one. */
export function acceptsSample(existingSeq, incomingSeq) {
	return !Number.isFinite(existingSeq) || (Number.isFinite(incomingSeq) && incomingSeq >= existingSeq);
}

/** Extract a complete, nonzero prompt sample without mixing requests. */
export function promptSampleOf(usage) {
	if (!Number.isFinite(usage?.inputTokens)) return null;
	const inputTokens = usage.inputTokens;
	const cachedTokens = Number.isFinite(usage.cachedTokens) ? usage.cachedTokens : null;
	const cacheWriteTokens = Number.isFinite(usage.cacheWriteTokens) ? usage.cacheWriteTokens : null;
	const total = inputTokens + (cachedTokens ?? 0) + (cacheWriteTokens ?? 0);
	return total > 0 ? { inputTokens, cachedTokens, cacheWriteTokens, total } : null;
}

/** Project a main sample onto the current actual outbound view. */
export function livePromptTokensOf(record, viewNow = null) {
	const sample = record?.mainSample;
	if (!sample || !Number.isFinite(sample.inputTokens) || !Number.isFinite(sample.viewTokens) || !Number.isFinite(viewNow)) return null;
	const total = sample.inputTokens + (Number.isFinite(sample.cachedTokens) ? sample.cachedTokens : 0) + (Number.isFinite(sample.cacheWriteTokens) ? sample.cacheWriteTokens : 0);
	const projected = Math.max(0, total - sample.viewTokens) + viewNow;
	return projected > 0 ? Math.round(projected) : null;
}
/** Per-session metrics store. */
export function createMetrics() {
	const sessions = new Map(); // sessionId -> record

	function recordOf(sessionId) {
		let record = sessions.get(sessionId);
		if (record === undefined) {
			record = {
				lastInputTokens: null, // UNCACHED prompt tokens of the last sample
				cachedTokens: null, // cache-read bucket of the last sample
				cacheWriteTokens: null, // cache-write bucket of the last sample
				outputTokens: null,
				viewTokens: null, // view estimate noted by the listener pre-request
				lastModel: null, // { provider, model, effort } of the last stream
				totalStreams: 0,
				mainSample: null, // Decision-grade prompt sample from the latest accepted main dispatch
			};
		}
		sessions.delete(sessionId); // drop first so re-insert refreshes recency order
		sessions.set(sessionId, record);
		// Prune: keep only the 50 most recently active sessions (bounded memory).
		if (sessions.size > 50) {
			const oldest = sessions.keys().next().value;
			if (oldest !== undefined && oldest !== sessionId) sessions.delete(oldest);
		}
		return record;
	}

	return {
		/** Note the outbound-view estimate + model before/around a request. */
		noteView(sessionId, viewTokens, model) {
			const record = recordOf(sessionId);
			if (Number.isFinite(viewTokens)) record.viewTokens = Math.round(viewTokens);
			if (model !== null && typeof model === "object") record.lastModel = { provider: model.provider ?? null, model: model.model ?? null, effort: typeof model.effort === "string" && model.effort !== "" ? model.effort : null };
			record.totalStreams += 1;
			return record;
		},
		/** Merge usage; seq identifies the accepted main dispatch. */
		recordUsage(sessionId, usage, seq = null, { main = true, viewTokens = null } = {}) {
			if (usage === null) return null;
			const record = recordOf(sessionId);
			// A chunk without an input figure never touches the prompt buckets: the
			// host reports the prompt side in one piece, so a cache-only chunk belongs
			// to a stream this record cannot attribute, and merging it would bill one
			// request's cache mass to another.
			const prompt = promptSampleOf(usage);
			if (prompt !== null) {
				// Prompt-side figures describe ONE request, so they move as a unit: a
				// sample without a cache bucket means that request read no cache (the
				// host omits empty buckets). Carrying the previous request's buckets
				// forward bills a post-fold cache miss the pre-fold cache mass and
				// inflates the wire reading far past any prompt ever sent.
				record.lastInputTokens = prompt.inputTokens;
				record.cachedTokens = prompt.cachedTokens;
				record.cacheWriteTokens = prompt.cacheWriteTokens;
				if (main) {
					const current = record.mainSample;
					// A later-arriving response must not erase a newer dispatch's sample.
					if (acceptsSample(current?.seq, seq)) record.mainSample = { inputTokens: prompt.inputTokens, cachedTokens: prompt.cachedTokens, cacheWriteTokens: prompt.cacheWriteTokens, seq: Number.isFinite(seq) ? seq : null, viewTokens: Number.isFinite(viewTokens) ? viewTokens : null };
				}
			}
			if (usage.outputTokens !== null) record.outputTokens = usage.outputTokens;
			return record;
		},
		/** Record of one session (or null when never streamed). */
		of(sessionId) {
			return sessions.get(sessionId) ?? null;
		},
	};
}

/** Wrap a stream result so each chunk flows through a (failing-open)
 * sampler before being yielded. An optional completion callback runs when
 * iteration finishes or is closed; non-stream fallbacks pass through untouched. */
export function wrapStreamForMetrics(result, onChunk, onFinally = null) {
	if (result === null || typeof result !== "object" || typeof result[Symbol.asyncIterator] !== "function") return result;
	async function* sampled() {
		try {
			for await (const chunk of result) {
				try {
					onChunk(chunk);
				} catch {
					/* sampling must never break the stream */
				}
				yield chunk;
			}
		} finally {
			try {
				onFinally?.();
			} catch {
				/* completion callbacks must never break the stream */
			}
		}
	}
	return sampled();
}
