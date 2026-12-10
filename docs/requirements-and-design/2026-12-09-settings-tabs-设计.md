# dsh-switchman 设置页 — 页签式配置与独立保存设计

> 版本：v1.0　　日期：2026-12-09　　状态：已定稿（v1 已随 1.11.15 发布；全部开放问题已由用户确认，见第 7 节）　　关联模块：`client.js`（设置页渲染）、`host/routes.js`（配置写入接口）
>
> **已确认决策（2026-12-09，来源：用户需求原话）**：
> - **页签式布局**：配置页由单页长表单改为页签切换。
> - **按功能归类**：一类功能的配置放在同一个页签。
> - **独立保存**：每个配置页（页签）有单独的保存按钮。
> - **保存入口常驻且醒目**：保存按钮放在最显眼的位置，不随滚动消失。
> - **外观**：配置页要美观且风格一致。

## 1. 需求概述

dsh-switchman 的配置页目前把 7 个配置分区自上而下堆在一页里，保存入口只有页面最底部的一处：页面长，保存按钮不醒目，滚回底部才能保存。本次改造在现有页面组件 `SwitchmanSettingsPage` 和现有写入接口 `POST /api/dsh-switchman/config` 之上完成，不新增配置字段、不改 Host 接口：

- **按功能分页签**：一次只呈现一类配置，页签间即时切换。
- **按页签判脏**：哪个页签有未保存的更改，一眼可见。
- **每页签独立保存**：每个页签有自己的保存入口与状态文案。
- **保存入口常驻**：保存栏吸在面板底部，内容滚到哪里都不消失；保存是页面上唯一的实心主按钮。

## 2. 现状分析（带代码证据；核对日期 2026-12-09，行号可能漂移，以符号名为准）

### 2.1 关键调用链

```text
DSH 设置页
  └─ 插槽 settings.section（id 'dsh-switchman'，order 50）        // client.js:8868-8878
DSH 插件页卡片
  └─ 插槽 plugins.bundle.config（key 'dsh-switchman'）            // client.js:8882-8890
       └─ SwitchmanSettingsPage({ t, locale, setUiLocale })       // client.js:6147
            ├─ 当前值   current = readCurrent(form)               // client.js:6288（readCurrent 定义于 :533）
            ├─ 整页判脏 dirty = !sameValues(current, values)       // client.js:6344（canonical 定义于 :660-746）
            ├─ 渲染     7 个 <section> 顺序堆叠 + 全局页脚          // client.js:7446 起至页脚
            └─ 保存     保存处理，起点 sameValues(current, desired) // client.js:6662 起
                        └─ 响应 409 → setConflicted(true)          // client.js:6712-6715
            保存禁用   !form.writable || saving || conflicted || invalid || !dirty   // client.js:6841

Host 侧（客户端提交处未按 URL 字面量检索到，落地时沿保存处理向下核对）
  POST /api/dsh-switchman/config  { expected, values }            // host/routes.js:14-16
    ├─ 缺少 expected → 400                                        // host/routes.js:693-694
    └─ expected 与磁盘不一致 → 409 + 最新值                        // host/routes.js:14-16
```

### 2.2 现有逻辑清单

