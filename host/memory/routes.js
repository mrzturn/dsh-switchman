/**
 * Memory management routes (design 2026-12-25 §4.4): the settings-page
 * manager, the recycle bin and the history view all read and write through
 * this family. Same shape and fence as host/routes.js — `kind: "exact"`,
 * `auth: "required"`, loopback check, JSON only — and mounted whenever the
 * plugin is up, also while `memoryEnabled` is off, so memories can be
 * recorded before the layer is switched on (F02 decision).
 *
 * Every write made here is a user write: `origin` is forced to `user` and
 * a client-supplied origin is ignored. `MemoryError` answers with its own
 * status (400 invalid input, 404 missing, 409 conflict, 413 body too large,
 * 422 secret refused); `PUT` requires `expected.updated` so an edit made
 * against a stale read is a 409 rather than a silent overwrite.
 *
 * `POST memory/status` files or unfiles an entry through the same save
 * (new stamp, CAS, history snapshot): the status never changes behind a
 * stale read either.
 *
 * `PUT memory/language` sets the language the memories of one tier are
 * written in (design 2026-12-27-memory-language): a preference, not content,
 * so the last write wins and there is no stamp.
 *
 * `GET memory/projects` also names the DSH workspaces (2026-12-27): every
 * row carries the title of the workspace whose main directory resolves to
 * it, and a workspace whose project has no memory yet is listed under
 * `candidates` — the create form's way to a project's first memory. The
 * first `POST memory` into such a project registers it with the workspace's
 * directory (`touchProject`), so the picker labels it and the memory-language
 * selector opens.
 */
import { readFileSync } from "node:fs";

import { GLOBAL_PROJECT, MEMORY_LANGUAGES, MEMORY_STATUSES, MEMORY_TYPES, MemoryError, MemoryStore, indexLine, isFiled, isPlainObject, parseDocument, rankEntries, resolveProjectSync } from "./store.js";
import { isAllowed, readSheetBody, writeJson } from "../routes.js";
import { mainPathOf } from "../project-folders/access.js";

/** Exact paths; one registration per path, the handler dispatches on method. */
export const MEMORY_ROUTES = Object.freeze({
	projects: "/api/dsh-switchman/memory/projects",
	collection: "/api/dsh-switchman/memory",
	item: "/api/dsh-switchman/memory/item",
	trash: "/api/dsh-switchman/memory/trash",
	history: "/api/dsh-switchman/memory/history",
	restore: "/api/dsh-switchman/memory/restore",
	purge: "/api/dsh-switchman/memory/purge",
	status: "/api/dsh-switchman/memory/status",
	language: "/api/dsh-switchman/memory/language",
});

/** `code` for the two 400s raised here rather than by the store. */
export const INVALID_INPUT = "INVALID_INPUT";

/** List rows carry everything but the body plus the index line the agent sees. */
function summaryOf(entry) {
	const { body, ...rest } = entry;
	return { ...rest, line: indexLine(entry) };
}

function itemOf(entry) {
	return { entry, line: indexLine(entry) };
}

/** Query parameters of one request, trimmed, missing -> "". */
function queryOf(req) {
	const params = new URL(req.url ?? "/", "http://switchman.local").searchParams;
	const param = (key) => {
		const value = params.get(key);
		return typeof value === "string" ? value.trim() : "";
	};
	// `hasExpected` tells "no CAS asked" (absent) from "an empty stamp" (`expected=`).
	return { project: param("project"), name: param("name"), type: param("type"), q: param("q"), reason: param("reason"), expected: param("expected"), hasExpected: params.has("expected") };
}

/** Write a 400 when `value` is empty; the caller then returns. */
function requireParam(res, value, label) {
	if (value) return true;
	writeJson(res, 400, { error: `${label} is required`, code: INVALID_INPUT });
	return false;
}

/** Parsed JSON object body, or undefined after answering 415/400 itself. */
async function objectBody(req, res) {
	const body = await readSheetBody(req, res);
	if (body === undefined) return undefined;
	if (!body || typeof body !== "object" || Array.isArray(body)) {
		writeJson(res, 400, { error: "a JSON object body is required", code: INVALID_INPUT });
		return undefined;
	}
	return body;
}

/** The editable fields of one write; the store validates each one. */
function inputOf(body) {
	return {
		name: body.name,
		type: body.type,
		description: body.description,
		body: body.body,
		pinned: body.pinned,
		origin: "user",
		status: body.status,
	};
}

