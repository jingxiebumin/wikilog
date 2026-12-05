import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  askStream: vi.fn(),
  role: "admin" as "admin" | "reader" | undefined,
}));

vi.mock("@/lib/auth/service", async () => {
  const { AuthError } = await import("@/lib/auth/errors");
  return {
    requireSession: async () => {
      if (state.role !== "admin") throw new AuthError(state.role ? "FORBIDDEN" : "UNAUTHENTICATED", "没有访问权限。");
      return { id: "admin-id", role: "admin", status: "active", passwordResetRequired: false };
    },
  };
});

vi.mock("@/lib/qa", () => ({
  askAdminQaQuestionStream: state.askStream,
  listAdminQaSessions: vi.fn(async () => []),
}));

describe("admin Q&A streaming routes", () => {
  beforeEach(() => { state.role = "admin"; state.askStream.mockReset(); });
  it.each(["text/event-stream", "application/json", undefined])("always generates SSE, including former JSON clients (Accept=%s)", async (accept) => {
    state.askStream.mockReturnValue((async function* () {
      yield { type: "start", messageId: "message", sessionId: "session" };
      yield { type: "delta", content: "增量" };
      yield { type: "done", messageId: "message", sessionId: "session", status: "succeeded", answer: "回答", citations: [], inputTokens: 1, outputTokens: 2 };
    })());
    const route = await import("@/app/api/admin/qa/sessions/route");
    const response = await route.POST(new Request("http://localhost/api/admin/qa/sessions", {
      method: "POST",
      headers: { ...(accept ? { accept } : {}), "content-type": "application/json" },
      body: JSON.stringify({ question: "问题" }),
    }));

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/event-stream");
    expect(await response.text()).toContain("event: done");
    expect(state.askStream).toHaveBeenCalledWith(expect.objectContaining({ role: "admin" }), expect.objectContaining({ question: "问题" }), expect.any(AbortSignal));
  });

  it.each([null, [], { question: ["问题"] }, { question: {} }, { question: "问题", thinkingMode: ["enabled"] }, { question: "问题", modelId: 1 }, { question: "问题", diagnosticsEnabled: true }])("rejects malformed wire types before starting a stream: %j", async (body) => {
    const route = await import("@/app/api/admin/qa/sessions/route");
    const response = await route.POST(new Request("http://localhost/api/admin/qa/sessions", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));
    expect(response.status).toBe(400);
    expect(state.askStream).not.toHaveBeenCalled();
  });

  it.each([undefined, "reader"] as const)("denies role=%s before starting SSE", async (role) => {
    state.role = role;
    const route = await import("@/app/api/admin/qa/sessions/route");
    const response = await route.POST(new Request("http://localhost/api/admin/qa/sessions", {
      method: "POST", headers: { accept: "text/event-stream", "content-type": "application/json" }, body: JSON.stringify({ question: "问题" }),
    }));
    expect(response.status).toBe(404);
    expect(state.askStream).not.toHaveBeenCalled();
  });

  it("forwards session ID and thinking mode on the existing-session route", async () => {
    state.askStream.mockReturnValue((async function* () {
      yield { type: "start", messageId: "message", sessionId: "owned-session" };
      yield { type: "error", code: "MODEL_UNAVAILABLE", message: "问答暂时无法完成，请稍后重试。" };
    })());
    const route = await import("@/app/api/admin/qa/sessions/[id]/messages/route");
    const response = await route.POST(new Request("http://localhost/api/admin/qa/sessions/owned-session/messages", {
      method: "POST", headers: { accept: "text/event-stream", "content-type": "application/json" }, body: JSON.stringify({ question: "问题", thinkingMode: "enabled" }),
    }), { params: Promise.resolve({ id: "owned-session" }) });
    expect(response.status).toBe(200);
    expect(await response.text()).toContain("event: error");
    expect(state.askStream).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ sessionId: "owned-session", thinkingMode: "enabled" }), expect.any(AbortSignal));
  });

  it("forwards an already-aborted browser signal", async () => {
    const abort = new AbortController();
    abort.abort();
    state.askStream.mockReturnValue((async function* () { yield { type: "cancelled", messageId: "message", sessionId: "session" }; })());
    const route = await import("@/app/api/admin/qa/sessions/route");
    const response = await route.POST(new Request("http://localhost/api/admin/qa/sessions", {
      method: "POST", headers: { accept: "text/event-stream", "content-type": "application/json" }, body: JSON.stringify({ question: "问题" }), signal: abort.signal,
    }));
    await response.text();
    expect(state.askStream.mock.calls[0][2].aborted).toBe(true);
  });
});
