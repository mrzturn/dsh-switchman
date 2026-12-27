# dsh-switchman

[English](./README.md) | **简体中文** | [繁體中文](./README.zh-TW.md) | [日本語](./README.ja.md) | [한국어](./README.ko.md) | [Español](./README.es.md) | [Français](./README.fr.md) | [Deutsch](./README.de.md) | [Italiano](./README.it.md) | [Português](./README.pt.md) | [Русский](./README.ru.md)

## 会话指令

在「设置 → dsh-switchman → 指令」中，通过 Markdown 编辑器填写系统提示词前、后的指令。新会话会固定配置，之后修改不会影响已有会话。普通预设将两段文字放在系统层：后指令在首次装配和重建时位于末尾，后续追加的系统片段仍可能排在它之后。完整提示词预设改用单独的「首条用户消息之前」字段，默认 switchman 编排也位于用户层，优先级低于系统指令。Switchman 折叠会保护该用户消息，但 DSH 原生压缩可能改写或移除它。指令会占用上下文；快照存储不可用或损坏时，会话可能无法启动或继续。

> **switchman 家族**，同一作者、同一套调度理念：[opencode-switchman](https://github.com/mrzturn/opencode-switchman)（OpenCode 原版）· [zcode-switchman](https://github.com/mrzturn/zcode-switchman)（ZCode 移植）· **dsh-switchman**（本仓库，DeepSeek Harness 版）。

![dsh-switchman — 上下文水位驱动扳道岔，把任务丢进对的车道](docs/assets/hero.svg)

> 上下文装上水表，任务自己找车道。

## 为什么需要它

用 DSH 干活久了有两件烦心事：一是会话越聊越重，上下文被历史撑到几十万 token，模型开始忘事、变慢、变贵，手动 /compact 又丢细节；二是 agent 真要委派时，理由往往不对——任务重、或者并行现成——新开的 subagent 把会话早就知道的东西重推一遍，省下的还不够贴进去的。

dsh-switchman 是一个 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（DSH）插件。装上之后，主模型照旧亲自干活，只是从此干得更精明：有所选择地干——轻活小活派进便宜的车道，急活难活按意图自动落位，最值得出手的部分才亲自上；摒弃臃肿、提炼精华地干——消化过的旧账自动折叠成紧凑摘要，水位表全程盯着量入为出，上下文始终轻装上阵；确有必要才带团队干——只有为上下文卫生、第二视角或你明确要求而委派时，才拉常驻队友上共享任务板分工，自己退到调度与验收；活多活重本身不是组团理由。它不是新模型，是一套挂在 DSH 上的调度规程加一个配置界面，一共做十件事：

**1. 上下文自动裁剪：会话越聊越长，成本始终压得住。** 手动 `/compact` 要等人、会丢细节，还把服务商的提示词缓存打穿。裁剪引擎把这些全自动：已被消化掉的对话区间，在空闲边界被折叠成紧凑的确定性摘要（side model 执笔，紧急压力下走无模型的机械折叠），此后每个出站请求都由折叠状态重建——摘要块顶替旧区间，活动尾部原样保留；存储的会话日志一个字节不改写，流式过程中绝不动手。折叠只追加、重建确定，两次折叠之间前缀字节不变，缓存照常命中；出问题一律 fail-open 退回透传，绝不产生坏请求。四档全自动（增长闸门 / 预算线 / 压力 / 紧急），另有 advisory 档让模型自己动手折——机制细节见文末「自动上下文裁剪」。

**2. 上下文水位：长会话不撑爆。** 每轮实时统计 token，三条水位线逐级加码：80k（soft，可调）要求更窄的读取——只有大批量低价值摄入可委派，从不因压力大而委派；130k（hard）收紧单次读取预算、引导收尾；200k（force）自动交接——写交接文档（追加式会话日志本身就是完整备份）、压缩上下文、唤醒续跑，任务不断线。交接那一刻还在跑的后台子智能体也不丢：id、任务、报告路径都写进交接文档，续跑的会话知道去哪收报告、不重复派活；每个子智能体另有独立硬顶，到顶写完 HANDOFF 摘要退场。水位读的是裁剪后模型真正看到的 view，重度折叠的会话不会被钉死在高位。没有折叠引擎（裁剪关闭或仅测量）时，阶梯不是照原样套用，而是从同样三个值推导——force 与 hard 各自保留 90%（hard 不超过推导后的 force），soft 取 soft 值与会话起始 + 20k 中较早到达者（`wmNoFoldTiers` = `derive`；`inherit` 按填写值原样使用）——并且 soft、hard 两线放行一个狭窄的派发许可：需要多个工具步骤的自包含子任务、或原始输出较大的读取，现在可以委派，而关键路径上的读取、决策与验证仍留在手里。折叠开启时，这些线除这一狭窄条款外不携带任何派发文本。不合手时可临时接管：`/ctx-pause` 停掉干预（测量照跑），`/ctx-resume` 随时恢复、重启后自动回来；`/ctx-handover` 不等水位到顶，主动发起同一次交接。 到达自身水位的子智能体会把任务交接出去——这从来不是工作的终点：父会话的上下文里会带着一行运行时提示，写明是哪个子智能体、确立了什么、还剩什么，并附上下一次派发要用的准确标签，而规则把续跑定为一项义务。续跑默认派全新的子智能体（仅当折叠开启且其上下文处于自身 soft 线或以下时，才沿用同一个子智能体）；连续三次续跑都没有让剩余量缩减，就会停掉该提示行并询问用户。折叠开启时，子智能体的 soft 和 hard 线保持静默——折叠引擎负责管理上下文——并且单个读取结果各自受限（`wmFoldReadCapTokens`，8000 tokens）：超大的 `read` / `glob` / `grep` 会截到上限并附上给出下一步 `offset` / `limit` 的提示，同一轮内继续读取、不会拒绝任何后续读取，`bash` 计数但从不截断。

**3. 意图识别自动抉择：消息进来，模型自动落位。** 给会话选上「Auto（意图识别）」，每条用户消息先由分类器小模型判型，落到最合适的候选——每个候选可附一句能力描述，供判型参考。同一轮锁定决策：置信度不足、或仍在缓存窗口内时沿用当前模型（prompt cache 续用，不白烧缓存钱）；置信度够高、或当前模型不在候选里才切换。切换在调用层静默完成，会话里不留「模型已切换」的噪音，输入框上方 chip 实时显示当前路由与置信度。分类器用决策小模型或通用对话模型都行，候选、阈值、缓存窗口随时回设置页调。

**4. Agent Teams：从单干到带团队。** 默认开启——装完即注入团队规程；想回到轻量单干，随时可关。设置页两个独立开关：**智能体团队模式**，打开后注入团队规程（自优先编排：默认在本会话内完成，仅在需要上下文卫生或第二视角时才委派 + 分级验证 + 共享任务板纪律），并自动启用 DSH 的 Agent Teams：主模型可拉常驻队友（`spawn_teammate`）、往共享任务板派活（`team_task_*`）、与队友互发消息；建团有明确纪律——每轮按三个结构性约束标签判定（可并行子任务 / 权限边界 / 能力缺口），命中至少两个即满足常驻团队的结构性前提——是否委派仍由自优先规则判定，一旦委派，团队是首选通道；未命中则在需要委派时无状态 subagent 单发仍是默认通道，团队只在明确要求时组建，任务再重、读得再多、上下文压力再大，都不是委派理由；关闭后团队条款零残留，也不打扰运行中的会话。**子智能体模型白名单同步**，把六个池的并集整体写入 DSH 的授权白名单——switchman 做唯一事实源，不用两边重复配置（按新建会话快照生效）。

**5. 六个派发池：什么活配什么模型。** 先按任务类别挑泳道——泳道里装着什么，从不决定选哪条泳道：轻量池（便宜够用、容错的大批量产出）、机械池（有正确性门槛的规则化工作——代码机改、迁移、脚手架、测试生成、脚本化查询）、主力池（需要判断力的自包含子任务）、高难池（为已定决定找另一个模型给第二意见——绝不是「这活太重，交出去」）、多模态池（仅当会话模型读不了输入时）、复审池（对成品的批评：独立复审或对抗式复审）。这些类别只作用于自优先规则本就允许的派发，不构成新的委派理由。设置页勾候选、排优先级、标 S/A/B/C 档，每条路线可单独钉思考强度——档位下拉来自该模型真实支持的级别。主模型每轮提示词都带着 `[SWITCHMAN:POOLS]` 区块——泳道类别加上你排好序的表——先挑泳道，再按表内所列顺序取该泳道的条目；执行模式三态：关闭 / 建议 / enforce（enforce = 池外模型直接拒绝）。

**6. 语言偏好：问一次，记一辈子。** 回复、代码注释、文档三种语言各一个下拉，作用域可选全局或按项目（`.switchman/lang.json`）。不设也行——首次用到时用你 DSH 界面的语言问一次，记住后每个会话自动遵守。

**7. 界面语言：插件自己也说你的话。** 设置页顶部的「界面」区里一个「界面语言」下拉（设置键 `uiLocale`）：自动（跟随 DeepSeek Harness 应用语言；出厂默认为简体中文），或手动选任一内置界面语言——选项一律显示语言原名、不作翻译。它只切换本插件自己的界面（徽标、首页面板、设置页），不动 DSH 应用语言：选中即实时预览、无需重启，保存后记住、下次启动自动恢复，任何失败都回退到应用语言；词典全部内联在插件包里，无需下载。

**8. 分级验证：改完必查。** 每个改动都在写它的会话里验证；动了核心 / 安全 / 数据一致性逻辑、或波及会话没读过的代码，交 tester 验证；超过 300 行、或动了这类逻辑的，再交一个 reviewer 独立复审。复审模型锚定「写出这份 diff 的智能体」所用的模型来选，尽量避开；池里实在避不开时，会在结论里声明 DOWNGRADED。你说一句「不要用团队」，它立刻退回单干。

**9. `/vision`：纯文本模型也能处理图。** 主力模型读不了图时，DSH 会在入口直接拒掉带图消息。贴上图、输入 `/vision 这张图错在哪`，图片会被交给多模态池的模型去读，结论回到当前会话。输入框上方会提前提示「当前模型不支持读图」；直接发图被拒时，自动改写成 `/vision` 重发一次，不用手动重来；多模态池没配时命令会拒绝并给出配置指引。

**10. 编辑失败纠正回喂：失败的编辑自己会解释。** 当字面替换（`edit` / `str_replace_editor`）以「找不到 old_str」或「命中多处」失败时，插件就地诊断文件（只读、绝不写盘），拦下原生报错并改写成自纠错反馈：old_str 是真缺失（文件在你读取后已被改动），还是被行尾空白 / 缩进漂移所误（附精确修正锚点）；多命中时逐处列出带行号的有界摘录；`edit` 工具额外附带 `replace_all` 提示；同一文件第三次同类失败后追加「换策略」提示。默认开启（`editFeedbackEnabled`）；诊断尽力而为——任何内部失败都会原样透传原生错误。

只有一个模型也值得装——自动裁剪、水位控制、分级验证都与模型数量无关，单模型长会话同样受益；意图识别要有多模型候选才有意义，留着以后扩编再用。

## 捆绑技能

- **db-query**——MySQL / Redis 只读核验：跑 SQL 对数、查缓存键 / TTL、跨库一致性检查，拒绝一切写入。首次使用需初始化（见下）。
- **git-commit-message**——生成规范的 commit 文案，只出文本，从不替你 git。
- **requirement-docs**——需求分析 / PRD / 设计文档的统一规范，产出归档到 `docs/requirements-and-design/`。
- **sharp-review**（犀利评审）——对想法、方案、设计或决策做对抗式评审：先框定前提，列出真实弱点（最多 5 个，不凑数）并各带证据与最便宜的补救，再看替代路径、事前验尸，以「继续 / 改一处再继续 / 停」收尾。只在点名时加载；代码 diff 不走这里。
- **advisory-modes**（顾问模式）——五种按需的思考模板，输出结构固定：先澄清再回答（思考搭子）、从目标倒推（含战略顾问）、行家视角、决策对比（决策参谋）、挖干货。只在点名其一时加载，不是默认行为。

## 快速上手

**前置要求**：DSH 0.4.0-rc.1 或更高版本（`engines.dsh` = `>=0.4.0-rc.1`，预发布版计入）。在更旧的运行时上，插件管理器会把该范围报告为未满足的要求，并阻止安装与启用——1.18.0 之后的版本都无法在那里安装。

1. **安装**——任意会话里让 agent 执行，或在 Web 插件管理页：

   ```
   plugin_manager: install_bundle  target=dsh-switchman
   ```

   或从本地检出安装（link 方式；更新后需 `remove_bundle` + `install_bundle` 重装）：

   ```
   plugin_manager: install_bundle  target=/path/to/dsh-switchman
   ```

   或在终端用 `dsh` 命令——按运行方式选对应的 profile：

   ```bash
   dsh plugin --profile web add dsh-switchman      # Web GUI
   dsh plugin --profile desktop add dsh-switchman   # 桌面应用
   ```

2. **重启 DSH**——完全退出应用再打开（刷新页面不算），客户端模块表才能识别本 bundle。

3. **配置**——设置 → dsh-switchman，或首页侧边栏的「Switchman 调度中心」。配置就一页，长这样，从上往下过一遍就配完了：

   每个页签默认折叠，设置到哪个就点开哪个，里面有截图和说明。

   <details>
   <summary>通用</summary>

   ![dsh-switchman 配置页「通用」页签](docs/assets/tabs/general-zh.png)

   - **界面**——插件自己的界面语言。图中「自动」即跟随 DSH 应用语言；选具体语言则当场整页切换，保存后记住，随时切回「自动」。
   - **语言**——智能体产出物的语言。作用域图中为「全局（本 profile）」（也可按项目，各自读 `.switchman/lang.json`）；回复 / 代码注释 / 文档三个下拉图中都定在简体中文，每项下方有「当前：…」状态行。全不设也行，首次用到问一次、记住即用。

   </details>

   <details>
   <summary>指令</summary>

   ![dsh-switchman 配置页「指令」页签](docs/assets/tabs/instructions-zh.png)

   - **指令**——三个 Markdown 字段：放在系统提示词之前、之后，以及第一条用户消息之前（这个用户层字段就是整段提示词预设所用的那个）的文本。新会话会冻结当前内容；Switchman 折叠会保护它，但 DSH 原生压缩仍可能改写。

   </details>

   <details>
   <summary>派发</summary>

   ![dsh-switchman 配置页「派发」页签](docs/assets/tabs/dispatch-zh.png)

   - **派发池**——六张卡片单列排开：轻量、机械、主力、高难、多模态、复审。卡片按供应商分组勾候选模型；勾上「手动序」变成编号优先列表，用 ⤒（一键登顶）、↑、↓、✕ 调顺序；每条路线可钉思考强度（默认「跟随泳道」）。顶部汇总行实时更新，图中即「已配置 4/6 池 · 排名 14 项 · 模式 建议」。
   - **能力排序 + 执行模式**——六池选中模型的并集按能力排序、最强在前（图中 glm-5.3 锚 S 档、glm-5.3-flash 锚 A 档），可调序、可删减；执行模式建议 / enforce（enforce = 池外模型直接拒绝）。

   </details>

   <details>
   <summary>意图</summary>

   ![dsh-switchman 配置页「意图」页签](docs/assets/tabs/intent-zh.png)

   - **意图识别**——主开关、分类器小模型路由、分类器类型（chat / systemone）、独立候选列表（每项附一句能力描述）、缓存窗口 / 置信度阈值 / 分类超时 / 历史消息预算、可选兜底模型。开启后模型选择器出现「自动（意图识别）」入口，输入框上方显示当前路由模型与置信度 chip。

   </details>

   <details>
   <summary>约束</summary>

   ![dsh-switchman 配置页「约束」页签](docs/assets/tabs/constraints-zh.png)

   - **约束**——P0 咨询层：`[SWITCHMAN:CONSTRAINTS]` 标签行及其技能标注表、技能登记目录（默认 `<cwd>/.dsh-switchman/skills/`）、`[SWITCHMAN:POOLS-FEEDBACK]` 与 `[SWITCHMAN:POOLS-DIFF]` 两段、派发结果可观测、编辑失败的纠正反馈。仅作咨询：派发行为不变。

   </details>

   <details>
   <summary>水位</summary>

   ![dsh-switchman 配置页「水位」页签](docs/assets/tabs/watermark-zh.png)

   - **上下文水位**——三档阈值（图中 80000 / 130000 / 200000）、单次读取预算（3500）、硬档行为（限流放行 / 拦截）、自动交接开关、子智能体独立上限和「关闭折叠时的档位」选择器（`wmNoFoldTiers`：按规则推导——默认——或沿用上面的数值），都在这区。底部一行命令：`/ctx-pause` 暂停干预 · `/ctx-resume` 恢复 · `/ctx-handover` 立即交接（它会把会话引导到空闲边界再压缩，结果可能要等几分钟）。 折叠开启时，**折叠模式读取上限**（`wmFoldReadCapTokens`，8000）限定单个 `read` / `glob` / `grep` 结果可返回的内容——超大的结果连同提示被截断，本轮后续读取照常进行（`bash` 计数但从不截断）。

   </details>

   <details>
   <summary>裁剪</summary>

   ![dsh-switchman 配置页「裁剪」页签](docs/assets/tabs/trim-zh.png)

   - **上下文裁剪**——裁剪模式与自动裁剪开关、阶梯折叠（T1 / T2 / T3）、按预算压缩、受保护的任务意图、增长 / 增量 / 压力 / 紧急四类阈值、摘要模型与折叠兜底模型，以及调试日志。

   </details>

   <details>
   <summary>团队</summary>

   ![dsh-switchman 配置页「团队」页签](docs/assets/tabs/teams-zh.png)

   - **智能体团队**——团队模式与白名单同步两个开关，默认全开；图中为开启状态，开关下方有同步状态行。

   </details>

   <details>
   <summary>MCP</summary>

   ![dsh-switchman 配置页「MCP」页签](docs/assets/tabs/mcp-zh.png)

   - **MCP**——DSH 的 MCP 管理器：列出当前配置文件可用的每个服务器，各带测试、重启、编辑、移除四个操作，另有一个添加表单。这个页签的改动即时保存、即时生效。

   </details>

   <details>
   <summary>技能</summary>

   ![dsh-switchman 配置页「技能」页签](docs/assets/tabs/skills-zh.png)

   - **技能**——DSH 从原生技能目录（`.dsh/skills`、`.agents/skills`、`~/.dsh/skills`、`~/.agents/skills`）读到的技能，内置的两个（`advisory-modes`、`sharp-review`）有标注；可以就地开关、编辑、删除，或新建一个。

   </details>
    <details>
    <summary>记忆</summary>

    ![dsh-switchman 设置页，记忆页签](docs/assets/tabs/memory-zh.png)

    - **记忆** — 顶部三个开关（启用、允许代理写入、索引上限）随页面保存；下方的记忆管理分「已收纳 / 待收纳 / 回收站」三个视图列出某一项目的记忆，可置顶 / 编辑 / 遗忘，支持勾选批量处理；点视图旁的「新建记忆」才展开新建表单，保存后自动收起，手动创建的记忆直接进「已收纳」；改动即时保存。 项目下拉的每一行显示该层的**待收纳**数量，选择器旁醒目提示有待处理的记忆；旁边的**记忆语言**选择器设定新写入条目所用的语言（全局默认，单项目可覆盖）。任一项目有待收纳记忆时，「记忆」页签的标签上显示红点，侧栏「调度中心」入口的红点也为之亮起（页面上有未保存改动时同样亮起）；待收纳数量每 10 秒自动刷新，不必打开记忆页就能跟上代理新写入的记忆。

     </details>

     <details>
     <summary>项目文件夹</summary>

     ![dsh-switchman 设置页，项目文件夹页签](docs/assets/tabs/projects-zh.png)

     - **项目文件夹**——顶部开关随页面保存；下方管理器列出每个工作区的主目录、关联文件夹及各自的访问级别（只读 / 可编辑），可为每个工作区用「添加文件夹」（原生目录选择器）添加文件夹，并通过级别菜单和「移除」管理；改动即时保存。

     </details>

 4. **验证**——会话头部出现 ⚡「自主决策」徽标（旁边 ◇ 显示当前会话模型）；或者直接问模型「你系统提示词最后一段标题是什么」，答案应提到 dsh-switchman 规程。

**db-query 首次使用初始化**（脚本依赖装在技能目录内，不污染项目）：

```bash
bash <安装目录>/skills/db-query/scripts/setup.sh
```

**分类器选型建议**：若要本地部署决策模型，推荐用 Ollama 运行 `d3:4b-mxfp8`：分类器类型选「决策端点（systemone）」，端点填 `http://127.0.0.1:11434/v1/systemone`，模型名填 `d3:4b-mxfp8`。若走 LLM 目录的 chat 分类器，推荐云端小模型，或不带思考（推理）能力的本地小模型——关闭思考可同时压低延迟与分类超时失败率。

## 默认配置

以下为新安装后的全部默认值（权威来源：`host/config.js` 的 zod schema）。

**界面与语言**：`uiLocale` = `zh`（简体中文，出厂默认；`auto` 跟随 DSH 应用语言）；`langScope` = `project`；`langConversation` = `zh-CN`，`langComments/Docs` = 空（出厂默认；清空后首次对话问一次后记住；注释与文档语言跟随对话语言）。

**派发池**：六条泳道（economy/mechanical/main/hard/vision/review）候选均为空（= 用系统默认模型，不干预）；手动排序与 effort 钉选均为关/空；`dispatchEnforce` = `advice`（建议不强制）。

**上下文水位**：soft `80000` / hard `130000` / force `200000` tokens；单次读取预算 `3500`；超预算行为 `cap`（截断加警告）；`wmAutoHandover` = 开（force 档自动写交接文档+压缩）；子会话硬顶 = 开（共享 200k）；无折叠引擎时三档由这些值推导——force × 0.9，hard = hard 值的 90%（不超过推导后的 force），soft = min(soft, 会话起始 + 20k)——只会提前，不会推迟（`wmNoFoldTiers` = `derive`；`inherit` 按填写值原样使用）。 折叠开启时，子智能体的 soft/hard 线保持静默，单次结果读取上限 `wmFoldReadCapTokens` = `8000` tokens 适用于 `read` / `glob` / `grep`（超大的结果截到上限并附上给出下一步 `offset` / `limit` 的提示；本轮后续不拒绝任何读取；`bash` 计数，从不截断）。交接续跑：子智能体给出的 `partial` HANDOFF 会在父会话中打开一条运行时提醒，直到续跑的子智能体真正启动（被 DSH 拒绝的派发会让它留在原地）或用户回合开始；连续 3 次续跑都看不出剩余量在缩减——未逐项列出的清单永远看不出来——就 STOP 并询问用户，用户回合会把该计数清零重启。

**Agent Teams**：`teamsMode` = 开；`syncWhitelist` = 开（两者相互独立）。

**编辑失败回喂**：`editFeedbackEnabled` = 开（对原生编辑工具失败做只读诊断改写；关闭时原生错误原样透传）。

**意图识别**（默认不可用，需配置分类器 + 至少一个候选 + 打开主开关）：`intentEnabled` = 关（关闭时 Auto 入口隐藏，已选 Auto 的会话走兜底链）；分类器路由未设置；分类器类型 `chat`；候选列表空（预置分类需填模型才参与路由）；缓存窗口 `300` 秒 / 切换置信度 `80` / 分类超时 `60000` ms；历史 `6` 条 / `1200` 字符；可选的 `intentFallbackRoute` 未设置（日后配置时，其专属 effort 取模型默认）；`intentContextWindow` = `250000`。

**上下文裁剪**：`trimEnabled` = 开；`trimMode` = `auto`（提醒＋折叠工具＋空闲边界自动折叠：增长闸门 / 预算线 / 压力 / 紧急）；增长闸门 `22500` token + 增量 `55000` token；预算线开（压缩目标 = 当前 × `0.5`，以池预算为上限）；压力 `45%` / 紧急 `90%`；advisory 提醒 `50%` / `80%`；保护尾部 `6` 条；折叠节奏上限每小时 `30` 次；side model 未设置（跟随会话的服务商/模型，而非该会话调用的 effort）；没有显式 effort 固定值时，取模型元数据中已启用的最低推理级别，纯开关式模型选 `off`，推理不受支持或元数据不可用时省略 effort（模型默认）。阶梯蒸馏共用同一路由与策略；配置了 fold 兜底路由时，它有独立的 effort 固定值，默认值同样依模型而定。**阶梯折叠开启**——T2 蒸馏累积的 T1 摘要（8000 token 质量、≥3 块），T3 蒸馏 T2（6000 token 质量、≥2 块）；引擎绝不向模型显示水位、百分比或进度数字——详见下文「自动上下文裁剪」一节与 [docs/ladder-fold.md](./docs/ladder-fold.md)。

**开箱要点**：① 意图识别开箱不可用是有意设计，三步开启（分类器、候选、开关）；② Auto 有效窗口开箱即为 250000——护栏保证 0.8×窗口 ≥ force 档（200000），核心压缩线（200000）恰好落在平滑交接线（200000）上；③ 开箱最有感的是水位三件套：80k 收窄读取 / 130k 收敛读取 / 200k 自动交接（写文档+压缩），无需任何设置。

## 记忆

设置 → dsh-switchman → **记忆**页签（默认开启：`memoryEnabled`）给模型一份持久的、基于文件的记忆。记忆是带 YAML frontmatter 的 Markdown 文件，存放在 `<DSH_HOME>/.dsh-switchman/memory/` 下：`projects/global/` 放处处适用的内容，`projects/<key>/` 按项目分目录——键由仓库目录名加其 Git common 目录的短哈希组成（linked worktree 共用同一项目；仓库之外用会话目录）。每条记忆有名称、类型（`user`、`feedback`、`project`、`reference`、`other`）、一行描述和不超过 4 KB 的正文。功能开启后，每一步都会带上一份简短索引——当前项目与全局记忆的名称、描述、类型、来源与日期，最多 `memoryInjectMax` 行（默认 `12`，`0` = 不注入）——模型按需用 `sw_memory_get`、`sw_memory_list`、`sw_memory_save`、`sw_memory_forget` 读取或写入：每会话最多保存 5 次，疑似密钥的内容在所有写入路径都会被拒绝。关闭 `memoryAgentWrite` 后代理对记忆只读，只有本页签可编辑。

页签里的**记忆管理**列出某一项目的记忆，分**已收纳**（注入模型的内容）、**待收纳**（已存但不注入：模型写的记忆落在这里，在本页签收纳、或之后另一个会话再次保存同一条后才进入索引——同一会话重复保存不算；代理改写已收纳条目的内容会让它回到待收纳，直到再次收纳；你手动设定的状态不会被旁证覆盖）与**回收站**三个视图，每行带勾选框：点击名称阅读正文，在行内**置顶** / **编辑** / **遗忘**——遗忘需要点第二次，并把条目移入**回收站**，可在那里恢复或彻底删除——点视图旁的「新建记忆」才展开新建表单，保存后自动收起；在这里手动创建的记忆直接进「已收纳」（未置顶）。 勾选多行即可批量处理——收纳、取消收纳、置顶、遗忘、恢复或彻底删除；批量遗忘与批量彻底删除也要点第二次，每一行的请求都带各自的冲突戳。**编辑**还会展开保留的历史版本（最近 5 版）；若保存时条目已被别处改动，会以冲突拒绝而不是覆盖。所有改动即时保存，不影响页面级保存。新增路由位于 `/api/dsh-switchman/memory`：`projects`、`trash`、`history`（GET），集合与 `status`（POST），`item`（GET / PUT / DELETE），`restore` 与 `purge`（POST）。 `language`（GET / PUT）读取或设置某一层的记忆语言。下拉里的数量来自 `projects`：每行携带 `inbox`（尚未收纳的条目数）、`memoryLanguage`（本层设置：`""` 未设置，`auto` 由模型决定，或白名单中的语言代码）与 `effectiveLanguage`（本层实际生效的语言：自身设置，否则为全局设置，`""` 表示由模型决定）。该设置是偏好而非内容——不带戳、后写覆盖——并作为尾部上下文的一行注入，头部静态段的字节保持不变。

## 项目文件夹

设置 → dsh-switchman → **项目文件夹**页签（默认开启：`projectFoldersEnabled`）让模型了解一个工作区实际涵盖的目录。DSH 工作区只有一个主目录，但一个项目往往横跨多个仓库——前端在这里，API 在那里，共用套件又在别处。将这些文件夹关联到工作区，并为每个文件夹指定访问级别：

- **只读**——模型在每个会话中都能看到并读取该文件夹；其中的 `edit`、`write`、`str_replace_editor`, `apply_patch` 和 `ssh_download` 会被拒绝，命令也不能以它作为工作目录。
- **可编辑**——在只读基础上允许写入：该文件夹会登记为会话沙箱的可写根目录（恢复或分叉后会重新登记），命令也可以从中运行（shell 工具的 `workdir`，以及新终端的工作目录）。

此后每个会话都会携带一条简短的 `[SWITCHMAN:PROJECT-FOLDERS]` 标记，列出主目录及每个文件夹的级别，子代理也会继承。开关随页面保存；下方列表单独保存——「添加文件夹」会打开原生目录选择器（与主目录相同或包含主目录的文件夹会被拒绝），级别菜单和「移除」会立即写入；若另一标签页同时修改，则会重新加载而不会覆盖。由 DSH 自行附加到工作区的文件夹（0.4 环境资源）会列为**可编辑**，仅供感知（由 DSH 自行附加，这里不能更改其级别）。会话标题栏中的 **项目文件夹 · N** 徽标显示当前会话的文件夹（悬停可查看路径和级别），点击可打开此页签。

已知限制：这两个级别建立在 DSH 的全有或全无可写根目录机制及插件自身的防护之上，因此 `cd <folder> && …` 命令文本、用重定向或 `tee` 写入文件夹、`cua_run_code` 中的原始文件系统访问，以及 Windows 进程隔离，都无法在**只读**级别下被阻止；未知的 MCP 或插件工具不在防护范围内；由宿主指定自身工作目录的会话既不获得授权也不受防护。

## 技能

「设置 → dsh-switchman → **技能**」页签列出原生技能目录（`.dsh/skills`、`.agents/skills`、`~/.dsh/skills`、`~/.agents/skills`）中的技能——直接读取磁盘，任何位置新增的技能都会立即出现——以及全局技能注册表解析到的技能和 dsh-switchman 捆绑的技能——全部自动发现，无需手工登记。每行都有一个开关：文件系统技能通过在它自己的 frontmatter 中写入 `disable-model-invocation` / `user-invocable` 来停用（重新启用会还原停用前文件里的内容；文件里手写的开关不会被移除），dsh-switchman 捆绑的技能通过插件设置来启停；注册表会自行感知改动，无需重启即生效。**dsh-switchman 捆绑的技能带有标记，只能启用或停用，不能删除。**由插件注册到全局注册表、或位于只读位置（软件包、应用包、`.system`）的技能会标明锁定原因，无法在此修改。由智能体预设自行添加的技能——预设捆绑的技能目录及其内部的插件，例如 `office`、`computer-use`——属于该预设的会话，不在此列出。

点击技能名称可查看它的描述、使用时机、提供者、文件、可调用方和正文。你自己的技能（位于可写的 skills 目录下）可以在行内**编辑**（描述与正文；其余 frontmatter 键保持不变）或**删除**（按钮要求再点一次确认）。**新技能在列表下方的表单中创建**：名称为小写字母、数字和单个连字符，再加上描述与 Markdown 正文；保存为 `~/.dsh/skills/<名称>/SKILL.md`，并立即进入上方列表。**重新扫描**会重新读取注册表。每次修改都即时单独保存，不会让页面级保存变为未保存状态。新增路由位于 `/api/dsh-switchman/`：`skills`（GET）、`skills-toggle`、`skills-create`、`skills-update`、`skills-delete`。

## MCP 服务器

「设置 → dsh-switchman → **MCP**」页签管理 DSH 的 MCP 服务器——与原生 `mcp-manager` 持有的是同一份列表（支持 stdio 与 streamable-HTTP 两种传输，可配置环境变量、请求头、超时与工具加载方式），因此服务器在原生设置中同样可见，保存其他页签也不会让它们掉线。该页签独立保存：**保存**按钮只写入这份列表，未保存的修改不会混入页面级保存，页签上的圆点表示有未保存改动。**检测**直接按表单内容验证并启动一台服务器而无需先保存（结果列出可用工具或失败原因）；已保存的服务器可以就地**重启**，状态徽标跟随管理器的实时状态。名称需匹配 `[A-Za-z0-9_-]{1,32}`；若保存时列表已被他处修改，会提示冲突并显示当前列表，而不是直接覆盖。

页签顶部是**本 profile 声明的全部 MCP 服务器的清单**——管理器配置、`@deepseek-ai/dsh-mcp-manager/server` 行以及插件注册的服务器——并显示各自来源与实时状态。配置条目可在行内停用、用行内表单编辑或删除；每次修改都即时单独保存，走同一套冲突围栏。服务器行可在此编辑，但停用需通过该行自身的 `disabled` 字段，且只有 profile 自己插入的行才能删除；插件注册的服务器在此只读（可检测与重启，条目须在所属插件的配置处管理）。**新服务器在区块下方的表单中添加**：新卡片在保存前留在下方，保存后移入上方清单，之后在上方编辑。已连接或最近一次检测通过的服务器在名称后带绿色对勾，失败或异常的带红色叹号；**重新扫描**会立即重读列表，并在按钮旁提示成功或失败。

## 自动上下文裁剪

长会话也能保持便宜：已被消化掉的对话区间会被折叠成紧凑的确定性摘要——全自动完成，且不破坏服务商提示词缓存。在空闲边界上，裁剪引擎（`host/context-trim/`）挑出值得折叠的区间，由 side model 写出摘要（仅在紧急压力下才改走无 side model 调用的机械折叠），并把 fold 提交进该会话的折叠状态。此后每个出站请求都从该状态重建——摘要块顶替被折叠的区间，活动尾部原样保留。存储的会话从不被改写，也绝不在流式过程中动手。

自动化层级（`trimMode`）：

- **`off`**——只测量：用量与缓存命中采样照常运行；无横幅、无折叠。
- **`advisory`**——会话模型自己折叠：向其暴露 `ctx_trim_fold` 与 `ctx_trim_status` 工具和协议头。会话压力达到有效窗口的 `trimAdvisoryPercent` 时，引擎将一次性固定折叠提醒作为 `user/message` 后缀追加到实时会话 surface 尾部（不修改本次派发的 system 头）——升级到 critical 立即重发，压力回落到线下后清除。压力到达临界线时引擎自身会执行一次机械救援折叠（90 秒冷却，`trimCriticalRelief` = 开）。
- **`auto`**（默认）——以上全部，外加空闲边界上的自动折叠，分四档：增长闸门（自上次折叠后的低谷起算的增长 > `trimGrowthTokens`——该锚点保证高位折叠后闸门依然有效——且连续可压缩增量 ≥ `trimIncrementTokens`）、预算线（`trimBudgetEnabled`，默认开启：min(池预算, 当前 × `compressBudgetRatio`) 的绝对上限，介于压力与增长之间、与增长闸门共享增量下限，接住已提交 fold 留在预算之上的视图）、压力档（上下文窗口的 `trimPressurePercent`）、紧急档（`trimEmergencyPercent`——带独立冷却的机械折叠）。

核心键如下——完整键集（另有 `trimAdvisoryRepeatMs`、`trimLadderEnabled` 与 ladder 阈值、`trimBudgetEnabled`、`compressBudgetRatio`、`trimProtectTaskIntent`）位于 设置 → dsh-switchman；默认值出自 `host/config.js`：

| 键 | 默认值 | 含义 |
| --- | --- | --- |
| `trimEnabled` | `true` | 总开关。关闭后折叠与度量全部停用（监听器退化为纯透传）。 |
| `trimMode` | `auto` | `off` 只测量 / `advisory` 模型自折 / `auto` 系统自动折。 |
| `trimGrowthTokens` | `22500` | 增长闸门：出站 view 自上次 fold 以来增长到该值即触发折叠。 |
| `trimIncrementTokens` | `55000` | 闸门搭档：连续可压缩增量也须达到该规模。 |
| `trimPressurePercent` | `45` | 压力档：view 用量达到上下文窗口该百分比即折叠。 |
| `trimEmergencyPercent` | `90` | 紧急档：到该百分比强制机械折叠（无 side model 调用）。 |
| `trimAdvisoryPercent` | `50` | advisory 提醒线：压力达到有效窗口的该百分比时，引擎提醒模型立即用 `ctx_trim_fold` 折叠（仅 advisory 模式）。 |
| `trimAdvisoryCriticalPercent` | `80` | critical 提醒线：跨入该档立即重发提醒（档位变化），且 critical 档每 45 秒重发一次，而非 120 秒的 `trimAdvisoryRepeatMs` 同档节流。 |
| `trimWindowTokens` | `0` | 窗口上限：压力与紧急档按 min(模型窗口, 上限) 计算。`0` = 跟随 `wmForceTokens`。 |
| `trimCriticalRelief` | `true` | advisory 临界纾缓：到达 critical 线时引擎自行执行一次机械（紧急档式）折叠，90 秒冷却。 |
| — | — | trim 百分比与输入框旁的上下文面板不可直接比较：trim 按最近一次实付 prompt（max(view, wire)）除以有效窗口（含上限）计算，面板显示的是计量器对下一次 prompt 的预测值除以模型全窗口。 |
| `trimProtectedTail` | `6` | 最后 N 条消息永不折叠。 |
| `trimMaxFoldsPerHour` | `30` | 每滚动小时 side model 折叠的节奏上限（紧急档豁免）。 |
| `trimSideModel` | 未设置 | 写摘要的 side model 路由。留空 = 跟随会话当前 provider/model，不继承调用的 effort；ladder distillation 也使用此路由。摘要 effort 可单独手动固定；未固定时按模型元数据推荐最低启用的 reasoning 档，只有开/关选项时选 off。不支持 reasoning 或元数据不可用时不发送 effort，保留模型/适配器默认行为。 |
| `trimFoldFallbackModel` | 未设置 | 摘要 side model 失败时折叠改用的重试路由；压力档仍失败则退回机械折叠。留空 = 无兜底。手动选择的折叠兜底模型有独立 effort 固定值；未设置时按摘要模型相同的模型元数据规则推荐，元数据缺失则使用该模型默认值。尽量选择冷却、风控与并发余量充足的路由。 |
| `trimStateDir` | 未设置 | 折叠状态目录覆盖。留空 = `<dshHome>/.dsh-switchman/state/trim/`。 |
| `surfaceFold` | `true` | 把已提交的 fold 送上会话表面（shadow-price 计量事件 + `surfaceOp` replace 事件对）。关闭则保持仅拼接的 view。 |

**触发路径。** 档位检查在空闲边界上运行；在空闲状态事件不可达的宿主上，兜底改为在每次模型流式完成后也检查一次（每个会话节流为每 60 秒至多评估一次）。每个决策——fold 与 no-op 皆然——都以「ISO 时间戳 + `key=value` 字段」的形式追加一行到裁剪状态目录（见 `trimStateDir`）下的 `decisions.log`，为 fold 留下离线审计轨迹；行词汇（`view-applied`、fold 决策/结果行、`surface-replace`、`surface-replace skipped reason=…`）收录于 [docs/context-trim.md](./docs/context-trim.md)。

**线上真值与稳态。** 决策行携带 `view=<n>`，响应落地后还会带上 `wire=<n>`——真实的供应商提示词（未缓存输入 + 缓存读取 + 缓存写入，从流的 usage 事件采样得到）。view 估算只统计 messages 数组，并且总是比线上读数小一个固定开销（实测 ≈ 17.3k：系统提示词 + 工具 schema + persona），所以压力档与紧急档按 `max(view, wire)` 评估，只有 `wire` 才是提示词大小的读数。150k 窗口下，实测锯齿波（真实会话、默认值）在每次 fold 刚结束时线上 ≈ 40–44k ↔ 下次 fold 时 64–97.5k（占窗口的 ≈27%–65%），每 ~25k 原始增长折叠一次，上限由压力档而非窗口钉在 97.5k。若 `view` 持续攀升却从不出现 `surface-replace` 行，就去读跳过行（`incomplete-seqs`、`no-service`、`compaction-lock`）。

**宿主压缩纪元。** fold 引用锚定在消息 id 与内容哈希上，因此宿主自身的压缩一旦替换了重发历史，整本账就会同时老化：所有块都无法定位，view 静默回退为原始历史（fail-open——决策日志会记录 `view-applied applied=0`），插件在下一次请求时把增长基线重锚到压缩后的视图。宿主压缩因此是兜底的裁剪层，插件 fold 负责单个宿主纪元内的细粒度工作。 部分派发改用完全冻结的请求数组或选项对象（当前的 agent loop 会深冻结装配好的请求）；对这类派发，`injectView` 会在决策日志里报告结果：`nothing-to-apply`（没有定位到 fold 块——原始历史本身就是 view）、`in-place`/`swapped`（fold view 已随请求发出）或 `none`（fold 存在但冻结的派发带不动它——线上发送原始历史）。**Surface replace 是可用时的发送路径**（`surfaceFold`，默认开启）：在串行的 `agent/turn-stopping` 边界外加一次空闲清扫，插件追加宿主风格的 shadow-price 计量事件和一条携带 `surfaceOp {op:'replace', startSeq, endSeq}` 的 `user/message` 替换事件，`sourceEventSeqs` 覆盖被遮蔽的每个表面节点——与宿主自身压缩用的是同一机制——已提交的 fold 由此从源头直达线上，冻结派发也不例外。当某会话近期派发都记录 `none` 时，view 仅用于计量：水位改用服务商上报的计数（force 档与自动交接照常工作）。折叠只在 surface 通道同样不可用时才暂停——由持久的可用性探测判定（会话在线且暴露 `append`/`surface.nodes`、没有打开的 compaction 锁），与「最近是否发过货」无关，因此重启不再把引擎冻住。只有当该会话从未成功发出过任何 surface 替换时，裁剪横幅才以 `wire=raw`标记该行；没有 surface 机制的宿主（或开关关闭时）保持的正是这套旧行为。

**fold 如何保住缓存命中。** 每次 fold 都要为前缀重付一次；目标是摊销成本，不是满分命中率。引擎守住缓存契约：fold 只追加——frontier 只前进，冻结区永不再改；view 由（历史, 折叠状态）确定性重建，因此两次 fold 之间序列化前缀字节不变，服务商缓存持续命中；fold 边界绝不把 assistant 的 tool-call 与其 tool 结果拆开；最后 `trimProtectedTail` 条消息豁免；一切皆 fail-open——内部出错退化为透传，绝不产生坏请求。

**压缩仲裁（1.11.16 起移除）。** 预设层的 `auto: false` 仲裁曾用来关停 DSH 的自动压缩，让裁剪引擎成为唯一语义裁剪器。1.11.16 起 bundle 不再做任何预设修改，DSH 的自动压缩（步间压力线、溢出重试、切换模型时的压缩）恢复为出厂兜底，位于裁剪层更早、确定性的折叠梯队之后；裁剪层已内建对宿主压缩 epoch 的防御（压缩后重锚基线，压缩锁打开期间暂停折叠）。手动 `/compact` 照常可用，force 档交接（借用的正是这条手动路径）不受影响。

**阶梯（v1.11）：T1/T2/T3 分层折叠。** 每次对原始区间的折叠都产生一个 T1 块。当 T1 摘要本身累积起来（≥3 个块、摘要质量 ≥8000 token），引擎会把它们蒸馏成「一个」T2 块；T2 再以同样方式凝缩成 T3——已折叠的底部不再随每次折叠增长，因此长达一个月的会话也不会持续向上漂移。被消化掉的块会停用（绝不删除），所以覆盖范围仍可表达、账本仍可检查。蒸馏走同一个 side model，有独立的 120 秒节奏，并以质量闸门保持稀少（每次蒸馏都会从其锚点起改写线上内容——质量闸门就是刻意让这项成本保持稀少）。

**不向模型泄露。** 引擎绝不向会话模型透露水位、填充百分比、窗口大小或增长数字——判断始终植根于任务（被告知「你已到 20%」的模型会锚定在「看起来还健康」上而拒绝折叠）。模型「可以」按需查看的是 `ctx_trim_status`：带真实大小的具体可压缩区间。所有计量都存在于 `decisions.log` 与设置页徽标——人类通道。advisory 模式的压力提醒是刻意的例外：在 `advisory` 模式下由模型主导折叠，因此引擎确实会通过明确的指令通道告知它压力与折叠线。

**fork 继承。** 被 fork 的会话（子代理 fork）按 copy-on-fork 继承父会话的折叠状态——但仅当父状态存在且子会话历史确实能解析到父 frontier；否则子会话从干净状态起步。每个子会话只继承一次，跨重启幂等。

**水位读的是 view。** 水位横幅报的是出站 view 的 token 数（折叠后模型真正看到的部分），不再是存储侧计数，重度折叠的会话因此不会再把水位钉死在 hard 档。

## 工作原理

- Host 半（`index.js` + `host/`）注入字节恒定的系统提示词段（语言 / 泳道 / 水位协议 / 团队），实时水位行改走尾部 runtime-context 快照通道（只追加、不改写提示词头部，供应商提示词缓存不受影响）、读预算与 enforce 双闸、四个斜杠命令（ctx 三件套 + `/vision`）。设置保存后下一轮提示词装配即生效，无需重启。在 PTC 会话（程序化工具调用）中，PTC 守卫会作为最后一节渲染，重申每个被点名的工具都必须在 `run_code` 程序内调用（`await tools.name(args)`）；当规程或技能目录直接点名工具时，`unknown tool` 拒绝因此变得少见得多（提示词层面的缓解，而非硬性保证）。
- Client 半（`client.js`）渲染设置页、会话头部的 ⚡ 徽标与 ◇ 模型标识、交接进行中的动态提示；配置快照经 Host 路由家族读写。
- 首页侧边栏的「Switchman 调度中心」入口，单击即以中央面板打开同一配置页；原设置入口保留。
- `cordis.patch.yml` 自 1.11.16 起只保留 insert 行：bundle 不再修改任何出厂预设——自优先规程在运行时以静态 system-prompt section（`switchman:doctrine`，order 10200，即原 persona suffix 所在槽位）注入到每个会话（自定义预设同样生效），DSH 预设升级不可能再破坏会话创建。Agent Teams 工具本体来自出厂 bundle，开启团队模式时自动启用。

## 维护注意

- 1.11.16 起 DSH 升级后无需再做任何同步：bundle 携带零预设覆盖，出厂预设的变化不可能影响它（1.11.16 之前「每次预设变化都要重新同步复刻的插件列表」的维护负担随之退役）。
- 协议行（全部 `[SWITCHMAN:*]` 标签：LANG、POOLS、POOLS-FEEDBACK、POOLS-DIFF、WATERMARK、TEAMS、CONSTRAINTS、SKILLS、TRIM、PTC、PTC-LEDGER、VISION、HANDOVER、HANDOVER-REFRESH）刻意保持英文且字节稳定——不要本地化。
- `npm pack --dry-run` 应保持审计过的形态（89 个文件 / 打包后 ~771 kB，解压后 ~2.4 MB，1.16.0 时点）。`docs/` 不进包（未列入 `package.json files`）；而全部 11 个 README 文件（英文加上 10 份 `README.*` 译文）一律由 npm 随包发布。
- **零运行时依赖——硬性不变量。** 宿主侧包（`@deepseek-ai/schemastery`、cordis 等）只允许声明为 `peerDependencies`，由运行中的 DSH 用它自己的副本满足。普通 `dependencies` 会被物理安装进 profile 工作区（`<profile>/node_modules/…`），从而对同处 profile 的其他插件遮蔽宿主副本——1.7.0 把 schemastery 声明为普通依赖时，正是这个机制让 dshmarket 插件市场崩溃（一个进程里出现两份 schemastery，市场产生的 schema 与宿主不再同类）。`scripts/validate.mjs` 会在 `dependencies` 再次出现时直接失败；因此安装、升级、卸载 dsh-switchman 都不会再影响 dshmarket 或任何其他社区包在运行时解析到的模块。

## 致谢

分层折叠设计（T1/T2/T3）的灵感来自 [billion-context](https://github.com/ranxianglei/billion-context)——感谢开源这个想法。

## 下载量

自首次发布以来的 npm 累计下载量 — 数据来自官方 [npm downloads API](https://api.npmjs.org/)，由 GitHub Actions 每日自动重绘（[图表脚本](scripts/downloads-chart.mjs)）：

![dsh-switchman 的 npm 累计下载量](docs/assets/downloads.svg)

## License

MIT
