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
    bg: "bg-blue-50",
    border: "border-[#475569] hover:border-[#93C5FD]",
    text: "text-blue-700",
    badge: "bg-blue-50 text-blue-700 border border-[#475569]",
    dot: "bg-[#93C5FD]",
  },
  ECE: {
    name: "Electronics & Communication",
    bg: "bg-emerald-50",
    border: "border-emerald-200 hover:border-[#86EFAC]",
    text: "text-emerald-700",
    badge: "bg-emerald-50 text-emerald-700 border border-emerald-200",
    dot: "bg-[#86EFAC]",
  },
  EEE: {
    name: "Electrical & Electronics",
    bg: "bg-amber-50",
    border: "border-amber-200 hover:border-[#FCD34D]",
    text: "text-amber-700",
    badge: "bg-amber-50 text-amber-700 border border-amber-200",
    dot: "bg-[#FCD34D]",
  },
  MECH: {
    name: "Mechanical Engineering",
    bg: "bg-rose-50",
    border: "border-rose-200 hover:border-[#FDA4AF]",
    text: "text-rose-700",
    badge: "bg-rose-50 text-rose-700 border border-rose-200",
    dot: "bg-[#FDA4AF]",
  },
  CIVIL: {
    name: "Civil Engineering",
    bg: "bg-violet-50",
    border: "border-violet-200 hover:border-[#D8B4FE]",
    text: "text-violet-700",
    badge: "bg-violet-50 text-violet-700 border border-violet-200",
    dot: "bg-[#D8B4FE]",
  },
  "AI-DS": {
    name: "Artificial Intelligence & DS",
    bg: "bg-emerald-50",
    border: "border-emerald-200 hover:border-[#86EFAC]",
    text: "text-emerald-700",
    badge: "bg-emerald-50 text-emerald-700 border border-emerald-200",
    dot: "bg-[#86EFAC]",
  },
  "AI-ML": {
    name: "Artificial Intelligence & ML",
    bg: "bg-blue-50",
    border: "border-[#475569] hover:border-[#93C5FD]",
    text: "text-blue-700",
    badge: "bg-blue-50 text-blue-700 border border-[#475569]",
    dot: "bg-[#93C5FD]",
  },
  MBA: {
    name: "Master of Business Admin",
    bg: "bg-slate-100",
    border: "border-slate-300 hover:border-[#D4B483]",
    text: "text-amber-700",
    badge: "bg-slate-100 text-amber-700 border border-slate-300",
    dot: "bg-[#D4B483]",
  },
};

const DEFAULT_BRANCH_THEME = {
  name: "General",
  bg: "bg-white",
  border: "border-slate-200 hover:border-slate-300",
  text: "text-slate-900",
  badge: "bg-white text-slate-600 border border-slate-200",
  dot: "bg-[#9CA3AF]",
};

function hasDistinctName(name?: string, roll?: string): boolean {
  const n = (name || "").trim();
  const r = (roll || "").trim();
  return Boolean(n && n.toUpperCase() !== r.toUpperCase());
}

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

interface SeatSlotProps {
  bench: BenchAllocation;
  seatPos: "A" | "B";
  isSingleSeater?: boolean;
  student?: StudentAllocation;
  partner?: StudentAllocation;
  interactive: boolean;
  allowManualOverride: boolean;
  isHighlighted: boolean;
  isDimmed: boolean;
  isSelectedForSwap: boolean;
  isRecentlyUpdated: boolean;
  swapHasSource: boolean;
  onSeatClick: (
    bench: BenchAllocation,
    seatPos: "A" | "B",
    student?: StudentAllocation,
    partner?: StudentAllocation
  ) => void;
  onToggleAttendance: (e: React.MouseEvent, allocation: StudentAllocation) => void;
  onKeyDown: (
    e: React.KeyboardEvent<HTMLDivElement>,
    bench: BenchAllocation,
    seatPos: "A" | "B",
    student?: StudentAllocation,
    partner?: StudentAllocation
  ) => void;
}

