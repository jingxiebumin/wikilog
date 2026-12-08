import { describe, expect, it } from "vitest";
import { readQaQuestionInput } from "./question-input";

describe("Q&A question input", () => {
  it("accepts the stable numeric article id used to start an article-scoped session", async () => {
    await expect(readQaQuestionInput(new Request("http://localhost", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ question: "这篇文章讲了什么", articleId: "104" }),
    }))).resolves.toEqual({ question: "这篇文章讲了什么", articleId: "104", modelId: undefined, thinkingMode: undefined });
  });

  it.each([42, "slug-name", "", "1.2", "-1"]) ("rejects a non-stable article id: %j", async (articleId) => {
    await expect(readQaQuestionInput(new Request("http://localhost", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ question: "问题", articleId }),
    }))).rejects.toMatchObject({ code: "INVALID_INPUT" });
  });
});
