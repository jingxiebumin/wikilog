import "server-only";
import type { QueryResultRow } from "pg";
import { pool } from "@/lib/db";
import { matchArticles } from "@/lib/article-search";
import type { Article, ArticleCategory, ArticleSearch, Category } from "@/lib/content";
import { readStoredArticleContent } from "@/lib/articles/stored-content";

type ArticleRow = QueryResultRow & {
  article_id: string;
  slug: string;
  title: string;
  summary: string;
  published_at: string;
  updated_at: Date;
  status: Article["status"];
  category: string;
  tags: string[];
  read_minutes: number;
  cover: Article["cover"];
  content: Article["body"];
  content_text: string;
  favorite_count: number;
};

const articleSelect = (versionJoin: string, versionFilter: string, additionalColumns = "") => `
  SELECT
    a.id AS article_id,
    a.slug,
    v.title,
    v.summary,
    v.published_at::text AS published_at,
    v.updated_at,
    v.status,
    c.slug AS category,
    COALESCE(array_agg(DISTINCT t.slug) FILTER (WHERE t.slug IS NOT NULL), ARRAY[]::text[]) AS tags,
    v.read_minutes,
    v.cover,
    v.content,
    v.content_text,
    COUNT(DISTINCT f.id) FILTER (WHERE f.del_flag = false) AS favorite_count${additionalColumns}
  FROM articles a
  JOIN article_versions v
    ON ${versionJoin}
    AND v.del_flag = false
  JOIN categories c ON c.id = a.category_id AND c.del_flag = false
  LEFT JOIN article_version_tags avt
    ON avt.article_version_id = v.id
    AND avt.del_flag = false
  LEFT JOIN tags t ON t.id = avt.tag_id AND t.del_flag = false
  LEFT JOIN favorites f ON f.article_id = a.id
  WHERE ${versionFilter}
    AND a.del_flag = false
    AND a.archived_at IS NULL
    AND a.deleted_at IS NULL
`;

const selectPublishedArticles = (additionalColumns?: string) => articleSelect(
  "v.id = a.current_published_version_id AND v.article_id = a.id",
  "v.status = 'published'",
  additionalColumns,
);
const publishedArticleSelect = selectPublishedArticles();

const groupByArticle = `
  GROUP BY a.id, v.id, c.id
  ORDER BY v.published_at DESC, v.created_at DESC
`;

const mapArticle = (row: ArticleRow): Article => ({
  slug: row.slug,
  title: row.title,
  summary: row.summary,
  publishedAt: row.published_at,
  updatedAt: row.updated_at.toISOString().slice(0, 10),
  status: row.status,
  category: row.category,
  tags: row.tags,
  readMinutes: row.read_minutes,
  cover: row.cover,
  body: readStoredArticleContent(row.content, row.content_text, row.article_id),
  favoriteCount: row.favorite_count ?? 0,
});

const getPool = () => {
  if (!pool) throw new Error("Database repository used without DATABASE_URL.");
  return pool;
};

export async function listCategoriesFromDatabase(): Promise<Category[]> {
  const result = await getPool().query<Category>(`
    SELECT slug, name, description, tone
    FROM categories
    WHERE del_flag = false
    ORDER BY name
  `);
  return result.rows;
}

export async function findCategoryFromDatabase(slug: string): Promise<Category | undefined> {
  const result = await getPool().query<Category>(`
    SELECT slug, name, description, tone
    FROM categories
    WHERE slug = $1 AND del_flag = false
  `, [slug]);
  return result.rows[0];
}

export async function listTagsFromDatabase() {
  const result = await getPool().query<{ slug: string; name: string }>(`
    SELECT DISTINCT t.slug, t.name
    FROM tags t
    JOIN article_version_tags avt ON avt.tag_id = t.id AND avt.del_flag = false
    JOIN article_versions v ON v.id = avt.article_version_id AND v.del_flag = false
    JOIN articles a ON a.id = v.article_id
    WHERE t.del_flag = false
      AND v.status = 'published'
      AND a.current_published_version_id = v.id
      AND a.del_flag = false
      AND a.archived_at IS NULL
      AND a.deleted_at IS NULL
    ORDER BY t.name
  `);
  return result.rows;
}

export async function findTagFromDatabase(slug: string) {
  const result = await getPool().query<{ slug: string; name: string }>(`
    SELECT DISTINCT t.slug, t.name
    FROM tags t
    JOIN article_version_tags avt ON avt.tag_id = t.id AND avt.del_flag = false
    JOIN article_versions v ON v.id = avt.article_version_id AND v.del_flag = false
    JOIN articles a ON a.id = v.article_id
    WHERE t.slug = $1
      AND t.del_flag = false
      AND v.status = 'published'
      AND a.current_published_version_id = v.id
      AND a.del_flag = false
      AND a.archived_at IS NULL
      AND a.deleted_at IS NULL
  `, [slug]);
  return result.rows[0];
}

