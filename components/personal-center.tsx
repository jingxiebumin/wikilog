"use client";

import { useCallback, useState, type FormEvent, useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import Image from "next/image";
import { CircleUserRound, RotateCcw, Save } from "lucide-react";
import { EmailForm, PasswordForm } from "@/components/account-forms";
import { Button } from "@/components/ui/Button";
import { GlassCard } from "@/components/ui/GlassCard";
import { RadioGroup } from "@/components/ui/RadioGroup";
import { Tabs } from "@/components/ui/Tabs";
import { AVATAR_UPLOAD_CLASS, FORM_CONTROL_CLASS, FORM_LABEL_CLASS, TEXTAREA_CONTROL_CLASS } from "@/components/ui/FormControls";

type Profile = {
  id: string;
  email: string;
  displayName: string;
  role: "reader" | "admin";
  phone: string | null;
  gender: "male" | "female" | "other" | "undisclosed" | null;
  introduction: string | null;
  createdAt: string | Date;
  avatarKey: string | null;
};

type Tab = "basic" | "email" | "password";
const genderLabels: Record<NonNullable<Profile["gender"]>, string> = {
  male: "男",
  female: "女",
  other: "其他",
  undisclosed: "不愿透露",
};

export function PersonalCenter({ initialProfile, activeTab = "basic", forcePasswordChange = false }: { initialProfile: Profile; activeTab?: Tab; forcePasswordChange?: boolean }) {
  const router = useRouter();
  const [profile, setProfile] = useState(initialProfile);
  const [tab, setTab] = useState<Tab>(activeTab);
  const [displayName, setDisplayName] = useState(initialProfile.displayName);
  const [phone, setPhone] = useState(initialProfile.phone ?? "");
  const [gender, setGender] = useState(initialProfile.gender ?? "");
  const [introduction, setIntroduction] = useState(initialProfile.introduction ?? "");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [avatarOpen, setAvatarOpen] = useState(false);
  const [avatarFile, setAvatarFile] = useState<File>();
  const [avatarPreview, setAvatarPreview] = useState("");
  const [avatarError, setAvatarError] = useState("");
  const [avatarBusy, setAvatarBusy] = useState(false);

  // 对话框焦点管理
  const avatarDialogRef = useRef<HTMLDialogElement>(null);
  const avatarButtonRef = useRef<HTMLButtonElement>(null);

  async function saveBasics(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitting(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/auth/profile", {
        method: "PATCH",
        headers: { Accept: "application/json", "Content-Type": "application/json" },
        body: JSON.stringify({ displayName, phone, gender, introduction }),
      });
      const result = await response.json().catch(() => ({})) as { error?: string; profile?: Profile };
      if (!response.ok || !result.profile) throw new Error(result.error ?? "资料保存失败，请稍后重试。");
      setProfile(result.profile);
      setDisplayName(result.profile.displayName);
      setPhone(result.profile.phone ?? "");
      setGender(result.profile.gender ?? "");
      setIntroduction(result.profile.introduction ?? "");
      setNotice("基本信息已保存。");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "资料保存失败，请稍后重试。");
    } finally {
      setSubmitting(false);
    }
  }

  function resetBasics() {
    setDisplayName(profile.displayName);
    setPhone(profile.phone ?? "");
    setGender(profile.gender ?? "");
    setIntroduction(profile.introduction ?? "");
    setError("");
    setNotice("");
  }

  const closeAvatarDialog = useCallback(() => {
    if (avatarPreview) URL.revokeObjectURL(avatarPreview);
    setAvatarPreview("");
    setAvatarFile(undefined);
    setAvatarError("");
    setAvatarOpen(false);
    // 焦点回到打开按钮
    setTimeout(() => {
      avatarButtonRef.current?.focus();
    }, 0);
  }, [avatarPreview]);

  // 对话框打开时的焦点管理
  useEffect(() => {
    if (avatarOpen && avatarDialogRef.current) {
      // 移动焦点到对话框的第一个可交互元素（文件输入）
      const firstInput = avatarDialogRef.current.querySelector("input[type='file']") as HTMLInputElement;
      firstInput?.focus();
    }
  }, [avatarOpen]);

  // 对话框键盘交互 (Escape)
  useEffect(() => {
    if (!avatarOpen) return;

    const handleDialogKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        closeAvatarDialog();
      }
    };

    const dialog = avatarDialogRef.current;
    if (dialog) {
      dialog.addEventListener("keydown", handleDialogKeyDown);
      return () => dialog.removeEventListener("keydown", handleDialogKeyDown);
    }
  }, [avatarOpen, closeAvatarDialog]);

  async function uploadAvatar(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!avatarFile) return;
    setAvatarBusy(true);
    setAvatarError("");
    try {
      const form = new FormData();
      form.set("avatar", avatarFile);
      const response = await fetch("/api/auth/avatar", { method: "POST", body: form });
      const result = await response.json().catch(() => ({})) as { error?: string; avatarKey?: string };
      if (!response.ok || !result.avatarKey) throw new Error(result.error ?? "头像上传失败。");
      setProfile((current) => ({ ...current, avatarKey: result.avatarKey ?? null }));
      closeAvatarDialog();
      router.refresh();
    } catch (caught) {
      setAvatarError(caught instanceof Error ? caught.message : "头像上传失败，请稍后重试。");
    } finally {
      setAvatarBusy(false);
    }
  }

  return (
    <section className="personal-center-shell">
      <GlassCard className="p-8" variant="admin">
        <div className="personal-center">
          <aside className="personal-profile-summary">
            <div className="personal-profile-summary-content flex flex-col items-start gap-3">
              <button
                ref={avatarButtonRef}
                aria-label="更换头像"
                className="personal-avatar group relative !w-16 !h-16 !rounded-full aspect-square shrink-0 overflow-hidden flex items-center justify-center bg-emerald-900/10 border border-[#1B4332]/15 cursor-pointer select-none"
                onClick={() => setAvatarOpen(true)}
                title="点击更换头像"
                type="button"
              >
                {profile.avatarKey ? (
                  <Image
                    alt="个人头像"
                    className="w-full h-full object-cover !rounded-full"
                    height={104}
                    src="/api/auth/avatar"
                    unoptimized
                    width={104}
                  />
                ) : (
                  <CircleUserRound aria-hidden="true" className="w-8 h-8 text-[#1B4332] shrink-0" strokeWidth={1.2} />
                )}
                <span aria-hidden="true" className="absolute inset-0 bg-[#1B4332]/65 text-white text-[11px] font-medium flex items-center justify-center opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 transition-opacity">更换</span>
              </button>
              <h2>{profile.displayName || "未设置昵称"}</h2>
              <dl className="w-full">
                <div><dt>邮箱</dt><dd>{profile.email}</dd></div>
                <div><dt>手机号</dt><dd>{profile.phone || "-"}</dd></div>
                <div><dt>性别</dt><dd>{profile.gender ? genderLabels[profile.gender] : "-"}</dd></div>
                <div><dt>个人介绍</dt><dd className="personal-introduction">{profile.introduction || "-"}</dd></div>
                <div><dt>角色</dt><dd>{profile.role === "admin" ? "管理员" : "读者"}</dd></div>
                <div><dt>创建日期</dt><dd>{new Date(profile.createdAt).toLocaleDateString("zh-CN")}</dd></div>
              </dl>
            </div>
          </aside>
          <div className="personal-profile-editor">
        {!forcePasswordChange ? <Tabs
          ariaLabel="个人中心设置"
          items={[{ value: "basic", label: "基础信息" }, { value: "email", label: "修改邮箱" }, { value: "password", label: "修改密码" }]}
          onValueChange={(value) => setTab(value as Tab)}
          value={tab}
        /> : null}
        {tab === "basic" ? (
          <form className="account-form personal-profile-form" onSubmit={saveBasics}>
            {error ? <p className="form-error" role="alert">{error}</p> : null}
            {notice ? <p className="account-notice" role="status">{notice}</p> : null}
            <label className="form-field" htmlFor="profile-display-name"><span className={FORM_LABEL_CLASS}>昵称</span><input className={FORM_CONTROL_CLASS} id="profile-display-name" maxLength={80} onChange={(event) => setDisplayName(event.target.value)} required value={displayName} /></label>
            <label className="form-field" htmlFor="profile-phone"><span className={FORM_LABEL_CLASS}>手机号</span><input className={FORM_CONTROL_CLASS} autoComplete="tel" id="profile-phone" onChange={(event) => setPhone(event.target.value)} placeholder="中国大陆 11 位号码或 + 国家区号" value={phone} /></label>
            <fieldset className="profile-gender-field"><legend className={FORM_LABEL_CLASS}>性别</legend><RadioGroup name="gender" onValueChange={setGender} options={[{ value: "male", label: "男" }, { value: "female", label: "女" }, { value: "other", label: "其他" }, { value: "undisclosed", label: "不愿透露" }]} value={gender} /></fieldset>
            <label className="form-field" htmlFor="profile-introduction"><span className={FORM_LABEL_CLASS}>个人介绍</span><textarea className={`${TEXTAREA_CONTROL_CLASS} min-h-[110px] resize-y`} id="profile-introduction" maxLength={500} onChange={(event) => setIntroduction(event.target.value)} rows={5} value={introduction} /></label>
            <div className="profile-form-actions flex items-center gap-3 pt-2"><Button disabled={submitting} icon={<Save className="w-3.5 h-3.5 shrink-0" />} type="submit">{submitting ? "保存中…" : "保存"}</Button><Button icon={<RotateCcw className="w-3.5 h-3.5 shrink-0" />} disabled={submitting} onClick={resetBasics} type="button" variant="neutral">重置</Button></div>
          </form>
        ) : tab === "email" ? <EmailForm currentEmail={profile.email} /> : <PasswordForm requireDisplayName={forcePasswordChange && !profile.displayName} />}
          </div>
        </div>
      </GlassCard>
      {avatarOpen ? (
        <dialog
          ref={avatarDialogRef}
          aria-labelledby="avatar-dialog-title"
          className="admin-reader-dialog avatar-dialog"
          open
        >
          <form className="account-form" onSubmit={uploadAvatar}>
            <h2 id="avatar-dialog-title">上传头像</h2>
            {avatarError ? (
              <p className="form-error" role="alert">
                ⚠️ {avatarError}
              </p>
            ) : null}
            <div className="avatar-preview">
              {avatarPreview ? (
                <Image
                  alt="头像预览"
                  height={132}
                  src={avatarPreview}
                  unoptimized
                  width={132}
                />
              ) : (
                <CircleUserRound aria-hidden="true" size={58} />
              )}
            </div>
            <label className="form-field">
              <span className={FORM_LABEL_CLASS}>JPEG、PNG 或 WebP，最大 5 MB</span>
              <input
                accept="image/jpeg,image/png,image/webp"
                className={`${FORM_CONTROL_CLASS} ${AVATAR_UPLOAD_CLASS}`}
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (avatarPreview) URL.revokeObjectURL(avatarPreview);
                  setAvatarPreview("");
                  setAvatarFile(undefined);
                  if (!file) return;
                  if (
                    file.size > 5 * 1024 * 1024 ||
                    !["image/jpeg", "image/png", "image/webp"].includes(
                      file.type
                    )
                  ) {
                    setAvatarError(
                      "请选择 5 MB 以内的 JPEG、PNG 或 WebP 图片。"
                    );
                    return;
                  }
                  setAvatarError("");
                  setAvatarFile(file);
                  setAvatarPreview(URL.createObjectURL(file));
                }}
                type="file"
              />
            </label>
            <div className="profile-form-actions">
              <Button disabled={!avatarFile || avatarBusy} type="submit">
                {avatarBusy ? "上传中…" : "确认并上传"}
              </Button>
              <Button
                disabled={avatarBusy}
                onClick={closeAvatarDialog}
                type="button"
                variant="neutral">
                取消
              </Button>
            </div>
          </form>
        </dialog>
      ) : null}
    </section>
  );
}
