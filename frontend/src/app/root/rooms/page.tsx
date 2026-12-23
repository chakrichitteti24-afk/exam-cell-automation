"use client";

import React, { useState, useEffect } from "react";
import dynamic from "next/dynamic";
import {
  Plus,
  Sliders,
  Trash2,
  X,
  Eye,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Search,
  Building2,
  Armchair,
  Layers,
  Sparkles,
  CheckSquare,
  Square,
  Printer,
  DoorOpen,
  Compass,
  UploadCloud,
  FileSpreadsheet,
} from "lucide-react";
import { api, ApiRoom } from "@/lib/api";
import { Room } from "@/types";
import {
  ImportAttributeSpec,
  triggerBlobDownload,
  validateNoFormulaPrefix,
} from "@/components/import/BulkImportModal";

const ROOM_JSON_WRAPPER_KEYS = ["rooms", "halls", "records", "data", "items", "results"];

const validateOptionalStrictInt = (
  val: string,
  label: string,
  minVal: number,
  maxVal: number
): string | null => {
  if (!val) return null;
  const num = Number(val);
  if (!Number.isFinite(num) || !Number.isInteger(num)) {
    return `Invalid ${label} '${val}' (must be a whole number ${minVal}-${maxVal}).`;
  }
  if (num < minVal || num > maxVal) {
    return `${label} (${num}) must be between ${minVal} and ${maxVal}.`;
  }
  return null;
};

const ROOM_IMPORT_ATTRIBUTES: ImportAttributeSpec[] = [
  {
    key: "room_number",
    label: "Room Number",
    required: true,
    aliases: [
      "room_number",
      "roomnumber",
      "room_no",
      "roomno",
      "room",
      "hall",
      "hall_no",
      "hallno",
      "hall_number",
      "hallnumber",
    ],
    validateCell: (v) => validateNoFormulaPrefix(v, "Room Number"),
  },
  {
    key: "block",
    label: "Block / Building",
    required: false,
    hint: 'Defaults to "Block A".',
    aliases: ["block", "building", "wing"],
  },
  {
    key: "floor",
    label: "Floor",
    required: false,
    hint: 'Defaults to "1st Floor". Numeric values like 2 auto-format to "2nd Floor".',
    aliases: ["floor", "level"],
  },
  {
    key: "total_benches",
    label: "Total Benches",
    required: false,
    hint: "Defaults to 24 (whole number 1-100).",
    aliases: ["total_benches", "totalbenches", "benches", "bench_count"],
    validateCell: (v) => validateOptionalStrictInt(v, "total_benches", 1, 100),
  },
  {
    key: "seats_per_bench",
    label: "Seats per Bench",
    required: false,
    hint: "Defaults to 2 (whole number 1-4).",
    aliases: ["seats_per_bench", "seatsperbench", "seats"],
    validateCell: (v) => validateOptionalStrictInt(v, "seats_per_bench", 1, 4),
  },
  {
    key: "status",
    label: "Status",
    required: false,
    hint: "Defaults to AVAILABLE (AVAILABLE, MAINTENANCE, or UNAVAILABLE).",
    aliases: ["status"],
    validateCell: (v) => {
      if (!v) return null;
      const upper = v.trim().toUpperCase();
      if (!["AVAILABLE", "MAINTENANCE", "UNAVAILABLE"].includes(upper)) {
        return `Invalid status '${v}' (expected AVAILABLE, MAINTENANCE, or UNAVAILABLE).`;
      }
      return null;
    },
  },
];

const BulkImportModal = dynamic(
  () => import("@/components/import/BulkImportModal").then((mod) => mod.BulkImportModal),
  { ssr: false }
);
import { useToast } from "@/components/ui/ToastProvider";

