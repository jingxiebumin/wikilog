"use client";

import { createPortal } from "react-dom";
import { Check, Info, TriangleAlert, X } from "lucide-react";
import { useEffect, useState, useSyncExternalStore } from "react";

export type ToastType = "success" | "primary" | "warning" | "info" | "error";
export type ToastOptions = { duration?: number };
type ToastItem = { id: number; type: ToastType; message: string; duration: number; exiting: boolean };

let nextId = 0;
let items: ToastItem[] = [];
let listeners: Array<() => void> = [];
const timers = new Map<number, ReturnType<typeof setTimeout>>();
const emptyItems: ToastItem[] = [];

function publish() {
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners = [...listeners, listener];
  return () => { listeners = listeners.filter((current) => current !== listener); };
}

const getSnapshot = () => items;
const getServerSnapshot = () => emptyItems;

function dismiss(id: number) {
  const timer = timers.get(id);
  if (timer) clearTimeout(timer);
  const current = items.find((item) => item.id === id);
  if (current && !current.exiting) {
    items = items.map((item) => item.id === id ? { ...item, exiting: true } : item);
    publish();
    timers.set(id, setTimeout(() => dismiss(id), 300));
    return;
  }
  timers.delete(id);
  items = items.filter((item) => item.id !== id);
  publish();
}

function show(type: ToastType, message: string, options: ToastOptions | number = {}) {
  const duration = typeof options === "number" ? options : options.duration ?? 3000;
  const id = ++nextId;
  items = [...items, { id, type, message, duration, exiting: false }];
  publish();
  timers.set(id, setTimeout(() => {
    items = items.map((item) => item.id === id ? { ...item, exiting: true } : item);
    publish();
    timers.set(id, setTimeout(() => dismiss(id), 300));
  }, duration));
  return id;
}

export const toast = {
  show,
  success: (message: string, options?: ToastOptions | number) => show("success", message, options),
  primary: (message: string, options?: ToastOptions | number) => show("primary", message, options),
  warning: (message: string, options?: ToastOptions | number) => show("warning", message, options),
  info: (message: string, options?: ToastOptions | number) => show("info", message, options),
  error: (message: string, options?: ToastOptions | number) => show("error", message, options),
};

const appearance: Record<ToastType, { className: string; Icon: typeof Check }> = {
  success: { className: "bg-[#ECFDF5]/95 border-emerald-300/80 text-[#1B4332]", Icon: Check },
  primary: { className: "bg-teal-50/95 border-teal-300/80 text-teal-800", Icon: Info },
  warning: { className: "bg-amber-50/95 border-amber-300/80 text-amber-800", Icon: TriangleAlert },
  info: { className: "bg-white/92 border-zinc-200/90 text-zinc-700", Icon: Info },
  error: { className: "bg-rose-50/95 border-rose-300/80 text-rose-700", Icon: X },
};

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const toasts = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  return <>
    {children}
    {mounted ? createPortal(
      <div className="fixed top-5 left-1/2 -translate-x-1/2 z-[100] flex flex-col items-center gap-2.5 pointer-events-none" aria-live="polite">
        {toasts.map(({ id, type, message, exiting }) => {
          const { className, Icon } = appearance[type];
          return <div key={id} className={`pointer-events-auto inline-flex max-w-[calc(100vw-2rem)] items-center gap-2.5 px-4 py-2.5 rounded-xl border backdrop-blur-md shadow-md text-sm font-medium transition-all duration-300 ${className} ${exiting ? "-translate-y-2 opacity-0" : "animate-[toast-enter_300ms_ease-out] translate-y-0 opacity-100"}`} role={type === "error" ? "alert" : "status"}>
            <Icon aria-hidden="true" className="h-4 w-4 shrink-0" strokeWidth={2} />
            <span>{message}</span>
            <button aria-label="关闭提示" className="ml-1 inline-flex h-5 w-5 items-center justify-center rounded hover:bg-black/5" onClick={() => dismiss(id)} type="button"><X aria-hidden="true" className="h-3.5 w-3.5" /></button>
          </div>;
        })}
      </div>,
      document.body,
    ) : null}
  </>;
}
