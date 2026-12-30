import fs from "node:fs";
import path from "node:path";
import { WikiEngine } from "../core/engine.js";
import type { WikiDoc } from "../core/types.js";
import type { HarnessConnectionState, HarnessInspection } from "../installer/doctor.js";
import { type LiveProbeReport, runLiveProbe } from "../installer/probe.js";
import {
  connectHarnessAction,
  type ConsoleSnapshot,
  loadConsoleSnapshot,
  openMemoryInEditor,
  toggleRecallModeAction,
} from "./actions.js";
import {
  padEndDisplay,
  type Styler,
  TerminalSession,
  truncateDisplay,
} from "./terminal.js";

export interface TuiConsoleOptions {
  version: string;
  rootDir: string;
  binaryPath?: string;
  repoRoot?: string;
  homeDir?: string;
}

type ViewName = "home" | "harnesses" | "probe" | "memories" | "lint";

interface NoticeBanner {
  tone: "ok" | "warn" | "error";
  title: string;
  lines: string[];
}

interface HomeAction {
  id: string;
  key: string;
  label: string;
  hint: string;
}

function renderCapacityBar(current: number, limit: number, width = 10): string {
  const ratio = limit > 0 ? Math.min(1, current / limit) : 0;
  const filled = Math.round(ratio * width);
  return `[${"#".repeat(filled)}${".".repeat(width - filled)}]`;
}

function formatHarnessBadge(state: HarnessConnectionState, style: Styler): string {
  switch (state) {
    case "connected":
      return style.green("● 已接入  ");
    case "partial":
      return style.red("! 待修复  ");
    case "available":
      return style.yellow("○ 已装未接");
    case "not_detected":
      return style.dim("· 未检测到");
  }
}

function formatComponentMark(ok: boolean | undefined, label: string, style: Styler): string {
  if (ok === undefined) {
    return "";
  }
  return ok ? style.green(`${label} ✓`) : style.dim(`${label} ×`);
}

function ruleLine(width: number, style: Styler): string {
  return style.dim("─".repeat(Math.max(40, width)));
}

function renderHeader(
  title: string,
  subtitle: string,
  width: number,
  style: Styler,
): string[] {
  return [
    `${style.accent("WikiMem")} ${style.dim("·")} ${style.bold(title)}  ${style.dim(subtitle)}`,
    ruleLine(width, style),
  ];
}

function renderNotice(notice: NoticeBanner | null, width: number, style: Styler): string[] {
  if (!notice) {
    return [];
  }
  const icon =
    notice.tone === "ok"
      ? style.green("✓")
      : notice.tone === "warn"
        ? style.yellow("!")
        : style.red("×");
  const titleStyled =
    notice.tone === "ok"
      ? style.green(notice.title)
      : notice.tone === "warn"
        ? style.yellow(notice.title)
        : style.red(notice.title);
  const out = [`${icon} ${titleStyled}`];
  for (const line of notice.lines) {
    out.push(`  ${style.dim(truncateDisplay(line, width - 2))}`);
  }
  out.push("");
  return out;
}

function buildHomeActions(snapshot: ConsoleSnapshot): HomeAction[] {
  const actions: HomeAction[] = [];
  if (!snapshot.initialized) {
    actions.push({
      id: "init",
      key: "i",
      label: "初始化 Vault 目录",
      hint: "创建 ~/.wiki-mem/（facts/ wiki/ raw/ index.md）",
    });
  }
  actions.push(
    {
      id: "harnesses",
      key: "h",
      label: "接入 / 修复 Harness",
      hint: "Antigravity · Codex · Qoder · CodeBuddy · WorkBuddy",
    },
    {
      id: "probe",
      key: "p",
      label: "运行真实探活",
      hint: "实测 Vault/FTS5、MCP 握手与 Hook 往返耗时",
    },
    {
      id: "memories",
      key: "m",
      label: "浏览 / 搜索记忆",
      hint: "预览或用默认编辑器打开 Fact Cards & Wiki Pages",
    },
    {
      id: "lint",
      key: "l",
      label: "健康体检（Lint）与索引重建",
      hint: `当前问题：${snapshot.lint?.issues.length ?? 0}`,
    },
    {
      id: "recall",
      key: "t",
      label: `切换 Recall 模式（当前 ${snapshot.config.recallMode}）`,
      hint: snapshot.config.recallMode === "balanced" ? "切换为 strict" : "切换为 balanced",
    },
    {
      id: "refresh",
      key: "r",
      label: "刷新状态",
      hint: "重新扫描 Vault 与 5 端插件状态",
    },
    {
      id: "quit",
      key: "q",
      label: "退出控制台",
      hint: "Esc / q",
    },
  );
  return actions;
}

