"use client";

import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/Button";
import { Tabs } from "@/components/ui/Tabs";
import { FORM_CONTROL_CLASS, FORM_LABEL_CLASS } from "@/components/ui/FormControls";
import { TextActionButton } from "@/components/ui/TextActionButton";
import { ADMIN_TABLE_ACTIONS_CLASS, ADMIN_TABLE_CELL_CLASS, ADMIN_TABLE_CLASS, ADMIN_TABLE_CONTAINER_CLASS, ADMIN_TABLE_HEAD_CLASS, ADMIN_TABLE_HEADER_CELL_CLASS, ADMIN_TABLE_ROW_CLASS } from "@/components/ui/AdminDataTable";
import { toast } from "@/components/toast";
import { ConfirmModal } from "@/components/ui/ConfirmModal";

type TaxonomyType = "category" | "tag";
type TaxonomyItem = { id: string; slug: string; name: string };
type Taxonomy = { categories: TaxonomyItem[]; tags: TaxonomyItem[] };

async function requestJson(url: string, method: string, body?: Record<string, string>) {
  const response = await fetch(url, {
    method,
    headers: { Accept: "application/json", ...(body ? { "Content-Type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const payload = await response.json().catch(() => ({})) as { error?: string };
  if (!response.ok) throw new Error(payload.error ?? "请求无法完成，请稍后重试。");
}

export function AdminSettingsManager({ initialTaxonomy }: { initialTaxonomy: Taxonomy }) {
  const [taxonomy, setTaxonomy] = useState(initialTaxonomy);
  const [selectedType, setSelectedType] = useState<TaxonomyType>("category");
  const [editing, setEditing] = useState<TaxonomyItem>();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [busy, setBusy] = useState(false);
  const [pendingRemoval, setPendingRemoval] = useState<TaxonomyItem>();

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

  return (
    <div className="admin-settings-manager">
      <Tabs
        ariaLabel="系统设置类型"
        items={[{ value: "category", label: "文章分类" }, { value: "tag", label: "文章标签" }]}
        onValueChange={(value) => setSelectedType(value as TaxonomyType)}
        value={selectedType}
      />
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
    </div>
  );
}
