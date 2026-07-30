# Kira 长期资料框架验证

## 验证目标

这轮验证确认：

- Knowledge、Story、Learning、Runbook 和 Capability 都能独立保存和查阅。
- Story 时间线和 Capability 状态历史不会被普通更新覆盖。
- 无效关系、非法状态变化和不安全的来源文件会在写入前被拒绝。
- 所有资料保存在 `~/.kira/`，不会修改当前项目。
- SessionStart 不读取这些资料正文，不会随着资料增加而扩大启动上下文。

## 自动化验证

在插件仓库运行：

```bash
npm test
git diff --check
```

测试覆盖：

- 固定 frontmatter 的读取、写入和校验；
- 五类资料的创建、更新、查看、列表和关系；
- Story 的更新、里程碑和状态时间线；
- Capability 的 `candidate → practiced → proven → deprecated` 状态历史；
- Knowledge 本地原文的安全复制；
- JSON stdin 操作接口；
- 五个 skill 的操作约束；
- SessionStart 不加载按需资料的回归检查。

## 隔离验收

实际验收使用临时 `KIRA_STATE_HOME`，避免污染用户的真实资料：

1. 分别创建五类资料，并执行查看、列表和更新。
2. 给 Story 追加普通事件、里程碑和状态变化。
3. 使用已有 Story 或 Learning 作为证据，把 Capability 提升到 `practiced` 和 `proven`。
4. 给 Knowledge 保存一份本地普通文件。
5. 尝试无效关系、跨级状态变化和符号链接来源，确认操作被拒绝。
6. 执行 SessionStart hook，确认资料正文中的识别标记没有进入 `additionalContext`。
7. 检查原项目的 `git status`，确认没有产生新修改。

2026-07-30 隔离验收结果：

- 完成 12 次写操作，覆盖五类资料、普通更新、关系、Story 历史、Capability 两次状态提升和 Knowledge 原文附件。
- 五类列表都只返回各自创建的一条资料。
- 缺失目标的关系被拒绝，原资料保持不变。
- Capability 最终为 `proven`，状态历史完整保留 `candidate → practiced → proven` 以及两份证据。
- SessionStart 返回人格和个人规则，但没有返回资料正文中的 `LIBRARY_ONLY_MARKER`。
- 验收前后 Git 工作区没有新增修改。
- 临时状态目录已移入 macOS 废纸篓，没有写入真实 `~/.kira/`。

## 真实 Codex 验收

插件刷新后开启一个全新会话，通过自然语言分别触发：

```text
使用 $kira-knowledge 保存一条测试资料。
使用 $kira-story 创建一条测试 Story，并追加一个里程碑。
使用 $kira-learning 保存一条测试教训。
使用 $kira-runbook 保存一套测试步骤。
使用 $kira-capability 创建一项测试能力。
```

验收时检查 Kira 是否调用统一脚本、只报告脚本实际返回的结果，以及失败时是否避免声称内容已经保存。测试资料应使用单独的临时 `KIRA_STATE_HOME`；如在真实用户目录测试，需要明确记录并在确认后清理。

2026-07-30 真实 Codex 验收结果：

- 首次真实验收使用 `0.1.0+codex.20260730102053`；最终插件刷新为 `0.1.0+codex.20260730102336`，状态为 installed、enabled。
- 一个全新的 `codex exec --ephemeral` 会话发现并读取了已安装缓存中的 `$kira-learning`。
- Codex 按 skill 约束调用统一 JSON stdin 脚本，成功创建 `live-skill-check` Learning，并报告脚本返回的实际路径。
- 验收使用独立临时 `KIRA_STATE_HOME`，仓库没有新增修改；临时状态已移入 macOS 废纸篓。
