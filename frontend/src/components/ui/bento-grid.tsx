import React from "react";
import { cn } from "@/lib/utils";

/* ─── BentoGrid ───────────────────────────────────────────────────────────── */

interface BentoGridProps extends React.HTMLAttributes<HTMLDivElement> {
  children: React.ReactNode;
  className?: string;
  cols?: 2 | 3 | 4;
}

export function BentoGrid({
  children,
  className,
  cols = 4,
  ...props
}: BentoGridProps) {
  const colClasses = {
    2: "grid-cols-1 md:grid-cols-2",
    3: "grid-cols-1 md:grid-cols-2 xl:grid-cols-3",
    4: "grid-cols-1 md:grid-cols-2 xl:grid-cols-4",
  };

  return (
    <div
      className={cn(
        "grid gap-4.5 md:gap-5.5 auto-rows-[minmax(170px,auto)]",
        colClasses[cols],
        className
      )}
      {...props}
    >
      {children}
    </div>
  );
}

/* ─── BentoCard (Universal Smooth Widget) ─────────────────────────────────── */

interface BentoCardProps extends Omit<React.HTMLAttributes<HTMLDivElement>, "title"> {
  children?: React.ReactNode;
  className?: string;
  colSpan?: 1 | 2 | 3 | 4;
  rowSpan?: 1 | 2;
  title?: React.ReactNode;
  subtitle?: React.ReactNode;
  icon?: React.ReactNode;
  badge?: React.ReactNode;
}

export function BentoCard({
  children,
  className,
  colSpan = 1,
  rowSpan = 1,
  title,
  subtitle,
  icon,
  badge,
  ...props
}: BentoCardProps) {
  const colSpanClass = {
    1: "col-span-1",
    2: "col-span-1 md:col-span-2 xl:col-span-2",
    3: "col-span-1 md:col-span-2 xl:col-span-3",
    4: "col-span-1 md:col-span-2 xl:col-span-4",
  }[colSpan];

  const rowSpanClass = {
    1: "row-span-1",
    2: "row-span-1 xl:row-span-2",
  }[rowSpan];

  return (
    <div
      className={cn(
        "group relative flex flex-col rounded-2xl bg-[#1A1D24] border border-[#2E333D] p-5 md:p-6",
        "transition-[transform,border-color,box-shadow] duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] hover:-translate-y-0.5 hover:border-[#3F4756] hover:shadow-xl hover:shadow-black/30",
        colSpanClass,
        rowSpanClass,
        className
      )}
      {...props}
    >
      {/* Card Header */}
      {(title || subtitle || icon || badge) && (
        <div className="flex items-start justify-between gap-3 mb-4 shrink-0">
          <div className="flex items-center gap-3.5 min-w-0">
            {icon && (
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#232730] text-[#D4B483] border border-[#3F4756] transition-transform duration-200 ease-[cubic-bezier(0.34,1.56,0.64,1)] group-hover:scale-105">
                {icon}
              </div>
            )}
            <div className="min-w-0">
              {title && (
                <h3 className="font-bold text-sm tracking-tight text-[#F3F4F6] line-clamp-2 sm:truncate">
                  {title}
                </h3>
              )}
              {subtitle && (
                <p className="text-xs text-[#9CA3AF] mt-0.5 line-clamp-2 sm:line-clamp-1 font-medium">
                  {subtitle}
                </p>
              )}
            </div>
          </div>
          {badge && <div className="shrink-0">{badge}</div>}
        </div>
      )}

      {/* Card Body */}
      <div className="flex-1 flex flex-col justify-between min-w-0">{children}</div>
    </div>
  );
}
