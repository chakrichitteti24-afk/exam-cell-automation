"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import {
  Calendar,
  Clock,
  DoorOpen,
  Users,
  ArrowRight,
  Hourglass,
} from "lucide-react";
import { api, ApiDutyAssignment, ApiExam } from "@/lib/api";

export default function InvigilatorExamsPage() {
  const [duties, setDuties] = useState<ApiDutyAssignment[]>([]);
  const [exams, setExams] = useState<ApiExam[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    async function loadData() {
      try {
        const [dutyList, examList] = await Promise.all([
          api.invigilators.myDuties(),
          api.exams.list(),
        ]);
        setDuties(dutyList);
        setExams(examList);
      } catch (err) {
        console.error("Failed to load duties or exams:", err);
      } finally {
        setLoading(false);
      }
    }
    loadData();
  }, []);

  const hasActiveExams = exams.some((e) => e.status === "ACTIVE");
  const scheduledExams = exams.filter((e) => e.status === "SCHEDULED");

  return (
    <div className="space-y-6 text-slate-900">
      <div>
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900">
            Invigilation Duty Schedule
          </h1>
          <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-slate-100 text-amber-700 border border-slate-200 whitespace-nowrap">
            Supervision Desk
          </span>
        </div>
        <p className="text-xs text-slate-600 mt-1">
          Review your upcoming exam supervision duties and assigned examination halls.
        </p>
      </div>

      <div className="space-y-4">
        {loading ? (
          <div className="p-8 text-center text-xs text-slate-600 bg-white border border-slate-200 rounded-2xl">
            Loading duty assignments...
          </div>
        ) : duties.length > 0 ? (
          <>
            {duties.map((duty) => (
              <div
                key={duty.id}
                className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-7 space-y-4 shadow-md flex flex-col md:flex-row md:items-center justify-between gap-4"
              >
                <div className="space-y-2.5 min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="px-3 py-1 rounded-xl bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-bold uppercase whitespace-nowrap">
                      Active Duty
                    </span>
                    <span className="text-xs font-mono font-bold text-amber-700">
                      {duty.subject_code}
                    </span>
                  </div>

                  <h3 className="text-base sm:text-lg font-bold text-slate-900 tracking-tight">{duty.subject_name}</h3>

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
                      <span>Room {duty.room_number} (Block {duty.block})</span>
                    </div>
                    <div className="flex items-center gap-1.5 font-medium">
                      <Users className="h-3.5 w-3.5 text-slate-600 shrink-0" />
                      <span>{duty.total_students} Candidates</span>
                    </div>
                  </div>
                </div>

                <Link
                  href={`/invigilator/rooms?room_id=${duty.room_id}&exam_id=${duty.exam_id}`}
                  className="apple-btn-primary flex items-center justify-center gap-2 px-5 py-2.5 min-h-[44px] rounded-xl text-xs active:scale-[0.98] transition w-full sm:w-auto shrink-0 whitespace-nowrap"
                >
                  <span>Open Room Seating Chart</span>
                  <ArrowRight className="h-3.5 w-3.5 shrink-0" />
                </Link>
              </div>
            ))}
          </>
        ) : (
          hasActiveExams || scheduledExams.length > 0 ? (
            <div className="rounded-2xl border border-amber-200 bg-amber-50/50 p-6 space-y-2">
              <div className="flex items-center gap-2">
                <Hourglass className="h-4 w-4 text-amber-700" />
                <span className="text-sm font-bold text-amber-700">No Duties Assigned Yet</span>
              </div>
              <p className="text-xs text-slate-600">
                {scheduledExams.length} examination{scheduledExams.length > 1 ? "s" : ""} are scheduled.
                Your duty will appear here once the administrator runs the allocation engine.
              </p>
            </div>
          ) : (
            <div className="p-8 text-center text-xs text-slate-600 border border-slate-200 rounded-2xl bg-white">
              No invigilation duties currently assigned to your faculty profile.
            </div>
          )
        )}

        {/* General upcoming examinations */}
        <div className="pt-4">
          <h2 className="text-xs font-bold text-slate-600 uppercase tracking-wider mb-3 px-1">
            Institutional Examination Timetable
          </h2>
          <div className="rounded-2xl border border-slate-200 bg-white divide-y divide-white/[0.08] overflow-hidden shadow-xs">
            {exams.map((ex) => (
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
                <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold border shrink-0 whitespace-nowrap ${
                  ex.status === "ACTIVE"
                    ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                    : "bg-slate-100 text-slate-600 border-slate-300"
                }`}>
                  {ex.status}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
