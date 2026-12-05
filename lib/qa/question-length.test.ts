import { describe, expect, it } from "vitest";
import { countQaQuestionChars, limitQaQuestionChars } from "./question-length";

describe("Q&A question Unicode length", () => {
  it.each([
    ["普通中文", "问题".repeat(3), 6],
    ["emoji", "🙂😀🚀", 3],
    ["mixed text", "问🙂题A", 4],
  ])("counts %s by Unicode code point", (_label, value, length) => {
    expect(countQaQuestionChars(value)).toBe(length);
  });

  it("keeps exactly the configured boundary for Chinese, emoji and mixed text", () => {
    for (const value of ["问".repeat(3), "🙂".repeat(3), "问🙂A"]) {
      const limited = limitQaQuestionChars(value, 3);
      expect(countQaQuestionChars(limited)).toBe(3);
      expect(limitQaQuestionChars(value, 2)).toBe(Array.from(value).slice(0, 2).join(""));
    }
  });

  it("does not split a surrogate pair when trimming", () => {
    const limited = limitQaQuestionChars("🙂A", 1);
    expect(limited).toBe("🙂");
    expect([...limited]).toEqual(["🙂"]);
  });
});
