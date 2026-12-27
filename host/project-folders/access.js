/** Project awareness for sessions: who owns a session, which folders it
 *  may write, and the pre-execute guard that turns the two access levels
 *  into tool decisions (design §4.3, §4.6).
 *
 *  Grants follow session-menu's reconcile model: `sandboxPolicy.
 *  registerWritableRoot(session, path)` is a runtime-only, per-Session
 *  registration ("must be registered again after resume or fork"), so every
 *  grant is re-derived on agent/created, agent/pre-step, workspace or
 *  record changes, and released on agent/disposed. Sessions on a non-local
 *  host (`workingDirectory.host(session)` defined) get nothing: the local
 *  sandbox cannot speak for them.
 *
 *  Paths are matched physically: a target is resolved component by
 *  component the way the kernel does it (`..` steps out of the directory
 *  a symlink actually led to), so neither a symlink inside an editable
 *  folder nor a `..` after one can lead into a read-only one, and macOS
 *  case folding cannot hide a path. Known limit, documented: a shell command that *writes* into a
 *  read-only folder (`echo x > /ro/f`, `cua_run_code`) is not intercepted —
 *  the sandbox has no read restriction and command text cannot be judged.
 *
 *  Every listener fails open: an internal error passes the tool call or
 *  skips the reconcile, never blocking the session. The one exception is
 *  logged once: while the store is not open, levels are not enforced. */
import { readlinkSync, realpathSync } from "node:fs";
import { isAbsolute, posix, sep, win32 } from "node:path";

import { folderOf, isInsideFolder, isWritableLevel } from "./model.js";
import { inspectDirectory } from "./store.js";
import { SWITCHMAN_SETTINGS_NS } from "../teams.js";

/** File-writing tools and the argument naming their target. A tool missing
 *  here is not judged (MCP and plugin tools): the sandbox is their boundary.
 *  `ssh_download` is listed because it writes from the host process. */
const WRITE_TOOLS = Object.freeze({
	edit: "file_path",
	write: "file_path",
	str_replace_editor: "path",
	ssh_download: "localPath",
});

/** Tools that start a process and the argument naming its working directory. */
const PROCESS_TOOLS = Object.freeze({ bash: "workdir", pwsh: "workdir", terminal_open: "cwd" });

/** A patch header naming a path: the `fs-patch` prefixes as DSH spells them
 *  (the path is relative to the session cwd). */
const PATCH_HEADER = /^\*\*\* (?:Add File|Update File|Delete File|Move to): (.*)$/u;

/** Headers that name no path. */
const PATCH_MARKERS = new Set(["Begin Patch", "End Patch", "End of File"]);

/** The patch text argument of `apply_patch`: `input` on both DSH lines
 *  (`dsh-tool-fs`), with `patch` read as well so a renamed preset is
 *  still guarded. */
const PATCH_TEXT_KEYS = Object.freeze(["input", "patch"]);

/** The workspace's main directory on either DSH line: the `path` of a 0.3
 *  workspace, or the first resource of its default environment on 0.4. */
export function mainPathOf(registry, workspace) {
	if (typeof workspace?.path === "string") return workspace.path;
	const environment = registry?.environments?.get?.(workspace?.defaultEnvironmentId);
	const first = Array.isArray(environment?.resources) ? environment.resources[0] : undefined;
	return typeof first?.path === "string" ? first.path : "";
}

/** Directories a 0.4 native environment lists besides the main one. DSH
 *  grants every one of them writable, so they read as `editable` here, for
 *  awareness only (`native: true`: the guard passes them by, DSH manages
 *  them in its own project dialog). */
export function nativeFoldersOf(registry, workspace) {
	const environment = registry?.environments?.get?.(workspace?.defaultEnvironmentId);
	const resources = Array.isArray(environment?.resources) ? environment.resources : [];
	return resources
		.slice(1)
		.filter((resource) => resource?.kind === "dir" && typeof resource.path === "string")
		.map((resource) => ({ path: resource.path, level: "editable", native: true }));
}

/** A sub-agent is accounted through its parent chain: the session itself
 *  plus up to eight ancestors are looked at. */
const MAX_PARENT_HOPS = 8;

/** Workspaces whose ledger accounts `session`, walking up the parent chain. */
function claimantsOf(ctx, registry, session) {
	if (typeof registry?.list !== "function") return [];
	const workspaces = registry.list();
	let current = session;
	for (let depth = 0; current !== undefined && current !== null && depth <= MAX_PARENT_HOPS; depth += 1) {
		const id = current.id;
		const owners = workspaces.filter((workspace) => Array.isArray(workspace.sessionIds) && workspace.sessionIds.includes(id));
		if (owners.length > 0) return owners;
		const parentId = current.header?.parentSession;
		current = typeof parentId === "string" && parentId !== "" ? ctx.get("sessions")?.get?.(parentId) : undefined;
	}
	return [];
}

