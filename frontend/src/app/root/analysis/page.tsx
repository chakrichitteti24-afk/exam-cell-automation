"use client";

import React, { useEffect, useState, useMemo, useCallback } from "react";
import {
  BarChart3,
  Clock,
  DoorOpen,
  Users,
  UserCheck,
  Printer,
  Loader2,
  RefreshCw,
  Search,
  Grid3X3,
  X,
  Archive,
} from "lucide-react";
import {
  api,
  ApiAnalysisGridBench,
  ApiAnalysisReport,
  ApiExam,
  ApiInvigilator,
  isAbortError,
} from "@/lib/api";
import { useToast } from "@/components/ui/ToastProvider";

interface CombinedDutyRow {
  key: string;
  source: "LIVE" | "ARCHIVED";
  examType: "SEM" | "MID";
  roomNumber: string;
  block: string;
  studentCount: number | null;
  invigilatorName: string;
  invigilatorFacultyId: string;
  departmentCode: string;
  session: string;
  startTime: string;
  endTime: string;
  examDate: string;
  subjectCode: string;
  subjectName: string;
  examSubdivision: string;
  resetReason?: string;
  rollRanges: string[];
  seatingGrid: ApiAnalysisGridBench[];
  departmentBreakdown: Record<string, number>;
}

function hasDistinctName(name?: string, roll?: string): boolean {
  const n = (name || "").trim();
  const r = (roll || "").trim();
  return Boolean(n && n.toUpperCase() !== r.toUpperCase());
}

