import "server-only";
import { AuthError } from "@/lib/auth/errors";
import type { QaThinkingMode } from "./service";

async function readObject(request: Request): Promise<Record<string, unknown>> {
  const body: unknown = request.headers.get("content-type")?.includes("application/json")
    ? await request.json() : Object.fromEntries(await request.formData());
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new AuthError("INVALID_INPUT", "问答请求格式无效。");
  return body as Record<string, unknown>;
}

/** Keep original wire types: arrays/objects must never be stringified into a valid question or mode. */
export async function readQaQuestionInput(request: Request): Promise<{ question: string; modelId?: string; thinkingMode?: QaThinkingMode; articleId?: string }> {
  const value = await readObject(request);
  if (Object.keys(value).some((key) => !["question", "modelId", "thinkingMode", "articleId"].includes(key))
    || typeof value.question !== "string"
    || (value.modelId !== undefined && typeof value.modelId !== "string")
    || (value.thinkingMode !== undefined && value.thinkingMode !== "enabled" && value.thinkingMode !== "disabled")
    || (value.articleId !== undefined && (typeof value.articleId !== "string" || !/^\d+$/.test(value.articleId)))) {
    throw new AuthError("INVALID_INPUT", "问题、模型或思考模式格式无效。");
  }
  return { question: value.question, modelId: value.modelId as string | undefined, thinkingMode: value.thinkingMode as QaThinkingMode | undefined, articleId: value.articleId as string | undefined };
}

export async function readQaThinkingModeInput(request: Request): Promise<QaThinkingMode> {
  const value = await readObject(request);
  if (Object.keys(value).some((key) => key !== "thinkingMode") || (value.thinkingMode !== "enabled" && value.thinkingMode !== "disabled")) {
    throw new AuthError("INVALID_INPUT", "思考模式无效。");
  }
  return value.thinkingMode;
}

export async function readQaSessionUpdateInput(request: Request): Promise<{ thinkingMode?: QaThinkingMode; scope?: "theme" }> {
  const value = await readObject(request);
  if (Object.keys(value).length !== 1) throw new AuthError("INVALID_INPUT", "会话设置无效。");
  if (value.thinkingMode === "enabled" || value.thinkingMode === "disabled") return { thinkingMode: value.thinkingMode };
  if (value.scope === "theme") return { scope: "theme" };
  throw new AuthError("INVALID_INPUT", "会话设置无效。");
}
