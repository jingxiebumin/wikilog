import { wikiGraphNodeDiameter, type GraphCategory, type WikiGraphData, type WikiGraphModel } from "./graph-model";

type Point = { x: number; y: number };
type Box = { left: number; top: number; right: number; bottom: number };
type Group = { box: Box; center: Point; spacing: number; maxDegree: number };
type Body = Point & { radius: number; vx: number; vy: number; group: Group; degree: number };
const clamp = (value: number, min: number, max: number) => min > max ? (min + max) / 2 : Math.max(min, Math.min(value, max));

function categorySlot({ slug, name }: GraphCategory) {
  const value = slug + " " + name;
  if (/(?:^|[^a-z])ai(?:$|[^a-z])|artificial.?intelligence/i.test(value)) return 0;
  if (/frontend/i.test(value)) return 1;
  if (/backend/i.test(value)) return 2;
  if (/reading/i.test(value)) return 3;
  return -1;
}

function clusterSlots(clusters: WikiGraphData["clusters"]) {
  const slots = new Map<string, number>();
  const used = new Set<number>();
  for (const { category } of clusters) {
    const slot = categorySlot(category);
    if (slot < 0 || used.has(slot)) continue;
    slots.set(category.slug, slot);
    used.add(slot);
  }
  let slot = 0;
  for (const { category } of clusters) {
    if (slots.has(category.slug)) continue;
    while (used.has(slot)) slot++;
    slots.set(category.slug, slot++);
  }
  return slots;
}

function moveInsideGroup(body: Body, inset = 25) {
  const { left, right, top, bottom } = body.group.box;
  const margin = body.radius + inset;
  body.x = clamp(body.x, left + margin, right - margin);
  body.y = clamp(body.y, top + margin, bottom - margin);
}

function direction(a: Point, b: Point) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const distance = Math.hypot(dx, dy);
  return distance > 0.0001 ? { x: dx / distance, y: dy / distance, distance } : { x: 1, y: 0, distance: 0 };
}

function applyPair(a: Body, b: Body, x: number, y: number) {
  a.vx += x;
  a.vy += y;
  b.vx -= x;
  b.vy -= y;
}

function settle(bodies: Body[], links: { from: Body; to: Body; crossCategory: boolean }[]) {
  for (let step = 0; step < 150; step++) {
    for (const body of bodies) {
      // Hubs have stronger centering. Sparse nodes can drift to the perimeter.
      const centering = 0.023 + 0.056 * (body.degree / body.group.maxDegree) ** 2;
      body.vx = body.vx * 0.66 + (body.group.center.x - body.x) * centering;
      body.vy = body.vy * 0.66 + (body.group.center.y - body.y) * centering;
    }
    for (const { from, to, crossCategory } of links) {
      const { x, y, distance } = direction(from, to);
      const restLength = (from.group.spacing + to.group.spacing) / 2;
      const pull = crossCategory ? Math.min(1.7, distance * 0.007) : (distance - restLength) * 0.072;
      applyPair(from, to, x * pull, y * pull);
    }
    for (let i = 0; i < bodies.length; i++) {
      const a = bodies[i];
      for (let j = i + 1; j < bodies.length; j++) {
        const b = bodies[j];
        const { x, y, distance } = direction(a, b);
        const minimum = a.radius + b.radius + 9;
        const range = a.group === b.group ? Math.max(minimum, a.group.spacing * 1.4) : minimum;
        if (distance >= range) continue;
        const push = (range - distance) * 0.09 + Math.max(0, minimum - distance) * 0.31;
        applyPair(a, b, -x * push, -y * push);
      }
    }
    const speed = 5 * (1 - step / 150) + 0.5;
    for (const body of bodies) {
      body.x += clamp(body.vx, -speed, speed);
      body.y += clamp(body.vy, -speed, speed);
      moveInsideGroup(body);
    }
  }

  // Resolve the remaining close contacts without relying on the force equilibrium.
  for (let step = 0; step < 24; step++) {
    for (let i = 0; i < bodies.length; i++) {
      const a = bodies[i];
      for (let j = i + 1; j < bodies.length; j++) {
        const b = bodies[j];
        const { x, y, distance } = direction(a, b);
        const correction = (a.radius + b.radius + 5 - distance) / 2;
        if (correction <= 0) continue;
        a.x -= x * correction;
        a.y -= y * correction;
        b.x += x * correction;
        b.y += y * correction;
        moveInsideGroup(a, 5);
        moveInsideGroup(b, 5);
      }
    }
  }
}

function convexHull(points: Point[]) {
  const sorted = points.sort((a, b) => a.x - b.x || a.y - b.y);
  const half = (items: Point[]) => {
    const result: Point[] = [];
    for (const point of items) {
      while (result.length >= 2) {
        const a = result[result.length - 2];
        const b = result[result.length - 1];
        if ((b.x - a.x) * (point.y - a.y) > (b.y - a.y) * (point.x - a.x)) break;
        result.pop();
      }
      result.push(point);
    }
    return result.slice(0, -1);
  };
  return [...half(sorted), ...half(sorted.reverse())];
}

