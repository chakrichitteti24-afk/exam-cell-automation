"use client";

import React, { useState, useEffect, useRef, useDeferredValue } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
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
  Search,
  UserPlus,
  Sun,
  Sunset,
  Copy,
  Wand2,
  ChevronDown,
  ChevronUp,
} from "lucide-react";
import {
  api,
  ApiExam,
  ApiRoom,
  ApiDepartment,
  ApiInvigilator,
  ApiStudent,
  ApiExamLaunchResponse,
  ApiExamEnrolledStudent,
} from "@/lib/api";
import {
  ImportAttributeSpec,
  triggerBlobDownload,
  validateExamDateValue,
  validateNoFormulaPrefix,
  validateOptionalExamSession,
  validateOptionalExamStatus,
  validateOptionalExamSubdivision,
  validateOptionalExamType,
  validateOptionalSemester,
} from "@/components/import/BulkImportModal";

const BulkImportModal = dynamic(
  () => import("@/components/import/BulkImportModal").then((mod) => mod.BulkImportModal),
  { ssr: false }
);
import { useToast } from "@/components/ui/ToastProvider";

const EXAM_IMPORT_ATTRIBUTES: ImportAttributeSpec[] = [
  {
    key: "subject_code",
    label: "Exam Number / Subject Code",
    required: true,
    aliases: [
      "subject_code",
      "subjectcode",
      "exam_number",
      "examnumber",
      "exam_no",
      "examno",
      "exam_code",
      "examcode",
      "course_code",
      "coursecode",
      "paper_code",
      "papercode",
      "sub_code",
      "subcode",
      "code",
    ],
    validateCell: (v) => validateNoFormulaPrefix(v, "Subject Code"),
  },
  {
    key: "subject_name",
    label: "Subject Name",
    required: true,
    aliases: [
      "subject_name",
      "subjectname",
      "exam_name",
      "examname",
      "course_name",
      "coursename",
      "paper_name",
      "papername",
      "sub_name",
      "subject",
      "title",
      "name",
    ],
  },
  {
    key: "exam_date",
    label: "Exam Date",
    required: true,
    hint: "Accepted formats: YYYY-MM-DD, DD-MM-YYYY, or DD/MM/YYYY.",
    aliases: ["exam_date", "examdate", "date"],
    validateCell: validateExamDateValue,
  },
  {
    key: "session",
    label: "Session",
    required: false,
    hint: 'Defaults to "Morning (FN)". Accepted: FN/Morning or AN/Afternoon.',
    aliases: ["session", "slot", "shift"],
    validateCell: validateOptionalExamSession,
  },
  {
    key: "start_time",
    label: "Start Time",
    required: false,
    hint: "Auto-filled from session if omitted.",
    aliases: ["start_time", "starttime", "from_time"],
  },
  {
    key: "end_time",
    label: "End Time",
    required: false,
    hint: "Auto-filled from session if omitted.",
    aliases: ["end_time", "endtime", "to_time"],
  },
  {
    key: "exam_type",
    label: "Exam Type",
    required: false,
    hint: 'Defaults to "MID" (accepted: MID or SEM).',
    aliases: ["exam_type", "examtype", "type"],
    validateCell: validateOptionalExamType,
  },
  {
    key: "exam_subdivision",
    label: "Exam Subdivision",
    required: false,
    hint: "Defaults to MID_1 (MID) or REGULAR (SEM).",
    aliases: ["exam_subdivision", "examsubdivision", "subdivision", "sub_division"],
    validateCell: validateOptionalExamSubdivision,
  },
  {
    key: "semester",
    label: "Semester",
    required: false,
    hint: "Defaults to 5 (accepted: 1-8).",
    aliases: ["semester", "sem"],
    validateCell: validateOptionalSemester,
  },
  {
    key: "academic_year",
    label: "Academic Year",
    required: false,
    hint: 'Defaults to "2026-2027".',
    aliases: ["academic_year", "academicyear", "acad_year", "ay", "batch", "year"],
  },
  {
    key: "department",
    label: "Department(s)",
    required: false,
    hint: "Comma-separated codes or ALL (defaults to all branches of semester).",
    aliases: [
      "department",
      "departments",
      "dept",
      "depts",
      "branch",
      "branches",
      "eligible_departments",
    ],
  },
  {
    key: "roll_numbers",
    label: "Roll Numbers",
    required: false,
    hint: "Optional comma-separated roll numbers (useful for SUPPLEMENTARY exams).",
    aliases: [
      "roll_numbers",
      "rollnumbers",
      "student_roll_numbers",
      "candidates",
      "supply_students",
      "roll_no",
      "roll_nos",
    ],
  },
  {
    key: "rooms",
    label: "Allocated Rooms",
    required: false,
    hint: "Optional room numbers (e.g. 001,002, ALL, or AUTO). Use AUTO to automatically select free rooms based on enrolled student count; seats & invigilators are auto-allocated after upload.",
    aliases: [
      "rooms",
      "room",
      "room_number",
      "room_numbers",
      "roomnumber",
      "roomnumbers",
      "allocated_rooms",
      "allocated_room",
      "hall",
      "halls",
      "hall_number",
      "hall_numbers",
      "classrooms",
    ],
  },
  {
    key: "invigilators",
    label: "Invigilators",
    required: false,
    hint: "Optional faculty IDs/names (e.g. FAC001,FAC002). Leave blank to auto-assign non-conflicting supervisors.",
    aliases: [
      "invigilators",
      "invigilator",
      "invigilator_id",
      "invigilator_ids",
      "faculty",
      "faculty_id",
      "faculty_ids",
      "supervisor",
      "supervisors",
    ],
  },
  {
    key: "auto_allocate",
    label: "Auto-Allocate",
    required: false,
    hint: "Optional true/false (auto-enabled whenever rooms are specified).",
    aliases: ["auto_allocate", "autoallocate", "allocate", "auto_launch"],
  },
  {
    key: "status",
    label: "Status",
    required: false,
    hint: 'Defaults to "SCHEDULED" (changes to "ACTIVE" when auto-allocated).',
    aliases: ["status"],
    validateCell: validateOptionalExamStatus,
  },
];

const EXAM_JSON_WRAPPER_KEYS = ["exams", "schedule", "timetable", "records", "data", "items", "results"];

function addOneDayIso(dateStr: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  if (match) {
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const dt = new Date(Date.UTC(year, month - 1, day + 1));
    if (!Number.isNaN(dt.getTime())) {
      return dt.toISOString().slice(0, 10);
    }
  }
  const parsed = new Date(dateStr);
  if (!Number.isNaN(parsed.getTime())) {
    parsed.setUTCDate(parsed.getUTCDate() + 1);
    return parsed.toISOString().slice(0, 10);
  }
  return dateStr;
}

