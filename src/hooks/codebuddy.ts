import type { HookEventName, NormalizedHookInput, NormalizedHookOutput } from "./types.js";

function extractToolError(payload: Record<string, unknown>): string | undefined {
  for (const key of ["error", "tool_error", "toolError", "stderr"]) {
    const val = payload[key];
    if (typeof val === "string" && val.trim().length > 0) {
      return val;
    }
  }

  const response =
    payload.tool_response ?? payload.toolResponse ?? payload.result ?? payload.output;
  if (response && typeof response === "object") {
    const obj = response as Record<string, unknown>;
    const isErr =
      obj.is_error === true ||
      obj.isError === true ||
      (typeof obj.exit_code === "number" && obj.exit_code !== 0) ||
      (typeof obj.exitCode === "number" && obj.exitCode !== 0);

    for (const key of ["error", "stderr"]) {
      if (typeof obj[key] === "string" && (obj[key] as string).trim().length > 0) {
        return obj[key] as string;
      }
    }
    if (isErr) {
      const text = obj.output ?? obj.stdout ?? obj.content ?? obj.message;
      if (typeof text === "string" && text.trim().length > 0) {
        return text;
      }
    }
  }

  return undefined;
}

export function parseCodebuddyInput(
  event: HookEventName,
  payload: Record<string, unknown>,
  harness: "codebuddy" | "workbuddy" = "codebuddy",
): NormalizedHookInput {
  const sessionId = String(
    payload.session_id ??
      payload.sessionId ??
      payload.conversation_id ??
      payload.conversationId ??
      "",
  );
  const cwd = String(
    payload.cwd ?? payload.workspace_dir ?? payload.project_dir ?? payload.working_directory ?? "",
  );
  const rawPaths = payload.workspace_paths ?? payload.workspacePaths;
  const workspacePaths = Array.isArray(rawPaths)
    ? rawPaths.filter((p): p is string => typeof p === "string")
    : [];

  return {
    harness,
    event,
    sessionId,
    cwd,
    workspacePaths,
    toolError: event === "post-tool-use" ? extractToolError(payload) : undefined,
  };
}

export function formatCodebuddyOutput(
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