| 块 | 逻辑（证据） | 对本需求影响 |
|---|---|---|
| 界面分区 | 标题 `uiSectionTitle`（`client.js:7448`）；界面语言选择后即时预览（`applyUiLocale` 注释，`:8715-8723`） | ✅ 内容复用，并入「通用」页签 |
| 语言分区 | 标题 `langSectionTitle`（`client.js:7482`）；`langScope` + `LANG_FIELDS` 三项（`:176`） | ✅ 内容复用，并入「通用」页签 |
| 派发池分区（`client.js:7574-7691`） | 标题（`:7582`）；h4 模型分级小节（`:7654`）；另一 h4 小节（`:7663`，标题未记录）；执行力度帮助文案（`:7686`） | ✅ 独立页签 |
| 意图识别分区（`client.js:7693-8043`） | 标题（`:7701`）；分类器、候选、数值字段、兜底路由 | ✅ 独立页签 |
| 约束与技能分区（`client.js:8045` 起） | 标题（`:8053`）；6 个开关/目录字段的编辑点在 `:8069`、`:8085`、`:8102`、`:8119`、`:8136`、`:8153` | ✅ 独立页签 |
| 上下文水位分区（`client.js:8163` 起） | 标题（`:8168`）；水位数值与开关；成本档开关（`:8253`）；h4 子代理小节（`wmSubagentTitle`，`:8295`）；**h4 上下文裁剪小节（`:8334`，与水位同属一个 section）** | ❌ 需拆分：裁剪独立成页签 |
| 智能体团队分区（`client.js:8524-8618`） | 标题（`:8532`）；团队模式、白名单同步及同步状态提示（`:8615-8617`） | ✅ 独立页签 |
| 全局页脚（`client.js:8619` 起，全文件唯一） | 状态文案按 失败 / 冲突 / 保存中 / 只读 取值（`:8626-8638`）；「放弃」按钮仅在存在草稿、失败或冲突时出现（`:8644-8658`）；「保存」按钮透明描边、品牌色文字，受 `saveDisabled` 控制（`:8659-8667`） | ❌ 需改造：改为吸底栏并绑定当前页签 |
| 判脏与保存（`client.js:6288`、`:6344`、`:6662` 起） | 整页粒度：`dirty`、`desired`、409 → `conflicted` | ❌ 需改造：按页签粒度 |

补充：页面同时挂在两个入口（设置页、插件页卡片），见 `client.js:8868-8890`，两处必须同时成立。

### 2.3 可参照样板

1. **DSH 原生分段页签**（DSH 克隆 `packages/client/ui-primitives/src/SegmentedTabs.module.css`）：
   - 容器：内边距 4px，圆角 `var(--dsw-radius-lg)`，背景 `var(--dsw-alias-bg-module-platform)`。
   - 页签：高 34px，左右内边距 12px，圆角 `var(--dsw-radius-md)`，字号 14px / 行高 20px，文字色 `var(--dsw-alias-label-secondary)`。
   - 选中项：文字色 `var(--dsw-alias-label-primary)`、字重 500；底色药丸 `var(--dsw-alias-bg-layer-3)`，描边 0.5px `var(--dsw-alias-border-l3)`。
   - 焦点环：`var(--dsw-focus-ring-width)` solid `var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary))`，偏移 -2px。
2. **DSH 主按钮 token**：填充 `--dsw-alias-button-primary-fill`，文字 `--dsw-alias-label-primary-foreground`，悬停 `--dsw-alias-button-primary-hover`，禁用 `--dsw-alias-button-primary-dimmed`。
3. **本页现有样式 `STYLE`（`client.js:5384-5673`）**：文字色用 `--dsw-alias-label-primary/secondary/tertiary`；分隔线 0.5px `--dsw-alias-border-l1`；页脚布局（`:5442-5451`）为 flex 两端对齐、间距 12px、可换行；按钮 `buttonBase`（`:5465-5474`）为 13px、`--dsw-radius-xs` 圆角、透明背景。
4. **差异**：本页现有控件是紧凑规格（13px、xs 圆角、透明描边按钮），DSH 原生页签与主按钮是 34px 规格。两者如何取舍见第 7 节 Q3（已定：新增控件对齐 DSH 原生规格，现有行控件不动）。

### 2.4 接口与字段现状

| 关注点 | 现状 | 影响 |
|---|---|---|
| 读取配置 | 页面挂载时从 Host 路由族加载快照（`client.js:8866-8867` 注释） | ✅ 不改 |
| 写入配置 | `POST /api/dsh-switchman/config`，载荷 `{ expected, values }`，`expected` 必填（`host/routes.js:693-694`） | ✅ 接口不改；方案 B 下 `values` 改由「已保存基线 + 当前页签字段」拼出 |
| 并发冲突 | `expected` 与磁盘不一致 → 409 + 最新值（`host/routes.js:14-16`） | ✅ 语义不改 |
| 配置字段 | 全集 `ALL_FIELDS（client.js:384-438）` | ✅ 不新增、不删除字段 |
| 界面文案 | 内联字典共 11 份（`DICTS` `client.js:872`、`EXTRA_UI_DICTS` `:1563`）；分区标题键 8 个 | ❌ 需新增页签与状态文案，11 份同步 |

