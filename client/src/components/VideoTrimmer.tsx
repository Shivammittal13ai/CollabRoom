import { useEffect, useRef, useState } from 'react';
import { Play, Scissors, Check, CopyPlus, Zap } from 'lucide-react';
import type { RoomItem } from '../types';

interface VideoTrimmerProps {
  item: RoomItem;
  readOnly?: boolean;
  saving: boolean;
  onSaveTrimRange: (trimStart: number, trimEnd: number) => void;
  onServerFfmpegTrim: (trimStart: number, trimEnd: number, mode: 'replace' | 'copy', compress: boolean) => void;
}

function formatTime(sec: number) {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

export function VideoTrimmer({
  item,
  readOnly = false,
  saving,
  onSaveTrimRange,
  onServerFfmpegTrim,
}: VideoTrimmerProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [duration, setDuration] = useState(0);
  const [trimStart, setTrimStart] = useState(item.trim_start || 0);
  const [trimEnd, setTrimEnd] = useState(item.trim_end || 0);
  const [compress, setCompress] = useState(true);

  useEffect(() => {
    setTrimStart(item.trim_start || 0);
    setTrimEnd(item.trim_end || 0);
  }, [item.id, item.trim_start, item.trim_end]);

  function handleLoadedMetadata() {
    const v = videoRef.current;
    if (!v) return;
    setDuration(v.duration);
    if (!item.trim_end || item.trim_end > v.duration) {
      setTrimEnd(v.duration);
    }
    if (item.trim_start > 0) {
      v.currentTime = item.trim_start;
    }
  }

  function handleTimeUpdate() {
    const v = videoRef.current;
    if (!v) return;
    if (trimEnd > 0 && v.currentTime >= trimEnd) {
      v.pause();
      v.currentTime = trimStart;
    }
  }

  function previewTrim() {
    const v = videoRef.current;
    if (!v) return;
    v.currentTime = trimStart;
    v.play();
  }

  return (
    <div className="editor-stage">
      <div className="canvas-wrap">
        <video
          ref={videoRef}
          src={`${item.url}?v=${item.updated_at}`}
          poster={item.thumbUrl ? `${item.thumbUrl}?v=${item.updated_at}` : undefined}
          controls
          playsInline
          onLoadedMetadata={handleLoadedMetadata}
          onTimeUpdate={handleTimeUpdate}
        />
      </div>

      {!readOnly && (
        <div className="editor-controls" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.82rem', color: 'var(--text-muted)' }}>
            <span>
              <Scissors size={13} style={{ verticalAlign: 'middle', marginRight: 5 }} />
              Trim Range: <strong>{formatTime(trimStart)}</strong> → <strong>{formatTime(trimEnd || duration)}</strong>
            </span>
            <span>Total: {formatTime(duration)}</span>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            <label style={{ fontSize: '0.78rem', display: 'flex', flexDirection: 'column', gap: 4 }}>
              Start ({formatTime(trimStart)})
              <input
                type="range"
                min={0}
                max={Math.max(0, (trimEnd || duration) - 0.5)}
                step={0.1}
                value={trimStart}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  setTrimStart(val);
                  if (videoRef.current) videoRef.current.currentTime = val;
                }}
              />
            </label>
            <label style={{ fontSize: '0.78rem', display: 'flex', flexDirection: 'column', gap: 4 }}>
              End ({formatTime(trimEnd || duration)})
              <input
                type="range"
                min={Math.min(duration, trimStart + 0.5)}
                max={duration || 1}
                step={0.1}
                value={trimEnd || duration}
                onChange={(e) => setTrimEnd(Number(e.target.value))}
              />
            </label>
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, justifyContent: 'space-between', alignItems: 'center' }}>
            <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
              <button type="button" className="btn btn-sm" onClick={previewTrim}>
                <Play size={14} /> Preview
              </button>
              <label style={{ fontSize: '0.78rem', display: 'flex', alignItems: 'center', gap: 5, cursor: 'pointer' }}>
                <input type="checkbox" checked={compress} onChange={(e) => setCompress(e.target.checked)} />
                Compress MP4
              </label>
            </div>

            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn btn-sm"
                disabled={saving}
                onClick={() => onSaveTrimRange(trimStart, trimEnd)}
                title="Save non-destructive start/end markers"
              >
                <Check size={14} /> Save Markers
              </button>
              <button
                type="button"
                className="btn btn-sm"
                disabled={saving || duration === 0}
                onClick={() => onServerFfmpegTrim(trimStart, trimEnd, 'copy', compress)}
              >
                <CopyPlus size={14} /> {saving ? 'Processing...' : 'FFmpeg Save Copy'}
              </button>
              <button
                type="button"
                className="btn btn-sm btn-primary"
                disabled={saving || duration === 0}
                onClick={() => onServerFfmpegTrim(trimStart, trimEnd, 'replace', compress)}
              >
                <Zap size={14} /> {saving ? 'Processing...' : 'FFmpeg Replace'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
