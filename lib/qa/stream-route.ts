import { logQaDiagnostic } from "./diagnostics";
import { encodeQaSseEvent, type QaStreamEvent } from "./sse";

export async function createQaSseResponse(generator: AsyncGenerator<QaStreamEvent>, abortController?: AbortController): Promise<Response> {
  const iterator = generator[Symbol.asyncIterator]();
  const first = await iterator.next();
  if (first.done) throw new Error("问答流未生成开始事件。");

  let active = true;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encodeQaSseEvent(first.value));
    },
    async pull(controller) {
      if (!active) return;
      try {
        const next = await iterator.next();
        if (!active) return;
        if (next.done) {
          active = false;
          controller.close();
        } else controller.enqueue(encodeQaSseEvent(next.value));
      } catch (error) {
        await logQaDiagnostic("stream.route", error);
        if (active) {
          controller.enqueue(encodeQaSseEvent({ type: "error", code: "MODEL_UNAVAILABLE", message: "问答暂时无法完成，请稍后重试。" }));
          active = false;
          controller.close();
        }
      }
    },
    async cancel() {
      // The underlying generator receives return() so its provider fetch can unwind.
      active = false;
      abortController?.abort();
      await iterator.return?.(undefined);
    },
  });
  return new Response(stream, {
    status: 200,
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
      "x-accel-buffering": "no",
    },
  });
}
