import { NextResponse } from "next/server";
import { requireSession } from "@/lib/auth/service";
import { getAdminQaSettingsView, resetQaSettings, updateQaSettings } from "@/lib/qa/settings";
import { readQaSettingsInput } from "@/lib/qa/settings-input";
import { adminQaErrorResponse } from "@/lib/qa/route-utils";

export async function GET() {
  try {
    const session = await requireSession({ admin: true });
    return NextResponse.json(await getAdminQaSettingsView(session));
  } catch (error) {
    return adminQaErrorResponse(error, "settings.view");
  }
}

export async function PATCH(request: Request) {
  try {
    const session = await requireSession({ admin: true });
    const { reset, input } = await readQaSettingsInput(request);
    if (reset) await resetQaSettings(session);
    else await updateQaSettings(session, input);
    return NextResponse.json(await getAdminQaSettingsView(session));
  } catch (error) {
    return adminQaErrorResponse(error, "settings.update");
  }
}
