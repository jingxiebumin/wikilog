import { describe, expect, it } from "vitest";
import { createQaSseResponse } from "./stream-route";

describe("admin Q&A SSE response", () => {
  it("encodes protocol events and uses streaming headers", async () => {
    async function* events() {
      yield { type: "start" as const, messageId: "message", sessionId: "session" };
      yield { type: "delta" as const, content: "回答增量" };
      yield { type: "done" as const, messageId: "message", sessionId: "session", status: "succeeded" as const, answer: "回答", citations: [], inputTokens: 1, outputTokens: 2 };
    }
    const response = await createQaSseResponse(events());
    expect(response.headers.get("content-type")).toContain("text/event-stream");
    expect(response.headers.get("cache-control")).toContain("no-cache");
    const body = await response.text();
    expect(body).toContain('event: start\ndata: {"type":"start"');
    expect(body).toContain("event: delta");
  });

  it("emits an error event when a started generator fails", async () => {
    async function* events() {
      yield { type: "start" as const, messageId: "message", sessionId: "session" };
      throw new Error("private upstream failure");
    }
    const response = await createQaSseResponse(events());
    const body = await response.text();
    expect(body).toContain("event: error");
    expect(body).toContain('"code":"MODEL_UNAVAILABLE"');
    expect(body).not.toContain("private upstream failure");
  });

  it("cancels the generator when the browser cancels the response", async () => {
    const controller = new AbortController();
    const generator = (async function* () {
      yield { type: "start" as const, messageId: "message", sessionId: "session" };
      while (true) yield { type: "delta" as const, content: "增量" };
    })();
    const response = await createQaSseResponse(generator, controller);
    const reader = response.body!.getReader();
    await reader.read();
    await reader.cancel();
    expect(controller.signal.aborted).toBe(true);
  });
});
