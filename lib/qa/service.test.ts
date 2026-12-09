import { afterEach, describe, expect, it, vi } from "vitest";
import type { Session } from "@/lib/auth/types";
import { createQaService, type QaProvider, type QaRepository } from "./service";
import { QA_SETTINGS_DEFAULTS } from "./settings";
import type { QaStreamEvent } from "./sse";

const admin = { id: "admin", role: "admin", status: "active", passwordResetRequired: false } as Session;
const source = { articleVersionId: "version", slug: "article", title: "文章", url: "/articles/article", contentText: "数据库事务保证状态变更的一致性。" };
const answer = { answer: "事务确保状态变更一致。", refused: false, evidence_supported: true, citations: [{ sourceId: "version", quote: source.contentText }] };
async function collect(events: AsyncIterable<QaStreamEvent>) {
  const result = [];
  for await (const event of events) result.push(event);
  return result;
}
function fixture(overrides: Partial<Parameters<typeof createQaService>[0]> = {}) {
  const repository: QaRepository = {
    getSessionSummary: vi.fn(async () => undefined), getSession: vi.fn(async () => undefined), listSessions: vi.fn(async () => []), deleteSession: vi.fn(async () => undefined),
    updateThinkingMode: vi.fn(async () => true), waitForTurn: vi.fn(async () => true),
    beginQuestion: vi.fn(async () => ({ allowed: true, messageId: "message", sessionId: "session", thinkingMode: "disabled" as const })),
    getScopedSource: vi.fn(async () => undefined), findCurrentSourcesForHistory: vi.fn(async () => [source]), clearArticleScope: vi.fn(async () => true),
    searchPublishedSources: vi.fn(async () => [source]), findPublishedSources: vi.fn(async () => [source]), settleQuestion: vi.fn(async () => true),
  };
  const stream = vi.fn<QaProvider["stream"]>(async function* () {
    yield { content: JSON.stringify(answer) };
    yield { finishReason: "stop", usage: { prompt_tokens: 2, completion_tokens: 3 } };
  });
  const wikiSearch = vi.fn<NonNullable<Parameters<typeof createQaService>[0]["wikiSearch"]>>(async () => []);
  return { repository, stream, wikiSearch, service: createQaService({ repository, provider: { stream }, wikiSearch, enabled: true, ...overrides }) };
}
afterEach(() => vi.restoreAllMocks());

