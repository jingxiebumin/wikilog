import "server-only";
import type { QaRefusalReason, QaSession } from "./service";

export type QaSessionSummary = Omit<QaSession, "messages">;

export type DeepSeekUsage = {
  prompt_tokens?: number;
  completion_tokens?: number;
  reasoning_tokens?: number;
};

export type DeepSeekSseChunk = {
  content?: string;
  hasReasoningContent?: boolean;
  finishReason?: string | null;
  usage?: DeepSeekUsage;
};

export type DeepSeekSseEvent = DeepSeekSseChunk & { done: boolean };

export class DeepSeekSseParserError extends Error {
  constructor(public readonly kind: "invalid-json" | "unexpected-end", message: string) {
    super(message);
    this.name = "DeepSeekSseParserError";
  }
}

type StreamInput = ReadableStream<Uint8Array> | AsyncIterable<Uint8Array | string>;

async function* chunks(input: StreamInput): AsyncGenerator<Uint8Array> {
  if (!("getReader" in input)) {
    for await (const chunk of input as AsyncIterable<Uint8Array | string>) {
      yield typeof chunk === "string" ? new TextEncoder().encode(chunk) : chunk;
    }
    return;
  }
  const reader = (input as ReadableStream<Uint8Array>).getReader();
  try {
    for (;;) {
      const result = await reader.read();
      if (result.done) return;
      yield result.value;
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

function parseData(data: string): DeepSeekSseEvent | undefined {
  const trimmed = data.trim();
  if (!trimmed) return undefined;
  if (trimmed === "[DONE]") return { done: true };
  let payload: unknown;
  try {
    payload = JSON.parse(trimmed);
  } catch {
    throw new DeepSeekSseParserError("invalid-json", "DeepSeek SSE 数据不是有效 JSON。");
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return undefined;
  const value = payload as {
    error?: unknown;
    choices?: Array<{
      delta?: { content?: unknown; reasoning_content?: unknown };
      finish_reason?: unknown;
    }>;
    usage?: unknown;
  };
  if (value.error) throw new DeepSeekSseParserError("invalid-json", "DeepSeek SSE 返回供应商错误。");
  const choice = Array.isArray(value.choices) ? value.choices[0] : undefined;
  const rawUsage = value.usage && typeof value.usage === "object" ? value.usage as DeepSeekUsage : undefined;
  const usage = rawUsage ? {
    ...(Number.isSafeInteger(rawUsage.prompt_tokens) && rawUsage.prompt_tokens! >= 0 ? { prompt_tokens: rawUsage.prompt_tokens } : {}),
    ...(Number.isSafeInteger(rawUsage.completion_tokens) && rawUsage.completion_tokens! >= 0 ? { completion_tokens: rawUsage.completion_tokens } : {}),
    ...(Number.isSafeInteger(rawUsage.reasoning_tokens) && rawUsage.reasoning_tokens! >= 0 ? { reasoning_tokens: rawUsage.reasoning_tokens } : {}),
  } : undefined;
  return {
    done: false,
    ...(typeof choice?.delta?.content === "string" ? { content: choice.delta.content } : {}),
    ...(typeof choice?.delta?.reasoning_content === "string" && choice.delta.reasoning_content.length > 0 ? { hasReasoningContent: true } : {}),
    ...(typeof choice?.finish_reason === "string" || choice?.finish_reason === null
      ? { finishReason: choice.finish_reason as string | null }
      : {}),
    ...(usage ? { usage } : {}),
  };
}

/** Parse DeepSeek SSE while tolerating UTF-8 and network chunk boundaries. */
export async function* parseDeepSeekSse(input: StreamInput): AsyncGenerator<DeepSeekSseEvent> {
  const decoder = new TextDecoder();
  let buffer = "";
  let dataLines: string[] = [];
  let done = false;

  const flushEvent = function* (): Generator<DeepSeekSseEvent> {
    if (dataLines.length === 0) return;
    const event = parseData(dataLines.join("\n"));
    dataLines = [];
    if (!event) return;
    if (event.done) done = true;
    yield event;
  };

  for await (const chunk of chunks(input)) {
    buffer += decoder.decode(chunk, { stream: true });
    for (;;) {
      const newline = buffer.indexOf("\n");
      if (newline < 0) break;
      let line = buffer.slice(0, newline);
      buffer = buffer.slice(newline + 1);
      if (line.endsWith("\r")) line = line.slice(0, -1);
      if (line === "") {
        yield* flushEvent();
        if (done) return;
      } else if (line.startsWith(":")) {
        continue;
      } else if (line.startsWith("data:")) {
        dataLines.push(line.slice(5).replace(/^ /u, ""));
      }
      // event/id/retry and unknown fields are intentionally ignored.
    }
  }
  buffer += decoder.decode();
  if (buffer.length > 0) {
    const lines = buffer.split(/\r?\n/u);
    for (const line of lines) {
      if (line.startsWith("data:")) dataLines.push(line.slice(5).replace(/^ /u, ""));
      else if (line === "") {
        yield* flushEvent();
        if (done) return;
      }
    }
  }
  yield* flushEvent();
  if (!done) throw new DeepSeekSseParserError("unexpected-end", "DeepSeek SSE 流未正常结束。");
}

export type QaStreamEvent =
  | { type: "start"; messageId: string; sessionId: string; session?: QaSessionSummary }
  | { type: "reasoning"; state: "started" | "finished" }
  | { type: "delta"; content: string }
  | { type: "done"; messageId: string; sessionId: string; session?: QaSessionSummary; status: "succeeded" | "refused"; refusalReason?: QaRefusalReason; answer: string; citations: Array<{ articleVersionId: string; slug: string; title: string; url: string; quote: string }>; inputTokens: number; outputTokens: number }
  | { type: "error"; code: string; message: string }
  | { type: "cancelled"; messageId: string; sessionId: string };

export function encodeQaSseEvent(event: QaStreamEvent): Uint8Array {
  return new TextEncoder().encode(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
}
