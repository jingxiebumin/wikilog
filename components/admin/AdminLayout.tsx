import type { ReactNode } from "react";
import { GlassCard } from "@/components/ui/GlassCard";
import { AdminWorkspaceNav } from "@/components/admin-workspace-nav";

type AdminLayoutProps = {
  active: string;
  title: string;
  description?: string;
  children: ReactNode;
};

export function AdminLayout({ active, title, children }: AdminLayoutProps) {
  return (
    <div className="mx-auto grid w-full max-w-[1200px] grid-cols-1 items-start gap-6 px-6 pt-6 pb-8 md:grid-cols-[220px_1fr]">
      <GlassCard className="admin-layout-nav sticky top-24 self-start p-3" variant="admin">
        <AdminWorkspaceNav active={active} />
      </GlassCard>
      <GlassCard className={`admin-layout-content min-h-[calc(100vh-12.25rem)] flex flex-col p-6 md:p-8 ${active === "/admin/ai" ? "h-[calc(100vh-12.25rem)] min-h-[460px] overflow-hidden" : ""}`} variant="admin">
        <header className="shrink-0 mb-5 flex items-center gap-2 border-b border-zinc-200/70 pb-3.5 text-sm">
          <span aria-hidden="true" className="text-xs text-[#1B4332]">◆</span>
          <span className="text-zinc-500">管理员设置</span>
          <span aria-hidden="true" className="text-zinc-300">/</span>
          <span className="text-base font-semibold text-gray-900">{title}</span>
        </header>
        {children}
      </GlassCard>
    </div>
  );
}
