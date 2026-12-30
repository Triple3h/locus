# CLI、Vault 模型与 MCP 契约参考（CLI & MCP Reference）

本文档提供 WikiMem 记忆库目录结构、CLI 命令、配置项与 5 工具 MCP 契约的完整参考。

---

## 1. 记忆库模型（Vault Model）

所有记忆以纯 Markdown 存放在本地 `~/.wiki-mem/`（可用 `WIKI_MEM_DIR` 或 `--dir` 覆盖）：

```text
~/.wiki-mem/                   # 唯一真相源（纯 Markdown，可用 Obsidian / VS Code / Git 管理）
├── facts/                     # Fact Cards：确定性环境事实（带 triggers 条件路由）
├── wiki/                      # Wiki Pages：跨项目已验证经验（带 invalidate_when 与 verified_at）
├── raw/                       # Raw Sources：用户原始参考资料（对 Agent 只读）
├── index.md                   # 内核自动维护的轻量目录（幂等生成）
├── log.md                     # 只追加变更审计流水（记录来源 Harness 与操作详情）
├── config.json                # 软上限、陈旧阈值与召回模式配置
├── bin/                       # 稳定二进制副本（供 Codex / CodeBuddy Hook 与 MCP 调用）
├── .trash/                    # 软删除回收站（保留 30 天可一键恢复）
└── .cache/                    # 派生缓存（SQLite FTS5、trigger 索引、会话去重状态，随时可删重建）
```

### 明确边界（Non-Goals）
- **不做临时会话交接（Handoff）**：跨端切任务请使用独立 `handoff` Skill，用完即弃，不污染长期记忆库。
- **不做 `UserPromptSubmit` 每轮语义注入**：不在每轮对话强塞相似历史片段。
- **不做云端同步锁定或重型图数据库**：单二进制零运行时依赖，纯本地运行。

---

## 2. 配置项（`~/.wiki-mem/config.json`）

| 字段 | 默认值 | 说明 |
| :--- | :--- | :--- |
| `recallMode` | `"balanced"` | `balanced` 可附主题列表，Codex、Qoder 还会收到一行发现提醒。`strict` 只返回命中的指针。此设置不控制 Antigravity 的插件常驻规则。 |
| `maxTopicHintChars` | `240` | 仅限制主题列表的字符预算，不含行为提醒 |
| `maxFacts` | `20` | Fact Cards 软上限（超出时 `mem_upsert` 与 `lint` 发出告警） |
| `maxWiki` | `60` | Wiki Pages 软上限 |
| `maxLinesPerDoc` | `120` | 单篇文档建议行数上限 |
| `staleDays` | `90` | 距 `verified_at` 超过该天数后，`lint` 提示 `STALE_WIKI` |

---

## 3. CLI 命令参考

所有查询与诊断命令均支持 `--json` 机器可读输出与 `--dir <path>` 覆盖路径。

```bash
wiki-mem [ui|tui|console] [--dir <path>] [--bin <path>]
  # 在交互式 TTY 终端中打开轻量 TUI 控制台（非 TTY 下无参数退回打印帮助，显式 ui/tui/console 返回非零退出码）

wiki-mem status [--dir <path>] [--json]
  # 一览 Vault 容量条、recallMode、FTS5 状态、最近审计日志与各端健康状态

wiki-mem init [--dir <path>] [--with-examples] [--json]
  # 初始化 ~/.wiki-mem/ 目录结构与默认 config.json

wiki-mem index [--dir <path>] [--kind fact|wiki|all] [--rebuild] [--json]
  # 浏览轻量目录；传 --rebuild 可幂等重建 index.md 与 SQLite FTS5 缓存

wiki-mem search <query> [--dir <path>] [--kind fact|wiki|all] [--limit <n>] [--json]
  # 本地 SQLite FTS5 + BM25 中英文混合检索

wiki-mem lint [--dir <path>] [--fix-index] [--json]
  # 体检过期页面、缺失 verified_at / invalidate_when、非法正则、断链、孤立页与疑似重复

wiki-mem install <antigravity|qoder|codex|codebuddy|workbuddy|all> [--bin <path>] [--bundle-only] [--dir <path>] [--json]
  # 安装或导出各端插件与配置（无损合并 + 时间戳备份）

wiki-mem doctor [--dir <path>] [--json]
  # 校验 Vault 与各端（Antigravity / Qoder / Codex / CodeBuddy / WorkBuddy）健康状态

wiki-mem mcp [--source <harness>] [--ui | --no-ui] [--dir <path>]
  # 启动 stdio MCP Server（默认按宿主能力自动协商 MCP Apps Vault UI）

wiki-mem hook --harness <qoder|codex|antigravity|codebuddy|workbuddy> --event <session-start|post-tool-use> [--dir <path>]
  # 供宿主生命周期调用的确定性 Hook 入口（异常一律 fail-open 返回 {}）
```

