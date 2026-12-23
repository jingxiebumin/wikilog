import type { PublishedWikiPage } from "./repository";

export type GraphCategory = { slug: string; name: string; color: string; pale: string; cluster: string };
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
  labelWidth?: number;
  x: number;
  y: number;
};
export type WikiGraphModel = {
  nodes: WikiGraphNode[];
  edges: Array<{ key: string; from: WikiGraphNode; to: WikiGraphNode; crossCategory: boolean }>;
  clusters: Array<{ category: GraphCategory; count: number; x: number; y: number; width: number; height: number }>;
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

export function isWikiGraphLabelVisible(input: { bridge: boolean; hub: boolean; isolated?: boolean; focused: boolean; scale: number }) {
  const zoomPercent = Math.round(input.scale * 100);
  return Boolean(input.bridge || input.hub || input.isolated || zoomPercent >= 100 || (input.focused && zoomPercent > 60));
}

export function wikiGraphNodeDiameter(degree: number, bridge: boolean) {
  const step = Math.max(0, Math.min(4, degree - (bridge ? 2 : 1)));
  return (bridge ? 20 : 12) + step * 2;
}

function estimatedLabelWidth(title: string) {
  return [...title].reduce((width, character) => width + (/^[\x00-\xff]$/.test(character) ? 7 : 13), 0);
}

export function fitWikiGraphModel(model: WikiGraphModel, viewportWidth: number, viewportHeight: number): WikiGraphModel {
  if (!model.nodes.length || viewportWidth <= 0 || viewportHeight <= 0) return model;

  const targetWidth = Math.min(viewportWidth - 16, viewportWidth * 0.8);
  const targetHeight = Math.min(viewportHeight - 16, viewportHeight * 0.7);
  const categories = model.clusters.map((cluster) => ({
    cluster,
    nodes: model.nodes.filter((node) => node.category.slug === cluster.category.slug),
  }));
  const maxCategoryNodeCount = Math.max(...categories.map(({ nodes }) => nodes.length));
  const categoryColumns = viewportWidth < 700
    ? Math.min(2, categories.length)
    : maxCategoryNodeCount <= 2 ? Math.ceil(Math.sqrt(categories.length)) : categories.length;
  const availableWidth = viewportWidth >= 700 ? targetWidth : viewportWidth - 48;
  const labelMaxWidth = Math.max(80, Math.min(145, (availableWidth - categoryColumns * 56) / Math.max(1, categoryColumns)));
  const preparedCategories = categories.map(({ cluster, nodes }) => {
    const preparedNodes = nodes.map((node) => {
      const radius = wikiGraphNodeDiameter(node.degree, node.bridgeCategories.length > 0) / 2;
      const measuredWidth = estimatedLabelWidth(node.title);
      const labelWidth = Math.min(labelMaxWidth, Math.max(24, measuredWidth));
      const labelHeight = Math.max(18, Math.ceil(measuredWidth / labelMaxWidth) * 18);
      return { node, radius, labelWidth, labelHeight };
    });
    const minimumHeight = preparedNodes.reduce((height, { radius, labelHeight }, index) => height + radius * 2 + 10 + labelHeight + (index ? 12 : 0), 0);
    return { cluster, nodes: preparedNodes, width: Math.max(...preparedNodes.map(({ labelWidth }) => labelWidth)) + 56, minimumHeight };
  });
  const categoryRows = Array.from({ length: Math.ceil(preparedCategories.length / categoryColumns) }, (_, index) =>
    preparedCategories.slice(index * categoryColumns, (index + 1) * categoryColumns));
  const rowHeights = categoryRows.map((row) => Math.max(...row.map(({ minimumHeight }) => minimumHeight + 56)));
  const totalHeight = rowHeights.reduce((sum, height) => sum + height, 0) + Math.max(0, categoryRows.length - 1) * 28;
  const rowGap = viewportWidth >= 700 && categoryRows.length > 1
    ? Math.max(28, 28 + (targetHeight - totalHeight) / (categoryRows.length - 1))
    : 28;
  let rowY = categoryRows.length > 1 && viewportWidth >= 700
    ? (viewportHeight - targetHeight) / 2 + 28
    : Math.max(12, (viewportHeight - totalHeight) / 2);
  const fittedNodes = categoryRows.flatMap((row, rowIndex) => {
    const rowWidth = row.reduce((sum, category) => sum + category.width, 0);
    const clusterGap = row.length > 1 ? Math.max(0, (availableWidth - rowWidth) / (row.length - 1)) : 0;
    let clusterX = (viewportWidth - rowWidth - clusterGap * (row.length - 1)) / 2;
    const rowTop = rowY;
    rowY += rowHeights[rowIndex] + rowGap;
    return row.flatMap(({ nodes, width, minimumHeight }) => {
      const centerX = clusterX + width / 2;
      const extraGap = viewportWidth >= 700 ? Math.max(0, (targetHeight - 56 - minimumHeight) / Math.max(1, nodes.length - 1)) : 0;
      const distributedGap = nodes.length > 1 ? 12 + extraGap : 0;
      let nodeY = rowTop + 28 + Math.max(0, (rowHeights[rowIndex] - 56 - minimumHeight) / 2);
      const placed = nodes.map(({ node, radius, labelWidth, labelHeight }) => {
      nodeY += radius;
      const fitted = { ...node, x: centerX, y: nodeY, labelWidth };
      nodeY += radius + 10 + labelHeight + distributedGap;
      return fitted;
      });
      clusterX += width + clusterGap;
      return placed;
    });
  });
  const fittedBySlug = new Map(fittedNodes.map((node) => [node.slug, node]));
  const clusters = model.clusters.map((cluster) => {
    const nodes = fittedNodes.filter((node) => node.category.slug === cluster.category.slug);
    const minLeft = Math.min(...nodes.map((node) => node.x - node.labelWidth! / 2));
    const maxRight = Math.max(...nodes.map((node) => node.x + node.labelWidth! / 2));
    const minTop = Math.min(...nodes.map((node) => node.y - wikiGraphNodeDiameter(node.degree, node.bridgeCategories.length > 0) / 2));
    const maxBottom = Math.max(...nodes.map((node) => node.y + wikiGraphNodeDiameter(node.degree, node.bridgeCategories.length > 0) / 2 + 10 + Math.max(18, Math.ceil(estimatedLabelWidth(node.title) / labelMaxWidth) * 18)));
    return { ...cluster, x: minLeft - 28, y: minTop - 28, width: maxRight - minLeft + 56, height: maxBottom - minTop + 56 };
  });

  return {
    ...model,
    nodes: fittedNodes,
    edges: model.edges.map((edge) => ({ ...edge, from: fittedBySlug.get(edge.from.slug)!, to: fittedBySlug.get(edge.to.slug)! })),
    clusters,
    width: viewportWidth,
    height: viewportHeight,
  };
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

  const pagesByCategory = new Map<string, typeof ordered>();
  for (const page of ordered) {
    const categorySlug = categoriesBySlug.get(page.slug)?.slug ?? "unclassified";
    pagesByCategory.set(categorySlug, [...(pagesByCategory.get(categorySlug) ?? []), page]);
  }
  const categoryColumns = Math.max(1, Math.ceil(Math.sqrt(categoryOrder.length)));
  const clusterPadding = 28;
  const clusterGap = 56;
  const groups = categoryOrder.map((slug) => {
    const categoryPages = pagesByCategory.get(slug)!;
    const columns = Math.min(3, Math.ceil(Math.sqrt(categoryPages.length)));
    const count = categoryPages.length;
    const points = categoryPages.map((page, index) => {
      const row = Math.floor(index / columns);
      const column = index % columns;
      const rowLength = Math.min(columns, count - row * columns);
      const bridge = neighborCategories.get(page.slug)!.length >= 2;
      return {
        slug: page.slug,
        x: (column + (columns - rowLength) / 2) * 140 + (row % 2) * 11,
        y: row * 82 + (column % 2) * 17,
        radius: wikiGraphNodeDiameter(neighbors.get(page.slug)!.size, bridge) / 2,
      };
    });
    const minX = Math.min(...points.map(({ x, radius }) => x - radius));
    const minY = Math.min(...points.map(({ y, radius }) => y - radius));
    return {
      category: descriptors.get(slug)!, count, points, minX, minY,
      width: Math.max(...points.map(({ x, radius }) => x + radius)) - minX + clusterPadding * 2,
      height: Math.max(...points.map(({ y, radius }) => y + radius)) - minY + clusterPadding * 2,
    };
  });
  const rows = Array.from({ length: Math.ceil(groups.length / categoryColumns) }, (_, index) => {
    const items = groups.slice(index * categoryColumns, (index + 1) * categoryColumns);
    return {
      items,
      width: items.reduce((sum, item) => sum + item.width, 0) + (items.length - 1) * clusterGap,
      height: Math.max(...items.map((item) => item.height)),
    };
  });
  const width = Math.max(1, ...rows.map((row) => row.width));
  const clusters: WikiGraphModel["clusters"] = [];
  const positions = new Map<string, { x: number; y: number }>();
  let rowY = 0;
  for (const row of rows) {
    let x = (width - row.width) / 2;
    for (const group of row.items) {
      const y = rowY + (row.height - group.height) / 2;
      clusters.push({ category: group.category, count: group.count, x, y, width: group.width, height: group.height });
      for (const point of group.points) {
        positions.set(point.slug, { x: x + clusterPadding + point.x - group.minX, y: y + clusterPadding + point.y - group.minY });
      }
      x += group.width + clusterGap;
    }
    rowY += row.height + clusterGap;
  }
  const height = Math.max(1, rowY - clusterGap);
  const nodes = ordered.map((page): WikiGraphNode => {
    const category = descriptors.get(categoriesBySlug.get(page.slug)?.slug ?? "unclassified")!;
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
      degree: neighbors.get(page.slug)?.size ?? 0,
      bridgeCategories: linkedCategorySlugs.length >= 2 ? linkedCategorySlugs.map((slug) => descriptors.get(slug)?.name ?? "未分类").sort() : [],
      ...positions.get(page.slug)!,
    };
  });
  const bySlug = new Map(nodes.map((node) => [node.slug, node]));
  const edges = [...edgeKeys].flatMap((key) => {
    const [fromSlug, toSlug] = key.split(":");
    const from = bySlug.get(fromSlug);
    const to = bySlug.get(toSlug);
    return from && to ? [{ key, from, to, crossCategory: from.category.slug !== to.category.slug }] : [];
  });

  const articleCount = new Set(pages.flatMap((page) => page.sources.map(({ articleVersionId }) => articleVersionId))).size;
  return { nodes, edges, clusters, stats: { nodes: pages.length, connections: edges.length, articles: articleCount }, width, height };
}
