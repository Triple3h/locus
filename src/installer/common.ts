import fs from "node:fs";
import path from "node:path";
import { EMBEDDED_LOGO_SVG, EMBEDDED_SKILL_MD } from "./assets.generated.js";

export const PLUGIN_VERSION = "0.2.1";

export const DEFAULT_SKILL_MD = EMBEDDED_SKILL_MD;

export const DEFAULT_LOGO_SVG = EMBEDDED_LOGO_SVG;

export function isWindowsPlatform(platform: NodeJS.Platform = process.platform): boolean {
  return platform === "win32";
}

export function binaryFilename(platform: NodeJS.Platform = process.platform): string {
  return isWindowsPlatform(platform) ? "wiki-mem.exe" : "wiki-mem";
}

export function quoteCommandArg(arg: string, platform: NodeJS.Platform = process.platform): string {
  if (isWindowsPlatform(platform)) {
    if (/^[a-zA-Z0-9_./:\\~-]+$/.test(arg)) {
      return arg;
    }
    return `"${arg.replace(/"/g, '\\"')}"`;
  }
  if (/^[a-zA-Z0-9_./:-]+$/.test(arg)) {
    return arg;
  }
  return `"${arg.replace(/(["\\$`])/g, "\\$1")}"`;
}

export function resolveLogoSvg(repoRoot?: string): string {
  const candidates: string[] = [];
  if (repoRoot) {
    candidates.push(path.join(repoRoot, "shared", "assets", "logo.svg"));
  }
  candidates.push(path.resolve(process.cwd(), "shared", "assets", "logo.svg"));
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return fs.readFileSync(candidate, "utf8");
    }
  }
  return DEFAULT_LOGO_SVG;
}

export function resolveSkillContent(repoRoot?: string): string {
  const candidates: string[] = [];
  if (repoRoot) {
    candidates.push(path.join(repoRoot, "shared", "skills", "wiki-mem", "SKILL.md"));
  }
  candidates.push(path.resolve(process.cwd(), "shared", "skills", "wiki-mem", "SKILL.md"));
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return fs.readFileSync(candidate, "utf8");
    }
  }
  return DEFAULT_SKILL_MD;
}

export function resolveBinaryPath(
  explicitBin?: string,
  repoRoot?: string,
  platform: NodeJS.Platform = process.platform,
): string {
  if (explicitBin) {
    const resolved = path.resolve(explicitBin);
    if (!fs.existsSync(resolved)) {
      throw new Error(`Specified binary does not exist: ${resolved}`);
    }
    return resolved;
  }

  const preferredName = binaryFilename(platform);
  const altName = preferredName === "wiki-mem.exe" ? "wiki-mem" : "wiki-mem.exe";

  const candidates: string[] = [];
  if (repoRoot) {
    candidates.push(path.join(repoRoot, "dist", preferredName));
    candidates.push(path.join(repoRoot, "dist", altName));
  }
  candidates.push(path.resolve(process.cwd(), "dist", preferredName));
  candidates.push(path.resolve(process.cwd(), "dist", altName));

  // If invoked via compiled standalone binary (e.g. wiki-mem, wiki-mem.exe, wiki-mem-windows-x64.exe),
  // process.execPath itself is the binary to install.
  const execBase = path.basename(process.execPath).toLowerCase();
  if (/^wiki-mem(?:[-._].+)?(?:\.exe)?$/i.test(execBase)) {
    candidates.push(process.execPath);
  }

  for (const candidate of candidates) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return candidate;
    }
  }

  throw new Error(
    `Compiled 'dist/${preferredName}' binary not found. Run 'bun run build' first or pass --bin <path>.`,
  );
}

export function copyExecutable(
  src: string,
  dest: string,
  platform: NodeJS.Platform = process.platform,
): void {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const realSrc = fs.realpathSync(src);
  const realDestDir = fs.realpathSync(path.dirname(dest));
  const resolvedDest = path.join(realDestDir, path.basename(dest));
  const sameFile = isWindowsPlatform(platform)
    ? realSrc.toLowerCase() === resolvedDest.toLowerCase()
    : realSrc === resolvedDest;
  if (!sameFile) {
    fs.copyFileSync(src, dest);
  }
  if (!isWindowsPlatform(platform)) {
    fs.chmodSync(dest, 0o755);
  }
}

export function writeJsonFile(filePath: string, data: unknown): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, `${JSON.stringify(data, null, 2)}\n`, "utf8");
}

export function writeTextFile(filePath: string, content: string): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content, "utf8");
}

export function createTimestampedBackup(filePath: string): string | null {
  if (!fs.existsSync(filePath)) {
    return null;
  }
  const now = new Date();
  const stamp = [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, "0"),
    String(now.getDate()).padStart(2, "0"),
    "-",
    String(now.getHours()).padStart(2, "0"),
    String(now.getMinutes()).padStart(2, "0"),
    String(now.getSeconds()).padStart(2, "0"),
  ].join("");
  const backupPath = `${filePath}.bak-wiki-mem-${stamp}`;
  fs.copyFileSync(filePath, backupPath);
  return backupPath;
}
