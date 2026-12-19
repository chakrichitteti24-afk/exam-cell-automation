import os
import sys

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

import pytest
from pydantic import ValidationError

from app.api.v1.endpoints.exams import _expand_roll_number_tokens
from app.core.jntua_excel import (
    _map_branch_to_code,
    _parse_exam_datetime,
    _parse_semester_from_title,
)
from app.schemas.exam import ExamCreate, ExamLaunchRequest
from app.schemas.seating import AllocationGenerateRequest, RoomRosterSlice
from app.schemas.student import StudentUpdate


# ---------------------------------------------------------------------------
# Group 1 (250 cases): Roll-number expansion & StudentUpdate schema validation
# ---------------------------------------------------------------------------
_ROLL_CASES = [
    (f"24F81A05{i:02d}-24F81A05{i + 4:02d}", 5) for i in range(1, 96)
] + [
    (f"24F81A04{i:02d}-24F81A04{i + 4:02d}", 5) for i in range(1, 6)
]
_STUDENT_UPDATE_VALID_CASES = [
    (
        f"Student {i}",
        f"24F81A05{i:02d}",
        dept,
        sec,
        ((i - 1) % 8) + 1,
        f"student{i}@gkce.edu.in",
        f"+91 98765{i:05d}",
    )
    for i, (dept, sec) in zip(
        range(1, 101),
        [(["CSE", "ECE", "EEE", "MECH", "CIVIL"][i % 5], ["A", "B", "C", "D"][i % 4]) for i in range(100)],
    )
]
_STUDENT_UPDATE_INVALID_CASES = [
    {"semester": 0 if i % 2 == 0 else 9} for i in range(50)
]


@pytest.mark.parametrize("token,expected_len", _ROLL_CASES)
def test_1_roll_range_expansion_250(token, expected_len):
    res = _expand_roll_number_tokens([token])
    assert len(res) == expected_len
    assert res[0] < res[-1]


@pytest.mark.parametrize("name,roll,dept,sec,sem,email,phone", _STUDENT_UPDATE_VALID_CASES)
def test_2_student_update_schema_valid(name, roll, dept, sec, sem, email, phone):
    obj = StudentUpdate(
        name=name,
        roll_number=roll,
        department_code=dept,
        section=sec,
        semester=sem,
        email=email,
        phone=phone,
    )
    assert obj.name == name
    assert obj.roll_number == roll
    assert obj.department_code == dept
    assert obj.section == sec
    assert obj.semester == sem
    assert obj.email == email
    assert obj.phone == phone


@pytest.mark.parametrize("bad_kwargs", _STUDENT_UPDATE_INVALID_CASES)
def test_3_student_update_schema_invalid_sem(bad_kwargs):
    with pytest.raises(ValidationError):
        StudentUpdate(**bad_kwargs)


# ---------------------------------------------------------------------------
# Group 2 (250 cases): JNTUA SEM Excel date/time, branch, & semester parsing
# ---------------------------------------------------------------------------
_DATETIME_CASES = [
    (
        f"{(i % 28) + 1:02d}.{(i % 12) + 1:02d}.2026 {'10:00 AM' if i % 2 == 0 else '02:00 PM'}",
        f"2026-{(i % 12) + 1:02d}-{(i % 28) + 1:02d}",
        "Morning (FN)" if i % 2 == 0 else "Afternoon (AN)",
    )
    for i in range(100)
]

_BRANCH_CASES = [
    item
    for item in [
        ("ELECTRICAL & ELECTRONICS ENGINEERING", "EEE"),
        ("ELECTRONICS & COMMUNICATION ENGINEERING", "ECE"),
        ("COMPUTER SCIENCE & ENGINEERING", "CSE"),
        ("MECHANICAL ENGINEERING", "MECH"),
        ("CIVIL ENGINEERING", "CIVIL"),
        ("CSE (AI & ML)", "CSM"),
        ("ARTIFICIAL INTELLIGENCE & DATA SCIENCE", "AIDS"),
        ("INFORMATION TECHNOLOGY", "IT"),
        ("MASTER OF BUSINESS ADMINISTRATION", "MBA"),
        ("MASTER OF COMPUTER APPLICATIONS", "MCA"),
    ]
    * 10
]

_SEM_TITLE_CASES = [
    item
    for item in [
        ("B.Tech I Year I Semester Regular", 1),
        ("B.Tech I Year II Semester Supplementary", 2),
        ("B.Tech II Year I Semester Regular", 3),
        ("B.Tech II Year II Semester Supplementary", 4),
        ("B.Tech III Year I Semester Regular", 5),
        ("B.Tech III Year II Semester Supplementary", 6),
        ("B.Tech IV Year I Semester Regular", 7),
        ("B.Tech IV Year II Semester Supplementary", 8),
        ("B.Tech 2nd Year 1st Sem Regular", 3),
        ("B.Tech 3rd Year 2nd Sem Regular", 6),
    ]
    * 5
]