## 3. 差异点对比表

| # | 差异点 | 现状 | 本需求要求 |
|---|---|---|---|
| D1 | 页面组织 | 7 个 `<section>` 自上而下堆叠（`client.js:7446` 起至页脚） | 页签切换，一次只显示一类配置 |
| D2 | 功能归类 | 裁剪是水位分区里的 h4 小节（`client.js:8334`）；界面与语言各为独立分区（`:7446`、`:7477`） | 一类功能一个页签：裁剪独立；界面 + 语言合并为「通用」 |
| D3 | 保存入口 | 全页唯一页脚（`client.js:8619` 起），位于内容最末 | 每个页签有独立保存入口 |
| D4 | 保存按钮可见性 | 页脚随内容滚动；按钮为透明描边的文字按钮（`client.js:8659-8667`） | 常驻吸底，全页最显眼（实心主按钮） |
| D5 | 保存范围与判脏 | 判脏与保存均为整页粒度：`dirty`（`:6344`）、`saveDisabled`（`:6841`）、整份 `values` 写入 | 按页签判脏、按页签保存（范围见第 7 节 Q1，已定） |
| D6 | 状态与校验归属 | `saving` / `failed` / `conflicted` / `invalid` 均为整页状态（`:6841`、`:8626-8638`） | 状态文案反映当前页签；校验可按页签归属 |
| D7 | 文案 | 仅有 8 个分区标题键 | 新增页签短标签与状态文案，11 份字典同步 |

## 4. 技术方案

### 4.1 页签骨架（对应 D1 / D2）

新增 `TAB_GROUPS`，紧随 `ALL_FIELDS`（`client.js:438` 之后）。每项为 `{ id, labelKey, fields }`，`fields` 只引用 `ALL_FIELDS` 中已有的键。页签顺序沿用现有页面顺序：

| id | 中文标签（建议） | 英文标签（建议） | 归入的字段（取自 `ALL_FIELDS`） |
|---|---|---|---|
| `general` | 通用 | General | `uiLocale`、`langScope`、`LANG_FIELDS`（3 项语言偏好） |
| `dispatch` | 派发池 | Dispatch | `POOL_FIELDS` 的 `field` / `manualField` / `effortsField`、`modelRank`、`dispatchEnforce` |
| `intent` | 意图识别 | Intent | `intentEnabled`、`intentClassifier``Route / Effort / Kind / Endpoint / SystemoneModel`、`intentCandidates`、`INTENT_NUMBER_FIELDS`、`intentFallbackRoute` |
| `constraints` | 约束与技能 | Constraints | `constraintsEnabled`、`skillRegistryDir`、`poolFeedbackEnabled`、`dispatchStatsEnabled`、`poolDifferentiationEnabled`、`editFeedbackEnabled` |
| `watermark` | 上下文水位 | Watermark | `WM_NUMBER_FIELDS`、`wmDenyMode`、`wmAutoHandover`、`wmSubagentCap`、`wmDynamicEnabled`、`wmCacheAdaptive`、`wmHandoffSplit`、`costProfileEnabled` |
| `trim` | 上下文裁剪 | Trim | `trimMode`、`trimEnabled`、`trimLadderEnabled`、`trimBudgetEnabled`、`trimProtectTaskIntent`、`trimCriticalRelief`、`trimVerboseLog`、`surfaceFold`、`trimSideModel`、`trimFoldFallbackModel`、`trimStateDir`、`TRIM_NUMBER_FIELDS` |
| `teams` | 智能体团队 | Teams | `teamsMode`、`syncWhitelist` |

