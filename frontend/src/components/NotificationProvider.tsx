"use client";

import React, { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { registerServiceWorker, subscribeToPush } from "@/lib/notifications";
import { api, getApiBaseUrl, tokenStorage } from "@/lib/api";
import { ArrowRight, BellRing, X } from "lucide-react";

const PROMPT_DISMISSED_KEY = "gkce_notif_prompt_dismissed";

export default function NotificationProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const [showPrompt, setShowPrompt] = useState(false);
  const [toast, setToast] = useState<{
    id?: number;
    title: string;
    body: string;
    url?: string;
    extraUnread?: number;
  } | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const triggerForegroundAlert = (payload: {
    id?: number;
    title: string;
    body: string;
    url?: string;
    extraUnread?: number;
    vibrate?: number[];
  }) => {
    if ("vibrate" in navigator) {
      try {
        navigator.vibrate(payload.vibrate || [300, 100, 300, 100, 300]);
      } catch {
        // Ignore vibration error on unsupported hardware
      }
    }
    setToast({
      id: payload.id,
      title: payload.title,
      body: payload.body,
      url: payload.url,
      extraUnread: payload.extraUnread,
    });
    if (toastTimerRef.current) {
      clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = setTimeout(() => setToast(null), 10000);
  };

  useEffect(() => {
    let cancelled = false;
    let eventSource: EventSource | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let swMessageHandler: ((event: MessageEvent) => void) | null = null;
    let retryDelayMs = 2000;

    const setupPush = async () => {
      const registration = await registerServiceWorker();
      if (cancelled || !registration) return;
      if ("Notification" in window) {
        const dismissed =
          typeof window !== "undefined" &&
          sessionStorage.getItem(PROMPT_DISMISSED_KEY) === "1";
        if (Notification.permission === "default" && !dismissed) {
          setShowPrompt(true);
        } else if (Notification.permission === "granted") {
          await subscribeToPush(registration);
        }
      }
    };

    const loadUnreadOnMount = async () => {
      const token = tokenStorage.get();
      if (!token) return;
      try {
        const data = await api.notifications.list({ limit: 5, unreadOnly: true });
        if (cancelled) return;
        if (data.items.length > 0) {
          const newest = data.items[0];
          const extraUnread = Math.max(0, (data.unread_count || data.items.length) - 1);
          triggerForegroundAlert({
            id: newest.id,
            title: newest.title,
            body: newest.body,
            url: newest.url || "/invigilator/dashboard",
            extraUnread,
          });
          window.dispatchEvent(
            new CustomEvent("gkce-notification-received", { detail: { ...newest, silentToast: true } })
          );
        }
      } catch {
        // Ignore transient errors on initial unread check
      }
    };

    const connectSse = async () => {
      if (cancelled) return;
      const token = tokenStorage.get();
      if (!token) return;

      try {
        const { ticket } = await api.notifications.createSseTicket();
        if (cancelled) return;
        const sseUrl = `${getApiBaseUrl()}/notifications/stream?ticket=${encodeURIComponent(ticket)}`;
        eventSource = new EventSource(sseUrl);

        eventSource.onopen = () => {
          retryDelayMs = 2000;
        };

        eventSource.onmessage = (event) => {
          if (event.data) {
            try {
              const payload = JSON.parse(event.data);
              triggerForegroundAlert(payload);
              window.dispatchEvent(
                new CustomEvent("gkce-notification-received", { detail: { ...payload, silentToast: true } })
              );
            } catch (e) {
              console.error("Failed to parse SSE payload", e);
            }
          }
        };

        // Single-use tickets cannot be reused on EventSource auto-reconnect.
        // Close and re-issue a fresh ticket with backoff.
        eventSource.onerror = () => {
          if (eventSource) {
            eventSource.close();
            eventSource = null;
          }
          if (!cancelled && tokenStorage.get()) {
            const delay = retryDelayMs;
            retryDelayMs = Math.min(retryDelayMs * 2, 30000);
            reconnectTimer = setTimeout(() => {
              void connectSse();
            }, delay);
          }
        };
      } catch (e) {
        if (!cancelled && tokenStorage.get()) {
          console.warn("Could not establish EventSource connection:", e);
          const delay = retryDelayMs;
          retryDelayMs = Math.min(retryDelayMs * 2, 30000);
          reconnectTimer = setTimeout(() => {
            void connectSse();
          }, delay);
        }
      }
    };

    const setupSse = async () => {
      const token = tokenStorage.get();
      if (!token) return;

      if ("serviceWorker" in navigator) {
        swMessageHandler = (event: MessageEvent) => {
          if (event.data && event.data.type === "PUSH_RECEIVED") {
            triggerForegroundAlert(event.data.payload);
            window.dispatchEvent(
              new CustomEvent("gkce-notification-received", {
                detail: { ...event.data.payload, silentToast: true },
              })
            );
          }
        };
        navigator.serviceWorker.addEventListener("message", swMessageHandler);
      }

      await connectSse();
    };

    void Promise.allSettled([setupPush(), loadUnreadOnMount(), setupSse()]);

    return () => {
      cancelled = true;
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
      }
      if (eventSource) {
        eventSource.close();
      }
      if (swMessageHandler && "serviceWorker" in navigator) {
        navigator.serviceWorker.removeEventListener("message", swMessageHandler);
      }
      if (toastTimerRef.current) {
        clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const handleAllow = async () => {
    setShowPrompt(false);
    if (typeof window === "undefined" || !("Notification" in window)) return;
    try {
      const permission = await Notification.requestPermission();
      if (permission === "granted" && "serviceWorker" in navigator) {
        const reg = await navigator.serviceWorker.ready;
        await subscribeToPush(reg);
      }
    } catch (err) {
      console.warn("Notification permission request failed:", err);
    }
  };

  const handleDismissPrompt = () => {
    setShowPrompt(false);
    if (typeof window !== "undefined") {
      sessionStorage.setItem(PROMPT_DISMISSED_KEY, "1");
    }
  };

  return (
    <>
      {children}

      {/* Banner for requesting browser push permissions */}
      {showPrompt && (
        <div className="fixed bottom-4 left-4 right-4 sm:right-auto sm:left-6 sm:max-w-sm bg-white/95 backdrop-blur-md text-slate-900 px-4 py-3 rounded-2xl shadow-2xl flex items-center gap-3 z-40 border border-slate-200 print:hidden">
          <div className="h-9 w-9 bg-slate-100 border border-slate-300 rounded-full flex items-center justify-center shrink-0">
            <BellRing className="h-4 w-4 text-amber-700" />
          </div>
          <div className="flex-1 min-w-0">
            <h4 className="text-xs font-bold text-slate-900">Enable Exam Duty Alerts</h4>
            <p className="text-[11px] text-slate-600 mt-0.5 leading-snug">
              Get notified instantly when invigilation duty is assigned.
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              onClick={handleAllow}
              className="apple-btn-primary px-2.5 py-1.5 text-[11px] font-bold transition whitespace-nowrap"
            >
              Allow
            </button>
            <button
              onClick={handleDismissPrompt}
              className="px-2 py-1.5 text-[11px] text-slate-600 hover:text-slate-900 transition whitespace-nowrap"
            >
              Later
            </button>
            <button
              type="button"
              onClick={handleDismissPrompt}
              aria-label="Dismiss notification prompt"
              className="p-1 rounded-lg text-slate-600 hover:text-slate-900 hover:bg-slate-100 transition shrink-0"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Foreground Toast Notification */}
      {toast && (
        <div
          role="status"
          aria-live="assertive"
          className="fixed top-20 left-4 right-4 sm:top-20 sm:left-auto sm:right-6 bg-white border border-amber-300 shadow-2xl rounded-2xl p-4 z-50 w-auto sm:w-full sm:max-w-sm animate-in slide-in-from-right-8 print:hidden"
        >
          <div className="flex justify-between items-start gap-4">
            <div className="flex items-start gap-3 min-w-0 flex-1">
              <div className="mt-0.5 h-8 w-8 bg-amber-50 border border-amber-200 rounded-xl flex items-center justify-center shrink-0 text-amber-700">
                <BellRing className="h-4 w-4" />
              </div>
              <div className="min-w-0 flex-1">
                <h4 className="font-bold text-slate-900 text-sm">{toast.title}</h4>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed break-words">
                  {toast.body}
                </p>
                <div className="mt-2.5 flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const targetUrl =
                        toast.url && /^\/(?!\/|\\)/.test(toast.url)
                          ? toast.url
                          : "/invigilator/dashboard";
                      setToast(null);
                      router.push(targetUrl);
                    }}
                    className="inline-flex items-center gap-1 text-[11px] font-bold text-amber-700 hover:text-amber-900 transition"
                  >
                    <span>View Duty</span>
                    <ArrowRight className="h-3 w-3" />
                  </button>
                  {toast.extraUnread && toast.extraUnread > 0 ? (
                    <span className="text-[10px] font-semibold text-slate-500">
                      +{toast.extraUnread} more in bell
                    </span>
                  ) : null}
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setToast(null)}
              aria-label="Close notification"
              className="text-slate-600 hover:text-slate-900 p-1 rounded-lg hover:bg-slate-100 transition shrink-0"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}
    </>
  );
}
