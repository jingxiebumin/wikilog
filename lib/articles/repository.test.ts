import { readFile } from "node:fs/promises";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ database: undefined as PGlite | undefined }));

vi.mock("@/lib/db", () => ({
  pool: {
    query: (...args: Parameters<PGlite["query"]>) => state.database!.query(...args),
    connect: async () => ({
      query: (...args: Parameters<PGlite["query"]>) => state.database!.query(...args),
      release: () => undefined,
    }),
  },
}));

import { findArticleImageAccess, listCurrentArticles, publishArticleVersion, recordArticleImageUpload, saveArticleDraft, saveCurrentArticle, setArticleVisibility } from "./repository";
import type { ParsedArticle } from "./parser";

const parsed = (title: string): ParsedArticle => ({
  slug: "release-flow",
  title,
  summary: "文章摘要",
  publishedAt: "2026-11-12",
  category: "engineering",
  tags: ["release"],
  content: [{ type: "paragraph", text: title }],
  contentText: title,
  readMinutes: 1,
  cover: "content",
});

describe("article version repository", () => {
  let database: PGlite;
  let adminId: string;

  beforeEach(async () => {
    database = new PGlite();
    state.database = database;
    for (const file of [
      "0001_initial.sql", "0002_audit_fields.sql", "0003_reader_accounts.sql", "0004_article_sources.sql",
      "0005_favorites.sql", "0006_reader_status_audit.sql", "0007_reader_profile_audit.sql",
      "0008_personal_center.sql", "0009_article_images.sql", "0010_qa.sql", "0011_wiki.sql", "0012_wiki_generation.sql", "0014_current_article_management.sql", "0015_wiki_single_draft.sql", "0016_rich_text_article_assets.sql", "0017_wiki_soft_delete.sql",
    ]) {
      await database.exec(await readFile(path.join(process.cwd(), "db/migrations", file), "utf8"));
    }
    const admin = await database.query<{ id: string }>(`
      INSERT INTO users (email, display_name, password_hash, role, status)
      VALUES ('admin@example.test', 'Admin', 'hash', 'admin', 'active') RETURNING id
    `);
    adminId = admin.rows[0].id;
    await database.query("INSERT INTO categories (slug, name, created_by, updated_by) VALUES ('engineering', 'Engineering', $1, $1)", [adminId]);
  });

  afterEach(async () => {
    state.database = undefined;
    await database.close();
  });

  it("keeps a published version live until an uploaded draft is explicitly published", async () => {
    await saveArticleDraft({ ...parsed("First"), sourceMdx: "source-v1" }, adminId);
    const first = await database.query<{ id: string }>("SELECT id FROM article_versions WHERE version_number = 1");
    await publishArticleVersion(first.rows[0].id, adminId);
    const firstJob = await database.query<{ article_version_id: string; status: string }>(`
      SELECT article_version_id, status FROM wiki_generation_jobs WHERE kind = 'update'
    `);
    expect(firstJob.rows).toEqual([]);

    await saveArticleDraft({ ...parsed("Second"), sourceMdx: "source-v2" }, adminId);
    const beforePublish = await database.query<{ title: string; status: string; pointer_matches: boolean }>(`
      SELECT v.title, v.status, a.current_published_version_id = v.id AS pointer_matches
      FROM article_versions v JOIN articles a ON a.id = v.article_id ORDER BY v.version_number
    `);
    expect(beforePublish.rows).toEqual([
      { title: "First", status: "published", pointer_matches: true },
      { title: "Second", status: "draft", pointer_matches: false },
    ]);

    const second = await database.query<{ id: string }>("SELECT id FROM article_versions WHERE version_number = 2");
    await publishArticleVersion(second.rows[0].id, adminId);
    const queuedJobs = await database.query<{ article_version_id: string; status: string }>(`
      SELECT article_version_id, status FROM wiki_generation_jobs WHERE kind = 'update' ORDER BY created_at, id
    `);
    expect(queuedJobs.rows).toEqual([]);
    const afterPublish = await database.query<{ title: string; status: string; source_mdx: string; pointer_matches: boolean }>(`
      SELECT v.title, v.status, v.source_mdx, a.current_published_version_id = v.id AS pointer_matches
      FROM article_versions v JOIN articles a ON a.id = v.article_id ORDER BY v.version_number
    `);
    expect(afterPublish.rows).toEqual([
      { title: "First", status: "archived", source_mdx: "source-v1", pointer_matches: false },
      { title: "Second", status: "published", source_mdx: "source-v2", pointer_matches: true },
    ]);
  });

  it("hides and restores an article without deleting its published version", async () => {
    await saveArticleDraft({ ...parsed("First"), sourceMdx: "source" }, adminId);
    const version = await database.query<{ id: string }>("SELECT id FROM article_versions WHERE version_number = 1");
    await publishArticleVersion(version.rows[0].id, adminId);
    await setArticleVisibility("release-flow", "hide", adminId);
    const hidden = await database.query<{ archived: boolean }>("SELECT archived_at IS NOT NULL AS archived FROM articles");
    expect(hidden.rows[0].archived).toBe(true);
    await setArticleVisibility("release-flow", "restore", adminId);
    const restored = await database.query<{ visible: boolean }>(`
      SELECT current_published_version_id = $1 AND archived_at IS NULL AND deleted_at IS NULL AND NOT del_flag AS visible
      FROM articles
    `, [version.rows[0].id]);
    expect(restored.rows[0].visible).toBe(true);
  });

  it("rejects deleting a live article and blocks hidden article deletion while an active Wiki draft or publication cites it", async () => {
    const article = await saveCurrentArticle({ ...parsed("Protected"), slug: "", tags: [], sourceMdx: "body", sourceFilename: "protected.md" }, adminId);
    const version = (await database.query<{ id: string }>("SELECT id FROM article_versions WHERE article_id = (SELECT id FROM articles WHERE public_id = $1)", [article.articleId])).rows[0].id;
    await database.query("UPDATE articles SET archived_at = NULL WHERE public_id = $1", [article.articleId]);
    await expect(setArticleVisibility(article.articleId, "delete", adminId)).rejects.toThrow("请先下架文章");
    await setArticleVisibility(article.articleId, "hide", adminId);
    const secondArticle = await saveCurrentArticle({ ...parsed("Also protected"), slug: "", tags: [], sourceMdx: "body", sourceFilename: "also.md" }, adminId);
    const secondVersion = (await database.query<{ id: string }>("SELECT id FROM article_versions WHERE article_id = (SELECT id FROM articles WHERE public_id = $1)", [secondArticle.articleId])).rows[0].id;
    await database.query("UPDATE articles SET archived_at = NULL WHERE public_id = $1", [secondArticle.articleId]);
    await setArticleVisibility(secondArticle.articleId, "hide", adminId);
    const page = (await database.query<{ id: string }>("INSERT INTO wiki_pages (slug) VALUES ('protecting-topic') RETURNING id")).rows[0].id;
    const published = (await database.query<{ id: string }>(`INSERT INTO wiki_page_versions (page_id, version_number, status, title, body) VALUES ($1,1,'published','Topic','Body') RETURNING id`, [page])).rows[0].id;
    await database.query("UPDATE wiki_pages SET current_published_version_id = $2 WHERE id = $1", [page, published]);
    await database.query("INSERT INTO wiki_page_version_sources (page_version_id, article_version_id) VALUES ($1,$2)", [published, version]);
    await database.query("INSERT INTO wiki_page_version_sources (page_version_id, article_version_id) VALUES ($1,$2)", [published, secondVersion]);
    await expect(setArticleVisibility(article.articleId, "delete", adminId)).rejects.toThrow("请先移除来源并发布 Wiki 更新，或删除该 Wiki 页面");
    await expect(setArticleVisibility(secondArticle.articleId, "delete", adminId)).rejects.toThrow("请先移除来源并发布 Wiki 更新，或删除该 Wiki 页面");
    const draft = (await database.query<{ id: string }>(`INSERT INTO wiki_page_versions (page_id, version_number, status, title, body) VALUES ($1,2,'draft','Draft','Body') RETURNING id`, [page])).rows[0].id;
    await database.query("INSERT INTO wiki_page_version_sources (page_version_id, article_version_id) VALUES ($1,$2)", [draft, version]);
    await database.query("UPDATE wiki_pages SET del_flag = true, deleted_at = now() WHERE id = $1", [page]);
    await setArticleVisibility(article.articleId, "delete", adminId);
    const deleted = await database.query<{ del_flag: boolean; body_kept: boolean }>(`SELECT a.del_flag, v.content_text = 'Protected' AS body_kept FROM articles a JOIN article_versions v ON v.article_id = a.id WHERE a.public_id = $1`, [article.articleId]);
    expect(deleted.rows[0]).toEqual({ del_flag: true, body_kept: true });
  });

  it("keeps image assets scoped to versions and exposes only the current published article", async () => {
    await saveArticleDraft({
      ...parsed("First"), sourceMdx: "source-v1",
      images: [{ key: "image-key-v1.jpg", name: "chart.jpg", contentType: "image/jpeg" }],
    }, adminId);
    const first = await database.query<{ id: string }>("SELECT id FROM article_versions WHERE version_number = 1");
    await expect(findArticleImageAccess("image-key-v1.jpg")).resolves.toEqual({ published: false });
    await publishArticleVersion(first.rows[0].id, adminId);
    await expect(findArticleImageAccess("image-key-v1.jpg")).resolves.toEqual({ published: true });

    await saveArticleDraft({
      ...parsed("Second"), sourceMdx: "source-v2",
      images: [{ key: "image-key-v2.jpg", name: "chart.jpg", contentType: "image/jpeg" }],
    }, adminId);
    const second = await database.query<{ id: string }>("SELECT id FROM article_versions WHERE version_number = 2");
    await publishArticleVersion(second.rows[0].id, adminId);
    await expect(findArticleImageAccess("image-key-v1.jpg")).resolves.toEqual({ published: false });
    await expect(findArticleImageAccess("image-key-v2.jpg")).resolves.toEqual({ published: true });
    await setArticleVisibility("release-flow", "hide", adminId);
    await expect(findArticleImageAccess("image-key-v2.jpg")).resolves.toEqual({ published: false });
  });

  it("creates an article from separate form metadata and Markdown, hidden by default with string public id", async () => {
    await database.query("INSERT INTO tags (slug, name, created_by, updated_by) VALUES ('release', 'Release', $1, $1)", [adminId]);
    const saved = await saveCurrentArticle({
      ...parsed("A title"), slug: "", summary: "derived summary", sourceMdx: "## Heading\n\nMarkdown body", sourceFilename: "note.md",
    }, adminId);
    const id = saved.articleId;
    expect(id).toMatch(/^\d+$/);
    const stored = await database.query<{ slug: string; public_id: string; hidden: boolean; title: string; source_mdx: string; source_filename: string }>(`
      SELECT a.slug, a.public_id, a.archived_at IS NOT NULL AS hidden, v.title, v.source_mdx, v.source_filename
      FROM articles a JOIN article_versions v ON v.id = a.current_published_version_id
    `);
    expect(stored.rows[0]).toMatchObject({ slug: id, public_id: id, hidden: true, title: "A title", source_mdx: "## Heading\n\nMarkdown body", source_filename: "note.md" });
  });

  it("replaces saved Markdown and metadata in place for hidden and visible articles", async () => {
    await database.query("INSERT INTO tags (slug, name, created_by, updated_by) VALUES ('release', 'Release', $1, $1)", [adminId]);
    const id = (await saveCurrentArticle({ ...parsed("Original"), slug: "", sourceMdx: "Original body", sourceFilename: "original.md" }, adminId)).articleId;
    await saveCurrentArticle({ ...parsed("Updated"), slug: "", articleId: id, sourceMdx: "Updated body", sourceFilename: "updated.md" }, adminId);
    const saved = await database.query<{ count: number; title: string; source_mdx: string; source_filename: string }>(`
      SELECT count(*)::int AS count, max(v.title) AS title, max(v.source_mdx) AS source_mdx, max(v.source_filename) AS source_filename
      FROM articles a JOIN article_versions v ON v.article_id = a.id
    `);
    expect(saved.rows[0]).toEqual({ count: 1, title: "Updated", source_mdx: "Updated body", source_filename: "updated.md" });
    await setArticleVisibility(id, "delete", adminId);
    await expect(saveCurrentArticle({ ...parsed("Deleted"), slug: "", articleId: id, sourceMdx: "body", sourceFilename: "x.md" }, adminId)).rejects.toThrow("文章已删除");
    const visibleId = (await saveCurrentArticle({ ...parsed("Visible"), slug: "", sourceMdx: "visible", sourceFilename: "visible.md" }, adminId)).articleId;
    await setArticleVisibility(visibleId, "restore", adminId);
    await expect(saveCurrentArticle({ ...parsed("Updated visible"), slug: "", articleId: visibleId, sourceMdx: "body", sourceFilename: "x.md" }, adminId)).resolves.toMatchObject({ articleId: visibleId });
  });

  it("filters and paginates current articles by controlled category, status and title", async () => {
    await database.query("INSERT INTO categories (slug, name, created_by, updated_by) VALUES ('systems', 'Systems', $1, $1)", [adminId]);
    await database.query("INSERT INTO tags (slug, name, created_by, updated_by) VALUES ('release', 'Release', $1, $1)", [adminId]);
    const first = (await saveCurrentArticle({ ...parsed("First note"), slug: "", sourceMdx: "First body", sourceFilename: "first.md" }, adminId)).articleId;
    const second = (await saveCurrentArticle({ ...parsed("Second note"), slug: "", category: "systems", sourceMdx: "Second body", sourceFilename: "second.md" }, adminId)).articleId;
    await setArticleVisibility(second, "restore", adminId);
    const page = await listCurrentArticles({ category: "engineering", status: "hidden", search: "First", page: 1, pageSize: 1 });
    expect(page.total).toBe(1);
    expect(page.articles.map(({ id, title }) => ({ id, title }))).toEqual([{ id: first, title: "First note" }]);
    const empty = await listCurrentArticles({ category: "systems", status: "hidden", search: "First" });
    expect(empty.total).toBe(0);
  });

  it("associates authorized uploaded images, preserves existing references, and reports replaced files for cleanup", async () => {
    const firstKey = "11111111-1111-4111-8111-111111111111.png";
    const secondKey = "22222222-2222-4222-8222-222222222222.png";
    await recordArticleImageUpload(firstKey, adminId);
    const input = (title: string, key: string) => ({
      ...parsed(title), slug: "", tags: [], content: { version: 1 as const, blocks: [{ type: "paragraph" as const, content: [{ type: "text" as const, text: title }] }, { type: "image" as const, source: { kind: "managed" as const, key }, alt: "diagram" }] },
      contentText: `${title} diagram`, managedImageKeys: [key],
    });
    const created = await saveCurrentArticle(input("Image article", firstKey), adminId);
    expect(created.removedImageKeys).toEqual([]);
    expect(await findArticleImageAccess(firstKey)).toEqual({ published: false });
    const stored = await database.query<{ count: number }>("SELECT count(*)::int AS count FROM article_version_assets");
    expect(stored.rows[0].count).toBe(1);

    await setArticleVisibility(created.articleId, "restore", adminId);
    expect(await findArticleImageAccess(firstKey)).toEqual({ published: true });
    await setArticleVisibility(created.articleId, "hide", adminId);
    expect(await findArticleImageAccess(firstKey)).toEqual({ published: false });

    await recordArticleImageUpload(secondKey, adminId);
    const updated = await saveCurrentArticle({ ...input("Image article updated", secondKey), articleId: created.articleId }, adminId);
    expect(updated.removedImageKeys).toEqual([firstKey]);
    await expect(findArticleImageAccess(firstKey)).resolves.toBeUndefined();
    await expect(findArticleImageAccess(secondKey)).resolves.toEqual({ published: false });
  });

  it("rejects a managed image that is neither uploaded by the editor nor attached to the article", async () => {
    const article = await saveCurrentArticle({ ...parsed("Image article"), slug: "", tags: [] }, adminId);
    await expect(saveCurrentArticle({
      ...parsed("Forged image"), slug: "", tags: [], articleId: article.articleId, managedImageKeys: ["33333333-3333-4333-8333-333333333333.png"],
      content: { version: 1, blocks: [{ type: "paragraph", content: [{ type: "text", text: "forged" }] }] },
    }, adminId)).rejects.toThrow("未授权的站内图片");
  });
});
