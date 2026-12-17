import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import {
  Activity,
  Archive,
  Bell,
  BellOff,
  Check,
  Clock,
  Copy,
  CopyCheck,
  Download,
  Edit3,
  FileText,
  Film,
  Folder as FolderIcon,
  FolderPlus,
  Hash,
  Heart,
  Image as ImageIcon,
  Layers,
  LogOut,
  Menu,
  MessageCircle,
  Moon,
  Music,
  Play,
  Search,
  Shield,
  Sparkles,
  Sun,
  Trash2,
  UploadCloud,
  Users,
  WifiOff,
  X,
} from 'lucide-react';
import { api, type AuthContext } from '../lib/api';
import { resizeImageToAvatarDataUrl } from '../lib/avatar';
import { enqueueOfflineUpload, getOfflineQueue, removeOfflineUpload } from '../lib/offlineQueue';
import { getSocket } from '../lib/socket';
import { getDisplayTags } from '../lib/smartTags';
import type { ThemeId } from '../lib/theme';
import type {
  ActivityEntry,
  ChatGroup,
  ChatMessage,
  CloudStatus,
  Comment,
  Folder,
  MediaKind,
  MemberHold,
  MemberRole,
  PresenceMember,
  Room,
  RoomEditRequest,
  RoomItem,
  RoomMember,
  SavedSession,
} from '../types';
import { AdminModal } from './AdminModal';
import { ChatModal } from './ChatModal';
import { MediaCard } from './MediaCard';
import { MediaEditorModal } from './MediaEditorModal';
import { MiniChatWidget } from './MiniChatWidget';
import { Modal } from './Modal';
import { SlideshowModal } from './SlideshowModal';
import { ThemeSwitcher } from './ThemeSwitcher';
import { VoiceCallOverlay, type ActiveCallRequest } from './VoiceCallOverlay';

interface UploadingItem {
  tempId: string;
  file: File;
  kind: MediaKind;
  previewUrl: string | null;
  progress: number;
  status: 'uploading' | 'processing' | 'error';
  error?: string;
  folderId: string | null;
}

function classifyClientFile(file: File): MediaKind {
  if (file.type.startsWith('image/')) return 'image';
  if (file.type.startsWith('video/')) return 'video';
  if (file.type.startsWith('audio/')) return 'audio';
  const ext = file.name.split('.').pop()?.toLowerCase() || '';
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'avif'].includes(ext)) return 'image';
  if (['mp4', 'webm', 'mov', 'mkv', 'avi', 'm4v'].includes(ext)) return 'video';
  if (['mp3', 'wav', 'ogg', 'm4a', 'flac', 'aac', 'wma', 'opus'].includes(ext)) return 'audio';
  return 'file';
}

interface RoomWorkspaceProps {
  session: SavedSession;
  theme: ThemeId;
  onChangeTheme: (theme: ThemeId) => void;
  onLeave: () => void;
  onRoomDeleted: (code: string) => void;
  onRoomMetaUpdated?: (code: string, name: string) => void;
}

function playToneSequence(freqs: number[], durationSec = 0.11, wave: OscillatorType = 'sine') {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AudioCtx();
    freqs.forEach((freq, idx) => {
      const start = ctx.currentTime + idx * (durationSec * 0.85);
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = wave;
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.07, start);
      gain.gain.exponentialRampToValueAtTime(0.001, start + durationSec);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + durationSec);
    });
  } catch {}
}

function playNotificationChime() {
  playToneSequence([660, 880], 0.12, 'sine');
}

function playGroupMessageSound() {
  // Crisp WhatsApp-style double-pop (B5 -> E6), distinct from join/leave
  playToneSequence([987.77, 1318.51], 0.075, 'sine');
}

function playDmMessageSound() {
  // Distinct warm two-tone ping for Private DMs & Private Groups (A5 -> D6)
  playToneSequence([880, 1174.66], 0.085, 'triangle');
}

function playJoinSound() {
  // Bright ascending chime (C5 -> E5 -> G5)
  playToneSequence([523.25, 659.25, 783.99], 0.11, 'sine');
}

function playLeaveSound() {
  // Gentle descending tone (E5 -> C5 -> G4)
  playToneSequence([659.25, 523.25, 392.0], 0.13, 'triangle');
}

