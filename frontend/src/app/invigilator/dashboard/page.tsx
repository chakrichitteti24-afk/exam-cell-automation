"use client";

import React, { useState, useEffect, useMemo, useCallback } from "react";
import Link from "next/link";
import {
  DoorOpen,
  Calendar,
  Clock,
  Users,
  CheckCircle2,
  History,
  ArrowRight,
  UserCheck,
} from "lucide-react";
import { RoomSeatingGrid } from "@/components/seating/RoomSeatingGrid";
import { api, ApiDutyAssignment, isAbortError, mapApiMatrixToRoomMatrix } from "@/lib/api";
import { RoomSeatingMatrix } from "@/types";
import { useAuth } from "@/context/AuthContext";
import { useToast } from "@/components/ui/ToastProvider";

type DashboardTab = "PRESENT" | "PAST";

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
  const { toast } = useToast();
  const [activeTab, setActiveTab] = useState<DashboardTab>("PRESENT");
  const [presentDuties, setPresentDuties] = useState<ApiDutyAssignment[]>([]);
  const [pastDuties, setPastDuties] = useState<ApiDutyAssignment[]>([]);
  const [selectedDutyId, setSelectedDutyId] = useState<number | null>(null);
  const [matrix, setMatrix] = useState<RoomSeatingMatrix | null>(null);
  const [loading, setLoading] = useState(true);
  const [matrixLoading, setMatrixLoading] = useState(false);

  const selectedDuty = useMemo(
    () => presentDuties.find((d) => d.id === selectedDutyId) || presentDuties[0] || null,
    [presentDuties, selectedDutyId]
  );

  useEffect(() => {
    let cancelled = false;

    async function loadDuties() {
      setLoading(true);
      try {
        const duties = await api.invigilators.myDuties();
        if (cancelled) return;
        const presentList = duties.filter((d) => !d.is_previous);
        const pastList = duties.filter((d) => Boolean(d.is_previous));
        setPresentDuties(presentList);
        setPastDuties(pastList);
        setSelectedDutyId((prev) =>
          prev && presentList.some((d) => d.id === prev) ? prev : presentList[0]?.id ?? null
        );
      } catch (err) {
        if (!cancelled && !isAbortError(err)) {
          console.error("Failed to load duties:", err);
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    loadDuties();

    const handleNotif = () => {
      loadDuties();
    };
    window.addEventListener("gkce-notification-received", handleNotif);
    return () => {
      cancelled = true;
      window.removeEventListener("gkce-notification-received", handleNotif);
    };
  }, []);

  useEffect(() => {
    if (activeTab !== "PRESENT" || !selectedDuty) {
      return;
    }

    const controller = new AbortController();
    async function loadMatrix() {
      setMatrixLoading(true);
      try {
        const apiMatrix = await api.allocation.getRoomMatrix(
          selectedDuty!.room_id,
          selectedDuty!.exam_id,
          controller.signal
        );
        if (!controller.signal.aborted) {
          setMatrix(mapApiMatrixToRoomMatrix(apiMatrix, selectedDuty!.exam_id));
        }
      } catch (err) {
        if (!controller.signal.aborted && !isAbortError(err)) {
          console.error("Failed to load seating matrix:", err);
          setMatrix(null);
        }
      } finally {
        if (!controller.signal.aborted) {
          setMatrixLoading(false);
        }
      }
    }

    void loadMatrix();
    return () => controller.abort();
  }, [activeTab, selectedDuty]);

  const activeMatrix = activeTab === "PRESENT" && selectedDuty ? matrix : null;

  const presentCount = useMemo(() => {
    if (!activeMatrix) return selectedDuty?.present_count || 0;
    return activeMatrix.benches.reduce((acc, b) => {
      const s1 = b.seat1 && b.seat1.isPresent !== false ? 1 : 0;
      const s2 =
        b.seat2 && !b.isSemSingleSeater && activeMatrix.examType !== "SEM" && b.seat2.isPresent !== false
          ? 1
          : 0;
      return acc + s1 + s2;
    }, 0);
  }, [activeMatrix, selectedDuty]);

  const totalAllocated = activeMatrix ? activeMatrix.allocatedCount : selectedDuty?.total_students || 0;
  const absentCount = Math.max(0, totalAllocated - presentCount);

  const handleUpdateAttendance = useCallback(
    async (allocId: string, isPresent: boolean) => {
      if (!selectedDuty || !activeMatrix) return;

      setMatrix((prev) => toggleSeatPresence(prev, allocId, isPresent));

      const parts = allocId.split("-");
      const seatExamId = parts[1] ? Number(parts[1]) : selectedDuty.exam_id;
      const studentId = Number(parts[2]);

      if (!isNaN(studentId)) {
        try {
          await api.attendance.mark({
            exam_id: seatExamId || selectedDuty.exam_id,
            student_id: studentId,
            room_id: selectedDuty.room_id,
            status: isPresent ? "PRESENT" : "ABSENT",
          });
        } catch (err) {
          console.error("Failed to sync attendance with backend:", err);
          setMatrix((prev) => toggleSeatPresence(prev, allocId, !isPresent));
          toast({
            variant: "error",
            title: "Sync Failed",
            description: "Attendance could not be saved to the server. Please retry.",
          });
        }
      }
    },
    [selectedDuty, activeMatrix, toast]
  );

  return (
    <div className="space-y-6 text-slate-900">
      {/* Simple Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900">
            Invigilator Dashboard
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            {user?.name || "Faculty Invigilator"}
            {user?.email ? ` • ${user.email}` : ""}
          </p>
        </div>
      </div>

      {/* ONLY Two Buttons: Present Duties & Past Duties */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <button
          type="button"
          onClick={() => setActiveTab("PRESENT")}
          className={`flex items-center justify-between p-5 rounded-2xl border-2 text-left transition-all cursor-pointer active:scale-[0.99] ${
            activeTab === "PRESENT"
              ? "bg-emerald-50 border-emerald-500 text-emerald-950 shadow-sm"
              : "bg-white border-slate-200 text-slate-700 hover:border-emerald-300"
          }`}
        >
          <div className="flex items-center gap-3.5 min-w-0">
            <div
              className={`h-12 w-12 rounded-xl flex items-center justify-center shrink-0 ${
                activeTab === "PRESENT"
                  ? "bg-emerald-600 text-white"
                  : "bg-emerald-50 text-emerald-700 border border-emerald-200"
              }`}
            >
              <CheckCircle2 className="h-6 w-6" />
            </div>
            <div className="min-w-0">
              <div className="text-base font-bold">Present Duties</div>
              <div className="text-xs text-slate-500">Current &amp; upcoming exam halls</div>
            </div>
          </div>
          <span
            className={`px-3 py-1 rounded-full text-sm font-black font-mono shrink-0 ${
              activeTab === "PRESENT"
                ? "bg-emerald-600 text-white"
                : "bg-slate-100 text-slate-700"
            }`}
          >
            {presentDuties.length}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab("PAST")}
          className={`flex items-center justify-between p-5 rounded-2xl border-2 text-left transition-all cursor-pointer active:scale-[0.99] ${
            activeTab === "PAST"
              ? "bg-slate-900 border-slate-900 text-white shadow-sm"
              : "bg-white border-slate-200 text-slate-700 hover:border-slate-400"
          }`}
        >
          <div className="flex items-center gap-3.5 min-w-0">
            <div
              className={`h-12 w-12 rounded-xl flex items-center justify-center shrink-0 ${
                activeTab === "PAST"
                  ? "bg-white text-slate-900"
                  : "bg-slate-100 text-slate-700 border border-slate-200"
              }`}
            >
              <History className="h-6 w-6" />
            </div>
            <div className="min-w-0">
              <div className="text-base font-bold">Past Duties</div>
              <div className="text-xs opacity-75">Completed duty history</div>
            </div>
          </div>
          <span
            className={`px-3 py-1 rounded-full text-sm font-black font-mono shrink-0 ${
              activeTab === "PAST"
                ? "bg-white text-slate-900"
                : "bg-slate-100 text-slate-700"
            }`}
          >
            {pastDuties.length}
          </span>
        </button>
      </div>

      {/* Content Area */}
      {loading ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-12 text-center text-xs text-slate-500">
          Loading your duties...
        </div>
      ) : activeTab === "PRESENT" ? (
        presentDuties.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-2xl p-12 text-center space-y-2">
            <CheckCircle2 className="h-8 w-8 text-slate-300 mx-auto" />
            <p className="text-sm font-bold text-slate-700">No Present Duties Assigned</p>
            <p className="text-xs text-slate-500">
              When the exam cell assigns you a room, it will appear here automatically.
            </p>
          </div>
        ) : (
          <div className="space-y-5">
            {/* Present Duty Cards (select one if multiple) */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
              {presentDuties.map((duty) => {
                const isSelected = selectedDuty?.id === duty.id;
                return (
                  <button
                    key={duty.id}
                    type="button"
                    onClick={() => setSelectedDutyId(duty.id)}
                    className={`p-4 sm:p-5 rounded-2xl border text-left transition-all cursor-pointer space-y-3 ${
                      isSelected
                        ? "bg-white border-emerald-500 ring-2 ring-emerald-500/20 shadow-sm"
                        : "bg-white border-slate-200 hover:border-slate-300"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5 mb-1">
                          <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                            {duty.exam_type || "MID"}
                          </span>
                          {duty.session && (
                            <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-sky-50 text-sky-700 border border-sky-200">
                              {duty.session}
                            </span>
                          )}
                          <span className="text-xs font-mono font-bold text-amber-700">
                            {duty.subject_code}
                          </span>
                        </div>
                        <h3 className="text-sm font-bold text-slate-900 truncate">
                          {duty.subject_name}
                        </h3>
                      </div>
                      <div className="text-right shrink-0">
                        <div className="text-lg font-black font-mono text-amber-700">
                          Room {duty.room_number}
                        </div>
                        <div className="text-[11px] font-medium text-slate-500">
                          {duty.block}
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-slate-600 pt-2 border-t border-slate-100">
                      <span className="inline-flex items-center gap-1.5">
                        <Calendar className="h-3.5 w-3.5 text-amber-700" />
                        {duty.exam_date}
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <Clock className="h-3.5 w-3.5 text-amber-700" />
                        {duty.time_slot}
                      </span>
                      <span className="inline-flex items-center gap-1.5 font-semibold text-slate-800">
                        <Users className="h-3.5 w-3.5 text-slate-500" />
                        {duty.total_students} Students
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Selected Present Duty Room Seating & Attendance */}
            {selectedDuty && (
              <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-6 shadow-sm space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-200">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <DoorOpen className="h-5 w-5 text-amber-700 shrink-0" />
                    <div className="min-w-0">
                      <h2 className="text-base font-bold text-slate-900 truncate">
                        Room {selectedDuty.room_number} ({selectedDuty.block}) — Seating &amp; Attendance
                      </h2>
                      <p className="text-[11px] text-slate-500">
                        {selectedDuty.subject_code} · {selectedDuty.exam_date} · {selectedDuty.time_slot}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-3 text-xs font-mono shrink-0">
                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200 font-bold">
                      <UserCheck className="h-3.5 w-3.5" />
                      {presentCount} Present
                    </span>
                    <span className="px-2.5 py-1 rounded-lg bg-rose-50 text-rose-700 border border-rose-200 font-bold">
                      {absentCount} Absent
                    </span>
                  </div>
                </div>

                {matrixLoading ? (
                  <div className="p-10 text-center text-xs text-slate-500">
                    Loading Room {selectedDuty.room_number} seating layout...
                  </div>
                ) : activeMatrix ? (
                  <RoomSeatingGrid
                    matrix={activeMatrix}
                    onUpdateAttendance={handleUpdateAttendance}
                    interactive={true}
                  />
                ) : (
                  <div className="p-10 text-center text-xs text-slate-500">
                    No seating allocation found for Room {selectedDuty.room_number} yet.
                  </div>
                )}
              </div>
            )}
          </div>
        )
      ) : pastDuties.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-12 text-center space-y-2">
          <History className="h-8 w-8 text-slate-300 mx-auto" />
          <p className="text-sm font-bold text-slate-700">No Past Duties Yet</p>
          <p className="text-xs text-slate-500">
            Your completed invigilation duties will appear here.
          </p>
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-2xl divide-y divide-slate-100 overflow-hidden shadow-sm">
          {pastDuties.map((duty) => (
            <div
              key={duty.id}
              className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50/70 transition-colors"
            >
              <div className="space-y-1.5 min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="px-2.5 py-0.5 rounded-lg bg-slate-900 text-white text-[11px] font-bold font-mono">
                    Room {duty.room_number}
                  </span>
                  <span className="text-xs text-slate-500 font-medium">{duty.block}</span>
                  <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-slate-100 text-slate-700 border border-slate-200">
                    {duty.exam_type || "MID"}
                  </span>
                  {duty.session && (
                    <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-sky-50 text-sky-700 border border-sky-200">
                      {duty.session}
                    </span>
                  )}
                </div>

                <div className="text-sm font-bold text-slate-900">
                  <span className="font-mono text-amber-700 mr-2">{duty.subject_code}</span>
                  <span>{duty.subject_name}</span>
                </div>

                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
                  <span className="inline-flex items-center gap-1">
                    <Calendar className="h-3.5 w-3.5 text-slate-400" />
                    {duty.exam_date}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <Clock className="h-3.5 w-3.5 text-slate-400" />
                    {duty.time_slot}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <Users className="h-3.5 w-3.5 text-slate-400" />
                    {duty.total_students} Students
                  </span>
                  <span className="font-mono text-[11px]">
                    <strong className="text-emerald-700">{duty.present_count} Present</strong>
                    {" / "}
                    <strong className="text-rose-700">{duty.absent_count} Absent</strong>
                  </span>
                </div>
              </div>

              <Link
                href={`/invigilator/rooms?room_id=${duty.room_id}&exam_id=${duty.exam_id}`}
                className="apple-btn-secondary inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold shrink-0 whitespace-nowrap"
              >
                <span>View Roster</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
