"""add summary column to doc_sources for auto-generated document insight

Revision ID: 0006_doc_summary
Revises: 0005_collections
Create Date: 2026-08-07
"""
from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "0006_doc_summary"
down_revision = "0005_collections"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("doc_sources", sa.Column("summary", sa.Text(), nullable=True))


def downgrade() -> None:
    op.drop_column("doc_sources", "summary")
