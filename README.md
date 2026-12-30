<div align="center">
  <br />
  <img src="./shared/assets/logo.svg" width="84" height="84" alt="WikiMem Logo" />
  <h1>WikiMem</h1>
  <p>
    <strong>面向多端 Coding Agent 的本地 Markdown 记忆层——克制写入、零噪音唤醒、永不腐烂。</strong><br />
    <sub>The local-first, anti-bloat memory layer for coding agents.</sub>
  </p>
  <p>
    <a href="#quick-start">Quick Start</a>
    &nbsp;&nbsp;·&nbsp;&nbsp;
    <a href="#supported-harnesses">Harnesses</a>
    &nbsp;&nbsp;·&nbsp;&nbsp;
    <a href="./docs/GETTING_STARTED.md">Install &amp; Release</a>
    &nbsp;&nbsp;·&nbsp;&nbsp;
    <a href="./docs/CLI_AND_MCP.md">CLI &amp; MCP</a>
    &nbsp;&nbsp;·&nbsp;&nbsp;
    <a href="./CHANGELOG.md">Changelog</a>
  </p>
  <p>
    <code>v0.2.1</code> &nbsp;·&nbsp; <code>macOS / Windows / Linux</code> &nbsp;·&nbsp; <code>Single Binary</code> &nbsp;·&nbsp; <code>&lt;20ms Hooks</code> &nbsp;·&nbsp; <code>Zero Cloud</code>
  </p>
  <br />
</div>

<p align="center">
  <img src="./shared/assets/architecture.svg" width="100%" alt="WikiMem Architecture" />
</p>

<br />

## Why WikiMem

在多个 Coding Agent 之间切换开发时，传统记忆方案往往走向两个极端——WikiMem 选择做减法：

| | 静态堆砌 `AGENTS.md` | 黑盒自动向量记忆 | **WikiMem** |
| :--- | :--- | :--- | :--- |
| **真相源** | 巨型全局提示词 | 私有数据库 / 云端黑盒 | **本地纯 Markdown（`~/.wiki-mem/`）** |
| **唤醒方式** | 每轮全量硬塞 | 每轮语义模糊召回 | **`<20ms` 确定性 Hook（文件 / 依赖 / 报错）** |
| **写入纪律** | 越堆越长 | 自动总结、临时方案固化 | **克制策展 + `invalidate_when` + `lint` 防腐** |
| **多端共享** | 各端手动同步 | 单平台绑定 | **单二进制一份 Vault，跨端实时共享** |

- **文本即真相（Plain Text as Truth）**：所有记忆以纯 Markdown 存于 `~/.wiki-mem/`，Obsidian / VS Code / Git 直接读写；SQLite FTS5 仅作随时可重建的派生缓存。
- **按需召回**。Hook 只提示匹配的文件、依赖或报错，`balanced` 还可附一行主题。Codex、Qoder 在该模式下会收到一句主动发现提醒，即使记忆库为空。`strict` 关闭这两项额外提示。Antigravity 通过独立的插件规则提供提醒。
- **主动维护**。第一次验证了可复用的检查步骤、确认稳定环境设置，或发现旧页有误或缺少必要关联时，Agent 可在汇报末尾提议一次。你同意后才查重、合并并写入。忽略建议不会留下草稿。详见[共用 Skill](shared/skills/wiki-mem/SKILL.md)。
- **策展而非囤积（Curated, Not Hoarded）**：仅收录确定性 **Fact Cards** 与经验证的可复用 **Wiki Pages**，通过 `expected_revision` 乐观锁、`verified_at` 过期追踪、软上限护栏与 30 天 `.trash/` 回收站防臃肿。

---

## Quick Start

预编译单二进制，**无需安装 Bun 或 Node 24**，自动加入 `PATH` 并无损配置本机 Agent（修改前自动创建时间戳备份）。

**Windows (PowerShell)**
```powershell
irm https://github.com/Triple3h/wiki-mem/releases/latest/download/install.ps1 | iex
```

**macOS / Linux**
```bash
curl -fsSL https://github.com/Triple3h/wiki-mem/releases/latest/download/install.sh | bash
```

