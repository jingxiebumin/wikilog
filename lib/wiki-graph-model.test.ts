import { describe, expect, it } from "vitest";
import { buildWikiGraphModel, filterWikiGraphNodes, focusWikiGraphNode, wikiGraphDefaultLabelSlugs, wikiGraphNodeDiameter } from "@/lib/wiki/graph-model";
import { fitWikiGraphModel } from "@/lib/wiki/graph-layout";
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

  it("produces a repeatable serialized first-view layout for the category quadrants", () => {
    const pages = [
      topic("ai-topic", ["ai"], ["frontend-topic"]),
      topic("frontend-topic", ["frontend"], ["backend-topic"]),
      topic("backend-topic", ["backend"], ["reading-topic"]),
      topic("reading-topic", ["reading"], ["ai-topic"]),
    ];
    const source = buildWikiGraphModel(pages);
    const first = fitWikiGraphModel(source, 1000, 600);
    const second = fitWikiGraphModel(source, 1000, 600);
    const positions = new Map(first.nodes.map(({ slug, x, y }) => [slug, { x, y }]));

    expect(first).toEqual(second);
    expect(first.edges.every(({ path }) => path.startsWith("M ") && path.includes(" C "))).toBe(true);
    expect(positions.get("ai-topic")!.x).toBeLessThan(500);
    expect(positions.get("ai-topic")!.y).toBeLessThan(300);
    expect(positions.get("frontend-topic")!.x).toBeGreaterThan(500);
    expect(positions.get("frontend-topic")!.y).toBeLessThan(300);
    expect(positions.get("backend-topic")!.x).toBeLessThan(500);
    expect(positions.get("backend-topic")!.y).toBeGreaterThan(300);
    expect(positions.get("reading-topic")!.x).toBeGreaterThan(500);
    expect(positions.get("reading-topic")!.y).toBeGreaterThan(300);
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

  it("ranks only connected topics and gives tied degrees the same tier", () => {
    const connected = [
      topic("hub", ["ai"], ["a", "b", "c", "d", "e", "f", "g"]),
      topic("a", ["ai"], ["b", "c", "d"]),
      topic("b", ["ai"], ["c", "e"]),
      ...["c", "d", "e", "f", "g"].map((slug) => topic(slug, ["ai"])),
    ];
    const isolated = Array.from({ length: 20 }, (_, index) => topic("isolated-" + index, ["ai"]));
    const getTiers = (pages: PublishedWikiPage[]) => Object.fromEntries(buildWikiGraphModel(pages).nodes.map(({ slug, tier }) => [slug, tier]));
    const tiers = getTiers([...connected, ...isolated]);

    expect(tiers).toMatchObject(getTiers(connected));
    expect(tiers).toMatchObject({ hub: "high", a: "medium", b: "medium", c: "medium", d: "low", e: "low", f: "low", g: "low" });
    expect(isolated.every(({ slug }) => tiers[slug] === "low")).toBe(true);
    expect(wikiGraphNodeDiameter(0, "low")).toBe(20);
    expect(wikiGraphNodeDiameter(3, "medium")).toBe(24);
    expect(wikiGraphNodeDiameter(5, "high")).toBe(30);
    expect(wikiGraphNodeDiameter(3, "medium", true)).toBe(26);
    expect(wikiGraphNodeDiameter(5, "high", true)).toBe(31);
    expect(wikiGraphNodeDiameter(0, "low", true)).toBe(20);
  });

  it("filters topics by title, tags, and category while preserving category-only filtering", () => {
    const browser = topic("browser", ["frontend"]);
    const model = buildWikiGraphModel([{ ...browser, title: "浏览器渲染", sources: [{ ...browser.sources[0], tags: ["性能"] }] }, topic("api", ["backend"])]);

    expect(filterWikiGraphNodes(model.nodes, "性能", "all").map(({ slug }) => slug)).toEqual(["browser"]);
    expect(filterWikiGraphNodes(model.nodes, "", "backend").map(({ slug }) => slug)).toEqual(["api"]);
  });

  it("uses one undirected relationship for lines, neighbor lists, counts, and bridge categories", () => {
    const model = buildWikiGraphModel([
      topic("agent", ["ai"], ["backend", "reading"]),
      topic("backend", ["backend"], ["reading"]),
      topic("reading", ["reading"]),
    ]);
    const agent = model.nodes.find(({ slug }) => slug === "agent")!;
    const reading = model.nodes.find(({ slug }) => slug === "reading")!;

    expect(model.edges).toHaveLength(3);
    expect(agent.relatedPages.map(({ slug }) => slug).sort()).toEqual(["backend", "reading"]);
    expect(reading.relatedPages.map(({ slug }) => slug).sort()).toEqual(["agent", "backend"]);
    expect(agent.degree).toBe(agent.relatedPages.length);
    expect(agent.bridgeCategories).toEqual(["backend", "reading"]);
  });

  it("centers a searched node at its current zoom", () => {
    const model = fitWikiGraphModel(buildWikiGraphModel([topic("browser", ["frontend"]), topic("api", ["backend"])]), 1000, 600);
    const browser = model.nodes.find(({ slug }) => slug === "browser")!;
    browser.x = 900;
    browser.y = 100;

    expect(focusWikiGraphNode(model, "browser", { x: 0, y: 0, scale: 1 })).toEqual({ x: -400, y: 200, scale: 1 });
    expect(focusWikiGraphNode(model, "browser", { x: 100, y: -100, scale: 0.5 })).toEqual({ x: -200, y: 100, scale: 0.5 });
  });

  it("adds one or two category fallback labels without duplicating global high-tier labels", () => {
    const backends = Array.from({ length: 10 }, (_, index) => topic("backend-" + index, ["backend"]));
    const frontends = Array.from({ length: 9 }, (_, index) => topic("frontend-" + index, ["frontend"]));
    const pages = [...backends, ...frontends, topic("ai-hub", ["ai"], backends.slice(0, 6).map(({ slug }) => slug))];
    const nodes = buildWikiGraphModel(pages).nodes;

    expect(wikiGraphDefaultLabelSlugs(nodes)).toEqual(new Set(["ai-hub", "backend-0", "backend-1", "frontend-0"]));
    expect(wikiGraphDefaultLabelSlugs([...nodes].reverse())).toEqual(wikiGraphDefaultLabelSlugs(nodes));
  });

});
