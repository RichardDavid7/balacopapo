import { create } from 'zustand';

export type AppThemeId =
  | 'aether'
  | 'midnight'
  | 'oled-green'
  | 'oled-red'
  | 'oled-yellow'
  | 'nord'
  | 'emerald'
  | 'amethyst'
  | 'amber'
  | 'light-clean'
  | 'light-lavender'
  | 'light-paper';

export interface ThemeOption {
  id: AppThemeId;
  previewBg: string;
  previewSurface: string;
  previewAccent: string;
}

export const APP_THEMES: readonly ThemeOption[] = [
  { id: 'aether', previewBg: '#0b0b10', previewSurface: '#1a1a23', previewAccent: '#7c6cf6' },
  { id: 'midnight', previewBg: '#000000', previewSurface: '#101014', previewAccent: '#6366f1' },
  { id: 'oled-green', previewBg: '#000000', previewSurface: '#0d1410', previewAccent: '#22c55e' },
  { id: 'oled-red', previewBg: '#000000', previewSurface: '#160b0d', previewAccent: '#ef4444' },
  { id: 'oled-yellow', previewBg: '#000000', previewSurface: '#161308', previewAccent: '#facc15' },
  { id: 'nord', previewBg: '#1c212b', previewSurface: '#262d3a', previewAccent: '#88c0d0' },
  { id: 'emerald', previewBg: '#0a1210', previewSurface: '#13221d', previewAccent: '#34d399' },
  { id: 'amethyst', previewBg: '#110c19', previewSurface: '#1f162d', previewAccent: '#c084fc' },
  { id: 'amber', previewBg: '#14100b', previewSurface: '#241d14', previewAccent: '#f59e0b' },
  { id: 'light-clean', previewBg: '#f4f5f8', previewSurface: '#ffffff', previewAccent: '#5b50e6' },
  { id: 'light-lavender', previewBg: '#f3f0fa', previewSurface: '#fbf9ff', previewAccent: '#7c3aed' },
  { id: 'light-paper', previewBg: '#f6f1e7', previewSurface: '#fffdf8', previewAccent: '#d97706' },
] as const;

const THEME_STORAGE_KEY = 'balacopapo:theme';
const LOW_POWER_STORAGE_KEY = 'balacopapo:low-power';

function readStoredTheme(): AppThemeId {
  try {
    const raw = localStorage.getItem(THEME_STORAGE_KEY);
    if (raw && APP_THEMES.some((t) => t.id === raw)) {
      return raw as AppThemeId;
    }
  } catch {
    // ignore storage errors
  }
  return 'aether';
}

function readStoredLowPower(): boolean {
  try {
    return localStorage.getItem(LOW_POWER_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

export function applyAppearanceToDocument(theme: AppThemeId, lowPowerMode: boolean): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  if (theme === 'aether') {
    delete root.dataset.theme;
  } else {
    root.dataset.theme = theme;
  }
  if (lowPowerMode) {
    root.dataset.lowPower = 'true';
  } else {
    delete root.dataset.lowPower;
  }
  if (typeof window !== 'undefined') {
    window.backspace?.setLowPowerMode?.(lowPowerMode);
  }
}

interface ThemeState {
  theme: AppThemeId;
  lowPowerMode: boolean;
  setTheme: (theme: AppThemeId) => void;
  setLowPowerMode: (enabled: boolean) => void;
}

const initialTheme = readStoredTheme();
const initialLowPower = readStoredLowPower();

export const useThemeStore = create<ThemeState>((set, get) => ({
  theme: initialTheme,
  lowPowerMode: initialLowPower,
  setTheme: (theme) => {
    try {
      localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // ignore storage errors
    }
    applyAppearanceToDocument(theme, get().lowPowerMode);
    set({ theme });
  },
  setLowPowerMode: (enabled) => {
    try {
      localStorage.setItem(LOW_POWER_STORAGE_KEY, enabled ? 'true' : 'false');
    } catch {
      // ignore storage errors
    }
    applyAppearanceToDocument(get().theme, enabled);
    set({ lowPowerMode: enabled });
  },
}));

export function initAppearancePreferences(): void {
  const { theme, lowPowerMode } = useThemeStore.getState();
  applyAppearanceToDocument(theme, lowPowerMode);
}
