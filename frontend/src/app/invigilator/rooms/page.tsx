"use client";

import React, { useState, useEffect, Suspense } from "react";
import { useSearchParams } from "next/navigation";
import {
  DoorOpen,
  ShieldCheck,
  ShieldAlert,
  Lock,
  CheckCircle2,
  CheckCheck,
  Loader2,
} from "lucide-react";
import { RoomSeatingGrid } from "@/components/seating/RoomSeatingGrid";
import { api, ApiDutyAssignment, ApiRoom, isAbortError, mapApiMatrixToRoomMatrix } from "@/lib/api";
import { RoomSeatingMatrix, StudentAllocation } from "@/types";
import { useToast } from "@/components/ui/ToastProvider";

function InvigilatorRoomsContent() {
  const searchParams = useSearchParams();
  const { toast } = useToast();
  const queryRoomParam = searchParams.get("room_id");
  const queryRoomId = queryRoomParam ? Number(queryRoomParam) : null;

  const [rooms, setRooms] = useState<ApiRoom[]>([]);
  const [duties, setDuties] = useState<ApiDutyAssignment[]>([]);
  const [selectedRoomId, setSelectedRoomId] = useState<number | null>(queryRoomId);
  const [matrix, setMatrix] = useState<RoomSeatingMatrix | null>(null);
  const [isAccessDenied, setIsAccessDenied] = useState(false);
  const [accessDeniedMessage, setAccessDeniedMessage] = useState("");
  const [isMarkingAll, setIsMarkingAll] = useState(false);

  useEffect(() => {
    async function init() {
      try {
        const [rmList, dutyList] = await Promise.all([
          api.rooms.list(),
          api.invigilators.myDuties(),
        ]);
        setRooms(rmList);
        setDuties(dutyList);

        if (queryRoomId) {
          setSelectedRoomId(queryRoomId);
        } else if (dutyList.length > 0) {
          setSelectedRoomId(dutyList[0].room_id);
        } else if (rmList.length > 0) {
          setSelectedRoomId(rmList[0].id);
        }
      } catch (err) {
        toast({
          title: "Failed to Load Duties",
          description: err instanceof Error ? err.message : "Could not load rooms or assigned duties.",
          variant: "error",
        });
      }
    }
    init();
  }, [queryRoomId, toast]);

  useEffect(() => {
    if (!selectedRoomId || duties.length === 0) return;
    const controller = new AbortController();

    async function fetchMatrixForRoom() {
      const relevantDuty = duties.find((d) => d.room_id === selectedRoomId) ?? duties[0];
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
          error && ((error as { status?: number }).status === 403 || (error.message && error.message.includes("Access Denied")))
            ? error.message || "403 Forbidden: Sandboxed strictly to your assigned examination room."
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
    return () => {
      controller.abort();
    };
  }, [selectedRoomId, duties, toast]);

  const handleUpdateAttendance = async (allocId: string, isPresent: boolean) => {
    setMatrix((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        benches: prev.benches.map((b) => {
          let seat1 = b.seat1;
          let seat2 = b.seat2;
          if (seat1 && seat1.id === allocId) {
            seat1 = { ...seat1, isPresent };
          }
          if (seat2 && seat2.id === allocId) {
            seat2 = { ...seat2, isPresent };
          }
          return { ...b, seat1, seat2 };
        }),
      };
    });

    const relevantDuty = duties.find((d) => d.room_id === selectedRoomId) ?? duties[0];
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
        // Rollback optimistic update on failure
        setMatrix((prev) => {
          if (!prev) return prev;
          return {
            ...prev,
            benches: prev.benches.map((b) => {
              let seat1 = b.seat1;
              let seat2 = b.seat2;
              if (seat1 && seat1.id === allocId) {
                seat1 = { ...seat1, isPresent: !isPresent };
              }
              if (seat2 && seat2.id === allocId) {
                seat2 = { ...seat2, isPresent: !isPresent };
              }
              return { ...b, seat1, seat2 };
            }),
          };
        });
        toast({
          title: "Attendance Sync Failed",
          description: err instanceof Error ? err.message : "Could not save attendance. Reverted.",
          variant: "error",
        });
      }
    }
  };

  const handleMarkRemainingPresent = async () => {
    if (!matrix) return;
    const relevantDuty = duties.find((d) => d.room_id === selectedRoomId) ?? duties[0];
    if (!relevantDuty) return;

    const candidates: StudentAllocation[] = [];
    matrix.benches.forEach((b) => {
      if (b.seat1 && b.seat1.isPresent !== false) {
        candidates.push(b.seat1);
      }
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
          description: `Marked ${succeeded} present; ${failed} failed due to network or permission error.`,
          variant: "warning",
        });
      } else {
        toast({
          title: "All Remaining Candidates Marked Present",
          description: `Confirmed ${succeeded} candidate(s) PRESENT in Room ${matrix.roomNumber}.`,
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
    <div className="space-y-6 text-[#F3F4F6]">
      {/* Header */}
      <div>
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-[#F3F4F6]">
            Assigned Room Seating Roster
          </h1>
          <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-[#232730] text-[#D4B483] border border-white/[0.08] whitespace-nowrap">
            Authorized Access
          </span>
        </div>
        <p className="text-xs text-[#9CA3AF] mt-1">
          Supervise seating allocation, verify bench labels, and confirm identity of candidates in your assigned room.
        </p>
      </div>

      {/* Room Selector with Security Capsules */}
      <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-3 p-4 rounded-2xl bg-[#1A1D24] border border-white/[0.08]">
        <span className="text-xs font-semibold text-[#9CA3AF] tracking-tight">
          Select Examination Hall:
        </span>

        <div className="flex flex-wrap gap-2 w-full sm:w-auto">
          {rooms.map((room) => {
            const isDutyRoom = room.id === assignedRoomId;
            const isSelected = selectedRoomId === room.id;

            return (
              <button
                key={room.id}
                onClick={() => setSelectedRoomId(room.id)}
                className={`flex items-center justify-center sm:justify-start gap-2 px-3.5 py-2.5 min-h-[44px] rounded-xl text-xs font-semibold active:scale-[0.98] transition touch-target w-full sm:w-auto whitespace-nowrap ${
                  isSelected
                    ? isDutyRoom
                      ? "apple-btn-primary"
                      : "bg-[#2D1A1E] text-[#FDA4AF] border border-[#7F1D1D]"
                    : "bg-[#232730] text-[#9CA3AF] border border-white/[0.08] hover:text-[#F3F4F6]"
                }`}
              >
                {isDutyRoom ? (
                  <ShieldCheck className="h-4 w-4 shrink-0" />
                ) : (
                  <Lock className="h-4 w-4 text-[#9CA3AF] shrink-0" />
                )}
                <span>Room {room.room_number} {isDutyRoom ? "(Assigned Duty)" : "(Other Hall)"}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Authorization Check Enforcement */}
      {!isAccessDenied && matrix ? (
        <div className="bg-[#1A1D24] border border-white/[0.08] rounded-2xl p-4 sm:p-7 shadow-lg space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4 p-3.5 rounded-xl bg-[#1C2D27] border border-[#3B5E52] text-[#86EFAC] text-xs">
            <div className="flex items-start gap-2">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-[#86EFAC] mt-0.5" />
              <span>
                <strong>Access Granted:</strong> You are the verified duty supervisor for <strong>Room {matrix.roomNumber} ({matrix.block})</strong>. {matrix.totalBenches || 24}-bench layout and candidate attendance register are active.
              </span>
            </div>
            <button
              type="button"
              onClick={handleMarkRemainingPresent}
              disabled={isMarkingAll || matrix.allocatedCount === 0}
              className="apple-btn-primary shrink-0 w-full sm:w-auto min-h-[44px] flex items-center justify-center gap-1.5 px-3.5 py-2.5 rounded-xl text-xs font-bold disabled:opacity-50 active:scale-[0.98] transition whitespace-nowrap"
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
        <div className="rounded-2xl border border-[#7F1D1D] bg-[#2D1A1E]/80 p-6 sm:p-12 text-center space-y-4 shadow-lg">
          <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-[#2D1A1E] text-[#F87171] border border-[#7F1D1D]">
            <ShieldAlert className="h-8 w-8" />
          </div>

          <div className="space-y-1">
            <h3 className="text-xl font-bold text-[#F87171]">
              403 Forbidden — Hall Access Restricted
            </h3>
            <p className="text-xs text-[#FDA4AF] max-w-md mx-auto">
              {accessDeniedMessage || "You are not authorized to inspect seating allocations in this examination hall. Faculty invigilators are sandboxed strictly to their assigned duties."}
            </p>
          </div>

          <div className="pt-2">
            {assignedRoomId && (
              <button
                onClick={() => setSelectedRoomId(assignedRoomId)}
                className="inline-flex w-full sm:w-auto min-h-[44px] items-center justify-center gap-2 px-5 py-2.5 rounded-xl font-bold text-xs bg-[#232730] text-[#D4B483] border border-white/[0.08] hover:bg-[#2E333D] active:scale-[0.98] transition"
              >
                <DoorOpen className="h-4 w-4 shrink-0" />
                <span>Return to Assigned Duty Room</span>
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="p-12 text-center text-xs text-[#9CA3AF] bg-[#1A1D24] border border-white/[0.08] rounded-2xl">
          Loading room roster...
        </div>
      )}
    </div>
  );
}

export default function InvigilatorRoomsPage() {
  return (
    <Suspense fallback={<div className="p-12 text-center text-xs text-[#9CA3AF] bg-[#1A1D24] border border-white/[0.08] rounded-2xl">Loading room roster...</div>}>
      <InvigilatorRoomsContent />
    </Suspense>
  );
}
