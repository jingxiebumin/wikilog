import "server-only";
import { AuthError } from "@/lib/auth/errors";
import type { Session } from "@/lib/auth/types";
import { searchPublishedWikiPages } from "@/lib/wiki/service";
import { logQaDiagnostic, logQaRefusalDiagnostic } from "./diagnostics";
import { QA_SETTINGS_DEFAULTS, QA_THINKING_MODES, type QaBusinessSettings } from "./settings";
import type { DeepSeekSseChunk, QaStreamEvent } from "./sse";
import { AnswerDeltaProjector, parseQaModelAnswer, QaStreamError } from "./model-answer";
import { countQaQuestionChars } from "./question-length";
import { normalizeQaSessionTitle } from "./session-title";
import { estimateInputTokens, normalizeRetrievalQuery, selectArticleEvidence } from "./retrieval";
import type { QaRefusalReason } from "./refusal";

export type QaThinkingMode = "disabled" | "enabled";
export type { QaRefusalReason } from "./refusal";

export type QaCitation = {
  id: string;
  articleVersionId: string;
  slug: string;
  title: string;
  url: string;
  quote: string;
  availability?: "current" | "changed" | "unavailable";
};

export type QaSource = Omit<QaCitation, "id" | "quote"> & { contentText: string; evidenceSegments?: string[] };

export type QaWikiPage = {
  slug: string;
  title: string;
  body: string;
  sources: Array<{ articleVersionId: string }>;
};

export type QaSession = {
  id: string;
  title: string;
  titleSource?: "legacy" | "fallback" | "ai";
  lastQuestionAt?: string | null;
  createdAt: string;
  updatedAt: string;
  thinkingMode?: QaThinkingMode;
  articleScope?: QaArticleScope;
  messages: QaMessage[];
};

export type QaArticleScope = {
  articleId: string;
  title: string;
  available: boolean;
};

export type QaMessage = {
  id: string;
  question: string;
  answer: string | null;
  status: "queued" | "processing" | "succeeded" | "refused" | "failed" | "timed_out";
  refusalReason?: QaRefusalReason | null;
  modelId: string | null;
  inputTokens: number | null;
  outputTokens: number | null;
  thinkingMode?: QaThinkingMode;
  citations: QaCitation[];
  createdAt: string;
};

export type QaConversationTurn = { question: string; answer: string; citations: Array<Pick<QaCitation, "articleVersionId" | "title" | "url" | "quote" | "availability">> };

export type QaRepository = {
  getSessionSummary?(adminId: string, sessionId: string): Promise<Omit<QaSession, "messages"> | undefined>;
  getSession(adminId: string, sessionId: string): Promise<QaSession | undefined>;
  getRecentSuccessfulMessages?(adminId: string, sessionId: string, beforeSequence: number, limit: number): Promise<QaMessage[]>;
  listSessions(adminId: string): Promise<Omit<QaSession, "messages">[]>;
  deleteSession(adminId: string, sessionId: string): Promise<void>;
  updateThinkingMode(adminId: string, sessionId: string, thinkingMode: QaThinkingMode): Promise<boolean>;
  searchPublishedSources(query: string, limit: number, maxCharacters?: number): Promise<QaSource[]>;
  findPublishedSources(articleVersionIds: string[], query: string, limit: number, maxCharacters?: number): Promise<QaSource[]>;
  findCurrentSourcesForHistory?(articleVersionIds: string[], query: string, limit: number, maxCharacters?: number): Promise<QaSource[]>;
  waitForTurn(input: { adminId: string; sessionId: string; submissionSequence: number; timeoutMs?: number; signal?: AbortSignal }): Promise<boolean>;
  beginQuestion(input: { adminId: string; sessionId?: string; articleId?: string; question: string; day: string; thinkingMode?: QaThinkingMode; defaultThinkingMode?: QaThinkingMode }): Promise<{ messageId: string; sessionId: string; allowed: boolean; thinkingMode?: QaThinkingMode; waitExpired?: boolean; waitedMs?: number; submissionSequence?: number; titleQuestion?: string }>;
  getScopedSource?(adminId: string, sessionId: string, maxCharacters?: number): Promise<QaSource | undefined>;
  clearArticleScope?(adminId: string, sessionId: string): Promise<boolean>;
  settleQuestion(input: {
    adminId: string;
    messageId: string;
    status: "succeeded" | "refused" | "failed" | "timed_out";
    refusalReason?: QaRefusalReason;
    answer?: string;
    modelId?: string;
    sessionTitle?: string;
    inputTokens?: number;
    outputTokens?: number;
    quotaDay?: string;
    citations?: Array<Omit<QaCitation, "id">>;
    dailySuccessLimit?: number;
    signal?: AbortSignal;
  }): Promise<boolean | "sources_changed">;
};

