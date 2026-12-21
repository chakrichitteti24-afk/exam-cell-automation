from typing import List, Literal
from fastapi import APIRouter, Depends, HTTPException, Query, UploadFile, File, status
from sqlalchemy.orm import Session
from sqlalchemy import func, select
from app.db.session import get_db
from app.api.deps import require_role
from app.core.cache import ttl_get, ttl_set
from app.core.upload_utils import (
    ImportPreflightResponse,
    build_export_response,
    build_preflight_response,
    build_template_response,
    clean_cell_str,
    coalesce_renamed_columns,
    find_missing_columns,
    has_formula_prefix,
    parse_tabular_upload,
    sanitize_csv_field,
    validate_required_columns,
)
from app.models.user import User
from app.models.infrastructure import Room, Bench, Seat
from app.models.academic import Invigilator
from app.models.seating import InvigilatorAllocation
from app.schemas.room import RoomCreate, RoomUpdate, RoomResponse, RoomLayoutResponse, BenchInfo, SeatInfo

router = APIRouter()

_ROOM_TEMPLATE_SAMPLE_ROWS = [
    {
        "room_number": "101",
        "block": "Block A",
        "floor": "1st Floor",
        "total_benches": 24,
        "seats_per_bench": 2,
        "status": "AVAILABLE",
    },
    {
        "room_number": "102",
        "block": "Block A",
        "floor": "1st Floor",
        "total_benches": 24,
        "seats_per_bench": 2,
        "status": "AVAILABLE",
    },
    {
        "room_number": "201",
        "block": "Block B",
        "floor": "2nd Floor",
        "total_benches": 24,
        "seats_per_bench": 2,
        "status": "AVAILABLE",
    },
]

@router.get("/", response_model=List[RoomResponse])
def list_rooms(
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["ROOT", "INVIGILATOR"]))
):
    """
    List all examination halls with bench counts in a single SQL query.
    """
    cache_key = "read:rooms:list"
    hit, cached = ttl_get(cache_key)
    if hit:
        return cached

    from sqlalchemy import func
    bench_subq = (
        select(Bench.room_id, func.count(Bench.id).label("b_cnt"))
        .group_by(Bench.room_id)
        .subquery()
    )
    rows = db.execute(
        select(Room, func.coalesce(bench_subq.c.b_cnt, 0))
        .outerjoin(bench_subq, bench_subq.c.room_id == Room.id)
        .order_by(Room.block, Room.room_number)
    ).all()

    result = [
        RoomResponse(
            id=r.id,
            room_number=r.room_number,
            block=r.block,
            floor=r.floor,
            total_benches=r.total_benches,
            seats_per_bench=r.seats_per_bench,
            capacity=r.capacity,
            status=r.status,
            benches_count=int(b_cnt or 0),
        )
        for r, b_cnt in rows
    ]
    ttl_set(cache_key, result, ttl_seconds=15.0)
    return result

@router.get("/import/template")
def download_room_import_template(
    format: Literal["csv", "json", "xlsx"] = Query("csv"),
    current_user: User = Depends(require_role(["ROOT"])),
):
    """
    Download a ready-to-fill examination hall import template in CSV, JSON, or Excel (.xlsx) format.
    Restricted to ROOT administrators.
    """
    return build_template_response(
        fmt=format,
        sample_rows=_ROOM_TEMPLATE_SAMPLE_ROWS,
        sheet_name="Rooms",
        filename_prefix="rooms_sample_template",
    )


@router.get("/export")
def export_rooms(
    format: Literal["xlsx", "csv", "json"] = Query("xlsx"),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["ROOT"])),
):
    """
    Export examination halls in Excel (.xlsx), CSV, or JSON format.
    Restricted to ROOT administrators.
    """
    rooms = db.execute(
        select(Room).order_by(Room.block, Room.room_number, Room.id)
    ).scalars().all()
    return build_export_response(
        fmt=format,
        headers=[
            "room_number",
            "block",
            "floor",
            "total_benches",
            "seats_per_bench",
            "capacity",
            "status",
        ],
        rows=[
            [
                r.room_number,
                r.block,
                r.floor,
                r.total_benches,
                r.seats_per_bench,
                r.capacity,
                r.status,
            ]
            for r in rooms
        ],
        sheet_name="Rooms",
        filename_prefix="gkce_rooms_export",
    )


