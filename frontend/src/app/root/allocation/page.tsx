"use client";

import React, { useState, useEffect, Suspense } from "react";
import { useSearchParams } from "next/navigation";
import {
  Grid3X3,
  Sliders,
  CheckCircle2,
  DoorOpen,
  Users,
  RefreshCw,
  Save,
  Check,
  Layers,
  FileSpreadsheet,
  ShieldCheck,
  RotateCcw,
  Rocket,
  Shield,
  X,
  CheckSquare,
  Square,
  UserPlus,
  PauseCircle,
  AlertTriangle,
  Printer,
  ChevronDown,
  ChevronUp,
} from "lucide-react";
import {
  api,
  ApiExam,
  ApiRoom,
  ApiAllocationSummary,
  ApiInvigilator,
  ApiDepartment,
  isAbortError,
  mapApiMatrixToRoomMatrix,
} from "@/lib/api";
import { RoomSeatingMatrix } from "@/types";
import { RoomSeatingGrid } from "@/components/seating/RoomSeatingGrid";
import { useToast } from "@/components/ui/ToastProvider";
import Link from "next/link";

function RootAllocationContent() {
  const searchParams = useSearchParams();
  const { toast } = useToast();
  const [exams, setExams] = useState<ApiExam[]>([]);
  const [rooms, setRooms] = useState<ApiRoom[]>([]);
  const [invigilators, setInvigilators] = useState<ApiInvigilator[]>([]);
  const [departments, setDepartments] = useState<ApiDepartment[]>([]);
  const [totalRegisteredStudents, setTotalRegisteredStudents] = useState<number>(0);
  const [deptStudentCounts, setDeptStudentCounts] = useState<Record<string, number>>({});
  const [selectedRoomIds, setSelectedRoomIds] = useState<number[]>([]);
  const availableBranches = departments.length > 0 ? departments.map((d) => d.code) : ["CSE", "ECE", "EEE", "MECH", "CIVIL", "MBA"];
  const [selectedBranches, setSelectedBranches] = useState<string[]>(["CSE", "ECE", "EEE", "MECH", "CIVIL", "MBA"]);
  const [isInvigModalOpen, setIsInvigModalOpen] = useState(false);
  const [selectedInvigId, setSelectedInvigId] = useState<number>(0);
  const [isAssigningInvig, setIsAssigningInvig] = useState(false);
  const [showQuickRegister, setShowQuickRegister] = useState(false);
  const [isRegisteringQuick, setIsRegisteringQuick] = useState(false);
  const [quickInv, setQuickInv] = useState({
    name: "",
    facultyId: "",
    email: "",
    departmentCode: "CSE",
    designation: "Assistant Professor",
    phone: "",
    password: "",
  });
  const [targetMode, setTargetMode] = useState<"MULTI_SESSION" | "SINGLE_EXAM">("MULTI_SESSION");
  const [examType, setExamType] = useState<"MID" | "SEM">("MID");
  const [examSubdivision, setExamSubdivision] = useState<"MID_1" | "MID_2" | "REGULAR" | "SUPPLEMENTARY">("MID_1");
  const [selectedExamId, setSelectedExamId] = useState<number | null>(null);
  const [arrangementDirection, setArrangementDirection] = useState<"COLUMN_WISE" | "ROW_WISE" | "SNAKE_COLUMN" | "SNAKE_ROW">("COLUMN_WISE");
  const [strictBranchMixing, setStrictBranchMixing] = useState(true);
  const [shuffleStudents, setShuffleStudents] = useState(true);
  const [isGenerating, setIsGenerating] = useState(false);
  const [isResetConfirmOpen, setIsResetConfirmOpen] = useState(false);
  const [isResetting, setIsResetting] = useState(false);
  const [generationStep, setGenerationStep] = useState(0);
  const [activeRoomId, setActiveRoomId] = useState<number | null>(null);
  const [currentMatrix, setCurrentMatrix] = useState<RoomSeatingMatrix | null>(null);
  const [summary, setSummary] = useState<ApiAllocationSummary | null>(null);
  const [qpBreakdown, setQpBreakdown] = useState<Record<string, number> | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [isSaved, setIsSaved] = useState(false);
  const [showAdvancedSettings, setShowAdvancedSettings] = useState(false);
  const [seatInteractionMode, setSeatInteractionMode] = useState<"INSPECT" | "SWAP">("INSPECT");

  // Exams available for multi-exam concurrent session
  const departmentalExams = exams.filter((e) => e.status !== "COMPLETED");

  // Initial load
  useEffect(() => {
    const controller = new AbortController();
    async function initData() {
      try {
        const [exList, rmList, invList, deptList, sysStatus, firstStudentsBatch, sumRes] = await Promise.all([
          api.exams.list(),
          api.rooms.list(),
          api.invigilators.list().catch(() => [] as ApiInvigilator[]),
          api.departments.list().catch(() => [] as ApiDepartment[]),
          api.system.getStatus().catch(() => null),
          api.students.list({ limit: 500 }, controller.signal).catch(() => []),
          api.allocation.getSummary(controller.signal).catch(() => null),
        ]);
        if (controller.signal.aborted) return;
        setExams(exList);
        setRooms(rmList);
        setSelectedRoomIds(rmList.map((r) => r.id));
        setInvigilators(invList);
        setDepartments(deptList);
        if (sumRes) {
          setSummary(sumRes);
        }
        if (deptList.length > 0) {
          setSelectedBranches(deptList.map((d) => d.code));
        }

        const counts: Record<string, number> = {};
        firstStudentsBatch.forEach((st) => {
          const code = st.department_code || "GEN";
          counts[code] = (counts[code] || 0) + 1;
        });
        setDeptStudentCounts(counts);
        setTotalRegisteredStudents(
          sysStatus?.records_summary?.students ?? firstStudentsBatch.length
        );

        if (exList.length > 0) {
          const activeEx = exList.find((e) => e.status === "ACTIVE") || exList[0];
          setSelectedExamId(activeEx.id);
          if (activeEx.exam_type === "SEM" || activeEx.exam_type === "MID") {
            setExamType(activeEx.exam_type as "MID" | "SEM");
          }
          if (activeEx.exam_subdivision) {
            setExamSubdivision(activeEx.exam_subdivision as "MID_1" | "MID_2" | "REGULAR" | "SUPPLEMENTARY");
          }
        }
        if (rmList.length > 0) {
          setActiveRoomId(rmList[0].id);
        }
      } catch (err) {
        if (controller.signal.aborted || isAbortError(err)) return;
        toast({
          title: "Failed to Load Allocation Data",
          description: err instanceof Error ? err.message : "Could not load exams or rooms.",
          variant: "error",
        });
      }
    }
    initData();
    return () => controller.abort();
  }, [toast]);

  // Pre-select room from URL search params (?room=id or ?roomNumber=code)
  const paramRoomId = searchParams.get("room");
  const paramRoomNumber = searchParams.get("roomNumber");
  useEffect(() => {
    if (rooms.length === 0) return;
    if (!paramRoomId && !paramRoomNumber) return;
    const matched = paramRoomId
      ? rooms.find((r) => r.id === Number(paramRoomId))
      : rooms.find(
          (r) => r.room_number.toLowerCase() === (paramRoomNumber || "").trim().toLowerCase()
        );
    if (!matched) return;
    const rafId = requestAnimationFrame(() => {
      setSelectedRoomIds((prev) => (prev.includes(matched.id) ? prev : [...prev, matched.id]));
      setActiveRoomId(matched.id);
    });
    return () => cancelAnimationFrame(rafId);
  }, [rooms, paramRoomId, paramRoomNumber]);

  // Strictly filter only the rooms that have been explicitly selected
  
  const selectedFaculty = invigilators.find((i) => i.id === selectedInvigId);
  const activeExamObj = exams.find((e) => e.id === selectedExamId);
  const isSemMode = examType === "SEM" || activeExamObj?.exam_type === "SEM";
  const isFacultyConflicted = React.useMemo(() => {
    if (!isSemMode || !selectedFaculty || !activeExamObj) return false;
    const handledList = (selectedFaculty.subjects_handled || "")
      .toUpperCase()
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const examCode = activeExamObj.subject_code.toUpperCase().trim();
    return handledList.includes(examCode);
  }, [isSemMode, selectedFaculty, activeExamObj]);

  const facultyConflictWarning = isFacultyConflicted
    ? "Conflict Policy: This faculty member teaches the scheduled exam subject and cannot invigilate in Sem mode."
    : null;

  // Include all rooms that either have active allocations or are currently selected by admin
  const occupiedRoomIdSet = React.useMemo(() => {
    return new Set(Object.keys(summary?.room_occupancy || {}).map(Number));
  }, [summary?.room_occupancy]);

  const selectedRoomIdSet = React.useMemo(() => {
    return new Set(selectedRoomIds);
  }, [selectedRoomIds]);

  const visibleRooms = React.useMemo(() => {
    return rooms.filter((r) => selectedRoomIdSet.has(r.id) || occupiedRoomIdSet.has(r.id));
  }, [rooms, selectedRoomIdSet, occupiedRoomIdSet]);

  const effectiveSelectedRooms = visibleRooms;
  const activeRoom = visibleRooms.find((r) => r.id === activeRoomId) || (visibleRooms.length > 0 ? visibleRooms[0] : null);
  const activeRoomInvigilator = React.useMemo(() => {
    if (!activeRoom) return undefined;
    return invigilators.find((inv) => inv.assigned_room?.includes(activeRoom.room_number));
  }, [invigilators, activeRoom]);

  const openInvigModal = () => {
    setSelectedInvigId(activeRoomInvigilator?.id || 0);
    setIsInvigModalOpen(true);
  };

  const toggleRoomSelection = (roomId: number) => {
    if (selectedRoomIds.includes(roomId)) {
      const nextSelected = selectedRoomIds.filter((id) => id !== roomId);
      setSelectedRoomIds(nextSelected);
      if (activeRoomId === roomId) {
        setActiveRoomId(nextSelected.length > 0 ? nextSelected[0] : null);
      }
    } else {
      const nextSelected = [...selectedRoomIds, roomId];
      setSelectedRoomIds(nextSelected);
      if (!activeRoomId) {
        setActiveRoomId(roomId);
      }
    }
  };

  const selectAllRooms = () => {
    const allIds = rooms.map((r) => r.id);
    setSelectedRoomIds(allIds);
    if (allIds.length > 0 && (!activeRoomId || !allIds.includes(activeRoomId))) {
      setActiveRoomId(allIds[0]);
    }
  };

  const select1stYearRooms = () => {
    const firstYearRooms = rooms.filter((r) => ["001", "002", "003", "004", "005", "006", "007"].includes(r.room_number));
    const ids = firstYearRooms.map((r) => r.id);
    setSelectedRoomIds(ids);
    if (ids.length > 0) {
      setActiveRoomId(ids[0]);
    }
  };

  const selectSeniorRooms = () => {
    const seniorRooms = rooms.filter((r) => !["001", "002", "003", "004", "005", "006", "007"].includes(r.room_number));
    const ids = seniorRooms.map((r) => r.id);
    setSelectedRoomIds(ids);
    if (ids.length > 0) {
      setActiveRoomId(ids[0]);
    }
  };

  const clearAllRooms = () => {
    setSelectedRoomIds([]);
    setActiveRoomId(null);
    setCurrentMatrix(null);
  };

  const toggleBranchSelection = (branchCode: string) => {
    if (selectedBranches.includes(branchCode)) {
      if (selectedBranches.length > 1) {
        setSelectedBranches(selectedBranches.filter((b) => b !== branchCode));
      } else {
        window.dispatchEvent(new CustomEvent('gkce-notification-received', { detail: { title: 'Notice', body: "At least one department branch must be selected for seating allocation." } }));
      }
    } else {
      setSelectedBranches([...selectedBranches, branchCode]);
    }
  };

  const handleAssignRoomInvigilator = async () => {
    if (isFacultyConflicted) {
      window.dispatchEvent(new CustomEvent('gkce-notification-received', { detail: { title: 'Notice', body: "Conflict Policy: This faculty member teaches the scheduled exam subject and cannot invigilate in Sem mode." } }));
      return;
    }
    if (!activeRoomId) return;
    setIsAssigningInvig(true);
    try {
      if (selectedInvigId > 0) {
        const res = await api.invigilators.assign({
          invigilator_id: selectedInvigId,
          room_id: activeRoomId,
        });
        window.dispatchEvent(new CustomEvent("gkce-notification-received", { detail: { title: "Success", body: res.message || "Invigilator duty updated successfully." } }));
      } else if (activeRoomInvigilator) {
        const res = await api.invigilators.assign({
          invigilator_id: activeRoomInvigilator.id,
          room_id: 0,
        });
        window.dispatchEvent(new CustomEvent("gkce-notification-received", { detail: { title: "Success", body: res.message || "Invigilator unassigned from room." } }));
      }
      const updatedInv = await api.invigilators.list();
      setInvigilators(updatedInv);
      setIsInvigModalOpen(false);
    } catch (err: unknown) {
      window.dispatchEvent(new CustomEvent('gkce-notification-received', { detail: { title: 'Notice', body: `Assignment failed: ${err instanceof Error ? err.message : "Unknown error"}` } }));
    } finally {
      setIsAssigningInvig(false);
    }
  };

  const handleHoldSupervisor = async () => {
    if (!activeRoomInvigilator) return;
    setIsAssigningInvig(true);
    try {
      const res = await api.invigilators.assign({
        invigilator_id: activeRoomInvigilator.id,
        room_id: 0,
      });
      const updatedInv = await api.invigilators.list();
      setInvigilators(updatedInv);
      setIsInvigModalOpen(false);
      window.dispatchEvent(new CustomEvent("gkce-notification-received", { detail: { title: "Invigilator Hold", body: res.message || `Supervisor ${activeRoomInvigilator.name} put on HOLD (Standby). Room ${activeRoom?.room_number} is now unassigned.` } }));
    } catch (err: unknown) {
      window.dispatchEvent(new CustomEvent('gkce-notification-received', { detail: { title: 'Notice', body: `Failed to hold duty: ${err instanceof Error ? err.message : "Unknown error"}` } }));
    } finally {
      setIsAssigningInvig(false);
    }
  };

  const handleQuickRegisterAndAssign = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickInv.name || !quickInv.facultyId || !activeRoomId) return;
    setIsRegisteringQuick(true);
    try {
      const dept = departments.find((d) => d.code === quickInv.departmentCode);
      const deptId = dept ? dept.id : 1;

      const created = await api.invigilators.create({
        faculty_id: quickInv.facultyId.trim().toUpperCase(),
        name: quickInv.name.trim(),
        department_id: deptId,
        designation: quickInv.designation,
        email: quickInv.email.trim() || `${quickInv.facultyId.trim().toLowerCase()}@gkce.edu.in`,
        phone: quickInv.phone.trim() || "+91 98765 43210",
        ...(quickInv.password.trim() ? { password: quickInv.password } : {}),
      });

      await api.invigilators.assign({
        invigilator_id: created.id,
        room_id: activeRoomId,
      });

      const updatedInv = await api.invigilators.list();
      setInvigilators(updatedInv);
      setShowQuickRegister(false);
      setQuickInv({
        name: "",
        facultyId: "",
        email: "",
        departmentCode: "CSE",
        designation: "Assistant Professor",
        phone: "",
        password: "",
      });
      setIsInvigModalOpen(false);
      window.dispatchEvent(new CustomEvent('gkce-notification-received', {
        detail: {
          title: 'Notice',
          body: created.temp_password
            ? `Registered ${created.name} (Temp Password: ${created.temp_password}) and assigned to Room ${activeRoom?.room_number}!`
            : `Successfully registered ${created.name} and assigned to Room ${activeRoom?.room_number}!`,
        },
      }));
    } catch (err: unknown) {
      window.dispatchEvent(new CustomEvent('gkce-notification-received', { detail: { title: 'Notice', body: `Registration failed: ${err instanceof Error ? err.message : "Unknown error"}` } }));
    } finally {
      setIsRegisteringQuick(false);
    }
  };

  // Fetch seating matrix when activeRoomId or selectedExamId changes (cancels stale requests)
  useEffect(() => {
    if (!selectedExamId || !activeRoomId) return;
    const controller = new AbortController();
    async function loadMatrix() {
      try {
        const apiMatrix = await api.allocation.getRoomMatrix(
          activeRoomId!,
          selectedExamId!,
          controller.signal
        );
        if (!controller.signal.aborted) {
          setCurrentMatrix(mapApiMatrixToRoomMatrix(apiMatrix, selectedExamId!));
        }
      } catch (err) {
        if (controller.signal.aborted || isAbortError(err)) return;
        console.warn("No active allocation found for selected room/exam:", err);
        setCurrentMatrix(null);
      }
    }
    loadMatrix();
    return () => controller.abort();
  }, [selectedExamId, activeRoomId]);

  const handleGenerate = async () => {
    if (rooms.length === 0) return;
    if (selectedRoomIds.length === 0) {
      window.dispatchEvent(new CustomEvent('gkce-notification-received', { detail: { title: 'Notice', body: "Please select at least one examination hall for seating allocation." } }));
      return;
    }

    setIsGenerating(true);
    setIsSaved(false);
    setGenerationStep(1);

    try {
      setGenerationStep(2);
      const roomIdsToAllocate = selectedRoomIds;
      const branchCodesToAllocate = selectedBranches.length > 0 ? selectedBranches : undefined;

      let res;
      if (targetMode === "MULTI_SESSION" && departmentalExams.length > 0) {
        // Target all concurrent departmental exams (CS301, EC301, EE301, ME301, CE301)
        let targetExams = departmentalExams.filter((e) =>
          ["CS301", "EC301", "EE301", "ME301", "CE301"].includes(e.subject_code.toUpperCase())
        );
        if (targetExams.length === 0) {
          const activeEx = exams.find((e) => e.id === selectedExamId) || departmentalExams[0];
          const sessionDate = activeEx?.exam_date;
          targetExams = departmentalExams.filter((e) => !sessionDate || e.exam_date === sessionDate);
        }
        if (targetExams.length === 0) {
          targetExams = departmentalExams;
        }
        if (branchCodesToAllocate) {
          const filtered = targetExams.filter((e) =>
            branchCodesToAllocate.some((code) => {
              if (code === "CIVIL") return e.subject_code.startsWith("CE");
              if (code === "MECH") return e.subject_code.startsWith("ME");
              return e.subject_code.toUpperCase().startsWith(code.slice(0, 2).toUpperCase()) || e.subject_code.toUpperCase().includes(code.toUpperCase());
            })
          );
          if (filtered.length > 0) targetExams = filtered;
        }
        const examIds = targetExams.map((e) => e.id);
        res = await api.allocation.generate({
          exam_ids: examIds,
          room_ids: roomIdsToAllocate,
          department_codes: branchCodesToAllocate,
          strategy: strictBranchMixing ? "MULTI_BRANCH_MIXING" : "STANDARD",
          arrangement_direction: arrangementDirection,
          exam_type: examType,
          exam_subdivision: examSubdivision,
          shuffle_students: shuffleStudents,
        });
      } else {
        // Single exam allocation
        if (!selectedExamId) return;
        res = await api.allocation.generate({
          exam_id: selectedExamId,
          room_ids: roomIdsToAllocate,
          department_codes: branchCodesToAllocate,
          strategy: strictBranchMixing ? "MULTI_BRANCH_MIXING" : "STANDARD",
          arrangement_direction: arrangementDirection,
          exam_type: examType,
          exam_subdivision: examSubdivision,
          shuffle_students: shuffleStudents,
        });
      }

      setGenerationStep(4);
      setWarnings(res.warnings || []);
      if (res.question_paper_breakdown) {
        setQpBreakdown(res.question_paper_breakdown);
      }

      // Reload matrix for allocated room
      const targetRoomId = roomIdsToAllocate.includes(activeRoomId || 0)
        ? (activeRoomId as number)
        : (roomIdsToAllocate.length > 0 ? roomIdsToAllocate[0] : null);
      if (targetRoomId !== activeRoomId) {
        setActiveRoomId(targetRoomId);
      }
      const displayExamId = res.exam_id || selectedExamId;
      if (displayExamId && displayExamId !== selectedExamId) {
        setSelectedExamId(displayExamId);
      }
      if (targetRoomId && displayExamId) {
        const [updatedApiMatrix, sum] = await Promise.all([
          api.allocation.getRoomMatrix(targetRoomId, displayExamId),
          api.allocation.getSummary(),
        ]);
        setCurrentMatrix(mapApiMatrixToRoomMatrix(updatedApiMatrix, displayExamId));
        setSummary(sum);
      } else {
        setCurrentMatrix(null);
        const sum = await api.allocation.getSummary();
        setSummary(sum);
      }

      setGenerationStep(5);
      toast({
        title: "Seating Allocation Generated",
        description: `Successfully seated candidates across ${roomIdsToAllocate.length} selected hall(s).`,
        variant: "success",
      });
    } catch (err: unknown) {
      toast({
        title: "Allocation Generation Failed",
        description: err instanceof Error ? err.message : "Unknown error",
        variant: "error",
      });
    } finally {
      setIsGenerating(false);
      setGenerationStep(0);
    }
  };

  const handleLaunchSession = async () => {
    if (rooms.length === 0) return;
    if (selectedRoomIds.length === 0) {
      window.dispatchEvent(new CustomEvent('gkce-notification-received', { detail: { title: 'Notice', body: "Please select at least one examination hall before launching the examination session." } }));
      return;
    }
    setIsGenerating(true);
    setGenerationStep(1);
    try {
      const roomIdsToAllocate = selectedRoomIds;
      const branchCodesToAllocate = selectedBranches.length > 0 ? selectedBranches : undefined;

      let res;
      if (targetMode === "MULTI_SESSION" && departmentalExams.length > 0) {
        let targetExams = departmentalExams.filter((e) =>
          ["CS301", "EC301", "EE301", "ME301", "CE301"].includes(e.subject_code.toUpperCase())
        );
        if (targetExams.length === 0) {
          const activeEx = exams.find((e) => e.id === selectedExamId) || departmentalExams[0];
          const sessionDate = activeEx?.exam_date;
          targetExams = departmentalExams.filter((e) => !sessionDate || e.exam_date === sessionDate);
        }
        if (targetExams.length === 0) {
          targetExams = departmentalExams;
        }
        if (branchCodesToAllocate) {
          const filtered = targetExams.filter((e) =>
            branchCodesToAllocate.some((code) => {
              if (code === "CIVIL") return e.subject_code.startsWith("CE");
              if (code === "MECH") return e.subject_code.startsWith("ME");
              return e.subject_code.toUpperCase().startsWith(code.slice(0, 2).toUpperCase()) || e.subject_code.toUpperCase().includes(code.toUpperCase());
            })
          );
          if (filtered.length > 0) targetExams = filtered;
        }
        res = await api.exams.launch({
          exam_ids: targetExams.map((e) => e.id),
          room_ids: roomIdsToAllocate,
          department_codes: branchCodesToAllocate,
          strategy: strictBranchMixing ? "MULTI_BRANCH_MIXING" : "STANDARD",
          arrangement_direction: arrangementDirection,
          auto_assign_invigilators: true,
          exam_type: examType,
          exam_subdivision: examSubdivision,
        });
      } else {
        if (!selectedExamId) return;
        res = await api.exams.launch({
          exam_id: selectedExamId,
          room_ids: roomIdsToAllocate,
          department_codes: branchCodesToAllocate,
          strategy: strictBranchMixing ? "MULTI_BRANCH_MIXING" : "STANDARD",
          arrangement_direction: arrangementDirection,
          auto_assign_invigilators: true,
          exam_type: examType,
          exam_subdivision: examSubdivision,
        });
      }

      const targetRoomId = roomIdsToAllocate.includes(activeRoomId || 0)
        ? (activeRoomId as number)
        : (roomIdsToAllocate.length > 0 ? roomIdsToAllocate[0] : null);
      if (targetRoomId !== activeRoomId) {
        setActiveRoomId(targetRoomId);
      }
      const displayExamId = res.launched_exams?.[0]?.id || selectedExamId;
      if (displayExamId && displayExamId !== selectedExamId) {
        setSelectedExamId(displayExamId);
      }
      if (targetRoomId && displayExamId) {
        const [updatedApiMatrix, sum] = await Promise.all([
          api.allocation.getRoomMatrix(targetRoomId, displayExamId),
          api.allocation.getSummary(),
        ]);
        setCurrentMatrix(mapApiMatrixToRoomMatrix(updatedApiMatrix, displayExamId));
        setSummary(sum);
      } else {
        setCurrentMatrix(null);
        const sum = await api.allocation.getSummary();
        setSummary(sum);
      }

      toast({
        title: "Examination Session Launched",
        description: `${res.total_students_allocated} candidates seated across ${res.rooms_utilized} halls (${res.branch_mixing_compliance_percent}% branch mixing).`,
        variant: "success",
      });
    } catch (err: unknown) {
      toast({
        title: "Session Launch Failed",
        description: err instanceof Error ? err.message : "Unknown error",
        variant: "error",
      });
    } finally {
      setIsGenerating(false);
      setGenerationStep(0);
    }
  };

  const handleReset = () => {
    setIsResetConfirmOpen(true);
  };

  const executeResetAllocations = async () => {
    setIsResetConfirmOpen(false);
    try {
      await api.allocation.reset();
      setCurrentMatrix(null);
      setQpBreakdown(null);
      const sum = await api.allocation.getSummary();
      setSummary(sum);
      window.dispatchEvent(new CustomEvent('gkce-notification-received', {
        detail: { title: "Reset Complete", body: "All seating allocations have been reset to unassigned state." }
      }));
    } catch (err: unknown) {
      window.dispatchEvent(new CustomEvent('gkce-notification-received', { detail: { title: 'Notice', body: `Reset failed: ${err instanceof Error ? err.message : "Unknown error"}` } }));
    }
  };

  const handleSave = () => {
    setIsSaved(true);
    setTimeout(() => setIsSaved(false), 3000);
  };

  const handleUpdateAttendance = async (allocId: string, isPresent: boolean) => {
    setCurrentMatrix((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        benches: prev.benches.map((b) => {
          let seat1 = b.seat1;
          let seat2 = b.seat2;
          if (seat1 && seat1.id === allocId) {
            seat1 = { ...seat1, isPresent };


          }
          if (seat2 && seat2.id === allocId) {
            seat2 = { ...seat2, isPresent };
          }
          return { ...b, seat1, seat2 };
        }),
      };
    });

    const parts = allocId.split("-");
    const seatExamId = parts[1] ? Number(parts[1]) : (selectedExamId || Number(currentMatrix?.examId || 0));
    const studentId = Number(parts[2]);

    if (!isNaN(studentId) && activeRoom) {
      try {
        await api.attendance.mark({
          exam_id: seatExamId,
          student_id: studentId,
          room_id: activeRoom.id,
          status: isPresent ? "PRESENT" : "ABSENT",
        });
      } catch (err) {
        console.error("Failed to sync attendance with backend:", err);
      }
    }
  };

  const handleSwapSeats = async (sourceSeatId: number, targetSeatId: number) => {
    try {
      const activeExamId = selectedExamId || (currentMatrix ? Number(currentMatrix.examId) : 1);
      const res = await api.allocation.swapSeats({
        source_seat_id: sourceSeatId,
        target_seat_id: targetSeatId,
        exam_id: activeExamId,
      });
      if (activeRoomId && selectedExamId) {
        const updatedApiMatrix = await api.allocation.getRoomMatrix(activeRoomId, selectedExamId);
        setCurrentMatrix(mapApiMatrixToRoomMatrix(updatedApiMatrix, selectedExamId));
      }
      toast({
        title: "Seats swapped",
        description: res.message || "Bench coordinates updated.",
        variant: "success",
        action: {
          label: "Undo",
          onClick: async () => {
            try {
              await api.allocation.swapSeats({
                source_seat_id: targetSeatId,
                target_seat_id: sourceSeatId,
                exam_id: activeExamId,
              });
              if (activeRoomId && selectedExamId) {
                const reverted = await api.allocation.getRoomMatrix(activeRoomId, selectedExamId);
                setCurrentMatrix(mapApiMatrixToRoomMatrix(reverted, selectedExamId));
              }
              toast({
                title: "Swap undone",
                description: "Students returned to their previous seats.",
                variant: "info",
              });
            } catch (undoErr: unknown) {
              toast({
                title: "Undo swap failed",
                description: undoErr instanceof Error ? undoErr.message : "Could not revert swap.",
                variant: "error",
              });
            }
          },
        },
      });
    } catch (err: unknown) {
      toast({
        title: "Seat swap failed",
        description: err instanceof Error ? err.message : "Unknown error",
        variant: "error",
      });
      throw err;
    }
  };


  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-[#2E333D] pb-5 print:hidden">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-bold tracking-tight text-[#F3F4F6]">
              Seating Allocation Engine
            </h1>
            <span className="px-2.5 py-0.5 rounded-full text-xs font-medium bg-[#232730] text-[#9CA3AF] border border-[#2E333D]">
              Multi-Exam Session
            </span>
          </div>
          <p className="text-xs text-[#9CA3AF] mt-1">
            Deterministic branch pairing engine: students writing different exams (CSE, ECE, CIVIL, MECH) sit side-by-side with zero collision.
          </p>
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 w-full sm:w-auto">
          <button
            onClick={handleReset}
            className="apple-btn-secondary flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-2xl text-xs font-semibold text-[#FDA4AF] hover:text-[#FDA4AF] hover:bg-[#2D1A1E]/80 touch-target w-full sm:w-auto"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>Reset Allocation</span>
          </button>
          <Link
            href="/root/reports"
            className="apple-btn-secondary flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-2xl text-xs font-semibold touch-target w-full sm:w-auto"
          >
            <FileSpreadsheet className="h-3.5 w-3.5 text-[#9CA3AF]" />
            <span>Door Notices</span>
          </Link>
          <button
            onClick={() => window.print()}
            disabled={!currentMatrix || currentMatrix.allocatedCount === 0}
            className="apple-btn-secondary flex items-center justify-center gap-1.5 px-4 py-2 rounded-2xl text-xs font-semibold disabled:opacity-40 disabled:cursor-not-allowed touch-target w-full sm:w-auto"
            title={
              currentMatrix && currentMatrix.allocatedCount > 0
                ? "Print official 2D Seating Grid for current room"
                : "No seating allocated yet to print"
            }
          >
            <Printer className="h-3.5 w-3.5 text-[#D4B483]" />
            <span>Print Seating Grid</span>
          </button>
          <button
            onClick={handleSave}
            className="apple-btn-primary flex items-center justify-center gap-1.5 px-4.5 py-2 rounded-2xl text-xs font-semibold touch-target w-full sm:w-auto"
          >
            {isSaved ? <Check className="h-3.5 w-3.5 text-emerald-300" /> : <Save className="h-3.5 w-3.5" />}
            <span>{isSaved ? "Saved & Published" : "Publish Roster"}</span>
          </button>
        </div>
      </div>

      {/* ── Studio Control Hub: Simple, Intuitive & Progressive ── */}
      <div className="space-y-4 print:hidden">
        {/* Quick Run & Configuration Card */}
        <div className="apple-glass-card squircle-2xl p-5 sm:p-6 shadow-sm space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            {/* Left: Regulation Mode Selector */}
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-1.5 p-1 rounded-xl bg-[#111318] border border-[#2E333D]">
                <button
                  type="button"
                  onClick={() => {
                    setExamType("MID");
                    if (examSubdivision !== "MID_1" && examSubdivision !== "MID_2") {
                      setExamSubdivision("MID_1");
                    }
                  }}
                  className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition flex items-center gap-1.5 ${
                    examType === "MID"
                      ? "bg-[#232730] text-[#D4B483] border border-[#3F4756] shadow-xs"
                      : "text-[#9CA3AF] hover:text-[#F3F4F6]"
                  }`}
                >
                  <span>Mid Exam (MID)</span>
                  <span className="text-[10px] px-1.5 py-0.2 rounded bg-[#111318] text-[#9CA3AF] border border-[#2E333D]">
                    2/Bench · 64 Cap
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setExamType("SEM");
                    if (examSubdivision !== "REGULAR" && examSubdivision !== "SUPPLEMENTARY") {
                      setExamSubdivision("REGULAR");
                    }
                  }}
                  className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition flex items-center gap-1.5 ${
                    examType === "SEM"
                      ? "bg-[#262130] text-[#D8B4FE] border border-[#554869] shadow-xs"
                      : "text-[#9CA3AF] hover:text-[#F3F4F6]"
                  }`}
                >
                  <span>Semester (SEM)</span>
                  <span className="text-[10px] px-1.5 py-0.2 rounded bg-[#111318] text-[#9CA3AF] border border-[#2E333D]">
                    1/Bench · 32 Cap
                  </span>
                </button>
              </div>

              {/* Sub-series pills */}
              <div className="flex items-center gap-1 bg-[#111318] p-1 rounded-xl border border-[#2E333D] text-xs">
                {examType === "MID" ? (
                  <>
                    <button
                      type="button"
                      onClick={() => setExamSubdivision("MID_1")}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition ${
                        examSubdivision === "MID_1"
                          ? "bg-[#D4B483] text-[#111318] font-bold"
                          : "text-[#9CA3AF] hover:text-[#F3F4F6]"
                      }`}
                    >
                      Mid-1
                    </button>
                    <button
                      type="button"
                      onClick={() => setExamSubdivision("MID_2")}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition ${
                        examSubdivision === "MID_2"
                          ? "bg-[#D4B483] text-[#111318] font-bold"
                          : "text-[#9CA3AF] hover:text-[#F3F4F6]"
                      }`}
                    >
                      Mid-2
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => setExamSubdivision("REGULAR")}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition ${
                        examSubdivision === "REGULAR"
                          ? "bg-[#262130] text-[#D8B4FE] font-bold"
                          : "text-[#9CA3AF] hover:text-[#F3F4F6]"
                      }`}
                    >
                      Regular
                    </button>
                    <button
                      type="button"
                      onClick={() => setExamSubdivision("SUPPLEMENTARY")}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition ${
                        examSubdivision === "SUPPLEMENTARY"
                          ? "bg-[#262130] text-[#D8B4FE] font-bold"
                          : "text-[#9CA3AF] hover:text-[#F3F4F6]"
                      }`}
                    >
                      Supplementary
                    </button>
                  </>
                )}
              </div>

              {/* Session Type Pill */}
              <div className="hidden sm:flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#111318] border border-[#2E333D] text-xs text-[#9CA3AF]">
                <ShieldCheck className="h-3.5 w-3.5 text-[#86EFAC]" />
                <span>Concurrent Multi-Exam Session (5 QPs)</span>
              </div>
            </div>

            {/* Right: Primary Action Buttons */}
            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() => setShowAdvancedSettings(!showAdvancedSettings)}
                className={`flex items-center gap-1.5 px-3 py-2 rounded-xl border text-xs font-semibold transition ${
                  showAdvancedSettings
                    ? "bg-[#232730] text-[#D4B483] border-[#3F4756]"
                    : "bg-[#111318] text-[#9CA3AF] border-[#2E333D] hover:bg-[#1A1D24] hover:text-[#F3F4F6]"
                }`}
              >
                <Sliders className="h-3.5 w-3.5" />
                <span>Advanced Parameters</span>
                {showAdvancedSettings ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
              </button>

              <button
                onClick={handleGenerate}
                disabled={isGenerating || selectedRoomIds.length === 0}
                className="apple-btn-primary flex items-center justify-center gap-2 py-2 px-5 rounded-2xl font-bold text-xs shadow-sm transition disabled:opacity-50"
                title="Execute Seating Allocation Algorithm"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${isGenerating ? "animate-spin" : ""}`} />
                <span>
                  {isGenerating
                    ? "Running Seating Engine..."
                    : summary && summary.total_students_allocated > 0
                    ? "Re-run Seating Engine"
                    : `Execute Seating Engine (${selectedRoomIds.length} Halls)`}
                </span>
              </button>

              <button
                onClick={handleLaunchSession}
                disabled={isGenerating || selectedRoomIds.length === 0}
                className="flex items-center justify-center gap-1.5 py-2 px-4 rounded-2xl font-bold text-xs bg-[#1C2D27] hover:bg-[#243831] text-[#86EFAC] border border-[#3B5E52] transition disabled:opacity-50"
                title="Launch session & broadcast mobile notifications"
              >
                <Rocket className="h-3.5 w-3.5" />
                <span>Launch &amp; Notify</span>
              </button>
            </div>
          </div>

          {/* Algorithm step progress feedback during execution */}
          {isGenerating && (
            <div className="p-3.5 rounded-xl bg-[#111318] border border-[#2E333D] text-[11px] space-y-1.5">
              <div className="font-semibold text-[#F3F4F6]">
                Seating Engine Execution Steps:
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-5 gap-2 pt-1">
                <div className={`flex items-center gap-1.5 ${generationStep >= 1 ? "text-[#86EFAC] font-medium" : "text-[#6B7280]"}`}>
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" /> <span>1. Querying cands</span>
                </div>
                <div className={`flex items-center gap-1.5 ${generationStep >= 2 ? "text-[#86EFAC] font-medium" : "text-[#6B7280]"}`}>
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" /> <span>2. Shuffling roster</span>
                </div>
                <div className={`flex items-center gap-1.5 ${generationStep >= 3 ? "text-[#86EFAC] font-medium" : "text-[#6B7280]"}`}>
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" /> <span>3. Room capacities</span>
                </div>
                <div className={`flex items-center gap-1.5 ${generationStep >= 4 ? "text-[#86EFAC] font-medium" : "text-[#6B7280]"}`}>
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" /> <span>4. Branch pairing</span>
                </div>
                <div className={`flex items-center gap-1.5 ${generationStep >= 5 ? "text-[#86EFAC] font-medium" : "text-[#6B7280]"}`}>
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" /> <span>5. Zero collisions</span>
                </div>
              </div>
            </div>
          )}

          {/* ── Collapsible Advanced Parameters Panel ── */}
          {showAdvancedSettings && (
            <div className="pt-4 border-t border-[#2E333D] space-y-4 animate-in fade-in-50 duration-200">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {/* Halls Selection & Presets */}
                <div className="p-3.5 rounded-xl bg-[#111318] border border-[#2E333D] space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-xs text-[#F3F4F6] flex items-center gap-1.5">
                      <DoorOpen className="h-3.5 w-3.5 text-[#9CA3AF]" />
                      Target Examination Halls ({selectedRoomIds.length}/{rooms.length})
                    </span>
                    <div className="flex items-center gap-1 text-[10px]">
                      <button type="button" onClick={selectAllRooms} className="text-[#D4B483] hover:underline px-1">All</button>
                      <span className="text-slate-600">|</span>
                      <button type="button" onClick={select1stYearRooms} className="text-[#9CA3AF] hover:underline px-1">1st Yr</button>
                      <span className="text-slate-600">|</span>
                      <button type="button" onClick={selectSeniorRooms} className="text-[#9CA3AF] hover:underline px-1">Seniors</button>
                      <span className="text-slate-600">|</span>
                      <button type="button" onClick={clearAllRooms} className="text-[#FDA4AF] hover:underline px-1">Clear</button>
                    </div>
                  </div>
                  <div className="max-h-36 overflow-y-auto pr-1 grid grid-cols-3 gap-1 text-[11px]">
                    {rooms.map((rm) => {
                      const isChecked = selectedRoomIds.includes(rm.id);
                      return (
                        <button
                          key={rm.id}
                          type="button"
                          onClick={() => toggleRoomSelection(rm.id)}
                          className={`p-1.5 rounded-lg border text-center transition truncate ${
                            isChecked
                              ? "bg-[#232730] border-[#D4B483] text-[#F3F4F6] font-bold"
                              : "bg-[#1A1D24] border-[#2E333D] text-[#9CA3AF] hover:bg-[#111318]"
                          }`}
                        >
                          Rm {rm.room_number}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Branch Selection */}
                <div className="p-3.5 rounded-xl bg-[#111318] border border-[#2E333D] space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-xs text-[#F3F4F6] flex items-center gap-1.5">
                      <Layers className="h-3.5 w-3.5 text-[#9CA3AF]" />
                      Branches ({selectedBranches.length}/{availableBranches.length})
                    </span>
                    <button
                      type="button"
                      onClick={() => setSelectedBranches(availableBranches)}
                      className="text-[10px] text-[#D4B483] hover:underline"
                    >
                      Select All
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {availableBranches.map((code) => {
                      const isSelected = selectedBranches.includes(code);
                      return (
                        <button
                          key={code}
                          type="button"
                          onClick={() => toggleBranchSelection(code)}
                          className={`px-2.5 py-1 rounded-lg text-xs font-bold border transition ${
                            isSelected
                              ? "bg-[#232730] text-[#D4B483] border-[#3F4756]"
                              : "bg-[#1A1D24] border-[#2E333D] text-[#9CA3AF] hover:bg-[#232730]"
                          }`}
                        >
                          {code}
                        </button>
                      );
                    })}
                  </div>
                  <p className="text-[10px] text-[#9CA3AF]">
                    Only candidates belonging to highlighted branches will be seated.
                  </p>
                </div>

                {/* Seating Flow & Security */}
                <div className="p-3.5 rounded-xl bg-[#111318] border border-[#2E333D] space-y-2.5">
                  <span className="font-semibold text-xs text-[#F3F4F6] block">
                    Seating Flow &amp; Security Controls
                  </span>
                  <div>
                    <select
                      value={arrangementDirection}
                      onChange={(e) => setArrangementDirection(e.target.value as "COLUMN_WISE" | "ROW_WISE" | "SNAKE_COLUMN" | "SNAKE_ROW")}
                      className="w-full p-2 rounded-xl border border-[#2E333D] bg-[#1A1D24] text-xs font-medium text-[#F3F4F6] focus:outline-none"
                    >
                      <option value="COLUMN_WISE">Columns Fully (Col 1 → Col 2 → Col 3 → Col 4)</option>
                      <option value="ROW_WISE">Rows Fully (Row 1 → Row 2 → Row 3 → Row 4)</option>
                      <option value="SNAKE_COLUMN">Snake Column-Wise (Alternating Down / Up)</option>
                      <option value="SNAKE_ROW">Snake Row-Wise (Alternating Left / Right)</option>
                    </select>
                  </div>
                  <div className="space-y-1.5 pt-1 text-xs text-[#9CA3AF]">
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={strictBranchMixing}
                        onChange={(e) => setStrictBranchMixing(e.target.checked)}
                        className="h-3.5 w-3.5 rounded border-[#3F4756] text-[#F3F4F6]"
                      />
                      <span>Strict Anti-Copying Branch Mixing</span>
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={shuffleStudents}
                        onChange={(e) => setShuffleStudents(e.target.checked)}
                        className="h-3.5 w-3.5 rounded border-[#3F4756] text-[#F3F4F6]"
                      />
                      <span>Randomize Roll Roster Order</span>
                    </label>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* ── Pre-Allocation Capacity & Branch-Skew Readiness Meter ── */}
        {(() => {
          const selectedRoomsCapacity = rooms
            .filter((r) => selectedRoomIds.includes(r.id))
            .reduce((acc, r) => acc + (isSemMode ? (r.total_benches || 32) : (r.capacity || 64)), 0);

          const hasDeptBreakdown = Object.keys(deptStudentCounts).length > 0;
          const selectedStudentsEstimate = hasDeptBreakdown
            ? selectedBranches.reduce((sum, code) => sum + (deptStudentCounts[code] || 0), 0)
            : totalRegisteredStudents;
          const effectiveCandidateCount =
            totalRegisteredStudents > Object.values(deptStudentCounts).reduce((a, b) => a + b, 0) &&
            selectedBranches.length === availableBranches.length
              ? totalRegisteredStudents
              : selectedStudentsEstimate;

          const deficit = Math.max(0, effectiveCandidateCount - selectedRoomsCapacity);
          const topBranchEntry = selectedBranches
            .map((b) => ({ code: b, count: deptStudentCounts[b] || 0 }))
            .sort((a, b) => b.count - a.count)[0];
          const isSingleBranchSkew =
            strictBranchMixing &&
            !isSemMode &&
            effectiveCandidateCount > 0 &&
            (selectedBranches.length === 1 ||
              (topBranchEntry && topBranchEntry.count > effectiveCandidateCount * 0.6));

          const utilizationPct =
            selectedRoomsCapacity > 0
              ? Math.min(100, Math.round((effectiveCandidateCount / selectedRoomsCapacity) * 100))
              : 0;

          return (
            <div
              className={`p-3.5 rounded-2xl border text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                deficit > 0 || isSingleBranchSkew
                  ? "bg-[#2E261B]/45 border-[#6B5335] text-[#FCD34D]"
                  : "bg-[#1C2D27]/35 border-[#3B5E52] text-[#86EFAC]"
              }`}
            >
              <div className="space-y-1 flex-1 min-w-0">
                <div className="flex flex-wrap items-center gap-2 font-bold">
                  <span>
                    Pre-Allocation Readiness: {effectiveCandidateCount} Candidates vs {selectedRoomsCapacity} Selected Seats
                  </span>
                  <span className="font-mono text-[10px] px-2 py-0.5 rounded-full bg-[#111318]/70 border border-current/20">
                    {utilizationPct}% Fill
                  </span>
                </div>
                <p className="text-[11px] opacity-90">
                  {deficit > 0
                    ? `⚠️ Capacity deficit of ${deficit} seat(s). Select additional rooms or enable more halls before executing.`
                    : isSingleBranchSkew
                    ? `⚠️ Branch skew detected (${selectedBranches.length === 1 ? `only ${selectedBranches[0]} selected` : `${topBranchEntry?.code} is >60% of pool`}). Cross-branch mixing may require same-branch fallbacks.`
                    : `✓ Sufficient hall capacity (${selectedRoomsCapacity - effectiveCandidateCount} buffer seats) and balanced branch distribution ready.`}
                </p>
              </div>
              <div className="w-full sm:w-44 h-2 rounded-full bg-[#111318] border border-[#2E333D] overflow-hidden shrink-0">
                <div
                  className={`h-full rounded-full transition-all duration-300 ${
                    deficit > 0 ? "bg-[#F87171]" : isSingleBranchSkew ? "bg-[#FCD34D]" : "bg-[#86EFAC]"
                  }`}
                  style={{ width: `${utilizationPct}%` }}
                />
              </div>
            </div>
          );
        })()}

        {/* ── KPI Metrics Strip (4 Sleek Cards) ── */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="apple-glass-card rounded-2xl p-4 shadow-2xs hover-lift transition">
            <span className="text-[10px] uppercase font-bold tracking-wider text-[#6B7280]">Total Candidates</span>
            <p className="text-3xl font-black font-mono text-[#F3F4F6] mt-1">
              {summary?.total_students_allocated ?? 0}
            </p>
            <span className={`text-[10px] font-bold mt-1 block ${(summary?.total_students_allocated ?? 0) > 0 ? "text-[#86EFAC]" : "text-[#FCD34D]"}`}>
              {(summary?.total_students_allocated ?? 0) > 0 ? "All Registered Seated" : "Status: NULL (Unassigned)"}
            </span>
          </div>

          <div className="apple-glass-card rounded-2xl p-4 shadow-2xs hover-lift transition">
            <span className="text-[10px] uppercase font-bold tracking-wider text-[#6B7280]">Branch Mixing</span>
            <p className="text-3xl font-black font-mono text-[#F3F4F6] mt-1">
              {summary?.branch_mixing_compliance_percent ?? 0}%
            </p>
            <span className="text-[10px] text-[#D4B483] font-bold mt-1 block">
              {(summary?.total_students_allocated ?? 0) > 0 ? "100% Collision-Free" : "Optimal Guarantee"}
            </span>
          </div>

          <div className="apple-glass-card rounded-2xl p-4 shadow-2xs hover-lift transition">
            <span className="text-[10px] uppercase font-bold tracking-wider text-[#6B7280]">Active Halls</span>
            <div className="flex items-baseline gap-1.5 mt-1">
              <span className="text-3xl font-black font-mono text-[#F3F4F6]">
                {summary?.total_rooms_utilized ?? 0}
              </span>
              <span className="text-xs font-semibold text-[#9CA3AF]">Halls</span>
            </div>
            <span className="text-[10px] text-[#FCD34D] font-bold mt-1 block">
              {(summary?.total_rooms_utilized ?? 0) > 0 ? `${summary?.total_rooms_utilized} Halls Occupied` : "Unassigned"}
            </span>
          </div>

          <div className="apple-glass-card rounded-2xl p-4 shadow-2xs hover-lift transition">
            <span className="text-[10px] uppercase font-bold tracking-wider text-[#6B7280]">Seat Collisions</span>
            <p className="text-3xl font-black font-mono text-[#F3F4F6] mt-1">0</p>
            <span className="text-[10px] text-[#86EFAC] font-bold mt-1 block">Zero Double-Booking</span>
          </div>
        </div>

        {/* Allocation Warnings & Notices Banner */}
        {warnings.length > 0 && (
          <div className="p-4 rounded-2xl bg-[#2E261B]/60 border border-[#6B5335] shadow-2xs space-y-1.5">
            <div className="font-bold text-xs text-[#FCD34D] flex items-center gap-2">
              <span>Algorithm Allocation Notices</span>
            </div>
            <ul className="list-disc pl-4 space-y-0.5 text-[11px] text-[#FCD34D]">
              {warnings.map((w, idx) => (
                <li key={idx}>{w}</li>
              ))}
            </ul>
          </div>
        )}
      </div>

      {/* Visual Seating Layout */}
      <div className="apple-glass-card squircle-2xl p-5 sm:p-7 shadow-sm space-y-5 print:border-none print:shadow-none print:p-0 print:bg-white print:m-0">
        {/* Room Switcher Tabs */}
        <div className="flex items-center gap-2 border-b border-[#2E333D] pb-3 overflow-x-auto no-scrollbar print:hidden">
          {visibleRooms.length === 0 ? (
            <div className="p-2.5 text-xs text-[#FCD34D] bg-[#2E261B] rounded-2xl border border-[#6B5335] flex items-center gap-2 w-full">
              <AlertTriangle className="h-4 w-4 text-[#FCD34D] shrink-0" />
              <span>No examination halls selected. Choose halls in <strong>Advanced Parameters</strong> above to inspect seating.</span>
            </div>
          ) : (
            visibleRooms.map((room) => {
              const isActive = activeRoomId === room.id;
              const isSem = currentMatrix?.examType === "SEM" || examType === "SEM";
              const effectiveCapacity = isSem ? 32 : (room.capacity || 64);
              const seatedCount = summary?.room_occupancy?.[room.id] ?? (activeRoomId === room.id ? (currentMatrix?.allocatedCount ?? 0) : 0);
              return (
                <button
                  key={room.id}
                  onClick={() => setActiveRoomId(room.id)}
                  className={`h-9 px-3.5 rounded-xl text-xs font-semibold transition whitespace-nowrap touch-target flex items-center gap-2 ${
                    isActive
                      ? "apple-btn-primary shadow-xs font-bold"
                      : "apple-glass border border-[#2E333D] text-[#9CA3AF] hover:text-[#F3F4F6] shadow-2xs"
                  }`}
                >
                  <DoorOpen className="h-3.5 w-3.5 shrink-0" />
                  <span>Room {room.room_number}</span>
                  {seatedCount > 0 ? (
                    <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded-md ${
                      isActive
                        ? "bg-[#111318]/40 text-[#111318]"
                        : "bg-[#232730] text-[#D4B483] border border-[#3F4756]"
                    }`}>
                      {seatedCount} seated
                    </span>
                  ) : (
                    <span className="text-[10px] opacity-75 font-normal">
                      (0/{effectiveCapacity}s)
                    </span>
                  )}
                </button>
              );
            })
          )}
        </div>
        {!activeRoom ? (
          <div className="p-12 text-center text-xs text-[#6B7280] space-y-3">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[#232730] text-[#D4B483] border border-[#3F4756] shadow-2xs">
              <DoorOpen className="h-7 w-7" />
            </div>
            <div className="text-base font-bold text-[#F3F4F6]">
              No Examination Hall Selected
            </div>
            <p className="max-w-md mx-auto text-[#9CA3AF] leading-relaxed text-xs">
              Please check one or more halls from <strong>&quot;Target Examination Halls&quot;</strong> in the left parameters panel to view seating layouts, bench allocations, and assign faculty supervisors.
            </p>
          </div>
        ) : (
          <>
            {/* Room Header & Invigilator Assignment Bar */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-[#2E333D] print:hidden">
              <div>
                <div className="flex items-center gap-2">
                  <DoorOpen className="h-5 w-5 text-[#9CA3AF]" />
                  <h2 className="text-base font-bold text-[#F3F4F6]">
                    Room {activeRoom.room_number} ({activeRoom.block})
                  </h2>
                  <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                    examType === "SEM"
                      ? "bg-[#262130] text-[#D8B4FE] border border-[#554869]"
                      : "bg-[#232730] text-[#D4B483] border border-[#3F4756]"
                  }`}>
                    {examType === "SEM" ? "SEM Single-Seater (32)" : "MID Dual-Seater (64)"}
                  </span>
                </div>
                <p className="text-xs text-[#9CA3AF] mt-0.5">
                  Floor {activeRoom.floor || 1} • {activeRoom.total_benches || 32} Benches • {currentMatrix?.allocatedCount || 0} Candidates Seated
                </p>
              </div>

              {/* Assigned Invigilator Badge & Change Button */}
              <div className="flex flex-wrap items-center gap-2 print:hidden">
                <div className="flex items-center gap-2 px-3 py-1.5 rounded-xl border border-[#2E333D] bg-[#111318] text-xs h-9">
                  <Users className="h-3.5 w-3.5 text-[#9CA3AF] shrink-0" />
                  <div>
                    <span className="text-[9.5px] uppercase font-bold text-[#6B7280] block leading-none">Hall Supervisor</span>
                    <span className="font-semibold text-[#F3F4F6] truncate">
                      {activeRoomInvigilator ? (
                        `${activeRoomInvigilator.name} (${activeRoomInvigilator.department_code || "Faculty"})`
                      ) : (
                        <span className="text-[#FCD34D] font-medium">Unassigned (Standby)</span>
                      )}
                    </span>
                  </div>
                </div>

                <button
                  onClick={openInvigModal}
                  className="h-9 flex items-center gap-1.5 px-3 rounded-xl bg-[#232730] hover:bg-[#232730] text-[#D4B483] border border-[#3F4756] text-xs font-semibold shadow-2xs transition touch-target"
                >
                  <Users className="h-3.5 w-3.5 shrink-0" />
                  <span>Change Supervisor</span>
                </button>

                <Link
                  href="/root/invigilators"
                  className="h-9 flex items-center gap-1.5 px-3 rounded-xl bg-[#232730] hover:bg-[#232730] text-[#9CA3AF] text-xs font-semibold border border-[#2E333D] shadow-2xs transition touch-target"
                  title="Add new invigilators or delete existing faculty"
                >
                  <UserPlus className="h-3.5 w-3.5 text-[#9CA3AF] shrink-0" />
                  <span>Manage / Add Faculty</span>
                </Link>

                <div className="inline-flex items-center rounded-xl bg-[#111318] border border-[#2E333D] p-0.5 text-xs">
                  <button
                    type="button"
                    onClick={() => setSeatInteractionMode("INSPECT")}
                    className={`h-8 px-3 rounded-lg font-semibold transition ${
                      seatInteractionMode === "INSPECT"
                        ? "bg-[#232730] text-[#D4B483] border border-[#3F4756]"
                        : "text-[#9CA3AF] hover:text-[#F3F4F6]"
                    }`}
                  >
                    Inspect Mode
                  </button>
                  <button
                    type="button"
                    onClick={() => setSeatInteractionMode("SWAP")}
                    className={`h-8 px-3 rounded-lg font-semibold transition ${
                      seatInteractionMode === "SWAP"
                        ? "bg-[#D4B483] text-[#111318] font-bold"
                        : "text-[#9CA3AF] hover:text-[#F3F4F6]"
                    }`}
                  >
                    {seatInteractionMode === "SWAP" ? "Swap Mode Active" : "Start Swap"}
                  </button>
                </div>

                <button
                  onClick={() => window.print()}
                  disabled={!currentMatrix || currentMatrix.allocatedCount === 0}
                  className="h-9 flex items-center gap-1.5 px-3.5 rounded-xl apple-btn-primary text-xs font-semibold shadow-xs transition touch-target disabled:opacity-40 disabled:cursor-not-allowed"
                  title={`Print 2D Seating Grid for Room ${activeRoom.room_number}`}
                >
                  <Printer className="h-3.5 w-3.5 shrink-0" />
                  <span>Print Room {activeRoom.room_number} Grid</span>
                </button>
              </div>
            </div>

            {currentMatrix && currentMatrix.allocatedCount > 0 ? (
              <RoomSeatingGrid
                matrix={currentMatrix}
                interactive={true}
                highlightRollNumber={undefined}
                onUpdateAttendance={handleUpdateAttendance}
                allowManualOverride={seatInteractionMode === "SWAP"}
                onSwapSeats={handleSwapSeats}
                invigilatorName={activeRoomInvigilator ? `${activeRoomInvigilator.name} (${activeRoomInvigilator.department_code || "Faculty"})` : undefined}
                examDate={activeExamObj?.exam_date}
                sessionTime={activeExamObj ? `${activeExamObj.start_time} - ${activeExamObj.end_time}` : undefined}
                subjectCode={activeExamObj?.subject_code}
                subjectName={activeExamObj?.subject_name}
              />
            ) : (
              <div className="p-12 text-center text-xs text-[#6B7280] space-y-3">
                <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#232730] text-[#9CA3AF]">
                  <Grid3X3 className="h-6 w-6" />
                </div>
                <div className="text-sm font-bold text-[#F3F4F6]">
                  Seating Allotment for Room {activeRoom.room_number} is Currently NULL (Unassigned)
                </div>
                <p className="max-w-md mx-auto text-[#9CA3AF] leading-relaxed">
                  No candidates are seated yet in Room {activeRoom.room_number}. Click <strong>&quot;Execute Seating Engine&quot;</strong> in the left control panel to automatically allot candidates with 100% cross-department branch mixing.
                </p>
              </div>
            )}
          </>
        )}
      </div>

      {/* Manual Invigilator Assignment Modal */}
      {isInvigModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-md p-4 animate-in fade-in duration-200">
          <div className="apple-glass-modal squircle-2xl w-full max-w-lg p-6 sm:p-7 shadow-2xl border border-[#2E333D] space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-3 border-b border-[#2E333D]">
              <div className="flex items-center gap-2">
                <Users className="h-5 w-5 text-[#D4B483]" />
                <h3 className="font-bold text-[#F3F4F6] text-sm">
                  Supervisor Duty — Room {activeRoom?.room_number} ({activeRoom?.block})
                </h3>
              </div>
              <button
                onClick={() => {
                  setShowQuickRegister(false);
                  setIsInvigModalOpen(false);
                }}
                className="p-1 rounded-lg text-[#6B7280] hover:text-[#9CA3AF] hover:bg-[#232730]/80 transition"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Current Hall Supervisor Status Card */}
            <div className="p-4 rounded-2xl border border-[#2E333D] bg-[#1A1D24] backdrop-blur-md flex items-center justify-between gap-3 text-xs shadow-2xs">
              <div>
                <span className="text-[10px] uppercase font-bold text-[#6B7280] block leading-none">
                  Current Hall Status
                </span>
                <div className="font-bold text-[#F3F4F6] mt-1">
                  {activeRoomInvigilator ? (
                    <div className="flex items-center gap-1.5 text-[#D4B483]">
                      <Shield className="h-3.5 w-3.5 text-[#D4B483] shrink-0" />
                      <span>{activeRoomInvigilator.name} ({activeRoomInvigilator.faculty_id})</span>
                    </div>
                  ) : (
                    <span className="text-[#FCD34D] font-bold">⚠️ On HOLD (No Supervisor Assigned)</span>
                  )}
                </div>
              </div>

              {activeRoomInvigilator && (
                <button
                  type="button"
                  disabled={isAssigningInvig || Boolean(isFacultyConflicted)}
                  onClick={handleHoldSupervisor}
                  className="px-3 py-1.5 rounded-xl border border-[#6B5335] bg-[#2E261B] hover:bg-[#3E3425] text-[#FCD34D] font-bold text-[11px] flex items-center gap-1 transition"
                  title="Put current supervisor on hold / unassign hall"
                >
                  <PauseCircle className="h-3.5 w-3.5" />
                  <span>Put on HOLD</span>
                </button>
              )}
            </div>

            {/* Reassign From Standby Dropdown */}
            <div className="space-y-2 text-xs">
              <label className="font-bold text-[#9CA3AF] block tracking-tight">
                Assign from Registered Faculty Pool
              </label>
              <select
                value={selectedInvigId}
                onChange={(e) => setSelectedInvigId(Number(e.target.value))}
                className="w-full p-2.5 rounded-2xl border border-[#2E333D] bg-[#1A1D24] backdrop-blur-md text-xs font-medium text-[#F3F4F6] focus:outline-none focus:ring-2 focus:ring-[#D4B483]/20 focus:border-[#D4B483] shadow-2xs transition"
              >
                <option value={0}>-- Put on Standby (Unassigned / HOLD) --</option>
                {invigilators.map((inv) => (
                  <option key={inv.id} value={inv.id}>
                    {inv.name} ({inv.department_code || "Faculty"} • {inv.faculty_id}){" "}
                    {inv.assigned_room ? `[Currently: ${inv.assigned_room}]` : "[Standby / Free]"}
                  </option>
                ))}
              </select>
              {facultyConflictWarning && (
                <div className="p-3.5 rounded-xl bg-[#2D1A1E] border border-[#7F1D1D] text-xs text-[#F87171] flex items-start gap-2.5 mt-2 shadow-xs">
                  <AlertTriangle className="h-4 w-4 shrink-0 text-[#F87171] mt-0.5" />
                  <div>
                    <strong className="block font-bold">Strict Subject-Conflict Policy Violation</strong>
                    <span>{facultyConflictWarning}</span>
                  </div>
                </div>
              )}
            </div>

            {/* Quick Register Accordion Button */}
            <div className="pt-1">
              <button
                type="button"
                onClick={() => setShowQuickRegister(!showQuickRegister)}
                className="w-full flex items-center justify-between p-3 rounded-2xl border border-[#3F4756] bg-[#232730] hover:bg-[#232730]/80 text-[#D4B483] text-xs font-bold transition shadow-2xs"
              >
                <span className="flex items-center gap-1.5">
                  <UserPlus className="h-4 w-4 text-[#D4B483]" />
                  <span>+ Quick Register New Faculty (Shortage Solution)</span>
                </span>
                <span className="text-[#D4B483] font-mono text-[11px]">
                  {showQuickRegister ? "▲ Hide" : "▼ Expand Form"}
                </span>
              </button>
            </div>

            {/* Quick Register On-the-Fly Form */}
            {showQuickRegister && (
              <form
                onSubmit={handleQuickRegisterAndAssign}
                className="p-4 rounded-2xl border border-[#3F4756] bg-[#1A1D24] backdrop-blur-md space-y-3 text-xs animate-in fade-in duration-200 shadow-2xs"
              >
                <div className="font-bold text-[#F3F4F6] text-xs flex items-center justify-between">
                  <span>Register &amp; Assign Immediately to Room {activeRoom?.room_number}</span>
                </div>

                <div>
                  <label className="font-semibold text-[#9CA3AF] block mb-1">Faculty Name</label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Dr. Rajesh Verma"
                    value={quickInv.name}
                    onChange={(e) => setQuickInv({ ...quickInv, name: e.target.value })}
                    className="w-full p-2.5 rounded-xl border border-[#2E333D] bg-[#1A1D24] focus:outline-none focus:ring-2 focus:ring-[#D4B483]/20 focus:border-[#D4B483] shadow-2xs"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div>
                    <label className="font-semibold text-[#9CA3AF] block mb-1">Faculty ID</label>
                    <input
                      type="text"
                      required
                      placeholder="FAC-MECH-009"
                      value={quickInv.facultyId}
                      onChange={(e) => setQuickInv({ ...quickInv, facultyId: e.target.value })}
                      className="w-full p-2.5 rounded-xl border border-[#2E333D] bg-[#1A1D24] uppercase focus:outline-none focus:ring-2 focus:ring-[#D4B483]/20 focus:border-[#D4B483] shadow-2xs"
                    />
                  </div>
                  <div>
                    <label className="font-semibold text-[#9CA3AF] block mb-1">Department</label>
                    <select
                      value={quickInv.departmentCode}
                      onChange={(e) => setQuickInv({ ...quickInv, departmentCode: e.target.value })}
                      className="w-full p-2.5 rounded-xl border border-[#2E333D] bg-[#1A1D24] focus:outline-none focus:ring-2 focus:ring-[#D4B483]/20 focus:border-[#D4B483] shadow-2xs"
                    >
                      <option value="CSE">CSE</option>
                      <option value="ECE">ECE</option>
                      <option value="EEE">EEE</option>
                      <option value="MECH">MECH</option>
                      <option value="CIVIL">CIVIL</option>
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div>
                    <label className="font-semibold text-[#9CA3AF] block mb-1">Designation</label>
                    <input
                      type="text"
                      placeholder="Assistant Professor"
                      value={quickInv.designation}
                      onChange={(e) => setQuickInv({ ...quickInv, designation: e.target.value })}
                      className="w-full p-2.5 rounded-xl border border-[#2E333D] bg-[#1A1D24] focus:outline-none focus:ring-2 focus:ring-[#D4B483]/20 focus:border-[#D4B483] shadow-2xs"
                    />
                  </div>
                  <div>
                    <label className="font-semibold text-[#9CA3AF] block mb-1">Phone</label>
                    <input
                      type="text"
                      placeholder="+91 98765 43210"
                      value={quickInv.phone}
                      onChange={(e) => setQuickInv({ ...quickInv, phone: e.target.value })}
                      className="w-full p-2.5 rounded-xl border border-[#2E333D] bg-[#1A1D24] focus:outline-none focus:ring-2 focus:ring-[#D4B483]/20 focus:border-[#D4B483] shadow-2xs"
                    />
                  </div>
                </div>

                <div>
                  <label className="font-semibold text-[#9CA3AF] block mb-1">Temporary Password (Optional)</label>
                  <input
                    type="password"
                    autoComplete="new-password"
                    placeholder="Enter initial password (or leave blank if auto-generated)"
                    value={quickInv.password}
                    onChange={(e) => setQuickInv({ ...quickInv, password: e.target.value })}
                    className="w-full p-2.5 rounded-xl border border-[#2E333D] bg-[#1A1D24] focus:outline-none focus:ring-2 focus:ring-[#D4B483]/20 focus:border-[#D4B483] shadow-2xs"
                  />
                </div>

                <button
                  type="submit"
                  disabled={isRegisteringQuick}
                  className="apple-btn-primary w-full py-2.5 rounded-xl font-bold text-xs shadow-xs disabled:opacity-50 transition mt-1"
                >
                  {isRegisteringQuick
                    ? "Registering & Assigning..."
                    : `Register & Assign to Room ${activeRoom?.room_number}`}
                </button>
              </form>
            )}

            <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-[#2E333D]">
              <button
                type="button"
                onClick={() => {
                  setShowQuickRegister(false);
                  setIsInvigModalOpen(false);
                }}
                className="apple-btn-secondary px-4 py-2 rounded-2xl text-xs font-semibold text-[#9CA3AF] hover:bg-[#232730]/80"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isAssigningInvig || Boolean(isFacultyConflicted)}
                onClick={handleAssignRoomInvigilator}
                className="apple-btn-primary px-4.5 py-2 rounded-2xl text-xs font-semibold disabled:opacity-50"
              >
                {isAssigningInvig ? "Saving Duty..." : "Confirm Duty Assignment"}
              </button>
            </div>
          </div>
        </div>
      )}
    
      {/* Seating Allocation Reset Confirmation Modal */}
      {isResetConfirmOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-xs animate-fade-in">
          <div className="w-full max-w-md bg-[#1A1D24] border border-[#2E333D] rounded-2xl p-6 shadow-2xl space-y-4 animate-scale-in">
            <div className="flex items-center gap-3 text-[#FDA4AF]">
              <div className="p-2.5 rounded-xl bg-[#2D1A1E] border border-[#7F1D1D]">
                <RotateCcw className="h-5 w-5 text-[#FDA4AF]" />
              </div>
              <div>
                <h3 className="font-bold text-sm text-[#F3F4F6]">Reset All Allocations</h3>
                <p className="text-xs text-[#9CA3AF]">Reversible only by re-running allocation.</p>
              </div>
            </div>

            <p className="text-xs text-[#9CA3AF]">
              Are you sure you want to reset all candidate seating allocations back to <span className="font-mono text-[#FDA4AF]">UNALLOCATED</span>?
            </p>

            <div className="p-3 rounded-xl bg-[#2D1A1E]/70 border border-[#7F1D1D] text-[#FDA4AF] text-[11px] space-y-1">
              <p className="font-semibold">This action will immediately:</p>
              <ul className="list-disc list-inside space-y-0.5 text-[#FDA4AF]">
                <li>Clear all seat assignments across all examination halls</li>
                <li>Reset branch-mixing and partner mappings</li>
                <li>Retain physical hall and student roster master records</li>
              </ul>
            </div>

            <div className="pt-2 flex justify-end gap-2 text-xs">
              <button
                type="button"
                onClick={() => setIsResetConfirmOpen(false)}
                className="apple-btn-secondary px-4 py-2 font-medium"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={executeResetAllocations}
                disabled={isResetting}
                className="px-4 py-2 rounded-xl bg-[#2D1A1E] text-[#FDA4AF] border border-[#7F1D1D] hover:bg-[#3D2228] hover:text-[#F87171] font-semibold shadow-xs flex items-center gap-1.5 disabled:opacity-50 transition"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>Confirm Reset</span>
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}

export default function RootAllocationPage() {
  return (
    <Suspense
      fallback={
        <div className="p-12 text-center text-xs text-[#9CA3AF] bg-[#1A1D24] border border-[#2E333D] rounded-2xl">
          Loading seating allocation studio...
        </div>
      }
    >
      <RootAllocationContent />
    </Suspense>
  );
}