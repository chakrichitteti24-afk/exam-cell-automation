"use client";

import React, { useState, useEffect, useMemo, useCallback } from "react";
import Link from "next/link";
import {
  DoorOpen,
  Calendar,
  Clock,
  Users,
  ShieldCheck,
  UserCheck,
  History,
  ArrowRight,
} from "lucide-react";
import { BentoGrid, BentoCard } from "@/components/ui/bento-grid";
import { RoomSeatingGrid } from "@/components/seating/RoomSeatingGrid";
import { api, ApiDutyAssignment, isAbortError, mapApiMatrixToRoomMatrix } from "@/lib/api";
import { RoomSeatingMatrix } from "@/types";
import { useAuth } from "@/context/AuthContext";

function toggleSeatPresence(
  prev: RoomSeatingMatrix | null,
  allocId: string,
  isPresent: boolean
): RoomSeatingMatrix | null {
  if (!prev) return null;
  return {
    ...prev,
    benches: prev.benches.map((b) => {
      const seat1 = b.seat1 && b.seat1.id === allocId ? { ...b.seat1, isPresent } : b.seat1;
      const seat2 = b.seat2 && b.seat2.id === allocId ? { ...b.seat2, isPresent } : b.seat2;
      return seat1 === b.seat1 && seat2 === b.seat2 ? b : { ...b, seat1, seat2 };
    }),
  };
}

