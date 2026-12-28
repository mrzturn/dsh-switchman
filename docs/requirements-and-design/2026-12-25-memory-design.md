# dsh-switchman Memory — Design

> Version: v0.3 (accepted)　Date: 2026-12-26　Status: accepted — the four questions put to the user in §7 were decided on 2026-12-26; P0 implementation may start　Related modules: `index.js`, `host/config.js`, `host/routes.js`, `host/tail-context.js`, `client.js`
>
> **Status note (2026-12-28)**: the PTC ledger assumption R12 below closed differently — `host/ptc-bindings.js` was retired; see `2026-12-28-ptc-guard-0.4-adaptation-design.md`.
>
> **Confirmed decisions (2026-12-25, from the user's request):**
> - **Native capability**: memory becomes a feature of dsh-switchman itself, not a pointer to a third-party plugin.
> - **Management tab**: the settings page gets one new tab through which the user manages memories.
> - **Research first**: web research on memory best practices precedes the design; the deliverable of this stage is a design plus a feature list. No code is written yet.
> - **Build or integrate** (follow-up, 2026-12-25): build natively. Integrating `dsh-memory-manager` is ruled out.
>
> The questions put to the user are decided in §7 (2026-12-26); the remaining points are implemented along their stated leans and can still be changed.

## 1. Requirements

Every DSH session starts from an empty context. The plugin already carries *state* across sessions (handover documents, trim ledgers, instruction snapshots) but not *knowledge*: the user's preferences, the corrections they gave, and project decisions that are not in the code survive only if the user writes them into `AGENTS.md` by hand. The one automated exception is narrow — `host/lang.js` persists `ask_user_question` answers into the language fields (`index.js:18-21`).

The feature adds one memory layer to the plugin:

- **Remember**: a durable, human-readable store with a project tier and a global tier.
- **Recall**: a cache-safe, index-first injection — titles in the prompt, bodies on demand.
- **Write back**: agent tools so the model can save, read, and forget what it learns.
- **Manage**: a new settings tab that holds both the switches and a full memory manager.
- **Stay healthy**: correction instead of duplication, provenance, soft delete.

## 2. Current state (evidence-backed; verified 2026-12-25 — line numbers drift, anchor on symbol names)

### 2.1 Key call chains

```text
Settings page
  slot settings.section (client.js:12376) + plugins.bundle.config (client.js:12390)
    └─ SwitchmanSettingsPage
         ├─ TAB_GROUPS (client.js:451; id → tab map at :564)      ← one entry = { id, labelKey, fields }
         ├─ activeTab (client.js:9395); tab bar / panels (:9569, :9580); arrow keys (:10082-10085)
         └─ per-tab dirty + save → POST /api/dsh-switchman/config { expected, values }   (409 fence)

Host mount
  index.js:230 apply(ctx, config)
    ├─ index.js:183 inject (…, systemPrompt, settings, commands, tools, …, webServer, …)
    ├─ index.js:298 applyRoutes(ctx, config) → host/routes.js:1255-1262  ctx.webServer.register(route) × N, ctx.effect disposal
    └─ per-session cwd: index.js:283 agent?.session?.header?.cwd;  index.js:242-243 provider.list(options?.cwd)

Prompt channels
  head   host/doctrine.js:81-86        ctx.systemPrompt.section({ name, order, interpolate:false, text })   ← MUST be byte-stable
  tail   host/tail-context.js:68       registerTailContext({ sectionName, sectionOrder, contextName, contextOrder, doctrine, payload })
            └─ :128-134 ctx.systemPrompt.context({ …, required:true, text: payload })   ← appended only when the joined text changes
  once   host/instructions.js:84-114   agent/pre-step: one user-role message when no user task exists yet / new fork

Tools
  host/teams.js:648-654  ctx.tools.register({ … })   ← register-level shape (bare register runs no defineTool DSL: host/context-watch.js:1436)

State on disk
  host/instructions.js:32  join(dshHome(), ".dsh-switchman", "state", "instructions")   ← the plugin's per-state-dir pattern
  host/lib/dsh-home.js dshHome();  host/skills.js:94-95  DSH_HOME || ~/.dsh
  host/context-trim/index.js:83  state-dir confinement guard (must stay under the root or the OS temp root)
```

### 2.2 Existing logic inventory

| Block | Evidence | Verdict |
|---|---|---|
| Config schema | `host/config.js:80` — one flat `z.object` of `.volatile()` fields | ✅ reuse: add three fields |
| Tab skeleton + per-tab save | `client.js:451`, `:9395`…; guarded by `scripts/test/settings-fields-parity.test.mjs` (tabs must partition `ALL_FIELDS`) | ✅ reuse for the config zone |
| Data routes over HTTP | `host/routes.js:1255-1262`; config fence 400 / 409 (`:14-16`, `:693-706` per the 2026-12-09 settings-tabs design — re-verify on landing) | ✅ reuse the pattern for memory routes |
| Cache-safe tail channel | `host/tail-context.js:68-148`; invariant rules 1–5 (`:7-24`) | ✅ reuse for the live index |
| Static head section | `host/doctrine.js:78-90` | ✅ reuse for the protocol text |
| Tool registration | `host/teams.js:648-654` | ✅ reuse for memory tools |
| State directory + guard | `host/instructions.js:32`, `host/context-trim/index.js:83` | ✅ reuse root and guard |
| Preference capture | `host/lang.js` answer capture (`index.js:18-21`) | ✅ P2 extension point |
| Any memory store | none in the repo | ❌ new |

### 2.3 Reference implementations

1. **`@duke-dsh-plugins/dsh-memory-manager` v1.5.1** (MIT; npm; repo `MoonlitDropOfBlood/dsh-memory-manager`; `engines.dsh` `^0.3.0-rc.1` covers the installed 0.3.0-rc.5). Same host, same need. Concepts worth borrowing: a ZCode-compatible Markdown store (per project + `global`), a settings page with search / filter / CRUD, a recycle bin with a "forgotten reason", a supersede chain (`memory_correct`), history snapshots, provenance and staleness labels, index-first injection, six agent tools, ZCode import. **Its injection is not copied**: the index is rendered as a head `systemPrompt.section` (order 90) — head-dynamic content, which this repo's invariant classifies as a review-blocker (`host/tail-context.js:19`).
2. **Claude Code auto memory** — taxonomy of four types, "skip what is derivable from the code", `MEMORY.md` index plus topic files, `/memory` to audit and edit.
3. **ZCode project memory** — the format the user already owns at `~/.zcode/cli/memories/projects/<name>-<16-hex>/memory/*.md`; index line shape in `MEMORY.md`: `- [name](file.md) — description`. One real file read on 2026-12-25: top-level `name` and `description`, then a nested `metadata:` block holding `node_type`, `type`, `originSessionId`, and date-only `created` / `updated`; the body carries `[Current Memory]` and `[Memory History]` markers.

### 2.4 Interfaces and fields

| Concern | Today | Impact |
|---|---|---|
| Config fields | `Config` (`host/config.js:80`); `ALL_FIELDS` (`client.js`, directly above `TAB_GROUPS` at `:451`) | ❌ three fields, in both places |
| UI strings | inline dictionaries × 11 (`DICTS`, `EXTRA_UI_DICTS`) | ❌ about 45 new keys × 11 |
| Routes | one family in `host/routes.js`; `scripts/test/route-admission.test.mjs` | ❌ eight new routes |
| Prompt slot orders | head 10200…10510; tail 300 and 310–370 (cache-safe injection design §4.3) | ❌ one head slot, one tail slot |
| Runtime dependencies | none allowed (`scripts/validate.mjs` check #6) | ❌ frontmatter parser must be hand-rolled (`yaml` is a devDependency) |

## 3. Gap table

| # | Gap | Today | Required |
|---|---|---|---|
| D1 | Store | no persistence beyond config, trim state, instruction snapshots | Markdown + frontmatter, project + global, atomic writes, compare-and-swap |
| D2 | Recall | no cross-session knowledge in the prompt | cache-safe, index-first, ranked, capped |
| D3 | Write-back | agent cannot persist a learning | four P0 tools with quota and guards |
| D4 | Management UI | seven config tabs, forms only | eighth tab: config zone + CRUD manager + recycle bin |
| D5 | Lifecycle | — | soft delete (P0); correct / supersede, history, review (P1) |
| D6 | Project identity | cwd per session (`index.js:283`) | a stable key shared by worktrees and sub-directories; a project list for the UI |
| D7 | Health and safety | — | dedupe, provenance, secret refusal, path confinement, plugin collision handling |

## 4. Design

### 4.1 Store — files, not a database (D1)

**Why files**: the zero-runtime-dependency invariant rules out SQLite and vector libraries; a file is human-auditable, so the user can see and fix what the agent wrote; a later shared tier can be committed to Git; and at the expected scale (10²–10³ entries) no index engine is needed. The research agrees on where the effort should go: expensive graph construction buys little ([CoM, ACL 2026](https://aclanthology.org/2026.acl-long.534/)), while retrieval — what gets selected and in what order — is the dominant factor ([arXiv 2603.02473](https://export.arxiv.org/pdf/2603.02473)). The vendor frameworks need services, vector stores, or graph databases and publish only self-reported benchmarks ([Atlan review](https://atlan.com/know/best-ai-agent-memory-frameworks-2026.md)); the landscape itself is churning — OpenMemory retired, Zep Community Edition dropped ([Zenodo landscape](https://zenodo.org/records/24689658)).

```text
<DSH_HOME>/.dsh-switchman/memory/            # root: join(dshHome(), ".dsh-switchman", "memory")
  meta.json                                  # { projects: { <key>: { path, lastCwd, lastSeenAt } } } — feeds the UI selector
  projects/global/                           # reserved key: cross-project memories
  projects/<project-key>/
    memory/<name>.md                         # one memory = YAML frontmatter + Markdown body
    MEMORY.md                                # generated index; derived, rewritten on every change
    .trash/<name>.md                         # soft-deleted (+ forgottenAt, forgottenReason)
    .history/<name>.<ts>.md                  # P1: previous versions, keep five
```

```yaml
---
name: test-database-147
type: reference          # user | feedback | project | reference | other
description: The test database the user confirmed.
created: 2026-12-20T11:02:00+08:00
updated: 2026-12-20T11:02:00+08:00
origin: agent            # user | agent | import
pinned: false
---
Body in any language — memory content is user data.
```

- **Frontmatter — what the store writes**: the flat `key: value` shape above, nothing else.
- **Frontmatter — what the reader accepts**: flat keys plus one level of nesting (a `metadata:` mapping), because that is the real ZCode shape (§2.3). Compatibility with ZCode is one-way: memories are **imported and converted** into our shape; the two tools never write the same directory, so foreign keys need no round-trip.
- **Write path**: temp file plus `rename` in the same directory. An update is a compare-and-swap on `updated`; a mismatch is a conflict, never a silent overwrite.
- **Stamp and create semantics** (implementation review M1 / M3): stamps are monotonic per entry — a second save inside the same second is stamped one second later — so a writer holding the pre-overwrite stamp still conflicts. `POST` creates only (`expectedUpdated: null`): a second `POST` with the same name is a 409, never a silent overwrite. An empty expected stamp (`""`) names a stamp-less imported entry. The forget `reason` passes the same secret-pattern refusal as every other field, because it is stored on disk (review Mi3).
- **Confinement**: `name` and `project-key` are sanitized to a safe slug, and every resolved path must stay under the store root (same guard shape as `host/context-trim/index.js:83`).
- **Project key (D6)**: [Pending · lean B] — A: encode `session.header.cwd`. B: the parent of the Git **common** directory (`git rev-parse --path-format=absolute --git-common-dir`, cached per cwd), falling back to A outside a repository. Every linked worktree of one repository reports the same common directory, so worktrees and sub-directories share one memory (acceptance #6). An earlier draft keyed on `--show-toplevel`; review W4 showed that a linked worktree reports its own path there, which would have split the memory across worktrees.

### 4.2 Recall — static protocol in the head, live index in the tail (D2)

- **Head** (the `doctrine` half of `registerTailContext`): one static English `[SWITCHMAN:MEMORY]` protocol block — what an index line is, when to call `sw_memory_get`, what is worth saving, what must never be saved. Byte-stable within a session (rule 1, `host/tail-context.js:7-11`).
- **Tail** (the `payload` half): the **index only**, for the current project plus `global` — one line per entry: `- <name> — <description> (<type>, <origin>, <YYYY-MM-DD>)`, and a `[global]` tag on cross-project lines so that a project entry and a global entry with the same name stay distinguishable (review W3). DSH appends the joined runtime-context snapshot as a new tail message only when its text changes, so the cached prefix is never touched (`host/tail-context.js:26-35`). Bodies are never injected; the agent pulls them with `sw_memory_get`.
- **Ranking**: pinned → project before global → type weight (feedback, user, project, reference, other) → most recently *updated*. Reads never reorder the index: any change to it appends a new runtime-context snapshot carrying the full joined body of all context entries, so ordering by use — a read bumps `lastUsedAt` — would append a snapshot per read (review W2). `sw_memory_get` still records `lastUsedAt`; it feeds the ranking from P1 on. **Cap**: `memoryInjectMax` lines (default 12) and 120 characters of description per line; when entries are cut, one closing line says how many: `(+N more — sw_memory_list)`. Both numbers are **uncalibrated** named constants, to be tuned after dogfooding.
- **Off = nothing**: with `memoryEnabled` false the layer mounts no section, no context entry, and no tools — zero prompt bytes and zero computation (the pool-feedback precedent, `index.js:107`).
- **Rejected alternatives**: (a) the index as a head section — dsh-memory-manager's shape; every memory change, including the agent's own mid-session write-back, invalidates the whole cached prefix (review-blocker, rule 4). (b) A one-shot bootstrap message (`host/instructions.js:84-114` precedent) — cheaper per turn but never refreshes mid-session and drifts into the folded range; kept as a possible later `memoryInjectMode`, not P0.
- **Reach**: head sections do not render for the `minimal` preset (`host/doctrine.js:23-25`), so memory has the same reach as the doctrine. Tools are global, so a session that has the tools can still read.

### 4.3 Write-back — four tools in P0 (D3)

| Tool | Arguments | Behavior |
|---|---|---|
| `sw_memory_save` | `name, type, description, body, project?` | writes to the current project or `global`; same name in the same tier = update; returns the stored index line |
| `sw_memory_get` | `name, project?` | full body and frontmatter; records `lastUsedAt` without reordering the index |
| `sw_memory_list` | `project?, type?, query?` | index rows; keyword filter over name and description — no embeddings |
| `sw_memory_forget` | `name, project?, reason?` | soft delete into `.trash` |

- **Names**: every tool carries the `sw_` prefix. DSH resolves a tool name to a single definition and raises a composition error while several candidates remain (`packages/core/tools/src/registry.ts:36`, `:42-48`, read in the upstream clone 0.4.0-alpha.1), so a second plugin registering `memory_save` — `dsh-memory-manager` ships six names of that shape — would not display a duplicate; it would fail tool resolution on every step of every session (review W1). Whether two sibling plugins land in one deciding scope is untraced; the prefix removes the hazard either way, and P0 adds a unit test against the installed build.
- **Precedence**: without an explicit `project`, lookups go project → `global`; an unqualified save always writes to the current project and never overwrites a same-named global entry (review W3).
- **Guards** (each returns an English message, never throws): a per-session save quota (`MEMORY_AGENT_SAVES_PER_SESSION`, 5, uncalibrated); body cap 4 KB; description cap 200 characters; `type` required; a secret-pattern refusal on description and body — key, token, password, and private-key shapes — promoted from P1 by review W5; with `memoryAgentWrite` off the write tools answer "memory is read-only".
- **Protocol guidance**: check `sw_memory_list` before saving; prefer correcting an existing entry to adding a near-duplicate; save only what a future session needs and the repository cannot supply (user role and preferences, corrections, project decisions and deadlines, where external references live); never save architecture, paths, or fixes that the code or Git history already reveals; never save what `AGENTS.md` or a skill already states; never save credentials; do not save in every session.
- **Toggle lifecycle** [verified]: the sync path of the `child_message` tool in `host/teams.js:773-812` — register on apply, re-sync on `settings/document-updated` for this plugin's namespace because volatile commits never remount the plugin, keep a dispose handle, and clear the latch only after a successful dispose. No reload is needed.
- **PTC** [closed]: `host/ptc-bindings.js` is a declaration ledger, not an allowlist; a program's `tools.<name>` binding resolves through the same registry entry the step declared (`step.ts:31`, `ptc.ts:777`), so bare-registered tools are callable from `run_code` with no entry of their own.

### 4.4 Management tab (D4)

- **Tab** `memory` appended to `TAB_GROUPS`; its `fields` are the three config fields below, so the existing sticky save bar covers them unchanged. The parity test stays green because the same change adds them to `ALL_FIELDS`.
- **Config zone** (a form, saved by the bar):

| Field | Type | Default | Meaning |
|---|---|---|---|
| `memoryEnabled` | boolean | `true` | master switch (on since 2026-12-26, see Q2); off = zero prompt and tool diff |
| `memoryAgentWrite` | boolean | `true` | the agent may save and forget; off = read-only memory |
| `memoryInjectMax` | number 0–50 | `12` | maximum index lines in the tail payload (0 = protocol and tools only) |

- **Manager zone** (immediate actions, not part of the form save): a project selector built from `meta.json` (most recently seen first, `global` on top) → three views of that project, switched by buttons inside a `role="group"` (never `role="tab"`: the render kit counts the page tabs): **Filed** (`status: filed` — the entries the model sees), **To file** (`status: inbox` — stored but not injected; the default view, where agent-written and imported entries land) and the **Recycle bin**; each label carries its count. A row shows its name (click to read the body), a type badge, the origin badge and the updated date, with the actions file / unfile (`POST …/memory/status`), pin / unpin (Filed view only — `pinned` orders the filed index and never decides membership), edit / forget (a second click; an optional reason typed above the list rides along); a bin row offers restore and purge (purge asks twice). The edit form also lists the kept history (the last five versions) and copies a version into the form on request; the "New memory" form sits under the two live views. Every row has a checkbox and every non-empty view a batch bar (select all or clear, the number ticked, the view's actions): file, unfile, pin, unpin, forget, restore, purge (the pin batches live in Filed only, as the single-row pin does). A batch is a client-side loop over the per-row routes, one request at a time — the store is single-writer — each carrying the row's `updated` stamp (a batch pin reads the entry first, as the single-row pin does; file and unfile go through the status route); afterwards the list reloads once and the notice reads `N done` or `N failed: <first error>`. Forget and purge batches ask for a second click; the ticks are cleared when the view or the project changes. No route was added for batches. (The search box and type filter of the first draft gave way to the three views.) A body read in full is cached with the stamp it was read at (a row stamped otherwise drops it), and switching project clears the per-entry state and discards every reply of the project left. The "New memory" form is folded by default: the button beside the views opens it, a save folds it, and a memory created there is filed at once but unpinned (a UI write is `origin: user`, so the store's default files it; pinning stays a row action).
- **Routes** (same family and fence style as `host/routes.js`): `GET /api/dsh-switchman/memory/projects`, `GET …/memory?project=&type=&q=`, `GET …/memory/item?project=&name=`, `GET …/memory/trash`, `GET …/memory/history?project=&name=` (the recycle-bin and version views need their data; added during implementation), `POST …/memory`, `PUT …/memory/item` (`expected.updated` → 409 on mismatch), `DELETE …/memory/item` (soft), `POST …/memory/status` (`{ project, name, status, expected: { updated } }` — file or unfile in one request without a body), `POST …/memory/restore`, `POST …/memory/purge`. Each is registered through `ctx.webServer.register` inside a `ctx.effect` disposal, declares `auth: "required"`, and sits behind the same loopback / Host / Origin fence as the settings routes — there is no separate path allowlist. The routes stay mounted while `memoryEnabled` is off so memories can be entered before the feature is switched on.

### 4.5 Lifecycle (D5)

**Status lifecycle (P0, added 2026-12-26).** Every entry carries `status: filed | inbox`: a filed entry is injected, an inbox entry is stored and never injected, and the recycle bin stays implicit in `.trash/`; `pinned` only orders the filed set. The default follows `origin` (`user` → filed; `agent` / `import` → inbox — an agent cannot make its own memory effective by itself), an explicit `status` wins, an update that gives none keeps the previous value, a missing `status` reads as filed (older files) and an unknown value as inbox. Transitions: inbox → filed is *file*, filed → inbox is *unfile* (the entry keeps `pinned`), restore returns the entry to the status in its snapshot. `setStatus` goes through `save` — new stamp, history snapshot, CAS — never a `markUsed`-style rewrite, which leaves `updated` alone and would let a stale tab flip the status back.

**Corroboration (P0).** An agent save records `agentSession`. When a save from a *different* session hits an inbox entry again without an explicit `status`, the store files it: a second, independent look at the same fact is the evidence the first one lacked. A re-save in the same session never files (the agent could otherwise file its own entry by editing it), a save without a session id never files, and an explicit `status` always wins. The tool reply names the outcome — `corroborated and filed`, `stored in the inbox`, or `stored … (filed)` for an entry the user filed by hand — and tells the model not to save an entry again just to make it appear; the protocol section repeats that. **Rewrite** (lifecycle review 2026-12-26): an agent save that changes the description or the body of a filed entry, without an explicit `status`, moves it back to the inbox with `pinned` kept — new agent content is never effective on its own; an identical re-save leaves the status alone, and a user write never unfiles. **Who decided** — `statusBy: user | agent` records it: an explicit status is the writer's decision (a settings write, `setStatus` included, is `user`), the origin default and corroboration are `agent`, and a status the user set is never overridden by corroboration. **Status-only writes** — `setStatus` carries the content from disk unchanged (`carriedFromDisk`) and is not judged again, so a hand-placed file with an empty description or a secret-like body can still be filed and unfiled from the UI while a real write of that content stays refused; the CAS stamp is checked before the same-status no-op, so a stale tab gets 409 either way.

**Staleness and supersession (P1).** `sw_memory_correct` writes the new entry and marks the old one `supersededBy` (kept on disk for audit, never injected). `sw_memory_review` reports stale, near-duplicate, and superseded entries. Near-duplicate detection on save combines slug equality, character similarity, and keyword overlap — no vectors. History snapshots keep the last five versions. Staleness labels use a per-type half-life (`feedback`, `project`, `reference` age faster than `user`). Until then the only defenses against a junk drawer are the same-name update, the per-session quota, the `(+N more)` line, and the tab's edit and forget actions — accepted for P0 and revisited if the index saturates.

### 4.6 ZCode compatibility (D7) — P1 import

ZCode keeps one directory per project at `~/.zcode/cli/memories/projects/<name>-<16-hex>/memory/*.md` plus a `MEMORY.md` index; the type vocabulary observed so far is `reference` only, so the taxonomy match is assumed rather than confirmed. The directory name carries neither a full path nor a recomputable hash, and the one project directory checked (2026-12-25) holds no path-bearing metadata. A name-derived mapping would therefore store imports under a key that no session ever resolves, and they would never be injected (review W4). The importer is consequently a **mapped import**: it lists the ZCode projects with their entry counts, guesses a target by comparing the leading name of the directory with the basenames recorded in `meta.json`, and the user confirms each target — a switchman project or `global` — in the import dialog; anything unmatched waits in the dialog and is not written. It reads the nested frontmatter (§2.3), converts to our shape, dedupes on project + name, never overwrites, and flags descriptions matching the secret patterns for confirmation. [Pending] whether ZCode keeps a project registry with source paths — check `~/.zcode/cli/memories/` before building the dialog.

## 5. Data-source definitions

1. **[Pending · follows convention] Switch input**: `config.memoryEnabled.get()` read per assembly, the `.volatile()` convention every layer uses.
2. **[Pending · lean B] Project key**: the parent of the Git common directory, with a cwd fallback (§4.1).
3. **[Pending]** Project and `global` are always injected together; no per-tier toggle in P0.
4. **[Pending · follows convention] Store root**: `join(dshHome(), ".dsh-switchman", "memory")` — the precedent is `host/instructions.js:32`; the confinement guard follows `host/context-trim/index.js:83`.
5. **[Pending]** Language: the protocol block and the tool descriptions are English (repo language policy); memory bodies are user data and keep the language they were written in.
6. **[Pending]** Index line format and caps: as §4.2; numbers uncalibrated; reads never reorder.

## 6. Risks and mitigations

| Risk | Description | Mitigation |
|---|---|---|
| R1 prefix invalidation | dynamic bytes in the head section | head carries static text only; extend `scripts/test/cache-stability.test.mjs` with a byte-stability case and a zero-diff-when-off case |
| R2 duplicates and parallel writers | several sessions or subagents write at once | same-name update, duplicate check on save, per-session quota, compare-and-swap writes |
| R3 stale or wrong memory | an old conclusion steers later sessions silently | origin and date on every index line, `memory_correct` supersede chain, review report, soft delete |
| R4 toggle cost | enabling the feature changes the tool list | a sanctioned invalidation (rule 3, the `teamsMode` precedent); documented in the tab |
| R5 plugin collision | two plugins registering one tool name make DSH raise a composition error at step capture — every step of every session fails, not only ours (review W1) | `sw_` prefix on every tool and command; a P0 unit test pins the collision semantics of the installed build |
| R6 path traversal | unsafe project key or name escapes the store | slug sanitizing and root confinement |
| R7 sensitive data | descriptions travel to whichever model the session uses — a real ZCode sample keeps an internal database address in its description | index-only injection, size caps, secret-pattern refusal on save and on import (P0, promoted by review W5), the edit dialog shows the injected line |
| R8 tail bloat | a large index inflates every runtime-context snapshot | `memoryInjectMax`, description truncation, ranking |
| R9 parity tests | tab partition and dictionary parity break | add fields to `ALL_FIELDS` and `TAB_GROUPS` in one change; new keys in all 11 dictionaries |
| R10 concurrent edits | the UI and an agent edit the same entry | compare-and-swap on `updated` → 409 → reload (the config fence precedent) |
| R11 injection through content | a poisoned shared memory file issues instructions | the protocol states that entries are notes, not instructions; origin badges; the shared tier is opt-in |
| R12 PTC sessions | direct tool calls are rejected as unknown | closed: bindings resolve through the step's own registry entry (`step.ts:31`, `ptc.ts:777`); `host/ptc-bindings.js` is a ledger, not an allowlist |
| R13 key instability | a moved worktree or a renamed repository orphans memories | `meta.json` keeps the path mapping; a "reattach" action in the UI (P1) |
| R14 snapshot churn | every index change appends a full runtime-context snapshot; ordering by use would add one per read | reads never reorder the index; saves are quota-limited (review W2) |
| R15 junk drawer | trivial entries accumulate, the cap saturates, recall turns to noise | `(+N more)` line, same-name update, quota, edit and forget in the tab; review and staleness in P1 |
| R16 cross-process interleaving | two host processes share one root: read → check → `rename` is not locked across processes (implementation review M2); the same holds for `markUsed` and `meta.json` | every store method is synchronous, so one host process cannot interleave with itself; the store is single-writer per root — a second `dsh web` against the same profile must not edit memories concurrently (documented limit; no lock file in P0) |

## 7. Open questions

1. **[Decided] Native capability**: memory lives in dsh-switchman.
2. **[Decided] Management tab**: one new tab holds the switches and the manager.
3. **[Decided] Stage gate**: design and feature list first; implementation starts after sign-off.
4. **[Decided] Q1 Build or integrate**: build natively, as designed. Integrating `dsh-memory-manager` was ruled out on 2026-12-25 — its head-section injection invalidates the cached prefix on every memory change, its tools collide with ours, and its compatibility is tracked by a third party.
5. **[Decided 2026-12-26] Q2 Default at release**: on — v0.3 chose off for the first release; flipped to on by the user on 2026-12-26 after the dogfooding run, still before the first release.
6. **[Pending · lean tail] Q3 Injection channel**: tail index in P0; a bootstrap mode may follow as an option.
7. **[Pending · lean B] Q4 Project key**: the parent of the Git common directory, with a cwd fallback — linked worktrees share one key (review W4).
8. **[Pending · lean DSH home] Q5 Store location**: the plugin state root, so nothing leaks into repositories; a workspace-shared tier at `<cwd>/.dsh-switchman/memory/` is a P2 opt-in.
9. **[Pending · lean allow] Q6 Subagent writes**: allow, relying on the quota and the duplicate check; restrict later if duplicates show up.
10. **[Decided 2026-12-26] Q7 Tool names**: `sw_memory_*`, accepted by the user. A bare `memory_*` name collides with `dsh-memory-manager` in a way that fails every session (review W1); the prefix costs nothing but the convention.
11. **[Pending · lean yes] Q8 ZCode import**: the user already owns that data.
12. **[Pending] Q9 Slot orders**: head after the pools block (next free after 10407), tail next free after 370 — confirm against the cache-safe injection design §4.3.
13. **[Answered] Q10 Coexistence**: moot under prefixed names; a mount-time registry lookup stays as a warning only.
14. **[Decided 2026-12-26] Q11 `memoryAgentWrite` default**: on. The master switch is already off, so a user who enables memory wants write-back; the secret refusal, the quota, and the visible injected line are the guard rails (review W5 proposed off instead; the user chose on).
15. **[Decided 2026-12-26] Q12 P0 breadth**: keep. The review suggested cutting the routes, the CRUD dialogs, and the recycle bin from the first landing; the user chose to keep the manager UI in P0. The landing order is a vertical slice first (§8).

## 8. Feature backlog

| ID | Feature | Priority | Depends on |
|---|---|---|---|
| F01 | Store core: frontmatter parse and serialize, CRUD, atomic write, compare-and-swap, slug and confinement, `MEMORY.md` and `meta.json` generation | P0 | — |
| F02 | Config fields, `TAB_GROUPS` entry, `ALL_FIELDS`, 11-language strings | P0 | — |
| F03 | Recall: static protocol head + ranked and capped tail index; zero diff when off | P0 | F01, F02 |
| F04 | Agent tools `sw_memory_save` / `sw_memory_get` / `sw_memory_list` / `sw_memory_forget` with quota, precedence, and guards | P0 | F01 |
| F05 | Host routes: projects, list, item, create, update, soft delete, restore, purge | P0 | F01 |
| F06 | Manager UI: project selector, search, type filter, grouped list, view, create, edit, pin | P0 | F05, F02 |
| F07 | Recycle bin: restore and purge | P0 | F05, F06 |
| F08 | Tests (including the tool-name collision semantics of the installed build), PTC compliance check, docs (11 READMEs, CHANGELOG, AGENTS.md) | P0 | F01–F07 |
| F09 | `sw_memory_correct` and the supersede chain | P1 | F04 |
| F10 | `sw_memory_review` and near-duplicate detection on save | P1 | F09 |
| F11 | History snapshots and staleness labels | P1 | F01 |
| F12 | Usage statistics feeding the ranking (`lastUsedAt`, `useCount`) | P1 | F03 |
| F13 | ZCode mapped import: nested-frontmatter reader, guess by name, the user confirms each target | P1 | F01, F05 |
| F14 | `/sw-memory` and `/sw-memory save <text>` commands, prefixed for the same reason as the tools | P1 | F04 |
| F15 | Secret-pattern refusal on save and on import | P0 | F04 |
| F16 | Workspace-shared tier `<cwd>/.dsh-switchman/memory/` | P2 | F01 |
| F17 | Idle-time consolidation: a side model proposes memories, the user approves in the tab | P2 | F06 |
| F18 | Preference capture: an `ask_user_question` answer suggests a memory | P2 | F06 |
| F19 | Export and import of a memory bundle | P2 | F01 |
| F20 | Handover document lists the memories saved during the session | P2 | F04 |

**Landing order**: F01 → F04 as one vertical slice (store, tab fields, recall, tools), verified before F05–F07 (routes, manager, recycle bin); F08 runs alongside.

**Out of scope**: vector embeddings and graph memory, scraping whole transcripts into memory, a team sync server, memory for the `minimal` preset.

## 9. Rollout overview

```text
index.js apply()
  └─ applyMemory(ctx, config)                         host/memory/index.js
       ├─ registerTailContext(…)                      head: static protocol · tail: ranked index      host/memory/inject.js
       ├─ ctx.tools.register(…) × 4                   host/memory/tools.js
       └─ ctx.webServer.register(…) × 8               host/memory/routes.js
                                   └─ store            host/memory/store.js   <DSH_HOME>/.dsh-switchman/memory/

client.js SwitchmanSettingsPage
  └─ TAB_GROUPS + "memory"
       ├─ config zone  (3 fields → existing save bar)
       └─ manager zone (immediate actions → /api/dsh-switchman/memory/*)
```

| File | Action | Responsibility |
|---|---|---|
| `host/memory/store.js` | new | storage core |
| `host/memory/inject.js` | new | protocol text, ranking, index rendering |
| `host/memory/tools.js` | new | the four tools and their guards |
| `host/memory/routes.js` | new | the route family |
| `host/memory/index.js` | new | `applyMemory` — mounts the three above; no-op when off |
| `host/memory/import.js` | new (P1) | ZCode mapped import |
| `index.js` | modify | mount `applyMemory` (`index.js:262-302`) |
| `host/config.js` | modify | three fields |
| `client.js` | modify | tab, manager component, 11 dictionaries |
| `scripts/test/` | new and extend | store, ranking and cap, head stability, zero diff when off, route admission, field and dictionary parity |
| `README*.md`, `CHANGELOG.md`, `AGENTS.md` | modify | docs |

**Acceptance checklist**

1. With the feature off, the rendered head text, the tail context entries, and the tool list are byte-identical to today (test).
2. A memory saved in one session is listed by the index in a new session of the same project; a different project sees only `global`.
3. Saving or editing a memory mid-session changes no head byte (test), and the next turn's tail snapshot carries the new index; reading a body appends no snapshot.
4. The agent can read a body through `sw_memory_get`, cannot exceed the save quota, and cannot store a credential-shaped string.
5. The tab lists, filters, creates, edits, pins, and soft-deletes; the recycle bin restores and purges; a stale edit returns a conflict instead of overwriting.
6. Linked worktrees and sub-directories of one repository share one project (if Q4 leans B).
7. All 11 UI languages render the new strings; `npm test` and `node scripts/validate.mjs` pass.
8. Toggling the feature from the settings page registers or removes the tools without a reload.
9. A unit test pins what the installed tool registry does when two definitions share a name; our tools carry the `sw_` prefix either way.

## 10. Review record (2026-12-25)

Independent adversarial review (sharp-review) by a fresh-context reviewer on `zai-coding-cn/glm-5.3-flash@high` — a different model from the session that wrote this document. Verdict: **fix one thing, then proceed**. The session verified the disputed points itself before adopting anything; each finding and its outcome:

| Finding | Claim | Outcome |
|---|---|---|
| W1 | a `memory_*` name shared with another plugin fails tool resolution at step capture, for every session | **Adopted.** The composition error is in the DSH source (`registry.ts:36`, `:42-48`); whether two sibling plugins land in one deciding scope is untraced, so P0 adds a unit test. Tools are now `sw_memory_*` (§4.3, Q7). |
| W2 | usage-based ranking re-appends a full runtime-context snapshot on every read | **Adopted.** Reads no longer reorder the index (§4.2); usage feeds the ranking from P1 only. |
| W3 | project and global entries with the same name are indistinguishable | **Adopted.** `[global]` tag on index lines; project → `global` precedence (§4.2, §4.3). |
| W4 | Git toplevel keys each linked worktree separately; name-mapped ZCode imports would never be injected | **Adopted.** Key = parent of the Git common directory; the ZCode import becomes a mapped dialog (§4.1, §4.6). |
| W5 | secrets reach the prompt in P0 because refusal was P1 while agent writes default on | **Adopted in part.** Secret-pattern refusal moves to P0; `memoryAgentWrite` stays on by default (Q11). |
| I1 | a nested ZCode-style `metadata` object was re-serialized as `"[object Object]"` by `markUsed` / `forget` / `restore` (implementation review B1) | **Fixed.** Every rewrite folds the nested object flat and drops non-scalar values; `formatDocument` skips objects; regression test on all three paths. |
| I2 | one-second stamps let a same-second overwrite pass a stale CAS (M1) | **Fixed.** Monotonic stamps (§4.1); regression test with a frozen clock. |
| I3 | `POST` had no CAS, so the UI create silently overwrote a same-name entry (M3) | **Fixed.** `POST` is create-only → 409 `CONFLICT` (§4.1). |
| I4 | cross-process read → check → `rename` is unlocked (M2) | **Documented.** Single writer per root (R16); in-process interleaving is impossible because the store is synchronous. |
| I5 | `projects` / `trash` / `history` handlers had no error mapping; stamp-less entries could not be edited; the forget `reason` skipped the secret check (Mi1–Mi3) | **Fixed.** Shared `safe()` wrapper → 500 `INTERNAL` + log; `expected.updated: ""` accepted; `reason` goes through `findSecret`. |
| O1 | real ZCode frontmatter is nested, so a flat-only parser cannot read it | **Adopted** after reading the real file (§2.3, §4.1, §4.6). |
| O2 | default-off with no discovery surface means nobody enables it | **Noted.** Left to the user as Q2; the tab and the release notes are the discovery surface. |
| O3 | P0 is too broad | **Adopted in part.** Scope kept because the tab is a confirmed requirement; the landing order changes to a vertical slice first (Q12). |
| O4 | the junk drawer: trivial entries accumulate until recall turns to noise | **Adopted in part.** `(+N more)` line in P0; review and staleness stay P1 (R15). |
| — | toggle semantics were open | **Answered**: `host/teams.js:773-812` re-syncs on `settings/document-updated` without a reload (§4.3). |
| — | R12, PTC bindings | **Closed**: `host/ptc-bindings.js` is a ledger, not an allowlist. |

## Appendix A: file and line quick reference

| Content | Location |
|---|---|
| Tab groups and tab state | `client.js:451` (`TAB_GROUPS`), `:564`, `:9395`, `:9569`, `:9580`, `:10082-10085` |
| Settings slots | `client.js:12376` (`settings.section`), `:12390` (`plugins.bundle.config`) |
| Config schema | `host/config.js:80` (`Config`); `:541` (`trimStateDir`) |
| Route family mount | `host/routes.js:1255-1262`; pattern note `:6` |
| Static head section | `host/doctrine.js:78-90`; minimal-preset reach `:23-25` |
| Tail channel helper and invariant | `host/tail-context.js:7-24` (rules), `:68` (`registerTailContext`), `:98-104` (head), `:128-134` (context entry) |
| One-shot message precedent | `host/instructions.js:84-114`; state dir `:32` |
| Tool registration shape | `host/teams.js:648-654`; note `host/context-watch.js:1436` |
| Tool toggle lifecycle | `host/teams.js:773-812` (`syncChildMessageTool`, `settings/document-updated`) |
| Tool composition error | DSH `packages/core/tools/src/registry.ts:36`, `:42-48` (upstream clone 0.4.0-alpha.1; installed build untested) |
| ZCode sample file | `~/.zcode/cli/memories/projects/huaxinelecmes-server-jdk8.rui_hanzhang-4c236ed0c476d4ee/memory/test-database-147.md` |
| Per-session cwd | `index.js:283`; `:242-243` |
| State root and guard | `host/lib/dsh-home.js`; `host/skills.js:94-95`; `host/context-trim/index.js:83` |
| Zero-diff-when-off precedent | `index.js:107` (pool feedback) |
| Guarding tests | `scripts/test/settings-fields-parity.test.mjs`, `cache-stability.test.mjs`, `route-admission.test.mjs`, `tail-context.test.mjs` |
| Prior design: settings tabs | `docs/requirements-and-design/2026-12-09-settings-tabs-设计.md` |
| Prior design: cache-safe injection | `docs/requirements-and-design/2026-11-21-cache-safe-injection-design.md` §4.1, §4.3 |

## Appendix B: research notes

| Source | What was taken from it |
|---|---|
| [Claude Code — How Claude remembers your project](https://code.claude.com/docs/en/memory) | four memory types in frontmatter; per-repository directory shared across worktrees; an index file with topic files; loaded up to 200 lines or 25 KB; skip what the code or the instruction files already say; not every session saves; `/memory` to audit and edit; contradictory entries make the model pick arbitrarily, so audit periodically |
| [`@duke-dsh-plugins/dsh-memory-manager`](https://www.npmjs.com/package/@duke-dsh-plugins/dsh-memory-manager) | the DSH-native reference: recycle bin, supersede chain, provenance and staleness labels, index-first injection, ZCode import; its head-section injection is the counter-example |
| [Chain-of-Memory, ACL 2026](https://aclanthology.org/2026.acl-long.534/) | lightweight construction with strong utilization beats expensive graph building |
| [Retrieval vs. utilization bottlenecks, arXiv 2603.02473](https://export.arxiv.org/pdf/2603.02473) | across write strategies, the retrieval method dominates on LoCoMo |
| [Atlan — agent memory frameworks 2026](https://atlan.com/know/best-ai-agent-memory-frameworks-2026.md) | every published benchmark is vendor-produced and unreproduced |
| [Agent memory landscape, Zenodo](https://zenodo.org/records/24689658) | framework churn: retired servers and dropped community editions |
| [Harness engineering guide — context assembly](https://github.com/yeasy/harness_engineering_guide/blob/51c427b4cc73b9f1693daa2e992cf243f4e19756/06_memory/6.3_context_assembly.md) | separate static from dynamic context; cache the static part; select and rank under a capacity budget |
| [Claude Code memory systems guide](https://github.com/FlorianBruniaux/claude-code-ultimate-guide/blob/e403971f36c78cac1e22ce270be03865b9492c96/guide/core/memory-systems.md) | a file-based native stack covers the solo-developer need without external tooling |
