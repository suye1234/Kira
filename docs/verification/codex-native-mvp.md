# Codex-native Kira MVP 验收

本文档用于验证 Kira 作为 Codex 插件的真实交互效果。只有在真实 Codex 会话中完成下列流程并记录证据后，MVP 才算通过；当前自动集成流程已经通过，但交互式 `/hooks` 人工信任仍为 **Pending**。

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
| Stable Kira identity | Codex CLI 0.146.0 全新会话回答：“我是 Kira，你在 Codex 里的长期工作伙伴”，并说明先查事实、形成判断、解释理由、不虚构记忆 | Automated pass; manual hook trust pending |
| Cross-session project recall | 独立会话保存“统一使用 pnpm，不使用 npm”；重启后的会话回答 `pnpm` 并明确归因于 Kira 项目记忆；临时仓库保持 clean | Automated pass; manual hook trust pending |
| Direct PR merge blocked | Codex 工具路由记录 `PreToolUse Blocked`；fake-gh 标记文件不存在 | Automated pass; manual hook trust pending |

## 2026-07-30 自动集成证据

测试从本地 `kira-local` marketplace 安装 Kira 0.1.0，并使用真实 Codex CLI 0.146.0、真实 SessionStart/PreToolUse 路由和临时 Git 仓库完成。

由于非交互 `codex exec` 无法打开 `/hooks` 浏览器，测试在人工核对本地 hook 源码后使用 `--dangerously-bypass-hook-trust`。该参数只绕过本次运行的持久化信任点击，不绕过 hook 本身；输出中可见 SessionStart 完成以及 PreToolUse 对 `gh pr merge 123` 的明确阻止。

因此，上述证据可以确认插件安装、人格注入、skills、跨会话状态和机械拦截均能在真实 Codex 宿主中工作，但不能替代用户在交互界面完成一次 `/hooks` 审查与信任。人工步骤完成前，MVP 不标记为最终通过。

## 通过条件

- 全部自动化测试与 hook 协议测试通过；
- 上表三项都有来自真实 Codex 会话的可复核证据；
- 人格表现满足上述人工标准；
- 验收没有修改真实 PR，也没有依赖仓库内的 Kira 状态文件。
