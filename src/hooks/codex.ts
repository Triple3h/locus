import type { HookEventName, NormalizedHookInput, NormalizedHookOutput } from "./types.js";

function extractTextBlocks(value: unknown): string | undefined {
  if (typeof value === "string") {
    return value.trim().length > 0 ? value : undefined;
  }
  if (!Array.isArray(value)) {
    return undefined;
  }
  const parts: string[] = [];
  for (const item of value) {
    if (typeof item === "string" && item.trim().length > 0) {
      parts.push(item);
    } else if (item && typeof item === "object") {
      const rec = item as Record<string, unknown>;
      if (typeof rec.text === "string" && rec.text.trim().length > 0) {
        parts.push(rec.text);
      }
    }
  }
  return parts.length > 0 ? parts.join("\n") : undefined;
}

function extractErrorFromCodexObject(
  obj: Record<string, unknown>,
  topLevelIsErr: boolean,
): string | undefined {
  const isErr =
    topLevelIsErr ||
    obj.is_error === true ||
    obj.isError === true ||
    String(obj.status ?? "").toLowerCase() === "error" ||
    String(obj.status ?? "").toLowerCase() === "failed" ||
    (typeof obj.exit_code === "number" && obj.exit_code !== 0) ||
    (typeof obj.exitCode === "number" && obj.exitCode !== 0);

  for (const key of ["error", "stderr"]) {
    if (typeof obj[key] === "string" && (obj[key] as string).trim().length > 0) {
      return obj[key] as string;
    }
  }
  if (isErr) {
    const text = obj.aggregated_output ?? obj.output ?? obj.stdout ?? obj.message;
    if (typeof text === "string" && text.trim().length > 0) {
      return text;
    }
    const blockText = extractTextBlocks(obj.output ?? obj.content);
    if (blockText) {
      return blockText;
    }
    return undefined;
  }

  // Codex code_mode `exec` tool may wrap exec_command results inside output/content without top-level exit_code
  const nestedText =
    (typeof obj.output === "string" ? obj.output : undefined) ??
    extractTextBlocks(obj.output ?? obj.content);
  if (nestedText) {
    return extractErrorFromCodexText(nestedText);
  }
  return undefined;
}

const CODEX_SHELL_TOOLS = new Set([
  "bash",
  "shell",
  "local_shell",
  "exec_command",
  "powershell",
  "sh",
  "zsh",
]);

function extractErrorFromCodexText(
  text: string,
  options: { allowBareShellString?: boolean } = {},
): string | undefined {
  const trimmed = text.trim();
  if (!trimmed) {
    return undefined;
  }
  if (trimmed.startsWith("{")) {
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return extractErrorFromCodexObject(parsed as Record<string, unknown>, false);
      }
    } catch {
      // Fall through to line-by-line check
    }
  }

  // Check JSON lines emitted by Codex code_mode `exec` wrapping `tools.exec_command(...)`
  let sawStructuredEnvelope = false;
  for (const rawLine of text.split("\n")) {
    const line = rawLine.trim();
    if (!line.startsWith("{") || !line.endsWith("}")) {
      continue;
    }
    try {
      const parsed = JSON.parse(line);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        const obj = parsed as Record<string, unknown>;
        if (
          "chunk_id" in obj ||
          "wall_time_seconds" in obj ||
          "exit_code" in obj ||
          "exitCode" in obj
        ) {
          sawStructuredEnvelope = true;
          const hit = extractErrorFromCodexObject(obj, false);
          if (hit) {
            return hit;
          }
        }
      }
    } catch {
      // ignore non-JSON lines
    }
  }
  if (sawStructuredEnvelope) {
    return undefined;
  }

  // Check Codex formatted shell headers at line start
  if (/^(?:Exit code:\s*|Process exited with code\s+)(?!0\b)\d+/m.test(text)) {
    return text;
  }

  // Codex CLI 0.180.0 sends PostToolUse for `Bash` with a bare string `tool_response`
  // and no exit_code/is_error field. Only opt in for known shell tools when no
  // structured exit status indicates success; session dedup bounds any false positives.
  if (options.allowBareShellString) {
    return text;
  }
  return undefined;
}

function extractToolError(
  event: HookEventName,
  payload: Record<string, unknown>,
): string | undefined {
  for (const key of ["error", "tool_error", "toolError", "stderr"]) {
    const val = payload[key];
    if (typeof val === "string" && val.trim().length > 0) {
      return val;
    }
  }

  const topLevelIsErr =
    event === "post-tool-use-failure" ||
    payload.is_error === true ||
    payload.isError === true ||
    String(payload.status ?? "").toLowerCase() === "error";

  const topLevelExplicitSuccess =
    payload.is_error === false ||
    payload.isError === false ||
    payload.exit_code === 0 ||
    payload.exitCode === 0 ||
    String(payload.status ?? "").toLowerCase() === "success";

  const toolName = typeof payload.tool_name === "string" ? payload.tool_name.toLowerCase() : "";
  const allowBareShellString = !topLevelExplicitSuccess && CODEX_SHELL_TOOLS.has(toolName);

  const response = payload.tool_response ?? payload.toolResponse ?? payload.output;
  if (typeof response === "string") {
    if (response.trim().length === 0) {
      return undefined;
    }
    return topLevelIsErr
      ? response
      : extractErrorFromCodexText(response, { allowBareShellString });
  }

  if (Array.isArray(response)) {
    const joined = extractTextBlocks(response);
    if (!joined) {
      return undefined;
    }
    return topLevelIsErr
      ? joined
      : extractErrorFromCodexText(joined, { allowBareShellString });
  }

  if (response && typeof response === "object") {
    return extractErrorFromCodexObject(response as Record<string, unknown>, topLevelIsErr);
  }

  return undefined;
}

export function parseCodexInput(
  event: HookEventName,
  payload: Record<string, unknown>,
): NormalizedHookInput {
  const sessionId = String(
    payload.session_id ?? payload.sessionId ?? payload.thread_id ?? payload.threadId ?? "",
  );
  const cwd = String(
    payload.cwd ?? payload.workspace_cwd ?? payload.workspaceCwd ?? payload.working_directory ?? "",
  );
  const rawPaths =
    payload.workspace_roots ??
    payload.workspaceRoots ??
    payload.workspace_paths ??
    payload.workspacePaths;
  const workspacePaths = Array.isArray(rawPaths)
    ? rawPaths.filter((p): p is string => typeof p === "string")
    : [];

  return {
    harness: "codex",
    event,
    sessionId,
    cwd,
    workspacePaths,
    toolError: event !== "session-start" ? extractToolError(event, payload) : undefined,
  };
}

export function formatCodexOutput(
  event: HookEventName,
  output: NormalizedHookOutput,
): Record<string, unknown> {
  if (output.hints.length === 0) {
    return {};
  }
  return {
    hookSpecificOutput: {
      hookEventName: event === "session-start" ? "SessionStart" : "PostToolUse",
      additionalContext: output.hints.join("\n"),
    },
  };
}
