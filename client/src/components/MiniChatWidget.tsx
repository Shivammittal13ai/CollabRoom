import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  Check,
  CheckCheck,
  ExternalLink,
  FileText,
  Film,
  Hash,
  Lock,
  Maximize2,
  Minus,
  Music,
  Send,
  X,
} from 'lucide-react';
import { api, type AuthContext } from '../lib/api';
import { getSocket } from '../lib/socket';
import type { ChatMessage, ChatRefItem, PresenceMember, RoomItem, RoomMember } from '../types';

interface MiniChatWidgetProps {
  open: boolean;
  onClose: () => void;
  onExpandToFull: () => void;
  roomCode: string;
  auth: AuthContext;
  activeChannel: string;
  messages: ChatMessage[];
  members: RoomMember[];
  onlineMembers: PresenceMember[];
  pendingRefItems: RoomItem[];
  onRemoveRefItem: (id: string) => void;
  onClearRefItems: () => void;
  onOpenMediaRef: (itemId: string) => void;
}

export function parseRefItems(val?: string | ChatRefItem | ChatRefItem[] | null): ChatRefItem[] {
  if (!val) return [];
  if (Array.isArray(val)) return val;
  if (typeof val === 'object') return [val];
  try {
    const parsed = JSON.parse(val);
    if (Array.isArray(parsed)) return parsed;
    if (parsed && typeof parsed === 'object') return [parsed as ChatRefItem];
    return [];
  } catch {
    return [];
  }
}

export function resolveRefKind(refItem: ChatRefItem): 'image' | 'video' | 'audio' | 'file' {
  if (refItem.kind === 'image' || refItem.kind === 'video' || refItem.kind === 'audio') {
    return refItem.kind;
  }
  const name = `${refItem.title || ''} ${refItem.url || ''}`.toLowerCase();
  if (/\.(mp3|wav|ogg|m4a|aac|flac|opus|wma)(\?|$|\s)/i.test(name)) return 'audio';
  if (/\.(mp4|mov|mkv|avi|webm|m4v)(\?|$|\s)/i.test(name)) return 'video';
  if (/\.(png|jpe?g|gif|webp|bmp|svg)(\?|$|\s)/i.test(name)) return 'image';
  return 'file';
}

function parseList(val?: string | string[]): string[] {
  if (Array.isArray(val)) return val;
  try { return JSON.parse(val || '[]'); } catch { return []; }
}

