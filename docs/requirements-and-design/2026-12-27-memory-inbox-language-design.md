# Memory — Inbox Counts, Pending Alert, Entry Dot and Memory Language Design

> Version: v0.1　　Date: 2026-12-27　　Related modules: `host/memory/store.js`, `host/memory/routes.js`, `host/memory/recall.js`, `client.js` (MemoryManager, settings page, sidebar slot), `docs/render-kit/mock.js`
>
> **Decided (2026-12-27, user)**:
> - **Four asks, one change**: (1) every row of the memory manager's project picker shows its *to file* count; (2) while any project has entries waiting to be filed, the picker area carries a prominent alert with a one-click way to handle it; (3) the **Switchman** entry in the sidebar shows a red dot while the settings page has unsaved changes; (4) a **memory language** — a global default that a single project may override, and "not set" means the model decides.
> - **The language model is two-tier and closed**: the global tier is the Global row of the same picker; a project tier is `inherit` (default, the stored `""`), `auto` (the model decides, overriding an inherited global setting) or one code of a fixed whitelist; resolution is `project || global`; the value is never free text, so nothing user-typed reaches the prompt.
> - **Storage is `meta.json`, not a settings field**: `projects[key].memoryLanguage`, the global tier under the reserved key `projects.global`. No `host/config.js` field, so the settings-parity and ladder tests are untouched; the setting is a *preference*, not content — no CAS stamp, the last write wins.
> - **Injection stays in the tail context**: the resolved language is one line of `switchman:memory-index`; the static head section `switchman:memory` is byte-stable (the cache invariant of `2026-11-21-cache-safe-injection-design.md` §4.1). Unset → no line, exactly the previous behaviour.
> - **Counts are composed in the route, not stored**: `listProjects()` stays a meta-only read; the projects route adds `inbox` per row, and the client reloads the project list after every write so the counts follow the entries.
> - **The entry dot is a module-level store keyed by instance token**: `SwitchmanSettingsPage` is mounted up to three times (main panel, `settings.section`, `plugins.bundle.config`); each instance publishes its own dirty flag and the dot is the union, so instances never overwrite one another.

## 1. Requirement

The memory manager (`client.js` `MemoryManager`) stores agent-written entries in the **To file** view until the user files them; nothing in the UI said *how many* were waiting, or *that any were waiting in another project*, so entries could sit unseen for weeks. The user asked for four things, delivered together in 1.19.0:

- **Inbox counts on the picker** — each project row of the **Global / project** dropdown ends with its to-file count.
- **A pending alert at the picker** — when any project (not only the open one) has to-file entries, a prominent status pill states the project count and the entry total, with a **Handle** button that switches to the to-file view.
- **An unsaved dot on the sidebar entry** — the **Switchman** row in the sidebar navigation gets a red dot while the settings page holds unsaved changes, the same signal the tab labels already carry.
- **Memory language** — the user can set, globally and per project, the language new memory entries are written in; a project setting wins over the global one; when neither is set the model decides on its own.

## 2. Current State (before the change)

### 2.1 Call chains

```
GET /api/dsh-switchman/memory/projects           // host/memory/routes.js:146
  └─ store.listProjects()                        // host/memory/store.js:675 → { key, path, lastCwd, lastSeenAt, global } — meta.json only
       └─ readMeta() keeps `projects`            // store.js:659; touchProject() rebuilt a record with path/lastCwd/lastSeenAt only (store.js:695)

MemoryManager (client.js:10284)
  ├─ projects loaded once, on the first active tab // client.js:10349–10362
  ├─ write() → refresh() → entries + trash only    // client.js:10385–10397 — the project list was never reloaded
  └─ dropdown label: row.global ? Global : `${row.key} — ${row.path}` // client.js:10732–10746

switchman:memory-index (tail context, order 345)   // host/memory/recall.js — index lines only
switchman:memory (head, order 10520)               // recall.js MEMORY_PROTOCOL — static English, cache prefix

SwitchmanSettingsPage                              // client.js
  ├─ tabDirty[tab]                                 // client.js:11756–11761 — component state; draftRef/assignDraft lost on unmount
  ├─ mounted at three sites                        // main panel 14642, settings.section 14714, plugins.bundle.config 14728
  └─ sidebar entry: ctx.slots.inject('sidebar.panellist', { id: 'dsh-switchman', order: 31 }) // client.js — the shell owns the row button
```

