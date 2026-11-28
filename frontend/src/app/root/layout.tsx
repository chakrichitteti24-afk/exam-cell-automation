"use client";

import React, { useState } from "react";
import { RootSidebar } from "@/components/layout/RootSidebar";
import { Navbar } from "@/components/layout/Navbar";
import { ProtectedRoute } from "@/components/auth/ProtectedRoute";
import { AdminAssistantChatbot } from "@/components/assistant/AdminAssistantChatbot";

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);

  const handleToggleSidebar = () => {
    if (typeof window !== "undefined" && window.innerWidth < 768) {
      setMobileSidebarOpen((prev) => !prev);
    } else {
      setSidebarCollapsed((prev) => !prev);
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
            className={`flex-1 min-w-0 transition-all duration-300 flex flex-col print:ml-0 print:p-0 ${
              sidebarCollapsed ? "md:ml-20" : "md:ml-64"
            }`}
          >
            <main className="p-4 sm:p-6 lg:p-8 pb-24 max-w-7xl w-full mx-auto flex-1 print:p-0 print:pb-0 print:max-w-none">
              {children}
            </main>
          </div>
        </div>
        <AdminAssistantChatbot />
      </div>
    </ProtectedRoute>
  );
}
