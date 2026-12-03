"use client";

import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { useSearchParams } from "next/navigation";
import { ChevronDown, ChevronUp, Send, Trash2 } from "lucide-react";
import type { QaMessage, QaSession } from "@/lib/qa/service";
import { FORM_SELECT_CLASS } from "@/components/ui/FormControls";
import { Button } from "@/components/ui/Button";
import { ConfirmModal } from "@/components/ui/ConfirmModal";
import { toast } from "@/components/toast";

type SessionSummary = Omit<QaSession, "messages">;

async function requestJson<T>(url: string, method = "GET", body?: Record<string, string>): Promise<T> {
  const response = await fetch(url, {
    method,
    headers: { Accept: "application/json", ...(body ? { "Content-Type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const payload = await response.json().catch(() => ({})) as T & { error?: string };
  if (!response.ok) throw new Error(payload.error ?? "请求无法完成，请稍后重试。");
  return payload;
}

export function AdminQa({
  enabled,
  questionMaxChars = 2000,
  models,
  canSelectModel,
  initialSessions,
  initialMessages,
}: {
  enabled: boolean;
  questionMaxChars?: number;
  models: string[];
  canSelectModel: boolean;
  initialSessions: SessionSummary[];
  initialMessages: QaMessage[];
}) {
  const params = useSearchParams();
  const [sessions, setSessions] = useState(initialSessions);
  const [selectedId, setSelectedId] = useState(initialSessions[0]?.id ?? "");
  const [messages, setMessages] = useState<QaMessage[]>(initialMessages);
  const [question, setQuestion] = useState(params.get("question") ?? "");
  const [modelId, setModelId] = useState(models[0] ?? "");
  const [busy, setBusy] = useState(false);
  const [pendingRemoval, setPendingRemoval] = useState<SessionSummary>();
  const messagesRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      const container = messagesRef.current;
      if (container) container.scrollTop = container.scrollHeight;
    });
    return () => window.cancelAnimationFrame(frame);
  }, [messages, selectedId]);

  async function selectSession(id: string) {
    setSelectedId(id);
    if (!id) { setMessages([]); return; }
    try {
      const result = await requestJson<{ session: QaSession }>(`/api/admin/qa/sessions/${id}`);
      setMessages(result.session.messages);
    } catch (caught) {
      toast.error(caught instanceof Error ? caught.message : "无法读取问答会话。");
    }
  }

  async function createSession() {
    setSelectedId("");
    setMessages([]);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!question.trim()) return;
    setBusy(true);
    try {
      const result = await requestJson<{ sessionId: string }>(
        selectedId ? `/api/admin/qa/sessions/${selectedId}/messages` : "/api/admin/qa/sessions",
        "POST",
        { question, ...(modelId ? { modelId } : {}) },
      );
      const sessionId = result.sessionId;
      if (!selectedId) setSelectedId(sessionId);
      setQuestion("");
      await selectSession(sessionId);
      const updated = await requestJson<{ sessions: SessionSummary[] }>("/api/admin/qa/sessions");
      setSessions(updated.sessions);
    } catch (caught) {
      toast.error(caught instanceof Error ? caught.message : "问答暂时无法完成。");
    } finally { setBusy(false); }
  }

  async function removeSession(session: SessionSummary) {
    setBusy(true);
    try {
      await requestJson(`/api/admin/qa/sessions/${session.id}`, "DELETE");
      const remaining = sessions.filter((current) => current.id !== session.id);
      setSessions(remaining);
      setMessages([]);
      setSelectedId(remaining[0]?.id ?? "");
      setPendingRemoval(undefined);
      if (remaining[0]) await selectSession(remaining[0].id);
    } catch (caught) {
      toast.error(caught instanceof Error ? caught.message : "无法删除问答会话。");
    } finally { setBusy(false); }
  }

  if (!enabled) return <p className="qa-disabled p-5 rounded-xl bg-emerald-950/[0.03] border border-zinc-200/70 text-sm text-zinc-600" role="status">问答功能当前关闭。</p>;

  return (
    <div className="admin-qa min-w-0 min-h-0 flex-1 grid grid-cols-1 md:grid-cols-[minmax(190px,0.34fr)_minmax(0,1fr)] gap-6 overflow-hidden">
      <aside className="qa-sessions flex flex-col h-full min-h-0 border-r border-zinc-200/80 pr-4" aria-label="问答会话">
        <div className="qa-sessions-heading shrink-0 flex items-center justify-between gap-3">
          <h2 className="min-w-0 break-words text-sm font-semibold text-zinc-800">会话</h2>
          <Button className="h-9 shrink-0 px-3 text-sm" disabled={busy} onClick={createSession} type="button" variant="primary">新建</Button>
        </div>
        <div className="flex-1 min-h-0 overflow-y-auto thin-scrollbar space-y-1.5 mt-3">
          {sessions.map((session) => (
            <button aria-current={selectedId === session.id ? "page" : undefined} className={`qa-session-item flex w-full min-h-0 items-center justify-between gap-2 text-left text-sm ${selectedId === session.id ? "!border-0 !shadow-none bg-emerald-900/12 text-[#1B4332] font-medium rounded-xl px-3 py-2.5 transition-colors" : "hover:bg-zinc-100/80 text-zinc-700 rounded-xl px-3 py-2.5 transition-colors"}`} key={session.id} onClick={() => void selectSession(session.id)} type="button">
              <span className="min-w-0 truncate">{session.title}</span><time className="shrink-0 text-[11px] text-zinc-400">{new Date(session.updatedAt).toLocaleDateString("zh-CN")}</time>
            </button>
          ))}
          {sessions.length === 0 ? <p className="qa-empty px-3 py-2 text-xs text-zinc-400">暂无会话</p> : null}
        </div>
      </aside>
      <section className="qa-conversation flex min-w-0 min-h-0 flex-col" aria-label="文章问答">
        <div className="qa-conversation-heading shrink-0 pb-3 mb-3 border-b border-zinc-200/80 flex items-center justify-between gap-3">
          <h2 className="min-w-0 break-words text-base font-semibold text-gray-900">{sessions.find((session) => session.id === selectedId)?.title ?? "新问答"}</h2>
          {selectedId ? <Button className="h-9 shrink-0 px-3.5 rounded-lg text-sm font-medium" disabled={busy} icon={<Trash2 aria-hidden="true" className="h-3.5 w-3.5" />} onClick={() => setPendingRemoval(sessions.find((session) => session.id === selectedId))} type="button" variant="danger">删除会话</Button> : null}
        </div>
        <div className="qa-messages flex-1 min-h-0 overflow-y-auto thin-scrollbar pr-3 px-2 py-2 space-y-4" aria-live="polite" ref={messagesRef}>
          {messages.map((message) => <QaMessageView key={message.id} message={message} />)}
          {messages.length === 0 ? <p className="qa-empty text-xs text-zinc-400">选择或新建一个会话</p> : null}
        </div>
        <form className="qa-form shrink-0 pt-3 mt-2 border-t border-zinc-200/80" onSubmit={submit}>
          {canSelectModel ? <label className="mb-2 flex items-center justify-end gap-2 text-xs text-zinc-500"><span>模型</span><select className={`${FORM_SELECT_CLASS} h-8 w-auto min-w-36 text-xs`} onChange={(event) => setModelId(event.target.value)} value={modelId}>{models.map((model) => <option key={model} value={model}>{model}</option>)}</select></label> : null}
          <div className="flex items-end gap-2.5">
            <textarea aria-label="问题" className="flex-1 min-h-[38px] max-h-[96px] rounded-xl border border-zinc-300 bg-white/95 px-3.5 py-2 text-sm leading-snug text-gray-900 placeholder:text-zinc-400 focus:border-[#1B4332] focus:ring-2 focus:ring-[#1B4332]/15 focus:outline-none resize-none thin-scrollbar" maxLength={questionMaxChars} onChange={(event) => setQuestion(event.target.value)} onKeyDown={handleQuestionKeyDown} placeholder="输入你的问题…" rows={1} value={question} />
            <Button className="h-9 shrink-0 px-4" disabled={busy || !question.trim() || Array.from(question).length > questionMaxChars} icon={<Send aria-hidden="true" className="h-4 w-4" />} type="submit" variant="primary">{busy ? "处理中…" : "提问"}</Button>
          </div>
          <div className="mt-1.5 flex items-center justify-between gap-3 text-[11px] text-zinc-400">
            <span>回答仅基于已发布文章和已发布页面；证据不足时会明确说明。</span>
            <span className="shrink-0">{Array.from(question).length} / {questionMaxChars.toLocaleString("zh-CN")}</span>
          </div>
        </form>
      </section>
      <ConfirmModal
        busy={busy}
        confirmLabel="确认删除"
        message={pendingRemoval ? `确定删除问答会话“${pendingRemoval.title}”吗？此操作无法撤销。` : ""}
        onCancel={() => setPendingRemoval(undefined)}
        onConfirm={() => { if (pendingRemoval) void removeSession(pendingRemoval); }}
        open={Boolean(pendingRemoval)}
        title="删除问答会话"
      />
    </div>
  );

  function handleQuestionKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      if (question.trim() && !busy && Array.from(question).length <= questionMaxChars) {
        event.currentTarget.form?.requestSubmit();
      }
    }
  }
}

