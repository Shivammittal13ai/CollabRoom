import { Palette } from 'lucide-react';
import { THEMES, type ThemeId } from '../lib/theme';

interface ThemeSwitcherProps {
  theme: ThemeId;
  onChange: (theme: ThemeId) => void;
}

export function ThemeSwitcher({ theme, onChange }: ThemeSwitcherProps) {
  return (
    <label
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 6,
        background: 'var(--bg-card)',
        border: '1px solid var(--border)',
        borderRadius: 'var(--radius-sm)',
        padding: '5px 10px',
        fontSize: '0.8rem',
        cursor: 'pointer',
      }}
      title="Change app theme"
    >
      <Palette size={14} color="var(--accent)" />
      <select
        aria-label="Theme"
        value={theme}
        onChange={(e) => onChange(e.target.value as ThemeId)}
        style={{
          background: 'transparent',
          border: 'none',
          outline: 'none',
          color: 'var(--text)',
          fontWeight: 500,
          cursor: 'pointer',
        }}
      >
        {THEMES.map((t) => (
          <option key={t.id} value={t.id} style={{ background: 'var(--bg-elevated)', color: 'var(--text)' }}>
            {t.label}
          </option>
        ))}
      </select>
    </label>
  );
}

