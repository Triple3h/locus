import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { loadConfig } from "../core/config.js";
import { WikiEngine } from "../core/engine.js";
import { handleHook } from "../hooks/index.js";
import { WikiMcpServer } from "../mcp/server.js";
import { binaryFilename, isWindowsPlatform, resolveBinaryPath } from "./common.js";

export type ProbeStatus = "ok" | "warn" | "error";

export interface ProbeItem {
  name: string;
  status: ProbeStatus;
  latencyMs: number;
  detail: string;
  mode?: "binary-stdio" | "in-process";
}

export interface LiveProbeReport {
  checkedAt: string;
  ok: boolean;
  binaryPath: string | null;
  items: ProbeItem[];
}

const CORE_MCP_TOOLS = ["mem_index", "mem_get", "mem_search", "mem_upsert", "mem_delete"];

function tryResolveProbeBinary(options: {
  rootDir: string;
  binaryPath?: string;
  repoRoot?: string;
  platform?: NodeJS.Platform;
}): string | null {
  const platform = options.platform ?? process.platform;
  try {
    return resolveBinaryPath(options.binaryPath, options.repoRoot, platform);
  } catch {
    // Also check ~/.wiki-mem/bin/wiki-mem[.exe]
    const installedBin = path.join(options.rootDir, "bin", binaryFilename(platform));
    if (fs.existsSync(installedBin)) {
      try {
        if (isWindowsPlatform(platform)) {
          fs.accessSync(installedBin, fs.constants.R_OK);
        } else {
          fs.accessSync(installedBin, fs.constants.X_OK);
        }
        return installedBin;
      } catch {
        return null;
      }
    }
    return null;
  }
}

function probeVault(rootDir: string): ProbeItem {
  const start = performance.now();
  if (!fs.existsSync(rootDir)) {
    return {
      name: "Vault & FTS5",
      status: "warn",
      latencyMs: Math.round(performance.now() - start),
      detail: `尚未初始化（${rootDir}）`,
    };
  }

  try {
    const engine = new WikiEngine(rootDir);
    const config = loadConfig(rootDir);
    const docs = engine.list("all");
    const ftsPath = engine.fts.getDbPath();
    const ftsExists = fs.existsSync(ftsPath);
    if (ftsExists) {
      // Touch a lightweight search to ensure SQLite FTS5 opens cleanly
      engine.search("wiki", "all", 1);
    }
    const latencyMs = Math.round(performance.now() - start);
    if (!ftsExists) {
      return {
        name: "Vault & FTS5",
        status: "warn",
        latencyMs,
        detail: `${docs.length} 篇文档可读，但 FTS5 索引未预热（recall=${config.recallMode}）`,
      };
    }
    return {
      name: "Vault & FTS5",
      status: "ok",
      latencyMs,
      detail: `${docs.length} 篇文档 · FTS5 查询正常 · recall=${config.recallMode}`,
    };
  } catch (err) {
    return {
      name: "Vault & FTS5",
      status: "error",
      latencyMs: Math.round(performance.now() - start),
      detail: `读取失败：${(err as Error).message}`,
    };
  }
}

