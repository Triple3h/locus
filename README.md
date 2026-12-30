<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./shared/assets/readme-hero-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="./shared/assets/readme-hero-light.svg" />
    <img src="./shared/assets/readme-hero-light.svg" width="100%" alt="Locus — The local-first, anti-bloat memory layer for coding agents" />
  </picture>

  <br />

  <p>
    <a href="#why-locus"><strong>01</strong> Philosophy</a>
    &nbsp;&nbsp;·&nbsp;&nbsp;
    <a href="#architecture"><strong>02</strong> Architecture</a>
    &nbsp;&nbsp;·&nbsp;&nbsp;
    <a href="#interface"><strong>03</strong> Interface &amp; TUI</a>
    &nbsp;&nbsp;·&nbsp;&nbsp;
    <a href="#quick-start"><strong>04</strong> Quick Start</a>
    &nbsp;&nbsp;·&nbsp;&nbsp;
    <a href="#supported-harnesses"><strong>05</strong> Harnesses</a>
    &nbsp;&nbsp;·&nbsp;&nbsp;
    <a href="#benchmarks"><strong>06</strong> Benchmarks</a>
    &nbsp;&nbsp;·&nbsp;&nbsp;
    <a href="#documentation"><strong>07</strong> Docs</a>
  </p>
</div>

---

<a id="why-locus"></a>
## `01` Why Locus

> *Locus* — 源自古典记忆术 **Method of Loci** 的「桩位」与几何「精确轨迹」。不囤积噪音，只在正确坐标给出确定性指针。

在多个 Coding Agent 之间切换开发时，传统记忆方案往往滑向两个极端——**Locus 选择做减法**：

| 维度 | 静态堆砌 `AGENTS.md` | 黑盒自动向量记忆 | **Locus** |
| :--- | :--- | :--- | :--- |
| **真相源** | 巨型全局提示词 | 私有数据库 / 云端黑盒 | **本地纯 Markdown（`~/.locus/`）** |
| **唤醒方式** | 每轮全量硬塞 | 每轮模糊语义猜测 | **`<20ms` 确定性 Hook（文件 / 依赖 / 报错）** |
| **写入纪律** | 越堆越长 | 自动总结、临时方案固化 | **克制策展 + `invalidate_when` + `lint` 防腐** |
| **多端共享** | 各端手动同步 | 单平台绑定 | **单二进制一份 Vault，跨 5 端实时共享** |

### The Three Laws · 记忆三律

<table>
  <tr>
    <td width="33.3%" valign="top">
      <strong>I. Plain Text as Truth</strong><br />
      <sub>文本即唯一真相源</sub>
      <br /><br />
      所有记忆以纯 Markdown 存于 <code>~/.locus/</code>，Obsidian、VS Code 与 Git 直接读写；SQLite FTS5 仅作随时可重建的派生索引缓存。
    </td>
    <td width="33.3%" valign="top">
      <strong>II. Deterministic Recall</strong><br />
      <sub>按需召回、零正文噪音</sub>
      <br /><br />
      Hook 只输出 1 行匹配指针（文件 / 依赖 / 报错正则），绝不硬塞正文。<code>balanced</code> 可附一行主题意识，<code>strict</code> 未命中彻底 0 Token 静默。
    </td>
    <td width="33.3%" valign="top">
      <strong>III. Curated, Not Hoarded</strong><br />
      <sub>克制写入、永不腐烂</sub>
      <br /><br />
      仅经用户同意后写入高信噪比 <strong>Fact Cards</strong> 与 <strong>Wiki Pages</strong>，配合 <code>expected_revision</code> 乐观锁、<code>verified_at</code>、容量护栏与 30 天 <code>.trash/</code> 回收站。
    </td>
  </tr>
</table>

<sub>详见 <a href="./shared/skills/locus/SKILL.md">共用 Skill 维护规范</a> 与 <a href="./docs/PRODUCT_LANGUAGE.md">Swiss Archival 产品语言规范</a>。</sub>

---

