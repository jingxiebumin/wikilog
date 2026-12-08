import { describe, expect, it, vi } from "vitest";
import type { Session } from "@/lib/auth/types";
import { createQaService, type QaRepository, type QaProvider } from "./service";
import type { DeepSeekSseChunk, QaStreamEvent } from "./sse";
import { createQaSseResponse } from "./stream-route";

const admin = { id: "admin", role: "admin", status: "active", passwordResetRequired: false } as Session;
const source = { articleVersionId: "version", slug: "article", title: "文章", url: "/articles/article", contentText: "事务保证一致性。" };
const answer = { answer: "事务保证一致性。", refused: false, evidence_supported: true, citations: [{ sourceId: "version", quote: "事务保证一致性。" }] };

function fixture(stream: NonNullable<QaProvider["stream"]>) {
  const repository: QaRepository = {
    getSessionSummary: vi.fn(async () => undefined), getSession: vi.fn(async () => undefined), listSessions: vi.fn(async () => []), deleteSession: vi.fn(async () => undefined),
    updateThinkingMode: vi.fn(async () => true),
    beginQuestion: vi.fn(async () => ({ allowed: true, messageId: "message", sessionId: "session" })),
    waitForTurn: vi.fn(async () => true), searchPublishedSources: vi.fn(async () => [source]), findPublishedSources: vi.fn(async () => []),
    settleQuestion: vi.fn(async () => true),
  };
  const service = createQaService({ repository, provider: { stream }, wikiSearch: vi.fn(async () => []), enabled: true });
  return { repository, service };
}
async function collect(stream: AsyncIterable<QaStreamEvent>) {
  const events = [];
  for await (const event of stream) events.push(event);
  return events;
}
async function* result(content: string, finishReason = "stop"): AsyncGenerator<DeepSeekSseChunk> {
  yield { content };
  yield { finishReason };
  yield { usage: { prompt_tokens: 2, completion_tokens: 3 }, finishReason: null };
}

