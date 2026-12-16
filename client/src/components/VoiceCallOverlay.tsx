import { useEffect, useRef, useState } from 'react';
import { Mic, MicOff, Phone, PhoneIncoming, PhoneOff, Volume2 } from 'lucide-react';
import { api, type AuthContext } from '../lib/api';
import { getSocket } from '../lib/socket';

export interface ActiveCallRequest {
  mode: 'dm' | 'group';
  peerName: string; // target member for DM, or 'Group Voice Call'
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
  const [incoming, setIncoming] = useState<{ caller: string; mode: 'dm' | 'group' } | null>(null);
  const [inCall, setInCall] = useState(false);
  const [callLabel, setCallLabel] = useState('');
  const [connectedPeers, setConnectedPeers] = useState<string[]>([]);
  const [muted, setMuted] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [statusText, setStatusText] = useState('');

  const localStreamRef = useRef<MediaStream | null>(null);
  const peersRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const remoteAudiosRef = useRef<Map<string, HTMLAudioElement>>(new Map());
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const ringTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const callMetaRef = useRef<{ mode: 'dm' | 'group'; label: string; accepted: boolean; seconds: number }>({
    mode: 'dm',
    label: '',
    accepted: false,
    seconds: 0,
  });
  const callLoggedRef = useRef(false);

  function logCallToChat(summary: string, mode: 'dm' | 'group', label: string) {
    if (callLoggedRef.current) return;
    callLoggedRef.current = true;
    api
      .sendMessage(
        roomCode,
        summary,
        mode === 'dm' && label ? label : null,
        auth,
        { msgType: 'call' }
      )
      .catch((err) => {
        console.error('Failed to save call log message:', err);
      });
  }

  async function ensureLocalMic() {
    if (localStreamRef.current) return localStreamRef.current;
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    localStreamRef.current = stream;
    return stream;
  }

  function cleanupAll() {
    if (timerRef.current) clearInterval(timerRef.current);
    timerRef.current = null;
    if (ringTimerRef.current) clearInterval(ringTimerRef.current);
    ringTimerRef.current = null;

    for (const pc of peersRef.current.values()) {
      pc.close();
    }
    peersRef.current.clear();

    for (const audio of remoteAudiosRef.current.values()) {
      audio.srcObject = null;
      audio.remove();
    }
    remoteAudiosRef.current.clear();

    localStreamRef.current?.getTracks().forEach((t) => t.stop());
    localStreamRef.current = null;

    setInCall(false);
    setIncoming(null);
    setConnectedPeers([]);
    setSeconds(0);
    setMuted(false);
    setStatusText('');
    callMetaRef.current = { mode: 'dm', label: '', accepted: false, seconds: 0 };
    onClearCall();
  }

