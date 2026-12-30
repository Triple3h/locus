# 多端插件适配规范（HARNESS_ADAPTERS）

本文档固化 Batch 1 三个主力 Harness 的原生插件结构、Hook 协议差异与安装方式。所有路径与字段均已对照本机已安装版本核验。

---

## 1. 多端插件与 Hook 能力对照

| 维度 | Qoder（CLI + Desktop） | Codex（Desktop / CLI） | Antigravity（Desktop） | CodeBuddy / WorkBuddy Code |
| :--- | :--- | :--- | :--- | :--- |
| **插件清单路径** | `.qoder-plugin/plugin.json` | `.codex-plugin/plugin.json` | 根目录 `plugin.json`（严格顶层字段白名单） | `.codebuddy-plugin/plugin.json`（`--bundle-only`） |
| **本地安装位置** | `qoder plugins install <dir>`（缓存于 `~/.qoder/plugins/`） | `~/.wiki-mem/codex-marketplace/` + `codex plugin add wiki-mem@wiki-mem-local` + `~/.codex/hooks.json` | `~/.gemini/config/plugins/wiki-mem/` | `~/.codebuddy/`（若检测到 `~/.workbuddy/` 亦自动同步安装） |
| **MCP 配置文件** | `.mcp.json` | 插件内 `.mcp.json`（或降级 `config.toml`） | `mcp_config.json`（POSIX 用 `/usr/bin/env`，Windows 用直连 `.exe` 路径） | `~/.codebuddy/mcp.json` / `~/.workbuddy/mcp.json`（无损合并 `mcpServers["wiki-mem"]`） |
| **Hook 配置文件** | `hooks/hooks.json` | `~/.codex/hooks.json`（无损合并） | `hooks.json`（插件内置，自动与全局合并） | `~/.codebuddy/settings.json` / `~/.workbuddy/settings.json`（无损合并 `hooks`） |
| **Skill 目录** | `skills/wiki-mem/SKILL.md` | `skills/wiki-mem/SKILL.md` | `skills/wiki-mem/SKILL.md` | `~/.codebuddy/skills/wiki-mem/SKILL.md`（及 `~/.workbuddy/skills/wiki-mem/SKILL.md`） |
| **插件根目录环境变量** | `${QODER_PLUGIN_ROOT}` | 稳定路径 `~/.wiki-mem/bin/wiki-mem[.exe]` | `PLUGIN_ROOT` / `PLUGIN_DATA`（Hook CWD 即插件根目录） | `${CODEBUDDY_PLUGIN_ROOT}`（直装使用 `~/.wiki-mem/bin/wiki-mem[.exe]`） |
| **接入事件** | `SessionStart`、`PostToolUse` | `SessionStart`、`PostToolUse` | `SessionStart`（`PostToolUse` 静默） | `SessionStart`、`PostToolUse` |
| **原生可视化入口（MCP Apps）** | Qoder Desktop 自动协商 `io.modelcontextprotocol/ui` → `qoder/ui` | 默认启用 MCP App UI（可用 `--no-ui` 关闭） | `com.google.antigravity/ui`（左侧栏 `global` + 辅助栏 `aux_pane`） | 按 MCP `initialize` 能力自动协商（默认 5 工具零膨胀） |

---

## 2. Qoder（CLI + Desktop）适配规范

Qoder CLI 与桌面端共用 `~/.qoder/` 插件体系，支持通过标准插件包一次性安装 Skill、MCP 与 Hooks。

### 插件目录结构
```text
dist/plugins/qoder/
├── .qoder-plugin/
│   └── plugin.json
├── .mcp.json
├── hooks/
│   └── hooks.json
├── bin/
│   └── wiki-mem               # 可执行二进制或启动脚本
└── skills/
    └── wiki-mem/
        └── SKILL.md
```

### `hooks/hooks.json` 规范（已核验本机 `qoder-memory` 插件格式）
```json
{
  "hooks": {
    "SessionStart": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "${QODER_PLUGIN_ROOT}/bin/wiki-mem",
            "args": ["hook", "--harness", "qoder", "--event", "session-start"],
            "name": "wiki-mem-session-start",
            "timeout": 3
          }
        ]
      }
    ],
    "PostToolUse": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "${QODER_PLUGIN_ROOT}/bin/wiki-mem",
            "args": ["hook", "--harness", "qoder", "--event", "post-tool-use"],
            "name": "wiki-mem-post-tool-use",
            "timeout": 3
          }
        ]
      }
    ]
  }
}
```

