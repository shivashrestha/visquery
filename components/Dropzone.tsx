'use client';

import { useEffect, useRef, useState } from 'react';
import { clearPicture, setPicture, usePicture } from '@/lib/picture';

const PENDING = '__pending__';

/**
 * Drop or choose photos for a tool. Every plate renders this only once its model is ready, so
 * it is also where "your picture" (brought once, on the home page or in any tool) is handed in:
 * on mount it is added to the tool like a dropped file.
 */
export default function Dropzone({
  onFiles,
  multiple = true,
  note = 'They stay on your device',
}: {
  onFiles: (f: FileList) => void;
  multiple?: boolean;
  note?: string;
}) {
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const picture = usePicture();
  const handed = useRef<string | null>(null);
  const onFilesRef = useRef(onFiles);
  onFilesRef.current = onFiles;

  useEffect(() => {
    if (!picture) return;
    // A photo dropped here was already given to this tool; just remember it.
    if (handed.current === PENDING) {
      handed.current = picture.url;
      return;
    }
    if (handed.current === picture.url) return;
    handed.current = picture.url;
    const dt = new DataTransfer();
    dt.items.add(picture.file);
    onFilesRef.current(dt.files);
  }, [picture]);

  const take = (files: FileList) => {
    const first = Array.from(files).find((f) => f.type.startsWith('image/'));
    // The newest photo becomes "your picture" for the other tools too.
    if (first) {
      handed.current = PENDING;
      void setPicture(first);
    }
    onFiles(files);
  };

  return (
    <div className="dropzone-wrap">
      <div
        className={`dropzone ${over ? 'over' : ''}`}
        role="button"
        tabIndex={0}
        onClick={() => input.current?.click()}
        onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && input.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          take(e.dataTransfer.files);
        }}
      >
        <span className="small">Drop your own photos here, or click to choose.</span>
        <span className="label">{note}</span>
        <input
          ref={input}
          type="file"
          accept="image/*"
          multiple={multiple}
          hidden
          onChange={(e) => e.target.files && take(e.target.files)}
        />
      </div>
      {picture && (
        <p className="picture-note">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={picture.url} alt="" />
          <span>
            Using <b>{picture.name}</b> in every tool.
          </span>
          <button type="button" className="link-btn" onClick={() => void clearPicture()}>
            Forget it
          </button>
        </p>
      )}
    </div>
  );
}
