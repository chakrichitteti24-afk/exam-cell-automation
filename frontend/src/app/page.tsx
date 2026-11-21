"use client";

import React, { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/context/AuthContext";
import { GraduationCap } from "lucide-react";

export default function HomePage() {
  const router = useRouter();
  const { role, isAuthenticated, isLoading } = useAuth();

  useEffect(() => {
    router.prefetch("/login");
    router.prefetch("/root/dashboard");

    const token = typeof window !== "undefined" ? localStorage.getItem("gkce_exam_cell_auth_token") : null;
    if (!token) {
      router.replace("/login");
      return;
    }

    if (!isLoading) {
      if (isAuthenticated && role) {
        if (role === "ROOT") router.replace("/root/dashboard");
        else if (role === "INVIGILATOR") router.replace("/invigilator/dashboard");
        else if (role === "STUDENT") router.replace("/student/dashboard");
      } else {
        router.replace("/login");
      }
    }
  }, [isAuthenticated, role, isLoading, router]);

  return (
    <div className="min-h-screen flex flex-col items-center justify-center p-4 bg-[#111318]">
      <div className="bg-[#1A1D24] border border-[#2E333D] p-8 sm:p-10 rounded-2xl text-center max-w-sm w-full shadow-xl space-y-4">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-xl bg-[#232730] border border-[#3F4756] text-[#D4B483]">
          <GraduationCap className="h-7 w-7 text-[#D4B483]" />
        </div>
        <div>
          <h2 className="text-xs font-bold tracking-wider uppercase text-[#F3F4F6]">
            Gokula Krishna College of Engineering
          </h2>
          <p className="text-[11px] text-[#9CA3AF] mt-1">
            Autonomous Examination Cell
          </p>
        </div>
        <p className="text-xs font-semibold flex items-center justify-center gap-2 text-[#D4B483]">
          <span className="h-2 w-2 rounded-full bg-[#D4B483] animate-pulse" />
          <span>Entering Examination Portal...</span>
        </p>
      </div>
    </div>
  );
}
