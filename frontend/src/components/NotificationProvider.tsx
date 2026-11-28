"use client";

import React, { useEffect, useRef, useState } from "react";
import { registerServiceWorker, subscribeToPush, API_BASE } from "@/lib/notifications";
import { BellRing, X } from "lucide-react";

const PROMPT_DISMISSED_KEY = "gkce_notif_prompt_dismissed";

export default function NotificationProvider({ children }: { children: React.ReactNode }) {
  const [showPrompt, setShowPrompt] = useState(false);
  const [toast, setToast] = useState<{ title: string; body: string } | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const triggerForegroundAlert = (payload: { title: string; body: string; vibrate?: number[] }) => {
    // Vibrate device natively if on mobile and permission allowed
    if ("vibrate" in navigator) {
      try {
        navigator.vibrate(payload.vibrate || [300, 100, 300, 100, 300]);
      } catch {
        // Ignore vibration error on unsupported hardware
      }
    }
    setToast({ title: payload.title, body: payload.body });
    if (toastTimerRef.current) {
      clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = setTimeout(() => setToast(null), 8000);
  };

  useEffect(() => {
    let eventSource: EventSource | null = null;
    let swMessageHandler: ((event: MessageEvent) => void) | null = null;

    const init = async () => {
      // 1. Check Service Worker for background Web Push
      const registration = await registerServiceWorker();
      if (registration) {
        // 2. Check Push Permission (mobile lock screen & system status bar)
        if ("Notification" in window) {
          const dismissed = typeof window !== "undefined" && sessionStorage.getItem(PROMPT_DISMISSED_KEY) === "1";
          if (Notification.permission === "default" && !dismissed) {
            setShowPrompt(true);
          } else if (Notification.permission === "granted") {
            await subscribeToPush(registration);
          }
        }
      }

      // 3. Connect real-time SSE stream for instant foreground mobile alerts
      // Security Note (M6): Browser EventSource does not support custom Authorization headers natively,
      // so the token is passed via query string. Prefer migrating to HttpOnly cookies (sent automatically
      // by EventSource with { withCredentials: true }) or exchanging the JWT for a short-lived
      // SSE-specific ticket so long-lived bearer tokens are not exposed in URLs/access logs.
      const token = localStorage.getItem("gkce_exam_cell_auth_token");
      if (token) {
        try {
          const sseUrl = `${API_BASE}/notifications/stream?token=${encodeURIComponent(token)}`;
          eventSource = new EventSource(sseUrl);
          eventSource.onmessage = (event) => {
            if (event.data) {
              try {
                const payload = JSON.parse(event.data);
                triggerForegroundAlert(payload);
                window.dispatchEvent(new CustomEvent("gkce-notification-received", { detail: payload }));
              } catch (e) {
                console.error("Failed to parse SSE payload", e);
              }
            }
          };
        } catch (e) {
          console.warn("Could not establish EventSource connection:", e);
        }

        // Also listen to Service Worker push events
        if ("serviceWorker" in navigator) {
          swMessageHandler = (event: MessageEvent) => {
            if (event.data && event.data.type === "PUSH_RECEIVED") {
              triggerForegroundAlert(event.data.payload);
              window.dispatchEvent(new CustomEvent("gkce-notification-received", { detail: event.data.payload }));
            }
          };
          navigator.serviceWorker.addEventListener("message", swMessageHandler);
        }
      }
    };

    init();

    return () => {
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
    const permission = await Notification.requestPermission();
    if (permission === "granted") {
      const reg = await navigator.serviceWorker.ready;
      await subscribeToPush(reg);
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
      
      {/* Banner for requesting permissions (z-40 below modals at z-50, bottom-left to avoid right-side FAB) */}
      {showPrompt && (
        <div className="fixed bottom-4 left-4 right-4 sm:right-auto sm:left-6 sm:max-w-sm bg-[#1A1D24]/95 backdrop-blur-md text-[#F3F4F6] px-4 py-3 rounded-2xl shadow-2xl flex items-center gap-3 z-40 border border-[#2E333D] print:hidden">
          <div className="h-9 w-9 bg-[#232730] border border-[#3F4756] rounded-full flex items-center justify-center shrink-0">
            <BellRing className="h-4 w-4 text-[#D4B483]" />
          </div>
          <div className="flex-1 min-w-0">
            <h4 className="text-xs font-bold text-[#F3F4F6]">Enable Exam Alerts</h4>
            <p className="text-[11px] text-[#9CA3AF] mt-0.5 leading-snug">Get notified when seating is allocated.</p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button onClick={handleAllow} className="apple-btn-primary px-2.5 py-1.5 text-[11px] font-bold transition">
              Allow
            </button>
            <button onClick={handleDismissPrompt} className="px-2 py-1.5 text-[11px] text-[#9CA3AF] hover:text-[#F3F4F6] transition">
              Later
            </button>
            <button
              type="button"
              onClick={handleDismissPrompt}
              aria-label="Dismiss notification prompt"
              className="p-1 rounded-lg text-[#9CA3AF] hover:text-[#F3F4F6] hover:bg-[#232730] transition"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Foreground Toast Notification */}
      {toast && (
        <div className="fixed top-20 left-4 right-4 sm:top-20 sm:left-auto sm:right-6 bg-[#1A1D24] border border-[#2E333D] shadow-2xl rounded-2xl p-4 z-40 w-auto sm:w-full sm:max-w-sm animate-in slide-in-from-right-8 print:hidden">
          <div className="flex justify-between items-start gap-4">
            <div className="flex items-start gap-3">
              <div className="mt-0.5 h-8 w-8 bg-[#232730] border border-[#3F4756] rounded-xl flex items-center justify-center shrink-0 text-[#D4B483]">
                <BellRing className="h-4 w-4" />
              </div>
              <div>
                <h4 className="font-bold text-[#F3F4F6] text-sm">{toast.title}</h4>
                <p className="text-xs text-[#9CA3AF] mt-1 leading-relaxed">{toast.body}</p>
              </div>
            </div>
            <button onClick={() => setToast(null)} className="text-[#9CA3AF] hover:text-[#F3F4F6] p-1 rounded-lg hover:bg-[#232730] transition">
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}
    </>
  );
}
