"""
Database utility script to reset past room data and import the 22 unique physical GKCE examination halls.
Categorized across 2 campus physical divisions:
- 1st B.Tech: 7 rooms (001-007, Ground Floor)
- Main Block (2nd B.Tech - MBA): 15 rooms (101-110 on 1st Floor, 211-213 on 2nd Floor, AV-1 & AV-2 on Ground Floor)
Total = 22 physical examination halls, 528 benches, 1,056 seats.
"""
import sys
import os
import argparse

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from sqlalchemy import create_engine, delete, text
from sqlalchemy.orm import sessionmaker
from app.core.config import settings
from app.models.infrastructure import Room, Bench, Seat
from app.models.seating import StudentAllocation, InvigilatorAllocation, AttendanceRecord

NEW_ROOM_DATA = {
    "1st B.Tech": [
        "001", "002", "003", "004", "005", "006", "007"
    ],
    "Main Block (2nd B.Tech - MBA)": [
        "101", "102", "103", "104", "105", "106", "107", "108", "109", "110",
        "211", "212", "213", "AV-1", "AV-2"
    ]
}

DEFAULT_NEON_URL = "postgresql://neondb_owner:npg_IEKRF96VrMCs@ep-dawn-cloud-ay1pgwb4.c-5.us-east-2.aws.neon.tech/neondb?sslmode=require"

def determine_floor(room_number: str) -> str:
    r = room_number.strip().upper()
    if r.startswith("0") or r.startswith("AV"):
        return "Ground Floor"
    elif r.startswith("1"):
        return "1st Floor"
    elif r.startswith("2"):
        return "2nd Floor"
    return "Ground Floor"

def reset_and_import_rooms_for_engine(engine, label: str = "Database"):
    Session = sessionmaker(bind=engine)
    db = Session()
    try:
        print("=" * 70)
        print(f"[{label}] STEP 1: Purging old room data and dependent allocations...")
        del_att = db.execute(delete(AttendanceRecord)).rowcount
        del_st = db.execute(delete(StudentAllocation)).rowcount
        del_inv = db.execute(delete(InvigilatorAllocation)).rowcount
        del_seats = db.execute(delete(Seat)).rowcount
        del_benches = db.execute(delete(Bench)).rowcount
        del_rooms = db.execute(delete(Room)).rowcount
        db.commit()
        print(f"  - Deleted {del_att} attendance records")
        print(f"  - Deleted {del_st} student allocations")
        print(f"  - Deleted {del_inv} invigilator allocations")
        print(f"  - Deleted {del_seats} seats")
        print(f"  - Deleted {del_benches} benches")
        print(f"  - Deleted {del_rooms} rooms")

        print(f"\n[{label}] STEP 2: Updating unique index on (block, room_number)...")
        with engine.connect() as conn:
            is_pg = engine.dialect.name == "postgresql"
            drop_stmt = "DROP INDEX IF EXISTS ix_rooms_room_number CASCADE;" if is_pg else "DROP INDEX IF EXISTS ix_rooms_room_number;"
            conn.execute(text(drop_stmt))
            conn.execute(text("CREATE INDEX IF NOT EXISTS ix_rooms_room_number ON rooms (room_number);"))
            conn.execute(text("CREATE UNIQUE INDEX IF NOT EXISTS uq_block_room ON rooms (block, room_number);"))
            conn.commit()
        print("  - Successfully ensured index uq_block_room on (block, room_number)")

        print(f"\n[{label}] STEP 3: Inserting 22 unique examination halls...")
        total_rooms_created = 0
        total_benches_created = 0
        total_seats_created = 0

        for block_name, room_list in NEW_ROOM_DATA.items():
            print(f"  - Creating {len(room_list)} rooms in '{block_name}'...")
            for r_num in room_list:
                floor = determine_floor(r_num)
                room = Room(
                    room_number=r_num,
                    block=block_name,
                    floor=floor,
                    total_benches=24,
                    seats_per_bench=2,
                    capacity=48,
                    status="AVAILABLE"
                )
                db.add(room)
                db.flush()
                total_rooms_created += 1

                # Generate 24 benches
                bench_objs = []
                for b_num in range(1, 25):
                    col_idx = ((b_num - 1) % 4) + 1
                    row_idx = ((b_num - 1) // 4) + 1
                    bench = Bench(
                        room_id=room.id,
                        bench_number=b_num,
                        row_index=row_idx,
                        col_index=col_idx
                    )
                    bench_objs.append(bench)
                db.add_all(bench_objs)
                db.flush()
                total_benches_created += len(bench_objs)

                # Generate 2 seats per bench
                seat_objs = []
                for bench in bench_objs:
                    seat_objs.append(Seat(bench_id=bench.id, seat_number=1, seat_label="Seat 01"))
                    seat_objs.append(Seat(bench_id=bench.id, seat_number=2, seat_label="Seat 02"))
                db.add_all(seat_objs)
                db.flush()
                total_seats_created += len(seat_objs)

        db.commit()
        print("=" * 70)
        print(f"[{label}] IMPORT COMPLETED SUCCESSFULLY!")
        print(f"Total Unique Examination Halls: {total_rooms_created}")
        print(f"Total Benches:                 {total_benches_created}")
        print(f"Total Student Seats:           {total_seats_created}")
        print(f"Total Capacity:                {total_seats_created} candidates")
        print("=" * 70)

    except Exception as e:
        db.rollback()
        print(f"ERROR: Failed to reset and import rooms in {label}: {e}")
        raise e
    finally:
        db.close()

def main():
    parser = argparse.ArgumentParser(description="Import GKCE Examination Rooms into Database")
    parser.add_argument("--neon", action="store_true", help="Import into Neon PostgreSQL database")
    parser.add_argument("--all", action="store_true", help="Import into both SQLite and Neon PostgreSQL")
    parser.add_argument("--neon-url", type=str, default=DEFAULT_NEON_URL, help="Custom Neon connection URL")
    args = parser.parse_args()

    sqlite_url = settings.DATABASE_URL if settings.DATABASE_URL.startswith("sqlite") else "sqlite:///./gkce_exam_cell.db"
    
    if args.all:
        print("\n>>> TARGET 1: Local SQLite Database")
        sqlite_engine = create_engine(sqlite_url, connect_args={"check_same_thread": False})
        reset_and_import_rooms_for_engine(sqlite_engine, "SQLite")
        
        print("\n>>> TARGET 2: Remote Neon PostgreSQL Database")
        neon_engine = create_engine(args.neon_url)
        reset_and_import_rooms_for_engine(neon_engine, "Neon PostgreSQL")
    elif args.neon:
        print("\n>>> TARGET: Remote Neon PostgreSQL Database")
        neon_engine = create_engine(args.neon_url)
        reset_and_import_rooms_for_engine(neon_engine, "Neon PostgreSQL")
    else:
        from app.db.session import engine as current_engine
        label = "Neon PostgreSQL" if "neon.tech" in str(settings.DATABASE_URL) else "SQLite"
        reset_and_import_rooms_for_engine(current_engine, label)

if __name__ == "__main__":
    main()