@router.get("/{room_id}", response_model=RoomLayoutResponse)
def get_room_layout(
    room_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["ROOT", "INVIGILATOR"]))
):
    """
    Get full 24-bench layout structure for a specific examination room.
    Enforces strict room sandboxing for invigilators.
    """
    if current_user.role == "INVIGILATOR":
        inv = db.execute(select(Invigilator).where(Invigilator.user_id == current_user.id)).scalar_one_or_none()
        if not inv:
            raise HTTPException(status_code=403, detail="Invigilator profile not found.")
        from app.models.exam import Exam
        assignment = db.execute(
            select(InvigilatorAllocation).where(
                InvigilatorAllocation.invigilator_id == inv.id,
                InvigilatorAllocation.room_id == room_id
            ).join(Exam, Exam.id == InvigilatorAllocation.exam_id).where(
                Exam.status == "ACTIVE"
            )
        ).scalars().first()
        if not assignment:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Access Denied: You are not authorized to view the physical layout of Room ID {room_id}."
            )

    room = db.execute(select(Room).where(Room.id == room_id)).scalar_one_or_none()
    if not room:
        raise HTTPException(status_code=404, detail="Room not found.")

    from collections import defaultdict
    bench_seat_rows = db.execute(
        select(Bench, Seat)
        .outerjoin(Seat, Seat.bench_id == Bench.id)
        .where(Bench.room_id == room.id)
        .order_by(Bench.bench_number, Seat.seat_number)
    ).all()

    benches = []
    seen_bench_ids = set()
    seat_map = defaultdict(list)
    for b, seat in bench_seat_rows:
        if b.id not in seen_bench_ids:
            seen_bench_ids.add(b.id)
            benches.append(b)
        if seat is not None:
            seat_map[b.id].append(seat)

    bench_infos = []
    for b in benches:
        seats = seat_map.get(b.id, [])
        
        s1_info = SeatInfo(id=seats[0].id, seat_number=1, seat_label=seats[0].seat_label) if len(seats) > 0 else None
        s2_info = SeatInfo(id=seats[1].id, seat_number=2, seat_label=seats[1].seat_label) if len(seats) > 1 else None

        bench_infos.append(
            BenchInfo(
                id=b.id,
                bench_number=b.bench_number,
                row_index=b.row_index,
                col_index=b.col_index,
                seat1=s1_info,
                seat2=s2_info
            )
        )

    return RoomLayoutResponse(
        id=room.id,
        room_number=room.room_number,
        block=room.block,
        floor=room.floor,
        total_benches=room.total_benches,
        seats_per_bench=room.seats_per_bench,
        capacity=room.capacity,
        status=room.status,
        benches_count=len(benches),
        benches=bench_infos
    )

