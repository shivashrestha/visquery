'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { LayoutGrid, List, ArrowUpDown, RefreshCw, Heart, CheckSquare, Square, Trash2, Loader2, X } from 'lucide-react';
import type { SearchResultItem, FilterState } from '@/lib/types';
import type { LibraryResponse } from '@/lib/api';
import { listImages } from '@/lib/api';
import RowCard from './RowCard';
import FilterSidebar from './FilterSidebar';

interface PinterestCardProps {
  result: SearchResultItem;
  onClick: (r: SearchResultItem) => void;
  onFav: (r: SearchResultItem) => void;
  fav: boolean;
  index: number;
  selectable?: boolean;
  selected?: boolean;
  onToggleSelect?: (id: string) => void;
}

function PinterestCard({ result, onClick, onFav, fav, index, selectable, selected, onToggleSelect }: PinterestCardProps) {
  const { metadata, source } = result;
  const title = source.title || metadata.architect;
  const [imgSrc, setImgSrc] = useState(result.image_url);
  const retryCount = useRef(0);
  const scrimTags = (result.tags ?? []).slice(0, 3);

  const handleImgError = useCallback(() => {
    if (retryCount.current < 3 && result.image_url) {
      retryCount.current += 1;
      const delay = retryCount.current * 3000;
      setTimeout(() => {
        setImgSrc(`${result.image_url}?r=${retryCount.current}`);
      }, delay);
    }
  }, [result.image_url]);

  return (
    <motion.article
      className={`pin-card${selected ? ' is-selected' : ''}`}
      onClick={() => (selectable ? onToggleSelect?.(result.image_id) : onClick(result))}
      tabIndex={0}
      role="button"
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          selectable ? onToggleSelect?.(result.image_id) : onClick(result);
        }
      }}
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.4, delay: Math.min(index * 0.03, 0.3), ease: [0.22, 0.61, 0.36, 1] }}
    >
      <div className="pin-img">
        {imgSrc ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={imgSrc}
            alt={metadata.architect ?? ''}
            loading="lazy"
            decoding="async"
            sizes="(max-width: 500px) 100vw, (max-width: 800px) 50vw, (max-width: 1200px) 33vw, 25vw"
            style={{ width: '100%', height: 'auto', display: 'block' }}
            onError={handleImgError}
          />
        ) : (
          <div style={{ aspectRatio: '4/3', background: 'var(--bg-soft)' }} />
        )}

        <div className="card-corners" aria-hidden="true">
          <span /><span /><span /><span />
        </div>

        <span className="pin-plate-num">No.{String(index + 1).padStart(3, '0')}</span>

        {scrimTags.length > 0 && (
          <div className="pin-scrim">
            <div className="pin-scrim-tags">
              {scrimTags.map((t) => (
                <span key={t} className="pin-scrim-tag">{t.replace(/_/g, ' ')}</span>
              ))}
            </div>
          </div>
        )}

        {selectable ? (
          <button
            className={`card-fav pin-fav${selected ? ' on' : ''}`}
            style={{ left: 8, right: 'auto' }}
            onClick={(e) => { e.stopPropagation(); onToggleSelect?.(result.image_id); }}
            aria-label={selected ? 'Deselect' : 'Select'}
          >
            {selected ? <CheckSquare size={13} /> : <Square size={13} />}
          </button>
        ) : (
          <motion.button
            className={`card-fav pin-fav${fav ? ' on' : ''}`}
            onClick={(e) => { e.stopPropagation(); onFav(result); }}
            whileTap={{ scale: 0.85 }}
            animate={fav ? { scale: [1, 1.28, 1] } : { scale: 1 }}
            transition={{ duration: 0.3 }}
          >
            <Heart size={13} fill={fav ? 'currentColor' : 'none'} />
          </motion.button>
        )}
      </div>
      <div className="pin-meta">
        {title && <p className="pin-title">{title}</p>}
        {(metadata.location_city || metadata.location_country) && (
          <p className="pin-sub">
            {[metadata.location_city, metadata.location_country].filter(Boolean).join(', ')}
            {metadata.year_built ? ` · ${metadata.year_built}` : ''}
          </p>
        )}
        {(() => {
          const desc = metadata.description || result.explanation;
          return desc ? (
            <p className="card-desc">{desc.length > 100 ? desc.slice(0, 100).trimEnd() + '…' : desc}</p>
          ) : null;
        })()}
        {result.tags && result.tags.length > 0 && (
          <div className="card-tags" style={{ marginTop: 4 }}>
            {result.tags.slice(0, 3).map((t) => (
              <span key={t} className="card-tag">{t}</span>
            ))}
          </div>
        )}
      </div>
    </motion.article>
  );
}

