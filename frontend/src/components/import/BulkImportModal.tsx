"use client";

import React, { useRef, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  KeyRound,
  Loader2,
  UploadCloud,
  X,
} from "lucide-react";

const ALLOWED_IMPORT_EXTENSIONS = [".csv", ".json", ".xlsx", ".xls"] as const;
const MAX_IMPORT_FILE_BYTES = 5 * 1024 * 1024; // Matches backend MAX_UPLOAD_SIZE_MB = 5

export interface BulkCredentialRow {
  roll_number?: string;
  faculty_id?: string;
  email: string;
  temp_password: string;
}

export interface BulkImportSummary {
  total_records: number;
  imported_count: number;
  skipped_count: number;
  errors: string[];
  total_errors?: number;
  credentials?: BulkCredentialRow[];
}

export function triggerBlobDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function validateImportFile(file: File): string | null {
  const lower = file.name.toLowerCase();
  const hasValidExt = ALLOWED_IMPORT_EXTENSIONS.some((ext) => lower.endsWith(ext));
  if (!hasValidExt) {
    return `Unsupported file "${file.name}". Allowed formats: .csv, .json, .xlsx, and .xls.`;
  }
  if (file.size === 0) {
    return `File "${file.name}" is empty (0 bytes).`;
  }
  if (file.size > MAX_IMPORT_FILE_BYTES) {
    return `File "${file.name}" exceeds the 5 MB upload limit.`;
  }
  return null;
}

function sanitizeCsvCell(val: string): string {
  const s = String(val ?? "");
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
}

export interface BulkImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  entityLabel: string;
  columnsText: string;
  requiredHint: string;
  onUpload: (file: File) => Promise<BulkImportSummary>;
  onDownloadTemplate: (format: "csv" | "json" | "xlsx") => Promise<void> | void;
  onImportSuccess?: () => Promise<void> | void;
  credentialConfig?: {
    idField: "roll_number" | "faculty_id";
    idLabel: string;
    csvFilenamePrefix: string;
    xlsxFilenamePrefix?: string;
    onDownloadXlsx?: (credentials: BulkCredentialRow[]) => Promise<Blob>;
  };
}

