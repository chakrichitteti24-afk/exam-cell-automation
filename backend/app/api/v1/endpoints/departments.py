from typing import List
from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session
from sqlalchemy import select
from app.core.cache import ttl_get, ttl_set
from app.db.session import get_db
from app.api.deps import get_current_user
from app.models.user import User
from app.models.academic import Department
from app.schemas.student import DepartmentResponse

router = APIRouter()

@router.get("/", response_model=List[DepartmentResponse])
def list_departments(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    """
    List all academic departments (CSE, ECE, EEE, MECH, CIVIL).
    Requires authenticated user session.
    """
    cache_key = "read:departments:list"
    hit, cached = ttl_get(cache_key)
    if hit:
        return cached
    depts = db.execute(select(Department).order_by(Department.code)).scalars().all()
    result = [DepartmentResponse.model_validate(d, from_attributes=True) for d in depts]
    ttl_set(cache_key, result, ttl_seconds=60.0)
    return result
