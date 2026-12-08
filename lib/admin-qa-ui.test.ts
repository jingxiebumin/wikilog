// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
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
const session = {
  id: "session-1",
  title: "文章问答",
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-01T00:00:00.000Z",
};

describe("管理员问答会话删除", () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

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

  it("独立工作台保留页面标题，管理员入口在新标签页打开", async () => {
    render(await AdminAiPage());
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("AI问答");
    expect(screen.getByRole("link", { name: "返回管理员设置" }).getAttribute("href")).toBe("/admin/settings");

    render(createElement(AdminWorkspaceNav, { active: "/admin/ai" }));
    const entry = screen.getByRole("link", { name: "AI问答" });
    expect(entry.getAttribute("href")).toBe("/admin/ai");
    expect(entry.getAttribute("target")).toBe("_blank");
    expect(entry.getAttribute("rel")).toBe("noopener noreferrer");
    expect(screen.getByRole("link", { name: "文章管理" }).getAttribute("target")).toBeNull();
  });

  it("从管理员入口打开时默认显示新会话，而不是第一个历史会话", () => {
    render(createElement(AdminQa, {
      enabled: true,
      models: ["deepseek-chat"],
      canSelectModel: false,
      initialSessions: [session],
      initialMessages: [{ id: "message-1", question: "历史问题", answer: "历史回答", status: "succeeded", modelId: "deepseek-chat", inputTokens: 1, outputTokens: 1, citations: [], createdAt: "2026-12-01" }],
      startNewSession: true,
    }));
    expect(screen.getByRole("heading", { name: "新问答" })).toBeTruthy();
    expect(screen.queryByText("历史问题")).toBeNull();
    expect(screen.queryByRole("button", { name: "删除会话" })).toBeNull();
  });

  it("在新会话空状态展示品牌图标和引导文案", () => {
    const { container } = render(createElement(AdminQa, {
      enabled: true,
      models: ["deepseek-chat"],
      canSelectModel: false,
      initialSessions: [],
      initialMessages: [],
      startNewSession: true,
    }));
    const messages = container.querySelector(".qa-messages");
    expect(messages?.className).toContain("flex flex-col items-center justify-center px-6 text-center select-none");
    expect(screen.getByText("有什么想从知识库里探索的？")).toBeTruthy();
    expect(screen.getByText("支持针对站内已发布文章与 Wiki 词条进行检索问答，也可开启「深度思考」获取更严谨的推理分析。")).toBeTruthy();
    expect(messages?.querySelector("img")).toBeTruthy();
    expect(screen.queryByText("选择或新建一个会话")).toBeNull();
  });

  it("显示可恢复的文章范围，并在显式切换时清除服务端范围", async () => {
    const fetchMock = vi.fn(async () => Response.json({ scope: "theme" }));
    vi.stubGlobal("fetch", fetchMock);
    render(createElement(AdminQa, {
      enabled: true,
      models: ["deepseek-chat"],
      canSelectModel: false,
      initialSessions: [{ ...session, articleScope: { articleId: "104", title: "Redis 入门", available: true } }],
      initialMessages: [],
    }));

    expect(screen.getByText("基于《Redis 入门》提问")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "切换为主题问答" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/admin/qa/sessions/session-1", expect.objectContaining({ method: "PATCH", body: JSON.stringify({ scope: "theme" }) })));
    await waitFor(() => expect(screen.queryByRole("button", { name: "切换为主题问答" })).toBeNull());
  });
});

describe("管理员问答引用文章", () => {
  it("每篇文章只显示一个回答链接，不展示引用片段或折叠抽屉", () => {
    render(createElement(AdminQa, {
      enabled: true,
      models: ["deepseek-chat"],
      canSelectModel: false,
      initialSessions: [session],
      initialMessages: [{
        id: "message-1",
        question: "redis是什么",
        answer: "Redis 是内存数据库。",
        status: "succeeded",
        modelId: "deepseek-chat",
        inputTokens: 100,
        outputTokens: 20,
        createdAt: "2026-12-01T00:00:00.000Z",
        citations: [
          { id: "citation-1", articleVersionId: "version-1", slug: "redis", title: "Redis 入门", url: "/articles/103", quote: "Redis 是内存数据库。" },
          { id: "citation-2", articleVersionId: "version-1", slug: "redis", title: "Redis 入门", url: "/articles/103", quote: "Redis 支持丰富的数据结构。" },
          { id: "citation-3", articleVersionId: "version-2", slug: "docker", title: "Docker 实战", url: "/articles/94", quote: "应用可以使用 Redis 缓存。" },
        ],
      }],
    }));

    const citationList = screen.getByRole("list", { name: "引用文章" });
    expect(screen.getByText("来源文章")).toBeTruthy();
    expect(citationList.parentElement?.className).toContain("mt-2");
    expect(citationList.querySelectorAll("a")).toHaveLength(2);
    expect(citationList.parentElement?.className).toContain("text-[11px]");
    expect(citationList.parentElement?.className).toContain("text-zinc-400");
    expect(screen.getAllByRole("link", { name: "Redis 入门" })).toHaveLength(1);
    expect(screen.getByRole("link", { name: "Redis 入门" }).getAttribute("href")).toBe("/articles/103");
    expect(screen.getByRole("link", { name: "Docker 实战" }).getAttribute("href")).toBe("/articles/94");
    expect(citationList.textContent).toContain("查看当时引用片段");
    fireEvent.click(screen.getAllByText("查看当时引用片段")[0]);
    expect(citationList.textContent).toContain("Redis 是内存数据库。");
    expect(citationList.textContent).toContain("Redis 支持丰富的数据结构。");
    expect(citationList.textContent).toContain("应用可以使用 Redis 缓存。");
    expect(screen.queryByRole("button", { name: /引用了/ })).toBeNull();
    expect(screen.queryByText("输入")).toBeNull();
    expect(screen.queryByText("输出")).toBeNull();
    expect(screen.queryByText("tokens")).toBeNull();
  });

  it("marks changed and unavailable historical sources without linking to current article content", () => {
    render(createElement(AdminQa, {
      enabled: true,
      models: ["deepseek-chat"],
      canSelectModel: false,
      initialSessions: [session],
      initialMessages: [{ id: "message-2", question: "问题", answer: "回答", status: "succeeded", modelId: "deepseek-chat", inputTokens: 1, outputTokens: 1, createdAt: "2026-12-01", citations: [
        { id: "changed", articleVersionId: "v1", slug: "changed", title: "已更新文章", url: "/articles/changed", quote: "旧原文", availability: "changed" },
        { id: "unavailable", articleVersionId: "v2", slug: "unavailable", title: "已下架文章", url: "/articles/unavailable", quote: "下架前原文", availability: "unavailable" },
      ] }],
    }));
    expect(screen.queryByRole("link", { name: "已更新文章" })).toBeNull();
    expect(screen.queryByRole("link", { name: "已下架文章" })).toBeNull();
    expect(screen.getByText("来源已更新，当前页面可能与回答依据不同。")).toBeTruthy();
    expect(screen.getByText("来源已下架或删除，当前页面不可用。")).toBeTruthy();
    expect(screen.getByText("旧原文")).toBeTruthy();
    expect(screen.getByText("下架前原文")).toBeTruthy();
  });
});
