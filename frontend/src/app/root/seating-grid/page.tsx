"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  Calendar,
  Clock,
  DoorOpen,
  LayoutGrid,
  Loader2,
  Printer,
  RefreshCw,
  UploadCloud,
  Users,
} from "lucide-react";
import { RoomSeatingGrid } from "@/components/seating/RoomSeatingGrid";
import {
  api,
  ApiExam,
  ApiRoom,
  isAbortError,
  mapApiMatrixToRoomMatrix,
} from "@/lib/api";
import { RoomSeatingMatrix } from "@/types";

type ExamTypeFilter = "ALL" | "MID" | "SEM";

export default function SeatingGridPage() {
  const [exams, setExams] = useState<ApiExam[]>([]);
  const [rooms, setRooms] = useState<ApiRoom[]>([]);
  const [typeFilter, setTypeFilter] = useState<ExamTypeFilter>("ALL");
  const [selectedExamId, setSelectedExamId] = useState<number | null>(null);
  const [selectedRoomId, setSelectedRoomId] = useState<number | null>(null);
  const [matrix, setMatrix] = useState<RoomSeatingMatrix | null>(null);
  const [loading, setLoading] = useState(true);
  const [matrixLoading, setMatrixLoading] = useState(false);

  const loadMeta = async () => {
    setLoading(true);
    try {
      const [examList, roomList] = await Promise.all([
        api.exams.list(),
        api.rooms.list(),
      ]);
      setExams(examList);
      setRooms(roomList);

      const allocated = examList
        .filter((e) => (e.allocated_students_count || 0) > 0)
        .sort((a, b) => b.id - a.id);
      const fallback = [...examList].sort((a, b) => b.id - a.id);
      const defaultExam = allocated[0] || fallback[0] || null;

      setSelectedExamId((prev) =>
        prev && examList.some((e) => e.id === prev) ? prev : defaultExam?.id ?? null
      );
      setSelectedRoomId((prev) =>
        prev && roomList.some((r) => r.id === prev) ? prev : roomList[0]?.id ?? null
      );
    } catch (err) {
      if (!isAbortError(err)) {
        console.error("Failed to load seating grid metadata:", err);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    let cancelled = false;
    async function init() {
      try {
        const [examList, roomList] = await Promise.all([
          api.exams.list(),
          api.rooms.list(),
        ]);
        if (cancelled) return;
        setExams(examList);
        setRooms(roomList);

        const allocated = examList
          .filter((e) => (e.allocated_students_count || 0) > 0)
          .sort((a, b) => b.id - a.id);
        const fallback = [...examList].sort((a, b) => b.id - a.id);
        const defaultExam = allocated[0] || fallback[0] || null;

        setSelectedExamId((prev) =>
          prev && examList.some((e) => e.id === prev) ? prev : defaultExam?.id ?? null
        );
        setSelectedRoomId((prev) =>
          prev && roomList.some((r) => r.id === prev) ? prev : roomList[0]?.id ?? null
        );
      } catch (err) {
        if (!cancelled && !isAbortError(err)) {
          console.error("Failed to load seating grid metadata:", err);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void init();
    return () => {
      cancelled = true;
    };
  }, []);

  const filteredExams = useMemo(() => {
    const base =
      typeFilter === "ALL"
        ? exams
        : exams.filter((e) => (e.exam_type || "MID").toUpperCase() === typeFilter);
    return [...base].sort((a, b) => {
      const aAlloc = (a.allocated_students_count || 0) > 0 ? 1 : 0;
      const bAlloc = (b.allocated_students_count || 0) > 0 ? 1 : 0;
      if (aAlloc !== bAlloc) return bAlloc - aAlloc;
      return b.exam_date.localeCompare(a.exam_date) || b.id - a.id;
    });
  }, [exams, typeFilter]);

  const selectedExam = useMemo(
    () =>
      filteredExams.find((e) => e.id === selectedExamId) ||
      filteredExams[0] ||
      null,
    [filteredExams, selectedExamId]
  );

  const selectedRoom = useMemo(
    () => rooms.find((r) => r.id === selectedRoomId) || rooms[0] || null,
    [rooms, selectedRoomId]
  );

  useEffect(() => {
    if (!selectedExam || !selectedRoom) {
      return;
    }

    const controller = new AbortController();
    const fetchGrid = async () => {
      setMatrixLoading(true);
      try {
        const apiMatrix = await api.allocation.getRoomMatrix(
          selectedRoom.id,
          selectedExam.id,
          controller.signal
        );
        if (!controller.signal.aborted) {
          setMatrix(mapApiMatrixToRoomMatrix(apiMatrix, selectedExam.id));
        }
      } catch (err) {
        if (!controller.signal.aborted && !isAbortError(err)) {
          setMatrix(null);
        }
      } finally {
        if (!controller.signal.aborted) {
          setMatrixLoading(false);
        }
      }
    };

    void fetchGrid();
    return () => controller.abort();
  }, [selectedExam, selectedRoom]);

  const activeMatrix = selectedExam && selectedRoom ? matrix : null;

  const allocatedExamsCount = useMemo(
    () => exams.filter((e) => (e.allocated_students_count || 0) > 0).length,
    [exams]
  );

  return (
    <div className="space-y-5 text-slate-900">
      {/* Clean Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 print:hidden">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 flex items-center gap-2.5">
            <LayoutGrid className="h-6 w-6 text-amber-600 shrink-0" />
            <span>Seating Grid</span>
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Quick view for any uploaded exam and room seating layout.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void loadMeta()}
            disabled={loading}
            className="apple-btn-secondary h-9 px-3.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            disabled={!activeMatrix || activeMatrix.allocatedCount === 0}
            className="apple-btn-primary h-9 px-4 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
          >
            <Printer className="h-3.5 w-3.5" />
            <span>Print Grid</span>
          </button>
        </div>
      </div>

      {/* Empty State when no exams exist yet */}
      {!loading && exams.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-12 text-center space-y-3">
          <LayoutGrid className="h-10 w-10 text-slate-300 mx-auto" />
          <p className="text-sm font-bold text-slate-800">No Seating Grids Available Yet</p>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            Upload your JNTUA exam schedule file to generate the seating grid automatically.
          </p>
          <Link
            href="/root/exams?upload=1"
            className="apple-btn-primary inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-xs font-semibold"
          >
            <UploadCloud className="h-4 w-4" />
            <span>Upload &amp; Auto-Allocate</span>
          </Link>
        </div>
      ) : (
        <>
          {/* Simple 2-Step Picker: Exam + Room */}
          <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm space-y-4 print:hidden">
            <div className="flex flex-col md:flex-row md:items-center gap-3">
              {/* Type Filter */}
              <div className="inline-flex rounded-xl bg-slate-100 p-1 border border-slate-200 self-start shrink-0">
                {(["ALL", "MID", "SEM"] as ExamTypeFilter[]).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setTypeFilter(t)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold transition whitespace-nowrap ${
                      typeFilter === t
                        ? "bg-white text-slate-900 shadow-2xs"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    {t === "ALL" ? `All (${exams.length})` : t}
                  </button>
                ))}
              </div>

              {/* Exam Selector */}
              <div className="flex-1 min-w-0">
                <select
                  aria-label="Select examination"
                  value={selectedExam?.id ?? ""}
                  onChange={(e) => setSelectedExamId(Number(e.target.value))}
                  className="w-full h-10 px-3 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-amber-400/40 focus:border-amber-400"
                >
                  {filteredExams.map((ex) => {
                    const seated = ex.allocated_students_count || 0;
                    return (
                      <option key={ex.id} value={ex.id}>
                        {ex.exam_date} · {ex.session} · [{ex.exam_type || "MID"}] {ex.subject_code} — {ex.subject_name} ({seated} seated)
                      </option>
                    );
                  })}
                </select>
              </div>
            </div>

            {/* Selected Exam Quick Info Strip */}
            {selectedExam && (
              <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs text-slate-600 px-1">
                <span className="inline-flex items-center gap-1.5 font-semibold text-slate-900">
                  <Calendar className="h-3.5 w-3.5 text-amber-600" />
                  {selectedExam.exam_date}
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <Clock className="h-3.5 w-3.5 text-amber-600" />
                  {selectedExam.session} ({selectedExam.start_time} – {selectedExam.end_time})
                </span>
                <span className="inline-flex items-center gap-1.5 font-mono font-semibold text-emerald-700">
                  <Users className="h-3.5 w-3.5" />
                  {selectedExam.allocated_students_count || 0} / {selectedExam.enrolled_students_count || 0} Seated
                </span>
                {allocatedExamsCount === 0 && (
                  <Link
                    href="/root/exams?upload=1"
                    className="text-amber-700 font-semibold underline hover:text-amber-900"
                  >
                    Upload &amp; Auto-Allocate →
                  </Link>
                )}
              </div>
            )}

            {/* Room Pills */}
            {rooms.length > 0 && (
              <div className="pt-2 border-t border-slate-100 space-y-2">
                <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                  <DoorOpen className="h-3.5 w-3.5 text-slate-400" />
                  <span>Select Room ({rooms.length})</span>
                </div>
                <div className="flex flex-wrap gap-2">
                  {rooms.map((room) => {
                    const isActive = selectedRoom?.id === room.id;
                    return (
                      <button
                        key={room.id}
                        type="button"
                        onClick={() => setSelectedRoomId(room.id)}
                        className={`px-3 py-1.5 rounded-xl text-xs font-bold font-mono border transition active:scale-[0.98] ${
                          isActive
                            ? "bg-slate-900 text-white border-slate-900 shadow-xs"
                            : "bg-slate-50 text-slate-700 border-slate-200 hover:border-amber-400 hover:bg-amber-50/50"
                        }`}
                      >
                        Room {room.room_number}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Full Visual Seating Grid */}
          <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-6 shadow-sm">
            {matrixLoading ? (
              <div className="py-16 text-center text-xs text-slate-500 inline-flex w-full items-center justify-center gap-2">
                <Loader2 className="h-4 w-4 animate-spin text-amber-600" />
                <span>Loading Room {selectedRoom?.room_number} seating grid...</span>
              </div>
            ) : activeMatrix && activeMatrix.allocatedCount > 0 ? (
              <RoomSeatingGrid
                matrix={activeMatrix}
                examDate={selectedExam?.exam_date}
                sessionTime={
                  selectedExam
                    ? `${selectedExam.start_time} – ${selectedExam.end_time}`
                    : undefined
                }
                subjectCode={selectedExam?.subject_code}
                subjectName={selectedExam?.subject_name}
              />
            ) : (
              <div className="py-14 text-center space-y-2">
                <DoorOpen className="h-8 w-8 text-slate-300 mx-auto" />
                <p className="text-sm font-bold text-slate-700">
                  No students seated in Room {selectedRoom?.room_number || "---"} for this exam
                </p>
                <p className="text-xs text-slate-500">
                  Select another room above or upload/allocate students for this exam.
                </p>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
