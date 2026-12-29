import { describe, expect, it } from "vitest";
import type { RichTextDocument } from "@/lib/articles/rich-text";
import { getArticleCoverPath, getArticleSummaryLine, getArticleThumbnailPath, getTaxonomyDisplayNames, rankTagsByArticleCount } from "@/lib/public-presentation";

describe("public article presentation", () => {
  it("keeps a summary on one line and truncates long text", () => {
    expect(getArticleSummaryLine("第一段\n第二段", 20)).toBe("第一段 第二段");
    expect(getArticleSummaryLine("abcdefghijklmnopqrstuvwxyz", 10)).toBe("abcdefghi…");
  });

  it("uses the saved cover image for the public article row", () => {
    expect(getArticleCoverPath("database")).toBe("/covers/database.svg");
  });

  it("prefers an explicitly selected cover over the first image in the article body", () => {
    expect(getArticleThumbnailPath({
      cover: "database",
      body: [{ type: "image", src: "/photo.png", alt: "正文图片" }],
    })).toBe("/covers/database.svg");
  });

  it("uses the first image in legacy article blocks when the default cover is selected", () => {
    expect(getArticleThumbnailPath({
      cover: "content",
      body: [
        { type: "paragraph", text: "正文开头" },
        { type: "image", src: "https://example.test/first.png", alt: "首图" },
        { type: "image", src: "/api/article-images/second.png", alt: "后图" },
      ],
    })).toBe("https://example.test/first.png");
  });

  it("uses the first ordered rich-text image, including images nested in blockquotes", () => {
    const body = {
      version: 1,
      blocks: [
        { type: "paragraph", content: [{ type: "text", text: "正文开头" }] },
        {
          type: "blockquote",
          content: [{
            type: "image",
            source: { kind: "managed", key: "123e4567-e89b-42d3-a456-426614174000.png" },
            alt: "托管首图",
          }],
        },
        { type: "image", source: { kind: "external", url: "https://example.test/second.png" }, alt: "后图" },
      ],
    } satisfies RichTextDocument;

    expect(getArticleThumbnailPath({ cover: "content", body })).toBe("/api/article-images/" + encodeURIComponent("123e4567-e89b-42d3-a456-426614174000.png"));
  });

  it("returns no thumbnail for an image-free article using the default cover", () => {
    expect(getArticleThumbnailPath({
      cover: "content",
      body: [{ type: "paragraph", text: "没有图片的导读。" }],
    })).toBeNull();
  });

  it("renders managed taxonomy names while retaining unknown identifiers", () => {
    expect(getTaxonomyDisplayNames(["db", "legacy"], [{ slug: "db", name: "数据库" }])).toBe("数据库、legacy");
  });

  it("ranks tags by number of articles, breaks ties by name, and omits unused tags", () => {
    const tags = [
      { slug: "unused", name: "CSS" },
      { slug: "vue", name: "Vue.js" },
      { slug: "redis", name: "Redis" },
      { slug: "git", name: "Git" },
    ];
    const articles = [{ tags: ["vue", "redis", "redis"] }, { tags: ["vue", "git"] }];

    expect(rankTagsByArticleCount(tags, articles)).toEqual([
      { slug: "vue", name: "Vue.js", count: 2 },
      { slug: "git", name: "Git", count: 1 },
      { slug: "redis", name: "Redis", count: 1 },
    ]);
  });
});
