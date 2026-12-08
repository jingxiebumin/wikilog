import { NextResponse } from "next/server";
import { requireSession } from "@/lib/auth/service";
import { adminQaErrorResponse } from "@/lib/qa/route-utils";
import { readQaSessionUpdateInput } from "@/lib/qa/question-input";
import { clearAdminQaArticleScope, deleteAdminQaSession, getAdminQaSession, updateAdminQaThinkingMode } from "@/lib/qa";

type RouteContext = { params: Promise<{ id: string }> };

export async function GET(_request: Request, context: RouteContext) {
  try {
    const session = await requireSession({ admin: true });
    const { id } = await context.params;
    return NextResponse.json({ session: await getAdminQaSession(session, id) });
  } catch (error) {
    return adminQaErrorResponse(error, "sessions.get");
  }
}

export async function DELETE(_request: Request, context: RouteContext) {
  try {
    const session = await requireSession({ admin: true });
    const { id } = await context.params;
    await deleteAdminQaSession(session, id);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return adminQaErrorResponse(error, "sessions.delete");
  }
}

export async function PATCH(request: Request, context: RouteContext) {
  try {
    const session = await requireSession({ admin: true });
    const [{ id }, update] = await Promise.all([context.params, readQaSessionUpdateInput(request)]);
    if (update.scope === "theme") return NextResponse.json(await clearAdminQaArticleScope(session, id));
    return NextResponse.json(await updateAdminQaThinkingMode(session, id, update.thinkingMode));
  } catch (error) {
    return adminQaErrorResponse(error, "sessions.update-thinking-mode");
  }
}
