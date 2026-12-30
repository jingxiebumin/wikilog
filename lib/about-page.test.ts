// @vitest-environment jsdom

import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getAboutPageData: vi.fn(),
}));

vi.mock("@/lib/about-page", () => ({
  getAboutPageData: mocks.getAboutPageData,
}));

import AboutPage from "@/app/about/page";

afterEach(() => {
  cleanup();
  mocks.getAboutPageData.mockReset();
});

describe("关于页面", () => {
  it("展示完整内容、站内链接、动态数据与联系方式，并在无简历时不显示按钮", async () => {
    mocks.getAboutPageData.mockResolvedValue({
      stats: { articles: 12, wikiNodes: 4, tags: 9 },
      resumeImage: null,
    });

    render(await AboutPage());

    const personColumn = screen.getByText(/前端开发工程师，日常负责多个项目的前端开发/).closest(".about-person") as HTMLElement;
    const siteColumn = screen.getByRole("heading", { name: "这个站" }).closest(".about-copy") as HTMLElement;
    expect(personColumn.contains(screen.getByRole("link", { name: "1011907075@qq.com" }))).toBe(true);
    expect(personColumn.contains(screen.getByRole("link", { name: /GitHub/ }))).toBe(true);
    expect(siteColumn.contains(screen.getByRole("link", { name: /技术手记/ }))).toBe(true);
    expect(siteColumn.contains(screen.getByText("文章 12 篇 · Wiki 节点 4 个 · 标签 9 个"))).toBe(true);
    expect(siteColumn.contains(screen.getByText(/前端开发工程师，日常负责多个项目的前端开发/))).toBe(false);
    expect(screen.getByRole("heading", { name: "本站技术栈" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "这个站" })).toBeTruthy();
    expect((screen.getByRole("link", { name: /技术手记/ }) as HTMLAnchorElement).getAttribute("href")).toBe("/");
    expect((screen.getByRole("link", { name: /知识图谱/ }) as HTMLAnchorElement).getAttribute("href")).toBe("/wiki");
    expect(screen.queryByRole("link", { name: /AI 问答/ })).toBeNull();

    const stack = screen.getByText("Vue 3").closest(".about-stack") as HTMLElement;
    for (const technology of ["Vue 3", "React", "Next.js", "TypeScript", "Node.js", "PostgreSQL", "Docker", "Linux", "ECharts", "RAG / AI 应用"]) {
      expect(within(stack).getByText(technology)).toBeTruthy();
    }

    expect(screen.getByText(/Markdown 保真/)).toBeTruthy();
    expect(screen.getByText(/知识图谱分级/)).toBeTruthy();
    expect(screen.getByText(/问答带引用/)).toBeTruthy();
    expect(screen.getByText("文章 12 篇 · Wiki 节点 4 个 · 标签 9 个")).toBeTruthy();
    expect((screen.getByRole("link", { name: "1011907075@qq.com" }) as HTMLAnchorElement).getAttribute("href")).toBe("mailto:1011907075@qq.com");
    expect((screen.getByRole("link", { name: /GitHub/ }) as HTMLAnchorElement).getAttribute("href")).toBe("https://github.com/jingxiebumin");
    expect(screen.queryByRole("link", { name: /查看简历/ })).toBeNull();
  });

  it("上传简历后在新标签打开原图", async () => {
    mocks.getAboutPageData.mockResolvedValue({
      stats: { articles: 12, wikiNodes: 4, tags: 9 },
      resumeImage: { src: "/api/article-images/resume-test.png", updatedAt: "2026-12-30T00:00:00.000Z" },
    });

    render(await AboutPage());

    const resumeLink = screen.getByRole("link", { name: /查看简历/ }) as HTMLAnchorElement;
    expect(resumeLink.getAttribute("href")).toBe("/api/article-images/resume-test.png");
    expect(resumeLink.target).toBe("_blank");
    expect(resumeLink.rel).toContain("noopener");
  });
});
