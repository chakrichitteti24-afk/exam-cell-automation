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
    <div className="space-y-6">
      <div>
        <div className="flex items-center gap-2">
          <h1 className="text-2xl font-black tracking-tight text-slate-900">
            Invigilation Duty Schedule
          </h1>
          <span className="px-2 py-0.5 rounded-full text-xs font-bold bg-blue-100 text-blue-800">
            Live Duty Schedule
          </span>
        </div>
        <p className="text-xs text-slate-500 mt-1">
          Review your upcoming exam supervision duties and assigned examination halls.
        </p>
      </div>

      <div className="space-y-4">
        {loading ? (
          <div className="p-8 text-center text-xs text-slate-400">Loading duty assignments...</div>
        ) : duties.length > 0 ? (
          <>
            {duties.map((duty) => (
              <div
                key={duty.id}
                className="rounded-2xl border-2 border-blue-600 bg-white/60 backdrop-blur-xl p-6 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-4"
              >
                <div className="space-y-2">
                  <div className="flex items-center gap-2">
                    <span className="px-2.5 py-1 rounded-md bg-blue-600 text-white text-xs font-bold uppercase">
                      Active Duty
                    </span>
                    <span className="text-xs font-mono font-bold text-blue-600">
                      {duty.subject_code}
                    </span>
                  </div>

                  <h3 className="text-lg font-black text-slate-900">{duty.subject_name}</h3>

                  <div className="flex flex-wrap items-center gap-4 text-xs text-slate-500">
                    <div className="flex items-center gap-1.5 font-medium">
                      <Calendar className="h-3.5 w-3.5 text-slate-400" />
                      <span>{duty.exam_date}</span>
                    </div>
                    <div className="flex items-center gap-1.5 font-medium">
                      <Clock className="h-3.5 w-3.5 text-slate-400" />
                      <span>{duty.time_slot}</span>
                    </div>
                    <div className="flex items-center gap-1.5 font-bold text-blue-600">
                      <DoorOpen className="h-3.5 w-3.5" />
                      <span>Room {duty.room_number} (Block {duty.block})</span>
                    </div>
                    <div className="flex items-center gap-1.5 font-medium">
                      <Users className="h-3.5 w-3.5 text-slate-400" />
                      <span>{duty.total_students} Candidates</span>
                    </div>
                  </div>
                </div>

                <Link
                  href={`/invigilator/rooms/${duty.room_id}?exam_id=${duty.exam_id}`}
                  className="flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold shadow-sm shadow-blue-200 transition touch-target w-full sm:w-auto"
                >
                  <span>Open Room Seating Chart</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              </div>
            ))}
          </>
        ) : (
          /* No duties yet — show pending state if scheduled exams exist */
          hasActiveExams || scheduledExams.length > 0 ? (
            <div className="rounded-2xl border-2 border-amber-300 bg-amber-50/50 p-6 space-y-2">
              <div className="flex items-center gap-2">
                <Hourglass className="h-4 w-4 text-amber-600" />
                <span className="text-sm font-bold text-amber-700">No Duties Assigned Yet</span>
              </div>
              <p className="text-xs text-amber-700">
                {scheduledExams.length} examination{scheduledExams.length > 1 ? "s" : ""} are scheduled.
                Your duty will appear here once the administrator runs the allocation engine.
              </p>
            </div>
          ) : (
            <div className="p-8 text-center text-xs text-slate-400 border border-slate-200 rounded-2xl">
              No invigilation duties currently assigned to your faculty profile.
            </div>
          )
        )}

        {/* General upcoming examinations */}
        <div className="pt-4">
          <h2 className="text-sm font-bold text-slate-700 mb-3">
            Institutional Exam Timetable
          </h2>
          <div className="space-y-3">
            {exams.map((ex) => (
              <div
                key={ex.id}
                className="rounded-2xl border border-slate-200 bg-white/60 backdrop-blur-xl p-4 flex flex-col sm:flex-row sm:items-center items-start justify-between gap-3 text-xs shadow-xs"
              >
                <div>
                  <div className="font-bold text-slate-900">
                    {ex.subject_code} • {ex.subject_name}
                  </div>
                  <div className="text-slate-400 text-[11px] mt-0.5">
                    {ex.exam_date} • {ex.start_time} - {ex.end_time} • {ex.enrolled_students_count} Students
                  </div>
                </div>
                <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                  ex.status === "ACTIVE"
                    ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                    : "bg-slate-100 text-slate-600 border-slate-200"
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
