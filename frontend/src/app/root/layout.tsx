"use client";

import React, { useCallback, useState, useSyncExternalStore } from "react";
import dynamic from "next/dynamic";
import { RootSidebar } from "@/components/layout/RootSidebar";
import { Navbar } from "@/components/layout/Navbar";
import { ProtectedRoute } from "@/components/auth/ProtectedRoute";

const AdminAssistantChatbot = dynamic(
  () =>
    import("@/components/assistant/AdminAssistantChatbot").then(
      (mod) => mod.AdminAssistantChatbot
    ),
  { ssr: false }
);

const subscribeSidebar = (onStoreChange: () => void) => {
  if (typeof window === "undefined") return () => {};
  window.addEventListener("storage", onStoreChange);
  window.addEventListener("gkce-sidebar-collapsed", onStoreChange);
  return () => {
    window.removeEventListener("storage", onStoreChange);
    window.removeEventListener("gkce-sidebar-collapsed", onStoreChange);
  };
};

const getSidebarSnapshot = () => {
  try {
    return localStorage.getItem("sidebar_collapsed") === "true";
  } catch {
    return false;
  }
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const sidebarCollapsed = useSyncExternalStore(
    subscribeSidebar,
    getSidebarSnapshot,
    () => false
  );
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);

  const setSidebarCollapsed = useCallback((next: boolean) => {
    try {
      localStorage.setItem("sidebar_collapsed", String(next));
    } catch {
      // Ignore storage errors
    }
    if (typeof window !== "undefined") {
      window.dispatchEvent(new Event("gkce-sidebar-collapsed"));
    }
  }, []);

  const handleToggleSidebar = () => {
    if (typeof window !== "undefined" && window.innerWidth < 768) {
      setMobileSidebarOpen((prev) => !prev);
    } else {
      setSidebarCollapsed(!sidebarCollapsed);
    }
  };

  return (
    <ProtectedRoute allowedRoles={["ROOT"]}>
      <div className="min-h-screen bg-[#111318] text-[#F3F4F6] flex flex-col">
        <Navbar
          showSidebarToggle={true}
          onToggleSidebar={handleToggleSidebar}
        />

        <div className="flex flex-1 relative min-h-[calc(100vh-4rem)] pt-16 print:pt-0">
          <RootSidebar
            collapsed={sidebarCollapsed}
            onCollapsedChange={setSidebarCollapsed}
            mobileOpen={mobileSidebarOpen}
            onMobileOpenChange={setMobileSidebarOpen}
          />
          <div
            className={`flex-1 min-w-0 transition-[margin-left] duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] flex flex-col print:ml-0 print:p-0 ${
              sidebarCollapsed ? "md:ml-20" : "md:ml-64"
            }`}
          >
            <main id="main-content" className="p-4 sm:p-6 lg:p-8 pb-24 max-w-7xl w-full mx-auto flex-1 print:p-0 print:pb-0 print:max-w-none">
              {children}
            </main>
          </div>
        </div>
        <AdminAssistantChatbot />
      </div>
    </ProtectedRoute>
  );
}