### 2.2 Existing logic

| Block | Trigger | Logic | Effect on this requirement |
|---|---|---|---|
| `listProjects()` | projects route | reads `meta.json`, sorts by `lastSeenAt`, skips the `global` key | ✅ reusable shape; ❌ no count, no tier setting |
| `store.list(key)` | entry list | reads every entry file of one tier | ✅ the count source (`isFiled`, store.js:326) |
| `touchProject()` | every `list` / `save` | rebuilds the record from `{ path, cwd }` | ❌ an added tier field would be dropped — now preserved |
| `rowsOf()` (client) | every render | inbox = `status` present and not `filed` | ✅ same predicate as the host count |
| `tabDirty` + `STYLE.unsavedDot` | tab label | 6 px brand dot + `t('tabUnsaved')` | ✅ the visual language to reuse |
| `registerTailContext` (client) | — | `useSyncExternalStore` precedents (client.js:7386, 11544) | ✅ the pattern for the module-level dirty store |

### 2.3 Reference implementations

- **`sidebar.panellist.trailing`** (DSH `packages/client/ui-sidebar/src/client/contract/slots.ts:28–61`): "Non-interactive inline content at the end of a panel's navigation row, registered with the panel's id"; owner props `{ wide, active }`; the collapsed rail shows it over the icon's top trailing corner. Used by `client-ui-forge` `review-mount.ts:271–277` (`ReviewNavCount`), rendered through `SidebarRoot.tsx:80` as `<span className={css.panelTrailing}>` — exactly the slot for a dot on our own row.
- **Project-folders awareness** (`host/project-folders/awareness.js`): a tail context with `interpolate: false` — the pattern the language line follows.

### 2.4 Surfaces

| Concern | Before | After |
|---|---|---|
| projects route row | `{ key, path, lastCwd, lastSeenAt, global }` | + `inbox`, `memoryLanguage`, `effectiveLanguage` |
| language API | absent | `GET` / `PUT /api/dsh-switchman/memory/language` |
| tail context | index only | one optional `Memory language:` line before the index |
| sidebar entry | label + icon | + `trailing` dot while dirty |
| i18n | — | 9 keys × 11 dictionaries |

## 3. Gaps

| # | Gap | Before | Required |
|---|---|---|---|
| G1 | No to-file count per project | meta-only rows | `inbox` on every row |
| G2 | Client loads projects once | stale forever in a tab | reload after every write |
| G3 | No tier-level setting | `touchProject` drops unknown fields | a persisted `memoryLanguage`, global and per project |
| G4 | No language in the prompt | index only | one line when a language resolves |
| G5 | Dirty state per instance | component state only | a union across instances |
| G6 | No trailing content on the entry | label only | a non-interactive dot |

## 4. Design

### 4.1 Inbox counts (G1, G2)

**Host.** `countInbox(projectKey)` (`store.js:815`) = `this.list(projectKey).filter((entry) => !isFiled(entry)).length` — the same predicate the client's `rowsOf` uses, so the two never disagree. The projects route composes the row (`routes.js:155`): `store.listProjects().map((row) => ({ ...row, inbox: store.countInbox(row.key) }))`. `listProjects()` itself stays a meta-only read: it is called from the recall path (`store.js` meta is the cheap part) and must not read entries.

