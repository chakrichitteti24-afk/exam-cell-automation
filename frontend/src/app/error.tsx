"use client";

import React from "react";
import Link from "next/link";
import { AlertTriangle, RotateCcw, Home } from "lucide-react";

export default function GlobalError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="min-h-screen flex items-center justify-center bg-[#111318] text-[#F3F4F6] px-4">
      <div className="w-full max-w-md rounded-2xl border border-[#2E333D] bg-[#1A1D24] p-7 text-center space-y-5 shadow-2xl">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-[#2D1A1E] border border-[#7F1D1D] text-[#F87171]">
          <AlertTriangle className="h-6 w-6" />
        </div>
        <div className="space-y-1.5">
          <h1 className="text-base font-bold text-[#F3F4F6]">Something went wrong</h1>
          <p className="text-xs text-[#9CA3AF]">
            An unexpected error occurred while rendering this view. Try reloading or returning to the portal home.
          </p>
        </div>
        <div className="flex items-center justify-center gap-2.5 text-xs">
          <button
            type="button"
            onClick={() => reset()}
            className="apple-btn-primary px-4 py-2.5 font-bold inline-flex items-center gap-1.5"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>Try Again</span>
          </button>
          <Link
            href="/"
            className="px-4 py-2.5 rounded-xl border border-[#2E333D] bg-[#15171C] hover:bg-[#232730] text-[#9CA3AF] hover:text-[#F3F4F6] font-semibold inline-flex items-center gap-1.5 transition"
          >
            <Home className="h-3.5 w-3.5" />
            <span>Home</span>
          </Link>
        </div>
      </div>
    </div>
  );
}
