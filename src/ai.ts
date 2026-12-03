// Workers AI (free daily allowance on Cloudflare): reads replies for a clear yes or no.
export interface WorkersAi {
  run(
    model: string,
    input: { messages: { role: string; content: string }[]; max_tokens: number; response_format?: unknown },
  ): Promise<unknown>;
}

/** The JSON object in a Workers AI answer, whether it came back parsed or as text. */
export function jsonOf(result: unknown): Record<string, unknown> | null {
  let value: unknown = result && typeof result === "object" && "response" in result ? result.response : undefined;
  if (typeof value === "string") {
    try {
      value = JSON.parse(/\{[\s\S]*\}/.exec(value)?.[0] ?? "null");
    } catch {
      return null;
    }
  }
  return value && typeof value === "object" ? { ...value } : null;
}
