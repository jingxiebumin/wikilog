// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { createElement } from "react";
import * as markdownParser from "mdast-util-from-markdown";
import { afterEach, describe, expect, it, vi } from "vitest";
import { QaAnswerMarkdown } from "@/components/qa-answer-markdown";

vi.mock("mdast-util-from-markdown", async (importOriginal) => {
  const actual = await importOriginal<typeof import("mdast-util-from-markdown")>();
  return { ...actual, fromMarkdown: vi.fn(actual.fromMarkdown) };
});

const citations = [{ url: "/articles/103" }, { url: "/articles/104?version=current-version" }];
const view = (answer: string, verified = citations) => render(createElement(QaAnswerMarkdown, { answer, citations: verified }));
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe("controlled Q&A answer Markdown", () => {
  it("renders Chinese paragraphs, headings, emphasis, nested lists, quotes and inline code", () => {
    const answer = '# 数据库事务\n\n这是**粗体**、*斜体*与 `SELECT 1`，中文标点和 emoji 🙂。\n\n## 一致性\n\n- 原子性\n- 隔离性\n  - 嵌套项目\n\n3. 第三步\n4. 第四步\n\n> 引用说明\n>\n> 第二段';
    const { container } = view(answer);
    expect(screen.getByRole("heading", { name: "数据库事务", level: 2 })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "一致性", level: 3 })).toBeTruthy();
    expect(container.querySelector("h1")).toBeNull();
    expect(container.querySelector("strong")?.textContent).toBe("粗体");
    expect(container.querySelector("em")?.textContent).toBe("斜体");
    expect(container.querySelector("code")?.textContent).toBe("SELECT 1");
    expect(container.querySelector("ul ul li")?.textContent).toContain("嵌套项目");
    expect(container.querySelector("ol")?.getAttribute("start")).toBe("3");
    expect(container.querySelector("blockquote")?.textContent).toContain("第二段");
    expect(container.textContent).toContain("中文标点和 emoji 🙂。");
  });

  it("renders fenced/indented code as escaped text without using language or fence metadata as attributes", () => {
    const code = '<script>alert("代码示例")</script>\n<img src=x onerror=alert(1)>\nconst component = <Injected />;';
    const { container } = view('```html title="x" style="color:red" onmouseover="alert(1)"\n' + code + '\n```\n\n    中文缩进代码');
    const blocks = container.querySelectorAll("pre code");
    expect(blocks[0].textContent).toBe(code);
    expect(blocks[0].attributes.length).toBe(0);
    expect(blocks[1].textContent).toBe("中文缩进代码");
    expect(container.querySelector("script, img, injected, [style], [onmouseover]")).toBeNull();
  });

  it.each([
    '<script>window.attack = true</script>',
    '<iframe src="https://evil.test"></iframe>',
    '<img src=x onerror="alert(1)">',
    '<svg onload="alert(1)"><a xlink:href="javascript:alert(1)">x</a></svg>',
    '<div style="position:fixed" class="evil" id="evil">HTML</div>',
    '<InjectedComponent value={globalThis.attack = true} />',
    '<a href="javascript:alert(1)" onclick="alert(1)">恶意链接</a>',
    '<!-- comment --><style>body{display:none}</style>',
  ])("never creates executable HTML or unapproved attributes from %s", (source) => {
    const { container } = view(`正常中文。\n\n${source}\n\n结尾文字。`);
    expect(container.querySelector("script, iframe, img, svg, style, injectedcomponent, a, #evil, .evil, [onclick], [onerror], [style]")).toBeNull();
    expect(container.textContent).toContain("正常中文。");
    expect(container.textContent).toContain("结尾文字。");
    for (const element of container.querySelectorAll(".qa-answer-markdown *")) {
      for (const attr of element.attributes) expect(["start", "href"]).toContain(attr.name);
    }
  });

  it.each([
    "javascript:alert%281%29", "JaVaScRiPt:alert%281%29", "jav&#x61;script:alert%281%29",
    "javascript&#58;alert%281%29", "data:text/html;base64,PHNjcmlwdD4=", "vbscript:msgbox%281%29",
    "file:///etc/passwd", "//evil.test/page", "https://evil.test", "/articles/999",
    "%6aavascript:alert%281%29", "/articles/103?redirect=https://evil.test",
  ])("keeps the label but never creates a link for %s", (url) => {
    const { container } = view(`[链接文字](${url})`);
    expect(container.querySelector("a")).toBeNull();
    expect(container.textContent).toContain("链接文字");
  });

  it("only makes verified citation URLs clickable, including reference links; ignores model titles/attributes", () => {
    const { container } = view('[已验证文章](/articles/103 "不使用的标题") 和 [参考][article]，以及 [伪造文章](/articles/999)。\n\n[article]: /articles/104?version=current-version\n\n![图片不加载](https://evil.test/tracking.png)');
    expect(screen.getByRole("link", { name: "已验证文章" }).getAttribute("href")).toBe("/articles/103");
    expect(screen.getByRole("link", { name: "参考" }).getAttribute("href")).toBe("/articles/104?version=current-version");
    expect(screen.getAllByRole("link")).toHaveLength(2);
    expect(container.querySelector("a[title], img")).toBeNull();
    expect(container.textContent).toContain("伪造文章");
    expect(container.textContent).toContain("图片不加载");
  });

  it("rechecks citation URLs even if supplied an unsafe allowlist entry", () => {
    const { container } = view("[危险](javascript:alert%281%29) [外部](https://evil.test)", [{ url: "javascript:alert(1)" }, { url: "https://evil.test" }]);
    expect(container.querySelector("a")).toBeNull();
  });

  it("handles literal HTML entities and incomplete Markdown without unsafe elements", () => {
    const { container } = view('未闭合 **粗体 [链接](javascript:alert(1)\n\n`行内代码\n\n&lt;img src=x onerror=alert(1)&gt;\n\n```js\n<script>中文代码示例</script>');
    expect(container.querySelector("script, img, a")).toBeNull();
    expect(container.textContent).toContain("<img src=x onerror=alert(1)>");
    expect(container.querySelector("pre code")?.textContent).toContain("<script>中文代码示例</script>");
  });

  it("falls back to the complete escaped plain text if parsing throws", () => {
    const logger = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(markdownParser.fromMarkdown).mockImplementationOnce(() => { throw new Error("private parser details"); });
    const source = '**完整回答** <script>alert("中文")</script>';
    const { container } = view(source);
    expect(container.querySelector(".qa-answer-markdown")).toBeNull();
    expect(container.querySelector(".qa-answer")?.textContent).toBe(source);
    expect(container.querySelector("script, strong")).toBeNull();
    expect(logger).not.toHaveBeenCalled();
  });

  it("safely falls back on excessive nesting without truncating the answer", () => {
    const source = "> ".repeat(80) + "保留完整中文回答 <img src=x onerror=alert(1)>";
    const { container } = view(source);
    expect(container.querySelector(".qa-answer-markdown")).toBeNull();
    expect(container.textContent).toBe(source);
    expect(container.querySelector("img")).toBeNull();
  });
});
