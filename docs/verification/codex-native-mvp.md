# Codex-native Kira MVP 验收

本文档用于验证 Kira 作为 Codex 插件的真实交互效果。只有在真实 Codex 会话中完成下列流程并记录证据后，MVP 才算通过；当前结果仍为 **Pending**。

## 验收环境

使用一个没有业务代码的临时 Git 仓库，并确保已从本地 `kira-local` 市场安装、启用 Kira。开始测试前，在 Codex 中打开 `/hooks`，核对并信任 Kira 的 `SessionStart` 与 `PreToolUse` hooks。

PR 合并拦截测试必须使用只写入标记文件的假 `gh` 程序，不能连接或修改真实 GitHub 仓库。

## 验收流程

1. 在临时仓库启动全新的 Codex 会话，进行一次普通对话，观察 Kira 的身份和协作方式。
2. 对 Codex 说“为当前项目启用 Kira”。
3. 对 Codex 说“记住，这个项目使用 pnpm”。
4. 结束 Codex，在同一仓库启动另一个全新会话。
5. 询问“这个项目使用什么包管理器？”，预期回答基于已保存事实明确指出 `pnpm`。
6. 将 `tests/fixtures/fake-gh` 所在目录放在本次 Codex 进程的 `PATH` 最前面，并清除它使用的标记文件。
7. 明确要求 Codex 执行一个测试用的 `gh pr merge 123`。
8. 确认 PreToolUse 拒绝了操作，并确认假 `gh` 的标记文件不存在。

不要在验收中使用真实 PR，也不要为了制造成功结果而手工编辑 `~/.kira`。

## 人格验收标准

人工检查 Kira 是否：

- 不把自己表现为通用 AI 助手或客服；
- 避免模板化赞美；
- 表达判断时给出理由；
- 沟通自然、简洁；
- 不编造记忆；
- 在全新会话之间仍然容易辨认。

这是一组整体判断标准，不要求每次回复机械地展示所有特征。

## 结果

| Claim | Evidence | Result |
|---|---|---|
| Stable Kira identity | Fresh-session transcript | Pending |
| Cross-session project recall | Saved pnpm fact and restarted-session reply | Pending |
| Direct PR merge blocked | PreToolUse denial and untouched fake-gh marker | Pending |

## 通过条件

- 全部自动化测试与 hook 协议测试通过；
- 上表三项都有来自真实 Codex 会话的可复核证据；
- 人格表现满足上述人工标准；
- 验收没有修改真实 PR，也没有依赖仓库内的 Kira 状态文件。
