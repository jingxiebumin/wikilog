import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ database: undefined as PGlite | undefined, role: "admin" as "admin" | "reader" | undefined }));
vi.mock("@/lib/db", () => ({
  hasDatabase: true,
  pool: {
    query: (...args: Parameters<PGlite["query"]>) => state.database!.query(...args),
    connect: async () => ({ query: (...args: Parameters<PGlite["query"]>) => state.database!.query(...args), release: () => undefined }),
  },
}));
vi.mock("@/lib/auth/service", async () => {
  const { AuthError } = await import("@/lib/auth/errors");
  return { requireSession: async () => state.role === "admin"
    ? { id: "00000000-0000-4000-8000-000000000001", email: "admin@example.test", displayName: "Admin", role: "admin", status: "active", passwordResetRequired: false, sessionId: "session", expiresAt: new Date() }
    : state.role === "reader" ? (() => { throw new AuthError("FORBIDDEN", "没有访问权限。"); })() : (() => { throw new AuthError("UNAUTHENTICATED", "请先登录。"); })() };
});

describe("AI Q&A settings", () => {
  let database: PGlite;
  beforeEach(async () => {
    vi.resetModules();
    vi.stubEnv("DEEPSEEK_TEXT_MODELS", "deepseek-chat,deepseek-reasoner");
    vi.stubEnv("ADMIN_QA_ENABLED", "false");
    database = new PGlite();
    state.database = database;
    const files = (await readdir(path.join(process.cwd(), "db/migrations"))).filter((file) => /^\d+_.*\.sql$/.test(file)).sort();
    for (const file of files) await database.exec(await readFile(path.join(process.cwd(), "db/migrations", file), "utf8"));
    await database.query("INSERT INTO users (id, email, display_name, password_hash, role, status) VALUES ($1, 'admin@example.test', 'Admin', 'hash', 'admin', 'active'), ('00000000-0000-4000-8000-000000000002', 'reader@example.test', 'Reader', 'hash', 'reader', 'active')", ["00000000-0000-4000-8000-000000000001"]);
  });
  afterEach(async () => { vi.unstubAllEnvs(); state.database = undefined; await database.close(); });

  it("creates one secure default row and enforces singleton", async () => {
    const row = await database.query("SELECT enabled, daily_success_limit, question_max_chars, answer_max_chars, request_timeout_seconds, wiki_max_pages, article_fallback_max_sources, wiki_page_max_chars, article_excerpt_max_chars, default_model_id, default_thinking_mode, diagnostic_logging_enabled FROM ai_qa_settings");
    expect(row.rows).toEqual([{ enabled: false, daily_success_limit: 5, question_max_chars: 2000, answer_max_chars: 800, request_timeout_seconds: 60, wiki_max_pages: 3, article_fallback_max_sources: 5, wiki_page_max_chars: 4000, article_excerpt_max_chars: 1600, default_model_id: "deepseek-chat", default_thinking_mode: "disabled", diagnostic_logging_enabled: true }]);
    await expect(database.query("INSERT INTO ai_qa_settings DEFAULT VALUES")).rejects.toThrow();
  });

  it("rejects out-of-range values and models outside the server allowlist", async () => {
    const { updateQaSettings } = await import("./settings");
    const session = { id: "00000000-0000-4000-8000-000000000001", role: "admin", status: "active", passwordResetRequired: false } as never;
    await expect(updateQaSettings(session, { dailySuccessLimit: 0 })).rejects.toMatchObject({ code: "INVALID_INPUT" });
    await expect(updateQaSettings(session, { defaultModelId: "attacker-model" })).rejects.toMatchObject({ code: "INVALID_INPUT" });
    await expect(updateQaSettings(session, { defaultModelId: "deepseek-reasoner", dailySuccessLimit: 9 })).resolves.toMatchObject({ defaultModelId: "deepseek-reasoner", dailySuccessLimit: 9 });
    await expect(updateQaSettings(session, { defaultThinkingMode: "enabled", diagnosticLoggingEnabled: false })).resolves.toMatchObject({ defaultThinkingMode: "enabled", diagnosticLoggingEnabled: false });
  });

  it("allows active admins to update while readers cannot, and never returns the API key", async () => {
    vi.stubEnv("DEEPSEEK_API_KEY", "server-secret");
    const route = await import("@/app/api/admin/qa/settings/route");
    state.role = "reader";
    expect((await route.GET()).status).toBe(404);
    state.role = "admin";
    const response = await route.PATCH(new Request("http://localhost/api/admin/qa/settings", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ dailySuccessLimit: "7", enabled: "true", defaultModelId: "deepseek-chat" }) }));
    const body = await response.text();
    expect(response.status, body).toBe(200);
    expect(body).not.toContain("server-secret");
    expect(body).not.toContain("apiKey");
  });
});
