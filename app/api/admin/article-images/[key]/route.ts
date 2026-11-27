import { NextResponse } from "next/server";
import { requireSession } from "@/lib/auth/service";
import { adminErrorResponse } from "@/lib/auth/route-utils";
import { forgetArticleImageUpload } from "@/lib/articles/repository";
import { removeArticleImage } from "@/lib/articles/image-storage";

export async function DELETE(_request: Request, context: { params: Promise<{ key: string }> }) {
  try {
    const actor = await requireSession({ admin: true });
    const { key } = await context.params;
    if (await forgetArticleImageUpload(key, actor.id)) await removeArticleImage(key);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return adminErrorResponse(error);
  }
}
