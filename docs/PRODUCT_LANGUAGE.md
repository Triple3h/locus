# 产品语言规范（Product Language & Brand System）

本文档定义 `locus`（展示名 **Locus**）的品牌定位、**Swiss Archival（瑞士编纂档案）**视觉体系、领域词汇与全端微文案原则，确保 CLI、TUI、Vault UI、MCP、Hooks、Skill、插件卡片与文档呈现统一的产品气质。

---

## 1. 品牌定位与核心主张

- **产品名称**：
  - 展示名：**Locus**（源自古典记忆术 *Method of Loci* 的“桩位”与几何“精确轨迹”）
  - 命令 / 包名 / 标识：`locus`
  - 默认记忆库目录：`~/.locus/`
- **一句话定位（Tagline）**：
  - 中文：**面向多端 Coding Agent 的本地 Markdown 记忆层——克制写入、零噪音唤醒、永不腐烂。**
  - English：**The local-first, anti-bloat memory layer for coding agents.**
- **产品气质（Personality）**：
  - **克制（Restrained）**：遵循 Swiss Archival 瑞士编纂网格与档案卡片美学，绝不堆砌冗余提示词与装饰特效。
  - **确定（Deterministic）**：能用文件特征与正则路由的，绝不交给模糊语义猜测。
  - **透明（Auditable）**：纯文本唯一真相源、可见目录、可追责日志、可一键体检。
- **记忆三律（The Three Laws）**：
  1. **文本即真相（Plain Text as Truth）**：`~/.locus/` 是唯一真相源，SQLite FTS5 只是随时可重建的派生缓存。
  2. **按需召回**。区分记忆内容和行为提醒，Hook 不注入正文。
  3. **克制写入**。一次可靠验证即可提议。只在用户要求或同意后保存稳定事实和可复用的经验。

---

## 2. 视觉语言（Swiss Archival Visual Identity）

彻底告别通用 AI 渐变、Tailwind 模板色与大圆角办公软件风，采用 **Swiss Archival（暖纸 × 炭墨 × 朱砂信号色 × 1px 发丝线）**体系：

### 2.1 色彩角色（Light / Dark）

| 语义角色 | Light 色值 | Dark 色值 | 用途 |
| :--- | :--- | :--- | :--- |
| **Archival Paper（底色画布）** | `#F5F4EF` | `#121210` | 全局工作区底色、侧栏背景、元数据面板 |
| **Folio Plate（前景纸面）** | `#FAF9F5` | `#181815` | 顶栏、索引卡、阅读器主纸面 |
| **Stone Container（次级表面）** | `#ECEAE2` | `#22211E` | 控件底槽、代码内联底色、悬停态 |
| **Charcoal Ink（主墨色）** | `#141413` | `#F2EFE7` | 品牌底板、主标题、反色主按钮、激活导航 |
| **Hairline Rule（1px 精密边框）** | `#D6D3C9` | `#33312C` | 替代阴影的网格分隔线与卡片外框 |
| **Signal Vermilion（朱砂信号色）** | `#D1431E` | `#E85D38` | Logo 锚定点、Wiki 标签、主焦点与强调状态（全屏面积 `<3%`） |
| **Signal Pine（松绿状态色）** | `#1B6B46` | `#4DB380` | Fact Card、确定性命中、FTS5 就绪、体检通过 |
| **Guardrail Amber（护栏琥珀）** | `#B26208` | `#E5A43B` | 软上限提醒、过期/重复警告 |
| **Alert Crimson（阻断红）** | `#B8291E` | `#E5645A` | 路径越界拦截、损坏正则、配置缺失 |

### 2.2 几何、排版与层级原则
- **紧致建筑圆角**：容器 `4px`、卡片与按钮 `3px`、索引标签 `2px`，拒绝大胶囊气泡感。
- **0 阴影、纯线框层级**：使用 `1px solid` 精密边框与纸面明度阶梯区分层次，仅浮动提示条保留极轻阴影。
- **排版对比**：标题使用紧密字距的无衬线（`-0.025em`），所有路径、revision、行数、时间戳与配额数字强制使用等宽字体（`tabular-nums`）。
- **品牌图标**：[shared/assets/logo.svg](../shared/assets/logo.svg)
  - 意象：**几何「L」坐标架（Method of Loci）+ 校准的朱砂锚定点（Origin Node）**。
  - 规范：`128×128` 透明画布、四周保留约 10% 安全边距；极简双元素几何构成，在 `16px` 侧栏、`40px` 插件图标与黑白单色印刷下均保持锐利识别度。

---

## 3. 统一领域词汇表（Canonical Vocabulary）

全仓库文档、CLI 输出、MCP 工具说明、Skill 与插件元数据严格使用同一套术语，避免混用“记忆库 / 知识库 / 笔记 / 规则 / 条目”：

| 概念 | 标准英文 | 标准中文 | 对应实体 | 定义 |
| :--- | :--- | :--- | :--- | :--- |
| 存储根目录 | **Vault** | **记忆库（Vault）** | `~/.locus/` | 多端共享的本地纯 Markdown 根目录 |
| 环境事实 | **Fact Card** | **环境事实卡** | `facts/*.md` | 100% 确定性的本地环境配置，带 `triggers` 条件路由 |
| 跨项目经验 | **Wiki Page** | **经验页** | `wiki/*.md` | 注明证据、适用范围和 `invalidate_when` 的可复用做法 |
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
  - `SessionStart`（文件命中）：`[locus] Match <file> -> <path> ("<title>") — call mem_get if needed.`
  - `SessionStart`（依赖命中）：`[locus] Match dep:<pkg> -> <path> ("<title>") — call mem_get if needed.`
  - `SessionStart`（`recallMode: "balanced"` 主题意识，仅 ~30–50 Token）：`[locus] Vault topics (call mem_search/mem_get only if relevant): <topic1>, <topic2>`
  - `PostToolUse`：`[locus] Error matched <path> ("<title>") — call mem_get for known fix.`
  - Codex 和 Qoder 在 `balanced` 模式下即使空库也有一行行为提醒。`strict` 未命中时 Hook 输出 `{}`。Antigravity 使用独立的插件规则。
- **CLI 状态符号**：
  - `✓` 正常 / 已就绪
  - `!` 软护栏提醒 / 未安装（非致命）
  - `×` 硬错误 / 需修复
- **插件推荐提示词（Antigravity `suggestedPrompts`，上限 3 条）**：
  1. `浏览我的 Locus 记忆库目录（Fact Cards 与 Wiki Pages）`
  2. `把刚才排查出的环境配置或跨项目暗坑整理成一张 Fact Card 或 Wiki Page`
  3. `对 Locus 记忆库做一次体检（Lint），列出过期、超长或可合并的页面`
