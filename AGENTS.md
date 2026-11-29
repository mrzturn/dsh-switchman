# AGENT.md — dsh-switchman 项目说明

本仓库是 **dsh-switchman**：一个 DSH（DeepSeek Harness）插件。Host 半（`index.js` + `host/*.js`）注入调度规程、语言偏好、派发泳道与水位控制；Client 半（`client.js`）渲染设置页与会话头部徽标；四个出厂预设的补丁在 `cordis.patch.yml`。

## DSH 源码参考（长期有效）

- DSH 源码位于 `/Users/mrzturn/Documents/code/my/GitHub/deepseek-harness`（官方仓库的直接 clone，跟踪上游，可随时本地查阅）。
- **长期授权**：需要时可直接在该目录 `git pull --ff-only`（必要时先 `git fetch`）同步远端最新源码供查阅，无需再向用户逐次确认。
- 源码版本看该仓库 `package.json`；本地安装的 DSH app 版本用
  `/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "/Applications/DeepSeek Harness.app/Contents/Info.plist"` 查看。
  两者可能不一致：官方 main 通常比装机版本新，对照时注意 API 差异。
- 安装包是 `/Applications/DeepSeek Harness.app/Contents/Resources/app.asar`（打包档案，非目录）。
  里面各插件的 README/文档字符串可用 `strings -a app.asar | grep <关键词>` 检索，作为「装机版本实际行为」的对照源。
- 会话工作目录与 DSH 实现源码路径是两个独立值，不要混用；DSH 自身 checkout 说明以会话系统提示词为准。

## 开发与验证注意

- 预设补丁（cordis.patch.yml）逐字段复刻出厂插件列表：DSH 升级改动了出厂预设后需要重新同步这些列表再重装 bundle。
- 在 Web 预设编辑器保存过改动的 profile，其 patch 层会整体替换 `config.plugins`，可能丢掉本插件注入的 persona suffix。
- plugin_manager 的改动影响整个 profile 的所有会话，且需要 danger-full-access。
- 运行前提：`index.js` 的 inject 硬依赖 `pluginManager` / `sessionQuery`（desktop/web profile 组合都提供；无 profileContext 的 headless 组合缺 pluginManager，届时本 bundle 不 apply）。HMR 事务内 setImmediate 逃不出 AsyncLocalStorage——teams 编排被「nested」拒绝时会挂起重试标志，由下一次干净上下文的 GET 请求（config / vision-state）触发重试。
- 质量规程见 `cordis.patch.yml` 规程第三节：默认在本会话内验证（跑相关测试与检查）；仅在改动涉及核心/安全/数据一致性逻辑、或影响面触及本会话未读过的代码时交 tester；>300 行或核心/安全/数据一致性逻辑交独立 reviewer。

## 会话日志修复（v4 生命周期校验）

- 症状：DSH 重启后某些会话加载失败，报 `compaction checkpoint has no matching compaction/start` 或 `compaction cannot shadow the protected system head`。这是 1.10.2 之前的 surface fold 写出的历史记录：A）`user/message` 的 `source.kind="compact-checkpoint"` 没有配套的 `compaction/start`；B）`compaction/prune` 的 `shadowedSeqs` 包含受保护的 system head seq。1.10.2 的插件修复只保证**不再新写**，已写坏的日志需要离线修复。
- 诊断：`node scripts/repair-session-log.mjs <session-dir|workspace-sessions-dir|log> --scan`。修复：把 `--scan` 换成 `--write`（默认 dry-run）。写盘前先落 `.bak-<ts>` 再原子替换；事件数与事件身份不变，只改一条 `source` 或 prune 的 `shadowedSeqs`/`shadowedRange`，改完用装机验证器复验通过才写。
- **验证器必须用装机真实副本，且必须跟踪装机版本**：脚本会自动从 `~/.dsh/.dsh-switchman/` 下选 **mtime 最新**的 `worker.cjs`（多副本并存时旧快照永不遮蔽新副本），并把它 staging 到带同级 `package.json` 的临时目录。原因是该 worker 内部执行 `createRequire(__filename)("../package.json")`——把 worker 单独放在备份目录里跑会抛 `Cannot find module '../package.json'`，验证必然失败，脚本随之拒绝写入（这正是 2026-11-05 那次修复命令「看起来执行了但没生效」的原因）。**DSH 升级后要刷新副本**：旧验证器会拒绝当前格式日志（报 `subagent/catalog requires a supported versioned catalog fact`，2026-11-14 实测），从新版 `@deepseek-ai/dsh-session-persistence-jsonl/lib/worker.cjs`（npm 全局树或 app.asar 内同路径）复制到 `~/.dsh/.dsh-switchman/verifier-<版本>/worker.cjs` 即可。
- A 类修复 = 丢弃无支撑的关系声明（`source.kind` → `"user"`）；B 类修复 = 从 `shadowedSeqs` 摘掉 head seq 并前移 range 端点。两类都靠装机 loader 谓词验证（副本见上条），勿凭空改动关系图（合成 `compaction/start` 之类会破坏事件序）。
- **容器不变量**：loader 要求**第一个 zstd frame 恰好是 header 行**，其后各帧拼接解码。把整个日志重新压成单帧会报 `corrupt Zstandard session log: first frame is not exactly one header line`——即使事件内容合法也加载不了。修复脚本用 `scripts/session-log-frames.mjs` 让 header 单独成帧，并且验证**最终产物**（含帧布局），不是明文预览。
- 路径：会话日志在 `~/.dsh/sessions/<workspace-encoded>/<session-id>/session.v4.jsonl.zstd`；`session.lock` 是写租约残留，0 字节不代表锁死。

