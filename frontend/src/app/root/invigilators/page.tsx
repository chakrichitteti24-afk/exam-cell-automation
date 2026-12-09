"use client";

import React, { useState, useEffect, useMemo, useDeferredValue } from "react";
import dynamic from "next/dynamic";
import {
  Plus,
  Search,
  Phone,
  Mail,
  Shield,
  Trash2,
  X,
  AlertCircle,
  AlertTriangle,
  Building,
  ShieldCheck,
  Loader2,
  CheckSquare,
  Square,
  Shuffle,
  PauseCircle,
  UserPlus,
  UserCheck,
  KeyRound,
  UploadCloud,
  FileSpreadsheet,
} from "lucide-react";
import { api, ApiInvigilator, ApiRoom, ApiDepartment } from "@/lib/api";
import { matchesAssignedRoom } from "@/lib/utils";
import {
  ImportAttributeSpec,
  triggerBlobDownload,
  validateNoFormulaPrefix,
  validateOptionalEmail,
  validateOptionalPassword,
} from "@/components/import/BulkImportModal";

const BulkImportModal = dynamic(
  () => import("@/components/import/BulkImportModal").then((mod) => mod.BulkImportModal),
  { ssr: false }
);
import { useToast } from "@/components/ui/ToastProvider";

const INVIGILATOR_IMPORT_ATTRIBUTES: ImportAttributeSpec[] = [
  {
    key: "faculty_id",
    label: "Faculty ID",
    required: true,
    uniqueInFile: true,
    aliases: [
      "faculty_id",
      "facultyid",
      "fac_id",
      "emp_id",
      "empid",
      "employee_id",
      "employeeid",
      "staff_id",
      "id",
    ],
    validateCell: (v) => validateNoFormulaPrefix(v, "Faculty ID"),
  },
  {
    key: "name",
    label: "Faculty Name",
    required: true,
    aliases: [
      "name",
      "faculty_name",
      "facultyname",
      "invigilator_name",
      "full_name",
      "fullname",
    ],
  },
  {
    key: "subjects_handled",
    label: "Subjects Handled",
    required: true,
    hint: "Comma-separated subject codes or subject names handled by the faculty.",
    aliases: [
      "subjects_handled",
      "subjectshandled",
      "subject_handling",
      "subjecthandling",
      "subject_handling_name",
      "subjecthandlingname",
      "subjects_handling",
      "subject_name",
      "subjectname",
      "subject_code",
      "subjectcode",
      "handling_subjects",
      "subjects",
      "subject",
      "courses",
      "papers",
    ],
  },
  {
    key: "department",
    label: "Department",
    required: false,
    hint: "Defaults to CSE if omitted.",
    aliases: [
      "department",
      "dept",
      "dept_code",
      "deptcode",
      "dept_name",
      "department_code",
      "departmentcode",
      "branch",
      "branch_code",
      "branchcode",
      "branch_name",
    ],
  },
  {
    key: "designation",
    label: "Designation",
    required: false,
    hint: 'Defaults to "Assistant Professor".',
    aliases: ["designation", "desig", "role", "title", "position"],
  },
  {
    key: "email",
    label: "Email Address",
    required: false,
    uniqueInFile: true,
    hint: "Auto-generated as <faculty_id>@gkce.edu.in if omitted.",
    aliases: ["email", "email_id", "emailid", "email_address", "faculty_email", "mail"],
    validateCell: validateOptionalEmail,
  },
  {
    key: "phone",
    label: "Phone",
    required: false,
    hint: 'Defaults to "+91 98765 43210".',
    aliases: ["phone", "phone_no", "phone_number", "phonenumber", "mobile", "mobile_no", "contact"],
  },
  {
    key: "password",
    label: "Password",
    required: false,
    hint: "Auto-generated if omitted (min 8 chars if provided).",
    aliases: [
      "password",
      "temp_password",
      "temppassword",
      "initial_password",
      "initialpassword",
      "default_password",
      "pass",
    ],
    validateCell: validateOptionalPassword,
  },
];

const INVIGILATOR_JSON_WRAPPER_KEYS = ["faculty", "invigilators", "teachers", "records", "data", "items", "results"];

