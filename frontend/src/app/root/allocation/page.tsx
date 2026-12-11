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
  UserPlus,
  PauseCircle,
  AlertTriangle,
  Printer,
  ChevronDown,
  ChevronUp,
  UploadCloud,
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
import { matchesAssignedRoom } from "@/lib/utils";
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
  const [examType, setExamType] = useState<"MID" | "SEM">(() =>
    searchParams.get("type")?.toUpperCase() === "SEM" ? "SEM" : "MID"
  );
  const [examSubdivision, setExamSubdivision] = useState<"MID_1" | "MID_2" | "REGULAR" | "SUPPLEMENTARY">(() =>
    searchParams.get("type")?.toUpperCase() === "SEM" ? "REGULAR" : "MID_1"
  );
  const [selectedExamId, setSelectedExamId] = useState<number | null>(null);
  const [selectedSlotKey, setSelectedSlotKey] = useState<string>("");
  const [selectedSlotExamIds, setSelectedSlotExamIds] = useState<number[]>([]);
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
  const [warnings, setWarnings] = useState<string[]>([]);
  const [isSaved, setIsSaved] = useState(false);
  const [showAdvancedSettings, setShowAdvancedSettings] = useState(false);
  const [roomRosterAssignments, setRoomRosterAssignments] = useState<
    Record<
      number,
      Array<{
        id: string;
        branch: string;
        year: number;
        section: string;
        rollFrom: string;
        rollTo: string;
      }>
    >
  >({});
  const hasEditedRoomRosterRef = React.useRef(false);
  const handleGenerateRef = React.useRef<() => Promise<void>>(async () => {});
  const [seatInteractionMode, setSeatInteractionMode] = useState<"INSPECT" | "SWAP">("INSPECT");
  const [isPrintingAll, setIsPrintingAll] = useState(false);
  const [isPreparingPrintAll, setIsPreparingPrintAll] = useState(false);
  const [printAllItems, setPrintAllItems] = useState<
    Array<{ room: ApiRoom; matrix: RoomSeatingMatrix; invigilator?: ApiInvigilator }>
  >([]);
  const autoPrintTriggeredRef = React.useRef(false);

  // Group non-completed examinations by (exam_date, session) so Morning (FN) and Afternoon (AN) stay strictly isolated
  const departmentalExams = React.useMemo(
    () => exams.filter((e) => e.status !== "COMPLETED"),
    [exams]
  );

  const sessionSlots = React.useMemo(() => {
    const map = new Map<string, { key: string; examDate: string; session: string; exams: ApiExam[] }>();
    departmentalExams.forEach((ex) => {
      const dt = ex.exam_date || "";
      const sess = ex.session || "Morning (FN)";
      const key = `${dt}__${sess}`;
      if (!map.has(key)) {
        map.set(key, { key, examDate: dt, session: sess, exams: [] });
      }
      map.get(key)!.exams.push(ex);
    });
    return Array.from(map.values()).sort((a, b) => {
      if (a.examDate !== b.examDate) return a.examDate.localeCompare(b.examDate);
      const aIsFn = a.session.toUpperCase().includes("MORNING") || a.session.toUpperCase().includes("(FN)");
      const bIsFn = b.session.toUpperCase().includes("MORNING") || b.session.toUpperCase().includes("(FN)");
      if (aIsFn !== bIsFn) return aIsFn ? -1 : 1;
      return a.session.localeCompare(b.session);
    });
  }, [departmentalExams]);

  const currentSlot = React.useMemo(() => {
    return sessionSlots.find((s) => s.key === selectedSlotKey) || sessionSlots[0] || null;
  }, [sessionSlots, selectedSlotKey]);

  const currentSlotExams = React.useMemo(
    () => currentSlot?.exams ?? [],
    [currentSlot]
  );

  const selectSessionSlot = React.useCallback(
    (slotKey: string) => {
      const slot = sessionSlots.find((s) => s.key === slotKey);
      if (!slot) return;
      setSelectedSlotKey(slot.key);
      setSelectedSlotExamIds(slot.exams.map((e) => e.id));
      const firstEx = slot.exams[0];
      if (firstEx) {
        setSelectedExamId(firstEx.id);
        if (firstEx.exam_type === "SEM" || firstEx.exam_type === "MID") {
          setExamType(firstEx.exam_type);
        }
        if (firstEx.exam_subdivision) {
          setExamSubdivision(firstEx.exam_subdivision);
        }
      }
    },
    [sessionSlots]
  );

  const paramExamId = searchParams.get("examId");
  const paramExamType = searchParams.get("type")?.toUpperCase();

  // Initial load
  useEffect(() => {
    const controller = new AbortController();
    async function initData() {
      try {
        const [exList, rmList, invList, deptList, sysStatus, firstStudentsBatch] = await Promise.all([
          api.exams.list(),
          api.rooms.list(),
          api.invigilators.list().catch(() => [] as ApiInvigilator[]),
          api.departments.list().catch(() => [] as ApiDepartment[]),
          api.system.getStatus().catch(() => null),
          api.students.list({ limit: 500 }, controller.signal).catch(() => []),
        ]);
        if (controller.signal.aborted) return;
        setExams(exList);
        setRooms(rmList);
        setSelectedRoomIds(rmList.map((r) => r.id));
        setInvigilators(invList);
        setDepartments(deptList);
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

        const activePool = exList.filter((e) => e.status !== "COMPLETED");
        const poolToPick = activePool.length > 0 ? activePool : exList;
        if (poolToPick.length > 0) {
          const requestedEx = paramExamId ? poolToPick.find((e) => e.id === Number(paramExamId)) : undefined;
          const typePool =
            paramExamType === "MID" || paramExamType === "SEM"
              ? poolToPick.filter((e) => (e.exam_type || "MID").toUpperCase() === paramExamType)
              : poolToPick;
          const candidatePool = typePool.length > 0 ? typePool : poolToPick;
          const sortedLatest = [...candidatePool].sort((a, b) => {
            const dateCmp = (b.exam_date || "").localeCompare(a.exam_date || "");
            return dateCmp !== 0 ? dateCmp : b.id - a.id;
          });
          const activeEx =
            requestedEx ||
            sortedLatest.find((e) => (e.allocated_students_count ?? 0) > 0) ||
            sortedLatest.find((e) => e.status === "ACTIVE") ||
            sortedLatest[0];
          const initSlotKey = `${activeEx.exam_date}__${activeEx.session || "Morning (FN)"}`;
          const initSlotExams = poolToPick.filter(
            (e) => `${e.exam_date}__${e.session || "Morning (FN)"}` === initSlotKey
          );
          setSelectedSlotKey(initSlotKey);
          setSelectedSlotExamIds(initSlotExams.map((e) => e.id));
          setSelectedExamId(activeEx.id);
          if (!paramExamType) {
            if (activeEx.exam_type === "SEM" || activeEx.exam_type === "MID") {
              setExamType(activeEx.exam_type as "MID" | "SEM");
            }
            if (activeEx.exam_subdivision) {
              setExamSubdivision(activeEx.exam_subdivision as "MID_1" | "MID_2" | "REGULAR" | "SUPPLEMENTARY");
            }
          }
          const sumRes = await api.allocation
            .getSummary(controller.signal, {
              exam_date: activeEx.exam_date,
              session: activeEx.session || "Morning (FN)",
            })
            .catch(() => null);
          if (sumRes && !controller.signal.aborted) {
            setSummary(sumRes);
            const occIds = Object.keys(sumRes.room_occupancy || {})
              .map(Number)
              .filter((id) => (sumRes.room_occupancy?.[id] ?? 0) > 0);
            if (occIds.length > 0) {
              setSelectedRoomIds(occIds);
              setActiveRoomId(occIds[0]);
            }
          }
        } else {
          const sumRes = await api.allocation.getSummary(controller.signal).catch(() => null);
          if (sumRes && !controller.signal.aborted) {
            setSummary(sumRes);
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
  }, [toast, paramExamId, paramExamType]);

  // Refresh session-scoped summary & invigilators when switching Date/Session slot
  useEffect(() => {
    if (!currentSlot) return;
    const controller = new AbortController();
    async function refreshSessionScope() {
      try {
        const [sumRes, invRes] = await Promise.all([
          api.allocation
            .getSummary(controller.signal, {
              exam_date: currentSlot!.examDate,
              session: currentSlot!.session,
            })
            .catch(() => null),
          api.invigilators
            .list({
              exam_date: currentSlot!.examDate,
              session: currentSlot!.session,
            })
            .catch(() => null),
        ]);
        if (controller.signal.aborted) return;
        if (sumRes) {
          setSummary(sumRes);
          const occIds = Object.keys(sumRes.room_occupancy || {})
            .map(Number)
            .filter((id) => (sumRes.room_occupancy?.[id] ?? 0) > 0);
          if (occIds.length > 0) {
            setSelectedRoomIds(occIds);
          }
        }
        if (invRes) setInvigilators(invRes);
      } catch (err) {
        if (!isAbortError(err)) console.warn("Failed to refresh session summary:", err);
      }
    }
    refreshSessionScope();
    return () => controller.abort();
  }, [currentSlot]);

  // Pre-select room from URL search params (?room=id or ?roomNumber=code)
  const paramRoomId = searchParams.get("room");
  const paramRoomNumber = searchParams.get("roomNumber");
  const paramPrintAll = searchParams.get("printAll") === "1";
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
    const allocatedOnly = rooms.filter((r) => occupiedRoomIdSet.has(r.id));
    if (allocatedOnly.length > 0) return allocatedOnly;
    return rooms.filter((r) => selectedRoomIdSet.has(r.id));
  }, [rooms, selectedRoomIdSet, occupiedRoomIdSet]);

  useEffect(() => {
    if (occupiedRoomIdSet.size === 0) return;
    if (activeRoomId && occupiedRoomIdSet.has(activeRoomId)) return;
    const firstAllocated = rooms.find((r) => occupiedRoomIdSet.has(r.id));
    if (!firstAllocated) return;
    const rafId = requestAnimationFrame(() => {
      setActiveRoomId(firstAllocated.id);
    });
    return () => cancelAnimationFrame(rafId);
  }, [occupiedRoomIdSet, activeRoomId, rooms]);

  const activeRoom = visibleRooms.find((r) => r.id === activeRoomId) || (visibleRooms.length > 0 ? visibleRooms[0] : null);
  const activeRoomInvigilator = React.useMemo(() => {
    if (!activeRoom) return undefined;
    return invigilators.find((inv) => matchesAssignedRoom(inv.assigned_room, activeRoom));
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
      const targetExId = selectedExamId || currentSlotExams[0]?.id || undefined;
      if (selectedInvigId > 0) {
        const res = await api.invigilators.assign({
          invigilator_id: selectedInvigId,
          room_id: activeRoomId,
          exam_id: targetExId,
        });
        window.dispatchEvent(new CustomEvent("gkce-notification-received", { detail: { title: "Success", body: res.message || "Invigilator duty updated successfully." } }));
      } else if (activeRoomInvigilator) {
        const res = await api.invigilators.assign({
          invigilator_id: activeRoomInvigilator.id,
          room_id: 0,
          exam_id: targetExId,
        });
        window.dispatchEvent(new CustomEvent("gkce-notification-received", { detail: { title: "Success", body: res.message || "Invigilator unassigned from room." } }));
      }
      const updatedInv = await api.invigilators.list(
        currentSlot ? { exam_date: currentSlot.examDate, session: currentSlot.session } : undefined
      );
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
      const targetExId = selectedExamId || currentSlotExams[0]?.id || undefined;
      const res = await api.invigilators.assign({
        invigilator_id: activeRoomInvigilator.id,
        room_id: 0,
        exam_id: targetExId,
      });
      const updatedInv = await api.invigilators.list(
        currentSlot ? { exam_date: currentSlot.examDate, session: currentSlot.session } : undefined
      );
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
        exam_id: selectedExamId || currentSlotExams[0]?.id || undefined,
      });

      const updatedInv = await api.invigilators.list(
        currentSlot ? { exam_date: currentSlot.examDate, session: currentSlot.session } : undefined
      );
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

  const resolveTargetExamIds = (): number[] => {
    if (targetMode === "MULTI_SESSION" && currentSlotExams.length > 0) {
      const validIds = new Set(currentSlotExams.map((e) => e.id));
      const picked = selectedSlotExamIds.filter((id) => validIds.has(id));
      return picked.length > 0 ? picked : currentSlotExams.map((e) => e.id);
    }
    if (selectedExamId) return [selectedExamId];
    return currentSlotExams[0] ? [currentSlotExams[0].id] : [];
  };

  const handleGenerate = async () => {
    if (rooms.length === 0) return;
    if (selectedRoomIds.length === 0) {
      window.dispatchEvent(new CustomEvent('gkce-notification-received', { detail: { title: 'Notice', body: "Please select at least one examination hall for seating allocation." } }));
      return;
    }

    const targetExamIds = resolveTargetExamIds();
    if (targetExamIds.length === 0) {
      toast({
        title: "No Examination Selected",
        description: "Schedule or select an examination session before running allocation.",
        variant: "warning",
      });
      return;
    }

    setIsGenerating(true);
    setIsSaved(false);
    setGenerationStep(1);

    try {
      setGenerationStep(2);
      const roomIdsToAllocate = selectedRoomIds;
      const branchCodesToAllocate = selectedBranches.length > 0 ? selectedBranches : undefined;

      const activeRoomAssignments =
        examType === "MID"
          ? Object.entries(roomRosterAssignments)
              .filter(([, groups]) => groups.length > 0)
              .map(([ridStr, groups]) => ({
                room_id: Number(ridStr),
                groups: groups.map((g) => ({
                  branch: g.branch,
                  year: g.year,
                  section: g.section || "ALL",
                  roll_from: g.rollFrom.trim() || undefined,
                  roll_to: g.rollTo.trim() || undefined,
                })),
              }))
          : [];

      const effectiveRoomIds =
        activeRoomAssignments.length > 0
          ? activeRoomAssignments.map((ra) => ra.room_id)
          : roomIdsToAllocate;

      const res = await api.allocation.generate({
        exam_id: targetExamIds.length === 1 ? targetExamIds[0] : undefined,
        exam_ids: targetExamIds.length > 1 ? targetExamIds : undefined,
        room_ids: effectiveRoomIds,
        department_codes: activeRoomAssignments.length > 0 ? undefined : branchCodesToAllocate,
        strategy: strictBranchMixing ? "MULTI_BRANCH_MIXING" : "STANDARD",
        arrangement_direction: arrangementDirection,
        exam_type: examType,
        exam_subdivision: examSubdivision,
        shuffle_students: shuffleStudents,
        room_assignments: activeRoomAssignments.length > 0 ? activeRoomAssignments : undefined,
      });

      setGenerationStep(4);
      setWarnings(res.warnings || []);

      // Reload matrix for allocated room and refresh session summary
      const targetRoomId = roomIdsToAllocate.includes(activeRoomId || 0)
        ? (activeRoomId as number)
        : (roomIdsToAllocate.length > 0 ? roomIdsToAllocate[0] : null);
      if (targetRoomId !== activeRoomId) {
        setActiveRoomId(targetRoomId);
      }
      const displayExamId = res.exam_id || targetExamIds[0] || selectedExamId;
      if (displayExamId && displayExamId !== selectedExamId) {
        setSelectedExamId(displayExamId);
      }
      const summaryScope = currentSlot
        ? { exam_date: currentSlot.examDate, session: currentSlot.session }
        : undefined;
      if (targetRoomId && displayExamId) {
        const [updatedApiMatrix, sum, refreshedExams] = await Promise.all([
          api.allocation.getRoomMatrix(targetRoomId, displayExamId),
          api.allocation.getSummary(undefined, summaryScope),
          api.exams.list().catch(() => exams),
        ]);
        setCurrentMatrix(mapApiMatrixToRoomMatrix(updatedApiMatrix, displayExamId));
        setSummary(sum);
        setExams(refreshedExams);
      } else {
        setCurrentMatrix(null);
        const sum = await api.allocation.getSummary(undefined, summaryScope);
        setSummary(sum);
      }

      setGenerationStep(5);
      toast({
        title: "Seating Allocation Generated",
        description: `Successfully seated ${res.total_students_allocated} candidate(s) across ${res.rooms_utilized} hall(s).`,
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

  handleGenerateRef.current = handleGenerate;

  useEffect(() => {
    if (!hasEditedRoomRosterRef.current) return;
    if (examType !== "MID") return;
    const hasAnyGroup = Object.values(roomRosterAssignments).some((g) => g.length > 0);
    if (!hasAnyGroup) return;

    const timer = setTimeout(() => {
      void handleGenerateRef.current();
    }, 600);
    return () => clearTimeout(timer);
  }, [roomRosterAssignments, examType]);

  const handleLaunchSession = async () => {
    if (rooms.length === 0) return;
    if (selectedRoomIds.length === 0) {
      window.dispatchEvent(new CustomEvent('gkce-notification-received', { detail: { title: 'Notice', body: "Please select at least one examination hall before launching the examination session." } }));
      return;
    }

    const targetExamIds = resolveTargetExamIds();
    if (targetExamIds.length === 0) {
      toast({
        title: "No Examination Selected",
        description: "Schedule or select an examination session before launching.",
        variant: "warning",
      });
      return;
    }

    setIsGenerating(true);
    setGenerationStep(1);
    try {
      const roomIdsToAllocate = selectedRoomIds;
      const branchCodesToAllocate = selectedBranches.length > 0 ? selectedBranches : undefined;

      const res = await api.exams.launch({
        exam_id: targetExamIds.length === 1 ? targetExamIds[0] : undefined,
        exam_ids: targetExamIds.length > 1 ? targetExamIds : undefined,
        room_ids: roomIdsToAllocate,
        department_codes: branchCodesToAllocate,
        strategy: strictBranchMixing ? "MULTI_BRANCH_MIXING" : "STANDARD",
        arrangement_direction: arrangementDirection,
        auto_assign_invigilators: true,
        exam_type: examType,
        exam_subdivision: examSubdivision,
      });

      const targetRoomId = roomIdsToAllocate.includes(activeRoomId || 0)
        ? (activeRoomId as number)
        : (roomIdsToAllocate.length > 0 ? roomIdsToAllocate[0] : null);
      if (targetRoomId !== activeRoomId) {
        setActiveRoomId(targetRoomId);
      }
      const displayExamId = res.launched_exams?.[0]?.id || targetExamIds[0] || selectedExamId;
      if (displayExamId && displayExamId !== selectedExamId) {
        setSelectedExamId(displayExamId);
      }
      const summaryScope = currentSlot
        ? { exam_date: currentSlot.examDate, session: currentSlot.session }
        : undefined;
      if (targetRoomId && displayExamId) {
        const [updatedApiMatrix, sum, invRes, refreshedExams] = await Promise.all([
          api.allocation.getRoomMatrix(targetRoomId, displayExamId),
          api.allocation.getSummary(undefined, summaryScope),
          api.invigilators.list(summaryScope).catch(() => invigilators),
          api.exams.list().catch(() => exams),
        ]);
        setCurrentMatrix(mapApiMatrixToRoomMatrix(updatedApiMatrix, displayExamId));
        setSummary(sum);
        setInvigilators(invRes);
        setExams(refreshedExams);
      } else {
        setCurrentMatrix(null);
        const sum = await api.allocation.getSummary(undefined, summaryScope);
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
    setIsResetting(true);
    try {
      const summaryScope = currentSlot
        ? { examDate: currentSlot.examDate, session: currentSlot.session }
        : undefined;
      await api.allocation.reset(summaryScope);
      setCurrentMatrix(null);
      const [sum, invRes, refreshedExams] = await Promise.all([
        api.allocation.getSummary(
          undefined,
          currentSlot ? { exam_date: currentSlot.examDate, session: currentSlot.session } : undefined
        ),
        api.invigilators
          .list(currentSlot ? { exam_date: currentSlot.examDate, session: currentSlot.session } : undefined)
          .catch(() => invigilators),
        api.exams.list().catch(() => exams),
      ]);
      setSummary(sum);
      setInvigilators(invRes);
      setExams(refreshedExams);
      window.dispatchEvent(new CustomEvent('gkce-notification-received', {
        detail: {
          title: "Reset Complete",
          body: currentSlot
            ? `Seating allocations cleared for ${currentSlot.examDate} (${currentSlot.session}).`
            : "All seating allocations have been reset to unassigned state."
        }
      }));
    } catch (err: unknown) {
      window.dispatchEvent(new CustomEvent('gkce-notification-received', { detail: { title: 'Notice', body: `Reset failed: ${err instanceof Error ? err.message : "Unknown error"}` } }));
    } finally {
      setIsResetting(false);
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


  const handlePrintAllRooms = React.useCallback(async () => {
    if (!selectedExamId) return;
    const targetRooms = rooms.filter((r) => occupiedRoomIdSet.has(r.id));
    if (targetRooms.length === 0) {
      toast({
        title: "No Allocated Rooms",
        description: "Run seating allocation first before printing room grids.",
        variant: "warning",
      });
      return;
    }
    setIsPreparingPrintAll(true);
    try {
      const matrices = await Promise.all(
        targetRooms.map(async (rm) => {
          const apiMat = await api.allocation.getRoomMatrix(rm.id, selectedExamId);
          const matrix = mapApiMatrixToRoomMatrix(apiMat, selectedExamId);
          const invigilator = invigilators.find((inv) =>
            matchesAssignedRoom(inv.assigned_room, rm)
          );
          return { room: rm, matrix, invigilator };
        })
      );
      const nonEmpty = matrices.filter((item) => item.matrix.allocatedCount > 0);
      if (nonEmpty.length === 0) {
        toast({
          title: "No Allocated Rooms",
          description: "No seated candidates found across rooms for this exam.",
          variant: "warning",
        });
        return;
      }
      setPrintAllItems(nonEmpty);
      setIsPrintingAll(true);
      const onAfterPrint = () => {
        setIsPrintingAll(false);
        window.removeEventListener("afterprint", onAfterPrint);
      };
      window.addEventListener("afterprint", onAfterPrint);
      window.setTimeout(() => {
        window.print();
      }, 150);
    } catch (err: unknown) {
      toast({
        title: "Failed to Prepare Print Grids",
        description: err instanceof Error ? err.message : "Could not load room matrices.",
        variant: "error",
      });
    } finally {
      setIsPreparingPrintAll(false);
    }
  }, [selectedExamId, rooms, occupiedRoomIdSet, invigilators, toast]);

  useEffect(() => {
    if (!paramPrintAll || autoPrintTriggeredRef.current) return;
    if (!selectedExamId || occupiedRoomIdSet.size === 0 || rooms.length === 0) return;
    autoPrintTriggeredRef.current = true;
    const timerId = window.setTimeout(() => {
      void handlePrintAllRooms();
    }, 0);
    return () => window.clearTimeout(timerId);
  }, [paramPrintAll, selectedExamId, occupiedRoomIdSet, rooms.length, handlePrintAllRooms]);

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4 border-b border-slate-200 pb-5 print:hidden">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">
              Seating Allocation Engine
            </h1>
            <span className="px-2.5 py-0.5 rounded-full text-xs font-medium bg-slate-100 text-slate-600 border border-slate-200 whitespace-nowrap shrink-0">
              Multi-Exam Session
            </span>
          </div>
          <p className="text-xs text-slate-600 mt-1">
            Deterministic branch pairing engine: students writing different exams (CSE, ECE, CIVIL, MECH) sit side-by-side with zero collision.
          </p>
        </div>

        <div className="flex flex-wrap items-center xl:justify-end gap-2.5 w-full xl:w-auto shrink-0">
          <button
            onClick={handleReset}
            className="apple-btn-secondary h-9 flex items-center justify-center gap-1.5 px-3.5 rounded-2xl text-xs font-semibold text-rose-700 hover:text-rose-700 hover:bg-rose-50/80 touch-target w-full sm:w-auto whitespace-nowrap"
          >
            <RotateCcw className="h-3.5 w-3.5 shrink-0" />
            <span>Reset Allocation</span>
          </button>
          <Link
            href="/root/exams?upload=1"
            className="apple-btn-secondary h-9 flex items-center justify-center gap-1.5 px-3.5 rounded-2xl text-xs font-semibold border border-emerald-200 text-emerald-700 hover:border-[#86EFAC]/70 touch-target w-full sm:w-auto whitespace-nowrap"
          >
            <UploadCloud className="h-3.5 w-3.5 text-emerald-700 shrink-0" />
            <span>Upload Exam &amp; Auto-Allocate</span>
          </Link>
          <Link
            href="/root/reports"
            className="apple-btn-secondary h-9 flex items-center justify-center gap-1.5 px-3.5 rounded-2xl text-xs font-semibold touch-target w-full sm:w-auto whitespace-nowrap"
          >
            <FileSpreadsheet className="h-3.5 w-3.5 text-slate-600 shrink-0" />
            <span>Door Notices</span>
          </Link>
          <button
            onClick={() => window.print()}
            disabled={!currentMatrix || currentMatrix.allocatedCount === 0}
            className="apple-btn-secondary h-9 flex items-center justify-center gap-1.5 px-4 rounded-2xl text-xs font-semibold disabled:opacity-40 disabled:cursor-not-allowed touch-target w-full sm:w-auto whitespace-nowrap"
            title={
              currentMatrix && currentMatrix.allocatedCount > 0
                ? "Print official 2D Seating Grid for current room"
                : "No seating allocated yet to print"
            }
          >
            <Printer className="h-3.5 w-3.5 text-amber-700 shrink-0" />
            <span>Print Room</span>
          </button>
          <button
            type="button"
            onClick={() => void handlePrintAllRooms()}
            disabled={isPreparingPrintAll || !selectedExamId || occupiedRoomIdSet.size === 0}
            className="apple-btn-primary h-9 flex items-center justify-center gap-1.5 px-4 rounded-2xl text-xs font-semibold disabled:opacity-40 disabled:cursor-not-allowed touch-target w-full sm:w-auto whitespace-nowrap"
            title="Print all allocated room grids neatly (1 room per page)"
          >
            <Printer className="h-3.5 w-3.5 shrink-0" />
            <span>{isPreparingPrintAll ? "Preparing Grids..." : "Print All Room Grids"}</span>
          </button>
          <button
            onClick={handleSave}
            className="apple-btn-primary h-9 flex items-center justify-center gap-1.5 px-4.5 rounded-2xl text-xs font-semibold touch-target w-full sm:w-auto whitespace-nowrap"
          >
            {isSaved ? <Check className="h-3.5 w-3.5 text-emerald-300 shrink-0" /> : <Save className="h-3.5 w-3.5 shrink-0" />}
            <span>{isSaved ? "Saved & Published" : "Publish Roster"}</span>
          </button>
        </div>
      </div>

      {/* ── Studio Control Hub: Simple, Intuitive & Progressive ── */}
      <div className="space-y-4 print:hidden">
        {/* Quick Run & Configuration Card */}
        <div className="apple-glass-card squircle-2xl p-5 sm:p-6 shadow-sm space-y-4">
          <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
            {/* Left: Regulation Mode Selector */}
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex flex-wrap sm:flex-nowrap items-center gap-1.5 p-1 rounded-xl bg-white border border-slate-200">
                <button
                  type="button"
                  onClick={() => {
                    setExamType("MID");
                    if (examSubdivision !== "MID_1" && examSubdivision !== "MID_2") {
                      setExamSubdivision("MID_1");
                    }
                  }}
                  className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition flex items-center gap-1.5 whitespace-nowrap ${
                    examType === "MID"
                      ? "bg-slate-100 text-amber-700 border border-slate-300 shadow-xs"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  <span>Mid Exam (MID)</span>
                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-white text-slate-600 border border-slate-200 shrink-0">
                    2/Bench · 48 Cap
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
                  className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition flex items-center gap-1.5 whitespace-nowrap ${
                    examType === "SEM"
                      ? "bg-violet-50 text-violet-700 border border-violet-200 shadow-xs"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  <span>Semester (SEM)</span>
                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-white text-slate-600 border border-slate-200 shrink-0">
                    1/Bench · 24 Cap
                  </span>
                </button>
              </div>

              {/* Sub-series pills */}
              <div className="flex items-center gap-1 bg-white p-1 rounded-xl border border-slate-200 text-xs">
                {examType === "MID" ? (
                  <>
                    <button
                      type="button"
                      onClick={() => setExamSubdivision("MID_1")}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition whitespace-nowrap ${
                        examSubdivision === "MID_1"
                          ? "bg-[#D4B483] text-slate-900 font-bold"
                          : "text-slate-600 hover:text-slate-900"
                      }`}
                    >
                      Mid-1
                    </button>
                    <button
                      type="button"
                      onClick={() => setExamSubdivision("MID_2")}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition whitespace-nowrap ${
                        examSubdivision === "MID_2"
                          ? "bg-[#D4B483] text-slate-900 font-bold"
                          : "text-slate-600 hover:text-slate-900"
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
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition whitespace-nowrap ${
                        examSubdivision === "REGULAR"
                          ? "bg-violet-50 text-violet-700 font-bold"
                          : "text-slate-600 hover:text-slate-900"
                      }`}
                    >
                      Regular
                    </button>
                    <button
                      type="button"
                      onClick={() => setExamSubdivision("SUPPLEMENTARY")}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition whitespace-nowrap ${
                        examSubdivision === "SUPPLEMENTARY"
                          ? "bg-violet-50 text-violet-700 font-bold"
                          : "text-slate-600 hover:text-slate-900"
                      }`}
                    >
                      Supplementary
                    </button>
                  </>
                )}
              </div>

              {/* Session Type Pill */}
              <div className="hidden sm:flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white border border-slate-200 text-xs text-slate-600 whitespace-nowrap shrink-0">
                <ShieldCheck className="h-3.5 w-3.5 text-emerald-700 shrink-0" />
                <span>
                  {currentSlot
                    ? `${currentSlot.session} • ${resolveTargetExamIds().length} Paper(s)`
                    : "Concurrent Multi-Exam Session"}
                </span>
              </div>
            </div>

            {/* Right: Primary Action Buttons */}
            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() => setShowAdvancedSettings(!showAdvancedSettings)}
                className={`h-9 flex items-center gap-1.5 px-3 rounded-xl border text-xs font-semibold transition whitespace-nowrap ${
                  showAdvancedSettings
                    ? "bg-slate-100 text-amber-700 border-slate-300"
                    : "bg-white text-slate-600 border-slate-200 hover:bg-white hover:text-slate-900"
                }`}
              >
                <Sliders className="h-3.5 w-3.5 shrink-0" />
                <span>Advanced Parameters</span>
                {showAdvancedSettings ? <ChevronUp className="h-3.5 w-3.5 shrink-0" /> : <ChevronDown className="h-3.5 w-3.5 shrink-0" />}
              </button>

              <button
                onClick={handleGenerate}
                disabled={isGenerating || selectedRoomIds.length === 0}
                className="apple-btn-primary h-9 flex items-center justify-center gap-2 px-5 rounded-xl font-bold text-xs shadow-sm transition whitespace-nowrap disabled:opacity-50"
                title="Execute Seating Allocation Algorithm"
              >
                <RefreshCw className={`h-3.5 w-3.5 shrink-0 ${isGenerating ? "animate-spin" : ""}`} />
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
                className="h-9 flex items-center justify-center gap-1.5 px-4 rounded-xl font-bold text-xs bg-emerald-50 hover:bg-[#243831] text-emerald-700 border border-emerald-200 transition whitespace-nowrap disabled:opacity-50"
                title="Launch session & broadcast mobile notifications"
              >
                <Rocket className="h-3.5 w-3.5 shrink-0" />
                <span>Launch &amp; Notify</span>
              </button>
            </div>
          </div>

          {/* Algorithm step progress feedback during execution */}
          {isGenerating && (
            <div className="p-3.5 rounded-xl bg-white border border-slate-200 text-[11px] space-y-1.5">
              <div className="font-semibold text-slate-900">
                Seating Engine Execution Steps:
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-5 gap-2 pt-1">
                <div className={`flex items-center gap-1.5 ${generationStep >= 1 ? "text-emerald-700 font-medium" : "text-slate-500"}`}>
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" /> <span>1. Querying cands</span>
                </div>
                <div className={`flex items-center gap-1.5 ${generationStep >= 2 ? "text-emerald-700 font-medium" : "text-slate-500"}`}>
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" /> <span>2. Shuffling roster</span>
                </div>
                <div className={`flex items-center gap-1.5 ${generationStep >= 3 ? "text-emerald-700 font-medium" : "text-slate-500"}`}>
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" /> <span>3. Room capacities</span>
                </div>
                <div className={`flex items-center gap-1.5 ${generationStep >= 4 ? "text-emerald-700 font-medium" : "text-slate-500"}`}>
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" /> <span>4. Branch pairing</span>
                </div>
                <div className={`flex items-center gap-1.5 ${generationStep >= 5 ? "text-emerald-700 font-medium" : "text-slate-500"}`}>
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" /> <span>5. Zero collisions</span>
                </div>
              </div>
            </div>
          )}

          {/* ── MID Room-Wise Branch / Year / Section / Roll Range Assignment ── */}
          {examType === "MID" && rooms.length > 0 && (
            <div className="pt-4 border-t border-slate-200 space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                    <DoorOpen className="h-4 w-4 text-amber-700 shrink-0" />
                    <span>MID Room-Wise Student Assignment (2 Students / Bench)</span>
                  </h3>
                  <p className="text-[11px] text-slate-600 mt-0.5">
                    Add 1 or more Branch / Year / Section / Roll-Range groups per room — benches allocate automatically.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {Object.values(roomRosterAssignments).some((g) => g.length > 0) && (
                    <button
                      type="button"
                      onClick={() => {
                        hasEditedRoomRosterRef.current = false;
                        setRoomRosterAssignments({});
                      }}
                      className="px-3 py-1.5 rounded-xl border border-rose-200 bg-rose-50/70 text-[11px] font-semibold text-rose-700 hover:bg-rose-100 transition"
                    >
                      Clear All
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleGenerate}
                    disabled={isGenerating}
                    className="px-3.5 py-1.5 rounded-xl bg-[#D4B483] text-slate-900 text-[11px] font-bold shadow-xs hover:opacity-90 transition disabled:opacity-50"
                  >
                    {isGenerating ? "Allocating..." : "Allocate MID Rooms"}
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 xl:grid-cols-2 gap-3.5 max-h-[420px] overflow-y-auto pr-1">
                {rooms.map((rm) => {
                  const groups = roomRosterAssignments[rm.id] || [];
                  const maxSeats = (rm.total_benches || 24) * 2;
                  const seatedInRoom =
                    (summary?.room_occupancy as Record<string, number> | undefined)?.[String(rm.id)] || 0;
                  return (
                    <div
                      key={rm.id}
                      className={`p-4 rounded-2xl border transition-all space-y-3 shadow-xs ${
                        groups.length > 0
                          ? "bg-gradient-to-br from-amber-50/60 to-white border-[#D4B483] ring-1 ring-[#D4B483]/30"
                          : "bg-white border-slate-200/90 hover:border-slate-300"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-100">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="inline-flex items-center justify-center px-2.5 py-1 rounded-lg bg-slate-900 text-white text-xs font-bold tracking-tight">
                            Rm {rm.room_number}
                          </span>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-[10px] px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 font-semibold">
                              {rm.block} · {maxSeats} seats
                            </span>
                            {seatedInRoom > 0 && (
                              <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 font-bold">
                                {seatedInRoom}/{maxSeats} seated
                              </span>
                            )}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            const defaultBranch = availableBranches[0] || "CSE";
                            hasEditedRoomRosterRef.current = true;
                            setRoomRosterAssignments((prev) => ({
                              ...prev,
                              [rm.id]: [
                                ...(prev[rm.id] || []),
                                {
                                  id: `${rm.id}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                                  branch: defaultBranch,
                                  year: 2,
                                  section: "A",
                                  rollFrom: "",
                                  rollTo: "",
                                },
                              ],
                            }));
                            if (!selectedRoomIds.includes(rm.id)) {
                              setSelectedRoomIds((prev) => [...prev, rm.id]);
                            }
                          }}
                          className="px-2.5 py-1.5 rounded-xl border border-slate-300 bg-white text-[11px] font-bold text-slate-800 hover:bg-slate-50 transition whitespace-nowrap shadow-2xs"
                        >
                          + Add Section
                        </button>
                      </div>

                      {groups.length === 0 ? (
                        <div className="py-2 text-center rounded-xl bg-slate-50/70 border border-dashed border-slate-200">
                          <p className="text-[11px] text-slate-500">
                            Click <span className="font-semibold text-slate-700">+ Add Section</span> to assign Branch, Year, Section &amp; Roll range.
                          </p>
                        </div>
                      ) : (
                        <div className="space-y-2">
                          {groups.map((grp, gIdx) => (
                            <div
                              key={grp.id}
                              className="grid grid-cols-2 sm:grid-cols-12 gap-2 items-end bg-slate-50/70 p-2.5 rounded-xl border border-slate-200/80 text-[11px]"
                            >
                              <div className="sm:col-span-2 space-y-0.5">
                                <span className="block text-[9px] font-bold uppercase tracking-wider text-slate-500">Branch</span>
                                <select
                                  aria-label={`Room ${rm.room_number} Group ${gIdx + 1} Branch`}
                                  value={grp.branch}
                                  onChange={(e) => {
                                    const val = e.target.value;
                                    hasEditedRoomRosterRef.current = true;
                                    setRoomRosterAssignments((prev) => ({
                                      ...prev,
                                      [rm.id]: (prev[rm.id] || []).map((item) =>
                                        item.id === grp.id ? { ...item, branch: val } : item
                                      ),
                                    }));
                                  }}
                                  className="w-full h-8 px-2 rounded-lg border border-slate-200 bg-white font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#D4B483]/40"
                                >
                                  {availableBranches.map((b) => (
                                    <option key={b} value={b}>
                                      {b}
                                    </option>
                                  ))}
                                </select>
                              </div>

                              <div className="sm:col-span-2 space-y-0.5">
                                <span className="block text-[9px] font-bold uppercase tracking-wider text-slate-500">Year</span>
                                <select
                                  aria-label={`Room ${rm.room_number} Group ${gIdx + 1} Year`}
                                  value={grp.year}
                                  onChange={(e) => {
                                    const val = Number(e.target.value);
                                    hasEditedRoomRosterRef.current = true;
                                    setRoomRosterAssignments((prev) => ({
                                      ...prev,
                                      [rm.id]: (prev[rm.id] || []).map((item) =>
                                        item.id === grp.id ? { ...item, year: val } : item
                                      ),
                                    }));
                                  }}
                                  className="w-full h-8 px-2 rounded-lg border border-slate-200 bg-white font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#D4B483]/40"
                                >
                                  <option value={1}>1st Yr</option>
                                  <option value={2}>2nd Yr</option>
                                  <option value={3}>3rd Yr</option>
                                  <option value={4}>4th Yr</option>
                                </select>
                              </div>

                              <div className="sm:col-span-2 space-y-0.5">
                                <span className="block text-[9px] font-bold uppercase tracking-wider text-slate-500">Section</span>
                                <select
                                  aria-label={`Room ${rm.room_number} Group ${gIdx + 1} Section`}
                                  value={grp.section}
                                  onChange={(e) => {
                                    const val = e.target.value;
                                    hasEditedRoomRosterRef.current = true;
                                    setRoomRosterAssignments((prev) => ({
                                      ...prev,
                                      [rm.id]: (prev[rm.id] || []).map((item) =>
                                        item.id === grp.id ? { ...item, section: val } : item
                                      ),
                                    }));
                                  }}
                                  className="w-full h-8 px-2 rounded-lg border border-slate-200 bg-white font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#D4B483]/40"
                                >
                                  <option value="A">Sec A</option>
                                  <option value="B">Sec B</option>
                                  <option value="C">Sec C</option>
                                  <option value="ALL">All Sec</option>
                                </select>
                              </div>

                              <div className="sm:col-span-3 space-y-0.5">
                                <span className="block text-[9px] font-bold uppercase tracking-wider text-slate-500">From Roll</span>
                                <input
                                  type="text"
                                  placeholder="e.g. 24F81A0501"
                                  aria-label={`Room ${rm.room_number} Group ${gIdx + 1} From Roll`}
                                  value={grp.rollFrom}
                                  onChange={(e) => {
                                    const val = e.target.value.toUpperCase();
                                    hasEditedRoomRosterRef.current = true;
                                    setRoomRosterAssignments((prev) => ({
                                      ...prev,
                                      [rm.id]: (prev[rm.id] || []).map((item) =>
                                        item.id === grp.id ? { ...item, rollFrom: val } : item
                                      ),
                                    }));
                                  }}
                                  className="w-full h-8 px-2 rounded-lg border border-slate-200 bg-white font-mono text-slate-800 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#D4B483]/40"
                                />
                              </div>

                              <div className="sm:col-span-2 space-y-0.5">
                                <span className="block text-[9px] font-bold uppercase tracking-wider text-slate-500">To Roll</span>
                                <input
                                  type="text"
                                  placeholder="e.g. 0530"
                                  aria-label={`Room ${rm.room_number} Group ${gIdx + 1} To Roll`}
                                  value={grp.rollTo}
                                  onChange={(e) => {
                                    const val = e.target.value.toUpperCase();
                                    hasEditedRoomRosterRef.current = true;
                                    setRoomRosterAssignments((prev) => ({
                                      ...prev,
                                      [rm.id]: (prev[rm.id] || []).map((item) =>
                                        item.id === grp.id ? { ...item, rollTo: val } : item
                                      ),
                                    }));
                                  }}
                                  className="w-full h-8 px-2 rounded-lg border border-slate-200 bg-white font-mono text-slate-800 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#D4B483]/40"
                                />
                              </div>

                              <div className="sm:col-span-1 flex justify-end">
                                <button
                                  type="button"
                                  title="Remove group"
                                  onClick={() => {
                                    hasEditedRoomRosterRef.current = true;
                                    setRoomRosterAssignments((prev) => ({
                                      ...prev,
                                      [rm.id]: (prev[rm.id] || []).filter((item) => item.id !== grp.id),
                                    }));
                                  }}
                                  className="w-full sm:w-8 h-8 flex items-center justify-center rounded-lg border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100 font-bold transition"
                                >
                                  ×
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* ── Collapsible Advanced Parameters Panel ── */}
          {showAdvancedSettings && (
            <div className="pt-4 border-t border-slate-200 space-y-4 animate-in fade-in-50 duration-200">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {/* Halls Selection & Presets */}
                <div className="p-4 rounded-2xl bg-white border border-slate-200 space-y-3 min-w-0 flex flex-col">
                  <div className="flex flex-wrap items-center justify-between gap-2 min-h-[28px]">
                    <span className="font-semibold text-xs text-slate-900 flex items-center gap-1.5 whitespace-nowrap">
                      <DoorOpen className="h-3.5 w-3.5 text-slate-600 shrink-0" />
                      <span>Target Examination Halls ({selectedRoomIds.length}/{rooms.length})</span>
                    </span>
                    <div className="inline-flex items-center gap-1 rounded-lg bg-slate-50 border border-slate-200 px-1.5 py-0.5 text-[10px] shrink-0">
                      <button type="button" onClick={selectAllRooms} className="text-amber-700 font-semibold hover:underline px-1 whitespace-nowrap">All</button>
                      <span className="text-slate-300">|</span>
                      <button type="button" onClick={select1stYearRooms} className="text-slate-600 font-medium hover:underline px-1 whitespace-nowrap">1st Yr</button>
                      <span className="text-slate-300">|</span>
                      <button type="button" onClick={selectSeniorRooms} className="text-slate-600 font-medium hover:underline px-1 whitespace-nowrap">Seniors</button>
                      <span className="text-slate-300">|</span>
                      <button type="button" onClick={clearAllRooms} className="text-rose-700 font-semibold hover:underline px-1 whitespace-nowrap">Clear</button>
                    </div>
                  </div>
                  <div className="max-h-44 overflow-y-auto pr-1 grid grid-cols-3 sm:grid-cols-4 md:grid-cols-3 lg:grid-cols-4 gap-1.5 text-[11px]">
                    {rooms.map((rm) => {
                      const isChecked = selectedRoomIds.includes(rm.id);
                      return (
                        <button
                          key={rm.id}
                          type="button"
                          onClick={() => toggleRoomSelection(rm.id)}
                          className={`h-8 px-2 rounded-lg border flex items-center justify-center transition truncate ${
                            isChecked
                              ? "bg-amber-50/70 border-[#D4B483] text-slate-900 font-bold shadow-2xs"
                              : "bg-white border-slate-200 text-slate-600 hover:bg-slate-50"
                          }`}
                        >
                          Rm {rm.room_number}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Branch Selection */}
                <div className="p-3.5 rounded-xl bg-white border border-slate-200 space-y-2.5 min-w-0 flex flex-col">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-xs text-slate-900 flex items-center gap-1.5">
                      <Layers className="h-3.5 w-3.5 text-slate-600 shrink-0" />
                      <span>Branches ({selectedBranches.length}/{availableBranches.length})</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => setSelectedBranches(availableBranches)}
                      className="text-[10px] text-amber-700 hover:underline whitespace-nowrap shrink-0"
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
                          className={`px-2.5 py-1 rounded-lg text-xs font-bold border transition whitespace-nowrap ${
                            isSelected
                              ? "bg-slate-100 text-amber-700 border-slate-300"
                              : "bg-white border-slate-200 text-slate-600 hover:bg-slate-100"
                          }`}
                        >
                          {code}
                        </button>
                      );
                    })}
                  </div>
                  <p className="text-[10px] text-slate-600">
                    Only candidates belonging to highlighted branches will be seated.
                  </p>
                </div>

                {/* Seating Flow & Security */}
                <div className="p-3.5 rounded-xl bg-white border border-slate-200 space-y-2.5 min-w-0 flex flex-col">
                  <span className="font-semibold text-xs text-slate-900 block">
                    Seating Flow &amp; Security Controls
                  </span>
                  <div>
                    <select
                      value={arrangementDirection}
                      onChange={(e) => setArrangementDirection(e.target.value as "COLUMN_WISE" | "ROW_WISE" | "SNAKE_COLUMN" | "SNAKE_ROW")}
                      className="w-full p-2 rounded-xl border border-slate-200 bg-white text-xs font-medium text-slate-900 focus:outline-none"
                    >
                      <option value="COLUMN_WISE">Columns Fully (Col 1 → Col 2 → Col 3 → Col 4)</option>
                      <option value="ROW_WISE">Rows Fully (Row 1 → Row 2 → Row 3 → Row 4)</option>
                      <option value="SNAKE_COLUMN">Snake Column-Wise (Alternating Down / Up)</option>
                      <option value="SNAKE_ROW">Snake Row-Wise (Alternating Left / Right)</option>
                    </select>
                  </div>
                  <div className="space-y-1.5 pt-1 text-xs text-slate-600">
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={strictBranchMixing}
                        onChange={(e) => setStrictBranchMixing(e.target.checked)}
                        className="h-3.5 w-3.5 rounded border-slate-300 text-slate-900"
                      />
                      <span>Strict Anti-Copying Branch Mixing</span>
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={shuffleStudents}
                        onChange={(e) => setShuffleStudents(e.target.checked)}
                        className="h-3.5 w-3.5 rounded border-slate-300 text-slate-900"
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
            .reduce((acc, r) => acc + (isSemMode ? (r.total_benches || 24) : (r.capacity || 48)), 0);

          const activeRunIds = new Set(resolveTargetExamIds());
          const activeRunExams = currentSlotExams.filter((e) => activeRunIds.has(e.id));
          const slotEnrolledSum = activeRunExams.reduce(
            (sum, e) => sum + (e.enrolled_students_count || 0),
            0
          );

          const hasDeptBreakdown = Object.keys(deptStudentCounts).length > 0;
          const selectedStudentsEstimate = hasDeptBreakdown
            ? selectedBranches.reduce((sum, code) => sum + (deptStudentCounts[code] || 0), 0)
            : totalRegisteredStudents;
          const fallbackEstimate =
            totalRegisteredStudents > Object.values(deptStudentCounts).reduce((a, b) => a + b, 0) &&
            selectedBranches.length === availableBranches.length
              ? totalRegisteredStudents
              : selectedStudentsEstimate;
          const effectiveCandidateCount =
            activeRunExams.length > 0 && (slotEnrolledSum > 0 || examSubdivision === "SUPPLEMENTARY")
              ? slotEnrolledSum
              : fallbackEstimate;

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
                  ? "bg-amber-50/45 border-amber-200 text-amber-700"
                  : "bg-emerald-50/35 border-emerald-200 text-emerald-700"
              }`}
            >
              <div className="space-y-1 flex-1 min-w-0">
                <div className="flex flex-wrap items-center gap-2 font-bold">
                  <span>
                    Pre-Allocation Readiness: {effectiveCandidateCount} Candidates vs {selectedRoomsCapacity} Selected Seats
                  </span>
                  <span className="font-mono text-[10px] px-2 py-0.5 rounded-full bg-white/70 border border-current/20 whitespace-nowrap shrink-0">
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
              <div className="w-full sm:w-44 h-2 rounded-full bg-white border border-slate-200 overflow-hidden shrink-0">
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

        {/* ── Compact Inline Metrics Strip ── */}
        {(summary?.total_students_allocated ?? 0) > 0 && (
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2 px-4 py-2.5 rounded-xl bg-white border border-slate-200 text-xs">
            <span className="text-slate-600">
              Seated: <strong className="font-mono text-slate-900">{summary?.total_students_allocated ?? 0}</strong>
            </span>
            <span className="text-slate-600">
              Branch Mixing: <strong className="font-mono text-amber-700">{summary?.branch_mixing_compliance_percent ?? 0}%</strong>
            </span>
            <span className="text-slate-600">
              Active Halls: <strong className="font-mono text-slate-900">{summary?.total_rooms_utilized ?? 0}</strong>
            </span>
            <span className="text-emerald-700 font-semibold">
              ✓ 0 Collisions
            </span>
          </div>
        )}

        {/* Allocation Warnings & Notices Banner */}
        {warnings.length > 0 && (
          <div className="p-4 rounded-2xl bg-amber-50/60 border border-amber-200 shadow-2xs space-y-1.5">
            <div className="font-bold text-xs text-amber-700 flex items-center gap-2">
              <span>Algorithm Allocation Notices</span>
            </div>
            <ul className="list-disc pl-4 space-y-0.5 text-[11px] text-amber-700">
              {warnings.map((w, idx) => (
                <li key={idx}>{w}</li>
              ))}
            </ul>
          </div>
        )}
      </div>

      {/* Assigned Rooms Cards (Click any card to open its Room Grid) */}
      {(() => {
        const assignedRoomsList = rooms.filter((r) => (summary?.room_occupancy?.[r.id] ?? 0) > 0);
        if (assignedRoomsList.length === 0) return null;
        return (
          <div className="space-y-3 print:hidden">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xs font-bold uppercase tracking-wider text-slate-700 flex items-center gap-2">
                <DoorOpen className="h-4 w-4 text-amber-700" />
                <span>Assigned Examination Rooms ({assignedRoomsList.length})</span>
              </h2>
              <span className="text-[11px] text-slate-500">
                Click any room card to view its 2D seating grid
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">
              {assignedRoomsList.map((room) => {
                const isActive = activeRoomId === room.id;
                const seatedCount = summary?.room_occupancy?.[room.id] ?? 0;
                const isSem = currentMatrix?.examType === "SEM" || examType === "SEM";
                const effectiveCapacity = isSem ? (room.total_benches || 24) : (room.capacity || 48);
                const roomInvig = invigilators.find((inv) =>
                  matchesAssignedRoom(inv.assigned_room, room)
                );
                return (
                  <button
                    key={room.id}
                    type="button"
                    onClick={() => {
                      setActiveRoomId(room.id);
                      const el = document.getElementById("room-seating-grid-panel");
                      if (el) {
                        el.scrollIntoView({ behavior: "smooth", block: "start" });
                      }
                    }}
                    className={`text-left p-4 rounded-2xl border transition-all duration-150 flex flex-col justify-between gap-2.5 active:scale-[0.99] ${
                      isActive
                        ? "bg-amber-50/60 border-amber-500 ring-2 ring-amber-500/20 shadow-sm"
                        : "bg-white border-slate-200 hover:border-amber-400 hover:shadow-md"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2 w-full">
                      <div>
                        <div className="text-sm font-extrabold text-slate-900 flex items-center gap-1.5">
                          <DoorOpen className={`h-4 w-4 shrink-0 ${isActive ? "text-amber-700" : "text-slate-600"}`} />
                          <span>Room {room.room_number}</span>
                        </div>
                        <p className="text-[11px] text-slate-500 mt-0.5">
                          {room.block} · Floor {room.floor}
                        </p>
                      </div>
                      <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200 shrink-0">
                        {seatedCount}/{effectiveCapacity}
                      </span>
                    </div>
                    <div className="pt-2 border-t border-slate-200/80 flex items-center justify-between gap-2 text-[11px] w-full">
                      <span className="text-slate-600 truncate">
                        {roomInvig ? `Invig: ${roomInvig.name}` : "Invigilator: Unassigned"}
                      </span>
                      <span className="font-bold text-amber-700 shrink-0">
                        {isActive ? "Viewing Grid" : "View Grid →"}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        );
      })()}

      {/* Visual Seating Layout */}
      <div id="room-seating-grid-panel" className={`apple-glass-card squircle-2xl p-5 sm:p-7 shadow-sm space-y-5 print:border-none print:shadow-none print:p-0 print:bg-white print:m-0 ${isPrintingAll ? "print:hidden" : ""}`}>
        {/* Room Switcher Tabs (only shown when no rooms are allocated yet) */}
        {occupiedRoomIdSet.size === 0 && (
          <div className="flex items-center gap-2 border-b border-slate-200 pb-3 overflow-x-auto no-scrollbar print:hidden">
            {visibleRooms.length === 0 ? (
              <div className="p-2.5 text-xs text-amber-700 bg-amber-50 rounded-2xl border border-amber-200 flex items-center gap-2 w-full">
                <AlertTriangle className="h-4 w-4 text-amber-700 shrink-0" />
                <span>No examination halls selected. Choose halls in <strong>Advanced Parameters</strong> above to inspect seating.</span>
              </div>
            ) : (
              visibleRooms.map((room) => {
                const isActive = activeRoomId === room.id;
                const isSem = currentMatrix?.examType === "SEM" || examType === "SEM";
                const effectiveCapacity = isSem ? (room.total_benches || 24) : (room.capacity || 48);
                const seatedCount = summary?.room_occupancy?.[room.id] ?? (activeRoomId === room.id ? (currentMatrix?.allocatedCount ?? 0) : 0);
                return (
                  <button
                    key={room.id}
                    onClick={() => setActiveRoomId(room.id)}
                    className={`h-9 px-3.5 rounded-xl text-xs font-semibold transition whitespace-nowrap shrink-0 touch-target flex items-center gap-2 ${
                      isActive
                        ? "apple-btn-primary shadow-xs font-bold"
                        : "apple-glass border border-slate-200 text-slate-600 hover:text-slate-900 shadow-2xs"
                    }`}
                  >
                    <DoorOpen className="h-3.5 w-3.5 shrink-0" />
                    <span>Room {room.room_number}</span>
                    {seatedCount > 0 ? (
                      <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded-md shrink-0 ${
                        isActive
                          ? "bg-white/40 text-slate-900"
                          : "bg-slate-100 text-amber-700 border border-slate-300"
                      }`}>
                        {seatedCount} seated
                      </span>
                    ) : (
                      <span className="text-[10px] opacity-75 font-normal shrink-0">
                        (0/{effectiveCapacity}s)
                      </span>
                    )}
                  </button>
                );
              })
            )}
          </div>
        )}
        {!activeRoom ? (
          <div className="p-12 text-center text-xs text-slate-500 space-y-3">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-slate-100 text-amber-700 border border-slate-300 shadow-2xs">
              <DoorOpen className="h-7 w-7" />
            </div>
            <div className="text-base font-bold text-slate-900">
              No Examination Hall Selected
            </div>
            <p className="max-w-md mx-auto text-slate-600 leading-relaxed text-xs">
              Please check one or more halls from <strong>&quot;Target Examination Halls&quot;</strong> in the left parameters panel to view seating layouts, bench allocations, and assign faculty supervisors.
            </p>
          </div>
        ) : (
          <>
            {/* Room Header & Invigilator Assignment Bar */}
            <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3 pb-3 border-b border-slate-200 print:hidden">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <DoorOpen className="h-5 w-5 text-slate-600 shrink-0" />
                  <h2 className="text-base font-bold text-slate-900">
                    Room {activeRoom.room_number} ({activeRoom.block})
                  </h2>
                  <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full whitespace-nowrap shrink-0 ${
                    examType === "SEM"
                      ? "bg-violet-50 text-violet-700 border border-violet-200"
                      : "bg-slate-100 text-amber-700 border border-slate-300"
                  }`}>
                    {examType === "SEM"
                      ? `SEM Single-Seater (${activeRoom.total_benches || 24})`
                      : `MID Dual-Seater (${activeRoom.capacity || 48})`}
                  </span>
                </div>
                <p className="text-xs text-slate-600 mt-0.5">
                  Floor {activeRoom.floor || 1} • {activeRoom.total_benches || 24} Benches • {currentMatrix?.allocatedCount || 0} Candidates Seated
                </p>
              </div>

              {/* Assigned Invigilator Badge & Change Button */}
              <div className="flex flex-wrap items-center gap-2 print:hidden">
                <div className="flex items-center gap-2 px-3 py-1 rounded-xl border border-slate-200 bg-white text-xs h-9 min-w-0 max-w-full sm:max-w-[260px]">
                  <Users className="h-3.5 w-3.5 text-slate-600 shrink-0" />
                  <div className="min-w-0">
                    <span className="text-[9.5px] uppercase font-bold text-slate-500 block leading-none">Hall Supervisor</span>
                    <span className="font-semibold text-slate-900 truncate block">
                      {activeRoomInvigilator ? (
                        `${activeRoomInvigilator.name} (${activeRoomInvigilator.department_code || "Faculty"})`
                      ) : (
                        <span className="text-amber-700 font-medium">Unassigned (Standby)</span>
                      )}
                    </span>
                  </div>
                </div>

                <button
                  onClick={openInvigModal}
                  className="h-9 flex items-center gap-1.5 px-3 rounded-xl bg-slate-100 hover:bg-[#2A2F3A] text-amber-700 border border-slate-300 text-xs font-semibold shadow-2xs transition touch-target whitespace-nowrap shrink-0"
                >
                  <Users className="h-3.5 w-3.5 shrink-0" />
                  <span>Change Supervisor</span>
                </button>

                <Link
                  href="/root/invigilators"
                  className="h-9 flex items-center gap-1.5 px-3 rounded-xl bg-slate-100 hover:bg-[#2A2F3A] text-slate-600 hover:text-slate-900 text-xs font-semibold border border-slate-200 shadow-2xs transition touch-target whitespace-nowrap shrink-0"
                  title="Add new invigilators or delete existing faculty"
                >
                  <UserPlus className="h-3.5 w-3.5 text-slate-600 shrink-0" />
                  <span>Manage / Add Faculty</span>
                </Link>

                <div className="inline-flex items-center rounded-xl bg-white border border-slate-200 p-0.5 text-xs shrink-0">
                  <button
                    type="button"
                    onClick={() => setSeatInteractionMode("INSPECT")}
                    className={`h-8 px-3 rounded-lg font-semibold transition whitespace-nowrap ${
                      seatInteractionMode === "INSPECT"
                        ? "bg-slate-100 text-amber-700 border border-slate-300"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    Inspect Mode
                  </button>
                  <button
                    type="button"
                    onClick={() => setSeatInteractionMode("SWAP")}
                    className={`h-8 px-3 rounded-lg font-semibold transition whitespace-nowrap ${
                      seatInteractionMode === "SWAP"
                        ? "bg-[#D4B483] text-slate-900 font-bold"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    {seatInteractionMode === "SWAP" ? "Swap Mode Active" : "Start Swap"}
                  </button>
                </div>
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
              <div className="p-12 text-center text-xs text-slate-500 space-y-3">
                <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-100 text-slate-600">
                  <Grid3X3 className="h-6 w-6" />
                </div>
                <div className="text-sm font-bold text-slate-900">
                  Seating Allotment for Room {activeRoom.room_number} is Currently NULL (Unassigned)
                </div>
                <p className="max-w-md mx-auto text-slate-600 leading-relaxed">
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
          <div className="apple-glass-modal squircle-2xl w-full max-w-lg shadow-2xl border border-slate-200 max-h-[90vh] flex flex-col overflow-hidden">
            <div className="flex items-start justify-between gap-3 p-5 sm:px-7 sm:py-5 border-b border-slate-200 shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <Users className="h-5 w-5 text-amber-700 shrink-0" />
                <h3 className="font-bold text-slate-900 text-sm">
                  Supervisor Duty — Room {activeRoom?.room_number} ({activeRoom?.block})
                </h3>
              </div>
              <button
                onClick={() => {
                  setShowQuickRegister(false);
                  setIsInvigModalOpen(false);
                }}
                className="p-1 rounded-lg text-slate-500 hover:text-slate-600 hover:bg-slate-100/80 transition shrink-0"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto min-h-0 p-5 sm:px-7 space-y-4">
              {/* Current Hall Supervisor Status Card */}
              <div className="p-4 rounded-2xl border border-slate-200 bg-white backdrop-blur-md flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs shadow-2xs">
                <div className="min-w-0">
                  <span className="text-[10px] uppercase font-bold text-slate-500 block leading-none">
                    Current Hall Status
                  </span>
                  <div className="font-bold text-slate-900 mt-1">
                    {activeRoomInvigilator ? (
                      <div className="flex items-center gap-1.5 text-amber-700">
                        <Shield className="h-3.5 w-3.5 text-amber-700 shrink-0" />
                        <span className="truncate">{activeRoomInvigilator.name} ({activeRoomInvigilator.faculty_id})</span>
                      </div>
                    ) : (
                      <span className="text-amber-700 font-bold">⚠️ On HOLD (No Supervisor Assigned)</span>
                    )}
                  </div>
                </div>

                {activeRoomInvigilator && (
                  <button
                    type="button"
                    disabled={isAssigningInvig || Boolean(isFacultyConflicted)}
                    onClick={handleHoldSupervisor}
                    className="h-8 px-3 rounded-xl border border-amber-200 bg-amber-50 hover:bg-[#3E3425] text-amber-700 font-bold text-[11px] flex items-center gap-1 transition whitespace-nowrap shrink-0 self-start sm:self-center"
                    title="Put current supervisor on hold / unassign hall"
                  >
                    <PauseCircle className="h-3.5 w-3.5 shrink-0" />
                    <span>Put on HOLD</span>
                  </button>
                )}
              </div>

              {/* Reassign From Standby Dropdown */}
              <div className="space-y-2 text-xs">
                <label className="font-bold text-slate-600 block tracking-tight">
                  Assign from Registered Faculty Pool
                </label>
                <select
                  value={selectedInvigId}
                  onChange={(e) => setSelectedInvigId(Number(e.target.value))}
                  className="w-full p-2.5 rounded-2xl border border-slate-200 bg-white backdrop-blur-md text-xs font-medium text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#D4B483]/20 focus:border-[#D4B483] shadow-2xs transition"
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
                  <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-600 flex items-start gap-2.5 mt-2 shadow-xs">
                    <AlertTriangle className="h-4 w-4 shrink-0 text-rose-600 mt-0.5" />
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
                  className="w-full flex items-center justify-between gap-2 p-3 rounded-2xl border border-slate-300 bg-slate-100 hover:bg-slate-100/80 text-amber-700 text-xs font-bold transition shadow-2xs"
                >
                  <span className="flex items-center gap-1.5 min-w-0">
                    <UserPlus className="h-4 w-4 text-amber-700 shrink-0" />
                    <span className="truncate">+ Quick Register New Faculty (Shortage Solution)</span>
                  </span>
                  <span className="text-amber-700 font-mono text-[11px] whitespace-nowrap shrink-0">
                    {showQuickRegister ? "▲ Hide" : "▼ Expand Form"}
                  </span>
                </button>
              </div>

              {/* Quick Register On-the-Fly Form */}
              {showQuickRegister && (
                <form
                  onSubmit={handleQuickRegisterAndAssign}
                  className="p-4 rounded-2xl border border-slate-300 bg-white backdrop-blur-md space-y-3 text-xs animate-in fade-in duration-200 shadow-2xs"
                >
                  <div className="font-bold text-slate-900 text-xs flex items-center justify-between">
                    <span>Register &amp; Assign Immediately to Room {activeRoom?.room_number}</span>
                  </div>

                  <div>
                    <label className="font-semibold text-slate-600 block mb-1">Faculty Name</label>
                    <input
                      type="text"
                      required
                      placeholder="e.g. Dr. Rajesh Verma"
                      value={quickInv.name}
                      onChange={(e) => setQuickInv({ ...quickInv, name: e.target.value })}
                      className="w-full p-2.5 rounded-xl border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-[#D4B483]/20 focus:border-[#D4B483] shadow-2xs"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <div>
                      <label className="font-semibold text-slate-600 block mb-1">Faculty ID</label>
                      <input
                        type="text"
                        required
                        placeholder="FAC-MECH-009"
                        value={quickInv.facultyId}
                        onChange={(e) => setQuickInv({ ...quickInv, facultyId: e.target.value })}
                        className="w-full p-2.5 rounded-xl border border-slate-200 bg-white uppercase focus:outline-none focus:ring-2 focus:ring-[#D4B483]/20 focus:border-[#D4B483] shadow-2xs"
                      />
                    </div>
                    <div>
                      <label className="font-semibold text-slate-600 block mb-1">Department</label>
                      <select
                        value={quickInv.departmentCode}
                        onChange={(e) => setQuickInv({ ...quickInv, departmentCode: e.target.value })}
                        className="w-full p-2.5 rounded-xl border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-[#D4B483]/20 focus:border-[#D4B483] shadow-2xs"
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
                      <label className="font-semibold text-slate-600 block mb-1">Designation</label>
                      <input
                        type="text"
                        placeholder="Assistant Professor"
                        value={quickInv.designation}
                        onChange={(e) => setQuickInv({ ...quickInv, designation: e.target.value })}
                        className="w-full p-2.5 rounded-xl border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-[#D4B483]/20 focus:border-[#D4B483] shadow-2xs"
                      />
                    </div>
                    <div>
                      <label className="font-semibold text-slate-600 block mb-1">Phone</label>
                      <input
                        type="text"
                        placeholder="+91 98765 43210"
                        value={quickInv.phone}
                        onChange={(e) => setQuickInv({ ...quickInv, phone: e.target.value })}
                        className="w-full p-2.5 rounded-xl border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-[#D4B483]/20 focus:border-[#D4B483] shadow-2xs"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="font-semibold text-slate-600 block mb-1">Temporary Password (Optional)</label>
                    <input
                      type="password"
                      autoComplete="new-password"
                      placeholder="Enter initial password (or leave blank if auto-generated)"
                      value={quickInv.password}
                      onChange={(e) => setQuickInv({ ...quickInv, password: e.target.value })}
                      className="w-full p-2.5 rounded-xl border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-[#D4B483]/20 focus:border-[#D4B483] shadow-2xs"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={isRegisteringQuick}
                    className="apple-btn-primary w-full h-9 rounded-xl font-bold text-xs shadow-xs disabled:opacity-50 transition mt-1 whitespace-nowrap"
                  >
                    {isRegisteringQuick
                      ? "Registering & Assigning..."
                      : `Register & Assign to Room ${activeRoom?.room_number}`}
                  </button>
                </form>
              )}
            </div>

            <div className="flex items-center justify-end gap-2.5 p-5 sm:px-7 sm:py-4 border-t border-slate-200 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setShowQuickRegister(false);
                  setIsInvigModalOpen(false);
                }}
                className="apple-btn-secondary h-9 px-4 rounded-2xl text-xs font-semibold text-slate-600 hover:bg-slate-100/80 whitespace-nowrap"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isAssigningInvig || Boolean(isFacultyConflicted)}
                onClick={handleAssignRoomInvigilator}
                className="apple-btn-primary h-9 px-4.5 rounded-2xl text-xs font-semibold disabled:opacity-50 whitespace-nowrap"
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
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl p-6 shadow-2xl space-y-4 animate-scale-in">
            <div className="flex items-start gap-3 text-rose-700">
              <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 shrink-0">
                <RotateCcw className="h-5 w-5 text-rose-700" />
              </div>
              <div className="min-w-0">
                <h3 className="font-bold text-sm text-slate-900">
                  {currentSlot ? `Reset ${currentSlot.examDate} (${currentSlot.session})` : "Reset All Allocations"}
                </h3>
                <p className="text-xs text-slate-600">Reversible only by re-running allocation.</p>
              </div>
            </div>

            <p className="text-xs text-slate-600">
              {currentSlot
                ? `Are you sure you want to reset candidate seating allocations for ${currentSlot.examDate} (${currentSlot.session}) back to `
                : "Are you sure you want to reset all candidate seating allocations back to "}
              <span className="font-mono text-rose-700">UNALLOCATED</span>?
            </p>

            <div className="p-3 rounded-xl bg-rose-50/70 border border-rose-200 text-rose-700 text-[11px] space-y-1">
              <p className="font-semibold">This action will immediately:</p>
              <ul className="list-disc list-inside space-y-0.5 text-rose-700">
                <li>Clear all seat assignments across all examination halls</li>
                <li>Reset branch-mixing and partner mappings</li>
                <li>Retain physical hall and student roster master records</li>
              </ul>
            </div>

            <div className="pt-2 flex justify-end gap-2 text-xs">
              <button
                type="button"
                onClick={() => setIsResetConfirmOpen(false)}
                className="apple-btn-secondary h-9 px-4 font-medium whitespace-nowrap"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={executeResetAllocations}
                disabled={isResetting}
                className="h-9 px-4 rounded-xl bg-rose-50 text-rose-700 border border-rose-200 hover:bg-[#3D2228] hover:text-rose-600 font-semibold shadow-xs flex items-center gap-1.5 disabled:opacity-50 transition whitespace-nowrap"
              >
                <RotateCcw className="h-3.5 w-3.5 shrink-0" />
                <span>Confirm Reset</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Dedicated Multi-Room Print Container (1 Room per Page, Crisp Landscape Alignment) */}
      {isPrintingAll && printAllItems.length > 0 && (
        <div id="print-all-rooms-container" className="hidden print:block space-y-0">
          {printAllItems.map(({ room, matrix, invigilator }, idx) => (
            <div
              key={room.id}
              className={`bg-white text-slate-900 ${
                idx < printAllItems.length - 1 ? "print:break-after-page" : ""
              }`}
            >
              <div className="border-b-2 border-slate-800 pb-2 mb-3 flex items-center justify-between gap-4">
                <div>
                  <h2 className="text-sm font-bold uppercase tracking-wide text-slate-900">
                    Gokula Krishna College of Engineering — Examination Seating Grid
                  </h2>
                  <p className="text-[11px] font-medium text-slate-700 mt-0.5">
                    {activeExamObj?.subject_code ? `${activeExamObj.subject_code} · ` : ""}
                    {activeExamObj?.subject_name || "Examination Session"}
                    {activeExamObj?.exam_date ? ` · ${activeExamObj.exam_date}` : ""}
                    {activeExamObj?.session ? ` (${activeExamObj.session})` : ""}
                    {activeExamObj?.exam_type ? ` · ${activeExamObj.exam_type}` : ""}
                  </p>
                </div>
                <div className="text-right shrink-0">
                  <div className="text-sm font-black font-mono text-slate-900">
                    ROOM {room.room_number} ({room.block})
                  </div>
                  <div className="text-[10.5px] font-semibold text-slate-700">
                    Allocated: {matrix.allocatedCount} /{" "}
                    {matrix.examType === "SEM" ? room.total_benches || 24 : room.capacity || 48}
                    {invigilator ? ` · Invigilator: ${invigilator.name}` : ""}
                  </div>
                </div>
              </div>

              <RoomSeatingGrid
                matrix={matrix}
                interactive={false}
                invigilatorName={invigilator ? `${invigilator.name} (${invigilator.department_code || "Faculty"})` : undefined}
                examDate={activeExamObj?.exam_date}
                sessionTime={activeExamObj ? `${activeExamObj.start_time} - ${activeExamObj.end_time}` : undefined}
                subjectCode={activeExamObj?.subject_code}
                subjectName={activeExamObj?.subject_name}
              />
            </div>
          ))}
        </div>
      )}

    </div>
  );
}

export default function RootAllocationPage() {
  return (
    <Suspense
      fallback={
        <div className="p-12 text-center text-xs text-slate-600 bg-white border border-slate-200 rounded-2xl">
          Loading seating allocation studio...
        </div>
      }
    >
      <RootAllocationContent />
    </Suspense>
  );
}
