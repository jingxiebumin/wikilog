import { redirect, notFound } from "next/navigation";
import { AuthError } from "@/lib/auth/errors";
import { requireSession } from "@/lib/auth/service";
import { getAdminQaSettings, getAdminQaSession, listAdminQaSessions } from "@/lib/qa";
import { AdminQa } from "@/components/admin-qa";
import { GlassCard } from "@/components/ui/GlassCard";

export const dynamic = "force-dynamic";

export default async function AdminAiPage() {
  let operator;
  try {
    operator = await requireSession({ admin: true });
  } catch (error) {
    if (error instanceof AuthError && (error.code === "UNAUTHENTICATED" || error.code === "FORBIDDEN")) notFound();
    redirect("/login");
  }
  const settings = await getAdminQaSettings(operator);
  const sessions = settings.enabled ? await listAdminQaSessions(operator) : [];
  const firstSession = sessions[0] ? await getAdminQaSession(operator, sessions[0].id) : undefined;
  return (
    <div className="admin-ai-page max-w-[1360px] mx-auto px-6 py-4 flex h-full w-full items-center">
      <h1 className="sr-only">AI问答</h1>
      <GlassCard variant="admin" className="h-[calc(100vh-5.5rem)] min-h-[540px] flex flex-col overflow-hidden p-0 w-full">
        <AdminQa {...settings} initialMessages={firstSession?.messages ?? []} initialSessions={sessions} />
      </GlassCard>
    </div>
  );
}
