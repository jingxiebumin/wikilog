"use client";

import { useState, type FormEvent } from "react";
import { FilePlus, GitMerge } from "lucide-react";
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

type PublishedArticle = { id: string; slug: string; title: string; versionNumber: number };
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

export function AdminWikiManager({ initialPages, publishedArticles }: {
  initialPages: WikiPage[];
  publishedArticles: PublishedArticle[];
}) {
  const [pages, setPages] = useState(initialPages);
  const [editor, setEditor] = useState<Editor>({ slug: "", title: "", body: "", sourceIds: [], relatedSlugs: [] });
  const [editingSlug, setEditingSlug] = useState<string>();
  const [editorOpen, setEditorOpen] = useState(false);
  const [selectedPreview, setSelectedPreview] = useState<{ slug: string; version: WikiVersion }>();
  const [mergeOpen, setMergeOpen] = useState(false);
  const [merge, setMerge] = useState({ sourceSlug: "", targetSlug: "" });
  const [pendingDelete, setPendingDelete] = useState<{ page: WikiPage; aliases: WikiPage[] }>();
  const [busy, setBusy] = useState(false);

  async function reloadPages() {
    const result = await requestJson("/api/admin/wiki", "GET") as { pages: WikiPage[] };
    setPages(result.pages);
  }

  function startNewPage() {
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
      setEditorOpen(false);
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

      {editorOpen ? <dialog aria-label={editingSlug ? `编辑 Wiki 页面 ${editingSlug}` : "新建 Wiki 页面"} aria-modal="true" className="admin-reader-dialog" open>
        <form onSubmit={saveDraft}>
          <h2>{editingSlug ? `编辑 ${editingSlug}` : "新建 Wiki 页面"}</h2>
          <p>保存后只更新待发布草稿；当前公开页面会保持不变。</p>
          <label className="form-field"><span className={FORM_LABEL_CLASS}>页面地址</span><input className={FORM_CONTROL_CLASS} autoComplete="off" disabled={Boolean(editingSlug)} maxLength={120} onChange={(event) => setEditor({ ...editor, slug: event.target.value })} pattern="[a-z0-9]+(-[a-z0-9]+)*" placeholder="database-transactions" required value={editor.slug} /></label>
          <label className="form-field"><span className={FORM_LABEL_CLASS}>页面标题</span><input className={FORM_CONTROL_CLASS} maxLength={160} onChange={(event) => setEditor({ ...editor, title: event.target.value })} required value={editor.title} /></label>
          <label className="form-field"><span className={FORM_LABEL_CLASS}>正文</span><textarea className={`${TEXTAREA_CONTROL_CLASS} min-h-[180px] resize-y`} onChange={(event) => setEditor({ ...editor, body: event.target.value })} required rows={9} value={editor.body} /></label>
          <fieldset className="admin-wiki-options"><legend>有效文章来源</legend>
            {publishedArticles.length === 0 ? <p className="form-help">当前没有可引用的已发布文章。</p> : publishedArticles.map((article) => (
              <label key={article.id}><input checked={editor.sourceIds.includes(article.id)} onChange={() => setEditor({ ...editor, sourceIds: toggleValue(editor.sourceIds, article.id) })} type="checkbox" />{article.title} · {article.slug}</label>
            ))}
          </fieldset>
          <fieldset className="admin-wiki-options"><legend>相关 Wiki 页面</legend>
            {pages.filter((page) => page.state === "active" && page.slug !== editor.slug && page.current?.status === "published").map((page) => (
              <label key={page.slug}><input checked={editor.relatedSlugs.includes(page.slug)} onChange={() => setEditor({ ...editor, relatedSlugs: toggleValue(editor.relatedSlugs, page.slug) })} type="checkbox" />{page.current?.title} · {page.slug}</label>
            ))}
          </fieldset>
          <div className="admin-article-actions">
            <Button disabled={busy} type="submit" variant="primary">{busy ? "保存中…" : "保存待发布草稿"}</Button>
            <Button disabled={busy} onClick={() => setEditorOpen(false)} type="button" variant="neutral">取消</Button>
          </div>
        </form>
      </dialog> : null}

      {selectedPreview ? <dialog aria-label={`${selectedPreview.slug} Wiki 详情预览`} aria-modal="true" className="admin-reader-dialog" open>
        <div>
          <div className="admin-article-meta"><span>{selectedPreview.slug} · {statusLabel(selectedPreview.version.status)}</span><Button onClick={() => setSelectedPreview(undefined)} size="sm" type="button" variant="neutral">关闭</Button></div>
          <h2>{selectedPreview.version.title}</h2>
          <p>{selectedPreview.version.body}</p>
          <h3>文章来源</h3>
          <p>{selectedPreview.version.sources.map((source) => `${source.articleTitle} · ${source.articleSlug}`).join("、") || "无"}</p>
          <h3>相关页面</h3>
          <p>{selectedPreview.version.relatedSlugs.length ? selectedPreview.version.relatedSlugs.join("、") : "无"}</p>
          {selectedPreview.version.status === "draft" ? <Button disabled={busy} onClick={() => {
            const page = pages.find((item) => item.slug === selectedPreview.slug);
            if (page) void publish(page, selectedPreview.version);
          }} type="button" variant="primary">确认发布</Button> : null}
        </div>
      </dialog> : null}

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
