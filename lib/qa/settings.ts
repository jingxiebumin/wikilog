import "server-only";
import { AuthError } from "@/lib/auth/errors";
import type { Session } from "@/lib/auth/types";
import { hasDatabase } from "@/lib/db";
import { readQaConfig } from "./config";
import { logQaDiagnostic } from "./diagnostics";
import * as repository from "./settings-repository";
import { QA_SETTINGS_LIMITS } from "./settings-limits";
export { QA_SETTINGS_LIMITS } from "./settings-limits";

export const QA_SETTINGS_DEFAULTS = {
  enabled: false,
  dailySuccessLimit: 5,
  questionMaxChars: 2000,
  defaultThinkingMode: "disabled" as const,
  diagnosticLoggingEnabled: true,
  requestTimeoutSeconds: 60,
  wikiMaxPages: 3,
  articleFallbackMaxSources: 5,
  wikiPageMaxChars: 4000,
  articleExcerptMaxChars: 1600,
  articleFullTextMaxChars: 12000,
  articleTotalContextMaxChars: 24000,
  inputContextMaxTokens: 28000,
  historyMaxTurns: 6,
  historyMaxChars: 8000,
  defaultModelId: "deepseek-chat",
};

export type QaBusinessSettings = {
  enabled: boolean;
  dailySuccessLimit: number;
  questionMaxChars: number;
  defaultThinkingMode?: "disabled" | "enabled";
  diagnosticLoggingEnabled?: boolean;
  requestTimeoutSeconds: number;
  wikiMaxPages: number;
  articleFallbackMaxSources: number;
  wikiPageMaxChars: number;
  articleExcerptMaxChars: number;
  articleFullTextMaxChars: number;
  articleTotalContextMaxChars: number;
  inputContextMaxTokens: number;
  historyMaxTurns: number;
  historyMaxChars: number;
  defaultModelId: string;
  updatedAt?: string;
  updatedBy?: string | null;
};
export type QaSettingsRow = Omit<QaBusinessSettings, "updatedAt" | "updatedBy"> & { updatedAt: string; updatedBy: string | null };

export const QA_THINKING_MODES = ["disabled", "enabled"] as const;

type UpdateInput = Partial<Omit<QaBusinessSettings, "updatedAt" | "updatedBy">>;
type RuntimeStatus = {
  apiKeyConfigured: boolean;
  modelAllowlistValid: boolean;
  dataPolicyVerified: boolean;
  databaseAvailable: boolean;
  enabled: boolean;
  available: boolean;
  disabledReason: string | null;
  models: string[];
  defaultThinkingMode: QaBusinessSettings["defaultThinkingMode"];
  diagnosticLoggingEnabled: boolean;
};

function requireAdmin(session: Session | undefined) {
  if (!session) throw new AuthError("UNAUTHENTICATED", "请先登录。");
  if (session.role !== "admin" || session.status !== "active" || session.passwordResetRequired) {
    throw new AuthError("FORBIDDEN", "没有访问权限。");
  }
}

function validateInteger(name: keyof typeof QA_SETTINGS_LIMITS, value: unknown): number {
  const [min, max] = QA_SETTINGS_LIMITS[name];
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
    throw new AuthError("INVALID_INPUT", "问答配置取值不在允许范围内。");
  }
  return value;
}

function validateModelId(value: unknown, modelIds: string[]): string {
  if (typeof value !== "string" || !modelIds.includes(value)) {
    throw new AuthError("INVALID_INPUT", "请选择服务端提供的问答模型。");
  }
  return value;
}

export function validateQaSettings(input: UpdateInput, modelIds: string[]): UpdateInput {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new AuthError("INVALID_INPUT", "问答配置格式无效。");
  const allowed = new Set([...Object.keys(QA_SETTINGS_LIMITS), "enabled", "defaultThinkingMode", "diagnosticLoggingEnabled", "defaultModelId"]);
  if (Object.keys(input).some((name) => !allowed.has(name))) throw new AuthError("INVALID_INPUT", "问答配置包含不支持的字段。");
  const result: UpdateInput = {};
  for (const name of Object.keys(QA_SETTINGS_LIMITS) as Array<keyof typeof QA_SETTINGS_LIMITS>) {
    if (input[name] !== undefined) result[name] = validateInteger(name, input[name]);
  }
  if (input.enabled !== undefined) {
    if (typeof input.enabled !== "boolean") throw new AuthError("INVALID_INPUT", "启用状态无效。");
    result.enabled = input.enabled;
  }
  if (input.defaultThinkingMode !== undefined) {
    if (!QA_THINKING_MODES.includes(input.defaultThinkingMode)) throw new AuthError("INVALID_INPUT", "默认思考模式无效。");
    result.defaultThinkingMode = input.defaultThinkingMode;
  }
  if (input.diagnosticLoggingEnabled !== undefined) {
    if (typeof input.diagnosticLoggingEnabled !== "boolean") throw new AuthError("INVALID_INPUT", "诊断日志开关无效。");
    result.diagnosticLoggingEnabled = input.diagnosticLoggingEnabled;
  }
  if (input.defaultModelId !== undefined) result.defaultModelId = validateModelId(input.defaultModelId, modelIds);
  return result;
}

