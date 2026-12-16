import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import EmojiPicker, { Theme as EmojiTheme, type EmojiClickData } from 'emoji-picker-react';
import { Check, CheckCheck, Download, FileText, Film, FolderOpen, Hash, Image as ImageIcon, Lock, MessageCircle, Mic, Paperclip, Search, Send, Smile, Sticker, Trash2, Users, X } from 'lucide-react';
import { api, type AuthContext } from '../lib/api';
import { getSocket } from '../lib/socket';
import type { ChatMessage, PresenceMember, RoomItem, RoomMember } from '../types';
import { Modal } from './Modal';

interface ChatModalProps {
  open: boolean;
  onClose: () => void;
  roomCode: string;
  auth: AuthContext;
  messages: ChatMessage[];
  items: RoomItem[];
  members: RoomMember[];
  onlineMembers: PresenceMember[];
  unreadByChannel: Record<string, number>;
  activeChannel: string; // 'group' or member_name
  onSelectChannel: (channel: string) => void;
}

interface StickerItem {
  id: string;
  emoji: string;
  label: string;
  bg: string;
}

const STICKER_PACKS: Array<{ name: string; icon: string; items: StickerItem[] }> = [
  {
    name: 'Reactions',
    icon: '🔥',
    items: [
      { id: 'letsgo', emoji: '🚀', label: "LET'S GO!", bg: 'linear-gradient(135deg, #6366f1, #8b5cf6)' },
      { id: 'fire', emoji: '🔥', label: 'SO FIRE!', bg: 'linear-gradient(135deg, #f97316, #ef4444)' },
      { id: 'love', emoji: '😍', label: 'LOVE IT', bg: 'linear-gradient(135deg, #ec4899, #f43f5e)' },
      { id: 'lol', emoji: '🤣', label: 'HAHA LOL', bg: 'linear-gradient(135deg, #eab308, #f59e0b)' },
      { id: 'omg', emoji: '🤯', label: 'MIND BLOWN', bg: 'linear-gradient(135deg, #6366f1, #06b6d4)' },
      { id: 'clap', emoji: '👏', label: 'BRAVO!', bg: 'linear-gradient(135deg, #10b981, #059669)' },
      { id: 'hundred', emoji: '💯', label: '100% TRUE', bg: 'linear-gradient(135deg, #ef4444, #dc2626)' },
      { id: 'heart', emoji: '🫶', label: 'THANK YOU', bg: 'linear-gradient(135deg, #f43f5e, #fb7185)' },
    ],
  },
  {
    name: 'Mood & Fun',
    icon: '😎',
    items: [
      { id: 'chill', emoji: '😎', label: 'CHILLIN', bg: 'linear-gradient(135deg, #3b82f6, #6366f1)' },
      { id: 'sleepy', emoji: '😴', label: 'GOOD NIGHT', bg: 'linear-gradient(135deg, #312e81, #4f46e5)' },
      { id: 'coffee', emoji: '☕', label: 'MORNING!', bg: 'linear-gradient(135deg, #92400e, #d97706)' },
      { id: 'cry', emoji: '😭', label: 'NO WAYY', bg: 'linear-gradient(135deg, #0ea5e9, #2563eb)' },
      { id: 'shh', emoji: '🤫', label: 'TOP SECRET', bg: 'linear-gradient(135deg, #475569, #1e293b)' },
      { id: 'salute', emoji: '🫡', label: 'YES BOSS', bg: 'linear-gradient(135deg, #16a34a, #15803d)' },
      { id: 'hug', emoji: '🤗', label: 'BIG HUG', bg: 'linear-gradient(135deg, #f59e0b, #ea580c)' },
      { id: 'eyes', emoji: '👀', label: 'WATCHING', bg: 'linear-gradient(135deg, #7c3aed, #6d28d9)' },
    ],
  },
  {
    name: 'Trip & Party',
    icon: '🥳',
    items: [
      { id: 'trip', emoji: '🌴', label: 'TRIP TIME', bg: 'linear-gradient(135deg, #06b6d4, #3b82f6)' },
      { id: 'party', emoji: '🥳', label: 'PARTY!', bg: 'linear-gradient(135deg, #a855f7, #ec4899)' },
      { id: 'cheers', emoji: '🥂', label: 'CHEERS!', bg: 'linear-gradient(135deg, #f59e0b, #fbbf24)' },
      { id: 'snap', emoji: '📸', label: 'NICE SHOT', bg: 'linear-gradient(135deg, #14b8a6, #0ea5e9)' },
      { id: 'flight', emoji: '✈️', label: 'ON MY WAY', bg: 'linear-gradient(135deg, #0284c7, #6366f1)' },
      { id: 'food', emoji: '🍕', label: 'FOOD TIME', bg: 'linear-gradient(135deg, #ea580c, #dc2626)' },
      { id: 'music', emoji: '🎶', label: 'VIBES!', bg: 'linear-gradient(135deg, #8b5cf6, #d946ef)' },
      { id: 'sunset', emoji: '🌅', label: 'GOLDEN HR', bg: 'linear-gradient(135deg, #f97316, #db2777)' },
    ],
  },
  {
    name: 'Work & Team',
    icon: '✅',
    items: [
      { id: 'approved', emoji: '✅', label: 'APPROVED', bg: 'linear-gradient(135deg, #22c55e, #10b981)' },
      { id: 'gg', emoji: '🏆', label: 'GREAT JOB', bg: 'linear-gradient(135deg, #eab308, #ca8a04)' },
      { id: 'idea', emoji: '💡', label: 'BRILLIANT', bg: 'linear-gradient(135deg, #f59e0b, #f97316)' },
      { id: 'fix', emoji: '🛠️', label: 'ON IT!', bg: 'linear-gradient(135deg, #64748b, #334155)' },
      { id: 'upload', emoji: '📤', label: 'UPLOADED', bg: 'linear-gradient(135deg, #4f46e5, #6366f1)' },
      { id: 'deadline', emoji: '⏰', label: 'HURRY UP', bg: 'linear-gradient(135deg, #dc2626, #b91c1c)' },
      { id: 'star', emoji: '⭐', label: 'STAR PICK', bg: 'linear-gradient(135deg, #f59e0b, #eab308)' },
      { id: 'deal', emoji: '🤝', label: 'DEAL DONE', bg: 'linear-gradient(135deg, #0d9488, #059669)' },
    ],
  },
];

