import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, ArrowUpRight, Bookmark, Clock3, Hash, MessageCircle } from "lucide-react";
import { ArticleBody, getArticleHeadings, RichArticleBody } from "@/components/article-body";
import { ArticleToc } from "@/components/article-toc";
import { ArticleCard } from "@/components/article-card";
import { FavoriteButton } from "@/components/favorite-button";
import { getCurrentSession } from "@/lib/auth/service";
import { getAdminQaSettings } from "@/lib/qa";
import { readerHasFavorite } from "@/lib/favorites/service";
import { getCategoryBySlug, getPublishedArticle, listPublishedArticles, listTags } from "@/lib/public-content";

type ArticlePageProps = { params: Promise<{ slug: string }> };
export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: ArticlePageProps): Promise<Metadata> {
  const { slug } = await params;
  const article = await getPublishedArticle(slug);
  return article ? { title: article.title, description: article.summary } : { title: "文章未找到" };
}

export default async function ArticlePage({ params }: ArticlePageProps) {
  const { slug } = await params;
  const article = await getPublishedArticle(slug);
  if (!article) notFound();

  const [category, allArticles, tagOptions] = await Promise.all([
    getCategoryBySlug(article.category),
    listPublishedArticles(),
    listTags(),
  ]);
  const tagNames = new Map(tagOptions.map(({ slug, name }) => [slug, name]));
  const relatedArticles = [...new Map(allArticles
    .filter((item) => item.slug !== article.slug && item.category === article.category)
    .map((item) => [item.slug, item])).values()]
    .slice(0, 2);
  const recommendedArticles = [...new Map(allArticles
    .filter((item) => item.slug !== article.slug)
    .map((item) => [item.slug, item])).values()]
    .sort((left, right) => {
      const relevance = (candidate: typeof article) =>
        Number(candidate.category === article.category) * 2
        + candidate.tags.filter((tag) => article.tags.includes(tag)).length;
      return relevance(right) - relevance(left) || right.publishedAt.localeCompare(left.publishedAt);
    })
    .slice(0, 5);
  const bodyBlocks = Array.isArray(article.body)
    ? (article.body[0]?.type === "heading" && article.body[0].text === article.title ? article.body.slice(1) : article.body)
    : article.body;
  const headings = Array.isArray(bodyBlocks) ? getArticleHeadings(bodyBlocks) : [];
  const session = await getCurrentSession();
  const qaSettings = session?.role === "admin" ? await getAdminQaSettings() : { enabled: false };
  const favorite = session && !session.passwordResetRequired
    ? await readerHasFavorite(session, article.slug)
    : false;

  return (
    <div className="page article-page">
      <article>
        <div className="max-w-[1200px] mx-auto px-6">
          <Link className="back-link" href="/"><ArrowLeft aria-hidden="true" size={15} />所有文章</Link>
          <header className="article-header pb-8">
            <p className="eyebrow"><span className={`eyebrow-dot tone-${category?.tone ?? "blue"}`} /> {category?.name ?? "文章"} / ARTICLE</p>
            <h1 className="mt-0 mb-4">{article.title}</h1>
            <div className="article-byline flex flex-wrap items-center gap-3 text-xs text-zinc-500">
              <span className="byline-author"><span className="author-monogram">W</span><span>Wikilog 编辑</span></span>
              <span className="byline-divider" aria-hidden="true" />
              <time dateTime={article.publishedAt}>{article.publishedAt.replaceAll("-", ".")}</time>
              <span className="byline-divider" aria-hidden="true" />
              <span><Clock3 aria-hidden="true" size={14} />{article.readMinutes} 分钟</span>
              {session && !session.passwordResetRequired
                ? <FavoriteButton initialFavorite={favorite} slug={article.slug} />
                : !session ? <Link className="favorite-login-link inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-zinc-200/90 bg-white/75 px-3 text-xs font-medium text-zinc-700 transition-colors hover:border-[#1B4332] hover:bg-[#ECFDF5] hover:text-[#1B4332]" href="/login">登录后收藏</Link> : null}
              {session?.role === "admin" && !session.passwordResetRequired && qaSettings.enabled
                ? <Link className="article-qa-link inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-[#1B4332]/25 bg-emerald-900/10 px-3 text-xs font-medium text-[#1B4332] transition-colors hover:border-[#1B4332] hover:bg-[#1B4332] hover:text-white" href={`/admin/ai?question=${encodeURIComponent(`请基于《${article.title}》的原文回答：`)}`}><MessageCircle aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />基于本文提问</Link>
                : null}
            </div>
          </header>
        </div>

        <div className="article-reading-layout max-w-[1200px] mx-auto px-6 grid grid-cols-1 items-start gap-6 lg:grid-cols-[260px_minmax(0,1fr)]">
          <aside className="article-aside sticky top-24 self-start space-y-4">
            <div className="space-y-4 rounded-2xl border border-white/65 bg-white/75 p-5 backdrop-blur-xl">
              <ArticleToc headings={headings} />
              <div className="article-aside-keywords">
                <span className="article-aside-label">本文关键词</span>
                <div className="article-tag-list">
                  {article.tags.map((tag) => <Link href={`/tags/${tag}`} key={tag}><Hash aria-hidden="true" size={12} />{tagNames.get(tag) ?? tag}</Link>)}
                </div>
              </div>
              <Link className="inline-flex items-center gap-1 text-zinc-600 transition-colors hover:text-[#1B4332]" href="/categories/engineering" rel="noopener noreferrer" target="_blank">
                更多工程实践 <ArrowUpRight aria-hidden="true" size={14} />
              </Link>
            </div>
            <section className="rounded-2xl border border-white/65 bg-white/75 p-5 shadow-sm backdrop-blur-xl" aria-labelledby="article-recommendations-heading">
              <h2 className="mb-3 text-sm font-semibold text-gray-900" id="article-recommendations-heading">相关推荐</h2>
              <ul className="m-0 list-none p-0">
                {recommendedArticles.map((item) => (
                  <li className="min-w-0" key={item.slug}>
                    <Link className="group block min-w-0 border-b border-zinc-200/60 py-2.5 last:border-none" href={`/articles/${item.slug}`} rel="noopener noreferrer" target="_blank">
                      <span className="block w-full truncate text-[13px] font-medium text-zinc-800 transition-colors group-hover:text-emerald-600" title={item.title}>{item.title}</span>
                      <span className="mt-1 flex items-center gap-3 text-[11px] text-zinc-400">
                        <time dateTime={item.publishedAt}>{item.publishedAt.replaceAll("-", ".")}</time>
                        <span className="inline-flex items-center gap-1"><Bookmark aria-hidden="true" className="h-3 w-3 shrink-0" /><span>{item.favoriteCount ?? 0}</span></span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          </aside>
          <div className="article-reading-card rounded-2xl border border-white/65 bg-white/75 p-8 shadow-sm backdrop-blur-xl md:p-10">
            {Array.isArray(bodyBlocks) ? <ArticleBody blocks={bodyBlocks} /> : <RichArticleBody document={bodyBlocks} />}
          </div>
        </div>
      </article>

      {relatedArticles.length > 0 && (
        <section className="related-section" aria-labelledby="related-heading">
          <div className="section-heading">
            <div><p className="section-index">继续阅读 / {category?.name}</p><h2 id="related-heading">相关记录</h2></div>
            <Link className="inline-flex items-center gap-1 text-zinc-600 transition-colors hover:text-[#1B4332]" href={`/categories/${article.category}`} rel="noopener noreferrer" target="_blank">查看分类 <ArrowUpRight aria-hidden="true" size={15} /></Link>
          </div>
          <div className="article-grid">{relatedArticles.map((item) => <ArticleCard article={item} key={item.slug} variant="compact" />)}</div>
        </section>
      )}
    </div>
  );
}