export function BulkImportModal({
  isOpen,
  onClose,
  title,
  entityLabel,
  columnsText,
  requiredHint,
  onUpload,
  onDownloadTemplate,
  onImportSuccess,
  credentialConfig,
}: BulkImportModalProps) {
  const [importStatus, setImportStatus] = useState<string>("");
  const [importStatusType, setImportStatusType] = useState<"idle" | "success" | "warning" | "error">("idle");
  const [importLoading, setImportLoading] = useState(false);
  const [importErrors, setImportErrors] = useState<string[]>([]);
  const [totalImportErrors, setTotalImportErrors] = useState<number>(0);
  const [importCredentials, setImportCredentials] = useState<BulkCredentialRow[]>([]);
  const [credentialsDownloaded, setCredentialsDownloaded] = useState<"" | "csv" | "xlsx">("");
  const [downloadingCredsXlsx, setDownloadingCredsXlsx] = useState(false);
  const [downloadingTemplate, setDownloadingTemplate] = useState<"" | "csv" | "json" | "xlsx">("");
  const [importResult, setImportResult] = useState<{ imported: number; skipped: number; total: number } | null>(null);
  const [selectedImportFileName, setSelectedImportFileName] = useState<string>("");
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  if (!isOpen) return null;

  const resetState = () => {
    setImportStatus("");
    setImportStatusType("idle");
    setImportErrors([]);
    setTotalImportErrors(0);
    setImportCredentials([]);
    setCredentialsDownloaded("");
    setImportResult(null);
    setSelectedImportFileName("");
    setIsDraggingFile(false);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const handleClose = () => {
    if (importLoading) return;
    resetState();
    onClose();
  };

  const processFile = async (file: File) => {
    if (importLoading) return;

    const validationErr = validateImportFile(file);
    if (validationErr) {
      setSelectedImportFileName(file.name);
      setImportResult(null);
      setImportErrors([]);
      setTotalImportErrors(0);
      setImportCredentials([]);
      setCredentialsDownloaded("");
      setImportStatusType("error");
      setImportStatus(validationErr);
      if (fileInputRef.current) fileInputRef.current.value = "";
      return;
    }

    setSelectedImportFileName(file.name);
    setImportLoading(true);
    setImportStatusType("idle");
    setImportStatus(`Uploading and parsing ${file.name}...`);
    setImportErrors([]);
    setTotalImportErrors(0);
    setImportCredentials([]);
    setCredentialsDownloaded("");
    setImportResult(null);

    try {
      const res = await onUpload(file);
      const errorsList = res.errors || [];
      const credsList = res.credentials || [];
      setImportResult({
        imported: res.imported_count,
        skipped: res.skipped_count,
        total: res.total_records,
      });
      setImportErrors(errorsList);
      setTotalImportErrors(res.total_errors ?? errorsList.length);
      setImportCredentials(credsList);

      if (res.imported_count > 0 && res.skipped_count === 0) {
        setImportStatusType("success");
        setImportStatus(`Successfully imported ${res.imported_count} of ${res.total_records} ${entityLabel}.`);
      } else if (res.imported_count > 0) {
        setImportStatusType("warning");
        setImportStatus(
          `Imported ${res.imported_count} of ${res.total_records} ${entityLabel} (${res.skipped_count} skipped).`
        );
      } else if (res.total_records === 0) {
        setImportStatusType("warning");
        setImportStatus(`No ${entityLabel} records found in the uploaded file.`);
      } else {
        setImportStatusType("warning");
        setImportStatus(
          `No new ${entityLabel} imported. ${res.skipped_count} record${res.skipped_count === 1 ? "" : "s"} skipped.`
        );
      }

      if (onImportSuccess) {
        await onImportSuccess();
      }
    } catch (err: unknown) {
      setImportResult(null);
      setImportStatusType("error");
      setImportStatus(err instanceof Error ? err.message : "Invalid file format or upload failed.");
    } finally {
      setImportLoading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    await processFile(file);
  };

  const handleDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDraggingFile(false);
    if (importLoading) return;
    const file = e.dataTransfer.files?.[0];
    if (!file) return;
    await processFile(file);
  };

  const handleTemplateClick = async (format: "csv" | "json" | "xlsx") => {
    if (downloadingTemplate) return;
    setDownloadingTemplate(format);
    try {
      await onDownloadTemplate(format);
    } catch (err: unknown) {
      setImportStatusType("error");
      setImportStatus(
        err instanceof Error
          ? err.message
          : `Could not download ${format.toUpperCase()} template.`
      );
    } finally {
      setDownloadingTemplate("");
    }
  };

  const handleDownloadCredentialsCsv = () => {
    if (!credentialConfig || !importCredentials.length) return;
    const idField = credentialConfig.idField;
    const header = `${idField},email,temp_password\n`;
    const rows = importCredentials
      .map((c) => [c[idField] ?? "", c.email, c.temp_password].map(sanitizeCsvCell).join(","))
      .join("\n");
    const blob = new Blob([header + rows], { type: "text/csv;charset=utf-8;" });
    triggerBlobDownload(
      blob,
      `${credentialConfig.csvFilenamePrefix}_${new Date().toISOString().slice(0, 10)}.csv`
    );
    setCredentialsDownloaded("csv");
  };

  const handleDownloadCredentialsXlsx = async () => {
    if (!credentialConfig?.onDownloadXlsx || !importCredentials.length || downloadingCredsXlsx) return;
    setDownloadingCredsXlsx(true);
    try {
      const blob = await credentialConfig.onDownloadXlsx(importCredentials);
      const prefix = credentialConfig.xlsxFilenamePrefix || credentialConfig.csvFilenamePrefix;
      triggerBlobDownload(blob, `${prefix}_${new Date().toISOString().slice(0, 10)}.xlsx`);
      setCredentialsDownloaded("xlsx");
    } catch (err: unknown) {
      setImportStatusType("error");
      setImportStatus(
        err instanceof Error ? err.message : "Failed to download Excel credentials file."
      );
    } finally {
      setDownloadingCredsXlsx(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 backdrop-blur-md p-4 animate-fade-in"
      onKeyDown={(e) => {
        if (e.key === "Escape") handleClose();
      }}
    >
      <div className="apple-glass-card rounded-3xl max-w-lg w-full p-6 sm:p-7 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto border border-[#2E333D] animate-scale-in">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-base font-bold text-[#F3F4F6] tracking-tight">{title}</h3>
            <p className="text-[11px] text-[#9CA3AF] mt-0.5">
              Supported formats: <strong>CSV (.csv)</strong>, <strong>JSON (.json)</strong>, and{" "}
              <strong>Excel (.xlsx, .xls)</strong>
            </p>
          </div>
          <button
            type="button"
            onClick={handleClose}
            disabled={importLoading}
            aria-label="Close import modal"
            className="p-1 text-[#6B7280] hover:text-[#9CA3AF] disabled:opacity-40 transition-colors"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-3 text-xs text-[#9CA3AF]">
          {/* Format badges & sample download */}
          <div className="p-3.5 rounded-2xl bg-[#111318] border border-[#2E333D] space-y-2">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span className="font-semibold text-xs text-[#F3F4F6]">Accepted File Types (Max 5 MB)</span>
              <div className="flex items-center gap-1.5 font-mono text-[10px]">
                <span className="px-1.5 py-0.5 rounded bg-[#2E261B] text-[#FCD34D] border border-[#6B5335] font-bold">.CSV</span>
                <span className="px-1.5 py-0.5 rounded bg-[#1E293B] text-[#93C5FD] border border-[#475569] font-bold">.JSON</span>
                <span className="px-1.5 py-0.5 rounded bg-[#1C2D27] text-[#86EFAC] border border-[#3B5E52] font-bold">.XLSX</span>
                <span className="px-1.5 py-0.5 rounded bg-[#1C2D27] text-[#86EFAC] border border-[#3B5E52] font-bold">.XLS</span>
              </div>
            </div>
            <p className="text-[11px] text-[#9CA3AF]">
              Columns (aliases auto-mapped): <span className="font-mono text-[#D4B483]">{columnsText}</span>
            </p>
            <p className="text-[10.5px] text-[#6B7280]">{requiredHint}</p>
            <div className="flex items-center gap-2 pt-1 border-t border-[#2E333D]/60 text-[11px] flex-wrap">
              <span className="text-[#6B7280]">Sample Templates:</span>
              <button
                type="button"
                disabled={Boolean(downloadingTemplate)}
                onClick={() => void handleTemplateClick("csv")}
                className="text-[#D4B483] hover:underline font-semibold disabled:opacity-50"
              >
                {downloadingTemplate === "csv" ? "Downloading CSV..." : "CSV Template"}
              </button>
              <span className="text-slate-600">·</span>
              <button
                type="button"
                disabled={Boolean(downloadingTemplate)}
                onClick={() => void handleTemplateClick("xlsx")}
                className="text-[#86EFAC] hover:underline font-semibold inline-flex items-center gap-1 disabled:opacity-50"
              >
                <FileSpreadsheet className="h-3 w-3" />
                {downloadingTemplate === "xlsx" ? "Downloading Excel..." : "Excel (.xlsx) Template"}
              </button>
              <span className="text-slate-600">·</span>
              <button
                type="button"
                disabled={Boolean(downloadingTemplate)}
                onClick={() => void handleTemplateClick("json")}
                className="text-[#93C5FD] hover:underline font-semibold disabled:opacity-50"
              >
                {downloadingTemplate === "json" ? "Downloading JSON..." : "JSON Template"}
              </button>
            </div>
          </div>

          {/* Drag-and-drop + File input */}
          {!importResult && (
            <div
              onDragOver={(e) => {
                e.preventDefault();
                e.stopPropagation();
                if (!importLoading) setIsDraggingFile(true);
              }}
              onDragLeave={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setIsDraggingFile(false);
              }}
              onDrop={handleDrop}
              onClick={() => {
                if (!importLoading) fileInputRef.current?.click();
              }}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if ((e.key === "Enter" || e.key === " ") && !importLoading) {
                  e.preventDefault();
                  fileInputRef.current?.click();
                }
              }}
              className={`relative rounded-2xl border-2 border-dashed p-5 text-center transition-colors cursor-pointer ${
                isDraggingFile
                  ? "border-[#D4B483] bg-[#232730]/70"
                  : "border-[#2E333D] bg-[#111318] hover:border-[#3F4756]"
              } ${importLoading ? "opacity-60 pointer-events-none" : ""}`}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept=".csv,.json,.xlsx,.xls,text/csv,application/csv,application/json,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel"
                onChange={handleFileChange}
                disabled={importLoading}
                className="hidden"
              />
              <div className="flex flex-col items-center gap-2">
                <div className="h-10 w-10 rounded-xl bg-[#232730] border border-[#3F4756] flex items-center justify-center text-[#D4B483]">
                  {importLoading ? (
                    <Loader2 className="h-5 w-5 animate-spin" />
                  ) : (
                    <UploadCloud className="h-5 w-5" />
                  )}
                </div>
                <div className="space-y-0.5">
                  <p className="text-xs font-semibold text-[#F3F4F6]">
                    {importLoading
                      ? `Processing ${selectedImportFileName}...`
                      : "Drop CSV, JSON, or Excel (.xlsx / .xls) file here, or click to browse"}
                  </p>
                  {selectedImportFileName && !importLoading && (
                    <p className="text-[11px] font-mono text-[#D4B483]">
                      Last selected: {selectedImportFileName}
                    </p>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Loading state */}
          {importLoading && (
            <div className="p-3 rounded-xl bg-[#232730] border border-[#3F4756] flex items-center gap-2 text-[#D4B483]">
              <Loader2 className="h-4 w-4 animate-spin shrink-0" />
              <span>Uploading and processing {entityLabel}...</span>
            </div>
          )}

          {/* Result summary */}
          {importStatus && !importLoading && (
            <div
              className={`p-3 rounded-xl font-medium border flex items-start gap-2 ${
                importStatusType === "success"
                  ? "bg-[#1C2D27] border-[#3B5E52] text-[#86EFAC]"
                  : importStatusType === "warning"
                  ? "bg-[#2E261B] border-[#6B5335] text-[#FCD34D]"
                  : "bg-[#2D1A1E] border-[#7F1D1D] text-[#FDA4AF]"
              }`}
            >
              {importStatusType === "success" ? (
                <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />
              ) : (
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              )}
              <div className="min-w-0">
                {selectedImportFileName && (
                  <p className="text-[10px] font-mono opacity-80 truncate">{selectedImportFileName}</p>
                )}
                <p>{importStatus}</p>
              </div>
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
                {totalImportErrors > importErrors.length
                  ? `Showing ${importErrors.length} of ${totalImportErrors} issues detected:`
                  : `${importErrors.length} issue${importErrors.length > 1 ? "s" : ""} detected:`}
              </p>
              <div className="max-h-32 overflow-y-auto rounded-xl border border-[#7F1D1D] bg-[#2D1A1E] p-2 space-y-1">
                {importErrors.map((err, i) => (
                  <p key={i} className="text-[11px] text-[#FDA4AF] font-mono">
                    {err}
                  </p>
                ))}
              </div>
            </div>
          )}

          {/* One-time credentials download (Students & Invigilators) */}
          {credentialConfig && importCredentials.length > 0 && (
            <div className="p-3 rounded-xl bg-[#232730] border border-[#3F4756] space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <p className="font-semibold text-[#D4B483] flex items-center gap-1.5">
                  <KeyRound className="h-3.5 w-3.5" />
                  {importCredentials.length} temporary credential{importCredentials.length === 1 ? "" : "s"} ready
                </p>
                {credentialsDownloaded && (
                  <span className="text-[10px] font-semibold text-[#86EFAC] inline-flex items-center gap-1">
                    <CheckCircle2 className="h-3 w-3" />
                    {credentialsDownloaded === "xlsx" ? "Excel Downloaded" : "CSV Downloaded"}
                  </span>
                )}
              </div>
              <p className="text-[11px] text-[#D4B483]">
                Download and distribute securely. Passwords are shown only once and are never stored in plaintext.
              </p>
              <div className="max-h-28 overflow-y-auto rounded-lg border border-[#2E333D] bg-[#111318] divide-y divide-[#2E333D]/60 text-[10.5px] font-mono">
                {importCredentials.slice(0, 50).map((c, idx) => (
                  <div
                    key={`${c[credentialConfig.idField] ?? idx}-${c.email}`}
                    className="px-2.5 py-1.5 flex items-center justify-between gap-2"
                  >
                    <span className="text-[#F3F4F6] truncate">
                      {c[credentialConfig.idField] || credentialConfig.idLabel}
                    </span>
                    <span className="text-[#9CA3AF] truncate">{c.email}</span>
                    <span className="text-[#D4B483] shrink-0">{c.temp_password}</span>
                  </div>
                ))}
                {importCredentials.length > 50 && (
                  <div className="px-2.5 py-1.5 text-center text-[#9CA3AF]">
                    +{importCredentials.length - 50} more included in download
                  </div>
                )}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {credentialConfig.onDownloadXlsx && (
                  <button
                    type="button"
                    disabled={downloadingCredsXlsx}
                    onClick={() => void handleDownloadCredentialsXlsx()}
                    className="flex items-center gap-1.5 px-3 py-2 rounded-xl apple-btn-primary text-xs font-bold shadow-sm transition justify-center disabled:opacity-50"
                  >
                    {downloadingCredsXlsx ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <FileSpreadsheet className="h-3.5 w-3.5" />
                    )}
                    <span>{downloadingCredsXlsx ? "Exporting..." : "Download Excel (.xlsx)"}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleDownloadCredentialsCsv}
                  className={`flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold shadow-sm transition justify-center ${
                    credentialConfig.onDownloadXlsx ? "apple-btn-secondary" : "apple-btn-primary sm:col-span-2"
                  }`}
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>Download CSV</span>
                </button>
              </div>
            </div>
          )}

          {/* Try another file button */}
          {importResult && (
            <button
              type="button"
              onClick={resetState}
              className="text-[11px] text-[#D4B483] hover:underline"
            >
              ← Import another file
            </button>
          )}
        </div>

        <div className="pt-2 flex justify-end">
          <button
            type="button"
            onClick={handleClose}
            disabled={importLoading}
            className="apple-btn-secondary px-5 py-2 text-xs font-semibold disabled:opacity-40"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
