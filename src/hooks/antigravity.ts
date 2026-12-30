import type { HookEventName, NormalizedHookInput, NormalizedHookOutput } from "./types.js";

function extractErrorString(payload: Record<string, unknown>): string | undefined {
  const err = payload.error ?? payload.toolError;
  if (typeof err === "string" && err.trim().length > 0) {
    return err;
  }
  if (err && typeof err === "object") {
    const obj = err as Record<string, unknown>;
    const msg = obj.message ?? obj.error ?? obj.stderr;
    if (typeof msg === "string" && msg.trim().length > 0) {
      return msg;
    }
  }
  return undefined;
}

export function parseAntigravityInput(
  event: HookEventName,
  payload: Record<string, unknown>,
): NormalizedHookInput {
  const sessionId =
    typeof payload.conversationId === "string"
      ? payload.conversationId
      : typeof payload.sessionId === "string"
        ? payload.sessionId
        : "";
  const cwd = typeof payload.cwd === "string" ? payload.cwd : "";
  const workspacePaths = Array.isArray(payload.workspacePaths)
    ? payload.workspacePaths.filter((p): p is string => typeof p === "string")
    : [];

  return {
    harness: "antigravity",
    event,
    sessionId,
    cwd,
    workspacePaths,
    toolError: event !== "session-start" ? extractErrorString(payload) : undefined,
  };
}

export function formatAntigravityOutput(
  event: HookEventName,
  output: NormalizedHookOutput,
): Record<string, unknown> {
  // Per HARNESS_ADAPTERS.md: Antigravity PostToolUse only supports overwriteResult,
  // so Phase 1 keeps PostToolUse silent to avoid clobbering original tool error context.
  if (event !== "session-start" || output.hints.length === 0) {
    return {};
  }

  return {
    injectSteps: [
      {
        systemMessage: {
          systemMessage: output.hints.join("\n"),
        },
      },
    ],
  };
}
