"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Maximize2, Minus, Plus, RotateCcw, Search, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent } from "react";
import type { PublishedWikiPage } from "@/lib/wiki/repository";
import { buildWikiGraphModel, filterWikiGraphNodes, focusWikiGraphNode, isWikiGraphLabelVisible, transitionGraphSelection, transitionWikiGraphView } from "@/lib/wiki/graph-model";
import styles from "@/app/wiki/wiki.module.css";

type WikiGraphProps = { pages: PublishedWikiPage[]; initialSelectedSlug?: string };
type Transform = { x: number; y: number; scale: number };

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

function curvePath(from: { x: number; y: number }, to: { x: number; y: number }) {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const direction = dx >= 0 ? 1 : -1;
  const bend = Math.max(45, Math.abs(dx) * 0.28);
  return `M ${from.x} ${from.y} C ${from.x + bend * direction} ${from.y + dy * 0.16}, ${to.x - bend * direction} ${to.y - dy * 0.16}, ${to.x} ${to.y}`;
}

export function WikiGraph({ pages, initialSelectedSlug }: WikiGraphProps) {
  const router = useRouter();
  const viewportRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ pointerId: number; startX: number; startY: number; origin: Transform } | undefined>(undefined);
  const [selectedSlug, setSelectedSlug] = useState(initialSelectedSlug);
  const [hoveredSlug, setHoveredSlug] = useState<string>();
  const [query, setQuery] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [viewportSize, setViewportSize] = useState({ width: 1, height: 1 });
  const [transform, setTransform] = useState<Transform>({ x: 0, y: 0, scale: 1 });
  const graph = useMemo(() => buildWikiGraphModel(pages), [pages]);
  const matchingNodes = useMemo(() => filterWikiGraphNodes(graph.nodes, query, categoryFilter), [graph.nodes, query, categoryFilter]);
  const matchingSlugs = useMemo(() => new Set(matchingNodes.map(({ slug }) => slug)), [matchingNodes]);
  const selected = graph.nodes.find(({ slug }) => slug === selectedSlug);
  const activeSlug = selectedSlug ?? hoveredSlug;
  const hubs = [...graph.nodes].sort((left, right) => right.degree - left.degree || left.title.localeCompare(right.title, "zh-CN")).slice(0, 5);

  const limitTransform = (next: Transform): Transform => {
    const maxX = Math.max(0, (graph.width * next.scale - viewportSize.width) / 2 + 12);
    const maxY = Math.max(0, (graph.height * next.scale - viewportSize.height) / 2 + 12);
    return { ...next, x: clamp(next.x, -maxX, maxX), y: clamp(next.y, -maxY, maxY) };
  };
  const fitCanvas = useCallback(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const width = viewport.clientWidth;
    const height = viewport.clientHeight;
    setViewportSize({ width, height });
    setTransform({ x: 0, y: 0, scale: clamp(Math.min((width - 32) / graph.width, (height - 32) / graph.height), 0.15, 1) });
  }, [graph.height, graph.width]);
  const resetCanvas = () => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const scale = clamp(Math.min((viewport.clientWidth - 32) / graph.width, (viewport.clientHeight - 32) / graph.height), 0.15, 1);
    setTransform({ x: 0, y: 0, scale });
    const resetView = transitionWikiGraphView({ selectedSlug, categoryFilter }, { type: "reset" });
    setSelectedSlug(resetView.selectedSlug);
    setCategoryFilter(resetView.categoryFilter);
  };
  const updateZoom = (delta: number) => setTransform((current) => limitTransform({ ...current, scale: clamp(current.scale + delta, 0.15, 1.5) }));

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const observer = new ResizeObserver(fitCanvas);
    observer.observe(viewport);
    fitCanvas();
    return () => observer.disconnect();
  }, [fitCanvas]);

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const handleWheel = (event: globalThis.WheelEvent) => {
      event.preventDefault();
      setTransform((current) => {
        const nextScale = clamp(current.scale - event.deltaY * 0.001, 0.15, 1.5);
        const maxX = Math.max(0, (graph.width * nextScale - viewport.clientWidth) / 2 + 12);
        const maxY = Math.max(0, (graph.height * nextScale - viewport.clientHeight) / 2 + 12);
        return { scale: nextScale, x: clamp(current.x, -maxX, maxX), y: clamp(current.y, -maxY, maxY) };
      });
    };
    viewport.addEventListener("wheel", handleWheel, { passive: false });
    return () => viewport.removeEventListener("wheel", handleWheel);
  }, [graph.height, graph.width]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setSelectedSlug((current) => transitionWikiGraphView({ selectedSlug: current, categoryFilter }, { type: "escape" }).selectedSlug);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [categoryFilter]);

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, origin: transform };
  };
  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    setTransform(limitTransform({ ...drag.origin, x: drag.origin.x + event.clientX - drag.startX, y: drag.origin.y + event.clientY - drag.startY }));
  };
  const endDrag = (event: PointerEvent<HTMLDivElement>) => {
    if (dragRef.current?.pointerId !== event.pointerId) return;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    dragRef.current = undefined;
  };
  const clearSelection = () => setSelectedSlug((current) => transitionGraphSelection(current, { type: "clear" }));
  const selectNode = (slug: string, center = true) => {
    setSelectedSlug((current) => transitionGraphSelection(current, { type: "select", slug }));
    if (center) setTransform((current) => limitTransform(focusWikiGraphNode(graph, slug, current)));
  };
  const searchResults = matchingNodes.slice(0, 6);
  const handleSearchKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== "Enter" || !searchResults[0]) return;
    event.preventDefault();
    selectNode(searchResults[0].slug);
  };
  const searchPanel = <div className={styles.panelSearchArea}>
    <label className={styles.panelSearch}><Search aria-hidden="true" size={16} /><span className={styles.srOnly}>搜索主题</span><input onChange={(event) => setQuery(event.target.value)} onKeyDown={handleSearchKeyDown} placeholder="搜索主题、标签…" type="search" value={query} /></label>
    {query.trim() ? <div className={styles.searchResults}>{searchResults.length ? searchResults.map((node) => <button key={node.slug} onClick={() => selectNode(node.slug)} title={node.title} type="button"><span>{node.title}</span><small>{node.category.name}</small></button>) : <p>没有匹配主题</p>}</div> : null}
  </div>;
  const layerStyle: CSSProperties = {
    width: graph.width, height: graph.height,
    transform: `translate(calc(-50% + ${transform.x}px), calc(-50% + ${transform.y}px)) scale(${transform.scale})`,
  };

  if (pages.length === 0) return <p className={styles.empty}>暂时没有已发布的 Wiki 主题。</p>;

  return (
    <section aria-label="知识图谱浏览器" className={styles.graphPage}>
      <div className={styles.graphWorkspace}>
        <div className={styles.graphCanvas}>
          <div aria-label="已发布 Wiki 主题知识图谱" className={styles.graphViewport} onClick={(event) => { const target = event.target; if (!(target instanceof Element) || !target.closest("button")) clearSelection(); }} onPointerDown={handlePointerDown} onPointerMove={handlePointerMove} onPointerUp={endDrag} onPointerCancel={endDrag} ref={viewportRef} role="group" tabIndex={0}>
            <div aria-hidden="true" className={styles.canvasWash} />
            <div className={styles.graphLayer} style={layerStyle}>
              {graph.clusters.map((cluster) => <div aria-hidden="true" className={[styles.cluster, categoryFilter !== "all" && categoryFilter !== cluster.category.slug ? styles.clusterMuted : ""].join(" ")} data-label={cluster.category.name} key={cluster.category.slug} style={{ left: cluster.x, top: cluster.y, width: cluster.width, height: cluster.height, borderColor: `${cluster.category.color}32`, background: cluster.category.pale }} />)}
              <svg aria-hidden="true" className={styles.edges} height={graph.height} viewBox={`0 0 ${graph.width} ${graph.height}`} width={graph.width}>
                <defs>
                  {graph.edges.filter((edge) => edge.crossCategory).map((edge) => <linearGradient id={`edge-gradient-${edge.key.replaceAll(":", "-")}`} key={edge.key} x1="0%" x2="100%" y1="0%" y2="0%"><stop offset="0%" stopColor={edge.from.category.color} /><stop offset="100%" stopColor={edge.to.category.color} /></linearGradient>)}
                </defs>
                {graph.edges.map((edge) => {
                  const active = activeSlug ? edge.from.slug === activeSlug || edge.to.slug === activeSlug : false;
                  const muted = Boolean(activeSlug) && !active;
                  const filtered = !matchingSlugs.has(edge.from.slug) || !matchingSlugs.has(edge.to.slug);
                  const edgeClass = active ? styles.edgeActive : muted || filtered ? styles.edgeMuted : edge.crossCategory ? styles.edgeCrossCategory : styles.edge;
                  const edgeStroke = edge.crossCategory && !active ? `url(#edge-gradient-${edge.key.replaceAll(":", "-")})` : undefined;
                  return <path className={edgeClass} d={curvePath(edge.from, edge.to)} key={edge.key} stroke={edgeStroke} />;
                })}
              </svg>
              {graph.nodes.map((node) => {
                const adjacent = activeSlug ? graph.nodes.find(({ slug }) => slug === activeSlug)?.relatedPages.some(({ slug }) => slug === node.slug) || node.relatedPages.some(({ slug }) => slug === activeSlug) : false;
                const focused = activeSlug === node.slug || adjacent;
                const dimmed = (Boolean(activeSlug) && !focused) || !matchingSlugs.has(node.slug);
                const hub = node.degree >= 3;
                const showLabel = isWikiGraphLabelVisible({ bridge: node.bridgeCategories.length > 0, hub, focused, scale: transform.scale });
                const nodeSize = Math.min(76, 34 + node.degree * 7);
                const shapeClass = node.degree === 0 ? styles.isolatedNode : node.bridgeCategories.length ? styles.bridgeNode : styles.roundNode;
                const nodeStyle: CSSProperties = { width: nodeSize, height: nodeSize, borderColor: node.category.color, background: hub ? node.category.color : undefined, color: hub ? "white" : node.category.color, transform: `translate(-50%, -50%) rotate(${node.bridgeCategories.length ? 45 : 0}deg) scale(${selectedSlug === node.slug ? 1.12 : 1})` };
                return <span className={[styles.nodeWrap, dimmed ? styles.dimmedNode : ""].join(" ")} key={node.slug} style={{ left: node.x, top: node.y }}>
                  <button aria-label={`选中主题：${node.title}`} aria-pressed={selectedSlug === node.slug} className={[styles.node, shapeClass, hub ? styles.hubNode : "", selectedSlug === node.slug ? styles.selectedNode : ""].join(" ")} onClick={() => selectNode(node.slug)} onDoubleClick={() => router.push(`/wiki/${node.slug}`)} onFocus={() => setHoveredSlug(node.slug)} onMouseEnter={() => setHoveredSlug(node.slug)} onMouseLeave={() => setHoveredSlug(undefined)} onPointerDown={(event) => event.stopPropagation()} style={nodeStyle} title={`${node.title} · ${node.summary}`} type="button">
                    <span className={styles.nodeShapeMark} aria-hidden="true" />
                  </button>
                  {showLabel ? <span className={styles.nodeLabel} style={{ "--node-label-offset": `${nodeSize / 2 + 9}px` } as CSSProperties} title={`${node.title} · ${node.summary}`}>{node.title}</span> : null}
                  {hoveredSlug === node.slug ? <span className={styles.nodeTooltip} role="tooltip"><strong>{node.title}</strong><span>{node.summary}</span></span> : null}
                </span>;
              })}
            </div>
          </div>
          <div className={styles.floatingControls}>
            <button aria-label="重置位置" onClick={resetCanvas} title="重置位置" type="button"><RotateCcw size={15} /></button>
            <button aria-label="适应画布" onClick={fitCanvas} title="适应画布" type="button"><Maximize2 size={15} /></button>
            <button aria-label="缩小" onClick={() => updateZoom(-0.1)} title="缩小" type="button"><Minus size={15} /></button>
            <span aria-live="polite">{Math.round(transform.scale * 100)}%</span>
            <button aria-label="放大" onClick={() => updateZoom(0.1)} title="放大" type="button"><Plus size={15} /></button>
          </div>
        </div>

        <aside aria-label={selected ? `${selected.title}主题详情` : "图谱概览"} className={styles.sidePanel}>
          {selected ? <div className={styles.detailPanel}>
            {searchPanel}
            <div className={styles.panelHeading}><div><span className={styles.panelEyebrow}>主题详情</span><h2>{selected.title}</h2></div><button aria-label="关闭主题详情" className={styles.closeButton} onClick={clearSelection} title="关闭" type="button"><X size={16} /></button></div>
            <div className={styles.detailMeta}><span className={styles.categoryChip} style={{ color: selected.category.color, background: selected.category.pale }}><i style={{ background: selected.category.color }} />{selected.category.name}</span>{selected.tags.map((tag) => <span className={styles.tagChip} key={tag}>{tag}</span>)}</div>
            {selected.bridgeCategories.length ? <p className={styles.bridgeNote}>桥接分类：{selected.bridgeCategories.join("、")}</p> : null}
            <p className={styles.summary}>{selected.summary}</p>
            <div className={styles.detailStats}><span>相关主题<strong>{selected.degree}</strong></span><span>关联文章<strong>{selected.sources.length}</strong></span></div>
            <section className={styles.panelSection}><h3>相关主题</h3>{selected.relatedPages.length ? <ul>{selected.relatedPages.map((related) => <li key={related.slug}><button onClick={() => selectNode(related.slug)} title={related.title} type="button"><span>{related.title}</span><span>→</span></button></li>)}</ul> : <p className={styles.noItems}>暂无相关主题</p>}</section>
            <section className={styles.panelSection}><h3>关联文章</h3>{selected.sources.length ? <ul>{selected.sources.map((source) => <li key={source.articleVersionId}><Link href={`/articles/${source.articleSlug}`}>{source.articleTitle}<span>↗</span></Link></li>)}</ul> : <p className={styles.noItems}>暂无关联文章</p>}</section>
            <Link className={styles.visitTopic} href={`/wiki/${selected.slug}`}>查看主题详情 <span aria-hidden="true">→</span></Link>
          </div> : <div className={styles.overviewPanel}>
            {searchPanel}
            <div className={styles.panelHeading}><div><span className={styles.panelEyebrow}>图谱概览</span><h2>知识网络</h2></div></div>
            <div className={styles.overviewStats}><div><strong>{graph.stats.nodes}</strong><span>节点</span></div><div><strong>{graph.stats.connections}</strong><span>连接</span></div><div><strong>{graph.stats.articles}</strong><span>关联文章</span></div></div>
            <section className={styles.panelSection}><h3>分类分布 <span>点击高亮集群</span></h3><ul className={styles.categoryList}>{graph.clusters.map((cluster) => <li key={cluster.category.slug}><button aria-pressed={categoryFilter === cluster.category.slug} onClick={() => setCategoryFilter((current) => current === cluster.category.slug ? "all" : cluster.category.slug)} type="button"><span className={styles.categoryName}><i style={{ background: cluster.category.color }} />{cluster.category.name}</span><strong>{cluster.count}</strong></button></li>)}</ul></section>
            <section className={styles.panelSection}><h3>枢纽节点 <span>Top 5</span></h3><ol className={styles.hubList}>{hubs.map((node) => <li key={node.slug}><button onClick={() => selectNode(node.slug)} type="button"><span>{node.title}</span><strong>{node.degree}</strong></button></li>)}</ol></section>
            <p className={styles.legend}><span className={styles.legendShape}>●</span> 普通主题　<span className={styles.legendShape}>◆</span> 桥接主题：连接多个分类　<span className={styles.legendDashed}>○</span> 未关联　<span className={styles.legendColor}>●</span> 分类颜色</p>
            <p className={styles.instructions}>点击选中 · 双击查看详情 · 拖拽平移 · 滚轮缩放 · Esc 返回概览</p>
          </div>}
        </aside>
      </div>
    </section>
  );
}