describe("streaming Q&A finalization", () => {
  it("waits for completion before recording a success and preserves the last non-null finish reason", async () => {
    const { service, repository } = fixture(() => result(JSON.stringify(answer)));
    const iterator = service.askStream(admin, { question: "问题" });
    expect((await iterator.next()).value).toMatchObject({ type: "start" });
    expect((await iterator.next()).value).toMatchObject({ type: "delta", content: answer.answer });
    expect(repository.settleQuestion).not.toHaveBeenCalled();
    expect((await iterator.next()).value).toMatchObject({ type: "done", status: "succeeded", inputTokens: 2, outputTokens: 3 });
    await iterator.return(undefined);
    expect(repository.settleQuestion).toHaveBeenCalledOnce();
  });

  it.each([
    ["invalid-model-json", "{"],
    ["empty-content", ""],
    ["invalid-model-answer", JSON.stringify({ ...answer, refused: undefined })],
    ["invalid-model-answer", JSON.stringify({ ...answer, citations: [null] })],
  ])("does not count %s", async (code, content) => {
    const { service, repository } = fixture(() => result(content));
    const events = await collect(service.askStream(admin, { question: "问题" }));
    expect(events.at(-1)).toMatchObject({ type: "error", code });
    expect(repository.settleQuestion).toHaveBeenCalledWith(expect.objectContaining({ status: "failed" }));
    expect(events.some(({ type }) => type === "done")).toBe(false);
  });

  it.each([undefined, { prompt_tokens: 1 }, { prompt_tokens: -1, completion_tokens: 2 }, { prompt_tokens: 1, completion_tokens: 0.5 }])("does not count an otherwise valid stream with invalid usage: %j", async (usage) => {
    const { service, repository } = fixture(async function* () {
      yield { content: JSON.stringify(answer), finishReason: "stop", usage };
    });
    expect((await collect(service.askStream(admin, { question: "问题" }))).at(-1)).toMatchObject({ type: "error", code: "incomplete-response" });
    expect(repository.settleQuestion).toHaveBeenCalledWith(expect.objectContaining({ status: "failed" }));
  });

  it.each(["length", null, "content_filter"])("does not count finish_reason=%s", async (finishReason) => {
    const { service, repository } = fixture(async function* () {
      yield { content: JSON.stringify(answer), finishReason, usage: { prompt_tokens: 1, completion_tokens: 1 } };
    });
    expect((await collect(service.askStream(admin, { question: "问题" }))).at(-1)).toMatchObject({ type: "error", code: finishReason === "length" ? "finish-reason-length" : "incomplete-response" });
    expect(repository.settleQuestion).not.toHaveBeenCalledWith(expect.objectContaining({ status: "succeeded" }));
  });

  it("sends a refusal without citations if the repository finds a changed source at commit", async () => {
    const { service, repository } = fixture(() => result(JSON.stringify(answer)));
    vi.mocked(repository.settleQuestion).mockResolvedValue("sources_changed");
    expect((await collect(service.askStream(admin, { question: "问题" }))).at(-1)).toMatchObject({ type: "done", status: "refused", refusalReason: "invalid_citation", answer: "来源文章已发生变化，请重新提问。", citations: [] });
  });

  it.each([
    [{ sourceId: "invented-version", quote: source.contentText }],
    [{ sourceId: "version", quote: "伪造原文" }],
    [...answer.citations, { sourceId: "invented-version", quote: source.contentText }],
  ])("refuses invalid or mixed citations: %j", async (...citations) => {
    const { service, repository } = fixture(() => result(JSON.stringify({ ...answer, citations })));
    expect((await collect(service.askStream(admin, { question: "问题" }))).at(-1)).toMatchObject({ type: "done", status: "refused", refusalReason: "invalid_citation", answer: expect.stringContaining("引用校验"), citations: [] });
    expect(repository.settleQuestion).toHaveBeenCalledWith(expect.objectContaining({ status: "refused", refusalReason: "invalid_citation", citations: [] }));
  });

  it("persists and emits a model evidence refusal reason", async () => {
    const { service, repository } = fixture(() => result(JSON.stringify({ ...answer, refused: true, evidence_supported: false, citations: [] })));
    expect((await collect(service.askStream(admin, { question: "问题" }))).at(-1)).toMatchObject({ type: "done", status: "refused", refusalReason: "insufficient_evidence" });
    expect(repository.settleQuestion).toHaveBeenCalledWith(expect.objectContaining({ status: "refused", refusalReason: "insufficient_evidence" }));
  });

  it("records timeouts without consuming quota", async () => {
    const { service, repository } = fixture(async function* () {
      yield { content: '{"answer":"部分' };
      throw new DOMException("upstream private data", "TimeoutError");
    });
    expect((await collect(service.askStream(admin, { question: "问题" }))).at(-1)).toMatchObject({ type: "error", code: "TIMEOUT" });
    expect(repository.settleQuestion).toHaveBeenCalledWith(expect.objectContaining({ status: "timed_out" }));
  });

  it("settles on consumer return at a delta boundary", async () => {
    const { service, repository } = fixture(() => result(JSON.stringify(answer)));
    const iterator = service.askStream(admin, { question: "问题" });
    await iterator.next();
    await iterator.next();
    await iterator.return(undefined);
    expect(repository.settleQuestion).toHaveBeenCalledWith(expect.objectContaining({ status: "failed" }));
  });

  it("handles retrieval errors after start and hides arbitrary error codes", async () => {
    const { service, repository } = fixture(() => result(JSON.stringify(answer)));
    vi.mocked(repository.searchPublishedSources).mockRejectedValue(Object.assign(new Error("private"), { code: "private-code" }));
    const events = await collect(service.askStream(admin, { question: "问题" }));
    expect(events.at(-1)).toMatchObject({ type: "error", code: "MODEL_UNAVAILABLE" });
    expect(JSON.stringify(events)).not.toContain("private");
    expect(repository.settleQuestion).toHaveBeenCalledWith(expect.objectContaining({ status: "failed" }));
  });

  it("does not consume quota when cancelled after the last provider chunk", async () => {
    const abort = new AbortController();
    const { service, repository } = fixture(async function* () {
      yield* result(JSON.stringify(answer));
      abort.abort();
    });
    expect((await collect(service.askStream(admin, { question: "问题" }, abort.signal))).at(-1)).toMatchObject({ type: "cancelled" });
    expect(repository.settleQuestion).toHaveBeenCalledWith(expect.objectContaining({ status: "failed" }));
  });

  it("keeps permission and session ownership checks before model work", async () => {
    const stream = vi.fn(() => result(JSON.stringify(answer)));
    const { service, repository } = fixture(stream);
    await expect(collect(service.askStream({ ...admin, role: "reader" }, { question: "问题" }))).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(repository.beginQuestion).not.toHaveBeenCalled();
    vi.mocked(repository.beginQuestion).mockRejectedValue(new Error("session not owned"));
    await expect(collect(service.askStream(admin, { sessionId: "other-session", question: "问题" }))).rejects.toThrow();
    expect(stream).not.toHaveBeenCalled();
  });

  it("records a failed message when the browser cancels a response during a pending provider read", async () => {
    const abort = new AbortController();
    let receivedSignal: AbortSignal | undefined;
    const { service, repository } = fixture(async function* (input) {
      receivedSignal = input.signal;
      yield { content: '{"answer":"正在回答' };
      await new Promise<void>((_, reject) => {
        input.signal!.addEventListener("abort", () => reject(input.signal!.reason), { once: true });
      });
    });
    const response = await createQaSseResponse(service.askStream(admin, { question: "问题" }, abort.signal), abort);
    const reader = response.body!.getReader();
    await reader.read();
    await reader.read();
    await reader.cancel();
    expect(receivedSignal?.aborted).toBe(true);
    expect(repository.settleQuestion).toHaveBeenCalledWith(expect.objectContaining({ status: "failed" }));
    expect(repository.settleQuestion).not.toHaveBeenCalledWith(expect.objectContaining({ status: "succeeded" }));
  });
});
