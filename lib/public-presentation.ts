import type { Article } from "@/lib/content";
import type { RichTextBlock } from "@/lib/articles/rich-text";

export function getArticleSummaryLine(summary: string, maxLength = 120): string {
  const normalized = summary.replace(/\s+/g, " ").trim();
  if (normalized.length <= maxLength) return normalized;
  return `${normalized.slice(0, Math.max(1, maxLength - 1))}…`;
}

export function getArticleCoverPath(cover: string): string {
  return `/covers/${cover}.svg`;
}

export function getArticleThumbnailPath(article: Pick<Article, "body" | "cover">): string | null {
  if (article.cover !== "content") return getArticleCoverPath(article.cover);

  if (Array.isArray(article.body)) {
    return article.body.find((block) => block.type === "image")?.src || null;
  }

  function findImage(blocks: RichTextBlock[]): string | null {
    for (const block of blocks) {
      if (block.type === "image") {
        return block.source.kind === "managed"
          ? `/api/article-images/${encodeURIComponent(block.source.key)}`
          : block.source.url;
      }
      if (block.type === "blockquote") {
        const image = findImage(block.content);
        if (image) return image;
      }
    }
    return null;
  }

  return findImage(article.body.blocks);
}

export function getTaxonomyDisplayNames(slugs: string[], options: Array<{ slug: string; name: string }>): string {
  const names = new Map(options.map(({ slug, name }) => [slug, name]));
  return slugs.map((slug) => names.get(slug) ?? slug).join("、");
}
