import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_WALLPAPER_CONFIG,
  initAppearancePreferences,
  sanitizeWallpaperUrl,
  useThemeStore,
} from './themeStore';

function resetStoreAndDom() {
  localStorage.clear();
  useThemeStore.setState({
    theme: 'aether',
    themeMode: 'dark',
    preferredDarkThemeId: 'aether',
    preferredLightThemeId: 'light-clean',
    customThemes: [],
    lowPowerMode: false,
    wallpaper: { ...DEFAULT_WALLPAPER_CONFIG },
    wallpaperPreviewUrl: null,
  });
  initAppearancePreferences();
}

beforeEach(() => {
  resetStoreAndDom();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('themeStore — custom themes, dark/light pairing, and wallpaper', () => {
  it('maintains independent preferred dark and light themes and switches cleanly between modes', () => {
    const store = useThemeStore.getState();
    store.setPreferredDarkTheme('nord');
    store.setPreferredLightTheme('light-paper');

    expect(useThemeStore.getState().theme).toBe('nord');
    expect(document.documentElement.dataset.theme).toBe('nord');

    useThemeStore.getState().setThemeMode('light');
    expect(useThemeStore.getState().theme).toBe('light-paper');
    expect(document.documentElement.dataset.theme).toBe('light-paper');

    useThemeStore.getState().setThemeMode('dark');
    expect(useThemeStore.getState().theme).toBe('nord');
    expect(document.documentElement.dataset.theme).toBe('nord');
  });

  it('creates, applies CSS variables for, updates, and deletes custom themes', () => {
    const created = useThemeStore.getState().saveCustomTheme({
      name: 'Neon Teal',
      scheme: 'dark',
      bgBase: '#081014',
      bgSurface: '#102028',
      bgChat: '#0c1820',
      accentPrimary: '#14b8a6',
      textPrimary: '#e2f8f5',
    });

    expect(created.id.startsWith('custom:')).toBe(true);
    expect(useThemeStore.getState().theme).toBe(created.id);
    expect(useThemeStore.getState().preferredDarkThemeId).toBe(created.id);
    expect(document.documentElement.dataset.theme).toBe(created.id);
    expect(document.documentElement.style.getPropertyValue('--accent-primary')).toBe('20 184 166');
    expect(document.documentElement.style.getPropertyValue('--bg-chat')).toBe('12 24 32');

    // Deleting active custom theme falls back to built-in aether and cleans inline overrides
    useThemeStore.getState().deleteCustomTheme(created.id);
    expect(useThemeStore.getState().theme).toBe('aether');
    expect(useThemeStore.getState().preferredDarkThemeId).toBe('aether');
    expect(document.documentElement.dataset.theme).toBeUndefined();
    expect(document.documentElement.style.getPropertyValue('--accent-primary')).toBe('');
  });

  it('sanitizes wallpaper URLs and rejects unsafe schemes', () => {
    expect(sanitizeWallpaperUrl('https://example.com/bg.png')).toBe('https://example.com/bg.png');
    expect(sanitizeWallpaperUrl('javascript:alert(1)')).toBe('');
    expect(sanitizeWallpaperUrl('not-a-url')).toBe('');
  });

  it('applies wallpaper positioning, blur, dimming, and per-area opacity/blur CSS variables and pauses in low-power mode', () => {
    useThemeStore.getState().setWallpaper({
      enabled: true,
      sourceType: 'url',
      imageUrl: 'https://example.com/wall.jpg',
      fit: 'zoom',
      zoomPercent: 135,
      posX: 25,
      posY: 75,
      blurPx: 8,
      dimPercent: 60,
      panelsOpacityPercent: 70,
      panelsBlurPx: 14,
      chatOpacityPercent: 45,
      chatBlurPx: 6,
    });

    const root = document.documentElement;
    expect(root.dataset.hasWallpaper).toBe('true');
    expect(root.dataset.wallpaperPanelsBlur).toBe('true');
    expect(root.dataset.wallpaperChatBlur).toBe('true');
    expect(root.style.getPropertyValue('--wallpaper-size')).toBe('135% auto');
    expect(root.style.getPropertyValue('--wallpaper-pos-x')).toBe('25%');
    expect(root.style.getPropertyValue('--wallpaper-pos-y')).toBe('75%');
    expect(root.style.getPropertyValue('--wallpaper-blur')).toBe('8px');
    expect(root.style.getPropertyValue('--wallpaper-dim')).toBe('0.60');
    expect(root.style.getPropertyValue('--wallpaper-panels-opacity')).toBe('0.70');
    expect(root.style.getPropertyValue('--wallpaper-panels-blur')).toBe('14px');
    expect(root.style.getPropertyValue('--wallpaper-chat-opacity')).toBe('0.45');
    expect(root.style.getPropertyValue('--wallpaper-chat-blur')).toBe('6px');

    // Low power mode suspends wallpaper vars without losing persisted config
    useThemeStore.getState().setLowPowerMode(true);
    expect(root.dataset.lowPower).toBe('true');
    expect(root.dataset.hasWallpaper).toBeUndefined();

    useThemeStore.getState().setLowPowerMode(false);
    expect(root.dataset.hasWallpaper).toBe('true');
  });
});
