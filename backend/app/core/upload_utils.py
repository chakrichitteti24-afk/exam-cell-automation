import csv
import io
import json
import re
from typing import Any, Dict, Iterable, List, Optional, Set, Tuple
import openpyxl
import pandas as pd
from fastapi import HTTPException, Response, UploadFile, status
from pydantic import BaseModel, Field
from app.core.config import settings

_FORMULA_PREFIXES = ("=", "+", "-", "@", "\t", "\r", "\n")
_FORMULA_TRIGGER_CHARS = ("=", "+", "-", "@")

DEPT_ALIASES: Dict[str, str] = {
    "CS": "CSE",
    "COMPUTER SCIENCE": "CSE",
    "COMPUTER SCIENCE AND ENGINEERING": "CSE",
    "EC": "ECE",
    "ELECTRONICS": "ECE",
    "EE": "EEE",
    "ELECTRICAL": "EEE",
    "ME": "MECH",
    "MECHANICAL": "MECH",
    "CE": "CIVIL",
    "AIDS": "AI-DS",
    "AI_DS": "AI-DS",
    "AIML": "AI-ML",
    "AI_ML": "AI-ML",
}


def _is_formula_injection_risk(val: Any) -> bool:
    """
    Detect spreadsheet formula injection payloads, including leading whitespace before
    formula triggers (=, +, -, @) and leading control characters (tab, CR, LF).
    """
    if not val:
        return False
    s = str(val)
    if not s:
        return False
    if s[0] in ("\t", "\r", "\n"):
        return True
    stripped = s.lstrip()
    return bool(stripped) and stripped[0] in _FORMULA_TRIGGER_CHARS


def sanitize_csv_field(val: str) -> str:
    """Neutralize CSV/spreadsheet formula injection characters (=, +, -, @, tab, CR, LF)."""
    if not val:
        return val
    s = str(val)
    if _is_formula_injection_risk(s):
        return f"'{s}"
    return s


def has_formula_prefix(val: str) -> bool:
    """Return True if value starts with spreadsheet formula injection characters."""
    return _is_formula_injection_risk(val)


def escape_like_pattern(term: str) -> str:
    """Escape SQL LIKE/ILIKE wildcards (%, _, \\) to prevent wildcard abuse."""
    return term.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def chunked(items: List[str], size: int = 500) -> Iterable[List[str]]:
    for i in range(0, len(items), size):
        yield items[i : i + size]


def clean_cell_str(val: Any, default: str = "") -> str:
    """
    Safely convert a cell value (from CSV, JSON, or Excel) to a trimmed string.
    Normalizes NaN/None/null and strips trailing '.0' from whole-number floats.
    """
    if val is None:
        return default
    if isinstance(val, float):
        if pd.isna(val):
            return default
        if val.is_integer():
            return str(int(val))
        return str(val).strip()
    if isinstance(val, int):
        return str(val)
    try:
        if pd.isna(val):
            return default
    except Exception:
        pass
    s = str(val).strip()
    if not s or s.lower() in {"nan", "none", "null", "nat"}:
        return default
    if re.fullmatch(r"\d+\.0+", s):
        s = s.split(".", 1)[0]
    return s


def clean_password_cell(val: Any) -> str:
    """
    Extract an optional password from an import cell without altering characters
    like punctuation or decimal suffixes if provided as a string.
    """
    if val is None:
        return ""
    if isinstance(val, float):
        if pd.isna(val):
            return ""
        if val.is_integer():
            return str(int(val))
        return str(val).strip()
    try:
        if pd.isna(val):
            return ""
    except Exception:
        pass
    s = str(val).strip()
    if not s or s.lower() in {"nan", "none", "null", "nat"}:
        return ""
    return s


