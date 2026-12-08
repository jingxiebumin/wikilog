import type { QaSessionSummary, QaStreamEvent } from "./sse";
import { isQaRefusalReason } from "./refusal";

function readSessionSummary(value: unknown, sessionId: string): QaSessionSummary | undefined {
  if (!value || typeof value !== "object") return undefined;
  const item = value as Record<string, unknown>;
  if (item.id !== sessionId || typeof item.title !== "string" || !item.title.trim()
    || typeof item.createdAt !== "string" || !Number.isFinite(Date.parse(item.createdAt))
    || typeof item.updatedAt !== "string" || !Number.isFinite(Date.parse(item.updatedAt))
    || (item.lastQuestionAt !== null && (typeof item.lastQuestionAt !== "string" || !Number.isFinite(Date.parse(item.lastQuestionAt))))) return undefined;
  return { id: sessionId, title: item.title, createdAt: item.createdAt, updatedAt: item.updatedAt,
    lastQuestionAt: item.lastQuestionAt as string | null,
    ...(item.titleSource === "ai" || item.titleSource === "fallback" || item.titleSource === "legacy" ? { titleSource: item.titleSource } : {}),
    ...(item.thinkingMode === "enabled" || item.thinkingMode === "disabled" ? { thinkingMode: item.thinkingMode } : {}),
    ...(item.articleScope && typeof item.articleScope === "object"
      && typeof (item.articleScope as Record<string, unknown>).articleId === "string"
      && typeof (item.articleScope as Record<string, unknown>).title === "string"
      && typeof (item.articleScope as Record<string, unknown>).available === "boolean"
      ? { articleScope: {
        articleId: (item.articleScope as Record<string, unknown>).articleId as string,
        title: (item.articleScope as Record<string, unknown>).title as string,
        available: (item.articleScope as Record<string, unknown>).available as boolean,
      } } : {}) };
}

export class QaClientStreamError extends Error {
  constructor(public readonly code = "STREAM_INTERRUPTED") {
    super(qaStreamErrorMessage(code));
    this.name = "QaClientStreamError";
  }
}

export function qaStreamErrorMessage(code: string): string {
  switch (code) {
    case "TIMEOUT": return "请求超时，请主动重试。";
    case "finish-reason-length": return "回答未能完整生成，请主动重试。";
    case "RATE_LIMITED": return "今日成功回答次数已用完。";
    case "UNAUTHORIZED": return "登录状态已失效或没有问答权限，请重新登录。";
    case "STREAM_INTERRUPTED": return "连接已中断，回答未完成，请主动重试。";
    default: return "问答暂时无法完成，请稍后重试。";
  }
}

