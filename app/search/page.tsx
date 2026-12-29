import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { ArrowUpRight, Clock3, Search, SearchX } from "lucide-react";
import { Fragment } from "react";
import { SearchForm } from "@/components/search-form";
import type { SearchHighlight } from "@/lib/content";
import { listCategories, listPublishedArticlePage, searchPublishedArticles } from "@/lib/public-content";
import { getArticleThumbnailPath } from "@/lib/public-presentation";

export const metadata: Metadata = { title: "搜索" };
export const dynamic = "force-dynamic";

type SearchPageProps = { searchParams: Promise<{ q?: string | string[] }> };

const exampleKeywords = ["Redis", "AI Agent", "Next.js", "Claude Code"];

function HighlightedText({ text, ranges }: { text: string; ranges: SearchHighlight[] }) {
  return <>
    {ranges.map(({ start, end }, index) => (
      <Fragment key={start}>
        {text.slice(ranges[index - 1]?.end ?? 0, start)}
        <mark>{text.slice(start, end)}</mark>
      </Fragment>
    ))}
    {text.slice(ranges.at(-1)?.end ?? 0)}
  </>;
}

export default async function SearchPage({ searchParams }: SearchPageProps) {
  const params = await searchParams;
  const query = (Array.isArray(params.q) ? params.q[0] ?? "" : params.q ?? "").trim();
  const { results, relaxed } = await searchPublishedArticles(query);
  const [categories, latest] = await Promise.all([
    results.length ? listCategories() : [],
    results.length ? [] : listPublishedArticlePage("all", 4).then(({ articles }) => articles),
  ]);

  return (
    <div className="page search-page">
      <div className="page-heading search-heading">
        <p className="eyebrow"><span className="eyebrow-mark" /> 全文索引 / SEARCH</p>
        <h1>搜索文章</h1>
        <p>在标题与正文中查找相关记录。</p>
      </div>
      <div className="search-main-form"><SearchForm id="results-search" /></div>
      <section aria-live="polite" aria-labelledby={query ? "search-results-heading" : "search-start-heading"} className="search-panel">
        <div className="section-heading search-results-heading">
          {query ? (
            <>
              <div>
                <p className="section-index">检索结果</p>
                <h2 id="search-results-heading">“{query}”</h2>
              </div>
              <span className="result-count">{results.length} 篇</span>
            </>
          ) : (
            <div>
              <p className="section-index" id="search-start-heading">开始检索</p>
            </div>
          )}
        </div>
        {relaxed ? <p className="search-relaxed">没有文章同时匹配全部关键词，已放宽为匹配任一关键词。</p> : null}
        {results.length ? (
          <div className="public-article-list search-result-list">
            {results.map(({ article, matchType, snippet, snippetKind, titleHighlights, snippetHighlights }) => {
              const category = categories.find(({ slug }) => slug === article.category);
              const thumbnail = getArticleThumbnailPath(article);
              const href = `/articles/${article.slug}`;
              return (
                <article className="public-article-row" key={article.slug}>
                  <div className="public-article-row-copy">
                    <div className="article-card-meta search-result-meta">
                      <span className={`category-label tone-${category?.tone ?? "blue"}`}>{category?.name ?? "未分类"}</span>
                      <time dateTime={article.publishedAt}>{article.publishedAt.replaceAll("-", ".")}</time>
                      <span className={`match-label match-${matchType}`}>{matchType === "title" ? "标题命中" : "正文命中"}</span>
                    </div>
                    <h3><Link href={href} rel="noreferrer" target="_blank"><HighlightedText text={article.title} ranges={titleHighlights} /></Link></h3>
                    <p className="search-result-snippet">
                      <span className="search-snippet-label">{snippetKind === "body" ? "正文片段" : "文章简介"}</span>
                      <HighlightedText text={snippet} ranges={snippetHighlights} />
                    </p>
                    <div className="public-article-row-meta">
                      <span><Clock3 aria-hidden="true" size={13} />{article.readMinutes} 分钟</span>
                    </div>
                  </div>
                  {thumbnail ? (
                    <Link aria-label={`阅读：${article.title}`} className="public-article-cover search-result-cover" href={href} rel="noreferrer" target="_blank">
                      <Image alt="" height={64} src={thumbnail} unoptimized width={96} />
                    </Link>
                  ) : null}
                </article>
              );
            })}
          </div>
        ) : (
          <>
            <div className="search-empty">
              {query ? <SearchX aria-hidden="true" size={23} /> : <Search aria-hidden="true" size={23} />}
              <div>
                {query ? (
                  <>
                    <h3>没有找到匹配文章</h3>
                    <p>换个更短的关键词，或者从标签和知识图谱开始浏览。</p>
                  </>
                ) : (
                  <>
                    <h3>示例关键词</h3>
                    <div className="article-tag-list search-examples">
                      {exampleKeywords.map((keyword) => (
                        <Link href={{ pathname: "/search", query: { q: keyword } }} key={keyword}>{keyword}</Link>
                      ))}
                    </div>
                  </>
                )}
              </div>
            </div>
            {latest.length ? (
              <section className="search-latest" aria-labelledby="search-latest-heading">
                <h3 id="search-latest-heading">最新文章</h3>
                <ul>
                  {latest.map((article) => <li key={article.slug}><Link href={`/articles/${article.slug}`}>{article.title}</Link></li>)}
                </ul>
              </section>
            ) : null}
            <div className="search-empty-actions">
              <Link href="/tags">浏览标签 <ArrowUpRight aria-hidden="true" size={15} /></Link>
              <Link href="/wiki">知识图谱 <ArrowUpRight aria-hidden="true" size={15} /></Link>
            </div>
          </>
        )}
      </section>
    </div>
  );
}
