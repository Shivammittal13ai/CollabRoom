import { useState, type FormEvent } from 'react';
import { Lock, Plus, Users, ArrowRight, Sparkles, Ticket } from 'lucide-react';
import { api } from '../lib/api';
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
}

export function Lobby({
  initialRoomCode = '',
  initialInviteToken = '',
  recentSessions,
  theme,
  onChangeTheme,
  onEnterRoom,
}: LobbyProps) {
  const [mode, setMode] = useState<'join' | 'create'>(initialRoomCode ? 'join' : 'create');
  const [roomName, setRoomName] = useState('');
  const [roomCode, setRoomCode] = useState(initialRoomCode);
  const [inviteToken, setInviteToken] = useState(initialInviteToken);
  const [memberName, setMemberName] = useState('');
  const [passcode, setPasscode] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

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
        const room = await api.createRoom(roomName.trim(), memberName.trim(), passcode.trim() || undefined);
        onEnterRoom({
          code: room.code,
          name: room.name,
          memberName: memberName.trim(),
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
          inviteToken.trim() || undefined
        );
        onEnterRoom({
          code: room.code,
          name: room.name,
          memberName: memberName.trim(),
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
      <div style={{ position: 'absolute', top: 18, right: 20 }}>
        <ThemeSwitcher theme={theme} onChange={onChangeTheme} />
      </div>
      <div className="lobby-hero">
        <div className="lobby-badge">
          <Sparkles size={15} />
          Private Collaborative Media &amp; File Rooms
        </div>
        <h1>PicsRoom</h1>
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

        <form onSubmit={handleSubmit}>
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
                <button type="button" className="btn btn-sm" onClick={() => onEnterRoom(s)}>
                  Rejoin
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
