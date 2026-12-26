/** Project-folder records: one per workspace in this plugin's own storage
 *  domain (`switchman_project_folders` v1, table `projects`, keyed by
 *  workspace id). Record shape: `{ folders: [{ path, level }], updated }`.
 *
 *  Reads are synchronous — DSH keeps an in-memory table snapshot it validates
 *  through `parse` — which is what the tail-context provider and the
 *  pre-execute guard need. Writes go through `mutate`: serialized per
 *  workspace, stamped with a monotonic `updated` the routes compare as a CAS
 *  stamp (409 on a stale read).
 *
 *  The record is this plugin's authority on DSH 0.3 AND 0.4: a native 0.4
 *  environment lists every directory as writable, so it cannot express
 *  read-only; the two stay separate (access.js merges the native list for
 *  awareness only). */
import { randomUUID } from "node:crypto";
import { lstat, realpath } from "node:fs/promises";

import { DEFAULT_FOLDER_LEVEL, FOLDER_LEVELS, ProjectFolderError, isCanonicalPath, nextStamp, normalizeFolders, sameFolders } from "./model.js";

export const PROJECT_FOLDERS_DOMAIN = Object.freeze({
	name: "switchman_project_folders",
	version: 1,
	tables: {
		projects: {
			// The storage domain's durable read boundary: anything that fails
			// parse never reaches a reader.
			valueSchema: {
				parse(value) {
					if (value === null || typeof value !== "object" || Array.isArray(value)) {
						throw new TypeError("project folder record must be an object");
					}
					return {
						folders: normalizeFolders(value.folders),
						updated: Number.isSafeInteger(value.updated) && value.updated > 0 ? value.updated : 0,
					};
				},
			},
		},
	},
});

/** How long a pick ticket may be redeemed after the chooser closed. */
export const TICKET_TTL_MS = 15 * 60 * 1000;
const TICKET_LIMIT = 64;

/** Physical identity of an existing directory: its canonical path plus the
 *  dev/ino pair a pick ticket is bound to. Rejects symlinks and paths that
 *  are not their own realpath (the sandbox refuses symlinked roots). */
export async function inspectDirectory(path) {
	if (!isCanonicalPath(path)) {
		throw new ProjectFolderError(400, "INVALID_PATH", "an absolute, canonical directory path is required");
	}
	let info;
	try {
		info = await lstat(path, { bigint: true });
	} catch {
		throw new ProjectFolderError(400, "INVALID_PATH", "the directory no longer exists");
	}
	if (info.isSymbolicLink() || !info.isDirectory()) {
		throw new ProjectFolderError(400, "INVALID_PATH", "choose an existing directory that is not a symbolic link");
	}
	const physical = await realpath(path);
	if (physical !== path) {
		throw new ProjectFolderError(400, "INVALID_PATH", "choose the physical path of the directory (no symbolic link among its parents)");
	}
	return { path, identity: { dev: String(info.dev), ino: String(info.ino) } };
}

/** Whether two `inspectDirectory` identities name the same physical directory. */
export function sameIdentity(left, right) {
	return left?.dev === right?.dev && left?.ino === right?.ino;
}

export class ProjectFolderStore {
	/**
	 * @param {{ domainOf?: () => unknown, domain?: unknown }} [options] -
	 *  `domain` overrides `domainOf` (tests); both name the DSH storageDomain.
	 */
	constructor({ domainOf, domain } = {}) {
		this.domainOf = domainOf ?? (() => undefined);
		this.domain = domain;
		this.opening = undefined;
		this.table = undefined;
		this.locks = new Map();
		this.listeners = new Set();
	}

	/** Whether the host exposes a storage domain to open. */
	supported() {
		const domain = this.domain ?? this.domainOf();
		return domain !== null && domain !== undefined && typeof domain.open === "function";
	}

	/** The live table, once opened; undefined before that or when unsupported. */
	ready() {
		return this.table;
	}

	/** Open the domain once (a failed open is retried on the next call). */
	open() {
		if (this.table !== undefined) return Promise.resolve(this.table);
		if (!this.supported()) return Promise.resolve(undefined);
		// Behind a microtask, so a domain whose open() throws synchronously
		// still answers with a rejected promise and never throws out of open().
		this.opening ??= Promise.resolve()
			.then(() => (this.domain ?? this.domainOf()).open(PROJECT_FOLDERS_DOMAIN))
			.then((opened) => {
				this.table = opened.table("projects");
				this.emit();
				return this.table;
			})
			.catch((error) => {
				this.opening = undefined;
				throw error;
			});
		return this.opening;
	}

