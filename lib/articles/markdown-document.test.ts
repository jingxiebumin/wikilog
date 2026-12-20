import { describe, expect, it } from "vitest";
import { articleContentToMarkdown, markdownForClipboard, markdownToRichText } from "./markdown-document";

describe("markdownToRichText", () => {
  it("copies local image destinations with the current origin while preserving external URLs and code examples", () => {
    const source = "![站内](/api/article-images/diagram.png)\n![本地](/images/a.png)\n![外部](https://cdn.example.test/a.png)\n\n`![示例](/api/article-images/example.png)`\n\n```md\n![示例](/api/article-images/example.png)\n```";
    expect(markdownForClipboard(source, "https://blog.example.test")).toBe("![站内](https://blog.example.test/api/article-images/diagram.png)\n![本地](https://blog.example.test/images/a.png)\n![外部](https://cdn.example.test/a.png)\n\n`![示例](/api/article-images/example.png)`\n\n```md\n![示例](/api/article-images/example.png)\n```");
  });

  it("merges consecutive quote lines and separates paragraphs at an empty quote line", () => {
    expect(markdownToRichText("> **第一行**\n> 第二行\n>\n> `code` 和 [链接](http://example.test)").blocks).toEqual([
      { type: "blockquote", content: [
        { type: "paragraph", content: [{ type: "text", text: "第一行", marks: ["bold"] }, { type: "text", text: " 第二行" }] },
        { type: "paragraph", content: [{ type: "text", text: "code", marks: ["code"] }, { type: "text", text: " 和 " }, { type: "text", text: "链接", marks: [{ type: "link", href: "http://example.test" }] }] },
      ] },
    ]);
  });

  it("round trips aligned tables with escaped pipes and inline formatting", () => {
    const markdown = "| **名称** | 左 | 中 | 右 |\n| --- | :--- | :---: | ---: |\n| A\\|B | `x` | ~~旧~~ | [链接](http://example.test) |";
    const document = markdownToRichText(markdown);
    expect(document.blocks[0]).toMatchObject({ type: "table", alignments: [null, "left", "center", "right"], rows: [[[{ type: "text", text: "A|B" }], [{ type: "text", text: "x", marks: ["code"] }], [{ type: "text", text: "旧", marks: ["strike"] }], [{ type: "text", text: "链接", marks: [{ type: "link", href: "http://example.test" }] }]]] });
    expect(articleContentToMarkdown(document)).toBe(markdown);
    expect(markdownToRichText(articleContentToMarkdown(document))).toEqual(document);
  });

  it("pads short table rows and discards cells beyond the header width", () => {
    expect(markdownToRichText("| A | B |\n| --- | --- |\n| short |\n| one | two | extra |").blocks[0]).toMatchObject({
      type: "table", rows: [
        [[{ type: "text", text: "short" }], []],
        [[{ type: "text", text: "one" }], [{ type: "text", text: "two" }]],
      ],
    });
  });

  it.each(["| A | B |\n| --- | invalid |", "| A | B |\n| --- |", "plain\n---", "| | |\n| --- | --- |"])("only recognizes a valid table header and delimiter pair %s", (markdown) => {
    expect(markdownToRichText(markdown).blocks.some((block) => block.type === "table")).toBe(false);
  });

  it("keeps frontmatter separate from horizontal rules and supports fourth-level headings and HTTP links", () => {
    const document = markdownToRichText("---\ntitle: 导入标题\n---\n\n#### 小节\n\n---\n\n[HTTP](http://example.test) ~~删除~~");
    expect(document.blocks.map((block) => block.type)).toEqual(["heading", "horizontalRule", "paragraph"]);
    expect(document.blocks[0]).toMatchObject({ type: "heading", level: 4 });
    expect(articleContentToMarkdown(document)).toBe("#### 小节\n\n---\n\n[HTTP](http://example.test) ~~删除~~");
  });

  it("rejects an unclosed fence with its opening line while allowing incomplete editor previews", () => {
    expect(() => markdownToRichText("## 示例\n\n```c++\nint main() {}" )).toThrow("第 3 行");
    expect(markdownToRichText("```c#\nvar ready = true;", { allowUnclosedCode: true }).blocks[0]).toEqual({ type: "codeBlock", language: "c#", code: "var ready = true;" });
  });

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
