"""SQLAlchemy ORM models for user-curated collections (lightboxes/boards).

A collection groups images across search sessions for review, client
sharing, or project organization — the "bulk storage" layer on top of the
searchable library.
"""
from __future__ import annotations

import uuid

from sqlalchemy import TIMESTAMP, Column, ForeignKey, Index, Text, UniqueConstraint
from sqlalchemy import text as sql_text
from sqlalchemy.dialects.postgresql import UUID

from app.models.building import Base


class Collection(Base):
    __tablename__ = "collections"

    id          = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    name        = Column(Text, nullable=False)
    description = Column(Text, nullable=True)
    owner       = Column(Text, nullable=False)   # studio user email
    created_at  = Column(TIMESTAMP(timezone=True), server_default=sql_text("NOW()"))


class CollectionItem(Base):
    __tablename__ = "collection_items"

    id            = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    collection_id = Column(
        UUID(as_uuid=True),
        ForeignKey("collections.id", ondelete="CASCADE"),
        nullable=False,
    )
    image_id      = Column(
        UUID(as_uuid=True),
        ForeignKey("images.id", ondelete="CASCADE"),
        nullable=False,
    )
    added_at      = Column(TIMESTAMP(timezone=True), server_default=sql_text("NOW()"))

    __table_args__ = (
        UniqueConstraint("collection_id", "image_id", name="uq_collection_image"),
        Index("ix_collection_items_collection_id", "collection_id"),
    )
