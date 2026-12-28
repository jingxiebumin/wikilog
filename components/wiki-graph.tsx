"use client";

import Link from "next/link";
import { ChevronDown, Minus, Plus, RotateCcw, Search, X } from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useRef, useState, type CSSProperties, type PointerEvent } from "react";
import type { PublishedWikiPage } from "@/lib/wiki/repository";
import {
  buildWikiGraphModel,
  filterWikiGraphNodes,
  focusWikiGraphNode,
  wikiGraphDefaultLabelSlugs,
  wikiGraphNodeDiameter,
  type WikiGraphTransform,
  type WikiGraphModel,
} from "@/lib/wiki/graph-model";
import { fitWikiGraphModel } from "@/lib/wiki/graph-layout";
import { GRAPH_LABEL_FONT_SIZE, GRAPH_LABEL_LINE_HEIGHT, placeWikiGraphLabels } from "@/lib/wiki/graph-labels";
import styles from "@/app/wiki/wiki.module.css";

type WikiGraphProps = { pages: PublishedWikiPage[]; initialSelectedSlug?: string; initialGraph?: WikiGraphModel };
type GraphStyle = CSSProperties & { [property: `--${string}`]: string | number };
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const estimateText = (text: string) => [...text].reduce((width, character) => width + (character.codePointAt(0)! < 256 ? 8 : 13), 0);

function curvePath(from: { x: number; y: number }, to: { x: number; y: number }, crossCategory: boolean) {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const distance = Math.hypot(dx, dy) || 1;
  const bend = crossCategory ? Math.min(56, distance * 0.16) : Math.min(13, distance * 0.1);
  const offsetX = -dy / distance * bend;
  const offsetY = dx / distance * bend;
  return `M ${from.x} ${from.y} C ${from.x + dx / 3 + offsetX} ${from.y + dy / 3 + offsetY}, ${to.x - dx / 3 + offsetX} ${to.y - dy / 3 + offsetY}, ${to.x} ${to.y}`;
}

