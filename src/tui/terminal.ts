import readline from "node:readline";

export type KeyName =
  | "up"
  | "down"
  | "left"
  | "right"
  | "enter"
  | "escape"
  | "backspace"
  | "ctrl_c"
  | "ctrl_d"
  | "char";

export interface KeyEvent {
  name: KeyName;
  char?: string;
  raw: string;
}

const ANSI_RE = /\x1b\[[0-9;?]*[a-zA-Z]/g;

export function supportsColor(stream: NodeJS.WriteStream = process.stdout): boolean {
  if (process.env.NO_COLOR !== undefined && process.env.NO_COLOR !== "") {
    return false;
  }
  if (process.env.FORCE_COLOR === "0") {
    return false;
  }
  return Boolean(stream.isTTY);
}

export function createStyler(enabled: boolean) {
  const wrap = (open: string, close: string) => (text: string) =>
    enabled ? `\x1b[${open}m${text}\x1b[${close}m` : text;
  return {
    bold: wrap("1", "22"),
    dim: wrap("2", "22"),
    green: wrap("32", "39"),
    yellow: wrap("33", "39"),
    red: wrap("31", "39"),
    cyan: wrap("36", "39"),
    white: wrap("37", "39"),
    inverse: wrap("7", "27"),
    accent: wrap("1;38;5;166", "0"),
  };
}

export type Styler = ReturnType<typeof createStyler>;

export function stripAnsi(text: string): string {
  return text.replace(ANSI_RE, "");
}

function isWideCodePoint(cp: number): boolean {
  return (
    (cp >= 0x1100 && cp <= 0x115f) ||
    cp === 0x2329 ||
    cp === 0x232a ||
    (cp >= 0x2e80 && cp <= 0x303e) ||
    (cp >= 0x3040 && cp <= 0x33ff) ||
    (cp >= 0x3400 && cp <= 0x4dbf) ||
    (cp >= 0x4e00 && cp <= 0xa4cf) ||
    (cp >= 0xac00 && cp <= 0xd7a3) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0xfe10 && cp <= 0xfe19) ||
    (cp >= 0xfe30 && cp <= 0xfe6f) ||
    (cp >= 0xff01 && cp <= 0xff60) ||
    (cp >= 0xffe0 && cp <= 0xffe6) ||
    (cp >= 0x1f300 && cp <= 0x1faff) ||
    (cp >= 0x20000 && cp <= 0x3fffd)
  );
}

function isZeroWidthCodePoint(cp: number): boolean {
  return (
    cp === 0x200d ||
    (cp >= 0x0300 && cp <= 0x036f) ||
    (cp >= 0xfe00 && cp <= 0xfe0f) ||
    (cp >= 0x200b && cp <= 0x200f)
  );
}

export function displayWidth(text: string): number {
  const plain = stripAnsi(text);
  let width = 0;
  for (const ch of plain) {
    const cp = ch.codePointAt(0) ?? 0;
    if (isZeroWidthCodePoint(cp)) {
      continue;
    }
    width += isWideCodePoint(cp) ? 2 : 1;
  }
  return width;
}

export function padEndDisplay(text: string, targetWidth: number): string {
  const w = displayWidth(text);
  if (w >= targetWidth) {
    return text;
  }
  return text + " ".repeat(targetWidth - w);
}

export function truncateDisplay(text: string, maxWidth: number): string {
  if (maxWidth <= 0) {
    return "";
  }
  const plain = stripAnsi(text);
  if (displayWidth(plain) <= maxWidth) {
    return plain;
  }
  if (maxWidth <= 1) {
    return "…";
  }
  let out = "";
  let width = 0;
  const limit = maxWidth - 1;
  for (const ch of plain) {
    const cp = ch.codePointAt(0) ?? 0;
    const cw = isZeroWidthCodePoint(cp) ? 0 : isWideCodePoint(cp) ? 2 : 1;
    if (width + cw > limit) {
      break;
    }
    out += ch;
    width += cw;
  }
  return `${out}…`;
}

