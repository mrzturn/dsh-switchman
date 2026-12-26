/** Project-folder routes (design §4.4), same shape and fence as the memory
 *  routes: `kind: "exact"`, `auth: "required"`, loopback-or-paired-device
 *  through `isAllowed`, JSON only. Reads are open to paired devices; every
 *  mutation additionally requires the loopback request (`isLoopbackRequest`)
 *  — a folder record widens what the local sandbox lets sessions write, so
 *  a paired remote device may look but never widen.
 *
 *  Adding a folder takes a pick ticket rather than a path: the native
 *  chooser ran inside this host process (`POST pick`), the ticket names the
 *  directory it returned and the dev/ino it had then, and it is redeemed
 *  once. `expected` carries the `updated` stamp the client read (409 on a
 *  stale read), exactly like the memory routes. */
import { DEFAULT_FOLDER_LEVEL, FOLDER_LEVELS, ProjectFolderError, isInsideFolder } from "./model.js";
import { TicketBook, inspectDirectory } from "./store.js";
import { mainPathOf, nativeFoldersOf } from "./access.js";
import { isAllowed, isLoopbackRequest, readSheetBody, writeJson } from "../routes.js";

export const PROJECT_ROUTES = Object.freeze({
	collection: "/api/dsh-switchman/projects",
	session: "/api/dsh-switchman/projects/session",
	pick: "/api/dsh-switchman/projects/pick",
	folders: "/api/dsh-switchman/projects/folders",
});

/** The client-facing view of one workspace and its folders. */
export function projectView(ctx, registry, store, workspace) {
	const record = store.get(workspace.id);
	const own = record.folders;
	const native = nativeFoldersOf(registry, workspace).filter((folder) => !own.some((entry) => entry.path === folder.path));
	return {
		workspace: { id: workspace.id, title: typeof workspace.title === "string" ? workspace.title : "" },
		mainPath: mainPathOf(registry, workspace),
		folders: [...own.map((entry) => ({ ...entry, native: false })), ...native],
		updated: record.updated,
	};
}

/** Write a ProjectFolderError with its own status; anything else is a 500. */
function writeError(ctx, res, error) {
	if (error instanceof ProjectFolderError) {
		writeJson(res, error.status, { error: error.message, code: error.code });
		return;
	}
	ctx?.logger?.warn?.(`dsh-switchman: project folder request failed: ${error?.message ?? error}`);
	writeJson(res, 500, { error: "internal error", code: "INTERNAL" });
}

/** Trimmed query parameters by name. */
function queryOf(req) {
	const params = new URL(req.url ?? "/", "http://switchman.local").searchParams;
	const param = (key) => {
		const value = params.get(key);
		return typeof value === "string" ? value.trim() : "";
	};
	return { workspaceId: param("workspaceId"), path: param("path"), sessionId: param("sessionId"), expected: param("expected") };
}

/** Parsed JSON object body, or undefined after answering 415/400 itself. */
async function objectBody(req, res) {
	const body = await readSheetBody(req, res);
	if (body === undefined) return undefined;
	if (body === null || typeof body !== "object" || Array.isArray(body)) {
		writeJson(res, 400, { error: "a JSON object body is required", code: "INVALID_INPUT" });
		return undefined;
	}
	return body;
}

/** The CAS stamp a client sent: a non-negative safe integer, or undefined. */
function expectedOf(raw) {
	if (raw === undefined || raw === null || raw === "") return undefined;
	const value = typeof raw === "string" ? Number(raw) : raw;
	if (!Number.isSafeInteger(value) || value < 0) {
		throw new ProjectFolderError(400, "INVALID_INPUT", "expected must be the updated stamp of the record you read");
	}
	return value;
}

/** The CAS stamp every mutation must carry: a missing stamp is refused,
*  so no client can overwrite a record it never read. */
function requiredExpected(raw) {
const value = expectedOf(raw);
if (value === undefined) {
throw new ProjectFolderError(400, "INVALID_INPUT", "expected (the updated stamp of the record you read) is required");
}
return value;
}

function levelOf(raw) {
	const level = raw === undefined || raw === null || raw === "" ? DEFAULT_FOLDER_LEVEL : raw;
	if (!FOLDER_LEVELS.includes(level)) {
		throw new ProjectFolderError(400, "INVALID_LEVEL", `level must be one of: ${FOLDER_LEVELS.join(", ")}`);
	}
	return level;
}

/**
 * The project-folder route handlers, in `makeRoutes` shape.
 * @param {object} ctx - host plugin context.
 * @param {{ store: object, access: { projectOf: Function, reconcileAll: Function }, tickets?: TicketBook }} options -
 *  the shared store and access layer; `tickets` is overridable for tests.
 */
