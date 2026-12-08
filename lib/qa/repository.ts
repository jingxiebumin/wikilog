import "server-only";
import { AuthError } from "@/lib/auth/errors";
import type { PoolClient, QueryResultRow } from "pg";
import { pool } from "@/lib/db";
import type { QaCitation, QaMessage, QaRefusalReason, QaRepository, QaSession, QaSource, QaThinkingMode } from "./service";
import { QA_SETTINGS_LIMITS } from "./settings-limits";
import { fallbackQaSessionTitle, normalizeQaSessionTitle } from "./session-title";
import { normalizeRetrievalQuery, rankRelatedText } from "./retrieval";

type Db = NonNullable<typeof pool>;
type MessageRow = QueryResultRow & {
  id: string;
  question: string;
  answer: string | null;
  status: QaMessage["status"];
  refusal_reason: QaRefusalReason | null;
  model_id: string | null;
  input_tokens: number | null;
  output_tokens: number | null;
  thinking_mode: QaThinkingMode;
  created_at: Date;
};

const database = (): Db => {
  if (!pool) throw new Error("Database is unavailable.");
  return pool;
};

const pause = (milliseconds: number) => new Promise((resolve) => setTimeout(resolve, milliseconds));


async function findRelevantPublishedSources(query: string, limit: number, articleVersionIds?: string[], _maxCharacters = 1600): Promise<QaSource[]> {
  void _maxCharacters;
  const terms = normalizeRetrievalQuery(query);
  if ((!terms.length && !articleVersionIds) || (articleVersionIds && articleVersionIds.length === 0)) return [];
  const boundedLimit = Math.max(1, Math.min(Math.floor(limit), 20));
  const result = articleVersionIds
    ? await database().query<QueryResultRow & QaSource>(`
      SELECT v.id AS "articleVersionId", a.public_id AS slug, v.title, '/articles/' || a.public_id AS url, v.content_text AS "contentText"
      FROM unnest($1::uuid[]) WITH ORDINALITY requested(id, ordering)
      JOIN article_versions v ON v.id = requested.id AND v.status = 'published' AND v.del_flag = false
      JOIN articles a ON a.id = v.article_id AND a.current_published_version_id = v.id AND a.del_flag = false AND a.archived_at IS NULL AND a.deleted_at IS NULL
      JOIN categories c ON c.id = a.category_id AND c.del_flag = false
      ORDER BY requested.ordering LIMIT $2
    `, [[...new Set(articleVersionIds)], boundedLimit])
    : await database().query<QueryResultRow & QaSource>(`
      SELECT v.id AS "articleVersionId", a.public_id AS slug, v.title, '/articles/' || a.public_id AS url, v.content_text AS "contentText",
        (SELECT count(*) FROM unnest($1::text[]) term WHERE position(lower(term) IN lower(v.title)) > 0) AS title_hits,
        (SELECT count(*) FROM unnest($1::text[]) term WHERE position(lower(term) IN lower(v.content_text)) > 0) AS body_hits
      FROM articles a
      JOIN article_versions v ON v.id = a.current_published_version_id AND v.article_id = a.id
      JOIN categories c ON c.id = a.category_id AND c.del_flag = false
      WHERE v.status = 'published' AND v.del_flag = false AND a.archived_at IS NULL AND a.deleted_at IS NULL AND a.del_flag = false
        AND (EXISTS (SELECT 1 FROM unnest($1::text[]) term WHERE position(lower(term) IN lower(v.title)) > 0)
          OR EXISTS (SELECT 1 FROM unnest($1::text[]) term WHERE position(lower(term) IN lower(v.content_text)) > 0))
      ORDER BY title_hits DESC, body_hits DESC, v.published_at DESC, v.created_at DESC, v.id
      LIMIT 100
    `, [terms]);
  if (articleVersionIds) return result.rows;
  return rankRelatedText(result.rows.map((row) => ({ ...row, body: row.contentText, stableKey: row.articleVersionId })), query)
    .slice(0, boundedLimit).map(({ articleVersionId, slug, title, url, contentText }) => ({ articleVersionId, slug, title, url, contentText }));
}