function renderHomeView(
  snapshot: ConsoleSnapshot,
  lastProbe: LiveProbeReport | null,
  selectedIdx: number,
  notice: NoticeBanner | null,
  width: number,
  style: Styler,
): string[] {
  const lines: string[] = [];
  lines.push(...renderHeader(`控制面板 v${snapshot.version}`, snapshot.rootDir, width, style));

  // Vault & Memory Summary
  const initBadge = snapshot.initialized
    ? style.green("✓ 已就绪")
    : style.yellow("! 未初始化");
  const ftsBadge = snapshot.ftsReady ? style.green("✓ ready") : style.yellow("! cold");
  const lintCount = snapshot.lint?.issues.length ?? 0;
  const lintBadge = lintCount === 0 ? style.green("0 issues") : style.yellow(`${lintCount} issues`);

  lines.push(
    `  ${style.bold("Vault")}      ${initBadge}   ${style.dim("Recall:")} ${snapshot.config.recallMode}   ${style.dim("FTS5:")} ${ftsBadge}   ${style.dim("Lint:")} ${lintBadge}`,
  );
  lines.push(
    `  ${style.bold("记忆水位")}   Facts ${renderCapacityBar(snapshot.counts.facts, snapshot.limits.maxFacts)} ${snapshot.counts.facts}/${snapshot.limits.maxFacts}   Wiki ${renderCapacityBar(snapshot.counts.wiki, snapshot.limits.maxWiki)} ${snapshot.counts.wiki}/${snapshot.limits.maxWiki}   ${style.dim(`Raw ${snapshot.counts.raw}`)}`,
  );

  if (lastProbe) {
    const probeText = lastProbe.items
      .map((item) => {
        const g =
          item.status === "ok"
            ? style.green("✓")
            : item.status === "warn"
              ? style.yellow("!")
              : style.red("×");
        return `${g} ${item.name} ${item.latencyMs}ms`;
      })
      .join("   ");
    lines.push(`  ${style.bold("最近探活")}   ${probeText}`);
  }
  lines.push("");

  // Harnesses Overview
  lines.push(style.bold("  Harnesses（已内置 5 端）"));
  for (const h of snapshot.harnesses) {
    const nameCol = padEndDisplay(h.label, 16);
    const badge = formatHarnessBadge(h.state, style);
    const maxDetail = Math.max(20, width - 34);
    lines.push(`  ${nameCol} ${badge}  ${style.dim(truncateDisplay(h.detail, maxDetail))}`);
  }
  lines.push("");

  if (snapshot.lastAudit) {
    lines.push(`  ${style.dim("最近审计：")}${style.dim(truncateDisplay(snapshot.lastAudit, width - 12))}`);
    lines.push("");
  }

  lines.push(...renderNotice(notice, width, style));

  // Actions Menu
  lines.push(ruleLine(width, style));
  const actions = buildHomeActions(snapshot);
  for (let i = 0; i < actions.length; i += 1) {
    const act = actions[i]!;
    const active = i === selectedIdx;
    const pointer = active ? style.accent("▸") : " ";
    const keyTag = style.dim(`[${act.key}]`);
    const labelText = active ? style.bold(act.label) : act.label;
    const labelPadded = padEndDisplay(labelText, 30);
    const hintText = style.dim(truncateDisplay(act.hint, Math.max(16, width - 40)));
    lines.push(` ${pointer} ${keyTag} ${labelPadded} ${hintText}`);
  }
  lines.push("");
  lines.push(style.dim("  ↑/↓ 或 j/k 选择 · Enter 执行 · 也可直接按方括号快捷键 · q 退出"));
  return lines;
}

