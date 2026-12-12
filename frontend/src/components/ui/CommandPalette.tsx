"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/context/AuthContext";
import { api, ApiExam, ApiRoom, ApiStudent } from "@/lib/api";
import { useToast } from "@/components/ui/ToastProvider";
import {
  ArrowRight,
  Building2,
  CalendarDays,
  Check,
  ClipboardList,
  Copy,
  FileText,
  LayoutDashboard,
  Loader2,
  Search,
  Settings,
  ShieldCheck,
  UserCheck,
  Users,
  X,
} from "lucide-react";

interface NavShortcut {
  id: string;
  label: string;
  subtitle: string;
  href: string;
  keywords: string;
  icon: React.ComponentType<{ className?: string }>;
}

const ROOT_SHORTCUTS: NavShortcut[] = [
  {
    id: "nav-dashboard",
    label: "Dashboard",
    subtitle: "Overview, live metrics, and exam-day readiness",
    href: "/root/dashboard",
    keywords: "home overview stats metrics",
    icon: LayoutDashboard,
  },
  {
    id: "nav-sem-duties",
    label: "SEM Duties & Info",
    subtitle: "View SEM invigilator duties, rooms, and schedules",
    href: "/root/sem-duties",
    keywords: "sem invigilator duty room schedule",
    icon: CalendarDays,
  },
  {
    id: "nav-exams",
    label: "SEM Scheduled Exams",
    subtitle: "View SEM scheduled timetables and auto-allocate",
    href: "/root/exams",
    keywords: "sem schedule subject date paper",
    icon: CalendarDays,
  },
  {
    id: "nav-rooms",
    label: "Rooms & Halls",
    subtitle: "Manage hall capacities, benches, and blocks",
    href: "/root/rooms",
    keywords: "halls benches blocks capacity",
    icon: Building2,
  },
  {
    id: "nav-students",
    label: "Students Directory",
    subtitle: "Search roll numbers, branches, and CSV imports",
    href: "/root/students",
    keywords: "roll number branch import csv",
    icon: Users,
  },
  {
    id: "nav-invigilators",
    label: "Invigilators",
    subtitle: "Faculty roster and hall duty assignments",
    href: "/root/invigilators",
    keywords: "faculty duty roster staff",
    icon: UserCheck,
  },
  {
    id: "nav-allocation",
    label: "Seating Allocation",
    subtitle: "Generate seating matrices and override seats",
    href: "/root/allocation",
    keywords: "seating matrix swap bench allocate",
    icon: ClipboardList,
  },
  {
    id: "nav-reports",
    label: "Reports & Door Notices",
    subtitle: "Printable door notices and student desk slips",
    href: "/root/reports",
    keywords: "print notice desk slip pdf",
    icon: FileText,
  },
  {
    id: "nav-settings",
    label: "System Settings",
    subtitle: "Database diagnostics and system administration",
    href: "/root/settings",
    keywords: "database neon status clear reset",
    icon: Settings,
  },
];

type PaletteItem =
  | { kind: "shortcut"; key: string; shortcut: NavShortcut }
  | { kind: "room"; key: string; room: ApiRoom }
  | { kind: "exam"; key: string; exam: ApiExam }
  | { kind: "student"; key: string; student: ApiStudent };