/** The single workspace whose ledger accounts `session`; a session that is
 *  in no ledger (a subagent) inherits through `header.parentSession`. An
 *  ambiguous session (two ledgers) belongs to nobody. */
export function ownerOf(ctx, registry, session) {
	const owners = claimantsOf(ctx, registry, session);
	return owners.length === 1 ? owners[0] : undefined;
}

/** The governed folders of one workspace: the own record first, then the
 *  0.4 native list minus paths the record already governs. A stored folder
 *  that has come to equal or contain the main directory (the workspace
 *  moved under it) is dropped: the main directory is never governed. */
export function foldersOf(registry, store, workspace) {
	const mainPath = mainPathOf(registry, workspace);
	const own = store
		.get(workspace.id)
		.folders.filter((folder) => mainPath === "" || !(folder.path === mainPath || isInsideFolder(mainPath, folder.path)));
	const native = nativeFoldersOf(registry, workspace).filter((folder) => !own.some((entry) => entry.path === folder.path));
	return [...own, ...native];
}

/** The project of one session — `{ workspace, mainPath, folders }` — or
 *  null when no single workspace owns it. */
export function projectOf(ctx, session, store) {
	if (!session) return null;
	const registry = ctx.get("workspaceRegistry");
	const workspace = ownerOf(ctx, registry, session);
	if (!workspace) return null;
	return { workspace, mainPath: mainPathOf(registry, workspace), folders: foldersOf(registry, store, workspace) };
}

/** Fail closed for a session two ledgers claim: every claimant's folder
 *  reads as read-only, so the guard never stands down on a corrupt ledger.
 *  No grants and no awareness — only denials. Null unless the session is
 *  claimed twice. */
export function ambiguousProjectOf(ctx, session, store) {
	const registry = ctx.get("workspaceRegistry");
	const claimants = claimantsOf(ctx, registry, session);
	if (claimants.length < 2) return null;
	const seen = new Set();
	const folders = [];
	for (const workspace of claimants) {
		for (const folder of foldersOf(registry, store, workspace)) {
			if (seen.has(folder.path)) continue;
			seen.add(folder.path);
			folders.push({ path: folder.path, level: "read-only" });
		}
	}
	return {
		workspace: null,
		mainPath: "",
		folders,
		note: " This session is claimed by two workspaces, so every related folder is treated as read-only until the workspace list is repaired.",
	};
}

/** The absolute spelling of a tool argument's path against the session cwd,
 *  kept un-normalized on purpose (`..` must survive until `physicalPath`
 *  applies it to the resolved directory); null when absent, undefined when
 *  the value is relative and the session cwd is unknown — the host's own
 *  cwd is never a stand-in, the caller denies instead. */
export function targetOf(value, cwd) {
	if (typeof value !== "string" || value === "") return null;
	if (isAbsolute(value)) return value;
	if (typeof cwd !== "string" || cwd === "") return undefined;
	return cwd.endsWith(sep) ? cwd + value : cwd + sep + value;
}

/** The physical spelling of an absolute path, resolved the way the kernel
 *  does it: component by component, so `..` steps out of the directory a
 *  symlink actually led to and never out of its lexical parent. A name
 *  that fails to resolve is either missing or a symlink to a missing
 *  target (the kernel fails both alike), so a link found there is followed
 *  by hand: its target decides which folder the path lands in. Past the
 *  first component that is missing outright nothing can be a symlink, so
 *  the rest is normalized lexically and re-appended. `platform` is a
 *  parameter only so the Windows spelling can be tested off Windows. */
const MAX_SYMLINK_HOPS = 40;

