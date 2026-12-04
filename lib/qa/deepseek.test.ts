import { afterEach, describe, expect, it, vi } from "vitest";
import { deepSeekProvider, DeepSeekProviderError } from "./deepseek";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("DeepSeek provider", () => {
  it("makes one server-side request and returns parsed answer with token usage", async () => {
    vi.stubEnv("DEEPSEEK_API_KEY", "server-secret");
    vi.stubEnv("DEEPSEEK_TEXT_MODELS", "deepseek-chat");
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({
      choices: [{ message: { content: JSON.stringify({
        answer: "事务具备原子性。",
        refused: false,
        evidence_supported: true,
        citations: [{ sourceId: "version-id", quote: "事务具备原子性。" }],
      }) } }],
      usage: { prompt_tokens: 31, completion_tokens: 9 },
    }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await deepSeekProvider.complete({
      modelId: "deepseek-chat",
      question: "事务有什么特性？",
      wikiPages: [{ slug: "transactions", title: "数据库事务", body: "事务是一组数据库操作的组织方式。" }],
      sources: [{ articleVersionId: "version-id", slug: "db", title: "数据库", url: "/articles/db", contentText: "事务具备原子性。" }],
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith("https://api.deepseek.com/chat/completions", expect.objectContaining({
      headers: expect.objectContaining({ authorization: "Bearer server-secret" }),
      signal: expect.any(AbortSignal),
    }));
    expect(JSON.stringify(result)).not.toContain("server-secret");
    expect(result).toMatchObject({
      inputTokens: 31,
      outputTokens: 9,
      finishReason: null,
      hasContent: true,
      hasReasoningContent: false,
      citations: [{ sourceId: "version-id" }],
    });
    const body = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
    expect(body.max_tokens).toBeUndefined();
    expect(body.thinking).toEqual({ type: "disabled" });
    expect(body.messages[1].content).toContain("数据库事务");
    expect(body.messages[1].content).toContain("事务具备原子性");
  });

  it("sends enabled thinking explicitly", async () => {
    vi.stubEnv("DEEPSEEK_API_KEY", "server-secret");
    vi.stubEnv("DEEPSEEK_TEXT_MODELS", "deepseek-chat");
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({
      choices: [{ message: { content: JSON.stringify({
        answer: "回答",
        refused: true,
        evidence_supported: false,
        citations: [],
      }) }, finish_reason: "stop" }],
      usage: { prompt_tokens: 2, completion_tokens: 3 },
    }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    await deepSeekProvider.complete({
      modelId: "deepseek-chat",
      question: "问题",
      wikiPages: [],
      sources: [],
      thinkingMode: "enabled",
    });

    const body = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
    expect(body.thinking).toEqual({ type: "enabled" });
    expect(body.max_tokens).toBeUndefined();
    expect(body.stream).toBeUndefined();
  });

  it("logs upstream HTTP status and a redacted response body without retrying", async () => {
    vi.stubEnv("DEEPSEEK_API_KEY", "server-secret");
    vi.stubEnv("DEEPSEEK_TEXT_MODELS", "deepseek-chat");
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(new Response(
      JSON.stringify({ error: { message: "server-secret provider detail question-private article-private answer-private reasoning-private" } }),
      { status: 500 },
    ));
    vi.stubGlobal("fetch", fetchMock);
    const logger = vi.spyOn(console, "error").mockImplementation(() => {});

    await expect(deepSeekProvider.complete({
      modelId: "deepseek-chat",
      question: "question-private",
      wikiPages: [],
      sources: [{ articleVersionId: "version", slug: "article", title: "title", url: "/articles/article", contentText: "article-private" }],
    })).rejects.toThrow("问答服务暂时不可用。");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(logger).toHaveBeenCalledWith("[admin-qa] DeepSeek provider request failed", {
      kind: "http",
      status: 500,
      statusText: "",
      responseBodyLength: expect.any(Number),
      responseBodyIsJson: true,
    });
    expect(JSON.stringify(logger.mock.calls)).not.toContain("server-secret");
    expect(JSON.stringify(logger.mock.calls)).not.toContain("question-private");
    expect(JSON.stringify(logger.mock.calls)).not.toContain("article-private");
    expect(JSON.stringify(logger.mock.calls)).not.toContain("answer-private");
    expect(JSON.stringify(logger.mock.calls)).not.toContain("reasoning-private");
  });

  it("logs network error details without exposing the API key", async () => {
    vi.stubEnv("DEEPSEEK_API_KEY", "server-secret");
    vi.stubEnv("DEEPSEEK_TEXT_MODELS", "deepseek-chat");
    const fetchMock = vi.fn<typeof fetch>().mockRejectedValue(Object.assign(new Error("socket failed for server-secret"), { code: "ECONNRESET" }));
    vi.stubGlobal("fetch", fetchMock);
    const logger = vi.spyOn(console, "error").mockImplementation(() => {});

    await expect(deepSeekProvider.complete({
      modelId: "deepseek-chat",
      question: "question-private",
      wikiPages: [],
      sources: [],
    })).rejects.toThrow("问答服务暂时不可用。");

    expect(logger).toHaveBeenCalledWith("[admin-qa] DeepSeek provider request failed", {
      kind: "network",
      errorName: "Error",
      errorMessage: "socket failed for <REDACTED>",
      errorCode: "ECONNRESET",
    });
  });

  it("reports finish_reason=length as a typed incomplete result", async () => {
    vi.stubEnv("DEEPSEEK_API_KEY", "server-secret");
    vi.stubEnv("DEEPSEEK_TEXT_MODELS", "deepseek-flash");
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({
      model: "deepseek-flash",
      choices: [{
        message: { content: "", reasoning_content: "private reasoning text" },
        finish_reason: "length",
      }],
      usage: { prompt_tokens: 4390, completion_tokens: 1200, reasoning_tokens: 1200 },
    }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const logger = vi.spyOn(console, "error").mockImplementation(() => {});

    const error = await deepSeekProvider.complete({
      modelId: "deepseek-flash",
      question: "问题",
      wikiPages: [],
      sources: [],
    }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(DeepSeekProviderError);
    expect(error).toMatchObject({ kind: "finish-reason-length" });

    expect(logger).toHaveBeenCalledWith("[admin-qa] DeepSeek provider request failed", {
      kind: "finish-reason-length",
      status: 200,
      statusText: "",
      model: "deepseek-flash",
      finishReason: "length",
      hasContent: false,
      hasReasoningContent: true,
      usage: { prompt_tokens: 4390, completion_tokens: 1200, reasoning_tokens: 1200 },
    });
    expect(JSON.stringify(logger.mock.calls)).not.toContain("private reasoning text");
  });

  it("reports empty content separately from a length-limited response", async () => {
    vi.stubEnv("DEEPSEEK_API_KEY", "server-secret");
    vi.stubEnv("DEEPSEEK_TEXT_MODELS", "deepseek-chat");
    vi.stubGlobal("fetch", vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({
      choices: [{ message: { content: "", reasoning_content: "private reasoning" }, finish_reason: "stop" }],
      usage: { prompt_tokens: 4, completion_tokens: 0 },
    }), { status: 200 })));
    const logger = vi.spyOn(console, "error").mockImplementation(() => {});

    const error = await deepSeekProvider.complete({
      modelId: "deepseek-chat",
      question: "问题",
      wikiPages: [],
      sources: [],
    }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(DeepSeekProviderError);
    expect(error).toMatchObject({ kind: "empty-content" });
    expect(logger).toHaveBeenCalledWith("[admin-qa] DeepSeek provider request failed", expect.objectContaining({
      kind: "empty-content",
      hasContent: false,
      hasReasoningContent: true,
    }));
  });

  it("reports malformed model JSON with a typed error and safe diagnostics", async () => {
    vi.stubEnv("DEEPSEEK_API_KEY", "server-secret");
    vi.stubEnv("DEEPSEEK_TEXT_MODELS", "deepseek-chat");
    vi.stubGlobal("fetch", vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({
      choices: [{ message: { content: "{not-json", reasoning_content: "private reasoning" }, finish_reason: "stop" }],
      usage: { prompt_tokens: 4, completion_tokens: 2 },
    }), { status: 200 })));
    const logger = vi.spyOn(console, "error").mockImplementation(() => {});

    const error = await deepSeekProvider.complete({
      modelId: "deepseek-chat",
      question: "问题",
      wikiPages: [],
      sources: [],
    }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(DeepSeekProviderError);
    expect(error).toMatchObject({ kind: "invalid-model-json" });
    expect(JSON.stringify(logger.mock.calls)).not.toContain("private reasoning");
  });

  it("suppresses provider diagnostics when the server setting is disabled", async () => {
    vi.stubEnv("DEEPSEEK_API_KEY", "server-secret");
    vi.stubEnv("DEEPSEEK_TEXT_MODELS", "deepseek-chat");
    vi.stubGlobal("fetch", vi.fn<typeof fetch>().mockResolvedValue(new Response("{}", { status: 500 })));
    const logger = vi.spyOn(console, "error").mockImplementation(() => {});

    await expect(deepSeekProvider.complete({
      modelId: "deepseek-chat",
      question: "private question",
      wikiPages: [],
      sources: [],
      diagnosticsEnabled: false,
    })).rejects.toThrow("问答服务暂时不可用。");
    expect(logger).not.toHaveBeenCalled();
  });
});
