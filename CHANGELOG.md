# Changelog

All notable changes to dsh-switchman are documented here. / 本文件记录 dsh-switchman 的所有重要变更。

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).
格式参照 Keep a Changelog;版本遵循语义化版本。

## [1.16.2] — 2026-12-25

### Changed

- **Every README shows the settings page tab by tab.** The single full-page settings screenshot — taken before the page had tabs — is replaced by ten captures, one per tab (General, Instructions, Dispatch, Intent, Constraints, Context watermark, Trim, Teams, MCP, Skills), each folded in the matching README under its localized tab name together with notes on what the tab does. The five tabs that had neither a screenshot nor notes before (Instructions, Constraints, Trim, MCP, Skills) are now covered, and the Dispatch notes match the shipped page: the pool cards are a single column, and the quoted summary line is the live one (`4/6 pools set · 14 ranked · mode Advice`). Each of the eleven READMEs (en, zh, zh-TW, ja, ko, de, es, fr, it, pt, ru) carries the captures rendered in its own language, and `screenshots.json` lists them for the plugin directory. The captures are rendered offline against a fully synthetic catalog and configuration — no account identifiers, tokens or local paths. The notes newly written in the ten non-English READMEs have not been reviewed by native speakers.
- **所有 README 改为按页签展示设置页。** 原先那张整页设置截图（拍摄于设置页还没有页签之时）换成了十张截图，每个页签一张（通用、指令、派发、意图、约束、上下文水位、裁剪、团队、MCP、技能），在对应语言的 README 里以本地化页签名折叠呈现，并附上该页签作用的说明。此前既没有截图也没有说明的五个页签（指令、约束、裁剪、MCP、技能）现已补齐；派发页的说明与实际界面一致：池卡片为单列，引用的摘要行是界面上的真实文案（如英文界面为 `4/6 pools set · 14 ranked · mode Advice`）。十一份 README（en、zh、zh-TW、ja、ko、de、es、fr、it、pt、ru）各自使用以本语言渲染的截图，`screenshots.json` 为插件目录列出这些图片。截图离线渲染，模型目录与配置全部为合成数据——不含账号标识、令牌或本机路径。十种非英语 README 新写的说明未经母语审校。
- **The translated READMEs state the self-first doctrine the way the English and Chinese ones have since 1.16.1.** Tiered verification no longer mentions a "20 lines" tester threshold, and the second pain point no longer says most work "belongs on a cheaper model": delegation happens for context hygiene or a second opinion, not because a task is heavy.
- **各语言译文改为与 1.16.1 起英文与中文 README 的自优先规程表述一致。** 分级验证一条不再提「20 行」的 tester 门槛；第二个痛点不再说大部分工作「该交给便宜模型」——委派是为了上下文卫生或第二视角，而不是因为任务重。

### Added

- **The screenshot render kit is part of the repository (`docs/render-kit`).** `page.html` mounts the real client against a mock `fetch`, `mock.js` holds the synthetic catalog and configuration, and `render.cjs` (Playwright) walks every tab of every locale and writes one PNG per tab — 1000 px wide, @1x by default; `RENDER_SCALE` and `RENDER_OUT` change the scale and the output directory — plus `tab-labels.json` and `failures.json`. After a one-time `npm install` in that directory, `node render.cjs` re-renders all 110 captures, so a settings-page change costs one command. The kit ships with the repository only: `docs/` stays out of the npm package, and this release changes no plugin code.
- **截图渲染套件随仓库提供（`docs/render-kit`）。** `page.html` 以 mock 的 `fetch` 挂载真实客户端，`mock.js` 保存合成的模型目录与配置，`render.cjs`（Playwright）遍历每种语言的每个页签，每个页签输出一张 PNG——宽 1000 px，默认 @1x，可用 `RENDER_SCALE` 与 `RENDER_OUT` 改变比例和输出目录——并写出 `tab-labels.json` 与 `failures.json`。在该目录一次性 `npm install` 后，`node render.cjs` 即可重渲全部 110 张截图，设置页改版只需一条命令。套件只随仓库提供：`docs/` 不进 npm 包，本次发布不涉及插件代码。

## [1.16.1] — 2026-12-25

### Changed

- **Every `/api/dsh-switchman` route declares `auth: "required"` where it registers.** DSH's web server already defaults registrations to `required` (Connection source policy and credentials run before the handler), so the settings page behaves exactly as before; the declaration makes the access check explicit at the registration site instead of relying on that default. The plugin's own loopback / Host / Origin fence stays as defense in depth, and a new test (`scripts/test/route-admission.test.mjs`) fails if a route is registered without the declaration. This is the fix the awesome-dsh-plugin route-admission guide asks for before the listing's "no DSH access check" sentence can be removed.
- **所有 `/api/dsh-switchman` 路由在注册时显式声明 `auth: "required"`。** DSH 的 Web 服务器对注册路由的默认值本就是 `required`（Connection 的来源策略与凭据校验先于处理器执行），因此设置页的行为与之前完全一致；这次只是把访问检查在注册点写明，不再依赖默认值。插件自有的 loopback / Host / Origin 围栏保留作纵深防御，并新增测试（`scripts/test/route-admission.test.mjs`），有路由未带该声明即失败。这是 awesome-dsh-plugin 路由准入指南要求的前置修复，完成后才能移除收录页中「没有 DSH 访问检查」的说明句。
- **The English and Chinese READMEs state the self-first doctrine as it has stood since 1.11.12.** The tiered-verification rule no longer mentions a "20 lines" tester threshold, and the second pain point no longer says most work "belongs on a cheaper model"; delegation happens for context hygiene or a second opinion, not because a task is heavy. The other translations still carry the earlier wording.
- **英文与中文 README 改为与 1.11.12 起的自优先规程一致。** 分级验证一条不再提「20 行」的 tester 门槛；第二个痛点不再说大部分工作「该交给便宜模型」——委派是为了上下文卫生或第二视角，而不是因为任务重。其余语言的译文仍是旧表述。

## [1.16.0] — 2026-12-25

### Added

- **Without a fold engine the watermark tiers are derived from the three configured values instead of applying them unchanged.** The new setting `wmNoFoldTiers` (`derive`, the default; `inherit` restores the previous behavior) decides what soft / hard / force do when no fold engine is active (`trimEnabled` off or `trimMode` `off`): force keeps 90% of `wmForceTokens`, hard is the smaller of `wmHardTokens` and half the derived force (90k with the defaults — the same half-of-force spacing the fold-on defaults have), and the soft line becomes the earlier of `wmSoftTokens` and session start + 20k instead of the later one. The ladder is tighten-only: a value you lower is heard, a value you raise never makes a session without folding wait longer than the same session with folding. With a fold engine available nothing changes; numbers never reach the model (only the settings-page help and the host log carry them), and the derived ladder is logged once per session.
- **关闭上下文折叠时，三档水位不再原样套用配置值，而是由这三个值推导。** 新增设置 `wmNoFoldTiers`（默认 `derive`；`inherit` 恢复原行为），决定未开启折叠引擎时（`trimEnabled` 关闭或 `trimMode` 为 `off`）软 / 硬 / 强制三档的取法：强制档取 `wmForceTokens` 的 90%，硬档取 `wmHardTokens` 与「推导后强制档的一半」中较小者（默认 90k，与开启折叠时「硬档是强制档一半」的间距一致），软档由「取较大者」改为「取较小者」——`wmSoftTokens` 与「会话起始 + 20k」谁先到谁生效。推导只会提前、不会推迟：调低的值会被采用，调高的值不会让未折叠的会话比同一会话开着折叠时更晚收到提示。有折叠引擎时一切不变；数字不会进入模型可见文本（只出现在设置页说明与主机日志中），推导后的档位每会话记录一次。
- **Without a fold engine the hard-tier line and the watermark protocol head release a narrow dispatch permission, and the head stops promising a fold.** When context trimming is off (or measure-only), the hard-tier line (both variants) and the soft `dynamic_cost` line may append: a self-contained subtask needing several tool steps, or a read whose raw output is large, may be dispatched now — critical-path reading, decisions, and verification stay in hand. The protocol head switches to a variant that says no fold engine is active and everything read is carried by every later step; the section-1 doctrine carries one static sentence authorizing that line. With folding on, every one of these texts is byte-identical to before (golden-pinned), and all of them stay digit-free.
- **关闭上下文折叠时，硬档横幅与水位线协议头部放出一道窄口径的派发许可，头部不再承诺「折叠会在你察觉前完成」。** 折叠关闭（或仅测量）时，硬档横幅（两种变体）与软档 `dynamic_cost` 行可追加一句：自包含、需要多步工具调用的子任务，或原始输出很大的读取，现在就可以外派——关键路径的读取、决策与验证留在手里。协议头部切换为另一版本：未启用折叠引擎，读到的一切都会被之后的每一步携带；编排章程第 1 节补一句静态授权。折叠开启时这些文本逐字节不变（有黄金字面量锁定），且全部不含数字。

### Changed

- **The `[SWITCHMAN:POOLS]` block defines the six lane categories and picks the lane before any model is considered.** The lane is chosen by task category first — a lane's contents never decide which lane is chosen — then its entries are taken in their listed order. The categories are scoped to a dispatch that section 1 or section 3 already warrants, so they add no new reason to delegate: economy is error-tolerant bulk output, mechanical is rule-bound work with a correctness bar (including scripted lookups), main is judgment-bearing self-contained subtasks, hard is a second opinion on a decision you already hold from a different model (never "this is heavy, hand it off"), vision applies only when the session model cannot read the input, and review is a critique of an artifact — section 3's independent reviewer, or an adversarial review of an idea, plan, or design per a skill's pool hint such as sharp-review. With `teamsMode` off the `## 1` reference still resolves to the section-1 text, as the existing `(per ## 1)` wording does.
- **`[SWITCHMAN:POOLS]` 块定义六个泳道类别，并且先选池、再看模型。** 先按任务类别选泳道——池里有什么模型不决定选哪个池——再按列表顺序取该池条目。类别只在第 1 节或第 3 节已经允许派发的前提下适用，因此不新增任何派发理由：economy 是容错的批量产出，mechanical 是有正确性底线的规则化工作（含脚本化查询），main 是需要判断力的自包含子任务，hard 是对你已持有的决策从另一个模型要第二意见（绝不是"任务重就甩出去"），vision 仅在会话模型读不了输入时适用，review 是对制品的批评——第 3 节的独立评审，或按技能 pool_hint（如 sharp-review）对想法、方案、设计做对抗性评审。`teamsMode` 关闭时 `## 1` 仍能解析到第 1 节文本，与既有的 "(per ## 1)" 写法一致。

### Fixed

- **README**: the English text no longer says the soft line nudges "time to delegate" (with folding on it asks for narrower reads and permits delegating only bulk low-value ingestion; the no-fold narrow permission and the derived ladder are described), the six dispatch pools are described by the new lane categories, the Context watermark tab and the default configuration list the new `wmNoFoldTiers` selector, and the pack-shape figures are refreshed; the ten translations carry the same changes.
- **README**：英文正文不再说软档"提醒该派发了"（开启折叠时它要求收窄读取，只允许外派批量低价值读取；无折叠时的窄口径许可与推导档位也已写明），六个派发池按新的泳道类别描述，上下文水位页签与默认配置列出新增的 `wmNoFoldTiers` 选择器，打包体积数字已刷新；十份译文同步更新。

## [1.15.0] — 2026-12-25

### Added

- **Session instructions**: the new Instructions tab provides Markdown editors for text before and after the system prompt, plus a separate user-level field for complete-prompt presets. Each new session freezes its settings; later edits do not change it. Ordinary presets put the first two fields into system sections; the after section is last on initial assembly and rebuild, although later system updates may follow. Complete-prompt presets instead receive the separate user-level instruction and the default switchman doctrine before the first user task, with system instructions taking precedence. Switchman folding protects that user message, but native DSH compaction can rewrite or remove it. Instructions consume context; an unavailable or corrupt snapshot store can prevent sessions from starting or continuing. The bundle retains zero preset overrides and zero runtime dependencies.
- **会话指令**：新增「指令」页签，提供系统提示词前、后两个 Markdown 编辑框，以及完整提示词预设专用的用户层指令框。每个新会话固定当时的配置，后续修改不影响它。普通预设将前两项放入系统片段；后指令在首次装配和重建时位于末尾，后续系统更新仍可能追加在其后。完整提示词预设则在首条用户任务之前收到独立的用户层指令与默认 switchman 编排，系统指令优先。Switchman 折叠会保护该用户消息，但 DSH 原生压缩可能改写或移除它。指令消耗上下文；快照存储不可用或损坏时，会话可能无法启动或继续。插件仍不覆盖预设，也没有运行时依赖。

## [1.14.0] — 2026-12-24

### Added

- **The settings page has a new Skills tab that lists the skills of the workspace and the user, switches each one on or off, and creates, edits and deletes your own.** The tab reads the native skill directories (`.dsh/skills`, `.agents/skills`, `~/.dsh/skills`, `~/.agents/skills`) from disk — a skill added anywhere shows at once — and the global skill registry (`ctx.skills`), so the skills plugins register there and the ones bundled with dsh-switchman are discovered automatically and shown with their origin; the skills an agent preset adds on its own (its bundled directory and the plugins inside it, such as `office` or `computer-use`) belong to that preset's sessions and are not listed. Each row has a switch: a filesystem skill is switched by writing `disable-model-invocation` / `user-invocable` into its own frontmatter (switching it back on restores what the file had before, and a switch written by hand in the file is never removed; other keys stay as written), a bundled dsh-switchman skill through the plugin setting `skillsDisabled`; the registry picks either up by itself, so a switch applies without a restart and the row reports the state the registry actually enforces. **Skills bundled with dsh-switchman are marked and can only be switched on or off, never deleted or edited.** A skill shipped by a plugin or preset, or living in a read-only place (a package, the app bundle, `.system`), is listed with its lock reason and cannot be changed here. Click a name to read the description, when to use, provider, file, invocation and body; a skill of your own can be edited (description and body) or deleted (two clicks; a symlinked entry is refused and its target untouched) from its row, and new skills are created in the form below the list — a name matching `^[a-z0-9]+(?:-[a-z0-9]+)*$`, a description and the Markdown body — saved as `~/.dsh/skills/<name>/SKILL.md` and listed at once. Every change saves on its own through its own route and never dirties the page-level save. New routes under `/api/dsh-switchman/`: `skills` (GET), `skills-toggle`, `skills-create`, `skills-update`, `skills-delete`. The bundle still declares zero runtime dependencies.
- **设置页新增「技能」页签，列出当前工作区与用户自己的技能，可逐个启停，并创建、编辑、删除自己的技能。** 页签直接从磁盘读取原生技能目录（`.dsh/skills`、`.agents/skills`、`~/.dsh/skills`、`~/.agents/skills`）——任何位置新增的技能都会立即出现——并读取全局技能注册表（`ctx.skills`），因此插件注册到其中的技能以及 dsh-switchman 捆绑的技能都会自动发现，并标明来源；由智能体预设自行添加的技能（预设捆绑的目录及其内部的插件，例如 `office`、`computer-use`）属于该预设的会话，不在此列出。每行都有一个开关：文件系统技能通过在它自己的 frontmatter 中写入 `disable-model-invocation` / `user-invocable` 来启停（重新启用会还原停用前文件里的内容，其它键保持不变；文件里手写的开关不会被移除），dsh-switchman 捆绑的技能通过插件设置 `skillsDisabled` 启停；注册表会自行感知两者，因此切换无需重启即生效，行内显示的是注册表实际执行的状态。**dsh-switchman 捆绑的技能带有标记，只能启用或停用，不能删除或编辑。** 由插件或预设提供、或位于只读位置（软件包、应用包、`.system`）的技能会标明锁定原因，无法在此修改。点击名称可查看描述、使用时机、提供者、文件、可调用方和正文；自己的技能可以在行内编辑（描述与正文）或删除（需点两次；符号链接条目会被拒绝，目标不受影响），新技能在列表下方的表单中创建——名称需匹配 `^[a-z0-9]+(?:-[a-z0-9]+)*$`，再加上描述与 Markdown 正文——保存为 `~/.dsh/skills/<名称>/SKILL.md` 并立即进入列表。每次修改都通过独立路由即时单独保存，不会让页面级保存变为未保存状态。新增路由位于 `/api/dsh-switchman/`：`skills`（GET）、`skills-toggle`、`skills-create`、`skills-update`、`skills-delete`。插件仍保持零运行时依赖。