def parse_semester_value(raw_val: Any, default: int = 5) -> Tuple[Optional[int], Optional[str]]:
    """
    Parse semester values like 5, 5.0, '5', '5.0', 'Sem 5'.
    Returns (semester_int, error_message). Defaults when blank.
    """
    text = clean_cell_str(raw_val)
    if not text:
        return default, None
    match = re.fullmatch(r"(?:sem(?:ester)?[\s\-:]*)?(\d+(?:\.0+)?)", text, re.IGNORECASE)
    if not match:
        return None, f"Invalid semester '{text}' (expected 1-8)."
    sem_val = int(float(match.group(1)))
    if sem_val < 1 or sem_val > 8:
        return None, f"Semester '{sem_val}' out of range (must be between 1 and 8)."
    return sem_val, None


def resolve_department_id(
    dept_raw: str,
    dept_map: Dict[str, int],
    default_dept_id: Optional[int] = None,
) -> Optional[int]:
    """
    Resolve department code/name/alias to a Department.id.
    Returns default_dept_id if dept_raw is blank, or None if an explicit unknown department was given.
    """
    cleaned = (dept_raw or "").strip().upper()
    if not cleaned:
        return default_dept_id
    normalized = DEPT_ALIASES.get(cleaned, cleaned)
    return dept_map.get(cleaned) or dept_map.get(normalized)


def drop_blank_rows(df: pd.DataFrame) -> pd.DataFrame:
    """Drop rows where every cell is missing or whitespace-only."""
    if df.empty:
        return df
    df = df.dropna(how="all")
    if df.empty:
        return df

    def _row_has_data(row: pd.Series) -> bool:
        for v in row.values:
            if clean_cell_str(v) != "":
                return True
        return False

    mask = df.apply(_row_has_data, axis=1)
    return df[mask].reset_index(drop=True)


def coalesce_renamed_columns(df: pd.DataFrame, col_mapping: Dict[str, str]) -> pd.DataFrame:
    """
    Normalize DataFrame column headers using col_mapping and coalesce any duplicate
    mapped columns so row.get(canonical_name) always returns a scalar, never a Series.
    """
    if df.empty and len(df.columns) == 0:
        return df

    normalized_cols: List[str] = []
    for col in df.columns:
        norm = re.sub(r"[\s\-.]+", "_", str(col).strip().lower()).strip("_")
        normalized_cols.append(col_mapping.get(norm, norm))

    target_positions: Dict[str, List[int]] = {}
    for pos, target in enumerate(normalized_cols):
        target_positions.setdefault(target, []).append(pos)

    coalesced: Dict[str, List[Any]] = {}
    for target, positions in target_positions.items():
        if len(positions) == 1:
            coalesced[target] = df.iloc[:, positions[0]].tolist()
        else:
            merged: List[Any] = []
            sub_df = df.iloc[:, positions]
            for _, sub_row in sub_df.iterrows():
                chosen = None
                for v in sub_row.values:
                    if clean_cell_str(v) != "":
                        chosen = v
                        break
                merged.append(chosen)
            coalesced[target] = merged

    return pd.DataFrame(coalesced)


class ImportPreflightResponse(BaseModel):
    """Structured pre-upload validation report returned by /import/validate endpoints."""

    valid: bool
    total_records: int
    detected_columns: List[str] = Field(default_factory=list)
    missing_required_columns: List[str] = Field(default_factory=list)
    missing_recommended_columns: List[str] = Field(default_factory=list)
    row_errors: List[str] = Field(default_factory=list)
    total_row_errors: int = 0
    warnings: List[str] = Field(default_factory=list)
    accepted_aliases: Dict[str, List[str]] = Field(default_factory=dict)
    sample_rows: List[Dict[str, str]] = Field(default_factory=list)
    total_students_enrolled: Optional[int] = None
    exam_previews: List[Dict[str, Any]] = Field(default_factory=list)
    room_suggestion: Optional[Dict[str, Any]] = None


def find_missing_columns(df: pd.DataFrame, target_cols: List[str]) -> List[str]:
    """Return canonical column names from target_cols that are absent from df.columns."""
    present = set(df.columns)
    return [col for col in target_cols if col not in present]


