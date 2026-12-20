import { NextResponse } from "next/server";
import { requireSession } from "@/lib/auth/service";
import { AuthError } from "@/lib/auth/errors";
import { adminCurrentArticleList, adminSaveCurrentArticle } from "@/lib/articles/service";
import { adminErrorResponse } from "@/lib/auth/route-utils";
import { requestMeta } from "@/lib/auth/http";

export async function GET(request: Request) {
  try {
    const actor = await requireSession({ admin: true });
    const params = new URL(request.url).searchParams;
    return NextResponse.json(await adminCurrentArticleList(actor, {
      category: params.get("category") || undefined,
      status: (params.get("status") === "visible" || params.get("status") === "hidden") ? params.get("status") as "visible" | "hidden" : undefined,
      search: params.get("search") || undefined,
      page: Number(params.get("page") || 1),
      pageSize: Number(params.get("pageSize") || 10),
    }));
  } catch (error) {
    return adminErrorResponse(error);
  }
}

export async function POST(request: Request) {
  try {
    const actor = await requireSession({ admin: true });
    const form = await request.formData();
    const contentRaw = form.get("content");
    let sourceMdx = form.get("sourceMdx");
    // JSON encoding preserves exact line endings across multipart serialization.
    if (form.get("sourceMdxEncoding") === "json" && typeof sourceMdx === "string") {
      try { sourceMdx = JSON.parse(sourceMdx); } catch { throw new AuthError("INVALID_INPUT", "Markdown 源文编码无效。"); }
    }
    if (sourceMdx !== null && typeof sourceMdx !== "string") throw new AuthError("INVALID_INPUT", "Markdown 源文必须是文本。");
    if (typeof sourceMdx === "string" && !sourceMdx.trim()) throw new AuthError("INVALID_INPUT", "正文不能为空。");
    if (typeof contentRaw !== "string" || !contentRaw.trim()) throw new AuthError("INVALID_INPUT", "正文不能为空。");
    const tags = form.getAll("tags").map(String);
    const temporaryImageKeys = form.getAll("uploadedImageKey").filter((value): value is string => typeof value === "string");
    const id = String(form.get("id") ?? "") || undefined;
    let content: unknown;
    if (typeof contentRaw === "string" && contentRaw.trim()) {
      try { content = JSON.parse(contentRaw); } catch { throw new AuthError("INVALID_INPUT", "正文格式无效。"); }
    }
    const articleId = await adminSaveCurrentArticle(actor, {
      id, title: String(form.get("title") ?? ""), summary: String(form.get("summary") ?? ""),
      category: String(form.get("category") ?? ""), tags, publishedAt: String(form.get("publishedAt") ?? ""),
      content, sourceMdx: sourceMdx ?? undefined, temporaryImageKeys, meta: requestMeta(request),
    });
    return NextResponse.json({ id: articleId }, { status: id ? 200 : 201 });
  } catch (error) {
    return adminErrorResponse(error);
  }
}
