import { describe, expect, it } from "vitest";
import { fallbackQaSessionTitle, normalizeQaSessionTitle } from "./session-title";

describe("Q&A session titles", () => {
  it("normalizes short plain text and rejects empty, overlong, or unsafe labels", () => {
    expect(normalizeQaSessionTitle("标题： “Redis 向量索引” ")).toBe("Redis 向量索引");
    expect(normalizeQaSessionTitle(" ")).toBeUndefined();
    expect(normalizeQaSessionTitle("标题".repeat(13))).toBeUndefined();
    expect(normalizeQaSessionTitle("<script>title</script>")).toBeUndefined();
  });

  it("creates a concise fallback from article-prefixed questions", () => {
    expect(fallbackQaSessionTitle("请基于《Redis已正式接入AI》的原文回答：Redis 的向量检索支持哪些索引算法？"))
      .toBe("Redis已正式接入AI：Redis 的向量检索");
  });
});
