// @vitest-environment jsdom
import { createElement } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WikiGraph } from "@/components/wiki-graph";
import type { PublishedWikiPage } from "@/lib/wiki/repository";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

const pages: PublishedWikiPage[] = [
  {
    id: "agent", slug: "agent", versionId: "agent-v1", versionNumber: 1,
    title: "Agent", body: "协调模型与工具的任务执行。",
    sources: [{ articleVersionId: "source-1", articleSlug: "1", articleTitle: "工具调用", categorySlug: "ai", categoryName: "人工智能" }],
    relatedPages: [{ slug: "reading", title: "技术阅读" }],
  },
  {
    id: "reading", slug: "reading", versionId: "reading-v1", versionNumber: 1,
    title: "技术阅读", body: "通过阅读组织知识。",
    sources: [{ articleVersionId: "source-2", articleSlug: "2", articleTitle: "阅读方法", categorySlug: "reading", categoryName: "阅读" }],
    relatedPages: [],
  },
];

describe("Wiki graph selection and search", () => {
  beforeEach(() => {
    vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it("returns to the overview with Escape after focus has left the graph", () => {
    render(createElement(WikiGraph, { pages }));
    fireEvent.click(screen.getByRole("button", { name: "选中主题：Agent" }));
    expect(screen.getByRole("complementary", { name: "Agent主题详情" })).toBeTruthy();

    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(screen.getByRole("complementary", { name: "图谱概览" })).toBeTruthy();
  });

  it("selects and reveals a matching topic when a search result is activated", () => {
    render(createElement(WikiGraph, { pages }));
    fireEvent.change(screen.getByRole("searchbox", { name: "搜索主题" }), { target: { value: "Agent" } });
    fireEvent.click(screen.getByRole("button", { name: "Agent 人工智能" }));

    expect(screen.getByRole("complementary", { name: "Agent主题详情" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "选中主题：Agent" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("clears topic selection and category highlighting when position is reset", () => {
    render(createElement(WikiGraph, { pages }));
    fireEvent.click(screen.getByRole("button", { name: /人工智能/ }));
    fireEvent.click(screen.getByRole("button", { name: "选中主题：Agent" }));
    fireEvent.click(screen.getByRole("button", { name: "重置位置" }));

    expect(screen.getByRole("complementary", { name: "图谱概览" })).toBeTruthy();
    expect(screen.getByRole("button", { name: /人工智能/ }).getAttribute("aria-pressed")).toBe("false");
  });

  it("shows the selected-topic panel for a preview of the selection state", () => {
    render(createElement(WikiGraph, { pages, initialSelectedSlug: "agent" }));

    expect(screen.getByRole("complementary", { name: "Agent主题详情" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "选中主题：Agent" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("shows a readable topic tooltip while its node is hovered", () => {
    render(createElement(WikiGraph, { pages }));
    fireEvent.mouseEnter(screen.getByRole("button", { name: "选中主题：Agent" }));

    expect(screen.getByRole("tooltip").textContent).toContain("协调模型与工具的任务执行。");
  });
});
