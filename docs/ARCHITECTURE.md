# 架构设计（ARCHITECTURE）

## 1. 问题背景与理论依据

在多 Harness（桌面端 + CLI）轮流开发时，常见两类极端都存在严重缺陷：
- **静态全量注入（不断往 `AGENTS.md` / `CLAUDE.md` 塞东西）**：所有无关会话都在为内网 Maven 源、测试机地址、历史暗坑支付注意力预算；ETH Zurich《Evaluating AGENTS.md》实证表明，厚重/自动生成的上下文文件会拉高推理成本 20%+ 甚至降低任务成功率。
- **重型自动记忆引擎（自动摘要 + 每轮语义召回）**：只进不出的写入机制会让临时 workaround 固化为“教条”；Chroma《Context Rot》指出，语义相关但当前无用的干扰片段会显著削弱模型推理与创新能力。

`wiki-mem` 吸收以下实践共识，做减法设计：
- **Karpathy「LLM Wiki」范式**：`raw/`（只读素材）+ `wiki/`（编译知识页）+ `index.md`（轻量目录）+ `log.md`（变更审计），通过 **Ingest / Query / Lint** 三个显式动作让知识库可演进、可体检。
- **Anthropic Progressive Disclosure（渐进式披露）**：常驻上下文只放极轻入口，细节按需拉取。
- **Mitchell Hashimoto Harness Engineering**：能用确定性环境检测与脚本解决的，不靠模型“记住”。

---

## 2. 边界划分（什么进 `wiki-mem`，什么不进）

| 内容类型 | 归属 | 生命周期 |
| :--- | :--- | :--- |
| 确定性本地环境事实（内网 Maven / npm / Docker 源、代理、常用测试入口） | `wiki-mem` → `facts/` | 长期（人工/显式更新，按项目特征条件触发） |
| 有证据支持、可在相似任务复用的做法（注明适用范围和失效条件） | `wiki-mem` → `wiki/` | 中长期（定期 Lint 合并与淘汰） |
| 项目专属静态规范（构建命令、目录约定） | 项目仓库 `AGENTS.md` | 随 Git 仓库演进 |
| 同一任务切端接着干的临时上下文 | 现有 `handoff` Skill（如 `mattpocock/skills`） | 短期（用完即弃，不入库） |

---

## 3. 总体架构：一核多壳（Single Core + Thin Adapters）

```text
                       ~/.wiki-mem/ (纯 Markdown 唯一真相源)
                       ├── facts/           # 确定性环境配置（带条件触发声明）
                       ├── wiki/            # 跨项目编译经验页（带失效条件）
                       ├── raw/             # 可选原始素材（对 Agent 只读）
                       ├── index.md         # 自动维护的轻量目录索引
                       ├── log.md           # 自动追加的变更审计日志
                       └── .cache/          # 可随时删除重建的 SQLite FTS5 索引
                                 ▲
                                 │ 读写 / 索引 / 容量守卫
                       ┌─────────┴─────────┐
                       │   wiki-mem Core   │  (TypeScript: Node 24 / Bun 单二进制)
                       │  • CLI Hook 入口   │  <20ms 确定性特征检测 + 协议适配
                       │  • Thin MCP 服务   │  5 个克制工具，零后台 LLM 调用
                       │  • Installer/Lint │  插件安装、校验、健康检查
                       └────┬────┬────┬────┘
                            │    │    │
            ┌───────────────┘    │    └───────────────┐
            ▼                    ▼                    ▼
    plugins/qoder/       plugins/codex/      plugins/antigravity/
    (极薄壳: manifest    (极薄壳: manifest    (极薄壳: manifest
     + hooks + mcp        + hooks 合并器       + hooks + mcp
     + 共用 SKILL.md)      + 共用 SKILL.md)     + 共用 SKILL.md)
```

### 技术栈选型（已结合本机环境验证）
- **语言**：TypeScript（单一源码，同时兼容本机已安装的 Node `v24+` 与 Bun `v1.4+`）。
- **检索索引**：零外部原生编译依赖——优先使用 Node 24 内置 `node:sqlite` / Bun 内置 `bun:sqlite` 的 **FTS5** 全文索引（支持 BM25 排序），`.cache/index.sqlite` 随时可删可重建。
- **Hook 启动性能**：通过 `bun build --compile` 输出本机单二进制（`wiki-mem`），确保 `SessionStart` / `PostToolUse` Hook 在 **10~20ms** 内结束，不拖慢任何 Harness 启动。

---

## 4. 数据模型与防臃肿机制

### 4.1 目录与 Frontmatter 规范

