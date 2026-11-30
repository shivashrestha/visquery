'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Bookmark, Database, FileText, ImageIcon, LayoutDashboard, User as UserIcon,
} from 'lucide-react';

import LibraryView from '../LibraryView';
import DetailView from '../DetailView';
import Header, { type ViewName } from '../Header';

import { type StudioNavItem, type StudioSection } from './StudioSidebar';
import StudioTopbar from './StudioTopbar';
import StudioOverview from './StudioOverview';
import StudioAccount from './StudioAccount';
import StudioLanding, { type StudioUser } from './StudioLanding';
import SourcesSection from './SourcesSection';
import StudioDocuments from './StudioDocuments';
import StudioCollections from './StudioCollections';

import { useSearch } from '@/lib/hooks';
import type { SearchResultItem } from '@/lib/types';
import { analyzeEphemeral, bulkDeleteImages, getFacets, type FacetValue } from '@/lib/api';

import './studio.css';

const NAV: StudioNavItem[] = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'library',  label: 'Images',   icon: ImageIcon },
  { id: 'collections', label: 'Collections', icon: Bookmark },
  { id: 'sources',  label: 'Sources',  icon: Database },
  { id: 'documents', label: 'Documents', icon: FileText },
  { id: 'account',  label: 'Account',  icon: UserIcon },
];

const QUICK_STYLES = ['Brutalism', 'Beaux-Arts', 'Bauhaus', 'Achaemenid', 'Postmodern'];

const SWATCH_MAP: Record<string, string> = {
  white: '#f5f4f0', cream: '#f0e6d2', beige: '#e3d5b8', tan: '#d2b48c', sand: '#e0c9a0',
  gray: '#9b9b93', grey: '#9b9b93', charcoal: '#3a3a38', black: '#1a1a18',
  brown: '#6b4a2f', terracotta: '#c1653a', ochre: '#c98a2d', gold: '#c9a227',
  red: '#a3382f', orange: '#c1651f', yellow: '#d4b942', green: '#5c7255',
  blue: '#4a6a8a', navy: '#2a3c56', teal: '#3c7a72', concrete: '#b3b0a6', stone: '#c2bba9',
};

function swatchColor(label: string): string {
  const key = label.toLowerCase();
  for (const [word, hex] of Object.entries(SWATCH_MAP)) {
    if (key.includes(word)) return hex;
  }
  return '#a8a29e';
}

type ShellView =
  | { name: 'section'; section: StudioSection }
  | { name: 'detail';  item: SearchResultItem; from: StudioSection };

