import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Film, Maximize2, Minimize2, Pause, Play, Shuffle, X } from 'lucide-react';
import type { RoomItem } from '../types';
import { Modal } from './Modal';

interface SlideshowModalProps {
  open: boolean;
  items: RoomItem[];
  onClose: () => void;
}

export function SlideshowModal({ open, items, onClose }: SlideshowModalProps) {
  const baseMediaItems = useMemo(
    () => items.filter((i) => i.kind === 'image' || i.kind === 'video'),
    [items]
  );

  const [index, setIndex] = useState(0);
  const [autoPlay, setAutoPlay] = useState(false);
  const [intervalSec, setIntervalSec] = useState<3 | 5 | 8>(5);
  const [shuffled, setShuffled] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [brokenThumbs, setBrokenThumbs] = useState<Set<string>>(() => new Set());
  const shellRef = useRef<HTMLDivElement | null>(null);

  const mediaItems = useMemo(() => {
    if (!shuffled) return baseMediaItems;
    const copy = [...baseMediaItems];
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }, [baseMediaItems, shuffled]);

  const current = mediaItems.length > 0 ? mediaItems[index % mediaItems.length] : null;

  useEffect(() => {
    if (open) {
      setIndex(0);
    } else {
      setAutoPlay(false);
      if (document.fullscreenElement) {
        document.exitFullscreen().catch(() => {});
      }
    }
  }, [open]);

  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  // Auto-advance timer runs only for photos; videos advance onEnded
  useEffect(() => {
    if (!open || !autoPlay || mediaItems.length <= 1 || current?.kind === 'video') return;
    const timer = setInterval(() => {
      setIndex((i) => (i + 1) % mediaItems.length);
    }, intervalSec * 1000);
    return () => clearInterval(timer);
  }, [open, autoPlay, intervalSec, mediaItems.length, current?.kind, current?.id]);

  function toggleFullscreen() {
    if (!shellRef.current) return;
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    } else {
      shellRef.current.requestFullscreen().catch(() => {});
    }
  }

  useEffect(() => {
    if (!open || mediaItems.length === 0) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight') setIndex((i) => (i + 1) % mediaItems.length);
      else if (e.key === 'ArrowLeft') setIndex((i) => (i - 1 + mediaItems.length) % mediaItems.length);
      else if (e.key === ' ') {
        e.preventDefault();
        setAutoPlay((v) => !v);
      } else if (e.key === 'f' || e.key === 'F') {
        toggleFullscreen();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, mediaItems.length]);

  if (!open || !current) return null;
  const safeIndex = index % mediaItems.length;
  const url = `${current.url}?v=${current.updated_at}`;

  return (
    <Modal open={open} onClose={onClose} labelledBy="slideshow-title">
      <div
        ref={shellRef}
        className="modal-shell"
        style={{
          background: '#05070b',
          height: isFullscreen ? '100vh' : '90vh',
          maxHeight: isFullscreen ? '100vh' : '90vh',
        }}
      >
        {/* Header */}
        <div className="modal-header" style={{ flexWrap: 'wrap', gap: 10 }}>
          <div style={{ minWidth: 0, flex: 1 }}>
            <h1
              id="slideshow-title"
              style={{
                margin: 0,
                fontSize: '1rem',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {current.title} ({safeIndex + 1} / {mediaItems.length})
            </h1>
            <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>
              by {current.uploaded_by}
              {current.caption ? ` · ${current.caption}` : ''}
            </div>
          </div>

          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
            <div style={{ display: 'inline-flex', gap: 3, background: 'var(--bg-card)', padding: 3, borderRadius: 8, border: '1px solid var(--border)' }}>
              {([3, 5, 8] as const).map((sec) => (
                <button
                  key={sec}
                  type="button"
                  className={`btn btn-sm ${intervalSec === sec ? 'btn-primary' : ''}`}
                  style={{ padding: '2px 7px', fontSize: '0.72rem' }}
                  onClick={() => setIntervalSec(sec)}
                  title={`Photo slide duration: ${sec}s`}
                >
                  {sec}s
                </button>
              ))}
            </div>

            <button
              type="button"
              className={`btn btn-sm ${shuffled ? 'btn-primary' : ''}`}
              onClick={() => {
                setShuffled((s) => !s);
                setIndex(0);
              }}
              title="Shuffle slides"
            >
              <Shuffle size={14} />
            </button>

            <button
              type="button"
              className={`btn btn-sm ${autoPlay ? 'btn-primary' : ''}`}
              onClick={() => setAutoPlay((v) => !v)}
              title="Play / Pause slideshow (Space)"
            >
              {autoPlay ? <Pause size={14} /> : <Play size={14} />}
              {autoPlay ? 'Pause' : 'Auto-Play'}
            </button>

            <button
              type="button"
              className="btn btn-sm"
              onClick={toggleFullscreen}
              title="Toggle Fullscreen (F)"
            >
              {isFullscreen ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
            </button>

            <button type="button" className="btn btn-sm" onClick={onClose} aria-label="Close slideshow">
              <X size={16} />
            </button>
          </div>
        </div>

        {/* Main Stage */}
        <div
          style={{
            position: 'relative',
            flex: 1,
            minHeight: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 16,
            overflow: 'hidden',
          }}
        >
          {mediaItems.length > 1 && (
            <button
              type="button"
              className="btn"
              style={{ position: 'absolute', left: 14, zIndex: 2 }}
              onClick={() => setIndex((i) => (i - 1 + mediaItems.length) % mediaItems.length)}
              aria-label="Previous"
            >
              <ChevronLeft size={20} />
            </button>
          )}

          {current.kind === 'image' ? (
            <img
              src={url}
              alt={current.title}
              style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain', borderRadius: 10 }}
            />
          ) : (
            <video
              key={current.id}
              src={url}
              controls
              autoPlay
              playsInline
              onEnded={() => {
                if (autoPlay && mediaItems.length > 1) {
                  setIndex((i) => (i + 1) % mediaItems.length);
                }
              }}
              style={{ maxWidth: '100%', maxHeight: '100%', borderRadius: 10 }}
            />
          )}

          {mediaItems.length > 1 && (
            <button
              type="button"
              className="btn"
              style={{ position: 'absolute', right: 14, zIndex: 2 }}
              onClick={() => setIndex((i) => (i + 1) % mediaItems.length)}
              aria-label="Next"
            >
              <ChevronRight size={20} />
            </button>
          )}
        </div>

        {/* Bottom Filmstrip */}
        {mediaItems.length > 1 && (
          <div
            style={{
              display: 'flex',
              gap: 8,
              padding: '8px 14px 12px',
              overflowX: 'auto',
              borderTop: '1px solid var(--border)',
              background: 'rgba(11, 14, 20, 0.9)',
              justifyContent: mediaItems.length <= 8 ? 'center' : 'flex-start',
            }}
          >
            {mediaItems.map((m, idx) => {
              const active = idx === safeIndex;
              const useThumbImg = m.kind === 'image' || (Boolean(m.thumbUrl) && !brokenThumbs.has(m.id));
              const thumbSrc =
                m.kind === 'image'
                  ? `${m.url}?v=${m.updated_at}`
                  : m.thumbUrl
                    ? `${m.thumbUrl}?v=${m.updated_at}`
                    : '';
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setIndex(idx)}
                  title={m.title}
                  style={{
                    position: 'relative',
                    width: 60,
                    height: 44,
                    padding: 0,
                    borderRadius: 8,
                    overflow: 'hidden',
                    flexShrink: 0,
                    cursor: 'pointer',
                    background: '#111827',
                    border: active ? '2px solid var(--accent)' : '1px solid var(--border)',
                    opacity: active ? 1 : 0.65,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  {useThumbImg && thumbSrc ? (
                    <img
                      src={thumbSrc}
                      alt={m.title}
                      onError={() => {
                        if (m.kind === 'video') {
                          setBrokenThumbs((prev) => new Set(prev).add(m.id));
                        }
                      }}
                      style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                    />
                  ) : m.kind === 'video' ? (
                    <video
                      src={`${m.url}?v=${m.updated_at}#t=0.5`}
                      muted
                      preload="metadata"
                      playsInline
                      style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                    />
                  ) : (
                    <Film size={16} color="var(--text-muted)" />
                  )}
                  {m.kind === 'video' && (
                    <span
                      style={{
                        position: 'absolute',
                        right: 3,
                        bottom: 3,
                        width: 14,
                        height: 14,
                        borderRadius: 4,
                        background: 'rgba(0,0,0,0.72)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                    >
                      <Film size={9} color="#fff" />
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        )}
      </div>
    </Modal>
  );
}
