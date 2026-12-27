# dsh-switchman

**English** | [简体中文](./README.zh.md) | [繁體中文](./README.zh-TW.md) | [日本語](./README.ja.md) | [한국어](./README.ko.md) | [Español](./README.es.md) | [Français](./README.fr.md) | [Deutsch](./README.de.md) | [Italiano](./README.it.md) | [Português](./README.pt.md) | [Русский](./README.ru.md)

## Session instructions

In Settings → dsh-switchman → **Instructions**, use the Markdown editors to set text before and after the system prompt. New sessions freeze these values; changing the settings does not change an existing session. In ordinary presets the text is part of the system prompt; the after text is last on initial assembly and rebuild, but later system updates can follow it. Complete-prompt presets instead use the separate **before first user message** field and the default switchman doctrine as user-level instructions, below system priority. Switchman's folding protects that user message, but DSH's native compaction can rewrite or remove it. Instructions consume context, and an unavailable or damaged snapshot store can prevent a session from starting or continuing.

> **The switchman family**, same author, same dispatch doctrine: [opencode-switchman](https://github.com/mrzturn/opencode-switchman) (the OpenCode original) · [zcode-switchman](https://github.com/mrzturn/zcode-switchman) (the ZCode port) · **dsh-switchman** (this repo, the DeepSeek Harness edition).

![dsh-switchman — the context watermark throws the switches and drops each task into the right lane](docs/assets/hero.svg)

> A water meter on the context; every task finds its own lane.

## Why you need it

Two pains creep in once you've worked in DSH for a while. First, sessions get heavier the longer they run: history bloats the context into hundreds of thousands of tokens, the model starts forgetting, slowing down, costing more — and a manual /compact loses detail. Second, when an agent does delegate, it does so for the wrong reasons — a task is heavy, or parallelism is there for the taking — and a fresh subagent re-derives everything the session already knew, which costs more than it saves.

dsh-switchman is a plugin for [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (DSH). Once installed, the main model keeps doing the work itself — just smarter about it: it chooses its battles, handing small chores to cheap lanes and letting intent routing land urgent or hard work on the right model, stepping in personally only where it counts; it sheds bloat and keeps the essence — digested history folds into compact summaries while the watermark meters every spend, keeping context lean; and when delegation is genuinely warranted — context hygiene, a second perspective, or your explicit ask — it can pull in standing teammates to divide the work on a shared task board and step back to dispatch and verify, but never forms a team just because the load is heavy. It's not a new model — it's a dispatch doctrine hooked onto DSH plus a settings page, and it does ten things:

**1. Automatic context trimming: sessions grow longer, costs stay flat.** A manual `/compact` waits on you, loses detail, and punches through the vendor's prompt cache. The trim engine automates all of it: digested stretches of the conversation are folded into compact deterministic summaries at idle boundaries (written by a side model, or folded mechanically without one under emergency pressure), and every outbound request is rebuilt from the fold state from then on — summary blocks stand in for the folded ranges, the live tail kept verbatim. The stored session log is never rewritten, and nothing touches the stream mid-flight. Folds are append-only and the rebuild is deterministic, so the serialized prefix stays byte-identical between folds and vendor caches keep hitting; any internal failure fails open into pass-through — never a malformed request. Four fully automatic tiers (growth gate / budget line / pressure / emergency), plus an advisory mode where the model folds on its own — the mechanics live in the "Automatic context trim" section at the bottom.

**2. Context watermark: long sessions don't blow up.** Every turn counts session tokens in real time, and three escalating lines tighten the screws: 80k (soft, adjustable) asks for narrower reads — only bulk low-value ingestion may be delegated, never because pressure is high; 130k (hard) shrinks the single-read budget and steers toward wrap-up; 200k (force) hands over automatically — writes the handover document (the append-only session log is the full-fidelity backup), compacts the context, wakes the session to continue, task unbroken. Background subagents still running at handover aren't lost: their ids, tasks, and report paths go into the handover document, so the resumed session knows where to collect reports and never dispatches twice; every subagent also carries its own hard cap and exits after writing its HANDOFF summary. A subagent that returns at its watermark hands the task over — that is never the end of the work: the parent's context carries a runtime line naming the child, what it established and what remains, with the exact tag for the next dispatch, and the doctrine makes the continuation a duty. The continuation is a fresh subagent by default (the same child only while folding is on and its context sits at or below its soft line); three continuations in a row without the remainder shrinking stop the line and ask the user. With folding on, the subagent soft and hard lines stay silent — the fold engine manages context — and each read result is capped on its own (`wmFoldReadCapTokens`, 8000 tokens): an oversized `read` / `glob` / `grep` is cut to the cap with a notice naming the next `offset` / `limit`, reading goes on in the same turn and nothing is refused, `bash` counts but is never cut. The watermark reads the post-trim view — what the model actually sees — so heavily folded sessions are no longer pinned at the high lines. Without a fold engine (trimming off or measure-only) the ladder is derived from the same three values rather than applied unchanged — force and hard each keep 90% of their value (hard never above the derived force), soft is the earlier of the soft value and session start + 20k (`wmNoFoldTiers` = `derive`; `inherit` applies the values as typed) — and the soft and hard lines release a narrow dispatch permission: a self-contained subtask needing several tool steps, or a read whose raw output is large, may be delegated now, while critical-path reading, decisions, and verification stay in hand. With folding on these lines carry no dispatch text beyond that narrow clause. When the automatics don't suit you: `/ctx-pause` stops all actions (measurement keeps running), `/ctx-resume` restores them any time — and they come back on their own after a restart; `/ctx-handover` starts the same handover on demand, no waiting for the ceiling.

**3. Intent routing: messages come in, models fall into place.** Pick "Auto (intent routing)" for the session and every user message is first typed by a small classifier model, landing on the best-fitting candidate — each candidate carries a one-line capability note to steer the call. The decision locks for the turn: when confidence is lacking or the cache window is still open, the current model stays (its prompt cache keeps paying off); switching happens only when confidence is high enough or the current model isn't among the candidates. The switch completes silently at the call layer — no "model switched" noise in the session — while a chip above the input box shows the live route and confidence. Decision-style small models and general chat models both work as the classifier; candidates, thresholds, and the cache window are always one settings page away.

**4. Agent Teams: from solo to a team.** On by default — the team doctrine kicks in right after install; switch it off when you want plain solo subagent dispatch. Two independent toggles on the settings page: **Agent teams** injects the team doctrine (self-first orchestration: work stays in this session by default, delegation only for context hygiene or a second perspective + tiered verification + shared task-board discipline) and enables DSH's Agent Teams automatically — the main model can pull standing teammates (`spawn_teammate`), put work on the shared task board (`team_task_*`), and message teammates. When to form a team follows clear discipline: each turn is scored against three structural constraint tags — parallelizable subtasks, permission boundaries, capability gaps — and at least two firing meets the precondition for a resident team — whether to delegate at all stays the self-first rule's call, and once it does, the team is the preferred channel; otherwise plain subagent dispatch stays the default channel when a delegation is warranted, and teams assemble only when you explicitly ask; task weight, reading volume, and context pressure are never reasons to delegate. Switch it off and the team clauses vanish without residue, and tools are never yanked from sessions still running. **Subagent model whitelist sync** writes the union of all six pools wholesale into DSH's authorization whitelist — switchman becomes the single source of truth, no double configuration (effective as a per-new-session snapshot).

**5. Six dispatch pools: the right model for every job.** The lane is picked by task category first — a lane's contents never decide which lane is chosen: economy (error-tolerant bulk output where cheap is enough), mechanical (rule-bound work with a correctness bar — codemods, migrations, scaffolding, test generation, scripted lookups), main (judgment-bearing self-contained subtasks), hard (a second opinion on a decision you already hold, from a different model — never "this is heavy, hand it off"), vision (only when the session model cannot read the input), review (critique of an artifact: independent review or adversarial review). The categories apply only to a dispatch the self-first rule already warrants, so they add no reason to delegate. On the settings page you tick candidates, order priorities, grade S/A/B/C, and pin a per-route thinking effort — the effort dropdown lists the levels that model actually supports, not a generic three. Every turn's prompt carries the `[SWITCHMAN:POOLS]` block — the lane categories plus your ranked table — and the main model picks the lane first, then takes that lane's entries in their listed order. Three enforcement modes: off / advice / enforce (enforce = out-of-pool models get rejected outright).

**6. Language preferences: ask once, remember forever.** One dropdown each for replies, code comments, and documents; scope is global or per-project (`.switchman/lang.json`). Skipping is fine — on first use you're asked once in your DSH interface language, and every session obeys the answer afterwards.

**7. Interface language: the plugin itself speaks your language.** In the **General** tab sits the "Interface language" dropdown (setting key `uiLocale`): Auto (follows the DeepSeek Harness app language; factory default: Simplified Chinese), or any built-in interface language picked by hand — options always appear under the language's own endonym, never translated. It switches only the plugin's own interface (badge, home panel, settings page), never the DSH app language: selecting previews live with no restart, the choice is remembered after save and restored on the next launch, and any failure falls back to the app language; the dictionaries ship inline in the plugin bundle, nothing to download.

**8. Tiered verification: every change gets checked.** Every change is verified in the session that wrote it; one touching core / security / data-consistency logic, or reaching code that session has not read, goes to a tester, and one over 300 lines or touching that logic additionally to an independent reviewer. The review model is picked anchored on the model of "the agent that wrote the diff", avoiding it where possible; when the pool can't, the conclusion declares DOWNGRADED. Say "don't use the team" once and it drops back to solo instantly.

**9. `/vision`: text-only models can still handle images.** When the main model can't read images, DSH rejects image-bearing messages at the gate. Paste the image, type `/vision what's wrong with this image`, and the image goes to a vision-pool model; the verdict comes back into the current session. A heads-up "current model can't read images" appears above the input box; when a direct image send is rejected, the message is rewritten as `/vision` and resent automatically — no manual redo; with no vision pool configured the command refuses and points to the settings.

**10. Edit-failure feedback: a failed edit explains itself.** When a literal `edit` / `str_replace_editor` replacement fails with "old_str not found" or "matched multiple times", the plugin diagnoses the file in place (read-only, never writes) and replaces the raw native error with self-correcting feedback: whether the needle is genuinely absent (the file changed since you read it) or was defeated by trailing whitespace / indentation drift (with the exact anchor to fix); for ambiguous matches, every occurrence is quoted with its line number and bounded excerpts; the `edit` tool additionally gets a `replace_all` hint; and after the third same-class failure on the same file a switch-strategy line is appended. On by default (`editFeedbackEnabled`); diagnosis is best-effort — any internal failure passes the native error through untouched.

Worth installing even with a single model — automatic trimming, watermark control, and tiered verification don't care how many models you have, and long single-model sessions benefit just the same; intent routing only means something with multiple model candidates, so leave it switched off until you scale up the roster.

## Bundled skills

- **db-query** — read-only MySQL / Redis verification: run SQL to reconcile data, inspect cache keys / TTL, cross-database consistency checks; every write refused. Needs one-time initialization before first use (see below).
- **git-commit-message** — generates disciplined commit messages; text only, never runs git for you.
- **requirement-docs** — the house standard for requirement analysis / PRD / design docs; output is archived to `docs/requirements-and-design/`.
- **sharp-review** — adversarial review of an idea, plan, design, or decision: premise framing, the real weaknesses (at most 5, never padded) with evidence and cheapest fix, alternative paths, a pre-mortem, and a proceed / fix-one-thing / stop verdict. Loads only when you ask for it; not for code diffs.
- **advisory-modes** — five on-demand thinking templates with a fixed output structure: clarify first, backplan from the goal, expert lens, decision table, mine the material. Loads only when you name one; never default behavior.

## Quick start

**Requirement**: DSH 0.4.0-rc.1 or newer (`engines.dsh` = `>=0.4.0-rc.1`; prereleases count). On an older runtime the plugin manager reports the range as an unmet requirement and blocks installation and activation — no release after 1.18.0 installs there.

1. **Install** — have an agent run it in any session, or use the Web plugin management page:

   ```
   plugin_manager: install_bundle  target=dsh-switchman
   ```

   Or install from a local checkout (link mode; after an update, `remove_bundle` + `install_bundle` again):

   ```
   plugin_manager: install_bundle  target=/path/to/dsh-switchman
   ```

   Or with the `dsh` CLI in a terminal — pick the profile matching how you run it:

   ```bash
   dsh plugin --profile web add dsh-switchman      # Web GUI
   dsh plugin --profile desktop add dsh-switchman   # desktop app
   ```

2. **Restart DSH** — quit the app completely and reopen it (a page refresh doesn't count); only then does the client module table recognize the bundle.

3. **Configure** — Settings → dsh-switchman, or "Switchman" in the home sidebar (labeled "Switchman 调度中心" in Chinese locales). Settings are grouped by tab, including Instructions, MCP and Skills. Walk the tabs left to right and you're done:

   Each tab is folded; open the one you are setting up for its screenshot and notes.

   <details>
   <summary>General</summary>

   ![The dsh-switchman settings page, General tab](docs/assets/tabs/general-en.png)

   - **Interface** — the plugin's own UI language. The dropdown in the shot sits at English — a live preview of switching; the shipped default is Simplified Chinese (`uiLocale` = `zh`); Auto follows the DSH app language. Picking a language flips the whole page on the spot and is remembered after save; switch back to Auto anytime.
   - **Languages** — the languages of agent output. The scope in the shot is "Global (this profile)" (per-project works too, each reading `.switchman/lang.json`); the reply / code comments / documents dropdowns in the shot all sit at English, each displayed as "endonym (tag)" — e.g. "English (en)" — with a "current: …" status line beneath each. Leaving all three unset is fine too: asked once on first use, remembered from then on.

   </details>

   <details>
   <summary>Instructions</summary>

   ![The dsh-switchman settings page, Instructions tab](docs/assets/tabs/instructions-en.png)

   - **Instructions** — three Markdown fields: text placed before the system prompt, after it, and before the first user message (the user-layer field that complete-prompt presets use). New sessions freeze the current text; Switchman folding protects it, while DSH's native compaction may still rewrite it.

   </details>

   <details>
   <summary>Dispatch</summary>

   ![The dsh-switchman settings page, Dispatch tab](docs/assets/tabs/dispatch-en.png)

   - **Dispatch pools** — six cards in a single column: economy, mechanical, main, hard, vision, review. Tick candidate models grouped by provider; tick "manual order" and a card becomes a numbered priority list reorderable with ⤒ (Move to top), ↑, ↓, ✕; every route can pin a thinking effort (default "follow lane"). The summary line at the top updates live — in the shot: "4/6 pools set · 14 ranked · mode Advice".
   - **Capability ranking + enforcement mode** — the union of selected models across the six pools, ranked by capability, strongest first (the shot anchors glm-5.3 at S and glm-5.3-flash at A), reorderable and removable; enforcement mode advice / enforce (enforce = out-of-pool models rejected outright).

   </details>

   <details>
   <summary>Intent</summary>

   ![The dsh-switchman settings page, Intent tab](docs/assets/tabs/intent-en.png)

   - **Intent Routing** — the master switch, the classifier's small-model route, the classifier type (chat / systemone), the independent candidate list (each with a one-line capability note), cache window / confidence threshold / classification timeout / history budget, and an optional fallback model with its own optional effort pin (empty = use that model's default). Once enabled, the model picker gains the localized "Auto (intent routing)" entry, and a status chip above the input box shows the routed model and confidence.

   </details>

   <details>
   <summary>Constraints</summary>

   ![The dsh-switchman settings page, Constraints tab](docs/assets/tabs/constraints-en.png)

   - **Constraints** — the P0 advisory layer: the `[SWITCHMAN:CONSTRAINTS]` tag line with the annotated-skill table, the skill registry directory (default `<cwd>/.dsh-switchman/skills/`), the `[SWITCHMAN:POOLS-FEEDBACK]` and `[SWITCHMAN:POOLS-DIFF]` blocks, dispatch-result observability and edit-failure corrective feedback. Advisory only: dispatch behavior is unchanged.

   </details>

   <details>
   <summary>Watermark</summary>

   ![The dsh-switchman settings page, Watermark tab](docs/assets/tabs/watermark-en.png)

   - **Context watermark** — the three thresholds (80000 / 130000 / 200000 in the shot), the single-read budget (3500), hard-tier behavior (throttle-pass / block), the auto-handover toggle, subagent independent caps, and the "Tiers without folding" selector (`wmNoFoldTiers`: derive from the values above — the default — or use them unchanged) all live here. With folding on, the **fold-mode read cap** (`wmFoldReadCapTokens`, 8000) bounds what one `read` / `glob` / `grep` result may return — an oversized result is cut with a notice, the next reads of the turn go on (`bash` is counted but never cut). Bottom command row: `/ctx-pause` pause intervention · `/ctx-resume` resume · `/ctx-handover` write the handover doc and compact now (it steers the session to an idle boundary before compacting — the result can take a few minutes).

   </details>

   <details>
   <summary>Trim</summary>

   ![The dsh-switchman settings page, Trim tab](docs/assets/tabs/trim-en.png)

   - **Context trim** — trim mode and the auto-trim switch, ladder folding (T1 / T2 / T3), compress-by-budget, the protected task intent, the growth / increment / pressure / emergency thresholds, the summarizer and fold-fallback models, and the debug log.

   </details>

   <details>
   <summary>Teams</summary>

   ![The dsh-switchman settings page, Teams tab](docs/assets/tabs/teams-en.png)

   - **Agent teams** — the two toggles for team mode and whitelist sync, both on by default; in the shot they're on, with a sync status line beneath the toggle.

   </details>

   <details>
   <summary>MCP</summary>

   ![The dsh-switchman settings page, MCP tab](docs/assets/tabs/mcp-en.png)

   - **MCP** — the DSH MCP manager: every server available to this profile, each with Test / Restart / Edit / Remove, plus a form to add one. Changes on this tab save and take effect immediately.

   </details>

   <details>
   <summary>Skills</summary>

   ![The dsh-switchman settings page, Skills tab](docs/assets/tabs/skills-en.png)

   - **Skills** — the skills DSH reads from the native skill directories (`.dsh/skills`, `.agents/skills`, `~/.dsh/skills`, `~/.agents/skills`), with the built-in ones (`advisory-modes`, `sharp-review`) marked; toggle, edit, delete, or create a skill in place.

   </details>
    <details>
    <summary>Memory</summary>

    ![The dsh-switchman settings page, Memory tab](docs/assets/tabs/memory-en.png)

    - **Memory** — the three switches at the top (enable, agent writes, index cap) save with the page; the memory manager below lists one project's memories in three views — filed, to file, recycle bin — with pin / edit / forget, row checkboxes with batch actions, and a create form that **New memory** opens beside the views and that folds after a save — a memory created there is filed at once; saves on its own. The project picker shows each tier's **to-file** count and flags pending entries beside it; the **memory language** selector beside it sets the language new entries are written in (a global default, which a project may override). A red dot on the **Memory** tab's label marks memories waiting to be filed in any project, and the red dot on the **Switchman** sidebar entry shows for those as well as for unsaved changes on the page (the to-file count refreshes on its own every 10 seconds, so the dots follow an agent's new memories without the tab being open).

    </details>

    <details>
    <summary>Project folders</summary>

   ![The dsh-switchman settings page, Project folders tab](docs/assets/tabs/projects-en.png)

   - **Project folders** — the switch at the top saves with the page; the manager below lists every workspace with its main directory, its associated folders and the access level of each (read-only / editable), with **Add folder** (the native directory chooser) per workspace and a level menu plus **Remove** per folder, all saving on their own.

    </details>

4. **Verify** — the ⚡ "autonomous delegation" badge appears in the session header (with ◇ beside it showing the session's current model); or simply ask the model "what's the heading of the last section of your system prompt" — the answer should mention the dsh-switchman doctrine.

**db-query one-time initialization** (script dependencies install inside the skill directory, nothing pollutes your project):

```bash
bash <install-dir>/skills/db-query/scripts/setup.sh
```

**Classifier model tips:** to run the decision model locally, serve `d3:4b-mxfp8` with Ollama — set the classifier kind to the decision endpoint (systemone), fill the endpoint with `http://127.0.0.1:11434/v1/systemone`, and set the model name to `d3:4b-mxfp8`. For the chat classifier from the LLM catalog, prefer a small cloud model, or a small local model without thinking (reasoning) — turning thinking off lowers both latency and the classification-timeout failure rate.

## Default configuration

Everything below is the full set of defaults after a fresh install (authoritative source: the zod schema in `host/config.js`).

**Interface and languages**: `uiLocale` = `zh` (Simplified Chinese; `auto` follows the DSH app language); `langScope` = `project`; `langConversation` = `zh-CN`; `langComments/Docs` = empty (factory default; if cleared, asked once in the first session and then remembered; the comment and document languages follow the conversation language).

**Dispatch pools**: all six lanes (economy/mechanical/main/hard/vision/review) start with empty candidates (= the system default models, no intervention); manual ordering and pinned effort are off/empty; `dispatchEnforce` = `advice` (advisory only, nothing enforced).

**Context watermark**: soft `80000` / hard `130000` / force `200000` tokens; single-read budget `3500`; over-budget behavior `cap` (truncate with a warning); `wmAutoHandover` = on (at force, automatic handover: write doc + compact); the subagent hard cap = on (sharing 200k); without a fold engine the three lines are derived from these values — force × 0.9, hard = 90% of hard (never above the derived force), soft = min(soft, session start + 20k) — tighten-only (`wmNoFoldTiers` = `derive`; `inherit` applies the values as typed). With folding on, the subagent soft/hard lines are silent and the per-result read cap `wmFoldReadCapTokens` = `8000` tokens applies to `read` / `glob` / `grep` (an oversized result is cut to the cap with a notice naming the next `offset` / `limit`; nothing is refused later in the turn; `bash` counted, never cut). Handoff continuation: a `partial` HANDOFF from a subagent opens a runtime reminder in the parent until a continuation child really starts (a dispatch DSH refuses leaves it) or a user turn starts; 3 continuations in a row that do not show the remainder shrinking — an unitemized list never does → STOP and ask the user, and a user turn restarts that count.

**Agent Teams**: `teamsMode` = on; `syncWhitelist` = on (the two toggles are independent of each other).

**Edit-failure feedback**: `editFeedbackEnabled` = on (diagnostic-only rewrites of native edit-tool failures; when off, native errors pass through untouched).

**Intent routing** (unavailable by default; needs a classifier + at least one candidate + the master switch on): `intentEnabled` = off (while off, the Auto entry stays hidden and sessions already on Auto fall through the fallback chain); the classifier route is unset; the classifier type is `chat`; the candidate list is empty (the preset categories join routing only once given a model); cache window `300` s / switch confidence threshold `80` / classification timeout `60000` ms; history `6` messages / `1200` characters; optional `intentFallbackRoute` is unset, and its own effort is model-default when later configured; `intentContextWindow` = `250000`.

**Context trim**: `trimEnabled` = on; `trimMode` = `auto` (nudges + fold tools + automatic idle-boundary folds: growth gate / budget line / pressure / emergency); growth gate `22500` tokens + increment `55000` tokens; budget line on (compress target = current × `0.5`, capped by the pool budget); pressure `45%` / emergency `90%`; advisory nudge `50%` / `80%`; protected tail `6` messages; fold cadence cap `30` per hour; side model unset (follows the session provider/model, not the session call's effort); without an explicit effort pin, use the lowest enabled reasoning level from model metadata, choose `off` for toggle-only models, and omit effort when reasoning is unsupported or metadata is unavailable (model default). Ladder distillation shares that route and policy; a configured fold-fallback route has an independent effort pin with the same model-aware default. **Ladder folding on** — T2 distills accumulated T1 summaries (8000-token mass, ≥3 blocks), T3 distills T2 (6000-token mass, ≥2 blocks); the engine never shows the model a water level, percentage, or progress number — details in the "Automatic context trim" section below and [docs/ladder-fold.md](./docs/ladder-fold.md).

**Out-of-the-box notes**: ① intent routing being unavailable out of the box is by design — three steps to switch it on (classifier, candidates, the master switch); ② Auto's effective window is 250000 out of the box — the guardrail guarantees 0.8×window ≥ force (200000), and the core compaction line (200000) lands exactly on the smooth-handover line (200000); ③ the most tangible out-of-the-box effect is the watermark trio: 80k narrows the reads / 130k tightens reading / 200k backs up and hands over automatically — no configuration needed.

## Memory

Settings → dsh-switchman → **Memory** tab (on by default: `memoryEnabled`) gives the model a durable, file-based memory. Memories are Markdown files with YAML frontmatter under `<DSH_HOME>/.dsh-switchman/memory/` — `projects/global/` for what is true everywhere and `projects/<key>/` per project, the key being the repository directory name plus a short hash of its Git common directory (linked worktrees share one project; outside a repository the session directory is used). Each has a name, a type (`user`, `feedback`, `project`, `reference`, `other`), a one-line description and a body of at most 4 KB. While the feature is on, every step carries a short index of the current project's and the global memories — name, description, type, origin and date, at most `memoryInjectMax` lines (default `12`, `0` = none) — and the model reads or writes on demand with `sw_memory_get`, `sw_memory_list`, `sw_memory_save` and `sw_memory_forget`: at most five saves per session, and content that looks like a secret is refused on every write path. With `memoryAgentWrite` off the agent's memory is read-only and only this tab edits.

The tab's **memory manager** lists one project's memories in three views — **Filed** (the entries the model sees), **To file** (stored but not injected: what the model writes lands here and joins the index only once it is filed from this tab, or when a *later* session saves the same entry again — saving it again in the same session does not count; an agent rewrite of a filed entry sends it back here until it is filed again, and a status the user set is never overridden) and the **recycle bin** — one checkbox per row: click a name to read the body, **File** / **Unfile** to move an entry between the two live views, **Pin** / **Unpin** (Filed only: pinning orders the filed index, it never decides what is in it), **Edit** / **Forget** from the row — forget needs a second click and moves the entry to the **recycle bin**, where it is restored or deleted for good — and create new ones with **New memory** beside the views — the form opens on request, folds after a save, and a memory made there is filed at once, unpinned. Tick several rows and the batch bar handles them at once — file, unfile, pin, forget, restore or delete for good; the forget and delete batches ask for a second click, and every row's request carries its own conflict stamp. **Edit** also opens the kept history (the last five versions); a save that raced another writer is refused with a conflict instead of overwriting. Every change saves on its own and never dirties the page-level save. New routes under `/api/dsh-switchman/memory`: `projects`, `trash` and `history` (`GET`), the collection and `status` (`POST`), `item` (`GET` / `PUT` / `DELETE`), `restore` and `purge` (`POST`). `language` (`GET` / `PUT`) reads and sets one tier's memory language. The picker's counts come from `projects`: every row carries `inbox` (entries not filed yet), `memoryLanguage` (the tier's own setting: `""` unset, `auto` = the model decides, or a code of the whitelist) and `effectiveLanguage` (what resolves for the tier: its own setting, else the global one; `""` = the model decides). The setting is a preference, not content — no stamp, the last write wins — and it rides the tail context as one line, so the static head section stays byte-stable.

## Project folders

Settings → dsh-switchman → **Project folders** tab (on by default: `projectFoldersEnabled`) makes the model aware of the directories a workspace really spans. A DSH workspace has one main directory, but a project often lives across several repositories — the frontend here, the API there, a shared package somewhere else. Associate those folders with the workspace and give each one an access level:

- **Read-only** — the model sees the folder in every session and may read it; `edit`, `write`, `str_replace_editor`, `apply_patch` and `ssh_download` are refused inside it, and commands cannot run with it as their working directory.
- **Editable** — read-only plus write access: the folder is registered as a writable root of the session sandbox (re-registered after a resume or a fork) and commands may run from it (the `workdir` of the shell tool, the working directory of a new terminal).

Every session then carries a short `[SWITCHMAN:PROJECT-FOLDERS]` line naming the main directory and each folder with its level, and subagents inherit it. The switch saves with the page; the list below saves on its own — **Add folder** opens the native directory chooser (a folder equal to or containing the main directory is refused), the level menu and **Remove** write at once, and a change raced by another tab is reloaded instead of overwritten. Folders that DSH itself attached to the workspace (0.4 environment resources) are listed as **editable** for awareness only (DSH attaches them itself, so their level is not changed here). In the session header, a **Project folders · N** chip shows the open session's folders (hover for the paths and levels) and opens this tab.

Known limits: the two levels ride on DSH's all-or-nothing writable roots plus the plugin's own guards, so a `cd <folder> && …` inside a command text, a shell redirect or `tee` into the folder, raw filesystem access from `cua_run_code`, and the Windows process confinement are not stopped at **read-only**; unknown MCP or plugin tools are outside the guard; sessions whose host pins a working directory of their own get neither grants nor guards.

## Skills

Settings → dsh-switchman → **Skills** tab lists the skills of the native skill directories (`.dsh/skills`, `.agents/skills`, `~/.dsh/skills`, `~/.agents/skills`), read from disk so a skill added anywhere shows at once, plus the skills the global skill registry resolves and the ones bundled with dsh-switchman — discovered automatically, nothing is registered by hand. Each row has a switch: a filesystem skill is switched by writing `disable-model-invocation` / `user-invocable` into its own frontmatter (switching it back on restores what the file had before; a switch written by hand in the file is never removed), a bundled dsh-switchman skill through the plugin settings; the registry picks the change up by itself, so it applies without a restart. **Skills bundled with dsh-switchman are marked and can only be switched on or off, never deleted.** A skill a plugin registers in the global registry, or living in a read-only place (a package, the app bundle, `.system`), is listed with its lock reason and cannot be changed here. Skills an agent preset adds on its own — its bundled skill directory and the plugins inside it, such as `office` or `computer-use` — belong to that preset's sessions and are not listed here.

Click a skill's name to read its description, when to use it, provider, file, who may invoke it, and its body. A skill of your own (one under a skills directory you can write) can be **edited** (description and body; every other frontmatter key stays as written) or **deleted** (the button asks for a second click) from its row. **New skills are created in the form below the list**: a name in lower-case letters, digits and single hyphens, a description and the Markdown body; it is saved as `~/.dsh/skills/<name>/SKILL.md` and moves up into the list at once. **Rescan** rereads the registry. Every change saves on its own and never dirties the page-level save. New routes under `/api/dsh-switchman/`: `skills` (GET), `skills-toggle`, `skills-create`, `skills-update`, `skills-delete`.

## MCP servers

Settings → dsh-switchman → **MCP** tab manages the DSH MCP servers — the same list the native `mcp-manager` owns (stdio and streamable-HTTP transports, environment, headers, timeouts, tool loading), so the servers stay visible in the native settings and keep running when other tabs are saved. The tab saves on its own: its **Save** button writes only this list, unsaved edits never join the page-level save, and a dot on the tab marks them. **Test** checks one server straight from the form without saving it (the draft is validated and started; the result lists the tools or the failure reason), a saved server can be **Restart**ed in place, and the status badge follows the live manager state. Names match `[A-Za-z0-9_-]{1,32}`; a save that raced another writer gets a conflict notice with the current list instead of overwriting it.

The tab opens with an **inventory of every MCP server this profile declares** — the manager configuration, the `@deepseek-ai/dsh-mcp-manager/server` rows, and the servers plugins register — each with its source and live status. A configuration entry is switched off, edited in an inline form, or deleted from its row; every change saves at once on its own behind the same conflict fence. A server row is edited here but switched off through the row's own `disabled` field and deleted only when the profile inserted it; a plugin's server is read-only here (test and restart work, the entry is managed where that plugin is configured). **New servers are added in the form below the block**: a new card stays there until its save lands, then moves up into the inventory, where it is edited from then on. A server that is connected or passed its last test wears a green check after its name and a failing one a red exclamation; **Rescan** rereads the list at once and says beside the button whether it succeeded.

## Automatic context trim

Long sessions stay cheap: consumed conversation ranges are folded into compact deterministic summaries — fully automatically, without breaking the provider prompt cache. At an idle boundary the trim engine (`host/context-trim/`) picks the ranges worth folding, a side model writes the summary (only under emergency pressure does a mechanical fold run instead — no side-model call), and the fold is committed to the session's fold state. From then on every outbound request is rebuilt from that state — summary blocks replace the folded ranges, the live tail stays untouched. The stored session is never rewritten, and nothing ever happens mid-stream.

Automation levels (`trimMode`):

- **`off`** — measure only: usage and cache-hit sampling still runs; no banner, no folds.
- **`advisory`** — the session model folds itself: the `ctx_trim_fold` and `ctx_trim_status` tools plus the protocol head are exposed for it. When session pressure reaches `trimAdvisoryPercent` of the effective window the engine appends a one-off pinned fold nudge as a `user/message` suffix to the live session surface tail (not the dispatch system head) — it is re-spoken immediately on escalation to critical and pruned once pressure falls back below the line. At the critical line the engine itself performs one mechanical relief fold (90 s cooldown, `trimCriticalRelief` = on).
- **`auto`** (default) — everything above plus automatic folds at the idle boundary, in four tiers: a growth gate (growth > `trimGrowthTokens` measured from the last fold's post-fold low — the anchor that keeps the gate armed after folds committing at high view points — AND a contiguous compressible increment ≥ `trimIncrementTokens`; the increment floor is what actually binds), a budget line (`trimBudgetEnabled`, on by default: an absolute ceiling of min(pool budget, current × `compressBudgetRatio`) that sits between pressure and growth and shares the growth gate's increment floor, catching views a committed fold left above the budget), a pressure tier (`trimPressurePercent` of the context window), and an emergency tier (`trimEmergencyPercent` — a mechanical fold with its own cooldown). Pressure and emergency usage is measured on `max(view, wire)`, i.e. on the real provider prompt when it is known.

The core keys are below — the full set (also `trimAdvisoryRepeatMs`, `trimLadderEnabled` and the ladder thresholds, `trimBudgetEnabled`, `compressBudgetRatio`, `trimProtectTaskIntent`) lives in Settings → dsh-switchman; defaults from `host/config.js`:

| Key | Default | Meaning |
| --- | --- | --- |
| `trimEnabled` | `true` | Master switch. OFF disables folding and metrics entirely (the listener degrades to a pure pass-through). |
| `trimMode` | `auto` | `off` measure only / `advisory` model-driven folds / `auto` system-driven folds. |
| `trimGrowthTokens` | `22500` | Growth gate: fold when the outbound view grew this much since the last fold. |
| `trimIncrementTokens` | `55000` | Gate companion: the contiguous compressible increment must also reach this size. |
| `trimPressurePercent` | `45` | Pressure tier: fold when view usage reaches this percent of the context window. |
| `trimEmergencyPercent` | `90` | Emergency tier: forced mechanical fold (no side-model call) at this percent. |
| `trimAdvisoryPercent` | `50` | Advisory nudge line: when pressure reaches this percent of the effective window, the engine nudges the model to fold now with `ctx_trim_fold` (advisory mode only). |
| `trimAdvisoryCriticalPercent` | `80` | Critical nudge line: crossing into it re-speaks the nudge immediately (band change), and the critical band re-speaks every 45 s instead of the 120 s `trimAdvisoryRepeatMs` same-band throttle. |
| `trimWindowTokens` | `0` | Effective-window cap for tier math: tiers are computed against min(model window, cap). `0` = follow `wmForceTokens`. |
| `trimCriticalRelief` | `true` | Advisory critical relief: at the critical line the engine itself performs one mechanical (emergency-style) fold, on a 90 s cooldown. |
| — | — | Trim percentages are not comparable with the composer's context meter: trim divides the last paid prompt (max of view/wire) by the effective window (cap included), while the meter shows the meter's projected next prompt over the model's full window. |
| `trimProtectedTail` | `6` | The last N messages are never folded. |
| `trimMaxFoldsPerHour` | `30` | Side-model fold cadence cap per rolling hour (emergency folds are exempt). |
| `trimSideModel` | unset | Route for the summary side model. Empty follows the session provider/model only, not its effort. The independent effort pin defaults to the lowest enabled reasoning level from model metadata; toggle-only models use `off`, while unsupported reasoning or missing metadata omits the effort and leaves the model default. Ladder distillations share the route and policy. |
| `trimFoldFallbackModel` | unset | Route used when a summary call fails; a pressure fold then degrades to mechanical if the retry also fails. Its effort pin is independent; when unset, use the same model-aware recommendation as the summary route. Empty = no fallback leg. |
| `trimStateDir` | unset | Fold-state directory override. Empty = `<dshHome>/.dsh-switchman/state/trim/`. |
| `surfaceFold` | `true` | Ship committed folds onto the session surface (shadow-price + `surfaceOp` replace event pair). OFF keeps the splice-only view. |

**Trigger paths.** Tier checks run at the idle boundary and, as a fallback for hosts where idle status events are unreachable, after each model-stream completion (throttled to one evaluation per 60 s per session). Every decision — folds and no-ops alike — is appended as one timestamped `key=value` line to `decisions.log` in the trim state directory (see `trimStateDir`), giving folds an offline audit trail; the row vocabulary (`view-applied`, fold decision/outcome rows, `surface-replace`, `surface-replace skipped reason=…`) is catalogued in [docs/context-trim.md](./docs/context-trim.md).

**Wire truth and steady state.** Decision rows carry `view=<n>` and, once a response has landed, `wire=<n>` — the real provider prompt (uncached input + cache read + cache write, sampled from the stream's usage event). The view estimate counts the messages array only and always reads smaller than the wire by the fixed overhead (measured ≈ 17.3k: system prompt + tool schemas + persona), so pressure and emergency tiers evaluate on `max(view, wire)`, and only `wire` is a prompt-size reading. On a 150k window the measured sawtooth (live sessions, defaults) runs wire ≈ 40–44k just after a fold ↔ 64–97.5k at the next one (≈27%–65% of the window), one fold per ~25k of raw growth, with the ceiling pinned at 97.5k by the pressure tier rather than by the window. If `view` climbs while no `surface-replace` row ever appears, read the skip rows (`incomplete-seqs`, `no-service`, `compaction-lock`).

**Host-compaction epochs.** Fold refs are anchored in message ids and content hashes, so a host-side compaction that replaces the re-send history ages the whole ledger out at once: no block locates, the view silently falls back to raw history (fail-open — the decision log records `view-applied applied=0`), and the plugin re-anchors its growth baseline at the post-compaction view on the next request. The host compaction is thus the backstop trim layer, and plugin folds do the fine-grained work within one host epoch. Some dispatches hand out fully frozen request arrays or option objects (the current agent loop deep-freezes assembled requests); for those `injectView` reports the outcome in the decision log: `nothing-to-apply` (no located fold blocks — raw history IS the view), `in-place`/`swapped` (the fold view shipped), or `none` (a fold existed but the frozen dispatch could not carry it — the wire ships raw history). **Surface replace is the shipping path when available** (`surfaceFold`, default on): at the serial `agent/turn-stopping` boundary plus an idle sweep, the plugin appends the host-style shadow-price metering event and ONE `user/message` replacement carrying `surfaceOp {op:'replace', startSeq, endSeq}` with `sourceEventSeqs` covering every shadowed surface node — the same mechanism the host's own compaction uses — so a committed fold reaches the wire from the source level, frozen dispatches included. While a session's recent dispatches log `none`, the view is meter-only: the watermark measures the provider-reported tally instead (so the force tier and the auto-handover keep working). Folding pauses only when the surface channel is unusable as well — a durable capability probe (live session exposing `append`/`surface.nodes`, no open compaction lock), never a recency window, so a restart no longer freezes the engine. The banner marks the line with `wire=raw` only when no fold block has ever shipped a surface replacement, so a session with a shipped block stays quiet across restarts; hosts without the surface mechanism (or with the flag off) keep exactly the legacy behavior.

**How folds preserve cache hits.** Every fold re-pays the prefix once; the goal is amortized cost, not a perfect hit rate. The engine enforces the cache contract: folds are append-only — the frontier only moves forward and the frozen zone is never edited again; the view is rebuilt deterministically from (history, fold state), so the serialized prefix stays byte-identical between folds and the provider cache keeps hitting; fold boundaries never split an assistant tool-call from its tool result; the last `trimProtectedTail` messages are exempt; and everything fails open — an internal error degrades to a pass-through, never a broken request.

**Compaction arbitration (removed in 1.11.16).** The preset-level `auto: false` arbitration used to silence DSH's automatic compaction so the trim engine stayed the single semantic trimmer. Since 1.11.16 the bundle carries zero preset modifications, so DSH's automatic compaction (step-pressure line, overflow retry, model-switch pricing) runs again as the factory safety net behind the trim layer's earlier, deterministic fold ladder; the trim layer already defends host-compaction epochs (its baseline re-arms on a compacted history and folding pauses under an open compaction lock). Manual `/compact` keeps working, and the force-tier handover (which borrows that same manual path) is untouched.

**The ladder (v1.11): T1/T2/T3 tiered folding.** Every raw-range fold produces a T1 block. As T1 summaries themselves accumulate (≥8000 tokens of summary mass across ≥3 blocks), the engine distills them into ONE T2 block; T2s condense into a T3 the same way — month-long sessions stop drifting upward, because the folded floor no longer grows with every fold. Consumed blocks deactivate (never deleted), so coverage stays expressible and the ledger stays inspectable. Distillation runs through the same side model, on its own 120 s cadence, mass-gated so it stays rare (each distill rewrites the wire from its anchor onward — the mass gates keep that cost rare on purpose).

**Nothing leaks to the model.** The engine never tells the session model a water level, a fill percentage, a window size, or a growth number — judgment stays rooted in the task (a model told "you're at 20%" anchors on "looks healthy" and refuses to fold). What the model MAY see, on demand, is `ctx_trim_status`: concrete compressible ranges with their true sizes. All metering lives in `decisions.log` and the settings-page badge — human channels. The advisory-mode pressure nudge is the deliberate exception: in `advisory` mode the model drives the fold, so the engine does tell it the pressure and the fold line, on the explicit instruction channel.

**Fork inheritance.** A forked session (a subagent fork) inherits the parent's fold state copy-on-fork — but only when the parent state exists and the child's history actually resolves the parent's frontier; otherwise the child starts clean. One inheritance per child, idempotent across restarts.

**The watermark reads the view.** The watermark banner reports the outbound view's token count (what the model actually sees after folding) instead of the stored tally, so a heavily folded session no longer pins the watermark at the hard tier.

## How it works

- The host half (`index.js` + `host/`) injects the byte-stable system-prompt sections (language / lanes / watermark protocol / teams / PTC guard) plus the live watermark line through the tail runtime-context snapshot (a channel that appends instead of rewriting the prompt head, so the provider prompt cache stays intact), the read-budget plus enforce double gate, and four slash commands (the ctx trio + `/vision`). A saved setting takes effect at the very next prompt assembly — no restart. In PTC sessions (programmatic tool calls) the PTC guard renders as the final section and restates that every named tool must be invoked inside a `run_code` program (`await tools.name(args)`), making `unknown tool` rejections much less likely when doctrines or skill catalogs name tools directly (a prompt-level mitigation, not a hard guarantee).
- The client half (`client.js`) renders the settings page, the ⚡ badge and ◇ model marker in the session header, and the live handover indicator; config snapshots are read and written through the Host route family.
- The "Switchman" entry in the home sidebar (localized per UI language — "Switchman 调度中心" in Simplified Chinese, "Switchman ディスパッチセンター" in Japanese, and so on) opens that same settings page as a center panel in one click; the original settings entry stays.
- `cordis.patch.yml` is insert-only since 1.11.16: the bundle modifies none of the factory presets — the self-first doctrine is injected at runtime as a static system-prompt section (`switchman:doctrine`, order 10200, the slot the persona suffix used to occupy), so it reaches every session, custom presets included, and a DSH preset upgrade can never break session creation. The Agent Teams tools themselves come from the factory bundle and switch on automatically with teams mode.

## Maintenance notes

- Since 1.11.16 there is nothing to re-sync after a DSH upgrade: the bundle carries zero preset overrides, so factory-preset changes cannot break it (the pre-1.11.16 maintenance — re-syncing the replicated plugin lists after every preset change — is retired with them).
- Protocol lines (all `[SWITCHMAN:*]` tags: LANG, POOLS, POOLS-FEEDBACK, POOLS-DIFF, WATERMARK, TEAMS, CONSTRAINTS, SKILLS, TRIM, PTC, PTC-LEDGER, VISION, HANDOVER, HANDOVER-REFRESH) are deliberately English and byte-stable — don't localize them.
- `npm pack --dry-run` should keep the audited tarball shape (89 files / ~771 kB packed, ~2.4 MB unpacked at 1.16.0). `docs/` stays out of the package (it is not in `package.json files`), while all 11 README files (English plus the 10 `README.*` translations) are always shipped by npm.
- **Zero runtime dependencies — a hard invariant.** Host-plane packages (`@deepseek-ai/schemastery`, cordis, …) are declared as `peerDependencies` only, and the running DSH satisfies them from its own copy. An ordinary `dependencies` entry is physically installed into the profile workspace (`<profile>/node_modules/…`), where it shadows the host's copy for every other profile-resident plugin — this is exactly what crashed the dshmarket plugin market while 1.7.0 carried schemastery as a dependency (two schemastery instances in one process; the market's schemas no longer matched the host's). `scripts/validate.mjs` fails if a `dependencies` entry ever reappears, so installing, updating, or removing dsh-switchman can never touch what dshmarket or any other community bundle resolves at runtime.

## Acknowledgments

The tiered folding design (T1/T2/T3) was inspired by [billion-context](https://github.com/ranxianglei/billion-context) — thank you for open-sourcing the idea.

## Downloads

All-time npm downloads since the first release, cumulative — drawn from the official [npm downloads API](https://api.npmjs.org/) and refreshed daily by GitHub Actions ([chart script](scripts/downloads-chart.mjs)):

![All-time cumulative npm downloads for dsh-switchman](docs/assets/downloads.svg)

## License

MIT
