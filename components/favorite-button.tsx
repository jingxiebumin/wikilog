"use client";

import { useState } from "react";
import { toast } from "@/components/toast";
import { Bookmark, BookmarkCheck } from "lucide-react";

export function FavoriteButton({ slug, initialFavorite }: { slug: string; initialFavorite: boolean }) {
  const [favorited, setFavorited] = useState(initialFavorite);
  const [busy, setBusy] = useState(false);

  async function toggle() {
    setBusy(true);
    try {
      const response = await fetch(`/api/favorites/${encodeURIComponent(slug)}`, {
        method: favorited ? "DELETE" : "POST",
        headers: { Accept: "application/json" },
      });
      if (!response.ok) {
        const payload = await response.json().catch(() => ({})) as { error?: string };
        throw new Error(payload.error ?? "收藏操作暂时无法完成。");
      }
      setFavorited(!favorited);
    } catch (caught) {
      toast.error(caught instanceof Error ? caught.message : "收藏操作暂时无法完成。");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="favorite-control">
      <button className={`inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition-colors ${favorited ? "border-[#1B4332]/40 bg-[#ECFDF5] text-[#1B4332]" : "border-zinc-200/90 bg-white/75 text-zinc-700 hover:border-[#1B4332] hover:bg-[#ECFDF5] hover:text-[#1B4332]"}`} aria-label={favorited ? "取消收藏" : "收藏文章"} aria-pressed={favorited} disabled={busy} onClick={() => void toggle()} title={favorited ? "取消收藏" : "收藏文章"} type="button">
        {favorited ? <BookmarkCheck aria-hidden="true" className="h-3.5 w-3.5 shrink-0" /> : <Bookmark aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />}
        <span>{favorited ? "已收藏" : "收藏"}</span>
      </button>
    </div>
  );
}