	/** The record of one workspace; an empty record before the table is open. */
	get(id) {
		const record = this.table?.get(id);
		return record === undefined || record === null ? { folders: [], updated: 0 } : record;
	}

	/** Whether any of the listed workspaces has at least one folder. */
	anyConfigured(ids) {
		if (this.table === undefined) return false;
		return ids.some((id) => this.get(id).folders.length > 0);
	}

	/** Listen to successful writes (the DSH `domain/changed` event is the
	 *  second, durable channel). Returns the unsubscribe function. */
	onChange(listener) {
		this.listeners.add(listener);
		return () => {
			this.listeners.delete(listener);
		};
	}

	emit() {
		for (const listener of this.listeners) {
			try {
				listener();
			} catch {
				/* a listener must never break the store */
			}
		}
	}

	/**
	 * Rewrite one workspace's folders under a CAS stamp.
	 * @param {string} id - workspace id.
	 * @param {number | undefined} expected - the `updated` the caller read;
	 *  undefined skips the check.
	 * @param {(folders: Array<{path: string, level: string}>) => Array<{path: string, level: string}>} edit -
	 *  pure edit of the current folders; may throw ProjectFolderError.
	 * @returns {Promise<{folders: Array<{path: string, level: string}>, updated: number}>}
	 */
	async mutate(id, expected, edit) {
		const previous = this.locks.get(id) ?? Promise.resolve();
		const run = previous.catch(() => {}).then(() => this.write(id, expected, edit));
		this.locks.set(id, run);
		try {
			return await run;
		} finally {
			if (this.locks.get(id) === run) this.locks.delete(id);
		}
	}

	async write(id, expected, edit) {
		const table = await this.open();
		if (table === undefined) {
			throw new ProjectFolderError(503, "UNAVAILABLE", "project folder storage is unavailable in this host");
		}
		const current = this.get(id);
		if (expected !== undefined && expected !== current.updated) {
			throw new ProjectFolderError(409, "CONFLICT", "the project folders changed since they were read; reload and retry");
		}
		const folders = normalizeFolders(edit(current.folders));
		if (sameFolders(current.folders, folders)) return current;
		const record = { folders, updated: nextStamp(current.updated) };
		await table.put(id, record);
		this.emit();
		return record;
	}
}

/** Pick tickets: a folder may be added only through a ticket the native
 *  chooser issued for exactly that physical directory (session-menu's
 *  model). Bounded, expiring, bound to dev/ino. */
export class TicketBook {
	constructor({ ttl = TICKET_TTL_MS, limit = TICKET_LIMIT, now = () => Date.now() } = {}) {
		this.ttl = ttl;
		this.limit = limit;
		this.now = now;
		this.tickets = new Map();
	}

	/** Issue a ticket for an inspected directory, bound to the workspace it
	 *  was chosen for. */
	issue(path, identity, workspaceId = "") {
		this.prune();
		if (this.tickets.size >= this.limit) this.tickets.delete(this.tickets.keys().next().value);
		const ticket = randomUUID();
		this.tickets.set(ticket, { path, identity, workspaceId, expires: this.now() + this.ttl });
		return ticket;
	}

	/** The live entry of a ticket, or undefined when unknown or expired. */
	peek(ticket) {
		this.prune();
		return this.tickets.get(ticket);
	}

	/** Consume a ticket whose directory is still the same physical one. */
	redeem(ticket, path, identity, workspaceId = "") {
		const entry = this.peek(ticket);
		if (entry === undefined || entry.path !== path || !sameIdentity(entry.identity, identity)) return undefined;
		if ((entry.workspaceId ?? "") !== (workspaceId ?? "")) return undefined;
		this.tickets.delete(ticket);
		return entry;
	}

	prune() {
		const now = this.now();
		for (const [ticket, entry] of this.tickets) {
			if (entry.expires <= now) this.tickets.delete(ticket);
		}
	}
}

export { DEFAULT_FOLDER_LEVEL, FOLDER_LEVELS };