## 发版流程：GitHub Actions 自动发版（不要本地 npm publish）

- **发版 = GitHub 工作流自动完成，本地永远不要跑 `npm publish`**（本地无凭证，跑了必失败）。
- 流程：确认 `package.json` 的 version 与 `CHANGELOG.md` 就绪 → 创建 GitHub Release（tag 形如 `v1.11.0`，**tag 必须与 package.json version 严格一致**，工作流第一步就校验）→ 工作流在 `release-publish` environment 等人工批准 → 批准后自动 npm publish（OIDC trusted publishing，无需 NPM_TOKEN）。
- 工作流文件：`.github/workflows/publish.yml`（release published 事件触发；仅 `target_commitish == 'main'` 的 release 会发布，dev 分支 release 被忽略）。工作流内会跑 `validate.mjs` 与 pack 形状检查（docs/ 不得进包）。
- 创建 Release 用 `gh`（已登录）：`gh release create v<version> --target main --title "..." --notes-file <双语 notes 文件>`。发布后到 Actions 页面（或 `gh run watch`）等 environment 批准。
- 常见坑：tag 打在了非 main 提交上 → 工作流直接跳过；忘改 package.json version → 校验步失败。发版前先确认工作区干净、main 已推送。

## 零运行时依赖不变量（dshmarket 冲突事故，2026-10）

- **本包永远不得声明普通 `dependencies`。** 宿主平面包（`@deepseek-ai/schemastery`、cordis、dsh-*）一律 `peerDependencies`，运行时由 DSH 自带副本满足（app-boot 的 profile 解析：profile 内 importer 的本地 node_modules 命中优先于宿主解析表 → 普通依赖会被装进 `<profile>/node_modules/@deepseek-ai/` 并对**所有** profile 驻留包遮蔽宿主副本）。
- 1.7.0 曾把 schemastery 声明为普通依赖（lock 里连带 `@deepseek-ai/cosmokit`、`@standard-schema/spec`），安装后 dshmarket 的 schema 改由第二份 schemastery 实例产生，与宿主设置系统/表单管线分叉，插件市场崩溃；市场恢复机制随后长期把本包按在关闭状态（`.dsh-market/log.ndjson`："plugin kept off: dsh-switchman"）。1.7.1 起改为 peer-only（`^3.18.1`，与 dshmarket/dsh-mcp-connector 同一生态约定）。
- `scripts/validate.mjs` 第 6 项检查会在此不变量被破坏时失败；`npm pack` 前先跑它。
- 排查此类冲突看三处：`~/.dsh/profiles/desktop/node_modules/` 下是否出现非本包作用域的空目录（`@deepseek-ai`、`@standard-schema` 等，是 hoist 残骸）；`~/.dsh/profiles/desktop/.dsh-market/log.ndjson`；DSH 源码 `packages/boot/app-boot/src/profile-resolution/resolver.ts` 的 `routeScoped`（本地候选优先级）。

## 语言规范（插件内容一律英文，2026-11-21）

- 凡涉及**插件能力**的内容一律使用英文：编排、规则、行为定义、注入到 prompt 的全部文本（section/context doctrine、锚点行、台账/水位/约束/池表等 payload）、tool 拒绝与修复文案、遥测与日志标记、代码注释、docstring、测试断言文本。
- 例外仅两类：① 与用户的对话交流；② 面向用户的多语言 Markdown 文档（README、CHANGELOG、release notes 等中英双语皆可）。
- 动机：注入文本是 prompt 缓存前缀与模型规程解析的一部分，语言必须字节稳定且统一英文；混杂语言会降低规程遵循度并干扰缓存稳定性审计。
- 落地检查：新增/修改任何 render* 函数、section/context 注册文本、拒绝消息时，实现者自检 + reviewer 复查语言合规；设计文档中面向执行的规格（验收标准、边界）也以英文书写为主，中文仅用于与人交流的部分。
