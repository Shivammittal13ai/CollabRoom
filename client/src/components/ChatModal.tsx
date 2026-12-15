import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Hash, Lock, MessageCircle, Send, Users, X } from 'lucide-react';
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
  const bottomRef = useRef<HTMLDivElement>(null);
  const lastTypingEmitRef = useRef(0);

  const onlineSet = useMemo(
    () => new Set(onlineMembers.map((m) => m.name.toLowerCase())),
    [onlineMembers]
  );

  // Combine registered room_members + currently online members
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
    setSending(true);
    try {
      await api.sendMessage(
        roomCode,
        body,
        activeChannel === 'group' ? null : activeChannel,
        auth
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

  return (
    <Modal open={open} onClose={onClose} labelledBy="chat-modal-title">
      <div className="modal-shell" style={{ height: '80vh' }}>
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

        <div className="modal-body" style={{ gridTemplateColumns: '220px 1fr', flex: 1, minHeight: 0 }}>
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

          {/* Right: Messages */}
          <div style={{ display: 'flex', flexDirection: 'column', minHeight: 0 }}>
            <div style={{ flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 8, paddingRight: 4 }}>
              {visibleMessages.length === 0 && (
                <div style={{ margin: 'auto', textAlign: 'center', color: 'var(--text-muted)', fontSize: '0.86rem' }}>
                  {activeChannel === 'group'
                    ? 'No group messages yet. Say hi to the room!'
                    : `Start a private conversation with ${activeChannel}. Only you two can see this.`}
                </div>
              )}
              {visibleMessages.map((m) => {
                const isMe = m.sender.toLowerCase() === auth.memberName.toLowerCase();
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
                      padding: '8px 12px',
                      fontSize: '0.88rem',
                    }}
                  >
                    {!isMe && (
                      <div style={{ fontSize: '0.72rem', fontWeight: 600, color: 'var(--accent-text)', marginBottom: 2 }}>
                        {m.sender}
                      </div>
                    )}
                    <div style={{ wordBreak: 'break-word' }}>{m.body}</div>
                    <div style={{ fontSize: '0.68rem', opacity: 0.72, marginTop: 3, textAlign: 'right' }}>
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

            <form onSubmit={handleSend} style={{ display: 'flex', gap: 8, marginTop: 10 }}>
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

