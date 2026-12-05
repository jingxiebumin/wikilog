import { NextResponse } from "next/server";
import { requireSession } from "@/lib/auth/service";
import { readQaQuestionInput } from "@/lib/qa/question-input";
import { askAdminQaQuestionStream, listAdminQaSessions } from "@/lib/qa";
import { adminQaErrorResponse } from "@/lib/qa/route-utils";
import { createQaSseResponse } from "@/lib/qa/stream-route";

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
    const input = await readQaQuestionInput(request);
    const abortController = new AbortController();
    return await createQaSseResponse(askAdminQaQuestionStream(session, input, AbortSignal.any([request.signal, abortController.signal])), abortController);
  } catch (error) {
    return adminQaErrorResponse(error, "sessions.ask");
  }
}
