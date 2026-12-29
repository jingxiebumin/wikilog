// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, expect, it } from "vitest";
import { ArticleCard } from "@/components/article-card";
import type { Article, ArticleCategory } from "@/lib/content";

afterEach(cleanup);

const article: Article = {
  slug: "example-article",
  title: "示例文章",
  summary: "文章摘要",
  publishedAt: "2026-10-29",
  status: "published",
  category: "",
  tags: [],
  readMinutes: 1,
  cover: "content",
  body: [],
};

const categories: Array<[string, ArticleCategory]> = [
  ["ai", { name: "人工智能", tone: "green" }],
  ["artificial-intelligence", { name: "人工智能", tone: "blue" }],
  ["frontend", { name: "前端", tone: "coral" }],
  ["backend", { name: "后端", tone: "green" }],
  ["reading", { name: "阅读", tone: "blue" }],
];

it.each(categories)("文章卡片显示 %s 主分类的名称和颜色", (slug, category) => {
  const view = render(createElement(ArticleCard, { article: { ...article, category: slug }, category }));

  expect(view.getByText(category.name).classList.contains(`tone-${category.tone}`)).toBe(true);
  expect(view.queryByText("未分类")).toBeNull();
});

it("没有主分类时，文章卡片显示未分类", () => {
  const view = render(createElement(ArticleCard, { article, category: null }));

  expect(view.getByText("未分类").classList.contains("tone-blue")).toBe(true);
});
