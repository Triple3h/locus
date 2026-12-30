import { formatAntigravityOutput, parseAntigravityInput } from "./antigravity.js";
import { formatCodebuddyOutput, parseCodebuddyInput } from "./codebuddy.js";
import { formatCodexOutput, parseCodexInput } from "./codex.js";
import { formatQoderOutput, parseQoderInput } from "./qoder.js";
import { runHookLogic } from "./runner.js";
import type { HarnessName, HookEventName } from "./types.js";

export type { HarnessName, HookEventName, NormalizedHookInput, NormalizedHookOutput } from "./types.js";

export function isHarnessName(value: string): value is HarnessName {
  return (
    value === "qoder" ||
    value === "codex" ||
    value === "antigravity" ||
    value === "codebuddy" ||
    value === "workbuddy"
  );
}

export function isHookEventName(value: string): value is HookEventName {
  return (
    value === "session-start" ||
    value === "post-tool-use" ||
    value === "post-tool-use-failure"
  );
}

function safeParseJsonObject(raw: string): Record<string, unknown> | null {
  const trimmed = raw.trim();
  if (!trimmed) {
    return {};
  }
  try {
    const parsed = JSON.parse(trimmed);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return null;
  } catch {
    return null;
  }
}

export function handleHook(
  harness: HarnessName,
  event: HookEventName,
  rawStdin: string,
  rootDir: string,
): string {
  try {
    const payload = safeParseJsonObject(rawStdin);
    if (payload === null) {
      return "{}";
    }

    let normalized;
    if (harness === "antigravity") {
      normalized = parseAntigravityInput(event, payload);
    } else if (harness === "qoder") {
      normalized = parseQoderInput(event, payload);
    } else if (harness === "codebuddy" || harness === "workbuddy") {
      normalized = parseCodebuddyInput(event, payload, harness);
    } else {
      normalized = parseCodexInput(event, payload);
    }

    const result = runHookLogic(rootDir, normalized);

    let formatted: Record<string, unknown>;
    if (harness === "antigravity") {
      formatted = formatAntigravityOutput(event, result);
    } else if (harness === "qoder") {
      formatted = formatQoderOutput(event, result);
    } else if (harness === "codebuddy" || harness === "workbuddy") {
      formatted = formatCodebuddyOutput(event, result);
    } else {
      formatted = formatCodexOutput(event, result);
    }

    return JSON.stringify(formatted);
  } catch {
    // Hooks MUST fail-open and never block the host harness
    return "{}";
  }
}