export async function listPublishedArticlesFromDatabase(): Promise<Article[]> {
  const result = await getPool().query<ArticleRow>(publishedArticleSelect + groupByArticle);
  return result.rows.map(mapArticle);
}

export async function countPublishedArticlesFromDatabase(): Promise<number> {
  const result = await getPool().query<{ count: number }>(`
    SELECT COUNT(*)::int AS count
    FROM articles a
    JOIN article_versions v ON v.id = a.current_published_version_id
      AND v.article_id = a.id AND v.status = 'published' AND v.del_flag = false
    JOIN categories c ON c.id = a.category_id AND c.del_flag = false
    WHERE a.del_flag = false AND a.archived_at IS NULL AND a.deleted_at IS NULL
  `);
  return result.rows[0]?.count ?? 0;
}

export async function countPublishedTagsFromDatabase(): Promise<number> {
  const result = await getPool().query<{ count: number }>(`
    SELECT COUNT(DISTINCT t.id)::int AS count
    FROM tags t
    JOIN article_version_tags avt ON avt.tag_id = t.id AND avt.del_flag = false
    JOIN article_versions v ON v.id = avt.article_version_id AND v.del_flag = false
    JOIN articles a ON a.id = v.article_id
    WHERE t.del_flag = false
      AND v.status = 'published'
      AND a.current_published_version_id = v.id
      AND a.del_flag = false
      AND a.archived_at IS NULL
      AND a.deleted_at IS NULL
  `);
  return result.rows[0]?.count ?? 0;
}

export async function listPublishedArticlePageFromDatabase(
  categorySlug: string,
  requestedLimit = 10,
  requestedOffset = 0,
): Promise<{ articles: Article[]; totalCount: number }> {
  const limit = Math.max(1, Math.min(Math.floor(requestedLimit) || 10, 50));
  const offset = Math.max(0, Math.floor(requestedOffset) || 0);
  const byCategory = categorySlug !== "all";
  const filter = byCategory ? " AND c.slug = $1" : "";
  const params = byCategory ? [categorySlug] : [];
  const limitPosition = params.length + 1;
  const offsetPosition = params.length + 2;
  const [page, count] = await Promise.all([
    getPool().query<ArticleRow>(
      publishedArticleSelect + filter + `\n${groupByArticle.replace("ORDER BY v.published_at DESC, v.created_at DESC", `ORDER BY v.published_at DESC, v.created_at DESC LIMIT $${limitPosition} OFFSET $${offsetPosition}`)}`,
      [...params, limit, offset],
    ),
    getPool().query<{ total_count: number }>(`
      SELECT COUNT(*)::int AS total_count
      FROM articles a
      JOIN article_versions v ON v.id = a.current_published_version_id
        AND v.article_id = a.id AND v.status = 'published' AND v.del_flag = false
      JOIN categories c ON c.id = a.category_id AND c.del_flag = false
      WHERE a.del_flag = false AND a.archived_at IS NULL AND a.deleted_at IS NULL${filter}
    `, params),
  ]);
  return { articles: page.rows.map(mapArticle), totalCount: count.rows[0]?.total_count ?? 0 };
}

export async function findPublishedArticleFromDatabase(slug: string): Promise<Article | undefined> {
  const result = await getPool().query<ArticleRow>(
    publishedArticleSelect + " AND a.slug = $1\n" + groupByArticle,
    [slug],
  );
  return result.rows[0] ? mapArticle(result.rows[0]) : undefined;
}

export async function listTagArticlesFromDatabase(tagSlug: string) {
  const result = await getPool().query<ArticleRow & { category_name: string; category_tone: ArticleCategory["tone"] }>(
    selectPublishedArticles(", c.name AS category_name, c.tone AS category_tone") + `
      AND EXISTS (
        SELECT 1
        FROM article_version_tags avt_match
        JOIN tags t_match ON t_match.id = avt_match.tag_id AND t_match.del_flag = false
        WHERE avt_match.article_version_id = v.id AND avt_match.del_flag = false AND t_match.slug = $1
      )
    ` + groupByArticle,
    [tagSlug],
  );
  return result.rows.map((row) => ({
    ...mapArticle(row),
    categoryDetails: { name: row.category_name, tone: row.category_tone },
  }));
}

export async function searchPublishedArticlesFromDatabase(query: string): Promise<ArticleSearch> {
  if (!query.trim()) return { results: [], relaxed: false };
  const result = await getPool().query<ArticleRow>(publishedArticleSelect + groupByArticle);
  return matchArticles(result.rows.map((row) => ({ article: mapArticle(row), body: row.content_text })), query);
}
