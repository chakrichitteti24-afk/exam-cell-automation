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
    <div className="space-y-6 text-[#F3F4F6]">
      <div>
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-[#F3F4F6]">
            Examination Timetable &amp; Duty Hall Schedule
          </h1>
          <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-[#232730] text-[#D4B483] border border-white/[0.08] whitespace-nowrap">
            Registered Courses
          </span>
        </div>
        <p className="text-xs text-[#9CA3AF] mt-1">
          Registered courses, examination hall assignments, and timings from the GKCE Examination Cell.
        </p>
      </div>

      <div className="space-y-4">
        {loading ? (
          <div className="p-12 text-center text-xs text-[#9CA3AF] rounded-2xl border border-white/[0.08] bg-[#1A1D24] shadow-md">
            Loading examination timetable...
          </div>
        ) : (
          <>
            {/* ── Allocated Desk Slips ── */}
            {deskSlips.map((slip) => (
              <div
                key={slip.exam_id}
                className="bg-[#1A1D24] border border-white/[0.08] rounded-2xl p-4 sm:p-6 space-y-4 shadow-md"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="px-3 py-1 rounded-xl bg-[#232730] text-[#D4B483] border border-[#3F4756] text-xs font-mono font-bold uppercase whitespace-nowrap">
                    {slip.subject_code} • Active Exam
                  </span>
                  <span className="text-xs font-bold text-[#86EFAC] flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#1C2D27] border border-[#3B5E52] whitespace-nowrap">
                    <CheckCircle2 className="h-3.5 w-3.5 text-[#86EFAC] shrink-0" />
                    <span>Seating Allocated</span>
                  </span>
                </div>

                <h3 className="text-base sm:text-lg font-bold text-[#F3F4F6] tracking-tight">{slip.subject_name}</h3>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                  <div className="p-3 rounded-xl bg-[#111318] border border-white/[0.08]">
                    <span className="text-[#9CA3AF] text-[10px] font-semibold uppercase tracking-tight">Date</span>
                    <p className="font-bold text-[#F3F4F6] mt-0.5 flex items-center gap-1.5">
                      <Calendar className="h-3.5 w-3.5 text-[#D4B483] shrink-0" />
                      <span>{slip.exam_date}</span>
                    </p>
                  </div>
                  <div className="p-3 rounded-xl bg-[#111318] border border-white/[0.08]">
                    <span className="text-[#9CA3AF] text-[10px] font-semibold uppercase tracking-tight">Session Timing</span>
                    <p className="font-bold text-[#F3F4F6] mt-0.5 flex items-center gap-1.5">
                      <Clock className="h-3.5 w-3.5 text-[#D4B483] shrink-0" />
                      <span>{slip.time_slot}</span>
                    </p>
                  </div>
                  <div className="p-3 rounded-xl bg-[#232730] border border-[#3F4756]">
                    <span className="text-[#D4B483] text-[10px] font-bold uppercase tracking-tight">Assigned Hall</span>
                    <p className="font-bold text-[#F3F4F6] mt-0.5 flex items-center gap-1.5">
                      <MapPin className="h-3.5 w-3.5 text-[#D4B483] shrink-0" />
                      <span>Room {slip.room_number} ({slip.block})</span>
                    </p>
                  </div>
                  <div className="p-3 rounded-xl bg-[#232730] border border-[#3F4756]">
                    <span className="text-[#D4B483] text-[10px] font-bold uppercase tracking-tight">Desk &amp; Position</span>
                    <p className="font-bold text-[#D4B483] font-mono mt-0.5">
                      Bench {slip.bench_number} • Seat 0{slip.seat_number}
                    </p>
                  </div>
                </div>

                {/* QR payload */}
                <div className="flex items-center gap-2.5 p-3 rounded-xl bg-[#111318] border border-white/[0.08] text-[#86EFAC] text-[10px] font-mono overflow-x-auto">
                  <QrCode className="h-4 w-4 shrink-0 text-[#86EFAC]" />
                  <span>{slip.qr_payload}</span>
                </div>

                {slip.partner_department && (
                  <p className="text-[11px] text-[#9CA3AF]">
                    Bench Partner (Cross-Branch): <span className="font-bold text-[#F3F4F6]">{slip.partner_department}</span>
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
                  className="rounded-2xl border border-[#6B5335] bg-[#2E261B]/50 p-5 space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="px-2.5 py-0.5 rounded-lg bg-[#2E261B] text-[#FCD34D] border border-[#6B5335] text-[10px] font-mono font-bold uppercase whitespace-nowrap">
                      {exam.subject_code} • Scheduled
                    </span>
                    <span className="text-xs font-bold text-[#FCD34D] flex items-center gap-1 whitespace-nowrap">
                      <Hourglass className="h-3.5 w-3.5 shrink-0" /> Awaiting Seat Allocation
                    </span>
                  </div>
                  <h3 className="text-base font-bold text-[#F3F4F6]">{exam.subject_name}</h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                    <div className="p-2.5 rounded-xl bg-[#111318] border border-white/[0.08]">
                      <span className="text-[#9CA3AF] text-[10px] font-medium">Date</span>
                      <p className="font-bold text-[#F3F4F6]">{exam.exam_date}</p>
                    </div>
                    <div className="p-2.5 rounded-xl bg-[#111318] border border-white/[0.08]">
                      <span className="text-[#9CA3AF] text-[10px] font-medium">Timing</span>
                      <p className="font-bold text-[#F3F4F6]">{exam.start_time} – {exam.end_time}</p>
                    </div>
                  </div>
                  <p className="text-[11px] text-[#9CA3AF]">
                    Your desk placement will be determined once the exam cell triggers the automated allocation engine.
                  </p>
                </div>
              ))}

            {/* ── All scheduled exams list ── */}
            <div className="pt-2">
              <h2 className="text-xs font-bold text-[#9CA3AF] uppercase tracking-wider mb-3 px-1">
                Institutional Course Examination Catalog
              </h2>
              <div className="rounded-2xl border border-white/[0.08] bg-[#1A1D24] divide-y divide-white/[0.08] overflow-hidden shadow-xs">
                {exams.map((exam) => (
                  <div
                    key={exam.id}
                    className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3 text-xs"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono font-bold text-[#D4B483]">{exam.subject_code}</span>
                        <span className="font-bold text-[#F3F4F6]">{exam.subject_name}</span>
                      </div>
                      <div className="text-[#9CA3AF] text-[11px] mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
                        <span>Date: {exam.exam_date}</span>
                        <span>Session: {exam.start_time} - {exam.end_time}</span>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 self-start sm:self-auto shrink-0">
                      {allocatedExamIds.has(exam.id) && (
                        <span className="text-[10px] font-bold text-[#86EFAC] flex items-center gap-1 whitespace-nowrap">
                          <CheckCircle2 className="h-3 w-3 shrink-0" /> Allocated
                        </span>
                      )}
                      <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold border whitespace-nowrap ${
                        exam.status === "ACTIVE"
                          ? "bg-[#1C2D27] text-[#86EFAC] border-[#3B5E52]"
                          : "bg-[#232730] text-[#9CA3AF] border-[#3F4756]"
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
