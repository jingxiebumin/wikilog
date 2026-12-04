import "server-only";
import { AuthError } from "@/lib/auth/errors";
import type { Session } from "@/lib/auth/types";
import { searchPublishedWikiPages } from "@/lib/wiki/service";
import { logQaDiagnostic } from "./diagnostics";
import { QA_SETTINGS_DEFAULTS, QA_THINKING_MODES, type QaBusinessSettings } from "./settings";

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
  searchPublishedSources(query: string, limit: number, maxCharacters?: number): Promise<QaSource[]>;
  findPublishedSources(articleVersionIds: string[], query: string, limit: number, maxCharacters?: number): Promise<QaSource[]>;
  waitForTurn(input: { adminId: string; sessionId: string; submissionSequence: number; timeoutMs?: number }): Promise<boolean>;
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
  complete(input: { modelId: string; question: string; wikiPages: Array<Pick<QaWikiPage, "slug" | "title" | "body">>; sources: QaSource[]; thinkingMode?: QaThinkingMode; diagnosticsEnabled?: boolean; timeoutMs?: number }): Promise<QaProviderResult>;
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

  return {
    async listSessions(session: Session | undefined) {
      const runtime = await resolveRuntime();
      requireEnabled(runtime.available);
      const admin = requireAdmin(session);
      return repository.listSessions(admin.id);
    },

    async ask(session: Session | undefined, input: { sessionId?: string; question: string; modelId?: string; thinkingMode?: QaThinkingMode }) {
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
      const candidates = (await wikiSearch(input.question.trim(), runtime.settings.wikiMaxPages)).slice(0, runtime.settings.wikiMaxPages);
      const sourceIds = [...new Set(candidates.flatMap((page) => page.sources.map(({ articleVersionId }) => articleVersionId)))];
      const findSources = (ids: string[]) => runtime.settings.articleExcerptMaxChars === 1600
        ? repository.findPublishedSources(ids, input.question.trim(), runtime.settings.articleFallbackMaxSources)
        : repository.findPublishedSources(ids, input.question.trim(), runtime.settings.articleFallbackMaxSources, runtime.settings.articleExcerptMaxChars);
      const searchSources = () => runtime.settings.articleExcerptMaxChars === 1600
        ? repository.searchPublishedSources(input.question.trim(), runtime.settings.articleFallbackMaxSources)
        : repository.searchPublishedSources(input.question.trim(), runtime.settings.articleFallbackMaxSources, runtime.settings.articleExcerptMaxChars);
      const retrievedSources = sourceIds.length
        ? await findSources(sourceIds)
        : [];
      let sources = retrievedSources.slice(0, runtime.settings.articleFallbackMaxSources).map((source) => ({
        ...source,
        contentText: source.contentText.slice(0, runtime.settings.articleExcerptMaxChars),
      }));
      const currentSourceIds = new Set(sources.map(({ articleVersionId }) => articleVersionId));
      let wikiPages = candidates
        .filter((page) => page.sources.some(({ articleVersionId }) => currentSourceIds.has(articleVersionId)))
        .map(({ slug, title, body }) => ({ slug, title, body: body.slice(0, runtime.settings.wikiPageMaxChars) }));
      if (wikiPages.length === 0 || sources.length === 0) {
        wikiPages = [];
        sources = (await searchSources())
          .slice(0, runtime.settings.articleFallbackMaxSources)
          .map((source) => ({ ...source, contentText: source.contentText.slice(0, runtime.settings.articleExcerptMaxChars) }));
      }
      if (sources.length === 0) {
        const answer = "当前没有可供问答的已发布文章。";
        await repository.settleQuestion({ adminId: admin.id, messageId: reservation.messageId, status: "refused", answer, modelId: selectedModel });
        return { messageId: reservation.messageId, sessionId: reservation.sessionId, status: "refused" as const, answer, citations: [] };
      }
      let result: QaProviderResult;
      try {
        result = await provider.complete({
          modelId: selectedModel,
          question: input.question.trim(),
          wikiPages,
          sources,
          thinkingMode: reservation.thinkingMode ?? runtime.settings.defaultThinkingMode,
          diagnosticsEnabled: runtime.settings.diagnosticLoggingEnabled,
          timeoutMs: runtime.settings.requestTimeoutSeconds * 1000,
        });
      } catch (error) {
        const status = error instanceof Error && error.name === "TimeoutError" ? "timed_out" : "failed";
        try {
          await repository.settleQuestion({ adminId: admin.id, messageId: reservation.messageId, status });
        } catch (settlementError) {
          // Preserve a generic error even if storing the failure also fails.
          logQaDiagnostic("messages.record-provider-failure", settlementError);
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
      const successCounted = await repository.settleQuestion({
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
      });
      const quotaRefused = status === "succeeded" && !successCounted;
      return {
        messageId: reservation.messageId,
        sessionId: reservation.sessionId,
        status: quotaRefused ? "refused" as const : status,
        answer: quotaRefused ? "今日成功回答次数已用完。" : answer,
        citations: quotaRefused ? [] : refused ? [] : citations,
      };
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
