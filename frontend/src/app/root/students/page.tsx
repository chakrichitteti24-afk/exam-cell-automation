"use client";

import React, { useState, useEffect, useRef, useMemo } from "react";
import {
  Search,
  Plus,
  UploadCloud,
  Download,
  CheckCircle2,
  Trash2,
  X,
  ChevronLeft,
  ChevronRight,
  AlertCircle,
  Loader2,
  KeyRound,
} from "lucide-react";
import { api, ApiStudent, ApiDepartment, ImportedCredential } from "@/lib/api";

const DEPT_STYLES: Record<string, { color: string; bgColor: string }> = {
  CSE: { color: "text-[#93C5FD]", bgColor: "bg-[#1E293B]" },
  ECE: { color: "text-[#86EFAC]", bgColor: "bg-[#1C2D27]" },
  EEE: { color: "text-[#FCD34D]", bgColor: "bg-[#2E261B]" },
  MECH: { color: "text-[#FDA4AF]", bgColor: "bg-[#2F1F21]" },
  CIVIL: { color: "text-[#D8B4FE]", bgColor: "bg-[#262130]" },
  "AI-DS": { color: "text-[#86EFAC]", bgColor: "bg-[#1C2D27]" },
  "AI-ML": { color: "text-[#93C5FD]", bgColor: "bg-[#1E293B]" },
  MBA: { color: "text-[#D4B483]", bgColor: "bg-[#232730]" },
};

