import type { ArticleBlock, ArticleContent } from "@/lib/content";
import { RichTextValidationError, validateRichTextDocument } from "./rich-text";

function validateLegacyBlock(value: unknown): ArticleBlock {
  if (typeof value !== "object" || value === null) throw new RichTextValidationError("旧正文节点无效。");
  const item = value as Record<string, unknown>;
  if (item.type === "paragraph" && typeof item.text === "string") return { type: "paragraph", text: item.text };
  if (item.type === "heading" && typeof item.text === "string" && (item.level === undefined || item.level === 2 || item.level === 3)) {
    return { type: "heading", text: item.text, level: item.level };
  }
  if (item.type === "code" && typeof item.code === "string" && typeof item.language === "string") return { type: "code", code: item.code, language: item.language };
  if (item.type === "list" && Array.isArray(item.items) && item.items.every((text) => typeof text === "string")) return { type: "list", items: item.items };
  if (item.type === "image" && typeof item.src === "string" && /^(https:\/\/[^\s<>]+|\/api\/article-images\/[^\s<>]+)$/.test(item.src) && typeof item.alt === "string") {
    return { type: "image", src: item.src, alt: item.alt };
  }
  throw new RichTextValidationError("旧正文节点无效。");
}

export function readStoredArticleContent(value: unknown, contentText: string, articleId: string): ArticleContent {
  try {
    return Array.isArray(value) ? value.map(validateLegacyBlock) : validateRichTextDocument(value, { allowLegacyExternalImages: true });
  } catch (error) {
    console.error("[articles] Invalid stored article content, using content_text", {
      articleId,
      error: error instanceof Error ? error.message : "Unknown content validation error",
    });
    return [{ type: "paragraph", text: contentText }];
  }
}