function SeatSlot({
  bench,
  seatPos,
  isSingleSeater = false,
  student,
  partner,
  interactive,
  allowManualOverride,
  isHighlighted,
  isDimmed,
  isSelectedForSwap,
  isRecentlyUpdated,
  swapHasSource,
  onSeatClick,
  onToggleAttendance,
  onKeyDown,
}: SeatSlotProps) {
  if (!student) {
    return (
      <div
        role="button"
        tabIndex={interactive && allowManualOverride && swapHasSource ? 0 : undefined}
        aria-label={
          isSingleSeater
            ? `Bench ${bench.benchNumber} - Empty`
            : `Bench ${bench.benchNumber} Seat ${seatPos} - Empty`
        }
        onClick={() => onSeatClick(bench, seatPos)}
        onKeyDown={(e) => onKeyDown(e, bench, seatPos)}
        className={cn(
          "p-1.5 rounded-lg border border-dashed border-slate-300 bg-slate-50 flex items-center justify-center text-[9px] text-slate-500 font-mono min-h-[64px] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#D4B483] print:bg-white print:border-slate-300 print:text-slate-400 print:min-h-0",
          isSingleSeater ? "print:py-3 print:text-[9px]" : "print:py-1 print:text-[7.5px]",
          allowManualOverride && swapHasSource && "cursor-pointer hover:border-[#D4B483] hover:text-amber-700",
          isRecentlyUpdated && "ring-2 ring-[#86EFAC] border-[#86EFAC] print:ring-0"
        )}
      >
        {isSingleSeater ? "Empty" : `${seatPos}: Empty`}
      </div>
    );
  }

  const theme = BRANCH_THEMES[student.departmentCode] || DEFAULT_BRANCH_THEME;
  const showDistinctName = hasDistinctName(student.studentName, student.studentRoll);
  const displayLabel = showDistinctName
    ? `${student.studentName} (${student.studentRoll})`
    : student.studentRoll;

  return (
    <div
      role="button"
      tabIndex={interactive ? 0 : undefined}
      aria-label={
        isSingleSeater
          ? `Bench ${bench.benchNumber} - ${displayLabel}`
          : `Bench ${bench.benchNumber} Seat ${seatPos} - ${displayLabel}`
      }
      onClick={() => onSeatClick(bench, seatPos, student, partner)}
      onKeyDown={(e) => onKeyDown(e, bench, seatPos, student, partner)}
      className={cn(
        "rounded-lg border transition-[transform,border-color,box-shadow] duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] hover:scale-[1.02] hover:shadow-md cursor-pointer flex flex-col justify-between active:scale-[0.98] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#D4B483] focus-visible:ring-offset-1 focus-visible:ring-offset-white print:bg-white print:border-slate-400 print:text-slate-900 print:shadow-none print:min-h-0 print:leading-none print:scale-100",
        isSingleSeater
          ? "p-2.5 min-h-[68px] print:px-2 print:py-1.5 print:border-slate-500 print:rounded"
          : "p-1.5 min-h-[64px] print:px-1 print:py-0.5",
        theme.bg,
        theme.border,
        isHighlighted && "ring-2 ring-[#D4B483] bg-amber-50 print:ring-0 print:bg-white",
        isSelectedForSwap && "ring-2 ring-[#D4B483] border-[#D4B483] animate-pulse print:ring-0 print:border-slate-400",
        isRecentlyUpdated && "ring-2 ring-[#86EFAC] shadow-[0_0_12px_rgba(134,239,172,0.35)] print:ring-0 print:shadow-none",
        isDimmed && "opacity-25 grayscale print:opacity-100 print:grayscale-0"
      )}
      title={`${displayLabel} - ${student.departmentCode}`}
    >
      <div className="flex items-center justify-between gap-1">
        <span
          className={cn(
            "font-mono text-slate-600 shrink-0 print:text-slate-700 print:font-bold print:leading-none",
            isSingleSeater ? "text-[9.5px] print:text-[7.5px]" : "text-[9px] print:text-[6.5px]"
          )}
        >
          {isSingleSeater ? "Seat A" : `Seat ${seatPos}`}
        </span>
        <span
          className={cn(
            "font-bold px-1.5 rounded shrink-0 whitespace-nowrap print:bg-slate-100 print:text-slate-900 print:border print:border-slate-400 print:leading-none",
            isSingleSeater ? "text-[9px] print:text-[7.5px] print:py-0.5" : "text-[8px] px-1 print:text-[6px] print:px-0.5",
            theme.badge
          )}
        >
          {student.departmentCode}
        </span>
      </div>
      <div
        className={cn(
          "font-mono font-bold truncate text-slate-900 print:text-slate-900 print:font-black print:leading-none",
          isSingleSeater
            ? "text-[13px] tracking-wide mt-1.5 text-center print:text-[11px] print:mt-1"
            : "text-[11px] mt-0.5 print:text-[8.5px] print:mt-0.5"
        )}
      >
        {student.studentRoll}
      </div>
      <div
        className={cn(
          "flex items-center gap-1 text-[9px]",
          showDistinctName ? "justify-between" : "justify-end",
          isSingleSeater ? "mt-1.5 print:mt-1" : "mt-0.5 print:mt-0.5"
        )}
      >
        {showDistinctName && (
          <span
            className={cn(
              "truncate text-slate-600 flex-1 print:text-slate-700 print:font-semibold print:leading-none",
              isSingleSeater ? "text-[10px] print:text-[7.5px]" : "print:text-[6.5px]"
            )}
            title={student.studentName}
          >
            {student.studentName.split(" ")[0]}
          </span>
        )}
        <button
          type="button"
          onClick={(e) => onToggleAttendance(e, student)}
          aria-label={`Toggle attendance for ${displayLabel}, currently ${student.isPresent !== false ? "Present" : "Absent"}`}
          className={cn(
            "px-1.5 py-0.2 rounded font-mono font-bold text-[8.5px] shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#D4B483] print:hidden",
            student.isPresent !== false
              ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
              : "bg-rose-50 text-rose-700 border border-rose-200",
            !interactive && "pointer-events-none"
          )}
          title="Toggle Attendance (Present/Absent)"
        >
          {student.isPresent !== false ? "P" : "A"}
        </button>
        <span
          className={cn(
            "hidden print:inline-block border border-slate-500 rounded-xs font-mono text-center text-slate-800 shrink-0",
            isSingleSeater ? "h-3 w-3 text-[7px] leading-[10px]" : "h-2.5 w-2.5 text-[6px] leading-2"
          )}
          title="Attendance"
        >
          {student.isPresent === false ? "A" : ""}
        </span>
      </div>
    </div>
  );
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
        className={cn(
          "grid grid-cols-1 sm:grid-cols-2 md:[grid-template-columns:repeat(var(--bench-cols),minmax(0,1fr))] print:[grid-template-columns:repeat(var(--bench-cols),minmax(0,1fr))] gap-3 md:gap-4",
          isSemExam ? "print:gap-1.5" : "print:gap-1"
        )}
        style={{ "--bench-cols": gridCols } as React.CSSProperties}
      >
        {items.map(({ bench, filter }) => {
          const seat1 = bench.seat1;
          const seat2 = bench.seat2;
          const isSingleSeater = Boolean(bench.isSemSingleSeater || isSemExam);

          return (
            <div
              key={bench.benchNumber}
              className={cn(
                "rounded-2xl md:rounded-xl bg-white/90 md:bg-white border border-slate-200 p-3 md:p-2 shadow-xs md:shadow-none transition-all duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] hover:border-slate-300 flex flex-col justify-between min-h-[96px] md:min-h-[92px] print:bg-white print:min-h-0 print:shadow-none print:rounded print:break-inside-avoid",
                isSingleSeater
                  ? "print:border-slate-500 print:p-1"
                  : "print:border-slate-400 print:p-0.5",
                (filter.isSeat1Highlight || filter.isSeat2Highlight) &&
                  "border-[#D4B483] ring-1 ring-[#D4B483]/60 print:ring-0 print:border-slate-500"
              )}
            >
              {/* Bench Header */}
              <div
                className={cn(
                  "flex items-center justify-between pb-1.5 border-b border-slate-200 text-[10px] print:border-slate-300 print:pb-0.5 print:leading-none",
                  isSingleSeater ? "print:text-[8.5px]" : "print:text-[7.5px]"
                )}
              >
                <span className="font-mono font-bold text-slate-600 print:text-slate-900">
                  Bench {bench.benchNumber}
                </span>
                <span
                  className={cn(
                    "text-[9px] text-slate-500 print:text-slate-600 font-semibold",
                    isSingleSeater ? "print:text-[7.5px]" : "print:text-[6.5px]"
                  )}
                >
                  Row {rowNumber}
                </span>
              </div>

              {/* Seat Slots: Single Seat A for SEM, Dual Seats A & B for MID */}
              <div
                className={cn(
                  "grid mt-1.5 print:mt-1",
                  isSingleSeater ? "grid-cols-1 gap-0" : "grid-cols-2 gap-1.5 print:gap-0.5 print:mt-0.5"
                )}
              >
                <SeatSlot
                  bench={bench}
                  seatPos="A"
                  isSingleSeater={isSingleSeater}
                  student={seat1}
                  partner={isSingleSeater ? undefined : seat2}
                  interactive={interactive}
                  allowManualOverride={allowManualOverride}
                  isHighlighted={filter.isSeat1Highlight}
                  isDimmed={filter.seat1Dimmed}
                  isSelectedForSwap={allowManualOverride && swapSelectedBench === bench.benchNumber && swapSelectedPos === "A"}
                  isRecentlyUpdated={Boolean(recentSet?.has(`${bench.benchNumber}-A`))}
                  swapHasSource={swapHasSource}
                  onSeatClick={onSeatClick}
                  onToggleAttendance={onToggleAttendance}
                  onKeyDown={handleSeatKeyDown}
                />

                {!isSingleSeater && (
                  <SeatSlot
                    bench={bench}
                    seatPos="B"
                    student={seat2}
                    partner={seat1}
                    interactive={interactive}
                    allowManualOverride={allowManualOverride}
                    isHighlighted={filter.isSeat2Highlight}
                    isDimmed={filter.seat2Dimmed}
                    isSelectedForSwap={allowManualOverride && swapSelectedBench === bench.benchNumber && swapSelectedPos === "B"}
                    isRecentlyUpdated={Boolean(recentSet?.has(`${bench.benchNumber}-B`))}
                    swapHasSource={swapHasSource}
                    onSeatClick={onSeatClick}
                    onToggleAttendance={onToggleAttendance}
                    onKeyDown={handleSeatKeyDown}
                  />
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

  const activeSwapSource = allowManualOverride ? swapSourceSeat : null;

  useEffect(() => {
    window.dispatchEvent(
      new CustomEvent("gkce-swap-mode", {
        detail: { active: Boolean(activeSwapSource) },
      })
    );
    return () => {
      window.dispatchEvent(new CustomEvent("gkce-swap-mode", { detail: { active: false } }));
    };
  }, [activeSwapSource]);

  const [prevRawMatrix, setPrevRawMatrix] = useState(rawMatrix);
  if (prevRawMatrix !== rawMatrix) {
    setPrevRawMatrix(rawMatrix);
    if (Object.keys(attendanceOverrides).length > 0) {
      setAttendanceOverrides({});
    }
  }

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
      if (
        !bench.isSemSingleSeater &&
        !isSemExam &&
        bench.seat1 &&
        bench.seat2 &&
        bench.seat1.departmentCode === bench.seat2.departmentCode
      ) {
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
    swapSourceSeatRef.current = activeSwapSource;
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

    const flightTimer = setTimeout(() => {
      setMarkingInFlight((prev) => {
        const next = new Set(prev);
        next.delete(allocation.id);
        return next;
      });
    }, 1200);
    recentTimersRef.current.push(flightTimer);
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
          const swapMsgTimer = setTimeout(() => setSwapSuccessMessage(null), 4000);
          recentTimersRef.current.push(swapMsgTimer);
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
        "space-y-5 text-slate-900 print-room-sheet",
        isSemExam ? "print-sem-portrait print:space-y-2" : "print:space-y-1",
        isFullscreen && "fixed inset-0 z-50 bg-white p-4 sm:p-8 overflow-y-auto print:static print:p-0 print:overflow-visible"
      )}
    >
      {isSemExam && (
        <style media="print">{`@page { size: A4 portrait; margin: 6mm; }`}</style>
      )}
      {/* ── Official Print Header ── */}
      <div
        className={cn(
          "hidden print:block border-b-2 border-slate-900 text-center text-slate-900",
          isSemExam ? "pb-2 mb-1 space-y-1" : "pb-1 mb-0.5 space-y-0.5"
        )}
      >
        <div className="flex items-center justify-between pb-0.5 border-b border-slate-300 text-[7.5px] font-mono text-slate-600 leading-none">
          <span>GKCE EXAM CELL • {isSemExam ? "SEMESTER SEATING CHART" : "2D BENCH ALLOCATION DISPATCH"}</span>
          <span>DATE GENERATED: {new Date().toLocaleDateString("en-GB")}</span>
        </div>
        <h1 className={cn("font-black uppercase tracking-wide text-slate-900 leading-tight pt-0.5", isSemExam ? "text-base" : "text-sm")}>
          Gokula Krishna College of Engineering
        </h1>
        <p className="text-[8px] font-semibold text-slate-700 leading-none">
          (Approved by AICTE, New Delhi &amp; Affiliated to JNTUA, Ananthapuramu) · OFFICE OF THE CONTROLLER OF EXAMINATIONS
        </p>
        <div className="inline-block px-2.5 py-0.5 bg-slate-100 border border-slate-500 rounded text-[8.5px] font-extrabold uppercase text-slate-900 leading-tight">
          {isSemExam
            ? `Semester Examination Seating Grid (${matrix.examSubdivision || "REGULAR"} • 1 Student / Bench)`
            : `Mid-Term Examination 2D Seating Chart (${matrix.examSubdivision || "MID_2"} • Dual-Seater Cross-Branch Pairing)`}
        </div>
        <div
          className={cn(
            "grid grid-cols-3 gap-2 text-slate-800 pt-1 font-mono border-t border-slate-300 mt-1 text-left leading-tight",
            isSemExam ? "text-[9px]" : "text-[8.5px]"
          )}
        >
          <div>
            <span className="font-bold text-slate-600 block text-[7.5px]">EXAM HALL:</span>
            <strong>Room {matrix.roomNumber} ({matrix.block && matrix.block.length <= 2 ? `Block ${matrix.block}` : matrix.block})</strong>
          </div>
          <div className="text-center">
            <span className="font-bold text-slate-600 block text-[7.5px]">ALLOCATION:</span>
            <strong>{totalOccupied} / {maxCapacity} Seated</strong>
          </div>
          <div className="text-right">
            <span className="font-bold text-slate-600 block text-[7.5px]">HALL STRUCTURE:</span>
            <strong>{totalBenches} Benches · {gridCols}×{gridRowCount} Grid</strong>
          </div>
        </div>
        {(subjectCode || subjectName || examDate || sessionTime) && (
          <div className="flex items-center justify-between text-[9px] font-mono text-slate-700 pt-1 border-t border-slate-200">
            <span>{subjectCode ? <><strong>Subject:</strong> {subjectCode}{subjectName ? ` - ${subjectName}` : ""}</> : ""}</span>
            <span>{examDate || sessionTime ? <><strong>Exam:</strong> {examDate || ""}{sessionTime ? ` (${sessionTime})` : ""}</> : ""}</span>
          </div>
        )}
      </div>

      {/* ── Room Overview & Control Bar ── */}
      <div className="bg-white border border-slate-200 p-5 rounded-2xl shadow-md print:hidden space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="px-3 py-1 rounded-xl bg-slate-100 text-amber-700 border border-slate-300 text-xs font-bold uppercase">
                Room {matrix.roomNumber}
              </span>
              <span className="text-slate-600 text-xs font-semibold px-2.5 py-0.5 rounded-lg bg-white border border-slate-200">
                {matrix.block && matrix.block.length <= 2 ? `Block ${matrix.block}` : matrix.block}
              </span>
              <span
                className={cn(
                  "px-2.5 py-0.5 rounded-full text-[11px] font-bold border whitespace-nowrap",
                  isSemExam
                    ? "bg-violet-50 text-violet-700 border-violet-200"
                    : "bg-blue-50 text-blue-700 border-[#475569]"
                )}
              >
                {isSemExam
                  ? `Semester Mode • 1 Student/Bench (${maxCapacity} Capacity)`
                  : `Mid Exam Mode • ${seatsPerBench} Students/Bench (${maxCapacity} Capacity)`}
              </span>
              <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 inline-flex items-center gap-1 whitespace-nowrap">
                <CheckCircle2 className="h-3 w-3 text-emerald-700 shrink-0" />
                {sameBranchCount === 0 ? "100% Collision-Free Mixing" : `${sameBranchCount} Branch Collisions`}
              </span>
            </div>

            <h2 className="text-xl font-bold mt-2 text-slate-900 tracking-tight flex flex-wrap items-center gap-2">
              <span>2D Seating Layout</span>
              <span className="text-xs px-2 py-0.5 rounded-md bg-slate-100 text-amber-700 border border-slate-300 font-mono whitespace-nowrap">
                {totalBenches} Benches · {gridCols}×{gridRowCount} Grid
              </span>
            </h2>
            <p className="text-xs text-slate-600 mt-0.5">
              {totalOccupied}/{maxCapacity} Assigned · {isSemExam ? "Single-Seater (1 Student / Bench)" : "Dual-Seater (Seat A & B)"}
            </p>
          </div>

          {/* Action Buttons */}
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleExportCSV}
              className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-900 border border-slate-300 text-xs font-semibold transition whitespace-nowrap"
            >
              <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-700 shrink-0" />
              <span>Export CSV</span>
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-900 border border-slate-300 text-xs font-semibold transition whitespace-nowrap"
            >
              <Printer className="h-3.5 w-3.5 text-blue-700 shrink-0" />
              <span>Print Chart</span>
            </button>
            <button
              type="button"
              onClick={() => setIsFullscreen(!isFullscreen)}
              className="p-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-600 hover:text-slate-900 border border-slate-300 transition shrink-0"
              title={isFullscreen ? "Exit Fullscreen" : "Fullscreen"}
            >
              {isFullscreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
            </button>
          </div>
        </div>

        {/* Swap Mode Notification Banner */}
        {allowManualOverride && (
          <div className="p-3 rounded-xl bg-slate-100 border border-slate-300 text-xs flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <ArrowLeftRight className="h-4 w-4 text-amber-700 shrink-0" />
              {activeSwapSource ? (
                <span>
                  <strong className="text-amber-700">Swap Mode:</strong> Selected{" "}
                  <strong>{activeSwapSource.studentRoll}</strong> (Bench {activeSwapSource.benchNumber}-{activeSwapSource.seatPosition}).{" "}
                  <span className="text-slate-600">Click target seat.</span>
                </span>
              ) : (
                <span className="text-slate-600">
                  <strong className="text-slate-900">Swap Mode:</strong> Select a student seat, then click a target seat to swap.
                </span>
              )}
            </div>
            {activeSwapSource && (
              <button
                type="button"
                onClick={() => setSwapSourceSeat(null)}
                className="px-2.5 py-1 rounded-lg bg-rose-50 text-rose-700 border border-rose-200 text-xs font-semibold hover:bg-rose-600 hover:text-white transition shrink-0 whitespace-nowrap"
              >
                Cancel
              </button>
            )}
          </div>
        )}

        {/* Swap Success Toast */}
        {swapSuccessMessage && (
          <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-700 flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700" />
            <span>{swapSuccessMessage}</span>
          </div>
        )}

        {/* Search & Department Filters */}
        <div className="flex flex-wrap items-center gap-3 pt-3 border-t border-slate-200">
          <div className="relative flex-1 min-w-[200px] max-w-xs">
            <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-600" />
            <input
              type="text"
              placeholder="Search Roll No or Name..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full pl-9 pr-7 py-1.5 rounded-xl bg-white border border-slate-200 text-xs text-slate-900 placeholder-[#6B7280] focus:outline-none focus:border-[#D4B483]"
            />
            {searchTerm && (
              <button
                onClick={() => setSearchTerm("")}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-600 hover:text-slate-900"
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
                  ? "bg-[#D4B483] text-slate-900 border-[#D4B483]"
                  : "bg-white text-slate-600 border-slate-200 hover:border-slate-300"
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
                      : "bg-white text-slate-600 border-slate-200 hover:border-slate-300"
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
          <div className="flex flex-wrap items-center gap-1 bg-white p-0.5 rounded-xl border border-slate-200 text-xs">
            <button
              type="button"
              onClick={() => setAttendanceFilter("ALL")}
              className={cn(
                "px-2 py-1 rounded-lg font-semibold transition whitespace-nowrap",
                attendanceFilter === "ALL" ? "bg-slate-100 text-slate-900" : "text-slate-600 hover:text-slate-900"
              )}
            >
              All
            </button>
            <button
              type="button"
              onClick={() => setAttendanceFilter("PRESENT")}
              className={cn(
                "px-2 py-1 rounded-lg font-semibold transition whitespace-nowrap",
                attendanceFilter === "PRESENT" ? "bg-emerald-50 text-emerald-700" : "text-slate-600 hover:text-emerald-700"
              )}
            >
              Present ({presentCount})
            </button>
            <button
              type="button"
              onClick={() => setAttendanceFilter("ABSENT")}
              className={cn(
                "px-2 py-1 rounded-lg font-semibold transition whitespace-nowrap",
                attendanceFilter === "ABSENT" ? "bg-rose-50 text-rose-700" : "text-slate-600 hover:text-rose-700"
              )}
            >
              Absent ({absentCount})
            </button>
          </div>
        </div>
      </div>

      {/* ── 2D Visual Seating Grid (BookMyShow Style) ── */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-7 shadow-lg space-y-6 print:bg-white print:border-none print:p-0 print:space-y-1 print:shadow-none">
        {/* Front Blackboard / Invigilator Supervision Desk Header */}
        <div className="relative py-3 px-6 rounded-xl bg-slate-100 border border-slate-300 text-center shadow-2xs print:bg-slate-100 print:border-slate-400 print:py-0.5 print:px-2 print:rounded print:shadow-none">
          <div className="flex items-center justify-center gap-3">
            <div className="h-0.5 w-12 sm:w-20 bg-gradient-to-r from-transparent to-[#D4B483]/60 print:hidden" />
            <div className="flex items-center gap-2">
              <span className="h-2 w-2 rounded-full bg-[#D4B483] print:hidden" />
              <span className="text-xs sm:text-sm font-bold uppercase tracking-wider text-amber-700 print:text-slate-900 print:text-[8.5px] print:leading-none">
                FRONT • BLACKBOARD &amp; INVIGILATOR DESK
              </span>
            </div>
            <div className="h-0.5 w-12 sm:w-20 bg-gradient-to-l from-transparent to-[#D4B483]/60 print:hidden" />
          </div>
          <p className="text-[10px] text-slate-600 mt-0.5 print:text-slate-600 print:text-[7px] print:mt-0 print:leading-none">
            Benches 1–{totalBenches} · {gridCols} Cols × {gridRowCount} Rows
          </p>
        </div>

        {/* Dynamic Columns × Rows Grid Container */}
        <div className="overflow-x-auto pb-2 print:overflow-visible print:pb-0">
          <div
            className={cn(
              "md:min-w-[800px] space-y-3 print:min-w-0 print:w-full",
              isSemExam ? "print:space-y-1.5" : "print:space-y-0.5"
            )}
          >
            {/* Column Labels */}
            <div
              className={cn(
                "hidden md:grid print:grid gap-4 px-2 text-center text-[11px] font-mono font-bold text-slate-600 uppercase tracking-wider print:text-slate-800 print:leading-none",
                isSemExam ? "print:gap-1.5 print:text-[9px] print:pb-0.5" : "print:gap-1 print:text-[8.5px]"
              )}
              style={{ gridTemplateColumns: `repeat(${gridCols}, minmax(0, 1fr))` }}
            >
              {Array.from({ length: gridCols }, (_, idx) => (
                <div key={idx + 1}>Column {idx + 1}</div>
              ))}
            </div>

            {/* Memoized Rows */}
            {gridRows.map(({ rowNumber, items }) => {
              const swapInRow = activeSwapSource
                ? items.some((it) => it.bench.benchNumber === activeSwapSource.benchNumber)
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
                  swapSelectedBench={swapInRow ? activeSwapSource!.benchNumber : null}
                  swapSelectedPos={swapInRow ? activeSwapSource!.seatPosition : null}
                  swapHasSource={Boolean(activeSwapSource)}
                  recentRowKeys={recentRowKeys}
                  onSeatClick={handleSeatClick}
                  onToggleAttendance={handleToggleAttendance}
                />
              );
            })}
          </div>
        </div>

        {/* ── Legend Bar ── */}
        <div className="pt-4 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600 print:border-slate-300 print:text-slate-800 print:pt-1 print:gap-2 print:text-[8.5px]">
          <div className="flex flex-wrap items-center gap-3 print:gap-2">
            <span className="font-semibold text-slate-900 print:text-slate-900">Legend:</span>
            {Object.entries(BRANCH_THEMES)
              .filter(([code]) => ["CSE", "ECE", "EEE", "MECH", "CIVIL", "MBA"].includes(code))
              .map(([code, t]) => (
                <div key={code} className="flex items-center gap-1.5">
                  <span className={cn("h-2.5 w-2.5 rounded-xs", t.bg, "border", t.border, "print:bg-slate-100 print:border-slate-400 print:h-2 print:w-2")} />
                  <span className="font-mono text-[11px] text-slate-900 print:text-slate-900 print:text-[8.5px]">{code}</span>
                </div>
              ))}
            <div className="flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-xs bg-slate-50 border border-dashed border-slate-300 print:bg-white print:border-slate-300 print:h-2 print:w-2" />
              <span className="text-[11px] print:text-slate-700 print:text-[8.5px]">
                {isSemExam ? "Empty Seat" : "Empty / Sem Buffer"}
              </span>
            </div>
            <div className="flex items-center gap-1.5 print:hidden">
              <span className="h-2.5 w-2.5 rounded-xs bg-amber-50 border border-[#D4B483]" />
              <span className="text-[11px] text-amber-700">Highlighted / Selected</span>
            </div>
          </div>

          <div className="flex items-center gap-2 font-mono text-[11px] print:text-slate-800 print:text-[8.5px]">
            <span>Total: <strong>{totalOccupied}</strong></span>
            <span>·</span>
            <span className="text-emerald-700 print:text-slate-800">Present: <strong>{presentCount}</strong></span>
            <span>·</span>
            <span className="text-rose-700 print:text-slate-800">Absent: <strong>{absentCount}</strong></span>
          </div>
        </div>

        {/* ── Official Print Verification & Signatures Block ── */}
        <div className="hidden print:block pt-1.5 border-t-2 border-slate-900 text-slate-900 space-y-1.5">
          <div className="grid grid-cols-2 gap-2 text-[8.5px] font-mono">
            <div className="p-1.5 border border-slate-300 rounded bg-slate-50">
              <span className="font-bold block text-[8px] text-slate-600 uppercase">Branch Distribution</span>
              <div className="mt-0.5 flex flex-wrap gap-x-2 gap-y-0.5 text-[8.5px] leading-tight">
                {Object.entries(departmentCounts).map(([dept, count]) => (
                  <span key={dept} className="font-semibold">
                    {dept}: {count}
                  </span>
                ))}
              </div>
            </div>
            <div className="p-1.5 border border-slate-300 rounded bg-slate-50">
              <span className="font-bold block text-[8px] text-slate-600 uppercase">Invigilation Verification</span>
              <div className="mt-0.5 space-y-0.5 text-[8.5px] leading-tight">
                <div>Present Verified: <strong>_____</strong></div>
                <div>Absent Verified: <strong>_____</strong></div>
                <div>Malpractice / Unfair Means: <strong>NIL / _____</strong></div>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-6 pt-3.5 text-center text-[9px] font-sans">
            <div className="border-t border-slate-500 pt-1">
              <p className="font-bold text-slate-900">Hall Invigilator</p>
              <p className="text-[8px] text-slate-600">Name: {invigilatorName || "____________________"}</p>
            </div>
            <div className="border-t border-slate-500 pt-1">
              <p className="font-bold text-slate-900">Reliever / Squad Officer</p>
              <p className="text-[8px] text-slate-600">Name: ____________________</p>
            </div>
            <div className="border-t border-slate-500 pt-1">
              <p className="font-bold text-slate-900">Chief Superintendent / CE</p>
              <p className="text-[8px] text-slate-600">GKCE Examination Center</p>
            </div>
          </div>

          <div className="flex items-center justify-between text-[7.5px] font-mono text-slate-500 pt-0.5 border-t border-slate-200">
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
            className="w-full max-w-md bg-white border border-slate-200 rounded-2xl p-6 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-slate-100 text-amber-700 border border-slate-300 whitespace-nowrap">
                  Candidate Dossier
                </span>
                <h3 className="text-lg font-bold text-slate-900 mt-1 truncate">
                  {hasDistinctName(selectedStudent.studentName, selectedStudent.studentRoll)
                    ? selectedStudent.studentName
                    : selectedStudent.studentRoll}
                </h3>
                {hasDistinctName(selectedStudent.studentName, selectedStudent.studentRoll) && (
                  <p className="text-xs font-mono text-amber-700">
                    {selectedStudent.studentRoll}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setSelectedStudent(null)}
                className="p-1 rounded-lg text-slate-600 hover:text-slate-900 hover:bg-slate-100 shrink-0"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs bg-white p-3 rounded-xl border border-slate-200">
              <div>
                <span className="text-slate-600 block text-[10px]">Department</span>
                <strong className="text-slate-900">{selectedStudent.departmentCode}</strong>
              </div>
              <div>
                <span className="text-slate-600 block text-[10px]">Subject</span>
                <strong className="text-slate-900 truncate block">{selectedStudent.subjectName || "Assigned Subject"}</strong>
              </div>
              <div>
                <span className="text-slate-600 block text-[10px]">Hall / Room</span>
                <strong className="text-slate-900">Room {matrix.roomNumber} ({matrix.block})</strong>
              </div>
              <div>
                <span className="text-slate-600 block text-[10px]">Desk Placement</span>
                <strong className="text-slate-900">
                  Bench {selectedStudent.benchNumber} · Seat {selectedStudent.seatNumber === 1 ? "A (Left)" : "B (Right)"}
                </strong>
              </div>
            </div>

            {selectedBenchPartner && (
              <div className="p-3 rounded-xl bg-slate-100 border border-slate-300 text-xs">
                <span className="text-slate-600 text-[10px] block">Bench Partner (Cross-Branch)</span>
                <div className="flex items-center justify-between gap-3 mt-1">
                  <div className="min-w-0 flex-1">
                    <strong className="text-slate-900 block truncate">
                      {hasDistinctName(selectedBenchPartner.studentName, selectedBenchPartner.studentRoll)
                        ? selectedBenchPartner.studentName
                        : selectedBenchPartner.studentRoll}
                    </strong>
                    {hasDistinctName(selectedBenchPartner.studentName, selectedBenchPartner.studentRoll) && (
                      <span className="text-xs font-mono text-slate-600 block">
                        {selectedBenchPartner.studentRoll}
                      </span>
                    )}
                  </div>
                  <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-blue-50 text-blue-700 border border-[#475569] shrink-0 whitespace-nowrap">
                    {selectedBenchPartner.departmentCode}
                  </span>
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
              <span className="text-xs text-slate-600">
                Attendance:{" "}
                <strong className={selectedStudent.isPresent !== false ? "text-emerald-700" : "text-rose-700"}>
                  {selectedStudent.isPresent !== false ? "Present" : "Absent"}
                </strong>
              </span>
              <button
                type="button"
                onClick={(e) => handleToggleAttendance(e, selectedStudent)}
                className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-xs font-semibold text-slate-900 border border-slate-300 transition whitespace-nowrap"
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
