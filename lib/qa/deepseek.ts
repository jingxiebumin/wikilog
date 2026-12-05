import "server-only";
import type { QaProvider, QaProviderResult } from "./service";
import { readQaConfig } from "./config";
import { logQaProviderDiagnostic as logProviderFailure, resolveQaDiagnosticsEnabled } from "./diagnostics";
import { parseDeepSeekSse, DeepSeekSseParserError, type DeepSeekSseChunk, type DeepSeekUsage } from "./sse";
import { parseQaModelAnswer, QaStreamError } from "./model-answer";

export type DeepSeekProviderErrorKind =
  | "configuration"
  | "network"
  | "response-read"
  | "http"
  | "invalid-response-json"
  | "finish-reason-length"
  | "empty-content"
  | "incomplete-response"
  | "invalid-model-json"
  | "invalid-model-answer";

export class DeepSeekProviderError extends Error {
  constructor(public readonly kind: DeepSeekProviderErrorKind, message: string) {
    super(message);
    this.name = "DeepSeekProviderError";
  }
  get code(): DeepSeekProviderErrorKind { return this.kind; }
}

export const deepSeekProvider: QaProvider = {
  // Legacy JSON API consumers still use the same upstream streaming transport.
  async complete(input): Promise<QaProviderResult> {
    const diagnosticsEnabled = await resolveQaDiagnosticsEnabled(input.diagnosticsEnabled);
    let content = "";
    let finishReason: string | null = null;
    let hasReasoningContent = false;
    let usage: DeepSeekUsage = {};
    for await (const chunk of deepSeekProvider.stream!({ ...input, diagnosticsEnabled })) {
      if (chunk.content) content += chunk.content;
      if (chunk.reasoningContent) hasReasoningContent = true;
      if (chunk.finishReason != null) finishReason = chunk.finishReason;
      if (chunk.usage) usage = { ...usage, ...chunk.usage };
    }
    try {
      if (finishReason !== "stop") throw new DeepSeekProviderError("incomplete-response", "问答服务返回的数据不完整。");
      if (!content.trim()) throw new DeepSeekProviderError("empty-content", "问答服务未返回回答内容。");
      if (!Number.isSafeInteger(usage.prompt_tokens) || usage.prompt_tokens! < 0
        || !Number.isSafeInteger(usage.completion_tokens) || usage.completion_tokens! < 0) {
        throw new DeepSeekProviderError("incomplete-response", "问答服务返回的数据不完整。");
      }
      const parsed = parseQaModelAnswer(content);
      return {
        answer: parsed.answer, refused: parsed.refused, evidenceSupported: parsed.evidence_supported,
        citations: parsed.citations, inputTokens: usage.prompt_tokens!, outputTokens: usage.completion_tokens!,
        finishReason, hasContent: true, hasReasoningContent,
      };
    } catch (error) {
      logProviderFailure({ kind: error instanceof QaStreamError ? error.code : error instanceof DeepSeekProviderError ? error.kind : "incomplete-response",
        hasContent: Boolean(content), hasReasoningContent }, diagnosticsEnabled);
      if (error instanceof QaStreamError) throw new DeepSeekProviderError(error.code as DeepSeekProviderErrorKind, "问答服务返回的回答 JSON 无法识别。");
      throw error;
    }
  },

  async *stream(input): AsyncGenerator<DeepSeekSseChunk> {
    const config = readQaConfig();
    const diagnosticsEnabled = await resolveQaDiagnosticsEnabled(input.diagnosticsEnabled);
    if (!config.apiKey || !config.modelIds.includes(input.modelId)) {
      logProviderFailure({ kind: "configuration", hasApiKey: Boolean(config.apiKey), modelAllowed: config.modelIds.includes(input.modelId) }, diagnosticsEnabled);
      throw new DeepSeekProviderError("configuration", "问答服务配置无效。");
    }
    const body = {
      model: input.modelId,
      stream: true,
      stream_options: { include_usage: true },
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
    };
    const lifetime = new AbortController();
    const timeoutSignal = AbortSignal.timeout(input.timeoutMs ?? 60_000);
    const requestSignal = AbortSignal.any([lifetime.signal, timeoutSignal, ...(input.signal ? [input.signal] : [])]);
    let response: Response;
    try {
      response = await fetch("https://api.deepseek.com/chat/completions", {
        method: "POST",
        headers: { authorization: `Bearer ${config.apiKey}`, "content-type": "application/json" },
        body: JSON.stringify(body),
        signal: requestSignal,
      });
    } catch (error) {
      requestSignal.throwIfAborted();
      if (error instanceof Error && (error.name === "AbortError" || error.name === "TimeoutError")) throw error;
      logProviderFailure({ kind: "network" }, diagnosticsEnabled);
      throw new DeepSeekProviderError("network", "问答服务暂时不可用。");
    }
    if (!response.ok) {
      // Do not read arbitrary error bodies: they can echo private request/output data.
      logProviderFailure({ kind: "http", status: response.status }, diagnosticsEnabled);
      lifetime.abort();
      await response.body?.cancel().catch(() => undefined);
      throw new DeepSeekProviderError("http", "问答服务暂时不可用。");
    }
    if (!response.body) throw new DeepSeekProviderError("response-read", "问答服务响应无法读取。");
    const reader = response.body.getReader();
    const cancelReader = () => { void reader.cancel().catch(() => undefined); };
    requestSignal.addEventListener("abort", cancelReader, { once: true });
    async function* readResponse() {
      for (;;) {
        requestSignal.throwIfAborted();
        const chunk = await reader.read();
        requestSignal.throwIfAborted();
        if (chunk.done) return;
        yield chunk.value;
      }
    }
    let finishReason: string | null = null;
    let hasContent = false;
    let hasReasoningContent = false;
    try {
      for await (const event of parseDeepSeekSse(readResponse())) {
        if (event.finishReason != null) finishReason = event.finishReason;
        hasContent ||= Boolean(event.content);
        hasReasoningContent ||= Boolean(event.reasoningContent);
        if (event.done) {
          if (finishReason === "length") throw new DeepSeekProviderError("finish-reason-length", "问答服务输出因长度限制而不完整。");
          return;
        }
        yield event;
      }
    } catch (error) {
      requestSignal.throwIfAborted();
      if (error instanceof Error && (error.name === "AbortError" || error.name === "TimeoutError")) throw error;
      logProviderFailure({ kind: error instanceof DeepSeekProviderError ? error.kind : "stream-read", hasContent, hasReasoningContent,
        finishReason: ["stop", "length", "content_filter", "tool_calls"].includes(finishReason ?? "") ? finishReason : "unknown" }, diagnosticsEnabled);
      if (error instanceof DeepSeekSseParserError) {
        throw new DeepSeekProviderError(error.kind === "invalid-json" ? "invalid-response-json" : "incomplete-response", "问答服务流式响应不完整。");
      }
      if (error instanceof DeepSeekProviderError) throw error;
      throw new DeepSeekProviderError("response-read", "问答服务流式响应无法读取。");
    } finally {
      requestSignal.removeEventListener("abort", cancelReader);
      await reader.cancel().catch(() => undefined);
      reader.releaseLock();
      lifetime.abort();
    }
  },
};
