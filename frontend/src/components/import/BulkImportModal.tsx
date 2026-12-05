"use client";

import React, { useRef, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  Eye,
  FileSpreadsheet,
  KeyRound,
  ListChecks,
  Loader2,
  ShieldAlert,
  UploadCloud,
  X,
} from "lucide-react";
import type { ApiImportValidationResult } from "@/lib/api";

const ALLOWED_IMPORT_EXTENSIONS = [".csv", ".json", ".xlsx"] as const;
const MAX_IMPORT_FILE_BYTES = 5 * 1024 * 1024; // Matches backend MAX_UPLOAD_SIZE_MB = 5
const MAX_IMPORT_ROWS = 5000; // Matches backend MAX_IMPORT_ROWS = 5000
const MAX_DISPLAYED_PREFLIGHT_ERRORS = 25;
const MAX_SAMPLE_PREVIEW_ROWS = 10;

const DEFAULT_JSON_WRAPPER_KEYS = [
  "students",
  "candidates",
  "faculty",
  "invigilators",
  "teachers",
  "exams",
  "schedule",
  "timetable",
  "records",
  "data",
  "items",
  "results",
];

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
  auto_allocated_exams_count?: number;
  total_students_allocated?: number;
  rooms_utilized?: number;
  invigilators_assigned?: number;
  allocation_warnings?: string[];
}

export interface ImportAttributeSpec {
  key: string;
  label: string;
  required: boolean;
  aliases: string[];
  hint?: string;
  uniqueInFile?: boolean;
  validateCell?: (value: string, row: Record<string, string>) => string | null;
}

type AttributeCheckStatus = "matched" | "missing" | "empty" | "optional_omitted";

interface PreflightReport {
  passed: boolean;
  fileName: string;
  format: "csv" | "json" | "xlsx";
  totalRecords: number;
  detectedHeaders: string[];
  attributeStatuses: Record<string, AttributeCheckStatus>;
  missingAttributes: Array<{
    key: string;
    label: string;
    reason: "missing_column" | "all_empty";
    aliases: string[];
  }>;
  rowErrors: string[];
  totalRowErrors: number;
  warnings: string[];
  sampleRows: Array<{ rowNumber: number; values: Record<string, string> }>;
  sampleColumns: string[];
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

export function normalizeColumnKey(col: string): string {
  return col
    .replace(/^\uFEFF/, "")
    .trim()
    .toLowerCase()
    .replace(/[\s\-.]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

export function hasFormulaPrefix(val: string): boolean {
  return /^[=+\-@\t\r\n]/.test(val);
}

export function validateNoFormulaPrefix(val: string, label: string): string | null {
  if (val && hasFormulaPrefix(val)) {
    return `${label} '${val}' cannot start with a formula character (=, +, -, @).`;
  }
  return null;
}

export function validateOptionalEmail(val: string): string | null {
  if (!val) return null;
  if (hasFormulaPrefix(val)) {
    return `Email '${val}' cannot start with a formula character (=, +, -, @).`;
  }
  if (/\s/.test(val) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val)) {
    return `Invalid email format '${val}'.`;
  }
  return null;
}

export function validateOptionalSemester(val: string): string | null {
  if (!val) return null;
  const cleaned = val.trim();
  const match = /^(?:sem(?:ester)?\s*)?(\d+)(?:\.0+)?$/i.exec(cleaned);
  if (!match) {
    return `Invalid semester '${val}' (expected 1-8).`;
  }
  const num = Number(match[1]);
  if (!Number.isInteger(num) || num < 1 || num > 8) {
    return `Semester '${val}' must be between 1 and 8.`;
  }
  return null;
}

export function validateOptionalPassword(val: string): string | null {
  if (!val) return null;
  if (val.length < 8) {
    return `Password must be at least 8 characters (got ${val.length}).`;
  }
  const bytes = new TextEncoder().encode(val).length;
  if (bytes > 72) {
    return `Password exceeds 72-byte limit.`;
  }
  return null;
}

export function validateExamDateValue(val: string): string | null {
  if (!val) return "Missing required 'exam_date'.";
  const text = val.trim();
  const datePart = text.split(/[T\s]+/)[0]?.trim() || text;

  const checkParts = (year: number, month: number, day: number): boolean => {
    if (year < 1900 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
      return false;
    }
    const dt = new Date(Date.UTC(year, month - 1, day));
    return (
      dt.getUTCFullYear() === year &&
      dt.getUTCMonth() === month - 1 &&
      dt.getUTCDate() === day
    );
  };

  for (const candidate of [datePart, text]) {
    let m = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(candidate);
    if (m && checkParts(Number(m[1]), Number(m[2]), Number(m[3]))) {
      return null;
    }
    m = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/.exec(candidate);
    if (m && checkParts(Number(m[3]), Number(m[2]), Number(m[1]))) {
      return null;
    }
  }

  return `Invalid exam_date '${text}' (expected YYYY-MM-DD or DD-MM-YYYY).`;
}

export function validateOptionalExamSession(val: string): string | null {
  if (!val) return null;
  const upper = val.trim().toUpperCase();
  const validExact = new Set([
    "FN",
    "MORNING",
    "MORNING (FN)",
    "FORENOON",
    "AM",
    "S1",
    "SESSION 1",
    "AN",
    "AFTERNOON",
    "AFTERNOON (AN)",
    "PM",
    "S2",
    "SESSION 2",
  ]);
  if (
    validExact.has(upper) ||
    upper.includes("MORNING") ||
    upper.includes("(FN)") ||
    upper.includes("AFTERNOON") ||
    upper.includes("(AN)")
  ) {
    return null;
  }
  return `Invalid session '${val}' (expected 'Morning (FN)'/'FN' or 'Afternoon (AN)'/'AN').`;
}

export function validateOptionalExamType(val: string): string | null {
  if (!val) return null;
  const upper = val.trim().toUpperCase().replace(/[-\s]+/g, "_");
  const valid = new Set([
    "MID",
    "MIDTERM",
    "MID_TERM",
    "INTERNAL",
    "SEM",
    "SEMESTER",
    "ENDSEM",
    "END_SEM",
    "EXTERNAL",
    "FINAL",
  ]);
  if (!valid.has(upper)) {
    return `Invalid exam_type '${val}' (expected 'MID' or 'SEM').`;
  }
  return null;
}

export function validateOptionalExamSubdivision(val: string): string | null {
  if (!val) return null;
  const upper = val.trim().toUpperCase().replace(/[-\s]+/g, "_");
  const valid = new Set([
    "MID_1",
    "MID1",
    "I_MID",
    "1ST_MID",
    "MID_2",
    "MID2",
    "II_MID",
    "2ND_MID",
    "REGULAR",
    "REG",
    "SUPPLEMENTARY",
    "SUPP",
    "SUPPLY",
    "SUPPLE",
  ]);
  if (!valid.has(upper)) {
    return `Invalid exam_subdivision '${val}'.`;
  }
  return null;
}

export function validateOptionalExamStatus(val: string): string | null {
  if (!val) return null;
  const upper = val.trim().toUpperCase();
  if (!["SCHEDULED", "ACTIVE", "COMPLETED"].includes(upper)) {
    return `Invalid status '${val}' (expected SCHEDULED, ACTIVE, or COMPLETED).`;
  }
  return null;
}

function validateImportFile(file: File): string | null {
  const lower = file.name.toLowerCase();
  if (lower.endsWith(".xls")) {
    return `Legacy binary Excel (.xls) is not supported for "${file.name}". Please save as .xlsx, .csv, or .json and upload again.`;
  }
  const hasValidExt = ALLOWED_IMPORT_EXTENSIONS.some((ext) => lower.endsWith(ext));
  if (!hasValidExt) {
    return `Unsupported file "${file.name}". Allowed formats: .csv, .json, and .xlsx.`;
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

function parseCsvRows(rawText: string): { headers: string[]; rows: Array<{ rowNumber: number; cells: string[] }> } {
  const text = rawText.replace(/^\uFEFF/, "");
  const parsedLines: string[][] = [];
  let currentRow: string[] = [];
  let currentField = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          currentField += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        currentField += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      currentRow.push(currentField);
      currentField = "";
    } else if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && text[i + 1] === "\n") {
        i += 1;
      }
      currentRow.push(currentField);
      parsedLines.push(currentRow);
      currentRow = [];
      currentField = "";
    } else {
      currentField += ch;
    }
  }