  function createPeer(peerName: string, stream: MediaStream) {
    const key = peerName.toLowerCase();
    const existing = peersRef.current.get(key);
    if (existing) return existing;

    const pc = new RTCPeerConnection(ICE_SERVERS);
    peersRef.current.set(key, pc);

    for (const track of stream.getTracks()) {
      pc.addTrack(track, stream);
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
      let audio = remoteAudiosRef.current.get(key);
      if (!audio) {
        audio = document.createElement('audio');
        audio.autoplay = true;
        document.body.appendChild(audio);
        remoteAudiosRef.current.set(key, audio);
      }
      audio.srcObject = remoteStream;
      audio.play().catch(() => {});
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
      try {
        await ensureLocalMic();
        if (cancelled) return;
        setInCall(true);
        const label = outgoingCall.mode === 'group' ? 'Group Voice Call' : outgoingCall.peerName;
        callLoggedRef.current = false;
        callMetaRef.current = { mode: outgoingCall.mode, label, accepted: false, seconds: 0 };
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
        });
      } catch {
        alert('Microphone access is needed to make a voice call.');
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

    const onIncoming = ({ caller, mode }: { caller: string; mode: 'dm' | 'group' }) => {
      if (caller.toLowerCase() === memberName.toLowerCase()) return;
      if (inCall) return;
      setIncoming({ caller, mode });
    };

    const onAccepted = async ({ acceptor }: { acceptor: string }) => {
      callMetaRef.current.accepted = true;
      try {
        const stream = await ensureLocalMic();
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
      logCallToChat('Voice call declined', callMetaRef.current.mode, callMetaRef.current.label);
      setTimeout(() => {
        if (peersRef.current.size === 0) cleanupAll();
      }, 1000);
    };

    const onOffer = async ({ sender, sdp }: { sender: string; sdp: RTCSessionDescriptionInit }) => {
      try {
        const stream = await ensureLocalMic();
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
            ? `Voice call · ${formatDuration(meta.seconds)}`
            : 'Missed voice call';
          logCallToChat(summary, meta.mode, meta.label);
        }
        cleanupAll();
      } else if (sender) {
        const key = sender.toLowerCase();
        peersRef.current.get(key)?.close();
        peersRef.current.delete(key);
        setConnectedPeers((prev) => prev.filter((p) => p.toLowerCase() !== key));
        if (peersRef.current.size === 0) {
          if (reason === 'disconnect' && inCall) {
            const meta = callMetaRef.current;
            const summary = meta.accepted
              ? `Voice call · ${formatDuration(meta.seconds)}`
              : 'Missed voice call';
            logCallToChat(summary, meta.mode, meta.label);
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
    try {
      await ensureLocalMic();
      setInCall(true);
      const label = incoming.mode === 'group' ? 'Group Voice Call' : incoming.caller;
      callLoggedRef.current = false;
      callMetaRef.current = { mode: incoming.mode, label, accepted: true, seconds: 0 };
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
      });
      setIncoming(null);
    } catch {
      alert('Microphone permission is required to join the voice call.');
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

  function hangUp() {
    const meta = callMetaRef.current;
    const wasConnected = meta.accepted || connectedPeers.length > 0;
    const summary = wasConnected
      ? `Voice call · ${formatDuration(meta.seconds)}`
      : 'Missed voice call';

    logCallToChat(summary, meta.mode, meta.label);

    getSocket().emit('call:end', {
      roomCode,
      target: meta.mode === 'dm' ? meta.label : null,
      sender: memberName,
      mode: meta.mode,
    });
    cleanupAll();
  }

  const formatDuration = (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  };

  if (!incoming && !inCall) return null;

  return (
    <div
      style={{
        position: 'fixed',
        top: 18,
        right: 18,
        zIndex: 9999,
        width: 320,
        background: 'var(--bg-elevated)',
        border: '1px solid var(--accent)',
        borderRadius: 16,
        padding: 16,
        boxShadow: '0 20px 60px rgba(0,0,0,0.6)',
        display: 'flex',
        flexDirection: 'column',
        gap: 12,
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
              <PhoneIncoming size={20} color="var(--accent)" />
            </div>
            <div>
              <div style={{ fontWeight: 700, fontSize: '0.95rem' }}>{incoming.caller}</div>
              <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>
                {incoming.mode === 'group' ? 'Incoming Group Voice Call...' : 'Incoming Voice Call...'}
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
              <Phone size={15} /> Accept
            </button>
          </div>
        </>
      )}

      {inCall && (
        <>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <div
                style={{
                  width: 38,
                  height: 38,
                  borderRadius: '50%',
                  background: 'rgba(34, 197, 94, 0.18)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Volume2 size={19} color="#22c55e" />
              </div>
              <div>
                <div style={{ fontWeight: 700, fontSize: '0.94rem' }}>{callLabel}</div>
                <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>
                  {connectedPeers.length > 0
                    ? `${statusText} · ${formatDuration(seconds)}`
                    : `${statusText || 'Ringing...'} · ${formatDuration(seconds)}`}
                </div>
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="btn btn-sm" style={{ flex: 1 }} onClick={toggleMute}>
              {muted ? <MicOff size={15} color="#ef4444" /> : <Mic size={15} />}
              {muted ? 'Unmute' : 'Mute'}
            </button>
            <button
              type="button"
              className="btn btn-sm"
              style={{ flex: 1, background: '#ef4444', borderColor: '#ef4444', color: '#fff' }}
              onClick={hangUp}
            >
              <PhoneOff size={15} /> End Call
            </button>
          </div>
        </>
      )}
    </div>
  );
}