### 交互式终端控制台（`wiki-mem` / `wiki-mem ui`）

单二进制内置零外部运行时依赖的轻量 TUI 控制台，与各宿主内的 MCP Apps Vault UI 职责分工明确（终端管状态、探活与接入，MCP Apps 管图形化浏览与编辑）：

- **首页仪表盘**：总览 Vault 初始化状态、Facts/Wiki 容量水位、Recall 模式、FTS5 状态、Lint 告警数、最近审计日志以及 5 端四态接入一览。
- **`[h]` 接入 / 修复 Harness**：覆盖 Antigravity / Codex / Qoder / CodeBuddy / WorkBuddy，自动区分「已接入 / 待修复 / 已装未接 / 未检测到」，支持逐端一键接入或修复（展示改动文件、时间戳备份路径与重启/信任提示；CodeBuddy 与 WorkBuddy 互相隔离，未检测到目标端前会二次确认）。
- **`[p]` 真实探活**：实测 Vault & FTS5 读取、MCP `initialize` + `tools/list` 握手（优先走已编译二进制 stdio 子进程）及 `SessionStart` Hook 往返耗时。
- **`[m]` 浏览 / 搜索记忆**：支持 `/` 中英文检索、`p` 终端快览正文、`Enter` 调 `$VISUAL`/`$EDITOR` 或系统默认应用打开，并在保存后自动重建 `index.md` 与 FTS5。
- **`[l]` Lint 与索引维护 / `[t]` 切换 Recall 模式**：原地查看告警、重建索引，或在 `balanced` 与 `strict` 间即时切换。

### 环境变量

- `WIKI_MEM_DIR`：覆盖默认 Vault 路径（默认 `~/.wiki-mem`）。
- `WIKI_MEM_SOURCE`：覆盖 MCP 写入时记录到 `log.md` 的来源标签。

---

## 4. 极薄 MCP 契约（5 个确定性工具）

当前 Agent 依照 [Skill](../shared/skills/wiki-mem/SKILL.md) 提议、核对和维护页面。MCP 不调用后台模型，也不会在用户忽略建议时记录临时内容。工具不替 Agent 判断用户授权。多个页面分别写入，遇到版本冲突先重读再合并。

| 工具 | 职责 | 核心特性 |
| :--- | :--- | :--- |
| `mem_index` | 列出 `facts/` 与 `wiki/` 的精简目录（路径、标题、摘要、标签、失效条件、验证日期与过期标记） | 只读、渐进式披露入口 |
| `mem_search` | 本地 SQLite FTS5 + BM25 检索（含中英文片段高亮及 `invalidate_when` / `verified_at` / `stale` 元数据） | 只读、缓存损坏自动重建、先判再读 |
| `mem_get` | 按需读取单篇 Markdown 原文（支持 `facts/`、`wiki/`、`raw/`、`index.md`、`log.md`） | 只读、返回 `revision` 哈希、严格防路径穿越 |
| `mem_upsert` | 规范化写入/合并页面，自动同步 `index.md`、`log.md` 与 FTS5 | 支持 `expected_revision` 乐观锁、保留未重验的 `verified_at`、附带容量/长度/重复/缩水护栏告警 |
| `mem_delete` | 软删除过期页面至 `.trash/`（30 天可恢复）并同步索引 | 必填 `reason` 记入审计日志 |

### MCP Apps Vault UI

在支持 MCP Apps 的宿主（**Antigravity**、**Qoder Desktop**、**Codex**）中，Server 会额外注册交互式 Vault UI（`ui://wiki-mem/vault.html`），提供可视化浏览、编辑、Lint 体检、审计日志与 `.trash/` 回收站恢复；命令行端（如 Qoder CLI / CodeBuddy CLI）保持 5 工具零膨胀，也可随时用 `wiki-mem mcp --no-ui` 显式关闭。