export default function RootRoomsPage() {
  const { toast } = useToast();
  const [rooms, setRooms] = useState<Room[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedBlock, setSelectedBlock] = useState("ALL");
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [previewRoom, setPreviewRoom] = useState<Room | null>(null);
  const [deleteConfirmRoom, setDeleteConfirmRoom] = useState<Room | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [formError, setFormError] = useState("");
  const [actionSuccess, setActionSuccess] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  // ── Bulk select state ──────────────────────────────────────────────────────
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [isBulkDeleteOpen, setIsBulkDeleteOpen] = useState(false);
  const [bulkDeleting, setBulkDeleting] = useState(false);

  // ── Import & Export state ──────────────────────────────────────────────────
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);
  const [isExportingXlsx, setIsExportingXlsx] = useState(false);

  const handleExportRoomsXlsx = async () => {
    if (isExportingXlsx) return;
    setIsExportingXlsx(true);
    try {
      const blob = await api.rooms.exportXlsx();
      triggerBlobDownload(blob, `gkce_rooms_${new Date().toISOString().slice(0, 10)}.xlsx`);
    } catch (err: unknown) {
      toast({
        variant: "error",
        title: "Export Failed",
        description: err instanceof Error ? err.message : "Could not export examination halls to Excel.",
      });
    } finally {
      setIsExportingXlsx(false);
    }
  };

  const [formData, setFormData] = useState({
    roomNumber: "",
    block: "Block A",
    floor: 1,
    benchCount: 24,
    seatsPerBench: 2,
  });

  const loadRooms = async (showSpinner = true) => {
    if (showSpinner) setLoading(true);
    try {
      const data: ApiRoom[] = await api.rooms.list();
      const mapped: Room[] = data.map((r) => ({
        id: String(r.id),
        roomNumber: r.room_number,
        block: r.block,
        floor: r.floor,
        benchCount: r.total_benches,
        seatsPerBench: r.seats_per_bench,
        capacity: r.total_benches * r.seats_per_bench,
        isActive: r.status === "AVAILABLE",
      }));
      setRooms(mapped);
    } catch (err) {
      console.error("Failed to load rooms:", err);
    } finally {
      if (showSpinner) setLoading(false);
    }
  };

  useEffect(() => {
    let ignore = false;
    async function init() {
      try {
        const data: ApiRoom[] = await api.rooms.list();
        if (!ignore) {
          const mapped: Room[] = data.map((r) => ({
            id: String(r.id),
            roomNumber: r.room_number,
            block: r.block,
            floor: r.floor,
            benchCount: r.total_benches,
            seatsPerBench: r.seats_per_bench,
            capacity: r.total_benches * r.seats_per_bench,
            isActive: r.status === "AVAILABLE",
          }));
          setRooms(mapped);
          setLoading(false);
        }
      } catch (err) {
        console.error("Failed to load rooms:", err);
        if (!ignore) setLoading(false);
      }
    }
    init();
    return () => {
      ignore = true;
    };
  }, []);

  const formatBlock = (block?: string) => {
    if (!block) return "Block A";
    if (block.length <= 2) return `Block ${block}`;
    return block;
  };

  // Summary Metrics
  const totalHalls = rooms.length;
  const totalBenches = rooms.reduce((acc, r) => acc + r.benchCount, 0);
  const totalCapacity = rooms.reduce((acc, r) => acc + r.capacity, 0);
  const availableBlocks = Array.from(
    new Set(rooms.map((r) => formatBlock(r.block)))
  ).sort();

  // Filtered Rooms
  const filteredRooms = rooms.filter((r) => {
    const q = searchQuery.toLowerCase().trim();
    const matchesSearch =
      !q ||
      r.roomNumber.toLowerCase().includes(q) ||
      r.block.toLowerCase().includes(q) ||
      String(r.floor).toLowerCase().includes(q);

    const blockFormatted = formatBlock(r.block);
    const matchesBlock = selectedBlock === "ALL" || blockFormatted === selectedBlock;

    return matchesSearch && matchesBlock;
  });

  const handleAddRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanNumber = formData.roomNumber.trim();
    if (!cleanNumber) {
      setFormError("Room number is required.");
      return;
    }

    setIsSubmitting(true);
    setFormError("");
    setActionSuccess("");

    try {
      await api.rooms.create({
        room_number: cleanNumber,
        block: formData.block.trim() || "Block A",
        floor: Number(formData.floor),
        total_benches: Number(formData.benchCount) || 24,
        seats_per_bench: Number(formData.seatsPerBench) || 2,
        status: "AVAILABLE",
      });

      setIsAddModalOpen(false);
      setActionSuccess(`Examination Hall Room ${cleanNumber} created successfully.`);
      setFormData({
        roomNumber: "",
        block: "Block A",
        floor: 1,
        benchCount: 24,
        seatsPerBench: 2,
      });
      await loadRooms();
    } catch (err: unknown) {
      setFormError(err instanceof Error ? err.message : "Failed to create examination room.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDeleteRoom = async (room: Room) => {
    setDeletingId(room.id);
    setFormError("");
    setActionSuccess("");

    try {
      await api.rooms.delete(Number(room.id));
      setDeleteConfirmRoom(null);
      setActionSuccess(`Examination Hall Room ${room.roomNumber} and all its physical benches were permanently deleted.`);
      await loadRooms();
    } catch (err: unknown) {
      setFormError(err instanceof Error ? err.message : "Failed to delete examination room.");
    } finally {
      setDeletingId(null);
    }
  };

  // ── Bulk select helpers ────────────────────────────────────────────────────
  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const allFilteredSelected =
    filteredRooms.length > 0 &&
    filteredRooms.every((r) => selectedIds.has(r.id));

  const toggleSelectAll = () => {
    if (allFilteredSelected) {
      setSelectedIds((prev) => {
        const next = new Set(prev);
        filteredRooms.forEach((r) => next.delete(r.id));
        return next;
      });
    } else {
      setSelectedIds((prev) => {
        const next = new Set(prev);
        filteredRooms.forEach((r) => next.add(r.id));
        return next;
      });
    }
  };

  const handleBulkDelete = async () => {
    setBulkDeleting(true);
    setFormError("");
    setActionSuccess("");
    const ids = Array.from(selectedIds);
    let deleted = 0;
    let failed = 0;
    for (const id of ids) {
      try {
        await api.rooms.delete(Number(id));
        deleted++;
      } catch {
        failed++;
      }
    }
    setSelectedIds(new Set());
    setIsBulkDeleteOpen(false);
    setBulkDeleting(false);
    if (failed === 0) {
      setActionSuccess(`${deleted} examination hall${deleted !== 1 ? "s" : ""} permanently deleted.`);
    } else {
      setActionSuccess(`${deleted} deleted, ${failed} failed.`);
    }
    await loadRooms();
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-black tracking-tight text-slate-900">
              Examination Halls & Benches
            </h1>
            <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-slate-100 text-amber-700 border border-slate-300 whitespace-nowrap shrink-0">
              {rooms.length} Database Halls
            </span>
          </div>
          <p className="text-xs text-slate-600 mt-1">
            Real physical examination halls and bench configurations from the GKCE database. Standard: 24 benches × 2 seats = 48 candidates.
          </p>
        </div>

        <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center md:justify-end gap-2.5 w-full md:w-auto shrink-0">
          <button
            type="button"
            onClick={() => void handleExportRoomsXlsx()}
            disabled={isExportingXlsx || rooms.length === 0}
            className="apple-btn-secondary inline-flex items-center justify-center gap-2 min-h-[44px] px-4 py-2 rounded-2xl text-xs font-semibold whitespace-nowrap shrink-0 touch-target w-full sm:w-auto disabled:opacity-50"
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
            className="apple-btn-secondary inline-flex items-center justify-center gap-2 min-h-[44px] px-4 py-2 rounded-2xl text-xs font-semibold whitespace-nowrap shrink-0 touch-target w-full sm:w-auto"
          >
            <UploadCloud className="h-4 w-4 text-amber-700 shrink-0" />
            <span>Import Halls</span>
            <span className="text-[10px] font-mono px-1.5 py-0.5 leading-none rounded bg-white text-amber-700 border border-slate-300 whitespace-nowrap shrink-0">
              JSON · Excel · CSV
            </span>
          </button>
          <button
            onClick={() => {
              setFormError("");
              setFormData({
                roomNumber: "",
                block: "Block A",
                floor: 1,
                benchCount: 24,
                seatsPerBench: 2,
              });
              setIsAddModalOpen(true);
            }}
            className="apple-btn-primary w-full sm:w-auto inline-flex items-center justify-center gap-2 min-h-[44px] px-5 py-2 rounded-2xl text-xs font-semibold whitespace-nowrap shrink-0 touch-target shadow-sm"
          >
            <Plus className="h-4 w-4 shrink-0" />
            <span>Add Examination Hall</span>
          </button>
        </div>
      </div>

      {/* Summary KPI Stats (Apple OS / HarmonyOS Service Widgets) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="p-4 rounded-2xl md:rounded-3xl apple-glass-card h-full flex flex-col justify-between min-w-0">
          <div className="flex items-center gap-2.5 text-slate-600 text-xs font-semibold min-w-0">
            <div className="p-1.5 rounded-xl bg-slate-100 text-amber-700 shrink-0">
              <Building2 className="h-4 w-4" />
            </div>
            <span className="truncate">Active Halls</span>
          </div>
          <p className="mt-2 text-2xl font-black text-slate-900 font-mono tracking-tight">{totalHalls}</p>
        </div>

        <div className="p-4 rounded-3xl apple-glass-card h-full flex flex-col justify-between min-w-0">
          <div className="flex items-center gap-2.5 text-slate-600 text-xs font-semibold min-w-0">
            <div className="p-1.5 rounded-xl bg-blue-50 text-blue-700 border border-[#475569] shrink-0">
              <Layers className="h-4 w-4" />
            </div>
            <span className="truncate">Total Benches</span>
          </div>
          <p className="mt-2 text-2xl font-black text-slate-900 font-mono tracking-tight">{totalBenches}</p>
        </div>

        <div className="p-4 rounded-3xl apple-glass-card h-full flex flex-col justify-between min-w-0">
          <div className="flex items-center gap-2.5 text-slate-600 text-xs font-semibold min-w-0">
            <div className="p-1.5 rounded-xl bg-emerald-50 text-emerald-700 shrink-0">
              <Armchair className="h-4 w-4" />
            </div>
            <span className="truncate">Seating Capacity</span>
          </div>
          <p className="mt-2 text-2xl font-black text-emerald-700 font-mono tracking-tight">{totalCapacity} Seats</p>
        </div>

        <div className="p-4 rounded-3xl apple-glass-card h-full flex flex-col justify-between min-w-0">
          <div className="flex items-center gap-2.5 text-slate-600 text-xs font-semibold min-w-0">
            <div className="p-1.5 rounded-xl bg-amber-50 text-amber-700 shrink-0">
              <Sparkles className="h-4 w-4" />
            </div>
            <span className="truncate">Campus Blocks</span>
          </div>
          <p className="mt-2 text-2xl font-black text-slate-900 font-mono tracking-tight">
            {availableBlocks.length > 0 ? availableBlocks.length : 1}
          </p>
        </div>
      </div>

      {/* Action Success Alert */}
      {actionSuccess && (
        <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 text-xs flex items-center justify-between gap-3 shadow-2xs">
          <div className="flex items-center gap-2 min-w-0">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700" />
            <span className="font-medium break-words">{actionSuccess}</span>
          </div>
          <button
            onClick={() => setActionSuccess("")}
            aria-label="Dismiss success notice"
            className="text-emerald-700 hover:text-emerald-700 shrink-0 p-0.5"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Global Form Error (outside modals) */}
      {formError && !isAddModalOpen && !deleteConfirmRoom && (
        <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs flex items-center justify-between gap-3 shadow-2xs">
          <div className="flex items-center gap-2 min-w-0">
            <AlertCircle className="h-4 w-4 shrink-0 text-rose-700" />
            <span className="font-medium break-words">{formError}</span>
          </div>
          <button
            onClick={() => setFormError("")}
            aria-label="Dismiss error notice"
            className="text-rose-700 hover:text-rose-700 shrink-0 p-0.5"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Search & Block Filter Toolbar */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 bg-white backdrop-blur-md border border-slate-200 p-3 rounded-2xl">
        <div className="relative w-full sm:w-72 shrink-0">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-500 pointer-events-none" />
          <input
            type="text"
            placeholder="Search room number, block..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full min-h-[44px] md:min-h-0 md:h-9 pl-9 pr-3 py-1.5 rounded-xl border border-slate-200 bg-white text-xs focus:ring-2 focus:ring-[#D4B483]/20 focus:border-[#D4B483] focus:outline-none placeholder:text-slate-500"
          />
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 sm:gap-3 w-full sm:w-auto sm:flex-wrap justify-between sm:justify-end">
          <div className="flex items-center gap-2 w-full sm:w-auto">
            <span className="text-xs text-slate-600 font-medium whitespace-nowrap">Filter Block:</span>
            <select
              value={selectedBlock}
              onChange={(e) => setSelectedBlock(e.target.value)}
              className="flex-1 sm:flex-initial text-xs min-h-[44px] md:min-h-0 md:h-9 py-1 px-3 rounded-xl border border-slate-200 bg-white text-slate-600 focus:ring-2 focus:ring-[#D4B483]/20 focus:border-[#D4B483] focus:outline-none"
            >
              <option value="ALL">All Blocks</option>
              {availableBlocks.map((blk) => (
                <option key={blk} value={blk}>
                  {blk}
                </option>
              ))}
            </select>
          </div>

          {/* Select All toggle */}
          {filteredRooms.length > 0 && (
            <button
              onClick={toggleSelectAll}
              className="min-h-[44px] md:min-h-0 md:h-9 w-full sm:w-auto justify-center inline-flex items-center gap-1.5 px-3 rounded-xl border border-slate-200 bg-white text-xs font-medium text-slate-600 hover:bg-slate-100 transition whitespace-nowrap shrink-0"
            >
              {allFilteredSelected ? (
                <CheckSquare className="h-3.5 w-3.5 text-amber-700 shrink-0" />
              ) : (
                <Square className="h-3.5 w-3.5 text-slate-500 shrink-0" />
              )}
              <span>{allFilteredSelected ? "Deselect All" : "Select All"}</span>
            </button>
          )}
        </div>
      </div>

      {/* Room Grid */}
      {loading ? (
        <div className="p-12 text-center text-xs text-slate-500 flex flex-col items-center gap-2">
          <Loader2 className="h-6 w-6 animate-spin text-amber-700" />
          <span>Loading examination halls...</span>
        </div>
      ) : filteredRooms.length === 0 ? (
        <div className="p-12 text-center rounded-2xl border border-dashed border-slate-300 bg-white/40 backdrop-blur-md">
          <Building2 className="h-8 w-8 text-slate-500 mx-auto mb-2" />
          <p className="text-sm font-bold text-slate-600">No Examination Halls Found</p>
          <p className="text-xs text-slate-500 mt-1">
            {searchQuery || selectedBlock !== "ALL"
              ? "Try adjusting your search query or block filter."
              : "Get started by adding your first examination hall."}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          {filteredRooms.map((room) => (
            <div
              key={room.id}
              className={`apple-glass-card rounded-2xl md:rounded-3xl p-4 sm:p-5.5 shadow-sm flex flex-col justify-between h-full min-w-0 transition-all hover:-translate-y-1 ${
                selectedIds.has(room.id)
                  ? "border-[#D4B483] ring-2 ring-[#D4B483]/40 bg-white/95 shadow-black/20"
                  : "hover:border-slate-300/80"
              }`}
            >
              <div className="flex-1 flex flex-col justify-between">
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-start gap-2.5 min-w-0">
                      <button
                        onClick={() => toggleSelect(room.id)}
                        aria-label={`Select Room ${room.roomNumber}`}
                        className="min-h-[44px] min-w-[44px] -ml-2 -mt-2 md:min-h-0 md:min-w-0 md:ml-0 md:mt-1 flex items-center justify-center text-slate-500 hover:text-amber-700 transition shrink-0"
                      >
                        {selectedIds.has(room.id) ? (
                          <CheckSquare className="h-4 w-4 text-amber-700" />
                        ) : (
                          <Square className="h-4 w-4" />
                        )}
                      </button>
                      <div className="min-w-0">
                        <span className="inline-block max-w-full truncate text-[10px] font-bold px-2 py-0.5 rounded bg-slate-100 text-amber-700 border border-slate-300 whitespace-nowrap">
                          {formatBlock(room.block)} •{" "}
                          {String(room.floor).includes("Floor") ? room.floor : `Floor ${room.floor}`}
                        </span>
                        <h3 className="text-xl font-extrabold text-slate-900 mt-2 truncate">
                          Room {room.roomNumber}
                        </h3>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="h-2.5 w-2.5 rounded-full bg-[#86EFAC]" title="Active Hall" />
                    </div>
                  </div>

                  {/* Bench metrics */}
                  <div className="mt-4 flex items-center justify-between gap-4 py-2.5 border-y border-slate-200/70 text-xs">
                    <div>
                      <span className="text-slate-500 text-[10px] uppercase font-bold block">Benches</span>
                      <p className="font-bold text-slate-900 text-base font-mono">{room.benchCount}</p>
                    </div>
                    <div className="text-right">
                      <span className="text-amber-700 text-[10px] uppercase font-bold block">Capacity</span>
                      <p className="font-bold text-amber-700 text-base font-mono whitespace-nowrap">{room.capacity} Seats</p>
                    </div>
                  </div>
                </div>

                <div className="mt-3 text-[11px] text-slate-600 flex items-center gap-1.5">
                  <Sliders className="h-3 w-3 shrink-0" />
                  <span>{room.seatsPerBench} {room.seatsPerBench === 1 ? "seat" : "seats"} per bench</span>
                </div>
              </div>

              <div className="mt-4 pt-3 border-t border-slate-200 flex items-center justify-between gap-2">
                <button
                  onClick={() => setPreviewRoom(room)}
                  className="min-h-[44px] md:min-h-0 text-xs font-semibold text-amber-700 hover:text-amber-700 hover:underline inline-flex items-center gap-1 whitespace-nowrap"
                >
                  <Eye className="h-3.5 w-3.5 shrink-0" />
                  <span>Inspect Grid Layout</span>
                </button>
                <button
                  onClick={() => {
                    setFormError("");
                    setDeleteConfirmRoom(room);
                  }}
                  className="min-h-[44px] md:min-h-0 text-xs font-semibold text-rose-700 hover:text-rose-700 hover:underline inline-flex items-center gap-1 whitespace-nowrap"
                >
                  <Trash2 className="h-3.5 w-3.5 shrink-0" />
                  <span>Delete Hall</span>
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Add Room Modal */}
      {isAddModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-xs p-4">
          <div className="bg-white/95 backdrop-blur-xl border border-slate-200 rounded-2xl max-w-md w-full shadow-xl max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-start justify-between gap-3 shrink-0">
              <h3 className="text-base font-bold text-slate-900">
                Configure Examination Room
              </h3>
              <button
                type="button"
                onClick={() => {
                  setIsAddModalOpen(false);
                  setFormError("");
                }}
                aria-label="Close modal"
                className="p-1 rounded-xl text-slate-500 hover:text-slate-600 hover:bg-slate-100 transition shrink-0"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleAddRoom} className="flex-1 flex flex-col min-h-0 text-xs">
              <div className="flex-1 overflow-y-auto px-6 py-4 space-y-3.5">
                {formError && (
                  <div className="p-2.5 rounded-xl bg-rose-50 text-rose-700 text-xs flex items-center gap-2">
                    <AlertCircle className="h-4 w-4 shrink-0" />
                    <span>{formError}</span>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-semibold text-slate-600 mb-1.5">Room Number *</label>
                    <input
                      type="text"
                      required
                      placeholder="e.g. 301"
                      value={formData.roomNumber}
                      onChange={(e) => {
                        setFormData({ ...formData, roomNumber: e.target.value });
                        if (formError) setFormError("");
                      }}
                      className="w-full h-10 px-3 rounded-xl border border-slate-200 bg-white focus:ring-2 focus:ring-[#D4B483]/20 focus:border-[#D4B483] focus:outline-none font-medium"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-600 mb-1.5">Block Identifier</label>
                    <input
                      type="text"
                      required
                      placeholder="e.g. Block A"
                      value={formData.block}
                      onChange={(e) =>
                        setFormData({ ...formData, block: e.target.value })
                      }
                      className="w-full h-10 px-3 rounded-xl border border-slate-200 bg-white focus:ring-2 focus:ring-[#D4B483]/20 focus:border-[#D4B483] focus:outline-none font-medium"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block font-semibold text-slate-600 mb-1.5">Floor</label>
                    <input
                      type="number"
                      min={0}
                      max={10}
                      value={formData.floor}
                      onChange={(e) =>
                        setFormData({ ...formData, floor: Number(e.target.value) })
                      }
                      className="w-full h-10 px-3 rounded-xl border border-slate-200 bg-white focus:ring-2 focus:ring-[#D4B483]/20 focus:border-[#D4B483] focus:outline-none font-medium"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-600 mb-1.5">Total Benches</label>
                    <input
                      type="number"
                      min={1}
                      max={60}
                      value={formData.benchCount}
                      onChange={(e) =>
                        setFormData({
                          ...formData,
                          benchCount: Math.max(1, Number(e.target.value)),
                        })
                      }
                      className="w-full h-10 px-3 rounded-xl border border-slate-200 bg-white focus:ring-2 focus:ring-[#D4B483]/20 focus:border-[#D4B483] focus:outline-none font-medium"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-600 mb-1.5">Seats / Bench</label>
                    <input
                      type="number"
                      min={1}
                      max={4}
                      value={formData.seatsPerBench}
                      onChange={(e) =>
                        setFormData({
                          ...formData,
                          seatsPerBench: Math.max(1, Number(e.target.value)),
                        })
                      }
                      className="w-full h-10 px-3 rounded-xl border border-slate-200 bg-white focus:ring-2 focus:ring-[#D4B483]/20 focus:border-[#D4B483] focus:outline-none font-medium"
                    />
                  </div>
                </div>

                {/* Dynamic Capacity Preview */}
                <div className="p-3 rounded-xl bg-slate-100 border border-slate-300 text-slate-900 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <span className="font-bold block text-xs">Calculated Hall Capacity</span>
                    <span className="text-[11px] text-amber-700">
                      {formData.benchCount} benches × {formData.seatsPerBench} seats/bench (4 columns × {Math.ceil(formData.benchCount / 4)} rows)
                    </span>
                  </div>
                  <div className="text-base font-black text-amber-700 whitespace-nowrap shrink-0">
                    {formData.benchCount * formData.seatsPerBench} Seats
                  </div>
                </div>
              </div>

              <div className="px-6 py-4 border-t border-slate-200 flex items-center justify-end gap-2 shrink-0 bg-white/60">
                <button
                  type="button"
                  onClick={() => {
                    setIsAddModalOpen(false);
                    setFormError("");
                  }}
                  className="min-h-[44px] md:min-h-0 md:h-9 px-4 rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-100 font-medium whitespace-nowrap"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="min-h-[44px] md:min-h-0 md:h-9 px-4 rounded-xl apple-btn-primary shadow-xs disabled:opacity-50 whitespace-nowrap"
                >
                  {isSubmitting ? "Creating..." : "Save Hall"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Inspect Bench Grid Modal */}
      {previewRoom && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-xs p-4 print:p-0 print:bg-white print:static print:z-auto print:block">
          <div className="bg-white/95 backdrop-blur-xl border border-slate-200 rounded-3xl max-w-4xl w-full shadow-2xl max-h-[92vh] flex flex-col overflow-hidden print:border-none print:shadow-none print:p-6 print:max-w-none print:max-h-none print:overflow-visible print:bg-white print:block">
            
            {/* Screen Header */}
            <div className="px-6 py-4 flex items-start sm:items-center justify-between gap-3 border-b border-slate-200 shrink-0 print:hidden">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="px-2.5 py-0.5 rounded-lg bg-slate-100 text-amber-700 border border-slate-300 text-xs font-black uppercase tracking-wider whitespace-nowrap">
                    Room {previewRoom.roomNumber}
                  </span>
                  <span className="text-xs font-bold text-slate-600 px-2 py-0.5 rounded bg-slate-100 border border-slate-200 whitespace-nowrap">
                    {formatBlock(previewRoom.block)}
                  </span>
                  <span className="text-[11px] font-semibold text-slate-600 whitespace-nowrap">
                    Floor {previewRoom.floor}
                  </span>
                </div>
                <h3 className="text-lg font-black text-slate-900 mt-1">
                  Physical 2D Examination Hall Layout & Seating Architecture
                </h3>
                <p className="text-xs text-slate-600">
                  Standard layout: {previewRoom.benchCount || 24} Physical Benches (4 Columns × {Math.ceil((previewRoom.benchCount || 24) / 4)} Rows) • {previewRoom.capacity} Candidates Dual / {previewRoom.benchCount} Single
                </p>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  onClick={() => window.print()}
                  className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-300 bg-white hover:bg-white text-slate-900 text-xs font-bold shadow-xs transition touch-target whitespace-nowrap"
                  title="Print Physical Examination Hall Layout"
                >
                  <Printer className="h-4 w-4 text-amber-700 shrink-0" />
                  <span>Print Hall Plan</span>
                </button>
                <button
                  onClick={() => setPreviewRoom(null)}
                  className="p-1.5 rounded-xl text-slate-500 hover:text-slate-600 hover:bg-slate-100 transition shrink-0"
                  aria-label="Close dialog"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto px-6 py-4 space-y-4 print:overflow-visible print:p-0">
              {/* Official Print-Only Header */}
              <div className="hidden print:block pb-4 mb-3 border-b-2 border-black print:text-black text-center">
                <h1 className="text-xl font-black text-slate-900 tracking-tight uppercase">
                  GOKULA KRISHNA COLLEGE OF ENGINEERING
                </h1>
                <p className="text-[11px] font-bold text-slate-600 uppercase tracking-widest mt-0.5">
                  Examination Cell • Physical Hall Layout & Seating Architecture
                </p>
                <div className="mt-3 grid grid-cols-4 gap-2 text-xs font-mono border-t border-b border-slate-300 py-1.5 text-slate-900 bg-white">
                  <div><strong>Hall:</strong> Room {previewRoom.roomNumber}</div>
                  <div><strong>Block:</strong> {formatBlock(previewRoom.block)}</div>
                  <div><strong>Floor:</strong> Floor {previewRoom.floor}</div>
                  <div><strong>Capacity:</strong> {previewRoom.capacity} Dual / {previewRoom.benchCount} Single</div>
                </div>
              </div>

              {/* Architectural Hall Frame */}
              <div className="space-y-3">
                {/* Top: Entrance Door & Instructor Podium */}
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 font-mono font-bold text-[11px] whitespace-nowrap">
                    <DoorOpen className="h-4 w-4 text-emerald-700 shrink-0" />
                    <span>MAIN HALL ENTRANCE / EXIT</span>
                  </div>
                  <div className="flex items-center gap-2 text-[11px] text-slate-600 font-mono">
                    <Compass className="h-3.5 w-3.5 text-amber-700 shrink-0" />
                    <span>North-Facing Blackboard • Center Aisle Walkway</span>
                  </div>
                </div>

                {/* Realistic Blackboard with Wooden Rail */}
                <div className="relative rounded-2xl bg-gradient-to-r from-emerald-950 via-slate-900 to-emerald-950 border-2 border-emerald-900/80 text-emerald-100 p-3 text-center shadow-md print:bg-slate-900 print:text-white">
                  <div className="absolute inset-x-0 bottom-0 h-1 bg-gradient-to-r from-amber-600 via-amber-400 to-amber-600" title="Chalk Tray" />
                  <div className="font-mono text-xs font-black tracking-widest uppercase flex items-center justify-center gap-2">
                    <span>▲ INSTRUCTOR DESK & BLACKBOARD PODIUM ▲</span>
                  </div>
                  <p className="text-[10px] text-emerald-300/80 font-mono mt-0.5">
                    Invigilator Station Facing Candidates • Desk Range: Benches 01 to {String(previewRoom.benchCount || 24).padStart(2, "0")}
                  </p>
                </div>

                {/* 2D Bench Matrix with aligned Column Aisle Headers */}
                <div className="overflow-x-auto pb-2 -mx-1 px-1 no-scrollbar">
                  <div className="min-w-[540px] sm:min-w-0 space-y-2.5">
                    {/* Column Aisle Headers */}
                    <div className="grid grid-cols-4 gap-2.5 sm:gap-3 text-center font-mono text-[10px] font-bold uppercase text-slate-600 pt-1">
                      <div className="py-1 px-2 rounded-lg bg-slate-100 border border-slate-200 whitespace-nowrap">
                        Column 1 (Aisle Left)
                      </div>
                      <div className="py-1 px-2 rounded-lg bg-slate-100 border border-slate-200 whitespace-nowrap">
                        Column 2 (Center Left)
                      </div>
                      <div className="py-1 px-2 rounded-lg bg-slate-100 border border-slate-200 whitespace-nowrap">
                        Column 3 (Center Right)
                      </div>
                      <div className="py-1 px-2 rounded-lg bg-slate-100 border border-slate-200 whitespace-nowrap">
                        Column 4 (Window Side)
                      </div>
                    </div>

                    {/* 2D Bench Matrix (4 Columns × 6 Rows = 24 Benches) */}
                    <div className="grid grid-cols-4 gap-2.5 sm:gap-3 py-1">
                      {Array.from({ length: previewRoom.benchCount }).map((_, idx) => {
                        const benchNum = idx + 1;
                        const colIdx = (idx % 4) + 1;
                        const rowIdx = Math.floor(idx / 4) + 1;
                        const sPerBench = previewRoom.seatsPerBench || 2;

                        return (
                          <div
                            key={idx}
                            className="rounded-2xl border border-slate-200 bg-white backdrop-blur-sm p-3 shadow-2xs hover:border-[#D4B483] hover:shadow-xs transition space-y-2 break-inside-avoid print:break-inside-avoid print:bg-white print:border-slate-300"
                          >
                            {/* Bench Header Trim */}
                            <div className="flex items-center justify-between pb-1.5 border-b border-slate-200 text-[10px] font-mono">
                              <span className="font-bold text-slate-900 flex items-center gap-1 whitespace-nowrap">
                                <span className="h-1.5 w-1.5 rounded-full bg-[#D4B483] print:bg-slate-800 shrink-0" />
                                DESK {String(benchNum).padStart(2, "0")}
                              </span>
                              <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 font-bold border border-slate-200 text-[9px] whitespace-nowrap">
                                R{rowIdx}·C{colIdx}
                              </span>
                            </div>

                            {/* Physical Seats Display */}
                            <div className="grid grid-cols-2 gap-1.5">
                              {Array.from({ length: sPerBench }).map((_, sIdx) => (
                                <div
                                  key={sIdx}
                                  className="p-2 rounded-xl bg-white border border-slate-200 text-center space-y-0.5"
                                >
                                  <div className="flex items-center justify-center gap-1 text-[10px] font-bold text-slate-600 whitespace-nowrap">
                                    <Armchair className="h-3 w-3 text-amber-700 shrink-0" />
                                    <span>Seat 0{sIdx + 1}</span>
                                  </div>
                                  <span className="block text-[9px] font-mono text-slate-500">
                                    {sIdx === 0 ? "Left Side" : "Right Side"}
                                  </span>
                                </div>
                              ))}
                            </div>

                            {/* Capacity Tag */}
                            <div className="pt-0.5 text-center">
                              <span className="text-[9px] font-semibold text-slate-600 uppercase tracking-wider">
                                {previewRoom.seatsPerBench === 1
                                  ? "Single Seater • 1 Candidate"
                                  : `Dual Seater • ${previewRoom.seatsPerBench || 2} Candidates`}
                              </span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>

                {/* Rear Wall Indicator */}
                <div className="p-2 rounded-xl bg-slate-100 border border-slate-200 text-slate-600 text-center text-[10px] font-mono font-bold tracking-widest uppercase">
                  ▼ REAR OF EXAMINATION HALL • BACK AISLE & SECONDARY EXIT ▼
                </div>
              </div>

              {/* Official Print Signatures Block */}
              <div className="hidden print:flex justify-between items-end pt-10 text-xs print:text-black">
                <div className="text-center w-52">
                  <div className="h-12 border-b border-slate-400"></div>
                  <p className="mt-1.5 font-bold">Invigilator-in-Charge</p>
                  <p className="text-[10px] text-slate-600">Physical Verification</p>
                </div>
                <div className="text-center w-52">
                  <div className="h-12 border-b border-slate-400"></div>
                  <p className="mt-1.5 font-bold">Chief Superintendent</p>
                  <p className="text-[10px] text-slate-600">GKCE Examination Center</p>
                </div>
                <div className="text-center w-52">
                  <div className="h-12 border-b border-slate-400"></div>
                  <p className="mt-1.5 font-bold">Controller of Examinations</p>
                  <p className="text-[10px] text-slate-600">Exam Cell Stamp</p>
                </div>
              </div>
            </div>

            {/* Screen Action Footer */}
            <div className="px-6 py-4 border-t border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shrink-0 bg-white/60 print:hidden">
              <span className="text-xs text-slate-600">
                Click <strong>Print Hall Plan</strong> to generate an official physical examination hall layout sheet.
              </span>
              <div className="flex items-center justify-end gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="min-h-[44px] md:min-h-0 md:h-9 px-4 rounded-xl border border-slate-300 bg-white hover:bg-white text-slate-600 font-bold text-xs shadow-xs transition inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Printer className="h-4 w-4 text-amber-700 shrink-0" />
                  <span>Print Hall Plan</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewRoom(null)}
                  className="min-h-[44px] md:min-h-0 md:h-9 px-5 rounded-xl apple-btn-primary text-xs shadow-xs transition whitespace-nowrap"
                >
                  Done
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deleteConfirmRoom && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-md p-4 animate-in fade-in duration-200">
          <div className="apple-glass-card rounded-3xl max-w-md w-full p-6 sm:p-7 shadow-2xl border border-slate-200 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5 text-rose-700 min-w-0">
                <div className="h-8 w-8 rounded-xl bg-rose-50 flex items-center justify-center text-rose-700 border border-rose-200 shrink-0">
                  <Trash2 className="h-4 w-4 text-rose-700" />
                </div>
                <h3 className="text-base font-bold text-slate-900">
                  Delete Examination Hall
                </h3>
              </div>
              <button
                onClick={() => {
                  setDeleteConfirmRoom(null);
                  setFormError("");
                }}
                aria-label="Close modal"
                className="p-1 text-slate-500 hover:text-slate-600 shrink-0"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {formError && (
              <div className="p-2.5 rounded-xl bg-rose-50 text-rose-700 text-xs flex items-center gap-2">
                <AlertCircle className="h-4 w-4 shrink-0 text-rose-700" />
                <span>{formError}</span>
              </div>
            )}

            <p className="text-xs text-slate-600">
              Are you sure you want to permanently delete{" "}
              <strong className="text-slate-900">Room {deleteConfirmRoom.roomNumber}</strong>?
            </p>

            <div className="p-3 rounded-xl bg-rose-50/70 border border-rose-200 text-rose-700 text-[11px] space-y-1">
              <p className="font-semibold">This action will immediately remove:</p>
              <ul className="list-disc list-inside space-y-0.5 text-rose-700">
                <li>
                  Physical room record ({formatBlock(deleteConfirmRoom.block)},{" "}
                  {String(deleteConfirmRoom.floor).includes("Floor") ? deleteConfirmRoom.floor : `Floor ${deleteConfirmRoom.floor}`})
                </li>
                <li>All {deleteConfirmRoom.benchCount} physical benches and {deleteConfirmRoom.capacity} candidate seats</li>
                <li>Any student allocations or attendance records linked to this hall</li>
              </ul>
            </div>

            <div className="pt-2 flex items-center justify-end gap-2 text-xs">
              <button
                type="button"
                onClick={() => {
                  setDeleteConfirmRoom(null);
                  setFormError("");
                }}
                disabled={deletingId === deleteConfirmRoom.id}
                className="min-h-[44px] md:min-h-0 md:h-9 px-4 rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-100 font-medium whitespace-nowrap"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => handleDeleteRoom(deleteConfirmRoom)}
                disabled={deletingId === deleteConfirmRoom.id}
                className="min-h-[44px] md:min-h-0 md:h-9 px-4 rounded-xl bg-rose-50 text-rose-700 border border-rose-200 hover:bg-[#3D2228] hover:text-rose-600 font-semibold shadow-xs inline-flex items-center gap-1.5 disabled:opacity-50 whitespace-nowrap"
              >
                {deletingId === deleteConfirmRoom.id ? (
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

      {/* Floating Bulk Action Bar */}
      {selectedIds.size > 0 && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 md:left-[calc(50%+8rem)] z-40 max-w-[calc(100vw-2rem)]">
          <div className="bg-slate-900/95 backdrop-blur-md border border-slate-700 shadow-2xl rounded-2xl px-4 sm:px-5 py-3 flex items-center gap-3 sm:gap-4">
            <span className="text-white text-xs font-medium whitespace-nowrap">
              <strong className="text-amber-700">{selectedIds.size}</strong> examination hall{selectedIds.size !== 1 && "s"} selected
            </span>
            <div className="h-4 w-px bg-slate-700 shrink-0" />
            <button
              onClick={() => setIsBulkDeleteOpen(true)}
              className="inline-flex items-center gap-1.5 min-h-[44px] md:min-h-0 px-3 py-1.5 rounded-xl md:rounded-lg bg-rose-50 text-rose-700 border border-rose-200 hover:bg-[#7F1D1D] hover:text-white transition text-xs font-semibold whitespace-nowrap shrink-0"
            >
              <Trash2 className="h-3.5 w-3.5 shrink-0" />
              <span>Delete Selected</span>
            </button>
            <button
              onClick={() => setSelectedIds(new Set())}
              aria-label="Clear selection"
              className="min-h-[44px] min-w-[44px] md:min-h-0 md:min-w-0 md:p-1.5 flex items-center justify-center text-slate-500 hover:text-white transition shrink-0"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* Bulk Delete Confirmation Modal */}
      {isBulkDeleteOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-md p-4 animate-in fade-in duration-200">
          <div className="apple-glass-card rounded-3xl max-w-md w-full p-6 sm:p-7 shadow-2xl border border-slate-200 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5 text-rose-700 min-w-0">
                <div className="h-8 w-8 rounded-xl bg-rose-50 flex items-center justify-center text-rose-700 border border-rose-200 shrink-0">
                  <Trash2 className="h-4 w-4 text-rose-700" />
                </div>
                <h3 className="text-base font-bold text-slate-900">
                  Delete Multiple Halls
                </h3>
              </div>
              <button
                onClick={() => {
                  setIsBulkDeleteOpen(false);
                  setFormError("");
                }}
                aria-label="Close modal"
                className="p-1 text-slate-500 hover:text-slate-600 shrink-0"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {formError && (
              <div className="p-2.5 rounded-xl bg-rose-50 text-rose-700 text-xs flex items-center gap-2">
                <AlertCircle className="h-4 w-4 shrink-0 text-rose-700" />
                <span>{formError}</span>
              </div>
            )}

            <p className="text-xs text-slate-600">
              Are you sure you want to permanently delete{" "}
              <strong className="text-slate-900">{selectedIds.size} selected examination halls</strong>?
            </p>

            <div className="p-3 rounded-xl bg-rose-50/70 border border-rose-200 text-rose-700 text-[11px] space-y-1">
              <p className="font-semibold">This action will immediately remove:</p>
              <ul className="list-disc list-inside space-y-0.5 text-rose-700">
                <li>All selected physical room records</li>
                <li>All associated physical benches and candidate seats</li>
                <li>Any student allocations or attendance records linked to these halls</li>
              </ul>
            </div>

            <div className="pt-2 flex items-center justify-end gap-2 text-xs">
              <button
                type="button"
                onClick={() => {
                  setIsBulkDeleteOpen(false);
                  setFormError("");
                }}
                disabled={bulkDeleting}
                className="min-h-[44px] md:min-h-0 md:h-9 px-4 rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-100 font-medium whitespace-nowrap"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleBulkDelete}
                disabled={bulkDeleting}
                className="min-h-[44px] md:min-h-0 md:h-9 px-4 rounded-xl bg-rose-50 text-rose-700 border border-rose-200 hover:bg-[#3D2228] hover:text-rose-600 font-semibold shadow-xs inline-flex items-center gap-1.5 disabled:opacity-50 whitespace-nowrap"
              >
                {bulkDeleting ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
                    <span>Deleting...</span>
                  </>
                ) : (
                  <>
                    <Trash2 className="h-3.5 w-3.5 shrink-0" />
                    <span>Confirm Delete All</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Multi-Format Import Modal (CSV, JSON, Excel) */}
      <BulkImportModal
        isOpen={isImportModalOpen}
        onClose={() => setIsImportModalOpen(false)}
        title="Bulk Import Examination Halls"
        entityLabel="examination halls"
        columnsText="room_number, block, floor, total_benches, seats_per_bench, status"
        requiredHint="Required: room_number (or hall_no / room_no). Defaults: block='Block A', floor='1st Floor', total_benches=24, seats_per_bench=2, status='AVAILABLE'."
        attributes={ROOM_IMPORT_ATTRIBUTES}
        jsonWrapperKeys={ROOM_JSON_WRAPPER_KEYS}
        onPreflight={(file) => api.rooms.validateImportFile(file)}
        onUpload={(file) => api.rooms.importFile(file)}
        onDownloadTemplate={async (format) => {
          const blob = await api.rooms.downloadImportTemplate(format);
          triggerBlobDownload(blob, `rooms_sample_template.${format}`);
        }}
        onImportSuccess={() => loadRooms(false)}
      />
    </div>
  );
}
