import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Pause, Play, X } from 'lucide-react';
import type { RoomItem } from '../types';
import { Modal } from './Modal';

interface SlideshowModalProps {
  open: boolean;
  items: RoomItem[];
  onClose: () => void;
}

export function SlideshowModal({ open, items, onClose }: SlideshowModalProps) {
  const mediaItems = items.filter((i) => i.kind === 'image' || i.kind === 'video');
  const [index, setIndex] = useState(0);
  const [autoPlay, setAutoPlay] = useState(false);

  useEffect(() => {
    if (open) setIndex(0);
    else setAutoPlay(false);
  }, [open]);

  useEffect(() => {
    if (!open || !autoPlay || mediaItems.length <= 1) return;
    const timer = setInterval(() => {
      setIndex((i) => (i + 1) % mediaItems.length);
    }, 4000);
    return () => clearInterval(timer);
  }, [open, autoPlay, mediaItems.length]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight') setIndex((i) => (i + 1) % mediaItems.length);
      if (e.key === 'ArrowLeft') setIndex((i) => (i - 1 + mediaItems.length) % mediaItems.length);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, mediaItems.length]);

  if (!open || mediaItems.length === 0) return null;
  const current = mediaItems[index % mediaItems.length];
  const url = `${current.url}?v=${current.updated_at}`;

  return (
    <Modal open={open} onClose={onClose} labelledBy="slideshow-title">
      <div className="modal-shell" style={{ background: '#05070b' }}>
        <div className="modal-header">
          <div>
            <h1 id="slideshow-title" style={{ margin: 0, fontSize: '1rem' }}>
              {current.title} ({index + 1} / {mediaItems.length})
            </h1>
            {current.caption && (
              <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>{current.caption}</div>
            )}
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="btn btn-sm" onClick={() => setAutoPlay((v) => !v)}>
              {autoPlay ? <Pause size={14} /> : <Play size={14} />}
              {autoPlay ? 'Pause' : 'Auto-Play'}
            </button>
            <button type="button" className="btn btn-sm" onClick={onClose} aria-label="Close slideshow">
              <X size={16} />
            </button>
          </div>
        </div>

        <div style={{ position: 'relative', display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: '68vh', padding: 16 }}>
          <button
            type="button"
            className="btn"
            style={{ position: 'absolute', left: 16, zIndex: 2 }}
            onClick={() => setIndex((i) => (i - 1 + mediaItems.length) % mediaItems.length)}
            aria-label="Previous"
          >
            <ChevronLeft size={20} />
          </button>

          {current.kind === 'image' ? (
            <img
              src={url}
              alt={current.title}
              style={{ maxWidth: '100%', maxHeight: '66vh', objectFit: 'contain', borderRadius: 10 }}
            />
          ) : (
            <video
              src={url}
              controls
              autoPlay
              style={{ maxWidth: '100%', maxHeight: '66vh', borderRadius: 10 }}
            />
          )}

          <button
            type="button"
            className="btn"
            style={{ position: 'absolute', right: 16, zIndex: 2 }}
            onClick={() => setIndex((i) => (i + 1) % mediaItems.length)}
            aria-label="Next"
          >
            <ChevronRight size={20} />
          </button>
        </div>
      </div>
    </Modal>
  );
}

