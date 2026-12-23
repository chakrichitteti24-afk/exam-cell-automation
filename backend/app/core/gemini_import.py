"""
Optional Gemini AI-assisted timetable/exam extraction helper.

Uses the caller-supplied Gemini API key (passed per request via X-Gemini-API-Key header;
never stored, cached, or logged on the server) to convert messy or non-standard Excel/CSV/JSON/
PDF/DOCX/Image/Text exam schedules into strictly normalized JSON records compatible with the
standard import & auto-allocation flow.
"""

from __future__ import annotations

import base64
import io
import json
import os
import re
import time
import zipfile
from typing import Any, Dict, List, Optional, Tuple
from xml.etree import ElementTree as ET

import httpx
from fastapi import HTTPException, UploadFile, status

from app.core.jntua_excel import (
    _ROLL_TOKEN_RE,
    _clean_subject_and_code,
    _map_branch_to_code,
    _parse_exam_datetime,
    is_jntua_exam_center_xlsx,
    parse_jntua_exam_center_xlsx,
)

GEMINI_INTERACTIONS_URL = "https://generativelanguage.googleapis.com/v1/interactions"
DEFAULT_GEMINI_MODEL = "gemini-2.5-flash"
GEMINI_FALLBACK_MODELS: Tuple[str, ...] = (
    DEFAULT_GEMINI_MODEL,
    "gemini-3.5-flash-lite",
    "gemini-3.5-flash",
    "gemini-3.8-flash",
)
MAX_TEXT_CHARS = 120_000
MAX_BINARY_BYTES = 10 * 1024 * 1024  # 10 MB inline PDF/image cap
MAX_AI_EXAMS = 500

_IMAGE_MIME_BY_EXT: Dict[str, str] = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".gif": "image/gif",
    ".bmp": "image/bmp",
    ".tif": "image/tiff",
    ".tiff": "image/tiff",
}

_EXAM_LIST_SCHEMA: Dict[str, Any] = {
    "type": "object",
    "properties": {
        "is_valid_exam_document": {
            "type": "boolean",
            "description": "True ONLY if the file is an examination schedule, timetable, or exam-center student enrollment list. False for study materials, lecture notes, textbooks, question papers, syllabi, assignments, or unrelated files.",
        },
        "rejection_reason": {
            "type": "string",
            "description": "If is_valid_exam_document is false, short explanation of why (e.g. 'Document is study material/lecture notes, not an exam schedule').",
        },
        "detected_format": {
            "type": "string",
            "description": "Short label of the detected document format, e.g. 'JNTUA PDF Circular', 'Exam Timetable Table', 'Roll-Number Grid Image', 'Word Schedule'",
        },
        "exams": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "subject_code": {"type": "string"},
                    "subject_name": {"type": "string"},
                    "exam_date": {"type": "string", "description": "YYYY-MM-DD"},
                    "session": {"type": "string", "description": "Morning (FN) or Afternoon (AN)"},
                    "start_time": {"type": "string", "description": "e.g. 10:00 AM or 02:00 PM"},
                    "end_time": {"type": "string", "description": "e.g. 01:00 PM or 05:00 PM"},
                    "exam_type": {"type": "string", "description": "SEM"},
                    "exam_subdivision": {"type": "string", "description": "REGULAR or SUPPLEMENTARY"},
                    "semester": {"type": "integer", "description": "1 to 8"},
                    "academic_year": {"type": "string", "description": "e.g. 2026-2027"},
                    "department": {"type": "string", "description": "Short branch code e.g. CSE, ECE, EEE, MECH, CIVIL, CSM, AIDS, MBA"},
                    "roll_numbers": {"type": "string", "description": "Comma-separated exact student roll numbers if listed"},
                    "rooms": {"type": "string", "description": "Comma-separated room numbers or AUTO"},
                    "status": {"type": "string", "description": "SCHEDULED"},
                },
                "required": ["subject_code", "subject_name", "exam_date"],
            },
        },
    },
    "required": ["exams"],
}

