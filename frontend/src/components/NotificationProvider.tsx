"use client";

import React, { useEffect, useState } from "react";
import { registerServiceWorker, subscribeToPush, API_BASE } from "@/lib/notifications";
import { BellRing, X } from "lucide-react";

export default function NotificationProvider({ children }: { children: React.ReactNode }) {
  const [showPrompt, setShowPrompt] = useState(false);
  const [toast, setToast] = useState<{ title: string; body: string } | null>(null);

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
    setTimeout(() => setToast(null), 8000);
  };

  useEffect(() => {
    let eventSource: EventSource | null = null;

    const init = async () => {
      // 1. Check Service Worker for background Web Push
      const registration = await registerServiceWorker();
      if (registration) {
        // 2. Check Push Permission (mobile lock screen & system status bar)
        if ("Notification" in window) {
          if (Notification.permission === "default") {
            setShowPrompt(true);
          } else if (Notification.permission === "granted") {
            await subscribeToPush(registration);
          }
        }
      }

      // 3. Connect real-time SSE stream for instant foreground mobile alerts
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
          navigator.serviceWorker.addEventListener("message", (event) => {
            if (event.data && event.data.type === "PUSH_RECEIVED") {
              triggerForegroundAlert(event.data.payload);
              window.dispatchEvent(new CustomEvent("gkce-notification-received", { detail: event.data.payload }));
            }
          });
        }
      }
    };

    init();

    return () => {
      if (eventSource) {
        eventSource.close();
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

  return (
    <>
      {children}
      
      {/* Banner for requesting permissions */}
      {showPrompt && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 bg-[#1A1D24] text-[#F3F4F6] px-5 py-4 rounded-2xl shadow-2xl flex items-center gap-4 z-50 w-11/12 max-w-md border border-[#2E333D]">
          <div className="h-10 w-10 bg-[#232730] border border-[#3F4756] rounded-full flex items-center justify-center shrink-0">
            <BellRing className="h-5 w-5 text-[#D4B483]" />
          </div>
          <div className="flex-1">
            <h4 className="text-sm font-bold text-[#F3F4F6]">Enable Exam Alerts</h4>
            <p className="text-xs text-[#9CA3AF] mt-0.5">Get notified instantly when seating is allocated.</p>
          </div>
          <div className="flex flex-col gap-2 shrink-0">
            <button onClick={handleAllow} className="apple-btn-primary px-3 py-1.5 text-xs font-bold transition">
              Allow
            </button>
            <button onClick={() => setShowPrompt(false)} className="text-xs text-[#9CA3AF] hover:text-[#F3F4F6] transition">
              Later
            </button>
          </div>
        </div>
      )}

      {/* Foreground Toast Notification */}
      {toast && (
        <div className="fixed top-4 left-4 right-4 sm:top-6 sm:left-auto sm:right-6 bg-[#1A1D24] border border-[#2E333D] shadow-2xl rounded-2xl p-4 z-50 w-auto sm:w-full sm:max-w-sm animate-in slide-in-from-right-8">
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