export function WikiGraph({ pages, initialSelectedSlug, initialGraph }: WikiGraphProps) {
  const gradientPrefix = useId();
  const viewportRef = useRef<HTMLDivElement>(null);
  const controlsRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ pointerId: number; startX: number; startY: number; origin: WikiGraphTransform; moved: boolean } | undefined>(undefined);
  const ignoreCanvasClick = useRef(false);
  const [selectedSlug, setSelectedSlug] = useState(initialSelectedSlug);
  const [hoveredSlug, setHoveredSlug] = useState<string>();
  const [hoveredRelatedSlug, setHoveredRelatedSlug] = useState<string>();
  const [query, setQuery] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [transform, setTransform] = useState<WikiGraphTransform>({ x: 0, y: 0, scale: 1 });
  const baseGraph = useMemo(() => buildWikiGraphModel(pages), [pages]);
  const defaultLabels = useMemo(() => wikiGraphDefaultLabelSlugs(baseGraph.nodes), [baseGraph]);
  const [viewportSize, setViewportSize] = useState({ width: 0, height: 0, controls: undefined as { x: number; y: number; width: number; height: number } | undefined });
  const [measureText, setMeasureText] = useState(() => estimateText);
  const viewportSizeRef = useRef(viewportSize);
  const graph = useMemo(() => {
    if (!viewportSize.width && !viewportSize.height && initialGraph) return initialGraph;
    return fitWikiGraphModel(baseGraph, viewportSize.width || 1000, viewportSize.height || 600);
  }, [baseGraph, initialGraph, viewportSize.width, viewportSize.height]);
  const matchingNodes = useMemo(() => filterWikiGraphNodes(graph.nodes, query, "all"), [graph.nodes, query]);
  const matchingSlugs = useMemo(() => new Set(matchingNodes.map(({ slug }) => slug)), [matchingNodes]);
  const selected = graph.nodes.find(({ slug }) => slug === selectedSlug);
  const activeSlug = hoveredRelatedSlug ?? selectedSlug ?? hoveredSlug;
  const activeNode = graph.nodes.find(({ slug }) => slug === activeSlug);
  const activeSlugs = useMemo(() => new Set(activeNode ? [activeNode.slug, ...activeNode.relatedPages.map(({ slug }) => slug)] : []), [activeNode]);
  const labels = useMemo(() => placeWikiGraphLabels(graph, transform, defaultLabels, activeSlugs, measureText, viewportSize.controls), [graph, transform, defaultLabels, activeSlugs, measureText, viewportSize.controls]);
  const hubs = graph.nodes.filter((node) => node.degree > 0)
    .sort((left, right) => right.degree - left.degree || left.title.localeCompare(right.title, "zh-CN"))
    .slice(0, 5);

  const limitTransform = (next: WikiGraphTransform): WikiGraphTransform => {
    // Every point in the graph (including nodes at the edges) can reach the viewport center.
    const maxX = graph.width * next.scale / 2;
    const maxY = graph.height * next.scale / 2;
    return { ...next, x: clamp(next.x, -maxX, maxX), y: clamp(next.y, -maxY, maxY) };
  };
  const clearSelection = useCallback(() => {
    setSelectedSlug(undefined);
    setQuery("");
    setHoveredSlug(undefined);
    setHoveredRelatedSlug(undefined);
    setCategoryFilter("all");
  }, []);
  const resetCanvas = () => {
    setTransform({ x: 0, y: 0, scale: 1 });
    clearSelection();
    setCategoryFilter("all");
  };
  const updateZoom = useCallback((delta: number) => {
    setTransform((current) => {
      const scale = clamp(current.scale + delta, 1, 3);
      const ratio = scale / current.scale;
      return { x: current.x * ratio, y: current.y * ratio, scale };
    });
  }, []);

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const controls = controlsRef.current;
    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return;
      const next = {
        width: Math.round(entry.contentRect.width), height: Math.round(entry.contentRect.height),
        controls: controls ? { x: controls.offsetLeft, y: controls.offsetTop, width: controls.offsetWidth, height: controls.offsetHeight } : undefined,
      };
      if (next.width === viewportSizeRef.current.width && next.height === viewportSizeRef.current.height) return;
      viewportSizeRef.current = next;
      setViewportSize(next);
      setTransform({ x: 0, y: 0, scale: 1 });
    });
    observer.observe(viewport);
    return () => observer.disconnect();
  }, [pages.length]);

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport || typeof CanvasRenderingContext2D === "undefined") return;
    const context = document.createElement("canvas").getContext("2d");
    if (!context) return;
    let active = true;
    const setFont = () => {
      if (!active) return;
      context.font = "600 " + GRAPH_LABEL_FONT_SIZE + "px " + getComputedStyle(viewport).fontFamily;
      const widths = new Map<string, number>();
      setMeasureText(() => (text: string) => {
        const cached = widths.get(text);
        if (cached !== undefined) return cached;
        const width = context.measureText(text).width;
        widths.set(text, width);
        return width;
      });
    };
    setFont();
    void document.fonts?.ready.then(setFont);
    return () => { active = false; };
  }, [pages.length]);

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const handleWheel = (event: globalThis.WheelEvent) => {
      event.preventDefault();
      updateZoom(-event.deltaY * 0.001);
    };
    viewport.addEventListener("wheel", handleWheel, { passive: false });
    return () => viewport.removeEventListener("wheel", handleWheel);
  }, [updateZoom]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      clearSelection();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [clearSelection]);

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    ignoreCanvasClick.current = false;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, origin: transform, moved: false };
  };
  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;
    if (!drag.moved && Math.hypot(dx, dy) < 4) return;
    drag.moved = true;
    setTransform(limitTransform({ ...drag.origin, x: drag.origin.x + dx, y: drag.origin.y + dy }));
  };
  const endDrag = (event: PointerEvent<HTMLDivElement>) => {
    if (dragRef.current?.pointerId !== event.pointerId) return;
    ignoreCanvasClick.current = dragRef.current.moved;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    dragRef.current = undefined;
  };
  const selectNode = (slug: string, center: boolean) => {
    setHoveredRelatedSlug(undefined);
    setSelectedSlug(slug);
    setQuery("");
    if (center) setTransform((current) => focusWikiGraphNode(graph, slug, current));
  };
  const openTopic = (slug: string) => {
    window.open(`/wiki/${slug}`, "_blank", "noopener,noreferrer");
  };
  const searchResults = query.trim() ? matchingNodes.slice(0, 6) : [];
  const handleSearchKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== "Enter" || event.nativeEvent.isComposing || !searchResults[0]) return;
    event.preventDefault();
    selectNode(searchResults[0].slug, true);
  };
  const searchPanel = <div className={styles.panelSearchArea}>
    <label className={styles.panelSearch}><Search aria-hidden="true" size={16} /><span className={styles.srOnly}>搜索主题</span><input onChange={(event) => setQuery(event.target.value)} onKeyDown={handleSearchKeyDown} placeholder="搜索主题、标签…" type="search" value={query} /></label>
    {query.trim() ? <div className={styles.searchResults}>{searchResults.length ? searchResults.map((node) => <button key={node.slug} onClick={() => selectNode(node.slug, true)} title={node.title} type="button"><span>{node.title}</span><small>{node.category.name}</small></button>) : <p>没有匹配主题</p>}</div> : null}
  </div>;
  const detailScale = transform.scale > 0 ? 1 / transform.scale : 1;
  const layerStyle: GraphStyle = {
    "--graph-detail-scale": detailScale,
    "--graph-label-size": GRAPH_LABEL_FONT_SIZE + "px",
    "--graph-label-line-height": GRAPH_LABEL_LINE_HEIGHT + "px",
    width: graph.width, height: graph.height,
    transform: `translate(calc(-50% + ${transform.x}px), calc(-50% + ${transform.y}px)) scale(${transform.scale})`,
  };
  if (pages.length === 0) return <section aria-label="知识图谱浏览器" className={styles.graphPage}><p className={styles.empty}>暂时没有已发布的 Wiki 主题。</p></section>;

  return (
    <section aria-label="知识图谱浏览器" className={styles.graphPage}>
      <div className={styles.graphWorkspace}>
        <div className={styles.graphCanvas}>
          <div aria-label="已发布 Wiki 主题知识图谱" className={styles.graphViewport} onClick={(event) => {
            const wasDrag = ignoreCanvasClick.current;
            ignoreCanvasClick.current = false;
            if (!wasDrag && event.target instanceof Element && !event.target.closest("button")) clearSelection();
          }} onPointerDown={handlePointerDown} onPointerMove={handlePointerMove} onPointerUp={endDrag} onPointerCancel={endDrag} ref={viewportRef} role="group" tabIndex={0}>
            <div aria-hidden="true" className={styles.canvasWash} />
            <div className={styles.graphLayer} style={layerStyle}>
              <svg aria-hidden="true" className={styles.clusterLayer} height={graph.height} width={graph.width}>
                {graph.clusters.map((cluster) => <path className={categoryFilter !== "all" && categoryFilter !== cluster.category.slug ? styles.clusterMuted : undefined}
                  d={cluster.outline} fill={cluster.category.cluster} key={cluster.category.slug} stroke={cluster.category.color} strokeOpacity={0.19} />)}
              </svg>
              {graph.clusters.map((cluster) => <span aria-hidden="true" className={[styles.clusterLabel, categoryFilter !== "all" && categoryFilter !== cluster.category.slug ? styles.clusterMuted : ""].join(" ")}
                key={cluster.category.slug} style={{ left: cluster.labelX, top: cluster.labelY, color: cluster.category.color }}>{cluster.category.name}</span>)}
              <svg aria-hidden="true" className={styles.edges} height={graph.height} viewBox={`0 0 ${graph.width} ${graph.height}`} width={graph.width}>
                <defs>
                  {graph.edges.map((edge, index) => edge.crossCategory && (
                    <linearGradient id={`${gradientPrefix}-gradient-${index}`} gradientUnits="userSpaceOnUse" key={edge.key}
                      x1={edge.from.x} y1={edge.from.y} x2={edge.to.x} y2={edge.to.y}>
                      <stop offset="0%" stopColor={edge.from.category.color} />
                      <stop offset="100%" stopColor={edge.to.category.color} />
                    </linearGradient>
                  ))}
                </defs>
                {graph.edges.map((edge, index) => {
                  const active = edge.from.slug === activeSlug || edge.to.slug === activeSlug;
                  const filtered = !matchingSlugs.has(edge.from.slug) || !matchingSlugs.has(edge.to.slug) ||
                    (categoryFilter !== "all" && (categoryFilter !== edge.from.category.slug || categoryFilter !== edge.to.category.slug));
                  const muted = activeSlug ? !active : filtered;
                  const distance = Math.hypot(edge.from.x - edge.to.x, edge.from.y - edge.to.y);
                  const idleOpacity = edge.crossCategory ? clamp(0.18 - distance / Math.hypot(graph.width, graph.height) * 0.26, 0.055, 0.15) : 0.14;
                  const edgeStroke = edge.crossCategory ? `url(#${gradientPrefix}-gradient-${index})` : "#94a3b8";
                  return <path className={[styles.edge, edge.crossCategory ? styles.edgeCrossCategory : "", active ? styles.edgeActive : "", muted ? styles.edgeMuted : ""].join(" ")}
                    d={edge.path ?? curvePath(edge.from, edge.to, edge.crossCategory)} key={edge.key} stroke={edgeStroke} style={{ "--edge-idle-opacity": idleOpacity } as GraphStyle} />;
                })}
              </svg>
              {graph.nodes.map((node) => {
                const focused = activeSlugs.has(node.slug);
                const dimmed = activeSlug ? !focused : !matchingSlugs.has(node.slug) ||
                  (categoryFilter !== "all" && categoryFilter !== node.category.slug);
                const isolated = node.degree === 0;
                const bridge = node.bridgeCategories.length > 0;
                const hub = node.tier === "high";
                const isSelected = selectedSlug === node.slug;
                const label = labels.get(node.slug);
                const diameter = wikiGraphNodeDiameter(node.degree, node.tier, bridge);
                const nodeStyle: GraphStyle = {
                  "--node-size": `${bridge ? diameter / Math.SQRT2 : diameter}px`,
                  "--node-color": node.category.color,
                  "--node-pale": node.category.pale,
                };
                return <span className={[styles.nodeWrap, dimmed ? styles.dimmedNode : ""].join(" ")} key={node.slug} style={{ left: node.x, top: node.y }}>
                  <button
                    aria-label={`选中主题：${node.title}`} aria-pressed={isSelected}
                    className={[styles.node, bridge ? styles.bridgeNode : "", isolated ? styles.isolatedNode : "", hub ? styles.hubNode : "", isSelected ? styles.selectedNode : ""].join(" ")}
                    onClick={() => selectNode(node.slug, false)} onDoubleClick={() => openTopic(node.slug)}
                    onFocus={(event) => { if (event.currentTarget.matches(":focus-visible")) setHoveredSlug(node.slug); }}
                    onBlur={() => setHoveredSlug((current) => current === node.slug ? undefined : current)}
                    onMouseEnter={() => setHoveredSlug(node.slug)} onMouseLeave={() => setHoveredSlug(undefined)}
                    onPointerDown={(event) => event.stopPropagation()} style={nodeStyle} type="button" />
                  {label ? <span aria-hidden="true" className={styles.nodeLabel} onClick={(event) => { event.stopPropagation(); selectNode(node.slug, false); }} onDoubleClick={(event) => { event.stopPropagation(); openTopic(node.slug); }} onMouseEnter={() => setHoveredSlug(node.slug)} onMouseLeave={() => setHoveredSlug(undefined)} onPointerDown={(event) => event.stopPropagation()} style={{ left: label.x, top: label.y, width: label.width }}>{label.lines.map((line, index) => <span key={line + index}>{line}</span>)}</span> : null}
                </span>;
              })}
            </div>
          </div>
          <div className={styles.floatingControls} ref={controlsRef}>
            <button aria-label="重置位置" onClick={resetCanvas} title="重置位置" type="button"><RotateCcw size={15} /></button>

            <button aria-label="缩小" onClick={() => updateZoom(-0.1)} title="缩小" type="button"><Minus size={15} /></button>
            <span aria-live="polite">{Math.round(transform.scale * 100)}%</span>
            <button aria-label="放大" onClick={() => updateZoom(0.1)} title="放大" type="button"><Plus size={15} /></button>
          </div>
        </div>

        <aside aria-label={selected ? `${selected.title}主题详情` : "图谱概览"} className={styles.sidePanel}>
          {searchPanel}
          <div className={styles.panelContent} key={selected?.slug}>
            {selected ? <>
                <div className={styles.panelHeading}><div><span className={styles.panelEyebrow}>主题详情</span><h2>{selected.title}</h2></div><button aria-label="关闭主题详情" className={styles.closeButton} onClick={clearSelection} title="关闭" type="button"><X size={16} /></button></div>
                <div className={styles.detailMeta}>
                  <span className={styles.categoryChip} style={{ color: selected.category.color, background: selected.category.pale }}><i style={{ background: selected.category.color }} />{selected.category.name}</span>
                  {selected.degree === 0 ? <span className={styles.tagChip}>未关联</span> : null}
                  {selected.tags.filter((tag) => tag !== selected.category.name).map((tag) => <span className={styles.tagChip} key={tag}>{tag}</span>)}
                </div>
                {selected.bridgeCategories.length ? <p className={styles.bridgeNote}>桥接分类：{selected.bridgeCategories.join("、")}</p> : null}
                <p className={styles.summary}>{selected.summary}</p>
                <div className={styles.detailStats}><span>相关主题<strong>{selected.degree}</strong></span><span>关联文章<strong>{selected.sources.length}</strong></span></div>
                <section className={styles.panelSection}>
                  <h3>相关主题</h3>
                  {selected.relatedPages.length ? <ul className={styles.relatedTopics}>{selected.relatedPages.map((related) => <li key={related.slug}>
                    <button onClick={() => selectNode(related.slug, true)} onMouseEnter={() => setHoveredRelatedSlug(related.slug)} onMouseLeave={() => setHoveredRelatedSlug(undefined)} title={related.title} type="button">
                      <span className={styles.rowTitle}>{related.title}</span>
                    </button>
                  </li>)}</ul> : <p className={styles.noItems}>暂无相关主题</p>}
                </section>
                <details className={styles.panelSection}>
                  <summary className={styles.articleDisclosure}>关联文章 {selected.sources.length}<ChevronDown aria-hidden="true" size={15} /></summary>
                  {selected.sources.length ? <ul>{selected.sources.map((source) => <li key={source.articleVersionId}>
                    <Link href={`/articles/${source.articleSlug}`} rel="noopener" target="_blank" title={source.articleTitle}>
                      <span className={styles.rowTitle}>{source.articleTitle}</span><span aria-hidden="true">↗</span>
                    </Link>
                  </li>)}</ul> : <p className={styles.noItems}>暂无关联文章</p>}
                </details>
            </> : <>
                <div className={styles.panelHeading}><div><span className={styles.panelEyebrow}>图谱概览</span><h2>知识网络</h2></div></div>
                <div className={styles.overviewStats}><div><strong>{graph.stats.nodes}</strong><span>节点</span></div><div><strong>{graph.stats.connections}</strong><span>连接</span></div><div><strong>{graph.stats.articles}</strong><span>关联文章</span></div></div>
                <section className={styles.panelSection}><h3>分类分布</h3><ul className={styles.categoryList}>{graph.clusters.map((cluster) => <li key={cluster.category.slug}><button aria-pressed={categoryFilter === cluster.category.slug} onClick={() => setCategoryFilter((current) => current === cluster.category.slug ? "all" : cluster.category.slug)} type="button"><span className={styles.categoryName}><i style={{ background: cluster.category.color }} />{cluster.category.name}</span><strong>{cluster.count}</strong></button></li>)}</ul></section>
                <section className={styles.panelSection}>
                  <h3>枢纽节点 {hubs.length > 0 ? <span>Top {hubs.length}</span> : null}</h3>
                  {hubs.length ? <ol className={styles.hubList}>{hubs.map((node) => <li key={node.slug}>
                    <button onClick={() => selectNode(node.slug, true)} title={node.title} type="button">
                      <span className={styles.rowTitle}>{node.title}</span><strong>{node.degree}</strong>
                    </button>
                  </li>)}</ol> : <p className={styles.noItems}>暂无有连接的主题</p>}
                </section>
                <p className={styles.legend}><span className={styles.legendShape}>●</span> 普通主题　<span className={styles.legendShape}>◆</span> 桥接主题：连接多个分类　<span className={styles.legendDashed}>○</span> 未关联</p>
            </>}
          </div>
          {selected ? <div className={styles.panelFooter}>
            <Link className={styles.visitTopic} href={`/wiki/${selected.slug}`} rel="noopener" target="_blank">查看主题详情 <span aria-hidden="true">→</span></Link>
          </div> : null}
        </aside>
      </div>
    </section>
  );
}
