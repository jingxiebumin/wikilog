import { describe, expect, it } from "vitest";
import { estimateInputTokens, normalizeRetrievalQuery, rankRelatedText, selectArticleEvidence } from "./retrieval";

describe("theme retrieval and evidence selection", () => {
  const pages = [
    { title: "Docker 容器技术", body: "Docker 用于容器化应用", stableKey: "docker" },
    { title: "Redis 缓存", body: "Redis 常用于缓存", stableKey: "redis" },
    { title: "容器部署", body: "Docker 生产部署和安全", stableKey: "deploy" },
    { title: "随笔", body: "一下这篇内容没有技术主题", stableKey: "generic" },
  ];

  it.each(["Docker 是什么", "docker 是什么？", "请介绍 Docker 容器技术"])("finds Docker material for %s with a stable title-first order", (question) => {
    expect(rankRelatedText(pages, question).map(({ stableKey }) => stableKey)).toEqual(["docker", "deploy"]);
  });

  it("normalizes English case and keeps technical names while generic Chinese wording has no terms", () => {
    expect(normalizeRetrievalQuery("GPT-4.1 和 SVG 是什么？")).toEqual(expect.arrayContaining(["gpt-4.1", "svg"]));
    expect(normalizeRetrievalQuery("这篇文章讲了什么，再解释一下")).toEqual([]);
    expect(normalizeRetrievalQuery("没理解，再解释一下")).toEqual([]);
  });

  it("selects complete short text and multiple independently citable long paragraphs under limits", () => {
    const short = "Docker 是容器平台。\n\n它可以打包应用。";
    expect(selectArticleEvidence({ articleVersionId: "short", title: "Docker", contentText: short }, "Docker 是什么", { fullTextMaxChars: 12000, excerptMaxChars: 30, remainingChars: 100 })).toBe(short);
    const long = ["导言：Docker 是一种容器平台。", "无关内容。".repeat(200), "Docker 镜像用于分发应用。", "总结：Docker 便于部署。"].join("\n\n");
    const evidence = selectArticleEvidence({ articleVersionId: "long", title: "Docker", contentText: long }, "Docker 镜像", { fullTextMaxChars: 12000, excerptMaxChars: 100, remainingChars: 150 });
    expect(evidence).toContain("Docker 镜像用于分发应用。");
    expect(evidence).toContain("⟦省略的原文片段⟧");
    expect(evidence.length).toBeLessThanOrEqual(150);
    expect(evidence).not.toContain("无关内容。\n\nDocker 镜像");
  });

  it("estimates CJK-heavy input conservatively", () => {
    expect(estimateInputTokens("中文 Docker test")).toBeGreaterThan(3);
  });
});