**Client.** `loadProjects(first)` (`client.js:10556`) is called by the mount effect and again at the end of every `refresh()`, so file / unfile / forget / restore / create all bring the counts back with the rows they already reload. `projectOption(row)` appends `· {count}` through `memoryProjectInboxCount` only when `row.inbox > 0`.

> ⚠️ The projects route now reads every entry of every project on each call. It is a settings-page route, never on the model's path, and the store is synchronous and local, so the cost is bounded by the number of projects × entries; it was accepted over caching a count that would go stale on every write.

### 4.2 Pending alert (G2)

`pending` = the project rows with `inbox > 0` (`client.js:10820`), `pendingTotal` their sum. `pendingAlert` is a `role="status"` pill (`MEMORY_STYLE.pending`, dot + text + button) rendered in the head row right of the language picker; the text is `memoryInboxAlert` ("{projects} project(s), {count} entries waiting — filed entries are injected only after filing"). **Handle** (`handlePending`) switches to the pending project — the open one if it is pending, else the first pending one — and selects the **To file** view, so one click lands on the work. The alert is cross-project by decision: the requirement is "while *any* project has waiting entries".

### 4.3 Sidebar entry dot (G5, G6)

A module-level store (`client.js:8378–8414`): `panelDirty: Map<token, boolean>`, `nextPanelDirtyToken`, `publishPanelDirty`, `usePublishPanelDirty(token, dirty)` and `subscribePanelDirty`. Each `SwitchmanSettingsPage` instance takes one token (`React.useState(nextPanelDirtyToken)[0]`) and publishes `Object.values(tabDirty).some(Boolean)` (`client.js:12062`) — the same flag the tab labels derive from, so the dot and the labels cannot disagree. `SwitchmanPanelUnsavedDot` reads the union through `useSyncExternalStore` and renders an `aria-hidden` 8 px red (`#e5484d`) dot plus a visually hidden `t('tabUnsaved')`; nothing in it is focusable.

The dot is registered with the panel's own id on `sidebar.panellist.trailing` (`client.js:14945–14948`), right after the existing `sidebar.panellist` registration. Consequences of the shell contract, accepted: in the collapsed rail it overlays the icon's top trailing corner, and it fades on hover when the row shows an unpin button (`SidebarRoot.module.css:701–735`).

> ⚠️ The slot is inline and non-interactive by contract: never move the *Handle* button or a click-to-open action into the trailing content.

### 4.4 Memory language — host (G3, G4)

**Model.** `MEMORY_LANGUAGES` (`store.js:52`) is a frozen whitelist of ten codes → English names (`zh-hans`, `zh-hant`, `en`, `ja`, `ko`, `fr`, `de`, `es`, `ru`, `pt`). A tier's stored value is `""` (unset; at a project tier: inherit), `"auto"` (`MEMORY_LANGUAGE_AUTO`, store.js:66 — the model decides, and it *overrides* an inherited global setting) or one code. `normalizeMemoryLanguage` (`store.js:352`) accepts `"inherit"` as `""` for the API and throws `MemoryError("INVALID_LANGUAGE", 400)` for anything else; `storedMemoryLanguage` (`store.js:367`) reads a hand-edited unknown value as `""`.

**Resolution** (`resolveMemoryLanguage`, `store.js:783`):

```
own = tier setting
own === "auto"          → ""
own !== ""              → own
tier is global          → ""                    (global unset = model decides)
otherwise               → resolve(global)       (project unset = inherit)
```

A session without a cwd resolves through `tierKeyOf` (`store.js:363`) to the global tier — the first live attempt threw on `normalizeProjectKey(null)` and the fail-open tail context turned that into an empty memory payload (fixed before release).