- **渲染结构**：页签栏（`role="tablist"`）+ 7 个面板（`role="tabpanel"`）。所有面板保持挂载，非当前面板加 `hidden` 且 `display: none`，避免切换时丢失编辑器内部状态（风险 R4）。
- **拆分与合并**：裁剪小节从水位分区拆出，拆分点在 `client.js:8334` 的 h4（落地时核对该处是否与前段共用容器）；界面、语言两个分区并入同一面板，各自标题降为面板内小标题。
- **当前页签**：`activeTab` 为组件内状态，默认第一个页签，不做持久化。

### 4.2 页签外观与风格一致性（对应 D1 及「外观一致」需求）

- **页签栏**：flex 布局，允许换行（窄面板下 7 个页签会排成两行），间距 2px；容器规格照搬 2.3 第 1 条。
- **页签**：尺寸、字号、圆角、配色照搬 2.3 第 1 条。选中项各自绘制底色药丸，不做 DSH 原生的滑动指示块——滑动指示块在换行后无法计算位移，静态药丸在静止状态下观感相同，也不依赖动效。
- **未保存标记**：有未保存更改的页签，标签后加 6px 圆点（`--dsw-alias-state-business-primary`）。
- **细节**：选中态字重 500 会改变页签宽度，落地时用不可见的 500 字宽占位避免切换抖动。
- **键盘与读屏**：Left / Right 切换相邻页签，Home / End 跳到首尾；`aria-selected`、`aria-controls`、`aria-labelledby` 齐全。

### 4.3 吸底保存栏与主按钮（对应 D3 / D4）

- **位置**：页面根节点末尾、面板之后，整页只有一条，内容绑定当前页签。隐藏的面板无法承载可见的吸底元素，一条栏即可覆盖所有页签。
- **吸底**：`position: sticky; bottom: 0`，相对最近 的滚动祖先吸附；任何时候都渲染，不随状态隐藏。
- **样式**：布局与分隔线沿用现有 `STYLE.footer`（`client.js:5442-5451`），去掉顶部外边距，补背景色（风险 R3）。
- **左侧**：状态文案（`role="status"`），取值顺序为 有未保存的更改 / 保存中 / 保存失败 / 冲突 / 只读；后四种复用现有文案键。
- **右侧**：「放弃」（次级样式，复用 `discard` 文案键，仅当前页签有更改、失败或冲突时出现）+「保存」（实心主按钮，高 34px 与页签同高，配色用 2.3 第 2 条的 token）。无未保存更改、保存中、冲突、无效、只读时置灰。
- **为什么放底部**：页签栏在窄面板下会换成两行，放在其右侧位置不固定；底部吸底是「改完即保存」的自然动线，且整页只有这一个实心按钮，最显眼。

### 4.4 按页签判脏、校验与状态（对应 D5 / D6）

- **按键集比较**：给 `canonical(values)` 增加可选的键集合参数，拼装逻辑不变，仅在序列化前按键集合过滤。现有拼装顺序固定，过滤后结果仍然确定。

```js
// 现状：client.js:660-746，canonical(values) 拼出全字段对象后直接 JSON.stringify
function canonical(values, keys = null) {
  const object = { /* 现有拼装，原样保留 */ };
  return JSON.stringify(
    keys ? Object.fromEntries(Object.entries(object).filter(([k]) => keys.has(k))) : object,
  );
}
// 页签判脏：当前页签字段与已保存基线不一致
const tabDirty = (tab) =>
  canonical(current, new Set(tab.fields)) !== canonical(values, new Set(tab.fields));
```

- **整页判脏**：`dirty` 改为「任一页签有未保存更改」，与现状等价，依赖它的现有逻辑不受影响。
- **校验归属**：`invalid` 目前是整页状态，落地时先核对其计算处（`client.js:6344-6841` 之间），再让无效项可归到所属页签。方案 B 下只有本页签的无效项阻止本页签保存；方案 A 下任一无效项阻止所有保存，与现状一致。
- **冲突与进行中**：409 冲突保持整页语义（风险 R7）；`saving` 保持整页互斥，同一时刻只有一个保存请求。

### 4.5 保存范围与写入载荷（对应 D5；按第 7 节 Q1 的已定方案 B）