const GIF_QUICK_TAGS = ['Trending', 'Hello', 'Laugh', 'Love', 'Party', 'Yes', 'Wow', 'Thanks'];

function parseReceiptList(val?: string | string[]): string[] {
  if (Array.isArray(val)) return val;
  try { return JSON.parse(val || '[]'); } catch { return []; }
}

function MessageTicks({ message, myName, lightBg = false }: { message: ChatMessage; myName: string; lightBg?: boolean }) {
  const me = myName.toLowerCase();
  const readBy = parseReceiptList(message.read_by).filter((n) => n.toLowerCase() !== me);
  const deliveredTo = parseReceiptList(message.delivered_to).filter((n) => n.toLowerCase() !== me);
  const baseColor = lightBg ? 'var(--text-muted)' : 'rgba(255,255,255,0.78)';

  if (readBy.length > 0) {
    return (
      <span title={`Seen by ${readBy.join(', ')}`} style={{ display: 'inline-flex', verticalAlign: 'middle' }}>
        <CheckCheck size={14} color="#38bdf8" strokeWidth={2.4} />
      </span>
    );
  }
  if (deliveredTo.length > 0) {
    return (
      <span title={`Delivered to ${deliveredTo.join(', ')}`} style={{ display: 'inline-flex', verticalAlign: 'middle' }}>
        <CheckCheck size={14} color={baseColor} />
      </span>
    );
  }
  return (
    <span title="Sent" style={{ display: 'inline-flex', verticalAlign: 'middle' }}>
      <Check size={14} color={baseColor} />
    </span>
  );
}

