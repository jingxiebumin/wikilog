// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AdminQa } from "@/components/admin-qa";
import { AdminWorkspaceNav } from "@/components/admin-workspace-nav";
import AdminAiPage from "@/app/admin/ai/page";

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
  notFound: vi.fn(),
  redirect: vi.fn(),
}));
vi.mock("@/lib/auth/service", () => ({ requireSession: async () => ({ id: "admin-1" }) }));
vi.mock("@/lib/qa", () => ({
  getAdminQaSettings: async () => ({ enabled: false, models: [], canSelectModel: false }),
  getAdminQaSession: async () => undefined,
  listAdminQaSessions: async () => [],
}));
vi.mock("@/components/admin/AdminLayout", () => ({
  AdminLayout: ({ title, children }: { title: string; children: React.ReactNode }) => createElement("main", null, createElement("h1", null, title), children),
}));

const session = {
  id: "session-1",
  title: "文章问答",
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-01T00:00:00.000Z",
};

describe("管理员问答会话删除", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("只有确认后才删除会话，取消会保留当前会话", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (init?.method === "DELETE") return new Response("{}", { status: 200 });
      if (url === "/api/admin/qa/sessions") return Response.json({ sessions: [] });
      return Response.json({ session: { ...session, messages: [] } });
    });
    vi.stubGlobal("fetch", fetchMock);

    render(createElement(AdminQa, {
      enabled: true,
      models: ["deepseek-chat"],
      canSelectModel: false,
      initialSessions: [session],
      initialMessages: [],
    }));

    fireEvent.click(screen.getByRole("button", { name: "删除会话" }));
    expect((await screen.findByRole("alertdialog")).textContent).toContain("确定删除问答会话“文章问答”吗？此操作无法撤销。");
    expect(fetchMock).not.toHaveBeenCalledWith("/api/admin/qa/sessions/session-1", expect.objectContaining({ method: "DELETE" }));

    fireEvent.click(screen.getByRole("button", { name: "取消" }));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(screen.getByRole("button", { name: "删除会话" })).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalledWith("/api/admin/qa/sessions/session-1", expect.objectContaining({ method: "DELETE" }));

    fireEvent.click(screen.getByRole("button", { name: "删除会话" }));
    fireEvent.click(await screen.findByRole("button", { name: "确认删除" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/admin/qa/sessions/session-1", expect.objectContaining({ method: "DELETE" })));
    await waitFor(() => expect(screen.queryByRole("button", { name: "删除会话" })).toBeNull());
  });

  it("在 AI 问答页面标题和管理员导航中显示 AI问答", async () => {
    render(await AdminAiPage());
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("AI问答");

    render(createElement(AdminWorkspaceNav, { active: "/admin/ai" }));
    expect(screen.getByRole("link", { name: "AI问答" })).toBeTruthy();
  });
});
