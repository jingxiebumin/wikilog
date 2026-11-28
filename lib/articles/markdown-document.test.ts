import { describe, expect, it } from "vitest";
import { articleContentToMarkdown, markdownToRichText } from "./markdown-document";

describe("markdownToRichText", () => {
  it("converts supported Markdown blocks and inline marks into the publish document", () => {
    expect(markdownToRichText([
      "## 标题",
      "",
      "**重点** 与 *斜体*、~~删除~~、`代码` 和 [链接](https://example.test/docs)",
      "",
      "- 第一项",
      "- 第二项",
      "",
      "> 引用文本",
      "",
      "```ts",
      "const answer = 42;",
      "```",
      "",
      "![图片](https://example.test/image.png)",
    ].join("\n")).blocks).toEqual([
      { type: "heading", level: 2, content: [{ type: "text", text: "标题" }] },
      { type: "paragraph", content: [
        { type: "text", text: "重点", marks: ["bold"] },
        { type: "text", text: " 与 " },
        { type: "text", text: "斜体", marks: ["italic"] },
        { type: "text", text: "、" },
        { type: "text", text: "删除", marks: ["strike"] },
        { type: "text", text: "、" },
        { type: "text", text: "代码", marks: ["code"] },
        { type: "text", text: " 和 " },
        { type: "text", text: "链接", marks: [{ type: "link", href: "https://example.test/docs" }] },
      ] },
      { type: "bulletList", items: [{ content: [{ type: "text", text: "第一项" }] }, { content: [{ type: "text", text: "第二项" }] }] },
      { type: "blockquote", content: [{ type: "paragraph", content: [{ type: "text", text: "引用文本" }] }] },
      { type: "codeBlock", language: "ts", code: "const answer = 42;" },
      { type: "image", source: { kind: "external", url: "https://example.test/image.png" }, alt: "图片" },
    ]);
  });

  it("preserves unsupported link schemes as plain text instead of making them clickable", () => {
    expect(markdownToRichText("[危险链接](javascript:alert(1))").blocks).toEqual([
      { type: "paragraph", content: [{ type: "text", text: "[危险链接](javascript:alert(1))" }] },
    ]);
  });

  it("round trips formatted text, lists, code, and managed images for editing", () => {
    const key = "123e4567-e89b-42d3-a456-426614174000.png";
    const original = {
      version: 1 as const,
      blocks: [
        { type: "heading" as const, level: 2 as const, content: [{ type: "text" as const, text: "Existing title" }] },
        { type: "paragraph" as const, content: [{ type: "text" as const, text: "Important", marks: ["bold" as const] }, { type: "text" as const, text: " and ", marks: undefined }, { type: "text" as const, text: "a link", marks: [{ type: "link" as const, href: "https://example.test/docs" }] }] },
        { type: "orderedList" as const, items: [{ content: [{ type: "text" as const, text: "First" }] }, { content: [{ type: "text" as const, text: "Second" }] }] },
        { type: "codeBlock" as const, language: "ts", code: "const ready = true;" },
        { type: "image" as const, source: { kind: "managed" as const, key }, alt: "Existing image" },
      ],
    };
    const markdown = articleContentToMarkdown(original);
    expect(markdownToRichText(markdown).blocks).toEqual([
      original.blocks[0],
      { type: "paragraph", content: original.blocks[1].content },
      original.blocks[2],
      original.blocks[3],
      original.blocks[4],
    ]);
  });
});