  if (inQuotes) {
    throw new Error("CSV contains an unclosed quoted field.");
  }

  if (currentField.length > 0 || currentRow.length > 0) {
    currentRow.push(currentField);
    parsedLines.push(currentRow);
  }

  // Skip leading empty lines
  const headerIdx = parsedLines.findIndex((row) => row.some((cell) => cell.trim() !== ""));
  if (headerIdx === -1) {
    return { headers: [], rows: [] };
  }

  const headers = parsedLines[headerIdx].map((h) => h.trim());
  const dataRows: Array<{ rowNumber: number; cells: string[] }> = [];
  for (let r = headerIdx + 1; r < parsedLines.length; r += 1) {
    const cells = parsedLines[r];
    if (cells.every((c) => c.trim() === "")) {
      continue;
    }
    dataRows.push({
      rowNumber: r + 1, // 1-based CSV line number matching backend offset=2
      cells,
    });
  }

  return { headers, rows: dataRows };
}

function stringifyJsonCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (Array.isArray(value)) {
    return value.map((item) => String(item ?? "").trim()).filter(Boolean).join(", ");
  }
  if (typeof value === "object") {
    return JSON.stringify(value);
  }
  return String(value).trim();
}

function parseJsonRows(
  rawText: string,
  wrapperKeys: string[]
): { headers: string[]; rows: Array<{ rowNumber: number; record: Record<string, string> }> } {
  const text = rawText.replace(/^\uFEFF/, "").trim();
  if (!text) {
    throw new Error("JSON file is empty.");
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("Invalid JSON syntax. Please check commas, quotes, and brackets.");
  }

  let items: unknown[] | null = null;
  if (Array.isArray(parsed)) {
    items = parsed;
  } else if (parsed && typeof parsed === "object") {
    const obj = parsed as Record<string, unknown>;
    const lowerMap = new Map<string, unknown>();
    for (const [k, v] of Object.entries(obj)) {
      lowerMap.set(k.toLowerCase(), v);
    }
    for (const wrapperKey of wrapperKeys) {
      const candidate = lowerMap.get(wrapperKey.toLowerCase());
      if (Array.isArray(candidate)) {
        items = candidate;
        break;
      }
    }
    if (!items) {
      // Fallback: if single record object looks like a row
      const values = Object.values(obj);
      if (values.length > 0 && values.every((v) => !Array.isArray(v) || v.every((x) => typeof x !== "object"))) {
        items = [obj];
      }
    }
  }

  if (!items) {
    throw new Error(
      `JSON must be an array of objects or contain a supported list key (${wrapperKeys.slice(0, 5).join(", ")}).`
    );
  }

  const headerSet = new Set<string>();
  const rows: Array<{ rowNumber: number; record: Record<string, string> }> = [];

  items.forEach((item, idx) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw new Error(`Record ${idx + 1} in JSON must be an object with key/value attributes.`);
    }
    const recordObj = item as Record<string, unknown>;
    const normalizedRecord: Record<string, string> = {};
    let hasAnyValue = false;
    for (const [key, val] of Object.entries(recordObj)) {
      headerSet.add(key);
      const strVal = stringifyJsonCell(val);
      normalizedRecord[key] = strVal;
      if (strVal !== "") {
        hasAnyValue = true;
      }
    }
    if (hasAnyValue) {
      rows.push({
        rowNumber: idx + 1, // 1-based JSON index matching backend offset=1
        record: normalizedRecord,
      });
    }
  });

  return { headers: Array.from(headerSet), rows };
}

function buildAttributeLookup(attributes: ImportAttributeSpec[]) {
  const aliasToKey = new Map<string, string>();
  for (const attr of attributes) {
    aliasToKey.set(normalizeColumnKey(attr.key), attr.key);
    for (const alias of attr.aliases) {
      const norm = normalizeColumnKey(alias);
      if (!aliasToKey.has(norm)) {
        aliasToKey.set(norm, attr.key);
      }
    }
  }
  return aliasToKey;
}

