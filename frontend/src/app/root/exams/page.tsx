"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import {
  Calendar,
  Plus,
  Clock,
  Users,
  CheckCircle2,
  AlertCircle,
  X,
  Loader2,
  Rocket,
  ArrowRight,
  Trash2,
  DoorOpen,
  Layers,
  Smartphone,
  CheckSquare,
  Square,
  Check,
  UploadCloud,
  FileSpreadsheet,
} from "lucide-react";
import { api, ApiExam, ApiRoom, ApiDepartment, ApiInvigilator, ApiExamLaunchResponse } from "@/lib/api";
import { BulkImportModal, triggerBlobDownload } from "@/components/import/BulkImportModal";

export default function RootExamsPage() {
  const [exams, setExams] = useState<ApiExam[]>([]);
  const [rooms, setRooms] = useState<ApiRoom[]>([]);
  const [departments, setDepartments] = useState<ApiDepartment[]>([]);
  const [invigilators, setInvigilators] = useState<ApiInvigilator[]>([]);
  const [loading, setLoading] = useState(true);
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);
  const [isExportingXlsx, setIsExportingXlsx] = useState(false);
  const [formError, setFormError] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [subdivisionFilter, setSubdivisionFilter] = useState<string>("ALL");
  const [launchingExamId, setLaunchingExamId] = useState<number | null>(null);
  const [launchResult, setLaunchResult] = useState<{ examId: number; message: string; ok: boolean } | null>(null);
  const [deleteConfirmExam, setDeleteConfirmExam] = useState<ApiExam | null>(null);
  const [deletingId, setDeletingId] = useState<number | null>(null);

  // Particular Branch, Room & Invigilator Launch Modal State
  const [launchModalExam, setLaunchModalExam] = useState<ApiExam | null>(null);
  const [selectedBranches, setSelectedBranches] = useState<string[]>([]);
  const [selectedRoomIds, setSelectedRoomIds] = useState<number[]>([]);
  const [selectedInvigilatorId, setSelectedInvigilatorId] = useState<number | null>(null);
  const [launchExamType, setLaunchExamType] = useState<"MID" | "SEM">("MID");
  const [launchExamSubdivision, setLaunchExamSubdivision] = useState<"MID_1" | "MID_2" | "REGULAR" | "SUPPLEMENTARY">("MID_1");
  const [autoAssignInvig, setAutoAssignInvig] = useState(true);
  const [isLaunching, setIsLaunching] = useState(false);
  const [launchModalError, setLaunchModalError] = useState("");
  const [launchSuccess, setLaunchSuccess] = useState<ApiExamLaunchResponse | null>(null);

  const availableBranches = departments.length > 0
    ? departments.map((d) => d.code)
    : ["CSE", "ECE", "EEE", "MECH", "CIVIL", "MBA", "AI-DS", "AI-ML"];

  const [formData, setFormData] = useState({
    examCode: "",
    title: "",
    date: "2026-09-28",
    startTime: "10:00 AM",
    endTime: "01:00 PM",
    session: "Morning (FN)",
    semester: 5,
    examType: "MID" as "MID" | "SEM",
    examSubdivision: "MID_1" as "MID_1" | "MID_2" | "REGULAR" | "SUPPLEMENTARY",
  });

  const loadExams = async () => {
    try {
      const data = await api.exams.list();
      setExams(data);
    } catch (err) {
      console.error("Failed to load exams:", err);
    }
  };

  useEffect(() => {
    let cancelled = false;
    async function init() {
      try {
        const [exData, rmData, deptData, invData] = await Promise.all([
          api.exams.list(),
          api.rooms.list().catch(() => [] as ApiRoom[]),
          api.departments.list().catch(() => [] as ApiDepartment[]),
          api.invigilators.list().catch(() => [] as ApiInvigilator[]),
        ]);
        if (cancelled) return;
        setExams(exData);
        setRooms(rmData);
        setDepartments(deptData);
        setInvigilators(invData);
      } catch (err) {
        console.error("Failed to load initial exams data:", err);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    init();
    return () => {
      cancelled = true;
    };
  }, []);

  const openLaunchModal = (exam: ApiExam) => {
    setLaunchModalExam(exam);
    setLaunchModalError("");
    setLaunchSuccess(null);
    setSelectedInvigilatorId(null);
    setLaunchExamType((exam.exam_type as "MID" | "SEM") || "MID");
    setLaunchExamSubdivision((exam.exam_subdivision as "MID_1" | "MID_2" | "REGULAR" | "SUPPLEMENTARY") || (exam.exam_type === "SEM" ? "REGULAR" : "MID_1"));
    setAutoAssignInvig(true);

    // Preselect particular branch if matched, or select all branches
    const deptCodes = departments.length > 0 ? departments.map((d) => d.code) : ["CSE", "ECE", "EEE", "MECH", "CIVIL", "MBA", "AI-DS", "AI-ML"];
    let matchedBranch: string | null = null;
    const subUpper = exam.subject_code.toUpperCase();
    for (const code of deptCodes) {
      if (code === "CIVIL" && subUpper.startsWith("CE")) { matchedBranch = "CIVIL"; break; }
      if (code === "MECH" && subUpper.startsWith("ME")) { matchedBranch = "MECH"; break; }
      if (subUpper.startsWith(code) || subUpper.startsWith(code.slice(0, 2))) { matchedBranch = code; break; }
    }
    if (matchedBranch) {
      setSelectedBranches([matchedBranch]);
    } else {
      setSelectedBranches(deptCodes);
    }

    // Default room: First available hall
    if (rooms.length > 0) {
      setSelectedRoomIds([rooms[0].id]);
    } else {
      setSelectedRoomIds([]);
    }
  };

  const toggleBranchSelection = (code: string) => {
    if (selectedBranches.includes(code)) {
      if (selectedBranches.length === 1) {
        setLaunchModalError("At least one department branch must remain selected.");
        return;
      }
      setSelectedBranches(selectedBranches.filter((b) => b !== code));
    } else {
      setSelectedBranches([...selectedBranches, code]);
    }
    setLaunchModalError("");
  };

  const selectOnlyBranch = (code: string) => {
    setSelectedBranches([code]);
    setLaunchModalError("");
  };

  const selectAllBranches = () => {
    setSelectedBranches(availableBranches);
    setLaunchModalError("");
  };

  const toggleRoomSelection = (roomId: number) => {
    if (selectedRoomIds.includes(roomId)) {
      if (selectedRoomIds.length === 1) {
        setLaunchModalError("At least one examination hall must remain selected.");
        return;
      }
      setSelectedRoomIds(selectedRoomIds.filter((id) => id !== roomId));
    } else {
      setSelectedRoomIds([...selectedRoomIds, roomId]);
    }
    setLaunchModalError("");
  };

  const selectOnlyRoom = (roomId: number) => {
    setSelectedRoomIds([roomId]);
    setLaunchModalError("");
  };

  const selectAllRooms = () => {
    setSelectedRoomIds(rooms.map((r) => r.id));
    setLaunchModalError("");
  };

  const selectFirstHallRooms = () => {
    const firstYear = rooms.filter((r) => ["001", "002", "003", "004", "005", "006", "007"].includes(r.room_number));
    setSelectedRoomIds(firstYear.map((r) => r.id));
    setLaunchModalError("");
  };

  const handleConfirmLaunch = async () => {
    if (!launchModalExam) return;
    if (selectedBranches.length === 0) {
      setLaunchModalError("Please select at least one department branch.");
      return;
    }
    if (selectedRoomIds.length === 0) {
      setLaunchModalError("Please select at least one examination hall.");
      return;
    }

    setIsLaunching(true);
    setLaunchModalError("");
    try {
      const res = await api.exams.launch({
        exam_id: launchModalExam.id,
        department_codes: selectedBranches,
        room_ids: selectedRoomIds,
        exam_type: launchExamType,
        exam_subdivision: launchExamSubdivision,
        auto_assign_invigilators: autoAssignInvig,
        invigilator_id: selectedInvigilatorId || undefined,
      });

      setLaunchSuccess(res);
      setLaunchResult({
        examId: launchModalExam.id,
        message: `✅ ${res.total_students_allocated} students allocated in ${res.rooms_utilized} halls. Mobile notifications pushed!`,
        ok: true,
      });
      await loadExams();
    } catch (err: unknown) {
      setLaunchModalError(err instanceof Error ? err.message : "Failed to launch examination.");
    } finally {
      setIsLaunching(false);
    }
  };

  const handleDeleteExam = async () => {
    if (!deleteConfirmExam) return;
    setDeletingId(deleteConfirmExam.id);
    try {
      await api.exams.delete(deleteConfirmExam.id);
      setDeleteConfirmExam(null);
      await loadExams();
    } catch (err: unknown) {
      window.dispatchEvent(new CustomEvent('gkce-notification-received', { detail: { title: 'Notice', body: `Delete failed: ${err instanceof Error ? err.message : "Unknown error"}` } }));
    } finally {
      setDeletingId(null);
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.title || !formData.examCode) return;

    setIsSubmitting(true);
    setFormError("");

    try {
      await api.exams.create({
        subject_code: formData.examCode.trim().toUpperCase(),
        subject_name: formData.title.trim(),
        exam_date: formData.date,
        start_time: formData.startTime,
        end_time: formData.endTime,
        session: formData.session,
        semester: Number(formData.semester),
        academic_year: "2026-2027",
        status: "SCHEDULED",
        exam_type: formData.examType,
        exam_subdivision: formData.examSubdivision,
      });

      setIsAddModalOpen(false);
      setFormData({
        examCode: "",
        title: "",
        date: "2026-09-28",
        startTime: "10:00 AM",
        endTime: "01:00 PM",
        session: "Morning (FN)",
        semester: 5,
        examType: "MID",
        examSubdivision: "MID_1",
      });
      await loadExams();
    } catch (err: unknown) {
      setFormError(err instanceof Error ? err.message : "Failed to schedule examination.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleExportExamsXlsx = async () => {
    if (isExportingXlsx) return;
    setIsExportingXlsx(true);
    try {
      const blob = await api.exams.exportXlsx();
      triggerBlobDownload(blob, `gkce_exams_${new Date().toISOString().slice(0, 10)}.xlsx`);
    } catch (err: unknown) {
      window.dispatchEvent(
        new CustomEvent("gkce-notification-received", {
          detail: {
            title: "Export Failed",
            body: err instanceof Error ? err.message : "Could not export examinations to Excel.",
          },
        })
      );
    } finally {
      setIsExportingXlsx(false);
    }
  };

  const filteredExams = exams.filter((exam) => {
    if (subdivisionFilter === "ALL") return true;
    if (subdivisionFilter === "MID_1") return exam.exam_subdivision === "MID_1";
    if (subdivisionFilter === "MID_2") return exam.exam_subdivision === "MID_2";
    if (subdivisionFilter === "REGULAR") return exam.exam_subdivision === "REGULAR";
    if (subdivisionFilter === "SUPPLEMENTARY") return exam.exam_subdivision === "SUPPLEMENTARY";
    return true;
  });

  return (
    <div className="space-y-6">
      {/* 3-Step Pipeline Banner (Apple macOS / HarmonyOS Step Card) */}
      <div className="rounded-3xl apple-glass-card p-4.5 border border-[#3F4756] bg-[#1A1D24]">
        <p className="text-xs font-bold text-[#F3F4F6] mb-2.5 tracking-tight">ROOT Workflow — Exam Allocation Pipeline</p>
        <div className="flex flex-wrap items-center gap-2.5 text-xs">
          <div className="flex items-center gap-2 px-3.5 py-1.5 rounded-2xl bg-gradient-to-r from-[#D4B483] to-[#E2C79D] text-[#111318] font-semibold shadow-xs">
            <span className="font-mono text-[10px] font-bold">01</span>
            <span>Schedule Exam</span>
          </div>
          <ArrowRight className="h-3.5 w-3.5 text-[#D4B483] shrink-0 hidden sm:block" />
          <div className="flex items-center gap-2 px-3.5 py-1.5 rounded-2xl bg-[#1A1D24] border border-[#3F4756] text-[#D4B483] font-semibold shadow-2xs">
            <Rocket className="h-3.5 w-3.5" />
            <span>Run Allocation Engine</span>
          </div>
          <ArrowRight className="h-3.5 w-3.5 text-[#D4B483] shrink-0 hidden sm:block" />
          <div className="flex items-center gap-2 px-3.5 py-1.5 rounded-2xl bg-[#1A1D24] border border-[#3B5E52] text-[#86EFAC] font-semibold shadow-2xs">
            <CheckCircle2 className="h-3.5 w-3.5 text-[#86EFAC]" />
            <span>Live for Students &amp; Invigilators</span>
          </div>
        </div>
      </div>

      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-2xl font-black tracking-tight text-[#F3F4F6]">
              Examination Schedules &amp; Courses
            </h1>
            <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-[#232730] text-[#D4B483] border border-[#3F4756] shadow-2xs">
              {exams.length} Scheduled
            </span>
          </div>
          <p className="text-xs text-[#9CA3AF] mt-1">
            Real examination timetables, enrolled student lists, and seating engine triggers.
          </p>
        </div>

        <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-2.5 w-full md:w-auto">
          <button
            type="button"
            onClick={() => void handleExportExamsXlsx()}
            disabled={isExportingXlsx || exams.length === 0}
            className="apple-btn-secondary flex items-center justify-center gap-2 px-4 py-2.5 rounded-2xl text-xs font-semibold touch-target w-full sm:w-auto disabled:opacity-50"
          >
            {isExportingXlsx ? (
              <Loader2 className="h-4 w-4 animate-spin text-[#86EFAC]" />
            ) : (
              <FileSpreadsheet className="h-4 w-4 text-[#86EFAC]" />
            )}
            <span>{isExportingXlsx ? "Exporting..." : "Export Excel"}</span>
          </button>

          <button
            type="button"
            onClick={() => setIsImportModalOpen(true)}
            className="apple-btn-secondary flex items-center justify-center gap-2 px-4 py-2.5 rounded-2xl text-xs font-semibold touch-target w-full sm:w-auto"
          >
            <UploadCloud className="h-4 w-4 text-[#D4B483]" />
            <span>Import Exams</span>
            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[#111318] text-[#D4B483] border border-[#3F4756]">
              JSON · Excel · CSV
            </span>
          </button>

          <button
            onClick={() => {
              setFormError("");
              setIsAddModalOpen(true);
            }}
            className="apple-btn-primary flex items-center justify-center gap-2 px-5 py-2.5 rounded-2xl text-xs font-semibold shadow-sm transition touch-target w-full sm:w-auto"
          >
            <Plus className="h-4 w-4" />
            <span>Schedule Examination</span>
          </button>
        </div>
      </div>

      {/* Apple Segmented Filter Tabs */}
      <div className="flex items-center overflow-x-auto no-scrollbar pb-1">
        <div className="apple-segmented-group p-1 rounded-2xl border border-[#2E333D] bg-[#232730]">
          {[
            { id: "ALL", label: "All Examinations" },
            { id: "MID_1", label: "Mid-1 (Dual 2/Bench)" },
            { id: "MID_2", label: "Mid-2 (Dual 2/Bench)" },
            { id: "REGULAR", label: "Sem Regular (Single 1/Bench)" },
            { id: "SUPPLEMENTARY", label: "Sem Supply (Single 1/Bench)" },
          ].map((tab) => (
            <button
              key={tab.id}
              onClick={() => setSubdivisionFilter(tab.id)}
              className={`px-3.5 py-1.5 rounded-xl text-xs transition-colors whitespace-nowrap ${
                subdivisionFilter === tab.id
                  ? "apple-segmented-item-active"
                  : "apple-segmented-item-inactive"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Exams List */}
      {loading ? (
        <div className="p-12 text-center text-xs text-[#6B7280]">Loading examinations...</div>
      ) : filteredExams.length === 0 ? (
        <div className="p-12 text-center text-xs text-[#6B7280] bg-[#1A1D24] backdrop-blur-xl rounded-2xl border border-[#2E333D]">
          No examinations found matching the selected filter.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {filteredExams.map((exam) => (
            <div
              key={exam.id}
              className="apple-glass-card rounded-3xl p-5.5 shadow-sm flex flex-col justify-between space-y-4 transition-[transform,border-color,box-shadow] duration-200 hover:-translate-y-1 cv-auto"
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="px-2 py-0.5 rounded text-[11px] font-mono font-bold bg-[#232730] text-[#D4B483] border border-[#3F4756]">
                      {exam.subject_code}
                    </span>
                    <span className={`px-2 py-0.5 rounded text-[10px] font-bold border ${
                      exam.exam_type === "SEM"
                        ? exam.exam_subdivision === "SUPPLEMENTARY"
                          ? "bg-[#2E261B] text-[#FCD34D] border-[#6B5335]"
                          : "bg-[#262130] text-[#D8B4FE] border-[#554869]"
                        : exam.exam_subdivision === "MID_2"
                        ? "bg-[#1E293B] text-[#93C5FD] border-[#475569]"
                        : "bg-[#232730] text-[#D4B483] border-[#3F4756]"
                    }`}>
                      {exam.exam_type === "SEM"
                        ? exam.exam_subdivision === "SUPPLEMENTARY"
                          ? "SEM Supply (1/Bench)"
                          : "SEM Regular (1/Bench)"
                        : exam.exam_subdivision === "MID_2"
                        ? "MID-2 (2/Bench)"
                        : "MID-1 (2/Bench)"}
                    </span>
                  </div>
                  <span className={`text-[10px] px-2.5 py-0.5 rounded-full font-bold border shrink-0 ${
                    exam.status === "ACTIVE"
                      ? "bg-[#1C2D27] text-[#86EFAC] border-[#3B5E52]"
                      : exam.status === "SCHEDULED"
                      ? "bg-[#2E261B] text-[#FCD34D] border-[#6B5335]"
                      : "bg-[#232730] text-[#9CA3AF] border-[#3F4756]"
                  }`}>
                    {exam.status}
                  </span>
                </div>

                <h3 className="font-extrabold text-base text-[#F3F4F6] mt-2">
                  {exam.subject_name}
                </h3>
                <p className="text-xs text-[#9CA3AF] mt-0.5">
                  Semester {exam.semester} • Academic Year {exam.academic_year}
                </p>

                <div className="mt-4 space-y-1.5 text-xs text-[#9CA3AF]">
                  <div className="flex items-center gap-2">
                    <Calendar className="h-3.5 w-3.5 text-[#6B7280] shrink-0" />
                    <span className="font-semibold">{exam.exam_date}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <Clock className="h-3.5 w-3.5 text-[#6B7280] shrink-0" />
                    <span>{exam.start_time} - {exam.end_time} ({exam.session})</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <Users className="h-3.5 w-3.5 text-[#6B7280] shrink-0" />
                    <span>
                      <strong>{exam.enrolled_students_count}</strong> Enrolled Candidates (<strong>{exam.allocated_students_count}</strong> Allocated)
                    </span>
                  </div>
                </div>
              </div>

              {/* Launch result toast for this exam */}
              {launchResult && launchResult.examId === exam.id && (
                <div className={`text-[10px] font-semibold px-2 py-1 rounded-lg ${launchResult.ok ? "bg-[#1C2D27] text-[#86EFAC]" : "bg-[#2D1A1E] text-[#FDA4AF]"}`}>
                  {launchResult.message}
                </div>
              )}

              <div className="pt-3 border-t border-[#2E333D] flex flex-wrap items-center justify-between gap-2.5">
                {exam.status === "ACTIVE" ? (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-[#86EFAC] bg-[#1C2D27] px-2.5 py-1.5 rounded-xl border border-[#3B5E52] shrink-0">
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                      <span>Live — {exam.allocated_students_count}</span>
                    </span>
                    <button
                      onClick={() => openLaunchModal(exam)}
                      title="Re-launch with specific branch or room"
                      className="px-2.5 py-1.5 rounded-xl text-[#D4B483] hover:bg-[#232730] border border-[#3F4756] text-[11px] font-semibold flex items-center gap-1 transition shadow-2xs shrink-0"
                    >
                      <Rocket className="h-3 w-3 text-[#D4B483]" />
                      <span>Re-Launch</span>
                    </button>
                  </div>
                ) : (
                  <button
                    onClick={() => openLaunchModal(exam)}
                    className="apple-btn-primary inline-flex items-center gap-1.5 text-xs font-semibold px-4 py-2 rounded-2xl shadow-xs transition shrink-0"
                  >
                    <Rocket className="h-3.5 w-3.5" />
                    <span>Launch &amp; Allocate</span>
                  </button>
                )}
                <div className="flex items-center gap-2 shrink-0">
                  <Link
                    href="/root/allocation"
                    className="text-[10px] font-semibold text-[#9CA3AF] hover:text-[#D4B483] transition"
                  >
                    View Details →
                  </Link>
                  <button
                    onClick={() => setDeleteConfirmExam(exam)}
                    disabled={deletingId === exam.id}
                    title="Delete this exam"
                    className="p-1.5 rounded-xl text-[#6B7280] hover:text-[#FDA4AF] hover:bg-[#2D1A1E] transition disabled:opacity-50"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Delete Exam Confirm Modal */}
      {deleteConfirmExam && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-md p-4 animate-in fade-in duration-200">
          <div className="apple-glass-card rounded-3xl max-w-sm w-full p-6 sm:p-7 shadow-2xl border border-[#2E333D] space-y-4">
            <div className="flex items-center gap-3">
              <div className="h-10 w-10 rounded-2xl bg-[#2D1A1E] flex items-center justify-center text-[#FDA4AF] border border-[#7F1D1D] shrink-0">
                <Trash2 className="h-5 w-5 text-[#FDA4AF]" />
              </div>
              <div>
                <h3 className="font-bold text-[#F3F4F6] text-sm">Delete Examination?</h3>
                <p className="text-xs text-[#9CA3AF] mt-0.5">
                  This will permanently delete <strong>{deleteConfirmExam.subject_code}</strong> — {deleteConfirmExam.subject_name} and all its allocations &amp; attendance records.
                </p>
              </div>
            </div>
            <div className="flex gap-2.5 pt-2">
              <button
                onClick={() => setDeleteConfirmExam(null)}
                className="apple-btn-secondary flex-1 py-2 text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                onClick={handleDeleteExam}
                disabled={deletingId !== null}
                className="flex-1 px-4 py-2 rounded-2xl bg-[#2D1A1E] hover:bg-[#3D2228] text-[#FDA4AF] hover:text-[#F87171] border border-[#7F1D1D] text-xs font-bold transition disabled:opacity-60 flex items-center justify-center gap-1.5 shadow-xs"
              >
                {deletingId !== null ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
                Delete Permanently
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Add Exam Modal */}
      {isAddModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-md p-4 animate-in fade-in duration-200">
          <div className="apple-glass-card rounded-3xl max-w-md w-full p-6 sm:p-7 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto border border-[#2E333D]">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-[#F3F4F6] tracking-tight">
                Schedule New Examination
              </h3>
              <button
                onClick={() => setIsAddModalOpen(false)}
                className="p-1 text-[#6B7280] hover:text-[#9CA3AF]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {formError && (
              <div className="p-2.5 rounded-xl bg-[#2D1A1E] text-[#FDA4AF] text-xs flex items-center gap-2">
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>{formError}</span>
              </div>
            )}

            <form onSubmit={handleCreate} className="space-y-3 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="font-semibold text-[#9CA3AF]">
                    Subject Code
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. CS501"
                    value={formData.examCode}
                    onChange={(e) =>
                      setFormData({ ...formData, examCode: e.target.value })
                    }
                    className="mt-1 w-full p-2 rounded-xl border border-[#2E333D] bg-[#111318] uppercase focus:ring-2 focus:ring-[#D4B483]/20 focus:border-[#D4B483] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="font-semibold text-[#9CA3AF]">
                    Semester
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={8}
                    value={formData.semester}
                    onChange={(e) =>
                      setFormData({ ...formData, semester: Number(e.target.value) })
                    }
                    className="mt-1 w-full p-2 rounded-xl border border-[#2E333D] bg-[#111318] focus:ring-2 focus:ring-[#D4B483]/20 focus:border-[#D4B483] focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="font-semibold text-[#9CA3AF]">
                  Subject Name
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Artificial Intelligence & Machine Learning"
                  value={formData.title}
                  onChange={(e) => setFormData({ ...formData, title: e.target.value })}
                  className="mt-1 w-full p-2 rounded-xl border border-[#2E333D] bg-[#111318] focus:ring-2 focus:ring-[#D4B483]/20 focus:border-[#D4B483] focus:outline-none"
                />
              </div>

              <div>
                <label className="font-semibold text-[#9CA3AF]">
                  Exam Date
                </label>
                <input
                  type="date"
                  required
                  value={formData.date}
                  onChange={(e) => setFormData({ ...formData, date: e.target.value })}
                  className="mt-1 w-full p-2 rounded-xl border border-[#2E333D] bg-[#111318] focus:ring-2 focus:ring-[#D4B483]/20 focus:border-[#D4B483] focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="font-semibold text-[#9CA3AF]">
                    Start Time
                  </label>
                  <input
                    type="text"
                    value={formData.startTime}
                    onChange={(e) =>
                      setFormData({ ...formData, startTime: e.target.value })
                    }
                    className="mt-1 w-full p-2 rounded-xl border border-[#2E333D] bg-[#111318] focus:ring-2 focus:ring-[#D4B483]/20 focus:border-[#D4B483] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="font-semibold text-[#9CA3AF]">
                    End Time
                  </label>
                  <input
                    type="text"
                    value={formData.endTime}
                    onChange={(e) =>
                      setFormData({ ...formData, endTime: e.target.value })
                    }
                    className="mt-1 w-full p-2 rounded-xl border border-[#2E333D] bg-[#111318] focus:ring-2 focus:ring-[#D4B483]/20 focus:border-[#D4B483] focus:outline-none"
                  />
                </div>
              </div>

              <div className="space-y-2">
                <label className="font-semibold text-[#9CA3AF]">
                  Examination Regulation & Seating Policy
                </label>
                <div className="mt-1 grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setFormData({
                        ...formData,
                        examType: "MID",
                        examSubdivision:
                          formData.examSubdivision === "MID_1" || formData.examSubdivision === "MID_2"
                            ? formData.examSubdivision
                            : "MID_1",
                      });
                    }}
                    className={`p-2 rounded-xl text-left border text-xs transition ${
                      formData.examType === "MID"
                        ? "bg-[#232730] text-[#D4B483] border-[#3F4756] font-bold"
                        : "bg-[#111318] text-[#9CA3AF] border-[#2E333D] hover:bg-[#232730]"
                    }`}
                  >
                    <div className="font-bold text-[11px]">Mid Exam (MID)</div>
                    <div className="text-[10px] opacity-80">2 Students / Bench (Dual)</div>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setFormData({
                        ...formData,
                        examType: "SEM",
                        examSubdivision:
                          formData.examSubdivision === "REGULAR" || formData.examSubdivision === "SUPPLEMENTARY"
                            ? formData.examSubdivision
                            : "REGULAR",
                      });
                    }}
                    className={`p-2 rounded-xl text-left border text-xs transition ${
                      formData.examType === "SEM"
                        ? "bg-[#262130] text-[#D8B4FE] border-[#554869] font-bold"
                        : "bg-[#111318] text-[#9CA3AF] border-[#2E333D] hover:bg-[#232730]"
                    }`}
                  >
                    <div className="font-bold text-[11px]">Semester Exam (SEM)</div>
                    <div className="text-[10px] opacity-80">1 Student / Bench (Single)</div>
                  </button>
                </div>

                {/* Specific Subdivision Choice */}
                <div className="pt-1.5 border-t border-[#2E333D]">
                  <span className="text-[11px] font-semibold text-[#9CA3AF] block mb-1">
                    {formData.examType === "MID" ? "Mid Examination Series" : "Semester Scheme Category"}
                  </span>
                  {formData.examType === "MID" ? (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => setFormData({ ...formData, examSubdivision: "MID_1" })}
                        className={`p-1.5 rounded-lg text-left border text-xs transition ${
                          formData.examSubdivision === "MID_1"
                            ? "bg-[#232730] text-[#D4B483] border-[#3F4756] font-semibold shadow-xs"
                            : "bg-[#1A1D24] backdrop-blur-xl text-[#9CA3AF] border-[#2E333D] hover:bg-[#232730]"
                        }`}
                      >
                        <div className="font-bold text-[10.5px]">Mid-1 (MID_1)</div>
                        <div className="text-[9px] opacity-80">First Internal Series</div>
                      </button>
                      <button
                        type="button"
                        onClick={() => setFormData({ ...formData, examSubdivision: "MID_2" })}
                        className={`p-1.5 rounded-lg text-left border text-xs transition ${
                          formData.examSubdivision === "MID_2"
                            ? "bg-[#232730] text-[#D4B483] border-[#3F4756] font-semibold shadow-xs"
                            : "bg-[#1A1D24] backdrop-blur-xl text-[#9CA3AF] border-[#2E333D] hover:bg-[#232730]"
                        }`}
                      >
                        <div className="font-bold text-[10.5px]">Mid-2 (MID_2)</div>
                        <div className="text-[9px] opacity-80">Second Internal Series</div>
                      </button>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => setFormData({ ...formData, examSubdivision: "REGULAR" })}
                        className={`p-1.5 rounded-lg text-left border text-xs transition ${
                          formData.examSubdivision === "REGULAR"
                            ? "bg-[#262130] text-[#D8B4FE] border border-[#554869] font-bold shadow-xs"
                            : "bg-[#1A1D24] backdrop-blur-xl text-[#9CA3AF] border-[#2E333D] hover:bg-[#232730]"
                        }`}
                      >
                        <div className="font-bold text-[10.5px]">Regular (REGULAR)</div>
                        <div className="text-[9px] opacity-80">Main Semester Exam</div>
                      </button>
                      <button
                        type="button"
                        onClick={() => setFormData({ ...formData, examSubdivision: "SUPPLEMENTARY" })}
                        className={`p-1.5 rounded-lg text-left border text-xs transition ${
                          formData.examSubdivision === "SUPPLEMENTARY"
                            ? "bg-[#262130] text-[#D8B4FE] border border-[#554869] font-bold shadow-xs"
                            : "bg-[#1A1D24] backdrop-blur-xl text-[#9CA3AF] border-[#2E333D] hover:bg-[#232730]"
                        }`}
                      >
                        <div className="font-bold text-[10.5px]">Supply (SUPPLEMENTARY)</div>
                        <div className="text-[9px] opacity-80">Arrears / Backlogs</div>
                      </button>
                    </div>
                  )}
                </div>
              </div>

              <div className="pt-2 flex justify-end gap-2.5">
                <button
                  type="button"
                  onClick={() => setIsAddModalOpen(false)}
                  className="apple-btn-secondary px-4 py-2 text-xs font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="apple-btn-primary px-5 py-2 text-xs font-semibold shadow-xs disabled:opacity-50"
                >
                  {isSubmitting ? "Scheduling..." : "Save Examination"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Particular Branch & Room Launch Exam Modal */}
      {launchModalExam && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-md p-4 animate-in fade-in duration-200">
          <div className="apple-glass-card rounded-3xl max-w-2xl w-full p-6 sm:p-7 shadow-2xl space-y-4 max-h-[92vh] overflow-y-auto border border-[#2E333D]">
            {/* Modal Header */}
            <div className="flex items-center justify-between pb-3 border-b border-[#2E333D]">
              <div className="flex items-center gap-2.5">
                <div className="h-9 w-9 rounded-2xl bg-gradient-to-tr from-[#D4B483] to-[#E2C79D] text-[#111318] flex items-center justify-center shadow-xs">
                  <Rocket className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-[#F3F4F6] tracking-tight">
                    Launch Examination &amp; Dispatch Seating
                  </h3>
                  <p className="text-xs text-[#9CA3AF]">
                    Select target department branch(es) and room(s) to seat candidates and notify mobiles.
                  </p>
                </div>
              </div>
              <button
                onClick={() => {
                  setLaunchModalExam(null);
                  setLaunchSuccess(null);
                }}
                className="p-1 rounded-xl text-[#6B7280] hover:text-[#9CA3AF] hover:bg-[#232730] transition"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* Exam Information Banner */}
            <div className="p-3.5 rounded-2xl bg-[#232730] border border-[#3F4756] flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs">
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-mono font-bold text-[#D4B483] bg-[#1A1D24] px-2 py-0.5 rounded-lg border border-[#3F4756]">
                    {launchModalExam.subject_code}
                  </span>
                  <span className="font-extrabold text-[#F3F4F6]">
                    {launchModalExam.subject_name}
                  </span>
                </div>
                <div className="text-[11px] text-[#9CA3AF] mt-1 flex items-center gap-2">
                  <span>Semester {launchModalExam.semester}</span>
                  <span>•</span>
                  <span>{launchModalExam.exam_date}</span>
                  <span>•</span>
                  <span>{launchModalExam.start_time} - {launchModalExam.end_time}</span>
                </div>
              </div>
              <div className="flex items-center gap-1.5 self-start sm:self-auto shrink-0 bg-[#1A1D24] px-3 py-1.5 rounded-xl border border-[#3F4756]">
                <Users className="h-3.5 w-3.5 text-[#D4B483]" />
                <span className="font-bold text-[#F3F4F6]">
                  {launchModalExam.enrolled_students_count} Enrolled
                </span>
              </div>
            </div>

            {launchModalError && (
              <div className="p-3 rounded-2xl bg-[#2D1A1E] border border-[#7F1D1D] text-[#FDA4AF] text-xs flex items-center gap-2">
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>{launchModalError}</span>
              </div>
            )}

            {/* Success Feedback Screen */}
            {launchSuccess ? (
              <div className="p-5 rounded-2xl bg-[#1C2D27]/40 border border-[#3B5E52] space-y-4 animate-in fade-in">
                <div className="flex items-start gap-3">
                  <div className="h-10 w-10 rounded-2xl bg-[#1C2D27] flex items-center justify-center text-[#86EFAC] shrink-0">
                    <CheckCircle2 className="h-6 w-6" />
                  </div>
                  <div>
                    <h4 className="font-bold text-[#86EFAC] text-sm">
                      Examination Session Successfully Launched!
                    </h4>
                    <p className="text-xs text-[#86EFAC] mt-0.5">
                      {launchSuccess.message}
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1 text-xs">
                  <div className="p-2.5 rounded-xl bg-[#1A1D24] border border-[#3B5E52] text-center">
                    <span className="text-[10px] text-[#9CA3AF] font-semibold block uppercase">Candidates Seated</span>
                    <span className="text-lg font-black font-mono text-[#86EFAC]">{launchSuccess.total_students_allocated}</span>
                  </div>
                  <div className="p-2.5 rounded-xl bg-[#1A1D24] border border-[#3B5E52] text-center">
                    <span className="text-[10px] text-[#9CA3AF] font-semibold block uppercase">Halls Utilized</span>
                    <span className="text-lg font-black font-mono text-[#86EFAC]">{launchSuccess.rooms_utilized}</span>
                  </div>
                  <div className="p-2.5 rounded-xl bg-[#1A1D24] border border-[#3B5E52] text-center">
                    <span className="text-[10px] text-[#9CA3AF] font-semibold block uppercase">Branch Mixing</span>
                    <span className="text-lg font-black font-mono text-[#86EFAC]">{launchSuccess.branch_mixing_compliance_percent}%</span>
                  </div>
                  <div className="p-2.5 rounded-xl bg-[#1A1D24] border border-[#3B5E52] text-center">
                    <span className="text-[10px] text-[#9CA3AF] font-semibold block uppercase">Invigilators</span>
                    <span className="text-lg font-black font-mono text-[#86EFAC]">{launchSuccess.duty_roster?.length || 0}</span>
                  </div>
                </div>

                <div className="p-3 rounded-xl bg-[#1A1D24] border border-[#3B5E52] text-xs text-[#86EFAC] flex items-center gap-2">
                  <Smartphone className="h-4 w-4 text-[#86EFAC] shrink-0" />
                  <span><strong>Mobile Alerts Delivered:</strong> Respective student devices have received instant push notifications with their Room, Bench, and Seat details.</span>
                </div>

                <div className="flex justify-end gap-2.5 pt-2">
                  <Link
                    href="/root/allocation"
                    className="apple-btn-secondary px-4 py-2 text-xs font-semibold"
                  >
                    View in Seating Matrix →
                  </Link>
                  <button
                    onClick={() => {
                      setLaunchModalExam(null);
                      setLaunchSuccess(null);
                    }}
                    className="apple-btn-primary px-5 py-2 text-xs font-semibold"
                  >
                    Done
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-4 text-xs">
                {/* 1. Branch Selector (Select Particular Branch or All) */}
                <div className="p-4 rounded-2xl bg-[#111318]/80 border border-[#2E333D] space-y-2.5">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-1.5 font-bold text-[#F3F4F6]">
                      <Layers className="h-4 w-4 text-[#D4B483]" />
                      <span>1. Select Academic Branch (Department)</span>
                    </div>
                    <div className="flex items-center gap-1.5 text-[11px]">
                      <button
                        type="button"
                        onClick={selectAllBranches}
                        className="font-semibold text-[#D4B483] hover:text-[#D4B483] hover:underline px-1"
                      >
                        All ({availableBranches.length})
                      </button>
                      <span className="text-[#4B5563]">|</span>
                      <button
                        type="button"
                        onClick={() => setSelectedBranches(["CSE"])}
                        className="font-semibold text-[#9CA3AF] hover:text-[#9CA3AF] hover:underline px-1"
                      >
                        CSE Only
                      </button>
                    </div>
                  </div>

                  <p className="text-[11px] text-[#9CA3AF]">
                    Choose a particular branch (e.g., tap &quot;Only&quot; next to a branch) or toggle multiple branches to seat candidates.
                  </p>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    {availableBranches.map((code) => {
                      const isSelected = selectedBranches.includes(code);
                      return (
                        <div
                          key={code}
                          className={`flex items-center justify-between p-2 rounded-xl border transition ${
                            isSelected
                              ? "bg-[#1E293B] border-[#475569] text-[#93C5FD] font-bold shadow-2xs"
                              : "bg-[#1A1D24] border-[#2E333D] text-[#9CA3AF] hover:bg-[#232730]"
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => toggleBranchSelection(code)}
                            className="flex items-center gap-1.5 flex-1 text-left min-w-0"
                          >
                            {isSelected ? (
                              <CheckSquare className="h-3.5 w-3.5 text-[#93C5FD] shrink-0" />
                            ) : (
                              <Square className="h-3.5 w-3.5 text-[#6B7280] shrink-0" />
                            )}
                            <span className="truncate">{code}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => selectOnlyBranch(code)}
                            title={`Select only ${code}`}
                            className={`text-[9.5px] px-1.5 py-0.5 rounded transition shrink-0 ml-1 ${
                              isSelected && selectedBranches.length === 1
                                ? "bg-[#232730] text-[#D4B483] font-bold"
                                : "text-[#9CA3AF] hover:text-[#D4B483] hover:bg-[#1A1D24]"
                            }`}
                          >
                            Only
                          </button>
                        </div>
                      );
                    })}
                  </div>

                  <div className="text-[11px] font-medium text-[#9CA3AF] flex items-center justify-between px-0.5">
                    <span>
                      {selectedBranches.length === 1
                        ? `✓ Particular Branch: ${selectedBranches[0]} selected only`
                        : `✓ ${selectedBranches.length} of ${availableBranches.length} branches selected (${selectedBranches.join(", ")})`}
                    </span>
                  </div>
                </div>

                {/* 2. Room Selector (Select Particular Room or All) */}
                <div className="p-4 rounded-2xl bg-[#111318]/80 border border-[#2E333D] space-y-2.5">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-1.5 font-bold text-[#F3F4F6]">
                      <DoorOpen className="h-4 w-4 text-[#D4B483]" />
                      <span>2. Select Examination Hall(s)</span>
                    </div>
                    <div className="flex items-center gap-1.5 text-[11px]">
                      <button
                        type="button"
                        onClick={selectAllRooms}
                        className="font-semibold text-[#D4B483] hover:text-[#D4B483] hover:underline px-1"
                      >
                        All ({rooms.length})
                      </button>
                      <span className="text-[#4B5563]">|</span>
                      <button
                        type="button"
                        onClick={selectFirstHallRooms}
                        className="font-semibold text-[#9CA3AF] hover:text-[#F3F4F6] hover:underline px-1"
                      >
                        1st B.Tech (7)
                      </button>
                    </div>
                  </div>

                  <p className="text-[11px] text-[#9CA3AF]">
                    Choose a particular hall (e.g., tap &quot;Only&quot; for Room 001) or toggle multiple examination rooms.
                  </p>

                  <div className="max-h-44 overflow-y-auto pr-1 rounded-xl border border-[#2E333D] bg-[#1A1D24] p-1.5">
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                      {rooms.map((rm) => {
                        const isChecked = selectedRoomIds.includes(rm.id);
                        const isSem = launchExamType === "SEM";
                        const cap = isSem ? (rm.total_benches || 32) : rm.capacity;
                        return (
                          <div
                            key={rm.id}
                            className={`flex items-center justify-between px-2 py-1.5 rounded-lg border text-xs transition ${
                              isChecked
                                ? "bg-[#232730] border-[#D4B483] text-[#F3F4F6] font-bold shadow-2xs"
                                : "bg-[#1A1D24] border-[#2E333D] text-[#9CA3AF] hover:bg-[#111318]"
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => toggleRoomSelection(rm.id)}
                              className="flex items-center gap-1.5 flex-1 min-w-0 text-left"
                            >
                              {isChecked ? (
                                <CheckSquare className="h-3.5 w-3.5 text-[#D4B483] shrink-0" />
                              ) : (
                                <Square className="h-3.5 w-3.5 text-[#6B7280] shrink-0" />
                              )}
                              <span className="truncate">Room {rm.room_number}</span>
                              <span className="text-[9.5px] opacity-70">({cap}s)</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => selectOnlyRoom(rm.id)}
                              title={`Select only Room ${rm.room_number}`}
                              className={`text-[9px] px-1 py-0.5 rounded transition shrink-0 ml-1 ${
                                isChecked && selectedRoomIds.length === 1
                                  ? "bg-[#232730] text-[#D4B483] border border-[#3F4756] font-bold"
                                  : "text-[#6B7280] hover:text-[#D4B483] hover:bg-[#232730]"
                              }`}
                            >
                              Only
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  <div className="flex items-center justify-between text-[11px] font-medium text-[#9CA3AF] px-0.5">
                    <span>
                      {selectedRoomIds.length === 1
                        ? `✓ 1 particular hall selected (Room ${rooms.find((r) => r.id === selectedRoomIds[0])?.room_number})`
                        : `✓ ${selectedRoomIds.length} of ${rooms.length} halls selected`}
                    </span>
                    <span className="font-bold text-[#F3F4F6]">
                      Capacity: {selectedRoomIds.reduce((acc, id) => {
                        const r = rooms.find((rm) => rm.id === id);
                        return acc + (launchExamType === "SEM" ? (r?.total_benches || 32) : (r?.capacity || 64));
                      }, 0)} seats
                    </span>
                  </div>
                </div>

                {/* 3. Seating Scheme & Invigilation Controls */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="p-3.5 rounded-2xl bg-[#111318]/80 border border-[#2E333D] space-y-2">
                    <label className="font-bold text-[#F3F4F6] block">
                      3. Seating Regulation
                    </label>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => setLaunchExamType("MID")}
                        className={`p-2 rounded-xl text-left border transition ${
                          launchExamType === "MID"
                            ? "bg-[#232730] text-[#D4B483] border-[#3F4756] font-bold shadow-2xs"
                            : "bg-[#1A1D24] text-[#9CA3AF] border-[#2E333D]"
                        }`}
                      >
                        <div className="text-[11px]">Mid Exam (MID)</div>
                        <div className="text-[9.5px] opacity-80">Dual 2/Bench (64/Hall)</div>
                      </button>
                      <button
                        type="button"
                        onClick={() => setLaunchExamType("SEM")}
                        className={`p-2 rounded-xl text-left border transition ${
                          launchExamType === "SEM"
                            ? "bg-[#262130] text-[#D8B4FE] border-[#554869] font-bold shadow-2xs"
                            : "bg-[#1A1D24] text-[#9CA3AF] border-[#2E333D]"
                        }`}
                      >
                        <div className="text-[11px]">Semester (SEM)</div>
                        <div className="text-[9.5px] opacity-80">Single 1/Bench (32/Hall)</div>
                      </button>
                    </div>
                  </div>

                  <div className="p-3.5 rounded-2xl bg-[#111318]/80 border border-[#2E333D] space-y-2 flex flex-col justify-between">
                    <div className="flex items-center justify-between">
                      <label className="font-bold text-[#F3F4F6] block">
                        4. Faculty Invigilator Duty
                      </label>
                      <span className="text-[10px] font-bold text-[#D4B483] bg-[#232730]/70 px-2 py-0.5 rounded-full">
                        {selectedInvigilatorId ? "Particular Faculty" : "Auto-Distribute"}
                      </span>
                    </div>

                    <div className="space-y-1.5">
                      <select
                        value={selectedInvigilatorId || 0}
                        onChange={(e) => {
                          const val = Number(e.target.value);
                          setSelectedInvigilatorId(val > 0 ? val : null);
                        }}
                        className="w-full p-2 rounded-xl border border-[#2E333D] bg-[#1A1D24] text-xs font-medium text-[#F3F4F6] focus:ring-2 focus:ring-[#D4B483]/20 focus:border-[#D4B483] focus:outline-none"
                      >
                        <option value={0}>⚡ Auto-Assign Non-Conflicting Faculty</option>
                        {invigilators.map((inv) => (
                          <option key={inv.id} value={inv.id}>
                            {inv.name} ({inv.faculty_id} • {inv.department_code || "Faculty"})
                          </option>
                        ))}
                      </select>

                      <div className="text-[10px] text-[#9CA3AF]">
                        {selectedInvigilatorId ? (
                          <span className="text-[#D4B483] font-semibold flex items-center gap-1">
                            <Check className="h-3 w-3" /> Particular invigilator selected for appointed hall.
                          </span>
                        ) : (
                          "Automatically selects non-subject faculty to prevent conflicts of interest."
                        )}
                      </div>
                    </div>
                  </div>
                </div>

                {/* 5. Mobile Notification Guarantee Callout Banner */}
                <div className="p-4 rounded-2xl bg-[#232730] border border-[#3F4756] shadow-2xs space-y-2">
                  <div className="flex items-center gap-2 font-bold text-[#F3F4F6] text-xs">
                    <Smartphone className="h-4 w-4 text-[#D4B483] shrink-0" />
                    <span>Instant Mobile Notification Dispatch (Students &amp; Invigilators)</span>
                    <span className="px-2 py-0.5 rounded-full text-[9px] bg-[#232730] text-[#D4B483] border border-[#3F4756] uppercase font-black ml-auto">
                      Dual Push
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] text-[#D4B483] leading-relaxed">
                    <div className="p-2 rounded-xl bg-[#1A1D24] border border-[#3F4756]/60">
                      <strong>👨‍🎓 Respective Students:</strong> Receive instant push notification &amp; vibration with their exact <strong>Room Number</strong>, <strong>Bench Number</strong>, and <strong>Seat 01 / Seat 02</strong>.
                    </div>
                    <div className="p-2 rounded-xl bg-[#1A1D24] border border-[#3F4756]/60">
                      <strong>👨‍🏫 Hall Invigilator:</strong> Receives instant duty alert with appointed <strong>Room Number</strong>, <strong>Block</strong>, and direct link to their digital attendance roster.
                    </div>
                  </div>
                </div>

                {/* Modal Action Buttons */}
                <div className="pt-2 flex items-center justify-end gap-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      setLaunchModalExam(null);
                      setLaunchSuccess(null);
                    }}
                    className="apple-btn-secondary px-4 py-2.5 text-xs font-semibold"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={isLaunching || selectedBranches.length === 0 || selectedRoomIds.length === 0}
                    onClick={handleConfirmLaunch}
                    className="apple-btn-primary px-6 py-2.5 text-xs font-bold shadow-sm flex items-center gap-2 disabled:opacity-50"
                  >
                    {isLaunching ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" />
                        <span>Allocating &amp; Notifying Mobiles...</span>
                      </>
                    ) : (
                      <>
                        <Rocket className="h-4 w-4" />
                        <span>Launch Exam &amp; Notify Student Mobiles</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
      {/* Multi-Format Import Modal (CSV, JSON, Excel) */}
      <BulkImportModal
        isOpen={isImportModalOpen}
        onClose={() => setIsImportModalOpen(false)}
        title="Bulk Import Examinations"
        entityLabel="examinations"
        columnsText="subject_code, subject_name, exam_date, session, start_time, end_time, exam_type, exam_subdivision, semester, academic_year, department, status"
        requiredHint="Required: subject_code (or course_code) and subject_name (or course_name). Matching active students are auto-enrolled by semester & branch."
        onUpload={(file) => api.exams.importFile(file)}
        onDownloadTemplate={async (format) => {
          const blob = await api.exams.downloadImportTemplate(format);
          triggerBlobDownload(blob, `exams_sample_template.${format}`);
        }}
        onImportSuccess={loadExams}
      />
    </div>
  );
}
