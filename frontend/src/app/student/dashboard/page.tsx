"use client";

import React, { useState, useEffect, useMemo } from "react";
import Link from "next/link";
import {
  Calendar,
  Clock,
  MapPin,
  Printer,
  Lock,
  ExternalLink,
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

export default function StudentDashboardPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const [allSlips, setAllSlips] = useState<ApiStudentDeskSlip[]>([]);
  const [selectedSlipIdx, setSelectedSlipIdx] = useState<number>(0);
  const [loading, setLoading] = useState(true);
  const [qrState, setQrState] = useState<{ payload: string; url: string }>({ payload: "", url: "" });
  const [nowMs, setNowMs] = useState<number | null>(null);

  const deskSlip = allSlips[selectedSlipIdx] ?? null;
  const qrDataUrl =
    deskSlip?.qr_payload && qrState.payload === deskSlip.qr_payload ? qrState.url : "";

  useEffect(() => {
    const syncTimer = window.setTimeout(() => setNowMs(Date.now()), 0);
    const id = setInterval(() => setNowMs(Date.now()), 60_000);
    return () => {
      window.clearTimeout(syncTimer);
      clearInterval(id);
    };
  }, []);

  useEffect(() => {
    const payload = deskSlip?.qr_payload;
    if (!payload) return;
    let active = true;
    import("qrcode")
      .then((mod) =>
        mod.default.toDataURL(payload, {
          width: 180,
          margin: 1,
          color: { dark: "#0F172A", light: "#FFFFFF" },
        })
      )
      .then((url) => {
        if (active) setQrState({ payload, url });
      })
      .catch((err) => console.error("QR generation failed", err));
    return () => {
      active = false;
    };
  }, [deskSlip?.qr_payload]);

  useEffect(() => {
    let cancelled = false;
    async function fetchDeskSlips() {
      try {
        const slips = await api.allocation.getMyDeskSlip();
        if (!cancelled) {
          setAllSlips(Array.isArray(slips) ? slips : []);
          setSelectedSlipIdx(0);
        }
      } catch (err) {
        if (!cancelled) {
          console.warn("Could not retrieve candidate desk slip:", err);
          setAllSlips([]);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void fetchDeskSlips();

    const handleNotif = () => {
      setLoading(true);
      void fetchDeskSlips();
    };
    window.addEventListener("gkce-notification-received", handleNotif);
    return () => {
      cancelled = true;
      window.removeEventListener("gkce-notification-received", handleNotif);
    };
  }, []);

  const handlePrint = () => {
    window.print();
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
    const ics = [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "PRODID:-//GKCE Exam Cell//Candidate Hall Pass//EN",
      "BEGIN:VEVENT",
      `UID:${uid}`,
      `DTSTAMP:${formatIcsUtc(new Date())}`,
      `DTSTART:${formatIcsUtc(start)}`,
      `DTEND:${formatIcsUtc(end)}`,
      `SUMMARY:${deskSlip.subject_code}: ${deskSlip.subject_name} (Room ${deskSlip.room_number})`,
      `LOCATION:Room ${deskSlip.room_number}, ${deskSlip.block}, ${formatFloor(deskSlip.floor)}, GKCE`,
      `DESCRIPTION:Candidate: ${deskSlip.student_name} (${deskSlip.roll_number}) | Bench ${String(deskSlip.bench_number).padStart(2, "0")} | ${seatSide}`,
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
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast({
      title: "Calendar Invite Downloaded",
      description: `Saved ${deskSlip.subject_code} exam reminder (.ics).`,
      variant: "success",
    });
  };

  const examCountdown = useMemo(() => {
    if (!deskSlip || nowMs === null) return null;
    const { start, end } = parseExamDateTime(deskSlip.exam_date, deskSlip.time_slot);
    if (!start) return null;
    const diffMs = start.getTime() - nowMs;
    const localNow = new Date(nowMs);
    const todayStr = `${localNow.getFullYear()}-${String(localNow.getMonth() + 1).padStart(2, "0")}-${String(localNow.getDate()).padStart(2, "0")}`;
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
    const prefix = deskSlip.exam_date === todayStr ? "Today • " : "";
    return {
      label: `${prefix}Starts in ${hours}h ${mins}m • Room ${deskSlip.room_number}`,
      tone: "soon" as const,
    };
  }, [deskSlip, nowMs]);

  const candidateRoll = deskSlip?.roll_number || user?.metadata?.rollNumber || "N/A";
  const candidateName = deskSlip?.student_name || user?.name || "Student";

  const myBenchNum = deskSlip?.bench_number || 0;
  const totalBenches = deskSlip?.total_benches || 24;
  const totalCols = 4;
  const totalRows = Math.max(1, Math.ceil(totalBenches / totalCols));
  const hallRows = useMemo(
    () => Array.from({ length: totalRows }, (_, i) => i + 1),
    [totalRows]
  );
  const myRow = deskSlip?.row_index || (myBenchNum > 0 ? Math.floor((myBenchNum - 1) / totalCols) + 1 : 1);
  const myCol = deskSlip?.col_index || (myBenchNum > 0 ? ((myBenchNum - 1) % totalCols) + 1 : 1);
  const isSem = deskSlip?.exam_type === "SEM";

  return (
    <div className="max-w-5xl mx-auto space-y-5 sm:space-y-6">
      {/* Top Action Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-1 print:hidden">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900">
            My Exam Hall Pass
          </h1>
          {examCountdown && (
            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold border max-w-full sm:whitespace-nowrap ${
                examCountdown.tone === "live"
                  ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                  : examCountdown.tone === "soon"
                  ? "bg-amber-50 text-amber-700 border-amber-200"
                  : examCountdown.tone === "upcoming"
                  ? "bg-blue-50 text-blue-700 border-blue-200"
                  : "bg-slate-100 text-slate-600 border-slate-200"
              }`}
            >
              <Clock className="h-3 w-3 shrink-0" />
              <span>{examCountdown.label}</span>
            </span>
          )}
        </div>

        {deskSlip && (
          <div className="flex flex-wrap sm:flex-nowrap items-center gap-2.5 w-full sm:w-auto shrink-0">
            <button
              type="button"
              onClick={handleDownloadIcs}
              className="apple-btn-secondary flex-1 sm:flex-initial flex items-center justify-center gap-1.5 px-3 sm:px-3.5 py-2.5 min-h-[44px] rounded-xl text-xs font-semibold active:scale-[0.98] transition whitespace-nowrap"
            >
              <CalendarPlus className="h-4 w-4 text-amber-700 shrink-0" />
              <span>Add to Calendar</span>
            </button>
            <button
              onClick={handlePrint}
              className="apple-btn-primary flex-1 sm:flex-initial flex items-center justify-center gap-2 px-4 py-2.5 min-h-[44px] rounded-xl text-xs font-bold active:scale-[0.98] transition whitespace-nowrap"
            >
              <Printer className="h-4 w-4 shrink-0" />
              <span>Print Hall Pass</span>
            </button>
          </div>
        )}
      </div>

      {/* Multi-Exam Switcher & Mid Timetable Summary */}
      {allSlips.length > 1 && (
        <div className="space-y-3 print:hidden">
          <div className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-2.5 p-2.5 sm:p-2 rounded-2xl bg-white border border-slate-200 shadow-xs overflow-x-auto">
            <span className="text-xs font-medium text-slate-600 px-2 shrink-0">Exams:</span>
            <div className="apple-segmented-group p-1 w-full sm:w-auto overflow-x-auto no-scrollbar">
              {allSlips.map((s, idx) => (
                <button
                  key={s.exam_id}
                  onClick={() => setSelectedSlipIdx(idx)}
                  className={`px-3 py-2 sm:py-1 min-h-[40px] sm:min-h-0 rounded-lg text-xs font-semibold active:scale-[0.98] transition-all shrink-0 whitespace-nowrap ${
                    selectedSlipIdx === idx ? "apple-segmented-item-active" : "apple-segmented-item-inactive"
                  }`}
                >
                  {s.subject_code} ({s.exam_date})
                </button>
              ))}
            </div>
          </div>

          {allSlips.some((s) => s.exam_type === "MID") && (
            <div className="rounded-2xl bg-white border border-slate-200 shadow-xs overflow-hidden">
              <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-slate-900">
                  Mid Exam Timetable &amp; Seat Summary
                </span>
                <span className="text-[11px] text-slate-500">
                  Tap any row to view its Digital Desk Slip
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="text-[11px] text-slate-500 border-b border-slate-100 bg-white">
                    <tr>
                      <th className="px-4 py-2 font-semibold">Date &amp; Time</th>
                      <th className="px-4 py-2 font-semibold">Subject</th>
                      <th className="px-4 py-2 font-semibold">Room</th>
                      <th className="px-4 py-2 font-semibold">Bench / Seat</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {allSlips.map((s, idx) => (
                      <tr
                        key={s.exam_id}
                        onClick={() => setSelectedSlipIdx(idx)}
                        className={`cursor-pointer transition ${
                          selectedSlipIdx === idx
                            ? "bg-amber-50/60 font-semibold"
                            : "hover:bg-slate-50"
                        }`}
                      >
                        <td className="px-4 py-2 whitespace-nowrap text-slate-700">
                          <span className="font-mono font-semibold">{s.exam_date}</span>
                          <span className="text-slate-500 ml-1.5 text-[11px]">{s.time_slot}</span>
                        </td>
                        <td className="px-4 py-2">
                          <span className="font-mono font-bold text-amber-700 mr-1.5">
                            {s.subject_code}
                          </span>
                          <span className="text-slate-700">{s.subject_name}</span>
                        </td>
                        <td className="px-4 py-2 whitespace-nowrap font-mono text-slate-900">
                          Room {s.room_number} ({s.block})
                        </td>
                        <td className="px-4 py-2 whitespace-nowrap font-mono text-slate-900">
                          Bench {s.bench_number} • Seat {s.seat_number}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {loading ? (
        <div className="p-16 text-center space-y-3 rounded-2xl bg-white border border-slate-200 shadow-sm">
          <div className="h-7 w-7 animate-spin rounded-full border-2 border-[#D4B483] border-t-transparent mx-auto" />
          <p className="text-xs text-slate-600">
            Loading hall pass for {candidateRoll}...
          </p>
        </div>
      ) : deskSlip ? (
        <div className="space-y-4">
          {/* Card 1: Unified Exam & Seat Hall Pass */}
          <div className="p-4 sm:p-6 rounded-2xl space-y-4 bg-white border border-slate-200 shadow-sm">
            {/* Exam Info Row */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-200 pb-3.5">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="px-2 py-0.5 rounded font-mono text-[11px] font-bold bg-slate-100 text-amber-700 border border-slate-300">
                    {deskSlip.subject_code}
                  </span>
                  <h2 className="text-base sm:text-lg font-bold text-slate-900 truncate">
                    {deskSlip.subject_name}
                  </h2>
                </div>
                <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600 mt-1.5">
                  <span className="flex items-center gap-1">
                    <Calendar className="h-3.5 w-3.5 text-amber-700 shrink-0" />
                    {deskSlip.exam_date}
                  </span>
                  <span className="flex items-center gap-1">
                    <Clock className="h-3.5 w-3.5 text-amber-700 shrink-0" />
                    {deskSlip.time_slot}
                  </span>
                  <span>
                    • {isSem ? "Semester (1/Bench)" : "Mid Exam (2/Bench)"}
                  </span>
                </div>
              </div>

              <span className="self-start sm:self-auto text-xs font-mono font-semibold text-slate-600 shrink-0">
                {candidateName} ({candidateRoll})
              </span>
            </div>

            {/* 4 Key Seat Coordinates + Compact Entry QR */}
            <div className="flex flex-col md:flex-row items-stretch gap-3">
              <div className="flex-1 grid grid-cols-2 sm:grid-cols-4 gap-2.5 sm:gap-3">
                {[
                  { label: "ROOM", value: deskSlip.room_number, sub: formatFloor(deskSlip.floor), isYou: false },
                  { label: "BLOCK", value: deskSlip.block, sub: "Main Campus", isYou: false },
                  { label: "BENCH", value: String(deskSlip.bench_number).padStart(2, "0"), sub: `Row ${myRow} · Col ${myCol}`, isYou: true },
                  { label: "SEAT", value: deskSlip.seat_number === 1 ? "A (Left)" : "B (Right)", sub: deskSlip.seat_label || "Assigned", isYou: true },
                ].map(({ label, value, sub, isYou }) => (
                  <div
                    key={label}
                    className={`p-3 rounded-xl text-center flex flex-col justify-center border ${
                      isYou
                        ? "bg-amber-50/70 border-[#D4B483]"
                        : "bg-slate-50 border-slate-200"
                    }`}
                  >
                    <span className="text-[10px] font-bold uppercase tracking-wider block text-slate-500">
                      {label}
                    </span>
                    <div
                      className={`text-xl sm:text-2xl font-bold font-mono my-0.5 ${
                        isYou ? "text-amber-700" : "text-slate-900"
                      }`}
                    >
                      {value}
                    </div>
                    <span className="text-[10px] text-slate-600">{sub}</span>
                  </div>
                ))}
              </div>

              {qrDataUrl && (
                <div className="md:w-28 shrink-0 rounded-xl p-2 flex md:flex-col items-center justify-center gap-1.5 bg-slate-50 border border-slate-200">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={qrDataUrl} alt={`QR Pass for ${candidateRoll}`} className="h-20 w-20 object-contain rounded" />
                  <span className="text-[10px] font-mono text-slate-500">Entry QR</span>
                </div>
              )}
            </div>
          </div>

          {/* Card 2: 2D Visual Seating Grid */}
          <div className="p-4 sm:p-6 rounded-2xl space-y-4 bg-white border border-slate-200 shadow-sm">
            {/* Floorplan Header */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 pb-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <MapPin className="h-4 w-4 text-amber-700 shrink-0" />
                <div className="min-w-0">
                  <h3 className="text-sm sm:text-base font-bold text-slate-900 uppercase">
                    Room {deskSlip.room_number} Seat Map ({deskSlip.block})
                  </h3>
                  <p className="text-xs text-slate-600">
                    <strong className="text-amber-700">
                      Bench {String(deskSlip.bench_number).padStart(2, "0")} ({deskSlip.seat_number === 1 ? "Seat A" : "Seat B"})
                    </strong>
                  </p>
                </div>
              </div>

              {/* Legend */}
              <div className="flex flex-wrap items-center gap-2 text-[10px]">
                <span className="flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-amber-50 border border-[#D4B483] text-amber-700 font-bold whitespace-nowrap">
                  <span className="h-2 w-2 rounded-full bg-amber-600 shrink-0" /> Your Seat
                </span>
                {isSem && (
                  <span className="flex items-center gap-1.5 px-2 py-1 rounded-md bg-slate-100 border border-dashed border-slate-300 text-slate-500 whitespace-nowrap">
                    Locked (Sem)
                  </span>
                )}
              </div>
            </div>

            {/* Blackboard / Invigilator Podium Front Header */}
            <div className="rounded-xl border border-slate-200 p-2 text-center bg-slate-50">
              <div className="text-[11px] font-mono font-bold tracking-widest text-amber-700 uppercase">
                ▲ BLACKBOARD / INVIGILATOR DESK (FRONT) ▲
              </div>
            </div>

            {/* 2D Grid */}
            <div className="w-full overflow-x-auto pb-2 no-scrollbar">
              <div className="min-w-[620px] space-y-2.5">
                <div className="flex items-center gap-2 text-center text-[10px] font-mono text-slate-500">
                  <div className="w-8 shrink-0">ROW</div>
                  <div className="flex-1 grid grid-cols-4 gap-3">
                    {[1, 2, 3, 4].map((c) => (
                      <div key={c} className="py-1 rounded bg-slate-50 border border-slate-200">
                        Column {c}
                      </div>
                    ))}
                  </div>
                </div>

                {hallRows.map((rowNum) => (
                  <div key={rowNum} className="flex items-stretch gap-2">
                    <div className="w-8 shrink-0 flex items-center justify-center font-mono text-[10px] text-slate-500 font-bold">
                      R{rowNum}
                    </div>

                    <div className="flex-1 grid grid-cols-4 gap-3">
                      {[1, 2, 3, 4].map((colNum) => {
                        const benchNum = (rowNum - 1) * totalCols + colNum;
                        if (benchNum > totalBenches) {
                          return <div key={`empty-${rowNum}-${colNum}`} className="min-h-[68px]" />;
                        }
                        const isMyBench = benchNum === myBenchNum;
                        const isMySeatA = isMyBench && deskSlip?.seat_number === 1;
                        const isMySeatB = isMyBench && deskSlip?.seat_number === 2;

                        return (
                          <div
                            key={benchNum}
                            className={`p-2 rounded-xl transition-all relative flex flex-col justify-between min-h-[68px] border ${
                              isMyBench
                                ? "bg-amber-50/70 border-[#D4B483] shadow-sm ring-1 ring-[#D4B483]/40"
                                : "bg-slate-50 border-slate-200"
                            }`}
                          >
                            <div className="flex items-center justify-between text-[9px] font-mono pb-1 border-b border-slate-200 text-slate-500">
                              <span className={isMyBench ? "text-amber-700 font-bold" : "font-medium"}>
                                B-{String(benchNum).padStart(2, "0")}
                              </span>
                              <span>R{rowNum}·C{colNum}</span>
                            </div>

                            <div className="grid grid-cols-2 gap-1.5 mt-1">
                              <div
                                className={`p-1 rounded-md text-center flex flex-col items-center justify-center transition-all ${
                                  isMySeatA
                                    ? "bg-amber-600 text-white font-bold"
                                    : isMyBench
                                    ? "bg-blue-50 text-blue-700 border border-blue-200"
                                    : "bg-white text-slate-500 border border-slate-200"
                                }`}
                              >
                                <span className="text-[8px] uppercase font-mono block">
                                  {isMySeatA ? "YOU (A)" : "Seat A"}
                                </span>
                              </div>

                              {isSem ? (
                                <div
                                  className="p-1 rounded-md text-center flex flex-col items-center justify-center border border-dashed border-slate-300 bg-slate-100"
                                  title="Locked in Semester Single-Seater Mode"
                                >
                                  <span className="text-[7.5px] uppercase font-mono text-slate-400">
                                    LOCKED
                                  </span>
                                </div>
                              ) : (
                                <div
                                  className={`p-1 rounded-md text-center flex flex-col items-center justify-center transition-all ${
                                    isMySeatB
                                      ? "bg-amber-600 text-white font-bold"
                                      : isMyBench
                                      ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                                      : "bg-white text-slate-500 border border-slate-200"
                                  }`}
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
          </div>
        </div>
      ) : (
        /* Locked / Unallocated State */
        <div className="p-8 sm:p-12 text-center space-y-5 rounded-2xl bg-white border border-slate-200 shadow-sm">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl border bg-rose-50 border-rose-200">
            <Lock className="h-6 w-6 text-rose-600" />
          </div>

          <div className="space-y-2 max-w-md mx-auto">
            <span className="px-3 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider bg-rose-50 text-rose-600 border border-rose-200">
              Allocation Pending
            </span>
            <h2 className="text-lg font-bold text-slate-900">
              No Active Seating Allocation
            </h2>
            <p className="text-xs text-slate-600 leading-relaxed">
              No seating allocation published yet for <strong className="text-slate-900">{candidateName}</strong> ({candidateRoll}).
            </p>
          </div>

          <div className="pt-1">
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