export default function InvigilatorDashboardPage() {
  const { user } = useAuth();
  const [duty, setDuty] = useState<ApiDutyAssignment | null>(null);
  const [previousDuties, setPreviousDuties] = useState<ApiDutyAssignment[]>([]);
  const [matrix, setMatrix] = useState<RoomSeatingMatrix | null>(null);
  const [loading, setLoading] = useState(true);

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
        const presentList = duties.filter((d) => !d.is_previous);
        const prevList = duties.filter((d) => Boolean(d.is_previous));
        setPreviousDuties(prevList);

        const activeDuty = presentList[0] || null;
        setDuty(activeDuty);

        if (activeDuty) {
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
        } else {
          setMatrix(null);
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

  const presentCount = useMemo(() => {
    if (!matrix) return 0;
    return matrix.benches.reduce((acc, b) => {
      const s1 = b.seat1 && b.seat1.isPresent !== false ? 1 : 0;
      const s2 =
        b.seat2 && !b.isSemSingleSeater && matrix.examType !== "SEM" && b.seat2.isPresent !== false
          ? 1
          : 0;
      return acc + s1 + s2;
    }, 0);
  }, [matrix]);

  const totalAllocated = matrix ? matrix.allocatedCount : duty?.total_students || 0;
  const isSem = matrix?.examType === "SEM";
  const benchCount = matrix?.totalBenches || 32;
  const totalCapacity = isSem ? benchCount : benchCount * 2;
  const absentCount = Math.max(0, totalAllocated - presentCount);
  const attendancePct = totalAllocated > 0 ? Math.round((presentCount / totalAllocated) * 100) : 100;

  const handleUpdateAttendance = useCallback(
    async (allocId: string, isPresent: boolean) => {
      if (!duty || !matrix) return;

      setMatrix((prev) => toggleSeatPresence(prev, allocId, isPresent));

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
          setMatrix((prev) => toggleSeatPresence(prev, allocId, !isPresent));
          window.dispatchEvent(
            new CustomEvent("gkce-notification-received", {
              detail: {
                title: "Sync Failed",
                body: "Attendance could not be saved to the server. Please retry.",
              },
            })
          );
        }
      }
    },
    [duty, matrix]
  );

  return (
    <div className="space-y-6 text-slate-900">
      {/* Top Banner */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900">
            Invigilator Duty Desk
          </h1>
          <span
            className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold border whitespace-nowrap ${
              duty
                ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                : "bg-slate-100 text-slate-600 border-slate-200"
            }`}
          >
            {duty ? "Active Duty" : "No Active Duty"}
          </span>
        </div>
        <span className="text-xs text-slate-600 font-medium">
          Supervisor: <strong className="text-slate-900">{user?.name || "Faculty"}</strong>
        </span>
      </div>

      {/* Bento Grid Overview */}
      <BentoGrid cols={4}>
        {/* Main Duty Spotlight Bento Card */}
        <BentoCard
          colSpan={2}
          rowSpan={1}
          title="Assigned Examination Duty"
          subtitle={`Room ${duty?.room_number || "---"} · ${duty?.block || "---"}`}
          icon={<DoorOpen className="h-4 w-4" />}
          badge={
            duty ? (
              <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full bg-slate-100 text-amber-700 border border-slate-300 whitespace-nowrap">
                <ShieldCheck className="h-3 w-3 shrink-0" /> Assigned Hall
              </span>
            ) : undefined
          }
        >
          <div className="space-y-3 mt-1">
            <div className="flex items-start justify-between gap-3 flex-wrap sm:flex-nowrap">
              <div className="min-w-0 flex-1">
                <h3 className="text-base font-bold text-slate-900">
                  {duty ? `${duty.subject_name} (${duty.subject_code})` : "No Active Duty Scheduled"}
                </h3>
                <p className="text-xs text-slate-600 mt-0.5">
                  {isSem ? "Semester Exam (1/Bench)" : "Mid Exam (2/Bench)"}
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
              {attendancePct}%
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
            <div className="mt-2 w-full h-1.5 rounded-full bg-slate-100 overflow-hidden border border-slate-200">
              <div
                className="h-1.5 rounded-full bg-[#D4B483] transition-all"
                style={{ width: `${attendancePct}%` }}
              />
            </div>
          </div>
        </BentoCard>

        {/* Room Capacity Bento Card */}
        <BentoCard
          colSpan={1}
          rowSpan={1}
          title="Bench Layout"
          subtitle="Hall capacity"
          icon={<Users className="h-4 w-4" />}
          badge={
            <span className="text-[10px] font-bold text-blue-700 bg-blue-50 border border-blue-200 px-2.5 py-0.5 rounded-full font-mono whitespace-nowrap">
              {benchCount} Benches
            </span>
          }
        >
          <div className="mt-2">
            <p className="text-3xl font-black text-slate-900 font-mono">
              {totalCapacity} Seats
            </p>
            <p className="text-[11px] text-slate-600 font-medium mt-1">
              {isSem ? "1 candidate / bench (Sem)" : "2 candidates / bench (Mid)"}
            </p>
          </div>
        </BentoCard>
      </BentoGrid>

      {/* Seating Arrangement Matrix */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-7 shadow-sm space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-slate-200">
          <h2 className="text-base font-bold text-slate-900">
            Room {duty?.room_number || "---"} Seating &amp; Attendance
          </h2>
          <span className="text-xs text-slate-500">
            Attendance saves automatically on toggle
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

      {/* Previous Duties Quick History */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-6 shadow-sm space-y-3">
        <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-200">
          <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <History className="h-4 w-4 text-slate-600" />
            <span>Previous Duties ({previousDuties.length})</span>
          </h2>
          <Link
            href="/invigilator/exams"
            className="inline-flex items-center gap-1 text-xs font-semibold text-amber-700 hover:text-amber-900"
          >
            <span>View All Duties</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>

        {previousDuties.length === 0 ? (
          <p className="text-xs text-slate-500 py-3">
            No previous invigilation duties recorded yet.
          </p>
        ) : (
          <div className="divide-y divide-slate-100">
            {previousDuties.slice(0, 5).map((prev) => (
              <div
                key={prev.id}
                className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
              >
                <div className="min-w-0">
                  <div className="font-bold text-slate-900 flex flex-wrap items-center gap-2">
                    <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 border border-slate-200 text-[10px] font-bold">
                      Room {prev.room_number} ({prev.block})
                    </span>
                    <span className="font-mono text-amber-700">{prev.subject_code}</span>
                    <span className="truncate">{prev.subject_name}</span>
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    {prev.exam_date} • {prev.session || prev.time_slot} • {prev.total_students} Candidates
                    {(prev.present_count > 0 || prev.absent_count > 0) && (
                      <span className="ml-2 font-mono">
                        ({prev.present_count} Present / {prev.absent_count} Absent)
                      </span>
                    )}
                  </div>
                </div>
                <Link
                  href={`/invigilator/rooms?room_id=${prev.room_id}&exam_id=${prev.exam_id}`}
                  className="text-xs font-semibold text-slate-700 hover:text-amber-700 whitespace-nowrap"
                >
                  View Roster →
                </Link>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
