import type { PublishedWikiPage } from "./repository";

export type GraphCategory = { slug: string; name: string; color: string; pale: string; cluster: string };
export type GraphNodeTier = "high" | "medium" | "low";
export type WikiGraphTopic = {
  slug: string;
  title: string;
  summary: string;
  category: GraphCategory;
  tags: string[];
  sources: PublishedWikiPage["sources"];
  relatedPages: PublishedWikiPage["relatedPages"];
  degree: number;
  bridgeCategories: string[];
  tier: GraphNodeTier;
};
export type WikiGraphNode = WikiGraphTopic & { x: number; y: number };
type GraphEdge<Node> = { key: string; from: Node; to: Node; crossCategory: boolean; path?: string };
type GraphCluster = { category: GraphCategory; count: number };
export type WikiGraphData = {
  nodes: WikiGraphTopic[];
  edges: GraphEdge<WikiGraphTopic>[];
  clusters: GraphCluster[];
  stats: { nodes: number; connections: number; articles: number };
};
export type WikiGraphModel = {
  nodes: WikiGraphNode[];
  edges: Array<GraphEdge<WikiGraphNode> & { path: string }>;
  clusters: Array<GraphCluster & { outline: string; labelX: number; labelY: number }>;
  stats: { nodes: number; connections: number; articles: number };
  width: number;
  height: number;
};
export type WikiGraphTransform = { x: number; y: number; scale: number };

export function focusWikiGraphNode(model: WikiGraphModel, slug: string, transform: WikiGraphTransform): WikiGraphTransform {
  const node = model.nodes.find((item) => item.slug === slug);
  if (!node) return transform;
  return {
    x: (model.width / 2 - node.x) * transform.scale,
    y: (model.height / 2 - node.y) * transform.scale,
    scale: transform.scale,
  };
}

export function wikiGraphNodeDiameter(degree: number, tier: GraphNodeTier, bridge = false) {
  if (degree === 0) return 20;
  if (tier === "high") return bridge ? 31 : 30;
  if (tier === "medium") return bridge ? 26 : 24;
  return 20;
}

export function wikiGraphDefaultLabelSlugs(nodes: readonly WikiGraphTopic[]) {
  const visible = new Set<string>();
  const categories = new Map<string, WikiGraphTopic[]>();
  for (const node of nodes) {
    if (node.tier === "high") visible.add(node.slug);
    const members = categories.get(node.category.slug);
    if (members) members.push(node);
    else categories.set(node.category.slug, [node]);
  }
  for (const categoryNodes of categories.values()) {
    const count = categoryNodes.length >= 10 ? 2 : 1;
    categoryNodes
      .sort((left, right) => right.degree - left.degree || Number(left.slug > right.slug) - Number(left.slug < right.slug))
      .slice(0, count)
      .forEach(({ slug }) => visible.add(slug));
  }
  return visible;
}

function rankDegrees(degrees: number[]) {
  const connected = degrees.filter((degree) => degree > 0).sort((left, right) => right - left);
  const high = Math.ceil(connected.length * 0.15);
  const medium = Math.ceil(connected.length * 0.5);
  const tiers = new Map<number, GraphNodeTier>();
  for (let start = 0; start < connected.length;) {
    const degree = connected[start];
    let end = start + 1;
    while (connected[end] === degree) end++;
    // Use the shared midpoint rank so a tie at a cutoff cannot split a degree group.
    const rank = (start + 1 + end) / 2;
    tiers.set(degree, rank <= high ? "high" : rank <= medium ? "medium" : "low");
    start = end;
  }
  return tiers;
}

export function filterWikiGraphNodes<Node extends WikiGraphTopic>(nodes: Node[], query: string, categorySlug: string) {
  const normalizedQuery = query.trim().toLocaleLowerCase();
  return nodes.filter((node) => {
    const matchesCategory = categorySlug === "all" || node.category.slug === categorySlug;
    const searchable = [node.title, node.slug, node.summary, node.category.name, ...node.tags].join(" ").toLocaleLowerCase();
    return matchesCategory && (!normalizedQuery || searchable.includes(normalizedQuery));
  });
}

const PALETTE = [
  { color: "#047857", pale: "#A7F3D0", cluster: "rgba(16, 185, 129, 0.10)" },
  { color: "#1D4ED8", pale: "#BFDBFE", cluster: "rgba(59, 130, 246, 0.09)" },
  { color: "#C2410C", pale: "#FED7AA", cluster: "rgba(249, 115, 22, 0.09)" },
  { color: "#7C3AED", pale: "#DDD6FE", cluster: "rgba(139, 92, 246, 0.09)" },
  { color: "#0F766E", pale: "#99F6E4", cluster: "rgba(20, 184, 166, 0.09)" },
];

function categoryColor(slug: string, name: string, categoryOrder: string[]) {
  const normalized = `${slug} ${name}`.toLowerCase();
  if (/人工智能|artificial.?intelligence/.test(normalized) || normalized.split(/[^a-z]+/).includes("ai")) return PALETTE[0];
  if (/前端|frontend/.test(normalized)) return PALETTE[1];
  if (/后端|backend/.test(normalized)) return PALETTE[3];
  if (/阅读|reading/.test(normalized)) return PALETTE[2];
  if (slug === "unclassified") return { color: "#71717A", pale: "#E4E4E7", cluster: "rgba(113, 113, 122, 0.06)" };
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

export function buildWikiGraphModel(pages: PublishedWikiPage[]): WikiGraphData {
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
  const neighborCategories = new Map(pages.map(({ slug }) => {
    const linkedCategories = [...new Set([...neighbors.get(slug)!].map((neighbor) => categoriesBySlug.get(neighbor)!.slug))];
    return [slug, linkedCategories];
  }));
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

  const counts = new Map<string, number>();
  for (const { slug } of ordered) {
    const category = categoriesBySlug.get(slug)!.slug;
    counts.set(category, (counts.get(category) ?? 0) + 1);
  }
  const clusters = categoryOrder.map((slug) => ({ category: descriptors.get(slug)!, count: counts.get(slug)! }));
  const tiers = rankDegrees([...neighbors.values()].map(({ size }) => size));
  const nodes = ordered.map((page): WikiGraphTopic => {
    const category = descriptors.get(categoriesBySlug.get(page.slug)?.slug ?? "unclassified")!;
    const degree = neighbors.get(page.slug)!.size;
    const linkedCategorySlugs = neighborCategories.get(page.slug)!;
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
      degree,
      tier: degree > 0 ? tiers.get(degree) ?? "low" : "low",
      bridgeCategories: linkedCategorySlugs.length >= 2 ? linkedCategorySlugs.map((slug) => descriptors.get(slug)?.name ?? "未分类").sort() : [],
    };
  });
  const bySlug = new Map(nodes.map((node) => [node.slug, node]));
  const edges = [...edgeKeys].sort().flatMap((key) => {
    const [fromSlug, toSlug] = key.split(":");
    const from = bySlug.get(fromSlug);
    const to = bySlug.get(toSlug);
    return from && to ? [{ key, from, to, crossCategory: from.category.slug !== to.category.slug }] : [];
  });

  const articleCount = new Set(pages.flatMap((page) => page.sources.map(({ articleVersionId }) => articleVersionId))).size;
  return { nodes, edges, clusters, stats: { nodes: pages.length, connections: edges.length, articles: articleCount } };
}
