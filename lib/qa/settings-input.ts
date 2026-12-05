import { AuthError } from "@/lib/auth/errors";
import { QA_SETTINGS_LIMITS } from "./settings-limits";
import type { QaBusinessSettings } from "./settings";

type SettingsInput = Partial<Omit<QaBusinessSettings, "updatedAt" | "updatedBy">>;
const invalid = (): never => { throw new AuthError("INVALID_INPUT", "问答配置类型或格式无效。"); };

function booleanValue(value: unknown): boolean {
  if (value === true || value === "true") return true;
  if (value === false || value === "false") return false;
  return invalid();
}

/** Preserve wire types rather than readBody's stringification of arrays/null/numbers. */
export async function readQaSettingsInput(request: Request): Promise<{ reset: boolean; input: SettingsInput }> {
  const body: unknown = request.headers.get("content-type")?.includes("application/json")
    ? await request.json() : Object.fromEntries(await request.formData());
  if (!body || typeof body !== "object" || Array.isArray(body)) invalid();
  const entries = Object.entries(body as Record<string, unknown>);
  const input: Record<string, unknown> = {};
  let reset = false;
  for (const [name, value] of entries) {
    if (name === "reset") { reset = booleanValue(value); continue; }
    if (name === "enabled" || name === "diagnosticLoggingEnabled") input[name] = booleanValue(value);
    else if (Object.hasOwn(QA_SETTINGS_LIMITS, name)) {
      if (typeof value === "number") input[name] = value;
      else if (typeof value === "string" && /^\d+$/u.test(value)) input[name] = Number(value);
      else invalid();
    } else if (name === "defaultThinkingMode" || name === "defaultModelId") {
      if (typeof value !== "string") invalid();
      input[name] = value;
    } else invalid();
  }
  if (reset && entries.length !== 1) invalid();
  return { reset, input: input as SettingsInput };
}
