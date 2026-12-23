"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Info,
  Loader2,
  X,
} from "lucide-react";

export type ToastVariant = "success" | "error" | "info" | "warning";

export interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface ToastOptions {
  title: string;
  description?: string;
  variant?: ToastVariant;
  action?: ToastAction;
  durationMs?: number;
}

interface ToastItem {
  id: string;
  title: string;
  description?: string;
  variant: ToastVariant;
  action?: ToastAction;
  durationMs: number;
}

interface ToastContextValue {
  toast: (opts: ToastOptions) => void;
}

const ToastContext = createContext<ToastContextValue | undefined>(undefined);

const MAX_VISIBLE_TOASTS = 5;

const VARIANT_STYLES: Record<
  ToastVariant,
  {
    container: string;
    iconClass: string;
    actionBtn: string;
    Icon: React.ComponentType<{ className?: string }>;
  }
> = {
  success: {
    container: "bg-emerald-50/95 border-emerald-200 text-slate-900",
    iconClass: "text-emerald-700",
    actionBtn:
      "bg-emerald-100 hover:bg-emerald-200 text-emerald-800 border-emerald-300",
    Icon: CheckCircle2,
  },
  error: {
    container: "bg-rose-50/95 border-rose-200 text-slate-900",
    iconClass: "text-rose-600",
    actionBtn:
      "bg-rose-100 hover:bg-rose-200 text-rose-800 border-rose-300",
    Icon: AlertCircle,
  },
  warning: {
    container: "bg-amber-50/95 border-amber-200 text-slate-900",
    iconClass: "text-amber-700",
    actionBtn:
      "bg-amber-100 hover:bg-amber-200 text-amber-800 border-amber-300",
    Icon: AlertTriangle,
  },
  info: {
    container: "bg-white/95 border-slate-200 text-slate-900",
    iconClass: "text-amber-700",
    actionBtn:
      "bg-slate-100 hover:bg-slate-200 text-amber-700 border-slate-300",
    Icon: Info,
  },
};

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [serverWaking, setServerWaking] = useState(false);
  const timersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(
    new Map()
  );

  const dismissToast = useCallback((id: string) => {
    const existingTimer = timersRef.current.get(id);
    if (existingTimer !== undefined) {
      clearTimeout(existingTimer);
      timersRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const toast = useCallback(
    (opts: ToastOptions) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const durationMs = opts.durationMs ?? 4500;
      const newToast: ToastItem = {
        id,
        title: opts.title,
        description: opts.description,
        variant: opts.variant ?? "info",
        action: opts.action,
        durationMs,
      };

      setToasts((prev) => {
        const next = [...prev, newToast];
        if (next.length > MAX_VISIBLE_TOASTS) {
          const evicted = next.slice(0, next.length - MAX_VISIBLE_TOASTS);
          for (const item of evicted) {
            const timer = timersRef.current.get(item.id);
            if (timer !== undefined) {
              clearTimeout(timer);
              timersRef.current.delete(item.id);
            }
          }
          return next.slice(next.length - MAX_VISIBLE_TOASTS);
        }
        return next;
      });

      if (Number.isFinite(durationMs) && durationMs > 0) {
        const timer = setTimeout(() => {
          dismissToast(id);
        }, durationMs);
        timersRef.current.set(id, timer);
      }
    },
    [dismissToast]
  );

  useEffect(() => {
    if (typeof window === "undefined") return;

    const handleServerWaking = (event: Event) => {
      const customEvent = event as CustomEvent<{ waking?: boolean }>;
      setServerWaking(Boolean(customEvent.detail?.waking));
    };

    const handleNotificationReceived = (event: Event) => {
      const customEvent = event as CustomEvent<{
        title?: string;
        body?: string;
        variant?: ToastVariant;
        silentToast?: boolean;
      }>;
      const detail = customEvent.detail;
      if (!detail || detail.silentToast || (!detail.title && !detail.body)) return;
      const title = detail.title || "Notice";
      const body = detail.body || "";
      const lower = `${title} ${body}`.toLowerCase();
      const variant: ToastVariant =
        detail.variant ??
        (lower.includes("fail") || lower.includes("error") || lower.includes("cannot") || lower.includes("conflict")
          ? "error"
          : lower.includes("warning") || lower.includes("please")
          ? "warning"
          : "info");
      toast({
        title,
        description: body || undefined,
        variant,
      });
    };

    window.addEventListener("gkce-server-waking", handleServerWaking);
    window.addEventListener("gkce-notification-received", handleNotificationReceived);
    return () => {
      window.removeEventListener("gkce-server-waking", handleServerWaking);
      window.removeEventListener("gkce-notification-received", handleNotificationReceived);
    };
  }, [toast]);

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      timers.forEach((timer) => clearTimeout(timer));
      timers.clear();
    };
  }, []);

  return (
    <ToastContext.Provider value={{ toast }}>
      {children}

      {/* Render Cold-Start Banner */}
      {serverWaking && (
        <div
          role="status"
          aria-live="polite"
          className="fixed top-20 left-1/2 -translate-x-1/2 z-[65] pointer-events-none print:hidden px-4 w-full max-w-md flex justify-center"
        >
          <div className="pointer-events-auto inline-flex items-center gap-2.5 rounded-full bg-amber-50/95 backdrop-blur-md border border-amber-200 px-4 py-2 text-xs font-medium text-amber-700 shadow-lg shadow-black/40 animate-fade-in">
            <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0 text-amber-700" />
            <span>Waking up exam server (~30s on free tier)...</span>
          </div>
        </div>
      )}

      {/* Fixed Bottom-Right Toast Stack (above AI button, never overlaps top-right header buttons) */}
      {toasts.length > 0 && (
        <div
          aria-label="Notifications"
          className="fixed bottom-20 right-4 z-[70] max-w-sm w-[calc(100vw-2rem)] sm:w-full flex flex-col gap-2.5 pointer-events-none print:hidden"
        >
          {toasts.map((item) => {
            const style = VARIANT_STYLES[item.variant];
            const Icon = style.Icon;
            return (
              <div
                key={item.id}
                role="status"
                aria-live={item.variant === "error" ? "assertive" : "polite"}
                className={`pointer-events-auto flex items-start gap-3 rounded-2xl border backdrop-blur-xl px-4 py-3.5 shadow-2xl shadow-black/45 animate-slide-up ${style.container}`}
              >
                <Icon className={`h-4 w-4 mt-0.5 shrink-0 ${style.iconClass}`} />
                <div className="flex-1 min-w-0">
                  <p className="text-xs font-semibold text-slate-900 leading-snug">
                    {item.title}
                  </p>
                  {item.description && (
                    <p className="text-[11px] text-slate-600 mt-1 leading-relaxed break-words">
                      {item.description}
                    </p>
                  )}
                  {item.action && (
                    <div className="mt-2.5">
                      <button
                        type="button"
                        onClick={() => {
                          item.action?.onClick();
                          dismissToast(item.id);
                        }}
                        className={`inline-flex items-center px-2.5 py-1 rounded-lg border text-[11px] font-semibold transition-colors whitespace-nowrap ${style.actionBtn}`}
                      >
                        {item.action.label}
                      </button>
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => dismissToast(item.id)}
                  aria-label="Dismiss notification"
                  className="shrink-0 rounded-lg p-1 text-slate-600 hover:text-slate-900 hover:bg-white/5 transition-colors"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  const context = useContext(ToastContext);
  if (!context) {
    throw new Error("useToast must be used within a ToastProvider");
  }
  return context;
}
