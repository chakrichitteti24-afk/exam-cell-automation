"use client";

import React, { useState, useEffect, useMemo } from "react";
import Link from "next/link";
import {
  Calendar,
  Clock,
  DoorOpen,
  Users,
  ArrowRight,
  Hourglass,
  History,
  CheckCircle2,
} from "lucide-react";
import { api, ApiDutyAssignment, ApiExam } from "@/lib/api";

type DutyTab = "ALL" | "PRESENT" | "PREVIOUS";

function DutyCard({ duty }: { duty: ApiDutyAssignment }) {
  const isPrev = Boolean(duty.is_previous);
  return (
    <div
      className={`bg-white border rounded-2xl p-4 sm:p-6 space-y-4 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-4 ${
        isPrev ? "border-slate-200 bg-slate-50/40" : "border-emerald-200"
      }`}
    >
      <div className="space-y-2.5 min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`px-3 py-1 rounded-xl border text-[10px] font-bold uppercase whitespace-nowrap ${
              isPrev
                ? "bg-slate-100 text-slate-700 border-slate-300"
                : "bg-emerald-50 text-emerald-700 border-emerald-200"
            }`}
          >
            {isPrev ? "Previous Duty" : "Present Duty"}
          </span>
          {duty.exam_type && (
            <span
              className={`px-2 py-0.5 rounded-md text-[10px] font-bold border ${
                duty.exam_type === "SEM"
                  ? "bg-violet-50 text-violet-700 border-violet-200"
                  : "bg-amber-50 text-amber-700 border-amber-200"
              }`}
            >
              {duty.exam_type}
            </span>
          )}
          {duty.session && (
            <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-sky-50 text-sky-700 border border-sky-200">
              {duty.session}
            </span>
          )}
          <span className="text-xs font-mono font-bold text-amber-700">
            {duty.subject_code}
          </span>
        </div>

        <h3 className="text-base sm:text-lg font-bold text-slate-900 tracking-tight">
          {duty.subject_name}
        </h3>

        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-slate-600">
          <div className="flex items-center gap-1.5 font-medium">
            <Calendar className="h-3.5 w-3.5 text-amber-700 shrink-0" />
            <span>{duty.exam_date}</span>
          </div>
          <div className="flex items-center gap-1.5 font-medium">
            <Clock className="h-3.5 w-3.5 text-amber-700 shrink-0" />
            <span>{duty.time_slot}</span>
          </div>
          <div className="flex items-center gap-1.5 font-bold text-slate-900">
            <DoorOpen className="h-3.5 w-3.5 text-amber-700 shrink-0" />
            <span>
              Room {duty.room_number} ({duty.block})
            </span>
          </div>
          <div className="flex items-center gap-1.5 font-medium">
            <Users className="h-3.5 w-3.5 text-slate-600 shrink-0" />
            <span>{duty.total_students} Candidates</span>
          </div>
          {(duty.present_count > 0 || duty.absent_count > 0) && (
            <div className="flex items-center gap-2 font-mono text-[11px]">
              <span className="text-emerald-700 font-bold">{duty.present_count} Present</span>
              <span className="text-rose-700 font-bold">{duty.absent_count} Absent</span>
            </div>
          )}
        </div>
      </div>

      <Link
        href={`/invigilator/rooms?room_id=${duty.room_id}&exam_id=${duty.exam_id}`}
        className={`${
          isPrev ? "apple-btn-secondary" : "apple-btn-primary"
        } flex items-center justify-center gap-2 px-5 py-2.5 min-h-[44px] rounded-xl text-xs active:scale-[0.98] transition w-full sm:w-auto shrink-0 whitespace-nowrap`}
      >
        <span>{isPrev ? "View Room Record" : "Open Room Seating"}</span>
        <ArrowRight className="h-3.5 w-3.5 shrink-0" />
      </Link>
    </div>
  );
}

export default function InvigilatorExamsPage() {
  const [duties, setDuties] = useState<ApiDutyAssignment[]>([]);
  const [exams, setExams] = useState<ApiExam[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<DutyTab>("ALL");

  useEffect(() => {
    let cancelled = false;
    async function loadData() {
      try {
        const [dutyList, examList] = await Promise.all([
          api.invigilators.myDuties(),
          api.exams.list(),
        ]);
        if (!cancelled) {
          setDuties(dutyList);
          setExams(examList);
        }
      } catch (err) {
        console.error("Failed to load duties or exams:", err);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    loadData();
    return () => {
      cancelled = true;
    };
  }, []);

  const presentDuties = useMemo(
    () => duties.filter((d) => !d.is_previous),
    [duties]
  );

  const previousDuties = useMemo(
    () => duties.filter((d) => Boolean(d.is_previous)),
    [duties]
  );

  const scheduledCount = useMemo(
    () => exams.filter((e) => e.status === "SCHEDULED" || e.status === "ACTIVE").length,
    [exams]
  );

  const showPresent = activeTab === "ALL" || activeTab === "PRESENT";
  const showPrevious = activeTab === "ALL" || activeTab === "PREVIOUS";

  return (
    <div className="space-y-6 text-slate-900">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900">
            Invigilation Duty Schedule
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            View all present/upcoming assignments and previous completed duties.
          </p>
        </div>

        {/* Duty Filter Tabs */}
        <div className="inline-flex rounded-xl bg-slate-100 p-1 border border-slate-200 self-start">
          <button
            type="button"
            onClick={() => setActiveTab("ALL")}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition whitespace-nowrap ${
              activeTab === "ALL"
                ? "bg-white text-slate-900 shadow-2xs"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            All ({duties.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("PRESENT")}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition whitespace-nowrap ${
              activeTab === "PRESENT"
                ? "bg-white text-emerald-700 shadow-2xs"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            Present ({presentDuties.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("PREVIOUS")}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition whitespace-nowrap ${
              activeTab === "PREVIOUS"
                ? "bg-white text-slate-900 shadow-2xs"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            Previous ({previousDuties.length})
          </button>
        </div>
      </div>

      {/* Summary KPIs */}
      <div className="grid grid-cols-3 gap-2.5 sm:gap-3">
        <div className="bg-white border border-slate-200 rounded-2xl p-3 sm:p-4 min-w-0">
          <div className="text-[10px] sm:text-[11px] font-bold uppercase text-emerald-700 flex items-center gap-1.5 whitespace-nowrap">
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">Present</span>
          </div>
          <div className="text-xl sm:text-2xl font-black font-mono text-slate-900 mt-1">
            {presentDuties.length}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-2xl p-3 sm:p-4 min-w-0">
          <div className="text-[10px] sm:text-[11px] font-bold uppercase text-slate-600 flex items-center gap-1.5 whitespace-nowrap">
            <History className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">Previous</span>
          </div>
          <div className="text-xl sm:text-2xl font-black font-mono text-slate-900 mt-1">
            {previousDuties.length}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-2xl p-3 sm:p-4 min-w-0">
          <div className="text-[10px] sm:text-[11px] font-bold uppercase text-amber-700 flex items-center gap-1.5 whitespace-nowrap">
            <Calendar className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">Total</span>
          </div>
          <div className="text-xl sm:text-2xl font-black font-mono text-slate-900 mt-1">
            {duties.length}
          </div>
        </div>
      </div>

      <div className="space-y-6">
        {loading ? (
          <div className="p-8 text-center text-xs text-slate-600 bg-white border border-slate-200 rounded-2xl">
            Loading duty assignments...
          </div>
        ) : (
          <>
            {/* Present / Active Duties Section */}
            {showPresent && (
              <div className="space-y-3">
                <h2 className="text-xs font-bold text-slate-700 uppercase tracking-wider px-1 flex items-center gap-1.5">
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-700" />
                  <span>Present &amp; Upcoming Duties ({presentDuties.length})</span>
                </h2>
                {presentDuties.length > 0 ? (
                  presentDuties.map((duty) => <DutyCard key={`present-${duty.id}`} duty={duty} />)
                ) : scheduledCount > 0 ? (
                  <div className="rounded-2xl border border-amber-200 bg-amber-50/50 p-6 space-y-2">
                    <div className="flex items-center gap-2">
                      <Hourglass className="h-4 w-4 text-amber-700" />
                      <span className="text-sm font-bold text-amber-700">
                        No Present Duties Assigned Yet
                      </span>
                    </div>
                    <p className="text-xs text-slate-600">
                      {scheduledCount} examination{scheduledCount > 1 ? "s" : ""} scheduled. Present duties will appear once assigned by the administrator.
                    </p>
                  </div>
                ) : (
                  <div className="p-6 text-center text-xs text-slate-600 border border-slate-200 rounded-2xl bg-white">
                    No present invigilation duties assigned.
                  </div>
                )}
              </div>
            )}

            {/* Previous / Completed Duties Section */}
            {showPrevious && (
              <div className="space-y-3">
                <h2 className="text-xs font-bold text-slate-700 uppercase tracking-wider px-1 flex items-center gap-1.5">
                  <History className="h-3.5 w-3.5 text-slate-600" />
                  <span>Previous Duties ({previousDuties.length})</span>
                </h2>
                {previousDuties.length > 0 ? (
                  previousDuties.map((duty) => <DutyCard key={`prev-${duty.id}`} duty={duty} />)
                ) : (
                  <div className="p-6 text-center text-xs text-slate-500 border border-slate-200 rounded-2xl bg-white">
                    No previous invigilation duties recorded yet.
                  </div>
                )}
              </div>
            )}
          </>
        )}

        {/* General upcoming examinations */}
        <div className="pt-2">
          <h2 className="text-xs font-bold text-slate-600 uppercase tracking-wider mb-3 px-1">
            Examination Timetable
          </h2>
          <div className="rounded-2xl border border-slate-200 bg-white divide-y divide-slate-200 overflow-hidden shadow-xs">
            {exams.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                No examinations scheduled.
              </div>
            ) : (
              exams.map((ex) => (
                <div
                  key={ex.id}
                  className="p-4 flex flex-col sm:flex-row sm:items-center items-start justify-between gap-2.5 sm:gap-3 text-xs"
                >
                  <div className="min-w-0 flex-1">
                    <div className="font-bold text-slate-900">
                      <span className="text-amber-700 font-mono mr-2">{ex.subject_code}</span>
                      <span>{ex.subject_name}</span>
                    </div>
                    <div className="text-slate-600 text-[11px] mt-1">
                      {ex.exam_date} • {ex.start_time} - {ex.end_time} • {ex.enrolled_students_count} Candidates
                    </div>
                  </div>
                  <span
                    className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold border shrink-0 whitespace-nowrap ${
                      ex.status === "ACTIVE"
                        ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                        : "bg-slate-100 text-slate-600 border-slate-300"
                    }`}
                  >
                    {ex.status}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