**Storage.** `tierRecord(meta, projectKey)` (`store.js:722`) returns the record under `meta.projects[key]`; the global tier lives under the reserved key `projects.global` — `listProjects()` skips that key and `touchProject()` never touches it, while `touchProject()` for a project now carries `memoryLanguage` across its rebuild (`store.js:754`). `setMemoryLanguage(projectKey, value)` (`store.js:801`) writes the field (or deletes it for `""`) and returns `{ memoryLanguage, effectiveLanguage }`. It is a preference: **no `updated` stamp, no history snapshot, no CAS** — last write wins; a stale tab cannot damage content because there is no content here.

**Route** (`routes.js:166–184`, `MEMORY_ROUTES.language`): `GET ?project=` (default `global`) → `{ project, languages, memoryLanguage, effectiveLanguage }`; `PUT` body `{ project?, language }` (the query's project is the fallback) → the same shape from the store; `DELETE` → 405. The fence is the shared `isAllowed` (loopback) like every memory route.

**Injection** (`recall.js:61`, `:106–108`): one `readMeta()` serves both `memoryLanguageSettingOf` and `resolveMemoryLanguage`; when the resolved value is non-empty the payload opens with `renderMemoryLanguage(language, scope)` — `Memory language: Japanese — the user set Japanese for this project, so write every memory entry's description and body in Japanese; the entry name stays an ASCII slug.` — joined to the index with a blank line. The line is rendered even when `memoryInjectMax` is `0` (a set language should hold) and when the index is empty; `scope` is `project` when the project tier holds the setting, else `global`.

> ⚠️ The head section is untouched on purpose. The language line lives in the tail context because it varies per project and per setting: a per-project byte in the head would invalidate the prompt-cache prefix on every project switch.

### 4.5 Memory language — client (G3)

`LANGUAGE_ENDONYMS` (`client.js:10476`) is module-level and never translated — the options show endonyms (`日本語`, `English`, `한국어` …) and store codes. The picker sits in the manager's head row (`languagePicker`, `client.js:10865`): a project tier offers `inherit` (label `memoryLanguageInherit` — inherit global, showing the effective language), `auto` (`memoryLanguageAutoOverride` — the model decides, overriding global) and the whitelist; the Global row offers `auto` (`memoryLanguageAuto`, the stored `""`) and the whitelist. A change is one `write(api.put("memory/language?project=…", { language }))` followed by the ordinary `refresh()`, which reloads the rows, the counts and both language fields. Both head-row labels use `MEMORY_STYLE.nowrapLabel`: a CJK label may break between its characters, and the wrapping head row shrank the label to two lines instead of wrapping the row (seen in the render kit, fixed).

### 4.6 i18n and render kit

Nine keys in all 11 dictionaries (`zh`, `en`, `zh-TW`, `ja`, `ko`, `de`, `es`, `fr`, `it`, `pt`, `ru`): `memoryProjectInboxCount`, `memoryInboxAlert`, `memoryInboxHandle`, `memoryLanguageLabel`, `memoryLanguageAuto`, `memoryLanguageAutoOverride`, `memoryLanguageInherit`, `memoryLanguageSaved`, `memoryLanguageHelp`. The render kit mock (`docs/render-kit/mock.js`) serves project rows with `inbox` / `memoryLanguage` / `effectiveLanguage` (global `en`, demo project inheriting with two to-file entries) and the `memory/language` route; `EXPECTED_TABS` is unchanged.

### 4.6.1 Release review fixes (1.19.0)

- **zh-TW stays Traditional** — nine keys had been pasted from the zh dictionary; `scripts/test/i18n-zh-tw.test.mjs` refuses simplified-only characters inside the zh-TW dictionary and proves the list bites on the zh block.
- **No phantom project row** — `setMemoryLanguage` refuses a project without a registry row (`INVALID_PROJECT` 400): the write would have created a picker row with no `path`, shown as a bare key. The global tier (never listed) is still created on demand; only a row the picker can offer is settable.
- **Older host** — the client hides the language picker when the project rows carry no `memoryLanguage` field (`languageSupported`): such a host has no `memory/language` route either, and every write would fail.
- **Folder-only tiers** — `listProjects()` marks every row `registered: true | false` (`false`: a project known only by its folder under `projects/`, with no `meta.json` row — listed so its entries stay reachable); the client offers no picker on such a row (`languageWritable`), because the host refuses the write.

### 4.7 Fold-mode read cap

The per-turn read guardrail first written for this release is changed before release to a **per-result** cap: `2026-12-27-watermark-read-cap-single-result-design.md`.

## 5. Data Sources

| Field | Source | Notes |
|---|---|---|
| `inbox` | every entry file of the tier, at request time | never stored |
| `memoryLanguage` | `meta.json` → `projects[key].memoryLanguage` | absent = `""` |
| global `memoryLanguage` | `meta.json` → `projects.global.memoryLanguage` | reserved key, skipped by `listProjects()` |
| `effectiveLanguage` | computed by `resolveMemoryLanguage` | `""` = the model decides |

## 6. Impact and Risks

- **Cost of counts** — the projects route reads all entries of all projects per call and the client calls it after every write; accepted (§4.1).
- **Three instances, one dot** — keyed by token, the union is published; an unmounted instance drops out of the map.
- **Slot contract** — the trailing content is decorative (`aria-hidden`) and non-interactive; a future "click the dot to open" needs a different slot.
- **Downgrade** — an older plugin ignores `projects.global` and the `memoryLanguage` field (its `touchProject` would drop the project-level field on the next touch; the global one survives); no entry content is affected.
- **No stamp on purpose** — two tabs setting the language race to the last write; the reply always carries what the store holds now, and the reload shows it.
- **Live defect caught before release** — a session without a cwd produced an empty memory payload (`normalizeProjectKey(null)`); `tierKeyOf` maps it to the global tier, pinned by `memory-recall.test.mjs`.

## 7. Open Questions

None blocking. Not requested, not done: a to-file count on the memory tab label itself, and a language for a single entry (an entry-level override would need a field on the entry and a per-entry prompt line).

## 8. Landing Overview

- `host/memory/store.js` — whitelist, `normalizeMemoryLanguage`, `tierKeyOf`, `tierRecord`, `listProjects` rows, `touchProject` carry-over, the five language methods, `countInbox`.
- `host/memory/routes.js` — `inbox` on the projects route; `MEMORY_ROUTES.language`.
- `host/memory/recall.js` — `renderMemoryLanguage`, one meta read, the language line.
- `client.js` — `MEMORY_STYLE.pending` / `.pendingDot` / `.nowrapLabel`, `LANGUAGE_ENDONYMS`, `loadProjects`, `projectOption`, `pendingAlert` / `handlePending`, `languagePicker`, the `panelDirty` store, `SwitchmanPanelUnsavedDot`, the trailing registration, `usePublishPanelDirty` in the page; 9 keys × 11 dictionaries.
- Tests — `scripts/test/memory-store.test.mjs` (language model, `INVALID_LANGUAGE`, `countInbox`), `memory-routes.test.mjs` (rows with `inbox`, the language route incl. 405 / 403), `memory-recall.test.mjs` (the language line, `auto`, null cwd), `memory-manager.test.mjs` (picker, language, dot by source assertions).
- `docs/render-kit/mock.js`; the 11 READMEs; `AGENTS.md`; `CHANGELOG.md`; version 1.19.0.

## Appendix A: Quick Reference

- Row: `{ key, path, lastCwd, lastSeenAt, global, memoryLanguage, effectiveLanguage, inbox }`
- `GET /api/dsh-switchman/memory/language?project=<key>` → `{ project, languages, memoryLanguage, effectiveLanguage }`
- `PUT` the same path, `{ project?, language: "" | "inherit" | "auto" | <code> }` → `{ project, memoryLanguage, effectiveLanguage }`
- Unset everywhere → no language line in the prompt; `auto` anywhere → no line for that tier, even if global is set.