export function parseKeyBuffer(buf: Buffer | string): KeyEvent {
  const raw = typeof buf === "string" ? buf : buf.toString("utf8");
  if (raw === "\x03") {
    return { name: "ctrl_c", raw };
  }
  if (raw === "\x04") {
    return { name: "ctrl_d", raw };
  }
  if (raw === "\r" || raw === "\n") {
    return { name: "enter", raw };
  }
  if (raw === "\x7f" || raw === "\b") {
    return { name: "backspace", raw };
  }
  if (raw === "\x1b") {
    return { name: "escape", raw };
  }
  if (raw === "\x1b[A" || raw === "\x1bOA") {
    return { name: "up", raw };
  }
  if (raw === "\x1b[B" || raw === "\x1bOB") {
    return { name: "down", raw };
  }
  if (raw === "\x1b[C" || raw === "\x1bOC") {
    return { name: "right", raw };
  }
  if (raw === "\x1b[D" || raw === "\x1bOD") {
    return { name: "left", raw };
  }
  // Ignore unrecognized escape sequences cleanly
  if (raw.startsWith("\x1b")) {
    return { name: "char", char: "", raw };
  }
  return { name: "char", char: raw, raw };
}

export class TerminalSession {
  readonly stdin: NodeJS.ReadStream;
  readonly stdout: NodeJS.WriteStream;
  readonly style: Styler;
  private rawActive = false;
  private cursorHidden = false;
  private closed = false;
  private sigHandler: () => void;

  constructor(
    stdin: NodeJS.ReadStream = process.stdin,
    stdout: NodeJS.WriteStream = process.stdout,
  ) {
    this.stdin = stdin;
    this.stdout = stdout;
    this.style = createStyler(supportsColor(stdout));
    this.sigHandler = () => {
      this.close();
      process.exit(0);
    };
  }

  get columns(): number {
    return Math.max(60, Math.min(110, this.stdout.columns || 88));
  }

  open(): void {
    if (this.closed) {
      return;
    }
    this.enableRaw();
    this.hideCursor();
    process.on("SIGINT", this.sigHandler);
    process.on("SIGTERM", this.sigHandler);
  }

  close(): void {
    if (this.closed) {
      return;
    }
    this.closed = true;
    process.off("SIGINT", this.sigHandler);
    process.off("SIGTERM", this.sigHandler);
    this.showCursor();
    this.disableRaw();
    if (typeof this.stdin.unref === "function") {
      this.stdin.unref();
    }
    if (typeof this.stdin.destroy === "function") {
      this.stdin.destroy();
    }
    this.stdout.write("\n");
  }

  suspend(): void {
    this.showCursor();
    this.disableRaw();
  }

  resume(): void {
    if (!this.closed) {
      this.enableRaw();
      this.hideCursor();
    }
  }

  private enableRaw(): void {
    if (!this.rawActive && this.stdin.isTTY && typeof this.stdin.setRawMode === "function") {
      this.stdin.setRawMode(true);
      this.stdin.resume();
      this.rawActive = true;
    }
  }

  private disableRaw(): void {
    if (this.rawActive && this.stdin.isTTY && typeof this.stdin.setRawMode === "function") {
      try {
        this.stdin.setRawMode(false);
      } catch {
        // ignore on closing stream
      }
      this.stdin.pause();
      this.rawActive = false;
    }
  }

  private hideCursor(): void {
    if (!this.cursorHidden && this.stdout.isTTY) {
      this.stdout.write("\x1b[?25l");
      this.cursorHidden = true;
    }
  }

  private showCursor(): void {
    if (this.cursorHidden && this.stdout.isTTY) {
      this.stdout.write("\x1b[?25h");
      this.cursorHidden = false;
    }
  }

  render(lines: string[]): void {
    if (this.stdout.isTTY) {
      this.stdout.write("\x1b[2J\x1b[H");
    }
    this.stdout.write(`${lines.join("\n")}\n`);
  }

  readKey(): Promise<KeyEvent> {
    return new Promise((resolve) => {
      const onData = (chunk: Buffer | string) => {
        this.stdin.off("data", onData);
        resolve(parseKeyBuffer(chunk));
      };
      this.stdin.resume();
      this.stdin.once("data", onData);
    });
  }

  async readLine(promptText: string): Promise<string | null> {
    this.suspend();
    return new Promise((resolve) => {
      const rl = readline.createInterface({
        input: this.stdin,
        output: this.stdout,
        terminal: Boolean(this.stdin.isTTY && this.stdout.isTTY),
      });

      let settled = false;
      const finish = (val: string | null) => {
        if (settled) return;
        settled = true;
        rl.close();
        this.resume();
        resolve(val);
      };

      rl.on("SIGINT", () => finish(null));
      rl.question(promptText, (answer) => finish(answer));
    });
  }
}