function expandRollTokens(raw: string): string[] {
  const normalized = raw
    .toUpperCase()
    .replace(/([A-Z0-9]+)\s*-\s*([A-Z0-9]+)/g, "$1-$2");
  const rawTokens = normalized
    .split(/[\s,;]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const result: string[] = [];
  const seen = new Set<string>();
  const addToken = (tok: string) => {
    if (tok && !seen.has(tok)) {
      seen.add(tok);
      result.push(tok);
    }
  };

  for (const tok of rawTokens) {
    const dashParts = tok.split("-");
    if (dashParts.length === 2) {
      const [left, right] = dashParts;
      const leftMatch = /^(.*?)(\d+)$/.exec(left);
      const rightMatch = /^(.*?)(\d+)$/.exec(right);
      if (
        leftMatch &&
        rightMatch &&
        leftMatch[1].length >= 2 &&
        leftMatch[1] === rightMatch[1]
      ) {
        const prefix = leftMatch[1];
        const startStr = leftMatch[2];
        const endStr = rightMatch[2];
        const startNum = Number.parseInt(startStr, 10);
        const endNum = Number.parseInt(endStr, 10);
        if (
          Number.isFinite(startNum) &&
          Number.isFinite(endNum) &&
          endNum >= startNum &&
          endNum - startNum <= 500
        ) {
          const width = Math.max(startStr.length, endStr.length);
          for (let n = startNum; n <= endNum; n += 1) {
            addToken(`${prefix}${String(n).padStart(width, "0")}`);
          }
          continue;
        }
      }
    }
    addToken(tok);
  }
  return result;
}

function getRoomEffectiveCapacity(room: ApiRoom, examType: "MID" | "SEM"): number {
  if (examType === "SEM") {
    return room.total_benches && room.total_benches > 0 ? room.total_benches : 24;
  }
  return room.capacity && room.capacity > 0 ? room.capacity : 48;
}

function getOrderedCandidateRooms(
  allRooms: ApiRoom[],
  slotOccupancy: Record<number, number>
): { freeRooms: ApiRoom[]; busyRooms: ApiRoom[]; orderedRooms: ApiRoom[] } {
  const active = allRooms.filter((r) => (r.status || "ACTIVE").toUpperCase() === "ACTIVE");
  const pool = active.length > 0 ? active : allRooms;
  const freeRooms: ApiRoom[] = [];
  const busyRooms: ApiRoom[] = [];
  for (const r of pool) {
    if ((slotOccupancy[r.id] || 0) > 0) {
      busyRooms.push(r);
    } else {
      freeRooms.push(r);
    }
  }
  return { freeRooms, busyRooms, orderedRooms: [...freeRooms, ...busyRooms] };
}

function computeAutoPickedRoomIds(
  allRooms: ApiRoom[],
  slotOccupancy: Record<number, number>,
  examType: "MID" | "SEM",
  studentCount: number
): number[] {
  const { orderedRooms } = getOrderedCandidateRooms(allRooms, slotOccupancy);
  if (orderedRooms.length === 0) return [];
  const targetCount = Math.max(1, studentCount);
  const picked: number[] = [];
  let acc = 0;
  for (const r of orderedRooms) {
    picked.push(r.id);
    acc += getRoomEffectiveCapacity(r, examType);
    if (acc >= targetCount) break;
  }
  return picked;
}

export default function RootExamsPage() {
  const { toast } = useToast();
  const [exams, setExams] = useState<ApiExam[]>([]);
  const [rooms, setRooms] = useState<ApiRoom[]>([]);
  const [departments, setDepartments] = useState<ApiDepartment[]>([]);
  const [invigilators, setInvigilators] = useState<ApiInvigilator[]>([]);
  const [loading, setLoading] = useState(true);
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [isDuplicatingExam, setIsDuplicatingExam] = useState(false);
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);
  const [isExportingXlsx, setIsExportingXlsx] = useState(false);
  const [formError, setFormError] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [subdivisionFilter, setSubdivisionFilter] = useState<string>("ALL");
  const [sessionFilter, setSessionFilter] = useState<string>("ALL");
  const [launchResult, setLaunchResult] = useState<{ examId: number; message: string; ok: boolean } | null>(null);
  const [deleteConfirmExam, setDeleteConfirmExam] = useState<ApiExam | null>(null);
  const [deletingId, setDeletingId] = useState<number | null>(null);

  // Lazy-loaded student roster cache (used by Supply Candidate Picker & Wizard capacity estimator)
  const [existingStudents, setExistingStudents] = useState<ApiStudent[]>([]);
  const [existingStudentsLoaded, setExistingStudentsLoaded] = useState(false);
  const [existingStudentsLoading, setExistingStudentsLoading] = useState(false);

  // Supply / Exam Candidate Roster Modal State
  const [rosterModalExam, setRosterModalExam] = useState<ApiExam | null>(null);
  const [rosterStudents, setRosterStudents] = useState<ApiExamEnrolledStudent[]>([]);
  const [rosterLoading, setRosterLoading] = useState(false);
  const [rosterSearch, setRosterSearch] = useState("");
  const deferredRosterSearch = useDeferredValue(rosterSearch);
  const [rosterRollInput, setRosterRollInput] = useState("");
  const [rosterReplaceMode, setRosterReplaceMode] = useState(false);
  const [rosterSubmitting, setRosterSubmitting] = useState(false);
  const [rosterNotice, setRosterNotice] = useState<{ text: string; ok: boolean } | null>(null);
  const [showStudentPicker, setShowStudentPicker] = useState(true);
  const [pickerSearch, setPickerSearch] = useState("");
  const deferredPickerSearch = useDeferredValue(pickerSearch);
  const [pickerBranchFilter, setPickerBranchFilter] = useState("ALL");
  const [pickerSelectedRolls, setPickerSelectedRolls] = useState<string[]>([]);

  // Quick Schedule & Auto-Allocate Wizard State
  const [isWizardOpen, setIsWizardOpen] = useState(false);
  const [wizardDate, setWizardDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [wizardSession, setWizardSession] = useState<"Morning (FN)" | "Afternoon (AN)">("Morning (FN)");
  const [wizardSubdivision, setWizardSubdivision] = useState<"MID_1" | "MID_2" | "REGULAR" | "SUPPLEMENTARY">("MID_1");
  const [wizardSemester, setWizardSemester] = useState<number>(5);
  const [wizardBranches, setWizardBranches] = useState<string[]>([]);
  const [wizardPaperMode, setWizardPaperMode] = useState<"single" | "per_branch">("single");
  const [wizardSubjectCode, setWizardSubjectCode] = useState("");
  const [wizardSubjectName, setWizardSubjectName] = useState("");
  const [wizardBranchPapers, setWizardBranchPapers] = useState<Record<string, { code: string; name: string }>>({});
  const [wizardSupplyRollsText, setWizardSupplyRollsText] = useState("");
  const [wizardRoomMode, setWizardRoomMode] = useState<"auto" | "specific">("auto");
  const [wizardSelectedRoomIds, setWizardSelectedRoomIds] = useState<number[]>([]);
  const [wizardAutoAssignInvig, setWizardAutoAssignInvig] = useState(true);
  const [wizardSlotOccupancy, setWizardSlotOccupancy] = useState<Record<number, number>>({});
  const [wizardSlotLoading, setWizardSlotLoading] = useState(false);
  const [wizardSubmitting, setWizardSubmitting] = useState(false);
  const [wizardError, setWizardError] = useState("");
  const [wizardResult, setWizardResult] = useState<ApiExamLaunchResponse | null>(null);

  const duplicateDeptTouchedRef = useRef(false);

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

  const defaultFormData = {
    examCode: "",
    title: "",
    date: "2026-09-28",
    startTime: "10:00 AM",
    endTime: "01:00 PM",
    session: "Morning (FN)",
    semester: 5,
    examType: "MID" as "MID" | "SEM",
    examSubdivision: "MID_1" as "MID_1" | "MID_2" | "REGULAR" | "SUPPLEMENTARY",
    departmentCodes: [] as string[],
    supplyRollNumbersText: "",
  };

  const [formData, setFormData] = useState(defaultFormData);

  const loadExams = async () => {
    try {
      const data = await api.exams.list();
      setExams(data);
    } catch (err) {
      console.error("Failed to load exams:", err);
    }
  };

  useEffect(() => {
    let rafId: number | null = null;
    if (
      typeof window !== "undefined" &&
      new URLSearchParams(window.location.search).get("upload") === "1"
    ) {
      rafId = window.requestAnimationFrame(() => setIsImportModalOpen(true));
    }
    const openImportHandler = () => setIsImportModalOpen(true);
    window.addEventListener("gkce-open-exam-import", openImportHandler);
    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      window.removeEventListener("gkce-open-exam-import", openImportHandler);
    };
  }, []);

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

  const ensureExistingStudentsLoaded = async (): Promise<ApiStudent[]> => {
    if (existingStudentsLoaded) return existingStudents;
    setExistingStudentsLoading(true);
    try {
      const collected: ApiStudent[] = [];
      const pageSize = 500;
      for (let skip = 0; skip < 2500; skip += pageSize) {
        const batch = await api.students.list({ skip, limit: pageSize });
        collected.push(...batch);
        if (batch.length < pageSize) break;
      }
      setExistingStudents(collected);
      setExistingStudentsLoaded(true);
      return collected;
    } catch (err) {
      console.error("Failed to load students list:", err);
      return existingStudents;
    } finally {
      setExistingStudentsLoading(false);
    }
  };

  const openRosterModal = async (exam: ApiExam) => {
    setRosterModalExam(exam);
    setRosterLoading(true);
    setRosterSearch("");
    setRosterRollInput("");
    setRosterReplaceMode(false);
    setRosterNotice(null);
    setShowStudentPicker(true);
    setPickerSearch("");
    setPickerBranchFilter("ALL");
    setPickerSelectedRolls([]);
    try {
      const [list] = await Promise.all([
        api.exams.listStudents(exam.id),
        ensureExistingStudentsLoaded(),
      ]);
      setRosterStudents(list);
    } catch (err: unknown) {
      setRosterStudents([]);
      setRosterNotice({
        text: err instanceof Error ? err.message : "Failed to load enrolled students.",
        ok: false,
      });
    } finally {
      setRosterLoading(false);
    }
  };

  const handleEnrollRollNumbers = async () => {
    if (!rosterModalExam) return;
    const tokens = expandRollTokens(rosterRollInput);
    if (tokens.length === 0 && !rosterReplaceMode) {
      setRosterNotice({ text: "Enter at least one student roll number or range (e.g. 23JK1A0501-23JK1A0520).", ok: false });
      return;
    }
    setRosterSubmitting(true);
    setRosterNotice(null);
    try {
      const res = await api.exams.enrollStudents(rosterModalExam.id, {
        roll_numbers: tokens,
        replace: rosterReplaceMode,
      });
      const updatedList = await api.exams.listStudents(rosterModalExam.id);
      setRosterStudents(updatedList);
      setRosterRollInput("");
      await loadExams();
      const missingMsg =
        res.not_found_roll_numbers.length > 0
          ? ` Not found: ${res.not_found_roll_numbers.slice(0, 8).join(", ")}${res.not_found_roll_numbers.length > 8 ? "..." : ""}`
          : "";
      setRosterNotice({
        text: `Updated roster: ${res.added_count} added, ${res.enrolled_count} total enrolled.${missingMsg}`,
        ok: res.not_found_roll_numbers.length === 0,
      });
    } catch (err: unknown) {
      setRosterNotice({
        text: err instanceof Error ? err.message : "Failed to enroll students.",
        ok: false,
      });
    } finally {
      setRosterSubmitting(false);
    }
  };

  const handleAddSelectedPickerStudents = async () => {
    if (!rosterModalExam || pickerSelectedRolls.length === 0) return;
    setRosterSubmitting(true);
    setRosterNotice(null);
    try {
      const res = await api.exams.enrollStudents(rosterModalExam.id, {
        roll_numbers: pickerSelectedRolls,
        replace: rosterReplaceMode,
      });
      const updatedList = await api.exams.listStudents(rosterModalExam.id);
      setRosterStudents(updatedList);
      setPickerSelectedRolls([]);
      await loadExams();
      const missingMsg =
        res.not_found_roll_numbers.length > 0
          ? ` Not found: ${res.not_found_roll_numbers.slice(0, 8).join(", ")}${res.not_found_roll_numbers.length > 8 ? "..." : ""}`
          : "";
      setRosterNotice({
        text: `Added ${res.added_count} ticked student(s), ${res.enrolled_count} total enrolled.${missingMsg}`,
        ok: res.not_found_roll_numbers.length === 0,
      });
    } catch (err: unknown) {
      setRosterNotice({
        text: err instanceof Error ? err.message : "Failed to enroll selected students.",
        ok: false,
      });
    } finally {
      setRosterSubmitting(false);
    }
  };

  const handleUploadRosterFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !rosterModalExam) return;
    setRosterSubmitting(true);
    setRosterNotice(null);
    try {
      const res = await api.exams.importStudentsFile(rosterModalExam.id, file, rosterReplaceMode);
      const updatedList = await api.exams.listStudents(rosterModalExam.id);
      setRosterStudents(updatedList);
      await loadExams();
      const missingMsg =
        res.not_found_roll_numbers.length > 0
          ? ` Not found: ${res.not_found_roll_numbers.slice(0, 8).join(", ")}${res.not_found_roll_numbers.length > 8 ? "..." : ""}`
          : "";
      setRosterNotice({
        text: `Imported file: ${res.added_count} added, ${res.enrolled_count} total enrolled.${missingMsg}`,
        ok: res.not_found_roll_numbers.length === 0,
      });
    } catch (err: unknown) {
      setRosterNotice({
        text: err instanceof Error ? err.message : "Failed to import roll numbers file.",
        ok: false,
      });
    } finally {
      setRosterSubmitting(false);
    }
  };

  const handleRemoveRosterStudent = async (studentId: number) => {
    if (!rosterModalExam) return;
    try {
      await api.exams.removeStudent(rosterModalExam.id, studentId);
      setRosterStudents((prev) => prev.filter((s) => s.student_id !== studentId));
      await loadExams();
    } catch (err: unknown) {
      setRosterNotice({
        text: err instanceof Error ? err.message : "Failed to remove student.",
        ok: false,
      });
    }
  };

  const openAddModal = () => {
    duplicateDeptTouchedRef.current = false;
    setIsDuplicatingExam(false);
    setFormError("");
    setFormData(defaultFormData);
    setIsAddModalOpen(true);
  };

  const handleDuplicateExam = async (exam: ApiExam) => {
    duplicateDeptTouchedRef.current = false;
    setIsDuplicatingExam(true);
    setFormError("");
    const exType: "MID" | "SEM" = exam.exam_type === "SEM" ? "SEM" : "MID";
    const exSubdiv: "MID_1" | "MID_2" | "REGULAR" | "SUPPLEMENTARY" =
      exam.exam_subdivision || (exType === "SEM" ? "REGULAR" : "MID_1");

    setFormData({
      examCode: exam.subject_code,
      title: exam.subject_name,
      date: addOneDayIso(exam.exam_date),
      startTime: exam.start_time,
      endTime: exam.end_time,
      session: exam.session,
      semester: exam.semester,
      examType: exType,
      examSubdivision: exSubdiv,
      departmentCodes: [],
      supplyRollNumbersText: "",
    });
    setIsAddModalOpen(true);

    try {
      const enrolled = await api.exams.listStudents(exam.id);
      if (duplicateDeptTouchedRef.current || enrolled.length === 0) return;
      if (exSubdiv === "SUPPLEMENTARY") {
        const rollsText = enrolled.map((s) => s.roll_number).join(", ");
        setFormData((prev) =>
          prev.supplyRollNumbersText ? prev : { ...prev, supplyRollNumbersText: rollsText }
        );
      } else {
        const uniqueDepts = Array.from(
          new Set(enrolled.map((s) => s.department_code).filter(Boolean))
        );
        if (uniqueDepts.length > 0 && uniqueDepts.length < availableBranches.length) {
          setFormData((prev) => ({ ...prev, departmentCodes: uniqueDepts }));
        }
      }
    } catch {
      // Non-fatal: modal stays pre-filled with exam details even if student fetch fails
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.title || !formData.examCode) return;

    setIsSubmitting(true);
    setFormError("");

    try {
      const parsedRolls = expandRollTokens(formData.supplyRollNumbersText);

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
        department_codes: formData.departmentCodes.length > 0 ? formData.departmentCodes : undefined,
        student_roll_numbers: parsedRolls.length > 0 ? parsedRolls : undefined,
      });

      setIsAddModalOpen(false);
      setIsDuplicatingExam(false);
      setFormData(defaultFormData);
      await loadExams();
    } catch (err: unknown) {
      setFormError(err instanceof Error ? err.message : "Failed to schedule examination.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const refreshWizardSlotOccupancy = async (examDate: string, session: string) => {
    if (!examDate) return;
    setWizardSlotLoading(true);
    try {
      const summary = await api.allocation.getSummary(undefined, {
        exam_date: examDate,
        session,
      });
      setWizardSlotOccupancy(summary.room_occupancy || {});
    } catch {
      setWizardSlotOccupancy({});
    } finally {
      setWizardSlotLoading(false);
    }
  };

  const openWizardModal = async () => {
    const initialDate = new Date().toISOString().slice(0, 10);
    const initialBranches = [...availableBranches];
    const branchPaperDefaults: Record<string, { code: string; name: string }> = {};
    for (const b of initialBranches) {
      branchPaperDefaults[b] = { code: "", name: "" };
    }
    setWizardDate(initialDate);
    setWizardSession("Morning (FN)");
    setWizardSubdivision("MID_1");
    setWizardSemester(5);
    setWizardBranches(initialBranches);
    setWizardPaperMode("single");
    setWizardSubjectCode("");
    setWizardSubjectName("");
    setWizardBranchPapers(branchPaperDefaults);
    setWizardSupplyRollsText("");
    setWizardRoomMode("auto");
    setWizardSelectedRoomIds(rooms.length > 0 ? [rooms[0].id] : []);
    setWizardAutoAssignInvig(true);
    setWizardError("");
    setWizardResult(null);
    setIsWizardOpen(true);

    await Promise.all([
      ensureExistingStudentsLoaded(),
      refreshWizardSlotOccupancy(initialDate, "Morning (FN)"),
    ]);
  };

  const toggleWizardBranch = (code: string) => {
    setWizardError("");
    setWizardBranches((prev) =>
      prev.includes(code) ? prev.filter((b) => b !== code) : [...prev, code]
    );
    setWizardBranchPapers((prev) =>
      prev[code] ? prev : { ...prev, [code]: { code: "", name: "" } }
    );
  };

  const toggleWizardRoom = (roomId: number) => {
    setWizardError("");
    setWizardSelectedRoomIds((prev) =>
      prev.includes(roomId) ? prev.filter((id) => id !== roomId) : [...prev, roomId]
    );
  };

  const handleWizardSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setWizardError("");

    const wizardExamType: "MID" | "SEM" =
      wizardSubdivision === "REGULAR" || wizardSubdivision === "SUPPLEMENTARY" ? "SEM" : "MID";
    const startTime = wizardSession === "Morning (FN)" ? "10:00 AM" : "02:00 PM";
    const endTime = wizardSession === "Morning (FN)" ? "01:00 PM" : "05:00 PM";
    const parsedSupplyRolls =
      wizardSubdivision === "SUPPLEMENTARY" ? expandRollTokens(wizardSupplyRollsText) : [];

    if (!wizardDate) {
      setWizardError("Please choose an exam date.");
      return;
    }

    if (wizardPaperMode === "single") {
      if (!wizardSubjectCode.trim() || !wizardSubjectName.trim()) {
        setWizardError("Please enter both Subject Code and Subject Name.");
        return;
      }
      if (wizardBranches.length === 0 && parsedSupplyRolls.length === 0) {
        setWizardError("Please select at least one branch (or enter supply roll numbers).");
        return;
      }
    } else {
      if (wizardBranches.length === 0) {
        setWizardError("Select at least one branch for branch-mapped papers.");
        return;
      }
      for (const b of wizardBranches) {
        const entry = wizardBranchPapers[b];
        if (!entry?.code?.trim() || !entry?.name?.trim()) {
          setWizardError(`Enter both Subject Code and Subject Name for ${b}.`);
          return;
        }
      }
    }

    if (wizardRoomMode === "specific" && wizardSelectedRoomIds.length === 0) {
      setWizardError("Please select at least one examination hall.");
      return;
    }
    if (wizardRoomMode === "auto" && rooms.length === 0) {
      setWizardError("No rooms are configured in the system. Add rooms first.");
      return;
    }

    setWizardSubmitting(true);
    try {
      const createdExams: ApiExam[] = [];
      if (wizardPaperMode === "single") {
        const created = await api.exams.create({
          subject_code: wizardSubjectCode.trim().toUpperCase(),
          subject_name: wizardSubjectName.trim(),
          exam_date: wizardDate,
          start_time: startTime,
          end_time: endTime,
          session: wizardSession,
          semester: Number(wizardSemester),
          academic_year: "2026-2027",
          status: "SCHEDULED",
          exam_type: wizardExamType,
          exam_subdivision: wizardSubdivision,
          department_codes: wizardBranches.length > 0 ? wizardBranches : undefined,
          student_roll_numbers: parsedSupplyRolls.length > 0 ? parsedSupplyRolls : undefined,
        });
        createdExams.push(created);
      } else {
        for (const b of wizardBranches) {
          const entry = wizardBranchPapers[b];
          const created = await api.exams.create({
            subject_code: entry.code.trim().toUpperCase(),
            subject_name: entry.name.trim(),
            exam_date: wizardDate,
            start_time: startTime,
            end_time: endTime,
            session: wizardSession,
            semester: Number(wizardSemester),
            academic_year: "2026-2027",
            status: "SCHEDULED",
            exam_type: wizardExamType,
            exam_subdivision: wizardSubdivision,
            department_codes: [b],
            student_roll_numbers: parsedSupplyRolls.length > 0 ? parsedSupplyRolls : undefined,
          });
          createdExams.push(created);
        }
      }

      const totalEnrolled = createdExams.reduce(
        (sum, ex) => sum + (ex.enrolled_students_count || 0),
        0
      );
      const roomIdsToUse =
        wizardRoomMode === "specific"
          ? wizardSelectedRoomIds
          : computeAutoPickedRoomIds(rooms, wizardSlotOccupancy, wizardExamType, totalEnrolled);

      const launchRes = await api.exams.launch(
        createdExams.length === 1
          ? {
              exam_id: createdExams[0].id,
              department_codes: wizardBranches.length > 0 ? wizardBranches : undefined,
              room_ids: roomIdsToUse,
              exam_type: wizardExamType,
              exam_subdivision: wizardSubdivision,
              auto_assign_invigilators: wizardAutoAssignInvig,
            }
          : {
              exam_ids: createdExams.map((ex) => ex.id),
              room_ids: roomIdsToUse,
              exam_type: wizardExamType,
              exam_subdivision: wizardSubdivision,
              auto_assign_invigilators: wizardAutoAssignInvig,
            }
      );

      setWizardResult(launchRes);
      await loadExams();
    } catch (err: unknown) {
      await loadExams();
      setWizardError(
        err instanceof Error ? err.message : "Quick Schedule & Auto-Allocate failed."
      );
    } finally {
      setWizardSubmitting(false);
    }
  };

  const handleExportExamsXlsx = async () => {
    if (isExportingXlsx) return;
    setIsExportingXlsx(true);
    try {
      const blob = await api.exams.exportXlsx();
      triggerBlobDownload(blob, `gkce_exams_${new Date().toISOString().slice(0, 10)}.xlsx`);
    } catch (err: unknown) {
      toast({
        variant: "error",
        title: "Export Failed",
        description: err instanceof Error ? err.message : "Could not export examinations to Excel.",
      });
    } finally {
      setIsExportingXlsx(false);
    }
  };

  const filteredExams = exams.filter((exam) => {
    if (subdivisionFilter !== "ALL" && exam.exam_subdivision !== subdivisionFilter) {
      return false;
    }
    if (sessionFilter === "FN" && !exam.session.toUpperCase().includes("MORNING") && !exam.session.toUpperCase().includes("(FN)")) {
      return false;
    }
    if (sessionFilter === "AN" && !exam.session.toUpperCase().includes("AFTERNOON") && !exam.session.toUpperCase().includes("(AN)")) {
      return false;
    }
    return true;
  });

  return (
    <div className="space-y-6">
      {/* 3-Step Pipeline Banner (Apple macOS / HarmonyOS Step Card) */}
      <div className="rounded-2xl md:rounded-3xl apple-glass-card p-4 md:p-4.5 border border-[#3F4756] bg-[#1A1D24]">
        <p className="text-xs font-bold text-[#F3F4F6] mb-2.5 tracking-tight">ROOT Workflow — Exam Allocation Pipeline</p>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-2xl bg-gradient-to-r from-[#D4B483] to-[#E2C79D] text-[#111318] font-semibold shadow-xs max-w-full">
            <span className="font-mono text-[10px] font-bold shrink-0">01</span>
            <span>Schedule Exam</span>
          </div>
          <ArrowRight className="h-3.5 w-3.5 text-[#D4B483] shrink-0 hidden sm:block" />
          <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-2xl bg-[#1A1D24] border border-[#3F4756] text-[#D4B483] font-semibold shadow-2xs max-w-full">
            <Rocket className="h-3.5 w-3.5 shrink-0" />
            <span>Run Allocation Engine</span>
          </div>
          <ArrowRight className="h-3.5 w-3.5 text-[#D4B483] shrink-0 hidden sm:block" />
          <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-2xl bg-[#1A1D24] border border-[#3B5E52] text-[#86EFAC] font-semibold shadow-2xs max-w-full">
            <CheckCircle2 className="h-3.5 w-3.5 text-[#86EFAC] shrink-0" />
            <span>Live for Students &amp; Invigilators</span>
          </div>
        </div>
      </div>

      {/* Header */}
      <div className="flex flex-col 2xl:flex-row 2xl:items-center justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-2xl font-black tracking-tight text-[#F3F4F6]">
              Examination Schedules &amp; Courses
            </h1>
            <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-[#232730] text-[#D4B483] border border-[#3F4756] shadow-2xs whitespace-nowrap shrink-0">
              {exams.length} Scheduled
            </span>
          </div>
          <p className="text-xs text-[#9CA3AF] mt-1">
            Real examination timetables, enrolled student lists, and seating engine triggers.
          </p>
        </div>

        <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center 2xl:justify-end gap-2.5 w-full 2xl:w-auto">
          <button
            type="button"
            onClick={() => void handleExportExamsXlsx()}
            disabled={isExportingXlsx || exams.length === 0}
            className="apple-btn-secondary inline-flex items-center justify-center gap-2 min-h-[44px] px-4 py-2 rounded-2xl text-xs font-semibold whitespace-nowrap shrink-0 touch-target w-full sm:w-auto disabled:opacity-50"
          >
            {isExportingXlsx ? (
              <Loader2 className="h-4 w-4 animate-spin text-[#86EFAC] shrink-0" />
            ) : (
              <FileSpreadsheet className="h-4 w-4 text-[#86EFAC] shrink-0" />
            )}
            <span>{isExportingXlsx ? "Exporting..." : "Export Excel"}</span>
          </button>

          <button
            type="button"
            onClick={() => setIsImportModalOpen(true)}
            className="apple-btn-secondary inline-flex items-center justify-center gap-2 min-h-[44px] px-4 py-2 rounded-2xl text-xs font-semibold whitespace-nowrap shrink-0 touch-target w-full sm:w-auto border-[#D4B483]/40 hover:border-[#D4B483]"
          >
            <UploadCloud className="h-4 w-4 text-[#D4B483] shrink-0" />
            <span>Import &amp; Auto-Allocate</span>
            <span className="text-[10px] font-mono px-1.5 py-0.5 leading-none rounded bg-[#111318] text-[#D4B483] border border-[#3F4756] whitespace-nowrap shrink-0">
              JSON · Excel · CSV
            </span>
          </button>

          <button
            type="button"
            onClick={() => void openWizardModal()}
            className="apple-btn-secondary inline-flex items-center justify-center gap-2 min-h-[44px] px-4 py-2 rounded-2xl text-xs font-semibold whitespace-nowrap shrink-0 touch-target w-full sm:w-auto border-[#3B5E52] text-[#86EFAC] hover:bg-[#1C2D27]/50"
          >
            <Wand2 className="h-4 w-4 text-[#86EFAC] shrink-0" />
            <span>Quick Allocate Wizard</span>
          </button>

          <button
            onClick={openAddModal}
            className="apple-btn-primary inline-flex items-center justify-center gap-2 min-h-[44px] px-5 py-2 rounded-2xl text-xs font-semibold whitespace-nowrap shrink-0 shadow-sm transition touch-target w-full sm:w-auto"
          >
            <Plus className="h-4 w-4 shrink-0" />
            <span>Schedule Examination</span>
          </button>
        </div>
      </div>

      {/* Auto-Allocate on Exam Upload Module Callout */}
      <div className="apple-glass-card rounded-2xl p-4 border border-[#3B5E52]/70 bg-[#1C2D27]/25 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="space-y-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-xs font-bold text-[#F3F4F6]">
              Auto-Allocate Rooms &amp; Invigilators on Exam Upload
            </span>
            <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-[#1C2D27] text-[#86EFAC] border border-[#3B5E52] whitespace-nowrap shrink-0">
              CSV · XLSX · JSON
            </span>
          </div>
          <p className="text-[11px] text-[#9CA3AF]">
            Upload an exam sheet containing <span className="font-mono text-[#D4B483]">department</span> and{" "}
            <span className="font-mono text-[#D4B483]">rooms</span> (e.g. <span className="font-mono text-[#D4B483]">001,002</span> or{" "}
            <span className="font-mono text-[#86EFAC]">AUTO</span>), or launch the no-file wizard to schedule &amp; allocate in one step.
          </p>
        </div>
        <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-2 lg:shrink-0">
          <button
            type="button"
            onClick={async () => {
              try {
                const blob = await api.exams.downloadImportTemplate("xlsx");
                triggerBlobDownload(blob, "exams_sample_template.xlsx");
              } catch (err: unknown) {
                toast({
                  variant: "error",
                  title: "Download Failed",
                  description: err instanceof Error ? err.message : "Could not download sample template.",
                });
              }
            }}
            className="apple-btn-secondary min-h-[44px] md:min-h-0 md:h-9 w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-3 rounded-2xl md:rounded-xl text-xs font-semibold whitespace-nowrap shrink-0"
          >
            <FileSpreadsheet className="h-3.5 w-3.5 text-[#86EFAC] shrink-0" />
            <span>Sample Excel</span>
          </button>
          <button
            type="button"
            onClick={() => void openWizardModal()}
            className="apple-btn-secondary min-h-[44px] md:min-h-0 md:h-9 w-full sm:w-auto inline-flex items-center justify-center gap-2 px-4 rounded-2xl md:rounded-xl text-xs font-semibold border-[#D4B483]/60 text-[#D4B483] hover:bg-[#232730] whitespace-nowrap shrink-0"
          >
            <Wand2 className="h-3.5 w-3.5 text-[#D4B483] shrink-0" />
            <span>Quick Allocate Wizard</span>
          </button>
          <button
            type="button"
            onClick={() => setIsImportModalOpen(true)}
            className="apple-btn-primary min-h-[44px] md:min-h-0 md:h-9 w-full sm:w-auto inline-flex items-center justify-center gap-2 px-4 rounded-2xl md:rounded-xl text-xs font-semibold whitespace-nowrap shrink-0"
          >
            <UploadCloud className="h-3.5 w-3.5 shrink-0" />
            <span>Upload &amp; Auto-Allocate</span>
          </button>
        </div>
      </div>

      {/* Apple Segmented Filter Tabs */}
      <div className="flex flex-col 2xl:flex-row 2xl:items-center justify-between gap-3 pb-1">
        <div className="w-full 2xl:w-auto min-w-0 overflow-x-auto no-scrollbar">
          <div className="apple-segmented-group p-1 rounded-2xl border border-[#2E333D] bg-[#232730] inline-flex items-center gap-1">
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
                className={`min-h-[44px] md:min-h-0 px-3.5 py-2 md:py-1.5 rounded-xl text-xs transition-colors whitespace-nowrap shrink-0 ${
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

        <div className="w-full 2xl:w-auto min-w-0 overflow-x-auto no-scrollbar">
          <div className="apple-segmented-group p-1 rounded-2xl border border-[#2E333D] bg-[#232730] inline-flex items-center gap-1">
            {[
              { id: "ALL", label: "All Sessions" },
              { id: "FN", label: "Morning (FN)" },
              { id: "AN", label: "Afternoon (AN)" },
            ].map((sTab) => (
              <button
                key={sTab.id}
                onClick={() => setSessionFilter(sTab.id)}
                className={`min-h-[44px] md:min-h-0 px-3 py-2 md:py-1.5 rounded-xl text-xs transition-colors whitespace-nowrap shrink-0 ${
                  sessionFilter === sTab.id
                    ? "apple-segmented-item-active"
                    : "apple-segmented-item-inactive"
                }`}
              >
                {sTab.label}
              </button>
            ))}
          </div>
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
              className="apple-glass-card rounded-2xl md:rounded-3xl p-4 sm:p-5.5 shadow-sm flex flex-col justify-between space-y-4 min-w-0 transition-[transform,border-color,box-shadow] duration-200 hover:-translate-y-1 cv-auto"
            >
              <div className="min-w-0">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-1.5 flex-wrap min-w-0">
                    <span className="px-2 py-0.5 rounded text-[11px] font-mono font-bold bg-[#232730] text-[#D4B483] border border-[#3F4756] whitespace-nowrap">
                      {exam.subject_code}
                    </span>
                    <span className={`px-2 py-0.5 rounded text-[10px] font-bold border whitespace-nowrap ${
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
                  <span className={`text-[10px] px-2.5 py-0.5 rounded-full font-bold border shrink-0 whitespace-nowrap ${
                    exam.status === "ACTIVE"
                      ? "bg-[#1C2D27] text-[#86EFAC] border-[#3B5E52]"
                      : exam.status === "SCHEDULED"
                      ? "bg-[#2E261B] text-[#FCD34D] border-[#6B5335]"
                      : "bg-[#232730] text-[#9CA3AF] border-[#3F4756]"
                  }`}>
                    {exam.status}
                  </span>
                </div>

                <h3 className="font-extrabold text-base text-[#F3F4F6] mt-2 break-words">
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
                <div className={`text-[10px] font-semibold px-2.5 py-1.5 rounded-lg ${launchResult.ok ? "bg-[#1C2D27] text-[#86EFAC]" : "bg-[#2D1A1E] text-[#FDA4AF]"}`}>
                  {launchResult.message}
                </div>
              )}

              <div className="pt-3 border-t border-[#2E333D] flex flex-col sm:flex-row sm:flex-wrap sm:items-center justify-between gap-2.5 sm:gap-2">
                {exam.status === "ACTIVE" ? (
                  <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
                    <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-[#86EFAC] bg-[#1C2D27] min-h-[44px] md:min-h-0 px-3 py-1.5 rounded-xl border border-[#3B5E52] shrink-0 whitespace-nowrap">
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                      <span>Live — {exam.allocated_students_count}</span>
                    </span>
                    <button
                      onClick={() => openLaunchModal(exam)}
                      title="Re-launch with specific branch or room"
                      className="min-h-[44px] md:min-h-0 flex-1 sm:flex-initial justify-center px-3 py-1.5 rounded-xl text-[#D4B483] hover:bg-[#232730] border border-[#3F4756] text-[11px] font-semibold inline-flex items-center gap-1 transition shadow-2xs shrink-0 whitespace-nowrap"
                    >
                      <Rocket className="h-3 w-3 text-[#D4B483] shrink-0" />
                      <span>Re-Launch</span>
                    </button>
                  </div>
                ) : (
                  <button
                    onClick={() => openLaunchModal(exam)}
                    className="apple-btn-primary w-full sm:w-auto min-h-[44px] md:min-h-0 inline-flex items-center justify-center gap-1.5 text-xs font-semibold px-4 py-2 rounded-2xl shadow-xs transition shrink-0 whitespace-nowrap"
                  >
                    <Rocket className="h-3.5 w-3.5 shrink-0" />
                    <span>Launch &amp; Allocate</span>
                  </button>
                )}
                <div className="flex items-center justify-between sm:justify-end gap-1.5 shrink-0 flex-wrap w-full sm:w-auto">
                  <button
                    type="button"
                    onClick={() => void openRosterModal(exam)}
                    title="View or upload enrolled candidates (essential for supply exams)"
                    className={`min-h-[44px] md:min-h-0 px-3 py-1.5 rounded-xl border text-[11px] font-semibold inline-flex items-center justify-center gap-1 transition whitespace-nowrap ${
                      exam.exam_subdivision === "SUPPLEMENTARY" && exam.enrolled_students_count === 0
                        ? "bg-[#2E261B] text-[#FCD34D] border-[#6B5335] hover:bg-[#3A3022]"
                        : "bg-[#111318] text-[#9CA3AF] border-[#2E333D] hover:text-[#F3F4F6] hover:border-[#3F4756]"
                    }`}
                  >
                    <UserPlus className="h-3 w-3 shrink-0" />
                    <span>{exam.exam_subdivision === "SUPPLEMENTARY" ? "Supply List" : "Candidates"}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDuplicateExam(exam)}
                    title="Duplicate exam to next date (+1 day)"
                    className="min-h-[44px] md:min-h-0 px-3 py-1.5 rounded-xl border border-[#2E333D] bg-[#111318] text-[#9CA3AF] hover:text-[#D4B483] hover:border-[#3F4756] text-[11px] font-semibold inline-flex items-center justify-center gap-1 transition whitespace-nowrap"
                  >
                    <Copy className="h-3 w-3 shrink-0" />
                    <span>Duplicate</span>
                  </button>
                  <Link
                    href={`/root/allocation?examId=${exam.id}`}
                    className="min-h-[44px] md:min-h-0 inline-flex items-center text-[11px] md:text-[10px] font-semibold text-[#9CA3AF] hover:text-[#D4B483] transition px-2 md:px-1 whitespace-nowrap"
                  >
                    Allocate →
                  </Link>
                  <button
                    onClick={() => setDeleteConfirmExam(exam)}
                    disabled={deletingId === exam.id}
                    title="Delete this exam"
                    aria-label={`Delete ${exam.subject_code}`}
                    className="min-h-[44px] min-w-[44px] md:min-h-0 md:min-w-0 md:p-1.5 inline-flex items-center justify-center rounded-xl text-[#6B7280] hover:text-[#FDA4AF] hover:bg-[#2D1A1E] transition disabled:opacity-50 shrink-0"
                  >
                    <Trash2 className="h-4 w-4 md:h-3.5 md:w-3.5" />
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
            <div className="flex items-start gap-3">
              <div className="h-10 w-10 rounded-2xl bg-[#2D1A1E] flex items-center justify-center text-[#FDA4AF] border border-[#7F1D1D] shrink-0">
                <Trash2 className="h-5 w-5 text-[#FDA4AF]" />
              </div>
              <div className="min-w-0">
                <h3 className="font-bold text-[#F3F4F6] text-sm">Delete Examination?</h3>
                <p className="text-xs text-[#9CA3AF] mt-0.5 break-words">
                  This will permanently delete <strong>{deleteConfirmExam.subject_code}</strong> — {deleteConfirmExam.subject_name} and all its allocations &amp; attendance records.
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2.5 pt-2">
              <button
                onClick={() => setDeleteConfirmExam(null)}
                className="apple-btn-secondary flex-1 min-h-[44px] md:min-h-0 md:h-9 text-xs font-semibold whitespace-nowrap"
              >
                Cancel
              </button>
              <button
                onClick={handleDeleteExam}
                disabled={deletingId !== null}
                className="flex-1 min-h-[44px] md:min-h-0 md:h-9 px-4 rounded-2xl bg-[#2D1A1E] hover:bg-[#3D2228] text-[#FDA4AF] hover:text-[#F87171] border border-[#7F1D1D] text-xs font-bold transition disabled:opacity-60 inline-flex items-center justify-center gap-1.5 shadow-xs whitespace-nowrap"
              >
                {deletingId !== null ? <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" /> : <Trash2 className="h-3.5 w-3.5 shrink-0" />}
                <span>Delete Permanently</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Add Exam Modal */}
      {isAddModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-md p-4 animate-in fade-in duration-200">
          <div className="apple-glass-card rounded-3xl max-w-md w-full shadow-2xl max-h-[90vh] flex flex-col overflow-hidden border border-[#2E333D]">
            <div className="px-6 py-4 sm:px-7 border-b border-[#2E333D] flex items-start justify-between gap-3 shrink-0">
              <div className="min-w-0">
                <h3 className="text-base font-bold text-[#F3F4F6] tracking-tight">
                  {isDuplicatingExam ? "Duplicate Examination (Next Date)" : "Schedule New Examination"}
                </h3>
                {isDuplicatingExam && (
                  <p className="text-[11px] text-[#D4B483] mt-0.5">
                    Pre-filled from previous exam with date advanced by +1 day.
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => {
                  setIsAddModalOpen(false);
                  setIsDuplicatingExam(false);
                }}
                aria-label="Close modal"
                className="p-1 rounded-xl text-[#6B7280] hover:text-[#9CA3AF] hover:bg-[#232730] transition shrink-0"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleCreate} className="flex-1 flex flex-col min-h-0 text-xs">
              <div className="flex-1 overflow-y-auto px-6 py-4 sm:px-7 space-y-3.5">
                {formError && (
                  <div className="p-2.5 rounded-xl bg-[#2D1A1E] text-[#FDA4AF] text-xs flex items-center gap-2">
                    <AlertCircle className="h-4 w-4 shrink-0" />
                    <span>{formError}</span>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-semibold text-[#9CA3AF] mb-1.5">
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
                      className="w-full h-10 px-3 rounded-xl border border-[#2E333D] bg-[#111318] uppercase focus:ring-2 focus:ring-[#D4B483]/20 focus:border-[#D4B483] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-[#9CA3AF] mb-1.5">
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
                      className="w-full h-10 px-3 rounded-xl border border-[#2E333D] bg-[#111318] focus:ring-2 focus:ring-[#D4B483]/20 focus:border-[#D4B483] focus:outline-none"
                    />
                  </div>
                </div>

                <div>
                  <label className="block font-semibold text-[#9CA3AF] mb-1.5">
                    Subject Name
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Artificial Intelligence & Machine Learning"
                    value={formData.title}
                    onChange={(e) => setFormData({ ...formData, title: e.target.value })}
                    className="w-full h-10 px-3 rounded-xl border border-[#2E333D] bg-[#111318] focus:ring-2 focus:ring-[#D4B483]/20 focus:border-[#D4B483] focus:outline-none"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-semibold text-[#9CA3AF] mb-1.5">
                      Exam Date
                    </label>
                    <input
                      type="date"
                      required
                      value={formData.date}
                      onChange={(e) => setFormData({ ...formData, date: e.target.value })}
                      className="w-full h-10 px-3 rounded-xl border border-[#2E333D] bg-[#111318] focus:ring-2 focus:ring-[#D4B483]/20 focus:border-[#D4B483] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-[#9CA3AF] mb-1.5">
                      Session Slot (FN / AN)
                    </label>
                    <div className="grid grid-cols-2 gap-1.5 h-10">
                      <button
                        type="button"
                        onClick={() =>
                          setFormData({
                            ...formData,
                            session: "Morning (FN)",
                            startTime: "10:00 AM",
                            endTime: "01:00 PM",
                          })
                        }
                        className={`h-full px-2 rounded-xl border text-[11px] font-semibold flex items-center justify-center gap-1 transition whitespace-nowrap ${
                          formData.session === "Morning (FN)"
                            ? "bg-[#232730] text-[#D4B483] border-[#3F4756]"
                            : "bg-[#111318] text-[#9CA3AF] border-[#2E333D] hover:bg-[#232730]"
                        }`}
                      >
                        <Sun className="h-3.5 w-3.5 shrink-0" />
                        <span>Morning (FN)</span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setFormData({
                            ...formData,
                            session: "Afternoon (AN)",
                            startTime: "02:00 PM",
                            endTime: "05:00 PM",
                          })
                        }
                        className={`h-full px-2 rounded-xl border text-[11px] font-semibold flex items-center justify-center gap-1 transition whitespace-nowrap ${
                          formData.session === "Afternoon (AN)"
                            ? "bg-[#262130] text-[#D8B4FE] border-[#554869]"
                            : "bg-[#111318] text-[#9CA3AF] border-[#2E333D] hover:bg-[#232730]"
                        }`}
                      >
                        <Sunset className="h-3.5 w-3.5 shrink-0" />
                        <span>Afternoon (AN)</span>
                      </button>
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-semibold text-[#9CA3AF] mb-1.5">
                      Start Time
                    </label>
                    <input
                      type="text"
                      value={formData.startTime}
                      onChange={(e) =>
                        setFormData({ ...formData, startTime: e.target.value })
                      }
                      className="w-full h-10 px-3 rounded-xl border border-[#2E333D] bg-[#111318] focus:ring-2 focus:ring-[#D4B483]/20 focus:border-[#D4B483] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-[#9CA3AF] mb-1.5">
                      End Time
                    </label>
                    <input
                      type="text"
                      value={formData.endTime}
                      onChange={(e) =>
                        setFormData({ ...formData, endTime: e.target.value })
                      }
                      className="w-full h-10 px-3 rounded-xl border border-[#2E333D] bg-[#111318] focus:ring-2 focus:ring-[#D4B483]/20 focus:border-[#D4B483] focus:outline-none"
                    />
                  </div>
                </div>

                <div className="space-y-2">
                  <label className="block font-semibold text-[#9CA3AF]">
                    Examination Regulation & Seating Policy
                  </label>
                  <div className="grid grid-cols-2 gap-2">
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
                    <span className="text-[11px] font-semibold text-[#9CA3AF] block mb-1.5">
                      {formData.examType === "MID" ? "Mid Examination Series" : "Semester Scheme Category"}
                    </span>
                    {formData.examType === "MID" ? (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => setFormData({ ...formData, examSubdivision: "MID_1" })}
                          className={`p-2 rounded-lg text-left border text-xs transition ${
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
                          className={`p-2 rounded-lg text-left border text-xs transition ${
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
                          className={`p-2 rounded-lg text-left border text-xs transition ${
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
                          className={`p-2 rounded-lg text-left border text-xs transition ${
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

                {formData.examSubdivision === "SUPPLEMENTARY" ? (
                  <div className="p-3 rounded-xl bg-[#2E261B]/45 border border-[#6B5335] space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <label className="font-bold text-[#FCD34D] text-[11px]">
                        Supply Candidate Roll Numbers (Optional Now)
                      </label>
                      <span className="text-[10px] text-[#FCD34D]/80 whitespace-nowrap shrink-0">Backlogs only</span>
                    </div>
                    <p className="text-[10.5px] text-[#9CA3AF]">
                      Supplementary exams do not enroll regular students. Paste backlog roll numbers or ranges like{" "}
                      <span className="font-mono text-[#D4B483]">23JK1A0501-23JK1A0520</span>, or upload a CSV/Excel list after saving.
                    </p>
                    <textarea
                      rows={3}
                      placeholder="e.g. 23JK1A0501-23JK1A0520, 23CS001, 24F81A0501"
                      value={formData.supplyRollNumbersText}
                      onChange={(e) =>
                        setFormData({ ...formData, supplyRollNumbersText: e.target.value })
                      }
                      className="w-full p-2.5 rounded-xl border border-[#3F4756] bg-[#111318] font-mono text-[11px] text-[#F3F4F6] focus:ring-2 focus:ring-[#D4B483]/20 focus:border-[#D4B483] focus:outline-none"
                    />
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <label className="font-semibold text-[#9CA3AF]">
                        Eligible Branches (Leave empty for All)
                      </label>
                      {formData.departmentCodes.length > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            duplicateDeptTouchedRef.current = true;
                            setFormData({ ...formData, departmentCodes: [] });
                          }}
                          className="text-[10px] text-[#D4B483] hover:underline whitespace-nowrap shrink-0"
                        >
                          Reset to All
                        </button>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {availableBranches.map((code) => {
                        const active = formData.departmentCodes.includes(code);
                        return (
                          <button
                            key={code}
                            type="button"
                            onClick={() => {
                              duplicateDeptTouchedRef.current = true;
                              const next = active
                                ? formData.departmentCodes.filter((c) => c !== code)
                                : [...formData.departmentCodes, code];
                              setFormData({ ...formData, departmentCodes: next });
                            }}
                            className={`px-2.5 py-1 rounded-lg border text-[10.5px] font-bold transition whitespace-nowrap ${
                              active
                                ? "bg-[#232730] text-[#D4B483] border-[#3F4756]"
                                : "bg-[#111318] text-[#9CA3AF] border-[#2E333D] hover:bg-[#232730]"
                            }`}
                          >
                            {code}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              <div className="px-6 py-4 sm:px-7 border-t border-[#2E333D] flex items-center justify-end gap-2.5 shrink-0 bg-[#1A1D24]/60">
                <button
                  type="button"
                  onClick={() => setIsAddModalOpen(false)}
                  className="apple-btn-secondary px-4 py-2 text-xs font-semibold whitespace-nowrap"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="apple-btn-primary px-5 py-2 text-xs font-semibold shadow-xs disabled:opacity-50 whitespace-nowrap"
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
          <div className="apple-glass-card rounded-3xl max-w-2xl w-full shadow-2xl max-h-[92vh] flex flex-col overflow-hidden border border-[#2E333D]">
            {/* Modal Header */}
            <div className="px-6 py-4 sm:px-7 flex items-start justify-between gap-3 border-b border-[#2E333D] shrink-0">
              <div className="flex items-start gap-2.5 min-w-0">
                <div className="h-9 w-9 rounded-2xl bg-gradient-to-tr from-[#D4B483] to-[#E2C79D] text-[#111318] flex items-center justify-center shadow-xs shrink-0">
                  <Rocket className="h-5 w-5" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-base font-bold text-[#F3F4F6] tracking-tight">
                    Launch Examination &amp; Dispatch Seating
                  </h3>
                  <p className="text-xs text-[#9CA3AF]">
                    Select target department branch(es) and room(s) to seat candidates and notify mobiles.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setLaunchModalExam(null);
                  setLaunchSuccess(null);
                }}
                aria-label="Close modal"
                className="p-1 rounded-xl text-[#6B7280] hover:text-[#9CA3AF] hover:bg-[#232730] transition shrink-0"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-6 py-4 sm:px-7 space-y-4">
              {/* Exam Information Banner */}
              <div className="p-3.5 rounded-2xl bg-[#232730] border border-[#3F4756] flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono font-bold text-[#D4B483] bg-[#1A1D24] px-2 py-0.5 rounded-lg border border-[#3F4756] whitespace-nowrap">
                      {launchModalExam.subject_code}
                    </span>
                    <span className="font-extrabold text-[#F3F4F6] break-words">
                      {launchModalExam.subject_name}
                    </span>
                  </div>
                  <div className="text-[11px] text-[#9CA3AF] mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <span>Semester {launchModalExam.semester}</span>
                    <span>•</span>
                    <span>{launchModalExam.exam_date}</span>
                    <span>•</span>
                    <span>{launchModalExam.start_time} - {launchModalExam.end_time}</span>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 self-start sm:self-auto shrink-0 bg-[#1A1D24] px-3 py-1.5 rounded-xl border border-[#3F4756] whitespace-nowrap">
                  <Users className="h-3.5 w-3.5 text-[#D4B483] shrink-0" />
                  <span className="font-bold text-[#F3F4F6]">
                    {launchModalExam.enrolled_students_count} Enrolled
                  </span>
                </div>
              </div>

              {launchModalExam.exam_subdivision === "SUPPLEMENTARY" && launchModalExam.enrolled_students_count === 0 && (
                <div className="p-3 rounded-2xl bg-[#2E261B] border border-[#6B5335] text-[#FCD34D] text-xs flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <AlertCircle className="h-4 w-4 shrink-0" />
                    <span>No supply students are enrolled yet for this supplementary paper.</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      const ex = launchModalExam;
                      setLaunchModalExam(null);
                      void openRosterModal(ex);
                    }}
                    className="px-2.5 py-1 rounded-xl bg-[#1A1D24] border border-[#6B5335] text-[#FCD34D] font-bold text-[11px] shrink-0 hover:bg-[#232730] whitespace-nowrap"
                  >
                    Add Supply Students →
                  </button>
                </div>
              )}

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
                    <div className="min-w-0">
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

                  <div className="flex flex-wrap items-center justify-end gap-2.5 pt-2">
                    <Link
                      href="/root/allocation"
                      className="apple-btn-secondary px-4 py-2 text-xs font-semibold whitespace-nowrap"
                    >
                      View in Seating Matrix →
                    </Link>
                    <button
                      onClick={() => {
                        setLaunchModalExam(null);
                        setLaunchSuccess(null);
                      }}
                      className="apple-btn-primary px-5 py-2 text-xs font-semibold whitespace-nowrap"
                    >
                      Done
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-4 text-xs">
                  {/* 1. Branch Selector (Select Particular Branch or All) */}
                  <div className="p-4 rounded-2xl bg-[#111318]/80 border border-[#2E333D] space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 font-bold text-[#F3F4F6]">
                        <Layers className="h-4 w-4 text-[#D4B483] shrink-0" />
                        <span>1. Select Academic Branch (Department)</span>
                      </div>
                      <div className="flex items-center gap-1.5 text-[11px] shrink-0">
                        <button
                          type="button"
                          onClick={selectAllBranches}
                          className="font-semibold text-[#D4B483] hover:text-[#D4B483] hover:underline px-1 whitespace-nowrap"
                        >
                          All ({availableBranches.length})
                        </button>
                        <span className="text-[#4B5563]">|</span>
                        <button
                          type="button"
                          onClick={() => setSelectedBranches(["CSE"])}
                          className="font-semibold text-[#9CA3AF] hover:text-[#9CA3AF] hover:underline px-1 whitespace-nowrap"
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
                            className={`flex items-center justify-between p-2 rounded-xl border transition min-w-0 ${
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
                              className={`text-[9.5px] px-1.5 py-0.5 rounded transition shrink-0 ml-1 whitespace-nowrap ${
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
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 font-bold text-[#F3F4F6]">
                        <DoorOpen className="h-4 w-4 text-[#D4B483] shrink-0" />
                        <span>2. Select Examination Hall(s)</span>
                      </div>
                      <div className="flex items-center gap-1.5 text-[11px] shrink-0">
                        <button
                          type="button"
                          onClick={selectAllRooms}
                          className="font-semibold text-[#D4B483] hover:text-[#D4B483] hover:underline px-1 whitespace-nowrap"
                        >
                          All ({rooms.length})
                        </button>
                        <span className="text-[#4B5563]">|</span>
                        <button
                          type="button"
                          onClick={selectFirstHallRooms}
                          className="font-semibold text-[#9CA3AF] hover:text-[#F3F4F6] hover:underline px-1 whitespace-nowrap"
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
                          const cap = isSem ? (rm.total_benches || 24) : rm.capacity;
                          return (
                            <div
                              key={rm.id}
                              className={`flex items-center justify-between px-2 py-1.5 rounded-lg border text-xs transition min-w-0 ${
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
                                <span className="text-[9.5px] opacity-70 shrink-0">({cap}s)</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => selectOnlyRoom(rm.id)}
                                title={`Select only Room ${rm.room_number}`}
                                className={`text-[9px] px-1 py-0.5 rounded transition shrink-0 ml-1 whitespace-nowrap ${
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

                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-medium text-[#9CA3AF] px-0.5">
                      <span>
                        {selectedRoomIds.length === 1
                          ? `✓ 1 particular hall selected (Room ${rooms.find((r) => r.id === selectedRoomIds[0])?.room_number})`
                          : `✓ ${selectedRoomIds.length} of ${rooms.length} halls selected`}
                      </span>
                      <span className="font-bold text-[#F3F4F6] whitespace-nowrap">
                        Capacity: {selectedRoomIds.reduce((acc, id) => {
                          const r = rooms.find((rm) => rm.id === id);
                          return acc + (launchExamType === "SEM" ? (r?.total_benches || 24) : (r?.capacity || 48));
                        }, 0)} seats
                      </span>
                    </div>
                  </div>

                  {/* 3. Seating Scheme & Invigilation Controls */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="p-3.5 rounded-2xl bg-[#111318]/80 border border-[#2E333D] space-y-2 min-w-0">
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
                          <div className="text-[9.5px] opacity-80">Dual 2/Bench (48/Hall)</div>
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
                          <div className="text-[9.5px] opacity-80">Single 1/Bench (24/Hall)</div>
                        </button>
                      </div>
                    </div>

                    <div className="p-3.5 rounded-2xl bg-[#111318]/80 border border-[#2E333D] space-y-2 flex flex-col justify-between min-w-0">
                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                        <label className="font-bold text-[#F3F4F6] block">
                          4. Faculty Invigilator Duty
                        </label>
                        <span className="text-[10px] font-bold text-[#D4B483] bg-[#232730]/70 px-2 py-0.5 rounded-full whitespace-nowrap shrink-0">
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
                          className="w-full h-9 px-2.5 rounded-xl border border-[#2E333D] bg-[#1A1D24] text-xs font-medium text-[#F3F4F6] focus:ring-2 focus:ring-[#D4B483]/20 focus:border-[#D4B483] focus:outline-none"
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
                              <Check className="h-3 w-3 shrink-0" /> Particular invigilator selected for appointed hall.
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
                    <div className="flex flex-wrap items-center justify-between gap-2 font-bold text-[#F3F4F6] text-xs">
                      <div className="flex items-center gap-2 min-w-0">
                        <Smartphone className="h-4 w-4 text-[#D4B483] shrink-0" />
                        <span>Instant Mobile Notification Dispatch (Students &amp; Invigilators)</span>
                      </div>
                      <span className="px-2 py-0.5 rounded-full text-[9px] bg-[#232730] text-[#D4B483] border border-[#3F4756] uppercase font-black whitespace-nowrap shrink-0">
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
                </div>
              )}
            </div>

            {!launchSuccess && (
              <div className="px-6 py-4 sm:px-7 border-t border-[#2E333D] flex flex-col-reverse sm:flex-row sm:items-center justify-end gap-2.5 shrink-0 bg-[#1A1D24]/60">
                <button
                  type="button"
                  onClick={() => {
                    setLaunchModalExam(null);
                    setLaunchSuccess(null);
                  }}
                  className="apple-btn-secondary min-h-[44px] md:min-h-0 px-4 py-2 text-xs font-semibold whitespace-nowrap w-full sm:w-auto"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={isLaunching || selectedBranches.length === 0 || selectedRoomIds.length === 0}
                  onClick={handleConfirmLaunch}
                  className="apple-btn-primary min-h-[44px] md:min-h-0 px-5 py-2 text-xs font-bold shadow-sm inline-flex items-center justify-center gap-2 disabled:opacity-50 text-center sm:whitespace-nowrap w-full sm:w-auto"
                >
                  {isLaunching ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin shrink-0" />
                      <span>Allocating &amp; Notifying Mobiles...</span>
                    </>
                  ) : (
                    <>
                      <Rocket className="h-4 w-4 shrink-0" />
                      <span>Launch Exam &amp; Notify Student Mobiles</span>
                    </>
                  )}
                </button>
              </div>
            )}
          </div>
        </div>
      )}
      {/* Supply / Candidate Roster Modal */}
      {rosterModalExam && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-md p-4 animate-in fade-in duration-200">
          <div className="apple-glass-card rounded-3xl max-w-2xl w-full shadow-2xl max-h-[92vh] flex flex-col overflow-hidden border border-[#2E333D]">
            <div className="px-6 py-4 sm:px-7 flex items-start justify-between gap-3 border-b border-[#2E333D] shrink-0">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="px-2 py-0.5 rounded bg-[#232730] text-[#D4B483] border border-[#3F4756] font-mono text-[11px] font-bold whitespace-nowrap">
                    {rosterModalExam.subject_code}
                  </span>
                  <h3 className="text-base font-bold text-[#F3F4F6]">
                    {rosterModalExam.exam_subdivision === "SUPPLEMENTARY"
                      ? "Supplementary / Backlog Candidates"
                      : "Enrolled Candidates Roster"}
                  </h3>
                </div>
                <p className="text-xs text-[#9CA3AF] mt-0.5">
                  {rosterModalExam.subject_name} • {rosterModalExam.exam_date} ({rosterModalExam.session})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setRosterModalExam(null)}
                aria-label="Close modal"
                className="p-1 rounded-xl text-[#6B7280] hover:text-[#9CA3AF] hover:bg-[#232730] shrink-0"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-6 py-4 sm:px-7 space-y-4">
              {rosterNotice && (
                <div
                  className={`p-3 rounded-xl border text-xs flex items-center gap-2 ${
                    rosterNotice.ok
                      ? "bg-[#1C2D27]/60 border-[#3B5E52] text-[#86EFAC]"
                      : "bg-[#2E261B]/60 border-[#6B5335] text-[#FCD34D]"
                  }`}
                >
                  {rosterNotice.ok ? (
                    <CheckCircle2 className="h-4 w-4 shrink-0" />
                  ) : (
                    <AlertCircle className="h-4 w-4 shrink-0" />
                  )}
                  <span>{rosterNotice.text}</span>
                </div>
              )}

              {/* Add / Upload Roll Numbers */}
              <div className="p-4 rounded-2xl bg-[#111318] border border-[#2E333D] space-y-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-bold text-[#F3F4F6]">
                    Enroll Specific Roll Numbers (Any Semester / Branch)
                  </span>
                  <label className="flex items-center gap-1.5 text-[11px] text-[#9CA3AF] cursor-pointer whitespace-nowrap">
                    <input
                      type="checkbox"
                      checked={rosterReplaceMode}
                      onChange={(e) => setRosterReplaceMode(e.target.checked)}
                      className="rounded border-[#3F4756]"
                    />
                    <span>Replace existing roster</span>
                  </label>
                </div>

                <p className="text-[11px] text-[#9CA3AF]">
                  Paste individual roll numbers or hyphenated ranges like{" "}
                  <span className="font-mono text-[#D4B483]">23JK1A0501-23JK1A0520</span> (comma, space, or newline separated).
                </p>

                <textarea
                  rows={2}
                  placeholder="Paste roll numbers or ranges: e.g. 23JK1A0501-23JK1A0520, 23CS001, 24F81A0501"
                  value={rosterRollInput}
                  onChange={(e) => setRosterRollInput(e.target.value)}
                  className="w-full p-2.5 rounded-xl border border-[#2E333D] bg-[#1A1D24] font-mono text-[11px] text-[#F3F4F6] focus:outline-none focus:border-[#D4B483]"
                />

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="apple-btn-secondary px-3 py-1.5 rounded-xl text-[11px] font-semibold cursor-pointer inline-flex items-center gap-1.5 whitespace-nowrap">
                      <UploadCloud className="h-3.5 w-3.5 text-[#D4B483] shrink-0" />
                      <span>Upload CSV / Excel / JSON</span>
                      <input
                        type="file"
                        accept=".csv,.xlsx,.xls,.json"
                        className="hidden"
                        onChange={handleUploadRosterFile}
                        disabled={rosterSubmitting}
                      />
                    </label>
                    <button
                      type="button"
                      onClick={async () => {
                        const blob = await api.exams.downloadStudentsTemplate(rosterModalExam.id, "csv");
                        triggerBlobDownload(blob, `${rosterModalExam.subject_code.toLowerCase()}_candidates_template.csv`);
                      }}
                      className="text-[11px] text-[#9CA3AF] hover:text-[#D4B483] underline whitespace-nowrap"
                    >
                      Download Template (.csv)
                    </button>
                  </div>

                  <button
                    type="button"
                    disabled={rosterSubmitting}
                    onClick={() => void handleEnrollRollNumbers()}
                    className="apple-btn-primary px-4 py-1.5 rounded-xl text-[11px] font-bold disabled:opacity-50 whitespace-nowrap"
                  >
                    {rosterSubmitting ? "Saving..." : rosterReplaceMode ? "Replace Roster" : "Add Roll Numbers"}
                  </button>
                </div>
              </div>

              {/* Pick Existing Students (Searchable Collapsible Checklist) */}
              {(() => {
                const enrolledRollSet = new Set(
                  rosterStudents.map((s) => s.roll_number.trim().toUpperCase())
                );
                const q = deferredPickerSearch.trim().toLowerCase();
                const filteredPickerStudents = existingStudents.filter((st) => {
                  const branchCode = (st.department_code || "").toUpperCase();
                  if (pickerBranchFilter !== "ALL" && branchCode !== pickerBranchFilter.toUpperCase()) {
                    return false;
                  }
                  if (!q) return true;
                  return (
                    st.roll_number.toLowerCase().includes(q) ||
                    st.name.toLowerCase().includes(q) ||
                    branchCode.toLowerCase().includes(q)
                  );
                });
                const displayedPickerStudents = filteredPickerStudents.slice(0, 200);
                const selectableVisibleRolls = displayedPickerStudents
                  .filter((st) => !enrolledRollSet.has(st.roll_number.trim().toUpperCase()))
                  .map((st) => st.roll_number.trim().toUpperCase());

                return (
                  <div className="rounded-2xl bg-[#111318] border border-[#2E333D] overflow-hidden text-xs">
                    <button
                      type="button"
                      onClick={() => {
                        const next = !showStudentPicker;
                        setShowStudentPicker(next);
                        if (next && !existingStudentsLoaded && !existingStudentsLoading) {
                          void ensureExistingStudentsLoaded();
                        }
                      }}
                      className="w-full px-4 py-2.5 flex items-center justify-between gap-2 text-left hover:bg-[#1A1D24] transition"
                    >
                      <div className="flex flex-wrap items-center gap-2 min-w-0">
                        <UserPlus className="h-3.5 w-3.5 text-[#D4B483] shrink-0" />
                        <span className="font-bold text-[#F3F4F6]">Pick Existing Students</span>
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-mono bg-[#232730] text-[#9CA3AF] border border-[#3F4756] whitespace-nowrap">
                          {existingStudentsLoading
                            ? "Loading..."
                            : `${filteredPickerStudents.length} available`}
                        </span>
                        {pickerSelectedRolls.length > 0 && (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#1C2D27] text-[#86EFAC] border border-[#3B5E52] whitespace-nowrap">
                            {pickerSelectedRolls.length} selected
                          </span>
                        )}
                      </div>
                      {showStudentPicker ? (
                        <ChevronUp className="h-4 w-4 text-[#9CA3AF] shrink-0" />
                      ) : (
                        <ChevronDown className="h-4 w-4 text-[#9CA3AF] shrink-0" />
                      )}
                    </button>

                    {showStudentPicker && (
                      <div className="px-4 pb-3.5 pt-2 border-t border-[#2E333D] space-y-2.5">
                        <div className="flex flex-col sm:flex-row gap-2">
                          <div className="relative flex-1 min-w-0">
                            <Search className="h-3.5 w-3.5 text-[#6B7280] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                            <input
                              type="text"
                              placeholder="Filter by roll, name, or branch..."
                              value={pickerSearch}
                              onChange={(e) => setPickerSearch(e.target.value)}
                              className="w-full h-8 pl-8 pr-2.5 rounded-xl border border-[#2E333D] bg-[#1A1D24] text-[11px] text-[#F3F4F6] focus:outline-none focus:border-[#D4B483]"
                            />
                          </div>
                          <select
                            value={pickerBranchFilter}
                            onChange={(e) => setPickerBranchFilter(e.target.value)}
                            className="h-8 px-2.5 rounded-xl border border-[#2E333D] bg-[#1A1D24] text-[11px] text-[#F3F4F6] focus:outline-none focus:border-[#D4B483] shrink-0"
                          >
                            <option value="ALL">All Branches</option>
                            {availableBranches.map((code) => (
                              <option key={code} value={code}>
                                {code}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              disabled={selectableVisibleRolls.length === 0}
                              onClick={() => {
                                setPickerSelectedRolls((prev) =>
                                  Array.from(new Set([...prev, ...selectableVisibleRolls]))
                                );
                              }}
                              className="text-[#D4B483] hover:underline font-semibold disabled:opacity-40 whitespace-nowrap"
                            >
                              Select Visible ({selectableVisibleRolls.length})
                            </button>
                            <span className="text-[#4B5563]">|</span>
                            <button
                              type="button"
                              disabled={pickerSelectedRolls.length === 0}
                              onClick={() => setPickerSelectedRolls([])}
                              className="text-[#9CA3AF] hover:text-[#F3F4F6] hover:underline disabled:opacity-40 whitespace-nowrap"
                            >
                              Clear
                            </button>
                          </div>
                          <button
                            type="button"
                            disabled={rosterSubmitting || pickerSelectedRolls.length === 0}
                            onClick={() => void handleAddSelectedPickerStudents()}
                            className="apple-btn-primary px-3 py-1 rounded-xl text-[11px] font-bold disabled:opacity-40 whitespace-nowrap"
                          >
                            {rosterSubmitting
                              ? "Adding..."
                              : `Add Selected (${pickerSelectedRolls.length})`}
                          </button>
                        </div>

                        <div className="max-h-48 overflow-y-auto rounded-xl border border-[#2E333D] bg-[#1A1D24] divide-y divide-[#2E333D]">
                          {existingStudentsLoading ? (
                            <div className="p-4 text-center text-[11px] text-[#9CA3AF] flex items-center justify-center gap-2">
                              <Loader2 className="h-3.5 w-3.5 animate-spin text-[#D4B483]" />
                              <span>Loading student directory...</span>
                            </div>
                          ) : displayedPickerStudents.length === 0 ? (
                            <div className="p-4 text-center text-[11px] text-[#9CA3AF]">
                              No existing students match the current filter.
                            </div>
                          ) : (
                            displayedPickerStudents.map((st) => {
                              const rollUpper = st.roll_number.trim().toUpperCase();
                              const alreadyEnrolled = enrolledRollSet.has(rollUpper);
                              const checked = pickerSelectedRolls.includes(rollUpper);
                              return (
                                <label
                                  key={st.id}
                                  className={`px-3 py-1.5 flex items-center justify-between gap-2 text-[11px] ${
                                    alreadyEnrolled
                                      ? "opacity-60 cursor-default"
                                      : "cursor-pointer hover:bg-[#232730]"
                                  }`}
                                >
                                  <div className="flex items-center gap-2.5 min-w-0">
                                    <input
                                      type="checkbox"
                                      disabled={alreadyEnrolled}
                                      checked={alreadyEnrolled || checked}
                                      onChange={() => {
                                        setPickerSelectedRolls((prev) =>
                                          prev.includes(rollUpper)
                                            ? prev.filter((r) => r !== rollUpper)
                                            : [...prev, rollUpper]
                                        );
                                      }}
                                      className="rounded border-[#3F4756] shrink-0"
                                    />
                                    <span className="font-mono font-bold text-[#D4B483] shrink-0">
                                      {st.roll_number}
                                    </span>
                                    <span className="text-[#F3F4F6] truncate">{st.name}</span>
                                  </div>
                                  <div className="flex items-center gap-1.5 shrink-0">
                                    <span className="px-1.5 py-0.5 rounded bg-[#111318] text-[10px] text-[#9CA3AF] border border-[#2E333D] whitespace-nowrap">
                                      {st.department_code || "GEN"} • Sem {st.semester}
                                    </span>
                                    {alreadyEnrolled && (
                                      <span className="px-1.5 py-0.5 rounded bg-[#1C2D27] text-[9.5px] font-bold text-[#86EFAC] border border-[#3B5E52] whitespace-nowrap">
                                        Enrolled
                                      </span>
                                    )}
                                  </div>
                                </label>
                              );
                            })
                          )}
                        </div>
                        {filteredPickerStudents.length > 200 && (
                          <p className="text-[10px] text-[#9CA3AF]">
                            Showing first 200 of {filteredPickerStudents.length} matching students — refine search to narrow down.
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                );
              })()}

              {/* Enrolled List */}
              <div className="space-y-2">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <span className="text-xs font-bold text-[#F3F4F6] whitespace-nowrap">
                    Enrolled Candidates ({rosterStudents.length})
                  </span>
                  <div className="relative w-full sm:w-56">
                    <Search className="h-3.5 w-3.5 text-[#6B7280] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      placeholder="Filter roll or name..."
                      value={rosterSearch}
                      onChange={(e) => setRosterSearch(e.target.value)}
                      className="w-full h-8 pl-8 pr-2.5 rounded-xl border border-[#2E333D] bg-[#111318] text-[11px] text-[#F3F4F6] focus:outline-none focus:border-[#D4B483]"
                    />
                  </div>
                </div>

                <div className="max-h-60 overflow-y-auto rounded-2xl border border-[#2E333D] bg-[#111318] divide-y divide-[#2E333D]">
                  {rosterLoading ? (
                    <div className="p-6 text-center text-xs text-[#9CA3AF]">Loading enrolled candidates...</div>
                  ) : rosterStudents.length === 0 ? (
                    <div className="p-6 text-center text-xs text-[#9CA3AF]">
                      No students enrolled yet. Paste roll numbers or upload a CSV/Excel list above.
                    </div>
                  ) : (
                    rosterStudents
                      .filter((st) => {
                        const q = deferredRosterSearch.trim().toLowerCase();
                        if (!q) return true;
                        return (
                          st.roll_number.toLowerCase().includes(q) ||
                          st.name.toLowerCase().includes(q) ||
                          st.department_code.toLowerCase().includes(q)
                        );
                      })
                      .map((st) => (
                        <div
                          key={st.student_id}
                          className="px-3.5 py-2 flex items-center justify-between gap-2 text-xs hover:bg-[#1A1D24]"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span className="font-mono font-bold text-[#D4B483] shrink-0">
                              {st.roll_number}
                            </span>
                            <span className="text-[#F3F4F6] truncate">{st.name}</span>
                            <span className="px-1.5 py-0.5 rounded bg-[#232730] text-[10px] text-[#9CA3AF] border border-[#2E333D] shrink-0 whitespace-nowrap">
                              {st.department_code} • Sem {st.semester}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => void handleRemoveRosterStudent(st.student_id)}
                            title="Remove from exam"
                            aria-label={`Remove ${st.roll_number}`}
                            className="p-1 rounded-lg text-[#6B7280] hover:text-[#FDA4AF] hover:bg-[#2D1A1E] shrink-0"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      ))
                  )}
                </div>
              </div>
            </div>

            <div className="px-6 py-4 sm:px-7 border-t border-[#2E333D] flex items-center justify-end shrink-0 bg-[#1A1D24]/60">
              <button
                type="button"
                onClick={() => setRosterModalExam(null)}
                className="apple-btn-primary px-5 py-2 text-xs font-semibold whitespace-nowrap"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Quick Schedule & Auto-Allocate Wizard Modal */}
      {isWizardOpen && (() => {
        const wizardExamType: "MID" | "SEM" =
          wizardSubdivision === "REGULAR" || wizardSubdivision === "SUPPLEMENTARY" ? "SEM" : "MID";
        const defaultCapPerRoom = wizardExamType === "SEM" ? 24 : 48;
        const parsedWizardSupplyRolls =
          wizardSubdivision === "SUPPLEMENTARY" ? expandRollTokens(wizardSupplyRollsText) : [];
        const estimatedStudents =
          wizardSubdivision === "SUPPLEMENTARY" && parsedWizardSupplyRolls.length > 0
            ? parsedWizardSupplyRolls.length
            : existingStudentsLoaded
              ? existingStudents.filter((st) => {
                  if (st.semester !== Number(wizardSemester)) return false;
                  if (wizardBranches.length === 0) return true;
                  return wizardBranches.includes((st.department_code || "").toUpperCase());
                }).length
              : 0;
        const { freeRooms, busyRooms } = getOrderedCandidateRooms(rooms, wizardSlotOccupancy);
        const autoPickedIds = computeAutoPickedRoomIds(
          rooms,
          wizardSlotOccupancy,
          wizardExamType,
          estimatedStudents
        );
        const autoPickedRooms = autoPickedIds
          .map((id) => rooms.find((r) => r.id === id))
          .filter((r): r is ApiRoom => Boolean(r));

        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-md p-4 animate-in fade-in duration-200">
            <div className="apple-glass-card rounded-3xl max-w-2xl w-full shadow-2xl max-h-[92vh] flex flex-col overflow-hidden border border-[#2E333D]">
              <div className="px-6 py-4 sm:px-7 flex items-start justify-between gap-3 border-b border-[#2E333D] shrink-0">
                <div className="flex items-start gap-2.5 min-w-0">
                  <div className="h-9 w-9 rounded-2xl bg-gradient-to-tr from-[#D4B483] to-[#E2C79D] text-[#111318] flex items-center justify-center shadow-xs shrink-0">
                    <Wand2 className="h-5 w-5" />
                  </div>
                  <div className="min-w-0">
                    <h3 className="text-base font-bold text-[#F3F4F6] tracking-tight">
                      Quick Schedule &amp; Auto-Allocate
                    </h3>
                    <p className="text-xs text-[#9CA3AF]">
                      Create exam(s), pick rooms ({defaultCapPerRoom}/room for {wizardExamType}), seat students, and assign invigilators in one step.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setIsWizardOpen(false);
                    setWizardResult(null);
                  }}
                  aria-label="Close modal"
                  className="p-1 rounded-xl text-[#6B7280] hover:text-[#9CA3AF] hover:bg-[#232730] shrink-0"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              {wizardResult ? (
                <div className="flex-1 overflow-y-auto px-6 py-4 sm:px-7 space-y-4">
                  {wizardError && (
                    <div className="p-3 rounded-2xl bg-[#2D1A1E] border border-[#7F1D1D] text-[#FDA4AF] text-xs flex items-center gap-2">
                      <AlertCircle className="h-4 w-4 shrink-0" />
                      <span>{wizardError}</span>
                    </div>
                  )}
                  <div className="p-5 rounded-2xl bg-[#1C2D27]/35 border border-[#3B5E52] space-y-4 animate-in fade-in">
                    <div className="flex items-start gap-3">
                      <div className="h-10 w-10 rounded-2xl bg-[#1C2D27] flex items-center justify-center text-[#86EFAC] shrink-0">
                        <CheckCircle2 className="h-6 w-6" />
                      </div>
                      <div className="min-w-0">
                        <h4 className="font-bold text-[#86EFAC] text-sm">
                          Scheduled &amp; Auto-Allocated Successfully!
                        </h4>
                        <p className="text-xs text-[#86EFAC]/90 mt-0.5">
                          {wizardResult.message}
                        </p>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                      <div className="p-2.5 rounded-xl bg-[#1A1D24] border border-[#3B5E52] text-center">
                        <span className="text-[10px] text-[#9CA3AF] font-semibold block uppercase">Students Seated</span>
                        <span className="text-lg font-black font-mono text-[#86EFAC]">
                          {wizardResult.total_students_allocated}
                        </span>
                      </div>
                      <div className="p-2.5 rounded-xl bg-[#1A1D24] border border-[#3B5E52] text-center">
                        <span className="text-[10px] text-[#9CA3AF] font-semibold block uppercase">Rooms Used</span>
                        <span className="text-lg font-black font-mono text-[#86EFAC]">
                          {wizardResult.rooms_utilized}
                        </span>
                      </div>
                      <div className="p-2.5 rounded-xl bg-[#1A1D24] border border-[#3B5E52] text-center">
                        <span className="text-[10px] text-[#9CA3AF] font-semibold block uppercase">Invigilators</span>
                        <span className="text-lg font-black font-mono text-[#86EFAC]">
                          {wizardResult.duty_roster?.length || 0}
                        </span>
                      </div>
                      <div className="p-2.5 rounded-xl bg-[#1A1D24] border border-[#3B5E52] text-center">
                        <span className="text-[10px] text-[#9CA3AF] font-semibold block uppercase">Branch Mixing</span>
                        <span className="text-lg font-black font-mono text-[#86EFAC]">
                          {wizardResult.branch_mixing_compliance_percent}%
                        </span>
                      </div>
                    </div>

                    {wizardResult.duty_roster && wizardResult.duty_roster.length > 0 && (
                      <div className="rounded-xl bg-[#111318] border border-[#2E333D] p-3 space-y-1.5 text-xs">
                        <span className="font-bold text-[#F3F4F6] text-[11px]">
                          Assigned Invigilator Duty Roster
                        </span>
                        <div className="max-h-32 overflow-y-auto divide-y divide-[#2E333D]">
                          {wizardResult.duty_roster.map((item) => (
                            <div
                              key={`${item.room_id}-${item.invigilator_id}`}
                              className="py-1.5 flex items-center justify-between gap-2 text-[11px]"
                            >
                              <span className="font-mono font-bold text-[#D4B483] whitespace-nowrap shrink-0">
                                Room {item.room_number} ({item.block})
                              </span>
                              <span className="text-[#F3F4F6] truncate">
                                {item.invigilator_name} ({item.faculty_id})
                              </span>
                              <span className="text-[#9CA3AF] shrink-0 whitespace-nowrap">
                                {item.total_candidates} seats
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Link
                          href="/root/allocation"
                          className="apple-btn-secondary px-3 py-2 text-xs font-semibold whitespace-nowrap"
                        >
                          Seating Matrix →
                        </Link>
                        <Link
                          href="/root/reports"
                          className="apple-btn-secondary px-3 py-2 text-xs font-semibold whitespace-nowrap"
                        >
                          Reports &amp; Slips →
                        </Link>
                        <Link
                          href="/root/invigilators"
                          className="apple-btn-secondary px-3 py-2 text-xs font-semibold whitespace-nowrap"
                        >
                          Invigilators →
                        </Link>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setWizardResult(null);
                            setWizardSubjectCode("");
                            setWizardSubjectName("");
                            setWizardError("");
                          }}
                          className="apple-btn-secondary px-3.5 py-2 text-xs font-semibold whitespace-nowrap"
                        >
                          Schedule Another
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setIsWizardOpen(false);
                            setWizardResult(null);
                          }}
                          className="apple-btn-primary px-5 py-2 text-xs font-semibold whitespace-nowrap"
                        >
                          Done
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              ) : (
                <form onSubmit={handleWizardSubmit} className="flex-1 flex flex-col min-h-0 text-xs">
                  <div className="flex-1 overflow-y-auto px-6 py-4 sm:px-7 space-y-4">
                    {wizardError && (
                      <div className="p-3 rounded-2xl bg-[#2D1A1E] border border-[#7F1D1D] text-[#FDA4AF] text-xs flex items-center gap-2">
                        <AlertCircle className="h-4 w-4 shrink-0" />
                        <span>{wizardError}</span>
                      </div>
                    )}

                    {/* Date, Session, Subdivision, Semester */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                      <div>
                        <label className="block font-semibold text-[#9CA3AF] mb-1.5">Exam Date</label>
                        <input
                          type="date"
                          required
                          value={wizardDate}
                          onChange={(e) => {
                            const nextDate = e.target.value;
                            setWizardDate(nextDate);
                            void refreshWizardSlotOccupancy(nextDate, wizardSession);
                          }}
                          className="w-full h-10 px-2.5 rounded-xl border border-[#2E333D] bg-[#111318] focus:ring-2 focus:ring-[#D4B483]/20 focus:border-[#D4B483] focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="block font-semibold text-[#9CA3AF] mb-1.5">Session</label>
                        <div className="grid grid-cols-2 gap-1.5 h-10">
                          <button
                            type="button"
                            onClick={() => {
                              setWizardSession("Morning (FN)");
                              void refreshWizardSlotOccupancy(wizardDate, "Morning (FN)");
                            }}
                            className={`h-full px-2 rounded-xl border text-[11px] font-semibold flex items-center justify-center gap-1 transition whitespace-nowrap ${
                              wizardSession === "Morning (FN)"
                                ? "bg-[#232730] text-[#D4B483] border-[#3F4756]"
                                : "bg-[#111318] text-[#9CA3AF] border-[#2E333D]"
                            }`}
                          >
                            <Sun className="h-3 w-3 shrink-0" />
                            <span>FN</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setWizardSession("Afternoon (AN)");
                              void refreshWizardSlotOccupancy(wizardDate, "Afternoon (AN)");
                            }}
                            className={`h-full px-2 rounded-xl border text-[11px] font-semibold flex items-center justify-center gap-1 transition whitespace-nowrap ${
                              wizardSession === "Afternoon (AN)"
                                ? "bg-[#262130] text-[#D8B4FE] border-[#554869]"
                                : "bg-[#111318] text-[#9CA3AF] border-[#2E333D]"
                            }`}
                          >
                            <Sunset className="h-3 w-3 shrink-0" />
                            <span>AN</span>
                          </button>
                        </div>
                      </div>
                      <div>
                        <label className="block font-semibold text-[#9CA3AF] mb-1.5">Exam Subdivision</label>
                        <select
                          value={wizardSubdivision}
                          onChange={(e) =>
                            setWizardSubdivision(
                              e.target.value as "MID_1" | "MID_2" | "REGULAR" | "SUPPLEMENTARY"
                            )
                          }
                          className="w-full h-10 px-2.5 rounded-xl border border-[#2E333D] bg-[#111318] text-[#F3F4F6] focus:outline-none focus:border-[#D4B483]"
                        >
                          <option value="MID_1">MID_1 (48/room)</option>
                          <option value="MID_2">MID_2 (48/room)</option>
                          <option value="REGULAR">REGULAR (24/room)</option>
                          <option value="SUPPLEMENTARY">SUPPLEMENTARY (24/room)</option>
                        </select>
                      </div>
                      <div>
                        <label className="block font-semibold text-[#9CA3AF] mb-1.5">Semester</label>
                        <input
                          type="number"
                          min={1}
                          max={8}
                          value={wizardSemester}
                          onChange={(e) => setWizardSemester(Number(e.target.value))}
                          className="w-full h-10 px-2.5 rounded-xl border border-[#2E333D] bg-[#111318] focus:ring-2 focus:ring-[#D4B483]/20 focus:border-[#D4B483] focus:outline-none"
                        />
                      </div>
                    </div>

                    {/* Branches Multi-Select Checkboxes */}
                    <div className="p-3.5 rounded-2xl bg-[#111318] border border-[#2E333D] space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-bold text-[#F3F4F6]">Branches</span>
                        <div className="flex items-center gap-2 text-[11px]">
                          <button
                            type="button"
                            onClick={() => setWizardBranches([...availableBranches])}
                            className="text-[#D4B483] hover:underline font-semibold whitespace-nowrap"
                          >
                            Select All
                          </button>
                          <span className="text-[#4B5563]">|</span>
                          <button
                            type="button"
                            onClick={() => setWizardBranches([])}
                            className="text-[#9CA3AF] hover:text-[#F3F4F6] hover:underline whitespace-nowrap"
                          >
                            Clear
                          </button>
                        </div>
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                        {availableBranches.map((code) => {
                          const checked = wizardBranches.includes(code);
                          return (
                            <label
                              key={code}
                              className={`flex items-center gap-2 px-2.5 py-1.5 rounded-xl border cursor-pointer transition min-w-0 ${
                                checked
                                  ? "bg-[#232730] border-[#D4B483]/60 text-[#F3F4F6] font-bold"
                                  : "bg-[#1A1D24] border-[#2E333D] text-[#9CA3AF] hover:bg-[#232730]"
                              }`}
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleWizardBranch(code)}
                                className="rounded border-[#3F4756] shrink-0"
                              />
                              <span className="truncate">{code}</span>
                            </label>
                          );
                        })}
                      </div>
                    </div>

                    {/* Subject Entry (Single Exam or Branch-Mapped Papers) */}
                    <div className="p-3.5 rounded-2xl bg-[#111318] border border-[#2E333D] space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-bold text-[#F3F4F6]">Subject Details</span>
                        <div className="inline-flex rounded-xl border border-[#2E333D] bg-[#1A1D24] p-0.5 text-[11px]">
                          <button
                            type="button"
                            onClick={() => setWizardPaperMode("single")}
                            className={`px-2.5 py-1 rounded-lg font-semibold transition whitespace-nowrap ${
                              wizardPaperMode === "single"
                                ? "bg-[#232730] text-[#D4B483]"
                                : "text-[#9CA3AF] hover:text-[#F3F4F6]"
                            }`}
                          >
                            Single Exam
                          </button>
                          <button
                            type="button"
                            onClick={() => setWizardPaperMode("per_branch")}
                            className={`px-2.5 py-1 rounded-lg font-semibold transition whitespace-nowrap ${
                              wizardPaperMode === "per_branch"
                                ? "bg-[#232730] text-[#D4B483]"
                                : "text-[#9CA3AF] hover:text-[#F3F4F6]"
                            }`}
                          >
                            Per-Branch Papers
                          </button>
                        </div>
                      </div>

                      {wizardPaperMode === "single" ? (
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                          <div>
                            <label className="block text-[11px] font-semibold text-[#9CA3AF] mb-1">
                              Subject Code
                            </label>
                            <input
                              type="text"
                              placeholder="e.g. CS501"
                              value={wizardSubjectCode}
                              onChange={(e) => setWizardSubjectCode(e.target.value)}
                              className="w-full h-9 px-2.5 rounded-xl border border-[#2E333D] bg-[#1A1D24] uppercase focus:outline-none focus:border-[#D4B483]"
                            />
                          </div>
                          <div className="sm:col-span-2">
                            <label className="block text-[11px] font-semibold text-[#9CA3AF] mb-1">
                              Subject Name
                            </label>
                            <input
                              type="text"
                              placeholder="e.g. Computer Networks"
                              value={wizardSubjectName}
                              onChange={(e) => setWizardSubjectName(e.target.value)}
                              className="w-full h-9 px-2.5 rounded-xl border border-[#2E333D] bg-[#1A1D24] focus:outline-none focus:border-[#D4B483]"
                            />
                          </div>
                        </div>
                      ) : wizardBranches.length === 0 ? (
                        <p className="text-[11px] text-[#FCD34D]">
                          Select at least one branch above to enter per-branch papers.
                        </p>
                      ) : (
                        <div className="space-y-2 max-h-40 overflow-y-auto pr-1">
                          {wizardBranches.map((branch) => {
                            const entry = wizardBranchPapers[branch] || { code: "", name: "" };
                            return (
                              <div
                                key={branch}
                                className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center"
                              >
                                <span className="sm:col-span-2 h-9 px-2 rounded-lg bg-[#232730] text-[#D4B483] border border-[#3F4756] font-bold text-[11px] inline-flex items-center justify-center truncate">
                                  {branch}
                                </span>
                                <input
                                  type="text"
                                  placeholder={`${branch} Code`}
                                  value={entry.code}
                                  onChange={(e) =>
                                    setWizardBranchPapers((prev) => ({
                                      ...prev,
                                      [branch]: {
                                        code: e.target.value,
                                        name: prev[branch]?.name || "",
                                      },
                                    }))
                                  }
                                  className="sm:col-span-4 h-9 px-2.5 rounded-xl border border-[#2E333D] bg-[#1A1D24] uppercase focus:outline-none focus:border-[#D4B483]"
                                />
                                <input
                                  type="text"
                                  placeholder={`${branch} Subject Name`}
                                  value={entry.name}
                                  onChange={(e) =>
                                    setWizardBranchPapers((prev) => ({
                                      ...prev,
                                      [branch]: {
                                        code: prev[branch]?.code || "",
                                        name: e.target.value,
                                      },
                                    }))
                                  }
                                  className="sm:col-span-6 h-9 px-2.5 rounded-xl border border-[#2E333D] bg-[#1A1D24] focus:outline-none focus:border-[#D4B483]"
                                />
                              </div>
                            );
                          })}
                        </div>
                      )}

                      {wizardSubdivision === "SUPPLEMENTARY" && (
                        <div className="pt-2 border-t border-[#2E333D] space-y-1.5">
                          <label className="block text-[11px] font-bold text-[#FCD34D]">
                            Supply Candidate Roll Numbers / Ranges
                          </label>
                          <textarea
                            rows={2}
                            placeholder="e.g. 23JK1A0501-23JK1A0520, 23CS001"
                            value={wizardSupplyRollsText}
                            onChange={(e) => setWizardSupplyRollsText(e.target.value)}
                            className="w-full p-2 rounded-xl border border-[#3F4756] bg-[#1A1D24] font-mono text-[11px] text-[#F3F4F6] focus:outline-none focus:border-[#D4B483]"
                          />
                        </div>
                      )}
                    </div>

                    {/* Room Mode */}
                    <div className="p-3.5 rounded-2xl bg-[#111318] border border-[#2E333D] space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-bold text-[#F3F4F6]">Room Selection Mode</span>
                        <div className="inline-flex rounded-xl border border-[#2E333D] bg-[#1A1D24] p-0.5 text-[11px]">
                          <button
                            type="button"
                            onClick={() => setWizardRoomMode("auto")}
                            className={`px-2.5 py-1 rounded-lg font-semibold transition whitespace-nowrap ${
                              wizardRoomMode === "auto"
                                ? "bg-[#1C2D27] text-[#86EFAC]"
                                : "text-[#9CA3AF] hover:text-[#F3F4F6]"
                            }`}
                          >
                            Auto-Pick Needed Rooms
                          </button>
                          <button
                            type="button"
                            onClick={() => setWizardRoomMode("specific")}
                            className={`px-2.5 py-1 rounded-lg font-semibold transition whitespace-nowrap ${
                              wizardRoomMode === "specific"
                                ? "bg-[#232730] text-[#D4B483]"
                                : "text-[#9CA3AF] hover:text-[#F3F4F6]"
                            }`}
                          >
                            Select Specific Rooms
                          </button>
                        </div>
                      </div>

                      {wizardRoomMode === "auto" ? (
                        <div className="p-3 rounded-xl bg-[#1A1D24] border border-[#2E333D] space-y-1.5 text-[11px]">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-[#86EFAC] font-semibold">
                              {wizardSlotLoading
                                ? "Checking slot room availability..."
                                : `${freeRooms.length} free room(s) available on ${wizardDate} (${wizardSession})`}
                            </span>
                            <span className="text-[#9CA3AF] font-mono whitespace-nowrap">
                              {defaultCapPerRoom}/room ({wizardExamType})
                              {estimatedStudents > 0 ? ` • ~${estimatedStudents} students` : ""}
                            </span>
                          </div>
                          {autoPickedRooms.length > 0 ? (
                            <p className="text-[#D4B483]">
                              Will auto-pick {autoPickedRooms.length} room(s):{" "}
                              <span className="font-mono font-bold">
                                {autoPickedRooms.map((r) => `Room ${r.room_number}`).join(", ")}
                              </span>
                              {busyRooms.length > 0 && (
                                <span className="text-[#9CA3AF]">
                                  {" "}(skipping {busyRooms.length} occupied room(s))
                                </span>
                              )}
                            </p>
                          ) : (
                            <p className="text-[#FCD34D]">No rooms available yet.</p>
                          )}
                        </div>
                      ) : (
                        <div className="space-y-2">
                          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                            <span className="text-[#9CA3AF]">
                              {wizardSelectedRoomIds.length} of {rooms.length} hall(s) selected
                            </span>
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => setWizardSelectedRoomIds(rooms.map((r) => r.id))}
                                className="text-[#D4B483] hover:underline font-semibold whitespace-nowrap"
                              >
                                Select All
                              </button>
                              <span className="text-[#4B5563]">|</span>
                              <button
                                type="button"
                                onClick={() => setWizardSelectedRoomIds([])}
                                className="text-[#9CA3AF] hover:underline whitespace-nowrap"
                              >
                                Clear
                              </button>
                            </div>
                          </div>
                          <div className="max-h-36 overflow-y-auto grid grid-cols-2 sm:grid-cols-3 gap-1.5 pr-1">
                            {rooms.map((rm) => {
                              const checked = wizardSelectedRoomIds.includes(rm.id);
                              const cap = getRoomEffectiveCapacity(rm, wizardExamType);
                              const occupied = wizardSlotOccupancy[rm.id] || 0;
                              return (
                                <label
                                  key={rm.id}
                                  className={`flex items-center justify-between gap-1.5 px-2.5 py-1.5 rounded-xl border cursor-pointer text-[11px] transition min-w-0 ${
                                    checked
                                      ? "bg-[#232730] border-[#D4B483] text-[#F3F4F6] font-bold"
                                      : "bg-[#1A1D24] border-[#2E333D] text-[#9CA3AF] hover:bg-[#232730]"
                                  }`}
                                >
                                  <span className="flex items-center gap-1.5 min-w-0">
                                    <input
                                      type="checkbox"
                                      checked={checked}
                                      onChange={() => toggleWizardRoom(rm.id)}
                                      className="rounded border-[#3F4756] shrink-0"
                                    />
                                    <span className="truncate">Room {rm.room_number}</span>
                                  </span>
                                  <span className="text-[9.5px] font-mono shrink-0 whitespace-nowrap">
                                    {cap}s{occupied > 0 ? ` · ${occupied}occ` : ""}
                                  </span>
                                </label>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Invigilator Toggle */}
                    <label className="p-3 rounded-2xl bg-[#111318] border border-[#2E333D] flex items-center justify-between gap-3 cursor-pointer">
                      <div className="min-w-0">
                        <span className="font-bold text-[#F3F4F6] block">
                          Auto-assign conflict-free invigilators
                        </span>
                        <span className="text-[11px] text-[#9CA3AF]">
                          Assigns available faculty who do not teach the scheduled subject(s)
                        </span>
                      </div>
                      <input
                        type="checkbox"
                        checked={wizardAutoAssignInvig}
                        onChange={(e) => setWizardAutoAssignInvig(e.target.checked)}
                        className="h-4 w-4 rounded border-[#3F4756] shrink-0"
                      />
                    </label>
                  </div>

                  <div className="px-6 py-4 sm:px-7 border-t border-[#2E333D] flex flex-col-reverse sm:flex-row sm:items-center justify-end gap-2.5 shrink-0 bg-[#1A1D24]/60">
                    <button
                      type="button"
                      onClick={() => setIsWizardOpen(false)}
                      className="apple-btn-secondary min-h-[44px] md:min-h-0 px-4 py-2 text-xs font-semibold whitespace-nowrap w-full sm:w-auto"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={wizardSubmitting}
                      className="apple-btn-primary min-h-[44px] md:min-h-0 px-5 py-2 text-xs font-bold inline-flex items-center justify-center gap-2 disabled:opacity-50 whitespace-nowrap w-full sm:w-auto"
                    >
                      {wizardSubmitting ? (
                        <>
                          <Loader2 className="h-4 w-4 animate-spin shrink-0" />
                          <span>Creating &amp; Allocating...</span>
                        </>
                      ) : (
                        <>
                          <Wand2 className="h-4 w-4 shrink-0" />
                          <span>Schedule &amp; Auto-Allocate</span>
                        </>
                      )}
                    </button>
                  </div>
                </form>
              )}
            </div>
          </div>
        );
      })()}

      {/* Multi-Format Import Modal (CSV, JSON, Excel) */}
      <BulkImportModal
        isOpen={isImportModalOpen}
        onClose={() => setIsImportModalOpen(false)}
        title="Bulk Import Examinations"
        entityLabel="examinations"
        columnsText="subject_code, subject_name, exam_date, session, start_time, end_time, exam_type, exam_subdivision, semester, academic_year, department, rooms, invigilators, roll_numbers, status"
        requiredHint="Required: subject_code (or exam_number), subject_name, and exam_date. Add department + rooms (e.g. 001,002 or AUTO) to automatically allocate seating & conflict-free invigilators right after upload."
        attributes={EXAM_IMPORT_ATTRIBUTES}
        jsonWrapperKeys={EXAM_JSON_WRAPPER_KEYS}
        defaultShowOptional={true}
        highlightBanner="Auto-Allocation Enabled: Include 'department' and 'rooms' (e.g. 001,002 or AUTO to auto-pick free rooms) — and optional 'invigilators' — in your file to automatically schedule seating & conflict-free invigilators immediately on upload."
        onPreflight={(file) => api.exams.validateImportFile(file)}
        onUpload={(file, options) =>
          api.exams.importFile(file, {
            autoAllocate: options?.autoAllocate ?? true,
          })
        }
        automationOption={{
          enabledByDefault: true,
          title: "Run Exam Automation on Proceed",
          description:
            "Automatically enrolls eligible students, allocates seating across examination halls, and assigns conflict-free invigilators when you click Proceed.",
          proceedLabel: "Proceed & Run Exam Automation",
        }}
        onDownloadTemplate={async (format) => {
          const blob = await api.exams.downloadImportTemplate(format);
          triggerBlobDownload(blob, `exams_sample_template.${format}`);
        }}
        onImportSuccess={loadExams}
      />
    </div>
  );
}