@router.post("/", response_model=RoomResponse, status_code=status.HTTP_201_CREATED)
def create_room(
    payload: RoomCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["ROOT"]))
):
    """
    Create a new examination hall and automatically generate its benches and seats.
    Restricted to ROOT administrators.
    """
    room_num = payload.room_number.strip() if payload.room_number else ""
    if not room_num:
        raise HTTPException(status_code=400, detail="Room number is required.")

    block_val = payload.block.strip() if payload.block else "Block A"
    existing = db.execute(
        select(Room).where(
            func.lower(Room.room_number) == room_num.lower(),
            func.lower(Room.block) == block_val.lower(),
        )
    ).scalar_one_or_none()
    if existing:
        raise HTTPException(status_code=400, detail=f"Room '{room_num}' already exists in {block_val}.")

    total_benches = payload.total_benches or 24
    seats_per_bench = payload.seats_per_bench or 2
    capacity = total_benches * seats_per_bench

    floor_str = str(payload.floor).strip() if payload.floor is not None else "1st Floor"
    if floor_str.isdigit():
        n = int(floor_str)
        suffix = "th" if 11 <= (n % 100) <= 13 else {1: "st", 2: "nd", 3: "rd"}.get(n % 10, "th")
        floor_str = f"{n}{suffix} Floor"

    room = Room(
        room_number=room_num,
        block=block_val,
        floor=floor_str,
        total_benches=total_benches,
        seats_per_bench=seats_per_bench,
        capacity=capacity,
        status=payload.status
    )
    db.add(room)
    db.flush()

    # Automatically generate benches arranged in 4 columns × N rows (H4: bulk add_all)
    benches_to_add = []
    for bench_num in range(1, total_benches + 1):
        col_idx = ((bench_num - 1) % 4) + 1
        row_idx = ((bench_num - 1) // 4) + 1
        benches_to_add.append(
            Bench(
                room_id=room.id,
                bench_number=bench_num,
                row_index=row_idx,
                col_index=col_idx
            )
        )
    db.add_all(benches_to_add)
    db.flush()

    seats_to_add = []
    for bench in benches_to_add:
        for s_num in range(1, seats_per_bench + 1):
            seats_to_add.append(
                Seat(bench_id=bench.id, seat_number=s_num, seat_label=f"Seat {s_num:02d}")
            )
    db.add_all(seats_to_add)

    db.commit()
    db.refresh(room)

    return RoomResponse(
        id=room.id,
        room_number=room.room_number,
        block=room.block,
        floor=room.floor,
        total_benches=room.total_benches,
        seats_per_bench=room.seats_per_bench,
        capacity=room.capacity,
        status=room.status,
        benches_count=total_benches
    )

@router.delete("/{room_id}", status_code=status.HTTP_200_OK)
def delete_room(
    room_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["ROOT"]))
):
    """
    Permanently delete an examination hall, its benches, seats, and associated allocations.
    Restricted to ROOT administrators.
    """
    from sqlalchemy import delete as sql_delete
    from app.models.seating import StudentAllocation, InvigilatorAllocation, AttendanceRecord

    room = db.execute(select(Room).where(Room.id == room_id)).scalar_one_or_none()
    if not room:
        raise HTTPException(status_code=404, detail=f"Examination hall with ID {room_id} not found.")

    # 1. Clean up active allocations and attendance records linked to this room
    db.execute(sql_delete(AttendanceRecord).where(AttendanceRecord.room_id == room.id))
    db.execute(sql_delete(StudentAllocation).where(StudentAllocation.room_id == room.id))
    db.execute(sql_delete(InvigilatorAllocation).where(InvigilatorAllocation.room_id == room.id))

    # 2. Clean up benches and seats
    benches = db.execute(select(Bench).where(Bench.room_id == room.id)).scalars().all()
    bench_ids = [b.id for b in benches]
    if bench_ids:
        db.execute(sql_delete(Seat).where(Seat.bench_id.in_(bench_ids)))
        db.execute(sql_delete(Bench).where(Bench.id.in_(bench_ids)))

    # 3. Delete the room record
    room_number = room.room_number
    db.delete(room)
    db.commit()

    return {"message": f"Examination hall Room {room_number} and all its physical benches have been permanently deleted."}

_ROOM_WRAPPER_KEYS = ["rooms", "halls", "records", "data", "items", "results"]
_ROOM_REQUIRED_COLUMNS = ["room_number"]
_ROOM_RECOMMENDED_COLUMNS = ["block", "floor", "total_benches", "seats_per_bench"]
_VALID_ROOM_STATUSES = {"AVAILABLE", "MAINTENANCE", "UNAVAILABLE"}

