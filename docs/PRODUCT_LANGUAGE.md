# 产品语言规范（Product Language & Brand System）

本文档定义 `wiki-mem`（展示名 **WikiMem**）的品牌定位、领域词汇、视觉规范与全端微文案原则，确保 CLI、MCP、Hooks、Skill、插件卡片与文档呈现统一的产品气质。

---

## 1. 品牌定位与核心主张

- **产品名称**：
  - 展示名：**WikiMem**
  - 命令 / 包名 / 标识：`wiki-mem`
- **一句话定位（Tagline）**：
  - 中文：**面向多端 Coding Agent 的本地 Markdown 记忆层——克制写入、零噪音唤醒、永不腐烂。**
  - English：**The local-first, anti-bloat memory layer for coding agents.**
- **产品气质（Personality）**：
  - **克制（Restrained）**：像 Swiss 瑞士网格与索引卡片一样干净，绝不堆砌冗余提示词。
  - **确定（Deterministic）**：能用文件特征与正则路由的，绝不交给模糊语义猜测。
  - **透明（Auditable）**：纯文本唯一真相源、可见目录、可追责日志、可一键体检。
- **记忆三律（The Three Laws）**：
  1. **文本即真相（Plain Text as Truth）**：`~/.wiki-mem/` 是唯一真相源，SQLite FTS5 只是随时可重建的派生缓存。
  2. **静默待命，条件唤醒（Silent Until Needed）**：无关仓库 0 Token 注入；仅命中项目特征或已知报错时输出 1 行指针。
  3. **策展而非囤积（Curated, Not Hoarded）**：默认遗忘；仅记录确定性环境事实与经“2 次法则”验证的跨项目经验，配合软上限与失效条件定期体检。

---

## 2. 视觉语言（Visual Identity）

拒绝常见 AI 模板视觉（紫色渐变、发光滤镜、Emoji 徽章），采用**编辑级索引卡片 + 工程师工具**配色体系：

| 语义角色 | 色值 | 用途 |
| :--- | :--- | :--- |
| **Ink Slate（主底色）** | `#0F172A` | 品牌图标底板、深色主字色 |
| **Card Slate（次层卡）** | `#1E293B` | 层叠知识卡、代码块边框 |
| **Paper（纸白）** | `#F8FAFC` | 前景索引卡、浅色表面 |
| **Signal Emerald（信号绿）** | `#10B981` | 确定性命中状态、健康通过、路由节点 |
| **Guardrail Amber（护栏琥珀）** | `#D97706` | 软上限提醒、过期/重复警告 |
| **Alert Crimson（阻断红）** | `#DC2626` | 路径越界拦截、损坏正则、配置缺失 |

- **品牌图标**：[shared/assets/logo.svg](../shared/assets/logo.svg)
  - 意象：**双层索引卡（Fact Card + Wiki Page）+ 信号绿路由节点**。
  - 规范：`128×128` 透明画布、四周保留约 10% 安全边距，在浅色与深色桌面主题下均保持高对比度。

---

## 3. 统一领域词汇表（Canonical Vocabulary）

全仓库文档、CLI 输出、MCP 工具说明、Skill 与插件元数据严格使用同一套术语，避免混用“记忆库 / 知识库 / 笔记 / 规则 / 条目”：

| 概念 | 标准英文 | 标准中文 | 对应实体 | 定义 |
| :--- | :--- | :--- | :--- | :--- |
| 存储根目录 | **Vault** | **记忆库（Vault）** | `~/.wiki-mem/` | 多端共享的本地纯 Markdown 根目录 |
| 环境事实 | **Fact Card** | **环境事实卡** | `facts/*.md` | 100% 确定性的本地环境配置，带 `triggers` 条件路由 |
| 跨项目经验 | **Wiki Page** | **经验页** | `wiki/*.md` | 满足“2 次法则”的跨项目暗坑，必带 `invalidate_when` 失效条件 |
| 原始参考 | **Raw Source** | **原始素材** | `raw/` | 用户自行放置的只读原始资料，Agent 不可写 |
| 目录与审计 | **Index & Log** | **轻量目录与审计日志** | `index.md` / `log.md` | 内核自动维护的目录表与只追加变更流水 |
| 容量与体检 | **Guardrails & Lint** | **容量护栏与体检** | `lint` / `doctor` | 软上限（`20` 事实卡 / `60` 经验页 / `120` 行）、90 天陈旧检测与重复扫描 |

---

## 4. 全端微文案规范（Voice & Microcopy）

### 4.1 语调准则
- **先给结论，再给动作**：报错和告警永远自带明确的下一步命令或修复建议。
- **不卖萌、不废话**：禁用感叹号轰炸、营销口号和“AI 魔法”隐喻。
- **人机分离**：CLI 面向人类输出结构化对齐视图（`✓` / `!` / `×`），所有查询/检查命令同时提供 `--json` 供脚本与 Agent 消费。

### 4.2 各端模板
- **Hook 条件注入（极简 1 行指针）**：
  - `SessionStart`（文件命中）：`[wiki-mem] Match <file> -> <path> ("<title>") — call mem_get if needed.`
  - `SessionStart`（依赖命中）：`[wiki-mem] Match dep:<pkg> -> <path> ("<title>") — call mem_get if needed.`
  - `SessionStart`（`recallMode: "balanced"` 主题意识，仅 ~30–50 Token）：`[wiki-mem] Vault topics (call mem_search/mem_get only if relevant): <topic1>, <topic2>`
  - `PostToolUse`：`[wiki-mem] Error matched <path> ("<title>") — call mem_get for known fix.`
  - 空库或 `recallMode: "strict"` 未命中：严格输出 `{}`（0 Token）。
- **CLI 状态符号**：
  - `✓` 正常 / 已就绪
  - `!` 软护栏提醒 / 未安装（非致命）
  - `×` 硬错误 / 需修复
- **插件推荐提示词（Antigravity `suggestedPrompts`，上限 3 条）**：
  1. `浏览我的 WikiMem 记忆库目录（Fact Cards 与 Wiki Pages）`
  2. `把刚才排查出的环境配置或跨项目暗坑整理成一张 Fact Card 或 Wiki Page`
  3. `对 WikiMem 记忆库做一次体检（Lint），列出过期、超长或可合并的页面`