function renderHarnessActionLabel(h: HarnessInspection): string {
  if (!h.canAutoInstall) {
    return "不可自动接入（缺少前置 CLI）";
  }
  if (h.state === "connected") {
    return "重新接入 / 同步最新二进制与配置";
  }
  if (h.state === "partial") {
    return "一键修复残缺配置";
  }
  if (h.state === "available") {
    return "一键接入 WikiMem";
  }
  return "强制写入接入配置（本机未检测到目录）";
}

function renderHarnessesView(
  harnesses: HarnessInspection[],
  selectedIdx: number,
  confirmForce: boolean,
  notice: NoticeBanner | null,
  width: number,
  style: Styler,
): string[] {
  const lines: string[] = [];
  lines.push(
    ...renderHeader("接入 / 修复 Harness", "按 Enter 执行 · Esc 返回首页", width, style),
  );
  lines.push("");

  for (let i = 0; i < harnesses.length; i += 1) {
    const h = harnesses[i]!;
    const active = i === selectedIdx;
    const pointer = active ? style.accent("▸") : " ";
    const nameCol = padEndDisplay(active ? style.bold(h.label) : h.label, 16);
    const badge = formatHarnessBadge(h.state, style);
    const detail = truncateDisplay(h.detail, Math.max(18, width - 36));
    lines.push(` ${pointer} ${nameCol} ${badge}  ${style.dim(detail)}`);
  }

  lines.push("");
  const current = harnesses[selectedIdx];
  if (current) {
    lines.push(ruleLine(width, style));
    lines.push(`  ${style.bold(current.label)}  ${style.dim(current.configDir)}`);
    const compParts = [
      formatComponentMark(current.components.mcp, "MCP", style),
      formatComponentMark(current.components.hooks, "Hooks", style),
      formatComponentMark(current.components.skill, "Skill", style),
      formatComponentMark(current.components.binary, "Binary", style),
    ].filter(Boolean);
    lines.push(`  组件状态：${compParts.join("   ")}`);
    lines.push(`  Enter 动作：${style.cyan(renderHarnessActionLabel(current))}`);
    if (current.missingPrereq) {
      lines.push(`  ${style.yellow("前置提示：")}${truncateDisplay(current.missingPrereq, width - 12)}`);
    } else {
      lines.push(`  ${style.dim("生效说明：")}${style.dim(truncateDisplay(current.postInstallHint, width - 12))}`);
    }
    if (confirmForce) {
      lines.push("");
      lines.push(
        `  ${style.yellow(`本机未检测到 ${current.label}，确认仍要创建配置目录并写入？`)} ${style.bold("[y] 确认  /  其他键取消")}`,
      );
    }
  }

  lines.push("");
  lines.push(...renderNotice(notice, width, style));
  lines.push(style.dim("  ↑/↓ 或 j/k 切换 Harness · Enter 接入/修复 · r 刷新 · Esc/b 返回"));
  return lines;
}

