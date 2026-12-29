# 研发路线图（ROADMAP）

遵循“先核心确定性闭环、再逐端真机验通、绝不过度设计”的原则，分 4 个阶段推进。

---

## Phase 0：仓库与规范固化（已完成）
- [x] 创建私有 GitHub 仓库 `Triple3h/wiki-mem` 与本地工作区
- [x] 固化总体架构设计（`docs/ARCHITECTURE.md`）
- [x] 核验并固化 Batch 1 三端插件与 Hook 规范（`docs/HARNESS_ADAPTERS.md`）
- [x] 与用户确认存储默认路径（`~/.wiki-mem/`）及首批 `facts/` 模板内容（采用默认路径 `~/.wiki-mem/`，干净初始化）

## Phase 1：Core 内核与数据层（MVP，已完成）
- [x] 初始化 TypeScript 项目（Bun + Node 24 双兼容，`bun build --compile` 输出单二进制）
- [x] 实现 Markdown Store（frontmatter 解析/规范化、路径越界保护、`.trash/` 软删除）
- [x] 实现自动索引器：`index.md` 自动生成、`log.md` 审计流水、SQLite FTS5（BM25 检索 + 随时重建）
- [x] 实现工作区特征检测引擎（扫描 `facts/*.md` 的 `triggers.files` 与 `triggers.errorPatterns`，要求耗时 `<20ms`）
- [x] 实现容量守卫（软上限提醒）与 `wiki-mem init` / `wiki-mem lint` / `wiki-mem search` CLI
- [x] 补齐核心单元测试

## Phase 2：极薄 MCP Server 与共用 Skill（已完成）
- [x] 实现 `wiki-mem mcp`（stdio 传输，暴露 `mem_index`、`mem_get`、`mem_search`、`mem_upsert`、`mem_delete` 5 个确定性工具）
- [x] 编写三端共用的 `shared/skills/wiki-mem/SKILL.md`（Query / Ingest / Lint 纪律，明确与 `handoff` 边界）
- [x] 验证端到端 MCP 调用与 `index.md` / `log.md` 自动一致性

## Phase 3：Batch 1 三端插件外壳与真机联调（已完成）
- [x] **Antigravity Desktop 插件**：生成 `dist/plugins/antigravity/` 并部署至 `~/.gemini/config/plugins/wiki-mem/`，验证 `SessionStart` 条件注入与 MCP 读写
- [x] **Qoder（CLI + Desktop）插件**：生成 `dist/plugins/qoder/`，通过 `qoder plugins validate` 与 `qoder plugins install` 完成本机安装
- [x] **Codex Desktop 插件**：生成 `dist/plugins/codex/` + 幂等无损合并 `~/.codex/hooks.json` 与 `~/.codex/config.toml`（带时间戳备份），三端共享 `~/.wiki-mem/`
- [x] 实现 `wiki-mem install <antigravity|qoder|codex|all>` 与 `wiki-mem doctor` 自检命令

## Phase 4：打磨与按需演进（严格按真实痛点决定是否做）
- [ ] 实际日常使用 2 周后，复盘 Hook 触发噪音与 `facts/` 命中率
- [ ] 评估是否增加纯被动、零自动注入的“本地历史会话冷检索”工具（仅点名时 grep 各端 transcript）
- [ ] 评估是否支持私有 Git 仓库自动备份 `~/.wiki-mem/`（多台电脑间同步）
