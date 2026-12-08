import "server-only";
import type { QueryResultRow } from "pg";
import { pool } from "@/lib/db";
import type { QaBusinessSettings, QaSettingsRow } from "./settings";

type Database = NonNullable<typeof pool>;
type Row = QueryResultRow & {
  singleton: boolean; enabled: boolean; daily_success_limit: number; question_max_chars: number;
  request_timeout_seconds: number; wiki_max_pages: number;
  article_fallback_max_sources: number; wiki_page_max_chars: number; article_excerpt_max_chars: number;
  article_full_text_max_chars: number; article_total_context_max_chars: number; input_context_max_tokens: number;
  history_max_turns: number; history_max_chars: number;
  default_model_id: string; default_thinking_mode: "disabled" | "enabled"; diagnostic_logging_enabled: boolean;
  updated_at: Date; updated_by: string | null;
};

const database = (): Database => {
  if (!pool) throw new Error("Database is unavailable.");
  return pool;
};

function map(row: Row): QaSettingsRow {
  return {
    enabled: row.enabled,
    dailySuccessLimit: row.daily_success_limit,
    questionMaxChars: row.question_max_chars,
    defaultThinkingMode: row.default_thinking_mode,
    diagnosticLoggingEnabled: row.diagnostic_logging_enabled,
    requestTimeoutSeconds: row.request_timeout_seconds,
    wikiMaxPages: row.wiki_max_pages,
    articleFallbackMaxSources: row.article_fallback_max_sources,
    wikiPageMaxChars: row.wiki_page_max_chars,
    articleExcerptMaxChars: row.article_excerpt_max_chars,
    articleFullTextMaxChars: row.article_full_text_max_chars,
    articleTotalContextMaxChars: row.article_total_context_max_chars,
    inputContextMaxTokens: row.input_context_max_tokens,
    historyMaxTurns: row.history_max_turns,
    historyMaxChars: row.history_max_chars,
    defaultModelId: row.default_model_id,
    updatedAt: row.updated_at.toISOString(),
    updatedBy: row.updated_by,
  };
}

export async function getQaSettings(): Promise<QaSettingsRow> {
  const result = await database().query<Row>(`
    SELECT singleton, enabled, daily_success_limit, question_max_chars,
      request_timeout_seconds, wiki_max_pages, article_fallback_max_sources,
      wiki_page_max_chars, article_excerpt_max_chars, article_full_text_max_chars, article_total_context_max_chars, input_context_max_tokens, history_max_turns, history_max_chars,
      default_model_id, default_thinking_mode,
      diagnostic_logging_enabled, updated_at, updated_by
    FROM ai_qa_settings WHERE singleton = true
  `);
  if (!result.rows[0]) throw new Error("Q&A settings are unavailable.");
  return map(result.rows[0]);
}

export async function updateQaSettings(input: Partial<Omit<QaBusinessSettings, "updatedAt" | "updatedBy">>, actorId: string): Promise<QaSettingsRow> {
  const result = await database().query<Row>(`
    UPDATE ai_qa_settings SET
      enabled = COALESCE($1, enabled), daily_success_limit = COALESCE($2, daily_success_limit),
      question_max_chars = COALESCE($3, question_max_chars),
      request_timeout_seconds = COALESCE($4, request_timeout_seconds), wiki_max_pages = COALESCE($5, wiki_max_pages),
      article_fallback_max_sources = COALESCE($6, article_fallback_max_sources), wiki_page_max_chars = COALESCE($7, wiki_page_max_chars),
      article_excerpt_max_chars = COALESCE($8, article_excerpt_max_chars),
      article_full_text_max_chars = COALESCE($9, article_full_text_max_chars), article_total_context_max_chars = COALESCE($10, article_total_context_max_chars),
      input_context_max_tokens = COALESCE($11, input_context_max_tokens), default_model_id = COALESCE($12, default_model_id),
      default_thinking_mode = COALESCE($13, default_thinking_mode), diagnostic_logging_enabled = COALESCE($14, diagnostic_logging_enabled),
      history_max_turns = COALESCE($15, history_max_turns), history_max_chars = COALESCE($16, history_max_chars),
      updated_at = now(), updated_by = $17
    WHERE singleton = true
    RETURNING singleton, enabled, daily_success_limit, question_max_chars,
      request_timeout_seconds, wiki_max_pages, article_fallback_max_sources,
      wiki_page_max_chars, article_excerpt_max_chars, article_full_text_max_chars, article_total_context_max_chars, input_context_max_tokens, history_max_turns, history_max_chars,
      default_model_id, default_thinking_mode,
      diagnostic_logging_enabled, updated_at, updated_by
  `, [input.enabled ?? null, input.dailySuccessLimit ?? null, input.questionMaxChars ?? null,
    input.requestTimeoutSeconds ?? null, input.wikiMaxPages ?? null, input.articleFallbackMaxSources ?? null,
    input.wikiPageMaxChars ?? null, input.articleExcerptMaxChars ?? null,
    input.articleFullTextMaxChars ?? null, input.articleTotalContextMaxChars ?? null, input.inputContextMaxTokens ?? null, input.defaultModelId ?? null,
    input.defaultThinkingMode ?? null, input.diagnosticLoggingEnabled ?? null, input.historyMaxTurns ?? null, input.historyMaxChars ?? null, actorId]);
  if (!result.rows[0]) throw new Error("Q&A settings are unavailable.");
  return map(result.rows[0]);
}
