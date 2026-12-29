<p align="center">
  <img src="./shared/assets/logo.svg" width="88" height="88" alt="WikiMem logo" />
</p>

<h1 align="center">WikiMem (<code>wiki-mem</code>)</h1>

<p align="center">
  <strong>面向多端 Coding Agent 的本地 Markdown 记忆层——克制写入、零噪音唤醒、永不腐烂。</strong><br />
  <em>The local-first, anti-bloat memory layer for coding agents.</em>
</p>

<p align="center">
  <code>Plain Text as Truth</code> · <code>&lt;20ms Deterministic Hooks</code> · <code>5-Tool Thin MCP</code> · <code>Zero Cloud Lock-in</code>
</p>

---

## 为什么做 WikiMem？

在 **Antigravity、Qoder、Codex** 等多端 Agent 之间切换开发时，现有方案往往走向两个极端：

- **静态堆砌 `AGENTS.md`**：把内网 Maven 源、代理、测试机和历史踩坑全塞进全局提示词，无关会话也在白白消耗注意力预算。
- **黑盒自动记忆引擎**：每轮对话自动总结、每轮输入向量召回，短期 workaround 迅速固化为教条，稀释注意力并扼杀模型第一性原理思考（Context Rot）。

**WikiMem 做减法设计**——融合 Karpathy「LLM Wiki」范式、渐进式披露与确定性环境检测，围绕**记忆三律**构建：

1. **文本即真相（Plain Text as Truth）**：所有记忆以纯 Markdown 存放在本地 **Vault（`~/.wiki-mem/`）**，人类可用 Obsidian / VS Code / Git 直接读写与同步；SQLite FTS5 仅作随时可删可重建的派生缓存。
2. **静默待命，条件唤醒（Silent Until Needed）**：原生 `SessionStart` / `PostToolUse` Hook 在 `<20ms` 内完成零 LLM 确定性检测——支持根目录与 Depth-2 Monorepo 文件特征、`package.json`/`pom.xml`/`go.mod`/`pyproject.toml`/`Cargo.toml` 依赖包匹配（`triggers.deps`），以及可选的 1 行极简主题索引（`recallMode: "balanced"`，~30–50 Token；也可切回 `"strict"` 模式彻底 0 Token 静默）。
3. **策展而非囤积（Curated, Not Hoarded）**：绝不后台自动总结对话；仅收录确定性 **Fact Cards** 与通过“2 次法则”的 **Wiki Pages**（必带 `invalidate_when` 失效条件），并由软上限护栏与 `lint` 持续防臃肿。

---

## 记忆库模型（Vault Model）

```text
~/.wiki-mem/                   # 唯一真相源（纯 Markdown）
├── facts/                     # Fact Cards：确定性环境事实（带 triggers 条件路由）
├── wiki/                      # Wiki Pages：跨项目已验证经验（带 invalidate_when 失效条件）
├── raw/                       # Raw Sources：用户原始参考资料（对 Agent 只读）
├── index.md                   # 内核自动维护的轻量目录（幂等生成）
├── log.md                     # 只追加变更审计流水（记录来源 Harness）
├── config.json                # 软上限与陈旧阈值配置
├── .trash/                    # 软删除回收站（保留 30 天可恢复）
└── .cache/                    # 派生缓存（SQLite FTS5、trigger 索引、会话去重状态）
```

### 明确边界（Non-Goals）
- **不做临时会话交接（Handoff）**：跨端切任务请使用独立 `handoff` Skill，用完即弃，不污染长期记忆库。
- **不做 `UserPromptSubmit` 每轮语义注入**：不在每轮对话强塞相似历史片段。
- **不做云端同步锁定或重型图数据库**：单二进制零运行时依赖，纯本地运行。

---

## 30 秒上手（Quick Start）

```bash
# 1. 安装开发依赖并编译本机单二进制（需 Bun 1.4+，亦原生兼容 Node 24+）
bun install
bun run build

# 2. 初始化本地 Vault 并一键安装到 Antigravity / Qoder / Codex
./dist/wiki-mem install all

# 3. 查看记忆库面板与三端健康状态
./dist/wiki-mem status
./dist/wiki-mem doctor
```