export function physicalPath(target, platform = process.platform) {
	if (typeof target !== "string" || target === "") return target;
	const P = platform === "win32" ? win32 : posix;
	// Windows accepts both separators, and a `..` written after either is
	// applied below before anything reaches `join`, which would fold it
	// lexically ahead of the symlink it follows.
	const split = (value) => {
		const { root } = P.parse(value);
		const rest = value.slice(root.length);
		return { root, parts: platform === "win32" ? rest.split(/[\\/]+/u) : rest.split(/\/+/u) };
	};
	const initial = split(target);
	let resolved = initial.root;
	const queue = initial.parts;
	const tail = [];
	let hops = 0;
	while (queue.length > 0) {
		const part = queue.shift();
		if (part === "" || part === ".") continue;
		if (part === "..") {
			if (tail.length > 0) tail.pop();
			else if (P.dirname(resolved) !== resolved) resolved = P.dirname(resolved);
			continue;
		}
		if (tail.length > 0 || hops >= MAX_SYMLINK_HOPS) {
			tail.push(part);
			continue;
		}
		const probe = P.join(resolved, part);
		try {
			resolved = realpathSync(probe);
		} catch {
			let link;
			try {
				link = readlinkSync(probe);
			} catch {
				link = undefined;
			}
			if (link === undefined) {
				tail.push(part);
				continue;
			}
			hops += 1;
			// `resolved` is physical already, so folding the link's own
			// `..` against it is exact; the target is then re-resolved
			// from its root.
			const followed = split(P.resolve(resolved, link));
			resolved = followed.root;
			queue.unshift(...followed.parts);
		}
	}
	return tail.length === 0 ? resolved : P.join(resolved, ...tail);
}

/** Folder records with physical paths, for the guard's comparisons. */
function physicalFolders(folders) {
	return folders.map((folder) => ({ ...folder, path: physicalPath(folder.path) }));
}

/** The paths a patch names, resolved against the session cwd, and the
 *  `***` lines at column 0 that are neither a path header nor a known
 *  marker. DSH's parser splits a patch on `\r?\n` only and trims every
 *  header line as Unicode white space, so a header behind leading spaces
 *  or tabs is applied; the guard reads it the same way (JS `trim` strips
 *  more, which only over-denies). An unknown column-0 directive is a
 *  parse error on DSH's side today; it is reported so a directive DSH
 *  adds later never passes unread. A `***` line inside a hunk (context
 *  lines start with a space) is content and is left alone. */
export function patchHeaders(text, cwd) {
	const targets = [];
	const unknown = [];
	if (typeof text !== "string") return { targets, unknown };
	for (const raw of text.split(/\r?\n/u)) {
		const line = raw.trim();
		if (!line.startsWith("*** ")) continue;
		const match = PATCH_HEADER.exec(line);
		if (match !== null) {
			const target = targetOf(match[1].trim(), cwd);
			if (target !== null) targets.push(target);
		} else if (raw.startsWith("***") && !PATCH_MARKERS.has(line.slice(4))) {
			unknown.push(line.slice(0, 80));
		}
	}
	return { targets, unknown };
}

/** Paths a patch names, resolved against the session cwd. */
export function patchTargets(text, cwd) {
	return patchHeaders(text, cwd).targets;
}

const DENY_PREFIX = "[SWITCHMAN:PROJECT-FOLDERS]";
const ASK_USER = "or ask the user to raise the folder's access level (editable) on the session-header chip or in Settings > Projects";

function readOnlyReason(target, folder, note = "") {
	return `${DENY_PREFIX} "${target}" lies in the read-only project folder "${folder.path}": file tools and commands started there are denied, and writing into it through the shell (a redirect, tee, cd into it) breaks the level just the same — the guard does not inspect command text. Read it freely, change the main workspace directory instead, ${ASK_USER}.${note}`;
}

function unreadableReason(name) {
	return `${DENY_PREFIX} the arguments of "${name}" cannot be read, so the project-folder guard cannot tell whether the call touches a read-only folder; the call is denied.`;
}

function unknownCwdReason() {
	return `${DENY_PREFIX} the session's working directory is unknown, so a relative path cannot be placed against the project folders; use an absolute path, or ask the user.`;
}

/** The arguments of one tool call as a record, or null when they cannot
 *  be read: `ToolExecution.arguments` is typed `unknown`, so a JSON
 *  string is parsed and anything but a record is unreadable. */
export function argsOf(raw) {
	let value = raw;
	if (typeof value === "string") {
		try {
			value = JSON.parse(value);
		} catch {
			return null;
		}
	}
	return value !== null && typeof value === "object" && !Array.isArray(value) ? value : null;
}

/**
 * The denial for one tool call under a project's folders, or null.
 * @param {string} name - tool name.
 * @param {unknown} rawArgs - tool arguments (a record, or a JSON string).
 * @param {{folders: Array<{path: string, level: string}>}} project - the session's project.
 * @param {string} cwd - the session's working directory.
 * @returns {string | null} the deny reason, or null to let the call through.
 */
