import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DISCOVERY_REMINDER } from "../discovery.js";
import { loadConfig } from "../core/config.js";
import {
  buildVaultTopicHint,
  detectErrorDocs,
  detectWorkspaceDocs,
} from "../core/detector.js";
import type { NormalizedHookInput, NormalizedHookOutput } from "./types.js";

const MAX_SESSION_START_HINTS = 3;
const MAX_POST_TOOL_HINTS = 2;
const STATE_TTL_MS = 24 * 60 * 60 * 1000;

interface SessionHookState {
  shownFactIds: string[];
  updatedAt: number;
}

function getStateFilePath(rootDir: string, sessionId: string): string {
  const hash = crypto.createHash("sha256").update(sessionId).digest("hex").slice(0, 16);
  return path.join(rootDir, ".cache", "hook-state", `${hash}.json`);
}

function loadSessionShownFacts(rootDir: string, sessionId: string): Set<string> {
  if (!sessionId) {
    return new Set();
  }
  const statePath = getStateFilePath(rootDir, sessionId);
  if (!fs.existsSync(statePath)) {
    return new Set();
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(statePath, "utf8")) as SessionHookState;
    if (Date.now() - parsed.updatedAt > STATE_TTL_MS) {
      return new Set();
    }
    return new Set(Array.isArray(parsed.shownFactIds) ? parsed.shownFactIds : []);
  } catch {
    return new Set();
  }
}

function saveSessionShownFacts(rootDir: string, sessionId: string, shown: Set<string>): void {
  if (!sessionId) {
    return;
  }
  const statePath = getStateFilePath(rootDir, sessionId);
  const stateDir = path.dirname(statePath);
  try {
    fs.mkdirSync(stateDir, { recursive: true });
    const payload: SessionHookState = {
      shownFactIds: Array.from(shown),
      updatedAt: Date.now(),
    };
    fs.writeFileSync(statePath, JSON.stringify(payload), "utf8");

    // Opportunistically prune old state files when directory grows
    const files = fs.readdirSync(stateDir);
    if (files.length > 50) {
      const cutoff = Date.now() - STATE_TTL_MS;
      for (const file of files) {
        const full = path.join(stateDir, file);
        try {
          if (fs.statSync(full).mtimeMs < cutoff) {
            fs.unlinkSync(full);
          }
        } catch {
          // ignore
        }
      }
    }
  } catch {
    // Best-effort dedup persistence; never block hook execution
  }
}

export function runHookLogic(
  rootDir: string,
  input: NormalizedHookInput,
): NormalizedHookOutput {
  if (input.event === "session-start") {
    const candidateDirs = [
      ...input.workspacePaths,
      ...(input.cwd ? [input.cwd] : []),
    ].filter((p) => p.trim().length > 0);

    const matches =
      candidateDirs.length > 0
        ? detectWorkspaceDocs(rootDir, candidateDirs).slice(0, MAX_SESSION_START_HINTS)
        : [];

    const hints = matches.map((m) => {
      const target = m.matchedBy === "dep" ? `dep:${m.matchedValue}` : m.matchedValue;
      return `[wiki-mem] Match ${target} -> ${m.path} ("${m.title}") — call mem_get if needed.`;
    });

    const config = loadConfig(rootDir);
    if (config.recallMode === "balanced") {
      const excludeIds = new Set(matches.map((m) => m.factId));
      const topicHint = buildVaultTopicHint(rootDir, {
        excludeIds,
        maxChars: config.maxTopicHintChars,
      });
      if (topicHint) {
        hints.push(topicHint);
      }
      if (input.harness === "codex" || input.harness === "qoder") {
        hints.push(DISCOVERY_REMINDER.replace(/\s*\n+\s*/g, " ").trim());
      }
    }

    return { hints };
  }

  // post-tool-use: strictly only on error output, deduplicated per session
  if (!input.toolError || input.toolError.trim().length === 0) {
    return { hints: [] };
  }

  const matches = detectErrorDocs(rootDir, input.toolError);
  if (matches.length === 0) {
    return { hints: [] };
  }

  const shown = loadSessionShownFacts(rootDir, input.sessionId);
  const freshMatches = matches
    .filter((m) => !shown.has(m.factId))
    .slice(0, MAX_POST_TOOL_HINTS);

  if (freshMatches.length === 0) {
    return { hints: [] };
  }

  for (const m of freshMatches) {
    shown.add(m.factId);
  }
  saveSessionShownFacts(rootDir, input.sessionId, shown);

  const hints = freshMatches.map(
    (m) =>
      `[wiki-mem] Error matched ${m.path} ("${m.title}") — call mem_get for known fix.`,
  );
  return { hints };
}
