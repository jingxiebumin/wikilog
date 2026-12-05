import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { deepSeekProvider } from "./deepseek";

const input = { diagnosticsEnabled: true, modelId: "deepseek-chat", question: "private question", wikiPages: [], sources: [] };
const encode = (data: unknown) => new TextEncoder().encode(`data: ${JSON.stringify(data)}\n\n`);

beforeEach(() => {
  vi.stubEnv("DEEPSEEK_API_KEY", "server-secret");
  vi.stubEnv("DEEPSEEK_TEXT_MODELS", "deepseek-chat");
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("DeepSeek streaming transport", () => {
  it("aborts upstream fetch and pending body reads on browser cancellation", async () => {
    const cancelled = vi.fn();
    const body = new ReadableStream<Uint8Array>({
      start(controller) { controller.enqueue(encode({ choices: [{ delta: { content: "{" } }] })); },
      cancel: cancelled,
    });
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(new Response(body));
    vi.stubGlobal("fetch", fetchMock);
    const abort = new AbortController();
    const iterator = deepSeekProvider.stream!({ ...input, signal: abort.signal })[Symbol.asyncIterator]();
    await iterator.next();
    const pending = iterator.next();
    abort.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(fetchMock.mock.calls[0][1]?.signal?.aborted).toBe(true);
    expect(cancelled).toHaveBeenCalledOnce();
  });

  it("keeps the configured timeout active even with an external abort signal", async () => {
    const body = new ReadableStream<Uint8Array>({
      start(controller) { controller.enqueue(encode({ choices: [{ delta: { content: "{" } }] })); },
    });
    vi.stubGlobal("fetch", vi.fn<typeof fetch>().mockResolvedValue(new Response(body)));
    const iterator = deepSeekProvider.stream!({ ...input, signal: new AbortController().signal, timeoutMs: 20 })[Symbol.asyncIterator]();
    await iterator.next();
    await expect(iterator.next()).rejects.toMatchObject({ name: "TimeoutError" });
  });

  it("rejects a disconnected stream even if its JSON and finish_reason looked complete", async () => {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encode({ choices: [{ delta: { content: '{"answer":"回答"}' }, finish_reason: "stop" }] }));
        controller.close();
      },
    });
    vi.stubGlobal("fetch", vi.fn<typeof fetch>().mockResolvedValue(new Response(body)));
    vi.spyOn(console, "error").mockImplementation(() => {});
    const iterator = deepSeekProvider.stream!(input)[Symbol.asyncIterator]();
    await iterator.next();
    await expect(iterator.next()).rejects.toMatchObject({ code: "incomplete-response" });
  });

  it("reports length termination even when content is valid JSON and never logs private data", async () => {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encode({ choices: [{ delta: { content: '{"answer":"private answer"}', reasoning_content: "private reasoning" }, finish_reason: "length" }] }));
        controller.enqueue(new TextEncoder().encode("data: [DONE]\n\n"));
        controller.close();
      },
    });
    vi.stubGlobal("fetch", vi.fn<typeof fetch>().mockResolvedValue(new Response(body)));
    const logger = vi.spyOn(console, "error").mockImplementation(() => {});
    const iterator = deepSeekProvider.stream!(input)[Symbol.asyncIterator]();
    await iterator.next();
    await expect(iterator.next()).rejects.toMatchObject({ code: "finish-reason-length" });
    expect(logger).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ finishReason: "length", hasContent: true, hasReasoningContent: true }));
    expect(JSON.stringify(logger.mock.calls)).not.toMatch(/private|server-secret/u);
  });

  it.each([true, false])("uses safe HTTP diagnostics only when enabled=%s", async (diagnosticsEnabled) => {
    vi.stubGlobal("fetch", vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({
      error: { message: "server-secret private question private answer private reasoning Cookie=session-secret" },
    }), { status: 429, statusText: "private status" })));
    const logger = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(deepSeekProvider.stream!({ ...input, diagnosticsEnabled })[Symbol.asyncIterator]().next()).rejects.toMatchObject({ code: "http" });
    expect(logger).toHaveBeenCalledTimes(diagnosticsEnabled ? 1 : 0);
    expect(JSON.stringify(logger.mock.calls)).not.toMatch(/private|server-secret|session-secret/u);
    if (diagnosticsEnabled) expect(logger).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ status: 429 }));
  });
});
