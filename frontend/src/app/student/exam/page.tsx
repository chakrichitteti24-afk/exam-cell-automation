"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import {
  CheckCircle2,
  ArrowRight,
  Hourglass,
  QrCode,
  Calendar,
  Clock,
  MapPin,
} from "lucide-react";
import { api, ApiExam, ApiStudentDeskSlip } from "@/lib/api";

export default function StudentExamPage() {
  const [exams, setExams] = useState<ApiExam[]>([]);
  const [deskSlips, setDeskSlips] = useState<ApiStudentDeskSlip[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    async function loadData() {
      try {
        const [exList, slips] = await Promise.all([
          api.exams.list(),
          api.allocation.getMyDeskSlip().catch(() => [] as ApiStudentDeskSlip[]),
        ]);
        setExams(exList);
        setDeskSlips(Array.isArray(slips) ? slips : []);
      } catch (err) {
        console.error("Failed to load student exams:", err);
      } finally {
        setLoading(false);
      }
    }
    loadData();
  }, []);

  // Map allocated exam IDs for quick lookup
  const allocatedExamIds = new Set(deskSlips.map((s) => s.exam_id));

  return (
    <div className="space-y-6 text-slate-900">
      <div>
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900">
            Examination Timetable &amp; Duty Hall Schedule
          </h1>
          <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-slate-100 text-amber-700 border border-slate-200 whitespace-nowrap">
            Registered Courses
          </span>
        </div>
        <p className="text-xs text-slate-600 mt-1">
          Registered courses, examination hall assignments, and timings from the GKCE Examination Cell.
        </p>
      </div>

      <div className="space-y-4">
        {loading ? (
          <div className="p-12 text-center text-xs text-slate-600 rounded-2xl border border-slate-200 bg-white shadow-md">
            Loading examination timetable...
          </div>
        ) : (
          <>
            {/* ── Allocated Desk Slips ── */}
            {deskSlips.map((slip) => (
              <div
                key={slip.exam_id}
                className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-6 space-y-4 shadow-md"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="px-3 py-1 rounded-xl bg-slate-100 text-amber-700 border border-slate-300 text-xs font-mono font-bold uppercase whitespace-nowrap">
                    {slip.subject_code} • Active Exam
                  </span>
                  <span className="text-xs font-bold text-emerald-700 flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-50 border border-emerald-200 whitespace-nowrap">
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-700 shrink-0" />
                    <span>Seating Allocated</span>
                  </span>
                </div>

                <h3 className="text-base sm:text-lg font-bold text-slate-900 tracking-tight">{slip.subject_name}</h3>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                  <div className="p-3 rounded-xl bg-white border border-slate-200">
                    <span className="text-slate-600 text-[10px] font-semibold uppercase tracking-tight">Date</span>
                    <p className="font-bold text-slate-900 mt-0.5 flex items-center gap-1.5">
                      <Calendar className="h-3.5 w-3.5 text-amber-700 shrink-0" />
                      <span>{slip.exam_date}</span>
                    </p>
                  </div>
                  <div className="p-3 rounded-xl bg-white border border-slate-200">
                    <span className="text-slate-600 text-[10px] font-semibold uppercase tracking-tight">Session Timing</span>
                    <p className="font-bold text-slate-900 mt-0.5 flex items-center gap-1.5">
                      <Clock className="h-3.5 w-3.5 text-amber-700 shrink-0" />
                      <span>{slip.time_slot}</span>
                    </p>
                  </div>
                  <div className="p-3 rounded-xl bg-slate-100 border border-slate-300">
                    <span className="text-amber-700 text-[10px] font-bold uppercase tracking-tight">Assigned Hall</span>
                    <p className="font-bold text-slate-900 mt-0.5 flex items-center gap-1.5">
                      <MapPin className="h-3.5 w-3.5 text-amber-700 shrink-0" />
                      <span>Room {slip.room_number} ({slip.block})</span>
                    </p>
                  </div>
                  <div className="p-3 rounded-xl bg-slate-100 border border-slate-300">
                    <span className="text-amber-700 text-[10px] font-bold uppercase tracking-tight">Desk &amp; Position</span>
                    <p className="font-bold text-amber-700 font-mono mt-0.5">
                      Bench {slip.bench_number} • Seat 0{slip.seat_number}
                    </p>
                  </div>
                </div>

                {/* QR payload */}
                <div className="flex items-center gap-2.5 p-3 rounded-xl bg-white border border-slate-200 text-emerald-700 text-[10px] font-mono overflow-x-auto">
                  <QrCode className="h-4 w-4 shrink-0 text-emerald-700" />
                  <span>{slip.qr_payload}</span>
                </div>

                {slip.partner_department && (
                  <p className="text-[11px] text-slate-600">
                    Bench Partner (Cross-Branch): <span className="font-bold text-slate-900">{slip.partner_department}</span>
                    {slip.partner_subject_name && ` — ${slip.partner_subject_name}`}
                  </p>
                )}

                <div className="pt-2">
                  <Link
                    href="/student/dashboard"
                    className="apple-btn-primary w-full sm:w-auto min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-xs active:scale-[0.98] transition"
                  >
                    <span>View 2D Seating Radar &amp; Desk Slip</span>
                    <ArrowRight className="h-3.5 w-3.5 shrink-0" />
                  </Link>
                </div>
              </div>
            ))}

            {/* ── Scheduled exams awaiting allocation ── */}
            {exams
              .filter((e) => e.status === "SCHEDULED" && !allocatedExamIds.has(e.id))
              .map((exam) => (
                <div
                  key={exam.id}
                  className="rounded-2xl border border-amber-200 bg-amber-50/50 p-5 space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="px-2.5 py-0.5 rounded-lg bg-amber-50 text-amber-700 border border-amber-200 text-[10px] font-mono font-bold uppercase whitespace-nowrap">
                      {exam.subject_code} • Scheduled
                    </span>
                    <span className="text-xs font-bold text-amber-700 flex items-center gap-1 whitespace-nowrap">
                      <Hourglass className="h-3.5 w-3.5 shrink-0" /> Awaiting Seat Allocation
                    </span>
                  </div>
                  <h3 className="text-base font-bold text-slate-900">{exam.subject_name}</h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                    <div className="p-2.5 rounded-xl bg-white border border-slate-200">
                      <span className="text-slate-600 text-[10px] font-medium">Date</span>
                      <p className="font-bold text-slate-900">{exam.exam_date}</p>
                    </div>
                    <div className="p-2.5 rounded-xl bg-white border border-slate-200">
                      <span className="text-slate-600 text-[10px] font-medium">Timing</span>
                      <p className="font-bold text-slate-900">{exam.start_time} – {exam.end_time}</p>
                    </div>
                  </div>
                  <p className="text-[11px] text-slate-600">
                    Your desk placement will be determined once the exam cell triggers the automated allocation engine.
                  </p>
                </div>
              ))}

            {/* ── All scheduled exams list ── */}
            <div className="pt-2">
              <h2 className="text-xs font-bold text-slate-600 uppercase tracking-wider mb-3 px-1">
                Institutional Course Examination Catalog
              </h2>
              <div className="rounded-2xl border border-slate-200 bg-white divide-y divide-white/[0.08] overflow-hidden shadow-xs">
                {exams.map((exam) => (
                  <div
                    key={exam.id}
                    className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3 text-xs"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono font-bold text-amber-700">{exam.subject_code}</span>
                        <span className="font-bold text-slate-900">{exam.subject_name}</span>
                      </div>
                      <div className="text-slate-600 text-[11px] mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
                        <span>Date: {exam.exam_date}</span>
                        <span>Session: {exam.start_time} - {exam.end_time}</span>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 self-start sm:self-auto shrink-0">
                      {allocatedExamIds.has(exam.id) && (
                        <span className="text-[10px] font-bold text-emerald-700 flex items-center gap-1 whitespace-nowrap">
                          <CheckCircle2 className="h-3 w-3 shrink-0" /> Allocated
                        </span>
                      )}
                      <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold border whitespace-nowrap ${
                        exam.status === "ACTIVE"
                          ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                          : "bg-slate-100 text-slate-600 border-slate-300"
                      }`}>
                        {exam.status}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
