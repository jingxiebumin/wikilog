import { NextResponse } from "next/server";
import { requireSession } from "@/lib/auth/service";
import { AuthError } from "@/lib/auth/errors";
import { adminErrorResponse } from "@/lib/auth/route-utils";
import {
  deleteAdminResumeImage,
  getAdminResumeImageView,
  saveAdminResumeImage,
} from "@/lib/admin-settings/resume-image-service";
import { validateResumeImageSize } from "@/lib/admin-settings/resume-image-storage";

export async function GET() {
  try {
    const session = await requireSession({ admin: true });
    return NextResponse.json({ image: await getAdminResumeImageView(session) });
  } catch (error) {
    return adminErrorResponse(error);
  }
}

export async function POST(request: Request) {
  try {
    const session = await requireSession({ admin: true });
    const form = await request.formData();
    const file = form.get("image");
    if (!(file instanceof File)) throw new AuthError("INVALID_INPUT", "请选择简历图片。");
    validateResumeImageSize(file.size);
    const image = await saveAdminResumeImage(session, {
      bytes: new Uint8Array(await file.arrayBuffer()),
      contentType: file.type,
    });
    return NextResponse.json({ image });
  } catch (error) {
    return adminErrorResponse(error);
  }
}

export async function DELETE() {
  try {
    const session = await requireSession({ admin: true });
    return NextResponse.json({ image: await deleteAdminResumeImage(session) });
  } catch (error) {
    return adminErrorResponse(error);
  }
}