function envelope(bodies: Body[], box: Box, padding: number) {
  return convexHull(bodies.flatMap(({ x, y, radius }) => Array.from({ length: 8 }, (_, index) => {
    const angle = (index + 0.5) * Math.PI / 4;
    const reach = (radius + padding) / Math.cos(Math.PI / 8);
    return {
      x: clamp(x + Math.cos(angle) * reach, box.left, box.right),
      y: clamp(y + Math.sin(angle) * reach, box.top, box.bottom),
    };
  })));
}

function edgePath(from: Point, to: Point, crossCategory: boolean) {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const distance = Math.hypot(dx, dy) || 1;
  const bend = crossCategory ? Math.min(56, distance * 0.16) : Math.min(13, distance * 0.1);
  const offsetX = -dy / distance * bend;
  const offsetY = dx / distance * bend;
  const values = [
    from.x, from.y,
    from.x + dx / 3 + offsetX, from.y + dy / 3 + offsetY,
    to.x - dx / 3 + offsetX, to.y - dy / 3 + offsetY,
    to.x, to.y,
  ].map((value) => Number(value.toFixed(4)));
  return "M " + values[0] + " " + values[1] + " C " + values[2] + " " + values[3] + ", " + values[4] + " " + values[5] + ", " + values[6] + " " + values[7];
}

function roundedOutline(points: Point[]) {
  const towards = (a: Point, b: Point) => {
    const { x, y, distance } = direction(a, b);
    const amount = Math.min(9, distance * 0.35);
    return [a.x + x * amount, a.y + y * amount].join(" ");
  };
  const segments = points.map((point, index) => {
    const before = towards(point, points[(index + points.length - 1) % points.length]);
    const after = towards(point, points[(index + 1) % points.length]);
    return [index ? "L" : "M", before, "Q", point.x, point.y, after].join(" ");
  });
  return segments.join(" ") + " Z";
}

export function fitWikiGraphModel(data: WikiGraphData, width: number, height: number): WikiGraphModel {
  const slots = clusterSlots(data.clusters);
  const rows = Math.max(2, Math.ceil((Math.max(0, ...slots.values()) + 1) / 2));
  const marginX = Math.min(70, width * (width < 560 ? 0.035 : 0.095));
  const marginY = Math.min(85, height * (height < 440 ? 0.035 : 0.135));
  const cellWidth = (width - 2 * marginX) / 2;
  const cellHeight = (height - 2 * marginY) / rows;
  const gap = Math.min(22, cellWidth * 0.10, cellHeight * 0.12);
  const groups = new Map(data.clusters.map(({ category, count }) => {
    const slot = slots.get(category.slug)!;
    const x = marginX + (slot % 2) * cellWidth;
    const y = marginY + Math.floor(slot / 2) * cellHeight;
    const box = { left: x + gap / 2, top: y + gap / 2, right: x + cellWidth - gap / 2, bottom: y + cellHeight - gap / 2 };
    const center = { x: x + cellWidth / 2, y: y + cellHeight / 2 };
    const spacing = clamp(Math.sqrt((cellWidth - gap) * (cellHeight - gap) / count) * 0.68, 32, 96);
    return [category.slug, { box, center, spacing, maxDegree: 1, bodies: [] as Body[] }];
  }));
  const bodies = new Map(data.nodes.map((node) => {
    const group = groups.get(node.category.slug)!;
    group.maxDegree = Math.max(group.maxDegree, node.degree);
    // Ordered topics start in a sunflower pattern with the local hubs near the center.
    const index = group.bodies.length;
    const angle = index * Math.PI * (3 - Math.sqrt(5)) + 0.4;
    const offset = Math.sqrt(index) * group.spacing * 0.47;
    const body = {
      group, degree: node.degree, radius: wikiGraphNodeDiameter(node.degree, node.tier, node.bridgeCategories.length > 0) / 2,
      x: group.center.x + Math.cos(angle) * offset, y: group.center.y + Math.sin(angle) * offset, vx: 0, vy: 0,
    };
    group.bodies.push(body);
    moveInsideGroup(body);
    return [node.slug, body];
  }));
  settle([...bodies.values()], data.edges.map(({ from, to, crossCategory }) => ({ from: bodies.get(from.slug)!, to: bodies.get(to.slug)!, crossCategory })));

  const nodes = data.nodes.map((node) => {
    const { x, y } = bodies.get(node.slug)!;
    return { ...node, x, y };
  });
  const bySlug = new Map(nodes.map((node) => [node.slug, node]));
  const clusters = data.clusters.map((cluster) => {
    const { bodies, box, center } = groups.get(cluster.category.slug)!;
    // Disjoint cells bound even the outer hull points and keep other groups' nodes outside.
    const points = envelope(bodies, box, 19);
    const top = Math.min(...points.map(({ y }) => y));
    return { ...cluster, outline: roundedOutline(points), labelX: center.x, labelY: top - 7 };
  });
  return { ...data, nodes, clusters, width, height, edges: data.edges.map((edge) => { const from = bySlug.get(edge.from.slug)!; const to = bySlug.get(edge.to.slug)!; return { ...edge, from, to, path: edgePath(from, to, edge.crossCategory) }; }) };
}
