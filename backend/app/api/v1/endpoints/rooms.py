from typing import List, Dict, Any
import io
import json
import pandas as pd
from fastapi import APIRouter, Depends, HTTPException, UploadFile, File, status
from sqlalchemy.orm import Session
from sqlalchemy import select
from app.db.session import get_db
from app.api.deps import require_role
from app.models.user import User
from app.models.infrastructure import Room, Bench, Seat
from app.models.academic import Invigilator
from app.models.seating import InvigilatorAllocation
from app.schemas.room import RoomCreate, RoomUpdate, RoomResponse, RoomLayoutResponse, BenchInfo, SeatInfo

router = APIRouter()

@router.get("/", response_model=List[RoomResponse])
def list_rooms(
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["ROOT", "INVIGILATOR"]))
):
    """
    List all examination halls.
    """
    rooms = db.execute(select(Room).order_by(Room.block, Room.room_number)).scalars().all()
    
    from sqlalchemy import func
    bench_data = db.execute(
        select(Bench.room_id, func.count(Bench.id)).group_by(Bench.room_id)
    ).all()
    bench_map = {row[0]: row[1] for row in bench_data}

    results = []
    for r in rooms:
        results.append(
            RoomResponse(
                id=r.id,
                room_number=r.room_number,
                block=r.block,
                floor=r.floor,
                total_benches=r.total_benches,
                seats_per_bench=r.seats_per_bench,
                capacity=r.capacity,
                status=r.status,
                benches_count=bench_map.get(r.id, 0)
            )
        )
    return results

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

    benches = db.execute(
        select(Bench).where(Bench.room_id == room.id).order_by(Bench.bench_number)
    ).scalars().all()
    bench_ids = [b.id for b in benches]

    # Pre-fetch all seats for these benches
    all_seats = []
    if bench_ids:
        all_seats = db.execute(
            select(Seat).where(Seat.bench_id.in_(bench_ids)).order_by(Seat.bench_id, Seat.seat_number)
        ).scalars().all()
        
    from collections import defaultdict
    seat_map = defaultdict(list)
    for seat in all_seats:
        seat_map[seat.bench_id].append(seat)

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
        select(Room).where(Room.room_number == room_num, Room.block == block_val)
    ).scalar_one_or_none()
    if existing:
        raise HTTPException(status_code=400, detail=f"Room '{room_num}' already exists in {block_val}.")

    total_benches = payload.total_benches or 32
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

@router.post("/import")
def import_rooms_from_file(
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["ROOT"]))
):
    """
    Bulk import examination halls from JSON, Excel (.xlsx, .xls), or CSV (.csv).
    Automatically creates rooms, 4xN benches, and seat slots.
    """
    filename = file.filename.lower() if file.filename else ""
    is_csv = filename.endswith(".csv")
    is_excel = filename.endswith(".xlsx") or filename.endswith(".xls")
    is_json = filename.endswith(".json")

    if not (is_csv or is_excel or is_json):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid file format. Supported file types: JSON (.json), Excel (.xlsx, .xls), and CSV (.csv)."
        )

    max_bytes = 5 * 1024 * 1024
    contents = file.file.read(max_bytes + 1)
    if len(contents) > max_bytes:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail="File exceeds maximum allowed size of 5MB."
        )
    try:
        if is_json:
            parsed = json.loads(contents.decode("utf-8-sig"))
            if isinstance(parsed, dict):
                for key in ["rooms", "halls", "records", "data", "items"]:
                    if key in parsed and isinstance(parsed[key], list):
                        parsed = parsed[key]
                        break
                else:
                    for val in parsed.values():
                        if isinstance(val, list):
                            parsed = val
                            break
            if not isinstance(parsed, list):
                raise ValueError("JSON file must contain an array of room objects.")
            df = pd.DataFrame(parsed)
        elif is_excel:
            df = pd.read_excel(io.BytesIO(contents))
        else:
            df = pd.read_csv(io.BytesIO(contents))
    except Exception as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Failed to parse file: {str(e)}"
        )

    col_mapping = {
        "room": "room_number",
        "room_no": "room_number",
        "room_number": "room_number",
        "hall": "room_number",
        "hall_no": "room_number",
        "block": "block",
        "building": "block",
        "floor": "floor",
        "benches": "total_benches",
        "bench_count": "total_benches",
        "total_benches": "total_benches",
        "seats_per_bench": "seats_per_bench",
        "seats": "seats_per_bench",
    }
    cleaned_cols = {}
    for col in df.columns:
        norm = str(col).strip().lower().replace(" ", "_").replace("-", "_")
        cleaned_cols[col] = col_mapping.get(norm, norm)
    df = df.rename(columns=cleaned_cols)

    total_records = len(df)
    imported = 0
    skipped = 0
    errors = []

    existing_rooms = set(
        db.execute(select(Room.room_number, Room.block)).all()
    )
    seen_rooms = set()
    pending_rooms = []
    pending_room_specs = []

    for idx, row in df.iterrows():
        try:
            r_num = str(row.get("room_number", "")).strip()
            if not r_num or r_num.lower() == "nan":
                skipped += 1
                continue

            blk = str(row.get("block", "Block A")).strip()
            if not blk or blk.lower() == "nan":
                blk = "Block A"

            flr = row.get("floor", "1st Floor")
            flr_str = str(flr).strip() if pd.notna(flr) else "1st Floor"
            if flr_str.isdigit():
                n = int(flr_str)
                sfx = "th" if 11 <= (n % 100) <= 13 else {1: "st", 2: "nd", 3: "rd"}.get(n % 10, "th")
                flr_str = f"{n}{sfx} Floor"

            b_count = int(float(row.get("total_benches", 32))) if pd.notna(row.get("total_benches")) else 32
            s_count = int(float(row.get("seats_per_bench", 2))) if pd.notna(row.get("seats_per_bench")) else 2
            if b_count <= 0 or b_count > 100:
                skipped += 1
                errors.append(f"Row {idx+2}: Room {r_num} total_benches ({b_count}) must be between 1 and 100 — skipped.")
                continue

            # Check duplicate against DB and current batch
            if (r_num, blk) in existing_rooms or (r_num, blk) in seen_rooms:
                skipped += 1
                errors.append(f"Row {idx+2}: Room {r_num} already exists in {blk} — skipped.")
                continue

            seen_rooms.add((r_num, blk))
            room = Room(
                room_number=r_num,
                block=blk,
                floor=flr_str,
                total_benches=b_count,
                seats_per_bench=s_count,
                capacity=b_count * s_count,
                status="AVAILABLE"
            )
            pending_rooms.append(room)
            pending_room_specs.append((b_count, s_count))
            imported += 1
        except Exception as e:
            errors.append(f"Row {idx+2}: {str(e)}")
            skipped += 1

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
        "errors": errors[:20]
    }


