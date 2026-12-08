import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ database: undefined as PGlite | undefined, connectLock: Promise.resolve() }));
vi.mock("@/lib/db", () => ({
  pool: {
    query: (...args: Parameters<PGlite["query"]>) => state.database!.query(...args),
    connect: async () => {
      // PGlite exposes one database connection here; serialize transaction clients to model its
      // supported transaction boundary. This does not prove PostgreSQL cross-connection locking.
      const prior = state.connectLock;
      let unlock: () => void = () => {};
      state.connectLock = new Promise<void>((resolve) => { unlock = resolve; });
      await prior;
      let released = false;
      return {
        query: async (...args: Parameters<PGlite["query"]>) => {
          const query = String(args[0]).trim().toUpperCase();
          const result = await state.database!.query(...args);
          if (query === "COMMIT" || query === "ROLLBACK") unlock();
          return result;
        },
        release: () => { if (!released) { released = true; unlock(); } },
      };
    },
  },
}));

import { qaRepository } from "./repository";
import { createQaService, type QaProvider } from "./service";
import type { Session } from "@/lib/auth/types";
import { QA_SETTINGS_DEFAULTS } from "./settings";
import type { QaStreamEvent } from "./sse";
import { createQaSseResponse } from "./stream-route";
import { readQaStream } from "./client-stream";

async function collect(events: AsyncIterable<QaStreamEvent>) {
  const result = [];
  for await (const event of events) result.push(event);
  return result.at(-1);
}

