"use client";

import React, { useState, useEffect, useMemo, useRef, useCallback } from "react";
import dynamic from "next/dynamic";
import {
  Search,
  Plus,
  UploadCloud,
  CheckCircle2,
  Trash2,
  Pencil,
  X,
  ChevronLeft,
  ChevronRight,
  AlertCircle,
  Loader2,
  KeyRound,
  FileSpreadsheet,
} from "lucide-react";
import { api, ApiStudent, ApiDepartment, isAbortError } from "@/lib/api";
import {
  ImportAttributeSpec,
  triggerBlobDownload,
  validateNoFormulaPrefix,
  validateOptionalEmail,
  validateOptionalPassword,
  validateOptionalSemester,
} from "@/components/import/BulkImportModal";

const BulkImportModal = dynamic(
  () => import("@/components/import/BulkImportModal").then((mod) => mod.BulkImportModal),
  { ssr: false }
);
import { useToast } from "@/components/ui/ToastProvider";

const STUDENT_IMPORT_ATTRIBUTES: ImportAttributeSpec[] = [
  {
    key: "roll_number",
    label: "Roll Number",
    required: true,
    uniqueInFile: true,
    aliases: [
      "roll_number",
      "roll_no",
      "rollno",
      "roll",
      "rollnumber",
      "reg_no",
      "regno",
      "regd_no",
      "registration_no",
      "registration_number",
      "registrationnumber",
      "htno",
      "ht_no",
      "hall_ticket",
      "hallticket",
      "hall_ticket_no",
      "hall_ticket_number",
    ],
    validateCell: (v) => validateNoFormulaPrefix(v, "Roll Number"),
  },
  {
    key: "name",
    label: "Student Name",
    required: true,
    aliases: [
      "name",
      "student_name",
      "studentname",
      "full_name",
      "fullname",
      "candidate_name",
      "candidatename",
    ],
  },
  {
    key: "department",
    label: "Department / Branch",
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
    key: "semester",
    label: "Semester",
    required: false,
    hint: "Defaults to 5 (accepted: 1-8).",
    aliases: ["semester", "sem"],
    validateCell: validateOptionalSemester,
  },
  {
    key: "section",
    label: "Section",
    required: false,
    hint: 'Defaults to "A".',
    aliases: ["section", "sec"],
  },
  {
    key: "email",
    label: "Email Address",
    required: false,
    uniqueInFile: true,
    hint: "Auto-generated as <roll_number>@gkce.edu.in if omitted.",
    aliases: ["email", "email_id", "emailid", "email_address", "student_email", "mail"],
    validateCell: validateOptionalEmail,
  },
  {
    key: "academic_year",
    label: "Academic Year",
    required: false,
    hint: 'Defaults to "2026-2027".',
    aliases: ["academic_year", "academicyear", "acad_year", "ay", "batch", "year"],
  },
  {
    key: "phone",
    label: "Phone",
    required: false,
    hint: "Optional contact number.",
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

const STUDENT_JSON_WRAPPER_KEYS = ["students", "candidates", "records", "data", "items", "results"];

const DEPT_STYLES: Record<string, { color: string; bgColor: string }> = {
  CSE: { color: "text-blue-700", bgColor: "bg-blue-50" },
  ECE: { color: "text-emerald-700", bgColor: "bg-emerald-50" },
  EEE: { color: "text-amber-700", bgColor: "bg-amber-50" },
  MECH: { color: "text-rose-700", bgColor: "bg-rose-50" },
  CIVIL: { color: "text-violet-700", bgColor: "bg-violet-50" },
  "AI-DS": { color: "text-emerald-700", bgColor: "bg-emerald-50" },
  "AI-ML": { color: "text-blue-700", bgColor: "bg-blue-50" },
  MBA: { color: "text-amber-700", bgColor: "bg-slate-100" },
};

export default function RootStudentsPage() {
  const { toast } = useToast();
  const [students, setStudents] = useState<ApiStudent[]>([]);
  const [departments, setDepartments] = useState<ApiDepartment[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [selectedBranch, setSelectedBranch] = useState<string>("ALL");
  const [selectedYear, setSelectedYear] = useState<string>("ALL");
  const [selectedSection, setSelectedSection] = useState<string>("ALL");
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);
  const [isExportingXlsx, setIsExportingXlsx] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formError, setFormError] = useState("");
  const [currentPage, setCurrentPage] = useState(1);
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const [editingStudent, setEditingStudent] = useState<ApiStudent | null>(null);
  const [deleteConfirmStudent, setDeleteConfirmStudent] = useState<ApiStudent | null>(null);
  const [generatedCredential, setGeneratedCredential] = useState<{
    rollNumber: string;
    email: string;
    tempPassword: string;
  } | null>(null);
  const itemsPerPage = 12;

  // Form state for Add / Edit Student
  const [formData, setFormData] = useState({
    name: "",
    rollNumber: "",
    email: "",
    phone: "",
    departmentCode: "CSE",
    semester: 5,
    section: "A",
    academicYear: "2026-2027",
    password: "",
  });

  const loadAbortRef = useRef<AbortController | null>(null);

  const loadData = useCallback(async (showSpinner = true) => {
    loadAbortRef.current?.abort();
    const controller = new AbortController();
    loadAbortRef.current = controller;

    if (showSpinner) setLoading(true);
    const initialBatchSize = 200;
    try {
      const [firstBatch, deptList] = await Promise.all([
        api.students.list({ skip: 0, limit: initialBatchSize }, controller.signal),
        api.departments.list().catch(() => [] as ApiDepartment[]),
      ]);
      if (controller.signal.aborted) return;

      setStudents(firstBatch);
      setDepartments(deptList);
      setLoading(false);

      // Background-load remaining records without blocking initial table render
      if (firstBatch.length === initialBatchSize) {
        const bgBatchSize = 500;
        let skip = initialBatchSize;
        while (!controller.signal.aborted) {
          const nextBatch = await api.students.list(
            { skip, limit: bgBatchSize },
            controller.signal
          );
          if (controller.signal.aborted || nextBatch.length === 0) break;
          setStudents((prev) => [...prev, ...nextBatch]);
          if (nextBatch.length < bgBatchSize) break;
          skip += bgBatchSize;
        }
      }
    } catch (err) {
      if (!controller.signal.aborted && !isAbortError(err)) {
        console.error("Failed to fetch students:", err);
      }
      if (!controller.signal.aborted) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void Promise.resolve().then(() => loadData(false));
    return () => {
      loadAbortRef.current?.abort();
    };
  }, [loadData]);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(search);
    }, 250);
    return () => clearTimeout(timer);
  }, [search]);

  const branchOptions = useMemo(() => {
    if (departments.length > 0) {
      return ["ALL", ...departments.map((d) => d.code)];
    }
    const fromStudents = Array.from(
      new Set(students.map((s) => s.department_code).filter(Boolean) as string[])
    );
    return ["ALL", ...(fromStudents.length > 0 ? fromStudents : ["CSE", "ECE", "EEE", "MECH", "CIVIL"])];
  }, [departments, students]);

  const sectionOptions = useMemo(() => {
    const relevant = students.filter(
      (s) => selectedBranch === "ALL" || (s.department_code || "") === selectedBranch
    );
    const secs = Array.from(
      new Set(relevant.map((s) => (s.section || "A").trim().toUpperCase()).filter(Boolean))
    ).sort();
    return ["ALL", ...(secs.length > 0 ? secs : ["A", "B"])];
  }, [students, selectedBranch]);

  const filteredStudents = useMemo(() => {
    const sLower = debouncedSearch.toLowerCase().trim();
    return students.filter((s) => {
      const sName = s.name || "";
      const sRoll = s.roll_number || "";
      const sEmail = s.email || "";
      const sDept = s.department_code || "";
      const sYear = String(Math.ceil((s.semester || 1) / 2));
      const sSec = (s.section || "A").trim().toUpperCase();

      const matchesSearch =
        !sLower ||
        sName.toLowerCase().includes(sLower) ||
        sRoll.toLowerCase().includes(sLower) ||
        sEmail.toLowerCase().includes(sLower);
      const matchesBranch = selectedBranch === "ALL" || sDept === selectedBranch;
      const matchesYear = selectedYear === "ALL" || sYear === selectedYear;
      const matchesSection = selectedSection === "ALL" || sSec === selectedSection;
      return matchesSearch && matchesBranch && matchesYear && matchesSection;
    });
  }, [students, debouncedSearch, selectedBranch, selectedYear, selectedSection]);

  const totalPages = Math.ceil(filteredStudents.length / itemsPerPage) || 1;
  const paginatedStudents = useMemo(() => {
    return filteredStudents.slice(
      (currentPage - 1) * itemsPerPage,
      currentPage * itemsPerPage
    );
  }, [filteredStudents, currentPage, itemsPerPage]);

  const openEditStudentModal = (student: ApiStudent) => {
    setFormError("");
    setEditingStudent(student);
    setFormData({
      name: student.name || "",
      rollNumber: student.roll_number || "",
      email: student.email || "",
      phone: student.phone || "",
      departmentCode: student.department_code || "CSE",
      semester: student.semester || 5,
      section: student.section || "A",
      academicYear: student.academic_year || "2026-2027",
      password: "",
    });
    setIsAddModalOpen(true);
  };

  const handleSaveStudent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.name || !formData.rollNumber) return;

    setIsSubmitting(true);
    setFormError("");

    try {
      const targetDept = departments.find((d) => d.code === formData.departmentCode);
      const deptId = targetDept ? targetDept.id : 1;

      if (editingStudent) {
        await api.students.update(editingStudent.id, {
          name: formData.name.trim(),
          roll_number: formData.rollNumber.trim().toUpperCase(),
          email: formData.email.trim() || `${formData.rollNumber.trim().toLowerCase()}@gkce.edu.in`,
          phone: formData.phone.trim(),
          department_id: deptId,
          semester: Number(formData.semester),
          section: formData.section,
          academic_year: formData.academicYear,
        });
        toast({
          title: "Student Updated",
          description: `Updated ${formData.name.trim()} (${formData.rollNumber.trim().toUpperCase()}).`,
          variant: "success",
        });
      } else {
        const created = await api.students.create({
          name: formData.name.trim(),
          roll_number: formData.rollNumber.trim().toUpperCase(),
          email: formData.email.trim() || `${formData.rollNumber.trim().toLowerCase()}@gkce.edu.in`,
          phone: formData.phone.trim(),
          department_id: deptId,
          semester: Number(formData.semester),
          section: formData.section,
          academic_year: formData.academicYear,
          ...(formData.password.trim() ? { password: formData.password } : {}),
        });

        if (created.temp_password) {
          setGeneratedCredential({
            rollNumber: created.roll_number,
            email: created.email,
            tempPassword: created.temp_password,
          });
        }
      }

      setIsAddModalOpen(false);
      setEditingStudent(null);
      setFormData({
        name: "",
        rollNumber: "",
        email: "",
        phone: "",
        departmentCode: "CSE",
        semester: 5,
        section: "A",
        academicYear: "2026-2027",
        password: "",
      });
      await loadData();
    } catch (err: unknown) {
      setFormError(err instanceof Error ? err.message : "Failed to save student record.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleExportStudentsXlsx = async () => {
    if (isExportingXlsx) return;
    setIsExportingXlsx(true);
    try {
      const blob = await api.students.exportXlsx();
      triggerBlobDownload(blob, `gkce_students_${new Date().toISOString().slice(0, 10)}.xlsx`);
    } catch (err: unknown) {
      toast({
        variant: "error",
        title: "Export Failed",
        description: err instanceof Error ? err.message : "Could not export students to Excel.",
      });
    } finally {
      setIsExportingXlsx(false);
    }
  };

  const handleDeleteStudent = async (student: ApiStudent) => {
    setDeleteConfirmStudent(student);
  };

  const executeDeleteStudent = async (student: ApiStudent) => {
    setDeleteConfirmStudent(null);
    setDeletingId(student.id);
    try {
      await api.students.delete(student.id);
      await loadData();
    } catch (err: unknown) {
      window.dispatchEvent(new CustomEvent('gkce-notification-received', { detail: { title: 'Notice', body: `Delete failed: ${err instanceof Error ? err.message : "Unknown error"}` } }));
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-black tracking-tight text-slate-900">
              Student Directory
            </h1>
            <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-slate-100 text-amber-700 border border-slate-300 whitespace-nowrap shrink-0">
              {students.length} Database Records
            </span>
          </div>
          <p className="text-xs text-slate-600 mt-1">
            Real student database records, batch enrollment import, and credential management.
          </p>
        </div>

        <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center md:justify-end gap-2.5 w-full md:w-auto shrink-0">
          <button
            type="button"
            onClick={() => void handleExportStudentsXlsx()}
            disabled={isExportingXlsx || students.length === 0}
            className="apple-btn-secondary inline-flex items-center justify-center gap-2 min-h-[42px] px-4 py-2 rounded-2xl text-xs font-semibold whitespace-nowrap shrink-0 touch-target w-full sm:w-auto disabled:opacity-50"
          >
            {isExportingXlsx ? (
              <Loader2 className="h-4 w-4 animate-spin text-emerald-700 shrink-0" />
            ) : (
              <FileSpreadsheet className="h-4 w-4 text-emerald-700 shrink-0" />
            )}
            <span>{isExportingXlsx ? "Exporting..." : "Export Excel"}</span>
          </button>
          <button
            type="button"
            onClick={() => setIsImportModalOpen(true)}
            className="apple-btn-secondary inline-flex items-center justify-center gap-2 min-h-[42px] px-4 py-2 rounded-2xl text-xs font-semibold whitespace-nowrap shrink-0 touch-target w-full sm:w-auto"
          >
            <UploadCloud className="h-4 w-4 text-amber-700 shrink-0" />
            <span>Import Candidates</span>
            <span className="text-[10px] font-mono px-1.5 py-0.5 leading-none rounded bg-white text-amber-700 border border-slate-300 whitespace-nowrap shrink-0">
              JSON · Excel · CSV
            </span>
          </button>
          <button
            onClick={() => {
              setEditingStudent(null);
              setFormData({
                name: "",
                rollNumber: "",
                email: "",
                phone: "",
                departmentCode: "CSE",
                semester: 5,
                section: "A",
                academicYear: "2026-2027",
                password: "",
              });
              setFormError("");
              setIsAddModalOpen(true);
            }}
            className="apple-btn-primary inline-flex items-center justify-center gap-2 min-h-[42px] px-4.5 py-2 rounded-2xl text-xs font-semibold whitespace-nowrap shrink-0 touch-target w-full sm:w-auto"
          >
            <Plus className="h-4 w-4 shrink-0" />
            <span>Add Student</span>
          </button>
        </div>
      </div>

      {/* One-time generated credential notice */}
      {generatedCredential && (
        <div className="p-4 rounded-2xl bg-slate-100 border border-slate-300 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
          <div className="space-y-1 min-w-0">
            <p className="font-bold text-amber-700 flex items-center gap-1.5">
              <KeyRound className="h-4 w-4 shrink-0" />
              <span>One-Time Student Temporary Password Generated (Shown Once)</span>
            </p>
            <p className="text-slate-600 break-words">
              Roll No: <strong className="font-mono text-slate-900">{generatedCredential.rollNumber}</strong> · Email:{" "}
              <span className="font-mono text-slate-900">{generatedCredential.email}</span> · Password:{" "}
              <code className="font-mono text-amber-700 bg-slate-50 px-2 py-0.5 rounded border border-slate-200">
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

      {/* Filter and Search Bar with Apple Glass and Segmented Controls */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3.5 apple-glass-card p-3.5 sm:p-4 rounded-3xl">
        <div className="relative w-full sm:w-80 shrink-0">
          <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-500 pointer-events-none" />
          <input
            type="text"
            placeholder="Search by Roll No, Name or Email..."
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setCurrentPage(1);
            }}
            className="w-full h-9 pl-10 pr-4 text-xs bg-white backdrop-blur-md rounded-2xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-[#D4B483]/20 focus:border-[#D4B483] font-medium transition"
          />
        </div>

        <div className="flex flex-wrap items-center gap-3 w-full sm:w-auto min-w-0">
          <div className="flex items-center gap-2 min-w-0 overflow-x-auto no-scrollbar pb-1 sm:pb-0">
            <span className="text-xs text-slate-500 font-semibold tracking-tight whitespace-nowrap shrink-0">Branch:</span>
            <div className="apple-segmented-group p-1 rounded-xl inline-flex items-center gap-0.5 shrink-0">
              {branchOptions.map((branch) => (
                <button
                  key={branch}
                  onClick={() => {
                    setSelectedBranch(branch);
                    setSelectedSection("ALL");
                    setCurrentPage(1);
                  }}
                  className={`px-3 py-1.5 text-xs rounded-lg font-semibold transition-all whitespace-nowrap shrink-0 ${
                    selectedBranch === branch
                      ? "apple-segmented-item-active"
                      : "apple-segmented-item-inactive"
                  }`}
                >
                  {branch}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-2 min-w-0 overflow-x-auto no-scrollbar pb-1 sm:pb-0">
            <span className="text-xs text-slate-500 font-semibold tracking-tight whitespace-nowrap shrink-0">Year:</span>
            <div className="apple-segmented-group p-1 rounded-xl inline-flex items-center gap-0.5 shrink-0">
              {["ALL", "1", "2", "3", "4"].map((yr) => (
                <button
                  key={yr}
                  onClick={() => {
                    setSelectedYear(yr);
                    setCurrentPage(1);
                  }}
                  className={`px-2.5 py-1.5 text-xs rounded-lg font-semibold transition-all whitespace-nowrap shrink-0 ${
                    selectedYear === yr
                      ? "apple-segmented-item-active"
                      : "apple-segmented-item-inactive"
                  }`}
                >
                  {yr === "ALL" ? "ALL" : `Y${yr}`}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-2 min-w-0 overflow-x-auto no-scrollbar pb-1 sm:pb-0">
            <span className="text-xs text-slate-500 font-semibold tracking-tight whitespace-nowrap shrink-0">Sec:</span>
            <div className="apple-segmented-group p-1 rounded-xl inline-flex items-center gap-0.5 shrink-0">
              {sectionOptions.map((sec) => (
                <button
                  key={sec}
                  onClick={() => {
                    setSelectedSection(sec);
                    setCurrentPage(1);
                  }}
                  className={`px-2.5 py-1.5 text-xs rounded-lg font-semibold transition-all whitespace-nowrap shrink-0 ${
                    selectedSection === sec
                      ? "apple-segmented-item-active"
                      : "apple-segmented-item-inactive"
                  }`}
                >
                  {sec}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Students Data Table */}
      <div className="overflow-hidden rounded-3xl border border-slate-200 apple-glass-card shadow-sm">
        <div className="overflow-x-auto max-h-[68vh] overflow-y-auto">
          <table className="w-full md:min-w-[680px] text-left border-collapse text-xs">
            <thead className="sticky top-0 z-10 bg-white/95 backdrop-blur-md">
              <tr className="border-b border-slate-200 font-bold text-slate-600">
                <th className="py-3 px-3 sm:px-4 whitespace-nowrap">Roll Number</th>
                <th className="py-3 px-3 sm:px-4 whitespace-nowrap">Student Name</th>
                <th className="py-3 px-3 sm:px-4 whitespace-nowrap">Dept</th>
                <th className="hidden sm:table-cell py-3 px-3 whitespace-nowrap">Sec</th>
                <th className="hidden md:table-cell py-3 px-4 whitespace-nowrap">Semester</th>
                <th className="hidden md:table-cell py-3 px-4 whitespace-nowrap">Batch</th>
                <th className="hidden lg:table-cell py-3 px-4 whitespace-nowrap">Status</th>
                <th className="py-3 px-3 sm:px-4 text-right whitespace-nowrap">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#2E333D] text-slate-600">
              {loading ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-slate-500">
                    Loading GKCE database records...
                  </td>
                </tr>
              ) : paginatedStudents.length > 0 ? (
                paginatedStudents.map((student) => {
                  const dept = student.department_code || "N/A";
                  const style = DEPT_STYLES[dept] || { color: "text-slate-900", bgColor: "bg-slate-100" };
                  return (
                    <tr
                      key={student.id}
                      className="hover:bg-white transition-colors cv-auto"
                    >
                      <td className="py-3 px-3 sm:px-4 font-mono font-bold text-slate-900 whitespace-nowrap">
                        {student.roll_number}
                      </td>
                      <td className="py-3 px-3 sm:px-4 max-w-[160px] sm:max-w-[240px]">
                        <div className="font-semibold text-slate-900 truncate">
                          {student.name}
                        </div>
                        <div className="text-[11px] text-slate-500 truncate">
                          {student.email}{student.phone ? ` • ${student.phone}` : ""}
                        </div>
                        <div className="md:hidden text-[10px] text-slate-600 mt-0.5">
                          Sec {student.section || "A"} • Sem {student.semester} • {student.academic_year}
                        </div>
                      </td>
                      <td className="py-3 px-3 sm:px-4 whitespace-nowrap">
                        <span
                          className={`inline-block px-2 py-0.5 rounded text-[11px] font-bold whitespace-nowrap ${style.bgColor} ${style.color}`}
                        >
                          {dept}
                        </span>
                      </td>
                      <td className="hidden sm:table-cell py-3 px-3 font-semibold text-slate-700 whitespace-nowrap">
                        {student.section || "A"}
                      </td>
                      <td className="hidden md:table-cell py-3 px-4 font-medium whitespace-nowrap">Sem {student.semester}</td>
                      <td className="hidden md:table-cell py-3 px-4 text-slate-500 whitespace-nowrap">{student.academic_year}</td>
                      <td className="hidden lg:table-cell py-3 px-4 whitespace-nowrap">
                        <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700 whitespace-nowrap">
                          <CheckCircle2 className="h-3 w-3 shrink-0" />
                          <span>ACTIVE</span>
                        </span>
                      </td>
                      <td className="py-3 px-3 sm:px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openEditStudentModal(student)}
                            title="Edit student"
                            aria-label={`Edit ${student.name}`}
                            className="inline-flex items-center justify-center h-7 w-7 rounded-lg border border-slate-200 bg-white text-slate-600 hover:text-amber-700 hover:border-amber-300 transition"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          <button
                            onClick={() => handleDeleteStudent(student)}
                            disabled={deletingId === student.id}
                            title="Delete student"
                            aria-label={`Delete ${student.name}`}
                            className="inline-flex items-center justify-center h-7 w-7 rounded-lg border border-rose-200 bg-rose-50 text-rose-700 hover:bg-[#3D2228] hover:text-rose-600 transition disabled:opacity-40"
                          >
                            {deletingId === student.id ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Trash2 className="h-3.5 w-3.5" />
                            )}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              ) : (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-slate-500">
                    No matching students found in the database.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination Controls */}
        <div className="p-3 border-t border-slate-200 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-600">
          <div className="whitespace-nowrap">
            Showing <span className="font-bold tabular-nums">{paginatedStudents.length}</span> of{" "}
            <span className="font-bold tabular-nums">{filteredStudents.length}</span> students
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
              disabled={currentPage === 1}
              aria-label="Previous page"
              className="inline-flex items-center justify-center h-8 w-8 rounded-lg border border-slate-200 disabled:opacity-40 hover:bg-white transition"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <span className="font-mono font-bold text-slate-600 px-1.5 whitespace-nowrap tabular-nums">
              {currentPage} / {totalPages}
            </span>
            <button
              onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
              disabled={currentPage === totalPages}
              aria-label="Next page"
              className="inline-flex items-center justify-center h-8 w-8 rounded-lg border border-slate-200 disabled:opacity-40 hover:bg-white transition"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>

      {/* Add Student Modal */}
      {isAddModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-md p-4 animate-in fade-in duration-200">
          <div className="apple-glass-card rounded-3xl max-w-md w-full shadow-2xl max-h-[90vh] flex flex-col overflow-hidden border border-slate-200">
            <div className="px-6 py-4 sm:px-7 border-b border-slate-200 flex items-start justify-between gap-3 shrink-0">
              <h3 className="text-base font-bold text-slate-900 tracking-tight">
                {editingStudent ? "Edit Student Record" : "Register New Student"}
              </h3>
              <button
                type="button"
                onClick={() => {
                  setIsAddModalOpen(false);
                  setEditingStudent(null);
                }}
                aria-label="Close modal"
                className="p-1 rounded-xl text-slate-500 hover:text-slate-600 hover:bg-slate-100 transition shrink-0"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleSaveStudent} className="flex-1 flex flex-col min-h-0 text-xs">
              <div className="flex-1 overflow-y-auto px-6 py-4 sm:px-7 space-y-3.5">
                {formError && (
                  <div className="p-2.5 rounded-xl bg-rose-50 text-rose-700 text-xs flex items-center gap-2">
                    <AlertCircle className="h-4 w-4 shrink-0" />
                    <span>{formError}</span>
                  </div>
                )}

                <div>
                  <label className="block font-semibold text-slate-600 mb-1.5">
                    Full Name
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Ch. Tharun Kumar"
                    value={formData.name}
                    onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                    className="w-full h-10 px-3 rounded-xl border border-slate-200 bg-white focus:ring-2 text-slate-900 placeholder-[#6B7280] focus:ring-[#D4B483]/20 focus:border-[#D4B483] focus:outline-none"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-semibold text-slate-600 mb-1.5">
                      Roll Number
                    </label>
                    <input
                      type="text"
                      required
                      placeholder="e.g. 23CS099"
                      value={formData.rollNumber}
                      onChange={(e) =>
                        setFormData({ ...formData, rollNumber: e.target.value })
                      }
                      className="w-full h-10 px-3 rounded-xl border border-slate-200 bg-white uppercase focus:ring-2 text-slate-900 placeholder-[#6B7280] focus:ring-[#D4B483]/20 focus:border-[#D4B483] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-600 mb-1.5">
                      Branch / Dept
                    </label>
                    <select
                      value={formData.departmentCode}
                      onChange={(e) =>
                        setFormData({
                          ...formData,
                          departmentCode: e.target.value,
                        })
                      }
                      className="w-full h-10 px-3 rounded-xl border border-slate-200 bg-white focus:ring-2 text-slate-900 focus:ring-[#D4B483]/20 focus:border-[#D4B483] focus:outline-none"
                    >
                      {branchOptions
                        .filter((b) => b !== "ALL")
                        .map((code) => (
                          <option key={code} value={code}>
                            {code}
                          </option>
                        ))}
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block font-semibold text-slate-600 mb-1.5">
                      Section
                    </label>
                    <select
                      value={formData.section}
                      onChange={(e) =>
                        setFormData({ ...formData, section: e.target.value })
                      }
                      className="w-full h-10 px-3 rounded-xl border border-slate-200 bg-white focus:ring-2 text-slate-900 focus:ring-[#D4B483]/20 focus:border-[#D4B483] focus:outline-none"
                    >
                      {["A", "B", "C", "D"].map((sec) => (
                        <option key={sec} value={sec}>
                          Sec {sec}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-600 mb-1.5">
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
                      className="w-full h-10 px-3 rounded-xl border border-slate-200 bg-white focus:ring-2 text-slate-900 placeholder-[#6B7280] focus:ring-[#D4B483]/20 focus:border-[#D4B483] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-600 mb-1.5">
                      Academic Year
                    </label>
                    <input
                      type="text"
                      value={formData.academicYear}
                      onChange={(e) =>
                        setFormData({ ...formData, academicYear: e.target.value })
                      }
                      className="w-full h-10 px-3 rounded-xl border border-slate-200 bg-white focus:ring-2 text-slate-900 placeholder-[#6B7280] focus:ring-[#D4B483]/20 focus:border-[#D4B483] focus:outline-none"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-semibold text-slate-600 mb-1.5">
                      Email Address
                    </label>
                    <input
                      type="email"
                      placeholder="e.g. 23cs099@gkce.edu.in"
                      value={formData.email}
                      onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                      className="w-full h-10 px-3 rounded-xl border border-slate-200 bg-white focus:ring-2 text-slate-900 placeholder-[#6B7280] focus:ring-[#D4B483]/20 focus:border-[#D4B483] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-600 mb-1.5">
                      Phone Number
                    </label>
                    <input
                      type="text"
                      placeholder="e.g. +91 9876543210"
                      value={formData.phone}
                      onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
                      className="w-full h-10 px-3 rounded-xl border border-slate-200 bg-white focus:ring-2 text-slate-900 placeholder-[#6B7280] focus:ring-[#D4B483]/20 focus:border-[#D4B483] focus:outline-none"
                    />
                  </div>
                </div>

                {!editingStudent && (
                  <div>
                    <label className="block font-semibold text-slate-600 mb-1.5">
                      Temporary Password (Optional)
                    </label>
                    <input
                      type="password"
                      autoComplete="new-password"
                      placeholder="Leave blank to auto-generate a secure temporary password"
                      value={formData.password}
                      onChange={(e) => setFormData({ ...formData, password: e.target.value })}
                      className="w-full h-10 px-3 rounded-xl border border-slate-200 bg-white focus:ring-2 text-slate-900 placeholder-[#6B7280] focus:ring-[#D4B483]/20 focus:border-[#D4B483] focus:outline-none"
                    />
                  </div>
                )}
              </div>

              <div className="px-6 py-4 sm:px-7 border-t border-slate-200 flex items-center justify-end gap-2.5 shrink-0 bg-white/60">
                <button
                  type="button"
                  onClick={() => {
                    setIsAddModalOpen(false);
                    setEditingStudent(null);
                  }}
                  className="apple-btn-secondary px-4 py-2 text-xs font-semibold whitespace-nowrap"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="apple-btn-primary px-5 py-2 text-xs font-semibold shadow-xs disabled:opacity-50 whitespace-nowrap"
                >
                  {isSubmitting
                    ? editingStudent
                      ? "Saving..."
                      : "Creating..."
                    : editingStudent
                    ? "Save Changes"
                    : "Add to Database"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Multi-Format Import Modal (CSV, JSON, Excel) */}
      <BulkImportModal
        isOpen={isImportModalOpen}
        onClose={() => setIsImportModalOpen(false)}
        title="Bulk Import Candidates"
        entityLabel="candidates"
        columnsText="roll_number, name, department, semester, section, email, academic_year, password"
        requiredHint="Required: roll_number (or roll_no) and name (or full_name). Email auto-generates if omitted; optional password (>= 8 chars) is securely auto-generated if blank."
        attributes={STUDENT_IMPORT_ATTRIBUTES}
        jsonWrapperKeys={STUDENT_JSON_WRAPPER_KEYS}
        onPreflight={(file) => api.students.validateImportFile(file)}
        onUpload={async (file) => {
          const res = await api.students.importFile(file);
          if (res.imported_count > 0) setCurrentPage(1);
          return res;
        }}
        onDownloadTemplate={async (format) => {
          const blob = await api.students.downloadImportTemplate(format);
          triggerBlobDownload(blob, `candidates_sample_template.${format}`);
        }}
        onImportSuccess={loadData}
        credentialConfig={{
          idField: "roll_number",
          idLabel: "Roll Number",
          csvFilenamePrefix: "gkce_student_credentials",
          xlsxFilenamePrefix: "gkce_student_credentials",
          onDownloadXlsx: (creds) =>
            api.students.downloadCredentialsXlsx(
              creds.map((c) => ({
                roll_number: c.roll_number || "",
                email: c.email,
                temp_password: c.temp_password,
              }))
            ),
        }}
      />
    
      {/* Delete Confirmation Modal */}
      {deleteConfirmStudent && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-xs animate-fade-in">
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl p-6 shadow-2xl space-y-4 animate-scale-in">
            <div className="flex items-start gap-3 text-rose-700">
              <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 shrink-0">
                <Trash2 className="h-5 w-5 text-rose-700" />
              </div>
              <div className="min-w-0">
                <h3 className="font-bold text-sm text-slate-900">Confirm Student Removal</h3>
                <p className="text-xs text-slate-600">This action cannot be undone.</p>
              </div>
            </div>

            <p className="text-xs text-slate-600">
              Are you sure you want to permanently delete candidate{" "}
              <strong className="text-slate-900">{deleteConfirmStudent.name}</strong>{" "}
              (<span className="font-mono text-amber-700">{deleteConfirmStudent.roll_number}</span>)?
            </p>

            <div className="p-3 rounded-xl bg-rose-50/70 border border-rose-200 text-rose-700 text-[11px] space-y-1">
              <p className="font-semibold">This action will immediately remove:</p>
              <ul className="list-disc list-inside space-y-0.5 text-rose-700">
                <li>Academic profile and portal login credentials</li>
                <li>All examination hall seating assignments</li>
                <li>Live attendance records and desk slip access</li>
              </ul>
            </div>

            <div className="pt-2 flex items-center justify-end gap-2 text-xs">
              <button
                type="button"
                onClick={() => setDeleteConfirmStudent(null)}
                disabled={deletingId === deleteConfirmStudent.id}
                className="apple-btn-secondary h-9 px-4 font-medium whitespace-nowrap"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => executeDeleteStudent(deleteConfirmStudent)}
                disabled={deletingId === deleteConfirmStudent.id}
                className="h-9 px-4 rounded-xl bg-rose-50 text-rose-700 border border-rose-200 hover:bg-[#3D2228] hover:text-rose-600 font-semibold shadow-xs inline-flex items-center gap-1.5 disabled:opacity-50 transition whitespace-nowrap"
              >
                {deletingId === deleteConfirmStudent.id ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
                    <span>Deleting...</span>
                  </>
                ) : (
                  <>
                    <Trash2 className="h-3.5 w-3.5 shrink-0" />
                    <span>Confirm Delete</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}