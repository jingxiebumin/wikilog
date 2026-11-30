"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Search, UserPlus } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { FORM_CONTROL_CLASS, FORM_SELECT_CLASS, TEXTAREA_CONTROL_CLASS } from "@/components/ui/FormControls";
import { TextActionButton } from "@/components/ui/TextActionButton";
import { ADMIN_TABLE_ACTIONS_CLASS, ADMIN_TABLE_CELL_CLASS, ADMIN_TABLE_CLASS, ADMIN_TABLE_CONTAINER_CLASS, ADMIN_TABLE_HEAD_CLASS, ADMIN_TABLE_HEADER_CELL_CLASS, ADMIN_TABLE_ROW_CLASS } from "@/components/ui/AdminDataTable";
import { toast } from "@/components/toast";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";

type Reader = {
  id: string;
  email: string;
  displayName: string;
  status: "active" | "disabled";
  passwordResetRequired: boolean;
  createdAt: string | Date;
  phone: string | null;
  gender: "male" | "female" | "other" | "undisclosed" | null;
  delFlag: boolean;
};

type ReaderFilter = "active" | "deleted";

async function requestJson(url: string, method: string, body?: Record<string, string>) {
  const response = await fetch(url, {
    method,
    headers: { Accept: "application/json", ...(body ? { "Content-Type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const payload = await response.json().catch(() => ({})) as { error?: string; message?: string; user?: Reader };
  if (!response.ok) throw new Error(payload.error ?? "请求无法完成，请稍后重试。");
  return payload;
}

function CreateReader({ onCreated }: { onCreated: () => void }) {
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      await requestJson("/api/admin/readers", "POST", { email });
      setEmail("");
      onCreated();
    } catch (caught) {
      toast.error(caught instanceof Error ? caught.message : "创建读者失败。");
    } finally {
      setBusy(false);
    }
  }
  return (
    <form className="admin-reader-create" onSubmit={submit}>
      <h2>创建读者</h2>
      <label className="form-field"><span>登录邮箱</span><input className={FORM_CONTROL_CLASS} autoComplete="email" onChange={(event) => setEmail(event.target.value)} placeholder="reader@example.com" required type="email" value={email} /></label>
      <Button className="create-reader-button h-9" disabled={busy} icon={<UserPlus className="w-3.5 h-3.5 shrink-0" />} type="submit">{busy ? "创建中…" : "创建账号"}</Button>
      <p className="form-help">初始密码为 123456，首次登录时必须修改。</p>
    </form>
  );
}

function EditReaderDialog({ reader, onClose, onSaved }: { reader: Reader; onClose: () => void; onSaved: (reader: Reader) => void }) {
  const [displayName, setDisplayName] = useState(reader.displayName);
  const [email, setEmail] = useState(reader.email);
  const [phone, setPhone] = useState(reader.phone ?? "");
  const [gender, setGender] = useState(reader.gender ?? "");
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      const result = await requestJson(`/api/admin/readers/${reader.id}`, "PATCH", { displayName, email, phone, gender });
      if (result.user) onSaved(result.user);
    } catch (caught) {
      toast.error(caught instanceof Error ? caught.message : "资料更新失败。");
    } finally {
      setBusy(false);
    }
  }
  return (
    <dialog aria-labelledby="reader-edit-title" className="admin-reader-dialog" open>
      <form className="account-form" onSubmit={submit}>
        <h2 id="reader-edit-title">编辑读者资料</h2>
        <label className="form-field"><span>昵称</span><input className={FORM_CONTROL_CLASS} maxLength={80} onChange={(event) => setDisplayName(event.target.value)} required value={displayName} /></label>
        <label className="form-field"><span>登录邮箱</span><input className={FORM_CONTROL_CLASS} onChange={(event) => setEmail(event.target.value)} required type="email" value={email} /></label>
        <label className="form-field"><span>手机号</span><input className={FORM_CONTROL_CLASS} onChange={(event) => setPhone(event.target.value)} value={phone} /></label>
        <label className="form-field"><span>性别</span><select className={FORM_SELECT_CLASS} onChange={(event) => setGender(event.target.value)} value={gender}><option value="">未填写</option><option value="male">男</option><option value="female">女</option><option value="other">其他</option><option value="undisclosed">不愿透露</option></select></label>
        <div className="profile-form-actions"><Button disabled={busy} type="submit">{busy ? "保存中…" : "保存"}</Button><Button variant="neutral" disabled={busy} onClick={onClose} type="button">取消</Button></div>
      </form>
    </dialog>
  );
}

export function AdminReaderManager({ initialReaders, initialSearch, includeDeleted }: { initialReaders: Reader[]; initialSearch: string; includeDeleted: boolean }) {
  const router = useRouter();
  const [readers, setReaders] = useState(initialReaders);
  const [search, setSearch] = useState(initialSearch);
  const [filter, setFilter] = useState<ReaderFilter>(includeDeleted ? "deleted" : "active");
  const [editing, setEditing] = useState<Reader>();
  const [deleting, setDeleting] = useState<Reader>();
  const [deleteReason, setDeleteReason] = useState("");
  const [busyId, setBusyId] = useState("");
  const [pendingAction, setPendingAction] = useState<{ type: "reset" | "restore"; reader: Reader }>();

  async function reloadReaders() {
    const params = new URLSearchParams({ search, status: filter });
    const response = await fetch(`/api/admin/readers?${params.toString()}`, { headers: { Accept: "application/json" } });
    const payload = await response.json().catch(() => ({})) as { readers?: Reader[]; error?: string };
    if (response.ok) setReaders(payload.readers ?? []);
    else toast.error(payload.error ?? "无法读取账号列表。");
  }

  async function searchReaders(event: FormEvent) {
    event.preventDefault();
    const params = new URLSearchParams({ search, status: filter });
    router.replace(`/admin/readers?${params.toString()}`);
    const response = await fetch(`/api/admin/readers?${params.toString()}`, { headers: { Accept: "application/json" } });
    const payload = await response.json().catch(() => ({})) as { readers?: Reader[]; error?: string };
    if (!response.ok) { toast.error(payload.error ?? "无法读取账号列表。"); return; }
    setReaders(payload.readers ?? []);
  }

  async function resetPassword(reader: Reader) {
    setBusyId(reader.id);
    try {
      const result = await requestJson(`/api/admin/readers/${reader.id}/reset-password`, "POST");
      toast.success(result.message ?? "密码已重置。");
    } catch (caught) {
      toast.error(caught instanceof Error ? caught.message : "密码重置失败。");
    } finally {
      setBusyId("");
    }
  }

  async function confirmDelete(event: FormEvent) {
    event.preventDefault();
    if (!deleting) return;
    setBusyId(deleting.id);
    try {
      await requestJson(`/api/admin/readers/${deleting.id}`, "DELETE", { reason: deleteReason });
      setReaders((current) => current.filter((reader) => reader.id !== deleting.id));
      setDeleting(undefined);
      setDeleteReason("");
      toast.success("读者账号已删除。");
    } catch (caught) {
      toast.error(caught instanceof Error ? caught.message : "删除失败。");
    } finally {
      setBusyId("");
    }
  }

  async function restore(reader: Reader) {
    setBusyId(reader.id);
    try {
      await requestJson(`/api/admin/readers/${reader.id}/restore`, "POST");
      setReaders((current) => current.filter((item) => item.id !== reader.id));
      toast.success("读者账号已恢复。");
    } catch (caught) {
      toast.error(caught instanceof Error ? caught.message : "恢复失败。");
    } finally {
      setBusyId("");
    }
  }

  return (
    <div className="admin-sections">
      {!includeDeleted ? <CreateReader onCreated={() => { toast.success("读者账号已创建。"); void reloadReaders(); }} /> : null}
      <section aria-label="读者账号列表" className="admin-reader-list">
        <form className="admin-reader-list-heading" onSubmit={searchReaders}>
          <h2>读者账号</h2>
          <label className="form-field"><span>邮箱或昵称</span><input className={FORM_CONTROL_CLASS} onChange={(event) => setSearch(event.target.value)} type="search" value={search} /></label>
          <label className="form-field"><span>账号范围</span><select className={FORM_SELECT_CLASS} onChange={(event) => setFilter(event.target.value as ReaderFilter)} value={filter}><option value="active">正常账号</option><option value="deleted">已删除账号</option></select></label>
          <Button className="reader-search-button h-9" icon={<Search className="w-3.5 h-3.5 shrink-0" />} type="submit" variant="neutral">查询</Button>
        </form>
        {readers.length === 0 ? <p className="form-help">暂无匹配的读者账号。</p> : (
          <div className={ADMIN_TABLE_CONTAINER_CLASS}><table className={ADMIN_TABLE_CLASS}>
            <thead className={ADMIN_TABLE_HEAD_CLASS}><tr>{["昵称", "登录邮箱", "账号状态", "创建日期", "操作"].map((label) => <th className={ADMIN_TABLE_HEADER_CELL_CLASS} key={label}>{label}</th>)}</tr></thead>
            <tbody>{readers.map((reader) => <tr className={ADMIN_TABLE_ROW_CLASS} key={reader.id}>
              <td className={ADMIN_TABLE_CELL_CLASS}>{reader.displayName || "未设置"}</td><td className={ADMIN_TABLE_CELL_CLASS}>{reader.email}</td>
              <td className={ADMIN_TABLE_CELL_CLASS}>{reader.delFlag ? "已删除" : reader.status === "active" ? "正常" : "停用"}</td>
              <td className={ADMIN_TABLE_CELL_CLASS}>{new Date(reader.createdAt).toLocaleDateString("zh-CN")}</td>
              <td className={ADMIN_TABLE_CELL_CLASS}><div className={ADMIN_TABLE_ACTIONS_CLASS}>
                {reader.delFlag ? <TextActionButton disabled={busyId === reader.id} onClick={() => setPendingAction({ type: "restore", reader })} variant="primary">恢复</TextActionButton> : <>
                  <TextActionButton onClick={() => setEditing(reader)} variant="primary">编辑</TextActionButton>
                  <TextActionButton disabled={busyId === reader.id} onClick={() => setPendingAction({ type: "reset", reader })} variant="secondary">重置密码</TextActionButton>
                  <TextActionButton onClick={() => { setDeleteReason(""); setDeleting(reader); }} variant="danger">删除</TextActionButton>
                </>}
              </div></td>
            </tr>)}</tbody>
          </table></div>
        )}
      </section>
      {editing ? <EditReaderDialog onClose={() => setEditing(undefined)} onSaved={(updated) => { setReaders((current) => current.map((reader) => reader.id === updated.id ? updated : reader)); setEditing(undefined); toast.success("读者资料已保存。"); }} reader={editing} /> : null}
      {deleting ? <dialog aria-labelledby="reader-delete-title" className="admin-reader-dialog" open>
        <form className="account-form" onSubmit={confirmDelete}>
          <h2 id="reader-delete-title">删除读者账号</h2><p>账号将被软删除，关联数据保留，会话立即失效。</p>
          <label className="form-field"><span>删除原因（选填）</span><textarea className={`${TEXTAREA_CONTROL_CLASS} resize-y`} maxLength={500} onChange={(event) => setDeleteReason(event.target.value)} rows={3} value={deleteReason} /></label>
          <div className="profile-form-actions"><Button disabled={busyId === deleting.id} type="submit" variant="danger">{busyId === deleting.id ? "处理中…" : "确认删除"}</Button><Button variant="neutral" onClick={() => setDeleting(undefined)} type="button">取消</Button></div>
        </form>
      </dialog> : null}
      <ConfirmDialog
        confirmLabel={pendingAction?.type === "reset" ? "重置密码" : "确认恢复"}
        message={pendingAction?.type === "reset" ? `确定将 ${pendingAction.reader.email} 的密码重置为 123456 吗？该读者下次登录时必须修改密码。` : pendingAction ? `确定恢复 ${pendingAction.reader.email} 吗？` : ""}
        onCancel={() => setPendingAction(undefined)}
        onConfirm={() => { if (pendingAction) { const current = pendingAction; setPendingAction(undefined); void (current.type === "reset" ? resetPassword(current.reader) : restore(current.reader)); } }}
        open={Boolean(pendingAction)}
        title={pendingAction?.type === "reset" ? "重置读者密码" : "恢复读者账号"}
      />
    </div>
  );
}
