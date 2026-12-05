import "server-only";
import { AuthError } from "@/lib/auth/errors";
import type { Session } from "@/lib/auth/types";
import { searchPublishedWikiPages } from "@/lib/wiki/service";
import { logQaDiagnostic } from "./diagnostics";
import { QA_SETTINGS_DEFAULTS, QA_THINKING_MODES, type QaBusinessSettings } from "./settings";
import type { DeepSeekSseChunk, QaStreamEvent } from "./sse";
import { AnswerDeltaProjector, parseQaModelAnswer, QaStreamError } from "./model-answer";

export type QaThinkingMode = "disabled" | "enabled";

export type QaCitation = {
  id: string;
  articleVersionId: string;
  slug: string;
  title: string;
  url: string;
  quote: string;
};

export type QaSource = Omit<QaCitation, "id" | "quote"> & { contentText: string };

export type QaWikiPage = {
  slug: string;
  title: string;
  body: string;
  sources: Array<{ articleVersionId: string }>;
};

export type QaSession = {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  thinkingMode?: QaThinkingMode;
  messages: QaMessage[];
};

export type QaMessage = {
  id: string;
  question: string;
  answer: string | null;
  status: "queued" | "processing" | "succeeded" | "refused" | "failed" | "timed_out";
  modelId: string | null;
  inputTokens: number | null;
  outputTokens: number | null;
  thinkingMode?: QaThinkingMode;
  citations: QaCitation[];
  createdAt: string;
};

export type QaRepository = {
  getSession(adminId: string, sessionId: string): Promise<QaSession | undefined>;
  listSessions(adminId: string): Promise<Omit<QaSession, "messages">[]>;
  deleteSession(adminId: string, sessionId: string): Promise<void>;
  updateThinkingMode(adminId: string, sessionId: string, thinkingMode: QaThinkingMode): Promise<boolean>;
  searchPublishedSources(query: string, limit: number, maxCharacters?: number): Promise<QaSource[]>;
  findPublishedSources(articleVersionIds: string[], query: string, limit: number, maxCharacters?: number): Promise<QaSource[]>;
  waitForTurn(input: { adminId: string; sessionId: string; submissionSequence: number; timeoutMs?: number; signal?: AbortSignal }): Promise<boolean>;
  beginQuestion(input: { adminId: string; sessionId?: string; question: string; day: string; thinkingMode?: QaThinkingMode; defaultThinkingMode?: QaThinkingMode }): Promise<{ messageId: string; sessionId: string; allowed: boolean; thinkingMode?: QaThinkingMode; waitExpired?: boolean; waitedMs?: number; submissionSequence?: number }>;
  settleQuestion(input: {
    adminId: string;
    messageId: string;
    status: "succeeded" | "refused" | "failed" | "timed_out";
    answer?: string;
    modelId?: string;
    inputTokens?: number;
    outputTokens?: number;
    quotaDay?: string;
    citations?: Array<Omit<QaCitation, "id">>;
    dailySuccessLimit?: number;
    signal?: AbortSignal;
  }): Promise<boolean>;
};

export type QaProviderResult = {
  answer: string;
  refused: boolean;
  evidenceSupported: boolean;
  citations: Array<{ sourceId: string; quote: string }>;
  inputTokens: number;
  outputTokens: number;
  /** Provider response metadata retained for later streaming/diagnostic handling. */
  finishReason?: string | null;
  hasContent?: boolean;
  hasReasoningContent?: boolean;
};

export type QaProvider = {
  complete(input: { modelId: string; question: string; wikiPages: Array<Pick<QaWikiPage, "slug" | "title" | "body">>; sources: QaSource[]; thinkingMode?: QaThinkingMode; diagnosticsEnabled?: boolean; timeoutMs?: number; signal?: AbortSignal }): Promise<QaProviderResult>;
  stream?: (input: { modelId: string; question: string; wikiPages: Array<Pick<QaWikiPage, "slug" | "title" | "body">>; sources: QaSource[]; thinkingMode?: QaThinkingMode; diagnosticsEnabled?: boolean; timeoutMs?: number; signal?: AbortSignal }) => AsyncIterable<DeepSeekSseChunk>;
};

const requireAdmin = (session: Session | undefined): Session => {
  if (!session) throw new AuthError("UNAUTHENTICATED", "请先登录。");
  if (session.role !== "admin" || session.status !== "active" || session.passwordResetRequired) throw new AuthError("FORBIDDEN", "没有访问权限。");
  return session;
};

