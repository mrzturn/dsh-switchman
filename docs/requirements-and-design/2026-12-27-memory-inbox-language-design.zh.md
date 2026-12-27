# 中文简报 — 记忆：待收纳计数、待处理提示、入口红点与记忆语言

> 对应英文设计文档：[2026-12-27-memory-inbox-language-design.md](./2026-12-27-memory-inbox-language-design.md)（v0.1，2026-12-27）。本文件是给人看的中文摘要；执行口径以英文文档为准。

## 需求（四项，1.20.0 一并交付）

1. 记忆管理器「全局 / 项目」下拉的每一行显示该层的**待收纳**数量。
2. 任一项目存在待收纳记忆时，选择器旁出现醒目提示条：项目数 + 条目总数 +「去处理」按钮（一键切到待收纳视图）。
3. 设置页有未保存改动时，侧栏「调度中心」入口显示红点。
4. **记忆语言**：全局默认 + 单项目覆盖；未设置则由模型自行决定。

## 已确认决策

- **语言是两层封闭模型**：全局层就是下拉里的 Global 行；项目层取值 `inherit`（默认，存 `""`）、`auto`（模型决定，且**覆盖**继承来的全局设置）或白名单语言代码。解析为 `项目 || 全局`；值永远是白名单代码，不接受自由文本，用户输入不会进入提示词。
- **存储在 `meta.json`**（`projects[key].memoryLanguage`，全局层放保留键 `projects.global`），不进 `host/config.js`，因此不动设置字段对等测试。语言是**偏好而非内容**：不带 CAS 戳、后写覆盖。
- **注入放在尾部上下文** `switchman:memory-index`（解析出语言时在索引前加一行）；头部静态段字节不变，保护提示词缓存前缀。未设置时不加任何行，行为与之前完全一致。
- **计数在路由拼装、不落盘**：`listProjects()` 仍只读 `meta.json`，projects 路由给每行补 `inbox`；客户端每次写入后重拉项目列表，计数随条目走。
- **入口红点用模块级 store，按实例 token 记脏**：`SwitchmanSettingsPage` 最多挂三份，各发各的脏标记，红点取并集，互不覆盖。

## 主要改动

| 位置 | 内容 |
|---|---|
| `host/memory/store.js` | 白名单 `MEMORY_LANGUAGES`（10 个代码）、`normalizeMemoryLanguage`、`tierKeyOf`（无 cwd 会话回退全局层）、`tierRecord`、`listProjects` 行加 `memoryLanguage` / `effectiveLanguage`、`touchProject` 保留语言字段、`setMemoryLanguage`、`countInbox` |
| `host/memory/routes.js` | projects 路由每行加 `inbox`；新增 `GET` / `PUT /api/dsh-switchman/memory/language`（无戳，`DELETE` 405） |
| `host/memory/recall.js` | `renderMemoryLanguage`，单次 `readMeta()` 同时取设置与解析值；`memoryInjectMax` 为 0 时仍渲染语言行 |
| `client.js` | 下拉行计数、`loadProjects` 随 `refresh()` 重拉、提示条与「去处理」、语言选择器（endonym 显示、存代码）、`panelDirty` store + `sidebar.panellist.trailing` 红点；9 个键 × 11 个字典 |
| render kit | mock 的项目行带新字段并提供 `memory/language` 路由 |

### 发布评审修复（1.20.0）

- **zh-TW 必须保持繁体**：九个键曾整块从 zh 字典粘贴；`scripts/test/i18n-zh-tw.test.mjs` 拒绝 zh-TW 字典内出现仅简体字符，并以 zh 块会触发作为对照。
- **不产生幻影项目行**：`setMemoryLanguage` 对没有登记行的项目拒绝（`INVALID_PROJECT` 400）——否则会写出一条没有 `path`、在选择器里显示为裸 key 的行；全局层（从不列出）仍按需创建。
- **旧版宿主**：项目行没有 `memoryLanguage` 字段时客户端隐藏语言选择器（`languageSupported`）——该宿主也没有 `memory/language` 路由，写一次失败一次。
- **仅有目录的层**：`listProjects()` 每行带 `registered: true | false`（`false`：只在 `projects/` 下有目录、`meta.json` 没有登记行的项目——为了让其条目可达仍然列出）；客户端在这些行不提供选择器（`languageWritable`），因为宿主会拒绝写入。

## 风险与边界

- projects 路由每次调用会读所有项目的全部条目（仅设置页调用，不在模型路径上，成本可控，已接受）。
- trailing 槽位按 DSH 契约只能放非交互装饰内容；折叠态下叠在图标右上角、悬停出现取消固定按钮时会淡出，均已接受。
- 降级到旧版：旧版忽略 `projects.global`，项目层的语言字段会在下一次 touch 时被丢掉；不影响任何条目内容。
- 发布前抓到并修掉一个真实缺陷：无 cwd 会话里 `normalizeProjectKey(null)` 抛错被尾部上下文的 fail-open 吞成空记忆载荷，现由 `tierKeyOf` 回退全局层，测试已钉住。

## 未做（未要求）

记忆 tab 标签上的待收纳数；单条记忆级别的语言覆盖。
