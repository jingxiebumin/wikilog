import "server-only";
import { getQaSettings } from "./settings-repository";
import type { QaRefusalReason } from "./refusal";

const SQL_STATE = /^[0-9A-Z]{5}$/;
const NETWORK_ERROR_CODES = new Set([
  "ECONNREFUSED",
  "ECONNRESET",
  "ETIMEDOUT",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "EPIPE",
  "ENOTFOUND",
]);

function errorCode(error: unknown): string | undefined {
  if (!error || typeof error !== "object" || !("code" in error)) return undefined;
  const code = (error as { code?: unknown }).code;
  if (typeof code !== "string") return undefined;
  return SQL_STATE.test(code) || NETWORK_ERROR_CODES.has(code) ? code : undefined;
}

/** Request snapshots may be passed by services. Other callers resolve the same database setting.
 * No cache/global switch: saved changes apply on the next request. A failed read stays silent.
 */
export async function resolveQaDiagnosticsEnabled(snapshot?: boolean): Promise<boolean> {
  if (snapshot !== undefined) return snapshot === true;
  try { return (await getQaSettings()).diagnosticLoggingEnabled === true; }
  catch { return false; }
}

export async function logQaDiagnostic(operation: string, error: unknown, enabled?: boolean): Promise<void> {
  if (!await resolveQaDiagnosticsEnabled(enabled)) return;
  const code = errorCode(error);
  console.error("[admin-qa] operation failed", {
    operation,
    ...(code ? { errorCode: code } : { errorType: "unexpected" }),
  });
}

export function logQaRefusalDiagnostic(reason: QaRefusalReason, stage: "context" | "model" | "settlement", enabled = false): void {
  if (enabled) console.error("[admin-qa] question refused", { stage, reason });
}

/** Only callers' fixed diagnostic metadata is accepted here; never pass arbitrary upstream objects. */
export function logQaProviderDiagnostic(details: {
  kind: string; hasApiKey?: boolean; modelAllowed?: boolean; status?: number;
  hasContent?: boolean; hasReasoningContent?: boolean; finishReason?: string | null;
}, enabled: boolean): void {
  if (enabled) console.error("[admin-qa] DeepSeek provider request failed", details);
}

export function isTemporaryQaDatabaseFailure(error: unknown): boolean {
  const code = errorCode(error);
  if (!code) return false;
  if (NETWORK_ERROR_CODES.has(code)) return true;
  return ["08", "40", "53", "55", "57", "58"].some((prefix) => code.startsWith(prefix));
}