// Runtime checks deliberately pick only protocol fields. Upstream reasoning/error text is never rendered.
function parseEvent(name: string, data: string): QaStreamEvent | undefined {
  let parsed: unknown;
  try { parsed = JSON.parse(data); } catch { throw new QaClientStreamError(); }
  if (!parsed || typeof parsed !== "object") throw new QaClientStreamError();
  const value = parsed as Record<string, unknown>;
  if (value.type !== name) throw new QaClientStreamError();
  switch (name) {
    case "start":
    case "cancelled":
      if (typeof value.sessionId !== "string" || typeof value.messageId !== "string") throw new QaClientStreamError();
      if (name === "start") {
        const session = readSessionSummary(value.session, value.sessionId);
        return { type: name, sessionId: value.sessionId, messageId: value.messageId, ...(session ? { session } : {}) };
      }
      return { type: name, sessionId: value.sessionId, messageId: value.messageId };
    case "reasoning":
      if (value.state !== "started" && value.state !== "finished") throw new QaClientStreamError();
      return { type: "reasoning", state: value.state };
    case "delta":
      if (typeof value.content !== "string") throw new QaClientStreamError();
      return { type: "delta", content: value.content };
    case "error": {
      const code = typeof value.code === "string" ? value.code : "MODEL_UNAVAILABLE";
      return { type: "error", code, message: qaStreamErrorMessage(code) };
    }
    case "done": {
      if (typeof value.messageId !== "string" || typeof value.sessionId !== "string"
        || (value.status !== "succeeded" && value.status !== "refused") || typeof value.answer !== "string"
        || !Array.isArray(value.citations) || typeof value.inputTokens !== "number" || typeof value.outputTokens !== "number") throw new QaClientStreamError();
      const citations = value.citations.map((item: unknown) => {
        if (!item || typeof item !== "object") throw new QaClientStreamError();
        const citation = item as Record<string, unknown>;
        if (!["articleVersionId", "slug", "title", "url", "quote"].every((field) => typeof citation[field] === "string")
          || !/^\/articles\/[a-zA-Z0-9_-]+(?:\?version=[a-zA-Z0-9_-]+)?$/u.test(citation.url as string)) throw new QaClientStreamError();
        return { articleVersionId: citation.articleVersionId as string, slug: citation.slug as string,
          title: citation.title as string, url: citation.url as string, quote: citation.quote as string };
      });
      const session = readSessionSummary(value.session, value.sessionId);
      const refusalReason = value.status === "refused" && isQaRefusalReason(value.refusalReason) ? value.refusalReason : undefined;
      return { type: "done", messageId: value.messageId, sessionId: value.sessionId, status: value.status,
        ...(session ? { session } : {}),
        ...(refusalReason ? { refusalReason } : {}),
        answer: value.answer, citations, inputTokens: value.inputTokens, outputTokens: value.outputTokens };
    }
    default: return undefined;
  }
}

/** Decode browser SSE responses across UTF-8/network boundaries; a terminal event is required. */
export async function* readQaStream(response: Response, signal: AbortSignal): AsyncGenerator<QaStreamEvent> {
  if (!response.ok) throw new QaClientStreamError(response.status === 429 ? "RATE_LIMITED"
    : response.status === 401 || response.status === 403 || response.status === 404 ? "UNAUTHORIZED" : "MODEL_UNAVAILABLE");
  if (!response.headers.get("content-type")?.includes("text/event-stream") || !response.body) throw new QaClientStreamError();
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const cancel = () => { void reader.cancel().catch(() => undefined); };
  signal.addEventListener("abort", cancel, { once: true });
  let buffer = "";
  let eventName = "";
  let data: string[] = [];
  let started = false;
  let identity: { messageId: string; sessionId: string } | undefined;
  try {
    for (;;) {
      signal.throwIfAborted();
      const chunk = await reader.read();
      signal.throwIfAborted();
      buffer += chunk.done ? decoder.decode() : decoder.decode(chunk.value, { stream: true });
      for (;;) {
        const newline = buffer.indexOf("\n");
        if (newline < 0) break;
        const line = buffer.slice(0, newline).replace(/\r$/u, "");
        buffer = buffer.slice(newline + 1);
        if (!line) {
          const event = data.length ? parseEvent(eventName, data.join("\n")) : undefined;
          eventName = "";
          data = [];
          if (!event) continue;
          if (event.type === "start") {
            if (started) throw new QaClientStreamError();
            started = true;
            identity = event;
          } else if (!started) throw new QaClientStreamError();
          if ((event.type === "done" || event.type === "cancelled")
            && (event.messageId !== identity?.messageId || event.sessionId !== identity.sessionId)) throw new QaClientStreamError();
          yield event;
          if (event.type === "done" || event.type === "error" || event.type === "cancelled") return;
        } else if (line.startsWith("event:")) eventName = line.slice(6).trim();
        else if (line.startsWith("data:")) data.push(line.slice(5).replace(/^ /u, ""));
      }
      if (chunk.done) throw new QaClientStreamError();
    }
  } finally {
    signal.removeEventListener("abort", cancel);
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}
