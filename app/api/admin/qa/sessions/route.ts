import { NextResponse } from "next/server";
import { requireSession } from "@/lib/auth/service";
import { readBody } from "@/lib/auth/route-utils";
import { askAdminQaQuestion, listAdminQaSessions } from "@/lib/qa";
import { adminQaErrorResponse } from "@/lib/qa/route-utils";
import type { QaThinkingMode } from "@/lib/qa/service";

export async function GET() {
  try {
    const session = await requireSession({ admin: true });
    return NextResponse.json({ sessions: await listAdminQaSessions(session) });
  } catch (error) {
    return adminQaErrorResponse(error, "sessions.list");
  }
}

export async function POST(request: Request) {
  try {
    const session = await requireSession({ admin: true });
    const body = await readBody(request);
    const answer = await askAdminQaQuestion(session, {
      question: body.question ?? "",
      modelId: body.modelId,
      thinkingMode: body.thinkingMode as QaThinkingMode | undefined,
    });
    return NextResponse.json(answer, { status: 201 });
  } catch (error) {
    return adminQaErrorResponse(error, "sessions.ask");
  }
}
