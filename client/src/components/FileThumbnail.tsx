import { useEffect, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { renderAsync as renderDocxAsync } from 'docx-preview';
import { init as initPptxPreview } from 'pptx-preview';
import { readSheet } from 'read-excel-file/browser';
import { FileArchive, FileCode, FileSpreadsheet, FileText, Music, Pause, Play, Presentation, Repeat, RotateCcw, RotateCw, Volume2, VolumeX } from 'lucide-react';

interface FileThumbnailProps {
  url: string;
  fileName: string;
  mimeType: string;
  mode?: 'thumb' | 'full';
}

function getExtension(fileName: string, mimeType: string): string {
  const parts = fileName.split('.');
  if (parts.length > 1) {
    return parts[parts.length - 1].toUpperCase().slice(0, 6);
  }
  const mimeSub = mimeType.split('/')[1] || 'FILE';
  return mimeSub.toUpperCase().slice(0, 6);
}

const TEXT_EXTS = new Set([
  'TXT', 'MD', 'JSON', 'JS', 'TS', 'TSX', 'JSX', 'PY', 'HTML', 'HTM',
  'CSS', 'XML', 'YAML', 'YML', 'LOG', 'SQL', 'INI', 'CONF', 'SH',
]);

export function FileThumbnail({ url, fileName, mimeType, mode = 'thumb' }: FileThumbnailProps) {
  const ext = getExtension(fileName, mimeType);
  const isXlsx =
    ext === 'XLSX' ||
    mimeType === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  const isCsv = ext === 'CSV' || mimeType === 'text/csv';
  const isSpreadsheet =
    isXlsx ||
    isCsv ||
    ext === 'XLS' ||
    ext === 'ODS' ||
    mimeType.includes('spreadsheet') ||
    mimeType.includes('excel');
  const isDocx =
    ext === 'DOCX' ||
    mimeType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  const isDoc =
    isDocx ||
    ext === 'DOC' ||
    ext === 'RTF' ||
    ext === 'ODT' ||
    mimeType.includes('wordprocessing') ||
    mimeType.includes('msword');
  const isPptx =
    ext === 'PPTX' ||
    mimeType === 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
  const isPpt =
    isPptx ||
    ext === 'PPT' ||
    ext === 'ODP' ||
    mimeType.includes('presentation') ||
    mimeType.includes('powerpoint');
  const isArchive = ['ZIP', 'RAR', '7Z', 'TAR', 'GZ'].includes(ext) || mimeType.includes('zip');
  const isAudio = mimeType.startsWith('audio/') || ['MP3', 'WAV', 'OGG', 'M4A', 'FLAC'].includes(ext);
  const isMarkdown = ext === 'MD' || ext === 'MDX' || mimeType === 'text/markdown';
  const isText = TEXT_EXTS.has(ext) || mimeType.startsWith('text/');

  const [sheetRows, setSheetRows] = useState<string[][] | null>(null);
  const [textSnippet, setTextSnippet] = useState<string | null>(null);
  const [docxReady, setDocxReady] = useState(false);
  const [pptxReady, setPptxReady] = useState(false);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const docxContainerRef = useRef<HTMLDivElement | null>(null);
  const pptxContainerRef = useRef<HTMLDivElement | null>(null);
  const [audioPlaying, setAudioPlaying] = useState(false);
  const [audioSpeed, setAudioSpeed] = useState(1);
  const [audioLoop, setAudioLoop] = useState(false);
  const [audioTime, setAudioTime] = useState(0);
  const [audioDuration, setAudioDuration] = useState(0);
  const [audioMuted, setAudioMuted] = useState(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const fmtSec = (sec: number) => {
    if (!Number.isFinite(sec) || sec < 0) return '0:00';
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${m}:${s.toString().padStart(2, '0')}`;
  };

  useEffect(() => {
    let cancelled = false;

    const maxRows = mode === 'full' ? 60 : 7;
    const maxCols = mode === 'full' ? 15 : 4;
    const maxCellLen = mode === 'full' ? 48 : 18;
    const maxTextLen = isMarkdown
      ? (mode === 'full' ? 25000 : 1200)
      : (mode === 'full' ? 8000 : 450);

    const formatCell = (cell: unknown) => {
      if (cell == null) return '';
      if (cell instanceof Date) {
        return cell.toLocaleDateString([], { day: '2-digit', month: 'short', year: 'numeric' });
      }
      return String(cell).slice(0, maxCellLen);
    };

    if (isXlsx || isCsv) {
      fetch(url)
        .then((res) => (res.ok ? res.blob() : Promise.reject()))
        .then(async (blob) => {
          if (cancelled) return;
          if (isXlsx) {
            const rows = await readSheet(blob);
            if (!cancelled && rows.length > 0) {
              setSheetRows(
                rows.slice(0, maxRows).map((r) => r.slice(0, maxCols).map(formatCell))
              );
            }
          } else {
            const txt = await blob.text();
            if (!cancelled && txt.trim()) {
              const lines = txt.split(/\r?\n/).filter(Boolean).slice(0, maxRows);
              setSheetRows(
                lines.map((line) =>
                  line
                    .split(',')
                    .slice(0, maxCols)
                    .map((c) => c.replace(/^"|"$/g, '').slice(0, maxCellLen))
                )
              );
            }
          }
        })
        .catch(() => {});
    } else if (isDocx) {
      setLoadingPreview(true);
      setDocxReady(false);
      fetch(url)
        .then((res) => (res.ok ? res.arrayBuffer() : Promise.reject()))
        .then(async (arrayBuffer) => {
          if (cancelled || !docxContainerRef.current) return;
          docxContainerRef.current.innerHTML = '';
          await renderDocxAsync(arrayBuffer, docxContainerRef.current, undefined, {
            inWrapper: true,
            breakPages: true,
            ignoreWidth: false,
            ignoreHeight: false,
            renderHeaders: true,
            renderFooters: true,
          });
          if (!cancelled) setDocxReady(true);
        })
        .catch(() => {})
        .finally(() => {
          if (!cancelled) setLoadingPreview(false);
        });
    } else if (isPptx) {
      setLoadingPreview(true);
      setPptxReady(false);
      let previewer: ReturnType<typeof initPptxPreview> | null = null;
      fetch(url)
        .then((res) => (res.ok ? res.arrayBuffer() : Promise.reject()))
        .then(async (arrayBuffer) => {
          if (cancelled || !pptxContainerRef.current) return;
          pptxContainerRef.current.innerHTML = '';
          previewer = initPptxPreview(pptxContainerRef.current, {
            width: mode === 'full' ? 540 : 280,
            height: mode === 'full' ? 320 : 170,
            mode: 'slide',
          });
          await previewer.preview(arrayBuffer);
          if (!cancelled) setPptxReady(true);
        })
        .catch(() => {})
        .finally(() => {
          if (!cancelled) setLoadingPreview(false);
        });
      return () => {
        cancelled = true;
        previewer?.destroy();
      };
    } else if (isText) {
      fetch(url)
        .then((res) => (res.ok ? res.text() : Promise.reject()))
        .then((txt) => {
          if (!cancelled && txt) {
            setTextSnippet(txt.slice(0, maxTextLen));
          }
        })
        .catch(() => {});
    }

    return () => {
      cancelled = true;
    };
  }, [url, isXlsx, isCsv, isDocx, isPptx, isText, mode]);

  // Live Excel / CSV Miniature Grid Preview
  if (isSpreadsheet && sheetRows && sheetRows.length > 0) {
    return (
      <div
        style={{
          width: '100%',
          height: '100%',
          background: '#ffffff',
          color: '#1e293b',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          userSelect: 'none',
        }}
      >
        <div
          style={{
            background: '#15803d',
            color: '#ffffff',
            padding: '5px 10px',
            fontSize: '0.68rem',
            fontWeight: 700,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            letterSpacing: 0.4,
          }}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <FileSpreadsheet size={13} />
            {ext} SHEET
          </span>
          <span style={{ opacity: 0.85, fontWeight: 500 }}>Preview</span>
        </div>
        <div
          style={{
            padding: mode === 'full' ? 8 : 6,
            flex: 1,
            minHeight: 0,
            minWidth: 0,
            overflowX: mode === 'full' ? 'auto' : 'hidden',
            overflowY: mode === 'full' ? 'auto' : 'hidden',
          }}
        >
          <table
            style={{
              width: mode === 'full' ? 'max-content' : '100%',
              minWidth: '100%',
              borderCollapse: 'collapse',
              fontSize: mode === 'full' ? '0.78rem' : '0.62rem',
              tableLayout: mode === 'full' ? 'auto' : 'fixed',
            }}
          >
            <tbody>
              {sheetRows.map((row, rIdx) => (
                <tr
                  key={rIdx}
                  style={{
                    background: rIdx === 0 ? '#dcfce7' : rIdx % 2 === 1 ? '#f8fafc' : '#fff',
                    ...(mode === 'full' && rIdx === 0 ? { position: 'sticky', top: 0, zIndex: 1 } : {}),
                  }}
                >
                  {Array.from({ length: Math.max(3, row.length) }).map((_, cIdx) => (
                    <td
                      key={cIdx}
                      style={{
                        border: '1px solid #cbd5e1',
                        padding: mode === 'full' ? '5px 10px' : '2px 4px',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                        fontWeight: rIdx === 0 ? 700 : 400,
                      }}
                    >
                      {row[cIdx] || ''}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  // Original Layout Word (.docx) Preview via docx-preview
  if (isDocx) {
    return (
      <div
        style={{
          width: '100%',
          height: '100%',
          background: '#e2e8f0',
          position: 'relative',
          overflow: mode === 'full' ? 'auto' : 'hidden',
        }}
      >
        <div
          ref={docxContainerRef}
          className={`docx-host ${mode}`}
          style={{
            zoom: mode === 'full' ? 0.68 : 0.34,
          }}
        />
        {!docxReady && (
          <div
            style={{
              position: 'absolute',
              inset: 0,
              background: 'linear-gradient(145deg, #1e3a8a, #1d4ed8)',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 8,
              color: '#fff',
            }}
          >
            <FileText size={30} />
            <span style={{ fontSize: '0.74rem', fontWeight: 700 }}>
              {loadingPreview ? 'Rendering Word pages...' : 'DOCX Document'}
            </span>
          </div>
        )}
      </div>
    );
  }

  // Original Layout PowerPoint (.pptx) Preview via pptx-preview
  if (isPptx) {
    return (
      <div
        style={{
          width: '100%',
          height: '100%',
          background: '#0f172a',
          position: 'relative',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          overflow: 'hidden',
        }}
      >
        <div ref={pptxContainerRef} className={`pptx-host ${mode}`} />
        {!pptxReady && (
          <div
            style={{
              position: 'absolute',
              inset: 0,
              background: 'linear-gradient(145deg, #7c2d12, #c2410c)',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 8,
              color: '#fff',
            }}
          >
            <Presentation size={30} />
            <span style={{ fontSize: '0.74rem', fontWeight: 700 }}>
              {loadingPreview ? 'Rendering PowerPoint slides...' : 'PPTX Slides'}
            </span>
          </div>
        )}
      </div>
    );
  }

  // VS Code-style Rendered Markdown Preview (.md / .mdx)
  if (isMarkdown && textSnippet) {
    return (
      <div
        style={{
          width: '100%',
          height: '100%',
          background: '#0d1117',
          color: '#e2e8f0',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
        }}
      >
        <div
          style={{
            background: '#161b22',
            color: '#a5b4fc',
            padding: '5px 10px',
            fontSize: '0.66rem',
            fontWeight: 700,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            borderBottom: '1px solid #30363d',
            flexShrink: 0,
          }}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <FileText size={13} />
            MARKDOWN PREVIEW
          </span>
          <span style={{ opacity: 0.75, fontWeight: 500 }}>{ext}</span>
        </div>
        <div
          className={`md-preview ${mode}`}
          style={{
            padding: mode === 'full' ? '14px 18px' : '8px 10px',
            overflow: mode === 'full' ? 'auto' : 'hidden',
            flex: 1,
            minHeight: 0,
          }}
        >
          <ReactMarkdown remarkPlugins={[remarkGfm]}>{textSnippet}</ReactMarkdown>
        </div>
      </div>
    );
  }

  // Live Text / JSON / Code Snippet Preview
  if (isText && textSnippet) {
    return (
      <div
        style={{
          width: '100%',
          height: '100%',
          background: '#0f172a',
          color: '#cbd5e1',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
        }}
      >
        <div
          style={{
            background: '#1e293b',
            color: '#93c5fd',
            padding: '5px 10px',
            fontSize: '0.66rem',
            fontWeight: 700,
            display: 'flex',
            alignItems: 'center',
            gap: 5,
            borderBottom: '1px solid #334155',
          }}
        >
          <FileCode size={13} />
          {ext}
        </div>
        <pre
          style={{
            margin: 0,
            padding: mode === 'full' ? '12px 14px' : '7px 9px',
            fontSize: mode === 'full' ? '0.78rem' : '0.62rem',
            lineHeight: 1.45,
            fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
            whiteSpace: 'pre-wrap',
            wordBreak: 'break-word',
            overflow: mode === 'full' ? 'auto' : 'hidden',
            flex: 1,
          }}
        >
          {textSnippet}
        </pre>
      </div>
    );
  }

  // Interactive Audio Player (MP3, WAV, OGG, M4A, FLAC)
  if (isAudio) {
    if (mode === 'full') {
      const progressPct = audioDuration > 0 ? Math.min(100, (audioTime / audioDuration) * 100) : 0;
      return (
        <div
          style={{
            width: '100%',
            height: '100%',
            background: 'radial-gradient(circle at 20% 20%, #7c3aed 0%, #3b0764 55%, #1e1b4b 100%)',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 20,
            color: '#fff',
          }}
        >
          <audio
            ref={audioRef}
            loop={audioLoop}
            muted={audioMuted}
            preload="metadata"
            src={url}
            onPlay={() => setAudioPlaying(true)}
            onPause={() => setAudioPlaying(false)}
            onEnded={() => setAudioPlaying(false)}
            onLoadedMetadata={() => {
              if (audioRef.current) setAudioDuration(audioRef.current.duration || 0);
            }}
            onTimeUpdate={() => {
              if (audioRef.current) setAudioTime(audioRef.current.currentTime || 0);
            }}
          />

          <div
            style={{
              width: '100%',
              maxWidth: 420,
              background: 'rgba(15, 10, 35, 0.45)',
              backdropFilter: 'blur(16px)',
              border: '1px solid rgba(255, 255, 255, 0.16)',
              borderRadius: 20,
              padding: '20px 22px',
              boxShadow: '0 20px 45px rgba(0, 0, 0, 0.45)',
              display: 'flex',
              flexDirection: 'column',
              gap: 14,
            }}
          >
            {/* Top Track Info */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
              <div
                style={{
                  width: 56,
                  height: 56,
                  borderRadius: 16,
                  background: 'linear-gradient(135deg, #a855f7, #6366f1)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  boxShadow: audioPlaying ? '0 0 24px rgba(168, 85, 247, 0.7)' : '0 6px 16px rgba(0,0,0,0.3)',
                  flexShrink: 0,
                  transition: 'box-shadow 0.3s ease',
                }}
              >
                <Music size={26} color="#fff" />
              </div>
              <div style={{ minWidth: 0, flex: 1 }}>
                <div
                  style={{
                    fontWeight: 700,
                    fontSize: '0.94rem',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {fileName}
                </div>
                <div style={{ fontSize: '0.74rem', color: '#c4b5fd', marginTop: 3 }}>
                  {ext} Audio {audioPlaying ? '· Playing' : ''}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setAudioMuted((m) => !m)}
                title={audioMuted ? 'Unmute' : 'Mute'}
                style={{
                  width: 34,
                  height: 34,
                  borderRadius: '50%',
                  border: '1px solid rgba(255,255,255,0.2)',
                  background: 'rgba(255,255,255,0.1)',
                  color: '#fff',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  cursor: 'pointer',
                  flexShrink: 0,
                }}
              >
                {audioMuted ? <VolumeX size={15} color="#fca5a5" /> : <Volume2 size={15} />}
              </button>
            </div>

            {/* Custom Progress / Seek Bar */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
              <input
                type="range"
                min={0}
                max={audioDuration || 100}
                step={0.1}
                value={audioTime}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  setAudioTime(val);
                  if (audioRef.current) audioRef.current.currentTime = val;
                }}
                style={{
                  width: '100%',
                  height: 6,
                  borderRadius: 999,
                  appearance: 'none',
                  WebkitAppearance: 'none',
                  background: `linear-gradient(to right, #c084fc ${progressPct}%, rgba(255,255,255,0.18) ${progressPct}%)`,
                  cursor: 'pointer',
                  accentColor: '#fff',
                }}
              />
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.72rem', color: '#ddd6fe' }}>
                <span>{fmtSec(audioTime)}</span>
                <span>{fmtSec(audioDuration)}</span>
              </div>
            </div>

            {/* Main Transport Controls */}
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 16 }}>
              <button
                type="button"
                onClick={() => {
                  if (audioRef.current) audioRef.current.currentTime = Math.max(0, audioRef.current.currentTime - 10);
                }}
                title="Back 10s"
                style={{
                  padding: '6px 10px',
                  borderRadius: 999,
                  border: '1px solid rgba(255,255,255,0.18)',
                  background: 'rgba(255,255,255,0.08)',
                  color: '#fff',
                  fontSize: '0.74rem',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 4,
                  cursor: 'pointer',
                }}
              >
                <RotateCcw size={13} /> 10s
              </button>

              <button
                type="button"
                onClick={() => {
                  const el = audioRef.current;
                  if (!el) return;
                  if (el.paused) el.play().catch(() => {});
                  else el.pause();
                }}
                title={audioPlaying ? 'Pause' : 'Play'}
                style={{
                  width: 50,
                  height: 50,
                  borderRadius: '50%',
                  border: 'none',
                  background: 'linear-gradient(135deg, #ffffff, #e9d5ff)',
                  color: '#3b0764',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  cursor: 'pointer',
                  boxShadow: '0 8px 24px rgba(168, 85, 247, 0.5)',
                }}
              >
                {audioPlaying ? <Pause size={22} /> : <Play size={22} style={{ marginLeft: 2 }} />}
              </button>

              <button
                type="button"
                onClick={() => {
                  if (audioRef.current) {
                    audioRef.current.currentTime = Math.min(audioDuration || Infinity, audioRef.current.currentTime + 10);
                  }
                }}
                title="Forward 10s"
                style={{
                  padding: '6px 10px',
                  borderRadius: 999,
                  border: '1px solid rgba(255,255,255,0.18)',
                  background: 'rgba(255,255,255,0.08)',
                  color: '#fff',
                  fontSize: '0.74rem',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 4,
                  cursor: 'pointer',
                }}
              >
                10s <RotateCw size={13} />
              </button>
            </div>

            {/* Speed & Loop Pills */}
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', justifyContent: 'center', paddingTop: 2 }}>
              {[0.75, 1, 1.25, 1.5, 2].map((rate) => (
                <button
                  key={rate}
                  type="button"
                  onClick={() => {
                    setAudioSpeed(rate);
                    if (audioRef.current) audioRef.current.playbackRate = rate;
                  }}
                  style={{
                    padding: '3px 9px',
                    borderRadius: 999,
                    border: '1px solid rgba(255,255,255,0.2)',
                    fontSize: '0.72rem',
                    fontWeight: 600,
                    cursor: 'pointer',
                    background: audioSpeed === rate ? '#fff' : 'rgba(255,255,255,0.1)',
                    color: audioSpeed === rate ? '#3b0764' : '#e9d5ff',
                  }}
                >
                  {rate}x
                </button>
              ))}
              <button
                type="button"
                onClick={() => setAudioLoop((l) => !l)}
                style={{
                  padding: '3px 10px',
                  borderRadius: 999,
                  border: '1px solid rgba(255,255,255,0.2)',
                  fontSize: '0.72rem',
                  fontWeight: 600,
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 4,
                  background: audioLoop ? '#22c55e' : 'rgba(255,255,255,0.1)',
                  color: '#fff',
                }}
              >
                <Repeat size={12} /> Loop
              </button>
            </div>
          </div>
        </div>
      );
    }

    return (
      <div
        style={{
          width: '100%',
          height: '100%',
          background: 'linear-gradient(145deg, #4c1d95, #6d28d9)',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 8,
          padding: 14,
          color: '#fff',
        }}
      >
        <audio
          ref={audioRef}
          preload="none"
          src={url}
          onPlay={() => setAudioPlaying(true)}
          onPause={() => setAudioPlaying(false)}
          onEnded={() => setAudioPlaying(false)}
        />
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            const el = audioRef.current;
            if (!el) return;
            if (el.paused) el.play().catch(() => {});
            else el.pause();
          }}
          title={audioPlaying ? 'Pause audio' : 'Play audio'}
          style={{
            width: 52,
            height: 52,
            borderRadius: '50%',
            background: 'rgba(255, 255, 255, 0.18)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            border: '1px solid rgba(255, 255, 255, 0.35)',
            cursor: 'pointer',
            color: '#fff',
          }}
        >
          {audioPlaying ? <Pause size={24} /> : <Play size={24} style={{ marginLeft: 2 }} />}
        </button>
        <span
          style={{
            fontSize: '0.72rem',
            fontWeight: 700,
            letterSpacing: 0.5,
            padding: '2px 10px',
            borderRadius: 999,
            background: 'rgba(0, 0, 0, 0.3)',
            color: '#c4b5fd',
          }}
        >
          {audioPlaying ? 'Playing...' : `${ext} Audio`}
        </span>
      </div>
    );
  }

  // Styled Google Drive-style Card for Spreadsheet (fallback), Word, PPT, Archive, Other
  const theme = isSpreadsheet
    ? { bg: 'linear-gradient(145deg, #14532d, #166534)', badge: '#22c55e', label: `${ext} Sheet`, Icon: FileSpreadsheet }
    : isDoc
      ? { bg: 'linear-gradient(145deg, #1e3a8a, #1d4ed8)', badge: '#60a5fa', label: `${ext} Document`, Icon: FileText }
      : isPpt
        ? { bg: 'linear-gradient(145deg, #7c2d12, #c2410c)', badge: '#fb923c', label: `${ext} Slides`, Icon: Presentation }
        : isArchive
          ? { bg: 'linear-gradient(145deg, #78350f, #b45309)', badge: '#fbbf24', label: `${ext} Archive`, Icon: FileArchive }
          : isAudio
            ? { bg: 'linear-gradient(145deg, #4c1d95, #6d28d9)', badge: '#c4b5fd', label: `${ext} Audio`, Icon: Music }
            : { bg: 'linear-gradient(145deg, #1e293b, #334155)', badge: '#94a3b8', label: ext, Icon: FileText };

  const { Icon } = theme;

  return (
    <div
      style={{
        width: '100%',
        height: '100%',
        background: theme.bg,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 8,
        padding: 14,
        color: '#fff',
      }}
    >
      <div
        style={{
          width: 52,
          height: 52,
          borderRadius: 14,
          background: 'rgba(255, 255, 255, 0.14)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          border: '1px solid rgba(255, 255, 255, 0.22)',
        }}
      >
        <Icon size={28} color="#fff" />
      </div>
      <span
        style={{
          fontSize: '0.72rem',
          fontWeight: 700,
          letterSpacing: 0.5,
          padding: '2px 10px',
          borderRadius: 999,
          background: 'rgba(0, 0, 0, 0.3)',
          color: theme.badge,
        }}
      >
        {loadingPreview ? `Loading ${ext} preview...` : theme.label}
      </span>
    </div>
  );
}
