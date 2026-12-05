import { NextResponse } from "next/server";
import { adminErrorResponse } from "@/lib/auth/route-utils";
import { isAuthError } from "@/lib/auth/errors";
import { isTemporaryQaDatabaseFailure, logQaDiagnostic } from "./diagnostics";

export async function adminQaErrorResponse(error: unknown, operation: string): Promise<NextResponse> {
  if (isAuthError(error)) return adminErrorResponse(error);

  if (error instanceof SyntaxError) {
    return NextResponse.json({ error: "请求格式无效。" }, { status: 400 });
  }

  await logQaDiagnostic(operation, error);
  return NextResponse.json(
    { error: "请求暂时无法完成，请稍后重试。" },
    { status: isTemporaryQaDatabaseFailure(error) ? 503 : 500 },
  );
}