type SortKey = 'created_at_desc' | 'created_at_asc' | 'year_desc' | 'year_asc';

const SORT_LABELS: Record<SortKey, string> = {
  created_at_desc: 'Newest added',
  created_at_asc: 'Oldest added',
  year_desc: 'Year ↓',
  year_asc: 'Year ↑',
};

const PAGE_SIZE = 40;

/** Drives the grid from an externally-owned result set (live search) instead
 *  of this component's own listImages() paging — same grid, same filters,
 *  same select/bulk-delete, different data source. Used by Studio's unified
 *  Images workspace so Library and Search never have to be two screens. */
interface ExternalSource {
  items: SearchResultItem[];
  total: number;
  loading: boolean;
  label: string;
  emptyTitle: string;
  emptyHint: string;
  hasMore?: boolean;
  onLoadMore?: () => void;
  /** Return to plain library browsing (clears the active search/filter). */
  onClear?: () => void;
}

interface LibraryViewProps {
  onOpen: (item: SearchResultItem) => void;
  favs: Record<string, boolean>;
  onFav: (item: SearchResultItem) => void;
  apiEndpoint?: string;
  /** Studio-only: enables checkbox multi-select + bulk delete toolbar. */
  selectable?: boolean;
  onBulkDelete?: (imageIds: string[]) => Promise<void>;
  external?: ExternalSource;
}

function SkeletonGrid() {
  return (
    <div className="grid" style={{ opacity: 0.6 }}>
      {Array.from({ length: 8 }).map((_, i) => (
        <div key={i} className="skeleton-card">
          <div className="card-img" style={{ aspectRatio: '4/3', borderRadius: 'var(--r)' }} />
          <div className="skeleton-line" style={{ width: '70%' }} />
          <div className="skeleton-line short" />
        </div>
      ))}
    </div>
  );
}

