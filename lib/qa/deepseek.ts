import "server-only";
import type { QaProvider, QaProviderResult } from "./service";
import { readQaConfig } from "./config";

type DeepSeekResponse = {
  model?: string;
  choices?: Array<{
    message?: { content?: string; reasoning_content?: string };
    finish_reason?: string | null;
  }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number; reasoning_tokens?: number };
};

type ModelAnswer = {
  answer?: unknown;
  refused?: unknown;
  evidence_supported?: unknown;
  citations?: unknown;
};

const MAX_DIAGNOSTIC_BODY_CHARS = 8_000;

export type DeepSeekProviderErrorKind =
  | "configuration"
  | "network"
  | "response-read"
  | "http"
  | "invalid-response-json"
  | "finish-reason-length"
  | "empty-content"
  | "incomplete-response"
  | "invalid-model-json";

export class DeepSeekProviderError extends Error {
  constructor(
    public readonly kind: DeepSeekProviderErrorKind,
    message: string,
  ) {
    super(message);
    this.code = kind;
    this.name = "DeepSeekProviderError";
  }

  /** Alias for callers that use error codes rather than provider-specific kinds. */
  public readonly code: DeepSeekProviderErrorKind;
}

function redactDiagnosticText(value: string, apiKey: string, privateValues: string[] = []): string {
  const redacted = [apiKey, ...privateValues]
    .filter((privateValue) => privateValue.length > 0)
    .reduce((text, privateValue) => text.split(privateValue).join("<REDACTED>"), value);
  return redacted.length > MAX_DIAGNOSTIC_BODY_CHARS
    ? `${redacted.slice(0, MAX_DIAGNOSTIC_BODY_CHARS)}…<truncated>`
    : redacted;
}

function logProviderFailure(details: Record<string, unknown>, enabled: boolean): void {
  if (!enabled) return;
  console.error("[admin-qa] DeepSeek provider request failed", details);
}

const parseModelAnswer = (content: string): ModelAnswer => {
  try {
    const parsed: unknown = JSON.parse(content);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error();
    return parsed as ModelAnswer;
  } catch {
    throw new Error("问答服务返回了无法识别的内容。");
  }
};