#### A. 确定性环境事实（`facts/*.md`）
用于内网 Maven、npm、Docker、代理等 100% 确定性配置，支持声明**确定性触发条件（`triggers`）**：

```markdown
---
id: fact-maven
kind: fact
title: 内网 Maven 源与构建配置
summary: 内网 Nexus 镜像地址、settings.xml 路径与离线构建参数
triggers:
  files: ["pom.xml", "build.gradle", "build.gradle.kts", "settings.gradle"]
  errorPatterns: ["Could not transfer artifact", "PKIX path building failed", "UnknownHostException.*maven"]
updated_at: 2026-12-29
---

# 内网 Maven 源与构建配置

- Nexus 镜像地址：`https://nexus.internal.example/repository/maven-public/`
- 本地配置文件：`~/.m2/settings-corp.xml`
- 常用构建命令：`mvn -s ~/.m2/settings-corp.xml test`
```

#### B. 跨项目编译经验（`wiki/*.md`）
遵循 Karpathy LLM Wiki 规范，每条必须带**来源/证据**与**失效条件（`invalidate_when`）**：

```markdown
---
id: pitfall-mac-arm64-grpc
kind: wiki
title: macOS arm64 下某 SDK 原生构建坑
summary: 需指定 TARGET_ARCH 并避开 1.4.x 版本缺陷
tags: ["macos", "arm64", "build"]
invalidate_when: "SDK 升级至 >= 1.5.0 后可删除"
verified_at: 2026-12-29
---

# 现象与根因
...
```

### 4.2 自动维护文件
- **`index.md`**：完全由内核在每次写入/删除时自动重新生成，按 `facts/` 与 `wiki/` 分区列出 `id | path | summary`，保证目录永远与磁盘一致。
- **`log.md`**：只追加的审计流水（`[YYYY-MM-DD HH:MM] upsert | facts/maven.md | source=qoder`），方便排查哪次写入引入了噪音。

### 4.3 防臃肿硬护栏（Capacity Guardrails）
- **默认软上限**：`facts/` ≤ 20 篇，`wiki/` ≤ 60 篇，单篇建议 ≤ 120 行（可在 `~/.wiki-mem/config.json` 调整）。
- **写入守卫**：调用 `mem_upsert` 超出软上限或超过单篇行数建议时，工具返回值会显式附带 `warning` 字段，提示 Agent 优先合并旧页或提醒用户运行一次 `Lint`。
- **定期 Lint**：由 `wiki-mem lint` CLI 或 Skill 指令触发，扫描：
  1. 超过 `stale_days`（默认 90 天）未验证的 `wiki/` 条目，以及缺失合法 `verified_at` 的页面；
  2. 缺少 `invalidate_when` 或 `summary` 的不规范页面；
  3. 标题/标签高度重叠的疑似重复页；
  4. 孤立的 `[[wikilink]]` 断链；
  5. 规模达到 5 篇以上时，既无 `triggers` 又无任何 `[[wikilink]]` 关联的孤岛 `wiki/` 页（`ORPHAN_WIKI`，`info` 级）。

---

## 5. Hook 纪律与条件注入协议

Hook 做确定性匹配，只返回提示。发现、核验与融合知识由当前 Agent 完成。

| Hook 事件 | 允许做的事 | 明确禁止的事 |
| :--- | :--- | :--- |
| **`SessionStart`** | 按文件和依赖提示最多 3 个匹配页面。`balanced` 可附一行主题，Codex 和 Qoder 再附一行主动发现提醒，空库也能收到。Antigravity 由插件规则单独提醒。`strict` 未命中时 Hook 返回 `{}`。 | 不注入正文、完整目录或历史对话。 |
| **`PostToolUse`**（可选，默认开启轻量匹配） | 仅当命令执行失败（存在 error）且报错命中 `facts/*.md` 的 `triggers.errorPatterns` 时，注入 1 行排错提示指向对应 fact 文件（并按会话去重，同类提示单会话最多 1 次）。 | 禁止拦截正常工具输出；禁止在成功工具调用时做任何注入。 |
| **`UserPromptSubmit`** | **不使用**。 | 禁止每轮按用户输入做向量/语义检索注入。 |
| **`Stop` / `SessionEnd`** | **默认不使用**（避免自动总结污染记忆库）。 | 禁止自动调 LLM 摘要会话写入长期记忆。 |

---

## 6. 极薄 MCP 工具契约（`wiki-mem mcp`）

MCP 层**零 LLM 调用**，仅提供 5 个原子、可审计的工具（工具名统一 `mem_` 前缀，避免与其他 MCP 冲突）：

1. **`mem_index(kind?: "fact" | "wiki" | "all")`**
   - 返回当前精简目录（`path`、`title`、`summary`、`tags`），用于按需浏览。
2. **`mem_get(path: string)`**
   - 读取单篇 Markdown 原文及其当前内容摘要 `revision`（严格限制在 `~/.wiki-mem/` 目录内，防路径穿越）。
3. **`mem_search(query: string, kind?: "fact" | "wiki" | "all", limit?: number)`**
   - 基于本地 SQLite FTS5 的 BM25 混合关键词检索，返回匹配片段与路径。
4. **`mem_upsert(path: string, title: string, summary: string, content: string, expected_revision?: string, meta?: object)`**
   - 原子写入或合并 Markdown 页面，自动规范化 frontmatter、刷新 `index.md`、重建该文件 FTS5 索引、追加 `log.md`，并执行容量与内容大幅缩水守卫检查。
   - 支持可选 `expected_revision`（来自 `mem_get` 的摘要或新建时的 `"absent"`）防止陈旧覆写；更新已有 `wiki/` 页时不传 `meta.verified_at` 将保留原有验证日期，避免纯文字修改掩盖过期检查。
5. **`mem_delete(path: string, reason: string)`**
   - 删除过期/废弃页面（或移入 `.trash/` 保留 30 天可恢复），同步更新 `index.md`、`log.md` 与 FTS5 索引。

---

## 7. 共用 Skill 规约（`shared/skills/wiki-mem/SKILL.md`）

各端共用同一份 [Skill](../shared/skills/wiki-mem/SKILL.md)。
- **Query 纪律**：遇到环境配置、内网源、跨项目疑难杂症时，先调 `mem_index` / `mem_search`，再 `mem_get` 按需读取；常规编码与新架构设计不主动查旧经验。
- **Discover**。首次确认稳定设置、验证可复用步骤、发现已读页面的矛盾或必要关联，任一情况均可在汇报末尾用一句话提议。普通进度、猜测和重试成功跳过。不为提议额外查库，用户未回应不追问、不写入。
- **Maintain**。按适用范围修订旧页，保留历史条件。用含理由的 `[[wiki/path|说明]]` 引用已核实的前置步骤。合并或拆分时先写并核对目标，再迁移引用，最后精简原页。超出授权范围先列清单，删除须获明确许可。
- **Ingest 纪律**：仅在用户明确要求“记一下 / 录入 wiki”或同意提议后调用 `mem_upsert`；更新已有页前必须先 `mem_get` 读取原文与 `revision`，合并新旧内容并传入 `expected_revision`，仅在实际复核时刷新 `verified_at`。
- **Lint 纪律**：当用户要求“清理/整理记忆”时，读取 `mem_index` 与 `wiki-mem lint` 报告，给出待验证、合并、补链接/触发器与删除清单，经用户确认后执行 `mem_upsert` / `mem_delete`。

---

## 8. 源码仓库目录规划

```text
wiki-mem/
├── README.md
├── docs/
│   ├── ARCHITECTURE.md
│   ├── HARNESS_ADAPTERS.md
│   └── ROADMAP.md
├── package.json
├── tsconfig.json
├── src/
│   ├── cli.ts                    # CLI 入口（hook / mcp / init / lint / install / doctor）
│   ├── core/
│   │   ├── store.ts              # Markdown 读写、frontmatter 解析、路径安全校验
│   │   ├── indexer.ts            # index.md / log.md 自动维护 + SQLite FTS5
│   │   ├── detector.ts           # 工作区特征文件 & 报错正则匹配引擎
│   │   ├── lint.ts               # 过期/重复/断链/容量体检
│   │   └── guardrails.ts         # 容量红线与写入校验
│   ├── mcp/
│   │   └── server.ts             # stdio MCP Server（5 个工具）
│   ├── hooks/
│   │   ├── runner.ts             # 通用 Hook 决策核心（去重状态管理）
│   │   ├── qoder.ts              # Qoder stdin/stdout 协议转换
│   │   ├── codex.ts              # Codex stdin/stdout 协议转换
│   │   └── antigravity.ts        # Antigravity protojson 协议转换
│   └── installer/
│       ├── qoder.ts              # Qoder 插件生成与安装
│       ├── codex.ts              # Codex 插件生成与 hooks.json 安全合并
│       └── antigravity.ts        # Antigravity 插件生成与部署
├── shared/
│   └── skills/
│       └── wiki-mem/
│           └── SKILL.md          # 三端共用 Skill 源
└── tests/                        # 单元测试与各端 Hook 协议契约测试
```