function renderProbeView(
  report: LiveProbeReport,
  width: number,
  style: Styler,
): string[] {
  const lines: string[] = [];
  const overall = report.ok ? style.green("全部通过") : style.red("存在异常");
  lines.push(...renderHeader("服务与内核真实探活", `结果：${overall}`, width, style));
  lines.push("");
  lines.push(
    `  ${style.dim("探活二进制：")}${report.binaryPath ? report.binaryPath : style.yellow("未找到已编译二进制（已退回进程内校验）")}`,
  );
  lines.push(`  ${style.dim("检测时间：")}${report.checkedAt}`);
  lines.push("");

  for (const item of report.items) {
    const glyph =
      item.status === "ok"
        ? style.green("✓")
        : item.status === "warn"
          ? style.yellow("!")
          : style.red("×");
    const nameCol = padEndDisplay(style.bold(item.name), 16);
    const msCol = padEndDisplay(`${item.latencyMs}ms`, 7);
    const modeTag = item.mode ? style.dim(`[${item.mode}]`) : "";
    lines.push(`  ${glyph} ${nameCol} ${style.cyan(msCol)} ${modeTag}`);
    lines.push(`    ${truncateDisplay(item.detail, width - 4)}`);
    lines.push("");
  }

  lines.push(ruleLine(width, style));
  lines.push(style.dim("  r 重新探活 · Esc / b / Enter 返回首页"));
  return lines;
}

interface MemoryRow {
  path: string;
  kind: "fact" | "wiki";
  title: string;
  summary: string;
  tags: string[];
  snippet?: string;
}

function loadMemoryRows(rootDir: string, query: string): MemoryRow[] {
  if (!fs.existsSync(rootDir)) {
    return [];
  }
  const engine = new WikiEngine(rootDir);
  if (query.trim()) {
    return engine.search(query.trim(), "all", 30).map((r) => ({
      path: r.path,
      kind: r.kind,
      title: r.title,
      summary: r.summary,
      tags: r.tags,
      snippet: r.snippet,
    }));
  }
  return engine.list("all").map((d) => ({
    path: d.path,
    kind: d.kind,
    title: d.title,
    summary: d.summary,
    tags: d.tags,
  }));
}

function renderMemoriesView(
  rootDir: string,
  rows: MemoryRow[],
  selectedIdx: number,
  query: string,
  showPreview: boolean,
  notice: NoticeBanner | null,
  width: number,
  style: Styler,
): string[] {
  const lines: string[] = [];
  const subtitle = query
    ? `搜索 "${query}"（${rows.length} 条）`
    : `共 ${rows.length} 条记忆`;
  lines.push(...renderHeader("浏览 / 搜索记忆", subtitle, width, style));
  lines.push("");

  if (rows.length === 0) {
    lines.push(
      `  ${style.dim(query ? `未找到匹配 "${query}" 的记忆，按 c 清空搜索或 / 重新搜索。` : "Vault 当前为空。")}`,
    );
  } else {
    const windowSize = showPreview ? 7 : 12;
    const start = Math.max(0, Math.min(selectedIdx - Math.floor(windowSize / 2), rows.length - windowSize));
    const slice = rows.slice(start, start + windowSize);

    for (let offset = 0; offset < slice.length; offset += 1) {
      const idx = start + offset;
      const row = slice[offset]!;
      const active = idx === selectedIdx;
      const pointer = active ? style.accent("▸") : " ";
      const badge = row.kind === "fact" ? style.cyan("[FACT]") : style.green("[WIKI]");
      const title = truncateDisplay(row.title, Math.max(18, width - 34));
      const pathDim = style.dim(row.path);
      lines.push(` ${pointer} ${badge} ${active ? style.bold(title) : title}  ${pathDim}`);
    }
    if (rows.length > windowSize) {
      lines.push(style.dim(`   … 第 ${selectedIdx + 1}/${rows.length} 条`));
    }

    const current = rows[selectedIdx];
    if (current) {
      lines.push("");
      lines.push(ruleLine(width, style));
      lines.push(`  ${style.bold(current.title)}  ${style.dim(current.path)}`);
      if (current.summary) {
        lines.push(`  ${style.dim("摘要：")}${truncateDisplay(current.summary, width - 8)}`);
      }
      if (current.tags.length > 0) {
        lines.push(`  ${style.dim("标签：")}${current.tags.join(", ")}`);
      }
      if (current.snippet) {
        lines.push(`  ${style.dim("命中：")}${truncateDisplay(current.snippet.replace(/\s+/g, " "), width - 8)}`);
      }

      if (showPreview) {
        const doc: WikiDoc | null = new WikiEngine(rootDir).get(current.path);
        if (doc) {
          lines.push("");
          if (doc.invalidateWhen) {
            lines.push(`  ${style.yellow("失效条件：")}${truncateDisplay(doc.invalidateWhen, width - 12)}`);
          }
          const bodyLines = doc.body.split("\n").slice(0, 10);
          for (const bl of bodyLines) {
            lines.push(`  ${style.dim("│")} ${truncateDisplay(bl, width - 4)}`);
          }
          if (doc.body.split("\n").length > 10) {
            lines.push(`  ${style.dim("│ …（按 Enter 用编辑器查看全文）")}`);
          }
        }
      }
    }
  }

  lines.push("");
  lines.push(...renderNotice(notice, width, style));
  lines.push(
    style.dim(
      "  ↑/↓ 选择 · Enter 用编辑器打开 · p 预览正文 · / 搜索 · c 清空搜索 · Esc/b 返回",
    ),
  );
  return lines;
}

