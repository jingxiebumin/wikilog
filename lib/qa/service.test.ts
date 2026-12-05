import { describe, expect, it, vi } from "vitest";
import type { Session } from "@/lib/auth/types";
import { createQaService, type QaProvider, type QaRepository, type QaWikiPage } from "./service";
import { QA_SETTINGS_DEFAULTS } from "./settings";

const admin = (role: "admin" | "reader" = "admin"): Session => ({
  id: "00000000-0000-4000-8000-000000000001",
  email: `${role}@example.test`,
  displayName: role,
  role,
  status: "active",
  passwordResetRequired: false,
  sessionId: "session-id",
  expiresAt: new Date("2026-11-15T12:00:00Z"),
});

const dependencies = (overrides: Partial<Parameters<typeof createQaService>[0]> = {}) => {
  const searchPublishedSources = vi.fn<QaRepository["searchPublishedSources"]>(async () => []);
  const findPublishedSources = vi.fn<QaRepository["findPublishedSources"]>(async () => []);
  const complete = vi.fn<QaProvider["complete"]>(async () => ({ answer: "回答", refused: false, evidenceSupported: true, citations: [], inputTokens: 0, outputTokens: 0 }));
  const repository: QaRepository = {
    getSession: vi.fn(async () => undefined),
    listSessions: vi.fn(async () => []),
    deleteSession: vi.fn(async () => undefined),
    updateThinkingMode: vi.fn(async () => true),
    searchPublishedSources,
    findPublishedSources,
    waitForTurn: vi.fn(async () => true),
    beginQuestion: vi.fn(async () => ({ messageId: "message-id", sessionId: "qa-session-id", allowed: true })),
    settleQuestion: vi.fn(async () => true),
  };
  const provider: QaProvider = {
    complete,
  };
  const wikiSearch = vi.fn<NonNullable<Parameters<typeof createQaService>[0]["wikiSearch"]>>(async () => [] as QaWikiPage[]);
  return {
    repository,
    provider,
    searchPublishedSources,
    findPublishedSources,
    complete,
    wikiSearch,
    service: createQaService({ repository, provider, wikiSearch, enabled: true, ...overrides }),
  };
};

