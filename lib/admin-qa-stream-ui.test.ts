// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AdminQa } from "@/components/admin-qa";
import type { QaThinkingMode } from "@/lib/qa/service";

const navigation = vi.hoisted(() => ({ search: "" }));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(navigation.search) }));
vi.mock("@/components/toast", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
const session = { id: "session-1", title: "已有会话", thinkingMode: "disabled" as QaThinkingMode, createdAt: "2026-12-01", updatedAt: "2026-12-01" };
const props = { enabled: true, models: ["deepseek-chat"], canSelectModel: false, initialSessions: [session], initialMessages: [] };
const done = { type: "done", messageId: "message-1", sessionId: "session-1", status: "succeeded", answer: "最终校验的回答", citations: [{ articleVersionId: "version-1", slug: "article", title: "来源文章标题", url: "/articles/103", quote: "原文" }], inputTokens: 2, outputTokens: 3 };

function transport() {
  let controller: ReadableStreamDefaultController<Uint8Array>;
  const cancelled = vi.fn();
  const body = new ReadableStream<Uint8Array>({ start(value) { controller = value; }, cancel: cancelled });
  const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(new Response(body, { headers: { "content-type": "text/event-stream" } }));
  vi.stubGlobal("fetch", fetchMock);
  const send = async (event: Record<string, unknown>) => {
    await act(async () => { controller.enqueue(new TextEncoder().encode(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`)); });
  };
  return { fetchMock, send, cancelled, close: async () => { await act(async () => controller.close()); } };
}
function submit(question = "事务有什么作用？") {
  fireEvent.change(screen.getByRole("textbox", { name: "问题" }), { target: { value: question } });
  fireEvent.click(screen.getByRole("button", { name: "提问" }));
}
async function start(send: ReturnType<typeof transport>["send"]) {
  await send({ type: "start", sessionId: "session-1", messageId: "message-1" });
}
afterEach(() => { cleanup(); navigation.search = ""; vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers(); });

describe("管理员问答 SSE 页面", () => {
  it.each([
    ["missing_reference", "请补充所指文章或主题。"],
    ["scoped_source_unavailable", "当前范围来源不可用，请切换为主题问答。"],
    ["no_retrieval_results", "未检索到相关已发布文章，请补充更明确的主题。"],
    ["insufficient_evidence", "模型判断现有文章证据不足，请换个问法或补充主题。"],
    ["invalid_citation", "引用校验未通过，请重新提问。"],
  ] as const)("shows the same safe reason for live and reloaded %s refusals", async (refusalReason, text) => {
    const { send } = transport();
    const first = render(createElement(AdminQa, props));
    submit(); await start(send);
    await send({ ...done, status: "refused", refusalReason, answer: "保存的拒答提示", citations: [] });
    expect(await screen.findByText(`拒答原因：${text}`)).toBeTruthy();
    first.unmount();
    render(createElement(AdminQa, { ...props, initialMessages: [{ id: "message-1", question: "事务有什么作用？", status: "refused", refusalReason,
      answer: "保存的拒答提示", citations: [], modelId: "deepseek-chat", inputTokens: 2, outputTokens: 3, createdAt: "2026-12-08" }] }));
    expect(screen.getByText(`拒答原因：${text}`)).toBeTruthy();
    expect(screen.getByText("保存的拒答提示")).toBeTruthy();
  });

  it("shows legacy refusals without guessing their reason", () => {
    render(createElement(AdminQa, { ...props, initialMessages: [{ id: "legacy", question: "旧问题", status: "refused", answer: "旧拒答原文", citations: [],
      modelId: null, inputTokens: null, outputTokens: null, createdAt: "2026-12-01", refusalReason: null }] }));
    expect(screen.getByText("拒答")).toBeTruthy();
    expect(screen.getByText("旧拒答原文")).toBeTruthy();
    expect(screen.queryByText(/拒答原因：/)).toBeNull();
  });
  it("文章预填问题只保留在新会话草稿中，旧会话使用各自的输入", async () => {
    const question = "请基于《Redis 入门》的原文回答：";
    navigation.search = new URLSearchParams({ question }).toString();
    const secondSession = { ...session, id: "session-2", title: "另一会话" };
    const fetchMock = vi.fn(async (url: RequestInfo | URL) => Response.json({
      session: { ...(String(url).endsWith("session-2") ? secondSession : session), messages: [] },
    }));
    vi.stubGlobal("fetch", fetchMock);
    render(createElement(AdminQa, { ...props, initialSessions: [session, secondSession] }));
    const textarea = screen.getByRole("textbox", { name: "问题" }) as HTMLTextAreaElement;
    expect(textarea.value).toBe(question);

    fireEvent.click(screen.getByRole("button", { name: /已有会话/ }));
    await screen.findByRole("heading", { name: "已有会话" });
    expect(textarea.value).toBe("");
    fireEvent.change(textarea, { target: { value: "旧会话自己的问题" } });

    fireEvent.click(screen.getByRole("button", { name: /另一会话/ }));
    await screen.findByRole("heading", { name: "另一会话" });
    expect(textarea.value).toBe("");

    fireEvent.click(screen.getByRole("button", { name: "新建" }));
    expect(textarea.value).toBe(question);
    fireEvent.click(screen.getByRole("button", { name: /已有会话/ }));
    await screen.findByRole("heading", { name: "已有会话" });
    expect(textarea.value).toBe("旧会话自己的问题");
  });

  it("在新会话中预填文章问题，避免发送到上次会话", async () => {
    const question = "请基于《Redis 入门》的原文回答：";
    navigation.search = new URLSearchParams({ question }).toString();
    const { fetchMock, send } = transport();
    render(createElement(AdminQa, { ...props, defaultThinkingMode: "enabled" }));
    expect((screen.getByRole("textbox", { name: "问题" }) as HTMLTextAreaElement).value).toBe(question);
    expect(screen.getByRole("heading", { name: "新问答" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "删除会话" })).toBeNull();
    expect((screen.getByRole("checkbox", { name: "深度思考" }) as HTMLInputElement).checked).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "提问" }));
    expect(fetchMock.mock.calls[0][0]).toBe("/api/admin/qa/sessions");
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toMatchObject({ question, thinkingMode: "enabled" });
    await start(send);
    await send(done);
    expect((screen.getByRole("textbox", { name: "问题" }) as HTMLTextAreaElement).value).toBe("");
    fireEvent.click(screen.getByRole("button", { name: "新建" }));
    expect((screen.getByRole("textbox", { name: "问题" }) as HTMLTextAreaElement).value).toBe("");
  });

  it("uses Unicode code points for input trimming and counter, including emoji at the configured boundary", () => {
    render(createElement(AdminQa, { ...props, questionMaxChars: 3 }));
    const textarea = screen.getByRole("textbox", { name: "问题" }) as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: "🙂😀🚀" } });
    expect(textarea.value).toBe("🙂😀🚀");
    expect(screen.getByText("3 / 3")).toBeTruthy();
    fireEvent.change(textarea, { target: { value: "🙂😀🚀A" } });
    expect(textarea.value).toBe("🙂😀🚀");
    expect(screen.getByText("3 / 3")).toBeTruthy();
    fireEvent.change(textarea, { target: { value: "中文🙂" } });
    expect(textarea.value).toBe("中文🙂");
    expect(screen.getByText("3 / 3")).toBeTruthy();
  });

  it("selects and submits the saved default model even when it is not first in the allowlist", async () => {
    const { fetchMock, send } = transport();
    render(createElement(AdminQa, { ...props, models: ["deepseek-chat", "deepseek-reasoner"], defaultModelId: "deepseek-reasoner", canSelectModel: true }));
    expect((screen.getByRole("combobox", { name: "模型" }) as HTMLSelectElement).value).toBe("deepseek-reasoner");
    submit();
    await start(send);
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toMatchObject({ modelId: "deepseek-reasoner", thinkingMode: "disabled" });
    await send(done);
  });
  it("keeps incomplete streamed Markdown as text and only renders controlled Markdown after done", async () => {
    const { send } = transport();
    const { container } = render(createElement(AdminQa, props));
    submit(); await start(send);
    await send({ type: "delta", content: '**未完成的粗体\n```html\n<img src=x onerror=alert(1)>' });
    await waitFor(() => expect(container.querySelector(".qa-answer")?.textContent).toContain("**"));
    expect(container.querySelector(".qa-answer-markdown, .qa-answer strong, .qa-answer img, .qa-answer pre")).toBeNull();
    await send({ ...done, answer: '# 中文回答\n\n最终**加粗文字**，参见 [伪造来源](/articles/999)。\n\n```html\n<script>仅为代码</script>\n```' });
    expect(await screen.findByRole("heading", { name: "中文回答", level: 2 })).toBeTruthy();
    expect(container.querySelector(".qa-answer strong")?.textContent).toBe("加粗文字");
    expect(container.querySelector(".qa-answer pre code")?.textContent).toBe("<script>仅为代码</script>");
    expect(container.querySelector("script, img")).toBeNull();
    expect(screen.queryByRole("link", { name: "伪造来源" })).toBeNull();
    expect(screen.getByRole("link", { name: "来源文章标题" }).getAttribute("href")).toBe("/articles/103");
  });

  it("shows queued/thinking/generating states, types safe deltas, replaces them on done and preserves citations", async () => {
    const { send, fetchMock } = transport();
    const { container } = render(createElement(AdminQa, props));
    const scroller = container.querySelector(".qa-messages") as HTMLDivElement;
    Object.defineProperty(scroller, "scrollHeight", { configurable: true, value: 600 });
    submit();
    expect(screen.getByText("排队中…")).toBeTruthy();
    await start(send);
    await send({ type: "reasoning", state: "started", reasoning_content: "不允许展示的推理" });
    expect(screen.getByText("正在思考…")).toBeTruthy();
    await send({ type: "delta", content: "这是一段安全的回答增量，应该逐步显示而不是一次性出现。" });
    expect(screen.getByText("正在生成…")).toBeTruthy();
    // One timer tick must show a prefix rather than the full network packet.
    await waitFor(() => expect(container.querySelector(".qa-answer")?.textContent?.length).toBeGreaterThan(0));
    const prefix = container.querySelector(".qa-answer")!.textContent!;
    expect(prefix.length).toBeLessThan("这是一段安全的回答增量，应该逐步显示而不是一次性出现。".length);
    await waitFor(() => expect(scroller.scrollTop).toBe(600));
    await send(done);
    expect(await screen.findByText("最终校验的回答")).toBeTruthy();
    expect(screen.getByText("成功")).toBeTruthy();
    expect(screen.getByRole("link", { name: "来源文章标题" }).getAttribute("href")).toBe("/articles/103");
    expect(container.textContent).not.toContain("不允许展示的推理");
    expect(container.textContent).not.toContain('"answer"');
    expect(screen.queryByRole("button", { name: "取消生成" })).toBeNull();
    expect(fetchMock).toHaveBeenCalledWith("/api/admin/qa/sessions/session-1/messages", expect.objectContaining({
      headers: expect.objectContaining({ Accept: "text/event-stream" }), signal: expect.any(AbortSignal),
    }));
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toMatchObject({ question: "事务有什么作用？", thinkingMode: "disabled" });
  });

  it.each(["MODEL_UNAVAILABLE", "TIMEOUT", "finish-reason-length"])("maps %s to safe Chinese and discards provisional answer", async (code) => {
    const { send } = transport();
    const { container } = render(createElement(AdminQa, props));
    submit(); await start(send);
    await send({ type: "delta", content: "临时回答" });
    await waitFor(() => expect(container.querySelector(".qa-answer")).not.toBeNull());
    await send({ type: "error", code, message: "API_KEY=secret internal trace reasoning_content" });
    const expected = code === "TIMEOUT" ? "请求超时，请主动重试。" : code === "finish-reason-length" ? "回答未能完整生成，请主动重试。" : "问答暂时无法完成，请稍后重试。";
    expect(await screen.findByText(expected)).toBeTruthy();
    expect(container.querySelector(".qa-answer")).toBeNull();
    expect(container.textContent).not.toContain("secret");
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 40)); });
    expect(container.querySelector(".qa-answer")).toBeNull();
  });

  it("aborts the request, cancels the reader and clears provisional content", async () => {
    const { send, fetchMock, cancelled } = transport();
    const { container } = render(createElement(AdminQa, props));
    submit(); await start(send);
    await send({ type: "delta", content: "未完成的回答" });
    fireEvent.click(screen.getByRole("button", { name: "取消生成" }));
    expect(await screen.findByText("已取消生成，可重新提问。")).toBeTruthy();
    expect(fetchMock.mock.calls[0][1]?.signal?.aborted).toBe(true);
    expect(cancelled).toHaveBeenCalled();
    expect(container.querySelector(".qa-answer")).toBeNull();
  });

  it("handles server cancelled and refused terminal events", async () => {
    const { send } = transport();
    const view = render(createElement(AdminQa, props));
    submit(); await start(send);
    await send({ type: "cancelled", sessionId: "session-1", messageId: "message-1" });
    expect(await screen.findByText("已取消生成，可重新提问。")).toBeTruthy();
    view.unmount();
    const next = transport();
    render(createElement(AdminQa, props));
    submit(); await start(next.send);
    await next.send({ ...done, status: "refused", refusalReason: "insufficient_evidence", answer: "现有已发布文章证据不足，无法回答。", citations: [] });
    expect(await screen.findByText("拒答原因：模型判断现有文章证据不足，请换个问法或补充主题。")).toBeTruthy();
    expect(screen.getByText("现有已发布文章证据不足，无法回答。")).toBeTruthy();
    expect(screen.queryByRole("list", { name: "引用文章" })).toBeNull();
  });

  it("rejects repeated submit events and blocks navigation/deletion during generation", async () => {
    const { send, fetchMock } = transport();
    render(createElement(AdminQa, props));
    const textarea = screen.getByRole("textbox", { name: "问题" }) as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: "重复问题" } });
    act(() => { fireEvent.submit(textarea.form!); fireEvent.submit(textarea.form!); });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect((screen.getByRole("button", { name: "删除会话" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("checkbox", { name: "深度思考" }) as HTMLInputElement).disabled).toBe(true);
    await start(send); await send(done);
    await waitFor(() => expect((screen.getByRole("checkbox", { name: "深度思考" }) as HTMLInputElement).disabled).toBe(false));
  });

  it("treats EOF without a terminal event as failure and aborts on unmount", async () => {
    const first = transport();
    const view = render(createElement(AdminQa, props));
    submit(); await start(first.send); await first.send({ type: "delta", content: "不完整" });
    await first.close();
    expect(await screen.findByText("连接已中断，回答未完成，请主动重试。")).toBeTruthy();
    view.unmount();
    const second = transport();
    const nextView = render(createElement(AdminQa, props));
    submit(); await start(second.send);
    await act(async () => nextView.unmount());
    expect(second.fetchMock.mock.calls[0][1]?.signal?.aborted).toBe(true);
  });
});

