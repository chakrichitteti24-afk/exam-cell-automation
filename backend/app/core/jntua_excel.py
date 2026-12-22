"""
Parser for JNTUA ExamCenterReference report-style Excel (.xlsx) workbooks
used for Semester (SEM) examinations.
"""

from __future__ import annotations

import io
import re
from typing import Any, Dict, List, Optional, Tuple

import openpyxl
import pandas as pd

_BRANCH_PREFIX_RE = re.compile(r"^\s*(?:branch(?:\s+name)?|department|dept)\s*[:\-–]\s*(.+)$", re.IGNORECASE)
_SUBJECT_PREFIX_RE = re.compile(r"^\s*(?:subject(?:\s+name)?|paper(?:\s+name)?|course\s+title)\s*[:\-–]\s*(.+)$", re.IGNORECASE)
_DATETIME_PREFIX_RE = re.compile(r"^\s*(?:exam\s*)?date\s*(?:(?:&|and|/)\s*time|of\s+exam)?\s*[:\-–]\s*(.+)$", re.IGNORECASE)
_TOTAL_STUDENTS_RE = re.compile(r"(?:total\s*(?:students|candidates|count)|no\.?\s*of\s*students)\s*[:\-–]\s*(\d+)", re.IGNORECASE)
_ROLL_TOKEN_RE = re.compile(r"^(?:[0-9]{2}|[0-9]{4})[A-Z](?=[A-Z0-9]*[0-9])[A-Z0-9]{4,14}$")
_YEAR_SEM_RE = re.compile(
    r"\b(I{1,3}|IV|[1-4])(?:st|nd|rd|th)?\s*Year\s*(I{1,2}|[1-2])(?:st|nd|rd|th)?\s*Sem(?:ester)?\b",
    re.IGNORECASE,
)
_SEM_ONLY_RE = re.compile(
    r"\b(VIII|VII|VI|IV|V|III|II|I|[1-8])(?:st|nd|rd|th)?\s*Sem(?:ester)?\b",
    re.IGNORECASE,
)
_SUBJ_CODE_PAREN_RE = re.compile(r"\(([A-Z0-9]{4,12})\)\s*$")
_SUBJ_CODE_PREFIX_RE = re.compile(r"^([A-Z0-9]{5,12})\s*[-–:]\s*(.+)$")

_ROMAN_TO_INT = {
    "I": 1, "II": 2, "III": 3, "IV": 4,
    "V": 5, "VI": 6, "VII": 7, "VIII": 8,
}
_STOP_WORDS = {"AND", "OF", "IN", "THE", "FOR", "TO", "WITH", "ON", "A", "AN"}

_BRANCH_CODE_MAP: List[Tuple[str, str]] = [
    ("CSE (AI", "CSM"),
    ("ARTIFICIAL INTELLIGENCE & MACHINE LEARNING", "CSM"),
    ("ARTIFICIAL INTELLIGENCE AND MACHINE LEARNING", "CSM"),
    ("ARTIFICIAL INTELLIGENCE & DATA SCIENCE", "AIDS"),
    ("ARTIFICIAL INTELLIGENCE AND DATA SCIENCE", "AIDS"),
    ("CSE (DS", "CSD"),
    ("CSE (CYBER", "CSC"),
    ("CYBER SECURITY", "CSC"),
    ("CSE (IOT", "CSO"),
    ("DATA SCIENCE", "CSD"),
    ("DIGITAL ELECTRONICS & COMMUNICATION", "DECS"),
    ("DIGITAL ELECTRONICS AND COMMUNICATION", "DECS"),
    ("POWER ELECTRONICS", "PE"),
    ("MACHINE DESIGN", "MD"),
    ("EMBEDDED SYSTEMS", "ES"),
    ("VLSI", "VLSI"),
    ("STRUCTURAL ENGINEERING", "SE"),
    ("THERMAL ENGINEERING", "TE"),
    ("HIGHWAY ENGINEERING", "HE"),
    ("SOFTWARE ENGINEERING", "SWE"),
    ("COMPUTER NETWORKS", "CNIS"),
    ("ELECTRICAL & ELECTRONICS", "EEE"),
    ("ELECTRICAL AND ELECTRONICS", "EEE"),
    ("ELECTRONICS & COMMUNICATION", "ECE"),
    ("ELECTRONICS AND COMMUNICATION", "ECE"),
    ("COMPUTER SCIENCE & ENGINEERING", "CSE"),
    ("COMPUTER SCIENCE AND ENGINEERING", "CSE"),
    ("COMPUTER SCIENCE", "CSE"),
    ("MECHANICAL", "MECH"),
    ("CIVIL", "CIVIL"),
    ("INFORMATION TECHNOLOGY", "IT"),
    ("MASTER OF BUSINESS ADMINISTRATION", "MBA"),
    ("BUSINESS ADMINISTRATION", "MBA"),
    ("MASTER OF COMPUTER APPLICATIONS", "MCA"),
]