function validateTabularRecords(
  fileName: string,
  format: "csv" | "json",
  rawHeaders: string[],
  rawRows: Array<{ rowNumber: number; getValue: (headerIdx: number, headerName: string) => string }>,
  attributes: ImportAttributeSpec[]
): PreflightReport {
  const aliasToKey = buildAttributeLookup(attributes);

  // Map header positions to canonical attribute keys (preserving order for coalescing)
  const keyToHeaderIndices = new Map<string, number[]>();
  const detectedCanonicalSet = new Set<string>();
  const detectedHeaders = rawHeaders.map((h) => h.trim()).filter(Boolean);

  rawHeaders.forEach((rawHeader, idx) => {
    const norm = normalizeColumnKey(rawHeader);
    if (!norm) return;
    const canonicalKey = aliasToKey.get(norm) || norm;
    detectedCanonicalSet.add(canonicalKey);
    const list = keyToHeaderIndices.get(canonicalKey) || [];
    list.push(idx);
    keyToHeaderIndices.set(canonicalKey, list);
  });

  const attributeStatuses: Record<string, AttributeCheckStatus> = {};
  const missingAttributes: PreflightReport["missingAttributes"] = [];
  const rowErrors: string[] = [];

  if (rawRows.length === 0) {
    for (const attr of attributes) {
      if (attr.required) {
        const hasCol = detectedCanonicalSet.has(attr.key);
        attributeStatuses[attr.key] = hasCol ? "empty" : "missing";
        missingAttributes.push({
          key: attr.key,
          label: attr.label,
          reason: hasCol ? "all_empty" : "missing_column",
          aliases: attr.aliases,
        });
      } else {
        attributeStatuses[attr.key] = detectedCanonicalSet.has(attr.key) ? "matched" : "optional_omitted";
      }
    }

    return {
      passed: false,
      fileName,
      format,
      totalRecords: 0,
      detectedHeaders,
      attributeStatuses,
      missingAttributes,
      rowErrors: [
        `No data rows found in "${fileName}". Add at least 1 record before uploading.`,
      ],
      totalRowErrors: 1,
      warnings: [],
      sampleRows: [],
      sampleColumns: attributes.filter((a) => detectedCanonicalSet.has(a.key)).map((a) => a.key),
    };
  }

  if (rawRows.length > MAX_IMPORT_ROWS) {
    return {
      passed: false,
      fileName,
      format,
      totalRecords: rawRows.length,
      detectedHeaders,
      attributeStatuses: {},
      missingAttributes: [],
      rowErrors: [
        `File contains ${rawRows.length} rows, exceeding the maximum limit of ${MAX_IMPORT_ROWS} rows per upload.`,
      ],
      totalRowErrors: 1,
      warnings: [],
      sampleRows: [],
      sampleColumns: [],
    };
  }

  // Extract canonicalized rows
  const canonicalRows = rawRows.map((rawRow) => {
    const record: Record<string, string> = {};
    for (const [canonicalKey, indices] of keyToHeaderIndices.entries()) {
      let chosen = "";
      for (const idx of indices) {
        const val = rawRow.getValue(idx, rawHeaders[idx] || "").trim();
        if (val !== "") {
          chosen = val;
          break;
        }
      }
      record[canonicalKey] = chosen;
    }
    return { rowNumber: rawRow.rowNumber, values: record };
  });

  // Check column presence & all-empty required columns
  const nonEmptyCountByKey = new Map<string, number>();
  for (const attr of attributes) {
    const present = detectedCanonicalSet.has(attr.key);
    let nonEmptyCount = 0;
    if (present) {
      for (const row of canonicalRows) {
        if ((row.values[attr.key] || "").trim() !== "") {
          nonEmptyCount += 1;
        }
      }
    }
    nonEmptyCountByKey.set(attr.key, nonEmptyCount);

    if (attr.required) {
      if (!present) {
        attributeStatuses[attr.key] = "missing";
        missingAttributes.push({
          key: attr.key,
          label: attr.label,
          reason: "missing_column",
          aliases: attr.aliases,
        });
      } else if (nonEmptyCount === 0) {
        attributeStatuses[attr.key] = "empty";
        missingAttributes.push({
          key: attr.key,
          label: attr.label,
          reason: "all_empty",
          aliases: attr.aliases,
        });
      } else {
        attributeStatuses[attr.key] = "matched";
      }
    } else {
      attributeStatuses[attr.key] = present ? "matched" : "optional_omitted";
    }
  }

  // Row-level checks (required blank cells, cell validators, intra-file duplicates)
  const seenUniqueByKey = new Map<string, Map<string, number>>();
  for (const attr of attributes) {
    if (attr.uniqueInFile) {
      seenUniqueByKey.set(attr.key, new Map<string, number>());
    }
  }

  for (const row of canonicalRows) {
    for (const attr of attributes) {
      const val = (row.values[attr.key] || "").trim();

      if (attr.required && detectedCanonicalSet.has(attr.key) && (nonEmptyCountByKey.get(attr.key) ?? 0) > 0 && !val) {
        rowErrors.push(`Row ${row.rowNumber}: Missing required "${attr.label}" (${attr.key}).`);
        continue;
      }

      if (val && attr.validateCell) {
        const cellErr = attr.validateCell(val, row.values);
        if (cellErr) {
          rowErrors.push(`Row ${row.rowNumber}: ${cellErr}`);
        }
      }

      if (val && attr.uniqueInFile) {
        const seenMap = seenUniqueByKey.get(attr.key)!;
        const normVal = val.toUpperCase();
        const firstRow = seenMap.get(normVal);
        if (firstRow !== undefined) {
          rowErrors.push(
            `Row ${row.rowNumber}: Duplicate ${attr.label} '${val}' (already seen at Row ${firstRow}).`
          );
        } else {
          seenMap.set(normVal, row.rowNumber);
        }
      }
    }
  }

  const sampleColumns = attributes
    .filter((a) => detectedCanonicalSet.has(a.key) || a.required)
    .slice(0, 10)
    .map((a) => a.key);

  const passed = missingAttributes.length === 0 && rowErrors.length === 0;

  return {
    passed,
    fileName,
    format,
    totalRecords: canonicalRows.length,
    detectedHeaders,
    attributeStatuses,
    missingAttributes,
    rowErrors: rowErrors.slice(0, MAX_DISPLAYED_PREFLIGHT_ERRORS),
    totalRowErrors: rowErrors.length,
    warnings: [],
    sampleRows: canonicalRows.slice(0, MAX_SAMPLE_PREVIEW_ROWS),
    sampleColumns,
  };
}

function buildReportFromBackendPreflight(
  fileName: string,
  res: ApiImportValidationResult,
  attributes: ImportAttributeSpec[]
): PreflightReport {
  const detectedSet = new Set(res.detected_columns.map(normalizeColumnKey));
  const missingSet = new Set(res.missing_required_columns.map(normalizeColumnKey));
  const attributeStatuses: Record<string, AttributeCheckStatus> = {};
  const missingAttributes: PreflightReport["missingAttributes"] = [];

  for (const attr of attributes) {
    const normKey = normalizeColumnKey(attr.key);
    const isMissing = missingSet.has(normKey);
    const isDetected = detectedSet.has(normKey) || attr.aliases.some((a) => detectedSet.has(normalizeColumnKey(a)));

    if (attr.required) {
      if (isMissing) {
        attributeStatuses[attr.key] = isDetected ? "empty" : "missing";
        missingAttributes.push({
          key: attr.key,
          label: attr.label,
          reason: isDetected ? "all_empty" : "missing_column",
          aliases: res.accepted_aliases?.[attr.key] ?? attr.aliases,
        });
      } else if (!isDetected) {
        attributeStatuses[attr.key] = "missing";
        missingAttributes.push({
          key: attr.key,
          label: attr.label,
          reason: "missing_column",
          aliases: res.accepted_aliases?.[attr.key] ?? attr.aliases,
        });
      } else {
        attributeStatuses[attr.key] = "matched";
      }
    } else {
      attributeStatuses[attr.key] = isDetected ? "matched" : "optional_omitted";
    }
  }

  const rowErrors = [...(res.row_errors || [])];
  if (res.total_records === 0 && missingAttributes.length === 0 && rowErrors.length === 0) {
    rowErrors.push(`No data rows found in "${fileName}". Add at least 1 record before uploading.`);
  }

  const passed =
    res.valid &&
    res.total_records > 0 &&
    missingAttributes.length === 0 &&
    rowErrors.length === 0;

  const rawSampleRows = (res.sample_rows || []).slice(0, MAX_SAMPLE_PREVIEW_ROWS);
  const sampleRows = rawSampleRows.map((row, idx) => ({
    rowNumber: idx + 1,
    values: row || {},
  }));
  const sampleColumns = (
    res.detected_columns.length > 0
      ? res.detected_columns
      : Array.from(new Set(rawSampleRows.flatMap((row) => Object.keys(row || {}))))
  ).slice(0, 10);

  return {
    passed,
    fileName,
    format: "xlsx",
    totalRecords: res.total_records,
    detectedHeaders: res.detected_columns,
    attributeStatuses,
    missingAttributes,
    rowErrors: rowErrors.slice(0, MAX_DISPLAYED_PREFLIGHT_ERRORS),
    totalRowErrors: res.total_row_errors ?? rowErrors.length,
    warnings: res.warnings || [],
    sampleRows,
    sampleColumns,
  };
}