export function MiniChatWidget({
  open,
  onClose,
  onExpandToFull,
  roomCode,
  auth,
  activeChannel,
  messages,
  members,
  onlineMembers,
  pendingRefItems,
  onRemoveRefItem,
  onClearRefItems,
  onOpenMediaRef,
}: MiniChatWidgetProps) {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [minimized, setMinimized] = useState(false);
  const [error, setError] = useState('');
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const visibleMessages = useMemo(() => {
    if (activeChannel === 'group') {
      return messages.filter((m) => !m.recipient);
    }
    const target = activeChannel.toLowerCase();
    const me = auth.memberName.toLowerCase();
    return messages.filter((m) => {
      if (!m.recipient) return false;
      const s = m.sender.toLowerCase();
      const r = m.recipient.toLowerCase();
      return (s === me && r === target) || (s === target && r === me);
    });
  }, [messages, activeChannel, auth.memberName]);

  useEffect(() => {
    if (open && !minimized) {
      bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
      getSocket().emit('chat:mark_read', {
        roomCode,
        reader: auth.memberName,
        channel: activeChannel,
      });
      setTimeout(() => inputRef.current?.focus(), 60);
    }
  }, [open, minimized, visibleMessages.length, activeChannel, roomCode, auth.memberName]);

  useEffect(() => {
    if (open && pendingRefItems.length > 0) {
      setMinimized(false);
      setTimeout(() => inputRef.current?.focus(), 60);
    }
  }, [open, pendingRefItems.length]);

  if (!open) return null;

  const isPeerOnline =
    activeChannel !== 'group' &&
    onlineMembers.some((m) => m.name.toLowerCase() === activeChannel.toLowerCase());
  const peerAvatar =
    activeChannel !== 'group'
      ? members.find((m) => m.member_name.toLowerCase() === activeChannel.toLowerCase())?.avatar_url
      : null;

  async function handleSend(e: FormEvent) {
    e.preventDefault();
    const trimmed = text.trim();
    if (!trimmed && pendingRefItems.length === 0) return;
    setSending(true);
    setError('');
    const refPayload: ChatRefItem[] | null =
      pendingRefItems.length > 0
        ? pendingRefItems.map((it) => ({
            id: it.id,
            title: it.title,
            kind: it.kind,
            url: it.url,
            thumbUrl: it.thumbUrl || null,
          }))
        : null;
    try {
      await api.sendMessage(
        roomCode,
        trimmed ||
          (pendingRefItems.length === 1
            ? `Shared ${pendingRefItems[0].title}`
            : `Shared ${pendingRefItems.length} items`),
        activeChannel === 'group' ? null : activeChannel,
        auth,
        { msgType: 'text', refItem: refPayload }
      );
      setText('');
      if (pendingRefItems.length > 0) onClearRefItems();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to send');
    } finally {
      setSending(false);
    }
  }

  return (
    <div
      className="mini-chat-widget"
      style={{
        position: 'fixed',
        right: 16,
        bottom: 16,
        zIndex: 960,
        width: 'min(370px, calc(100vw - 24px))',
        height: minimized ? 'auto' : 'min(470px, 72dvh)',
        background: 'var(--bg-elevated)',
        border: '1px solid var(--border-strong)',
        borderRadius: 16,
        boxShadow: '0 20px 55px rgba(0, 0, 0, 0.55)',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
      }}
    >
      {/* Header */}
      <div
        onClick={() => minimized && setMinimized(false)}
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          padding: '10px 12px',
          background: 'var(--bg-card)',
          borderBottom: minimized ? 'none' : '1px solid var(--border)',
          cursor: minimized ? 'pointer' : 'default',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
          {activeChannel === 'group' ? (
            <Hash size={15} color="var(--accent-text)" />
          ) : (
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <span
                className="online-dot"
                style={{
                  background: isPeerOnline ? 'var(--success)' : 'var(--text-muted)',
                  opacity: isPeerOnline ? 1 : 0.4,
                }}
              />
              {peerAvatar && (
                <img
                  src={peerAvatar}
                  alt={activeChannel}
                  style={{ width: 20, height: 20, borderRadius: '50%', objectFit: 'cover' }}
                />
              )}
            </span>
          )}
          <span
            style={{
              fontWeight: 700,
              fontSize: '0.88rem',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {activeChannel === 'group' ? 'Group Chat' : activeChannel}
          </span>
          {activeChannel !== 'group' && (
            <Lock size={11} color="var(--text-muted)" style={{ flexShrink: 0 }} />
          )}
        </div>
        <div style={{ display: 'flex', gap: 4, flexShrink: 0 }}>
          <button
            type="button"
            className="btn btn-sm"
            style={{ padding: '4px 6px' }}
            onClick={(e) => {
              e.stopPropagation();
              onExpandToFull();
            }}
            title="Open full chat"
          >
            <Maximize2 size={13} />
          </button>
          <button
            type="button"
            className="btn btn-sm"
            style={{ padding: '4px 6px' }}
            onClick={(e) => {
              e.stopPropagation();
              setMinimized((m) => !m);
            }}
            title={minimized ? 'Restore' : 'Minimize'}
          >
            <Minus size={13} />
          </button>
          <button
            type="button"
            className="btn btn-sm"
            style={{ padding: '4px 6px' }}
            onClick={(e) => {
              e.stopPropagation();
              onClose();
            }}
            title="Close mini chat"
          >
            <X size={13} />
          </button>
        </div>
      </div>

      {!minimized && (
        <>
          {/* Messages */}
          <div
            style={{
              flex: 1,
              minHeight: 0,
              overflowY: 'auto',
              padding: 12,
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
            }}
          >
            {visibleMessages.length === 0 && (
              <div style={{ margin: 'auto', textAlign: 'center', fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                {pendingRefItems.length > 0
                  ? `Write a message about ${pendingRefItems.length === 1 ? `"${pendingRefItems[0].title}"` : `${pendingRefItems.length} selected items`} below.`
                  : 'No messages yet. Start the conversation!'}
              </div>
            )}

            {visibleMessages.map((m) => {
              const isMe = m.sender.toLowerCase() === auth.memberName.toLowerCase();
              const refItems = parseRefItems(m.ref_item);
              const readBy = parseList(m.read_by).filter((n) => n.toLowerCase() !== auth.memberName.toLowerCase());
              const deliveredTo = parseList(m.delivered_to).filter(
                (n) => n.toLowerCase() !== auth.memberName.toLowerCase()
              );

              return (
                <div
                  key={m.id}
                  style={{
                    alignSelf: m.msg_type === 'call' ? 'center' : isMe ? 'flex-end' : 'flex-start',
                    maxWidth: '85%',
                    background: m.msg_type === 'call' ? 'var(--bg-card)' : isMe ? 'var(--accent)' : 'var(--bg-card)',
                    color: m.msg_type === 'call' ? 'var(--text)' : isMe ? '#fff' : 'var(--text)',
                    border: m.msg_type === 'call' || !isMe ? '1px solid var(--border)' : 'none',
                    borderRadius: m.msg_type === 'call' ? 999 : 12,
                    padding: m.msg_type === 'call' ? '4px 10px' : '7px 10px',
                    fontSize: '0.82rem',
                  }}
                >
                  {!isMe && m.msg_type !== 'call' && (
                    <div style={{ fontSize: '0.7rem', fontWeight: 700, color: 'var(--accent-text)', marginBottom: 2 }}>
                      {m.sender}
                    </div>
                  )}

                  {refItems.length > 0 && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginBottom: 5 }}>
                      {refItems.map((refItem) => {
                        const kind = resolveRefKind(refItem);
                        return (
                        <button
                          key={refItem.id}
                          type="button"
                          onClick={() => onOpenMediaRef(refItem.id)}
                          style={{
                            width: '100%',
                            display: 'flex',
                            alignItems: 'center',
                            gap: 8,
                            padding: 6,
                            borderRadius: 8,
                            border: '1px solid rgba(255,255,255,0.2)',
                            background: isMe ? 'rgba(0,0,0,0.2)' : 'var(--bg-elevated)',
                            color: 'inherit',
                            cursor: 'pointer',
                            textAlign: 'left',
                          }}
                        >
                          {kind === 'image' ? (
                            <img
                              src={refItem.url}
                              alt={refItem.title}
                              style={{ width: 34, height: 34, borderRadius: 6, objectFit: 'cover', flexShrink: 0 }}
                            />
                          ) : (
                            <div
                              style={{
                                width: 34,
                                height: 34,
                                borderRadius: 6,
                                background:
                                  kind === 'video'
                                    ? 'rgba(99, 102, 241, 0.22)'
                                    : kind === 'audio'
                                      ? 'rgba(168, 85, 247, 0.22)'
                                      : 'rgba(255,255,255,0.1)',
                                color:
                                  kind === 'video'
                                    ? '#a5b4fc'
                                    : kind === 'audio'
                                      ? '#d8b4fe'
                                      : 'inherit',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                flexShrink: 0,
                              }}
                            >
                              {kind === 'video' ? (
                                <Film size={16} />
                              ) : kind === 'audio' ? (
                                <Music size={16} />
                              ) : (
                                <FileText size={16} />
                              )}
                            </div>
                          )}
                          <div style={{ minWidth: 0, flex: 1 }}>
                            <div
                              style={{
                                fontWeight: 600,
                                fontSize: '0.75rem',
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                whiteSpace: 'nowrap',
                              }}
                            >
                              {refItem.title}
                            </div>
                            <div style={{ fontSize: '0.67rem', opacity: 0.8, display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                              <ExternalLink size={10} /> Open media
                            </div>
                          </div>
                        </button>
                        );
                      })}
                    </div>
                  )}

                  <div style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{m.body}</div>

                  {m.msg_type !== 'call' && (
                    <div
                      style={{
                        fontSize: '0.64rem',
                        opacity: 0.78,
                        marginTop: 2,
                        display: 'flex',
                        justifyContent: 'flex-end',
                        alignItems: 'center',
                        gap: 3,
                      }}
                    >
                      <span>{new Date(m.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                      {isMe &&
                        (readBy.length > 0 ? (
                          <CheckCheck size={12} color="#38bdf8" />
                        ) : deliveredTo.length > 0 ? (
                          <CheckCheck size={12} />
                        ) : (
                          <Check size={12} />
                        ))}
                    </div>
                  )}
                </div>
              );
            })}
            <div ref={bottomRef} />
          </div>

          {/* Composer */}
          <div style={{ padding: '8px 10px', borderTop: '1px solid var(--border)', background: 'var(--bg-card)' }}>
            {error && <div style={{ color: '#fca5a5', fontSize: '0.74rem', marginBottom: 4 }}>{error}</div>}
            {pendingRefItems.length > 0 && (
              <div
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  gap: 6,
                  marginBottom: 6,
                  maxHeight: 92,
                  overflowY: 'auto',
                }}
              >
                {pendingRefItems.map((it) => (
                  <div
                    key={it.id}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 6,
                      padding: '4px 7px',
                      borderRadius: 8,
                      background: 'var(--bg-elevated)',
                      borderLeft: '3px solid var(--accent)',
                      fontSize: '0.72rem',
                      maxWidth: '100%',
                    }}
                  >
                    {it.kind === 'image' ? (
                      <img
                        src={it.url}
                        alt={it.title}
                        style={{ width: 20, height: 20, borderRadius: 4, objectFit: 'cover', flexShrink: 0 }}
                      />
                    ) : (
                      <FileText size={13} color="var(--accent-text)" style={{ flexShrink: 0 }} />
                    )}
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 130, fontWeight: 600 }}>
                      {it.title}
                    </span>
                    <button
                      type="button"
                      className="btn btn-sm"
                      style={{ padding: '1px 4px' }}
                      onClick={() => onRemoveRefItem(it.id)}
                      title="Remove reference"
                    >
                      <X size={11} />
                    </button>
                  </div>
                ))}
              </div>
            )}

            <form onSubmit={handleSend} style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              <input
                ref={inputRef}
                className="input"
                style={{ padding: '7px 10px', fontSize: '0.82rem' }}
                placeholder={
                  activeChannel === 'group' ? 'Message group about this...' : `Message ${activeChannel}...`
                }
                value={text}
                onChange={(e) => setText(e.target.value)}
              />
              <button type="submit" className="btn btn-sm btn-primary" disabled={sending}>
                <Send size={14} />
              </button>
            </form>
          </div>
        </>
      )}
    </div>
  );
}