export function ChatModal({
  open,
  onClose,
  roomCode,
  auth,
  messages,
  items,
  members,
  onlineMembers,
  unreadByChannel,
  activeChannel,
  onSelectChannel,
}: ChatModalProps) {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [typingUser, setTypingUser] = useState<string | null>(null);
  const [pickerTab, setPickerTab] = useState<'none' | 'emoji' | 'gif' | 'sticker' | 'attach'>('none');
  const [stickerPackIdx, setStickerPackIdx] = useState(0);
  const [gifQuery, setGifQuery] = useState('');
  const [gifs, setGifs] = useState<Array<{ id: string; title: string; url: string }>>([]);
  const [customGifUrl, setCustomGifUrl] = useState('');
  const bottomRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const lastTypingEmitRef = useRef(0);
  const mediaInputRef = useRef<HTMLInputElement>(null);
  const docInputRef = useRef<HTMLInputElement>(null);

  const [recording, setRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<BlobPart[]>([]);
  const recordTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const recordStreamRef = useRef<MediaStream | null>(null);

  const isLightTheme = document.documentElement.getAttribute('data-theme') === 'gallery';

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

  const mentionMatch = text.match(/(?:^|\s)@([^\s]*)$/);
  const mentionQuery = mentionMatch ? mentionMatch[1].toLowerCase() : null;
  const mentionCandidates = useMemo(() => {
    if (mentionQuery === null) return [];
    const pool = activeChannel === 'group' ? ['everyone', ...peerNames] : peerNames;
    return pool.filter((n) => n.toLowerCase().includes(mentionQuery)).slice(0, 6);
  }, [mentionQuery, activeChannel, peerNames]);

  function insertMention(name: string) {
    setText((prev) => prev.replace(/(^|\s)@([^\s]*)$/, `$1@${name} `));
    setTimeout(() => inputRef.current?.focus(), 0);
  }

  function renderBodyWithMentions(body: string, isMeBubble: boolean) {
    const parts = body.split(/(@[^\s]+)/g);
    const myTag = `@${auth.memberName.toLowerCase()}`;
    return parts.map((part, idx) => {
      if (/^@[^\s]+$/.test(part)) {
        const lower = part.toLowerCase();
        const mentionsMe = lower === myTag || lower === '@everyone' || lower === '@all';
        return (
          <span
            key={idx}
            style={{
              fontWeight: 700,
              padding: '0 4px',
              borderRadius: 5,
              background: mentionsMe
                ? '#f59e0b'
                : isMeBubble
                  ? 'rgba(255,255,255,0.22)'
                  : 'var(--accent-soft)',
              color: mentionsMe ? '#111827' : isMeBubble ? '#fff' : 'var(--accent-text)',
            }}
          >
            {part}
          </span>
        );
      }
      return <span key={idx}>{part}</span>;
    });
  }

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
      const hasUnread = visibleMessages.some((m) => {
        if (m.sender.toLowerCase() === auth.memberName.toLowerCase()) return false;
        const reads = parseReceiptList(m.read_by);
        return !reads.some((n) => n.toLowerCase() === auth.memberName.toLowerCase());
      });
      if (hasUnread) {
        getSocket().emit('chat:mark_read', {
          roomCode,
          reader: auth.memberName,
          channel: activeChannel,
        });
      }
    }
  }, [open, visibleMessages, activeChannel, roomCode, auth.memberName]);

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

  async function handleSendSticker(sticker: StickerItem) {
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

  function togglePicker(tab: 'emoji' | 'gif' | 'sticker' | 'attach') {
    setPickerTab((curr) => (curr === tab ? 'none' : tab));
  }

  async function handleFileAttachment(fileList: FileList | null) {
    if (!fileList || !fileList.length || sending) return;
    setPickerTab('none');
    setSending(true);
    try {
      for (const file of Array.from(fileList)) {
        await api.sendAttachment(
          roomCode,
          file,
          activeChannel === 'group' ? null : activeChannel,
          auth
        );
      }
    } finally {
      setSending(false);
    }
  }

  async function handleShareRoomItem(item: RoomItem) {
    if (sending) return;
    setPickerTab('none');
    setSending(true);
    try {
      await api.sendMessage(
        roomCode,
        item.title,
        activeChannel === 'group' ? null : activeChannel,
        auth,
        { msgType: item.kind, mediaUrl: item.url }
      );
    } finally {
      setSending(false);
    }
  }

  function formatRecTime(sec: number) {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${m}:${s.toString().padStart(2, '0')}`;
  }

  async function startRecording() {
    if (recording || sending) return;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      recordStreamRef.current = stream;
      const mimeType = MediaRecorder.isTypeSupported('audio/webm') ? 'audio/webm' : 'audio/mp4';
      const recorder = new MediaRecorder(stream, { mimeType });
      mediaRecorderRef.current = recorder;
      audioChunksRef.current = [];

      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) audioChunksRef.current.push(e.data);
      };
      recorder.start();
      setRecording(true);
      setRecordSeconds(0);
      setPickerTab('none');
      recordTimerRef.current = setInterval(() => {
        setRecordSeconds((s) => s + 1);
      }, 1000);
    } catch {
      alert('Microphone permission is required to record a voice message.');
    }
  }

  function cleanupRecording() {
    if (recordTimerRef.current) clearInterval(recordTimerRef.current);
    recordTimerRef.current = null;
    recordStreamRef.current?.getTracks().forEach((t) => t.stop());
    recordStreamRef.current = null;
    mediaRecorderRef.current = null;
    setRecording(false);
    setRecordSeconds(0);
  }

  function cancelRecording() {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.onstop = null;
      mediaRecorderRef.current.stop();
    }
    audioChunksRef.current = [];
    cleanupRecording();
  }

  function stopAndSendRecording() {
    const recorder = mediaRecorderRef.current;
    if (!recorder || recorder.state === 'inactive') return;
    const durationLabel = formatRecTime(recordSeconds);
    const mime = recorder.mimeType || 'audio/webm';
    const ext = mime.includes('mp4') ? 'm4a' : 'webm';

    recorder.onstop = async () => {
      const blob = new Blob(audioChunksRef.current, { type: mime });
      audioChunksRef.current = [];
      cleanupRecording();
      if (blob.size < 200) return;

      setSending(true);
      try {
        const file = new File([blob], `voice-${Date.now()}.${ext}`, { type: mime });
        await api.sendAttachment(
          roomCode,
          file,
          activeChannel === 'group' ? null : activeChannel,
          auth,
          { msgType: 'audio', caption: `Voice message (${durationLabel})` }
        );
      } finally {
        setSending(false);
      }
    };
    recorder.stop();
  }

  return (
    <Modal open={open} onClose={onClose} labelledBy="chat-modal-title">
      <div className="modal-shell" style={{ height: '86vh' }}>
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

          {/* Right: Messages + Full WhatsApp-style Emoji/GIF/Sticker Picker */}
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
                let parsedSticker: StickerItem | null = null;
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
                        <div style={{ fontSize: '2.6rem', lineHeight: 1.1 }}>{parsedSticker.emoji}</div>
                        <div style={{ fontSize: '0.72rem', fontWeight: 800, letterSpacing: '0.06em', marginTop: 4 }}>
                          {parsedSticker.label}
                        </div>
                      </div>
                      <div style={{ fontSize: '0.68rem', color: 'var(--text-muted)', marginTop: 3, display: 'flex', alignItems: 'center', gap: 4 }}>
                        <span>{new Date(m.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                        {isMe && <MessageTicks message={m} myName={auth.memberName} lightBg />}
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
                      padding: m.msg_type === 'gif' || m.msg_type === 'image' || m.msg_type === 'video' ? '6px' : '8px 12px',
                      fontSize: '0.88rem',
                    }}
                  >
                    {!isMe && (
                      <div style={{ fontSize: '0.72rem', fontWeight: 600, color: 'var(--accent-text)', marginBottom: 3, padding: m.msg_type === 'gif' || m.msg_type === 'image' || m.msg_type === 'video' ? '0 4px' : 0 }}>
                        {m.sender}
                      </div>
                    )}
                    {(m.msg_type === 'gif' || m.msg_type === 'image') && m.media_url ? (
                      <a href={m.media_url} target="_blank" rel="noreferrer" style={{ display: 'block' }}>
                        <img
                          src={m.media_url}
                          alt={m.body || 'Image'}
                          style={{ maxWidth: 250, maxHeight: 210, borderRadius: 8, display: 'block' }}
                        />
                      </a>
                    ) : m.msg_type === 'video' && m.media_url ? (
                      <video
                        src={m.media_url}
                        controls
                        playsInline
                        style={{ maxWidth: 260, maxHeight: 200, borderRadius: 8, display: 'block' }}
                      />
                    ) : m.msg_type === 'audio' && m.media_url ? (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: '0.78rem', opacity: 0.9 }}>
                          <Mic size={14} />
                          <span>{m.body || 'Voice message'}</span>
                        </div>
                        <audio
                          controls
                          src={m.media_url}
                          preload="metadata"
                          style={{ maxWidth: 250, height: 36 }}
                        />
                      </div>
                    ) : m.msg_type === 'file' && m.media_url ? (
                      <a
                        href={m.media_url}
                        download={m.body || 'attachment'}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: 10,
                          padding: '6px 8px',
                          borderRadius: 8,
                          background: isMe ? 'rgba(0,0,0,0.18)' : 'var(--bg-hover)',
                          color: 'inherit',
                          textDecoration: 'none',
                        }}
                      >
                        <FileText size={22} />
                        <span style={{ fontWeight: 500, wordBreak: 'break-all', flex: 1 }}>{m.body || 'Document'}</span>
                        <Download size={15} />
                      </a>
                    ) : (
                      <div style={{ wordBreak: 'break-word' }}>{renderBodyWithMentions(m.body, isMe)}</div>
                    )}
                    <div style={{ fontSize: '0.68rem', opacity: 0.85, marginTop: 3, display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 4, padding: m.msg_type === 'gif' || m.msg_type === 'image' || m.msg_type === 'video' ? '0 4px' : 0 }}>
                      <span>{new Date(m.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                      {isMe && <MessageTicks message={m} myName={auth.memberName} />}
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

            {/* Unified WhatsApp-style Emoji / GIF / Sticker Tray */}
            {pickerTab !== 'none' && (
              <div
                style={{
                  marginTop: 8,
                  borderRadius: 12,
                  background: 'var(--bg-card)',
                  border: '1px solid var(--border-strong)',
                  overflow: 'hidden',
                }}
              >
                {pickerTab === 'emoji' && (
                  <EmojiPicker
                    theme={isLightTheme ? EmojiTheme.LIGHT : EmojiTheme.DARK}
                    width="100%"
                    height={310}
                    searchPlaceHolder="Search all emojis..."
                    previewConfig={{ showPreview: false }}
                    onEmojiClick={(data: EmojiClickData) => setText((t) => `${t}${data.emoji}`)}
                  />
                )}

                {pickerTab === 'gif' && (
                  <div style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 8, maxHeight: 300, overflowY: 'auto' }}>
                    <div className="search-box" style={{ maxWidth: 'none' }}>
                      <Search size={14} />
                      <input
                        className="input"
                        style={{ padding: '6px 10px 6px 32px', fontSize: '0.82rem' }}
                        placeholder="Search GIFs (hello, laugh, love, party, yes, wow...)"
                        value={gifQuery}
                        onChange={(e) => setGifQuery(e.target.value)}
                      />
                    </div>
                    <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                      {GIF_QUICK_TAGS.map((tag) => (
                        <button
                          key={tag}
                          type="button"
                          className={`btn btn-sm ${(gifQuery === '' && tag === 'Trending') || gifQuery.toLowerCase() === tag.toLowerCase() ? 'btn-primary' : ''}`}
                          style={{ padding: '3px 8px', fontSize: '0.72rem' }}
                          onClick={() => setGifQuery(tag === 'Trending' ? '' : tag)}
                        >
                          {tag}
                        </button>
                      ))}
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
                            height: 74,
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
                  <div style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 10, maxHeight: 300, overflowY: 'auto' }}>
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      {STICKER_PACKS.map((pack, idx) => (
                        <button
                          key={pack.name}
                          type="button"
                          className={`btn btn-sm ${stickerPackIdx === idx ? 'btn-primary' : ''}`}
                          style={{ padding: '4px 9px', fontSize: '0.76rem' }}
                          onClick={() => setStickerPackIdx(idx)}
                        >
                          {pack.icon} {pack.name}
                        </button>
                      ))}
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(90px, 1fr))', gap: 8 }}>
                      {STICKER_PACKS[stickerPackIdx].items.map((s) => (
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
                  </div>
                )}

                {pickerTab === 'attach' && (
                  <div style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 12, maxHeight: 280, overflowY: 'auto' }}>
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => mediaInputRef.current?.click()}
                      >
                        <ImageIcon size={15} /> Photo / Video from Device
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => docInputRef.current?.click()}
                      >
                        <FileText size={15} /> Document / Any File
                      </button>
                    </div>

                    {items.filter((i) => i.status === 'approved').length > 0 && (
                      <div>
                        <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginBottom: 6, display: 'flex', alignItems: 'center', gap: 5 }}>
                          <FolderOpen size={13} /> Or share from Room Library:
                        </div>
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                          {items.filter((i) => i.status === 'approved').slice(0, 12).map((it) => (
                            <button
                              key={it.id}
                              type="button"
                              className="btn btn-sm"
                              style={{ maxWidth: 180, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                              onClick={() => handleShareRoomItem(it)}
                            >
                              {it.kind === 'image' ? '🖼️' : it.kind === 'video' ? '🎬' : '📄'} {it.title}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            <input
              ref={mediaInputRef}
              type="file"
              accept="image/*,video/*"
              multiple
              hidden
              onChange={(e) => {
                handleFileAttachment(e.target.files);
                e.target.value = '';
              }}
            />
            <input
              ref={docInputRef}
              type="file"
              multiple
              hidden
              onChange={(e) => {
                handleFileAttachment(e.target.files);
                e.target.value = '';
              }}
            />

            {mentionCandidates.length > 0 && !recording && (
              <div
                style={{
                  marginTop: 8,
                  padding: 6,
                  borderRadius: 10,
                  background: 'var(--bg-card)',
                  border: '1px solid var(--border-strong)',
                  display: 'flex',
                  flexWrap: 'wrap',
                  gap: 6,
                }}
              >
                {mentionCandidates.map((name) => {
                  const isOnline = name === 'everyone' || onlineSet.has(name.toLowerCase());
                  return (
                    <button
                      key={name}
                      type="button"
                      className="btn btn-sm"
                      onClick={() => insertMention(name)}
                      style={{ gap: 6 }}
                    >
                      <span
                        className="online-dot"
                        style={{
                          background: name === 'everyone' ? 'var(--accent)' : isOnline ? 'var(--success)' : 'var(--text-muted)',
                          opacity: isOnline ? 1 : 0.4,
                        }}
                      />
                      <span>@{name}</span>
                    </button>
                  );
                })}
              </div>
            )}

            {recording ? (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 10,
                  marginTop: 10,
                  padding: '8px 12px',
                  borderRadius: 12,
                  background: 'rgba(239, 68, 68, 0.14)',
                  border: '1px solid rgba(239, 68, 68, 0.45)',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: '0.88rem', fontWeight: 600 }}>
                  <span className="online-dot" style={{ background: '#ef4444' }} />
                  Recording voice... {formatRecTime(recordSeconds)}
                </div>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button type="button" className="btn btn-sm btn-danger" onClick={cancelRecording} title="Cancel recording">
                    <Trash2 size={14} /> Cancel
                  </button>
                  <button type="button" className="btn btn-sm btn-primary" onClick={stopAndSendRecording} title="Send voice message">
                    <Send size={14} /> Send
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={handleSend} style={{ display: 'flex', gap: 6, marginTop: 10, alignItems: 'center' }}>
                <button
                  type="button"
                  className={`btn btn-sm ${pickerTab === 'emoji' ? 'btn-primary' : ''}`}
                  onClick={() => togglePicker('emoji')}
                  title="All Emojis"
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
                <button
                  type="button"
                  className={`btn btn-sm ${pickerTab === 'attach' ? 'btn-primary' : ''}`}
                  onClick={() => togglePicker('attach')}
                  title="Send Attachment"
                >
                  <Paperclip size={15} />
                </button>
                <input
                  ref={inputRef}
                  className="input"
                  placeholder={
                    activeChannel === 'group'
                      ? 'Message room... (type @ to mention)'
                      : `Private message to ${activeChannel}...`
                  }
                  value={text}
                  onChange={(e) => handleInputChange(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Tab' && mentionCandidates.length > 0) {
                      e.preventDefault();
                      insertMention(mentionCandidates[0]);
                    }
                  }}
                />
                {text.trim() ? (
                  <button type="submit" className="btn btn-primary" disabled={sending} title="Send message">
                    <Send size={15} />
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={sending}
                    onClick={startRecording}
                    title="Record voice message"
                  >
                    <Mic size={15} />
                  </button>
                )}
              </form>
            )}
          </div>
        </div>
      </div>
    </Modal>
  );
}
