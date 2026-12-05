"use client";

import React, { useState, useEffect } from "react";
import {
  Sliders,
  Building,
  Save,
  CheckCircle2,
  Layers,
  Database,
  RefreshCw,
  Trash2,
  AlertTriangle,
  Loader2,
} from "lucide-react";
import { api } from "@/lib/api";

export default function RootSettingsPage() {
  const [saved, setSaved] = useState(false);
  const [dbStatus, setDbStatus] = useState<{
    database_type: string;
    is_neon: boolean;
    is_connected: boolean;
    latency_ms: number;
    records_summary: Record<string, number>;
  } | null>(null);
  const [dbLoading, setDbLoading] = useState(true);
  const [purging, setPurging] = useState(false);
  const [isPurgeConfirmOpen, setIsPurgeConfirmOpen] = useState(false);
  const [purgeMsg, setPurgeMsg] = useState("");

  const [settings, setSettings] = useState({
    collegeName: "Gokula Krishna College of Engineering",
    academicYear: "2026-2027 (Fall / Odd)",
    defaultBenchesPerRoom: 24,
    defaultSeatsPerBench: 2,
    strictBranchMixing: true,
    allowSameBranchFallback: true,
    bufferTimeMinutes: 15,
  });

  const loadDbStatus = async () => {
    setDbLoading(true);
    try {
      const res = await api.system.getStatus();
      setDbStatus(res);
    } catch (err) {
      console.error("Failed to load DB status:", err);
    } finally {
      setDbLoading(false);
    }
  };

  useEffect(() => {
    let active = true;
    async function initDbStatus() {
      try {
        const res = await api.system.getStatus();
        if (active) setDbStatus(res);
      } catch (err) {
        console.error("Failed to load DB status:", err);
      } finally {
        if (active) setDbLoading(false);
      }
    }
    initDbStatus();
    return () => {
      active = false;
    };
  }, []);

  const handlePurgeData = () => {
    setIsPurgeConfirmOpen(true);
  };

  const executePurgeData = async () => {
    setIsPurgeConfirmOpen(false);
    setPurging(true);
    setPurgeMsg("");
    try {
      const res = await api.system.clearData();
      setPurgeMsg(res.message || "Data purged successfully.");
      await loadDbStatus();
      window.dispatchEvent(new CustomEvent('gkce-notification-received', {
        detail: { title: "Purge Complete", body: res.message || "Demo data purged successfully." }
      }));
    } catch (err) {
      window.dispatchEvent(new CustomEvent('gkce-notification-received', {
        detail: { title: 'Notice', body: `Purge failed: ${err instanceof Error ? err.message : "Unknown error"}` }
      }));
    } finally {
      setPurging(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setSaved(true);
    setTimeout(() => setSaved(false), 3000);
  };

  return (
    <div className="space-y-6 max-w-4xl">
      {/* Header */}
      <div>
        <div className="flex flex-wrap items-center gap-2.5">
          <h1 className="text-2xl font-black tracking-tight text-[#F3F4F6]">
            System &amp; Examination Settings
          </h1>
          <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-[#232730] text-[#9CA3AF] border border-[#2E333D] shadow-2xs whitespace-nowrap shrink-0">
            Global Config
          </span>
        </div>
        <p className="text-xs text-[#9CA3AF] mt-1">
          Configure default room capacity assumptions, branch-mixing constraints, and institutional profile.
        </p>
      </div>

      <form onSubmit={handleSubmit} className="space-y-6">
        {/* Branch Mixing Algorithm Configuration */}
        <div className="apple-glass-card squircle-2xl p-6 sm:p-7 shadow-sm space-y-5">
          <div className="flex items-center gap-2.5 pb-3 border-b border-[#2E333D]">
            <div className="h-8 w-8 rounded-xl bg-[#232730] text-[#D4B483] flex items-center justify-center border border-[#3F4756] shrink-0">
              <Sliders className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-[#F3F4F6]">
                Branch-Mixing Algorithm Rules
              </h2>
              <p className="text-[11px] text-[#9CA3AF]">Institutional anti-cheating separation constraints</p>
            </div>
          </div>

          <div className="space-y-3.5 text-xs">
            <div className="flex items-start sm:items-center justify-between gap-4 p-4 rounded-2xl bg-[#1A1D24] backdrop-blur-md border border-[#2E333D] shadow-2xs hover:border-[#3F4756] transition">
              <div className="min-w-0">
                <span className="font-bold text-[#F3F4F6] block">
                  Enforce Alternate Branch Pairing
                </span>
                <span className="text-[11px] text-[#9CA3AF] leading-relaxed block mt-0.5">
                  Prefer pairing CSE + ECE, CSE + EEE on the same physical bench over same-department students.
                </span>
              </div>
              <input
                type="checkbox"
                checked={settings.strictBranchMixing}
                onChange={(e) =>
                  setSettings({ ...settings, strictBranchMixing: e.target.checked })
                }
                className="h-4.5 w-4.5 shrink-0 mt-0.5 sm:mt-0 rounded-md text-[#D4B483] focus:ring-[#D4B483]/20 focus:border-[#D4B483] border-[#3F4756]"
              />
            </div>

            <div className="flex items-start sm:items-center justify-between gap-4 p-4 rounded-2xl bg-[#1A1D24] backdrop-blur-md border border-[#2E333D] shadow-2xs hover:border-[#3F4756] transition">
              <div className="min-w-0">
                <span className="font-bold text-[#F3F4F6] block">
                  Allow Same-Branch Fallback with Warning
                </span>
                <span className="text-[11px] text-[#9CA3AF] leading-relaxed block mt-0.5">
                  If student distribution has branch count parity imbalance, pair same branch on leftover benches instead of failing.
                </span>
              </div>
              <input
                type="checkbox"
                checked={settings.allowSameBranchFallback}
                onChange={(e) =>
                  setSettings({
                    ...settings,
                    allowSameBranchFallback: e.target.checked,
                  })
                }
                className="h-4.5 w-4.5 shrink-0 mt-0.5 sm:mt-0 rounded-md text-[#D4B483] focus:ring-[#D4B483]/20 focus:border-[#D4B483] border-[#3F4756]"
              />
            </div>
          </div>
        </div>

        {/* Room & Bench Defaults */}
        <div className="apple-glass-card squircle-2xl p-6 sm:p-7 shadow-sm space-y-5">
          <div className="flex items-center gap-2.5 pb-3 border-b border-[#2E333D]">
            <div className="h-8 w-8 rounded-xl bg-[#1C2D27] text-[#86EFAC] flex items-center justify-center border border-emerald-500/20 shrink-0">
              <Layers className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-[#F3F4F6]">
                Default Room &amp; Bench Standards
              </h2>
              <p className="text-[11px] text-[#9CA3AF]">Hall geometry &amp; candidate bench density</p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
            <div className="min-w-0">
              <label className="font-semibold text-[#9CA3AF] block mb-1.5 tracking-tight">
                Default Benches per Room
              </label>
              <input
                type="number"
                min={1}
                max={100}
                value={settings.defaultBenchesPerRoom}
                onChange={(e) =>
                  setSettings({
                    ...settings,
                    defaultBenchesPerRoom: Number(e.target.value),
                  })
                }
                className="w-full px-3.5 py-2.5 rounded-2xl border border-[#2E333D] bg-[#1A1D24] backdrop-blur-md focus:bg-[#1A1D24] text-[#F3F4F6] focus:outline-none focus:ring-2 focus:ring-[#D4B483]/20 focus:border-[#D4B483] font-medium shadow-2xs transition"
              />
              <span className="text-[10.5px] text-[#6B7280] mt-1 block">
                Standard college configuration: 32 benches / 64 seats
              </span>
            </div>

            <div className="min-w-0">
              <label className="font-semibold text-[#9CA3AF] block mb-1.5 tracking-tight">
                Students per Bench (Seats)
              </label>
              <input
                type="number"
                min={1}
                max={4}
                value={settings.defaultSeatsPerBench}
                onChange={(e) =>
                  setSettings({
                    ...settings,
                    defaultSeatsPerBench: Number(e.target.value),
                  })
                }
                className="w-full px-3.5 py-2.5 rounded-2xl border border-[#2E333D] bg-[#1A1D24] backdrop-blur-md focus:bg-[#1A1D24] text-[#F3F4F6] focus:outline-none focus:ring-2 focus:ring-[#D4B483]/20 focus:border-[#D4B483] font-medium shadow-2xs transition"
              />
              <span className="text-[10.5px] text-[#6B7280] mt-1 block">
                Standard bench capacity: 2 students (Seat 01 &amp; Seat 02)
              </span>
            </div>
          </div>

          <div className="p-3.5 bg-[#232730] rounded-2xl border border-[#3F4756] text-xs text-[#F3F4F6] flex flex-wrap items-center justify-between gap-2">
            <span>Standard Default Room Capacity:</span>
            <strong className="font-mono text-sm text-[#D4B483] whitespace-nowrap shrink-0">
              {settings.defaultBenchesPerRoom * settings.defaultSeatsPerBench} Students
            </strong>
          </div>
        </div>

        {/* Institution Details */}
        <div className="apple-glass-card squircle-2xl p-6 sm:p-7 shadow-sm space-y-5">
          <div className="flex items-center gap-2.5 pb-3 border-b border-[#2E333D]">
            <div className="h-8 w-8 rounded-xl bg-[#262130] text-[#D8B4FE] flex items-center justify-center border border-[#554869] shrink-0">
              <Building className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-[#F3F4F6]">
                Institution Profile &amp; Academic Session
              </h2>
              <p className="text-[11px] text-[#9CA3AF]">Institutional identification for reports &amp; slips</p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
            <div className="min-w-0">
              <label className="font-semibold text-[#9CA3AF] block mb-1.5 tracking-tight">
                College / Institution Name
              </label>
              <input
                type="text"
                value={settings.collegeName}
                onChange={(e) =>
                  setSettings({ ...settings, collegeName: e.target.value })
                }
                className="w-full px-3.5 py-2.5 rounded-2xl border border-[#2E333D] bg-[#1A1D24] backdrop-blur-md focus:bg-[#1A1D24] text-[#F3F4F6] focus:outline-none focus:ring-2 focus:ring-[#D4B483]/20 focus:border-[#D4B483] font-medium shadow-2xs transition"
              />
            </div>

            <div className="min-w-0">
              <label className="font-semibold text-[#9CA3AF] block mb-1.5 tracking-tight">
                Current Academic Session
              </label>
              <input
                type="text"
                value={settings.academicYear}
                onChange={(e) =>
                  setSettings({ ...settings, academicYear: e.target.value })
                }
                className="w-full px-3.5 py-2.5 rounded-2xl border border-[#2E333D] bg-[#1A1D24] backdrop-blur-md focus:bg-[#1A1D24] text-[#F3F4F6] focus:outline-none focus:ring-2 focus:ring-[#D4B483]/20 focus:border-[#D4B483] font-medium shadow-2xs transition"
              />
            </div>
          </div>
        </div>

        {/* Database & Storage Status */}
        <div className="apple-glass-card squircle-2xl p-6 sm:p-7 shadow-sm space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[#2E333D]">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="h-8 w-8 rounded-xl bg-[#1E293B] text-[#93C5FD] flex items-center justify-center border border-[#475569] shrink-0">
                <Database className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <h2 className="text-sm font-bold text-[#F3F4F6]">
                  Database &amp; Cloud Storage Status
                </h2>
                <p className="text-[11px] text-[#9CA3AF]">Live persistence telemetry and record counters</p>
              </div>
            </div>
            <button
              type="button"
              onClick={loadDbStatus}
              disabled={dbLoading}
              className="apple-btn-secondary h-9 flex items-center gap-1.5 px-3 rounded-xl text-xs font-semibold text-[#D4B483] hover:text-[#D4B483] transition whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`h-3.5 w-3.5 shrink-0 ${dbLoading ? "animate-spin" : ""}`} />
              <span>Refresh</span>
            </button>
          </div>

          <div className="space-y-3.5 text-xs">
            <div className="flex flex-wrap items-center justify-between p-4 rounded-2xl bg-[#1A1D24] backdrop-blur-md border border-[#2E333D] gap-2 shadow-2xs">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-bold text-[#F3F4F6]">Engine / Cloud:</span>
                  <span className="font-mono text-[#9CA3AF] bg-[#1A1D24] px-2.5 py-0.5 rounded-lg border border-[#2E333D] shadow-2xs whitespace-nowrap">
                    {dbStatus?.database_type || "Detecting..."}
                  </span>
                </div>
                <div className="text-[11px] text-[#9CA3AF] mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span>
                    Status:{" "}
                    <strong className={dbStatus?.is_connected ? "text-[#86EFAC]" : "text-[#FDA4AF]"}>
                      {dbStatus?.is_connected ? "● Connected & Healthy" : "○ Disconnected"}
                    </strong>
                  </span>
                  {dbStatus?.latency_ms !== undefined && dbStatus.latency_ms > 0 && (
                    <span>Latency: <strong>{dbStatus.latency_ms} ms</strong></span>
                  )}
                </div>
              </div>
            </div>

            {/* Current Record Counts */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-1 text-center">
              <div className="p-3 rounded-2xl bg-[#1A1D24] backdrop-blur-md border border-[#2E333D] shadow-2xs min-w-0">
                <span className="text-[10px] text-[#6B7280] font-bold block uppercase tracking-wider truncate">Students</span>
                <span className="text-lg font-black text-[#F3F4F6] font-mono mt-0.5 block">{dbStatus?.records_summary?.students ?? 0}</span>
              </div>
              <div className="p-3 rounded-2xl bg-[#1A1D24] backdrop-blur-md border border-[#2E333D] shadow-2xs min-w-0">
                <span className="text-[10px] text-[#6B7280] font-bold block uppercase tracking-wider truncate">Invigilators</span>
                <span className="text-lg font-black text-[#F3F4F6] font-mono mt-0.5 block">{dbStatus?.records_summary?.invigilators ?? 0}</span>
              </div>
              <div className="p-3 rounded-2xl bg-[#1A1D24] backdrop-blur-md border border-[#2E333D] shadow-2xs min-w-0">
                <span className="text-[10px] text-[#6B7280] font-bold block uppercase tracking-wider truncate">Rooms</span>
                <span className="text-lg font-black text-[#F3F4F6] font-mono mt-0.5 block">{dbStatus?.records_summary?.rooms ?? 0}</span>
              </div>
              <div className="p-3 rounded-2xl bg-[#1A1D24] backdrop-blur-md border border-[#2E333D] shadow-2xs min-w-0">
                <span className="text-[10px] text-[#6B7280] font-bold block uppercase tracking-wider truncate">Scheduled Exams</span>
                <span className="text-lg font-black text-[#F3F4F6] font-mono mt-0.5 block">{dbStatus?.records_summary?.exams ?? 0}</span>
              </div>
            </div>

            {/* Maintenance & Reset Action */}
            <div className="p-4 rounded-2xl bg-[#2D1A1E]/80 border border-[#7F1D1D] backdrop-blur-md flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-2xs">
              <div className="space-y-0.5 min-w-0">
                <div className="flex items-center gap-1.5 text-[#FDA4AF] font-bold text-xs">
                  <AlertTriangle className="h-3.5 w-3.5 text-[#FDA4AF] shrink-0" />
                  <span>Purge Demonstration Data</span>
                </div>
                <p className="text-[11px] text-[#FDA4AF] leading-relaxed">
                  Clears all test students, invigilators, rooms, and allocations. Preserves the Root Admin account and institutional departments.
                </p>
              </div>
              <button
                type="button"
                onClick={handlePurgeData}
                disabled={purging}
                className="apple-btn-destructive h-9 px-4 rounded-xl text-xs font-semibold shadow-xs transition flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50"
              >
                {purging ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
                ) : (
                  <Trash2 className="h-3.5 w-3.5 shrink-0" />
                )}
                <span>Clear Demo Data</span>
              </button>
            </div>

            {purgeMsg && (
              <div className="p-3 rounded-2xl bg-[#1C2D27] border border-[#3B5E52] text-[#86EFAC] text-xs flex items-center gap-2 shadow-2xs">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-[#86EFAC]" />
                <span className="font-medium">{purgeMsg}</span>
              </div>
            )}
          </div>
        </div>

        {saved && (
          <div className="p-3.5 bg-[#1C2D27] border border-[#3B5E52] text-[#86EFAC] rounded-2xl text-xs flex items-center gap-2 font-semibold shadow-2xs animate-in fade-in duration-200">
            <CheckCircle2 className="h-4 w-4 text-[#86EFAC] shrink-0" />
            <span>Settings saved successfully!</span>
          </div>
        )}

        <div className="flex justify-end pt-2">
          <button
            type="submit"
            className="apple-btn-primary h-10 w-full sm:w-auto flex items-center justify-center gap-2 px-6 rounded-2xl text-xs font-semibold shadow-sm transition touch-target whitespace-nowrap"
          >
            <Save className="h-4 w-4 shrink-0" />
            <span>Save Configuration</span>
          </button>
        </div>
      </form>
    
      {/* Purge Demo Data Confirmation Modal */}
      {isPurgeConfirmOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-xs animate-fade-in">
          <div className="w-full max-w-md bg-[#1A1D24] border border-[#2E333D] rounded-2xl p-6 shadow-2xl space-y-4 animate-scale-in">
            <div className="flex items-start gap-3 text-[#FDA4AF]">
              <div className="p-2.5 rounded-xl bg-[#2D1A1E] border border-[#7F1D1D] shrink-0">
                <Trash2 className="h-5 w-5 text-[#FDA4AF]" />
              </div>
              <div className="min-w-0">
                <h3 className="font-bold text-sm text-[#F3F4F6]">Danger: Purge Demo Data</h3>
                <p className="text-xs text-[#9CA3AF]">This will permanently wipe demo records.</p>
              </div>
            </div>

            <p className="text-xs text-[#9CA3AF]">
              Are you sure you want to purge all demo data (students, invigilators, allocations)? This cannot be undone.
            </p>

            <div className="pt-2 flex justify-end gap-2 text-xs">
              <button
                type="button"
                onClick={() => setIsPurgeConfirmOpen(false)}
                className="apple-btn-secondary h-9 px-4 font-medium whitespace-nowrap"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={executePurgeData}
                disabled={purging}
                className="h-9 px-4 rounded-xl bg-[#2D1A1E] text-[#FDA4AF] border border-[#7F1D1D] hover:bg-[#3D2228] hover:text-[#F87171] font-semibold shadow-xs flex items-center gap-1.5 whitespace-nowrap transition"
              >
                <Trash2 className="h-3.5 w-3.5 shrink-0" />
                <span>Confirm Purge</span>
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}