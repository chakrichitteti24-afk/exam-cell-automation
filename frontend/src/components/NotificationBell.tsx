"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Bell, CheckCheck, Clock } from "lucide-react";
import { api, ApiNotificationItem, isAbortError, tokenStorage } from "@/lib/api";

function formatRelativeTime(iso?: string | null): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const diffSec = Math.max(0, Math.floor((Date.now() - date.getTime()) / 1000));
  if (diffSec < 60) return "Just now";
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return date.toLocaleDateString();
}

export function NotificationBell() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<ApiNotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const panelRef = useRef<HTMLDivElement | null>(null);

  const fetchNotifications = useCallback(async (showSpinner = false) => {
    if (!tokenStorage.get()) return;
    try {
      if (showSpinner) setLoading(true);
      const data = await api.notifications.list({ limit: 25 });
      setItems(data.items);
      setUnreadCount(data.unread_count);
    } catch (err) {
      if (!isAbortError(err)) {
        // Silently ignore transient network issues on badge refresh
      }
    } finally {
      if (showSpinner) setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    const loadInitial = async () => {
      if (!tokenStorage.get()) return;
      try {
        const data = await api.notifications.list({ limit: 25 });
        if (!cancelled) {
          setItems(data.items);
          setUnreadCount(data.unread_count);
        }
      } catch {
        // Silently ignore transient network issues on badge refresh
      }
    };
    void loadInitial();

    const handleRealtime = () => {
      void fetchNotifications(false);
    };
    window.addEventListener("gkce-notification-received", handleRealtime);
    const interval = setInterval(() => {
      void fetchNotifications(false);
    }, 30000);

    return () => {
      cancelled = true;
      window.removeEventListener("gkce-notification-received", handleRealtime);
      clearInterval(interval);
    };
  }, [fetchNotifications]);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      if (panelRef.current && !panelRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, [open]);

  const handleToggle = () => {
    const next = !open;
    setOpen(next);
    if (next) {
      void fetchNotifications();
    }
  };

  const handleMarkAllRead = async () => {
    try {
      await api.notifications.markAllRead();
      setItems((prev) => prev.map((it) => ({ ...it, is_read: true })));
      setUnreadCount(0);
      window.dispatchEvent(new CustomEvent("gkce-notifications-updated"));
    } catch {
      // ignore
    }
  };

  const handleClickItem = async (item: ApiNotificationItem) => {
    if (!item.is_read) {
      try {
        await api.notifications.markRead(item.id);
        setItems((prev) =>
          prev.map((it) => (it.id === item.id ? { ...it, is_read: true } : it))
        );
        setUnreadCount((c) => Math.max(0, c - 1));
        window.dispatchEvent(new CustomEvent("gkce-notifications-updated"));
      } catch {
        // ignore
      }
    }
    setOpen(false);
    // Reject protocol-relative (//evil.com), backslash, and external URLs
    if (item.url && /^\/(?!\/|\\)/.test(item.url)) {
      router.push(item.url);
    }
  };

  return (
    <div className="relative" ref={panelRef}>
      <button
        type="button"
        onClick={handleToggle}
        aria-label="Notifications"
        title="Notifications"
        className="relative flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 hover:border-slate-300 text-slate-700 hover:text-amber-700 transition-[background-color,border-color,color,transform] duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] active:scale-95 shrink-0"
      >
        <Bell className="h-4 w-4" />
        {unreadCount > 0 && (
          <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-600 text-white text-[10px] font-bold flex items-center justify-center shadow-sm ring-2 ring-white">
            {unreadCount > 99 ? "99+" : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div className="fixed sm:absolute right-3 left-3 sm:left-auto sm:right-0 top-[4.25rem] sm:top-12 sm:w-96 rounded-2xl border border-slate-200 bg-white shadow-2xl z-50 overflow-hidden">
          <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200 bg-slate-50">
            <div className="flex items-center gap-2">
              <h3 className="text-xs font-bold text-slate-900">Notifications</h3>
              {unreadCount > 0 && (
                <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[10px] font-bold">
                  {unreadCount} new
                </span>
              )}
            </div>
            {unreadCount > 0 && (
              <button
                type="button"
                onClick={handleMarkAllRead}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-700 hover:text-amber-900"
              >
                <CheckCheck className="h-3.5 w-3.5" />
                <span>Mark all read</span>
              </button>
            )}
          </div>

          <div className="max-h-96 overflow-y-auto divide-y divide-slate-100">
            {loading && items.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-500">
                Loading notifications...
              </div>
            ) : items.length === 0 ? (
              <div className="py-10 px-4 text-center space-y-1.5">
                <Bell className="h-6 w-6 text-slate-300 mx-auto" />
                <p className="text-xs font-semibold text-slate-700">No notifications yet</p>
                <p className="text-[11px] text-slate-500">
                  Duty assignments appear here as soon as the admin uploads an exam schedule.
                </p>
              </div>
            ) : (
              items.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => void handleClickItem(item)}
                  className={`w-full text-left px-4 py-3 transition hover:bg-slate-50 flex items-start gap-3 ${
                    item.is_read ? "bg-white" : "bg-amber-50/50"
                  }`}
                >
                  <span
                    className={`mt-1.5 h-2 w-2 rounded-full shrink-0 ${
                      item.is_read ? "bg-slate-200" : "bg-amber-600"
                    }`}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs font-bold text-slate-900 truncate">
                        {item.title}
                      </p>
                      <span className="text-[10px] text-slate-400 shrink-0 inline-flex items-center gap-0.5">
                        <Clock className="h-2.5 w-2.5" />
                        {formatRelativeTime(item.created_at)}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-600 mt-0.5 leading-relaxed break-words">
                      {item.body}
                    </p>
                  </div>
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
