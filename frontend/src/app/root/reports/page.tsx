"use client";

import React, { useState, useEffect, useCallback, useMemo } from "react";
import { Printer, ChevronLeft, ChevronRight, Loader2 } from "lucide-react";
import {
  api,
  ApiDoorNoticeReport,
  ApiInvigilator,
  ApiRoom,
  ApiExam,
  ApiRoomRollRangesReport,
  isAbortError,
  mapApiMatrixToRoomMatrix,
} from "@/lib/api";
import { RoomSeatingMatrix } from "@/types";
import { RoomSeatingGrid } from "@/components/seating/RoomSeatingGrid";
import { useToast } from "@/components/ui/ToastProvider";
import { matchesAssignedRoom } from "@/lib/utils";

type ReportTab = "ROOM" | "RANGES" | "GRID" | "INVIGILATOR" | "DESK_SLIPS";

const REPORT_TABS: { id: ReportTab; label: string }[] = [
  { id: "ROOM", label: "Door Notice" },
  { id: "RANGES", label: "Room Roll Ranges" },
  { id: "GRID", label: "Seating Grid" },
  { id: "INVIGILATOR", label: "Invigilator Roster" },
  { id: "DESK_SLIPS", label: "Desk Slips" },
];

function formatSeatingNoticeTitle(examType?: string, examSubdivision?: string): string {
  if (examType === "SEM" || examSubdivision === "REGULAR" || examSubdivision === "SUPPLEMENTARY") {
    const subLabel =
      examSubdivision === "SUPPLEMENTARY"
        ? "Supplementary "
        : examSubdivision === "REGULAR"
        ? "Regular "
        : "";
    return `Semester ${subLabel}Examination Seating Notice (Single-Seater Policy • 1 Student / Bench)`;
  }
  const subLabel =
    examSubdivision === "MID_1" ? "Mid-1 " : examSubdivision === "MID_2" ? "Mid-2 " : "Mid ";
  return `${subLabel}Examination Seating Notice (Dual-Seater Policy • 2 Students / Bench)`;
}

function formatBlockLabel(block?: string): string {
  if (!block) return "";
  return block.length <= 2 ? `Block ${block}` : block;
}

function hasDistinctName(name?: string, roll?: string): boolean {
  const n = (name || "").trim();
  const r = (roll || "").trim();
  return Boolean(n && n.toUpperCase() !== r.toUpperCase());
}

