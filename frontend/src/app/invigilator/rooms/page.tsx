"use client";

import React, { useState, useEffect, useCallback, Suspense } from "react";
import { useSearchParams } from "next/navigation";
import {
  DoorOpen,
  ShieldCheck,
  ShieldAlert,
  CheckCheck,
  Loader2,
} from "lucide-react";
import { RoomSeatingGrid } from "@/components/seating/RoomSeatingGrid";
import { api, ApiDutyAssignment, isAbortError, mapApiMatrixToRoomMatrix } from "@/lib/api";
import { RoomSeatingMatrix, StudentAllocation } from "@/types";
import { useToast } from "@/components/ui/ToastProvider";

function toggleSeatPresence(
  prev: RoomSeatingMatrix | null,
  allocId: string,
  isPresent: boolean
): RoomSeatingMatrix | null {
  if (!prev) return prev;
  return {
    ...prev,
    benches: prev.benches.map((b) => {
      const seat1 = b.seat1 && b.seat1.id === allocId ? { ...b.seat1, isPresent } : b.seat1;
      const seat2 = b.seat2 && b.seat2.id === allocId ? { ...b.seat2, isPresent } : b.seat2;
      return seat1 === b.seat1 && seat2 === b.seat2 ? b : { ...b, seat1, seat2 };
    }),
  };
}