const requireEnabled = (enabled: boolean) => {
  if (!enabled) throw new AuthError("DATABASE_UNAVAILABLE", "问答功能尚未开放。");
};

const shanghaiDay = () => new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);

export function createQaService(input: {
  repository: QaRepository;
  provider: QaProvider;
  enabled?: boolean;
  settings?: QaBusinessSettings | (() => Promise<QaBusinessSettings>);
  runtime?: () => Promise<{ settings: QaBusinessSettings; available: boolean; modelIds: string[] }>;
  wikiSearch?: (query: string, limit: number) => Promise<QaWikiPage[]>;
  modelId?: string;
  modelIds?: string[];
}) {
  const { repository, provider, modelId = "deepseek-chat", modelIds = [modelId] } = input;
  const wikiSearch = input.wikiSearch ?? searchPublishedWikiPages;
  const resolveRuntime = input.runtime ?? (async () => {
    const settings = typeof input.settings === "function"
      ? await input.settings()
      : input.settings ?? { ...QA_SETTINGS_DEFAULTS, enabled: input.enabled ?? false, defaultModelId: modelId };
    return { settings, available: input.enabled ?? settings.enabled, modelIds };
  });

  async function retrieveContext(question: string, settings: QaBusinessSettings) {
    const candidates = (await wikiSearch(question, settings.wikiMaxPages)).slice(0, settings.wikiMaxPages);
    const sourceIds = [...new Set(candidates.flatMap((page) => page.sources.map(({ articleVersionId }) => articleVersionId)))];
    const findSources = (ids: string[]) => settings.articleExcerptMaxChars === 1600
      ? repository.findPublishedSources(ids, question, settings.articleFallbackMaxSources)
      : repository.findPublishedSources(ids, question, settings.articleFallbackMaxSources, settings.articleExcerptMaxChars);
    const searchSources = () => settings.articleExcerptMaxChars === 1600
      ? repository.searchPublishedSources(question, settings.articleFallbackMaxSources)
      : repository.searchPublishedSources(question, settings.articleFallbackMaxSources, settings.articleExcerptMaxChars);
    const retrievedSources = sourceIds.length
      ? await findSources(sourceIds)
      : [];
    let sources = retrievedSources.slice(0, settings.articleFallbackMaxSources).map((source) => ({
      ...source,
      contentText: source.contentText.slice(0, settings.articleExcerptMaxChars),
    }));
    const currentSourceIds = new Set(sources.map(({ articleVersionId }) => articleVersionId));
    let wikiPages = candidates
      .filter((page) => page.sources.some(({ articleVersionId }) => currentSourceIds.has(articleVersionId)))
      .map(({ slug, title, body }) => ({ slug, title, body: body.slice(0, settings.wikiPageMaxChars) }));
    if (wikiPages.length === 0 || sources.length === 0) {
      wikiPages = [];
      sources = (await searchSources())
        .slice(0, settings.articleFallbackMaxSources)
        .map((source) => ({ ...source, contentText: source.contentText.slice(0, settings.articleExcerptMaxChars) }));
    }
    return { sources, wikiPages };
  }

  return {
    async listSessions(session: Session | undefined) {
      const runtime = await resolveRuntime();
      requireEnabled(runtime.available);
      const admin = requireAdmin(session);
      return repository.listSessions(admin.id);
    },

    async ask(session: Session | undefined, input: { sessionId?: string; question: string; modelId?: string; thinkingMode?: QaThinkingMode }, signal?: AbortSignal) {
      const runtime = await resolveRuntime();
      requireEnabled(runtime.available);
      const admin = requireAdmin(session);
      if (typeof input.question !== "string" || !input.question.trim() || Array.from(input.question).length > runtime.settings.questionMaxChars) {
        throw new AuthError("INVALID_INPUT", `问题不能为空且不能超过 ${runtime.settings.questionMaxChars.toLocaleString("zh-CN")} 个字符。`);
      }
      const selectedModel = input.modelId ?? runtime.settings.defaultModelId ?? modelId;
      if (!runtime.modelIds.includes(selectedModel)) throw new AuthError("INVALID_INPUT", "请选择可用的问答模型。");
      if (input.thinkingMode !== undefined && !QA_THINKING_MODES.includes(input.thinkingMode)) {
        throw new AuthError("INVALID_INPUT", "思考模式无效。");
      }
      const day = shanghaiDay();
      const reservation = await repository.beginQuestion({
        adminId: admin.id,
        sessionId: input.sessionId,
        question: input.question.trim(),
        day,
        thinkingMode: input.thinkingMode,
        defaultThinkingMode: runtime.settings.defaultThinkingMode,
      });
      if (!reservation.allowed) {
        if (reservation.waitExpired) throw new AuthError("MODEL_UNAVAILABLE", "问答队列繁忙，请稍后主动重试。");
        throw new AuthError("RATE_LIMITED", "今日成功回答次数已用完。");
      }
      const inOrder = await repository.waitForTurn({
        adminId: admin.id,
        sessionId: reservation.sessionId,
        submissionSequence: reservation.submissionSequence ?? 1,
        timeoutMs: Math.max(0, 65_000 - (reservation.waitedMs ?? 0)),
      });
      if (!inOrder) {
        await repository.settleQuestion({ adminId: admin.id, messageId: reservation.messageId, status: "timed_out" });
        throw new AuthError("MODEL_UNAVAILABLE", "问答队列等待超时，请稍后主动重试。");
      }
      const { sources, wikiPages } = await retrieveContext(input.question.trim(), runtime.settings);
      if (sources.length === 0) {
        const answer = "当前没有可供问答的已发布文章。";
        await repository.settleQuestion({ adminId: admin.id, messageId: reservation.messageId, status: "refused", answer, modelId: selectedModel });
        return { messageId: reservation.messageId, sessionId: reservation.sessionId, status: "refused" as const, answer, citations: [] };
      }
      let result: QaProviderResult;
      try {
        signal?.throwIfAborted();
        result = await provider.complete({
          modelId: selectedModel,
          question: input.question.trim(),
          wikiPages,
          sources,
          thinkingMode: reservation.thinkingMode ?? runtime.settings.defaultThinkingMode,
          diagnosticsEnabled: runtime.settings.diagnosticLoggingEnabled,
          timeoutMs: runtime.settings.requestTimeoutSeconds * 1000,
          signal,
        });
        signal?.throwIfAborted();
      } catch (error) {
        const status = error instanceof Error && error.name === "TimeoutError" ? "timed_out" : "failed";
        try {
          await repository.settleQuestion({ adminId: admin.id, messageId: reservation.messageId, status });
        } catch (settlementError) {
          // Preserve a generic error even if storing the failure also fails.
          await logQaDiagnostic("messages.record-provider-failure", settlementError, runtime.settings.diagnosticLoggingEnabled);
        }
        throw new AuthError("MODEL_UNAVAILABLE", status === "timed_out" ? "问答请求超时，请主动重试。" : "问答暂时无法完成，请稍后重试。");
      }
      const byId = new Map(sources.map((source) => [source.articleVersionId, source]));
      const citations = result.citations.flatMap(({ sourceId, quote }) => {
        const source = byId.get(sourceId);
        const normalizedQuote = quote.trim();
        return source && normalizedQuote && source.contentText.includes(normalizedQuote)
          ? [{ articleVersionId: source.articleVersionId, slug: source.slug, title: source.title, url: source.url, quote: normalizedQuote }]
          : [];
      });
      const answerText = result.answer.trim();
      const refused = result.refused || !result.evidenceSupported || citations.length === 0 || !answerText;
      const answer = refused ? "现有已发布文章证据不足，无法回答。" : answerText;
      const status = refused ? "refused" : "succeeded";
      let successCounted: boolean;
      try {
        successCounted = await repository.settleQuestion({
          adminId: admin.id,
          messageId: reservation.messageId,
          status,
          answer,
          modelId: selectedModel,
          inputTokens: result.inputTokens,
          outputTokens: result.outputTokens,
          quotaDay: shanghaiDay(),
          citations: refused ? [] : citations,
          dailySuccessLimit: runtime.settings.dailySuccessLimit,
          signal,
        });
      } catch (error) {
        if (signal?.aborted) {
          try { await repository.settleQuestion({ adminId: admin.id, messageId: reservation.messageId, status: "failed" }); }
          catch (settlementError) { await logQaDiagnostic("messages.record-cancelled-request", settlementError, runtime.settings.diagnosticLoggingEnabled); }
          throw new AuthError("MODEL_UNAVAILABLE", "问答请求已取消。");
        }
        throw error;
      }
      const quotaRefused = status === "succeeded" && !successCounted;
      return {
        messageId: reservation.messageId,
        sessionId: reservation.sessionId,
        status: quotaRefused ? "refused" as const : status,
        answer: quotaRefused ? "今日成功回答次数已用完。" : answer,
        citations: quotaRefused ? [] : refused ? [] : citations,
      };
    },

    async *askStream(session: Session | undefined, input: { sessionId?: string; question: string; modelId?: string; thinkingMode?: QaThinkingMode }, signal?: AbortSignal): AsyncGenerator<QaStreamEvent> {
      const admin = requireAdmin(session);
      const runtime = await resolveRuntime();
      requireEnabled(runtime.available);
      if (typeof input.question !== "string" || !input.question.trim() || Array.from(input.question).length > runtime.settings.questionMaxChars) {
        throw new AuthError("INVALID_INPUT", `问题不能为空且不能超过 ${runtime.settings.questionMaxChars.toLocaleString("zh-CN")} 个字符。`);
      }
      const selectedModel = input.modelId ?? runtime.settings.defaultModelId ?? modelId;
      if (!runtime.modelIds.includes(selectedModel)) throw new AuthError("INVALID_INPUT", "请选择可用的问答模型。");
      if (input.thinkingMode !== undefined && !QA_THINKING_MODES.includes(input.thinkingMode)) throw new AuthError("INVALID_INPUT", "思考模式无效。");
      if (!provider.stream) throw new AuthError("MODEL_UNAVAILABLE", "问答流式服务尚未配置。");
      signal?.throwIfAborted();
      const reservation = await repository.beginQuestion({
        adminId: admin.id, sessionId: input.sessionId, question: input.question.trim(), day: shanghaiDay(),
        thinkingMode: input.thinkingMode, defaultThinkingMode: runtime.settings.defaultThinkingMode,
      });
      if (!reservation.allowed) throw new AuthError(reservation.waitExpired ? "MODEL_UNAVAILABLE" : "RATE_LIMITED", "问答暂时无法提交，请稍后重试。");
      let settled = false;
      const settleFailure = async (status: "failed" | "timed_out") => {
        if (settled) return;
        settled = true;
        try {
          await repository.settleQuestion({ adminId: admin.id, messageId: reservation.messageId, status });
        } catch (error) { await logQaDiagnostic("messages.record-stream-failure", error, runtime.settings.diagnosticLoggingEnabled); }
      };
      try {
        yield { type: "start", messageId: reservation.messageId, sessionId: reservation.sessionId };
        signal?.throwIfAborted();
        const inOrder = await repository.waitForTurn({
          adminId: admin.id, sessionId: reservation.sessionId, submissionSequence: reservation.submissionSequence ?? 1,
          timeoutMs: Math.max(0, 65_000 - (reservation.waitedMs ?? 0)), signal,
        });
        signal?.throwIfAborted();
        if (!inOrder) throw Object.assign(new Error("问答队列等待超时。"), { name: "TimeoutError" });
        const { sources, wikiPages } = await retrieveContext(input.question.trim(), runtime.settings);
        signal?.throwIfAborted();
        if (sources.length === 0) {
          const answer = "当前没有可供问答的已发布文章。";
          await repository.settleQuestion({ adminId: admin.id, messageId: reservation.messageId, status: "refused", answer, modelId: selectedModel });
          settled = true;
          yield { type: "done", messageId: reservation.messageId, sessionId: reservation.sessionId, status: "refused", answer, citations: [], inputTokens: 0, outputTokens: 0 };
          return;
        }
        const projector = new AnswerDeltaProjector();
        let reasoningStarted = false;
        let content = "";
        let finishReason: string | null = null;
        let usage: { prompt_tokens?: number; completion_tokens?: number } | undefined;
        for await (const chunk of provider.stream({
          modelId: selectedModel, question: input.question.trim(), wikiPages, sources,
          thinkingMode: reservation.thinkingMode ?? runtime.settings.defaultThinkingMode,
          diagnosticsEnabled: runtime.settings.diagnosticLoggingEnabled,
          timeoutMs: runtime.settings.requestTimeoutSeconds * 1000, signal,
        })) {
          signal?.throwIfAborted();
          if (chunk.reasoningContent && !reasoningStarted) {
            reasoningStarted = true;
            yield { type: "reasoning", state: "started" };
          }
          if (chunk.content) {
            content += chunk.content;
            const displayDelta = projector.push(chunk.content);
            if (displayDelta) yield { type: "delta", content: displayDelta };
          }
          if (chunk.finishReason != null) finishReason = chunk.finishReason;
          if (chunk.usage) usage = { ...usage, ...chunk.usage };
        }
        signal?.throwIfAborted();
        if (reasoningStarted) yield { type: "reasoning", state: "finished" };
        if (finishReason === "length") throw new QaStreamError("finish-reason-length");
        if (finishReason !== "stop") throw new QaStreamError("incomplete-response");
        if (!content.trim()) throw new QaStreamError("empty-content");
        if (!Number.isSafeInteger(usage?.prompt_tokens) || usage!.prompt_tokens! < 0
          || !Number.isSafeInteger(usage?.completion_tokens) || usage!.completion_tokens! < 0) throw new QaStreamError("incomplete-response");
        const parsed = parseQaModelAnswer(content);
        const byId = new Map(sources.map((source) => [source.articleVersionId, source]));
        const citations = parsed.citations.flatMap(({ sourceId, quote: rawQuote }) => {
          const source = byId.get(sourceId);
          const quote = rawQuote.trim();
          return source && quote && source.contentText.includes(quote)
            ? [{ articleVersionId: source.articleVersionId, slug: source.slug, title: source.title, url: source.url, quote }]
            : [];
        });
        // An invented/invalid citation invalidates the whole factual answer.
        const refused = parsed.refused || !parsed.evidence_supported || citations.length === 0 || citations.length !== parsed.citations.length;
        const answer = refused ? "现有已发布文章证据不足，无法回答。" : parsed.answer.trim();
        const status = refused ? "refused" as const : "succeeded" as const;
        signal?.throwIfAborted();
        const inputTokens = usage!.prompt_tokens!;
        const outputTokens = usage!.completion_tokens!;
        const counted = await repository.settleQuestion({
          adminId: admin.id, messageId: reservation.messageId, status, answer, modelId: selectedModel,
          inputTokens, outputTokens, quotaDay: shanghaiDay(), citations: refused ? [] : citations,
          dailySuccessLimit: runtime.settings.dailySuccessLimit, signal,
        });
        settled = true;
        const quotaRefused = status === "succeeded" && !counted;
        yield { type: "done", messageId: reservation.messageId, sessionId: reservation.sessionId,
          status: quotaRefused ? "refused" : status, answer: quotaRefused ? "今日成功回答次数已用完。" : answer,
          citations: quotaRefused || refused ? [] : citations, inputTokens, outputTokens };
      } catch (error) {
        const cancelled = signal?.aborted || (error instanceof Error && error.name === "AbortError");
        const timedOut = !cancelled && error instanceof Error && error.name === "TimeoutError";
        await settleFailure(timedOut ? "timed_out" : "failed");
        if (cancelled) yield { type: "cancelled", messageId: reservation.messageId, sessionId: reservation.sessionId };
        else {
          // Never forward arbitrary upstream error codes/messages to the browser.
          const safeCodes = new Set(["finish-reason-length", "incomplete-response", "empty-content", "invalid-model-json", "invalid-model-answer"]);
          const code = error && typeof error === "object" && "code" in error ? (error as { code: unknown }).code : undefined;
          yield { type: "error", code: timedOut ? "TIMEOUT" : typeof code === "string" && safeCodes.has(code) ? code : "MODEL_UNAVAILABLE", message: timedOut ? "问答请求超时，请主动重试。" : "问答暂时无法完成，请稍后重试。" };
        }
      } finally {
        // Also runs when the response consumer calls return() at a yield boundary.
        if (!settled) await settleFailure("failed");
      }
    },

    async updateThinkingMode(session: Session | undefined, sessionId: string, thinkingMode: unknown) {
      const admin = requireAdmin(session);
      const runtime = await resolveRuntime();
      requireEnabled(runtime.available);
      if (thinkingMode !== "enabled" && thinkingMode !== "disabled") throw new AuthError("INVALID_INPUT", "思考模式无效。");
      if (!await repository.updateThinkingMode(admin.id, sessionId, thinkingMode)) throw new AuthError("NOT_FOUND", "问答会话不存在。");
      return { thinkingMode };
    },

    async getSession(session: Session | undefined, sessionId: string) {
      const runtime = await resolveRuntime();
      requireEnabled(runtime.available);
      const admin = requireAdmin(session);
      const result = await repository.getSession(admin.id, sessionId);
      if (!result) throw new AuthError("NOT_FOUND", "问答会话不存在。");
      return result;
    },

    async deleteSession(session: Session | undefined, sessionId: string) {
      const runtime = await resolveRuntime();
      requireEnabled(runtime.available);
      const admin = requireAdmin(session);
      const result = await repository.getSession(admin.id, sessionId);
      if (!result) throw new AuthError("NOT_FOUND", "问答会话不存在。");
      await repository.deleteSession(admin.id, sessionId);
    },
  };
}
