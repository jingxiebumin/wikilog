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

export function logQaDiagnostic(operation: string, error: unknown): void {
  const code = errorCode(error);
  console.error("[admin-qa] operation failed", {
    operation,
    ...(code ? { errorCode: code } : { errorType: "unexpected" }),
  });
}

export function isTemporaryQaDatabaseFailure(error: unknown): boolean {
  const code = errorCode(error);
  if (!code) return false;
  if (NETWORK_ERROR_CODES.has(code)) return true;
  return ["08", "40", "53", "55", "57", "58"].some((prefix) => code.startsWith(prefix));
}
