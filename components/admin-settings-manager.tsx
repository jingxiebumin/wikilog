"use client";

import Image from "next/image";
import { useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { Button } from "@/components/ui/Button";
import { Tabs } from "@/components/ui/Tabs";
import { FORM_CONTROL_CLASS, FORM_LABEL_CLASS } from "@/components/ui/FormControls";
import { TextActionButton } from "@/components/ui/TextActionButton";
import { ADMIN_TABLE_ACTIONS_CLASS, ADMIN_TABLE_CELL_CLASS, ADMIN_TABLE_CLASS, ADMIN_TABLE_CONTAINER_CLASS, ADMIN_TABLE_HEAD_CLASS, ADMIN_TABLE_HEADER_CELL_CLASS, ADMIN_TABLE_ROW_CLASS } from "@/components/ui/AdminDataTable";
import { toast } from "@/components/toast";
import { ConfirmModal } from "@/components/ui/ConfirmModal";
import { QA_SETTINGS_LIMITS } from "@/lib/qa/settings-limits";

type TaxonomyType = "category" | "tag";
type SettingsTab = "basic" | "qa" | TaxonomyType;
type TaxonomyItem = { id: string; slug: string; name: string };
type Taxonomy = { categories: TaxonomyItem[]; tags: TaxonomyItem[] };
type ResumeImageView = { src: string; updatedAt: string };

const RESUME_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];
const RESUME_IMAGE_MAX_BYTES = 10 * 1024 * 1024;

