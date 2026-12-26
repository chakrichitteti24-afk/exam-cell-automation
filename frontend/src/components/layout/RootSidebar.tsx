"use client";

import React, { useEffect, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { api } from "@/lib/api";
import {
  LayoutDashboard,
  Users,
  UserCheck,
  DoorOpen,
  Grid3X3,
  LayoutGrid,
  ClipboardCheck,
  FileSpreadsheet,
  BarChart3,
  UploadCloud,
  Settings,
  LogOut,
  ChevronLeft,
  ChevronRight,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useAuth } from "@/context/AuthContext";

const NAV_SECTIONS = [
  {
    category: "OPERATIONS",
    items: [
      {
        label: "Dashboard",
        href: "/root/dashboard",
        icon: LayoutDashboard,
      },
      {
        label: "Seating Allocation",
        href: "/root/allocation",
        icon: Grid3X3,
        highlight: true,
      },
      {
        label: "Upload & Auto-Allocate",
        href: "/root/exams?upload=1",
        icon: UploadCloud,
      },
      {
        label: "Seating Grid",
        href: "/root/seating-grid",
        icon: LayoutGrid,
      },
      {
        label: "Reports & Print",
        href: "/root/reports",
        icon: FileSpreadsheet,
      },
      {
        label: "SEM Duties & Info",
        href: "/root/sem-duties",
        icon: ClipboardCheck,
      },
      {
        label: "Analysis Report",
        href: "/root/analysis",
        icon: BarChart3,
      },
    ],
  },
  {
    category: "MANAGEMENT",
    items: [
      {
        label: "Students",
        href: "/root/students",
        icon: Users,
      },
      {
        label: "Invigilators",
        href: "/root/invigilators",
        icon: UserCheck,
      },
      {
        label: "Rooms & Benches",
        href: "/root/rooms",
        icon: DoorOpen,
      },
    ],
  },
  {
    category: "SYSTEM",
    items: [
      {
        label: "Settings",
        href: "/root/settings",
        icon: Settings,
      },
    ],
  },
];

interface RootSidebarProps {
  collapsed: boolean;
  onCollapsedChange: (collapsed: boolean) => void;
  mobileOpen?: boolean;
  onMobileOpenChange?: (open: boolean) => void;
}

const subscribeLocationSearch = (onStoreChange: () => void) => {
  if (typeof window === "undefined") return () => {};
  window.addEventListener("popstate", onStoreChange);
  window.addEventListener("gkce-open-exam-import", onStoreChange);
  return () => {
    window.removeEventListener("popstate", onStoreChange);
    window.removeEventListener("gkce-open-exam-import", onStoreChange);
  };
};

const getLocationSearchSnapshot = () =>
  typeof window !== "undefined" ? window.location.search : "";

export function RootSidebar({
  collapsed,
  onCollapsedChange,
  mobileOpen,
  onMobileOpenChange,
}: RootSidebarProps) {
  const pathname = usePathname();
  const router = useRouter();
  const { logout } = useAuth();
  const [internalMobileOpen, setInternalMobileOpen] = useState(false);
  const locationSearch = useSyncExternalStore(
    subscribeLocationSearch,
    getLocationSearchSnapshot,
    () => ""
  );
  const isUploadMode =
    pathname === "/root/exams" &&
    new URLSearchParams(locationSearch).get("upload") === "1";
  const warmedRef = useRef(false);

  const isMobileOpen = mobileOpen !== undefined ? mobileOpen : internalMobileOpen;
  const setIsMobileOpen = onMobileOpenChange || setInternalMobileOpen;

  useEffect(() => {
    if (!isMobileOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setIsMobileOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [isMobileOpen, setIsMobileOpen]);

  const prefetchModule = (href: string) => {
    const cleanPath = href.split("?")[0];
    router.prefetch(cleanPath);
    if (cleanPath === "/root/students") {
      void api.departments.list().catch(() => undefined);
    } else if (cleanPath === "/root/rooms") {
      void api.rooms.list().catch(() => undefined);
    } else if (cleanPath === "/root/exams") {
      void Promise.all([
        api.exams.list().catch(() => undefined),
        api.departments.list().catch(() => undefined),
      ]);
    } else if (cleanPath === "/root/invigilators") {
      void Promise.all([
        api.invigilators.list().catch(() => undefined),
        api.departments.list().catch(() => undefined),
      ]);
    } else if (cleanPath === "/root/sem-duties") {
      void Promise.all([
        api.exams.list().catch(() => undefined),
        api.invigilators.list().catch(() => undefined),
      ]);
    } else if (cleanPath === "/root/seating-grid") {
      void Promise.all([
        api.exams.list().catch(() => undefined),
        api.rooms.list().catch(() => undefined),
      ]);
    } else if (cleanPath === "/root/allocation") {
      void Promise.all([
        api.exams.list().catch(() => undefined),
        api.rooms.list().catch(() => undefined),
        api.allocation.getSummary().catch(() => undefined),
      ]);
    } else if (cleanPath === "/root/reports") {
      void Promise.all([
        api.exams.list().catch(() => undefined),
        api.rooms.list().catch(() => undefined),
      ]);
    }
  };

  useEffect(() => {
    if (warmedRef.current) return;
    warmedRef.current = true;
    const warm = () => {
      for (const section of NAV_SECTIONS) {
        for (const item of section.items) {
          router.prefetch(item.href.split("?")[0]);
        }
      }
      void Promise.all([
        api.departments.list().catch(() => undefined),
        api.rooms.list().catch(() => undefined),
        api.exams.list().catch(() => undefined),
      ]);
    };
    const timer = window.setTimeout(warm, 150);
    return () => window.clearTimeout(timer);
  }, [router]);

  return (
    <>
      {/* Backdrop for mobile */}
      {isMobileOpen && (
        <div
          onClick={() => setIsMobileOpen(false)}
          className="fixed inset-0 z-40 bg-black/60 backdrop-blur-sm lg:hidden"
        />
      )}

      {/* Sidebar Container */}
      <aside
        className={cn(
          "fixed top-0 lg:top-16 bottom-0 left-0 z-50 lg:z-40 flex flex-col bg-white/95 backdrop-blur-xl backdrop-saturate-150 border-r border-slate-200 lg:bg-white lg:backdrop-blur-none lg:backdrop-saturate-100 lg:border-slate-200 transition-[width,transform] duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] shadow-2xl lg:shadow-none print:hidden",
          collapsed ? "w-64 lg:w-20" : "w-72 lg:w-64",
          isMobileOpen ? "translate-x-0" : "-translate-x-full lg:translate-x-0"
        )}
      >
        {/* Mobile Drawer Header */}
        <div className="flex lg:hidden items-center justify-between gap-2 px-4 py-3 border-b border-slate-200 bg-slate-50">
          <div className="flex items-center gap-2.5 font-bold text-xs text-slate-900 uppercase tracking-wide min-w-0">
            <div className="h-8 w-8 shrink-0 rounded-2xl bg-amber-50 text-amber-700 border border-amber-200 flex items-center justify-center text-xs font-black shadow-xs">
              GK
            </div>
            <span className="truncate">Exam Cell Admin</span>
          </div>
          <button
            onClick={() => setIsMobileOpen(false)}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-2xl text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 active:scale-95 transition shrink-0"
            aria-label="Close navigation"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Desktop Header / Collapse Toggle */}
        <div
          className={cn(
            "hidden lg:flex items-center py-3 border-b border-slate-200",
            collapsed ? "justify-center px-2" : "justify-between px-4"
          )}
        >
          {!collapsed && (
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
              Navigation
            </span>
          )}
          <button
            onClick={() => {
              const next = !collapsed;
              onCollapsedChange(next);
              localStorage.setItem("sidebar_collapsed", String(next));
            }}
            className="p-1.5 rounded-xl hover:bg-slate-100 text-slate-500 hover:text-slate-900 transition"
            title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          >
            {collapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
          </button>
        </div>

        {/* Navigation Items Grouped by Category */}
        <div className="flex-1 overflow-y-auto p-2.5 space-y-4">
          {NAV_SECTIONS.map((section, idx) => (
            <div key={section.category} className="space-y-1">
              {!collapsed && (
                <div className="px-3 pt-1 pb-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  {section.category}
                </div>
              )}
              {collapsed && idx > 0 && (
                <div className="my-1.5 border-t border-slate-200 mx-2" />
              )}
              {section.items.map((item) => {
                const Icon = item.icon;
                const isUploadItem = item.href === "/root/exams?upload=1";
                const isExamsItem = item.href === "/root/exams";
                const isActive = isUploadItem
                  ? pathname === "/root/exams" || pathname.startsWith("/root/exams/") || isUploadMode
                  : isExamsItem
                  ? (pathname === "/root/exams" || pathname.startsWith("/root/exams/")) && !isUploadMode
                  : pathname === item.href || pathname.startsWith(item.href + "/");

                return (
                    <Link
                    key={item.href}
                    href={item.href}
                    onMouseEnter={() => prefetchModule(item.href)}
                    onFocus={() => prefetchModule(item.href)}
                    onClick={() => {
                      setIsMobileOpen(false);
                      if (isUploadItem) {
                        window.dispatchEvent(new CustomEvent("gkce-open-exam-import"));
                      }
                    }}
                    className={cn(
                      "flex items-center rounded-2xl md:rounded-xl text-xs font-semibold transition-[background-color,color,border-color,transform] duration-200 group relative min-h-[44px] md:min-h-0",
                      collapsed ? "md:justify-center md:px-0 px-3.5 py-2.5 gap-3" : "gap-3 px-3.5 md:px-3 py-2.5",
                      isActive
                        ? "bg-amber-50 text-amber-900 border border-amber-200 shadow-xs"
                        : "text-slate-600 hover:bg-slate-100 hover:text-slate-900 active:scale-[0.98]",
                      item.highlight && !isActive && "border border-slate-200 bg-slate-50 text-amber-700"
                    )}
                    title={item.label}
                  >
                    <Icon
                      className={cn(
                        "h-4 w-4 shrink-0 transition-transform group-hover:scale-105",
                        isActive ? "text-amber-700" : item.highlight ? "text-amber-600" : "text-slate-500"
                      )}
                    />

                    {/* Always show text on mobile, hide on desktop only when collapsed */}
                    <span className={cn(
                      "min-w-0 flex-1 flex items-center justify-between gap-2",
                      collapsed ? "md:hidden" : ""
                    )}>
                      <span className="truncate">{item.label}</span>
                      {item.highlight && (
                        <span
                          className={cn(
                            "text-[10px] px-2 py-0.5 rounded-md font-mono font-bold tracking-tight shrink-0 whitespace-nowrap",
                            isActive ? "bg-amber-600 text-white" : "bg-amber-50 text-amber-700 border border-amber-200"
                          )}
                        >
                          ENGINE
                        </span>
                      )}
                    </span>
                  </Link>
                );
              })}
            </div>
          ))}
        </div>

        {/* Footer info & Logout */}
        <div className="p-3 border-t border-slate-200 space-y-2">
          {(!collapsed || isMobileOpen) && (
            <div className={cn(
              "rounded-2xl md:rounded-xl bg-slate-50 p-3 border border-slate-200 text-[11px]",
              collapsed ? "md:hidden" : ""
            )}>
              <div className="font-semibold text-slate-900 flex items-center gap-2">
                <span className="h-2 w-2 shrink-0 rounded-full bg-emerald-500 animate-pulse" />
                <span>Portal Live &amp; Online</span>
              </div>
              <p className="text-slate-500 text-[10px] mt-0.5">
                Active Academic Session
              </p>
            </div>
          )}

          <button
            onClick={logout}
            className={cn(
              "w-full flex items-center gap-2.5 min-h-[44px] md:min-h-0 py-2 rounded-2xl md:rounded-xl text-xs font-semibold text-rose-600 hover:bg-rose-50 hover:text-rose-700 transition active:scale-98",
              collapsed ? "md:justify-center md:px-0 px-3.5" : "px-3.5 md:px-3"
            )}
            title="Log Out"
          >
            <LogOut className="h-4 w-4 shrink-0" />
            <span className={cn(collapsed ? "md:hidden" : "")}>Sign Out</span>
          </button>
        </div>
      </aside>
    </>
  );
}
