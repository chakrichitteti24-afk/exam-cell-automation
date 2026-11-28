"use client";

import React from "react";
import { cn } from "@/lib/utils";

export function Skeleton({ className }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={cn(
        "bg-[#232730] animate-pulse rounded-xl border border-[#2E333D]/60",
        className
      )}
    />
  );
}

export function SkeletonCard({
  className,
  lines = 3,
}: {
  className?: string;
  lines?: number;
}) {
  return (
    <div
      aria-hidden="true"
      className={cn(
        "rounded-2xl bg-[#1A1D24] border border-[#2E333D] p-5 space-y-3",
        className
      )}
    >
      <div className="flex items-center justify-between gap-3">
        <Skeleton className="h-4 w-28 rounded-lg" />
        <Skeleton className="h-6 w-14 rounded-full" />
      </div>
      <Skeleton className="h-7 w-24 rounded-lg" />
      <div className="space-y-2 pt-1">
        {Array.from({ length: lines }, (_, idx) => (
          <Skeleton
            key={idx}
            className={cn("h-3 rounded-lg", idx === lines - 1 ? "w-2/3" : "w-full")}
          />
        ))}
      </div>
    </div>
  );
}

export function SkeletonGrid({
  count = 6,
  columns = 3,
  className,
}: {
  count?: number;
  columns?: number;
  className?: string;
}) {
  const gridColsClass =
    columns === 4
      ? "grid-cols-1 sm:grid-cols-2 lg:grid-cols-4"
      : columns === 2
      ? "grid-cols-1 md:grid-cols-2"
      : "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3";

  return (
    <div aria-hidden="true" className={cn("grid gap-4", gridColsClass, className)}>
      {Array.from({ length: count }, (_, idx) => (
        <SkeletonCard key={idx} />
      ))}
    </div>
  );
}
