"use client";

import React from "react";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

export function Footer() {
  const pathname = usePathname();
  const isRootPortal = pathname?.startsWith("/root");

  return (
    <footer
      className={cn(
        "py-4 text-center z-30 bg-white/40 backdrop-blur-sm border-t border-slate-200/50 mt-auto print:hidden transition-all duration-300",
        isRootPortal && "md:pl-64"
      )}
    >
      <p className="text-[11px] font-medium text-slate-500 flex items-center justify-center gap-1">
        Engineered &amp; Designed by
        <a
          href="https://cipherflux-labs.vercel.app"
          target="_blank"
          rel="noopener noreferrer"
          className="font-bold text-blue-600 hover:text-blue-700 transition flex items-center gap-1 ml-0.5"
        >
          Cipherflux Labs
        </a>
      </p>
    </footer>
  );
}
