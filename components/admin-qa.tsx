"use client";

import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { useSearchParams } from "next/navigation";
import Image from "next/image";
import { Send, Trash2 } from "lucide-react";
import type { QaMessage, QaSession, QaThinkingMode } from "@/lib/qa/service";
import { isQaRefusalReason, QA_REFUSAL_REASON_TEXT } from "@/lib/qa/refusal";
import { FORM_SELECT_CLASS } from "@/components/ui/FormControls";
import { Button } from "@/components/ui/Button";
import { ConfirmModal } from "@/components/ui/ConfirmModal";
import { toast } from "@/components/toast";
import { QaAnswerMarkdown } from "@/components/qa-answer-markdown";

import { QaClientStreamError, qaStreamErrorMessage, readQaStream } from "@/lib/qa/client-stream";
import { countQaQuestionChars, limitQaQuestionChars } from "@/lib/qa/question-length";
import { groupQaSessions, millisecondsUntilShanghaiMidnight } from "@/lib/qa/session-groups";
import { fallbackQaSessionTitle } from "@/lib/qa/session-title";

type SessionSummary = Omit<QaSession, "messages">;
type UiStatus = "queued" | "thinking" | "generating" | "succeeded" | "refused" | "failed" | "timed_out" | "cancelled";
type UiMessage = QaMessage & { uiStatus?: UiStatus; errorText?: string };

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
  defaultModelId,
  defaultThinkingMode = "disabled",
  models,
  canSelectModel,
  initialSessions,
  initialMessages,
  startNewSession = false,
}: {
  enabled: boolean;
  questionMaxChars?: number;
  defaultModelId?: string;
  defaultThinkingMode?: QaThinkingMode;
  models: string[];
  canSelectModel: boolean;
  initialSessions: SessionSummary[];
  initialMessages: QaMessage[];
  startNewSession?: boolean;
}) {
  const params = useSearchParams();
  const initialQuestion = params.get("question") ?? "";
  const initialArticleId = params.get("articleId") ?? undefined;
  const initialArticleTitle = params.get("articleTitle") ?? "文章";
  const [sessions, setSessions] = useState(initialSessions);
  const shouldStartNew = startNewSession || Boolean(initialQuestion);
  const [selectedId, setSelectedId] = useState(shouldStartNew ? "" : initialSessions[0]?.id ?? "");
  const [messages, setMessages] = useState<UiMessage[]>(shouldStartNew ? [] : initialMessages);
  // The empty ID owns the unsent new-session draft, including article-prefilled questions.
  const [questionDrafts, setQuestionDrafts] = useState<Record<string, string>>({ "": initialQuestion });
  const [pendingArticleId, setPendingArticleId] = useState<string | undefined>(initialArticleId);
  const question = questionDrafts[selectedId] ?? "";
  function setQuestion(value: string) {
    setQuestionDrafts((current) => ({ ...current, [selectedId]: value }));
  }
  const [modelId, setModelId] = useState(defaultModelId && models.includes(defaultModelId) ? defaultModelId : models[0] ?? "");
  const [busy, setBusy] = useState(false);
  const [thinkingMode, setThinkingMode] = useState<QaThinkingMode>(shouldStartNew ? defaultThinkingMode : initialSessions[0]?.thinkingMode ?? defaultThinkingMode);
  const [generating, setGenerating] = useState(false);
  const [modeSaving, setModeSaving] = useState(false);
  const locked = useRef(false);
  const abortRef = useRef<AbortController | null>(null);
  const submissionSequence = useRef(0);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; abortRef.current?.abort(); };
  }, []);
  const [pendingRemoval, setPendingRemoval] = useState<SessionSummary>();
  const messagesRef = useRef<HTMLDivElement>(null);
  const questionRef = useRef<HTMLTextAreaElement>(null);
  const [groupTime, setGroupTime] = useState(() => Date.now());
  const sessionGroups = groupQaSessions(sessions, groupTime);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const refresh = () => {
      const now = Date.now();
      setGroupTime(now);
      clearTimeout(timer);
      timer = setTimeout(refresh, millisecondsUntilShanghaiMidnight(now) + 50);
    };
    const onVisibility = () => { if (!document.hidden) refresh(); };
    refresh();
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", onVisibility);
    return () => { clearTimeout(timer); window.removeEventListener("focus", refresh); document.removeEventListener("visibilitychange", onVisibility); };
  }, []);

  useEffect(() => {
    const textarea = questionRef.current;
    if (!textarea) return;
    textarea.style.height = "auto";
    textarea.style.height = `${Math.min(120, Math.max(40, textarea.scrollHeight + textarea.offsetHeight - textarea.clientHeight))}px`;
  }, [question, enabled]);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      const container = messagesRef.current;
      if (container) container.scrollTop = container.scrollHeight;
    });
    return () => window.cancelAnimationFrame(frame);
  }, [messages, selectedId]);

  async function loadSession(id: string) {
    const result = await requestJson<{ session: QaSession }>(`/api/admin/qa/sessions/${id}`);
    if (!mounted.current) return;
    setSelectedId(id);
    setPendingArticleId(undefined);
    setMessages(result.session.messages);
    setThinkingMode(result.session.thinkingMode ?? defaultThinkingMode);
    const summary = result.session;
    setSessions((current) => current.map((item) => item.id === id ? summary : item));
  }

  async function selectSession(id: string) {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    try { await loadSession(id); }
    catch { toast.error("无法读取问答会话，请稍后重试。"); }
    finally { locked.current = false; if (mounted.current) setBusy(false); }
  }

  function createSession() {
    if (locked.current) return;
    setSelectedId("");
    setMessages([]);
    setThinkingMode(defaultThinkingMode);
    setPendingArticleId(undefined);
  }

  async function clearArticleScope() {
    if (locked.current || !selectedId) return;
    locked.current = true;
    setBusy(true);
    try {
      await requestJson(`/api/admin/qa/sessions/${selectedId}`, "PATCH", { scope: "theme" });
      if (!mounted.current) return;
      setSessions((current) => current.map((item) => item.id === selectedId ? { ...item, articleScope: undefined } : item));
    } catch (caught) { toast.error(caught instanceof Error ? caught.message : "切换问答范围失败，请重试。"); }
    finally { locked.current = false; if (mounted.current) setBusy(false); }
  }

  async function changeThinkingMode(enabled: boolean) {
    if (locked.current) return;
    const next = enabled ? "enabled" : "disabled";
    if (!selectedId) { setThinkingMode(next); return; }
    locked.current = true;
    setBusy(true);
    setModeSaving(true);
    try {
      const saved = await requestJson<{ thinkingMode: QaThinkingMode }>(`/api/admin/qa/sessions/${selectedId}`, "PATCH", { thinkingMode: next });
      if (!mounted.current) return;
      setThinkingMode(saved.thinkingMode);
      setSessions((current) => current.map((item) => item.id === selectedId ? { ...item, thinkingMode: saved.thinkingMode } : item));
    } catch { toast.error("深度思考设置保存失败，请重试。"); }
    finally { locked.current = false; if (mounted.current) { setBusy(false); setModeSaving(false); } }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (locked.current || !question.trim() || countQaQuestionChars(question) > questionMaxChars) return;
    locked.current = true;
    setBusy(true);
    setGenerating(true);
    const abort = new AbortController();
    abortRef.current = abort;
    const localId = `pending-${++submissionSequence.current}`;
    const submittedQuestion = question.trim();
    let messageId = localId;
    let sessionId = selectedId;
    let terminal = false;
    let received = "";
    let shown = 0;
    const update = (patch: Partial<UiMessage>) => {
      if (!mounted.current) return;
      setMessages((current) => current.map((message) => message.id === localId || message.id === messageId ? { ...message, ...patch } : message));
    };
    setMessages((current) => [...current, { id: localId, question: submittedQuestion, answer: "", status: "queued", uiStatus: "queued",
      modelId, thinkingMode, citations: [], inputTokens: null, outputTokens: null, createdAt: new Date().toISOString() }]);
    // Drain accumulated safe answer deltas in small batches, independent of network packet size.
    const timer = window.setInterval(() => {
      const characters = Array.from(received);
      if (shown >= characters.length) return;
      shown = Math.min(characters.length, shown + Math.max(1, Math.ceil((characters.length - shown) / 12)));
      update({ answer: characters.slice(0, shown).join("") });
    }, 24);
    try {
      const response = await fetch(sessionId ? `/api/admin/qa/sessions/${sessionId}/messages` : "/api/admin/qa/sessions", {
        method: "POST", headers: { Accept: "text/event-stream", "Content-Type": "application/json" },
        body: JSON.stringify({ question: submittedQuestion, thinkingMode, ...(modelId ? { modelId } : {}), ...(!sessionId && pendingArticleId ? { articleId: pendingArticleId } : {}) }), signal: abort.signal,
      });
      for await (const event of readQaStream(response, abort.signal)) {
        if (event.type === "start") {
          sessionId = event.sessionId;
          messageId = event.messageId;
          update({ id: messageId });
          setSelectedId(sessionId);
          setQuestion("");
          setGroupTime(Date.now());
          setSessions((current) => {
            const existing = current.find((item) => item.id === sessionId);
            const now = new Date().toISOString();
            return [event.session ?? { ...(existing ?? { id: sessionId, title: fallbackQaSessionTitle(submittedQuestion), titleSource: "fallback", createdAt: now }), thinkingMode, updatedAt: now, lastQuestionAt: now }, ...current.filter((item) => item.id !== sessionId)];
          });
          setPendingArticleId(undefined);
        } else if (event.type === "reasoning") {
          update({ status: "processing", uiStatus: event.state === "started" && !received ? "thinking" : "generating" });
        } else if (event.type === "delta") {
          received += event.content;
          update({ status: "processing", uiStatus: "generating" });
        } else if (event.type === "done") {
          terminal = true;
          if (event.session) setSessions((current) => current.map((item) => item.id === event.sessionId ? event.session! : item));
          window.clearInterval(timer);
          update({ id: event.messageId, status: event.status, uiStatus: event.status, answer: event.answer,
            refusalReason: event.refusalReason,
            citations: event.citations.map((citation, index) => ({ ...citation, id: `${event.messageId}-${index}` })),
            inputTokens: event.inputTokens, outputTokens: event.outputTokens });
        } else if (event.type === "error") {
          terminal = true;
          window.clearInterval(timer);
          update({ status: event.code === "TIMEOUT" ? "timed_out" : "failed", uiStatus: event.code === "TIMEOUT" ? "timed_out" : "failed",
            answer: null, citations: [], errorText: qaStreamErrorMessage(event.code) });
        } else if (event.type === "cancelled") {
          terminal = true;
          window.clearInterval(timer);
          update({ status: "failed", uiStatus: "cancelled", answer: null, citations: [] });
        }
      }
    } catch (error) {
      if (!terminal) {
        const cancelled = abort.signal.aborted;
        update({ status: "failed", uiStatus: cancelled ? "cancelled" : "failed", answer: null, citations: [],
          errorText: cancelled ? undefined : error instanceof QaClientStreamError ? qaStreamErrorMessage(error.code) : "连接已中断，回答未完成，请主动重试。" });
      }
    } finally {
      window.clearInterval(timer);
      abortRef.current = null;
      if (mounted.current) {
        setGenerating(false);
        setBusy(false);
      }
      locked.current = false;
    }
  }

  async function removeSession(session: SessionSummary) {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    try {
      await requestJson(`/api/admin/qa/sessions/${session.id}`, "DELETE");
      const remaining = sessions.filter((current) => current.id !== session.id);
      setSessions(remaining);
      setMessages([]);
      setSelectedId(remaining[0]?.id ?? "");
      setPendingRemoval(undefined);
      if (remaining[0]) await loadSession(remaining[0].id);
      else setThinkingMode(defaultThinkingMode);
    } catch (caught) {
      toast.error(caught instanceof Error ? caught.message : "无法删除问答会话。");
    } finally { locked.current = false; setBusy(false); }
  }

  if (!enabled) return <div className="flex-1 min-h-0 overflow-y-auto thin-scrollbar p-6"><p className="m-0 p-5 rounded-xl bg-emerald-950/[0.03] border border-zinc-200/70 text-sm text-zinc-600" role="status">问答功能当前关闭。</p></div>;

  return (
    <div className="admin-qa flex-1 min-h-0 flex overflow-hidden">
      <aside className="qa-sessions w-[260px] shrink-0 flex flex-col h-full min-h-0 border-r border-zinc-200/80 p-4 bg-white/35" aria-label="问答会话">
        <div className="qa-sessions-heading shrink-0 flex items-center justify-between pb-3 border-b border-zinc-200/70">
          <h2 className="m-0 text-sm font-semibold text-gray-900">会话</h2>
          <Button className="h-9 shrink-0 px-3 text-sm" disabled={busy} onClick={createSession} type="button" variant="primary">新建</Button>
        </div>
        <div className="flex-1 min-h-0 overflow-y-auto thin-scrollbar space-y-1.5 mt-3 pr-1">
          {sessionGroups.map((group) => <section aria-label={group.label} className="mb-4 last:mb-0" key={group.label}>
            <h3 className="m-0 px-3 pt-1 pb-2 text-[11px] font-medium text-zinc-400">{group.label}</h3>
            <div className="space-y-1.5">
          {group.sessions.map((session) => (
            <button aria-current={selectedId === session.id ? "page" : undefined} className={`qa-session-item flex w-full min-h-0 items-center justify-between gap-2 border-0 text-left text-sm disabled:opacity-50 disabled:cursor-wait ${selectedId === session.id ? "bg-emerald-900/12 text-[#1B4332] font-medium rounded-xl px-3 py-2.5 cursor-pointer" : "bg-transparent text-zinc-700 hover:bg-zinc-100/80 rounded-xl px-3 py-2.5 transition-colors cursor-pointer"}`} key={session.id} disabled={busy} onClick={() => void selectSession(session.id)} type="button">
              <span className="min-w-0 truncate" title={session.title}>{session.title}</span>
            </button>
          ))}
            </div>
          </section>)}
          {sessionGroups.length === 0 ? <p className="qa-empty px-3 py-2 text-xs text-zinc-400">暂无会话</p> : null}
        </div>
      </aside>
      <section className="qa-conversation flex-1 min-w-0 flex flex-col h-full min-h-0 p-5 md:p-6" aria-label="文章问答">
        <div className="qa-conversation-heading shrink-0 pb-3.5 mb-3 border-b border-zinc-200/80 flex items-center justify-between gap-4">
          <div className="min-w-0">
            <h2 className="m-0 min-w-0 text-base font-semibold text-gray-900 truncate">{sessions.find((session) => session.id === selectedId)?.title ?? "新问答"}</h2>
            {(() => {
              const scope = sessions.find((session) => session.id === selectedId)?.articleScope
                ?? (pendingArticleId ? { articleId: pendingArticleId, title: initialArticleTitle, available: true } : undefined);
              return scope ? <p className="m-0 mt-1 flex items-center gap-2 text-xs text-zinc-500">
                <span>{scope.available ? `基于《${scope.title}》提问` : `当前范围文章《${scope.title}》不可用`}</span>
                {selectedId ? <button className="text-[#1B4332] hover:underline disabled:opacity-50" disabled={busy} onClick={() => void clearArticleScope()} type="button">切换为主题问答</button> : null}
              </p> : null;
            })()}
          </div>
          {selectedId ? <Button className="h-9 shrink-0 px-3.5 rounded-lg text-sm font-medium" disabled={busy} icon={<Trash2 aria-hidden="true" className="h-3.5 w-3.5" />} onClick={() => setPendingRemoval(sessions.find((session) => session.id === selectedId))} type="button" variant="danger">删除会话</Button> : null}
        </div>
        <div className={`qa-messages flex-1 min-h-0 overflow-y-auto thin-scrollbar ${messages.length === 0 ? "flex flex-col items-center justify-center px-6 text-center select-none" : "px-2 py-2 pr-3 space-y-5"}`} aria-live="polite" ref={messagesRef}>
          {messages.map((message) => <QaMessageView key={message.id} message={message} />)}
          {messages.length === 0 ? <div className="flex flex-col items-center">
            <div className="w-12 h-12  flex items-center justify-center" aria-hidden="true">
              <Image alt="" className="h-7 w-7 object-contain" height={28} src="/logo-light.png" width={28} />
            </div>
            <p className="m-0 mb-1.5 text-base font-semibold text-gray-900">有什么想从知识库里探索的？</p>
            <p className="m-0 max-w-md text-xs text-zinc-500 leading-relaxed">支持针对站内已发布文章与 Wiki 词条进行检索问答，也可开启「深度思考」获取更严谨的推理分析。</p>
          </div> : null}
        </div>
        <form className="qa-form shrink-0 pt-3.5 mt-2 border-t border-zinc-200/80" onSubmit={submit}>
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <label className="flex items-center gap-2 text-xs text-zinc-600"><input aria-label="深度思考" type="checkbox" checked={thinkingMode === "enabled"} disabled={busy} onChange={(event) => void changeThinkingMode(event.target.checked)} />深度思考{modeSaving ? <span role="status">保存中…</span> : null}</label>
            {canSelectModel ? <label className="flex items-center gap-2 text-xs text-zinc-500"><span>模型</span><select className={`${FORM_SELECT_CLASS} h-8 w-auto min-w-36 text-xs`} disabled={busy} onChange={(event) => setModelId(event.target.value)} value={modelId}>{models.map((model) => <option key={model} value={model}>{model}</option>)}</select></label> : null}
          </div>
          <div className="flex items-end gap-2.5">
            <textarea aria-label="问题" className="flex-1 min-w-0 min-h-[40px] max-h-[120px] rounded-xl border border-zinc-300 bg-white/95 px-3.5 py-2 text-sm leading-snug text-gray-900 placeholder:text-zinc-400 focus:border-[#1B4332] focus:ring-2 focus:ring-[#1B4332]/15 focus:outline-none resize-none thin-scrollbar" onChange={(event) => setQuestion(limitQaQuestionChars(event.target.value, questionMaxChars))} onKeyDown={handleQuestionKeyDown} placeholder="输入你的问题…" ref={questionRef} rows={1} value={question} />
            <Button className="h-10 shrink-0 px-4" disabled={busy || !question.trim() || countQaQuestionChars(question) > questionMaxChars} icon={<Send aria-hidden="true" className="h-4 w-4" />} type="submit" variant="primary">{busy ? "处理中…" : "提问"}</Button>
            {generating ? <Button onClick={() => abortRef.current?.abort()} type="button" variant="neutral">取消生成</Button> : null}
          </div>
          <div className="mt-1.5 flex items-center justify-between gap-3 text-[11px] text-zinc-400">
            <span>回答仅基于已发布文章和已发布页面；证据不足时会明确说明。</span>
            <span className="shrink-0">{countQaQuestionChars(question)} / {questionMaxChars.toLocaleString("zh-CN")}</span>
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
      if (question.trim() && !busy && countQaQuestionChars(question) <= questionMaxChars) {
        event.currentTarget.form?.requestSubmit();
      }
    }
  }
}

