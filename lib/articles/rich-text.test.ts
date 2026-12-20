import { describe, expect, it } from "vitest";
import {
  RichTextValidationError,
  projectRichText,
  validateRichTextDocument,
} from "./rich-text";

describe("rich text domain seam", () => {
  it("normalizes legacy codeBlock text nodes in quotes before validation without mutating the input", () => {
    const legacy = { version: 1, blocks: [{ type: "blockquote", content: [
      { type: "codeBlock", attrs: { language: "c#" }, content: [{ type: "text", text: "var " }, { type: "text", text: "ready = true;" }] },
    ] }] };
    expect(validateRichTextDocument(legacy)).toEqual({ version: 1, blocks: [{ type: "blockquote", content: [{ type: "codeBlock", language: "c#", code: "var ready = true;" }] }] });
    expect(legacy.blocks[0].content[0]).toHaveProperty("content");
    expect(() => validateRichTextDocument({ version: 1, blocks: [{ type: "codeBlock", content: [{ type: "image" }] }] })).toThrow("旧代码块文本节点无效");
  });

  it("validates table cells and includes header and body text in the search projection", () => {
    const document = validateRichTextDocument({ version: 1, blocks: [
      { type: "heading", level: 4, content: [{ type: "text", text: "详情" }] },
      { type: "table", alignments: ["left", "right"], headers: [[{ type: "text", text: "名称" }], [{ type: "text", text: "链接" }]], rows: [
        [[{ type: "text", text: "A|B", marks: ["strike"] }], [{ type: "text", text: "HTTP", marks: [{ type: "link", href: "http://example.test" }] }]],
      ] },
      { type: "horizontalRule" },
    ] });
    expect(projectRichText(document).text).toBe("详情 名称 链接 A|B HTTP");
  });

  it.each([
    { type: "table", alignments: [], headers: [], rows: [] },
    { type: "table", alignments: ["justify"], headers: [[]], rows: [] },
    { type: "table", alignments: [null], headers: [[]], rows: [[[], []]] },
    { type: "table", alignments: [null], headers: [[{ type: "text", text: "bad", marks: [{ type: "link", href: "javascript:alert(1)" }] }]], rows: [] },
  ])("rejects malformed or unsafe table structures", (table) => {
    expect(() => validateRichTextDocument({ version: 1, blocks: [table] })).toThrow(RichTextValidationError);
  });

  it("validates the controlled document and derives one plain text projection", () => {
    const managedKey = `${"a".repeat(8)}-${"b".repeat(4)}-${"4"}${"c".repeat(3)}-${"8"}${"d".repeat(3)}-${"e".repeat(12)}.png`;
    const document = validateRichTextDocument({
      version: 1,
      blocks: [
        { type: "heading", level: 2, content: [{ type: "text", text: "标题", marks: ["bold"] }] },
        { type: "paragraph", content: [
          { type: "text", text: "正文 " },
          { type: "text", text: "链接", marks: [{ type: "link", href: "https://example.test/docs" }] },
        ] },
        { type: "bulletList", items: [{ content: [{ type: "text", text: "项目" }] }] },
        { type: "image", source: { kind: "managed", key: managedKey }, alt: "架构图", caption: "说明" },
      ],
    });

    expect(projectRichText(document)).toEqual({
      text: "标题 正文 链接 项目 架构图 说明",
      summary: "正文 链接",
      readMinutes: 1,
      managedImageKeys: [managedKey],
    });
  });

  it.each([
    { version: 1, blocks: [{ type: "paragraph", content: [{ type: "text", text: "<script>alert(1)</script>" }] }] },
    { version: 1, blocks: [{ type: "paragraph", content: [{ type: "text", text: "危险链接", marks: [{ type: "link", href: "javascript:alert(1)" }] }] }] },
    { version: 1, blocks: [{ type: "html", value: "<img src=x>" }] },
    { version: 1, blocks: [{ type: "image", source: { kind: "external", url: "http://example.test/a.png" }, alt: "图" }] },
    { version: 1, blocks: [{ type: "image", source: { kind: "external", url: "https://example.test/a.png" }, alt: "图" }] },
  ])("rejects unsafe rich text input", (input) => {
    expect(() => validateRichTextDocument(input)).toThrow(RichTextValidationError);
  });

  it("keeps previously saved external images readable for migration", () => {
    const legacy = validateRichTextDocument({
      version: 1,
      blocks: [{ type: "image", source: { kind: "external", url: "https://example.test/legacy.png" }, alt: "旧图片" }],
    }, { allowLegacyExternalImages: true });

    expect(legacy.blocks[0]).toMatchObject({ type: "image", source: { kind: "external", url: "https://example.test/legacy.png" } });
  });

  it("does not treat arbitrary object values as a document", () => {
    expect(() => validateRichTextDocument(null)).toThrow(RichTextValidationError);
    expect(() => validateRichTextDocument({ version: 2, blocks: [] })).toThrow(RichTextValidationError);
  });

  it("preserves ordinary comparison and code text without treating it as HTML", () => {
    const document = validateRichTextDocument({ version: 1, blocks: [
      { type: "paragraph", content: [{ type: "text", text: "x > 3 and < 5" }] },
      { type: "codeBlock", code: "if (left < right) return 1; <script>shown as code</script>" },
    ] });
    expect(projectRichText(document).text).toBe("x > 3 and < 5 if (left < right) return 1; <script>shown as code</script>");
  });

  it("allows markup-looking text when it is explicitly marked as inline code", () => {
    const document = validateRichTextDocument({ version: 1, blocks: [
      { type: "paragraph", content: [{ type: "text", text: "<ThemeProvider value={preferences.theme}>", marks: ["code"] }] },
    ] });
    expect(projectRichText(document).text).toBe("<ThemeProvider value={preferences.theme}>");
  });
});
