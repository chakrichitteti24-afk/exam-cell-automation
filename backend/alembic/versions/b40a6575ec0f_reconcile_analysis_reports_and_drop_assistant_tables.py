"""reconcile_analysis_reports_and_drop_assistant_tables

Revision ID: b40a6575ec0f
Revises: 3ddca12c1a7e
Create Date: 2026-12-20 17:45:50.794075

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'b40a6575ec0f'
down_revision: Union[str, Sequence[str], None] = '3ddca12c1a7e'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    existing_tables = set(sa.inspect(op.get_bind()).get_table_names())

    if 'analysis_reports' not in existing_tables:
        op.create_table(
            'analysis_reports',
            sa.Column('id', sa.Integer(), nullable=False),
            sa.Column('exam_type', sa.String(length=20), nullable=False),
            sa.Column('exam_subdivision', sa.String(length=30), nullable=False),
            sa.Column('exam_id', sa.Integer(), nullable=True),
            sa.Column('subject_code', sa.String(length=50), nullable=False),
            sa.Column('subject_name', sa.String(length=255), nullable=False),
            sa.Column('exam_date', sa.String(length=50), nullable=False),
            sa.Column('session', sa.String(length=50), nullable=False),
            sa.Column('start_time', sa.String(length=50), nullable=False),
            sa.Column('end_time', sa.String(length=50), nullable=False),
            sa.Column('room_id', sa.Integer(), nullable=False),
            sa.Column('room_number', sa.String(length=50), nullable=False),
            sa.Column('block', sa.String(length=100), nullable=False),
            sa.Column('student_count', sa.Integer(), nullable=False),
            sa.Column('invigilator_name', sa.String(length=255), nullable=False),
            sa.Column('invigilator_faculty_id', sa.String(length=50), nullable=False),
            sa.Column('department_breakdown', sa.Text(), nullable=False),
            sa.Column('roll_ranges', sa.Text(), nullable=False),
            sa.Column('reset_reason', sa.String(length=50), nullable=False),
            sa.Column('archived_at', sa.DateTime(), nullable=False),
            sa.PrimaryKeyConstraint('id'),
        )
        with op.batch_alter_table('analysis_reports', schema=None) as batch_op:
            batch_op.create_index('ix_analysis_exam_room', ['exam_id', 'room_id'], unique=False)
            batch_op.create_index('ix_analysis_type_date', ['exam_type', 'exam_date'], unique=False)
            batch_op.create_index(batch_op.f('ix_analysis_reports_archived_at'), ['archived_at'], unique=False)
            batch_op.create_index(batch_op.f('ix_analysis_reports_exam_date'), ['exam_date'], unique=False)
            batch_op.create_index(batch_op.f('ix_analysis_reports_exam_id'), ['exam_id'], unique=False)
            batch_op.create_index(batch_op.f('ix_analysis_reports_exam_type'), ['exam_type'], unique=False)
            batch_op.create_index(batch_op.f('ix_analysis_reports_id'), ['id'], unique=False)
            batch_op.create_index(batch_op.f('ix_analysis_reports_room_id'), ['room_id'], unique=False)

    if 'assistant_proposals' in existing_tables:
        op.drop_table('assistant_proposals')

    if 'audit_logs' in existing_tables:
        op.drop_table('audit_logs')


def downgrade() -> None:
    """Downgrade schema."""
    existing_tables = set(sa.inspect(op.get_bind()).get_table_names())

    if 'analysis_reports' in existing_tables:
        op.drop_table('analysis_reports')

    if 'assistant_proposals' not in existing_tables:
        op.create_table(
            'assistant_proposals',
            sa.Column('id', sa.Integer(), nullable=False),
            sa.Column('proposal_token', sa.String(length=64), nullable=False),
            sa.Column('user_id', sa.Integer(), nullable=False),
            sa.Column('action_type', sa.String(length=80), nullable=False),
            sa.Column('title', sa.String(length=255), nullable=False),
            sa.Column('description', sa.Text(), nullable=False),
            sa.Column('payload_json', sa.Text(), nullable=False),
            sa.Column('preview_json', sa.Text(), nullable=False),
            sa.Column('status', sa.String(length=32), nullable=False),
            sa.Column('created_at', sa.DateTime(), nullable=False),
            sa.Column('resolved_at', sa.DateTime(), nullable=True),
            sa.ForeignKeyConstraint(['user_id'], ['users.id'], ondelete='CASCADE'),
            sa.PrimaryKeyConstraint('id'),
        )
        with op.batch_alter_table('assistant_proposals', schema=None) as batch_op:
            batch_op.create_index(batch_op.f('ix_assistant_proposals_created_at'), ['created_at'], unique=False)
            batch_op.create_index(batch_op.f('ix_assistant_proposals_id'), ['id'], unique=False)
            batch_op.create_index(batch_op.f('ix_assistant_proposals_proposal_token'), ['proposal_token'], unique=True)
            batch_op.create_index(batch_op.f('ix_assistant_proposals_status'), ['status'], unique=False)
            batch_op.create_index(batch_op.f('ix_assistant_proposals_user_id'), ['user_id'], unique=False)

    if 'audit_logs' not in existing_tables:
        op.create_table(
            'audit_logs',
            sa.Column('id', sa.Integer(), nullable=False),
            sa.Column('user_id', sa.Integer(), nullable=True),
            sa.Column('actor_identifier', sa.String(length=255), nullable=False),
            sa.Column('actor_role', sa.String(length=50), nullable=False),
            sa.Column('source', sa.String(length=50), nullable=False),
            sa.Column('action', sa.String(length=100), nullable=False),
            sa.Column('target_type', sa.String(length=50), nullable=True),
            sa.Column('target_id', sa.String(length=100), nullable=True),
            sa.Column('details_json', sa.Text(), nullable=False),
            sa.Column('status', sa.String(length=50), nullable=False),
            sa.Column('created_at', sa.DateTime(), nullable=False),
            sa.ForeignKeyConstraint(['user_id'], ['users.id'], ondelete='SET NULL'),
            sa.PrimaryKeyConstraint('id'),
        )
        with op.batch_alter_table('audit_logs', schema=None) as batch_op:
            batch_op.create_index(batch_op.f('ix_audit_logs_action'), ['action'], unique=False)
            batch_op.create_index(batch_op.f('ix_audit_logs_created_at'), ['created_at'], unique=False)
            batch_op.create_index(batch_op.f('ix_audit_logs_id'), ['id'], unique=False)
            batch_op.create_index(batch_op.f('ix_audit_logs_user_id'), ['user_id'], unique=False)