两种方案都沿用现有接口与并发围栏：`expected` 固定传已保存基线（整份），因为围栏校验的是磁盘上的整份配置。

```js
// 方案 B：只写当前页签的字段（tab 为 TAB_GROUPS 中当前项；values 为已保存基线，current 为当前值）
const keys = new Set(tab.fields);
const payload = { ...values, ...pick(current, keys) };
// 提交 { expected: values, values: payload }
// 成功后：用服务端返回值刷新本页签字段的基线与表单，其余字段基线不变

// 方案 A：写整份当前表单（与现状一致），按钮状态只看当前页签
const payload = desired; // 现有保存处理构造的整份值（client.js:6662 起）
```

| 对比项 | 方案 A：保存整份表单 | 方案 B：只保存当前页签 |
|---|---|---|
| 与「每个配置页有单独的保存按钮」的贴合度 | 按钮分开，保存范围仍是整页 | 保存范围与按钮一致 |
| 误存其他页签改到一半的内容 | 会 | 不会 |
| 实现复杂度 | 低，沿用现有保存处理 | 中，需按页签拼载荷、刷新基线、归属校验 |
| 跨页签联动校验风险 | 无 | 取决于 Host（风险 R2） |
| 保存后其他页签的状态 | 全部变为已保存 | 仍保持未保存 |

倾向方案 B。落地前必须先确认风险 R2；若 Host 存在跨页签的联动校验，退回方案 A。

### 4.6 文案与无障碍（对应 D7）

- 新增文案键（名称为建议）：页签标签 `tabGeneral` / `tabDispatch` / `tabIntent` / `tabConstraints` / `tabWatermark` / `tabTrim` / `tabTeams`；状态 `tabUnsaved`（有未保存的更改）；页签栏读屏名称 `tabsLabel`。
- 11 份字典同步补齐；保存、放弃、冲突、失败、只读沿用现有键。

### 4.7 字段归属不变量与回归保障（对应 D5 / D7）

- **不变量**：所有页签的 `fields` 并集与 `ALL_FIELDS` 完全相等（每个键恰好出现一次），保证没有字段因拆分而无处编辑或保存不到。
- **新增测试**：上述不变量；修改某页签字段只让该页签变脏；方案 B 的保存载荷等于「基线 + 当前页签字段」；新增文案键在 11 份字典中齐全。

## 5. 数据来源口径

1. **【已定】字段全集**：取 `ALL_FIELDS`（`client.js:384-438`）。页签字段列表只引用、不新增。
2. **【已定】当前值与基线**：当前值取 `readCurrent(form)`（`client.js:533`、`:6288`）；基线取已保存快照 `values`（`client.js:6344`）；比较统一走 `canonical()`（`client.js:660-746`）。
3. **【已定】写入接口与围栏**：`POST /api/dsh-switchman/config`，载荷 `{ expected, values }`（`host/routes.js:14-16`、`:691-706`），接口不改。
4. **【已定】保存载荷取值**：方案 B —— 取「已保存基线 + 当前页签字段」（方案 A 取整份当前表单，已否决；见第 7 节 Q1）。
5. **【已定】当前页签**：内存状态，默认第一个页签，不持久化。

## 6. 影响面与风险

