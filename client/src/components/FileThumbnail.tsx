import { useEffect, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { readSheet } from 'read-excel-file/browser';
import { FileArchive, FileCode, FileSpreadsheet, FileText, Music, Pause, Play, Presentation, Repeat } from 'lucide-react';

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
  const isDoc =
    ext === 'DOC' ||
    ext === 'DOCX' ||
    ext === 'RTF' ||
    ext === 'ODT' ||
    mimeType.includes('wordprocessing') ||
    mimeType.includes('msword');
  const isPpt =
    ext === 'PPT' ||
    ext === 'PPTX' ||
    ext === 'ODP' ||
    mimeType.includes('presentation') ||
    mimeType.includes('powerpoint');
  const isArchive = ['ZIP', 'RAR', '7Z', 'TAR', 'GZ'].includes(ext) || mimeType.includes('zip');
  const isAudio = mimeType.startsWith('audio/') || ['MP3', 'WAV', 'OGG', 'M4A', 'FLAC'].includes(ext);
  const isMarkdown = ext === 'MD' || ext === 'MDX' || mimeType === 'text/markdown';
  const isText = TEXT_EXTS.has(ext) || mimeType.startsWith('text/');

  const [sheetRows, setSheetRows] = useState<string[][] | null>(null);
  const [textSnippet, setTextSnippet] = useState<string | null>(null);
  const [audioPlaying, setAudioPlaying] = useState(false);
  const [audioSpeed, setAudioSpeed] = useState(1);
  const [audioLoop, setAudioLoop] = useState(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);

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
  }, [url, isXlsx, isCsv, isText, mode]);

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
      return (
        <div
          style={{
            width: '100%',
            height: '100%',
            background: 'linear-gradient(145deg, #3b0764, #5b21b6)',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 16,
            padding: 20,
            color: '#fff',
          }}
        >
          <div
            style={{
              width: 68,
              height: 68,
              borderRadius: 18,
              background: 'rgba(255, 255, 255, 0.14)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              border: '1px solid rgba(255, 255, 255, 0.25)',
            }}
          >
            <Music size={34} color="#fff" />
          </div>
          <div style={{ textAlign: 'center', maxWidth: '90%' }}>
            <div style={{ fontWeight: 700, fontSize: '0.92rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {fileName}
            </div>
            <div style={{ fontSize: '0.74rem', color: '#ddd6fe', marginTop: 2 }}>{ext} Audio</div>
          </div>
          <audio
            ref={audioRef}
            controls
            loop={audioLoop}
            preload="metadata"
            src={url}
            onPlay={() => setAudioPlaying(true)}
            onPause={() => setAudioPlaying(false)}
            onEnded={() => setAudioPlaying(false)}
            style={{ width: '100%', maxWidth: 420 }}
          />
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', justifyContent: 'center' }}>
            {[0.75, 1, 1.25, 1.5, 2].map((rate) => (
              <button
                key={rate}
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  setAudioSpeed(rate);
                  if (audioRef.current) audioRef.current.playbackRate = rate;
                }}
                style={{
                  padding: '3px 9px',
                  fontSize: '0.74rem',
                  background: audioSpeed === rate ? '#fff' : 'rgba(255,255,255,0.14)',
                  color: audioSpeed === rate ? '#3b0764' : '#fff',
                  borderColor: 'rgba(255,255,255,0.25)',
                }}
              >
                {rate}x
              </button>
            ))}
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setAudioLoop((l) => !l)}
              style={{
                padding: '3px 9px',
                fontSize: '0.74rem',
                background: audioLoop ? '#22c55e' : 'rgba(255,255,255,0.14)',
                color: '#fff',
                borderColor: 'rgba(255,255,255,0.25)',
              }}
            >
              <Repeat size={12} /> Loop
            </button>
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
        {theme.label}
      </span>
    </div>
  );
}
