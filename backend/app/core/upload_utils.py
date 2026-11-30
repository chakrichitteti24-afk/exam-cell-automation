import io
import json
import re
from typing import Any, Dict, Iterable, List, Optional, Set, Tuple
import openpyxl
import pandas as pd
from fastapi import HTTPException, Response, UploadFile, status
from app.core.config import settings

_FORMULA_PREFIXES = ("=", "+", "-", "@", "\t", "\r")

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


def sanitize_csv_field(val: str) -> str:
    """Neutralize CSV/spreadsheet formula injection characters (=, +, -, @, tab, CR)."""
    if not val:
        return val
    s = str(val)
    if s.startswith(_FORMULA_PREFIXES):
        return f"'{s}"
    return s


def has_formula_prefix(val: str) -> bool:
    """Return True if value starts with spreadsheet formula injection characters."""
    return bool(val) and str(val).startswith(_FORMULA_PREFIXES)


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
        try:
            import xlrd  # noqa: F401
            return pd.read_excel(io.BytesIO(contents), engine="xlrd", dtype=str)
        except ImportError:
            if b"\x00" not in contents[:512]:
                try:
                    return _read_csv_bytes(contents)
                except Exception:
                    pass
            raise ValueError(
                "Legacy binary .xls files are not supported in this runtime without 'xlrd'. "
                "Please save the spreadsheet as .xlsx, .csv, or .json."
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
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail=f"File exceeds maximum allowed size of {settings.MAX_UPLOAD_SIZE_MB}MB.",
        )

    try:
        if is_json:
            raw_text = contents.decode("utf-8-sig")
            parsed_json = json.loads(raw_text)
            if isinstance(parsed_json, dict):
                for key in wrapper_keys:
                    if key in parsed_json and isinstance(parsed_json[key], list):
                        parsed_json = parsed_json[key]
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