_SYSTEM_PROMPT = (
    "You are a zero-error SEM (Semester) exam-cell data extractor. Extract every examination record "
    "from the uploaded PDF/image/Word/spreadsheet/text — regardless of its layout or format (tables, circulars, "
    "multi-page JNTUA exam center lists, scanned screenshots, roll-number grids, CSV/TSV/HTML/plain text) — "
    "into the requested JSON schema.\n"
    "Strict Rules:\n"
    "- exam_type MUST always be 'SEM'.\n"
    "- exam_subdivision MUST be 'REGULAR' or 'SUPPLEMENTARY' (detect keywords like Supply/Supple/Supplementary/Backlog; default 'REGULAR').\n"
    "- exam_date MUST be YYYY-MM-DD (convert DD.MM.YYYY, DD-MM-YYYY, DD/MM/YYYY accurately).\n"
    "- session MUST be 'Morning (FN)' or 'Afternoon (AN)' (infer from time if present; before 12:00 PM -> 'Morning (FN)', 12:00 PM or later -> 'Afternoon (AN)').\n"
    "- Provide exact department/branch code (e.g. CSE, ECE, EEE, MECH, CIVIL, CSM, CSD, AIDS, IT, MBA, MCA).\n"
    "- Provide semester as an integer 1..8 (e.g. III Year II Sem -> 6, II Year I Sem -> 3).\n"
    "- If a subject code is missing, synthesize a short uppercase code from department + subject initials + date suffix.\n"
    "- Include ALL student roll numbers for each exam as a comma-separated string in roll_numbers (no duplicates, preserve exact alphanumeric roll format, never drop or truncate any roll number).\n"
    "- Expand simple contiguous roll ranges if clearly written, otherwise keep exact roll numbers.\n"
    "- Set rooms to 'AUTO' unless specific room numbers are explicitly listed.\n"
    "- Set status to 'SCHEDULED'.\n"
    "- Never invent students, subjects, or dates that are not present in the input.\n"
    "- STRICT VALIDATION: If the uploaded document is NOT an examination schedule, timetable, or student enrollment/roll-number list (for example: study materials, lecture notes, textbooks, assignments, question papers, syllabi, resumes, or unrelated images/PDFs), set is_valid_exam_document to false, set exams to [], and explain briefly in rejection_reason."
)


MAX_DOCX_UNCOMPRESSED_BYTES = 20 * 1024 * 1024


def _extract_docx_text(raw: bytes) -> str:
    """Extract header, paragraph, table, and footer text from a .docx archive without extra dependencies."""
    try:
        with zipfile.ZipFile(io.BytesIO(raw)) as zf:
            names = set(zf.namelist())
            header_names = sorted(
                n for n in names if re.fullmatch(r"word/header\d*\.xml", n)
            )
            footer_names = sorted(
                n for n in names if re.fullmatch(r"word/footer\d*\.xml", n)
            )
            target_names = ["word/document.xml"] + header_names + footer_names
            total_uncompressed = 0
            for n in target_names:
                info = zf.getinfo(n)
                total_uncompressed += int(info.file_size or 0)
                if total_uncompressed > MAX_DOCX_UNCOMPRESSED_BYTES:
                    raise HTTPException(
                        status_code=400,
                        detail="Word (.docx) document exceeds the uncompressed size limit (20 MB).",
                    )
            xml_bytes = zf.read("word/document.xml")
            extra_xmls = [zf.read(n) for n in header_names + footer_names]
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(
            status_code=400,
            detail=f"Could not read Word (.docx) document: {exc}",
        ) from exc

    ns = {"w": "http://schemas.openxmlformats.org/wordprocessingml/2006/main"}
    try:
        root = ET.fromstring(xml_bytes)
    except ET.ParseError as exc:
        raise HTTPException(
            status_code=400,
            detail=f"Could not parse Word (.docx) XML content: {exc}",
        ) from exc

    def _collect_lines(container: ET.Element) -> List[str]:
        collected: List[str] = []
        for child in container:
            tag = child.tag.rsplit("}", 1)[-1]
            if tag == "p":
                txt = "".join(t.text or "" for t in child.findall(".//w:t", ns)).strip()
                if txt:
                    collected.append(txt)
            elif tag == "tbl":
                for tr in child.findall(".//w:tr", ns):
                    cells: List[str] = []
                    for tc in tr.findall("./w:tc", ns):
                        cell_txt = " ".join(
                            "".join(t.text or "" for t in p.findall(".//w:t", ns)).strip()
                            for p in tc.findall(".//w:p", ns)
                        ).strip()
                        cells.append(cell_txt)
                    if any(cells):
                        collected.append("\t".join(cells))
        return collected

    lines: List[str] = []
    for extra_bytes in extra_xmls:
        try:
            extra_root = ET.fromstring(extra_bytes)
            lines.extend(_collect_lines(extra_root))
        except ET.ParseError:
            continue

    body = root.find("w:body", ns)
    if body is None:
        return "\n".join(lines)

    lines.extend(_collect_lines(body))
    return "\n".join(lines)