describe("admin article Q&A service", () => {
  it.each([false, true])("passes the server diagnostic snapshot to the provider and settlement errors: %s", async (diagnosticLoggingEnabled) => {
    const { service, complete, searchPublishedSources, repository } = dependencies({
      settings: { ...QA_SETTINGS_DEFAULTS, enabled: true, diagnosticLoggingEnabled },
    });
    searchPublishedSources.mockResolvedValue([{ articleVersionId: "version", slug: "article", title: "文章", url: "/articles/article", contentText: "原文证据。" }]);
    complete.mockRejectedValue(new Error("private provider answer"));
    vi.mocked(repository.settleQuestion).mockRejectedValue(Object.assign(new Error("private database query Cookie=secret"), { code: "08006" }));
    const logger = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await expect(service.ask(admin(), { question: "private question" })).rejects.toMatchObject({ code: "MODEL_UNAVAILABLE" });
      expect(complete).toHaveBeenCalledWith(expect.objectContaining({ diagnosticsEnabled: diagnosticLoggingEnabled }));
      expect(logger).toHaveBeenCalledTimes(diagnosticLoggingEnabled ? 1 : 0);
      expect(JSON.stringify(logger.mock.calls)).not.toMatch(/private|Cookie|secret/);
    } finally { logger.mockRestore(); }
  });
  it("rejects session setting updates for inactive admins and disabled Q&A", async () => {
    const { service, repository } = dependencies();
    await expect(service.updateThinkingMode({ ...admin(), status: "disabled" } as Session, "session", "enabled")).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(service.updateThinkingMode({ ...admin(), passwordResetRequired: true }, "session", "enabled")).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(service.updateThinkingMode(undefined, "session", "enabled")).rejects.toMatchObject({ code: "UNAUTHENTICATED" });
    expect(repository.updateThinkingMode).not.toHaveBeenCalled();
    const disabled = dependencies({ enabled: false });
    await expect(disabled.service.updateThinkingMode(admin(), "session", "enabled")).rejects.toMatchObject({ code: "DATABASE_UNAVAILABLE" });
    expect(disabled.repository.updateThinkingMode).not.toHaveBeenCalled();
  });
  it("uses a small Wiki context and only its verified article-version sources first", async () => {
    const { service, wikiSearch, findPublishedSources, searchPublishedSources, complete } = dependencies();
    const source = {
      articleVersionId: "wiki-source-version",
      slug: "published-article",
      title: "已发布文章",
      url: "/articles/published-article?version=wiki-source-version",
      contentText: "数据库事务保证状态变更的一致性。",
    };
    wikiSearch.mockResolvedValue([{
      slug: "database-transactions",
      title: "数据库事务",
      body: "事务以原子方式组织相关数据操作。",
      sources: [{ articleVersionId: source.articleVersionId }],
    }]);
    findPublishedSources.mockResolvedValue([source]);
    complete.mockResolvedValue({
      answer: "事务以原子方式组织数据操作。",
      refused: false,
      evidenceSupported: true,
      citations: [{ sourceId: source.articleVersionId, quote: "数据库事务保证状态变更的一致性。" }],
      inputTokens: 15,
      outputTokens: 9,
    });

    const result = await service.ask(admin(), { question: "数据库事务有什么作用？" });

    expect(wikiSearch).toHaveBeenCalledWith("数据库事务有什么作用？", 3);
    expect(findPublishedSources).toHaveBeenCalledWith([source.articleVersionId], "数据库事务有什么作用？", 5);
    expect(searchPublishedSources).not.toHaveBeenCalled();
    expect(complete).toHaveBeenCalledWith(expect.objectContaining({
      wikiPages: [expect.objectContaining({ slug: "database-transactions" })],
      sources: [source],
    }));
    expect(result).toMatchObject({ status: "succeeded", citations: [{ articleVersionId: source.articleVersionId }] });
  });

  it("falls back to a limited set of relevant published article excerpts when Wiki has no applicable page", async () => {
    const { service, wikiSearch, findPublishedSources, searchPublishedSources, complete } = dependencies();
    const source = {
      articleVersionId: "matched-version",
      slug: "published-article",
      title: "已发布文章",
      url: "/articles/published-article?version=matched-version",
      contentText: "事务保证状态变更的一致性。",
    };
    wikiSearch.mockResolvedValue([]);
    searchPublishedSources.mockResolvedValue([source]);
    complete.mockResolvedValue({
      answer: "事务能保证状态变更一致。",
      refused: false,
      evidenceSupported: true,
      citations: [{ sourceId: source.articleVersionId, quote: "事务保证状态变更的一致性。" }],
      inputTokens: 15,
      outputTokens: 9,
    });

    await service.ask(admin(), { question: "事务能保证什么？" });

    expect(findPublishedSources).not.toHaveBeenCalled();
    expect(searchPublishedSources).toHaveBeenCalledWith("事务能保证什么？", 5);
    expect(complete).toHaveBeenCalledWith(expect.objectContaining({ wikiPages: [], sources: [source] }));
  });

  it("falls back when Wiki results no longer have valid current article sources", async () => {
    const { service, wikiSearch, findPublishedSources, searchPublishedSources, complete } = dependencies();
    const source = {
      articleVersionId: "current-version",
      slug: "published-article",
      title: "已发布文章",
      url: "/articles/published-article?version=current-version",
      contentText: "事务保证状态变更的一致性。",
    };
    wikiSearch.mockResolvedValue([{
      slug: "database-transactions",
      title: "数据库事务",
      body: "过期页面。",
      sources: [{ articleVersionId: "archived-version" }],
    }]);
    findPublishedSources.mockResolvedValue([]);
    searchPublishedSources.mockResolvedValue([source]);

    await service.ask(admin(), { question: "事务能保证什么？" });

    expect(complete).toHaveBeenCalledWith(expect.objectContaining({ wikiPages: [], sources: [source] }));
    expect(searchPublishedSources).toHaveBeenCalledOnce();
  });

  it("refuses without calling the provider when neither Wiki nor article search finds evidence", async () => {
    const { service, repository, wikiSearch, searchPublishedSources, complete } = dependencies();
    wikiSearch.mockResolvedValue([]);
    searchPublishedSources.mockResolvedValue([]);

    const result = await service.ask(admin(), { question: "没有相关资料的问题" });

    expect(result).toMatchObject({ status: "refused", citations: [] });
    expect(complete).not.toHaveBeenCalled();
    expect(repository.settleQuestion).toHaveBeenCalledWith(expect.objectContaining({ status: "refused" }));
  });

  it("caps Wiki pages and article context before it reaches the provider", async () => {
    const { service, wikiSearch, findPublishedSources, complete } = dependencies();
    wikiSearch.mockResolvedValue(Array.from({ length: 4 }, (_, index) => ({
      slug: `topic-${index}`,
      title: `主题 ${index}`,
      body: "维基正文".repeat(1500),
      sources: [{ articleVersionId: `version-${index}` }],
    })));
    findPublishedSources.mockResolvedValue(Array.from({ length: 6 }, (_, index) => ({
      articleVersionId: `version-${index}`,
      slug: `article-${index}`,
      title: `文章 ${index}`,
      url: `/articles/article-${index}`,
      contentText: "文章原文".repeat(1000),
    })));

    await service.ask(admin(), { question: "主题内容" });

    const context = vi.mocked(complete).mock.calls[0][0];
    expect(context.wikiPages).toHaveLength(3);
    expect(context.wikiPages.every(({ body }) => body.length === 4000)).toBe(true);
    expect(context.sources).toHaveLength(5);
    expect(context.sources.every(({ contentText }) => contentText.length === 1600)).toBe(true);
  });

  it("uses updated server settings for limits, timeout and quota", async () => {
    const { service, wikiSearch, findPublishedSources, complete, repository } = dependencies({
      settings: {
        enabled: true,
        dailySuccessLimit: 2,
        questionMaxChars: 20,
        requestTimeoutSeconds: 7,
        wikiMaxPages: 1,
        articleFallbackMaxSources: 1,
        wikiPageMaxChars: 11,
        articleExcerptMaxChars: 13,
        defaultModelId: "deepseek-chat",
      },
      modelId: "deepseek-chat",
      modelIds: ["deepseek-chat"],
    });
    const source = { articleVersionId: "version", slug: "article", title: "文章", url: "/articles/article", contentText: "原文内容".repeat(20) };
    wikiSearch.mockResolvedValue(Array.from({ length: 3 }, (_, index) => ({ slug: `wiki-${index}`, title: "主题", body: "页面".repeat(20), sources: [{ articleVersionId: "version" }] })));
    findPublishedSources.mockResolvedValue([source]);
    complete.mockResolvedValue({ answer: "回答", refused: false, evidenceSupported: true, citations: [{ sourceId: "version", quote: "原文内容" }], inputTokens: 1, outputTokens: 1 });

    await service.ask(admin(), { question: "短问题" });

    expect(wikiSearch).toHaveBeenCalledWith("短问题", 1);
    expect(findPublishedSources).toHaveBeenCalledWith(["version"], "短问题", 1, 13);
    expect(complete).toHaveBeenCalledWith(expect.objectContaining({ timeoutMs: 7000, wikiPages: [expect.objectContaining({ slug: "wiki-0", body: expect.any(String) })], sources: [{ ...source, contentText: source.contentText.slice(0, 13) }] }));
    expect(vi.mocked(complete).mock.calls[0][0].wikiPages[0].body).toHaveLength(11);
    expect(repository.settleQuestion).toHaveBeenCalledWith(expect.objectContaining({ dailySuccessLimit: 2 }));
  });

  it("keeps Q&A unavailable unless both the feature and data-policy gates are enabled", async () => {
    const { service, provider, wikiSearch, repository } = dependencies({ enabled: false });

    await expect(service.listSessions(admin())).rejects.toMatchObject({ code: "DATABASE_UNAVAILABLE" });
    await expect(service.ask(admin(), { question: "问题" })).rejects.toMatchObject({ code: "DATABASE_UNAVAILABLE" });
    expect(wikiSearch).not.toHaveBeenCalled();
    expect(repository.beginQuestion).not.toHaveBeenCalled();
    expect(provider.complete).not.toHaveBeenCalled();
  });

  it("rejects anonymous and reader sessions before creating or calling anything", async () => {
    const { service, provider } = dependencies();

    await expect(service.listSessions(undefined)).rejects.toMatchObject({ code: "UNAUTHENTICATED" });
    await expect(service.listSessions(admin("reader"))).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(provider.complete).not.toHaveBeenCalled();
  });

  it("rejects questions over 2,000 characters before repository or provider work", async () => {
    const { service, provider, repository } = dependencies();

    await expect(service.ask(admin(), { sessionId: "qa-session-id", question: "问".repeat(2001) }))
      .rejects.toMatchObject({ code: "INVALID_INPUT" });
    expect(repository.beginQuestion).not.toHaveBeenCalled();
    expect(provider.complete).not.toHaveBeenCalled();
  });

  it("counts Unicode characters instead of UTF-16 code units", async () => {
    const { service, repository } = dependencies();

    await service.ask(admin(), { sessionId: "qa-session-id", question: "🙂".repeat(1001) });

    expect(repository.beginQuestion).toHaveBeenCalledWith(expect.objectContaining({ question: "🙂".repeat(1001) }));
  });

  it("shares one 65-second queue-wait budget across quota and session ordering", async () => {
    const { service, repository } = dependencies();
    vi.mocked(repository.beginQuestion).mockResolvedValue({
      messageId: "message-id",
      sessionId: "qa-session-id",
      allowed: true,
      waitedMs: 50_000,
      submissionSequence: 2,
    });

    await service.ask(admin(), { sessionId: "qa-session-id", question: "问题" });

    expect(repository.waitForTurn).toHaveBeenCalledWith(expect.objectContaining({ timeoutMs: 15_000 }));
  });

  it("returns the session created with the first valid question", async () => {
    const { service, repository, complete, searchPublishedSources } = dependencies();
    const source = {
      articleVersionId: "published-version-id",
      slug: "published-article",
      title: "已发布文章",
      url: "/articles/published-article?version=published-version-id",
      contentText: "数据库事务保证状态变更的一致性。",
    };
    searchPublishedSources.mockResolvedValue([source]);
    complete.mockResolvedValue({
      answer: "事务确保状态变更一致。",
      refused: false,
      evidenceSupported: true,
      citations: [{ sourceId: source.articleVersionId, quote: "数据库事务保证状态变更的一致性。" }],
      inputTokens: 20,
      outputTokens: 10,
    });

    const result = await service.ask(admin(), { question: "事务有什么作用？" });

    expect(repository.beginQuestion).toHaveBeenCalledWith(expect.objectContaining({ sessionId: undefined }));
    expect(result).toMatchObject({ sessionId: "qa-session-id", status: "succeeded" });
  });

  it("rejects a reader before loading any Q&A data", async () => {
    const { service, repository } = dependencies();

    await expect(service.listSessions(admin("reader"))).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(repository.listSessions).not.toHaveBeenCalled();
  });

  it("stores only verified citations bound to the published article version", async () => {
    const { service, complete, searchPublishedSources, repository } = dependencies();
    const source = {
      articleVersionId: "published-version-id",
      slug: "published-article",
      title: "已发布文章",
      url: "/articles/published-article?version=published-version-id",
      contentText: "数据库事务保证状态变更的一致性。",
    };
    searchPublishedSources.mockResolvedValue([source]);
    complete.mockResolvedValue({
      answer: "数据库事务保证状态变更的一致性。",
      refused: false,
      evidenceSupported: true,
      citations: [
        { sourceId: "published-version-id", quote: "数据库事务保证状态变更的一致性。" },
        { sourceId: "model-invented-id", quote: "外部知识" },
        { sourceId: "published-version-id", quote: "不存在于原文的说法" },
      ],
      inputTokens: 23,
      outputTokens: 11,
    });

    const result = await service.ask(admin(), { sessionId: "qa-session-id", question: "事务保证什么？" });

    expect(result).toMatchObject({ status: "succeeded", citations: [{ articleVersionId: "published-version-id", url: source.url }] });
    expect(repository.settleQuestion).toHaveBeenCalledWith(expect.objectContaining({
      status: "succeeded",
      inputTokens: 23,
      outputTokens: 11,
      citations: [{
        articleVersionId: source.articleVersionId,
        slug: source.slug,
        title: source.title,
        url: source.url,
        quote: "数据库事务保证状态变更的一致性。",
      }],
    }));
  });

  it("accepts a supported paraphrase without requiring shared keywords", async () => {
    const { service, complete, searchPublishedSources } = dependencies();
    searchPublishedSources.mockResolvedValue([{
      articleVersionId: "published-version-id",
      slug: "published-article",
      title: "已发布文章",
      url: "/articles/published-article?version=published-version-id",
      contentText: "数据库事务保证状态变更的一致性。",
    }]);
    complete.mockResolvedValue({
      answer: "文章指出，事务可以确保状态变更保持一致。",
      refused: false,
      evidenceSupported: true,
      citations: [{ sourceId: "published-version-id", quote: "数据库事务保证状态变更的一致性。" }],
      inputTokens: 20,
      outputTokens: 10,
    });

    const result = await service.ask(admin(), { sessionId: "qa-session-id", question: "为什么需要事务？" });

    expect(result).toMatchObject({
      status: "succeeded",
      answer: "文章指出，事务可以确保状态变更保持一致。",
      citations: [{ quote: "数据库事务保证状态变更的一致性。" }],
    });
  });

  it("turns a response with no verifiable source into a refusal", async () => {
    const { service, complete, searchPublishedSources, repository } = dependencies();
    searchPublishedSources.mockResolvedValue([{
      articleVersionId: "published-version-id",
      slug: "published-article",
      title: "已发布文章",
      url: "/articles/published-article?version=published-version-id",
      contentText: "文章原文内容。",
    }]);
    complete.mockResolvedValue({
      answer: "这是模型编造的回答。",
      refused: false,
      evidenceSupported: true,
      citations: [{ sourceId: "unknown-version", quote: "看起来像引用的内容" }],
      inputTokens: 20,
      outputTokens: 10,
    });

    const result = await service.ask(admin(), { sessionId: "qa-session-id", question: "问题" });

    expect(result).toMatchObject({ status: "refused", citations: [] });
    expect(repository.settleQuestion).toHaveBeenCalledWith(expect.objectContaining({ status: "refused", citations: [] }));
  });

  it("allows an evidence-supported paraphrase for a broad question", async () => {
    const { service, complete, searchPublishedSources, repository } = dependencies();
    searchPublishedSources.mockResolvedValue([{
      articleVersionId: "published-version-id",
      slug: "published-article",
      title: "已发布文章",
      url: "/articles/published-article?version=published-version-id",
      contentText: "数据库事务保证状态变更的一致性。",
    }]);
    complete.mockResolvedValue({
      answer: "文章说明事务可以让状态变更保持一致。",
      refused: false,
      evidenceSupported: true,
      citations: [{ sourceId: "published-version-id", quote: "数据库事务保证状态变更的一致性。" }],
      inputTokens: 20,
      outputTokens: 10,
    });

    const result = await service.ask(admin(), { sessionId: "qa-session-id", question: "文章讲什么？" });

    expect(result).toMatchObject({ status: "succeeded", citations: [{ quote: "数据库事务保证状态变更的一致性。" }] });
    expect(repository.settleQuestion).toHaveBeenCalledWith(expect.objectContaining({ status: "succeeded" }));
  });

  it("does not apply a business answer character limit", async () => {
    const { service, complete, searchPublishedSources, repository } = dependencies();
    searchPublishedSources.mockResolvedValue([{
      articleVersionId: "published-version-id",
      slug: "published-article",
      title: "已发布文章",
      url: "/articles/published-article?version=published-version-id",
      contentText: "数据库事务保证状态变更的一致性。",
    }]);
    complete.mockResolvedValue({
      answer: "答".repeat(801),
      refused: false,
      evidenceSupported: true,
      citations: [{ sourceId: "published-version-id", quote: "数据库事务保证状态变更的一致性。" }],
      inputTokens: 20,
      outputTokens: 10,
    });

    const result = await service.ask(admin(), { sessionId: "qa-session-id", question: "事务保证什么？" });

    expect(result).toMatchObject({ status: "succeeded", citations: [{ articleVersionId: "published-version-id" }] });
    expect(repository.settleQuestion).toHaveBeenCalledWith(expect.objectContaining({ status: "succeeded" }));
  });

  it("refuses a model answer that is not supported by its cited source", async () => {
    const { service, complete, searchPublishedSources, repository } = dependencies();
    searchPublishedSources.mockResolvedValue([{
      articleVersionId: "published-version-id",
      slug: "published-article",
      title: "已发布文章",
      url: "/articles/published-article?version=published-version-id",
      contentText: "数据库事务保证状态变更的一致性。",
    }]);
    complete.mockResolvedValue({
      answer: "文章说明海洋气候由火山活动控制。",
      refused: false,
      evidenceSupported: false,
      citations: [{ sourceId: "published-version-id", quote: "数据库事务保证状态变更的一致性。" }],
      inputTokens: 20,
      outputTokens: 10,
    });

    const result = await service.ask(admin(), { sessionId: "qa-session-id", question: "文章讲什么？" });

    expect(result).toMatchObject({ status: "refused", citations: [] });
    expect(repository.settleQuestion).toHaveBeenCalledWith(expect.objectContaining({ status: "refused", citations: [] }));
  });

  it("reports provider failures as a safe model-unavailable error and records timeout state", async () => {
    const { service, complete, searchPublishedSources, repository } = dependencies();
    searchPublishedSources.mockResolvedValue([{
      articleVersionId: "published-version-id",
      slug: "published-article",
      title: "已发布文章",
      url: "/articles/published-article?version=published-version-id",
      contentText: "可验证原文摘录。",
    }]);
    const timeout = new Error("secret provider response");
    timeout.name = "TimeoutError";
    complete.mockRejectedValue(timeout);

    await expect(service.ask(admin(), { sessionId: "qa-session-id", question: "问题" }))
      .rejects.toMatchObject({ code: "MODEL_UNAVAILABLE", message: "问答请求超时，请主动重试。" });
    expect(repository.settleQuestion).toHaveBeenCalledWith(expect.objectContaining({ status: "timed_out" }));
  });

  it("cancels upstream and does not count success for legacy JSON requests too", async () => {
    const { service, complete, searchPublishedSources, repository } = dependencies();
    const abort = new AbortController();
    searchPublishedSources.mockResolvedValue([{ articleVersionId: "version", slug: "article", title: "文章", url: "/articles/article", contentText: "原文证据。" }]);
    complete.mockImplementation(async (input) => {
      expect(input.signal).toBe(abort.signal);
      abort.abort();
      input.signal!.throwIfAborted();
      throw new Error("unreachable");
    });
    await expect(service.ask(admin(), { question: "问题" }, abort.signal)).rejects.toMatchObject({ code: "MODEL_UNAVAILABLE" });
    expect(repository.settleQuestion).toHaveBeenCalledWith(expect.objectContaining({ status: "failed" }));
    expect(repository.settleQuestion).not.toHaveBeenCalledWith(expect.objectContaining({ status: "succeeded" }));
  });

  it("streams safe deltas and settles only after final JSON and citation validation", async () => {
    const { repository, searchPublishedSources } = dependencies();
    const source = {
      articleVersionId: "published-version-id",
      slug: "published-article",
      title: "已发布文章",
      url: "/articles/published-article?version=published-version-id",
      contentText: "数据库事务保证状态变更的一致性。",
    };
    searchPublishedSources.mockResolvedValue([source]);
    const stream = async function* () {
      yield { reasoningContent: "private reasoning" };
      yield { content: '{"answer":"事务保证一致性。",' };
      yield { content: '"refused":false,"evidence_supported":true,"citations":[{"sourceId":"published-version-id","quote":"数据库事务保证状态变更的一致性。"}]}' };
      yield { finishReason: "stop", usage: { prompt_tokens: 20, completion_tokens: 10 } };
    };
    const provider: QaProvider = {
      complete: vi.fn(async () => ({ answer: "", refused: true, evidenceSupported: false, citations: [], inputTokens: 0, outputTokens: 0 })),
      stream,
    };
    const streamingService = createQaService({
      repository,
      provider,
      wikiSearch: vi.fn(async () => []),
      enabled: true,
      modelId: "deepseek-chat",
      modelIds: ["deepseek-chat"],
    });

    const events = [];
    for await (const event of streamingService.askStream(admin(), { question: "事务保证什么？" })) events.push(event);

    expect(events).toEqual([
      { type: "start", messageId: "message-id", sessionId: "qa-session-id" },
      { type: "reasoning", state: "started" },
      { type: "delta", content: "事务保证一致性。" },
      { type: "reasoning", state: "finished" },
      { type: "done", messageId: "message-id", sessionId: "qa-session-id", status: "succeeded", answer: "事务保证一致性。", citations: [{ articleVersionId: source.articleVersionId, slug: source.slug, title: source.title, url: source.url, quote: "数据库事务保证状态变更的一致性。" }], inputTokens: 20, outputTokens: 10 },
    ]);
    expect(repository.settleQuestion).toHaveBeenCalledWith(expect.objectContaining({ status: "succeeded", citations: [expect.objectContaining({ articleVersionId: source.articleVersionId })] }));
    expect(JSON.stringify(events)).not.toContain("private reasoning");
  });

  it("turns streamed length termination into an error without consuming quota", async () => {
    const { repository, searchPublishedSources } = dependencies();
    searchPublishedSources.mockResolvedValue([{
      articleVersionId: "published-version-id", slug: "article", title: "文章", url: "/articles/article", contentText: "原文证据。",
    }]);
    const provider: QaProvider = {
      complete: vi.fn(async () => ({ answer: "", refused: true, evidenceSupported: false, citations: [], inputTokens: 0, outputTokens: 0 })),
      stream: async function* () { yield { content: '{"answer":"' }; yield { finishReason: "length", usage: { prompt_tokens: 1, completion_tokens: 2 } }; },
    };
    const streamingService = createQaService({ repository, provider, wikiSearch: vi.fn(async () => []), enabled: true, modelId: "deepseek-chat", modelIds: ["deepseek-chat"] });
    const events = [];
    for await (const event of streamingService.askStream(admin(), { question: "问题" })) events.push(event);
    expect(events.at(-1)).toMatchObject({ type: "error", code: "finish-reason-length" });
    expect(repository.settleQuestion).toHaveBeenCalledWith(expect.objectContaining({ status: "failed" }));
    expect(repository.settleQuestion).not.toHaveBeenCalledWith(expect.objectContaining({ status: "succeeded" }));
  });

  it("emits cancelled and records a non-success when the request is aborted", async () => {
    const { repository, searchPublishedSources } = dependencies();
    searchPublishedSources.mockResolvedValue([{ articleVersionId: "version", slug: "article", title: "文章", url: "/articles/article", contentText: "原文证据。" }]);
    const abort = new AbortController();
    const provider: QaProvider = {
      complete: vi.fn(async () => ({ answer: "", refused: true, evidenceSupported: false, citations: [], inputTokens: 0, outputTokens: 0 })),
      stream: async function* () { yield { content: "{" }; abort.abort(); yield { content: "\"answer\"" }; },
    };
    const streamingService = createQaService({ repository, provider, wikiSearch: vi.fn(async () => []), enabled: true, modelId: "deepseek-chat", modelIds: ["deepseek-chat"] });
    const events = [];
    for await (const event of streamingService.askStream(admin(), { question: "问题" }, abort.signal)) events.push(event);
    expect(events.at(-1)).toMatchObject({ type: "cancelled" });
    expect(repository.settleQuestion).toHaveBeenCalledWith(expect.objectContaining({ status: "failed" }));
  });
});