<a id="architecture"></a>
## `02` Architecture

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./shared/assets/architecture-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="./shared/assets/architecture.svg" />
    <img src="./shared/assets/architecture.svg" width="100%" alt="Locus Architecture" />
  </picture>
</p>

```text
~/.locus/
├── facts/      # 环境事实卡（100% 确定性配置 + files/deps/errorPatterns triggers）
├── wiki/       # 跨项目经验页（附证据、适用范围与 invalidate_when 失效条件）
├── raw/        # 只读原始资料（仅用户维护，Agent 不可写）
├── index.md    # 内核自动同步的轻量目录表
├── log.md      # 只追加的跨端变更审计流水
├── .trash/     # 30 天软删除回收站（支持冲突检测与一键还原）
└── .cache/     # 可随时删除重建的 SQLite FTS5 BM25 索引与会话去重缓存
```

---

<a id="interface"></a>
## `03` Vault UI &amp; Terminal Console

一套 **Swiss Archival（暖纸 × 炭墨 × 朱砂信号色 × 1px 精密网格）** 视觉语言贯穿原生 MCP App 侧边栏与交互式终端控制台：

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./shared/assets/showcase-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="./shared/assets/showcase-light.svg" />
    <img src="./shared/assets/showcase-light.svg" width="100%" alt="Locus Vault MCP App UI and Interactive Terminal Console" />
  </picture>
</p>

- **Vault MCP App UI**：在 Antigravity、Codex、Qoder 侧边栏原生打开，支持目录筛选、FTS5 检索、在线编辑、Lint 体检、审计日志时间线与回收站恢复，自动跟随宿主明暗主题。
- **交互式 TUI 控制台**：终端直接运行 `locus`（或 `locus ui` / `tui` / `console`），一眼查看 Vault 水位与 5 端四态接入状态，支持一键接入/修复、Live Probe 实测探活、编辑器直开与 `recallMode` 切换。
- **脚本友好的 CLI**：所有非交互命令（`status` / `init` / `index` / `search` / `lint` / `install` / `doctor` / `mcp` / `hook`）均支持 `--json` 输出；完整契约见 [CLI &amp; MCP Reference →](./docs/CLI_AND_MCP.md)。

---

<a id="quick-start"></a>
## `04` Quick Start

预编译单二进制，**零运行时依赖（无需 Bun 或 Node 24）**，自动配置 `PATH` 并无损合并本机 Agent 配置（修改前自动创建时间戳备份）。

**macOS / Linux**
```bash
curl -fsSL https://github.com/Triple3h/locus/releases/latest/download/install.sh | bash
```

**Windows (PowerShell)**
```powershell
irm https://github.com/Triple3h/locus/releases/latest/download/install.ps1 | iex
```

<details>
<summary><strong>私有仓库 / 离线二进制 / 源码编译安装</strong></summary>

<br />

**离线二进制（macOS / Linux）**
```bash
./scripts/install.sh --local ./locus-darwin-arm64
```

**离线二进制（Windows）**
```powershell
.\scripts\install.ps1 -LocalBinary .\locus-windows-x64.exe -Target antigravity,codex,codebuddy
```

**源码编译（需 Bun 1.4+）**
```bash
bun install && bun run build && ./dist/locus install all
```

更多选项（`gh` 自动认证、指定版本、回滚与 GitHub Actions 自动发版）见 [安装、分发与发布指南 →](./docs/GETTING_STARTED.md)

</details>

---

<a id="supported-harnesses"></a>
## `05` Supported Harnesses

| Harness | 平台 | Hooks | Thin MCP (5 Tools) | Shared Skill | Vault UI |
| :--- | :--- | :---: | :---: | :---: | :---: |
| **Antigravity** | macOS / Windows / Linux | `SessionStart` | `✓` | `✓` | `✓` |
| **Codex** (Desktop / CLI) | macOS / Windows / Linux | `SessionStart` + `PostToolUse` | `✓` | `✓` | `✓` |
| **CodeBuddy / WorkBuddy Code** | macOS / Windows / Linux | `SessionStart` + `PostToolUse` | `✓` | `✓` | Auto |
| **Qoder** (CLI / Desktop) | macOS / Windows / Linux | `SessionStart` + `PostToolUse` + `PostToolUseFailure` | `✓` | `✓` | `✓` |