export function denialFor(name, rawArgs, project, cwd) {
	if (!Array.isArray(project.folders) || project.folders.length === 0) return null;
	const folders = physicalFolders(project.folders.filter((folder) => folder.native !== true));
	const readWriteBlock = (target) => {
		if (target === undefined) return unknownCwdReason();
		const physical = target === null ? null : physicalPath(target);
		const folder = physical === null ? null : folderOf(physical, folders);
		return folder !== null && !isWritableLevel(folder.level) ? readOnlyReason(physical, folder, project.note) : null;
	};
	const args = argsOf(rawArgs);
	if (Object.hasOwn(WRITE_TOOLS, name)) {
		if (args === null) return unreadableReason(name);
		return readWriteBlock(targetOf(args[WRITE_TOOLS[name]], cwd));
	}
	if (name === "apply_patch") {
		if (args === null) return unreadableReason(name);
		const text = PATCH_TEXT_KEYS.map((key) => args[key]).find((value) => typeof value === "string");
		if (text === undefined) return null;
		const { targets, unknown } = patchHeaders(text, cwd);
		if (unknown.length > 0) {
			return `${DENY_PREFIX} the patch has a \`${unknown[0]}\` line the project-folder guard cannot read (neither a file header nor a patch marker); send it in the standard *** Begin Patch format, or ask the user.`;
		}
		for (const target of targets) {
			const reason = readWriteBlock(target);
			if (reason !== null) return reason;
		}
		return null;
	}
	if (Object.hasOwn(PROCESS_TOOLS, name)) {
		const argument = PROCESS_TOOLS[name];
		// Without the argument a process runs in the session cwd: judged like
		// any other working directory, so an omitted cwd is not a way around.
		const given = args?.[argument];
		const target = targetOf(typeof given === "string" && given !== "" ? given : ".", cwd);
		if (target === undefined) return unknownCwdReason();
		const physical = physicalPath(target);
		const folder = folderOf(physical, folders);
		if (folder === null || isWritableLevel(folder.level)) return null;
		return readOnlyReason(physical, folder, project.note);
	}
	return null;
}

/** Mount the grant reconcile and the pre-execute guard. Returns
 *  `{ projectOf, reconcileAll }` for the routes and the awareness layer. */
