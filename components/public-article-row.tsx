import Image from "next/image";
import Link from "next/link";
import { Bookmark, Clock3 } from "lucide-react";
import type { Article, ArticleCategory } from "@/lib/content";
import { getArticleSummaryLine, getArticleThumbnailPath, getTaxonomyDisplayNames } from "@/lib/public-presentation";

export function PublicArticleRow({ article, category, tags }: {
  article: Article;
  category?: ArticleCategory | null;
  tags: Array<{ slug: string; name: string }>;
}) {
  const thumbnail = getArticleThumbnailPath(article);

  return (
    <article className="public-article-row">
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
}