export function CommandPalette() {
  const { role } = useAuth();
  const router = useRouter();
  const { toast } = useToast();

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [rooms, setRooms] = useState<ApiRoom[]>([]);
  const [exams, setExams] = useState<ApiExam[]>([]);
  const [students, setStudents] = useState<ApiStudent[]>([]);
  const [loadingMetadata, setLoadingMetadata] = useState(false);
  const [searchingStudents, setSearchingStudents] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [copiedRoll, setCopiedRoll] = useState<string | null>(null);

  const inputRef = useRef<HTMLInputElement>(null);
  const isRoot = role === "ROOT";

  // Global keyboard shortcut (Ctrl+K / Cmd+K / Escape) and custom open event
  useEffect(() => {
    if (!isRoot) {
      return;
    }

    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((prev) => {
          const next = !prev;
          if (next) {
            setQuery("");
            setStudents([]);
            setActiveIndex(0);
          }
          return next;
        });
      } else if (e.key === "Escape") {
        setOpen(false);
      }
    };

    const handleOpenEvent = () => {
      setQuery("");
      setStudents([]);
      setActiveIndex(0);
      setOpen(true);
    };

    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("gkce-open-command-palette", handleOpenEvent);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("gkce-open-command-palette", handleOpenEvent);
    };
  }, [isRoot]);

  // Focus input and load cached rooms/exams when palette opens
  useEffect(() => {
    if (!open || !isRoot) return;

    const focusTimer = setTimeout(() => {
      inputRef.current?.focus();
    }, 10);

    let cancelled = false;
    Promise.resolve().then(() => {
      if (cancelled) return;
      setLoadingMetadata(true);
      Promise.all([
        api.rooms.list().catch(() => [] as ApiRoom[]),
        api.exams.list().catch(() => [] as ApiExam[]),
      ])
        .then(([roomsData, examsData]) => {
          if (cancelled) return;
          setRooms(roomsData);
          setExams(examsData);
        })
        .finally(() => {
          if (!cancelled) setLoadingMetadata(false);
        });
    });

    return () => {
      cancelled = true;
      clearTimeout(focusTimer);
    };
  }, [open, isRoot]);

  // Debounced live student search when query >= 2 chars
  useEffect(() => {
    if (!open || !isRoot) return;
    const trimmed = query.trim();

    if (trimmed.length < 2) {
      return;
    }

    let cancelled = false;

    const debounceTimer = setTimeout(() => {
      setSearchingStudents(true);
      api.students
        .list({ search: trimmed, limit: 8 })
        .then((res) => {
          if (!cancelled) {
            setStudents(res);
          }
        })
        .catch(() => {
          if (!cancelled) {
            setStudents([]);
          }
        })
        .finally(() => {
          if (!cancelled) {
            setSearchingStudents(false);
          }
        });
    }, 220);

    return () => {
      cancelled = true;
      clearTimeout(debounceTimer);
    };
  }, [query, open, isRoot]);

  const normalizedQuery = query.trim().toLowerCase();

  const filteredShortcuts = useMemo(() => {
    if (!normalizedQuery) return ROOT_SHORTCUTS;
    return ROOT_SHORTCUTS.filter(
      (item) =>
        item.label.toLowerCase().includes(normalizedQuery) ||
        item.subtitle.toLowerCase().includes(normalizedQuery) ||
        item.keywords.toLowerCase().includes(normalizedQuery)
    );
  }, [normalizedQuery]);

  const filteredRooms = useMemo(() => {
    const matches = !normalizedQuery
      ? rooms
      : rooms.filter(
          (room) =>
            room.room_number.toLowerCase().includes(normalizedQuery) ||
            room.block.toLowerCase().includes(normalizedQuery) ||
            `room ${room.room_number}`.toLowerCase().includes(normalizedQuery)
        );
    return matches.slice(0, normalizedQuery ? 8 : 4);
  }, [rooms, normalizedQuery]);

  const filteredExams = useMemo(() => {
    const matches = !normalizedQuery
      ? exams
      : exams.filter(
          (exam) =>
            exam.subject_code.toLowerCase().includes(normalizedQuery) ||
            exam.subject_name.toLowerCase().includes(normalizedQuery) ||
            exam.exam_date.toLowerCase().includes(normalizedQuery)
        );
    return matches.slice(0, normalizedQuery ? 8 : 4);
  }, [exams, normalizedQuery]);

  const flatItems = useMemo<PaletteItem[]>(() => {
    const list: PaletteItem[] = [];
    for (const shortcut of filteredShortcuts) {
      list.push({ kind: "shortcut", key: shortcut.id, shortcut });
    }
    for (const room of filteredRooms) {
      list.push({ kind: "room", key: `room-${room.id}`, room });
    }
    for (const exam of filteredExams) {
      list.push({ kind: "exam", key: `exam-${exam.id}`, exam });
    }
    for (const student of students) {
      list.push({ kind: "student", key: `student-${student.id}`, student });
    }
    return list;
  }, [filteredShortcuts, filteredRooms, filteredExams, students]);

  const safeActiveIndex = flatItems.length > 0 ? Math.min(activeIndex, flatItems.length - 1) : 0;

  const selectItem = (item: PaletteItem) => {
    setOpen(false);
    if (item.kind === "shortcut") {
      router.push(item.shortcut.href);
    } else if (item.kind === "room") {
      router.push(`/root/allocation?room=${item.room.id}`);
    } else if (item.kind === "exam") {
      router.push("/root/exams");
    } else if (item.kind === "student") {
      router.push(
        `/root/students?search=${encodeURIComponent(item.student.roll_number)}`
      );
    }
  };

  const handleCopyRoll = async (
    e: React.MouseEvent,
    rollNumber: string
  ) => {
    e.stopPropagation();
    try {
      await navigator.clipboard.writeText(rollNumber);
      setCopiedRoll(rollNumber);
      toast({
        title: `Copied ${rollNumber}`,
        description: "Student roll number copied to clipboard.",
        variant: "success",
        durationMs: 2500,
      });
      setTimeout(() => setCopiedRoll(null), 1500);
    } catch {
      toast({
        title: "Copy failed",
        description: "Unable to access clipboard.",
        variant: "error",
      });
    }
  };

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (flatItems.length > 0) {
        setActiveIndex((prev) => (prev + 1) % flatItems.length);
      }
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (flatItems.length > 0) {
        setActiveIndex((prev) => (prev - 1 + flatItems.length) % flatItems.length);
      }
    } else if (e.key === "Enter") {
      const target = flatItems[safeActiveIndex];
      if (target) {
        e.preventDefault();
        selectItem(target);
      }
    }
  };

  if (!isRoot || !open) {
    return null;
  }

  const indexMap = new Map<string, number>();
  flatItems.forEach((item, idx) => indexMap.set(item.key, idx));

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Global Command Palette"
      className="fixed inset-0 z-[80] flex items-start justify-center pt-[10vh] px-4 print:hidden"
    >
      {/* Backdrop */}
      <div
        className="fixed inset-0 bg-black/70 backdrop-blur-sm animate-fade-in"
        onClick={() => setOpen(false)}
      />

      {/* Palette Modal */}
      <div className="relative z-10 w-full max-w-2xl rounded-2xl bg-white border border-slate-300 shadow-2xl shadow-black/70 overflow-hidden animate-scale-in">
        {/* Search Input Header */}
        <div className="flex items-center gap-3 px-4 py-3.5 border-b border-slate-200 bg-slate-50">
          <Search className="h-4 w-4 text-amber-700 shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => {
              const nextVal = e.target.value;
              setQuery(nextVal);
              setActiveIndex(0);
              if (nextVal.trim().length < 2) {
                setStudents([]);
                setSearchingStudents(false);
              }
            }}
            onKeyDown={handleInputKeyDown}
            placeholder="Jump to page, search room, exam code, or student roll (2+ chars)..."
            className="flex-1 bg-transparent text-sm text-slate-900 placeholder-[#6B7280] focus:outline-none"
          />
          {(loadingMetadata || searchingStudents) && (
            <Loader2 className="h-4 w-4 animate-spin text-amber-700 shrink-0" />
          )}
          <button
            type="button"
            onClick={() => setOpen(false)}
            aria-label="Close command palette"
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1 text-[10px] font-mono text-slate-600 hover:text-slate-900 hover:border-slate-300 transition-colors shrink-0 whitespace-nowrap"
          >
            <span>ESC</span>
            <X className="h-3 w-3" />
          </button>
        </div>

        {/* Results List */}
        <div className="max-h-[60vh] overflow-y-auto p-2.5 space-y-3">
          {flatItems.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-600">
              {searchingStudents
                ? "Searching students..."
                : `No matching commands, rooms, exams, or students for "${query.trim()}".`}
            </div>
          ) : (
            <>
              {/* Quick Navigation Shortcuts */}
              {filteredShortcuts.length > 0 && (
                <div>
                  <div className="px-2.5 pb-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                    Quick Navigation
                  </div>
                  <div className="space-y-1">
                    {filteredShortcuts.map((shortcut) => {
                      const idx = indexMap.get(shortcut.id) ?? -1;
                      const isActive = idx === safeActiveIndex;
                      const Icon = shortcut.icon;
                      return (
                        <button
                          key={shortcut.id}
                          type="button"
                          onMouseEnter={() => setActiveIndex(idx)}
                          onClick={() =>
                            selectItem({
                              kind: "shortcut",
                              key: shortcut.id,
                              shortcut,
                            })
                          }
                          className={`w-full flex items-center justify-between gap-3 rounded-xl px-3 py-2.5 text-left transition-colors ${
                            isActive
                              ? "bg-slate-100 border border-slate-300"
                              : "border border-transparent hover:bg-slate-100/60"
                          }`}
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-50 border border-slate-200 text-amber-700">
                              <Icon className="h-4 w-4" />
                            </div>
                            <div className="min-w-0">
                              <div className="text-xs font-semibold text-slate-900 truncate">
                                {shortcut.label}
                              </div>
                              <div className="text-[11px] text-slate-600 truncate">
                                {shortcut.subtitle}
                              </div>
                            </div>
                          </div>
                          <ArrowRight className="h-3.5 w-3.5 text-slate-500 shrink-0" />
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Rooms */}
              {filteredRooms.length > 0 && (
                <div>
                  <div className="px-2.5 pb-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                    Exam Rooms (Opens Allocation Matrix)
                  </div>
                  <div className="space-y-1">
                    {filteredRooms.map((room) => {
                      const itemKey = `room-${room.id}`;
                      const idx = indexMap.get(itemKey) ?? -1;
                      const isActive = idx === safeActiveIndex;
                      return (
                        <button
                          key={itemKey}
                          type="button"
                          onMouseEnter={() => setActiveIndex(idx)}
                          onClick={() =>
                            selectItem({ kind: "room", key: itemKey, room })
                          }
                          className={`w-full flex items-center justify-between gap-3 rounded-xl px-3 py-2.5 text-left transition-colors ${
                            isActive
                              ? "bg-slate-100 border border-slate-300"
                              : "border border-transparent hover:bg-slate-100/60"
                          }`}
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-50 border border-slate-200 text-emerald-700">
                              <Building2 className="h-4 w-4" />
                            </div>
                            <div className="min-w-0">
                              <div className="text-xs font-semibold text-slate-900 truncate">
                                Room {room.room_number}
                              </div>
                              <div className="text-[11px] text-slate-600 truncate">
                                {room.block} • Capacity {room.capacity} ({room.total_benches} benches)
                              </div>
                            </div>
                          </div>
                          <span className="text-[10px] font-mono px-2 py-0.5 rounded-md bg-slate-50 border border-slate-200 text-slate-600 shrink-0 whitespace-nowrap">
                            {room.status}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Exams */}
              {filteredExams.length > 0 && (
                <div>
                  <div className="px-2.5 pb-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                    Exams
                  </div>
                  <div className="space-y-1">
                    {filteredExams.map((exam) => {
                      const itemKey = `exam-${exam.id}`;
                      const idx = indexMap.get(itemKey) ?? -1;
                      const isActive = idx === safeActiveIndex;
                      return (
                        <button
                          key={itemKey}
                          type="button"
                          onMouseEnter={() => setActiveIndex(idx)}
                          onClick={() =>
                            selectItem({ kind: "exam", key: itemKey, exam })
                          }
                          className={`w-full flex items-center justify-between gap-3 rounded-xl px-3 py-2.5 text-left transition-colors ${
                            isActive
                              ? "bg-slate-100 border border-slate-300"
                              : "border border-transparent hover:bg-slate-100/60"
                          }`}
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-50 border border-slate-200 text-blue-700">
                              <CalendarDays className="h-4 w-4" />
                            </div>
                            <div className="min-w-0">
                              <div className="text-xs font-semibold text-slate-900 truncate">
                                {exam.subject_code} — {exam.subject_name}
                              </div>
                              <div className="text-[11px] text-slate-600 truncate">
                                {exam.exam_date} • {exam.start_time}–{exam.end_time} • {exam.allocated_students_count}/{exam.enrolled_students_count} allocated
                              </div>
                            </div>
                          </div>
                          <span className="text-[10px] font-mono px-2 py-0.5 rounded-md bg-slate-50 border border-slate-200 text-amber-700 shrink-0 whitespace-nowrap">
                            {exam.status}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Students */}
              {normalizedQuery.length >= 2 && (
                <div>
                  <div className="px-2.5 pb-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                    Students
                  </div>
                  {students.length === 0 && !searchingStudents ? (
                    <div className="px-3 py-2 text-[11px] text-slate-500">
                      No students matched &ldquo;{query.trim()}&rdquo;.
                    </div>
                  ) : (
                    <div className="space-y-1">
                      {students.map((student) => {
                        const itemKey = `student-${student.id}`;
                        const idx = indexMap.get(itemKey) ?? -1;
                        const isActive = idx === safeActiveIndex;
                        const isCopied = copiedRoll === student.roll_number;
                        return (
                          <div
                            key={itemKey}
                            role="button"
                            tabIndex={0}
                            onMouseEnter={() => setActiveIndex(idx)}
                            onClick={() =>
                              selectItem({
                                kind: "student",
                                key: itemKey,
                                student,
                              })
                            }
                            onKeyDown={(e) => {
                              if (e.key === "Enter" || e.key === " ") {
                                e.preventDefault();
                                selectItem({
                                  kind: "student",
                                  key: itemKey,
                                  student,
                                });
                              }
                            }}
                            className={`w-full flex items-center justify-between gap-3 rounded-xl px-3 py-2.5 text-left cursor-pointer transition-colors ${
                              isActive
                                ? "bg-slate-100 border border-slate-300"
                                : "border border-transparent hover:bg-slate-100/60"
                            }`}
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-50 border border-slate-200 text-violet-700">
                                <Users className="h-4 w-4" />
                              </div>
                              <div className="min-w-0">
                                <div className="text-xs font-semibold text-slate-900 truncate">
                                  <span className="font-mono text-amber-700">
                                    {student.roll_number}
                                  </span>{" "}
                                  — {student.name}
                                </div>
                                <div className="text-[11px] text-slate-600 truncate">
                                  {student.department_code || "DEPT"} • Sem{" "}
                                  {student.semester} • Sec {student.section}
                                </div>
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={(e) =>
                                handleCopyRoll(e, student.roll_number)
                              }
                              title="Copy Roll Number"
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-50 border border-slate-200 hover:border-slate-300 text-[10px] font-medium text-slate-600 hover:text-slate-900 shrink-0 whitespace-nowrap"
                            >
                              {isCopied ? (
                                <>
                                  <Check className="h-3 w-3 text-emerald-700" />
                                  <span>Copied</span>
                                </>
                              ) : (
                                <>
                                  <Copy className="h-3 w-3" />
                                  <span>Copy</span>
                                </>
                              )}
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-3 px-4 py-2.5 border-t border-slate-200 bg-slate-50 text-[10px] text-slate-500">
          <div className="flex items-center gap-1.5">
            <ShieldCheck className="h-3.5 w-3.5 text-amber-700" />
            <span>Root Command Palette</span>
          </div>
          <div className="hidden sm:flex items-center gap-3 font-mono">
            <span>↑↓ Navigate</span>
            <span>↵ Open</span>
            <span>ESC Close</span>
          </div>
        </div>
      </div>
    </div>
  );
}
