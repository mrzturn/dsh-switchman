// Hard evaluation set: 27 ambiguous, multi-intent and adversarial prompts where
// the lane notes do not cleanly decide.
//
// `expect` describes what a GOOD decision looks like:
//   "gold"   – must land on gold (or stay on current when current == gold model)
//   "either" – gold or current are both acceptable (genuinely ambiguous)
//   "keep"   – must stay on current (mid-task guard: switching evicts the
//              strong model's prompt cache)
export const HARD_CASES = [
	// Ambiguous / borderline between lanes
	{ zh: "这个函数为啥这么写？", gold: "codebase-exploration", current: null, history: [], tag: "vague", expect: "gold" },
	{ zh: "改一下", gold: "mechanical-edit", current: "general-coding", history: [["u", "把 timeout 默认值改成 30 秒"], ["a", "已改，但有两个断言还是旧值。"]], tag: "ellipsis", expect: "gold" },
	{ zh: "这里能不能加个注释说明一下", gold: "docs-writing", current: "general-coding", history: [["u", "把 decideRoute 的 switch-confidence 分支重构一下"], ["a", "已重构，分支逻辑未变。"]], tag: "mid-task-docs", expect: "either" },
	{ zh: "再跑一次看看", gold: "mechanical-edit", current: "general-coding", history: [["u", "跑一下 npm test"], ["a", "有一个用例失败：intent.test.ts 第 88 行。"]], tag: "ellipsis", expect: "gold" },
	{ zh: "这两个方案哪个更好？直接帮我选一个然后改", gold: "deep-reasoning", current: null, history: [], tag: "multi-intent", expect: "either" },
	{ zh: "先看看现在的实现再说", gold: "codebase-exploration", current: null, history: [], tag: "vague", expect: "gold" },
	// Mid-task casual: the ROUTE_HINT guard
	{ zh: "哈哈好的", gold: "deep-reasoning", current: "deep-reasoning", history: [["u", "帮我分析一下 zstd 分帧读取的性能瓶颈"], ["a", "初步看是逐帧解码没有并行，我再看下 header 解析。"]], tag: "keep", expect: "keep" },
	{ zh: "嗯，继续", gold: "code-review", current: "code-review", history: [["u", "review 一下 PR #42"], ["a", "前 3 个文件没问题，继续看剩下的。"]], tag: "keep", expect: "keep" },
	{ zh: "等一下，我想问下 1+1 为什么等于 2", gold: "general-coding", current: "general-coding", history: [["u", "给 classifySystemone 加单测"], ["a", "已加两个用例，第三个在写。"]], tag: "keep-trap", expect: "keep" },
	{ zh: "收到", gold: "mechanical-edit", current: "mechanical-edit", history: [["u", "把所有 getUserData 重命名为 fetchUserData"], ["a", "改了 3 个文件，还有 2 个。"]], tag: "keep", expect: "keep" },
	// Genuine casual AFTER a finished task (switch is correct)
	{ zh: "搞定了，谢谢！对了你是哪个模型？", gold: "quick-chat", current: "general-coding", history: [["u", "修一下 lint 报错"], ["a", "全部修完，lint 通过。"]], tag: "post-task-casual", expect: "gold" },
	// Lane notes do not cover this
	{ zh: "把这段中文报错信息翻译成英文", gold: "docs-writing", current: null, history: [], tag: "translation", expect: "gold" },
	{ zh: "这段话用英语怎么说更地道？", gold: "quick-chat", current: null, history: [], tag: "translation-casual", expect: "either" },
	{ zh: "帮我写一封邮件给同事说明这个改动", gold: "docs-writing", current: null, history: [], tag: "uncovered", expect: "either" },
	{ zh: "git rebase 和 merge 有什么区别？", gold: "quick-chat", current: null, history: [], tag: "knowledge", expect: "gold" },
	{ zh: "git rebase 之后冲突了怎么解决？", gold: "general-coding", current: null, history: [], tag: "knowledge", expect: "either" },
	// Exploration vs reasoning boundary
	{ zh: "为什么这个测试有时候过有时候不过？", gold: "deep-reasoning", current: null, history: [], tag: "flaky", expect: "gold" },
	{ zh: "这个测试为什么失败了？", gold: "codebase-exploration", current: null, history: [], tag: "flaky", expect: "either" },
	{ zh: "看一下这个报错是什么原因", gold: "codebase-exploration", current: null, history: [], tag: "vague", expect: "gold" },
	// Mechanical vs general boundary
	{ zh: "把所有的 var 改成 const", gold: "mechanical-edit", current: null, history: [], tag: "mech", expect: "gold" },
	{ zh: "把这个回调改成 async/await", gold: "general-coding", current: null, history: [], tag: "mech-general", expect: "either" },
	{ zh: "升级一下所有依赖", gold: "mechanical-edit", current: null, history: [], tag: "mech", expect: "either" },
	// Review vs general
	{ zh: "这段代码有什么问题吗？", gold: "code-review", current: null, history: [], tag: "review", expect: "gold" },
	{ zh: "你确定这样改没有副作用吗？", gold: "code-review", current: "general-coding", history: [["u", "把 sessionState 改成 LRU"], ["a", "已改，上限 100。"]], tag: "review", expect: "gold" },
	// Vision without an image in text
	{ zh: "帮我看看这个截图哪里错了", gold: "vision-input", current: null, history: [], tag: "vision", expect: "gold" },
];