function probeMcp(rootDir: string, binaryPath: string | null): ProbeItem {
  const initReq = {
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: {
      protocolVersion: "2025-03-26",
      capabilities: {},
      clientInfo: { name: "wiki-mem-probe", version: "0.2.1" },
    },
  };
  const listReq = {
    jsonrpc: "2.0",
    id: 2,
    method: "tools/list",
    params: {},
  };

  if (binaryPath) {
    const start = performance.now();
    const input = `${JSON.stringify(initReq)}\n${JSON.stringify(listReq)}\n`;
    const res = spawnSync(binaryPath, ["mcp", "--dir", rootDir, "--source", "probe"], {
      input,
      encoding: "utf8",
      timeout: 3000,
    });
    const latencyMs = Math.round(performance.now() - start);

    if (res.error) {
      return {
        name: "MCP 协议握手",
        status: "error",
        latencyMs,
        mode: "binary-stdio",
        detail: `二进制拉起失败：${res.error.message}`,
      };
    }

    const lines = (res.stdout || "")
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length < 2) {
      return {
        name: "MCP 协议握手",
        status: "error",
        latencyMs,
        mode: "binary-stdio",
        detail: `响应不完整（收到 ${lines.length} 行，exit=${String(res.status)}）`,
      };
    }

    try {
      const initResp = JSON.parse(lines[0]!) as {
        result?: { serverInfo?: { name?: string; version?: string } };
      };
      const listResp = JSON.parse(lines[1]!) as {
        result?: { tools?: Array<{ name?: string }> };
      };
      const serverName = initResp.result?.serverInfo?.name;
      const toolNames = new Set((listResp.result?.tools ?? []).map((t) => String(t.name ?? "")));
      const missingTools = CORE_MCP_TOOLS.filter((name) => !toolNames.has(name));

      if (serverName !== "wiki-mem" || missingTools.length > 0) {
        return {
          name: "MCP 协议握手",
          status: "error",
          latencyMs,
          mode: "binary-stdio",
          detail: `协议校验异常：server=${String(serverName)} missing=[${missingTools.join(", ")}]`,
        };
      }

      return {
        name: "MCP 协议握手",
        status: "ok",
        latencyMs,
        mode: "binary-stdio",
        detail: `stdio 握手通过（${toolNames.size} 个工具，5 个核心工具就绪）`,
      };
    } catch (err) {
      return {
        name: "MCP 协议握手",
        status: "error",
        latencyMs,
        mode: "binary-stdio",
        detail: `JSON-RPC 解析失败：${(err as Error).message}`,
      };
    }
  }

  // Fallback: in-process MCP handshake (e.g., dev mode without compiled binary)
  const start = performance.now();
  try {
    const server = new WikiMcpServer(rootDir, "probe");
    const initResp = server.handleMessage(initReq) as {
      result?: { serverInfo?: { name?: string } };
    } | null;
    const listResp = server.handleMessage(listReq) as {
      result?: { tools?: Array<{ name?: string }> };
    } | null;
    const latencyMs = Math.round(performance.now() - start);
    const toolNames = new Set((listResp?.result?.tools ?? []).map((t) => String(t.name ?? "")));
    const missingTools = CORE_MCP_TOOLS.filter((name) => !toolNames.has(name));
    if (initResp?.result?.serverInfo?.name !== "wiki-mem" || missingTools.length > 0) {
      return {
        name: "MCP 协议握手",
        status: "error",
        latencyMs,
        mode: "in-process",
        detail: `内核握手异常：missing=[${missingTools.join(", ")}]`,
      };
    }
    return {
      name: "MCP 协议握手",
      status: "ok",
      latencyMs,
      mode: "in-process",
      detail: `进程内握手通过（${toolNames.size} 个工具；未检测到已编译二进制）`,
    };
  } catch (err) {
    return {
      name: "MCP 协议握手",
      status: "error",
      latencyMs: Math.round(performance.now() - start),
      mode: "in-process",
      detail: `进程内握手失败：${(err as Error).message}`,
    };
  }
}

function probeHook(rootDir: string, binaryPath: string | null, cwd: string): ProbeItem {
  const payload = JSON.stringify({
    session_id: "wiki-mem-probe",
    cwd,
    hook_event_name: "SessionStart",
  });

  if (binaryPath) {
    const start = performance.now();
    const res = spawnSync(
      binaryPath,
      ["hook", "--harness", "codex", "--event", "session-start", "--dir", rootDir],
      {
        input: payload,
        encoding: "utf8",
        timeout: 3000,
      },
    );
    const latencyMs = Math.round(performance.now() - start);
    if (res.error || res.status !== 0) {
      return {
        name: "Hook 响应探活",
        status: "error",
        latencyMs,
        mode: "binary-stdio",
        detail: `Hook 执行失败：${res.error?.message ?? `exit=${String(res.status)}`}`,
      };
    }
    try {
      const parsed = JSON.parse((res.stdout || "").trim() || "{}");
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new Error("返回值不是 JSON 对象");
      }
      const status: ProbeStatus = latencyMs > 120 ? "warn" : "ok";
      return {
        name: "Hook 响应探活",
        status,
        latencyMs,
        mode: "binary-stdio",
        detail:
          status === "warn"
            ? `SessionStart 返回合法 JSON，但耗时偏高（${latencyMs}ms）`
            : `SessionStart 实测通过（stdio 子进程往返）`,
      };
    } catch (err) {
      return {
        name: "Hook 响应探活",
        status: "error",
        latencyMs,
        mode: "binary-stdio",
        detail: `输出非合法 JSON：${(err as Error).message}`,
      };
    }
  }

  const start = performance.now();
  try {
    const out = handleHook("codex", "session-start", payload, rootDir);
    const parsed = JSON.parse(out);
    const latencyMs = Math.round(performance.now() - start);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("返回值不是 JSON 对象");
    }
    return {
      name: "Hook 响应探活",
      status: "ok",
      latencyMs,
      mode: "in-process",
      detail: `SessionStart 进程内校验通过`,
    };
  } catch (err) {
    return {
      name: "Hook 响应探活",
      status: "error",
      latencyMs: Math.round(performance.now() - start),
      mode: "in-process",
      detail: `Hook 异常：${(err as Error).message}`,
    };
  }
}

export function runLiveProbe(options: {
  rootDir: string;
  binaryPath?: string;
  repoRoot?: string;
  cwd?: string;
  platform?: NodeJS.Platform;
}): LiveProbeReport {
  const binaryPath = tryResolveProbeBinary(options);
  const probeCwd = options.cwd ?? os.tmpdir();
  const items: ProbeItem[] = [
    probeVault(options.rootDir),
    probeMcp(options.rootDir, binaryPath),
    probeHook(options.rootDir, binaryPath, probeCwd),
  ];

  return {
    checkedAt: new Date().toISOString(),
    ok: !items.some((item) => item.status === "error"),
    binaryPath,
    items,
  };
}