function QaMessageView({ message }: { message: UiMessage }) {
  const status: UiStatus = message.uiStatus ?? (message.status === "processing" ? "generating" : message.status);
  const pending = status === "queued" || status === "thinking" || status === "generating";
  const citedArticles = [...message.citations.reduce((groups, citation) => {
    const existing = groups.get(citation.slug);
    if (existing) existing.quotes.push(citation.quote);
    else groups.set(citation.slug, { citation, quotes: [citation.quote] });
    return groups;
  }, new Map<string, { citation: QaMessage["citations"][number]; quotes: string[] }>()).values()];
  const statusText = {
    queued: "排队中…", thinking: "正在思考…", generating: "正在生成…", succeeded: "成功", refused: "拒答",
    failed: "请求失败，请主动重试。", timed_out: "请求超时，请主动重试。", cancelled: "已取消生成，可重新提问。",
  }[status];

  return (
    <article className="qa-message space-y-3">
      <div className="flex justify-end">
        <p className="qa-question m-0 max-w-[75%] rounded-2xl rounded-tr-sm bg-[#ECFDF5] border border-emerald-900/15 px-4 py-2.5 text-sm text-[#1B4332] leading-relaxed whitespace-pre-wrap break-words">{message.question}</p>
      </div>
      <div className="flex justify-start">
        <div className="qa-answer-card min-w-0 max-w-[85%] rounded-2xl rounded-tl-sm bg-white/95 border border-zinc-200/80 p-4 md:p-5 shadow-2xs text-sm text-zinc-800 leading-relaxed space-y-3 break-words">
          <p role="status" className="m-0 text-xs text-zinc-500">{message.errorText ?? (status === "refused" && isQaRefusalReason(message.refusalReason) ? `拒答原因：${QA_REFUSAL_REASON_TEXT[message.refusalReason]}` : statusText)}</p>
          {message.answer && (status === "succeeded" || status === "refused")
            ? <QaAnswerMarkdown answer={message.answer} citations={message.citations} />
            : pending && message.answer ? <p className="qa-answer m-0 whitespace-pre-wrap break-words">{message.answer}</p> : null}
          {citedArticles.length > 0 ? <div className="qa-citations mt-2 text-[11px] text-zinc-400">
            <p className="m-0">来源文章</p>
            <ul aria-label="引用文章" className="m-0 mt-1 list-disc space-y-1 pl-5">
              {citedArticles.map(({ citation, quotes }) => <li key={citation.slug}>
                {citation.availability === "changed" || citation.availability === "unavailable"
                  ? <span className="font-medium text-zinc-600">{citation.title}</span>
                  : <a className="font-medium text-[#1B4332] hover:underline" href={citation.url} rel="noopener noreferrer" target="_blank">{citation.title}</a>}
                {citation.availability === "changed" ? <span className="ml-2">来源已更新，当前页面可能与回答依据不同。</span> : null}
                {citation.availability === "unavailable" ? <span className="ml-2">来源已下架或删除，当前页面不可用。</span> : null}
                <details className="mt-1">
                  <summary className="cursor-pointer">查看当时引用片段</summary>
                  <blockquote className="mt-1 border-l-2 border-zinc-200 pl-2 whitespace-pre-wrap">{quotes.join("\n")}</blockquote>
                </details>
              </li>)}
            </ul>
          </div> : null}
        </div>
      </div>
    </article>
  );
}