/** Answer from a thrown value: MemoryError keeps its status, the rest is a 500. */
function writeMemoryError(ctx, res, error) {
	if (error instanceof MemoryError) {
		writeJson(res, error.status, { error: error.message, code: error.code });
		return;
	}
	ctx?.logger?.warn?.(`dsh-switchman: memory request failed: ${error?.message ?? error}`);
	writeJson(res, 500, { error: "internal error", code: "INTERNAL" });
}

/** Each history version with its own frontmatter read back, newest first. */
function versionsOf(store, project, name) {
	return store.listHistory(project, name).map((version) => {
		const { data, body } = parseDocument(readFileSync(version.path, "utf8"));
		return { file: version.file, at: version.at, updated: String(data.updated ?? ""), type: String(data.type ?? ""), description: String(data.description ?? ""), pinned: data.pinned === true, status: String(data.status ?? ""), body };
	});
}

/** Every DSH workspace's main directory as a memory project: `{ key, path,
 *  root, title }`, one row per project key. The key is the one a session in
 *  that directory resolves to (`resolveProjectSync`: the Git common
 *  directory's parent, else the directory itself), so a memory created for
 *  the row is the one a session there recalls. `path` is the workspace's own
 *  directory and `root` the repository it belongs to — the label
 *  `touchProject` records. A workspace without a main directory, or whose
 *  key does not resolve, is skipped. Without the registry (an older host)
 *  the list is empty: the create form then offers the global tier and the
 *  projects that have memories, as before. */
export function workspaceProjects(ctx) {
	const registry = typeof ctx?.get === "function" ? ctx.get("workspaceRegistry") : undefined;
	if (typeof registry?.list !== "function") return [];
	const listed = registry.list();
	if (!Array.isArray(listed)) return [];
	const rows = new Map();
	for (const workspace of listed) {
		const path = mainPathOf(registry, workspace);
		if (path === "") continue;
		let project;
		try {
			project = resolveProjectSync(path);
		} catch {
			continue;
		}
		if (project.key === GLOBAL_PROJECT || rows.has(project.key)) continue;
		rows.set(project.key, { key: project.key, path, root: project.path, title: typeof workspace?.title === "string" ? workspace.title : "" });
	}
	return [...rows.values()];
}

/**
 * The memory route handlers, in `makeRoutes` shape.
 * @param {import("@deepseek-ai/cordis").Context} ctx - host plugin context.
 * @param {{ store?: MemoryStore }} [options] - store override for tests.
 * @returns {Array<{kind: "exact", path: string, handler: Function, auth: "required"}>}
 */
