import { describe, expect, it } from "vitest";
import { readQaStream } from "./client-stream";

const start = { type: "start", messageId: "message", sessionId: "session" };
const done = { type: "done", messageId: "message", sessionId: "session", status: "succeeded", answer: "最终回答", citations: [], inputTokens: 2, outputTokens: 3 };
function frame(event: Record<string, unknown>) { return `event: ${event.type}\r\ndata: ${JSON.stringify(event)}\r\n\r\n`; }
function response(text: string) {
  const bytes = new TextEncoder().encode(text);
  return new Response(new ReadableStream<Uint8Array>({
    start(controller) { for (let i = 0; i < bytes.length; i += 2) controller.enqueue(bytes.slice(i, i + 2)); controller.close(); },
  }), { headers: { "content-type": "text/event-stream" } });
}
async function collect(value: Response) {
  const events = [];
  for await (const event of readQaStream(value, new AbortController().signal)) events.push(event);
  return events;
}

describe("browser Q&A SSE decoding", () => {
  it("passes only allowed refusal codes on refused messages and accepts legacy messages without codes", async () => {
    const refusal = { ...done, status: "refused", refusalReason: "invalid_citation" };
    expect((await collect(response(frame(start) + frame(refusal)))).at(-1)).toEqual(refusal);
    const legacy = { ...done, status: "refused" };
    expect((await collect(response(frame(start) + frame(legacy)))).at(-1)).toEqual(legacy);
    expect((await collect(response(frame(start) + frame({ ...legacy, refusalReason: "private-secret" })))).at(-1)).toEqual(legacy);
    expect((await collect(response(frame(start) + frame({ ...done, refusalReason: "invalid_citation" })))).at(-1)).toEqual(done);
  });
  it("handles UTF-8 and CRLF data split across packets and only returns safe protocol fields", async () => {
    const events = await collect(response(frame(start) + ':heartbeat\r\n\r\n' + frame({ type: "reasoning", state: "started", reasoning_content: "private" })
      + frame({ type: "delta", content: "安全增量" }) + frame(done)));
    expect(events).toEqual([start, { type: "reasoning", state: "started" }, { type: "delta", content: "安全增量" }, done]);
    expect(JSON.stringify(events)).not.toContain("private");
  });

  it("requires a complete terminal event and matching message identity", async () => {
    await expect(collect(response(frame(start) + frame({ type: "delta", content: "部分" })))).rejects.toThrow("连接已中断");
    await expect(collect(response(frame(start) + frame({ ...done, messageId: "another-message" })))).rejects.toThrow();
    await expect(collect(response(frame(done)))).rejects.toThrow();
  });

  it("never returns server error messages or non-SSE error bodies as display text", async () => {
    const events = await collect(response(frame(start) + frame({ type: "error", code: "UNKNOWN_PRIVATE_CODE", message: "secret trace" })));
    expect(events.at(-1)).toMatchObject({ type: "error", message: "问答暂时无法完成，请稍后重试。" });
    await expect(collect(new Response("secret trace", { status: 500 }))).rejects.toThrow("问答暂时无法完成");
    await expect(collect(new Response("secret trace", { status: 404 }))).rejects.toThrow("没有问答权限");
  });

  it("rejects arbitrary model URLs and malformed done events", async () => {
    await expect(collect(response(frame(start) + frame({ ...done, citations: [{ articleVersionId: "v", slug: "s", title: "x", url: "javascript:alert(1)", quote: "x" }] })))).rejects.toThrow();
    await expect(collect(response(frame(start) + frame({ type: "done", answer: "x" })))).rejects.toThrow();
  });

  it("validates and passes through an optional server-generated session summary", async () => {
    const session = { id: "session", title: "Redis 向量索引", titleSource: "ai", createdAt: "2026-12-07T02:00:00Z", updatedAt: "2026-12-07T02:00:00Z", lastQuestionAt: "2026-12-07T02:00:00Z", articleScope: { articleId: "104", title: "Redis", available: true } };
    const events = await collect(response(frame({ ...start, session }) + frame({ ...done, session })));
    expect(events[0]).toMatchObject({ type: "start", session });
    expect(events.at(-1)).toMatchObject({ type: "done", session });
    const rejected = await collect(response(frame({ ...start, session: { ...session, id: "other" } }) + frame(done)));
    expect(rejected[0]).toMatchObject({ type: "start" });
    expect("session" in rejected[0]).toBe(false);
  });
});
