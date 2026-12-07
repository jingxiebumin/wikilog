import { redirect, notFound } from "next/navigation";
import { AuthError } from "@/lib/auth/errors";
import { requireSession } from "@/lib/auth/service";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { getAdminQaSettings, listAdminQaSessions } from "@/lib/qa";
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
  return (
    <div className="admin-ai-page max-w-[1360px] mx-auto px-6 py-4 flex h-full w-full items-center">
      <h1 className="sr-only">AI问答</h1>
      <GlassCard variant="admin" className="h-[calc(100vh-5.5rem)] min-h-[540px] flex flex-col overflow-hidden p-0 w-full">
        <div className="h-12 shrink-0 flex items-center border-b border-zinc-200/80 px-5 md:px-6">
          <Link className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-zinc-600 transition-colors hover:bg-zinc-100/80 hover:text-[#1B4332]" href="/admin/settings">
            <ArrowLeft aria-hidden="true" className="h-3.5 w-3.5" />返回管理员设置
          </Link>
        </div>
        <AdminQa {...settings} initialMessages={[]} initialSessions={sessions} startNewSession />
      </GlassCard>
    </div>
  );
}