export default function RootStudentsPage() {
  const [students, setStudents] = useState<ApiStudent[]>([]);
  const [departments, setDepartments] = useState<ApiDepartment[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [selectedBranch, setSelectedBranch] = useState<string>("ALL");
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);
  const [importStatus, setImportStatus] = useState<string>("");
  const [importLoading, setImportLoading] = useState(false);
  const [importErrors, setImportErrors] = useState<string[]>([]);
  const [importCredentials, setImportCredentials] = useState<ImportedCredential[]>([]);
  const [importResult, setImportResult] = useState<{ imported: number; skipped: number; total: number } | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formError, setFormError] = useState("");
  const [currentPage, setCurrentPage] = useState(1);
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const [deleteConfirmStudent, setDeleteConfirmStudent] = useState<ApiStudent | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const itemsPerPage = 12;

  // Form state for Add Student
  const [formData, setFormData] = useState({
    name: "",
    rollNumber: "",
    email: "",
    departmentCode: "CSE",
    semester: 5,
    section: "A",
    academicYear: "2026-2027",
  });

  const fetchAllStudents = async () => {
    const all: ApiStudent[] = [];
    let skip = 0;
    const batchSize = 500;
    while (true) {
      const batch = await api.students.list({ skip, limit: batchSize });
      all.push(...batch);
      if (batch.length < batchSize) break;
      skip += batchSize;
    }
    return all;
  };

  const loadData = async () => {
    setLoading(true);
    try {
      const [stList, deptList] = await Promise.all([
        fetchAllStudents(),
        api.departments.list().catch(() => []),
      ]);
      setStudents(stList);
      setDepartments(deptList);
    } catch (err) {
      console.error("Failed to fetch students:", err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    let ignore = false;
    async function init() {
      try {
        const [stList, deptList] = await Promise.all([
          fetchAllStudents(),
          api.departments.list().catch(() => []),
        ]);
        if (!ignore) {
          setStudents(stList);
          setDepartments(deptList);
          setLoading(false);
        }
      } catch (err) {
        console.error("Failed to fetch students:", err);
        if (!ignore) setLoading(false);
      }
    }
    init();
    return () => {
      ignore = true;
    };
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(search);
    }, 250);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    setCurrentPage(1);
  }, [debouncedSearch, selectedBranch]);

  const branchOptions = useMemo(() => {
    if (departments.length > 0) {
      return ["ALL", ...departments.map((d) => d.code)];
    }
    const fromStudents = Array.from(
      new Set(students.map((s) => s.department_code).filter(Boolean) as string[])
    );
    return ["ALL", ...(fromStudents.length > 0 ? fromStudents : ["CSE", "ECE", "EEE", "MECH", "CIVIL"])];
  }, [departments, students]);

  const filteredStudents = useMemo(() => {
    const sLower = debouncedSearch.toLowerCase().trim();
    return students.filter((s) => {
      const sName = s.name || "";
      const sRoll = s.roll_number || "";
      const sEmail = s.email || "";
      const sDept = s.department_code || "";

      const matchesSearch =
        !sLower ||
        sName.toLowerCase().includes(sLower) ||
        sRoll.toLowerCase().includes(sLower) ||
        sEmail.toLowerCase().includes(sLower);
      const matchesBranch = selectedBranch === "ALL" || sDept === selectedBranch;
      return matchesSearch && matchesBranch;
    });
  }, [students, debouncedSearch, selectedBranch]);

  const totalPages = Math.ceil(filteredStudents.length / itemsPerPage) || 1;
  const paginatedStudents = useMemo(() => {
    return filteredStudents.slice(
      (currentPage - 1) * itemsPerPage,
      currentPage * itemsPerPage
    );
  }, [filteredStudents, currentPage, itemsPerPage]);

  const handleAddStudent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.name || !formData.rollNumber) return;

    setIsSubmitting(true);
    setFormError("");

    try {
      const targetDept = departments.find((d) => d.code === formData.departmentCode);
      const deptId = targetDept ? targetDept.id : 1;

      await api.students.create({
        name: formData.name.trim(),
        roll_number: formData.rollNumber.trim().toUpperCase(),
        email: formData.email.trim() || `${formData.rollNumber.trim().toLowerCase()}@gkce.edu.in`,
        department_id: deptId,
        semester: Number(formData.semester),
        section: formData.section,
        academic_year: formData.academicYear,
      });

      setIsAddModalOpen(false);
      setFormData({
        name: "",
        rollNumber: "",
        email: "",
        departmentCode: "CSE",
        semester: 5,
        section: "A",
        academicYear: "2026-2027",
      });
      await loadData();
    } catch (err: unknown) {
      setFormError(err instanceof Error ? err.message : "Failed to create student record.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setImportLoading(true);
    setImportStatus(`Uploading and parsing ${file.name} (JSON, Excel & CSV supported)...`);
    setImportErrors([]);
    setImportCredentials([]);
    setImportResult(null);

    try {
      const res = await api.students.importFile(file);
      setImportResult({ imported: res.imported_count, skipped: res.skipped_count, total: res.total_records });
      setImportErrors(res.errors || []);
      setImportCredentials(res.credentials || []);
      setImportStatus(
        res.imported_count > 0
          ? `✅ Successfully imported ${res.imported_count} of ${res.total_records} candidates.`
          : `⚠️ No new candidates imported. ${res.skipped_count} records skipped or already exist.`
      );
      await loadData();
    } catch (err: unknown) {
      setImportStatus(`❌ Import failed: ${err instanceof Error ? err.message : "Invalid file format"}`);
    } finally {
      setImportLoading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const downloadCredentials = () => {
    if (!importCredentials.length) return;
    const sanitizeCsv = (val: string) => {
      const s = String(val ?? "");
      const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
      return `"${safe.replace(/"/g, '""')}"`;
    };
    const header = "roll_number,email,temp_password\n";
    const rows = importCredentials
      .map((c) => [c.roll_number, c.email, c.temp_password].map(sanitizeCsv).join(","))
      .join("\n");
    const blob = new Blob([header + rows], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `gkce_student_credentials_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const downloadTemplate = (format: "csv" | "json") => {
    if (format === "csv") {
      const csvContent =
        "roll_number,name,department,semester,section,email,academic_year\n" +
        "23GK1A0501,Chaitanya Kumar,CSE,5,A,23gk1a0501@gkce.edu.in,2026-2027\n" +
        "23GK1A0401,Priya Sharma,ECE,5,A,23gk1a0401@gkce.edu.in,2026-2027\n" +
        "23GK1A0201,Rajesh Varma,EEE,5,A,23gk1a0201@gkce.edu.in,2026-2027\n" +
        "23GK1A0301,Anil Reddy,MECH,5,A,23gk1a0301@gkce.edu.in,2026-2027\n" +
        "23GK1A0101,Sneha Latha,CIVIL,5,A,23gk1a0101@gkce.edu.in,2026-2027\n";
      const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "candidates_sample_template.csv";
      a.click();
      URL.revokeObjectURL(url);
    } else {
      const jsonContent = JSON.stringify(
        [
          {
            roll_number: "23GK1A0501",
            name: "Chaitanya Kumar",
            department: "CSE",
            semester: 5,
            section: "A",
            email: "23gk1a0501@gkce.edu.in",
            academic_year: "2026-2027",
          },
          {
            roll_number: "23GK1A0401",
            name: "Priya Sharma",
            department: "ECE",
            semester: 5,
            section: "A",
            email: "23gk1a0401@gkce.edu.in",
            academic_year: "2026-2027",
          },
          {
            roll_number: "23GK1A0201",
            name: "Rajesh Varma",
            department: "EEE",
            semester: 5,
            section: "A",
            email: "23gk1a0201@gkce.edu.in",
            academic_year: "2026-2027",
          },
        ],
        null,
        2
      );
      const blob = new Blob([jsonContent], { type: "application/json;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "candidates_sample_template.json";
      a.click();
      URL.revokeObjectURL(url);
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
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-black tracking-tight text-[#F3F4F6]">
              Student Directory
            </h1>
            <span className="px-2 py-0.5 rounded-full text-xs font-bold bg-[#232730] text-[#D4B483] border border-[#3F4756]">
              {students.length} Database Records
            </span>
          </div>
          <p className="text-xs text-[#9CA3AF] mt-1">
            Real student database records, batch enrollment import, and credential management.
          </p>
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 w-full sm:w-auto">
          <button
            onClick={() => setIsImportModalOpen(true)}
            className="apple-btn-secondary flex items-center justify-center gap-2 px-4 py-2.5 rounded-2xl text-xs font-semibold touch-target w-full sm:w-auto"
          >
            <UploadCloud className="h-4 w-4 text-[#D4B483]" />
            <span>Import Candidates</span>
            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[#111318] text-[#D4B483] border border-[#3F4756]">
              JSON · Excel · CSV
            </span>
          </button>
          <button
            onClick={() => {
              setFormError("");
              setIsAddModalOpen(true);
            }}
            className="apple-btn-primary flex items-center justify-center gap-2 px-4.5 py-2.5 rounded-2xl text-xs font-semibold touch-target w-full sm:w-auto"
          >
            <Plus className="h-4 w-4" />
            <span>Add Student</span>
          </button>
        </div>
      </div>

      {/* Filter and Search Bar with Apple Glass and Segmented Controls */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3.5 apple-glass-card p-3.5 sm:p-4 rounded-3xl">
        <div className="relative w-full sm:w-80">
          <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-[#6B7280]" />
          <input
            type="text"
            placeholder="Search by Roll No, Name or Email..."
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setCurrentPage(1);
            }}
            className="w-full pl-10 pr-4 py-2 text-xs bg-[#1A1D24] backdrop-blur-md rounded-2xl border border-[#2E333D] focus:outline-none focus:ring-2 focus:ring-[#D4B483]/20 focus:border-[#D4B483] font-medium transition"
          />
        </div>

        <div className="flex items-center gap-2 w-full sm:w-auto overflow-x-auto no-scrollbar pb-1 sm:pb-0">
          <span className="text-xs text-[#6B7280] font-semibold tracking-tight whitespace-nowrap">Branch:</span>
          <div className="apple-segmented-group p-1 rounded-xl">
            {branchOptions.map((branch) => (
              <button
                key={branch}
                onClick={() => {
                  setSelectedBranch(branch);
                  setCurrentPage(1);
                }}
                className={`px-3 py-1.5 text-xs rounded-lg font-semibold transition-all whitespace-nowrap ${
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
      </div>

      {/* Students Data Table */}
      <div className="overflow-hidden rounded-3xl border border-[#2E333D] apple-glass-card shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[650px] text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-[#2E333D] bg-[#111318]/70 font-bold text-[#9CA3AF]">
                <th className="py-3 px-4">Roll Number</th>
                <th className="py-3 px-4">Student Name</th>
                <th className="py-3 px-4">Department</th>
                <th className="py-3 px-4">Semester</th>
                <th className="py-3 px-4">Batch</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#2E333D] text-[#9CA3AF]">
              {loading ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-[#6B7280]">
                    Loading GKCE database records...
                  </td>
                </tr>
              ) : paginatedStudents.length > 0 ? (
                paginatedStudents.map((student) => {
                  const dept = student.department_code || "N/A";
                  const style = DEPT_STYLES[dept] || { color: "text-[#F3F4F6]", bgColor: "bg-[#232730]" };
                  return (
                    <tr
                      key={student.id}
                      className="hover:bg-[#111318] transition"
                    >
                      <td className="py-3 px-4 font-mono font-bold text-[#F3F4F6]">
                        {student.roll_number}
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-semibold text-[#F3F4F6]">
                          {student.name}
                        </div>
                        <div className="text-[11px] text-[#6B7280]">{student.email}</div>
                      </td>
                      <td className="py-3 px-4">
                        <span
                          className={`inline-block px-2 py-0.5 rounded text-[11px] font-bold ${style.bgColor} ${style.color}`}
                        >
                          {dept}
                        </span>
                      </td>
                      <td className="py-3 px-4 font-medium">Sem {student.semester}</td>
                      <td className="py-3 px-4 text-[#6B7280]">{student.academic_year}</td>
                      <td className="py-3 px-4">
                        <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#86EFAC]">
                          <CheckCircle2 className="h-3 w-3" />
                          ACTIVE
                        </span>
                      </td>
                      <td className="py-3 px-4 text-right">
                        <button
                          onClick={() => handleDeleteStudent(student)}
                          disabled={deletingId === student.id}
                          title="Delete student"
                          className="inline-flex items-center justify-center h-7 w-7 rounded-lg border border-[#7F1D1D] bg-[#2D1A1E] text-[#FDA4AF] hover:bg-[#3D2228] hover:text-[#F87171] transition disabled:opacity-40"
                        >
                          {deletingId === student.id ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Trash2 className="h-3.5 w-3.5" />
                          )}
                        </button>
                      </td>
                    </tr>
                  );
                })
              ) : (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-[#6B7280]">
                    No matching students found in the database.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination Controls */}
        <div className="p-3 border-t border-[#2E333D] flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-[#9CA3AF]">
          <div>
            Showing <span className="font-bold">{paginatedStudents.length}</span> of{" "}
            <span className="font-bold">{filteredStudents.length}</span> students
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
              disabled={currentPage === 1}
              className="p-1.5 rounded-lg border border-[#2E333D] disabled:opacity-40 hover:bg-[#111318] transition"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <span className="font-mono font-bold text-[#9CA3AF] px-1">
              {currentPage} / {totalPages}
            </span>
            <button
              onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
              disabled={currentPage === totalPages}
              className="p-1.5 rounded-lg border border-[#2E333D] disabled:opacity-40 hover:bg-[#111318] transition"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>

      {/* Add Student Modal */}
      {isAddModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-md p-4 animate-in fade-in duration-200">
          <div className="apple-glass-card rounded-3xl max-w-md w-full p-6 sm:p-7 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto border border-[#2E333D]">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-[#F3F4F6] tracking-tight">
                Register New Student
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

            <form onSubmit={handleAddStudent} className="space-y-3 text-xs">
              <div>
                <label className="font-semibold text-[#9CA3AF]">
                  Full Name
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Ch. Tharun Kumar"
                  value={formData.name}
                  onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                  className="mt-1 w-full p-2 rounded-xl border border-[#2E333D] bg-[#111318] focus:ring-2 text-[#F3F4F6] placeholder-[#6B7280] focus:ring-[#D4B483]/20 focus:border-[#D4B483] focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="font-semibold text-[#9CA3AF]">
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
                    className="mt-1 w-full p-2 rounded-xl border border-[#2E333D] bg-[#111318] uppercase focus:ring-2 text-[#F3F4F6] placeholder-[#6B7280] focus:ring-[#D4B483]/20 focus:border-[#D4B483] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="font-semibold text-[#9CA3AF]">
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
                    className="mt-1 w-full p-2 rounded-xl border border-[#2E333D] bg-[#111318] focus:ring-2 text-[#F3F4F6] placeholder-[#6B7280] focus:ring-[#D4B483]/20 focus:border-[#D4B483] focus:outline-none"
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

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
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
                    className="mt-1 w-full p-2 rounded-xl border border-[#2E333D] bg-[#111318] focus:ring-2 text-[#F3F4F6] placeholder-[#6B7280] focus:ring-[#D4B483]/20 focus:border-[#D4B483] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="font-semibold text-[#9CA3AF]">
                    Academic Year
                  </label>
                  <input
                    type="text"
                    value={formData.academicYear}
                    onChange={(e) =>
                      setFormData({ ...formData, academicYear: e.target.value })
                    }
                    className="mt-1 w-full p-2 rounded-xl border border-[#2E333D] bg-[#111318] focus:ring-2 text-[#F3F4F6] placeholder-[#6B7280] focus:ring-[#D4B483]/20 focus:border-[#D4B483] focus:outline-none"
                  />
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
                  {isSubmitting ? "Creating..." : "Add to Database"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Multi-Format Import Modal (JSON, Excel, CSV) */}
      {isImportModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-md p-4 animate-in fade-in duration-200">
          <div className="apple-glass-card rounded-3xl max-w-lg w-full p-6 sm:p-7 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto border border-[#2E333D]">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-[#F3F4F6] tracking-tight">Bulk Import Candidates</h3>
                <p className="text-[11px] text-[#9CA3AF] mt-0.5">
                  Supported formats: <strong>JSON (.json)</strong>, <strong>Excel (.xlsx, .xls)</strong>, and <strong>CSV (.csv)</strong>
                </p>
              </div>
              <button
                onClick={() => {
                  setIsImportModalOpen(false);
                  setImportStatus("");
                  setImportErrors([]);
                  setImportCredentials([]);
                  setImportResult(null);
                }}
                className="p-1 text-[#6B7280] hover:text-[#9CA3AF]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="space-y-3 text-xs text-[#9CA3AF]">
              {/* Format badges & sample download */}
              <div className="p-3.5 rounded-2xl bg-[#111318] border border-[#2E333D] space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-xs text-[#F3F4F6]">Accepted File Types</span>
                  <div className="flex items-center gap-1.5 font-mono text-[10px]">
                    <span className="px-1.5 py-0.5 rounded bg-[#1E293B] text-[#93C5FD] border border-[#475569] font-bold">.JSON</span>
                    <span className="px-1.5 py-0.5 rounded bg-[#1C2D27] text-[#86EFAC] border border-[#3B5E52] font-bold">.XLSX</span>
                    <span className="px-1.5 py-0.5 rounded bg-[#2E261B] text-[#FCD34D] border border-[#6B5335] font-bold">.CSV</span>
                  </div>
                </div>
                <p className="text-[11px] text-[#9CA3AF]">
                  Columns (auto-mapped): <span className="font-mono text-[#D4B483]">roll_number, name, department, semester, section, email, academic_year</span>
                </p>
                <div className="flex items-center gap-2 pt-1 border-t border-[#2E333D]/60 text-[11px]">
                  <span className="text-[#6B7280]">Templates:</span>
                  <button
                    type="button"
                    onClick={() => downloadTemplate("csv")}
                    className="text-[#D4B483] hover:underline font-semibold"
                  >
                    Download CSV/Excel Template
                  </button>
                  <span className="text-slate-600">·</span>
                  <button
                    type="button"
                    onClick={() => downloadTemplate("json")}
                    className="text-[#93C5FD] hover:underline font-semibold"
                  >
                    Download JSON Template
                  </button>
                </div>
              </div>

              {/* File input */}
              {!importResult && (
                <div className="relative">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".csv,.xlsx,.xls,.json,application/json,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel"
                    onChange={handleFileUpload}
                    disabled={importLoading}
                    className="block w-full text-xs text-[#9CA3AF] file:mr-4 file:py-2.5 file:px-4 file:rounded-xl file:border-0 file:text-xs file:font-bold file:bg-[#232730] file:text-[#D4B483] hover:file:bg-[#2E333D] cursor-pointer border border-[#2E333D] rounded-xl p-2 disabled:opacity-60 bg-[#111318]"
                  />
                  {importLoading && (
                    <div className="absolute right-3 top-3">
                      <Loader2 className="h-4 w-4 animate-spin text-[#D4B483]" />
                    </div>
                  )}
                </div>
              )}

              {/* Loading state */}
              {importLoading && (
                <div className="p-3 rounded-xl bg-[#232730] border border-[#3F4756] flex items-center gap-2 text-[#D4B483]">
                  <Loader2 className="h-4 w-4 animate-spin shrink-0" />
                  <span>Uploading and processing student records...</span>
                </div>
              )}

              {/* Result summary */}
              {importStatus && !importLoading && (
                <div className={`p-3 rounded-xl font-medium border ${
                  importStatus.startsWith("✅") ? "bg-[#1C2D27] border-[#3B5E52] text-[#86EFAC]" :
                  importStatus.startsWith("⚠️") ? "bg-[#2E261B] border-[#6B5335] text-[#FCD34D]" :
                  "bg-[#2D1A1E] border-[#7F1D1D] text-[#FDA4AF]"
                }`}>
                  {importStatus}
                </div>
              )}

              {/* Result stats bar */}
              {importResult && (
                <div className="grid grid-cols-3 gap-2 text-center">
                  <div className="p-2.5 rounded-xl bg-[#1C2D27] border border-[#3B5E52]">
                    <p className="text-lg font-black text-[#86EFAC]">{importResult.imported}</p>
                    <p className="text-[10px] font-semibold text-[#86EFAC]">Imported</p>
                  </div>
                  <div className="p-2.5 rounded-xl bg-[#2E261B] border border-[#6B5335]">
                    <p className="text-lg font-black text-[#FCD34D]">{importResult.skipped}</p>
                    <p className="text-[10px] font-semibold text-[#FCD34D]">Skipped</p>
                  </div>
                  <div className="p-2.5 rounded-xl bg-[#111318] border border-[#2E333D]">
                    <p className="text-lg font-black text-[#9CA3AF]">{importResult.total}</p>
                    <p className="text-[10px] font-semibold text-[#9CA3AF]">Total Rows</p>
                  </div>
                </div>
              )}

              {/* Error list */}
              {importErrors.length > 0 && (
                <div className="space-y-1">
                  <p className="font-semibold text-[#FDA4AF] flex items-center gap-1">
                    <AlertCircle className="h-3.5 w-3.5" />
                    {importErrors.length} issue{importErrors.length > 1 ? "s" : ""} detected:
                  </p>
                  <div className="max-h-28 overflow-y-auto rounded-xl border border-[#7F1D1D] bg-[#2D1A1E] p-2 space-y-1">
                    {importErrors.map((err, i) => (
                      <p key={i} className="text-[11px] text-[#FDA4AF] font-mono">{err}</p>
                    ))}
                  </div>
                </div>
              )}

              {/* Credentials download */}
              {importCredentials.length > 0 && (
                <div className="p-3 rounded-xl bg-[#232730] border border-[#3F4756] space-y-2">
                  <p className="font-semibold text-[#D4B483] flex items-center gap-1.5">
                    <KeyRound className="h-3.5 w-3.5" />
                    {importCredentials.length} temporary credentials generated
                  </p>
                  <p className="text-[11px] text-[#D4B483]">Download and distribute to students. Passwords are shown only once.</p>
                  <button
                    onClick={downloadCredentials}
                    className="flex items-center gap-1.5 px-3 py-2 rounded-xl apple-btn-primary text-xs font-bold shadow-sm transition w-full justify-center"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Download Credentials CSV
                  </button>
                </div>
              )}

              {/* Try another file button */}
              {importResult && (
                <button
                  onClick={() => {
                    setImportResult(null);
                    setImportStatus("");
                    setImportErrors([]);
                    setImportCredentials([]);
                  }}
                  className="text-[11px] text-[#D4B483] hover:underline"
                >
                  ← Import another file
                </button>
              )}
            </div>

            <div className="pt-2 flex justify-end">
              <button
                type="button"
                onClick={() => {
                  setIsImportModalOpen(false);
                  setImportStatus("");
                  setImportErrors([]);
                  setImportCredentials([]);
                  setImportResult(null);
                }}
                className="apple-btn-secondary px-5 py-2 text-xs font-semibold"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    
      {/* Delete Confirmation Modal */}
      {deleteConfirmStudent && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-xs animate-fade-in">
          <div className="w-full max-w-md bg-[#1A1D24] border border-[#2E333D] rounded-2xl p-6 shadow-2xl space-y-4 animate-scale-in">
            <div className="flex items-center gap-3 text-[#FDA4AF]">
              <div className="p-2.5 rounded-xl bg-[#2D1A1E] border border-[#7F1D1D]">
                <Trash2 className="h-5 w-5 text-[#FDA4AF]" />
              </div>
              <div>
                <h3 className="font-bold text-sm text-[#F3F4F6]">Confirm Student Removal</h3>
                <p className="text-xs text-[#9CA3AF]">This action cannot be undone.</p>
              </div>
            </div>

            <p className="text-xs text-[#9CA3AF]">
              Are you sure you want to permanently delete candidate{" "}
              <strong className="text-[#F3F4F6]">{deleteConfirmStudent.name}</strong>{" "}
              (<span className="font-mono text-[#D4B483]">{deleteConfirmStudent.roll_number}</span>)?
            </p>

            <div className="p-3 rounded-xl bg-[#2D1A1E]/70 border border-[#7F1D1D] text-[#FDA4AF] text-[11px] space-y-1">
              <p className="font-semibold">This action will immediately remove:</p>
              <ul className="list-disc list-inside space-y-0.5 text-[#FDA4AF]">
                <li>Academic profile and portal login credentials</li>
                <li>All examination hall seating assignments</li>
                <li>Live attendance records and desk slip access</li>
              </ul>
            </div>

            <div className="pt-2 flex justify-end gap-2 text-xs">
              <button
                type="button"
                onClick={() => setDeleteConfirmStudent(null)}
                disabled={deletingId === deleteConfirmStudent.id}
                className="apple-btn-secondary px-4 py-2 font-medium"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => executeDeleteStudent(deleteConfirmStudent)}
                disabled={deletingId === deleteConfirmStudent.id}
                className="px-4 py-2 rounded-xl bg-[#2D1A1E] text-[#FDA4AF] border border-[#7F1D1D] hover:bg-[#3D2228] hover:text-[#F87171] font-semibold shadow-xs flex items-center gap-1.5 disabled:opacity-50 transition"
              >
                {deletingId === deleteConfirmStudent.id ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    <span>Deleting...</span>
                  </>
                ) : (
                  <>
                    <Trash2 className="h-3.5 w-3.5" />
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