describe("Q&A repository", () => {
  let database: PGlite;
  let adminId: string;
  let articleVersionId: string;
  let articlePublicId: string;

  async function createSession(): Promise<string> {
    const result = await database.query<{ id: string }>(`
      INSERT INTO qa_sessions (admin_id)
      VALUES ($1) RETURNING id
    `, [adminId]);
    return result.rows[0].id;
  }

  beforeEach(async () => {
    database = new PGlite();
    state.database = database;
    state.connectLock = Promise.resolve();
    const migrationFiles = (await readdir(path.join(process.cwd(), "db/migrations")))
      .filter((file) => /^\d+_.*\.sql$/.test(file))
      .sort();
    for (const file of migrationFiles) {
      await database.exec(await readFile(path.join(process.cwd(), "db/migrations", file), "utf8"));
    }
    // Mirror the current database's Q&A table shape. Earlier Q&A migrations include
    // generic actor/timestamp fields that are no longer present in the live tables.
    await database.exec(`
      ALTER TABLE qa_sessions DROP COLUMN created_by, DROP COLUMN updated_by;
      ALTER TABLE qa_daily_quotas
        ADD COLUMN reserved_count integer NOT NULL DEFAULT 0 CHECK (reserved_count BETWEEN 0 AND 5),
        DROP COLUMN created_at, DROP COLUMN created_by, DROP COLUMN updated_at, DROP COLUMN updated_by, DROP COLUMN del_flag;
      ALTER TABLE qa_messages DROP COLUMN created_by, DROP COLUMN updated_by;
      ALTER TABLE qa_citations DROP COLUMN created_by, DROP COLUMN updated_by, DROP COLUMN updated_at;
    `);
    const admin = await database.query<{ id: string }>(`
      INSERT INTO users (email, display_name, password_hash, role, status)
      VALUES ('admin@example.test', 'Admin', 'hash', 'admin', 'active') RETURNING id
    `);
    adminId = admin.rows[0].id;
    const category = await database.query<{ id: string }>(
      "INSERT INTO categories (slug, name, created_by, updated_by) VALUES ('engineering', 'Engineering', $1, $1) RETURNING id",
      [adminId],
    );
    const article = await database.query<{ id: string; public_id: string }>(
      "INSERT INTO articles (slug, category_id, created_by, updated_by) VALUES ('article', $1, $2, $2) RETURNING id, public_id",
      [category.rows[0].id, adminId],
    );
    articlePublicId = article.rows[0].public_id;
    const version = await database.query<{ id: string }>(`
      INSERT INTO article_versions (article_id, version_number, status, title, summary, content_text, cover, read_minutes, published_at, created_by, updated_by)
      VALUES ($1, 1, 'published', 'Article', 'Summary', '数据库事务保证状态变更的一致性。', 'content', 1, '2026-11-15', $2, $2) RETURNING id
    `, [article.rows[0].id, adminId]);
    articleVersionId = version.rows[0].id;
    await database.query("UPDATE articles SET current_published_version_id = $2 WHERE id = $1", [article.rows[0].id, articleVersionId]);
  });

  afterEach(async () => {
    state.database = undefined;
    await database.close();
  });

  it("restores the same missing-reference refusal after SSE completion and session reload", async () => {
    const service = createQaService({ repository: qaRepository, enabled: true, wikiSearch: async () => [], provider: {
      async *stream() { throw new Error("A vague question must not invoke the provider"); },
    } });
    const admin = { id: adminId, role: "admin", status: "active", passwordResetRequired: false } as Session;
    const response = await createQaSseResponse(service.askStream(admin, { question: "再解释一下" }));
    const done = await collect(readQaStream(response, new AbortController().signal));
    expect(done).toMatchObject({ type: "done", status: "refused", refusalReason: "missing_reference", inputTokens: 0, outputTokens: 0 });
    if (done?.type !== "done") throw new Error("Expected a completed refusal");
    const restored = await service.getSession(admin, done.sessionId);
    expect(restored.messages[0]).toMatchObject({ status: done.status, answer: done.answer, refusalReason: done.refusalReason,
      citations: [], inputTokens: done.inputTokens, outputTokens: done.outputTokens });
  });

  it("persists empty retrieval and unavailable article-scope reasons without invoking the provider or changing scope", async () => {
    const admin = { id: adminId, role: "admin", status: "active", passwordResetRequired: false } as Session;
    const stream = vi.fn<QaProvider["stream"]>(async function* () {
      yield { content: JSON.stringify({ answer: "无法回答", refused: true, evidence_supported: false, citations: [] }) };
      yield { finishReason: "stop", usage: { prompt_tokens: 8, completion_tokens: 2 } };
    });
    const service = createQaService({ repository: qaRepository, enabled: true, wikiSearch: async () => [], provider: { stream },
      settings: { ...QA_SETTINGS_DEFAULTS, enabled: true, diagnosticLoggingEnabled: false } });
    const empty = await collect(readQaStream(await createQaSseResponse(service.askStream(admin, { question: "QuantumXYZ 是什么？" })), new AbortController().signal));
    expect(empty).toMatchObject({ type: "done", status: "refused", refusalReason: "no_retrieval_results" });
    if (empty?.type !== "done") throw new Error("Expected empty-retrieval refusal");
    expect((await service.getSession(admin, empty.sessionId)).messages[0]).toMatchObject({ answer: empty.answer, refusalReason: empty.refusalReason, inputTokens: 0, outputTokens: 0 });
    expect(stream).not.toHaveBeenCalled();
    const bound = await collect(service.askStream(admin, { articleId: articlePublicId, question: "这篇文章讲了什么" }));
    if (bound?.type !== "done") throw new Error("Expected bound session");
    await database.query("UPDATE articles SET archived_at = now()");
    stream.mockClear();
    const unavailable = await collect(readQaStream(await createQaSseResponse(service.askStream(admin, { sessionId: bound.sessionId, question: "再解释一下" })), new AbortController().signal));
    expect(unavailable).toMatchObject({ type: "done", status: "refused", refusalReason: "scoped_source_unavailable" });
    if (unavailable?.type !== "done") throw new Error("Expected unavailable-source refusal");
    const restored = await service.getSession(admin, bound.sessionId);
    expect(restored.articleScope).toMatchObject({ articleId: articlePublicId, available: false });
    expect(restored.messages.at(-1)).toMatchObject({ answer: unavailable.answer, refusalReason: unavailable.refusalReason, inputTokens: 0, outputTokens: 0 });
    expect(stream).not.toHaveBeenCalled();
  });

  it("keeps model refusals, citation failures, source rechecks and operational failures consistent through SSE and history without spending success quota", async () => {
    const admin = { id: adminId, role: "admin", status: "active", passwordResetRequired: false } as Session;
    const sessionId = await createSession();
    type Scenario = "model_refused" | "unsupported" | "unknown_source" | "forged_quote" | "missing_citation" | "source_changed" | "provider_failed" | "timeout" | "incomplete" | "cancelled" | "success";
    let scenario: Scenario = "success";
    let abort = new AbortController();
    const stream: QaProvider["stream"] = async function* () {
      if (scenario === "provider_failed") throw new Error("private provider failure");
      if (scenario === "timeout") throw new DOMException("private timeout", "TimeoutError");
      const quote = "数据库事务保证状态变更的一致性。";
      yield { content: JSON.stringify({ answer: "临时回答", refused: scenario === "model_refused", evidence_supported: scenario !== "unsupported",
        citations: scenario === "missing_citation" ? [] : [{ sourceId: scenario === "unknown_source" ? "invented" : articleVersionId, quote: scenario === "forged_quote" ? "伪造原文" : quote }] }) };
      if (scenario === "incomplete") return;
      if (scenario === "source_changed") await database.query("UPDATE articles SET archived_at = now()");
      if (scenario === "cancelled") abort.abort();
      yield { finishReason: "stop", usage: { prompt_tokens: 12, completion_tokens: 4 } };
    };
    const service = createQaService({ repository: qaRepository, enabled: true, wikiSearch: async () => [], provider: { stream },
      settings: { ...QA_SETTINGS_DEFAULTS, enabled: true, dailySuccessLimit: 1, diagnosticLoggingEnabled: false } });
    const cases: Array<[Scenario, string, string | null]> = [
      ["model_refused", "refused", "insufficient_evidence"], ["unsupported", "refused", "insufficient_evidence"],
      ["unknown_source", "refused", "invalid_citation"], ["forged_quote", "refused", "invalid_citation"], ["missing_citation", "refused", "invalid_citation"],
      ["source_changed", "refused", "invalid_citation"], ["provider_failed", "failed", null], ["timeout", "timed_out", null],
      ["incomplete", "failed", null], ["cancelled", "failed", null],
    ];
    for (const [value, status, reason] of cases) {
      scenario = value;
      abort = new AbortController();
      const events: QaStreamEvent[] = [];
      const response = await createQaSseResponse(service.askStream(admin, { sessionId, question: "数据库事务保证什么？" }, abort.signal));
      for await (const event of readQaStream(response, new AbortController().signal)) events.push(event);
      const terminal = events.at(-1)!;
      const saved = (await service.getSession(admin, sessionId)).messages.at(-1)!;
      expect(saved, value).toMatchObject({ status, refusalReason: reason, citations: [] });
      if (terminal.type === "done") {
        expect(terminal, value).toMatchObject({ status, refusalReason: reason, answer: saved.answer, inputTokens: saved.inputTokens, outputTokens: saved.outputTokens });
      } else {
        expect(terminal.type, value).toBe(value === "cancelled" ? "cancelled" : "error");
        expect(saved.answer, value).toBeNull();
        expect(events.some((event) => event.type === "done"), value).toBe(false);
      }
      await database.query("UPDATE articles SET archived_at = NULL");
    }
    scenario = "success";
    abort = new AbortController();
    await expect(collect(service.askStream(admin, { sessionId, question: "数据库事务保证什么？" }))).resolves.toMatchObject({ status: "succeeded" });
    await expect(collect(service.askStream(admin, { sessionId, question: "数据库事务保证什么？" }))).resolves.toMatchObject({ status: "refused", answer: "今日成功回答次数已用完。" });
    expect((await service.getSession(admin, sessionId)).messages.at(-1)).toMatchObject({ status: "refused", refusalReason: null, citations: [] });
  });

  it("limits successful answers per admin and Shanghai day, while failed attempts release the slot", async () => {
    const sessionId = await createSession();
    for (let index = 0; index < 5; index += 1) {
      const failed = await qaRepository.beginQuestion({ adminId, sessionId, question: `failed ${index}`, day: "2026-11-15" });
      expect(failed.allowed).toBe(true);
      await qaRepository.settleQuestion({ adminId, messageId: failed.messageId, status: "failed" });
    }

    const firstSuccess = await qaRepository.beginQuestion({ adminId, sessionId, question: "success 1", day: "2026-11-15" });
    expect(firstSuccess.allowed).toBe(true);
    await qaRepository.settleQuestion({ adminId, messageId: firstSuccess.messageId, status: "succeeded", answer: "answer", inputTokens: 2, outputTokens: 3 });

    for (let index = 1; index < 5; index += 1) {
      const accepted = await qaRepository.beginQuestion({ adminId, sessionId, question: `success ${index + 1}`, day: "2026-11-15" });
      expect(accepted.allowed).toBe(true);
      await qaRepository.settleQuestion({ adminId, messageId: accepted.messageId, status: "succeeded", answer: "answer", inputTokens: 2, outputTokens: 3 });
    }
    const denied = await qaRepository.beginQuestion({ adminId, sessionId, question: "one too many", day: "2026-11-15" });
    expect(denied.allowed).toBe(true);
    expect(await qaRepository.settleQuestion({
      adminId,
      messageId: denied.messageId,
      status: "succeeded",
      answer: "answer",
      inputTokens: 2,
      outputTokens: 3,
    })).toBe(false);

    const nextDay = await qaRepository.beginQuestion({ adminId, sessionId, question: "next day", day: "2026-11-16" });
    expect(nextDay.allowed).toBe(true);
    await qaRepository.settleQuestion({ adminId, messageId: nextDay.messageId, status: "timed_out" });

    await database.query("DELETE FROM users WHERE id = $1", [adminId]);
    const remaining = await database.query<{ count: string }>("SELECT count(*) FROM qa_sessions");
    expect(Number(remaining.rows[0].count)).toBe(0);
  });

  it("rolls back successful settlement and quota for an aborted stream", async () => {
    const reservation = await qaRepository.beginQuestion({ adminId, question: "cancelled", day: "2026-11-15" });
    const abort = new AbortController();
    abort.abort();
    await expect(qaRepository.settleQuestion({ adminId, messageId: reservation.messageId, status: "succeeded", answer: "answer", signal: abort.signal }))
      .rejects.toMatchObject({ name: "AbortError" });
    const message = await database.query<{ status: string }>("SELECT status FROM qa_messages WHERE id = $1", [reservation.messageId]);
    const quota = await database.query("SELECT successful_count FROM qa_daily_quotas WHERE admin_id = $1", [adminId]);
    expect(message.rows[0].status).toBe("processing");
    expect(quota.rows).toEqual([]);
    await qaRepository.settleQuestion({ adminId, messageId: reservation.messageId, status: "failed" });
  });

  it("deletes only the owning admin's session and cascades its messages and citations", async () => {
    const sessionId = await createSession();
    const question = await qaRepository.beginQuestion({ adminId, sessionId, question: "question", day: "2026-11-15" });
    await qaRepository.settleQuestion({
      adminId,
      messageId: question.messageId,
      status: "succeeded",
      answer: "answer",
      inputTokens: 2,
      outputTokens: 3,
      citations: [{ articleVersionId, slug: "article", title: "Article", url: "/articles/article", quote: "数据库事务保证状态变更的一致性。" }],
    });
    await expect(qaRepository.getSession(adminId, sessionId)).resolves.toMatchObject({
      messages: [{ status: "succeeded", citations: [{ articleVersionId, quote: "数据库事务保证状态变更的一致性。" }] }],
    });
    await qaRepository.deleteSession(adminId, sessionId);

    const messages = await database.query<{ count: string }>("SELECT count(*) FROM qa_messages");
    const citations = await database.query<{ count: string }>("SELECT count(*) FROM qa_citations");
    expect(Number(messages.rows[0].count)).toBe(0);
    expect(Number(citations.rows[0].count)).toBe(0);
  });

  it("returns unique IDs for multiple citations from the same article version", async () => {
    const sessionId = await createSession();
    const question = await qaRepository.beginQuestion({ adminId, sessionId, question: "question", day: "2026-11-15" });
    await qaRepository.settleQuestion({
      adminId,
      messageId: question.messageId,
      status: "succeeded",
      answer: "answer",
      citations: [
        { articleVersionId, slug: "article", title: "Article", url: "/articles/article", quote: "数据库事务保证状态变更的一致性。" },
        { articleVersionId, slug: "article", title: "Article", url: "/articles/article", quote: "状态变更的一致性。" },
      ],
    });

    const citations = (await qaRepository.getSession(adminId, sessionId))?.messages[0].citations;
    const citationIds = citations?.map((citation) => "id" in citation ? citation.id : undefined);

    expect(citations).toHaveLength(2);
    expect(citations?.every((citation) => citation.articleVersionId === articleVersionId)).toBe(true);
    expect(citationIds?.every((id) => typeof id === "string")).toBe(true);
    expect(new Set(citationIds).size).toBe(2);
  });

  it("marks historical citations as current, changed or unavailable without deleting saved quotes", async () => {
    const sessionId = await createSession();
    const question = await qaRepository.beginQuestion({ adminId, sessionId, question: "question", day: "2026-11-15" });
    await qaRepository.settleQuestion({
      adminId,
      messageId: question.messageId,
      status: "succeeded",
      answer: "answer",
      citations: [{ articleVersionId, slug: "article", title: "Article", url: "/articles/article", quote: "数据库事务保证状态变更的一致性。" }],
    });
    await expect(qaRepository.getSession(adminId, sessionId)).resolves.toMatchObject({ messages: [{ citations: [{ availability: "current", quote: "数据库事务保证状态变更的一致性。" }] }] });

    await database.query("UPDATE article_versions SET content_text = '更新后的文章正文' WHERE id = $1", [articleVersionId]);
    await expect(qaRepository.getSession(adminId, sessionId)).resolves.toMatchObject({ messages: [{ citations: [{ availability: "changed", quote: "数据库事务保证状态变更的一致性。" }] }] });

    await database.query("UPDATE articles SET archived_at = now() WHERE current_published_version_id = $1", [articleVersionId]);
    await expect(qaRepository.getSession(adminId, sessionId)).resolves.toMatchObject({ messages: [{ citations: [{ availability: "unavailable", quote: "数据库事务保证状态变更的一致性。" }] }] });
  });

  it("returns messages in server-assigned submission order rather than timestamp order", async () => {
    const sessionId = await createSession();
    const first = await qaRepository.beginQuestion({ adminId, sessionId, question: "first", day: "2026-11-15" });
    const second = await qaRepository.beginQuestion({ adminId, sessionId, question: "second", day: "2026-11-15" });
    await qaRepository.settleQuestion({ adminId, messageId: first.messageId, status: "failed" });
    await qaRepository.settleQuestion({ adminId, messageId: second.messageId, status: "failed" });
    await database.query("UPDATE qa_messages SET created_at = now() + interval '1 minute' WHERE id = $1", [first.messageId]);

    const result = await qaRepository.getSession(adminId, sessionId);

    expect(result?.messages.map(({ question }) => question)).toEqual(["first", "second"]);
  });

  it("commits the quota day and processing message before model work", async () => {
    const sessionId = await createSession();

    const reservation = await qaRepository.beginQuestion({ adminId, sessionId, question: "processing", day: "2026-11-15" });
    const state = await database.query<{ status: string }>(`
      SELECT status FROM qa_messages WHERE id = $1
    `, [reservation.messageId]);

    expect(state.rows[0]).toEqual({ status: "processing" });
    expect(reservation).not.toHaveProperty("sources");
    await qaRepository.settleQuestion({ adminId, messageId: reservation.messageId, status: "failed" });
  });

  it("creates a session and its first question using the current Q&A schema", async () => {
    const reservation = await qaRepository.beginQuestion({
      adminId,
      question: "first question",
      day: "2026-11-15",
      defaultThinkingMode: "enabled",
    });

    expect(reservation).toMatchObject({ allowed: true, submissionSequence: 1, thinkingMode: "enabled" });
    await qaRepository.settleQuestion({
      adminId,
      messageId: reservation.messageId,
      status: "succeeded",
      answer: "answer",
      modelId: "test-model",
      inputTokens: 3,
      outputTokens: 2,
    });

    const session = await qaRepository.getSession(adminId, reservation.sessionId);
    expect(session).toMatchObject({
      id: reservation.sessionId,
      title: "first question",
      thinkingMode: "enabled",
      messages: [{ question: "first question", status: "succeeded", modelId: "test-model", inputTokens: 3, outputTokens: 2 }],
    });
    expect(session?.messages[0].thinkingMode).toBe("enabled");
  });

  it("persists a changed session mode and each message's actual mode", async () => {
    const sessionId = await createSession();
    const first = await qaRepository.beginQuestion({ adminId, sessionId, question: "default mode", day: "2026-11-15" });
    const second = await qaRepository.beginQuestion({ adminId, sessionId, question: "enabled mode", day: "2026-11-15", thinkingMode: "enabled" });
    await qaRepository.settleQuestion({ adminId, messageId: first.messageId, status: "failed" });
    await qaRepository.settleQuestion({ adminId, messageId: second.messageId, status: "failed" });

    const session = await qaRepository.getSession(adminId, sessionId);
    expect(session?.thinkingMode).toBe("enabled");
    expect(session?.messages.map(({ thinkingMode }) => thinkingMode)).toEqual(["disabled", "enabled"]);
  });

  it("returns matching current article versions with complete source text for context selection", async () => {
    const category = await database.query<{ id: string }>("SELECT id FROM categories WHERE slug = 'engineering'");
    const irrelevantArticle = await database.query<{ id: string }>(`
      INSERT INTO articles (slug, category_id, created_by, updated_by)
      VALUES ('unrelated', $1, $2, $2) RETURNING id
    `, [category.rows[0].id, adminId]);
    const irrelevantVersion = await database.query<{ id: string }>(`
      INSERT INTO article_versions (article_id, version_number, status, title, summary, content_text, cover, read_minutes, published_at, created_by, updated_by)
      VALUES ($1, 1, 'published', '索引', '摘要', $2, 'content', 1, CURRENT_DATE, $3, $3) RETURNING id
    `, [irrelevantArticle.rows[0].id, "索引".repeat(2000), adminId]);
    await database.query("UPDATE articles SET current_published_version_id = $2 WHERE id = $1", [irrelevantArticle.rows[0].id, irrelevantVersion.rows[0].id]);

    const related = await qaRepository.searchPublishedSources("数据库事务有什么作用？", 5);

    expect(related).toHaveLength(1);
    expect(related[0]).toMatchObject({
      articleVersionId,
      slug: expect.stringMatching(/^\d+$/),
      url: expect.stringMatching(/^\/articles\/\d+$/),
      contentText: "数据库事务保证状态变更的一致性。",
    });
    expect(related[0].contentText.length).toBeLessThanOrEqual(1600);
    await expect(qaRepository.findPublishedSources([irrelevantVersion.rows[0].id], "事务", 5)).resolves.toMatchObject([
      { articleVersionId: irrelevantVersion.rows[0].id, title: "索引" },
    ]);
    await expect(qaRepository.findPublishedSources([articleVersionId], "事务", 5)).resolves.toMatchObject([
      { articleVersionId, contentText: "数据库事务保证状态变更的一致性。" },
    ]);
  });

  it("honors an article source limit above five while retaining the configured ceiling", async () => {
    const template = (await database.query<{ article_id: string }>("SELECT article_id FROM article_versions WHERE id = $1", [articleVersionId])).rows[0];
    const category = (await database.query<{ category_id: string }>("SELECT category_id FROM articles WHERE id = $1", [template.article_id])).rows[0].category_id;
    for (let i = 0; i < 6; i += 1) {
      const article = (await database.query<{ id: string }>("INSERT INTO articles (slug, category_id) VALUES ($1, $2) RETURNING id", [`source-${i}`, category])).rows[0].id;
      const version = (await database.query<{ id: string }>("INSERT INTO article_versions (article_id, version_number, status, title, summary, content_text, cover, read_minutes, published_at) VALUES ($1, 1, 'published', '事务', '摘要', '事务保证一致性。', 'content', 1, now()) RETURNING id", [article])).rows[0].id;
      await database.query("UPDATE articles SET current_published_version_id = $2 WHERE id = $1", [article, version]);
    }
    expect(await qaRepository.searchPublishedSources("事务", 6)).toHaveLength(6);
    expect(await qaRepository.searchPublishedSources("事务", 2)).toHaveLength(2);
  });

  it.each(["archived", "version_changed", "text_changed"])("refuses a citation whose source changes before final settlement: %s", async (change) => {
    const question = await qaRepository.beginQuestion({ adminId, question: "事务保证什么？", day: "2026-12-05" });
    if (change === "archived") await database.query("UPDATE articles SET archived_at = now() WHERE current_published_version_id = $1", [articleVersionId]);
    if (change === "version_changed") await database.query("UPDATE articles SET current_published_version_id = NULL WHERE current_published_version_id = $1", [articleVersionId]);
    if (change === "text_changed") await database.query("UPDATE article_versions SET content_text = '已变更正文' WHERE id = $1", [articleVersionId]);
    expect(await qaRepository.settleQuestion({ adminId, messageId: question.messageId, status: "succeeded", answer: "回答", inputTokens: 2, outputTokens: 1, citations: [{ articleVersionId, slug: "article", title: "Article", url: "/articles/1", quote: "数据库事务保证状态变更的一致性。" }] })).toBe("sources_changed");
    expect((await database.query("SELECT status, answer FROM qa_messages WHERE id = $1", [question.messageId])).rows[0]).toEqual({ status: "refused", answer: "来源文章已发生变化，请重新提问。" });
    expect((await database.query("SELECT * FROM qa_citations")).rows).toEqual([]);
    expect((await database.query("SELECT * FROM qa_daily_quotas")).rows).toEqual([]);
  });

  it("enforces a configured successful quota above five atomically", async () => {
    const questions = await Promise.all(Array.from({ length: 9 }, (_, i) => qaRepository.beginQuestion({ adminId, question: `问题${i}`, day: "2026-12-05" })));
    const results = await Promise.all(questions.map(({ messageId }) => qaRepository.settleQuestion({ adminId, messageId, status: "succeeded", answer: "回答", dailySuccessLimit: 7 })));
    expect(results.filter((result) => result === true)).toHaveLength(7);
    expect((await database.query("SELECT successful_count FROM qa_daily_quotas")).rows).toEqual([{ successful_count: 7 }]);
  });

  it("does not cap submitted calls by the number of in-flight requests", async () => {
    const sessionId = await createSession();
    const attempts = await Promise.all(Array.from({ length: 8 }, (_, index) =>
      qaRepository.beginQuestion({ adminId, sessionId, question: `pending ${index}`, day: "2026-11-15" }),
    ));

    expect(attempts.every(({ allowed }) => allowed)).toBe(true);
    for (const attempt of attempts) {
      await qaRepository.settleQuestion({ adminId, messageId: attempt.messageId, status: "failed" });
    }
  });

  it("atomically limits successful answers even when more than five calls are already in flight", async () => {
    const sessionId = await createSession();
    const attempts = await Promise.all(Array.from({ length: 8 }, (_, index) =>
      qaRepository.beginQuestion({ adminId, sessionId, question: `pending ${index}`, day: "2026-11-15" }),
    ));
    const outcomes = [];
    for (const attempt of attempts) {
      outcomes.push(await qaRepository.settleQuestion({
        adminId,
        messageId: attempt.messageId,
        status: "succeeded",
        answer: "answer",
        inputTokens: 2,
        outputTokens: 3,
      }));
    }

    const quota = await database.query<{ successful_count: number }>(
      "SELECT successful_count FROM qa_daily_quotas WHERE admin_id = $1 AND quota_day = '2026-11-15'", [adminId],
    );
    const statuses = await database.query<{ status: string; answer: string | null }>(
      "SELECT status, answer FROM qa_messages ORDER BY submission_sequence",
    );

    expect(outcomes.filter(Boolean)).toHaveLength(5);
    expect(quota.rows[0].successful_count).toBe(5);
    expect(statuses.rows.filter(({ status }) => status === "succeeded")).toHaveLength(5);
    expect(statuses.rows.filter(({ status }) => status === "refused")).toHaveLength(3);
    expect(statuses.rows.filter(({ answer }) => answer === "今日成功回答次数已用完。")).toHaveLength(3);
  });

  it("counts a successful answer on its Shanghai completion day", async () => {
    const sessionId = await createSession();
    const attempt = await qaRepository.beginQuestion({
      adminId,
      sessionId,
      question: "submitted before midnight",
      day: "2026-11-15",
    });

    await qaRepository.settleQuestion({
      adminId,
      messageId: attempt.messageId,
      status: "succeeded",
      answer: "answer",
      inputTokens: 2,
      outputTokens: 3,
      quotaDay: "2026-11-16",
    });

    const counts = await database.query<{ quota_day: string; successful_count: number }>(`
      SELECT quota_day::text, successful_count FROM qa_daily_quotas
      WHERE admin_id = $1 ORDER BY quota_day
    `, [adminId]);
    expect(counts.rows).toEqual([{ quota_day: "2026-11-16", successful_count: 1 }]);
  });

  it("matches the current Q&A schema without actor audit columns", async () => {
    const columns = await database.query<{ table_name: string; column_name: string }>(`
      SELECT table_name, column_name FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name IN (
        'qa_sessions', 'qa_daily_quotas', 'qa_messages', 'qa_citations'
      )
    `);
    const columnsByTable = new Map<string, Set<string>>();
    for (const { table_name: tableName, column_name: columnName } of columns.rows) {
      const tableColumns = columnsByTable.get(tableName) ?? new Set<string>();
      tableColumns.add(columnName);
      columnsByTable.set(tableName, tableColumns);
    }
    for (const table of ["qa_sessions", "qa_messages", "qa_citations"]) {
      expect(columnsByTable.get(table)).not.toContain("created_by");
      expect(columnsByTable.get(table)).not.toContain("updated_by");
    }
    expect([...columnsByTable.get("qa_daily_quotas")!]).toEqual(expect.arrayContaining([
      "admin_id", "quota_day", "successful_count", "reserved_count",
    ]));
    expect(columnsByTable.get("qa_daily_quotas")).not.toContain("updated_at");
    expect(columnsByTable.get("qa_daily_quotas")).not.toContain("updated_by");
  });

  it("keeps session reads, writes, and deletion scoped to the owning admin", async () => {
    const sessionId = await createSession();
    const otherAdmin = await database.query<{ id: string }>(`
      INSERT INTO users (email, display_name, password_hash, role, status)
      VALUES ('other-admin@example.test', 'Other Admin', 'hash', 'admin', 'active') RETURNING id
    `);
    const otherAdminId = otherAdmin.rows[0].id;

    await expect(qaRepository.getSession(otherAdminId, sessionId)).resolves.toBeUndefined();
    await expect(qaRepository.listSessions(otherAdminId)).resolves.toEqual([]);
    await qaRepository.deleteSession(otherAdminId, sessionId);
    await expect(qaRepository.getSession(adminId, sessionId)).resolves.toMatchObject({ id: sessionId });
    await expect(qaRepository.beginQuestion({
      adminId: otherAdminId,
      sessionId,
      question: "cross-admin question",
      day: "2026-11-15",
    })).rejects.toThrow("Q&A session is not available.");
  });

  it("binds a stable article id to a new session and reads the current published source", async () => {
    const reservation = await qaRepository.beginQuestion({ adminId, articleId: articlePublicId, question: "这篇文章讲了什么", day: "2026-12-07" });
    const summary = await qaRepository.getSessionSummary!(adminId, reservation.sessionId);
    expect(summary?.articleScope).toMatchObject({ articleId: articlePublicId, title: "Article", available: true });
    await expect(qaRepository.getScopedSource!(adminId, reservation.sessionId)).resolves.toMatchObject({ articleVersionId, title: "Article", contentText: "数据库事务保证状态变更的一致性。" });
  });

  it("rejects a forged or unavailable article id before creating a session", async () => {
    await expect(qaRepository.beginQuestion({ adminId, articleId: "999999", question: "问题", day: "2026-12-07" })).rejects.toMatchObject({ code: "INVALID_INPUT" });
    await expect(qaRepository.listSessions(adminId)).resolves.toEqual([]);
  });

  it("reads the updated published version for an existing article scope", async () => {
    const reservation = await qaRepository.beginQuestion({ adminId, articleId: articlePublicId, question: "问题", day: "2026-12-07" });
    const updated = await database.query<{ id: string }>(`
      INSERT INTO article_versions (article_id, version_number, status, title, summary, content_text, cover, read_minutes, published_at, created_by, updated_by)
      SELECT article_id, 2, 'published', 'Updated Article', 'Summary', '这是刚发布的新版原文。', 'content', 1, '2026-12-07', $2, $2
      FROM article_versions WHERE id = $1 RETURNING id
    `, [articleVersionId, adminId]);
    await database.query(`UPDATE article_versions SET status = 'archived' WHERE id = $1`, [articleVersionId]);
    await database.query(`UPDATE articles SET current_published_version_id = $2 WHERE public_id = $1`, [articlePublicId, updated.rows[0].id]);
    await expect(qaRepository.getScopedSource!(adminId, reservation.sessionId)).resolves.toMatchObject({ articleVersionId: updated.rows[0].id, title: "Updated Article", contentText: "这是刚发布的新版原文。" });
  });

  it("marks a bound source unavailable when the article is hidden and never falls back to another source", async () => {
    const reservation = await qaRepository.beginQuestion({ adminId, articleId: articlePublicId, question: "问题", day: "2026-12-07" });
    await database.query("UPDATE articles SET archived_at = now() WHERE public_id = $1", [articlePublicId]);
    await expect(qaRepository.getScopedSource!(adminId, reservation.sessionId)).resolves.toBeUndefined();
    await expect(qaRepository.getSessionSummary!(adminId, reservation.sessionId)).resolves.toMatchObject({ articleScope: { articleId: articlePublicId, available: false } });
  });

  it.each([
    ["deleted_at = now()", "文章被删除"],
    ["category_id = (SELECT id FROM categories WHERE slug = 'invalid-category')", "分类失效"],
  ])("marks a bound source unavailable after %s", async (change) => {
    const reservation = await qaRepository.beginQuestion({ adminId, articleId: articlePublicId, question: "问题", day: "2026-12-07" });
    if (change.startsWith("category_id")) {
      await database.query("INSERT INTO categories (slug, name, created_by, updated_by) VALUES ('invalid-category', 'Invalid', $1, $1)", [adminId]);
      await database.query("UPDATE categories SET del_flag = true WHERE slug = 'engineering'");
    } else await database.query(`UPDATE articles SET ${change} WHERE public_id = $1`, [articlePublicId]);
    await expect(qaRepository.getScopedSource!(adminId, reservation.sessionId)).resolves.toBeUndefined();
  });

  it("keeps article scope isolated by session owner and clears it only through an explicit switch", async () => {
    const first = await qaRepository.beginQuestion({ adminId, articleId: articlePublicId, question: "问题", day: "2026-12-07" });
    await qaRepository.beginQuestion({ adminId, sessionId: first.sessionId, articleId: "999999", question: "越权修改范围", day: "2026-12-07" });
    await expect(qaRepository.getSessionSummary!(adminId, first.sessionId)).resolves.toMatchObject({ articleScope: { articleId: articlePublicId } });
    const other = await database.query<{ id: string }>("INSERT INTO users (email, display_name, password_hash, role, status) VALUES ('other-scope@example.test', 'Other', 'hash', 'admin', 'active') RETURNING id");
    await expect(qaRepository.clearArticleScope!(other.rows[0].id, first.sessionId)).resolves.toBe(false);
    await expect(qaRepository.getSessionSummary!(adminId, first.sessionId)).resolves.toMatchObject({ articleScope: { articleId: articlePublicId } });
    await expect(qaRepository.clearArticleScope!(adminId, first.sessionId)).resolves.toBe(true);
    await expect(qaRepository.getSessionSummary!(adminId, first.sessionId)).resolves.not.toHaveProperty("articleScope");
  });

  it("stores validated AI titles once and orders summaries by the latest submitted question", async () => {
    const firstSession = await createSession();
    const secondSession = await createSession();
    const first = await qaRepository.beginQuestion({ adminId, sessionId: firstSession, question: "请基于《Redis》的原文回答：Redis 向量搜索", day: "2026-11-15" });
    const second = await qaRepository.beginQuestion({ adminId, sessionId: secondSession, question: "事务", day: "2026-11-15" });
    await qaRepository.settleQuestion({ adminId, messageId: first.messageId, status: "succeeded", answer: "回答", sessionTitle: "Redis 向量搜索" });
    await qaRepository.settleQuestion({ adminId, messageId: second.messageId, status: "failed" });
    const sessions = await qaRepository.listSessions(adminId);
    expect(sessions).toHaveLength(2);
    expect(sessions[0]).toMatchObject({ id: secondSession, title: "事务", titleSource: "fallback" });
    expect(sessions[1]).toMatchObject({ id: firstSession, title: "Redis 向量搜索", titleSource: "ai", lastQuestionAt: expect.any(String) });

    const another = await qaRepository.beginQuestion({ adminId, sessionId: firstSession, question: "后续追问", day: "2026-11-15" });
    await qaRepository.settleQuestion({ adminId, messageId: another.messageId, status: "failed", sessionTitle: "不得覆盖" });
    await expect(qaRepository.getSessionSummary!(adminId, firstSession)).resolves.toMatchObject({ title: "Redis 向量搜索", titleSource: "ai" });
  });

  it("leaves AI titles on fallback summaries when model title metadata is invalid", async () => {
    const sessionId = await createSession();
    const question = "请基于《Redis》的原文回答：向量索引";
    const pending = await qaRepository.beginQuestion({ adminId, sessionId, question, day: "2026-11-15" });
    await qaRepository.settleQuestion({ adminId, messageId: pending.messageId, status: "succeeded", answer: "回答", sessionTitle: "<script>不安全</script>" });
    await expect(qaRepository.getSessionSummary!(adminId, sessionId)).resolves.toMatchObject({ title: "Redis：向量索引", titleSource: "fallback" });
  });

  it("reclaims crashed processing questions after the maximum configured request plus queue budget, preserving a 365-second active request", async () => {
    const sessionId = await createSession();
    const crashed = await qaRepository.beginQuestion({ adminId, sessionId, question: "crashed", day: "2026-11-15" });
    const active = await qaRepository.beginQuestion({ adminId, sessionId, question: "still active", day: "2026-11-15" });
    await database.query("UPDATE qa_messages SET updated_at = now() - interval '381 seconds' WHERE id = $1", [crashed.messageId]);
    await database.query("UPDATE qa_messages SET updated_at = now() - interval '365 seconds' WHERE id = $1", [active.messageId]);

    const next = await qaRepository.beginQuestion({ adminId, sessionId, question: "next", day: "2026-11-15" });
    const rows = await database.query<{ id: string; status: string }>(`
      SELECT id, status FROM qa_messages WHERE id = ANY($1::uuid[])
    `, [[crashed.messageId, active.messageId, next.messageId]]);

    expect(Object.fromEntries(rows.rows.map(({ id, status }) => [id, status]))).toEqual({
      [crashed.messageId]: "timed_out",
      [active.messageId]: "processing",
      [next.messageId]: "processing",
    });
    await qaRepository.settleQuestion({ adminId, messageId: active.messageId, status: "failed" });
    await qaRepository.settleQuestion({ adminId, messageId: next.messageId, status: "failed" });
  });

  it("processes concurrent submissions through the ordered repository flow and allows at most five successes", async () => {
    const sessionId = await createSession();
    const providerCalls: string[] = [];
    const service = createQaService({
      repository: qaRepository,
      wikiSearch: async () => [],
      enabled: true,
      modelId: "test-model",
      provider: {
        async *stream({ question }) {
          providerCalls.push(question);
          if (question.includes("request-1")) {
            throw new Error("provider unavailable");
          }
          yield { content: JSON.stringify({
            answer: "数据库事务保证状态变更的一致性。", refused: false, evidence_supported: true,
            citations: [{ sourceId: articleVersionId, quote: "数据库事务保证状态变更的一致性。" }],
          }) };
          yield { finishReason: "stop", usage: { prompt_tokens: 2, completion_tokens: 1 } };
        },
      },
    });
    const session = {
      id: adminId,
      email: "admin@example.test",
      displayName: "Admin",
      role: "admin" as const,
      status: "active" as const,
      passwordResetRequired: false,
      sessionId: "auth-session",
      expiresAt: new Date("2026-11-15T12:00:00Z"),
    };

    const results = await Promise.allSettled(Array.from({ length: 8 }, (_, index) =>
      collect(service.askStream(session, { sessionId, question: `事务保证什么 request-${index + 1}` })),
    ));

    const quota = await database.query<{ successful_count: number }>("SELECT successful_count FROM qa_daily_quotas WHERE admin_id = $1", [adminId]);
    expect(providerCalls).toHaveLength(8);
    const calledSequence = providerCalls.map((question) => Number(question.match(/request-(\d+)/)?.[1]));
    expect(calledSequence).toEqual([...calledSequence].sort((left, right) => left - right));
    expect(quota.rows[0]).toEqual({ successful_count: 5 });
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(8);
    expect(results.filter((result) => result.status === "fulfilled" && result.value?.type === "error")).toHaveLength(1);
    expect(quota.rows[0].successful_count).toBe(5);
    const messages = await database.query<{ submission_sequence: number; status: string }>(`
      SELECT submission_sequence, status FROM qa_messages WHERE session_id = $1 ORDER BY submission_sequence
    `, [sessionId]);
    expect(messages.rows.map(({ submission_sequence }) => submission_sequence)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(messages.rows[0].status).toBe("failed");
    expect(messages.rows.filter(({ status }) => status === "succeeded")).toHaveLength(5);
    expect(messages.rows.filter(({ status }) => status === "refused")).toHaveLength(2);
  });

  it("retrieves title-only English technical names and sends a linked short article in full through the service", async () => {
    const category = await database.query<{ id: string }>("SELECT id FROM categories LIMIT 1");
    const article = await database.query<{ id: string; public_id: string }>(
      "INSERT INTO articles (slug, category_id, created_by, updated_by) VALUES ('docker-title-only', $1, $2, $2) RETURNING id, public_id",
      [category.rows[0].id, adminId],
    );
    const body = "容器平台可以隔离应用运行环境。\n\n镜像用于分发应用。";
    const version = await database.query<{ id: string }>(`
      INSERT INTO article_versions (article_id, version_number, status, title, summary, content_text, cover, read_minutes, published_at, created_by, updated_by)
      VALUES ($1, 1, 'published', 'Docker 容器技术', '容器文章', $2, 'content', 1, '2026-11-15', $3, $3) RETURNING id
    `, [article.rows[0].id, body, adminId]);
    await database.query("UPDATE articles SET current_published_version_id = $2 WHERE id = $1", [article.rows[0].id, version.rows[0].id]);
    await expect(qaRepository.searchPublishedSources("Docker 是什么", 5)).resolves.toMatchObject([
      { articleVersionId: version.rows[0].id, title: "Docker 容器技术", contentText: body },
    ]);

    const sessionId = await createSession();
    let sentSources: Array<{ articleVersionId: string; contentText: string }> = [];
    const service = createQaService({ repository: qaRepository, enabled: true, wikiSearch: async () => [], modelId: "test-model", provider: {
      async *stream({ sources }) {
        sentSources = sources;
        yield { content: JSON.stringify({ answer: "Docker 原文说明了容器平台。", refused: false, evidence_supported: true, citations: [{ sourceId: version.rows[0].id, quote: "容器平台可以隔离应用运行环境。" }] }) };
        yield { finishReason: "stop", usage: { prompt_tokens: 12, completion_tokens: 4 } };
      },
    } });
    const admin = { id: adminId, email: "admin@example.test", displayName: "Admin", role: "admin" as const, status: "active" as const, passwordResetRequired: false, sessionId: "session", expiresAt: new Date() };
    await expect(collect(service.askStream(admin, { sessionId, question: "Docker 是什么？" }))).resolves.toMatchObject({ status: "succeeded" });
    expect(sentSources).toMatchObject([{ articleVersionId: version.rows[0].id, contentText: body }]);
  });

  it("uses only prior successful turns and refreshes their cited article before a real service-to-provider follow-up", async () => {
    const sessionId = await createSession();
    const calls: Array<{ question: string; conversationHistory: Array<{ question: string; answer: string }>; sources: Array<{ articleVersionId: string; contentText: string }> }> = [];
    const service = createQaService({ repository: qaRepository, enabled: true, wikiSearch: async () => [], modelId: "test-model", provider: {
      async *stream({ question, conversationHistory = [], sources }) {
        calls.push({ question, conversationHistory, sources });
        yield { content: JSON.stringify({ answer: "本轮原文说明事务状态变化。", refused: false, evidence_supported: true, citations: [{ sourceId: sources[0].articleVersionId, quote: sources[0].contentText }] }) };
        yield { finishReason: "stop", usage: { prompt_tokens: 18, completion_tokens: 5 } };
      },
    } });
    const admin = { id: adminId, email: "admin@example.test", displayName: "Admin", role: "admin" as const, status: "active" as const, passwordResetRequired: false, sessionId: "auth-session", expiresAt: new Date() };
    await expect(collect(service.askStream(admin, { sessionId, question: "事务保证什么？" }))).resolves.toMatchObject({ status: "succeeded" });
    const failed = await qaRepository.beginQuestion({ adminId, sessionId, question: "失败轮次", day: "2026-11-15" });
    await qaRepository.settleQuestion({ adminId, messageId: failed.messageId, status: "failed" });

    const article = await database.query<{ id: string }>("SELECT article_id AS id FROM article_versions WHERE id = $1", [articleVersionId]);
    const updatedText = "事务采用原子提交来保证状态变化一致。";
    const updatedVersion = await database.query<{ id: string }>(`
      INSERT INTO article_versions (article_id, version_number, status, title, summary, content_text, cover, read_minutes, published_at, created_by, updated_by)
      VALUES ($1, 2, 'published', 'Article', 'Updated', $2, 'content', 1, '2026-11-16', $3, $3) RETURNING id
    `, [article.rows[0].id, updatedText, adminId]);
    await database.query("UPDATE articles SET current_published_version_id = $2 WHERE id = $1", [article.rows[0].id, updatedVersion.rows[0].id]);

    await expect(collect(service.askStream(admin, { sessionId, question: "没理解，再解释一下" }))).resolves.toMatchObject({ status: "succeeded" });
    expect(calls).toHaveLength(2);
    expect(calls[1]).toMatchObject({
      conversationHistory: [{ question: "事务保证什么？", answer: "本轮原文说明事务状态变化。" }],
      sources: [{ articleVersionId: updatedVersion.rows[0].id, contentText: updatedText }],
    });
    await expect(collect(service.askStream({ ...admin, id: "other-admin" }, { sessionId, question: "再解释一下" }))).rejects.toBeDefined();
    expect(calls).toHaveLength(2);
  });

  it("allows a valid linked article into a Wiki topic answer without a literal question match", async () => {
    const sessionId = await createSession();
    let sentSources: Array<{ articleVersionId: string; contentText: string }> = [];
    const service = createQaService({ repository: qaRepository, enabled: true, wikiSearch: async () => [{ slug: "transactions", title: "数据库事务", body: "事务保证原子性。", sources: [{ articleVersionId }] }], modelId: "test-model", provider: {
      async *stream({ sources }) {
        sentSources = sources;
        yield { content: JSON.stringify({ answer: "事务保证一致性。", refused: false, evidence_supported: true, citations: [{ sourceId: articleVersionId, quote: "数据库事务保证状态变更的一致性。" }] }) };
        yield { finishReason: "stop", usage: { prompt_tokens: 12, completion_tokens: 4 } };
      },
    } });
    const admin = { id: adminId, email: "admin@example.test", displayName: "Admin", role: "admin" as const, status: "active" as const, passwordResetRequired: false, sessionId: "session", expiresAt: new Date() };
    await expect(collect(service.askStream(admin, { sessionId, question: "事务是什么？" }))).resolves.toMatchObject({ status: "succeeded" });
    expect(sentSources).toMatchObject([{ articleVersionId, contentText: "数据库事务保证状态变更的一致性。" }]);
  });

  it("does not hold a database transaction while a provider call is pending", async () => {
    const sessionId = await createSession();
    let markStarted: () => void = () => {};
    let finishProvider: () => void = () => {};
    const providerStarted = new Promise<void>((resolve) => { markStarted = resolve; });
    const providerFinished = new Promise<void>((resolve) => { finishProvider = resolve; });
    const service = createQaService({
      repository: qaRepository,
      wikiSearch: async () => [],
      enabled: true,
      modelId: "test-model",
      provider: {
        async *stream() {
          markStarted();
          await providerFinished;
          yield { content: JSON.stringify({
            answer: "数据库事务保证状态变更的一致性。", refused: false, evidence_supported: true,
            citations: [{ sourceId: articleVersionId, quote: "数据库事务保证状态变更的一致性。" }],
          }) };
          yield { finishReason: "stop", usage: { prompt_tokens: 2, completion_tokens: 1 } };
        },
      },
    });
    const admin = {
      id: adminId, email: "admin@example.test", displayName: "Admin", role: "admin" as const,
      status: "active" as const, passwordResetRequired: false, sessionId: "session", expiresAt: new Date(),
    };

    const pending = collect(service.askStream(admin, { sessionId, question: "事务保证什么？" }));
    await providerStarted;
    const otherSession = await createSession();
    const otherRequest = await qaRepository.beginQuestion({ adminId, sessionId: otherSession, question: "another request", day: "2026-11-15" });
    expect(otherRequest.allowed).toBe(true);
    await qaRepository.settleQuestion({ adminId, messageId: otherRequest.messageId, status: "failed" });
    finishProvider();

    await expect(pending).resolves.toMatchObject({ status: "succeeded" });
  });
});
