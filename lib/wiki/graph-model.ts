import type { PublishedWikiPage } from "./repository";

export type GraphCategory = { slug: string; name: string; color: string; pale: string };
export type WikiGraphNode = {
  slug: string;
  title: string;
  summary: string;
  category: GraphCategory;
  tags: string[];
  sources: PublishedWikiPage["sources"];
  relatedPages: PublishedWikiPage["relatedPages"];
  degree: number;
  bridgeCategories: string[];
  x: number;
  y: number;
};
export type WikiGraphModel = {
  nodes: WikiGraphNode[];
  edges: Array<{ key: string; from: WikiGraphNode; to: WikiGraphNode; crossCategory: boolean }>;
  clusters: Array<{ category: GraphCategory; count: number; x: number; y: number; width: number; height: number }> ;
  stats: { nodes: number; connections: number; articles: number };
  width: number;
  height: number;
};
export type GraphSelectionAction = { type: "select"; slug: string } | { type: "clear" };
export type WikiGraphTransform = { x: number; y: number; scale: number };
export type WikiGraphViewState = { selectedSlug?: string; categoryFilter: string };
export type WikiGraphViewAction = { type: "select"; slug: string } | { type: "escape" } | { type: "reset" };

export function transitionGraphSelection(current: string | undefined, action: GraphSelectionAction) {
  return action.type === "clear" ? undefined : action.slug;
}

export function transitionWikiGraphView(state: WikiGraphViewState, action: WikiGraphViewAction): WikiGraphViewState {
  if (action.type === "select") return { ...state, selectedSlug: action.slug };
  if (action.type === "reset") return { selectedSlug: undefined, categoryFilter: "all" };
  return { ...state, selectedSlug: undefined };
}

export function focusWikiGraphNode(model: WikiGraphModel, slug: string, transform: WikiGraphTransform): WikiGraphTransform {
  const node = model.nodes.find((item) => item.slug === slug);
  if (!node) return transform;
  return {
    x: (model.width / 2 - node.x) * transform.scale,
    y: (model.height / 2 - node.y) * transform.scale,
    scale: transform.scale,
  };
}

export function isWikiGraphLabelVisible(input: { bridge: boolean; hub: boolean; focused: boolean; scale: number }) {
  return input.bridge || input.hub || input.focused || input.scale >= 1.05;
}

export function filterWikiGraphNodes(nodes: WikiGraphNode[], query: string, categorySlug: string) {
  const normalizedQuery = query.trim().toLocaleLowerCase();
  return nodes.filter((node) => {
    const matchesCategory = categorySlug === "all" || node.category.slug === categorySlug;
    const searchable = [node.title, node.slug, node.summary, node.category.name, ...node.tags].join(" ").toLocaleLowerCase();
    return matchesCategory && (!normalizedQuery || searchable.includes(normalizedQuery));
  });
}

const PALETTE = [
  { color: "#1B4332", pale: "rgba(27, 67, 50, 0.11)" },
  { color: "#2563A6", pale: "rgba(37, 99, 166, 0.10)" },
  { color: "#B45309", pale: "rgba(180, 83, 9, 0.10)" },
  { color: "#7C3AED", pale: "rgba(124, 58, 237, 0.09)" },
  { color: "#0F766E", pale: "rgba(15, 118, 110, 0.10)" },
];

function categoryColor(slug: string, name: string, categoryOrder: string[]) {
  const normalized = `${slug} ${name}`.toLowerCase();
  if (/人工智能|artificial.?intelligence/.test(normalized) || normalized.split(/[^a-z]+/).includes("ai")) return PALETTE[3];
  if (/前端|frontend/.test(normalized)) return PALETTE[1];
  if (/后端|backend/.test(normalized)) return PALETTE[0];
  if (/阅读|reading/.test(normalized)) return PALETTE[2];
  if (slug === "unclassified") return { color: "#71717A", pale: "rgba(113, 113, 122, 0.08)" };
  return PALETTE[categoryOrder.indexOf(slug) % PALETTE.length] ?? PALETTE[0];
}

function inferCategory(page: PublishedWikiPage) {
  const counts = new Map<string, { name: string; count: number }>();
  for (const source of page.sources) {
    if (!source.categorySlug || !source.categoryName) continue;
    const current = counts.get(source.categorySlug);
    counts.set(source.categorySlug, { name: source.categoryName, count: (current?.count ?? 0) + 1 });
  }
  const winner = [...counts.entries()].sort(([leftSlug, left], [rightSlug, right]) => right.count - left.count || leftSlug.localeCompare(rightSlug))[0];
  return winner ? { slug: winner[0], name: winner[1].name } : { slug: "unclassified", name: "未分类" };
}

function summarize(body: string) {
  const paragraph = body.split(/\n+/).map((line) => line.trim()).find(Boolean) ?? "";
  const sentence = paragraph.match(/^[\s\S]*?[。！？]/)?.[0] ?? paragraph;
  return sentence.slice(0, 180) || "暂无摘要";
}

