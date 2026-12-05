"use client";

import React, { useState, useEffect, useMemo, useRef, useCallback } from "react";
import { RoomSeatingMatrix, BenchAllocation, StudentAllocation } from "@/types";
import {
  Search,
  X,
  CheckCircle2,
  Printer,
  ArrowLeftRight,
  Maximize2,
  Minimize2,
  FileSpreadsheet,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { triggerBlobDownload } from "@/components/import/BulkImportModal";

interface RoomSeatingGridProps {
  matrix: RoomSeatingMatrix;
  onUpdateAttendance?: (allocationId: string, isPresent: boolean) => void;
  interactive?: boolean;
  highlightRollNumber?: string;
  allowManualOverride?: boolean;
  onSwapSeats?: (sourceSeatId: number, targetSeatId: number) => Promise<void> | void;
  invigilatorName?: string;
  examDate?: string;
  sessionTime?: string;
  subjectCode?: string;
  subjectName?: string;
}

export const BRANCH_THEMES: Record<
  string,
  {
    name: string;
    bg: string;
    border: string;
    text: string;
    badge: string;
    dot: string;
  }
> = {
  CSE: {
    name: "Computer Science",
    bg: "bg-[#1E293B]",
    border: "border-[#475569] hover:border-[#93C5FD]",
    text: "text-[#93C5FD]",
    badge: "bg-[#1E293B] text-[#93C5FD] border border-[#475569]",
    dot: "bg-[#93C5FD]",
  },
  ECE: {
    name: "Electronics & Communication",
    bg: "bg-[#1C2D27]",
    border: "border-[#3B5E52] hover:border-[#86EFAC]",
    text: "text-[#86EFAC]",
    badge: "bg-[#1C2D27] text-[#86EFAC] border border-[#3B5E52]",
    dot: "bg-[#86EFAC]",
  },
  EEE: {
    name: "Electrical & Electronics",
    bg: "bg-[#2E261B]",
    border: "border-[#6B5335] hover:border-[#FCD34D]",
    text: "text-[#FCD34D]",
    badge: "bg-[#2E261B] text-[#FCD34D] border border-[#6B5335]",
    dot: "bg-[#FCD34D]",
  },
  MECH: {
    name: "Mechanical Engineering",
    bg: "bg-[#2F1F21]",
    border: "border-[#6E4247] hover:border-[#FDA4AF]",
    text: "text-[#FDA4AF]",
    badge: "bg-[#2F1F21] text-[#FDA4AF] border border-[#6E4247]",
    dot: "bg-[#FDA4AF]",
  },
  CIVIL: {
    name: "Civil Engineering",
    bg: "bg-[#262130]",
    border: "border-[#554869] hover:border-[#D8B4FE]",
    text: "text-[#D8B4FE]",
    badge: "bg-[#262130] text-[#D8B4FE] border border-[#554869]",
    dot: "bg-[#D8B4FE]",
  },
  "AI-DS": {
    name: "Artificial Intelligence & DS",
    bg: "bg-[#1C2D27]",
    border: "border-[#3B5E52] hover:border-[#86EFAC]",
    text: "text-[#86EFAC]",
    badge: "bg-[#1C2D27] text-[#86EFAC] border border-[#3B5E52]",
    dot: "bg-[#86EFAC]",
  },
  "AI-ML": {
    name: "Artificial Intelligence & ML",
    bg: "bg-[#1E293B]",
    border: "border-[#475569] hover:border-[#93C5FD]",
    text: "text-[#93C5FD]",
    badge: "bg-[#1E293B] text-[#93C5FD] border border-[#475569]",
    dot: "bg-[#93C5FD]",
  },
  MBA: {
    name: "Master of Business Admin",
    bg: "bg-[#232730]",
    border: "border-[#3F4756] hover:border-[#D4B483]",
    text: "text-[#D4B483]",
    badge: "bg-[#232730] text-[#D4B483] border border-[#3F4756]",
    dot: "bg-[#D4B483]",
  },
};

const DEFAULT_BRANCH_THEME = {
  name: "General",
  bg: "bg-[#1A1D24]",
  border: "border-[#2E333D] hover:border-[#3F4756]",
  text: "text-[#F3F4F6]",
  badge: "bg-[#1A1D24] text-[#9CA3AF] border border-[#2E333D]",
  dot: "bg-[#9CA3AF]",
};

interface BenchFilterState {
  isSeat1Highlight: boolean;
  isSeat2Highlight: boolean;
  seat1Dimmed: boolean;
  seat2Dimmed: boolean;
}

interface BenchRowItem {
  bench: BenchAllocation;
  filter: BenchFilterState;
}

interface BenchRowProps {
  rowNumber: number;
  items: BenchRowItem[];
  gridCols: number;
  isSemExam: boolean;
  interactive: boolean;
  allowManualOverride: boolean;
  swapSelectedBench: number | null;
  swapSelectedPos: "A" | "B" | null;
  swapHasSource: boolean;
  recentRowKeys: string;
  onSeatClick: (
    bench: BenchAllocation,
    seatPos: "A" | "B",
    student?: StudentAllocation,
    partner?: StudentAllocation
  ) => void;
  onToggleAttendance: (e: React.MouseEvent, allocation: StudentAllocation) => void;
}

const BenchRow = React.memo(function BenchRow({
  rowNumber,
  items,
  gridCols,
  isSemExam,
  interactive,
  allowManualOverride,
  swapSelectedBench,
  swapSelectedPos,
  swapHasSource,
  recentRowKeys,
  onSeatClick,
  onToggleAttendance,
}: BenchRowProps) {
  const recentSet = useMemo(
    () => (recentRowKeys ? new Set(recentRowKeys.split(",")) : null),
    [recentRowKeys]
  );

  const handleSeatKeyDown = (
    e: React.KeyboardEvent<HTMLDivElement>,
    bench: BenchAllocation,
    seatPos: "A" | "B",
    student?: StudentAllocation,
    partner?: StudentAllocation
  ) => {
    if (!interactive) return;
    if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) {
      e.preventDefault();
      onSeatClick(bench, seatPos, student, partner);
    }
  };

  return (
    <div className="relative cv-auto">
      {/* Row Grid Container */}
      <div
        className="grid grid-cols-1 sm:grid-cols-2 md:[grid-template-columns:repeat(var(--bench-cols),minmax(0,1fr))] print:[grid-template-columns:repeat(var(--bench-cols),minmax(0,1fr))] gap-3 md:gap-4 print:gap-1.5"
        style={{ "--bench-cols": gridCols } as React.CSSProperties}
      >
        {items.map(({ bench, filter }) => {
          const seat1 = bench.seat1;
          const seat2 = bench.seat2;

          const seat1Theme = seat1
            ? BRANCH_THEMES[seat1.departmentCode] || DEFAULT_BRANCH_THEME
            : DEFAULT_BRANCH_THEME;
          const seat2Theme = seat2
            ? BRANCH_THEMES[seat2.departmentCode] || DEFAULT_BRANCH_THEME
            : DEFAULT_BRANCH_THEME;

          const isSeat1SelectedForSwap =
            swapSelectedBench === bench.benchNumber && swapSelectedPos === "A";
          const isSeat2SelectedForSwap =
            swapSelectedBench === bench.benchNumber && swapSelectedPos === "B";
          const isSeat1RecentlyUpdated = Boolean(recentSet?.has(`${bench.benchNumber}-A`));
          const isSeat2RecentlyUpdated = Boolean(recentSet?.has(`${bench.benchNumber}-B`));

          const seat1AriaLabel = seat1
            ? `Bench ${bench.benchNumber} Seat A - ${seat1.studentName} (${seat1.studentRoll})`
            : `Bench ${bench.benchNumber} Seat A - Empty`;
          const seat2AriaLabel = seat2
            ? `Bench ${bench.benchNumber} Seat B - ${seat2.studentName} (${seat2.studentRoll})`
            : `Bench ${bench.benchNumber} Seat B - Empty`;

          return (
            <div
              key={bench.benchNumber}
              className={cn(
                "rounded-2xl md:rounded-xl bg-[#1A1D24]/90 md:bg-[#111318] border border-white/[0.08] md:border-[#2E333D] p-3 md:p-2 shadow-[0_4px_20px_rgba(0,0,0,0.28)] md:shadow-none transition-all duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] hover:border-[#3F4756] flex flex-col justify-between min-h-[96px] md:min-h-[92px] print:bg-white print:border-slate-400 print:p-1 print:min-h-0 print:shadow-none print:rounded-md",
                (filter.isSeat1Highlight || filter.isSeat2Highlight) &&
                  "border-[#D4B483] ring-1 ring-[#D4B483]/60 print:ring-0 print:border-slate-400"
              )}
            >
              {/* Bench Header */}
              <div className="flex items-center justify-between pb-1.5 border-b border-[#22252D] text-[10px] print:border-slate-300 print:pb-0.5">
                <span className="font-mono font-bold text-[#9CA3AF] print:text-slate-900">
                  Bench {bench.benchNumber}
                </span>
                <span className="text-[9px] text-[#6B7280] print:text-slate-600 font-semibold">
                  Row {rowNumber}
                </span>
              </div>

              {/* Two Seat Slots: Seat A (Left) & Seat B (Right) */}
              <div className="grid grid-cols-2 gap-1.5 mt-1.5 print:gap-1 print:mt-0.5">
                {/* ── Seat A (Left) ── */}
                {seat1 ? (
                  <div
                    role="button"
                    tabIndex={interactive ? 0 : undefined}
                    aria-label={seat1AriaLabel}
                    onClick={() => onSeatClick(bench, "A", seat1, seat2)}
                    onKeyDown={(e) => handleSeatKeyDown(e, bench, "A", seat1, seat2)}
                    className={cn(
                      "p-1.5 rounded-lg border transition-[transform,border-color,box-shadow] duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] hover:scale-[1.02] hover:shadow-md cursor-pointer flex flex-col justify-between min-h-[64px] active:scale-[0.98] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#D4B483] focus-visible:ring-offset-1 focus-visible:ring-offset-[#111318] print:bg-white print:border-slate-400 print:text-slate-900 print:shadow-none print:min-h-0 print:p-1 print:scale-100",
                      seat1Theme.bg,
                      seat1Theme.border,
                      filter.isSeat1Highlight && "ring-2 ring-[#D4B483] bg-[#2E261B] print:ring-0 print:bg-white",
                      isSeat1SelectedForSwap && "ring-2 ring-[#D4B483] border-[#D4B483] animate-pulse print:ring-0 print:border-slate-400",
                      isSeat1RecentlyUpdated && "ring-2 ring-[#86EFAC] shadow-[0_0_12px_rgba(134,239,172,0.35)] print:ring-0 print:shadow-none",
                      filter.seat1Dimmed && "opacity-25 grayscale print:opacity-100 print:grayscale-0"
                    )}
                    title={`${seat1.studentName} (${seat1.studentRoll}) - ${seat1.departmentCode}`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-[9px] font-mono text-[#9CA3AF] shrink-0 print:text-slate-700 print:font-bold">Seat A</span>
                      <span className={cn("text-[8px] font-bold px-1 rounded shrink-0 whitespace-nowrap print:bg-slate-100 print:text-slate-900 print:border print:border-slate-300", seat1Theme.badge)}>
                        {seat1.departmentCode}
                      </span>
                    </div>
                    <div className="font-mono font-bold text-[11px] truncate text-[#F3F4F6] mt-0.5 print:text-slate-900 print:font-black print:text-[10px]">
                      {seat1.studentRoll}
                    </div>
                    <div className="flex items-center justify-between gap-1 text-[9px] mt-0.5">
                      <span className="truncate text-[#9CA3AF] flex-1 print:text-slate-700 print:font-semibold print:text-[8px]" title={seat1.studentName}>
                        {seat1.studentName.split(" ")[0]}
                      </span>
                      <button
                        type="button"
                        onClick={(e) => onToggleAttendance(e, seat1)}
                        aria-label={`Toggle attendance for ${seat1.studentName} (${seat1.studentRoll}), currently ${seat1.isPresent !== false ? "Present" : "Absent"}`}
                        className={cn(
                          "px-1 py-0.2 rounded font-mono font-bold text-[8px] shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#D4B483] print:hidden",
                          seat1.isPresent !== false
                            ? "bg-[#1C2D27] text-[#86EFAC] border border-[#3B5E52]"
                            : "bg-[#2F1F21] text-[#FDA4AF] border border-[#6E4247]",
                          !interactive && "pointer-events-none"
                        )}
                        title="Toggle Attendance (Present/Absent)"
                      >
                        {seat1.isPresent !== false ? "P" : "A"}
                      </button>
                      <span className="hidden print:inline-block h-3 w-3 border border-slate-400 rounded-xs text-[7px] font-mono text-center leading-2.5 text-slate-800" title="Attendance">
                        {seat1.isPresent === false ? "A" : ""}
                      </span>
                    </div>
                  </div>
                ) : (
                  <div
                    role="button"
                    tabIndex={interactive && allowManualOverride && swapHasSource ? 0 : undefined}
                    aria-label={seat1AriaLabel}
                    onClick={() => onSeatClick(bench, "A")}
                    onKeyDown={(e) => handleSeatKeyDown(e, bench, "A")}
                    className={cn(
                      "p-1.5 rounded-lg border border-dashed border-[#22252D] bg-[#15171C] flex items-center justify-center text-[9px] text-[#4B5563] font-mono min-h-[64px] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#D4B483] print:bg-white print:border-slate-300 print:text-slate-400 print:min-h-0 print:py-1.5 print:text-[8px]",
                      allowManualOverride && swapHasSource && "cursor-pointer hover:border-[#D4B483] hover:text-[#D4B483]",
                      isSeat1RecentlyUpdated && "ring-2 ring-[#86EFAC] border-[#86EFAC] print:ring-0"
                    )}
                  >
                    A: Empty
                  </div>
                )}

                {/* ── Seat B (Right) ── */}
                {bench.isSemSingleSeater || isSemExam ? (
                  // Sem Exam: Seat B is Locked Buffer
                  <div
                    aria-label={`Bench ${bench.benchNumber} Seat B - Buffer Locked`}
                    className="p-1.5 rounded-lg border border-dashed border-[#22252D] bg-[#15171C] flex flex-col items-center justify-center text-center min-h-[64px] print:bg-slate-50 print:border-slate-300 print:text-slate-500 print:min-h-0 print:py-1.5"
                  >
                    <span className="text-[9px] font-mono font-semibold text-[#4B5563] print:text-slate-600 print:text-[8px]">
                      Seat B
                    </span>
                    <span className="text-[8px] text-[#4B5563] print:text-slate-400 print:text-[7.5px]">
                      Buffer Locked
                    </span>
                  </div>
                ) : seat2 ? (
                  <div
                    role="button"
                    tabIndex={interactive ? 0 : undefined}
                    aria-label={seat2AriaLabel}
                    onClick={() => onSeatClick(bench, "B", seat2, seat1)}
                    onKeyDown={(e) => handleSeatKeyDown(e, bench, "B", seat2, seat1)}
                    className={cn(
                      "p-1.5 rounded-lg border transition-[transform,border-color,box-shadow] duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] hover:scale-[1.02] hover:shadow-md cursor-pointer flex flex-col justify-between min-h-[64px] active:scale-[0.98] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#D4B483] focus-visible:ring-offset-1 focus-visible:ring-offset-[#111318] print:bg-white print:border-slate-400 print:text-slate-900 print:shadow-none print:min-h-0 print:p-1 print:scale-100",
                      seat2Theme.bg,
                      seat2Theme.border,
                      filter.isSeat2Highlight && "ring-2 ring-[#D4B483] bg-[#2E261B] print:ring-0 print:bg-white",
                      isSeat2SelectedForSwap && "ring-2 ring-[#D4B483] border-[#D4B483] animate-pulse print:ring-0 print:border-slate-400",
                      isSeat2RecentlyUpdated && "ring-2 ring-[#86EFAC] shadow-[0_0_12px_rgba(134,239,172,0.35)] print:ring-0 print:shadow-none",
                      filter.seat2Dimmed && "opacity-25 grayscale print:opacity-100 print:grayscale-0"
                    )}
                    title={`${seat2.studentName} (${seat2.studentRoll}) - ${seat2.departmentCode}`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-[9px] font-mono text-[#9CA3AF] shrink-0 print:text-slate-700 print:font-bold">Seat B</span>
                      <span className={cn("text-[8px] font-bold px-1 rounded shrink-0 whitespace-nowrap print:bg-slate-100 print:text-slate-900 print:border print:border-slate-300", seat2Theme.badge)}>
                        {seat2.departmentCode}
                      </span>
                    </div>
                    <div className="font-mono font-bold text-[11px] truncate text-[#F3F4F6] mt-0.5 print:text-slate-900 print:font-black print:text-[10px]">
                      {seat2.studentRoll}
                    </div>
                    <div className="flex items-center justify-between gap-1 text-[9px] mt-0.5">
                      <span className="truncate text-[#9CA3AF] flex-1 print:text-slate-700 print:font-semibold print:text-[8px]" title={seat2.studentName}>
                        {seat2.studentName.split(" ")[0]}
                      </span>
                      <button
                        type="button"
                        onClick={(e) => onToggleAttendance(e, seat2)}
                        aria-label={`Toggle attendance for ${seat2.studentName} (${seat2.studentRoll}), currently ${seat2.isPresent !== false ? "Present" : "Absent"}`}
                        className={cn(
                          "px-1 py-0.2 rounded font-mono font-bold text-[8px] shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#D4B483] print:hidden",
                          seat2.isPresent !== false
                            ? "bg-[#1C2D27] text-[#86EFAC] border border-[#3B5E52]"
                            : "bg-[#2F1F21] text-[#FDA4AF] border border-[#6E4247]",
                          !interactive && "pointer-events-none"
                        )}
                        title="Toggle Attendance (Present/Absent)"
                      >
                        {seat2.isPresent !== false ? "P" : "A"}
                      </button>
                      <span className="hidden print:inline-block h-3 w-3 border border-slate-400 rounded-xs text-[7px] font-mono text-center leading-2.5 text-slate-800" title="Attendance">
                        {seat2.isPresent === false ? "A" : ""}
                      </span>
                    </div>
                  </div>
                ) : (
                  <div
                    role="button"
                    tabIndex={interactive && allowManualOverride && swapHasSource ? 0 : undefined}
                    aria-label={seat2AriaLabel}
                    onClick={() => onSeatClick(bench, "B")}
                    onKeyDown={(e) => handleSeatKeyDown(e, bench, "B")}
                    className={cn(
                      "p-1.5 rounded-lg border border-dashed border-[#22252D] bg-[#15171C] flex items-center justify-center text-[9px] text-[#4B5563] font-mono min-h-[64px] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#D4B483] print:bg-white print:border-slate-300 print:text-slate-400 print:min-h-0 print:py-1.5 print:text-[8px]",
                      allowManualOverride && swapHasSource && "cursor-pointer hover:border-[#D4B483] hover:text-[#D4B483]",
                      isSeat2RecentlyUpdated && "ring-2 ring-[#86EFAC] border-[#86EFAC] print:ring-0"
                    )}
                  >
                    B: Empty
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
});

export function RoomSeatingGrid(props: RoomSeatingGridProps) {
  return (
    <RoomSeatingGridInner
      key={`${props.matrix.roomNumber}-${props.matrix.examId}`}
      {...props}
    />
  );
}

function RoomSeatingGridInner({
  matrix: rawMatrix,
  onUpdateAttendance,
  interactive = true,
  highlightRollNumber = "",
  allowManualOverride = false,
  onSwapSeats,
  invigilatorName,
  examDate,
  sessionTime,
  subjectCode,
  subjectName,
}: RoomSeatingGridProps) {
  const [attendanceOverrides, setAttendanceOverrides] = useState<Record<string, boolean>>({});
  const [searchTerm, setSearchTerm] = useState(highlightRollNumber);
  const [selectedStudent, setSelectedStudent] = useState<StudentAllocation | null>(null);
  const [selectedBenchPartner, setSelectedBenchPartner] = useState<StudentAllocation | null>(null);
  const [selectedDeptFilter, setSelectedDeptFilter] = useState<string>("ALL");
  const [attendanceFilter, setAttendanceFilter] = useState<"ALL" | "PRESENT" | "ABSENT">("ALL");
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [markingInFlight, setMarkingInFlight] = useState<Set<string>>(new Set());

  // Manual Swap State
  const [swapSourceSeat, setSwapSourceSeat] = useState<{
    seatId: number;
    allocationId: string;
    studentRoll: string;
    studentName: string;
    benchNumber: number;
    seatPosition: "A" | "B";
    departmentCode: string;
  } | null>(null);
  const [swapSuccessMessage, setSwapSuccessMessage] = useState<string | null>(null);
  const [recentUpdatedSeats, setRecentUpdatedSeats] = useState<string[]>([]);
  const recentTimersRef = useRef<Array<ReturnType<typeof setTimeout>>>([]);

  const markRecentlyUpdated = useCallback((keys: string[]) => {
    setRecentUpdatedSeats((prev) => Array.from(new Set([...prev, ...keys])));
    const timer = setTimeout(() => {
      setRecentUpdatedSeats((prev) => prev.filter((k) => !keys.includes(k)));
    }, 2500);
    recentTimersRef.current.push(timer);
  }, []);

  useEffect(() => {
    const timers = recentTimersRef.current;
    return () => {
      timers.forEach(clearTimeout);
    };
  }, []);

  useEffect(() => {
    window.dispatchEvent(
      new CustomEvent("gkce-swap-mode", { detail: { active: Boolean(swapSourceSeat) } })
    );
    return () => {
      window.dispatchEvent(new CustomEvent("gkce-swap-mode", { detail: { active: false } }));
    };
  }, [swapSourceSeat]);

  const matrix = useMemo(() => {
    if (Object.keys(attendanceOverrides).length === 0) return rawMatrix;
    return {
      ...rawMatrix,
      benches: rawMatrix.benches.map((bench) => ({
        ...bench,
        seat1: bench.seat1
          ? {
              ...bench.seat1,
              isPresent:
                bench.seat1.id in attendanceOverrides
                  ? attendanceOverrides[bench.seat1.id]
                  : bench.seat1.isPresent,
            }
          : undefined,
        seat2: bench.seat2
          ? {
              ...bench.seat2,
              isPresent:
                bench.seat2.id in attendanceOverrides
                  ? attendanceOverrides[bench.seat2.id]
                  : bench.seat2.isPresent,
            }
          : undefined,
      })),
    };
  }, [rawMatrix, attendanceOverrides]);

  const isSemExam = matrix.examType === "SEM";
  const totalBenches = matrix.totalBenches || matrix.benches.length;
  const seatsPerBench = isSemExam ? 1 : (matrix.seatsPerBench || 2);
  const maxCapacity = matrix.capacity || totalBenches * seatsPerBench;

  // Derive grid columns & rows dynamically from API room/bench metadata (M18)
  const { gridCols, gridRowCount } = useMemo(() => {
    const maxColFromData = matrix.benches.reduce((max, b) => Math.max(max, b.colIndex || 0), 0);
    const cols = maxColFromData > 0 ? maxColFromData : Math.min(4, Math.max(1, totalBenches));
    const maxRowFromData = matrix.benches.reduce((max, b) => Math.max(max, b.rowIndex || 0), 0);
    const computedRows = Math.max(1, Math.ceil(totalBenches / cols));
    return {
      gridCols: cols,
      gridRowCount: Math.max(maxRowFromData, computedRows),
    };
  }, [matrix.benches, totalBenches]);

  // Infer room seat-ID offset & stride so empty target seats resolve to authentic DB seat_ids (C1)
  const { roomSeatBaseOffset, physicalSeatStride } = useMemo(() => {
    const samples: Array<{ benchNumber: number; seatNumber: number; seatId: number }> = [];
    for (const b of matrix.benches) {
      if (b.seat1?.seatId !== undefined) {
        samples.push({ benchNumber: b.benchNumber, seatNumber: b.seat1.seatNumber, seatId: b.seat1.seatId });
      }
      if (b.seat2?.seatId !== undefined) {
        samples.push({ benchNumber: b.benchNumber, seatNumber: b.seat2.seatNumber, seatId: b.seat2.seatId });
      }
      if (samples.length >= 4) break;
    }
    let stride = Math.max(2, matrix.seatsPerBench || 2);
    for (let i = 0; i < samples.length; i++) {
      for (let j = i + 1; j < samples.length; j++) {
        const dBench = samples[j].benchNumber - samples[i].benchNumber;
        if (dBench !== 0) {
          const dId = samples[j].seatId - samples[i].seatId;
          const dSeat = samples[j].seatNumber - samples[i].seatNumber;
          const inferred = (dId - dSeat) / dBench;
          if (Number.isInteger(inferred) && inferred > 0) {
            stride = inferred;
            break;
          }
        }
      }
    }
    const first = samples[0];
    const offset = first
      ? first.seatId - ((first.benchNumber - 1) * stride + first.seatNumber)
      : 0;
    return { roomSeatBaseOffset: offset, physicalSeatStride: stride };
  }, [matrix.benches, matrix.seatsPerBench]);

  const resolveSeatId = useCallback(
    (benchNumber: number, seatNumber: number, student?: StudentAllocation) => {
      if (student?.seatId !== undefined) {
        return student.seatId;
      }
      return roomSeatBaseOffset + (benchNumber - 1) * physicalSeatStride + seatNumber;
    },
    [roomSeatBaseOffset, physicalSeatStride]
  );

  // Precompute search/filter matching state per bench with useMemo (L8)
  const benchFilterMap = useMemo(() => {
    const map = new Map<number, BenchFilterState>();
    const q = searchTerm.trim().toLowerCase();

    matrix.benches.forEach((bench) => {
      const s1 = bench.seat1;
      const s2 = bench.seat2;

      const isSeat1Highlight =
        Boolean(highlightRollNumber && s1?.studentRoll === highlightRollNumber) ||
        Boolean(
          q &&
            (s1?.studentRoll.toLowerCase().includes(q) ||
              s1?.studentName.toLowerCase().includes(q))
        );
      const isSeat2Highlight =
        Boolean(highlightRollNumber && s2?.studentRoll === highlightRollNumber) ||
        Boolean(
          q &&
            (s2?.studentRoll.toLowerCase().includes(q) ||
              s2?.studentName.toLowerCase().includes(q))
        );

      const s1MatchesDept =
        selectedDeptFilter === "ALL" || s1?.departmentCode === selectedDeptFilter;
      const s2MatchesDept =
        selectedDeptFilter === "ALL" || s2?.departmentCode === selectedDeptFilter;

      const s1MatchesAtt =
        attendanceFilter === "ALL" ||
        (attendanceFilter === "PRESENT" && s1?.isPresent !== false) ||
        (attendanceFilter === "ABSENT" && s1?.isPresent === false);
      const s2MatchesAtt =
        attendanceFilter === "ALL" ||
        (attendanceFilter === "PRESENT" && s2?.isPresent !== false) ||
        (attendanceFilter === "ABSENT" && s2?.isPresent === false);

      map.set(bench.benchNumber, {
        isSeat1Highlight,
        isSeat2Highlight,
        seat1Dimmed: !s1MatchesDept || !s1MatchesAtt,
        seat2Dimmed: !s2MatchesDept || !s2MatchesAtt,
      });
    });

    return map;
  }, [matrix.benches, highlightRollNumber, searchTerm, selectedDeptFilter, attendanceFilter]);

  // Build dynamic Columns × Rows Structure (M18)
  const gridRows = useMemo(() => {
    const rowsMap = new Map<number, BenchRowItem[]>();
    for (let r = 1; r <= gridRowCount; r++) {
      rowsMap.set(r, []);
    }

    const defaultFilter: BenchFilterState = {
      isSeat1Highlight: false,
      isSeat2Highlight: false,
      seat1Dimmed: false,
      seat2Dimmed: false,
    };

    matrix.benches.forEach((bench) => {
      const rowIndex = bench.rowIndex ?? Math.floor((bench.benchNumber - 1) / gridCols) + 1;
      const existing = rowsMap.get(rowIndex) || [];
      existing.push({
        bench,
        filter: benchFilterMap.get(bench.benchNumber) ?? defaultFilter,
      });
      rowsMap.set(rowIndex, existing);
    });

    // Sort benches within each row by colIndex or benchNumber
    const rowsArray: { rowNumber: number; items: BenchRowItem[] }[] = [];
    rowsMap.forEach((items, rowNumber) => {
      if (items.length === 0) return;
      items.sort((a, b) => {
        const colA = a.bench.colIndex ?? (((a.bench.benchNumber - 1) % gridCols) + 1);
        const colB = b.bench.colIndex ?? (((b.bench.benchNumber - 1) % gridCols) + 1);
        return colA - colB;
      });
      rowsArray.push({ rowNumber, items });
    });

    rowsArray.sort((a, b) => a.rowNumber - b.rowNumber);
    return rowsArray;
  }, [matrix.benches, benchFilterMap, gridCols, gridRowCount]);

  const { sameBranchCount, totalOccupied, presentCount, absentCount, departmentCounts } = useMemo(() => {
    let sameBranch = 0;
    let occupied = 0;
    let present = 0;
    const deptCounts: Record<string, number> = {};

    matrix.benches.forEach((bench) => {
      if (bench.seat1 && bench.seat2 && bench.seat1.departmentCode === bench.seat2.departmentCode) {
        sameBranch++;
      }
      if (bench.seat1) {
        occupied++;
        if (bench.seat1.isPresent !== false) present++;
        const d1 = bench.seat1.departmentCode;
        deptCounts[d1] = (deptCounts[d1] || 0) + 1;
      }
      if (bench.seat2 && !bench.isSemSingleSeater && !isSemExam) {
        occupied++;
        if (bench.seat2.isPresent !== false) present++;
        const d2 = bench.seat2.departmentCode;
        deptCounts[d2] = (deptCounts[d2] || 0) + 1;
      }
    });

    return {
      sameBranchCount: sameBranch,
      totalOccupied: occupied,
      presentCount: present,
      absentCount: occupied - present,
      departmentCounts: deptCounts,
    };
  }, [matrix.benches, isSemExam]);

  // Refs to keep BenchRow callbacks referentially stable across state updates (L8)
  const interactiveRef = useRef(interactive);
  const onUpdateAttendanceRef = useRef(onUpdateAttendance);
  const markingInFlightRef = useRef(markingInFlight);
  const attendanceOverridesRef = useRef(attendanceOverrides);
  const allowManualOverrideRef = useRef(allowManualOverride);
  const swapSourceSeatRef = useRef(swapSourceSeat);
  const onSwapSeatsRef = useRef(onSwapSeats);
  const resolveSeatIdRef = useRef(resolveSeatId);

  useEffect(() => {
    interactiveRef.current = interactive;
    onUpdateAttendanceRef.current = onUpdateAttendance;
    markingInFlightRef.current = markingInFlight;
    attendanceOverridesRef.current = attendanceOverrides;
    allowManualOverrideRef.current = allowManualOverride;
    swapSourceSeatRef.current = swapSourceSeat;
    onSwapSeatsRef.current = onSwapSeats;
    resolveSeatIdRef.current = resolveSeatId;
  });

  // Attendance Toggle
  const handleToggleAttendance = useCallback((e: React.MouseEvent, allocation: StudentAllocation) => {
    e.stopPropagation();
    if (!interactiveRef.current || !onUpdateAttendanceRef.current) return;
    if (markingInFlightRef.current.has(allocation.id)) return;

    const overrides = attendanceOverridesRef.current;
    const currentStatus =
      allocation.id in overrides
        ? overrides[allocation.id]
        : allocation.isPresent !== false;
    const newStatus = !currentStatus;

    setMarkingInFlight((prev) => new Set(prev).add(allocation.id));
    setAttendanceOverrides((prev) => ({ ...prev, [allocation.id]: newStatus }));
    onUpdateAttendanceRef.current(allocation.id, newStatus);
    markRecentlyUpdated([`${allocation.benchNumber}-${allocation.seatNumber === 1 ? "A" : "B"}`]);

    setSelectedStudent((prev) =>
      prev && prev.id === allocation.id ? { ...prev, isPresent: newStatus } : prev
    );

    setTimeout(() => {
      setMarkingInFlight((prev) => {
        const next = new Set(prev);
        next.delete(allocation.id);
        return next;
      });
    }, 1200);
  }, [markRecentlyUpdated]);

  // Seat Click Handler: handles inspection & manual swap mode
  const handleSeatClick = useCallback(async (
    bench: BenchAllocation,
    seatPos: "A" | "B",
    student?: StudentAllocation,
    partner?: StudentAllocation
  ) => {
    if (!interactiveRef.current) return;

    // If manual override mode is enabled
    if (allowManualOverrideRef.current) {
      const seatNumber = seatPos === "A" ? 1 : 2;
      // Use authentic DB seat_id from API data (C1)
      const seatNumericId = resolveSeatIdRef.current(bench.benchNumber, seatNumber, student);
      const currentSwapSource = swapSourceSeatRef.current;

      if (!currentSwapSource) {
        // Step 1: Select source seat
        if (!student) {
          // Cannot initiate swap from an empty seat
          return;
        }
        setSwapSourceSeat({
          seatId: seatNumericId,
          allocationId: student.id,
          studentRoll: student.studentRoll,
          studentName: student.studentName,
          benchNumber: bench.benchNumber,
          seatPosition: seatPos,
          departmentCode: student.departmentCode,
        });
      } else {
        // Step 2: Selected second seat — trigger swap!
        if (currentSwapSource.seatId === seatNumericId) {
          // Clicked same seat again — cancel selection
          setSwapSourceSeat(null);
          return;
        }

        try {
          if (onSwapSeatsRef.current) {
            await onSwapSeatsRef.current(currentSwapSource.seatId, seatNumericId);
          }
          markRecentlyUpdated([
            `${currentSwapSource.benchNumber}-${currentSwapSource.seatPosition}`,
            `${bench.benchNumber}-${seatPos}`,
          ]);
          setSwapSuccessMessage(
            `Swapped ${currentSwapSource.studentRoll} (Bench ${currentSwapSource.benchNumber}-${currentSwapSource.seatPosition}) with ${
              student ? student.studentRoll : "Empty Seat"
            } (Bench ${bench.benchNumber}-${seatPos})`
          );
          setTimeout(() => setSwapSuccessMessage(null), 4000);
        } catch (err: unknown) {
          window.dispatchEvent(new CustomEvent('gkce-notification-received', { detail: { title: 'Notice', body: `Seat swap failed: ${err instanceof Error ? err.message : "Unknown error"}` } }));
        } finally {
          setSwapSourceSeat(null);
        }
      }
      return;
    }

    // Default inspection mode
    if (student) {
      setSelectedStudent(student);
      setSelectedBenchPartner(partner || null);
    }
  }, [markRecentlyUpdated]);

  // Export CSV Roster
  const handleExportCSV = () => {
    const sanitizeCsvCell = (val: string) => {
      const s = String(val ?? "");
      const safe = /^(?:[\t\r\n ]*[=+\-@]|[\t\r\n])/.test(s) ? `'${s}` : s;
      return `"${safe.replace(/"/g, '""')}"`;
    };

    const rows = [
      ["Room", "Block", "Bench Number", "Seat", "Roll Number", "Student Name", "Branch", "Attendance"],
    ];

    matrix.benches.forEach((bench) => {
      if (bench.seat1) {
        rows.push([
          matrix.roomNumber,
          matrix.block,
          String(bench.benchNumber),
          "A (Left)",
          bench.seat1.studentRoll,
          bench.seat1.studentName,
          bench.seat1.departmentCode,
          bench.seat1.isPresent !== false ? "PRESENT" : "ABSENT",
        ]);
      }
      if (bench.seat2 && !bench.isSemSingleSeater && !isSemExam) {
        rows.push([
          matrix.roomNumber,
          matrix.block,
          String(bench.benchNumber),
          "B (Right)",
          bench.seat2.studentRoll,
          bench.seat2.studentName,
          bench.seat2.departmentCode,
          bench.seat2.isPresent !== false ? "PRESENT" : "ABSENT",
        ]);
      }
    });

    const csvBody = rows
      .map((r) => r.map((cell) => sanitizeCsvCell(cell)).join(","))
      .join("\n");
    const blob = new Blob(["\uFEFF" + csvBody], {
      type: "text/csv;charset=utf-8;",
    });
    triggerBlobDownload(blob, `Room_${matrix.roomNumber}_Seating_Chart.csv`);
  };

  return (
    <div
      className={cn(
        "space-y-5 text-[#F3F4F6]",
        isFullscreen && "fixed inset-0 z-50 bg-[#111318] p-4 sm:p-8 overflow-y-auto"
      )}
    >
      {/* ── Official Print Header ── */}
      <div className="hidden print:block pb-3 mb-4 border-b-2 border-slate-900 text-center text-slate-900 space-y-1">
        <div className="flex items-center justify-between pb-1 border-b border-slate-300 text-[10px] font-mono text-slate-600">
          <span>GKCE EXAM CELL • 2D BENCH ALLOCATION DISPATCH</span>
          <span>DATE GENERATED: {new Date().toLocaleDateString("en-GB")}</span>
        </div>
        <h1 className="text-xl font-black uppercase tracking-wide text-slate-900 pt-1">
          Gokula Krishna College of Engineering
        </h1>
        <p className="text-[11px] font-semibold text-slate-700">
          (Approved by AICTE, New Delhi &amp; Affiliated to JNTUA, Ananthapuramu)
        </p>
        <p className="text-xs font-bold text-slate-800 uppercase tracking-wider">
          OFFICE OF THE CONTROLLER OF EXAMINATIONS
        </p>
        <div className="inline-block px-3 py-0.5 bg-slate-100 border border-slate-400 rounded text-xs font-extrabold uppercase text-slate-900 mt-1">
          {isSemExam
            ? `Semester Examination 2D Seating Chart (${matrix.examSubdivision || "REGULAR"} • Single-Seater Policy)`
            : `Mid-Term Examination 2D Seating Chart (${matrix.examSubdivision || "MID_2"} • Dual-Seater Cross-Branch Pairing)`}
        </div>
        <div className="grid grid-cols-4 gap-2 text-[11px] text-slate-800 pt-2 font-mono border-t border-slate-200 mt-2 text-left">
          <div>
            <span className="font-bold text-slate-600 block text-[9.5px]">EXAM HALL:</span>
            <strong>Room {matrix.roomNumber} ({matrix.block && matrix.block.length <= 2 ? `Block ${matrix.block}` : matrix.block})</strong>
          </div>
          <div>
            <span className="font-bold text-slate-600 block text-[9.5px]">ALLOCATION:</span>
            <strong>{matrix.allocatedCount} / {maxCapacity} Seated</strong>
          </div>
          <div>
            <span className="font-bold text-slate-600 block text-[9.5px]">HALL SUPERVISOR:</span>
            <strong>{invigilatorName || "Faculty Invigilator"}</strong>
          </div>
          <div className="text-right">
            <span className="font-bold text-slate-600 block text-[9.5px]">HALL STRUCTURE:</span>
            <strong>{totalBenches} Benches · {gridCols}×{gridRowCount} Grid</strong>
          </div>
        </div>
        {(subjectCode || subjectName || examDate) && (
          <div className="flex items-center justify-between text-[10px] font-mono text-slate-700 pt-1 border-t border-slate-200">
            {subjectCode && <span><strong>Subject:</strong> {subjectCode} {subjectName ? `- ${subjectName}` : ""}</span>}
            {examDate && <span><strong>Exam Date:</strong> {examDate} {sessionTime ? `(${sessionTime})` : ""}</span>}
          </div>
        )}
      </div>

      {/* ── Room Overview & Control Bar ── */}
      <div className="bg-[#1A1D24] border border-[#2E333D] p-5 rounded-2xl shadow-md print:hidden space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="px-3 py-1 rounded-xl bg-[#232730] text-[#D4B483] border border-[#3F4756] text-xs font-bold uppercase">
                Room {matrix.roomNumber}
              </span>
              <span className="text-[#9CA3AF] text-xs font-semibold px-2.5 py-0.5 rounded-lg bg-[#111318] border border-[#2E333D]">
                {matrix.block && matrix.block.length <= 2 ? `Block ${matrix.block}` : matrix.block}
              </span>
              <span
                className={cn(
                  "px-2.5 py-0.5 rounded-full text-[11px] font-bold border whitespace-nowrap",
                  isSemExam
                    ? "bg-[#262130] text-[#D8B4FE] border-[#554869]"
                    : "bg-[#1E293B] text-[#93C5FD] border-[#475569]"
                )}
              >
                {isSemExam
                  ? `Semester Mode • 1 Student/Bench (${maxCapacity} Capacity)`
                  : `Mid Exam Mode • ${seatsPerBench} Students/Bench (${maxCapacity} Capacity)`}
              </span>
              <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-[#1C2D27] text-[#86EFAC] border border-[#3B5E52] inline-flex items-center gap-1 whitespace-nowrap">
                <CheckCircle2 className="h-3 w-3 text-[#86EFAC] shrink-0" />
                {sameBranchCount === 0 ? "100% Collision-Free Mixing" : `${sameBranchCount} Branch Collisions`}
              </span>
            </div>

            <h2 className="text-xl font-bold mt-2 text-[#F3F4F6] tracking-tight flex flex-wrap items-center gap-2">
              <span>2D Seating Layout (BookMyShow Style Grid)</span>
              <span className="text-xs px-2 py-0.5 rounded-md bg-[#232730] text-[#D4B483] border border-[#3F4756] font-mono whitespace-nowrap">
                {totalBenches} Benches · {gridCols}×{gridRowCount} Grid
              </span>
            </h2>
            <p className="text-xs text-[#9CA3AF] mt-0.5">
              {isSemExam
                ? `Strict Exam Spacing • Seat A Active, Seat B Locked • ${totalOccupied}/${maxCapacity} Assigned`
                : `Anti-Copying Cross-Branch Mixing • Both Seat A & B Active • ${totalOccupied}/${maxCapacity} Assigned`}
            </p>
          </div>

          {/* Action Buttons */}
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleExportCSV}
              className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#232730] hover:bg-[#2E333D] text-[#F3F4F6] border border-[#3F4756] text-xs font-semibold transition whitespace-nowrap"
            >
              <FileSpreadsheet className="h-3.5 w-3.5 text-[#86EFAC] shrink-0" />
              <span>Export CSV</span>
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#232730] hover:bg-[#2E333D] text-[#F3F4F6] border border-[#3F4756] text-xs font-semibold transition whitespace-nowrap"
            >
              <Printer className="h-3.5 w-3.5 text-[#93C5FD] shrink-0" />
              <span>Print Chart</span>
            </button>
            <button
              type="button"
              onClick={() => setIsFullscreen(!isFullscreen)}
              className="p-2 rounded-xl bg-[#232730] hover:bg-[#2E333D] text-[#9CA3AF] hover:text-[#F3F4F6] border border-[#3F4756] transition shrink-0"
              title={isFullscreen ? "Exit Fullscreen" : "Fullscreen Radar"}
            >
              {isFullscreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
            </button>
          </div>
        </div>

        {/* Swap Mode Notification Banner */}
        {allowManualOverride && (
          <div className="p-3 rounded-xl bg-[#232730] border border-[#3F4756] text-xs flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <ArrowLeftRight className="h-4 w-4 text-[#D4B483] shrink-0" />
              {swapSourceSeat ? (
                <span>
                  <strong className="text-[#D4B483]">Swap Mode Active:</strong> Selected{" "}
                  <strong>{swapSourceSeat.studentRoll}</strong> ({swapSourceSeat.departmentCode}, Bench {swapSourceSeat.benchNumber}-{swapSourceSeat.seatPosition}).{" "}
                  <span className="text-[#9CA3AF]">Click any target seat to complete swap.</span>
                </span>
              ) : (
                <span className="text-[#9CA3AF]">
                  <strong className="text-[#F3F4F6]">Manual Override:</strong> Click any occupied seat to pick it up, then click a target seat to swap or relocate students.
                </span>
              )}
            </div>
            {swapSourceSeat && (
              <button
                type="button"
                onClick={() => setSwapSourceSeat(null)}
                className="px-2.5 py-1 rounded-lg bg-[#2D1A1E] text-[#FDA4AF] border border-[#7F1D1D] text-xs font-semibold hover:bg-[#7F1D1D] hover:text-white transition shrink-0 whitespace-nowrap"
              >
                Cancel Selection
              </button>
            )}
          </div>
        )}

        {/* Swap Success Toast */}
        {swapSuccessMessage && (
          <div className="p-3 rounded-xl bg-[#1C2D27] border border-[#3B5E52] text-xs text-[#86EFAC] flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-[#86EFAC]" />
            <span>{swapSuccessMessage}</span>
          </div>
        )}

        {/* Search & Department Filters */}
        <div className="flex flex-wrap items-center gap-3 pt-3 border-t border-[#2E333D]">
          <div className="relative flex-1 min-w-[200px] max-w-xs">
            <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#9CA3AF]" />
            <input
              type="text"
              placeholder="Search Roll No or Name..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full pl-9 pr-7 py-1.5 rounded-xl bg-[#111318] border border-[#2E333D] text-xs text-[#F3F4F6] placeholder-[#6B7280] focus:outline-none focus:border-[#D4B483]"
            />
            {searchTerm && (
              <button
                onClick={() => setSearchTerm("")}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#9CA3AF] hover:text-[#F3F4F6]"
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </div>

          {/* Department Filter Pills */}
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setSelectedDeptFilter("ALL")}
              className={cn(
                "px-2.5 py-1 rounded-lg text-xs font-semibold transition border whitespace-nowrap",
                selectedDeptFilter === "ALL"
                  ? "bg-[#D4B483] text-[#111318] border-[#D4B483]"
                  : "bg-[#111318] text-[#9CA3AF] border-[#2E333D] hover:border-[#3F4756]"
              )}
            >
              All ({totalOccupied})
            </button>
            {Object.entries(departmentCounts).map(([dept, count]) => {
              const theme = BRANCH_THEMES[dept] || DEFAULT_BRANCH_THEME;
              const isSelected = selectedDeptFilter === dept;
              return (
                <button
                  key={dept}
                  type="button"
                  onClick={() => setSelectedDeptFilter(isSelected ? "ALL" : dept)}
                  className={cn(
                    "px-2.5 py-1 rounded-lg text-xs font-semibold transition border flex items-center gap-1.5 whitespace-nowrap",
                    isSelected
                      ? `${theme.badge} ring-1 ring-[#D4B483]`
                      : "bg-[#111318] text-[#9CA3AF] border-[#2E333D] hover:border-[#3F4756]"
                  )}
                >
                  <span className={cn("h-1.5 w-1.5 rounded-full shrink-0", theme.dot)} />
                  <span>{dept}</span>
                  <span className="font-mono text-[10px] opacity-75">({count})</span>
                </button>
              );
            })}
          </div>

          {/* Attendance Filter */}
          <div className="flex flex-wrap items-center gap-1 bg-[#111318] p-0.5 rounded-xl border border-[#2E333D] text-xs">
            <button
              type="button"
              onClick={() => setAttendanceFilter("ALL")}
              className={cn(
                "px-2 py-1 rounded-lg font-semibold transition whitespace-nowrap",
                attendanceFilter === "ALL" ? "bg-[#232730] text-[#F3F4F6]" : "text-[#9CA3AF] hover:text-[#F3F4F6]"
              )}
            >
              All
            </button>
            <button
              type="button"
              onClick={() => setAttendanceFilter("PRESENT")}
              className={cn(
                "px-2 py-1 rounded-lg font-semibold transition whitespace-nowrap",
                attendanceFilter === "PRESENT" ? "bg-[#1C2D27] text-[#86EFAC]" : "text-[#9CA3AF] hover:text-[#86EFAC]"
              )}
            >
              Present ({presentCount})
            </button>
            <button
              type="button"
              onClick={() => setAttendanceFilter("ABSENT")}
              className={cn(
                "px-2 py-1 rounded-lg font-semibold transition whitespace-nowrap",
                attendanceFilter === "ABSENT" ? "bg-[#2F1F21] text-[#FDA4AF]" : "text-[#9CA3AF] hover:text-[#FDA4AF]"
              )}
            >
              Absent ({absentCount})
            </button>
          </div>
        </div>
      </div>

      {/* ── 2D Visual Seating Grid (BookMyShow Style) ── */}
      <div className="bg-[#1A1D24] border border-[#2E333D] rounded-2xl p-5 sm:p-7 shadow-lg space-y-6 print:bg-white print:border-none print:p-0 print:space-y-2.5 print:shadow-none">
        {/* Front Blackboard / Invigilator Supervision Desk Header */}
        <div className="relative py-3.5 px-6 rounded-xl bg-gradient-to-r from-[#1E293B]/60 via-[#232730] to-[#1E293B]/60 border border-[#3F4756] text-center shadow-xs print:bg-slate-100 print:border-slate-400 print:py-2 print:shadow-none">
          <div className="flex items-center justify-center gap-3">
            <div className="h-0.5 w-12 sm:w-20 bg-gradient-to-r from-transparent to-[#D4B483]/60 print:hidden" />
            <div className="flex items-center gap-2">
              <span className="h-2 w-2 rounded-full bg-[#D4B483] animate-pulse print:hidden" />
              <span className="text-xs sm:text-sm font-bold uppercase tracking-wider text-[#D4B483] print:text-slate-900">
                FRONT • BLACKBOARD &amp; INVIGILATOR SUPERVISION DESK
              </span>
            </div>
            <div className="h-0.5 w-12 sm:w-20 bg-gradient-to-l from-transparent to-[#D4B483]/60 print:hidden" />
          </div>
          <p className="text-[10px] text-[#9CA3AF] mt-0.5 print:text-slate-600">
            Students face forward • Benches 1–{totalBenches} organized in {gridCols} Columns × {gridRowCount} Rows
          </p>
        </div>

        {/* Dynamic Columns × Rows Grid Container */}
        <div className="overflow-x-auto pb-2 print:overflow-visible print:pb-0">
          <div className="md:min-w-[800px] space-y-3 print:min-w-0 print:w-full print:space-y-1.5">
            {/* Column Labels */}
            <div
              className="hidden md:grid print:grid gap-4 px-2 text-center text-[11px] font-mono font-bold text-[#9CA3AF] uppercase tracking-wider print:text-slate-800 print:gap-1.5 print:text-[9.5px]"
              style={{ gridTemplateColumns: `repeat(${gridCols}, minmax(0, 1fr))` }}
            >
              {Array.from({ length: gridCols }, (_, idx) => {
                const col = idx + 1;
                return (
                  <div key={col}>
                    Column {col} (Desks {col}, {col + gridCols}...)
                  </div>
                );
              })}
            </div>

            {/* Memoized Rows */}
            {gridRows.map(({ rowNumber, items }) => {
              const swapInRow = swapSourceSeat
                ? items.some((it) => it.bench.benchNumber === swapSourceSeat.benchNumber)
                : false;
              const recentRowKeys =
                recentUpdatedSeats.length === 0
                  ? ""
                  : recentUpdatedSeats
                      .filter((key) => {
                        const bNum = Number(key.split("-")[0]);
                        return items.some((it) => it.bench.benchNumber === bNum);
                      })
                      .join(",");
              return (
                <BenchRow
                  key={rowNumber}
                  rowNumber={rowNumber}
                  items={items}
                  gridCols={gridCols}
                  isSemExam={isSemExam}
                  interactive={interactive}
                  allowManualOverride={allowManualOverride}
                  swapSelectedBench={swapInRow ? swapSourceSeat!.benchNumber : null}
                  swapSelectedPos={swapInRow ? swapSourceSeat!.seatPosition : null}
                  swapHasSource={Boolean(swapSourceSeat)}
                  recentRowKeys={recentRowKeys}
                  onSeatClick={handleSeatClick}
                  onToggleAttendance={handleToggleAttendance}
                />
              );
            })}
          </div>
        </div>

        {/* ── Legend Bar ── */}
        <div className="pt-4 border-t border-[#2E333D] flex flex-wrap items-center justify-between gap-3 text-xs text-[#9CA3AF] print:border-slate-300 print:text-slate-800 print:pt-2">
          <div className="flex flex-wrap items-center gap-3 print:gap-2">
            <span className="font-semibold text-[#F3F4F6] print:text-slate-900">Legend:</span>
            {Object.entries(BRANCH_THEMES)
              .filter(([code]) => ["CSE", "ECE", "EEE", "MECH", "CIVIL", "MBA"].includes(code))
              .map(([code, t]) => (
                <div key={code} className="flex items-center gap-1.5">
                  <span className={cn("h-2.5 w-2.5 rounded-xs", t.bg, "border", t.border, "print:bg-slate-100 print:border-slate-400")} />
                  <span className="font-mono text-[11px] text-[#F3F4F6] print:text-slate-900">{code}</span>
                </div>
              ))}
            <div className="flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-xs bg-[#15171C] border border-dashed border-[#22252D] print:bg-white print:border-slate-300" />
              <span className="text-[11px] print:text-slate-700">Empty / Sem Buffer</span>
            </div>
            <div className="flex items-center gap-1.5 print:hidden">
              <span className="h-2.5 w-2.5 rounded-xs bg-[#2E261B] border border-[#D4B483]" />
              <span className="text-[11px] text-[#D4B483]">Highlighted / Selected</span>
            </div>
          </div>

          <div className="flex items-center gap-2 font-mono text-[11px] print:text-slate-800">
            <span>Total: <strong>{totalOccupied}</strong></span>
            <span>·</span>
            <span className="text-[#86EFAC] print:text-slate-800">Present: <strong>{presentCount}</strong></span>
            <span>·</span>
            <span className="text-[#FDA4AF] print:text-slate-800">Absent: <strong>{absentCount}</strong></span>
          </div>
        </div>

        {/* ── Official Print Verification & Signatures Block ── */}
        <div className="hidden print:block pt-3 border-t-2 border-slate-900 text-slate-900 space-y-3">
          <div className="grid grid-cols-3 gap-3 text-xs font-mono">
            <div className="p-2 border border-slate-300 rounded bg-slate-50">
              <span className="font-bold block text-[10px] text-slate-600 uppercase">Room Allocation Summary</span>
              <div className="mt-1 space-y-0.5 text-[10.5px]">
                <div>Total Benches: <strong>{totalBenches} Benches ({gridCols}×{gridRowCount})</strong></div>
                <div>Allocated Candidates: <strong>{totalOccupied} / {maxCapacity}</strong></div>
                <div>Vacant / Buffer Desks: <strong>{maxCapacity - totalOccupied}</strong></div>
              </div>
            </div>
            <div className="p-2 border border-slate-300 rounded bg-slate-50">
              <span className="font-bold block text-[10px] text-slate-600 uppercase">Branch Distribution</span>
              <div className="mt-1 flex flex-wrap gap-x-2 gap-y-0.5 text-[10.5px]">
                {Object.entries(departmentCounts).map(([dept, count]) => (
                  <span key={dept} className="font-semibold">
                    {dept}: {count}
                  </span>
                ))}
              </div>
            </div>
            <div className="p-2 border border-slate-300 rounded bg-slate-50">
              <span className="font-bold block text-[10px] text-slate-600 uppercase">Invigilation Verification</span>
              <div className="mt-1 space-y-0.5 text-[10.5px]">
                <div>Present Verified: <strong>_____</strong></div>
                <div>Absent Verified: <strong>_____</strong></div>
                <div>Malpractice / Unfair Means: <strong>NIL / _____</strong></div>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-6 pt-6 text-center text-xs font-sans">
            <div className="border-t border-slate-500 pt-1.5">
              <p className="font-bold text-slate-900">Hall Invigilator</p>
              <p className="text-[10px] text-slate-600">Name: {invigilatorName || "____________________"}</p>
            </div>
            <div className="border-t border-slate-500 pt-1.5">
              <p className="font-bold text-slate-900">Reliever / Squad Officer</p>
              <p className="text-[10px] text-slate-600">Name: ____________________</p>
            </div>
            <div className="border-t border-slate-500 pt-1.5">
              <p className="font-bold text-slate-900">Chief Superintendent / CE</p>
              <p className="text-[10px] text-slate-600">GKCE Examination Center</p>
            </div>
          </div>

          <div className="flex items-center justify-between text-[9px] font-mono text-slate-500 pt-1 border-t border-slate-200">
            <span>* Official 2D Seating Chart: To be affixed on Room {matrix.roomNumber} Entrance &amp; retained in Exam Cell Records.</span>
            <span>GKCE EXAM CELL • CONFIDENTIAL</span>
          </div>
        </div>
      </div>

      {/* ── Candidate Inspector Modal (when clicked in view mode) ── */}
      {selectedStudent && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-xs print:hidden"
          onClick={() => setSelectedStudent(null)}
        >
          <div
            className="w-full max-w-md bg-[#1A1D24] border border-[#2E333D] rounded-2xl p-6 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-[#232730] text-[#D4B483] border border-[#3F4756] whitespace-nowrap">
                  Candidate Dossier
                </span>
                <h3 className="text-lg font-bold text-[#F3F4F6] mt-1 truncate">
                  {selectedStudent.studentName}
                </h3>
                <p className="text-xs font-mono text-[#D4B483]">
                  {selectedStudent.studentRoll}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedStudent(null)}
                className="p-1 rounded-lg text-[#9CA3AF] hover:text-[#F3F4F6] hover:bg-[#232730] shrink-0"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs bg-[#111318] p-3 rounded-xl border border-[#2E333D]">
              <div>
                <span className="text-[#9CA3AF] block text-[10px]">Department</span>
                <strong className="text-[#F3F4F6]">{selectedStudent.departmentCode}</strong>
              </div>
              <div>
                <span className="text-[#9CA3AF] block text-[10px]">Subject</span>
                <strong className="text-[#F3F4F6] truncate block">{selectedStudent.subjectName || "Assigned Subject"}</strong>
              </div>
              <div>
                <span className="text-[#9CA3AF] block text-[10px]">Hall / Room</span>
                <strong className="text-[#F3F4F6]">Room {matrix.roomNumber} ({matrix.block})</strong>
              </div>
              <div>
                <span className="text-[#9CA3AF] block text-[10px]">Desk Placement</span>
                <strong className="text-[#F3F4F6]">
                  Bench {selectedStudent.benchNumber} · Seat {selectedStudent.seatNumber === 1 ? "A (Left)" : "B (Right)"}
                </strong>
              </div>
            </div>

            {selectedBenchPartner && (
              <div className="p-3 rounded-xl bg-[#232730] border border-[#3F4756] text-xs">
                <span className="text-[#9CA3AF] text-[10px] block">Bench Partner (Cross-Branch)</span>
                <div className="flex items-center justify-between gap-3 mt-1">
                  <div className="min-w-0 flex-1">
                    <strong className="text-[#F3F4F6] block truncate">{selectedBenchPartner.studentName}</strong>
                    <span className="text-xs font-mono text-[#9CA3AF] block">
                      {selectedBenchPartner.studentRoll}
                    </span>
                  </div>
                  <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-[#1E293B] text-[#93C5FD] border border-[#475569] shrink-0 whitespace-nowrap">
                    {selectedBenchPartner.departmentCode}
                  </span>
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
              <span className="text-xs text-[#9CA3AF]">
                Attendance:{" "}
                <strong className={selectedStudent.isPresent !== false ? "text-[#86EFAC]" : "text-[#FDA4AF]"}>
                  {selectedStudent.isPresent !== false ? "Present" : "Absent"}
                </strong>
              </span>
              <button
                type="button"
                onClick={(e) => handleToggleAttendance(e, selectedStudent)}
                className="px-3 py-1.5 rounded-xl bg-[#232730] hover:bg-[#2E333D] text-xs font-semibold text-[#F3F4F6] border border-[#3F4756] transition whitespace-nowrap"
              >
                Toggle Attendance
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