> 各端原生插件目录、Hook JSON 协议与幂等无损合并规范详见 [多端插件适配规范 →](./docs/HARNESS_ADAPTERS.md)

---

<a id="benchmarks"></a>
## `06` Benchmarks

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./shared/assets/benchmarks-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="./shared/assets/benchmarks-light.svg" />
    <img src="./shared/assets/benchmarks-light.svg" width="100%" alt="Locus Benchmarks — Startup Token Reduction and LoCoMo Evidence Retrieval" />
  </picture>
</p>

<details>
<summary><strong>查看完整评测数据表（LoCoMo 1,527 题 &amp; Coding Hook 26 场景）</strong></summary>

<br />

#### Coding Agent 记忆唤醒（26 个合成 Codex Hook 场景）
精确率 **95.45%**，召回率 **91.30%**（10 个无需提示场景中有 1 个误触发）。18 次会话启动提示 Token 对比（Qwen 分词器，不含后续工具读取）：

| 18 次会话启动 | 提示 Token 总量 | 相对全文注入减少 |
| :--- | ---: | ---: |
| 全文注入（14 篇 Markdown） | 17,586 | — |
| **Locus · balanced** | **3,294** | **-81.27%** |
| **Locus · strict** | **449** | **-97.45%** |

#### LoCoMo 证据检索（10 段长对话 / 1,527 题 · 全程零 LLM）
前 5 条结果覆盖至少一条证据 **832 道（54.49%）**，找齐全部证据 **688 道（45.06%）**；多跳题完整证据命中率为 **3.96%**（11/278）。

| 检索方式 | Hit@1 | Hit@5 | Hit@10 | Recall@5 |
| :--- | ---: | ---: | ---: | ---: |
| **Locus · SQLite FTS5 / BM25** | **31.76%** | **54.49%** | **62.74%** | **49.04%** |
| 词汇重合度 · Jaccard | 13.69% | 27.18% | 34.25% | 24.33% |
| 最近发言 | 0.07% | 0.26% | 1.11% | 0.18% |

<sub>[分题型成绩](./docs/BENCHMARKS.md#结果) · [Hook 评测与误触发案例](./docs/BENCHMARKS.md#coding-agent-记忆唤醒) · [LoCoMo 问答模型与复跑方法](./docs/BENCHMARKS.md#locomo-问答评测)</sub>

</details>

---

<a id="documentation"></a>
## `07` Documentation

| 编号 | 文档 | 内容 |
| :---: | :--- | :--- |
| `01` | [Getting Started](./docs/GETTING_STARTED.md) | 跨平台安装、私有仓库 / 离线二进制分发、备份保障与自动发版流程 |
| `02` | [CLI &amp; MCP Reference](./docs/CLI_AND_MCP.md) | Vault 目录模型、`config.json`、完整 CLI 参数与 5 工具 MCP 契约 |
| `03` | [Harness Adapters](./docs/HARNESS_ADAPTERS.md) | Antigravity / Codex / CodeBuddy &amp; WorkBuddy / Qoder 协议与插件规范 |
| `04` | [Architecture](./docs/ARCHITECTURE.md) | 理论依据、存储引擎、FTS5 检索、确定性 Hook 与防臃肿护栏设计 |
| `05` | [Product Language](./docs/PRODUCT_LANGUAGE.md) | 品牌定位、Swiss Archival 视觉体系、领域词汇与全端微文案规范 |
| `06` | [Benchmarks](./docs/BENCHMARKS.md) | LoCoMo 零大模型检索与 Coding Agent 唤醒评测方法及完整成绩 |
| `07` | [Roadmap](./docs/ROADMAP.md) | Phase 0 → Phase 4 演进路线图 |
| `08` | [Changelog](./CHANGELOG.md) | 版本变更记录（自动同步至 GitHub Release） |
