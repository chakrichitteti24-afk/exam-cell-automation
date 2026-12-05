from typing import List, Literal, Optional, Union
from pydantic import BaseModel, ConfigDict, Field


class RoomBase(BaseModel):
    room_number: str = Field(..., min_length=1, max_length=50)
    block: str = Field("Block A", min_length=1, max_length=50)
    floor: Union[str, int] = "1st Floor"
    total_benches: int = Field(24, gt=0, le=100)
    seats_per_bench: int = Field(2, ge=1, le=4)
    capacity: int = Field(48, ge=1, le=400)
    status: str = "AVAILABLE"


class RoomCreate(RoomBase):
    status: Literal["AVAILABLE", "MAINTENANCE", "UNAVAILABLE"] = "AVAILABLE"


class RoomUpdate(BaseModel):
    block: Optional[str] = Field(None, min_length=1, max_length=50)
    floor: Optional[Union[str, int]] = None
    total_benches: Optional[int] = Field(None, gt=0, le=100)
    seats_per_bench: Optional[int] = Field(None, ge=1, le=4)
    status: Optional[Literal["AVAILABLE", "MAINTENANCE", "UNAVAILABLE"]] = None

class SeatInfo(BaseModel):
    id: int
    seat_number: int
    seat_label: str
    student_roll: Optional[str] = None
    student_name: Optional[str] = None
    department_code: Optional[str] = None

class BenchInfo(BaseModel):
    id: int
    bench_number: int
    row_index: int
    col_index: int
    seat1: Optional[SeatInfo] = None
    seat2: Optional[SeatInfo] = None

class RoomResponse(RoomBase):
    id: int
    benches_count: int = 24

    model_config = ConfigDict(from_attributes=True)

class RoomLayoutResponse(RoomResponse):
    benches: List[BenchInfo] = []

class RoomBatchDeleteRequest(BaseModel):
    room_ids: List[int]

class RoomBatchDeleteResponse(BaseModel):
    message: str
    deleted_count: int
    deleted_ids: List[int]
