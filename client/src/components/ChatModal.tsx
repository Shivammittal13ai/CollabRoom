import { Fragment, useEffect, useMemo, useRef, useState, type FormEvent, type PointerEvent as ReactPointerEvent } from 'react';
import EmojiPicker, { Theme as EmojiTheme, type EmojiClickData } from 'emoji-picker-react';
import {
  Bell,
  BellOff,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Copy,
  Download,
  ExternalLink,
  FileText,
  Film,
  FolderOpen,
  Forward,
  GripHorizontal,
  Hash,
  Heart,
  History,
  Image as ImageIcon,
  Info,
  Lock,
  Maximize2,
  Menu,
  MessageCircle,
  Mic,
  Minimize2,
  Minus,
  MoreVertical,
  Music,
  PanelLeft,
  PanelRight,
  Paperclip,
  Pause,
  PauseCircle,
  Phone,
  PhoneMissed,
  Pin,
  Play,
  Plus,
  Reply,
  Search,
  Send,
  Smile,
  Star,
  Sticker,
  Trash2,
  UserMinus,
  UserPlus,
  Users,
  Video,
  X,
} from 'lucide-react';
import { api, type AuthContext } from '../lib/api';
import { getSocket } from '../lib/socket';
import type { ChatGroup, ChatMessage, MemberHold, MemberRole, PresenceMember, RoomItem, RoomMember } from '../types';
import { parseRefItems, resolveRefKind } from './MiniChatWidget';
import type { ActiveCallRequest } from './VoiceCallOverlay';

interface ChatModalProps {
  open: boolean;
  onClose: () => void;
  roomCode: string;
  myRole: MemberRole;
  auth: AuthContext;
  messages: ChatMessage[];
  items: RoomItem[];
  members: RoomMember[];
  onlineMembers: PresenceMember[];
  unreadByChannel: Record<string, number>;
  mutedChannels: Record<string, boolean>;
  onToggleMuteChannel: (channel: string) => void;
  favouriteChannels: Record<string, boolean>;
  onToggleFavouriteChannel: (channel: string) => void;
  activeChannel: string; // 'group', 'group:<id>', or member_name
  onSelectChannel: (channel: string) => void;
  chatGroups: ChatGroup[];
  onChatGroupCreated?: (group: ChatGroup) => void;
  onChatGroupUpdated?: (group: ChatGroup) => void;
  onChatGroupDeleted?: (groupId: string) => void;
  holds: MemberHold[];
  onHoldUpdated?: (hold: MemberHold) => void;
  onStartCall: (req: ActiveCallRequest) => void;
  onOpenMediaRef?: (itemId: string) => void;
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
const QUICK_REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🙏'];

function parseList(val?: string | string[]): string[] {
  if (Array.isArray(val)) return val;
  try { return JSON.parse(val || '[]'); } catch { return []; }
}

function parseReactions(val?: string | Record<string, string[]>): Record<string, string[]> {
  if (val && typeof val === 'object') return val;
  try { return JSON.parse(val || '{}'); } catch { return {}; }
}

function parseReadTimestamps(val?: string | Record<string, number>): Record<string, number> {
  if (val && typeof val === 'object') return val;
  try { return JSON.parse(val || '{}'); } catch { return {}; }
}

function MessageTicks({ message, myName, lightBg = false }: { message: ChatMessage; myName: string; lightBg?: boolean }) {
  const me = myName.toLowerCase();
  const readBy = parseList(message.read_by).filter((n) => n.toLowerCase() !== me);
  const deliveredTo = parseList(message.delivered_to).filter((n) => n.toLowerCase() !== me);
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

const WAVEFORM_BARS = [35, 65, 48, 85, 58, 92, 42, 74, 88, 52, 68, 95, 44, 78, 60, 86, 50, 72, 90, 46, 66, 80, 54, 38];

function formatAudioClock(sec: number) {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

function ChatAudioPlayer({ src, title, isMe }: { src: string; title: string; isMe: boolean }) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [rate, setRate] = useState<1 | 1.5 | 2>(1);

  const isVoiceNote = /voice/i.test(title) || /\.webm(\?|$)/i.test(src);
  const progress = duration > 0 ? Math.min(1, currentTime / duration) : 0;

  function togglePlay() {
    const el = audioRef.current;
    if (!el) return;
    if (playing) {
      el.pause();
      setPlaying(false);
    } else {
      el.play().then(() => setPlaying(true)).catch(() => {});
    }
  }

  function cycleRate() {
    const next: 1 | 1.5 | 2 = rate === 1 ? 1.5 : rate === 1.5 ? 2 : 1;
    setRate(next);
    if (audioRef.current) audioRef.current.playbackRate = next;
  }

  function seekToRatio(ratio: number) {
    const el = audioRef.current;
    if (!el || !duration) return;
    const t = Math.max(0, Math.min(duration, ratio * duration));
    el.currentTime = t;
    setCurrentTime(t);
  }

  return (
    <div
      onClick={(e) => e.stopPropagation()}
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 7,
        minWidth: 230,
        maxWidth: 300,
        padding: '4px 2px',
      }}
    >
      <audio
        ref={audioRef}
        src={src}
        preload="metadata"
        onLoadedMetadata={(e) => setDuration(e.currentTarget.duration || 0)}
        onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime || 0)}
        onEnded={() => {
          setPlaying(false);
          setCurrentTime(0);
        }}
      />
      <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
        <button
          type="button"
          onClick={togglePlay}
          aria-label={playing ? 'Pause audio' : 'Play audio'}
          style={{
            width: 36,
            height: 36,
            borderRadius: '50%',
            border: 'none',
            background: isMe ? 'rgba(255,255,255,0.22)' : 'linear-gradient(135deg, var(--accent), #7c3aed)',
            color: '#fff',
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            cursor: 'pointer',
            flexShrink: 0,
            boxShadow: '0 4px 12px rgba(0,0,0,0.22)',
          }}
        >
          {playing ? <Pause size={16} fill="currentColor" /> : <Play size={16} fill="currentColor" style={{ marginLeft: 2 }} />}
        </button>

        <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 5 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 5, minWidth: 0 }}>
            {isVoiceNote ? (
              <Mic size={12} style={{ flexShrink: 0, opacity: 0.9 }} />
            ) : (
              <Music size={12} style={{ flexShrink: 0, opacity: 0.9 }} />
            )}
            <span
              style={{
                fontSize: '0.76rem',
                fontWeight: 600,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
              title={title}
            >
              {title || (isVoiceNote ? 'Voice message' : 'Audio file')}
            </span>
          </div>

          <div
            role="slider"
            aria-label="Audio progress"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(progress * 100)}
            tabIndex={0}
            onClick={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              seekToRatio((e.clientX - rect.left) / rect.width);
            }}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 2,
              height: 20,
              cursor: 'pointer',
            }}
          >
            {WAVEFORM_BARS.map((h, i) => {
              const filled = i / WAVEFORM_BARS.length <= progress;
              return (
                <span
                  key={i}
                  style={{
                    flex: 1,
                    height: `${h}%`,
                    borderRadius: 999,
                    background: filled
                      ? isMe
                        ? '#ffffff'
                        : 'var(--accent)'
                      : isMe
                        ? 'rgba(255,255,255,0.32)'
                        : 'rgba(148,163,184,0.35)',
                    transition: 'background 0.12s ease',
                  }}
                />
              );
            })}
          </div>
        </div>
      </div>

      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: '0.68rem', opacity: 0.88 }}>
        <span>
          {formatAudioClock(currentTime)} / {formatAudioClock(duration)}
        </span>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <button
            type="button"
            onClick={cycleRate}
            style={{
              border: '1px solid rgba(255,255,255,0.22)',
              background: isMe ? 'rgba(0,0,0,0.18)' : 'var(--bg-hover)',
              color: 'inherit',
              borderRadius: 999,
              padding: '1px 6px',
              fontSize: '0.66rem',
              fontWeight: 700,
              cursor: 'pointer',
            }}
            title="Playback speed"
          >
            {rate}x
          </button>
          <a
            href={src}
            download={title || 'audio'}
            style={{ color: 'inherit', display: 'inline-flex', alignItems: 'center', opacity: 0.9 }}
            title="Download audio"
          >
            <Download size={13} />
          </a>
        </div>
      </div>
    </div>
  );
}

