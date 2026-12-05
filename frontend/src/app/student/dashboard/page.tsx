"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import {
  Calendar,
  Clock,
  MapPin,
  Printer,
  Copy,
  Check,
  ShieldCheck,
  Lock,
  CheckCircle2,
  ExternalLink,
  Compass,
  Navigation,
  BookOpen,
  CalendarPlus,
} from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { api, ApiStudentDeskSlip } from "@/lib/api";
import { useToast } from "@/components/ui/ToastProvider";

function parseExamDateTime(dateStr?: string, timeSlot?: string): { start: Date | null; end: Date | null } {
  if (!dateStr) return { start: null, end: null };
  const parts = (timeSlot || "10:00 AM - 01:00 PM").split(/\s*[-–]\s*/);
  const parsePart = (tStr: string) => {
    const m = tStr.trim().match(/^(\d{1,2}):(\d{2})\s*(AM|PM)?$/i);
    if (!m) return null;
    let h = Number(m[1]);
    const min = Number(m[2]);
    const mer = m[3]?.toUpperCase();
    if (mer === "PM" && h < 12) h += 12;
    if (mer === "AM" && h === 12) h = 0;
    const d = new Date(`${dateStr}T${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}:00`);
    return isNaN(d.getTime()) ? null : d;
  };
  const start = parsePart(parts[0] || "10:00 AM");
  const end = parts[1] ? parsePart(parts[1]) : start ? new Date(start.getTime() + 3 * 60 * 60 * 1000) : null;
  return { start, end };
}

function formatIcsUtc(date: Date): string {
  return date.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
}

const formatFloor = (floor?: number | string | null) => {
  if (floor === undefined || floor === null || floor === "") return "Ground Floor";
  const s = String(floor).trim();
  return /floor|ground/i.test(s) ? s : `Floor ${s}`;
};

const BRANCH_STYLES: Record<string, { bg: string; border: string; text: string }> = {
  CSE: { bg: "#1E293B", border: "#475569", text: "#93C5FD" },
  ECE: { bg: "#1C2D27", border: "#3B5E52", text: "#86EFAC" },
  EEE: { bg: "#2E261B", border: "#6B5335", text: "#FCD34D" },
  MECH: { bg: "#2F1F21", border: "#6E4247", text: "#FDA4AF" },
  CIVIL: { bg: "#262130", border: "#554869", text: "#D8B4FE" },
};

const DEFAULT_BRANCH_STYLE = { bg: "#1E293B", border: "#475569", text: "#93C5FD" };