def build_alias_hints(
    col_mapping: Dict[str, str],
    canonical_cols: List[str],
) -> Dict[str, List[str]]:
    """Group accepted header aliases by canonical column name."""
    target_set = set(canonical_cols)
    grouped: Dict[str, List[str]] = {col: [] for col in canonical_cols}
    for alias, target in col_mapping.items():
        if target in target_set and alias != target and alias not in grouped[target]:
            grouped[target].append(alias)
    return grouped


def validate_required_columns(
    df: pd.DataFrame,
    required_cols: List[str],
    col_mapping: Optional[Dict[str, str]] = None,
    entity_label: str = "records",
) -> None:
    """
    Validate that normalized DataFrame headers include all required columns.
    Skips validation when df has no rows and no columns (e.g. empty JSON array []).
    """
    if df.empty and len(df.columns) == 0:
        return

    missing = find_missing_columns(df, required_cols)
    if not missing:
        return

    alias_map = build_alias_hints(col_mapping, missing) if col_mapping else {}
    parts: List[str] = []
    for col in missing:
        aliases = alias_map.get(col, [])[:6]
        if aliases:
            parts.append(f"'{col}' (accepted aliases: {', '.join(aliases)})")
        else:
            parts.append(f"'{col}'")

    detected = [str(c) for c in df.columns]
    detected_msg = f" Found columns: {', '.join(detected)}." if detected else ""
    raise HTTPException(
        status_code=status.HTTP_400_BAD_REQUEST,
        detail=(
            f"Missing required column(s) for {entity_label}: {'; '.join(parts)}."
            f"{detected_msg}"
        ),
    )


def build_preflight_response(
    df: pd.DataFrame,
    required_cols: List[str],
    recommended_cols: List[str],
    col_mapping: Dict[str, str],
    row_errors: Optional[List[str]] = None,
    warnings: Optional[List[str]] = None,
    total_students_enrolled: Optional[int] = None,
    exam_previews: Optional[List[Dict[str, Any]]] = None,
    room_suggestion: Optional[Dict[str, Any]] = None,
) -> ImportPreflightResponse:
    """Build a non-mutating preflight validation response for tabular import files."""
    has_schema = not df.empty or len(df.columns) > 0
    detected_columns = [str(c) for c in df.columns]
    missing_required = find_missing_columns(df, required_cols) if has_schema else []
    missing_recommended = find_missing_columns(df, recommended_cols) if has_schema else []

    out_warnings = list(warnings or [])
    if len(df) == 0:
        out_warnings.append("File contains 0 data rows to import.")
    if missing_recommended:
        out_warnings.append(
            f"Optional column(s) omitted (defaults will be used): {', '.join(missing_recommended)}."
        )

    errs = list(row_errors or [])
    is_valid = len(df) > 0 and len(missing_required) == 0 and len(errs) == 0
    sample_rows: List[Dict[str, str]] = []
    if not df.empty:
        cols = [str(c) for c in df.columns]
        for _, row in df.head(10).iterrows():
            sample_rows.append({col: clean_cell_str(row.get(col, "")) for col in cols})

    return ImportPreflightResponse(
        valid=is_valid,
        total_records=len(df),
        detected_columns=detected_columns,
        missing_required_columns=missing_required,
        missing_recommended_columns=missing_recommended,
        row_errors=errs[:50],
        total_row_errors=len(errs),
        warnings=out_warnings,
        accepted_aliases=build_alias_hints(col_mapping, required_cols + recommended_cols),
        sample_rows=sample_rows,
        total_students_enrolled=total_students_enrolled,
        exam_previews=list(exam_previews or []),
        room_suggestion=room_suggestion,
    )


def _read_csv_bytes(contents: bytes) -> pd.DataFrame:
    for encoding in ("utf-8-sig", "utf-8", "cp1252", "latin-1"):
        try:
            text = contents.decode(encoding)
            return pd.read_csv(
                io.StringIO(text),
                dtype=str,
                keep_default_na=True,
                skipinitialspace=True,
            )
        except UnicodeDecodeError:
            continue
    raise ValueError("Unable to decode CSV file. Please save it using UTF-8 encoding.")


