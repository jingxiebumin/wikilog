import { describe, expect, it } from "vitest";
import { buildWikiGraphModel, filterWikiGraphNodes, transitionGraphSelection } from "@/lib/wiki/graph-model";
import type { PublishedWikiPage } from "@/lib/wiki/repository";

function topic(slug: string, categorySlugs: string[], relatedSlugs: string[] = []): PublishedWikiPage {
  return {
    id: slug,
    slug,
    versionId: `${slug}-version`,
    versionNumber: 1,
    title: `主题 ${slug}`,
    body: `主题 ${slug} 的正文摘要。继续说明。`,
    sources: categorySlugs.map((categorySlug, index) => ({
      articleVersionId: `${slug}-article-${index}`,
      articleSlug: `${slug}-article-${index}`,
      articleTitle: `关联文章 ${index + 1}`,
      summary: `文章 ${index + 1} 摘要`,
      categorySlug,
      categoryName: categorySlug,
      tags: [`标签${index + 1}`],
    })),
    relatedPages: relatedSlugs.map((relatedSlug) => ({ slug: relatedSlug, title: `主题 ${relatedSlug}` })),
  };
}

describe("Wiki graph model", () => {
  it("infers a topic category from the majority of its published source articles", () => {
    const [model] = buildWikiGraphModel([topic("hub", ["frontend", "backend", "backend"])]).nodes;

    expect(model.category).toMatchObject({ slug: "backend", name: "backend" });
    expect(model.summary).toBe("主题 hub 的正文摘要。");
    expect(model.tags).toEqual(["标签1", "标签2", "标签3"]);
  });

  it("keeps source-less topics unclassified and marks nodes connected across at least two categories as bridges", () => {
    const pages = [
      topic("a", ["frontend"], ["b", "c"]),
      topic("b", ["backend"], ["a"]),
      topic("c", [], ["a"]),
    ];
    const model = buildWikiGraphModel(pages);

    expect(model.nodes.find(({ slug }) => slug === "a")?.bridgeCategories).toEqual(["backend", "未分类"]);
    expect(model.nodes.find(({ slug }) => slug === "c")?.category.name).toBe("未分类");
    expect(model.nodes.find(({ slug }) => slug === "c")?.degree).toBe(1);
  });

  it("reports correct graph totals for a 25-topic graph", () => {
    const pages = Array.from({ length: 25 }, (_, index) => {
      const page = topic(`topic-${index}`, [index % 2 ? "frontend" : "backend"]);
      return {
        ...page,
        sources: [{ ...page.sources[0], articleVersionId: index === 1 ? "source-0" : `source-${index}` }],
        relatedPages: index === 0 ? [{ slug: "topic-1", title: "主题 topic-1" }] : [],
      };
    });
    const model = buildWikiGraphModel(pages);

    expect(model.stats).toEqual({ nodes: 25, connections: 1, articles: 24 });
    expect(model.nodes).toHaveLength(25);
  });

  it("filters topics by title, tags, and category while preserving category-only filtering", () => {
    const browser = topic("browser", ["frontend"]);
    const model = buildWikiGraphModel([{ ...browser, title: "浏览器渲染", sources: [{ ...browser.sources[0], tags: ["性能"] }] }, topic("api", ["backend"])]);

    expect(filterWikiGraphNodes(model.nodes, "性能", "all").map(({ slug }) => slug)).toEqual(["browser"]);
    expect(filterWikiGraphNodes(model.nodes, "", "backend").map(({ slug }) => slug)).toEqual(["api"]);
  });

  it("selects a node, switches to a related node, and clears selection", () => {
    expect(transitionGraphSelection(undefined, { type: "select", slug: "a" })).toBe("a");
    expect(transitionGraphSelection("a", { type: "select", slug: "b" })).toBe("b");
    expect(transitionGraphSelection("b", { type: "clear" })).toBeUndefined();
  });
});
