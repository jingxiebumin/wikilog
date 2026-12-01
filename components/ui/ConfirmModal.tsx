"use client";

import { useEffect, useId, useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { AlertTriangle } from "lucide-react";
import { Button, type ButtonVariant } from "@/components/ui/Button";

export type ConfirmModalProps = {
  title: string;
  message?: ReactNode;
  description?: ReactNode;
  details?: ReactNode;
  confirmLabel: string;
  confirmVariant?: ButtonVariant;
  open: boolean;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
};

export function ConfirmModal({ title, message, description, details, confirmLabel, confirmVariant = "danger", open, busy = false, onConfirm, onCancel }: ConfirmModalProps) {
  const titleId = useId();
  const messageId = useId();
  const mounted = useSyncExternalStore(() => () => undefined, () => true, () => false);
  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busy) onCancel();
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [busy, onCancel, open]);

  if (!mounted || !open) return null;
  const body = description ?? message;
  const confirmButton = confirmVariant === "danger" ? (
    <button className="h-9 px-4 rounded-lg text-sm font-medium bg-rose-600 hover:bg-rose-700 text-white transition-colors cursor-pointer disabled:opacity-50" disabled={busy} onClick={onConfirm} type="button">
      {busy ? "处理中…" : confirmLabel}
    </button>
  ) : (
    <Button disabled={busy} onClick={onConfirm} type="button" variant={confirmVariant}>{busy ? "处理中…" : confirmLabel}</Button>
  );

  return createPortal(
    <div className="fixed inset-0 z-[110] flex items-center justify-center p-4 bg-black/30 transition-opacity" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onCancel(); }}>
      <section className="w-full max-w-[440px] bg-white border border-zinc-200/90 rounded-2xl shadow-xl p-6 text-left" role="alertdialog" aria-labelledby={titleId} aria-describedby={body ? messageId : undefined}>
        <div className="flex items-start gap-3"><AlertTriangle aria-hidden="true" className="w-5 h-5 text-rose-600 shrink-0" /><h2 className="text-base font-semibold text-gray-900" id={titleId}>{title}</h2></div>
        {body ? <div className="mt-2.5 text-sm leading-relaxed text-zinc-600 space-y-2.5" id={messageId}>{body}</div> : null}
        {details ? <div className="mt-3 p-3 rounded-xl bg-rose-50/75 border border-rose-200/80 text-xs text-rose-800 space-y-1">{details}</div> : null}
        <div className="mt-6 flex items-center justify-end gap-3"><Button className="h-9 px-3.5 text-sm" disabled={busy} onClick={onCancel} type="button" variant="neutral">取消</Button>{confirmButton}</div>
      </section>
    </div>,
    document.body,
  );
}
