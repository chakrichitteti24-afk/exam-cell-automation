"use client";

import React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Navbar } from "@/components/layout/Navbar";
import { useAuth } from "@/context/AuthContext";
import { ProtectedRoute } from "@/components/auth/ProtectedRoute";
import { cn } from "@/lib/utils";
import NotificationProvider from "@/components/NotificationProvider";
import { Footer } from "@/components/layout/Footer";

export default function StudentLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const { user } = useAuth();

  return (
    <ProtectedRoute allowedRoles={["STUDENT"]}>
      <NotificationProvider>
        <div className="min-h-screen bg-[#111318] text-[#F3F4F6] flex flex-col pt-16">
          <Navbar />

          {/* Candidate Sub-Header Navigation */}
          <div className="bg-[#1A1D24] border-b border-[#2E333D] print:hidden transition-colors duration-200">
            <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3.5">
              <div className="flex items-center gap-3.5 min-w-0">
                <div className="h-10 w-10 shrink-0 rounded-xl bg-[#232730] text-[#D4B483] border border-[#3F4756] flex items-center justify-center font-bold text-xs font-mono">
                  {user?.name ? user.name.slice(0, 2).toUpperCase() : "ST"}
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-sm text-[#F3F4F6] tracking-tight truncate">
                      {user?.name || "Student"}
                    </span>
                    <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded-md bg-[#232730] text-[#D4B483] border border-[#3F4756] shrink-0">
                      {user?.metadata?.rollNumber || "N/A"}
                    </span>
                  </div>
                  <p className="text-[11px] text-[#9CA3AF] truncate font-medium mt-0.5">
                    {user?.metadata?.department
                      ? user.metadata.department === "MBA"
                        ? "MBA"
                        : `B.Tech ${user.metadata.department}`
                      : "Examination Portal"}{" "}
                    • Verified Candidate
                  </p>
                </div>
              </div>

              {/* Segmented Switcher (Desk Slip / Schedule) */}
              <div className="apple-segmented-group p-1 rounded-xl border border-[#2E333D] bg-[#15171C] text-xs shrink-0 w-full sm:w-auto flex overflow-x-auto no-scrollbar">
                <Link
                  href="/student/dashboard"
                  className={cn(
                    "flex-1 sm:flex-initial px-4 py-1.5 rounded-lg font-semibold transition-colors touch-target sm:touch-auto flex items-center justify-center min-h-[38px] whitespace-nowrap",
                    pathname === "/student/dashboard"
                      ? "apple-segmented-item-active"
                      : "apple-segmented-item-inactive"
                  )}
                >
                  2D Seating Radar
                </Link>
                <Link
                  href="/student/exam"
                  className={cn(
                    "flex-1 sm:flex-initial px-4 py-1.5 rounded-lg font-semibold transition-colors touch-target sm:touch-auto flex items-center justify-center min-h-[38px] whitespace-nowrap",
                    pathname === "/student/exam"
                      ? "apple-segmented-item-active"
                      : "apple-segmented-item-inactive"
                  )}
                >
                  Exam Timetable
                </Link>
              </div>
            </div>
          </div>

          <main className="flex-1 max-w-7xl w-full mx-auto p-4 sm:p-6 lg:p-8 pb-24 print:pb-0">
            {children}
          </main>

          <Footer />
        </div>
      </NotificationProvider>
    </ProtectedRoute>
  );
}
