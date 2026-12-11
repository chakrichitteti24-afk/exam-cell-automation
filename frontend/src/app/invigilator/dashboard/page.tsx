"use client";

import React, { useState, useEffect } from "react";
import {
  DoorOpen,
  Calendar,
  Clock,
  Users,
  ShieldCheck,
  UserCheck,
  FileCheck2,
} from "lucide-react";
import { BentoGrid, BentoCard } from "@/components/ui/bento-grid";
import { RoomSeatingGrid } from "@/components/seating/RoomSeatingGrid";
import { api, ApiDutyAssignment, isAbortError, mapApiMatrixToRoomMatrix } from "@/lib/api";
import { RoomSeatingMatrix } from "@/types";
import { useAuth } from "@/context/AuthContext";

export default function InvigilatorDashboardPage() {
  const { user } = useAuth();
  const [duty, setDuty] = useState<ApiDutyAssignment | null>(null);
  const [matrix, setMatrix] = useState<RoomSeatingMatrix | null>(null);
  const [loading, setLoading] = useState(true);
  const [attendanceSubmitted, setAttendanceSubmitted] = useState(false);

  useEffect(() => {
    let activeController: AbortController | null = null;

    async function loadDutyAndMatrix() {
      activeController?.abort();
      const controller = new AbortController();
      activeController = controller;
      setLoading(true);
      try {
        const duties = await api.invigilators.myDuties();
        if (controller.signal.aborted) return;
        if (duties.length > 0) {
          const activeDuty = duties[0];
          setDuty(activeDuty);

          try {
            const apiMatrix = await api.allocation.getRoomMatrix(
              activeDuty.room_id,
              activeDuty.exam_id,
              controller.signal
            );
            if (!controller.signal.aborted) {
              setMatrix(mapApiMatrixToRoomMatrix(apiMatrix, activeDuty.exam_id));
            }
          } catch (matrixErr) {
            if (!controller.signal.aborted && !isAbortError(matrixErr)) {
              console.error("Failed to load seating matrix:", matrixErr);
            }
          }
        }
      } catch (err) {
        if (!controller.signal.aborted && !isAbortError(err)) {
          console.error("Failed to load duty roster:", err);
        }
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      }
    }

    loadDutyAndMatrix();

    const handleNotif = () => {
      loadDutyAndMatrix();
    };
    window.addEventListener("gkce-notification-received", handleNotif);
    return () => {
      activeController?.abort();
      window.removeEventListener("gkce-notification-received", handleNotif);
    };
  }, []);

  // Calculate live presence from matrix
  const presentCount = matrix
    ? matrix.benches.reduce((acc, b) => {
        return (
          acc +
          (b.seat1 && b.seat1.isPresent !== false ? 1 : 0) +
          (b.seat2 && !b.isSemSingleSeater && matrix.examType !== "SEM" && b.seat2.isPresent !== false ? 1 : 0)
        );
      }, 0)
    : 0;

  const totalAllocated = matrix ? matrix.allocatedCount : (duty?.total_students || 0);
  const isSem = matrix?.examType === "SEM";
  const totalCapacity = matrix ? (isSem ? 32 : 64) : 64;
  const absentCount = Math.max(0, totalAllocated - presentCount);

  const handleUpdateAttendance = async (allocId: string, isPresent: boolean) => {
    if (!duty || !matrix) return;

    // Optimistic update
    setMatrix((prev) => {
      if (!prev) return null;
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

    const parts = allocId.split("-");
    const seatExamId = parts[1] ? Number(parts[1]) : duty.exam_id;
    const studentId = Number(parts[2]);

    if (!isNaN(studentId)) {
      try {
        await api.attendance.mark({
          exam_id: seatExamId || duty.exam_id,
          student_id: studentId,
          room_id: duty.room_id,
          status: isPresent ? "PRESENT" : "ABSENT",
        });
      } catch (err) {
        console.error("Failed to sync attendance with backend:", err);
        // Rollback optimistic update
        setMatrix((prev) => {
          if (!prev) return null;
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
        // Notify user of sync failure
        window.dispatchEvent(new CustomEvent("gkce-notification-received", {
          detail: {
            title: "Sync Failed",
            body: "Attendance could not be saved to the server. Please retry.",
          },
        }));
      }
    }
  };

  const handleSubmitAttendance = () => {
    setAttendanceSubmitted(true);
    setTimeout(() => setAttendanceSubmitted(false), 3000);
  };

  return (
    <div className="space-y-6 text-slate-900">
      {/* Top Banner */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900">
              Invigilator Duty Desk
            </h1>
            <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 whitespace-nowrap">
              Active Duty Session
            </span>
          </div>
          <p className="text-xs text-slate-600 mt-1">
            Real-time examination room supervision, 32-bench layout verification, and live candidate attendance recording.
          </p>
        </div>

        <button
          onClick={handleSubmitAttendance}
          className="apple-btn-primary flex items-center justify-center gap-2 px-5 py-2.5 min-h-[44px] rounded-xl text-xs shadow-sm active:scale-[0.98] transition w-full sm:w-auto shrink-0 whitespace-nowrap"
        >
          <FileCheck2 className="h-4 w-4 shrink-0" />
          <span>{attendanceSubmitted ? "Attendance Register Saved!" : "Submit Attendance Sheet"}</span>
        </button>
      </div>

      {/* Bento Grid Overview */}
      <BentoGrid cols={4}>
        {/* Main Duty Spotlight Bento Card */}
        <BentoCard
          colSpan={2}
          rowSpan={1}
          title="Assigned Examination Duty"
          subtitle={`Authorized Room ${duty?.room_number || "---"} · ${duty?.block || "---"}`}
          icon={<DoorOpen className="h-4 w-4" />}
          badge={
            <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full bg-slate-100 text-amber-700 border border-slate-300 whitespace-nowrap">
              <ShieldCheck className="h-3 w-3 shrink-0" /> Authorized Hall
            </span>
          }
        >
          <div className="space-y-3 mt-1">
            <div className="flex items-start justify-between gap-3 flex-wrap sm:flex-nowrap">
              <div className="min-w-0 flex-1">
                <h3 className="text-base font-bold text-slate-900">
                  {duty ? `${duty.subject_name} (${duty.subject_code})` : "No Active Duty Scheduled"}
                </h3>
                <p className="text-xs text-slate-600 mt-0.5">
                  Examination Session • GKCE
                </p>
              </div>
              <div className="text-left sm:text-right shrink-0">
                <span className="text-xl sm:text-2xl font-black text-amber-700 font-mono whitespace-nowrap">
                  Room {duty?.room_number || "---"}
                </span>
                <span className="text-xs text-slate-600 font-semibold block">{duty?.block || "---"}</span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-slate-600 pt-2 border-t border-slate-200">
              <div className="flex items-center gap-1.5 font-medium">
                <Calendar className="h-3.5 w-3.5 text-amber-700" />
                <span>{duty?.exam_date || "N/A"}</span>
              </div>
              <div className="flex items-center gap-1.5 font-medium">
                <Clock className="h-3.5 w-3.5 text-amber-700" />
                <span>{duty?.time_slot || "N/A"}</span>
              </div>
            </div>
          </div>
        </BentoCard>

        {/* Headcount Attendance Bento Card */}
        <BentoCard
          colSpan={1}
          rowSpan={1}
          title="Attendance"
          subtitle="Live headcount"
          icon={<UserCheck className="h-4 w-4" />}
          badge={
            <span className="text-[10px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 rounded-full font-mono whitespace-nowrap">
              {totalAllocated > 0 ? ((presentCount / totalAllocated) * 100).toFixed(0) : 100}%
            </span>
          }
        >
          <div className="mt-2">
            <div className="flex items-baseline gap-1.5">
              <span className="text-3xl font-black text-slate-900 font-mono">{presentCount}</span>
              <span className="text-xs font-mono font-bold text-slate-600">/ {totalAllocated}</span>
            </div>
            <div className="flex items-center justify-between text-xs mt-1">
              <span className="text-emerald-700 font-bold font-mono">{presentCount} Present</span>
              <span className="text-rose-700 font-bold font-mono">{absentCount} Absent</span>
            </div>
            <div className="mt-2 w-full h-1.5 rounded-full bg-white overflow-hidden border border-slate-200">
              <div
                className="h-1.5 rounded-full bg-[#D4B483] transition-all"
                style={{ width: totalAllocated > 0 ? `${(presentCount / totalAllocated) * 100}%` : "100%" }}
              />
            </div>
          </div>
        </BentoCard>

        {/* Room Capacity Bento Card */}
        <BentoCard
          colSpan={1}
          rowSpan={1}
          title="Bench Layout"
          subtitle="Physical hall capacity"
          icon={<Users className="h-4 w-4" />}
          badge={
            <span className="text-[10px] font-bold text-blue-700 bg-blue-50 border border-[#475569] px-2.5 py-0.5 rounded-full font-mono whitespace-nowrap">
              32 Benches
            </span>
          }
        >
          <div className="mt-2">
            <p className="text-3xl font-black text-slate-900 font-mono">
              {totalCapacity} Seats
            </p>
            <p className="text-[11px] text-slate-600 font-medium mt-1">
              {isSem ? "1 candidate / bench (Sem Exam)" : "2 candidates / bench (Mid Exam)"}
            </p>
          </div>
        </BentoCard>
      </BentoGrid>

      {/* Seating Arrangement Matrix */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-7 shadow-lg space-y-4 sm:space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-slate-200">
          <div className="min-w-0">
            <h2 className="text-base font-bold text-slate-900">
              Room {duty?.room_number || "---"} Seating Layout &amp; Attendance Matrix
            </h2>
            <p className="text-xs text-slate-600">
              Click any candidate card to view hall ticket credentials, or click P/A to toggle attendance.
            </p>
          </div>
          <span className="text-xs text-amber-700 font-medium font-mono shrink-0 sm:whitespace-nowrap">
            Invigilator: {user?.name || "Faculty Supervisor"}
          </span>
        </div>

        {loading ? (
          <div className="p-12 text-center text-xs text-slate-600">
            Loading assigned examination hall seating matrix...
          </div>
        ) : matrix ? (
          <RoomSeatingGrid
            matrix={matrix}
            onUpdateAttendance={handleUpdateAttendance}
            interactive={true}
          />
        ) : (
          <div className="p-12 text-center text-xs text-slate-600">
            No active seating allocation found for this duty hall.
          </div>
        )}
      </div>
    </div>
  );
}
