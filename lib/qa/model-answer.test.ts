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

  it.each([
    ["raw emoji in one chunk", '{"answer":"结尾🙂"}', "结尾🙂"],
    ["escaped emoji in one chunk", '{"answer":"结尾\\uD83D\\uDE00"}', "结尾😀"],
  ])("emits the final character immediately for %s", (_label, content, answer) => {
    const projector = new AnswerDeltaProjector();
    const output = projector.push(content);
    expect(output).toContain(answer);
    expect(output.slice(output.indexOf(answer))).toBe(answer);
  });

  it("keeps an emoji intact when its UTF-16 units arrive in separate network chunks", () => {
    const projector = new AnswerDeltaProjector();
    const content = '{"answer":"结尾🙂"}';
    const split = content.indexOf("🙂") + 1;
    const output = projector.push(content.slice(0, split)) + projector.push(content.slice(split));
    expect(output).toBe("结尾🙂");
  });

  it("keeps a JSON escaped emoji intact when escape characters are split across chunks", () => {
    const projector = new AnswerDeltaProjector();
    const content = '{"answer":"结尾\\uD83D\\uDE00"}';
    const output = Array.from(content, (character) => projector.push(character)).join("");
    expect(output).toBe("结尾😀");
  });

  it("concatenates all deltas to exactly the final answer, including a trailing emoji", () => {
    const projector = new AnswerDeltaProjector();
    const content = '{"answer":"中文、🙂"}';
    const deltas = [projector.push(content.slice(0, 12)), projector.push(content.slice(12))];
    expect(deltas.join("")).toBe("中文、🙂");
  });

  it.each(["{", "null", "[]", '{"answer":"答"}', '{"answer":"答","refused":"false","evidence_supported":true,"citations":[]}'])
    ("rejects incomplete JSON or invalid answer schema: %s", (text) => {
      expect(() => parseQaModelAnswer(text)).toThrow();
    });
});
