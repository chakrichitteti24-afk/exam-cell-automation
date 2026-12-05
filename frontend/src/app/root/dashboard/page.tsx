"use client";

import React, { useState, useEffect, useMemo } from "react";
import Link from "next/link";
import {
  Users,
  DoorOpen,
  Calendar,
  UserCheck,
  Grid3X3,
  ArrowRight,
  ShieldCheck,
  Sparkles,
  CheckCircle2,
  Clock,
  Building2,
  UploadCloud,
  RotateCcw,
  Layers,
  Activity,
  ChevronRight,
  Rocket,
  X,
  Trash2,
  Loader2,
  Plus,
  Printer,
  Bot,
  AlertTriangle,
} from "lucide-react";
import { BentoGrid, BentoCard } from "@/components/ui/bento-grid";
import { SkeletonCard } from "@/components/ui/Skeleton";
import { useToast } from "@/components/ui/ToastProvider";
import {
  api,
  ApiRoom,
  ApiInvigilator,
  ApiExam,
  ApiAllocationSummary,
  ApiExamLaunchResponse,
} from "@/lib/api";
import { useAuth } from "@/context/AuthContext";

export default function RootDashboardPage() {
  const { isAuthenticated, isLoading: authLoading } = useAuth();
  const { toast } = useToast();
  const [totalStudentsCount, setTotalStudentsCount] = useState<number>(0);
  const [rooms, setRooms] = useState<ApiRoom[]>([]);
  const [invigilators, setInvigilators] = useState<ApiInvigilator[]>([]);
  const [exams, setExams] = useState<ApiExam[]>([]);
  const [summary, setSummary] = useState<ApiAllocationSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [isAllocating, setIsAllocating] = useState(false);
  const [isLaunching, setIsLaunching] = useState(false);
  const [launchResult, setLaunchResult] = useState<ApiExamLaunchResponse | null>(null);
  const [showLaunchModal, setShowLaunchModal] = useState(false);
  const [allocationMode, setAllocationMode] = useState<"MULTI_EXAM" | "COMMON_EXAM">("MULTI_EXAM");
  const [isResetConfirmOpen, setIsResetConfirmOpen] = useState(false);

  // ── Inline delete state ───────────────────────────────────────────────────
  const [deleteRoomConfirm, setDeleteRoomConfirm] = useState<ApiRoom | null>(null);
  const [deleteInvigConfirm, setDeleteInvigConfirm] = useState<ApiInvigilator | null>(null);
  const [deleteExamConfirm, setDeleteExamConfirm] = useState<ApiExam | null>(null);
  const [deletingId, setDeletingId] = useState<number | null>(null);

  useEffect(() => {
    if (authLoading || !isAuthenticated) return;
    async function loadData() {
      try {
        const [sysRes, rmRes, invRes, exRes, sumRes] = await Promise.all([
          api.system.getStatus().catch(() => null),
          api.rooms.list(),
          api.invigilators.list(),
          api.exams.list(),
          api.allocation.getSummary().catch(() => null),
        ]);
        if (sysRes?.records_summary?.students !== undefined) {
          setTotalStudentsCount(sysRes.records_summary.students);
        }
        setRooms(rmRes);
        setInvigilators(invRes);
        setExams(exRes);
        setSummary(sumRes);
      } catch (err) {
        toast({
          title: "Dashboard Refresh Issue",
          description: err instanceof Error ? err.message : "Could not load latest exam cell telemetry.",
          variant: "error",
        });
      } finally {
        setLoading(false);
      }
    }
    loadData();
    const handleAssistantRefresh = () => {
      loadData();
    };
    window.addEventListener("gkce-assistant-data-updated", handleAssistantRefresh);
    return () => {
      window.removeEventListener("gkce-assistant-data-updated", handleAssistantRefresh);
    };
  }, [authLoading, isAuthenticated, toast]);

  /* ── Derived calculations ── */
  const totalStudents = totalStudentsCount;
  const totalRooms = rooms.length;
  const totalBenches = rooms.reduce((acc, r) => acc + r.total_benches, 0);
  const totalCapacity = rooms.reduce((acc, r) => acc + r.capacity, 0);
  const activeExams = exams.filter((e) => e.status !== "COMPLETED").length;
  const allocatedStudents = summary?.total_students_allocated ?? 0;
  const mixingCompliance = summary?.branch_mixing_compliance_percent ?? 0.0;
  const isAllocated = allocatedStudents > 0;
  const assignedInvigilators = invigilators.filter((i) => i.assigned_room).length;
  const scheduledExams = exams.filter((e) => e.status === "SCHEDULED");

  const examSessions = useMemo(() => {
    const map = new Map<string, ApiExam[]>();
    exams.forEach((ex) => {
      const key = `${ex.exam_date} • ${ex.session || "FN"}`;
      const list = map.get(key) || [];
      list.push(ex);
      map.set(key, list);
    });
    return Array.from(map.entries()).map(([sessionName, sessionExams]) => ({
      sessionName,
      sessionExams,
    }));
  }, [exams]);

  /* ── Handlers ── */
  const handleRunSeatingEngine = async () => {
    if (exams.length === 0 || rooms.length === 0) return;
    setIsAllocating(true);
    try {
      const roomIds = rooms.map((r) => r.id);
      if (allocationMode === "MULTI_EXAM" && scheduledExams.length > 0) {
        await api.allocation.generate({
          exam_ids: scheduledExams.map((e) => e.id),
          room_ids: roomIds,
          strategy: "MULTI_BRANCH_MIXING",
          arrangement_direction: "COLUMN_WISE",
          shuffle_students: true,
        });
      } else {
        await api.allocation.generate({
          exam_id: exams[0].id,
          room_ids: roomIds,
          strategy: "MULTI_BRANCH_MIXING",
          arrangement_direction: "COLUMN_WISE",
          shuffle_students: true,
        });
      }
      const updatedSummary = await api.allocation.getSummary();
      setSummary(updatedSummary);
      toast({
        title: "Seating Allocation Complete",
        description: `Allocated ${updatedSummary.total_students_allocated} candidates across ${updatedSummary.total_rooms_utilized} halls.`,
        variant: "success",
      });
    } catch (err: unknown) {
      toast({
        title: "Seating Engine Error",
        description: err instanceof Error ? err.message : "Unknown error",
        variant: "error",
      });
    } finally {
      setIsAllocating(false);
    }
  };

  const handleLaunchExamSession = async () => {
    if (exams.length === 0 || rooms.length === 0) return;
    setIsLaunching(true);
    try {
      const roomIds = rooms.map((r) => r.id);
      const res = await api.exams.launch({
        strategy: "MULTI_BRANCH_MIXING",
        arrangement_direction: "COLUMN_WISE",
        room_ids: roomIds,
        auto_assign_invigilators: true,
        shuffle_students: true,
      });
      setLaunchResult(res);
      setShowLaunchModal(true);

      const [updatedSummary, updatedExams, updatedInv] = await Promise.all([
        api.allocation.getSummary(),
        api.exams.list(),
        api.invigilators.list(),
      ]);
      setSummary(updatedSummary);
      setExams(updatedExams);
      setInvigilators(updatedInv);
      toast({
        title: "Exam Session Launched",
        description: `${res.total_students_allocated} candidates seated across ${res.rooms_utilized} halls.`,
        variant: "success",
      });
    } catch (err: unknown) {
      toast({
        title: "Exam Launch Failed",
        description: err instanceof Error ? err.message : "Unknown error",
        variant: "error",
      });
    } finally {
      setIsLaunching(false);
    }
  };

  const handleResetAllocations = () => {
    setIsResetConfirmOpen(true);
  };

  const executeResetAllocations = async () => {
    setIsResetConfirmOpen(false);
    setIsAllocating(true);
    try {
      await api.allocation.reset();
      setLaunchResult(null);
      const [updatedSummary, updatedExams, updatedInv] = await Promise.all([
        api.allocation.getSummary(),
        api.exams.list(),
        api.invigilators.list(),
      ]);
      setSummary(updatedSummary);
      setExams(updatedExams);
      setInvigilators(updatedInv);
      toast({
        title: "Allocations Reset",
        description: "All seating assignments have been cleared.",
        variant: "info",
      });
    } catch (err: unknown) {
      toast({
        title: "Reset Failed",
        description: err instanceof Error ? err.message : "Unknown error",
        variant: "error",
      });
    } finally {
      setIsAllocating(false);
    }
  };

  const handleDeleteRoom = async () => {
    if (!deleteRoomConfirm) return;
    setDeletingId(deleteRoomConfirm.id);
    try {
      await api.rooms.delete(deleteRoomConfirm.id);
      setDeleteRoomConfirm(null);
      setRooms((prev) => prev.filter((r) => r.id !== deleteRoomConfirm.id));
    } catch (err: unknown) {
      window.dispatchEvent(
        new CustomEvent("gkce-notification-received", {
          detail: {
            title: "Notice",
            body: `Delete failed: ${
              err instanceof Error ? err.message : "Unknown error"
            }`,
          },
        })
      );
    } finally {
      setDeletingId(null);
    }
  };

  const handleDeleteInvigilator = async () => {
    if (!deleteInvigConfirm) return;
    setDeletingId(deleteInvigConfirm.id);
    try {
      await api.invigilators.delete(deleteInvigConfirm.id);
      setDeleteInvigConfirm(null);
      setInvigilators((prev) =>
        prev.filter((i) => i.id !== deleteInvigConfirm.id)
      );
    } catch (err: unknown) {
      window.dispatchEvent(
        new CustomEvent("gkce-notification-received", {
          detail: {
            title: "Notice",
            body: `Delete failed: ${
              err instanceof Error ? err.message : "Unknown error"
            }`,
          },
        })
      );
    } finally {
      setDeletingId(null);
    }
  };

  const handleDeleteExam = async () => {
    if (!deleteExamConfirm) return;
    setDeletingId(deleteExamConfirm.id);
    try {
      await api.exams.delete(deleteExamConfirm.id);
      setDeleteExamConfirm(null);
      setExams((prev) => prev.filter((e) => e.id !== deleteExamConfirm.id));
    } catch (err: unknown) {
      window.dispatchEvent(
        new CustomEvent("gkce-notification-received", {
          detail: {
            title: "Notice",
            body: `Delete failed: ${
              err instanceof Error ? err.message : "Unknown error"
            }`,
          },
        })
      );
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* ── Top Header Bar ── */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-[#2E333D] pb-5">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-xl sm:text-2xl font-black tracking-tight text-[#F3F4F6]">
              Exam Cell Control Center
            </h1>
            <span className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-[#232730] text-[#D4B483] border border-[#3F4756] whitespace-nowrap shrink-0">
              GKCE • AY 2026-27
            </span>
          </div>
          <p className="text-xs text-[#9CA3AF] mt-1">
            Autonomous seating allocation engine, real-time hall telemetry &amp; candidate desk assignment.
          </p>
        </div>

        {/* Global Executive Actions */}
        <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center sm:justify-end gap-2.5 w-full sm:w-auto shrink-0">
          <button
            type="button"
            onClick={() => window.dispatchEvent(new CustomEvent("gkce-open-assistant"))}
            className="apple-btn-secondary min-h-[44px] md:min-h-0 md:h-9 w-full sm:w-auto flex items-center justify-center gap-1.5 px-3.5 rounded-2xl md:rounded-xl text-xs font-semibold border border-[#3F4756] text-[#D4B483] hover:border-[#D4B483]/60 whitespace-nowrap"
          >
            <Bot className="h-3.5 w-3.5 text-[#D4B483] shrink-0" />
            <span>AI Assistant</span>
          </button>

          <Link
            href="/root/exams?upload=1"
            className="apple-btn-secondary min-h-[44px] md:min-h-0 md:h-9 w-full sm:w-auto flex items-center justify-center gap-1.5 px-3.5 rounded-2xl md:rounded-xl text-xs font-semibold border border-[#3B5E52] text-[#86EFAC] hover:border-[#86EFAC]/70 whitespace-nowrap"
          >
            <UploadCloud className="h-3.5 w-3.5 text-[#86EFAC] shrink-0" />
            <span>Upload Exam &amp; Auto-Allocate</span>
          </Link>

          <Link
            href="/root/reports"
            className="apple-btn-secondary min-h-[44px] md:min-h-0 md:h-9 w-full sm:w-auto flex items-center justify-center gap-1.5 px-3.5 rounded-2xl md:rounded-xl text-xs font-semibold whitespace-nowrap"
          >
            <Printer className="h-3.5 w-3.5 text-[#9CA3AF] shrink-0" />
            <span>Reports &amp; Print</span>
          </Link>

          <Link
            href="/root/allocation"
            className="apple-btn-primary min-h-[44px] md:min-h-0 md:h-9 w-full sm:w-auto flex items-center justify-center gap-1.5 px-4 rounded-2xl md:rounded-xl text-xs font-bold whitespace-nowrap"
          >
            <Grid3X3 className="h-3.5 w-3.5 shrink-0" />
            <span>Seating Studio →</span>
          </Link>
        </div>
      </div>

      {/* ── 4-Step Exam-Day Readiness Bar ── */}
      {(() => {
        const roomsUtilized = summary?.total_rooms_utilized ?? 0;
        const capacityOverflow = totalStudents > 0 && totalCapacity < totalStudents;
        const unassignedHalls = Math.max(0, (roomsUtilized > 0 ? roomsUtilized : totalRooms) - assignedInvigilators);
        const steps = [
          {
            num: 1,
            label: "Exams Scheduled",
            href: "/root/exams",
            ready: exams.length > 0,
            warn: false,
            status: exams.length > 0 ? `${exams.length} Exams (${activeExams} active)` : "No exams yet",
          },
          {
            num: 2,
            label: "Rooms & Capacity",
            href: "/root/rooms",
            ready: totalRooms > 0 && !capacityOverflow,
            warn: capacityOverflow,
            status: capacityOverflow
              ? `${totalCapacity} seats < ${totalStudents} students`
              : `${totalRooms} Halls (${totalCapacity} seats)`,
          },
          {
            num: 3,
            label: "Seating Allocated",
            href: "/root/allocation",
            ready: isAllocated,
            warn: !isAllocated && exams.length > 0,
            status: isAllocated ? `${allocatedStudents} Seated (${roomsUtilized} halls)` : "Pending run",
          },
          {
            num: 4,
            label: "Invigilators Assigned",
            href: "/root/invigilators",
            ready: assignedInvigilators > 0 && unassignedHalls === 0,
            warn: unassignedHalls > 0,
            status:
              unassignedHalls > 0
                ? `${assignedInvigilators} assigned · ${unassignedHalls} unassigned`
                : `${assignedInvigilators} Faculty on duty`,
          },
        ];

        return (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {steps.map((step) => (
              <Link
                key={step.num}
                href={step.href}
                className={`h-full p-3.5 rounded-2xl border transition flex items-center justify-between gap-2.5 min-w-0 ${
                  step.ready
                    ? "bg-[#1C2D27]/40 border-[#3B5E52] hover:border-[#86EFAC]/60"
                    : step.warn
                    ? "bg-[#2E261B]/45 border-[#6B5335] hover:border-[#FCD34D]/60"
                    : "bg-[#1A1D24] border-[#2E333D] hover:border-[#3F4756]"
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <span
                    className={`h-6 w-6 rounded-full text-[11px] font-bold font-mono flex items-center justify-center shrink-0 ${
                      step.ready
                        ? "bg-[#1C2D27] text-[#86EFAC] border border-[#3B5E52]"
                        : step.warn
                        ? "bg-[#2E261B] text-[#FCD34D] border border-[#6B5335]"
                        : "bg-[#232730] text-[#9CA3AF] border border-[#3F4756]"
                    }`}
                  >
                    {step.ready ? <CheckCircle2 className="h-3.5 w-3.5" /> : step.warn ? <AlertTriangle className="h-3.5 w-3.5" /> : step.num}
                  </span>
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-[#F3F4F6] truncate">{step.num}. {step.label}</div>
                    <div className={`text-[10.5px] truncate mt-0.5 font-medium ${step.ready ? "text-[#86EFAC]" : step.warn ? "text-[#FCD34D]" : "text-[#9CA3AF]"}`}>
                      {step.status}
                    </div>
                  </div>
                </div>
                <ChevronRight className="h-3.5 w-3.5 text-[#6B7280] shrink-0" />
              </Link>
            ))}
          </div>
        );
      })()}

      {/* ── Contextual Hero Status Banner ── */}
      <div
        className={`relative overflow-hidden p-5 rounded-2xl border transition-all ${
          isAllocated
            ? "bg-gradient-to-r from-[#14231E] via-[#1A1D24] to-[#14231E] border-[#3B5E52] shadow-sm shadow-emerald-950/30"
            : "bg-gradient-to-r from-[#241F1A] via-[#1A1D24] to-[#241F1A] border-[#6B5335] shadow-sm shadow-amber-950/20"
        }`}
      >
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-start gap-3.5 min-w-0">
            <div
              className={`p-2.5 rounded-xl border shrink-0 mt-0.5 ${
                isAllocated
                  ? "bg-[#1C2D27] text-[#86EFAC] border-[#3B5E52]"
                  : "bg-[#2E261B] text-[#FCD34D] border-[#6B5335]"
              }`}
            >
              {isAllocated ? (
                <CheckCircle2 className="h-5 w-5" />
              ) : (
                <Sparkles className="h-5 w-5" />
              )}
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-bold text-[#F3F4F6]">
                  {isAllocated
                    ? "Seating Allocation Active & Ready"
                    : "Exam Session Configured • Seating Allotment Pending"}
                </h2>
                <span
                  className={`text-[10px] font-bold px-2 py-0.5 rounded-full border whitespace-nowrap shrink-0 ${
                    isAllocated
                      ? "bg-[#1C2D27] text-[#86EFAC] border-[#3B5E52]"
                      : "bg-[#2E261B] text-[#FCD34D] border-[#6B5335]"
                  }`}
                >
                  {isAllocated ? "● LIVE" : "STANDBY"}
                </span>
              </div>
              <p className="text-xs text-[#9CA3AF] mt-1">
                {isAllocated
                  ? `${allocatedStudents} candidates assigned across ${
                      summary?.total_rooms_utilized ?? 0
                    } halls • ${mixingCompliance}% cross-branch mixing • 0 collisions guaranteed`
                  : `${totalStudents} registered students ready across ${totalRooms} halls (${totalCapacity} seats capacity)`}
              </p>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-2.5 w-full md:w-auto shrink-0">
            {isAllocated ? (
              <>
                <Link
                  href="/root/allocation"
                  className="min-h-[44px] md:min-h-0 md:h-9 w-full sm:w-auto px-3.5 rounded-2xl md:rounded-xl bg-[#232730] hover:bg-[#2A2F3A] text-[#F3F4F6] text-xs font-semibold border border-[#3F4756] transition flex items-center justify-center gap-1.5 whitespace-nowrap"
                >
                  <Grid3X3 className="h-3.5 w-3.5 text-[#D4B483] shrink-0" />
                  <span>View 2D Grid</span>
                </Link>

                <button
                  onClick={handleLaunchExamSession}
                  disabled={isAllocating || isLaunching}
                  className="min-h-[44px] md:min-h-0 md:h-9 w-full sm:w-auto px-4 rounded-2xl md:rounded-xl bg-[#1C2D27] hover:bg-[#243831] text-[#86EFAC] border border-[#3B5E52] text-xs font-bold transition flex items-center justify-center gap-1.5 whitespace-nowrap disabled:opacity-50"
                >
                  <Rocket className={`h-3.5 w-3.5 shrink-0 ${isLaunching ? "animate-bounce" : ""}`} />
                  <span>{isLaunching ? "Deploying..." : "Deploy Roster"}</span>
                </button>
              </>
            ) : (
              <button
                onClick={handleRunSeatingEngine}
                disabled={isAllocating || exams.length === 0 || rooms.length === 0}
                className="apple-btn-primary min-h-[44px] md:min-h-0 md:h-9 w-full sm:w-auto px-4 rounded-2xl md:rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 whitespace-nowrap shadow-sm shadow-blue-700/20 disabled:opacity-50"
              >
                <Sparkles className={`h-3.5 w-3.5 shrink-0 ${isAllocating ? "animate-spin" : ""}`} />
                <span>{isAllocating ? "Generating Seats..." : "Generate Seating Allocation"}</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* ── 4 Streamlined KPI Cards ── */}
      {loading ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <SkeletonCard />
          <SkeletonCard />
          <SkeletonCard />
          <SkeletonCard />
        </div>
      ) : (
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* Candidates Card */}
        <div className="p-4 rounded-2xl bg-[#1A1D24] border border-[#2E333D] hover:border-[#3F4756] transition flex flex-col justify-between min-w-0 h-full">
          <div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-[#9CA3AF] uppercase tracking-wider">
                Candidates
              </span>
              <div className="p-2 rounded-xl bg-[#232730] text-[#D4B483] border border-[#3F4756]/60 shrink-0">
                <Users className="h-4 w-4" />
              </div>
            </div>
            <div className="text-3xl font-black font-mono text-[#F3F4F6] mt-2">
              {loading ? "..." : totalStudents}
            </div>
            <p className="text-xs text-[#9CA3AF] mt-1">
              {totalStudents === 0 ? "No candidates in database" : "Enrolled across departments"}
            </p>
          </div>
          <div className="pt-2 md:pt-3 mt-3 border-t border-[#2E333D]/60">
            <Link
              href="/root/students"
              className="min-h-[44px] md:min-h-0 text-xs font-semibold text-[#D4B483] hover:text-[#E5C79E] transition flex items-center justify-between group"
            >
              <span>Manage Candidates</span>
              <ChevronRight className="h-3.5 w-3.5 shrink-0 transition-transform group-hover:translate-x-0.5" />
            </Link>
          </div>
        </div>

        {/* Examination Halls Card */}
        <div className="p-4 rounded-2xl bg-[#1A1D24] border border-[#2E333D] hover:border-[#3F4756] transition flex flex-col justify-between min-w-0 h-full">
          <div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-[#9CA3AF] uppercase tracking-wider">
                Exam Halls
              </span>
              <div className="p-2 rounded-xl bg-[#232730] text-[#D4B483] border border-[#3F4756]/60 shrink-0">
                <DoorOpen className="h-4 w-4" />
              </div>
            </div>
            <div className="text-3xl font-black font-mono text-[#F3F4F6] mt-2">
              {loading ? "..." : totalRooms}{" "}
              <span className="text-xs font-normal text-[#6B7280]">Halls</span>
            </div>
            <p className="text-xs text-[#9CA3AF] mt-1">
              {loading ? "..." : `${totalBenches} benches • ${totalCapacity} total seats`}
            </p>
          </div>
          <div className="pt-2 md:pt-3 mt-3 border-t border-[#2E333D]/60">
            <Link
              href="/root/rooms"
              className="min-h-[44px] md:min-h-0 text-xs font-semibold text-[#D4B483] hover:text-[#E5C79E] transition flex items-center justify-between group"
            >
              <span>Configure Halls &amp; Benches</span>
              <ChevronRight className="h-3.5 w-3.5 shrink-0 transition-transform group-hover:translate-x-0.5" />
            </Link>
          </div>
        </div>

        {/* Faculty Invigilators Card */}
        <div className="p-4 rounded-2xl bg-[#1A1D24] border border-[#2E333D] hover:border-[#3F4756] transition flex flex-col justify-between min-w-0 h-full">
          <div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-[#9CA3AF] uppercase tracking-wider">
                Invigilators
              </span>
              <div className="p-2 rounded-xl bg-[#232730] text-[#D4B483] border border-[#3F4756]/60 shrink-0">
                <UserCheck className="h-4 w-4" />
              </div>
            </div>
            <div className="text-3xl font-black font-mono text-[#F3F4F6] mt-2">
              {loading ? "..." : invigilators.length}
            </div>
            <p className="text-xs text-[#9CA3AF] mt-1">
              {invigilators.length === 0
                ? "No faculty supervisors assigned"
                : `${assignedInvigilators} faculty assigned on duty`}
            </p>
          </div>
          <div className="pt-2 md:pt-3 mt-3 border-t border-[#2E333D]/60">
            <Link
              href="/root/invigilators"
              className="min-h-[44px] md:min-h-0 text-xs font-semibold text-[#D4B483] hover:text-[#E5C79E] transition flex items-center justify-between group"
            >
              <span>Manage Faculty Roster</span>
              <ChevronRight className="h-3.5 w-3.5 shrink-0 transition-transform group-hover:translate-x-0.5" />
            </Link>
          </div>
        </div>

        {/* Scheduled Exams Card */}
        <div className="p-4 rounded-2xl bg-[#1A1D24] border border-[#2E333D] hover:border-[#3F4756] transition flex flex-col justify-between min-w-0 h-full">
          <div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-[#9CA3AF] uppercase tracking-wider">
                Scheduled Exams
              </span>
              <div className="p-2 rounded-xl bg-[#232730] text-[#D4B483] border border-[#3F4756]/60 shrink-0">
                <Calendar className="h-4 w-4" />
              </div>
            </div>
            <div className="text-3xl font-black font-mono text-[#F3F4F6] mt-2">
              {loading ? "..." : exams.length}
            </div>
            <p className="text-xs text-[#9CA3AF] mt-1">
              {exams.length === 0
                ? "No examination sessions created"
                : `${examSessions.length} session groups • ${activeExams} active`}
            </p>
          </div>
          <div className="pt-2 md:pt-3 mt-3 border-t border-[#2E333D]/60">
            <Link
              href="/root/exams"
              className="min-h-[44px] md:min-h-0 text-xs font-semibold text-[#D4B483] hover:text-[#E5C79E] transition flex items-center justify-between group"
            >
              <span>View Exam Timetable</span>
              <ChevronRight className="h-3.5 w-3.5 shrink-0 transition-transform group-hover:translate-x-0.5" />
            </Link>
          </div>
        </div>
      </div>
      )}

      {/* ── Main Bento Grid ── */}
      <BentoGrid cols={4}>
        {/* ░░ Spotlight Bento Card: Seating Engine (2 cols × 2 rows) ░░ */}
        <BentoCard
          colSpan={2}
          rowSpan={2}
          title="Autonomous Seating Allocation Engine"
          subtitle="Deterministic multi-branch mixing with zero seat collision"
          icon={<Grid3X3 className="h-5 w-5" />}
          badge={
            isAllocated ? (
              <span className="inline-flex items-center gap-1.5 text-xs font-bold px-3 py-1 rounded-full bg-[#1C2D27] text-[#86EFAC] border border-[#3B5E52] shadow-2xs whitespace-nowrap shrink-0">
                <CheckCircle2 className="h-3.5 w-3.5 text-[#86EFAC] shrink-0" />
                <span>100% Collision-Free</span>
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1 rounded-full bg-[#2E261B] text-[#FCD34D] border border-[#6B5335] shadow-2xs whitespace-nowrap shrink-0">
                <Clock className="h-3.5 w-3.5 text-[#FCD34D] shrink-0" />
                <span>State: Unassigned</span>
              </span>
            )
          }
        >
          <div className="space-y-4 py-1">
            {/* Session Mode Selector with Apple Segmented Control */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 p-2 rounded-2xl bg-[#232730] border border-[#2E333D] text-xs">
              <div className="flex items-center gap-2 text-[#9CA3AF] px-1 shrink-0">
                <Layers className="h-4 w-4 text-[#D4B483] shrink-0" />
                <span className="font-semibold tracking-tight">Target Session:</span>
              </div>
              <div className="apple-segmented-group p-1 rounded-2xl md:rounded-xl w-full sm:w-auto flex">
                <button
                  type="button"
                  onClick={() => setAllocationMode("MULTI_EXAM")}
                  className={`flex-1 sm:flex-initial min-h-[44px] md:min-h-0 px-3 py-2 md:py-1.5 rounded-xl md:rounded-lg text-xs font-semibold transition-all whitespace-nowrap ${
                    allocationMode === "MULTI_EXAM"
                      ? "apple-segmented-item-active"
                      : "apple-segmented-item-inactive"
                  }`}
                >
                  Multi-Exam Session
                </button>
                <button
                  type="button"
                  onClick={() => setAllocationMode("COMMON_EXAM")}
                  className={`flex-1 sm:flex-initial min-h-[44px] md:min-h-0 px-3 py-2 md:py-1.5 rounded-xl md:rounded-lg text-xs font-semibold transition-all whitespace-nowrap ${
                    allocationMode === "COMMON_EXAM"
                      ? "apple-segmented-item-active"
                      : "apple-segmented-item-inactive"
                  }`}
                >
                  Common Exam
                </button>
              </div>
            </div>

            {/* Visual KPI Strip */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="p-3.5 rounded-xl bg-[#111318] border border-[#2E333D] shadow-2xs hover:border-[#3F4756] transition min-w-0 flex flex-col justify-between">
                <span className="text-[10px] uppercase font-bold tracking-wider text-[#6B7280]">
                  Allocated
                </span>
                <div className="text-3xl font-black font-mono text-[#F3F4F6] mt-0.5">
                  {loading ? "..." : allocatedStudents}
                </div>
                <span
                  className={`text-[10px] font-bold ${
                    isAllocated ? "text-[#86EFAC]" : "text-[#FCD34D]"
                  }`}
                >
                  {isAllocated
                    ? `${summary?.total_rooms_utilized ?? 0} Halls Occupied`
                    : "Pending Run"}
                </span>
              </div>

              <div className="p-3.5 rounded-xl bg-[#111318] border border-[#2E333D] shadow-2xs hover:border-[#3F4756] transition min-w-0 flex flex-col justify-between">
                <span className="text-[10px] uppercase font-bold tracking-wider text-[#6B7280]">
                  Branch Mixing
                </span>
                <div className="text-3xl font-black font-mono text-[#F3F4F6] mt-0.5">
                  {loading ? "..." : `${mixingCompliance}%`}
                </div>
                <span className="text-[10px] text-[#D4B483] font-bold">
                  {isAllocated ? "Cross-Branch Benches" : "Optimal Guarantee"}
                </span>
              </div>

              <div className="p-3.5 rounded-xl bg-[#111318] border border-[#2E333D] shadow-2xs hover:border-[#3F4756] transition min-w-0 flex flex-col justify-between">
                <span className="text-[10px] uppercase font-bold tracking-wider text-[#6B7280]">
                  Security Rule
                </span>
                <div className="text-2xl font-black font-mono text-[#F3F4F6] mt-0.5">
                  Distinct QPs
                </div>
                <span className="text-[10px] text-[#86EFAC] font-bold">
                  Neighbour Mixing
                </span>
              </div>
            </div>

            {/* Status Highlights */}
            {isAllocated ? (
              <div className="space-y-2 text-xs bg-[#1C2D27]/40 p-3 rounded-xl border border-[#3B5E52] text-[#86EFAC]">
                <div className="flex items-start gap-2">
                  <CheckCircle2 className="h-4 w-4 text-[#86EFAC] shrink-0 mt-0.5" />
                  <span>
                    <strong>Multi-Department Mixing:</strong> Side-by-side candidates on each bench write different question papers.
                  </span>
                </div>
                <div className="flex items-start gap-2">
                  <CheckCircle2 className="h-4 w-4 text-[#86EFAC] shrink-0 mt-0.5" />
                  <span>
                    <strong>Zero Double-Booking:</strong> Every candidate is assigned an exclusive seat coordinate with zero collisions.
                  </span>
                </div>
              </div>
            ) : (
              <div className="p-3.5 rounded-xl bg-[#111318] border border-[#2E333D] text-xs text-[#9CA3AF] space-y-1">
                <div className="font-bold text-[#F3F4F6] flex items-center gap-1.5">
                  <Clock className="h-3.5 w-3.5 text-[#D4B483]" />
                  Initial State: Seating Allotment Pending
                </div>
                <p className="text-[11px] text-[#9CA3AF] leading-relaxed">
                  Click the <strong>Run Seating Engine</strong> button to generate automated seat matrices with deterministic cross-branch pairing.
                </p>
              </div>
            )}

            {/* Action Buttons */}
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 pt-1">
              <button
                onClick={handleRunSeatingEngine}
                disabled={isAllocating || exams.length === 0}
                className="w-full sm:flex-1 min-h-[44px] md:min-h-0 md:h-10 flex items-center justify-center gap-2 px-4 rounded-2xl md:rounded-xl apple-btn-primary text-xs shadow-sm shadow-blue-700/20 transition whitespace-nowrap"
              >
                <Sparkles className={`h-4 w-4 shrink-0 ${isAllocating ? "animate-spin" : ""}`} />
                <span>
                  {isAllocating
                    ? "Executing Seating Engine..."
                    : isAllocated
                    ? "Re-run Seating Engine"
                    : "Run Seating Engine (Auto-Allot Seats)"}
                </span>
              </button>

              {isAllocated && (
                <>
                  <Link
                    href="/root/allocation"
                    className="w-full sm:w-auto min-h-[44px] md:min-h-0 md:h-10 flex items-center justify-center gap-1.5 px-4 rounded-2xl md:rounded-xl bg-[#232730] hover:bg-[#2A2F3A] text-[#D4B483] border border-[#3F4756] font-bold text-xs transition shadow-xs whitespace-nowrap"
                  >
                    <span>View Matrix</span>
                    <ArrowRight className="h-3.5 w-3.5 text-[#D4B483] shrink-0" />
                  </Link>
                  <button
                    onClick={handleResetAllocations}
                    disabled={isAllocating}
                    title="Reset allocations back to unassigned"
                    className="w-full sm:w-10 min-h-[44px] md:min-h-0 md:h-10 flex items-center justify-center rounded-2xl md:rounded-xl border border-[#3F4756] bg-[#1A1D24] text-[#9CA3AF] hover:text-[#FDA4AF] hover:border-[#7F1D1D] hover:bg-[#2D1A1E] text-xs font-semibold shadow-2xs transition shrink-0"
                  >
                    <RotateCcw className="h-3.5 w-3.5 shrink-0" />
                  </button>
                </>
              )}
            </div>
          </div>
        </BentoCard>

        {/* ░░ Bento Card: Live Hall Capacity Radar (2 cols × 1 row) ░░ */}
        <BentoCard
          colSpan={2}
          rowSpan={1}
          title="Hall Allocation Roster"
          subtitle="Live occupied seats and capacity fill rate per examination room"
          icon={<Building2 className="h-5 w-5" />}
          badge={
            <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-md bg-[#232730] text-[#D4B483] border border-[#3F4756]/60 whitespace-nowrap shrink-0">
              <Activity className="h-3 w-3 text-[#D4B483] shrink-0" /> Live Halls
            </span>
          }
        >
          <div className="space-y-2 py-1">
            {rooms.length === 0 ? (
              <div className="p-4 text-center text-xs text-[#6B7280]">
                No rooms configured.{" "}
                <Link href="/root/rooms" className="text-[#D4B483] font-semibold hover:underline">
                  + Add a Hall
                </Link>
              </div>
            ) : (
              <div className="max-h-64 overflow-y-auto space-y-2 pr-1 no-scrollbar">
                {rooms.map((room) => {
                  const currentOccupancy = summary?.room_occupancy?.[room.id] || 0;
                  const fillPercent =
                    room.capacity > 0
                      ? Math.round((currentOccupancy / room.capacity) * 100)
                      : 0;

                  return (
                    <div
                      key={room.id}
                      className="p-3 rounded-2xl md:rounded-xl border border-[#2E333D]/90 bg-[#111318] flex items-center gap-3"
                    >
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between gap-2 mb-1.5">
                          <span className="font-bold text-xs text-[#F3F4F6] truncate">
                            Room {room.room_number}
                          </span>
                          <span className="text-[10px] px-1.5 rounded font-semibold text-[#9CA3AF] border border-[#2E333D] bg-[#1A1D24] whitespace-nowrap shrink-0">
                            {room.block}
                          </span>
                        </div>
                        <div className="h-1.5 w-full bg-[#232730] rounded-full overflow-hidden">
                          <div
                            className="h-full bg-[#D4B483] rounded-full transition-all duration-300"
                            style={{ width: `${fillPercent}%` }}
                          />
                        </div>
                        <div className="flex items-center justify-between gap-2 text-[11px] mt-1">
                          <span className="font-bold text-[#F3F4F6]">
                            {currentOccupancy} / {room.capacity} seats
                          </span>
                          <span
                            className={
                              currentOccupancy > 0
                                ? "text-[#D4B483] font-bold"
                                : "text-[#6B7280]"
                            }
                          >
                            {fillPercent}%
                          </span>
                        </div>
                      </div>
                      <button
                        onClick={() => setDeleteRoomConfirm(room)}
                        disabled={deletingId === room.id}
                        title={`Delete Room ${room.room_number}`}
                        className="shrink-0 min-h-[44px] min-w-[44px] md:min-h-0 md:min-w-0 md:p-1.5 flex items-center justify-center rounded-xl md:rounded-lg border border-[#7F1D1D] bg-[#2D1A1E] text-[#FDA4AF] hover:bg-[#3D2228] hover:text-[#F87171] transition disabled:opacity-40"
                      >
                        {deletingId === room.id ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Trash2 className="h-3.5 w-3.5" />
                        )}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
            <Link
              href="/root/rooms"
              className="min-h-[44px] md:min-h-0 md:h-9 flex items-center justify-center gap-1.5 w-full px-3 rounded-2xl md:rounded-xl apple-btn-secondary text-xs font-semibold transition mt-2 hover:border-[#D4B483] hover:text-[#D4B483] whitespace-nowrap"
            >
              <Plus className="h-3.5 w-3.5 shrink-0" /> Add Examination Hall
            </Link>
          </div>
        </BentoCard>

        {/* ░░ Bento Card: Anti-Cheating Architecture (2 cols × 1 row) ░░ */}
        <BentoCard
          colSpan={2}
          rowSpan={1}
          title="Anti-Cheating Security Architecture"
          subtitle="Automated cross-department candidate separation & verification"
          icon={<ShieldCheck className="h-5 w-5" />}
          badge={
            <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-[#1C2D27] text-[#86EFAC] border border-[#3B5E52] whitespace-nowrap shrink-0">
              <CheckCircle2 className="h-3 w-3 text-[#86EFAC] shrink-0" /> Active Enforced
            </span>
          }
        >
          <div className="space-y-2 py-1 text-xs">
            <div className="flex items-center justify-between gap-3 p-3 md:p-2.5 rounded-2xl md:rounded-xl bg-[#111318] border border-[#2E333D]">
              <div className="flex items-center gap-2.5 min-w-0">
                <CheckCircle2 className="h-4 w-4 text-[#D4B483] shrink-0" />
                <span className="text-[#9CA3AF] font-medium">
                  Distinct examination question papers per bench neighbour
                </span>
              </div>
              <span className="text-[10px] font-bold text-[#D4B483] bg-[#232730] px-2 py-0.5 rounded border border-[#3F4756]/60 font-mono whitespace-nowrap shrink-0">
                Mixing Rule
              </span>
            </div>

            <div className="flex items-center justify-between gap-3 p-3 md:p-2.5 rounded-2xl md:rounded-xl bg-[#111318] border border-[#2E333D]">
              <div className="flex items-center gap-2.5 min-w-0">
                <CheckCircle2 className="h-4 w-4 text-[#D4B483] shrink-0" />
                <span className="text-[#9CA3AF] font-medium">
                  Invigilator attendance access sandboxed strictly to assigned room
                </span>
              </div>
              <span className="text-[10px] font-bold text-[#D4B483] bg-[#232730] px-2 py-0.5 rounded border border-[#3F4756]/60 font-mono whitespace-nowrap shrink-0">
                RBAC Lock
              </span>
            </div>

            <div className="flex items-center justify-between gap-3 p-3 md:p-2.5 rounded-2xl md:rounded-xl bg-[#111318] border border-[#2E333D]">
              <div className="flex items-center gap-2.5 min-w-0">
                <CheckCircle2 className="h-4 w-4 text-[#D4B483] shrink-0" />
                <span className="text-[#9CA3AF] font-medium">
                  Candidate desk slips isolated — students view only their own assigned seat
                </span>
              </div>
              <span className="text-[10px] font-bold text-[#D4B483] bg-[#232730] px-2 py-0.5 rounded border border-[#3F4756]/60 font-mono whitespace-nowrap shrink-0">
                Zero Leakage
              </span>
            </div>
          </div>
        </BentoCard>
      </BentoGrid>

      {/* ── Exam Launch Confirmation / Duty Roster Modal ── */}
      {showLaunchModal && launchResult && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-md p-4 animate-in fade-in duration-200">
          <div className="apple-glass-modal squircle-2xl border border-[#2E333D] max-w-2xl w-full shadow-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-150 max-h-[90vh] flex flex-col">
            {/* Modal Header */}
            <div className="flex items-start justify-between gap-3 p-5 border-b border-[#2E333D] bg-[#1A1D24]/50 backdrop-blur-md shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="h-9 w-9 rounded-xl bg-[#1C2D27] text-[#86EFAC] flex items-center justify-center border border-emerald-500/20 shrink-0">
                  <Rocket className="h-5 w-5" />
                </div>
                <div className="min-w-0">
                  <h3 className="font-bold text-[#F3F4F6] text-base">
                    Examination Session Launched
                  </h3>
                  <p className="text-xs text-[#9CA3AF]">
                    Seating grid activated &amp; invigilator duty roster deployed
                  </p>
                </div>
              </div>
              <button
                onClick={() => setShowLaunchModal(false)}
                className="min-h-[44px] min-w-[44px] md:min-h-0 md:min-w-0 md:p-1.5 flex items-center justify-center rounded-xl text-[#6B7280] hover:text-[#9CA3AF] hover:bg-[#232730]/80 transition shrink-0"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* Scrollable Body */}
            <div className="flex-1 overflow-y-auto min-h-0">
              {/* Metrics Ribbon */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-5 bg-[#1A1D24] backdrop-blur-xl border-b border-[#2E333D] text-center">
                <div className="p-3 rounded-2xl bg-[#1A1D24] border border-[#2E333D] shadow-2xs min-w-0">
                  <div className="text-2xl font-black text-[#F3F4F6] font-mono">
                    {launchResult.total_students_allocated}
                  </div>
                  <div className="text-[11px] font-semibold text-[#9CA3AF]">
                    Candidates Seated
                  </div>
                </div>
                <div className="p-3 rounded-2xl bg-[#1A1D24] border border-[#2E333D] shadow-2xs min-w-0">
                  <div className="text-2xl font-black text-[#D4B483] font-mono">
                    {launchResult.rooms_utilized}
                  </div>
                  <div className="text-[11px] font-semibold text-[#9CA3AF]">
                    Halls Utilized
                  </div>
                </div>
                <div className="p-3 rounded-2xl bg-[#1C2D27] border border-[#3B5E52] shadow-2xs min-w-0">
                  <div className="text-2xl font-black text-[#86EFAC] font-mono">
                    {launchResult.branch_mixing_compliance_percent}%
                  </div>
                  <div className="text-[11px] font-semibold text-[#86EFAC]">
                    Mixing Compliance
                  </div>
                </div>
              </div>

              {/* Duty Roster List */}
              <div className="p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-bold text-[#F3F4F6] uppercase tracking-wider text-[11px]">
                    Active Hall Duty Roster
                  </span>
                  <span className="text-[#86EFAC] font-semibold text-[11px] bg-[#1C2D27] px-2.5 py-0.5 rounded-full border border-emerald-500/20 whitespace-nowrap shrink-0">
                    ✓ Non-Subject Faculty Assigned
                  </span>
                </div>

                {launchResult.duty_roster && launchResult.duty_roster.length > 0 ? (
                  <div className="divide-y divide-[#2E333D] border border-[#2E333D] rounded-2xl overflow-hidden shadow-2xs">
                    {launchResult.duty_roster.map((item, idx) => (
                      <div
                        key={idx}
                        className="p-3.5 bg-[#1A1D24] backdrop-blur-xl flex flex-col sm:flex-row sm:items-center justify-between gap-2 sm:gap-3 text-xs hover:bg-[#111318]/80 transition"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="h-8.5 w-8.5 rounded-xl bg-[#232730] text-[#D4B483] font-mono font-bold flex items-center justify-center text-xs shrink-0 border border-[#3F4756]/60 shadow-2xs">
                            {item.room_number}
                          </div>
                          <div className="min-w-0">
                            <div className="font-bold text-[#F3F4F6] truncate">
                              {item.invigilator_name}
                            </div>
                            <div className="text-[11px] text-[#9CA3AF] truncate">
                              {item.faculty_id} • Dept of {item.department_code}
                            </div>
                          </div>
                        </div>

                        <div className="sm:text-right shrink-0 pl-11 sm:pl-0">
                          <div className="font-mono font-bold text-[#F3F4F6]">
                            Room {item.room_number} ({item.block})
                          </div>
                          <div className="text-[11px] text-[#9CA3AF] font-medium">
                            {item.total_candidates} candidates assigned
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-[#9CA3AF] italic">
                    No invigilators assigned yet.
                  </p>
                )}

                {/* Exclusion policy note */}
                <div className="p-3.5 rounded-2xl bg-[#232730] border border-[#3F4756] text-[11px] text-[#F3F4F6] flex items-start gap-2.5 shadow-2xs">
                  <ShieldCheck className="h-4 w-4 text-[#D4B483] shrink-0 mt-0.5" />
                  <span>
                    <strong>Academic Conflict Prevention:</strong> Faculty members who teach the examination subject are strictly excluded from invigilating that room, serving only as fallback alternatives.
                  </span>
                </div>
              </div>
            </div>

            {/* Modal Actions */}
            <div className="p-4 bg-[#1A1D24]/60 backdrop-blur-md border-t border-[#2E333D] flex flex-wrap items-center justify-between gap-3 shrink-0">
              <Link
                href="/root/invigilators"
                className="text-xs font-semibold text-[#D4B483] hover:text-[#E5C79E] transition whitespace-nowrap"
              >
                View Full Invigilator Roster →
              </Link>
              <button
                onClick={() => setShowLaunchModal(false)}
                className="apple-btn-primary min-h-[44px] md:min-h-0 md:h-9 px-5 rounded-2xl text-xs font-bold whitespace-nowrap"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Delete Room Confirm Modal ── */}
      {deleteRoomConfirm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-md p-4 animate-in fade-in duration-200">
          <div className="apple-glass-modal squircle-2xl border border-[#2E333D] max-w-sm w-full p-6 shadow-2xl space-y-4">
            <div className="flex items-start gap-3">
              <div className="h-10 w-10 rounded-2xl bg-[#2D1A1E] text-[#FDA4AF] flex items-center justify-center shrink-0 border border-[#7F1D1D]">
                <Trash2 className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <h3 className="font-bold text-[#F3F4F6] text-sm">Delete Hall?</h3>
                <p className="text-xs text-[#9CA3AF] mt-0.5">
                  Permanently delete <strong>Room {deleteRoomConfirm.room_number}</strong> ({deleteRoomConfirm.block}) and all its benches &amp; allocations.
                </p>
              </div>
            </div>
            <div className="flex gap-2.5 pt-2">
              <button
                onClick={() => setDeleteRoomConfirm(null)}
                className="apple-btn-secondary min-h-[44px] md:min-h-0 md:h-9 flex-1 px-4 rounded-2xl text-xs font-semibold text-[#9CA3AF] hover:bg-[#232730] transition whitespace-nowrap"
              >
                Cancel
              </button>
              <button
                onClick={handleDeleteRoom}
                disabled={deletingId !== null}
                className="apple-btn-destructive min-h-[44px] md:min-h-0 md:h-9 flex-1 px-4 rounded-2xl text-xs font-bold transition disabled:opacity-60 flex items-center justify-center gap-1.5 whitespace-nowrap"
              >
                {deletingId !== null ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
                ) : (
                  <Trash2 className="h-3.5 w-3.5 shrink-0" />
                )}
                <span>Delete</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Delete Invigilator Confirm Modal ── */}
      {deleteInvigConfirm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-md p-4 animate-in fade-in duration-200">
          <div className="apple-glass-modal squircle-2xl border border-[#2E333D] max-w-sm w-full p-6 shadow-2xl space-y-4">
            <div className="flex items-start gap-3">
              <div className="h-10 w-10 rounded-2xl bg-[#2D1A1E] text-[#FDA4AF] flex items-center justify-center shrink-0 border border-[#7F1D1D]">
                <Trash2 className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <h3 className="font-bold text-[#F3F4F6] text-sm">Delete Invigilator?</h3>
                <p className="text-xs text-[#9CA3AF] mt-0.5">
                  Permanently delete <strong>{deleteInvigConfirm.name}</strong> ({deleteInvigConfirm.faculty_id}) and their duty assignments.
                </p>
              </div>
            </div>
            <div className="flex gap-2.5 pt-2">
              <button
                onClick={() => setDeleteInvigConfirm(null)}
                className="apple-btn-secondary min-h-[44px] md:min-h-0 md:h-9 flex-1 px-4 rounded-2xl text-xs font-semibold text-[#9CA3AF] hover:bg-[#232730] transition whitespace-nowrap"
              >
                Cancel
              </button>
              <button
                onClick={handleDeleteInvigilator}
                disabled={deletingId !== null}
                className="apple-btn-destructive min-h-[44px] md:min-h-0 md:h-9 flex-1 px-4 rounded-2xl text-xs font-bold transition disabled:opacity-60 flex items-center justify-center gap-1.5 whitespace-nowrap"
              >
                {deletingId !== null ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
                ) : (
                  <Trash2 className="h-3.5 w-3.5 shrink-0" />
                )}
                <span>Delete</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Delete Exam Confirm Modal ── */}
      {deleteExamConfirm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-md p-4 animate-in fade-in duration-200">
          <div className="apple-glass-modal squircle-2xl border border-[#2E333D] max-w-sm w-full p-6 shadow-2xl space-y-4">
            <div className="flex items-start gap-3">
              <div className="h-10 w-10 rounded-2xl bg-[#2D1A1E] text-[#FDA4AF] flex items-center justify-center shrink-0 border border-[#7F1D1D]">
                <Trash2 className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <h3 className="font-bold text-[#F3F4F6] text-sm">Delete Exam?</h3>
                <p className="text-xs text-[#9CA3AF] mt-0.5">
                  Permanently delete <strong>{deleteExamConfirm.subject_code}</strong> — {deleteExamConfirm.subject_name} and all its allocations.
                </p>
              </div>
            </div>
            <div className="flex gap-2.5 pt-2">
              <button
                onClick={() => setDeleteExamConfirm(null)}
                className="apple-btn-secondary min-h-[44px] md:min-h-0 md:h-9 flex-1 px-4 rounded-2xl text-xs font-semibold text-[#9CA3AF] hover:bg-[#232730] transition whitespace-nowrap"
              >
                Cancel
              </button>
              <button
                onClick={handleDeleteExam}
                disabled={deletingId !== null}
                className="apple-btn-destructive min-h-[44px] md:min-h-0 md:h-9 flex-1 px-4 rounded-2xl text-xs font-bold transition disabled:opacity-60 flex items-center justify-center gap-1.5 whitespace-nowrap"
              >
                {deletingId !== null ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
                ) : (
                  <Trash2 className="h-3.5 w-3.5 shrink-0" />
                )}
                <span>Delete</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Dashboard Allocation Reset Confirmation Modal ── */}
      {isResetConfirmOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-xs animate-fade-in">
          <div className="w-full max-w-md bg-[#1A1D24] border border-[#2E333D] rounded-2xl p-6 shadow-2xl space-y-4 animate-scale-in">
            <div className="flex items-start gap-3 text-[#FDA4AF]">
              <div className="p-2.5 rounded-xl bg-[#2D1A1E] border border-[#7F1D1D] shrink-0">
                <RotateCcw className="h-5 w-5 text-[#FDA4AF]" />
              </div>
              <div className="min-w-0">
                <h3 className="font-bold text-sm text-[#F3F4F6]">Confirm Seating Reset</h3>
                <p className="text-xs text-[#9CA3AF]">
                  Returns all hall allocations to unassigned.
                </p>
              </div>
            </div>

            <p className="text-xs text-[#9CA3AF]">
              Are you sure you want to reset all seating allocations back to unallocated state?
            </p>

            <div className="pt-2 flex justify-end gap-2 text-xs">
              <button
                type="button"
                onClick={() => setIsResetConfirmOpen(false)}
                className="apple-btn-secondary min-h-[44px] md:min-h-0 md:h-9 px-4 font-medium whitespace-nowrap"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={executeResetAllocations}
                className="min-h-[44px] md:min-h-0 md:h-9 px-4 rounded-2xl md:rounded-xl bg-[#2D1A1E] text-[#FDA4AF] border border-[#7F1D1D] hover:bg-[#3D2228] hover:text-[#F87171] font-semibold shadow-xs flex items-center gap-1.5 whitespace-nowrap transition"
              >
                <RotateCcw className="h-3.5 w-3.5 shrink-0" />
                <span>Confirm Reset</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
