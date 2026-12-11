"use client";

import React, { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/context/AuthContext";
import { tokenStorage } from "@/lib/api";
import { GraduationCap } from "lucide-react";

export default function HomePage() {
  const router = useRouter();
  const { role, isAuthenticated, isLoading } = useAuth();

  useEffect(() => {
    router.prefetch("/login");
    router.prefetch("/root/dashboard");

    const token = tokenStorage.get();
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
    <div className="min-h-screen flex flex-col items-center justify-center p-4 bg-white">
      <div className="bg-white border border-slate-200 p-8 sm:p-10 rounded-2xl text-center max-w-sm w-full shadow-lg space-y-4">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-xl bg-amber-50 border border-amber-200 text-amber-700">
          <GraduationCap className="h-7 w-7 text-amber-700" />
        </div>
        <div>
          <h2 className="text-xs font-bold tracking-wider uppercase text-slate-900">
            Gokula Krishna College of Engineering
          </h2>
          <p className="text-[11px] text-slate-500 mt-1">
            Autonomous Examination Cell
          </p>
        </div>
        <p className="text-xs font-semibold flex items-center justify-center gap-2 text-amber-700">
          <span className="h-2 w-2 rounded-full bg-amber-600 animate-pulse" />
          <span>Entering Examination Portal...</span>
        </p>
      </div>
    </div>
  );
}