function renderLintView(
  snapshot: ConsoleSnapshot,
  selectedIdx: number,
  notice: NoticeBanner | null,
  width: number,
  style: Styler,
): string[] {
  const lines: string[] = [];
  const lint = snapshot.lint;
  lines.push(...renderHeader("健康体检（Lint）与索引", snapshot.rootDir, width, style));
  lines.push("");

  if (!lint) {
    lines.push(`  ${style.yellow("Vault 尚未初始化，请返回首页初始化后再体检。")}`);
  } else {
    lines.push(
      `  Facts ${lint.counts.facts}/${lint.limits.maxFacts} · Wiki ${lint.counts.wiki}/${lint.limits.maxWiki} · Raw ${lint.counts.raw} · FTS5 ${snapshot.ftsReady ? style.green("ready") : style.yellow("cold")}`,
    );
    lines.push("");
    if (lint.issues.length === 0) {
      lines.push(`  ${style.green("✓ Vault 健康，无 Lint 告警。")}`);
    } else {
      const windowSize = 12;
      const start = Math.max(
        0,
        Math.min(selectedIdx - Math.floor(windowSize / 2), lint.issues.length - windowSize),
      );
      const slice = lint.issues.slice(start, start + windowSize);
      for (let offset = 0; offset < slice.length; offset += 1) {
        const idx = start + offset;
        const issue = slice[offset]!;
        const active = idx === selectedIdx;
        const pointer = active ? style.accent("▸") : " ";
        const glyph =
          issue.severity === "error"
            ? style.red("×")
            : issue.severity === "warn"
              ? style.yellow("!")
              : style.dim("·");
        const msg = truncateDisplay(`[${issue.code}] ${issue.message}`, Math.max(20, width - 6));
        lines.push(` ${pointer} ${glyph} ${active ? style.bold(msg) : msg}`);
      }
      if (lint.issues.length > windowSize) {
        lines.push(style.dim(`   … 第 ${selectedIdx + 1}/${lint.issues.length} 条`));
      }
    }
  }

  lines.push("");
  lines.push(...renderNotice(notice, width, style));
  lines.push(ruleLine(width, style));
  lines.push(style.dim("  f 重建 index.md 与 FTS5 索引 · Enter 打开所选问题文档 · Esc/b 返回"));
  return lines;
}

