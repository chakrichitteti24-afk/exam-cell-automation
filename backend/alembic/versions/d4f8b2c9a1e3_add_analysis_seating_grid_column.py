"""add_analysis_seating_grid_column

Revision ID: d4f8b2c9a1e3
Revises: c7e1a9d4f2b8
Create Date: 2026-12-25 08:13:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'd4f8b2c9a1e3'
down_revision: Union[str, Sequence[str], None] = 'c7e1a9d4f2b8'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Add seating_grid JSON text column to analysis_reports."""
    inspector = sa.inspect(op.get_bind())
    if 'analysis_reports' not in inspector.get_table_names():
        return
    cols = {c['name'] for c in inspector.get_columns('analysis_reports')}
    if 'seating_grid' not in cols:
        with op.batch_alter_table('analysis_reports', schema=None) as batch_op:
            batch_op.add_column(
                sa.Column('seating_grid', sa.Text(), nullable=False, server_default='[]')
            )


def downgrade() -> None:
    """Remove seating_grid column from analysis_reports."""
    inspector = sa.inspect(op.get_bind())
    if 'analysis_reports' not in inspector.get_table_names():
        return
    cols = {c['name'] for c in inspector.get_columns('analysis_reports')}
    if 'seating_grid' in cols:
        with op.batch_alter_table('analysis_reports', schema=None) as batch_op:
            batch_op.drop_column('seating_grid')