export function makeProjectFolderRoutes(ctx, { store, access, tickets = new TicketBook() } = {}) {
	const registry = () => ctx.get("workspaceRegistry");
	const workspaceOf = (id) => {
		const workspace = typeof id === "string" && id !== "" ? registry()?.get?.(id) : undefined;
		if (workspace === undefined || workspace === null) {
			throw new ProjectFolderError(404, "NOT_FOUND", "project not found");
		}
		return workspace;
	};
	/** Fence + method check + (for mutations) the loopback requirement. */
	const guard = (req, res, method, { loopback = false } = {}) => {
		if (!isAllowed(ctx, req)) {
			writeJson(res, 403, { error: "forbidden: loopback-only", code: "FORBIDDEN" });
			return false;
		}
		if (req.method !== method) {
			writeJson(res, 405, { error: `method not allowed: ${req.method}`, code: "METHOD_NOT_ALLOWED" });
			return false;
		}
		if (loopback && !isLoopbackRequest(req)) {
			writeJson(res, 403, { error: "project folders can only be changed from this machine's own DSH page", code: "FORBIDDEN" });
			return false;
		}
		return true;
	};
	const safe = (run) => async (req, res) => {
		try {
			await run(req, res);
		} catch (error) {
			writeError(ctx, res, error);
		}
	};
	/** Every successful mutation re-derives the live grants before answering. */
	const settled = async () => {
		await access.reconcileAll?.();
	};

	return [
		{
			kind: "exact",
			path: PROJECT_ROUTES.collection,
			handler: safe(async (req, res) => {
				if (!guard(req, res, "GET")) return;
				await store.open();
				const list = typeof registry()?.list === "function" ? registry().list() : [];
				writeJson(res, 200, { projects: list.map((workspace) => projectView(ctx, registry(), store, workspace)) });
			}),
		},
		{
			kind: "exact",
			path: PROJECT_ROUTES.session,
			handler: safe(async (req, res) => {
				if (!guard(req, res, "GET")) return;
				const { sessionId } = queryOf(req);
				if (sessionId === "") {
					writeJson(res, 400, { error: "sessionId is required", code: "INVALID_INPUT" });
					return;
				}
				await store.open();
				const session = ctx.get("sessions")?.get?.(sessionId);
				const project = session ? access.projectOf(session) : null;
				writeJson(res, 200, { project: project ? projectView(ctx, registry(), store, project.workspace) : null });
			}),
		},
		{
			kind: "exact",
			path: PROJECT_ROUTES.pick,
			handler: safe(async (req, res) => {
if (!guard(req, res, "POST", { loopback: true })) return;
				// The request is validated before the dialog opens: a chooser
				// nobody is waiting for must never appear.
const body = await objectBody(req, res);
				if (body === undefined) return;
				if (typeof body.workspaceId !== "string" || body.workspaceId.trim() === "") {
					throw new ProjectFolderError(400, "INVALID_INPUT", "workspaceId is required");
				}
				const workspace = workspaceOf(body.workspaceId);
				const capability = ctx.get("directoryPicker")?.capability?.();
				if (capability?.kind !== "native" || typeof capability.pick !== "function") {
					writeJson(res, 503, { error: "the native folder chooser is unavailable in this host", code: "PICKER_UNAVAILABLE" });
					return;
				}
				// The chooser lives as long as this request: a closed page
				// aborts it instead of leaving a dialog behind.
				const controller = new AbortController();
				res.on("close", () => {
					if (!res.writableEnded) controller.abort();
				});
				const chosen = await capability.pick(controller.signal);
				if (chosen === null || chosen === undefined) {
					writeJson(res, 200, { path: null, ticket: null });
					return;
				}
				const inspected = await inspectDirectory(chosen);
writeJson(res, 200, { path: inspected.path, ticket: tickets.issue(inspected.path, inspected.identity, workspace.id) });
			}),
		},
		{
			kind: "exact",
			path: PROJECT_ROUTES.folders,
			handler: safe(async (req, res) => {
				if (req.method === "POST") {
					if (!guard(req, res, "POST", { loopback: true })) return;
					const body = await objectBody(req, res);
					if (body === undefined) return;
					const workspace = workspaceOf(body.workspaceId);
					const level = levelOf(body.level);
const expected = requiredExpected(body.expected);
					if (typeof body.ticket !== "string" || body.ticket === "") {
						throw new ProjectFolderError(400, "TICKET_INVALID", "choose the folder through the native chooser first");
					}
					const entry = tickets.peek(body.ticket);
if (entry === undefined || (entry.workspaceId ?? "") !== workspace.id) {
					throw new ProjectFolderError(400, "TICKET_INVALID", "the folder choice expired, was already used, or was made for another workspace; choose the folder again");
					}
					// A stale stamp is answered before the ticket is consumed, so the client can retry with a fresh stamp.
					if (expected !== undefined && expected !== store.get(workspace.id).updated) {
						throw new ProjectFolderError(409, "CONFLICT", "the project changed since it was read; reload and retry");
					}
					// Re-inspect: the ticket's directory must still be the same physical directory.
					const inspected = await inspectDirectory(entry.path);
					if (tickets.redeem(body.ticket, inspected.path, inspected.identity, workspace.id) === undefined) {
						throw new ProjectFolderError(400, "TICKET_INVALID", "the chosen directory changed on disk; choose the folder again");
					}
					const mainPath = mainPathOf(registry(), workspace);
if (mainPath !== "" && (inspected.path === mainPath || isInsideFolder(mainPath, inspected.path))) {
					throw new ProjectFolderError(400, "INVALID_PATH", "that directory already contains the project's main directory");
					}
					// A folder DSH attaches itself (a 0.4 environment resource) is
					// managed in DSH's own dialog; listing it, or a directory around
					// it, here would put one path under two managers.
					const resource = nativeFoldersOf(registry(), workspace).find(
					(folder) => folder.path === inspected.path || isInsideFolder(inspected.path, folder.path) || isInsideFolder(folder.path, inspected.path),
					);
					if (resource !== undefined) {
					throw new ProjectFolderError(400, "INVALID_PATH", `that directory is or contains ${resource.path}, which DSH attaches to the workspace itself`);
					}
					await store.mutate(workspace.id, expected, (folders) => {
						if (folders.some((folder) => folder.path === inspected.path)) {
							throw new ProjectFolderError(409, "CONFLICT", "that folder is already part of the project");
						}
						// Nested folders: the outer grant would cover the inner one's
						// subtree and its level could not be honoured by the sandbox.
						const outer = folders.find((folder) => isInsideFolder(inspected.path, folder.path) || isInsideFolder(folder.path, inspected.path));
						if (outer !== undefined) {
							throw new ProjectFolderError(400, "INVALID_PATH", `that directory overlaps the project folder ${outer.path}; list only the outermost folder you need`);
						}
						return [...folders, { path: inspected.path, level }];
					});
					await settled();
					writeJson(res, 200, { project: projectView(ctx, registry(), store, workspace) });
					return;
				}
				if (req.method === "PUT") {
					if (!guard(req, res, "PUT", { loopback: true })) return;
					const body = await objectBody(req, res);
					if (body === undefined) return;
					const workspace = workspaceOf(body.workspaceId);
					const path = typeof body.path === "string" ? body.path.trim() : "";
					if (path === "") throw new ProjectFolderError(400, "INVALID_INPUT", "path is required");
					const level = levelOf(body.level);
await store.mutate(workspace.id, requiredExpected(body.expected), (folders) => {
						// A path the record does not govern (a DSH-native resource) is
						// not a silent no-op: it is managed by DSH's own dialog.
						if (!folders.some((folder) => folder.path === path)) {
							throw new ProjectFolderError(400, "INVALID_PATH", "that folder is not managed by switchman; change it in DSH's own project dialog");
						}
						return folders.map((folder) => (folder.path === path ? { path, level } : folder));
					});
					await settled();
					writeJson(res, 200, { project: projectView(ctx, registry(), store, workspace) });
					return;
				}
				if (!guard(req, res, "DELETE", { loopback: true })) return;
				const query = queryOf(req);
				const workspace = workspaceOf(query.workspaceId);
				if (query.path === "") throw new ProjectFolderError(400, "INVALID_INPUT", "path is required");
await store.mutate(workspace.id, requiredExpected(query.expected), (folders) => folders.filter((folder) => folder.path !== query.path));
				await settled();
				writeJson(res, 200, { project: projectView(ctx, registry(), store, workspace) });
			}),
		},
	];
}

/** Mount the routes on the webServer (disposable through ctx.effect). */
export function applyProjectFolderRoutes(ctx, options = {}) {
	const routes = makeProjectFolderRoutes(ctx, options).map((route) => ({ auth: "required", ...route }));
	ctx.effect(() => {
		const disposers = routes.map((route) => ctx.webServer.register(route));
		return () => {
			for (const dispose of disposers) dispose();
		};
	}, "dsh-switchman: project folder routes");
}