ROOM_COL_MAPPING = {
    "room": "room_number",
    "room_no": "room_number",
    "roomno": "room_number",
    "room_number": "room_number",
    "roomnumber": "room_number",
    "hall": "room_number",
    "hall_no": "room_number",
    "hallno": "room_number",
    "hall_number": "room_number",
    "hallnumber": "room_number",
    "block": "block",
    "building": "block",
    "wing": "block",
    "floor": "floor",
    "level": "floor",
    "benches": "total_benches",
    "bench_count": "total_benches",
    "total_benches": "total_benches",
    "totalbenches": "total_benches",
    "seats_per_bench": "seats_per_bench",
    "seatsperbench": "seats_per_bench",
    "seats": "seats_per_bench",
    "status": "status",
}


def _parse_strict_int_cell(raw_val: str, field_name: str, default: int, min_val: int, max_val: int):
    if not raw_val:
        return default, None
    try:
        num = float(raw_val)
    except ValueError:
        return None, f"Invalid {field_name} '{raw_val}' (expected whole number {min_val}-{max_val})."
    if not num.is_integer():
        return None, f"Invalid {field_name} '{raw_val}' (must be a whole number {min_val}-{max_val})."
    iv = int(num)
    if iv < min_val or iv > max_val:
        return None, f"{field_name} ({iv}) must be between {min_val} and {max_val}."
    return iv, None


def _prepare_room_import(df, filename: str, db: Session):
    """Validate and normalize room import rows without mutating the database."""
    imported = 0
    skipped = 0
    errors: List[str] = []

    existing_rooms = {
        (rn.strip().lower(), (bl or "").strip().lower())
        for rn, bl in db.execute(select(Room.room_number, Room.block)).all()
    }
    seen_rooms = set()
    pending_rooms = []
    pending_room_specs = []
    is_json_input = (filename or "").lower().endswith(".json")
    row_offset = 1 if is_json_input else 2

    for idx, row in df.iterrows():
        row_num = int(idx) + row_offset
        try:
            r_num_raw = clean_cell_str(row.get("room_number", ""))
            if not r_num_raw:
                skipped += 1
                errors.append(f"Row {row_num}: Missing required 'room_number' — skipped.")
                continue

            if has_formula_prefix(r_num_raw):
                skipped += 1
                errors.append(f"Row {row_num}: Room number '{r_num_raw}' contains disallowed prefix — skipped.")
                continue

            r_num = r_num_raw[:50]
            blk = sanitize_csv_field(clean_cell_str(row.get("block", "Block A"), default="Block A"))[:50]

            flr_str = clean_cell_str(row.get("floor", "1st Floor"), default="1st Floor")
            if flr_str.isdigit():
                n = int(flr_str)
                sfx = "th" if 11 <= (n % 100) <= 13 else {1: "st", 2: "nd", 3: "rd"}.get(n % 10, "th")
                flr_str = f"{n}{sfx} Floor"
            flr_str = sanitize_csv_field(flr_str)[:50]

            b_raw = clean_cell_str(row.get("total_benches", ""))
            b_count, b_err = _parse_strict_int_cell(b_raw, "total_benches", 24, 1, 100)
            if b_err or b_count is None:
                skipped += 1
                errors.append(f"Row {row_num}: Room {r_num} {b_err} — skipped.")
                continue

            s_raw = clean_cell_str(row.get("seats_per_bench", ""))
            s_count, s_err = _parse_strict_int_cell(s_raw, "seats_per_bench", 2, 1, 4)
            if s_err or s_count is None:
                skipped += 1
                errors.append(f"Row {row_num}: Room {r_num} {s_err} — skipped.")
                continue

            status_raw = clean_cell_str(row.get("status", "AVAILABLE"), default="AVAILABLE").upper()
            if status_raw not in _VALID_ROOM_STATUSES:
                skipped += 1
                errors.append(
                    f"Row {row_num}: Room {r_num} invalid status '{status_raw}' (expected AVAILABLE, MAINTENANCE, or UNAVAILABLE) — skipped."
                )
                continue

            # Check duplicate against DB and current batch (case-insensitive)
            dup_key = (r_num.strip().lower(), blk.strip().lower())
            if dup_key in existing_rooms or dup_key in seen_rooms:
                skipped += 1
                errors.append(f"Row {row_num}: Room {r_num} already exists in {blk} — skipped.")
                continue

            seen_rooms.add(dup_key)
            room = Room(
                room_number=r_num,
                block=blk,
                floor=flr_str,
                total_benches=b_count,
                seats_per_bench=s_count,
                capacity=b_count * s_count,
                status=status_raw,
            )
            pending_rooms.append(room)
            pending_room_specs.append((b_count, s_count))
            imported += 1
        except Exception:
            errors.append(f"Row {row_num}: Invalid room row data.")
            skipped += 1

    return imported, skipped, errors, pending_rooms, pending_room_specs