| 风险 | 说明 | 应对 |
|---|---|---|
| R1 吸底不生效 | `position: sticky` 只相对最近的滚动祖先吸附；从两个插槽到 DSH 滚动容器之间若有 `overflow` 裁剪的祖先，吸底会失效。该祖先链未核对 | 实现前在 DSH 源码中核对两处插槽的祖先链；若失效，改为页面自管高度并使用内部滚动 |
| R2 跨页签联动校验 | 方案 B 下，本页签的新值会与其他页签在磁盘上的旧值组合；Host 是否接受该组合未核对 | 实现前核对 Host 保存链路的校验；存在联动校验则退回方案 A |
| R3 吸底栏背景 | 页面自身不设背景（`STYLE.page`，`client.js:5385`）；吸底栏需与设置页表面同色，对应 token 未核对 | 核对设置页容器的背景 token；拿不准时用半透明表面 + 背景模糊 |
| R4 隐藏面板的内部状态 | 部分编辑器可能把草稿放在组件内部状态 | 所有面板保持挂载，仅隐藏非当前面板 |
| R5 校验与冲突归属 | `invalid` / `conflicted` 目前是整页状态，按页签拆分时可能漏判或误放行 | 409 冲突保持整页语义不变；`invalid` 核对计算处后按页签归属，并加测试覆盖 |
| R6 字段漏归属 | 某字段未归入任何页签将无法保存 | 字段归属不变量测试（见 4.7） |
| R7 冲突后放弃会丢其他页签草稿 | 现有 409 处理要求放弃草稿（`client.js:6712-6715`，文案 `saveConflict`） | v1 沿用现有冲突模型，不改语义；状态文案明示将放弃所有页签的未保存更改 |
| R8 视觉不一致 | 新控件若自定尺寸与配色，会与 DSH 原生控件、页面现有行控件形成两套风格 | 新控件只用 DSH 主题 token 并对齐原生规格；现有行控件本次不动 |
| R9 字典漂移 | 新增文案需 11 份字典同步，漏加会回退到基础语言 | 为新增键补字典对照测试；落地时确认 `scripts/test/` 是否已有同类测试可扩展 |

## 7. 开放问题清单（已全部确认）

1. **【已定】页签式布局**：单页长表单改为页签切换。
2. **【已定】按功能归类**：一类功能一个页签。
3. **【已定】独立保存**：每个页签有单独的保存按钮。
4. **【已定】保存入口常驻且醒目**：不随滚动消失。
5. **【已定·用户确认】Q1 保存范围**：页签上的「保存」只写本页签字段（方案 B），不写整份表单。实施：载荷 = Host 当前快照 + 本页签字段，围栏 `expected` 仍传整份快照。
6. **【已定·用户确认】Q2 页签划分**：按 4.1 的 7 个页签执行（界面 + 语言合并为「通用」，裁剪独立）。实施：`TAB_GROUPS` 恰好划分 `ALL_FIELDS`，由 `settings-fields-parity` 测试守护。
7. **【已定·用户确认】Q3 视觉口径**：新增的页签、保存栏、主按钮对齐 DSH 原生 34px 规格，页面现有行控件保持不动。
8. **【已定·用户确认】Q4 页签栏吸顶**：用户明确要求页签栏固定在顶部、滚动时始终可见，与底栏对称。已实施 `position: sticky; top: 0`（原「v1 不吸顶」的倾向作废）。
9. **【已定·用户确认】Q5 保存栏位置**：底部吸底栏右侧（而非页签栏右侧）。实施：`position: sticky; bottom: 0`，状态文字居左、「放弃」与「保存」居右。

> **确认状态说明**：Q4 由用户在实施过程中明确要求（2026-12-09，页签栏吸顶）。Q1、Q2、Q3、Q5 在实现完成并目视验收后由用户整体确认（2026-12-09，答复「就按照这样」，接受全部倾向方案）。五项均为已定，不再是工作假设；如需调整，改动位置如下：Q1（改为整份保存）与 Q2（页签重划分）集中在 `TAB_GROUPS` 与 `save()`；Q5 需移动保存栏的渲染位置。

## 9. 落地结果与评审结论（2026-12-09 补记）

