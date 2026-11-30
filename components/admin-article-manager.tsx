"use client";

import { useState } from "react";
import { FilePlus, Funnel } from "lucide-react";
import { getTaxonomyDisplayNames } from "@/lib/public-presentation";
import styles from "./admin-article-manager.module.css";
import { Button } from "@/components/ui/Button";
import { FORM_CONTROL_CLASS, FORM_SELECT_CLASS } from "@/components/ui/FormControls";
import { TextActionButton } from "@/components/ui/TextActionButton";
import { toast } from "@/components/toast";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { ADMIN_TABLE_ACTIONS_CLASS, ADMIN_TABLE_CELL_CLASS, ADMIN_TABLE_CLASS, ADMIN_TABLE_CONTAINER_CLASS, ADMIN_TABLE_HEAD_CLASS, ADMIN_TABLE_HEADER_CELL_CLASS, ADMIN_TABLE_ROW_CLASS } from "@/components/ui/AdminDataTable";

type Option = { slug: string; name: string };
type Article = {
  id: string; title: string; summary: string; publishedAt: string; category: string; tags: string[];
  createdAt: string; visibility: "visible" | "hidden"; sourceFilename: string; content?: unknown;
};
type Result = { articles: Article[]; total: number; page: number; pageSize: number };
export function AdminArticleManager({ initialResult, categories, tags }: { initialResult: Result; categories: Option[]; tags: Option[] }) {
  const [result, setResult] = useState(initialResult);
  const [filter, setFilter] = useState({ category: "", status: "", search: "", pageSize: "10" });
  const [busy, setBusy] = useState(false);
  const [pendingChange, setPendingChange] = useState<{ article: Article; action: "hide" | "restore" | "delete" }>();

  async function reload(page = 1, pageSize = filter.pageSize) {
    const query = new URLSearchParams({ page: String(page), pageSize });
    if (filter.category) query.set("category", filter.category);
    if (filter.status) query.set("status", filter.status);
    if (filter.search) query.set("search", filter.search);
    const response = await fetch(`/api/admin/articles?${query}`, { headers: { Accept: "application/json" } });
    if (!response.ok) throw new Error("文章列表加载失败。");
    setResult(await response.json() as Result);
  }

  async function change(article: Article, action: "hide" | "restore" | "delete") {
    const labels = { hide: "下架", restore: "上架", delete: "删除" };
    setBusy(true);
    try {
      const response = await fetch(`/api/admin/articles/${encodeURIComponent(article.id)}/visibility`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, confirmed: true }),
      });
      const payload = await response.json().catch(() => ({})) as { error?: string };
      if (!response.ok) throw new Error(payload.error ?? "操作失败，请稍后重试。");
      await reload(result.page); toast.success(`文章已${labels[action]}。`);
    } catch (caught) { toast.error(caught instanceof Error ? caught.message : "操作失败。"); }
    finally { setBusy(false); }
  }

  function askChange(article: Article, action: "hide" | "restore" | "delete") {
    setPendingChange({ article, action });
  }

  const totalPages = Math.max(1, Math.ceil(result.total / result.pageSize));
  return <div className={styles.manager}>
    <div className={`${styles.toolbar} mb-6 flex flex-wrap items-end justify-between gap-3`}>
      <div className={`${styles.filters} flex flex-wrap items-end gap-3`}>
        <label className="form-field">分类<select className={FORM_SELECT_CLASS} value={filter.category} onChange={(event) => setFilter({ ...filter, category: event.target.value })}><option value="">全部分类</option>{categories.map((item) => <option key={item.slug} value={item.slug}>{item.name}</option>)}</select></label>
        <label className="form-field">状态<select className={FORM_SELECT_CLASS} value={filter.status} onChange={(event) => setFilter({ ...filter, status: event.target.value })}><option value="">全部状态</option><option value="visible">上架</option><option value="hidden">下架</option></select></label>
        <label className="form-field">标题<input className={FORM_CONTROL_CLASS} value={filter.search} onChange={(event) => setFilter({ ...filter, search: event.target.value })} onKeyDown={(event) => { if (event.key === "Enter") void reload(1); }} placeholder="输入标题关键词" /></label>
        <Button className="filter-button h-9" disabled={busy} icon={<Funnel className="w-3.5 h-3.5 shrink-0" />} onClick={() => void reload(1).catch((caught: unknown) => toast.error(caught instanceof Error ? caught.message : "文章列表加载失败。"))} variant="neutral">筛选</Button>
      </div>
      <Button as="a" className="new-article-button" href="/admin/articles/new" icon={<FilePlus className="w-3.5 h-3.5 shrink-0" />} target="_blank" variant="primary">新建文章</Button>
    </div>
    <div className={ADMIN_TABLE_CONTAINER_CLASS}><table className={`${ADMIN_TABLE_CLASS} table-fixed`}><colgroup><col className="w-[30%]" /><col className="w-[10%]" /><col className="w-[16%]" /><col className="w-[11%]" /><col className="w-[11%]" /><col className="w-[8%]" /><col className="w-[14%] min-w-[138px] whitespace-nowrap" /></colgroup><thead className={ADMIN_TABLE_HEAD_CLASS}><tr>{["标题", "分类", "标签", "文章日期", "创建时间", "状态", "操作"].map((label) => <th className={ADMIN_TABLE_HEADER_CELL_CLASS} key={label}>{label}</th>)}</tr></thead><tbody>
      {result.articles.map((article) => <tr className={ADMIN_TABLE_ROW_CLASS} key={article.id}><td className={ADMIN_TABLE_CELL_CLASS}><a className="block cursor-pointer truncate text-gray-900 visited:text-gray-900 active:text-[#1B4332] hover:text-[#1B4332] transition-colors font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1B4332]/30" href={`/admin/articles/${encodeURIComponent(article.id)}/edit`} rel="noreferrer" target="_blank" title={article.title}>{article.title}</a></td><td className={`${ADMIN_TABLE_CELL_CLASS} whitespace-nowrap`}>{categories.find((item) => item.slug === article.category)?.name ?? article.category}</td><td className={ADMIN_TABLE_CELL_CLASS}><span className="block truncate text-zinc-600" title={getTaxonomyDisplayNames(article.tags, tags)}>{getTaxonomyDisplayNames(article.tags, tags) || "-"}</span></td><td className={`${ADMIN_TABLE_CELL_CLASS} whitespace-nowrap tabular-nums`}>{article.publishedAt}</td><td className={`${ADMIN_TABLE_CELL_CLASS} whitespace-nowrap tabular-nums`}>{article.createdAt.slice(0, 10)}</td><td className={`${ADMIN_TABLE_CELL_CLASS} whitespace-nowrap`}><span className={article.visibility === "visible" ? "inline-flex items-center rounded-full bg-emerald-900/10 px-2.5 py-0.5 text-xs font-medium text-[#1B4332]" : "inline-flex items-center rounded-full bg-zinc-100 px-2.5 py-0.5 text-xs font-medium text-zinc-600"}>{article.visibility === "visible" ? "上架" : "下架"}</span></td><td className={ADMIN_TABLE_CELL_CLASS}><div className={ADMIN_TABLE_ACTIONS_CLASS}><TextActionButton as="a" href={`/admin/articles/${encodeURIComponent(article.id)}/edit`} rel="noreferrer" target="_blank" variant="primary">编辑</TextActionButton>{article.visibility === "visible" ? <TextActionButton disabled={busy} onClick={() => askChange(article, "hide")} variant="secondary">下架</TextActionButton> : <><TextActionButton disabled={busy} onClick={() => askChange(article, "restore")} variant="primary">上架</TextActionButton><TextActionButton disabled={busy} onClick={() => askChange(article, "delete")} variant="danger">删除</TextActionButton></>}</div></td></tr>)}
      {result.articles.length === 0 ? <tr className={ADMIN_TABLE_ROW_CLASS}><td className={ADMIN_TABLE_CELL_CLASS} colSpan={7}>没有符合条件的文章。</td></tr> : null}
    </tbody></table></div>
    <div className="mt-4 flex flex-wrap items-center justify-between gap-4 border-t border-zinc-200/70 pt-5 text-sm">
      <div className="flex items-center gap-3 text-zinc-600">
        <span>共 {result.total} 篇 · 第 {result.page} / {totalPages} 页</span>
        <label className="flex items-center gap-2">每页<select className={FORM_SELECT_CLASS} value={filter.pageSize} onChange={(event) => { const value = event.target.value; setFilter((current) => ({ ...current, pageSize: value })); void reload(1, value).catch((caught: unknown) => toast.error(caught instanceof Error ? caught.message : "文章列表加载失败。")); }}><option value="10">10 条</option><option value="20">20 条</option><option value="50">50 条</option></select></label>
      </div>
      <div className="flex items-center gap-2">
        <button className="rounded-lg border border-zinc-200 bg-white/80 px-3.5 py-1.5 text-sm font-medium text-zinc-700 transition-colors hover:border-[#1B4332] hover:text-[#1B4332] disabled:pointer-events-none disabled:opacity-40" disabled={busy || result.page <= 1} onClick={() => void reload(result.page - 1).catch((caught: unknown) => toast.error(caught instanceof Error ? caught.message : "文章列表加载失败。"))} type="button">上一页</button>
        <button className="rounded-lg border border-zinc-200 bg-white/80 px-3.5 py-1.5 text-sm font-medium text-zinc-700 transition-colors hover:border-[#1B4332] hover:text-[#1B4332] disabled:pointer-events-none disabled:opacity-40" disabled={busy || result.page >= totalPages} onClick={() => void reload(result.page + 1).catch((caught: unknown) => toast.error(caught instanceof Error ? caught.message : "文章列表加载失败。"))} type="button">下一页</button>
      </div>
    </div>
    <ConfirmDialog
      confirmLabel={pendingChange?.action === "delete" ? "确认删除" : pendingChange?.action === "hide" ? "确认下架" : "确认上架"}
      message={pendingChange ? `确认${pendingChange.action === "delete" ? "删除" : pendingChange.action === "hide" ? "下架" : "上架"}“${pendingChange.article.title}”？` : ""}
      onCancel={() => setPendingChange(undefined)}
      onConfirm={() => { if (pendingChange) { const current = pendingChange; setPendingChange(undefined); void change(current.article, current.action); } }}
      open={Boolean(pendingChange)}
      title="确认文章操作"
    />
  </div>;
}
