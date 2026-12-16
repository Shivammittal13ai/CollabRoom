import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Hash, Lock, MessageCircle, Search, Send, Smile, Sticker, Users, X, Film } from 'lucide-react';
import { api, type AuthContext } from '../lib/api';
import { getSocket } from '../lib/socket';
import type { ChatMessage, PresenceMember, RoomMember } from '../types';
import { Modal } from './Modal';

interface ChatModalProps {
  open: boolean;
  onClose: () => void;
  roomCode: string;
  auth: AuthContext;
  messages: ChatMessage[];
  members: RoomMember[];
  onlineMembers: PresenceMember[];
  unreadByChannel: Record<string, number>;
  activeChannel: string; // 'group' or member_name
  onSelectChannel: (channel: string) => void;
}

const EMOJI_GROUPS = [
  { label: 'Smileys', items: ['😀', '😂', '🥹', '😍', '🤩', '😎', '🥳', '🤔', '😭', '🤯', '🙏', '🔥'] },
  { label: 'Reactions', items: ['❤️', '💯', '👏', '👍', '🙌', '✨', '🎉', '🚀', '👀', '🫶', '🫡', '🤝'] },
  { label: 'Trips & Media', items: ['📸', '🎥', '🌴', '🏖️', '⛰️', '✈️', '🚗', '🍕', '☕', '🌅', '🎶', '🎁'] },
];

const STICKER_PACK = [
  { id: 'letsgo', emoji: '🚀', label: "LET'S GO!", bg: 'linear-gradient(135deg, #6366f1, #8b5cf6)' },
  { id: 'fire', emoji: '🔥', label: 'SO FIRE!', bg: 'linear-gradient(135deg, #f97316, #ef4444)' },
  { id: 'love', emoji: '😍', label: 'LOVE IT', bg: 'linear-gradient(135deg, #ec4899, #f43f5e)' },
  { id: 'lol', emoji: '🤣', label: 'HAHA LOL', bg: 'linear-gradient(135deg, #eab308, #f59e0b)' },
  { id: 'approved', emoji: '✅', label: 'APPROVED', bg: 'linear-gradient(135deg, #22c55e, #10b981)' },
  { id: 'trip', emoji: '🌴', label: 'TRIP TIME', bg: 'linear-gradient(135deg, #06b6d4, #3b82f6)' },
  { id: 'party', emoji: '🥳', label: 'PARTY!', bg: 'linear-gradient(135deg, #a855f7, #ec4899)' },
  { id: 'omg', emoji: '🤯', label: 'MIND BLOWN', bg: 'linear-gradient(135deg, #6366f1, #06b6d4)' },
  { id: 'cheers', emoji: '🥂', label: 'CHEERS!', bg: 'linear-gradient(135deg, #f59e0b, #fbbf24)' },
  { id: 'chill', emoji: '😎', label: 'CHILLIN', bg: 'linear-gradient(135deg, #3b82f6, #6366f1)' },
  { id: 'snap', emoji: '📸', label: 'NICE SHOT', bg: 'linear-gradient(135deg, #14b8a6, #0ea5e9)' },
  { id: 'heart', emoji: '🫶', label: 'THANK YOU', bg: 'linear-gradient(135deg, #f43f5e, #fb7185)' },
];

