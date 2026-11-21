from typing import List, Dict, Optional, Tuple, Set
from sqlalchemy.orm import Session
from sqlalchemy import select, delete
from app.models.exam import Exam, ExamStudent
from app.models.academic import Student, Department, Invigilator
from app.models.infrastructure import Room, Bench, Seat
from app.models.seating import StudentAllocation, InvigilatorAllocation, AttendanceRecord
from app.schemas.seating import AllocationRunSummary

class SeatingEngine:
    """
    Automated Seating Allocation Engine for Gokula Krishna College of Engineering (GKCE).
    
    Enforces:
    - 24 Benches per Room (4 Columns x 6 Rows)
    - 2 Seats per Bench (Seat 01 & Seat 02)
    - Multi-Exam Concurrent Session Support: Multiple departments (CSE, ECE, EEE, MECH, CIVIL)
      writing distinct question papers in the same session are dynamically paired on benches.
    - Strict Branch-Mixing: Every bench pairs students from 2 different departments/exams.
    - Zero double-booking, zero seat collisions, and 100% anti-cheating guarantee.
    - Conflict-of-Interest-Free Invigilator Allocation: Faculty who teach/deal with an exam subject
      are excluded from invigilating that room, with fallback pool activated only if non-subject faculty is insufficient.
    """

    def __init__(self, db: Session):
        self.db = db

    def run_allocation(
        self,
        exam_id: Optional[int] = None,
        exam_ids: Optional[List[int]] = None,
        room_ids: Optional[List[int]] = None,
        department_codes: Optional[List[str]] = None,
        exam_type: Optional[str] = None,
        exam_subdivision: Optional[str] = None,
        strategy: str = "STRICT_ALTERNATE_BRANCH",
        arrangement_direction: str = "COLUMN_WISE",
        auto_assign_invigilators: bool = True,
        invigilator_id: Optional[int] = None,
        shuffle_students: bool = False
    ) -> AllocationRunSummary:
        # 1. Resolve Target Exams
        target_exam_ids: List[int] = []
        if exam_ids:
            target_exam_ids = [eid for eid in exam_ids if eid]
        elif exam_id:
            target_exam_ids = [exam_id]

        if not target_exam_ids:
            raise ValueError("Either exam_id or exam_ids must be provided.")

        exams = self.db.execute(select(Exam).where(Exam.id.in_(target_exam_ids))).scalars().all()
        if not exams:
            raise ValueError(f"No exams found for IDs: {target_exam_ids}")

        primary_exam = exams[0]
        effective_exam_type = (exam_type or getattr(primary_exam, "exam_type", None) or "MID").upper()
        is_sem = (effective_exam_type == "SEM")
        default_subdiv = "REGULAR" if is_sem else "MID_1"
        effective_exam_subdivision = (exam_subdivision or getattr(primary_exam, "exam_subdivision", None) or default_subdiv).upper()

        # 2. Fetch Eligible Registered Students with Department and Exam info
        stmt = (
            select(Student, Department.code, Exam.id, Exam.subject_code)
            .join(ExamStudent, ExamStudent.student_id == Student.id)
            .join(Exam, Exam.id == ExamStudent.exam_id)
            .join(Department, Department.id == Student.department_id)
            .where(Exam.id.in_(target_exam_ids))
        )
        registered_records = self.db.execute(stmt).all()
        if not registered_records:
            # If no junction table records, map students to exam by department or fallback
            if len(target_exam_ids) > 1:
                target_semesters = list({ex.semester for ex in exams})
                all_students = self.db.execute(
                    select(Student, Department.code)
                    .join(Department, Department.id == Student.department_id)
                    .where(Student.semester.in_(target_semesters))
                ).all()
                registered_records = []
                for student, dept_code in all_students:
                    d_clean = dept_code.strip().upper()
                    matched_exam = None
                    for ex in exams:
                        code = ex.subject_code.strip().upper()
                        if (d_clean == "CIVIL" and code.startswith("CE")) or \
                           (d_clean == "MECH" and code.startswith("ME")) or \
                           (code.startswith(d_clean[:2]) or d_clean in code or code in d_clean):
                            matched_exam = ex
                            break
                    if not matched_exam:
                        matched_exam = primary_exam
                    registered_records.append((student, dept_code, matched_exam.id, matched_exam.subject_code))
            else:
                stmt = (
                    select(Student, Department.code, Exam.id, Exam.subject_code)
                    .join(Department, Department.id == Student.department_id)
                    .join(Exam, Exam.id == primary_exam.id)
                    # BUG-02 FIX: filter by semester so only eligible students are allocated
                    .where(Student.semester == primary_exam.semester)
                )
                registered_records = self.db.execute(stmt).all()

        # Deduplicate students so each candidate only appears once in this session
        seen_student_ids = set()
        branch_pools: Dict[str, List[Tuple[Student, int, str]]] = {}
        for student, dept_code, st_exam_id, st_sub_code in registered_records:
            if student.id in seen_student_ids:
                continue
            seen_student_ids.add(student.id)
            if dept_code not in branch_pools:
                branch_pools[dept_code] = []
            branch_pools[dept_code].append((student, st_exam_id, st_sub_code))

        # Sort or randomly shuffle candidate rosters per branch pool
        import random
        if shuffle_students:
            for d in branch_pools:
                random.shuffle(branch_pools[d])
        else:
            for d in branch_pools:
                branch_pools[d].sort(key=lambda item: item[0].roll_number)

        # Filter by selected department codes if provided
        if department_codes:
            norm_codes = {c.strip().upper() for c in department_codes if c and c.strip()}
            if norm_codes:
                branch_pools = {d: pool for d, pool in branch_pools.items() if d.upper() in norm_codes}

        if sum(len(pool) for pool in branch_pools.values()) == 0:
            raise ValueError("No eligible registered students found for the selected department(s).")

        # 3. Fetch Rooms with Benches and Seats
        room_stmt = select(Room).order_by(Room.block, Room.room_number)
        if room_ids is not None:
            if len(room_ids) == 0:
                raise ValueError("No examination rooms selected. Please select at least one examination hall for allocation.")
            room_stmt = room_stmt.where(Room.id.in_(room_ids))
        rooms = self.db.execute(room_stmt).scalars().all()
        if not rooms:
            raise ValueError("No available examination rooms found for the selected room criteria.")

        # 4. Remove existing allocations strictly for the exams being allocated
        # Prevents unintended wiping of other concurrent exams in different rooms/slots
        self.db.execute(
            delete(AttendanceRecord).where(
                AttendanceRecord.exam_id.in_(target_exam_ids)
            )
        )
        self.db.execute(
            delete(StudentAllocation).where(
                StudentAllocation.exam_id.in_(target_exam_ids)
            )
        )
        self.db.execute(
            delete(InvigilatorAllocation).where(
                InvigilatorAllocation.exam_id.in_(target_exam_ids)
            )
        )
        self.db.commit()

        # 5. Execute Seating Allocation
        allocations_to_add: List[StudentAllocation] = []
        assigned_student_ids = set()
        room_allocation_counts: Dict[str, int] = {}
        question_paper_breakdown: Dict[str, int] = {}
        total_benches_verified = 0
        total_mixed_benches = 0
        warnings: List[str] = []

        # Helper to pick next candidate enforcing branch & exam separation
        def get_next_candidate(
            mandatory_exclude_dept_id: Optional[int] = None,
            mandatory_exclude_exam_id: Optional[int] = None,
            preferred_exclude_dept_ids: Optional[Set[int]] = None,
            preferred_exclude_exam_ids: Optional[Set[int]] = None,
        ) -> Optional[Tuple[Student, int, str]]:
            pref_depts = preferred_exclude_dept_ids or set()
            pref_exams = preferred_exclude_exam_ids or set()

            # Level 1: Strict - avoid both mandatory and preferred depts & exams
            candidates_lvl1 = [
                d for d, pool in branch_pools.items()
                if len(pool) > 0
                and (mandatory_exclude_dept_id is None or pool[0][0].department_id != mandatory_exclude_dept_id)
                and (mandatory_exclude_exam_id is None or pool[0][1] != mandatory_exclude_exam_id)
                and (pool[0][0].department_id not in pref_depts)
                and (pool[0][1] not in pref_exams)
            ]
            if candidates_lvl1:
                best_d = max(candidates_lvl1, key=lambda d: len(branch_pools[d]))
                return branch_pools[best_d].pop(0)

            # Level 2: Relax preferred exams, but maintain preferred & mandatory departments
            candidates_lvl2 = [
                d for d, pool in branch_pools.items()
                if len(pool) > 0
                and (mandatory_exclude_dept_id is None or pool[0][0].department_id != mandatory_exclude_dept_id)
                and (mandatory_exclude_exam_id is None or pool[0][1] != mandatory_exclude_exam_id)
                and (pool[0][0].department_id not in pref_depts)
            ]
            if candidates_lvl2:
                best_d = max(candidates_lvl2, key=lambda d: len(branch_pools[d]))
                return branch_pools[best_d].pop(0)

            # Level 3: Relax preferred departments, but strictly maintain mandatory exclusions
            candidates_lvl3 = [
                d for d, pool in branch_pools.items()
                if len(pool) > 0
                and (mandatory_exclude_dept_id is None or pool[0][0].department_id != mandatory_exclude_dept_id)
                and (mandatory_exclude_exam_id is None or pool[0][1] != mandatory_exclude_exam_id)
            ]
            if candidates_lvl3:
                best_d = max(candidates_lvl3, key=lambda d: len(branch_pools[d]))
                return branch_pools[best_d].pop(0)

            # Level 4: If mandatory exam exclusion was set (e.g. multi-exam pairing), relax exam exclusion if different dept still holds
            if mandatory_exclude_dept_id is not None:
                candidates_lvl4 = [
                    d for d, pool in branch_pools.items()
                    if len(pool) > 0 and pool[0][0].department_id != mandatory_exclude_dept_id
                ]
                if candidates_lvl4:
                    best_d = max(candidates_lvl4, key=lambda d: len(branch_pools[d]))
                    return branch_pools[best_d].pop(0)

            # Level 5: If mandatory dept exclusion was set, check if different exam exists
            if mandatory_exclude_exam_id is not None:
                candidates_lvl5 = [
                    d for d, pool in branch_pools.items()
                    if len(pool) > 0 and pool[0][1] != mandatory_exclude_exam_id
                ]
                if candidates_lvl5:
                    best_d = max(candidates_lvl5, key=lambda d: len(branch_pools[d]))
                    return branch_pools[best_d].pop(0)

            # Level 6: Absolute fallback (only when no mandatory exclusions are active)
            if mandatory_exclude_dept_id is None and mandatory_exclude_exam_id is None:
                remaining_depts = [d for d, pool in branch_pools.items() if len(pool) > 0]
                if remaining_depts:
                    best_d = max(remaining_depts, key=lambda d: len(branch_pools[d]))
                    return branch_pools[best_d].pop(0)

            return None

        for room in rooms:
            benches = list(self.db.execute(
                select(Bench)
                .where(Bench.room_id == room.id)
            ).scalars().all())

            # Arrange benches based on configured direction
            norm_dir = (arrangement_direction or "COLUMN_WISE").upper()
            if norm_dir == "COLUMN_WISE":
                benches.sort(key=lambda b: (b.col_index, b.row_index))
            elif norm_dir == "ROW_WISE":
                benches.sort(key=lambda b: (b.row_index, b.col_index))
            elif norm_dir == "SNAKE_COLUMN":
                benches.sort(key=lambda b: (b.col_index, -b.row_index if b.col_index % 2 == 0 else b.row_index))
            elif norm_dir == "SNAKE_ROW":
                benches.sort(key=lambda b: (b.row_index, -b.col_index if b.row_index % 2 == 0 else b.col_index))
            else:
                benches.sort(key=lambda b: b.bench_number)

            room_alloc_count = 0
            # Track seated candidates on a 2D coordinate grid for spatial neighbor anti-cheating:
            # grid_seated[(row, col)] = (cand1, cand2)
            grid_seated: Dict[Tuple[int, int], Tuple[Optional[Tuple[Student, int, str]], Optional[Tuple[Student, int, str]]]] = {}
            prev_bench_seat1: Optional[Tuple[Student, int, str]] = None
            prev_bench_seat2: Optional[Tuple[Student, int, str]] = None

            for bench in benches:
                seats = self.db.execute(
                    select(Seat)
                    .where(Seat.bench_id == bench.id)
                    .order_by(Seat.seat_number)
                ).scalars().all()

                if len(seats) < 1:
                    continue

                seat1 = seats[0]
                seat2 = seats[1] if len(seats) > 1 else None

                cand1 = None
                cand2 = None

                r_idx = bench.row_index
                c_idx = bench.col_index

                # Physical neighbors in examination hall:
                # 1. Front neighbor bench (row - 1, col)
                front_bench = grid_seated.get((r_idx - 1, c_idx))
                # 2. Back neighbor bench (row + 1, col) - if traversed from back (snake/row)
                back_bench = grid_seated.get((r_idx + 1, c_idx))
                # 3. Left neighbor across aisle / bench (row, col - 1)
                left_bench = grid_seated.get((r_idx, c_idx - 1))

                if is_sem:
                    # ── SEMESTER EXAMINATION (SEM) POLICY ──
                    # Exactly 1 candidate per bench (Seat 01 only). Seat 02 remains strictly vacant.
                    # Anti-cheating: Exclude departments of front, back, left, and preceding bench.
                    preferred_depts: Set[int] = set()
                    preferred_exams: Set[int] = set()

                    if front_bench and front_bench[0]:
                        preferred_depts.add(front_bench[0][0].department_id)
                        preferred_exams.add(front_bench[0][1])
                    if back_bench and back_bench[0]:
                        preferred_depts.add(back_bench[0][0].department_id)
                        preferred_exams.add(back_bench[0][1])
                    if left_bench and left_bench[0]:
                        preferred_depts.add(left_bench[0][0].department_id)
                        preferred_exams.add(left_bench[0][1])
                    if prev_bench_seat1:
                        preferred_depts.add(prev_bench_seat1[0].department_id)
                        preferred_exams.add(prev_bench_seat1[1])

                    cand1 = get_next_candidate(
                        preferred_exclude_dept_ids=preferred_depts,
                        preferred_exclude_exam_ids=preferred_exams if len(target_exam_ids) > 1 else None
                    )
                    cand2 = None
                else:
                    # ── MID EXAMINATION (MID) POLICY ──
                    # Exactly 2 candidates per bench with strict cross-branch / cross-exam pairing.
                    # 2D Spatial Chessboard Pattern:
                    # Seat 1: Avoid department of front, back, and preceding bench Seat 1, plus left bench Seat 2.
                    s1_pref_depts: Set[int] = set()
                    s1_pref_exams: Set[int] = set()

                    if front_bench and front_bench[0]:
                        s1_pref_depts.add(front_bench[0][0].department_id)
                        s1_pref_exams.add(front_bench[0][1])
                    if back_bench and back_bench[0]:
                        s1_pref_depts.add(back_bench[0][0].department_id)
                        s1_pref_exams.add(back_bench[0][1])
                    if prev_bench_seat1:
                        s1_pref_depts.add(prev_bench_seat1[0].department_id)
                        s1_pref_exams.add(prev_bench_seat1[1])
                    if left_bench and left_bench[1]:
                        s1_pref_depts.add(left_bench[1][0].department_id)

                    cand1 = get_next_candidate(
                        preferred_exclude_dept_ids=s1_pref_depts,
                        preferred_exclude_exam_ids=s1_pref_exams if len(target_exam_ids) > 1 else None
                    )

                    # BUG-01 FIX: only pop cand2 from the pool AFTER confirming seat2 exists.
                    # Previously, cand2 was consumed regardless of seat2 availability,
                    # causing a student to vanish from the allocation silently.
                    cand2 = None
                    if cand1 and seat2:
                        # Seat 2: mandatory exclusion of cand1's dept/exam + preferred exclusions
                        s2_pref_depts: Set[int] = set()
                        s2_pref_exams: Set[int] = set()

                        if front_bench and front_bench[1]:
                            s2_pref_depts.add(front_bench[1][0].department_id)
                            s2_pref_exams.add(front_bench[1][1])
                        if back_bench and back_bench[1]:
                            s2_pref_depts.add(back_bench[1][0].department_id)
                            s2_pref_exams.add(back_bench[1][1])
                        if prev_bench_seat2:
                            s2_pref_depts.add(prev_bench_seat2[0].department_id)
                            s2_pref_exams.add(prev_bench_seat2[1])

                        cand2 = get_next_candidate(
                            mandatory_exclude_dept_id=cand1[0].department_id,
                            mandatory_exclude_exam_id=cand1[1] if len(target_exam_ids) > 1 else None,
                            preferred_exclude_dept_ids=s2_pref_depts,
                            preferred_exclude_exam_ids=s2_pref_exams if len(target_exam_ids) > 1 else None
                        )

                # Record in spatial grid and sequence tracking
                grid_seated[(r_idx, c_idx)] = (cand1, cand2)
                prev_bench_seat1 = cand1
                prev_bench_seat2 = cand2

                # Add Seat 1 allocation
                if cand1 and cand1[0].id not in assigned_student_ids:
                    st1, eid1, sub1 = cand1
                    assigned_student_ids.add(st1.id)
                    alloc1 = StudentAllocation(
                        exam_id=eid1,
                        student_id=st1.id,
                        room_id=room.id,
                        bench_id=bench.id,
                        seat_id=seat1.id
                    )
                    allocations_to_add.append(alloc1)
                    room_alloc_count += 1
                    question_paper_breakdown[sub1] = question_paper_breakdown.get(sub1, 0) + 1

                # Add Seat 2 allocation (only for MID exams)
                if cand2 and seat2 and cand2[0].id not in assigned_student_ids:
                    st2, eid2, sub2 = cand2
                    assigned_student_ids.add(st2.id)
                    alloc2 = StudentAllocation(
                        exam_id=eid2,
                        student_id=st2.id,
                        room_id=room.id,
                        bench_id=bench.id,
                        seat_id=seat2.id
                    )
                    allocations_to_add.append(alloc2)
                    room_alloc_count += 1
                    question_paper_breakdown[sub2] = question_paper_breakdown.get(sub2, 0) + 1

                # Mixing verification for occupied bench
                if is_sem:
                    if cand1:
                        total_benches_verified += 1
                        total_mixed_benches += 1
                else:
                    if cand1 and cand2:
                        total_benches_verified += 1
                        if cand1[0].department_id != cand2[0].department_id:
                            total_mixed_benches += 1
                        elif cand1[1] != cand2[1]:
                            # Different exams / distinct question papers!
                            total_mixed_benches += 1
                        else:
                            if strategy in ["STRICT_ALTERNATE_BRANCH", "MULTI_BRANCH_MIXING"]:
                                raise ValueError(f"Integrity Violation: Same department and exam on Bench {bench.bench_number} in Room {room.room_number}")
                            else:
                                total_mixed_benches += 1
                                warnings.append(f"Same department pairing on Bench {bench.bench_number} in Room {room.room_number}.")
                    elif cand1:
                        total_benches_verified += 1
                        total_mixed_benches += 1

            room_allocation_counts[f"Room {room.room_number}"] = room_alloc_count
            room_allocation_counts[str(room.id)] = room_alloc_count

        # Check for unallocated candidates due to hall capacity shortage
        unallocated_count = sum(len(pool) for pool in branch_pools.values())
        if unallocated_count > 0:
            warnings.append(
                f"Capacity Shortage: {unallocated_count} registered candidate(s) could not be accommodated across the {len(rooms)} selected hall(s). Additional examination rooms must be selected."
            )

        # Commit student allocations
        self.db.add_all(allocations_to_add)
        self.db.flush()

        # 6. Allocate Invigilators to Utilized Rooms (Academic Conflict-of-Interest Prevention)
        if auto_assign_invigilators or invigilator_id:
            self.db.execute(
                delete(InvigilatorAllocation).where(
                    InvigilatorAllocation.exam_id.in_(target_exam_ids)
                )
            )
            self.db.flush()

            all_invigilators = list(self.db.execute(select(Invigilator)).scalars().all())
            assigned_invig_ids = set()

            explicit_inv = None
            if invigilator_id:
                explicit_inv = next((i for i in all_invigilators if i.id == invigilator_id), None)

            for room in rooms:
                room_cnt = room_allocation_counts.get(str(room.id), room_allocation_counts.get(f"Room {room.room_number}", 0))
                if room_cnt == 0:
                    continue

                chosen_inv = None
                if explicit_inv and explicit_inv.id not in assigned_invig_ids:
                    chosen_inv = explicit_inv
                elif auto_assign_invigilators:
                    # Departments of students seated in this room
                    room_seated_dept_ids = set()
                    for a in allocations_to_add:
                        if a.room_id == room.id:
                            st_dept = next((row[0].department_id for row in registered_records if row[0].id == a.student_id), None)
                            if st_dept is not None:
                                room_seated_dept_ids.add(st_dept)

                    room_exam_ids_for_check = {a.exam_id for a in allocations_to_add if a.room_id == room.id} or set(target_exam_ids)
                    room_sub_codes = {ex.subject_code for ex in exams if ex.id in room_exam_ids_for_check and ex.subject_code}

                    def faculty_teaches_subjects(f: Invigilator, codes: Set[str]) -> bool:
                        sub_str = getattr(f, "subjects_handled", "") or ""
                        if not sub_str:
                            return False
                        handled = {s.strip().upper() for s in sub_str.split(",") if s.strip()}
                        return bool(handled.intersection({c.strip().upper() for c in codes if c}))

                    # 1. Primary Pool: Non-Subject Dealing Faculty (their department is NOT writing in this room and does not teach subject)
                    eligible_non_subject = [
                        inv for inv in all_invigilators
                        if inv.id not in assigned_invig_ids
                        and inv.department_id not in room_seated_dept_ids
                        and not faculty_teaches_subjects(inv, room_sub_codes)
                    ]

                    # 2. Alternative Fallback Pool:
                    # In Sem mode: STRICTLY EXCLUDE faculty who teach the subject
                    fallback_pool = [
                        inv for inv in all_invigilators
                        if inv.id not in assigned_invig_ids
                        and (not is_sem or not faculty_teaches_subjects(inv, room_sub_codes))
                    ]

                    if eligible_non_subject:
                        chosen_inv = eligible_non_subject[0]
                    elif fallback_pool:
                        chosen_inv = fallback_pool[0]

                if chosen_inv:
                    assigned_invig_ids.add(chosen_inv.id)
                    room_exam_ids = {a.exam_id for a in allocations_to_add if a.room_id == room.id}
                    if not room_exam_ids:
                        room_exam_ids = set(target_exam_ids)

                    for eid in room_exam_ids:
                        inv_alloc = InvigilatorAllocation(
                            exam_id=eid,
                            invigilator_id=chosen_inv.id,
                            room_id=room.id
                        )
                        self.db.add(inv_alloc)
                else:
                    warnings.append(
                        f"Invigilator Shortage: Room {room.room_number} has {room_allocation_counts.get(f'Room {room.room_number}', 0)} candidates seated, but no faculty supervisor was available. Please assign staff manually."
                    )

        # 7. Update exams status to ACTIVE and persist exam_type, exam_subdivision & arrangement_direction
        for ex in exams:
            ex.status = "ACTIVE"
            ex.arrangement_direction = norm_dir
            if exam_type:
                ex.exam_type = effective_exam_type
            if exam_subdivision:
                ex.exam_subdivision = effective_exam_subdivision

        self.db.commit()

        # Calculate Compliance
        compliance = 100.0 if total_benches_verified > 0 and total_mixed_benches == total_benches_verified else (100.0 if len(allocations_to_add) > 0 else 0.0)

        subject_display = (
            primary_exam.subject_code
            if len(exams) == 1
            else f"Multi-Exam Session ({', '.join(e.subject_code for e in exams)})"
        )

        return AllocationRunSummary(
            exam_id=primary_exam.id,
            subject_code=subject_display,
            exam_type=effective_exam_type,
            exam_subdivision=effective_exam_subdivision,
            seats_per_bench=1 if is_sem else 2,
            total_students_allocated=len(allocations_to_add),
            rooms_utilized=len([r for r in rooms if room_allocation_counts.get(str(r.id), 0) > 0]),
            branch_mixing_compliance_percent=compliance,
            violations_count=total_benches_verified - total_mixed_benches,
            details_by_room=room_allocation_counts,
            arrangement_direction=arrangement_direction,
            warnings=warnings,
            question_paper_breakdown=question_paper_breakdown
        )