### `.mcp.json` 规范
```json
{
  "mcpServers": {
    "wiki-mem": {
      "command": "${QODER_PLUGIN_ROOT}/bin/wiki-mem",
      "args": ["mcp"]
    }
  }
}
```

---

## 3. Codex（Desktop）适配规范

Codex Desktop 支持 `.codex-plugin/plugin.json` 插件包；同时本机已启用 `~/.codex/hooks.json`（当前存在其他工具如 Orca 的 Hook 项），因此 **Hook 安装必须采用幂等、无损合并策略**（按唯一标记识别并更新 `wiki-mem` 条目，严禁覆盖用户已有 Hook）。

### 插件目录结构
```text
dist/plugins/codex/
├── .codex-plugin/
│   └── plugin.json
├── mcp.json
└── skills/
    └── wiki-mem/
        └── SKILL.md
```

### `.codex-plugin/plugin.json` 规范（已核验本机 Codex 插件格式）
```json
{
  "name": "wiki-mem",
  "version": "0.1.0",
  "description": "Lean cross-harness agent memory backed by local Markdown wiki and deterministic facts.",
  "skills": "./skills/",
  "interface": {
    "displayName": "Wiki Memory",
    "shortDescription": "Local-first Markdown wiki & deterministic environment facts",
    "category": "Productivity"
  }
}
```

### `~/.codex/hooks.json` 合并项规范（已核验本机结构）
在 `hooks.SessionStart` 与 `hooks.PostToolUse` 数组中追加独立 handler 组，并自动创建 `.bak` 备份：
```json
{
  "hooks": [
    {
      "type": "command",
      "command": "wiki-mem hook --harness codex --event session-start",
      "timeout": 3,
      "statusMessage": "wiki-mem: checking workspace facts"
    }
  ]
}
```
> **注意**：Codex Desktop 对本地非托管 Hook 首次运行可能需要用户在 UI 中确认信任。

---

## 4. Antigravity（Desktop）适配规范

Antigravity 原生支持完整插件包（`plugin.json` + `mcp_config.json` + `hooks.json` + `skills/`），部署在 `~/.gemini/config/plugins/wiki-mem/`，无需手改 `~/.gemini/config/config.json`。

插件内的 `rules/AGENTS.md` 在空库时也提醒 Agent 留意已验证的可复用做法。该规则独立于 `recallMode`。Antigravity 的启动 Hook 只负责召回，避免重复提醒。Codex 和 Qoder 改由 `balanced` 模式的 `SessionStart` 提供同一条提醒。

### 插件目录结构
```text
dist/plugins/antigravity/       # 部署至 ~/.gemini/config/plugins/wiki-mem/
├── plugin.json
├── mcp_config.json
├── rules/AGENTS.md
├── hooks.json
├── bin/
│   └── wiki-mem
└── skills/
    └── wiki-mem/
        └── SKILL.md
```

### `plugin.json` 规范（严格遵循允许的顶层字段）
```json
{
  "name": "wiki-mem",
  "displayName": "Wiki Memory",
  "version": "0.1.0",
  "description": "Lean cross-harness Markdown wiki and deterministic workspace fact routing.",
  "suggestedPrompts": [
    "查看当前 wiki-mem 中已记录的环境配置与经验目录",
    "将刚才排查出的配置或暗坑整理并录入 wiki-mem",
    "对我的 wiki-mem 知识库执行一次 Lint 体检，找出过时或重复条目"
  ]
}
```

### `hooks.json` 规范（已核验 `agy-customizations/docs/hooks.md`）
注意 Antigravity 的 `hooks.json` 顶层键为**具名 Hook 名称**，且 `SessionStart` 为扁平数组、`PostToolUse` 为带 `matcher` 的分组数组：
```json
{
  "wiki-mem-facts": {
    "SessionStart": [
      {
        "type": "command",
        "command": "./bin/wiki-mem hook --harness antigravity --event session-start",
        "timeout": 5
      }
    ],
    "PostToolUse": [
      {
        "matcher": "run_command",
        "hooks": [
          {
            "type": "command",
            "command": "./bin/wiki-mem hook --harness antigravity --event post-tool-use",
            "timeout": 5
          }
        ]
      }
    ]
  }
}
```