def _extract_upload_text(file: UploadFile) -> Tuple[str, str]:
    filename = (file.filename or "").lower()
    file.file.seek(0)
    raw = file.file.read(MAX_BINARY_BYTES + 1)
    file.file.seek(0)
    if not raw:
        raise HTTPException(status_code=400, detail="Uploaded file is empty.")
    if len(raw) > MAX_BINARY_BYTES:
        raise HTTPException(status_code=400, detail="Uploaded file exceeds the 10 MB limit for Gemini AI parsing.")

    if filename.endswith(".xlsx"):
        import openpyxl

        try:
            wb = openpyxl.load_workbook(io.BytesIO(raw), data_only=True, read_only=True)
        except Exception as exc:
            raise HTTPException(status_code=400, detail=f"Could not read Excel workbook: {exc}") from exc

        parts: List[str] = []
        try:
            for sheet_name in wb.sheetnames:
                ws = wb[sheet_name]
                parts.append(f"=== SHEET: {sheet_name} ===")
                for row in ws.iter_rows(values_only=True):
                    cells = ["" if v is None else str(v).strip() for v in row]
                    if any(cells):
                        parts.append("\t".join(cells))
        finally:
            wb.close()
        text = "\n".join(parts)
        detected = "Excel (.xlsx)"
    elif filename.endswith(".xls"):
        is_ole2 = raw.startswith(b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1")
        if raw[:2] == b"PK":
            import openpyxl

            try:
                wb = openpyxl.load_workbook(io.BytesIO(raw), data_only=True, read_only=True)
            except Exception as exc:
                raise HTTPException(status_code=400, detail=f"Could not read Excel workbook: {exc}") from exc
            parts = []
            try:
                for sheet_name in wb.sheetnames:
                    ws = wb[sheet_name]
                    parts.append(f"=== SHEET: {sheet_name} ===")
                    for row in ws.iter_rows(values_only=True):
                        cells = ["" if v is None else str(v).strip() for v in row]
                        if any(cells):
                            parts.append("\t".join(cells))
            finally:
                wb.close()
            text = "\n".join(parts)
            detected = "Excel (.xlsx)"
        else:
            try:
                import pandas as pd

                sheets = pd.read_excel(io.BytesIO(raw), sheet_name=None, engine="xlrd", dtype=str)
                parts = []
                for sheet_name, sheet_df in sheets.items():
                    parts.append(f"=== SHEET: {sheet_name} ===")
                    for _, row in sheet_df.fillna("").iterrows():
                        cells = [str(v).strip() for v in row.values]
                        if any(cells):
                            parts.append("\t".join(cells))
                text = "\n".join(parts)
                detected = "Excel (.xls)"
            except ImportError as exc:
                if not is_ole2 and b"\x00" not in raw[:512]:
                    try:
                        text = raw.decode("utf-8-sig")
                    except UnicodeDecodeError:
                        text = raw.decode("latin-1", errors="replace")
                    detected = "CSV/TSV (.xls)"
                else:
                    raise HTTPException(
                        status_code=400,
                        detail=(
                            "Legacy binary .xls files require 'xlrd' on the server. "
                            "Please save the file as .xlsx, .csv, or .pdf and try again."
                        ),
                    ) from exc
            except Exception as exc:
                raise HTTPException(
                    status_code=400,
                    detail=f"Could not read legacy Excel (.xls) file: {exc}",
                ) from exc
    elif filename.endswith(".docx"):
        text = _extract_docx_text(raw)
        detected = "Word (.docx)"
    else:
        try:
            text = raw.decode("utf-8-sig")
        except UnicodeDecodeError:
            text = raw.decode("latin-1", errors="replace")
        if filename.endswith(".csv"):
            detected = "CSV"
        elif filename.endswith(".tsv"):
            detected = "TSV"
        elif filename.endswith(".json"):
            detected = "JSON"
        elif filename.endswith((".html", ".htm")):
            detected = "HTML"
        elif filename.endswith(".md"):
            detected = "Markdown"
        else:
            detected = "Text"

    if not text.strip():
        raise HTTPException(status_code=400, detail="No readable text found in the uploaded file.")
    return text[:MAX_TEXT_CHARS], detected


_MONTH_MAP: Dict[str, int] = {
    "JAN": 1, "JANUARY": 1,
    "FEB": 2, "FEBRUARY": 2,
    "MAR": 3, "MARCH": 3,
    "APR": 4, "APRIL": 4,
    "MAY": 5,
    "JUN": 6, "JUNE": 6,
    "JUL": 7, "JULY": 7,
    "AUG": 8, "AUGUST": 8,
    "SEP": 9, "SEPT": 9, "SEPTEMBER": 9,
    "OCT": 10, "OCTOBER": 10,
    "NOV": 11, "NOVEMBER": 11,
    "DEC": 12, "DECEMBER": 12,
}
_ROLL_SIDE_RE = re.compile(r"^(.*?)(\d+)$")
_MAX_ROLL_RANGE_EXPANSION = 500
_RETRYABLE_STATUSES = {429, 500, 502, 503, 504}


def _normalize_date_iso(raw_date: Any) -> str:
    text = str(raw_date or "").strip()
    if not text:
        return ""
    m_iso = re.search(r"(\d{4})[./-](\d{1,2})[./-](\d{1,2})", text)
    if m_iso:
        y, mo, d = int(m_iso.group(1)), int(m_iso.group(2)), int(m_iso.group(3))
        if 1900 <= y <= 2100 and 1 <= mo <= 12 and 1 <= d <= 31:
            return f"{y:04d}-{mo:02d}-{d:02d}"
    m_dmy = re.search(r"(\d{1,2})[./-](\d{1,2})[./-](\d{4})", text)
    if m_dmy:
        d, mo, y = int(m_dmy.group(1)), int(m_dmy.group(2)), int(m_dmy.group(3))
        if 1900 <= y <= 2100 and 1 <= mo <= 12 and 1 <= d <= 31:
            return f"{y:04d}-{mo:02d}-{d:02d}"
    # Handle "09 Dec 2026" / "9 December, 2026"
    m_d_mon_y = re.search(r"(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]{3,9})[.,\s]+(\d{4})", text)
    if m_d_mon_y:
        d = int(m_d_mon_y.group(1))
        mo = _MONTH_MAP.get(m_d_mon_y.group(2).upper())
        y = int(m_d_mon_y.group(3))
        if mo and 1900 <= y <= 2100 and 1 <= d <= 31:
            return f"{y:04d}-{mo:02d}-{d:02d}"
    # Handle "Dec 09, 2026" / "December 9 2026"
    m_mon_d_y = re.search(r"([A-Za-z]{3,9})\s+(\d{1,2})(?:st|nd|rd|th)?[.,\s]+(\d{4})", text)
    if m_mon_d_y:
        mo = _MONTH_MAP.get(m_mon_d_y.group(1).upper())
        d = int(m_mon_d_y.group(2))
        y = int(m_mon_d_y.group(3))
        if mo and 1900 <= y <= 2100 and 1 <= d <= 31:
            return f"{y:04d}-{mo:02d}-{d:02d}"
    return text


def _normalize_session_and_times(
    raw_session: Any,
    raw_start: Any,
    raw_end: Any,
) -> Tuple[str, str, str]:
    sess_text = str(raw_session or "").strip()
    st_text = str(raw_start or "").strip()
    et_text = str(raw_end or "").strip()

    upper = sess_text.upper()
    if any(tok in upper for tok in ("AFTERNOON", "(AN)", " AN", "PM", "S2", "SESSION 2")) or upper == "AN":
        return "Afternoon (AN)", st_text or "02:00 PM", et_text or "05:00 PM"
    if any(tok in upper for tok in ("MORNING", "FORENOON", "(FN)", " FN", "AM", "S1", "SESSION 1")) or upper == "FN":
        return "Morning (FN)", st_text or "10:00 AM", et_text or "01:00 PM"

    if st_text:
        st_norm = st_text.replace(".", ":")
        _, inferred_sess, inferred_st, inferred_et = _parse_exam_datetime(st_norm)
        return inferred_sess, st_text or inferred_st, et_text or inferred_et

    return "Morning (FN)", st_text or "10:00 AM", et_text or "01:00 PM"


def _expand_roll_range_token(tok: str) -> List[str]:
    parts = tok.split("-")
    if len(parts) >= 2 and len(parts) % 2 == 0:
        mid = len(parts) // 2
        left = "-".join(parts[:mid]).strip()
        right = "-".join(parts[mid:]).strip()
        m_left = _ROLL_SIDE_RE.fullmatch(left)
        m_right = _ROLL_SIDE_RE.fullmatch(right)
        if m_left and m_right:
            prefix_l, num_l = m_left.group(1), m_left.group(2)
            prefix_r, num_r = m_right.group(1), m_right.group(2)
            if (
                prefix_l
                and prefix_l.upper() == prefix_r.upper()
                and any(ch.isalnum() for ch in prefix_l)
            ):
                start_num, end_num = int(num_l), int(num_r)
                count = end_num - start_num + 1
                if 1 <= count <= _MAX_ROLL_RANGE_EXPANSION:
                    width = len(num_l)
                    return [f"{prefix_l}{str(n).zfill(width)}" for n in range(start_num, end_num + 1)]
    return [tok]


def _normalize_roll_numbers(raw_rolls: Any) -> List[str]:
    if not raw_rolls:
        return []
    if isinstance(raw_rolls, (list, tuple, set)):
        raw_text = ",".join(str(x or "").strip() for x in raw_rolls)
    else:
        raw_text = str(raw_rolls).strip()
    if not raw_text:
        return []
    # Convert "23F81A0501 TO 23F81A0510" -> "23F81A0501-23F81A0510"
    normalized = re.sub(r"([A-Za-z0-9])\s+(?:TO|–|—)\s+([A-Za-z0-9])", r"\1-\2", raw_text.upper())
    normalized = re.sub(r"([A-Za-z0-9])\s*[-–—]\s*([A-Za-z0-9])", r"\1-\2", normalized)
    tokens = [t.strip() for t in re.split(r"[,;\s]+", normalized) if t.strip()]
    seen = set()
    unique: List[str] = []
    for tok in tokens:
        for expanded in _expand_roll_range_token(tok):
            if expanded and expanded not in seen:
                seen.add(expanded)
                unique.append(expanded)
    return sorted(unique)


def _parse_json_object(raw_output: str) -> Dict[str, Any]:
    text = (raw_output or "").strip()
    if text.startswith("```"):
        text = re.sub(r"^```(?:json)?\s*", "", text, flags=re.IGNORECASE)
        text = re.sub(r"\s*```$", "", text)
    try:
        parsed = json.loads(text)
        if isinstance(parsed, dict):
            return parsed
    except ValueError:
        pass
    # Fallback: extract outermost JSON object if wrapped in commentary
    start_idx = text.find("{")
    end_idx = text.rfind("}")
    if start_idx != -1 and end_idx > start_idx:
        parsed = json.loads(text[start_idx : end_idx + 1])
        if isinstance(parsed, dict):
            return parsed
    raise ValueError("No valid JSON object found in model output.")


def _verify_rolls_against_source(
    normalized_exams: List[Dict[str, Any]],
    source_text: str,
) -> Tuple[List[str], bool]:
    """Cross-verify AI-extracted roll numbers against roll tokens and ranges present in source text."""
    if not source_text:
        return [], True
    upper_src = source_text.upper()
    source_rolls = {
        tok
        for tok in re.split(r"[^A-Z0-9]+", upper_src)
        if _ROLL_TOKEN_RE.match(tok)
    }
    # Also expand explicit roll ranges (e.g. '23F81A0501-23F81A0510' or '23F81A0501 TO 23F81A0510')
    norm_ranges = re.sub(r"([A-Z0-9])\s+(?:TO|–|—)\s+([A-Z0-9])", r"\1-\2", upper_src)
    norm_ranges = re.sub(r"([A-Z0-9])\s*[-–—]\s*([A-Z0-9])", r"\1-\2", norm_ranges)
    for tok in re.split(r"[^A-Z0-9-]+", norm_ranges):
        if "-" in tok:
            for expanded in _expand_roll_range_token(tok):
                if _ROLL_TOKEN_RE.match(expanded):
                    source_rolls.add(expanded)
    if not source_rolls:
        return [], True

    extracted_rolls = set()
    for ex in normalized_exams:
        for tok in str(ex.get("roll_numbers") or "").split(","):
            t = tok.strip().upper()
            if t:
                extracted_rolls.add(t)

    warnings: List[str] = []
    missing = sorted(source_rolls - extracted_rolls)
    if missing:
        sample = ", ".join(missing[:6])
        suffix = f" (+{len(missing) - 6} more)" if len(missing) > 6 else ""
        warnings.append(
            f"Source check: {len(missing)} roll number(s) found in file were missing from AI output: {sample}{suffix}."
        )
    extra = sorted(r for r in (extracted_rolls - source_rolls) if _ROLL_TOKEN_RE.match(r))
    if extra:
        sample = ", ".join(extra[:6])
        suffix = f" (+{len(extra) - 6} more)" if len(extra) > 6 else ""
        warnings.append(
            f"Source check: {len(extra)} roll number(s) in AI output were not literally found in source text: {sample}{suffix}."
        )
    return warnings, (len(missing) == 0 and len(extra) == 0)


def _normalize_ai_exams(exams: List[Any]) -> Tuple[List[Dict[str, Any]], List[str], List[str], int]:
    """Deterministically normalize AI-extracted exam records for zero-error import."""
    used_codes: set = set()
    normalized: List[Dict[str, Any]] = []
    warnings: List[str] = []
    depts_seen: List[str] = []
    all_rolls_unique: set = set()

    for idx, row in enumerate(exams[:MAX_AI_EXAMS], start=1):
        if not isinstance(row, dict):
            continue
        raw_subj_name = str(row.get("subject_name") or "").strip()
        raw_subj_code = str(row.get("subject_code") or "").strip().upper()
        exam_date = _normalize_date_iso(row.get("exam_date"))

        if not raw_subj_name and not raw_subj_code:
            warnings.append(f"Row {idx}: Skipped empty exam record with no subject name or code.")
            continue
        if not exam_date:
            warnings.append(f"Row {idx}: '{raw_subj_name or raw_subj_code}' is missing an exam date.")
            continue

        raw_dept = str(row.get("department") or "").strip()
        if raw_dept and raw_dept.upper() != "ALL":
            dept_code = _map_branch_to_code(raw_dept)
        else:
            dept_code = raw_dept.upper() if raw_dept else "GEN"

        if dept_code and dept_code not in depts_seen:
            depts_seen.append(dept_code)

        if raw_subj_code:
            base_code = re.sub(r"\s+", "-", raw_subj_code)[:50]
            subj_code = base_code
            suffix = 2
            while subj_code in used_codes:
                tail = f"-{suffix}"
                subj_code = f"{base_code[:50 - len(tail)]}{tail}"
                suffix += 1
            used_codes.add(subj_code)
            subj_name = raw_subj_name or subj_code
        else:
            subj_code, subj_name = _clean_subject_and_code(
                dept_code, raw_subj_name, exam_date, used_codes
            )

        session, start_time, end_time = _normalize_session_and_times(
            row.get("session"), row.get("start_time"), row.get("end_time")
        )

        subdiv_raw = str(row.get("exam_subdivision") or "").strip().upper()
        if any(k in subdiv_raw for k in ("SUPP", "BACKLOG")):
            exam_subdivision = "SUPPLEMENTARY"
        else:
            exam_subdivision = "REGULAR"

        try:
            sem_val = int(str(row.get("semester") or "").strip() or 6)
            semester = sem_val if 1 <= sem_val <= 8 else 6
        except ValueError:
            semester = 6

        acad_year = str(row.get("academic_year") or "").strip()
        if not acad_year and re.match(r"^\d{4}-", exam_date):
            yr_num = int(exam_date[:4])
            acad_year = f"{yr_num}-{yr_num + 1}"
        if not acad_year:
            acad_year = "2026-2027"

        rolls = _normalize_roll_numbers(row.get("roll_numbers"))
        all_rolls_unique.update(rolls)

        rooms_val = str(row.get("rooms") or "").strip() or "AUTO"
        status_val = str(row.get("status") or "").strip().upper()
        if status_val not in ("SCHEDULED", "ACTIVE", "COMPLETED"):
            status_val = "SCHEDULED"

        normalized.append({
            "subject_code": subj_code,
            "subject_name": subj_name[:150],
            "exam_date": exam_date,
            "session": session,
            "start_time": start_time,
            "end_time": end_time,
            "exam_type": "SEM",
            "exam_subdivision": exam_subdivision,
            "semester": semester,
            "academic_year": acad_year[:50],
            "department": dept_code,
            "roll_numbers": ",".join(rolls),
            "rooms": rooms_val,
            "auto_allocate": "true",
            "status": status_val,
        })

    return normalized, warnings, depts_seen, len(all_rolls_unique)


def _extract_output_text(payload: Dict[str, Any]) -> str:
    if isinstance(payload.get("output_text"), str) and payload["output_text"].strip():
        return payload["output_text"]

    steps = payload.get("steps")
    if isinstance(steps, list):
        chunks: List[str] = []
        for step in reversed(steps):
            if not isinstance(step, dict):
                continue
            if step.get("type") == "model_output":
                content = step.get("content")
                if isinstance(content, list):
                    for part in content:
                        if isinstance(part, dict) and part.get("type") == "text" and part.get("text"):
                            chunks.append(str(part["text"]))
                if chunks:
                    return "\n".join(chunks)

    outputs = payload.get("outputs")
    if isinstance(outputs, list):
        chunks = [
            str(item["text"])
            for item in outputs
            if isinstance(item, dict) and item.get("type") == "text" and item.get("text")
        ]
        if chunks:
            return "\n".join(chunks)

    candidates = payload.get("candidates")
    if isinstance(candidates, list) and candidates:
        first = candidates[0]
        if isinstance(first, dict):
            content = first.get("content")
            if isinstance(content, dict):
                parts = content.get("parts")
                if isinstance(parts, list):
                    chunks = [
                        str(p["text"])
                        for p in parts
                        if isinstance(p, dict) and p.get("text")
                    ]
                    if chunks:
                        return "\n".join(chunks)

    return ""


def _detect_image_mime(filename: str, content_type: str) -> Optional[str]:
    lower = (filename or "").lower()
    for ext, mime in _IMAGE_MIME_BY_EXT.items():
        if lower.endswith(ext):
            return mime
    if content_type in _IMAGE_MIME_BY_EXT.values():
        return content_type
    return None


def parse_exams_with_gemini(file: UploadFile, api_key: str) -> Dict[str, Any]:
    from app.core.config import settings

    clean_key = (
        (api_key or "").strip()
        or (settings.GEMINI_API_KEY or "").strip()
        or (os.environ.get("GEMINI_API_KEY") or "").strip()
    )
    if not clean_key:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Missing Gemini API key. Paste your API key in the Gemini AI panel or set GEMINI_API_KEY on the server.",
        )

    filename = (file.filename or "upload").lower()
    content_type = (file.content_type or "").lower()
    is_pdf = filename.endswith(".pdf") or content_type == "application/pdf"
    image_mime = _detect_image_mime(filename, content_type)
    detected_format = "Document"
    source_text_for_check = ""

    # Deterministic fast-path: if user uploads a JNTUA ExamCenterReference .xlsx with AI mode ON,
    # parse it with our exact parser for 100% zero-error precision without risking LLM drift.
    if filename.endswith(".xlsx"):
        file.file.seek(0)
        xlsx_bytes = file.file.read(MAX_BINARY_BYTES + 1)
        file.file.seek(0)
        if len(xlsx_bytes) > MAX_BINARY_BYTES:
            raise HTTPException(status_code=400, detail="Excel file exceeds the 10 MB limit for inline Gemini AI parsing.")
        if is_jntua_exam_center_xlsx(xlsx_bytes):
            try:
                jntua_df, _ = parse_jntua_exam_center_xlsx(xlsx_bytes)
            except ValueError as exc:
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                    detail=str(exc),
                ) from exc
            rows = jntua_df.to_dict(orient="records") if not jntua_df.empty else []
            normalized, warnings, departments, total_students = _normalize_ai_exams(rows)
            return {
                "exams": normalized,
                "count": len(normalized),
                "model": "exact-jntua-parser",
                "detected_format": "JNTUA ExamCenter Excel (Exact)",
                "total_students": total_students,
                "departments": departments,
                "warnings": warnings,
                "verified": len(warnings) == 0,
            }

    # Deterministic fast-path for JNTUA ExamCenterReference PDFs (zero external API errors)
    if is_pdf:
        from app.core.jntua_pdf import is_jntua_exam_center_pdf, parse_jntua_exam_center_pdf

        file.file.seek(0)
        raw_pdf_check = file.file.read(MAX_BINARY_BYTES + 1)
        file.file.seek(0)
        if len(raw_pdf_check) > MAX_BINARY_BYTES:
            raise HTTPException(status_code=400, detail="PDF exceeds the 10 MB limit for inline Gemini AI parsing.")
        if is_jntua_exam_center_pdf(raw_pdf_check):
            try:
                jntua_pdf_df, _ = parse_jntua_exam_center_pdf(raw_pdf_check)
                pdf_rows = jntua_pdf_df.to_dict(orient="records") if not jntua_pdf_df.empty else []
                if pdf_rows:
                    normalized, warnings, departments, total_students = _normalize_ai_exams(pdf_rows)
                    return {
                        "exams": normalized,
                        "count": len(normalized),
                        "model": "exact-jntua-pdf-parser",
                        "detected_format": "JNTUA ExamCenter PDF (Exact)",
                        "total_students": total_students,
                        "departments": departments,
                        "warnings": warnings,
                        "verified": len(warnings) == 0,
                    }
            except ValueError:
                # Fall through to Gemini AI for unusual or partially scanned PDFs
                pass

    if is_pdf:
        file.file.seek(0)
        pdf_bytes = file.file.read(MAX_BINARY_BYTES + 1)
        file.file.seek(0)
        if not pdf_bytes:
            raise HTTPException(status_code=400, detail="Uploaded PDF file is empty.")
        if len(pdf_bytes) > MAX_BINARY_BYTES:
            raise HTTPException(
                status_code=400,
                detail="PDF exceeds the 10 MB limit for inline Gemini AI parsing.",
            )
        b64_pdf = base64.b64encode(pdf_bytes).decode("ascii")
        detected_format = "PDF"
        model_input: Any = [
            {
                "type": "document",
                "data": b64_pdf,
                "mime_type": "application/pdf",
            },
            {
                "type": "text",
                "text": (
                    f"File name: {file.filename or 'sem_schedule.pdf'}. "
                    "Extract every SEM exam record, date, session, subject, department, and all "
                    "student roll numbers cleanly into the JSON schema."
                ),
            },
        ]
    elif image_mime:
        file.file.seek(0)
        img_bytes = file.file.read(MAX_BINARY_BYTES + 1)
        file.file.seek(0)
        if not img_bytes:
            raise HTTPException(status_code=400, detail="Uploaded image file is empty.")
        if len(img_bytes) > MAX_BINARY_BYTES:
            raise HTTPException(
                status_code=400,
                detail="Image exceeds the 10 MB limit for inline Gemini AI parsing.",
            )
        b64_img = base64.b64encode(img_bytes).decode("ascii")
        detected_format = f"Image ({image_mime.split('/')[-1].upper()})"
        model_input = [
            {
                "type": "image",
                "data": b64_img,
                "mime_type": image_mime,
            },
            {
                "type": "text",
                "text": (
                    f"File name: {file.filename or 'sem_schedule.png'}. "
                    "Carefully read every row, header, subject, date, session, department, and ALL "
                    "student roll numbers from this image into the JSON schema."
                ),
            },
        ]
    else:
        extracted_text, detected_format = _extract_upload_text(file)
        source_text_for_check = extracted_text
        model_input = f"File name: {file.filename or 'upload'}\n\nContent:\n{extracted_text}"

    request_body: Dict[str, Any] = {
        "model": DEFAULT_GEMINI_MODEL,
        "store": False,
        "system_instruction": _SYSTEM_PROMPT,
        "input": model_input,
        "response_format": {
            "type": "text",
            "mime_type": "application/json",
            "schema": _EXAM_LIST_SCHEMA,
        },
    }

    resp: Optional[httpx.Response] = None
    last_exc: Optional[Exception] = None
    active_model = DEFAULT_GEMINI_MODEL
    model_candidates = list(GEMINI_FALLBACK_MODELS)
    for idx, candidate_model in enumerate(model_candidates):
        active_model = candidate_model
        request_body["model"] = candidate_model
        is_last_model = idx == len(model_candidates) - 1
        try:
            with httpx.Client(timeout=120.0) as client:
                resp = client.post(
                    GEMINI_INTERACTIONS_URL,
                    headers={
                        "x-goog-api-key": clean_key,
                        "Content-Type": "application/json",
                    },
                    json=request_body,
                )
            if resp.status_code not in (_RETRYABLE_STATUSES | {404}) or is_last_model:
                break
        except httpx.TimeoutException as exc:
            last_exc = exc
            if is_last_model:
                raise HTTPException(
                    status_code=status.HTTP_504_GATEWAY_TIMEOUT,
                    detail="Gemini AI request timed out across all Flash models. Please try again with a smaller file.",
                ) from exc
        except httpx.HTTPError as exc:
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail=f"Could not reach Gemini API: {type(exc).__name__}",
            ) from exc
        time.sleep(0.5 * (idx + 1))

    if resp is None:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"Gemini API request failed: {type(last_exc).__name__ if last_exc else 'UnknownError'}",
        )

    if resp.status_code in (400, 401, 403):
        err_msg = "Invalid or unauthorized Gemini API key."
        try:
            body = resp.json()
            if isinstance(body, dict):
                detail = body.get("error", {}).get("message") if isinstance(body.get("error"), dict) else None
                if detail:
                    err_msg = f"Gemini API error ({resp.status_code}): {detail}"
        except Exception:
            pass
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=err_msg)

    if resp.status_code == 429:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Gemini API rate limit exceeded. Please wait a moment and try again.",
        )

    if resp.status_code >= 400:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"Gemini API returned status {resp.status_code}.",
        )

    try:
        data = resp.json()
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Gemini API returned an invalid JSON response.",
        ) from exc

    raw_output = _extract_output_text(data)
    if not raw_output.strip():
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Gemini AI returned an empty response for this file.",
        )

    try:
        parsed = _parse_json_object(raw_output)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Gemini AI output was not valid JSON.",
        ) from exc

    if isinstance(parsed, dict) and parsed.get("is_valid_exam_document") is False:
        reason = str(parsed.get("rejection_reason") or "").strip()
        msg = (
            f"Rejected: {reason}"
            if reason
            else "Rejected: This file is not an exam schedule or JNTUA enrollment sheet. Study materials, notes, and unrelated documents are not accepted."
        )
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=msg,
        )

    exams = parsed.get("exams") if isinstance(parsed, dict) else None
    if not isinstance(exams, list) or not exams:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Rejected: Could not find any valid examination records in this file. Only exam schedules and JNTUA enrollment sheets are accepted (not study materials or notes).",
        )

    normalized, warnings, departments, total_students = _normalize_ai_exams(exams)
    if not normalized:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Gemini AI returned records, but none had both a valid subject and exam date.",
        )

    verify_warnings, source_verified = _verify_rolls_against_source(normalized, source_text_for_check)
    all_warnings = warnings + verify_warnings

    ai_format_label = str(parsed.get("detected_format") or "").strip() if isinstance(parsed, dict) else ""

    return {
        "exams": normalized,
        "count": len(normalized),
        "model": active_model,
        "detected_format": ai_format_label or detected_format,
        "total_students": total_students,
        "departments": departments,
        "warnings": all_warnings,
        "verified": source_verified and len(warnings) == 0,
    }
