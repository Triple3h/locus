import type { HookEventName, NormalizedHookInput, NormalizedHookOutput } from "./types.js";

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

  const toolResponse = payload.tool_response ?? payload.toolResponse ?? payload.result;
  if (typeof toolResponse === "string") {
    if (topLevelIsErr && toolResponse.trim().length > 0) {
      return toolResponse;
    }
    return undefined;
  }

  if (toolResponse && typeof toolResponse === "object") {
    const res = toolResponse as Record<string, unknown>;
    const hasErrorFlag =
      topLevelIsErr ||
      res.is_error === true ||
      res.isError === true ||
      (typeof res.exit_code === "number" && res.exit_code !== 0) ||
      (typeof res.exitCode === "number" && res.exitCode !== 0);

    for (const key of ["error", "stderr"]) {
      if (typeof res[key] === "string" && (res[key] as string).trim().length > 0) {
        return res[key] as string;
      }
    }
    if (hasErrorFlag) {
      const output = res.output ?? res.stdout ?? res.content ?? res.message;
      if (typeof output === "string" && output.trim().length > 0) {
        return output;
      }
    }
  }

  return undefined;
}

export function parseQoderInput(
  event: HookEventName,
  payload: Record<string, unknown>,
): NormalizedHookInput {
  const sessionId = String(
    payload.session_id ?? payload.sessionId ?? payload.conversation_id ?? "",
  );
  const cwd = String(payload.cwd ?? payload.workspace_dir ?? payload.project_dir ?? "");
  const rawPaths =
    payload.workspace_dirs ??
    payload.workspaceDirs ??
    payload.workspace_paths ??
    payload.workspacePaths;
  const workspacePaths = Array.isArray(rawPaths)
    ? rawPaths.filter((p): p is string => typeof p === "string")
    : [];

  return {
    harness: "qoder",
    event,
    sessionId,
    cwd,
    workspacePaths,
    toolError: event !== "session-start" ? extractToolError(event, payload) : undefined,
  };
}

export function formatQoderOutput(
  event: HookEventName,
  output: NormalizedHookOutput,
): Record<string, unknown> {
  if (output.hints.length === 0) {
    return {};
  }
  const hookEventName =
    event === "session-start"
      ? "SessionStart"
      : event === "post-tool-use-failure"
        ? "PostToolUseFailure"
        : "PostToolUse";
  return {
    hookSpecificOutput: {
      hookEventName,
      additionalContext: output.hints.join("\n"),
    },
  };
}
