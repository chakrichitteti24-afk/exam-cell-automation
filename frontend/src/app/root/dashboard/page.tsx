"use client";

import React, { useState, useEffect, useMemo } from "react";
import Link from "next/link";
import {
  Users,
  DoorOpen,
  Calendar,
  UserCheck,
  Grid3X3,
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
  Bot,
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
            <span>Upload &amp; Auto-Allocate</span>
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
                    : "Seating Allotment Pending"}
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
                    } halls • ${mixingCompliance}% cross-branch mixing • 0 collisions`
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

      {/* ── Unified 4-Card Overview & Readiness Row ── */}
      {loading ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <SkeletonCard />
          <SkeletonCard />
          <SkeletonCard />
          <SkeletonCard />
        </div>
      ) : (
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {[
          {
            label: "Candidates",
            value: totalStudents,
            sub: totalStudents === 0 ? "No candidates yet" : "Enrolled across departments",
            href: "/root/students",
            cta: "Manage Candidates",
            icon: <Users className="h-4 w-4 text-[#D4B483]" />,
            warn: false,
          },
          {
            label: "Exam Halls",
            value: totalRooms,
            sub:
              totalStudents > 0 && totalCapacity < totalStudents
                ? `${totalCapacity} seats (< ${totalStudents} students)`
                : `${totalBenches} benches • ${totalCapacity} seats`,
            href: "/root/rooms",
            cta: "Manage Halls",
            icon: <DoorOpen className="h-4 w-4 text-[#D4B483]" />,
            warn: totalStudents > 0 && totalCapacity < totalStudents,
          },
          {
            label: "Invigilators",
            value: invigilators.length,
            sub:
              invigilators.length === 0
                ? "No faculty registered"
                : `${assignedInvigilators} assigned on duty`,
            href: "/root/invigilators",
            cta: "Manage Faculty",
            icon: <UserCheck className="h-4 w-4 text-[#D4B483]" />,
            warn: false,
          },
          {
            label: "Scheduled Exams",
            value: exams.length,
            sub:
              exams.length === 0
                ? "No exams scheduled"
                : `${examSessions.length} sessions • ${activeExams} active`,
            href: "/root/exams",
            cta: "View Timetable",
            icon: <Calendar className="h-4 w-4 text-[#D4B483]" />,
            warn: false,
          },
        ].map((card) => (
          <Link
            key={card.label}
            href={card.href}
            className="p-4 rounded-2xl bg-[#1A1D24] border border-[#2E333D] hover:border-[#D4B483]/50 transition flex flex-col justify-between min-w-0 h-full group"
          >
            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-[#9CA3AF] uppercase tracking-wider">
                  {card.label}
                </span>
                {card.icon}
              </div>
              <div className="text-3xl font-black font-mono text-[#F3F4F6] mt-2">
                {card.value}
              </div>
              <p className={`text-xs mt-1 ${card.warn ? "text-[#FCD34D] font-semibold" : "text-[#9CA3AF]"}`}>
                {card.sub}
              </p>
            </div>
            <div className="pt-2.5 mt-3 border-t border-[#2E333D]/60 text-xs font-semibold text-[#D4B483] flex items-center justify-between">
              <span>{card.cta}</span>
              <ChevronRight className="h-3.5 w-3.5 shrink-0 transition-transform group-hover:translate-x-0.5" />
            </div>
          </Link>
        ))}
      </div>
      )}

      {/* ── Main Bento Grid (2 Balanced Cards) ── */}
      <BentoGrid cols={4}>
        {/* ░░ Seating Engine (2 cols × 2 rows) ░░ */}
        <BentoCard
          colSpan={2}
          rowSpan={2}
          title="Seating Allocation Engine"
          subtitle="Cross-branch mixing with zero seat collisions"
          icon={<Grid3X3 className="h-5 w-5" />}
          badge={
            isAllocated ? (
              <span className="inline-flex items-center gap-1.5 text-xs font-bold px-3 py-1 rounded-full bg-[#1C2D27] text-[#86EFAC] border border-[#3B5E52] whitespace-nowrap shrink-0">
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                <span>Collision-Free</span>
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1 rounded-full bg-[#2E261B] text-[#FCD34D] border border-[#6B5335] whitespace-nowrap shrink-0">
                <Clock className="h-3.5 w-3.5 shrink-0" />
                <span>Unassigned</span>
              </span>
            )
          }
        >
          <div className="space-y-4 py-1 flex flex-col justify-between h-full">
            <div className="space-y-4">
              {/* Session Mode Selector */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 text-[#9CA3AF] shrink-0">
                  <Layers className="h-4 w-4 text-[#D4B483] shrink-0" />
                  <span className="font-semibold">Target Session:</span>
                </div>
                <div className="apple-segmented-group p-1 rounded-xl w-full sm:w-auto flex">
                  <button
                    type="button"
                    onClick={() => setAllocationMode("MULTI_EXAM")}
                    className={`flex-1 sm:flex-initial min-h-[40px] md:min-h-0 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all whitespace-nowrap ${
                      allocationMode === "MULTI_EXAM"
                        ? "apple-segmented-item-active"
                        : "apple-segmented-item-inactive"
                    }`}
                  >
                    Multi-Exam
                  </button>
                  <button
                    type="button"
                    onClick={() => setAllocationMode("COMMON_EXAM")}
                    className={`flex-1 sm:flex-initial min-h-[40px] md:min-h-0 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all whitespace-nowrap ${
                      allocationMode === "COMMON_EXAM"
                        ? "apple-segmented-item-active"
                        : "apple-segmented-item-inactive"
                    }`}
                  >
                    Common Exam
                  </button>
                </div>
              </div>

              {/* Clean 3-column inline metrics (no nested boxes) */}
              <div className="grid grid-cols-3 gap-4 py-3 border-y border-[#2E333D]/70">
                <div>
                  <span className="text-[10px] uppercase font-bold tracking-wider text-[#6B7280] block">
                    Allocated
                  </span>
                  <div className="text-2xl font-black font-mono text-[#F3F4F6] mt-0.5">
                    {loading ? "..." : allocatedStudents}
                  </div>
                  <span className={`text-[10px] font-semibold ${isAllocated ? "text-[#86EFAC]" : "text-[#FCD34D]"}`}>
                    {isAllocated ? `${summary?.total_rooms_utilized ?? 0} Halls` : "Pending"}
                  </span>
                </div>

                <div>
                  <span className="text-[10px] uppercase font-bold tracking-wider text-[#6B7280] block">
                    Branch Mixing
                  </span>
                  <div className="text-2xl font-black font-mono text-[#F3F4F6] mt-0.5">
                    {loading ? "..." : `${mixingCompliance}%`}
                  </div>
                  <span className="text-[10px] text-[#D4B483] font-semibold">
                    Cross-Branch
                  </span>
                </div>

                <div>
                  <span className="text-[10px] uppercase font-bold tracking-wider text-[#6B7280] block">
                    Security Rule
                  </span>
                  <div className="text-xl font-black font-mono text-[#F3F4F6] mt-1">
                    Distinct QPs
                  </div>
                  <span className="text-[10px] text-[#86EFAC] font-semibold">
                    Neighbour Mix
                  </span>
                </div>
              </div>
            </div>

            {/* Action Buttons */}
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 pt-1">
              <button
                onClick={handleRunSeatingEngine}
                disabled={isAllocating || exams.length === 0}
                className="w-full sm:flex-1 min-h-[44px] md:min-h-0 md:h-10 flex items-center justify-center gap-2 px-4 rounded-xl apple-btn-primary text-xs transition whitespace-nowrap"
              >
                <Sparkles className={`h-4 w-4 shrink-0 ${isAllocating ? "animate-spin" : ""}`} />
                <span>
                  {isAllocating
                    ? "Running Seating Engine..."
                    : isAllocated
                    ? "Re-run Seating Engine"
                    : "Run Seating Engine"}
                </span>
              </button>

              {isAllocated && (
                <button
                  onClick={handleResetAllocations}
                  disabled={isAllocating}
                  title="Reset allocations back to unassigned"
                  className="w-full sm:w-10 min-h-[44px] md:min-h-0 md:h-10 flex items-center justify-center rounded-xl border border-[#3F4756] bg-[#1A1D24] text-[#9CA3AF] hover:text-[#FDA4AF] hover:border-[#7F1D1D] hover:bg-[#2D1A1E] text-xs font-semibold transition shrink-0"
                >
                  <RotateCcw className="h-3.5 w-3.5 shrink-0" />
                </button>
              )}
            </div>
          </div>
        </BentoCard>

        {/* ░░ Live Hall Capacity Roster (2 cols × 2 rows) ░░ */}
        <BentoCard
          colSpan={2}
          rowSpan={2}
          title="Hall Allocation Roster"
          subtitle="Live occupied seats per examination room"
          icon={<Building2 className="h-5 w-5" />}
          badge={
            <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-md bg-[#232730] text-[#D4B483] border border-[#3F4756]/60 whitespace-nowrap shrink-0">
              <Activity className="h-3 w-3 text-[#D4B483] shrink-0" /> {rooms.length} Halls
            </span>
          }
        >
          <div className="space-y-3 py-1 flex flex-col justify-between h-full">
            {rooms.length === 0 ? (
              <div className="p-6 text-center text-xs text-[#6B7280]">
                No rooms configured.{" "}
                <Link href="/root/rooms" className="text-[#D4B483] font-semibold hover:underline">
                  + Add a Hall
                </Link>
              </div>
            ) : (
              <div className="max-h-72 overflow-y-auto divide-y divide-[#2E333D]/60 pr-1 no-scrollbar">
                {rooms.map((room) => {
                  const currentOccupancy = summary?.room_occupancy?.[room.id] || 0;
                  const fillPercent =
                    room.capacity > 0
                      ? Math.round((currentOccupancy / room.capacity) * 100)
                      : 0;

                  return (
                    <div key={room.id} className="py-2.5 first:pt-0 last:pb-0 space-y-1.5">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-bold text-[#F3F4F6] truncate">
                          Room {room.room_number}{" "}
                          <span className="font-normal text-[#6B7280]">({room.block})</span>
                        </span>
                        <span className="font-mono text-[11px] text-[#9CA3AF] shrink-0">
                          <strong className={currentOccupancy > 0 ? "text-[#D4B483]" : "text-[#9CA3AF]"}>
                            {currentOccupancy}
                          </strong>{" "}
                          / {room.capacity} ({fillPercent}%)
                        </span>
                      </div>
                      <div className="h-1.5 w-full bg-[#232730] rounded-full overflow-hidden">
                        <div
                          className="h-full bg-[#D4B483] rounded-full transition-all duration-300"
                          style={{ width: `${fillPercent}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
            <Link
              href="/root/rooms"
              className="min-h-[44px] md:min-h-0 md:h-9 flex items-center justify-center gap-1.5 w-full px-3 rounded-xl apple-btn-secondary text-xs font-semibold transition hover:border-[#D4B483] hover:text-[#D4B483] whitespace-nowrap"
            >
              <Plus className="h-3.5 w-3.5 shrink-0" /> Manage Examination Halls
            </Link>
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