<details>
<summary><strong>私有仓库 / 离线二进制 / 源码编译安装</strong></summary>

<br />

**离线二进制（Windows）**
```powershell
.\scripts\install.ps1 -LocalBinary .\wiki-mem-windows-x64.exe -Target antigravity,codex,codebuddy
```

**离线二进制（macOS / Linux）**
```bash
./scripts/install.sh --local ./wiki-mem-darwin-arm64
```

**源码编译（需 Bun 1.4+）**
```bash
bun install && bun run build && ./dist/wiki-mem install all
```

更多选项（`gh` 自动认证、指定版本、回滚与 GitHub Actions 发版）见 [安装、分发与发布指南 →](./docs/GETTING_STARTED.md)

</details>

---

## Supported Harnesses

| Harness | 平台 | Hooks | Thin MCP (5 Tools) | Shared Skill | Vault UI |
| :--- | :--- | :---: | :---: | :---: | :---: |
| **Antigravity** | macOS / Windows / Linux | `SessionStart` | `✓` | `✓` | `✓` |
| **Codex** (Desktop / CLI) | macOS / Windows / Linux | `SessionStart` + `PostToolUse` | `✓` | `✓` | `✓` |
| **CodeBuddy / WorkBuddy Code** | macOS / Windows / Linux | `SessionStart` + `PostToolUse` | `✓` | `✓` | Auto |
| **Qoder** (CLI / Desktop) | macOS / Windows / Linux | `SessionStart` + `PostToolUse` | `✓` | `✓` | `✓` |

> 各端原生插件目录、Hook JSON 协议与无损合并策略详见 [多端插件适配规范 →](./docs/HARNESS_ADAPTERS.md)

---

## At a Glance

在终端中直接运行 `wiki-mem`（或 `wiki-mem ui` / `tui` / `console`）即可打开轻量交互式控制台：一眼查看 Vault 水位、5 端四态接入状态（已接入 / 待修复 / 已装未接 / 未检测到），一键接入或修复任意内置 Harness、运行 MCP/Hook/FTS5 真实探活、搜索并调默认编辑器打开记忆、执行 Lint 与切换 `recallMode`。

非交互查看与脚本集成可继续使用 `wiki-mem status`：

```text
$ wiki-mem status
WikiMem v0.2.1 — Local-First Agent Memory
Vault      ~/.wiki-mem ✓
Facts      [####........] 6/20
Wiki       [###.........] 14/60  (Raw: 2)
Recall     balanced (maxTopicHintChars=240) · FTS5 ✓ ready · Lint issues: 0
Harnesses  antigravity ✓   codex ✓   codebuddy ✓   workbuddy ✓   qoder ✓
```

所有 CLI 查询与维护命令（`status` / `init` / `index` / `search` / `lint` / `install` / `doctor` / `mcp` / `hook`）均保持非交互并支持 `--json` 输出；完整命令参数、`config.json` 与 5 工具 MCP 契约见 [CLI 与 MCP 参考 →](./docs/CLI_AND_MCP.md)。

---

## Documentation

| 文档 | 内容 |
| :--- | :--- |
| [Getting Started](./docs/GETTING_STARTED.md) | 跨平台安装、私有仓库 / 离线二进制分发、备份保障与自动发版流程 |
| [CLI &amp; MCP Reference](./docs/CLI_AND_MCP.md) | Vault 目录模型、`config.json`、完整 CLI 参数与 5 工具 MCP 契约 |
| [Harness Adapters](./docs/HARNESS_ADAPTERS.md) | Antigravity / Codex / CodeBuddy &amp; WorkBuddy / Qoder 协议与插件规范 |
| [Architecture](./docs/ARCHITECTURE.md) | 理论依据、存储引擎、FTS5 检索、确定性 Hook 与防臃肿护栏设计 |
| [Product Language](./docs/PRODUCT_LANGUAGE.md) | 品牌定位、Swiss 视觉体系、领域词汇与全端微文案规范 |
| [Roadmap](./docs/ROADMAP.md) | Phase 0 → Phase 4 演进路线图 |
| [Changelog](./CHANGELOG.md) | 版本变更记录（自动同步至 GitHub Release） |
