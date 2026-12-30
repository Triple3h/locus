export type HarnessName = "qoder" | "codex" | "antigravity" | "codebuddy" | "workbuddy";
export type HookEventName = "session-start" | "post-tool-use" | "post-tool-use-failure";

export interface NormalizedHookInput {
  harness: HarnessName;
  event: HookEventName;
  sessionId: string;
  cwd: string;
  workspacePaths: string[];
  toolError?: string;
}

export interface NormalizedHookOutput {
  /** Concise hint lines to inject; empty array means 0-token silent pass-through */
  hints: string[];
}
