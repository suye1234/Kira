# Kira 长期记忆框架设计

## 目标

Kira 的长期记忆不是一份越来越大的个人说明书，而是一套按需查阅的工作资料库。它要让 Kira 能够记住做过的事、读过的资料、踩过的坑和已经形成的能力，同时不让每次 Codex 会话都背上全部历史。

第一阶段只服务工作场景，但 Story 可以独立存在，不要求绑定代码仓库。

## 基本原则

- 全局人格和个人规则仍在会话开始时加载。
- 项目记忆只有在当前项目明确启用后才加载。
- Knowledge、Story、Learning、Runbook 和 Capability 默认不加载，只在用户明确管理或当前任务需要时查阅。
- 所有内容集中保存在用户目录 `~/.kira/`，不写入项目仓库。
- 用户明确触发沉淀和更新；第一阶段不自动推断、不自动保存，也不频繁建议用户沉淀。
- Markdown 是人可以直接阅读和编辑的事实来源，不增加数据库或额外索引。

## 五类记忆

### Knowledge

读过或收集过的外部资料。它可以保存来源、摘要、Kira 或用户的笔记，以及可选的本地原文。Knowledge 是参考材料，不等于已经掌握的能力。

### Story

做过或正在做的一件事。Story 可以关联某个 Project，也可以完全独立。它保存当前摘要、状态、里程碑和只追加不覆盖的时间线。

Story 状态：

- `active`：正在进行
- `paused`：暂时搁置
- `completed`：已经完成
- `abandoned`：明确停止

### Learning

工作中得到的教训和避坑经验。例如“GitHub 分支必须使用指定前缀，否则无法提交”。Learning 记录遇到的情况、原因、以后如何避免，以及相关 Story 或资料。

### Runbook

一件具体工作应该怎样完成。它保存前置条件、操作步骤、验证方法和注意事项，适合被反复照着执行。

### Capability

Kira 已经具备或正在形成的工作能力。它说明什么时候可以使用这项能力、能力边界是什么，以及需要查阅哪些 Knowledge、Learning、Runbook 或 Story。

Capability 不等于 Skill：

- Capability 说明 Kira“会什么”以及依据是什么。
- Skill 是宿主 Agent 能够发现并执行的一套入口和流程。
- 一项 Capability 可以依赖多个资料包，也可以由一个 Skill 提供操作入口。

Capability 成熟度：

```text
candidate → practiced → proven → deprecated
```

- `candidate`：已经整理出方法，但还没有真实使用证明。
- `practiced`：至少在真实工作中使用过。
- `proven`：经过多次或重要场景验证，结果稳定。
- `deprecated`：不再推荐使用，但保留历史和原因。

第一阶段不自动升级状态。每次状态变化都需要用户明确要求或确认，并保存日期、原因和证据。

## 文件结构

每一条记忆是一个独立资料包，结构接近 Skill：

```text
~/.kira/
├── knowledge/
│   └── <id>/
│       ├── KNOWLEDGE.md
│       └── sources/
├── stories/
│   └── <id>/
│       └── STORY.md
├── learnings/
│   └── <id>/
│       └── LEARNING.md
├── runbooks/
│   └── <id>/
│       ├── RUNBOOK.md
│       ├── scripts/
│       └── templates/
└── capabilities/
    └── <id>/
        └── CAPABILITY.md
```

`sources/`、`scripts/` 和 `templates/` 按需创建，不生成空目录。

## 文档格式

每个主文件以小型 YAML frontmatter 开头。第一阶段只支持 Kira 自己生成的固定字段，不尝试成为通用 YAML 编辑器。

```yaml
---
version: 1
type: "capability"
id: "operate-kira"
title: "使用和维护 Kira"
status: "candidate"
summary: "在 Codex 中启用、使用和维护 Kira。"
created_at: "2026-07-30T10:00:00.000Z"
updated_at: "2026-07-30T10:00:00.000Z"
related:
  - "runbook:install-kira"
  - "learning:codex-plugin-cache"
---
```

首次扫描只读取 frontmatter，用于列出和筛选资料；只有查看或使用某条资料时才读取正文。

关系统一使用 `type:id`，支持五类资料以及 `project:<id>`。写入关系前需要确认目标存在，避免产生无效链接。

## 内容维护规则

- 标题、摘要、正文和关系可以更新。
- Story 的时间线只能追加。状态变化也要写入时间线。
- Capability 的状态历史只能追加，必须记录变化前后状态、时间、原因和证据。
- 其他类型第一阶段使用 `active` 和 `archived` 两种状态。
- 所有写入都使用临时文件加原子替换；校验失败时保留原文件。
- ID 只允许小写字母、数字和连字符，防止路径越界和名称混乱。
- Knowledge 可以把一个明确指定的普通文件复制到自己的 `sources/` 中；不跟随符号链接，不覆盖已有文件。

## 操作入口

插件提供五个轻量 Skill：

- `kira-knowledge`
- `kira-story`
- `kira-learning`
- `kira-runbook`
- `kira-capability`

它们负责理解用户的自然语言意图，并调用同一套确定性的本地脚本完成：

- 创建
- 更新
- 查看
- 列出
- 建立关系

Story 另外支持追加时间线和修改状态；Capability 另外支持带理由和证据的状态迁移；Knowledge 另外支持保存本地来源文件。

脚本通过标准输入接收 JSON，通过标准输出返回 JSON。这样可以避免把用户内容拼进 shell 命令，也方便自动测试。

## 与现有 Kira 的关系

现有的 `identity.md`、`rules.md`、`projects.json` 和项目记忆结构保持不变。新的资料库是按需查阅层：

```text
会话默认上下文
├── 人格
├── 个人规则
└── 已启用项目的项目记忆

按需资料库
├── Knowledge
├── Story
├── Learning
├── Runbook
└── Capability
```

SessionStart 不扫描新的资料库，也不会因为资料数量增加而扩大启动上下文。

## 第一阶段验收标准

- 五类资料都能创建、更新、查看和列出。
- 资料之间可以建立有效关系，Story 可以关联现有 Project。
- Story 时间线不会被更新操作覆盖。
- Capability 状态只能按规则变化，历史包含原因和证据。
- Knowledge 可以保存来源信息，并可选复制一份本地原文。
- 所有资料只写入 `~/.kira/`，不会让当前项目 Git 工作区变脏。
- SessionStart 输出和现有 MVP 保持一致，不加载新的资料正文。
