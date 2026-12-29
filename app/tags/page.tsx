import type { Metadata } from "next";
import Link from "next/link";
import { PublicArticleRow } from "@/components/public-article-row";
import { listArticlesForTag, listPublishedArticles, listTags } from "@/lib/public-content";
import { rankTagsByArticleCount } from "@/lib/public-presentation";

export const metadata: Metadata = { title: "标签索引" };
export const dynamic = "force-dynamic";

type TagsPageProps = { searchParams: Promise<{ tag?: string | string[] }> };

export default async function TagsPage({ searchParams }: TagsPageProps) {
  const [{ tag: requestedTag }, tags, articles] = await Promise.all([searchParams, listTags(), listPublishedArticles()]);
  const visibleTags = rankTagsByArticleCount(tags, articles);
  const selectedTag = visibleTags.find(({ slug }) => slug === requestedTag) ?? visibleTags[0];
  const selectedArticles = selectedTag ? await listArticlesForTag(selectedTag.slug) : [];
  const totalMarks = visibleTags.reduce((sum, tag) => sum + tag.count, 0);

  return (
    <div className="page index-page">
      <div className="page-heading tags-heading">
        <p className="eyebrow"><span className="eyebrow-mark" /> 内容地图 / 02</p>
        <div className="tags-title-row">
          <h1>标签索引</h1>
          <p className="tags-stats">{visibleTags.length} 个标签 / 共 {totalMarks} 次标记</p>
        </div>
        <p className="tags-description">跨越不同主题，找到反复出现的关键词。</p>
      </div>
      <div className="tags-layout">
        {selectedTag ? (
          <>
            <nav aria-label="文章标签" className="tags-panel tags-sidebar">
              {visibleTags.map((tag) => (
                <Link
                  aria-current={tag.slug === selectedTag.slug ? "page" : undefined}
                  className="tags-option"
                  href={{ pathname: "/tags", query: { tag: tag.slug } }}
                  key={tag.slug}
                  scroll={false}
                >
                  <span>{tag.name}</span>
                  <span className="tags-count">{tag.count} 篇</span>
                </Link>
              ))}
            </nav>
            <section aria-labelledby="tag-heading" className="tags-panel tags-articles">
              <div className="section-heading">
                <h2 id="tag-heading">#{selectedTag.name}</h2>
                <span className="result-count">{selectedArticles.length} 篇</span>
              </div>
              <div className="public-article-list">
                {selectedArticles.map((article) => (
                  <PublicArticleRow article={article} category={article.categoryDetails} key={article.slug} tags={tags} />
                ))}
              </div>
            </section>
          </>
        ) : (
          <div className="tags-panel tags-articles"><p className="form-help">还没有文章标签。</p></div>
        )}
      </div>
    </div>
  );
}
