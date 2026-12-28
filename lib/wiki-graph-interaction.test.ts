// @vitest-environment jsdom
import { createElement } from "react";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WikiGraph } from "@/components/wiki-graph";
import { buildWikiGraphModel } from "@/lib/wiki/graph-model";
import { fitWikiGraphModel } from "@/lib/wiki/graph-layout";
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
    expect(screen.queryByRole("button", { name: "Agent 人工智能" })).toBeNull();
  });

  it("locates a search result on Enter even with a different category highlighted", () => {
    render(createElement(WikiGraph, { pages }));
    fireEvent.click(screen.getByRole("button", { name: "阅读 1" }));
    const search = screen.getByRole("searchbox", { name: "搜索主题" });
    fireEvent.change(search, { target: { value: "Agent" } });
    fireEvent.keyDown(search, { key: "Enter" });

    expect(screen.getByRole("complementary", { name: "Agent主题详情" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "选中主题：Agent", pressed: true })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Agent 人工智能" })).toBeNull();
  });

  it.each(["Escape", "blank canvas"])("clears a pending search when returning to the overview via %s", (method) => {
    render(createElement(WikiGraph, { pages, initialSelectedSlug: "agent" }));
    fireEvent.change(screen.getByRole("searchbox", { name: "搜索主题" }), { target: { value: "技术阅读" } });
    expect(screen.getByRole("button", { name: "技术阅读 阅读" })).toBeTruthy();

    if (method === "Escape") fireEvent.keyDown(document.body, { key: "Escape" });
    else fireEvent.click(screen.getByRole("group", { name: "已发布 Wiki 主题知识图谱" }));

    expect(screen.getByRole("complementary", { name: "图谱概览" })).toBeTruthy();
    expect(screen.getByRole<HTMLInputElement>("searchbox", { name: "搜索主题" }).value).toBe("");
    expect(screen.queryByRole("button", { name: "技术阅读 阅读" })).toBeNull();
  });

  it("clears topic selection and category highlighting when position is reset", () => {
    render(createElement(WikiGraph, { pages }));
    fireEvent.click(screen.getByRole("button", { name: /人工智能/ }));
    fireEvent.click(screen.getByRole("button", { name: "选中主题：Agent" }));
    fireEvent.click(screen.getByRole("button", { name: "重置位置" }));

    expect(screen.getByRole("complementary", { name: "图谱概览" })).toBeTruthy();
    expect(screen.getByRole("button", { name: /人工智能/ }).getAttribute("aria-pressed")).toBe("false");
  });

  it("lists only connected topics in the hubs section when fewer than five qualify", () => {
    const isolated = { ...pages[1], slug: "isolated", title: "独立主题" };
    render(createElement(WikiGraph, { pages: [...pages, isolated] }));

    const section = screen.getByRole("heading", { name: "枢纽节点 Top 2" }).closest("section")!;
    expect(within(section).getAllByRole("button").map((button) => button.textContent)).toEqual(["技术阅读1", "Agent1"]);
  });

  it("switches the topic panel when a related topic is selected", () => {
    render(createElement(WikiGraph, { pages, initialSelectedSlug: "agent" }));
    fireEvent.click(screen.getByRole("button", { name: "技术阅读" }));

    expect(screen.getByRole("complementary", { name: "技术阅读主题详情" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "选中主题：技术阅读", pressed: true })).toBeTruthy();
  });

  it("opens articles on demand and starts each topic with its article list collapsed", () => {
    render(createElement(WikiGraph, { pages, initialSelectedSlug: "agent" }));

    const disclosure = screen.getByText("关联文章 1");
    const articles = disclosure.closest("details");
    expect(articles?.open).toBe(false);

    fireEvent.click(disclosure);
    expect(articles?.open).toBe(true);
    const article = screen.getByRole("link", { name: "工具调用" });
    expect(article.getAttribute("href")).toBe("/articles/1");
    expect(article.getAttribute("target")).toBe("_blank");

    fireEvent.click(disclosure);
    expect(articles?.open).toBe(false);
    fireEvent.click(disclosure);
    fireEvent.click(screen.getByRole("button", { name: "技术阅读" }));
    expect(screen.getByText("关联文章 1").closest("details")?.open).toBe(false);
  });

  it("shows the selected-topic panel for a preview of the selection state", () => {
    render(createElement(WikiGraph, { pages, initialSelectedSlug: "agent" }));

    expect(screen.getByRole("complementary", { name: "Agent主题详情" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "选中主题：Agent" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("renders the server-provided first-view paths before viewport measurement", () => {
    const initialGraph = fitWikiGraphModel(buildWikiGraphModel(pages), 1000, 600);
    render(createElement(WikiGraph, { pages, initialGraph }));

    const renderedPaths = document.querySelectorAll('svg[class*="edges"] path');
    expect(renderedPaths).toHaveLength(initialGraph.edges.length);
    expect([...renderedPaths].map((path) => path.getAttribute("d"))).toEqual(initialGraph.edges.map(({ path }) => path));
  });

});
