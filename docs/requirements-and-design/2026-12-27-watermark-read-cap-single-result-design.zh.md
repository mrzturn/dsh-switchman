# 中文简报 — 折叠模式读取上限改为「单次结果截断」

> 对应英文设计文档：[2026-12-27-watermark-read-cap-single-result-design.md](./2026-12-27-watermark-read-cap-single-result-design.md)（v0.1，2026-12-27）。取代交接续派设计文档的 §4.5。

## 问题（用户判定为 bug）

首个未发布版本的 `wmFoldReadCapTokens`（默认 `20000`）是**每轮累计**预算：一轮里 `read` / `glob` / `grep` 结果的 token 总量一超限，本轮后续所有读取都被拒，长任务被迫停下等用户下一轮。用户要求：缩短单次读取、同轮继续读取，形成阶梯式推进，绝不因该门槛停工。

## 改法

- **上限只管一个结果**：单个结果超限 → 截到上限，并在第二块内容里给出下一步的 `offset` / `limit`；事前不拒绝，事后也不在本轮拒绝任何读取。
- 两个读取上限中间件（pre / post-execute）改为「决策在 `try` 内完成、`next()` 在 `try` 外恰好调用一次」——原先 `try` 内的 `return next()` 在下游同步抛错时会被 `catch` 再跑一遍管线（1.19.0 评审发现）。旧的 hard/force 层级门包在 `if (foldUnavailableOf(config))` 里：折叠模式下事前不拒绝；这层包裹必须保留，否则旧门会在折叠模式下拒绝。
- `foldReadCapAfter`：超限时先把账目改回实际保留量（`entry.used -= tokens - cap`），`await next()` 后再截断第一块文本并追加提示；`bash` 只计数不截断。
- `readProgressOf` 从带行号栏的结果里取最后一个行号，返回 `{ next: 最后一行, limit: 行数 × 0.9（至少 20） }`——`next` 取**最后一行**而不是 +1，因为末行可能被截半，需要整行重读；`requestedOffsetOf` 读请求的 `offset`（未带 offset 或非正整数都视为第 1 行，建议绝不会把模型指回它已经拿到的第 1 行），首行单独撑满截断时末行号等于请求 offset，此时不给 offset 建议（否则会让模型重读同一行），回落到「缩小读取」文案；`truncateReadContent` 的截断不会落在孤立的高位代理上（宁可多切一个单元）；grep/glob 无行号栏时提示缩小 pattern / path / include 或分段读文件。
- `await next()` 之后，下游处理器给出的 `block` 或值替换原样放行（`untouchedDecision`：再基于工具自身内容拼装会推翻这个决定），截断以下游 accept 自己的内容为基底、保留其其它字段（`contentBase`）；截断在 `try` 内执行、失败开放——抛错时整份结果照常到达模型，`entry.used` 把截掉的部分记回。
- 删除 `renderReadCapDeny`；两个协议头（`PROTOCOL_ROOT_TEXT`、`PROTOCOL_SUB_FOLD_TEXT`）同步改为「一次读取超限被截断 → 按提示继续同轮读取、绝不重读同一区间」。头文本无数字；设置项名称与默认值不变，11 个字典的说明改为「单次读取上限、不拒绝」。

## 风险

- 一轮总读取量现在可以超过上限——这是设计意图，轮间由折叠引擎管理上下文。
- 行号启发式：内容行本身以 `NNN:` 开头的文件会被当作带行号栏，后果仅是建议的 offset 略偏，且模型会重读已显示的最后一行而不是跳过一行。
- 正在运行的旧宿主在重启前仍执行旧逻辑（修复在包里，不在进程里）。

## 测试

`watermark-handoff.test.mjs` 三组：单次截断（3000 行带行号文本截到 70,000 字符，提示 `offset 1795 and limit 1615`）、同轮放行、无拒绝、评审修复回归（截断不拆代理对；首行撑满不给 offset 建议；两个中间件管线恰好跑一次；无折叠引擎时旧门仍拒绝；复审回归：未带 offset 视为第 1 行、截断步骤抛错时开放失败、下游 block 或值替换原样放行、下游替换的内容才是截断基底）；`teams-doctrine.test.mjs:484` 同步头文本。

## 补记——默认值降为 8000（2026-12-27）

- **已安装 DSH（0.4.0-rc.1）上的现场观察**：宿主 `read` 工具自己先把单次结果截在约 15k token——整读 `client.js` 的两次结果分别约 14,749 / 15,332 token，末尾都是宿主的「Output capped」行，没有本插件的 `read-cap` 行。因此 20000 的默认值对 `read` 从未触发；折叠模式现场校验把它记为「未触发」（`.dsh-switchman/live-verify-fold-2026-12-27.md`，F1）。
- **决定**：默认值改为 8000（`host/context-watch.js` 的 `WM_FOLD_READ_CAP_TOKENS`、`host/config.js` 的 `.default(8000)`、`host/routes.js` 与 `client.js` 的 `def: 8000`、11 个语言的 `wmFoldReadCapHelp`）。设为 8000 后同一份读取由插件截断：15,359 token 的结果保留前 8000 token，提示为 `read with offset 659 and limit 593`。
- **为什么是 8000 而不是贴着宿主上限**：受保护尾部按消息条数计（`trimProtectedTail`，默认 6），每个大结果都是不可折叠的底线，约为上限 × 6——8000 时约 48k token（若宿主不先截，20000 时约 90k）。只有 `read` / `glob` / `grep` 的结果会被截，且都给出下一步的 `offset` / `limit`，用户显式设置始终优先。代价是长文件大约多读 1.5 倍的段数（8000 token 约合 650 行代码，CJK 密集文本更少）。
- **对「测试」一节的影响**：3000 行带行号夹具（每行 38 字符）现在截到 28,000 字符，提示 `offset 718 and limit 646`；下游替换进来的 77,000 字符内容保留 28,000。显式传入上限的用例（`renderReadCapTruncated(100, 5000, 20000, …)`）不受影响——它们把上限作为参数，不读默认值。
- **未改动**：设置项的取值范围（1000 … 10,000,000）、字段名，以及 `CHANGELOG` 的 1.19.0 条目（那一版发布的是 20000，新默认值记在 Unreleased 下）。