def _read_excel_bytes(contents: bytes, is_legacy_xls: bool) -> pd.DataFrame:
    if contents[:2] == b"PK":
        return pd.read_excel(io.BytesIO(contents), engine="openpyxl", dtype=str)

    if is_legacy_xls:
        is_ole2 = contents.startswith(b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1")
        try:
            import xlrd  # noqa: F401
            return pd.read_excel(io.BytesIO(contents), engine="xlrd", dtype=str)
        except ImportError:
            if not is_ole2 and b"\x00" not in contents[:512]:
                try:
                    return _read_csv_bytes(contents)
                except Exception:
                    pass
            raise ValueError(
                "Legacy binary .xls files are not supported in this server runtime because 'xlrd' is not installed. "
                "Please save the spreadsheet as .xlsx, .csv, or .json and upload again."
            )

    return pd.read_excel(io.BytesIO(contents), engine="openpyxl", dtype=str)


def parse_tabular_upload(
    file: UploadFile,
    wrapper_keys: List[str],
    entity_label: str = "records",
) -> pd.DataFrame:
    """
    Validate extension, enforce upload size and row-count limits, and parse CSV/Excel/JSON
    into a pandas DataFrame without leaking raw internal exceptions.
    """
    filename = file.filename.lower() if file.filename else ""
    is_csv = filename.endswith(".csv")
    is_xlsx = filename.endswith(".xlsx")
    is_xls = filename.endswith(".xls")
    is_json = filename.endswith(".json")

    if not (is_csv or is_xlsx or is_xls or is_json):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid file format. Supported file types: JSON (.json), Excel (.xlsx, .xls), and CSV (.csv).",
        )

    max_bytes = settings.MAX_UPLOAD_SIZE_MB * 1024 * 1024
    contents = file.file.read(max_bytes + 1)
    if not contents or not contents.strip():
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Uploaded file is empty.",
        )
    if len(contents) > max_bytes:
        raise HTTPException(
            status_code=status.HTTP_413_CONTENT_TOO_LARGE,
            detail=f"File exceeds maximum allowed size of {settings.MAX_UPLOAD_SIZE_MB}MB.",
        )

    try:
        if is_json:
            raw_text = contents.decode("utf-8-sig")
            parsed_json = json.loads(raw_text)
            if isinstance(parsed_json, dict):
                lower_key_map = {str(k).lower(): v for k, v in parsed_json.items()}
                for key in wrapper_keys:
                    candidate = lower_key_map.get(key.lower())
                    if isinstance(candidate, list):
                        parsed_json = candidate
                        break
                else:
                    for val in parsed_json.values():
                        if isinstance(val, list):
                            parsed_json = val
                            break
            if not isinstance(parsed_json, list):
                raise ValueError(f"JSON file must contain an array of {entity_label}.")
            if any(not isinstance(item, dict) for item in parsed_json):
                raise ValueError(f"JSON array must contain object records for {entity_label}.")
            df = pd.DataFrame(parsed_json)
        elif is_xlsx or is_xls:
            df = _read_excel_bytes(contents, is_legacy_xls=is_xls)
        else:
            df = _read_csv_bytes(contents)
    except ValueError as ve:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(ve))
    except Exception:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Failed to parse file. Please ensure it is a valid JSON, Excel (.xlsx), or CSV file.",
        )

    df = drop_blank_rows(df)

    if len(df) > settings.MAX_IMPORT_ROWS:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"File contains {len(df)} rows, exceeding the maximum allowed {settings.MAX_IMPORT_ROWS} rows per import.",
        )

    return df


