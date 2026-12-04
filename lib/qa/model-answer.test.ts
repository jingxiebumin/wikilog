import { describe, expect, it } from "vitest";
import { AnswerDeltaProjector, parseQaModelAnswer } from "./model-answer";

describe("streamed answer projection and final schema", () => {
  it("projects only the top-level answer with JSON escapes split between characters", () => {
    const content = '{"nested":{"answer":"隐藏"},"citations":[{"quote":"原文"}],"answ\\u0065r":"回答\\n引用\\\"\\uD83D\\uDE00","reasoning":"隐藏推理"}';
    const projector = new AnswerDeltaProjector();
    expect(Array.from(content, (char) => projector.push(char)).join("")).toBe('回答\n引用"😀');
  });

  it("handles answer appearing after other fields and literal UTF-16 pairs", () => {
    const projector = new AnswerDeltaProjector();
    const content = '{"refused":false,"answer":"🙂结束","citations":[]}';
    expect(content.split("").map((char) => projector.push(char)).join("")).toBe("🙂结束");
  });

  it.each(["{", "null", "[]", '{"answer":"答"}', '{"answer":"答","refused":"false","evidence_supported":true,"citations":[]}'])
    ("rejects incomplete JSON or invalid answer schema: %s", (text) => {
      expect(() => parseQaModelAnswer(text)).toThrow();
    });
});