export function applyProjectFolderAccess(ctx, config, { store } = {}) {
	const warn = (message) => ctx.logger?.warn?.(`dsh-switchman: ${message}`);
	const enabled = () => config?.projectFoldersEnabled?.get() === true;
	/** agent -> { workspaceId, grants: Map<path, dispose> } */
	const entries = new Map();
	let scheduled = undefined;
	let running = false;
	/** Bumped by every request; a pass repeats while requests keep landing. */
	let requested = 0;
	let lastSeen = 0;
	let warnedUnready = false;
	/** Levels cannot be enforced before the store is open; say so once. */
	const unready = () => {
		if (store.ready() !== undefined) return false;
		if (!warnedUnready) {
			warnedUnready = true;
			warn("project folder storage is not open yet: folder levels are not enforced until it opens");
		}
		return true;
	};

	const release = (entry) => {
		for (const dispose of entry.grants.values()) {
			try {
				dispose();
			} catch {
				/* a stale registration is already gone */
			}
		}
		entry.grants.clear();
		entry.workspaceId = undefined;
	};

	const reconcileAgent = async (agent) => {
		let entry = entries.get(agent);
		if (entry === undefined) {
			entry = { workspaceId: undefined, grants: new Map() };
			entries.set(agent, entry);
		}
		const session = agent?.session;
		const workingDirectory = ctx.get("workingDirectory");
		const hosted = typeof workingDirectory?.host === "function" && workingDirectory.host(session) !== undefined;
		if (!enabled() || !session || hosted || unready()) return release(entry);
		const project = projectOf(ctx, session, store);
		if (!project) return release(entry);
		if (entry.workspaceId !== project.workspace.id) {
			release(entry);
			entry.workspaceId = project.workspace.id;
		}
		// A grant needs the directory to still be the physical directory it was
		// (no symlink swapped in): re-inspect, and skip the grant otherwise.
		const wanted = new Set();
		for (const folder of project.folders) {
			if (folder.native === true || !isWritableLevel(folder.level)) continue;
			try {
				const inspected = await inspectDirectory(folder.path);
				wanted.add(inspected.path);
			} catch (error) {
				warn(`project folder grant skipped for ${folder.path}: ${error?.message ?? error}`);
			}
			// Disposed while this pass was waiting on the disk: its grants are
			// released and nothing may be registered for it any more.
			if (entries.get(agent) !== entry) return;
		}
		for (const [path, dispose] of entry.grants) {
			if (wanted.has(path)) continue;
			try {
				dispose();
			} catch {
				/* already gone */
			}
			entry.grants.delete(path);
		}
		const policy = ctx.get("sandboxPolicy");
		if (typeof policy?.registerWritableRoot !== "function") return;
		for (const path of wanted) {
			if (entry.grants.has(path)) continue;
			try {
				entry.grants.set(path, policy.registerWritableRoot(session, path));
			} catch (error) {
				warn(`project folder grant failed for ${path}: ${error?.message ?? error}`);
			}
		}
	};

	/** Reconcile every tracked agent once per tick, after the store is open.
	 *  A request that lands while a pass runs is counted, and the pass
	 *  repeats until a whole pass saw no new request. A request that lands
	 *  in the window after a pass's last check still gets a promise that
	 *  covers it: the finishing pass awaits the repeat it starts, so every
	 *  requester's promise resolves only after a pass that saw its request. */
	const reconcileAll = () => {
		requested += 1;
		// Marked running before the pass starts: one that fails before its
		// first await (a storage that throws) would otherwise settle inside
		// its own `finally` and leave a finished promise behind as the schedule.
		if (running) return scheduled;
		running = true;
		const run = async () => {
			try {
				lastSeen = requested;
				await store.open();
				do {
					lastSeen = requested;
					for (const agent of entries.keys()) {
						if (entries.has(agent)) await reconcileAgent(agent);
					}
				} while (requested !== lastSeen);
			} catch (error) {
				warn(`project folder reconcile skipped: ${error?.message ?? error}`);
			} finally {
				if (requested !== lastSeen) {
					await run();
				} else {
					running = false;
					scheduled = undefined;
				}
			}
		};
		scheduled = run();
		return scheduled;
	};

	ctx.on("agent/created", ({ agent }) => {
		if (!agent) return;
		if (!entries.has(agent)) entries.set(agent, { workspaceId: undefined, grants: new Map() });
		void reconcileAll();
	});
	ctx.on("agent/pre-step", (payload, next) => {
		void reconcileAll();
		return next();
	});
	ctx.on("agent/disposed", ({ agent }) => {
		const entry = entries.get(agent);
		if (entry !== undefined) release(entry);
		entries.delete(agent);
	});
	ctx.on(
		"session/event",
		(session, event) => {
			if (event?.type === "workspace-root/change") void reconcileAll();
		},
		{ prepend: true },
	);
	ctx.on("domain/changed", (change) => {
		if (change?.domain === "workspace" || change?.domain === "switchman_project_folders") void reconcileAll();
	});
	store.onChange(() => void reconcileAll());
	ctx.on?.("settings/document-updated", (namespace) => {
		if (namespace === SWITCHMAN_SETTINGS_NS) void reconcileAll();
	});
	// Behind a microtask: a storage that throws on open must not keep the
	// guard below from being mounted.
	void Promise.resolve()
		.then(() => store.open())
		.catch((error) => warn(`project folder storage not opened: ${error?.message ?? error}`));

	ctx.on("tools/pre-execute", (exec, next) => {
		try {
			if (!enabled() || unready()) return next();
			const session = exec?.agent?.session;
			if (!session) return next();
			const workingDirectory = ctx.get("workingDirectory");
			if (typeof workingDirectory?.host === "function" && workingDirectory.host(session) !== undefined) return next();
			const project = projectOf(ctx, session, store) ?? ambiguousProjectOf(ctx, session, store);
			if (!project) return next();
			const judge = (cwd) => {
				const reason = denialFor(exec.name, exec.arguments ?? {}, project, cwd);
				return reason === null ? next() : { kind: "deny", reason };
			};
			const header = session.header?.cwd;
			if (typeof workingDirectory?.ensure !== "function") return judge(header);
			// The file tools place relative paths through the working-directory
			// service, which follows workspace-root changes and supplies a
			// default the header may not carry; the guard judges against that
			// same directory. A directory the service cannot provide falls
			// back to the header, and relative paths are denied when neither
			// is known.
			return Promise.resolve(workingDirectory.ensure(exec.agent))
				.then(
					(dir) => judge(typeof dir === "string" && dir !== "" ? dir : header),
					() => judge(header),
				)
				.catch((error) => {
					warn(`project folder guard failed open: ${error?.message ?? error}`);
					return next();
				});
		} catch (error) {
			warn(`project folder guard failed open: ${error?.message ?? error}`);
			return next();
		}
	});

	return { projectOf: (session) => (!enabled() || unready() ? null : projectOf(ctx, session, store)), reconcileAll };
}

export { isInsideFolder };