### Antigravity Hook 输入/输出契约（严格 protojson camelCase）
- **stdin 关键字段**：`conversationId`、`cwd`、`workspacePaths`、`hookEventName`；`PostToolUse` 额外包含 `toolCall`、`error`。
- **`SessionStart` stdout**（仅命中条件时返回，未命中输出 `{}`）：
  ```json
  {
    "injectSteps": [
      {
        "systemMessage": {
          "systemMessage": "[wiki-mem] Detected Java/Maven workspace. Internal Maven config: facts/maven.md (read via mem_get when needed)."
        }
      }
    ]
  }
  ```
- **`PostToolUse` stdout**：Antigravity `PostToolUse` 仅支持 `overwriteResult`（覆盖整个工具输出），为避免破坏原始报错上下文，**Antigravity 阶段 1 仅在 `SessionStart` 做条件注入**，`PostToolUse` 仅做静默诊断日志或不启用，待验证交互体验后再决定是否引入。

---

## 5. CodeBuddy / WorkBuddy Code 适配规范

CodeBuddy Code（CLI / IDE / Desktop，配置目录 `~/.codebuddy/`）与 WorkBuddy Code（Desktop，配置目录 `~/.workbuddy/`）共享同一套 JSON 配置与 Hook 协议（已对照本机已安装版本核验）：

- **MCP 配置**：在 `~/.codebuddy/mcp.json`（及存在时的 `~/.workbuddy/mcp.json`）中幂等、无损合并 `mcpServers["wiki-mem"]`（保留 `magpie` 等已有服务并生成 `.bak-wiki-mem-*` 备份）：
  ```json
  {
    "mcpServers": {
      "wiki-mem": {
        "type": "stdio",
        "command": "<~/.wiki-mem/bin/wiki-mem 或 wiki-mem.exe>",
        "args": ["mcp", "--source", "codebuddy"]
      }
    }
  }
  ```
- **Hook 配置**：在 `~/.codebuddy/settings.json`（及 `~/.workbuddy/settings.json`）的 `hooks.SessionStart` 与 `hooks.PostToolUse` 中无损合并命令项（保留 `SessionEnd`、`enabledPlugins` 等已有字段），输出标准 `hookSpecificOutput.additionalContext`。
- **Skill 目录**：写入 `~/.codebuddy/skills/wiki-mem/SKILL.md`（及 `~/.workbuddy/skills/wiki-mem/SKILL.md`）。
- **安装目标**：
  - `wiki-mem install codebuddy`：配置 `~/.codebuddy/`，若本机存在 `~/.workbuddy/` 也会自动一并配置；
  - `wiki-mem install workbuddy`：仅配置 `~/.workbuddy/`；
  - `wiki-mem install codebuddy --bundle-only`：输出标准 `.codebuddy-plugin/` 便携插件包。

---

## 6. 内核统一 Hook 适配层设计

为了不把各家 JSON 细节泄漏进核心逻辑，内核定义统一的内部事件结构：

```ts
export interface NormalizedHookInput {
  harness: "qoder" | "codex" | "antigravity" | "codebuddy" | "workbuddy";
  event: "session-start" | "post-tool-use";
  sessionId: string;
  cwd: string;
  workspacePaths: string[];
  toolError?: string;
}

export interface NormalizedHookOutput {
  /** 需要注入的极短提示行（空数组表示 0 Token 静默放行） */
  hints: string[];
}
```

各 Adapter（`src/hooks/{qoder,codex,antigravity,codebuddy}.ts`）只做两件事：
1. 将该 Harness 的 `stdin` JSON 解析为 `NormalizedHookInput`；
2. 将 `NormalizedHookOutput` 序列化为该 Harness 严格认可的 `stdout` JSON（异常一律 fail-open 返回空对象，**绝不阻塞宿主正常执行**）。
