"use client";

import React, { useState, useEffect, useRef } from "react";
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
} from "lucide-react";
import { api, ApiRoom } from "@/lib/api";
import { Room } from "@/types";

export default function RootRoomsPage() {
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

  // ── Import state ──────────────────────────────────────────────────────────
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);
  const [importLoading, setImportLoading] = useState(false);
  const [importStatus, setImportStatus] = useState("");
  const [importErrors, setImportErrors] = useState<string[]>([]);
  const [importResult, setImportResult] = useState<{ imported: number; skipped: number; total: number } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const downloadRoomsTemplate = (format: "csv" | "json") => {
    if (format === "csv") {
      const csvContent =
        "room_number,block,floor,total_benches,seats_per_bench\n" +
        "101,Block A,1st Floor,32,2\n" +
        "102,Block A,1st Floor,32,2\n" +
        "201,Block B,2nd Floor,32,2\n";
      const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "rooms_sample_template.csv";
      a.click();
      URL.revokeObjectURL(url);
    } else {
      const jsonContent = JSON.stringify(
        [
          { room_number: "101", block: "Block A", floor: "1st Floor", total_benches: 32, seats_per_bench: 2 },
          { room_number: "102", block: "Block A", floor: "1st Floor", total_benches: 32, seats_per_bench: 2 },
          { room_number: "201", block: "Block B", floor: "2nd Floor", total_benches: 32, seats_per_bench: 2 },
        ],
        null,
        2
      );
      const blob = new Blob([jsonContent], { type: "application/json;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "rooms_sample_template.json";
      a.click();
      URL.revokeObjectURL(url);
    }
  };

  const handleRoomsFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setImportLoading(true);
    setImportStatus(`Uploading and parsing ${file.name} (JSON, Excel & CSV supported)...`);
    setImportErrors([]);
    setImportResult(null);

    try {
      const res = await api.rooms.importFile(file);
      setImportResult({ imported: res.imported_count, skipped: res.skipped_count, total: res.total_records });
      setImportErrors(res.errors || []);
      setImportStatus(
        res.imported_count > 0
          ? `✅ Successfully imported ${res.imported_count} of ${res.total_records} examination halls.`
          : `⚠️ No new halls imported. ${res.skipped_count} skipped or already exist.`
      );
      await loadRooms();
    } catch (err: unknown) {
      setImportStatus(`❌ Import failed: ${err instanceof Error ? err.message : "Invalid format"}`);
    } finally {
      setImportLoading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const [formData, setFormData] = useState({
    roomNumber: "",
    block: "Block A",
    floor: 1,
    benchCount: 32,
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
        total_benches: Number(formData.benchCount) || 32,
        seats_per_bench: Number(formData.seatsPerBench) || 2,
        status: "AVAILABLE",
      });

      setIsAddModalOpen(false);
      setActionSuccess(`Examination Hall Room ${cleanNumber} created successfully.`);
      setFormData({
        roomNumber: "",
        block: "Block A",
        floor: 1,
        benchCount: 32,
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
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-black tracking-tight text-[#F3F4F6]">
              Examination Halls & Benches
            </h1>
            <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-[#232730] text-[#D4B483] border border-[#3F4756]">
              {rooms.length} Database Halls
            </span>
          </div>
          <p className="text-xs text-[#9CA3AF] mt-1">
            Real physical examination halls and bench configurations from the GKCE database. Standard: 32 benches × 2 seats = 64 candidates.
          </p>
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 w-full sm:w-auto">
          <button
            onClick={() => setIsImportModalOpen(true)}
            className="apple-btn-secondary flex items-center justify-center gap-2 px-4 py-2.5 rounded-2xl text-xs font-semibold touch-target w-full sm:w-auto"
          >
            <UploadCloud className="h-4 w-4 text-[#D4B483]" />
            <span>Import Halls</span>
            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[#111318] text-[#D4B483] border border-[#3F4756]">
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
                benchCount: 32,
                seatsPerBench: 2,
              });
              setIsAddModalOpen(true);
            }}
            className="apple-btn-primary w-full sm:w-auto flex items-center justify-center gap-2 px-5 py-2.5 rounded-2xl text-xs font-semibold touch-target sm:touch-auto shadow-sm"
          >
            <Plus className="h-4 w-4" />
            <span>Add Examination Hall</span>
          </button>
        </div>
      </div>

      {/* Summary KPI Stats (Apple OS / HarmonyOS Service Widgets) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="p-4 rounded-3xl apple-glass-card h-full flex flex-col justify-between">
          <div className="flex items-center gap-2.5 text-[#9CA3AF] text-xs font-semibold">
            <div className="p-1.5 rounded-xl bg-[#232730] text-[#D4B483]">
              <Building2 className="h-4 w-4" />
            </div>
            <span>Active Halls</span>
          </div>
          <p className="mt-2 text-2xl font-black text-[#F3F4F6] font-mono tracking-tight">{totalHalls}</p>
        </div>

        <div className="p-4 rounded-3xl apple-glass-card h-full flex flex-col justify-between">
          <div className="flex items-center gap-2.5 text-[#9CA3AF] text-xs font-semibold">
            <div className="p-1.5 rounded-xl bg-[#1E293B] text-[#93C5FD] border border-[#475569]">
              <Layers className="h-4 w-4" />
            </div>
            <span>Total Benches</span>
          </div>
          <p className="mt-2 text-2xl font-black text-[#F3F4F6] font-mono tracking-tight">{totalBenches}</p>
        </div>

        <div className="p-4 rounded-3xl apple-glass-card h-full flex flex-col justify-between">
          <div className="flex items-center gap-2.5 text-[#9CA3AF] text-xs font-semibold">
            <div className="p-1.5 rounded-xl bg-[#1C2D27] text-[#86EFAC]">
              <Armchair className="h-4 w-4" />
            </div>
            <span>Seating Capacity</span>
          </div>
          <p className="mt-2 text-2xl font-black text-[#86EFAC] font-mono tracking-tight">{totalCapacity} Seats</p>
        </div>

        <div className="p-4 rounded-3xl apple-glass-card h-full flex flex-col justify-between">
          <div className="flex items-center gap-2.5 text-[#9CA3AF] text-xs font-semibold">
            <div className="p-1.5 rounded-xl bg-[#2E261B] text-[#FCD34D]">
              <Sparkles className="h-4 w-4" />
            </div>
            <span>Campus Blocks</span>
          </div>
          <p className="mt-2 text-2xl font-black text-[#F3F4F6] font-mono tracking-tight">
            {availableBlocks.length > 0 ? availableBlocks.length : 1}
          </p>
        </div>
      </div>

      {/* Action Success Alert */}
      {actionSuccess && (
        <div className="p-3 rounded-xl bg-[#1C2D27] border border-[#3B5E52] text-[#86EFAC] text-xs flex items-center justify-between shadow-2xs">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-[#86EFAC]" />
            <span className="font-medium">{actionSuccess}</span>
          </div>
          <button
            onClick={() => setActionSuccess("")}
            className="text-[#86EFAC] hover:text-[#86EFAC]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Global Form Error (outside modals) */}
      {formError && !isAddModalOpen && !deleteConfirmRoom && (
        <div className="p-3 rounded-xl bg-[#2D1A1E] border border-[#7F1D1D] text-[#FDA4AF] text-xs flex items-center justify-between shadow-2xs">
          <div className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0 text-[#FDA4AF]" />
            <span className="font-medium">{formError}</span>
          </div>
          <button
            onClick={() => setFormError("")}
            className="text-[#FDA4AF] hover:text-[#FDA4AF]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Search & Block Filter Toolbar */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 bg-[#1A1D24] backdrop-blur-md border border-[#2E333D] p-3 rounded-2xl">
        <div className="relative w-full sm:w-72">
          <Search className="absolute left-3 top-2.5 h-4 w-4 text-[#6B7280]" />
          <input
            type="text"
            placeholder="Search room number, block..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full h-9 pl-9 pr-3 py-1.5 rounded-xl border border-[#2E333D] bg-[#111318] text-xs focus:ring-2 focus:ring-[#D4B483]/20 focus:border-[#D4B483] focus:outline-none placeholder:text-[#6B7280]"
          />
        </div>

        <div className="flex items-center gap-3 w-full sm:w-auto flex-wrap justify-between sm:justify-end">
          <div className="flex items-center gap-2">
            <span className="text-xs text-[#9CA3AF] font-medium">Filter Block:</span>
            <select
              value={selectedBlock}
              onChange={(e) => setSelectedBlock(e.target.value)}
              className="text-xs h-9 py-1 px-3 rounded-xl border border-[#2E333D] bg-[#111318] text-[#9CA3AF] focus:ring-2 focus:ring-[#D4B483]/20 focus:border-[#D4B483] focus:outline-none"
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
              className="h-9 flex items-center gap-1.5 px-3 rounded-xl border border-[#2E333D] bg-[#111318] text-xs font-medium text-[#9CA3AF] hover:bg-[#232730] transition"
            >
              {allFilteredSelected ? (
                <CheckSquare className="h-3.5 w-3.5 text-[#D4B483]" />
              ) : (
                <Square className="h-3.5 w-3.5 text-[#6B7280]" />
              )}
              {allFilteredSelected ? "Deselect All" : "Select All"}
            </button>
          )}
        </div>
      </div>

      {/* Room Grid */}
      {loading ? (
        <div className="p-12 text-center text-xs text-[#6B7280] flex flex-col items-center gap-2">
          <Loader2 className="h-6 w-6 animate-spin text-[#D4B483]" />
          <span>Loading examination halls...</span>
        </div>
      ) : filteredRooms.length === 0 ? (
        <div className="p-12 text-center rounded-2xl border border-dashed border-[#3F4756] bg-[#1A1D24]/40 backdrop-blur-md">
          <Building2 className="h-8 w-8 text-[#6B7280] mx-auto mb-2" />
          <p className="text-sm font-bold text-[#9CA3AF]">No Examination Halls Found</p>
          <p className="text-xs text-[#6B7280] mt-1">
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
              className={`apple-glass-card rounded-3xl p-5.5 shadow-sm flex flex-col justify-between h-full transition-all hover:-translate-y-1 ${
                selectedIds.has(room.id)
                  ? "border-[#D4B483] ring-2 ring-[#D4B483]/40 bg-[#1A1D24]/95 shadow-black/20"
                  : "hover:border-[#3F4756]/80"
              }`}
            >
              <div className="flex-1 flex flex-col justify-between">
                <div>
                  <div className="flex items-start justify-between">
                    <div className="flex items-start gap-2.5">
                      <button
                        onClick={() => toggleSelect(room.id)}
                        className="mt-1 text-[#6B7280] hover:text-[#D4B483] transition shrink-0"
                      >
                        {selectedIds.has(room.id) ? (
                          <CheckSquare className="h-4 w-4 text-[#D4B483]" />
                        ) : (
                          <Square className="h-4 w-4" />
                        )}
                      </button>
                      <div>
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-[#232730] text-[#D4B483] border border-[#3F4756]">
                          {formatBlock(room.block)} •{" "}
                          {String(room.floor).includes("Floor") ? room.floor : `Floor ${room.floor}`}
                        </span>
                        <h3 className="text-xl font-extrabold text-[#F3F4F6] mt-2">
                          Room {room.roomNumber}
                        </h3>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="h-2.5 w-2.5 rounded-full bg-[#86EFAC]" title="Active Hall" />
                      <button
                        onClick={() => {
                          setFormError("");
                          setDeleteConfirmRoom(room);
                        }}
                        disabled={deletingId === room.id}
                        title={`Delete Room ${room.roomNumber}`}
                        aria-label={`Delete Room ${room.roomNumber}`}
                        className="inline-flex items-center justify-center h-7 w-7 rounded-lg border border-[#7F1D1D] bg-[#2D1A1E] text-[#FDA4AF] hover:bg-[#3D2228] hover:text-[#F87171] transition disabled:opacity-40 shrink-0"
                      >
                        {deletingId === room.id ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Trash2 className="h-3.5 w-3.5" />
                        )}
                      </button>
                    </div>
                  </div>

                  {/* Bench metrics */}
                  <div className="mt-4 grid grid-cols-2 gap-2 text-xs">
                    <div className="p-2 rounded-xl bg-[#111318] border border-[#2E333D]">
                      <span className="text-[#6B7280] text-[10px]">Benches</span>
                      <p className="font-bold text-[#F3F4F6] text-sm">{room.benchCount}</p>
                    </div>
                    <div className="p-2 rounded-xl bg-[#1A1D24] border border-[#3F4756]">
                      <span className="text-[#D4B483] text-[10px] font-medium">Capacity</span>
                      <p className="font-bold text-[#D4B483] text-sm">{room.capacity} Seats</p>
                    </div>
                  </div>
                </div>

                <div className="mt-3 text-[11px] text-[#9CA3AF] flex items-center gap-1">
                  <Sliders className="h-3 w-3" />
                  {room.seatsPerBench} {room.seatsPerBench === 1 ? "seat" : "seats"} per bench
                </div>
              </div>

              <div className="mt-4 pt-3 border-t border-[#2E333D] flex items-center justify-between">
                <button
                  onClick={() => setPreviewRoom(room)}
                  className="text-xs font-semibold text-[#D4B483] hover:text-[#D4B483] hover:underline flex items-center gap-1"
                >
                  <Eye className="h-3.5 w-3.5" />
                  Inspect Grid Layout
                </button>
                <button
                  onClick={() => {
                    setFormError("");
                    setDeleteConfirmRoom(room);
                  }}
                  className="text-xs font-semibold text-[#FDA4AF] hover:text-[#FDA4AF] hover:underline flex items-center gap-1"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Delete Hall
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Add Room Modal */}
      {isAddModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-xs p-4">
          <div className="bg-[#1A1D24]/95 backdrop-blur-xl border border-[#2E333D] rounded-2xl max-w-md w-full p-6 shadow-xl space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-[#F3F4F6]">
                Configure Examination Room
              </h3>
              <button
                onClick={() => {
                  setIsAddModalOpen(false);
                  setFormError("");
                }}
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

            <form onSubmit={handleAddRoom} className="space-y-3.5 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="font-semibold text-[#9CA3AF]">Room Number *</label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. 301"
                    value={formData.roomNumber}
                    onChange={(e) => {
                      setFormData({ ...formData, roomNumber: e.target.value });
                      if (formError) setFormError("");
                    }}
                    className="mt-1 w-full p-2.5 rounded-xl border border-[#2E333D] bg-[#111318] focus:ring-2 focus:ring-[#D4B483]/20 focus:border-[#D4B483] focus:outline-none font-medium"
                  />
                </div>
                <div>
                  <label className="font-semibold text-[#9CA3AF]">Block Identifier</label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Block A"
                    value={formData.block}
                    onChange={(e) =>
                      setFormData({ ...formData, block: e.target.value })
                    }
                    className="mt-1 w-full p-2.5 rounded-xl border border-[#2E333D] bg-[#111318] focus:ring-2 focus:ring-[#D4B483]/20 focus:border-[#D4B483] focus:outline-none font-medium"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="font-semibold text-[#9CA3AF]">Floor</label>
                  <input
                    type="number"
                    min={0}
                    max={10}
                    value={formData.floor}
                    onChange={(e) =>
                      setFormData({ ...formData, floor: Number(e.target.value) })
                    }
                    className="mt-1 w-full p-2.5 rounded-xl border border-[#2E333D] bg-[#111318] focus:ring-2 focus:ring-[#D4B483]/20 focus:border-[#D4B483] focus:outline-none font-medium"
                  />
                </div>
                <div>
                  <label className="font-semibold text-[#9CA3AF]">Total Benches</label>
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
                    className="mt-1 w-full p-2.5 rounded-xl border border-[#2E333D] bg-[#111318] focus:ring-2 focus:ring-[#D4B483]/20 focus:border-[#D4B483] focus:outline-none font-medium"
                  />
                </div>
                <div>
                  <label className="font-semibold text-[#9CA3AF]">Seats / Bench</label>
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
                    className="mt-1 w-full p-2.5 rounded-xl border border-[#2E333D] bg-[#111318] focus:ring-2 focus:ring-[#D4B483]/20 focus:border-[#D4B483] focus:outline-none font-medium"
                  />
                </div>
              </div>

              {/* Dynamic Capacity Preview */}
              <div className="p-3 rounded-xl bg-[#232730] border border-[#3F4756] text-[#F3F4F6] flex items-center justify-between">
                <div>
                  <span className="font-bold block text-xs">Calculated Hall Capacity</span>
                  <span className="text-[11px] text-[#D4B483]">
                    {formData.benchCount} benches × {formData.seatsPerBench} seats/bench (4 columns × {Math.ceil(formData.benchCount / 4)} rows)
                  </span>
                </div>
                <div className="text-base font-black text-[#D4B483]">
                  {formData.benchCount * formData.seatsPerBench} Seats
                </div>
              </div>

              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setIsAddModalOpen(false);
                    setFormError("");
                  }}
                  className="px-4 py-2 rounded-xl border border-[#2E333D] text-[#9CA3AF] hover:bg-[#232730] font-medium"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="px-4 py-2 rounded-xl apple-btn-primary shadow-xs disabled:opacity-50"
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
          <div className="bg-[#1A1D24]/95 backdrop-blur-xl border border-[#2E333D] rounded-3xl max-w-4xl w-full p-6 shadow-2xl space-y-4 max-h-[92vh] overflow-y-auto print:border-none print:shadow-none print:p-6 print:max-w-none print:max-h-none print:overflow-visible print:bg-white">
            
            {/* Screen Header */}
            <div className="flex items-center justify-between pb-3 border-b border-[#2E333D] print:hidden">
              <div>
                <div className="flex items-center gap-2">
                  <span className="px-2.5 py-0.5 rounded-lg bg-[#232730] text-[#D4B483] border border-[#3F4756] text-xs font-black uppercase tracking-wider">
                    Room {previewRoom.roomNumber}
                  </span>
                  <span className="text-xs font-bold text-[#9CA3AF] px-2 py-0.5 rounded bg-[#232730] border border-[#2E333D]">
                    {formatBlock(previewRoom.block)}
                  </span>
                  <span className="text-[11px] font-semibold text-[#9CA3AF]">
                    Floor {previewRoom.floor}
                  </span>
                </div>
                <h3 className="text-lg font-black text-[#F3F4F6] mt-1">
                  Physical 2D Examination Hall Layout & Seating Architecture
                </h3>
                <p className="text-xs text-[#9CA3AF]">
                  Standard layout: {previewRoom.benchCount || 32} Physical Benches (4 Columns × {Math.ceil((previewRoom.benchCount || 32) / 4)} Rows) • {previewRoom.capacity} Candidates Dual / {previewRoom.benchCount} Single
                </p>
              </div>

              <div className="flex items-center gap-2">
                <button
                  onClick={() => window.print()}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-[#3F4756] bg-[#1A1D24] hover:bg-[#111318] text-[#F3F4F6] text-xs font-bold shadow-xs transition touch-target"
                  title="Print Physical Examination Hall Layout"
                >
                  <Printer className="h-4 w-4 text-[#D4B483]" />
                  <span>Print Hall Plan</span>
                </button>
                <button
                  onClick={() => setPreviewRoom(null)}
                  className="p-1.5 rounded-xl text-[#6B7280] hover:text-[#9CA3AF] hover:bg-[#232730] transition"
                  aria-label="Close dialog"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
            </div>

            {/* Official Print-Only Header */}
            <div className="hidden print:block pb-4 mb-3 border-b-2 border-black print:text-black text-center">
              <h1 className="text-xl font-black text-[#F3F4F6] tracking-tight uppercase">
                GOKULA KRISHNA COLLEGE OF ENGINEERING
              </h1>
              <p className="text-[11px] font-bold text-[#9CA3AF] uppercase tracking-widest mt-0.5">
                Examination Cell • Physical Hall Layout & Seating Architecture
              </p>
              <div className="mt-3 grid grid-cols-4 gap-2 text-xs font-mono border-t border-b border-[#3F4756] py-1.5 text-[#F3F4F6] bg-[#111318]">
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
                <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#1C2D27] border border-[#3B5E52] text-[#86EFAC] font-mono font-bold text-[11px]">
                  <DoorOpen className="h-4 w-4 text-[#86EFAC] shrink-0" />
                  <span>MAIN HALL ENTRANCE / EXIT</span>
                </div>
                <div className="flex items-center gap-2 text-[11px] text-[#9CA3AF] font-mono">
                  <Compass className="h-3.5 w-3.5 text-[#D4B483]" />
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
                  Invigilator Station Facing Candidates • Desk Range: Benches 01 to {String(previewRoom.benchCount || 32).padStart(2, "0")}
                </p>
              </div>

              {/* Column Aisle Headers */}
              <div className="grid grid-cols-4 gap-2 sm:gap-3 text-center font-mono text-[10px] font-bold uppercase text-[#9CA3AF] pt-1">
                <div className="py-1 px-2 rounded-lg bg-[#232730] border border-[#2E333D]">
                  Column 1 (Aisle Left)
                </div>
                <div className="py-1 px-2 rounded-lg bg-[#232730] border border-[#2E333D]">
                  Column 2 (Center Left)
                </div>
                <div className="py-1 px-2 rounded-lg bg-[#232730] border border-[#2E333D]">
                  Column 3 (Center Right)
                </div>
                <div className="py-1 px-2 rounded-lg bg-[#232730] border border-[#2E333D]">
                  Column 4 (Window Side)
                </div>
              </div>

              {/* 2D Bench Matrix (4 Columns × 6 Rows = 24 Benches) */}
              <div className="overflow-x-auto pb-2 -mx-1 px-1 no-scrollbar">
                <div className="min-w-[540px] sm:min-w-0 grid grid-cols-4 gap-2.5 sm:gap-3 py-1">
                  {Array.from({ length: previewRoom.benchCount }).map((_, idx) => {
                    const benchNum = idx + 1;
                    const colIdx = (idx % 4) + 1;
                    const rowIdx = Math.floor(idx / 4) + 1;
                    const sPerBench = previewRoom.seatsPerBench || 2;

                    return (
                      <div
                        key={idx}
                        className="rounded-2xl border border-[#2E333D] bg-[#1A1D24] backdrop-blur-sm p-3 shadow-2xs hover:border-[#D4B483] hover:shadow-xs transition space-y-2 break-inside-avoid print:break-inside-avoid print:bg-white print:border-[#3F4756]"
                      >
                        {/* Bench Header Trim */}
                        <div className="flex items-center justify-between pb-1.5 border-b border-[#2E333D] text-[10px] font-mono">
                          <span className="font-bold text-[#F3F4F6] flex items-center gap-1">
                            <span className="h-1.5 w-1.5 rounded-full bg-[#D4B483] print:bg-slate-800" />
                            DESK {String(benchNum).padStart(2, "0")}
                          </span>
                          <span className="px-1.5 py-0.5 rounded bg-[#232730] text-[#9CA3AF] font-bold border border-[#2E333D] text-[9px]">
                            R{rowIdx}·C{colIdx}
                          </span>
                        </div>

                        {/* Physical Seats Display */}
                        <div className="grid grid-cols-2 gap-1.5">
                          {Array.from({ length: sPerBench }).map((_, sIdx) => (
                            <div
                              key={sIdx}
                              className="p-2 rounded-xl bg-[#111318] border border-[#2E333D] text-center space-y-0.5"
                            >
                              <div className="flex items-center justify-center gap-1 text-[10px] font-bold text-[#9CA3AF]">
                                <Armchair className="h-3 w-3 text-[#D4B483] shrink-0" />
                                <span>Seat 0{sIdx + 1}</span>
                              </div>
                              <span className="block text-[9px] font-mono text-[#6B7280]">
                                {sIdx === 0 ? "Left Side" : "Right Side"}
                              </span>
                            </div>
                          ))}
                        </div>

                        {/* Capacity Tag */}
                        <div className="pt-0.5 text-center">
                          <span className="text-[9px] font-semibold text-[#9CA3AF] uppercase tracking-wider">
                            Dual Seater • 2 Candidates
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Rear Wall Indicator */}
              <div className="p-2 rounded-xl bg-[#232730] border border-[#2E333D] text-[#9CA3AF] text-center text-[10px] font-mono font-bold tracking-widest uppercase">
                ▼ REAR OF EXAMINATION HALL • BACK AISLE & SECONDARY EXIT ▼
              </div>
            </div>

            {/* Official Print Signatures Block */}
            <div className="hidden print:flex justify-between items-end pt-10 text-xs print:text-black">
              <div className="text-center w-52">
                <div className="h-12 border-b border-slate-400"></div>
                <p className="mt-1.5 font-bold">Invigilator-in-Charge</p>
                <p className="text-[10px] text-[#9CA3AF]">Physical Verification</p>
              </div>
              <div className="text-center w-52">
                <div className="h-12 border-b border-slate-400"></div>
                <p className="mt-1.5 font-bold">Chief Superintendent</p>
                <p className="text-[10px] text-[#9CA3AF]">GKCE Examination Center</p>
              </div>
              <div className="text-center w-52">
                <div className="h-12 border-b border-slate-400"></div>
                <p className="mt-1.5 font-bold">Controller of Examinations</p>
                <p className="text-[10px] text-[#9CA3AF]">Exam Cell Stamp</p>
              </div>
            </div>

            {/* Screen Action Footer */}
            <div className="pt-3 border-t border-[#2E333D] flex items-center justify-between print:hidden">
              <span className="text-xs text-[#9CA3AF]">
                Click <strong>Print Hall Plan</strong> to generate an official physical examination hall layout sheet.
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="px-4 py-2 rounded-xl border border-[#3F4756] bg-[#1A1D24] hover:bg-[#111318] text-[#9CA3AF] font-bold text-xs shadow-xs transition flex items-center gap-1.5"
                >
                  <Printer className="h-4 w-4 text-[#D4B483]" />
                  <span>Print Hall Plan</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewRoom(null)}
                  className="px-5 py-2 rounded-xl apple-btn-primary text-xs shadow-xs transition"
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
          <div className="apple-glass-card rounded-3xl max-w-md w-full p-6 sm:p-7 shadow-2xl border border-[#2E333D] space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-[#FDA4AF]">
                <div className="h-8 w-8 rounded-xl bg-[#2D1A1E] flex items-center justify-center text-[#FDA4AF] border border-[#7F1D1D]">
                  <Trash2 className="h-4 w-4 text-[#FDA4AF]" />
                </div>
                <h3 className="text-base font-bold text-[#F3F4F6]">
                  Delete Examination Hall
                </h3>
              </div>
              <button
                onClick={() => {
                  setDeleteConfirmRoom(null);
                  setFormError("");
                }}
                className="p-1 text-[#6B7280] hover:text-[#9CA3AF]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {formError && (
              <div className="p-2.5 rounded-xl bg-[#2D1A1E] text-[#FDA4AF] text-xs flex items-center gap-2">
                <AlertCircle className="h-4 w-4 shrink-0 text-[#FDA4AF]" />
                <span>{formError}</span>
              </div>
            )}

            <p className="text-xs text-[#9CA3AF]">
              Are you sure you want to permanently delete{" "}
              <strong className="text-[#F3F4F6]">Room {deleteConfirmRoom.roomNumber}</strong>?
            </p>

            <div className="p-3 rounded-xl bg-[#2D1A1E]/70 border border-[#7F1D1D] text-[#FDA4AF] text-[11px] space-y-1">
              <p className="font-semibold">This action will immediately remove:</p>
              <ul className="list-disc list-inside space-y-0.5 text-[#FDA4AF]">
                <li>
                  Physical room record ({formatBlock(deleteConfirmRoom.block)},{" "}
                  {String(deleteConfirmRoom.floor).includes("Floor") ? deleteConfirmRoom.floor : `Floor ${deleteConfirmRoom.floor}`})
                </li>
                <li>All {deleteConfirmRoom.benchCount} physical benches and {deleteConfirmRoom.capacity} candidate seats</li>
                <li>Any student allocations or attendance records linked to this hall</li>
              </ul>
            </div>

            <div className="pt-2 flex justify-end gap-2 text-xs">
              <button
                type="button"
                onClick={() => {
                  setDeleteConfirmRoom(null);
                  setFormError("");
                }}
                disabled={deletingId === deleteConfirmRoom.id}
                className="px-4 py-2 rounded-xl border border-[#2E333D] text-[#9CA3AF] hover:bg-[#232730] font-medium"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => handleDeleteRoom(deleteConfirmRoom)}
                disabled={deletingId === deleteConfirmRoom.id}
                className="px-4 py-2 rounded-xl bg-[#2D1A1E] text-[#FDA4AF] border border-[#7F1D1D] hover:bg-[#3D2228] hover:text-[#F87171] font-semibold shadow-xs flex items-center gap-1.5 disabled:opacity-50"
              >
                {deletingId === deleteConfirmRoom.id ? (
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

      {/* Floating Bulk Action Bar */}
      {selectedIds.size > 0 && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 md:left-[calc(50%+8rem)] z-40">
          <div className="bg-slate-900/95 backdrop-blur-md border border-slate-700 shadow-2xl rounded-2xl px-5 py-3 flex items-center gap-4">
            <span className="text-white text-xs font-medium">
              <strong className="text-[#D4B483]">{selectedIds.size}</strong> examination hall{selectedIds.size !== 1 && "s"} selected
            </span>
            <div className="h-4 w-px bg-slate-700 mx-2" />
            <button
              onClick={() => setIsBulkDeleteOpen(true)}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#2D1A1E] text-[#FDA4AF] border border-[#7F1D1D] hover:bg-[#7F1D1D] hover:text-white transition text-xs font-semibold"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Delete Selected
            </button>
            <button
              onClick={() => setSelectedIds(new Set())}
              className="p-1.5 text-[#6B7280] hover:text-white transition ml-2"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* Bulk Delete Confirmation Modal */}
      {isBulkDeleteOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-md p-4 animate-in fade-in duration-200">
          <div className="apple-glass-card rounded-3xl max-w-md w-full p-6 sm:p-7 shadow-2xl border border-[#2E333D] space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-[#FDA4AF]">
                <div className="h-8 w-8 rounded-xl bg-[#2D1A1E] flex items-center justify-center text-[#FDA4AF] border border-[#7F1D1D]">
                  <Trash2 className="h-4 w-4 text-[#FDA4AF]" />
                </div>
                <h3 className="text-base font-bold text-[#F3F4F6]">
                  Delete Multiple Halls
                </h3>
              </div>
              <button
                onClick={() => {
                  setIsBulkDeleteOpen(false);
                  setFormError("");
                }}
                className="p-1 text-[#6B7280] hover:text-[#9CA3AF]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {formError && (
              <div className="p-2.5 rounded-xl bg-[#2D1A1E] text-[#FDA4AF] text-xs flex items-center gap-2">
                <AlertCircle className="h-4 w-4 shrink-0 text-[#FDA4AF]" />
                <span>{formError}</span>
              </div>
            )}

            <p className="text-xs text-[#9CA3AF]">
              Are you sure you want to permanently delete{" "}
              <strong className="text-[#F3F4F6]">{selectedIds.size} selected examination halls</strong>?
            </p>

            <div className="p-3 rounded-xl bg-[#2D1A1E]/70 border border-[#7F1D1D] text-[#FDA4AF] text-[11px] space-y-1">
              <p className="font-semibold">This action will immediately remove:</p>
              <ul className="list-disc list-inside space-y-0.5 text-[#FDA4AF]">
                <li>All selected physical room records</li>
                <li>All associated physical benches and candidate seats</li>
                <li>Any student allocations or attendance records linked to these halls</li>
              </ul>
            </div>

            <div className="pt-2 flex justify-end gap-2 text-xs">
              <button
                type="button"
                onClick={() => {
                  setIsBulkDeleteOpen(false);
                  setFormError("");
                }}
                disabled={bulkDeleting}
                className="px-4 py-2 rounded-xl border border-[#2E333D] text-[#9CA3AF] hover:bg-[#232730] font-medium"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleBulkDelete}
                disabled={bulkDeleting}
                className="px-4 py-2 rounded-xl bg-[#2D1A1E] text-[#FDA4AF] border border-[#7F1D1D] hover:bg-[#3D2228] hover:text-[#F87171] font-semibold shadow-xs flex items-center gap-1.5 disabled:opacity-50"
              >
                {bulkDeleting ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    <span>Deleting...</span>
                  </>
                ) : (
                  <>
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>Confirm Delete All</span>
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
