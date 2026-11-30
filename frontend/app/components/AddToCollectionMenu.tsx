'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Bookmark, Check, Loader2, Plus } from 'lucide-react';
import { addToCollection, createCollection, listCollections, type CollectionSummary } from '@/lib/api';

interface AddToCollectionMenuProps {
  imageId: string;
}

/** Studio-only "Add to collection" button — small popover, create-or-pick. */
export default function AddToCollectionMenu({ imageId }: AddToCollectionMenuProps) {
  const [open, setOpen] = useState(false);
  const [collections, setCollections] = useState<CollectionSummary[] | null>(null);
  const [added, setAdded] = useState<Set<string>>(new Set());
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function onDocClick(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  const load = useCallback(() => {
    listCollections().then(setCollections).catch(() => setCollections([]));
  }, []);

  useEffect(() => { if (open && collections === null) load(); }, [open, collections, load]);

  const handleAdd = useCallback(async (collectionId: string) => {
    setBusy(true);
    try {
      await addToCollection(collectionId, imageId);
      setAdded((prev) => new Set(prev).add(collectionId));
    } catch { /* keep menu open, user can retry */ }
    setBusy(false);
  }, [imageId]);

  const handleCreate = useCallback(async () => {
    const name = newName.trim();
    if (!name) return;
    setBusy(true);
    try {
      const c = await createCollection(name);
      await addToCollection(c.id, imageId);
      setAdded((prev) => new Set(prev).add(c.id));
      setCollections((prev) => [c, ...(prev ?? [])]);
      setNewName('');
      setCreating(false);
    } catch { /* leave form open */ }
    setBusy(false);
  }, [newName, imageId]);

  return (
    <div ref={ref} style={{ position: 'relative', display: 'inline-block' }}>
      <motion.button
        className="btn-ghost"
        onClick={() => setOpen((o) => !o)}
        whileTap={{ scale: 0.92 }}
        title="Add to a collection"
      >
        <Bookmark size={12} /> Collection
      </motion.button>
      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.15 }}
            style={{
              position: 'absolute', top: 'calc(100% + 6px)', left: 0, zIndex: 60,
              minWidth: 220, background: 'var(--paper)', border: '1px solid var(--line)',
              borderRadius: 'var(--r)', boxShadow: '0 8px 24px rgba(0,0,0,0.12)', padding: 6,
            }}
          >
            {collections === null && (
              <div style={{ padding: 10, fontFamily: 'var(--mono)', fontSize: 11, color: 'var(--ink-muted)' }}>
                <Loader2 size={12} className="vqs-spin" /> Loading…
              </div>
            )}
            {collections !== null && collections.length === 0 && !creating && (
              <p style={{ padding: '6px 8px', fontFamily: 'var(--mono)', fontSize: 11, color: 'var(--ink-muted)' }}>
                No collections yet.
              </p>
            )}
            {collections?.map((c) => (
              <button
                key={c.id}
                onClick={() => handleAdd(c.id)}
                disabled={busy}
                style={{
                  display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%',
                  padding: '6px 8px', background: 'none', border: 'none', textAlign: 'left', cursor: 'pointer',
                  fontFamily: 'var(--mono)', fontSize: 12, borderRadius: 4,
                }}
              >
                <span>{c.name} <span style={{ color: 'var(--ink-faint)' }}>({c.item_count})</span></span>
                {added.has(c.id) && <Check size={13} color="var(--accent)" />}
              </button>
            ))}
            <div style={{ borderTop: '1px solid var(--line)', marginTop: 4, paddingTop: 6 }}>
              {creating ? (
                <div style={{ display: 'flex', gap: 4, padding: '0 4px' }}>
                  <input
                    autoFocus
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && handleCreate()}
                    placeholder="Collection name"
                    style={{
                      flex: 1, fontFamily: 'var(--mono)', fontSize: 12, padding: '5px 7px',
                      border: '1px solid var(--line)', borderRadius: 4, background: 'var(--bg)',
                    }}
                  />
                  <button className="btn-ghost" onClick={handleCreate} disabled={busy || !newName.trim()}>Add</button>
                </div>
              ) : (
                <button
                  onClick={() => setCreating(true)}
                  style={{
                    display: 'flex', alignItems: 'center', gap: 6, width: '100%', padding: '6px 8px',
                    background: 'none', border: 'none', textAlign: 'left', cursor: 'pointer',
                    fontFamily: 'var(--mono)', fontSize: 12, color: 'var(--accent)',
                  }}
                >
                  <Plus size={13} /> New collection
                </button>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
