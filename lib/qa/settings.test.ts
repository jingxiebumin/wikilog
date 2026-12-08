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
vi.mock("@/lib/auth/service", () => {
  return { requireSession: async () => {
    const { AuthError } = await import("@/lib/auth/errors");
    return state.role === "admin"
    ? { id: "00000000-0000-4000-8000-000000000001", email: "admin@example.test", displayName: "Admin", role: "admin", status: "active", passwordResetRequired: false, sessionId: "session", expiresAt: new Date() }
    : state.role === "reader" ? (() => { throw new AuthError("FORBIDDEN", "没有访问权限。"); })() : (() => { throw new AuthError("UNAUTHENTICATED", "请先登录。"); })();
  } };
});

describe("AI Q&A settings", () => {
  let database: PGlite;
  beforeEach(async () => {
    vi.resetModules();
    vi.stubEnv("DEEPSEEK_TEXT_MODELS", "deepseek-chat,deepseek-reasoner");
    vi.stubEnv("ADMIN_QA_ENABLED", "false");
    database = new PGlite();
    state.database = database;
    state.role = "admin";
    const files = (await readdir(path.join(process.cwd(), "db/migrations"))).filter((file) => /^\d+_.*\.sql$/.test(file)).sort();
    for (const file of files) await database.exec(await readFile(path.join(process.cwd(), "db/migrations", file), "utf8"));
    await database.query("INSERT INTO users (id, email, display_name, password_hash, role, status) VALUES ($1, 'admin@example.test', 'Admin', 'hash', 'admin', 'active'), ('00000000-0000-4000-8000-000000000002', 'reader@example.test', 'Reader', 'hash', 'reader', 'active')", ["00000000-0000-4000-8000-000000000001"]);
  });
  afterEach(async () => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); state.database = undefined; await database.close(); });

  it("creates one secure default row and enforces singleton", async () => {
    const row = await database.query("SELECT enabled, daily_success_limit, question_max_chars, answer_max_chars, request_timeout_seconds, wiki_max_pages, article_fallback_max_sources, wiki_page_max_chars, article_excerpt_max_chars, article_full_text_max_chars, article_total_context_max_chars, input_context_max_tokens, default_model_id, default_thinking_mode, diagnostic_logging_enabled FROM ai_qa_settings");
    expect(row.rows).toEqual([{ enabled: false, daily_success_limit: 5, question_max_chars: 2000, answer_max_chars: 800, request_timeout_seconds: 60, wiki_max_pages: 3, article_fallback_max_sources: 5, wiki_page_max_chars: 4000, article_excerpt_max_chars: 1600, article_full_text_max_chars: 12000, article_total_context_max_chars: 24000, input_context_max_tokens: 28000, default_model_id: "deepseek-chat", default_thinking_mode: "disabled", diagnostic_logging_enabled: true }]);
    await expect(database.query("INSERT INTO ai_qa_settings DEFAULT VALUES")).rejects.toThrow();
  });

  it("rejects out-of-range values and models outside the server allowlist", async () => {
    const { updateQaSettings } = await import("./settings");
    const session = { id: "00000000-0000-4000-8000-000000000001", role: "admin", status: "active", passwordResetRequired: false } as import("@/lib/auth/types").Session;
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
    expect(JSON.parse(body)).toMatchObject({ apiKeyConfigured: true });
    expect(JSON.parse(body)).not.toHaveProperty("apiKey");
  });

  it("validates wire types, bounds and field allowlist before writing, and preserves unrelated and legacy settings", async () => {
    const route = await import("@/app/api/admin/qa/settings/route");
    const patch = (body: unknown) => route.PATCH(new Request("http://localhost/api/admin/qa/settings", {
      method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
    }));
    for (const body of [
      null, [], { enabled: 1 }, { enabled: ["true"] }, { diagnosticLoggingEnabled: null },
      { diagnosticLoggingEnabled: {} }, { diagnosticLoggingEnabled: "yes" }, { defaultThinkingMode: true },
      { defaultThinkingMode: "auto" }, { dailySuccessLimit: 0 }, { dailySuccessLimit: 101 },
      { questionMaxChars: 10001 }, { requestTimeoutSeconds: 301 }, { wikiMaxPages: 21 },
      { articleFallbackMaxSources: 0 }, { wikiPageMaxChars: 20001 }, { articleExcerptMaxChars: 10001 },
      { articleFullTextMaxChars: 999 }, { articleTotalContextMaxChars: 60001 }, { inputContextMaxTokens: 7999 },
      { historyMaxTurns: 0 }, { historyMaxTurns: 21 }, { historyMaxChars: 999 }, { historyMaxChars: 30001 },
      { dailySuccessLimit: 1.5 }, { questionMaxChars: [2000] }, { requestTimeoutSeconds: "" },
      { defaultModelId: "arbitrary-model" }, { defaultModelId: {} }, { reset: 1 },
      { reset: true, enabled: true }, { apiKey: "secret" }, { answerMaxChars: 800 }, { max_tokens: 1024 },
    ]) expect((await patch(body)).status, JSON.stringify(body)).toBe(400);
    expect((await database.query("SELECT daily_success_limit, default_thinking_mode, diagnostic_logging_enabled FROM ai_qa_settings")).rows[0]).toEqual({ daily_success_limit: 5, default_thinking_mode: "disabled", diagnostic_logging_enabled: true });
    expect((await patch({ dailySuccessLimit: 9, enabled: true })).status).toBe(200);
    expect((await patch({ defaultThinkingMode: "enabled", diagnosticLoggingEnabled: false })).status).toBe(200);
    expect(await (await route.GET()).json()).toMatchObject({ dailySuccessLimit: 9, enabled: true, defaultThinkingMode: "enabled", diagnosticLoggingEnabled: false, available: false });
    expect((await database.query("SELECT answer_max_chars FROM ai_qa_settings")).rows[0]).toEqual({ answer_max_chars: 800 });
    expect((await patch({ reset: "true" })).status).toBe(200);
    expect(await (await route.GET()).json()).toMatchObject({ dailySuccessLimit: 5, enabled: false, defaultThinkingMode: "disabled", diagnosticLoggingEnabled: true });
    state.role = "reader";
    expect((await patch({ enabled: true })).status).toBe(404);
    state.role = undefined;
    expect((await route.GET()).status).toBe(404);
    expect((await patch({ reset: true })).status).toBe(404);
  });

  it("separates saved enablement from safe availability and does not serialize deployment secrets", async () => {
    vi.stubEnv("DEEPSEEK_API_KEY", "server-secret");
    vi.stubEnv("DEEPSEEK_DATA_POLICY_VERIFIED", "true");
    await database.query("UPDATE ai_qa_settings SET enabled = true");
    const route = await import("@/app/api/admin/qa/settings/route");
    expect(await (await route.GET()).json()).toMatchObject({ enabled: true, available: false, disabledReason: "部署级问答开关未启用。" });
    vi.stubEnv("ADMIN_QA_ENABLED", "true");
    expect(await (await route.GET()).json()).toMatchObject({ enabled: true, available: true, disabledReason: null });
    vi.stubEnv("DEEPSEEK_DATA_POLICY_VERIFIED", "false");
    expect(await (await route.GET()).json()).toMatchObject({ available: false, dataPolicyVerified: false, disabledReason: "DeepSeek 数据政策尚未核验。" });
    vi.stubEnv("DEEPSEEK_DATA_POLICY_VERIFIED", "true");
    vi.stubEnv("DEEPSEEK_API_KEY", "");
    expect(await (await route.GET()).json()).toMatchObject({ available: false, apiKeyConfigured: false, disabledReason: "服务端 API Key 未配置。" });
    vi.stubEnv("DEEPSEEK_API_KEY", "server-secret");
    vi.stubEnv("DEEPSEEK_TEXT_MODELS", "deepseek-chat,https://secret.example/key");
    const body = await (await route.GET()).json();
    expect(body).toMatchObject({ enabled: true, available: false, modelAllowlistValid: false, models: [], disabledReason: "服务端模型 allowlist 无效。" });
    expect(JSON.stringify(body)).not.toMatch(/server-secret|secret.example|apiKey"/);
    vi.stubEnv("DEEPSEEK_TEXT_MODELS", "deepseek-reasoner");
    expect(await (await route.GET()).json()).toMatchObject({ available: false, modelAllowlistValid: false, disabledReason: "默认模型不在服务端 allowlist 中。" });
    // Settings remain operable when the deployment gates disable Q&A; reset picks an allowed model.
    const { getAdminQaSettingsView, updateQaSettings, resetQaSettings } = await import("./settings");
    const session = { id: "00000000-0000-4000-8000-000000000001", role: "admin", status: "active", passwordResetRequired: false } as import("@/lib/auth/types").Session;
    expect(await resetQaSettings(session)).toMatchObject({ defaultModelId: "deepseek-reasoner", enabled: false, articleFullTextMaxChars: 12000, articleTotalContextMaxChars: 24000, inputContextMaxTokens: 28000, historyMaxTurns: 6, historyMaxChars: 8000 });
    for (const badSession of [undefined, { ...session, role: "reader" }, { ...session, status: "disabled" }, { ...session, passwordResetRequired: true }]) {
      await expect(getAdminQaSettingsView(badSession as never)).rejects.toMatchObject({ code: badSession ? "FORBIDDEN" : "UNAUTHENTICATED" });
      await expect(updateQaSettings(badSession as never, { enabled: true })).rejects.toBeDefined();
      await expect(resetQaSettings(badSession as never)).rejects.toBeDefined();
    }
  });

  it("applies persisted diagnostic changes to provider and route errors, including SSE, without logging private content", async () => {
    vi.stubEnv("DEEPSEEK_API_KEY", "server-secret");
    // The old parallel environment switch cannot override the database.
    vi.stubEnv("AI_QA_DIAGNOSTIC_LOGS", "false");
    const logger = vi.spyOn(console, "error").mockImplementation(() => {});
    const route = await import("@/app/api/admin/qa/settings/route");
    const { deepSeekProvider } = await import("./deepseek");
    const { adminQaErrorResponse } = await import("./route-utils");
    const { createQaSseResponse } = await import("./stream-route");
    for (const enabled of [false, true, false]) {
      const save = await route.PATCH(new Request("http://localhost/api/admin/qa/settings", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ diagnosticLoggingEnabled: enabled }) }));
      expect(save.status).toBe(200);
      logger.mockClear();
      vi.stubGlobal("fetch", vi.fn<typeof fetch>().mockResolvedValue(new Response("server-secret Cookie=private private-answer private-reasoning", { status: 429 })));
      await expect(deepSeekProvider.stream({ modelId: "deepseek-chat", question: "private-question", wikiPages: [], sources: [] })[Symbol.asyncIterator]().next()).rejects.toMatchObject({ code: "http" });
      expect(logger).toHaveBeenCalledTimes(enabled ? 1 : 0);
      if (enabled) expect(logger).toHaveBeenCalledWith(expect.any(String), { kind: "http", status: 429 });
      const failure = Object.assign(new Error("server-secret Cookie=private private-question private-article private-answer private-reasoning"), { code: "08006" });
      const response = await adminQaErrorResponse(failure, "sessions.list");
      expect(response.status).toBe(503);
      expect(await response.json()).toEqual({ error: "请求暂时无法完成，请稍后重试。" });
      const stream = await createQaSseResponse((async function* () { yield { type: "start" as const, sessionId: "session", messageId: "message" }; throw failure; })());
      const text = await stream.text();
      expect(text).toContain("event: error");
      expect(text).not.toMatch(/private|server-secret/);
      expect(logger).toHaveBeenCalledTimes(enabled ? 3 : 0);
      expect(JSON.stringify(logger.mock.calls)).not.toMatch(/private|server-secret/);
    }
  });

  it("fails closed and stays silent when settings cannot be read from the database", async () => {
    const logger = vi.spyOn(console, "error").mockImplementation(() => {});
    await database.exec("DROP TABLE ai_qa_settings");
    const route = await import("@/app/api/admin/qa/settings/route");
    expect(await (await route.GET()).json()).toMatchObject({ databaseAvailable: false, available: false, disabledReason: "数据库不可用。", defaultThinkingMode: "disabled", diagnosticLoggingEnabled: false });
    const { adminQaErrorResponse } = await import("./route-utils");
    expect((await adminQaErrorResponse(new Error("private database details"), "sessions.list")).status).toBe(500);
    expect(logger).not.toHaveBeenCalled();
  });

  it("persists a session thinking setting through PATCH and fresh detail reads, with ownership and role checks", async () => {
    vi.stubEnv("ADMIN_QA_ENABLED", "true");
    vi.stubEnv("DEEPSEEK_DATA_POLICY_VERIFIED", "true");
    vi.stubEnv("DEEPSEEK_API_KEY", "server-secret");
    await database.query("UPDATE ai_qa_settings SET enabled = true");
    const adminId = "00000000-0000-4000-8000-000000000001";
    const sessions = await database.query<{ id: string }>("INSERT INTO qa_sessions (admin_id) VALUES ($1) RETURNING id", [adminId]);
    const id = sessions.rows[0].id;
    const context = { params: Promise.resolve({ id }) };
    const route = await import("@/app/api/admin/qa/sessions/[id]/route");
    const patch = (thinkingMode: string) => route.PATCH(new Request(`http://localhost/api/admin/qa/sessions/${id}`, {
      method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ thinkingMode }),
    }), context);
    expect((await patch("invalid")).status).toBe(400);
    expect((await route.PATCH(new Request(`http://localhost/api/admin/qa/sessions/${id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ thinkingMode: ["enabled"] }) }), context)).status).toBe(400);
    expect((await patch("enabled")).status).toBe(200);
    const read = await route.GET(new Request(`http://localhost/api/admin/qa/sessions/${id}`), context);
    expect(await read.json()).toMatchObject({ session: { thinkingMode: "enabled", messages: [] } });
    state.role = "reader";
    expect((await patch("disabled")).status).toBe(404);
    state.role = undefined;
    expect((await patch("disabled")).status).toBe(404);
    state.role = "admin";
    // Another administrator's session must not be changed.
    await database.query("INSERT INTO users (id, email, display_name, password_hash, role, status) VALUES ('00000000-0000-4000-8000-000000000003', 'other@example.test', 'Other', 'hash', 'admin', 'active')");
    await database.query("UPDATE qa_sessions SET admin_id = '00000000-0000-4000-8000-000000000003' WHERE id = $1", [id]);
    expect((await patch("disabled")).status).toBe(404);
    expect((await database.query<{ thinking_mode: string }>("SELECT thinking_mode FROM qa_sessions WHERE id = $1", [id])).rows[0].thinking_mode).toBe("enabled");
    expect((await database.query("SELECT * FROM qa_messages")).rows).toEqual([]);
    expect((await database.query("SELECT * FROM qa_daily_quotas")).rows).toEqual([]);
  });
});
