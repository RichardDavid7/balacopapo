import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  applyAppearanceToDocument,
  DEFAULT_WALLPAPER_CONFIG,
  initAppearancePreferences,
  readStoredWallpaper,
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

  it('uses softened default wallpaper scrim values on dark/OLED themes and restores them on reset', () => {
    expect(DEFAULT_WALLPAPER_CONFIG.dimPercent).toBe(25);
    expect(DEFAULT_WALLPAPER_CONFIG.panelsOpacityPercent).toBe(58);
    expect(DEFAULT_WALLPAPER_CONFIG.chatOpacityPercent).toBe(36);

    useThemeStore.getState().setTheme('midnight');
    useThemeStore.getState().setWallpaper({
      enabled: true,
      sourceType: 'url',
      imageUrl: 'https://example.com/oled-wall.jpg',
    });

    const root = document.documentElement;
    expect(root.dataset.theme).toBe('midnight');
    expect(root.dataset.hasWallpaper).toBe('true');
    expect(root.style.getPropertyValue('--wallpaper-dim')).toBe('0.25');
    expect(root.style.getPropertyValue('--wallpaper-panels-opacity')).toBe('0.58');
    expect(root.style.getPropertyValue('--wallpaper-chat-opacity')).toBe('0.36');
    expect(root.style.getPropertyValue('--wallpaper-blur')).toBe('0px');
    expect(root.style.getPropertyValue('--wallpaper-pos-x')).toBe('50%');
    expect(root.style.getPropertyValue('--wallpaper-pos-y')).toBe('50%');

    // Customize sliders, then reset adjustments while keeping the photo active
    useThemeStore.getState().setWallpaper({
      dimPercent: 75,
      panelsOpacityPercent: 90,
      chatOpacityPercent: 80,
      blurPx: 14,
      posX: 15,
      posY: 85,
    });
    expect(root.style.getPropertyValue('--wallpaper-dim')).toBe('0.75');

    useThemeStore.getState().resetWallpaperAdjustments();
    const afterReset = useThemeStore.getState().wallpaper;
    expect(afterReset.enabled).toBe(true);
    expect(afterReset.imageUrl).toBe('https://example.com/oled-wall.jpg');
    expect(afterReset.dimPercent).toBe(25);
    expect(afterReset.panelsOpacityPercent).toBe(58);
    expect(afterReset.chatOpacityPercent).toBe(36);
    expect(afterReset.blurPx).toBe(0);
    expect(root.style.getPropertyValue('--wallpaper-dim')).toBe('0.25');
    expect(root.style.getPropertyValue('--wallpaper-panels-opacity')).toBe('0.58');
    expect(root.style.getPropertyValue('--wallpaper-chat-opacity')).toBe('0.36');
  });

  it('migrates uncustomized legacy wallpaper defaults while honoring explicit user customizations', () => {
    // Legacy uncustomized defaults (45 / 78 / 55 without schema v2) upgrade cleanly
    localStorage.setItem(
      'balacopapo:wallpaper',
      JSON.stringify({
        enabled: true,
        sourceType: 'url',
        imageUrl: 'https://example.com/legacy.jpg',
        fit: 'cover',
        zoomPercent: 100,
        posX: 50,
        posY: 50,
        blurPx: 4,
        dimPercent: 45,
        panelsOpacityPercent: 78,
        panelsBlurPx: 12,
        chatOpacityPercent: 55,
        chatBlurPx: 0,
      }),
    );
    const migrated = readStoredWallpaper();
    expect(migrated.dimPercent).toBe(25);
    expect(migrated.panelsOpacityPercent).toBe(58);
    expect(migrated.chatOpacityPercent).toBe(36);
    expect(migrated.blurPx).toBe(4);

    // Explicitly customized sliders are preserved and clamped
    localStorage.setItem(
      'balacopapo:wallpaper',
      JSON.stringify({
        enabled: true,
        sourceType: 'url',
        imageUrl: 'https://example.com/custom.jpg',
        dimPercent: 65,
        panelsOpacityPercent: 85,
        chatOpacityPercent: 40,
      }),
    );
    const custom = readStoredWallpaper();
    expect(custom.dimPercent).toBe(65);
    expect(custom.panelsOpacityPercent).toBe(85);
    expect(custom.chatOpacityPercent).toBe(40);

    // Explicit v2 config that intentionally chose 45/78/55 is honored
    localStorage.setItem('balacopapo:wallpaper-version', '2');
    localStorage.setItem(
      'balacopapo:wallpaper',
      JSON.stringify({
        enabled: true,
        sourceType: 'url',
        imageUrl: 'https://example.com/v2.jpg',
        dimPercent: 45,
        panelsOpacityPercent: 78,
        chatOpacityPercent: 55,
      }),
    );
    const v2 = readStoredWallpaper();
    expect(v2.dimPercent).toBe(45);
    expect(v2.panelsOpacityPercent).toBe(78);
    expect(v2.chatOpacityPercent).toBe(55);

    applyAppearanceToDocument('oled-green', false, [], v2, v2.imageUrl);
    expect(document.documentElement.dataset.theme).toBe('oled-green');
    expect(document.documentElement.style.getPropertyValue('--wallpaper-dim')).toBe('0.45');
  });
});
