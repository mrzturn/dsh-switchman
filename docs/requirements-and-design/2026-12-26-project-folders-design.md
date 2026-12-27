# Project Folders — Per-Workspace Related Folders with Access Levels (Design)

> Version: v0.3　　Date: 2026-12-26　　Related modules: `index.js`, `host/config.js`, `host/routes.js`, `host/tail-context.js`, `host/project-folders/`, `client.js`, `docs/render-kit/`
>
> Source baseline: every DSH citation below was read from the source clone at two pins — the **installed** version `dsh-v0.3.0-rc.5` and upstream main **`0.4.0-alpha.2`** (`22f5e5ba5fe`); each citation names its pin. The reference plugin is `dsh-session-menu@0.3.1`.
>
> **Decisions (v0.3 — confirmed by the user on 2026-12-26; they override v0.1 wherever they differ; v0.3 collapsed the three levels to two per the user's decision):**
> - **D-A Regime-adaptive, not a one-off editor**: the feature detects what the running DSH supports. On 0.3.x (`Workspace.path`, one directory) switchman owns the folder record and the sandbox grants; on 0.4+ (`Environment.resources[]`, first entry = main) it reads DSH's own record and never duplicates it.
> - **D-B Switchman's own value is agent awareness**: a byte-stable head section `switchman:project-folders` (order 10530, zero bytes — the cache invariant) and a per-session live tail context `switchman:project-folders-live` (order 344), so the model discovers the related folders (frontend / backend / mobile) without the user re-explaining them. Folder editing UI is the means; awareness is the end.
> - **D-C No DOM interception, official surfaces only**: switchman's settings page (12th tab `projects`), the session-header chip (`conversation.session.header.actions` slot). The capture-phase ⋯ interception of `dsh-session-menu` is deliberately not copied.
> - **D-D On by default, folders off by default**: `projectFoldersEnabled` defaults to **true** — with no folder configured the feature changes nothing (no grant, no guard, an empty tail line). Every folder is added by an explicit user pick and **every new folder starts at `read-only`**; widening a session's write sandbox is a second, explicit step (the level menu).
> - **D-E No primary folder, no primary switching (v0.2)**: the workspace's own directory (0.3 `Workspace.path`, 0.4 main resource) stays the primary by definition and is never switched from switchman. v0.1's ordered list / "Set as primary" / legacy workspace recreation (G2) are **retired** — DSH 0.4 ships primary switching natively.
> - **D-F Two access levels, not a role label (v0.3; v0.2 had three)**: each folder carries `read-only | editable`. `editable` is exactly what DSH's sandbox can grant — a writable root with no further restriction, so commands may run from it too; `read-only` gets no grant and is enforced by a `tools/pre-execute` guard (§4.3), because the binary sandbox has no read restriction. v0.1's free-text role input is retired; v0.2's `full` level (editable minus the process cwd) was dropped by the user on 2026-12-26.
>
> **Scope (v0.3)**: project awareness + the configuration page. Out of scope: primary switching, native-migration buttons, a group-level memory tier, importing from `dsh-session-menu`.

## 1. Requirements

A real product is often split into several repositories or folders — a web front end, an API server, a mobile app, a docs site. DSH models a sidebar project as **one** directory, so a session opened in the server folder cannot see the app folder, the agent has no way to know the two belong together, and every cross-cutting task ("add this field end to end") forces the user to re-explain the layout in each new session.

The feature lets the user **list the related folders of each workspace**, give **each folder an access level**, and makes the agent **discover the set in time** so it can read and — where allowed — edit across the related folders when solving a problem.

Core capabilities:

- **Related folders**: select existing local folders for a workspace; remove one later. The workspace's own directory is always the main folder and cannot be listed (equal to or containing it → 400).
- **Access levels**: `read-only` (the model may read, never modify, and never start a command inside), `editable` (a writable sandbox root: modify through file tools and run commands from it). The default for a new folder is `read-only`.
- **Agent awareness**: the model is told which folders belong to the current project and what level each has; the head protocol names the marker `[SWITCHMAN:PROJECT-FOLDERS]` and the rules.
- **Entry points**: the **Project folders** tab (settings) and a **Project folders · N** chip in the session header that opens the tab.
- **Survives the DSH upgrade**: the same feature keeps working when DSH ships its native multi-folder model (native resources are merged for awareness as `editable`, not editable in v1).


## 2. Current State (with code evidence)

### 2.1 The DSH workspace model — two regimes

```
Sidebar "project"                      (DSH web client, ui-workspace)
  └─ WorkspaceRegistry.create(path)    // dsh-v0.3.0-rc.5 packages/workspace/workspace/src/index.ts:341
       └─ Workspace { id, path, title, sessionIds, setTitle(), attachSession(), … }
                                        // dsh-v0.3.0-rc.5 …/workspace/src/types.ts:69-113
                                          ★ `path` is ONE fs.realpath directory — no second folder exists
```

At `0.4.0-alpha.2` the record no longer names a directory:

```
Workspace { id, defaultEnvironmentId, title, sessionIds, … }
                                        // 0.4.0-alpha.2 …/workspace/src/types.ts:174-212
  └─ EnvironmentStore.require(defaultEnvironmentId)
       └─ Environment.resources: [DirectoryResource, …]   // …/types.ts:48-64
            "The first is the main directory, where a new Session starts;
             a later change of the order moves no existing Session."
       └─ EnvironmentStore.setResources(id, resources)
                                          // …/src/types.ts:71-127; src/environments.ts:146-190
            "The write changes no Session log: one that follows the environment
             takes the new directories when its next turn starts."
```

The native client editor already exists upstream: `EditProjectDialog` renders a name field and one `FolderRow` per folder — a "main" tag on the first, a **Make main** button and a remove button on the others, plus an **Add folder** entry (`packages/client/ui-workspace/src/client/EditProjectDialog.tsx`, 318 lines: `FolderRow` with `main={index === 0}`). The remote commands are `checkResources` / `updateEnvironment` (`packages/api/workspace-controller/src/commands.ts:101`, `:112`).

**Consequence**: "several folders, first one main, switchable" is a 0.4 platform capability. On the installed 0.3.0-rc.5 it has to be built; on 0.4 it only has to be *read*.

### 2.2 Sandbox boundary and session directory (installed version)

```
Tool call → SandboxPolicyService.resolve({ session })        // rc.5 packages/sandbox/sandbox-policy/src/index.ts:224-243
  ├─ workspaceRoot = workingDirectory.get(session) ?? session.header.cwd ?? config root   // :224-243
  ├─ additionalWritableRoots = deployment config ∪ this session's registrations           // :224-243
  └─ registerWritableRoot(session, directory) → disposer                                   // :264
       "runtime-only and must be registered again after resume or fork"
  └─ systemPrompt context "sandbox:policy" renders the policy the model reads             // :180-190
```

- The write boundary of a session is its working directory. Nothing in 0.3.x lets a project add a second one except a **per-session runtime grant** (`registerWritableRoot`), which is exactly the seam `dsh-session-menu` uses.
- `workingDirectory.host(session)` is set only while the session's tool calls run on a **non-local** execution host (`packages/session/working-directory/src/types.ts`, rc.5) — local grants mean nothing there.

### 2.3 Reference implementation — `dsh-session-menu@0.3.1`

Host (`index.js`):

| Block | Trigger | Logic | Reuse? |
|---|---|---|---|
| Storage domain | first use | `storageDomain.open({ name: "session_menu_project_access", tables: { projects } })`, key = workspace id, value = extra absolute paths (`:606-622`) | ✅ pattern |
| Reconcile | `agent/created`, `agent/pre-step`, `agent/disposed`, `session/event` `workspace-root/change`, `domain/changed` (`:656-690`) | release grants, re-read the record, `registerWritableRoot` per valid path (`:793-795`) | ✅ pattern |
| Owner lookup | each reconcile | exactly one workspace whose `sessionIds` contains the session id (`:744-748`) | ✅ |
| Folder pick | user click | native `directoryPicker.capability().pick()`, result bound to a **ticket** (peer + workspace + path + `lstat` dev/ino, TTL 15 min, `:832-855`) | ⚠️ see §4.4 |
| Write CAS | save | `edit.baselinePaths` must equal the stored list (`:874-876`) | ✅ idea |
| Switch primary | save | **recreates the workspace**: `create(newPrimary)` → `insertBefore(old)` → `delete(old)` (`:994-1022`); none of the old sessions is attached to the replacement | ❌ risky, see §4.3 |

Client (`client.js`):

| Block | Logic | Reuse? |
|---|---|---|
| Entry point | the project row "exposes no slot" (`:1513-1516`), so the ⋯ click is intercepted in the capture phase via `[data-row-key^="workspace:"]` + `[class*="rowActions"]` (`:1529-1530`, `:2106-2218`) | ❌ DOM-coupled |
| Edit dialog | name input + folder rows (primary badge or **Set as primary** + remove), **Add folder** (`:1981-1990`, `:2000-2044`) | ✅ shape — identical to 0.4's native dialog |
| Picker | `ctx.get("remote.directoryPicker")` (`:2761`); workspace list `ctx.get("workspaces").list` (`:2790`) | ✅ |
| Slots | `sidebar.workspaces.session.menu.item`, `sidebar.workspaces.session.row.action`, `sidebar.session.row.hover` (`:2846-2896`) | ✅ all exist at rc.5 and 0.4 |

### 2.4 Reusable assets in switchman

| Asset | Location | Use |
|---|---|---|
| Head doctrine + volatile tail | `registerTailContext` (`host/tail-context.js:68`) | mounts the protocol (head) and the folder list (tail) cache-safely |
| Per-project tail payload precedent | memory recall (`host/memory/recall.js:80-90`), tail order 345 | same shape: `""` when off, ranked lines otherwise |
| Config field pattern | `memoryEnabled: z.boolean().default(true).volatile()` (`host/config.js:408`) | the new knob |
| HTTP routes | `isAllowed` (`host/routes.js:368`), `auth: "required"` on every route (`host/routes.js:747-759`) | the manager's API |
| Settings parity rules | `BOOLEAN_FIELDS` (`host/routes.js:175`, `:222`), `ALL_FIELDS` + 11 dictionaries in `client.js`, `EXPECTED_TABS = 11` (`docs/render-kit/render.cjs:183`) | the new tab |
| Defensive optional services | `ctx.get(...)` reads not declared in `inject` (`inject` at `index.js:186`) | `storageDomain`, `sandboxPolicy`, `workingDirectory` |
| Mount order | `apply*` calls in `apply` (`index.js:233`) | two new `apply*` lines |

### 2.5 What does not exist today

| Concern | Status | Impact |
|---|---|---|
| Folder record per project | none in switchman; DSH rc.5 has one directory per workspace | ❌ new store |
| Per-session write grants for extra folders | none in switchman | ❌ new reconcile layer |
| Folder list in the prompt | none (0.3.x `sandbox:policy` shows roots as policy text at most, no roles, no "same product" framing) | ❌ new section |
| Settings tab for projects | 11 tabs, none lists DSH workspaces | ❌ new tab |
| Slot for the project row | none at rc.5 **and** none at 0.4 (0.4 adds `sidebar.workspaces.header.action`, a header action list — `packages/client/ui-workspace/src/client/contract/slots.ts:180`) | ⚠️ no in-row entry point on any version |

## 3. Gap Table

| # | Gap | Current | Required (v0.3) |
|---|---|---|---|
| G1 | Folders per project | `Workspace.path` — one directory (rc.5) | a set of related folders per project, each with a level; the workspace directory is the main folder by definition |
| G2 | Primary switch | impossible without recreating the workspace record | **retired** — DSH 0.4 ships it natively (D-E) |
| G3 | Write access | boundary = the session cwd only | `editable` folders are granted per session; `read-only` is enforced by the tool guard |
| G4 | Agent awareness | the model knows nothing about sibling folders | zero-byte head section + per-session tail list with levels |
| G5 | Editing UI | no project-row slot on any DSH version | Projects tab + session-header chip, official surfaces only |
| G6 | Upgrade path | n/a | 0.4 native resources are merged for awareness (`editable`, native) and never rewritten by switchman |
| G7 | Feature switch | n/a | `projectFoldersEnabled`, default **true**, full settings parity |

## 4. Technical Solution

### 4.1 One record, two authorities (G1, G6)

**Problem**: the authoritative folder list lives in a different place on each DSH version. Consumers (grants, guard, awareness, UI) must not branch on the version.

**Solution** — one resolver, `projectOf(ctx, session, store)` in `host/project-folders/access.js`, over two back ends chosen per call by capability (never by version string):

- **Switchman record** (every regime) — durable table in a DSH storage domain: domain `switchman_project_folders` v1, table `projects`, key = workspace id:

  ```json
  { "folders": [{ "path": "/abs/acme/web", "level": "read-only" },
                { "path": "/abs/acme/server", "level": "editable" }],
    "updated": 1798297378888 }
  ```

  `updated` is a monotonic stamp (`nextStamp`), the CAS token of every write (§5). `storageDomain` is read with `ctx.get` and **not** added to `inject`; without it the manager reports "unavailable on this Host" (503 `UNAVAILABLE`) and nothing else changes.
- **Native resources** (0.4+) — read from `environments.get(workspace.defaultEnvironmentId).resources` and merged into the resolved project as `level: "editable", native: true`. switchman never writes them: the routes refuse a path the record does not govern (400 `INVALID_PATH`). v0.1's roles map, `setResources` writes and the "Move folders into DSH" migration are out of scope (D-E).
- **Main directory** — the workspace's own directory (`mainPathOf`: 0.3 `Workspace.path`, 0.4 first resource) is always the main folder: never listed as a record row, never switchable.
- **Overlap rules** — a folder inside the main directory is allowed (a nested package checkout). A folder equal to or containing the main directory, nested in or containing another listed folder, is refused with 400 `INVALID_PATH` so two records can never disagree about one path. When records nest anyway (hand-edited storage), `folderOf` picks the longest match and the inner record keeps its own level.
- Paths are stored as **physical absolute paths** (`isCanonicalPath`: absolute, no dot segment, no trailing separator, not the fs root, no control characters; `inspectDirectory`: `lstat` reports a directory, no symlink leaf, `realpath` equal to the stored spelling) — the rule of both `dsh-session-menu` (its `physicalDirectory` check) and 0.4 `setResources` (`src/environments.ts:146-190`), because the sandbox refuses a write root that passes through a symlink.

> Keyed by **workspace id**, not by path. `dsh-session-menu` keys its client metadata by path so that remove-and-re-add keeps the extras (`client.js:1513-1530`); that buys continuity at the price of two identities that can disagree. A deleted workspace leaves an orphan row that is never resolved; it is harmless.

### 4.2 Awareness — the switchman layer (G4)

**Problem**: the stated goal is that the model *finds the related projects in time*. Grants alone (0.3.x `sandbox:policy`, or 0.4's native roots) show the model a list of writable roots without telling it that they are one product or what each one is.

**Solution** — the memory-recall shape (`host/memory/recall.js`), mounted through `registerTailContext`:

- **Head, order 10530** (after memory 10520), name `switchman:project-folders`: **zero bytes**. `registerTailContext` always mounts the head section, and empty text keeps the system prefix byte-stable for everyone (the cache invariant, `2026-11-21-cache-safe-injection-design.md` §4.1).
- **Tail, order 344** (just before the memory index 345), name `switchman:project-folders-live`, `required: true, interpolate: false`, re-rendered per session:

  ```
  [SWITCHMAN:PROJECT-FOLDERS]
  Related project folders for this session (workspace "acme", main directory: /Users/me/code/acme). Treat them as one project: … Honour every access level as written: … you must not route around it (no shell redirect, no computer-use code into a read-only folder).
  - /Users/me/code/acme/web — read-only: read freely (read, grep, glob); file changes and commands run from inside it are denied.
  - /Users/me/code/acme/server — editable: read, edit and run commands freely.
  ```

  One line per folder with its level rule (`LEVEL_RULES`); a native folder adds "(added through DSH's own project dialog; managed there)". Capped at `MAX_FOLDER_LINES = 24` lines with a `(+N more — Settings > Projects)` closer (the `memoryInjectMax` precedent). Paths and titles are echoed into the prompt, so `safeText` replaces control characters with `?`. Renders `""` when the feature is off, the storage is not open, the session is hosted, or the project has no folders — zero bytes for everyone else.

Cache safety: the head never changes; a folder edit appends a new tail snapshot like a memory change (`host/tail-context.js:7-18`).

### 4.3 Grants and the tool guard (G3)

**Grants** — `host/project-folders/access.js`:

- Triggers: `agent/created`, `agent/pre-step`, `agent/disposed`, `session/event` (`workspace-root/change`), `domain/changed`, `store.onChange`.
- Owner: the unique workspace whose `sessionIds` contains the session id; no owner or two owners → no grant. Sub-agents inherit through the `header.parentSession` chain (depth ≤ 8) — `registerWritableRoot` is per `Session` object (`sandbox-policy/src/index.ts:264`), so a child, a fork or a resumed session is registered on its own `agent/created`.
- Skip a session with `workingDirectory.host(session)` set (non-local host): no grants, no guard.
- For each stored folder at `editable` (never a native one) that still resolves to the same physical directory (`inspectDirectory` re-run on every pass; a missing or swapped directory is skipped with a host warning): `sandboxPolicy.registerWritableRoot(session, path)`; dispose grants for folders that left the record, were lowered to `read-only`, or whose session was disposed.
- Grants are runtime-only by platform design, so removing a folder ends access at the next turn boundary at the latest — and the manager says so.
- **Reconcile loop**: requests are counted; a pass repeats until a whole pass saw no new request, and a finishing pass *awaits* the repeat it starts, so no caller's promise resolves on a pass that predates its mutation.
- Native regime: **no switchman grants** — DSH's `session-environment` follows the environment (`packages/session/session-environment/src/follow.ts:22`, 0.4.0-alpha.2). The awareness layer still renders.

**Guard** — the binary sandbox has no read restriction and cannot express a read-only folder, so `read-only` is enforced at `tools/pre-execute` (the `editable` row is exactly what the sandbox grant already gives; the guard adds nothing to it):

| Level | File tools (`edit`, `write`, `str_replace_editor`, `ssh_download`, every `apply_patch` target incl. `Move to`) | Process cwd (`bash` `workdir`, `terminal_open` `cwd`; an omitted one is the session cwd) |
|---|---|---|
| `read-only` | denied | denied |
| `editable` | allowed (sandbox grant) | allowed |

- Targets are matched **physically** and the spelling is never normalized first: `targetOf` keeps the argument as written (an absolute path verbatim, otherwise `<cwd>/<value>`), `physicalPath` then resolves it component by component — `realpath` per existing component, a `..` pops the *resolved* prefix and is never handed to `realpath` (Node's JS `realpath` treats it lexically) — and re-appends the missing tail. A symlink inside an editable folder therefore cannot lead into a read-only one, neither through the link nor through a `..` after it (review round 1, High); `isInsideFolder` case-folds on macOS/Windows.
- Denial reasons carry the `[SWITCHMAN:PROJECT-FOLDERS]` prefix and name the level and the way out (ask the user to raise it on the chip or in Settings › Projects).
- The guard fails open on an internal error (it is a convenience layer, the sandbox is the boundary) and stands down when the feature is off or the storage is not open. Only the built-in write and process tools are inspected — an unknown MCP or plugin tool is outside the guard (documented in the README). A session claimed by several workspaces (ambiguous owner) gets every claimant's folder at `read-only` and no grant.
- Known limits, documented in the README and accepted by the user on 2026-12-26: shell text is not inspected (a `cd <folder> && …` inside a command, a redirect or `tee` into a read-only folder), `cua_run_code` filesystem access, Windows process confinement ignoring grants, unknown MCP or plugin tools. The denial copy, the level rules and the doctrine line state the limit instead of promising more.

### 4.4 Routes and the folder picker (G5, security-relevant)

Eight memory routes already exist under `/api/dsh-switchman/memory`; the project routes follow the house contract — `kind: "exact"`, `auth: "required"`, the `isAllowed` fence (loopback or paired device) reused from `host/routes.js`, JSON only, CAS on `updated`: the `expected` stamp is **required** on every mutation (missing or empty → 400 `INVALID_INPUT` — a client that never read the record may not overwrite it; review round 1). Pick tickets are issued and redeemed for one workspace (`TicketBook.issue(path, identity, workspaceId)`). **Every mutation additionally requires the loopback request** (`isLoopbackRequest`): a paired phone may look, only the desktop may widen a sandbox.

| Method / path | Input | Effect |
|---|---|---|
| `GET /api/dsh-switchman/projects` | — | every DSH workspace with `{ workspace: { id, title }, mainPath, folders: [{ path, level, native? }], updated }` |
| `GET /api/dsh-switchman/projects/session?sessionId=` | — | the session's project, or `{ project: null }` (no owner, hosted, off) |
| `POST /api/dsh-switchman/projects/pick` | `{ workspaceId }` (blank → 400 `INVALID_INPUT`, unknown → 404; both checked before the dialog opens) | opens the **host-side** native `directoryPicker`; `{ path, ticket }` with the ticket bound to that workspace, or `{ path: null, ticket: null }` when cancelled |
| `POST /api/dsh-switchman/projects/folders` | `{ workspaceId, ticket, expected }` | add the picked folder at `read-only`; the CAS is checked **before** the ticket is redeemed; a ticket of another workspace → 400 `TICKET_INVALID`; a path equal to or overlapping a DSH-native resource → 400 `INVALID_PATH` |
| `PUT /api/dsh-switchman/projects/folders` | `{ workspaceId, path, level, expected }` | set the level; a path the record does not govern (DSH-native) → 400 `INVALID_PATH` |
| `DELETE /api/dsh-switchman/projects/folders?workspaceId&path&expected` | — | remove the folder |

The folder is never typed: the host opens the picker itself and issues a **ticket** (`TicketBook`: one-time, 15 min, at most 64 live, bound to the realpath and the `lstat` dev/ino of what was picked); the add route re-inspects the path and redeems the ticket, so a path that was swapped between pick and add is refused. There is no typed-path fallback. The route trusts the loopback fence for *who* calls and the filesystem for *what* is granted.

### 4.5 UI (G5)

Two entry points on official surfaces, one panel.

1. **Settings › Projects** (new 12th tab, id `projects`, after Memory). The `projectFoldersEnabled` row (saved through the page-level save bar, like the memory rows), then one card per DSH workspace: title, main path (`projectFolderMain`), one row per folder — path, a level select (`read-only` / `editable`; a DSH-native folder shows a native label instead), a remove button; **Add folder** opens the native picker through the pick route. A DSH-native folder shows "managed by DSH" (`projectFolderNative`) without controls. Every write carries the card's `updated`; a 409 shows `projectFoldersConflict` and reloads. Busy keys are namespaced (`add:<workspaceId>`, `row:<workspaceId>:<path>`). The tab uses `aria-pressed` buttons inside `role="group"` and never `role="tab"` inside the panel (the render kit counts tabs — `AGENTS.md` "Manager UI conventions").
2. **Session header** — a chip in `conversation.session.header.actions` (`id: 'dsh-switchman-projects'`, order -10), rendered only while the session's project has folders: text `Project folders · N`, title listing the main directory and every folder with its level. Clicking it requests the Projects tab (`requestPanelTab`, an external store the settings page subscribes to) and opens switchman's panel through `ctx.layout.selectPanel` — the client plugin injects `layout` for that call.

Not shipped (v0.3): the session context-menu item (the chip and the tab cover it), the regime badge, any "Set as primary" control. Deliberately **not** done: intercepting the project row's ⋯ button. It couples to `[data-row-key^="workspace:"]` and `[class*="rowActions"]`, breaks on a client refactor, and collides with `dsh-session-menu` when both are installed. On 0.4 the native ⋯ menu already opens DSH's own editor, which makes the interception pointless anyway.

Every new string lands in all 11 dictionaries; `EXPECTED_TABS` becomes 12 with `READY_TEXT.projects`; `projectFoldersEnabled` joins `ALL_FIELDS`, `BOOLEAN_FIELDS` and the page-level save bar.

### 4.6 Sub-agents (G3)

Shipped with the first phase, not deferred: a child session is not in the workspace ledger, so `ownerOf` follows `header.parentSession` (depth ≤ 8, exactly-one-owner rule) to the owning workspace, and `agent/created` / `agent/pre-step` register the grants on the child's own `Session` object. A fork or a resumed session is a new `Session` and is re-registered the same way; the 0.4 behaviour of forks is to be verified at runtime (§7 Q5).

## 5. Data Sources

1. **[Decided — confirmed]** Folder list: legacy → switchman table keyed by `workspaceId`; native → `environments.get(workspace.defaultEnvironmentId).resources` (0.4) merged as `level: "editable", native: true`. One resolver in `host/project-folders/access.js`.
2. **[Retired in v0.2]** Primary: the workspace's own directory is the main folder by definition; there is no order to keep and no switch.
3. **[Decided — confirmed]** Path spelling: `fs.realpath` at add time, stored verbatim (`isCanonicalPath`: absolute, no dot segment, no trailing separator, not the fs root); a stored path is compared by identity (`lstat` dev/ino) before a grant is re-applied; `inspectDirectory` refuses symlinks and non-realpaths.
4. **[Decided — confirmed]** Session → project: the unique workspace whose `sessionIds` contains the session id (never the header cwd, which can be a worktree or a stale folder); sub-agents follow the `header.parentSession` chain (depth ≤ 8, exactly-one-owner rule).
5. **[Retired in v0.2]** Role label. Replaced by the level enum (`FOLDER_LEVELS`).
6. **[Decided — confirmed]** CAS stamp: a monotonic `updated` stamp per record (`nextStamp`, the memory store's rule) with a per-workspace promise mutex in `mutate`; routes take `expected.updated` → 409 `CONFLICT`, and a missing stamp is 400 `INVALID_INPUT`. The add route checks the CAS **before** the one-time pick ticket is redeemed, so a conflict does not burn the ticket.

## 6. Impact and Risks

| Risk | Why it matters | Mitigation |
|---|---|---|
| Sandbox widening | turns a one-folder write boundary into N folders | a new folder starts at `read-only` (no grant); the level menu is an explicit user action; grants are runtime-only, re-applied per reconcile and dropped with the folder |
| Guard bypass | the binary sandbox has no read restriction, so `read-only` lives in the guard | deny `edit` / `write` / `apply_patch` under the folder and a process cwd inside it; patch text is read the way DSH's parser reads it (split on `\r?\n`, headers trimmed, an unknown column-0 `***` directive denied, the argument read as `input` or `patch`); arguments that cannot be read deny a writing tool; known limits (shell text, `cua_run_code`) are documented; sessions with a host-pinned working directory are left untouched |
| Wrong project gets a grant | a session accounted by two workspaces | `ownerOf` requires exactly one owner; otherwise no grant |
| Symlink / moved folder | sandbox refuses symlinked roots; a symlink inside an editable folder could lead into a read-only one | physical-path rule at add time; a ticket is bound to realpath + dev/ino; unavailable folders are skipped for grants; the guard matches targets physically (realpath of the deepest existing ancestor) |
| Stale reconcile | a request while a pass runs could resolve on the stale one | requests are counted, a pass repeats until it saw no new request, and a finishing pass awaits the repeat it starts |
| Remote-host sessions | local paths are meaningless there | `workingDirectory.host(session)` defined → no grants, no guard |
| Prompt-cache cost | a head section per session | the head section is static zero-byte text; the list rides in the tail (`MAX_FOLDER_LINES = 24`); edits are sanctioned invalidations |
| Settings parity | a field missing from a dictionary or `BOOLEAN_FIELDS` fails the build | `settings-fields-parity`, `ladder-config`, `settings-interaction` extended; 12th tab pinned in `render.cjs` |
| Zero-dependency invariant | no new runtime deps | `storageDomain`, `sandboxPolicy`, `workingDirectory`, `directoryPicker` are read through `ctx.get`; no `peerDependencies` change |

## 7. Open Questions

1. **[Decided — confirmed]** Ship order: one phase — store + routes + grants/guard + awareness + Projects tab + chip + knob. Primary switch, native migration, a group-level memory tier and the `dsh-session-menu` import are out of scope (v0.2 decisions D-E, scope).
2. **[Decided — confirmed]** Header chip: shipped (`conversation.session.header.actions`, `id: 'dsh-switchman-projects'`, order -10); the client plugin injects `layout` to open the panel.
3. **[Decided — confirmed]** Ticket binding: the host opens the picker and issues the ticket itself, so the v0.1 peer-binding concern (client picker, no `invocation.peer` on an HTTP route) is moot; loopback fence + physical re-validation; no typed-path fallback. Revisit only if the profile is exposed beyond loopback.
4. **[Pending]** Second knob `projectFoldersAwareness` (keep grants, drop the prompt block). Lean: not until a user asks.
5. **[Partly closed — runtime 2026-12-27]** Observed live on the installed `dsh-v0.3.0-rc.5` after a host restart, with one related folder set to `read-only`: the level persisted in `~/.dsh/storages/switchman_project_folders.json` (keyed by workspace id) and was rendered in the tail context; the `tools/pre-execute` guard denied `bash` with `workdir` inside the folder, `write`, and `apply_patch` with a leading-space header — each with the `[SWITCHMAN:PROJECT-FOLDERS]` marker — while `read` inside it passed, so the `exec.agent` identity resolves for the root agent; `bash` with `workdir` in an `editable` folder passes the same pipeline. Platform fact learned: the storage domain is an in-memory cache with no file watcher — an out-of-band edit of the JSON file is not picked up and does not fire `domain/changed`, so a level reaches the store only through its routes, and the store's own `onChange` is what drives the reconcile. Still pending: the 0.4 `resources[].kind === "dir"` shape and fork re-registration on 0.4 (no 0.4 install at hand), and sub-agent inheritance through `header.parentSession` live. Not exercised by design: `cd <folder> && …` command text, the accepted limit in the README's known-limits section.

## 8. Landing Overview

```
apply(ctx, config)                                   // index.js
  └─ applyProjectFolders(ctx, config)                // NEW  head 10530 + tail 344, store resolver, grants, guard, routes
```

| File | Change |
|---|---|
| `host/project-folders/model.js` | new — `FOLDER_LEVELS`, `DEFAULT_FOLDER_LEVEL`, `ProjectFolderError`, `isCanonicalPath`, `normalizeFolders` |
| `host/project-folders/store.js` | new — domain `switchman_project_folders` v1, table `projects`, per-workspace mutex, monotonic `updated`, `TicketBook` (one-time, realpath + dev/ino, 15 min, 64), `inspectDirectory` |
| `host/project-folders/access.js` | new — `ownerOf` / `projectOf` / `reconcileAll` on `agent/created`, `agent/pre-step`, `agent/disposed`, `session/event`, `domain/changed`, `store.onChange`; the `tools/pre-execute` guard (fails open on internal error); sub-agent inheritance |
| `host/project-folders/routes.js` | new — `GET projects`, `GET projects/session`, `POST projects/pick`, `POST/PUT/DELETE projects/folders`; mutations loopback-only, CAS on `updated` |
| `host/config.js` | `projectFoldersEnabled: z.boolean().default(true).volatile()` |
| `host/routes.js` | field in `BOOLEAN_FIELDS`; `isLoopbackRequest` exported |
| `index.js` | `applyProjectFolders` after `applyEditFeedback`; inject unchanged (services via `ctx.get`) |
| `client.js` | `ProjectsPanel`, `ProjectFoldersChip`, `requestPanelTab` store, 12th tab, 21 keys × 11 dictionaries, `ALL_FIELDS`, inject `layout` |
| `docs/render-kit/render.cjs`, `mock.js` | `EXPECTED_TABS = 12`, `READY_TEXT.projects`, mock endpoints |
| `scripts/test/project-folders.test.mjs` + parity pins | 34 tests (real temp directories, physical matching incl. symlink + `..`, nesting, the reconcile loop, the round-1 hardening: required stamp, workspace-bound ticket, native overlap); `settings-interaction` twelve tabs; `ladder-config` full payload |
| `README*.md`, `CHANGELOG.md` | bilingual feature entry (1.18.0) |

## Appendix A — Quick Reference

| Content | Location |
|---|---|
| 0.3.x `Workspace` (one `path`) | `dsh-v0.3.0-rc.5` `packages/workspace/workspace/src/types.ts:69-113` |
| 0.3.x registry, `create` | `dsh-v0.3.0-rc.5` `…/workspace/src/index.ts:254-255`, `:341` |
| 0.4 `Environment`, `setResources` | `0.4.0-alpha.2` `…/workspace/src/types.ts:48-64`, `:71-127`; `src/environments.ts:146-190` |
| 0.4 native editor + remote | `packages/client/ui-workspace/src/client/EditProjectDialog.tsx`; `packages/api/workspace-controller/src/commands.ts:101`, `:112` |
| Sandbox boundary, grants | `dsh-v0.3.0-rc.5` `packages/sandbox/sandbox-policy/src/index.ts:224`, `:264`, `:180-190` |
| Remote-host marker | `dsh-v0.3.0-rc.5` `packages/session/working-directory/src/types.ts` |
| session-menu host pattern | `~/.dsh/profiles/web/node_modules/dsh-session-menu/index.js:606-622`, `:656-690`, `:744-748`, `:793-795`, `:994-1022` |
| session-menu UI, interception | `…/dsh-session-menu/client.js:1513-1530`, `:1981-1990`, `:2106-2218`, `:2761`, `:2846-2896` |
| Tail-context helper | `host/tail-context.js:68` |
| Memory recall precedent | `host/memory/recall.js:19-21`, `:80-90` |
| Config field pattern | `host/config.js:408` |
| Route fence and auth | `host/routes.js:175`, `:222`, `:368`, `:747-759` |
| Render-kit tab pin | `docs/render-kit/render.cjs:183` |

## Amendments after the third review (2026-12-27)

- **Effective working directory** (§4.3, replaces "an omitted cwd means the session cwd"): a relative target is placed where DSH's working-directory service places it — `workingDirectory.ensure(exec.agent)` when the service is available, else `session.header.cwd`; when neither yields a directory the call is **denied** (`the working directory is unknown`), never resolved against the host's own cwd. Installed tool-fs resolves relative paths the same way (`session-cwd.ts`), and the header may be absent or stale.
- **Physical path** (§4.3): `physicalPath` resolves component by component and, when a component does not exist, reads it as a symlink (`readlinkSync`, at most 40 hops) before falling back to lexical treatment — a dangling link followed by a creating write (`write`, Add File, the editor's create) is judged where the file will land.
- **Parent chain**: the owner is looked up through the session itself plus eight `parentSession` hops (inclusive).
- **Tool table**: `str_replace_editor` (`path`) joins the write tools; `pwsh` joins the process tools with `bash`.
- **Text hygiene**: the awareness line strips C1 controls, zero-width and variation characters, BOM and Unicode tags; folds `–`/`—` in user text so a folder path cannot spell a level; never cuts inside a surrogate pair; and escapes a quote in the quoted workspace title.