describe("streaming admin Q&A service boundaries", () => {
  it("logs only a safe refusal reason and stage when diagnostics are enabled", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const { service } = fixture();
    await collect(service.askStream(admin, { question: "没理解，再解释一下，私密问题正文" }));
    expect(log.mock.calls).toEqual([["[admin-qa] question refused", { stage: "context", reason: "missing_reference" }]]);
    log.mockClear();
    const quiet = fixture({ settings: { ...QA_SETTINGS_DEFAULTS, enabled: true, diagnosticLoggingEnabled: false } });
    await collect(quiet.service.askStream(admin, { question: "再解释一下" }));
    expect(log).not.toHaveBeenCalled();
  });

  it.each([undefined, { ...admin, role: "reader" }, { ...admin, status: "disabled" }, { ...admin, passwordResetRequired: true }])("rejects unauthorized identities before any runtime or data work: %j", async (session) => {
    const runtime = vi.fn();
    const { service, repository, stream } = fixture({ runtime });
    await expect(collect(service.askStream(session as Session | undefined, { question: "问题" }))).rejects.toMatchObject({ code: session ? "FORBIDDEN" : "UNAUTHENTICATED" });
    await expect(service.listSessions(session as Session | undefined)).rejects.toBeDefined();
    await expect(service.getSession(session as Session | undefined, "session")).rejects.toBeDefined();
    await expect(service.deleteSession(session as Session | undefined, "session")).rejects.toBeDefined();
    await expect(service.updateThinkingMode(session as Session | undefined, "session", "enabled")).rejects.toBeDefined();
    expect(runtime).not.toHaveBeenCalled();
    expect(repository.beginQuestion).not.toHaveBeenCalled();
    expect(stream).not.toHaveBeenCalled();
  });

  it("keeps disabled deployments closed before creating a message", async () => {
    const { service, repository, stream } = fixture({ enabled: false });
    await expect(collect(service.askStream(admin, { question: "问题" }))).rejects.toMatchObject({ code: "DATABASE_UNAVAILABLE" });
    await expect(service.updateThinkingMode(admin, "session", "enabled")).rejects.toMatchObject({ code: "DATABASE_UNAVAILABLE" });
    expect(repository.beginQuestion).not.toHaveBeenCalled();
    expect(stream).not.toHaveBeenCalled();
  });

  it.each([{ question: "" }, { question: "问".repeat(2001) }, { question: "问题", modelId: "arbitrary" }, { question: "问题", thinkingMode: "auto" }])("rejects invalid inputs before reserving a message: %j", async (input) => {
    const { service, repository } = fixture();
    await expect(collect(service.askStream(admin, input as Parameters<typeof service.askStream>[1]))).rejects.toMatchObject({ code: "INVALID_INPUT" });
    expect(repository.beginQuestion).not.toHaveBeenCalled();
  });

  it("counts Unicode characters and persists the actual session/message thinking mode", async () => {
    const { service, repository, stream } = fixture({ settings: { ...QA_SETTINGS_DEFAULTS, enabled: true, defaultThinkingMode: "enabled" } });
    vi.mocked(repository.beginQuestion).mockResolvedValue({ allowed: true, messageId: "message", sessionId: "session", thinkingMode: "enabled" });
    await collect(service.askStream(admin, { question: "🙂".repeat(2000) }));
    expect(repository.beginQuestion).toHaveBeenCalledWith(expect.objectContaining({ defaultThinkingMode: "enabled", question: "🙂".repeat(2000) }));
    expect(stream).toHaveBeenCalledWith(expect.objectContaining({ thinkingMode: "enabled", timeoutMs: 60_000 }));
  });

  it("generates a title from the first question and emits the saved summary with the completed answer", async () => {
    const { service, repository, stream } = fixture();
    const summary = { id: "session", title: "Redis 向量索引", titleSource: "ai" as const, createdAt: "2026-12-01T00:00:00.000Z", updatedAt: "2026-12-07T00:00:00.000Z", lastQuestionAt: "2026-12-07T00:00:00.000Z" };
    vi.mocked(repository.beginQuestion).mockResolvedValue({ allowed: true, messageId: "message", sessionId: "session", titleQuestion: "首个问题" });
    vi.mocked(repository.getSessionSummary!).mockResolvedValueOnce({ ...summary, title: "首个问题", titleSource: "fallback" }).mockResolvedValue(summary);
    stream.mockImplementationOnce(async function* () {
      yield { content: JSON.stringify({ ...answer, session_title: "Redis 向量索引" }) };
      yield { finishReason: "stop", usage: { prompt_tokens: 2, completion_tokens: 3 } };
    });

    const events = await collect(service.askStream(admin, { question: "请基于文章回答：首个问题", sessionId: "session" }));
    expect(stream).toHaveBeenCalledWith(expect.objectContaining({ question: "请基于文章回答：首个问题", titleQuestion: "首个问题" }));
    expect(repository.settleQuestion).toHaveBeenCalledWith(expect.objectContaining({ sessionTitle: "Redis 向量索引" }));
    expect(events.at(-1)).toMatchObject({ type: "done", session: summary });
  });

  it("keeps fallback title generation isolated to new session drafts", async () => {
    const { service, repository, stream } = fixture();
    vi.mocked(repository.beginQuestion).mockResolvedValue({ allowed: true, messageId: "message", sessionId: "session" });
    await collect(service.askStream(admin, { question: "后续问题", sessionId: "session" }));
    expect(stream.mock.calls[0][0].titleQuestion).toBeUndefined();
    expect(repository.settleQuestion).toHaveBeenCalledWith(expect.objectContaining({ sessionTitle: undefined }));
  });

  it("uses the session article scope as direct evidence without running topic retrieval", async () => {
    const { service, repository, stream, wikiSearch } = fixture();
    vi.mocked(repository.getSessionSummary!).mockResolvedValue({
      id: "session", title: "文章问答", titleSource: "fallback", createdAt: "2026-12-07", updatedAt: "2026-12-07", lastQuestionAt: null,
      articleScope: { articleId: "42", title: "事务文章", available: true },
    });
    vi.mocked(repository.getScopedSource!).mockResolvedValue({ ...source, contentText: "这是文章的完整原文。" });
    stream.mockImplementation(async function* ({ sources }) {
      expect(sources).toEqual([{ ...source, contentText: "这是文章的完整原文。" }]);
      yield { content: JSON.stringify({ ...answer, citations: [{ sourceId: "version", quote: "这是文章的完整原文。" }] }) };
      yield { finishReason: "stop", usage: { prompt_tokens: 2, completion_tokens: 3 } };
    });
    await collect(service.askStream(admin, { sessionId: "session", question: "再解释一下" }));
    expect(wikiSearch).not.toHaveBeenCalled();
    expect(repository.searchPublishedSources).not.toHaveBeenCalled();
    expect(repository.findPublishedSources).not.toHaveBeenCalled();
  });

  it("reselects a long scoped article's follow-up chapter from the current version using the newest useful historical question", async () => {
    const { service, repository, stream, wikiSearch } = fixture();
    const oldVersion = { ...source, articleVersionId: "old-version", contentText: "旧版本正文。" };
    const currentText = [
      "文章开头介绍背景。".repeat(240),
      "事务隔离级别说明并发事务如何避免互相干扰。".repeat(20),
      "其他章节介绍事务的实现细节。".repeat(1000),
      "文章结尾总结。".repeat(240),
    ].join("\n\n");
    vi.mocked(repository.getSessionSummary!).mockResolvedValue({
      id: "session", title: "事务隔离", createdAt: "2026-12-07", updatedAt: "2026-12-07", lastQuestionAt: null,
      articleScope: { articleId: "42", title: "事务文章", available: true },
    });
    vi.mocked(repository.getScopedSource!).mockResolvedValue({ ...oldVersion, articleVersionId: "new-version", contentText: currentText });
    vi.mocked(repository.getSession!).mockResolvedValue({
      id: "session", title: "事务隔离", createdAt: "2026-12-07", updatedAt: "2026-12-07", messages: [
        { id: "topic", question: "事务隔离级别如何工作？", answer: "隔离级别控制并发事务的可见性。", status: "succeeded", modelId: "deepseek-chat", inputTokens: 10, outputTokens: 5, citations: [{ id: "old", articleVersionId: "old-version", slug: "article", title: "文章", url: "/articles/article", quote: "旧版本引用", availability: "changed" }], createdAt: "2026-12-07" },
        { id: "vague", question: "再解释一下", answer: "可以从并发读写理解。", status: "succeeded", modelId: "deepseek-chat", inputTokens: 10, outputTokens: 5, citations: [], createdAt: "2026-12-07" },
      ],
    });
    stream.mockImplementation(async function* ({ sources }) {
      yield { content: JSON.stringify({ ...answer, citations: [{ sourceId: "new-version", quote: "事务隔离级别说明并发事务如何避免互相干扰。" }] }) };
      yield { finishReason: "stop", usage: { prompt_tokens: 2, completion_tokens: 3 } };
      expect(sources[0].articleVersionId).toBe("new-version");
    });

    await collect(service.askStream(admin, { sessionId: "session", question: "再解释一下" }));

    const sent = stream.mock.calls[0][0].sources[0];
    expect(sent.articleVersionId).toBe("new-version");
    expect(sent.contentText).toContain("事务隔离级别说明并发事务如何避免互相干扰。");
    expect(sent.contentText).not.toBe(currentText.slice(0, sent.contentText.length));
    expect(sent.contentText.length).toBeLessThan(currentText.length);
    expect(sent.contentText).not.toContain("旧版本引用");
    expect(wikiSearch).not.toHaveBeenCalled();
    expect(repository.searchPublishedSources).not.toHaveBeenCalled();
  });

  it("uses a deterministic opening excerpt within the bound article when no usable history topic exists", async () => {
    const { service, repository, stream, wikiSearch } = fixture({ settings: { ...QA_SETTINGS_DEFAULTS, enabled: true, articleFullTextMaxChars: 20, articleExcerptMaxChars: 20 } });
    vi.mocked(repository.getSessionSummary!).mockResolvedValue({
      id: "session", title: "文章问答", createdAt: "2026-12-07", updatedAt: "2026-12-07", lastQuestionAt: null,
      articleScope: { articleId: "42", title: "事务文章", available: true },
    });
    vi.mocked(repository.getScopedSource!).mockResolvedValue({ ...source, contentText: ["固定开头段落。".repeat(10), "其他中间段落。".repeat(10), "固定结尾总结。".repeat(10)].join("\n\n") });
    vi.mocked(repository.getSession!).mockResolvedValue({
      id: "session", title: "文章问答", createdAt: "2026-12-07", updatedAt: "2026-12-07", messages: [
        { id: "vague", question: "再解释一下", answer: "继续说明。", status: "succeeded", modelId: "deepseek-chat", inputTokens: 1, outputTokens: 1, citations: [], createdAt: "2026-12-07" },
      ],
    });

    await collect(service.askStream(admin, { sessionId: "session", question: "没理解，再解释一下" }));

    const firstEvidence = stream.mock.calls[0][0].sources[0].contentText;
    expect(firstEvidence).toContain("固定开头段落。");
    expect(firstEvidence).not.toContain("其他中间段落。");
    expect(stream.mock.calls[0][0].sources[0].evidenceSegments).toEqual([firstEvidence]);
    expect(wikiSearch).not.toHaveBeenCalled();
    expect(repository.searchPublishedSources).not.toHaveBeenCalled();
  });

  it("keeps successful turn background while forwarding only current historical citations and refreshing every cited article", async () => {
    const { service, repository, stream } = fixture();
    vi.mocked(repository.getSession!).mockResolvedValue({
      id: "session", title: "事务", createdAt: "2026-12-07", updatedAt: "2026-12-07", messages: [{
        id: "first", question: "事务是什么？", answer: "事务保证操作一致。", status: "succeeded", modelId: "deepseek-chat", inputTokens: 1, outputTokens: 1,
        citations: [
          { id: "current", articleVersionId: "current-v", slug: "a", title: "当前引用", url: "/articles/a", quote: "当前原文", availability: "current" },
          { id: "changed", articleVersionId: "changed-v", slug: "b", title: "已更新", url: "/articles/b", quote: "changed-old-quote", availability: "changed" },
          { id: "unavailable", articleVersionId: "unavailable-v", slug: "c", title: "已下架", url: "/articles/c", quote: "unavailable-old-quote", availability: "unavailable" },
          { id: "unknown", articleVersionId: "unknown-v", slug: "d", title: "状态未知", url: "/articles/d", quote: "unknown-old-quote" },
        ], createdAt: "2026-12-07",
      }],
    });
    vi.mocked(repository.findCurrentSourcesForHistory!).mockResolvedValue([{ ...source, articleVersionId: "current-now-v", contentText: "当前文章重新读取的正文。" }]);

    await collect(service.askStream(admin, { sessionId: "session", question: "再解释一下" }));

    expect(stream.mock.calls[0][0].conversationHistory).toEqual([{
      question: "事务是什么？", answer: "事务保证操作一致。",
      citations: [{ articleVersionId: "current-v", title: "当前引用", url: "/articles/a", quote: "当前原文", availability: "current" }],
    }]);
    expect(JSON.stringify(stream.mock.calls[0][0].conversationHistory)).not.toMatch(/changed-old-quote|unavailable-old-quote|unknown-old-quote/);
    expect(repository.findCurrentSourcesForHistory).toHaveBeenCalledWith(["current-v", "changed-v", "unavailable-v", "unknown-v"], "再解释一下", 5);
    expect(stream.mock.calls[0][0].sources.map(({ articleVersionId }) => articleVersionId)).toContain("current-now-v");
  });

  it("does not answer from a stale historical quote when no current article source can be loaded", async () => {
    const { service, repository, stream, wikiSearch } = fixture();
    vi.mocked(repository.getSession!).mockResolvedValue({
      id: "session", title: "事务", createdAt: "2026-12-07", updatedAt: "2026-12-07", messages: [{
        id: "first", question: "事务是什么？", answer: "事务保证操作一致。", status: "succeeded", modelId: "deepseek-chat", inputTokens: 1, outputTokens: 1,
        citations: [{ id: "old", articleVersionId: "old-v", slug: "article", title: "已下架文章", url: "/articles/article", quote: "stale article quote", availability: "unavailable" }], createdAt: "2026-12-07",
      }],
    });
    vi.mocked(repository.findCurrentSourcesForHistory!).mockResolvedValue([]);
    vi.mocked(repository.searchPublishedSources).mockResolvedValue([]);

    const events = await collect(service.askStream(admin, { sessionId: "session", question: "再解释一下" }));

    expect(events.at(-1)).toMatchObject({ type: "done", status: "refused", refusalReason: "no_retrieval_results" });
    expect(stream).not.toHaveBeenCalled();
    expect(wikiSearch).toHaveBeenCalledWith("事务是什么？", 3);
    expect(JSON.stringify(events)).not.toContain("stale article quote");
  });

  it("uses the first article question and successful exchange to explain an ambiguous follow-up with refreshed evidence", async () => {
    const { service, repository, stream, wikiSearch } = fixture();
    vi.mocked(repository.getSession!).mockResolvedValue({
      id: "session", title: "数据库事务", createdAt: "2026-12-07", updatedAt: "2026-12-07",
      messages: [{ id: "first", question: "这篇文章讲了什么？", answer: "它介绍事务的一致性保证。", status: "succeeded", modelId: "deepseek-chat", inputTokens: 10, outputTokens: 5, citations: [{ id: "c", articleVersionId: "old-version", slug: "article", title: "文章", url: "/articles/article", quote: "旧版本引用", availability: "changed" }], createdAt: "2026-12-07" }],
    });
    vi.mocked(repository.searchPublishedSources).mockResolvedValue([]);
    vi.mocked(repository.findCurrentSourcesForHistory!).mockResolvedValue([{ ...source, articleVersionId: "new-version", contentText: "当前版本：数据库事务保证状态变更的一致性。" }]);
    stream.mockImplementation(async function* () {
      yield { content: JSON.stringify({ ...answer, citations: [{ sourceId: "new-version", quote: "当前版本：数据库事务保证状态变更的一致性。" }] }) };
      yield { finishReason: "stop", usage: { prompt_tokens: 2, completion_tokens: 3 } };
    });
    const events = await collect(service.askStream(admin, { sessionId: "session", question: "没理解，再解释一下" }));
    expect(events.at(-1)).toMatchObject({ type: "done", status: "succeeded" });
    expect(stream.mock.calls[0][0]).toMatchObject({
      question: "没理解，再解释一下",
      conversationHistory: [{ question: "这篇文章讲了什么？", answer: "它介绍事务的一致性保证。" }],
      sources: [{ articleVersionId: "new-version", contentText: "当前版本：数据库事务保证状态变更的一致性。" }],
    });
    expect(repository.findCurrentSourcesForHistory).toHaveBeenCalledWith(["old-version"], "没理解，再解释一下", 5);
    expect(wikiSearch).toHaveBeenCalledWith("没理解，再解释一下", 3);
  });

  it("lets an explicit new topic replace the prior topic when retrieving evidence", async () => {
    const { service, repository, stream, wikiSearch } = fixture();
    vi.mocked(repository.getSession!).mockResolvedValue({
      id: "session", title: "Redis", createdAt: "2026-12-07", updatedAt: "2026-12-07",
      messages: [{ id: "first", question: "Redis 是什么？", answer: "Redis 是内存数据库。", status: "succeeded", modelId: "deepseek-chat", inputTokens: 10, outputTokens: 5, citations: [{ id: "c", articleVersionId: "redis-v", slug: "redis", title: "Redis", url: "/articles/redis", quote: "Redis 原文" }], createdAt: "2026-12-07" }],
    });
    vi.mocked(repository.findCurrentSourcesForHistory!).mockResolvedValue([{ ...source, articleVersionId: "redis-v", contentText: "Redis 原文" }]);
    wikiSearch.mockResolvedValue([{ slug: "docker", title: "Docker", body: "容器", sources: [{ articleVersionId: "docker-v" }] }]);
    vi.mocked(repository.findPublishedSources).mockResolvedValue([{ ...source, articleVersionId: "docker-v", contentText: "Docker 原文" }]);
    await collect(service.askStream(admin, { sessionId: "session", question: "Docker 再解释一下" }));
    expect(wikiSearch).toHaveBeenCalledWith("Docker 再解释一下", 3);
    expect(repository.findCurrentSourcesForHistory).not.toHaveBeenCalled();
    expect(stream.mock.calls[0][0].sources.map(({ articleVersionId }) => articleVersionId)).toEqual(["docker-v"]);
    expect(stream.mock.calls[0][0].conversationHistory).toHaveLength(1);
  });

  it.each(["再解释一下", "这篇文章讲了什么？"])("does not use failed history and asks for a topic for %s without a successful turn", async (question) => {
    const { service, repository, stream, wikiSearch } = fixture();
    vi.mocked(repository.getSession!).mockResolvedValue({ id: "session", title: "空会话", createdAt: "2026-12-07", updatedAt: "2026-12-07", messages: [
      { id: "failed", question: "Redis 是什么？", answer: "失败答案", status: "failed", modelId: "deepseek-chat", inputTokens: null, outputTokens: null, citations: [], createdAt: "2026-12-07" },
    ] });
    const events = await collect(service.askStream(admin, { sessionId: "session", question }));
    expect(events.at(-1)).toMatchObject({ type: "done", status: "refused", refusalReason: "missing_reference", answer: expect.stringContaining("请补充") });
    expect(stream).not.toHaveBeenCalled();
    expect(wikiSearch).not.toHaveBeenCalled();
  });

  it("waits for its turn before reading history and keeps the history within configured limits", async () => {
    const settings = { ...QA_SETTINGS_DEFAULTS, enabled: true, historyMaxTurns: 1, historyMaxChars: 100, inputContextMaxTokens: 8000 };
    const { service, repository, stream } = fixture({ settings });
    const order: string[] = [];
    vi.mocked(repository.waitForTurn).mockImplementation(async () => { order.push("wait"); return true; });
    vi.mocked(repository.getSession!).mockImplementation(async () => {
      order.push("history");
      return { id: "session", title: "Redis", createdAt: "2026-12-07", updatedAt: "2026-12-07", messages: [
        { id: "one", question: "旧问题", answer: "旧回答", status: "succeeded", modelId: "deepseek-chat", inputTokens: 1, outputTokens: 1, citations: [], createdAt: "2026-12-07" },
        { id: "two", question: "Redis 是什么？", answer: "Redis 是内存数据库。", status: "succeeded", modelId: "deepseek-chat", inputTokens: 1, outputTokens: 1, citations: [], createdAt: "2026-12-07" },
      ] };
    });
    await collect(service.askStream(admin, { sessionId: "session", question: "再解释一下" }));
    expect(order).toEqual(["wait", "history"]);
    expect(stream.mock.calls[0][0].conversationHistory).toHaveLength(1);
    expect(JSON.stringify(stream.mock.calls[0][0].conversationHistory).length).toBeLessThanOrEqual(100);
  });

  it("refuses an unavailable bound article with an explicit switch suggestion and no topic fallback", async () => {
    const { service, repository, stream, wikiSearch } = fixture();
    vi.mocked(repository.getSessionSummary!).mockResolvedValue({
      id: "session", title: "文章问答", titleSource: "fallback", createdAt: "2026-12-07", updatedAt: "2026-12-07", lastQuestionAt: null,
      articleScope: { articleId: "42", title: "已下架文章", available: false },
    });
    vi.mocked(repository.getScopedSource!).mockResolvedValue(undefined);
    const events = await collect(service.askStream(admin, { sessionId: "session", question: "再解释一下" }));
    expect(events.at(-1)).toMatchObject({ type: "done", status: "refused", refusalReason: "scoped_source_unavailable", answer: expect.stringContaining("请切换为主题问答") });
    expect(stream).not.toHaveBeenCalled();
    expect(wikiSearch).not.toHaveBeenCalled();
    expect(repository.searchPublishedSources).not.toHaveBeenCalled();
  });

  it("explains that a refused out-of-scope question can explicitly switch to topic Q&A", async () => {
    const { service, repository, stream } = fixture();
    vi.mocked(repository.getSessionSummary!).mockResolvedValue({
      id: "session", title: "文章问答", titleSource: "fallback", createdAt: "2026-12-07", updatedAt: "2026-12-07", lastQuestionAt: null,
      articleScope: { articleId: "42", title: "事务文章", available: true },
    });
    vi.mocked(repository.getScopedSource!).mockResolvedValue(source);
    stream.mockImplementation(async function* () {
      yield { content: JSON.stringify({ ...answer, refused: true, evidence_supported: false, citations: [] }) };
      yield { finishReason: "stop", usage: { prompt_tokens: 2, completion_tokens: 3 } };
    });
    const events = await collect(service.askStream(admin, { sessionId: "session", question: "Docker 是什么？" }));
    expect(events.at(-1)).toMatchObject({ type: "done", status: "refused", answer: expect.stringContaining("请切换为主题问答") });
  });

  it("uses Wiki to locate current article evidence and bounds every context before calling the provider", async () => {
    const { service, repository, stream, wikiSearch } = fixture();
    wikiSearch.mockResolvedValue(Array.from({ length: 4 }, (_, i) => ({ slug: `wiki-${i}`, title: "主题", body: "文".repeat(5000), sources: [{ articleVersionId: `version-${i}` }] })));
    vi.mocked(repository.findPublishedSources).mockResolvedValue(Array.from({ length: 6 }, (_, i) => ({ ...source, articleVersionId: `version-${i}`, contentText: "文".repeat(2000) })));
    await collect(service.askStream(admin, { question: "主题" }));
    expect(wikiSearch).toHaveBeenCalledWith("主题", 3);
    expect(repository.searchPublishedSources).not.toHaveBeenCalled();
    const context = stream.mock.calls[0][0];
    expect(context.wikiPages).toHaveLength(3);
    expect(context.wikiPages.every(({ body }) => body.length === 4000)).toBe(true);
    expect(context.sources).toHaveLength(5);
    expect(context.sources.every(({ contentText }) => contentText.length === 2000)).toBe(true);
  });

  it("falls back to articles when Wiki has no valid current sources, and refuses when both searches are empty", async () => {
    const { service, repository, stream, wikiSearch } = fixture();
    wikiSearch.mockResolvedValue([{ slug: "old", title: "旧主题", body: "正文", sources: [{ articleVersionId: "old-version" }] }]);
    vi.mocked(repository.findPublishedSources).mockResolvedValue([]);
    expect((await collect(service.askStream(admin, { question: "问题" }))).at(-1)).toMatchObject({ type: "done", status: "succeeded" });
    expect(stream).toHaveBeenCalledWith(expect.objectContaining({ wikiPages: [], sources: [{ ...source, evidenceSegments: [source.contentText] }] }));
    stream.mockClear();
    vi.mocked(repository.searchPublishedSources).mockResolvedValue([]);
    expect((await collect(service.askStream(admin, { question: "没有证据" }))).at(-1)).toMatchObject({ type: "done", status: "refused", refusalReason: "no_retrieval_results", answer: expect.stringContaining("未检索到相关"), citations: [] });
    expect(stream).not.toHaveBeenCalled();
  });

  it("deduplicates articles, selects separate long passages within total budgets, and rejects cross-passage citations", async () => {
    const settings = { ...QA_SETTINGS_DEFAULTS, enabled: true, articleFullTextMaxChars: 1000, articleExcerptMaxChars: 80, articleTotalContextMaxChars: 2200, inputContextMaxTokens: 12000 };
    const { service, repository, stream, wikiSearch } = fixture({ settings });
    wikiSearch.mockResolvedValue([{ slug: "docker", title: "Docker", body: "容器主题", sources: [{ articleVersionId: "long-a" }, { articleVersionId: "long-a" }, { articleVersionId: "long-b" }] }]);
    const contentText = ["Docker 第一段提供容器定义。", "无关资料。".repeat(200), "Docker 最后一段总结用途。"].join("\n\n");
    vi.mocked(repository.findPublishedSources).mockResolvedValue([
      { ...source, articleVersionId: "long-a", contentText },
      { ...source, articleVersionId: "long-a", contentText },
      { ...source, articleVersionId: "long-b", contentText },
    ]);
    stream.mockImplementation(async function* () {
      yield { content: JSON.stringify({ answer: "不应接受跨段引用。", refused: false, evidence_supported: true, citations: [{ sourceId: "long-a", quote: "Docker 第一段提供容器定义。⟦省略的原文片段⟧Docker 最后一段总结用途。" }] }) };
      yield { finishReason: "stop", usage: { prompt_tokens: 12, completion_tokens: 4 } };
    });
    const result = await collect(service.askStream(admin, { question: "Docker" }));
    const sent = stream.mock.calls[0][0].sources;
    expect(sent).toHaveLength(2);
    expect(sent.every((item) => item.contentText.length <= 2200)).toBe(true);
    expect(sent.every((item) => item.evidenceSegments?.length === 2)).toBe(true);
    expect(sent.every((item) => item.contentText.length < 1000)).toBe(true);
    expect(result.at(-1)).toMatchObject({ type: "done", status: "refused", refusalReason: "invalid_citation", citations: [] });
  });

  it("applies saved context, timeout, question and quota settings and the saved default model", async () => {
    const { service, repository, stream, wikiSearch } = fixture({ settings: { ...QA_SETTINGS_DEFAULTS, enabled: true, questionMaxChars: 20, requestTimeoutSeconds: 7, wikiMaxPages: 1, articleFallbackMaxSources: 1, wikiPageMaxChars: 11, articleExcerptMaxChars: 13, dailySuccessLimit: 2, defaultModelId: "deepseek-reasoner" }, modelIds: ["deepseek-reasoner"] });
    wikiSearch.mockResolvedValue([{ slug: "wiki", title: "主题", body: "文".repeat(30), sources: [{ articleVersionId: "version" }] }]);
    stream.mockImplementation(async function* () {
      yield { content: JSON.stringify({ ...answer, citations: [{ sourceId: "version", quote: source.contentText.slice(0, 13) }] }) };
      yield { finishReason: "stop", usage: { prompt_tokens: 2, completion_tokens: 3 } };
    });
    await collect(service.askStream(admin, { question: "短问题" }));
    expect(repository.findPublishedSources).toHaveBeenCalledWith(["version"], "短问题", 1);
    expect(stream).toHaveBeenCalledWith(expect.objectContaining({ modelId: "deepseek-reasoner", timeoutMs: 7000, sources: [{ ...source, contentText: source.contentText, evidenceSegments: [source.contentText] }] }));
    expect(stream.mock.calls[0][0].wikiPages[0].body).toHaveLength(11);
    expect(repository.settleQuestion).toHaveBeenCalledWith(expect.objectContaining({ dailySuccessLimit: 2 }));
  });

  it("shares a 65-second queue budget and settles queue timeout without calling the provider", async () => {
    const { service, repository, stream } = fixture();
    vi.mocked(repository.beginQuestion).mockResolvedValue({ allowed: true, messageId: "message", sessionId: "session", waitedMs: 50_000, submissionSequence: 2 });
    vi.mocked(repository.waitForTurn).mockResolvedValue(false);
    expect((await collect(service.askStream(admin, { question: "问题" }))).at(-1)).toMatchObject({ type: "error", code: "TIMEOUT" });
    expect(repository.waitForTurn).toHaveBeenCalledWith(expect.objectContaining({ timeoutMs: 15_000 }));
    expect(repository.settleQuestion).toHaveBeenCalledWith(expect.objectContaining({ status: "timed_out" }));
    expect(stream).not.toHaveBeenCalled();
  });

  it("accepts a long supported paraphrase without a business answer character limit", async () => {
    const { service, stream, repository } = fixture();
    const longAnswer = "文章说明事务可以让状态变更保持一致。".repeat(1000);
    stream.mockImplementation(async function* () {
      yield { hasReasoningContent: true };
      yield { content: JSON.stringify({ ...answer, answer: longAnswer }) };
      yield { finishReason: "stop", usage: { prompt_tokens: 2, completion_tokens: 3 } };
    });
    const events = await collect(service.askStream(admin, { question: "文章讲什么？" }));
    expect(events.at(-1)).toMatchObject({ type: "done", status: "succeeded", answer: longAnswer, citations: [{ articleVersionId: "version" }] });
    expect(events.filter(({ type }) => type === "reasoning")).toEqual([{ type: "reasoning", state: "started" }, { type: "reasoning", state: "finished" }]);
    expect(repository.settleQuestion).toHaveBeenCalledOnce();
  });

  it.each([false, true])("uses the server diagnostic snapshot for provider calls and failed settlement: %s", async (diagnosticLoggingEnabled) => {
    const { service, stream, repository } = fixture({ settings: { ...QA_SETTINGS_DEFAULTS, enabled: true, diagnosticLoggingEnabled } });
    stream.mockImplementation(async function* () { yield { content: "{" }; throw new Error("private provider response"); });
    vi.mocked(repository.settleQuestion).mockRejectedValue(Object.assign(new Error("private database query Cookie=secret"), { code: "08006" }));
    const logger = vi.spyOn(console, "error").mockImplementation(() => {});
    const events = await collect(service.askStream(admin, { question: "private question" }));
    expect(events.at(-1)).toMatchObject({ type: "error", code: "MODEL_UNAVAILABLE" });
    expect(stream).toHaveBeenCalledOnce();
    expect(stream).toHaveBeenCalledWith(expect.objectContaining({ diagnosticsEnabled: diagnosticLoggingEnabled }));
    expect(logger).toHaveBeenCalledTimes(diagnosticLoggingEnabled ? 1 : 0);
    expect(JSON.stringify(logger.mock.calls)).not.toMatch(/private|Cookie|secret/);
  });

  it("returns a quota refusal if successful settlement loses the quota race", async () => {
    const { service, repository } = fixture();
    vi.mocked(repository.settleQuestion).mockResolvedValue(false);
    expect((await collect(service.askStream(admin, { question: "问题" }))).at(-1)).toMatchObject({ type: "done", status: "refused", answer: "今日成功回答次数已用完。", citations: [] });
  });

  it("does not treat an unsupported answer as a successful result", async () => {
    const { service, stream, repository } = fixture();
    stream.mockImplementation(async function* () {
      yield { content: JSON.stringify({ ...answer, evidence_supported: false }) };
      yield { finishReason: "stop", usage: { prompt_tokens: 2, completion_tokens: 3 } };
    });
    expect((await collect(service.askStream(admin, { question: "问题" }))).at(-1)).toMatchObject({ type: "done", status: "refused", citations: [] });
    expect(repository.settleQuestion).not.toHaveBeenCalledWith(expect.objectContaining({ status: "succeeded" }));
  });
});
