import { randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Session } from "@/lib/auth/types";
import { QA_SETTINGS_DEFAULTS } from "./settings";
import type { QaStreamEvent } from "./sse";

const state = vi.hoisted(() => ({ pool: undefined as Pool | undefined }));
vi.mock("@/lib/db", () => ({ hasDatabase: true, pool: new Proxy({}, {
  get(_target, name) {
    const value = Reflect.get(state.pool!, name);
    return typeof value === "function" ? value.bind(state.pool) : value;
  },
}) }));
import { qaRepository } from "./repository";
import { createQaService } from "./service";

// Opt in explicitly. Never use the application's DATABASE_URL or migrate its public schema.
describe.skipIf(!process.env.QA_TEST_DATABASE_URL)("native PostgreSQL Q&A acceptance", () => {
  const schema = `qa_acceptance_${randomUUID().replaceAll("-", "")}`;
  let control: Pool;
  let pool: Pool;
  beforeAll(async () => {
    const connectionString = process.env.QA_TEST_DATABASE_URL!;
    if (!["127.0.0.1", "localhost", "[::1]"].includes(new URL(connectionString).hostname)) throw new Error("Acceptance tests require an explicitly configured local PostgreSQL instance.");
    control = new Pool({ connectionString, max: 1, connectionTimeoutMillis: 5000 });
    await control.query(`CREATE SCHEMA ${schema}`);
    pool = new Pool({ connectionString, max: 12, options: `-c search_path=${schema}`, connectionTimeoutMillis: 5000 });
    state.pool = pool;
    const root = path.join(process.cwd(), "db/migrations");
    for (const file of (await readdir(root)).filter((name) => /^\d+_.*\.sql$/.test(name)).sort()) await pool.query(await readFile(path.join(root, file), "utf8"));
  }, 30_000);
  afterAll(async () => {
    await pool?.end();
    // This identifier is locally generated, never accepted from env or user input.
    if (!/^qa_acceptance_[a-f0-9]{32}$/.test(schema)) throw new Error("Unexpected acceptance schema.");
    try { await control?.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`); }
    finally { await control?.end(); state.pool = undefined; }
  });

  async function fixture() {
    const id = randomUUID();
    await pool.query("INSERT INTO users (id, email, display_name, password_hash, role, status) VALUES ($1, $2, 'Admin', 'hash', 'admin', 'active')", [id, `${id}@example.test`]);
    const category = (await pool.query<{ id: string }>("INSERT INTO categories (slug, name) VALUES ($1, '工程') RETURNING id", [id])).rows[0].id;
    const article = (await pool.query<{ id: string }>("INSERT INTO articles (slug, category_id) VALUES ($1, $2) RETURNING id", [id, category])).rows[0].id;
    const version = (await pool.query<{ id: string }>("INSERT INTO article_versions (article_id, version_number, status, title, summary, content_text, cover, read_minutes, published_at) VALUES ($1, 1, 'published', '事务', '摘要', '事务保证一致性。', 'content', 1, now()) RETURNING id", [article])).rows[0].id;
    await pool.query("UPDATE articles SET current_published_version_id = $2 WHERE id = $1", [article, version]);
    return { admin: { id, role: "admin", status: "active", passwordResetRequired: false } as Session, article, version };
  }
  async function collect(events: AsyncIterable<QaStreamEvent>) {
    const result = [];
    for await (const event of events) result.push(event);
    return result.at(-1);
  }

  it("settles concurrent streams across real connections with at most five successes, excluding failure and timeout", async () => {
    const { admin, version } = await fixture();
    let arrivals = 0;
    let release: () => void = () => {};
    const barrier = new Promise<void>((resolve) => { release = resolve; });
    const calls = vi.fn();
    const service = createQaService({ repository: qaRepository, enabled: true, wikiSearch: async () => [], settings: { ...QA_SETTINGS_DEFAULTS, enabled: true, diagnosticLoggingEnabled: false }, provider: {
      async *stream({ question }) {
        calls();
        if (++arrivals === 8) release();
        await barrier;
        if (question.endsWith("0")) throw new Error("private upstream failure");
        if (question.endsWith("1")) throw new DOMException("private timeout", "TimeoutError");
        yield { content: JSON.stringify({ answer: "事务保证一致性。", refused: false, evidence_supported: true, citations: [{ sourceId: version, quote: "事务保证一致性。" }] }) };
        yield { finishReason: "stop", usage: { prompt_tokens: 2, completion_tokens: 1 } };
      },
    } });
    const results = await Promise.all(Array.from({ length: 8 }, (_, i) => collect(service.askStream(admin, { question: `事务 ${i}` }))));
    expect(calls).toHaveBeenCalledTimes(8);
    expect(results.filter((event) => event?.type === "done" && event.status === "succeeded")).toHaveLength(5);
    expect(results.filter((event) => event?.type === "done" && event.status === "refused")).toHaveLength(1);
    expect(results.filter((event) => event?.type === "error")).toHaveLength(2);
    expect((await pool.query("SELECT successful_count FROM qa_daily_quotas WHERE admin_id = $1", [admin.id])).rows).toEqual([{ successful_count: 5 }]);
    expect((await pool.query("SELECT status, count(*)::int AS count FROM qa_messages WHERE admin_id = $1 GROUP BY status ORDER BY status", [admin.id])).rows).toEqual([{ status: "failed", count: 1 }, { status: "refused", count: 1 }, { status: "succeeded", count: 5 }, { status: "timed_out", count: 1 }]);
  }, 20_000);

  it("refuses a source unpublished during generation without storing citations or incrementing quota", async () => {
    const { admin, article, version } = await fixture();
    const question = await qaRepository.beginQuestion({ adminId: admin.id, question: "事务", day: "2026-12-05" });
    await pool.query("UPDATE articles SET archived_at = now() WHERE id = $1", [article]);
    expect(await qaRepository.settleQuestion({ adminId: admin.id, messageId: question.messageId, status: "succeeded", answer: "事务保证一致性。", citations: [{ articleVersionId: version, slug: "article", title: "事务", url: "/articles/1", quote: "事务保证一致性。" }] })).toBe("sources_changed");
    expect((await pool.query("SELECT status FROM qa_messages WHERE id = $1", [question.messageId])).rows).toEqual([{ status: "refused" }]);
    expect((await pool.query("SELECT * FROM qa_citations WHERE message_id = $1", [question.messageId])).rows).toEqual([]);
    expect((await pool.query("SELECT * FROM qa_daily_quotas WHERE admin_id = $1", [admin.id])).rows).toEqual([]);
  });

  it("rolls back cancelled successful settlement and permits a failed terminal state", async () => {
    const { admin } = await fixture();
    const question = await qaRepository.beginQuestion({ adminId: admin.id, question: "事务", day: "2026-12-05" });
    const abort = new AbortController();
    abort.abort();
    await expect(qaRepository.settleQuestion({ adminId: admin.id, messageId: question.messageId, status: "succeeded", answer: "回答", signal: abort.signal })).rejects.toMatchObject({ name: "AbortError" });
    await qaRepository.settleQuestion({ adminId: admin.id, messageId: question.messageId, status: "failed" });
    expect((await pool.query("SELECT status FROM qa_messages WHERE id = $1", [question.messageId])).rows).toEqual([{ status: "failed" }]);
    expect((await pool.query("SELECT * FROM qa_daily_quotas WHERE admin_id = $1", [admin.id])).rows).toEqual([]);
  });

  it("serves ordered same-session follow-ups through the real repository with only the current published article as evidence", async () => {
    const { admin, article, version } = await fixture();
    const calls: Array<{ question: string; history: unknown[]; sources: Array<{ articleVersionId: string; contentText: string }> }> = [];
    let unblockFirst: () => void = () => {};
    let providerStarted: () => void = () => {};
    const firstGate = new Promise<void>((resolve) => { unblockFirst = resolve; });
    const firstEntered = new Promise<void>((resolve) => { providerStarted = resolve; });
    const service = createQaService({ repository: qaRepository, enabled: true, wikiSearch: async () => [], settings: { ...QA_SETTINGS_DEFAULTS, enabled: true, diagnosticLoggingEnabled: false }, provider: {
      async *stream({ question, conversationHistory = [], sources }) {
        calls.push({ question, history: conversationHistory, sources });
        if (calls.length === 1) { providerStarted(); await firstGate; }
        const source = sources[0];
        yield { content: JSON.stringify({ answer: "原文说明事务保证状态变化。", refused: false, evidence_supported: true, citations: [{ sourceId: source.articleVersionId, quote: source.contentText }] }) };
        yield { finishReason: "stop", usage: { prompt_tokens: 30, completion_tokens: 12 } };
      },
    } });

    const first = service.askStream(admin, { question: "事务有什么特性？" })[Symbol.asyncIterator]();
    const start = await first.next();
    expect(start.value).toMatchObject({ type: "start" });
    let firstFinished = false;
    const drainFirst = (async () => { while (!(await first.next()).done) { /* drain */ } firstFinished = true; })();
    await firstEntered;
    const sessionId = (start.value as { sessionId: string }).sessionId;
    const secondResult = collect(service.askStream(admin, { sessionId, question: "没理解，再解释一下" }));

    const changedVersion = (await pool.query<{ id: string }>("INSERT INTO article_versions (article_id, version_number, status, title, summary, content_text, cover, read_minutes, published_at) VALUES ($1, 2, 'published', '事务', '更新', '事务采用原子提交来保证状态变化。', 'content', 1, now()) RETURNING id", [article])).rows[0].id;
    await pool.query("UPDATE articles SET current_published_version_id = $2 WHERE id = $1", [article, changedVersion]);
    unblockFirst();
    await drainFirst;
    expect(firstFinished).toBe(true);
    expect(await secondResult).toMatchObject({ type: "done", status: "succeeded" });
    expect(calls).toHaveLength(2);
    expect(calls[1].history).toMatchObject([{ question: "事务有什么特性？" }]);
    expect(calls[1].sources).toEqual([expect.objectContaining({ articleVersionId: changedVersion, contentText: "事务采用原子提交来保证状态变化。" })]);
    await expect(collect(service.askStream({ ...admin, id: randomUUID() }, { sessionId, question: "再解释一下" }))).rejects.toBeDefined();
    expect(calls).toHaveLength(2);
    expect((await pool.query("SELECT id FROM qa_messages WHERE admin_id = $1 AND session_id = $2 ORDER BY submission_sequence", [admin.id, sessionId])).rows).toHaveLength(2);
    expect(version).not.toBe(changedVersion);
  }, 20_000);
});
