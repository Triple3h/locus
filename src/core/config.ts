import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { WikiConfig } from "./types.js";

export const DEFAULT_CONFIG: WikiConfig = {
  maxFacts: 20,
  maxWiki: 60,
  maxLinesPerDoc: 120,
  staleDays: 90,
  trashRetentionDays: 30,
};

export function expandHome(inputPath: string): string {
  if (inputPath === "~") {
    return os.homedir();
  }
  if (inputPath.startsWith("~/")) {
    return path.join(os.homedir(), inputPath.slice(2));
  }
  return inputPath;
}

export function resolveWikiDir(explicitDir?: string): string {
  const raw = explicitDir?.trim() || process.env.WIKI_MEM_DIR?.trim() || "~/.wiki-mem";
  return path.resolve(expandHome(raw));
}

function positiveInt(value: unknown, fallback: number): number {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    return Math.floor(value);
  }
  return fallback;
}

export function loadConfig(rootDir: string): WikiConfig {
  const configPath = path.join(rootDir, "config.json");
  if (!fs.existsSync(configPath)) {
    return { ...DEFAULT_CONFIG };
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(configPath, "utf8")) as Record<string, unknown>;
    return {
      maxFacts: positiveInt(parsed.maxFacts, DEFAULT_CONFIG.maxFacts),
      maxWiki: positiveInt(parsed.maxWiki, DEFAULT_CONFIG.maxWiki),
      maxLinesPerDoc: positiveInt(parsed.maxLinesPerDoc, DEFAULT_CONFIG.maxLinesPerDoc),
      staleDays: positiveInt(parsed.staleDays, DEFAULT_CONFIG.staleDays),
      trashRetentionDays: positiveInt(parsed.trashRetentionDays, DEFAULT_CONFIG.trashRetentionDays),
    };
  } catch {
    return { ...DEFAULT_CONFIG };
  }
}

export function writeDefaultConfig(rootDir: string, overwrite = false): boolean {
  const configPath = path.join(rootDir, "config.json");
  if (!overwrite && fs.existsSync(configPath)) {
    return false;
  }
  fs.writeFileSync(configPath, `${JSON.stringify(DEFAULT_CONFIG, null, 2)}\n`, "utf8");
  return true;
}
