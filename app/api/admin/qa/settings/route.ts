import { NextResponse } from "next/server";
import { requireSession } from "@/lib/auth/service";
import { readBody } from "@/lib/auth/route-utils";
import { getAdminQaSettings } from "@/lib/qa";
import { resetQaSettings, updateQaSettings } from "@/lib/qa/settings";
import { adminQaErrorResponse } from "@/lib/qa/route-utils";
import type { QaThinkingMode } from "@/lib/qa/service";

export async function GET() {
  try {
    await requireSession({ admin: true });
    return NextResponse.json(await getAdminQaSettings());
  } catch (error) {
    return adminQaErrorResponse(error, "settings.view");
  }
}

export async function PATCH(request: Request) {
  try {
    const session = await requireSession({ admin: true });
    const body = await readBody(request);
    const input = body.reset === "true" ? undefined : {
      enabled: body.enabled === undefined ? undefined : body.enabled === "true",
      dailySuccessLimit: body.dailySuccessLimit === undefined ? undefined : Number(body.dailySuccessLimit),
      questionMaxChars: body.questionMaxChars === undefined ? undefined : Number(body.questionMaxChars),
      defaultThinkingMode: body.defaultThinkingMode === undefined ? undefined : body.defaultThinkingMode as QaThinkingMode,
      diagnosticLoggingEnabled: body.diagnosticLoggingEnabled === undefined ? undefined : body.diagnosticLoggingEnabled === "true",
      requestTimeoutSeconds: body.requestTimeoutSeconds === undefined ? undefined : Number(body.requestTimeoutSeconds),
      wikiMaxPages: body.wikiMaxPages === undefined ? undefined : Number(body.wikiMaxPages),
      articleFallbackMaxSources: body.articleFallbackMaxSources === undefined ? undefined : Number(body.articleFallbackMaxSources),
      wikiPageMaxChars: body.wikiPageMaxChars === undefined ? undefined : Number(body.wikiPageMaxChars),
      articleExcerptMaxChars: body.articleExcerptMaxChars === undefined ? undefined : Number(body.articleExcerptMaxChars),
      defaultModelId: body.defaultModelId === undefined ? undefined : body.defaultModelId,
    };
    const settings = input ? await updateQaSettings(session, input) : await resetQaSettings(session);
    return NextResponse.json(settings);
  } catch (error) {
    return adminQaErrorResponse(error, "settings.update");
  }
}
