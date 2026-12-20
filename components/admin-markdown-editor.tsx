"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Bold, Code2, Heading2, ImagePlus, Italic, Link2, List, ListOrdered, Pilcrow, Quote, Redo2, Strikethrough, Undo2 } from "lucide-react";
import { RichArticleBody } from "@/components/article-body";
import { GlassCard } from "@/components/ui/GlassCard";
import { FORM_CONTROL_CLASS, FORM_SELECT_CLASS, TEXTAREA_CONTROL_CLASS } from "@/components/ui/FormControls";
import type { ArticleContent } from "@/lib/content";
import { articleContentToMarkdown, markdownForClipboard, markdownToRichText } from "@/lib/articles/markdown-document";
import { toast } from "@/components/toast";

type Option = { slug: string; name: string };
type Draft = { title: string; markdown: string; summary: string; category: string; tags: string[]; publishedAt: string; uploadedImageKeys: string[] };

type InitialArticle = { id: string; title: string; summary: string; category: string; tags: string[]; publishedAt: string; content: ArticleContent; sourceMdx?: string };
const localDate = () => {
  const date = new Date();
  date.setMinutes(date.getMinutes() - date.getTimezoneOffset());
  return date.toISOString().slice(0, 10);
};

function ToolbarButton({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return <button aria-label={label} className="rounded p-1.5 text-zinc-700 transition-colors hover:bg-zinc-100" onClick={onClick} title={label} type="button">{children}</button>;
}

export function AdminMarkdownEditor({ categories, tags, initialArticle }: { categories: Option[]; tags: Option[]; initialArticle?: InitialArticle }) {
  const draftKey = `wikilog-admin-markdown-${initialArticle?.id ?? "new"}-draft`;
  const [draft, setDraft] = useState<Draft>(() => initialArticle
    ? { title: initialArticle.title, markdown: initialArticle.sourceMdx || articleContentToMarkdown(initialArticle.content), summary: initialArticle.summary, category: initialArticle.category, tags: initialArticle.tags.slice(0, 2), publishedAt: initialArticle.publishedAt, uploadedImageKeys: [] }
    : { title: "", markdown: "", summary: "", category: categories[0]?.slug ?? "", tags: [], publishedAt: localDate(), uploadedImageKeys: [] });
  const [hydrated, setHydrated] = useState(false);
  const [status, setStatus] = useState("草稿未保存");
  const [publishOpen, setPublishOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [newArticleId, setNewArticleId] = useState("");
  const [syncScroll, setSyncScroll] = useState(true);
  const editorRef = useRef<HTMLTextAreaElement>(null);
  const previewRef = useRef<HTMLDivElement>(null);
  const syncingRef = useRef(false);
  const content = useMemo(() => markdownToRichText(draft.markdown, { allowUnclosedCode: true }), [draft.markdown]);
  const hasFirstLevelHeading = content.blocks.some((block) => block.type === "heading" && block.level === 1);
  const lineCount = draft.markdown ? draft.markdown.split("\n").length : 1;

  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        const saved = window.localStorage.getItem(draftKey);
        if (saved) {
          const parsed = JSON.parse(saved) as Partial<Draft>;
          setDraft((current) => ({ ...current, ...parsed, tags: Array.isArray(parsed.tags) ? parsed.tags.slice(0, 2) : current.tags, uploadedImageKeys: Array.isArray(parsed.uploadedImageKeys) ? parsed.uploadedImageKeys : current.uploadedImageKeys }));
          setStatus("已恢复本地草稿");
        }
      } catch {
        window.localStorage.removeItem(draftKey);
      }
      setHydrated(true);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [draftKey]);

  useEffect(() => {
    if (!hydrated || newArticleId) return;
    const timer = window.setTimeout(() => {
      window.localStorage.setItem(draftKey, JSON.stringify(draft));
      setStatus("已自动保存");
    }, 700);
    return () => window.clearTimeout(timer);
  }, [draft, draftKey, hydrated, newArticleId]);

  function update(value: Partial<Draft>) {
    setDraft((current) => ({ ...current, ...value }));
    setStatus("草稿未保存");
  }

  function insertSyntax(before: string, after = before, linePrefix = false) {
    const textarea = editorRef.current;
    if (!textarea) return;
    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    const selected = draft.markdown.slice(start, end);
    const replacement = linePrefix
      ? selected.split("\n").map((line) => `${before}${line}`).join("\n")
      : `${before}${selected || "文本"}${after}`;
    const next = `${draft.markdown.slice(0, start)}${replacement}${draft.markdown.slice(end)}`;
    update({ markdown: next });
    requestAnimationFrame(() => {
      textarea.focus();
      textarea.setSelectionRange(start + before.length, start + replacement.length);
    });
  }

  function insertText(value: string) {
    const textarea = editorRef.current;
    if (!textarea) return;
    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    update({ markdown: `${draft.markdown.slice(0, start)}${value}${draft.markdown.slice(end)}` });
    requestAnimationFrame(() => {
      textarea.focus();
      textarea.setSelectionRange(start + value.length, start + value.length);
    });
  }

  function addLink() {
    const url = window.prompt("输入 HTTPS 链接");
    if (!url || !/^https:\/\//i.test(url)) return;
    const selected = editorRef.current?.value.slice(editorRef.current.selectionStart, editorRef.current.selectionEnd) || "链接文字";
    insertText(`[${selected}](${url})`);
  }

  async function uploadImage(file: File) {
    const form = new FormData();
    form.set("image", file);
    const response = await fetch("/api/admin/article-images", { method: "POST", body: form });
    const payload = await response.json().catch(() => ({})) as { key?: string; src?: string; error?: string };
    if (!response.ok || !payload.key || !payload.src) throw new Error(payload.error ?? "图片上传失败，请稍后重试。");
    const alt = window.prompt("输入图片替代文本", file.name.replace(/\.[^.]+$/, ""))?.trim();
    if (!alt) {
      await fetch(`/api/admin/article-images/${encodeURIComponent(payload.key)}`, { method: "DELETE" });
      return;
    }
    insertText(`![${alt}](${payload.src})`);
    setDraft((current) => ({ ...current, uploadedImageKeys: [...new Set([...current.uploadedImageKeys, payload.key!])] }));
    setStatus("图片已上传，保存文章后生效");
  }

  function addImage() {
    const input = document.createElement("input");
    input.accept = "image/jpeg,image/png,image/webp";
    input.type = "file";
    input.onchange = () => {
      const file = input.files?.[0];
      if (file) void uploadImage(file).catch((caught) => toast.error(caught instanceof Error ? caught.message : "图片上传失败，请稍后重试。"));
    };
    input.click();
  }

  function pasteImage(event: React.ClipboardEvent<HTMLTextAreaElement>) {
    const file = Array.from(event.clipboardData.files).find((item) => item.type.startsWith("image/"));
    if (!file) return;
    event.preventDefault();
    void uploadImage(file).catch((caught) => toast.error(caught instanceof Error ? caught.message : "图片上传失败，请稍后重试。"));
  }

  function syncScrollFrom(source: "editor" | "preview") {
    if (!syncScroll || syncingRef.current) return;
    const from = source === "editor" ? editorRef.current : previewRef.current;
    const to = source === "editor" ? previewRef.current : editorRef.current;
    if (!from || !to) return;
    const fromRange = from.scrollHeight - from.clientHeight;
    const toRange = to.scrollHeight - to.clientHeight;
    if (fromRange <= 0 || toRange <= 0) return;
    syncingRef.current = true;
    to.scrollTop = from.scrollTop / fromRange * toRange;
    requestAnimationFrame(() => { syncingRef.current = false; });
  }

  async function publish() {
    if (!draft.title.trim() || !draft.category) {
      toast.warning("请填写文章标题并选择分类。");
      return;
    }
    if (!draft.markdown.trim()) {
      toast.warning("文章正文不能为空。");
      return;
    }
    setBusy(true);
    try {
      const validatedContent = markdownToRichText(draft.markdown);
      const form = new FormData();
      form.set("title", draft.title);
      if (initialArticle) form.set("id", initialArticle.id);
      form.set("summary", draft.summary);
      form.set("category", draft.category);
      form.set("publishedAt", draft.publishedAt);
      form.set("content", JSON.stringify(validatedContent));
      form.set("sourceMdx", JSON.stringify(draft.markdown));
      form.set("sourceMdxEncoding", "json");
      draft.tags.forEach((tag) => form.append("tags", tag));
      draft.uploadedImageKeys.forEach((key) => form.append("uploadedImageKey", key));
      const response = await fetch("/api/admin/articles", { method: "POST", body: form });
      const payload = await response.json().catch(() => ({})) as { id?: string; error?: string };
      if (!response.ok || !payload.id) throw new Error(payload.error ?? "发布失败，请稍后重试。");
      window.localStorage.removeItem(draftKey);
      if (initialArticle) {
        setStatus("更新已保存");
      } else {
        setNewArticleId(payload.id);
        setStatus("发布成功");
      }
      setPublishOpen(false);
    } catch (caught) {
      toast.error(caught instanceof Error ? caught.message : "发布失败，请稍后重试。");
    } finally {
      setBusy(false);
    }
  }

  async function copyMarkdown() {
    const text = markdownForClipboard(draft.markdown, window.location.origin);
    try {
      await navigator.clipboard.writeText(text);
      toast.success("Markdown 已复制");
    } catch {
      const textarea = document.createElement("textarea");
      textarea.value = text;
      textarea.style.position = "fixed";
      textarea.style.opacity = "0";
      document.body.appendChild(textarea);
      textarea.select();
      const copied = document.execCommand("copy");
      textarea.remove();
      if (copied) toast.success("Markdown 已复制");
      else toast.error("复制失败，请从 Markdown 编辑区选中全文复制。");
    }
  }

  return <div className="admin-markdown-page mx-auto flex h-full w-full max-w-[1360px] items-center px-6 py-4">
    <GlassCard className="admin-markdown-editor flex h-[calc(100vh-5.5rem)] w-full flex-col overflow-hidden" variant="admin">
    <header className="sticky top-0 z-20 flex h-16 shrink-0 items-center justify-between gap-4 border-b border-zinc-200 bg-white px-4 md:px-6">
      <input aria-label="文章标题" className="min-w-0 flex-1 border-0 bg-transparent text-xl font-semibold text-gray-900 placeholder:text-zinc-400 focus:outline-none md:text-2xl" maxLength={160} onChange={(event) => update({ title: event.target.value })} placeholder="输入文章标题..." value={draft.title} />
      <div className="relative flex shrink-0 items-center gap-3">
        <button className="rounded-lg border border-zinc-200 px-3 py-2 text-sm text-zinc-700 hover:bg-zinc-50" onClick={() => void copyMarkdown()} type="button">复制 Markdown</button>
        <span aria-live="polite" className="hidden text-xs text-zinc-400 sm:inline">{newArticleId ? "已发布" : status}</span>
        {newArticleId ? <a className="text-xs font-medium text-[#1B4332] hover:underline" href={`/admin/articles/${encodeURIComponent(newArticleId)}/preview`}>查看预览</a> : null}
        <button className="rounded-lg bg-[#1B4332] px-5 py-2 text-sm font-medium text-[#ECFDF5] transition-colors hover:bg-[#143326] disabled:opacity-50" disabled={busy || Boolean(newArticleId)} onClick={() => setPublishOpen((open) => !open)} type="button">{initialArticle ? "保存更新" : "发布"}</button>
        {publishOpen ? <div className="absolute right-0 top-12 z-30 w-[440px] max-w-[92vw] space-y-5 rounded-2xl border border-zinc-200 bg-white p-6 shadow-xl">
          <div className="flex items-start justify-between gap-3"><div><h2 className="text-base font-semibold text-zinc-900">{initialArticle ? "保存文章更新" : "发布文章"}</h2><p className="mt-1 text-xs text-zinc-500">确认分类、标签和文章日期</p></div><button aria-label="关闭发布面板" className="text-zinc-400 hover:text-zinc-700" onClick={() => setPublishOpen(false)} type="button">×</button></div>
          <label className="block space-y-1.5 text-sm font-medium text-zinc-700">分类（必选）<select className={FORM_SELECT_CLASS} onChange={(event) => update({ category: event.target.value })} required value={draft.category}><option value="">选择分类</option>{categories.map((item) => <option key={item.slug} value={item.slug}>{item.name}</option>)}</select></label>
          <fieldset className="space-y-2"><legend className="text-sm font-medium text-zinc-700">标签（最多选择 2 个）</legend><div className="flex flex-wrap gap-2">{tags.map((item) => {
            const selected = draft.tags.includes(item.slug);
            const disabled = !selected && draft.tags.length >= 2;
            return <label className={`cursor-pointer rounded-full border px-3 py-1 text-xs transition-colors ${selected ? "border-[#1B4332]/30 bg-emerald-900/[0.12] font-medium text-[#1B4332]" : disabled ? "cursor-not-allowed border-zinc-100 bg-zinc-50 text-zinc-300" : "border-zinc-200 text-zinc-600 hover:border-zinc-400"}`} key={item.slug}><input checked={selected} className="sr-only" disabled={disabled} onChange={() => update({ tags: selected ? draft.tags.filter((tag) => tag !== item.slug) : [...draft.tags, item.slug] })} type="checkbox" />{item.name}</label>;
          })}</div></fieldset>
        <label className="block space-y-1.5 text-sm font-medium text-zinc-700">文章日期<input className={FORM_CONTROL_CLASS} onChange={(event) => update({ publishedAt: event.target.value })} required type="date" value={draft.publishedAt} /></label>
        <label className="block space-y-1.5 text-sm font-medium text-zinc-700">摘要（可选）<textarea className={`${TEXTAREA_CONTROL_CLASS} font-normal resize-y`} maxLength={500} onChange={(event) => update({ summary: event.target.value })} rows={3} value={draft.summary} /></label>
          <div className="flex justify-end gap-2"><button className="rounded-lg px-4 py-2 text-sm text-zinc-600 hover:bg-zinc-100" onClick={() => setPublishOpen(false)} type="button">取消</button><button className="rounded-lg bg-[#1B4332] px-4 py-2 text-sm font-medium text-[#ECFDF5] transition-colors hover:bg-[#143326] disabled:opacity-50" disabled={busy} onClick={() => void publish()} type="button">{busy ? (initialArticle ? "保存中…" : "发布中…") : (initialArticle ? "保存更新" : "确定并发布")}</button></div>
        </div> : null}
      </div>
    </header>
    <main className="grid min-h-0 flex-1 grid-cols-1 grid-rows-2 overflow-hidden bg-white md:grid-cols-2 md:grid-rows-1">
      <section className="flex min-h-0 flex-col overflow-hidden border-r border-zinc-200/80 border-b md:border-b-0" aria-label="Markdown 编辑区">
        <div className="flex shrink-0 flex-wrap items-center gap-1 border-b border-zinc-200 px-3 py-2">
          <ToolbarButton label="段落" onClick={() => insertText("\n\n")}><Pilcrow size={16} /></ToolbarButton>
          <ToolbarButton label="标题" onClick={() => insertSyntax("## ", "", true)}><Heading2 size={16} /></ToolbarButton>
          <span className="mx-1 h-5 border-l border-zinc-200" />
          <ToolbarButton label="粗体" onClick={() => insertSyntax("**")}><Bold size={16} /></ToolbarButton>
          <ToolbarButton label="斜体" onClick={() => insertSyntax("*")}><Italic size={16} /></ToolbarButton>
          <ToolbarButton label="删除线" onClick={() => insertSyntax("~~")}><Strikethrough size={16} /></ToolbarButton>
          <ToolbarButton label="行内代码" onClick={() => insertSyntax("`")}><Code2 size={16} /></ToolbarButton>
          <span className="mx-1 h-5 border-l border-zinc-200" />
          <ToolbarButton label="无序列表" onClick={() => insertSyntax("- ", "", true)}><List size={16} /></ToolbarButton>
          <ToolbarButton label="有序列表" onClick={() => insertSyntax("1. ", "", true)}><ListOrdered size={16} /></ToolbarButton>
          <ToolbarButton label="引用" onClick={() => insertSyntax("> ", "", true)}><Quote size={16} /></ToolbarButton>
          <ToolbarButton label="代码块" onClick={() => insertSyntax("```text\n", "\n```\n")}><Code2 size={16} /></ToolbarButton>
          <ToolbarButton label="链接" onClick={addLink}><Link2 size={16} /></ToolbarButton>
          <ToolbarButton label="图片" onClick={addImage}><ImagePlus size={16} /></ToolbarButton>
          <ToolbarButton label="表格" onClick={() => insertText("\n\n| 列一 | 列二 |\n| --- | --- |\n| 内容 | 内容 |\n\n")}><span className="px-1 text-xs">表格</span></ToolbarButton>
          <span className="mx-1 h-5 border-l border-zinc-200" />
          <ToolbarButton label="撤销" onClick={() => document.execCommand("undo")}><Undo2 size={16} /></ToolbarButton>
          <ToolbarButton label="重做" onClick={() => document.execCommand("redo")}><Redo2 size={16} /></ToolbarButton>
        </div>
        <textarea aria-label="Markdown 正文" className="min-h-0 w-full flex-1 resize-none overflow-y-auto thin-scrollbar p-6 font-mono text-sm leading-relaxed text-zinc-800 focus:outline-none" onChange={(event) => update({ markdown: event.target.value })} onPaste={pasteImage} onScroll={() => syncScrollFrom("editor")} placeholder="从这里开始写作，支持 Markdown 格式..." ref={editorRef} spellCheck={false} value={draft.markdown} />
        {hasFirstLevelHeading ? <p className="m-0 shrink-0 border-t border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-800" role="status">正文建议从 ## 开始，使用 ##、###、#### 组织章节。文章标题请填写在顶部标题栏。</p> : null}
        <div className="flex shrink-0 items-center justify-between border-t border-zinc-200 px-4 py-2 text-xs text-zinc-400"><span>{draft.markdown.length} 个字符 · {lineCount} 行</span><label className="flex items-center gap-2"><input checked={syncScroll} onChange={(event) => setSyncScroll(event.target.checked)} type="checkbox" />同步滚动</label></div>
      </section>
      <section className="h-full min-h-0 overflow-y-auto thin-scrollbar bg-white/40 p-6 md:p-8" aria-label="实时预览区" onScroll={() => syncScrollFrom("preview")} ref={previewRef}>
        <article className="article-body mx-auto max-w-[760px]">
          <RichArticleBody document={content} />
        </article>
      </section>
    </main>
    <div aria-live="polite" className="flex h-7 shrink-0 items-center justify-between border-t border-zinc-200 px-4 text-[11px] text-zinc-400 sm:hidden"><span>{status}</span><span>{draft.markdown.length} 字符 · {lineCount} 行</span></div>
    </GlassCard>
  </div>;
}