export default function LibraryView({
  onOpen, favs, onFav, apiEndpoint = '/api/images', selectable = false, onBulkDelete, external,
}: LibraryViewProps) {
  const [ownItems, setItems] = useState<SearchResultItem[]>([]);
  const [ownTotal, setTotal] = useState(0);
  const [skip, setSkip] = useState(0);
  const [sort, setSort] = useState<SortKey>('created_at_desc');
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<'grid' | 'list'>('grid');
  const [sortOpen, setSortOpen] = useState(false);
  const [selectMode, setSelectMode] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [deleting, setDeleting] = useState(false);

  const toggleSelect = useCallback((id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }, []);

  const exitSelectMode = useCallback(() => {
    setSelectMode(false);
    setSelected(new Set());
  }, []);

  const handleBulkDelete = useCallback(async () => {
    if (!onBulkDelete || selected.size === 0) return;
    if (!window.confirm(`Delete ${selected.size} image${selected.size === 1 ? '' : 's'} from the library? This cannot be undone.`)) return;
    setDeleting(true);
    try {
      const ids = Array.from(selected);
      await onBulkDelete(ids);
      if (!external) {
        setItems((prev) => prev.filter((i) => !selected.has(i.image_id)));
        setTotal((t) => Math.max(0, t - ids.length));
      }
      exitSelectMode();
    } catch {
      /* leave selection intact so the user can retry */
    } finally {
      setDeleting(false);
    }
  }, [onBulkDelete, selected, exitSelectMode, external]);
  const [filters, setFilters] = useState<FilterState>({
    period: [1900, 2030],
    typology: [],
    material: [],
    structural_system: [],
    climate_zone: [],
    style: [],
    color: [],
    location_country: '',
  });

  const abortRef = useRef<AbortController | null>(null);

  const load = useCallback(async (newSkip: number, newSort: SortKey, replace: boolean) => {
    if (abortRef.current) abortRef.current.abort();
    abortRef.current = new AbortController();

    replace ? setLoading(true) : setLoadingMore(true);
    setError(null);

    try {
      const data: LibraryResponse = await listImages(newSkip, PAGE_SIZE, newSort, apiEndpoint);
      setTotal(data.total);
      setItems(prev => replace ? data.results : [...prev, ...data.results]);
      setSkip(newSkip + data.results.length);
    } catch (e) {
      if ((e as Error).name !== 'AbortError') {
        setError((e as Error).message);
      }
    } finally {
      setLoading(false);
      setLoadingMore(false);
    }
  }, [apiEndpoint]);

  useEffect(() => {
    if (external) return;
    setSkip(0);
    load(0, sort, true);
  }, [sort, load, external]);

  const handleLoadMore = () => {
    if (external) { external.onLoadMore?.(); return; }
    load(skip, sort, false);
  };

  // Unified data source: own paged fetch, or an externally-driven set (live search).
  const items = external ? external.items : ownItems;
  const total = external ? external.total : ownTotal;
  const activeLoading = external ? external.loading : loading;

  const handleSortChange = (s: SortKey) => {
    setSortOpen(false);
    setSort(s);
  };

  // Client-side filter — normalize underscores to spaces for artifacts_json snake_case values
  const filtered = items.filter(item => {
    const m = item.metadata;

    if (filters.style.length > 0) {
      const styleVal = (
        (item.artifacts_json?.style?.primary as string | undefined) ??
        (item.image_metadata?.architecture_style_classified as string | undefined) ??
        ''
      ).toLowerCase().replace(/_/g, ' ');
      if (!filters.style.some(s => styleVal.includes(s.toLowerCase()))) return false;
    }

    if (filters.typology.length > 0) {
      // metadata.typology is never populated — read building_type from artifacts/metadata_json
      const bt = (
        (item.artifacts_json?.building_type as string | undefined) ??
        (item.image_metadata?.building_type as string | undefined) ??
        (m.typology ?? []).join(',')
      ).toLowerCase();
      if (!filters.typology.some(t => bt.includes(t.toLowerCase()))) return false;
    }

    if (filters.material.length > 0) {
      const joined = (m.materials ?? []).join(',').toLowerCase();
      if (!filters.material.some(t => joined.includes(t.toLowerCase()))) return false;
    }

    if (filters.location_country && m.location_country !== filters.location_country) return false;

    if (m.year_built) {
      if (m.year_built < filters.period[0] || m.year_built > filters.period[1]) return false;
    }

    return true;
  });

  // hasMore: still fetch more pages even when filtered=0 (more pages may have matching items)
  const hasMore = external ? !!external.hasMore : (items.length < total && filtered.length > 0);

  return (
    <div className="results-shell">
      <FilterSidebar
        filters={filters}
        onChange={setFilters}
        activeCount={
          filters.typology.length +
          filters.material.length +
          filters.structural_system.length +
          filters.climate_zone.length +
          filters.style.length +
          (filters.location_country ? 1 : 0)
        }
        corpus={items}
      />

      <main className="results-main fade-in">
        {/* Header bar */}
        <div className="results-bar">
          <div className="query-echo">
            <div className="lbl">{external ? 'Search' : 'View'}</div>
            <p className="q">
              {external ? external.label : 'Library'}
              {external?.onClear && (
                <button
                  className="btn-ghost"
                  onClick={external.onClear}
                  style={{ marginLeft: 8, padding: '2px 6px', fontSize: 10 }}
                  title="Back to library"
                >
                  <X size={10} /> Clear
                </button>
              )}
            </p>
            <p style={{ margin: '4px 0 0', fontFamily: 'var(--mono)', fontSize: 11, color: 'var(--ink-muted)' }}>
              {activeLoading
                ? 'Loading…'
                : `${filtered.length}${filtered.length < total ? ` of ${total}` : ''} image${total !== 1 ? 's' : ''}`}
            </p>
          </div>

          <div className="results-meta">
            {/* Sort dropdown — not meaningful against relevance-ranked search results */}
            {!external && (
              <div style={{ position: 'relative' }}>
                <button
                  className="btn-ghost"
                  onClick={() => setSortOpen(o => !o)}
                  style={{ display: 'flex', alignItems: 'center', gap: 4 }}
                >
                  <ArrowUpDown size={11} />
                  {SORT_LABELS[sort]}
                </button>
                <AnimatePresence>
                  {sortOpen && (
                    <motion.div
                      initial={{ opacity: 0, y: -4 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -4 }}
                      transition={{ duration: 0.15 }}
                      style={{
                        position: 'absolute',
                        right: 0,
                        top: 'calc(100% + 4px)',
                        background: 'var(--paper)',
                        border: '1px solid var(--line)',
                        borderRadius: 'var(--r)',
                        padding: '4px 0',
                        zIndex: 50,
                        minWidth: 140,
                        boxShadow: '0 4px 16px rgba(0,0,0,0.1)',
                      }}
                    >
                      {(Object.entries(SORT_LABELS) as [SortKey, string][]).map(([key, label]) => (
                        <button
                          key={key}
                          onClick={() => handleSortChange(key)}
                          style={{
                            display: 'block',
                            width: '100%',
                            textAlign: 'left',
                            padding: '6px 12px',
                            fontFamily: 'var(--mono)',
                            fontSize: 11,
                            color: sort === key ? 'var(--accent)' : 'var(--ink)',
                            background: 'none',
                            border: 'none',
                            cursor: 'pointer',
                            letterSpacing: '0.06em',
                          }}
                        >
                          {label}
                        </button>
                      ))}
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            )}

            {/* View toggle */}
            <div className="view-toggle">
              <button className={view === 'grid' ? 'on' : ''} onClick={() => setView('grid')} aria-label="Grid view">
                <LayoutGrid size={12} />
              </button>
              <button className={view === 'list' ? 'on' : ''} onClick={() => setView('list')} aria-label="List view">
                <List size={12} />
              </button>
            </div>

            {selectable && (
              <button
                className="btn-ghost"
                onClick={() => (selectMode ? exitSelectMode() : setSelectMode(true))}
              >
                {selectMode ? 'Cancel' : 'Select'}
              </button>
            )}
          </div>
        </div>

        {selectMode && (
          <div className="lib-bulkbar">
            <span>{selected.size} selected</span>
            <button
              className="btn-ghost lib-bulkbar-danger"
              onClick={handleBulkDelete}
              disabled={selected.size === 0 || deleting}
            >
              {deleting ? <Loader2 size={11} className="vqs-spin" /> : <Trash2 size={11} />} Delete
            </button>
          </div>
        )}

        {/* Error */}
        {!external && error && (
          <div style={{ padding: '16px', color: 'var(--ink-muted)', fontFamily: 'var(--mono)', fontSize: 11 }}>
            Failed to load: {error}
            <button className="btn-ghost" onClick={() => load(0, sort, true)} style={{ marginLeft: 8 }}>
              <RefreshCw size={10} /> Retry
            </button>
          </div>
        )}

        {/* Initial loading */}
        {activeLoading && <SkeletonGrid />}

        {/* Empty */}
        {!activeLoading && filtered.length === 0 && !error && (
          <div style={{ textAlign: 'center', padding: '80px 0', color: 'var(--ink-muted)' }}>
            <p style={{ fontFamily: 'var(--serif)', fontStyle: 'italic', fontSize: '1.4rem', color: 'var(--ink-soft)', margin: 0 }}>
              {total === 0 ? (external ? external.emptyTitle : 'No images indexed yet') : 'No results match filters'}
            </p>
            <p style={{ marginTop: 8, fontFamily: 'var(--mono)', fontSize: 11, letterSpacing: '0.1em', textTransform: 'uppercase' }}>
              {total === 0 ? (external ? external.emptyHint : 'Add images to get started') : 'Try clearing some filters'}
            </p>
          </div>
        )}

        {/* Grid / list */}
        {!activeLoading && filtered.length > 0 && (
          <AnimatePresence mode="wait">
            {view === 'grid' ? (
              <motion.div
                key="grid"
                className="masonry-grid"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.2 }}
              >
                {filtered.map((item, i) => (
                  <PinterestCard
                    key={item.image_id}
                    result={item}
                    onClick={onOpen}
                    onFav={onFav}
                    fav={!!favs[item.image_id]}
                    index={i}
                    selectable={selectMode}
                    selected={selected.has(item.image_id)}
                    onToggleSelect={toggleSelect}
                  />
                ))}
              </motion.div>
            ) : (
              <motion.div
                key="list"
                className="grid is-list"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.2 }}
              >
                {filtered.map((item, i) => (
                  <RowCard
                    key={item.image_id}
                    result={item}
                    onClick={onOpen}
                    queryTerms={[]}
                    index={i}
                  />
                ))}
              </motion.div>
            )}
          </AnimatePresence>
        )}

        {/* Load more */}
        {hasMore && !activeLoading && !loadingMore && (
          <div style={{ display: 'flex', justifyContent: 'center', marginTop: 32 }}>
            <button className="btn-ghost" onClick={handleLoadMore}>
              {external ? 'Load more' : `Load ${Math.min(PAGE_SIZE, total - items.length)} more`}
            </button>
          </div>
        )}

        {/* Load more skeleton */}
        {!external && loadingMore && (
          <div style={{ opacity: 0.5, marginTop: 20 }}>
            <SkeletonGrid />
          </div>
        )}

      </main>
    </div>
  );
}