export function ChatModal({
  open,
  onClose,
  roomCode,
  auth,
  messages,
  members,
  onlineMembers,
  unreadByChannel,
  activeChannel,
  onSelectChannel,
}: ChatModalProps) {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [typingUser, setTypingUser] = useState<string | null>(null);
  const [pickerTab, setPickerTab] = useState<'none' | 'emoji' | 'gif' | 'sticker'>('none');
  const [gifQuery, setGifQuery] = useState('');
  const [gifs, setGifs] = useState<Array<{ id: string; title: string; url: string }>>([]);
  const [customGifUrl, setCustomGifUrl] = useState('');
  const bottomRef = useRef<HTMLDivElement>(null);
  const lastTypingEmitRef = useRef(0);

  const onlineSet = useMemo(
    () => new Set(onlineMembers.map((m) => m.name.toLowerCase())),
    [onlineMembers]
  );

  const peerNames = useMemo(() => {
    const map = new Map<string, string>();
    for (const m of members) {
      if (m.member_name.toLowerCase() !== auth.memberName.toLowerCase()) {
        map.set(m.member_name.toLowerCase(), m.member_name);
      }
    }
    for (const m of onlineMembers) {
      if (m.name.toLowerCase() !== auth.memberName.toLowerCase()) {
        map.set(m.name.toLowerCase(), m.name);
      }
    }
    return Array.from(map.values());
  }, [members, onlineMembers, auth.memberName]);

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
    if (open) {
      bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [open, visibleMessages.length, activeChannel]);

  useEffect(() => {
    if (pickerTab === 'gif') {
      const t = setTimeout(() => {
        api.searchGifs(gifQuery).then(setGifs).catch(() => {});
      }, 200);
      return () => clearTimeout(t);
    }
  }, [pickerTab, gifQuery]);

  useEffect(() => {
    const socket = getSocket();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onTyping = ({ sender, recipient }: { sender: string; recipient: string | null }) => {
      if (sender.toLowerCase() === auth.memberName.toLowerCase()) return;
      const matchesGroup = activeChannel === 'group' && !recipient;
      const matchesDm =
        activeChannel !== 'group' &&
        recipient &&
        sender.toLowerCase() === activeChannel.toLowerCase();
      if (matchesGroup || matchesDm) {
        setTypingUser(sender);
        clearTimeout(timer);
        timer = setTimeout(() => setTypingUser(null), 1800);
      }
    };
    socket.on('chat:typing', onTyping);
    return () => {
      socket.off('chat:typing', onTyping);
      clearTimeout(timer);
    };
  }, [activeChannel, auth.memberName]);

  async function handleSend(e: FormEvent) {
    e.preventDefault();
    if (!text.trim() || sending) return;
    const body = text.trim();
    setText('');
    setPickerTab('none');
    setSending(true);
    try {
      await api.sendMessage(
        roomCode,
        body,
        activeChannel === 'group' ? null : activeChannel,
        auth,
        { msgType: 'text' }
      );
    } finally {
      setSending(false);
    }
  }

  async function handleSendGif(url: string, title = 'GIF') {
    if (!url.trim() || sending) return;
    setPickerTab('none');
    setCustomGifUrl('');
    setSending(true);
    try {
      await api.sendMessage(
        roomCode,
        title,
        activeChannel === 'group' ? null : activeChannel,
        auth,
        { msgType: 'gif', mediaUrl: url.trim() }
      );
    } finally {
      setSending(false);
    }
  }

  async function handleSendSticker(sticker: (typeof STICKER_PACK)[number]) {
    if (sending) return;
    setPickerTab('none');
    setSending(true);
    try {
      await api.sendMessage(
        roomCode,
        `${sticker.emoji} ${sticker.label}`,
        activeChannel === 'group' ? null : activeChannel,
        auth,
        { msgType: 'sticker', mediaUrl: JSON.stringify(sticker) }
      );
    } finally {
      setSending(false);
    }
  }

  function handleInputChange(val: string) {
    setText(val);
    const now = Date.now();
    if (now - lastTypingEmitRef.current > 800) {
      lastTypingEmitRef.current = now;
      getSocket().emit('chat:typing', {
        roomCode,
        sender: auth.memberName,
        recipient: activeChannel === 'group' ? null : activeChannel,
      });
    }
  }

  function togglePicker(tab: 'emoji' | 'gif' | 'sticker') {
    setPickerTab((curr) => (curr === tab ? 'none' : tab));
  }

  return (
    <Modal open={open} onClose={onClose} labelledBy="chat-modal-title">
      <div className="modal-shell" style={{ height: '84vh' }}>
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <MessageCircle size={18} color="var(--accent)" />
            <h1 id="chat-modal-title" style={{ margin: 0, fontSize: '1.05rem' }}>
              {activeChannel === 'group' ? 'Group Chat' : `Private Chat with ${activeChannel}`}
            </h1>
            {activeChannel !== 'group' && (
              <span className="count-pill" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                <Lock size={11} /> Private
              </span>
            )}
          </div>
          <button type="button" className="btn btn-sm" onClick={onClose} aria-label="Close chat">
            <X size={16} />
          </button>
        </div>

        <div className="modal-body" style={{ gridTemplateColumns: '210px 1fr', flex: 1, minHeight: 0 }}>
          {/* Left: Channels & Private DMs */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12, borderRight: '1px solid var(--border)', paddingRight: 12 }}>
            <div>
              <div className="sidebar-section-title" style={{ paddingLeft: 4 }}>Room Channel</div>
              <button
                type="button"
                className={`nav-item ${activeChannel === 'group' ? 'active' : ''}`}
                onClick={() => onSelectChannel('group')}
              >
                <span className="nav-item-left">
                  <Hash size={15} />
                  <span>Group Chat</span>
                </span>
                {(unreadByChannel['group'] || 0) > 0 && (
                  <span className="count-pill" style={{ background: 'var(--accent)', color: '#fff' }}>
                    {unreadByChannel['group']}
                  </span>
                )}
              </button>
            </div>

            <div>
              <div className="sidebar-section-title" style={{ paddingLeft: 4 }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                  <Users size={12} /> Private DMs
                </span>
              </div>
              <div className="nav-list">
                {peerNames.length === 0 && (
                  <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', padding: '6px 8px' }}>
                    No other members yet.
                  </div>
                )}
                {peerNames.map((name) => {
                  const key = name.toLowerCase();
                  const isOnline = onlineSet.has(key);
                  const unread = unreadByChannel[key] || 0;
                  return (
                    <button
                      key={key}
                      type="button"
                      className={`nav-item ${activeChannel.toLowerCase() === key ? 'active' : ''}`}
                      onClick={() => onSelectChannel(name)}
                    >
                      <span className="nav-item-left">
                        <span
                          className="online-dot"
                          style={{ background: isOnline ? 'var(--success)' : 'var(--text-muted)', opacity: isOnline ? 1 : 0.4 }}
                        />
                        <span>{name}</span>
                      </span>
                      {unread > 0 && (
                        <span className="count-pill" style={{ background: 'var(--accent)', color: '#fff' }}>
                          {unread}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Right: Messages + Emoji/GIF/Sticker Picker */}
          <div style={{ display: 'flex', flexDirection: 'column', minHeight: 0, position: 'relative' }}>
            <div style={{ flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 8, paddingRight: 4 }}>
              {visibleMessages.length === 0 && (
                <div style={{ margin: 'auto', textAlign: 'center', color: 'var(--text-muted)', fontSize: '0.86rem' }}>
                  {activeChannel === 'group'
                    ? 'No group messages yet. Send a message, emoji, GIF, or sticker!'
                    : `Start a private conversation with ${activeChannel}. Only you two can see this.`}
                </div>
              )}
              {visibleMessages.map((m) => {
                const isMe = m.sender.toLowerCase() === auth.memberName.toLowerCase();
                let parsedSticker: (typeof STICKER_PACK)[number] | null = null;
                if (m.msg_type === 'sticker' && m.media_url) {
                  try { parsedSticker = JSON.parse(m.media_url); } catch {}
                }

                if (m.msg_type === 'sticker' && parsedSticker) {
                  return (
                    <div
                      key={m.id}
                      style={{
                        alignSelf: isMe ? 'flex-end' : 'flex-start',
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: isMe ? 'flex-end' : 'flex-start',
                      }}
                    >
                      {!isMe && (
                        <div style={{ fontSize: '0.72rem', fontWeight: 600, color: 'var(--accent-text)', marginBottom: 3 }}>
                          {m.sender}
                        </div>
                      )}
                      <div
                        style={{
                          background: parsedSticker.bg,
                          borderRadius: 18,
                          padding: '12px 18px',
                          textAlign: 'center',
                          boxShadow: '0 8px 20px rgba(0,0,0,0.25)',
                          color: '#fff',
                        }}
                      >
                        <div style={{ fontSize: '2.5rem', lineHeight: 1.1 }}>{parsedSticker.emoji}</div>
                        <div style={{ fontSize: '0.72rem', fontWeight: 800, letterSpacing: '0.06em', marginTop: 4 }}>
                          {parsedSticker.label}
                        </div>
                      </div>
                      <div style={{ fontSize: '0.68rem', color: 'var(--text-muted)', marginTop: 3 }}>
                        {new Date(m.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                      </div>
                    </div>
                  );
                }

                return (
                  <div
                    key={m.id}
                    style={{
                      alignSelf: isMe ? 'flex-end' : 'flex-start',
                      maxWidth: '78%',
                      background: isMe ? 'var(--accent)' : 'var(--bg-card)',
                      color: isMe ? '#fff' : 'var(--text)',
                      border: isMe ? 'none' : '1px solid var(--border)',
                      borderRadius: 12,
                      padding: m.msg_type === 'gif' ? '6px' : '8px 12px',
                      fontSize: '0.88rem',
                    }}
                  >
                    {!isMe && (
                      <div style={{ fontSize: '0.72rem', fontWeight: 600, color: 'var(--accent-text)', marginBottom: 3, padding: m.msg_type === 'gif' ? '0 4px' : 0 }}>
                        {m.sender}
                      </div>
                    )}
                    {m.msg_type === 'gif' && m.media_url ? (
                      <img
                        src={m.media_url}
                        alt={m.body || 'GIF'}
                        style={{ maxWidth: 240, maxHeight: 190, borderRadius: 8, display: 'block' }}
                      />
                    ) : (
                      <div style={{ wordBreak: 'break-word' }}>{m.body}</div>
                    )}
                    <div style={{ fontSize: '0.68rem', opacity: 0.72, marginTop: 3, textAlign: 'right', padding: m.msg_type === 'gif' ? '0 4px' : 0 }}>
                      {new Date(m.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </div>
                  </div>
                );
              })}
              <div ref={bottomRef} />
            </div>

            {typingUser && (
              <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)', padding: '4px 0' }}>
                {typingUser} is typing...
              </div>
            )}

            {/* Emoji / GIF / Sticker Tray */}
            {pickerTab !== 'none' && (
              <div
                style={{
                  marginTop: 8,
                  padding: 12,
                  borderRadius: 12,
                  background: 'var(--bg-card)',
                  border: '1px solid var(--border-strong)',
                  maxHeight: 230,
                  overflowY: 'auto',
                }}
              >
                {pickerTab === 'emoji' && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                    {EMOJI_GROUPS.map((g) => (
                      <div key={g.label}>
                        <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', marginBottom: 4 }}>{g.label}</div>
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                          {g.items.map((em) => (
                            <button
                              key={em}
                              type="button"
                              onClick={() => setText((t) => `${t}${em}`)}
                              style={{
                                background: 'var(--bg-hover)',
                                border: '1px solid var(--border)',
                                borderRadius: 8,
                                fontSize: '1.25rem',
                                padding: '4px 8px',
                              }}
                            >
                              {em}
                            </button>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {pickerTab === 'gif' && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <div className="search-box" style={{ maxWidth: 'none' }}>
                        <Search size={14} />
                        <input
                          className="input"
                          style={{ padding: '6px 10px 6px 32px', fontSize: '0.82rem' }}
                          placeholder="Search GIFs (party, fire, love, wow, travel...)"
                          value={gifQuery}
                          onChange={(e) => setGifQuery(e.target.value)}
                        />
                      </div>
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(95px, 1fr))', gap: 6 }}>
                      {gifs.map((g) => (
                        <button
                          key={g.id}
                          type="button"
                          onClick={() => handleSendGif(g.url, g.title)}
                          title={g.title}
                          style={{
                            padding: 0,
                            border: '1px solid var(--border)',
                            borderRadius: 8,
                            overflow: 'hidden',
                            background: '#000',
                            height: 72,
                          }}
                        >
                          <img src={g.url} alt={g.title} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                        </button>
                      ))}
                    </div>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <input
                        className="input"
                        style={{ padding: '6px 10px', fontSize: '0.8rem' }}
                        placeholder="Or paste any GIF URL..."
                        value={customGifUrl}
                        onChange={(e) => setCustomGifUrl(e.target.value)}
                      />
                      <button
                        type="button"
                        className="btn btn-sm btn-primary"
                        disabled={!customGifUrl.trim()}
                        onClick={() => handleSendGif(customGifUrl, 'Custom GIF')}
                      >
                        Send GIF
                      </button>
                    </div>
                  </div>
                )}

                {pickerTab === 'sticker' && (
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(92px, 1fr))', gap: 8 }}>
                    {STICKER_PACK.map((s) => (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => handleSendSticker(s)}
                        style={{
                          background: s.bg,
                          border: 'none',
                          borderRadius: 12,
                          padding: '8px 6px',
                          color: '#fff',
                          textAlign: 'center',
                        }}
                      >
                        <div style={{ fontSize: '1.75rem', lineHeight: 1.1 }}>{s.emoji}</div>
                        <div style={{ fontSize: '0.64rem', fontWeight: 800, marginTop: 3 }}>{s.label}</div>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            <form onSubmit={handleSend} style={{ display: 'flex', gap: 6, marginTop: 10, alignItems: 'center' }}>
              <button
                type="button"
                className={`btn btn-sm ${pickerTab === 'emoji' ? 'btn-primary' : ''}`}
                onClick={() => togglePicker('emoji')}
                title="Emojis"
              >
                <Smile size={15} />
              </button>
              <button
                type="button"
                className={`btn btn-sm ${pickerTab === 'gif' ? 'btn-primary' : ''}`}
                onClick={() => togglePicker('gif')}
                title="GIFs"
              >
                <Film size={15} />
              </button>
              <button
                type="button"
                className={`btn btn-sm ${pickerTab === 'sticker' ? 'btn-primary' : ''}`}
                onClick={() => togglePicker('sticker')}
                title="Stickers"
              >
                <Sticker size={15} />
              </button>
              <input
                className="input"
                placeholder={
                  activeChannel === 'group'
                    ? 'Message everyone in the room...'
                    : `Private message to ${activeChannel}...`
                }
                value={text}
                onChange={(e) => handleInputChange(e.target.value)}
              />
              <button type="submit" className="btn btn-primary" disabled={sending || !text.trim()}>
                <Send size={15} />
              </button>
            </form>
          </div>
        </div>
      </div>
    </Modal>
  );
}
