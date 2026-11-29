// Basic evaluation set: 30 Chinese prompts covering all 8 lanes, each with a
// gold lane. `current` is the lane the session was routed to before this turn
// (null = first turn); `history` is prior user/assistant text.
// Cases with current set and gold == current exercise the mid-task guard.
export const BASIC_CASES = [
	// quick-chat
	{ zh: "你好，在吗？", gold: "quick-chat", current: null, history: [] },
	{ zh: "这个会话的标题是什么意思？", gold: "quick-chat", current: null, history: [] },
	{ zh: "谢谢，先这样", gold: "quick-chat", current: "general-coding", history: [["u", "把 foo() 改成 bar()"], ["a", "已完成，3 处引用都改了。"]] },
	{ zh: "现在几点了？", gold: "quick-chat", current: null, history: [] },
	// mechanical-edit
	{ zh: "把 src/utils.ts 里所有的 getUserData 重命名为 fetchUserData", gold: "mechanical-edit", current: null, history: [] },
	{ zh: "README 第 3 行的 \"dsh\" 改成 \"DSH\"，别的不动", gold: "mechanical-edit", current: null, history: [] },
	{ zh: "给 host/ 下每个文件头部加上 Apache-2.0 的 license 注释", gold: "mechanical-edit", current: null, history: [] },
	{ zh: "运行 npm run lint 然后把结果贴给我", gold: "mechanical-edit", current: null, history: [] },
	{ zh: "把 package.json 的缩进从 4 空格改成 2 空格", gold: "mechanical-edit", current: null, history: [] },
	// codebase-exploration
	{ zh: "intent 分类器是在哪个文件里实现的？调用链是怎样的？", gold: "codebase-exploration", current: null, history: [] },
	{ zh: "帮我看看 sessionHistoryOf 是怎么截断历史消息的", gold: "codebase-exploration", current: null, history: [] },
	{ zh: "这个仓库里哪些地方用到了 routeKeyOf？", gold: "codebase-exploration", current: null, history: [] },
	{ zh: "client.js 里的设置页是怎么把配置写回 profile 的？", gold: "codebase-exploration", current: null, history: [] },
	{ zh: "总结一下 cordis.patch.yml 和出厂预设是怎么合并的", gold: "codebase-exploration", current: null, history: [] },
	// general-coding
	{ zh: "给 classifySystemone 加一个单测，mock fetch 返回 probabilities 缺失的情况", gold: "general-coding", current: null, history: [] },
	{ zh: "intent 开关关掉的时候 /config 接口还是会调分类器，帮我修一下", gold: "general-coding", current: null, history: [] },
	{ zh: "在设置页加一个“测试分类器”按钮，点一下发一条示例请求并显示延迟", gold: "general-coding", current: null, history: [] },
	{ zh: "scripts/repair-session-log.mjs 在空目录上报错退出码不对，查一下", gold: "general-coding", current: null, history: [] },
	{ zh: "把 wait_agent 的 timeout 默认值从 30s 改成可配置的", gold: "general-coding", current: null, history: [] },
	{ zh: "写一个脚本把 build/ 下超过 7 天的中间文件清掉", gold: "general-coding", current: null, history: [] },
	// deep-reasoning
	{ zh: "我在想 intent 分类器要不要改成两阶段：先粗分再细分。帮我分析下利弊", gold: "deep-reasoning", current: null, history: [] },
	{ zh: "线上偶发 checkpoint 报错，复现不了，日志也看不出规律，怎么办", gold: "deep-reasoning", current: null, history: [] },
	{ zh: "会话日志改成 zstd 分帧之后读取性能变差了，帮我分析瓶颈在哪", gold: "deep-reasoning", current: null, history: [] },
	{ zh: "这个插件要不要拆成两个包？各自的风险是什么", gold: "deep-reasoning", current: null, history: [] },
	// code-review
	{ zh: "看一下我刚提交的这个 diff，有没有边界情况漏了", gold: "code-review", current: "general-coding", history: [["u", "给 classifySystemone 加单测"], ["a", "已新增 3 个测试用例并提交。"]] },
	{ zh: "review 一下 PR #42，重点看安全问题和异常处理", gold: "code-review", current: null, history: [] },
	{ zh: "这段并发写 session.lock 的逻辑会不会有竞态？", gold: "code-review", current: null, history: [] },
	// docs-writing
	{ zh: "帮我把 README 翻译成英文，语气保持一致", gold: "docs-writing", current: null, history: [] },
	{ zh: "给 CHANGELOG 补一条 1.11.2 的记录", gold: "docs-writing", current: null, history: [] },
	{ zh: "润色一下这段面向用户的说明，太啰嗦了", gold: "docs-writing", current: null, history: [] },
];
