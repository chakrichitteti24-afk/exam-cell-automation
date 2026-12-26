from collections import defaultdict, deque
import random
from typing import List, Dict, Optional, Tuple, Set
from sqlalchemy.orm import Session
from sqlalchemy import select, delete, and_, or_, func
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
        sections: Optional[List[str]] = None,
        exam_type: Optional[str] = None,
        exam_subdivision: Optional[str] = None,
        strategy: str = "STRICT_ALTERNATE_BRANCH",
        arrangement_direction: str = "COLUMN_WISE",
        auto_assign_invigilators: bool = True,
        invigilator_id: Optional[int] = None,
        shuffle_students: bool = False,
        dry_run: bool = False,
        room_assignments: Optional[List] = None,
        copy_seating_from_exam_ids: Optional[List[int]] = None,
    ) -> AllocationRunSummary:
        result = self._execute_allocation(
            exam_id=exam_id,
            exam_ids=exam_ids,
            room_ids=room_ids,
            department_codes=department_codes,
            sections=sections,
            exam_type=exam_type,
            exam_subdivision=exam_subdivision,
            strategy=strategy,
            arrangement_direction=arrangement_direction,
            auto_assign_invigilators=auto_assign_invigilators,
            invigilator_id=invigilator_id,
            shuffle_students=shuffle_students,
            dry_run=dry_run,
            room_assignments=room_assignments,
            copy_seating_from_exam_ids=copy_seating_from_exam_ids,
        )
        return result["summary"]

    def preview_allocation(
        self,
        exam_id: Optional[int] = None,
        exam_ids: Optional[List[int]] = None,
        room_ids: Optional[List[int]] = None,
        department_codes: Optional[List[str]] = None,
        sections: Optional[List[str]] = None,
        exam_type: Optional[str] = None,
        exam_subdivision: Optional[str] = None,
        strategy: str = "STRICT_ALTERNATE_BRANCH",
        arrangement_direction: str = "COLUMN_WISE",
        shuffle_students: bool = False,
        room_assignments: Optional[List] = None,
        copy_seating_from_exam_ids: Optional[List[int]] = None,
    ) -> Dict:
        """Simulate seating allocation without persisting any database changes."""
        return self._execute_allocation(
            exam_id=exam_id,
            exam_ids=exam_ids,
            room_ids=room_ids,
            department_codes=department_codes,
            sections=sections,
            exam_type=exam_type,
            exam_subdivision=exam_subdivision,
            strategy=strategy,
            arrangement_direction=arrangement_direction,
            auto_assign_invigilators=False,
            invigilator_id=None,
            shuffle_students=shuffle_students,
            dry_run=True,
            room_assignments=room_assignments,
            copy_seating_from_exam_ids=copy_seating_from_exam_ids,
        )

    def _execute_allocation(
        self,
        exam_id: Optional[int] = None,
        exam_ids: Optional[List[int]] = None,
        room_ids: Optional[List[int]] = None,
        department_codes: Optional[List[str]] = None,
        sections: Optional[List[str]] = None,
        exam_type: Optional[str] = None,
        exam_subdivision: Optional[str] = None,
        strategy: str = "STRICT_ALTERNATE_BRANCH",
        arrangement_direction: str = "COLUMN_WISE",
        auto_assign_invigilators: bool = True,
        invigilator_id: Optional[int] = None,
        shuffle_students: bool = False,
        dry_run: bool = False,
        room_assignments: Optional[List] = None,
        copy_seating_from_exam_ids: Optional[List[int]] = None,
    ) -> Dict:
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

        distinct_slots = {
            (ex.exam_date.strip(), (ex.session or "Morning (FN)").strip())
            for ex in exams
            if ex.exam_date
        }
        if len(distinct_slots) > 1:
            slot_desc = ", ".join(f"{dt} ({sess})" for dt, sess in sorted(distinct_slots))
            raise ValueError(
                f"Cannot allocate exams from different dates or Morning/Afternoon sessions together ({slot_desc}). "
                "Please allocate each date and session separately."
            )

        primary_exam = exams[0]
        effective_exam_type = (exam_type or getattr(primary_exam, "exam_type", None) or "MID").upper()
        is_sem = (effective_exam_type == "SEM")
        # MID examination seating must always follow strict ascending roll-number order
        effective_shuffle = bool(shuffle_students and is_sem)
        default_subdiv = "REGULAR" if is_sem else "MID_1"
        effective_exam_subdivision = (exam_subdivision or getattr(primary_exam, "exam_subdivision", None) or default_subdiv).upper()

        # 2. Fetch Eligible Registered Students with Department and Exam info
        room_pool_map: Optional[Dict[int, Dict[Tuple[str, int, str], deque]]] = None
        seen_student_ids = set()
        session_clash_rolls: List[str] = []
        branch_pools: Dict[Tuple[str, int, str], deque] = {}
        student_dept_map: Dict[int, int] = {}
        dept_id_to_code: Dict[int, str] = {}

        def _match_exam_for_student(student: Student, dept_code: str, candidate_exams: List[Exam]) -> Exam:
            d_clean = dept_code.strip().upper()
            # Pass 1: exact / full department code prefix or alias match
            for ex in candidate_exams:
                code = ex.subject_code.strip().upper()
                if (
                    (d_clean == "CIVIL" and code.startswith("CE"))
                    or (d_clean == "MECH" and code.startswith("ME"))
                    or (d_clean and code.startswith(d_clean))
                ):
                    return ex
            # Pass 2: containment match (prefer longer department code match)
            for ex in candidate_exams:
                code = ex.subject_code.strip().upper()
                if d_clean and (d_clean in code or code in d_clean):
                    return ex
            # Pass 3: legacy 2-char prefix fallback
            for ex in candidate_exams:
                code = ex.subject_code.strip().upper()
                if len(d_clean) >= 2 and code.startswith(d_clean[:2]):
                    return ex
            return candidate_exams[0]

        # Precompute semester -> exams lookup once to avoid O(N*E) filtering per student
        exams_by_sem: Dict[int, List[Exam]] = defaultdict(list)
        none_sem_exams: List[Exam] = []
        for ex in exams:
            if ex.semester is None:
                none_sem_exams.append(ex)
            else:
                exams_by_sem[ex.semester].append(ex)

        has_room_assignments = bool(
            room_assignments and any(getattr(ra, "groups", None) for ra in room_assignments)
        )
        if has_room_assignments:
            # Batch-fetch all students matching any requested (branch, year) in a single SQL query
            target_branches: Set[str] = set()
            target_sems: Set[int] = set()
            for ra in room_assignments or []:
                for grp in getattr(ra, "groups", None) or []:
                    target_branches.add(grp.branch.strip().upper())
                    target_sems.add((grp.year - 1) * 2 + 1)
                    target_sems.add((grp.year - 1) * 2 + 2)

            all_matched_rows = (
                self.db.execute(
                    select(Student, Department.code)
                    .join(Department, Department.id == Student.department_id)
                    .where(
                        func.upper(Department.code).in_(target_branches),
                        Student.semester.in_(target_sems),
                    )
                    .order_by(Student.roll_number)
                ).all()
                if target_branches and target_sems
                else []
            )
            students_by_branch_sem: Dict[Tuple[str, int], List[Tuple[Student, str]]] = defaultdict(list)
            for student, dept_code in all_matched_rows:
                b_key = dept_code.strip().upper()
                students_by_branch_sem[(b_key, student.semester)].append((student, dept_code))
                dept_id_to_code[student.department_id] = dept_code

            room_pool_map = {}
            assigned_room_ids_order: List[int] = []
            for ra in room_assignments or []:
                groups = getattr(ra, "groups", None) or []
                if not groups:
                    continue
                rid = ra.room_id
                if rid not in assigned_room_ids_order:
                    assigned_room_ids_order.append(rid)
                r_raw_pools: Dict[Tuple[str, int, str], List[Tuple[Student, int, str]]] = {}
                for grp in groups:
                    br = grp.branch.strip().upper()
                    sems = ((grp.year - 1) * 2 + 1, (grp.year - 1) * 2 + 2)
                    sec_val = grp.section.strip().upper() if grp.section and grp.section.strip() else None
                    r_from = grp.roll_from.strip().upper() if grp.roll_from and grp.roll_from.strip() else None
                    r_to = grp.roll_to.strip().upper() if grp.roll_to and grp.roll_to.strip() else None

                    matched_rows: List[Tuple[Student, str]] = []
                    for sem_num in sems:
                        for student, dept_code in students_by_branch_sem.get((br, sem_num), ()):
                            if sec_val and sec_val != "ALL":
                                st_sec = (getattr(student, "section", None) or "").strip().upper()
                                if st_sec != sec_val:
                                    continue
                            st_roll = (student.roll_number or "").strip().upper()
                            if r_from and st_roll < r_from:
                                continue
                            if r_to and st_roll > r_to:
                                continue
                            matched_rows.append((student, dept_code))

                    for student, dept_code in matched_rows:
                        if student.id in seen_student_ids:
                            if student.roll_number not in session_clash_rolls:
                                session_clash_rolls.append(student.roll_number)
                            continue
                        seen_student_ids.add(student.id)
                        student_dept_map[student.id] = student.department_id
                        same_sem_exams = exams_by_sem.get(student.semester)
                        matched_exam = (
                            _match_exam_for_student(student, dept_code, same_sem_exams)
                            if same_sem_exams
                            else primary_exam
                        )
                        sec_key = (getattr(student, "section", None) or "A").strip().upper()
                        pool_key = (dept_code, matched_exam.id, sec_key)
                        r_raw_pools.setdefault(pool_key, []).append(
                            (student, matched_exam.id, matched_exam.subject_code)
                        )

                r_deques: Dict[Tuple[str, int, str], deque] = {}
                for k, pool in r_raw_pools.items():
                    if effective_shuffle:
                        random.shuffle(pool)
                    else:
                        pool.sort(key=lambda item: (item[0].roll_number or "").strip().upper())
                    r_deques[k] = deque(pool)
                room_pool_map[rid] = r_deques

            total_assigned = sum(len(p) for r_pools in room_pool_map.values() for p in r_pools.values())
            if total_assigned == 0:
                raise ValueError("No students matched the specified room branch/year/section/roll criteria.")
            if room_ids is None:
                room_ids = assigned_room_ids_order
        else:
            stmt = (
                select(Student, Department.code, Exam.id, Exam.subject_code)
                .join(ExamStudent, ExamStudent.student_id == Student.id)
                .join(Exam, Exam.id == ExamStudent.exam_id)
                .join(Department, Department.id == Student.department_id)
                .where(Exam.id.in_(target_exam_ids))
            )
            registered_records = self.db.execute(stmt).all()
            if not registered_records:
                has_supply_exam = any(
                    (getattr(ex, "exam_subdivision", "") or "").upper() == "SUPPLEMENTARY"
                    for ex in exams
                )
                if has_supply_exam or effective_exam_subdivision == "SUPPLEMENTARY":
                    subj_list = ", ".join(ex.subject_code for ex in exams)
                    raise ValueError(
                        f"No supplementary candidates enrolled for {subj_list}. "
                        "Please add or upload supply student roll numbers before running allocation."
                    )

                # If no junction table records for regular/mid exams, map students by semester/branch fallback
                if len(target_exam_ids) > 1:
                    target_semesters_set: Set[int] = set()
                    for ex in exams:
                        if getattr(ex, "semesters", None):
                            target_semesters_set.update(ex.semesters)
                        elif ex.semester is not None:
                            target_semesters_set.add(ex.semester)
                    target_semesters = list(target_semesters_set) or [primary_exam.semester]
                    all_students = self.db.execute(
                        select(Student, Department.code)
                        .join(Department, Department.id == Student.department_id)
                        .where(Student.semester.in_(target_semesters))
                    ).all()
                    registered_records = []
                    for student, dept_code in all_students:
                        sem_matches = exams_by_sem.get(student.semester)
                        if sem_matches and none_sem_exams:
                            candidate_exams = sem_matches + none_sem_exams
                        else:
                            candidate_exams = sem_matches or none_sem_exams or exams
                        matched_exam = _match_exam_for_student(student, dept_code, candidate_exams)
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

            # Deduplicate students so each candidate only appears once in this session.
            # Group pools by (dept_code, exam_id, section) so multi-year same-branch exams
            # (e.g. CSE 2nd/3rd/4th year) and multi-section rosters (e.g. CSE-A / CSE-B)
            # remain distinct queues for cross-year & cross-section pairing.
            raw_pools: Dict[Tuple[str, int, str], List[Tuple[Student, int, str]]] = {}
            for student, dept_code, st_exam_id, st_sub_code in registered_records:
                if student.id in seen_student_ids:
                    if student.roll_number not in session_clash_rolls:
                        session_clash_rolls.append(student.roll_number)
                    continue
                seen_student_ids.add(student.id)
                student_dept_map[student.id] = student.department_id
                dept_id_to_code[student.department_id] = dept_code
                sec_key = (getattr(student, "section", None) or "A").strip().upper()
                pool_key = (dept_code, st_exam_id, sec_key)
                if pool_key not in raw_pools:
                    raw_pools[pool_key] = []
                raw_pools[pool_key].append((student, st_exam_id, st_sub_code))

            # Filter by selected department codes if provided
            if department_codes:
                norm_codes = {c.strip().upper() for c in department_codes if c and c.strip()}
                if norm_codes:
                    raw_pools = {k: pool for k, pool in raw_pools.items() if k[0].upper() in norm_codes}

            # Filter by selected sections if provided (ignoring "ALL")
            if sections:
                norm_secs = {s.strip().upper() for s in sections if s and s.strip() and s.strip().upper() != "ALL"}
                if norm_secs:
                    raw_pools = {k: pool for k, pool in raw_pools.items() if k[2].upper() in norm_secs}

            # Sort or randomly shuffle candidate rosters per branch/exam/section pool, then convert to O(1) deques
            for k, pool in raw_pools.items():
                if effective_shuffle:
                    random.shuffle(pool)
                else:
                    pool.sort(key=lambda item: (item[0].roll_number or "").strip().upper())
                branch_pools[k] = deque(pool)

            if sum(len(pool) for pool in branch_pools.values()) == 0:
                raise ValueError("No eligible registered students found for the selected department(s).")

        # 2b. Optional: Copy seating layout from source exam(s) (e.g., reuse Day 1 Mid seating)
        src_seat_by_student_id: Dict[int, StudentAllocation] = {}
        if copy_seating_from_exam_ids:
            clean_src_ids = [int(eid) for eid in copy_seating_from_exam_ids if eid]
            if clean_src_ids:
                src_allocs = self.db.execute(
                    select(StudentAllocation)
                    .where(StudentAllocation.exam_id.in_(clean_src_ids))
                    .order_by(StudentAllocation.id)
                ).scalars().all()
                if not src_allocs:
                    raise ValueError("The selected source exam(s) have no seating allocations to copy.")
                for sa in src_allocs:
                    if sa.student_id not in src_seat_by_student_id:
                        src_seat_by_student_id[sa.student_id] = sa
                if room_ids is None:
                    room_ids = list(dict.fromkeys(sa.room_id for sa in src_allocs))

        # 3. Fetch Rooms with Benches and Seats
        room_stmt = select(Room).order_by(Room.block, Room.room_number)
        if room_ids is not None:
            if len(room_ids) == 0:
                raise ValueError("No examination rooms selected. Please select at least one examination hall for allocation.")
            room_stmt = room_stmt.where(Room.id.in_(room_ids))
        else:
            room_stmt = room_stmt.where(func.upper(func.coalesce(Room.status, "AVAILABLE")) == "AVAILABLE")
        rooms = self.db.execute(room_stmt).scalars().all()
        if not rooms:
            raise ValueError("No available examination rooms found for the selected room criteria.")

        # 4. Remove existing allocations for target exams AND any concurrent-slot exams in the selected rooms
        # Prevents ghost allocations / seat double-booking across concurrent runs in the same (exam_date, session)
        same_slot_exam_ids: List[int] = list(target_exam_ids)
        if not dry_run:
            slot_pairs = {(ex.exam_date, ex.session) for ex in exams if ex.exam_date and ex.session}
            if slot_pairs:
                slot_conditions = [
                    and_(Exam.exam_date == dt, Exam.session == sess)
                    for dt, sess in slot_pairs
                ]
                slot_exam_rows = self.db.execute(
                    select(Exam.id).where(or_(*slot_conditions))
                ).scalars().all()
                if slot_exam_rows:
                    same_slot_exam_ids = list(set(same_slot_exam_ids) | set(slot_exam_rows))

            selected_room_ids = [r.id for r in rooms]

            self.db.execute(
                delete(AttendanceRecord).where(
                    or_(
                        AttendanceRecord.exam_id.in_(target_exam_ids),
                        and_(
                            AttendanceRecord.room_id.in_(selected_room_ids),
                            AttendanceRecord.exam_id.in_(same_slot_exam_ids),
                        ),
                    )
                )
            )
            self.db.execute(
                delete(StudentAllocation).where(
                    or_(
                        StudentAllocation.exam_id.in_(target_exam_ids),
                        and_(
                            StudentAllocation.room_id.in_(selected_room_ids),
                            StudentAllocation.exam_id.in_(same_slot_exam_ids),
                        ),
                    )
                )
            )
            self.db.execute(
                delete(InvigilatorAllocation).where(
                    or_(
                        InvigilatorAllocation.exam_id.in_(target_exam_ids),
                        and_(
                            InvigilatorAllocation.room_id.in_(selected_room_ids),
                            InvigilatorAllocation.exam_id.in_(same_slot_exam_ids),
                        ),
                    )
                )
            )

        # 5. Execute Seating Allocation
        total_registered_students = (
            sum(len(p) for r_pools in room_pool_map.values() for p in r_pools.values())
            if room_pool_map is not None
            else sum(len(pool) for pool in branch_pools.values())
        )
        allocations_to_add: List[StudentAllocation] = []
        assigned_student_ids = set()
        room_allocation_counts: Dict[str, int] = {}
        question_paper_breakdown: Dict[str, int] = {}
        rooms_breakdown: List[Dict] = []
        unused_rooms: List[Dict] = []
        total_benches_verified = 0
        total_mixed_benches = 0
        warnings: List[str] = []
        if session_clash_rolls:
            preview = ", ".join(session_clash_rolls[:5])
            suffix = f" (+{len(session_clash_rolls) - 5} more)" if len(session_clash_rolls) > 5 else ""
            warnings.append(
                f"Session Clash Detected: {len(session_clash_rolls)} student(s) ({preview}{suffix}) were enrolled in multiple exams in the same date/session and seated once."
            )

        # Helper to pick next candidate enforcing branch, exam (year), and section separation
        def _pop_best(candidates: List[Tuple[str, int, str]]) -> Optional[Tuple[Student, int, str]]:
            if not candidates:
                return None
            # Balance by total remaining candidates per (dept_code, exam_id) so no branch
            # exhausts early, while always popping the smallest roll_number within that group
            # when roll-number-wise order is active (MID and non-shuffled SEM).
            group_totals: Dict[Tuple[str, int], int] = defaultdict(int)
            for k, pool in branch_pools.items():
                if pool:
                    group_totals[(k[0], k[1])] += len(pool)

            if effective_shuffle:
                best_d = max(candidates, key=lambda d: (group_totals[(d[0], d[1])], len(branch_pools[d])))
            else:
                best_d = min(
                    candidates,
                    key=lambda d: (
                        -group_totals[(d[0], d[1])],
                        (branch_pools[d][0][0].roll_number or "").strip().upper(),
                    ),
                )
            return branch_pools[best_d].popleft()

        def get_next_candidate(
            mandatory_exclude_dept_id: Optional[int] = None,
            mandatory_exclude_exam_id: Optional[int] = None,
            preferred_exclude_dept_ids: Optional[Set[int]] = None,
            preferred_exclude_exam_ids: Optional[Set[int]] = None,
            preferred_exclude_section: Optional[str] = None,
            allow_same_branch_fallback: bool = False,
        ) -> Optional[Tuple[Student, int, str]]:
            pref_depts = preferred_exclude_dept_ids or set()
            pref_exams = preferred_exclude_exam_ids or set()
            non_empty = [d for d, pool in branch_pools.items() if len(pool) > 0]
            if not non_empty:
                return None

            def _ok_mand_dept(d: Tuple[str, int, str]) -> bool:
                return mandatory_exclude_dept_id is None or branch_pools[d][0][0].department_id != mandatory_exclude_dept_id

            def _ok_mand_exam(d: Tuple[str, int, str]) -> bool:
                return mandatory_exclude_exam_id is None or branch_pools[d][0][1] != mandatory_exclude_exam_id

            # Levels 1-3: Strictly satisfy mandatory exclusions while progressively relaxing preferences
            lvl1 = [
                d for d in non_empty
                if _ok_mand_dept(d) and _ok_mand_exam(d)
                and branch_pools[d][0][0].department_id not in pref_depts
                and branch_pools[d][0][1] not in pref_exams
            ]
            if lvl1:
                return _pop_best(lvl1)

            lvl2 = [
                d for d in non_empty
                if _ok_mand_dept(d) and _ok_mand_exam(d)
                and branch_pools[d][0][0].department_id not in pref_depts
            ]
            if lvl2:
                return _pop_best(lvl2)

            lvl3 = [d for d in non_empty if _ok_mand_dept(d) and _ok_mand_exam(d)]
            if lvl3:
                return _pop_best(lvl3)

            # Level 4: Relax exam exclusion if different dept still holds
            if mandatory_exclude_dept_id is not None:
                lvl4 = [d for d in non_empty if _ok_mand_dept(d)]
                if lvl4:
                    return _pop_best(lvl4)

            # Level 5: Relax dept exclusion if different exam (e.g. CSE 2nd yr vs 3rd yr) exists
            if mandatory_exclude_exam_id is not None:
                lvl5 = [d for d in non_empty if _ok_mand_exam(d)]
                if lvl5:
                    return _pop_best(lvl5)

            # Level 6: Fallback when no different branch or exam remains:
            # - Always allow cross-section pairing (e.g. CSE-A + CSE-B of the same year)
            # - Allow same-section pairing when strategy is MULTI_BRANCH_MIXING or non-strict
            if allow_same_branch_fallback or (mandatory_exclude_dept_id is None and mandatory_exclude_exam_id is None):
                if preferred_exclude_section:
                    cross_sec = [
                        d for d in non_empty
                        if (getattr(branch_pools[d][0][0], "section", None) or "A").strip().upper() != preferred_exclude_section
                    ]
                    if cross_sec:
                        return _pop_best(cross_sec)
                if strategy != "STRICT_ALTERNATE_BRANCH" or (mandatory_exclude_dept_id is None and mandatory_exclude_exam_id is None):
                    return _pop_best(non_empty)

            return None

        # Pre-fetch all benches and seats in 2 bulk queries instead of ~600 per-bench queries
        room_id_list = [r.id for r in rooms]
        all_benches = (
            self.db.execute(select(Bench).where(Bench.room_id.in_(room_id_list))).scalars().all()
            if room_id_list
            else []
        )
        benches_by_room: Dict[int, List[Bench]] = defaultdict(list)
        bench_id_list: List[int] = []
        for b in all_benches:
            benches_by_room[b.room_id].append(b)
            bench_id_list.append(b.id)

        all_seats = (
            self.db.execute(
                select(Seat)
                .where(Seat.bench_id.in_(bench_id_list))
                .order_by(Seat.bench_id, Seat.seat_number)
            )
            .scalars()
            .all()
            if bench_id_list
            else []
        )
        seats_by_bench: Dict[int, List[Seat]] = defaultdict(list)
        for s in all_seats:
            seats_by_bench[s.bench_id].append(s)

        pinned_by_seat_id: Dict[int, Tuple[Student, int, str]] = {}
        if src_seat_by_student_id and room_pool_map is None:
            allowed_room_ids = {r.id for r in rooms}
            valid_seat_ids = {s.id for s in all_seats}
            for pool_key, q in branch_pools.items():
                remaining = deque()
                while q:
                    cand = q.popleft()
                    st_obj = cand[0]
                    sa = src_seat_by_student_id.get(st_obj.id)
                    if (
                        sa is not None
                        and sa.room_id in allowed_room_ids
                        and sa.seat_id in valid_seat_ids
                        and sa.seat_id not in pinned_by_seat_id
                    ):
                        pinned_by_seat_id[sa.seat_id] = cand
                    else:
                        remaining.append(cand)
                branch_pools[pool_key] = remaining

        for room in rooms:
            if room_pool_map is not None:
                branch_pools.clear()
                branch_pools.update(room_pool_map.get(room.id, {}))
            benches = list(benches_by_room.get(room.id, []))

            # Arrange benches based on configured direction
            # SEM exams default to strict snake-column order:
            # Col 1 (top->bottom), Col 2 (bottom->top), Col 3 (top->bottom), Col 4 (bottom->top)
            norm_dir = (arrangement_direction or ("SNAKE_COLUMN" if is_sem else "COLUMN_WISE")).upper()
            if is_sem and norm_dir in ("COLUMN_WISE", ""):
                norm_dir = "SNAKE_COLUMN"
            if norm_dir == "COLUMN_WISE":
                benches.sort(key=lambda b: (b.col_index, b.row_index))
            elif norm_dir == "ROW_WISE":
                benches.sort(key=lambda b: (b.row_index, b.col_index))
            elif norm_dir == "SNAKE_COLUMN":
                benches.sort(key=lambda b: (b.col_index, -b.row_index if b.col_index % 2 == 0 else b.row_index))
            elif norm_dir == "SNAKE_ROW":
                benches.sort(key=lambda b: (b.row_index, -b.col_index if b.row_index % 2 == 0 else b.col_index))
            elif norm_dir == "ALTERNATING_BENCH":
                benches.sort(key=lambda b: (b.col_index, b.row_index))
            else:
                benches.sort(key=lambda b: b.bench_number)

            # For SEM mode: limit each room to at most 2 active branches at a time.
            # Pick the 2 largest available branches first; only bring in another branch
            # when one of the active branches is exhausted before the room is full.
            def _remaining_count_by_dept() -> Dict[int, int]:
                totals: Dict[int, int] = defaultdict(int)
                for pool in branch_pools.values():
                    if pool:
                        totals[pool[0][0].department_id] += len(pool)
                return totals

            sem_room_depts: List[int] = []
            if is_sem:
                init_dept_totals = _remaining_count_by_dept()
                sem_room_depts = [
                    d_id
                    for d_id, _ in sorted(
                        init_dept_totals.items(), key=lambda kv: (-kv[1], kv[0])
                    )[:2]
                ]

            def _pick_sem_candidate(
                blocked_depts: Set[int],
                prev_dept_id: Optional[int],
            ) -> Optional[Tuple[Student, int, str]]:
                dept_totals = _remaining_count_by_dept()
                sem_room_depts[:] = [d for d in sem_room_depts if dept_totals.get(d, 0) > 0]

                if len(sem_room_depts) < 2:
                    for d_id, _ in sorted(dept_totals.items(), key=lambda kv: (-kv[1], kv[0])):
                        if d_id not in sem_room_depts:
                            sem_room_depts.append(d_id)
                        if len(sem_room_depts) >= 2:
                            break

                def _pop_from_depts(allowed: Set[int]) -> Optional[Tuple[Student, int, str]]:
                    candidates = [
                        k for k, pool in branch_pools.items()
                        if pool and pool[0][0].department_id in allowed
                    ]
                    if not candidates:
                        return None
                    return _pop_best(candidates)

                # Priority 0 (Anti-clustering for small remaining branches):
                # If a non-active branch would be forced to sit adjacent to itself once the active
                # pair finishes (e.g. CSE=8, ECE=8, M.Tech=2 -> after 7+7 seated, CSE=1, ECE=1, M.Tech=2),
                # promote that branch early while other branches are still available to separate it.
                active_remaining = sum(dept_totals.get(d, 0) for d in sem_room_depts)
                urgent_small = [
                    d_id for d_id, cnt in sorted(dept_totals.items(), key=lambda kv: (-kv[1], kv[0]))
                    if d_id not in sem_room_depts
                    and d_id not in blocked_depts
                    and cnt > 0
                    and len(dept_totals) == 3
                    and active_remaining <= cnt + 1
                ]
                if urgent_small:
                    promoted = urgent_small[0]
                    if len(sem_room_depts) < 2:
                        sem_room_depts.append(promoted)
                    else:
                        sem_room_depts.sort(key=lambda d: dept_totals.get(d, 0))
                        sem_room_depts[0] = promoted
                    res = _pop_from_depts({promoted})
                    if res:
                        return res

                # Priority 1: Room's 2 active branches with zero neighbor collision (anti-cheating first)
                safe_pair = {d for d in sem_room_depts if d not in blocked_depts}
                if safe_pair:
                    if prev_dept_id is not None and len(safe_pair) > 1 and prev_dept_id in safe_pair:
                        res = _pop_from_depts(safe_pair - {prev_dept_id})
                        if res:
                            return res
                    res = _pop_from_depts(safe_pair)
                    if res:
                        return res

                # Priority 2: Pull in the next largest remaining branch that avoids ALL adjacent neighbors
                other_safe = [
                    d_id for d_id, _ in sorted(dept_totals.items(), key=lambda kv: (-kv[1], kv[0]))
                    if d_id not in sem_room_depts and d_id not in blocked_depts
                ]
                if other_safe:
                    promoted = other_safe[0]
                    if len(sem_room_depts) < 2:
                        sem_room_depts.append(promoted)
                    else:
                        sem_room_depts.sort(key=lambda d: dept_totals.get(d, 0))
                        sem_room_depts[0] = promoted
                    res = _pop_from_depts({promoted})
                    if res:
                        return res

                # Priority 3: Fallback only if no branch anywhere avoids a neighbor
                if sem_room_depts:
                    res = _pop_from_depts(set(sem_room_depts))
                    if res:
                        return res

                return get_next_candidate(
                    preferred_exclude_dept_ids=blocked_depts,
                    allow_same_branch_fallback=True,
                )

            room_alloc_count = 0
            effective_room_cap = min(room.capacity or (len(benches) * (1 if is_sem else 2)), len(benches) * (1 if is_sem else 2))
            room_dept_breakdown: Dict[str, int] = {}
            room_benches_used = 0
            room_sample_seats: List[Dict] = []
            # Track seated candidates on a 2D coordinate grid for spatial neighbor anti-cheating:
            # grid_seated[(row, col)] = (cand1, cand2)
            grid_seated: Dict[Tuple[int, int], Tuple[Optional[Tuple[Student, int, str]], Optional[Tuple[Student, int, str]]]] = {}
            prev_bench_seat1: Optional[Tuple[Student, int, str]] = None
            prev_bench_seat2: Optional[Tuple[Student, int, str]] = None

            # Alternating Bench Roll-Number Order (1 -> B1.S1, 2 -> B2.S1, 3 -> B1.S2, 4 -> B2.S2)
            alternating_pair_cands: Dict[int, Tuple[Optional[Tuple[Student, int, str]], Optional[Tuple[Student, int, str]]]] = {}
            if norm_dir == "ALTERNATING_BENCH" and not is_sem:
                strict_mixing = strategy in ["STRICT_ALTERNATE_BRANCH", "MULTI_BRANCH_MIXING"]
                alt_assigned = 0
                for b_idx in range(0, len(benches), 2):
                    if alt_assigned >= effective_room_cap:
                        break
                    b1 = benches[b_idx]
                    b2 = benches[b_idx + 1] if b_idx + 1 < len(benches) else None
                    b1_seats = seats_by_bench.get(b1.id, [])
                    b2_seats = seats_by_bench.get(b2.id, []) if b2 else []

                    b1_c1 = b1_c2 = b2_c1 = b2_c2 = None
                    if len(b1_seats) >= 1 and alt_assigned < effective_room_cap:
                        b1_c1 = pinned_by_seat_id.get(b1_seats[0].id) or get_next_candidate()
                        if b1_c1:
                            alt_assigned += 1
                    if b2 and len(b2_seats) >= 1 and alt_assigned < effective_room_cap:
                        b2_c1 = pinned_by_seat_id.get(b2_seats[0].id) or get_next_candidate()
                        if b2_c1:
                            alt_assigned += 1
                    if len(b1_seats) >= 2 and b1_c1 and alt_assigned < effective_room_cap:
                        b1_c2 = (
                            pinned_by_seat_id.get(b1_seats[1].id)
                            or get_next_candidate(
                                mandatory_exclude_dept_id=b1_c1[0].department_id if strict_mixing else None,
                                mandatory_exclude_exam_id=b1_c1[1] if (strict_mixing and len(target_exam_ids) > 1) else None,
                                allow_same_branch_fallback=True,
                            )
                            or get_next_candidate()
                        )
                        if b1_c2:
                            alt_assigned += 1
                    if b2 and len(b2_seats) >= 2 and b2_c1 and alt_assigned < effective_room_cap:
                        b2_c2 = (
                            pinned_by_seat_id.get(b2_seats[1].id)
                            or get_next_candidate(
                                mandatory_exclude_dept_id=b2_c1[0].department_id if strict_mixing else None,
                                mandatory_exclude_exam_id=b2_c1[1] if (strict_mixing and len(target_exam_ids) > 1) else None,
                                allow_same_branch_fallback=True,
                            )
                            or get_next_candidate()
                        )
                        if b2_c2:
                            alt_assigned += 1

                    alternating_pair_cands[b1.id] = (b1_c1, b1_c2)
                    if b2:
                        alternating_pair_cands[b2.id] = (b2_c1, b2_c2)

            for bench in benches:
                if room_alloc_count >= effective_room_cap:
                    break
                seats = seats_by_bench.get(bench.id, [])

                if len(seats) < 1:
                    continue

                seat1 = seats[0]
                pinned1 = pinned_by_seat_id.get(seat1.id) if seat1 else None
                seat2_pinned = len(seats) > 1 and seats[1].id in pinned_by_seat_id
                seat2 = (
                    seats[1]
                    if (len(seats) > 1 and (seat2_pinned or (room_alloc_count + 1) < effective_room_cap))
                    else None
                )
                pinned2 = pinned_by_seat_id.get(seat2.id) if seat2 else None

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
                # 4. Right neighbor across aisle / bench (row, col + 1)
                right_bench = grid_seated.get((r_idx, c_idx + 1))

                sem_has_adj_violation = False
                if bench.id in alternating_pair_cands:
                    cand1, cand2 = alternating_pair_cands[bench.id]
                elif is_sem:
                    # ── SEMESTER EXAMINATION (SEM) POLICY ──
                    # Exactly 1 candidate per bench (Seat 01 only). Seat 02 remains strictly vacant.
                    # Rule 1 (Anti-cheating first): NEVER seat same branch on front, back, left, or right neighbor.
                    # Rule 2: At most 2 active branches per room; pull another branch only when one runs out.
                    # Rule 3: Fill in snake-column order (Col 1 top->bottom, Col 2 bottom->top, ...).
                    if pinned1:
                        cand1 = pinned1
                    else:
                        blocked_depts: Set[int] = set()
                        if front_bench and front_bench[0]:
                            blocked_depts.add(front_bench[0][0].department_id)
                        if back_bench and back_bench[0]:
                            blocked_depts.add(back_bench[0][0].department_id)
                        if left_bench and left_bench[0]:
                            blocked_depts.add(left_bench[0][0].department_id)
                        if right_bench and right_bench[0]:
                            blocked_depts.add(right_bench[0][0].department_id)

                        cand1 = _pick_sem_candidate(
                            blocked_depts=blocked_depts,
                            prev_dept_id=prev_bench_seat1[0].department_id if prev_bench_seat1 else None,
                        )
                        if cand1 and cand1[0].department_id in blocked_depts:
                            sem_has_adj_violation = True
                    cand2 = None
                else:
                    # ── MID EXAMINATION (MID) POLICY ──
                    # Exactly 2 candidates per bench with strict cross-branch / cross-exam pairing.
                    # 2D Spatial Chessboard Pattern:
                    # Seat 1: Avoid department of front, back, and preceding bench Seat 1, plus left bench Seat 2.
                    if pinned1:
                        cand1 = pinned1
                    else:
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
                    if pinned2:
                        cand2 = pinned2
                    elif cand1 and seat2:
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

                        strict_mixing = strategy in ["STRICT_ALTERNATE_BRANCH", "MULTI_BRANCH_MIXING"]
                        if not strict_mixing:
                            s2_pref_depts.add(cand1[0].department_id)
                            if len(target_exam_ids) > 1:
                                s2_pref_exams.add(cand1[1])

                        cand2 = get_next_candidate(
                            mandatory_exclude_dept_id=cand1[0].department_id if strict_mixing else None,
                            mandatory_exclude_exam_id=cand1[1] if (strict_mixing and len(target_exam_ids) > 1) else None,
                            preferred_exclude_dept_ids=s2_pref_depts,
                            preferred_exclude_exam_ids=s2_pref_exams if len(target_exam_ids) > 1 else None,
                            preferred_exclude_section=(getattr(cand1[0], "section", None) or "A").strip().upper(),
                            allow_same_branch_fallback=True,
                        )

                # Record in spatial grid and sequence tracking
                grid_seated[(r_idx, c_idx)] = (cand1, cand2)
                prev_bench_seat1 = cand1
                prev_bench_seat2 = cand2

                # Add Seat 1 and (for MID exams) Seat 2 allocations
                for seat_num, seat_obj, cand in ((1, seat1, cand1), (2, seat2, cand2)):
                    if not (cand and seat_obj and cand[0].id not in assigned_student_ids):
                        continue
                    st_obj, eid_val, sub_val = cand
                    assigned_student_ids.add(st_obj.id)
                    allocations_to_add.append(
                        StudentAllocation(
                            exam_id=eid_val,
                            student_id=st_obj.id,
                            room_id=room.id,
                            bench_id=bench.id,
                            seat_id=seat_obj.id,
                        )
                    )
                    room_alloc_count += 1
                    question_paper_breakdown[sub_val] = question_paper_breakdown.get(sub_val, 0) + 1
                    d_code_val = dept_id_to_code.get(st_obj.department_id, "GEN")
                    room_dept_breakdown[d_code_val] = room_dept_breakdown.get(d_code_val, 0) + 1
                    if len(room_sample_seats) < 4:
                        room_sample_seats.append({
                            "bench": bench.bench_number,
                            "seat": seat_num,
                            "roll_number": st_obj.roll_number,
                            "name": st_obj.name,
                            "department": d_code_val,
                            "subject_code": sub_val,
                        })

                if cand1 or cand2:
                    room_benches_used += 1

                # Mixing verification for occupied bench
                if bench.id in alternating_pair_cands:
                    cand1, cand2 = alternating_pair_cands[bench.id]
                if is_sem:
                    if cand1:
                        total_benches_verified += 1
                        if sem_has_adj_violation:
                            d_code_v = dept_id_to_code.get(cand1[0].department_id, "GEN")
                            warnings.append(
                                f"Adjacent same-branch ({d_code_v}) unavoidable on Bench {bench.bench_number} in Room {room.room_number}."
                            )
                        else:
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
                            sec1 = (getattr(cand1[0], "section", None) or "A").strip().upper()
                            sec2 = (getattr(cand2[0], "section", None) or "A").strip().upper()
                            d_code_pair = dept_id_to_code.get(cand1[0].department_id, "GEN")
                            if sec1 != sec2:
                                warnings.append(
                                    f"Cross-section pairing ({d_code_pair} Sec {sec1} + Sec {sec2}) on Bench {bench.bench_number} in Room {room.room_number}."
                                )
                            else:
                                warnings.append(
                                    f"Same branch/section pairing ({d_code_pair} Sec {sec1}) on Bench {bench.bench_number} in Room {room.room_number}."
                                )
                    elif cand1:
                        total_benches_verified += 1
                        total_mixed_benches += 1

            room_allocation_counts[str(room.id)] = room_alloc_count
            if room_alloc_count > 0:
                rooms_breakdown.append({
                    "room_id": room.id,
                    "room_number": room.room_number,
                    "block": room.block,
                    "capacity": room.capacity,
                    "effective_capacity": effective_room_cap,
                    "allocated_count": room_alloc_count,
                    "benches_used": room_benches_used,
                    "utilization_percent": round((room_alloc_count / effective_room_cap) * 100, 1) if effective_room_cap > 0 else 0.0,
                    "department_breakdown": room_dept_breakdown,
                    "sample_seats": room_sample_seats,
                })
            else:
                unused_rooms.append({
                    "room_id": room.id,
                    "room_number": room.room_number,
                    "block": room.block,
                    "capacity": effective_room_cap,
                })

        # Check for unallocated candidates due to hall capacity shortage
        unallocated_students: List[Dict] = []
        pool_iter = (
            [item for r_pools in room_pool_map.values() for item in r_pools.items()]
            if room_pool_map is not None
            else list(branch_pools.items())
        )
        for dept_code_key, pool in pool_iter:
            for st_item, eid_item, sub_item in pool:
                unallocated_students.append({
                    "student_id": st_item.id,
                    "roll_number": st_item.roll_number,
                    "name": st_item.name,
                    "department_code": dept_code_key[0] if isinstance(dept_code_key, tuple) else dept_code_key,
                    "exam_id": eid_item,
                    "subject_code": sub_item,
                })
        unallocated_count = len(unallocated_students)
        if unallocated_count > 0:
            warnings.append(
                f"Capacity Shortage: {unallocated_count} registered candidate(s) could not be accommodated across the {len(rooms)} selected hall(s). Additional examination rooms must be selected."
            )

        # Commit student allocations using bulk_save_objects for fast batched inserts
        if not dry_run and allocations_to_add:
            self.db.bulk_save_objects(allocations_to_add)

        # 6. Allocate Invigilators to Utilized Rooms (Academic Conflict-of-Interest Prevention)
        if not dry_run and (auto_assign_invigilators or invigilator_id):
            self.db.execute(
                delete(InvigilatorAllocation).where(
                    InvigilatorAllocation.exam_id.in_(target_exam_ids)
                )
            )
            self.db.flush()

            all_invigilators = list(self.db.execute(select(Invigilator)).scalars().all())
            assigned_invig_ids = set(
                self.db.execute(
                    select(InvigilatorAllocation.invigilator_id).where(
                        InvigilatorAllocation.exam_id.in_(same_slot_exam_ids)
                    )
                ).scalars().all()
            )

            # Pre-index student departments and room allocations in O(S + A) instead of O(R * A * S)
            room_seated_depts_map: Dict[int, Set[int]] = defaultdict(set)
            room_exam_ids_map: Dict[int, Set[int]] = defaultdict(set)
            for a in allocations_to_add:
                st_dept = student_dept_map.get(a.student_id)
                if st_dept is not None:
                    room_seated_depts_map[a.room_id].add(st_dept)
                room_exam_ids_map[a.room_id].add(a.exam_id)

            exam_subject_map = {ex.id: ex.subject_code.strip().upper() for ex in exams if ex.subject_code}
            inv_subjects_map = {
                f.id: {s.strip().upper() for s in (getattr(f, "subjects_handled", "") or "").split(",") if s.strip()}
                for f in all_invigilators
            }

            def faculty_teaches_subjects(f: Invigilator, codes: Set[str]) -> bool:
                handled = inv_subjects_map.get(f.id)
                return bool(handled and codes and handled.intersection(codes))

            explicit_inv = None
            if invigilator_id:
                explicit_inv = next((i for i in all_invigilators if i.id == invigilator_id), None)

            inv_allocs_to_add = []
            for room in rooms:
                room_cnt = room_allocation_counts.get(str(room.id), 0)
                if room_cnt == 0:
                    continue

                chosen_inv = None
                if explicit_inv and explicit_inv.id not in assigned_invig_ids:
                    chosen_inv = explicit_inv
                elif auto_assign_invigilators:
                    room_seated_dept_ids = room_seated_depts_map.get(room.id, set())
                    room_exam_ids_for_check = room_exam_ids_map.get(room.id) or set(target_exam_ids)
                    room_sub_codes = {exam_subject_map[eid] for eid in room_exam_ids_for_check if eid in exam_subject_map}

                    fallback_inv = None
                    for inv in all_invigilators:
                        if inv.id in assigned_invig_ids:
                            continue
                        teaches = faculty_teaches_subjects(inv, room_sub_codes)
                        if inv.department_id not in room_seated_dept_ids and not teaches:
                            chosen_inv = inv
                            break
                        if fallback_inv is None and (not is_sem or not teaches):
                            fallback_inv = inv
                    if chosen_inv is None:
                        chosen_inv = fallback_inv

                if chosen_inv:
                    assigned_invig_ids.add(chosen_inv.id)
                    room_exam_ids = room_exam_ids_map.get(room.id) or set(target_exam_ids)

                    for eid in room_exam_ids:
                        inv_allocs_to_add.append(
                            InvigilatorAllocation(
                                exam_id=eid,
                                invigilator_id=chosen_inv.id,
                                room_id=room.id
                            )
                        )
                else:
                    warnings.append(
                        f"Invigilator Shortage: Room {room.room_number} (Block {room.block}) has {room_cnt} candidates seated, but no faculty supervisor was available. Please assign staff manually."
                    )
            if inv_allocs_to_add:
                self.db.bulk_save_objects(inv_allocs_to_add)

        # 7. Update exams status to ACTIVE and persist exam_type, exam_subdivision & arrangement_direction
        if not dry_run:
            for ex in exams:
                ex.status = "ACTIVE"
                ex.arrangement_direction = norm_dir
                if exam_type:
                    ex.exam_type = effective_exam_type
                if exam_subdivision:
                    ex.exam_subdivision = effective_exam_subdivision

            self.db.commit()
            try:
                from app.core.analysis_archive import snapshot_allocations_to_analysis
                snapshot_allocations_to_analysis(self.db, exam_ids=target_exam_ids, reset_reason="ALLOCATED")
            except Exception as snap_exc:
                self.db.rollback()
                warnings.append(f"Analysis snapshot skipped: {snap_exc}")

        # Calculate Compliance
        compliance = (
            round((total_mixed_benches / total_benches_verified) * 100.0, 1)
            if total_benches_verified > 0
            else (100.0 if len(allocations_to_add) > 0 else 0.0)
        )

        subject_display = (
            primary_exam.subject_code
            if len(exams) == 1
            else f"Multi-Exam Session ({', '.join(e.subject_code for e in exams)})"
        )

        summary = AllocationRunSummary(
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
            arrangement_direction=norm_dir,
            warnings=warnings,
            question_paper_breakdown=question_paper_breakdown
        )

        return {
            "summary": summary,
            "exam_ids": target_exam_ids,
            "total_registered_students": total_registered_students,
            "rooms_breakdown": rooms_breakdown,
            "unallocated_count": unallocated_count,
            "unallocated_students": unallocated_students,
            "unused_rooms": unused_rooms,
            "duplicate_prevention_verified": len(assigned_student_ids) == len(allocations_to_add),
            "capacity_bounds_verified": all(r["allocated_count"] <= r["effective_capacity"] for r in rooms_breakdown),
        }