export async function runTuiConsole(options: TuiConsoleOptions): Promise<void> {
  const term = new TerminalSession();
  term.open();

  let view: ViewName = "home";
  let homeIdx = 0;
  let harnessIdx = 0;
  let confirmForceHarness = false;
  let memoryIdx = 0;
  let memoryQuery = "";
  let memoryPreview = false;
  let lintIdx = 0;
  let notice: NoticeBanner | null = null;
  let lastProbe: LiveProbeReport | null = null;

  const refreshSnapshot = () =>
    loadConsoleSnapshot({
      version: options.version,
      rootDir: options.rootDir,
      homeDir: options.homeDir,
    });

  let snapshot = refreshSnapshot();
  let memoryRows: MemoryRow[] = [];

  try {
    while (true) {
      const width = term.columns;
      if (view === "home") {
        const actions = buildHomeActions(snapshot);
        homeIdx = Math.max(0, Math.min(homeIdx, actions.length - 1));
        term.render(renderHomeView(snapshot, lastProbe, homeIdx, notice, width, term.style));
      } else if (view === "harnesses") {
        harnessIdx = Math.max(0, Math.min(harnessIdx, snapshot.harnesses.length - 1));
        term.render(
          renderHarnessesView(
            snapshot.harnesses,
            harnessIdx,
            confirmForceHarness,
            notice,
            width,
            term.style,
          ),
        );
      } else if (view === "probe") {
        if (!lastProbe) {
          lastProbe = runLiveProbe({
            rootDir: options.rootDir,
            binaryPath: options.binaryPath,
            repoRoot: options.repoRoot,
          });
        }
        term.render(renderProbeView(lastProbe, width, term.style));
      } else if (view === "memories") {
        memoryIdx = Math.max(0, Math.min(memoryIdx, Math.max(0, memoryRows.length - 1)));
        term.render(
          renderMemoriesView(
            options.rootDir,
            memoryRows,
            memoryIdx,
            memoryQuery,
            memoryPreview,
            notice,
            width,
            term.style,
          ),
        );
      } else if (view === "lint") {
        const maxLint = Math.max(0, (snapshot.lint?.issues.length ?? 0) - 1);
        lintIdx = Math.max(0, Math.min(lintIdx, maxLint));
        term.render(renderLintView(snapshot, lintIdx, notice, width, term.style));
      }

      const key = await term.readKey();
      if (key.name === "ctrl_c" || key.name === "ctrl_d") {
        break;
      }

      // Handle views
      if (view === "home") {
        const actions = buildHomeActions(snapshot);
        const executeHomeAction = (actionId: string) => {
          notice = null;
          if (actionId === "init") {
            const res = new WikiEngine(options.rootDir).init({ source: "tui" });
            snapshot = refreshSnapshot();
            notice = {
              tone: "ok",
              title: `Vault 已初始化：${res.rootDir}`,
              lines: res.created.length > 0 ? [`已创建：${res.created.join(", ")}`] : ["目录结构已完整"],
            };
          } else if (actionId === "harnesses") {
            view = "harnesses";
            confirmForceHarness = false;
          } else if (actionId === "probe") {
            lastProbe = runLiveProbe({
              rootDir: options.rootDir,
              binaryPath: options.binaryPath,
              repoRoot: options.repoRoot,
            });
            snapshot = refreshSnapshot();
            view = "probe";
          } else if (actionId === "memories") {
            memoryRows = loadMemoryRows(options.rootDir, memoryQuery);
            memoryIdx = 0;
            view = "memories";
          } else if (actionId === "lint") {
            snapshot = refreshSnapshot();
            lintIdx = 0;
            view = "lint";
          } else if (actionId === "recall") {
            const nextMode = toggleRecallModeAction(options.rootDir);
            snapshot = refreshSnapshot();
            notice = {
              tone: "ok",
              title: `Recall 模式已切换为 ${nextMode}`,
              lines: [
                nextMode === "balanced"
                  ? "balanced：允许附带精简主题提示与主动发现提醒"
                  : "strict：仅精确命中触发器时注入，未命中零提示",
              ],
            };
          } else if (actionId === "refresh") {
            snapshot = refreshSnapshot();
            notice = { tone: "ok", title: "状态已刷新", lines: [] };
          } else if (actionId === "quit") {
            return "quit";
          }
          return "continue";
        };

        if (key.name === "escape" || key.char === "q" || key.char === "Q") {
          break;
        }
        if (key.name === "up" || key.char === "k") {
          homeIdx = (homeIdx - 1 + actions.length) % actions.length;
        } else if (key.name === "down" || key.char === "j") {
          homeIdx = (homeIdx + 1) % actions.length;
        } else if (key.name === "enter") {
          const chosen = actions[homeIdx];
          if (chosen && executeHomeAction(chosen.id) === "quit") {
            break;
          }
        } else if (key.char) {
          const matched = actions.find((a) => a.key === key.char!.toLowerCase());
          if (matched && executeHomeAction(matched.id) === "quit") {
            break;
          }
        }
        continue;
      }

      if (view === "harnesses") {
        const current = snapshot.harnesses[harnessIdx];
        if (confirmForceHarness) {
          confirmForceHarness = false;
          if ((key.char === "y" || key.char === "Y") && current) {
            const outcome = connectHarnessAction(current.id, {
              rootDir: options.rootDir,
              binaryPath: options.binaryPath,
              repoRoot: options.repoRoot,
              homeDir: options.homeDir,
            });
            snapshot = refreshSnapshot();
            notice = outcome.ok
              ? {
                  tone: "ok",
                  title: outcome.headline,
                  lines: [
                    ...outcome.details,
                    ...(outcome.backups.length > 0 ? [`备份：${outcome.backups.join(" ; ")}`] : []),
                    ...(outcome.postInstallHint ? [`下一步：${outcome.postInstallHint}`] : []),
                  ],
                }
              : {
                  tone: "error",
                  title: outcome.headline,
                  lines: [outcome.error ?? "未知错误"],
                };
          } else {
            notice = { tone: "warn", title: "已取消强制接入", lines: [] };
          }
          continue;
        }

        if (key.name === "escape" || key.char === "b" || key.char === "q") {
          notice = null;
          view = "home";
        } else if (key.name === "up" || key.char === "k") {
          harnessIdx = (harnessIdx - 1 + snapshot.harnesses.length) % snapshot.harnesses.length;
        } else if (key.name === "down" || key.char === "j") {
          harnessIdx = (harnessIdx + 1) % snapshot.harnesses.length;
        } else if (key.char === "r") {
          snapshot = refreshSnapshot();
          notice = { tone: "ok", title: "已重新探测 5 端状态", lines: [] };
        } else if (key.name === "enter" && current) {
          if (!current.canAutoInstall) {
            notice = {
              tone: "warn",
              title: `${current.label} 暂无法自动接入`,
              lines: [current.missingPrereq ?? "缺少前置 CLI"],
            };
          } else if (current.state === "not_detected") {
            confirmForceHarness = true;
            notice = null;
          } else {
            const outcome = connectHarnessAction(current.id, {
              rootDir: options.rootDir,
              binaryPath: options.binaryPath,
              repoRoot: options.repoRoot,
              homeDir: options.homeDir,
            });
            snapshot = refreshSnapshot();
            notice = outcome.ok
              ? {
                  tone: "ok",
                  title: outcome.headline,
                  lines: [
                    ...outcome.details,
                    ...(outcome.backups.length > 0 ? [`备份：${outcome.backups.join(" ; ")}`] : []),
                    ...(outcome.postInstallHint ? [`下一步：${outcome.postInstallHint}`] : []),
                  ],
                }
              : {
                  tone: "error",
                  title: outcome.headline,
                  lines: [outcome.error ?? "未知错误"],
                };
          }
        }
        continue;
      }

      if (view === "probe") {
        if (key.char === "r") {
          lastProbe = runLiveProbe({
            rootDir: options.rootDir,
            binaryPath: options.binaryPath,
            repoRoot: options.repoRoot,
          });
          snapshot = refreshSnapshot();
        } else if (
          key.name === "escape" ||
          key.name === "enter" ||
          key.char === "b" ||
          key.char === "q"
        ) {
          view = "home";
        }
        continue;
      }

      if (view === "memories") {
        if (key.name === "escape" || key.char === "b" || key.char === "q") {
          notice = null;
          view = "home";
        } else if (key.name === "up" || key.char === "k") {
          if (memoryRows.length > 0) {
            memoryIdx = (memoryIdx - 1 + memoryRows.length) % memoryRows.length;
          }
        } else if (key.name === "down" || key.char === "j") {
          if (memoryRows.length > 0) {
            memoryIdx = (memoryIdx + 1) % memoryRows.length;
          }
        } else if (key.char === "p") {
          memoryPreview = !memoryPreview;
        } else if (key.char === "c") {
          memoryQuery = "";
          memoryRows = loadMemoryRows(options.rootDir, "");
          memoryIdx = 0;
          notice = null;
        } else if (key.char === "/") {
          const input = await term.readLine("\n  搜索关键词（留空显示全部）：");
          if (input !== null) {
            memoryQuery = input.trim();
            memoryRows = loadMemoryRows(options.rootDir, memoryQuery);
            memoryIdx = 0;
            notice = null;
          }
        } else if (key.name === "enter" && memoryRows[memoryIdx]) {
          const row = memoryRows[memoryIdx]!;
          term.suspend();
          const res = openMemoryInEditor(options.rootDir, row.path);
          term.resume();
          snapshot = refreshSnapshot();
          memoryRows = loadMemoryRows(options.rootDir, memoryQuery);
          notice = res.ok
            ? {
                tone: "ok",
                title: `已通过 ${res.editorLabel} 打开 ${row.path}`,
                lines: res.rebuiltIndex
                  ? ["检测到文件变更，已自动重建 index.md 与 FTS5 索引"]
                  : [],
              }
            : {
                tone: "error",
                title: `打开失败：${row.path}`,
                lines: [res.error ?? "未知错误"],
              };
        }
        continue;
      }

      if (view === "lint") {
        const issues = snapshot.lint?.issues ?? [];
        if (key.name === "escape" || key.char === "b" || key.char === "q") {
          notice = null;
          view = "home";
        } else if (key.name === "up" || key.char === "k") {
          if (issues.length > 0) {
            lintIdx = (lintIdx - 1 + issues.length) % issues.length;
          }
        } else if (key.name === "down" || key.char === "j") {
          if (issues.length > 0) {
            lintIdx = (lintIdx + 1) % issues.length;
          }
        } else if (key.char === "f") {
          if (snapshot.initialized) {
            const res = new WikiEngine(options.rootDir).rebuildIndex("tui");
            snapshot = refreshSnapshot();
            notice = {
              tone: "ok",
              title: `索引已重建（${res.docCount} 篇文档）`,
              lines: [res.indexChanged ? "index.md 与 FTS5 已同步更新" : "FTS5 已同步，index.md 无变化"],
            };
          }
        } else if (key.name === "enter" && issues[lintIdx]?.path) {
          const relPath = issues[lintIdx]!.path!;
          const abs = path.resolve(options.rootDir, relPath);
          if (fs.existsSync(abs)) {
            term.suspend();
            const res = openMemoryInEditor(options.rootDir, relPath);
            term.resume();
            snapshot = refreshSnapshot();
            notice = res.ok
              ? {
                  tone: "ok",
                  title: `已通过 ${res.editorLabel} 打开 ${relPath}`,
                  lines: res.rebuiltIndex ? ["已自动重建 index.md 与 FTS5 索引"] : [],
                }
              : {
                  tone: "error",
                  title: `打开失败：${relPath}`,
                  lines: [res.error ?? "未知错误"],
                };
          }
        }
      }
    }
  } finally {
    term.close();
  }
}