function InvigilatorRoomsContent() {
  const searchParams = useSearchParams();
  const { toast } = useToast();
  const queryRoomParam = searchParams.get("room_id");
  const queryRoomId = queryRoomParam ? Number(queryRoomParam) : null;
  const queryExamParam = searchParams.get("exam_id");
  const queryExamId = queryExamParam ? Number(queryExamParam) : null;

  const [duties, setDuties] = useState<ApiDutyAssignment[]>([]);
  const [selectedRoomId, setSelectedRoomId] = useState<number | null>(queryRoomId);
  const [selectedExamId, setSelectedExamId] = useState<number | null>(queryExamId);
  const [matrix, setMatrix] = useState<RoomSeatingMatrix | null>(null);
  const [loading, setLoading] = useState(true);
  const [isAccessDenied, setIsAccessDenied] = useState(false);
  const [accessDeniedMessage, setAccessDeniedMessage] = useState("");
  const [isMarkingAll, setIsMarkingAll] = useState(false);

  useEffect(() => {
    let cancelled = false;
    async function init() {
      try {
        const dutyList = await api.invigilators.myDuties();
        if (cancelled) return;
        setDuties(dutyList);

        if (queryRoomId) {
          const matched = dutyList.find(
            (d) => d.room_id === queryRoomId && (queryExamId === null || d.exam_id === queryExamId)
          );
          setSelectedRoomId(matched ? matched.room_id : queryRoomId);
          setSelectedExamId(matched ? matched.exam_id : queryExamId);
        } else if (dutyList.length > 0) {
          setSelectedRoomId(dutyList[0].room_id);
          setSelectedExamId(dutyList[0].exam_id);
        }
      } catch (err) {
        if (!cancelled) {
          toast({
            title: "Failed to Load Duties",
            description: err instanceof Error ? err.message : "Could not load assigned duties.",
            variant: "error",
          });
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    init();
    return () => {
      cancelled = true;
    };
  }, [queryRoomId, queryExamId, toast]);

  useEffect(() => {
    if (!selectedRoomId || duties.length === 0) return;
    const controller = new AbortController();

    async function fetchMatrixForRoom() {
      const relevantDuty =
        duties.find(
          (d) => d.room_id === selectedRoomId && (selectedExamId === null || d.exam_id === selectedExamId)
        ) ??
        duties.find((d) => d.room_id === selectedRoomId) ??
        duties[0];
      const examId = relevantDuty.exam_id;

      try {
        const apiMatrix = await api.allocation.getRoomMatrix(
          selectedRoomId!,
          examId,
          controller.signal
        );
        if (controller.signal.aborted) return;
        setMatrix(mapApiMatrixToRoomMatrix(apiMatrix, examId));
        setIsAccessDenied(false);
        setAccessDeniedMessage("");
      } catch (err: unknown) {
        if (controller.signal.aborted || isAbortError(err)) return;
        const error = err instanceof Error ? (err as unknown as { status?: number; message?: string }) : null;
        const msg =
          error && ((error as { status?: number }).status === 403 || error.message?.includes("Access Denied"))
            ? error.message || "403 Forbidden: Restricted to your assigned examination room."
            : error?.message || "Access restricted.";
        setIsAccessDenied(true);
        setAccessDeniedMessage(msg);
        setMatrix(null);
        toast({
          title: "Room Access Restricted",
          description: msg,
          variant: "warning",
        });
      }
    }

    fetchMatrixForRoom();
    return () => controller.abort();
  }, [selectedRoomId, selectedExamId, duties, toast]);

  const handleUpdateAttendance = useCallback(
    async (allocId: string, isPresent: boolean) => {
      setMatrix((prev) => toggleSeatPresence(prev, allocId, isPresent));

      const relevantDuty =
        duties.find(
          (d) => d.room_id === selectedRoomId && (selectedExamId === null || d.exam_id === selectedExamId)
        ) ??
        duties.find((d) => d.room_id === selectedRoomId) ??
        duties[0];
      const parts = allocId.split("-");
      const seatExamId = parts[1] ? Number(parts[1]) : (relevantDuty?.exam_id ?? 0);
      const studentId = Number(parts[2]);

      if (!isNaN(studentId) && relevantDuty) {
        try {
          await api.attendance.mark({
            exam_id: seatExamId || relevantDuty.exam_id,
            student_id: studentId,
            room_id: selectedRoomId || relevantDuty.room_id,
            status: isPresent ? "PRESENT" : "ABSENT",
          });
        } catch (err) {
          setMatrix((prev) => toggleSeatPresence(prev, allocId, !isPresent));
          toast({
            title: "Attendance Sync Failed",
            description: err instanceof Error ? err.message : "Could not save attendance. Reverted.",
            variant: "error",
          });
        }
      }
    },
    [duties, selectedRoomId, selectedExamId, toast]
  );

  const handleMarkRemainingPresent = async () => {
    if (!matrix) return;
    const relevantDuty =
      duties.find(
        (d) => d.room_id === selectedRoomId && (selectedExamId === null || d.exam_id === selectedExamId)
      ) ??
      duties.find((d) => d.room_id === selectedRoomId) ??
      duties[0];
    if (!relevantDuty) return;

    const candidates: StudentAllocation[] = [];
    matrix.benches.forEach((b) => {
      if (b.seat1 && b.seat1.isPresent !== false) candidates.push(b.seat1);
      if (b.seat2 && !b.isSemSingleSeater && matrix.examType !== "SEM" && b.seat2.isPresent !== false) {
        candidates.push(b.seat2);
      }
    });

    if (candidates.length === 0) {
      toast({
        title: "No Candidates to Mark",
        description: "All allocated students are currently marked absent.",
        variant: "info",
      });
      return;
    }

    setIsMarkingAll(true);
    try {
      const results = await Promise.allSettled(
        candidates.map((st) => {
          const parts = st.id.split("-");
          const seatExamId = parts[1] ? Number(parts[1]) : relevantDuty.exam_id;
          const studentId = Number(parts[2]) || Number(st.studentId);
          return api.attendance.mark({
            exam_id: seatExamId || relevantDuty.exam_id,
            student_id: studentId,
            room_id: selectedRoomId || relevantDuty.room_id,
            status: "PRESENT",
          });
        })
      );
      const succeeded = results.filter((r) => r.status === "fulfilled").length;
      const failed = results.length - succeeded;

      if (failed > 0) {
        toast({
          title: "Partial Attendance Sync",
          description: `Marked ${succeeded} present; ${failed} failed.`,
          variant: "warning",
        });
      } else {
        toast({
          title: "Attendance Confirmed",
          description: `Marked ${succeeded} candidate(s) present in Room ${matrix.roomNumber}.`,
          variant: "success",
        });
      }
    } catch (err) {
      toast({
        title: "Bulk Attendance Failed",
        description: err instanceof Error ? err.message : "Network error while marking attendance.",
        variant: "error",
      });
    } finally {
      setIsMarkingAll(false);
    }
  };

  const assignedRoomId = duties.length > 0 ? duties[0].room_id : null;

  return (
    <div className="space-y-6 text-slate-900">
      <div>
        <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900">
          Assigned Room Seating Roster
        </h1>
      </div>

      {/* Assigned Duty Room Selector (only shown if multiple duties exist) */}
      {duties.length > 1 && (
        <div className="flex flex-wrap items-center gap-2 p-3 rounded-2xl bg-white border border-slate-200">
          {duties.map((duty) => {
            const isSelected =
              selectedRoomId === duty.room_id &&
              (selectedExamId === null || selectedExamId === duty.exam_id);
            return (
              <button
                key={`${duty.exam_id}-${duty.room_id}`}
                onClick={() => {
                  setSelectedRoomId(duty.room_id);
                  setSelectedExamId(duty.exam_id);
                }}
                className={`flex items-center gap-2 px-3.5 py-2 min-h-[40px] rounded-xl text-xs font-semibold transition whitespace-nowrap ${
                  isSelected
                    ? "apple-btn-primary"
                    : "bg-slate-100 text-slate-600 border border-slate-200 hover:text-slate-900"
                }`}
              >
                <ShieldCheck className="h-4 w-4 shrink-0" />
                <span>
                  Room {duty.room_number} ({duty.subject_code})
                </span>
              </button>
            );
          })}
        </div>
      )}

      {/* Room Roster */}
      {!isAccessDenied && matrix ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-6 shadow-sm space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-200">
            <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
              <ShieldCheck className="h-4 w-4 text-emerald-600 shrink-0" />
              <span>
                Room {matrix.roomNumber} ({matrix.block}) • {matrix.allocatedCount} Candidates
              </span>
            </div>
            <button
              type="button"
              onClick={handleMarkRemainingPresent}
              disabled={isMarkingAll || matrix.allocatedCount === 0}
              className="apple-btn-primary shrink-0 w-full sm:w-auto min-h-[40px] flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold disabled:opacity-50 active:scale-[0.98] transition whitespace-nowrap"
            >
              {isMarkingAll ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
              ) : (
                <CheckCheck className="h-3.5 w-3.5 shrink-0" />
              )}
              <span>{isMarkingAll ? "Marking..." : "Mark Remaining Present"}</span>
            </button>
          </div>

          <RoomSeatingGrid matrix={matrix} interactive={true} onUpdateAttendance={handleUpdateAttendance} />
        </div>
      ) : isAccessDenied ? (
        <div className="rounded-2xl border border-rose-200 bg-rose-50/80 p-6 sm:p-10 text-center space-y-4 shadow-sm">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-rose-50 text-rose-600 border border-rose-200">
            <ShieldAlert className="h-7 w-7" />
          </div>

          <div className="space-y-1">
            <h3 className="text-lg font-bold text-rose-600">
              Hall Access Restricted
            </h3>
            <p className="text-xs text-rose-700 max-w-md mx-auto">
              {accessDeniedMessage || "You are only authorized to inspect your assigned examination room."}
            </p>
          </div>

          {assignedRoomId && (
            <button
              onClick={() => setSelectedRoomId(assignedRoomId)}
              className="inline-flex w-full sm:w-auto min-h-[44px] items-center justify-center gap-2 px-5 py-2.5 rounded-xl font-bold text-xs bg-slate-100 text-amber-700 border border-slate-200 hover:bg-slate-200 active:scale-[0.98] transition"
            >
              <DoorOpen className="h-4 w-4 shrink-0" />
              <span>Return to Assigned Room</span>
            </button>
          )}
        </div>
      ) : loading ? (
        <div className="p-12 text-center text-xs text-slate-600 bg-white border border-slate-200 rounded-2xl">
          Loading room roster...
        </div>
      ) : (
        <div className="p-12 text-center text-xs text-slate-600 bg-white border border-slate-200 rounded-2xl">
          No examination hall assigned to your profile.
        </div>
      )}
    </div>
  );
}

export default function InvigilatorRoomsPage() {
  return (
    <Suspense fallback={<div className="p-12 text-center text-xs text-slate-600 bg-white border border-slate-200 rounded-2xl">Loading room roster...</div>}>
      <InvigilatorRoomsContent />
    </Suspense>
  );
}