async function requestJson<T = void>(url: string, method: string, body?: Record<string, string>): Promise<T> {
  const response = await fetch(url, {
    method,
    headers: { Accept: "application/json", ...(body ? { "Content-Type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const payload = await response.json().catch(() => ({})) as { error?: string };
  if (!response.ok) throw new Error(payload.error ?? "请求无法完成，请稍后重试。");
  return payload as T;
}

type QaSettings = {
  enabled: boolean;
  dailySuccessLimit: number;
  questionMaxChars: number;
  defaultThinkingMode?: "disabled" | "enabled";
  diagnosticLoggingEnabled?: boolean;
  requestTimeoutSeconds: number;
  wikiMaxPages: number;
  articleFallbackMaxSources: number;
  wikiPageMaxChars: number;
  articleExcerptMaxChars: number;
  articleFullTextMaxChars: number;
  articleTotalContextMaxChars: number;
  inputContextMaxTokens: number;
  historyMaxTurns: number;
  historyMaxChars: number;
  defaultModelId: string;
  models: string[];
  apiKeyConfigured: boolean;
  modelAllowlistValid: boolean;
  dataPolicyVerified: boolean;
  databaseAvailable: boolean;
  available: boolean;
  disabledReason: string | null;
};

export function AdminSettingsManager({
  initialTaxonomy,
  initialQaSettings,
  initialResumeImage = null,
}: {
  initialTaxonomy: Taxonomy;
  initialQaSettings: QaSettings;
  initialResumeImage?: ResumeImageView | null;
}) {
  const [taxonomy, setTaxonomy] = useState(initialTaxonomy);
  const [selectedTab, setSelectedTab] = useState<SettingsTab>("basic");
  const [selectedType, setSelectedType] = useState<TaxonomyType>("category");
  const [editing, setEditing] = useState<TaxonomyItem>();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [busy, setBusy] = useState(false);
  const [pendingRemoval, setPendingRemoval] = useState<TaxonomyItem>();
  const [qaSettings, setQaSettings] = useState(initialQaSettings);
  const [qaBusy, setQaBusy] = useState(false);
  const [qaResetOpen, setQaResetOpen] = useState(false);
  const [resumeImage, setResumeImage] = useState<ResumeImageView | null>(initialResumeImage);
  const [resumeBusy, setResumeBusy] = useState(false);
  const [resumeDeleteOpen, setResumeDeleteOpen] = useState(false);
  const resumeFileInput = useRef<HTMLInputElement>(null);

  const items = selectedType === "category" ? taxonomy.categories : taxonomy.tags;
  const typeLabel = selectedType === "category" ? "分类" : "标签";

  async function reload() {
    const response = await fetch("/api/admin/settings", { headers: { Accept: "application/json" } });
    const payload = await response.json().catch(() => ({})) as Taxonomy & { error?: string };
    if (!response.ok) throw new Error(payload.error ?? "无法读取分类和标签。");
    setTaxonomy({ categories: payload.categories ?? [], tags: payload.tags ?? [] });
  }

  function openCreate() {
    setEditing(undefined);
    setName("");
    setSlug("");
    setDialogOpen(true);
  }

  function openEdit(item: TaxonomyItem) {
    setEditing(item);
    setName(item.name);
    setSlug(item.slug);
    setDialogOpen(true);
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    try {
      await requestJson("/api/admin/settings", editing ? "PATCH" : "POST", {
        type: selectedType,
        ...(editing ? { id: editing.id } : { slug }),
        name,
      });
      await reload();
      toast.success(`${typeLabel}已${editing ? "更新" : "添加"}。`);
      setDialogOpen(false);
    } catch (caught) {
      toast.error(caught instanceof Error ? caught.message : `${typeLabel}保存失败。`);
    } finally {
      setBusy(false);
    }
  }

  async function remove(item: TaxonomyItem) {
    setBusy(true);
    try {
      await requestJson(`/api/admin/settings?type=${selectedType}&id=${encodeURIComponent(item.id)}`, "DELETE");
      await reload();
      toast.success(`${typeLabel}已删除。`);
      setPendingRemoval(undefined);
    } catch (caught) {
      toast.error(caught instanceof Error ? caught.message : `${typeLabel}删除失败。`);
    } finally {
      setBusy(false);
    }
  }

  async function refreshStatus() {
    setQaBusy(true);
    try { setQaSettings(await requestJson<QaSettings>("/api/admin/qa/settings", "GET")); }
    catch { toast.error("AI 运行状态暂时无法刷新。"); }
    finally { setQaBusy(false); }
  }

  async function saveQa(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setQaBusy(true);
    try {
      const form = new FormData(event.currentTarget);
      const body: Record<string, string> = { enabled: form.get("enabled") === "on" ? "true" : "false", defaultModelId: String(form.get("defaultModelId") ?? "") };
      for (const name of ["dailySuccessLimit", "questionMaxChars", "requestTimeoutSeconds", "wikiMaxPages", "articleFallbackMaxSources", "wikiPageMaxChars", "articleExcerptMaxChars", "articleFullTextMaxChars", "articleTotalContextMaxChars", "inputContextMaxTokens", "historyMaxTurns", "historyMaxChars"]) {
        body[name] = String(form.get(name) ?? "");
      }
      setQaSettings(await requestJson<QaSettings>("/api/admin/qa/settings", "PATCH", body));
      toast.success("AI 问答配置已保存。");
    } catch (caught) {
      toast.error(caught instanceof Error ? caught.message : "AI 问答配置保存失败。");
    } finally {
      setQaBusy(false);
    }
  }

  async function saveBasic(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setQaBusy(true);
    try {
      const form = new FormData(event.currentTarget);
      const result = await requestJson<QaSettings>("/api/admin/qa/settings", "PATCH", {
        defaultThinkingMode: form.get("defaultThinkingMode") === "on" ? "enabled" : "disabled",
        diagnosticLoggingEnabled: form.get("diagnosticLoggingEnabled") === "on" ? "true" : "false",
      });
      setQaSettings(result);
      toast.success("基本设置已保存。");
    } catch (caught) {
      toast.error(caught instanceof Error ? caught.message : "基本设置保存失败。");
    } finally {
      setQaBusy(false);
    }
  }

  async function resetQa() {
    setQaBusy(true);
    try {
      setQaSettings(await requestJson<QaSettings>("/api/admin/qa/settings", "PATCH", { reset: "true" }));
      toast.success("AI 问答配置已重置为安全默认值。");
      setQaResetOpen(false);
    } catch (caught) {
      toast.error(caught instanceof Error ? caught.message : "AI 问答配置重置失败。");
    } finally {
      setQaBusy(false);
    }
  }

  async function uploadResumeImage(file: File) {
    if (!RESUME_IMAGE_TYPES.includes(file.type)) {
      toast.error("简历图片仅支持 JPG、PNG 或 WebP。");
      return;
    }
    if (file.size > RESUME_IMAGE_MAX_BYTES) {
      toast.error("简历图片单张不能超过 10 MB。");
      return;
    }
    const replacing = Boolean(resumeImage);
    setResumeBusy(true);
    try {
      const form = new FormData();
      form.set("image", file);
      const response = await fetch("/api/admin/resume-image", {
        method: "POST",
        headers: { Accept: "application/json" },
        body: form,
      });
      const payload = await response.json().catch(() => ({})) as { image?: ResumeImageView | null; error?: string };
      if (!response.ok) throw new Error(payload.error ?? "简历图片上传失败，请稍后重试。");
      setResumeImage(payload.image ?? null);
      toast.success(replacing ? "简历图片已替换。" : "简历图片已上传。");
    } catch (caught) {
      toast.error(caught instanceof Error ? caught.message : "简历图片上传失败，请稍后重试。");
    } finally {
      setResumeBusy(false);
    }
  }

  function selectResumeImage(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (file) void uploadResumeImage(file);
  }

  async function deleteResumeImage() {
    setResumeBusy(true);
    try {
      const result = await requestJson<{ image: null }>("/api/admin/resume-image", "DELETE");
      setResumeImage(result.image);
      setResumeDeleteOpen(false);
      toast.success("简历图片已删除。");
    } catch (caught) {
      toast.error(caught instanceof Error ? caught.message : "简历图片删除失败，请稍后重试。");
    } finally {
      setResumeBusy(false);
    }
  }

  return (
    <div className="admin-settings-manager">
      <Tabs
        ariaLabel="系统设置类型"
        items={[{ value: "basic", label: "基本设置" }, { value: "qa", label: "AI 问答设置" }, { value: "category", label: "文章分类" }, { value: "tag", label: "文章标签" }]}
        onValueChange={(value) => {
          const tab = value as SettingsTab;
          setSelectedTab(tab);
          if (tab === "category" || tab === "tag") setSelectedType(tab);
        }}
        value={selectedTab}
      />
      {selectedTab !== "qa" && selectedTab !== "basic" ? <>
      <div className="admin-reader-toolbar">
        <p className="form-help">{selectedType === "category" ? "每篇文章选择一个分类。" : "每篇文章最多选择两个标签。"}</p>
        <Button className="add-taxonomy-button" disabled={busy} onClick={openCreate} type="button">添加{typeLabel}</Button>
      </div>
      <div className={ADMIN_TABLE_CONTAINER_CLASS}>
        <table className={ADMIN_TABLE_CLASS}>
          <thead className={ADMIN_TABLE_HEAD_CLASS}><tr>{["名称", "标识", "操作"].map((label) => <th className={ADMIN_TABLE_HEADER_CELL_CLASS} key={label}>{label}</th>)}</tr></thead>
          <tbody>
            {items.map((item) => (
              <tr className={ADMIN_TABLE_ROW_CLASS} key={item.id}>
                <td className={ADMIN_TABLE_CELL_CLASS}>{item.name}</td><td className={ADMIN_TABLE_CELL_CLASS}><code>{item.slug}</code></td>
                <td className={ADMIN_TABLE_CELL_CLASS}><div className={ADMIN_TABLE_ACTIONS_CLASS}>
                  <TextActionButton disabled={busy} onClick={() => openEdit(item)} variant="primary">改名</TextActionButton>
                  <TextActionButton disabled={busy} onClick={() => setPendingRemoval(item)} variant="danger">删除</TextActionButton>
                </div></td>
              </tr>
            ))}
            {items.length === 0 ? <tr className={ADMIN_TABLE_ROW_CLASS}><td className={ADMIN_TABLE_CELL_CLASS} colSpan={3}>暂无{typeLabel}。</td></tr> : null}
          </tbody>
        </table>
      </div>
      <ConfirmModal
        confirmLabel="确认删除"
        message={pendingRemoval ? `确定删除“${pendingRemoval.name}”吗？已被文章使用的${typeLabel}不能删除。` : ""}
        onCancel={() => setPendingRemoval(undefined)}
        onConfirm={() => { if (pendingRemoval) { const item = pendingRemoval; void remove(item); } }}
        open={Boolean(pendingRemoval)}
        title={`删除${typeLabel}`}
      />
      {dialogOpen ? <dialog aria-labelledby="taxonomy-dialog-title" className="admin-reader-dialog" open>
        <form className="account-form" onSubmit={save}>
          <h2 id="taxonomy-dialog-title">{editing ? `修改${typeLabel}名称` : `添加${typeLabel}`}</h2>
          {!editing ? <label className="form-field"><span className={FORM_LABEL_CLASS}>稳定标识</span><input className={FORM_CONTROL_CLASS} autoComplete="off" maxLength={80} onChange={(event) => setSlug(event.target.value)} pattern="[a-z0-9]+(-[a-z0-9]+)*" placeholder="例如 engineering" required value={slug} /><small>使用小写英文、数字和连字符；创建后不再更改。</small></label> : null}
          <label className="form-field"><span className={FORM_LABEL_CLASS}>显示名称</span><input className={FORM_CONTROL_CLASS} autoComplete="off" maxLength={80} onChange={(event) => setName(event.target.value)} required value={name} /></label>
          <div className="profile-form-actions"><Button disabled={busy} type="submit">{busy ? "保存中…" : "保存"}</Button><Button variant="neutral" disabled={busy} onClick={() => setDialogOpen(false)} type="button">取消</Button></div>
        </form>
      </dialog> : null}
      </> : null}
      {selectedTab === "basic" ? <section aria-labelledby="basic-settings-title" className="mt-8">
        <div className="mb-4"><h2 className="text-lg font-semibold" id="basic-settings-title">基本设置</h2><p className="form-help">控制 AI 的默认行为和服务端诊断日志。AI 运行状态摘要来自服务端配置、数据库和部署安全门槛。</p></div>
        <form key={JSON.stringify(qaSettings)} className="grid gap-4 md:grid-cols-2" onSubmit={saveBasic}>
          <label className="form-field"><span className={FORM_LABEL_CLASS}><input defaultChecked={qaSettings.defaultThinkingMode === "enabled"} disabled={qaBusy || !qaSettings.databaseAvailable} aria-label="默认思考模式" aria-describedby="thinking-mode-help" name="defaultThinkingMode" type="checkbox" /> 默认思考模式</span><small id="thinking-mode-help">默认关闭；新建会话使用此设置，已有会话保留自己的思考模式。</small></label>
          <label className="form-field"><span className={FORM_LABEL_CLASS}><input defaultChecked={qaSettings.diagnosticLoggingEnabled ?? true} disabled={qaBusy || !qaSettings.databaseAvailable} aria-label="AI 诊断日志" aria-describedby="diagnostic-logging-help" name="diagnosticLoggingEnabled" type="checkbox" /> AI 诊断日志</span><small id="diagnostic-logging-help">由服务端数据库统一控制。关闭后停止 provider、service 和 route 诊断输出，不影响安全错误提示；不记录密钥、Cookie 或问答全文。</small></label>
          <div className="md:col-span-2 flex flex-wrap gap-3"><Button disabled={qaBusy || !qaSettings.databaseAvailable} type="submit">{qaBusy ? "保存中…" : "保存基本设置"}</Button><Button disabled={qaBusy} onClick={() => void refreshStatus()} type="button" variant="neutral">刷新运行状态</Button></div>
        </form>
        <section aria-labelledby="resume-image-title" className="mt-6 rounded-xl border border-zinc-200 bg-white p-4">
          <div className="mb-4">
            <h3 className="font-semibold" id="resume-image-title">简历图片</h3>
            <p className="form-help">仅保留一张简历图片，支持 JPG、PNG、WebP，单张不超过 10 MB。</p>
          </div>
          <input
            accept="image/jpeg,image/png,image/webp"
            aria-label="选择简历图片文件"
            className="sr-only"
            onChange={selectResumeImage}
            ref={resumeFileInput}
            type="file"
          />
          {resumeImage ? (
            <div className="flex flex-wrap items-start gap-5">
              <div className="flex h-52 w-40 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-zinc-200 bg-zinc-50">
                <Image alt="当前简历图片" className="h-full w-full object-contain" height={208} src={resumeImage.src} unoptimized width={160} />
              </div>
              <div className="min-w-48 flex-1">
                <p className="text-sm text-zinc-600">当前已上传一张简历图片。</p>
                <p className="mt-2 text-sm text-zinc-500">
                  更新时间：<time dateTime={resumeImage.updatedAt}>{new Date(resumeImage.updatedAt).toLocaleString("zh-CN", { hour12: false })}</time>
                </p>
                <div className="mt-4 flex flex-wrap gap-3">
                  <Button disabled={resumeBusy} onClick={() => resumeFileInput.current?.click()} type="button" variant="neutral">{resumeBusy ? "处理中…" : "替换"}</Button>
                  <Button disabled={resumeBusy} onClick={() => setResumeDeleteOpen(true)} type="button" variant="danger">删除</Button>
                </div>
              </div>
            </div>
          ) : (
            <div>
              <Button disabled={resumeBusy} onClick={() => resumeFileInput.current?.click()} type="button">{resumeBusy ? "上传中…" : "上传简历图片"}</Button>
            </div>
          )}
        </section>
        <h3 className="mt-6 font-semibold">AI 运行状态摘要</h3>
        <dl className="mt-3 grid gap-2 text-sm text-zinc-600 md:grid-cols-2"><StatusRow label="默认思考模式" value={qaSettings.defaultThinkingMode === "enabled" ? "开启" : "关闭"} /><StatusRow label="AI 诊断日志" value={(qaSettings.diagnosticLoggingEnabled ?? true) ? "开启" : "关闭"} /><StatusRow label="数据库问答开关" value={qaSettings.enabled ? "开启" : "关闭"} /><StatusRow label="API Key" value={qaSettings.apiKeyConfigured ? "已配置" : "未配置"} /><StatusRow label="模型 allowlist" value={qaSettings.modelAllowlistValid ? "有效" : "无效"} /><StatusRow label="DeepSeek 数据政策" value={qaSettings.dataPolicyVerified ? "已核验" : "未核验"} /><StatusRow label="数据库" value={qaSettings.databaseAvailable ? "可用" : "不可用"} /><StatusRow label="问答最终可用状态" value={qaSettings.available ? "可用" : "安全关闭"} /><StatusRow label="安全关闭原因" value={qaSettings.disabledReason ?? "无"} /></dl>
      </section> : null}
      {selectedTab === "qa" ? <section aria-labelledby="qa-settings-title" className="mt-8">
        <div className="mb-4 flex items-start justify-between gap-4"><div><h2 className="text-lg font-semibold" id="qa-settings-title">AI 问答设置</h2><p className="form-help">数据库开关只控制业务配置；问答最终可用状态还需要部署安全门槛全部满足。</p></div><span className={`rounded-full px-2.5 py-1 text-xs ${qaSettings.available ? "bg-emerald-100 text-emerald-800" : "bg-zinc-100 text-zinc-600"}`}>{qaSettings.available ? "最终可用" : "安全关闭"}</span></div>
        <p className="form-help mb-4">回答没有固定业务字符上限，但供应商输出预算和上下文窗口仍有自然限制；生成中断或结果不完整时不会计为成功回答。</p>
        <p className="form-help mb-4">短文可在单篇上限内发送全文；长文按相关段落选取，每段受段落上限约束。所有文章原文共享总字符上限；最近成功问答仅用于理解指代，历史与文章、Wiki 共用输入估算预算。输入估算上限会预留 4,000 token 给输出。</p>
        <form key={JSON.stringify(qaSettings)} className="grid gap-4 md:grid-cols-2" onSubmit={saveQa}>
          <label className="form-field md:col-span-2"><span className={FORM_LABEL_CLASS}><input defaultChecked={qaSettings.enabled} name="enabled" type="checkbox" /> 数据库问答开关</span></label>
          {[
            ["dailySuccessLimit", "每日成功回答上限"], ["questionMaxChars", "问题最大字符数"],
            ["requestTimeoutSeconds", "请求超时（秒）"], ["wikiMaxPages", "Wiki 最大检索页数"], ["articleFallbackMaxSources", "文章兜底最大来源数"],
            ["wikiPageMaxChars", "Wiki 页面最大送模字符数"], ["articleExcerptMaxChars", "文章段落最大字符数"],
            ["articleFullTextMaxChars", "单篇文章全文上限"], ["articleTotalContextMaxChars", "文章原文总字符上限"], ["inputContextMaxTokens", "输入估算 token 上限"],
            ["historyMaxTurns", "历史问答轮数上限"], ["historyMaxChars", "历史内容字符上限"],
          ].map(([name, label]) => <label className="form-field" key={name}><span className={FORM_LABEL_CLASS}>{label}</span><input className={FORM_CONTROL_CLASS} defaultValue={qaSettings[name as keyof QaSettings] as number} min={QA_SETTINGS_LIMITS[name as keyof typeof QA_SETTINGS_LIMITS][0]} max={QA_SETTINGS_LIMITS[name as keyof typeof QA_SETTINGS_LIMITS][1]} step={1} name={name} required type="number" /></label>)}
          <label className="form-field md:col-span-2"><span className={FORM_LABEL_CLASS}>默认模型</span><select className={FORM_CONTROL_CLASS} defaultValue={qaSettings.defaultModelId} name="defaultModelId" required>{qaSettings.models.map((model) => <option key={model} value={model}>{model}</option>)}{qaSettings.models.length === 0 ? <option value={qaSettings.defaultModelId}>{qaSettings.defaultModelId}</option> : null}</select></label>
          <div className="md:col-span-2 flex flex-wrap gap-3"><Button disabled={qaBusy || !qaSettings.databaseAvailable} type="submit">{qaBusy ? "保存中…" : "保存 AI 问答设置"}</Button><Button disabled={qaBusy || !qaSettings.databaseAvailable} onClick={() => setQaResetOpen(true)} type="button" variant="neutral">重置为安全默认值</Button></div>
        </form>
        <dl className="mt-6 grid gap-2 text-sm text-zinc-600 md:grid-cols-2"><StatusRow label="API Key" value={qaSettings.apiKeyConfigured ? "已配置" : "未配置"} /><StatusRow label="模型 allowlist" value={qaSettings.modelAllowlistValid ? "有效" : "无效"} /><StatusRow label="DeepSeek 数据政策" value={qaSettings.dataPolicyVerified ? "已核验" : "未核验"} /><StatusRow label="数据库" value={qaSettings.databaseAvailable ? "可用" : "不可用"} /><StatusRow label="问答最终状态" value={qaSettings.available ? "可用" : qaSettings.disabledReason ?? "安全关闭"} /></dl>
      </section> : null}
      <ConfirmModal confirmLabel="确认重置" message="确定恢复全部 AI 配置的安全默认值吗？问答和默认思考模式将关闭，诊断日志将开启，问答参数也将重置。" onCancel={() => setQaResetOpen(false)} onConfirm={() => void resetQa()} open={qaResetOpen} title="重置 AI 问答设置" />
      <ConfirmModal busy={resumeBusy} confirmLabel="确认删除" message="确定删除当前简历图片吗？删除后需要重新上传。" onCancel={() => setResumeDeleteOpen(false)} onConfirm={() => void deleteResumeImage()} open={resumeDeleteOpen} title="删除简历图片" />
    </div>
  );
}

function StatusRow({ label, value }: { label: string; value: string }) {
  return <div className="flex items-center justify-between rounded-lg border border-zinc-200/70 px-3 py-2"><dt>{label}</dt><dd className="font-medium text-zinc-800">{value}</dd></div>;
}