> **安全保证**：安装 Codex 时会自动为 `~/.codex/hooks.json` 与 `~/.codex/config.toml` 创建时间戳备份，并以**幂等、无损合并**的方式保留已有 Hook（如 Orca）与其他 MCP 配置。

---

## 多端支持矩阵（Batch 1）

| Harness | 插件形态 | 生命周期 Hook | MCP 服务 | 共用 Skill |
| :--- | :--- | :--- | :--- | :--- |
| **Antigravity** (Desktop) | `~/.gemini/config/plugins/wiki-mem/` | `SessionStart`（确定性条件注入） | `mcp_config.json`（5 工具） | `skills/wiki-mem/SKILL.md` |
| **Qoder** (CLI + Desktop) | `.qoder-plugin/`（`qoder plugins install`） | `SessionStart` + `PostToolUse` | `.mcp.json`（5 工具） | `skills/wiki-mem/SKILL.md` |
| **Codex** (Desktop) | `.codex-plugin/` + 无损合并配置 | `SessionStart` + `PostToolUse` | `config.toml` `[mcp_servers.wiki_mem]` | `~/.codex/skills/wiki-mem/SKILL.md` |

---

## 核心命令（CLI）

```bash
wiki-mem status                       # 一览 Vault 容量、最近变更与三端接入状态
wiki-mem init [--with-examples]       # 初始化 ~/.wiki-mem/ 目录与默认配置
wiki-mem index [--kind fact|wiki]     # 浏览轻量目录（支持 --rebuild 重建索引）
wiki-mem search <query> [--limit N]   # SQLite FTS5 BM25 中英文混合检索
wiki-mem lint [--fix-index]           # 体检过期条目、缺失失效条件、非法正则、断链与重复页
wiki-mem install <antigravity|qoder|codex|all> [--bundle-only]
wiki-mem doctor                       # 校验 Vault 与三端插件健康状态
wiki-mem mcp [--source <harness>]     # 启动 stdio MCP Server
wiki-mem hook --harness <h> --event <e>
```

所有查询与诊断命令均支持 `--json` 输出与 `WIKI_MEM_DIR` 环境变量覆盖。

---

## 极薄 MCP 契约（5 个确定性工具）

零后台 LLM 调用，全部工具统一 `mem_` 前缀：

| 工具 | 职责 | 特性 |
| :--- | :--- | :--- |
| `mem_index` | 列出 `facts/` 与 `wiki/` 的精简目录（路径、标题、摘要、标签） | 只读、渐进式披露入口 |
| `mem_search` | 本地 SQLite FTS5 + BM25 检索（支持中英文与片段高亮） | 只读、缓存损坏自动重建 |
| `mem_get` | 按需读取单篇 Markdown 原文（支持 `facts/`、`wiki/`、`raw/`） | 只读、严格防路径穿越 |
| `mem_upsert` | 规范化写入/合并页面，自动同步 `index.md`、`log.md` 与 FTS5 | 附带容量/长度/重复护栏告警 |
| `mem_delete` | 软删除过期页面至 `.trash/`（30 天可恢复）并同步索引 | 必填 `reason` 记入审计日志 |

---

## 文档导航

- [产品语言规范（PRODUCT_LANGUAGE.md）](./docs/PRODUCT_LANGUAGE.md)：品牌定位、视觉体系、领域词汇与全端微文案规范
- [架构设计（ARCHITECTURE.md）](./docs/ARCHITECTURE.md)：理论依据、存储模型、核心引擎、Hook 纪律与 MCP 契约
- [多端插件适配规范（HARNESS_ADAPTERS.md）](./docs/HARNESS_ADAPTERS.md)：Antigravity / Qoder / Codex 插件结构与协议映射
- [研发路线图（ROADMAP.md）](./docs/ROADMAP.md)：Phase 0 → Phase 4 里程碑与演进计划