export function buildWikiGraphModel(pages: PublishedWikiPage[]): WikiGraphModel {
  const included = new Map(pages.map((page) => [page.slug, page]));
  const edgeKeys = new Set<string>();
  const neighbors = new Map(pages.map((page) => [page.slug, new Set<string>()]));
  for (const page of pages) {
    for (const related of page.relatedPages) {
      if (!included.has(related.slug) || page.slug === related.slug) continue;
      const key = [page.slug, related.slug].sort().join(":");
      edgeKeys.add(key);
      neighbors.get(page.slug)?.add(related.slug);
      neighbors.get(related.slug)?.add(page.slug);
    }
  }

  const categoriesBySlug = new Map(pages.map((page) => [page.slug, inferCategory(page)]));
  const categoryOrder = [...new Set([...categoriesBySlug.values()].map(({ slug }) => slug))].sort();
  const descriptors = new Map(categoryOrder.map((slug) => {
    const name = [...categoriesBySlug.values()].find((item) => item.slug === slug)?.name ?? "未分类";
    return [slug, { slug, name, ...categoryColor(slug, name, categoryOrder) }];
  }));
  const ordered = [...pages].sort((left, right) => {
    const categoryDelta = (categoriesBySlug.get(left.slug)?.slug ?? "").localeCompare(categoriesBySlug.get(right.slug)?.slug ?? "");
    if (categoryDelta) return categoryDelta;
    const degreeDelta = (neighbors.get(right.slug)?.size ?? 0) - (neighbors.get(left.slug)?.size ?? 0);
    return degreeDelta || left.title.localeCompare(right.title, "zh-CN") || left.slug.localeCompare(right.slug);
  });

  const pagesByCategory = new Map<string, typeof ordered>();
  for (const page of ordered) {
    const categorySlug = categoriesBySlug.get(page.slug)?.slug ?? "unclassified";
    pagesByCategory.set(categorySlug, [...(pagesByCategory.get(categorySlug) ?? []), page]);
  }
  const categoryColumns = Math.max(1, Math.ceil(Math.sqrt(categoryOrder.length)));
  const categoryRows = Math.ceil(categoryOrder.length / categoryColumns);
  const maxCategoryRows = Math.max(1, ...[...pagesByCategory.values()].map((items) => Math.ceil(items.length / 3)));
  const categoryRowGap = maxCategoryRows * 110 + 135;
  const positions = new Map<string, { x: number; y: number }>();
  categoryOrder.forEach((categorySlug, categoryIndex) => {
    const categoryPages = pagesByCategory.get(categorySlug) ?? [];
    categoryPages.forEach((page, index) => {
      const categoryColumn = categoryIndex % categoryColumns;
      const categoryRow = Math.floor(categoryIndex / categoryColumns);
      positions.set(page.slug, {
        x: 150 + categoryColumn * 700 + (index % 3) * 235,
        y: 115 + categoryRow * categoryRowGap + Math.floor(index / 3) * 110,
      });
    });
  });
  const width = Math.max(980, categoryColumns * 700 + 80);
  const height = Math.max(620, categoryRows * categoryRowGap + 100);
  const nodes = ordered.map((page): WikiGraphNode => {
    const category = descriptors.get(categoriesBySlug.get(page.slug)?.slug ?? "unclassified")!;
    const linkedCategorySlugs = [...new Set([...(neighbors.get(page.slug) ?? [])].map((slug) => categoriesBySlug.get(slug)?.slug ?? "unclassified"))].sort();
    const sources = page.sources.map((source) => ({ ...source, tags: source.tags ?? [] }));
    return {
      slug: page.slug,
      title: page.title,
      summary: summarize(page.body),
      category,
      tags: [...new Set(sources.flatMap((source) => source.tags ?? []))],
      sources,
      relatedPages: [...(neighbors.get(page.slug) ?? [])]
        .map((slug) => included.get(slug))
        .filter((related): related is PublishedWikiPage => related !== undefined)
        .map(({ slug, title }) => ({ slug, title }))
        .sort((left, right) => left.title.localeCompare(right.title, "zh-CN") || left.slug.localeCompare(right.slug)),
      degree: neighbors.get(page.slug)?.size ?? 0,
      bridgeCategories: linkedCategorySlugs.length >= 2 ? linkedCategorySlugs.map((slug) => descriptors.get(slug)?.name ?? "未分类").sort() : [],
      x: positions.get(page.slug)?.x ?? 100,
      y: positions.get(page.slug)?.y ?? 78,
    };
  });
  const bySlug = new Map(nodes.map((node) => [node.slug, node]));
  const edges = [...edgeKeys].flatMap((key) => {
    const [fromSlug, toSlug] = key.split(":");
    const from = bySlug.get(fromSlug);
    const to = bySlug.get(toSlug);
    return from && to ? [{ key, from, to, crossCategory: from.category.slug !== to.category.slug }] : [];
  });
  const clusters = categoryOrder.map((slug) => {
    const categoryNodes = nodes.filter((node) => node.category.slug === slug);
    const minX = Math.min(...categoryNodes.map((node) => node.x));
    const maxX = Math.max(...categoryNodes.map((node) => node.x));
    const minY = Math.min(...categoryNodes.map((node) => node.y));
    const maxY = Math.max(...categoryNodes.map((node) => node.y));
    return { category: descriptors.get(slug)!, count: categoryNodes.length, x: minX - 96, y: minY - 62, width: maxX - minX + 192, height: maxY - minY + 124 };
  });

  const articleCount = new Set(pages.flatMap((page) => page.sources.map(({ articleVersionId }) => articleVersionId))).size;
  return { nodes, edges, clusters, stats: { nodes: pages.length, connections: edges.length, articles: articleCount }, width, height };
}