def _map_branch_to_code(raw_branch: str) -> str:
    upper = re.sub(r"\s+", " ", raw_branch.strip().upper())
    for needle, code in _BRANCH_CODE_MAP:
        if needle in upper:
            return code
    if len(upper) <= 10 and upper.isalnum():
        return upper
    words = [
        w for w in re.split(r"[^A-Z0-9]+", upper)
        if w and w not in _STOP_WORDS and w not in {"ENGINEERING", "TECHNOLOGY", "DEPARTMENT"}
    ]
    if not words:
        return upper[:10] or "GEN"
    if len(words) == 1:
        return words[0][:10]
    return "".join(w[0] for w in words)[:10]


def _parse_semester_from_title(title_text: str) -> int:
    m = _YEAR_SEM_RE.search(title_text)
    if m:
        yr_raw = m.group(1).upper()
        sm_raw = m.group(2).upper()
        yr = _ROMAN_TO_INT.get(yr_raw) or int(yr_raw)
        sm = _ROMAN_TO_INT.get(sm_raw) or int(sm_raw)
        sem = (yr - 1) * 2 + sm
        if 1 <= sem <= 8:
            return sem
    m_sem = _SEM_ONLY_RE.search(title_text)
    if m_sem:
        sm_raw = m_sem.group(1).upper()
        sem = _ROMAN_TO_INT.get(sm_raw) or int(sm_raw)
        if 1 <= sem <= 8:
            return sem
    return 6


def _parse_exam_datetime(raw_dt: str) -> Tuple[str, str, str, str]:
    """
    Parse strings like '09.12.2026 10:00 AM' or '09-12-2026 02:00 PM'
    into (exam_date_iso, session, start_time, end_time).
    """
    text = re.sub(r"\s+", " ", raw_dt.strip())
    exam_date = ""
    date_m = re.search(r"(\d{1,2})[./-](\d{1,2})[./-](\d{4})", text)
    if date_m:
        day, month, year = int(date_m.group(1)), int(date_m.group(2)), int(date_m.group(3))
        exam_date = f"{year:04d}-{month:02d}-{day:02d}"
    else:
        iso_m = re.search(r"(\d{4})[./-](\d{1,2})[./-](\d{1,2})", text)
        if iso_m:
            year, month, day = int(iso_m.group(1)), int(iso_m.group(2)), int(iso_m.group(3))
            exam_date = f"{year:04d}-{month:02d}-{day:02d}"

    time_m = re.search(r"(\d{1,2}):(\d{2})\s*(AM|PM)?", text, re.IGNORECASE)
    session = "Morning (FN)"
    start_time = "10:00 AM"
    end_time = "01:00 PM"
    if time_m:
        hour = int(time_m.group(1))
        minute = int(time_m.group(2))
        ampm = (time_m.group(3) or "").upper()
        if ampm == "PM" and hour < 12:
            hour_24 = hour + 12
        elif ampm == "AM" and hour == 12:
            hour_24 = 0
        else:
            hour_24 = hour

        if hour_24 >= 12:
            session = "Afternoon (AN)"
            disp_h = hour_24 - 12 if hour_24 > 12 else 12
            start_time = f"{disp_h:02d}:{minute:02d} PM"
            end_h24 = min(hour_24 + 3, 23)
            end_disp_h = end_h24 - 12 if end_h24 > 12 else 12
            end_time = f"{end_disp_h:02d}:{minute:02d} PM"
        else:
            session = "Morning (FN)"
            start_time = f"{hour_24:02d}:{minute:02d} AM"
            end_h24 = hour_24 + 3
            if end_h24 >= 12:
                end_disp_h = end_h24 - 12 if end_h24 > 12 else 12
                end_time = f"{end_disp_h:02d}:{minute:02d} PM"
            else:
                end_time = f"{end_h24:02d}:{minute:02d} AM"

    return exam_date, session, start_time, end_time