def build_xlsx_bytes(
    sheet_name: str,
    headers: List[str],
    rows: List[List[Any]],
    raw_text_col_indices: Optional[Set[int]] = None,
) -> bytes:
    """
    Build an Excel (.xlsx) workbook in memory with explicit text formatting ('@', data_type='s')
    and spreadsheet formula neutralization on string cells (preserving exact password strings in
    raw_text_col_indices while keeping them strictly as non-formula text cells).
    """
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = sheet_name[:31]
    ws.append(headers)

    raw_cols = raw_text_col_indices or set()
    for row_vals in rows:
        ws.append([None] * len(headers))
        row_idx = ws.max_row
        for col_idx, val in enumerate(row_vals):
            cell = ws.cell(row=row_idx, column=col_idx + 1)
            if val is None:
                cell.value = ""
                cell.number_format = "@"
                continue
            if isinstance(val, (int, float)) and col_idx not in raw_cols:
                cell.value = val
                continue
            text = str(val)
            if col_idx not in raw_cols:
                text = sanitize_csv_field(text)
            cell.value = text
            cell.data_type = "s"
            cell.number_format = "@"

    # Set comfortable column widths
    for col_idx, header in enumerate(headers, start=1):
        max_len = len(str(header))
        for r in range(2, ws.max_row + 1):
            v = ws.cell(row=r, column=col_idx).value
            if v is not None:
                max_len = max(max_len, len(str(v)))
        col_letter = openpyxl.utils.get_column_letter(col_idx)
        ws.column_dimensions[col_letter].width = min(max(max_len + 4, 14), 48)

    buf = io.BytesIO()
    wb.save(buf)
    buf.seek(0)
    return buf.getvalue()


def build_xlsx_download_response(content: bytes, filename: str) -> Response:
    return Response(
        content=content,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "Cache-Control": "no-store",
            "Pragma": "no-cache",
        },
    )


def build_template_response(
    fmt: str,
    sample_rows: List[Dict[str, Any]],
    sheet_name: str,
    filename_prefix: str,
) -> Response:
    if fmt == "json":
        return Response(
            content=json.dumps(sample_rows, indent=2),
            media_type="application/json",
            headers={"Content-Disposition": f'attachment; filename="{filename_prefix}.json"'},
        )
    if fmt == "xlsx":
        headers = list(sample_rows[0].keys())
        rows = [[item.get(h, "") for h in headers] for item in sample_rows]
        xlsx_bytes = build_xlsx_bytes(sheet_name=sheet_name, headers=headers, rows=rows)
        return build_xlsx_download_response(xlsx_bytes, f"{filename_prefix}.xlsx")

    csv_df = pd.DataFrame(sample_rows)
    return Response(
        content=csv_df.to_csv(index=False),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{filename_prefix}.csv"'},
    )


def build_export_response(
    fmt: str,
    headers: List[str],
    rows: List[List[Any]],
    sheet_name: str,
    filename_prefix: str,
) -> Response:
    """
    Build a downloadable XLSX, CSV, or JSON export response with spreadsheet formula
    neutralization and no-store cache headers.
    """
    security_headers = {
        "Cache-Control": "no-store",
        "Pragma": "no-cache",
    }
    if fmt == "json":
        records = [dict(zip(headers, row)) for row in rows]
        return Response(
            content=json.dumps(records, indent=2, ensure_ascii=False),
            media_type="application/json",
            headers={
                "Content-Disposition": f'attachment; filename="{filename_prefix}.json"',
                **security_headers,
            },
        )
    if fmt == "csv":
        buf = io.StringIO()
        writer = csv.writer(buf, lineterminator="\n")
        writer.writerow(headers)
        for row in rows:
            sanitized_row = [
                ""
                if val is None
                else (val if isinstance(val, (int, float)) and not isinstance(val, bool) else sanitize_csv_field(str(val)))
                for val in row
            ]
            writer.writerow(sanitized_row)
        return Response(
            content=buf.getvalue(),
            media_type="text/csv; charset=utf-8",
            headers={
                "Content-Disposition": f'attachment; filename="{filename_prefix}.csv"',
                **security_headers,
            },
        )
    xlsx_bytes = build_xlsx_bytes(sheet_name=sheet_name, headers=headers, rows=rows)
    return build_xlsx_download_response(xlsx_bytes, f"{filename_prefix}.xlsx")