## [1.13.0] — 2026-12-24

### Added

- **The settings page has a new MCP tab for configuring DSH's MCP servers, with a per-server connectivity test and its own Save button.** The tab edits the server list of the native `mcp-manager` entry (the same list the DSH settings show; stdio and streamable-HTTP transports with environment, headers, startup and tool-call timeouts, and tool loading), so the servers keep running when any other tab is saved, stay visible in the native settings, and can be restarted by name. The tab is independent of the rest of the page: its Save writes only this list through a compare-and-swap fence (the request carries the list as it was loaded; when another writer changed it meanwhile the host answers 409 with the current list and the page rebases the draft with a conflict notice instead of overwriting — untouched entries follow the current list while the user's own edits stay pending, so a second save never reverts the other writer's changes; the check runs again under the configuration editor's own lock before anything is written, so a save landing in between is refused too), unsaved edits never join the page-level save, and a dot on the tab marks them. **Test** validates and starts one server straight from the form without saving it and reports the tool list and elapsed time or the failure reason (the probe is bounded by a 30 s timeout); **Restart** restarts a saved server in place; the status badge follows the live manager state (polled every 5 s). Server names must match `[A-Za-z0-9_-]{1,32}`; a stored entry the schema cannot read is shown as-is instead of hiding the rest of the list. New routes under `/api/dsh-switchman/`: `mcp` (GET/POST), `mcp-status`, `mcp-probe`, `mcp-restart`. The bundle still declares zero runtime dependencies — the host half uses the DSH services the profile already provides (`mcpManager`, `mcpClientHost`, `configEditor`) and reports `available: false` on the tab when the MCP manager is not composed.
- **设置页新增 MCP 页签，用于配置 DSH 的 MCP 服务器，支持逐个检测连通性，并可单独保存。** 页签编辑的是原生 `mcp-manager` 条目的服务器列表（与 DSH 设置显示的是同一份；支持 stdio 与 streamable-HTTP 两种传输，可配置环境变量、请求头、启动超时、工具调用超时与工具加载方式），因此保存其他页签不会让服务器掉线，服务器在原生设置中同样可见，也能按名重启。该页签独立于页面其余部分：其「保存」只通过比较后写入的围栏写入这份列表（请求携带加载时的列表；若期间被他处修改，主机以 409 返回当前列表，页面据此变基草稿并提示冲突，而不是直接覆盖——未改动的条目跟随当前列表，用户自己的修改保持待保存，再次保存不会撤销他处的改动；写入前会在配置编辑器自身的锁内再比对一次，期间落地的保存同样会被拒绝）；未保存的修改不会混入页面级保存，页签上的圆点表示有未保存改动。**检测**直接按表单内容验证并启动一台服务器而无需先保存，报告工具列表与耗时或失败原因（检测以 30 秒超时为上限）；**重启**就地重启已保存的服务器；状态徽标跟随管理器的实时状态（每 5 秒轮询）。服务器名称需匹配 `[A-Za-z0-9_-]{1,32}`；无法读取的已存条目按原样显示，不会让整个列表消失。新增路由位于 `/api/dsh-switchman/`：`mcp`（GET/POST）、`mcp-status`、`mcp-probe`、`mcp-restart`。插件仍保持零运行时依赖——主机半部只使用 profile 已提供的 DSH 服务（`mcpManager`、`mcpClientHost`、`configEditor`），MCP 管理器未组合时页签显示 `available: false`。
- **The MCP tab starts with an inventory of every MCP server the profile declares.** The block at the top of the tab lists the servers of the manager configuration, the `@deepseek-ai/dsh-mcp-manager/server` rows, and the servers plugins register, each with its source, transport, and live status. A configuration entry can be switched off, edited in an inline form, or deleted right from its row, every change saves at once on its own with the same compare-and-swap fence (a 409 refreshes the row from the entry that won and asks to repeat). The sheet below the block adds servers only: a new card stays there until its save lands, then moves up into the inventory, where it is edited from then on (a configured server has no card below). A server row is edited here but switched off through the row's own `disabled` field, and can be deleted only when the profile itself inserted it; a plugin's server is read-only here — it can be tested and restarted, but its entry is managed where that plugin is configured. **Rescan** rereads the list; the status badges and the cards below share one 5 s poll. New routes under `/api/dsh-switchman/`: `mcp-inventory`, `mcp-update`, `mcp-delete`, `mcp-toggle`. **Rescan** spins while it rereads the list and reports the outcome beside the button (green when it landed, red with the reason when it did not); a server that is connected or passed its last test wears a green check after its name, a failing one a red exclamation.
- **MCP 页签顶部新增清单，列出 profile 声明的全部 MCP 服务器。** 该区块列出管理器配置中的服务器、`@deepseek-ai/dsh-mcp-manager/server` 行以及插件注册的服务器，并显示各自来源、传输方式与实时状态。配置条目可直接在行内停用、用行内表单编辑或删除；每次修改都即时单独保存，走同一套比较后写入的围栏（409 时按胜出的条目刷新该行并提示重试）。区块下方的表单只负责新增：新卡片在保存前留在下方，保存后移入上方清单，之后在上方编辑（已配置的服务器不再在下方显示卡片）。服务器行可在此编辑，但停用需通过该行自身的 `disabled` 字段，且只有 profile 自己插入的行才能删除；插件注册的服务器在此只读——可以检测与重启，但条目须在所属插件的配置处管理。**重新扫描**重新读取列表；状态徽标与下方卡片共用同一个每 5 秒的轮询。新增路由位于 `/api/dsh-switchman/`：`mcp-inventory`、`mcp-update`、`mcp-delete`、`mcp-toggle`。 **重新扫描**在读取期间转圈，并在按钮旁报告结果（成功为绿字，失败为红字并给出原因）；已连接或最近一次检测通过的服务器在名称后带绿色对勾，失败或异常的带红色叹号。

## [1.12.1] — 2026-12-21

### Fixed

- **A fresh session no longer opens at the hard or force watermark tier on its second step.** With `wmDynamicEnabled` on, the growth signal mixed two measurement domains. The reading taken before a session's first response is a heuristic price of the message surface alone (no system prompt, no tool schemas); the next reading carries the whole opening mass from the provider's usage. With two samples that one-time jump *was* the growth rate, so, with the default thresholds and a three-turn horizon, any session whose prompt opened above roughly 25k tokens was told on step two that the context would reach the wrap-up boundary within a few turns (50k and above: force), with the hard-tier read-budget cap in tow. Cold readings now stay out of the growth series; the series starts at the session's first provider-anchored reading (once a session is anchored, its later readings stay in the series whatever the meter labels them). Two tightenings ship with it: the growth rate needs three samples (two intervals), so a single step can no longer serve as the rate on its own; and the soft baseline is the warm opening mass, so the 20k start-of-session headroom finally applies to sessions opening above 60k — they used to see the soft line at the absolute 80k whatever their starting size. One visible side effect: the soft line is now opening + 20k, so a session opening at 80k or more has its soft line at or beyond the hard line and never sees the soft directive (openings between 60k and 80k get a 0–20k window).
- **新会话不再在第二步就被判到 hard / force 水位。** 开启 `wmDynamicEnabled` 时，增长信号把两种计量口径混进了一条序列：首个响应之前的读数只是消息面的启发式估价（不含系统提示与工具 schema），下一个读数却带着服务端用量回报的完整开场体积。两个样本下，这次一次性跳变就被当成了「每轮增长率」，于是在默认阈值、期望 3 轮的配置下，开场体积超过约 25k 的会话在第二步就收到「将在几轮内到达收尾边界」的提示（50k 以上为 force），并连带触发 hard 档的读取预算上限。现在冷读数不再进入增长序列，序列从会话首个「含服务端真实用量」的读数开始（会话一旦有热读数，后续读数都留在序列里，无论计量器事后如何标注）。同时收紧两处：增长率需要三个样本（两个区间），单步增量不再能单独充当增长率；soft 基线取热读数的开场体积，20k 的开场余量终于对开场超过 60k 的会话生效——此前无论开场多大，soft 线都停在绝对的 80k。一个可见的副作用：soft 线现在固定为开场 + 20k，开场即达 80k 以上的会话其 soft 线不低于 hard 线，soft 提示不再出现（60–80k 开场的窗口为 0–20k）。
- **A lane route is no longer mis-split when the model id carries a vendor namespace.** Pool cells render as `provider/model`, but a model id may itself contain a slash: `magpie/zhipu/glm-5.4` is provider `magpie`, model `zhipu/glm-5.4`. The dispatch guidance called the model "never prefixed", which read as "strip `zhipu/`". DSH matches provider and model exactly and answers the stripped id with "not allowed by the current subagent model selection setting" even though the route is authorized; that denial pushed callers back to implicit dispatch and the lane's model was lost. The guidance now states the split rule (at the FIRST slash, the remainder passed verbatim), and the pre-execute sanitation denies a mis-split call — namespace stripped, typed into the provider field, or the whole cell left in `model` — for `subagent`, `subagent_fork` and `list_subagent_models` with the exact configured pair it uniquely names, and an id that matches several configured routes is denied with every candidate instead of passing silently. A namespaced id sent without its provider now names the real provider instead of a phantom one built from the vendor segment. Well-formed calls are never touched.
- **模型 id 自带厂商段时，泳道路由不再被拆错。** 泳道表条目渲染为 `provider/model`，但模型 id 本身可能含斜杠：`magpie/zhipu/glm-5.4` 的 provider 是 `magpie`，模型 id 是 `zhipu/glm-5.4`。此前的派发纪律称 model「绝不带前缀」，被理解成「把 `zhipu/` 剥掉」；DSH 对 provider 与 model 做精确匹配，对被剥段的 id 回以「当前子代理模型选择设置不允许」——尽管该路由其实已授权——这个拒绝又会把调用方推回隐式派发，泳道模型落空。现在纪律写明拆分规则（在第一个斜杠处拆，余下部分原样传递），预执行纠错会对拆错的调用（剥掉厂商段、把厂商段填进 provider、或把整格留在 `model` 里）给出拒绝并附上它唯一对应的已配置路由，覆盖 `subagent`、`subagent_fork` 与 `list_subagent_models`；对应多条已配置路由的 id 会被拒绝并列出全部候选，不再静默放行；带厂商段的模型 id 漏填 provider 时，提示的是真实的 provider，而不是拿厂商段拼出来的假 provider。格式正确的调用不受影响。
- **A fold no longer triggers a second, spurious fold on the next step.** A request already in flight at fold time can report a pre-fold prompt afterwards (including the observed 90,821-token case); cache buckets previously also carried over between requests, yielding 144,969 and 199,770 tokens (72.5% and 99.9% of a 200k window) for prompts of 55,433 and 110,234. Each accepted main dispatch now has a sequence and an estimate of the view it actually carried, including intact raw history when injection fails. The decision estimate always projects the sampled total minus its carried view plus the latest actual outbound view, retaining system, tool, and other non-view mass. It follows folds, newly applicable blocks, and raw history after a ledger ages out; an unknown carried estimate supplies no wire signal. From a fold commit until the next dispatch, the pressure tiers stay silent: the last outbound request's total and the captured view both describe the pre-fold history, so neither can trigger another pressure-tier fold in that window. Trim decisions and the watermark registry share sequence ordering, so an earlier response cannot overwrite a later request's sample; cache buckets move together with their request. The client badge and log retain the last paid prompt.
- **折叠后不再于下一步紧接着触发第二次误折叠。** 折叠时已在途的请求可能事后报告折叠前的提示（包括实测的 90,821 token 案例）；此前缓存桶还会跨请求残留，导致提示仅为 55,433 和 110,234 token 时，读数却为 144,969 和 199,770（200k 窗口的 72.5% 和 99.9%）。现在每个被接受的主请求均有派发序号及其实际携带视图的估计；注入失败但原始历史保持完整时也记录原始视图。决策读数始终按「样本总量减去当时携带的视图，加上最新实际出站视图」投影，并保留系统、工具等视图之外的体积，因此能跟随折叠、新变得适用的块以及 ledger 过期后的原始历史变化；携带视图估计未知时不提供 wire 信号。折叠提交后到下次派发前，各压力档保持静默：最近一次出站请求的总量与已捕获的视图描述的都是折叠前的历史，二者在该窗口内都不会再触发压力档折叠。折叠决策与水位线注册表共用序号顺序，较早请求的响应不能覆盖较晚请求的样本；缓存桶随所属请求整体更新。客户端徽标和日志仍显示最近一次付费提示。

## [1.12.0] — 2026-12-20

### Added

- **Two bundled advisory skills extend the doctrine's prime directive to *before* work starts.** `sharp-review` — adversarial review of an idea, plan, design, or decision: premise framing, at most 5 real weaknesses (each with the concrete failure scenario, the evidence that would settle it, and the cheapest fix), overlooked costs, alternative paths, a pre-mortem, and a proceed / fix-one-thing / stop verdict; when the idea was shaped in the current session it delegates a fresh-context reviewer (review lane). Annotated `verification_required`, pool `review`. `advisory-modes` — five in-session templates with a fixed output structure (clarify-first, backplan, expert-lens, decision-table, mine-the-material), unannotated so it stays out of the `[SWITCHMAN:SKILLS]` table. Neither is default behavior: both load only when named. Standing cost is two catalog lines per turn.
- **新增两个随包顾问技能，把规程的首要指令延伸到「动手之前」。** `sharp-review`——对想法、方案、设计或决策做对抗式评审：先框定前提，最多列 5 个真实弱点（各带具体失败场景、能判定它的证据、最便宜的补救），再看被忽略的、替代路径、事前验尸，以「继续 / 改一处再继续 / 停」收尾；被评内容是本会话形成的，则委派新鲜上下文的评审者（review 泳道）。标注 `verification_required`、泳道 `review`。`advisory-modes`——五个本会话完成、输出结构固定的模板（先澄清再回答、从目标倒推、行家视角、决策对比、挖干货），不带标注，不进 `[SWITCHMAN:SKILLS]` 表。两者都不是默认行为，只在点名后加载；每轮常驻成本只有技能目录的两行。

### Changed

- **Compatibility floor**: `engines.dsh` is now `>=0.3.0-rc.4` (was `>=0.2.2-rc.1`). 1.12.0 installs and activates only on DSH 0.3.0-rc.4 or newer, the version this release was verified on; on an older runtime the plugin manager reports the range as an unmet requirement and blocks installation and activation, so stay on 1.11.17 there. DSH evaluates the range with prereleases included: `0.3.0-rc.4`, `0.3.0`, and later prereleases such as `0.3.1-rc.1` all satisfy it.
- **兼容下限**：`engines.dsh` 提升至 `>=0.3.0-rc.4`（原 `>=0.2.2-rc.1`）。1.12.0 只在 DSH 0.3.0-rc.4 及更高版本（即本版本验证所用的运行时）上安装和启用；在更旧的运行时上，插件管理器会把该范围报告为未满足的要求并阻止安装与启用，请继续使用 1.11.17。DSH 评估范围时包含预发布版：`0.3.0-rc.4`、`0.3.0` 以及 `0.3.1-rc.1` 之类的后续预发布版都满足要求。

### Fixed

- **README**: the ten translations now carry the same content as the English README (they had drifted: missing sections and sentences, an outdated host-compaction note), and two stale facts in the English text are corrected (the default UI language, the package size).
- **README**：十份译文与英文版内容对齐（此前有漂移：缺整段、缺句子、宿主压缩说明过期），英文正文的两处过期事实（界面语言默认值、打包体积）已更正。

## [1.11.17] — 2026-12-18

### Fixed

- **The settings page lists models again on DSH 0.3.0-rc.** DSH 0.3.0-rc moved the model catalog from `sessionController.modelCatalog()` to the settings controller's `modelController.catalog()` (the `models` Remote namespace). The `/api/dsh-switchman/models` route only knew the old call, and its registry fallback read `info.models` off provider info — a field provider info does not carry — so every pool showed "No model provider currently advertises a model" / "No candidate models". The route now reads `modelController.catalog()` first, then the pre-0.3.0-rc `sessionController`, then lists each provider's models straight from the LLM registry (per-provider failures are isolated into `failures`); a source that is absent, throws, or answers a non-catalog shape defers to the next one instead of surfacing as an empty catalog.
- **修复 DSH 0.3.0-rc 下配置页派发池无模型可选的问题。** DSH 0.3.0-rc 把模型目录从 `sessionController.modelCatalog()` 迁到了设置控制器的 `modelController.catalog()`（`models` Remote 命名空间），而 `/api/dsh-switchman/models` 路由只认旧调用；其注册表回退又是从提供方信息上读 `info.models`（提供方信息并不携带该字段），于是每个池都显示「当前没有模型提供方公布模型 / 暂无候选模型」。现在路由优先读 `modelController.catalog()`，其次读 0.3.0-rc 之前的 `sessionController`，最后直接从 LLM 注册表逐个提供方列出模型（单个提供方的失败隔离进 `failures`）；某个来源缺失、抛错或返回非目录结构时，顺延到下一个来源，而不再表现为空目录。