async function expireStaleQuestions(client: PoolClient, adminId: string): Promise<void> {
  // Allow the maximum configured provider timeout plus the queue budget and a grace period.
  const staleSeconds = QA_SETTINGS_LIMITS.requestTimeoutSeconds[1] + 65 + 15;
  await client.query(`
    UPDATE qa_messages SET status = 'timed_out', updated_at = now()
    WHERE admin_id = $1 AND status = 'processing'
      AND updated_at < now() - $2 * interval '1 second' AND del_flag = false
  `, [adminId, staleSeconds]);
  await client.query(`
    UPDATE qa_messages SET status = 'timed_out', updated_at = now()
    WHERE admin_id = $1 AND status = 'queued'
      AND created_at < now() - interval '90 seconds' AND del_flag = false
  `, [adminId]);
}

async function expireStaleQuestionsForAdmin(adminId: string): Promise<void> {
  const client = await database().connect();
  try {
    await client.query("BEGIN");
    await expireStaleQuestions(client, adminId);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

async function citationsForMessage(messageId: string): Promise<QaCitation[]> {
  const result = await database().query<QueryResultRow & QaCitation>(`
    SELECT citation.id, citation.article_version_id AS "articleVersionId", citation.slug, citation.title,
      citation.url, citation.quote,
      CASE
        WHEN article.id IS NULL OR article.del_flag OR article.deleted_at IS NOT NULL OR article.archived_at IS NOT NULL
          OR category.id IS NULL OR category.del_flag
          OR article.current_published_version_id IS NULL OR version.id IS NULL
          OR version.status <> 'published' OR version.del_flag THEN 'unavailable'
        WHEN article.current_published_version_id <> citation.article_version_id THEN 'changed'
        WHEN position(citation.quote IN version.content_text) = 0 THEN 'changed'
        ELSE 'current'
      END AS availability
    FROM qa_citations citation
    LEFT JOIN article_versions version ON version.id = citation.article_version_id
    LEFT JOIN articles article ON article.id = version.article_id
    LEFT JOIN categories category ON category.id = article.category_id
    WHERE citation.message_id = $1 AND citation.del_flag = false
    ORDER BY citation.created_at, citation.id
  `, [messageId]);
  return result.rows;
}

async function messagesForSession(sessionId: string): Promise<QaMessage[]> {
  const result = await database().query<MessageRow>(`
    SELECT id, question, answer, status, refusal_reason, model_id, input_tokens, output_tokens, thinking_mode, created_at
    FROM qa_messages WHERE session_id = $1 AND del_flag = false ORDER BY submission_sequence
  `, [sessionId]);
  return Promise.all(result.rows.map(async (row) => ({
    id: row.id,
    question: row.question,
    answer: row.answer,
    status: row.status,
    refusalReason: row.refusal_reason,
    modelId: row.model_id,
    inputTokens: row.input_tokens,
    outputTokens: row.output_tokens,
    thinkingMode: row.thinking_mode,
    citations: await citationsForMessage(row.id),
    createdAt: row.created_at.toISOString(),
  })));
}

type SessionRow = QueryResultRow & {
  id: string; title: string; title_source: NonNullable<QaSession["titleSource"]>;
  thinking_mode: QaThinkingMode; created_at: Date; updated_at: Date; last_question_at: Date | null;
  article_id: string | null; article_public_id: string | null; article_title: string | null; article_available: boolean | null;
};
const sessionColumns = `s.id, s.title, s.title_source, s.thinking_mode, s.created_at, s.updated_at,
  (SELECT max(m.created_at) FROM qa_messages m WHERE m.session_id = s.id AND m.del_flag = false) AS last_question_at,
  s.article_id, a.public_id AS article_public_id, av.title AS article_title,
  (a.id IS NOT NULL AND a.del_flag = false AND a.deleted_at IS NULL AND a.archived_at IS NULL
    AND c.id IS NOT NULL AND c.del_flag = false AND av.id IS NOT NULL AND av.status = 'published' AND av.del_flag = false
    AND a.current_published_version_id = av.id) AS article_available`;
function sessionSummary(row: SessionRow): Omit<QaSession, "messages"> {
  return { id: row.id, title: row.title, titleSource: row.title_source, thinkingMode: row.thinking_mode,
    createdAt: row.created_at.toISOString(), updatedAt: row.updated_at.toISOString(),
    lastQuestionAt: row.last_question_at?.toISOString() ?? null,
    ...(row.article_id && row.article_public_id ? {
      articleScope: { articleId: row.article_public_id, title: row.article_title ?? "文章", available: Boolean(row.article_available) },
    } : {}),
  };
}

export const qaRepository: QaRepository = {
  async getSessionSummary(adminId, sessionId) {
    const result = await database().query<SessionRow>(`
      SELECT ${sessionColumns} FROM qa_sessions s
      LEFT JOIN articles a ON a.id = s.article_id
      LEFT JOIN article_versions av ON av.id = a.current_published_version_id AND av.article_id = a.id
      LEFT JOIN categories c ON c.id = a.category_id
      WHERE s.id = $1 AND s.admin_id = $2 AND s.del_flag = false
    `, [sessionId, adminId]);
    return result.rows[0] ? sessionSummary(result.rows[0]) : undefined;
  },

  async getSession(adminId, sessionId): Promise<QaSession | undefined> {
    await expireStaleQuestionsForAdmin(adminId);
    const summary = await qaRepository.getSessionSummary!(adminId, sessionId);
    return summary ? { ...summary, messages: await messagesForSession(summary.id) } : undefined;
  },

  async getRecentSuccessfulMessages(adminId, sessionId, beforeSequence, limit) {
    await expireStaleQuestionsForAdmin(adminId);
    const bounded = Math.max(1, Math.min(Math.floor(limit), 20));
    const result = await database().query<MessageRow>(`
      SELECT id, question, answer, status, refusal_reason, model_id, input_tokens, output_tokens, thinking_mode, created_at, submission_sequence
      FROM (
        SELECT m.id, m.question, m.answer, m.status, m.refusal_reason, m.model_id, m.input_tokens, m.output_tokens, m.thinking_mode, m.created_at, m.submission_sequence
        FROM qa_messages m
        JOIN qa_sessions s ON s.id = m.session_id AND s.admin_id = m.admin_id AND s.del_flag = false
        WHERE m.admin_id = $1 AND m.session_id = $2 AND s.id = $2
          AND m.submission_sequence < $3 AND m.status = 'succeeded' AND m.del_flag = false
        ORDER BY m.submission_sequence DESC
        LIMIT $4
      ) recent
      ORDER BY submission_sequence
    `, [adminId, sessionId, beforeSequence, bounded]);
    return Promise.all(result.rows.map(async (row) => ({
      id: row.id,
      question: row.question,
      answer: row.answer,
      status: row.status,
      refusalReason: row.refusal_reason,
      modelId: row.model_id,
      inputTokens: row.input_tokens,
      outputTokens: row.output_tokens,
      thinkingMode: row.thinking_mode,
      citations: await citationsForMessage(row.id),
      createdAt: row.created_at.toISOString(),
    })));
  },

  async listSessions(adminId) {
    const result = await database().query<SessionRow>(`
      SELECT ${sessionColumns} FROM qa_sessions s
      LEFT JOIN articles a ON a.id = s.article_id
      LEFT JOIN article_versions av ON av.id = a.current_published_version_id AND av.article_id = a.id
      LEFT JOIN categories c ON c.id = a.category_id
      WHERE s.admin_id = $1 AND s.del_flag = false
        AND EXISTS (SELECT 1 FROM qa_messages m WHERE m.session_id = s.id AND m.del_flag = false)
      ORDER BY last_question_at DESC, s.id
    `, [adminId]);
    return result.rows.map(sessionSummary);
  },

  async deleteSession(adminId, sessionId) {
    await database().query("DELETE FROM qa_sessions WHERE id = $1 AND admin_id = $2", [sessionId, adminId]);
  },

  async updateThinkingMode(adminId, sessionId, thinkingMode) {
    const result = await database().query(`
      UPDATE qa_sessions SET thinking_mode = $3, updated_at = now()
      WHERE id = $1 AND admin_id = $2 AND del_flag = false
      RETURNING id
    `, [sessionId, adminId, thinkingMode]);
    return result.rowCount === 1;
  },

  async searchPublishedSources(query, limit, maxCharacters) {
    return findRelevantPublishedSources(query, limit, undefined, maxCharacters);
  },

  async findPublishedSources(articleVersionIds, query, limit, maxCharacters) {
    return findRelevantPublishedSources(query, limit, articleVersionIds, maxCharacters);
  },

  async findCurrentSourcesForHistory(articleVersionIds, _query, limit) {
    if (!articleVersionIds.length) return [];
    const result = await database().query<QueryResultRow & QaSource>(`
      WITH requested AS (
        SELECT DISTINCT ON (old.article_id) old.article_id, requested.ordering
        FROM unnest($1::uuid[]) WITH ORDINALITY requested(id, ordering)
        JOIN article_versions old ON old.id = requested.id
        ORDER BY old.article_id, requested.ordering
      )
      SELECT current.id AS "articleVersionId", article.public_id AS slug, current.title,
        '/articles/' || article.public_id AS url, current.content_text AS "contentText"
      FROM requested
      JOIN articles article ON article.id = requested.article_id
      JOIN article_versions current ON current.id = article.current_published_version_id AND current.article_id = article.id
      JOIN categories category ON category.id = article.category_id AND category.del_flag = false
      WHERE article.del_flag = false AND article.deleted_at IS NULL AND article.archived_at IS NULL
        AND current.status = 'published' AND current.del_flag = false
      ORDER BY requested.ordering
      LIMIT $2
    `, [[...new Set(articleVersionIds)], Math.max(1, Math.min(Math.floor(limit), 20))]);
    return result.rows;
  },

  async getScopedSource(adminId, sessionId, maxCharacters = 1600) {
    const bounded = Math.max(1, Math.min(Math.floor(maxCharacters), 1_000_000));
    const result = await database().query<QueryResultRow & QaSource>(`
      SELECT v.id AS "articleVersionId", a.public_id AS slug, v.title,
        '/articles/' || a.public_id AS url,
        substring(v.content_text FROM 1 FOR $3) AS "contentText"
      FROM qa_sessions s
      JOIN articles a ON a.id = s.article_id
      JOIN article_versions v ON v.id = a.current_published_version_id AND v.article_id = a.id
      JOIN categories c ON c.id = a.category_id AND c.del_flag = false
      WHERE s.id = $1 AND s.admin_id = $2 AND s.del_flag = false
        AND a.del_flag = false AND a.deleted_at IS NULL AND a.archived_at IS NULL
        AND v.status = 'published' AND v.del_flag = false
    `, [sessionId, adminId, bounded]);
    return result.rows[0];
  },

  async clearArticleScope(adminId, sessionId) {
    const result = await database().query(`
      UPDATE qa_sessions SET article_id = NULL, updated_at = now()
      WHERE id = $1 AND admin_id = $2 AND del_flag = false AND article_id IS NOT NULL
    `, [sessionId, adminId]);
    return result.rowCount === 1;
  },

  async beginQuestion({ adminId, sessionId, articleId, question, day, thinkingMode, defaultThinkingMode = "disabled" }) {
    const startedAt = Date.now();
    const client = await database().connect();
    let queuedMessageId = "";
    let submissionSequence = 0;
    let activeSessionId = sessionId ?? "";
    let titleQuestion: string | undefined;
    try {
      await client.query("BEGIN");
      if (!activeSessionId) {
        const created = await client.query<{ id: string }>(`
          INSERT INTO qa_sessions (admin_id, thinking_mode, article_id)
          SELECT u.id, $2, a.id
          FROM users u
          LEFT JOIN articles a ON a.public_id = $3
            AND a.del_flag = false AND a.deleted_at IS NULL AND a.archived_at IS NULL
            AND EXISTS (
              SELECT 1 FROM article_versions v JOIN categories c ON c.id = a.category_id AND c.del_flag = false
              WHERE v.id = a.current_published_version_id AND v.article_id = a.id
                AND v.status = 'published' AND v.del_flag = false
            )
          WHERE u.id = $1 AND u.role = 'admin' AND u.status = 'active' AND u.del_flag = false
            AND ($3::text IS NULL OR a.id IS NOT NULL)
          RETURNING id
        `, [adminId, thinkingMode ?? defaultThinkingMode, articleId ?? null]);
        if (!created.rows[0]) {
          if (articleId !== undefined) throw new AuthError("INVALID_INPUT", "文章当前不可用，无法开始定向问答。");
          throw new Error("Admin account is not available.");
        }
        activeSessionId = created.rows[0].id;
      }
      const session = await client.query<{ id: string; submission_sequence: string; thinking_mode: QaThinkingMode; title_source: string }>(`
        UPDATE qa_sessions SET next_submission_sequence = next_submission_sequence + 1,
          thinking_mode = COALESCE($3, thinking_mode), updated_at = now(),
          title = CASE WHEN title_source = 'fallback' AND next_submission_sequence = 1 THEN $4 ELSE title END
        WHERE id = $1 AND admin_id = $2 AND del_flag = false
        RETURNING id, next_submission_sequence - 1 AS submission_sequence, thinking_mode, title_source
      `, [activeSessionId, adminId, thinkingMode ?? null, fallbackQaSessionTitle(question)]);
      if (!session.rows[0]) throw new Error("Q&A session is not available.");
      submissionSequence = Number(session.rows[0].submission_sequence);
      thinkingMode = session.rows[0].thinking_mode;
      const message = await client.query<{ id: string }>(`
        INSERT INTO qa_messages (session_id, admin_id, quota_day, submission_sequence, question, thinking_mode, status)
        VALUES ($1, $2, $3, $4, $5, $6, 'queued') RETURNING id
      `, [activeSessionId, adminId, day, submissionSequence, question, thinkingMode]);
      queuedMessageId = message.rows[0].id;
      if (session.rows[0].title_source === "fallback") {
        const first = await client.query<{ question: string }>(`
          SELECT question FROM qa_messages WHERE session_id = $1 AND del_flag = false
          ORDER BY submission_sequence LIMIT 1
        `, [activeSessionId]);
        titleQuestion = first.rows[0]?.question;
      }
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }

    const quotaClient = await database().connect();
    try {
      await quotaClient.query("BEGIN");
      await expireStaleQuestions(quotaClient, adminId);
      const activated = await quotaClient.query(`
        UPDATE qa_messages SET status = 'processing', updated_at = now()
        WHERE id = $1 AND status = 'queued'
      `, [queuedMessageId]);
      if (activated.rowCount !== 1) throw new Error("Q&A queue entry is no longer available.");
      await quotaClient.query("COMMIT");
      return {
        messageId: queuedMessageId,
        sessionId: activeSessionId,
        allowed: true,
        thinkingMode: thinkingMode ?? defaultThinkingMode,
        waitedMs: Date.now() - startedAt,
        submissionSequence,
        titleQuestion,
      };
    } catch (error) {
      await quotaClient.query("ROLLBACK");
      throw error;
    } finally {
      quotaClient.release();
    }
  },

  async waitForTurn({ adminId, sessionId, submissionSequence, timeoutMs = 65_000, signal }) {
    const startedAt = Date.now();
    for (;;) {
      signal?.throwIfAborted();
      await expireStaleQuestionsForAdmin(adminId);
      const earlier = await database().query<{ pending: boolean }>(`
        SELECT EXISTS (
          SELECT 1 FROM qa_messages
          WHERE admin_id = $1 AND session_id = $2
            AND submission_sequence < $3 AND status IN ('queued', 'processing') AND del_flag = false
        ) AS pending
      `, [adminId, sessionId, submissionSequence]);
      if (!earlier.rows[0]?.pending) return true;
      if (Date.now() - startedAt >= timeoutMs) return false;
      await pause(100);
    }
  },

  async settleQuestion(input): Promise<boolean | "sources_changed"> {
    const client = await database().connect();
    try {
      await client.query("BEGIN");
      const current = await client.query<{ session_id: string; question: string; quota_day: string }>(`
        SELECT session_id, question, quota_day FROM qa_messages
        WHERE id = $1 AND admin_id = $2 AND status = 'processing' FOR UPDATE
      `, [input.messageId, input.adminId]);
      const row = current.rows[0];
      if (!row) throw new Error("Q&A question is no longer processing.");
      input.signal?.throwIfAborted();
      let status = input.status;
      let answer = input.answer ?? null;
      let successCounted = false;
      let sourcesChanged = false;
      let refusalReason: QaRefusalReason | null = input.refusalReason ?? null;
      if (status === "succeeded" && input.citations?.length) {
        // Lock current source rows through commit. Publication/deletion cannot race final settlement.
        const sources = await client.query<{ id: string; content_text: string }>(`
          SELECT v.id, v.content_text FROM article_versions v
          JOIN articles a ON a.id = v.article_id AND a.current_published_version_id = v.id
          JOIN categories c ON c.id = a.category_id AND c.del_flag = false
          WHERE v.id = ANY($1::uuid[]) AND v.status = 'published' AND v.del_flag = false
            AND a.del_flag = false AND a.archived_at IS NULL AND a.deleted_at IS NULL
          ORDER BY a.id FOR SHARE OF a, v, c
        `, [[...new Set(input.citations.map(({ articleVersionId }) => articleVersionId))]]);
        const byId = new Map(sources.rows.map((source) => [source.id, source.content_text]));
        sourcesChanged = input.citations.some(({ articleVersionId, quote }) => !quote.trim() || !byId.get(articleVersionId)?.includes(quote));
        if (sourcesChanged) {
          status = "refused";
          answer = "来源文章已发生变化，请重新提问。";
          refusalReason = "invalid_citation";
        }
      }
      if (status === "succeeded") {
        const quotaDay = input.quotaDay ?? row.quota_day;
        await client.query(`
          INSERT INTO qa_daily_quotas (admin_id, quota_day)
          VALUES ($1, $2)
          ON CONFLICT (admin_id, quota_day) DO NOTHING
        `, [input.adminId, quotaDay]);
        const counted = await client.query(`
          UPDATE qa_daily_quotas SET successful_count = successful_count + 1
            WHERE admin_id = $1 AND quota_day = $2 AND successful_count < $3
          RETURNING successful_count
        `, [input.adminId, quotaDay, Math.max(1, input.dailySuccessLimit ?? 5)]);
        successCounted = counted.rowCount === 1;
        if (!successCounted) {
          status = "refused";
          answer = "今日成功回答次数已用完。";
          refusalReason = null;
        }
      }
      await client.query(`
        UPDATE qa_messages SET status = $3, answer = $4, refusal_reason = $5, model_id = $6,
          input_tokens = $7, output_tokens = $8, updated_at = now()
        WHERE id = $1 AND admin_id = $2 AND status = 'processing'
      `, [input.messageId, input.adminId, status, answer, refusalReason, input.modelId ?? null,
        input.inputTokens ?? null, input.outputTokens ?? null]);
      for (const citation of status === "succeeded" ? input.citations ?? [] : []) {
        await client.query(`
          INSERT INTO qa_citations (message_id, article_version_id, slug, title, url, quote)
          VALUES ($1, $2, $3, $4, $5, $6)
        `, [input.messageId, citation.articleVersionId, citation.slug, citation.title, citation.url, citation.quote]);
      }
      await client.query(`
        UPDATE qa_sessions SET updated_at = now(),
          title = CASE WHEN title_source = 'fallback' AND $3::text IS NOT NULL THEN $3
            WHEN title_source = 'fallback' AND title = '新问答' THEN $2 ELSE title END,
          title_source = CASE WHEN title_source = 'fallback' AND $3::text IS NOT NULL THEN 'ai' ELSE title_source END
        WHERE id = $1 AND admin_id = $4 AND del_flag = false
      `, [row.session_id, fallbackQaSessionTitle(row.question),
        input.status === "succeeded" && !sourcesChanged && successCounted ? normalizeQaSessionTitle(input.sessionTitle) ?? null : null,
        input.adminId]);
      // Roll back message/citations/quota together if cancellation won before commit.
      input.signal?.throwIfAborted();
      await client.query("COMMIT");
      return sourcesChanged ? "sources_changed" : successCounted;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  },
};