export function RoomWorkspace({ session, theme, onChangeTheme, onLeave, onRoomDeleted, onRoomMetaUpdated }: RoomWorkspaceProps) {
  const auth: AuthContext = useMemo(
    () => ({ memberName: session.memberName, passcode: session.passcode }),
    [session.memberName, session.passcode]
  );

  const [room, setRoom] = useState<Room | null>(null);
  const [myRole, setMyRole] = useState<MemberRole>('editor');
  const [roomMembers, setRoomMembers] = useState<RoomMember[]>([]);
  const [cloudStatus, setCloudStatus] = useState<CloudStatus | null>(null);
  const [folders, setFolders] = useState<Folder[]>([]);
  const [items, setItems] = useState<RoomItem[]>([]);
  const [activities, setActivities] = useState<ActivityEntry[]>([]);
  const [onlineMembers, setOnlineMembers] = useState<PresenceMember[]>([]);
  const [selectedFolder, setSelectedFolder] = useState<'all' | 'unfiled' | 'pending' | 'duplicates' | string>('all');
  const [kindFilter, setKindFilter] = useState<'all' | MediaKind>('all');
  const [search, setSearch] = useState('');
  const [activeItemId, setActiveItemId] = useState<string | null>(null);
  const [incomingComment, setIncomingComment] = useState<Comment | null>(null);

  const [showAdmin, setShowAdmin] = useState(false);
  const [showMembers, setShowMembers] = useState(false);
  const [roomEditRequests, setRoomEditRequests] = useState<RoomEditRequest[]>([]);
  const [showRoomProfile, setShowRoomProfile] = useState(false);
  const [editRoomName, setEditRoomName] = useState('');
  const [editRoomAvatar, setEditRoomAvatar] = useState<string | null>(null);
  const [savingRoomProfile, setSavingRoomProfile] = useState(false);
  const [showSlideshow, setShowSlideshow] = useState(false);
  const [showActivity, setShowActivity] = useState(false);
  const [showChat, setShowChat] = useState(false);
  const [chatChannel, setChatChannel] = useState<string>('group');
  const [mediaMenu, setMediaMenu] = useState<{ item: RoomItem; x: number; y: number } | null>(null);
  const [miniChat, setMiniChat] = useState<{ open: boolean; channel: string; refItems: RoomItem[] }>({
    open: false,
    channel: 'group',
    refItems: [],
  });
  const [returnToChat, setReturnToChat] = useState<{ source: 'mini' | 'full'; channel: string } | null>(null);
  const [outgoingCall, setOutgoingCall] = useState<ActiveCallRequest | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [chatGroups, setChatGroups] = useState<ChatGroup[]>([]);
  const [holds, setHolds] = useState<MemberHold[]>([]);
  const [unreadByChannel, setUnreadByChannel] = useState<Record<string, number>>({});
  const [showZipModal, setShowZipModal] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [roomSidebarOpen, setRoomSidebarOpen] = useState<boolean>(() => {
    if (typeof window !== 'undefined' && window.innerWidth <= 768) return false;
    try {
      return localStorage.getItem('collabroom_room_sidebar_open') !== 'false';
    } catch {
      return true;
    }
  });
  const toggleRoomSidebar = () => {
    setRoomSidebarOpen((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('collabroom_room_sidebar_open', String(next));
      } catch {}
      return next;
    });
  };
  const muteStorageKey = `collabroom_muted_chats_${session.code}_${session.memberName.toLowerCase()}`;
  const [mutedChannels, setMutedChannels] = useState<Record<string, boolean>>(() => {
    try {
      const raw = localStorage.getItem(`collabroom_muted_chats_${session.code}_${session.memberName.toLowerCase()}`);
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  });
  const mutedChannelsRef = useRef(mutedChannels);
  mutedChannelsRef.current = mutedChannels;
  const toggleMuteChannel = (channel: string) => {
    const k = channel.toLowerCase();
    setMutedChannels((prev) => {
      const next = { ...prev, [k]: !prev[k] };
      try {
        localStorage.setItem(muteStorageKey, JSON.stringify(next));
      } catch {
        // ignore storage quota errors
      }
      return next;
    });
  };
  const favStorageKey = `collabroom_fav_chats_${session.code}_${session.memberName.toLowerCase()}`;
  const [favouriteChannels, setFavouriteChannels] = useState<Record<string, boolean>>(() => {
    try {
      const raw = localStorage.getItem(`collabroom_fav_chats_${session.code}_${session.memberName.toLowerCase()}`);
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  });
  const toggleFavouriteChannel = (channel: string) => {
    const k = channel.toLowerCase();
    setFavouriteChannels((prev) => {
      const next = { ...prev, [k]: !prev[k] };
      try {
        localStorage.setItem(favStorageKey, JSON.stringify(next));
      } catch {
        // ignore storage quota errors
      }
      return next;
    });
  };
  const [toast, setToast] = useState<string | null>(null);

  const [isOnline, setIsOnline] = useState(navigator.onLine);
  const [offlineCount, setOfflineCount] = useState(0);
  const [installPrompt, setInstallPrompt] = useState<{ prompt: () => Promise<void> } | null>(null);

  const [newFolderName, setNewFolderName] = useState('');
  const [showNewFolder, setShowNewFolder] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadingItems, setUploadingItems] = useState<UploadingItem[]>([]);
  const [dragging, setDragging] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);
  const [error, setError] = useState('');

  const fileInputRef = useRef<HTMLInputElement>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((curr) => (curr === msg ? null : curr)), 3500);
  }, []);

  useEffect(() => {
    if (!mediaMenu) return;
    const closeMenu = () => setMediaMenu(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMediaMenu(null);
    };
    window.addEventListener('click', closeMenu);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('click', closeMenu);
      window.removeEventListener('keydown', onKey);
    };
  }, [mediaMenu]);

  const chatPeers = useMemo(() => {
    const map = new Map<string, { name: string; online: boolean; avatar?: string | null }>();
    const me = session.memberName.toLowerCase();
    for (const m of roomMembers) {
      const k = m.member_name.toLowerCase();
      if (k !== me && !map.has(k)) {
        map.set(k, { name: m.member_name, online: false, avatar: m.avatar_url });
      }
    }
    for (const om of onlineMembers) {
      const k = om.name.toLowerCase();
      if (k === me) continue;
      const prev = map.get(k);
      map.set(k, { name: prev?.name || om.name, online: true, avatar: prev?.avatar });
    }
    return Array.from(map.values()).sort((a, b) => Number(b.online) - Number(a.online));
  }, [roomMembers, onlineMembers, session.memberName]);

  const memberLedger = useMemo(() => {
    const onlineSet = new Set(onlineMembers.map((m) => m.name.toLowerCase()));
    const map = new Map<
      string,
      { name: string; role: MemberRole; online: boolean; avatar?: string | null; isSelf: boolean }
    >();
    const me = session.memberName.toLowerCase();

    for (const rm of roomMembers) {
      const k = rm.member_name.toLowerCase();
      map.set(k, {
        name: rm.member_name,
        role: rm.role,
        online: onlineSet.has(k),
        avatar: rm.avatar_url || (k === me ? session.memberAvatar : null),
        isSelf: k === me,
      });
    }
    for (const om of onlineMembers) {
      const k = om.name.toLowerCase();
      if (!map.has(k)) {
        map.set(k, {
          name: om.name,
          role: k === room?.createdBy?.toLowerCase() ? 'admin' : 'editor',
          online: true,
          avatar: k === me ? session.memberAvatar : null,
          isSelf: k === me,
        });
      }
    }
    return Array.from(map.values()).sort((a, b) => {
      if (a.online !== b.online) return Number(b.online) - Number(a.online);
      return a.name.localeCompare(b.name);
    });
  }, [roomMembers, onlineMembers, session.memberName, session.memberAvatar, room?.createdBy]);

  function openMediaFromChat(itemId: string, source: 'mini' | 'full', channel: string) {
    const found = items.find((i) => i.id === itemId);
    if (!found) {
      showToast('That media item is no longer in the room.');
      return;
    }
    setReturnToChat({ source, channel });
    if (source === 'full') setShowChat(false);
    else setMiniChat((prev) => ({ ...prev, open: false }));
    setActiveItemId(itemId);
  }

  function handleBackToChat() {
    if (!returnToChat) {
      setActiveItemId(null);
      return;
    }
    const target = returnToChat;
    setReturnToChat(null);
    setActiveItemId(null);
    if (target.source === 'full') {
      openChatChannel(target.channel);
    } else {
      setMiniChat((prev) => ({ ...prev, open: true, channel: target.channel }));
    }
  }

  // PWA install prompt listener
  useEffect(() => {
    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e as unknown as { prompt: () => Promise<void> });
    };
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    return () => window.removeEventListener('beforeinstallprompt', onBeforeInstall);
  }, []);

  // Sync offline queue when online
  const syncOfflineQueue = useCallback(async () => {
    const queued = await getOfflineQueue(session.code).catch(() => []);
    setOfflineCount(queued.length);
    if (!navigator.onLine || queued.length === 0) return;

    for (const q of queued) {
      try {
        const file = new File([q.blob], q.fileName, { type: q.mimeType });
        await api.uploadFiles(session.code, [file], q.folderId, auth);
        await removeOfflineUpload(q.id);
      } catch {
        break;
      }
    }
    const remaining = await getOfflineQueue(session.code).catch(() => []);
    setOfflineCount(remaining.length);
    if (remaining.length < queued.length) {
      showToast(`Synced ${queued.length - remaining.length} offline upload(s)!`);
    }
  }, [session.code, auth, showToast]);

  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
      syncOfflineQueue();
    };
    const handleOffline = () => setIsOnline(false);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    syncOfflineQueue();

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [syncOfflineQueue]);

  const myRoleRef = useRef<MemberRole>(myRole);
  myRoleRef.current = myRole;
  const soundEnabledRef = useRef<boolean>(soundEnabled);
  soundEnabledRef.current = soundEnabled;
  const showChatRef = useRef<boolean>(showChat);
  showChatRef.current = showChat;
  const chatChannelRef = useRef<string>(chatChannel);
  chatChannelRef.current = chatChannel;

  useEffect(() => {
    let mounted = true;
    api
      .getRoomState(session.code, auth)
      .then((data) => {
        if (!mounted) return;
        setRoom(data.room);
        onRoomMetaUpdated?.(session.code, data.room.name);
        setMyRole(data.myRole);
        setRoomMembers(data.members);
        setFolders(data.folders);
        setItems(data.items);
        setActivities(data.activities || []);
        setRoomEditRequests(data.roomEditRequests || []);
        setCloudStatus(data.cloudStatus || null);
      })
      .catch((err) => {
        if (!mounted) return;
        const msg = err instanceof Error ? err.message : 'Failed to load room';
        if (/not found/i.test(msg)) {
          onRoomDeleted(session.code);
        } else {
          setError(msg);
        }
      });

    api.getMessages(session.code, auth).then((msgs) => {
      if (mounted) setMessages(msgs);
    }).catch(() => {});

    api.getChatGroups(session.code, auth).then((groups) => {
      if (mounted) setChatGroups(groups);
    }).catch(() => {});

    api.getHolds(session.code, auth).then((list) => {
      if (mounted) setHolds(list);
    }).catch(() => {});

    const socket = getSocket();
    const joinRoom = () => {
      socket.emit('room:join', { roomCode: session.code, memberName: session.memberName });
    };
    joinRoom();

    const onPresence = (list: PresenceMember[]) => setOnlineMembers(list);
    const onMembersUpdated = (list: RoomMember[]) => {
      setRoomMembers(list);
      const me = list.find((m) => m.member_name.toLowerCase() === session.memberName.toLowerCase());
      if (me) setMyRole(me.role);
    };
    const onSettings = (settings: {
      requireApproval: boolean;
      defaultRole: 'editor' | 'viewer';
      storageMode: 'local' | 's3';
      cloudStatus: CloudStatus;
    }) => {
      setRoom((prev) => (prev ? { ...prev, ...settings } : prev));
      if (settings.cloudStatus) setCloudStatus(settings.cloudStatus);
    };
    const onFolderCreated = (f: Folder) =>
      setFolders((prev) => (prev.some((x) => x.id === f.id) ? prev : [...prev, f]));
    const onFolderDeleted = ({ id }: { id: string }) => {
      setFolders((prev) => prev.filter((x) => x.id !== id));
      setItems((prev) => prev.map((it) => (it.folder_id === id ? { ...it, folder_id: null } : it)));
      setSelectedFolder((curr) => (curr === id ? 'all' : curr));
    };
    const onItemsAdded = (added: RoomItem[]) => {
      setItems((prev) => {
        const ids = new Set(prev.map((x) => x.id));
        const fresh = added.filter((x) => {
          if (ids.has(x.id)) return false;
          if (x.status === 'approved') return true;
          if (x.uploaded_by.toLowerCase() === session.memberName.toLowerCase()) return true;
          return myRoleRef.current === 'admin';
        });
        return [...fresh, ...prev];
      });
    };
    const onItemUpdated = (updated: RoomItem) => {
      setItems((prev) => {
        const exists = prev.some((x) => x.id === updated.id);
        if (!exists && updated.status === 'approved') return [updated, ...prev];
        return prev.map((x) => (x.id === updated.id ? updated : x));
      });
    };
    const onItemDeleted = ({ id }: { id: string }) => {
      setItems((prev) => prev.filter((x) => x.id !== id));
      setActiveItemId((curr) => (curr === id ? null : curr));
    };
    const onCommentAdded = (comment: Comment) => setIncomingComment(comment);
    const onActivityAdded = (entry: ActivityEntry) => {
      setActivities((prev) => [entry, ...prev].slice(0, 60));
      if (entry.actor.toLowerCase() !== session.memberName.toLowerCase()) {
        showToast(`${entry.actor} ${entry.action.replace(/_/g, ' ')} ${entry.target_title}`);
        if (soundEnabledRef.current) playNotificationChime();
      }
    };
    const onChatMessage = (msg: ChatMessage) => {
      setMessages((prev) => (prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]));
      const isMe = msg.sender.toLowerCase() === session.memberName.toLowerCase();
      if (!isMe) {
        const isPrivGroup = Boolean(msg.recipient && msg.recipient.startsWith('group:'));
        const key = msg.recipient
          ? isPrivGroup
            ? msg.recipient!
            : msg.sender.toLowerCase()
          : 'group';
        const viewingThis =
          showChatRef.current && chatChannelRef.current.toLowerCase() === key.toLowerCase();
        if (!viewingThis) {
          setUnreadByChannel((prev) => ({ ...prev, [key]: (prev[key] || 0) + 1 }));
          const isMuted = Boolean(mutedChannelsRef.current[key.toLowerCase()]);
          if (!isMuted) {
            const lowerBody = (msg.body || '').toLowerCase();
            const mentionedMe =
              lowerBody.includes(`@${session.memberName.toLowerCase()}`) ||
              lowerBody.includes('@everyone') ||
              lowerBody.includes('@all');
            showToast(
              isPrivGroup
                ? `Private group (${msg.sender}): ${msg.body.slice(0, 40)}`
                : msg.recipient
                  ? `Private DM from ${msg.sender}: ${msg.body.slice(0, 40)}`
                  : mentionedMe
                    ? `📣 ${msg.sender} mentioned you: ${msg.body.slice(0, 40)}`
                    : `${msg.sender}: ${msg.body.slice(0, 40)}`
            );
            if (soundEnabledRef.current) {
              if (msg.recipient) playDmMessageSound();
              else playGroupMessageSound();
            }
          }
        }
      }
    };
    const onChatGroupCreated = (group: ChatGroup) => {
      setChatGroups((prev) => (prev.some((g) => g.id === group.id) ? prev : [...prev, group]));
    };
    const onChatGroupUpdated = (group: ChatGroup) => {
      setChatGroups((prev) =>
        prev.some((g) => g.id === group.id)
          ? prev.map((g) => (g.id === group.id ? group : g))
          : [...prev, group]
      );
    };
    const onChatGroupDeleted = ({ id }: { id: string }) => {
      setChatGroups((prev) => prev.filter((g) => g.id !== id));
      setMessages((prev) => prev.filter((m) => m.recipient !== `group:${id}`));
      setChatChannel((curr) => (curr === `group:${id}` ? 'group' : curr));
    };
    const onHistoryShared = ({ sharedBy }: { channel: string; historyFrom: number; sharedBy?: string }) => {
      api.getMessages(session.code, auth).then((msgs) => {
        if (mounted) setMessages(msgs);
      }).catch(() => {});
      if (sharedBy && sharedBy.toLowerCase() !== session.memberName.toLowerCase()) {
        showToast(`${sharedBy} shared group history with you!`);
      }
    };
    const onHoldUpdated = (hold: MemberHold) => {
      setHolds((prev) => (prev.some((h) => h.id === hold.id) ? prev.map((h) => (h.id === hold.id ? hold : h)) : [hold, ...prev]));
    };
    const onHoldRequest = (hold: MemberHold) => {
      if (hold.placed_by.toLowerCase() !== session.memberName.toLowerCase()) {
        showToast(`${hold.placed_by} requested to put ${hold.member_name} on hold`);
        if (soundEnabledRef.current) playNotificationChime();
      }
    };
    const onHoldHistoryUnlocked = ({ shareChat, shareMedia, by }: { channel: string; shareChat: boolean; shareMedia: boolean; by?: string }) => {
      if (shareChat) {
        api.getMessages(session.code, auth).then((msgs) => {
          if (mounted) setMessages(msgs);
        }).catch(() => {});
      }
      if (shareMedia) {
        api.getRoomState(session.code, auth).then((data) => {
          if (!mounted) return;
          setItems(data.items);
          setActivities(data.activities || []);
        }).catch(() => {});
      }
      if (by && by.toLowerCase() !== session.memberName.toLowerCase()) {
        const what = shareChat && shareMedia ? 'chat & media' : shareChat ? 'chat' : 'media';
        showToast(`${by} shared missed ${what} history with you!`);
      }
    };
    const onMemberEvent = ({ type, memberName }: { type: 'joined' | 'left'; memberName: string }) => {
      if (memberName.toLowerCase() === session.memberName.toLowerCase()) return;
      showToast(type === 'joined' ? `${memberName} joined the room` : `${memberName} left the room`);
      if (soundEnabledRef.current) {
        if (type === 'joined') playJoinSound();
        else playLeaveSound();
      }
    };

    const onChatReceipts = (
      updates: Array<{ id: string; delivered_to: string[]; read_by: string[]; read_timestamps?: Record<string, number> }>
    ) => {
      const map = new Map(updates.map((u) => [u.id, u]));
      setMessages((prev) =>
        prev.map((m) => {
          const u = map.get(m.id);
          return u
            ? { ...m, delivered_to: u.delivered_to, read_by: u.read_by, read_timestamps: u.read_timestamps ?? m.read_timestamps }
            : m;
        })
      );
    };
    const onChatUpdated = (updated: ChatMessage) => {
      setMessages((prev) => prev.map((m) => (m.id === updated.id ? updated : m)));
    };
    const onChatDeleted = ({ id }: { id: string }) => {
      setMessages((prev) => prev.filter((m) => m.id !== id));
    };
    const onRoomDeletedEvent = ({ code, deletedBy }: { code: string; deletedBy?: string }) => {
      alert(`Room ${code} was deleted by ${deletedBy || 'Admin'}.`);
      onRoomDeleted(code);
    };
    const onRoomUpdated = ({ name, avatarUrl }: { name: string; avatarUrl: string | null }) => {
      setRoom((prev) => (prev ? { ...prev, name, avatarUrl } : prev));
      onRoomMetaUpdated?.(session.code, name);
      showToast(`Room updated: ${name}`);
    };
    const onRoomSleepChanged = ({ isSleeping }: { isSleeping: boolean }) => {
      setRoom((prev) => (prev ? { ...prev, isSleeping } : prev));
      if (!isSleeping) {
        showToast('Room is now awake! Joining live room...');
        api
          .getRoomState(session.code, auth)
          .then((data) => {
            if (!mounted) return;
            setRoom(data.room);
            setMyRole(data.myRole);
            setRoomMembers(data.members);
            setFolders(data.folders);
            setItems(data.items);
            setActivities(data.activities || []);
          })
          .catch(() => {});
        api.getMessages(session.code, auth).then((msgs) => {
          if (mounted) setMessages(msgs);
        }).catch(() => {});
        api.getChatGroups(session.code, auth).then((groups) => {
          if (mounted) setChatGroups(groups);
        }).catch(() => {});
        api.getHolds(session.code, auth).then((list) => {
          if (mounted) setHolds(list);
        }).catch(() => {});
      } else if (myRoleRef.current !== 'admin') {
        showToast('Admin put this room into Sleep Mode.');
        setShowChat(false);
        setMiniChat((prev) => ({ ...prev, open: false }));
      }
    };
    const onEditRequestsUpdated = (list: RoomEditRequest[]) => {
      setRoomEditRequests(list);
      if (list.length > 0 && myRole === 'admin') {
        showToast('New room name/photo update request pending approval');
      }
    };

    socket.on('connect', joinRoom);
    socket.on('room:presence', onPresence);
    socket.on('room:member_event', onMemberEvent);
    socket.on('members:updated', onMembersUpdated);
    socket.on('room:settings', onSettings);
    socket.on('folder:created', onFolderCreated);
    socket.on('folder:deleted', onFolderDeleted);
    socket.on('items:added', onItemsAdded);
    socket.on('item:updated', onItemUpdated);
    socket.on('item:deleted', onItemDeleted);
    socket.on('comment:added', onCommentAdded);
    socket.on('activity:added', onActivityAdded);
    socket.on('chat:message', onChatMessage);
    socket.on('chat_group:created', onChatGroupCreated);
    socket.on('chat_group:updated', onChatGroupUpdated);
    socket.on('chat_group:deleted', onChatGroupDeleted);
    socket.on('chat:history_shared', onHistoryShared);
    socket.on('hold:updated', onHoldUpdated);
    socket.on('hold:request', onHoldRequest);
    socket.on('hold:history_unlocked', onHoldHistoryUnlocked);
    socket.on('chat:receipts_updated', onChatReceipts);
    socket.on('chat:message_updated', onChatUpdated);
    socket.on('chat:message_deleted', onChatDeleted);
    socket.on('room:deleted', onRoomDeletedEvent);
    socket.on('room:updated', onRoomUpdated);
    socket.on('room:sleep_changed', onRoomSleepChanged);
    socket.on('room:edit_requests_updated', onEditRequestsUpdated);

    return () => {
      mounted = false;
      socket.off('connect', joinRoom);
      socket.off('room:presence', onPresence);
      socket.off('room:member_event', onMemberEvent);
      socket.off('members:updated', onMembersUpdated);
      socket.off('room:settings', onSettings);
      socket.off('folder:created', onFolderCreated);
      socket.off('folder:deleted', onFolderDeleted);
      socket.off('items:added', onItemsAdded);
      socket.off('item:updated', onItemUpdated);
      socket.off('item:deleted', onItemDeleted);
      socket.off('comment:added', onCommentAdded);
      socket.off('activity:added', onActivityAdded);
      socket.off('chat:message', onChatMessage);
      socket.off('chat_group:created', onChatGroupCreated);
      socket.off('chat_group:updated', onChatGroupUpdated);
      socket.off('chat_group:deleted', onChatGroupDeleted);
      socket.off('chat:history_shared', onHistoryShared);
      socket.off('hold:updated', onHoldUpdated);
      socket.off('hold:request', onHoldRequest);
      socket.off('hold:history_unlocked', onHoldHistoryUnlocked);
      socket.off('chat:receipts_updated', onChatReceipts);
      socket.off('chat:message_updated', onChatUpdated);
      socket.off('chat:message_deleted', onChatDeleted);
      socket.off('room:deleted', onRoomDeletedEvent);
      socket.off('room:updated', onRoomUpdated);
      socket.off('room:sleep_changed', onRoomSleepChanged);
      socket.off('room:edit_requests_updated', onEditRequestsUpdated);
    };
  }, [session.code, session.memberName, auth, showToast]);

  const pendingItems = useMemo(() => items.filter((i) => i.status === 'pending'), [items]);
  const duplicateItems = useMemo(() => items.filter((i) => Boolean(i.duplicate_of)), [items]);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((item) => {
      if (selectedFolder === 'pending') {
        if (item.status !== 'pending') return false;
      } else if (selectedFolder === 'duplicates') {
        if (!item.duplicate_of) return false;
      } else {
        if (item.status === 'pending' && selectedFolder !== 'all') return false;
        if (selectedFolder === 'unfiled' && item.folder_id !== null) return false;
        if (
          selectedFolder !== 'all' &&
          selectedFolder !== 'unfiled' &&
          item.folder_id !== selectedFolder
        ) {
          return false;
        }
      }
      const effectiveKind: MediaKind =
        item.kind === 'audio' ||
        item.mime_type.startsWith('audio/') ||
        /\.(mp3|wav|ogg|m4a|flac|aac|wma|opus)$/i.test(item.original_name)
          ? 'audio'
          : item.kind;
      if (kindFilter !== 'all' && effectiveKind !== kindFilter) return false;
      if (q) {
        const exifText = Object.values(item.exif || {}).join(' ');
        const hay = `${item.title} ${item.caption} ${item.uploaded_by} ${getDisplayTags(item).join(' ')} ${exifText}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [items, selectedFolder, kindFilter, search]);

  const activeItem = useMemo(
    () => items.find((i) => i.id === activeItemId) || null,
    [items, activeItemId]
  );

  const canEdit = myRole === 'admin' || myRole === 'editor';
  const maxUploadMb = room?.storageMode === 's3' ? 50 : 250;

  async function handleUploadFiles(fileList: FileList | File[]) {
    if (!canEdit) return;
    const rawFiles = Array.from(fileList);
    if (!rawFiles.length) return;

    const maxBytes = maxUploadMb * 1024 * 1024;
    const oversized = rawFiles.filter((f) => f.size > maxBytes);
    const files = rawFiles.filter((f) => f.size <= maxBytes);
    if (oversized.length > 0) {
      const names = oversized
        .map((f) => `"${f.name}" (${(f.size / (1024 * 1024)).toFixed(1)} MB)`)
        .join(', ');
      setError(`File size limit exceeded: ${names}. Maximum allowed size is ${maxUploadMb} MB per file.`);
    }
    if (!files.length) return;

    const targetFolder =
      selectedFolder !== 'all' &&
      selectedFolder !== 'unfiled' &&
      selectedFolder !== 'pending' &&
      selectedFolder !== 'duplicates'
        ? selectedFolder
        : null;

    if (!navigator.onLine) {
      for (const f of files) {
        await enqueueOfflineUpload({
          roomCode: session.code,
          folderId: targetFolder,
          memberName: session.memberName,
          passcode: session.passcode,
          fileName: f.name,
          mimeType: f.type,
          blob: f,
        });
      }
      const q = await getOfflineQueue(session.code);
      setOfflineCount(q.length);
      showToast(`Offline: queued ${files.length} file(s) to sync when back online.`);
      return;
    }

    setUploading(true);
    if (oversized.length === 0) setError('');

    const queuedUploads: UploadingItem[] = files.map((file) => {
      const kind = classifyClientFile(file);
      const previewUrl = kind === 'image' || kind === 'video' ? URL.createObjectURL(file) : null;
      return {
        tempId: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
        file,
        kind,
        previewUrl,
        progress: 0,
        status: 'uploading',
        folderId: targetFolder,
      };
    });
    setUploadingItems((prev) => [...queuedUploads, ...prev]);

    try {
      await Promise.all(
        queuedUploads.map(async (entry) => {
          try {
            const uploaded = await api.uploadFileWithProgress(
              session.code,
              entry.file,
              entry.folderId,
              auth,
              (pct) => {
                setUploadingItems((prev) =>
                  prev.map((u) =>
                    u.tempId === entry.tempId
                      ? { ...u, progress: pct, status: pct >= 99 ? 'processing' : 'uploading' }
                      : u
                  )
                );
              }
            );
            setItems((prev) => {
              const ids = new Set(prev.map((i) => i.id));
              const fresh = uploaded.filter((u) => !ids.has(u.id));
              return fresh.length > 0 ? [...fresh, ...prev] : prev;
            });
            setUploadingItems((prev) => prev.filter((u) => u.tempId !== entry.tempId));
            if (entry.previewUrl) URL.revokeObjectURL(entry.previewUrl);
          } catch (err) {
            if (!navigator.onLine) {
              await enqueueOfflineUpload({
                roomCode: session.code,
                folderId: entry.folderId,
                memberName: session.memberName,
                passcode: session.passcode,
                fileName: entry.file.name,
                mimeType: entry.file.type,
                blob: entry.file,
              });
              const q = await getOfflineQueue(session.code);
              setOfflineCount(q.length);
              setUploadingItems((prev) => prev.filter((u) => u.tempId !== entry.tempId));
              if (entry.previewUrl) URL.revokeObjectURL(entry.previewUrl);
              showToast('Connection lost: upload queued for offline sync.');
            } else {
              const msg = err instanceof Error ? err.message : 'Upload failed';
              setUploadingItems((prev) =>
                prev.map((u) =>
                  u.tempId === entry.tempId ? { ...u, status: 'error', error: msg } : u
                )
              );
            }
          }
        })
      );
    } finally {
      setUploading(false);
    }
  }

  function handleDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setDragging(false);
    if (canEdit && e.dataTransfer.files?.length) {
      handleUploadFiles(e.dataTransfer.files);
    }
  }

  async function handleCreateFolder() {
    if (!newFolderName.trim()) return;
    try {
      const created = await api.createFolder(session.code, newFolderName.trim(), auth);
      setNewFolderName('');
      setShowNewFolder(false);
      setSelectedFolder(created.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create folder');
    }
  }

  async function handleDeleteFolder(folderId: string) {
    if (!confirm('Delete this folder? Items inside will move to Unfiled.')) return;
    try {
      await api.deleteFolder(session.code, folderId, auth);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete folder');
    }
  }

  async function handleDeleteItem(item: RoomItem) {
    if (!confirm(`Delete "${item.title}" from the room for everyone?`)) return;
    try {
      await api.deleteItem(session.code, item.id, auth);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete item');
    }
  }

  async function handleCleanDuplicates() {
    if (!confirm(`Remove ${duplicateItems.length} duplicate/similar item(s) from the room?`)) return;
    const res = await api.cleanDuplicates(session.code, auth);
    showToast(`Cleaned ${res.removed} duplicate(s).`);
    setSelectedFolder('all');
  }

  function copyInviteLink() {
    const url = `${window.location.origin}/?room=${session.code}`;
    navigator.clipboard.writeText(url);
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 2000);
  }

  function toggleSelectItem(item: RoomItem) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(item.id)) next.delete(item.id);
      else next.add(item.id);
      return next;
    });
  }

  function selectAllVisible() {
    const approvedIds = filteredItems.filter((i) => i.status === 'approved').map((i) => i.id);
    setSelectedIds(new Set(approvedIds));
  }

  function clearSelection() {
    setSelectedIds(new Set());
  }

  const allApprovedCount = items.filter((i) => i.status === 'approved').length;
  const folderApprovedCount = filteredItems.filter((i) => i.status === 'approved').length;

  const zipAllUrl = api.getZipDownloadUrl(session.code, 'all', session.passcode);
  const zipFolderUrl = api.getZipDownloadUrl(
    session.code,
    selectedFolder === 'pending' || selectedFolder === 'duplicates' ? 'all' : selectedFolder,
    session.passcode
  );
  const zipSelectedUrl = api.getZipDownloadUrl(
    session.code,
    'all',
    session.passcode,
    Array.from(selectedIds)
  );

  const totalUnreadChat = Object.values(unreadByChannel).reduce((a, b) => a + b, 0);

  function openChatChannel(channel: string) {
    setChatChannel(channel);
    setShowChat(true);
    const key = channel === 'group' ? 'group' : channel.toLowerCase();
    setUnreadByChannel((prev) => {
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  }

  async function handleToggleSleepMode() {
    if (!room || myRole !== 'admin') return;
    try {
      const updated = await api.updateRoomSettings(room.code, { isSleeping: !room.isSleeping }, auth);
      setRoom((prev) => (prev ? { ...prev, ...updated } : prev));
      showToast(updated.isSleeping ? 'Room is now in Sleep Mode' : 'Room is awake!');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to toggle sleep mode');
    }
  }

  if (room?.isSleeping && myRole !== 'admin') {
    return (
      <div
        style={{
          minHeight: '100vh',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: 20,
        }}
      >
        <div
          style={{
            width: '100%',
            maxWidth: 460,
            background: 'var(--bg-card)',
            border: '1px solid var(--border-strong)',
            borderRadius: 20,
            padding: 28,
            textAlign: 'center',
            boxShadow: '0 24px 60px rgba(0, 0, 0, 0.5)',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: 14,
          }}
        >
          <div
            style={{
              width: 64,
              height: 64,
              borderRadius: '50%',
              background: 'rgba(99, 102, 241, 0.16)',
              border: '1px solid rgba(99, 102, 241, 0.4)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Moon size={30} color="var(--accent-text)" />
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8, justifyContent: 'center' }}>
            {room.avatarUrl && (
              <img
                src={room.avatarUrl}
                alt={room.name}
                style={{ width: 28, height: 28, borderRadius: 8, objectFit: 'cover' }}
              />
            )}
            <h2 style={{ margin: 0, fontSize: '1.2rem' }}>{room.name}</h2>
          </div>

          <div
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              padding: '4px 12px',
              borderRadius: 999,
              background: 'rgba(245, 158, 11, 0.14)',
              border: '1px solid rgba(245, 158, 11, 0.4)',
              color: '#fcd34d',
              fontSize: '0.78rem',
              fontWeight: 600,
            }}
          >
            Room is in Sleep Mode
          </div>

          <p style={{ margin: 0, fontSize: '0.88rem', color: 'var(--text-muted)', lineHeight: 1.55 }}>
            The Room Admin has temporarily paused this room. You are in the <strong>Waiting Lobby</strong> as{' '}
            <strong>{session.memberName}</strong> — as soon as the Admin wakes the room up, you will enter automatically.
          </p>

          <div
            style={{
              width: '100%',
              padding: '10px 14px',
              borderRadius: 12,
              background: 'var(--bg-elevated)',
              border: '1px solid var(--border)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              fontSize: '0.8rem',
              color: 'var(--text-muted)',
            }}
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <span className="online-dot" style={{ background: '#22c55e' }} />
              Connected · Waiting for Admin
            </span>
            <span>Code: {session.code}</span>
          </div>

          <button type="button" className="btn btn-sm" onClick={onLeave}>
            <LogOut size={14} /> Back to Home
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className={`workspace ${roomSidebarOpen ? '' : 'workspace-sidebar-hidden'}`}>
      {roomSidebarOpen && (
        <div
          className="sidebar-mobile-backdrop"
          onClick={() => setRoomSidebarOpen(false)}
          aria-hidden="true"
        />
      )}
      {roomSidebarOpen && <aside className="sidebar">
        <div className="brand-row">
          <div className="brand-title">
            <span
              style={{
                width: 28,
                height: 28,
                borderRadius: 8,
                background: 'linear-gradient(135deg, var(--accent), #4f46e5)',
                color: '#fff',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                boxShadow: '0 4px 12px rgba(99, 102, 241, 0.3)',
                flexShrink: 0,
              }}
            >
              <Layers size={15} />
            </span>
            <span>CollabRoom</span>
          </div>
          <button
            type="button"
            className="btn btn-sm"
            style={{ padding: '5px 7px' }}
            onClick={() => {
              getSocket().emit('room:leave', { roomCode: session.code, memberName: session.memberName });
              onLeave();
            }}
            title="Leave room"
          >
            <LogOut size={14} />
          </button>
        </div>

        <div
          style={{
            padding: '8px 10px',
            borderRadius: 12,
            background: 'var(--bg-card)',
            border: '1px solid var(--border)',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 8,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
            <span style={{ position: 'relative', width: 28, height: 28, flexShrink: 0, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
              {session.memberAvatar ? (
                <img
                  src={session.memberAvatar}
                  alt={session.memberName}
                  style={{ width: 28, height: 28, borderRadius: '50%', objectFit: 'cover' }}
                />
              ) : (
                <span
                  style={{
                    width: 28,
                    height: 28,
                    borderRadius: '50%',
                    background: 'var(--accent-soft)',
                    color: 'var(--accent-text)',
                    fontSize: '0.78rem',
                    fontWeight: 700,
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  {session.memberName.slice(0, 1).toUpperCase()}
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
                  background: 'var(--success)',
                  border: '1.5px solid var(--bg-card)',
                }}
              />
            </span>
            <div style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 1 }}>
              <span style={{ fontSize: '0.82rem', fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {session.memberName}
              </span>
              <span style={{ fontSize: '0.68rem', color: 'var(--accent-text)', textTransform: 'capitalize', fontWeight: 600 }}>
                {myRole}
              </span>
            </div>
          </div>
        </div>

        {installPrompt && (
          <button
            type="button"
            className="btn btn-sm btn-primary"
            style={{ width: '100%', justifyContent: 'center', padding: '6px 10px', fontSize: '0.76rem' }}
            onClick={() => installPrompt.prompt()}
          >
            <Download size={13} /> Install CollabRoom App
          </button>
        )}

        <div className="sidebar-divider" />

        <div>
          <div className="sidebar-section-title">Library</div>
          <div className="nav-list">
            <button
              type="button"
              className={`nav-item ${selectedFolder === 'all' ? 'active' : ''}`}
              onClick={() => setSelectedFolder('all')}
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
                  <Layers size={13} />
                </span>
                <span>All Items</span>
              </span>
              <span className="count-pill">{items.length}</span>
            </button>
            <button
              type="button"
              className={`nav-item ${selectedFolder === 'unfiled' ? 'active' : ''}`}
              onClick={() => setSelectedFolder('unfiled')}
            >
              <span className="nav-item-left" style={{ gap: 8 }}>
                <span
                  style={{
                    width: 22,
                    height: 22,
                    borderRadius: 7,
                    background: 'rgba(255,255,255,0.06)',
                    color: 'var(--text-muted)',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    flexShrink: 0,
                  }}
                >
                  <FolderIcon size={13} />
                </span>
                <span>Unfiled</span>
              </span>
              <span className="count-pill">
                {items.filter((i) => !i.folder_id && i.status === 'approved').length}
              </span>
            </button>
            {pendingItems.length > 0 && (
              <button
                type="button"
                className={`nav-item ${selectedFolder === 'pending' ? 'active' : ''}`}
                onClick={() => setSelectedFolder('pending')}
              >
                <span className="nav-item-left" style={{ gap: 8 }}>
                  <span
                    style={{
                      width: 22,
                      height: 22,
                      borderRadius: 7,
                      background: 'rgba(253, 224, 71, 0.14)',
                      color: '#fde047',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      flexShrink: 0,
                    }}
                  >
                    <Clock size={13} />
                  </span>
                  <span>Moderation Queue</span>
                </span>
                <span className="count-pill" style={{ color: '#fde047' }}>
                  {pendingItems.length}
                </span>
              </button>
            )}
            {duplicateItems.length > 0 && (
              <button
                type="button"
                className={`nav-item ${selectedFolder === 'duplicates' ? 'active' : ''}`}
                onClick={() => setSelectedFolder('duplicates')}
              >
                <span className="nav-item-left" style={{ gap: 8 }}>
                  <span
                    style={{
                      width: 22,
                      height: 22,
                      borderRadius: 7,
                      background: 'rgba(253, 186, 116, 0.14)',
                      color: '#fdba74',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      flexShrink: 0,
                    }}
                  >
                    <CopyCheck size={13} />
                  </span>
                  <span>Similar / Duplicates</span>
                </span>
                <span className="count-pill" style={{ color: '#fdba74' }}>
                  {duplicateItems.length}
                </span>
              </button>
            )}
          </div>
        </div>

        <div className="sidebar-divider" />

        <div>
          <div className="sidebar-section-title">Room</div>
          <div className="nav-list">
            <button
              type="button"
              className={`nav-item ${showMembers ? 'active' : ''}`}
              onClick={() => setShowMembers(true)}
            >
              <span className="nav-item-left" style={{ gap: 8 }}>
                <span
                  style={{
                    width: 22,
                    height: 22,
                    borderRadius: 7,
                    background: 'rgba(34, 197, 94, 0.14)',
                    color: '#4ade80',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    flexShrink: 0,
                  }}
                >
                  <Users size={13} />
                </span>
                <span>Members</span>
              </span>
              <span className="count-pill">
                {memberLedger.filter((m) => m.online).length}/{memberLedger.length}
              </span>
            </button>
          </div>
        </div>

        <div className="sidebar-divider" />

        <div>
          <div className="sidebar-section-title">
            <span>Folders / Albums</span>
            {canEdit && (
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
                }}
                onClick={() => setShowNewFolder((v) => !v)}
                title="New Folder"
                aria-label="New Folder"
              >
                <FolderPlus size={13} />
              </button>
            )}
          </div>

          {showNewFolder && canEdit && (
            <div style={{ display: 'flex', gap: 6, marginBottom: 8, padding: '0 4px' }}>
              <input
                className="input"
                placeholder="Folder name..."
                value={newFolderName}
                onChange={(e) => setNewFolderName(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && handleCreateFolder()}
              />
              <button type="button" className="btn btn-primary btn-sm" onClick={handleCreateFolder}>
                Add
              </button>
            </div>
          )}

          <div className="nav-list">
            {folders.length === 0 && !showNewFolder && (
              <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', padding: '4px 8px', opacity: 0.75 }}>
                No folders yet.
              </div>
            )}
            {folders.map((folder) => (
              <div key={folder.id} style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                <button
                  type="button"
                  className={`nav-item ${selectedFolder === folder.id ? 'active' : ''}`}
                  onClick={() => setSelectedFolder(folder.id)}
                >
                  <span className="nav-item-left" style={{ gap: 8 }}>
                    <span
                      style={{
                        width: 22,
                        height: 22,
                        borderRadius: 7,
                        background: 'rgba(255,255,255,0.06)',
                        color: 'var(--text-muted)',
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        flexShrink: 0,
                      }}
                    >
                      <FolderIcon size={13} />
                    </span>
                    <span>{folder.name}</span>
                  </span>
                  <span className="count-pill">
                    {items.filter((i) => i.folder_id === folder.id && i.status === 'approved').length}
                  </span>
                </button>
                {myRole === 'admin' && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    style={{ padding: '6px', border: 'none', background: 'transparent', color: 'var(--text-muted)' }}
                    onClick={() => handleDeleteFolder(folder.id)}
                    title="Delete folder"
                  >
                    <Trash2 size={13} />
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      </aside>}

      <main className="main-area">
        <header className="topbar">
          <div className="room-meta">
            <button
              type="button"
              className="btn btn-sm"
              style={{ padding: '5px 8px', flexShrink: 0 }}
              onClick={toggleRoomSidebar}
              title={roomSidebarOpen ? 'Hide sidebar' : 'Show sidebar'}
              aria-label={roomSidebarOpen ? 'Hide room sidebar' : 'Show room sidebar'}
            >
              <Menu size={16} />
            </button>
            {room?.avatarUrl && (
              <img
                src={room.avatarUrl}
                alt={room?.name || session.name}
                style={{
                  width: 28,
                  height: 28,
                  borderRadius: 8,
                  objectFit: 'cover',
                  border: '1px solid var(--border-strong)',
                  flexShrink: 0,
                }}
              />
            )}
            <h2 style={{ margin: 0, fontSize: '1.15rem' }}>{room?.name || session.name}</h2>
            <button
              type="button"
              className="btn btn-sm"
              style={{ padding: '4px 7px' }}
              title={myRole === 'admin' ? 'Edit room name & photo' : 'Request room rename or photo update (requires Admin approval)'}
              onClick={() => {
                setEditRoomName(room?.name || session.name);
                setEditRoomAvatar(room?.avatarUrl || null);
                setShowRoomProfile(true);
              }}
            >
              <Edit3 size={13} />
            </button>
            <span className="room-code-pill">
              Code: {session.code}
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard.writeText(session.code);
                  setCopiedCode(true);
                  setTimeout(() => setCopiedCode(false), 2000);
                }}
                title="Copy room code"
                aria-label="Copy room code"
                style={{
                  background: 'transparent',
                  border: 'none',
                  padding: 2,
                  display: 'inline-flex',
                  alignItems: 'center',
                  color: copiedCode ? 'var(--success)' : 'var(--text-muted)',
                }}
              >
                {copiedCode ? <Check size={13} /> : <Copy size={13} />}
              </button>
            </span>
            <button type="button" className="btn btn-sm" onClick={copyInviteLink}>
              {copiedLink ? <Check size={14} color="var(--success)" /> : <Copy size={14} />}
              {copiedLink ? 'Invite Copied!' : 'Copy Invite'}
            </button>
            <button type="button" className="btn btn-sm" onClick={() => openChatChannel(chatChannel)}>
              <MessageCircle size={14} /> Chat
              {totalUnreadChat > 0 && (
                <span className="count-pill" style={{ background: 'var(--accent)', color: '#fff' }}>
                  {totalUnreadChat}
                </span>
              )}
            </button>
            <button type="button" className="btn btn-sm" onClick={() => setShowActivity(true)}>
              <Activity size={14} /> Activity ({activities.length})
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setSoundEnabled((s) => !s)}
              title={soundEnabled ? 'Mute notification chime' : 'Unmute notification chime'}
            >
              {soundEnabled ? <Bell size={14} /> : <BellOff size={14} />}
            </button>
            {myRole === 'admin' && (
              <>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={handleToggleSleepMode}
                  title={room?.isSleeping ? 'Wake room up so waiting members can enter' : 'Put room into Sleep Mode'}
                  style={
                    room?.isSleeping
                      ? { background: 'rgba(245, 158, 11, 0.18)', borderColor: 'rgba(245, 158, 11, 0.5)', color: '#fcd34d' }
                      : undefined
                  }
                >
                  {room?.isSleeping ? <Sun size={14} /> : <Moon size={14} />}
                  {room?.isSleeping ? 'Wake Room' : 'Sleep'}
                </button>
                <button type="button" className="btn btn-sm btn-primary" onClick={() => setShowAdmin(true)}>
                  <Shield size={14} /> Admin{roomEditRequests.length > 0 ? ` (${roomEditRequests.length})` : ''}
                </button>
              </>
            )}
            <ThemeSwitcher theme={theme} onChange={onChangeTheme} />
          </div>

          <div className="presence-row">
            {onlineMembers.map((m) => {
              const isSelf = m.name.toLowerCase() === session.memberName.toLowerCase();
              const memberInfo = roomMembers.find(
                (rm) => rm.member_name.toLowerCase() === m.name.toLowerCase(),
              );
              const avatarSrc = memberInfo?.avatar_url || (isSelf ? session.memberAvatar : undefined);
              return (
                <button
                  key={m.id}
                  type="button"
                  className="member-chip"
                  style={{ cursor: isSelf ? 'default' : 'pointer' }}
                  title={isSelf ? 'You' : `Click to privately message ${m.name}`}
                  onClick={() => !isSelf && openChatChannel(m.name)}
                >
                  <span className="online-dot" />
                  {avatarSrc && (
                    <img
                      src={avatarSrc}
                      alt={m.name}
                      style={{
                        width: 20,
                        height: 20,
                        borderRadius: '50%',
                        objectFit: 'cover',
                        flexShrink: 0,
                      }}
                    />
                  )}
                  {m.name}
                  {isSelf ? ' (you)' : ''}
                </button>
              );
            })}
          </div>
        </header>

        <div className="content-body">
          {room?.isSleeping && myRole === 'admin' && (
            <div
              className="editor-controls"
              style={{
                justifyContent: 'space-between',
                borderColor: 'rgba(245, 158, 11, 0.5)',
                background: 'rgba(245, 158, 11, 0.12)',
              }}
            >
              <span style={{ fontSize: '0.84rem', display: 'inline-flex', alignItems: 'center', gap: 8, color: '#fcd34d' }}>
                <Moon size={15} />
                <strong>Sleep Mode Active:</strong> Other members are in the waiting lobby and cannot perform any actions.
              </span>
              <button type="button" className="btn btn-sm btn-primary" onClick={handleToggleSleepMode}>
                <Sun size={14} /> Wake Up Room
              </button>
            </div>
          )}

          {(!isOnline || offlineCount > 0) && (
            <div
              className="editor-controls"
              style={{
                justifyContent: 'space-between',
                borderColor: 'rgba(234, 179, 8, 0.5)',
                background: 'rgba(234, 179, 8, 0.1)',
              }}
            >
              <span style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: '0.86rem', color: '#fde047' }}>
                <WifiOff size={16} />
                {!isOnline
                  ? `You are offline. ${offlineCount} upload(s) queued locally.`
                  : `${offlineCount} queued offline upload(s) ready to sync.`}
              </span>
              {isOnline && offlineCount > 0 && (
                <button type="button" className="btn btn-sm btn-primary" onClick={syncOfflineQueue}>
                  Sync Now
                </button>
              )}
            </div>
          )}

          {selectedFolder === 'duplicates' && duplicateItems.length > 0 && canEdit && (
            <div className="editor-controls" style={{ justifyContent: 'space-between' }}>
              <span style={{ fontSize: '0.86rem' }}>
                Found <strong>{duplicateItems.length}</strong> duplicate or visually similar photo(s).
              </span>
              <button type="button" className="btn btn-sm btn-danger" onClick={handleCleanDuplicates}>
                <Trash2 size={14} /> Clean All Duplicates
              </button>
            </div>
          )}

          {error && (
            <div className="error-banner" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
              <span style={{ flex: 1, minWidth: 200 }}>{error}</span>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                {/not found/i.test(error) && (
                  <button
                    type="button"
                    className="btn btn-sm btn-danger"
                    onClick={() => onRoomDeleted(session.code)}
                  >
                    Remove &amp; Return to Lobby
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-sm"
                  style={{ padding: '4px 6px', background: 'rgba(255,255,255,0.08)', borderColor: 'rgba(255,255,255,0.2)', color: 'inherit' }}
                  onClick={() => setError('')}
                  title="Dismiss message"
                  aria-label="Dismiss error"
                >
                  <X size={14} />
                </button>
              </div>
            </div>
          )}

          {canEdit && (
            <div
              className={`dropzone ${dragging ? 'dragging' : ''}`}
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={handleDrop}
            >
              <input
                ref={fileInputRef}
                type="file"
                multiple
                hidden
                onChange={(e) => e.target.files && handleUploadFiles(e.target.files)}
              />
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8 }}>
                <UploadCloud size={28} color="var(--accent)" />
                <div style={{ fontWeight: 600 }}>
                  {uploading
                    ? 'Uploading, auto-tagging & checking duplicates...'
                    : 'Drag & drop pics, videos, or any files here'}
                </div>
                <div style={{ fontSize: '0.82rem', color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', justifyContent: 'center' }}>
                  <Sparkles size={13} color="var(--accent)" />
                  Auto-tagged, EXIF-indexed, duplicate-checked &amp; offline-ready · Max {maxUploadMb} MB per file
                </div>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={uploading}
                  onClick={() => fileInputRef.current?.click()}
                >
                  Choose Local Files
                </button>
              </div>
            </div>
          )}

          <div className="toolbar">
            <div className="search-box">
              <Search size={15} />
              <input
                className="input"
                placeholder="Smart search: tags, camera, date, name, uploader..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>

            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {(
                [
                  { id: 'all', label: 'All', icon: Layers },
                  { id: 'image', label: 'Photos', icon: ImageIcon },
                  { id: 'video', label: 'Videos', icon: Film },
                  { id: 'audio', label: 'Audio', icon: Music },
                  { id: 'file', label: 'Files', icon: FileText },
                ] as const
              ).map(({ id, label, icon: Icon }) => (
                <button
                  key={id}
                  type="button"
                  className={`btn btn-sm ${kindFilter === id ? 'btn-primary' : ''}`}
                  onClick={() => setKindFilter(id)}
                >
                  <Icon size={14} /> {label}
                </button>
              ))}

              <button
                type="button"
                className="btn btn-sm"
                disabled={filteredItems.filter((i) => i.kind === 'image' || i.kind === 'video').length === 0}
                onClick={() => setShowSlideshow(true)}
              >
                <Play size={14} /> Slideshow
              </button>

              <button
                type="button"
                className="btn btn-sm"
                disabled={allApprovedCount === 0}
                onClick={() => setShowZipModal(true)}
                title="Download ZIP options"
              >
                <Archive size={14} /> Download ZIP{selectedIds.size > 0 ? ` (${selectedIds.size})` : ''}
              </button>
            </div>
          </div>

          {selectedIds.size > 0 && (
            <div className="editor-controls" style={{ justifyContent: 'space-between' }}>
              <span style={{ fontSize: '0.86rem' }}>
                <strong>{selectedIds.size}</strong> item(s) selected
              </span>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button type="button" className="btn btn-sm" onClick={selectAllVisible}>
                  Select All in View
                </button>
                <button type="button" className="btn btn-sm" onClick={clearSelection}>
                  Clear
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={(e) => {
                    e.stopPropagation();
                    const firstSelected = items.find((it) => selectedIds.has(it.id));
                    if (!firstSelected) return;
                    const rect = e.currentTarget.getBoundingClientRect();
                    setMediaMenu({ item: firstSelected, x: rect.left, y: rect.bottom + 6 });
                  }}
                >
                  <MessageCircle size={14} /> Discuss in Chat ({selectedIds.size})
                </button>
                <a
                  href={zipSelectedUrl}
                  className="btn btn-sm btn-primary"
                  style={{ textDecoration: 'none' }}
                >
                  <Archive size={14} /> Download Selected ZIP
                </a>
              </div>
            </div>
          )}

          {filteredItems.length === 0 && uploadingItems.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '48px 16px', color: 'var(--text-muted)' }}>
              No items match this view yet.
            </div>
          ) : (
            <div className="media-grid">
              {uploadingItems
                .filter((u) => {
                  if (kindFilter !== 'all' && u.kind !== kindFilter) return false;
                  if (selectedFolder === 'unfiled' && u.folderId) return false;
                  if (
                    selectedFolder !== 'all' &&
                    selectedFolder !== 'unfiled' &&
                    selectedFolder !== 'pending' &&
                    selectedFolder !== 'duplicates' &&
                    u.folderId !== selectedFolder
                  ) {
                    return false;
                  }
                  return true;
                })
                .map((u) => (
                  <article
                    key={u.tempId}
                    className="media-card"
                    style={{
                      borderColor: u.status === 'error' ? '#ef4444' : 'var(--accent)',
                      position: 'relative',
                    }}
                  >
                    <div className="media-thumb" style={{ cursor: 'default' }}>
                      {u.kind === 'image' && u.previewUrl ? (
                        <img src={u.previewUrl} alt={u.file.name} style={{ opacity: 0.45, filter: 'blur(1px)' }} />
                      ) : u.kind === 'video' && u.previewUrl ? (
                        <video src={u.previewUrl} muted playsInline style={{ opacity: 0.45 }} />
                      ) : (
                        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6, color: 'var(--text-muted)', opacity: 0.5 }}>
                          {u.kind === 'audio' ? <Music size={34} /> : <FileText size={34} />}
                        </div>
                      )}

                      <div
                        style={{
                          position: 'absolute',
                          inset: 0,
                          background: 'rgba(10, 12, 20, 0.55)',
                          display: 'flex',
                          flexDirection: 'column',
                          alignItems: 'center',
                          justifyContent: 'center',
                          gap: 8,
                          padding: 14,
                        }}
                      >
                        <UploadCloud size={24} color={u.status === 'error' ? '#ef4444' : 'var(--accent-text)'} />
                        <div style={{ fontSize: '0.78rem', fontWeight: 700, color: '#fff', textAlign: 'center' }}>
                          {u.status === 'error'
                            ? 'Upload failed'
                            : u.status === 'processing'
                              ? 'Finishing upload...'
                              : `Uploading ${u.progress}%`}
                        </div>
                        {u.status !== 'error' ? (
                          <div
                            style={{
                              width: '82%',
                              height: 6,
                              borderRadius: 999,
                              background: 'rgba(255, 255, 255, 0.2)',
                              overflow: 'hidden',
                            }}
                          >
                            <div
                              style={{
                                width: `${Math.max(6, u.progress)}%`,
                                height: '100%',
                                background: 'var(--accent)',
                                transition: 'width 0.2s ease',
                              }}
                            />
                          </div>
                        ) : (
                          <button
                            type="button"
                            className="btn btn-sm btn-danger"
                            onClick={() => {
                              if (u.previewUrl) URL.revokeObjectURL(u.previewUrl);
                              setUploadingItems((prev) => prev.filter((item) => item.tempId !== u.tempId));
                            }}
                          >
                            <X size={12} /> Dismiss
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="card-body">
                      <div style={{ fontWeight: 600, fontSize: '0.88rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {u.file.name}
                      </div>
                      <div style={{ fontSize: '0.75rem', color: u.status === 'error' ? '#fca5a5' : 'var(--text-muted)' }}>
                        {u.status === 'error'
                          ? u.error
                          : u.status === 'processing'
                            ? 'Saving to room...'
                            : `${Math.round(u.file.size / 1024)} KB · Uploading`}
                      </div>
                    </div>
                  </article>
                ))}
              {filteredItems.map((item) => (
                <MediaCard
                  key={item.id}
                  item={item}
                  myRole={myRole}
                  memberName={session.memberName}
                  selected={selectedIds.has(item.id)}
                  onToggleSelect={toggleSelectItem}
                  onOpen={(it) => {
                    setReturnToChat(null);
                    setActiveItemId(it.id);
                  }}
                  onMediaMenu={(it, e) => {
                    e.stopPropagation();
                    setMediaMenu({ item: it, x: e.clientX, y: e.clientY });
                  }}
                  onDelete={handleDeleteItem}
                  onApprove={(it) => api.approveItem(session.code, it.id, auth)}
                  onReject={(it) => api.rejectItem(session.code, it.id, auth)}
                />
              ))}
            </div>
          )}
        </div>
      </main>

      {toast && (
        <div
          style={{
            position: 'fixed',
            bottom: 20,
            right: 20,
            zIndex: 50,
            background: 'var(--bg-elevated)',
            border: '1px solid var(--accent)',
            padding: '10px 14px',
            borderRadius: 12,
            boxShadow: '0 10px 30px rgba(0,0,0,0.5)',
            fontSize: '0.85rem',
          }}
        >
          {toast}
        </div>
      )}

      <MediaEditorModal
        item={activeItem}
        folders={folders}
        roomCode={session.code}
        myRole={myRole}
        auth={auth}
        onClose={() => {
          if (returnToChat) {
            handleBackToChat();
          } else {
            setActiveItemId(null);
          }
        }}
        incomingComment={incomingComment}
        returnToChatLabel={
          returnToChat
            ? `Back to ${returnToChat.channel === 'group' ? 'Group Chat' : returnToChat.channel}`
            : null
        }
        onBackToChat={returnToChat ? handleBackToChat : undefined}
      />

      {/* Left-Click Media Reference Menu (Single or Multi-Selected) */}
      {mediaMenu && (() => {
        const useSelection = selectedIds.size > 1 && selectedIds.has(mediaMenu.item.id);
        const targetItems = useSelection
          ? items.filter((it) => selectedIds.has(it.id))
          : [mediaMenu.item];
        return (
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              position: 'fixed',
              left: Math.min(mediaMenu.x, window.innerWidth - 240),
              top: Math.min(mediaMenu.y, window.innerHeight - 280),
              zIndex: 980,
              width: 232,
              background: 'var(--bg-elevated)',
              border: '1px solid var(--border-strong)',
              borderRadius: 12,
              boxShadow: '0 16px 42px rgba(0, 0, 0, 0.55)',
              padding: 6,
              display: 'flex',
              flexDirection: 'column',
              gap: 2,
            }}
          >
            <div
              style={{
                padding: '4px 8px 6px',
                fontSize: '0.73rem',
                color: 'var(--text-muted)',
                borderBottom: '1px solid var(--border)',
                marginBottom: 4,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {useSelection ? `${targetItems.length} selected items` : mediaMenu.item.title}
            </div>
            {!useSelection && (
              <button
                type="button"
                className="nav-item"
                onClick={() => {
                  const target = mediaMenu.item;
                  setMediaMenu(null);
                  setReturnToChat(null);
                  setActiveItemId(target.id);
                }}
              >
                <span className="nav-item-left">
                  <Edit3 size={14} />
                  <span>Open / Edit Media</span>
                </span>
              </button>
            )}

            <div className="sidebar-section-title" style={{ padding: '6px 8px 2px', fontSize: '0.68rem' }}>
              {useSelection ? `Discuss ${targetItems.length} Items in Mini Chat` : 'Discuss in Mini Chat'}
            </div>
            <button
              type="button"
              className="nav-item"
              onClick={() => {
                setMediaMenu(null);
                setShowChat(false);
                setMiniChat({ open: true, channel: 'group', refItems: targetItems });
              }}
            >
              <span className="nav-item-left">
                <Hash size={14} color="var(--accent-text)" />
                <span>Group Chat</span>
              </span>
            </button>

            {[...chatGroups]
              .sort((a, b) => {
                const fa = favouriteChannels[`group:${a.id}`.toLowerCase()] ? 1 : 0;
                const fb = favouriteChannels[`group:${b.id}`.toLowerCase()] ? 1 : 0;
                if (fa !== fb) return fb - fa;
                return a.name.localeCompare(b.name);
              })
              .map((g) => {
                const isFav = Boolean(favouriteChannels[`group:${g.id}`.toLowerCase()]);
                return (
                  <button
                    key={g.id}
                    type="button"
                    className="nav-item"
                    onClick={() => {
                      setMediaMenu(null);
                      setShowChat(false);
                      setMiniChat({ open: true, channel: `group:${g.id}`, refItems: targetItems });
                    }}
                  >
                    <span className="nav-item-left" style={{ gap: 6 }}>
                      <Users size={13} color="var(--accent-text)" />
                      <span>{g.name}</span>
                      {isFav && <Heart size={11} fill="#f43f5e" color="#f43f5e" />}
                    </span>
                  </button>
                );
              })}

            {[...chatPeers]
              .sort((a, b) => {
                const fa = favouriteChannels[a.name.toLowerCase()] ? 1 : 0;
                const fb = favouriteChannels[b.name.toLowerCase()] ? 1 : 0;
                if (fa !== fb) return fb - fa;
                if (a.online !== b.online) return Number(b.online) - Number(a.online);
                return a.name.localeCompare(b.name);
              })
              .map((peer) => {
                const isFav = Boolean(favouriteChannels[peer.name.toLowerCase()]);
                return (
                  <button
                    key={peer.name}
                    type="button"
                    className="nav-item"
                    onClick={() => {
                      setMediaMenu(null);
                      setShowChat(false);
                      setMiniChat({ open: true, channel: peer.name, refItems: targetItems });
                    }}
                  >
                    <span className="nav-item-left">
                      <span
                        className="online-dot"
                        style={{
                          background: peer.online ? 'var(--success)' : 'var(--text-muted)',
                          opacity: peer.online ? 1 : 0.4,
                        }}
                      />
                      {peer.avatar && (
                        <img
                          src={peer.avatar}
                          alt={peer.name}
                          style={{ width: 18, height: 18, borderRadius: '50%', objectFit: 'cover' }}
                        />
                      )}
                      <span>{peer.name}</span>
                      {isFav && <Heart size={11} fill="#f43f5e" color="#f43f5e" />}
                    </span>
                  </button>
                );
              })}
          </div>
        );
      })()}

      {room && myRole === 'admin' && (
        <AdminModal
          open={showAdmin}
          onClose={() => setShowAdmin(false)}
          room={room}
          members={roomMembers}
          roomEditRequests={roomEditRequests}
          cloudStatus={cloudStatus}
          auth={auth}
          onSettingsUpdated={(s) => {
            setRoom((prev) => (prev ? { ...prev, ...s } : prev));
            setCloudStatus(s.cloudStatus);
          }}
          onMembersUpdated={setRoomMembers}
          onEditRequestsUpdated={setRoomEditRequests}
          onRoomProfileUpdated={({ name, avatarUrl }) => {
            setRoom((prev) => (prev ? { ...prev, name, avatarUrl } : prev));
          }}
          onRoomDeleted={() => onRoomDeleted(room.code)}
        />
      )}

      <Modal open={showMembers} onClose={() => setShowMembers(false)} labelledBy="members-ledger-title" maxWidth={460}>
        <div className="modal-shell">
          <div className="modal-header">
            <h1 id="members-ledger-title" style={{ margin: 0, fontSize: '1.05rem', display: 'flex', alignItems: 'center', gap: 8 }}>
              <Users size={18} color="var(--accent)" /> Members
              <span className="count-pill">
                {memberLedger.filter((m) => m.online).length} online · {memberLedger.length} total
              </span>
            </h1>
            <button type="button" className="btn btn-sm" onClick={() => setShowMembers(false)} aria-label="Close">
              <X size={16} />
            </button>
          </div>
          <div style={{ padding: 14, maxHeight: '62vh', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 8 }}>
            {memberLedger.length === 0 ? (
              <div style={{ textAlign: 'center', padding: 20, color: 'var(--text-muted)', fontSize: '0.84rem' }}>
                No members found.
              </div>
            ) : (
              memberLedger.map((m) => (
                <div
                  key={m.name.toLowerCase()}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 10,
                    padding: '9px 12px',
                    borderRadius: 12,
                    background: 'var(--bg-card)',
                    border: '1px solid var(--border)',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                    <span
                      className="online-dot"
                      title={m.online ? 'Online' : 'Offline'}
                      style={{
                        background: m.online ? '#22c55e' : '#64748b',
                        opacity: m.online ? 1 : 0.6,
                        flexShrink: 0,
                      }}
                    />
                    {m.avatar ? (
                      <img
                        src={m.avatar}
                        alt={m.name}
                        style={{ width: 30, height: 30, borderRadius: '50%', objectFit: 'cover', flexShrink: 0 }}
                      />
                    ) : (
                      <div
                        style={{
                          width: 30,
                          height: 30,
                          borderRadius: '50%',
                          background: 'var(--accent-soft)',
                          color: 'var(--accent-text)',
                          fontSize: '0.78rem',
                          fontWeight: 700,
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          flexShrink: 0,
                        }}
                      >
                        {m.name.charAt(0).toUpperCase()}
                      </div>
                    )}
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontWeight: 600, fontSize: '0.88rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {m.name} {m.isSelf ? '(you)' : ''}
                      </div>
                      <div style={{ fontSize: '0.72rem', color: m.online ? '#4ade80' : 'var(--text-muted)' }}>
                        {m.online ? 'Online' : 'Offline'}
                      </div>
                    </div>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                    <span className="tag-chip" style={{ textTransform: 'capitalize' }}>
                      {m.role}
                    </span>
                    {!m.isSelf && (
                      <button
                        type="button"
                        className="btn btn-sm"
                        style={{ padding: '4px 8px' }}
                        title={`Message ${m.name}`}
                        onClick={() => {
                          setShowMembers(false);
                          openChatChannel(m.name);
                        }}
                      >
                        <MessageCircle size={13} />
                      </button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </Modal>

      <Modal open={showRoomProfile} onClose={() => setShowRoomProfile(false)} labelledBy="room-profile-title">
        <div className="modal-shell" style={{ maxWidth: 440, margin: '0 auto' }}>
          <div className="modal-header">
            <h1 id="room-profile-title" style={{ margin: 0, fontSize: '1.05rem', display: 'flex', alignItems: 'center', gap: 8 }}>
              <Edit3 size={17} color="var(--accent)" /> Edit Room Name &amp; Photo
            </h1>
            <button type="button" className="btn btn-sm" onClick={() => setShowRoomProfile(false)} aria-label="Close">
              <X size={16} />
            </button>
          </div>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setSavingRoomProfile(true);
              setError('');
              try {
                const res = await api.updateRoomProfile(
                  session.code,
                  { name: editRoomName.trim(), avatarUrl: editRoomAvatar },
                  auth
                );
                if (res.applied && res.room) {
                  setRoom((prev) => (prev ? { ...prev, name: res.room!.name, avatarUrl: res.room!.avatarUrl } : prev));
                  showToast('Room name & photo updated!');
                } else {
                  showToast('Request sent! Waiting for Admin/Creator approval.');
                }
                setShowRoomProfile(false);
              } catch (err) {
                setError(err instanceof Error ? err.message : 'Failed to update room');
              } finally {
                setSavingRoomProfile(false);
              }
            }}
            style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 14 }}
          >
            {myRole !== 'admin' && (
              <div
                style={{
                  padding: '8px 10px',
                  borderRadius: 10,
                  background: 'rgba(99, 102, 241, 0.12)',
                  border: '1px solid rgba(99, 102, 241, 0.35)',
                  fontSize: '0.78rem',
                  color: 'var(--accent-text)',
                }}
              >
                Changes will only appear after the Room Creator / Admin approves your request.
              </div>
            )}

            <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
              <label style={{ cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 12 }}>
                {editRoomAvatar ? (
                  <img
                    src={editRoomAvatar}
                    alt="Room avatar"
                    style={{ width: 56, height: 56, borderRadius: 14, objectFit: 'cover', border: '1px solid var(--border-strong)' }}
                  />
                ) : (
                  <div
                    style={{
                      width: 56,
                      height: 56,
                      borderRadius: 14,
                      background: 'var(--bg-card)',
                      border: '1px dashed var(--border-strong)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      color: 'var(--text-muted)',
                    }}
                  >
                    <ImageIcon size={22} />
                  </div>
                )}
                <input
                  type="file"
                  accept="image/*"
                  hidden
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    const dataUrl = await resizeImageToAvatarDataUrl(file, 160).catch(() => null);
                    if (dataUrl) setEditRoomAvatar(dataUrl);
                    e.target.value = '';
                  }}
                />
                <div>
                  <div style={{ fontWeight: 600, fontSize: '0.86rem' }}>Room Profile Photo</div>
                  <div style={{ fontSize: '0.74rem', color: 'var(--accent-text)' }}>Click to upload / change</div>
                </div>
              </label>
              {editRoomAvatar && (
                <button
                  type="button"
                  className="btn btn-sm"
                  style={{ marginLeft: 'auto' }}
                  onClick={() => setEditRoomAvatar(null)}
                >
                  Remove
                </button>
              )}
            </div>

            <div className="field" style={{ marginBottom: 0 }}>
              <label htmlFor="edit-room-name-input">Room Name</label>
              <input
                id="edit-room-name-input"
                className="input"
                value={editRoomName}
                onChange={(e) => setEditRoomName(e.target.value)}
                required
              />
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button type="button" className="btn btn-sm" onClick={() => setShowRoomProfile(false)}>
                Cancel
              </button>
              <button type="submit" className="btn btn-sm btn-primary" disabled={savingRoomProfile}>
                {savingRoomProfile
                  ? 'Saving...'
                  : myRole === 'admin'
                    ? 'Save Changes'
                    : 'Submit for Approval'}
              </button>
            </div>
          </form>
        </div>
      </Modal>

      <SlideshowModal
        open={showSlideshow}
        items={filteredItems}
        onClose={() => setShowSlideshow(false)}
      />

      <Modal open={showActivity} onClose={() => setShowActivity(false)} labelledBy="activity-title">
        <div className="modal-shell">
          <div className="modal-header">
            <h1 id="activity-title" style={{ margin: 0, fontSize: '1.05rem', display: 'flex', alignItems: 'center', gap: 8 }}>
              <Activity size={18} color="var(--accent)" /> Room Activity Feed
            </h1>
            <button type="button" className="btn btn-sm" onClick={() => setShowActivity(false)} aria-label="Close">
              <X size={16} />
            </button>
          </div>
          <div style={{ padding: 20, overflowY: 'auto', maxHeight: '70vh', display: 'flex', flexDirection: 'column', gap: 8 }}>
            {activities.length === 0 && (
              <div style={{ color: 'var(--text-muted)', fontSize: '0.85rem' }}>No activity yet.</div>
            )}
            {activities.map((a) => (
              <div
                key={a.id}
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  gap: 12,
                  padding: '9px 12px',
                  borderRadius: 10,
                  background: 'var(--bg-card)',
                  border: '1px solid var(--border)',
                  fontSize: '0.84rem',
                }}
              >
                <div>
                  <strong style={{ color: '#c7d2fe' }}>{a.actor}</strong>{' '}
                  <span>{a.action.replace(/_/g, ' ')}</span>{' '}
                  {a.target_title && <strong>{a.target_title}</strong>}
                  {a.details && <span style={{ color: 'var(--text-muted)' }}> — {a.details}</span>}
                </div>
                <span style={{ fontSize: '0.74rem', color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>
                  {new Date(a.created_at).toLocaleTimeString()}
                </span>
              </div>
            ))}
          </div>
        </div>
      </Modal>
      <Modal open={showZipModal} onClose={() => setShowZipModal(false)} labelledBy="zip-modal-title">
        <div className="modal-shell">
          <div className="modal-header">
            <h1 id="zip-modal-title" style={{ margin: 0, fontSize: '1.05rem', display: 'flex', alignItems: 'center', gap: 8 }}>
              <Archive size={18} color="var(--accent)" /> Download ZIP Options
            </h1>
            <button type="button" className="btn btn-sm" onClick={() => setShowZipModal(false)} aria-label="Close">
              <X size={16} />
            </button>
          </div>
          <div style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 12 }}>
            <a
              href={zipAllUrl}
              onClick={() => setShowZipModal(false)}
              className="btn"
              style={{ justifyContent: 'space-between', textDecoration: 'none', padding: '14px 16px' }}
            >
              <span>
                <strong>All Items in Room</strong>
                <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>
                  Download every approved photo, video, and file
                </div>
              </span>
              <span className="count-pill">{allApprovedCount} files</span>
            </a>

            <a
              href={zipFolderUrl}
              onClick={() => setShowZipModal(false)}
              className="btn"
              style={{ justifyContent: 'space-between', textDecoration: 'none', padding: '14px 16px' }}
            >
              <span>
                <strong>Current Folder / View</strong>
                <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>
                  Download items in the currently selected folder
                </div>
              </span>
              <span className="count-pill">{folderApprovedCount} files</span>
            </a>

            {selectedIds.size > 0 ? (
              <a
                href={zipSelectedUrl}
                onClick={() => setShowZipModal(false)}
                className="btn btn-primary"
                style={{ justifyContent: 'space-between', textDecoration: 'none', padding: '14px 16px' }}
              >
                <span>
                  <strong>Selected Items Only</strong>
                  <div style={{ fontSize: '0.78rem', opacity: 0.9 }}>
                    Download only the items you checked
                  </div>
                </span>
                <span className="count-pill" style={{ background: 'rgba(255,255,255,0.2)', color: '#fff' }}>
                  {selectedIds.size} selected
                </span>
              </a>
            ) : (
              <div
                style={{
                  padding: '12px 14px',
                  borderRadius: 10,
                  background: 'var(--bg-card)',
                  border: '1px dashed var(--border-strong)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 10,
                  fontSize: '0.84rem',
                  color: 'var(--text-muted)',
                }}
              >
                <span>Want to download specific items? Use the checkbox on any card or select all in view.</span>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => {
                    selectAllVisible();
                    setShowZipModal(false);
                  }}
                >
                  Select All
                </button>
              </div>
            )}
          </div>
        </div>
      </Modal>
      <ChatModal
        open={showChat}
        onClose={() => setShowChat(false)}
        roomCode={session.code}
        myRole={myRole}
        auth={auth}
        messages={messages}
        chatGroups={chatGroups}
        onChatGroupCreated={(group) =>
          setChatGroups((prev) => (prev.some((g) => g.id === group.id) ? prev : [...prev, group]))
        }
        onChatGroupUpdated={(group) =>
          setChatGroups((prev) =>
            prev.some((g) => g.id === group.id)
              ? prev.map((g) => (g.id === group.id ? group : g))
              : [...prev, group]
          )
        }
        onChatGroupDeleted={(id) => {
          setChatGroups((prev) => prev.filter((g) => g.id !== id));
          setMessages((prev) => prev.filter((m) => m.recipient !== `group:${id}`));
          setChatChannel((curr) => (curr === `group:${id}` ? 'group' : curr));
        }}
        items={items}
        members={roomMembers}
        onlineMembers={onlineMembers}
        unreadByChannel={unreadByChannel}
        mutedChannels={mutedChannels}
        onToggleMuteChannel={toggleMuteChannel}
        favouriteChannels={favouriteChannels}
        onToggleFavouriteChannel={toggleFavouriteChannel}
        holds={holds}
        onHoldUpdated={(hold) =>
          setHolds((prev) =>
            prev.some((h) => h.id === hold.id) ? prev.map((h) => (h.id === hold.id ? hold : h)) : [hold, ...prev]
          )
        }
        activeChannel={chatChannel}
        onSelectChannel={openChatChannel}
        onStartCall={(req) => {
          setShowChat(false);
          setOutgoingCall(req);
        }}
        onOpenMediaRef={(itemId) => openMediaFromChat(itemId, 'full', chatChannel)}
      />

      <MiniChatWidget
        open={miniChat.open}
        onClose={() => setMiniChat((prev) => ({ ...prev, open: false, refItems: [] }))}
        onExpandToFull={() => {
          const ch = miniChat.channel;
          setMiniChat((prev) => ({ ...prev, open: false }));
          openChatChannel(ch);
        }}
        roomCode={session.code}
        auth={auth}
        activeChannel={miniChat.channel}
        messages={messages}
        members={roomMembers}
        onlineMembers={onlineMembers}
        pendingRefItems={miniChat.refItems}
        onRemoveRefItem={(id) =>
          setMiniChat((prev) => ({ ...prev, refItems: prev.refItems.filter((it) => it.id !== id) }))
        }
        onClearRefItems={() => setMiniChat((prev) => ({ ...prev, refItems: [] }))}
        onOpenMediaRef={(itemId) => openMediaFromChat(itemId, 'mini', miniChat.channel)}
      />

      <VoiceCallOverlay
        roomCode={session.code}
        memberName={session.memberName}
        auth={auth}
        outgoingCall={outgoingCall}
        onClearCall={() => setOutgoingCall(null)}
      />
    </div>
  );
}