## [1.11.16] — 2026-12-14

### Fixed

- **Session creation works again after the DSH 0.3.0-rc.1 upgrade.** The bundle used to override all four factory presets (standard / ptc / minimal / cordis), restating each preset's plugin list verbatim and extending the persona suffix with the switchman doctrine. DSH 0.3.0-rc.1 changed those factory presets (e.g. `@deepseek-ai/dsh-tool-office` was removed in favor of `dsh-tool-document`), so the stale replicas failed to compose and NO new session could be created on any of the four presets while the bundle was enabled. This release removes the whole override mechanism (see Changed), which both fixes the breakage and makes it impossible to recur.
- **修复 DSH 0.3.0-rc.1 升级后无法创建会话的问题。** 本插件原先整体覆盖四个出厂预设（standard / ptc / minimal / cordis）：逐字段复刻每个预设的插件列表，并把规程文本挂到 persona suffix 上。DSH 0.3.0-rc.1 变更了出厂预设（如 `@deepseek-ai/dsh-tool-office` 被 `dsh-tool-document` 取代），过时的复刻列表组合失败，导致启用本插件时四个预设都无法创建新会话。本版本直接移除整套覆盖机制（见 Changed），既修复了故障，也让这一故障类别不可能再发生。

### Changed

- **Preset decoupling: the bundle now carries ZERO preset overrides.** `cordis.patch.yml` is insert-only (just the bundle's own plugin row). The self-first orchestration doctrine — previously the persona-suffix extension inside every preset override — now mounts at runtime as the static, byte-stable `switchman:doctrine` systemPrompt section (order 10200, the `DEPLOYMENT_PERSONA_SUFFIX` slot the suffix used to occupy; `host/doctrine.js`, text byte-identical to the old suffix, so rendered prompt bytes are unchanged). It reaches every session regardless of preset, custom presets included, and a DSH preset upgrade can never break session creation again. The Web-preset-editor consequence also disappears: user-saved presets keep their full shape, with no bundle layer left to replace `config.plugins`.
- **预设解耦：bundle 不再携带任何预设覆盖。** `cordis.patch.yml` 只保留 insert 行（本插件自己的插件行）。原先随每个预设覆盖注入的自优先编排规程，改为运行时挂载为静态、字节稳定的 `switchman:doctrine` systemPrompt section（order 10200，即原 persona suffix 所在的 `DEPLOYMENT_PERSONA_SUFFIX` 槽位；文本在 `host/doctrine.js`，与旧 suffix 逐字节一致，渲染字节不变）。规程覆盖所有会话，自定义预设同样生效，DSH 预设升级不再可能破坏会话创建。网页预设编辑器的遗留问题也随之消失：用户保存的预设保持完整形态，不再有 bundle 层整体替换 `config.plugins`。
- **The compaction `auto: false` arbitration is retired with the overrides.** DSH's automatic compaction (step-pressure line, overflow retry, model-switch pricing) runs again as factory behavior — the safety net behind the trim layer's earlier, deterministic fold ladder. The trim layer already defends host-compaction epochs (baseline re-arm on a compacted history; folding pauses under an open compaction lock), so the two coexist; manual `/compact` and the watermark force-tier handover (which borrows that manual path) are untouched.
- **压缩 `auto: false` 仲裁随预设覆盖一并退役。** DSH 的自动压缩（步间压力线、溢出重试、切换模型时的压缩）恢复为出厂行为，作为裁剪层更早、确定性折叠梯队之后的兜底。裁剪层已内建对宿主压缩 epoch 的防御（压缩后重锚基线；压缩锁打开期间暂停折叠），两者可共存；手动 `/compact` 与水位 force 档交接（借用的正是手动路径）不受影响。
- **Badge copy and package description updated** to describe runtime injection instead of the four built-in presets (all 11 UI dictionaries), plus `locale/en.json` / `locale/zh.json` meta descriptions.
- **徽章文案与包描述更新**为「运行时注入」表述（全部 11 份界面字典），以及 `locale/en.json` / `locale/zh.json` 的 meta 描述。

### Removed

- The four factory-preset overrides (and with them the per-preset snapshot tooling): `scripts/snapshot-presets.mjs`, `scripts/dsh-app-source.mjs` consumers for preset comparison, the committed snapshots under `scripts/fixtures/dsh-presets/`, the `compaction-arbitration` test suite, and the shipped-engine drift guard in `validate.mjs`. `validate.mjs` now pins the decoupling invariant itself: the patch must carry exactly one insert row and ZERO overrides, and the doctrine section must be mounted (`switchman:doctrine`, order 10200, `interpolate: false`). New `doctrine-section` test suite covers the text shape, the mount, fail-open registration, and the kept handover-borrow path.
- 移除四个出厂预设覆盖（以及随之而来的预设快照工具）：`scripts/snapshot-presets.mjs`、`scripts/dsh-app-source.mjs` 中用于预设比对的消费方、`scripts/fixtures/dsh-presets/` 提交的快照、`compaction-arbitration` 测试套件，以及 `validate.mjs` 中的引擎 drift guard。`validate.mjs` 现在直接锁定解耦不变量：patch 必须恰好一条 insert 行、零覆盖，且 doctrine section 已挂载（`switchman:doctrine`、order 10200、`interpolate: false`）。新增 `doctrine-section` 测试套件覆盖文本形态、挂载、fail-open 注册与保留的交接借用路径。

## [1.11.15] — 2026-12-09

### Changed

- **The settings page is now tabbed, and every tab saves on its own.** The single long form became seven tabs — General (interface + language preferences), Dispatch (six pools), Intent (capability ranking + enforcement), Constraints, Watermark, Trim, Teams — one functional group per tab. Each tab has its own Save button in a bar that is pinned to the bottom of the pane, and the tab list is pinned to the top, so both stay in view however long the active tab is. Save writes only the current tab's fields (the optimistic-concurrency fence still sends the full loaded snapshot); the other tabs keep their unsaved drafts, and a dot on a tab marks unsaved edits. Discard gives up the current tab's changes only; after a 409 conflict it still resets the whole page, as the status line says. The active tab is in-memory only. Tabs follow the WAI-ARIA tabs pattern (arrow keys, Home/End). New controls (tabs, save bar, primary button) match DSH's native 34px spec; existing row controls are unchanged.
- **设置页改为页签式，每个页签独立保存。** 原来的单页长表单拆成 7 个页签——通用（界面 + 语言偏好）、派发（六个泳道）、意图（能力排序 + 执行模式）、约束、水位、裁剪、团队——一类功能一个页签。每个页签有自己的保存按钮，位于吸底保存栏；页签栏同时吸顶，无论当前页签多长，顶栏与保存按钮都始终可见。保存只写当前页签的字段（乐观并发围栏仍传整份加载快照），其他页签的未保存草稿保留，页签上的圆点标记未保存的更改。「放弃」只放弃当前页签；409 冲突后仍整页重置，状态栏会明示。当前页签仅存于内存。页签遵循 WAI-ARIA tabs 键盘模式（方向键、Home/End）。新增控件（页签、保存栏、主按钮）对齐 DSH 原生 34px 规格，现有行控件不变。
- **Dispatch pool rows are a single-line four-column grid.** After the tab split the pool cards are narrower; the selected-model row is now a fixed grid (index / model name / effort select / action buttons) that never wraps and never squeezes the native `<select>`. Columns 3–4 use `max-content` instead of `auto`, which had stretched the select to ~240px and left a blank gap after the buttons.
- **派发池已选行改为单行四列 grid。** 页签化后池卡片变窄；已选模型行改为固定 grid（序号 / 模型名 / 档位下拉 / 操作按钮），任何宽度下都不换行、不压扁原生 `<select>`。第 3、4 列用 `max-content` 而非 `auto`——后者曾把下拉撑到约 240px 并在按钮后留白。

### Fixed

- **Switching the interface language no longer blanks the settings page.** The first edit on the page (a language pick included) threw `ReferenceError: discard is not defined` at render time and React unmounted the whole tree. Root cause was an internal refactor that dropped the `discard` function's declaration line while every syntax-only check stayed green.
- **切换界面语言不再导致设置页整页空白。** 页面上第一次编辑（包括切换语言）在渲染时抛出 `ReferenceError: discard is not defined`，React 卸载整棵树。根因是内部重构误删了 `discard` 函数的声明行，而仅做语法检查的测试全部通过。
- Button and tab styles no longer use the `font` shorthand, which reset `fontWeight` and collided with the primary button's and the active tab's weight on rerender.
- 按钮与页签样式不再使用 `font` 简写——它会重置 `fontWeight`，在重渲染时与主按钮、选中页签的字重冲突。

### Added

- Two regression tests that would have caught the blank-page bug: a real-render interaction test (jsdom + React: seven tabs, every UI locale through the real `<select>`, Discard, tab-scoped Save payload and fence) and a binder-level check that `client.js` references no undeclared name. Both load their devDependencies (react, react-dom, jsdom, typescript) dynamically and skip when those are not installed; the package keeps zero runtime dependencies. `settings-fields-parity` now also asserts that the tab groups partition the editable field set exactly (every field owned by exactly one tab) and that every tab label resolves in all 11 dictionaries.
- 新增两个本可拦住空白页 bug 的回归测试：真实渲染交互测试（jsdom + React：7 个页签、经真实 `<select>` 切换全部界面语言、放弃、按页签保存的载荷与围栏）和 `client.js` 无未声明名引用的绑定级检查。两者的 devDependencies（react、react-dom、jsdom、typescript）均为动态加载、未安装时跳过；包仍保持零运行时依赖。`settings-fields-parity` 现在还断言页签组恰好划分全部可编辑字段（每个字段恰属一个页签），且每个页签标签在全部 11 份字典中都有文案。

## [1.11.14] — 2026-11-30

### Fixed

- **Dock chip 「决策」 segment now updates the instant a decision commits** instead of waiting for the 15 s fallback poll. With intent routing ON and the model set to "auto", the routed model was already in use while the chip's `决策 <model>` segment still showed the previous turn: a slow classifier (up to 60 s) or a non-composer send (goal auto-continuation, schedule, retry) outlived every burst catch-up (capped at 4 s), so the chip stayed stale until the next poll tick.
  - Host: the auto adapter bumps a per-session monotonic `eventSeq` the moment the decision is written (`host/intent.js`); `intent-state` carries it; a new `GET /api/dsh-switchman/intent-events?session=&after=` long-poll route parks a waiter (≤25 s hold, aborted on socket close) that answers the instant the seq moves — on a committed decision, `intent-reset`, or session disposal. Same `guard` trust fence as every other route.
  - Client: `IntentDockEntry` keeps one parked long-poll and re-reads `intent-state` the moment it answers; snapshots are ordered by `eventSeq` so a stale in-flight fetch can never roll a fresher pushed one back. The long-poll is aborted on unmount / session switch; the 15 s poll and send-burst catch-ups remain as the fallback when the hold fails.
  - 决策模型现在在决策提交的瞬间刷新（Host 长轮询推送），不再依赖 15 秒兜底轮询。

## [1.11.13] — 2026-11-30

### Changed

- The db-query skill now carries an authoritative "Script location" section (skills/db-query/SKILL.md): the base directory reported by the skill result (`resourceBase.path`) is the only home of the built-in scripts; disk-wide discovery (`find`-based path guessing) and executing copies found under backup, upgrade, or plugin-cache directories are forbidden; when the path is no longer in context — for example after context folds in long sessions — the skill must be re-loaded instead of searching the filesystem. Prompted by a 2026-11-30 incident in which folded sessions lost the reported path, the model searched the disk, surfaced stale September zcode-backup copies of the skill, and nearly ran them.
- db-query 技能现在带有权威的「脚本位置」章节（skills/db-query/SKILL.md）：技能返回的 base directory（`resourceBase.path`）是内置脚本唯一所在；禁止全盘搜找（`find` 式猜路径）、禁止执行备份/升级/插件缓存目录里的副本；路径不在上下文中（例如长会话经上下文折叠后）时必须重新加载技能而非搜文件系统。起因是 2026-11-30 的一起事故：折叠后的会话丢失了返回路径，模型转而搜盘，命中 9 月 zcode 备份里的旧技能副本并险些执行。

## [1.11.12] — 2026-11-30

### Changed


### Changed

- The per-session `session route:` line now adapts to the session model's declared image-input capability (host/dispatch.js): a fire-and-forget probe resolves the route through the llm service (`resolveModelInfo`, receiver-bound, 10-min TTL memo, 5 s abort) and, once the verdict is known, the line appends either "read images in-session with read_image — vision-lane dispatch is unnecessary" when `inputModalities` includes `image` (or is undeclared — fail-open, mirroring the vision gate) or "delegate image reading to the vision lane" when the adapter declares text-only input. While the probe is pending or the llm service is absent, the line keeps its exact legacy bytes, so per-turn tail payloads stay byte-stable and no prompt-cache prefix is invalidated. Covered by `scripts/test/session-image-capability.test.mjs`.
- 每轮尾注的 `session route:` 行现在会适配本会话模型的图像输入能力（host/dispatch.js）：fire-and-forget 探针经 llm 服务解析路由（`resolveModelInfo`，receiver-bound，10 分钟 TTL 记忆，5 秒中止），判定已知后在行尾追加指引——`inputModalities` 含 `image`（或未声明，fail-open，与 vision 闸一致）时提示「会话内用 read_image 读取图片，无需派 vision 泳道」；适配器声明纯文本输入时提示「把图像读取交给 vision 泳道」。探针在途或 llm 服务缺失时该行保持与旧版完全相同的字节，逐轮 tail payload 字节稳定，不失效任何 prompt 缓存前缀。由 `scripts/test/session-image-capability.test.mjs` 覆盖。


- Self-first orchestration (maintainer decision; host/teams.js `## 1` rewrite): the default is now to work in THIS session, and delegation is the exception. The section is retitled "Act in This Session by Default; Delegate Only for Context Hygiene or a Second Perspective" and names exactly two delegable classes — (a) context hygiene (bulk low-value ingestion such as large logs / dependency trees / data dumps, noisy or risky side effects better isolated, wide sweeps whose raw output would bury the thread's key facts) and (b) a second perspective (independent review, adversarial falsification, a capability this session's model lacks). Task weight, reading volume, file count, context pressure, and base-guidance suggestions are explicitly NOT reasons, and the section decides where they conflict; parallelism alone is not a trigger. Rationale: with automatic trimming, context length is no longer the bottleneck, while this session holds the user's intent, the facts read so far, every decision's rationale, and a warm prompt cache — none of which a child starts with. The 2026-11-21 "symmetric" text is retired because its heavy-work tie-breaker still routed heavy work to a child and its trigger list swept ordinary investigations (uncertain-location searches, multi-file investigations, large refactors, recon) into delegation. Integration of returned results is now spelled out: self-contained prompts carrying established facts, a fresh (never forked) context for any child meant to judge this work, and THIS session reconciling child conclusions against what it already knows.
- 自优先编排（维护者决策；host/teams.js `## 1` 重写）：默认改为在本会话内完成工作，委派成为例外。标题改为「默认在本会话内完成；仅为上下文卫生或第二视角委派」，只列两类可委派情形——(a) 上下文卫生（大量低价值摄取，如大日志/依赖树/数据转储；最好隔离的高噪声或高风险副作用；原始输出会淹没线程关键事实的大范围扫描）；(b) 第二视角（独立审查、对抗性证伪、本会话模型不具备的能力）。任务再重、读得再多、涉及文件再多、上下文压力再大、宿主基础指引建议派 subagent，都被明确列为非理由，冲突时以本节为准；单纯可并行也不是触发条件。理由：有自动折叠后上下文长度不再是瓶颈，而本会话持有用户意图、已读事实、每个决策的理由以及温热 prompt 缓存——这些子会话一个都没有。2026-11-21 的「对称」文本退役，因为其重活 tie-breaker 仍把重活推向子会话，触发清单又把常规调查（位置不确定的搜索、多文件调查、大型重构、侦察）一并扫入委派。新增对结果整合的要求：自足 prompt 携带已知事实；用于评判本工作的子会话拿全新上下文（绝不 fork）；由本会话把子结论与已知信息对照核实后再采纳。

- Tiered verification defaults to in-session (cordis.patch.yml `## 3`): "Changes >20 lines or touching multiple call sites: hand to a tester" is retired. The standard is now to verify in this session (run the relevant tests, checks, and a repro of the changed behavior — the author holds the full picture of what changed and why; this is the standard, not a downgrade). A tester is dispatched only when an independent perspective adds information the author cannot supply: changes to core / security / data-consistency logic, or a change whose blast radius reaches code this session has not read. The independent-reviewer rule (>300 lines or core / security / data consistency) is unchanged, and skipping a REQUIRED tester or reviewer must still be declared explicitly.
- 分级验证默认在会话内完成（cordis.patch.yml `## 3`）：退役「改动 >20 行或触及多个调用点即交 tester」。标准做法改为在本会话内验证（跑相关测试与检查、复现被改行为——作者掌握改动全貌与原因，这是标准而非降级）。仅在独立视角能提供作者给不出的信息时才派 tester：改动核心/安全/数据一致性逻辑，或影响面触及本会话未读过的代码。独立 reviewer 规则（>300 行或核心/安全/数据一致性）不变，跳过「必须」的 tester 或 reviewer 仍须显式声明。

- Watermark copy no longer nudges toward delegation (host/context-watch.js): the soft-tier line used to say "prefer delegating ingestion-heavy work ... over reading more context yourself", and the hard-tier read-budget notices offered "delegate the remaining reading". Under self-first policy, context pressure is answered by narrowing the reads and persisting conclusions, not by moving the work out: the soft line now asks for targeted ranges over whole files and intermediates under `.dsh-switchman/` (it may still name the one narrow delegable case — bulk low-value ingestion that would bury key facts), the dynamic-cost variant asks for targeted reads, and the read-budget notices say "narrow the remaining reading to targeted ranges". The head protocol paraphrase follows suit. Head bytes change, so existing sessions invalidate their prompt-cache prefix once on upgrade (a normal release cost). The protocol texts stay digit-free (cache-stability invariant).
- 水位文案不再推向委派（host/context-watch.js）：软档原为「优先把摄取量大的工作委派出去……而不是自己读更多上下文」，硬档读预算提示则提供「把剩余阅读委派出去」。自优先策略下，上下文压力的应对是收窄读取并持久化结论，而不是把工作挪走：软档现改为要求「定向范围而非整文件、中间结论落在 `.dsh-switchman/`」（仍可点名唯一那类可委派的窄情形——会淹没关键事实的大量低价值摄取），动态成本变体要求定向读取，读预算提示改为「把剩余阅读收窄到定向范围」。头部协议释义同步调整。头部字节有变化，升级后既有会话的 prompt 缓存前缀会失效一次（正常发版代价）。协议文本保持无数字（缓存稳定性不变量）。

- The soft tier is now relative to the session-start baseline (host/context-watch.js): the first wire-domain measurement of a session is recorded once as its baseline, and the soft line becomes `max(wmSoftTokens, baseline + 20000)`. Before, an ordinary session (system prompt + tool schemas ≈ 80k on the wire) read "soft tier" from its very first turn, so the narrowing directive sat on almost every session permanently. Hard and force keep their absolute lines; a baseline above the session's later count is never lowered (a fold does not re-anchor it), so the line does not flap. A baseline whose raised line reaches past hard is simply shadowed by the hard tier. `wmSoftTokens` keeps its meaning as the absolute floor. Fail-open: an unreadable baseline falls back to the absolute line. The baseline is per process: a session resumed after a DSH restart re-baselines at its resumed count, so a resumed session is not pinned to the soft line from its first turn either.
- 软档改为相对会话起点基线（host/context-watch.js）：会话的首次 wire 域测量值一次性记录为基线，软档线变为 `max(wmSoftTokens, 基线 + 20000)`。此前普通会话（系统提示词 + 工具 schema 在 wire 上约 80k）从第一轮起就读到「soft tier」，收窄指令几乎常驻每个会话。硬档与强制档保持绝对线；基线高于会话后来的计数时不会下调（折叠不会重锚），因此该线不会抖动。基线抬升后的线越过硬档时，直接被硬档遮蔽。`wmSoftTokens` 仍是绝对下限。失败开放：基线不可读时回退到绝对线。基线按进程记录：DSH 重启后恢复的会话以其恢复时的计数重新取基线，因此恢复的会话同样不会从第一轮起就被钉在软档线上。

- Teams trigger text aligned with self-first in every variant (host/teams.js): (1) the constraints-OFF pair used to be the most aggressive text in the bundle — "ALL child delegation defaults to Agent Teams … judge and trigger autonomously, without asking the user again" — contradicting `## 1` head-on; it now states that recognition is off, that `## 1` alone judges whether to delegate, and that a team is the preferred channel only when the user asks or when a `## 1` (a)/(b) case genuinely needs standing members with a shared board. (2) The same aggressive pair was also what the internal-error fail-open catch fell back to; the catch now falls to the static not-hit text (`constraintsEnabled: true, hitTags: []`), which depends on no classifier verdict. (3) On a structural-tag hit, "child delegation defaults to Agent Teams — assemble autonomously" is retired: a hit means the structural precondition is met, `## 1` still decides whether to delegate, and the team is the preferred channel once it does. (4) The miss line's "is the default delegation path" is scoped to "when ## 1 warrants delegation … is the default channel". Item (4) changes default-path head bytes (released together with the `## 1` rewrite, so no extra cache invalidation); (1)–(3) only touch the OFF/fail-open path and the hit tail delta.
- 团队触发文案在所有变体下对齐自优先（host/teams.js）：(1) 约束识别 OFF 的那对文案曾是包内最激进的文本——「所有子委派默认走 Agent Teams……自主判断并触发，无需再问用户」——与 `## 1` 正面矛盾；现改为声明识别已关闭、是否委派仅由 `## 1` 判断、团队仅在用户要求或 `## 1` (a)/(b) 情形确实需要带共享看板的常驻成员时才是优先通道。(2) 内部错误的 fail-open 回退此前也落在这对激进文案上；现改为落到静态未命中文本（`constraintsEnabled: true, hitTags: []`），不依赖任何分类器判定。(3) 结构标签命中时退役「子委派默认走 Agent Teams——自主组建」：命中只表示结构前提满足，是否委派仍由 `## 1` 决定，决定委派后团队才是优先通道。(4) 未命中行的「是默认委派路径」收窄为「当 `## 1` 认可委派时……是默认通道」。第 (4) 项改动默认路径的头部字节（与 `## 1` 重写同版发布，不额外失效缓存）；(1)–(3) 只触及 OFF/fail-open 路径与命中的尾部增量。

- Stale doc comments fixed: host/config.js, host/constraints.js (`constraintsEnabled` said "default false"; it has defaulted to true since 2026-11-20), index.js, and host/teams.js no longer describe the `## 1` block as "delegate-by-default". AGENTS.md and all eleven READMEs realign with the new policy (the "one-off single-point investigations go to a subagent" clause is retired), and the settings-page help text (client.js, zh + en) describes the self-first doctrine.
- 陈旧文档注释修正：host/config.js、host/constraints.js（`constraintsEnabled` 写的是「默认 false」，实际自 2026-11-20 起默认为 true）、index.js 与 host/teams.js 不再把 `## 1` 块描述为「默认委派」。AGENTS.md 与全部十一个 README 对齐新策略（退役「一次性单点调查走 subagent」子句），设置页帮助文案（client.js，中英）改为描述自优先规程。

- Intent classifier prompts sharpened (host/intent.js, classifier side only — no main-session prompt bytes change): (1) the system prompt now defines `confidence` as how sure the classifier is that the best candidate is clearly better than the CURRENT model for the next reply, not how sure it is about the topic. The number gates a route switch inside the cache window (`decideRoute`, threshold 80), and a small model otherwise reports topic certainty, which runs high exactly when the newest message is trivial. (2) A mid-task guard joins the tie-break hint and is shared by the chat and systemone inputs (`CLASSIFIER_ROUTE_HINT`): when the recent conversation is in the middle of a task, the lane serving that task is kept even if the newest message alone looks casual — a confident mid-task switch to the casual lane and back evicts the strong model's prompt cache. Tests pin both halves and capture the systemone payload with a stubbed fetch (that path previously had no coverage).
- 意图分类器提示词收窄（host/intent.js，仅分类器侧——主会话注入文本零字节变化）：(1) 系统提示词现在把 `confidence` 定义为「最优候选明显优于**当前**模型、适合下一条回复」的把握，而非对话题的把握。该数字是缓存窗口内切模型的门槛（`decideRoute`，阈值 80），而小模型自报的原本是话题确定性——恰在最新一条消息很琐碎时偏高。(2) 中途任务护栏并入 tie-break 提示，chat 与 systemone 两路输入共享同一常量（`CLASSIFIER_ROUTE_HINT`）：最近对话处于任务中途时，即使最新一条消息单独看像闲聊，也保持服务该任务的道次——任务中途自信地切到 casual 道次再切回，会把强模型的 prompt 缓存逐掉。测试钉住两半文本，并用 stub fetch 截获 systemone 载荷（该路径此前无覆盖）。

### Fixed

- Settings page (client.js): the eight locale dictionaries (ja, ko, de, es, fr, it, pt, ru) gained the 56 UI strings they had been missing, so option labels and help texts of the intent / watermark / hand-off groups render translated instead of silently falling back (zh-TW already carried all of them). Pool lane rank rows switched from a fixed four-column grid to a wrapping flex row: narrow panels no longer squeeze the route name into a sliver — the label claims its line and the effort select never shrinks.
- 设置页（client.js）：八个语言字典（ja、ko、de、es、fr、it、pt、ru）补齐了此前缺失的 56 条 UI 文案，意图/水位/交接分组的选项标签与帮助文本不再静默回退（zh-TW 此前已齐备）。池泳道路由行由固定四列网格改为可换行的 flex 行：窄面板不再把路由名挤成细缝——标签独占整行，effort 下拉不再被压缩。

## [1.11.11] — 2026-11-22

### Fixed

- Saves work again (regression shipped in 1.11.10): the edit-feedback release added `editFeedbackEnabled` to the Host's required boolean list, the form state, and the settings UI, but omitted it from the save payload's `desired` construction. The Host's `coerceValues` strict-requires every `BOOLEAN_FIELDS` entry, so ANY save was rejected with 400 "invalid values payload" ("This deployment did not accept these values") and nothing was ever written. `desired` now sends `editFeedbackEnabled`; proven against the live validator (payload without the field → null, with it → accepted, POST → 200).
- 修复保存必失败（1.11.10 引入的回归）：edit-feedback 版本把 `editFeedbackEnabled` 加进了宿主必填布尔清单、表单状态与设置界面，却漏加进保存载荷的 `desired` 构造。宿主 `coerceValues` 严格要求 `BOOLEAN_FIELDS` 每一项，因此任何保存都被 400 "invalid values payload"（“本部署没有接受这些值”）拒绝，什么都没写入。`desired` 现在发送 `editFeedbackEnabled`；已用装机校验器实测证明（缺字段 → null，补上 → 接受，POST → 200）。
- Out-of-range numbers are gated in two layers: besides the raw-text overlay check, the COMMITTED draft value itself is bounds-checked (`numberInvalid`), so an out-of-range number shows a persistent red row with the allowed range and blocks saving, instead of silently failing at the Host with 400. `save()` additionally re-checks the aggregate `invalid` flag as defense in depth.
- 越界数字改为两层门禁：除输入框原始文本校验外，已提交的草稿值本身也做上下限检查（`numberInvalid`），越界数字会持续红框并显示允许范围、阻止保存，而不是静默地在宿主侧 400 失败。`save()` 内部额外复检聚合 `invalid` 标志作为纵深防御。
- Half-edited rows no longer reject the whole save: pool routes, effort entries, and the model rank are trimmed and rows with empty keys are dropped client-side, mirroring the Host's `cleanRoute` / `cleanEffortEntry` coercers, so an in-progress row cannot 400 the payload.
- 半编辑行不再拖垮整次保存：泳道路由、effort 条目与 modelRank 在客户端完成 trim 并丢弃键为空的行，与宿主 `cleanRoute` / `cleanEffortEntry` 强转逻辑对齐，编辑到一半的行不会再导致整包 400。
- Failed saves surface the Host's rejection reason: the error line appends the server `error` detail when a 4xx/5xx body carries one (e.g. "… (invalid values payload)"); transport-level failures keep the generic text.
- 保存失败时透出宿主拒绝原因：4xx/5xx 响应体携带 `error` 时，错误行会追加该详情（如 “… (invalid values payload)”）；传输层失败仍显示通用文案。

## [1.11.10] — 2026-11-21

### Added

- Edit-tool feedback watcher (`host/edit-feedback.js`, config `editFeedbackEnabled`, default on): a `tools/post-execute` listener rewrites native `edit` / `str_replace_editor` miss failures (`FS_EDIT_NOT_FOUND` / `FS_AMBIGUOUS_EDIT`) into self-contained corrective feedback — per-match excerpts with the file's exact text (±2 lines, bounded), the failure class (verbatim / whitespace-drift / indent-drift / multi-hit / zero-hit), the correct retry recipe (extend the anchor; `replace_all` suggested only for `edit`), and a loop-guard escalation after 3 same file+class failures ("switch strategy"). Classification is memory-only (whitespace/indentation-flexible ladder, aider-style) and NEVER writes to disk; the whole listener fails open (any internal error passes the original failure through untouched) and fires only on already-failing calls. The preset-patch doctrine suffix gains a "Native Edit Discipline" section for the same failure class.
- 编辑回喂 watcher（`host/edit-feedback.js`，配置 `editFeedbackEnabled`，默认开）：一个 `tools/post-execute` 监听器把原生 `edit` / `str_replace_editor` 的未命中失败（`FS_EDIT_NOT_FOUND` / `FS_AMBIGUOUS_EDIT`）改写为自足纠正反馈——逐处摘录文件精确文本（±2 行、有界）、失败分类（verbatim / 空白漂移 / 缩进漂移 / 多处命中 / 零命中）、正确重试配方（扩大锚点；仅 `edit` 建议 `replace_all`），以及同文件同类失败 3 次后的循环守卫升级（“换策略”）。分类仅在内存中进行（空白/缩进宽容阶梯，aider 式），绝不写盘；监听器整体失败开放（任何内部错误原样透传原始报错），且只在已失败的调用上触发。预设补丁规程 suffix 同步新增「原生编辑纪律」一节。

### Changed

- Delegation doctrine recalibrated for the trimming era (host/teams.js `## 1` rewrite): the delegate-by-default block loses its context-bloat rationale (context trimming already keeps session growth survivable) and its hard <200-lines-read / <50-lines-change thresholds. Delegation is now justified by structural advantages — a fresh child context, a different model/effort lane (independent perspective), parallelism, blast-radius isolation — with symmetric trigger lists: delegate for perspective-switch work (independent review, falsification, design/smoke testing), conclusion-only deliverables (mechanical batches, recon to the economy lane first, multi-file investigations, large refactors), and parallel/isolated work; act directly for tight iterate-and-probe loops, detail-bearing edits, and trivia; a heavy/light tie-breaker replaces the numeric thresholds. Byte-stable head injection is unchanged (teamsMode OFF still renders zero bytes).
- 委派规程面向裁剪时代重校准（host/teams.js `## 1` 重写）：「默认委派」块不再以上下文膨胀为由（上下文裁剪已保证会话增长可存活），并移除「读 <200 行 / 改 <50 行」的硬阈值。委派改以结构性优势为由——全新子上下文、不同模型/effort 泳道（独立视角）、并行、爆炸半径隔离——并给出对称触发清单：视角切换类工作（独立审查、证伪、设计/冒烟测试）、只需结论的交付（机械批量、侦察优先走 economy 泳道、多文件调查、大型重构）、可并行或需隔离的工作一律委派；紧耦合试探循环、承载后续价值的细节编辑、琐事直接自己做；以重/轻决胜规则取代数字阈值。头部字节稳定注入不变（teamsMode 关闭仍渲染零字节）。

- Cache-safe prompt injection (internal restructure; injected doctrine bytes and per-turn content are unchanged on current hosts): every turn-dynamic prompt block — the PTC ledger clause, constraint hits with the matched-skills table, pool feedback and pool-differentiation tables, the dispatch session-route line, the team-constraint hit delta, and the one-shot language-ask guidance — now travels in a per-turn "Current runtime context snapshot" delivered via tail context entries (fixed orders 300–370), while the head system-prompt sections keep only byte-stable doctrine, so the provider prompt-prefix cache is preserved across turns instead of being invalidated every step. New static English anchor lines replace the removed head payloads; on hosts without the context API the exact legacy head embedding is reproduced (the only visible difference there: the unconfigured-language ask guidance gains a leading blank line).
- 缓存安全 prompt 注入（内部重构；当前 host 上注入的规程字节与每轮内容均不变）：所有逐轮动态块——PTC 台账子句、约束命中与匹配技能表、pool 反馈与 pool 差异化表、dispatch 会话路由行、团队约束命中 delta、一次性语言偏好询问指引——改为通过尾部 context entry（固定顺序 300–370）以每轮 "Current runtime context snapshot" 投递；头部 system prompt section 只保留字节稳定的 doctrine，provider 的 prompt 前缀缓存得以跨轮保留，不再每步失效。被移除的头部 payload 换为静态英文锚点行；在无 context API 的旧 host 上精确复现原有头部内嵌（唯一可见差异：未配置语言时的询问指引多一个前导空行）。

### Removed

- The preset-patch doctrine suffix drops the "Hash-Anchor Edit Discipline" section: it described the `dsh-better-edit` tool surface (batch_edit, 3-char anchors, `E_*` codes), which is no longer installed in any maintained profile. The native `edit`/`str_replace_editor` fail-closed surface and the [SWITCHMAN:TRIM] fold-anchor protocol are untouched; a native-edit discipline section may follow once the edit-feedback watcher lands.
- 预设补丁规程 suffix 移除「哈希锚点编辑纪律」一节：其描述的是 `dsh-better-edit` 工具面（batch_edit、3 字符锚点、`E_*` 错误码），该插件已从维护中的 profile 卸载。原生 `edit`/`str_replace_editor` 的 fail-closed 面与 [SWITCHMAN:TRIM] 折叠锚点协议不受影响；原生编辑纪律一节待编辑回喂 watcher 落地后补上。

### Fixed

- Soft-tier watermark wording disambiguated (host/context-watch.js): the static soft line said "prefer delegating lightweight work", which collided literally with the delegation doctrine's tie-breaker "for light work, act" introduced by the 2026-11-21 recalibration. The line now targets **ingestion-heavy work** — bulk reading with a small captured result, details staying actionable via the child's report — and the byte-stable protocol paraphrase was synced ("prefer delegation of bulk reading"). teams.js's "light work" clause is untouched; the two now label complementary halves. Injected text stays English, byte-stable, and number-free (51 tests pass across trim-ladder / trim-loop / cache-stability / teams-doctrine / context-watch-dynamic).
- 软水位措辞消歧（host/context-watch.js）：静态软水位行原为 "prefer delegating lightweight work"，与 2026-11-21 重校准引入的委派决胜规则 "for light work, act" 字面相撞。现改为指向**摄入密集型工作**——批量读入、捕获结果小、细节经子代理报告仍可取用——字节稳定的协议转述行同步改为 "prefer delegation of bulk reading"。teams.js 的 "light work" 子句保持不动，两者现在标注互补的半区。注入文本保持英文、字节稳定、无数字（trim-ladder / trim-loop / cache-stability / teams-doctrine / context-watch-dynamic 共 51 个测试通过）。

- All eleven READMEs realigned with the 2026-11-21 doctrine recalibration: the point-4 parenthetical drops "delegate by default" in the nine translated editions (the advantage-first copy had only reached README.md and README.zh.md), and every edition's team-formation trigger list — "bulky self-contained work, a high main-context watermark, a need for role separation" — is replaced by the actual §5 semantics: each turn is scored against the three structural constraint tags (parallelizable subtasks / permission boundaries / capability gaps); at least two firing assembles a resident team autonomously, otherwise plain subagent dispatch stays the default path and teams assemble only on an explicit request.
- 全部 11 个语言版 README 与 2026-11-21 规程重校准对齐：要点 4 的括注在 9 个译本里去掉「默认委派」（按优势委派的新文案此前只同步到了 README.md 和 README.zh.md）；「量大自包含、主上下文水位已高、需要角色分离」的旧组队触发列表在全部版本里替换为 §5 的真实语义——每轮按三个结构性约束标签（可并行子任务 / 权限边界 / 能力缺口）判定，命中至少两个才自主拉起常驻团队，未命中则无状态 subagent 单发仍是默认路径，团队只在明确要求时组建。

## [1.11.9] — 2026-11-20


### Changed

- Factory defaults promoted to the maintainer-desktop calibration: twelve non-model switches default on (handoff split, cost profile, trim budget gates, dynamic watermark + cache-adaptive, teams mode, constraints, pool feedback, dispatch stats, pool differentiation, trim verbose log) and `trimIncrementTokens` 45000 → 55000.
- 出厂默认晋升为维护者桌面校准值：12 个非模型开关默认开（handoff split、cost profile、trim budget gates、动态水印 + cache-adaptive、teams mode、constraints、pool feedback、dispatch stats、pool differentiation、trim verbose log），`trimIncrementTokens` 45000 → 55000。
- Documentation and seed mirrors caught up with the promotion: the preset patch seed's `trimIncrementTokens` moves to 55000, the trim loop's fail-open fallbacks (increment 25000/45000 → 55000, pressure 65 → 45, emergency 95 → 90) match the schema again, all eleven READMEs flip the Agent Teams "off by default" copy to on-by-default and the increment figures to 55000, and docs/context-trim.md's gate table is recalibrated (values + current config.js line refs). A new parity test (`preset-patch-parity.test.mjs`) pins the patch seed and every trim fallback to the schema defaults so these mirrors cannot drift silently again.
- 文档与种子镜像跟上晋升：预设补丁种子的 `trimIncrementTokens` → 55000；trim 循环的 fail-open 兜底（increment 25000/45000 → 55000、pressure 65 → 45、emergency 95 → 90）重新与 schema 对齐；11 个语言版 README 的 Agent Teams「默认关闭」文案翻转为默认开、增量数字改 55000；docs/context-trim.md 闸门表重新校准（数值 + 最新 config.js 行号引用）。新增 parity 测试（`preset-patch-parity.test.mjs`）把 patch 种子与全部 trim 兜底钉在 schema 默认值上，杜绝再次静默漂移。

### Fixed

- All eleven READMEs and docs/context-trim.md realigned with actual behavior (audited against `host/config.js`, `host/context-trim/`, the client settings page and the real npm pack): the trim tier count (three → four tiers plus the 55000-token budget line), the enforcement enum (`off`/`advice`/`force`, not "auto"), the classifier kinds (`chat` / `systemone`), the ✕ reorder button, the localized "Switchman" sidebar label, the measured wire sawtooth on the 150k window (≈97.5k ↔ ~25k), the advisory nudge throttles (120 s default / 45 s critical band, `trimAdvisoryRepeatMs`), the pack shape (72 files / 550 kB / 1.7 MB unpacked) and the protocol-line tag list (14 tags, CONSTRAINTS included).
- 11 个语言版 README 与 docs/context-trim.md 与实际行为对齐（对照 `host/config.js`、`host/context-trim/`、客户端设置页与真实 npm pack 审计）：trim 档数（三档 → 四档 + 55000-token 预算线）、enforce 枚举（`off`/`advice`/`force`，而非 "auto"）、分类器类型（`chat` / `systemone`）、✕ 排序按钮、侧栏 "Switchman" 本地化 label、150k 窗实测锯齿口径（≈97.5k ↔ ~25k）、建议提示节流（默认 120 秒 / critical 档 45 秒，`trimAdvisoryRepeatMs`）、pack 形状（72 文件 / 550 kB / 1.7 MB unpacked）、协议行 tag 清单（14 tag，含 CONSTRAINTS）。

## [1.11.8] — 2026-11-17

### Changed

- The default trim mode (`trimMode`) is now `auto`: idle-boundary automatic folds (growth gate / pressure / emergency) are on out of the box, alongside the advisory nudge ladder. The preset patch (`cordis.patch.yml`) and all README defaults follow. Existing profiles keep their durable value until changed in Settings or the bundle is reinstalled.
- 默认裁剪模式（`trimMode`）改为 `auto`：开箱即启用空闲边界自动折叠（增长闸门 / 压力 / 紧急），与建议提示阶梯并存；预设补丁（`cordis.patch.yml`）与各语言 README 的默认值同步。已安装 profile 的持久化取值不变，需在设置页切换或重装 bundle 后生效。
- The preset-patch doctrine suffix gains a hash-anchor edit discipline section, distilled from a dsh-better-edit error forensic: batch only mutually independent edits (every edit is prevalidated against the pre-batch snapshot, so a dependent batch aborts with zero writes), chain anchors only from the previous successful edit's returned diff, re-read after any bash/git/formatter write before editing, and treat `E_STALE_ANCHOR` / `E_STALE_RANGE` / `E_BATCH_ABORT` as "re-read for fresh anchors, split the batch if needed" instead of blind retries.
- 预设补丁规程 suffix 新增「哈希锚点编辑纪律」一节（源自 dsh-better-edit 报错取证）：批量 edit 仅限相互独立的编辑（逐条对照批前快照预检，批内依赖整批零写入中止）；链式编辑只从上一次成功 edit 返回的 diff 取新 anchor；经 bash/git/格式化器改写过文件先重读再编辑；`E_STALE_ANCHOR` / `E_STALE_RANGE` / `E_BATCH_ABORT` 一律重读拿新 anchor、必要时拆批，不盲改重试。

## [1.11.7] — 2026-11-15

### Security

- Settings fence hardened: the socket peer address must be loopback whenever it is present (a forged `Host: 127.0.0.1` from a LAN/remote peer is rejected), and every `POST /config` now requires `application/json` plus the `expected` snapshot (missing → 400), closing the skip-the-optimistic-lock write path.
- Intent systemone classifier endpoints are restricted to loopback/private-network http(s) URLs, so a settings writer can no longer aim the per-turn conversation excerpt at a public server; every classifier POST is logged with the destination host.
- `trimStateDir` is confined to the plugin's own state root (`<dshHome>/.dsh-switchman/state/trim/`) or the OS temp root (throwaway test state); any other value is refused and the default root is used.
- Client-submitted settings numbers use strict coercion (`""`, booleans, `null`, and hex strings are rejected instead of becoming 0/1/16).
- Watermark token budgets now carry schema bounds (min + a 10,000,000 cap) enforced by the settings fence and mirrored by the client page; the settings page also accepts decimal fractions (the subagent window ratio was previously impossible to enter), and out-of-range hints state both bounds.

- 设置围栏加固：socket 对端地址非 loopback 即拒绝（伪造 `Host: 127.0.0.1` 的局域网/远程请求不再放行）；`POST /config` 一律要求 `application/json` 与 `expected` 快照（缺失返回 400），堵住跳过乐观锁的直写路径。
- intent systemone 分类器端点仅允许 loopback/内网 http(s) URL，写入设置不再能把逐轮对话摘录发往公网服务器；每次分类器 POST 都记录目标主机。
- `trimStateDir` 限制在插件自身状态根（`<dshHome>/.dsh-switchman/state/trim/`）或 OS 临时根（临时测试状态）内；其余取值被拒绝并回退默认根。
- 客户端提交的设置数值改为严格解析（`""`、布尔、`null`、十六进制串直接拒绝，不再变成 0/1/16）。
- 水位令牌预算写入带上限（schema min + 10,000,000 上限，围栏与设置页同界）；设置页支持小数输入（此前子代理窗口比例无法填写）；越界提示同时显示上下界。


### Added

- Automatic PTC binding ledger: the host now tracks every top-level declaration (`const`/`let`/`var`/`using`/`class`/`function`/`enum`/`namespace`) each session's `run_code` programs make — a `tools/pre-execute` listener scans the program text with a zero-dependency scanner (literals stripped first; bracket depth gates top level, so IIFE bodies and for-heads never count) and parks the names on the exec, and `tools/post-execute` commits them into a per-session ledger on success. A `Identifier has already been declared` rejection rolls the parked names back and force-adds the quoted duplicate (self-heal); other runtime failures commit the names because partial execution leaves earlier declarations live. The final-say `[SWITCHMAN:PTC]` section (order 10510, re-rendered every model step, never folded) appends a `[SWITCHMAN:PTC-LEDGER]` clause listing the session's used names and the no-redeclare rule — closing the gap that motivated the feature: 29 of 69 audited PTC sessions hit the real rejection although all of them already carried the advice clauses, because folded history hides what was declared. The ledger clears on session disposal and on the PTC environment-reset notice; every step fails open.
- 自动 PTC 变量台账：宿主现按会话记录每个 `run_code` 程序的顶层声明（`const`/`let`/`var`/`using`/`class`/`function`/`enum`/`namespace`）——`tools/pre-execute` 监听器用零依赖扫描器解析程序文本（先剥离字面量；括号深度界定顶层，IIFE 体与 for 头不计入）并把名字暂存在 exec 上，`tools/post-execute` 在成功时提交进会话台账。`Identifier has already been declared` 拒绝会回滚暂存名并强制入账报错引号里的重复名（自愈）；其它运行时失败照常提交（部分执行后先前的顶层声明仍然存活，多报是安全方向）。每步重渲染、永不折叠的 `[SWITCHMAN:PTC]` 终局 section（order 10510）追加 `[SWITCHMAN:PTC-LEDGER]` 条款，列出本会话已用名与禁止重复声明规则——补上此功能的动机缺口：审计的 69 个 PTC 会话中 29 个真实发生过重复声明拒绝，尽管全部已带建议条款，因为折叠后的历史看不到当初声明过什么。台账在会话销毁与 PTC 环境重置通知时清空；每一步都 fail-open。
- Advisory nudge ladder rework: the tail nudge now re-pins itself at the new session tail every `trimAdvisoryRepeatMs` (new setting, default 120 s; critical band caps it at 45 s) instead of repeating only once per 10 minutes, so a reminder that slides under the growing turn tail keeps owning the tail. A mid band (10 points above the fold line) re-pins on EVERY dispatch, and the nudge carries a one-step fold target — the exact range `ctx_trim_status` would recommend — so a single `ctx_trim_fold` call complies. When the advisory mode is ignored anyway (three consecutive same-band mid-band nudges with no fold commit), the session lands on the same cooldown-gated mechanical critical-relief path as the critical line. The decisions.log nudge rows now carry `level=<high|escal|critical>` and a same-band `repeats=<n>` counter.
- 建议提示阶梯重构：尾部提示现在每 `trimAdvisoryRepeatMs`（新设置，默认 120 秒；critical 档钳制为 45 秒）在新会话尾部重新贴附，而不是 10 分钟才重复一次——滑入回合尾部之下的提醒会持续占据尾部。中档（折线上方 10 个点）每次派发都重贴，且提示携带一步式折叠目标（`ctx_trim_status` 会推荐的精确区间），单次 `ctx_trim_fold` 调用即可合规。当 advisory 模式被持续无视（中档连续三次同档提示且无折叠提交）时，会话走上与 critical 线相同的冷却门控机械救援路径。decisions.log 提示行现在带 `level=<high|escal|critical>` 与同档 `repeats=<n>` 计数。

### Fixed

- The bundle's own preset row no longer carries pre-tune values: `cordis.patch.yml` now mirrors the tuned live profile (advisory mode, increment 45000, pressure 45, emergency 90, advisory 50/80, tail 6, watermark 100000/200000/3500), so a fresh install behaves exactly as documented.
- 插件自身的预设行不再保留调优前旧值：`cordis.patch.yml` 现与实况配置逐字段一致（advisory 模式、增量 45000、压力 45、紧急 90、建议 50/80、尾部 6、水位 100000/200000/3500），全新安装行为与文档完全一致。
- The `ctx_trim_fold` tool now resolves the `[m...]`-prefixed refs `ctx_trim_status` displays (it printed the m-form but looked up raw ids, so every model-driven fold failed with "Refs not found" — found live in the PTC runtime where the model followed the status output verbatim and four folds in a row were rejected). Both forms resolve; `commitFold` receives the stripped raw ids.
- `ctx_trim_fold` 工具现在接受 `ctx_trim_status` 展示的 `[m...]` 前缀引用（此前展示 m 形式却按原始 id 查表，模型照抄输出即必然失败——PTC 运行时实测发现：status 列出的范围连续四次被拒）。两种形式均可解析；`commitFold` 接收剥离后的原始 id。
- Three audit fixes for the trim engine: a successful `ctx_trim_fold` commit now logs its own `via=tool` row (the only prior trace was the fold-commit surface sweep, so a failed sweep hid the commit); the meter projection (`proj=`) is also sampled at response end via `ctx.agents.get` (previously only the idle boundary, leaving most rows dark); the pressure snapshot reports `reliefReady` matching the actual relief gate (cooldown + cycle + capture), surfaced in the dock chip tooltip.
- 折叠引擎三项审计修复：`ctx_trim_fold` 成功提交现在独立落 `via=tool` 行（此前唯一痕迹是 fold-commit surface sweep，sweep 失败即隐藏提交）；meter 投影（`proj=`）在响应结束时经 `ctx.agents.get` 二次采样（此前仅 idle 边界，多数行缺失）；压力快照上报与真实纾缓闸门一致的 `reliefReady`（冷却 + 周期 + 捕获），并在 dock 徽标 tooltip 展示。
- The composer dock gains a trim-pressure chip (order 88, below the intent chip): it shows the fold engine's own pressure — the last PAID prompt (max of view/wire) over the effective window, tinted at the advisory/critical lines, with the relief cooldown in the tooltip — served by a new session-scoped `GET /api/dsh-switchman/trim-pressure` route. The tooltip states the domain difference explicitly so the chip is never mistaken for the composer context meter's projection; 11 locales.
- 输入框 dock 新增 trim 压力徽标（order 88，intent 徽标之下）：显示折叠引擎自身的压力——最近实付 prompt（max(view, wire)）÷ 有效窗口，按 advisory/critical 线着色，tooltip 附 relief 冷却剩余——由新的会话级 `GET /api/dsh-switchman/trim-pressure` 路由供数。tooltip 明确写出口径差异，避免与输入框上下文面板的预测值混淆；11 语言。
- The `view-applied` decision row gains a `proj=<n>` column: the host token meter's projected next-prompt size (the figure the composer context panel displays), sampled at the idle boundary. Together with the existing `view=`/`wire=` columns, all three measurement domains sit in one row, making trim-vs-panel divergence inspectable instead of anecdotal.
- `docs/context-trim.md` and all 11 READMEs now state the denominator rule explicitly: trim percentages divide the last paid prompt by the effective window (cap included), while the context meter projects the next prompt over the model's full window — the two figures answer different questions and are not meant to converge.
- `view-applied` 决策行新增 `proj=<n>` 列：宿主 token meter 对下一次 prompt 的预测值（输入框上下文面板所显示的数字），在 idle 边界采样。与既有 `view=`/`wire=` 列并排，三种测量口径一行可见，trim 与面板的分歧一 grep 即查。
- `docs/context-trim.md` 与 11 份 README 现在明确写出分母规则：trim 百分比按最近一次实付 prompt 除以有效窗口（含上限）计算，上下文面板按模型全窗口预测下一次 prompt——两者回答不同的问题，本就不应收敛。
- The per-dispatch `view-applied` decision row now carries the engine module's build stamp (`b=<mtime ms>`), so a host process still running a pre-reload copy of the trim engine is identifiable in the log without after-the-fact reconciliation (2026-11-15: a stale module kept nudging at 81–125 % for two hours while the new relief code sat uninstalled on disk).
- Advisory critical relief gates are audible: when a session sits at the critical line and the relief gate holds it back (cooldown / cycle in flight / no capture / relief disabled), one throttled `advisory-relief skip why=…` row per minute names the gate instead of staying silent.
- 逐派发的 `view-applied` 决策行现附带引擎模块构建戳（`b=<mtime 毫秒>`）：宿主进程仍在运行重载前的旧引擎副本时，日志一眼可见，无需事后对账（2026-11-15 实况：旧模块在 81–125% 连续 nudge 两小时，而新 relief 代码静静躺在磁盘上）。
- Advisory 临界救援闸门可听化：会话到达临界线而闸门拦下救援（冷却中 / 周期在飞 / 无 capture / 开关关闭）时，每分钟一条限流的 `advisory-relief skip why=…` 行指名具体闸门，不再静默。
- `scripts/dsh-app-source.mjs` now disables the Electron asar shim (`process.noAsar`) under the app's embedded Node, so the validate preset probe can parse the packaged `app.asar` by hand again.
- 运行在应用内嵌 Node 下时 `scripts/dsh-app-source.mjs` 现会关闭 Electron 的 asar shim（`process.noAsar`），validate 的预设探测得以重新手工解析打包的 `app.asar`。
- The whitelist replace-sync now includes `modelRank` in the union (the dispatch fallback route is registered only there, and enforce mode denies routes outside "pools or modelRank"); when the DSH installation does not offer the agent-team bundle at all, the enable records a terminal `not-offered` state instead of retrying forever.
- 白名单同步的并集现在包含 `modelRank`（派发回退路由只在那里登记，enforce 模式会拒绝「池与 modelRank」之外的路由）；DSH 安装完全不提供 agent-team bundle 时，启用动作记录终态 `not-offered`，不再无限重试。

### Changed
- New `trimVerboseLog` switch (default off): on, the engine logs a `debug` row for every step, gate evaluation and decision path to decisions.log for issue tracing; off keeps the key decision rows only. Exceptions always log full detail (message + top stack frames) via the always-on `error` channel regardless of the switch.
- Advisory nudges now lead with a FOLD FIRST preemption clause: the model must fold before continuing queued work unless the current step genuinely cannot be resumed mid-flight; defer means fold at the first safe pause, not at task end.
- Advisory critical relief fold: at the critical advisory line the engine performs one mechanical (emergency-style) fold itself (90 s cooldown, new `trimCriticalRelief` switch, default on) instead of only nudging — the turn-25 incident (nudges ignored, 74%→99% in 28 minutes) burned the window down to host compaction.
- Advisory nudge lines recalibrated 65/95 → 50/80: the speak line arrives earlier, the critical line now matches the live profile.
- Advisory 提醒线重校准 65/95 → 50/80：提醒到达更早，critical 线与实机配置对齐。
- 新增 Advisory 临界救援折叠：压力到达 critical 线时引擎自身执行一次机械折叠（90 秒冷却，新增 `trimCriticalRelief` 开关，默认开），不再只依赖提醒——第 25 轮事故（提醒被无视，28 分钟内 74%→99%）把窗口烧到宿主 compaction 才获救。

- Defaults recalibrated to the tuned live profile: hard watermark 100k, force watermark 200k, per-turn read budget 3500, intent context window 250000 (exactly the wmAutoHandover floor for the new force tier), trim increment 45000, trim pressure/emergency 45%/90%, advisory pair 50%/90%, protected tail 6.
- Behavior defaults follow the live tuning: trimMode advisory, teamsMode and syncWhitelist on, uiLocale zh, langScope project, langConversation zh-CN.
- 出厂默认按实机调校同步：硬水位 100k、强制水位 200k、单轮读取预算 3500、intent 上下文窗口 250000（恰为新强制档的 wmAutoHandover 下限）、trim 增量 45000、trim 压力/紧急 45%/90%、advisory 对 50%/90%、保护尾部 6。
- 行为类默认随实机调校：trimMode=advisory、teamsMode 与 syncWhitelist 默认开、uiLocale=zh、langScope=project、langConversation=zh-CN。

## [1.11.6] — 2026-11-14

### English
#### Fixed
- context-trim: retiring an advisory nudge now pairs its metering `compaction/prune` with the `surfaceOp` replacement (shadow-price protocol, mirroring the host's compaction-tool-result-pruner) — the replacement, not the bare prune, is what retires the node from `surface.nodes`. Previously the node stayed live, so every boundary re-found and re-pruned the same nudge, appending one duplicate fold-marker event per step (observed live 2026-11-14: a 1-token nudge at seq 1601 re-shadowed on every step boundary). The retired stub's id/text intentionally miss both `nudgeScan` signatures so it is never re-discovered. The test harness session now honors `surfaceOp` replace instead of emulating removal on a bare prune — that divergence masked the bug.
- context-trim: `ctx_trim_status` / `ctx_trim_fold` now register successfully. Both definitions were passed in the simple tool shape WITHOUT the register-level `output` block (`schema` + `render`), which `tools.register` rejects — so the two tools silently failed to register in EVERY session (native and PTC alike; the rejection was swallowed into a warn) and the model-driven advisory fold path never existed. Both now carry the mandatory output block. Registered plugin tools bind into PTC `run_code` programs automatically (each program enumerates the calling agent's visible tool set), so the advisory nudge's fold instructions are finally actionable under PTC.
- context-trim: `ctx_trim_fold` now chains an immediate surface-replace sweep (`via=fold-commit`) right after a successful commit, and its return text no longer promises the view on the next model call when that view cannot reach a frozen dispatch. Previously a tool-path fold only recorded the ledger block and waited for the next idle/turn-stopping boundary, so a fold committed mid-turn left the wire carrying raw history for the rest of the turn (observed live 2026-11-14: both blocks pending while every dispatch reported `injected=none`). The sweep's own guards (enabled flag, surface-capable session, compaction lock, per-block validation) fail closed to pending; the boundary sweeps remain the closure pass.

- context-trim: a surface fold block whose stored event-seq capture has left the live surface ENTIRELY (a host compaction consumed the range, or a prior ship's marker was lost in a crash window) now terminates as `surfaceSuperseded` instead of cycling in the generation-keyed `incomplete-seqs` retry loop; a ladder block whose consumed block is superseded terminates with it (`ladder-consumed-superseded`). The material is provably off the wire, so shipping is impossible and unnecessary — the terminal state removes the futile per-generation retry churn and the misleading skip rows (observed live 2026-11-14: session-1cd2d15f carried a 106k-token block tombstoned forever at 99% pressure while a host compaction had already shadowed its whole range). Partial shadows (some capture seqs still live) keep the `incomplete-seqs` hard skip — never a silent re-target. An unreadable/empty surface never terminalizes (fail-safe).
- context-trim: subagent window scaling resolves the model again — `resolveModelInfo` is now called with `(provider, model)` as two string arguments (the bundle-verified signature); the previous options-object shape failed silently (NO_ADAPTER) and degraded subagent window scaling to static tiers.
- context-trim: the advisory nudge no longer skips with `why=window-unknown` while the window cap is known — when the model window cannot be resolved the pressure denominator falls back to `windowCapNow()`, so below-fold-line nudges fire instead of being silenced; the skip remains only when the cap itself is unavailable.

#### Changed
- context-trim: advisory pressure nudges now append a pinned `user/message` suffix to the live session-surface tail instead of mutating the dispatch system head. The speak is a pure suffix (prompt prefix untouched); a later clear or upgrade prunes only nudge nodes — each with a point-sized `compaction/prune` event, skipping seqs a fold already consumed — so prompt-cache reuse survives up to the nudge instead of invalidating the whole prefix. Below the fold line a tail sweep clears every live nudge it can see (the recorded seq joined with a last-50-node scan), covering restarts and registry evictions; each speak carries a unique `trim_nudge_*` id. Decision logs record successful `seq=...` and `orphan-pruned` rows and add skip reasons `surface-unavailable`, `append-failed`, and `prune-failed` while retaining `no-captured-model`, `bad-model-shape`, and `window-unknown`.

### 中文

#### 修复
- context-trim:退役 advisory nudge 现在把计量 `compaction/prune` 与 `surfaceOp` 替换配对(shadow-price 协议,镜像 host 的 compaction-tool-result-pruner)——真正让节点离开 `surface.nodes` 的是替换事件,而非裸 prune。此前节点始终存活,每个边界都会重新发现并重新修剪同一个 nudge,每步追加一条重复的折叠标记事件(2026-11-14 实测:seq 1601 的 1-token nudge 在每个 step 边界被重复 shadow)。退役 stub 的 id/文本刻意避开 `nudgeScan` 的两个特征,永不复被发现。测试 harness 的伪 session 改为遵循 `surfaceOp` replace(原先在裸 prune 时模拟移除——正是这一偏差掩盖了 bug)。
- context-trim:`ctx_trim_status`/`ctx_trim_fold` 现在能注册成功了。此前两个定义用的是缺少 register 级 `output` 块(`schema`+`render`)的简易工具形状,`tools.register` 会直接拒绝——两个工具在所有会话(native 与 PTC)里都静默注册失败(拒绝被吞成 warn),模型驱动的 advisory 折叠路径从未存在过。现在两者都带上了必需的 output 块。插件注册的工具会自动进入 PTC `run_code` 程序的绑定表(每个程序按调用 agent 的可见工具集枚举),advisory 提醒里的折叠指引在 PTC 下终于可执行。
- context-trim:`ctx_trim_fold` 提交成功后现在立即链一次 surface-replace sweep(`via=fold-commit`),返回文案不再承诺「视图在下次模型调用生效」——冻结派发下该视图根本到不了 wire。此前工具路径的折叠只写 ledger block,等待下一个 idle/turn-stopping 边界,回合中途提交的折叠在回合剩余时间里停留在 meter 层,wire 继续携带原始历史(2026-11-14 实测:两个 block 均 pending,每次派发都报 injected=none)。sweep 自身的护栏(启用开关、surface-capable 会话、compaction 锁、逐块校验)失败时安全回落为 pending;边界 sweep 仍是兜底收口。
- context-trim:surface 折叠块的存储事件 seq capture 若已整体离开 live surface(host compaction 吞掉该范围、或此前的 ship 在 crash 窗口丢失 marker),现在以 `surfaceSuperseded` 终态收场,不再在 generation-keyed 的 `incomplete-seqs` 重试循环里空转;消费了它的 ladder 块随之终态(`ladder-consumed-superseded`)。素材可证明已在 wire 之外,shipping 既不可能也无必要——终态消除了每次 generation 变化的无效重试与误导性 skip 日志(2026-11-14 实测:session-1cd2d15f 携带一个 106k token 的 block,在 99% 压力下被永久 tombstone,而 host compaction 早已收走其整个范围)。部分阴影(仍有 seq 存活)保留 `incomplete-seqs` 硬跳过——绝不静默重定位。surface 不可读/为空时永不终态化(fail-safe)。
- context-trim:subagent 窗口缩放恢复模型解析——`resolveModelInfo` 现在以 `(provider, model)` 两个字符串实参调用(装机 bundle 验证过的签名);此前对象形状静默失败(NO_ADAPTER),subagent 窗口缩放退化为静态分级。
- context-trim:窗口 cap 已知时 advisory 提醒不再以 `why=window-unknown` 跳过——模型窗口无法解析时压力分母回退 `windowCapNow()`,折叠线以下的提醒得以发射而非被静音;仅当 cap 本身不可用时才保留跳过。

#### 变更
- context-trim：advisory 压力提醒现在以固定的 `user/message` 后缀追加到实时会话 surface 尾部，不再改写本次派发的 system 头。发声是纯后缀（prompt 前缀不动）；之后的清除/升档只 prune nudge 节点——每条 nudge 一个点范围的 `compaction/prune` 事件，并跳过已被折叠消费的 seq——prompt 缓存复用可以存活到 nudge 处，不再整段前缀失效。回落线下时做尾部清扫，清除能看到的所有存活 nudge（记录的 seq 并上最近 50 节点扫描），覆盖重启与注册表逐出；每次发声携带唯一 `trim_nudge_*` id。决策日志记录成功追加的 `seq=...` 与 `orphan-pruned` 行，并新增跳过原因 `surface-unavailable`、`append-failed` 和 `prune-failed`；原有 `no-captured-model`、`bad-model-shape` 和 `window-unknown` 保留。

## [1.11.5] — 2026-11-13

### English

#### Added
- context-trim: the fold protocol head and the advisory nudge now name the program-transport form explicitly — when `run_code` is the model's only directly callable tool (PTC mode), the text tells it to run `await tools.ctx_trim_status({})` / `await tools.ctx_trim_fold({ firstId, lastId, count, summary })` inside a program, so the fold tools are discoverable instead of appearing native-mode-only. The protocol line stays digit-free (KV-cache invariant).
- context-trim: `trimProtectTaskIntent` (default `true`) makes the task-intent guard configurable — turning it off lets the first user message enter the automatic fold range (the advisory ctx_trim_fold tool stays operator-explicit; the system head stays protected regardless). Note: the settings save fence requires every registered field — refresh the web client after upgrading so the new field is sent.
- context-trim: advisory mode now speaks at the pressure line. When session pressure reaches ≥80% of the model window, the engine appends a one-off nudge to the dispatch's system head telling the model to fold now with ctx_trim_fold — at most one per 10 minutes, re-sent immediately on escalation to critical (≥95%), cleared once pressure drops below the line. The registered protocol head stays byte-stable; off and auto modes never nudge; the window is read from the sync cache (an async warm-up fills it for the next dispatch).
- context-trim: advisory-nudge silence is now observable in decisions.log — every skip exit carries a `skip why=` row (no-captured-model, bad-model-shape, window-unknown, frozen-dispatch), a successful nudge logs `advisory-nudge pressure=… level=…`, an episode clearing back below the line logs one `below-line` row, and window resolution logs `window-resolved key=… window=…` once per 10-min cache window, symmetric to the existing `window-resolve-failed` row.
- context-trim: the advisory nudge lines are now config fields — `trimAdvisoryPercent` (default `65`, deliberately below the protocol's own 80% line so the nudge lands while folding headroom is still comfortable) and `trimAdvisoryCriticalPercent` (default `95`) follow the `trimPressurePercent`/`trimEmergencyPercent` pattern; an inverted or out-of-range pair falls back to 65/95 instead of silencing the nudge. Note: the settings save fence requires every registered field — refresh the web client after upgrading so the new fields are sent.

#### Changed
- **Model-aware reasoning-effort routing**: summary folds and T2/T3 distillations follow the session model route without inheriting the session call's effort; when unpinned they choose the lowest enabled reasoning level, use `off` for toggle-only models, and leave the model default intact when reasoning is unsupported or metadata is unavailable. Fold-fallback routes receive an independent pin with the same recommendation. Intent-recognition fallback routes now also accept an independent effort pin and otherwise use the selected model's default.
- **Persistent PTC guidance and error recovery**: reinforces the PTC guard's `run_code`-only invocation rule and adds concrete recovery guidance: omit `sandbox_permissions` and `justification` in routine calls; treat `Expected ident` as submitted-code syntax and correct it rather than replaying unchanged; safely quote or serialize long prompt text. When present, `File sandbox` notes describe execution context, not the cause.
- **Factory presets re-synced to shipped dsh 0.2.2-rc.2**: the standard/ptc/cordis preset patches match the installed app's factory plugin lists again — the new `tool-office` entry (standard/ptc), `dsh-skill-filesystem` + `customSkillDirs` (js expression), `dsh-tool-subagent-control` with `interrupt: false`, and the re-applied cordis persona suffix. Snapshot fixtures refreshed via `scripts/snapshot-presets.mjs` (snapshot.json now dsh 0.2.2-rc.2), so `validate.mjs` passes against the upgraded app again.

#### Fixed
- context-trim: raw folds no longer re-absorb the previous fold's summary. Once a fold ships, its frontier ref is shadowed off the live surface, so the foldable-range start silently slid onto the relocated `acp_summary_*` node and every later fold swallowed the prior summary (rolling absorb). Range selection now skips summary segments and never bridges a span across one; `ctx_trim_fold` rejects ranges covering a summary. Summaries persist and consolidate only through ladder T2/T3 distillation.
- context-trim: window resolution now follows the host contract `resolveModelInfo(provider, model)` — passing the model object threw NO_ADAPTER on every route, so every fold decision silently ran on the 150k cap fallback. The lookup is raced against a 10s ceiling, and a fold cycle wedged longer than 5 minutes (above the summarizer's own worst case of 2 x 120s) logs an `outcome=cycle-stuck` decision row and releases its lock, so one never-settling await can no longer silence a session's fold path until restart; a watchdog-superseded cycle returns `superseded` at its commit guard instead of committing. Resolution failures surface as `window-resolve-failed` rows. Behavior note: routes whose REAL context window is below the 150k cap (e.g. 128k) now compute pressure tiers against the real window — folds may trigger earlier than before.

### 中文

#### 新增
- context-trim:`trimProtectTaskIntent`(默认 `true`)使任务意图保护可配置——关闭后第一条 user 消息可进入自动折叠范围(ctx_trim_fold 手动工具不受影响;system 头在两种配置下均受保护)。升级后请刷新 Web 客户端再保存设置——写入门栅要求所有已注册字段。
- context-trim:advisory 模式现在会在压力达线时发声。会话压力达到模型窗口的 ≥80% 时,引擎向本次派发的 system 头追加一次性提醒,指示模型立即用 ctx_trim_fold 折叠——每 10 分钟至多一次,升级到 critical(≥95%)立即重发,压力回落后清除。注册协议头保持字节稳定;off/auto 模式绝不提醒;窗口读同步缓存(异步 warm-up 为下一次派发填充)。
- context-trim:advisory-nudge 的静默路径现在在 decisions.log 可观测——每个跳过出口都有 `skip why=` 行(no-captured-model、bad-model-shape、window-unknown、frozen-dispatch),成功触发记录 `advisory-nudge pressure=… level=…`,episode 回落到线下时记一条 `below-line`,窗口解析每 10 分钟缓存窗口记一条 `window-resolved key=… window=…`,与既有 `window-resolve-failed` 对称。
- context-trim:advisory 提醒线现在是配置项——`trimAdvisoryPercent`(默认 `65`,刻意低于协议自身的 80% 折线,让提醒落在还有充足折叠余量的位置)与 `trimAdvisoryCriticalPercent`(默认 `95`)沿用 `trimPressurePercent`/`trimEmergencyPercent` 的模式;倒置或越界的配置对回退到 65/95,不会静默掉提醒。升级后请刷新 Web 客户端再保存设置——写入门栅要求所有已注册字段。

#### 变更
- **思考等级路由**：摘要折叠与 T2/T3 阶梯蒸馏跟随会话模型路由，但不继承会话调用的思考等级；未手动指定时按元数据选择最低启用档，仅开关模型取 `off`，不支持思考或元数据不可用时不发送覆盖、沿用模型默认值。折叠异常兜底模型可独立配置并使用相同推荐规则；意图识别兜底模型也支持独立配置思考等级，未配置则使用该模型默认值。
- **持久 PTC 指引与错误恢复**：强化 PTC 守卫中的 `run_code` 唯一直接调用规则，并补充具体恢复指引：常规调用不传 `sandbox_permissions`/`justification`；将 `Expected ident` 视为提交代码语法错误并先修正，不原样重试；长提示文本采用正确引号转义或序列化。仅在出现时将 `File sandbox` 说明视为执行环境信息，而非错误原因。
- **出厂预设重新同步到装机版 dsh 0.2.2-rc.2**：standard/ptc/cordis 三个预设补丁重新对齐装机 app 的出厂插件列表——新增 `tool-office` 条目（standard/ptc）、`dsh-skill-filesystem` + `customSkillDirs`（js 表达式）、`dsh-tool-subagent-control` 的 `interrupt: false`，并重新附加 cordis persona 后缀。快照 fixtures 经 `scripts/snapshot-presets.mjs` 刷新（snapshot.json 现为 dsh 0.2.2-rc.2），升级后的 app 上 `validate.mjs` 恢复通过。

#### 修复
- context-trim:raw 折叠不再吞掉上一次折叠的摘要。折叠落地后 frontier 引用即被 shadow,可折叠范围起点会滑到重定位后的 `acp_summary_*` 节点上,导致每次折叠都吸收上一份摘要(滚动吸收)。范围选择现在跳过摘要 segment 且绝不跨摘要拼接跨度;`ctx_trim_fold` 拒绝覆盖摘要的范围。摘要持久保留,仅通过 T2/T3 阶梯蒸馏合并。
- context-trim:窗口解析改按宿主契约 `resolveModelInfo(provider, model)` 传两个字符串——此前传整个 model 对象导致每条路由都抛 NO_ADAPTER,所有折叠决策一直静默回退到 150k cap。解析加 10s 硬超时;折叠循环卡住超过 5 分钟(高于摘要器自身 2 x 120s 的最坏合法耗时)会写入 `outcome=cycle-stuck` 决策行并释放锁,单个永不 settle 的 await 不再让会话的折叠路径静默到重启;被看门狗接管的过期循环在提交守卫处返回 `superseded`,不再落地。解析失败以 `window-resolve-failed` 行呈现。行为说明:真实上下文窗口低于 150k cap 的路由(如 128k)现在按真实窗口计算压力阶梯——折叠可能比以前更早触发。


## [1.11.4] — 2026-11-12

### English

#### Added

- **Dispatch pools (manual order)**: new one-click ⤒ "Move to top" button moves a route straight to the first position.

### 中文

#### 新增

- **派发池手动序**：新增「一键登顶」按钮（⤒），所选模型一步排到首位。

## [1.11.3] — 2026-11-12

### English

#### Added

- **PTC direct-call guard**: one final-say systemPrompt section (order 10510, after every other dsh-switchman section) rendered only when the viewing scope resolves to the PTC tool executor — detected per assembly via `ctx.tools.selectExecutor(context.scope)` plus the executor's `describe()` `knownNames: ["run_code"]` discrimination, with fail-open on any unusable probe — restating that `run_code` is the only directly callable tool and every named tool must be invoked as `await tools.name(args)` inside a `run_code` program, so doctrines and skill catalogs that name tools directly (teams delegation, bundled skills) are far less likely to trigger `unknown tool` rejections in PTC sessions (a prompt-level mitigation, not a hard guarantee). (`host/ptc-guard.js`)
- **run_code parallel-isolation doctrine**: a new teams-section bullet advising that team-environment calls (`spawn_teammate` / `send_message`) be kept out of the same `run_code` program as file/search tools under `Promise.all` — a session-log postmortem found the only two `read` dispatches that ever failed with `UNKNOWN_TOOL` (out of fourteen) landed inside a teammate-creation orchestration window, with all other successes showing no such proximity — plus a self-recovery rule: when a previously working tool suddenly reports unknown, retry it verbatim on the next step instead of switching tools or abandoning the task. (`host/teams.js`)
- **sandbox_permissions never-set rule**: the PTC guard section also pins that no tool call — direct or via the SDK — may carry a `sandbox_permissions` field: it is a privilege-escalation request and fails with "not strictly wider than this call's current access mode" whenever the session already runs at least that access level, so drop the field and retry instead of requesting an escalation. (`host/ptc-guard.js`)

### 中文

#### 新增

- **PTC 直调守卫**：新增一条「最后一句话」systemPrompt section（order 10510，晚于本插件所有其它 section），仅当会话作用域解析到 PTC 工具执行器时渲染——每次组装经 `ctx.tools.selectExecutor(context.scope)` 加执行器 `describe()` 的 `knownNames: ["run_code"]` 判别式按会话检测，探测不可用时一律 fail-open 渲染空串——重申 `run_code` 是唯一可直调工具、其余工具必须在 `run_code` 程序内以 `await tools.name(args)` 调用，使直接点名工具的规程与技能目录（teams 委派、内置技能）在 PTC 会话触发 `unknown tool` 报错的可能性大幅降低（提示词级缓解，非硬保证）。（`host/ptc-guard.js`）
- **run_code 并行隔离条款**：teams 规程新增一条，建议 `spawn_teammate` / `send_message` 这类改变团队环境的调用不要与文件/搜索工具放进同一 `run_code` 程序里 `Promise.all` 并行——会话日志复盘发现全会话 14 次 `read` 派发中唯二报 `UNKNOWN_TOOL` 的两次恰落在队友创建编排窗口内、其余成功皆无此邻近——并给出自纠规则：此前可用的工具突然报 unknown 时，下一步原样重试即可，不要换工具名或放弃任务。（`host/teams.js`）
- **sandbox_permissions 永不设置规则**：PTC 守卫同时钉死任何调用——直调或 SDK 内——都不得携带 `sandbox_permissions` 字段：它是特权提升请求，且当会话已运行在不低于该档位的访问级别时必报 "not strictly wider than this call's current access mode"，正确做法是去掉该字段重试而不是申请提权。（`host/ptc-guard.js`）

## [1.11.2] — 2026-11-12

### English

#### Added

- **Teams-first delegation doctrine**: the teams-vs-subagent trigger debate is replaced by channel priority — delegate through Agent Teams whenever its tools exist in the session; on missing tools or a provisioning failure, degrade to the `subagent` channel immediately instead of retrying the dead one. (`a35f085`)
- **Pre-execute tool-argument sanitation**: a waterfall before tool validation coerces the two recurring broken shapes — stringified-JSON composites and empty-string enum fields — with whitelist-only fields, structural assertions on the sanitized output, and fail-open on any internal error; unparseable values keep the tool's own validation error unchanged, so sanitation never swallows a real failure. (`51fb730`)
- **Factory-patch default config seed** (`4eda921`, `3547d2c`): the four factory presets now splice a tuned config block into the dsh-switchman-host insert row so a fresh install ships with sane behavior tuning out of the box — the trim loop and its T2/T3 ladder, the watermark tiers, `teamsMode`, `surfaceFold`, `dispatchEnforce: advice`, and `langScope: project` (28 keys). Personal model routes are deliberately not seeded — the six dispatch pools, `modelRank`, the intent classifier, UI/conversation language, `trimSideModel`, and `trimFoldFallbackModel` are left to per-user configuration; the empty-pool whitelist sync is guarded in `host/teams.js` (skip + warn), so shipping `syncWhitelist: true` stays safe.
- **Preset-drift detection in validate.mjs** (`befa61e`): check 2 now asserts the live DSH presets against committed snapshots (`scripts/fixtures/dsh-presets/`, taken from DSH 0.2.2-rc.1) and verifies snapshot freshness in app mode; `DSH_SKIP_HOST_CHECK=1` falls back to comparing against the committed snapshots only (CI/off-machine); `scripts/snapshot-presets.mjs` regenerates the fixtures after a DSH upgrade; the shared app-tree readers moved to `scripts/dsh-app-source.mjs`.
- **Push/PR validate workflow** (`ebbc184`): the validate workflow runs the snapshot-backed validate.mjs and the unit tests on pushes to main/dev and on pull requests, with node 24 pinned to match `engines` and the publish workflow.

#### Changed

- **Subagent watermark tiers scale with the session model's window** (`ae56485`): the new volatile `wmSubagentWindowRatio` (default 0.75) derives a child session's watermark tiers from its own model window — force = min(static force, window × ratio), soft/hard shrink by the same factor; tighten-only and fail-open until the session's route resolves. Trim metrics now capture per-session model routes so the watermark layer can look up the session's own window, and trim side routes round-trip an optional effort pin across schema, routes fence, and the client form — settings saves no longer strip it. Ladder-config, trim-loop, and new subagent-watermark tests cover it.

#### Fixed

- **Rejected subagent model dispatches now teach instead of just failing** (`7c398f4`): merged provider/model strings (`provider/model` inside the model field), bare models, and provider-prefixed models are detected and denied with the exact corrected fields; provider-less model ids get provider candidates suggested by matching every configured route; provider-less `list_subagent_models` lookups are covered the same way.

### 中文

#### 新增

- **团队优先委派**（`a35f085`）：teams 与 subagent 的触发之争改为通道优先级——会话里存在 teams 工具就走 Agent Teams；工具缺失或组建失败时立刻降级 `subagent` 通道，不重试死通道。
- **工具参数预清洗**（`51fb730`）：工具校验前增加瀑布式清洗，矫正两类高频坏参——字符串化 JSON 复合参数与空字符串枚举字段；仅白名单字段、清洗结果过结构断言、内部错误一概放行；解析不了的值保持工具自身校验错误不变——清洗绝不吞掉真实失败。
- **出厂补丁默认配置种子**（`4eda921`、`3547d2c`）：四个出厂预设向 dsh-switchman-host 行注入 28 键调优配置，全新安装开箱即得合理的行为调优——trim 循环与 T2/T3 阶梯、水位各档、`teamsMode`、`surfaceFold`、`dispatchEnforce: advice`、`langScope: project`。个人模型路由刻意不进种子——六池、`modelRank`、intent 分类器、界面/对话语言、`trimSideModel`、`trimFoldFallbackModel` 留给用户自配；空池白名单同步有守卫（`host/teams.js` 跳过并告警），出厂 `syncWhitelist: true` 依然安全。
- **validate.mjs 预设漂移检测**（`befa61e`）：第 2 项检查改为对 DSH 出厂预设的实时断言 + 快照新鲜度校验（app 模式），快照提交在 `scripts/fixtures/dsh-presets/`（取自 DSH 0.2.2-rc.1）；`DSH_SKIP_HOST_CHECK=1` 退化为仅比对已提交快照（CI/离机场景）；DSH 升级后用 `scripts/snapshot-presets.mjs` 重新生成；公共 app 树读取抽取到 `scripts/dsh-app-source.mjs`。
- **push/PR 验证工作流**（`ebbc184`）：验证工作流在 push（main/dev）与 PR 时跑快照版 validate.mjs + 单测，node 24 与 `engines`、发版工作流对齐。

#### 变更

- **子代理水位随会话模型窗口缩放**（`ae56485`）：新增 volatile `wmSubagentWindowRatio`（默认 0.75），子会话水位档由其自身模型窗口推导——force = min(静态 force, 窗口 × 比例)，soft/hard 同比收缩；路由未解析时只收紧、fail-open。trim 指标现记录每会话模型路由供水位层自查窗口；trim 侧路由的 effort 钉扎在 schema、routes 围栏、client 表单三处可往返保存——设置页不再丢字段。ladder-config、trim-loop 与新增的 subagent-watermark 测试覆盖。

#### 修复

- **被拒的子模型派发现在会教人**（`7c398f4`）：provider/model 混写串（model 字段里带 `provider/`）、裸模型、带 provider 前缀的模型都会被识别并以精确纠正字段拒绝；无 provider 的模型 id 按全量已配置路由给出候选；无 provider 的 `list_subagent_models` 查询同样覆盖。

## [1.11.1] — 2026-11-09

### English

#### Changed

- Trim defaults rebalanced for marathon-session profiles: `trimIncrementTokens` 50000 → 25000, `trimPressurePercent` 60 → 65, `trimProtectedTail` 6 → 10, `trimMaxFoldsPerHour` 16 → 30 (`trimGrowthTokens` stays 22500). Applied consistently across the host schema defaults (`host/config.js`), the `TRIM_NUMBER_FIELDS` mirrors (`host/routes.js`, `client.js` — `trimMaxFoldsPerHour`'s mirror def had drifted to 6, now aligned), the context-trim `readNumber` fallbacks (`trigger.js` hourly-cap fallback included), and the doc references (`docs/context-trim.md` recalibrated: the steady-state sawtooth is now wire ≈ 40–44k ↔ 64–97.5k, one fold per ~25k of raw growth). The 22500 growth gate keeps the paper's effective-minimum anchor, the halved increment floor doubles the fold cadence, the 65% pressure line pins the ceiling, and the higher hourly cap keeps sustained generation from starving.
- **Explicit-first dispatch doctrine** (session-ffd9d6ac lesson: every child inherited the session model because "dispatch implicitly" read as a coequal shortcut): the `[SWITCHMAN:POOLS]` block now renders a `session route:` line — read from the agent loop's assemble context (`modelSelection`, fail-open when absent) — so an implicit dispatch is visibly not a lane dispatch; the fallback guidance now demands explicit-first dispatch and a declared `IMPLICIT-DOWNGRADED` after a denied attempt or a `list_subagent_models` confirmation, and the persona suffix's 子路由两通道 clause carries the same rule. Covered by `scripts/test/dispatch-pools.test.mjs`.
- The teams section adds the child_message channel rule: subagent child ids are not teammate ids — `send_message` answers "active teammate … not found" for them, which is not evidence the child died; bridge via `child_message` instead of re-dispatching.

#### Fixed

- Subagent children now ship committed folds mid-run: the stream fallback chains a surface sweep after its throttled fold check (`via=stream`), so sessions whose dispatches are host-frozen (children see exactly one idle — at task end) stop carrying raw history until they finish. Fold blocks already committed mid-run; what was missing was the ship.
- Watermark calibration hygiene: the settings page's `WM_NUMBER_FIELDS` mirror (`client.js`) kept `wmHardTokens` def 120000 from the pre-95k era, so a malformed stored value fell back to a default the host no longer ships — aligned to 95000; the stale `95k ≙ trim-pressure 90k` comments (`host/config.js`, `host/context-trim/index.js`, `host/context-watch.js`, `docs/context-trim.md`) and the render-kit mock (`docs/render-kit/page.html`) now describe the recalibrated 65% / 97.5k pressure line.

### 中文

#### 变更

- Trim 默认值按长会话画像再平衡：`trimIncrementTokens` 50000 → 25000、`trimPressurePercent` 60 → 65、`trimProtectedTail` 6 → 10、`trimMaxFoldsPerHour` 16 → 30（`trimGrowthTokens` 保持 22500）。宿主 schema 默认值（`host/config.js`）、`TRIM_NUMBER_FIELDS` 镜像（`host/routes.js`、`client.js`——`trimMaxFoldsPerHour` 的镜像定义此前漂移为 6，现已对齐）、context-trim 的 `readNumber` 兜底值（含 `trigger.js` 的每小时上限兜底）与文档引用（`docs/context-trim.md` 已重新校准：稳态锯齿现为 wire ≈ 40–44k ↔ 64–97.5k，每 ~25k 原始增量折叠一次）全部同步。22500 增长门保留论文的有效最小值锚点，增量下限减半使折叠节奏翻倍，65% 压力线钉住天花板，更高的每小时上限避免持续生成被饿死。
- **派发纪律改为「显式优先」**（session-ffd9d6ac 教训：九次派发全部隐式继承主会话模型，泳道落空）：`[SWITCHMAN:POOLS]` 块新增 `session route:` 行（读自 agent loop 组装上下文的 `modelSelection`，缺失不渲染，fail-open），隐式派发拿到什么路由一目了然；兜底措辞收紧为「显式是默认，隐式仅限显式被拒或 `list_subagent_models` 确认之后，且必须声明 `IMPLICIT-DOWNGRADED`」，persona suffix 的子路由两通道条款同步收紧。新增 `scripts/test/dispatch-pools.test.mjs` 覆盖。
- 团队节新增 child_message 通道规则：subagent 子会话 id 不是 teammate id——`send_message` 对它必报「active teammate … not found」，该报错不代表子会话死亡，应改走 `child_message` 桥接而非重派。

#### 修复

- 子代理会话现在能中途 ship 已提交的折叠块：stream 兜底路径在其节流的折叠检查后串上 surface sweep（`via=stream`）——派发被宿主冻结的会话（子会话只在任务结束才有唯一一次 idle）不再全程携带原始历史直到干完活。折叠块本来就会中途提交，缺的只是 ship 通道。
- 水位校准口径清理：设置页 `WM_NUMBER_FIELDS` 镜像（`client.js`）保留了 95k 调整之前的 `wmHardTokens` def 120000，损坏的存量值会回退到宿主早已不发的默认值——已对齐 95000；`95k ≙ 压力线 90k` 的过期注释（`host/config.js`、`host/context-trim/index.js`、`host/context-watch.js`、`docs/context-trim.md`）与 render-kit 演示数据（`docs/render-kit/page.html`）已改述再平衡后的 65% / 97.5k 压力线。

## [1.11.0] — 2026-11-07
### English

#### Added

- **T1/T2/T3 ladder folding** in the context-trim engine (`trimLadderEnabled`, default on in `auto` mode): T1 folds raw message ranges as before; T2 distills a contiguous run of active T1 summaries into one block; T3 distills active T2 blocks the same way. Consumed blocks deactivate (never deleted) and their coverage is subsumed by the consuming block, so the outbound view stops creeping upward in long sessions. Triggered at the same idle boundary after the raw tiers, priority `emergency → pressure → growth → ladder (T3/T2 by summary mass)`, with a 120 s ladder interval. Tunables: `trimLadderT2Tokens` (8000) / `trimLadderT2MinBlocks` (3) / `trimLadderT3Tokens` (6000) / `trimLadderT3MinBlocks` (2), plus `trimMaxFoldsPerHour` raised 6 → 12 → 16 for continuous full-rate generation.
- **Number-free model surface**: every model-visible numeric readout of the trim machinery is gone — the `[SWITCHMAN:TRIM]` context line, the watermark's `used ~Nk of budget A/B/C` heads, and `ctx_trim_status`'s window/threshold/view lines. Judgment now roots in the task; per-turn read-budget denials keep their numbers (they gate this turn's reads, not the session water level). Human diagnostics live in `decisions.log` and the client badge. (Design: `docs/ladder-fold.md`; inspired by billion-context's tiered folding.)
- `wmHardTokens` aligned 120k → 95k with the trim pressure line, so the hard cap and trim pressure act as one curve.
- **Fold-failure fallback chain**: new `trimFoldFallbackModel` route (settings → context trim → fold fallback model) retries a failed fold summary before anything degrades — pressure folds then fall back to mechanical (marked `fallback=mechanical`), growth folds stay fail-open, ladder distillations never go mechanical. The summary route itself now renders on the settings page for the first time (`trimSideModel`, previously data-only), with a default "follow session model" choice instead of an unset blank.

#### Fixed

- The trim settings card actually persists now: `host/routes.js` `coerceValues`/`snapshotOf` had zero trim fields, so edits from the client page were dropped server-side on every save. All trim fields are coerced, snapshotted, and fenced. (Found during the ladder work.)
- Settings save returned 409 on equal configs: fence equality is now key-order insensitive.
- Watermark meters in the wire domain — `max(view, wire)` — so metered usage no longer lags what the provider actually counted.
- Manual `/ctx-handover` no longer drops the turn-scoped signal.
- A single over-ceiling message renders at least its head + a capped prefix instead of zero fold material; length-finished summaries carry a truncation mark; hintless sweeps can re-open generation-keyed tombstones; load-time single-consumption validation; fold-span dispatches bypass the side-dispatch budget; ladder commits are idempotent with a T3 adjacency crash guard; the ladder ships after a surface re-projection via summary-id re-location; the cooldown cut-in no longer gates on the ladder interval; ladder starvation under sustained emergency pressure is fixed; trimMode/trimEnabled semantics are enforced; the frontier only ever advances.
- **Tool-call appendix reaches the fold material again** (regression shipped inside 1.11.0's own development): the P1-5 refactor captured the rendered body as `const text` while the `[tool_calls]` appendix still did `text +=`; the TypeError was swallowed by the surrounding catch, so no fold material ever carried the tool-call listing. Restored to `let` with a regression test.
- Config asks the classifier kind before its kind-specific fields (intent routing UX).
- Summary-failure log lines (`summary-fail why=stream-error`) now surface the adapter's failure detail (message/code, whitespace-collapsed, 300-char cap) instead of a bare finish kind — upstream rejections are no longer indistinguishable from empty replies.

#### Changed

- **Compatibility floor**: `engines.dsh` is now `>=0.2.2-rc.1` (was `>=0.2.1-rc.1`). The four preset overrides in `cordis.patch.yml` match the 0.2.2-rc.1 shipped presets field by field: `tool-fs` `applyPatch: false`, `tool-fs-search` `sampleOverCapGlobResults: false`, the subagent spawn row with `modelSelection` + `modelDiscovery`, `profileContext` disabled expression guards, no `list-agents` row.

### 中文

#### 新增

- **T1/T2/T3 阶梯折叠**（上下文修剪引擎，`trimLadderEnabled`，`auto` 模式默认开启）：T1 折叠原始消息区间（原有行为）；T2 把一段连续的活跃 T1 摘要蒸馏为一个块；T3 同理蒸馏活跃 T2 块。被消费的块停用（永不删除），其覆盖面由消费块接管，长会话的出站视图不再逐轮上爬。触发在同一空闲边界、原始层级之后，优先级 `emergency → pressure → growth → ladder（T3/T2 按摘要质量取优）`，阶梯间隔 120 秒。可调参数：`trimLadderT2Tokens`（8000）/`trimLadderT2MinBlocks`（3）/`trimLadderT3Tokens`（6000）/`trimLadderT3MinBlocks`（2）；`trimMaxFoldsPerHour` 为持续满速生成从 6 提到 12 再到 16。
- **模型看不见水位**：修剪机制对模型可见的数字读数全部移除——`[SWITCHMAN:TRIM]` 上下文行、水位的 `used ~Nk of budget A/B/C` 头、`ctx_trim_status` 的窗口/阈值/view 行。判断回归任务本身；本轮读预算拒绝消息保留数字（那是本轮读闸，不是会话水位）。人的诊断走 `decisions.log` 与客户端徽标。（设计见 `docs/ladder-fold.md`；设计参考 billion-context 的分层折叠。）
- `wmHardTokens` 120k → 95k，与修剪压力线对齐，硬上限与修剪压力合成一条曲线。
- **折叠失败兜底链**：新增 `trimFoldFallbackModel` 路由（设置 → 上下文裁剪 → 折叠异常兜底模型），摘要失败先换兜底模型重试再降级——压力折叠此时才退回机械折叠（结果标 `fallback=mechanical`），增长档保持 fail-open，阶梯蒸馏永不机械。摘要模型（`trimSideModel`）首次渲染到设置页（此前只有数据链无 UI），下拉默认「跟随会话模型」而非留空。

#### 修复

- 修剪设置卡真正可保存了：`host/routes.js` 的 `coerceValues`/`snapshotOf` 此前没有任何 trim 字段，客户端页面的每次保存都被服务端丢弃；现在全部 trim 字段参与 coerce、快照与围栏。（阶梯开发中发现的既有 bug。）
- 设置保存对相等配置返回 409：围栏相等性不再区分键序。
- 水位按线上口径计量——`max(view, wire)`——计量不再滞后供应商实际计数。
- 手动 `/ctx-handover` 不再丢失轮级信号。
- 单条超顶消息至少渲染头部 + 截断前缀而非零材料；长度完成的摘要带截断标记；无提示清扫可重新打开 generation 键控墓碑；加载期单次消费校验；fold-span 派发绕过侧派发预算；阶梯提交幂等并有 T3 相邻崩溃守卫；阶梯经 summary-id 重定位在表面重投影后发送；冷却切入不再被阶梯间隔闸住；持续紧急压力下的阶梯饥饿已修；trimMode/trimEnabled 语义强制执行；frontier 只前进。
- **tool_calls 附录重新进入折叠材料**（1.11.0 开发期自身引入的回归）：P1-5 重构把渲染结果捕获为 `const text`，而下方的 `[tool_calls]` 附录仍执行 `text +=`；TypeError 被外层 catch 吞掉，折叠材料从此不再携带工具调用清单。改回 `let` 并加回归测试。
- 配置页先问分类器类型、再问其专属字段（意图路由交互）。
- 摘要失败日志（`summary-fail why=stream-error`）现在带出适配器的失败详情（message/code，空白折叠，300 字符截断），不再只有裸 finish 类型——上游秒拒从此有迹可查。

#### 变更

- **兼容下限**：`engines.dsh` 提升至 `>=0.2.2-rc.1`（原 `>=0.2.1-rc.1`）。`cordis.patch.yml` 的四个预设覆盖与 0.2.2-rc.1 出厂预设逐字段一致：`tool-fs` `applyPatch: false`、`tool-fs-search` `sampleOverCapGlobResults: false`、subagent spawn 行 `modelSelection` + `modelDiscovery`、`profileContext` disabled 表达式守卫、无 `list-agents` 行。

[Unreleased]: https://github.com/mrzturn/dsh-switchman/compare/v1.11.8...HEAD
[1.11.8]: https://github.com/mrzturn/dsh-switchman/compare/v1.11.7...v1.11.8
[1.11.7]: https://github.com/mrzturn/dsh-switchman/compare/v1.11.6...v1.11.7
[1.11.6]: https://github.com/mrzturn/dsh-switchman/compare/v1.11.5...v1.11.6
[1.11.5]: https://github.com/mrzturn/dsh-switchman/compare/v1.11.4...v1.11.5
[1.11.4]: https://github.com/mrzturn/dsh-switchman/compare/v1.11.3...v1.11.4
[1.11.3]: https://github.com/mrzturn/dsh-switchman/compare/v1.11.2...v1.11.3
[1.11.2]: https://github.com/mrzturn/dsh-switchman/compare/v1.11.1...v1.11.2

[1.11.1]: https://github.com/mrzturn/dsh-switchman/compare/v1.11.0...v1.11.1