export const deepSeekProvider: QaProvider = {
  async complete(input): Promise<QaProviderResult> {
    const config = readQaConfig();
    const privateRequestValues = [
      input.question,
      ...input.wikiPages.flatMap(({ title, body }) => [title, body]),
      ...input.sources.flatMap(({ title, contentText }) => [title, contentText]),
    ];
    if (!config.apiKey || !config.modelIds.includes(input.modelId)) {
      logProviderFailure({
        kind: "configuration",
        hasApiKey: Boolean(config.apiKey),
        modelId: input.modelId,
        allowedModelIds: config.modelIds,
      }, input.diagnosticsEnabled ?? config.diagnosticsEnabled);
      throw new DeepSeekProviderError("configuration", "问答服务配置无效。");
    }
    let response: Response;
    try {
      response = await fetch("https://api.deepseek.com/chat/completions", {
        method: "POST",
        headers: {
          authorization: `Bearer ${config.apiKey}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          model: input.modelId,
          response_format: { type: "json_object" },
          thinking: { type: input.thinkingMode ?? "disabled" },
          messages: [
            {
              role: "system",
                content: "你是文章问答助手。Wiki 页面只用于整理主题和定位内容，文章原文才是事实依据。只根据给定文章原文回答，可以简洁转述或归纳，但每项事实都必须得到引用原文支持；证据不足时拒答。输出 JSON 对象：answer 是直接回答；refused 为布尔值；evidence_supported 只有在引用原文确实支持回答中的每项事实时才为 true；citations 为数组，每项包含 sourceId（文章版本 ID）和 quote（逐字摘录且能支持回答的原文片段）。不要输出 URL，不要使用给定原文之外的知识。",
            },
            {
              role: "user",
              content: JSON.stringify({
                question: input.question,
                wikiPages: input.wikiPages.map(({ slug, title, body }) => ({ slug, title, body })),
                sources: input.sources.map(({ articleVersionId, title, contentText }) => ({ id: articleVersionId, title, text: contentText })),
              }),
            },
          ],
        }),
        signal: AbortSignal.timeout(input.timeoutMs ?? 60_000),
      });
    } catch (error) {
      const cause = error && typeof error === "object" && "cause" in error
        ? (error as { cause?: unknown }).cause
        : undefined;
      const errorCode = cause && typeof cause === "object" && "code" in cause
        ? (cause as { code?: unknown }).code
        : error && typeof error === "object" && "code" in error
          ? (error as { code?: unknown }).code
          : undefined;
      logProviderFailure({
        kind: "network",
        errorName: error instanceof Error ? error.name : typeof error,
        errorMessage: redactDiagnosticText(error instanceof Error ? error.message : String(error), config.apiKey, privateRequestValues),
        ...(typeof errorCode === "string" ? { errorCode } : {}),
      }, input.diagnosticsEnabled ?? config.diagnosticsEnabled);
      if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) {
        const timeout = new Error("问答请求超时。");
        timeout.name = "TimeoutError";
        throw timeout;
      }
      throw new DeepSeekProviderError("network", "问答服务暂时不可用。");
    }
    const responseBody = await response.text().catch((error) => {
      logProviderFailure({
        kind: "response-read",
        status: response.status,
        statusText: response.statusText,
        errorMessage: redactDiagnosticText(error instanceof Error ? error.message : String(error), config.apiKey, privateRequestValues),
      }, input.diagnosticsEnabled ?? config.diagnosticsEnabled);
      throw new DeepSeekProviderError("response-read", "问答服务响应无法读取。");
    });
    if (!response.ok) {
      logProviderFailure({
        kind: "http",
        status: response.status,
        statusText: response.statusText,
        responseBodyLength: responseBody.length,
        responseBodyIsJson: responseBody.trim().startsWith("{") || responseBody.trim().startsWith("["),
      }, input.diagnosticsEnabled ?? config.diagnosticsEnabled);
      throw new DeepSeekProviderError("http", "问答服务暂时不可用。");
    }
    let payload: DeepSeekResponse;
    try {
      payload = JSON.parse(responseBody) as DeepSeekResponse;
    } catch (error) {
      logProviderFailure({
        kind: "invalid-json",
        status: response.status,
        statusText: response.statusText,
        errorMessage: redactDiagnosticText(error instanceof Error ? error.message : String(error), config.apiKey, privateRequestValues),
        responseBodyLength: responseBody.length,
      }, input.diagnosticsEnabled ?? config.diagnosticsEnabled);
      throw new DeepSeekProviderError("invalid-response-json", "问答服务返回了无法识别的内容。");
    }
    const choice = payload.choices?.[0];
    const content = choice?.message?.content;
    const finishReason = choice?.finish_reason ?? null;
    const hasContent = typeof content === "string" && content.length > 0;
    const hasReasoningContent = typeof choice?.message?.reasoning_content === "string"
      && choice.message.reasoning_content.length > 0;
    const usage = payload.usage;
    if (finishReason === "length") {
      logProviderFailure({
        kind: "finish-reason-length",
        status: response.status,
        statusText: response.statusText,
        model: payload.model,
        finishReason,
        hasContent,
        hasReasoningContent,
        ...(usage ? { usage } : {}),
      }, input.diagnosticsEnabled ?? config.diagnosticsEnabled);
      throw new DeepSeekProviderError("finish-reason-length", "问答服务输出因长度限制而不完整。");
    }
    if (!hasContent) {
      logProviderFailure({
        kind: "empty-content",
        status: response.status,
        statusText: response.statusText,
        model: payload.model,
        finishReason,
        hasContent,
        hasReasoningContent,
        ...(usage ? { usage } : {}),
      }, input.diagnosticsEnabled ?? config.diagnosticsEnabled);
      throw new DeepSeekProviderError("empty-content", "问答服务未返回回答内容。");
    }
    if (usage?.prompt_tokens === undefined || usage.completion_tokens === undefined) {
      logProviderFailure({
        kind: "incomplete-response",
        status: response.status,
        statusText: response.statusText,
        model: payload.model,
        finishReason: choice?.finish_reason ?? null,
        hasContent,
        hasReasoningContent,
        ...(usage ? { usage } : {}),
      }, input.diagnosticsEnabled ?? config.diagnosticsEnabled);
      throw new DeepSeekProviderError("incomplete-response", "问答服务返回的数据不完整。");
    }
    let modelAnswer: ModelAnswer;
    try {
      modelAnswer = parseModelAnswer(content);
    } catch (error) {
      logProviderFailure({
        kind: "invalid-model-content",
        status: response.status,
        statusText: response.statusText,
        errorMessage: redactDiagnosticText(error instanceof Error ? error.message : String(error), config.apiKey, privateRequestValues),
        contentLength: content.length,
      }, input.diagnosticsEnabled ?? config.diagnosticsEnabled);
      throw new DeepSeekProviderError("invalid-model-json", "问答服务返回的回答 JSON 无法识别。");
    }
    const citations = Array.isArray(modelAnswer.citations) ? modelAnswer.citations.flatMap((citation) => {
      if (!citation || typeof citation !== "object") return [];
      const item = citation as { sourceId?: unknown; quote?: unknown };
      return typeof item.sourceId === "string" && typeof item.quote === "string"
        ? [{ sourceId: item.sourceId, quote: item.quote }]
        : [];
    }) : [];
    return {
      answer: typeof modelAnswer.answer === "string" ? modelAnswer.answer : "",
      refused: modelAnswer.refused === true,
      evidenceSupported: modelAnswer.evidence_supported === true,
      citations,
      inputTokens: usage.prompt_tokens,
      outputTokens: usage.completion_tokens,
      finishReason,
      hasContent,
      hasReasoningContent,
    };
  },
};
