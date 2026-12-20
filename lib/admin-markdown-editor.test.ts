// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AdminMarkdownEditor } from "@/components/admin-markdown-editor";

const toastState = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), warning: vi.fn() }));
vi.mock("@/components/toast", () => ({ toast: toastState }));

const categories = [{ slug: "engineering", name: "工程实践" }];
const tags: Array<{ slug: string; name: string }> = [];

describe("文章 Markdown 编辑器", () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.clearAllMocks(); });

  it("reopens exact source Markdown and copies unsaved edits with same-origin image URLs", async () => {
    const initialSource = "## 原文\r\n\r\n| A | B |\r\n| --- | --- |";
    const clipboard = { writeText: vi.fn().mockResolvedValue(undefined) };
    vi.stubGlobal("navigator", { clipboard });
    vi.stubGlobal("fetch", vi.fn());
    const content = { version: 1 as const, blocks: [{ type: "paragraph" as const, content: [{ type: "text" as const, text: "正文" }] }] };
    render(createElement(AdminMarkdownEditor, {
      categories, tags,
      initialArticle: { id: "1", title: "文章", summary: "摘要", category: "engineering", tags: [], publishedAt: "2026-12-18", content, sourceMdx: initialSource },
    }));
    const textarea = screen.getByRole("textbox", { name: "Markdown 正文" }) as HTMLTextAreaElement;
    expect(textarea.value).toBe(initialSource.replaceAll("\r\n", "\n"));
    const currentSource = "## 未保存修改\n\n![图片](/api/article-images/diagram.png)\n![外链](https://cdn.example.test/pic.png)";
    fireEvent.change(textarea, { target: { value: currentSource } });
    fireEvent.click(screen.getByRole("button", { name: "复制 Markdown" }));
    await waitFor(() => expect(clipboard.writeText).toHaveBeenCalledWith(
      "## 未保存修改\n\n![图片](http://localhost:3000/api/article-images/diagram.png)\n![外链](https://cdn.example.test/pic.png)",
    ));
  });

  it("reconstructs Markdown for historical articles that have no saved source", () => {
    const content = { version: 1 as const, blocks: [
      { type: "heading" as const, level: 2 as const, content: [{ type: "text" as const, text: "历史标题" }] },
      { type: "paragraph" as const, content: [{ type: "text" as const, text: "历史正文" }] },
    ] };
    render(createElement(AdminMarkdownEditor, {
      categories, tags,
      initialArticle: { id: "2", title: "文章", summary: "摘要", category: "engineering", tags: [], publishedAt: "2026-12-18", content },
    }));
    expect((screen.getByRole("textbox", { name: "Markdown 正文" }) as HTMLTextAreaElement).value).toBe("## 历史标题\n\n历史正文");
  });

  it("shows the level-one heading guidance and blocks publishing on an unclosed code fence", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    render(createElement(AdminMarkdownEditor, { categories, tags }));
    fireEvent.change(screen.getByRole("textbox", { name: "文章标题" }), { target: { value: "测试文章" } });
    const textarea = screen.getByRole("textbox", { name: "Markdown 正文" });
    fireEvent.change(textarea, { target: { value: "# 不建议\n\n```c++\nint main() {}" } });
    expect(screen.getByRole("status").textContent).toContain("正文建议从 ## 开始");
    fireEvent.click(screen.getByRole("button", { name: "发布" }));
    fireEvent.click(screen.getByRole("button", { name: "确定并发布" }));
    await waitFor(() => expect(toastState.error).toHaveBeenCalledWith(expect.stringContaining("第 3 行")));
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