export function makeMemoryRoutes(ctx, { store = new MemoryStore() } = {}) {
	/** Fence + method check; false after the handler answered 403/405. */
	const guard = (req, res, method) => {
		if (!isAllowed(ctx, req)) {
			writeJson(res, 403, { error: "forbidden: loopback-only" });
			return false;
		}
		if (req.method !== method) {
			writeJson(res, 405, { error: `method not allowed: ${req.method}` });
			return false;
		}
		return true;
	};

	/** Map a handler's rejection to 500 + log; the store's own MemoryError
	 *  keeps its status. Without this a throw outside the store would surface
	 *  as an unhandled rejection and leave the response hanging. */
	const safe = (run) => async (req, res) => {
		try {
			await run(req, res);
		} catch (error) {
			writeMemoryError(ctx, res, error);
		}
	};

	return [
		{
			kind: "exact",
			path: MEMORY_ROUTES.projects,
			handler: safe(async (req, res) => {
				if (!guard(req, res, "GET")) return;
				// The inbox count is assembled here, not in listProjects: the
				// store's project list stays a meta.json read, and the count
				// reads every tier's entries — the manager asks for both after
				// every write (2026-12-27).
				const rows = store.listProjects().map((row) => ({ ...row, inbox: store.countInbox(row.key) }));
				// The workspaces: their titles label the rows the create form
				// offers, and a workspace whose project has no memory yet is a
				// candidate — the page's only way to that project's first memory.
				const workspaces = workspaceProjects(ctx);
				const titleOf = new Map(workspaces.map((row) => [row.key, row.title]));
				writeJson(res, 200, {
					projects: rows.map((row) => ({ ...row, title: titleOf.get(row.key) ?? "" })),
					candidates: workspaces
						.filter((row) => !rows.some((known) => known.key === row.key))
						.map(({ key, path, title }) => ({ key, path, title })),
				});
			}),
		},
		{
			// Memory language of one tier (2026-12-27): GET reads the tier's
			// own setting and the language it resolves to, PUT stores the
			// setting. Without `project` the global tier is meant. The value
			// is "inherit" or "" (follow the global tier; nothing at the
			// global tier), "auto" (the model decides, overriding the global
			// tier) or a code of MEMORY_LANGUAGES; the store validates.
			kind: "exact",
			path: MEMORY_ROUTES.language,
			handler: safe(async (req, res) => {
				const query = queryOf(req);
				const project = String(query.project || GLOBAL_PROJECT).trim() || GLOBAL_PROJECT;
				if (req.method === "GET") {
					if (!guard(req, res, "GET")) return;
					writeJson(res, 200, {
						project,
						languages: MEMORY_LANGUAGES,
						memoryLanguage: store.memoryLanguageSetting(project),
						effectiveLanguage: store.memoryLanguageOf(project),
					});
					return;
				}
				if (!guard(req, res, "PUT")) return;
				const body = await objectBody(req, res);
				if (body === undefined) return;
				const target = String(body.project || project).trim() || GLOBAL_PROJECT;
				const result = store.setMemoryLanguage(target, body.language);
				writeJson(res, 200, { project: target, ...result });
			}),
		},
		{
			kind: "exact",
			path: MEMORY_ROUTES.collection,
			handler: async (req, res) => {
				try {
					const query = queryOf(req);
					if (req.method === "GET") {
						if (!guard(req, res, "GET")) return;
						const project = query.project || GLOBAL_PROJECT;
						if (query.type && !MEMORY_TYPES.includes(query.type)) {
							writeJson(res, 400, { error: `type must be one of: ${MEMORY_TYPES.join(", ")}`, code: "INVALID_TYPE" });
							return;
						}
						const live = store.list(project, { type: query.type || undefined, query: query.q || undefined });
					// Filed rows first in index order (the order the model sees),
					// then the inbox rows in store order: the manager files from them.
					const entries = [...rankEntries(live.filter(isFiled), project), ...live.filter((entry) => !isFiled(entry))];
						writeJson(res, 200, { project, entries: entries.map(summaryOf) });
						return;
					}
					if (!guard(req, res, "POST")) return;
					const body = await objectBody(req, res);
					if (body === undefined) return;
					const project = String(body.project ?? "").trim();
					if (!requireParam(res, project, "project")) return;
					// POST creates only: the UI offers "edit" for an existing
					// name, so a collision is a 409 rather than a silent overwrite.
					if (store.get(project, String(body.name ?? "").trim())) {
						writeJson(res, 409, { error: "a memory with this name already exists; edit it instead", code: "CONFLICT" });
						return;
					}
					// A project created into for the first time — a workspace
					// without a memory yet — gets its registry row now, labelled
					// with the workspace's directory: the picker shows a name
					// instead of a bare key and the memory-language selector opens.
					// The directory comes from the workspace registry, never from
					// the body; a key no workspace resolves to stays folder-only.
					if (!isPlainObject(store.readMeta().projects[project])) {
						const workspace = workspaceProjects(ctx).find((row) => row.key === project);
						if (workspace !== undefined) store.touchProject(workspace.key, { path: workspace.root, cwd: workspace.path });
					}
					const entry = store.save(project, inputOf(body), { expectedUpdated: null });
					writeJson(res, 200, itemOf(entry));
				} catch (error) {
					writeMemoryError(ctx, res, error);
				}
			},
		},
		{
			kind: "exact",
			path: MEMORY_ROUTES.item,
			handler: async (req, res) => {
				try {
					if (req.method === "GET") {
						if (!guard(req, res, "GET")) return;
						const query = queryOf(req);
						if (!requireParam(res, query.project, "project") || !requireParam(res, query.name, "name")) return;
						const entry = store.get(query.project, query.name);
						if (!entry) {
							writeJson(res, 404, { error: "memory not found", code: "NOT_FOUND" });
							return;
						}
						writeJson(res, 200, itemOf(entry));
						return;
					}
					if (req.method === "DELETE") {
						if (!guard(req, res, "DELETE")) return;
						const query = queryOf(req);
						if (!requireParam(res, query.project, "project") || !requireParam(res, query.name, "name")) return;
						store.forget(query.project, query.name, { reason: query.reason || undefined, expectedUpdated: query.hasExpected ? query.expected : undefined });
						writeJson(res, 200, { ok: true });
						return;
					}
					if (!guard(req, res, "PUT")) return;
					const body = await objectBody(req, res);
					if (body === undefined) return;
					const project = String(body.project ?? "").trim();
					if (!requireParam(res, project, "project")) return;
					const expected = body.expected?.updated ?? body.expectedUpdated;
					// An empty stamp is valid: it names a stamp-less entry.
					if (body.expected !== undefined && !isPlainObject(body.expected)) {
						writeJson(res, 400, { error: "expected must be an object: { updated }", code: INVALID_INPUT });
						return;
					}
					if (typeof expected !== "string") {
						writeJson(res, 400, { error: "expected.updated is required: send the updated stamp of the entry you read", code: INVALID_INPUT });
						return;
					}
					const entry = store.save(project, inputOf(body), { expectedUpdated: expected });
					writeJson(res, 200, itemOf(entry));
				} catch (error) {
					writeMemoryError(ctx, res, error);
				}
			},
		},
		{
			kind: "exact",
			path: MEMORY_ROUTES.trash,
			handler: safe(async (req, res) => {
				if (!guard(req, res, "GET")) return;
				const query = queryOf(req);
				if (!requireParam(res, query.project, "project")) return;
				writeJson(res, 200, { project: query.project, entries: store.listTrash(query.project).map(summaryOf) });
			}),
		},
		{
			kind: "exact",
			path: MEMORY_ROUTES.history,
			handler: safe(async (req, res) => {
				if (!guard(req, res, "GET")) return;
				const query = queryOf(req);
				if (!requireParam(res, query.project, "project") || !requireParam(res, query.name, "name")) return;
				writeJson(res, 200, { project: query.project, name: query.name, versions: versionsOf(store, query.project, query.name) });
			}),
		},
		{
			kind: "exact",
			path: MEMORY_ROUTES.status,
			handler: safe(async (req, res) => {
				if (!guard(req, res, "POST")) return;
				const body = await objectBody(req, res);
				if (body === undefined) return;
				const project = String(body.project ?? "").trim();
				const name = String(body.name ?? "").trim();
				if (!requireParam(res, project, "project") || !requireParam(res, name, "name")) return;
				const status = String(body.status ?? "").trim();
				if (!MEMORY_STATUSES.includes(status)) {
					writeJson(res, 400, { error: `status must be one of: ${MEMORY_STATUSES.join(", ")}`, code: "INVALID_STATUS" });
					return;
				}
				const expected = body.expected?.updated ?? body.expectedUpdated;
				if (body.expected !== undefined && !isPlainObject(body.expected)) {
					writeJson(res, 400, { error: "expected must be an object: { updated }", code: INVALID_INPUT });
					return;
				}
				if (typeof expected !== "string") {
					writeJson(res, 400, { error: "expected.updated is required: send the updated stamp of the entry you read", code: INVALID_INPUT });
					return;
				}
				// File / unfile is a full save with a new stamp and a history
				// snapshot, so a tab holding the old stamp gets a 409.
				const entry = store.setStatus(project, name, status, { expectedUpdated: expected });
				writeJson(res, 200, itemOf(entry));
			}),
		},
		{
			kind: "exact",
			path: MEMORY_ROUTES.restore,
			handler: async (req, res) => {
				try {
					if (!guard(req, res, "POST")) return;
					const body = await objectBody(req, res);
					if (body === undefined) return;
					if (!requireParam(res, String(body.project ?? "").trim(), "project") || !requireParam(res, String(body.name ?? "").trim(), "name")) return;
					const entry = store.restore(String(body.project).trim(), String(body.name).trim());
					writeJson(res, 200, { ok: true, ...itemOf(entry) });
				} catch (error) {
					writeMemoryError(ctx, res, error);
				}
			},
		},
		{
			kind: "exact",
			path: MEMORY_ROUTES.purge,
			handler: async (req, res) => {
				try {
					if (!guard(req, res, "POST")) return;
					const body = await objectBody(req, res);
					if (body === undefined) return;
					if (!requireParam(res, String(body.project ?? "").trim(), "project") || !requireParam(res, String(body.name ?? "").trim(), "name")) return;
					store.purge(String(body.project).trim(), String(body.name).trim());
					writeJson(res, 200, { ok: true });
				} catch (error) {
					writeMemoryError(ctx, res, error);
				}
			},
		},
	];
}

/**
 * Mount the memory routes on the webServer (disposable through ctx.effect).
 * @param {import("@deepseek-ai/cordis").Context} ctx - host plugin context.
 * @param {{ store?: MemoryStore }} [options] - store override for tests.
 */
export function applyMemoryRoutes(ctx, options = {}) {
	// Same admission rule as host/routes.js's makeRoutes: the host checks the
	// caller before the handler runs; isAllowed stays as defense in depth.
	const routes = makeMemoryRoutes(ctx, options).map((route) => ({ auth: "required", ...route }));
	ctx.effect(() => {
		const disposers = routes.map((route) => ctx.webServer.register(route));
		return () => {
			for (const dispose of disposers) dispose();
		};
	}, "dsh-switchman: memory routes");
}
