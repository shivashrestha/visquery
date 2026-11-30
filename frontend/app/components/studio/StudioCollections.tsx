'use client';

import { useCallback, useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { ArrowLeft, FolderPlus, Loader2, Trash2, X } from 'lucide-react';
import {
  createCollection, deleteCollection, getCollection, listCollections, removeFromCollection,
  type CollectionSummary,
} from '@/lib/api';
import type { SearchResultItem } from '@/lib/types';

interface StudioCollectionsProps {
  onOpen: (item: SearchResultItem) => void;
}

export default function StudioCollections({ onOpen }: StudioCollectionsProps) {
  const [collections, setCollections] = useState<CollectionSummary[] | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [activeItems, setActiveItems] = useState<SearchResultItem[] | null>(null);
  const [activeName, setActiveName] = useState('');
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    listCollections().then(setCollections).catch(() => setCollections([]));
  }, []);

  useEffect(() => { load(); }, [load]);

  const openCollection = useCallback((id: string, name: string) => {
    setActiveId(id);
    setActiveName(name);
    setActiveItems(null);
    getCollection(id).then((c) => setActiveItems(c.items)).catch(() => setActiveItems([]));
  }, []);

  const handleCreate = useCallback(async () => {
    const name = newName.trim();
    if (!name) return;
    setBusy(true);
    try {
      await createCollection(name);
      setNewName('');
      setCreating(false);
      load();
    } finally {
      setBusy(false);
    }
  }, [newName, load]);

  const handleDeleteCollection = useCallback(async (id: string) => {
    if (!window.confirm('Delete this collection? Images stay in your library.')) return;
    await deleteCollection(id);
    if (activeId === id) { setActiveId(null); setActiveItems(null); }
    load();
  }, [activeId, load]);

  const handleRemoveItem = useCallback(async (imageId: string) => {
    if (!activeId) return;
    await removeFromCollection(activeId, imageId);
    setActiveItems((prev) => (prev ? prev.filter((i) => i.image_id !== imageId) : prev));
    setCollections((prev) =>
      prev ? prev.map((c) => (c.id === activeId ? { ...c, item_count: Math.max(0, c.item_count - 1) } : c)) : prev,
    );
  }, [activeId]);

  if (activeId) {
    return (
      <div className="vqs-page">
        <button className="vqs-btn vqs-btn--ghost" onClick={() => { setActiveId(null); setActiveItems(null); }}>
          <ArrowLeft size={14} /> Collections
        </button>
        <h1 className="vqs-serif vqs-hero-h1 vqs-rise" style={{ marginTop: 16 }}>{activeName}</h1>
        <p className="vqs-hero-sub vqs-rise">
          {activeItems === null ? 'Loading…' : `${activeItems.length} image${activeItems.length === 1 ? '' : 's'}`}
        </p>

        {activeItems === null && (
          <div style={{ padding: '60px 0', textAlign: 'center' }}>
            <Loader2 size={20} className="vqs-spin" />
          </div>
        )}

        {activeItems !== null && activeItems.length === 0 && (
          <p style={{ fontFamily: 'var(--mono)', fontSize: 12, color: 'var(--ink-muted)', marginTop: 24 }}>
            No images yet. Open any image and use &ldquo;Collection&rdquo; to add it here.
          </p>
        )}

        {activeItems && activeItems.length > 0 && (
          <div className="masonry-grid" style={{ marginTop: 24 }}>
            {activeItems.map((item, i) => (
              <motion.article
                key={item.image_id}
                className="pin-card"
                onClick={() => onOpen(item)}
                tabIndex={0}
                role="button"
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen(item); } }}
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
              >
                <div className="pin-img">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={item.image_url} alt="" loading="lazy" style={{ width: '100%', height: 'auto', display: 'block' }} />
                  <div className="card-corners" aria-hidden="true">
                    <span /><span /><span /><span />
                  </div>
                  <span className="pin-plate-num">No.{String(i + 1).padStart(3, '0')}</span>
                  <button
                    className="card-fav pin-fav on"
                    onClick={(e) => { e.stopPropagation(); handleRemoveItem(item.image_id); }}
                    aria-label="Remove from collection"
                    title="Remove from collection"
                  >
                    <X size={13} />
                  </button>
                </div>
              </motion.article>
            ))}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="vqs-page">
      <p className="vqs-eyebrow vqs-rise">Boards</p>
      <h1 className="vqs-serif vqs-hero-h1 vqs-rise">Collections</h1>
      <p className="vqs-hero-sub vqs-rise">
        Group images across searches into a board — for a project, a client review, or a moodboard.
      </p>

      <div className="vqs-cta-row vqs-rise">
        {creating ? (
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <input
              autoFocus
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleCreate()}
              placeholder="Collection name"
              style={{
                fontFamily: 'var(--mono)', fontSize: 13, padding: '8px 10px',
                border: '1px solid var(--line)', borderRadius: 'var(--r)', background: 'var(--bg)', minWidth: 220,
              }}
            />
            <button className="vqs-btn vqs-btn--primary" onClick={handleCreate} disabled={busy || !newName.trim()}>
              Create
            </button>
            <button className="vqs-btn vqs-btn--ghost" onClick={() => { setCreating(false); setNewName(''); }}>Cancel</button>
          </div>
        ) : (
          <button className="vqs-btn vqs-btn--primary" onClick={() => setCreating(true)}>
            <FolderPlus size={16} /> New collection
          </button>
        )}
      </div>

      {collections === null && (
        <div style={{ padding: '60px 0', textAlign: 'center' }}>
          <Loader2 size={20} className="vqs-spin" />
        </div>
      )}

      {collections !== null && collections.length === 0 && (
        <p style={{ fontFamily: 'var(--mono)', fontSize: 12, color: 'var(--ink-muted)', marginTop: 24 }}>
          No collections yet — create one, or add an image to a new collection from its detail view.
        </p>
      )}

      {collections && collections.length > 0 && (
        <div className="vqs-action-grid" style={{ marginTop: 24 }}>
          {collections.map((c) => (
            <div key={c.id} className="vqs-action vqs-rise" style={{ position: 'relative', cursor: 'pointer' }}>
              <button
                onClick={() => openCollection(c.id, c.name)}
                style={{
                  all: 'unset', display: 'flex', alignItems: 'center', gap: 'inherit',
                  width: '100%', cursor: 'pointer',
                }}
              >
                <span className="vqs-action-ico"><FolderPlus size={19} /></span>
                <span className="vqs-action-body">
                  <span className="vqs-action-title">{c.name}</span>
                  <span className="vqs-action-desc">{c.item_count} image{c.item_count === 1 ? '' : 's'}</span>
                </span>
              </button>
              <button
                onClick={() => handleDeleteCollection(c.id)}
                title="Delete collection"
                className="btn-ghost"
                style={{ position: 'absolute', top: 10, right: 10 }}
              >
                <Trash2 size={12} />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
