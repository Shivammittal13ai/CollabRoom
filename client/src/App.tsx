import { useEffect, useState } from 'react';
import { Lobby } from './components/Lobby';
import { RoomWorkspace } from './components/RoomWorkspace';
import { applyTheme, getSavedTheme, type ThemeId } from './lib/theme';
import type { SavedSession } from './types';

const STORAGE_KEY = 'picsroom_recent_sessions';
const ACTIVE_SESSION_KEY = 'picsroom_active_session';

function loadSessions(): SavedSession[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as SavedSession[]) : [];
  } catch {
    return [];
  }
}

function loadActiveSession(): SavedSession | null {
  try {
    const params = new URLSearchParams(window.location.search);
    const urlCode = params.get('room')?.toUpperCase().trim() || '';
    const raw = sessionStorage.getItem(ACTIVE_SESSION_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as SavedSession;
      if (!urlCode || parsed.code.toUpperCase() === urlCode) {
        return parsed;
      }
    }
    // Also restore from recentSessions if refreshing a URL with ?room=CODE and no invite token
    if (urlCode && !params.get('invite')) {
      const recent = loadSessions().find((s) => s.code.toUpperCase() === urlCode);
      if (recent) return recent;
    }
  } catch {}
  return null;
}

export function App() {
  const [recentSessions, setRecentSessions] = useState<SavedSession[]>(loadSessions);
  const [activeSession, setActiveSession] = useState<SavedSession | null>(loadActiveSession);
  const [initialCode, setInitialCode] = useState('');
  const [initialInvite, setInitialInvite] = useState('');
  const [theme, setTheme] = useState<ThemeId>(getSavedTheme);

  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const code = params.get('room');
    const invite = params.get('invite');
    if (code) setInitialCode(code.toUpperCase());
    if (invite) setInitialInvite(invite.toUpperCase());
  }, []);

  function handleEnterRoom(session: SavedSession) {
    setActiveSession(session);
    try {
      sessionStorage.setItem(ACTIVE_SESSION_KEY, JSON.stringify(session));
    } catch {}
    const updated = [
      session,
      ...recentSessions.filter((s) => !(s.code === session.code && s.memberName === session.memberName)),
    ].slice(0, 6);
    setRecentSessions(updated);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(updated));
    const url = new URL(window.location.href);
    url.searchParams.set('room', session.code);
    url.searchParams.delete('invite');
    window.history.replaceState({}, '', url.toString());
  }

  function handleLeave() {
    setActiveSession(null);
    try {
      sessionStorage.removeItem(ACTIVE_SESSION_KEY);
    } catch {}
    const url = new URL(window.location.href);
    url.searchParams.delete('room');
    url.searchParams.delete('invite');
    window.history.replaceState({}, '', url.toString());
  }

  function handleRoomDeleted(code: string) {
    const upper = code.toUpperCase();
    const updated = recentSessions.filter((s) => s.code.toUpperCase() !== upper);
    setRecentSessions(updated);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(updated));
    handleLeave();
  }

  if (activeSession) {
    return (
      <RoomWorkspace
        session={activeSession}
        theme={theme}
        onChangeTheme={setTheme}
        onLeave={handleLeave}
        onRoomDeleted={handleRoomDeleted}
      />
    );
  }

  return (
    <Lobby
      initialRoomCode={initialCode}
      initialInviteToken={initialInvite}
      recentSessions={recentSessions}
      theme={theme}
      onChangeTheme={setTheme}
      onEnterRoom={handleEnterRoom}
      onRemoveRecentRoom={handleRoomDeleted}
    />
  );
}

export default App;
