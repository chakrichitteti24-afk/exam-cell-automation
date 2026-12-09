"use client";

import React, { useState, useEffect, useCallback } from "react";
import { Printer, ChevronLeft, ChevronRight, Loader2 } from "lucide-react";
import {
  api,
  ApiDoorNoticeReport,
  ApiInvigilator,
  ApiRoom,
  ApiExam,
  isAbortError,
  mapApiMatrixToRoomMatrix,
} from "@/lib/api";
import { RoomSeatingMatrix } from "@/types";
import { RoomSeatingGrid } from "@/components/seating/RoomSeatingGrid";
import { useToast } from "@/components/ui/ToastProvider";
import { matchesAssignedRoom } from "@/lib/utils";

export default function RootReportsPage() {
  const { toast } = useToast();
  const [activeReport, setActiveReport] = useState<"ROOM" | "GRID" | "INVIGILATOR" | "DESK_SLIPS">("ROOM");
  const [rooms, setRooms] = useState<ApiRoom[]>([]);
  const [exams, setExams] = useState<ApiExam[]>([]);
  const [selectedRoomId, setSelectedRoomId] = useState<number | null>(null);
  const [selectedExamId, setSelectedExamId] = useState<number | null>(null);
  const [doorNotice, setDoorNotice] = useState<ApiDoorNoticeReport | null>(null);
  const [invigilators, setInvigilators] = useState<ApiInvigilator[]>([]);
  const [gridMatrix, setGridMatrix] = useState<RoomSeatingMatrix | null>(null);
  const [isLoadingGrid, setIsLoadingGrid] = useState<boolean>(false);
  const [batchNotices, setBatchNotices] = useState<ApiDoorNoticeReport[]>([]);
  const [isBatchLoading, setIsBatchLoading] = useState<boolean>(false);
  const [isBatchPrinting, setIsBatchPrinting] = useState<boolean>(false);

  // Load initial rooms and exams
  useEffect(() => {
    async function loadMeta() {
      try {
        const [rmList, exList, invList] = await Promise.all([
          api.rooms.list(),
          api.exams.list(),
          api.invigilators.list(),
        ]);
        setRooms(rmList);
        setExams(exList);
        setInvigilators(invList);

        if (rmList.length > 0) setSelectedRoomId(rmList[0].id);
        if (exList.length > 0) setSelectedExamId(exList[0].id);
      } catch (err) {
        toast({
          title: "Failed to Load Report Parameters",
          description: err instanceof Error ? err.message : "Could not load rooms or exams.",
          variant: "error",
        });
      }
    }
    loadMeta();
  }, [toast]);

  // Fetch door notice when room or exam changes (cancels stale requests on rapid switches)
  useEffect(() => {
    if (!selectedRoomId || !selectedExamId) return;
    const controller = new AbortController();
    async function loadNotice() {
      try {
        const notice = await api.allocation.getDoorNotice(
          selectedRoomId!,
          selectedExamId!,
          controller.signal
        );
        if (!controller.signal.aborted) {
          setDoorNotice(notice);
        }
      } catch (err) {
        if (controller.signal.aborted || isAbortError(err)) return;
        setDoorNotice(null);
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
    if (!selectedRoomId || !selectedExamId) return;
    if (activeReport !== "GRID") return;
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

  const currentRoomIdx = rooms.findIndex((r) => r.id === selectedRoomId);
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
    const handleAfterPrint = () => {
      setIsBatchPrinting(false);
    };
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
          description: "Run the seating engine for this exam before batch printing.",
          variant: "warning",
        });
        return;
      }

      setBatchNotices(populated);
      setIsBatchPrinting(true);
      setTimeout(() => {
        window.print();
      }, 150);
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

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 print:hidden">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-2xl font-black tracking-tight text-[#F3F4F6]">
              Reports &amp; Official Printouts
            </h1>
            <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-[#232730] text-[#D4B483] border border-[#3F4756] shadow-2xs whitespace-nowrap shrink-0">
              Live Database
            </span>
          </div>
          <p className="text-xs text-[#9CA3AF] mt-1">
            Generate and print authentic examination hall door notices, 2D visual seating grids, student desk slips, and invigilator duty rosters.
          </p>
        </div>

        <div className="flex flex-wrap items-center md:justify-end gap-2.5 w-full md:w-auto shrink-0">
          {(activeReport === "ROOM" || activeReport === "DESK_SLIPS") && (
            <button
              type="button"
              onClick={handlePrintAllAllocatedRooms}
              disabled={isBatchLoading || !selectedExamId || rooms.length === 0}
              className="apple-btn-secondary h-10 flex items-center justify-center gap-2 px-4 rounded-2xl text-xs font-semibold shadow-sm transition touch-target w-full sm:w-auto whitespace-nowrap disabled:opacity-50"
            >
              {isBatchLoading ? (
                <Loader2 className="h-4 w-4 animate-spin text-[#D4B483] shrink-0" />
              ) : (
                <Printer className="h-4 w-4 text-[#D4B483] shrink-0" />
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
          <label className="text-[11px] font-bold text-[#9CA3AF] uppercase tracking-tight block mb-1.5">
            Select Examination
          </label>
          <select
            value={selectedExamId || ""}
            onChange={(e) => setSelectedExamId(Number(e.target.value))}
            className="w-full h-9 px-3.5 rounded-2xl border border-[#2E333D] bg-[#1A1D24] backdrop-blur-md text-xs font-semibold text-[#F3F4F6] focus:outline-none focus:ring-2 focus:ring-[#D4B483]/20 focus:border-[#D4B483] shadow-2xs transition"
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
            <label className="text-[11px] font-bold text-[#9CA3AF] uppercase tracking-tight block mb-1.5">
              Select Room / Hall (← / → keys)
            </label>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={handlePrevRoom}
                disabled={currentRoomIdx <= 0}
                aria-label="Previous Room"
                title="Previous Room (Left Arrow)"
                className="h-9 w-9 flex items-center justify-center rounded-xl border border-[#2E333D] bg-[#1A1D24] text-[#9CA3AF] hover:text-[#F3F4F6] hover:border-[#D4B483] disabled:opacity-35 transition shrink-0"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <select
                value={selectedRoomId || ""}
                onChange={(e) => setSelectedRoomId(Number(e.target.value))}
                className="w-full md:w-auto h-9 px-3.5 rounded-2xl border border-[#2E333D] bg-[#1A1D24] backdrop-blur-md text-xs font-semibold text-[#F3F4F6] focus:outline-none focus:ring-2 focus:ring-[#D4B483]/20 focus:border-[#D4B483] shadow-2xs transition min-w-0"
              >
                {rooms.map((rm) => (
                  <option key={rm.id} value={rm.id}>
                    Room {rm.room_number} ({rm.block?.length <= 2 ? `Block ${rm.block}` : rm.block})
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={handleNextRoom}
                disabled={currentRoomIdx < 0 || currentRoomIdx >= rooms.length - 1}
                aria-label="Next Room"
                title="Next Room (Right Arrow)"
                className="h-9 w-9 flex items-center justify-center rounded-xl border border-[#2E333D] bg-[#1A1D24] text-[#9CA3AF] hover:text-[#F3F4F6] hover:border-[#D4B483] disabled:opacity-35 transition shrink-0"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Report Selection Apple Segmented Control */}
      <div className="flex items-center overflow-x-auto no-scrollbar print:hidden py-1">
        <div className="apple-segmented-group p-1 rounded-2xl border border-[#2E333D] bg-[#232730]">
          <button
            onClick={() => setActiveReport("ROOM")}
            className={`h-9 flex items-center px-4 rounded-xl text-xs transition-all whitespace-nowrap shrink-0 ${
              activeReport === "ROOM"
                ? "apple-segmented-item-active"
                : "apple-segmented-item-inactive"
            }`}
          >
            Room Seating Chart (Door Notice)
          </button>
          <button
            onClick={() => setActiveReport("GRID")}
            className={`h-9 flex items-center px-4 rounded-xl text-xs transition-all whitespace-nowrap shrink-0 ${
              activeReport === "GRID"
                ? "apple-segmented-item-active"
                : "apple-segmented-item-inactive"
            }`}
          >
            2D Seating Grid (Visual Layout)
          </button>
          <button
            onClick={() => setActiveReport("INVIGILATOR")}
            className={`h-9 flex items-center px-4 rounded-xl text-xs transition-all whitespace-nowrap shrink-0 ${
              activeReport === "INVIGILATOR"
                ? "apple-segmented-item-active"
                : "apple-segmented-item-inactive"
            }`}
          >
            Invigilator Duty Roster
          </button>
          <button
            onClick={() => setActiveReport("DESK_SLIPS")}
            className={`h-9 flex items-center px-4 rounded-xl text-xs transition-all whitespace-nowrap shrink-0 ${
              activeReport === "DESK_SLIPS"
                ? "apple-segmented-item-active"
                : "apple-segmented-item-inactive"
            }`}
          >
            Student Desk Slips (Batch)
          </button>
        </div>
      </div>

      {/* Printable Sheet Canvas */}
      <div className={`rounded-3xl border border-[#2E333D] apple-glass-card p-5 sm:p-8 shadow-sm print:border-none print:shadow-none print:p-0 print:bg-white ${isBatchPrinting ? "print:hidden" : ""}`}>
        {activeReport === "ROOM" && (
          <div className="space-y-6">
            {/* Academic Header for Door Notice */}
            <div className="text-center border-b-2 border-[#D4B483] pb-4 space-y-1">
              <h2 className="text-lg font-black tracking-wide uppercase text-[#F3F4F6]">
                {doorNotice?.institution_name || "Gokula Krishna College of Engineering"}
              </h2>
              <p className="text-xs font-bold text-[#9CA3AF]">
                OFFICE OF THE CONTROLLER OF EXAMINATIONS
              </p>
              <h3 className="text-sm font-extrabold text-[#D4B483] mt-2 uppercase">
                {(() => {
                  const selectedExam = exams.find((e) => e.id === selectedExamId);
                  const type = doorNotice?.exam_type || selectedExam?.exam_type;
                  const sub = doorNotice?.exam_subdivision || selectedExam?.exam_subdivision;
                  if (type === "SEM") {
                    const subLabel =
                      sub === "SUPPLEMENTARY"
                        ? "Supplementary "
                        : sub === "REGULAR"
                        ? "Regular "
                        : "";
                    return `Semester ${subLabel}Examination Seating Notice (Single-Seater Policy • 1 Student / Bench)`;
                  }
                  if (type === "MID") {
                    const subLabel =
                      sub === "MID_1" ? "Mid-1 " : sub === "MID_2" ? "Mid-2 " : "";
                    return `${subLabel || "Mid "}Examination Seating Notice (Dual-Seater Policy • 2 Students / Bench)`;
                  }
                  if (sub === "REGULAR") return "Semester Regular Examination Seating Notice (Single-Seater Policy • 1 Student / Bench)";
                  if (sub === "SUPPLEMENTARY") return "Semester Supplementary Examination Seating Notice (Single-Seater Policy • 1 Student / Bench)";
                  if (sub === "MID_1") return "Mid-1 Examination Seating Notice (Dual-Seater Policy • 2 Students / Bench)";
                  if (sub === "MID_2") return "Mid-2 Examination Seating Notice (Dual-Seater Policy • 2 Students / Bench)";
                  return "Mid Examination Seating Notice (Dual-Seater Policy • 2 Students / Bench)";
                })()}
              </h3>
              <div className="flex flex-wrap justify-center gap-x-6 gap-y-1 text-xs text-[#9CA3AF] pt-2 font-mono">
                <span><strong>Subject:</strong> {doorNotice?.subject_code} - {doorNotice?.subject_name}</span>
                <span><strong>Date:</strong> {doorNotice?.exam_date}</span>
                <span><strong>Session:</strong> {doorNotice?.time_slot}</span>
                <span><strong>Hall:</strong> Room {doorNotice?.room_number} ({doorNotice?.block && doorNotice.block.length <= 2 ? `Block ${doorNotice.block}` : doorNotice?.block})</span>
              </div>
            </div>

            {/* Bench Allocation Table */}
            <div className="overflow-x-auto">
              <table className="w-full min-w-[600px] text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b-2 border-[#2E333D] bg-[#232730] font-bold text-[#F3F4F6]">
                    <th className="py-2.5 px-3 border border-[#2E333D] whitespace-nowrap">Bench No</th>
                    <th className="py-2.5 px-3 border border-[#2E333D] whitespace-nowrap">Seat</th>
                    <th className="py-2.5 px-3 border border-[#2E333D] whitespace-nowrap">Roll Number</th>
                    <th className="py-2.5 px-3 border border-[#2E333D]">Student Name</th>
                    <th className="py-2.5 px-3 border border-[#2E333D] whitespace-nowrap">Branch</th>
                    <th className="py-2.5 px-3 border border-[#2E333D] text-center whitespace-nowrap">Invigilator Sign</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#2E333D]">
                  {doorNotice && doorNotice.students.length > 0 ? (
                    doorNotice.students.map((st, i) => (
                      <tr key={i} className="hover:bg-[#111318]">
                        <td className="py-2 px-3 border border-[#2E333D] font-bold text-[#F3F4F6] whitespace-nowrap">
                          Bench {String(st.bench_number).padStart(2, "0")}
                        </td>
                        <td className="py-2 px-3 border border-[#2E333D] font-mono whitespace-nowrap">
                          Seat {String(st.seat_number).padStart(2, "0")}
                        </td>
                        <td className="py-2 px-3 border border-[#2E333D] font-mono font-bold text-[#F3F4F6] whitespace-nowrap">
                          {st.roll_number}
                        </td>
                        <td className="py-2 px-3 border border-[#2E333D]">
                          {st.name}
                        </td>
                        <td className="py-2 px-3 border border-[#2E333D] font-semibold text-[#D4B483] whitespace-nowrap">
                          {st.department}
                        </td>
                        <td className="py-2 px-3 border border-[#2E333D] text-center text-[#4B5563] whitespace-nowrap">
                          ___________
                        </td>
                      </tr>
                    ))
                  ) : (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-[#6B7280]">
                        No candidates allocated to this examination room yet. Run the Seating Engine first.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            {/* Signature Block */}
            <div className="pt-8 grid grid-cols-1 sm:grid-cols-3 gap-6 justify-items-center text-xs text-[#9CA3AF]">
              <div className="text-center w-48">
                <div className="h-10"></div>
                <div className="font-bold border-t border-slate-400 pt-1">Invigilator Signature</div>
              </div>
              <div className="text-center w-48">
                <div className="h-10"></div>
                <div className="font-bold border-t border-slate-400 pt-1">Chief Superintendent</div>
              </div>
              <div className="text-center w-48">
                <div className="h-10"></div>
                <div className="font-bold border-t border-slate-400 pt-1">
                  {doorNotice?.chief_superintendent_signature || "Controller of Examinations"}
                </div>
              </div>
            </div>
          </div>
        )}

        {activeReport === "GRID" && (
          <div>
            {isLoadingGrid ? (
              <div className="py-16 text-center text-xs text-[#9CA3AF] space-y-2">
                <div className="inline-block h-6 w-6 rounded-full border-2 border-[#D4B483] border-t-transparent animate-spin" />
                <p>Loading 2D Seating Layout for Room {rooms.find((r) => r.id === selectedRoomId)?.room_number}...</p>
              </div>
            ) : gridMatrix && gridMatrix.allocatedCount > 0 ? (
              <RoomSeatingGrid
                matrix={gridMatrix}
                interactive={false}
                invigilatorName={(() => {
                  const rm = rooms.find((r) => r.id === selectedRoomId);
                  const inv = invigilators.find((i) => rm && matchesAssignedRoom(i.assigned_room, rm));
                  return inv ? `${inv.name} (${inv.department_code || "Faculty"})` : undefined;
                })()}
                examDate={exams.find((e) => e.id === selectedExamId)?.exam_date}
                sessionTime={(() => {
                  const ex = exams.find((e) => e.id === selectedExamId);
                  return ex ? `${ex.start_time} - ${ex.end_time}` : undefined;
                })()}
                subjectCode={exams.find((e) => e.id === selectedExamId)?.subject_code}
                subjectName={exams.find((e) => e.id === selectedExamId)?.subject_name}
              />
            ) : (
              <div className="py-16 text-center text-xs text-[#6B7280] space-y-2">
                <div className="text-sm font-bold text-[#F3F4F6]">
                  No Active Seating Allocation Found
                </div>
                <p className="max-w-md mx-auto text-[#9CA3AF]">
                  Room {rooms.find((r) => r.id === selectedRoomId)?.room_number || "---"} has no candidate allotments for this exam session.
                  Execute the Seating Engine in the Allocation portal first to allot candidates.
                </p>
              </div>
            )}
          </div>
        )}

        {activeReport === "INVIGILATOR" && (
          <div className="space-y-6">
            <div className="text-center border-b-2 border-[#D4B483] pb-4 space-y-1">
              <h2 className="text-lg font-black uppercase text-[#F3F4F6]">
                Gokula Krishna College of Engineering
              </h2>
              <h3 className="text-sm font-extrabold text-[#D4B483]">
                DAILY INVIGILATION DUTY ROSTER
              </h3>
              <p className="text-xs text-[#9CA3AF] font-mono">End Semester Examinations</p>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full min-w-[550px] text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-[#232730] font-bold border-b border-[#2E333D]">
                    <th className="p-3">Faculty Name</th>
                    <th className="p-3 whitespace-nowrap">Employee ID</th>
                    <th className="p-3 whitespace-nowrap">Department</th>
                    <th className="p-3 whitespace-nowrap">Assigned Duty</th>
                    <th className="p-3 text-center whitespace-nowrap">Faculty Signature</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#2E333D]">
                  {invigilators.map((inv) => (
                    <tr key={inv.id}>
                      <td className="p-3 font-bold text-[#F3F4F6]">{inv.name}</td>
                      <td className="p-3 font-mono whitespace-nowrap">{inv.faculty_id}</td>
                      <td className="p-3 whitespace-nowrap">{inv.department_code || "---"}</td>
                      <td className="p-3 font-bold text-[#D4B483] whitespace-nowrap">
                        {inv.assigned_room ? inv.assigned_room : "---"}
                      </td>
                      <td className="p-3 text-[#4B5563] text-center whitespace-nowrap">___________</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {activeReport === "DESK_SLIPS" && (
          <div className="space-y-6">
            <div className="text-center pb-2">
              <h3 className="text-sm font-bold text-[#F3F4F6]">
                Student Desk Slip Labels — Printable Grid {doorNotice?.room_number ? `(Room ${doorNotice.room_number})` : ""}
              </h3>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
              {doorNotice && doorNotice.students.length > 0 ? (
                doorNotice.students.map((st, idx) => (
                  <div
                    key={idx}
                    className="p-3 rounded-xl border border-[#2E333D] bg-[#1A1D24] backdrop-blur-xl hover:border-[#D4B483] shadow-2xs space-y-1 text-center break-inside-avoid print:break-inside-avoid print:bg-white min-w-0 flex flex-col justify-between"
                  >
                    <div className="text-[10px] font-bold text-[#6B7280]">
                      GKCE EXAM CELL
                    </div>
                    <div className="text-sm font-extrabold text-[#D4B483]">
                      Room {doorNotice.room_number} • Bench {st.bench_number}
                    </div>
                    <div className="font-bold text-[#F3F4F6]">Authorized Pass</div>
                    <div className="font-mono font-bold text-[#F3F4F6] text-xs">
                      {st.roll_number} ({st.department})
                    </div>
                    <div className="text-[11px] font-medium text-[#9CA3AF] truncate">
                      {st.name}
                    </div>
                    <div className="text-[10px] text-[#9CA3AF] font-mono">Seat 0{st.seat_number}</div>
                  </div>
                ))
              ) : (
                <div className="col-span-full p-8 text-center text-[#6B7280] text-xs">
                  No desk slips to display.
                </div>
              )}
            </div>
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
                      Student Desk Slip Labels — Room {notice.room_number} ({notice.subject_code})
                    </h3>
                  </div>
                  <div className="grid grid-cols-4 gap-3 text-xs">
                    {notice.students.map((st, idx) => (
                      <div
                        key={idx}
                        className="p-3 rounded-xl border border-slate-400 space-y-1 text-center break-inside-avoid print:break-inside-avoid"
                      >
                        <div className="text-[10px] font-bold">GKCE EXAM CELL</div>
                        <div className="text-sm font-extrabold">
                          Room {notice.room_number} • Bench {st.bench_number}
                        </div>
                        <div className="font-bold">Authorized Pass</div>
                        <div className="font-mono font-bold text-xs">
                          {st.roll_number} ({st.department})
                        </div>
                        <div className="text-[11px] truncate">{st.name}</div>
                        <div className="text-[10px] font-mono">Seat 0{st.seat_number}</div>
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="space-y-5">
                  <div className="text-center border-b-2 border-slate-800 pb-3 space-y-1">
                    <h2 className="text-lg font-black tracking-wide uppercase">
                      {notice.institution_name || "Gokula Krishna College of Engineering"}
                    </h2>
                    <p className="text-xs font-bold">OFFICE OF THE CONTROLLER OF EXAMINATIONS</p>
                    <h3 className="text-sm font-extrabold uppercase">
                      {notice.exam_type === "SEM"
                        ? "Semester Examination Seating Notice (Single-Seater Policy • 1 Student / Bench)"
                        : "Mid Examination Seating Notice (Dual-Seater Policy • 2 Students / Bench)"}
                    </h3>
                    <div className="flex flex-wrap justify-center gap-x-5 gap-y-1 text-xs pt-1 font-mono">
                      <span><strong>Subject:</strong> {notice.subject_code} - {notice.subject_name}</span>
                      <span><strong>Date:</strong> {notice.exam_date}</span>
                      <span><strong>Session:</strong> {notice.time_slot}</span>
                      <span><strong>Hall:</strong> Room {notice.room_number}</span>
                    </div>
                  </div>
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b-2 border-slate-800 bg-slate-100 font-bold">
                        <th className="py-2 px-3 border border-slate-400">Bench No</th>
                        <th className="py-2 px-3 border border-slate-400">Seat</th>
                        <th className="py-2 px-3 border border-slate-400">Roll Number</th>
                        <th className="py-2 px-3 border border-slate-400">Student Name</th>
                        <th className="py-2 px-3 border border-slate-400">Branch</th>
                        <th className="py-2 px-3 border border-slate-400 text-center">Invigilator Sign</th>
                      </tr>
                    </thead>
                    <tbody>
                      {notice.students.map((st, i) => (
                        <tr key={i}>
                          <td className="py-1.5 px-3 border border-slate-300 font-bold">
                            Bench {String(st.bench_number).padStart(2, "0")}
                          </td>
                          <td className="py-1.5 px-3 border border-slate-300 font-mono">
                            Seat {String(st.seat_number).padStart(2, "0")}
                          </td>
                          <td className="py-1.5 px-3 border border-slate-300 font-mono font-bold">
                            {st.roll_number}
                          </td>
                          <td className="py-1.5 px-3 border border-slate-300">{st.name}</td>
                          <td className="py-1.5 px-3 border border-slate-300 font-semibold">{st.department}</td>
                          <td className="py-1.5 px-3 border border-slate-300 text-center">___________</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
