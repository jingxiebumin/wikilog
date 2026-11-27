import { NextResponse } from "next/server";
import { requireSession } from "@/lib/auth/service";
import { adminErrorResponse } from "@/lib/auth/route-utils";
import { recordArticleImageUpload } from "@/lib/articles/repository";
import { removeArticleImage, storeArticleImages } from "@/lib/articles/image-storage";
import { enforceAdminManageRateLimit } from "@/lib/auth/admin-manage-rate-limit";
import { requestMeta } from "@/lib/auth/http";

export async function POST(request: Request) {
  try {
    const actor = await requireSession({ admin: true });
    await enforceAdminManageRateLimit("article-image-upload", requestMeta(request).ip ?? "unknown");
    const form = await request.formData();
    const image = form.get("image");
    if (!(image instanceof File) || image.size === 0) return NextResponse.json({ error: "请选择图片。" }, { status: 400 });
    const [stored] = await storeArticleImages([{ name: image.name, contentType: image.type, bytes: new Uint8Array(await image.arrayBuffer()) }]);
    try { await recordArticleImageUpload(stored.key, actor.id); }
    catch (error) { await removeArticleImage(stored.key); throw error; }
    return NextResponse.json({ key: stored.key, src: `/api/article-images/${stored.key}` }, { status: 201 });
  } catch (error) {
    return adminErrorResponse(error);
  }
}
