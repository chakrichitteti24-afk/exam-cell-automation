"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  ShieldCheck,
  Search,
  CalendarDays,
  DoorOpen,
  Users,
  Printer,
  RefreshCw,
  ArrowUpRight,
  BookOpen,
  UploadCloud,
} from "lucide-react";
import { api, ApiExam, ApiInvigilator, isAbortError } from "@/lib/api";

interface SemDutyRow {
  key: string;
  facultyId: string;
  invigilatorName: string;
  departmentCode: string;
  designation: string;
  phone?: string;
  roomNumber: string;
  block: string;
  examId: number;
  subjectCode: string;
  subjectName: string;
  examDate: string;
  session: string;
  subdivision: string;
  status: string;
}

export default function SemDutiesPage() {
  const [exams, setExams] = useState<ApiExam[]>([]);
  const [invigilators, setInvigilators] = useState<ApiInvigilator[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const [slotFilter, setSlotFilter] = useState<string>("ALL");
  const [activeTab, setActiveTab] = useState<"DUTIES" | "EXAMS">("DUTIES");

  const fetchSemData = async (isCancelled?: () => boolean) => {
    try {
      const [examList, invList] = await Promise.all([
        api.exams.list(),
        api.invigilators.list(),
      ]);
      if (isCancelled?.()) return;
      setExams(examList);
      setInvigilators(invList);
    } catch (err) {
      if (!isAbortError(err)) {
        console.warn("Failed to load SEM duties:", err);
      }
    } finally {
      if (!isCancelled?.()) {
        setLoading(false);
      }
    }
  };

  const handleRefresh = async () => {
    setLoading(true);
    await fetchSemData();
  };

  useEffect(() => {
    let cancelled = false;
    Promise.all([api.exams.list(), api.invigilators.list()])
      .then(([examList, invList]) => {
        if (cancelled) return;
        setExams(examList);
        setInvigilators(invList);
      })
      .catch((err) => {
        if (!isAbortError(err)) {
          console.warn("Failed to load SEM duties:", err);
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const semExams = useMemo(
    () =>
      exams
        .filter((e) => (e.exam_type || "MID").toUpperCase() === "SEM")
        .sort((a, b) => a.exam_date.localeCompare(b.exam_date) || a.session.localeCompare(b.session)),
    [exams]
  );

  const semExamMap = useMemo(() => {
    const map = new Map<number, ApiExam>();
    for (const ex of semExams) {
      map.set(ex.id, ex);
    }
    return map;
  }, [semExams]);

  const slotOptions = useMemo(() => {
    const seen = new Set<string>();
    const opts: Array<{ key: string; label: string }> = [];
    for (const ex of semExams) {
      const key = `${ex.exam_date}__${ex.session}`;
      if (!seen.has(key)) {
        seen.add(key);
        opts.push({ key, label: `${ex.exam_date} · ${ex.session}` });
      }
    }
    return opts;
  }, [semExams]);

  const semDutyRows = useMemo<SemDutyRow[]>(() => {
    const rows: SemDutyRow[] = [];
    for (const inv of invigilators) {
      for (const d of inv.duty_history || []) {
        const matchedExam = semExamMap.get(d.exam_id);
        if (!matchedExam) continue;
        rows.push({
          key: `${inv.id}-${d.exam_id}-${d.room_number}`,
          facultyId: inv.faculty_id,
          invigilatorName: inv.name,
          departmentCode: inv.department_code || "-",
          designation: inv.designation || "Faculty",
          phone: inv.phone,
          roomNumber: d.room_number,
          block: d.block || "Main",
          examId: d.exam_id,
          subjectCode: d.subject_code,
          subjectName: d.subject_name,
          examDate: d.exam_date,
          session: d.session,
          subdivision: matchedExam.exam_subdivision || "REGULAR",
          status: matchedExam.status,
        });
      }
    }
    return rows.sort(
      (a, b) =>
        a.examDate.localeCompare(b.examDate) ||
        a.session.localeCompare(b.session) ||
        a.roomNumber.localeCompare(b.roomNumber)
    );
  }, [invigilators, semExamMap]);

  const filteredDuties = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return semDutyRows.filter((row) => {
      if (slotFilter !== "ALL" && `${row.examDate}__${row.session}` !== slotFilter) {
        return false;
      }
      if (!q) return true;
      return (
        row.invigilatorName.toLowerCase().includes(q) ||
        row.facultyId.toLowerCase().includes(q) ||
        row.roomNumber.toLowerCase().includes(q) ||
        row.subjectCode.toLowerCase().includes(q) ||
        row.subjectName.toLowerCase().includes(q) ||
        row.departmentCode.toLowerCase().includes(q)
      );
    });
  }, [semDutyRows, slotFilter, searchQuery]);

  const filteredSemExams = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return semExams.filter((ex) => {
      if (slotFilter !== "ALL" && `${ex.exam_date}__${ex.session}` !== slotFilter) {
        return false;
      }
      if (!q) return true;
      return (
        ex.subject_code.toLowerCase().includes(q) ||
        ex.subject_name.toLowerCase().includes(q) ||
        ex.exam_date.toLowerCase().includes(q) ||
        ex.session.toLowerCase().includes(q)
      );
    });
  }, [semExams, slotFilter, searchQuery]);

  const stats = useMemo(() => {
    const uniqueFaculty = new Set(semDutyRows.map((r) => r.facultyId)).size;
    const uniqueRooms = new Set(semDutyRows.map((r) => r.roomNumber)).size;
    const totalSeated = semExams.reduce((acc, ex) => acc + (ex.allocated_students_count || 0), 0);
    const totalEnrolled = semExams.reduce((acc, ex) => acc + (ex.enrolled_students_count || 0), 0);
    return { uniqueFaculty, uniqueRooms, totalSeated, totalEnrolled };
  }, [semDutyRows, semExams]);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 pb-5 print:hidden">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            SEM Invigilator Duties &amp; Info
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Semester invigilator room assignments, exam dates, sessions, and seat counts.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <Link
            href="/root/exams?upload=1"
            className="apple-btn-secondary h-9 px-3.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 border-[#D4B483]/50 text-amber-800 hover:border-[#D4B483]"
          >
            <UploadCloud className="h-3.5 w-3.5 text-amber-700" />
            <span>Upload &amp; Auto-Allocate</span>
          </Link>
          <button
            type="button"
            onClick={() => void handleRefresh()}
            disabled={loading}
            className="apple-btn-secondary h-9 px-3.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="apple-btn-primary h-9 px-4 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5"
          >
            <Printer className="h-3.5 w-3.5" />
            <span>Print Roster</span>
          </button>
        </div>
      </div>

      {/* Summary KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5 print:hidden">
        <div className="apple-glass-card squircle-2xl p-4 flex items-center gap-3">
          <div className="h-10 w-10 rounded-xl bg-amber-50 border border-amber-200 flex items-center justify-center text-amber-700 shrink-0">
            <CalendarDays className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <p className="text-[11px] font-medium text-slate-500">SEM Exams</p>
            <p className="text-xl font-bold text-slate-900">{semExams.length}</p>
          </div>
        </div>

        <div className="apple-glass-card squircle-2xl p-4 flex items-center gap-3">
          <div className="h-10 w-10 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center justify-center text-emerald-700 shrink-0">
            <ShieldCheck className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <p className="text-[11px] font-medium text-slate-500">Duties Assigned</p>
            <p className="text-xl font-bold text-slate-900">
              {semDutyRows.length} <span className="text-xs font-normal text-slate-500">({stats.uniqueFaculty} staff)</span>
            </p>
          </div>
        </div>

        <div className="apple-glass-card squircle-2xl p-4 flex items-center gap-3">
          <div className="h-10 w-10 rounded-xl bg-sky-50 border border-sky-200 flex items-center justify-center text-sky-700 shrink-0">
            <DoorOpen className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <p className="text-[11px] font-medium text-slate-500">SEM Rooms</p>
            <p className="text-xl font-bold text-slate-900">{stats.uniqueRooms}</p>
          </div>
        </div>

        <div className="apple-glass-card squircle-2xl p-4 flex items-center gap-3">
          <div className="h-10 w-10 rounded-xl bg-slate-100 border border-slate-200 flex items-center justify-center text-slate-700 shrink-0">
            <Users className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <p className="text-[11px] font-medium text-slate-500">Seated / Enrolled</p>
            <p className="text-xl font-bold text-slate-900">
              {stats.totalSeated} <span className="text-xs font-normal text-slate-500">/ {stats.totalEnrolled}</span>
            </p>
          </div>
        </div>
      </div>

      {/* Filters & Tabs */}
      <div className="apple-glass-card squircle-2xl p-4 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 print:hidden">
          <div className="inline-flex rounded-xl bg-slate-100 p-1 border border-slate-200 self-start">
            <button
              type="button"
              onClick={() => setActiveTab("DUTIES")}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition ${
                activeTab === "DUTIES"
                  ? "bg-white text-slate-900 shadow-2xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              Invigilator Duties ({filteredDuties.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("EXAMS")}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition ${
                activeTab === "EXAMS"
                  ? "bg-white text-slate-900 shadow-2xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              SEM Schedule ({filteredSemExams.length})
            </button>
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 flex-1 md:max-w-lg">
            <div className="relative flex-1">
              <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search faculty, room, or subject..."
                className="w-full h-9 pl-8 pr-3 rounded-xl border border-slate-200 bg-white text-xs text-slate-800 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-400/40"
              />
            </div>

            <select
              aria-label="Filter by SEM exam slot"
              value={slotFilter}
              onChange={(e) => setSlotFilter(e.target.value)}
              className="h-9 px-3 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 focus:outline-none focus:ring-2 focus:ring-amber-400/40"
            >
              <option value="ALL">All SEM Dates &amp; Sessions</option>
              {slotOptions.map((opt) => (
                <option key={opt.key} value={opt.key}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Content */}
        {loading ? (
          <div className="py-12 text-center text-xs text-slate-500">
            Loading SEM invigilator duties and exam details...
          </div>
        ) : activeTab === "DUTIES" ? (
          filteredDuties.length === 0 ? (
            <div className="py-12 text-center space-y-2">
              <ShieldCheck className="h-8 w-8 text-slate-300 mx-auto" />
              <p className="text-sm font-semibold text-slate-700">No SEM invigilator duties found</p>
              <p className="text-xs text-slate-500">
                Allocate or launch a SEM exam in{" "}
                <Link href="/root/allocation?type=SEM" className="text-amber-700 font-semibold underline">
                  Seating Allocation
                </Link>{" "}
                to assign room duties.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    <th className="py-2.5 px-3">Invigilator</th>
                    <th className="py-2.5 px-3">Dept</th>
                    <th className="py-2.5 px-3">Room</th>
                    <th className="py-2.5 px-3">Date &amp; Session</th>
                    <th className="py-2.5 px-3">Subject</th>
                    <th className="py-2.5 px-3">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/70">
                  {filteredDuties.map((row) => (
                    <tr key={row.key} className="hover:bg-slate-50/80 transition-colors">
                      <td className="py-2.5 px-3">
                        <div className="font-semibold text-slate-900">{row.invigilatorName}</div>
                        <div className="text-[11px] font-mono text-slate-500">
                          {row.facultyId} · {row.designation}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 font-semibold text-slate-700">
                        {row.departmentCode}
                      </td>
                      <td className="py-2.5 px-3">
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-slate-900 text-white font-bold text-[11px]">
                          Rm {row.roomNumber}
                        </span>
                        <span className="ml-1.5 text-[11px] text-slate-500">{row.block}</span>
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="font-medium text-slate-800">{row.examDate}</div>
                        <div className="text-[11px] text-slate-500">{row.session}</div>
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="font-mono font-semibold text-slate-800">{row.subjectCode}</div>
                        <div className="text-[11px] text-slate-500 truncate max-w-[220px]">
                          {row.subjectName}
                        </div>
                      </td>
                      <td className="py-2.5 px-3">
                        <span
                          className={`inline-flex px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                            row.status === "ACTIVE"
                              ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                              : row.status === "COMPLETED"
                              ? "bg-slate-100 text-slate-600 border-slate-200"
                              : "bg-amber-50 text-amber-700 border-amber-200"
                          }`}
                        >
                          {row.status}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : filteredSemExams.length === 0 ? (
          <div className="py-12 text-center space-y-2">
            <BookOpen className="h-8 w-8 text-slate-300 mx-auto" />
            <p className="text-sm font-semibold text-slate-700">No SEM exams scheduled</p>
            <p className="text-xs text-slate-500">
              Upload a SEM timetable via{" "}
              <Link href="/root/exams?upload=1" className="text-amber-700 font-semibold underline">
                Upload &amp; Auto-Allocate
              </Link>
              .
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  <th className="py-2.5 px-3">Subject</th>
                  <th className="py-2.5 px-3">Date &amp; Time</th>
                  <th className="py-2.5 px-3">Session</th>
                  <th className="py-2.5 px-3">Sem / Type</th>
                  <th className="py-2.5 px-3">Enrolled / Seated</th>
                  <th className="py-2.5 px-3">Status</th>
                  <th className="py-2.5 px-3 text-right print:hidden">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/70">
                {filteredSemExams.map((ex) => (
                  <tr key={ex.id} className="hover:bg-slate-50/80 transition-colors">
                    <td className="py-2.5 px-3">
                      <div className="font-mono font-bold text-slate-900">{ex.subject_code}</div>
                      <div className="text-[11px] text-slate-500 truncate max-w-[240px]">
                        {ex.subject_name}
                      </div>
                    </td>
                    <td className="py-2.5 px-3">
                      <div className="font-medium text-slate-800">{ex.exam_date}</div>
                      <div className="text-[11px] text-slate-500">
                        {ex.start_time} – {ex.end_time}
                      </div>
                    </td>
                    <td className="py-2.5 px-3 text-slate-700 font-medium">{ex.session}</td>
                    <td className="py-2.5 px-3">
                      <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 font-semibold text-[11px]">
                        Sem {ex.semester} · {ex.exam_subdivision || "REGULAR"}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 font-mono font-semibold text-slate-800">
                      {ex.allocated_students_count} / {ex.enrolled_students_count}
                    </td>
                    <td className="py-2.5 px-3">
                      <span
                        className={`inline-flex px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                          ex.status === "ACTIVE"
                            ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                            : ex.status === "COMPLETED"
                            ? "bg-slate-100 text-slate-600 border-slate-200"
                            : "bg-amber-50 text-amber-700 border-amber-200"
                        }`}
                      >
                        {ex.status}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-right print:hidden">
                      <Link
                        href={`/root/allocation?examId=${ex.id}&type=SEM`}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-50 text-amber-800 border border-amber-200 font-semibold text-[11px] hover:bg-amber-100 transition"
                      >
                        <span>View Seating</span>
                        <ArrowUpRight className="h-3 w-3" />
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
