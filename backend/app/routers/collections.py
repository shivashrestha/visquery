"""Collections (boards/lightboxes) — group images across search sessions for
review, client sharing, or project organization. Owner-scoped to the Studio
user (X-Studio-Owner header, set by the frontend proxy after login).
"""
from __future__ import annotations

import uuid
from typing import Optional

import structlog
from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.deps import get_db
from app.models.collection import Collection, CollectionItem
from app.models.source import Image

logger = structlog.get_logger()

router = APIRouter(tags=["collections"])


def _owner(request: Request) -> str:
    owner = request.headers.get("X-Studio-Owner")
    if not owner:
        raise HTTPException(status_code=401, detail="Studio login required")
    return owner


class CollectionCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=200)
    description: Optional[str] = Field(default=None, max_length=1000)


class AddItemRequest(BaseModel):
    image_id: uuid.UUID


def _collection_summary(c: Collection, db: Session) -> dict:
    items = (
        db.query(CollectionItem)
        .filter(CollectionItem.collection_id == c.id)
        .order_by(CollectionItem.added_at.desc())
        .all()
    )
    cover_image_id = str(items[0].image_id) if items else None
    return {
        "id": str(c.id),
        "name": c.name,
        "description": c.description,
        "item_count": len(items),
        "cover_image_id": cover_image_id,
        "created_at": c.created_at.isoformat() if c.created_at else None,
    }


@router.get("/collections")
def list_collections(request: Request, db: Session = Depends(get_db)) -> dict:
    owner = _owner(request)
    rows = (
        db.query(Collection)
        .filter(Collection.owner == owner)
        .order_by(Collection.created_at.desc())
        .all()
    )
    return {"collections": [_collection_summary(c, db) for c in rows]}


@router.post("/collections")
def create_collection(
    payload: CollectionCreate, request: Request, db: Session = Depends(get_db)
) -> dict:
    owner = _owner(request)
    c = Collection(id=uuid.uuid4(), name=payload.name.strip(), description=payload.description, owner=owner)
    db.add(c)
    db.commit()
    db.refresh(c)
    return _collection_summary(c, db)


@router.delete("/collections/{collection_id}")
def delete_collection(collection_id: uuid.UUID, request: Request, db: Session = Depends(get_db)) -> dict:
    owner = _owner(request)
    c = db.query(Collection).filter(Collection.id == collection_id, Collection.owner == owner).first()
    if c is None:
        raise HTTPException(status_code=404, detail="Collection not found")
    db.delete(c)
    db.commit()
    return {"deleted": str(collection_id)}


@router.get("/collections/{collection_id}")
def get_collection(collection_id: uuid.UUID, request: Request, db: Session = Depends(get_db)) -> dict:
    owner = _owner(request)
    c = db.query(Collection).filter(Collection.id == collection_id, Collection.owner == owner).first()
    if c is None:
        raise HTTPException(status_code=404, detail="Collection not found")

    items = (
        db.query(CollectionItem)
        .filter(CollectionItem.collection_id == collection_id)
        .order_by(CollectionItem.added_at.desc())
        .all()
    )
    image_ids = [i.image_id for i in items]
    images = {img.id: img for img in db.query(Image).filter(Image.id.in_(image_ids)).all()} if image_ids else {}

    results = []
    for item in items:
        img = images.get(item.image_id)
        if img is None:
            continue
        results.append({
            "image_id": str(img.id),
            "score": 1.0,
            "building_id": None,
            "metadata": {
                "name": img.name,
                "description": img.description or img.caption,
                "materials": img.materials or [],
            },
            "source": {"url": img.source_url, "title": img.source_title, "license": img.license},
            "image_url": f"/images/{img.id}/raw",
            "image_metadata": img.metadata_json or {},
            "artifacts_json": img.artifacts_json or None,
            "tags": img.tags or [],
        })

    return {
        "id": str(c.id),
        "name": c.name,
        "description": c.description,
        "created_at": c.created_at.isoformat() if c.created_at else None,
        "items": results,
    }


@router.post("/collections/{collection_id}/items")
def add_item(collection_id: uuid.UUID, payload: AddItemRequest, request: Request, db: Session = Depends(get_db)) -> dict:
    owner = _owner(request)
    c = db.query(Collection).filter(Collection.id == collection_id, Collection.owner == owner).first()
    if c is None:
        raise HTTPException(status_code=404, detail="Collection not found")
    if db.query(Image.id).filter(Image.id == payload.image_id).first() is None:
        raise HTTPException(status_code=404, detail="Image not found")

    existing = (
        db.query(CollectionItem)
        .filter(CollectionItem.collection_id == collection_id, CollectionItem.image_id == payload.image_id)
        .first()
    )
    if existing is None:
        db.add(CollectionItem(id=uuid.uuid4(), collection_id=collection_id, image_id=payload.image_id))
        db.commit()
    return {"added": True}


@router.delete("/collections/{collection_id}/items/{image_id}")
def remove_item(collection_id: uuid.UUID, image_id: uuid.UUID, request: Request, db: Session = Depends(get_db)) -> dict:
    owner = _owner(request)
    c = db.query(Collection).filter(Collection.id == collection_id, Collection.owner == owner).first()
    if c is None:
        raise HTTPException(status_code=404, detail="Collection not found")
    db.query(CollectionItem).filter(
        CollectionItem.collection_id == collection_id, CollectionItem.image_id == image_id
    ).delete()
    db.commit()
    return {"removed": True}
