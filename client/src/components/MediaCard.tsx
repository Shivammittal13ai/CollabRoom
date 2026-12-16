import { useState, type MouseEvent } from 'react';
import {
  Check,
  CheckCircle2,
  Clock,
  CopyCheck,
  Download,
  Edit3,
  FileText,
  Film,
  Image as ImageIcon,
  Music,
  Trash2,
  XCircle,
} from 'lucide-react';
import type { MemberRole, RoomItem } from '../types';
import { getDisplayTags } from '../lib/smartTags';
import { PdfThumbnail } from './PdfThumbnail';
import { FileThumbnail } from './FileThumbnail';

interface MediaCardProps {
  item: RoomItem;
  myRole: MemberRole;
  memberName: string;
  selected?: boolean;
  onToggleSelect?: (item: RoomItem) => void;
  onOpen: (item: RoomItem) => void;
  onMediaMenu?: (item: RoomItem, e: MouseEvent) => void;
  onDelete: (item: RoomItem) => void;
  onApprove: (item: RoomItem) => void;
  onReject: (item: RoomItem) => void;
}

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function MediaCard({
  item,
  myRole,
  memberName,
  selected = false,
  onToggleSelect,
  onOpen,
  onMediaMenu,
  onDelete,
  onApprove,
  onReject,
}: MediaCardProps) {
  const [thumbBroken, setThumbBroken] = useState(false);
  const displayTags = getDisplayTags(item);
  const reactionEntries = Object.entries(item.reactions || {});
  const cacheBustUrl = `${item.url}?v=${item.updated_at}`;
  const isPdf = item.mime_type === 'application/pdf' || item.original_name.toLowerCase().endsWith('.pdf');
  const isAudio =
    item.kind === 'audio' ||
    item.mime_type.startsWith('audio/') ||
    /\.(mp3|wav|ogg|m4a|flac|aac|wma|opus)$/i.test(item.original_name);
  const displayKind = isAudio ? 'audio' : item.kind;
  const canDelete =
    myRole === 'admin' ||
    (myRole === 'editor' && item.uploaded_by.toLowerCase() === memberName.toLowerCase());

  return (
    <article
      className="media-card"
      style={selected ? { borderColor: 'var(--accent)', boxShadow: '0 0 0 2px rgba(99, 102, 241, 0.35)' } : undefined}
    >
      <div className="media-thumb" onClick={(e) => (onMediaMenu ? onMediaMenu(item, e) : onOpen(item))}>
        {item.kind === 'image' && <img src={cacheBustUrl} alt={item.title} loading="lazy" />}
        {item.kind === 'video' &&
          (item.thumbUrl && !thumbBroken ? (
            <img
              src={`${item.thumbUrl}?v=${item.updated_at}`}
              alt={item.title}
              loading="lazy"
              onError={() => setThumbBroken(true)}
            />
          ) : (
            <video src={`${cacheBustUrl}#t=0.5`} muted preload="metadata" playsInline />
          ))}
        {item.kind === 'file' && isPdf && <PdfThumbnail url={cacheBustUrl} />}
        {(item.kind === 'audio' || (item.kind === 'file' && !isPdf)) && (
          <FileThumbnail url={cacheBustUrl} fileName={item.original_name} mimeType={item.mime_type} />
        )}
        <span className="kind-badge">
          {displayKind === 'image' && <ImageIcon size={11} style={{ marginRight: 4, verticalAlign: 'middle' }} />}
          {displayKind === 'video' && <Film size={11} style={{ marginRight: 4, verticalAlign: 'middle' }} />}
          {displayKind === 'audio' && <Music size={11} style={{ marginRight: 4, verticalAlign: 'middle' }} />}
          {displayKind === 'file' && <FileText size={11} style={{ marginRight: 4, verticalAlign: 'middle' }} />}
          {displayKind}
        </span>

        {item.status === 'pending' && (
          <span
            className="kind-badge"
            style={{
              left: 'auto',
              right: 8,
              background: 'rgba(234, 179, 8, 0.25)',
              borderColor: 'rgba(234, 179, 8, 0.6)',
              color: '#fde047',
            }}
          >
            <Clock size={11} style={{ marginRight: 4, verticalAlign: 'middle' }} />
            Pending
          </span>
        )}

        {item.duplicate_of && item.status !== 'pending' && (
          <span
            className="kind-badge"
            style={{
              left: 'auto',
              right: 8,
              background: 'rgba(249, 115, 22, 0.25)',
              borderColor: 'rgba(249, 115, 22, 0.65)',
              color: '#fdba74',
            }}
          >
            <CopyCheck size={11} style={{ marginRight: 4, verticalAlign: 'middle' }} />
            Similar
          </span>
        )}

        {item.status === 'approved' && onToggleSelect && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onToggleSelect(item);
            }}
            title={selected ? 'Deselect item' : 'Select item'}
            aria-label={selected ? 'Deselect item' : 'Select item'}
            style={{
              position: 'absolute',
              bottom: 8,
              right: 8,
              width: 26,
              height: 26,
              borderRadius: 8,
              border: selected ? '2px solid #fff' : '1.5px solid rgba(255,255,255,0.65)',
              background: selected ? 'var(--accent)' : 'rgba(11, 14, 20, 0.72)',
              color: '#fff',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: 0,
            }}
          >
            {selected && <Check size={14} strokeWidth={3} />}
          </button>
        )}
      </div>

      <div className="media-info">
        <div className="media-title" title={item.title}>
          {item.title}
        </div>
        <div className="media-sub">
          <span>by {item.uploaded_by}</span>
          <span>{formatBytes(item.size)}</span>
        </div>

        {displayTags.length > 0 && (
          <div className="tag-row">
            {displayTags.slice(0, 3).map((tag) => (
              <span key={tag} className="tag-chip">
                #{tag}
              </span>
            ))}
          </div>
        )}

        {reactionEntries.length > 0 && (
          <div className="tag-row">
            {reactionEntries.map(([emoji, users]) => (
              <span key={emoji} className="count-pill">
                {emoji} {users.length}
              </span>
            ))}
          </div>
        )}

        {item.status === 'pending' && myRole === 'admin' ? (
          <div className="card-actions">
            <button type="button" className="btn btn-sm btn-primary" onClick={() => onApprove(item)}>
              <CheckCircle2 size={13} /> Approve
            </button>
            <button type="button" className="btn btn-sm btn-danger" onClick={() => onReject(item)}>
              <XCircle size={13} /> Reject
            </button>
          </div>
        ) : (
          <div className="card-actions">
            <button type="button" className="btn btn-sm" onClick={() => onOpen(item)}>
              <Edit3 size={13} />
              {myRole === 'viewer' ? 'View' : 'Open / Edit'}
            </button>
            <div style={{ display: 'flex', gap: 5 }}>
              <a
                href={cacheBustUrl}
                download={item.original_name}
                className="btn btn-sm"
                title="Download"
                style={{ textDecoration: 'none' }}
              >
                <Download size={13} />
              </a>
              {canDelete && (
                <button
                  type="button"
                  className="btn btn-sm btn-danger"
                  title="Delete"
                  onClick={() => onDelete(item)}
                >
                  <Trash2 size={13} />
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </article>
  );
}