export function toQaBusinessSettings(row: QaSettingsRow): QaBusinessSettings {
  return {
    enabled: row.enabled,
    dailySuccessLimit: row.dailySuccessLimit,
    questionMaxChars: row.questionMaxChars,
    requestTimeoutSeconds: row.requestTimeoutSeconds,
    wikiMaxPages: row.wikiMaxPages,
    articleFallbackMaxSources: row.articleFallbackMaxSources,
    wikiPageMaxChars: row.wikiPageMaxChars,
    articleExcerptMaxChars: row.articleExcerptMaxChars,
    articleFullTextMaxChars: row.articleFullTextMaxChars,
    articleTotalContextMaxChars: row.articleTotalContextMaxChars,
    inputContextMaxTokens: row.inputContextMaxTokens,
    historyMaxTurns: row.historyMaxTurns ?? 6,
    historyMaxChars: row.historyMaxChars ?? 8000,
    defaultModelId: row.defaultModelId,
    updatedAt: row.updatedAt,
    updatedBy: row.updatedBy,
    defaultThinkingMode: row.defaultThinkingMode ?? "disabled",
    diagnosticLoggingEnabled: row.diagnosticLoggingEnabled ?? true,
  };
}

function readModelAllowlist(): string[] {
  return readQaConfig().modelIds;
}

export function computeQaRuntimeStatus(settings: QaBusinessSettings, env = readQaConfig(), databaseAvailable = hasDatabase): RuntimeStatus {
  const models = env.modelIds;
  const modelAllowlistValid = models.length > 0 && models.includes(settings.defaultModelId);
  const checks: Array<[boolean, string]> = [
    [databaseAvailable, "数据库不可用。"],
    [settings.enabled, "数据库中的问答开关未启用。"],
    [env.deploymentEnabled, "部署级问答开关未启用。"],
    [env.dataPolicyVerified, "DeepSeek 数据政策尚未核验。"],
    [Boolean(env.apiKey), "服务端 API Key 未配置。"],
    [env.modelAllowlistValid, "服务端模型 allowlist 无效。"],
    [modelAllowlistValid, "默认模型不在服务端 allowlist 中。"],
  ];
  const failed = checks.find(([ok]) => !ok);
  return {
    apiKeyConfigured: Boolean(env.apiKey),
    modelAllowlistValid,
    dataPolicyVerified: env.dataPolicyVerified,
    databaseAvailable,
    enabled: settings.enabled,
    available: !failed,
    disabledReason: failed?.[1] ?? null,
    models,
    defaultThinkingMode: settings.defaultThinkingMode ?? "disabled",
    diagnosticLoggingEnabled: settings.diagnosticLoggingEnabled ?? true,
  };
}

export async function getQaSettings(): Promise<QaBusinessSettings> {
  try {
    return toQaBusinessSettings(await repository.getQaSettings());
  } catch {
    // The persisted diagnostic switch is unknown here. Fail closed without logging the read error.
    throw new AuthError("DATABASE_UNAVAILABLE", "问答配置暂时不可用。");
  }
}

export async function updateQaSettings(session: Session, input: UpdateInput): Promise<QaBusinessSettings> {
  requireAdmin(session);
  const modelIds = readModelAllowlist();
  const validated = validateQaSettings(input, modelIds);
  try {
    return toQaBusinessSettings(await repository.updateQaSettings(validated, session.id));
  } catch (error) {
    if (error instanceof AuthError) throw error;
    await logQaDiagnostic("settings.update", error);
    throw new AuthError("DATABASE_UNAVAILABLE", "问答配置暂时不可用。");
  }
}

export async function resetQaSettings(session: Session): Promise<QaBusinessSettings> {
  requireAdmin(session);
  const models = readModelAllowlist();
  const defaultModelId = models.includes(QA_SETTINGS_DEFAULTS.defaultModelId)
    ? QA_SETTINGS_DEFAULTS.defaultModelId : models[0] ?? QA_SETTINGS_DEFAULTS.defaultModelId;
  return updateQaSettings(session, { ...QA_SETTINGS_DEFAULTS, defaultModelId });
}

export async function getAdminQaSettingsView(session: Session): Promise<QaBusinessSettings & RuntimeStatus> {
  requireAdmin(session);
  const env = readQaConfig();
  let settings: QaBusinessSettings;
  let databaseAvailable = hasDatabase;
  try {
    settings = await getQaSettings();
  } catch {
    databaseAvailable = false;
    settings = { ...QA_SETTINGS_DEFAULTS, diagnosticLoggingEnabled: false };
  }
  return { ...settings, ...computeQaRuntimeStatus(settings, env, databaseAvailable) };
}
