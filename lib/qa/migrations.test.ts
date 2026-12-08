import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { describe, expect, it } from "vitest";

const migrations = path.join(process.cwd(), "db/migrations");
async function files() { return (await readdir(migrations)).filter((file) => /^\d+_.*\.sql$/.test(file)).sort(); }
async function apply(database: PGlite, names: string[]) {
  for (const name of names) {
    await database.transaction(async (tx) => { await tx.exec(await readFile(path.join(migrations, name), "utf8")); });
  }
}

describe("Q&A migration compatibility", () => {
  it("migrates an empty database with explicit safe defaults and a configurable question ceiling", async () => {
    const database = new PGlite();
    try {
      await apply(database, await files());
      expect((await database.query("SELECT enabled, default_thinking_mode, diagnostic_logging_enabled, question_max_chars, request_timeout_seconds, article_full_text_max_chars, article_total_context_max_chars, input_context_max_tokens, history_max_turns, history_max_chars FROM ai_qa_settings")).rows).toEqual([{ enabled: false, default_thinking_mode: "disabled", diagnostic_logging_enabled: true, question_max_chars: 2000, request_timeout_seconds: 60, article_full_text_max_chars: 12000, article_total_context_max_chars: 24000, input_context_max_tokens: 28000, history_max_turns: 6, history_max_chars: 8000 }]);
      const defaults = await database.query<{ table_name: string; column_default: string }>("SELECT table_name, column_default FROM information_schema.columns WHERE column_name = 'thinking_mode' AND table_name IN ('qa_sessions', 'qa_messages') ORDER BY table_name");
      expect(defaults.rows).toEqual([{ table_name: "qa_messages", column_default: "'disabled'::text" }, { table_name: "qa_sessions", column_default: "'disabled'::text" }]);
      expect((await database.query("SELECT column_default FROM information_schema.columns WHERE table_name = 'qa_sessions' AND column_name = 'title_source'")).rows).toEqual([{ column_default: "'fallback'::text" }]);
      expect((await database.query("SELECT column_default, is_nullable FROM information_schema.columns WHERE table_name = 'qa_messages' AND column_name = 'refusal_reason'")).rows).toEqual([{ column_default: null, is_nullable: "YES" }]);
    } finally { await database.close(); }
  });

  it.each(["0018", "0019", "0020", "0021", "0022", "0023", "0024", "0025"])("preserves existing sessions, messages, citations and quotas when upgrading from before %s", async (boundary) => {
    const database = new PGlite();
    try {
      const names = await files();
      await apply(database, names.filter((name) => name < boundary));
      const user = (await database.query<{ id: string }>("INSERT INTO users (email, display_name, password_hash, role, status) VALUES ('admin@example.test', 'Admin', 'hash', 'admin', 'active') RETURNING id")).rows[0].id;
      const category = (await database.query<{ id: string }>("INSERT INTO categories (slug, name) VALUES ('engineering', '工程') RETURNING id")).rows[0].id;
      const article = (await database.query<{ id: string }>("INSERT INTO articles (slug, category_id) VALUES ('legacy-article', $1) RETURNING id", [category])).rows[0].id;
      const version = (await database.query<{ id: string }>("INSERT INTO article_versions (article_id, version_number, status, title, summary, content_text, cover, read_minutes, published_at) VALUES ($1, 1, 'published', '旧文章', '摘要', '旧原文', 'content', 1, now()) RETURNING id", [article])).rows[0].id;
      const session = (await database.query<{ id: string }>("INSERT INTO qa_sessions (admin_id, title, next_submission_sequence) VALUES ($1, '旧会话', 2) RETURNING id", [user])).rows[0].id;
      const message = (await database.query<{ id: string }>("INSERT INTO qa_messages (session_id, admin_id, quota_day, submission_sequence, question, answer, status, model_id, input_tokens, output_tokens) VALUES ($1, $2, '2026-12-01', 1, '旧问题', '旧回答', 'succeeded', 'deepseek-chat', 11, 7) RETURNING id", [session, user])).rows[0].id;
      await database.query("INSERT INTO qa_messages (session_id, admin_id, quota_day, submission_sequence, question, answer, status) VALUES ($1, $2, '2026-12-01', 4, '旧拒答问题', '旧拒答提示', 'refused')", [session, user]);
      await database.query("INSERT INTO qa_citations (message_id, article_version_id, slug, title, url, quote) VALUES ($1, $2, 'legacy-article', '旧文章', '/articles/1', '旧原文')", [message, version]);
      await database.query("INSERT INTO qa_daily_quotas (admin_id, quota_day, successful_count) VALUES ($1, '2026-12-01', 5)", [user]);
      if (boundary !== "0018") await database.query("UPDATE ai_qa_settings SET enabled = true, daily_success_limit = 7, answer_max_chars = 900");
      if (boundary === "0020" || boundary === "0021" || boundary === "0022") {
        await database.query("UPDATE ai_qa_settings SET default_thinking_mode = 'enabled', diagnostic_logging_enabled = false");
        await database.query("UPDATE qa_sessions SET thinking_mode = 'enabled'");
        await database.query("UPDATE qa_messages SET thinking_mode = 'enabled'");
      }
      const tables = ["qa_sessions", "qa_messages", "qa_citations", "qa_daily_quotas"];
      const before = await Promise.all(tables.map(async (table) => (await database.query<Record<string, unknown>>(`SELECT * FROM ${table}`)).rows));
      await apply(database, names.filter((name) => name >= boundary));
      for (let i = 0; i < tables.length; i += 1) {
        const after = (await database.query<Record<string, unknown>>(`SELECT * FROM ${tables[i]}`)).rows;
        expect(after).toEqual(before[i].map((row) => i === 0
          ? { ...row, thinking_mode: row.thinking_mode ?? "disabled", title_source: boundary >= "0022" || row.title === "新问答" ? "fallback" : "legacy", ...(names.some((name) => name >= "0022") ? { article_id: null } : {}) }
          : i === 1 ? { ...row, thinking_mode: row.thinking_mode ?? "disabled", ...(names.some((name) => name >= "0025") ? { refusal_reason: null } : {}) } : row));
      }
      expect((await database.query("SELECT enabled, daily_success_limit, answer_max_chars, default_thinking_mode, diagnostic_logging_enabled FROM ai_qa_settings")).rows[0]).toEqual({ enabled: boundary !== "0018", daily_success_limit: boundary !== "0018" ? 7 : 5, answer_max_chars: boundary !== "0018" ? 900 : 800, default_thinking_mode: boundary === "0020" || boundary === "0021" || boundary === "0022" ? "enabled" : "disabled", diagnostic_logging_enabled: boundary !== "0020" && boundary !== "0021" && boundary !== "0022" });
      expect((await database.query("SELECT article_full_text_max_chars, article_total_context_max_chars, input_context_max_tokens FROM ai_qa_settings")).rows[0]).toEqual({ article_full_text_max_chars: 12000, article_total_context_max_chars: 24000, input_context_max_tokens: 28000 });
      expect((await database.query("SELECT history_max_turns, history_max_chars FROM ai_qa_settings")).rows[0]).toEqual({ history_max_turns: 6, history_max_chars: 8000 });
      await expect(database.query("UPDATE qa_messages SET refusal_reason = 'private-provider-detail' WHERE id = $1", [message])).rejects.toThrow();
      await database.query("INSERT INTO qa_messages (session_id, admin_id, quota_day, submission_sequence, question, status) VALUES ($1, $2, '2026-12-01', 2, $3, 'processing')", [session, user, "🙂".repeat(10000)]);
      await expect(database.query("INSERT INTO qa_messages (session_id, admin_id, quota_day, submission_sequence, question, status) VALUES ($1, $2, '2026-12-01', 3, $3, 'processing')", [session, user, "问".repeat(10001)])).rejects.toThrow();
      await database.query("UPDATE qa_daily_quotas SET successful_count = 7");
    } finally { await database.close(); }
  });
});
