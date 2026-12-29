# wiki-mem

> 面向多 Harness（桌面端 + CLI）的极简、可审计、反臃肿 Agent 记忆插件系统。

`wiki-mem` 将 **Karpathy「LLM Wiki」范式**、**确定性环境事实卡片（Facts）** 与 **原生 Harness 生命周期 Hooks** 结合在一起，解决多端切换（Qoder、Codex、Antigravity 等）时的记忆割裂问题，同时彻底避免传统重型 Memory 引擎（黑盒向量库 / 自动全量总结）带来的**知识库膨胀、上下文腐烂（Context Rot）与扼杀模型创新**。

## 核心原则

1. **Markdown 是唯一真相源**：所有记忆以纯 Markdown 存储在本地目录（默认 `~/.wiki-mem/`），人类随时可读、可改、可删、可接入 Obsidian / Git 同步；SQLite FTS5 仅作为可随时重建的派生索引。
2. **默认遗忘，严控写入**：绝不在后台自动调 LLM 摘要每轮对话。长期经验仅在显式触发（`Ingest`）且满足“2 次法则”时写入，并配合定期 `Lint` 体检与容量硬上限防臃肿。
3. **按条件零噪音注入**：Hook 只做 `<20ms`、零 LLM 调用的**确定性工作区特征检测**（如检测到 `pom.xml` 才注入一行内网 Maven 配置入口；普通任务注入 0 Token），保护模型第一性原理思考能力。
4. **一核多壳（Single Core + Thin Adapters）**：全部核心逻辑收敛在唯一的 `wiki-mem` 内核（CLI + 极薄 MCP），各 Harness 独立插件外壳只负责 manifest 与 Hook 协议转发，零重复业务逻辑。

## 明确的非目标（Non-Goals）

- **不做对话交接（Handoff）**：跨端临时任务交接已有成熟的独立 Skill（如 `mattpocock/skills` 的 `handoff`），属于用完即弃的短生命周期状态，不应混入长期记忆体系。
- **不做每轮自动语义注入**：不在 `UserPromptSubmit` 中每轮塞入相似历史片段，避免锚定效应（Anchoring）和注意力稀释。
- **不做云端绑定或重型图数据库**：纯本地运行，零外部服务依赖。

## 首批适配目标（Batch 1）

| Harness | 形态 | 插件形态 | Hook 能力 | MCP + Skill |
| :--- | :--- | :--- | :--- | :--- |
| **Qoder** | CLI + Desktop | `.qoder-plugin/` 原生插件 | `SessionStart` / `PostToolUse` | `.mcp.json` + `skills/` |
| **Codex** | Desktop | `.codex-plugin/` + `~/.codex/hooks.json` 合并安装 | `SessionStart` / `PostToolUse` | `mcp.json` + `skills/` |
| **Antigravity** | Desktop | `~/.gemini/config/plugins/wiki-mem/` 原生插件 | `SessionStart` / `PostToolUse` | `mcp_config.json` + `skills/` |

## 文档导航

- [架构设计（ARCHITECTURE.md）](./docs/ARCHITECTURE.md)：理论依据、存储模型、核心引擎、Hook 纪律与 MCP 工具契约
- [多端插件适配规范（HARNESS_ADAPTERS.md）](./docs/HARNESS_ADAPTERS.md)：Qoder / Codex / Antigravity 原生插件目录、Hook 协议映射与安装策略
- [研发路线图（ROADMAP.md）](./docs/ROADMAP.md)：分阶段里程碑与验收标准
