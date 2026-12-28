import { wikiGraphNodeDiameter, type WikiGraphModel, type WikiGraphTransform } from "./graph-model";

export const GRAPH_LABEL_FONT_SIZE = 13;
export const GRAPH_LABEL_LINE_HEIGHT = 18;

type Point = { x: number; y: number };
type Rect = Point & { width: number; height: number };
type Label = { lines: string[]; width: number; height: number };
type Placement = Label & Point;
type Measure = (text: string) => number;

function labelForms(title: string, measure: Measure): Label[] {
  const singleLine = { lines: [title], width: Math.ceil(measure(title)) + 4, height: GRAPH_LABEL_LINE_HEIGHT };
  if (singleLine.width <= 40) return [singleLine];

  const graphemes = [...new Intl.Segmenter().segment(title)];
  let best: { lines: string[]; width: number; score: number } | undefined;
  for (const { index } of graphemes.slice(2, -1)) {
    const first = title.slice(0, index).trimEnd();
    const second = title.slice(index).trimStart();
    if ([first, second].some((line) => [...line.replace(/[\s\p{P}]/gu, "")].length < 2)) continue;
    const width = Math.ceil(Math.max(measure(first), measure(second))) + 4;
    const breaksWord = /[a-z0-9]$/i.test(first) && /^[a-z0-9]/i.test(second) && !/\s/.test(title[index - 1] + title[index]);
    const breaksPunctuation = /^[，。！？、：；）》」』]/u.test(second) || /[（《「『]$/u.test(first);
    const score = width + (breaksWord ? 18 : 0) + (breaksPunctuation ? 36 : 0);
    if (!best || score < best.score) best = { lines: [first, second], width, score };
  }
  return best ? [singleLine, { lines: best.lines, width: best.width, height: GRAPH_LABEL_LINE_HEIGHT * 2 }] : [singleLine];
}

function overlaps(a: Rect, b: Rect, gap = 0) {
  return a.x < b.x + b.width + gap && a.x + a.width + gap > b.x && a.y < b.y + b.height + gap && a.y + a.height + gap > b.y;
}

function touchesNode(rect: Rect, node: Point & { radius: number }) {
  const nearestX = Math.max(rect.x, Math.min(rect.x + rect.width, node.x));
  const nearestY = Math.max(rect.y, Math.min(rect.y + rect.height, node.y));
  return Math.hypot(nearestX - node.x, nearestY - node.y) < node.radius + 3;
}

export function placeWikiGraphLabels(
  graph: WikiGraphModel,
  transform: WikiGraphTransform,
  defaultLabels: ReadonlySet<string>,
  focused: ReadonlySet<string>,
  measure: Measure,
  controls?: Rect,
) {
  const { width, height } = graph;
  const { scale } = transform;
  const project = ({ x, y }: Point) => ({
    x: (x - width / 2) * scale + width / 2 + transform.x,
    y: (y - height / 2) * scale + height / 2 + transform.y,
  });
  const circles = graph.nodes.map((node) => ({
    ...project(node), node,
    radius: wikiGraphNodeDiameter(node.degree, node.tier, node.bridgeCategories.length > 0) / 2 * scale,
  }));
  const occupied: Rect[] = graph.clusters.map((cluster) => {
    const { x, y } = project({ x: cluster.labelX, y: cluster.labelY });
    const width = measure(cluster.category.name) + 4;
    return { x: x - width / 2, y: y - GRAPH_LABEL_LINE_HEIGHT, width, height: GRAPH_LABEL_LINE_HEIGHT };
  });
  if (controls) occupied.push(controls);
  const placements = new Map<string, Placement>();
  const candidates = circles.filter(({ node, x, y, radius }) =>
    (defaultLabels.has(node.slug) || focused.has(node.slug)) &&
    x >= -radius && y >= -radius && x <= width + radius && y <= height + radius,
  ).sort((a, b) => Number(defaultLabels.has(b.node.slug)) - Number(defaultLabels.has(a.node.slug)) || b.node.degree - a.node.degree);

  for (const { node, x, y, radius } of candidates) {
    const forms = labelForms(node.title, measure);
    const free = (rect: Rect) => rect.x >= 4 && rect.y >= 4 && rect.x + rect.width <= width - 4 && rect.y + rect.height <= height - 4 &&
      !circles.some((circle) => touchesNode(rect, circle)) && !occupied.some((item) => overlaps(rect, item, 3));
    let best: Placement | undefined;
    let bestScore = Infinity;
    const consider = (label: Label, left: number, top: number, preference: number) => {
      const rect = { ...label, x: left, y: top };
      const dx = Math.max(left - x, x - left - label.width, 0);
      const dy = Math.max(top - y, y - top - label.height, 0);
      const score = Math.hypot(dx, dy) + preference + (label.lines.length - 1) * 9;
      if (score >= bestScore || !free(rect)) return;
      best = rect;
      bestScore = score;
    };

    for (const label of forms) {
      for (const gap of [6, 14, 24]) {
        const distance = radius + gap;
        const centerX = x - label.width / 2;
        const centerY = y - label.height / 2;
        for (const shift of [0, -18, 18, -36, 36]) {
          consider(label, centerX + shift, y + distance, Math.abs(shift) * 0.19);
          consider(label, centerX + shift, y - distance - label.height, 3 + Math.abs(shift) * 0.19);
          consider(label, x + distance, centerY + shift, 5 + Math.abs(shift) * 0.19);
          consider(label, x - distance - label.width, centerY + shift, 5 + Math.abs(shift) * 0.19);
        }
      }
    }
    if (!best) {
      // Densely connected nodes can block all nearby placements. Search the remaining canvas.
      for (const label of forms) {
        for (let top = 4; top <= height - 4 - label.height; top += 4) {
          for (let left = 4; left <= width - 4 - label.width; left += 6) consider(label, left, top, 0);
        }
      }
    }
    if (!best) continue;
    occupied.push(best);
    // The parent is zoomed with the graph. Convert back to local offsets while keeping text in screen pixels.
    placements.set(node.slug, { ...best, x: (best.x - x) / scale, y: (best.y - y) / scale });
  }
  return placements;
}
