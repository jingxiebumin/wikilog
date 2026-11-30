"use client";

import { toast } from "@/components/toast";
import { useState } from "react";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";

export function ArticlePreviewActions({ id, visibility }: { id: string; visibility: "visible" | "hidden" }) {
  const [confirmOpen, setConfirmOpen] = useState(false);
  const action = visibility === "visible" ? "hide" : "restore";
  const label = visibility === "visible" ? "下架" : "上架";
  async function changeVisibility() {
    const response = await fetch(`/api/admin/articles/${encodeURIComponent(id)}/visibility`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, confirmed: true }),
    });
    if (!response.ok) {
      const payload = await response.json().catch(() => ({})) as { error?: string };
      toast.error(payload.error ?? "操作失败，请稍后重试。");
      return;
    }
    window.location.reload();
  }
  return <>
    <span className="preview-actions"><span>{visibility === "visible" ? "当前上架" : "当前下架"}</span><button onClick={() => setConfirmOpen(true)} type="button">{label}</button></span>
    <ConfirmDialog
      confirmLabel={label}
      message={action === "hide" ? "确认下架这篇文章？" : "确认上架这篇文章？"}
      onCancel={() => setConfirmOpen(false)}
      onConfirm={() => { setConfirmOpen(false); void changeVisibility(); }}
      open={confirmOpen}
      title="确认文章状态"
    />
  </>;
}
