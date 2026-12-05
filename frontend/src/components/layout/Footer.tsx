"use client";

import React from "react";
import { cn } from "@/lib/utils";

export function Footer({ className }: { className?: string }) {
  return (
    <footer
      className={cn(
        "py-4 text-center z-30 bg-[#111318] border-t border-[#2E333D] mt-auto print:hidden transition-colors duration-200",
        className
      )}
    >
      <div className="max-w-7xl mx-auto px-4 flex flex-col sm:flex-row items-center justify-between gap-2 text-[11px] text-[#9CA3AF]">
        <p>
          Gokula Krishna College of Engineering • Autonomous Examination Cell
        </p>
        <p className="flex flex-wrap items-center justify-center gap-1">
          <span>Engineered &amp; Designed by</span>
          <span className="font-semibold text-[#D4B483]">
            Exam Cell Automation
          </span>
        </p>
      </div>
    </footer>
  );
}
