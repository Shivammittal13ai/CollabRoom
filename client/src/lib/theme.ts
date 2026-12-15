export type ThemeId = 'studio' | 'gallery' | 'midnight' | 'warm';

export interface ThemeOption {
  id: ThemeId;
  label: string;
  description: string;
  swatch: string;
}

export const THEMES: ThemeOption[] = [
  {
    id: 'studio',
    label: 'Studio Dark',
    description: 'Color-neutral darkroom for photo & video editing (Recommended)',
    swatch: '#6366f1',
  },
  {
    id: 'gallery',
    label: 'Gallery Light',
    description: 'Crisp exhibition white for bright rooms & document review',
    swatch: '#f8fafc',
  },
  {
    id: 'midnight',
    label: 'Midnight Violet',
    description: 'Deep night sky with vivid violet accents for events & trips',
    swatch: '#a855f7',
  },
  {
    id: 'warm',
    label: 'Warm Film',
    description: 'Cozy darkroom amber for travel & family memories',
    swatch: '#f59e0b',
  },
];

const STORAGE_KEY = 'picsroom_theme';

export function getSavedTheme(): ThemeId {
  try {
    const val = localStorage.getItem(STORAGE_KEY) as ThemeId | null;
    if (val && THEMES.some((t) => t.id === val)) return val;
  } catch {}
  return 'studio';
}

export function applyTheme(theme: ThemeId) {
  document.documentElement.setAttribute('data-theme', theme);
  try {
    localStorage.setItem(STORAGE_KEY, theme);
  } catch {}
}