def _clean_subject_and_code(
    dept_code: str,
    raw_subject: str,
    exam_date: str,
    used_codes: set,
) -> Tuple[str, str]:
    subj_name = raw_subject.strip()
    explicit_code: Optional[str] = None

    m_paren = _SUBJ_CODE_PAREN_RE.search(subj_name)
    if m_paren:
        explicit_code = m_paren.group(1).upper()
    else:
        m_pref = _SUBJ_CODE_PREFIX_RE.match(subj_name)
        if m_pref and any(c.isdigit() for c in m_pref.group(1)):
            explicit_code = m_pref.group(1).upper()
            subj_name = m_pref.group(2).strip()

    if explicit_code:
        base = explicit_code
    else:
        alnum_words = [
            w for w in re.split(r"[^A-Za-z0-9]+", subj_name.upper())
            if w and w not in _STOP_WORDS
        ]
        if not alnum_words:
            alnum_words = [w for w in re.split(r"[^A-Za-z0-9]+", subj_name.upper()) if w]
        short = "".join(w[:3] for w in alnum_words[:3])[:9] or "SUBJ"
        date_compact = exam_date.replace("-", "")[-6:] if exam_date else ""
        base = f"SEM-{dept_code}-{short}"
        if date_compact:
            base = f"{base}-{date_compact}"

    candidate = base[:50]
    suffix = 2
    while candidate in used_codes:
        tail = f"-{suffix}"
        candidate = f"{base[:50 - len(tail)]}{tail}"
        suffix += 1
    used_codes.add(candidate)
    return candidate, subj_name


def is_jntua_exam_center_xlsx(content: bytes) -> bool:
    """Return True if the .xlsx bytes look like a JNTUA ExamCenterReference report."""
    try:
        wb = openpyxl.load_workbook(io.BytesIO(content), read_only=True, data_only=True)
    except Exception:
        return False

    try:
        if "ExamCenterReference" in wb.sheetnames:
            return True
        for sheet_name in wb.sheetnames:
            ws = wb[sheet_name]
            has_branch = False
            has_subject = False
            for row in ws.iter_rows(min_row=1, max_row=60, values_only=True):
                for val in row:
                    if isinstance(val, str):
                        low = val.strip().lower()
                        if "examcenter enrollment" in low or "exam center enrollment" in low:
                            return True
                        if _BRANCH_PREFIX_RE.match(val):
                            has_branch = True
                        elif _SUBJECT_PREFIX_RE.match(val):
                            has_subject = True
                        if has_branch and has_subject:
                            return True
        return False
    finally:
        wb.close()