describe("管理员问答思考模式持久化", () => {
  it("saves an existing session switch immediately and reloads it after a refresh", async () => {
    let savedMode: QaThinkingMode = "disabled";
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === "PATCH") savedMode = JSON.parse(String(init.body)).thinkingMode;
      return Response.json(init?.method === "PATCH" ? { thinkingMode: savedMode } : { session: { ...session, thinkingMode: savedMode, messages: [] } });
    });
    vi.stubGlobal("fetch", fetchMock);
    const first = render(createElement(AdminQa, props));
    expect((screen.getByRole("checkbox", { name: "深度思考" }) as HTMLInputElement).checked).toBe(false);
    fireEvent.click(screen.getByRole("checkbox", { name: "深度思考" }));
    await waitFor(() => expect((screen.getByRole("checkbox", { name: "深度思考" }) as HTMLInputElement).checked).toBe(true));
    expect(fetchMock).toHaveBeenCalledWith("/api/admin/qa/sessions/session-1", expect.objectContaining({ method: "PATCH", body: JSON.stringify({ thinkingMode: "enabled" }) }));
    first.unmount();
    // Model the next server-rendered page reading the persisted session row.
    render(createElement(AdminQa, { ...props, initialSessions: [{ ...session, thinkingMode: savedMode }] }));
    expect((screen.getByRole("checkbox", { name: "深度思考" }) as HTMLInputElement).checked).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: /已有会话/ }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/admin/qa/sessions/session-1", expect.anything()));
    expect((screen.getByRole("checkbox", { name: "深度思考" }) as HTMLInputElement).checked).toBe(true);
  });

  it("sends the saved thinking mode on subsequent questions", async () => {
    const stream = transport();
    stream.fetchMock.mockImplementation(async (_url, init) => init?.method === "PATCH" ? Response.json({ thinkingMode: "enabled" })
      : new Response(new ReadableStream<Uint8Array>({ start(controller) {
        controller.enqueue(new TextEncoder().encode(`event: start\ndata: ${JSON.stringify({ type: "start", sessionId: "session-1", messageId: "message-1" })}\n\nevent: done\ndata: ${JSON.stringify(done)}\n\n`)); controller.close();
      } }), { headers: { "content-type": "text/event-stream" } }));
    render(createElement(AdminQa, props));
    fireEvent.click(screen.getByRole("checkbox", { name: "深度思考" }));
    await waitFor(() => expect((screen.getByRole("checkbox", { name: "深度思考" }) as HTMLInputElement).disabled).toBe(false));
    submit();
    expect(await screen.findByText("成功")).toBeTruthy();
    expect(JSON.parse(String(stream.fetchMock.mock.calls.find(([, init]) => init?.method === "POST")?.[1]?.body))).toMatchObject({ thinkingMode: "enabled" });
  });

  it("uses system defaults for new sessions and session-specific values for existing sessions", async () => {
    const { send, fetchMock } = transport();
    render(createElement(AdminQa, { ...props, defaultThinkingMode: "enabled" }));
    expect((screen.getByRole("checkbox", { name: "深度思考" }) as HTMLInputElement).checked).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "新建" }));
    expect((screen.getByRole("checkbox", { name: "深度思考" }) as HTMLInputElement).checked).toBe(true);
    submit();
    expect(fetchMock.mock.calls[0][0]).toBe("/api/admin/qa/sessions");
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body)).thinkingMode).toBe("enabled");
    await start(send); await send(done);
  });

  it("does not accept a failed save as the current session setting", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("internal details", { status: 500 })));
    render(createElement(AdminQa, props));
    fireEvent.click(screen.getByRole("checkbox", { name: "深度思考" }));
    await waitFor(() => expect((screen.getByRole("checkbox", { name: "深度思考" }) as HTMLInputElement).disabled).toBe(false));
    expect((screen.getByRole("checkbox", { name: "深度思考" }) as HTMLInputElement).checked).toBe(false);
  });
});