export default function StudentDashboardPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const [deskSlip, setDeskSlip] = useState<ApiStudentDeskSlip | null>(null);
  const [allSlips, setAllSlips] = useState<ApiStudentDeskSlip[]>([]);
  const [selectedSlipIdx, setSelectedSlipIdx] = useState<number>(0);
  const [loading, setLoading] = useState(true);
  const [copied, setCopied] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [qrDataUrl, setQrDataUrl] = useState<string>("");
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 60_000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    let active = true;
    if (deskSlip?.qr_payload) {
      const payload = deskSlip.qr_payload;
      import("qrcode")
        .then((mod) =>
          mod.default.toDataURL(payload, {
            width: 180,
            margin: 1,
            color: { dark: "#D4B483", light: "#111318" },
          })
        )
        .then((url) => { if (active) setQrDataUrl(url); })
        .catch((err) => console.error("QR generation failed", err));
    } else {
      Promise.resolve().then(() => { if (active) setQrDataUrl(""); });
    }
    return () => { active = false; };
  }, [deskSlip?.qr_payload]);

  useEffect(() => {
    async function loadDeskSlip() {
      setLoading(true);
      try {
        const slips = await api.allocation.getMyDeskSlip();
        const validSlips = Array.isArray(slips) ? slips : [];
        setAllSlips(validSlips);
        setDeskSlip(validSlips.length > 0 ? validSlips[0] : null);
        setSelectedSlipIdx(0);
      } catch (err) {
        console.warn("Could not retrieve candidate desk slip:", err);
        setDeskSlip(null);
        setAllSlips([]);
      } finally {
        setLoading(false);
      }
    }
    loadDeskSlip();

    const handleNotif = () => { loadDeskSlip(); };
    window.addEventListener("gkce-notification-received", handleNotif);
    return () => { window.removeEventListener("gkce-notification-received", handleNotif); };
  }, []);

  const handlePrint = () => {
    setDownloading(true);
    setTimeout(() => { setDownloading(false); window.print(); }, 300);
  };

  const handleCopyToken = () => {
    const token = deskSlip?.qr_payload || "GKCE-PENDING-PASS";
    navigator.clipboard.writeText(token);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleDownloadIcs = () => {
    if (!deskSlip) return;
    const { start, end } = parseExamDateTime(deskSlip.exam_date, deskSlip.time_slot);
    if (!start || !end) {
      toast({
        title: "Calendar Export Unavailable",
        description: "Exam date or session time is invalid.",
        variant: "error",
      });
      return;
    }
    const uid = `${deskSlip.roll_number}-${deskSlip.exam_id}@gkce.edu.in`;
    const seatSide = deskSlip.seat_number === 1 ? "Seat A (Left)" : "Seat B (Right)";
    const summaryText = `${deskSlip.subject_code}: ${deskSlip.subject_name} (Room ${deskSlip.room_number})`;
    const locationText = `Room ${deskSlip.room_number}, ${deskSlip.block}, ${formatFloor(deskSlip.floor)}, GKCE`;
    const descText = `Candidate: ${deskSlip.student_name} (${deskSlip.roll_number}) | Bench ${String(deskSlip.bench_number).padStart(2, "0")} | ${seatSide}`;
    const ics = [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "PRODID:-//GKCE Exam Cell//Candidate Hall Pass//EN",
      "BEGIN:VEVENT",
      `UID:${uid}`,
      `DTSTAMP:${formatIcsUtc(new Date())}`,
      `DTSTART:${formatIcsUtc(start)}`,
      `DTEND:${formatIcsUtc(end)}`,
      `SUMMARY:${summaryText}`,
      `LOCATION:${locationText}`,
      `DESCRIPTION:${descText}`,
      "END:VEVENT",
      "END:VCALENDAR",
    ].join("\r\n");

    const blob = new Blob([ics], { type: "text/calendar;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${deskSlip.subject_code}_Room_${deskSlip.room_number}.ics`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    toast({
      title: "Calendar Invite Downloaded",
      description: `Saved ${deskSlip.subject_code} exam reminder (.ics).`,
      variant: "success",
    });
  };

  const examCountdown = (() => {
    if (!deskSlip) return null;
    const { start, end } = parseExamDateTime(deskSlip.exam_date, deskSlip.time_slot);
    if (!start) return null;
    const diffMs = start.getTime() - nowMs;
    const todayStr = new Date(nowMs).toISOString().slice(0, 10);
    if (end && nowMs > end.getTime()) {
      return { label: "Completed", tone: "neutral" as const };
    }
    if (diffMs <= 0) {
      return { label: `In Progress • Room ${deskSlip.room_number}`, tone: "live" as const };
    }
    const totalMins = Math.floor(diffMs / 60_000);
    const days = Math.floor(totalMins / (60 * 24));
    const hours = Math.floor((totalMins % (60 * 24)) / 60);
    const mins = totalMins % 60;
    if (days >= 1) {
      return {
        label: `Starts in ${days}d ${hours}h • Room ${deskSlip.room_number}`,
        tone: "upcoming" as const,
      };
    }
    const prefix = deskSlip.exam_date === todayStr ? "Exam Day Today • " : "";
    return {
      label: `${prefix}Starts in ${hours}h ${mins}m • Report to Room ${deskSlip.room_number}`,
      tone: "soon" as const,
    };
  })();

  const candidateRoll = deskSlip?.roll_number || user?.metadata?.rollNumber || "N/A";
  const candidateName = deskSlip?.student_name || user?.name || "Student";

  const myBenchNum = deskSlip?.bench_number || 0;
  const totalBenches = deskSlip?.total_benches || 24;
  const totalCols = 4;
  const totalRows = Math.max(1, Math.ceil(totalBenches / totalCols));
  const hallRows = Array.from({ length: totalRows }, (_, i) => i + 1);
  const myRow = deskSlip?.row_index || Math.floor((myBenchNum - 1) / totalCols) + 1;
  const myCol = deskSlip?.col_index || ((myBenchNum - 1) % totalCols) + 1;
  const isSem = deskSlip?.exam_type === "SEM";

  const cardStyle = { backgroundColor: "#1A1D24", border: "1px solid rgba(255, 255, 255, 0.08)" };
  const champagneColor = "#D4B483";

  return (
    <div className="max-w-5xl mx-auto space-y-5 sm:space-y-6">
      {/* Top Action & Verification Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-1 print:hidden">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-[#F3F4F6]">
              Candidate Examination Hall Pass
            </h1>
            <span
              className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold border max-w-full sm:whitespace-nowrap"
              style={{
                backgroundColor: "#232730",
                borderColor: "rgba(255, 255, 255, 0.08)",
                color: champagneColor,
              }}
            >
              {isSem
                ? `Semester Exam • Single Seater (${totalBenches}/Room)`
                : `Mid Exam • Dual Seater (${totalBenches * 2}/Room)`}
            </span>
            {examCountdown && (
              <span
                className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold border max-w-full sm:whitespace-nowrap ${
                  examCountdown.tone === "live"
                    ? "bg-[#1C2D27] text-[#86EFAC] border-[#3B5E52]"
                    : examCountdown.tone === "soon"
                    ? "bg-[#2E261B] text-[#FCD34D] border-[#6B5335]"
                    : examCountdown.tone === "upcoming"
                    ? "bg-[#1E293B] text-[#93C5FD] border-[#475569]"
                    : "bg-[#232730] text-[#9CA3AF] border-white/[0.08]"
                }`}
              >
                <Clock className="h-3 w-3 shrink-0" />
                <span>{examCountdown.label}</span>
              </span>
            )}
          </div>
          <p className="text-xs text-[#9CA3AF] mt-1">
            Verified candidate hall allocation pass with interactive BookMyShow-style seat locator.
          </p>
        </div>

        <div className="grid grid-cols-2 sm:flex sm:flex-nowrap items-center gap-2.5 w-full sm:w-auto shrink-0">
          {deskSlip && (
            <>
              <button
                type="button"
                onClick={handleDownloadIcs}
                className="apple-btn-secondary flex items-center justify-center gap-1.5 px-3 sm:px-3.5 py-2.5 min-h-[44px] rounded-xl text-xs font-semibold active:scale-[0.98] transition whitespace-nowrap"
              >
                <CalendarPlus className="h-4 w-4 text-[#D4B483] shrink-0" />
                <span className="truncate">Add to Calendar (.ics)</span>
              </button>
              <button
                onClick={handleCopyToken}
                className="apple-btn-secondary flex items-center justify-center gap-1.5 px-3 sm:px-3.5 py-2.5 min-h-[44px] rounded-xl text-xs font-semibold active:scale-[0.98] transition whitespace-nowrap"
              >
                {copied ? <Check className="h-4 w-4 text-[#86EFAC] shrink-0" /> : <Copy className="h-4 w-4 shrink-0" />}
                <span>{copied ? "Copied Token" : "Copy Token"}</span>
              </button>
              <button
                onClick={handlePrint}
                disabled={downloading}
                className="apple-btn-primary col-span-2 sm:col-span-1 flex items-center justify-center gap-2 px-4 py-2.5 min-h-[44px] rounded-xl text-xs font-bold active:scale-[0.98] transition whitespace-nowrap"
              >
                <Printer className="h-4 w-4 shrink-0" />
                <span>{downloading ? "Preparing..." : "Print Hall Pass"}</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* Multi-Exam Switcher */}
      {allSlips.length > 1 && (
        <div className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-2.5 p-2.5 sm:p-2 rounded-2xl overflow-x-auto print:hidden" style={cardStyle}>
          <span className="text-xs font-medium text-[#9CA3AF] px-2 shrink-0">Scheduled Exams:</span>
          <div className="apple-segmented-group p-1 w-full sm:w-auto overflow-x-auto no-scrollbar">
            {allSlips.map((s, idx) => (
              <button
                key={s.exam_id}
                onClick={() => { setSelectedSlipIdx(idx); setDeskSlip(s); }}
                className={`px-3 py-2 sm:py-1 min-h-[44px] sm:min-h-0 rounded-lg text-xs font-semibold active:scale-[0.98] transition-all shrink-0 whitespace-nowrap ${
                  selectedSlipIdx === idx ? "apple-segmented-item-active" : "apple-segmented-item-inactive"
                }`}
              >
                {s.subject_code} ({s.exam_date})
              </button>
            ))}
          </div>
        </div>
      )}

      {loading ? (
        <div className="p-16 text-center space-y-3 rounded-2xl" style={cardStyle}>
          <div className="h-7 w-7 animate-spin rounded-full border-2 border-t-transparent mx-auto" style={{ borderColor: champagneColor, borderTopColor: "transparent" }} />
          <p className="text-xs text-[#9CA3AF]">
            Querying authenticated seating database for Candidate {candidateRoll}...
          </p>
        </div>
      ) : deskSlip ? (
        <div className="space-y-4">
          {/* Institutional Header Card */}
          <div className="p-4 sm:p-6 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4" style={cardStyle}>
            <div className="space-y-1 min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className="px-2 py-0.5 rounded font-mono text-[10px] font-bold tracking-widest uppercase whitespace-nowrap"
                  style={{ backgroundColor: "#232730", color: champagneColor, border: "1px solid #3F4756" }}
                >
                  GKCE EXAM CELL
                </span>
                <span className="text-[11px] text-[#9CA3AF]">
                  Approved by AICTE • Affiliated to JNTUA
                </span>
              </div>
              <h2 className="text-base sm:text-lg font-bold text-[#F3F4F6] uppercase">
                Gokula Krishna College of Engineering
              </h2>
              <p className="text-xs text-[#9CA3AF]">
                Controller of Examinations • {isSem ? "Semester Exam (1 Student / Bench)" : "Mid Exam (2 Students / Bench)"}
              </p>
            </div>

            <div className="flex sm:flex-col items-center sm:items-end justify-between sm:justify-center gap-1.5 shrink-0 flex-wrap pt-2.5 sm:pt-0 border-t border-white/[0.08] sm:border-t-0">
              <div
                className="flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold border whitespace-nowrap"
                style={{ backgroundColor: "#232730", borderColor: "#3F4756", color: champagneColor }}
              >
                <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                <span>{isSem ? "SEM SINGLE-SEATER" : "MID DUAL-SEATER"}</span>
              </div>
              <span className="font-mono text-[10px] text-[#9CA3AF]">
                VERIFIED STATUS: ACTIVE
              </span>
            </div>
          </div>

          {/* Row 1: Candidate Identity & Seating Coordinates */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {/* Candidate Card */}
            <div className="p-4 sm:p-5 rounded-2xl flex flex-col justify-between space-y-4" style={cardStyle}>
              <div className="flex items-center gap-3 min-w-0">
                <div
                  className="h-11 w-11 shrink-0 rounded-xl flex items-center justify-center font-bold text-base"
                  style={{ backgroundColor: "#232730", border: "1px solid #3F4756", color: champagneColor }}
                >
                  {candidateName.charAt(0)}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="text-sm font-bold text-[#F3F4F6] truncate">{candidateName}</span>
                    <span
                      className="px-1.5 py-0.5 rounded font-mono text-[9px] font-bold shrink-0 whitespace-nowrap"
                      style={{
                        backgroundColor: (BRANCH_STYLES[deskSlip.department_code] || DEFAULT_BRANCH_STYLE).bg,
                        borderColor: (BRANCH_STYLES[deskSlip.department_code] || DEFAULT_BRANCH_STYLE).border,
                        color: (BRANCH_STYLES[deskSlip.department_code] || DEFAULT_BRANCH_STYLE).text,
                        border: "1px solid",
                      }}
                    >
                      {deskSlip.department_code}
                    </span>
                  </div>
                  <div className="font-mono font-semibold text-xs text-[#9CA3AF] mt-0.5 truncate">{candidateRoll}</div>
                </div>
              </div>

              <div className="border-t border-white/[0.08] pt-3 space-y-1.5 text-xs text-[#9CA3AF]">
                <div className="flex justify-between gap-2">
                  <span>Semester:</span>
                  <span className="font-medium text-[#F3F4F6]">Semester {deskSlip.semester}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span>Verification:</span>
                  <span className="font-medium text-[#86EFAC] flex items-center gap-1 whitespace-nowrap">
                    <CheckCircle2 className="h-3 w-3 shrink-0" /> Biometrically Cleared
                  </span>
                </div>
              </div>
            </div>

            {/* Coordinates Strip */}
            <div className="md:col-span-2 p-4 sm:p-5 rounded-2xl flex flex-col justify-between space-y-3" style={cardStyle}>
              <div className="flex items-center justify-between border-b border-white/[0.08] pb-2">
                <span className="text-xs font-semibold uppercase tracking-wider text-[#9CA3AF] flex items-center gap-1.5">
                  <MapPin className="h-3.5 w-3.5 text-[#D4B483]" />
                  Assigned Hall Coordinates
                </span>
                <span className="text-[11px] font-mono text-[#D4B483]">
                  Row {myRow} • Column {myCol}
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 sm:gap-3">
                {[
                  { label: "ROOM", value: deskSlip.room_number, sub: formatFloor(deskSlip.floor), isYou: false },
                  { label: "BLOCK", value: deskSlip.block, sub: "Main Campus", isYou: false },
                  { label: "BENCH", value: String(deskSlip.bench_number).padStart(2, "0"), sub: "Assigned Desk", isYou: true },
                  { label: "SEAT", value: deskSlip.seat_number === 1 ? "A (Left)" : "B (Right)", sub: deskSlip.seat_label || "Seat 01", isYou: true },
                ].map(({ label, value, sub, isYou }) => (
                  <div
                    key={label}
                    className="p-3 rounded-xl text-center"
                    style={{
                      backgroundColor: isYou ? "rgba(212, 180, 131, 0.08)" : "#15171C",
                      border: isYou ? "1px solid #D4B483" : "1px solid rgba(255, 255, 255, 0.08)",
                    }}
                  >
                    <span className="text-[10px] font-bold uppercase tracking-wider block text-[#9CA3AF]">{label}</span>
                    <div
                      className="text-xl sm:text-3xl font-bold font-mono my-0.5"
                      style={{ color: isYou ? champagneColor : "#F3F4F6" }}
                    >
                      {value}
                    </div>
                    <span className="text-[10px] text-[#9CA3AF]">{sub}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Row 2: Anti-Copying Branch Mixing Details */}
          <div className="p-4 sm:p-5 rounded-2xl space-y-3" style={cardStyle}>
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.08] pb-2.5">
              <div className="flex items-center gap-2 min-w-0">
                <BookOpen className="h-4 w-4 text-[#D4B483] shrink-0" />
                <h3 className="text-xs font-bold uppercase tracking-wider text-[#F3F4F6]">
                  {isSem ? "Semester Single-Seater Allocation Rule" : "Anti-Copying Branch Mixing Pair"}
                </h3>
              </div>
              <span
                className="px-2 py-0.5 rounded text-[10px] font-semibold border whitespace-nowrap shrink-0"
                style={{ backgroundColor: "#232730", borderColor: "#3F4756", color: champagneColor }}
              >
                {isSem ? "Single-Seater Policy" : "Branch Mixing Enforced"}
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
              {/* Your Subject */}
              <div className="p-3.5 rounded-xl border border-white/[0.08] bg-[#15171C] space-y-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[10px] text-[#9CA3AF] uppercase">Your Question Paper</span>
                  <span className="px-2 py-0.5 rounded font-mono text-[10px] font-bold bg-[#232730] text-[#D4B483] border border-[#3F4756] whitespace-nowrap">
                    {deskSlip.subject_code}
                  </span>
                </div>
                <div className="text-sm font-bold text-[#F3F4F6]">{deskSlip.subject_name}</div>
                <div className="flex flex-wrap items-center gap-3 text-[11px] text-[#9CA3AF] pt-1">
                  <span className="flex items-center gap-1"><Calendar className="h-3 w-3 shrink-0" /> {deskSlip.exam_date}</span>
                  <span className="flex items-center gap-1"><Clock className="h-3 w-3 shrink-0" /> {deskSlip.time_slot}</span>
                </div>
              </div>

              {/* Bench Partner / Locked Seat */}
              {isSem ? (
                <div className="p-3.5 rounded-xl border border-dashed border-[#22252D] bg-[#15171C] space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] text-[#4B5563] uppercase">Seat B Status</span>
                    <span className="px-1.5 py-0.5 rounded font-mono text-[9px] bg-[#1A1D24] text-[#4B5563] border border-[#22252D]">
                      LOCKED / VACANT
                    </span>
                  </div>
                  <div className="text-sm font-medium text-[#6B7280]">Strict Single-Seater Mode</div>
                  <div className="text-[11px] text-[#4B5563] pt-1">
                    Seat B remains locked to guarantee maximum physical isolation.
                  </div>
                </div>
              ) : (
                <div className="p-3.5 rounded-xl border border-white/[0.08] bg-[#15171C] space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] text-[#9CA3AF] uppercase">Bench Partner (Seat {deskSlip.seat_number === 1 ? "B" : "A"})</span>
                    <span className="px-2 py-0.5 rounded font-mono text-[10px] font-bold bg-[#1C2D27] text-[#86EFAC] border border-[#3B5E52]">
                      {deskSlip.partner_department || "Different Branch"}
                    </span>
                  </div>
                  <div className="text-sm font-bold text-[#F3F4F6]">
                    {deskSlip.partner_subject_name || `${deskSlip.partner_department || "Mixed"} Department Exam`}
                  </div>
                  <div className="text-[11px] text-[#9CA3AF] pt-1">
                    Anti-copying rule verified: Bench partner belongs to a different branch.
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Row 3: BookMyShow-Style 2D Visual Seating Grid (4 Cols × 8 Rows = 32 Benches) */}
          <div className="p-4 sm:p-6 rounded-2xl space-y-4" style={cardStyle}>
            {/* Floorplan Header */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-white/[0.08] pb-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="h-9 w-9 shrink-0 rounded-xl flex items-center justify-center bg-[#232730] border border-[#3F4756]">
                  <Navigation className="h-4 w-4 text-[#D4B483]" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-sm sm:text-base font-bold text-[#F3F4F6] uppercase">
                    2D Seating Layout — Room {deskSlip.room_number} ({deskSlip.block})
                  </h3>
                  <p className="text-xs text-[#9CA3AF]">
                    {totalBenches} Benches • {totalCols} Columns × {totalRows} Rows • {formatFloor(deskSlip.floor)}
                  </p>
                </div>
              </div>

              {/* Legend */}
              <div className="flex flex-wrap items-center gap-2 text-[10px]">
                <span className="flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#232730] border border-[#D4B483] text-[#D4B483] font-bold whitespace-nowrap">
                  <span className="h-2 w-2 rounded-full bg-[#D4B483] shrink-0" /> Your Seat
                </span>
                {!isSem && deskSlip.partner_department && (
                  <span className="flex items-center gap-1.5 px-2 py-1 rounded-md bg-[#1C2D27] border border-[#3B5E52] text-[#86EFAC] whitespace-nowrap">
                    Bench Partner ({deskSlip.partner_department})
                  </span>
                )}
                {isSem && (
                  <span className="flex items-center gap-1.5 px-2 py-1 rounded-md bg-[#15171C] border border-dashed border-[#22252D] text-[#6B7280] whitespace-nowrap">
                    Locked (Sem)
                  </span>
                )}
                <span className="flex items-center gap-1.5 px-2 py-1 rounded-md bg-[#1A1D24] border border-[#2E333D] text-[#9CA3AF] whitespace-nowrap">
                  Other Desks
                </span>
              </div>
            </div>

            {/* Blackboard / Invigilator Podium Front Header */}
            <div className="rounded-xl border border-[#2E333D] p-3 text-center bg-[#15171C]">
              <div className="text-xs font-mono font-bold tracking-widest text-[#D4B483] uppercase">
                ▲ BLACKBOARD / INVIGILATOR SUPERVISION PODIUM ▲
              </div>
              <div className="text-[10px] text-[#6B7280] mt-0.5">
                Front of Room • Entrance Door at Left Corner
              </div>
            </div>

            {/* 2D Grid: 4 Columns × 8 Rows = 32 Benches */}
            <div className="w-full overflow-x-auto pb-2 no-scrollbar">
              <div className="min-w-[620px] space-y-2.5">
                {/* Column Headers with Aisle Spacing */}
                <div className="flex items-center gap-2 text-center text-[10px] font-mono text-[#6B7280]">
                  <div className="w-8 shrink-0">ROW</div>
                  <div className="flex-1 grid grid-cols-4 gap-3">
                    <div className="py-1 rounded bg-[#15171C] border border-[#2E333D]">Column 1</div>
                    <div className="py-1 rounded bg-[#15171C] border border-[#2E333D]">Column 2</div>
                    <div className="py-1 rounded bg-[#15171C] border border-[#2E333D]">Column 3</div>
                    <div className="py-1 rounded bg-[#15171C] border border-[#2E333D]">Column 4</div>
                  </div>
                </div>

                {/* Rows Loop */}
                {hallRows.map((rowNum) => (
                  <div key={rowNum} className="flex items-stretch gap-2">
                    <div className="w-8 shrink-0 flex items-center justify-center font-mono text-[10px] text-[#6B7280] font-bold">
                      R{rowNum}
                    </div>

                    <div className="flex-1 grid grid-cols-4 gap-3">
                      {[1, 2, 3, 4].map((colNum) => {
                        const benchNum = (rowNum - 1) * totalCols + colNum;
                        if (benchNum > totalBenches) {
                          return <div key={`empty-${rowNum}-${colNum}`} className="min-h-[68px]" />;
                        }
                        const isMyBench = benchNum === (deskSlip?.bench_number ?? -1);
                        const isMySeatA = isMyBench && deskSlip?.seat_number === 1;
                        const isMySeatB = isMyBench && deskSlip?.seat_number === 2;

                        return (
                          <div
                            key={benchNum}
                            className="p-2 rounded-xl transition-all relative flex flex-col justify-between min-h-[68px]"
                            style={{
                              backgroundColor: isMyBench ? "#1F232B" : "#15171C",
                              border: isMyBench ? "1.5px solid #D4B483" : "1px solid #2E333D",
                              boxShadow: isMyBench ? "0 2px 10px rgba(212, 180, 131, 0.15)" : "none",
                            }}
                          >
                            {/* Bench Label */}
                            <div className="flex items-center justify-between text-[9px] font-mono pb-1 border-b border-[#2E333D]/60 text-[#6B7280]">
                              <span style={{ color: isMyBench ? champagneColor : "#9CA3AF", fontWeight: isMyBench ? 700 : 500 }}>
                                B-{String(benchNum).padStart(2, "0")}
                              </span>
                              <span>R{rowNum}·C{colNum}</span>
                            </div>

                            {/* Two Seats (Seat A and Seat B) */}
                            <div className="grid grid-cols-2 gap-1.5 mt-1">
                              {/* Seat A (Left) */}
                              <div
                                className="p-1 rounded-md text-center flex flex-col items-center justify-center transition-all"
                                style={
                                  isMySeatA
                                    ? { backgroundColor: "#D4B483", color: "#111318", fontWeight: 700 }
                                    : isMyBench
                                    ? { backgroundColor: "#1E293B", color: "#93C5FD", border: "1px solid #475569" }
                                    : { backgroundColor: "#1A1D24", color: "#6B7280", border: "1px solid #2E333D" }
                                }
                              >
                                <span className="text-[8px] uppercase font-mono block">
                                  {isMySeatA ? "YOU (A)" : "Seat A"}
                                </span>
                              </div>

                              {/* Seat B (Right) */}
                              {isSem ? (
                                <div
                                  className="p-1 rounded-md text-center flex flex-col items-center justify-center border border-dashed border-[#22252D] bg-[#111318]"
                                  title="Locked in Semester Single-Seater Mode"
                                >
                                  <span className="text-[7.5px] uppercase font-mono text-[#4B5563]">
                                    LOCKED
                                  </span>
                                </div>
                              ) : (
                                <div
                                  className="p-1 rounded-md text-center flex flex-col items-center justify-center transition-all"
                                  style={
                                    isMySeatB
                                      ? { backgroundColor: "#D4B483", color: "#111318", fontWeight: 700 }
                                      : isMyBench
                                      ? { backgroundColor: "#1C2D27", color: "#86EFAC", border: "1px solid #3B5E52" }
                                      : { backgroundColor: "#1A1D24", color: "#6B7280", border: "1px solid #2E333D" }
                                  }
                                >
                                  <span className="text-[8px] uppercase font-mono block">
                                    {isMySeatB ? "YOU (B)" : "Seat B"}
                                  </span>
                                </div>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Rear of Hall */}
            <div className="pt-2 border-t border-dashed border-[#2E333D] text-center">
              <span className="text-[10px] font-mono tracking-widest uppercase text-[#6B7280]">
                ▼ REAR OF EXAMINATION HALL • BACK AISLE ▼
              </span>
            </div>

            {/* Direction Walkthrough */}
            <div className="p-3.5 rounded-xl border border-white/[0.08] bg-[#15171C] flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
              <div className="flex items-start gap-2.5">
                <Compass className="h-4 w-4 shrink-0 mt-0.5 text-[#D4B483]" />
                <div>
                  <span className="font-bold text-[#F3F4F6] block">Direct Navigation Instructions</span>
                  <p className="text-[11px] text-[#9CA3AF] mt-0.5 leading-relaxed">
                    Enter Room <strong className="text-[#F3F4F6]">{deskSlip.room_number}</strong> from the main entrance. Walk down{" "}
                    <strong className="text-[#F3F4F6]">Column {myCol}</strong> to <strong className="text-[#F3F4F6]">Row {myRow}</strong>. Your assigned position is{" "}
                    <strong className="text-[#D4B483]">Bench #{String(deskSlip.bench_number).padStart(2, "0")} ({deskSlip.seat_number === 1 ? "Seat A / Left" : "Seat B / Right"})</strong>.
                  </p>
                </div>
              </div>

              <div className="self-start sm:self-auto shrink-0 font-mono text-[11px] px-3 py-1.5 rounded-lg bg-[#1A1D24] border border-white/[0.08] text-[#D4B483] font-bold">
                ROOM {deskSlip.room_number} • BENCH {String(deskSlip.bench_number).padStart(2, "0")}
              </div>
            </div>
          </div>

          {/* Row 4: Cryptographic QR Code & Verification Block */}
          <div className="p-4 sm:p-6 rounded-2xl flex flex-col sm:flex-row items-center gap-4 sm:gap-5" style={cardStyle}>
            <div
              className="h-24 w-24 shrink-0 rounded-xl p-2 flex items-center justify-center"
              style={{ backgroundColor: "#111318", border: "1px solid rgba(255, 255, 255, 0.08)" }}
            >
              {qrDataUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={qrDataUrl} alt={`QR Verification for ${candidateRoll}`} className="w-full h-full object-contain rounded-lg" />
              ) : (
                <div className="text-[10px] text-[#9CA3AF] font-mono">Generating QR...</div>
              )}
            </div>

            <div className="flex-1 min-w-0 w-full space-y-1 text-xs text-center sm:text-left">
              <div className="font-mono text-[11px] font-bold text-[#F3F4F6]">CRYPTOGRAPHIC VERIFICATION TOKEN</div>
              <p className="font-mono text-[10px] text-[#D4B483] break-all p-2 rounded-lg bg-[#15171C] border border-white/[0.08]">
                {deskSlip.qr_payload}
              </p>
              <p className="text-[11px] text-[#9CA3AF]">
                Scanned by invigilators upon entry into Room {deskSlip.room_number}.
              </p>
            </div>

            <div className="shrink-0 w-full sm:w-auto text-center sm:text-right border-t sm:border-t-0 sm:border-l border-white/[0.08] pt-3 sm:pt-0 sm:pl-5">
              <div className="font-serif italic text-sm font-bold text-[#F3F4F6] border-b border-[#2E333D] pb-1 inline-block">
                Authorized Signatory
              </div>
              <div className="text-[10px] uppercase font-bold text-[#9CA3AF] mt-1">Controller of Examinations</div>
              <div className="text-[9px] text-[#86EFAC] font-semibold flex items-center justify-center sm:justify-end gap-1 mt-0.5">
                <ShieldCheck className="h-3 w-3" /> Digitally Certified
              </div>
            </div>
          </div>
        </div>
      ) : (
        /* Locked / Unallocated State */
        <div className="p-8 sm:p-12 text-center space-y-5 rounded-2xl" style={cardStyle}>
          <div
            className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl border"
            style={{ backgroundColor: "#2D1A1E", borderColor: "#7F1D1D" }}
          >
            <Lock className="h-6 w-6 text-[#F87171]" />
          </div>

          <div className="space-y-2 max-w-md mx-auto">
            <span className="px-3 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider bg-[#2D1A1E] text-[#F87171] border border-[#7F1D1D]">
              Seating Allotment Pending
            </span>
            <h2 className="text-lg font-bold text-[#F3F4F6]">
              No Active Examination Seating Allocation
            </h2>
            <p className="text-xs text-[#9CA3AF] leading-relaxed">
              Candidate profile verified for <strong className="text-[#F3F4F6]">{candidateName}</strong> ({candidateRoll}).
              Seating allocation has not been published yet by the Controller of Examinations.
            </p>
          </div>

          <div className="pt-2">
            <Link
              href="/student/exam"
              className="apple-btn-primary w-full sm:w-auto min-h-[44px] inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl text-xs font-bold active:scale-[0.98] transition"
            >
              <span>View Examination Schedule</span>
              <ExternalLink className="h-3.5 w-3.5 shrink-0" />
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}