- **实现范围**：`client.js`（页签骨架、按页签判脏/校验/保存、吸底保存栏、键盘无障碍）+ `scripts/test/settings-fields-parity.test.mjs`（字段归属不变量、文案键字符串字面量断言）。`npm test` 528 项通过，`validate.mjs` 8 项通过。
- **保存范围（Q1）按方案 B 实施**：载荷 = Host 当前快照 + 本页签字段；围栏 `expected` 仍传整份快照，409 冲突语义不变。
- **「放弃」为按页签**（与设计 4.3 一致）：仅放弃当前页签的更改，其他页签草稿保留。唯一的例外是 409 冲突：此时配置已被别处改写，整页放弃并载入新值，状态文案 `saveConflictTabs` 明示会放弃所有页签；普通保存失败不清任何草稿，「放弃」仍只作用于当前页签。
- **禁用态**：保存按钮在无更改 / 只读 / 无效 / 冲突 / 保存中时置灰（`opacity: 0.5`、默认光标）；「放弃」为 DSH ghost 风格次级按钮（透明底 + 细描边），仅当前页签有更改、失败或冲突时出现。
- **独立评审**：核心保存/围栏/冲突路径无阻断问题；4 项 should-fix（死代码、放弃粒度、禁用态样式、次级按钮配色）与 6 项 nit 已全部修复并回归。
- **派发池已选行为单行四列 grid（最终方案，经三轮目视反馈收敛）**：中间尝试过「两行式」与「可换行 flex + 7em 下限」，均已废弃——前者把常用控件拆到两行，后者在窄卡片里仍会随机换行。最终 `STYLE.poolRow` 为 `gridTemplateColumns: '14px minmax(14em, max-content) max-content max-content'`：序号 / 模型名 / 档位下拉 / 操作按钮各占一条轨道，任何宽度下都不换行、不压扁下拉。第 3、4 列用 `max-content` 而非 `auto`：CSS Grid 只拉伸 `auto` 最大轨道，`auto` 曾把原生 `<select>` 撑到 ~240px 并在按钮后留白。配套：`poolRowEffort` 取消 flex 伸缩（`flex: 'none'`），`effortSelect(route, style)` 增加可选样式覆盖参数。意图页签的排序表（整页宽）仍用 `rankRow`，不受影响。
- **派发池卡片改为单列通栏（2026-12-09 第三次目视反馈）**：原 `poolGrid` 为 `repeat(auto-fit, minmax(min(320px, 100%), 1fr))` 两列自适应，用户反馈两个池子并列不如一行一个舒服。改为 `gridTemplateColumns: 'minmax(0, 1fr)'` 单列，六个池子自上而下等宽排列，与页签内其他区块（意图排序表）同为通栏，节奏一致。因通栏后每行可容纳更多内容，`poolList` 内部滚动上限由 320px 放宽到 420px，减少内部滚动；上限保留，避免某个池子模型很多时把后面的池子推得太远。
- **吸顶/吸底布局已用真实 Chrome 布局引擎验证（2026-12-09）**：jsdom 不做布局，测不了 sticky；改用无头 Chrome 加载真实 `STYLE` 字面量 + DSH `.options` 滚动容器样式（`overflow-y: auto; padding: 0 24px 24px`），40 行内容下测得：顶部时页签栏 top=22（随内容），滚动到中部/底部后页签栏 top=0 贴顶、保存栏 bottom 贴底，上下两栏同时可见。页签栏用不透明 `module-platform` 底色 + 向下 16px 的 `layer-2` 阴影盖住与内容的间距，下方内容不会透出；底部 0.5px 发丝线与保存栏顶线一致。
- **未实证项**：真实 GUI 中的配色与字体细节需刷新设置页目视确认；自动化测试无法覆盖视觉表现。


## 8. 落地方案概览

改造后的结构：

```text
SwitchmanSettingsPage（client.js:6147）
  ├─ TAB_GROUPS（紧随 ALL_FIELDS，client.js:438 之后）
  ├─ activeTab 状态（默认第一个页签）
  ├─ 页签栏 role="tablist"
  ├─ 面板 ×7 role="tabpanel"（全部保持挂载，非当前面板 hidden）
  │    ├─ 通用        ← 界面分区 + 语言分区
  │    ├─ 派发池      ← 派发池分区
  │    ├─ 意图识别    ← 意图识别分区
  │    ├─ 约束与技能  ← 约束与技能分区
  │    ├─ 上下文水位  ← 水位分区（裁剪小节之前的部分）
  │    ├─ 上下文裁剪  ← 水位分区中的裁剪小节（client.js:8334 起）
  │    └─ 智能体团队  ← 智能体团队分区
  └─ 吸底保存栏（一条，内容绑定当前页签）
```

