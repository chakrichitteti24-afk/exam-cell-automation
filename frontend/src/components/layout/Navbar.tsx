"use client";

import React, { memo, useCallback, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useAuth } from "@/context/AuthContext";
import { cn } from "@/lib/utils";
import { NotificationBell } from "@/components/NotificationBell";
import {
  LogOut,
  ShieldCheck,
  UserCheck,
  User,
  Menu,
  Search,
  KeyRound,
} from "lucide-react";

const CommandPalette = dynamic(
  () =>
    import("@/components/ui/CommandPalette").then((mod) => mod.CommandPalette),
  { ssr: false }
);

const ChangePasswordModal = dynamic(
  () =>
    import("@/components/auth/ChangePasswordModal").then(
      (mod) => mod.ChangePasswordModal
    ),
  { ssr: false }
);

interface NavbarProps {
  onToggleSidebar?: () => void;
  showSidebarToggle?: boolean;
  isSidebarOpen?: boolean;
}

export const Navbar = memo(function Navbar({
  onToggleSidebar,
  showSidebarToggle = false,
}: NavbarProps = {}) {
  const { user, role, isAuthenticated, logout } = useAuth();
  const router = useRouter();
  const [changePwOpen, setChangePwOpen] = useState(false);

  const handleLogout = useCallback(() => {
    logout();
    router.push("/login");
  }, [logout, router]);

  const handleOpenCommandPalette = useCallback(() => {
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("gkce-open-command-palette"));
    }
  }, []);

  const roleBadgeConfig = {
    ROOT: {
      label: "ADMIN / ROOT",
      shortLabel: "ADMIN",
      badgeClass: "bg-amber-50 text-amber-800 border border-amber-200 shadow-xs",
      icon: ShieldCheck,
    },
    INVIGILATOR: {
      label: "FACULTY INVIGILATOR",
      shortLabel: "FACULTY",
      badgeClass: "bg-emerald-50 text-emerald-700 border border-emerald-200 shadow-xs",
      icon: UserCheck,
    },
    STUDENT: {
      label: "STUDENT",
      shortLabel: "STUDENT",
      badgeClass: "bg-blue-50 text-blue-700 border border-blue-200 shadow-xs",
      icon: User,
    },
  };

  return (
    <>
      <header className="fixed top-0 left-0 right-0 h-16 z-50 w-full bg-white/90 backdrop-blur-xl backdrop-saturate-150 border-b border-slate-200 print:hidden transition-colors duration-200">
      {/* Container dynamically constrained to max-w-7xl for standalone views and edge-to-edge for sidebar views */}
      <div
        className={cn(
          "flex h-16 items-center justify-between px-4 sm:px-6 lg:px-8 w-full",
          !showSidebarToggle && "max-w-7xl mx-auto"
        )}
      >
        {/* Left: Institution Branding & Sidebar Toggle */}
        <div className="flex items-center gap-2.5 sm:gap-3.5 min-w-0">
          {showSidebarToggle && (
            <button
              onClick={onToggleSidebar}
              type="button"
              className="flex md:hidden h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-600 hover:text-slate-900 transition-[background-color,color,transform] duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] active:scale-95 touch-target"
              aria-label="Toggle Navigation Menu"
              title="Toggle Menu"
            >
              <Menu className="h-4 w-4" />
            </button>
          )}

          <Link
            href={
              isAuthenticated
                ? role === "ROOT"
                  ? "/root/dashboard"
                  : role === "INVIGILATOR"
                  ? "/invigilator/dashboard"
                  : "/student/dashboard"
                : "/login"
            }
            className="flex items-center gap-2.5 sm:gap-3 min-w-0 group"
          >
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl overflow-hidden bg-slate-50 border border-slate-200 p-1 group-hover:border-amber-400 transition-colors duration-200">
              <Image src="/icon.png" alt="GKCE Exam Cell Logo" width={36} height={36} className="rounded-lg object-contain" priority />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 sm:gap-2">
                <span className="font-bold text-xs sm:text-sm tracking-tight text-slate-900 uppercase truncate">
                  <span className="sm:hidden">GKCE</span>
                  <span className="hidden sm:inline">Gokula Krishna College of Engineering</span>
                </span>
                <span className="hidden md:inline-block text-[10px] font-semibold px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 shrink-0 whitespace-nowrap">
                  EXAM CELL
                </span>
              </div>
              <p className="text-[10px] sm:text-xs font-medium text-slate-500 truncate tracking-tight hidden sm:block">
                Automated Examination Cell Portal
              </p>
            </div>
          </Link>
        </div>

        {/* Right: User Information & Sign Out */}
        <div className="flex items-center gap-2 sm:gap-3 shrink-0">
          {isAuthenticated && user && role ? (
            <div className="flex items-center gap-2 sm:gap-3">
              {role === "ROOT" && (
                <button
                  type="button"
                  onClick={handleOpenCommandPalette}
                  aria-label="Search (Ctrl+K)"
                  title="Search (Ctrl+K)"
                  className="flex h-10 items-center gap-2 px-2.5 sm:px-3 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 hover:border-slate-300 text-slate-600 hover:text-slate-900 text-xs font-medium transition-[background-color,border-color,color,transform] duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] active:scale-95 shrink-0 whitespace-nowrap"
                >
                  <Search className="h-3.5 w-3.5 text-amber-600 shrink-0" />
                  <span className="hidden md:inline">Search</span>
                  <kbd className="hidden md:inline-flex items-center rounded-md border border-slate-200 bg-white px-1.5 py-0.5 font-mono text-[10px] text-slate-500">
                    Ctrl+K
                  </kbd>
                </button>
              )}

              {/* Notification Bell (Admin & Faculty Invigilators) */}
              {(role === "ROOT" || role === "INVIGILATOR") && <NotificationBell />}

              {/* Verified Role Badge & Profile Capsule */}
              <div className="hidden sm:flex h-10 items-center gap-2 sm:gap-2.5 bg-slate-50 border border-slate-200 rounded-xl px-2.5 sm:px-3">
                <span
                  className={`inline-flex items-center px-2 sm:px-2.5 py-0.5 rounded-full text-[10px] font-bold tracking-wide shrink-0 whitespace-nowrap ${roleBadgeConfig[role].badgeClass}`}
                >
                  <span className="hidden sm:inline">{roleBadgeConfig[role].label}</span>
                  <span className="sm:hidden">{roleBadgeConfig[role].shortLabel}</span>
                </span>
                <div className="text-right hidden sm:flex flex-col justify-center min-w-0">
                  <div className="text-xs font-semibold text-slate-900 truncate max-w-[140px] leading-tight">
                    {user.name}
                  </div>
                  <div className="text-[10px] text-slate-500 font-mono truncate max-w-[140px] leading-tight mt-0.5">
                    {user.metadata?.rollNumber || user.metadata?.employeeId || user.email}
                  </div>
                </div>
              </div>

              {/* ROOT & STUDENT Password Change Trigger */}
              {(role === "ROOT" || role === "STUDENT") && (
                <button
                  type="button"
                  onClick={() => setChangePwOpen(true)}
                  title="Change Password"
                  aria-label="Change Password"
                  className="flex h-10 w-10 sm:w-auto items-center justify-center gap-1.5 sm:px-3 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 hover:border-slate-300 text-slate-600 hover:text-amber-700 text-xs font-semibold transition-[background-color,border-color,color,transform] duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500/40 shrink-0 whitespace-nowrap"
                >
                  <KeyRound className="h-4 w-4 shrink-0" />
                  <span className="hidden lg:inline">Password</span>
                </button>
              )}

              {/* Secure Logout */}
              <button
                onClick={handleLogout}
                title="Secure Sign Out"
                className="flex h-10 items-center justify-center gap-1.5 px-3 sm:px-3.5 rounded-xl border border-slate-200 bg-slate-50 hover:bg-rose-50 hover:border-rose-200 text-slate-600 hover:text-rose-600 text-xs font-semibold transition-[background-color,border-color,color,transform] duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] active:scale-95 touch-target sm:touch-auto shrink-0 whitespace-nowrap"
              >
                <LogOut className="h-4 w-4 shrink-0" />
                <span className="hidden sm:inline">Sign Out</span>
              </button>
            </div>
          ) : (
            <Link
              href="/login"
              className="apple-btn-primary flex h-10 items-center px-4 text-xs font-semibold shadow-sm transition shrink-0 whitespace-nowrap"
            >
              Sign In
            </Link>
          )}
        </div>
      </div>
    </header>
    {isAuthenticated && role === "ROOT" && <CommandPalette />}
    {isAuthenticated && (role === "ROOT" || role === "STUDENT") && changePwOpen && (
      <ChangePasswordModal
        open={changePwOpen}
        onClose={() => setChangePwOpen(false)}
      />
    )}
    </>
  );
});
