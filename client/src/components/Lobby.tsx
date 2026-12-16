import { useRef, useState, type FormEvent } from 'react';
import { Camera, Lock, Plus, Users, ArrowRight, Sparkles, Ticket, Trash2, Image as ImageIcon } from 'lucide-react';
import { api } from '../lib/api';
import { resizeImageToAvatarDataUrl } from '../lib/avatar';
import type { ThemeId } from '../lib/theme';
import type { SavedSession } from '../types';
import { ThemeSwitcher } from './ThemeSwitcher';

interface LobbyProps {
  initialRoomCode?: string;
  initialInviteToken?: string;
  recentSessions: SavedSession[];
  theme: ThemeId;
  onChangeTheme: (theme: ThemeId) => void;
  onEnterRoom: (session: SavedSession) => void;
  onRemoveRecentRoom: (code: string) => void;
}

export function Lobby({
  initialRoomCode = '',
  initialInviteToken = '',
  recentSessions,
  theme,
  onChangeTheme,
  onEnterRoom,
  onRemoveRecentRoom,
}: LobbyProps) {
  const [mode, setMode] = useState<'join' | 'create'>(initialRoomCode ? 'join' : 'create');
  const [roomName, setRoomName] = useState('');
  const [roomCode, setRoomCode] = useState(initialRoomCode);
  const [inviteToken, setInviteToken] = useState(initialInviteToken);
  const [memberName, setMemberName] = useState('');
  const [passcode, setPasscode] = useState('');
  const [memberAvatar, setMemberAvatar] = useState('');
  const [roomAvatar, setRoomAvatar] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const memberAvatarRef = useRef<HTMLInputElement>(null);
  const roomAvatarRef = useRef<HTMLInputElement>(null);

  async function pickAvatar(file: File | undefined, setter: (val: string) => void) {
    if (!file) return;
    try {
      const dataUrl = await resizeImageToAvatarDataUrl(file, 160);
      setter(dataUrl);
    } catch {
      setError('Could not process that image. Try a PNG/JPG photo.');
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');
    if (!memberName.trim()) {
      setError('Please enter your display name.');
      return;
    }

    setLoading(true);
    try {
      if (mode === 'create') {
        if (!roomName.trim()) {
          setError('Please enter a room name.');
          setLoading(false);
          return;
        }
        const room = await api.createRoom(
          roomName.trim(),
          memberName.trim(),
          passcode.trim() || undefined,
          roomAvatar || undefined,
          memberAvatar || undefined
        );
        onEnterRoom({
          code: room.code,
          name: room.name,
          memberName: memberName.trim(),
          memberAvatar: memberAvatar || undefined,
          passcode: passcode.trim() || undefined,
        });
      } else {
        const cleanCode = roomCode.trim().toUpperCase();
        if (!cleanCode) {
          setError('Please enter a room code.');
          setLoading(false);
          return;
        }
        const room = await api.joinRoom(
          cleanCode,
          memberName.trim(),
          passcode.trim() || undefined,
          inviteToken.trim() || undefined,
          memberAvatar || undefined
        );
        onEnterRoom({
          code: room.code,
          name: room.name,
          memberName: memberName.trim(),
          memberAvatar: memberAvatar || undefined,
          passcode: passcode.trim() || undefined,
          inviteToken: inviteToken.trim() || undefined,
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="lobby-wrap">
      <div className="lobby-topbar">
        <ThemeSwitcher theme={theme} onChange={onChangeTheme} />
      </div>
      <div className="lobby-hero">
        <div className="lobby-badge">
          <Sparkles size={15} />
          Private Collaborative Media &amp; File Rooms
        </div>
        <h1>CollabRoom</h1>
        <p>
          Create a private room with role-based access, expiring invites, moderation queue, live
          co-editing, FFmpeg video trimming, and instant sync.
        </p>
      </div>

      <div className="lobby-card">
        <div className="tabs">
          <button
            type="button"
            className={`tab-btn ${mode === 'create' ? 'active' : ''}`}
            onClick={() => {
              setMode('create');
              setError('');
            }}
          >
            <Plus size={15} style={{ verticalAlign: 'text-bottom', marginRight: 5 }} />
            Create Room
          </button>
          <button
            type="button"
            className={`tab-btn ${mode === 'join' ? 'active' : ''}`}
            onClick={() => {
              setMode('join');
              setError('');
            }}
          >
            <Users size={15} style={{ verticalAlign: 'text-bottom', marginRight: 5 }} />
            Join Room
          </button>
        </div>

        {error && <div className="error-banner">{error}</div>}

        <input
          ref={memberAvatarRef}
          type="file"
          accept="image/*"
          hidden
          onChange={(e) => {
            pickAvatar(e.target.files?.[0], setMemberAvatar);
            e.target.value = '';
          }}
        />
        <input
          ref={roomAvatarRef}
          type="file"
          accept="image/*"
          hidden
          onChange={(e) => {
            pickAvatar(e.target.files?.[0], setRoomAvatar);
            e.target.value = '';
          }}
        />

        <form onSubmit={handleSubmit}>
          {/* Avatar Pickers Row */}
          <div style={{ display: 'flex', gap: 14, marginBottom: 14, justifyContent: mode === 'create' ? 'space-between' : 'flex-start', flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <button
                type="button"
                onClick={() => memberAvatarRef.current?.click()}
                title="Set your profile picture"
                style={{
                  width: 52,
                  height: 52,
                  borderRadius: '50%',
                  border: '2px dashed var(--border-strong)',
                  background: 'var(--bg-input)',
                  padding: 0,
                  overflow: 'hidden',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0,
                }}
              >
                {memberAvatar ? (
                  <img src={memberAvatar} alt="Your avatar" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                ) : (
                  <Camera size={20} color="var(--text-muted)" />
                )}
              </button>
              <div>
                <div style={{ fontSize: '0.8rem', fontWeight: 600 }}>Your Profile Pic</div>
                <button
                  type="button"
                  onClick={() => memberAvatarRef.current?.click()}
                  style={{ background: 'none', border: 'none', padding: 0, fontSize: '0.75rem', color: 'var(--accent)' }}
                >
                  {memberAvatar ? 'Change photo' : 'Upload (optional)'}
                </button>
              </div>
            </div>

            {mode === 'create' && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <button
                  type="button"
                  onClick={() => roomAvatarRef.current?.click()}
                  title="Set room profile photo"
                  style={{
                    width: 52,
                    height: 52,
                    borderRadius: 14,
                    border: '2px dashed var(--border-strong)',
                    background: 'var(--bg-input)',
                    padding: 0,
                    overflow: 'hidden',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    flexShrink: 0,
                  }}
                >
                  {roomAvatar ? (
                    <img src={roomAvatar} alt="Room avatar" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                  ) : (
                    <ImageIcon size={20} color="var(--text-muted)" />
                  )}
                </button>
                <div>
                  <div style={{ fontSize: '0.8rem', fontWeight: 600 }}>Room Photo</div>
                  <button
                    type="button"
                    onClick={() => roomAvatarRef.current?.click()}
                    style={{ background: 'none', border: 'none', padding: 0, fontSize: '0.75rem', color: 'var(--accent)' }}
                  >
                    {roomAvatar ? 'Change photo' : 'Upload (optional)'}
                  </button>
                </div>
              </div>
            )}
          </div>

          <div className="field">
            <label htmlFor="member-name">Your Display Name</label>
            <input
              id="member-name"
              className="input"
              placeholder="e.g., Alex"
              value={memberName}
              onChange={(e) => setMemberName(e.target.value)}
              required
            />
          </div>

          {mode === 'create' ? (
            <div className="field">
              <label htmlFor="room-name">Room Name</label>
              <input
                id="room-name"
                className="input"
                placeholder="e.g., Goa Trip 2026, Design Team"
                value={roomName}
                onChange={(e) => setRoomName(e.target.value)}
                required
              />
            </div>
          ) : (
            <>
              <div className="field">
                <label htmlFor="room-code">Room Code</label>
                <input
                  id="room-code"
                  className="input"
                  placeholder="e.g., ABCD-1234"
                  value={roomCode}
                  onChange={(e) => setRoomCode(e.target.value.toUpperCase())}
                  required
                />
              </div>
              <div className="field">
                <label htmlFor="invite-token">
                  <Ticket size={12} style={{ verticalAlign: 'middle', marginRight: 4 }} />
                  Invite Token (Optional, for expiring / one-time invite links)
                </label>
                <input
                  id="invite-token"
                  className="input"
                  placeholder="Auto-filled from invite link"
                  value={inviteToken}
                  onChange={(e) => setInviteToken(e.target.value.toUpperCase())}
                />
              </div>
            </>
          )}

          <div className="field">
            <label htmlFor="room-passcode">
              <Lock size={12} style={{ verticalAlign: 'middle', marginRight: 4 }} />
              Passcode {mode === 'create' ? '(Optional)' : '(If room is locked & no invite token)'}
            </label>
            <input
              id="room-passcode"
              type="password"
              className="input"
              placeholder={mode === 'create' ? 'Leave blank for open invite' : 'Enter room passcode'}
              value={passcode}
              onChange={(e) => setPasscode(e.target.value)}
            />
          </div>

          <button type="submit" className="btn btn-primary" style={{ width: '100%', marginTop: 6 }} disabled={loading}>
            {loading ? 'Connecting...' : mode === 'create' ? 'Create Private Room' : 'Enter Room'}
            <ArrowRight size={16} />
          </button>
        </form>
      </div>

      {recentSessions.length > 0 && (
        <div className="recent-rooms">
          <h3>Recent Rooms</h3>
          <div className="recent-list">
            {recentSessions.map((s) => (
              <div key={`${s.code}-${s.memberName}`} className="recent-item">
                <div>
                  <div style={{ fontWeight: 600, fontSize: '0.92rem' }}>{s.name}</div>
                  <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>
                    Code: {s.code} · as {s.memberName}
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button type="button" className="btn btn-sm" onClick={() => onEnterRoom(s)}>
                    Rejoin
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-danger"
                    title="Delete room"
                    onClick={async () => {
                      if (!window.confirm(`Delete room "${s.name}" (${s.code})?`)) return;
                      try {
                        await api.deleteRoom(s.code, { memberName: s.memberName, passcode: s.passcode });
                        onRemoveRecentRoom(s.code);
                      } catch (err) {
                        const msg = err instanceof Error ? err.message : '';
                        if (/not found/i.test(msg)) {
                          onRemoveRecentRoom(s.code);
                        } else if (window.confirm(`${msg || 'Could not delete from server.'}\n\nRemove "${s.name}" from your Recent Rooms list?`)) {
                          onRemoveRecentRoom(s.code);
                        }
                      }
                    }}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
