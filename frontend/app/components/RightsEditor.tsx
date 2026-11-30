'use client';

import { useState } from 'react';
import { Check, Loader2, Pencil } from 'lucide-react';
import type { SearchResultItem } from '@/lib/types';
import { updateImageRights } from '@/lib/api';

interface RightsEditorProps {
  item: SearchResultItem;
}

/** Studio-only: editable provenance/rights metadata for a library image —
 *  license, photographer credit, and source attribution. */
export default function RightsEditor({ item }: RightsEditorProps) {
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [license, setLicense] = useState(item.source.license ?? '');
  const [photographer, setPhotographer] = useState(item.source.photographer ?? '');
  const [sourceTitle, setSourceTitle] = useState(item.source.title ?? '');
  const [sourceUrl, setSourceUrl] = useState(item.source.url ?? '');

  async function handleSave() {
    setSaving(true);
    try {
      await updateImageRights(item.image_id, {
        license: license.trim() || undefined,
        photographer: photographer.trim() || undefined,
        source_title: sourceTitle.trim() || undefined,
        source_url: sourceUrl.trim() || undefined,
      });
      setSaved(true);
      setEditing(false);
      setTimeout(() => setSaved(false), 2000);
    } catch {
      /* leave the form open so the user can retry */
    } finally {
      setSaving(false);
    }
  }

  if (!editing) {
    return (
      <div className="detail-section">
        <h4>
          Rights &amp; source
          <button
            className="btn-ghost"
            onClick={() => setEditing(true)}
            style={{ marginLeft: 8, padding: '2px 6px' }}
            title="Edit rights and source attribution"
          >
            <Pencil size={10} /> Edit
          </button>
          {saved && <Check size={12} color="var(--accent)" style={{ marginLeft: 6 }} />}
        </h4>
        <dl className="detail-meta-list">
          <dt>License</dt>
          <dd>{license || 'unknown'}</dd>
          {photographer && (<><dt>Photographer</dt><dd>{photographer}</dd></>)}
          {sourceTitle && (<><dt>Source</dt><dd>{sourceTitle}</dd></>)}
        </dl>
      </div>
    );
  }

  return (
    <div className="detail-section">
      <h4>Rights &amp; source</h4>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {[
          { label: 'License', value: license, set: setLicense, placeholder: 'e.g. CC-BY, internal use only' },
          { label: 'Photographer / credit', value: photographer, set: setPhotographer, placeholder: 'Name or studio' },
          { label: 'Source title', value: sourceTitle, set: setSourceTitle, placeholder: 'Project or publication name' },
          { label: 'Source URL', value: sourceUrl, set: setSourceUrl, placeholder: 'https://…' },
        ].map((f) => (
          <label key={f.label} style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
            <span style={{ fontFamily: 'var(--mono)', fontSize: 10, color: 'var(--ink-muted)', letterSpacing: '0.04em' }}>
              {f.label.toUpperCase()}
            </span>
            <input
              value={f.value}
              onChange={(e) => f.set(e.target.value)}
              placeholder={f.placeholder}
              style={{
                fontFamily: 'var(--mono)', fontSize: 12, padding: '6px 8px',
                border: '1px solid var(--line)', borderRadius: 4, background: 'var(--bg)',
              }}
            />
          </label>
        ))}
        <div style={{ display: 'flex', gap: 8, marginTop: 4 }}>
          <button className="btn-ghost" onClick={handleSave} disabled={saving}>
            {saving ? <Loader2 size={11} className="vqs-spin" /> : <Check size={11} />} Save
          </button>
          <button className="btn-ghost" onClick={() => setEditing(false)} disabled={saving}>Cancel</button>
        </div>
      </div>
    </div>
  );
}
