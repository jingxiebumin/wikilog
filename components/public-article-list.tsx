"use client";

import Link from "next/link";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { Bookmark, BookOpenText, Clock3 } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "@/components/toast";
import type { Article, Category } from "@/lib/content";
import { getArticleSummaryLine, getArticleThumbnailPath, getTaxonomyDisplayNames } from "@/lib/public-presentation";

const PAGE_SIZE = 10;

type ArticlePage = { articles: Article[]; totalCount: number; hasMore: boolean };

const uniqueArticles = (articles: Article[]) => Array.from(new Map(articles.map((article) => [article.slug, article])).values());

export function PublicArticleList({ selectedCategory, initialPage, categories, tags }: { selectedCategory: string; initialPage: ArticlePage; categories: Category[]; tags: Array<{ slug: string; name: string }> }) {
  const router = useRouter();
  const [articles, setArticles] = useState(() => uniqueArticles(initialPage.articles));
  const [totalCount, setTotalCount] = useState(initialPage.totalCount);
  const [hasMore, setHasMore] = useState(initialPage.hasMore);
  const [loading, setLoading] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const sentinel = useRef<HTMLDivElement>(null);
  const pending = useRef(false);
  const loadPage = useCallback(async (category: string, offset: number) => {
    if (pending.current) return;
    pending.current = true;
    setLoading(true);
    try {
      const response = await fetch(`/api/articles?category=${encodeURIComponent(category)}&limit=${PAGE_SIZE}&offset=${offset}`, {
        headers: { Accept: "application/json" },
      });
      const result = await response.json() as ArticlePage & { error?: string };
      if (!response.ok) throw new Error(result.error ?? "文章暂时无法加载。");
      setLoadFailed(false);
      setTotalCount(result.totalCount);
      setArticles((current) => uniqueArticles([...current, ...result.articles]));
      setHasMore(result.hasMore);
    } catch (caught) {
      setLoadFailed(true);
      toast.error(caught instanceof Error ? caught.message : "文章暂时无法加载。");
    } finally {
      pending.current = false;
      setLoading(false);
    }
  }, []);

  function selectCategory(category: string) {
    const url = new URL(window.location.href);
    if (category === "all") url.searchParams.delete("category");
    else url.searchParams.set("category", category);
    router.push(url.pathname + url.search + url.hash, { scroll: false });
  }

  useEffect(() => {
    const element = sentinel.current;
    if (!element || !hasMore) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      void loadPage(selectedCategory, articles.length);
    }, { rootMargin: "0px 0px 320px" });
    observer.observe(element);
    return () => observer.disconnect();
  }, [articles.length, hasMore, loadPage, selectedCategory]);

  return (
    <>
      <div className="section-heading">
        <div><p className="section-index text-xs font-medium tracking-wide text-zinc-600">01 / 文章</p><h2 id="latest-heading">{categories.find((category) => category.slug === selectedCategory)?.name ?? "全部文章"}</h2></div>
        <span className="result-count">{totalCount} 篇</span>
      </div>
      <div aria-label="文章分类" className="article-category-tabs" role="group">
        <button aria-pressed={selectedCategory === "all"} className={`article-category-tab ${selectedCategory === "all" ? "bg-[#1B4332] text-[#ECFDF5] border-[#1B4332]" : "bg-white/60 text-zinc-700 border-zinc-200/80 hover:bg-white"}`} onClick={() => selectCategory("all")} type="button">全部</button>
        {categories.map((category) => (
          <button aria-pressed={selectedCategory === category.slug} className={`article-category-tab ${selectedCategory === category.slug ? "bg-[#1B4332] text-[#ECFDF5] border-[#1B4332]" : "bg-white/60 text-zinc-700 border-zinc-200/80 hover:bg-white"}`} key={category.slug} onClick={() => selectCategory(category.slug)} type="button">
            {category.name}
          </button>
        ))}
      </div>
      {articles.length ? (
        <div aria-busy={loading} aria-live="polite" className="public-article-list">
          {articles.map((article) => {
            const category = categories.find(({ slug }) => slug === article.category);
            const thumbnail = getArticleThumbnailPath(article);
            return (
              <article className="public-article-row" key={article.slug}>
                <div className="public-article-row-copy">
                  <div className="article-card-meta">
                    <span className={`category-label tone-${category?.tone ?? "blue"}`}>{category?.name ?? "未分类"}</span>
                    <time dateTime={article.publishedAt}>{article.publishedAt.replaceAll("-", ".")}</time>
                  </div>
                  <h3><Link className="text-[#111827] visited:text-[#111827] hover:text-[#1B4332] transition-colors" href={`/articles/${article.slug}`} rel="noreferrer" target="_blank">{article.title}</Link></h3>
                  <p>{getArticleSummaryLine(article.summary)}</p>
                  <div className="public-article-row-meta">
                    <span><Clock3 aria-hidden="true" size={13} />{article.readMinutes} 分钟</span>
                    <span><Bookmark aria-hidden="true" size={13} />{article.favoriteCount ?? 0}</span>
                    <span className="public-article-tags">{getTaxonomyDisplayNames(article.tags, tags).replaceAll("、", " #")}</span>
                  </div>
                </div>
                {thumbnail ? (
                  <Image
                    alt={`${article.title} 封面`}
                    className={`public-article-cover cover-${article.cover}`}
                    height={64}
                    src={thumbnail}
                    unoptimized
                    width={96}
                  />
                ) : null}
              </article>
            );
          })}
        </div>
      ) : selectedCategory === "all" && !loading ? (
        <div className="home-empty-state">
          <span className="home-empty-icon"><BookOpenText aria-hidden="true" size={19} strokeWidth={1.7} /></span>
          <div><h3>还没有已发布的文章</h3><p>目前数据库中没有公开文章。添加并发布文章后，内容会显示在这里。</p></div>
        </div>
      ) : <p className="form-help">{loading ? "正在加载文章…" : "该分类暂时没有已发布文章。"}</p>}
      {loadFailed ? <button className="button-secondary article-list-retry" onClick={() => void loadPage(selectedCategory, articles.length)} type="button">重试</button> : null}
      <div aria-hidden="true" className="article-list-sentinel" ref={sentinel} />
      {hasMore && loading ? <p className="article-list-loading" role="status">正在加载更多文章…</p> : null}
    </>
  );
}