def parse_jntua_exam_center_xlsx(content: bytes) -> Tuple[pd.DataFrame, Dict[str, str]]:
    """
    Parse a JNTUA ExamCenterReference .xlsx workbook into a normalized DataFrame
    compatible with `_prepare_exam_import` (SEM examinations with auto-allocation).

    Returns (df, dept_full_names_by_code).
    """
    wb = openpyxl.load_workbook(io.BytesIO(content), read_only=True, data_only=True)
    try:
        ws = wb["ExamCenterReference"] if "ExamCenterReference" in wb.sheetnames else wb.active
        if ws is None:
            return pd.DataFrame(), {}

        title_text = ""
        exam_subdivision = "REGULAR"
        semester = 6
        dept_full_names: Dict[str, str] = {}

        blocks: List[Dict[str, Any]] = []
        current: Optional[Dict[str, Any]] = None

        for row in ws.iter_rows(values_only=True):
            cells = [str(v).strip() for v in row if v is not None and str(v).strip() != ""]
            if not cells:
                continue

            row_joined = " ".join(cells)
            row_lower = row_joined.lower()
            if not title_text and "sem" in row_lower and (
                "year" in row_lower
                or "examination" in row_lower
                or "regular" in row_lower
                or "supplementary" in row_lower
                or "supple" in row_lower
                or "m.tech" in row_lower
                or "b.tech" in row_lower
                or "mba" in row_lower
                or "mca" in row_lower
            ):
                title_text = row_joined
                if "supplementary" in row_lower or "supple" in row_lower:
                    exam_subdivision = "SUPPLEMENTARY"
                semester = _parse_semester_from_title(row_joined)

            matched_meta = False
            for cell in cells:
                bm = _BRANCH_PREFIX_RE.match(cell)
                if bm:
                    if current and current.get("subject_name"):
                        blocks.append(current)
                    raw_branch = bm.group(1).strip()
                    dept_code = _map_branch_to_code(raw_branch)
                    dept_full_names[dept_code] = raw_branch
                    current = {
                        "department": dept_code,
                        "branch_name": raw_branch,
                        "subject_name": "",
                        "exam_date": "",
                        "session": "Morning (FN)",
                        "start_time": "10:00 AM",
                        "end_time": "01:00 PM",
                        "expected_total": None,
                        "roll_numbers": [],
                    }
                    matched_meta = True
                    continue

                sm = _SUBJECT_PREFIX_RE.match(cell)
                if sm:
                    if current is None:
                        current = {
                            "department": "GEN",
                            "branch_name": "General",
                            "subject_name": "",
                            "exam_date": "",
                            "session": "Morning (FN)",
                            "start_time": "10:00 AM",
                            "end_time": "01:00 PM",
                            "expected_total": None,
                            "roll_numbers": [],
                        }
                    elif current.get("subject_name"):
                        # Flush the previous subject block when a new Subject starts under the same Branch
                        blocks.append(current)
                        current = {
                            "department": current["department"],
                            "branch_name": current["branch_name"],
                            "subject_name": "",
                            "exam_date": "",
                            "session": "Morning (FN)",
                            "start_time": "10:00 AM",
                            "end_time": "01:00 PM",
                            "expected_total": None,
                            "roll_numbers": [],
                        }
                    current["subject_name"] = sm.group(1).strip()
                    matched_meta = True
                    continue

                dm = _DATETIME_PREFIX_RE.match(cell)
                if dm and current is not None:
                    dt_iso, sess, st, et = _parse_exam_datetime(dm.group(1))
                    if dt_iso:
                        current["exam_date"] = dt_iso
                    current["session"] = sess
                    current["start_time"] = st
                    current["end_time"] = et
                    tot_m = _TOTAL_STUDENTS_RE.search(row_joined)
                    if tot_m:
                        current["expected_total"] = int(tot_m.group(1))
                    matched_meta = True
                    continue

                tot_cell_m = _TOTAL_STUDENTS_RE.search(cell)
                if tot_cell_m and current is not None:
                    current["expected_total"] = int(tot_cell_m.group(1))
                    matched_meta = True

            if matched_meta or current is None:
                continue

            if any(
                c.lower().startswith(("college :", "course:", "total students", "examcenter"))
                for c in cells
            ):
                continue

            for cell in cells:
                for token in re.split(r"[\s,;]+", cell.strip().upper()):
                    if _ROLL_TOKEN_RE.match(token):
                        if token not in current["roll_numbers"]:
                            current["roll_numbers"].append(token)

        if current and current.get("subject_name"):
            blocks.append(current)

        used_codes: set = set()
        rows_out: List[Dict[str, Any]] = []
        for blk in blocks:
            exam_date = blk["exam_date"]
            if not exam_date:
                raise ValueError(
                    f"Missing 'Exam Date & Time' for {blk['department']} ({blk['subject_name']})."
                )
            yr_num = int(exam_date[:4])
            academic_year = f"{yr_num}-{yr_num + 1}"
            subj_code, subj_name = _clean_subject_and_code(
                blk["department"], blk["subject_name"], exam_date, used_codes
            )
            rolls_sorted = sorted(blk["roll_numbers"])
            expected_total = blk.get("expected_total")
            if expected_total is not None and expected_total != len(rolls_sorted):
                raise ValueError(
                    f"Roll count mismatch for {blk['department']} ({subj_name}): "
                    f"sheet states Total Students={expected_total}, but parsed {len(rolls_sorted)} roll number(s)."
                )
            rows_out.append({
                "subject_code": subj_code,
                "subject_name": subj_name,
                "exam_date": exam_date,
                "session": blk["session"],
                "start_time": blk["start_time"],
                "end_time": blk["end_time"],
                "exam_type": "SEM",
                "exam_subdivision": exam_subdivision,
                "semester": semester,
                "academic_year": academic_year,
                "department": blk["department"],
                "roll_numbers": ",".join(rolls_sorted),
                "rooms": "AUTO",
                "auto_allocate": "true",
                "status": "SCHEDULED",
            })

        return pd.DataFrame(rows_out), dept_full_names
    finally:
        wb.close()