function DoorNoticeTable({
  notice,
  emptyMessage,
}: {
  notice: ApiDoorNoticeReport | null;
  emptyMessage?: string;
}) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[600px] text-left border-collapse text-xs">
        <thead>
          <tr className="border-b-2 border-slate-200 bg-slate-100 font-bold text-slate-900">
            <th className="py-2.5 px-3 border border-slate-200 whitespace-nowrap">Bench No</th>
            <th className="py-2.5 px-3 border border-slate-200 whitespace-nowrap">Seat</th>
            <th className="py-2.5 px-3 border border-slate-200 whitespace-nowrap">Roll Number</th>
            <th className="py-2.5 px-3 border border-slate-200">Student Name</th>
            <th className="py-2.5 px-3 border border-slate-200 whitespace-nowrap">Branch</th>
            <th className="py-2.5 px-3 border border-slate-200 text-center whitespace-nowrap">Invigilator Sign</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-200">
          {notice && notice.students.length > 0 ? (
            notice.students.map((st, i) => (
              <tr key={`${st.roll_number}-${i}`} className="hover:bg-slate-50/80">
                <td className="py-2 px-3 border border-slate-200 font-bold text-slate-900 whitespace-nowrap">
                  Bench {String(st.bench_number).padStart(2, "0")}
                </td>
                <td className="py-2 px-3 border border-slate-200 font-mono whitespace-nowrap">
                  Seat {String(st.seat_number).padStart(2, "0")}
                </td>
                <td className="py-2 px-3 border border-slate-200 font-mono font-bold text-slate-900 whitespace-nowrap">
                  {st.roll_number}
                </td>
                <td className="py-2 px-3 border border-slate-200">
                  {hasDistinctName(st.name, st.roll_number) ? st.name : "—"}
                </td>
                <td className="py-2 px-3 border border-slate-200 font-semibold text-amber-700 whitespace-nowrap">
                  {st.department}
                </td>
                <td className="py-2 px-3 border border-slate-200 text-center text-slate-500 whitespace-nowrap">
                  ___________
                </td>
              </tr>
            ))
          ) : (
            <tr>
              <td colSpan={6} className="py-8 text-center text-slate-500">
                {emptyMessage || "No candidates allocated to this room."}
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

function DeskSlipCards({
  roomNumber,
  students,
  printStyle = false,
}: {
  roomNumber: string;
  students: ApiDoorNoticeReport["students"];
  printStyle?: boolean;
}) {
  return (
    <div className={printStyle ? "grid grid-cols-4 gap-3 text-xs" : "grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs"}>
      {students.map((st, idx) => (
        <div
          key={`${st.roll_number}-${idx}`}
          className={`p-3 rounded-xl border space-y-1 text-center break-inside-avoid print:break-inside-avoid min-w-0 flex flex-col justify-between ${
            printStyle
              ? "border-slate-400"
              : "border-slate-200 bg-white hover:border-[#D4B483] shadow-2xs print:bg-white"
          }`}
        >
          <div className={`text-[10px] font-bold ${printStyle ? "" : "text-slate-500"}`}>
            GKCE EXAM CELL
          </div>
          <div className={`text-sm font-extrabold ${printStyle ? "" : "text-amber-700"}`}>
            Room {roomNumber} • Bench {st.bench_number}
          </div>
          <div className={`font-bold ${printStyle ? "" : "text-slate-900"}`}>Authorized Pass</div>
          <div className={`font-mono font-bold text-xs ${printStyle ? "" : "text-slate-900"}`}>
            {st.roll_number} ({st.department})
          </div>
          {hasDistinctName(st.name, st.roll_number) && (
            <div className={`text-[11px] font-medium truncate ${printStyle ? "" : "text-slate-600"}`}>
              {st.name}
            </div>
          )}
          <div className={`text-[10px] font-mono ${printStyle ? "" : "text-slate-600"}`}>
            Seat {String(st.seat_number).padStart(2, "0")}
          </div>
        </div>
      ))}
    </div>
  );
}

export default function RootReportsPage() {
  const { toast } = useToast();
  const [activeReport, setActiveReport] = useState<ReportTab>("ROOM");
  const [rooms, setRooms] = useState<ApiRoom[]>([]);
  const [exams, setExams] = useState<ApiExam[]>([]);
  const [selectedRoomId, setSelectedRoomId] = useState<number | null>(null);
  const [selectedExamId, setSelectedExamId] = useState<number | null>(null);
  const [doorNoticeState, setDoorNoticeState] = useState<{
    key: string;
    data: ApiDoorNoticeReport | null;
  } | null>(null);
  const [invigilatorsState, setInvigilatorsState] = useState<{
    key: string;
    data: ApiInvigilator[];
  } | null>(null);
  const [gridMatrix, setGridMatrix] = useState<RoomSeatingMatrix | null>(null);
  const [roomRangesState, setRoomRangesState] = useState<{
    examId: number;
    data: ApiRoomRollRangesReport | null;
  } | null>(null);
  const [isLoadingGrid, setIsLoadingGrid] = useState<boolean>(false);
  const [batchNotices, setBatchNotices] = useState<ApiDoorNoticeReport[]>([]);
  const [isBatchLoading, setIsBatchLoading] = useState<boolean>(false);
  const [isBatchPrinting, setIsBatchPrinting] = useState<boolean>(false);

  // Load initial rooms and exams
  useEffect(() => {
    let cancelled = false;
    async function loadMeta() {
      try {
        const [rmList, exList] = await Promise.all([
          api.rooms.list(),
          api.exams.list(),
        ]);
        if (cancelled) return;
        const assignedExams = exList.filter(
          (ex) => (ex.allocated_students_count ?? 0) > 0 || ex.status === "ACTIVE"
        );
        setRooms(rmList);
        setExams(assignedExams);

        if (rmList.length > 0) setSelectedRoomId(rmList[0].id);
        if (assignedExams.length > 0) setSelectedExamId(assignedExams[0].id);
      } catch (err) {
        if (!cancelled) {
          toast({
            title: "Failed to Load Report Parameters",
            description: err instanceof Error ? err.message : "Could not load rooms or exams.",
            variant: "error",
          });
        }
      }
    }
    loadMeta();
    return () => {
      cancelled = true;
    };
  }, [toast]);

  const noticeScopeKey =
    selectedRoomId && selectedExamId ? `${selectedRoomId}:${selectedExamId}` : "";
  const doorNotice =
    noticeScopeKey && doorNoticeState?.key === noticeScopeKey ? doorNoticeState.data : null;

  // Fetch door notice when room or exam changes (cancels stale requests on rapid switches)
  useEffect(() => {
    if (!selectedRoomId || !selectedExamId) return;
    const key = `${selectedRoomId}:${selectedExamId}`;
    const controller = new AbortController();
    async function loadNotice() {
      try {
        const notice = await api.allocation.getDoorNotice(
          selectedRoomId!,
          selectedExamId!,
          controller.signal
        );
        if (!controller.signal.aborted) {
          setDoorNoticeState({ key, data: notice });
        }
      } catch (err) {
        if (controller.signal.aborted || isAbortError(err)) return;
        setDoorNoticeState({ key, data: null });
        toast({
          title: "Door Notice Unavailable",
          description: err instanceof Error ? err.message : "Could not load door notice for this room.",
          variant: "warning",
        });
      }
    }
    loadNotice();
    return () => controller.abort();
  }, [selectedRoomId, selectedExamId, toast]);

  // Fetch 2D Seating Grid Matrix when in GRID mode
  useEffect(() => {
    if (!selectedRoomId || !selectedExamId || activeReport !== "GRID") return;
    const controller = new AbortController();
    async function loadGrid() {
      setIsLoadingGrid(true);
      try {
        const apiMatrix = await api.allocation.getRoomMatrix(
          selectedRoomId!,
          selectedExamId!,
          controller.signal
        );
        if (!controller.signal.aborted) {
          setGridMatrix(mapApiMatrixToRoomMatrix(apiMatrix, selectedExamId!));
        }
      } catch (err) {
        if (controller.signal.aborted || isAbortError(err)) return;
        setGridMatrix(null);
        toast({
          title: "Seating Grid Unavailable",
          description: err instanceof Error ? err.message : "Could not load room seating matrix.",
          variant: "warning",
        });
      } finally {
        if (!controller.signal.aborted) {
          setIsLoadingGrid(false);
        }
      }
    }
    loadGrid();
    return () => controller.abort();
  }, [selectedRoomId, selectedExamId, activeReport, toast]);

  const roomRanges =
    selectedExamId && roomRangesState?.examId === selectedExamId ? roomRangesState.data : null;

  useEffect(() => {
    if (!selectedExamId || activeReport !== "RANGES") return;
    const examId = selectedExamId;
    const controller = new AbortController();
    api.allocation
      .getRoomRanges({ exam_id: examId }, controller.signal)
      .then((res) => {
        if (!controller.signal.aborted) setRoomRangesState({ examId, data: res });
      })
      .catch((err) => {
        if (!controller.signal.aborted && !isAbortError(err)) {
          setRoomRangesState({ examId, data: null });
        }
      });
    return () => controller.abort();
  }, [selectedExamId, activeReport]);

  const selectedExam = useMemo(
    () => exams.find((e) => e.id === selectedExamId) ?? null,
    [exams, selectedExamId]
  );

  const invigilatorScopeKey = selectedExam
    ? `${selectedExam.exam_date}__${selectedExam.session}`
    : "";
  const invigilators = useMemo(
    () =>
      invigilatorScopeKey && invigilatorsState?.key === invigilatorScopeKey
        ? invigilatorsState.data
        : [],
    [invigilatorScopeKey, invigilatorsState]
  );

  // Refetch session-scoped invigilators whenever the selected exam changes
  useEffect(() => {
    if (!selectedExam) return;
    const key = `${selectedExam.exam_date}__${selectedExam.session}`;
    let cancelled = false;
    api.invigilators
      .list({
        exam_date: selectedExam.exam_date,
        session: selectedExam.session,
      })
      .then((list) => {
        if (!cancelled) setInvigilatorsState({ key, data: list });
      })
      .catch((err) => {
        if (!cancelled && !isAbortError(err)) {
          setInvigilatorsState({ key, data: [] });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [selectedExam]);

  const selectedRoom = useMemo(
    () => rooms.find((r) => r.id === selectedRoomId) ?? null,
    [rooms, selectedRoomId]
  );

  const currentRoomIdx = useMemo(
    () => rooms.findIndex((r) => r.id === selectedRoomId),
    [rooms, selectedRoomId]
  );

  const gridInvigilatorName = useMemo(() => {
    if (!selectedRoom) return undefined;
    const inv = invigilators.find((i) => matchesAssignedRoom(i.assigned_room, selectedRoom));
    return inv ? `${inv.name} (${inv.department_code || "Faculty"})` : undefined;
  }, [invigilators, selectedRoom]);

  const handlePrevRoom = useCallback(() => {
    if (currentRoomIdx > 0) {
      setSelectedRoomId(rooms[currentRoomIdx - 1].id);
    }
  }, [currentRoomIdx, rooms]);

  const handleNextRoom = useCallback(() => {
    if (currentRoomIdx >= 0 && currentRoomIdx < rooms.length - 1) {
      setSelectedRoomId(rooms[currentRoomIdx + 1].id);
    }
  }, [currentRoomIdx, rooms]);

  // Left/Right arrow keyboard room navigation
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (activeReport === "INVIGILATOR") return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        handlePrevRoom();
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        handleNextRoom();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [activeReport, handlePrevRoom, handleNextRoom]);

  useEffect(() => {
    const handleAfterPrint = () => setIsBatchPrinting(false);
    window.addEventListener("afterprint", handleAfterPrint);
    return () => window.removeEventListener("afterprint", handleAfterPrint);
  }, []);

  const handlePrint = () => {
    setIsBatchPrinting(false);
    window.print();
  };

  const handlePrintAllAllocatedRooms = async () => {
    if (!selectedExamId || rooms.length === 0) return;
    setIsBatchLoading(true);
    try {
      const summary = await api.allocation
        .getSummary(undefined, { exam_id: selectedExamId })
        .catch(() => null);
      const occupancyMap = summary?.room_occupancy;
      const occupiedIds = occupancyMap
        ? rooms.filter((r) => (occupancyMap[r.id] || 0) > 0)
        : [];
      const targetRooms = occupiedIds.length > 0 ? occupiedIds : rooms;

      const results = await Promise.all(
        targetRooms.map((rm) =>
          api.allocation.getDoorNotice(rm.id, selectedExamId).catch(() => null)
        )
      );
      const populated = results.filter(
        (n): n is ApiDoorNoticeReport => Boolean(n && n.students && n.students.length > 0)
      );

      if (populated.length === 0) {
        toast({
          title: "No Allocated Rooms Found",
          description: "No rooms have seating allocations for this exam.",
          variant: "warning",
        });
        return;
      }

      setBatchNotices(populated);
      setIsBatchPrinting(true);
      setTimeout(() => window.print(), 150);
    } catch (err) {
      toast({
        title: "Batch Print Failed",
        description: err instanceof Error ? err.message : "Could not gather room notices.",
        variant: "error",
      });
      setIsBatchPrinting(false);
    } finally {
      setIsBatchLoading(false);
    }
  };

  const noticeTitle = formatSeatingNoticeTitle(
    doorNotice?.exam_type || selectedExam?.exam_type,
    doorNotice?.exam_subdivision || selectedExam?.exam_subdivision
  );

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 print:hidden">
        <h1 className="text-2xl font-black tracking-tight text-slate-900 whitespace-nowrap">
          Reports &amp; Printouts
        </h1>

        <div className="flex flex-wrap items-center sm:justify-end gap-2.5 w-full sm:w-auto shrink-0">
          {(activeReport === "ROOM" || activeReport === "DESK_SLIPS") && (
            <button
              type="button"
              onClick={handlePrintAllAllocatedRooms}
              disabled={isBatchLoading || !selectedExamId || rooms.length === 0}
              className="apple-btn-secondary h-10 flex items-center justify-center gap-2 px-4 rounded-2xl text-xs font-semibold shadow-sm transition touch-target w-full sm:w-auto whitespace-nowrap disabled:opacity-50"
            >
              {isBatchLoading ? (
                <Loader2 className="h-4 w-4 animate-spin text-amber-700 shrink-0" />
              ) : (
                <Printer className="h-4 w-4 text-amber-700 shrink-0" />
              )}
              <span>{isBatchLoading ? "Preparing Batch..." : "Print All Allocated Rooms"}</span>
            </button>
          )}
          <button
            onClick={handlePrint}
            className="apple-btn-primary h-10 flex items-center justify-center gap-2 px-5 rounded-2xl text-xs font-semibold shadow-sm transition touch-target w-full sm:w-auto whitespace-nowrap"
          >
            <Printer className="h-4 w-4 shrink-0" />
            <span>Print Document</span>
          </button>
        </div>
      </div>

      {/* Selectors Bar */}
      <div className="flex flex-col md:flex-row md:items-end gap-4 apple-glass-card p-4 sm:p-5 rounded-3xl print:hidden">
        <div className="w-full md:flex-1 min-w-0">
          <label className="text-[11px] font-bold text-slate-600 uppercase tracking-tight block mb-1.5">
            Examination
          </label>
          <select
            value={selectedExamId || ""}
            onChange={(e) => setSelectedExamId(Number(e.target.value))}
            className="w-full h-9 px-3.5 rounded-2xl border border-slate-200 bg-white backdrop-blur-md text-xs font-semibold text-slate-900 truncate focus:outline-none focus:ring-2 focus:ring-[#D4B483]/20 focus:border-[#D4B483] shadow-2xs transition"
          >
            {exams.map((ex) => (
              <option key={ex.id} value={ex.id}>
                {ex.subject_code} - {ex.subject_name} • {ex.exam_date} ({ex.session}) • {ex.exam_type || "MID"}-{ex.exam_subdivision || "1"}
              </option>
            ))}
          </select>
        </div>

        {activeReport !== "INVIGILATOR" && (
          <div className="w-full md:w-auto shrink-0">
            <label className="text-[11px] font-bold text-slate-600 uppercase tracking-tight block mb-1.5">
              Room / Hall
            </label>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={handlePrevRoom}
                disabled={currentRoomIdx <= 0}
                aria-label="Previous Room"
                title="Previous Room (Left Arrow)"
                className="h-9 w-9 flex items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-600 hover:text-slate-900 hover:border-[#D4B483] disabled:opacity-35 transition shrink-0"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <select
                value={selectedRoomId || ""}
                onChange={(e) => setSelectedRoomId(Number(e.target.value))}
                className="flex-1 md:flex-none min-w-[160px] max-w-full md:max-w-[260px] h-9 px-3.5 rounded-2xl border border-slate-200 bg-white backdrop-blur-md text-xs font-semibold text-slate-900 truncate focus:outline-none focus:ring-2 focus:ring-[#D4B483]/20 focus:border-[#D4B483] shadow-2xs transition"
              >
                {rooms.map((rm) => (
                  <option key={rm.id} value={rm.id}>
                    Room {rm.room_number} ({formatBlockLabel(rm.block)})
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={handleNextRoom}
                disabled={currentRoomIdx < 0 || currentRoomIdx >= rooms.length - 1}
                aria-label="Next Room"
                title="Next Room (Right Arrow)"
                className="h-9 w-9 flex items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-600 hover:text-slate-900 hover:border-[#D4B483] disabled:opacity-35 transition shrink-0"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Report Selection Segmented Control */}
      <div className="print:hidden py-1">
        <div className="flex flex-wrap items-center gap-1 p-1 rounded-2xl border border-slate-200 bg-slate-100 w-full sm:w-fit">
          {REPORT_TABS.map((tab) => (
            <button
              key={tab.id}
              onClick={() => setActiveReport(tab.id)}
              className={`h-9 flex items-center px-3.5 rounded-xl text-xs transition-all whitespace-nowrap ${
                activeReport === tab.id
                  ? "apple-segmented-item-active"
                  : "apple-segmented-item-inactive"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Printable Sheet Canvas */}
      <div className={`min-w-0 overflow-hidden rounded-3xl border border-slate-200 apple-glass-card p-4 sm:p-8 shadow-sm print:border-none print:shadow-none print:p-0 print:bg-white ${isBatchPrinting ? "print:hidden" : ""}`}>
        {exams.length === 0 ? (
          <div className="py-16 text-center text-xs text-slate-500 space-y-1.5">
            <div className="text-sm font-bold text-slate-900">
              No Assigned Examinations Found
            </div>
            <p className="max-w-md mx-auto text-slate-600">
              Schedule and allocate an examination in Seating Allocation first. Reports, subject details, and printouts will appear here automatically once assigned.
            </p>
          </div>
        ) : activeReport === "RANGES" && (
          <div className="space-y-6">
            <div className="text-center border-b-2 border-[#D4B483] pb-4 space-y-1">
              <h2 className="text-lg font-black tracking-wide uppercase text-slate-900">
                Gokula Krishna College of Engineering
              </h2>
              <p className="text-xs font-bold text-slate-600">
                OFFICE OF THE CONTROLLER OF EXAMINATIONS
              </p>
              <h3 className="text-sm font-extrabold text-amber-700 mt-2 uppercase">
                Room-Wise Roll Number Range Report (From → End Number)
              </h3>
              <div className="flex flex-wrap justify-center gap-x-6 gap-y-1 text-xs text-slate-600 pt-2 font-mono">
                {selectedExam && (
                  <>
                    <span><strong>Subject:</strong> {selectedExam.subject_code} - {selectedExam.subject_name}</span>
                    <span><strong>Date:</strong> {selectedExam.exam_date}</span>
                    <span><strong>Session:</strong> {selectedExam.session} ({selectedExam.start_time} – {selectedExam.end_time})</span>
                  </>
                )}
                <span><strong>Total Rooms:</strong> {roomRanges?.total_rooms ?? 0}</span>
                <span><strong>Total Seated:</strong> {roomRanges?.total_students ?? 0}</span>
              </div>
            </div>

            {roomRanges && roomRanges.rooms.length > 0 ? (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[640px] text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b-2 border-slate-200 bg-slate-100 font-bold text-slate-900">
                      <th className="py-2.5 px-3 border border-slate-200">Room</th>
                      <th className="py-2.5 px-3 border border-slate-200">Block</th>
                      <th className="py-2.5 px-3 border border-slate-200">Branch &amp; Section</th>
                      <th className="py-2.5 px-3 border border-slate-200">From Roll Number</th>
                      <th className="py-2.5 px-3 border border-slate-200">End Roll Number</th>
                      <th className="py-2.5 px-3 border border-slate-200 text-right">Students</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {roomRanges.rooms.map((rm) =>
                      rm.groups.map((grp, idx) => (
                        <tr key={`${rm.room_id}-${grp.branch}-${grp.year}-${grp.section}`} className="hover:bg-slate-50/80">
                          {idx === 0 && (
                            <>
                              <td
                                rowSpan={rm.groups.length}
                                className="py-2 px-3 border border-slate-200 font-bold text-slate-900 align-top whitespace-nowrap bg-white"
                              >
                                Room {rm.room_number}
                                <div className="text-[10px] font-normal text-slate-500">
                                  Total: {rm.total_students}
                                </div>
                              </td>
                              <td
                                rowSpan={rm.groups.length}
                                className="py-2 px-3 border border-slate-200 text-slate-600 align-top whitespace-nowrap bg-white"
                              >
                                {formatBlockLabel(rm.block)}
                              </td>
                            </>
                          )}
                          <td className="py-2 px-3 border border-slate-200 font-semibold text-slate-800 whitespace-nowrap">
                            {grp.branch} • Year {grp.year} • Sec {grp.section}
                          </td>
                          <td className="py-2 px-3 border border-slate-200 font-mono font-bold text-emerald-700 whitespace-nowrap">
                            {grp.from_roll}
                          </td>
                          <td className="py-2 px-3 border border-slate-200 font-mono font-bold text-amber-700 whitespace-nowrap">
                            {grp.to_roll}
                          </td>
                          <td className="py-2 px-3 border border-slate-200 font-mono text-right font-bold text-slate-900 whitespace-nowrap">
                            {grp.count}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="py-10 text-center text-xs text-slate-500">
                No seating allocations found for this examination session.
              </div>
            )}
          </div>
        )}

        {exams.length > 0 && activeReport === "ROOM" && (
          doorNotice && doorNotice.students.length > 0 ? (
            <div className="space-y-6">
              {/* Academic Header for Door Notice */}
              <div className="text-center border-b-2 border-[#D4B483] pb-4 space-y-1">
                <h2 className="text-lg font-black tracking-wide uppercase text-slate-900">
                  {doorNotice.institution_name}
                </h2>
                <p className="text-xs font-bold text-slate-600">
                  OFFICE OF THE CONTROLLER OF EXAMINATIONS
                </p>
                <h3 className="text-sm font-extrabold text-amber-700 mt-2 uppercase">
                  {noticeTitle}
                </h3>
                <div className="flex flex-wrap justify-center gap-x-6 gap-y-1 text-xs text-slate-600 pt-2 font-mono">
                  <span><strong>Subject:</strong> {doorNotice.subject_code} - {doorNotice.subject_name}</span>
                  <span><strong>Date:</strong> {doorNotice.exam_date}</span>
                  <span><strong>Session:</strong> {doorNotice.time_slot}</span>
                  <span><strong>Hall:</strong> Room {doorNotice.room_number} ({formatBlockLabel(doorNotice.block)})</span>
                </div>
              </div>

              <DoorNoticeTable notice={doorNotice} />

              {/* Signature Block */}
              <div className="pt-8 grid grid-cols-1 sm:grid-cols-3 gap-6 justify-items-center text-xs text-slate-600">
                <div className="text-center w-48">
                  <div className="h-10" />
                  <div className="font-bold border-t border-slate-400 pt-1">Invigilator Signature</div>
                </div>
                <div className="text-center w-48">
                  <div className="h-10" />
                  <div className="font-bold border-t border-slate-400 pt-1">Chief Superintendent</div>
                </div>
                <div className="text-center w-48">
                  <div className="h-10" />
                  <div className="font-bold border-t border-slate-400 pt-1">
                    {doorNotice.chief_superintendent_signature || "Controller of Examinations"}
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <div className="py-16 text-center text-xs text-slate-500 space-y-1.5">
              <div className="text-sm font-bold text-slate-900">
                No Door Notice Available
              </div>
              <p className="max-w-md mx-auto text-slate-600">
                Room {selectedRoom?.room_number || "---"} has no allocated candidates for {selectedExam?.subject_code || "this exam"}.
              </p>
            </div>
          )
        )}

        {exams.length > 0 && activeReport === "GRID" && (
          <div>
            {isLoadingGrid ? (
              <div className="py-16 text-center text-xs text-slate-600 space-y-2">
                <div className="inline-block h-6 w-6 rounded-full border-2 border-[#D4B483] border-t-transparent animate-spin" />
                <p>Loading seating layout for Room {selectedRoom?.room_number}...</p>
              </div>
            ) : gridMatrix && gridMatrix.allocatedCount > 0 ? (
              <RoomSeatingGrid
                matrix={gridMatrix}
                interactive={false}
                invigilatorName={gridInvigilatorName}
                examDate={selectedExam?.exam_date}
                sessionTime={selectedExam ? `${selectedExam.start_time} - ${selectedExam.end_time}` : undefined}
                subjectCode={selectedExam?.subject_code}
                subjectName={selectedExam?.subject_name}
              />
            ) : (
              <div className="py-16 text-center text-xs text-slate-500 space-y-1.5">
                <div className="text-sm font-bold text-slate-900">
                  No Seating Allocation Found
                </div>
                <p className="max-w-md mx-auto text-slate-600">
                  Room {selectedRoom?.room_number || "---"} has no allocated candidates for this exam session.
                </p>
              </div>
            )}
          </div>
        )}

        {exams.length > 0 && activeReport === "INVIGILATOR" && (
          <div className="space-y-6">
            <div className="text-center border-b-2 border-[#D4B483] pb-4 space-y-1">
              <h2 className="text-lg font-black uppercase text-slate-900">
                Gokula Krishna College of Engineering
              </h2>
              <h3 className="text-sm font-extrabold text-amber-700">
                DAILY INVIGILATION DUTY ROSTER
              </h3>
              <p className="text-xs text-slate-600 font-mono">
                {selectedExam
                  ? `${selectedExam.subject_code} - ${selectedExam.subject_name} • ${selectedExam.exam_date} • ${selectedExam.session} (${selectedExam.start_time} – ${selectedExam.end_time}) • ${selectedExam.exam_type || "MID"}`
                  : "Examination Duty Roster"}
              </p>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full min-w-[550px] text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-100 font-bold border-b border-slate-200">
                    <th className="p-3">Faculty Name</th>
                    <th className="p-3 whitespace-nowrap">Employee ID</th>
                    <th className="p-3 whitespace-nowrap">Department</th>
                    <th className="p-3 whitespace-nowrap">Assigned Duty</th>
                    <th className="p-3 text-center whitespace-nowrap">Faculty Signature</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {invigilators.filter((inv) => inv.assigned_room && inv.assigned_room !== "Unassigned").length > 0 ? (
                    invigilators
                      .filter((inv) => inv.assigned_room && inv.assigned_room !== "Unassigned")
                      .map((inv) => (
                        <tr key={inv.id}>
                          <td className="p-3 font-bold text-slate-900">{inv.name}</td>
                          <td className="p-3 font-mono whitespace-nowrap">{inv.faculty_id}</td>
                          <td className="p-3 whitespace-nowrap">{inv.department_code || "---"}</td>
                          <td className="p-3 font-bold text-amber-700 whitespace-nowrap">
                            {inv.assigned_room}
                          </td>
                          <td className="p-3 text-slate-500 text-center whitespace-nowrap">___________</td>
                        </tr>
                      ))
                  ) : (
                    <tr>
                      <td colSpan={5} className="p-8 text-center text-slate-500">
                        No invigilator duties assigned for this examination yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {exams.length > 0 && activeReport === "DESK_SLIPS" && (
          <div className="space-y-6">
            <div className="text-center pb-2">
              <h3 className="text-sm font-bold text-slate-900">
                Student Desk Slips {doorNotice?.room_number ? `— Room ${doorNotice.room_number}` : ""}
              </h3>
            </div>

            {doorNotice && doorNotice.students.length > 0 ? (
              <DeskSlipCards roomNumber={doorNotice.room_number} students={doorNotice.students} />
            ) : (
              <div className="p-8 text-center text-slate-500 text-xs">
                No desk slips to display.
              </div>
            )}
          </div>
        )}
      </div>

      {/* Batch Printable All-Rooms Container */}
      {isBatchPrinting && batchNotices.length > 0 && (
        <div className="hidden print:block bg-white text-black">
          {batchNotices.map((notice, nIdx) => (
            <div
              key={`${notice.room_number}-${nIdx}`}
              className={nIdx < batchNotices.length - 1 ? "print:break-after-page pb-6" : "pb-6"}
            >
              {activeReport === "DESK_SLIPS" ? (
                <div className="space-y-4">
                  <div className="text-center pb-2 border-b border-slate-400">
                    <h2 className="text-base font-black uppercase">
                      {notice.institution_name || "Gokula Krishna College of Engineering"}
                    </h2>
                    <h3 className="text-sm font-bold">
                      Student Desk Slips — Room {notice.room_number} ({notice.subject_code})
                    </h3>
                  </div>
                  <DeskSlipCards
                    roomNumber={notice.room_number}
                    students={notice.students}
                    printStyle={true}
                  />
                </div>
              ) : (
                <div className="space-y-5">
                  <div className="text-center border-b-2 border-slate-800 pb-3 space-y-1">
                    <h2 className="text-lg font-black tracking-wide uppercase">
                      {notice.institution_name || "Gokula Krishna College of Engineering"}
                    </h2>
                    <p className="text-xs font-bold">OFFICE OF THE CONTROLLER OF EXAMINATIONS</p>
                    <h3 className="text-sm font-extrabold uppercase">
                      {formatSeatingNoticeTitle(notice.exam_type, notice.exam_subdivision)}
                    </h3>
                    <div className="flex flex-wrap justify-center gap-x-5 gap-y-1 text-xs pt-1 font-mono">
                      <span><strong>Subject:</strong> {notice.subject_code} - {notice.subject_name}</span>
                      <span><strong>Date:</strong> {notice.exam_date}</span>
                      <span><strong>Session:</strong> {notice.time_slot}</span>
                      <span><strong>Hall:</strong> Room {notice.room_number}</span>
                    </div>
                  </div>
                  <DoorNoticeTable notice={notice} />
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