@router.post("/import/validate", response_model=ImportPreflightResponse)
def validate_room_import_file(
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["ROOT"])),
):
    """
    Pre-validate an examination hall bulk import file (CSV, Excel .xlsx, or JSON) without modifying the database.
    Restricted to ROOT administrators.
    """
    df = parse_tabular_upload(
        file,
        wrapper_keys=_ROOM_WRAPPER_KEYS,
        entity_label="room objects",
    )
    if not df.empty or len(df.columns) > 0:
        df = coalesce_renamed_columns(df, ROOM_COL_MAPPING)

    missing_required = (
        find_missing_columns(df, _ROOM_REQUIRED_COLUMNS)
        if (not df.empty or len(df.columns) > 0)
        else []
    )
    row_errors: List[str] = []
    if not df.empty and not missing_required:
        _, _, row_errors, _, _ = _prepare_room_import(df, file.filename or "", db)

    return build_preflight_response(
        df=df,
        required_cols=_ROOM_REQUIRED_COLUMNS,
        recommended_cols=_ROOM_RECOMMENDED_COLUMNS,
        col_mapping=ROOM_COL_MAPPING,
        row_errors=row_errors,
    )


@router.post("/import")
def import_rooms_from_file(
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["ROOT"]))
):
    """
    Bulk import examination halls from JSON, Excel (.xlsx), or CSV (.csv).
    Automatically creates rooms, 4xN benches, and seat slots.
    """
    df = parse_tabular_upload(
        file,
        wrapper_keys=_ROOM_WRAPPER_KEYS,
        entity_label="room objects",
    )

    if not df.empty or len(df.columns) > 0:
        df = coalesce_renamed_columns(df, ROOM_COL_MAPPING)

    validate_required_columns(
        df,
        required_cols=_ROOM_REQUIRED_COLUMNS,
        col_mapping=ROOM_COL_MAPPING,
        entity_label="rooms",
    )

    if df.empty:
        return {
            "total_records": 0,
            "imported_count": 0,
            "skipped_count": 0,
            "errors": [],
            "total_errors": 0,
        }

    total_records = len(df)
    imported, skipped, errors, pending_rooms, pending_room_specs = _prepare_room_import(
        df, file.filename or "", db
    )

    # H4: Bulk insert rooms, then benches, then seats
    if pending_rooms:
        db.add_all(pending_rooms)
        db.flush()

        benches_to_add = []
        bench_seat_counts = []
        for room_obj, (b_count, s_count) in zip(pending_rooms, pending_room_specs):
            for b_num in range(1, b_count + 1):
                benches_to_add.append(
                    Bench(
                        room_id=room_obj.id,
                        bench_number=b_num,
                        row_index=((b_num - 1) // 4) + 1,
                        col_index=((b_num - 1) % 4) + 1
                    )
                )
                bench_seat_counts.append(s_count)

        db.add_all(benches_to_add)
        db.flush()

        seats_to_add = []
        for bench_obj, s_count in zip(benches_to_add, bench_seat_counts):
            for s_num in range(1, s_count + 1):
                seats_to_add.append(
                    Seat(bench_id=bench_obj.id, seat_number=s_num, seat_label=f"Seat {s_num:02d}")
                )
        db.add_all(seats_to_add)

    db.commit()
    return {
        "total_records": total_records,
        "imported_count": imported,
        "skipped_count": skipped,
        "errors": errors[:50],
        "total_errors": len(errors),
    }


