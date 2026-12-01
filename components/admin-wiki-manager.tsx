"use client";

import { useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { FilePlus, GitMerge, X } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { FORM_CONTROL_CLASS, FORM_LABEL_CLASS, FORM_SELECT_CLASS, TEXTAREA_CONTROL_CLASS } from "@/components/ui/FormControls";
import { TextActionButton } from "@/components/ui/TextActionButton";
import { ADMIN_TABLE_ACTIONS_CLASS, ADMIN_TABLE_CELL_CLASS, ADMIN_TABLE_CLASS, ADMIN_TABLE_CONTAINER_CLASS, ADMIN_TABLE_HEAD_CLASS, ADMIN_TABLE_HEADER_CELL_CLASS, ADMIN_TABLE_ROW_CLASS } from "@/components/ui/AdminDataTable";
import { toast } from "@/components/toast";
import { ConfirmModal } from "@/components/ui/ConfirmModal";

type WikiVersion = {
  id: string;
  versionNumber: number;
  status: "draft" | "published" | "archived";
  title: string;
  body: string;
  createdAt: string;
  sources: Array<{ articleVersionId: string; articleSlug: string; articleTitle: string }>;
  relatedSlugs: string[];
  mergeSourceSlug?: string;
};

type WikiPage = {
  id: string;
  slug: string;
  state: "active" | "merged";
  redirectTo?: string;
  current?: { id: string; title: string | null; status: string | null };
  versions: WikiVersion[];
};

type Option = { slug: string; name: string };
type PublishedArticle = { id: string; slug: string; title: string; versionNumber: number; category: string; tags: string[] };
type Editor = { slug: string; title: string; body: string; sourceIds: string[]; relatedSlugs: string[] };

const statusLabel = (status: WikiVersion["status"]) => status === "draft" ? "待发布草稿" : "当前公开内容";

async function requestJson(url: string, method: string, body?: unknown) {
  const response = await fetch(url, {
    method,
    headers: { Accept: "application/json", ...(body ? { "Content-Type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const payload = await response.json().catch(() => ({})) as { error?: string };
  if (!response.ok) throw new Error(payload.error ?? "请求无法完成，请稍后重试。");
  return payload;
}

export function AdminWikiManager({ initialPages, publishedArticles, categories, tags }: {
  initialPages: WikiPage[];
  publishedArticles: PublishedArticle[];
  categories: Option[];
  tags: Option[];
}) {
  const [pages, setPages] = useState(initialPages);
  const [editor, setEditor] = useState<Editor>({ slug: "", title: "", body: "", sourceIds: [], relatedSlugs: [] });
  const [editingSlug, setEditingSlug] = useState<string>();
  const [editorOpen, setEditorOpen] = useState(false);
  const [sourceSearch, setSourceSearch] = useState("");
  const [sourceCategory, setSourceCategory] = useState("");
  const [sourceTag, setSourceTag] = useState("");
  const [selectedPreview, setSelectedPreview] = useState<{ slug: string; version: WikiVersion }>();
  const [mergeOpen, setMergeOpen] = useState(false);
  const [merge, setMerge] = useState({ sourceSlug: "", targetSlug: "" });
  const [pendingDelete, setPendingDelete] = useState<{ page: WikiPage; aliases: WikiPage[] }>();
  const [busy, setBusy] = useState(false);

  function resetSourceFilters() {
    setSourceSearch("");
    setSourceCategory("");
    setSourceTag("");
  }

  function closeEditor() {
    resetSourceFilters();
    setEditorOpen(false);
  }

  async function reloadPages() {
    const result = await requestJson("/api/admin/wiki", "GET") as { pages: WikiPage[] };
    setPages(result.pages);
  }

  function startNewPage() {
    resetSourceFilters();
    setEditingSlug(undefined);
    setEditor({ slug: "", title: "", body: "", sourceIds: [], relatedSlugs: [] });
    setEditorOpen(true);
  }

  async function editPage(page: WikiPage) {
    setBusy(true);
    try {
      const result = await requestJson(`/api/admin/wiki/${encodeURIComponent(page.slug)}`, "GET") as { versions: WikiVersion[] };
      const version = result.versions.find(({ status }) => status === "draft")
        ?? result.versions.find(({ status }) => status === "published");
      setEditingSlug(page.slug);
      setEditor({
        slug: page.slug,
        title: version?.title ?? "",
        body: version?.body ?? "",
        sourceIds: version?.sources.map(({ articleVersionId }) => articleVersionId) ?? [],
        relatedSlugs: version?.relatedSlugs ?? [],
      });
      resetSourceFilters();
      setEditorOpen(true);
    } catch (caught) {
      toast.error(caught instanceof Error ? caught.message : "无法读取 Wiki 页面。");
    } finally {
      setBusy(false);
    }
  }

  async function saveDraft(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      const path = editingSlug ? `/api/admin/wiki/${encodeURIComponent(editingSlug)}` : "/api/admin/wiki";
      await requestJson(path, "POST", {
        slug: editor.slug,
        title: editor.title,
        body: editor.body,
        sourceArticleVersionIds: editor.sourceIds,
        relatedSlugs: editor.relatedSlugs,
      });
      await reloadPages();
      toast.success("草稿已保存，公开页面保持不变。");
      closeEditor();
    } catch (caught) {
      toast.error(caught instanceof Error ? caught.message : "无法保存 Wiki 草稿。");
    } finally {
      setBusy(false);
    }
  }

  async function publish(page: WikiPage, version: WikiVersion) {
    setBusy(true);
    try {
      await requestJson(`/api/admin/wiki/pages/${encodeURIComponent(page.id)}/versions/${encodeURIComponent(version.id)}/publish`, "POST");
      await reloadPages();
      toast.success(`“${version.title}”已发布。`);
      if (selectedPreview?.slug === page.slug) {
        const result = await requestJson(`/api/admin/wiki/${encodeURIComponent(page.slug)}`, "GET") as { versions: WikiVersion[] };
        const version = result.versions.find(({ status }) => status === "published");
        if (version) setSelectedPreview({ slug: page.slug, version });
        else setSelectedPreview(undefined);
      }
    } catch (caught) {
      toast.error(caught instanceof Error ? caught.message : "无法发布 Wiki 页面。");
    } finally {
      setBusy(false);
    }
  }

  async function mergePages(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      await requestJson("/api/admin/wiki/merge", "POST", merge);
      await reloadPages();
      const result = await requestJson(`/api/admin/wiki/${encodeURIComponent(merge.targetSlug)}`, "GET") as { versions: WikiVersion[] };
      const draft = result.versions.find(({ status }) => status === "draft");
      if (draft) {
        setEditingSlug(merge.targetSlug);
        setEditor({
          slug: merge.targetSlug,
          title: draft.title,
          body: draft.body,
          sourceIds: draft.sources.map(({ articleVersionId }) => articleVersionId),
          relatedSlugs: draft.relatedSlugs,
        });
        resetSourceFilters();
        setMergeOpen(false);
        setEditorOpen(true);
      }
      toast.success("合并草稿已创建；审核发布前，两个页面仍保持原状。");
    } catch (caught) {
      toast.error(caught instanceof Error ? caught.message : "无法创建合并草稿。");
    } finally {
      setBusy(false);
    }
  }

  function redirectsTo(targetSlug: string) {
    return pages.filter((candidate) => {
      if (candidate.state !== "merged") return false;
      let redirect = candidate.redirectTo;
      const seen = new Set<string>();
      while (redirect && !seen.has(redirect)) {
        if (redirect === targetSlug) return true;
        seen.add(redirect);
        redirect = pages.find(({ slug }) => slug === redirect)?.redirectTo;
      }
      return false;
    });
  }

  async function deletePage(page: WikiPage) {
    setBusy(true);
    try {
      await requestJson(`/api/admin/wiki/${encodeURIComponent(page.slug)}`, "DELETE", { confirmed: true });
      await reloadPages();
      setPendingDelete(undefined);
      toast.success("Wiki 页面已删除。");
    } catch (caught) {
      toast.error(caught instanceof Error ? caught.message : "无法删除 Wiki 页面。");
    } finally { setBusy(false); }
  }

  function toggleValue(values: string[], value: string) {
    return values.includes(value) ? values.filter((item) => item !== value) : [...values, value];
  }

  const mergeablePages = pages.filter((page) => page.state === "active" && page.current?.status === "published");
  const relatedPages = pages.filter((page) => page.state === "active" && page.slug !== editor.slug && page.current?.status === "published");
  const filteredArticles = publishedArticles.filter((article) =>
    article.title.toLocaleLowerCase().includes(sourceSearch.trim().toLocaleLowerCase())
      && (!sourceCategory || article.category === sourceCategory)
      && (!sourceTag || article.tags.includes(sourceTag)),
  );

  return (
    <div className="admin-article-manager">
      <div className="admin-article-actions flex items-center gap-3">
        <Button icon={<FilePlus className="w-3.5 h-3.5 shrink-0" />} onClick={startNewPage} type="button" variant="primary">创建 Wiki 页面</Button>
        <Button icon={<GitMerge className="w-3.5 h-3.5 shrink-0" />} onClick={() => setMergeOpen(true)} type="button" variant="primary">合并页面</Button>
      </div>

      <section className="admin-article-list">
        <h2>Wiki 页面</h2>
        {pages.length === 0 ? <p className="form-help">暂无 Wiki 页面。</p> : (
          <div className={ADMIN_TABLE_CONTAINER_CLASS}>
            <table className={ADMIN_TABLE_CLASS}>
              <thead className={ADMIN_TABLE_HEAD_CLASS}>
                <tr>{["标题", "标识", "状态", "备注/草稿", "操作"].map((label) => <th className={ADMIN_TABLE_HEADER_CELL_CLASS} key={label}>{label}</th>)}</tr>
              </thead>
              <tbody>
                {pages.map((page) => {
                  const draft = page.versions.find(({ status }) => status === "draft");
                  const current = page.versions.find(({ status }) => status === "published");
                  const title = page.current?.title ?? draft?.title ?? page.slug;
                  const status = page.state === "merged" ? "已合并" : page.current?.status === "published" ? "已公开" : "未公开";
                  const note = page.state === "merged" ? `跳转至 ${page.redirectTo ?? "目标主题"}` : draft ? "有一份待发布草稿" : "-";
                  return (
                    <tr className={ADMIN_TABLE_ROW_CLASS} key={page.id}>
                      <td className={ADMIN_TABLE_CELL_CLASS}>{title}</td>
                      <td className={`${ADMIN_TABLE_CELL_CLASS} whitespace-nowrap`}>{page.slug}</td>
                      <td className={`${ADMIN_TABLE_CELL_CLASS} whitespace-nowrap`}>{status}</td>
                      <td className={ADMIN_TABLE_CELL_CLASS}>{note}</td>
                      <td className={ADMIN_TABLE_CELL_CLASS}>
                        <div className={ADMIN_TABLE_ACTIONS_CLASS}>
                          {page.state === "active" ? <TextActionButton disabled={busy} onClick={() => void editPage(page)} variant="primary">编辑</TextActionButton> : null}
                          {current ? <TextActionButton disabled={busy} onClick={() => setSelectedPreview({ slug: page.slug, version: current })} variant="secondary">查看公开内容</TextActionButton> : null}
                          {page.state === "active" && draft ? <TextActionButton disabled={busy} onClick={() => setSelectedPreview({ slug: page.slug, version: draft })} variant="secondary">预览待发布草稿</TextActionButton> : null}
                          <TextActionButton disabled={busy} onClick={() => setPendingDelete({ page, aliases: page.state === "active" ? redirectsTo(page.slug) : [] })} variant="danger">删除</TextActionButton>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {editorOpen && typeof document !== "undefined" ? createPortal(<div className="fixed inset-0 z-[120] flex items-center justify-center p-4 bg-zinc-950/35">
        <section aria-label={editingSlug ? "编辑 Wiki 页面" : "创建 Wiki 页面"} aria-modal="true" className="relative w-full max-w-[660px] max-h-[82vh] flex flex-col bg-white/95 backdrop-blur-xl border border-zinc-200/80 rounded-2xl shadow-xl overflow-hidden" role="dialog">
          <header className="px-6 py-4 border-b border-zinc-200/70 flex items-center justify-between shrink-0">
            <h2 className="m-0 text-lg font-semibold text-zinc-900">{editingSlug ? "编辑 Wiki 页面" : "创建 Wiki 页面"}</h2>
            <button aria-label="关闭" className="w-8 h-8 inline-flex items-center justify-center rounded-lg text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 focus:outline-none focus:ring-2 focus:ring-[#1B4332]/20" disabled={busy} onClick={closeEditor} type="button"><X aria-hidden="true" className="w-4 h-4" /></button>
          </header>
          <form className="min-h-0 flex flex-1 flex-col" onSubmit={saveDraft}>
            <div className="w-full max-w-full min-w-0 min-h-0 flex-1 overflow-y-auto overflow-x-hidden thin-scrollbar px-6 py-5 space-y-4">
              <label><span className={FORM_LABEL_CLASS}>页面地址</span><input className={FORM_CONTROL_CLASS} autoComplete="off" disabled={Boolean(editingSlug)} maxLength={120} onChange={(event) => setEditor({ ...editor, slug: event.target.value })} pattern="[a-z0-9]+(-[a-z0-9]+)*" placeholder="database-transactions" required value={editor.slug} /></label>
              <label><span className={FORM_LABEL_CLASS}>页面标题</span><input className={FORM_CONTROL_CLASS} maxLength={160} onChange={(event) => setEditor({ ...editor, title: event.target.value })} required value={editor.title} /></label>
              <label><span className={FORM_LABEL_CLASS}>正文</span><textarea className={`${TEXTAREA_CONTROL_CLASS} min-h-[160px] resize-y`} onChange={(event) => setEditor({ ...editor, body: event.target.value })} required rows={7} value={editor.body} /></label>
              <fieldset className="w-full max-w-full min-w-0 overflow-hidden space-y-1.5">
                <legend className={FORM_LABEL_CLASS}>有效文章来源</legend>
                <div className="w-full max-w-full min-w-0 overflow-hidden rounded-lg border border-zinc-300 bg-white/90">
                  <div className="w-full p-2.5 border-b border-zinc-200/80 bg-zinc-50/60 flex items-center gap-2">
                    <input aria-label="搜索文章来源标题" className="flex-1 min-w-0 h-8 rounded-md border border-zinc-300 bg-white px-2.5 text-xs placeholder:text-zinc-400 focus:border-[#1B4332] focus:outline-none" onChange={(event) => setSourceSearch(event.target.value)} placeholder="搜索文章标题..." type="search" value={sourceSearch} />
                    <select aria-label="按分类筛选" className="shrink-0 max-w-[110px] h-8 truncate rounded-md border border-zinc-300 bg-white px-2 text-xs text-zinc-700 focus:border-[#1B4332] focus:outline-none" onChange={(event) => setSourceCategory(event.target.value)} value={sourceCategory}>
                      <option value="">全部分类</option>
                      {categories.map((category) => <option key={category.slug} value={category.slug}>{category.name}</option>)}
                    </select>
                    <select aria-label="按标签筛选" className="shrink-0 max-w-[110px] h-8 truncate rounded-md border border-zinc-300 bg-white px-2 text-xs text-zinc-700 focus:border-[#1B4332] focus:outline-none" onChange={(event) => setSourceTag(event.target.value)} value={sourceTag}>
                      <option value="">全部标签</option>
                      {tags.map((tag) => <option key={tag.slug} value={tag.slug}>{tag.name}</option>)}
                    </select>
                    <span className="ml-auto whitespace-nowrap text-xs text-zinc-500">已选 {editor.sourceIds.length} 篇</span>
                  </div>
                  {publishedArticles.length === 0 ? <p className="px-3 py-3 text-xs text-zinc-500">当前没有可引用的已发布文章。</p> : (
                    <div className="w-full max-h-36 overflow-y-auto overflow-x-hidden thin-scrollbar divide-y divide-zinc-100">
                      {filteredArticles.length ? filteredArticles.map((article) => (
                        <label className="w-full min-w-0 flex items-center gap-2.5 px-3 py-2 text-sm hover:bg-emerald-950/[0.03] cursor-pointer select-none" key={article.id}>
                          <input checked={editor.sourceIds.includes(article.id)} className="!w-4 !h-4 shrink-0 accent-[#1B4332]" onChange={() => setEditor({ ...editor, sourceIds: toggleValue(editor.sourceIds, article.id) })} type="checkbox" />
                          <span className="flex-1 min-w-0 truncate text-zinc-800" title={article.title}>{article.title}</span>
                          <span className="shrink-0 text-[11px] px-1.5 py-0.5 rounded bg-zinc-100 text-zinc-500">{categories.find(({ slug }) => slug === article.category)?.name ?? article.category}</span>
                        </label>
                      )) : <p className="px-3 py-3 text-xs text-zinc-500">没有匹配的文章。</p>}
                    </div>
                  )}
                </div>
              </fieldset>
              <div className="space-y-1.5">
                <label className={FORM_LABEL_CLASS} htmlFor="related-wiki-page">相关 Wiki 页面</label>
                {editor.relatedSlugs.length ? <div className="mb-2 flex flex-wrap gap-1.5">
                  {editor.relatedSlugs.map((slug) => {
                    const page = relatedPages.find((item) => item.slug === slug);
                    return <span className="inline-flex items-center gap-1.5 bg-emerald-900/10 text-[#1B4332] text-xs px-2 py-0.5 rounded-md" key={slug}>{page?.current?.title ?? slug}<button aria-label={`移除相关页面 ${page?.current?.title ?? slug}`} className="rounded hover:bg-emerald-900/10" disabled={busy} onClick={() => setEditor({ ...editor, relatedSlugs: editor.relatedSlugs.filter((item) => item !== slug) })} type="button"><X aria-hidden="true" className="w-3 h-3" /></button></span>;
                  })}
                </div> : null}
                <select className={`${FORM_SELECT_CLASS} w-full`} id="related-wiki-page" onChange={(event) => {
                  if (event.target.value) setEditor({ ...editor, relatedSlugs: [...editor.relatedSlugs, event.target.value] });
                  event.target.value = "";
                }} value="">
                  <option value="">{relatedPages.some((page) => !editor.relatedSlugs.includes(page.slug)) ? "选择要关联的 Wiki 页面" : "没有更多可关联页面"}</option>
                  {relatedPages.filter((page) => !editor.relatedSlugs.includes(page.slug)).map((page) => <option key={page.slug} value={page.slug}>{page.current?.title} · {page.slug}</option>)}
                </select>
              </div>
            </div>
            <footer className="px-6 py-3.5 border-t border-zinc-200/70 bg-zinc-50/70 flex items-center justify-end gap-3 shrink-0">
              <Button className="h-9" disabled={busy} type="submit" variant="primary">{busy ? "保存中…" : "保存待发布草稿"}</Button>
              <Button className="h-9" disabled={busy} onClick={closeEditor} type="button" variant="neutral">取消</Button>
            </footer>
          </form>
        </section>
      </div>, document.body) : null}

      {selectedPreview && typeof document !== "undefined" ? createPortal(<div className="fixed inset-0 z-[120] flex items-center justify-center p-4 bg-zinc-950/35">
        <section aria-label={`${selectedPreview.slug} Wiki 详情预览`} aria-modal="true" className="relative w-full max-w-[660px] max-h-[82vh] flex flex-col bg-white border border-zinc-200 rounded-2xl shadow-xl overflow-hidden" role="dialog">
          <header className="px-6 py-4 border-b border-zinc-200 flex items-center justify-between gap-3 shrink-0">
            <div className="flex min-w-0 items-center gap-2.5">
              <span className="font-mono text-xs px-2 py-0.5 rounded-md bg-emerald-900/10 text-[#1B4332]">{selectedPreview.slug}</span>
              <span className="text-xs text-zinc-500">{statusLabel(selectedPreview.version.status)}</span>
            </div>
            <button aria-label="关闭" className="w-8 h-8 rounded-lg border border-zinc-200 bg-white text-zinc-500 hover:text-gray-900 hover:border-zinc-300 flex items-center justify-center transition-colors cursor-pointer shrink-0" onClick={() => setSelectedPreview(undefined)} type="button"><X aria-hidden="true" className="w-4 h-4" /></button>
          </header>
          <div className="flex-1 overflow-y-auto overflow-x-hidden thin-scrollbar px-6 py-5 space-y-6">
            <section>
              <h2 className="text-xl font-bold text-gray-900 mb-3">{selectedPreview.version.title}</h2>
              <div className="text-sm leading-relaxed text-zinc-700 space-y-3">
                {selectedPreview.version.body.split(/\n\s*\n/).map((paragraph, index) => <p className="whitespace-pre-wrap" key={`${index}-${paragraph.slice(0, 20)}`}>{paragraph}</p>)}
              </div>
            </section>
            <section>
              <h3 className="text-xs font-semibold text-zinc-500 mb-2.5">文章来源</h3>
              <div className="rounded-xl bg-emerald-950/[0.03] border border-emerald-900/10 divide-y divide-emerald-900/10">
                {selectedPreview.version.sources.length ? selectedPreview.version.sources.map((source) => <div className="px-3.5 py-2.5 text-sm text-zinc-800" key={source.articleVersionId}>{source.articleTitle}</div>) : <div className="px-3.5 py-2.5 text-sm text-zinc-500">无</div>}
              </div>
            </section>
            <section>
              <h3 className="text-xs font-semibold text-zinc-500 mb-2.5">相关页面</h3>
              {selectedPreview.version.relatedSlugs.length ? <div className="flex flex-wrap gap-2">
                {selectedPreview.version.relatedSlugs.map((slug) => <span className="inline-flex items-center px-2.5 py-1 rounded-md text-xs font-mono bg-emerald-900/10 text-[#1B4332]" key={slug}>{slug}</span>)}
              </div> : <p className="text-sm text-zinc-500">无</p>}
            </section>
            {selectedPreview.version.status === "draft" ? <div className="flex justify-end">
              <Button disabled={busy} onClick={() => {
                const page = pages.find((item) => item.slug === selectedPreview.slug);
                if (page) void publish(page, selectedPreview.version);
              }} type="button" variant="primary">确认发布</Button>
            </div> : null}
          </div>
        </section>
      </div>, document.body) : null}

      {mergeOpen ? <dialog aria-label="合并 Wiki 页面" aria-modal="true" className="admin-reader-dialog" open>
        <form onSubmit={mergePages}>
          <h2>合并 Wiki 页面</h2>
          <p>系统汇总来源文章和相关页面；合并草稿发布前，两页保持原样。</p>
          <label className="form-field"><span className={FORM_LABEL_CLASS}>并入页面</span><select className={FORM_SELECT_CLASS} onChange={(event) => setMerge({ ...merge, sourceSlug: event.target.value })} required value={merge.sourceSlug}><option value="">选择并入页面</option>{mergeablePages.map((page) => <option key={page.slug} value={page.slug}>{page.current?.title} · {page.slug}</option>)}</select></label>
          <label className="form-field"><span className={FORM_LABEL_CLASS}>保留页面</span><select className={FORM_SELECT_CLASS} onChange={(event) => setMerge({ ...merge, targetSlug: event.target.value })} required value={merge.targetSlug}><option value="">选择保留页面</option>{mergeablePages.filter((page) => page.slug !== merge.sourceSlug).map((page) => <option key={page.slug} value={page.slug}>{page.current?.title} · {page.slug}</option>)}</select></label>
          <div className="admin-article-actions"><Button disabled={busy || mergeablePages.length < 2} type="submit" variant="primary">{busy ? "处理中…" : "准备合并草稿"}</Button><Button disabled={busy} onClick={() => setMergeOpen(false)} type="button" variant="neutral">取消</Button></div>
        </form>
      </dialog> : null}
      <ConfirmModal
        confirmLabel="确认删除"
        details={pendingDelete?.aliases.length ? <><strong>将一并删除合并别名：</strong><div>{pendingDelete.aliases.map(({ slug }) => slug).join("、")}</div></> : undefined}
        description={pendingDelete ? <>确定删除 Wiki 页面 <strong className="text-zinc-900">{pendingDelete.page.current?.title ?? pendingDelete.page.slug}</strong>（<code className="text-zinc-900">{pendingDelete.page.slug}</code>）吗？删除后无法恢复。</> : undefined}
        onCancel={() => { if (!busy) setPendingDelete(undefined); }}
        onConfirm={() => { if (pendingDelete) void deletePage(pendingDelete.page); }}
        open={Boolean(pendingDelete)}
        busy={busy}
        title="删除 Wiki 页面"
      />
    </div>
  );
}