export type QaProvider = {
  stream(input: { modelId: string; question: string; titleQuestion?: string; conversationHistory?: QaConversationTurn[]; wikiPages: Array<Pick<QaWikiPage, "slug" | "title" | "body">>; sources: QaSource[]; thinkingMode?: QaThinkingMode; diagnosticsEnabled?: boolean; timeoutMs?: number; signal?: AbortSignal }): AsyncIterable<DeepSeekSseChunk>;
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
    const linkedSources = sourceIds.length ? await repository.findPublishedSources(sourceIds, question, settings.articleFallbackMaxSources) : [];
    const usableLinks = linkedSources.slice(0, settings.articleFallbackMaxSources);
    const linkedIds = new Set(usableLinks.map(({ articleVersionId }) => articleVersionId));
    let rawSources = usableLinks;
    let wikiPages = candidates.filter((page) => page.sources.some(({ articleVersionId }) => linkedIds.has(articleVersionId)))
      .map(({ slug, title, body }) => ({ slug, title, body: body.slice(0, settings.wikiPageMaxChars) }));
    if (!wikiPages.length || !rawSources.length) {
      wikiPages = [];
      rawSources = await repository.searchPublishedSources(question, settings.articleFallbackMaxSources);
    }
    const seen = new Set<string>();
    rawSources = rawSources.filter((source) => !seen.has(source.articleVersionId) && Boolean(seen.add(source.articleVersionId)))
      .slice(0, settings.articleFallbackMaxSources);
    const articleCharBudget = settings.articleTotalContextMaxChars ?? 24000;
    const maxInputTokens = Math.max(1000, (settings.inputContextMaxTokens ?? 28000) - 4000);
    const fixedProtocolTokenReserve = 1200;
    const currentEstimate = (candidateSources: QaSource[], candidateWiki = wikiPages) =>
      estimateInputTokens(JSON.stringify({ question, wikiPages: candidateWiki, sources: candidateSources.map(({ title, contentText }) => ({ title, contentText })) })) + fixedProtocolTokenReserve;
    let remainingChars = articleCharBudget;
    const sources: QaSource[] = [];
    for (const source of rawSources) {
      if (remainingChars <= 0) break;
      const evidence = selectArticleEvidence(source, question, {
        fullTextMaxChars: settings.articleFullTextMaxChars ?? 12000,
        excerptMaxChars: settings.articleExcerptMaxChars,
        remainingChars,
      });
      if (!evidence) continue;
      const segments = evidence.split("\n\n⟦省略的原文片段⟧\n\n");
      while (segments.length && currentEstimate([...sources, { ...source, contentText: segments.join("\n") }]) > maxInputTokens) {
        segments.pop();
      }
      if (!segments.length) continue;
      const contentText = segments.join("\n\n⟦省略的原文片段⟧\n\n");
      sources.push({ ...source, contentText, evidenceSegments: segments });
      remainingChars -= contentText.length;
    }
    while (wikiPages.length && currentEstimate(sources) > maxInputTokens) wikiPages.pop();
    while (sources.length && currentEstimate(sources) > maxInputTokens) sources.pop();
    return { sources, wikiPages };
  }

  const isFollowUp = (question: string) => /没理解|不理解|再解释|解释一下|继续说|具体说说|它|这个|上述|前面|刚才|为什么呢|怎么理解/u.test(question);
  const isVagueReference = (question: string) => /^(?:这篇文章讲了什么|这篇文章说了什么|再解释一下|解释一下|继续说|它呢|这个呢)[？?。！!\s]*$/u.test(question.trim());
  const boundedHistory = (messages: QaMessage[], settings: QaBusinessSettings) => {
    const turns = messages.filter((message) => message.status === "succeeded" && typeof message.answer === "string" && message.answer.trim())
      .slice(-Math.max(1, settings.historyMaxTurns ?? 6))
      .map((message) => ({ question: message.question, answer: message.answer!, citations: message.citations
        .filter(({ availability }) => availability === "current")
        .map(({ articleVersionId, title, url, quote, availability }) => ({ articleVersionId, title, url, quote, availability })) }));
    let chars = turns.reduce((sum, turn) => sum + turn.question.length + turn.answer.length + turn.citations.reduce((total, citation) => total + citation.quote.length, 0), 0);
    const maxChars = settings.historyMaxChars ?? 8000;
    while (turns.length && chars > maxChars) {
      const removed = turns.shift()!;
      chars -= removed.question.length + removed.answer.length + removed.citations.reduce((total, citation) => total + citation.quote.length, 0);
    }
    return turns;
  };

  return {
    async listSessions(session: Session | undefined) {
      const admin = requireAdmin(session);
      const runtime = await resolveRuntime();
      requireEnabled(runtime.available);
      return repository.listSessions(admin.id);
    },

    async *askStream(session: Session | undefined, input: { sessionId?: string; articleId?: string; question: string; modelId?: string; thinkingMode?: QaThinkingMode }, signal?: AbortSignal): AsyncGenerator<QaStreamEvent> {
      const admin = requireAdmin(session);
      const runtime = await resolveRuntime();
      requireEnabled(runtime.available);
      if (typeof input.question !== "string" || !input.question.trim() || countQaQuestionChars(input.question) > runtime.settings.questionMaxChars) {
        throw new AuthError("INVALID_INPUT", `问题不能为空且不能超过 ${runtime.settings.questionMaxChars.toLocaleString("zh-CN")} 个字符。`);
      }
      const selectedModel = input.modelId ?? runtime.settings.defaultModelId ?? modelId;
      if (!runtime.modelIds.includes(selectedModel)) throw new AuthError("INVALID_INPUT", "请选择可用的问答模型。");
      if (input.thinkingMode !== undefined && !QA_THINKING_MODES.includes(input.thinkingMode)) throw new AuthError("INVALID_INPUT", "思考模式无效。");
      signal?.throwIfAborted();
      const reservation = await repository.beginQuestion({
        adminId: admin.id, sessionId: input.sessionId, articleId: input.articleId, question: input.question.trim(), day: shanghaiDay(),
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
        const summary = await repository.getSessionSummary?.(admin.id, reservation.sessionId);
        yield { type: "start", messageId: reservation.messageId, sessionId: reservation.sessionId, session: summary };
        signal?.throwIfAborted();
        const inOrder = await repository.waitForTurn({
          adminId: admin.id, sessionId: reservation.sessionId, submissionSequence: reservation.submissionSequence ?? 1,
          timeoutMs: Math.max(0, 65_000 - (reservation.waitedMs ?? 0)), signal,
        });
        signal?.throwIfAborted();
        if (!inOrder) throw Object.assign(new Error("问答队列等待超时。"), { name: "TimeoutError" });
        const titleQuestion = reservation.titleQuestion;
        const scopedSession = await repository.getSessionSummary?.(admin.id, reservation.sessionId);
        const historyMessages = repository.getRecentSuccessfulMessages
          ? await repository.getRecentSuccessfulMessages(admin.id, reservation.sessionId, reservation.submissionSequence ?? Number.MAX_SAFE_INTEGER, runtime.settings.historyMaxTurns ?? 6)
          : (await repository.getSession(admin.id, reservation.sessionId))?.messages ?? [];
        const conversationHistory = boundedHistory(historyMessages, runtime.settings);
        const latestUsefulHistoryQuestion = [...historyMessages].reverse()
          .find((message) => message.status === "succeeded" && typeof message.answer === "string" && message.answer.trim()
            && normalizeRetrievalQuery(message.question).length > 0)?.question;
        const currentTechnicalName = input.question.trim().match(/\b[a-z][a-z0-9._+-]*\b/iu)?.[0];
        const previousTechnicalNames = conversationHistory.at(-1)?.question.match(/\b[a-z][a-z0-9._+-]*\b/giu) ?? [];
        const hasNewTechnicalName = Boolean(currentTechnicalName
          && !previousTechnicalNames.some((name) => name.toLocaleLowerCase("en-US") === currentTechnicalName.toLocaleLowerCase("en-US")));
        const followUp = !hasNewTechnicalName && (isFollowUp(input.question.trim()) || isVagueReference(input.question.trim()));
        if (!scopedSession?.articleScope && followUp && !conversationHistory.length) {
          const answer = "请补充所指文章或主题后再提问。";
          await repository.settleQuestion({ adminId: admin.id, messageId: reservation.messageId, status: "refused", refusalReason: "missing_reference", answer, modelId: selectedModel, inputTokens: 0, outputTokens: 0, signal });
          settled = true;
          logQaRefusalDiagnostic("missing_reference", "context", runtime.settings.diagnosticLoggingEnabled);
          yield { type: "done", messageId: reservation.messageId, sessionId: reservation.sessionId, session: await repository.getSessionSummary?.(admin.id, reservation.sessionId), status: "refused", refusalReason: "missing_reference", answer, citations: [], inputTokens: 0, outputTokens: 0 };
          return;
        }
        const scopedSource = scopedSession?.articleScope
          ? await repository.getScopedSource?.(admin.id, reservation.sessionId, 1_000_000)
          : undefined;
        if (scopedSession?.articleScope && !scopedSource) {
          const answer = `当前范围文章《${scopedSession.articleScope.title}》已下架或删除，来源不可用。请切换为主题问答后重新提问。`;
          await repository.settleQuestion({ adminId: admin.id, messageId: reservation.messageId, status: "refused", refusalReason: "scoped_source_unavailable", answer, modelId: selectedModel, inputTokens: 0, outputTokens: 0, signal });
          settled = true;
          logQaRefusalDiagnostic("scoped_source_unavailable", "context", runtime.settings.diagnosticLoggingEnabled);
          yield { type: "done", messageId: reservation.messageId, sessionId: reservation.sessionId, session: await repository.getSessionSummary?.(admin.id, reservation.sessionId), status: "refused", refusalReason: "scoped_source_unavailable", answer, citations: [], inputTokens: 0, outputTokens: 0 };
          return;
        }
        const currentQuestionHasTerms = normalizeRetrievalQuery(input.question.trim()).length > 0;
        const retrievalQuestion = followUp && !currentQuestionHasTerms && latestUsefulHistoryQuestion
          ? latestUsefulHistoryQuestion : input.question.trim();
        let { sources, wikiPages } = scopedSource
          ? (() => {
            const evidence = selectArticleEvidence(scopedSource, followUp && !currentQuestionHasTerms
              ? latestUsefulHistoryQuestion ?? input.question.trim()
              : input.question.trim(), {
              fullTextMaxChars: runtime.settings.articleFullTextMaxChars ?? 12000,
              excerptMaxChars: runtime.settings.articleExcerptMaxChars,
              remainingChars: runtime.settings.articleTotalContextMaxChars ?? 24000,
            });
            const segments = evidence.split("\n\n⟦省略的原文片段⟧\n\n");
            return { sources: evidence ? [{ ...scopedSource, contentText: evidence, evidenceSegments: segments }] : [], wikiPages: [] as QaWikiPage[] };
          })()
          : await retrieveContext(retrievalQuestion, runtime.settings);
        if (!scopedSource && followUp && conversationHistory.length && repository.findCurrentSourcesForHistory) {
          const historicalIds = [...new Set(historyMessages
            .filter((message) => message.status === "succeeded")
            .flatMap((message) => message.citations.map((citation) => citation.articleVersionId)))];
          if (historicalIds.length) {
            const refreshed = await repository.findCurrentSourcesForHistory(historicalIds, input.question.trim(), runtime.settings.articleFallbackMaxSources);
            const seen = new Set(sources.map(({ articleVersionId }) => articleVersionId));
            let remainingChars = Math.max(0, (runtime.settings.articleTotalContextMaxChars ?? 24000)
              - sources.reduce((sum, source) => sum + source.contentText.length, 0));
            const refreshedEvidence: QaSource[] = [];
            for (const source of refreshed.filter(({ articleVersionId }) => !seen.has(articleVersionId))) {
              if (sources.length + refreshedEvidence.length >= runtime.settings.articleFallbackMaxSources || remainingChars <= 0) break;
              const evidence = selectArticleEvidence(source, retrievalQuestion, {
                fullTextMaxChars: runtime.settings.articleFullTextMaxChars ?? 12000,
                excerptMaxChars: runtime.settings.articleExcerptMaxChars,
                remainingChars,
              });
              if (!evidence) continue;
              refreshedEvidence.push({ ...source, contentText: evidence, evidenceSegments: evidence.split("\n\n⟦省略的原文片段⟧\n\n") });
              remainingChars -= evidence.length;
            }
            sources = [...refreshedEvidence, ...sources.filter(({ articleVersionId }) => !refreshedEvidence.some((item) => item.articleVersionId === articleVersionId))]
              .slice(0, runtime.settings.articleFallbackMaxSources);
          }
        }
        let history = conversationHistory;
        const maxInputTokens = Math.max(1000, (runtime.settings.inputContextMaxTokens ?? 28000) - 4000);
        const estimateContext = () => estimateInputTokens(JSON.stringify({ question: input.question.trim(), history, wikiPages, sources: sources.map(({ title, contentText }) => ({ title, contentText })) })) + 1200;
        while (history.length && estimateContext() > maxInputTokens) history = history.slice(1);
        while (wikiPages.length && estimateContext() > maxInputTokens) wikiPages = wikiPages.slice(0, -1);
        while (sources.length && estimateContext() > maxInputTokens) sources = sources.slice(0, -1);
        signal?.throwIfAborted();
        if (sources.length === 0) {
          const answer = "未检索到相关的已发布文章材料，请补充更明确的文章或主题后再提问。";
          await repository.settleQuestion({ adminId: admin.id, messageId: reservation.messageId, status: "refused", refusalReason: "no_retrieval_results", answer, modelId: selectedModel, inputTokens: 0, outputTokens: 0, signal });
          settled = true;
          logQaRefusalDiagnostic("no_retrieval_results", "context", runtime.settings.diagnosticLoggingEnabled);
          yield { type: "done", messageId: reservation.messageId, sessionId: reservation.sessionId, session: await repository.getSessionSummary?.(admin.id, reservation.sessionId), status: "refused", refusalReason: "no_retrieval_results", answer, citations: [], inputTokens: 0, outputTokens: 0 };
          return;
        }
        const projector = new AnswerDeltaProjector();
        let reasoningStarted = false;
        let content = "";
        let finishReason: string | null = null;
        let usage: { prompt_tokens?: number; completion_tokens?: number } | undefined;
        for await (const chunk of provider.stream({
          modelId: selectedModel, question: input.question.trim(), titleQuestion, conversationHistory: history, wikiPages, sources,
          thinkingMode: reservation.thinkingMode ?? runtime.settings.defaultThinkingMode,
          diagnosticsEnabled: runtime.settings.diagnosticLoggingEnabled,
          timeoutMs: runtime.settings.requestTimeoutSeconds * 1000, signal,
        })) {
          signal?.throwIfAborted();
          if (chunk.hasReasoningContent && !reasoningStarted) {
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
          return source && quote && (source.evidenceSegments ?? [source.contentText]).some((segment) => segment.includes(quote))
            ? [{ articleVersionId: source.articleVersionId, slug: source.slug, title: source.title, url: source.url, quote }]
            : [];
        });
        // An invented/invalid citation invalidates the whole factual answer.
        const citationInvalid = parsed.citations.length > 0 && citations.length !== parsed.citations.length;
        const refused = parsed.refused || !parsed.evidence_supported || citations.length === 0 || citationInvalid;
        const refusalReason: QaRefusalReason = citationInvalid
          ? "invalid_citation"
          : parsed.refused || !parsed.evidence_supported ? "insufficient_evidence" : "invalid_citation";
        const answer = refused
          ? refusalReason === "invalid_citation"
            ? "回答引用校验未通过，无法核对本轮原文依据，请重新提问。"
            : scopedSession?.articleScope
            ? `当前仅基于《${scopedSession.articleScope.title}》回答，文章证据不足。若要询问其他主题，请切换为主题问答。`
            : "现有已发布文章证据不足，无法回答。"
          : parsed.answer.trim();
        const status = refused ? "refused" as const : "succeeded" as const;
        signal?.throwIfAborted();
        const inputTokens = usage!.prompt_tokens!;
        const outputTokens = usage!.completion_tokens!;
        const counted = await repository.settleQuestion({
          adminId: admin.id, messageId: reservation.messageId, status, answer, modelId: selectedModel,
          inputTokens, outputTokens, quotaDay: shanghaiDay(), citations: refused ? [] : citations,
          ...(refused ? { refusalReason } : {}),
          dailySuccessLimit: runtime.settings.dailySuccessLimit, signal,
          sessionTitle: titleQuestion && !refused ? normalizeQaSessionTitle(parsed.session_title) : undefined,
        });
        settled = true;
        const sourcesChanged = counted === "sources_changed";
        const quotaRefused = status === "succeeded" && counted === false;
        if (sourcesChanged) logQaRefusalDiagnostic("invalid_citation", "settlement", runtime.settings.diagnosticLoggingEnabled);
        else if (refused) logQaRefusalDiagnostic(refusalReason, "model", runtime.settings.diagnosticLoggingEnabled);
        yield { type: "done", messageId: reservation.messageId, sessionId: reservation.sessionId,
          session: await repository.getSessionSummary?.(admin.id, reservation.sessionId),
          status: quotaRefused || sourcesChanged ? "refused" : status,
          ...(sourcesChanged ? { refusalReason: "invalid_citation" as const } : quotaRefused ? {} : refused ? { refusalReason } : {}),
          answer: sourcesChanged ? "来源文章已发生变化，请重新提问。" : quotaRefused ? "今日成功回答次数已用完。" : answer,
          citations: quotaRefused || sourcesChanged || refused ? [] : citations, inputTokens, outputTokens };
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

    async clearArticleScope(session: Session | undefined, sessionId: string) {
      const admin = requireAdmin(session);
      const runtime = await resolveRuntime();
      requireEnabled(runtime.available);
      if (!repository.clearArticleScope || !await repository.clearArticleScope(admin.id, sessionId)) throw new AuthError("NOT_FOUND", "问答会话不存在或已是主题问答。");
      return { scope: "theme" as const };
    },

    async getSession(session: Session | undefined, sessionId: string) {
      const admin = requireAdmin(session);
      const runtime = await resolveRuntime();
      requireEnabled(runtime.available);
      const result = await repository.getSession(admin.id, sessionId);
      if (!result) throw new AuthError("NOT_FOUND", "问答会话不存在。");
      return result;
    },

    async deleteSession(session: Session | undefined, sessionId: string) {
      const admin = requireAdmin(session);
      const runtime = await resolveRuntime();
      requireEnabled(runtime.available);
      const result = await repository.getSession(admin.id, sessionId);
      if (!result) throw new AuthError("NOT_FOUND", "问答会话不存在。");
      await repository.deleteSession(admin.id, sessionId);
    },
  };
}