export default function RootAnalysisPage() {
  const { toast } = useToast();
  const [activeType, setActiveType] = useState<"ALL" | "SEM" | "MID">("ALL");
  const [activeView, setActiveView] = useState<"ROOMS" | "INVIGILATORS">("ROOMS");
  const [searchQuery, setSearchQuery] = useState("");
  const [recordsByType, setRecordsByType] = useState<{
    SEM: ApiAnalysisReport[];
    MID: ApiAnalysisReport[];
  }>({
    SEM: [],
    MID: [],
  });
  const [invigilators, setInvigilators] = useState<ApiInvigilator[]>([]);
  const [exams, setExams] = useState<ApiExam[]>([]);
  const [loading, setLoading] = useState(true);
  const [archiving, setArchiving] = useState(false);
  const [selectedGridRow, setSelectedGridRow] = useState<CombinedDutyRow | null>(null);

  const loadAll = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      try {
        const [semData, midData, invData, examData] = await Promise.all([
          api.analysis.list("SEM", signal),
          api.analysis.list("MID", signal),
          api.invigilators.list(),
          api.exams.list(),
        ]);
        if (signal?.aborted) return;
        setRecordsByType({ SEM: semData, MID: midData });
        setInvigilators(invData);
        setExams(examData);
      } catch (err) {
        if (!signal?.aborted && !isAbortError(err)) {
          toast({
            title: "Failed to Load Analysis Report",
            description: err instanceof Error ? err.message : "Unknown error",
            variant: "error",
          });
        }
      } finally {
        if (!signal?.aborted) {
          setLoading(false);
        }
      }
    },
    [toast]
  );

  const handleArchiveEnded = useCallback(async () => {
    setArchiving(true);
    try {
      const res = await api.analysis.archiveEnded();
      toast({
        title: res.deleted_exams_count > 0 ? "Ended Exams Archived" : "No Ended Exams",
        description: res.message,
        variant: res.deleted_exams_count > 0 ? "success" : "info",
      });
      await loadAll();
    } catch (err) {
      toast({
        title: "Archive Failed",
        description: err instanceof Error ? err.message : "Could not archive ended exams.",
        variant: "error",
      });
    } finally {
      setArchiving(false);
    }
  }, [loadAll, toast]);

  useEffect(() => {
    const controller = new AbortController();
    const loadInitial = async () => {
      try {
        const [semData, midData, invData, examData] = await Promise.all([
          api.analysis.list("SEM", controller.signal),
          api.analysis.list("MID", controller.signal),
          api.invigilators.list(),
          api.exams.list(),
        ]);
        if (controller.signal.aborted) return;
        setRecordsByType({ SEM: semData, MID: midData });
        setInvigilators(invData);
        setExams(examData);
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
    };
    void loadInitial();
    return () => controller.abort();
  }, [toast]);

  const examMap = useMemo(() => {
    const map = new Map<number, ApiExam>();
    for (const ex of exams) {
      map.set(ex.id, ex);
    }
    return map;
  }, [exams]);

  // Combine archived AnalysisReport records AND all live InvigilatorAllocation duties
  // so the administrator always sees EVERY invigilator duty and room in Analysis Report.
  const allRows = useMemo<CombinedDutyRow[]>(() => {
    const combined: CombinedDutyRow[] = [];
    const seenLiveKeys = new Set<string>();

    // 1. Live invigilator duties across all rooms and exams
    for (const inv of invigilators) {
      for (const d of inv.duty_history || []) {
        const ex = examMap.get(d.exam_id);
        const exType = ((ex?.exam_type || "MID").toUpperCase() === "SEM" ? "SEM" : "MID") as
          | "SEM"
          | "MID";
        const dedupeKey = `${exType}|${d.exam_date}|${d.session}|${d.room_number}|${inv.faculty_id}|${d.subject_code}`;
        if (seenLiveKeys.has(dedupeKey)) continue;
        seenLiveKeys.add(dedupeKey);

        combined.push({
          key: `live-${inv.id}-${d.exam_id}-${d.room_number}`,
          source: "LIVE",
          examType: exType,
          roomNumber: d.room_number,
          block: d.block || "Main",
          studentCount: null,
          invigilatorName: inv.name,
          invigilatorFacultyId: inv.faculty_id,
          departmentCode: inv.department_code || "-",
          session: d.session,
          startTime: ex?.start_time || "-",
          endTime: ex?.end_time || "-",
          examDate: d.exam_date,
          subjectCode: d.subject_code,
          subjectName: d.subject_name,
          examSubdivision: ex?.exam_subdivision || "REGULAR",
          rollRanges: [],
          seatingGrid: [],
          departmentBreakdown: {},
        });
      }
    }

    // 2. Archived AnalysisReport rows (avoid exact duplicates with live rows)
    const archivedList = [...recordsByType.SEM, ...recordsByType.MID];
    for (const rec of archivedList) {
      const exType = (rec.exam_type?.toUpperCase() === "SEM" ? "SEM" : "MID") as "SEM" | "MID";
      const matchKey = `${exType}|${rec.exam_date}|${rec.session}|${rec.room_number}|${rec.invigilator_faculty_id || ""}|${rec.subject_code}`;
      if (seenLiveKeys.has(matchKey)) {
        // Enrich the matching live row with student count, roll ranges, and saved seating grid
        const idx = combined.findIndex((row) => {
          const rk = `${row.examType}|${row.examDate}|${row.session}|${row.roomNumber}|${row.invigilatorFacultyId}|${row.subjectCode}`;
          return rk === matchKey;
        });
        if (idx >= 0) {
          combined[idx] = {
            ...combined[idx],
            studentCount: rec.student_count,
            rollRanges: rec.roll_ranges || [],
            seatingGrid: rec.seating_grid || [],
            departmentBreakdown: rec.department_breakdown || {},
          };
        }
        continue;
      }

      combined.push({
        key: `arch-${rec.id}`,
        source: "ARCHIVED",
        examType: exType,
        roomNumber: rec.room_number,
        block: rec.block,
        studentCount: rec.student_count,
        invigilatorName: rec.invigilator_name || "Unassigned",
        invigilatorFacultyId: rec.invigilator_faculty_id || "",
        departmentCode: "-",
        session: rec.session,
        startTime: rec.start_time,
        endTime: rec.end_time,
        examDate: rec.exam_date,
        subjectCode: rec.subject_code,
        subjectName: rec.subject_name,
        examSubdivision: rec.exam_subdivision,
        resetReason: rec.reset_reason,
        rollRanges: rec.roll_ranges || [],
        seatingGrid: rec.seating_grid || [],
        departmentBreakdown: rec.department_breakdown || {},
      });
    }

    return combined.sort(
      (a, b) =>
        b.examDate.localeCompare(a.examDate) ||
        a.session.localeCompare(b.session) ||
        a.roomNumber.localeCompare(b.roomNumber)
    );
  }, [invigilators, examMap, recordsByType]);

  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allRows.filter((row) => {
      if (activeType !== "ALL" && row.examType !== activeType) return false;
      if (!q) return true;
      return (
        row.invigilatorName.toLowerCase().includes(q) ||
        row.invigilatorFacultyId.toLowerCase().includes(q) ||
        row.roomNumber.toLowerCase().includes(q) ||
        row.block.toLowerCase().includes(q) ||
        row.subjectCode.toLowerCase().includes(q) ||
        row.subjectName.toLowerCase().includes(q) ||
        row.examDate.toLowerCase().includes(q) ||
        row.departmentCode.toLowerCase().includes(q)
      );
    });
  }, [allRows, activeType, searchQuery]);

  // Invigilator-wise summary across filtered duties (plus every registered faculty member)
  const invigilatorSummary = useMemo(() => {
    const byKey = new Map<
      string,
      {
        facultyId: string;
        name: string;
        department: string;
        totalDuties: number;
        rooms: Set<string>;
        dates: Set<string>;
        subjects: Set<string>;
      }
    >();

    // Seed all registered faculty so admin sees everyone when searching/viewing ALL
    if (activeType === "ALL") {
      for (const inv of invigilators) {
        byKey.set(inv.faculty_id, {
          facultyId: inv.faculty_id,
          name: inv.name,
          department: inv.department_code || "-",
          totalDuties: 0,
          rooms: new Set(),
          dates: new Set(),
          subjects: new Set(),
        });
      }
    }

    for (const row of filteredRows) {
      if (!row.invigilatorName || row.invigilatorName === "Unassigned") continue;
      const key = row.invigilatorFacultyId || row.invigilatorName;
      let entry = byKey.get(key);
      if (!entry) {
        entry = {
          facultyId: row.invigilatorFacultyId || "-",
          name: row.invigilatorName,
          department: row.departmentCode || "-",
          totalDuties: 0,
          rooms: new Set(),
          dates: new Set(),
          subjects: new Set(),
        };
        byKey.set(key, entry);
      }
      entry.totalDuties += 1;
      entry.rooms.add(`Room ${row.roomNumber}`);
      if (row.examDate) entry.dates.add(`${row.examDate} (${row.session})`);
      if (row.subjectCode) entry.subjects.add(row.subjectCode);
    }

    const q = searchQuery.trim().toLowerCase();
    return Array.from(byKey.values())
      .filter((e) => {
        if (!q) return true;
        return (
          e.name.toLowerCase().includes(q) ||
          e.facultyId.toLowerCase().includes(q) ||
          e.department.toLowerCase().includes(q) ||
          Array.from(e.rooms).some((r) => r.toLowerCase().includes(q)) ||
          Array.from(e.subjects).some((s) => s.toLowerCase().includes(q))
        );
      })
      .sort((a, b) => b.totalDuties - a.totalDuties || a.name.localeCompare(b.name));
  }, [filteredRows, invigilators, activeType, searchQuery]);

  const stats = useMemo(() => {
    const totalStudents = filteredRows.reduce((acc, r) => acc + (r.studentCount || 0), 0);
    const uniqueRooms = new Set(filteredRows.map((r) => r.roomNumber)).size;
    const uniqueInvig = new Set(
      filteredRows.map((r) => r.invigilatorFacultyId || r.invigilatorName).filter((n) => n && n !== "Unassigned")
    ).size;
    return {
      entries: filteredRows.length,
      totalStudents,
      uniqueRooms,
      uniqueInvig,
    };
  }, [filteredRows]);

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
            All live and archived invigilator duties, assigned rooms, and examination records.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => void handleArchiveEnded()}
            disabled={archiving || loading}
            className="apple-btn-secondary h-9 px-3.5 rounded-2xl text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-40 whitespace-nowrap"
          >
            <Archive className={`h-3.5 w-3.5 shrink-0 text-amber-700 ${archiving ? "animate-pulse" : ""}`} />
            <span>{archiving ? "Archiving..." : "Archive Ended"}</span>
          </button>
          <button
            type="button"
            onClick={() => void loadAll()}
            disabled={loading}
            className="apple-btn-secondary h-9 px-3.5 rounded-2xl text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-40 whitespace-nowrap"
          >
            <RefreshCw className={`h-3.5 w-3.5 shrink-0 ${loading ? "animate-spin" : ""}`} />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            disabled={filteredRows.length === 0 && invigilatorSummary.length === 0}
            className="apple-btn-primary h-9 px-4 rounded-2xl text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-40 whitespace-nowrap"
          >
            <Printer className="h-3.5 w-3.5 shrink-0" />
            <span>Print Report</span>
          </button>
        </div>
      </div>

      {/* Filters & View Switch */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 print:hidden">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5 p-1 rounded-2xl bg-slate-100 border border-slate-200 w-fit">
            <button
              type="button"
              onClick={() => setActiveType("ALL")}
              className={`px-4 py-1.5 rounded-xl text-xs font-bold transition whitespace-nowrap ${
                activeType === "ALL"
                  ? "bg-slate-900 text-white shadow-sm"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              All Duties
            </button>
            <button
              type="button"
              onClick={() => setActiveType("SEM")}
              className={`px-4 py-1.5 rounded-xl text-xs font-bold transition whitespace-nowrap ${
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
              className={`px-4 py-1.5 rounded-xl text-xs font-bold transition whitespace-nowrap ${
                activeType === "MID"
                  ? "bg-amber-600 text-white shadow-sm"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              MID
            </button>
          </div>

          <div className="flex items-center gap-1 p-1 rounded-2xl bg-slate-100 border border-slate-200 w-fit">
            <button
              type="button"
              onClick={() => setActiveView("ROOMS")}
              className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition whitespace-nowrap ${
                activeView === "ROOMS"
                  ? "bg-white text-slate-900 shadow-sm"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              Rooms &amp; Duties ({filteredRows.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveView("INVIGILATORS")}
              className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition whitespace-nowrap ${
                activeView === "INVIGILATORS"
                  ? "bg-white text-slate-900 shadow-sm"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              Invigilator Summary ({invigilatorSummary.length})
            </button>
          </div>
        </div>

        <div className="relative w-full lg:max-w-xs">
          <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search invigilator, room, or subject..."
            className="w-full h-9 pl-8 pr-3 rounded-xl border border-slate-200 bg-white text-xs text-slate-800 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-400/40"
          />
        </div>
      </div>

      {/* Summary KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="apple-glass-card rounded-2xl p-4 border border-slate-200">
          <div className="text-[11px] font-bold uppercase text-slate-500 flex items-center gap-1.5">
            <DoorOpen className="h-3.5 w-3.5 text-amber-700" />
            <span>Rooms Assigned</span>
          </div>
          <div className="text-2xl font-black font-mono text-slate-900 mt-1">{stats.uniqueRooms}</div>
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
            <Users className="h-3.5 w-3.5 text-emerald-700" />
            <span>Archived Students</span>
          </div>
          <div className="text-2xl font-black font-mono text-slate-900 mt-1">{stats.totalStudents}</div>
        </div>
        <div className="apple-glass-card rounded-2xl p-4 border border-slate-200">
          <div className="text-[11px] font-bold uppercase text-slate-500 flex items-center gap-1.5">
            <Clock className="h-3.5 w-3.5 text-slate-600" />
            <span>{activeType === "ALL" ? "Total Duties" : `${activeType} Duties`}</span>
          </div>
          <div className="text-2xl font-black font-mono text-slate-900 mt-1">{stats.entries}</div>
        </div>
      </div>

      {/* Analysis Table */}
      <div className="apple-glass-card rounded-3xl border border-slate-200 p-4 sm:p-6 shadow-sm min-w-0 overflow-hidden">
        {loading ? (
          <div className="py-12 flex items-center justify-center gap-2 text-xs text-slate-500">
            <Loader2 className="h-4 w-4 animate-spin text-amber-700" />
            <span>Loading invigilator duties and rooms...</span>
          </div>
        ) : activeView === "INVIGILATORS" ? (
          invigilatorSummary.length === 0 ? (
            <div className="py-12 text-center text-xs text-slate-500">
              No invigilator records match your filter.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[720px] text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b-2 border-slate-200 bg-slate-100 font-bold text-slate-900">
                    <th className="py-2.5 px-3 border border-slate-200">Invigilator</th>
                    <th className="py-2.5 px-3 border border-slate-200">Department</th>
                    <th className="py-2.5 px-3 border border-slate-200 text-right">Total Duties</th>
                    <th className="py-2.5 px-3 border border-slate-200">Assigned Rooms</th>
                    <th className="py-2.5 px-3 border border-slate-200">Dates &amp; Sessions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {invigilatorSummary.map((entry) => (
                    <tr key={entry.facultyId + entry.name} className="hover:bg-slate-50/80 align-top">
                      <td className="py-2.5 px-3 border border-slate-200">
                        <div className="font-semibold text-slate-900">{entry.name}</div>
                        <div className="text-[10px] font-mono text-slate-500">{entry.facultyId}</div>
                      </td>
                      <td className="py-2.5 px-3 border border-slate-200 font-semibold text-slate-700">
                        {entry.department}
                      </td>
                      <td className="py-2.5 px-3 border border-slate-200 text-right font-mono font-bold text-slate-900">
                        {entry.totalDuties}
                      </td>
                      <td className="py-2.5 px-3 border border-slate-200">
                        {entry.rooms.size === 0 ? (
                          <span className="text-slate-400">No rooms assigned</span>
                        ) : (
                          <div className="flex flex-wrap gap-1">
                            {Array.from(entry.rooms)
                              .sort()
                              .map((rm) => (
                                <span
                                  key={rm}
                                  className="px-2 py-0.5 rounded-md bg-slate-900 text-white font-bold text-[10px]"
                                >
                                  {rm}
                                </span>
                              ))}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-3 border border-slate-200 text-[11px] text-slate-600">
                        {entry.dates.size === 0
                          ? "—"
                          : Array.from(entry.dates).sort().reverse().join(", ")}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : filteredRows.length === 0 ? (
          <div className="py-12 text-center text-xs text-slate-500">
            No {activeType === "ALL" ? "" : `${activeType} `}invigilator duties or room records found yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[860px] text-left border-collapse text-xs">
              <thead>
                <tr className="border-b-2 border-slate-200 bg-slate-100 font-bold text-slate-900">
                  <th className="py-2.5 px-3 border border-slate-200">Room</th>
                  <th className="py-2.5 px-3 border border-slate-200">Invigilator Name</th>
                  <th className="py-2.5 px-3 border border-slate-200">Type / Source</th>
                  <th className="py-2.5 px-3 border border-slate-200 text-right">Students</th>
                  <th className="py-2.5 px-3 border border-slate-200">Session</th>
                  <th className="py-2.5 px-3 border border-slate-200">Timing &amp; Date</th>
                  <th className="py-2.5 px-3 border border-slate-200">Subject &amp; Roll Ranges</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {filteredRows.map((rec) => {
                  const isAN =
                    rec.session.toUpperCase().includes("AN") ||
                    rec.session.toLowerCase().includes("afternoon");
                  return (
                    <tr key={rec.key} className="hover:bg-slate-50/80 align-top">
                      <td className="py-2.5 px-3 border border-slate-200 font-bold text-slate-900 whitespace-nowrap">
                        <div>Room {rec.roomNumber}</div>
                        <div className="text-[10px] font-normal text-slate-500">{rec.block}</div>
                      </td>
                      <td className="py-2.5 px-3 border border-slate-200">
                        <div className="font-semibold text-slate-900">{rec.invigilatorName}</div>
                        <div className="text-[10px] font-mono text-slate-500">
                          {rec.invigilatorFacultyId}
                          {rec.departmentCode && rec.departmentCode !== "-"
                            ? ` · ${rec.departmentCode}`
                            : ""}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 border border-slate-200 whitespace-nowrap">
                        <div className="flex flex-col gap-1 items-start">
                          <span
                            className={`inline-flex px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                              rec.examType === "SEM"
                                ? "bg-violet-50 text-violet-800 border-violet-200"
                                : "bg-amber-50 text-amber-800 border-amber-200"
                            }`}
                          >
                            {rec.examType}
                          </span>
                          <span
                            className={`inline-flex px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                              rec.source === "LIVE"
                                ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                                : "bg-slate-100 text-slate-600 border-slate-200"
                            }`}
                          >
                            {rec.source}
                          </span>
                        </div>
                      </td>
                      <td className="py-2.5 px-3 border border-slate-200 font-mono font-bold text-right text-slate-900 whitespace-nowrap">
                        {rec.studentCount !== null ? rec.studentCount : "—"}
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
                          {rec.startTime} – {rec.endTime}
                        </div>
                        <div className="text-slate-500">{rec.examDate}</div>
                      </td>
                      <td className="py-2.5 px-3 border border-slate-200">
                        <div className="font-semibold text-slate-900">
                          {rec.subjectCode} — {rec.subjectName}
                        </div>
                        <div className="text-[10px] text-slate-500 mt-0.5 flex flex-wrap items-center gap-1.5">
                          <span>{rec.examSubdivision}</span>
                          {rec.resetReason === "AUTO_TIME_ENDED" && (
                            <span className="px-1.5 py-0.5 rounded bg-violet-50 text-violet-700 border border-violet-200 font-semibold">
                              Auto-Archived (Time Ended)
                            </span>
                          )}
                          {rec.resetReason === "AUTO_1_DAY_SEM_RESET" && (
                            <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 font-semibold">
                              Auto-Archived (1-Day Reset)
                            </span>
                          )}
                        </div>
                        {rec.rollRanges.length > 0 && (
                          <div className="mt-1 flex flex-wrap gap-1">
                            {rec.rollRanges.map((rng, idx) => (
                              <span
                                key={idx}
                                className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-100 text-slate-700"
                              >
                                {rng}
                              </span>
                            ))}
                          </div>
                        )}
                        {rec.seatingGrid.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setSelectedGridRow(rec)}
                            className="mt-1.5 inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-900 text-white text-[10.5px] font-bold hover:bg-slate-800 transition print:hidden"
                          >
                            <Grid3X3 className="h-3 w-3 shrink-0" />
                            <span>View Seating Grid ({rec.seatingGrid.length} benches)</span>
                          </button>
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

      {/* Archived Seating Grid Report Card Modal */}
      {selectedGridRow && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs print:static print:bg-white print:p-0"
          onClick={() => setSelectedGridRow(null)}
        >
          <div
            className="w-full max-w-4xl max-h-[90vh] bg-white border border-slate-200 rounded-2xl shadow-2xl flex flex-col overflow-hidden print:max-h-none print:max-w-none print:border-none print:shadow-none"
            onClick={(e) => e.stopPropagation()}
          >
            {selectedGridRow.examType === "SEM" && (
              <style media="print">{`@page { size: A4 portrait; margin: 6mm; }`}</style>
            )}
            <div className="flex items-start justify-between gap-3 px-6 py-4 border-b border-slate-200 bg-slate-50 print:bg-white">
              <div className="min-w-0">
                <span className="inline-flex px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-900 text-white uppercase">
                  {selectedGridRow.examType} Analysis Report Card
                </span>
                <h2 className="text-lg font-black text-slate-900 mt-1">
                  Room {selectedGridRow.roomNumber} ({selectedGridRow.block}) — {selectedGridRow.subjectCode}
                </h2>
                <p className="text-xs text-slate-600 font-mono">
                  {selectedGridRow.examDate} · {selectedGridRow.session} ({selectedGridRow.startTime} – {selectedGridRow.endTime}) · Invigilator: <strong>{selectedGridRow.invigilatorName}</strong>
                  {selectedGridRow.invigilatorFacultyId ? ` (${selectedGridRow.invigilatorFacultyId})` : ""}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0 print:hidden">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="apple-btn-primary h-8 px-3 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <Printer className="h-3.5 w-3.5" />
                  <span>Print</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedGridRow(null)}
                  aria-label="Close seating grid"
                  className="h-8 w-8 rounded-xl border border-slate-200 bg-white flex items-center justify-center text-slate-600 hover:text-slate-900"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-4">
              {Object.keys(selectedGridRow.departmentBreakdown).length > 0 && (
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="font-bold text-slate-700">Branches:</span>
                  {Object.entries(selectedGridRow.departmentBreakdown).map(([dept, cnt]) => (
                    <span
                      key={dept}
                      className="px-2 py-0.5 rounded-md bg-slate-100 border border-slate-200 font-mono font-bold text-slate-800"
                    >
                      {dept}: {cnt}
                    </span>
                  ))}
                </div>
              )}

              {(() => {
                const isSem = selectedGridRow.examType === "SEM";
                const maxCol = Math.max(
                  1,
                  ...selectedGridRow.seatingGrid.map((b) => b.col_index || 1)
                );
                const maxRow = Math.max(
                  1,
                  ...selectedGridRow.seatingGrid.map((b) => b.row_index || 1)
                );
                const byCoord = new Map<string, ApiAnalysisGridBench>();
                for (const b of selectedGridRow.seatingGrid) {
                  byCoord.set(`${b.row_index}:${b.col_index}`, b);
                }
                return (
                  <div
                    className="grid gap-2"
                    style={{ gridTemplateColumns: `repeat(${maxCol}, minmax(0, 1fr))` }}
                  >
                    {Array.from({ length: maxRow }, (_, rIdx) =>
                      Array.from({ length: maxCol }, (_, cIdx) => {
                        const rowNum = rIdx + 1;
                        const colNum = cIdx + 1;
                        const bench = byCoord.get(`${rowNum}:${colNum}`);
                        return (
                          <div
                            key={`${rowNum}-${colNum}`}
                            className="rounded-lg border border-slate-300 bg-white p-2 flex flex-col justify-between min-h-[68px]"
                          >
                            <div className="flex items-center justify-between text-[9px] font-mono text-slate-500 border-b border-slate-200 pb-0.5">
                              <span className="font-bold text-slate-800">
                                {bench ? `Bench ${bench.bench_number}` : `R${rowNum}C${colNum}`}
                              </span>
                              <span>R{rowNum}</span>
                            </div>
                            {!bench || bench.seats.length === 0 ? (
                              <div className="text-[10px] font-mono text-slate-400 text-center py-2">
                                Empty
                              </div>
                            ) : (
                              <div className={isSem ? "grid grid-cols-1 gap-1 mt-1" : "grid grid-cols-2 gap-1 mt-1"}>
                                {bench.seats.map((seat) => (
                                  <div
                                    key={seat.seat_number}
                                    className="rounded border border-slate-200 bg-slate-50 px-1.5 py-1 text-center"
                                  >
                                    <div className="flex items-center justify-between text-[8px] font-bold text-slate-600">
                                      <span>{isSem ? "Seat A" : seat.seat_number === 1 ? "A" : "B"}</span>
                                      <span className="px-1 rounded bg-white border border-slate-300 text-slate-900">
                                        {seat.department_code}
                                      </span>
                                    </div>
                                    <div className="font-mono font-black text-[11px] text-slate-900 mt-0.5 truncate">
                                      {seat.roll_number}
                                    </div>
                                    {hasDistinctName(seat.name, seat.roll_number) && (
                                      <div className="text-[8.5px] text-slate-600 truncate">
                                        {seat.name!.split(" ")[0]}
                                      </div>
                                    )}
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      })
                    )}
                  </div>
                );
              })()}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
