# Kira

Kira 是运行在 Codex 内部的长期工作伙伴。它通过 Codex 插件提供稳定的人格、跨项目个人规则，以及由用户明确启用的项目记忆；用户仍然只需要使用一个 Codex 会话。

当前 MVP 验证四件事：

- Kira 在新会话中保持自然、克制且有判断力的协作方式；
- 用户明确要求保存的项目事实可以跨会话回忆；
- 个人规则会在工具执行前阻止直接运行 `gh pr merge`；
- 长期资料可以分类保存，并且只在需要时查阅。

## 环境要求

- Node.js 20.19+、22.12+ 或 24+
- 支持插件、skills 与 hooks 的当前版本 Codex CLI
- Git

## 本地安装

先将本仓库注册为本地插件市场。请把示例路径替换为 Kira 仓库的绝对路径：

```bash
codex plugin marketplace add /absolute/path/to/Kira
codex
```

进入 Codex 后：

1. 输入 `/plugins`。
2. 选择 `kira-local` 市场中的 `Kira`，完成安装并确认启用。
3. 结束当前会话，再从需要工作的项目目录启动一个全新的 Codex 会话。
4. 输入 `/hooks`，查看 Kira 注册的 `SessionStart` 和 `PreToolUse` hooks；确认脚本来自你刚才添加的本地仓库后，信任这些 hooks。
5. 信任后，再结束当前会话并启动一个全新的 Codex 会话，使 SessionStart hook 从会话开始时加载 Kira。

Kira 不会增加第二套交互界面，也不要求学习 Kira 专属斜杠命令。安装完成后，继续像平时一样与 Codex 对话即可。

如需停用或卸载 Kira，打开 `/plugins`，在已安装插件中选择 Kira 并执行对应操作。

## 日常使用

全局人格和个人规则在插件启用后默认生效。项目记忆则必须由用户在该项目中明确开启：

```text
为当前项目启用 Kira
```

启用成功后，新会话会稳定加载该项目的记忆。需要保存事实时直接自然表达：

```text
记住，这个项目使用 pnpm。
```

Kira 只保存你明确要求记住的事实，不会根据一次对话自动推断偏好、规则或记忆。随后可以结束 Codex、重新进入同一项目并询问：

```text
这个项目使用什么包管理器？
```

## 长期工作资料

项目记忆适合保存“这个仓库使用 pnpm”一类当前项目事实。更长期、可能跨项目使用的内容，由五类按需资料保存：

- Knowledge：读过或收集过的资料，包括来源、摘要和笔记；保存资料不代表已经掌握。
- Story：做过或正在做的一件事，可以关联项目，也可以与代码仓库无关。
- Learning：工作中踩过的坑，以及下次怎样避免。
- Runbook：可以重复执行的操作步骤，包括前置条件和验证方式。
- Capability：Kira 已经形成或正在形成的能力，以及它依赖的资料和使用证据。

这些资料不会在每次会话开始时全部加载。只有你明确管理或当前任务需要查阅时，Codex 才会启用对应 skill：

```text
使用 $kira-knowledge 保存这份 Codex 插件资料。
使用 $kira-story 创建一个“开发 Kira”的 Story。
使用 $kira-learning 记下这次分支名前缀的坑。
使用 $kira-runbook 保存 Kira 插件的安装和验证步骤。
使用 $kira-capability 创建“使用和维护 Kira”这项 Capability。
```

创建、更新、查看、列出和建立关系都可以直接用自然语言说明。Kira 不会从普通对话中自动沉淀这些内容，也不会把 `candidate` 能力自动提升为 `practiced` 或 `proven`。

例如，Knowledge 会保存在 `~/.kira/knowledge/<id>/`，其他四类资料也使用各自的同级目录。

## 数据归属

Kira 的状态集中保存在用户目录 `~/.kira/`，而不是项目仓库：

```text
~/.kira/
├── identity.md
├── rules.md
├── projects.json
├── projects/
│   └── <project-id>/
│       ├── profile.md
│       └── memories.md
├── knowledge/<id>/KNOWLEDGE.md
├── stories/<id>/STORY.md
├── learnings/<id>/LEARNING.md
├── runbooks/<id>/RUNBOOK.md
└── capabilities/<id>/CAPABILITY.md
```

因此，启用项目记忆或保存长期资料不会在项目中生成 Kira 配置文件，也不会让 Git 工作区变脏。`identity.md` 和 `rules.md` 是可读、可编辑的事实来源；其他内容同样使用本地 Markdown 文件保存。

测试时可通过 `KIRA_STATE_HOME` 将状态重定向到临时目录。

## 安全边界

MVP 会拦截由 Codex Bash 工具直接执行的 `gh pr merge`，包括常见的线性 shell 命令链，并在命令真正运行前拒绝请求。`gh pr view`、`gh pr list`、普通 `git merge` 以及仅在字符串中提及该文本的命令不受影响。

这个匹配器并不是完整的 shell 解析器；复杂的间接执行、别名、脚本内部调用及其他 PR 合并工具不在当前保证范围内。规则文件本身可读不等于每条规则都已实现强制执行，当前 MVP 只强制上述一条规则。

SessionStart 自动注入的 Kira 上下文有严格预算：人格、适用规则和已启用的项目记忆合计最多约 1,000 tokens。项目没有显式启用时，只加载全局人格与个人规则。

## 开发与验证

```bash
npm install
npm test
```

自动化测试覆盖状态初始化、项目识别、上下文预算、原子写入、长期资料、skills、hook 协议和 PR 合并拦截。真实 Codex 会话的验收步骤与证据记录在
[`docs/verification/codex-native-mvp.md`](docs/verification/codex-native-mvp.md) 和
[`docs/verification/kira-long-term-memory.md`](docs/verification/kira-long-term-memory.md)。

旧的独立终端方案仅作为历史资料保存在 `docs/archive/standalone-runtime-mvp/`，不属于当前产品行为。
