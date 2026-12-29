import { PGlite } from "@electric-sql/pglite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const repositoryState = vi.hoisted(() => ({ database: undefined as PGlite | undefined }));

vi.mock("@/lib/db", () => ({
  hasDatabase: true,
  pool: {
    query: (...args: Parameters<PGlite["query"]>) => repositoryState.database!.query(...args),
  },
}));

import {
  findPublishedArticleFromDatabase,
  listPublishedArticlesFromDatabase,
  listPublishedArticlePageFromDatabase,
  listTagArticlesFromDatabase,
  searchPublishedArticlesFromDatabase,
} from "./content-repository";

describe("PostgreSQL public content repository", () => {
  let database: PGlite;

  beforeEach(async () => {
    database = new PGlite();
    repositoryState.database = database;
    await database.exec(`
      CREATE TABLE categories (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(), slug text NOT NULL UNIQUE,
        name text NOT NULL, description text NOT NULL DEFAULT '', tone text NOT NULL DEFAULT 'blue',
        del_flag boolean NOT NULL DEFAULT false
      );
      CREATE TABLE tags (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(), slug text NOT NULL UNIQUE,
        name text NOT NULL, del_flag boolean NOT NULL DEFAULT false
      );
      CREATE TABLE articles (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(), slug text NOT NULL UNIQUE,
        category_id uuid NOT NULL REFERENCES categories(id), current_published_version_id uuid,
        archived_at timestamptz, deleted_at timestamptz, del_flag boolean NOT NULL DEFAULT false
      );
      CREATE TABLE article_versions (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(), article_id uuid NOT NULL REFERENCES articles(id),
        version_number integer NOT NULL, status text NOT NULL, title text NOT NULL, summary text NOT NULL,
        published_at date, updated_at timestamptz NOT NULL DEFAULT now(), created_at timestamptz NOT NULL DEFAULT now(),
        del_flag boolean NOT NULL DEFAULT false, read_minutes integer NOT NULL DEFAULT 1,
        cover text NOT NULL DEFAULT 'boundary', content jsonb NOT NULL DEFAULT '[]', content_text text NOT NULL DEFAULT ''
      );
      CREATE TABLE article_version_tags (
        article_version_id uuid NOT NULL REFERENCES article_versions(id), tag_id uuid NOT NULL REFERENCES tags(id),
        del_flag boolean NOT NULL DEFAULT false
      );
      CREATE TABLE favorites (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(), article_id uuid NOT NULL REFERENCES articles(id),
        del_flag boolean NOT NULL DEFAULT false
      );
      INSERT INTO categories (id, slug, name) VALUES ('00000000-0000-0000-0000-000000000001', 'engineering', '工程实践');
      INSERT INTO tags (id, slug, name) VALUES
        ('00000000-0000-0000-0000-000000000011', 'visible', '公开标签'),
        ('00000000-0000-0000-0000-000000000012', 'removed', '已删除标签');
    `);
  });

  afterEach(async () => {
    repositoryState.database = undefined;
    await database.close();
  });

  const createArticle = async (input: {
    slug: string;
    status?: "published" | "draft" | "archived";
    current?: boolean;
    articleDeleted?: boolean;
    archived?: boolean;
    versionDeleted?: boolean;
    title: string;
    contentText: string;
    publishedAt?: string;
  }) => {
    const article = await database.query<{ id: string }>(`
      INSERT INTO articles (slug, category_id, archived_at, deleted_at, del_flag)
      VALUES ($1, '00000000-0000-0000-0000-000000000001', $2, $3, $4)
      RETURNING id
    `, [input.slug, input.archived ? new Date() : null, input.articleDeleted ? new Date() : null, input.articleDeleted ?? false]);
    const version = await database.query<{ id: string }>(`
      INSERT INTO article_versions (article_id, version_number, status, title, summary, content_text, content, published_at, del_flag)
      VALUES ($1, 1, $2, $3, '文章摘要', $4, $5::jsonb, $6, $7)
      RETURNING id
    `, [
      article.rows[0].id,
      input.status ?? "published",
      input.title,
      input.contentText,
      JSON.stringify([{ type: "paragraph", text: input.contentText }]),
      input.status === "draft" ? null : input.publishedAt ?? "2026-10-01",
      input.versionDeleted ?? false,
    ]);
    if (input.current !== false) {
      await database.query("UPDATE articles SET current_published_version_id = $2 WHERE id = $1", [
        article.rows[0].id,
        version.rows[0].id,
      ]);
    }
    return { articleId: article.rows[0].id, versionId: version.rows[0].id };
  };

  it("returns only active articles whose current version is published", async () => {
    await createArticle({ slug: "public", title: "公开标题", contentText: "公开正文" });
    await createArticle({ slug: "draft", title: "草稿标题", contentText: "草稿私文", status: "draft" });
    const versioned = await createArticle({ slug: "versioned", title: "旧版本标题", contentText: "旧版私文" });
    const newerVersion = await database.query<{ id: string }>(`
      INSERT INTO article_versions (article_id, version_number, status, title, summary, content_text, content, published_at)
      VALUES ($1, 2, 'published', '当前版本标题', '当前摘要', '当前正文', '[{"type":"paragraph","text":"当前正文"}]'::jsonb, '2026-10-02')
      RETURNING id
    `, [versioned.articleId]);
    await database.query("UPDATE articles SET current_published_version_id = $1 WHERE id = $2", [newerVersion.rows[0].id, versioned.articleId]);
    await createArticle({ slug: "archived", title: "下架标题", contentText: "下架私文", archived: true });
    await createArticle({ slug: "deleted", title: "删除标题", contentText: "删除私文", articleDeleted: true });
    await createArticle({ slug: "version-deleted", title: "版本删除标题", contentText: "版本删除私文", versionDeleted: true });

    const results = await listPublishedArticlesFromDatabase();

    expect(results.map(({ slug }) => slug)).toEqual(["versioned", "public"]);
    expect(results.find(({ slug }) => slug === "versioned")?.title).toBe("当前版本标题");
    await expect(findPublishedArticleFromDatabase("draft")).resolves.toBeUndefined();
    await expect(findPublishedArticleFromDatabase("archived")).resolves.toBeUndefined();
    await expect(findPublishedArticleFromDatabase("deleted")).resolves.toBeUndefined();
  });

  it("normalizes saved legacy code blocks for public reads", async () => {
    const article = await createArticle({ slug: "legacy-code", title: "旧代码", contentText: "int main() {}" });
    await database.query("UPDATE article_versions SET content = $2::jsonb WHERE id = $1", [article.versionId, JSON.stringify({ version: 1, blocks: [{ type: "codeBlock", attrs: { language: "c++" }, content: [{ type: "text", text: "int main() {}" }] }] })]);
    expect(await findPublishedArticleFromDatabase("legacy-code")).toMatchObject({ body: { version: 1, blocks: [{ type: "codeBlock", language: "c++", code: "int main() {}" }] } });
  });

  it.each([
    { version: 1, blocks: [{ type: "codeBlock", code: null }] },
    { version: 1, blocks: [{ type: "table", headers: [] }] },
    [{ type: "list", items: null }],
  ])("falls back to content_text for a malformed body without breaking article lists or details", async (content) => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      await createArticle({ slug: "healthy", title: "正常文章", contentText: "正常正文" });
      const article = await createArticle({ slug: "broken", title: "异常正文", contentText: "保留纯文本 <script>literal</script>" });
      await database.query("UPDATE article_versions SET content = $2::jsonb WHERE id = $1", [article.versionId, JSON.stringify(content)]);
      const page = await listPublishedArticlePageFromDatabase("all");
      expect(page.totalCount).toBe(2);
      expect(page.articles.find((item) => item.slug === "broken")?.body).toEqual([{ type: "paragraph", text: "保留纯文本 <script>literal</script>" }]);
      expect(await findPublishedArticleFromDatabase("broken")).toMatchObject({ body: [{ type: "paragraph", text: "保留纯文本 <script>literal</script>" }] });
      expect((await listPublishedArticlesFromDatabase()).length).toBe(2);
      expect(log).toHaveBeenCalledWith(expect.stringContaining("article"), expect.objectContaining({ articleId: article.articleId }));
    } finally { log.mockRestore(); }
  });

  it("pages published articles and filters the page by category", async () => {
    await database.query("INSERT INTO categories (id, slug, name) VALUES ('00000000-0000-0000-0000-000000000002', 'systems', '系统设计')");
    await createArticle({ slug: "engineering-new", title: "工程新文", contentText: "正文", publishedAt: "2026-10-03" });
    await createArticle({ slug: "engineering-old", title: "工程旧文", contentText: "正文", publishedAt: "2026-10-02" });
    const systemArticle = await database.query<{ id: string }>("INSERT INTO articles (slug, category_id) VALUES ('systems-one', '00000000-0000-0000-0000-000000000002') RETURNING id");
    await database.query("INSERT INTO article_versions (article_id, version_number, status, title, summary, content, published_at) VALUES ($1, 1, 'published', '系统设计文章', '正文', '[]', '2026-10-04')", [systemArticle.rows[0].id]);
    await database.query("UPDATE articles SET current_published_version_id = (SELECT id FROM article_versions WHERE article_id = $1) WHERE id = $1", [systemArticle.rows[0].id]);

    const firstPage = await listPublishedArticlePageFromDatabase("all", 2, 0);
    const secondPage = await listPublishedArticlePageFromDatabase("all", 2, 2);
    const categoryPage = await listPublishedArticlePageFromDatabase("engineering", 10, 0);

    expect(firstPage.articles.map(({ slug }) => slug)).toEqual(["systems-one", "engineering-new"]);
    expect(firstPage.totalCount).toBe(3);
    expect(secondPage.articles.map(({ slug }) => slug)).toEqual(["engineering-old"]);
    expect(categoryPage.articles.map(({ slug }) => slug)).toEqual(["engineering-new", "engineering-old"]);
    expect(categoryPage.totalCount).toBe(2);
  });

  it("serves only the current article body after content changes", async () => {
    const previous = await createArticle({ slug: "version-citation", title: "回答时的版本", contentText: "原文证据" });
    const current = await database.query<{ id: string }>(`
      INSERT INTO article_versions (article_id, version_number, status, title, summary, content_text, content, published_at)
      VALUES ($1, 2, 'published', '当前版本', '当前摘要', '更新后的正文', '[{"type":"paragraph","text":"更新后的正文"}]'::jsonb, '2026-10-02')
      RETURNING id
    `, [previous.articleId]);
    await database.query("UPDATE article_versions SET status = 'archived' WHERE id = $1", [previous.versionId]);
    await database.query("UPDATE articles SET current_published_version_id = $1 WHERE id = $2", [current.rows[0].id, previous.articleId]);

    await expect(findPublishedArticleFromDatabase("version-citation")).resolves.toMatchObject({
      title: "当前版本",
      body: [{ type: "paragraph", text: "更新后的正文" }],
    });
  });

  it("keeps search title priority, case-insensitive matching, and nearby body snippets", async () => {
    await createArticle({
      slug: "body-match",
      title: "较新文章",
      contentText: `开头内容 ${"背景文字 ".repeat(12)}中文连续词与 PostGreSQL 在此出现。`,
      publishedAt: "2026-10-29",
    });
    await createArticle({
      slug: "title-match",
      title: "PostgreSQL 与中文连续词",
      contentText: "另一篇文章正文。",
      publishedAt: "2026-10-01",
    });

    const { results: chineseResults } = await searchPublishedArticlesFromDatabase("中文连续词");
    const { results: englishResults } = await searchPublishedArticlesFromDatabase("pOsTgReSqL");

    expect(chineseResults.map(({ matchType }) => matchType)).toEqual(["title", "body"]);
    expect(chineseResults[1].snippet).toContain("中文连续词");
    expect(englishResults.map(({ article }) => article.slug)).toEqual(["title-match", "body-match"]);
    expect((await searchPublishedArticlesFromDatabase("  ")).results).toEqual([]);
    expect((await searchPublishedArticlesFromDatabase("不存在的词")).results).toEqual([]);
  });

  it("matches ASCII words at letter and digit boundaries while keeping Chinese neighbors and literal symbols", async () => {
    await createArticle({ slug: "embedded", title: "retainer await containers AI2 2AI", contentText: "Rediscover NextXjs C--" });
    await createArticle({ slug: "words", title: "AI周报", contentText: "AI 编程 Redis缓存 Next.js C++" });

    for (const query of ["ai", "redis", "缓存", "next.JS", "c++"]) {
      const { results } = await searchPublishedArticlesFromDatabase(query);
      expect(results.map(({ article }) => article.slug), query).toEqual(["words"]);
    }
  });

  it("requires every search term across the title and body, regardless of order", async () => {
    await createArticle({ slug: "split", title: "Redis部署", contentText: "缓存策略", publishedAt: "2026-10-01" });
    await createArticle({ slug: "both-in-body", title: "服务配置", contentText: "缓存可由 Redis 提供", publishedAt: "2026-10-02" });
    await createArticle({ slug: "one-term", title: "Redis入门", contentText: "基础用法", publishedAt: "2026-10-03" });

    const { results } = await searchPublishedArticlesFromDatabase("缓存   Redis");
    expect(results.map(({ article, matchType }) => [article.slug, matchType])).toEqual([["split", "title"], ["both-in-body", "body"]]);
  });

  it("reports relaxed matching when only individual search terms have results", async () => {
    await createArticle({ slug: "redis", title: "Redis部署", contentText: "连接池", publishedAt: "2026-10-01" });
    await createArticle({ slug: "cache", title: "读写策略", contentText: "缓存失效", publishedAt: "2026-10-03" });

    await expect(searchPublishedArticlesFromDatabase("Redis 缓存")).resolves.toMatchObject({
      relaxed: true,
      results: [{ article: { slug: "redis" } }, { article: { slug: "cache" } }],
    });
  });

  it("centers the excerpt on the earliest body hit even if the title also matches", async () => {
    await createArticle({
      slug: "index-context",
      title: "Redis 说明",
      contentText: `开头${"前".repeat(40)}HNSW${"后".repeat(40)}末尾 Redis`,
    });
    await createArticle({ slug: "title-only", title: "HNSW 入门", contentText: "向量索引的基本概念" });

    const { results } = await searchPublishedArticlesFromDatabase("Redis HNSW");
    expect(results).toMatchObject([{
      matchType: "title",
      snippet: `…${"前".repeat(40)}HNSW${"后".repeat(40)}…`,
      snippetKind: "body",
    }]);
    const titleOnly = await searchPublishedArticlesFromDatabase("HNSW");
    expect(titleOnly.results.find(({ article }) => article.slug === "title-only")).toMatchObject({
      snippet: "文章摘要",
      snippetKind: "summary",
    });
  });

  it("omits soft-deleted tags from article metadata and tag reads", async () => {
    const article = await createArticle({ slug: "tagged", title: "带标签的文章", contentText: "公开正文" });
    await database.query(`
      INSERT INTO article_version_tags (article_version_id, tag_id)
      VALUES ($1, '00000000-0000-0000-0000-000000000011'), ($1, '00000000-0000-0000-0000-000000000012')
    `, [article.versionId]);
    await database.query("UPDATE tags SET del_flag = true WHERE slug = 'removed'");

    const [found, byTag] = await Promise.all([
      findPublishedArticleFromDatabase("tagged"),
      listTagArticlesFromDatabase("removed"),
    ]);

    expect(found?.tags).toEqual(["visible"]);
    expect(byTag).toEqual([]);
  });

  it("returns the database category and all active tags with tagged articles", async () => {
    const article = await createArticle({ slug: "tagged", title: "带标签的文章", contentText: "公开正文" });
    await database.query("UPDATE categories SET slug = 'frontend', name = '前端', tone = 'coral' WHERE slug = 'engineering'");
    await database.query("INSERT INTO tags (id, slug, name) VALUES ('00000000-0000-0000-0000-000000000013', 'also-visible', '共现标签')");
    await database.query("UPDATE tags SET del_flag = true WHERE slug = 'removed'");
    await database.query(
      `INSERT INTO article_version_tags (article_version_id, tag_id)
       VALUES ($1, '00000000-0000-0000-0000-000000000011'),
              ($1, '00000000-0000-0000-0000-000000000012'),
              ($1, '00000000-0000-0000-0000-000000000013')`,
      [article.versionId],
    );

    const results = await listTagArticlesFromDatabase("visible");
    expect(results).toMatchObject([{ slug: "tagged", category: "frontend", categoryDetails: { name: "前端", tone: "coral" } }]);
    expect([...results[0].tags].sort()).toEqual(["also-visible", "visible"]);
  });
});
