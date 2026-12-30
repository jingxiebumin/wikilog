import "server-only";
import {
  categories,
  findPublishedArticle,
  getCategory,
  getTag,
  getTagArticles,
  publishedArticles,
  searchArticles as searchFixtureArticles,
  tagCatalog,
} from "@/lib/content";
import { hasDatabase } from "@/lib/db";
import {
  countPublishedArticlesFromDatabase,
  countPublishedTagsFromDatabase,
  findCategoryFromDatabase,
  findPublishedArticleFromDatabase,
  findTagFromDatabase,
  listCategoriesFromDatabase,
  listPublishedArticlesFromDatabase,
  listPublishedArticlePageFromDatabase,
  listTagArticlesFromDatabase,
  listTagsFromDatabase,
  searchPublishedArticlesFromDatabase,
} from "@/lib/content-repository";

export type { Article, ArticleBlock, Category, SearchResult } from "@/lib/content";

const uniqueArticles = <T extends { slug: string }>(articles: T[]) =>
  Array.from(new Map(articles.map((article) => [article.slug, article])).values());

export async function listCategories() {
  return hasDatabase ? listCategoriesFromDatabase() : categories;
}

export async function getCategoryBySlug(slug: string) {
  return hasDatabase ? findCategoryFromDatabase(slug) : getCategory(slug);
}

export async function listTags() {
  if (hasDatabase) return listTagsFromDatabase();
  return tagCatalog.filter((tag) => getTagArticles(tag.slug).length > 0);
}

export async function getTagBySlug(slug: string) {
  return hasDatabase ? findTagFromDatabase(slug) : getTag(slug);
}

export async function listPublishedArticles() {
  const articles = hasDatabase ? await listPublishedArticlesFromDatabase() : publishedArticles();
  return uniqueArticles(articles);
}

export async function countPublishedArticles() {
  return hasDatabase ? countPublishedArticlesFromDatabase() : uniqueArticles(publishedArticles()).length;
}

export async function countPublishedTags() {
  return hasDatabase ? countPublishedTagsFromDatabase() : tagCatalog.filter((tag) => getTagArticles(tag.slug).length > 0).length;
}

export async function listPublishedArticlePage(category: string, limit = 10, offset = 0) {
  if (hasDatabase) {
    const page = await listPublishedArticlePageFromDatabase(category, limit, offset);
    return { ...page, articles: uniqueArticles(page.articles) };
  }
  const allArticles = publishedArticles();
  const filtered = category === "all" ? allArticles : allArticles.filter((article) => article.category === category);
  const safeLimit = Math.max(1, Math.min(Math.floor(limit) || 10, 50));
  const safeOffset = Math.max(0, Math.floor(offset) || 0);
  const articles = uniqueArticles(filtered);
  return { articles: articles.slice(safeOffset, safeOffset + safeLimit), totalCount: articles.length };
}

export async function getPublishedArticle(slug: string) {
  return hasDatabase ? findPublishedArticleFromDatabase(slug) : findPublishedArticle(slug);
}

export async function listArticlesForTag(slug: string) {
  if (hasDatabase) return listTagArticlesFromDatabase(slug);
  return getTagArticles(slug).map((article) => ({
    ...article,
    categoryDetails: getCategory(article.category) ?? null,
  }));
}

export async function searchPublishedArticles(query: string) {
  return hasDatabase ? searchPublishedArticlesFromDatabase(query) : searchFixtureArticles(query);
}
