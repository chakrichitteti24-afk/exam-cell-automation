"use client";

import React, { useState, useEffect, Suspense } from "react";
import { useSearchParams } from "next/navigation";
import {
  Grid3X3,
  Sliders,
  DoorOpen,
  Users,
  RefreshCw,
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
  Save,
  Check,
  UploadCloud,
  Trash2,
  Calendar,
} from "lucide-react";
import {
  api,
  ApiExam,
  ApiRoom,
  ApiAllocationSummary,
  ApiInvigilator,
  ApiDepartment,
  ApiRoomRollRangesReport,
  isAbortError,
  mapApiMatrixToRoomMatrix,
} from "@/lib/api";
import { RoomSeatingMatrix } from "@/types";
import { RoomSeatingGrid } from "@/components/seating/RoomSeatingGrid";
import { useToast } from "@/components/ui/ToastProvider";
import { matchesAssignedRoom } from "@/lib/utils";
import Link from "next/link";

const MID_ROOM_TEMPLATE_STORAGE_KEY = "gkce_mid_room_roster_template_v1";

type RoomRosterAssignmentMap = Record<
  number,
  Array<{
    id: string;
    branch: string;
    year: number;
    section: string;
    rollFrom: string;
    rollTo: string;
  }>
>;

function loadSavedRoomTemplate(): RoomRosterAssignmentMap {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(MID_ROOM_TEMPLATE_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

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
  const availableSections = ["A", "B", "C", "D"];
  const [selectedSections, setSelectedSections] = useState<string[]>([]);
  const [roomRangesReport, setRoomRangesReport] = useState<ApiRoomRollRangesReport | null>(null);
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
  const [examType, setExamType] = useState<"MID" | "SEM">(() =>
    searchParams.get("type")?.toUpperCase() === "SEM" ? "SEM" : "MID"
  );
  const [examSubdivision, setExamSubdivision] = useState<"MID_1" | "MID_2" | "REGULAR" | "SUPPLEMENTARY">(() =>
    searchParams.get("type")?.toUpperCase() === "SEM" ? "REGULAR" : "MID_1"
  );
  const [selectedExamId, setSelectedExamId] = useState<number | null>(null);
  const [selectedSlotKey, setSelectedSlotKey] = useState<string>("");
  const [arrangementDirection, setArrangementDirection] = useState<"COLUMN_WISE" | "ROW_WISE" | "SNAKE_COLUMN" | "SNAKE_ROW" | "ALTERNATING_BENCH">("COLUMN_WISE");
  const [strictBranchMixing, setStrictBranchMixing] = useState(true);
  const [shuffleStudents, setShuffleStudents] = useState(false);
  const [isGenerating, setIsGenerating] = useState(false);
  const [isResetConfirmOpen, setIsResetConfirmOpen] = useState(false);
  const [isResetting, setIsResetting] = useState(false);
  const [resettingExamId, setResettingExamId] = useState<number | null>(null);
  const [deleteExamTarget, setDeleteExamTarget] = useState<ApiExam | null>(null);
  const [isDeletingExam, setIsDeletingExam] = useState(false);
  const [activeRoomId, setActiveRoomId] = useState<number | null>(null);
  const [currentMatrix, setCurrentMatrix] = useState<RoomSeatingMatrix | null>(null);
  const [summary, setSummary] = useState<ApiAllocationSummary | null>(null);
  const [showAdvancedSettings, setShowAdvancedSettings] = useState(false);
  const [roomRosterAssignments, setRoomRosterAssignments] = useState<RoomRosterAssignmentMap>(() =>
    loadSavedRoomTemplate()
  );
  const [expandedRollRangeIds, setExpandedRollRangeIds] = useState<Record<string, boolean>>({});
  const templateAutoSaved = React.useMemo(
    () => Object.values(roomRosterAssignments).some((g) => g.length > 0),
    [roomRosterAssignments]
  );
  const hasEditedRoomRosterRef = React.useRef(false);
  const handleGenerateRef = React.useRef<() => Promise<void>>(async () => {});
  const [seatInteractionMode, setSeatInteractionMode] = useState<"INSPECT" | "SWAP">("INSPECT");
  const [isPrintingAll, setIsPrintingAll] = useState(false);
  const [isPreparingPrintAll, setIsPreparingPrintAll] = useState(false);
  const [printAllItems, setPrintAllItems] = useState<
    Array<{ room: ApiRoom; matrix: RoomSeatingMatrix; invigilator?: ApiInvigilator }>
  >([]);
  const autoPrintTriggeredRef = React.useRef(false);
  const viewedRoomExamRef = React.useRef<{ roomId: number | null; examId: number | null }>({
    roomId: null,
    examId: null,
  });
  useEffect(() => {
    viewedRoomExamRef.current = { roomId: activeRoomId, examId: selectedExamId };
  }, [activeRoomId, selectedExamId]);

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
          setSelectedSlotKey(initSlotKey);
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
          let initialActiveRoomId: number | null = rmList.length > 0 ? rmList[0].id : null;
          if (sumRes && !controller.signal.aborted) {
            setSummary(sumRes);
            const occIds = Object.keys(sumRes.room_occupancy || {})
              .map(Number)
              .filter((id) => (sumRes.room_occupancy?.[id] ?? 0) > 0);
            if (occIds.length > 0) {
              setSelectedRoomIds(occIds);
              initialActiveRoomId = occIds[0];
            }
          }
          if (initialActiveRoomId !== null && !controller.signal.aborted) {
            setActiveRoomId(initialActiveRoomId);
          }
        } else {
          const sumRes = await api.allocation.getSummary(controller.signal).catch(() => null);
          if (sumRes && !controller.signal.aborted) {
            setSummary(sumRes);
          }
          if (rmList.length > 0 && !controller.signal.aborted) {
            setActiveRoomId(rmList[0].id);
          }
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
        const [sumRes, invRes, rangesRes] = await Promise.all([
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
          api.allocation
            .getRoomRanges(
              {
                exam_date: currentSlot!.examDate,
                session: currentSlot!.session,
              },
              controller.signal
            )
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
        if (rangesRes) setRoomRangesReport(rangesRes);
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

  // Include all rooms that have positive occupancy
  const occupiedRoomIdSet = React.useMemo(() => {
    const occ = summary?.room_occupancy || {};
    return new Set(
      Object.entries(occ)
        .filter(([, count]) => (count ?? 0) > 0)
        .map(([id]) => Number(id))
    );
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

  const toggleSectionSelection = (sec: string) => {
    setSelectedSections((prev) =>
      prev.includes(sec) ? prev.filter((s) => s !== sec) : [...prev, sec]
    );
  };

  const activeExamYear = React.useMemo(() => {
    const activeEx =
      exams.find((e) => e.id === selectedExamId) ||
      (currentSlot
        ? exams.find((e) => e.exam_date === currentSlot.examDate && e.session === currentSlot.session)
        : undefined);
    const sem = activeEx?.semester ?? 5;
    return Math.max(1, Math.min(4, Math.ceil(sem / 2)));
  }, [exams, selectedExamId, currentSlot]);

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

  const resolveTargetExamIds = React.useCallback((): number[] => {
    if (currentSlotExams.length > 0) {
      return currentSlotExams.map((e) => e.id);
    }
    return selectedExamId ? [selectedExamId] : [];
  }, [currentSlotExams, selectedExamId]);

  const handleGenerate = async () => {
    if (rooms.length === 0) return;
    if (selectedRoomIds.length === 0) {
      toast({
        title: "No Hall Selected",
        description: "Select at least one examination hall for seating allocation.",
        variant: "warning",
      });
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

    try {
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
        sections: activeRoomAssignments.length > 0 ? undefined : (selectedSections.length > 0 ? selectedSections : undefined),
        strategy: strictBranchMixing ? "MULTI_BRANCH_MIXING" : "STANDARD",
        arrangement_direction: arrangementDirection,
        exam_type: examType,
        exam_subdivision: examSubdivision,
        shuffle_students: examType === "MID" ? false : shuffleStudents,
        room_assignments: activeRoomAssignments.length > 0 ? activeRoomAssignments : undefined,
      });

      const targetRoomId = effectiveRoomIds.includes(activeRoomId || 0)
        ? (activeRoomId as number)
        : (effectiveRoomIds.length > 0 ? effectiveRoomIds[0] : null);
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
        const [updatedApiMatrix, sum, refreshedExams, rangesRes] = await Promise.all([
          api.allocation.getRoomMatrix(targetRoomId, displayExamId),
          api.allocation.getSummary(undefined, summaryScope),
          api.exams.list().catch(() => exams),
          api.allocation.getRoomRanges(summaryScope).catch(() => null),
        ]);
        setCurrentMatrix(mapApiMatrixToRoomMatrix(updatedApiMatrix, displayExamId));
        setSummary(sum);
        setExams(refreshedExams);
        if (rangesRes) setRoomRangesReport(rangesRes);
      } else {
        setCurrentMatrix(null);
        const [sum, rangesRes] = await Promise.all([
          api.allocation.getSummary(undefined, summaryScope),
          api.allocation.getRoomRanges(summaryScope).catch(() => null),
        ]);
        setSummary(sum);
        if (rangesRes) setRoomRangesReport(rangesRes);
      }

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
    }
  };

  useEffect(() => {
    handleGenerateRef.current = handleGenerate;
  });

  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      const hasAny = Object.values(roomRosterAssignments).some((g) => g.length > 0);
      if (hasAny) {
        window.localStorage.setItem(
          MID_ROOM_TEMPLATE_STORAGE_KEY,
          JSON.stringify(roomRosterAssignments)
        );
      } else {
        window.localStorage.removeItem(MID_ROOM_TEMPLATE_STORAGE_KEY);
      }
    } catch {
      // Ignore storage quota errors
    }
  }, [roomRosterAssignments]);

  const handleSaveRoomTemplate = async () => {
    try {
      window.localStorage.setItem(
        MID_ROOM_TEMPLATE_STORAGE_KEY,
        JSON.stringify(roomRosterAssignments)
      );
    } catch {
      // Ignore storage quota errors
    }
    const hasAnyGroup = Object.values(roomRosterAssignments).some((g) => g.length > 0);
    if (hasAnyGroup && selectedExamId && examType === "MID") {
      await handleGenerateRef.current();
    } else {
      toast({
        title: "Room Layout Saved",
        description: "Room assignments are saved and will auto-load for future exams.",
        variant: "success",
      });
    }
  };

  const handleResetRoomTemplate = () => {
    if (summary && summary.total_students_allocated > 0) {
      handleReset();
      return;
    }
    hasEditedRoomRosterRef.current = false;
    setRoomRosterAssignments({});
    if (typeof window !== "undefined") {
      try {
        window.localStorage.removeItem(MID_ROOM_TEMPLATE_STORAGE_KEY);
      } catch {
        // Ignore storage errors
      }
    }
    toast({
      title: "Room Assignments Cleared",
      description: "Cleared all unsaved MID room-wise assignments.",
      variant: "info",
    });
  };

  // Note: Do NOT auto-run allocation when room assignments change or when a single room is reset.
  // Users trigger allocation explicitly via "Save" or "Execute Seating Engine".

  const handleLaunchSession = async () => {
    if (rooms.length === 0) return;
    if (selectedRoomIds.length === 0) {
      toast({
        title: "No Hall Selected",
        description: "Select at least one examination hall before launching.",
        variant: "warning",
      });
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
    try {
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

      const res = await api.exams.launch({
        exam_id: targetExamIds.length === 1 ? targetExamIds[0] : undefined,
        exam_ids: targetExamIds.length > 1 ? targetExamIds : undefined,
        room_ids: effectiveRoomIds,
        department_codes: activeRoomAssignments.length > 0 ? undefined : branchCodesToAllocate,
        sections: activeRoomAssignments.length > 0 ? undefined : (selectedSections.length > 0 ? selectedSections : undefined),
        strategy: strictBranchMixing ? "MULTI_BRANCH_MIXING" : "STANDARD",
        arrangement_direction: arrangementDirection,
        auto_assign_invigilators: true,
        exam_type: examType,
        exam_subdivision: examSubdivision,
        room_assignments: activeRoomAssignments.length > 0 ? activeRoomAssignments : undefined,
      });

      const targetRoomId = effectiveRoomIds.includes(activeRoomId || 0)
        ? (activeRoomId as number)
        : (effectiveRoomIds.length > 0 ? effectiveRoomIds[0] : null);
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
        const [updatedApiMatrix, sum, invRes, refreshedExams, rangesRes] = await Promise.all([
          api.allocation.getRoomMatrix(targetRoomId, displayExamId),
          api.allocation.getSummary(undefined, summaryScope),
          api.invigilators.list(summaryScope).catch(() => null),
          api.exams.list().catch(() => null),
          api.allocation.getRoomRanges(summaryScope).catch(() => null),
        ]);
        setCurrentMatrix(mapApiMatrixToRoomMatrix(updatedApiMatrix, displayExamId));
        setSummary(sum);
        if (invRes) setInvigilators(invRes);
        if (refreshedExams) setExams(refreshedExams);
        if (rangesRes) setRoomRangesReport(rangesRes);
      } else {
        setCurrentMatrix(null);
        const [sum, invRes, refreshedExams, rangesRes] = await Promise.all([
          api.allocation.getSummary(undefined, summaryScope),
          api.invigilators.list(summaryScope).catch(() => null),
          api.exams.list().catch(() => null),
          api.allocation.getRoomRanges(summaryScope).catch(() => null),
        ]);
        setSummary(sum);
        if (invRes) setInvigilators(invRes);
        if (refreshedExams) setExams(refreshedExams);
        if (rangesRes) setRoomRangesReport(rangesRes);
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
    }
  };

  const handleResetSingleRoom = async (rm: ApiRoom) => {
    const serverOcc =
      summary?.room_occupancy?.[rm.id] ??
      (summary?.room_occupancy as Record<string, number> | undefined)?.[String(rm.id)] ??
      0;

    if (serverOcc <= 0) {
      const next = { ...roomRosterAssignments };
      delete next[rm.id];
      hasEditedRoomRosterRef.current = false;
      setRoomRosterAssignments(next);
      if (activeRoomId === rm.id) {
        setCurrentMatrix(null);
      }
      toast({
        title: `Room ${rm.room_number} Cleared`,
        description: `Removed branch/section assignment for Room ${rm.room_number}.`,
        variant: "info",
      });
      return;
    }

    try {
      const scope = currentSlot
        ? { examDate: currentSlot.examDate, session: currentSlot.session }
        : selectedExamId
        ? { examId: selectedExamId }
        : undefined;
      await api.allocation.resetRoom(rm.id, scope);

      setRoomRosterAssignments((prev) => {
        const next = { ...prev };
        delete next[rm.id];
        return next;
      });
      hasEditedRoomRosterRef.current = false;
      if (activeRoomId === rm.id) {
        setCurrentMatrix(null);
      }
      setSummary((prev) => {
        if (!prev) return prev;
        const nextOcc = { ...prev.room_occupancy };
        delete nextOcc[rm.id];
        delete (nextOcc as Record<string, number>)[String(rm.id)];
        const activeRoomsCount = Object.values(nextOcc).filter((c) => (c ?? 0) > 0).length;
        return {
          ...prev,
          total_students_allocated: Math.max(0, prev.total_students_allocated - serverOcc),
          total_rooms_utilized: activeRoomsCount,
          room_occupancy: nextOcc,
        };
      });
      setRoomRangesReport((prev) => {
        if (!prev) return prev;
        const filtered = prev.rooms.filter((r) => r.room_id !== rm.id);
        return {
          ...prev,
          total_rooms: filtered.length,
          total_students: filtered.reduce((acc, r) => acc + r.total_students, 0),
          rooms: filtered,
        };
      });

      const summaryScope = currentSlot
        ? { exam_date: currentSlot.examDate, session: currentSlot.session }
        : selectedExamId
        ? { exam_id: selectedExamId }
        : undefined;
      const [sum, invRes, refreshedExams, rangesRes] = await Promise.all([
        api.allocation.getSummary(undefined, summaryScope).catch(() => null),
        api.invigilators.list(summaryScope).catch(() => null),
        api.exams.list().catch(() => null),
        api.allocation.getRoomRanges(summaryScope).catch(() => null),
      ]);
      if (sum) setSummary(sum);
      if (invRes) setInvigilators(invRes);
      if (refreshedExams) setExams(refreshedExams);
      if (rangesRes) setRoomRangesReport(rangesRes);
      toast({
        title: `Room ${rm.room_number} Reset`,
        description: `Cleared seating allocations for Room ${rm.room_number} only.`,
        variant: "info",
      });
    } catch (err: unknown) {
      toast({
        title: `Failed to Reset Room ${rm.room_number}`,
        description: err instanceof Error ? err.message : "Unknown error",
        variant: "error",
      });
    }
  };

  const handleResetSingleExam = async (exam: ApiExam) => {
    setResettingExamId(exam.id);
    try {
      await api.allocation.reset({ examId: exam.id });
      const summaryScope = currentSlot
        ? { exam_date: currentSlot.examDate, session: currentSlot.session }
        : undefined;
      const [sum, invRes, refreshedExams, rangesRes] = await Promise.all([
        api.allocation.getSummary(undefined, summaryScope).catch(() => null),
        api.invigilators.list(summaryScope).catch(() => null),
        api.exams.list().catch(() => null),
        api.allocation.getRoomRanges(summaryScope).catch(() => null),
      ]);
      if (sum) setSummary(sum);
      if (invRes) setInvigilators(invRes);
      if (refreshedExams) setExams(refreshedExams);
      if (rangesRes) setRoomRangesReport(rangesRes);
      if (selectedExamId === exam.id) {
        setCurrentMatrix(null);
      }
      toast({
        title: `Exam ${exam.subject_code} Reset`,
        description: `Cleared seating & invigilator assignments for ${exam.subject_name} only. Other exams remain intact.`,
        variant: "info",
      });
    } catch (err: unknown) {
      toast({
        title: `Failed to Reset ${exam.subject_code}`,
        description: err instanceof Error ? err.message : "Unknown error",
        variant: "error",
      });
    } finally {
      setResettingExamId(null);
    }
  };

  const handleDeleteSingleExam = async () => {
    if (!deleteExamTarget) return;
    setIsDeletingExam(true);
    try {
      const deletedId = deleteExamTarget.id;
      const deletedCode = deleteExamTarget.subject_code;
      await api.exams.delete(deletedId);
      setDeleteExamTarget(null);
      const refreshedExams = await api.exams.list().catch(() => exams.filter((e) => e.id !== deletedId));
      setExams(refreshedExams);
      if (selectedExamId === deletedId) {
        const nextEx = refreshedExams.find((e) => e.status !== "COMPLETED") || null;
        setSelectedExamId(nextEx?.id ?? null);
        setCurrentMatrix(null);
      }
      const summaryScope = currentSlot
        ? { exam_date: currentSlot.examDate, session: currentSlot.session }
        : undefined;
      const [sum, invRes, rangesRes] = await Promise.all([
        api.allocation.getSummary(undefined, summaryScope).catch(() => null),
        api.invigilators.list(summaryScope).catch(() => null),
        api.allocation.getRoomRanges(summaryScope).catch(() => null),
      ]);
      if (sum) setSummary(sum);
      if (invRes) setInvigilators(invRes);
      if (rangesRes) setRoomRangesReport(rangesRes);
      toast({
        title: `Examination Deleted`,
        description: `Permanently removed ${deletedCode} and its seating allocations.`,
        variant: "success",
      });
    } catch (err: unknown) {
      toast({
        title: "Delete Examination Failed",
        description: err instanceof Error ? err.message : "Could not delete examination.",
        variant: "error",
      });
    } finally {
      setIsDeletingExam(false);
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
        : selectedExamId
        ? { examId: selectedExamId }
        : undefined;
      await api.allocation.reset(summaryScope);
      hasEditedRoomRosterRef.current = false;
      setRoomRosterAssignments({});
      if (typeof window !== "undefined") {
        try {
          window.localStorage.removeItem(MID_ROOM_TEMPLATE_STORAGE_KEY);
        } catch {
          // Ignore storage errors
        }
      }
      setSelectedRoomIds(rooms.map((r) => r.id));
      setCurrentMatrix(null);
      setSummary(null);
      setRoomRangesReport(null);
      const [sum, invRes, refreshedExams] = await Promise.all([
        api.allocation.getSummary(
          undefined,
          currentSlot
            ? { exam_date: currentSlot.examDate, session: currentSlot.session }
            : selectedExamId
            ? { exam_id: selectedExamId }
            : undefined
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

  const handleUpdateAttendance = async (allocId: string, isPresent: boolean) => {
    const previousMatrix = currentMatrix;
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
    const parsedExamId = parts[1] && parts[1].trim() !== "" ? Number(parts[1]) : NaN;
    const seatExamId =
      Number.isInteger(parsedExamId) && parsedExamId > 0
        ? parsedExamId
        : (selectedExamId || Number(previousMatrix?.examId || 0));
    const parsedStudentId = parts[2] && parts[2].trim() !== "" ? Number(parts[2]) : NaN;

    if (!Number.isInteger(parsedStudentId) || parsedStudentId <= 0 || !Number.isInteger(seatExamId) || seatExamId <= 0 || !activeRoom) {
      setCurrentMatrix(previousMatrix);
      toast({
        title: "Attendance Update Failed",
        description: "Invalid seat or examination identifier.",
        variant: "error",
      });
      return;
    }

    try {
      await api.attendance.mark({
        exam_id: seatExamId,
        student_id: parsedStudentId,
        room_id: activeRoom.id,
        status: isPresent ? "PRESENT" : "ABSENT",
      });
    } catch (err) {
      console.error("Failed to sync attendance with backend:", err);
      setCurrentMatrix(previousMatrix);
      toast({
        title: "Attendance Update Failed",
        description: err instanceof Error ? err.message : "Could not save attendance change.",
        variant: "error",
      });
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
                const current = viewedRoomExamRef.current;
                if (current.roomId === activeRoomId && current.examId === selectedExamId) {
                  const reverted = await api.allocation.getRoomMatrix(activeRoomId, selectedExamId);
                  setCurrentMatrix(mapApiMatrixToRoomMatrix(reverted, selectedExamId));
                }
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

  const readiness = React.useMemo(() => {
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
        Boolean(topBranchEntry && topBranchEntry.count > effectiveCandidateCount * 0.6));

    const utilizationPct =
      selectedRoomsCapacity > 0
        ? Math.min(100, Math.round((effectiveCandidateCount / selectedRoomsCapacity) * 100))
        : 0;

    return {
      selectedRoomsCapacity,
      effectiveCandidateCount,
      deficit,
      topBranchEntry,
      isSingleBranchSkew,
      utilizationPct,
    };
  }, [
    rooms,
    selectedRoomIds,
    isSemMode,
    resolveTargetExamIds,
    currentSlotExams,
    deptStudentCounts,
    selectedBranches,
    totalRegisteredStudents,
    availableBranches.length,
    examSubdivision,
    strictBranchMixing,
  ]);

  return (
    <div className="space-y-6 print:space-y-0">
      {/* Page Header */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4 border-b border-slate-200 pb-5 print:hidden">
        <div className="min-w-0 flex flex-wrap items-center gap-2">
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Seating Allocation Engine
          </h1>
          <span className="px-2.5 py-0.5 rounded-full text-xs font-medium bg-slate-100 text-slate-600 border border-slate-200 whitespace-nowrap shrink-0">
            Multi-Exam Session
          </span>
        </div>

        <div className="flex flex-wrap items-center xl:justify-end gap-2.5 w-full xl:w-auto shrink-0">
          <Link
            href="/root/exams?upload=1"
            className="apple-btn-secondary h-9 flex items-center justify-center gap-1.5 px-3.5 rounded-2xl text-xs font-semibold border-[#D4B483]/50 text-amber-800 hover:border-[#D4B483] touch-target w-full sm:w-auto whitespace-nowrap"
          >
            <UploadCloud className="h-3.5 w-3.5 text-amber-700 shrink-0" />
            <span>Upload &amp; Auto-Allocate</span>
          </Link>
          <button
            onClick={handleReset}
            className="apple-btn-secondary h-9 flex items-center justify-center gap-1.5 px-3.5 rounded-2xl text-xs font-semibold text-rose-700 hover:bg-rose-50/80 touch-target w-full sm:w-auto whitespace-nowrap"
          >
            <RotateCcw className="h-3.5 w-3.5 shrink-0" />
            <span>Reset Allocation</span>
          </button>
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
                ? "Print 2D Seating Grid for current room"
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
            title="Print all allocated room grids (1 room per page)"
          >
            <Printer className="h-3.5 w-3.5 shrink-0" />
            <span>{isPreparingPrintAll ? "Preparing Grids..." : "Print All Room Grids"}</span>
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
              <div className="flex flex-wrap items-center gap-1.5 p-1 rounded-xl bg-white border border-slate-200 max-w-full">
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
                    setArrangementDirection("SNAKE_COLUMN");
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
                <span>Branch / Section / Rooms</span>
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
                className="h-9 flex items-center justify-center gap-1.5 px-4 rounded-xl font-bold text-xs bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 transition whitespace-nowrap disabled:opacity-50"
                title="Launch session & broadcast mobile notifications"
              >
                <Rocket className="h-3.5 w-3.5 shrink-0" />
                <span>Launch &amp; Notify</span>
              </button>
            </div>
          </div>

          {/* ── MID Room-Wise Branch / Year / Section / Roll Range Assignment ── */}
          {examType === "MID" && rooms.length > 0 && (
            <div className="pt-4 border-t border-slate-200 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <h3 className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                    <DoorOpen className="h-4 w-4 text-amber-700 shrink-0" />
                    <span>MID Room-Wise Assignment (2/Bench)</span>
                  </h3>
                  {templateAutoSaved && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-[10px] font-semibold text-emerald-700 whitespace-nowrap shrink-0">
                      <Check className="h-3 w-3 shrink-0" />
                      Auto-saved
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleSaveRoomTemplate}
                    disabled={isGenerating}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-emerald-200 bg-emerald-50 text-[11px] font-bold text-emerald-700 hover:bg-emerald-100 transition disabled:opacity-50"
                  >
                    <Save className="h-3.5 w-3.5 shrink-0" />
                    <span>Save</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleResetRoomTemplate}
                    disabled={isResetting || (!Object.values(roomRosterAssignments).some((g) => g.length > 0) && !(summary && summary.total_students_allocated > 0))}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-rose-200 bg-rose-50 text-[11px] font-bold text-rose-700 hover:bg-rose-100 transition disabled:opacity-50"
                    title="Reset all rooms and allocations for this session"
                  >
                    <RotateCcw className="h-3.5 w-3.5 shrink-0" />
                    <span>Reset All</span>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start max-h-[640px] overflow-y-auto pr-1">
                {rooms.map((rm) => {
                  const groups = roomRosterAssignments[rm.id] || [];
                  const maxSeats = (rm.total_benches || 24) * 2;
                  const seatedInRoom =
                    (summary?.room_occupancy as Record<string, number> | undefined)?.[String(rm.id)] || 0;
                  return (
                    <div
                      key={rm.id}
                      className={`p-4 rounded-2xl border transition-all space-y-3 shadow-2xs ${
                        groups.length > 0
                          ? "bg-amber-50/40 border-[#D4B483] ring-1 ring-[#D4B483]/25"
                          : "bg-white border-slate-200 hover:border-slate-300"
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="inline-flex items-center justify-center px-2.5 py-1 rounded-lg bg-slate-900 text-white text-xs font-bold tracking-tight shrink-0">
                            Rm {rm.room_number}
                          </span>
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="text-[11px] font-medium text-slate-600 whitespace-nowrap">
                                {maxSeats} seats
                              </span>
                              {seatedInRoom > 0 && (
                                <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 font-bold shrink-0">
                                  {seatedInRoom}/{maxSeats}
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            title="Reset this room"
                            disabled={isResetting || (groups.length === 0 && seatedInRoom === 0)}
                            onClick={() => void handleResetSingleRoom(rm)}
                            className="px-2.5 py-1 rounded-lg border border-rose-200 bg-white text-[11px] font-semibold text-rose-600 hover:bg-rose-50 transition whitespace-nowrap disabled:opacity-40 disabled:cursor-not-allowed"
                          >
                            Reset
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              const existingBranches = new Set(groups.map((g) => g.branch));
                              const defaultBranch =
                                availableBranches.find((b) => !existingBranches.has(b)) ||
                                availableBranches[0] ||
                                "CSE";
                              const defaultSection = selectedSections[0] || "A";
                              hasEditedRoomRosterRef.current = true;
                              setRoomRosterAssignments((prev) => ({
                                ...prev,
                                [rm.id]: [
                                  ...(prev[rm.id] || []),
                                  {
                                    id: `${rm.id}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                                    branch: defaultBranch,
                                    year: activeExamYear,
                                    section: defaultSection,
                                    rollFrom: "",
                                    rollTo: "",
                                  },
                                ],
                              }));
                              if (!selectedRoomIds.includes(rm.id)) {
                                setSelectedRoomIds((prev) => [...prev, rm.id]);
                              }
                            }}
                            className="px-2.5 py-1 rounded-lg border border-slate-300 bg-white text-[11px] font-bold text-slate-800 hover:bg-slate-50 transition whitespace-nowrap"
                          >
                            + Assign
                          </button>
                        </div>
                      </div>

                      {groups.length > 0 && (
                        <div className="space-y-1.5 pt-2 border-t border-slate-200/70">
                          {groups.map((grp, gIdx) => {
                            const showRoll = Boolean(expandedRollRangeIds[grp.id] || grp.rollFrom || grp.rollTo);
                            return (
                              <div
                                key={grp.id}
                                className="space-y-1.5 bg-white p-2 rounded-xl border border-slate-200/90 text-[11px]"
                              >
                                <div className="flex flex-wrap items-center gap-1.5">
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
                                    className="flex-1 min-w-[84px] h-8 px-1.5 rounded-lg border border-slate-200 bg-slate-50/70 font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#D4B483]/40"
                                  >
                                    {availableBranches.map((b) => (
                                      <option key={b} value={b}>
                                        {b}
                                      </option>
                                    ))}
                                  </select>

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
                                    className="w-[70px] shrink-0 h-8 px-1.5 rounded-lg border border-slate-200 bg-slate-50/70 font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#D4B483]/40"
                                  >
                                    <option value={1}>1st Yr</option>
                                    <option value={2}>2nd Yr</option>
                                    <option value={3}>3rd Yr</option>
                                    <option value={4}>4th Yr</option>
                                  </select>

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
                                    className="w-[72px] shrink-0 h-8 px-1.5 rounded-lg border border-slate-200 bg-slate-50/70 font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#D4B483]/40"
                                  >
                                    <option value="A">Sec A</option>
                                    <option value="B">Sec B</option>
                                    <option value="C">Sec C</option>
                                    <option value="D">Sec D</option>
                                    <option value="ALL">All</option>
                                  </select>

                                  <button
                                    type="button"
                                    title="Optional roll number range"
                                    onClick={() =>
                                      setExpandedRollRangeIds((prev) => ({
                                        ...prev,
                                        [grp.id]: !showRoll,
                                      }))
                                    }
                                    className={`h-8 px-2 shrink-0 rounded-lg border text-[10px] font-semibold transition ${
                                      showRoll
                                        ? "border-amber-300 bg-amber-50 text-amber-800"
                                        : "border-slate-200 bg-white text-slate-500 hover:text-slate-800"
                                    }`}
                                  >
                                    Rolls
                                  </button>

                                  <button
                                    type="button"
                                    title="Remove section"
                                    onClick={() => {
                                      hasEditedRoomRosterRef.current = true;
                                      setRoomRosterAssignments((prev) => ({
                                        ...prev,
                                        [rm.id]: (prev[rm.id] || []).filter((item) => item.id !== grp.id),
                                      }));
                                    }}
                                    className="w-7 h-8 shrink-0 flex items-center justify-center rounded-lg text-rose-600 hover:bg-rose-50 font-bold transition"
                                  >
                                    ×
                                  </button>
                                </div>

                                {showRoll && (
                                  <div className="grid grid-cols-2 gap-1.5 pt-1">
                                    <input
                                      type="text"
                                      placeholder="From roll (optional)"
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
                                      className="w-full h-7 px-2 rounded-lg border border-slate-200 bg-slate-50/70 font-mono text-[10px] text-slate-800 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#D4B483]/40"
                                    />
                                    <input
                                      type="text"
                                      placeholder="To roll (optional)"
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
                                      className="w-full h-7 px-2 rounded-lg border border-slate-200 bg-slate-50/70 font-mono text-[10px] text-slate-800 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#D4B483]/40"
                                    />
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                      {(() => {
                        const rmRange = roomRangesReport?.rooms.find((r) => r.room_id === rm.id);
                        if (!rmRange || rmRange.groups.length === 0) return null;
                        return (
                          <div className="pt-1.5 border-t border-slate-200/70 space-y-1">
                            {rmRange.groups.map((rg) => (
                              <div
                                key={`${rg.branch}-${rg.year}-${rg.section}`}
                                className="flex items-center justify-between gap-2 text-[10px] font-mono bg-emerald-50/70 border border-emerald-200/80 rounded-lg px-2 py-1 text-emerald-900"
                              >
                                <span className="font-sans font-bold">
                                  {rg.branch}-{rg.section}
                                </span>
                                <span>
                                  {rg.from_roll} → {rg.to_roll} ({rg.count})
                                </span>
                              </div>
                            ))}
                          </div>
                        );
                      })()}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* ── Collapsible Advanced Parameters Panel ── */}
          {showAdvancedSettings && (
            <div className="pt-4 border-t border-slate-200 space-y-4 animate-in fade-in-50 duration-200">
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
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
                  <div className="max-h-60 overflow-y-auto pr-1 grid grid-cols-3 sm:grid-cols-4 md:grid-cols-3 lg:grid-cols-4 gap-1.5 text-[11px]">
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
                  <div className="pt-2 border-t border-slate-100 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-[11px] text-slate-900">
                        Sections ({selectedSections.length === 0 ? "All" : selectedSections.join(", ")})
                      </span>
                      <button
                        type="button"
                        onClick={() => setSelectedSections([])}
                        className="text-[10px] text-amber-700 hover:underline whitespace-nowrap shrink-0"
                      >
                        All Sections
                      </button>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {availableSections.map((sec) => {
                        const isSecSelected = selectedSections.includes(sec);
                        return (
                          <button
                            key={sec}
                            type="button"
                            onClick={() => toggleSectionSelection(sec)}
                            className={`px-2.5 py-1 rounded-lg text-xs font-bold border transition whitespace-nowrap ${
                              isSecSelected
                                ? "bg-amber-50 text-amber-800 border-amber-300"
                                : "bg-white border-slate-200 text-slate-600 hover:bg-slate-100"
                            }`}
                          >
                            Sec {sec}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>

                {/* Seating Flow & Security */}
                <div className="p-3.5 rounded-xl bg-white border border-slate-200 space-y-2.5 min-w-0 flex flex-col">
                  <span className="font-semibold text-xs text-slate-900 block">
                    Seating Flow &amp; Security Controls
                  </span>
                  <div>
                    <select
                      value={arrangementDirection}
                      onChange={(e) => setArrangementDirection(e.target.value as "COLUMN_WISE" | "ROW_WISE" | "SNAKE_COLUMN" | "SNAKE_ROW" | "ALTERNATING_BENCH")}
                      className="w-full p-2 rounded-xl border border-slate-200 bg-white text-xs font-medium text-slate-900 focus:outline-none"
                    >
                      <option value="COLUMN_WISE">Columns Fully (Col 1 → Col 2 → Col 3 → Col 4)</option>
                      <option value="ROW_WISE">Rows Fully (Row 1 → Row 2 → Row 3 → Row 4)</option>
                      <option value="SNAKE_COLUMN">Snake Column-Wise (Alternating Down / Up)</option>
                      <option value="SNAKE_ROW">Snake Row-Wise (Alternating Left / Right)</option>
                      <option value="ALTERNATING_BENCH">Roll-Wise Alternating (1→B1, 2→B2, 3→B1, 4→B2)</option>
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
                    {examType === "SEM" && (
                      <label className="flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={shuffleStudents}
                          onChange={(e) => setShuffleStudents(e.target.checked)}
                          className="h-3.5 w-3.5 rounded border-slate-300 text-slate-900"
                        />
                        <span>Randomize Roll Roster Order</span>
                      </label>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* ── Pre-Allocation Capacity & Branch-Skew Readiness Meter ── */}
        <div
          className={`p-3.5 rounded-2xl border text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
            readiness.deficit > 0 || readiness.isSingleBranchSkew
              ? "bg-amber-50/45 border-amber-200 text-amber-700"
              : "bg-emerald-50/35 border-emerald-200 text-emerald-700"
          }`}
        >
          <div className="space-y-1 flex-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2 font-bold">
              <span>
                Readiness: {readiness.effectiveCandidateCount} Candidates vs {readiness.selectedRoomsCapacity} Seats
              </span>
              <span className="font-mono text-[10px] px-2 py-0.5 rounded-full bg-white/70 border border-current/20 whitespace-nowrap shrink-0">
                {readiness.utilizationPct}% Fill
              </span>
            </div>
            <p className="text-[11px] opacity-90">
              {readiness.deficit > 0
                ? `Capacity deficit of ${readiness.deficit} seat(s). Select additional halls.`
                : readiness.isSingleBranchSkew
                ? `Branch skew (${selectedBranches.length === 1 ? `only ${selectedBranches[0]}` : `${readiness.topBranchEntry?.code} >60%`}). Cross-branch mixing may use fallbacks.`
                : `${readiness.selectedRoomsCapacity - readiness.effectiveCandidateCount} buffer seats ready.`}
            </p>
          </div>
          <div className="w-full sm:w-44 h-2 rounded-full bg-white border border-slate-200 overflow-hidden shrink-0">
            <div
              className={`h-full rounded-full transition-all duration-300 ${
                readiness.deficit > 0 ? "bg-[#F87171]" : readiness.isSingleBranchSkew ? "bg-[#FCD34D]" : "bg-[#86EFAC]"
              }`}
              style={{ width: `${readiness.utilizationPct}%` }}
            />
          </div>
        </div>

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
      </div>

      {/* Assigned Examination Cards (Per-exam status, enrolled count, individual Reset & Delete) */}
      {currentSlotExams.length > 0 && (
        <div className="space-y-3 print:hidden">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-xs font-bold uppercase tracking-wider text-slate-700 flex items-center gap-2">
              <Calendar className="h-4 w-4 text-amber-700" />
              <span>
                Assigned Examinations ({currentSlotExams.length})
              </span>
            </h2>
            {currentSlot && (
              <span className="text-[11px] font-medium text-slate-500">
                {currentSlot.examDate} · {currentSlot.session}
              </span>
            )}
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5 items-stretch">
            {currentSlotExams.map((ex) => {
              const isSelected = selectedExamId === ex.id;
              const isResettingThis = resettingExamId === ex.id;
              return (
                <div
                  key={ex.id}
                  onClick={() => setSelectedExamId(ex.id)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      setSelectedExamId(ex.id);
                    }
                  }}
                  className={`p-4 rounded-2xl border transition-all cursor-pointer flex flex-col justify-between gap-3 ${
                    isSelected
                      ? "bg-amber-50/70 border-amber-500 ring-2 ring-amber-500/20 shadow-sm"
                      : "bg-white border-slate-200 hover:border-amber-400 hover:shadow-md"
                  }`}
                >
                  <div className="space-y-1.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <span className="font-mono text-xs font-extrabold text-slate-900 block truncate">
                          {ex.subject_code}
                        </span>
                        <span className="text-[11px] text-slate-600 block truncate" title={ex.subject_name}>
                          {ex.subject_name}
                        </span>
                      </div>
                      <span
                        className={`text-[10px] font-bold px-2 py-0.5 rounded-full border shrink-0 ${
                          ex.status === "ACTIVE"
                            ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                            : "bg-amber-50 text-amber-700 border-amber-200"
                        }`}
                      >
                        {ex.status}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 text-[10.5px] text-slate-600">
                      <span className="px-1.5 py-0.5 rounded bg-slate-100 font-semibold text-slate-700">
                        {ex.exam_type || "MID"} · Sem {ex.semester}
                      </span>
                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 font-bold">
                        <Users className="h-3 w-3 shrink-0" />
                        {ex.enrolled_students_count} Enrolled
                      </span>
                      <span className="font-mono text-slate-500">
                        {ex.allocated_students_count} Seated
                      </span>
                    </div>
                  </div>
                  <div className="pt-2 border-t border-slate-200/80 flex items-center justify-between gap-2 text-[11px]">
                    <span className="text-slate-500 truncate">
                      {ex.start_time} – {ex.end_time}
                    </span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={isResettingThis || (ex.allocated_students_count ?? 0) === 0}
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleResetSingleExam(ex);
                        }}
                        title={`Reset seating for ${ex.subject_code} only`}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-amber-200 bg-white text-amber-700 font-semibold hover:bg-amber-50 transition disabled:opacity-40 disabled:cursor-not-allowed"
                      >
                        <RotateCcw className={`h-3 w-3 ${isResettingThis ? "animate-spin" : ""}`} />
                        <span>Reset</span>
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setDeleteExamTarget(ex);
                        }}
                        title={`Delete examination ${ex.subject_code}`}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-rose-200 bg-white text-rose-600 font-semibold hover:bg-rose-50 transition"
                      >
                        <Trash2 className="h-3 w-3" />
                        <span>Delete</span>
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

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
              <button
                type="button"
                onClick={() => void handlePrintAllRooms()}
                disabled={isPreparingPrintAll || !selectedExamId}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-amber-300 bg-amber-50 text-[11px] font-bold text-amber-800 hover:bg-amber-100 transition disabled:opacity-50"
              >
                <Printer className="h-3.5 w-3.5 shrink-0" />
                <span>{isPreparingPrintAll ? "Preparing..." : "Print All Rooms"}</span>
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 items-stretch">
              {assignedRoomsList.map((room) => {
                const isActive = activeRoomId === room.id;
                const seatedCount = summary?.room_occupancy?.[room.id] ?? 0;
                const isSem = currentMatrix?.examType === "SEM" || examType === "SEM";
                const effectiveCapacity = isSem ? (room.total_benches || 24) : (room.capacity || 48);
                const occupancyPct = Math.min(100, Math.round((seatedCount / Math.max(1, effectiveCapacity)) * 100));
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
                    className={`text-left p-5 rounded-2xl border transition-all duration-150 flex flex-col justify-between gap-3.5 active:scale-[0.99] ${
                      isActive
                        ? "bg-amber-50/70 border-amber-500 ring-2 ring-amber-500/20 shadow-sm"
                        : "bg-white border-slate-200 hover:border-amber-400 hover:shadow-md"
                    }`}
                  >
                    <div className="space-y-2.5 w-full">
                      <div className="flex items-start justify-between gap-2 w-full">
                        <div className="min-w-0">
                          <div className="text-sm font-extrabold text-slate-900 flex items-center gap-1.5">
                            <DoorOpen className={`h-4 w-4 shrink-0 ${isActive ? "text-amber-700" : "text-slate-600"}`} />
                            <span className="truncate">Room {room.room_number}</span>
                          </div>
                          <p className="text-[11px] text-slate-500 mt-0.5 truncate">
                            {room.block} · Floor {room.floor}
                          </p>
                        </div>
                        <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200 shrink-0">
                          {seatedCount}/{effectiveCapacity}
                        </span>
                      </div>
                      <div className="w-full h-1.5 rounded-full bg-slate-100 overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all ${
                            isActive ? "bg-amber-600" : "bg-emerald-500"
                          }`}
                          style={{ width: `${occupancyPct}%` }}
                        />
                      </div>
                    </div>
                    <div className="pt-2 border-t border-slate-200/80 flex items-center justify-between gap-2 text-[11px] w-full">
                      <span className="text-slate-600 truncate min-w-0">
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

      {/* Room-Wise Roll Number Report (From -> End Number) */}
      {roomRangesReport && roomRangesReport.rooms.length > 0 && (
        <div className="apple-glass-card squircle-2xl p-5 shadow-sm space-y-3 print:hidden">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <FileSpreadsheet className="h-4 w-4 text-amber-700 shrink-0" />
              <h2 className="text-xs font-bold uppercase tracking-wider text-slate-800">
                Room-Wise Roll Number Report (From → End Number)
              </h2>
              <span className="text-[11px] font-mono px-2 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-amber-800">
                {roomRangesReport.total_rooms} Rooms • {roomRangesReport.total_students} Students
              </span>
            </div>
            <Link
              href="/root/reports"
              className="text-xs font-semibold text-amber-700 hover:underline whitespace-nowrap"
            >
              Open Full Reports →
            </Link>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[600px] text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-700 font-bold">
                  <th className="py-2 px-3 border border-slate-200">Room</th>
                  <th className="py-2 px-3 border border-slate-200">Branch &amp; Section</th>
                  <th className="py-2 px-3 border border-slate-200">From Roll No</th>
                  <th className="py-2 px-3 border border-slate-200">End Roll No</th>
                  <th className="py-2 px-3 border border-slate-200 text-right">Count</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {roomRangesReport.rooms.map((rm) =>
                  rm.groups.map((grp, idx) => (
                    <tr key={`${rm.room_id}-${grp.branch}-${grp.year}-${grp.section}`} className="hover:bg-slate-50/70">
                      {idx === 0 && (
                        <td
                          rowSpan={rm.groups.length}
                          className="py-2 px-3 border border-slate-200 font-bold text-slate-900 align-top whitespace-nowrap bg-white"
                        >
                          <div>Room {rm.room_number}</div>
                          <div className="text-[10px] font-normal text-slate-500">
                            {rm.block} • {rm.total_students} Seated
                          </div>
                        </td>
                      )}
                      <td className="py-2 px-3 border border-slate-200 font-semibold text-slate-800 whitespace-nowrap">
                        {grp.branch} • Yr {grp.year} • Sec {grp.section}
                      </td>
                      <td className="py-2 px-3 border border-slate-200 font-mono font-bold text-emerald-700 whitespace-nowrap">
                        {grp.from_roll}
                      </td>
                      <td className="py-2 px-3 border border-slate-200 font-mono font-bold text-amber-700 whitespace-nowrap">
                        {grp.to_roll}
                      </td>
                      <td className="py-2 px-3 border border-slate-200 font-mono text-right text-slate-700 whitespace-nowrap">
                        {grp.count}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Visual Seating Layout */}
      <div id="room-seating-grid-panel" className={`apple-glass-card squircle-2xl p-5 sm:p-7 shadow-sm space-y-5 print:border-none print:shadow-none print:p-0 print:bg-white print:m-0 ${isPrintingAll ? "print:hidden" : ""}`}>
        {/* Room Switcher Tabs (only shown when no rooms are allocated yet) */}
        {occupiedRoomIdSet.size === 0 && (
          <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 pb-3 max-h-44 overflow-y-auto pr-1 print:hidden">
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
              Select halls in <strong>Advanced Parameters</strong> above to view seating layouts and assign supervisors.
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
                  className="h-9 flex items-center gap-1.5 px-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-amber-700 border border-slate-300 text-xs font-semibold shadow-2xs transition touch-target whitespace-nowrap shrink-0"
                >
                  <Users className="h-3.5 w-3.5 shrink-0" />
                  <span>Change Supervisor</span>
                </button>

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
                sessionTime={
                  activeExamObj
                    ? `${activeExamObj.session ? `${activeExamObj.session} · ` : ""}${activeExamObj.start_time} - ${activeExamObj.end_time}`
                    : undefined
                }
                subjectCode={activeExamObj?.subject_code}
                subjectName={activeExamObj?.subject_name}
              />
            ) : (
              <div className="p-12 text-center text-xs text-slate-500 space-y-3">
                <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-100 text-slate-600">
                  <Grid3X3 className="h-6 w-6" />
                </div>
                <div className="text-sm font-bold text-slate-900">
                  No Candidates Seated in Room {activeRoom.room_number}
                </div>
                <p className="max-w-md mx-auto text-slate-600 leading-relaxed">
                  Click <strong>Execute Seating Engine</strong> above to assign seats.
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
                    disabled={isAssigningInvig}
                    onClick={handleHoldSupervisor}
                    className="h-8 px-3 rounded-xl border border-amber-200 bg-amber-50 hover:bg-amber-100 text-amber-700 font-bold text-[11px] flex items-center gap-1 transition whitespace-nowrap shrink-0 self-start sm:self-center"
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
                    <span className="truncate">+ Quick Register New Faculty</span>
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
                        {availableBranches.map((code) => (
                          <option key={code} value={code}>
                            {code}
                          </option>
                        ))}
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
    
      {/* Individual Examination Delete Confirmation Modal */}
      {deleteExamTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-xs animate-fade-in">
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl p-6 shadow-2xl space-y-4 animate-scale-in">
            <div className="flex items-start gap-3 text-rose-700">
              <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 shrink-0">
                <Trash2 className="h-5 w-5 text-rose-700" />
              </div>
              <div className="min-w-0">
                <h3 className="font-bold text-sm text-slate-900">
                  Delete {deleteExamTarget.subject_code}?
                </h3>
                <p className="text-xs text-slate-600 truncate">
                  {deleteExamTarget.subject_name}
                </p>
              </div>
            </div>
            <p className="text-xs text-slate-600">
              Permanently delete this examination along with its {deleteExamTarget.enrolled_students_count} enrolled student record(s) and seating allocations? Other examinations will not be affected.
            </p>
            <div className="pt-2 flex justify-end gap-2 text-xs">
              <button
                type="button"
                onClick={() => setDeleteExamTarget(null)}
                disabled={isDeletingExam}
                className="apple-btn-secondary h-9 px-4 font-medium whitespace-nowrap"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleDeleteSingleExam()}
                disabled={isDeletingExam}
                className="h-9 px-4 rounded-xl bg-rose-600 text-white hover:bg-rose-700 font-semibold shadow-xs flex items-center gap-1.5 disabled:opacity-50 transition whitespace-nowrap"
              >
                <Trash2 className="h-3.5 w-3.5 shrink-0" />
                <span>{isDeletingExam ? "Deleting..." : "Confirm Delete"}</span>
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
                ? `Clear all seating allocations for ${currentSlot.examDate} (${currentSlot.session})?`
                : "Clear all candidate seating allocations across all halls?"}
            </p>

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
                className="h-9 px-4 rounded-xl bg-rose-50 text-rose-700 border border-rose-200 hover:bg-rose-100 font-semibold shadow-xs flex items-center gap-1.5 disabled:opacity-50 transition whitespace-nowrap"
              >
                <RotateCcw className="h-3.5 w-3.5 shrink-0" />
                <span>Confirm Reset</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Dedicated Multi-Room Print Container (1 Complete Room per Page) */}
      {isPrintingAll && printAllItems.length > 0 && (
        <div id="print-all-rooms-container" className="hidden print:block space-y-0 print:m-0 print:p-0">
          {printAllItems.map(({ room, matrix, invigilator }) => (
            <div
              key={room.id}
              className={`bg-white text-slate-900 print-room-page-break ${
                matrix.examType === "SEM" ? "print-sem-portrait" : ""
              }`}
            >
              <RoomSeatingGrid
                matrix={matrix}
                interactive={false}
                invigilatorName={invigilator ? `${invigilator.name} (${invigilator.department_code || "Faculty"})` : undefined}
                examDate={activeExamObj?.exam_date}
                sessionTime={
                  activeExamObj
                    ? `${activeExamObj.session ? `${activeExamObj.session} · ` : ""}${activeExamObj.start_time} - ${activeExamObj.end_time}`
                    : undefined
                }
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
