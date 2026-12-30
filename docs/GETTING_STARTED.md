# 安装、分发与发布指南（Getting Started）

本文档涵盖 **Windows / macOS / Linux** 的全部安装方式（公开 Release、私有仓库、离线二进制、源码编译）、升级与回滚说明，以及维护者的 GitHub Actions 发版流程。

---

## 1. 预编译 Release 安装（推荐，零运行时依赖）

无需本机安装 Bun 或 Node 24。安装脚本会自动将单二进制放入 `~/.wiki-mem/bin/`、加入用户 `PATH`、初始化 `~/.wiki-mem/` 并配置各端插件/Hook/MCP/Skill。

### Windows（PowerShell）

```powershell
# 公开仓库一行安装（默认配置全部已检测到的 Harness）
irm https://github.com/Triple3h/wiki-mem/releases/latest/download/install.ps1 | iex
```

**按需仅安装指定端**（例如仅装 Antigravity、Codex 与 CodeBuddy / WorkBuddy）：

```powershell
.\scripts\install.ps1 -Target antigravity,codex,codebuddy
```

### macOS / Linux

```bash
# 公开仓库一行安装（自动识别 darwin-arm64 / darwin-x64 / linux-x64）
curl -fsSL https://github.com/Triple3h/wiki-mem/releases/latest/download/install.sh | bash
```

**按需指定端或版本**：

```bash
./scripts/install.sh --version v0.2.1 --target antigravity,codex,codebuddy
```

---

## 2. 私有仓库与离线二进制安装

如果仓库保持 Private，或目标机器处于内网环境，提供三种零折腾方式：

1. **直接传二进制 + 离线安装（最简单，无需配 GitHub 权限）**
   - Windows：把 `wiki-mem-windows-x64.exe` 和 `scripts/install.ps1` 发给同事：
     ```powershell
     .\install.ps1 -LocalBinary .\wiki-mem-windows-x64.exe
     ```
   - macOS / Linux：
     ```bash
     ./scripts/install.sh --local ./wiki-mem-darwin-arm64
     ```
2. **通过 GitHub CLI（`gh`）自动回退**
   - 只要本机已 `gh auth login` 且有仓库权限，直接运行 `.\install.ps1` 或 `./install.sh`，直链失败后会自动回退到 `gh release download`。
3. **通过 Token 环境变量**
   - 设置 `GITHUB_TOKEN`（或 `GH_TOKEN`）后运行脚本，脚本会直接通过 GitHub API 拉取 Release 资产。

---

## 3. 源码编译安装

需本机安装 **Bun 1.4+**（源码亦兼容 **Node 24+** 的 `node:sqlite`）：

```bash
git clone git@github.com:Triple3h/wiki-mem.git
cd wiki-mem

# 安装依赖并编译单二进制（自动内联 Vault UI、SKILL.md 与 logo.svg）
bun install
bun run build

# 初始化 Vault 并安装到本机各端
./dist/wiki-mem install all

# 检查状态与健康度
./dist/wiki-mem status
./dist/wiki-mem doctor
```

### 3.1 检查主动发现

`doctor` 能确认注册和安装文件。要验证提醒实际生效，请在新会话里试一次已经核实的检查方法和一次普通文案修改。前者可在汇报末尾收到保存建议，后者应保持静默。测试时不要在提示里要求保存，避免把显式请求当成主动发现。

- **Codex** 在交互式 CLI 输入 `/hooks`，核对 WikiMem 的 `SessionStart` 和 `PostToolUse` 命令指向已安装的二进制，按需审核并信任。新建或修改的 Hook 在获得信任前会被跳过。[Codex Hook 审核说明](https://developers.openai.com/codex/hooks/)
- **Codex 和 Qoder** 在 `balanced` 模式下通过 `SessionStart` 提供发现提醒。空库也应收到一行说明。`strict` 下未命中时 Hook 返回 `{}`。
- **Antigravity** 可用 `agy plugin list` 检查 WikiMem 插件是否已启用并包含一条规则。规则在插件内独立加载，空库时启动 Hook 返回 `{}` 属于正常行为。

---

## 4. 安全合并与备份保障

修改宿主已有配置前，WikiMem 会自动创建带时间戳的备份文件（`.bak-wiki-mem-YYYYMMDD-HHMMSS`），并采用**幂等、无损合并**策略：

- **Codex**：保留 `~/.codex/hooks.json` 中已有 Hook（如 Orca）与 `~/.codex/config.toml` 中其他 MCP 服务；优先通过 `codex plugin` 注册原生插件 `wiki-mem@wiki-mem-local`，并自动清理旧版独立配置避免重复。
- **CodeBuddy / WorkBuddy Code**：保留 `~/.codebuddy/` 与 `~/.workbuddy/` 中 `mcp.json`（如 `magpie`）和 `settings.json`（如 `SessionEnd` Hook、`enabledPlugins`）的全部已有字段；运行 `wiki-mem install codebuddy` 时若检测到 `~/.workbuddy/` 会自动一并配置。
- **Antigravity**：作为独立插件包部署于 `~/.gemini/config/plugins/wiki-mem/`，不触碰全局配置。
- **Qoder**：通过 `qoder plugins validate` 与 `qoder plugins install` 标准安装；若本机未安装 `qoder` CLI，`wiki-mem install all` 会自动跳过 Qoder 而不影响其他端。

> **提示**：首次安装或升级完成后，重启对应的桌面端 / CLI 即可加载最新 MCP 与 Hook。

---

## 5. 维护者发版流程（GitHub Actions）

仓库已内置 [.github/workflows/release.yml](../.github/workflows/release.yml)：

1. 在 [CHANGELOG.md](../CHANGELOG.md) 中整理新版本条目（如 `## [0.2.1] - YYYY-MM-DD`）。
2. 同步版本号（`package.json`、`src/cli.ts`、`src/installer/common.ts`、`src/mcp/server.ts`）。
3. 提交并推送语义化 Tag：
   ```bash
   git tag v0.2.1
   git push origin v0.2.1
   ```
4. Actions 会自动在 **macOS / Ubuntu / Windows** 三端运行 `bun run typecheck` 与 `bun test`，编译 4 平台单二进制（`darwin-arm64`、`darwin-x64`、`linux-x64`、`windows-x64.exe`），生成 `SHA256SUMS.txt`，并从 `CHANGELOG.md` 提取对应章节发布 GitHub Release（亦支持在 Actions 页面手动 `workflow_dispatch` 触发）。
