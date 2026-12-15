import { useEffect, useState } from 'react';
import { Lobby } from './components/Lobby';
import { RoomWorkspace } from './components/RoomWorkspace';
import { applyTheme, getSavedTheme, type ThemeId } from './lib/theme';
import type { SavedSession } from './types';

const STORAGE_KEY = 'picsroom_recent_sessions';

function loadSessions(): SavedSession[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as SavedSession[]) : [];
  } catch {
    return [];
  }
}

export function App() {
  const [recentSessions, setRecentSessions] = useState<SavedSession[]>(loadSessions);
  const [activeSession, setActiveSession] = useState<SavedSession | null>(null);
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
    const url = new URL(window.location.href);
    url.searchParams.delete('room');
    url.searchParams.delete('invite');
    window.history.replaceState({}, '', url.toString());
  }

  if (activeSession) {
    return (
      <RoomWorkspace
        session={activeSession}
        theme={theme}
        onChangeTheme={setTheme}
        onLeave={handleLeave}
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
    />
  );
}

export default App;
