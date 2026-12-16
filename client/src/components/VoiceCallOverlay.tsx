import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { Eye, EyeOff, GripHorizontal, Maximize2, Mic, MicOff, Minimize2, Minus, MonitorOff, MonitorUp, Phone, PhoneIncoming, PhoneOff, Video, VideoOff, Volume2 } from 'lucide-react';
import { api, type AuthContext } from '../lib/api';
import { getSocket } from '../lib/socket';

export interface ActiveCallRequest {
  mode: 'dm' | 'group';
  peerName: string; // target member for DM, or 'Group Voice Call'
  callType?: 'audio' | 'video';
  groupId?: string; // e.g. 'group:<uuid>' for Private Chat Groups
  groupName?: string;
}

interface VoiceCallOverlayProps {
  roomCode: string;
  memberName: string;
  auth: AuthContext;
  outgoingCall: ActiveCallRequest | null;
  onClearCall: () => void;
}

const ICE_SERVERS: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ],
};

function playRingtoneBeep() {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(523.25, ctx.currentTime);
    osc.frequency.setValueAtTime(659.25, ctx.currentTime + 0.16);
    gain.gain.setValueAtTime(0.06, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.4);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.4);
  } catch {}
}

export function VoiceCallOverlay({
  roomCode,
  memberName,
  auth,
  outgoingCall,
  onClearCall,
}: VoiceCallOverlayProps) {
  const [incoming, setIncoming] = useState<{
    caller: string;
    mode: 'dm' | 'group';
    callType: 'audio' | 'video';
    groupId?: string;
    groupName?: string;
  } | null>(null);
  const [inCall, setInCall] = useState(false);
  const [callLabel, setCallLabel] = useState('');
  const [callType, setCallType] = useState<'audio' | 'video'>('audio');
  const [connectedPeers, setConnectedPeers] = useState<string[]>([]);
  const [remoteStreams, setRemoteStreams] = useState<Array<{ peerName: string; stream: MediaStream }>>([]);
  const [muted, setMuted] = useState(false);
  const [camOff, setCamOff] = useState(false);
  const [screenSharing, setScreenSharing] = useState(false);
  const [screenAllowedPeers, setScreenAllowedPeers] = useState<string[]>([]);
  const [isFullScreen, setIsFullScreen] = useState(false);
  const [isMinimized, setIsMinimized] = useState(false);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const [focusedVideo, setFocusedVideo] = useState<'self' | string | null>(null);
  const [seconds, setSeconds] = useState(0);
  const [statusText, setStatusText] = useState('');

  const localStreamRef = useRef<MediaStream | null>(null);
  const screenStreamRef = useRef<MediaStream | null>(null);
  const screenAllowedPeersRef = useRef<Set<string>>(new Set());
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(null);
  const peersRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const videoSendersRef = useRef<Map<string, RTCRtpSender>>(new Map());
  const remoteAudiosRef = useRef<Map<string, HTMLAudioElement>>(new Map());
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const ringTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const callMetaRef = useRef<{
    mode: 'dm' | 'group';
    label: string;
    groupId?: string;
    callType: 'audio' | 'video';
    accepted: boolean;
    seconds: number;
  }>({
    mode: 'dm',
    label: '',
    callType: 'audio',
    accepted: false,
    seconds: 0,
  });
  const callLoggedRef = useRef(false);

  const callPrefix = (type: 'audio' | 'video') => (type === 'video' ? 'Video call' : 'Voice call');
  const missedLabel = (type: 'audio' | 'video') => (type === 'video' ? 'Missed video call' : 'Missed voice call');
  const declinedLabel = (type: 'audio' | 'video') => (type === 'video' ? 'Video call declined' : 'Voice call declined');

  function logCallToChat(summary: string, mode: 'dm' | 'group', label: string, groupId?: string) {
    if (callLoggedRef.current) return;
    callLoggedRef.current = true;
    const recipient = groupId ? groupId : mode === 'dm' && label ? label : null;
    api
      .sendMessage(
        roomCode,
        summary,
        recipient,
        auth,
        { msgType: 'call' }
      )
      .catch((err) => {
        console.error('Failed to save call log message:', err);
      });
  }

  async function ensureLocalMic(type: 'audio' | 'video' = callMetaRef.current.callType) {
    if (localStreamRef.current) return localStreamRef.current;
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: true,
      video: type === 'video' ? { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } } : false,
    });
    localStreamRef.current = stream;
    if (localVideoRef.current && type === 'video') {
      localVideoRef.current.srcObject = stream;
    }
    return stream;
  }

  const setLocalVideoEl = (el: HTMLVideoElement | null) => {
    localVideoRef.current = el;
    const activeStream = screenStreamRef.current || localStreamRef.current;
    if (el && activeStream && el.srcObject !== activeStream) {
      el.srcObject = activeStream;
    }
  };

  useEffect(() => {
    if (inCall && callType === 'video' && localVideoRef.current && localStreamRef.current) {
      localVideoRef.current.srcObject = screenStreamRef.current || localStreamRef.current;
    }
  }, [inCall, callType, focusedVideo]);

  function cleanupAll() {
    if (timerRef.current) clearInterval(timerRef.current);
    timerRef.current = null;
    if (ringTimerRef.current) clearInterval(ringTimerRef.current);
    ringTimerRef.current = null;

    for (const pc of peersRef.current.values()) {
      pc.close();
    }
    peersRef.current.clear();
    videoSendersRef.current.clear();
    screenAllowedPeersRef.current.clear();

    for (const audio of remoteAudiosRef.current.values()) {
      audio.srcObject = null;
      audio.remove();
    }
    remoteAudiosRef.current.clear();

    localStreamRef.current?.getTracks().forEach((t) => t.stop());
    localStreamRef.current = null;
    screenStreamRef.current?.getTracks().forEach((t) => t.stop());
    screenStreamRef.current = null;

    setInCall(false);
    setIncoming(null);
    setConnectedPeers([]);
    setRemoteStreams([]);
    setSeconds(0);
    setMuted(false);
    setCamOff(false);
    setScreenSharing(false);
    setScreenAllowedPeers([]);
    setIsFullScreen(false);
    setIsMinimized(false);
    setPos(null);
    setFocusedVideo(null);
    setCallType('audio');
    setStatusText('');
    callMetaRef.current = { mode: 'dm', label: '', callType: 'audio', accepted: false, seconds: 0 };
    onClearCall();
  }

  function createPeer(peerName: string, stream: MediaStream) {
    const key = peerName.toLowerCase();
    const existing = peersRef.current.get(key);
    if (existing) return existing;

    const pc = new RTCPeerConnection(ICE_SERVERS);
    peersRef.current.set(key, pc);

    const activeScreenTrack = screenStreamRef.current?.getVideoTracks()[0];
    const allowScreenForPeer = Boolean(activeScreenTrack && screenAllowedPeersRef.current.has(key));
    for (const track of stream.getTracks()) {
      if (track.kind === 'video') {
        const sender =
          allowScreenForPeer && activeScreenTrack
            ? pc.addTrack(activeScreenTrack, screenStreamRef.current!)
            : pc.addTrack(track, stream);
        videoSendersRef.current.set(key, sender);
      } else {
        pc.addTrack(track, stream);
      }
    }

    pc.onicecandidate = (e) => {
      if (e.candidate) {
        getSocket().emit('call:ice', {
          roomCode,
          target: peerName,
          sender: memberName,
          candidate: e.candidate,
        });
      }
    };

    pc.ontrack = (e) => {
      const remoteStream = e.streams[0];
      if (!remoteStream) return;
      if (callMetaRef.current.callType === 'video') {
        setRemoteStreams((prev) => {
          const exists = prev.some((p) => p.peerName.toLowerCase() === key);
          if (exists) {
            return prev.map((p) => (p.peerName.toLowerCase() === key ? { peerName, stream: remoteStream } : p));
          }
          return [...prev, { peerName, stream: remoteStream }];
        });
      } else {
        let audio = remoteAudiosRef.current.get(key);
        if (!audio) {
          audio = document.createElement('audio');
          audio.autoplay = true;
          document.body.appendChild(audio);
          remoteAudiosRef.current.set(key, audio);
        }
        audio.srcObject = remoteStream;
        audio.play().catch(() => {});
      }
      setConnectedPeers((prev) => (prev.includes(peerName) ? prev : [...prev, peerName]));
      setStatusText('Connected');
    };

    return pc;
  }

  // Start outgoing call when requested
  useEffect(() => {
    if (!outgoingCall) return;
    let cancelled = false;

    (async () => {
      const reqType: 'audio' | 'video' = outgoingCall.callType === 'video' ? 'video' : 'audio';
      try {
        await ensureLocalMic(reqType);
        if (cancelled) return;
        setInCall(true);
        const label =
          outgoingCall.mode === 'group'
            ? outgoingCall.groupName
              ? `${outgoingCall.groupName} · ${reqType === 'video' ? 'Video' : 'Voice'}`
              : reqType === 'video'
                ? 'Group Video Call'
                : 'Group Voice Call'
            : outgoingCall.peerName;
        callLoggedRef.current = false;
        callMetaRef.current = {
          mode: outgoingCall.mode,
          label,
          groupId: outgoingCall.groupId,
          callType: reqType,
          accepted: false,
          seconds: 0,
        };
        setCallType(reqType);
        setCallLabel(label);
        setStatusText('Calling...');
        setSeconds(0);
        if (timerRef.current) clearInterval(timerRef.current);
        timerRef.current = setInterval(() => {
          callMetaRef.current.seconds += 1;
          setSeconds((s) => s + 1);
        }, 1000);

        getSocket().emit('call:invite', {
          roomCode,
          target: outgoingCall.mode === 'dm' ? outgoingCall.peerName : null,
          caller: memberName,
          mode: outgoingCall.mode,
          callType: reqType,
          groupId: outgoingCall.groupId || null,
          groupName: outgoingCall.groupName || null,
        });
      } catch {
        alert(
          reqType === 'video'
            ? 'Camera and microphone access are needed to make a video call.'
            : 'Microphone access is needed to make a voice call.'
        );
        cleanupAll();
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [outgoingCall]);

  // Ringtone when incoming call modal is visible
  useEffect(() => {
    if (!incoming) {
      if (ringTimerRef.current) clearInterval(ringTimerRef.current);
      ringTimerRef.current = null;
      return;
    }
    playRingtoneBeep();
    ringTimerRef.current = setInterval(playRingtoneBeep, 2000);
    return () => {
      if (ringTimerRef.current) clearInterval(ringTimerRef.current);
      ringTimerRef.current = null;
    };
  }, [incoming]);

  // Socket.IO WebRTC signaling listeners
  useEffect(() => {
    const socket = getSocket();

    const onIncoming = ({
      caller,
      mode,
      callType: incType,
      groupId,
      groupName,
    }: {
      caller: string;
      mode: 'dm' | 'group';
      callType?: 'audio' | 'video';
      groupId?: string;
      groupName?: string;
    }) => {
      if (caller.toLowerCase() === memberName.toLowerCase()) return;
      if (inCall) return;
      setIncoming({ caller, mode, callType: incType === 'video' ? 'video' : 'audio', groupId, groupName });
    };

    const onAccepted = async ({ acceptor }: { acceptor: string }) => {
      if (!inCall || !acceptor) return;
      if (acceptor.toLowerCase() === memberName.toLowerCase()) return;
      callMetaRef.current.accepted = true;
      try {
        const stream = await ensureLocalMic(callMetaRef.current.callType);
        const pc = createPeer(acceptor, stream);
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        socket.emit('call:offer', {
          roomCode,
          target: acceptor,
          sender: memberName,
          sdp: offer,
        });
      } catch {}
    };

    const onDeclined = ({ decliner }: { decliner: string }) => {
      setStatusText(`${decliner} declined`);
      logCallToChat(
        declinedLabel(callMetaRef.current.callType),
        callMetaRef.current.mode,
        callMetaRef.current.label,
        callMetaRef.current.groupId
      );
      setTimeout(() => {
        if (peersRef.current.size === 0) cleanupAll();
      }, 1000);
    };

    const onOffer = async ({ sender, sdp }: { sender: string; sdp: RTCSessionDescriptionInit }) => {
      if (!inCall || !sender) return;
      try {
        const stream = await ensureLocalMic(callMetaRef.current.callType);
        const pc = createPeer(sender, stream);
        await pc.setRemoteDescription(new RTCSessionDescription(sdp));
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        socket.emit('call:answer', {
          roomCode,
          target: sender,
          sender: memberName,
          sdp: answer,
        });
      } catch {}
    };

    const onAnswer = async ({ sender, sdp }: { sender: string; sdp: RTCSessionDescriptionInit }) => {
      const pc = peersRef.current.get(sender.toLowerCase());
      if (pc) {
        await pc.setRemoteDescription(new RTCSessionDescription(sdp)).catch(() => {});
      }
    };

    const onIce = async ({ sender, candidate }: { sender: string; candidate: RTCIceCandidateInit }) => {
      const pc = peersRef.current.get(sender.toLowerCase());
      if (pc && candidate) {
        await pc.addIceCandidate(new RTCIceCandidate(candidate)).catch(() => {});
      }
    };

    const onEnded = ({ sender, mode, reason }: { sender: string; mode: 'dm' | 'group'; reason?: string }) => {
      if (incoming && incoming.caller.toLowerCase() === sender?.toLowerCase()) {
        setIncoming(null);
        return;
      }
      if (mode === 'dm') {
        if (reason === 'disconnect' && inCall) {
          const meta = callMetaRef.current;
          const summary = meta.accepted || peersRef.current.size > 0
            ? `${callPrefix(meta.callType)} · ${formatDuration(meta.seconds)}`
            : missedLabel(meta.callType);
          logCallToChat(summary, meta.mode, meta.label, meta.groupId);
        }
        cleanupAll();
      } else if (sender) {
        const key = sender.toLowerCase();
        peersRef.current.get(key)?.close();
        peersRef.current.delete(key);
        setConnectedPeers((prev) => prev.filter((p) => p.toLowerCase() !== key));
        setRemoteStreams((prev) => prev.filter((p) => p.peerName.toLowerCase() !== key));
        if (peersRef.current.size === 0) {
          if (reason === 'disconnect' && inCall) {
            const meta = callMetaRef.current;
            const summary = meta.accepted
              ? `${callPrefix(meta.callType)} · ${formatDuration(meta.seconds)}`
              : missedLabel(meta.callType);
            logCallToChat(summary, meta.mode, meta.label, meta.groupId);
          }
          cleanupAll();
        }
      }
    };

    socket.on('call:incoming', onIncoming);
    socket.on('call:accepted', onAccepted);
    socket.on('call:declined', onDeclined);
    socket.on('call:offer', onOffer);
    socket.on('call:answer', onAnswer);
    socket.on('call:ice', onIce);
    socket.on('call:ended', onEnded);

    return () => {
      socket.off('call:incoming', onIncoming);
      socket.off('call:accepted', onAccepted);
      socket.off('call:declined', onDeclined);
      socket.off('call:offer', onOffer);
      socket.off('call:answer', onAnswer);
      socket.off('call:ice', onIce);
      socket.off('call:ended', onEnded);
    };
  }, [roomCode, memberName, inCall, incoming]);

  async function acceptIncomingCall() {
    if (!incoming) return;
    const incType = incoming.callType;
    try {
      await ensureLocalMic(incType);
      setInCall(true);
      const label =
        incoming.mode === 'group'
          ? incoming.groupName
            ? `${incoming.groupName} · ${incType === 'video' ? 'Video' : 'Voice'}`
            : incType === 'video'
              ? 'Group Video Call'
              : 'Group Voice Call'
          : incoming.caller;
      callLoggedRef.current = false;
      callMetaRef.current = {
        mode: incoming.mode,
        label,
        groupId: incoming.groupId,
        callType: incType,
        accepted: true,
        seconds: 0,
      };
      setCallType(incType);
      setCallLabel(label);
      setStatusText('Connecting...');
      setSeconds(0);
      if (timerRef.current) clearInterval(timerRef.current);
      timerRef.current = setInterval(() => {
        callMetaRef.current.seconds += 1;
        setSeconds((s) => s + 1);
      }, 1000);

      getSocket().emit('call:accept', {
        roomCode,
        target: incoming.caller,
        acceptor: memberName,
        mode: incoming.mode,
        callType: incType,
        groupId: incoming.groupId || null,
      });
      setIncoming(null);
    } catch {
      alert(
        incType === 'video'
          ? 'Camera and microphone permissions are required to join the video call.'
          : 'Microphone permission is required to join the voice call.'
      );
      declineIncomingCall();
    }
  }

  function declineIncomingCall() {
    if (!incoming) return;
    getSocket().emit('call:decline', {
      roomCode,
      target: incoming.caller,
      decliner: memberName,
    });
    setIncoming(null);
  }

  function toggleMute() {
    const next = !muted;
    setMuted(next);
    localStreamRef.current?.getAudioTracks().forEach((t) => {
      t.enabled = !next;
    });
  }

  function toggleCamera() {
    const next = !camOff;
    setCamOff(next);
    localStreamRef.current?.getVideoTracks().forEach((t) => {
      t.enabled = !next;
    });
  }

  async function syncVideoTracksForPeers() {
    const screenTrack = screenStreamRef.current?.getVideoTracks()[0] || null;
    const camTrack = localStreamRef.current?.getVideoTracks()[0] || null;

    for (const [key, pc] of peersRef.current.entries()) {
      const sender =
        videoSendersRef.current.get(key) ||
        pc.getSenders().find((s) => s.track?.kind === 'video');
      if (!sender) continue;
      const shouldSendScreen = Boolean(screenTrack && screenAllowedPeersRef.current.has(key));
      await sender.replaceTrack(shouldSendScreen ? screenTrack : camTrack).catch(() => {});
    }
  }

  async function stopScreenShare() {
    screenStreamRef.current?.getTracks().forEach((t) => t.stop());
    screenStreamRef.current = null;
    screenAllowedPeersRef.current.clear();
    setScreenAllowedPeers([]);
    setScreenSharing(false);
    await syncVideoTracksForPeers();
    if (localVideoRef.current && localStreamRef.current) {
      localVideoRef.current.srcObject = localStreamRef.current;
    }
  }

  async function toggleScreenShare() {
    if (screenSharing) {
      await stopScreenShare();
      return;
    }
    try {
      const screenStream = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: false,
      });
      const screenTrack = screenStream.getVideoTracks()[0];
      if (!screenTrack) return;

      screenStreamRef.current = screenStream;
      const initialAllowed = connectedPeers.map((p) => p.toLowerCase());
      screenAllowedPeersRef.current = new Set(initialAllowed);
      setScreenAllowedPeers(initialAllowed);
      setScreenSharing(true);
      await syncVideoTracksForPeers();
      if (localVideoRef.current) {
        localVideoRef.current.srcObject = screenStream;
      }
      screenTrack.onended = () => {
        stopScreenShare().catch(() => {});
      };
    } catch {
      // User cancelled screen share picker or browser blocked display capture
    }
  }

  async function togglePeerScreenVisibility(peerName: string) {
    const key = peerName.toLowerCase();
    const next = new Set(screenAllowedPeersRef.current);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    screenAllowedPeersRef.current = next;
    setScreenAllowedPeers(Array.from(next));
    await syncVideoTracksForPeers();
  }

  async function setAllScreenVisibility(allowAll: boolean) {
    const next = allowAll ? new Set(connectedPeers.map((p) => p.toLowerCase())) : new Set<string>();
    screenAllowedPeersRef.current = next;
    setScreenAllowedPeers(Array.from(next));
    await syncVideoTracksForPeers();
  }

  function hangUp() {
    const meta = callMetaRef.current;
    const wasConnected = meta.accepted || connectedPeers.length > 0;
    const summary = wasConnected
      ? `${callPrefix(meta.callType)} · ${formatDuration(meta.seconds)}`
      : missedLabel(meta.callType);

    logCallToChat(summary, meta.mode, meta.label, meta.groupId);

    getSocket().emit('call:end', {
      roomCode,
      target: meta.mode === 'dm' ? meta.label : null,
      sender: memberName,
      mode: meta.mode,
      groupId: meta.groupId || null,
    });
    cleanupAll();
  }

  const formatDuration = (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  };

  if (!incoming && !inCall) return null;

  const fullScreenActive = inCall && callType === 'video' && isFullScreen;
  const minimizedActive = inCall && isMinimized && !fullScreenActive;

  function handleDragStart(e: ReactPointerEvent<HTMLDivElement>) {
    if (fullScreenActive) return;
    if ((e.target as HTMLElement).closest('button')) return;
    const el = cardRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    dragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      origX: rect.left,
      origY: rect.top,
    };

    const onMove = (ev: PointerEvent) => {
      if (!dragRef.current || !cardRef.current) return;
      const dx = ev.clientX - dragRef.current.startX;
      const dy = ev.clientY - dragRef.current.startY;
      const w = cardRef.current.offsetWidth || 260;
      const h = cardRef.current.offsetHeight || 60;
      const nextX = Math.max(8, Math.min(window.innerWidth - w - 8, dragRef.current.origX + dx));
      const nextY = Math.max(8, Math.min(window.innerHeight - h - 8, dragRef.current.origY + dy));
      setPos({ x: nextX, y: nextY });
    };

    const onUp = () => {
      dragRef.current = null;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  }

  return (
    <div
      ref={cardRef}
      style={{
        position: 'fixed',
        top: fullScreenActive ? 0 : pos ? pos.y : 18,
        right: fullScreenActive ? 0 : pos ? 'auto' : 18,
        left: fullScreenActive ? 0 : pos ? pos.x : 'auto',
        bottom: fullScreenActive ? 0 : 'auto',
        zIndex: 9999,
        width: fullScreenActive
          ? '100vw'
          : minimizedActive
            ? 'auto'
            : inCall && callType === 'video'
              ? 'min(440px, calc(100vw - 24px))'
              : 320,
        maxWidth: fullScreenActive ? '100vw' : 'calc(100vw - 16px)',
        height: fullScreenActive ? '100dvh' : 'auto',
        background: 'var(--bg-elevated)',
        border: fullScreenActive ? 'none' : '1px solid var(--accent)',
        borderRadius: fullScreenActive ? 0 : minimizedActive ? 999 : 16,
        padding: minimizedActive ? '8px 12px' : 16,
        boxShadow: '0 20px 60px rgba(0,0,0,0.6)',
        display: 'flex',
        flexDirection: 'column',
        gap: minimizedActive ? 0 : 12,
        touchAction: 'none',
      }}
    >
      {incoming && !inCall && (
        <>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <div
              style={{
                width: 40,
                height: 40,
                borderRadius: '50%',
                background: 'var(--accent-soft)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              {incoming.callType === 'video' ? (
                <Video size={20} color="var(--accent)" />
              ) : (
                <PhoneIncoming size={20} color="var(--accent)" />
              )}
            </div>
            <div>
              <div style={{ fontWeight: 700, fontSize: '0.95rem' }}>{incoming.caller}</div>
              <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>
                {incoming.mode === 'group'
                  ? incoming.groupName
                    ? `${incoming.groupName} (${incoming.caller})`
                    : incoming.callType === 'video'
                      ? 'Incoming Group Video Call...'
                      : 'Incoming Group Voice Call...'
                  : incoming.callType === 'video'
                    ? 'Incoming Video Call...'
                    : 'Incoming Voice Call...'}
              </div>
            </div>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="btn btn-sm btn-danger" style={{ flex: 1 }} onClick={declineIncomingCall}>
              <PhoneOff size={15} /> Decline
            </button>
            <button
              type="button"
              className="btn btn-sm"
              style={{ flex: 1, background: '#22c55e', borderColor: '#22c55e', color: '#fff' }}
              onClick={acceptIncomingCall}
            >
              {incoming.callType === 'video' ? <Video size={15} /> : <Phone size={15} />} Accept
            </button>
          </div>
        </>
      )}

      {inCall && minimizedActive && (
        <div
          onPointerDown={handleDragStart}
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            cursor: 'grab',
            userSelect: 'none',
          }}
          title="Drag to move"
        >
          <GripHorizontal size={15} color="var(--text-muted)" style={{ flexShrink: 0 }} />
          <span
            className="online-dot"
            style={{ background: '#22c55e', flexShrink: 0 }}
          />
          <div style={{ minWidth: 0, marginRight: 4 }}>
            <div
              style={{
                fontWeight: 700,
                fontSize: '0.82rem',
                maxWidth: 110,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {callLabel}
            </div>
            <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>
              {formatDuration(seconds)}
            </div>
          </div>
          <button
            type="button"
            className="btn btn-sm"
            style={{ padding: '5px 7px' }}
            onClick={toggleMute}
            title={muted ? 'Unmute' : 'Mute'}
          >
            {muted ? <MicOff size={14} color="#ef4444" /> : <Mic size={14} />}
          </button>
          <button
            type="button"
            className="btn btn-sm"
            style={{ padding: '5px 7px' }}
            onClick={() => setIsMinimized(false)}
            title="Expand call window"
          >
            <Maximize2 size={14} />
          </button>
          <button
            type="button"
            className="btn btn-sm"
            style={{ padding: '5px 7px', background: '#ef4444', borderColor: '#ef4444', color: '#fff' }}
            onClick={hangUp}
            title="End call"
          >
            <PhoneOff size={14} />
          </button>
        </div>
      )}

      {inCall && !minimizedActive && (
        <>
          {!fullScreenActive && (
            <div
              onPointerDown={handleDragStart}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 6,
                padding: '2px 0',
                marginTop: -6,
                marginBottom: -4,
                cursor: 'grab',
                color: 'var(--text-muted)',
                fontSize: '0.68rem',
                userSelect: 'none',
              }}
              title="Drag to move call window"
            >
              <GripHorizontal size={15} />
              <span>Drag to move</span>
            </div>
          )}
          {callType === 'video' && (() => {
            const isSelfMain = focusedVideo === 'self';
            const pinnedPeer =
              focusedVideo && focusedVideo !== 'self'
                ? remoteStreams.find((r) => r.peerName.toLowerCase() === focusedVideo.toLowerCase()) || null
                : null;
            const mainPeers = isSelfMain
              ? []
              : pinnedPeer
                ? [pinnedPeer]
                : remoteStreams;
            const pipPeers = isSelfMain
              ? remoteStreams
              : pinnedPeer
                ? remoteStreams.filter((r) => r.peerName.toLowerCase() !== pinnedPeer.peerName.toLowerCase())
                : [];

            return (
              <div
                style={{
                  position: 'relative',
                  borderRadius: 12,
                  overflow: 'hidden',
                  background: '#090b10',
                  border: '1px solid var(--border)',
                  minHeight: fullScreenActive ? 0 : 200,
                  flex: fullScreenActive ? 1 : undefined,
                  display: 'grid',
                  gridTemplateColumns: !isSelfMain && mainPeers.length > 1 ? 'repeat(2, 1fr)' : '1fr',
                  gap: 4,
                }}
              >
                {isSelfMain ? (
                  <div
                    onClick={() => remoteStreams.length > 0 && setFocusedVideo(null)}
                    style={{
                      position: 'relative',
                      height: fullScreenActive ? '100%' : 230,
                      cursor: remoteStreams.length > 0 ? 'pointer' : 'default',
                    }}
                    title={remoteStreams.length > 0 ? 'Click to switch back' : undefined}
                  >
                    <video
                      ref={setLocalVideoEl}
                      autoPlay
                      playsInline
                      muted
                      style={{
                        width: '100%',
                        height: '100%',
                        objectFit: fullScreenActive ? 'contain' : 'cover',
                        display: 'block',
                        transform: screenSharing ? 'none' : 'scaleX(-1)',
                      }}
                    />
                    <span
                      style={{
                        position: 'absolute',
                        left: 8,
                        bottom: 8,
                        fontSize: '0.72rem',
                        padding: '2px 7px',
                        borderRadius: 6,
                        background: 'rgba(0,0,0,0.65)',
                        color: '#fff',
                      }}
                    >
                      {memberName} (You)
                    </span>
                  </div>
                ) : mainPeers.length === 0 ? (
                  <div
                    style={{
                      height: fullScreenActive ? '100%' : 200,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      color: 'var(--text-muted)',
                      fontSize: '0.84rem',
                    }}
                  >
                    {statusText || 'Calling...'}
                  </div>
                ) : (
                  mainPeers.map((rp) => (
                    <div
                      key={rp.peerName}
                      onClick={() => {
                        if (remoteStreams.length > 1) {
                          setFocusedVideo(pinnedPeer ? null : rp.peerName);
                        }
                      }}
                      title={
                        remoteStreams.length > 1
                          ? pinnedPeer
                            ? 'Click to show all participants'
                            : `Click to focus ${rp.peerName}`
                          : undefined
                      }
                      style={{
                        position: 'relative',
                        height: fullScreenActive ? '100%' : mainPeers.length > 1 ? 150 : 230,
                        minHeight: 0,
                        cursor: remoteStreams.length > 1 ? 'pointer' : 'default',
                      }}
                    >
                      <video
                        autoPlay
                        playsInline
                        ref={(el) => {
                          if (el && el.srcObject !== rp.stream) el.srcObject = rp.stream;
                        }}
                        style={{
                          width: '100%',
                          height: '100%',
                          objectFit: fullScreenActive ? 'contain' : 'cover',
                          display: 'block',
                        }}
                      />
                      <span
                        style={{
                          position: 'absolute',
                          left: 8,
                          bottom: 8,
                          fontSize: '0.72rem',
                          padding: '2px 7px',
                          borderRadius: 6,
                          background: 'rgba(0,0,0,0.65)',
                          color: '#fff',
                        }}
                      >
                        {rp.peerName}
                      </span>
                    </div>
                  ))
                )}

                {/* Bottom-Right PiP Dock (click any PiP to bring it to main screen!) */}
                <div
                  style={{
                    position: 'absolute',
                    right: fullScreenActive ? 14 : 8,
                    bottom: fullScreenActive ? 14 : 8,
                    display: 'flex',
                    gap: 8,
                    alignItems: 'flex-end',
                    zIndex: 3,
                  }}
                >
                  {pipPeers.map((rp) => (
                    <div
                      key={`pip-${rp.peerName}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        setFocusedVideo(remoteStreams.length === 1 ? null : rp.peerName);
                      }}
                      title={`Click to bring ${rp.peerName} to main screen`}
                      style={{
                        position: 'relative',
                        width: fullScreenActive ? 156 : 96,
                        height: fullScreenActive ? 116 : 72,
                        borderRadius: 8,
                        overflow: 'hidden',
                        border: '2px solid rgba(255,255,255,0.45)',
                        background: '#111827',
                        cursor: 'pointer',
                        boxShadow: '0 6px 18px rgba(0,0,0,0.5)',
                      }}
                    >
                      <video
                        autoPlay
                        playsInline
                        ref={(el) => {
                          if (el && el.srcObject !== rp.stream) el.srcObject = rp.stream;
                        }}
                        style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                      />
                      <span
                        style={{
                          position: 'absolute',
                          left: 4,
                          bottom: 4,
                          fontSize: '0.64rem',
                          padding: '1px 5px',
                          borderRadius: 4,
                          background: 'rgba(0,0,0,0.7)',
                          color: '#fff',
                        }}
                      >
                        {rp.peerName}
                      </span>
                    </div>
                  ))}

                  {!isSelfMain && (
                    <div
                      onClick={(e) => {
                        e.stopPropagation();
                        setFocusedVideo('self');
                      }}
                      title="Click to bring your video to main screen"
                      style={{
                        position: 'relative',
                        width: fullScreenActive ? 156 : 96,
                        height: fullScreenActive ? 116 : 72,
                        borderRadius: 8,
                        overflow: 'hidden',
                        border: '2px solid rgba(255,255,255,0.45)',
                        background: '#111827',
                        cursor: 'pointer',
                        boxShadow: '0 6px 18px rgba(0,0,0,0.5)',
                      }}
                    >
                      <video
                        ref={setLocalVideoEl}
                        autoPlay
                        playsInline
                        muted
                        style={{
                          width: '100%',
                          height: '100%',
                          objectFit: 'cover',
                          display: 'block',
                          transform: screenSharing ? 'none' : 'scaleX(-1)',
                        }}
                      />
                      <span
                        style={{
                          position: 'absolute',
                          left: 4,
                          bottom: 4,
                          fontSize: '0.64rem',
                          padding: '1px 5px',
                          borderRadius: 4,
                          background: 'rgba(0,0,0,0.7)',
                          color: '#fff',
                        }}
                      >
                        You
                      </span>
                    </div>
                  )}
                </div>
              </div>
            );
          })()}

          <div
            onPointerDown={handleDragStart}
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
              cursor: fullScreenActive ? 'default' : 'grab',
              userSelect: 'none',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
              <div
                style={{
                  width: 38,
                  height: 38,
                  borderRadius: '50%',
                  background: 'rgba(34, 197, 94, 0.18)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0,
                }}
              >
                {callType === 'video' ? <Video size={19} color="#22c55e" /> : <Volume2 size={19} color="#22c55e" />}
              </div>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 700, fontSize: '0.94rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{callLabel}</div>
                <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>
                  {connectedPeers.length > 0
                    ? `${statusText} · ${formatDuration(seconds)}`
                    : `${statusText || 'Ringing...'} · ${formatDuration(seconds)}`}
                </div>
              </div>
            </div>
            <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
              {!fullScreenActive && (
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => setIsMinimized(true)}
                  title="Minimize call to compact bar"
                  aria-label="Minimize call"
                >
                  <Minus size={15} />
                </button>
              )}
              {callType === 'video' && (
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => setIsFullScreen((fs) => !fs)}
                  title={isFullScreen ? 'Minimize video call' : 'Full screen video call'}
                  aria-label={isFullScreen ? 'Exit full screen' : 'Full screen'}
                >
                  {isFullScreen ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
                  {isFullScreen ? 'Mini' : 'Full'}
                </button>
              )}
            </div>
          </div>

          {callType === 'video' && screenSharing && connectedPeers.length > 0 && (
            <div
              style={{
                padding: '8px 10px',
                borderRadius: 10,
                background: 'var(--bg-card)',
                border: '1px solid var(--border)',
                display: 'flex',
                flexDirection: 'column',
                gap: 6,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: '0.74rem' }}>
                <span style={{ color: 'var(--text-muted)', fontWeight: 600 }}>Screen visible to:</span>
                {connectedPeers.length > 1 && (
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button
                      type="button"
                      className="btn btn-sm"
                      style={{ padding: '1px 6px', fontSize: '0.7rem' }}
                      onClick={() => setAllScreenVisibility(true)}
                    >
                      All
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      style={{ padding: '1px 6px', fontSize: '0.7rem' }}
                      onClick={() => setAllScreenVisibility(false)}
                    >
                      None
                    </button>
                  </div>
                )}
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {connectedPeers.map((peer) => {
                  const allowed = screenAllowedPeers.includes(peer.toLowerCase());
                  return (
                    <button
                      key={peer}
                      type="button"
                      className="btn btn-sm"
                      onClick={() => togglePeerScreenVisibility(peer)}
                      title={allowed ? `Hide screen from ${peer}` : `Show screen to ${peer}`}
                      style={{
                        padding: '3px 9px',
                        fontSize: '0.74rem',
                        borderRadius: 999,
                        background: allowed ? 'rgba(34, 197, 94, 0.16)' : 'var(--bg-elevated)',
                        borderColor: allowed ? 'rgba(34, 197, 94, 0.45)' : 'var(--border)',
                        color: allowed ? '#22c55e' : 'var(--text-muted)',
                        textDecoration: allowed ? 'none' : 'line-through',
                      }}
                    >
                      {allowed ? <Eye size={12} /> : <EyeOff size={12} />}
                      {peer}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" className="btn btn-sm" style={{ flex: 1 }} onClick={toggleMute}>
              {muted ? <MicOff size={15} color="#ef4444" /> : <Mic size={15} />}
              {muted ? 'Unmute' : 'Mute'}
            </button>
            {callType === 'video' && (
              <>
                <button type="button" className="btn btn-sm" style={{ flex: 1 }} onClick={toggleCamera}>
                  {camOff ? <VideoOff size={15} color="#ef4444" /> : <Video size={15} />}
                  {camOff ? 'Cam On' : 'Cam Off'}
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  style={{
                    flex: 1,
                    ...(screenSharing
                      ? { background: 'var(--accent-soft)', borderColor: 'var(--accent)', color: 'var(--accent-text)' }
                      : {}),
                  }}
                  onClick={toggleScreenShare}
                  title={screenSharing ? 'Stop sharing screen' : 'Share your screen'}
                >
                  {screenSharing ? <MonitorOff size={15} color="#ef4444" /> : <MonitorUp size={15} />}
                  {screenSharing ? 'Stop Share' : 'Share'}
                </button>
              </>
            )}
            <button
              type="button"
              className="btn btn-sm"
              style={{ flex: 1, background: '#ef4444', borderColor: '#ef4444', color: '#fff' }}
              onClick={hangUp}
            >
              <PhoneOff size={15} /> End
            </button>
          </div>
        </>
      )}
    </div>
  );
}

