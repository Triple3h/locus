# Changelog

本项目遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/) 规范与 [语义化版本（SemVer）](https://semver.org/lang/zh-CN/)。

## [Unreleased]

### Changed
- **品牌升级为 Locus 与 Swiss Archival 设计语言**：项目更名为 **Locus**（CLI `locus`、默认记忆库 `~/.locus/`、环境变量 `LOCUS_DIR` / `LOCUS_SOURCE`、MCP UI `ui://locus/vault.html`、Hook 前缀 `[locus]`）；全端视觉升级为 **Swiss Archival（暖纸 × 炭墨 × 朱砂信号色 × 1px 精密边框）**，同步重绘几何 `L` 坐标 Logo、Qoder 双色图标、架构图、Vault Web UI 与终端 TUI。

### Added
- **交互式终端控制台（TUI）**：TTY 下直接运行 `locus`（或 `locus ui|tui|console`）进入交互式控制台（非 TTY 下安全退出不挂起）。
- **4 态宿主检测与 Live Probe**：新增 `inspectHarnesses`（`not_detected` / `available` / `partial` / `connected`）覆盖五端状态检测，并新增 `runLiveProbe` 实测 Vault & FTS5、MCP 握手与 `SessionStart` Hook 往返。
- **`post-tool-use-failure` Hook 事件**：CLI `locus hook --event` 与 Hook 内核新增 `post-tool-use-failure`，与 `post-tool-use` 共享错误匹配及会话级去重。

### Fixed
- **Qoder 失败命令触发与工作区识别**：插件 `hooks/hooks.json` 新增注册 `PostToolUseFailure` 并严格返回 `hookEventName: "PostToolUseFailure"`，修复非零退出命令不触发错误提示的问题；`SessionStart` 兼容 `workspace_dirs`，`PostToolUse` 兼容错误态字符串 `tool_response`。
- **Codex `0.180.0` `PostToolUse` 与工作区识别**：兼容 `workspace_cwd` / `workspace_roots`、`code_mode` `exec` 包装输出，以及已知 shell 工具（`Bash`/`shell` 等）在无显式成功标志（`exit_code: 0` / `is_error: false` / `status: "success"`）时的裸字符串 `tool_response`。
- **Antigravity Hook 静默边界**：非 `session-start` 事件（含新增 `post-tool-use-failure`）统一保持静默返回 `{}`。
- **MCP stdio `EPIPE` 退出保护**：`startStdio()` 监听 `process.stdout` 的 `EPIPE` 错误并优雅退出，避免宿主提前关闭管道时输出未捕获异常堆栈。

## [0.2.1] - 2026-12-30

### Added
- **检索与索引新鲜度元数据**：FTS5 缓存升级至 Schema v2，`wiki-mem search`、MCP `mem_search` 与 `mem_index` 新增返回 `invalidate_when`、`verified_at`、`updated_at` 及 `stale` 标记，便于在调用 `mem_get` 前判断知识是否适用或已过期。
- **跨端主动发现提醒**：Antigravity 插件新增 `rules/AGENTS.md` 发现规则（同步纳入 `doctor` 检查），Codex 与 Qoder 在 `balanced` 模式下通过 `SessionStart` Hook 输出简短主动发现提醒，空库亦可触发。

### Changed
- **共用 Skill 维护指引升级**：支持首次验证后主动提议、按版本修订、跨页关联与重构；维持五个基础 MCP 工具不变，仍需用户要求或授权后才写入。

### Fixed
- **Qoder 侧边栏入口图标**：`mem_vault` 在 Qoder 下改用 `40x40` 透明单色 PNG 图标（`image/png`、`light`/`dark` 双主题，内置于单二进制），解决 SVG Data URI 回退为默认拼图图标并与原生线框风格不一致的问题。
- **Codex 侧边栏全局入口**：为 Codex 的 `mem_vault` 补充 `"openai/ui": { entrypoints: [{ type: "global" }] }` 及 `resources/read` 显示模式元数据（`inline` / `fullscreen`，默认 `fullscreen`）。

## [0.2.0] - 2026-12-29

### Added
- **CodeBuddy / WorkBuddy Code 适配**：新增 `codebuddy` / `workbuddy` Hook 协议适配器与安装器，支持对 `~/.codebuddy/` 与 `~/.workbuddy/` 的 `mcp.json`、`settings.json`（`SessionStart` + `PostToolUse`）进行幂等无损合并与时间戳备份，写入共享 `SKILL.md`，并支持 `--bundle-only` 导出 `.codebuddy-plugin/` 便携包。
- **Windows 全端支持与自动发版链路**：
  - 新增 `.github/workflows/release.yml`：推送 `v*` Tag（或手动触发）自动在 macOS / Linux / Windows 三端运行测试，编译 4 平台单二进制（`darwin-arm64`、`darwin-x64`、`linux-x64`、`windows-x64.exe`）并发布 GitHub Release（附带 `SHA256SUMS.txt` 与安装脚本）。
  - 新增跨平台安装脚本 `scripts/install.ps1`（Windows PowerShell）与 `scripts/install.sh`（macOS / Linux），兼容公开仓库一键安装、私有仓库（`gh` CLI / `GITHUB_TOKEN`）以及本地二进制离线安装。
- **原生 MCP App Vault UI**：为 Antigravity、Qoder Desktop 与 Codex 提供交互式本地记忆库面板，支持目录浏览、FTS5 检索、在线编辑、Lint 体检、审计日志查看以及 `.trash/` 回收站恢复与清理。
- **主动发现与安全写入纪律**：
  - `mem_get` 返回文档内容哈希 `revision`，`mem_upsert` 支持 `expected_revision` 乐观并发校验与大面积内容缩水告警。
  - 区分 `verified_at` 与 `updated_at`，纯排版或措辞编辑默认保留原验证日期，避免掩盖过期知识。
  - 更新 `SKILL.md` 与 MCP 指令，引入四门控低噪音主动发现（Proactive Discovery）规范。
- **Codex 原生插件注册**：自动生成 `~/.wiki-mem/codex-marketplace/` 并通过 `codex plugin` 注册 `wiki-mem@wiki-mem-local`，同时清理旧版独立 MCP/Skill 防止重复加载。
- **更强的召回触发与平衡模式**：支持 `wiki/` 页面的 `triggers.deps` 依赖包匹配、Depth-2 Monorepo 扫描，以及 `recallMode: "balanced"` 1 行极简主题索引（可切回 `"strict"` 彻底 0-Token 静默）。

### Changed
- **离线单二进制资产内联**：`scripts/build-ui.ts` 在构建阶段自动将 `shared/skills/wiki-mem/SKILL.md` 与 `shared/assets/logo.svg` 内联至 `src/installer/assets.generated.ts`，确保脱离源码目录运行 Release 二进制时始终安装最新版 Skill 与图标。
- **Windows 路径与 `.exe` 适配**：Antigravity、Codex、Qoder、CodeBuddy 安装器与 `doctor` 全面适配 `wiki-mem.exe`、Windows 命令参数引号及直连启动方式（Antigravity 在 Windows 下不再依赖 `/usr/bin/env`）。
- **`install all` 容错与目录整洁**：未安装 `qoder` CLI 的机器执行 `wiki-mem install all` 时会友好跳过 Qoder 而不中断其他端；常规安装不再在当前工作目录生成 `./dist/plugins/`，Qoder 临时包默认落至 `~/.wiki-mem/bundles/qoder`。

### Fixed
- 修复 Codex Hook 幂等检测正则在 Windows `wiki-mem.exe` 路径下漏匹配的问题。
- 修复 `wiki-mem lint` 在存在 `updated_at` 但缺失 `verified_at` 时未报 `MISSING_VERIFIED_DATE` 的问题，并补充孤立页检测（`ORPHAN_WIKI`）。

## [0.1.0] - 2026-12-29

### Added
- **本地 Markdown Vault 核心引擎**：落地 `~/.wiki-mem/`（`facts/`、`wiki/`、`raw/`、`index.md`、`log.md`、`config.json`、`.trash/`、`.cache/`），支持 Frontmatter 无损往返解析、路径穿越与软链逃逸防护、以及 30 天回收站软删除。
- **SQLite FTS5 + BM25 检索引擎与护栏**：支持中英文混合全文检索、派生缓存损坏自动重建、容量/长度/重复护栏告警与 `wiki-mem lint` 体检。
- **`<20ms` 确定性检测与多端 Hook**：实现文件、通配符与报错正则匹配及会话级去重；首批适配 Antigravity、Qoder、Codex。
- **5 工具极薄 MCP Server 与完整 CLI**：提供 `mem_index`、`mem_search`、`mem_get`、`mem_upsert`、`mem_delete` 以及 `status`、`init`、`index`、`search`、`lint`、`install`、`doctor`、`mcp`、`hook` 命令。
- **产品语言与文档体系**：确立 WikiMem 品牌视觉（SVG Logo）、终端状态面板及架构/适配/路线图文档。

### Fixed
- Antigravity 插件 `mcp_config.json` 改为通过 `/usr/bin/env` 调用 `${PLUGIN_ROOT}/bin/wiki-mem`，解决宿主不在 `command` 字段展开变量的问题。
