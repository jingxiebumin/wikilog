BEGIN;

-- 纳入所有被软删除的文章。
CREATE TEMP TABLE purge_articles ON COMMIT DROP AS
SELECT a.id
FROM articles a
WHERE a.del_flag = true
  OR a.deleted_at IS NOT NULL;

-- 纳入待删除文章的所有版本，以及自身已软删除的版本。
CREATE TEMP TABLE purge_article_versions ON COMMIT DROP AS
SELECT v.id
FROM article_versions v
WHERE v.article_id IN (SELECT id FROM purge_articles)
   OR v.del_flag = true;

-- 纳入已软删除的 Wiki 页面及其所有版本，也清理独立软删除的版本。
CREATE TEMP TABLE purge_wiki_pages ON COMMIT DROP AS
SELECT p.id
FROM wiki_pages p
WHERE p.del_flag = true
   OR p.deleted_at IS NOT NULL;

CREATE TEMP TABLE purge_wiki_versions ON COMMIT DROP AS
SELECT v.id
FROM wiki_page_versions v
WHERE v.page_id IN (SELECT id FROM purge_wiki_pages)
   OR v.del_flag = true;

-- 纳入已软删除的问答会话及其消息。
CREATE TEMP TABLE purge_qa_sessions ON COMMIT DROP AS
SELECT id
FROM qa_sessions
WHERE del_flag = true;

CREATE TEMP TABLE purge_qa_messages ON COMMIT DROP AS
SELECT m.id
FROM qa_messages m
WHERE m.del_flag = true
   OR m.session_id IN (SELECT id FROM purge_qa_sessions);

-- 有效 Wiki 内容仍引用待删内容时中止，避免破坏仍在使用的页面。
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM wiki_page_version_sources s
    JOIN wiki_page_versions v ON v.id = s.page_version_id
    JOIN wiki_pages p ON p.id = v.page_id
    WHERE s.article_version_id IN (SELECT id FROM purge_article_versions)
      AND s.del_flag = false
      AND v.id NOT IN (SELECT id FROM purge_wiki_versions)
      AND p.id NOT IN (SELECT id FROM purge_wiki_pages)
  ) THEN
    RAISE EXCEPTION
      '中止：待删除文章版本仍被有效 Wiki 页面引用，请先检查 Wiki 来源。';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM wiki_page_version_relations r
    WHERE r.related_page_id IN (SELECT id FROM purge_wiki_pages)
      AND r.del_flag = false
      AND r.page_version_id NOT IN (SELECT id FROM purge_wiki_versions)
  ) THEN
    RAISE EXCEPTION
      '中止：待删除 Wiki 页面仍被有效 Wiki 关系引用，请先检查页面关系。';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM wiki_page_versions v
    WHERE v.merge_source_page_id IN (SELECT id FROM purge_wiki_pages)
      AND v.id NOT IN (SELECT id FROM purge_wiki_versions)
  ) THEN
    RAISE EXCEPTION
      '中止：有效 Wiki 版本仍引用待删除的合并来源页面。';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM wiki_pages p
    WHERE p.redirect_to_page_id IN (SELECT id FROM purge_wiki_pages)
      AND p.id NOT IN (SELECT id FROM purge_wiki_pages)
  ) THEN
    RAISE EXCEPTION
      '中止：仍有有效 Wiki 页面重定向到待删除页面。';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM articles a
    JOIN categories c ON c.id = a.category_id
    WHERE c.del_flag = true
      AND a.id NOT IN (SELECT id FROM purge_articles)
  ) THEN
    RAISE EXCEPTION
      '中止：有未删除文章仍使用待删除的软删除分类。';
  END IF;
END
$$;

-- 先删除指向待删除文章版本或问答内容的引用，解除外键限制。
DELETE FROM qa_citations
WHERE del_flag = true
   OR article_version_id IN (SELECT id FROM purge_article_versions)
   OR message_id IN (SELECT id FROM purge_qa_messages);

DELETE FROM wiki_page_version_sources
WHERE del_flag = true
   OR article_version_id IN (SELECT id FROM purge_article_versions)
   OR page_version_id IN (SELECT id FROM purge_wiki_versions);

DELETE FROM wiki_page_version_relations
WHERE del_flag = true
   OR related_page_id IN (SELECT id FROM purge_wiki_pages)
   OR page_version_id IN (SELECT id FROM purge_wiki_versions);

DELETE FROM article_version_tags
WHERE del_flag = true
   OR tag_id IN (SELECT id FROM tags WHERE del_flag = true);

DELETE FROM favorites
WHERE del_flag = true
   OR article_id IN (SELECT id FROM purge_articles);

DELETE FROM qa_messages
WHERE id IN (SELECT id FROM purge_qa_messages);

DELETE FROM qa_sessions
WHERE id IN (SELECT id FROM purge_qa_sessions);

-- 先删 Wiki 版本，再删页面。清理待删页面之间可能存在的重定向。
DELETE FROM wiki_page_versions
WHERE id IN (SELECT id FROM purge_wiki_versions);

UPDATE wiki_pages
SET state = 'active',
    redirect_to_page_id = NULL
WHERE id IN (SELECT id FROM purge_wiki_pages);

DELETE FROM wiki_pages
WHERE id IN (SELECT id FROM purge_wiki_pages);

-- 文章版本的图片附件记录会级联删除；磁盘上的图片文件需另行清理。
DELETE FROM article_versions
WHERE id IN (SELECT id FROM purge_article_versions);

DELETE FROM articles
WHERE id IN (SELECT id FROM purge_articles);

DELETE FROM categories
WHERE del_flag = true;

DELETE FROM tags
WHERE del_flag = true;

COMMIT;
