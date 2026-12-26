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
  EyeOff,
  FileSpreadsheet,
  KeyRound,
  Loader2,
  Printer,
  Sparkles,
  UploadCloud,
  X,
} from "lucide-react";
import type { ApiExamImportPreviewItem, ApiImportValidationResult, ApiRoomSuggestion } from "@/lib/api";

const ALLOWED_IMPORT_EXTENSIONS = [".csv", ".json", ".xlsx"] as const;
const AI_EXTRA_EXTENSIONS = [
  ".pdf",
  ".docx",
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
  ".gif",
  ".bmp",
  ".tif",
  ".tiff",
  ".tsv",
  ".txt",
  ".html",
  ".htm",
  ".md",
  ".xls",
] as const;
const MAX_IMPORT_FILE_BYTES = 5 * 1024 * 1024; // Matches backend MAX_UPLOAD_SIZE_MB = 5
const MAX_AI_BINARY_FILE_BYTES = 10 * 1024 * 1024; // Matches backend MAX_BINARY_BYTES = 10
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
  totalStudentsEnrolled?: number | null;
  examPreviews?: ApiExamImportPreviewItem[];
  roomSuggestion?: ApiRoomSuggestion | null;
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
  return /^[\t\r\n]|^\s*[=+\-@]/.test(val);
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
    .slice(0, 14)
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

function parseUniqueRolls(value: unknown): string[] {
  const raw = Array.isArray(value)
    ? value.map((r) => String(r ?? "").trim())
    : String(value ?? "")
        .split(/[,;\s]+/)
        .map((r) => r.trim());
  const seen = new Set<string>();
  const out: string[] = [];
  for (const r of raw) {
    if (!r) continue;
    const key = r.toUpperCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(r);
    }
  }
  return out;
}

function findMatchingExamPreview(
  ex: Record<string, unknown>,
  previews: ApiExamImportPreviewItem[] | undefined
): ApiExamImportPreviewItem | undefined {
  if (!previews || previews.length === 0) return undefined;
  const code = String(ex.subject_code ?? "").trim().toUpperCase();
  const date = String(ex.exam_date ?? "").trim();
  const session = String(ex.session ?? "").trim().toUpperCase();
  const isAn = session.includes("AN") || session.includes("AFTERNOON");
  return (
    previews.find((p) => {
      const pCode = (p.subject_code || "").trim().toUpperCase();
      const pDate = (p.exam_date || "").trim();
      const pSess = (p.session || "").trim().toUpperCase();
      const pIsAn = pSess.includes("AN") || pSess.includes("AFTERNOON");
      return pCode === code && pDate === date && pIsAn === isAn;
    }) ||
    previews.find(
      (p) =>
        (p.subject_code || "").trim().toUpperCase() === code &&
        (p.exam_date || "").trim() === date
    )
  );
}