export interface BulkImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  entityLabel: string;
  columnsText: string;
  requiredHint: string;
  attributes?: ImportAttributeSpec[];
  jsonWrapperKeys?: string[];
  defaultShowOptional?: boolean;
  highlightBanner?: string;
  onPreflight?: (file: File) => Promise<ApiImportValidationResult>;
  onUpload: (file: File, options?: { autoAllocate?: boolean }) => Promise<BulkImportSummary>;
  onDownloadTemplate: (format: "csv" | "json" | "xlsx") => Promise<void> | void;
  onImportSuccess?: () => Promise<void> | void;
  automationOption?: {
    enabledByDefault: boolean;
    title: string;
    description: string;
    proceedLabel?: string;
  };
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
  attributes,
  jsonWrapperKeys,
  defaultShowOptional,
  highlightBanner,
  onPreflight,
  onUpload,
  onDownloadTemplate,
  onImportSuccess,
  automationOption,
  credentialConfig,
}: BulkImportModalProps) {
  const [importStatus, setImportStatus] = useState<string>("");
  const [importStatusType, setImportStatusType] = useState<"idle" | "success" | "warning" | "error">("idle");
  const [importLoading, setImportLoading] = useState(false);
  const [inspectingFile, setInspectingFile] = useState(false);
  const [importErrors, setImportErrors] = useState<string[]>([]);
  const [totalImportErrors, setTotalImportErrors] = useState<number>(0);
  const [importCredentials, setImportCredentials] = useState<BulkCredentialRow[]>([]);
  const [credentialsDownloaded, setCredentialsDownloaded] = useState<"" | "csv" | "xlsx">("");
  const [downloadingCredsXlsx, setDownloadingCredsXlsx] = useState(false);
  const [downloadingTemplate, setDownloadingTemplate] = useState<"" | "csv" | "json" | "xlsx">("");
  const [importResult, setImportResult] = useState<{
    imported: number;
    skipped: number;
    total: number;
    autoAllocatedExams?: number;
    studentsAllocated?: number;
    roomsUtilized?: number;
    invigilatorsAssigned?: number;
    allocationWarnings?: string[];
  } | null>(null);
  const [selectedImportFileName, setSelectedImportFileName] = useState<string>("");
  const [preflightReport, setPreflightReport] = useState<PreflightReport | null>(null);
  const [pendingUploadFile, setPendingUploadFile] = useState<File | null>(null);
  const [showOptionalAttributes, setShowOptionalAttributes] = useState(Boolean(defaultShowOptional));
  const [runAutomation, setRunAutomation] = useState(Boolean(automationOption?.enabledByDefault));
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  if (!isOpen) return null;

  const requiredAttrs = (attributes || []).filter((a) => a.required);
  const optionalAttrs = (attributes || []).filter((a) => !a.required);
  const isBusy = importLoading || inspectingFile;
  const hasRoomsColumn =
    preflightReport?.attributeStatuses["rooms"] === "matched" ||
    Boolean(preflightReport?.detectedHeaders.some((h) => normalizeColumnKey(h) === "rooms"));
  const hasAutoAllocateColumn =
    preflightReport?.attributeStatuses["auto_allocate"] === "matched" ||
    Boolean(preflightReport?.detectedHeaders.some((h) => normalizeColumnKey(h) === "auto_allocate"));

  const resetState = () => {
    setImportStatus("");
    setImportStatusType("idle");
    setImportErrors([]);
    setTotalImportErrors(0);
    setImportCredentials([]);
    setCredentialsDownloaded("");
    setImportResult(null);
    setSelectedImportFileName("");
    setPreflightReport(null);
    setPendingUploadFile(null);
    setRunAutomation(Boolean(automationOption?.enabledByDefault));
    setIsDraggingFile(false);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const handleClose = () => {
    if (isBusy) return;
    resetState();
    onClose();
  };

  const inspectFileBeforeUpload = async (file: File): Promise<PreflightReport | null> => {
    const lower = file.name.toLowerCase();
    const hasSchema = Boolean(attributes && attributes.length > 0);

    if (lower.endsWith(".csv") && hasSchema) {
      const text = await file.text();
      const { headers, rows } = parseCsvRows(text);
      return validateTabularRecords(
        file.name,
        "csv",
        headers,
        rows.map((r) => ({
          rowNumber: r.rowNumber,
          getValue: (idx) => r.cells[idx] ?? "",
        })),
        attributes!
      );
    }

    if (lower.endsWith(".json") && hasSchema) {
      const text = await file.text();
      const keys = jsonWrapperKeys || DEFAULT_JSON_WRAPPER_KEYS;
      const { headers, rows } = parseJsonRows(text, keys);
      return validateTabularRecords(
        file.name,
        "json",
        headers,
        rows.map((r) => ({
          rowNumber: r.rowNumber,
          getValue: (_idx, headerName) => r.record[headerName] ?? "",
        })),
        attributes!
      );
    }

    if (lower.endsWith(".xlsx") && onPreflight) {
      const backendRes = await onPreflight(file);
      return buildReportFromBackendPreflight(file.name, backendRes, attributes || []);
    }

    return null;
  };

  const processFile = async (file: File) => {
    if (isBusy) return;

    const validationErr = validateImportFile(file);
    if (validationErr) {
      setSelectedImportFileName(file.name);
      setImportResult(null);
      setPreflightReport(null);
      setPendingUploadFile(null);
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
    setImportResult(null);
    setPreflightReport(null);
    setPendingUploadFile(null);
    setImportErrors([]);
    setTotalImportErrors(0);
    setImportCredentials([]);
    setCredentialsDownloaded("");

    // Step 1: Pre-upload attribute & sample row inspection
    setInspectingFile(true);
    setImportStatusType("idle");
    setImportStatus(`Inspecting attributes & rows in ${file.name}...`);

    let report: PreflightReport | null = null;
    try {
      report = await inspectFileBeforeUpload(file);
    } catch (err: unknown) {
      setInspectingFile(false);
      setPendingUploadFile(null);
      setImportStatusType("error");
      setImportStatus(
        err instanceof Error
          ? `Pre-upload check failed: ${err.message}`
          : "Could not inspect file before upload."
      );
      if (fileInputRef.current) fileInputRef.current.value = "";
      return;
    }
    setInspectingFile(false);

    if (report) {
      setPreflightReport(report);
      if (!report.passed) {
        const missingCount = report.missingAttributes.length;
        const rowErrCount = report.totalRowErrors;
        const summaryParts: string[] = [];
        if (missingCount > 0) {
          summaryParts.push(
            `${missingCount} required attribute${missingCount === 1 ? "" : "s"} missing or empty`
          );
        }
        if (rowErrCount > 0) {
          summaryParts.push(`${rowErrCount} row validation issue${rowErrCount === 1 ? "" : "s"}`);
        }
        setPendingUploadFile(null);
        setImportStatusType("error");
        setImportStatus(
          `Upload blocked for "${file.name}": ${summaryParts.join(" and ")}. Fix the file and select it again.`
        );
        if (fileInputRef.current) fileInputRef.current.value = "";
        return;
      }
    }

    // Step 2: Hold file for explicit user confirmation before uploading
    setPendingUploadFile(file);
    setImportStatusType("idle");
    setImportStatus("");
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const handleConfirmUpload = async () => {
    if (!pendingUploadFile || isBusy) return;

    const fileToUpload = pendingUploadFile;
    setImportLoading(true);
    setImportStatusType("idle");
    setImportStatus(
      `Pre-check passed (${preflightReport ? `${preflightReport.totalRecords} rows` : fileToUpload.name}). Uploading...`
    );

    try {
      const res = await onUpload(
        fileToUpload,
        automationOption ? { autoAllocate: runAutomation } : undefined
      );
      const errorsList = res.errors || [];
      const credsList = res.credentials || [];
      setPendingUploadFile(null);
      setImportResult({
        imported: res.imported_count,
        skipped: res.skipped_count,
        total: res.total_records,
        autoAllocatedExams: res.auto_allocated_exams_count,
        studentsAllocated: res.total_students_allocated,
        roomsUtilized: res.rooms_utilized,
        invigilatorsAssigned: res.invigilators_assigned,
        allocationWarnings: res.allocation_warnings,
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
      setPendingUploadFile(null);
      setImportResult(null);
      setImportErrors([]);
      setTotalImportErrors(0);
      setImportCredentials([]);
      setCredentialsDownloaded("");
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
    if (isBusy) return;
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
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-md p-4 animate-fade-in"
      onKeyDown={(e) => {
        if (e.key === "Escape") handleClose();
      }}
    >
      <div className="apple-glass-modal rounded-3xl max-w-2xl w-full shadow-2xl max-h-[90vh] flex flex-col overflow-hidden border border-[#2E333D]">
        <div className="px-6 pt-5 pb-4 border-b border-[#2E333D]/80 flex items-start justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h3 className="text-base font-bold text-[#F3F4F6] tracking-tight">{title}</h3>
            <p className="text-[11px] text-[#9CA3AF] mt-0.5">
              Supported formats: <strong>CSV (.csv)</strong>, <strong>JSON (.json)</strong>, and{" "}
              <strong>Excel (.xlsx)</strong>
            </p>
          </div>
          <button
            type="button"
            onClick={handleClose}
            disabled={isBusy}
            aria-label="Close import modal"
            className="p-1.5 -mr-1.5 -mt-1 rounded-xl text-[#6B7280] hover:text-[#F3F4F6] hover:bg-[#232730] disabled:opacity-40 transition-colors shrink-0"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="px-6 py-4 overflow-y-auto flex-1 space-y-3.5 text-xs text-[#9CA3AF]">
          {/* Format badges & sample download */}
          <div className="p-3.5 rounded-2xl bg-[#111318] border border-[#2E333D] space-y-2">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span className="font-semibold text-xs text-[#F3F4F6]">Accepted File Types (Max 5 MB)</span>
              <div className="flex items-center gap-1.5 font-mono text-[10px] shrink-0">
                <span className="px-1.5 py-0.5 rounded bg-[#2E261B] text-[#FCD34D] border border-[#6B5335] font-bold leading-none">.CSV</span>
                <span className="px-1.5 py-0.5 rounded bg-[#1E293B] text-[#93C5FD] border border-[#475569] font-bold leading-none">.JSON</span>
                <span className="px-1.5 py-0.5 rounded bg-[#1C2D27] text-[#86EFAC] border border-[#3B5E52] font-bold leading-none">.XLSX</span>
              </div>
            </div>
            <p className="text-[10.5px] text-[#6B7280]">
              Note: Legacy binary <span className="font-mono text-[#9CA3AF]">.xls</span> files are not supported — please save as <span className="font-mono text-[#86EFAC]">.xlsx</span>, <span className="font-mono text-[#FCD34D]">.csv</span>, or <span className="font-mono text-[#93C5FD]">.json</span>.
            </p>
            {highlightBanner && (
              <div className="p-2.5 rounded-xl bg-[#1C2D27]/60 border border-[#3B5E52] text-[11px] text-[#86EFAC] leading-relaxed">
                {highlightBanner}
              </div>
            )}
            {!attributes?.length ? (
              <>
                <p className="text-[11px] text-[#9CA3AF]">
                  Columns (aliases auto-mapped): <span className="font-mono text-[#D4B483]">{columnsText}</span>
                </p>
                <p className="text-[10.5px] text-[#6B7280]">{requiredHint}</p>
              </>
            ) : (
              requiredHint && (
                <p className="text-[10.5px] text-[#9CA3AF] leading-relaxed">{requiredHint}</p>
              )
            )}
            <div className="flex items-center gap-2 pt-2 border-t border-[#2E333D]/60 text-[11px] flex-wrap">
              <span className="text-[#6B7280]">Sample Templates:</span>
              <button
                type="button"
                disabled={Boolean(downloadingTemplate)}
                onClick={() => void handleTemplateClick("csv")}
                className="text-[#D4B483] hover:underline font-semibold inline-flex items-center gap-1 disabled:opacity-50"
              >
                {downloadingTemplate === "csv" ? "Downloading CSV..." : "CSV Template"}
              </button>
              <span className="text-slate-600" aria-hidden="true">·</span>
              <button
                type="button"
                disabled={Boolean(downloadingTemplate)}
                onClick={() => void handleTemplateClick("xlsx")}
                className="text-[#86EFAC] hover:underline font-semibold inline-flex items-center gap-1 disabled:opacity-50"
              >
                <FileSpreadsheet className="h-3 w-3 shrink-0" />
                {downloadingTemplate === "xlsx" ? "Downloading Excel..." : "Excel (.xlsx) Template"}
              </button>
              <span className="text-slate-600" aria-hidden="true">·</span>
              <button
                type="button"
                disabled={Boolean(downloadingTemplate)}
                onClick={() => void handleTemplateClick("json")}
                className="text-[#93C5FD] hover:underline font-semibold inline-flex items-center gap-1 disabled:opacity-50"
              >
                {downloadingTemplate === "json" ? "Downloading JSON..." : "JSON Template"}
              </button>
            </div>
          </div>

          {/* Required & Optional Attributes Checklist */}
          {attributes && attributes.length > 0 && (
            <div className="p-3.5 rounded-2xl bg-[#111318] border border-[#2E333D] space-y-2.5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="font-semibold text-xs text-[#F3F4F6] flex items-center gap-1.5">
                  <ListChecks className="h-3.5 w-3.5 text-[#D4B483] shrink-0" />
                  Required Attributes Checklist ({requiredAttrs.length} Required)
                </span>
                {preflightReport && (
                  <span
                    className={`text-[10px] font-bold px-2 py-0.5 rounded-full border shrink-0 whitespace-nowrap ${
                      preflightReport.passed
                        ? "bg-[#1C2D27] text-[#86EFAC] border-[#3B5E52]"
                        : "bg-[#2D1A1E] text-[#FDA4AF] border-[#7F1D1D]"
                    }`}
                  >
                    {preflightReport.passed ? "Pre-check Passed" : "Blocked"}
                  </span>
                )}
              </div>

              <div className="space-y-1.5">
                {requiredAttrs.map((attr) => {
                  const status = preflightReport?.attributeStatuses[attr.key];
                  const isOk = status === "matched";
                  const isBad = status === "missing" || status === "empty";
                  const previewAliases = attr.aliases.slice(0, 5);
                  const extraAliasCount = Math.max(0, attr.aliases.length - previewAliases.length);

                  return (
                    <div
                      key={attr.key}
                      className={`p-2.5 rounded-xl border transition-colors flex items-start gap-2 ${
                        isBad
                          ? "bg-[#2D1A1E]/70 border-[#7F1D1D]"
                          : isOk
                          ? "bg-[#1C2D27]/50 border-[#3B5E52]"
                          : "bg-[#1A1D24] border-[#2E333D]"
                      }`}
                    >
                      <span className="w-4 h-4 flex items-center justify-center shrink-0 mt-0.5">
                        {isBad ? (
                          <AlertCircle className="h-3.5 w-3.5 text-[#FDA4AF]" />
                        ) : isOk ? (
                          <CheckCircle2 className="h-3.5 w-3.5 text-[#86EFAC]" />
                        ) : (
                          <span className="h-2 w-2 rounded-full bg-[#D4B483]" />
                        )}
                      </span>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-center gap-1.5 flex-wrap min-w-0">
                            <span className="font-semibold text-[#F3F4F6] text-[11.5px]">
                              {attr.label}
                            </span>
                            <code className="text-[10px] font-mono text-[#D4B483] bg-[#111318] px-1.5 py-0.5 rounded border border-[#2E333D]">
                              {attr.key}
                            </code>
                          </div>
                          <span
                            className={`text-[9.5px] font-bold px-1.5 py-0.5 rounded border shrink-0 whitespace-nowrap leading-none ${
                              isBad
                                ? "bg-[#2D1A1E] text-[#FDA4AF] border-[#7F1D1D]"
                                : isOk
                                ? "bg-[#1C2D27] text-[#86EFAC] border-[#3B5E52]"
                                : "bg-[#2E261B] text-[#FCD34D] border-[#6B5335]"
                            }`}
                          >
                            {status === "missing"
                              ? "MISSING COLUMN"
                              : status === "empty"
                              ? "EMPTY VALUES"
                              : status === "matched"
                              ? "DETECTED"
                              : "REQUIRED"}
                          </span>
                        </div>
                        <p className="text-[10px] text-[#9CA3AF] mt-1 font-mono leading-relaxed break-words">
                          Aliases: {previewAliases.join(", ")}
                          {extraAliasCount > 0 ? ` (+${extraAliasCount} more)` : ""}
                        </p>
                        {attr.hint && (
                          <p className="text-[10px] text-[#6B7280] mt-0.5 leading-relaxed">{attr.hint}</p>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {optionalAttrs.length > 0 && (
                <div className="pt-1.5 border-t border-[#2E333D]/70">
                  <button
                    type="button"
                    onClick={() => setShowOptionalAttributes((prev) => !prev)}
                    className="flex items-center justify-between w-full text-[11px] font-semibold text-[#9CA3AF] hover:text-[#F3F4F6] py-0.5"
                  >
                    <span>Optional Attributes &amp; Defaults ({optionalAttrs.length})</span>
                    {showOptionalAttributes ? (
                      <ChevronUp className="h-3.5 w-3.5 shrink-0" />
                    ) : (
                      <ChevronDown className="h-3.5 w-3.5 shrink-0" />
                    )}
                  </button>
                  {showOptionalAttributes && (
                    <div className="mt-2 grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                      {optionalAttrs.map((attr) => {
                        const status = preflightReport?.attributeStatuses[attr.key];
                        const isMatched = status === "matched";
                        return (
                          <div
                            key={attr.key}
                            className={`p-2.5 rounded-xl border text-[10.5px] min-w-0 flex flex-col justify-start gap-1 ${
                              isMatched
                                ? "bg-[#1C2D27]/35 border-[#3B5E52]/70"
                                : "bg-[#1A1D24]/70 border-[#2E333D]"
                            }`}
                          >
                            <div>
                              <div className="flex items-center justify-between gap-1.5">
                                <span className="font-semibold text-[#F3F4F6] truncate min-w-0">
                                  {attr.label}
                                </span>
                                <span className="font-mono text-[9.5px] text-[#D4B483] shrink-0">
                                  {attr.key}
                                </span>
                              </div>
                              {attr.hint && (
                                <p className="text-[10px] text-[#6B7280] mt-0.5 leading-snug">{attr.hint}</p>
                              )}
                            </div>
                            <p className="text-[9.5px] text-[#9CA3AF] font-mono mt-0.5 truncate" title={attr.aliases.join(", ")}>
                              Aliases: {attr.aliases.slice(0, 4).join(", ")}
                              {attr.aliases.length > 4 ? ` +${attr.aliases.length - 4}` : ""}
                            </p>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Drag-and-drop + File input */}
          {!importResult && !pendingUploadFile && (
            <div
              onDragOver={(e) => {
                e.preventDefault();
                e.stopPropagation();
                if (!isBusy) setIsDraggingFile(true);
              }}
              onDragLeave={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setIsDraggingFile(false);
              }}
              onDrop={handleDrop}
              onClick={() => {
                if (!isBusy) fileInputRef.current?.click();
              }}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if ((e.key === "Enter" || e.key === " ") && !isBusy) {
                  e.preventDefault();
                  fileInputRef.current?.click();
                }
              }}
              className={`relative rounded-2xl border-2 border-dashed p-5 text-center transition-colors cursor-pointer ${
                isDraggingFile
                  ? "border-[#D4B483] bg-[#232730]/70"
                  : "border-[#2E333D] bg-[#111318] hover:border-[#3F4756]"
              } ${isBusy ? "opacity-60 pointer-events-none" : ""}`}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept=".csv,.json,.xlsx,text/csv,application/csv,application/json,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                onChange={handleFileChange}
                disabled={isBusy}
                className="hidden"
              />
              <div className="flex flex-col items-center gap-2">
                <div className="h-10 w-10 rounded-xl bg-[#232730] border border-[#3F4756] flex items-center justify-center text-[#D4B483]">
                  {isBusy ? (
                    <Loader2 className="h-5 w-5 animate-spin" />
                  ) : (
                    <UploadCloud className="h-5 w-5" />
                  )}
                </div>
                <div className="space-y-0.5">
                  <p className="text-xs font-semibold text-[#F3F4F6]">
                    {inspectingFile
                      ? `Inspecting ${selectedImportFileName}...`
                      : importLoading
                      ? `Processing ${selectedImportFileName}...`
                      : "Drop CSV, JSON, or Excel (.xlsx) file here, or click to browse"}
                  </p>
                  {selectedImportFileName && !isBusy && (
                    <p className="text-[11px] font-mono text-[#D4B483]">
                      Last selected: {selectedImportFileName}
                    </p>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Preview & Confirm Upload Panel */}
          {pendingUploadFile && !importResult && !isBusy && (
            <div className="p-3.5 rounded-2xl bg-[#111318] border border-[#3B5E52] space-y-3">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-1.5 min-w-0">
                  <Eye className="h-4 w-4 text-[#86EFAC] shrink-0" />
                  <p className="text-xs font-bold text-[#F3F4F6]">
                    {preflightReport ? "Format Verified — Preview & Proceed" : "Preview & Proceed"}
                  </p>
                </div>
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10.5px] font-bold bg-[#1C2D27] text-[#86EFAC] border border-[#3B5E52] shrink-0 whitespace-nowrap">
                  <CheckCircle2 className="h-3 w-3 shrink-0" />
                  {preflightReport
                    ? `Format Valid: ${preflightReport.totalRecords} row${
                        preflightReport.totalRecords === 1 ? "" : "s"
                      } verified`
                    : `Ready to Proceed: ${pendingUploadFile.name}`}
                </span>
              </div>

              <div className="flex items-center justify-between gap-2 text-[10.5px] text-[#9CA3AF] flex-wrap">
                <span className="font-mono text-[#D4B483] truncate min-w-0 flex-1">{pendingUploadFile.name}</span>
                {preflightReport && (
                  <span className="uppercase font-mono text-[10px] text-[#6B7280] shrink-0">
                    {preflightReport.format} · {Math.max(1, Math.round(pendingUploadFile.size / 1024))} KB
                  </span>
                )}
              </div>

              {preflightReport && preflightReport.detectedHeaders.length > 0 && (
                <div className="p-2.5 rounded-xl bg-[#1A1D24] border border-[#2E333D] space-y-1.5">
                  <p className="text-[10.5px] font-semibold text-[#F3F4F6]">
                    Detected Columns ({preflightReport.detectedHeaders.length}):
                  </p>
                  <div className="flex flex-wrap gap-1">
                    {preflightReport.detectedHeaders.map((header) => (
                      <span
                        key={header}
                        className="px-1.5 py-0.5 rounded bg-[#111318] border border-[#2E333D] font-mono text-[10px] text-[#D4B483]"
                      >
                        {header}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {automationOption && (
                <label className="p-2.5 rounded-xl bg-[#1C2D27]/50 border border-[#3B5E52]/80 text-[11px] text-[#86EFAC] flex items-start gap-2.5 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={runAutomation}
                    onChange={(e) => setRunAutomation(e.target.checked)}
                    className="mt-0.5 h-3.5 w-3.5 rounded border-[#3B5E52] bg-[#111318] text-[#D4B483] accent-[#86EFAC] shrink-0"
                  />
                  <div className="min-w-0 space-y-0.5">
                    <p className="font-bold text-[#86EFAC]">{automationOption.title}</p>
                    <p className="text-[10.5px] text-[#86EFAC]/90 leading-relaxed">
                      {automationOption.description}
                      {(hasRoomsColumn || hasAutoAllocateColumn) && (
                        <>
                          {" "}
                          Detected{" "}
                          <span className="font-mono font-semibold">
                            {[hasRoomsColumn ? "rooms" : "", hasAutoAllocateColumn ? "auto_allocate" : ""]
                              .filter(Boolean)
                              .join(" & ")}
                          </span>{" "}
                          in your file.
                        </>
                      )}
                    </p>
                  </div>
                </label>
              )}

              {!automationOption && (hasRoomsColumn || hasAutoAllocateColumn) && (
                <div className="p-2.5 rounded-xl bg-[#1C2D27]/50 border border-[#3B5E52]/80 text-[11px] text-[#86EFAC] flex items-start gap-1.5">
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                  <span>
                    Detected{" "}
                    <span className="font-mono font-semibold">
                      {[hasRoomsColumn ? "rooms" : "", hasAutoAllocateColumn ? "auto_allocate" : ""]
                        .filter(Boolean)
                        .join(" & ")}
                    </span>{" "}
                    column{hasRoomsColumn && hasAutoAllocateColumn ? "s" : ""} — seating &amp; invigilator
                    auto-allocation will run when confirmed.
                  </span>
                </div>
              )}

              {preflightReport && preflightReport.warnings.length > 0 && (
                <div className="p-2.5 rounded-xl bg-[#2E261B] border border-[#6B5335] space-y-1">
                  <p className="text-[11px] font-semibold text-[#FCD34D] flex items-center gap-1.5">
                    <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                    Preflight Warnings
                  </p>
                  <ul className="list-disc pl-4 space-y-0.5 text-[10.5px] text-[#FCD34D]/90">
                    {preflightReport.warnings.map((w, idx) => (
                      <li key={idx}>{w}</li>
                    ))}
                  </ul>
                </div>
              )}

              {preflightReport &&
                preflightReport.sampleRows.length > 0 &&
                preflightReport.sampleColumns.length > 0 && (
                  <div className="space-y-1.5">
                    <p className="text-[10.5px] font-semibold text-[#9CA3AF]">
                      Sample Preview (first {preflightReport.sampleRows.length} of{" "}
                      {preflightReport.totalRecords} row{preflightReport.totalRecords === 1 ? "" : "s"}):
                    </p>
                    <div className="overflow-x-auto max-h-60 overflow-y-auto rounded-xl border border-[#2E333D] bg-[#161920]">
                      <table className="w-full text-left border-collapse text-[10px] font-mono">
                        <thead className="sticky top-0 z-10 bg-[#1A1D24]">
                          <tr className="border-b border-[#2E333D] text-[#9CA3AF]">
                            <th className="py-1.5 px-2">Row</th>
                            {preflightReport.sampleColumns.map((col) => (
                              <th key={col} className="py-1.5 px-2 whitespace-nowrap">
                                {col}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#2E333D]/60">
                          {preflightReport.sampleRows.map((row) => (
                            <tr key={row.rowNumber}>
                              <td className="py-1.5 px-2 text-[#6B7280]">{row.rowNumber}</td>
                              {preflightReport.sampleColumns.map((col) => {
                                const val = row.values[col] ?? "";
                                return (
                                  <td
                                    key={col}
                                    className={`py-1.5 px-2 max-w-[160px] truncate ${
                                      val.trim() === "" ? "text-[#6B7280] italic" : "text-[#F3F4F6]"
                                    }`}
                                    title={val || "(empty)"}
                                  >
                                    {val || "—"}
                                  </td>
                                );
                              })}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}

              <div className="flex items-center justify-end gap-2 pt-1 flex-wrap">
                <button
                  type="button"
                  onClick={resetState}
                  className="apple-btn-secondary px-3.5 py-2 text-xs font-semibold"
                >
                  Cancel / Pick Another File
                </button>
                <button
                  type="button"
                  onClick={() => void handleConfirmUpload()}
                  className="apple-btn-primary px-4 py-2 text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <ArrowRight className="h-3.5 w-3.5 shrink-0" />
                  <span>
                    {automationOption && runAutomation
                      ? automationOption.proceedLabel || "Proceed & Run Automation"
                      : "Proceed & Upload"}
                  </span>
                </button>
              </div>
            </div>
          )}

          {/* Loading state */}
          {isBusy && (
            <div className="p-3 rounded-xl bg-[#232730] border border-[#3F4756] flex items-center gap-2 text-[#D4B483]">
              <Loader2 className="h-4 w-4 animate-spin shrink-0" />
              <span>
                {inspectingFile
                  ? `Validating headers & sample rows before uploading ${entityLabel}...`
                  : `Uploading and processing ${entityLabel}...`}
              </span>
            </div>
          )}

          {/* Result / Blocked status banner */}
          {importStatus && !isBusy && (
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

          {/* Pre-upload Blocked Details: Missing Attributes, Row Errors & Sample Preview */}
          {preflightReport && !preflightReport.passed && !isBusy && (
            <div className="space-y-2.5 p-3.5 rounded-2xl bg-[#1A1215] border border-[#7F1D1D]">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <p className="font-bold text-[#FDA4AF] flex items-center gap-1.5 text-xs">
                  <ShieldAlert className="h-4 w-4 shrink-0" />
                  Pre-Upload Validation Blocked Import
                </p>
                <span className="text-[10px] font-mono text-[#FDA4AF]/80 shrink-0">
                  {preflightReport.totalRecords} row{preflightReport.totalRecords === 1 ? "" : "s"} scanned
                </span>
              </div>

              {preflightReport.missingAttributes.length > 0 && (
                <div className="space-y-1.5">
                  <p className="text-[11px] font-semibold text-[#FDA4AF]">
                    Missing or Empty Required Attributes:
                  </p>
                  <ul className="space-y-1">
                    {preflightReport.missingAttributes.map((missing) => (
                      <li
                        key={missing.key}
                        className="p-2 rounded-xl bg-[#2D1A1E] border border-[#7F1D1D]/80 text-[11px] text-[#FDA4AF]"
                      >
                        <div className="font-semibold">
                          {missing.label}{" "}
                          <span className="font-mono text-[10px] text-[#FCD34D]">({missing.key})</span> —{" "}
                          {missing.reason === "all_empty"
                            ? "column exists, but all rows are empty"
                            : "required column not found"}
                        </div>
                        <div className="text-[10px] font-mono text-[#FDA4AF]/85 mt-0.5">
                          Accepted headers: {missing.aliases.join(", ")}
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {preflightReport.rowErrors.length > 0 && (
                <div className="space-y-1">
                  <p className="text-[11px] font-semibold text-[#FDA4AF]">
                    {preflightReport.totalRowErrors > preflightReport.rowErrors.length
                      ? `Row-Level Issues (showing ${preflightReport.rowErrors.length} of ${preflightReport.totalRowErrors}):`
                      : `Row-Level Issues (${preflightReport.rowErrors.length}):`}
                  </p>
                  <div className="max-h-28 overflow-y-auto rounded-xl border border-[#7F1D1D] bg-[#2D1A1E] p-2 space-y-1">
                    {preflightReport.rowErrors.map((err, i) => (
                      <p key={i} className="text-[10.5px] text-[#FDA4AF] font-mono">
                        {err}
                      </p>
                    ))}
                  </div>
                </div>
              )}

              {preflightReport.detectedHeaders.length > 0 && (
                <div className="text-[10.5px] text-[#9CA3AF]">
                  <span className="font-semibold text-[#F3F4F6]">Detected columns: </span>
                  <span className="font-mono text-[#D4B483]">
                    {preflightReport.detectedHeaders.join(", ")}
                  </span>
                </div>
              )}

              {preflightReport.sampleRows.length > 0 && preflightReport.sampleColumns.length > 0 && (
                <div className="space-y-1">
                  <p className="text-[10.5px] font-semibold text-[#9CA3AF]">
                    Sample Rows Inspected (first {preflightReport.sampleRows.length}):
                  </p>
                  <div className="overflow-x-auto max-h-60 overflow-y-auto rounded-xl border border-[#2E333D] bg-[#111318]">
                    <table className="w-full text-left border-collapse text-[10px] font-mono">
                      <thead className="sticky top-0 z-10 bg-[#161920]">
                        <tr className="border-b border-[#2E333D] text-[#9CA3AF]">
                          <th className="py-1.5 px-2">Row</th>
                          {preflightReport.sampleColumns.map((col) => (
                            <th key={col} className="py-1.5 px-2 whitespace-nowrap">
                              {col}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#2E333D]/60">
                        {preflightReport.sampleRows.map((row) => (
                          <tr key={row.rowNumber}>
                            <td className="py-1 px-2 text-[#6B7280]">{row.rowNumber}</td>
                            {preflightReport.sampleColumns.map((col) => {
                              const val = row.values[col] || "";
                              const isMissingReq =
                                requiredAttrs.some((a) => a.key === col) && val.trim() === "";
                              return (
                                <td
                                  key={col}
                                  className={`py-1 px-2 max-w-[140px] truncate ${
                                    isMissingReq ? "text-[#FDA4AF] italic" : "text-[#F3F4F6]"
                                  }`}
                                  title={val || "(empty)"}
                                >
                                  {val || "(empty)"}
                                </td>
                              );
                            })}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Result stats bar */}
          {importResult && (
            <div className="space-y-2.5">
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

              {(importResult.autoAllocatedExams ?? 0) > 0 && (
                <div className="p-3 rounded-xl bg-[#1C2D27]/60 border border-[#3B5E52] text-[11px] text-[#86EFAC] space-y-2">
                  <div className="font-bold flex items-center gap-1.5">
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                    <span>
                      Auto-Allocated {importResult.studentsAllocated ?? 0} candidate(s) across{" "}
                      {importResult.roomsUtilized ?? 0} hall(s) &amp; assigned{" "}
                      {importResult.invigilatorsAssigned ?? 0} invigilator(s)
                    </span>
                  </div>
                  {(importResult.allocationWarnings || []).length > 0 && (
                    <ul className="list-disc pl-4 text-[10.5px] text-[#FCD34D] space-y-0.5 pt-1">
                      {importResult.allocationWarnings!.map((w, idx) => (
                        <li key={idx}>{w}</li>
                      ))}
                    </ul>
                  )}
                  <div className="pt-2 border-t border-[#3B5E52]/60 flex flex-wrap items-center gap-2">
                    <Link
                      href="/root/allocation"
                      onClick={handleClose}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#1C2D27] hover:bg-[#243B33] border border-[#3B5E52] text-[#86EFAC] text-[11px] font-semibold transition-colors whitespace-nowrap"
                    >
                      <span>Open Seating Grid</span>
                      <ArrowRight className="h-3 w-3 shrink-0" />
                    </Link>
                    <Link
                      href="/root/reports"
                      onClick={handleClose}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#1C2D27] hover:bg-[#243B33] border border-[#3B5E52] text-[#86EFAC] text-[11px] font-semibold transition-colors whitespace-nowrap"
                    >
                      <span>Print Door Notices</span>
                      <ArrowRight className="h-3 w-3 shrink-0" />
                    </Link>
                    <Link
                      href="/root/invigilators"
                      onClick={handleClose}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#1C2D27] hover:bg-[#243B33] border border-[#3B5E52] text-[#86EFAC] text-[11px] font-semibold transition-colors whitespace-nowrap"
                    >
                      <span>View Invigilator Duties</span>
                      <ArrowRight className="h-3 w-3 shrink-0" />
                    </Link>
                  </div>
                </div>
              )}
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
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-semibold text-[#D4B483] flex items-center gap-1.5">
                  <KeyRound className="h-3.5 w-3.5 shrink-0" />
                  {importCredentials.length} temporary credential{importCredentials.length === 1 ? "" : "s"} ready
                </p>
                {credentialsDownloaded && (
                  <span className="text-[10px] font-semibold text-[#86EFAC] inline-flex items-center gap-1 whitespace-nowrap">
                    <CheckCircle2 className="h-3 w-3 shrink-0" />
                    {credentialsDownloaded === "xlsx" ? "Excel Downloaded" : "CSV Downloaded"}
                  </span>
                )}
              </div>
              <p className="text-[11px] text-[#D4B483]">
                Download and distribute securely. Passwords are shown only once and are never stored in plaintext.
              </p>
              <div className="max-h-36 overflow-y-auto rounded-lg border border-[#2E333D] bg-[#111318] divide-y divide-[#2E333D]/60 text-[10.5px] font-mono">
                <div className="px-2.5 py-1.5 grid grid-cols-[minmax(88px,0.9fr)_minmax(0,1.6fr)_auto] items-center gap-3 bg-[#1A1D24] text-[9.5px] font-semibold uppercase tracking-wider text-[#6B7280] sticky top-0 z-10">
                  <span className="truncate">{credentialConfig.idLabel}</span>
                  <span className="truncate">Email</span>
                  <span className="text-right shrink-0">Temp Password</span>
                </div>
                {importCredentials.slice(0, 50).map((c, idx) => (
                  <div
                    key={`${c[credentialConfig.idField] ?? idx}-${c.email}`}
                    className="px-2.5 py-1.5 grid grid-cols-[minmax(88px,0.9fr)_minmax(0,1.6fr)_auto] items-center gap-3"
                  >
                    <span className="text-[#F3F4F6] truncate min-w-0">
                      {c[credentialConfig.idField] || credentialConfig.idLabel}
                    </span>
                    <span className="text-[#9CA3AF] truncate min-w-0">{c.email}</span>
                    <span className="text-[#D4B483] shrink-0 text-right">{c.temp_password}</span>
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
                      <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
                    ) : (
                      <FileSpreadsheet className="h-3.5 w-3.5 shrink-0" />
                    )}
                    <span className="whitespace-nowrap">{downloadingCredsXlsx ? "Exporting..." : "Download Excel (.xlsx)"}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleDownloadCredentialsCsv}
                  className={`flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold shadow-sm transition justify-center whitespace-nowrap ${
                    credentialConfig.onDownloadXlsx ? "apple-btn-secondary" : "apple-btn-primary sm:col-span-2"
                  }`}
                >
                  <Download className="h-3.5 w-3.5 shrink-0" />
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

        <div className="px-6 py-3.5 border-t border-[#2E333D]/80 flex items-center justify-end gap-2 shrink-0 bg-[#1A1D24]/95">
          <button
            type="button"
            onClick={handleClose}
            disabled={isBusy}
            className="apple-btn-secondary px-5 py-2 text-xs font-semibold disabled:opacity-40"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
