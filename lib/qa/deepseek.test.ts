import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { deepSeekProvider } from "./deepseek";

const input = { diagnosticsEnabled: true, modelId: "deepseek-chat", question: "没理解，再解释一下", conversationHistory: [{ question: "这篇文章讲了什么？", answer: "它介绍事务的原子性。", citations: [{ articleVersionId: "old-version", title: "数据库", url: "/articles/db", quote: "旧版本引用", availability: "changed" as const }] }], wikiPages: [{ slug: "db", title: "数据库", body: "事务组织操作。" }], sources: [{ articleVersionId: "version-id", slug: "db", title: "数据库", url: "/articles/db", contentText: "事务具备原子性。" }] };
const answer = { answer: "事务具备原子性。", refused: false, evidence_supported: true, citations: [{ sourceId: "version-id", quote: "事务具备原子性。" }] };
function response(content: string, finishReason = "stop", reasoning = "") {
  return new Response([
    `data: ${JSON.stringify({ choices: [{ delta: { content, reasoning_content: reasoning } }] })}\n\n`,
    `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: finishReason }] })}\n\n`,
    `data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 31, completion_tokens: 9 } })}\n\n`,
    "data: [DONE]\n\n",
  ].join(""));
}

beforeEach(() => {
  vi.stubEnv("QA_API_BASE", undefined);
  vi.stubEnv("QA_API_KEY", undefined);
  vi.stubEnv("QA_TEXT_MODELS", undefined);
  vi.stubEnv("DEEPSEEK_API_KEY", "server-secret");
  vi.stubEnv("DEEPSEEK_TEXT_MODELS", "deepseek-chat");
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

async function collect(input: Parameters<typeof deepSeekProvider.stream>[0]) {
  const chunks = [];
  for await (const chunk of deepSeekProvider.stream(input)) chunks.push(chunk);
  return chunks;
}

describe("DeepSeek provider SSE protocol", () => {
  it.each([
    ["https://api.deepseek.com", "https://api.deepseek.com/chat/completions", true],
    ["https://api.deepseek.com/", "https://api.deepseek.com/chat/completions", true],
    ["https://api.dl.new/v1", "https://api.dl.new/v1/chat/completions", false],
    ["https://api.dl.new/v1/", "https://api.dl.new/v1/chat/completions", false],
  ])("sends the configured provider request for %s", async (base, endpoint, official) => {
    const modelId = official ? "deepseek-chat" : "deepseek/deepseek-v4.1-flash-1214";
    vi.stubEnv("QA_API_BASE", base);
    vi.stubEnv("QA_API_KEY", "qa-secret");
    vi.stubEnv("QA_TEXT_MODELS", modelId);
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(response(JSON.stringify(answer)));
    vi.stubGlobal("fetch", fetchMock);

    const result = await collect({ ...input, modelId, thinkingMode: "enabled" });

    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(endpoint, expect.objectContaining({
      method: "POST",
      headers: { authorization: "Bearer qa-secret", "content-type": "application/json" },
    }));
    const body = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
    expect(body).toMatchObject({
      model: modelId,
      stream: true,
      stream_options: { include_usage: true },
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: expect.stringContaining("输出 JSON 对象") },
        { role: "user", content: expect.stringContaining("事务具备原子性。") },
      ],
    });
    if (official) expect(body.thinking).toEqual({ type: "enabled" });
    else expect(body).not.toHaveProperty("thinking");
    expect(result).toContainEqual({ usage: { prompt_tokens: 31, completion_tokens: 9 }, done: false });
  });

  it.each([undefined, "disabled", "enabled"] as const)("explicitly sets thinking=%s and streams content, usage and safe reasoning metadata", async (thinkingMode) => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(response(JSON.stringify(answer), "stop", "private reasoning"));
    vi.stubGlobal("fetch", fetchMock);
    const result = await collect({ ...input, thinkingMode });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith("https://api.deepseek.com/chat/completions", expect.objectContaining({
      headers: expect.objectContaining({ authorization: "Bearer server-secret" }), signal: expect.any(AbortSignal),
    }));
    expect(result).toEqual([
      { content: JSON.stringify(answer), hasReasoningContent: true, done: false },
      { finishReason: "stop", done: false },
      { usage: { prompt_tokens: 31, completion_tokens: 9 }, done: false },
    ]);
    expect(JSON.stringify(result)).not.toMatch(/server-secret|private reasoning/u);
    const body = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
    expect(body).toMatchObject({ stream: true, stream_options: { include_usage: true }, response_format: { type: "json_object" }, thinking: { type: thinkingMode ?? "disabled" } });
    expect(body).not.toHaveProperty("max_tokens");
    expect(body.messages[1].content).toContain("事务具备原子性");
    expect(body.messages[0].content).toContain("只帮助理解指代与问题背景，不是事实证据");
    expect(JSON.parse(body.messages[1].content)).toMatchObject({
      question: "没理解，再解释一下",
      conversationHistory: [{ question: "这篇文章讲了什么？", answer: "它介绍事务的原子性。", citations: [] }],
      sources: [{ id: "version-id", text: "事务具备原子性。" }],
    });
  });

  it("serializes only explicitly current historical citations while retaining the complete turn background", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(response(JSON.stringify(answer)));
    vi.stubGlobal("fetch", fetchMock);
    const historicalTurn = {
      question: "事务是什么？", answer: "事务保证操作一致。", citations: [
        { articleVersionId: "current", title: "当前文章", url: "/articles/current", quote: "current quote", availability: "current" as const },
        { articleVersionId: "changed", title: "已更新文章", url: "/articles/changed", quote: "changed private quote", availability: "changed" as const },
        { articleVersionId: "unavailable", title: "已下架文章", url: "/articles/unavailable", quote: "unavailable private quote", availability: "unavailable" as const },
        { articleVersionId: "unknown", title: "状态未知文章", url: "/articles/unknown", quote: "unknown private quote" },
      ],
    };

    await collect({ ...input, conversationHistory: [historicalTurn] });

    const body = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
    const sentHistory = JSON.parse(body.messages[1].content).conversationHistory;
    expect(sentHistory).toEqual([{
      question: historicalTurn.question, answer: historicalTurn.answer,
      citations: [{ title: "当前文章", url: "/articles/current", quote: "current quote", availability: "current" }],
    }]);
    expect(body.messages[1].content).not.toMatch(/changed private quote|unavailable private quote|unknown private quote/u);
  });

  it("sanitizes network failures and does not retry", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockRejectedValue(Object.assign(new Error("server-secret private answer Cookie=private"), { code: "private code" }));
    vi.stubGlobal("fetch", fetchMock);
    const logger = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(collect(input)).rejects.toMatchObject({ code: "network" });
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(logger).toHaveBeenCalledWith("[admin-qa] DeepSeek provider request failed", { kind: "network" });
  });

  it.each([["empty-content", " ", "stop"], ["incomplete-response", JSON.stringify(answer), "server-secret"], ["finish-reason-length", JSON.stringify(answer), "length"]])("rejects %s with safe metadata and no retries", async (code, content, finishReason) => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(response(content, finishReason, "private reasoning"));
    vi.stubGlobal("fetch", fetchMock);
    const logger = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(collect(input)).rejects.toMatchObject({ code });
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(JSON.stringify(logger.mock.calls)).not.toMatch(/server-secret|private reasoning|事务具备原子性|事务有什么特性/);
  });
});
