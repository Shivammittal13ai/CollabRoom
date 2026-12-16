import { useEffect, useState, type FormEvent } from 'react';
import { ArrowLeft, Camera, Download, History, MessageSquare, RotateCcw, Save, Send, X } from 'lucide-react';
import { api, type AuthContext } from '../lib/api';
import type { Comment, Folder, ItemVersion, MemberRole, RoomItem } from '../types';
import { Modal } from './Modal';
import { FileThumbnail } from './FileThumbnail';
import { ImageEditor } from './ImageEditor';
import { VideoTrimmer } from './VideoTrimmer';

interface MediaEditorModalProps {
  item: RoomItem | null;
  folders: Folder[];
  roomCode: string;
  myRole: MemberRole;
  auth: AuthContext;
  onClose: () => void;
  incomingComment: Comment | null;
  returnToChatLabel?: string | null;
  onBackToChat?: () => void;
}

const QUICK_EMOJIS = ['❤️', '🔥', '😂', '👏', '👀'];

export function MediaEditorModal({
  item,
  folders,
  roomCode,
  myRole,
  auth,
  onClose,
  incomingComment,
  returnToChatLabel,
  onBackToChat,
}: MediaEditorModalProps) {
  const [title, setTitle] = useState('');
  const [caption, setCaption] = useState('');
  const [tagsInput, setTagsInput] = useState('');
  const [folderId, setFolderId] = useState<string>('');
  const [saving, setSaving] = useState(false);
  const [comments, setComments] = useState<Comment[]>([]);
  const [versions, setVersions] = useState<ItemVersion[]>([]);
  const [commentText, setCommentText] = useState('');
  const [error, setError] = useState('');

  const readOnly = myRole === 'viewer';

  useEffect(() => {
    if (!item) return;
    setTitle(item.title);
    setCaption(item.caption);
    setTagsInput(item.tags.join(', '));
    setFolderId(item.folder_id || '');
    setError('');
    api.getComments(roomCode, item.id, auth).then(setComments).catch(() => {});
    api.getVersions(roomCode, item.id, auth).then(setVersions).catch(() => {});
  }, [item?.id, item?.updated_at, roomCode, auth.memberName, auth.passcode]);

  useEffect(() => {
    if (incomingComment && item && incomingComment.item_id === item.id) {
      setComments((prev) =>
        prev.some((c) => c.id === incomingComment.id) ? prev : [...prev, incomingComment]
      );
    }
  }, [incomingComment, item]);

  if (!item) return null;

  async function handleSaveMetadata(e: FormEvent) {
    e.preventDefault();
    if (!item || readOnly) return;
    setSaving(true);
    setError('');
    try {
      const tags = tagsInput
        .split(',')
        .map((t) => t.trim().replace(/^#/, ''))
        .filter(Boolean);
      await api.updateItem(
        roomCode,
        item.id,
        {
          title: title.trim() || item.title,
          caption,
          tags,
          folder_id: folderId || null,
        },
        auth
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save details');
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveImageReplace(blob: Blob, filename: string) {
    if (!item || readOnly) return;
    setSaving(true);
    setError('');
    try {
      await api.replaceItemFile(roomCode, item.id, blob, filename, auth);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save image');
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveImageCopy(blob: Blob, filename: string) {
    if (!item || readOnly) return;
    setSaving(true);
    setError('');
    try {
      await api.saveItemAsCopy(roomCode, item.id, blob, filename, `${item.title} (edited)`, auth);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save copy');
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveTrimRange(trimStart: number, trimEnd: number) {
    if (!item || readOnly) return;
    setSaving(true);
    setError('');
    try {
      await api.updateItem(roomCode, item.id, { trim_start: trimStart, trim_end: trimEnd }, auth);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save trim markers');
    } finally {
      setSaving(false);
    }
  }

  async function handleServerFfmpegTrim(
    trimStart: number,
    trimEnd: number,
    mode: 'replace' | 'copy',
    compress: boolean
  ) {
    if (!item || readOnly) return;
    setSaving(true);
    setError('');
    try {
      await api.trimVideoServer(roomCode, item.id, { trimStart, trimEnd, mode, compress }, auth);
      if (mode === 'copy') onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'FFmpeg trim failed');
    } finally {
      setSaving(false);
    }
  }

  async function handleRevertVersion(versionId: string) {
    if (!item || readOnly) return;
    setSaving(true);
    setError('');
    try {
      await api.revertVersion(roomCode, item.id, versionId, auth);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to revert version');
    } finally {
      setSaving(false);
    }
  }

  async function handleAddComment(e: FormEvent) {
    e.preventDefault();
    if (!item || !commentText.trim()) return;
    const text = commentText.trim();
    setCommentText('');
    await api.addComment(roomCode, item.id, text, auth);
  }

  async function handleReaction(emoji: string) {
    if (!item) return;
    await api.toggleReaction(roomCode, item.id, emoji, auth);
  }

  const cacheBustUrl = `${item.url}?v=${item.updated_at}`;
  const exifEntries = Object.entries(item.exif || {}).filter(([, val]) => Boolean(val));

  return (
    <Modal open={Boolean(item)} onClose={onClose} labelledBy="editor-modal-title">
      <div className="modal-shell">
        <div className="modal-header">
          <div style={{ minWidth: 0 }}>
            <h1 id="editor-modal-title" style={{ margin: 0, fontSize: '1.05rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {item.title}
            </h1>
            <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>
              Uploaded by {item.uploaded_by} · Last updated by {item.updated_by}
              {item.storage_provider === 's3' ? ' · Cloud S3/R2' : ''}
              {readOnly ? ' · Read-only (Viewer)' : ''}
            </div>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {onBackToChat && (
              <button type="button" className="btn btn-sm btn-primary" onClick={onBackToChat}>
                <ArrowLeft size={14} /> {returnToChatLabel || 'Back to Chat'}
              </button>
            )}
            <a href={cacheBustUrl} download={item.original_name} className="btn btn-sm" style={{ textDecoration: 'none' }}>
              <Download size={14} /> Download
            </a>
            <button type="button" className="btn btn-sm" onClick={onClose} aria-label="Close dialog">
              <X size={16} />
            </button>
          </div>
        </div>

        <div className="modal-body">
          {error && (
            <div className="error-banner" style={{ gridColumn: '1 / -1', marginBottom: 0 }}>
              {error}
            </div>
          )}

          <div style={{ minWidth: 0 }}>
            {item.kind === 'image' && (
              <ImageEditor
                item={item}
                roomCode={roomCode}
                memberName={auth.memberName}
                readOnly={readOnly}
                saving={saving}
                onSaveReplace={handleSaveImageReplace}
                onSaveCopy={handleSaveImageCopy}
              />
            )}
            {item.kind === 'video' && (
              <VideoTrimmer
                item={item}
                readOnly={readOnly}
                saving={saving}
                onSaveTrimRange={handleSaveTrimRange}
                onServerFfmpegTrim={handleServerFfmpegTrim}
              />
            )}
            {(item.kind === 'file' || item.kind === 'audio') && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 }}>
                <div className="canvas-wrap" style={{ display: 'block', height: 380, padding: 0, overflow: 'hidden' }}>
                  {item.mime_type === 'application/pdf' || item.original_name.toLowerCase().endsWith('.pdf') ? (
                    <iframe
                      src={cacheBustUrl}
                      title={item.title}
                      style={{ width: '100%', height: '100%', border: 'none', borderRadius: 8 }}
                    />
                  ) : (
                    <FileThumbnail
                      url={cacheBustUrl}
                      fileName={item.original_name}
                      mimeType={item.mime_type}
                      mode="full"
                    />
                  )}
                </div>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                  <div style={{ fontSize: '0.82rem', color: 'var(--text-muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {item.original_name}
                  </div>
                  <a href={cacheBustUrl} download={item.original_name} className="btn btn-sm btn-primary" style={{ textDecoration: 'none', flexShrink: 0 }}>
                    <Download size={14} /> Download File
                  </a>
                </div>
              </div>
            )}
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 14, minWidth: 0 }}>
            <form onSubmit={handleSaveMetadata} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div className="field" style={{ marginBottom: 0 }}>
                <label htmlFor="edit-title">Name / Title</label>
                <input
                  id="edit-title"
                  className="input"
                  disabled={readOnly}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                />
              </div>
              <div className="field" style={{ marginBottom: 0 }}>
                <label htmlFor="edit-folder">Folder / Album</label>
                <select
                  id="edit-folder"
                  className="input"
                  disabled={readOnly}
                  value={folderId}
                  onChange={(e) => setFolderId(e.target.value)}
                >
                  <option value="">Unfiled (Room Root)</option>
                  {folders.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field" style={{ marginBottom: 0 }}>
                <label htmlFor="edit-caption">Caption / Notes</label>
                <textarea
                  id="edit-caption"
                  className="input"
                  rows={2}
                  disabled={readOnly}
                  placeholder="Add a description..."
                  value={caption}
                  onChange={(e) => setCaption(e.target.value)}
                />
              </div>
              <div className="field" style={{ marginBottom: 0 }}>
                <label htmlFor="edit-tags">Tags (auto-tagged + custom, comma separated)</label>
                <input
                  id="edit-tags"
                  className="input"
                  disabled={readOnly}
                  placeholder="trip, highlight, final"
                  value={tagsInput}
                  onChange={(e) => setTagsInput(e.target.value)}
                />
              </div>
              {!readOnly && (
                <button type="submit" className="btn btn-primary btn-sm" disabled={saving}>
                  <Save size={14} /> {saving ? 'Saving...' : 'Save Details'}
                </button>
              )}
            </form>

            {exifEntries.length > 0 && (
              <div className="editor-controls" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 6 }}>
                <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Camera size={13} /> EXIF &amp; Media Metadata
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '4px 10px', fontSize: '0.76rem' }}>
                  {exifEntries.map(([k, v]) => (
                    <div key={k} style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      <span style={{ color: 'var(--text-muted)', textTransform: 'capitalize' }}>{k}: </span>
                      <span>{String(v)}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {versions.length > 0 && (
              <div>
                <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: 6, marginBottom: 6 }}>
                  <History size={13} /> Version History ({versions.length})
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 120, overflowY: 'auto' }}>
                  {versions.map((v) => (
                    <div
                      key={v.id}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 8,
                        padding: '6px 9px',
                        borderRadius: 8,
                        background: 'rgba(11, 14, 20, 0.55)',
                        border: '1px solid var(--border)',
                        fontSize: '0.78rem',
                      }}
                    >
                      <div>
                        <div style={{ fontWeight: 500 }}>{v.note || 'Previous version'}</div>
                        <div style={{ color: 'var(--text-muted)', fontSize: '0.72rem' }}>
                          by {v.edited_by} · {new Date(v.created_at).toLocaleTimeString()}
                        </div>
                      </div>
                      {!readOnly && (
                        <button
                          type="button"
                          className="btn btn-sm"
                          disabled={saving}
                          onClick={() => handleRevertVersion(v.id)}
                        >
                          <RotateCcw size={12} /> Revert
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div>
              <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)', marginBottom: 6 }}>Reactions</div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {QUICK_EMOJIS.map((emoji) => {
                  const users = item.reactions?.[emoji] || [];
                  const active = users.includes(auth.memberName);
                  return (
                    <button
                      key={emoji}
                      type="button"
                      className={`btn btn-sm ${active ? 'btn-primary' : ''}`}
                      onClick={() => handleReaction(emoji)}
                      title={users.join(', ')}
                    >
                      {emoji} {users.length > 0 ? users.length : ''}
                    </button>
                  );
                })}
              </div>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, flex: 1 }}>
              <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: 6 }}>
                <MessageSquare size={13} /> Comments ({comments.length})
              </div>
              <div className="comments-box">
                {comments.length === 0 && (
                  <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>No comments yet.</div>
                )}
                {comments.map((c) => (
                  <div key={c.id} className="comment-item">
                    <div style={{ fontWeight: 600, fontSize: '0.78rem', color: '#c7d2fe' }}>{c.author}</div>
                    <div>{c.body}</div>
                  </div>
                ))}
              </div>
              <form onSubmit={handleAddComment} style={{ display: 'flex', gap: 6, marginTop: 'auto' }}>
                <input
                  className="input"
                  placeholder="Write a comment..."
                  value={commentText}
                  onChange={(e) => setCommentText(e.target.value)}
                />
                <button type="submit" className="btn btn-primary btn-sm" aria-label="Send comment">
                  <Send size={14} />
                </button>
              </form>
            </div>
          </div>
        </div>
      </div>
    </Modal>
  );
}
