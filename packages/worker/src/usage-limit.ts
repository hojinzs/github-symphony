// Preserve the structured reason across the existing string error channel.
// Codex can report it on error, turn/failed, or a failed turn/completed.
export function usageLimitError(params: unknown): string | null {
  if (!params || typeof params !== "object") return null;
  const envelope = params as Record<string, unknown>;
  const turn = envelope.turn as Record<string, unknown> | undefined;
  const error = (turn?.error ?? envelope.error ?? envelope) as Record<
    string,
    unknown
  >;
  if (error.codexErrorInfo !== "usageLimitExceeded") return null;
  return JSON.stringify({
    codexErrorInfo: error.codexErrorInfo,
    message: error.message ?? envelope.message,
    resetsAt: error.resetsAt ?? envelope.resetsAt,
  });
}