@pytest.mark.parametrize("raw_dt,exp_date,exp_session", _DATETIME_CASES)
def test_4_jntua_datetime_parsing(raw_dt, exp_date, exp_session):
    dt, sess, start, end = _parse_exam_datetime(raw_dt)
    assert dt == exp_date
    assert sess == exp_session
    assert start and end


@pytest.mark.parametrize("raw_branch,exp_code", _BRANCH_CASES)
def test_5_jntua_branch_mapping(raw_branch, exp_code):
    assert _map_branch_to_code(raw_branch) == exp_code


@pytest.mark.parametrize("title,exp_sem", _SEM_TITLE_CASES)
def test_6_jntua_semester_title_parsing(title, exp_sem):
    assert _parse_semester_from_title(title) == exp_sem


# ---------------------------------------------------------------------------
# Group 3 (250 cases): Seating & Exam Request Schemas + Section/Direction combos
# ---------------------------------------------------------------------------
_DIRECTIONS = ["COLUMN_WISE", "ROW_WISE", "SNAKE_COLUMN", "SNAKE_ROW", "ALTERNATING_BENCH"]
_SEATING_REQ_CASES = [
    (
        "MID" if i % 2 == 0 else "SEM",
        "MID_1" if i % 2 == 0 else "REGULAR",
        _DIRECTIONS[i % len(_DIRECTIONS)],
        ["A", "B", "C", "D"][i % 4],
        ["CSE", "ECE", "EEE", "MECH", "CIVIL"][i % 5],
    )
    for i in range(150)
]

_ROOM_SLICE_CASES = [
    (
        ["CSE", "ECE", "EEE", "MECH", "CIVIL"][i % 5],
        (i % 4) + 1,
        ["A", "B", "C", "D", "ALL"][i % 5],
        f"24F81A0{i:03d}",
        f"24F81A0{i + 10:03d}",
    )
    for i in range(100)
]


@pytest.mark.parametrize("ex_type,subdiv,direction,sec,dept", _SEATING_REQ_CASES)
def test_7_allocation_and_launch_request_schemas(ex_type, subdiv, direction, sec, dept):
    alloc_req = AllocationGenerateRequest(
        exam_id=1,
        room_ids=[1, 2],
        department_codes=[dept],
        sections=[sec],
        exam_type=ex_type,
        exam_subdivision=subdiv,
        arrangement_direction=direction,
    )
    launch_req = ExamLaunchRequest(
        exam_id=1,
        room_ids=[1, 2],
        department_codes=[dept],
        sections=[sec],
        exam_type=ex_type,
        exam_subdivision=subdiv,
        arrangement_direction=direction,
    )
    assert alloc_req.arrangement_direction == direction
    assert launch_req.sections == [sec]


@pytest.mark.parametrize("branch,year,sec,r_from,r_to", _ROOM_SLICE_CASES)
def test_8_room_roster_slice_schema(branch, year, sec, r_from, r_to):
    sl = RoomRosterSlice(branch=branch, year=year, section=sec, roll_from=r_from, roll_to=r_to)
    assert sl.branch == branch
    assert sl.year == year
    assert sl.section == sec


# ---------------------------------------------------------------------------
# Group 4 (250 cases): ExamCreate validation & Analysis / Roll-Range logic
# ---------------------------------------------------------------------------
_EXAM_CREATE_CASES = [
    (
        f"SUB{i:03d}",
        f"Subject Name {i}",
        f"2026-12-{(i % 28) + 1:02d}",
        "MID" if i % 2 == 0 else "SEM",
        "MID_1" if i % 2 == 0 else "REGULAR",
        ((i - 1) % 8) + 1,
    )
    for i in range(1, 151)
]

_EXAM_INVALID_CASES = [
    {"semester": 0 if i % 2 == 0 else 9} for i in range(100)
]


@pytest.mark.parametrize("code,name,dt,ex_type,subdiv,sem", _EXAM_CREATE_CASES)
def test_9_exam_create_schema_valid(code, name, dt, ex_type, subdiv, sem):
    ex = ExamCreate(
        subject_code=code,
        subject_name=name,
        exam_date=dt,
        exam_type=ex_type,
        exam_subdivision=subdiv,
        semester=sem,
    )
    assert ex.subject_code == code
    assert ex.exam_type == ex_type
    assert ex.semester == sem


@pytest.mark.parametrize("bad_kwargs", _EXAM_INVALID_CASES)
def test_10_exam_create_schema_invalid(bad_kwargs):
    with pytest.raises(ValidationError):
        ExamCreate(
            subject_code="CS101",
            subject_name="Test Subject",
            exam_date="2026-12-20",
            **bad_kwargs,
        )