export function ChatModal({
  open,
  onClose,
  roomCode,
  myRole,
  auth,
  messages,
  items,
  members,
  onlineMembers,
  unreadByChannel,
  mutedChannels,
  onToggleMuteChannel,
  favouriteChannels,
  onToggleFavouriteChannel,
  activeChannel,
  onSelectChannel,
  chatGroups,
  onChatGroupCreated,
  onChatGroupUpdated,
  onChatGroupDeleted,
  holds,
  onHoldUpdated,
  onStartCall,
  onOpenMediaRef,
}: ChatModalProps) {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [typingUser, setTypingUser] = useState<string | null>(null);
  const [pickerTab, setPickerTab] = useState<'none' | 'emoji' | 'gif' | 'sticker' | 'attach'>('none');
  const [stickerPackIdx, setStickerPackIdx] = useState(0);
  const [gifQuery, setGifQuery] = useState('');
  const [gifs, setGifs] = useState<Array<{ id: string; title: string; url: string }>>([]);
  const [customGifUrl, setCustomGifUrl] = useState('');

  // WhatsApp-style Message Context Menu + Reply + Forward + Info
  const [menuMsgId, setMenuMsgId] = useState<string | null>(null);
  const [replyTo, setReplyTo] = useState<{ id: string; sender: string; body: string } | null>(null);
  const [forwardMsg, setForwardMsg] = useState<ChatMessage | null>(null);
  const [infoMsg, setInfoMsg] = useState<ChatMessage | null>(null);
  const [pinnedIdx, setPinnedIdx] = useState(0);
  const [highlightedMsgId, setHighlightedMsgId] = useState<string | null>(null);

  // Private Chat Groups creator state
  const [showCreateGroup, setShowCreateGroup] = useState(false);
  const [newGroupName, setNewGroupName] = useState('');
  const [newGroupMembers, setNewGroupMembers] = useState<string[]>([]);
  const [creatingGroup, setCreatingGroup] = useState(false);
  const [groupError, setGroupError] = useState<string | null>(null);

  // WhatsApp-style header Search, 3-dots menu, Starred filter & Chat Info
  const [showHeaderSearch, setShowHeaderSearch] = useState(false);
  const [headerSearchQuery, setHeaderSearchQuery] = useState('');
  const [sidebarFilter, setSidebarFilter] = useState('');
  const [searchMatchIdx, setSearchMatchIdx] = useState(0);
  const [showHeaderMenu, setShowHeaderMenu] = useState(false);
  const [showStarredOnly, setShowStarredOnly] = useState(false);
  const [showChatInfoPanel, setShowChatInfoPanel] = useState(false);
  const [showAddMembersPanel, setShowAddMembersPanel] = useState(false);
  const [membersToAdd, setMembersToAdd] = useState<string[]>([]);
  const [addingMembers, setAddingMembers] = useState(false);
  const [addMembersError, setAddMembersError] = useState<string | null>(null);
  const [addHistoryPreset, setAddHistoryPreset] = useState<'none' | 'beginning' | '24h' | '7d' | '30d' | 'custom'>('none');
  const [addHistoryCustomDate, setAddHistoryCustomDate] = useState('');

  // Share Group History panel (for Common Group Chat & Private Groups)
  const [showShareHistoryPanel, setShowShareHistoryPanel] = useState(false);
  const [shareHistoryTargets, setShareHistoryTargets] = useState<string[]>([]);
  const [shareHistoryPreset, setShareHistoryPreset] = useState<'beginning' | '24h' | '7d' | '30d' | 'custom'>('beginning');
  const [shareHistoryCustomDate, setShareHistoryCustomDate] = useState('');
  const [sharingHistory, setSharingHistory] = useState(false);
  const [shareHistoryError, setShareHistoryError] = useState<string | null>(null);

  // Member Hold panel state
  const [showHoldPanel, setShowHoldPanel] = useState(false);
  const [holdTarget, setHoldTarget] = useState('');
  const [holdDurationPreset, setHoldDurationPreset] = useState<'15m' | '1h' | '6h' | '24h' | 'manual' | 'custom'>('1h');
  const [holdCustomUntil, setHoldCustomUntil] = useState('');
  const [holdNotifyMember, setHoldNotifyMember] = useState(false); // default = silent hold
  const [holdSubmitting, setHoldSubmitting] = useState(false);
  const [holdError, setHoldError] = useState<string | null>(null);
  const [unholdChoiceHoldId, setUnholdChoiceHoldId] = useState<string | null>(null);
  const clearStorageKey = `collabroom_cleared_${roomCode}_${auth.memberName.toLowerCase()}`;
  const [clearedAtByChannel, setClearedAtByChannel] = useState<Record<string, number>>(() => {
    try {
      const raw = localStorage.getItem(`collabroom_cleared_${roomCode}_${auth.memberName.toLowerCase()}`);
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  });

  const bottomRef = useRef<HTMLDivElement>(null);
  const messageRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const inputRef = useRef<HTMLInputElement>(null);
  const lastTypingEmitRef = useRef(0);
  const mediaInputRef = useRef<HTMLInputElement>(null);
  const docInputRef = useRef<HTMLInputElement>(null);

  // Windows-style floating, draggable, resizable, snappable & minimizable window state
  const getDefaultWinRect = () => {
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1200;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
    const width = Math.min(920, Math.round(vw * 0.92));
    const height = Math.min(680, Math.round(vh * 0.85));
    return {
      x: Math.max(12, Math.round((vw - width) / 2)),
      y: Math.max(12, Math.round((vh - height) / 2)),
      width,
      height,
    };
  };
  const [winMode, setWinMode] = useState<'floating' | 'maximized' | 'minimized' | 'snap-left' | 'snap-right'>('floating');
  const [winRect, setWinRect] = useState<{ x: number; y: number; width: number; height: number }>(getDefaultWinRect);
  const [miniPos, setMiniPos] = useState<{ x: number; y: number } | null>(null);

  useEffect(() => {
    if (!open) {
      setWinMode('floating');
      setWinRect(getDefaultWinRect());
      setMiniPos(null);
    }
  }, [open]);
  const [chatSidebarOpen, setChatSidebarOpen] = useState<boolean>(() => {
    try {
      return localStorage.getItem('collabroom_chat_sidebar_open') !== 'false';
    } catch {
      return true;
    }
  });
  const toggleChatSidebar = () => {
    setChatSidebarOpen((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('collabroom_chat_sidebar_open', String(next));
      } catch {}
      return next;
    });
  };

  useEffect(() => {
    const onResize = () => {
      setWinRect((prev) => {
        const vw = window.innerWidth;
        const vh = window.innerHeight;
        const width = Math.min(prev.width, vw - 16);
        const height = Math.min(prev.height, vh - 16);
        const x = Math.max(8, Math.min(prev.x, vw - width - 8));
        const y = Math.max(8, Math.min(prev.y, vh - height - 8));
        return { x, y, width, height };
      });
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  function startWindowDrag(e: ReactPointerEvent<HTMLDivElement>) {
    if ((e.target as HTMLElement).closest('button, input, select, a')) return;
    if (winMode === 'maximized') return;
    e.preventDefault();
    const startX = e.clientX;
    const startY = e.clientY;
    let baseRect = winRect;
    if (winMode === 'snap-left' || winMode === 'snap-right') {
      const winEl = e.currentTarget.closest('.chat-floating-window');
      const rect = winEl?.getBoundingClientRect();
      if (rect) {
        baseRect = {
          x: Math.round(rect.left),
          y: Math.round(rect.top),
          width: Math.round(rect.width),
          height: Math.round(rect.height),
        };
      }
      setWinMode('floating');
      setWinRect(baseRect);
    }
    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      setWinRect({
        ...baseRect,
        x: Math.max(8, Math.min(vw - baseRect.width - 8, baseRect.x + dx)),
        y: Math.max(8, Math.min(vh - 60, baseRect.y + dy)),
      });
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  }

  function startMiniDrag(e: ReactPointerEvent<HTMLDivElement>) {
    if ((e.target as HTMLElement).closest('button')) return;
    e.preventDefault();
    const el = e.currentTarget;
    const rect = el.getBoundingClientRect();
    const startX = e.clientX;
    const startY = e.clientY;
    const origX = rect.left;
    const origY = rect.top;
    const onMove = (ev: PointerEvent) => {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      setMiniPos({
        x: Math.max(8, Math.min(vw - rect.width - 8, origX + (ev.clientX - startX))),
        y: Math.max(8, Math.min(vh - rect.height - 8, origY + (ev.clientY - startY))),
      });
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  }

  function startWindowResize(dir: 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw', e: ReactPointerEvent<HTMLDivElement>) {
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const startY = e.clientY;
    const winEl = e.currentTarget.closest('.chat-floating-window');
    const rect = winMode !== 'floating' ? winEl?.getBoundingClientRect() : null;
    const orig = rect
      ? { x: Math.round(rect.left), y: Math.round(rect.top), width: Math.round(rect.width), height: Math.round(rect.height) }
      : { ...winRect };
    if (winMode !== 'floating') {
      setWinMode('floating');
      setWinRect(orig);
    }
    const minW = 340;
    const minH = 320;
    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      let { x, y, width, height } = orig;
      if (dir.includes('e')) {
        width = Math.max(minW, Math.min(vw - x - 8, orig.width + dx));
      }
      if (dir.includes('s')) {
        height = Math.max(minH, Math.min(vh - y - 8, orig.height + dy));
      }
      if (dir.includes('w')) {
        const nextW = Math.max(minW, Math.min(orig.x + orig.width - 8, orig.width - dx));
        x = orig.x + (orig.width - nextW);
        width = nextW;
      }
      if (dir.includes('n')) {
        const nextH = Math.max(minH, Math.min(orig.y + orig.height - 8, orig.height - dy));
        y = orig.y + (orig.height - nextH);
        height = nextH;
      }
      setWinRect({ x, y, width, height });
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  }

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

  const activePrivateGroup = useMemo(() => {
    if (!activeChannel.startsWith('group:')) return null;
    const gid = activeChannel.slice(6);
    return chatGroups.find((g) => g.id === gid) || null;
  }, [activeChannel, chatGroups]);

  const mentionMatch = text.match(/(?:^|\s)@([^\s]*)$/);
  const mentionQuery = mentionMatch ? mentionMatch[1].toLowerCase() : null;
  const mentionCandidates = useMemo(() => {
    if (mentionQuery === null) return [];
    const pool =
      activeChannel === 'group'
        ? ['everyone', ...peerNames]
        : activePrivateGroup
          ? ['everyone', ...activePrivateGroup.members.filter((m) => m.toLowerCase() !== auth.memberName.toLowerCase())]
          : peerNames;
    return pool.filter((n) => n.toLowerCase().includes(mentionQuery)).slice(0, 6);
  }, [mentionQuery, activeChannel, activePrivateGroup, peerNames, auth.memberName]);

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
    const channelKey = activeChannel.toLowerCase();
    const clearedAt = clearedAtByChannel[channelKey] || 0;
    const byChannel =
      activeChannel === 'group'
        ? messages.filter((m) => !m.recipient)
        : activeChannel.startsWith('group:')
          ? messages.filter((m) => m.recipient === activeChannel)
          : (() => {
              const target = activeChannel.toLowerCase();
              const me = auth.memberName.toLowerCase();
              return messages.filter((m) => {
                if (!m.recipient || m.recipient.startsWith('group:')) return false;
                const s = m.sender.toLowerCase();
                const r = m.recipient.toLowerCase();
                return (s === me && r === target) || (s === target && r === me);
              });
            })();
    return clearedAt > 0 ? byChannel.filter((m) => (m.created_at || 0) > clearedAt) : byChannel;
  }, [messages, activeChannel, auth.memberName, clearedAtByChannel]);

  const pinnedMessages = useMemo(
    () => visibleMessages.filter((m) => Boolean(m.pinned)),
    [visibleMessages]
  );

  const displayedMessages = useMemo(() => {
    if (!showStarredOnly) return visibleMessages;
    const me = auth.memberName.toLowerCase();
    return visibleMessages.filter((m) =>
      parseList(m.starred_by).some((u) => u.toLowerCase() === me)
    );
  }, [visibleMessages, showStarredOnly, auth.memberName]);

  const searchMatches = useMemo(() => {
    const q = headerSearchQuery.trim().toLowerCase();
    if (!q) return [];
    return displayedMessages
      .filter((m) => (m.body || '').toLowerCase().includes(q) || m.sender.toLowerCase().includes(q))
      .map((m) => m.id);
  }, [displayedMessages, headerSearchQuery]);

  useEffect(() => {
    setShowHeaderMenu(false);
    setShowChatInfoPanel(false);
    setShowAddMembersPanel(false);
    setMembersToAdd([]);
    setAddMembersError(null);
    setAddHistoryPreset('none');
    setAddHistoryCustomDate('');
    setShowShareHistoryPanel(false);
    setShareHistoryTargets([]);
    setShareHistoryError(null);
    setShowHoldPanel(false);
    setHoldError(null);
    setUnholdChoiceHoldId(null);
    setShowStarredOnly(false);
    setHeaderSearchQuery('');
    setShowHeaderSearch(false);
  }, [activeChannel]);

  const safePinnedIdx = pinnedMessages.length > 0 ? Math.min(pinnedIdx, pinnedMessages.length - 1) : 0;
  const activePinned = pinnedMessages[safePinnedIdx] || null;

  function jumpToMessage(msgId: string) {
    const el = messageRefs.current[msgId];
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    setHighlightedMsgId(msgId);
    setTimeout(() => {
      setHighlightedMsgId((curr) => (curr === msgId ? null : curr));
    }, 1600);
  }

  const activeMenuMsg = useMemo(
    () => visibleMessages.find((m) => m.id === menuMsgId) || null,
    [visibleMessages, menuMsgId]
  );

  useEffect(() => {
    if (open) {
      bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
      const hasUnread = visibleMessages.some((m) => {
        if (m.sender.toLowerCase() === auth.memberName.toLowerCase()) return false;
        const reads = parseList(m.read_by);
        return !reads.some((n) => n.toLowerCase() === auth.memberName.toLowerCase());
      });
      if (hasUnread) {
        getSocket().emit('chat:mark_read', {
          roomCode,
          reader: auth.memberName,
          channel: activeChannel,
        });
      }
    } else {
      setMenuMsgId(null);
      setForwardMsg(null);
      setInfoMsg(null);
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
      const matchesPrivateGroup = activeChannel.startsWith('group:') && recipient === activeChannel;
      const matchesDm =
        activeChannel !== 'group' &&
        !activeChannel.startsWith('group:') &&
        recipient &&
        !recipient.startsWith('group:') &&
        sender.toLowerCase() === activeChannel.toLowerCase();
      if (matchesGroup || matchesPrivateGroup || matchesDm) {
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

  async function handleCreatePrivateGroup(e: FormEvent) {
    e.preventDefault();
    if (creatingGroup) return;
    if (!newGroupName.trim()) {
      setGroupError('Please enter a group name.');
      return;
    }
    if (newGroupMembers.length === 0) {
      setGroupError('Select at least 1 member.');
      return;
    }
    setGroupError(null);
    setCreatingGroup(true);
    try {
      const created = await api.createChatGroup(roomCode, newGroupName.trim(), newGroupMembers, auth);
      onChatGroupCreated?.(created);
      setNewGroupName('');
      setNewGroupMembers([]);
      setShowCreateGroup(false);
      onSelectChannel(`group:${created.id}`);
    } catch (err) {
      setGroupError(err instanceof Error ? err.message : 'Failed to create group');
    } finally {
      setCreatingGroup(false);
    }
  }

  async function handleRemoveMemberFromGroup(memberName: string) {
    if (!activePrivateGroup) return;
    if (!window.confirm(`Remove ${memberName} from ${activePrivateGroup.name}?`)) return;
    try {
      const updated = await api.removeChatGroupMember(roomCode, activePrivateGroup.id, memberName, auth);
      onChatGroupUpdated?.(updated);
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Failed to remove member');
    }
  }

  async function handleDeletePrivateGroup(groupId: string) {
    try {
      await api.deleteChatGroup(roomCode, groupId, auth);
      onChatGroupDeleted?.(groupId);
    } catch {
      // ignore
    }
  }

  function toggleNewGroupMember(name: string) {
    setGroupError(null);
    setNewGroupMembers((prev) =>
      prev.includes(name) ? prev.filter((m) => m !== name) : [...prev, name]
    );
  }

  const availableMembersToAdd = useMemo(() => {
    if (!activePrivateGroup) return [];
    const existing = new Set(activePrivateGroup.members.map((m) => m.toLowerCase()));
    return peerNames.filter((name) => !existing.has(name.toLowerCase()));
  }, [activePrivateGroup, peerNames]);

  function toggleMemberToAdd(name: string) {
    setAddMembersError(null);
    setMembersToAdd((prev) =>
      prev.includes(name) ? prev.filter((m) => m !== name) : [...prev, name]
    );
  }

  function resolveHistoryRange(
    preset: 'none' | 'beginning' | '24h' | '7d' | '30d' | 'custom',
    customDateStr: string
  ): { from: number | null; label: string } {
    if (preset === 'none') return { from: null, label: 'No past history' };
    if (preset === 'beginning') return { from: 0, label: 'from beginning' };
    const now = Date.now();
    if (preset === '24h') return { from: now - 24 * 60 * 60 * 1000, label: 'last 24 hours' };
    if (preset === '7d') return { from: now - 7 * 24 * 60 * 60 * 1000, label: 'last 7 days' };
    if (preset === '30d') return { from: now - 30 * 24 * 60 * 60 * 1000, label: 'last 30 days' };
    const parsed = customDateStr ? new Date(customDateStr).getTime() : NaN;
    if (!Number.isFinite(parsed)) return { from: null, label: '' };
    return {
      from: parsed,
      label: `from ${new Date(parsed).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}`,
    };
  }

  const shareHistoryCandidates = useMemo(() => {
    if (activeChannel === 'group') return peerNames;
    if (activePrivateGroup) {
      return activePrivateGroup.members.filter((m) => m.toLowerCase() !== auth.memberName.toLowerCase());
    }
    return [];
  }, [activeChannel, activePrivateGroup, peerNames, auth.memberName]);

  const canManageHolds =
    myRole === 'admin' ||
    Boolean(activePrivateGroup && activePrivateGroup.created_by.toLowerCase() === auth.memberName.toLowerCase());

  const channelHolds = useMemo(
    () => holds.filter((h) => h.channel === activeChannel),
    [holds, activeChannel]
  );
  const activeChannelHolds = useMemo(
    () => channelHolds.filter((h) => h.status === 'active'),
    [channelHolds]
  );
  const pendingChannelHolds = useMemo(
    () => channelHolds.filter((h) => h.status === 'pending'),
    [channelHolds]
  );
  const endedChannelHolds = useMemo(
    () => channelHolds.filter((h) => h.status === 'ended').slice(0, 6),
    [channelHolds]
  );
  const myNotifiedHold = useMemo(
    () =>
      activeChannelHolds.find(
        (h) => h.member_name.toLowerCase() === auth.memberName.toLowerCase() && Boolean(h.notify_member)
      ) || null,
    [activeChannelHolds, auth.memberName]
  );

  const holdCandidates = useMemo(() => {
    if (activeChannel === 'group') {
      return members
        .filter((m) => m.role !== 'admin' && m.member_name.toLowerCase() !== auth.memberName.toLowerCase())
        .map((m) => m.member_name);
    }
    if (activePrivateGroup) {
      return activePrivateGroup.members.filter((m) => {
        const lower = m.toLowerCase();
        if (lower === auth.memberName.toLowerCase()) return false;
        const memberObj = members.find((rm) => rm.member_name.toLowerCase() === lower);
        if (memberObj?.role === 'admin') return false;
        if (myRole !== 'admin' && lower === activePrivateGroup.created_by.toLowerCase()) return false;
        return true;
      });
    }
    return [];
  }, [activeChannel, activePrivateGroup, members, auth.memberName, myRole]);

  async function handlePlaceOrRequestHold(e: FormEvent) {
    e.preventDefault();
    if (holdSubmitting) return;
    const target = holdTarget || holdCandidates[0] || '';
    if (!target) {
      setHoldError('Select a member.');
      return;
    }
    let durationMs: number | null = null;
    let holdUntil: number | null = null;
    if (holdDurationPreset === '15m') durationMs = 15 * 60 * 1000;
    else if (holdDurationPreset === '1h') durationMs = 60 * 60 * 1000;
    else if (holdDurationPreset === '6h') durationMs = 6 * 60 * 60 * 1000;
    else if (holdDurationPreset === '24h') durationMs = 24 * 60 * 60 * 1000;
    else if (holdDurationPreset === 'custom') {
      const parsed = holdCustomUntil ? new Date(holdCustomUntil).getTime() : NaN;
      if (!Number.isFinite(parsed) || parsed <= Date.now()) {
        setHoldError('Choose a future date & time.');
        return;
      }
      holdUntil = parsed;
    }

    setHoldError(null);
    setHoldSubmitting(true);
    try {
      const created = await api.createHold(
        roomCode,
        {
          channel: activeChannel,
          memberName: target,
          durationMs,
          holdUntil,
          notifyMember: holdNotifyMember,
        },
        auth
      );
      onHoldUpdated?.(created);
      setHoldTarget('');
      setHoldNotifyMember(false);
    } catch (err) {
      setHoldError(err instanceof Error ? err.message : 'Failed to create hold');
    } finally {
      setHoldSubmitting(false);
    }
  }

  function toggleShareHistoryTarget(name: string) {
    setShareHistoryError(null);
    setShareHistoryTargets((prev) =>
      prev.includes(name) ? prev.filter((m) => m !== name) : [...prev, name]
    );
  }

  async function handleShareGroupHistory(e: FormEvent) {
    e.preventDefault();
    if (sharingHistory) return;
    if (shareHistoryTargets.length === 0) {
      setShareHistoryError('Select at least 1 member.');
      return;
    }
    const { from, label } = resolveHistoryRange(shareHistoryPreset, shareHistoryCustomDate);
    if (from === null) {
      setShareHistoryError('Please choose a valid date & time.');
      return;
    }
    setShareHistoryError(null);
    setSharingHistory(true);
    try {
      await api.shareChatHistory(roomCode, activeChannel, shareHistoryTargets, from, auth, label);
      setShareHistoryTargets([]);
      setShowShareHistoryPanel(false);
    } catch (err) {
      setShareHistoryError(err instanceof Error ? err.message : 'Failed to share group history');
    } finally {
      setSharingHistory(false);
    }
  }

  async function handleAddMembersToGroup(e: FormEvent) {
    e.preventDefault();
    if (!activePrivateGroup || addingMembers) return;
    if (membersToAdd.length === 0) {
      setAddMembersError('Select at least 1 member to add.');
      return;
    }
    const { from, label } = resolveHistoryRange(addHistoryPreset, addHistoryCustomDate);
    if (addHistoryPreset === 'custom' && from === null) {
      setAddMembersError('Please choose a valid custom date & time.');
      return;
    }
    setAddMembersError(null);
    setAddingMembers(true);
    try {
      const updated = await api.addChatGroupMembers(
        roomCode,
        activePrivateGroup.id,
        membersToAdd,
        auth,
        from,
        from !== null ? label : undefined
      );
      onChatGroupUpdated?.(updated);
      setMembersToAdd([]);
      setAddHistoryPreset('none');
      setAddHistoryCustomDate('');
      setShowAddMembersPanel(false);
    } catch (err) {
      setAddMembersError(err instanceof Error ? err.message : 'Failed to add members');
    } finally {
      setAddingMembers(false);
    }
  }

  async function handleSend(e: FormEvent) {
    e.preventDefault();
    if (!text.trim() || sending) return;
    const body = text.trim();
    const currentReply = replyTo;
    setText('');
    setReplyTo(null);
    setPickerTab('none');
    setSending(true);
    try {
      await api.sendMessage(
        roomCode,
        body,
        activeChannel === 'group' ? null : activeChannel,
        auth,
        { msgType: 'text', replyTo: currentReply }
      );
    } finally {
      setSending(false);
    }
  }

  async function handleSendGif(url: string, title = 'GIF') {
    if (!url.trim() || sending) return;
    const currentReply = replyTo;
    setReplyTo(null);
    setPickerTab('none');
    setCustomGifUrl('');
    setSending(true);
    try {
      await api.sendMessage(
        roomCode,
        title,
        activeChannel === 'group' ? null : activeChannel,
        auth,
        { msgType: 'gif', mediaUrl: url.trim(), replyTo: currentReply }
      );
    } finally {
      setSending(false);
    }
  }

  async function handleSendSticker(sticker: StickerItem) {
    if (sending) return;
    const currentReply = replyTo;
    setReplyTo(null);
    setPickerTab('none');
    setSending(true);
    try {
      await api.sendMessage(
        roomCode,
        `${sticker.emoji} ${sticker.label}`,
        activeChannel === 'group' ? null : activeChannel,
        auth,
        { msgType: 'sticker', mediaUrl: JSON.stringify(sticker), replyTo: currentReply }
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

  async function handleForwardToChannel(targetChannel: string) {
    if (!forwardMsg) return;
    const recipient = targetChannel === 'group' ? null : targetChannel;
    await api.sendMessage(roomCode, forwardMsg.body || 'Forwarded message', recipient, auth, {
      msgType: forwardMsg.msg_type || 'text',
      mediaUrl: forwardMsg.media_url || undefined,
    });
    setForwardMsg(null);
    onSelectChannel(targetChannel);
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

  if (!open) return null;

  const totalUnread = Object.values(unreadByChannel).reduce((sum, n) => sum + (n || 0), 0);

  if (winMode === 'minimized') {
    return (
      <div
        onPointerDown={startMiniDrag}
        style={{
          position: 'fixed',
          ...(miniPos ? { left: miniPos.x, top: miniPos.y } : { right: 20, bottom: 20 }),
          zIndex: 960,
          display: 'flex',
          alignItems: 'center',
          gap: 10,
          padding: '9px 14px',
          borderRadius: 999,
          background: 'var(--bg-elevated)',
          border: '1px solid var(--border-strong)',
          boxShadow: '0 14px 36px rgba(0,0,0,0.45)',
          cursor: 'grab',
          userSelect: 'none',
        }}
        title="Drag to move"
      >
        <GripHorizontal size={14} color="var(--text-muted)" />
        <MessageCircle size={16} color="var(--accent)" />
        <span style={{ fontWeight: 700, fontSize: '0.84rem' }}>
          {activeChannel === 'group'
            ? 'Group Chat'
            : activePrivateGroup
              ? activePrivateGroup.name
              : activeChannel}
        </span>
        {totalUnread > 0 && (
          <span className="count-pill" style={{ background: 'var(--accent)', color: '#fff', fontSize: '0.72rem' }}>
            {totalUnread}
          </span>
        )}
        <button
          type="button"
          className="btn btn-sm"
          style={{ padding: '3px 7px' }}
          onClick={() => setWinMode('floating')}
          title="Restore chat window"
        >
          <Maximize2 size={13} />
        </button>
        <button
          type="button"
          className="btn btn-sm"
          style={{ padding: '3px 7px' }}
          onClick={onClose}
          title="Close chat"
        >
          <X size={13} />
        </button>
      </div>
    );
  }

  const vw = typeof window !== 'undefined' ? window.innerWidth : 1200;
  const activeWidth =
    winMode === 'maximized'
      ? vw
      : winMode === 'snap-left' || winMode === 'snap-right'
        ? Math.round(vw / 2)
        : winRect.width;
  const isNarrowWindow = activeWidth < 560;

  const windowBoxStyle: React.CSSProperties =
    winMode === 'maximized'
      ? { position: 'fixed', inset: 8, width: 'auto', height: 'auto', zIndex: 960, borderRadius: 14 }
      : winMode === 'snap-left'
        ? { position: 'fixed', left: 8, top: 8, bottom: 8, width: 'calc(50vw - 12px)', height: 'auto', zIndex: 960, borderRadius: 14 }
        : winMode === 'snap-right'
          ? { position: 'fixed', right: 8, top: 8, bottom: 8, width: 'calc(50vw - 12px)', height: 'auto', zIndex: 960, borderRadius: 14 }
          : {
              position: 'fixed',
              left: winRect.x,
              top: winRect.y,
              width: winRect.width,
              height: winRect.height,
              zIndex: 960,
              borderRadius: 16,
            };

  return (
    <div
      role="dialog"
      aria-labelledby="chat-modal-title"
      className={`modal-shell chat-modal-shell chat-floating-window ${isNarrowWindow ? 'chat-window-narrow' : ''}`}
      style={{
        ...windowBoxStyle,
        background: 'var(--bg-elevated)',
        border: '1px solid var(--border-strong)',
        boxShadow: '0 22px 60px rgba(0,0,0,0.55)',
        overflow: 'hidden',
      }}
    >
      {/* Edge & Corner Resize Handles (Windows-style) */}
      {winMode !== 'maximized' && (
        <>
          <div onPointerDown={(e) => startWindowResize('n', e)} style={{ position: 'absolute', top: 0, left: 10, right: 10, height: 5, cursor: 'ns-resize', zIndex: 70 }} />
          <div onPointerDown={(e) => startWindowResize('s', e)} style={{ position: 'absolute', bottom: 0, left: 10, right: 10, height: 6, cursor: 'ns-resize', zIndex: 70 }} />
          <div onPointerDown={(e) => startWindowResize('w', e)} style={{ position: 'absolute', left: 0, top: 10, bottom: 10, width: 6, cursor: 'ew-resize', zIndex: 70 }} />
          <div onPointerDown={(e) => startWindowResize('e', e)} style={{ position: 'absolute', right: 0, top: 10, bottom: 10, width: 6, cursor: 'ew-resize', zIndex: 70 }} />
          <div onPointerDown={(e) => startWindowResize('nw', e)} style={{ position: 'absolute', top: 0, left: 0, width: 12, height: 12, cursor: 'nwse-resize', zIndex: 75 }} />
          <div onPointerDown={(e) => startWindowResize('ne', e)} style={{ position: 'absolute', top: 0, right: 0, width: 12, height: 12, cursor: 'nesw-resize', zIndex: 75 }} />
          <div onPointerDown={(e) => startWindowResize('sw', e)} style={{ position: 'absolute', bottom: 0, left: 0, width: 12, height: 12, cursor: 'nesw-resize', zIndex: 75 }} />
          <div onPointerDown={(e) => startWindowResize('se', e)} style={{ position: 'absolute', bottom: 0, right: 0, width: 14, height: 14, cursor: 'nwse-resize', zIndex: 75 }} />
        </>
      )}

      <div
        className="modal-header chat-modal-header"
        onPointerDown={startWindowDrag}
        onDoubleClick={(e) => {
          if ((e.target as HTMLElement).closest('button, input, select, a')) return;
          setWinMode((m) => (m === 'maximized' ? 'floating' : 'maximized'));
        }}
        style={{ cursor: winMode === 'maximized' ? 'default' : 'grab', userSelect: 'none' }}
        title="Drag to move · Double-click to maximize"
      >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
            <button
              type="button"
              className="btn btn-sm"
              style={{ padding: '5px 7px', position: 'relative', flexShrink: 0 }}
              onClick={toggleChatSidebar}
              title={chatSidebarOpen ? 'Hide sidebar' : 'Show sidebar'}
              aria-label={chatSidebarOpen ? 'Hide chat sidebar' : 'Show chat sidebar'}
            >
              <Menu size={15} />
              {!chatSidebarOpen && totalUnread > 0 && (
                <span
                  style={{
                    position: 'absolute',
                    top: 2,
                    right: 2,
                    width: 7,
                    height: 7,
                    borderRadius: '50%',
                    background: 'var(--accent)',
                  }}
                />
              )}
            </button>
            <div
              style={{
                width: 32,
                height: 32,
                borderRadius: '50%',
                background:
                  activeChannel === 'group'
                    ? 'linear-gradient(135deg, var(--accent), #4f46e5)'
                    : activePrivateGroup
                      ? 'var(--accent-soft)'
                      : 'rgba(255,255,255,0.08)',
                color: activeChannel === 'group' ? '#fff' : 'var(--accent-text)',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
                fontWeight: 700,
                fontSize: '0.82rem',
              }}
            >
              {activeChannel === 'group' ? (
                <Hash size={15} />
              ) : activePrivateGroup ? (
                <Users size={15} />
              ) : (
                activeChannel.slice(0, 1).toUpperCase()
              )}
            </div>
            <div style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 1 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                <h1 id="chat-modal-title" style={{ margin: 0, fontSize: '0.98rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {activeChannel === 'group'
                    ? 'Group Chat'
                    : activePrivateGroup
                      ? activePrivateGroup.name
                      : activeChannel}
                </h1>
                {mutedChannels[activeChannel.toLowerCase()] && (
                  <span title="Notifications muted" style={{ display: 'inline-flex', alignItems: 'center', color: 'var(--text-muted)', flexShrink: 0 }}>
                    <BellOff size={13} />
                  </span>
                )}
              </div>
              <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: 5, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {activeChannel === 'group' ? (
                  <span>{members.length} members · {onlineMembers.length} online</span>
                ) : activePrivateGroup ? (
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                    <Lock size={10} /> Private Group · {activePrivateGroup.members.length} members
                  </span>
                ) : (
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                    <span
                      className="online-dot"
                      style={{
                        width: 6,
                        height: 6,
                        background: onlineSet.has(activeChannel.toLowerCase()) ? 'var(--success)' : 'var(--text-muted)',
                        opacity: onlineSet.has(activeChannel.toLowerCase()) ? 1 : 0.5,
                      }}
                    />
                    {onlineSet.has(activeChannel.toLowerCase()) ? 'Online · Private DM' : 'Offline · Private DM'}
                  </span>
                )}
              </div>
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0, position: 'relative' }}>
            <button
              type="button"
              className="btn btn-sm"
              style={{ padding: '6px 9px', background: 'rgba(34, 197, 94, 0.14)', borderColor: 'rgba(34, 197, 94, 0.38)', color: '#22c55e' }}
              onClick={() =>
                onStartCall({
                  mode: activeChannel === 'group' || activePrivateGroup ? 'group' : 'dm',
                  peerName: activeChannel,
                  callType: 'audio',
                  groupId: activePrivateGroup ? `group:${activePrivateGroup.id}` : undefined,
                  groupName: activePrivateGroup?.name,
                })
              }
              title={
                activePrivateGroup
                  ? `Voice Call ${activePrivateGroup.name}`
                  : activeChannel === 'group'
                    ? 'Voice Call'
                    : `Voice Call ${activeChannel}`
              }
              aria-label="Voice Call"
            >
              <Phone size={15} />
            </button>
            <button
              type="button"
              className="btn btn-sm"
              style={{ padding: '6px 9px', background: 'rgba(99, 102, 241, 0.14)', borderColor: 'rgba(99, 102, 241, 0.42)', color: '#a5b4fc' }}
              onClick={() =>
                onStartCall({
                  mode: activeChannel === 'group' || activePrivateGroup ? 'group' : 'dm',
                  peerName: activeChannel,
                  callType: 'video',
                  groupId: activePrivateGroup ? `group:${activePrivateGroup.id}` : undefined,
                  groupName: activePrivateGroup?.name,
                })
              }
              title={
                activePrivateGroup
                  ? `Video Call ${activePrivateGroup.name}`
                  : activeChannel === 'group'
                    ? 'Video Call'
                    : `Video Call ${activeChannel}`
              }
              aria-label="Video Call"
            >
              <Video size={15} />
            </button>
            <span style={{ width: 1, height: 18, background: 'var(--border-strong)', margin: '0 2px' }} />

            <button
              type="button"
              className={`btn btn-sm ${showHeaderSearch ? 'btn-primary' : ''}`}
              style={{ padding: '6px 9px' }}
              onClick={() => {
                setShowHeaderSearch((v) => !v);
                setShowHeaderMenu(false);
                setSearchMatchIdx(0);
              }}
              title="Search messages"
              aria-label="Search messages"
            >
              <Search size={15} />
            </button>

            <div style={{ position: 'relative' }}>
              <button
                type="button"
                className={`btn btn-sm ${showHeaderMenu ? 'btn-primary' : ''}`}
                style={{ padding: '6px 8px' }}
                onClick={() => setShowHeaderMenu((v) => !v)}
                title="More options"
                aria-label="More options"
              >
                <MoreVertical size={15} />
              </button>

              {showHeaderMenu && (
                <div
                  className="chat-header-menu-dropdown"
                  onClick={(e) => e.stopPropagation()}
                  style={{
                    position: 'absolute',
                    top: 'calc(100% + 6px)',
                    minWidth: 195,
                    background: 'var(--bg-elevated)',
                    border: '1px solid var(--border-strong)',
                    borderRadius: 12,
                    padding: 6,
                    boxShadow: '0 14px 36px rgba(0,0,0,0.45)',
                    zIndex: 80,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 2,
                  }}
                >
                  <button
                    type="button"
                    className="nav-item"
                    style={{ fontSize: '0.82rem', padding: '7px 10px' }}
                    onClick={() => {
                      setShowChatInfoPanel((v) => !v);
                      setShowAddMembersPanel(false);
                      setShowHeaderMenu(false);
                    }}
                  >
                    <span className="nav-item-left" style={{ gap: 8 }}>
                      <Info size={14} />
                      <span>{activeChannel === 'group' || activePrivateGroup ? 'Group info' : 'Contact info'}</span>
                    </span>
                  </button>
                  {activePrivateGroup && (
                    <button
                      type="button"
                      className="nav-item"
                      style={{ fontSize: '0.82rem', padding: '7px 10px' }}
                      onClick={() => {
                        setShowAddMembersPanel((v) => !v);
                        setShowShareHistoryPanel(false);
                        setShowChatInfoPanel(false);
                        setAddMembersError(null);
                        setMembersToAdd([]);
                        setShowHeaderMenu(false);
                      }}
                    >
                      <span className="nav-item-left" style={{ gap: 8 }}>
                        <UserPlus size={14} />
                        <span>Add members</span>
                      </span>
                    </button>
                  )}
                  {activePrivateGroup &&
                    (myRole === 'admin' || activePrivateGroup.created_by.toLowerCase() === auth.memberName.toLowerCase()) && (
                      <button
                        type="button"
                        className="nav-item"
                        style={{ fontSize: '0.82rem', padding: '7px 10px' }}
                        onClick={() => {
                          setShowChatInfoPanel(true);
                          setShowAddMembersPanel(false);
                          setShowShareHistoryPanel(false);
                          setShowHeaderMenu(false);
                        }}
                      >
                        <span className="nav-item-left" style={{ gap: 8 }}>
                          <UserMinus size={14} />
                          <span>Remove members</span>
                        </span>
                      </button>
                    )}
                  {(activeChannel === 'group' || Boolean(activePrivateGroup)) && (
                    <button
                      type="button"
                      className="nav-item"
                      style={{ fontSize: '0.82rem', padding: '7px 10px' }}
                      onClick={() => {
                        setShowShareHistoryPanel((v) => !v);
                        setShowHoldPanel(false);
                        setShowAddMembersPanel(false);
                        setShowChatInfoPanel(false);
                        setShareHistoryError(null);
                        setShareHistoryTargets([]);
                        setShowHeaderMenu(false);
                      }}
                    >
                      <span className="nav-item-left" style={{ gap: 8 }}>
                        <History size={14} />
                        <span>Send group history</span>
                      </span>
                    </button>
                  )}
                  {(activeChannel === 'group' || Boolean(activePrivateGroup)) && (
                    <button
                      type="button"
                      className="nav-item"
                      style={{ fontSize: '0.82rem', padding: '7px 10px' }}
                      onClick={() => {
                        setShowHoldPanel((v) => !v);
                        setShowShareHistoryPanel(false);
                        setShowAddMembersPanel(false);
                        setShowChatInfoPanel(false);
                        setHoldError(null);
                        setShowHeaderMenu(false);
                      }}
                    >
                      <span className="nav-item-left" style={{ gap: 8 }}>
                        <PauseCircle size={14} color={activeChannelHolds.length > 0 ? '#f59e0b' : undefined} />
                        <span>Member Hold</span>
                      </span>
                      {(pendingChannelHolds.length > 0 || activeChannelHolds.length > 0) && (
                        <span
                          className="count-pill"
                          style={{
                            background: pendingChannelHolds.length > 0 ? '#f59e0b' : 'var(--accent-soft)',
                            color: pendingChannelHolds.length > 0 ? '#111827' : 'var(--accent-text)',
                            fontSize: '0.68rem',
                          }}
                        >
                          {pendingChannelHolds.length > 0 ? `${pendingChannelHolds.length} req` : activeChannelHolds.length}
                        </span>
                      )}
                    </button>
                  )}
                  <button
                    type="button"
                    className="nav-item"
                    style={{ fontSize: '0.82rem', padding: '7px 10px' }}
                    onClick={() => {
                      setShowHeaderSearch(true);
                      setShowHeaderMenu(false);
                    }}
                  >
                    <span className="nav-item-left" style={{ gap: 8 }}>
                      <Search size={14} />
                      <span>Search messages</span>
                    </span>
                  </button>
                  <button
                    type="button"
                    className="nav-item"
                    style={{ fontSize: '0.82rem', padding: '7px 10px' }}
                    onClick={() => {
                      setShowStarredOnly((v) => !v);
                      setShowHeaderMenu(false);
                    }}
                  >
                    <span className="nav-item-left" style={{ gap: 8 }}>
                      <Star size={14} color={showStarredOnly ? '#fbbf24' : undefined} />
                      <span>{showStarredOnly ? 'Show all messages' : 'Starred messages'}</span>
                    </span>
                  </button>
                  <button
                    type="button"
                    className="nav-item"
                    style={{ fontSize: '0.82rem', padding: '7px 10px' }}
                    onClick={() => {
                      onToggleMuteChannel(activeChannel);
                      setShowHeaderMenu(false);
                    }}
                  >
                    <span className="nav-item-left" style={{ gap: 8 }}>
                      {mutedChannels[activeChannel.toLowerCase()] ? <Bell size={14} /> : <BellOff size={14} />}
                      <span>{mutedChannels[activeChannel.toLowerCase()] ? 'Unmute notifications' : 'Mute notifications'}</span>
                    </span>
                  </button>
                  <button
                    type="button"
                    className="nav-item"
                    style={{ fontSize: '0.82rem', padding: '7px 10px' }}
                    onClick={() => {
                      bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
                      setShowHeaderMenu(false);
                    }}
                  >
                    <span className="nav-item-left" style={{ gap: 8 }}>
                      <ChevronDown size={14} />
                      <span>Jump to latest</span>
                    </span>
                  </button>
                  <button
                    type="button"
                    className="nav-item"
                    style={{ fontSize: '0.82rem', padding: '7px 10px', color: '#f87171' }}
                    onClick={() => {
                      setShowHeaderMenu(false);
                      if (!window.confirm('Clear all messages in this chat for you?')) return;
                      const key = activeChannel.toLowerCase();
                      const next = { ...clearedAtByChannel, [key]: Date.now() };
                      setClearedAtByChannel(next);
                      try {
                        localStorage.setItem(clearStorageKey, JSON.stringify(next));
                      } catch {
                        // ignore storage quota errors
                      }
                    }}
                  >
                    <span className="nav-item-left" style={{ gap: 8 }}>
                      <Trash2 size={14} />
                      <span>Clear chat</span>
                    </span>
                  </button>
                  {activePrivateGroup &&
                    (myRole === 'admin' || activePrivateGroup.created_by.toLowerCase() === auth.memberName.toLowerCase()) && (
                      <button
                        type="button"
                        className="nav-item"
                        style={{ fontSize: '0.82rem', padding: '7px 10px', color: '#f87171' }}
                        onClick={() => {
                          setShowHeaderMenu(false);
                          handleDeletePrivateGroup(activePrivateGroup.id);
                        }}
                      >
                        <span className="nav-item-left" style={{ gap: 8 }}>
                          <Trash2 size={14} />
                          <span>Delete private group</span>
                        </span>
                      </button>
                    )}
                </div>
              )}
            </div>

            <span style={{ width: 1, height: 18, background: 'var(--border-strong)', margin: '0 2px' }} />

            <div className="chat-window-controls">
              <button
                type="button"
                className={`btn btn-sm chat-win-desktop-only ${winMode === 'snap-left' ? 'btn-primary' : ''}`}
                style={{ padding: '5px 6px', border: 'none' }}
                onClick={() => setWinMode((m) => (m === 'snap-left' ? 'floating' : 'snap-left'))}
                title="Snap Left (50% width — work on Media on the right)"
                aria-label="Snap Left"
              >
                <PanelLeft size={14} />
              </button>
              <button
                type="button"
                className={`btn btn-sm chat-win-desktop-only ${winMode === 'snap-right' ? 'btn-primary' : ''}`}
                style={{ padding: '5px 6px', border: 'none' }}
                onClick={() => setWinMode((m) => (m === 'snap-right' ? 'floating' : 'snap-right'))}
                title="Snap Right (50% width — work on Media on the left)"
                aria-label="Snap Right"
              >
                <PanelRight size={14} />
              </button>
              <button
                type="button"
                className="btn btn-sm"
                style={{ padding: '5px 6px', border: 'none' }}
                onClick={() => setWinMode('minimized')}
                title="Minimize Chat"
                aria-label="Minimize Chat"
              >
                <Minus size={14} />
              </button>
              <button
                type="button"
                className={`btn btn-sm chat-win-desktop-only ${winMode === 'maximized' ? 'btn-primary' : ''}`}
                style={{ padding: '5px 6px', border: 'none' }}
                onClick={() => setWinMode((m) => (m === 'maximized' ? 'floating' : 'maximized'))}
                title={winMode === 'maximized' ? 'Restore window' : 'Maximize (Full screen)'}
                aria-label={winMode === 'maximized' ? 'Restore window' : 'Maximize'}
              >
                {winMode === 'maximized' ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
              </button>
              <button type="button" className="btn btn-sm" style={{ padding: '5px 7px', border: 'none' }} onClick={onClose} aria-label="Close chat" title="Close chat">
                <X size={15} />
              </button>
            </div>
          </div>
        </div>

        <div className={`modal-body chat-modal-body ${chatSidebarOpen ? '' : 'chat-sidebar-hidden'}`}>
          {/* Left: Channels & Private DMs */}
          {chatSidebarOpen && <div className="chat-sidebar">
            <div className="chat-sidebar-search" style={{ position: 'relative' }}>
              <Search
                size={12}
                color="var(--text-muted)"
                style={{ position: 'absolute', left: 9, top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none' }}
              />
              <input
                className="input"
                style={{ fontSize: '0.76rem', padding: '5px 24px 5px 26px', borderRadius: 9 }}
                placeholder="Filter chats..."
                value={sidebarFilter}
                onChange={(e) => setSidebarFilter(e.target.value)}
              />
              {sidebarFilter && (
                <button
                  type="button"
                  onClick={() => setSidebarFilter('')}
                  style={{
                    position: 'absolute',
                    right: 6,
                    top: '50%',
                    transform: 'translateY(-50%)',
                    border: 'none',
                    background: 'transparent',
                    color: 'var(--text-muted)',
                    cursor: 'pointer',
                    padding: 2,
                    display: 'inline-flex',
                  }}
                  title="Clear filter"
                >
                  <X size={12} />
                </button>
              )}
            </div>

            <div className="chat-sidebar-section">
              <div className="sidebar-section-title" style={{ paddingLeft: 4 }}>Room Channel</div>
              <button
                type="button"
                className={`nav-item ${activeChannel === 'group' ? 'active' : ''}`}
                onClick={() => onSelectChannel('group')}
              >
                <span className="nav-item-left" style={{ gap: 8 }}>
                  <span
                    style={{
                      width: 22,
                      height: 22,
                      borderRadius: 7,
                      background: 'var(--accent-soft)',
                      color: 'var(--accent-text)',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      flexShrink: 0,
                    }}
                  >
                    <Hash size={13} />
                  </span>
                  <span style={{ fontWeight: 600 }}>Group Chat</span>
                </span>
                {(unreadByChannel['group'] || 0) > 0 && (
                  <span className="count-pill" style={{ background: 'var(--accent)', color: '#fff' }}>
                    {unreadByChannel['group']}
                  </span>
                )}
              </button>
            </div>

            <div className="chat-sidebar-divider" />

            <div className="chat-sidebar-section">
              <div
                className="sidebar-section-title"
                style={{ paddingLeft: 4, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, whiteSpace: 'nowrap' }}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, minWidth: 0 }}>
                  <Lock size={11} style={{ flexShrink: 0 }} />
                  <span>Private Groups</span>
                  {chatGroups.length > 0 && <span style={{ opacity: 0.7 }}>({chatGroups.length})</span>}
                </span>
                <button
                  type="button"
                  className="btn btn-sm"
                  style={{
                    width: 22,
                    height: 22,
                    padding: 0,
                    borderRadius: 7,
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    flexShrink: 0,
                  }}
                  onClick={() => {
                    setShowCreateGroup((v) => !v);
                    setGroupError(null);
                  }}
                  title="New Private Group"
                  aria-label="New Private Group"
                >
                  <Plus size={13} />
                </button>
              </div>

              {showCreateGroup && (
                <form
                  onSubmit={handleCreatePrivateGroup}
                  style={{
                    padding: 8,
                    marginBottom: 8,
                    borderRadius: 10,
                    background: 'var(--bg-elevated)',
                    border: '1px solid var(--border-strong)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 6,
                  }}
                >
                  <input
                    className="input"
                    style={{ fontSize: '0.78rem', padding: '5px 8px' }}
                    placeholder="Group name (e.g. Trip Plan)"
                    value={newGroupName}
                    onChange={(e) => {
                      setNewGroupName(e.target.value);
                      if (groupError) setGroupError(null);
                    }}
                    maxLength={60}
                  />
                  <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
                    Select members (Admin also sees):
                  </div>
                  <div style={{ maxHeight: 110, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 3 }}>
                    {peerNames.length === 0 && (
                      <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>No other members yet.</div>
                    )}
                    {peerNames.map((name) => (
                      <label
                        key={name}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: 6,
                          fontSize: '0.76rem',
                          cursor: 'pointer',
                          padding: '2px 4px',
                        }}
                      >
                        <input
                          type="checkbox"
                          checked={newGroupMembers.includes(name)}
                          onChange={() => toggleNewGroupMember(name)}
                        />
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{name}</span>
                      </label>
                    ))}
                  </div>
                  {groupError && (
                    <div style={{ fontSize: '0.72rem', color: '#f87171' }}>{groupError}</div>
                  )}
                  <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
                    <button
                      type="button"
                      className="btn btn-sm"
                      style={{ fontSize: '0.72rem', padding: '3px 8px' }}
                      onClick={() => setShowCreateGroup(false)}
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      className="btn btn-sm btn-primary"
                      style={{ fontSize: '0.72rem', padding: '3px 8px' }}
                      disabled={creatingGroup}
                    >
                      {creatingGroup ? 'Creating...' : 'Create'}
                    </button>
                  </div>
                </form>
              )}

              <div className="nav-list">
                {chatGroups.length === 0 && !showCreateGroup && (
                  <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)', padding: '4px 8px' }}>
                    No private groups yet.
                  </div>
                )}
                {[...chatGroups]
                  .filter((g) => !sidebarFilter.trim() || g.name.toLowerCase().includes(sidebarFilter.trim().toLowerCase()))
                  .sort((a, b) => {
                    const fa = favouriteChannels[`group:${a.id}`.toLowerCase()] ? 1 : 0;
                    const fb = favouriteChannels[`group:${b.id}`.toLowerCase()] ? 1 : 0;
                    if (fa !== fb) return fb - fa;
                    return (a.created_at || 0) - (b.created_at || 0);
                  })
                  .map((g) => {
                  const key = `group:${g.id}`;
                  const unread = unreadByChannel[key] || 0;
                  const isFav = Boolean(favouriteChannels[key.toLowerCase()]);
                  return (
                    <button
                      key={g.id}
                      type="button"
                      className={`nav-item ${activeChannel === key ? 'active' : ''}`}
                      onClick={() => onSelectChannel(key)}
                      title={`Members: ${g.members.join(', ')}`}
                    >
                      <span className="nav-item-left" style={{ gap: 7, minWidth: 0, flex: 1 }}>
                        <span
                          style={{
                            width: 20,
                            height: 20,
                            borderRadius: '50%',
                            background: 'var(--accent-soft)',
                            color: 'var(--accent-text)',
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            flexShrink: 0,
                          }}
                        >
                          <Users size={11} />
                        </span>
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {g.name}
                        </span>
                        <span
                          role="button"
                          tabIndex={0}
                          className={`chat-fav-btn ${isFav ? 'is-fav' : ''}`}
                          title={isFav ? 'Remove from favourites' : 'Add to favourites'}
                          onClick={(e) => {
                            e.stopPropagation();
                            onToggleFavouriteChannel(key);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              e.stopPropagation();
                              onToggleFavouriteChannel(key);
                            }
                          }}
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            cursor: 'pointer',
                            marginLeft: 'auto',
                            padding: '2px',
                            flexShrink: 0,
                          }}
                        >
                          <Heart
                            size={12}
                            fill={isFav ? '#f43f5e' : 'none'}
                            color={isFav ? '#f43f5e' : 'var(--text-muted)'}
                          />
                        </span>
                      </span>
                      {unread > 0 ? (
                        <span className="count-pill" style={{ background: 'var(--accent)', color: '#fff' }}>
                          {unread}
                        </span>
                      ) : (
                        <span style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>
                          {g.members.length}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="chat-sidebar-divider" />

            <div className="chat-sidebar-section">
              <div
                className="sidebar-section-title"
                style={{ paddingLeft: 4, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                  <Users size={12} /> Private DMs {peerNames.length > 0 && <span style={{ opacity: 0.7 }}>({peerNames.length})</span>}
                </span>
              </div>
              <div className="nav-list">
                {peerNames.length === 0 && (
                  <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', padding: '6px 8px' }}>
                    No other members yet.
                  </div>
                )}
                {[...peerNames]
                  .filter((name) => !sidebarFilter.trim() || name.toLowerCase().includes(sidebarFilter.trim().toLowerCase()))
                  .sort((a, b) => {
                    const fa = favouriteChannels[a.toLowerCase()] ? 1 : 0;
                    const fb = favouriteChannels[b.toLowerCase()] ? 1 : 0;
                    if (fa !== fb) return fb - fa;
                    return 0;
                  })
                  .map((name) => {
                  const key = name.toLowerCase();
                  const isOnline = onlineSet.has(key);
                  const unread = unreadByChannel[key] || 0;
                  const isFav = Boolean(favouriteChannels[key]);
                  const memberAvatar = members.find(
                    (m) => m.member_name.toLowerCase() === key,
                  )?.avatar_url;
                  return (
                    <button
                      key={key}
                      type="button"
                      className={`nav-item ${activeChannel.toLowerCase() === key ? 'active' : ''}`}
                      onClick={() => onSelectChannel(name)}
                    >
                      <span className="nav-item-left" style={{ gap: 8, minWidth: 0, flex: 1 }}>
                        <span style={{ position: 'relative', width: 22, height: 22, flexShrink: 0, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
                          {memberAvatar ? (
                            <img
                              src={memberAvatar}
                              alt={name}
                              style={{
                                width: 22,
                                height: 22,
                                borderRadius: '50%',
                                objectFit: 'cover',
                              }}
                            />
                          ) : (
                            <span
                              style={{
                                width: 22,
                                height: 22,
                                borderRadius: '50%',
                                background: 'rgba(255,255,255,0.08)',
                                color: 'var(--text)',
                                fontSize: '0.7rem',
                                fontWeight: 700,
                                display: 'inline-flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                              }}
                            >
                              {name.slice(0, 1).toUpperCase()}
                            </span>
                          )}
                          <span
                            style={{
                              position: 'absolute',
                              right: -1,
                              bottom: -1,
                              width: 8,
                              height: 8,
                              borderRadius: '50%',
                              background: isOnline ? 'var(--success)' : '#64748b',
                              border: '1.5px solid var(--bg-elevated)',
                            }}
                          />
                        </span>
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{name}</span>
                        <span
                          role="button"
                          tabIndex={0}
                          className={`chat-fav-btn ${isFav ? 'is-fav' : ''}`}
                          title={isFav ? 'Remove from favourites' : 'Add to favourites'}
                          onClick={(e) => {
                            e.stopPropagation();
                            onToggleFavouriteChannel(name);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              e.stopPropagation();
                              onToggleFavouriteChannel(name);
                            }
                          }}
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            cursor: 'pointer',
                            marginLeft: 'auto',
                            padding: '2px',
                            flexShrink: 0,
                          }}
                        >
                          <Heart
                            size={12}
                            fill={isFav ? '#f43f5e' : 'none'}
                            color={isFav ? '#f43f5e' : 'var(--text-muted)'}
                          />
                        </span>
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
          </div>}

          {/* Right: Messages + Context Menu + Picker */}
          <div
            style={{ display: 'flex', flexDirection: 'column', minHeight: 0, minWidth: 0, position: 'relative' }}
            onClick={() => {
              if (menuMsgId) setMenuMsgId(null);
              if (showHeaderMenu) setShowHeaderMenu(false);
            }}
          >
            {/* WhatsApp-style Search Bar */}
            {showHeaderSearch && (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 6,
                  padding: '6px 10px',
                  marginBottom: 8,
                  borderRadius: 10,
                  background: 'var(--bg-card)',
                  border: '1px solid var(--border-strong)',
                }}
              >
                <Search size={14} color="var(--text-muted)" />
                <input
                  className="input"
                  style={{ flex: 1, fontSize: '0.82rem', padding: '4px 8px' }}
                  placeholder="Search in conversation..."
                  value={headerSearchQuery}
                  autoFocus
                  onChange={(e) => {
                    setHeaderSearchQuery(e.target.value);
                    setSearchMatchIdx(0);
                  }}
                />
                {headerSearchQuery.trim() && (
                  <span style={{ fontSize: '0.74rem', color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>
                    {searchMatches.length === 0 ? '0 results' : `${(searchMatchIdx % searchMatches.length) + 1} / ${searchMatches.length}`}
                  </span>
                )}
                <button
                  type="button"
                  className="btn btn-sm"
                  style={{ padding: '2px 5px' }}
                  disabled={searchMatches.length === 0}
                  onClick={() => {
                    const nextIdx = (searchMatchIdx - 1 + searchMatches.length) % searchMatches.length;
                    setSearchMatchIdx(nextIdx);
                    jumpToMessage(searchMatches[nextIdx]);
                  }}
                  title="Previous match"
                >
                  <ChevronUp size={13} />
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  style={{ padding: '2px 5px' }}
                  disabled={searchMatches.length === 0}
                  onClick={() => {
                    const nextIdx = (searchMatchIdx + 1) % searchMatches.length;
                    setSearchMatchIdx(nextIdx);
                    jumpToMessage(searchMatches[nextIdx]);
                  }}
                  title="Next match"
                >
                  <ChevronDown size={13} />
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  style={{ padding: '2px 6px' }}
                  onClick={() => {
                    setShowHeaderSearch(false);
                    setHeaderSearchQuery('');
                  }}
                  title="Close search"
                >
                  <X size={13} />
                </button>
              </div>
            )}

            {/* Starred Filter Banner */}
            {showStarredOnly && (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '6px 10px',
                  marginBottom: 8,
                  borderRadius: 9,
                  background: 'rgba(251, 191, 36, 0.12)',
                  border: '1px solid rgba(251, 191, 36, 0.4)',
                  fontSize: '0.78rem',
                }}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: '#fbbf24', fontWeight: 600 }}>
                  <Star size={13} fill="#fbbf24" /> Showing Starred Messages ({displayedMessages.length})
                </span>
                <button type="button" className="btn btn-sm" style={{ padding: '2px 8px', fontSize: '0.72rem' }} onClick={() => setShowStarredOnly(false)}>
                  Show All
                </button>
              </div>
            )}

            {/* Group / Contact Info Panel */}
            {showChatInfoPanel && (
              <div
                style={{
                  padding: '10px 12px',
                  marginBottom: 8,
                  borderRadius: 10,
                  background: 'var(--bg-card)',
                  border: '1px solid var(--border-strong)',
                  fontSize: '0.8rem',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                  <strong style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    <Info size={14} color="var(--accent)" />
                    {activeChannel === 'group'
                      ? `Group Chat (${members.length} members)`
                      : activePrivateGroup
                        ? `${activePrivateGroup.name} · Private Group`
                        : `Direct Chat · ${activeChannel}`}
                  </strong>
                  <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                    {activePrivateGroup && (
                      <button
                        type="button"
                        className="btn btn-sm"
                        style={{ padding: '2px 8px', fontSize: '0.72rem', gap: 4 }}
                        onClick={() => {
                          setShowChatInfoPanel(false);
                          setShowAddMembersPanel(true);
                          setAddMembersError(null);
                          setMembersToAdd([]);
                        }}
                      >
                        <UserPlus size={12} /> Add member
                      </button>
                    )}
                    <button type="button" className="btn btn-sm" style={{ padding: '2px 6px' }} onClick={() => setShowChatInfoPanel(false)}>
                      <X size={13} />
                    </button>
                  </div>
                </div>
                <div style={{ color: 'var(--text-muted)', fontSize: '0.76rem', display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  {activePrivateGroup
                    ? activePrivateGroup.members.map((m) => {
                        const canManageMembers =
                          myRole === 'admin' ||
                          activePrivateGroup.created_by.toLowerCase() === auth.memberName.toLowerCase();
                        const isGroupCreator =
                          m.toLowerCase() === activePrivateGroup.created_by.toLowerCase();
                        const canRemoveThis = canManageMembers && !isGroupCreator && m.toLowerCase() !== auth.memberName.toLowerCase();
                        return (
                          <span
                            key={m}
                            className="count-pill"
                            style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}
                          >
                            <span>{m}{isGroupCreator ? ' (Creator)' : ''}</span>
                            {canRemoveThis && (
                              <button
                                type="button"
                                onClick={() => handleRemoveMemberFromGroup(m)}
                                title={`Remove ${m} from ${activePrivateGroup.name}`}
                                style={{
                                  border: 'none',
                                  background: 'transparent',
                                  color: '#f87171',
                                  cursor: 'pointer',
                                  padding: 0,
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                }}
                              >
                                <X size={12} />
                              </button>
                            )}
                          </span>
                        );
                      })
                    : activeChannel === 'group'
                      ? members.map((m) => (
                          <span key={m.member_name} className="count-pill">{m.member_name}</span>
                        ))
                      : <span>Only you and {activeChannel} can see these messages.</span>}
                </div>
              </div>
            )}

            {/* Add Members to Private Group Panel */}
            {showAddMembersPanel && activePrivateGroup && (
              <form
                onSubmit={handleAddMembersToGroup}
                style={{
                  padding: '10px 12px',
                  marginBottom: 8,
                  borderRadius: 10,
                  background: 'var(--bg-card)',
                  border: '1px solid var(--border-strong)',
                  fontSize: '0.8rem',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 8,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <strong style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    <UserPlus size={14} color="var(--accent)" />
                    Add members to {activePrivateGroup.name}
                  </strong>
                  <button
                    type="button"
                    className="btn btn-sm"
                    style={{ padding: '2px 6px' }}
                    onClick={() => setShowAddMembersPanel(false)}
                  >
                    <X size={13} />
                  </button>
                </div>

                {availableMembersToAdd.length === 0 ? (
                  <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>
                    All room members are already in this private group.
                  </div>
                ) : (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                    {availableMembersToAdd.map((name) => (
                      <label
                        key={name}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 6,
                          fontSize: '0.78rem',
                          padding: '4px 8px',
                          borderRadius: 8,
                          background: 'var(--bg-elevated)',
                          border: '1px solid var(--border)',
                          cursor: 'pointer',
                        }}
                      >
                        <input
                          type="checkbox"
                          checked={membersToAdd.includes(name)}
                          onChange={() => toggleMemberToAdd(name)}
                        />
                        <span>{name}</span>
                      </label>
                    ))}
                  </div>
                )}

                {availableMembersToAdd.length > 0 && (
                  <>
                    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, paddingTop: 2 }}>
                      <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)', display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                        <History size={13} /> Share group history:
                      </span>
                      <select
                        className="input"
                        style={{ width: 'auto', fontSize: '0.76rem', padding: '4px 8px' }}
                        value={addHistoryPreset}
                        onChange={(e) => setAddHistoryPreset(e.target.value as typeof addHistoryPreset)}
                      >
                        <option value="none">No past history (new messages only)</option>
                        <option value="beginning">From beginning (All messages)</option>
                        <option value="24h">Last 24 hours</option>
                        <option value="7d">Last 7 days</option>
                        <option value="30d">Last 30 days</option>
                        <option value="custom">Custom date & time...</option>
                      </select>
                      {addHistoryPreset === 'custom' && (
                        <input
                          type="datetime-local"
                          className="input"
                          style={{ width: 'auto', fontSize: '0.76rem', padding: '4px 8px' }}
                          value={addHistoryCustomDate}
                          onChange={(e) => setAddHistoryCustomDate(e.target.value)}
                        />
                      )}
                    </div>
                    {addHistoryPreset !== 'none' && (() => {
                      const { from } = resolveHistoryRange(addHistoryPreset, addHistoryCustomDate);
                      if (from === null) return null;
                      const count = visibleMessages.filter((m) => (m.created_at || 0) >= from).length;
                      return (
                        <div style={{ fontSize: '0.73rem', color: 'var(--accent-text)' }}>
                          {count} message(s) in this timeframe will be shared.
                        </div>
                      );
                    })()}
                  </>
                )}

                {addMembersError && (
                  <div style={{ fontSize: '0.74rem', color: '#f87171' }}>{addMembersError}</div>
                )}

                {availableMembersToAdd.length > 0 && (
                  <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6 }}>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => setShowAddMembersPanel(false)}
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      className="btn btn-sm btn-primary"
                      disabled={addingMembers}
                    >
                      {addingMembers ? 'Adding...' : 'Add Selected'}
                    </button>
                  </div>
                )}
              </form>
            )}

            {/* Send Group History Panel (Common Group Chat & Private Groups) */}
            {showShareHistoryPanel && (activeChannel === 'group' || Boolean(activePrivateGroup)) && (
              <form
                onSubmit={handleShareGroupHistory}
                style={{
                  padding: '10px 12px',
                  marginBottom: 8,
                  borderRadius: 10,
                  background: 'var(--bg-card)',
                  border: '1px solid var(--border-strong)',
                  fontSize: '0.8rem',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 8,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <strong style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    <History size={14} color="var(--accent)" />
                    Send Group History ({activePrivateGroup ? activePrivateGroup.name : 'Group Chat'})
                  </strong>
                  <button
                    type="button"
                    className="btn btn-sm"
                    style={{ padding: '2px 6px' }}
                    onClick={() => setShowShareHistoryPanel(false)}
                  >
                    <X size={13} />
                  </button>
                </div>

                {shareHistoryCandidates.length === 0 ? (
                  <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>
                    No other members in this group yet.
                  </div>
                ) : (
                  <>
                    <div style={{ fontSize: '0.74rem', color: 'var(--text-muted)' }}>Select member(s) to share history with:</div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                      {shareHistoryCandidates.map((name) => (
                        <label
                          key={name}
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 6,
                            fontSize: '0.78rem',
                            padding: '4px 8px',
                            borderRadius: 8,
                            background: 'var(--bg-elevated)',
                            border: '1px solid var(--border)',
                            cursor: 'pointer',
                          }}
                        >
                          <input
                            type="checkbox"
                            checked={shareHistoryTargets.includes(name)}
                            onChange={() => toggleShareHistoryTarget(name)}
                          />
                          <span>{name}</span>
                        </label>
                      ))}
                    </div>

                    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                      <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>History timeframe:</span>
                      <select
                        className="input"
                        style={{ width: 'auto', fontSize: '0.76rem', padding: '4px 8px' }}
                        value={shareHistoryPreset}
                        onChange={(e) => setShareHistoryPreset(e.target.value as typeof shareHistoryPreset)}
                      >
                        <option value="beginning">From beginning (All history)</option>
                        <option value="24h">Last 24 hours</option>
                        <option value="7d">Last 7 days</option>
                        <option value="30d">Last 30 days</option>
                        <option value="custom">Custom date & time...</option>
                      </select>
                      {shareHistoryPreset === 'custom' && (
                        <input
                          type="datetime-local"
                          className="input"
                          style={{ width: 'auto', fontSize: '0.76rem', padding: '4px 8px' }}
                          value={shareHistoryCustomDate}
                          onChange={(e) => setShareHistoryCustomDate(e.target.value)}
                        />
                      )}
                    </div>

                    {(() => {
                      const { from } = resolveHistoryRange(shareHistoryPreset, shareHistoryCustomDate);
                      if (from === null) return null;
                      const count = visibleMessages.filter((m) => (m.created_at || 0) >= from).length;
                      return (
                        <div style={{ fontSize: '0.73rem', color: 'var(--accent-text)' }}>
                          {count} message(s) in this timeframe will be shared.
                        </div>
                      );
                    })()}
                  </>
                )}

                {shareHistoryError && (
                  <div style={{ fontSize: '0.74rem', color: '#f87171' }}>{shareHistoryError}</div>
                )}

                {shareHistoryCandidates.length > 0 && (
                  <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6 }}>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => setShowShareHistoryPanel(false)}
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      className="btn btn-sm btn-primary"
                      disabled={sharingHistory}
                    >
                      {sharingHistory ? 'Sharing...' : 'Send History'}
                    </button>
                  </div>
                )}
              </form>
            )}
            {/* Visible Hold Banner (ONLY shown if notify_member is enabled; silent holds show nothing) */}
            {myNotifiedHold && (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  padding: '7px 12px',
                  marginBottom: 8,
                  borderRadius: 10,
                  background: 'rgba(245, 158, 11, 0.14)',
                  border: '1px solid rgba(245, 158, 11, 0.4)',
                  color: '#fbbf24',
                  fontSize: '0.78rem',
                  fontWeight: 600,
                }}
              >
                <PauseCircle size={14} style={{ flexShrink: 0 }} />
                <span>
                  You are currently on hold in this group
                  {myNotifiedHold.hold_until
                    ? ` until ${new Date(myNotifiedHold.hold_until).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}`
                    : ' until unheld by Admin'}
                  .
                </span>
              </div>
            )}

            {/* Member Hold Management Panel (Common Group & Private Groups) */}
            {showHoldPanel && (activeChannel === 'group' || Boolean(activePrivateGroup)) && (
              <div
                style={{
                  padding: '10px 12px',
                  marginBottom: 8,
                  borderRadius: 12,
                  background: 'var(--bg-card)',
                  border: '1px solid var(--border-strong)',
                  fontSize: '0.8rem',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 10,
                  maxHeight: 300,
                  overflowY: 'auto',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <strong style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    <PauseCircle size={14} color="#f59e0b" />
                    Member Hold ({activePrivateGroup ? activePrivateGroup.name : 'Group Chat'})
                  </strong>
                  <button
                    type="button"
                    className="btn btn-sm"
                    style={{ padding: '2px 6px' }}
                    onClick={() => setShowHoldPanel(false)}
                  >
                    <X size={13} />
                  </button>
                </div>

                {/* Place Hold / Request Hold Form */}
                <form
                  onSubmit={handlePlaceOrRequestHold}
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 8,
                    padding: 8,
                    borderRadius: 10,
                    background: 'var(--bg-elevated)',
                    border: '1px solid var(--border)',
                  }}
                >
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                    <select
                      className="input"
                      style={{ flex: 1, minWidth: 130, fontSize: '0.76rem', padding: '4px 8px' }}
                      value={holdTarget || holdCandidates[0] || ''}
                      onChange={(e) => setHoldTarget(e.target.value)}
                    >
                      {holdCandidates.length === 0 && <option value="">No eligible members</option>}
                      {holdCandidates.map((m) => (
                        <option key={m} value={m}>
                          {m}
                        </option>
                      ))}
                    </select>
                    <select
                      className="input"
                      style={{ width: 'auto', fontSize: '0.76rem', padding: '4px 8px' }}
                      value={holdDurationPreset}
                      onChange={(e) => setHoldDurationPreset(e.target.value as typeof holdDurationPreset)}
                    >
                      <option value="15m">15 minutes</option>
                      <option value="1h">1 hour</option>
                      <option value="6h">6 hours</option>
                      <option value="24h">24 hours</option>
                      <option value="manual">Manual (Until Unheld)</option>
                      <option value="custom">Custom Date & Time...</option>
                    </select>
                    {holdDurationPreset === 'custom' && (
                      <input
                        type="datetime-local"
                        className="input"
                        style={{ width: 'auto', fontSize: '0.75rem', padding: '4px 8px' }}
                        value={holdCustomUntil}
                        onChange={(e) => setHoldCustomUntil(e.target.value)}
                      />
                    )}
                  </div>

                  <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                    <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: '0.74rem', color: 'var(--text-muted)', cursor: 'pointer' }}>
                      <input
                        type="checkbox"
                        checked={holdNotifyMember}
                        onChange={(e) => setHoldNotifyMember(e.target.checked)}
                      />
                      <span>Notify member that they are on hold (unchecked = silent hold)</span>
                    </label>
                    <button
                      type="submit"
                      className="btn btn-sm btn-primary"
                      disabled={holdSubmitting || holdCandidates.length === 0}
                    >
                      {holdSubmitting ? 'Saving...' : canManageHolds ? 'Put on Hold' : 'Request Hold'}
                    </button>
                  </div>
                  {holdError && <div style={{ fontSize: '0.73rem', color: '#f87171' }}>{holdError}</div>}
                </form>

                {/* Pending Hold Requests */}
                {pendingChannelHolds.length > 0 && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                    <div style={{ fontSize: '0.72rem', fontWeight: 700, color: '#fbbf24' }}>
                      Pending Hold Requests ({pendingChannelHolds.length})
                    </div>
                    {pendingChannelHolds.map((h) => (
                      <div
                        key={h.id}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 8,
                          padding: '6px 8px',
                          borderRadius: 8,
                          background: 'rgba(245, 158, 11, 0.08)',
                          border: '1px solid rgba(245, 158, 11, 0.3)',
                          fontSize: '0.75rem',
                        }}
                      >
                        <div>
                          <strong>{h.member_name}</strong> · requested by {h.placed_by}
                          <span style={{ color: 'var(--text-muted)', marginLeft: 6 }}>
                            ({h.notify_member ? 'Notified' : 'Silent'})
                          </span>
                        </div>
                        {canManageHolds ? (
                          <div style={{ display: 'flex', gap: 4 }}>
                            <button
                              type="button"
                              className="btn btn-sm btn-primary"
                              style={{ padding: '2px 8px', fontSize: '0.72rem' }}
                              onClick={async () => {
                                const updated = await api.approveHold(roomCode, h.id, auth);
                                onHoldUpdated?.(updated);
                              }}
                            >
                              Approve
                            </button>
                            <button
                              type="button"
                              className="btn btn-sm btn-danger"
                              style={{ padding: '2px 8px', fontSize: '0.72rem' }}
                              onClick={async () => {
                                const updated = await api.rejectHold(roomCode, h.id, auth);
                                onHoldUpdated?.(updated);
                              }}
                            >
                              Reject
                            </button>
                          </div>
                        ) : (
                          <span className="count-pill" style={{ fontSize: '0.68rem' }}>Pending approval</span>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                {/* Active Holds (Admin / Creator) */}
                {canManageHolds && activeChannelHolds.length > 0 && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    <div style={{ fontSize: '0.72rem', fontWeight: 700, color: 'var(--text-muted)' }}>
                      Active Holds ({activeChannelHolds.length})
                    </div>
                    {activeChannelHolds.map((h) => (
                      <div
                        key={h.id}
                        style={{
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 6,
                          padding: '6px 8px',
                          borderRadius: 8,
                          background: 'var(--bg-elevated)',
                          border: '1px solid var(--border)',
                          fontSize: '0.75rem',
                        }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                          <div>
                            <strong>{h.member_name}</strong> ·{' '}
                            <span style={{ color: 'var(--text-muted)' }}>
                              {h.notify_member ? 'Notified' : 'Silent'} ·{' '}
                              {h.hold_until
                                ? `Until ${new Date(h.hold_until).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}`
                                : 'Manual'}
                            </span>
                          </div>
                          <button
                            type="button"
                            className="btn btn-sm"
                            style={{ padding: '2px 8px', fontSize: '0.72rem' }}
                            onClick={() => setUnholdChoiceHoldId((curr) => (curr === h.id ? null : h.id))}
                          >
                            Unhold
                          </button>
                        </div>
                        {unholdChoiceHoldId === h.id && (
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, paddingTop: 4, borderTop: '1px solid var(--border)' }}>
                            <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)', width: '100%' }}>
                              Share missed history from this hold?
                            </span>
                            <button
                              type="button"
                              className="btn btn-sm"
                              style={{ fontSize: '0.7rem', padding: '3px 7px' }}
                              onClick={async () => {
                                const updated = await api.unholdMember(roomCode, h.id, { shareChat: false, shareMedia: false }, auth);
                                onHoldUpdated?.(updated);
                                setUnholdChoiceHoldId(null);
                              }}
                            >
                              Don&apos;t Share
                            </button>
                            <button
                              type="button"
                              className="btn btn-sm"
                              style={{ fontSize: '0.7rem', padding: '3px 7px' }}
                              onClick={async () => {
                                const updated = await api.unholdMember(roomCode, h.id, { shareChat: true, shareMedia: false }, auth);
                                onHoldUpdated?.(updated);
                                setUnholdChoiceHoldId(null);
                              }}
                            >
                              Share Chat
                            </button>
                            {activeChannel === 'group' && (
                              <>
                                <button
                                  type="button"
                                  className="btn btn-sm"
                                  style={{ fontSize: '0.7rem', padding: '3px 7px' }}
                                  onClick={async () => {
                                    const updated = await api.unholdMember(roomCode, h.id, { shareChat: false, shareMedia: true }, auth);
                                    onHoldUpdated?.(updated);
                                    setUnholdChoiceHoldId(null);
                                  }}
                                >
                                  Share Media
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-sm btn-primary"
                                  style={{ fontSize: '0.7rem', padding: '3px 7px' }}
                                  onClick={async () => {
                                    const updated = await api.unholdMember(roomCode, h.id, { shareChat: true, shareMedia: true }, auth);
                                    onHoldUpdated?.(updated);
                                    setUnholdChoiceHoldId(null);
                                  }}
                                >
                                  Share Both
                                </button>
                              </>
                            )}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                {/* Ended Holds (Allow sharing missed chat/media later) */}
                {canManageHolds && endedChannelHolds.length > 0 && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                    <div style={{ fontSize: '0.72rem', fontWeight: 700, color: 'var(--text-muted)' }}>
                      Recent Ended Holds
                    </div>
                    {endedChannelHolds.map((h) => (
                      <div
                        key={h.id}
                        style={{
                          display: 'flex',
                          flexWrap: 'wrap',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 6,
                          padding: '5px 8px',
                          borderRadius: 8,
                          background: 'var(--bg-elevated)',
                          border: '1px solid var(--border)',
                          fontSize: '0.73rem',
                        }}
                      >
                        <span>
                          <strong>{h.member_name}</strong> · ended{' '}
                          {h.ended_at ? new Date(h.ended_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ''}
                        </span>
                        <div style={{ display: 'flex', gap: 4 }}>
                          {!h.share_chat_after ? (
                            <button
                              type="button"
                              className="btn btn-sm"
                              style={{ fontSize: '0.68rem', padding: '2px 6px' }}
                              onClick={async () => {
                                const updated = await api.shareHoldHistory(roomCode, h.id, { shareChat: true }, auth);
                                onHoldUpdated?.(updated);
                              }}
                            >
                              + Share Chat
                            </button>
                          ) : (
                            <span className="count-pill" style={{ fontSize: '0.66rem' }}>Chat Shared</span>
                          )}
                          {activeChannel === 'group' &&
                            (!h.share_media_after ? (
                              <button
                                type="button"
                                className="btn btn-sm"
                                style={{ fontSize: '0.68rem', padding: '2px 6px' }}
                                onClick={async () => {
                                  const updated = await api.shareHoldHistory(roomCode, h.id, { shareMedia: true }, auth);
                                  onHoldUpdated?.(updated);
                                }}
                              >
                                + Share Media
                              </button>
                            ) : (
                              <span className="count-pill" style={{ fontSize: '0.66rem' }}>Media Shared</span>
                            ))}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Pinned Message Banner (supports multiple pinned messages + click to jump) */}
            {activePinned && (
              <div
                onClick={() => jumpToMessage(activePinned.id)}
                title="Click to jump to pinned message"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                  padding: '7px 10px',
                  marginBottom: 8,
                  borderRadius: 9,
                  background: 'var(--accent-soft)',
                  border: '1px solid var(--accent)',
                  fontSize: '0.78rem',
                  cursor: 'pointer',
                }}
              >
                <span style={{ display: 'flex', alignItems: 'center', gap: 6, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1 }}>
                  <Pin size={13} color="var(--accent)" />
                  {pinnedMessages.length > 1 && (
                    <span className="count-pill" style={{ fontSize: '0.68rem', padding: '1px 6px' }}>
                      {safePinnedIdx + 1}/{pinnedMessages.length}
                    </span>
                  )}
                  <strong>{activePinned.sender}:</strong>
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {activePinned.body || activePinned.msg_type || 'Media'}
                  </span>
                </span>
                <div style={{ display: 'flex', alignItems: 'center', gap: 4 }} onClick={(e) => e.stopPropagation()}>
                  {pinnedMessages.length > 1 && (
                    <>
                      <button
                        type="button"
                        className="btn btn-sm"
                        style={{ padding: '2px 5px' }}
                        title="Previous pinned message"
                        onClick={() => setPinnedIdx((i) => (i - 1 + pinnedMessages.length) % pinnedMessages.length)}
                      >
                        <ChevronLeft size={13} />
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm"
                        style={{ padding: '2px 5px' }}
                        title="Next pinned message"
                        onClick={() => setPinnedIdx((i) => (i + 1) % pinnedMessages.length)}
                      >
                        <ChevronRight size={13} />
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    className="btn btn-sm"
                    style={{ padding: '2px 7px', fontSize: '0.7rem' }}
                    onClick={() => api.togglePinMessage(roomCode, activePinned.id, auth)}
                  >
                    Unpin
                  </button>
                </div>
              </div>
            )}

            <div className="chat-messages-canvas">
              {displayedMessages.length === 0 && (
                <div style={{ margin: 'auto', textAlign: 'center', color: 'var(--text-muted)', fontSize: '0.86rem', maxWidth: 320, lineHeight: 1.5 }}>
                  {showStarredOnly
                    ? 'No starred messages in this conversation.'
                    : activeChannel === 'group'
                      ? 'No group messages yet. Send a message, emoji, GIF, sticker, or voice note!'
                      : activePrivateGroup
                        ? `No messages in ${activePrivateGroup.name} yet. Only group members and Room Admin can see this.`
                        : `Start a private conversation with ${activeChannel}. Only you two can see this.`}
                </div>
              )}
              {displayedMessages.map((m, idx) => {
                const msgDateStr = new Date(m.created_at).toDateString();
                const prevDateStr = idx > 0 ? new Date(displayedMessages[idx - 1].created_at).toDateString() : null;
                const showDateDivider = idx === 0 || msgDateStr !== prevDateStr;
                const todayStr = new Date().toDateString();
                const yestStr = new Date(Date.now() - 86400000).toDateString();
                const dateLabel =
                  msgDateStr === todayStr
                    ? 'Today'
                    : msgDateStr === yestStr
                      ? 'Yesterday'
                      : new Date(m.created_at).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' });
                const isMe = m.sender.toLowerCase() === auth.memberName.toLowerCase();
                const reactionsMap = parseReactions(m.reactions);
                const reactionEntries = Object.entries(reactionsMap).filter(([, arr]) => arr.length > 0);
                const isStarred = parseList(m.starred_by).some((u) => u.toLowerCase() === auth.memberName.toLowerCase());

                let parsedSticker: StickerItem | null = null;
                if (m.msg_type === 'sticker' && m.media_url) {
                  try { parsedSticker = JSON.parse(m.media_url); } catch {}
                }

                const openContextMenu = (e: React.MouseEvent) => {
                  e.stopPropagation();
                  e.preventDefault();
                  setMenuMsgId((curr) => (curr === m.id ? null : m.id));
                };

                const isHighlighted = highlightedMsgId === m.id;

                return (
                  <Fragment key={m.id}>
                    {showDateDivider && <div className="chat-date-divider">{dateLabel}</div>}
                    {(() => {
                if (m.msg_type === 'call') {
                  const isMissed = /missed|declined/i.test(m.body || '');
                  const isVideo = /video/i.test(m.body || '');
                  return (
                    <div
                      key={m.id}
                      style={{
                        alignSelf: 'center',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 8,
                        padding: '6px 14px',
                        borderRadius: 999,
                        background: 'var(--bg-card)',
                        border: '1px solid var(--border)',
                        fontSize: '0.78rem',
                        color: 'var(--text)',
                      }}
                    >
                      {isVideo ? (
                        <Video size={14} color={isMissed ? '#ef4444' : '#22c55e'} />
                      ) : isMissed ? (
                        <PhoneMissed size={14} color="#ef4444" />
                      ) : (
                        <Phone size={14} color="#22c55e" />
                      )}
                      <span>
                        <strong>{m.sender}</strong> · {m.body}
                      </span>
                      <span style={{ color: 'var(--text-muted)', fontSize: '0.7rem' }}>
                        {new Date(m.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                      </span>
                    </div>
                  );
                }

                if (m.msg_type === 'system') {
                  return (
                    <div
                      key={m.id}
                      style={{
                        alignSelf: 'center',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 7,
                        padding: '5px 13px',
                        borderRadius: 999,
                        background: 'var(--bg-card)',
                        border: '1px solid var(--border)',
                        fontSize: '0.75rem',
                        color: 'var(--text-muted)',
                        textAlign: 'center',
                        maxWidth: '90%',
                      }}
                    >
                      <History size={13} color="var(--accent)" style={{ flexShrink: 0 }} />
                      <span>{m.body}</span>
                    </div>
                  );
                }

                if (m.msg_type === 'sticker' && parsedSticker) {
                  return (
                    <div
                      key={m.id}
                      ref={(el) => { messageRefs.current[m.id] = el; }}
                      onClick={openContextMenu}
                      onContextMenu={openContextMenu}
                      style={{
                        alignSelf: isMe ? 'flex-end' : 'flex-start',
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: isMe ? 'flex-end' : 'flex-start',
                        cursor: 'pointer',
                        borderRadius: 18,
                        boxShadow: isHighlighted ? '0 0 0 3px #f59e0b' : undefined,
                        transition: 'box-shadow 0.25s ease',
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
                      {reactionEntries.length > 0 && (
                        <div style={{ display: 'flex', gap: 4, marginTop: 3 }}>
                          {reactionEntries.map(([em, users]) => (
                            <span key={em} className="count-pill" style={{ fontSize: '0.72rem' }}>
                              {em} {users.length > 1 ? users.length : ''}
                            </span>
                          ))}
                        </div>
                      )}
                      <div style={{ fontSize: '0.68rem', color: 'var(--text-muted)', marginTop: 3, display: 'flex', alignItems: 'center', gap: 4 }}>
                        {isStarred && <Star size={11} color="#fbbf24" fill="#fbbf24" />}
                        <span>{new Date(m.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                        {isMe && <MessageTicks message={m} myName={auth.memberName} lightBg />}
                      </div>
                    </div>
                  );
                }

                return (
                  <div
                    key={m.id}
                    ref={(el) => { messageRefs.current[m.id] = el; }}
                    onClick={openContextMenu}
                    onContextMenu={openContextMenu}
                    style={{
                      alignSelf: isMe ? 'flex-end' : 'flex-start',
                      maxWidth: '82%',
                      minWidth: 0,
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: isMe ? 'flex-end' : 'flex-start',
                      cursor: 'pointer',
                      borderRadius: 12,
                      boxShadow: isHighlighted ? '0 0 0 3px #f59e0b' : undefined,
                      transition: 'box-shadow 0.25s ease',
                    }}
                  >
                    <div
                      style={{
                        maxWidth: '100%',
                        minWidth: 0,
                        overflowWrap: 'anywhere',
                        wordBreak: 'break-word',
                        background: isMe ? 'linear-gradient(135deg, var(--accent), #4f46e5)' : 'var(--bg-elevated)',
                        color: isMe ? '#fff' : 'var(--text)',
                        border: isMe ? 'none' : '1px solid var(--border-strong)',
                        borderRadius: isMe ? '14px 14px 4px 14px' : '14px 14px 14px 4px',
                        boxShadow: isMe ? '0 4px 14px rgba(99, 102, 241, 0.24)' : '0 2px 10px rgba(0, 0, 0, 0.16)',
                        padding: m.msg_type === 'gif' || m.msg_type === 'image' || m.msg_type === 'video' ? '6px' : '8px 12px',
                        fontSize: '0.88rem',
                      }}
                    >
                      {!isMe && (
                        <div style={{ fontSize: '0.72rem', fontWeight: 600, color: 'var(--accent-text)', marginBottom: 3, padding: m.msg_type === 'gif' || m.msg_type === 'image' || m.msg_type === 'video' ? '0 4px' : 0 }}>
                          {m.sender}
                        </div>
                      )}

                      {m.reply_to_sender && (
                        <div
                          style={{
                            borderLeft: '3px solid rgba(255,255,255,0.65)',
                            background: isMe ? 'rgba(0,0,0,0.18)' : 'var(--bg-hover)',
                            borderRadius: 6,
                            padding: '4px 8px',
                            marginBottom: 6,
                            fontSize: '0.75rem',
                          }}
                        >
                          <div style={{ fontWeight: 700 }}>{m.reply_to_sender}</div>
                          <div style={{ opacity: 0.85, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 220 }}>
                            {m.reply_to_body}
                          </div>
                        </div>
                      )}

                      {(() => {
                        const refItems = parseRefItems(m.ref_item);
                        if (refItems.length === 0) return null;
                        return (
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginBottom: 6 }}>
                            {refItems.map((refItem) => {
                              const kind = resolveRefKind(refItem);
                              return (
                              <button
                                key={refItem.id}
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onOpenMediaRef?.(refItem.id);
                                }}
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
                                    style={{ width: 38, height: 38, borderRadius: 6, objectFit: 'cover', flexShrink: 0 }}
                                  />
                                ) : (
                                  <div
                                    style={{
                                      width: 38,
                                      height: 38,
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
                                      <Film size={17} />
                                    ) : kind === 'audio' ? (
                                      <Music size={17} />
                                    ) : (
                                      <FileText size={17} />
                                    )}
                                  </div>
                                )}
                                <div style={{ minWidth: 0, flex: 1 }}>
                                  <div
                                    style={{
                                      fontWeight: 600,
                                      fontSize: '0.78rem',
                                      overflow: 'hidden',
                                      textOverflow: 'ellipsis',
                                      whiteSpace: 'nowrap',
                                    }}
                                  >
                                    {refItem.title}
                                  </div>
                                  <div style={{ fontSize: '0.68rem', opacity: 0.82, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                                    <ExternalLink size={10} /> Open media
                                  </div>
                                </div>
                              </button>
                              );
                            })}
                          </div>
                        );
                      })()}

                      {(m.msg_type === 'gif' || m.msg_type === 'image') && m.media_url ? (
                        <img
                          src={m.media_url}
                          alt={m.body || 'Image'}
                          style={{ maxWidth: 250, maxHeight: 210, borderRadius: 8, display: 'block' }}
                        />
                      ) : m.msg_type === 'video' && m.media_url ? (
                        <div
                          onClick={(e) => e.stopPropagation()}
                          style={{
                            minWidth: 220,
                            maxWidth: 320,
                            borderRadius: 10,
                            overflow: 'hidden',
                            background: '#05070d',
                            border: '1px solid rgba(255,255,255,0.14)',
                          }}
                        >
                          <div
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              gap: 8,
                              padding: '5px 9px',
                              background: 'rgba(255,255,255,0.06)',
                              fontSize: '0.73rem',
                              color: '#e2e8f0',
                            }}
                          >
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, minWidth: 0 }}>
                              <Film size={12} color="#a5b4fc" style={{ flexShrink: 0 }} />
                              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontWeight: 600 }}>
                                {m.body || 'Video'}
                              </span>
                            </span>
                            <a
                              href={m.media_url}
                              download={m.body || 'video'}
                              style={{ color: '#cbd5e1', display: 'inline-flex', alignItems: 'center', flexShrink: 0 }}
                              title="Download video"
                            >
                              <Download size={13} />
                            </a>
                          </div>
                          <video
                            src={m.media_url}
                            controls
                            playsInline
                            style={{ width: '100%', maxHeight: 260, display: 'block', background: '#000' }}
                          />
                        </div>
                      ) : m.msg_type === 'audio' && m.media_url ? (
                        <ChatAudioPlayer src={m.media_url} title={m.body || 'Voice message'} isMe={isMe} />
                      ) : m.msg_type === 'file' && m.media_url ? (
                        <a
                          href={m.media_url}
                          download={m.body || 'attachment'}
                          onClick={(e) => e.stopPropagation()}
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
                        {Boolean(m.pinned) && <Pin size={10} />}
                        {isStarred && <Star size={10} fill="currentColor" />}
                        <span>{new Date(m.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                        {isMe && <MessageTicks message={m} myName={auth.memberName} />}
                      </div>
                    </div>

                    {reactionEntries.length > 0 && (
                      <div style={{ display: 'flex', gap: 4, marginTop: 3 }}>
                        {reactionEntries.map(([em, users]) => (
                          <button
                            key={em}
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              api.reactToMessage(roomCode, m.id, em, auth);
                            }}
                            className="count-pill"
                            title={users.join(', ')}
                            style={{ border: '1px solid var(--border)', fontSize: '0.72rem' }}
                          >
                            {em} {users.length > 1 ? users.length : ''}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                );
                    })()}
                  </Fragment>
                );
              })}
              <div ref={bottomRef} />
            </div>

            {/* WhatsApp-style Message Action Menu */}
            {activeMenuMsg && (
              <div
                onClick={(e) => e.stopPropagation()}
                style={{
                  position: 'absolute',
                  right: 12,
                  bottom: 64,
                  zIndex: 30,
                  width: 245,
                  background: 'var(--bg-elevated)',
                  border: '1px solid var(--border-strong)',
                  borderRadius: 14,
                  boxShadow: '0 16px 40px rgba(0,0,0,0.5)',
                  padding: 8,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 4,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', padding: '4px 6px 8px', borderBottom: '1px solid var(--border)' }}>
                  {QUICK_REACTIONS.map((em) => (
                    <button
                      key={em}
                      type="button"
                      onClick={() => {
                        api.reactToMessage(roomCode, activeMenuMsg.id, em, auth);
                        setMenuMsgId(null);
                      }}
                      style={{
                        background: 'transparent',
                        border: 'none',
                        fontSize: '1.25rem',
                        padding: 2,
                      }}
                    >
                      {em}
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  className="nav-item"
                  onClick={() => {
                    setInfoMsg(activeMenuMsg);
                    setMenuMsgId(null);
                  }}
                >
                  <span className="nav-item-left"><Info size={14} /><span>Message info</span></span>
                </button>
                <button
                  type="button"
                  className="nav-item"
                  onClick={() => {
                    setReplyTo({
                      id: activeMenuMsg.id,
                      sender: activeMenuMsg.sender,
                      body: activeMenuMsg.body || activeMenuMsg.msg_type || 'Media',
                    });
                    setMenuMsgId(null);
                    setTimeout(() => inputRef.current?.focus(), 0);
                  }}
                >
                  <span className="nav-item-left"><Reply size={14} /><span>Reply</span></span>
                </button>
                <button
                  type="button"
                  className="nav-item"
                  onClick={() => {
                    navigator.clipboard.writeText(activeMenuMsg.body || activeMenuMsg.media_url || '');
                    setMenuMsgId(null);
                  }}
                >
                  <span className="nav-item-left"><Copy size={14} /><span>Copy</span></span>
                </button>
                <button
                  type="button"
                  className="nav-item"
                  onClick={() => {
                    setForwardMsg(activeMenuMsg);
                    setMenuMsgId(null);
                  }}
                >
                  <span className="nav-item-left"><Forward size={14} /><span>Forward</span></span>
                </button>
                <button
                  type="button"
                  className="nav-item"
                  onClick={() => {
                    api.togglePinMessage(roomCode, activeMenuMsg.id, auth);
                    setMenuMsgId(null);
                  }}
                >
                  <span className="nav-item-left"><Pin size={14} /><span>{activeMenuMsg.pinned ? 'Unpin' : 'Pin'}</span></span>
                </button>
                <button
                  type="button"
                  className="nav-item"
                  onClick={() => {
                    api.toggleStarMessage(roomCode, activeMenuMsg.id, auth);
                    setMenuMsgId(null);
                  }}
                >
                  <span className="nav-item-left">
                    <Star size={14} />
                    <span>
                      {parseList(activeMenuMsg.starred_by).some((u) => u.toLowerCase() === auth.memberName.toLowerCase())
                        ? 'Unstar'
                        : 'Star'}
                    </span>
                  </span>
                </button>
                {activeMenuMsg.media_url && activeMenuMsg.msg_type !== 'sticker' && (
                  <a
                    href={activeMenuMsg.media_url}
                    download={activeMenuMsg.body || 'download'}
                    className="nav-item"
                    style={{ textDecoration: 'none' }}
                    onClick={() => setMenuMsgId(null)}
                  >
                    <span className="nav-item-left"><Download size={14} /><span>Save as</span></span>
                  </a>
                )}
                {(myRole === 'admin' || activeMenuMsg.sender.toLowerCase() === auth.memberName.toLowerCase()) && (
                  <button
                    type="button"
                    className="nav-item"
                    style={{ color: 'var(--danger)' }}
                    onClick={() => {
                      api.deleteMessage(roomCode, activeMenuMsg.id, auth);
                      setMenuMsgId(null);
                    }}
                  >
                    <span className="nav-item-left"><Trash2 size={14} /><span>Delete</span></span>
                  </button>
                )}
              </div>
            )}

            {/* Message Info Sub-panel */}
            {infoMsg && (() => {
              const liveInfoMsg = messages.find((m) => m.id === infoMsg.id) || infoMsg;
              const readList = parseList(liveInfoMsg.read_by).filter(
                (n) => n.toLowerCase() !== liveInfoMsg.sender.toLowerCase()
              );
              const readTsMap = parseReadTimestamps(liveInfoMsg.read_timestamps);
              const getReadTime = (name: string) => {
                const direct = readTsMap[name];
                if (direct) return direct;
                const foundKey = Object.keys(readTsMap).find((k) => k.toLowerCase() === name.toLowerCase());
                return foundKey ? readTsMap[foundKey] : undefined;
              };
              const formatInfoTime = (ts: number) => {
                const d = new Date(ts);
                const now = new Date();
                const isToday = d.toDateString() === now.toDateString();
                const datePart = isToday
                  ? 'Today'
                  : d.toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' });
                const timePart = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
                return `${datePart}, ${timePart}`;
              };

              return (
                <div
                  onClick={(e) => e.stopPropagation()}
                  style={{
                    marginTop: 8,
                    borderRadius: 12,
                    background: 'var(--bg-elevated)',
                    border: '1px solid var(--border-strong)',
                    boxShadow: '0 10px 28px rgba(0,0,0,0.35)',
                    overflow: 'hidden',
                    fontSize: '0.82rem',
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      padding: '9px 14px',
                      borderBottom: '1px solid var(--border)',
                      background: 'var(--bg-card)',
                      fontWeight: 700,
                    }}
                  >
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                      <Info size={14} color="var(--accent-text)" />
                      Message Info
                    </span>
                    <button type="button" className="btn btn-sm" style={{ padding: '2px 6px' }} onClick={() => setInfoMsg(null)}>
                      <X size={13} />
                    </button>
                  </div>

                  <div style={{ padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: 8 }}>
                    <div style={{ display: 'flex', gap: 6, alignItems: 'baseline' }}>
                      <span style={{ color: 'var(--text-muted)', minWidth: 92 }}>Sent by:</span>
                      <span style={{ fontWeight: 600 }}>
                        {liveInfoMsg.sender}{' '}
                        <span style={{ fontWeight: 400, color: 'var(--text-muted)' }}>
                          ({formatInfoTime(liveInfoMsg.created_at)})
                        </span>
                      </span>
                    </div>

                    <div style={{ display: 'flex', gap: 6, alignItems: 'flex-start' }}>
                      <span style={{ color: 'var(--text-muted)', minWidth: 92 }}>Read By:</span>
                      {readList.length === 0 ? (
                        <span style={{ color: 'var(--text-muted)' }}>Not read yet</span>
                      ) : (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                          {readList.map((reader) => {
                            const ts = getReadTime(reader);
                            return (
                              <span key={reader} style={{ fontWeight: 600 }}>
                                {reader}{' '}
                                <span style={{ fontWeight: 400, color: 'var(--text-muted)' }}>
                                  ({ts ? formatInfoTime(ts) : 'Seen'})
                                </span>
                              </span>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              );
            })()}

            {/* Forward Picker Sub-panel */}
            {forwardMsg && (
              <div
                onClick={(e) => e.stopPropagation()}
                style={{
                  marginTop: 8,
                  padding: 12,
                  borderRadius: 12,
                  background: 'var(--bg-card)',
                  border: '1px solid var(--border-strong)',
                  fontSize: '0.82rem',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 8, fontWeight: 600 }}>
                  <span>Forward message to...</span>
                  <button type="button" className="btn btn-sm" style={{ padding: '2px 6px' }} onClick={() => setForwardMsg(null)}>
                    <X size={13} />
                  </button>
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  <button type="button" className="btn btn-sm btn-primary" onClick={() => handleForwardToChannel('group')}>
                    # Group Chat
                  </button>
                  {chatGroups.map((g) => (
                    <button
                      key={g.id}
                      type="button"
                      className="btn btn-sm"
                      onClick={() => handleForwardToChannel(`group:${g.id}`)}
                    >
                      <Lock size={11} /> {g.name}
                    </button>
                  ))}
                  {peerNames.map((name) => (
                    <button key={name} type="button" className="btn btn-sm" onClick={() => handleForwardToChannel(name)}>
                      {name}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {typingUser && (
              <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)', padding: '4px 0' }}>
                {typingUser} is typing...
              </div>
            )}

            {/* Quoted Reply Preview Bar */}
            {replyTo && (
              <div
                style={{
                  marginTop: 8,
                  padding: '6px 10px',
                  borderRadius: 10,
                  background: 'var(--bg-card)',
                  borderLeft: '3px solid var(--accent)',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  fontSize: '0.78rem',
                }}
              >
                <div style={{ overflow: 'hidden' }}>
                  <div style={{ fontWeight: 700, color: 'var(--accent-text)' }}>Replying to {replyTo.sender}</div>
                  <div style={{ color: 'var(--text-muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 360 }}>
                    {replyTo.body}
                  </div>
                </div>
                <button type="button" className="btn btn-sm" style={{ padding: '2px 6px' }} onClick={() => setReplyTo(null)}>
                  <X size={13} />
                </button>
              </div>
            )}

            {/* Unified WhatsApp-style Emoji / GIF / Sticker / Attachment Tray */}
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
              <form onSubmit={handleSend} className="chat-composer">
                <div className="chat-composer-tools">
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
                </div>
                <input
                  ref={inputRef}
                  className="input chat-composer-input"
                  placeholder={
                    activeChannel === 'group'
                      ? 'Message room... (type @ to mention)'
                      : activePrivateGroup
                        ? `Message ${activePrivateGroup.name}... (type @ to mention)`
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
                  <button type="submit" className="btn btn-primary chat-composer-send" disabled={sending} title="Send message">
                    <Send size={15} />
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn btn-primary chat-composer-send"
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
  );
}