function buildReportFromBackendPreflight(
  fileName: string,
  res: ApiImportValidationResult,
  attributes: ImportAttributeSpec[]
): PreflightReport {
  const detectedColumns = res.detected_columns || [];
  const missingRequiredColumns = res.missing_required_columns || [];
  const detectedSet = new Set(detectedColumns.map(normalizeColumnKey));
  const missingSet = new Set(missingRequiredColumns.map(normalizeColumnKey));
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
    detectedColumns.length > 0
      ? detectedColumns
      : Array.from(new Set(rawSampleRows.flatMap((row) => Object.keys(row || {}))))
  ).slice(0, 14);

  return {
    passed,
    fileName,
    format: "xlsx",
    totalRecords: res.total_records,
    detectedHeaders: detectedColumns,
    attributeStatuses,
    missingAttributes,
    rowErrors: rowErrors.slice(0, MAX_DISPLAYED_PREFLIGHT_ERRORS),
    totalRowErrors: res.total_row_errors ?? rowErrors.length,
    warnings: res.warnings || [],
    sampleRows,
    sampleColumns,
    totalStudentsEnrolled: res.total_students_enrolled ?? null,
    examPreviews: res.exam_previews || [],
    roomSuggestion: res.room_suggestion ?? null,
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
  onPreflight?: (file: File, options?: { aiParsed?: boolean }) => Promise<ApiImportValidationResult>;
  onGeminiParse?: (
    file: File,
    apiKey: string
  ) => Promise<{
    exams: Record<string, unknown>[];
    count: number;
    model: string;
    detected_format?: string;
    total_students?: number;
    departments?: string[];
    warnings?: string[];
    verified?: boolean;
  }>;
  onUpload: (
    file: File,
    options?: { autoAllocate?: boolean; rooms?: string; aiParsed?: boolean }
  ) => Promise<BulkImportSummary>;
  onDownloadTemplate: (format: "csv" | "json" | "xlsx") => Promise<void> | void;
  onImportSuccess?: () => Promise<void> | void;
  roomsInputConfig?: {
    label: string;
    placeholder: string;
    hint?: string;
  };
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
  onGeminiParse,
  onUpload,
  onDownloadTemplate,
  onImportSuccess,
  roomsInputConfig,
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
  const [showColumnGuide, setShowColumnGuide] = useState(Boolean(defaultShowOptional));
  const [showSamplePreview, setShowSamplePreview] = useState(false);
  const [runAutomation, setRunAutomation] = useState(Boolean(automationOption?.enabledByDefault));
  const [roomsInput, setRoomsInput] = useState<string>("");
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [useGeminiAi, setUseGeminiAi] = useState(false);
  const [showGeminiPanel, setShowGeminiPanel] = useState(false);
  const [geminiApiKey, setGeminiApiKey] = useState<string>(() => {
    if (typeof window === "undefined") return "";
    try {
      return localStorage.getItem("gkce_gemini_api_key") || "";
    } catch {
      return "";
    }
  });
  const [showGeminiKey, setShowGeminiKey] = useState(false);
  const [geminiModelUsed, setGeminiModelUsed] = useState<string>("");
  const [geminiMeta, setGeminiMeta] = useState<{
    detectedFormat: string;
    totalStudents: number;
    departments: string[];
    warnings: string[];
    verified?: boolean;
  } | null>(null);
  const [geminiExamsPreview, setGeminiExamsPreview] = useState<Record<string, unknown>[]>([]);
  const [pendingAiFile, setPendingAiFile] = useState<File | null>(null);
  const [lastFailedFile, setLastFailedFile] = useState<File | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const handleGeminiKeyChange = (val: string) => {
    setGeminiApiKey(val);
    if (typeof window !== "undefined") {
      try {
        if (val.trim()) {
          localStorage.setItem("gkce_gemini_api_key", val.trim());
        } else {
          localStorage.removeItem("gkce_gemini_api_key");
        }
      } catch {
        // Ignore storage access errors
      }
    }
  };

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
    setShowSamplePreview(false);
    setRunAutomation(Boolean(automationOption?.enabledByDefault));
    setRoomsInput("");
    setIsDraggingFile(false);
    setUseGeminiAi(false);
    setShowGeminiPanel(false);
    setGeminiModelUsed("");
    setGeminiMeta(null);
    setGeminiExamsPreview([]);
    setPendingAiFile(null);
    setLastFailedFile(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const handleClose = () => {
    if (isBusy) return;
    resetState();
    onClose();
  };

  const inspectFileBeforeUpload = async (
    file: File,
    options?: { aiParsed?: boolean }
  ): Promise<PreflightReport | null> => {
    const lower = file.name.toLowerCase();
    const hasSchema = Boolean(attributes && attributes.length > 0);

    // For exam imports (onGeminiParse present), always run backend preflight on CSV/JSON/XLSX
    // so the preview shows exact DB-backed enrolled student counts for every exam.
    if (
      onPreflight &&
      onGeminiParse &&
      (lower.endsWith(".xlsx") || lower.endsWith(".csv") || lower.endsWith(".json") || lower.endsWith(".pdf"))
    ) {
      const backendRes = await onPreflight(file, options);
      const report = buildReportFromBackendPreflight(file.name, backendRes, attributes || []);
      report.format = lower.endsWith(".csv")
        ? "csv"
        : lower.endsWith(".json")
        ? "json"
        : "xlsx";
      return report;
    }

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
      const backendRes = await onPreflight(file, options);
      return buildReportFromBackendPreflight(file.name, backendRes, attributes || []);
    }

    return null;
  };

  const processFile = async (file: File, forceGemini = false) => {
    if (isBusy && !forceGemini) return;

    const lowerName = file.name.toLowerCase();
    const isAiExtraFormat =
      AI_EXTRA_EXTENSIONS.some((ext) => lowerName.endsWith(ext)) ||
      file.type === "application/pdf" ||
      file.type.startsWith("image/");

    if (isAiExtraFormat && !onGeminiParse) {
      setSelectedImportFileName(file.name);
      setImportStatusType("error");
      setImportStatus(
        `Unsupported file "${file.name}". Allowed formats: .csv, .json, and .xlsx.`
      );
      if (fileInputRef.current) fileInputRef.current.value = "";
      return;
    }

    if (!isAiExtraFormat) {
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
    } else if (file.size === 0) {
      setImportStatusType("error");
      setImportStatus(`Selected file "${file.name}" is empty.`);
      if (fileInputRef.current) fileInputRef.current.value = "";
      return;
    } else if (file.size > MAX_AI_BINARY_FILE_BYTES) {
      setImportStatusType("error");
      setImportStatus(`File "${file.name}" exceeds the 10 MB limit for Gemini AI parsing.`);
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

    // Step 1: Optional Gemini AI extraction, then pre-upload attribute & sample row inspection
    setInspectingFile(true);
    setGeminiModelUsed("");
    setGeminiMeta(null);
    setGeminiExamsPreview([]);
    setPendingAiFile(null);
    setLastFailedFile(null);
    setImportStatusType("idle");

    const isPdfFile = lowerName.endsWith(".pdf") || file.type === "application/pdf";
    let fileForInspect: File = file;
    let parsedByAi = false;

    // Fast-path: for PDFs, try deterministic backend JNTUA extraction first (no API key or fetch errors!)
    if (isPdfFile && onPreflight && onGeminiParse && !forceGemini) {
      setImportStatus(`Reading and formatting ${file.name}...`);
      try {
        const pdfReport = await inspectFileBeforeUpload(file, { aiParsed: false });
        if (pdfReport && pdfReport.passed) {
          setPreflightReport(pdfReport);
          setInspectingFile(false);
          let uploadSnapshot: File = file;
          try {
            const buffer = await file.arrayBuffer();
            uploadSnapshot = new File([buffer], file.name, {
              type: file.type || "application/pdf",
              lastModified: file.lastModified,
            });
          } catch {
            uploadSnapshot = file;
          }
          setPendingUploadFile(uploadSnapshot);
          setImportStatusType("idle");
          setImportStatus("");
          if (fileInputRef.current) fileInputRef.current.value = "";
          return;
        }
      } catch {
        // Not a deterministic JNTUA text PDF — fall through cleanly to Gemini AI
      }
    }

    const shouldUseGemini = Boolean(
      onGeminiParse && (forceGemini || useGeminiAi || isAiExtraFormat)
    );
    if (shouldUseGemini && onGeminiParse) {
      const trimmedKey = geminiApiKey.trim();
      if (!useGeminiAi) setUseGeminiAi(true);
      setImportStatus(`AI is reading ${file.name} and extracting exam preview...`);
      try {
        const aiRes = await onGeminiParse(file, trimmedKey);
        const normalizedName = file.name.replace(/\.[^.]+$/, "") + "_gemini.json";
        const jsonBlob = new Blob([JSON.stringify({ exams: aiRes.exams }, null, 2)], {
          type: "application/json",
        });
        fileForInspect = new File([jsonBlob], normalizedName, { type: "application/json" });
        setGeminiModelUsed(aiRes.model || "gemini-2.5-flash");
        setGeminiMeta({
          detectedFormat: aiRes.detected_format || "SEM Document",
          totalStudents: aiRes.total_students ?? 0,
          departments: aiRes.departments || [],
          warnings: aiRes.warnings || [],
          verified: aiRes.verified,
        });
        setGeminiExamsPreview(Array.isArray(aiRes.exams) ? aiRes.exams : []);
        parsedByAi = true;
      } catch (err: unknown) {
        const errStatus = (err as { status?: number })?.status;
        const errMsg = err instanceof Error ? err.message : "Gemini AI could not parse this file.";
        if (errMsg.toLowerCase().includes("missing gemini api key")) {
          setShowGeminiPanel(true);
          setPendingAiFile(file);
        }
        setInspectingFile(false);
        setPendingUploadFile(null);
        setImportStatusType("error");
        setImportStatus(
          errStatus === 401
            ? "Your session expired. Please sign in again and retry."
            : errMsg.toLowerCase().includes("missing gemini api key")
            ? `No Gemini API key configured on the server. Paste your key below to parse "${file.name}".`
            : `Gemini AI parsing failed: ${errMsg}`
        );
        if (fileInputRef.current) fileInputRef.current.value = "";
        return;
      }
    }

    setImportStatus(`Inspecting attributes & rows in ${fileForInspect.name}...`);

    let report: PreflightReport | null = null;
    try {
      report = await inspectFileBeforeUpload(fileForInspect, { aiParsed: parsedByAi });
    } catch (err: unknown) {
      const errStatus = (err as { status?: number })?.status;
      // Never open the Gemini AI key panel for auth (401/403) or server/network errors
      if (errStatus === 401 || errStatus === 403) {
        setInspectingFile(false);
        setPendingUploadFile(null);
        setImportStatusType("error");
        setImportStatus("Session expired or unauthorized. Please sign in again and re-upload your file.");
        if (fileInputRef.current) fileInputRef.current.value = "";
        return;
      }
      if (
        onGeminiParse &&
        !shouldUseGemini &&
        !forceGemini &&
        typeof errStatus === "number" &&
        [400, 415, 422].includes(errStatus)
      ) {
        setUseGeminiAi(true);
        setImportStatus(`Standard format check did not match "${file.name}". Trying server/AI extraction...`);
        setInspectingFile(false);
        await processFile(file, true);
        return;
      }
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
        const hasHeaderMismatch = report.missingAttributes.some(
          (m) => m.reason === "missing_column"
        );
        if (onGeminiParse && !shouldUseGemini && !forceGemini && hasHeaderMismatch) {
          setUseGeminiAi(true);
          setImportStatus(`"${file.name}" is a custom/non-standard format. Trying server/AI extraction...`);
          await processFile(file, true);
          return;
        }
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
          onGeminiParse && !shouldUseGemini
            ? `"${fileForInspect.name}" does not match the standard table headers (${summaryParts.join(" and ")}). Paste a Gemini API key or click "Parse with Gemini AI" to import any format.`
            : `Upload blocked for "${fileForInspect.name}": ${summaryParts.join(" and ")}. Fix the file and select it again.`
        );
        if (fileInputRef.current) fileInputRef.current.value = "";
        return;
      }
    }

    // Snapshot file bytes in memory so disk edits/syncing (e.g., Excel/OneDrive)
    // before clicking Upload don't trigger ERR_UPLOAD_FILE_CHANGED ("Failed to fetch").
    let uploadSnapshot: File = fileForInspect;
    try {
      const buffer = await fileForInspect.arrayBuffer();
      uploadSnapshot = new File([buffer], fileForInspect.name, {
        type: fileForInspect.type,
        lastModified: fileForInspect.lastModified,
      });
    } catch {
      uploadSnapshot = fileForInspect;
    }

    // Auto-expand preview table for AI-parsed or preflighted SEM files so user can verify before Proceed
    if (parsedByAi || Boolean(onGeminiParse)) {
      setShowSamplePreview(true);
    }

    // Step 2: Hold file for explicit user confirmation before uploading
    setPendingUploadFile(uploadSnapshot);
    setImportStatusType("idle");
    setImportStatus("");
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const handleConfirmUpload = async (overrideRooms?: string, forceAutoAllocate?: boolean) => {
    if (!pendingUploadFile || isBusy) return;

    const effectiveAutoAllocate = forceAutoAllocate !== undefined ? forceAutoAllocate : runAutomation;
    const effectiveRooms = (overrideRooms !== undefined ? overrideRooms : roomsInput).trim() || undefined;
    if (overrideRooms !== undefined) setRoomsInput(overrideRooms);
    if (forceAutoAllocate !== undefined) setRunAutomation(forceAutoAllocate);

    const fileToUpload = pendingUploadFile;
    setImportLoading(true);
    setImportStatusType("idle");
    setImportStatus(
      `Pre-check passed (${preflightReport ? `${preflightReport.totalRecords} rows` : fileToUpload.name}). Uploading...`
    );

    try {
      const isAiParsed = Boolean(geminiModelUsed);
      const res = await onUpload(
        fileToUpload,
        automationOption
          ? {
              autoAllocate: effectiveAutoAllocate,
              rooms: effectiveRooms,
              aiParsed: isAiParsed,
            }
          : effectiveRooms
          ? { rooms: effectiveRooms, aiParsed: isAiParsed }
          : isAiParsed
          ? { aiParsed: true }
          : undefined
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
        try {
          await onImportSuccess();
        } catch (refreshErr: unknown) {
          const refreshMsg =
            refreshErr instanceof Error
              ? refreshErr.message
              : "Could not refresh the list automatically.";
          setImportStatusType("warning");
          setImportStatus(
            `Imported ${res.imported_count} of ${res.total_records} ${entityLabel}, but refreshing the view failed: ${refreshMsg}`
          );
        }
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

  const handleDownloadPreviewCsv = (
    rows: Array<{
      subject_code: string;
      subject_name: string;
      exam_date: string;
      session: string;
      department: string;
      semester: string;
      exam_subdivision: string;
      enrolled_students_count: number;
      roll_from?: string;
      roll_to?: string;
      rooms: string;
    }>
  ) => {
    if (!rows.length) return;
    const headers = [
      "subject_code",
      "subject_name",
      "exam_date",
      "session",
      "department",
      "semester",
      "exam_subdivision",
      "enrolled_students_count",
      "roll_from",
      "roll_to",
      "rooms",
    ];
    const lines = [
      headers.join(","),
      ...rows.map((r) =>
        [
          r.subject_code,
          r.subject_name,
          r.exam_date,
          r.session,
          r.department,
          r.semester,
          r.exam_subdivision,
          String(r.enrolled_students_count),
          r.roll_from || "",
          r.roll_to || "",
          r.rooms,
        ]
          .map(sanitizeCsvCell)
          .join(",")
      ),
    ];
    const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
    triggerBlobDownload(
      blob,
      `exam_import_preview_${new Date().toISOString().slice(0, 10)}.csv`
    );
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
      <div
        className={`apple-glass-modal rounded-3xl w-full shadow-2xl max-h-[88vh] flex flex-col overflow-hidden border border-slate-200 transition-all ${
          pendingUploadFile && !importResult ? "max-w-2xl" : "max-w-lg"
        }`}
      >
        {/* Header */}
        <div className="px-6 pt-5 pb-4 border-b border-slate-200/70 flex items-start justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h3 className="text-base font-bold text-slate-900 tracking-tight">{title}</h3>
            <p className="text-xs text-slate-600 mt-0.5">
              {onGeminiParse
                ? "Any format supported: .xlsx, .csv, .json, .pdf, .docx, images (.png/.jpg/.webp), .tsv, .txt"
                : "Supports .xlsx, .csv, or .json (max 5 MB)"}
            </p>
          </div>
          <button
            type="button"
            onClick={handleClose}
            disabled={isBusy}
            aria-label="Close import modal"
            className="p-1.5 -mr-1.5 -mt-1 rounded-xl text-slate-500 hover:text-slate-900 hover:bg-slate-100 disabled:opacity-40 transition-colors shrink-0"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="px-6 py-5 overflow-y-auto flex-1 space-y-4 text-xs text-slate-600">
          {/* Step 1: Pick a File */}
          {!importResult && !pendingUploadFile && (
            <>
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
                className={`rounded-2xl border-2 border-dashed px-6 py-9 text-center transition-colors cursor-pointer ${
                  isDraggingFile
                    ? "border-[#D4B483] bg-slate-100/60"
                    : "border-slate-200 bg-white/70 hover:border-[#D4B483]/60"
                } ${isBusy ? "opacity-60 pointer-events-none" : ""}`}
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  accept={
                    onGeminiParse
                      ? ".csv,.json,.xlsx,.xls,.tsv,.txt,.pdf,.docx,.png,.jpg,.jpeg,.webp,.gif,.bmp,.tif,.tiff,.html,.htm,.md,text/*,application/json,application/pdf,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.openxmlformats-officedocument.wordprocessingml.document,image/*"
                      : ".csv,.json,.xlsx,text/csv,application/csv,application/json,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                  }
                  onChange={handleFileChange}
                  disabled={isBusy}
                  className="hidden"
                />
                <div className="flex flex-col items-center gap-2">
                  {isBusy ? (
                    <Loader2 className="h-7 w-7 text-amber-700 animate-spin" />
                  ) : (
                    <UploadCloud className="h-7 w-7 text-amber-700" />
                  )}
                  <p className="text-sm font-semibold text-slate-900">
                    {inspectingFile
                      ? `Checking ${selectedImportFileName}...`
                      : importLoading
                      ? `Uploading ${selectedImportFileName}...`
                      : "Drop file here or click to browse"}
                  </p>
                  <p className="text-[11px] text-slate-500">
                    {onGeminiParse
                      ? "Any SEM format: Excel, CSV, JSON, PDF, Word (.docx), Image, TSV, or Text (AI preview)"
                      : "Excel (.xlsx), CSV, or JSON"}
                    {useGeminiAi && onGeminiParse ? " · Gemini AI ON" : ""}
                  </p>
                </div>
              </div>

              {/* Optional Gemini AI API Key button & expandable panel */}
              {onGeminiParse && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <button
                      type="button"
                      onClick={() => {
                        const nextOpen = !showGeminiPanel;
                        setShowGeminiPanel(nextOpen);
                        if (nextOpen && !useGeminiAi) setUseGeminiAi(true);
                      }}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[11px] font-semibold border transition-colors ${
                        useGeminiAi
                          ? "bg-blue-50 text-blue-700 border-blue-200 hover:bg-blue-100"
                          : "bg-white text-slate-700 border-slate-200 hover:bg-slate-50"
                      }`}
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      <span>{useGeminiAi ? "AI Any-Format Enabled" : "SEM Any-Format Auto-Upload (Gemini AI)"}</span>
                      {geminiApiKey.trim() && (
                        <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                      )}
                    </button>

                    {useGeminiAi && (
                      <button
                        type="button"
                        onClick={() => {
                          setUseGeminiAi(false);
                          setShowGeminiPanel(false);
                          setPendingAiFile(null);
                        }}
                        className="text-[11px] text-slate-500 hover:text-slate-700"
                      >
                        Disable AI
                      </button>
                    )}
                  </div>

                  {showGeminiPanel && (
                    <div className="p-3 rounded-xl bg-blue-50/50 border border-blue-200/80 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <label className="text-[11px] font-semibold text-slate-800 flex items-center gap-1.5">
                          <KeyRound className="h-3.5 w-3.5 text-blue-600" />
                          Paste your Gemini API Key
                        </label>
                        {geminiApiKey.trim() && (
                          <button
                            type="button"
                            onClick={() => handleGeminiKeyChange("")}
                            className="text-[10px] font-medium text-rose-600 hover:underline"
                          >
                            Clear
                          </button>
                        )}
                      </div>
                      <div className="relative">
                        <input
                          type={showGeminiKey ? "text" : "password"}
                          value={geminiApiKey}
                          onChange={(e) => handleGeminiKeyChange(e.target.value)}
                          placeholder="Paste your Gemini API key..."
                          autoComplete="off"
                          className="w-full h-9 pl-3 pr-9 rounded-lg bg-white border border-slate-300 text-xs font-mono text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
                        />
                        <button
                          type="button"
                          onClick={() => setShowGeminiKey((prev) => !prev)}
                          aria-label={showGeminiKey ? "Hide API key" : "Show API key"}
                          className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                        >
                          {showGeminiKey ? (
                            <EyeOff className="h-3.5 w-3.5" />
                          ) : (
                            <Eye className="h-3.5 w-3.5" />
                          )}
                        </button>
                      </div>
                      <p className="text-[10px] text-slate-600 leading-relaxed">
                        Upload any SEM format (PDF, image/screenshot, Word .docx, Excel, CSV, TSV, JSON, or text) — AI extracts &amp; normalizes exams and roll numbers into a full preview first, then clicking Proceed automatically assigns students, rooms, and invigilators. Key is saved locally in your browser only; never stored on the server.
                      </p>
                      {pendingAiFile && geminiApiKey.trim() && (
                        <button
                          type="button"
                          onClick={() => void processFile(pendingAiFile, true)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 text-white text-[11px] font-semibold hover:bg-blue-700 transition-colors"
                        >
                          <Sparkles className="h-3.5 w-3.5" />
                          <span>Parse &quot;{pendingAiFile.name}&quot; with AI &amp; Preview</span>
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Template links & optional column guide toggle */}
              <div className="flex items-center justify-between gap-3 flex-wrap text-[11px]">
                <div className="flex items-center gap-2.5">
                  <span className="text-slate-500">Sample:</span>
                  <button
                    type="button"
                    disabled={Boolean(downloadingTemplate)}
                    onClick={() => void handleTemplateClick("xlsx")}
                    className="text-emerald-700 hover:underline font-semibold disabled:opacity-50"
                  >
                    {downloadingTemplate === "xlsx" ? "Downloading..." : "Excel (.xlsx)"}
                  </button>
                  <span className="text-[#2E333D]">·</span>
                  <button
                    type="button"
                    disabled={Boolean(downloadingTemplate)}
                    onClick={() => void handleTemplateClick("csv")}
                    className="text-amber-700 hover:underline font-semibold disabled:opacity-50"
                  >
                    {downloadingTemplate === "csv" ? "Downloading..." : "CSV"}
                  </button>
                  <span className="text-[#2E333D]">·</span>
                  <button
                    type="button"
                    disabled={Boolean(downloadingTemplate)}
                    onClick={() => void handleTemplateClick("json")}
                    className="text-blue-700 hover:underline font-semibold disabled:opacity-50"
                  >
                    {downloadingTemplate === "json" ? "Downloading..." : "JSON"}
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => setShowColumnGuide((prev) => !prev)}
                  className="inline-flex items-center gap-1 text-slate-600 hover:text-slate-900 font-medium"
                >
                  <span>{showColumnGuide ? "Hide columns" : "Expected columns"}</span>
                  {showColumnGuide ? (
                    <ChevronUp className="h-3.5 w-3.5" />
                  ) : (
                    <ChevronDown className="h-3.5 w-3.5" />
                  )}
                </button>
              </div>

              {showColumnGuide && (
                <div className="border-l-2 border-slate-200 pl-3.5 py-0.5 space-y-1.5 text-[11px]">
                  {highlightBanner && (
                    <p className="text-emerald-700 leading-relaxed">{highlightBanner}</p>
                  )}
                  {requiredHint && (
                    <p className="text-slate-600 leading-relaxed">{requiredHint}</p>
                  )}
                  {attributes && attributes.length > 0 ? (
                    <div className="space-y-1 pt-0.5">
                      {requiredAttrs.length > 0 && (
                        <p className="text-slate-900">
                          <span className="text-rose-700 font-semibold">Required: </span>
                          {requiredAttrs.map((a, i) => (
                            <React.Fragment key={a.key}>
                              {i > 0 && ", "}
                              <code className="text-amber-700 font-mono">{a.key}</code>
                            </React.Fragment>
                          ))}
                        </p>
                      )}
                      {optionalAttrs.length > 0 && (
                        <p className="text-slate-600">
                          <span className="text-slate-500 font-semibold">Optional: </span>
                          {optionalAttrs.map((a) => a.key).join(", ")}
                        </p>
                      )}
                    </div>
                  ) : (
                    columnsText && (
                      <p className="text-slate-600 font-mono">{columnsText}</p>
                    )
                  )}
                </div>
              )}
            </>
          )}

          {/* Step 2: Ready to Upload */}
          {pendingUploadFile && !importResult && !isBusy && (
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-3 py-2 border-b border-slate-200/70">
                <div className="flex items-center gap-3 min-w-0">
                  <FileSpreadsheet className="h-5 w-5 text-emerald-700 shrink-0" />
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-slate-900 truncate">{pendingUploadFile.name}</p>
                    <p className="text-[11px] text-slate-600 flex flex-wrap items-center gap-1.5">
                      <span>
                        {preflightReport
                          ? `${preflightReport.totalRecords} row${preflightReport.totalRecords === 1 ? "" : "s"} · ${Math.max(1, Math.round(pendingUploadFile.size / 1024))} KB`
                          : `${Math.max(1, Math.round(pendingUploadFile.size / 1024))} KB`}
                      </span>
                      {(() => {
                        const previewTotal =
                          preflightReport?.totalStudentsEnrolled ??
                          (geminiMeta && geminiMeta.totalStudents > 0 ? geminiMeta.totalStudents : null);
                        if (previewTotal === null || previewTotal === undefined) return null;
                        return (
                          <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 font-bold text-[10.5px]">
                            {previewTotal} Student{previewTotal === 1 ? "" : "s"} Enrolled
                          </span>
                        );
                      })()}
                    </p>
                  </div>
                </div>
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 shrink-0">
                  {geminiModelUsed && (
                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-blue-50 text-blue-700 border border-blue-200 mr-1 text-[10px]">
                      <Sparkles className="h-3 w-3" />
                      Gemini AI
                    </span>
                  )}
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Ready
                </span>
              </div>

              {automationOption && (
                <label className="flex items-start gap-2.5 cursor-pointer select-none py-1">
                  <input
                    type="checkbox"
                    checked={runAutomation}
                    onChange={(e) => setRunAutomation(e.target.checked)}
                    className="mt-0.5 h-3.5 w-3.5 rounded border-emerald-200 bg-white accent-[#86EFAC] shrink-0"
                  />
                  <div className="min-w-0 space-y-0.5">
                    <p className="font-semibold text-slate-900">{automationOption.title}</p>
                    <p className="text-[11px] text-slate-600 leading-relaxed">
                      {automationOption.description}
                    </p>
                  </div>
                </label>
              )}

              {!automationOption && (hasRoomsColumn || hasAutoAllocateColumn) && (
                <p className="text-[11px] text-emerald-700 flex items-center gap-1.5">
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                  <span>Seating &amp; invigilator auto-allocation will run on upload.</span>
                </p>
              )}

              {geminiMeta && (
                <div className="p-3 rounded-2xl bg-blue-50/60 border border-blue-200/80 space-y-2 text-[11px]">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white border border-blue-200 text-blue-700 font-semibold">
                      <Sparkles className="h-3 w-3" />
                      {geminiMeta.detectedFormat}
                    </span>
                    {geminiMeta.verified !== undefined && (
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-semibold border ${
                          geminiMeta.verified
                            ? "bg-emerald-50 border-emerald-200 text-emerald-700"
                            : "bg-amber-50 border-amber-200 text-amber-800"
                        }`}
                      >
                        <CheckCircle2 className="h-3 w-3" />
                        {geminiMeta.verified ? "Source-Verified" : "Needs Review"}
                      </span>
                    )}
                    <span className="text-slate-700 font-semibold">
                      {preflightReport?.totalRecords ?? 0} exam{(preflightReport?.totalRecords ?? 0) === 1 ? "" : "s"}
                    </span>
                    {geminiMeta.totalStudents > 0 && (
                      <span className="text-emerald-700 font-semibold">
                        · {geminiMeta.totalStudents} unique student{geminiMeta.totalStudents === 1 ? "" : "s"}
                      </span>
                    )}
                    {geminiMeta.departments.length > 0 && (
                      <span className="text-slate-600">
                        · Depts: {geminiMeta.departments.join(", ")}
                      </span>
                    )}
                  </div>
                  <p className="text-[10.5px] text-slate-600">
                    Review the normalized preview below. Clicking Proceed will automatically create any new departments/roll numbers, enroll students, and assign free rooms &amp; invigilators.
                  </p>
                  {geminiMeta.warnings.length > 0 && (
                    <div className="border-l-2 border-amber-300 pl-2.5 text-[10.5px] text-amber-800 space-y-0.5">
                      {geminiMeta.warnings.map((w, i) => (
                        <p key={i}>{w}</p>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {preflightReport && preflightReport.warnings.length > 0 && (
                <div className="border-l-2 border-[#FCD34D]/60 pl-3 space-y-0.5 text-[11px] text-amber-700">
                  {preflightReport.warnings.map((w, idx) => (
                    <p key={idx}>{w}</p>
                  ))}
                </div>
              )}

              {/* Dedicated Always-Visible AI Format Preview Table (shown before assigning) */}
              {geminiExamsPreview.length > 0 && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <p className="text-[11px] font-bold text-slate-900 flex items-center gap-1.5">
                      <Eye className="h-3.5 w-3.5 text-blue-600" />
                      <span>
                        AI Extracted Preview ({geminiExamsPreview.length} exam
                        {geminiExamsPreview.length === 1 ? "" : "s"} — review before assigning)
                      </span>
                    </p>
                    <button
                      type="button"
                      onClick={() =>
                        handleDownloadPreviewCsv(
                          geminiExamsPreview.map((ex) => {
                            const rawRolls = parseUniqueRolls(ex.roll_numbers);
                            const sortedRolls = [...rawRolls].sort();
                            const matchedPreview = findMatchingExamPreview(
                              ex,
                              preflightReport?.examPreviews
                            );
                            const enrolledCnt =
                              rawRolls.length > 0
                                ? rawRolls.length
                                : matchedPreview?.enrolled_students_count ?? 0;
                            return {
                              subject_code: String(ex.subject_code ?? ""),
                              subject_name: String(ex.subject_name ?? ""),
                              exam_date: String(ex.exam_date ?? ""),
                              session: String(ex.session ?? "Morning (FN)"),
                              department: String(ex.department ?? "GEN"),
                              semester: ex.semester != null ? String(ex.semester) : "",
                              exam_subdivision: String(ex.exam_subdivision ?? "REGULAR").toUpperCase(),
                              enrolled_students_count: enrolledCnt,
                              roll_from: sortedRolls[0] || matchedPreview?.roll_from || "",
                              roll_to: sortedRolls[sortedRolls.length - 1] || matchedPreview?.roll_to || "",
                              rooms: String(ex.rooms ?? "AUTO") || "AUTO",
                            };
                          })
                        )
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-blue-200 text-blue-700 hover:bg-blue-50 text-[10.5px] font-semibold transition"
                    >
                      <Download className="h-3 w-3" />
                      <span>Download Preview (.csv)</span>
                    </button>
                  </div>
                  <div className="overflow-x-auto max-h-64 overflow-y-auto rounded-xl border border-blue-200 bg-white">
                    <table className="w-full text-left border-collapse text-[10.5px]">
                      <thead className="sticky top-0 z-10 bg-slate-50 border-b border-slate-200 text-slate-600">
                        <tr>
                          <th className="py-2 px-2.5 font-semibold">#</th>
                          <th className="py-2 px-2.5 font-semibold whitespace-nowrap">Subject</th>
                          <th className="py-2 px-2.5 font-semibold whitespace-nowrap">Date &amp; Session</th>
                          <th className="py-2 px-2.5 font-semibold whitespace-nowrap">Branch / Sem</th>
                          <th className="py-2 px-2.5 font-semibold whitespace-nowrap">Type</th>
                          <th className="py-2 px-2.5 font-semibold whitespace-nowrap">Students</th>
                          <th className="py-2 px-2.5 font-semibold whitespace-nowrap">Rooms</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {geminiExamsPreview.map((ex, idx) => {
                          const code = String(ex.subject_code ?? "—");
                          const name = String(ex.subject_name ?? "—");
                          const dateStr = String(ex.exam_date ?? "—");
                          const sessionStr = String(ex.session ?? "Morning (FN)");
                          const startTime = String(ex.start_time ?? "");
                          const dept = String(ex.department ?? "GEN");
                          const sem = ex.semester != null ? String(ex.semester) : "—";
                          const subdiv = String(ex.exam_subdivision ?? "REGULAR").toUpperCase();
                          const roomsStr = String(ex.rooms ?? "AUTO") || "AUTO";
                          const rawRolls = parseUniqueRolls(ex.roll_numbers);
                          const rollPreview = rawRolls.slice(0, 3).join(", ");
                          const extraRolls = rawRolls.length > 3 ? ` +${rawRolls.length - 3}` : "";

                          const matchedPreview = findMatchingExamPreview(
                            ex,
                            preflightReport?.examPreviews
                          );
                          const enrolledCount =
                            rawRolls.length > 0
                              ? rawRolls.length
                              : matchedPreview?.enrolled_students_count ?? null;

                          return (
                            <tr key={`${code}-${idx}`} className="hover:bg-blue-50/40 align-top">
                              <td className="py-2 px-2.5 text-slate-400 font-mono">{idx + 1}</td>
                              <td className="py-2 px-2.5 max-w-[190px]">
                                <p className="font-mono font-semibold text-slate-900 truncate" title={code}>
                                  {code}
                                </p>
                                <p className="text-[10px] text-slate-600 truncate" title={name}>
                                  {name}
                                </p>
                              </td>
                              <td className="py-2 px-2.5 whitespace-nowrap">
                                <p className="font-mono text-slate-900">{dateStr}</p>
                                <p className="text-[10px] text-slate-500">
                                  {sessionStr.includes("AN") ? "AN" : "FN"}
                                  {startTime ? ` · ${startTime}` : ""}
                                </p>
                              </td>
                              <td className="py-2 px-2.5 whitespace-nowrap">
                                <span className="inline-block px-1.5 py-0.5 rounded bg-slate-100 text-slate-800 font-semibold text-[10px]">
                                  {dept}
                                </span>
                                <span className="text-[10px] text-slate-500 ml-1">Sem {sem}</span>
                              </td>
                              <td className="py-2 px-2.5 whitespace-nowrap">
                                <span
                                  className={`inline-block px-1.5 py-0.5 rounded text-[9.5px] font-bold ${
                                    subdiv === "SUPPLEMENTARY"
                                      ? "bg-amber-100 text-amber-800"
                                      : "bg-emerald-100 text-emerald-800"
                                  }`}
                                >
                                  {subdiv === "SUPPLEMENTARY"
                                    ? "SUPPLY"
                                    : subdiv === "REGULAR"
                                    ? "REGULAR"
                                    : subdiv}
                                </span>
                              </td>
                              <td className="py-2 px-2.5 max-w-[160px]" title={rawRolls.join(", ") || "Enrolled by branch/semester"}>
                                {rawRolls.length > 0 ? (
                                  <>
                                    <p className="font-bold text-slate-900">{rawRolls.length} enrolled</p>
                                    <p className="font-mono text-[9.5px] text-slate-500 truncate">
                                      {rollPreview}{extraRolls}
                                    </p>
                                  </>
                                ) : enrolledCount !== null ? (
                                  <>
                                    <p className="font-bold text-emerald-700">{enrolledCount} enrolled</p>
                                    <p className="text-[9.5px] text-slate-500">By branch / sem</p>
                                  </>
                                ) : (
                                  <span className="text-[10px] text-slate-500 italic">Auto (branch/sem)</span>
                                )}
                              </td>
                              <td className="py-2 px-2.5 font-mono text-slate-700 whitespace-nowrap">
                                {roomsStr}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {geminiExamsPreview.length === 0 &&
                preflightReport?.examPreviews &&
                preflightReport.examPreviews.length > 0 && (() => {
                  const previewList = preflightReport.examPreviews;
                  const uniqueDepts = Array.from(
                    new Set(previewList.map((e) => e.department).filter(Boolean))
                  );
                  const uniqueDates = Array.from(
                    new Set(previewList.map((e) => `${e.exam_date} (${e.session?.includes("AN") ? "AN" : "FN"})`))
                  );
                  const totalEnrolled = preflightReport.totalStudentsEnrolled ?? 0;

                  return (
                    <div className="space-y-2">
                      {/* Rich Summary Bar */}
                      <div className="p-3 rounded-2xl bg-emerald-50/70 border border-emerald-200/80 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white border border-emerald-200 text-emerald-800 font-bold">
                            <Eye className="h-3 w-3" />
                            {previewList.length} Exam{previewList.length === 1 ? "" : "s"}
                          </span>
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-600 text-white font-bold">
                            {totalEnrolled} Student{totalEnrolled === 1 ? "" : "s"} Enrolled
                          </span>
                          {uniqueDepts.length > 0 && (
                            <span className="text-slate-700 font-medium">
                              Branches: <strong>{uniqueDepts.join(", ")}</strong>
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          {uniqueDates.length > 0 && (
                            <span className="text-[10.5px] font-mono text-slate-600">
                              {uniqueDates.slice(0, 2).join(" · ")}
                              {uniqueDates.length > 2 ? ` +${uniqueDates.length - 2}` : ""}
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={() =>
                              handleDownloadPreviewCsv(
                                previewList.map((ex) => ({
                                  subject_code: ex.subject_code,
                                  subject_name: ex.subject_name,
                                  exam_date: ex.exam_date,
                                  session: ex.session || "Morning (FN)",
                                  department: ex.department || "ALL",
                                  semester: ex.semester != null ? String(ex.semester) : "",
                                  exam_subdivision: (ex.exam_subdivision || "REGULAR").toUpperCase(),
                                  enrolled_students_count: ex.enrolled_students_count,
                                  roll_from: ex.roll_from || "",
                                  roll_to: ex.roll_to || "",
                                  rooms: ex.rooms || "AUTO",
                                }))
                              )
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-emerald-200 text-emerald-700 hover:bg-emerald-50 text-[10.5px] font-semibold transition"
                          >
                            <Download className="h-3 w-3" />
                            <span>Export Preview (.csv)</span>
                          </button>
                        </div>
                      </div>

                      <div className="overflow-x-auto max-h-64 overflow-y-auto rounded-xl border border-emerald-200 bg-white">
                        <table className="w-full text-left border-collapse text-[10.5px]">
                          <thead className="sticky top-0 z-10 bg-slate-50 border-b border-slate-200 text-slate-600">
                            <tr>
                              <th className="py-2 px-2.5 font-semibold">#</th>
                              <th className="py-2 px-2.5 font-semibold whitespace-nowrap">Subject</th>
                              <th className="py-2 px-2.5 font-semibold whitespace-nowrap">Date &amp; Session</th>
                              <th className="py-2 px-2.5 font-semibold whitespace-nowrap">Branch / Sem</th>
                              <th className="py-2 px-2.5 font-semibold whitespace-nowrap">Type</th>
                              <th className="py-2 px-2.5 font-semibold whitespace-nowrap">Enrolled Students</th>
                              <th className="py-2 px-2.5 font-semibold whitespace-nowrap">Rooms</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {previewList.map((ex, idx) => {
                              const subdiv = (ex.exam_subdivision || "REGULAR").toUpperCase();
                              const hasRange = Boolean(ex.roll_from && ex.roll_to);
                              const rollRangeLabel =
                                hasRange && ex.roll_from !== ex.roll_to
                                  ? `${ex.roll_from} → ${ex.roll_to}`
                                  : ex.roll_from || "";

                              return (
                                <tr key={`${ex.subject_code}-${idx}`} className="hover:bg-emerald-50/40 align-top">
                                  <td className="py-2 px-2.5 text-slate-400 font-mono">{idx + 1}</td>
                                  <td className="py-2 px-2.5 max-w-[190px]">
                                    <p className="font-mono font-semibold text-slate-900 truncate" title={ex.subject_code}>
                                      {ex.subject_code}
                                    </p>
                                    <p className="text-[10px] text-slate-600 truncate" title={ex.subject_name}>
                                      {ex.subject_name}
                                    </p>
                                    {ex.already_allocated ? (
                                      <span className="inline-block mt-0.5 px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 border border-emerald-200 text-[9px] font-bold">
                                        Already Allocated{ex.allocated_students_count ? ` (${ex.allocated_students_count} seated)` : ""}
                                      </span>
                                    ) : ex.already_exists ? (
                                      <span className="inline-block mt-0.5 px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 border border-amber-200 text-[9px] font-bold">
                                        Already Uploaded
                                      </span>
                                    ) : null}
                                  </td>
                                  <td className="py-2 px-2.5 whitespace-nowrap">
                                    <p className="font-mono text-slate-900">{ex.exam_date}</p>
                                    <p className="text-[10px] text-slate-500">
                                      {ex.session?.includes("AN") ? "AN" : "FN"}
                                      {ex.start_time ? ` · ${ex.start_time}` : ""}
                                    </p>
                                  </td>
                                  <td className="py-2 px-2.5 whitespace-nowrap">
                                    <span className="inline-block px-1.5 py-0.5 rounded bg-slate-100 text-slate-800 font-semibold text-[10px]">
                                      {ex.department || "ALL"}
                                    </span>
                                    <span className="text-[10px] text-slate-500 ml-1">Sem {ex.semester ?? "—"}</span>
                                  </td>
                                  <td className="py-2 px-2.5 whitespace-nowrap">
                                    <span
                                      className={`inline-block px-1.5 py-0.5 rounded text-[9.5px] font-bold ${
                                        subdiv === "SUPPLEMENTARY"
                                          ? "bg-amber-100 text-amber-800"
                                          : "bg-emerald-100 text-emerald-800"
                                      }`}
                                    >
                                      {subdiv === "SUPPLEMENTARY" ? "SUPPLY" : subdiv === "REGULAR" ? "REGULAR" : subdiv}
                                    </span>
                                  </td>
                                  <td className="py-2 px-2.5 whitespace-nowrap">
                                    <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 font-bold text-[10.5px]">
                                      {ex.enrolled_students_count} student{ex.enrolled_students_count === 1 ? "" : "s"}
                                    </span>
                                    {rollRangeLabel && (
                                      <p className="font-mono text-[9.5px] text-slate-500 mt-0.5">
                                        {rollRangeLabel}
                                      </p>
                                    )}
                                  </td>
                                  <td className="py-2 px-2.5 font-mono text-slate-700 whitespace-nowrap">
                                    {ex.rooms || "AUTO"}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  );
                })()}

              {geminiExamsPreview.length === 0 &&
                (!preflightReport?.examPreviews || preflightReport.examPreviews.length === 0) &&
                preflightReport &&
                preflightReport.sampleRows.length > 0 &&
                preflightReport.sampleColumns.length > 0 && (
                  <div>
                    <button
                      type="button"
                      onClick={() => setShowSamplePreview((prev) => !prev)}
                      className="text-[11px] font-semibold text-slate-600 hover:text-slate-900 inline-flex items-center gap-1"
                    >
                      <span>
                        {showSamplePreview ? "Hide" : "Preview"} sample rows ({preflightReport.sampleRows.length} of{" "}
                        {preflightReport.totalRecords})
                      </span>
                      {showSamplePreview ? (
                        <ChevronUp className="h-3.5 w-3.5" />
                      ) : (
                        <ChevronDown className="h-3.5 w-3.5" />
                      )}
                    </button>

                    {showSamplePreview && (
                      <div className="mt-2 overflow-x-auto max-h-44 overflow-y-auto rounded-xl border border-slate-200 bg-white">
                        <table className="w-full text-left border-collapse text-[10px] font-mono">
                          <thead className="sticky top-0 z-10 bg-white">
                            <tr className="border-b border-slate-200 text-slate-600">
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
                                <td className="py-1.5 px-2 text-slate-500">{row.rowNumber}</td>
                                {preflightReport.sampleColumns.map((col) => {
                                  const val = row.values[col] ?? "";
                                  return (
                                    <td
                                      key={col}
                                      className={`py-1.5 px-2 max-w-[150px] truncate ${
                                        val.trim() === "" ? "text-slate-500 italic" : "text-slate-900"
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
                    )}
                  </div>
                )}
            </div>
          )}

          {/* Smart AI Room Sufficiency Suggestion Card (1-click Agree & Auto-Allocate) */}
          {pendingUploadFile && !importResult && !isBusy && preflightReport?.roomSuggestion && (() => {
            const rs = preflightReport.roomSuggestion;
            return (
              <div
                className={`p-3.5 rounded-2xl border space-y-2.5 text-[11px] ${
                  rs.is_sufficient
                    ? "bg-emerald-50/70 border-emerald-200 text-emerald-900"
                    : "bg-amber-50/70 border-amber-200 text-amber-900"
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="space-y-1 min-w-0">
                    <p className="font-bold flex items-center gap-1.5 text-xs">
                      <Sparkles className={`h-3.5 w-3.5 shrink-0 ${rs.is_sufficient ? "text-emerald-600" : "text-amber-600"}`} />
                      <span>
                        {rs.is_sufficient
                          ? `Suggested Rooms Are Sufficient (${rs.rooms_needed_count} Room${rs.rooms_needed_count === 1 ? "" : "s"})`
                          : `Room Capacity Warning (Short by ${rs.deficit_seats} Seat${rs.deficit_seats === 1 ? "" : "s"})`}
                      </span>
                    </p>
                    <p className="text-[11px] opacity-90">{rs.message}</p>
                  </div>
                  {rs.is_sufficient && rs.suggested_room_numbers && (
                    <button
                      type="button"
                      onClick={() => void handleConfirmUpload(rs.suggested_room_numbers, true)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-600 text-white hover:bg-emerald-700 font-bold text-[11px] shadow-xs transition shrink-0 whitespace-nowrap"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                      <span>Agree &amp; Auto-Allocate</span>
                    </button>
                  )}
                </div>
                {rs.suggested_rooms.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {rs.suggested_rooms.map((rm) => (
                      <span
                        key={rm.id}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-white border border-slate-200 text-slate-800 font-mono text-[10px] font-semibold"
                      >
                        Rm {rm.room_number} · {rm.capacity} seats
                      </span>
                    ))}
                  </div>
                )}
              </div>
            );
          })()}

          {/* Optional Room Numbers Input before Upload & Auto-Allocate */}
          {pendingUploadFile && !importResult && !isBusy && roomsInputConfig && (!automationOption || runAutomation) && (
            <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 space-y-1.5">
              <label className="block text-xs font-bold text-slate-900">
                {roomsInputConfig.label}
              </label>
              <input
                type="text"
                value={roomsInput}
                onChange={(e) => setRoomsInput(e.target.value)}
                placeholder={roomsInputConfig.placeholder}
                className="w-full h-9 px-3 rounded-xl bg-white border border-slate-300 text-xs font-mono text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-500/40 focus:border-amber-500"
              />
              {roomsInputConfig.hint && (
                <p className="text-[11px] text-slate-500">{roomsInputConfig.hint}</p>
              )}
            </div>
          )}

          {/* Unified Validation / Upload Error Notice */}
          {!isBusy && (importStatusType === "error" || (preflightReport && !preflightReport.passed)) && (
            <div className="p-3.5 rounded-2xl bg-rose-50/70 border border-rose-200 space-y-2 text-rose-700">
              <div className="flex items-start gap-2 font-medium">
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                <p>{importStatus || "Please fix the issues below and try again."}</p>
              </div>
              {onGeminiParse && lastFailedFile && (
                <div className="pl-6 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setUseGeminiAi(true);
                      if (!geminiApiKey.trim()) {
                        setShowGeminiPanel(true);
                        setImportStatusType("idle");
                        setImportStatus("Paste your Gemini API key above, then drop the file again.");
                        return;
                      }
                      void processFile(lastFailedFile, true);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-blue-600 text-white text-[11px] font-semibold hover:bg-blue-700 transition-colors"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    <span>Parse &quot;{lastFailedFile.name}&quot; with Gemini AI instead</span>
                  </button>
                </div>
              )}
              {preflightReport && !preflightReport.passed && preflightReport.missingAttributes.length > 0 && (
                <ul className="pl-6 list-disc space-y-0.5 text-[11px]">
                  {preflightReport.missingAttributes.map((missing) => (
                    <li key={missing.key}>
                      <span className="font-semibold">{missing.label}</span>{" "}
                      <code className="text-[10px] text-amber-700">({missing.key})</code> —{" "}
                      {missing.reason === "all_empty"
                        ? "column is empty"
                        : `missing column (e.g. ${missing.aliases.slice(0, 3).join(", ")})`}
                    </li>
                  ))}
                </ul>
              )}
              {preflightReport && !preflightReport.passed && preflightReport.rowErrors.length > 0 && (
                <div className="max-h-28 overflow-y-auto pl-6 space-y-0.5 text-[10.5px] font-mono">
                  {preflightReport.rowErrors.map((err, i) => (
                    <p key={i}>{err}</p>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Step 3: Result Summary */}
          {importResult && (
            <div className="space-y-4">
              {/* Clean single-block result summary */}
              <div
                className={`p-3.5 rounded-2xl border flex items-start gap-2.5 ${
                  importStatusType === "success"
                    ? "bg-emerald-50/70 border-emerald-200 text-emerald-700"
                    : "bg-amber-50/70 border-amber-200 text-amber-700"
                }`}
              >
                {importStatusType === "success" ? (
                  <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />
                ) : (
                  <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                )}
                <div className="min-w-0 space-y-1">
                  <p className="font-semibold text-slate-900">{importStatus}</p>
                  <p className="text-[11px] opacity-90">
                    Imported: <span className="font-bold">{importResult.imported}</span>
                    {importResult.skipped > 0 && (
                      <> · Skipped: <span className="font-bold">{importResult.skipped}</span></>
                    )}
                    {" · "}Total rows: {importResult.total}
                  </p>
                </div>
              </div>

              {(importResult.autoAllocatedExams ?? 0) > 0 && (
                <div className="border-l-2 border-emerald-200 pl-3.5 space-y-1.5 text-[11px]">
                  <p className="font-semibold text-emerald-700">
                    Auto-allocated {importResult.studentsAllocated ?? 0} candidate(s) across{" "}
                    {importResult.roomsUtilized ?? 0} hall(s) &amp; {importResult.invigilatorsAssigned ?? 0}{" "}
                    invigilator(s)
                  </p>
                  {(importResult.allocationWarnings || []).length > 0 && (
                    <ul className="list-disc pl-4 text-amber-700 space-y-0.5">
                      {importResult.allocationWarnings!.map((w, idx) => (
                        <li key={idx}>{w}</li>
                      ))}
                    </ul>
                  )}
                  <div className="flex flex-wrap items-center gap-3 pt-1">
                    <Link
                      href="/root/allocation?printAll=1"
                      onClick={handleClose}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-900 text-white hover:bg-slate-800 text-xs font-bold shadow-xs transition"
                    >
                      <Printer className="h-3.5 w-3.5" />
                      <span>Print All Room Grids</span>
                    </Link>
                    <Link
                      href="/root/allocation"
                      onClick={handleClose}
                      className="text-amber-700 hover:underline font-semibold inline-flex items-center gap-1"
                    >
                      <span>Seating Grid</span>
                      <ArrowRight className="h-3 w-3" />
                    </Link>
                    <Link
                      href="/root/reports"
                      onClick={handleClose}
                      className="text-amber-700 hover:underline font-semibold inline-flex items-center gap-1"
                    >
                      <span>Door Notices</span>
                      <ArrowRight className="h-3 w-3" />
                    </Link>
                    <Link
                      href="/root/invigilators"
                      onClick={handleClose}
                      className="text-amber-700 hover:underline font-semibold inline-flex items-center gap-1"
                    >
                      <span>Invigilators</span>
                      <ArrowRight className="h-3 w-3" />
                    </Link>
                  </div>
                </div>
              )}

              {/* Server row errors */}
              {importErrors.length > 0 && (
                <div className="space-y-1">
                  <p className="font-semibold text-rose-700">
                    {totalImportErrors > importErrors.length
                      ? `Showing ${importErrors.length} of ${totalImportErrors} issues:`
                      : `${importErrors.length} issue${importErrors.length > 1 ? "s" : ""}:`}
                  </p>
                  <div className="max-h-28 overflow-y-auto border-l-2 border-rose-200 pl-3 space-y-0.5 text-[11px] text-rose-700 font-mono">
                    {importErrors.map((err, i) => (
                      <p key={i}>{err}</p>
                    ))}
                  </div>
                </div>
              )}

              {/* One-time credentials download */}
              {credentialConfig && importCredentials.length > 0 && (
                <div className="p-3 rounded-2xl bg-slate-100/80 border border-slate-300 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <p className="font-semibold text-amber-700 flex items-center gap-1.5">
                      <KeyRound className="h-3.5 w-3.5 shrink-0" />
                      {importCredentials.length} temporary credential{importCredentials.length === 1 ? "" : "s"}
                    </p>
                    {credentialsDownloaded && (
                      <span className="text-[10.5px] font-semibold text-emerald-700">
                        Downloaded ({credentialsDownloaded.toUpperCase()})
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {credentialConfig.onDownloadXlsx && (
                      <button
                        type="button"
                        disabled={downloadingCredsXlsx}
                        onClick={() => void handleDownloadCredentialsXlsx()}
                        className="flex-1 min-w-[140px] flex items-center gap-1.5 px-3 py-2 rounded-xl apple-btn-primary text-xs font-bold justify-center disabled:opacity-50"
                      >
                        {downloadingCredsXlsx ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
                        ) : (
                          <FileSpreadsheet className="h-3.5 w-3.5 shrink-0" />
                        )}
                        <span>{downloadingCredsXlsx ? "Exporting..." : "Download Excel (.xlsx)"}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={handleDownloadCredentialsCsv}
                      className={`flex-1 min-w-[120px] flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold justify-center ${
                        credentialConfig.onDownloadXlsx ? "apple-btn-secondary" : "apple-btn-primary"
                      }`}
                    >
                      <Download className="h-3.5 w-3.5 shrink-0" />
                      <span>Download CSV</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-3.5 border-t border-slate-200/70 flex items-center justify-between gap-2 shrink-0 bg-white/95">
          <div>
            {pendingUploadFile && !importResult && !isBusy && (
              <button
                type="button"
                onClick={resetState}
                className="text-xs font-semibold text-slate-600 hover:text-slate-900 transition-colors"
              >
                Change file
              </button>
            )}
            {importResult && (
              <button
                type="button"
                onClick={resetState}
                className="text-xs font-semibold text-amber-700 hover:underline"
              >
                Import another file
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleClose}
              disabled={isBusy}
              className="apple-btn-secondary px-4 py-2 text-xs font-semibold disabled:opacity-40"
            >
              {importResult ? "Done" : pendingUploadFile ? "Cancel" : "Close"}
            </button>

            {pendingUploadFile && !importResult && !isBusy && (
              <button
                type="button"
                onClick={() => void handleConfirmUpload()}
                className="apple-btn-primary px-4 py-2 text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <ArrowRight className="h-3.5 w-3.5 shrink-0" />
                <span>
                  {automationOption && runAutomation
                    ? automationOption.proceedLabel || "Upload & Allocate"
                    : "Upload"}
                </span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