export default function RootInvigilatorsPage() {
  const { toast } = useToast();
  const [invigilators, setInvigilators] = useState<ApiInvigilator[]>([]);
  const [rooms, setRooms] = useState<ApiRoom[]>([]);
  const [departments, setDepartments] = useState<ApiDepartment[]>([]);
  const [selectedInvigIds, setSelectedInvigIds] = useState<number[]>([]);
  const [loading, setLoading] = useState(true);
  const [isAssigning, setIsAssigning] = useState(false);
  const [search, setSearch] = useState("");
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);
  const [isExportingXlsx, setIsExportingXlsx] = useState(false);
  const [formError, setFormError] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const [deleteConfirmInvig, setDeleteConfirmInvig] = useState<ApiInvigilator | null>(null);
  const [holdConfirmInvig, setHoldConfirmInvig] = useState<ApiInvigilator | null>(null);
  const [shortageResult, setShortageResult] = useState<{
    count: number;
    unassignedRooms: string[];
  } | null>(null);
  const [generatedCredential, setGeneratedCredential] = useState<{
    facultyId: string;
    email: string;
    tempPassword: string;
  } | null>(null);

  // Manual Room Assignment Modal State (invigilator -> room)
  const [assignModal, setAssignModal] = useState<{
    isOpen: boolean;
    invigilator: ApiInvigilator | null;
    targetRoomId: number;
  }>({
    isOpen: false,
    invigilator: null,
    targetRoomId: 0,
  });

  // Room Assignment Modal State (room -> invigilator)
  const [roomAssignModal, setRoomAssignModal] = useState<{
    isOpen: boolean;
    room: ApiRoom | null;
    selectedInvigId: number;
  }>({
    isOpen: false,
    room: null,
    selectedInvigId: 0,
  });

  const [isSavingDuty, setIsSavingDuty] = useState(false);

  const [newInv, setNewInv] = useState({
    name: "",
    facultyId: "",
    email: "",
    departmentCode: "CSE",
    designation: "Assistant Professor",
    phone: "",
    password: "",
    autoAssignToRoomId: 0,
  });

  const loadData = async (showSpinner = true) => {
    if (showSpinner) setLoading(true);
    try {
      const [invList, rmList, deptList] = await Promise.all([
        api.invigilators.list(),
        api.rooms.list(),
        api.departments.list().catch(() => []),
      ]);
      setInvigilators(invList);
      setRooms(rmList);
      setDepartments(deptList);
      setSelectedInvigIds((prev) => {
        if (prev.length === 0) {
          return invList.map((i) => i.id);
        }
        // Keep existing selections that still exist
        const currentIds = new Set(invList.map((i) => i.id));
        return prev.filter((id) => currentIds.has(id));
      });
    } catch (err) {
      console.error("Failed to load invigilators:", err);
    } finally {
      if (showSpinner) setLoading(false);
    }
  };

  useEffect(() => {
    let ignore = false;
    async function init() {
      try {
        const [invList, rmList, deptList] = await Promise.all([
          api.invigilators.list(),
          api.rooms.list(),
          api.departments.list().catch(() => []),
        ]);
        if (!ignore) {
          setInvigilators(invList);
          setRooms(rmList);
          setDepartments(deptList);
          setSelectedInvigIds(invList.map((i) => i.id));
          setLoading(false);
        }
      } catch (err) {
        console.error("Failed to load invigilators:", err);
        if (!ignore) setLoading(false);
      }
    }
    init();
    return () => {
      ignore = true;
    };
  }, []);

  const toggleSelectFaculty = (id: number) => {
    if (selectedInvigIds.includes(id)) {
      setSelectedInvigIds(selectedInvigIds.filter((item) => item !== id));
    } else {
      setSelectedInvigIds([...selectedInvigIds, id]);
    }
  };

  const handleSelectAll = () => {
    setSelectedInvigIds(invigilators.map((i) => i.id));
  };

  const handleDeselectAll = () => {
    setSelectedInvigIds([]);
  };

  const deferredSearch = useDeferredValue(search);

  const filtered = useMemo(() => {
    const sLower = deferredSearch.toLowerCase().trim();
    if (!sLower) return invigilators;
    return invigilators.filter((i) => {
      const name = i.name || "";
      const fid = i.faculty_id || "";
      const dept = i.department_code || "";
      return (
        name.toLowerCase().includes(sLower) ||
        fid.toLowerCase().includes(sLower) ||
        dept.toLowerCase().includes(sLower)
      );
    });
  }, [invigilators, deferredSearch]);

  const selectedInvigIdSet = useMemo(() => new Set(selectedInvigIds), [selectedInvigIds]);

  // Calculate current room coverage
  const roomCoverage = useMemo(() => {
    return rooms.map((room) => {
      const assignedFaculty = invigilators.find((inv) =>
        matchesAssignedRoom(inv.assigned_room, room)
      );
      return {
        room,
        assignedFaculty,
        isHold: !assignedFaculty,
      };
    });
  }, [rooms, invigilators]);

  const totalRooms = rooms.length;
  const assignedRoomsCount = roomCoverage.filter((rc) => !rc.isHold).length;
  const holdRoomsCount = roomCoverage.filter((rc) => rc.isHold).length;
  const selectedCount = selectedInvigIds.length;
  const potentialShortage = Math.max(0, totalRooms - selectedCount);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newInv.name || !newInv.facultyId) return;

    setIsSubmitting(true);
    setFormError("");

    try {
      const dept = departments.find((d) => d.code === newInv.departmentCode);
      const deptId = dept ? dept.id : 1;

      const created = await api.invigilators.create({
        faculty_id: newInv.facultyId.trim().toUpperCase(),
        name: newInv.name.trim(),
        department_id: deptId,
        designation: newInv.designation,
        email: newInv.email.trim() || `${newInv.facultyId.trim().toLowerCase()}@gkce.edu.in`,
        phone: newInv.phone.trim() || "+91 98765 43210",
        ...(newInv.password.trim() ? { password: newInv.password } : {}),
      });

      if (created.temp_password) {
        setGeneratedCredential({
          facultyId: created.faculty_id,
          email: created.email,
          tempPassword: created.temp_password,
        });
      }

      // Automatically add new faculty to selected pool
      setSelectedInvigIds((prev) => [...prev, created.id]);

      // If requested to assign immediately to a room
      if (newInv.autoAssignToRoomId > 0) {
        await api.invigilators.assign({
          invigilator_id: created.id,
          room_id: newInv.autoAssignToRoomId,
        });
      }

      setIsAddModalOpen(false);
      setNewInv({
        name: "",
        facultyId: "",
        email: "",
        departmentCode: "CSE",
        designation: "Assistant Professor",
        phone: "",
        password: "",
        autoAssignToRoomId: 0,
      });
      await loadData();
    } catch (err: unknown) {
      setFormError(err instanceof Error ? err.message : "Failed to register faculty invigilator.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDeleteInvigilator = async (inv: ApiInvigilator) => {
    setDeleteConfirmInvig(inv);
  };

  const executeDeleteInvigilator = async (inv: ApiInvigilator) => {
    setDeleteConfirmInvig(null);
    setDeletingId(inv.id);
    try {
      await api.invigilators.delete(inv.id);
      setSelectedInvigIds((prev) => prev.filter((id) => id !== inv.id));
      await loadData();
    } catch (err: unknown) {
      window.dispatchEvent(new CustomEvent('gkce-notification-received', { detail: { title: 'Notice', body: `Delete failed: ${err instanceof Error ? err.message : "Unknown error"}` } }));
    } finally {
      setDeletingId(null);
    }
  };

  const handleHoldDuty = async (inv: ApiInvigilator) => {
    setHoldConfirmInvig(inv);
  };

  const executeHoldDuty = async (inv: ApiInvigilator) => {
    setHoldConfirmInvig(null);
    try {
      const res = await api.invigilators.assign({
        invigilator_id: inv.id,
        room_id: 0,
      });
      await loadData();
      window.dispatchEvent(new CustomEvent("gkce-notification-received", { detail: { title: "Success", body: res.message || `${inv.name}'s duty has been placed on HOLD (Standby).` } }));
    } catch (err: unknown) {
      window.dispatchEvent(new CustomEvent('gkce-notification-received', { detail: { title: 'Notice', body: `Failed to hold duty: ${err instanceof Error ? err.message : "Unknown error"}` } }));
    }
  };

  const handleSaveManualDuty = async () => {
    if (!assignModal.invigilator) return;
    setIsSavingDuty(true);
    try {
      const res = await api.invigilators.assign({
        invigilator_id: assignModal.invigilator.id,
        room_id: assignModal.targetRoomId,
      });
      await loadData();
      setAssignModal({ isOpen: false, invigilator: null, targetRoomId: 0 });
      window.dispatchEvent(new CustomEvent("gkce-notification-received", { detail: { title: "Success", body: res.message || "Invigilator duty updated successfully." } }));
    } catch (err: unknown) {
      window.dispatchEvent(new CustomEvent('gkce-notification-received', { detail: { title: 'Notice', body: `Assignment failed: ${err instanceof Error ? err.message : "Unknown error"}` } }));
    } finally {
      setIsSavingDuty(false);
    }
  };

  const handleSaveRoomAssign = async () => {
    if (!roomAssignModal.room) return;
    setIsSavingDuty(true);
    try {
      let invigId = roomAssignModal.selectedInvigId;

      // BUG-11 FIX: when HOLD (0) is selected, resolve the currently assigned
      // invigilator by room number so the backend can unassign them correctly.
      if (invigId === 0) {
        const currentlyAssigned = invigilators.find((i) =>
          matchesAssignedRoom(i.assigned_room, roomAssignModal.room!)
        );
        if (!currentlyAssigned) {
          // Room already unassigned — nothing to do
          setRoomAssignModal({ isOpen: false, room: null, selectedInvigId: 0 });
          setIsSavingDuty(false);
          return;
        }
        invigId = currentlyAssigned.id;
      }

      const res = await api.invigilators.assign({
        invigilator_id: invigId,
        room_id: roomAssignModal.selectedInvigId === 0 ? 0 : roomAssignModal.room.id,
      });
      await loadData();
      setRoomAssignModal({ isOpen: false, room: null, selectedInvigId: 0 });
      window.dispatchEvent(new CustomEvent("gkce-notification-received", { detail: { title: "Success", body: res.message || "Room supervisor updated successfully." } }));
    } catch (err: unknown) {
      window.dispatchEvent(new CustomEvent('gkce-notification-received', { detail: { title: 'Notice', body: `Assignment failed: ${err instanceof Error ? err.message : "Unknown error"}` } }));
    } finally {
      setIsSavingDuty(false);
    }
  };

  const handleExportInvigilatorsXlsx = async () => {
    if (isExportingXlsx) return;
    setIsExportingXlsx(true);
    try {
      const blob = await api.invigilators.exportXlsx();
      triggerBlobDownload(blob, `gkce_invigilators_${new Date().toISOString().slice(0, 10)}.xlsx`);
    } catch (err: unknown) {
      toast({
        variant: "error",
        title: "Export Failed",
        description: err instanceof Error ? err.message : "Could not export invigilators to Excel.",
      });
    } finally {
      setIsExportingXlsx(false);
    }
  };

  const handleAutoAssignDuties = async () => {
    if (selectedInvigIds.length === 0) {
      window.dispatchEvent(new CustomEvent('gkce-notification-received', { detail: { title: 'Notice', body: "Please select at least one faculty member to include in duty allocation." } }));
      return;
    }

    setIsAssigning(true);
    setShortageResult(null);
    try {
      const res = await api.invigilators.assign({
        auto_distribute: true,
        selected_invigilator_ids: selectedInvigIds,
      });
      await loadData();

      if (res.shortage_count && res.shortage_count > 0) {
        setShortageResult({
          count: res.shortage_count,
          unassignedRooms: res.unassigned_rooms || [],
        });
        window.dispatchEvent(new CustomEvent('gkce-notification-received', {
          detail: {
            title: "Shortage Hold Detected",
            body: `Assigned: ${res.assignments?.length || 0} halls. Halls on Hold: ${res.shortage_count} (${res.unassigned_rooms?.join(", ")}). Standby faculty can be assigned manually.`
          }
        }));
      } else {
        window.dispatchEvent(new CustomEvent('gkce-notification-received', {
          detail: {
            title: "Duty Roster Assigned",
            body: `Successfully assigned ${res.assignments ? res.assignments.length : "all"} examination halls with zero-conflict subject integrity.`
          }
        }));
      }
    } catch (err: unknown) {
      window.dispatchEvent(new CustomEvent('gkce-notification-received', { detail: { title: 'Notice', body: `Duty assignment failed: ${err instanceof Error ? err.message : "Unknown error"}` } }));
    } finally {
      setIsAssigning(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* One-time generated credential notice */}
      {generatedCredential && (
        <div className="p-4 rounded-2xl bg-[#232730] border border-[#3F4756] flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
          <div className="space-y-1 min-w-0">
            <p className="font-bold text-[#D4B483] flex items-center gap-1.5">
              <KeyRound className="h-4 w-4 shrink-0" />
              <span>One-Time Faculty Temporary Password Generated (Shown Once)</span>
            </p>
            <p className="text-[#9CA3AF] break-words">
              Faculty ID: <strong className="font-mono text-[#F3F4F6]">{generatedCredential.facultyId}</strong> · Email:{" "}
              <span className="font-mono text-[#F3F4F6]">{generatedCredential.email}</span> · Password:{" "}
              <code className="font-mono text-[#D4B483] bg-[#15171C] px-2 py-0.5 rounded border border-[#2E333D]">
                {generatedCredential.tempPassword}
              </code>
            </p>
          </div>
          <button
            type="button"
            onClick={() => setGeneratedCredential(null)}
            className="apple-btn-secondary px-3 py-1.5 text-[11px] font-semibold whitespace-nowrap shrink-0 self-start sm:self-center"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Header */}
      <div className="flex flex-col 2xl:flex-row 2xl:items-center justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-black tracking-tight text-[#F3F4F6]">
              Faculty Invigilators & Duty Roster
            </h1>
            <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-[#232730] text-[#D4B483] border border-[#3F4756] shadow-2xs whitespace-nowrap shrink-0">
              {invigilators.length} Registered Faculty
            </span>
          </div>
          <p className="text-xs text-[#9CA3AF] mt-1">
            Root controls: Select faculty pool, trigger randomized allocation with conflict avoidance, manage shortages on hold, and edit assignments anytime.
          </p>
        </div>

        <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center 2xl:justify-end gap-2.5 w-full 2xl:w-auto">
          <button
            type="button"
            onClick={() => void handleExportInvigilatorsXlsx()}
            disabled={isExportingXlsx || invigilators.length === 0}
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
            className="apple-btn-secondary inline-flex items-center justify-center gap-2 min-h-[44px] px-4 py-2 rounded-2xl text-xs font-semibold whitespace-nowrap shrink-0 touch-target w-full sm:w-auto"
          >
            <UploadCloud className="h-4 w-4 text-[#D4B483] shrink-0" />
            <span>Import Faculty</span>
            <span className="text-[10px] font-mono px-1.5 py-0.5 leading-none rounded bg-[#111318] text-[#D4B483] border border-[#3F4756] whitespace-nowrap shrink-0">
              JSON · Excel · CSV
            </span>
          </button>

          <button
            onClick={handleAutoAssignDuties}
            disabled={isAssigning || selectedInvigIds.length === 0}
            className="inline-flex items-center justify-center gap-2 min-h-[44px] px-5 py-2 rounded-2xl apple-btn-primary text-xs font-semibold text-center sm:whitespace-nowrap shrink-0 shadow-sm shadow-emerald-600/25 transition disabled:opacity-50 touch-target w-full sm:w-auto"
          >
            <Shuffle className={`h-3.5 w-3.5 shrink-0 ${isAssigning ? "animate-spin" : ""}`} />
            <span>
              {isAssigning
                ? "Allocating Duties..."
                : `Randomly Allocate Selected (${selectedInvigIds.length})`}
            </span>
          </button>

          <button
            onClick={() => {
              setFormError("");
              setNewInv((prev) => ({ ...prev, autoAssignToRoomId: 0 }));
              setIsAddModalOpen(true);
            }}
            className="apple-btn-primary inline-flex items-center justify-center gap-2 min-h-[44px] px-5 py-2 rounded-2xl text-xs font-semibold whitespace-nowrap shrink-0 shadow-sm transition touch-target w-full sm:w-auto"
          >
            <Plus className="h-4 w-4 shrink-0" />
            <span>Add Faculty</span>
          </button>
        </div>
      </div>

      {/* Shortage Alert Banner (Dynamic: checks selected vs rooms) */}
      {potentialShortage > 0 && (
        <div className="p-4.5 rounded-3xl apple-glass-card border-[#6B5335] bg-[#2E261B]/60 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-[#FCD34D] shadow-sm">
          <div className="flex items-start gap-3 min-w-0">
            <AlertTriangle className="h-5 w-5 text-[#FCD34D] shrink-0 mt-0.5" />
            <div className="space-y-0.5 min-w-0">
              <span className="font-bold text-[#FCD34D] block">
                Invigilator Shortage Warning: {potentialShortage} Examination Hall{potentialShortage > 1 ? "s" : ""} Will Be Placed on HOLD
              </span>
              <p className="text-[11px] text-[#FCD34D]/90 leading-relaxed">
                You have selected <strong>{selectedCount} faculty</strong> for <strong>{totalRooms} examination halls</strong>.
                If you proceed, exactly <strong>{potentialShortage} hall(s)</strong> will be placed on <strong>HOLD (Standby)</strong>.
                You can select more registered faculty or quickly register new faculty below.
              </p>
            </div>
          </div>
          <div className="shrink-0 flex items-center gap-2 w-full sm:w-auto">
            <button
              onClick={() => {
                setFormError("");
                setIsAddModalOpen(true);
              }}
              className="inline-flex items-center justify-center gap-1.5 min-h-[44px] md:min-h-0 px-3.5 py-2 rounded-2xl bg-[#D4B483] hover:bg-[#E2C79D] text-[#111318] font-bold text-xs transition shadow-xs w-full sm:w-auto touch-target active:scale-[0.98] whitespace-nowrap"
            >
              <UserPlus className="h-3.5 w-3.5 shrink-0" />
              <span>+ Quick Register Faculty</span>
            </button>
          </div>
        </div>
      )}

      {/* Shortage Result Banner after Auto-Allocation */}
      {shortageResult && (
        <div className="p-4.5 rounded-3xl apple-glass-card border-[#7F1D1D] bg-[#2D1A1E]/60 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-[#FDA4AF] shadow-sm">
          <div className="flex items-start gap-3 min-w-0">
            <AlertCircle className="h-5 w-5 text-[#FDA4AF] shrink-0 mt-0.5" />
            <div className="space-y-0.5 min-w-0">
              <span className="font-bold text-rose-200 block">
                Allocation Shortage Detected: {shortageResult.count} Hall{shortageResult.count > 1 ? "s" : ""} on Standby HOLD
              </span>
              <p className="text-[11px] text-[#FDA4AF]/90 leading-relaxed">
                Examination halls <strong>{shortageResult.unassignedRooms.join(", ")}</strong> have no supervisor assigned.
                Click any hall below or use &quot;+ Quick Register Faculty&quot; to cover them immediately.
              </p>
            </div>
          </div>
          <button
            onClick={() => setShortageResult(null)}
            className="text-xs text-[#FDA4AF] hover:text-[#FDA4AF] font-semibold underline shrink-0 whitespace-nowrap self-start sm:self-center"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Room Coverage & Hold Overview Strip */}
      <div className="p-4 sm:p-5 rounded-2xl md:rounded-3xl apple-glass-card space-y-3.5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Building className="h-4 w-4 text-[#D4B483] shrink-0" />
            <h3 className="text-xs font-bold text-[#F3F4F6] uppercase tracking-wider">
              Examination Hall Supervision & Hold Status
            </h3>
          </div>
          <div className="flex flex-wrap items-center gap-2.5 text-xs shrink-0">
            <span className="inline-flex items-center gap-1.5 text-[#86EFAC] font-semibold px-2.5 py-0.5 rounded-full bg-[#1C2D27] border border-[#3B5E52] whitespace-nowrap">
              <span className="h-1.5 w-1.5 rounded-full bg-[#86EFAC] inline-block shrink-0" />
              Covered: {assignedRoomsCount}
            </span>
            <span className="inline-flex items-center gap-1.5 text-[#FCD34D] font-semibold px-2.5 py-0.5 rounded-full bg-[#2E261B] border border-[#6B5335] whitespace-nowrap">
              <span className="h-1.5 w-1.5 rounded-full bg-[#FCD34D] inline-block shrink-0" />
              On HOLD: {holdRoomsCount}
            </span>
            <span className="text-[#6B7280] font-mono text-[11px] whitespace-nowrap">Total: {totalRooms} Halls</span>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-2.5 pt-1">
          {roomCoverage.map(({ room, assignedFaculty, isHold }) => (
            <div
              key={room.id}
              onClick={() => {
                setRoomAssignModal({
                  isOpen: true,
                  room: room,
                  selectedInvigId: assignedFaculty?.id || 0,
                });
              }}
              className={`p-3 rounded-2xl border text-xs cursor-pointer transition-all flex flex-col justify-between space-y-2 min-w-0 hover:-translate-y-0.5 ${
                isHold
                  ? "bg-[#2E261B]/60 border-[#6B5335] hover:border-[#D4B483] hover:bg-[#2E261B] text-[#FCD34D] shadow-2xs"
                  : "bg-[#1A1D24] border-[#3F4756] hover:border-[#D4B483] text-[#F3F4F6] shadow-2xs"
              }`}
            >
              <div className="flex items-center justify-between gap-1.5">
                <span className="font-mono font-bold text-xs text-[#F3F4F6] truncate">
                  Room {room.room_number}
                </span>
                <span
                  className={`text-[9px] font-extrabold px-1.5 py-0.5 rounded-md whitespace-nowrap shrink-0 ${
                    isHold
                      ? "bg-[#2E261B] text-[#FCD34D]"
                      : "bg-[#1C2D27] text-[#86EFAC] border border-[#3B5E52]"
                  }`}
                >
                  {isHold ? "HOLD" : "ASSIGNED"}
                </span>
              </div>
              <div className="truncate text-[11px]">
                {assignedFaculty ? (
                  <span className="font-semibold text-[#F3F4F6] truncate block">
                    {assignedFaculty.name}
                  </span>
                ) : (
                  <span className="text-[#FCD34D] italic font-medium">
                    + Click to Assign
                  </span>
                )}
              </div>
              <div className="text-[10px] text-[#6B7280] font-mono truncate">
                Block {room.block} • {room.capacity} seats
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Academic Integrity & Selection Protocol Banner */}
      <div className="p-4.5 rounded-3xl apple-glass-card border-[#3F4756] bg-[#232730] flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-[#F3F4F6] shadow-sm">
        <div className="flex items-start gap-3 min-w-0">
          <ShieldCheck className="h-5 w-5 text-[#D4B483] shrink-0 mt-0.5" />
          <div className="space-y-0.5 min-w-0">
            <span className="font-bold text-[#F3F4F6] block">
              Academic Conflict-of-Interest & Randomized Allocation Protocol
            </span>
            <p className="text-[11px] text-[#9CA3AF]/90 leading-relaxed">
              Only faculty selected below are included in the randomized pool. Cross-department staff are assigned as primary invigilators.
              Subject-dealing faculty members serve strictly as fallback alternatives. Root can edit or put any duty on hold after allocation.
            </p>
          </div>
        </div>
        <div className="shrink-0 flex items-center gap-2 self-start sm:self-center">
          <span className="px-3 py-1 rounded-full text-[10px] font-bold bg-[#1A1D24] backdrop-blur-md text-[#D4B483] border border-[#3F4756] font-mono shadow-2xs whitespace-nowrap">
            ZERO CONFLICT
          </span>
        </div>
      </div>

      {/* Multi-Select Toolbar & Search Filter */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 apple-glass-card p-3.5 rounded-2xl md:rounded-3xl shadow-sm">
        <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
          <div className="flex items-center gap-2 w-full sm:w-auto">
            <button
              type="button"
              onClick={handleSelectAll}
              className="apple-btn-secondary min-h-[44px] md:min-h-0 md:h-9 flex-1 sm:flex-initial justify-center inline-flex items-center gap-1.5 px-3 rounded-2xl text-xs font-semibold shadow-2xs whitespace-nowrap"
            >
              <CheckSquare className="h-3.5 w-3.5 text-[#D4B483] shrink-0" />
              <span>Select All ({invigilators.length})</span>
            </button>
            <button
              type="button"
              onClick={handleDeselectAll}
              className="apple-btn-secondary min-h-[44px] md:min-h-0 md:h-9 flex-1 sm:flex-initial justify-center inline-flex items-center gap-1.5 px-3 rounded-2xl text-xs font-semibold shadow-2xs whitespace-nowrap"
            >
              <Square className="h-3.5 w-3.5 text-[#6B7280] shrink-0" />
              <span>Deselect All</span>
            </button>
          </div>
          <span className="text-xs text-[#9CA3AF] font-medium pl-2 hidden md:inline whitespace-nowrap">
            Selected for Allocation: <strong className="text-[#D4B483]">{selectedInvigIds.length}</strong> / {invigilators.length}
          </span>
        </div>

        <div className="relative w-full sm:w-80 shrink-0">
          <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-[#6B7280] pointer-events-none" />
          <input
            type="text"
            placeholder="Search by name, employee ID, department..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full min-h-[44px] md:min-h-0 md:h-9 pl-10 pr-4 text-xs bg-[#1A1D24] rounded-2xl border border-[#2E333D] focus:outline-none focus:ring-2 focus:ring-[#D4B483]/20 focus:border-[#D4B483] font-medium transition shadow-2xs"
          />
        </div>
      </div>

      {/* Invigilators Cards Grid */}
      {loading ? (
        <div className="p-12 text-center text-xs text-[#6B7280]">Loading faculty roster...</div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4.5">
          {filtered.map((inv) => {
            const isSelected = selectedInvigIdSet.has(inv.id);
            return (
              <div
                key={inv.id}
                className={`apple-glass-card rounded-2xl md:rounded-3xl p-4 sm:p-5.5 shadow-sm flex flex-col justify-between space-y-4 min-w-0 transition-[transform,border-color,box-shadow,opacity] duration-200 hover:-translate-y-1 cv-auto ${
                  isSelected
                    ? "border-[#D4B483] bg-[#1A1D24] shadow-blue-500/5 ring-1 ring-[#D4B483]/30"
                    : "border-[#2E333D] bg-[#1A1D24] opacity-80"
                }`}
              >
                <div className="min-w-0">
                  {/* Top row: Checkbox for selection + Profile info + Delete */}
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-start gap-2.5 sm:gap-3 min-w-0 flex-1">
                      <button
                        type="button"
                        onClick={() => toggleSelectFaculty(inv.id)}
                        className="shrink-0 min-h-[44px] min-w-[44px] md:min-h-0 md:min-w-0 md:mt-1 md:p-1 flex items-center justify-center rounded-xl text-[#6B7280] hover:text-[#D4B483] focus:outline-none transition active:scale-95"
                        title={isSelected ? "Remove from allocation pool" : "Include in allocation pool"}
                      >
                        {isSelected ? (
                          <CheckSquare className="h-5 w-5 text-[#D4B483]" />
                        ) : (
                          <Square className="h-5 w-5 text-[#4B5563]" />
                        )}
                      </button>

                      <div className="h-10 w-10 rounded-2xl bg-[#232730] text-[#D4B483] border border-[#3F4756] flex items-center justify-center font-bold text-xs font-mono shrink-0 shadow-2xs">
                        {inv.faculty_id.slice(-3)}
                      </div>

                      <div className="min-w-0 flex-1">
                        <h3 className="font-extrabold text-sm text-[#F3F4F6] leading-tight truncate">
                          {inv.name}
                        </h3>
                        <p className="text-[11px] text-[#9CA3AF] font-mono mt-0.5 truncate">
                          {inv.faculty_id} • {inv.department_code || "ENG"}
                        </p>
                        {inv.subjects_handled && (
                          <p className="text-[10px] text-[#D4B483] font-mono mt-0.5 truncate" title={inv.subjects_handled}>
                            Courses: {inv.subjects_handled}
                          </p>
                        )}
                        <div className="mt-1">
                          <span
                            className={`text-[10px] font-bold px-2 py-0.5 rounded-full inline-block whitespace-nowrap ${
                              isSelected
                                ? "bg-[#1C2D27] text-[#86EFAC] border border-[#3B5E52]"
                                : "bg-[#232730] text-[#9CA3AF]"
                            }`}
                          >
                            {isSelected ? "In Allocation Pool" : "Excluded"}
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Delete button */}
                    <button
                      onClick={() => handleDeleteInvigilator(inv)}
                      disabled={deletingId === inv.id}
                      title="Delete invigilator"
                      aria-label={`Delete ${inv.name}`}
                      className="inline-flex items-center justify-center h-11 w-11 md:h-7 md:w-7 rounded-xl border border-[#7F1D1D] bg-[#2D1A1E] text-[#FDA4AF] hover:bg-[#3D2228] hover:text-[#F87171] transition disabled:opacity-40 shrink-0 shadow-2xs"
                    >
                      {deletingId === inv.id ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Trash2 className="h-3.5 w-3.5" />
                      )}
                    </button>
                  </div>

                  {/* Contact details */}
                  <div className="mt-4 space-y-1.5 text-xs text-[#9CA3AF] pl-8 min-w-0">
                    <div className="flex items-center gap-2 min-w-0">
                      <Mail className="h-3.5 w-3.5 text-[#6B7280] shrink-0" />
                      <span className="truncate">{inv.email}</span>
                    </div>
                    <div className="flex items-center gap-2 min-w-0">
                      <Phone className="h-3.5 w-3.5 text-[#6B7280] shrink-0" />
                      <span className="truncate">{inv.phone || "---"}</span>
                    </div>
                  </div>
                </div>

                {/* Assignment Badge & Action Buttons */}
                <div className="pt-3 border-t border-[#2E333D]/80 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex-1 min-w-0">
                      {inv.assigned_room ? (
                        <div className="p-2.5 rounded-2xl bg-[#232730] border border-[#3F4756] text-xs shadow-2xs">
                          <div className="font-bold text-[#D4B483] flex items-center gap-1.5 min-w-0">
                            <Shield className="h-3.5 w-3.5 text-[#D4B483] shrink-0" />
                            <span className="truncate">Assigned: {inv.assigned_room}</span>
                          </div>
                          <p className="text-[10px] text-[#9CA3AF] mt-0.5">
                            Sandboxed supervisor
                          </p>
                        </div>
                      ) : (
                        <div className="p-2.5 rounded-2xl bg-[#111318]/80 text-xs text-[#9CA3AF] border border-[#2E333D] font-medium">
                          Standby • No duty assigned
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Post-Allocation Edit / Hold Actions */}
                  <div className="flex items-center gap-2 justify-end">
                    {inv.assigned_room && (
                      <button
                        type="button"
                        onClick={() => handleHoldDuty(inv)}
                        title="Put this faculty on standby hold"
                        className="min-h-[44px] md:min-h-0 md:h-8 flex-1 sm:flex-initial justify-center px-3 rounded-2xl md:rounded-xl border border-[#6B5335] bg-[#2E261B] hover:bg-[#3E3425] text-[#FCD34D] text-xs md:text-[11px] font-bold inline-flex items-center gap-1 transition touch-target active:scale-[0.98] shadow-2xs whitespace-nowrap"
                      >
                        <PauseCircle className="h-3.5 w-3.5 md:h-3 md:w-3 shrink-0" />
                        <span>Hold Duty</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => {
                        const match = inv.assigned_room
                          ? rooms.find((r) => matchesAssignedRoom(inv.assigned_room, r))
                          : null;
                        setAssignModal({
                          isOpen: true,
                          invigilator: inv,
                          targetRoomId: match ? match.id : 0,
                        });
                      }}
                      className="apple-btn-secondary min-h-[44px] md:min-h-0 md:h-8 flex-1 sm:flex-initial px-3.5 rounded-2xl md:rounded-xl text-xs md:text-[11px] font-semibold transition touch-target whitespace-nowrap inline-flex items-center justify-center"
                    >
                      {inv.assigned_room ? "Edit Room" : "Assign Room"}
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Add Invigilator Modal (Supports Quick Room Assignment) */}
      {isAddModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-md p-4 animate-in fade-in duration-200">
          <div className="apple-glass-card rounded-3xl max-w-md w-full shadow-2xl max-h-[90vh] flex flex-col overflow-hidden border border-[#2E333D]">
            <div className="px-6 py-4 sm:px-7 border-b border-[#2E333D] flex items-start justify-between gap-3 shrink-0">
              <div className="min-w-0">
                <h3 className="text-base font-bold text-[#F3F4F6] tracking-tight">
                  Quick Register Faculty Member
                </h3>
                <p className="text-xs text-[#9CA3AF] mt-0.5">
                  Register a faculty invigilator account and optionally assign them to a hall.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsAddModalOpen(false)}
                aria-label="Close modal"
                className="p-1.5 rounded-xl text-[#6B7280] hover:text-[#9CA3AF] hover:bg-[#232730] transition shrink-0"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleAdd} className="flex-1 flex flex-col min-h-0 text-xs">
              <div className="flex-1 overflow-y-auto px-6 py-4 sm:px-7 space-y-3.5">
                {formError && (
                  <div className="p-3 rounded-2xl bg-[#2D1A1E] border border-[#7F1D1D] text-[#FDA4AF] text-xs flex items-center gap-2">
                    <AlertCircle className="h-4 w-4 shrink-0" />
                    <span>{formError}</span>
                  </div>
                )}

                <div>
                  <label className="block font-semibold text-[#9CA3AF] mb-1.5">Faculty Name</label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Dr. Sunita Patel"
                    value={newInv.name}
                    onChange={(e) => setNewInv({ ...newInv, name: e.target.value })}
                    className="w-full h-10 px-3 rounded-2xl border border-[#2E333D] bg-[#1A1D24] focus:ring-2 focus:ring-[#D4B483]/20 focus:border-[#D4B483] focus:outline-none transition shadow-2xs"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-semibold text-[#9CA3AF] mb-1.5">Faculty ID</label>
                    <input
                      type="text"
                      required
                      placeholder="e.g. FAC-ECE-005"
                      value={newInv.facultyId}
                      onChange={(e) =>
                        setNewInv({ ...newInv, facultyId: e.target.value })
                      }
                      className="w-full h-10 px-3 rounded-2xl border border-[#2E333D] bg-[#1A1D24] uppercase focus:ring-2 focus:ring-[#D4B483]/20 focus:border-[#D4B483] focus:outline-none transition shadow-2xs font-mono"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-[#9CA3AF] mb-1.5">Department</label>
                    <select
                      value={newInv.departmentCode}
                      onChange={(e) =>
                        setNewInv({
                          ...newInv,
                          departmentCode: e.target.value,
                        })
                      }
                      className="w-full h-10 px-3 rounded-2xl border border-[#2E333D] bg-[#1A1D24] focus:ring-2 focus:ring-[#D4B483]/20 focus:border-[#D4B483] focus:outline-none transition shadow-2xs font-medium"
                    >
                      <option value="CSE">CSE</option>
                      <option value="ECE">ECE</option>
                      <option value="EEE">EEE</option>
                      <option value="MECH">MECH</option>
                      <option value="CIVIL">CIVIL</option>
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-semibold text-[#9CA3AF] mb-1.5">Designation</label>
                    <input
                      type="text"
                      value={newInv.designation}
                      onChange={(e) =>
                        setNewInv({ ...newInv, designation: e.target.value })
                      }
                      className="w-full h-10 px-3 rounded-2xl border border-[#2E333D] bg-[#1A1D24] focus:ring-2 focus:ring-[#D4B483]/20 focus:border-[#D4B483] focus:outline-none transition shadow-2xs"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-[#9CA3AF] mb-1.5">Phone</label>
                    <input
                      type="text"
                      placeholder="+91 98765 43210"
                      value={newInv.phone}
                      onChange={(e) => setNewInv({ ...newInv, phone: e.target.value })}
                      className="w-full h-10 px-3 rounded-2xl border border-[#2E333D] bg-[#1A1D24] focus:ring-2 focus:ring-[#D4B483]/20 focus:border-[#D4B483] focus:outline-none transition shadow-2xs"
                    />
                  </div>
                </div>

                <div>
                  <label className="block font-semibold text-[#9CA3AF] mb-1.5">Email Address</label>
                  <input
                    type="email"
                    placeholder="e.g. s.patel@gkce.edu.in"
                    value={newInv.email}
                    onChange={(e) => setNewInv({ ...newInv, email: e.target.value })}
                    className="w-full h-10 px-3 rounded-2xl border border-[#2E333D] bg-[#1A1D24] focus:ring-2 focus:ring-[#D4B483]/20 focus:border-[#D4B483] focus:outline-none transition shadow-2xs"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-[#9CA3AF] mb-1.5">Temporary Password (Optional)</label>
                  <input
                    type="password"
                    autoComplete="new-password"
                    placeholder="Enter initial password (or leave blank if auto-generated)"
                    value={newInv.password}
                    onChange={(e) => setNewInv({ ...newInv, password: e.target.value })}
                    className="w-full h-10 px-3 rounded-2xl border border-[#2E333D] bg-[#1A1D24] focus:ring-2 focus:ring-[#D4B483]/20 focus:border-[#D4B483] focus:outline-none transition shadow-2xs"
                  />
                </div>

                {/* Instant Room Assignment Option */}
                <div>
                  <label className="block font-semibold text-[#9CA3AF] mb-1.5">
                    Assign Immediately to Hall (Optional)
                  </label>
                  <select
                    value={newInv.autoAssignToRoomId}
                    onChange={(e) =>
                      setNewInv({ ...newInv, autoAssignToRoomId: Number(e.target.value) })
                    }
                    className="w-full h-10 px-3 rounded-2xl border border-[#2E333D] bg-[#1A1D24] focus:ring-2 focus:ring-[#D4B483]/20 focus:border-[#D4B483] focus:outline-none transition shadow-2xs font-medium"
                  >
                    <option value={0}>-- Keep on Standby (Unassigned) --</option>
                    {rooms.map((r) => {
                      const occ = invigilators.find((i) => matchesAssignedRoom(i.assigned_room, r));
                      return (
                        <option key={r.id} value={r.id}>
                          Room {r.room_number} ({r.block}) {occ ? `[Occupied: ${occ.name}]` : "[HOLD - Free]"}
                        </option>
                      );
                    })}
                  </select>
                </div>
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
                  {isSubmitting ? "Registering..." : "Save & Add to Pool"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Manual Room Assignment Modal (From Faculty Card) */}
      {assignModal.isOpen && assignModal.invigilator && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-md p-4 animate-in fade-in duration-200">
          <div className="apple-glass-card rounded-3xl max-w-md w-full shadow-2xl max-h-[90vh] flex flex-col overflow-hidden border border-[#2E333D]">
            <div className="px-6 py-4 sm:px-7 border-b border-[#2E333D] flex items-start justify-between gap-3 shrink-0">
              <div className="min-w-0">
                <h3 className="text-base font-bold text-[#F3F4F6] tracking-tight">
                  Edit Examination Hall Assignment
                </h3>
                <p className="text-xs text-[#9CA3AF] mt-0.5 truncate">
                  Assign or change hall for {assignModal.invigilator.name} ({assignModal.invigilator.faculty_id})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAssignModal({ isOpen: false, invigilator: null, targetRoomId: 0 })}
                aria-label="Close modal"
                className="p-1.5 rounded-xl text-[#6B7280] hover:text-[#9CA3AF] hover:bg-[#232730] transition shrink-0"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-6 py-4 sm:px-7 space-y-3.5 text-xs">
              <div>
                <label className="font-bold text-[#9CA3AF] block mb-1.5">
                  Select Examination Hall / Status
                </label>
                <select
                  value={assignModal.targetRoomId}
                  onChange={(e) =>
                    setAssignModal((prev) => ({
                      ...prev,
                      targetRoomId: Number(e.target.value),
                    }))
                  }
                  className="w-full h-10 px-3 rounded-2xl border border-[#2E333D] bg-[#1A1D24] font-medium text-[#F3F4F6] focus:ring-2 focus:ring-[#D4B483]/20 focus:border-[#D4B483] focus:outline-none transition shadow-2xs"
                >
                  <option value={0}>Standby (Unassigned / Put Duty on Hold)</option>
                  {rooms.map((r) => {
                    const occ = invigilators.find(
                      (i) =>
                        i.id !== assignModal.invigilator?.id &&
                        matchesAssignedRoom(i.assigned_room, r)
                    );
                    return (
                      <option key={r.id} value={r.id}>
                        Room {r.room_number} (Block {r.block} • {r.capacity} Seats){" "}
                        {occ ? `[Occupied by ${occ.name}]` : "[HOLD / Free]"}
                      </option>
                    );
                  })}
                </select>
              </div>

              <div className="p-3.5 rounded-2xl bg-[#232730] border border-[#3F4756] text-[#F3F4F6] text-[11px] space-y-1 shadow-2xs">
                <span className="font-bold block">Academic Integrity Notice:</span>
                <p className="text-[#9CA3AF]">
                  Faculty member belongs to <strong>Department of {assignModal.invigilator.department_code || "Engineering"}</strong>.
                  Selecting an assigned room will safely reassign that hall to this faculty member.
                </p>
              </div>
            </div>

            <div className="px-6 py-4 sm:px-7 border-t border-[#2E333D] flex items-center justify-end gap-2.5 shrink-0 bg-[#1A1D24]/60">
              <button
                type="button"
                onClick={() =>
                  setAssignModal({ isOpen: false, invigilator: null, targetRoomId: 0 })
                }
                className="apple-btn-secondary px-4 py-2 text-xs font-semibold whitespace-nowrap"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSaveManualDuty}
                disabled={isSavingDuty}
                className="apple-btn-primary px-5 py-2 text-xs font-semibold shadow-xs disabled:opacity-50 transition whitespace-nowrap"
              >
                {isSavingDuty ? "Saving Duty..." : "Confirm & Save Assignment"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Room Assignment Modal (From Room Coverage Bar) */}
      {roomAssignModal.isOpen && roomAssignModal.room && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-md p-4 animate-in fade-in duration-200">
          <div className="apple-glass-card rounded-3xl max-w-md w-full shadow-2xl max-h-[90vh] flex flex-col overflow-hidden border border-[#2E333D]">
            <div className="px-6 py-4 sm:px-7 border-b border-[#2E333D] flex items-start justify-between gap-3 shrink-0">
              <div className="min-w-0">
                <h3 className="text-base font-bold text-[#F3F4F6] tracking-tight">
                  Supervise Room {roomAssignModal.room.room_number} (Block {roomAssignModal.room.block})
                </h3>
                <p className="text-xs text-[#9CA3AF] mt-0.5">
                  Select a faculty member from the standby roster to assign or put this room on hold.
                </p>
              </div>
              <button
                type="button"
                onClick={() =>
                  setRoomAssignModal({ isOpen: false, room: null, selectedInvigId: 0 })
                }
                aria-label="Close modal"
                className="p-1.5 rounded-xl text-[#6B7280] hover:text-[#9CA3AF] hover:bg-[#232730] transition shrink-0"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-6 py-4 sm:px-7 space-y-3.5 text-xs">
              <div>
                <label className="font-bold text-[#9CA3AF] block mb-1.5">
                  Select Faculty Member
                </label>
                <select
                  value={roomAssignModal.selectedInvigId}
                  onChange={(e) =>
                    setRoomAssignModal((prev) => ({
                      ...prev,
                      selectedInvigId: Number(e.target.value),
                    }))
                  }
                  className="w-full h-10 px-3 rounded-2xl border border-[#2E333D] bg-[#1A1D24] font-medium text-[#F3F4F6] focus:ring-2 focus:ring-[#D4B483]/20 focus:border-[#D4B483] focus:outline-none transition shadow-2xs"
                >
                  <option value={0}>-- Put Room on HOLD (Unassigned) --</option>
                  {invigilators.map((inv) => (
                    <option key={inv.id} value={inv.id}>
                      {inv.name} ({inv.department_code || "Faculty"} • {inv.faculty_id}){" "}
                      {inv.assigned_room
                        ? `[Currently in ${inv.assigned_room}]`
                        : "[Standby / Available]"}
                    </option>
                  ))}
                </select>
              </div>

              <div className="p-3.5 rounded-2xl bg-[#2E261B]/60 border border-[#6B5335] text-[#FCD34D] text-[11px] flex flex-wrap items-center justify-between gap-2 shadow-2xs">
                <span>Need a faculty not in the roster?</span>
                <button
                  type="button"
                  onClick={() => {
                    const rId = roomAssignModal.room?.id || 0;
                    setRoomAssignModal({ isOpen: false, room: null, selectedInvigId: 0 });
                    setNewInv((prev) => ({ ...prev, autoAssignToRoomId: rId }));
                    setIsAddModalOpen(true);
                  }}
                  className="font-bold underline text-[#FCD34D] hover:text-[#FCD34D] whitespace-nowrap"
                >
                  + Quick Register & Assign
                </button>
              </div>
            </div>

            <div className="px-6 py-4 sm:px-7 border-t border-[#2E333D] flex items-center justify-end gap-2.5 shrink-0 bg-[#1A1D24]/60">
              <button
                type="button"
                onClick={() =>
                  setRoomAssignModal({ isOpen: false, room: null, selectedInvigId: 0 })
                }
                className="apple-btn-secondary px-4 py-2 text-xs font-semibold whitespace-nowrap"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSaveRoomAssign}
                disabled={isSavingDuty}
                className="apple-btn-primary px-5 py-2 text-xs font-semibold shadow-xs disabled:opacity-50 transition whitespace-nowrap"
              >
                {isSavingDuty ? "Updating..." : "Save Supervisor"}
              </button>
            </div>
          </div>
        </div>
      )}
    
      {/* Delete Invigilator Confirmation Modal */}
      {deleteConfirmInvig && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-xs animate-fade-in">
          <div className="w-full max-w-md bg-[#1A1D24] border border-[#2E333D] rounded-2xl p-6 shadow-2xl space-y-4 animate-scale-in">
            <div className="flex items-start gap-3 text-[#FDA4AF]">
              <div className="p-2.5 rounded-xl bg-[#2D1A1E] border border-[#7F1D1D] shrink-0">
                <Trash2 className="h-5 w-5 text-[#FDA4AF]" />
              </div>
              <div className="min-w-0">
                <h3 className="font-bold text-sm text-[#F3F4F6]">Confirm Faculty Removal</h3>
                <p className="text-xs text-[#9CA3AF]">This action cannot be undone.</p>
              </div>
            </div>

            <p className="text-xs text-[#9CA3AF]">
              Permanently remove faculty member{" "}
              <strong className="text-[#F3F4F6]">{deleteConfirmInvig.name}</strong>{" "}
              (<span className="font-mono text-[#D4B483]">{deleteConfirmInvig.faculty_id}</span>)?
            </p>

            <div className="pt-2 flex items-center justify-end gap-2 text-xs">
              <button
                type="button"
                onClick={() => setDeleteConfirmInvig(null)}
                className="apple-btn-secondary min-h-[44px] md:min-h-0 md:h-9 px-4 font-medium whitespace-nowrap"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => executeDeleteInvigilator(deleteConfirmInvig)}
                className="min-h-[44px] md:min-h-0 md:h-9 px-4 rounded-2xl md:rounded-xl bg-[#2D1A1E] text-[#FDA4AF] border border-[#7F1D1D] hover:bg-[#3D2228] hover:text-[#F87171] font-semibold shadow-xs inline-flex items-center gap-1.5 transition whitespace-nowrap"
              >
                <Trash2 className="h-3.5 w-3.5 shrink-0" />
                <span>Confirm Delete</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Hold Duty Confirmation Modal */}
      {holdConfirmInvig && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-xs animate-fade-in">
          <div className="w-full max-w-md bg-[#1A1D24] border border-[#2E333D] rounded-2xl p-6 shadow-2xl space-y-4 animate-scale-in">
            <div className="flex items-start gap-3 text-[#D4B483]">
              <div className="p-2.5 rounded-xl bg-[#232730] border border-[#3F4756] shrink-0">
                <UserCheck className="h-5 w-5 text-[#D4B483]" />
              </div>
              <div className="min-w-0">
                <h3 className="font-bold text-sm text-[#F3F4F6]">Place Duty on Hold</h3>
                <p className="text-xs text-[#9CA3AF]">Moves faculty member to standby pool.</p>
              </div>
            </div>

            <p className="text-xs text-[#9CA3AF]">
              Put duty for <strong className="text-[#F3F4F6]">{holdConfirmInvig.name}</strong> on HOLD? Room{" "}
              <strong className="text-[#D4B483]">{holdConfirmInvig.assigned_room}</strong> will become unassigned.
            </p>

            <div className="pt-2 flex items-center justify-end gap-2 text-xs">
              <button
                type="button"
                onClick={() => setHoldConfirmInvig(null)}
                className="apple-btn-secondary min-h-[44px] md:min-h-0 md:h-9 px-4 font-medium whitespace-nowrap"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => executeHoldDuty(holdConfirmInvig)}
                className="apple-btn-primary min-h-[44px] md:min-h-0 md:h-9 px-4 font-bold shadow-xs transition whitespace-nowrap"
              >
                Confirm Hold
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Multi-Format Import Modal (CSV, JSON, Excel) */}
      <BulkImportModal
        isOpen={isImportModalOpen}
        onClose={() => setIsImportModalOpen(false)}
        title="Bulk Import Faculty Invigilators"
        entityLabel="faculty invigilators"
        columnsText="faculty_id, name, subjects_handled, department, designation, email, phone, password"
        requiredHint="Required: faculty_id, name, and subjects_handled (or subject_handling / subject_handling_name). Email auto-generates if omitted; optional password (>= 8 chars) is securely auto-generated if blank."
        attributes={INVIGILATOR_IMPORT_ATTRIBUTES}
        jsonWrapperKeys={INVIGILATOR_JSON_WRAPPER_KEYS}
        onPreflight={(file) => api.invigilators.validateImportFile(file, { requireSubjects: true })}
        onUpload={(file) => api.invigilators.importFile(file)}
        onDownloadTemplate={async (format) => {
          const blob = await api.invigilators.downloadImportTemplate(format);
          triggerBlobDownload(blob, `invigilators_sample_template.${format}`);
        }}
        onImportSuccess={() => loadData(false)}
        credentialConfig={{
          idField: "faculty_id",
          idLabel: "Faculty ID",
          csvFilenamePrefix: "gkce_invigilator_credentials",
          xlsxFilenamePrefix: "gkce_invigilator_credentials",
          onDownloadXlsx: (creds) =>
            api.invigilators.downloadCredentialsXlsx(
              creds.map((c) => ({
                faculty_id: c.faculty_id || "",
                email: c.email,
                temp_password: c.temp_password,
              }))
            ),
        }}
      />

    </div>
  );
}