// ════════════════════════════════════════════════════════════
// Authenticated workspace shell (no outer topbar — main Header above)
// ════════════════════════════════════════════════════════════
function Shell({ user, onLogout }: { user: StudioUser; onLogout: () => void }) {
  const [view, setView] = useState<ShellView>({ name: 'section', section: 'overview' });
  const search = useSearch();
  const [uploadAnalyzing, setUploadAnalyzing] = useState(false);
  const blobUrlRef = useRef<string | null>(null);
  const mainRef = useRef<HTMLDivElement>(null);
  const [colorFacets, setColorFacets] = useState<FacetValue[]>([]);

  useEffect(() => {
    getFacets().then((f) => setColorFacets(f.color.slice(0, 8))).catch(() => setColorFacets([]));
  }, []);

  const [favItems, setFavItems] = useState<Record<string, SearchResultItem>>(() => {
    if (typeof window === 'undefined') return {};
    try { return JSON.parse(localStorage.getItem('vq_studio_favs') || '{}'); } catch { return {}; }
  });
  const favs = useMemo(() => {
    const out: Record<string, boolean> = {};
    Object.keys(favItems).forEach((k) => { out[k] = true; });
    return out;
  }, [favItems]);
  const toggleFav = useCallback((item: SearchResultItem) => {
    setFavItems((prev) => {
      const next = { ...prev };
      if (next[item.image_id]) delete next[item.image_id];
      else next[item.image_id] = item;
      try { localStorage.setItem('vq_studio_favs', JSON.stringify(next)); } catch { /* ignore */ }
      return next;
    });
  }, []);

  const goSection = useCallback((s: StudioSection) => {
    setView({ name: 'section', section: s });
    if (mainRef.current) mainRef.current.scrollTop = 0;
  }, []);

  const handleSearchSubmit = useCallback((q: string) => {
    search.submit(q);
    setView({ name: 'section', section: 'library' });
  }, [search]);

  const handleColorSearch = useCallback((color: string) => {
    search.submit(color, undefined, { color: [color] });
    setView({ name: 'section', section: 'library' });
  }, [search]);

  const handleImageSearch = useCallback(async (file: File) => {
    if (blobUrlRef.current) { URL.revokeObjectURL(blobUrlRef.current); blobUrlRef.current = null; }
    const blobUrl = URL.createObjectURL(file);
    blobUrlRef.current = blobUrl;
    setUploadAnalyzing(true);
    const analysisPromise = analyzeEphemeral(file).catch(() => null);
    await search.submitByImage(file);
    setView({ name: 'section', section: 'library' });
    try {
      const analysis = await analysisPromise;
      const uploadedItem: SearchResultItem = {
        building_id: null,
        image_id: `ephemeral-${Date.now()}`,
        score: 1.0,
        metadata: {
          description: analysis?.description,
          typology: analysis?.building_type ? [analysis.building_type] : undefined,
          materials: analysis?.materials ?? undefined,
          structural_system: analysis?.architectural_elements?.structural?.[0] ?? undefined,
          climate_zone: analysis?.environment?.climate_indicators?.[0] ?? undefined,
        },
        source: { url: '', license: 'unknown' },
        image_url: blobUrl,
        image_metadata: analysis ? {
          title: analysis.title ?? '',
          description: analysis.description ?? '',
          architecture_style_classified: analysis.architecture_style_classified ?? '',
          architecture_style_top: analysis.architecture_style_top ?? [],
        } : {},
        tags: analysis?.architecture_style_classified ? [analysis.architecture_style_classified] : [],
        ephemeral_artifacts: analysis ?? undefined,
      };
      setView({ name: 'detail', item: uploadedItem, from: 'library' });
    } finally {
      setUploadAnalyzing(false);
    }
  }, [search]);

  const handleOpen = useCallback((item: SearchResultItem) => {
    const from: StudioSection = view.name === 'section' ? view.section : view.from;
    setView({ name: 'detail', item, from });
  }, [view]);

  const handleBack = useCallback(() => {
    if (view.name === 'detail') setView({ name: 'section', section: view.from });
  }, [view]);

  const currentSection: StudioSection | null = view.name === 'section' ? view.section : null;

  const allResults = search.results?.results ?? [];
  const relatedItems = useMemo(() => {
    if (view.name !== 'detail') return [];
    const { item } = view;
    return allResults
      .filter((r) =>
        r.image_id !== item.image_id &&
        (r.metadata.typology?.some((t) => item.metadata.typology?.includes(t)) ||
          r.metadata.materials?.some((m) => item.metadata.materials?.includes(m))))
      .slice(0, 6);
  }, [view, allResults]);

  const fullbleed =
    view.name === 'detail' ||
    currentSection === 'library' ||
    currentSection === 'documents';

  return (
    <div className="vqs-shell-root">
      <StudioTopbar
        nav={NAV}
        activeSection={currentSection}
        onNavigate={goSection}
        onSearch={handleSearchSubmit}
        onImageSearch={handleImageSearch}
        user={user}
        onLogout={onLogout}
      />

      <div ref={mainRef} className={`vqs-main${fullbleed ? ' is-fullbleed' : ''}`}>
        {view.name === 'detail' && (
          <div className="vqs-host">
            <DetailView
              item={view.item}
              related={relatedItems}
              onBack={handleBack}
              favs={favs}
              onFav={toggleFav}
              onOpen={handleOpen}
              archiveEnabled
            />
          </div>
        )}

        {currentSection === 'overview' && (
          <StudioOverview
            user={user}
            onNavigate={goSection}
            onOpenItem={handleOpen}
          />
        )}

        {currentSection === 'library' && (
          <div className="vqs-host vqs-images-page">
            {!search.hasSearched && (
              <div className="vqs-images-quickbar">
                <span className="vqs-images-quickbar-label">Quick search</span>
                <div className="vqs-quick-chips">
                  {QUICK_STYLES.map((s) => (
                    <button key={s} type="button" className="vqs-chip" onClick={() => handleSearchSubmit(s)}>
                      {s}
                    </button>
                  ))}
                  {colorFacets.map((c) => (
                    <button
                      key={c.value}
                      type="button"
                      className="vqs-chip vqs-chip--color"
                      onClick={() => handleColorSearch(c.value)}
                    >
                      <span className="vqs-chip-swatch" style={{ background: swatchColor(c.value) }} />
                      {c.value}
                    </button>
                  ))}
                </div>
              </div>
            )}
            <LibraryView
              onOpen={handleOpen}
              favs={favs}
              onFav={toggleFav}
              apiEndpoint="/api/studio/images"
              selectable
              onBulkDelete={async (ids) => { await bulkDeleteImages(ids); }}
              external={search.hasSearched ? {
                items: allResults,
                total: search.results?.results.length ?? allResults.length,
                loading: search.loading,
                label: search.query ? `Results for "${search.query}"` : 'Visually similar',
                emptyTitle: 'No matches found',
                emptyHint: 'Try a different term, or clear search to browse the library',
                hasMore: !!search.results && allResults.length > 0 && allResults.length % 30 === 0,
                onLoadMore: search.loadMore,
                onClear: () => search.clearSearch(),
              } : undefined}
            />
          </div>
        )}

        {currentSection === 'collections' && <StudioCollections onOpen={handleOpen} />}

        {currentSection === 'sources' && <SourcesSection />}

        {currentSection === 'documents' && <StudioDocuments />}

        {currentSection === 'account' && (
          <StudioAccount user={user} onLogout={onLogout} />
        )}
      </div>

      <AnimatePresence>
        {uploadAnalyzing && (
          <motion.div
            className="vqs-analyzing"
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
          >
            <div className="vqs-analyzing-card">
              <span className="vqs-spinner vqs-spinner-lg" />
              <p>Classifying architecture…</p>
              <p className="vqs-analyzing-sub">
                Vision model extracting style, materials &amp; structural elements
              </p>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

// ════════════════════════════════════════════════════════════
// StudioInline — entry: bootstrap session, render landing or shell
// Lives inside HomePage; no outer header of its own.
// ════════════════════════════════════════════════════════════
export default function StudioInline() {
  const [user, setUser] = useState<StudioUser | null>(null);
  const [bootstrapped, setBootstrapped] = useState(false);

  useEffect(() => {
    (async () => {
      try {
        const res = await fetch('/api/studio/auth/me');
        const data = await res.json();
        if (data.user) setUser(data.user);
      } catch { /* ignore */ }
      setBootstrapped(true);
    })();
  }, []);

  const handleLogout = useCallback(async () => {
    try { await fetch('/api/studio/auth/logout', { method: 'POST' }); } catch { /* ignore */ }
    setUser(null);
  }, []);

  if (!bootstrapped) {
    return (
      <div className="vqs-boot">
        <span className="vqs-spinner vqs-spinner-lg" style={{ color: 'var(--accent)' }} />
      </div>
    );
  }
  if (!user) {
    const handleNav = (v: ViewName) => {
      if (v === 'home') window.location.href = '/';
      else if (v === 'library') window.location.href = '/?view=library';
      else if (v === 'collections') window.location.href = '/?view=collections';
      else if (v === 'results') window.location.href = '/';
    };
    return (
      <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
        <Header view="studio" onNav={handleNav} />
        <div style={{ flex: 1, minHeight: 0, overflow: 'auto' }}>
          <StudioLanding onLogin={setUser} />
        </div>
      </div>
    );
  }
  return <Shell user={user} onLogout={handleLogout} />;
}
