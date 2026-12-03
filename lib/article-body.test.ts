// @vitest-environment jsdom
import { createElement } from "react";
import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ArticleBody, RichArticleBody, getArticleHeadings } from "@/components/article-body";
import { ArticleToc } from "@/components/article-toc";
import type { ArticleBlock } from "@/lib/content";
import type { RichTextDocument } from "@/lib/articles/rich-text";

describe("文章目录标题模型", () => {
  it("提取旧结构化正文的二级和三级标题并区分重复标题", () => {
    const blocks: ArticleBlock[] = [
      { type: "paragraph", text: "引言" },
      { type: "heading", text: "部署准备", level: 2 },
      { type: "heading", text: "部署准备", level: 3 },
      { type: "heading", text: "部署准备", level: 2 },
    ];

    expect(getArticleHeadings(blocks)).toEqual([
      { id: "部署准备", text: "部署准备", level: 2 },
      { id: "部署准备-2", text: "部署准备", level: 3 },
      { id: "部署准备-3", text: "部署准备", level: 2 },
    ]);
  });

  it("提取富文本标题的纯文本，排除文章页一级标题", () => {
    const document: RichTextDocument = {
      version: 1,
      blocks: [
        { type: "heading", level: 1, content: [{ type: "text", text: "文章主标题" }] },
        { type: "heading", level: 2, content: [{ type: "text", text: "准备" }, { type: "text", text: "工作" }] },
        { type: "heading", level: 3, content: [{ type: "text", text: "检查" }] },
      ],
    };

    expect(getArticleHeadings(document)).toEqual([
      { id: "准备工作", text: "准备工作", level: 2 },
      { id: "检查", text: "检查", level: 3 },
    ]);
  });

  it("让旧正文和富文本正文使用与目录相同的标题 ID", () => {
    const oldBlocks: ArticleBlock[] = [
      { type: "heading", text: "重复标题", level: 2 },
      { type: "heading", text: "重复标题", level: 3 },
    ];
    const richDocument: RichTextDocument = {
      version: 1,
      blocks: [
        { type: "heading", level: 2, content: [{ type: "text", text: "重复标题" }] },
        { type: "heading", level: 3, content: [{ type: "text", text: "重复标题" }] },
      ],
    };

    const oldHeadings = getArticleHeadings(oldBlocks);
    const richHeadings = getArticleHeadings(richDocument);
    const oldView = render(createElement(ArticleBody, { blocks: oldBlocks, headings: oldHeadings }));
    const richView = render(createElement(RichArticleBody, { document: richDocument, headings: richHeadings }));

    expect([...oldView.container.querySelectorAll("h2, h3")].map((heading) => heading.id)).toEqual(oldHeadings.map(({ id }) => id));
    expect([...richView.container.querySelectorAll("h2, h3")].map((heading) => heading.id)).toEqual(richHeadings.map(({ id }) => id));
  });

  it("没有二级或三级标题时返回空目录并隐藏目录导航", () => {
    const document: RichTextDocument = {
      version: 1,
      blocks: [
        { type: "heading", level: 1, content: [{ type: "text", text: "文章主标题" }] },
        { type: "paragraph", content: [{ type: "text", text: "正文" }] },
      ],
    };

    expect(getArticleHeadings(document)).toEqual([]);
    const view = render(createElement(ArticleToc, { headings: [] }));
    expect(view.queryByRole("navigation", { name: "文章目录" })).toBeNull();
  });
});
