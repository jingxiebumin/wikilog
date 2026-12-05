import { requireSession } from "@/lib/auth/service";
import { readQaQuestionInput } from "@/lib/qa/question-input";
import { askAdminQaQuestionStream } from "@/lib/qa";
import { adminQaErrorResponse } from "@/lib/qa/route-utils";
import { createQaSseResponse } from "@/lib/qa/stream-route";

type RouteContext = { params: Promise<{ id: string }> };

export async function POST(request: Request, context: RouteContext) {
  try {
    const session = await requireSession({ admin: true });
    const [{ id }, body] = await Promise.all([context.params, readQaQuestionInput(request)]);
    const input = { sessionId: id, ...body };
    const abortController = new AbortController();
    return await createQaSseResponse(askAdminQaQuestionStream(session, input, AbortSignal.any([request.signal, abortController.signal])), abortController);
  } catch (error) {
    return adminQaErrorResponse(error, "messages.ask");
  }
}
