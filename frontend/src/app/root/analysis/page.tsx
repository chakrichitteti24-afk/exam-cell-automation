"use client";

import React, { useEffect, useState, useMemo } from "react";
import { BarChart3, Clock, DoorOpen, Users, UserCheck, Printer, Download, Loader2 } from "lucide-react";
import { api, ApiAnalysisReport, isAbortError } from "@/lib/api";
import { useToast } from "@/components/ui/ToastProvider";

export default function RootAnalysisPage() {
  const { toast } = useToast();
  const [activeType, setActiveType] = useState<"SEM" | "MID">("SEM");
  const [records, setRecords] = useState<ApiAnalysisReport[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      setLoading(true);
      try {
        const data = await api.analysis.list(activeType, controller.signal);
        if (!controller.signal.aborted) {
          setRecords(data);
        }
      } catch (err) {
        if (!controller.signal.aborted && !isAbortError(err)) {
          toast({
            title: "Failed to Load Analysis Report",
            description: err instanceof Error ? err.message : "Unknown error",
            variant: "error",
          });
        }
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      }
    }
    load();
    return () => controller.abort();
  }, [activeType, toast]);

  const stats = useMemo(() => {
    const totalStudents = records.reduce((acc, r) => acc + (r.student_count || 0), 0);
    const uniqueRooms = new Set(records.map((r) => r.room_number)).size;
    const uniqueInvig = new Set(
      records.map((r) => r.invigilator_name).filter((n) => n && n !== "Unassigned")
    ).size;
    return {
      entries: records.length,
      totalStudents,
      uniqueRooms,
      uniqueInvig,
    };
  }, [records]);

  const handleExportCsv = () => {
    if (records.length === 0) return;
    const header = [
      "Exam Type",
      "Subdivision",
      "Room",
      "Block",
      "Students",
      "Invigilator",
      "Faculty ID",
      "Session",
      "Timing",
      "Exam Date",
      "Subject Code",
      "Subject Name",
      "Roll Ranges",
      "Archive Status",
    ];
    const rows = records.map((r) => [
      r.exam_type,
      r.exam_subdivision,
      r.room_number,
      r.block,
      String(r.student_count),
      r.invigilator_name,
      r.invigilator_faculty_id,
      r.session,
      `${r.start_time} - ${r.end_time}`,
      r.exam_date,
      r.subject_code,
      r.subject_name,
      r.roll_ranges.join(" | "),
      r.reset_reason,
    ]);
    const csv = [header, ...rows]
      .map((line) => line.map((c) => `"${String(c ?? "").replace(/"/g, '""')}"`).join(","))
      .join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `gkce_${activeType.toLowerCase()}_analysis_report.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 print:hidden">
        <div>
          <h1 className="text-2xl font-black tracking-tight text-slate-900 flex items-center gap-2">
            <BarChart3 className="h-6 w-6 text-amber-700 shrink-0" />
            <span>Analysis Report</span>
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Stored room-wise examination records (SEM rooms auto-archive &amp; reset after 1 day).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={handleExportCsv}
            disabled={records.length === 0}
            className="apple-btn-secondary h-9 px-3.5 rounded-2xl text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-40 whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5 text-amber-700 shrink-0" />
            <span>Export CSV</span>
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            disabled={records.length === 0}
            className="apple-btn-primary h-9 px-4 rounded-2xl text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-40 whitespace-nowrap"
          >
            <Printer className="h-3.5 w-3.5 shrink-0" />
            <span>Print Report</span>
          </button>
        </div>
      </div>

      {/* ONLY TWO BUTTONS: SEM & MID */}
      <div className="flex items-center gap-2 p-1.5 rounded-2xl bg-slate-100 border border-slate-200 w-fit print:hidden">
        <button
          type="button"
          onClick={() => setActiveType("SEM")}
          className={`px-6 py-2 rounded-xl text-xs font-bold transition whitespace-nowrap ${
            activeType === "SEM"
              ? "bg-violet-600 text-white shadow-sm"
              : "text-slate-600 hover:text-slate-900"
          }`}
        >
          SEM
        </button>
        <button
          type="button"
          onClick={() => setActiveType("MID")}
          className={`px-6 py-2 rounded-xl text-xs font-bold transition whitespace-nowrap ${
            activeType === "MID"
              ? "bg-amber-600 text-white shadow-sm"
              : "text-slate-600 hover:text-slate-900"
          }`}
        >
          MID
        </button>
      </div>

      {/* Summary KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="apple-glass-card rounded-2xl p-4 border border-slate-200">
          <div className="text-[11px] font-bold uppercase text-slate-500 flex items-center gap-1.5">
            <DoorOpen className="h-3.5 w-3.5 text-amber-700" />
            <span>Rooms Logged</span>
          </div>
          <div className="text-2xl font-black font-mono text-slate-900 mt-1">{stats.uniqueRooms}</div>
        </div>
        <div className="apple-glass-card rounded-2xl p-4 border border-slate-200">
          <div className="text-[11px] font-bold uppercase text-slate-500 flex items-center gap-1.5">
            <Users className="h-3.5 w-3.5 text-emerald-700" />
            <span>Total Students</span>
          </div>
          <div className="text-2xl font-black font-mono text-slate-900 mt-1">{stats.totalStudents}</div>
        </div>
        <div className="apple-glass-card rounded-2xl p-4 border border-slate-200">
          <div className="text-[11px] font-bold uppercase text-slate-500 flex items-center gap-1.5">
            <UserCheck className="h-3.5 w-3.5 text-violet-700" />
            <span>Invigilators</span>
          </div>
          <div className="text-2xl font-black font-mono text-slate-900 mt-1">{stats.uniqueInvig}</div>
        </div>
        <div className="apple-glass-card rounded-2xl p-4 border border-slate-200">
          <div className="text-[11px] font-bold uppercase text-slate-500 flex items-center gap-1.5">
            <Clock className="h-3.5 w-3.5 text-slate-600" />
            <span>{activeType} Records</span>
          </div>
          <div className="text-2xl font-black font-mono text-slate-900 mt-1">{stats.entries}</div>
        </div>
      </div>

      {/* Analysis Table */}
      <div className="apple-glass-card rounded-3xl border border-slate-200 p-4 sm:p-6 shadow-sm min-w-0 overflow-hidden">
        {loading ? (
          <div className="py-12 flex items-center justify-center gap-2 text-xs text-slate-500">
            <Loader2 className="h-4 w-4 animate-spin text-amber-700" />
            <span>Loading {activeType} analysis records...</span>
          </div>
        ) : records.length === 0 ? (
          <div className="py-12 text-center text-xs text-slate-500">
            No {activeType} analysis records stored yet. Run a {activeType} exam allocation to record data here.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[780px] text-left border-collapse text-xs">
              <thead>
                <tr className="border-b-2 border-slate-200 bg-slate-100 font-bold text-slate-900">
                  <th className="py-2.5 px-3 border border-slate-200">Room</th>
                  <th className="py-2.5 px-3 border border-slate-200 text-right">Students</th>
                  <th className="py-2.5 px-3 border border-slate-200">Invigilator Name</th>
                  <th className="py-2.5 px-3 border border-slate-200">Session (FN / AN)</th>
                  <th className="py-2.5 px-3 border border-slate-200">Timing &amp; Date</th>
                  <th className="py-2.5 px-3 border border-slate-200">Subject &amp; Roll Ranges</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {records.map((rec) => {
                  const isAN = rec.session.toUpperCase().includes("AN") || rec.session.toLowerCase().includes("afternoon");
                  return (
                    <tr key={rec.id} className="hover:bg-slate-50/80 align-top">
                      <td className="py-2.5 px-3 border border-slate-200 font-bold text-slate-900 whitespace-nowrap">
                        <div>Room {rec.room_number}</div>
                        <div className="text-[10px] font-normal text-slate-500">{rec.block}</div>
                      </td>
                      <td className="py-2.5 px-3 border border-slate-200 font-mono font-bold text-right text-slate-900 whitespace-nowrap">
                        {rec.student_count}
                      </td>
                      <td className="py-2.5 px-3 border border-slate-200">
                        <div className="font-semibold text-slate-900">{rec.invigilator_name}</div>
                        {rec.invigilator_faculty_id && (
                          <div className="text-[10px] font-mono text-slate-500">
                            {rec.invigilator_faculty_id}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-3 border border-slate-200 whitespace-nowrap">
                        <span
                          className={`inline-flex px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                            isAN
                              ? "bg-amber-50 text-amber-800 border-amber-200"
                              : "bg-sky-50 text-sky-800 border-sky-200"
                          }`}
                        >
                          {rec.session}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 border border-slate-200 whitespace-nowrap font-mono text-[11px]">
                        <div className="font-bold text-slate-900">
                          {rec.start_time} – {rec.end_time}
                        </div>
                        <div className="text-slate-500">{rec.exam_date}</div>
                      </td>
                      <td className="py-2.5 px-3 border border-slate-200">
                        <div className="font-semibold text-slate-900">
                          {rec.subject_code} — {rec.subject_name}
                        </div>
                        <div className="text-[10px] text-slate-500 mt-0.5">
                          {rec.exam_subdivision}
                          {rec.reset_reason === "AUTO_1_DAY_SEM_RESET" && (
                            <span className="ml-2 px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 font-semibold">
                              Auto-Archived (1-Day Reset)
                            </span>
                          )}
                        </div>
                        {rec.roll_ranges.length > 0 && (
                          <div className="mt-1 flex flex-wrap gap-1">
                            {rec.roll_ranges.map((rng, idx) => (
                              <span
                                key={idx}
                                className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-100 text-slate-700"
                              >
                                {rng}
                              </span>
                            ))}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
