import { describe, expect, it } from "vitest";
import { DeepSeekSseParserError, parseDeepSeekSse } from "./sse";

async function collect(input: AsyncIterable<Uint8Array | string>) {
  const events = [];
  for await (const event of parseDeepSeekSse(input)) events.push(event);
  return events;
}

describe("DeepSeek SSE parser", () => {
  it("handles data lines split across network chunks and multiple events", async () => {
    const text = [
      ": keep-alive\n\n",
      `data: ${JSON.stringify({ choices: [{ delta: { reasoning_content: "思考" } }] })}\n\n`,
      `data: ${JSON.stringify({ choices: [{ delta: { content: '{"answer":' } }] })}\n\n`,
      `data: ${JSON.stringify({ choices: [{ delta: { content: '"回答"}' }, finish_reason: "stop" }] })}\n\n`,
      `data: ${JSON.stringify({ usage: { prompt_tokens: 11, completion_tokens: 7 } })}\n\n`,
      "data: [DONE]\n\n",
    ].join("");
    const bytes = new TextEncoder().encode(text);
    const input = (async function* () {
      for (let index = 0; index < bytes.length; index += 3) yield bytes.slice(index, index + 3);
    })();

    await expect(collect(input)).resolves.toEqual([
      { done: false, hasReasoningContent: true },
      { done: false, content: "{\"answer\":" },
      { done: false, content: "\"回答\"}", finishReason: "stop" },
      { done: false, usage: { prompt_tokens: 11, completion_tokens: 7 } },
      { done: true },
    ]);
  });

  it("ignores unknown fields and empty events", async () => {
    await expect(collect((async function* () {
      yield "event: message\nid: 1\nretry: 1000\n\n";
      yield "data: {\"choices\":[]}\n\n";
      yield "data: [DONE]\n\n";
    })())).resolves.toEqual([{ done: false }, { done: true }]);
  });

  it("rejects an abnormal end without DONE", async () => {
    await expect(collect((async function* () { yield "data: {}\n\n"; })()))
      .rejects.toMatchObject({ name: "DeepSeekSseParserError", kind: "unexpected-end" });
  });

  it("rejects malformed JSON data", async () => {
    await expect(collect((async function* () { yield "data: {bad}\n\ndata: [DONE]\n\n"; })()))
      .rejects.toBeInstanceOf(DeepSeekSseParserError);
  });

  it("supports CRLF split between chunks and multiple data lines", async () => {
    await expect(collect((async function* () {
      yield 'data: {"choices":\r';
      yield '\ndata: [{"delta":{"content":"回答"}}]}\r\n\r';
      yield '\ndata: [DONE]\r\n\r\n';
    })())).resolves.toEqual([{ done: false, content: "回答" }, { done: true }]);
  });

  it("stops on DONE without waiting for the connection to close", async () => {
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>({
      start(controller) { controller.enqueue(new TextEncoder().encode("data: [DONE]\n\n")); },
      cancel() { cancelled = true; },
    });
    const events = [];
    for await (const event of parseDeepSeekSse(body)) events.push(event);
    expect(events).toEqual([{ done: true }]);
    expect(cancelled).toBe(true);
  });

  it("reduces full reasoning to a presence flag before leaving the transport parser", async () => {
    const reasoning = "private-reasoning".repeat(1000);
    const events = await collect((async function* () { yield `data: ${JSON.stringify({ choices: [{ delta: { reasoning_content: reasoning } }] })}\n\ndata: [DONE]\n\n`; })());
    expect(events).toEqual([{ done: false, hasReasoningContent: true }, { done: true }]);
    expect(JSON.stringify(events)).not.toContain("private-reasoning");
  });
});