| 文件 | 动作 | 职责 |
|---|---|---|
| `client.js` | 修改 | `TAB_GROUPS`；`canonical(values, keys)`；`SwitchmanSettingsPage` 的页签状态、面板拆分与合并、按页签保存/放弃；`STYLE` 新增页签栏、页签、吸底栏、主按钮样式；11 份字典新增文案键 |
| `scripts/test/` | 新增或扩展 | 字段归属不变量；按页签判脏与保存载荷；新增文案键的字典对照 |
| `host/*`、`cordis.patch.yml` | 不改动 | — |

**不改动范围**：现有行控件（输入框、下拉、开关）的外观；Host 接口与配置结构；会话头部徽标；四个出厂预设补丁。

**验证前置**：客户端包需重新加载后才能在 GUI 中验证；加载机制（是否热更新）未核对。

**验收检查**：

1. 设置页与插件页卡片两个入口均出现页签栏；切换即时；非当前面板不显示、不占位。
2. 修改某页签任一字段：仅该页签出现未保存圆点，保存栏显示「有未保存的更改」。
3. 保存栏在内容任意滚动位置均完整可见。
4. 无未保存更改的页签，保存按钮置灰；保存过程中置灰。
5. 保存成功后该页签圆点消失、状态文案更新；方案 B 下其他页签仍保持未保存。
6. 11 种界面语言下页签标签与新增状态文案均有译文，不出现原始键名。
7. 窄面板（页签换成两行）与深色主题下显示正常。
8. 冲突、保存失败、只读三项的表现与现状一致。
9. `node scripts/validate.mjs` 与 `scripts/test` 全部通过，新增测试通过。

## 附录 A：关键文件与行号速查

| 内容 | 位置 |
|---|---|
| 配置字段全集 `ALL_FIELDS` | `client.js:384-438` |
| 字段分组常量 | `LANG_FIELDS` `client.js:176`；`POOL_FIELDS` `:187`；`WM_NUMBER_FIELDS` `:199`；`INTENT_NUMBER_FIELDS` `:257`；`TRIM_NUMBER_FIELDS` `:303` |
| 当前值 `readCurrent(snapshot)` | `client.js:533` |
| 判脏比较 `canonical(values)` / `sameValues(left, right)` | `client.js:660-746` / `:749-751` |
| 内联字典 `DICTS` / `EXTRA_UI_DICTS` | `client.js:872` / `:1563`；11 份的标题行：zh `:889`、en `:1221`、zh-TW `:1575`、ja `:1896`、ko `:2205`、de `:2513`、es `:2824`、fr `:3136`、it `:3448`、pt `:3760`、ru `:4072` |
| 样式对象 `STYLE` | `client.js:5384-5673`（`page` `:5385`；`footer` `:5442`；`buttonBase` `:5465`；`sectionDivider` `:5475`；`subheading` `:5622`） |
| 页面组件 `SwitchmanSettingsPage` | `client.js:6147`（`conflicted` 状态 `:6172`；`current` `:6288`；`dirty` `:6344`；保存处理 `:6662` 起；409 `:6712-6715`；`saveDisabled` `:6841`） |
| 分区：界面 / 语言 | `client.js:7446` / `:7477` |
| 分区：派发池与模型排序 | `client.js:7574-7691` |
| 分区：意图识别 | `client.js:7693-8043` |
| 分区：约束识别与技能注解 | `client.js:8045` 起 |
| 分区：上下文水位（含裁剪小节 `:8334`） | `client.js:8163` 起 |
| 分区：智能体团队 | `client.js:8524-8618` |
| 全局页脚 | `client.js:8619` 起 |
| 文案函数 `t` / `applyUiLocale` | `client.js:8708-8714` / `:8719` |
| 插槽注册 `settings.section` / `plugins.bundle.config` | `client.js:8868-8878` / `:8882-8890` |
| 写入接口与并发围栏 | `host/routes.js:14-16`、`:691-706` |
| 可参照样板：分段页签规格 | DSH 克隆 `packages/client/ui-primitives/src/SegmentedTabs.module.css` |
| 可参照样板：滚动条皮肤 | DSH 克隆 `packages/client/ui-theme/src/styles/scrollbar.css` |