function QaMessageView({ message }: { message: QaMessage }) {
  const [citationsExpanded, setCitationsExpanded] = useState(false);
  const pending = message.status === "queued" || message.status === "processing";
  const statusText = message.status === "queued"
    ? "排队中…"
    : message.status === "processing"
      ? "正在生成…"
      : message.status === "timed_out"
        ? "请求超时，可主动重试。"
        : "请求未完成，可主动重试。";

  return (
    <article className="qa-message space-y-3">
      <div className="flex justify-end">
      <p className="qa-question max-w-[78%] rounded-2xl rounded-tr-sm bg-[#ECFDF5] border border-emerald-900/15 px-3.5 py-2 text-sm text-[#1B4332] leading-relaxed whitespace-pre-wrap break-words">{message.question}</p>
      </div>
      <div className="flex justify-start">
        <div className="qa-answer-card max-w-[88%] rounded-2xl rounded-tl-sm bg-white/95 border border-zinc-200/80 p-4 shadow-2xs text-sm text-zinc-800 leading-relaxed space-y-3">
          {message.status === "succeeded" || message.status === "refused"
            ? <p className="qa-answer m-0 whitespace-pre-wrap break-words">{message.answer}</p>
            : <p aria-live="polite" className={`qa-answer m-0 whitespace-pre-wrap break-words ${pending ? "" : "text-[#1B4332]"}`}>{statusText}</p>}
          {message.citations.length > 0 ? <div>
            <button aria-expanded={citationsExpanded} className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-emerald-950/[0.04] border border-emerald-900/15 hover:bg-emerald-900/10 text-xs text-zinc-600 hover:text-[#1B4332] transition-colors cursor-pointer" onClick={() => setCitationsExpanded((expanded) => !expanded)} type="button">
              <span>引用了 {message.citations.length} 篇站内文章片段</span>{citationsExpanded ? <ChevronUp aria-hidden="true" className="h-3.5 w-3.5" /> : <ChevronDown aria-hidden="true" className="h-3.5 w-3.5" />}
            </button>
            {citationsExpanded ? <div className="mt-2 space-y-2">
              {message.citations.map((citation) => <blockquote className="qa-citation m-0 rounded-xl border border-zinc-200/80 bg-zinc-50/80 px-3 py-2.5 text-xs text-zinc-600" key={citation.id}>
                <a className="font-medium text-[#1B4332] hover:underline" href={citation.url}>{citation.title}</a><p className="m-1.5 mb-0 leading-relaxed">{citation.quote}</p>
              </blockquote>)}
            </div> : null}
          </div> : null}
          {message.inputTokens !== null && message.outputTokens !== null ? <small className="qa-usage block text-[11px] text-zinc-400">输入 {message.inputTokens} · 输出 {message.outputTokens} tokens</small> : null}
        </div>
      </div>
    </article>
  );
}
