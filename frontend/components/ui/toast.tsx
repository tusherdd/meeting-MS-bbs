"use client";

import clsx from "clsx";
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import { useT } from "@/providers/locale-provider";
import { RequestIdLine } from "./request-id-line";

type ToastTone = "success" | "error" | "info";

interface ToastItem {
  id: number;
  tone: ToastTone;
  message: string;
  /** v1.24: only present for a SUPER_ADMIN (the backend sends it to nobody else). */
  requestId?: string;
}

interface ToastApi {
  show: (message: string, tone?: ToastTone, requestId?: string) => void;
}

const ToastContext = createContext<ToastApi | null>(null);

const TOAST_MS = 5000;

const tones: Record<ToastTone, string> = {
  success: "border-brand-200 bg-white text-brand-900 before:bg-brand-600",
  error: "border-red-200 bg-white text-red-800 before:bg-red-600",
  info: "border-slate-200 bg-white text-slate-800 before:bg-slate-500",
};

export function ToastProvider({ children }: { children: ReactNode }) {
  const t = useT();
  const [items, setItems] = useState<ToastItem[]>([]);

  const dismiss = useCallback((id: number) => {
    setItems((list) => list.filter((i) => i.id !== id));
  }, []);

  const show = useCallback(
    (message: string, tone: ToastTone = "success", requestId?: string) => {
      const id = Date.now() + Math.random();
      setItems((list) => [...list.slice(-3), { id, tone, message, requestId }]);
      setTimeout(() => dismiss(id), TOAST_MS);
    },
    [dismiss],
  );

  const value = useMemo(() => ({ show }), [show]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div
        aria-live="polite"
        className="pointer-events-none fixed inset-x-0 bottom-4 z-50 flex flex-col items-center gap-2 px-4 sm:items-end sm:px-6"
      >
        {items.map((item) => (
          <div
            key={item.id}
            role={item.tone === "error" ? "alert" : "status"}
            className={clsx(
              "pointer-events-auto relative flex w-full max-w-sm items-start gap-3 overflow-hidden rounded-lg border py-3 pr-3 pl-5 text-sm shadow-md",
              "before:absolute before:inset-y-0 before:left-0 before:w-1.5",
              tones[item.tone],
            )}
          >
            <div className="flex-1">
              <p>{item.message}</p>
              <RequestIdLine requestId={item.requestId} />
            </div>
            <button
              type="button"
              onClick={() => dismiss(item.id)}
              className="shrink-0 rounded px-1.5 text-xs font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900"
            >
              {t.common.close}
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastApi {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error("useToast must be used inside <ToastProvider>");
  return ctx;
}
