import "server-only";
import type { Session } from "@/lib/auth/types";
import { AuthError } from "@/lib/auth/errors";
import { projectRichText, validateRichTextDocument } from "./rich-text";
import { MarkdownSyntaxError, markdownToRichText } from "./markdown-document";
import { findArticleImageAccess, forgetOwnedArticleImageUploads } from "./repository";
import { findCurrentArticle, getArticleCategories, getArticleFormOptions, listAdminArticles, listCurrentArticles, saveCurrentArticle, setArticleVisibility, type ArticleListOptions } from "./repository";
import { enforceAdminManageRateLimit } from "@/lib/auth/admin-manage-rate-limit";
import type { RequestMeta } from "@/lib/auth/types";
import { removeOrQueueArticleImages } from "./image-storage";
import { isCurrentResumeImage } from "@/lib/admin-settings/resume-image-repository";

const requireAdmin = (actor: Session) => {
  if (actor.role !== "admin" || actor.status !== "active") throw new AuthError("FORBIDDEN", "没有访问权限。");
};

export async function adminArticleList(actor: Session) {
  requireAdmin(actor);
  return listAdminArticles();
}

export async function adminCurrentArticleList(actor: Session, options?: ArticleListOptions) {
  requireAdmin(actor);
  return listCurrentArticles(options);
}

export async function adminArticleFormOptions(actor: Session) {
  requireAdmin(actor);
  return getArticleFormOptions();
}

export async function adminCurrentArticle(actor: Session, id: string) {
  requireAdmin(actor);
  return findCurrentArticle(id);
}

export async function adminSaveCurrentArticle(actor: Session, input: {
  id?: string; title: string; summary?: string; category: string; tags?: string[]; publishedAt: string;
  content: unknown; sourceMdx?: string; temporaryImageKeys?: string[]; meta?: RequestMeta;
}) {
  requireAdmin(actor);
  let cleanupKeys = [...new Set(input.temporaryImageKeys ?? [])];
  try {
    await enforceAdminManageRateLimit(`article:${input.id ?? "create"}`, input.meta?.ip ?? "unknown");
    const categories = await getArticleCategories();
    const content = validateRichTextDocument(input.sourceMdx === undefined ? input.content : markdownToRichText(input.sourceMdx));
    const projection = projectRichText(content);
    cleanupKeys = [...new Set([...cleanupKeys, ...projection.managedImageKeys])];
    const title = input.title.trim();
    const category = input.category.trim();
    const tags = [...new Set((input.tags ?? []).map((tag) => tag.trim()).filter(Boolean))];
    if (!title || title.length > 160) throw new AuthError("INVALID_INPUT", "标题不能为空且不能超过 160 个字符。");
    if (!categories.includes(category)) throw new AuthError("INVALID_INPUT", "category 不在受控分类列表中。");
    if (tags.length > 2 || tags.some((tag) => !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(tag))) throw new AuthError("INVALID_INPUT", "标签最多选择两个且必须来自受控列表。");
    const date = new Date(`${input.publishedAt.trim()}T00:00:00Z`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(input.publishedAt.trim()) || Number.isNaN(date.valueOf()) || date.toISOString().slice(0, 10) !== input.publishedAt.trim()) throw new AuthError("INVALID_INPUT", "文章日期必须是 YYYY-MM-DD 日期。");
    const suppliedSummary = (input.summary ?? "").trim();
    if (suppliedSummary.length > 500) throw new AuthError("INVALID_INPUT", "摘要不能超过 500 个字符。");
    const summary = suppliedSummary || projection.summary;
    const saved = await saveCurrentArticle({ slug: "", title, summary, publishedAt: input.publishedAt.trim(), category, tags, content, contentText: projection.text, readMinutes: projection.readMinutes, cover: "content", sourceMdx: input.sourceMdx ?? "", sourceFilename: "", articleId: input.id, managedImageKeys: projection.managedImageKeys }, actor.id);
    const unusedUploads = cleanupKeys.filter((key) => !projection.managedImageKeys.includes(key));
    if (unusedUploads.length) await discardNewRichTextImages(unusedUploads, actor.id);
    await removeOrQueueArticleImages(saved.removedImageKeys);
    return saved.articleId;
  } catch (error) {
    if (cleanupKeys.length) await discardNewRichTextImages(cleanupKeys, actor.id);
    if (error instanceof MarkdownSyntaxError || (error instanceof Error && error.name === "RichTextValidationError")) throw new AuthError("INVALID_INPUT", error.message);
    throw error;
  }
}

export async function discardNewRichTextImages(keys: string[], actorId: string): Promise<void> {
  const ownedKeys = await forgetOwnedArticleImageUploads(keys, actorId);
  await removeOrQueueArticleImages(ownedKeys);
}

export async function canReadArticleImage(storageKey: string, isAdmin: boolean, actorId?: string): Promise<boolean> {
  if (await isCurrentResumeImage(storageKey)) return true;
  const access = await findArticleImageAccess(storageKey, isAdmin ? actorId : undefined);
  return Boolean(access && (access.published || isAdmin));
}

export async function adminChangeArticleVisibility(actor: Session, slug: string, action: "hide" | "delete" | "restore", meta?: RequestMeta) {
  requireAdmin(actor);
  await enforceAdminManageRateLimit(`article:${slug}`, meta?.ip ?? "unknown");
  try {
    await setArticleVisibility(slug, action, actor.id);
  } catch (error) {
    if (error instanceof Error && (error.message.includes("仍被 Wiki 页面") || error.message.includes("请先下架文章"))) {
      throw new AuthError("CONFLICT", error.message);
    }
    throw error;
  }
}
