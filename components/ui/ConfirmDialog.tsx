"use client";

import { Button, type ButtonVariant } from "@/components/ui/Button";

type ConfirmDialogProps = {
  title: string;
  message: string;
  confirmLabel: string;
  confirmVariant?: ButtonVariant;
  open: boolean;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
};

export function ConfirmDialog({
  title,
  message,
  confirmLabel,
  confirmVariant = "danger",
  open,
  busy = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  if (!open) return null;

  return (
    <dialog
      aria-labelledby="confirm-dialog-title"
      aria-modal="true"
      className="confirm-dialog !bg-white/95 !backdrop-blur-xl !border !border-zinc-200/80 !rounded-2xl !shadow-xl !p-6"
      open
    >
      <div className="space-y-5">
        <div className="space-y-1.5">
          <h2 className="!mb-0 text-lg font-semibold text-zinc-900" id="confirm-dialog-title">{title}</h2>
          <p className="text-sm leading-6 text-zinc-600">{message}</p>
        </div>
        <div className="flex justify-end gap-2">
          <Button disabled={busy} onClick={onCancel} type="button" variant="neutral">取消</Button>
          <Button disabled={busy} onClick={onConfirm} type="button" variant={confirmVariant}>{busy ? "处理中…" : confirmLabel}</Button>
        </div>
      </div>
    </dialog>
  );
}
