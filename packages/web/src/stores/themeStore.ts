import { create } from 'zustand';
import { clearWallpaperBlob, loadWallpaperBlob, saveWallpaperBlob } from '../utils/wallpaperStorage';

export type BuiltinThemeId =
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

export type AppThemeId = BuiltinThemeId | `custom:${string}`;
export type ThemeScheme = 'dark' | 'light';
export type ThemeMode = 'dark' | 'light' | 'system';
export type WallpaperFit = 'cover' | 'contain' | 'zoom';

export interface ThemeOption {
  id: BuiltinThemeId;
  scheme: ThemeScheme;
  previewBg: string;
  previewSurface: string;
  previewAccent: string;
}

export interface CustomTheme {
  id: `custom:${string}`;
  name: string;
  scheme: ThemeScheme;
  bgBase: string;
  bgSurface: string;
  bgChat: string;
  accentPrimary: string;
  textPrimary: string;
}

export interface WallpaperConfig {
  enabled: boolean;
  sourceType: 'none' | 'upload' | 'url';
  imageUrl: string;
  fit: WallpaperFit;
  zoomPercent: number;
  posX: number;
  posY: number;
  blurPx: number;
  dimPercent: number;
  panelsOpacityPercent: number;
  panelsBlurPx: number;
  chatOpacityPercent: number;
  chatBlurPx: number;
}

export const APP_THEMES: readonly ThemeOption[] = [
  { id: 'aether', scheme: 'dark', previewBg: '#0b0b10', previewSurface: '#1a1a23', previewAccent: '#7c6cf6' },
  { id: 'midnight', scheme: 'dark', previewBg: '#000000', previewSurface: '#101014', previewAccent: '#6366f1' },
  { id: 'oled-green', scheme: 'dark', previewBg: '#000000', previewSurface: '#0d1410', previewAccent: '#22c55e' },
  { id: 'oled-red', scheme: 'dark', previewBg: '#000000', previewSurface: '#160b0d', previewAccent: '#ef4444' },
  { id: 'oled-yellow', scheme: 'dark', previewBg: '#000000', previewSurface: '#161308', previewAccent: '#facc15' },
  { id: 'nord', scheme: 'dark', previewBg: '#1c212b', previewSurface: '#262d3a', previewAccent: '#88c0d0' },
  { id: 'emerald', scheme: 'dark', previewBg: '#0a1210', previewSurface: '#13221d', previewAccent: '#34d399' },
  { id: 'amethyst', scheme: 'dark', previewBg: '#110c19', previewSurface: '#1f162d', previewAccent: '#c084fc' },
  { id: 'amber', scheme: 'dark', previewBg: '#14100b', previewSurface: '#241d14', previewAccent: '#f59e0b' },
  { id: 'light-clean', scheme: 'light', previewBg: '#f4f5f8', previewSurface: '#ffffff', previewAccent: '#5b50e6' },
  { id: 'light-lavender', scheme: 'light', previewBg: '#f3f0fa', previewSurface: '#fbf9ff', previewAccent: '#7c3aed' },
  { id: 'light-paper', scheme: 'light', previewBg: '#f6f1e7', previewSurface: '#fffdf8', previewAccent: '#d97706' },
] as const;

export const DEFAULT_WALLPAPER_CONFIG: WallpaperConfig = {
  enabled: false,
  sourceType: 'none',
  imageUrl: '',
  fit: 'cover',
  zoomPercent: 100,
  posX: 50,
  posY: 50,
  blurPx: 0,
  dimPercent: 25,
  panelsOpacityPercent: 58,
  panelsBlurPx: 12,
  chatOpacityPercent: 36,
  chatBlurPx: 0,
};

const THEME_STORAGE_KEY = 'balacopapo:theme';
const THEME_MODE_STORAGE_KEY = 'balacopapo:theme-mode';
const PREFERRED_DARK_STORAGE_KEY = 'balacopapo:preferred-dark-theme';
const PREFERRED_LIGHT_STORAGE_KEY = 'balacopapo:preferred-light-theme';
const CUSTOM_THEMES_STORAGE_KEY = 'balacopapo:custom-themes';
const WALLPAPER_STORAGE_KEY = 'balacopapo:wallpaper';
const WALLPAPER_VERSION_STORAGE_KEY = 'balacopapo:wallpaper-version';
const WALLPAPER_SCHEMA_VERSION = '2';
const LEGACY_DEFAULT_WALLPAPER_SCRIM = {
  dimPercent: 45,
  panelsOpacityPercent: 78,
  chatOpacityPercent: 55,
} as const;
const LOW_POWER_STORAGE_KEY = 'balacopapo:low-power';
const AUTO_LOW_POWER_IN_GAME_STORAGE_KEY = 'balacopapo:auto-low-power-in-game';

const CUSTOM_CSS_VAR_KEYS = [
  '--bg-base',
  '--bg-channel',
  '--bg-chat',
  '--bg-members',
  '--bg-elevated',
  '--bg-input',
  '--bg-overlay',
  '--border-hard',
  '--border-soft',
  '--accent-primary',
  '--accent-primary-hover',
  '--accent-primary-active',
  '--text-primary',
  '--text-secondary',
  '--text-tertiary',
  '--text-category',
  '--text-message',
  '--text-link',
  '--interactive-hover',
  '--interactive-active',
  '--interactive-selected',
  '--interactive-muted',
  '--glass-bg',
  '--glass-modal-bg',
  '--glass-border',
  '--glass-highlight',
] as const;

const WALLPAPER_CSS_VAR_KEYS = [
  '--wallpaper-image',
  '--wallpaper-size',
  '--wallpaper-pos-x',
  '--wallpaper-pos-y',
  '--wallpaper-blur',
  '--wallpaper-bleed-scale',
  '--wallpaper-dim',
  '--wallpaper-panels-opacity',
  '--wallpaper-panels-blur',
  '--wallpaper-chat-opacity',
  '--wallpaper-chat-blur',
] as const;

let activeWallpaperObjectUrl: string | null = null;
let systemSchemeListenerInstalled = false;

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, value));
}

export function normalizeHexColor(input: string, fallback: string): string {
  const trimmed = input.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) return trimmed.toLowerCase();
  if (/^#[0-9a-fA-F]{3}$/.test(trimmed)) {
    const [, r, g, b] = trimmed;
    return `#${r}${r}${g}${g}${b}${b}`.toLowerCase();
  }
  return fallback;
}

function hexToRgbTuple(hex: string): [number, number, number] {
  const safe = normalizeHexColor(hex, '#111118');
  return [
    parseInt(safe.slice(1, 3), 16),
    parseInt(safe.slice(3, 5), 16),
    parseInt(safe.slice(5, 7), 16),
  ];
}

function rgbToChannels([r, g, b]: [number, number, number]): string {
  return `${Math.round(clamp(r, 0, 255))} ${Math.round(clamp(g, 0, 255))} ${Math.round(clamp(b, 0, 255))}`;
}

function mixRgb(
  a: [number, number, number],
  b: [number, number, number],
  ratioB: number,
): [number, number, number] {
  const t = clamp(ratioB, 0, 1);
  return [
    a[0] * (1 - t) + b[0] * t,
    a[1] * (1 - t) + b[1] * t,
    a[2] * (1 - t) + b[2] * t,
  ];
}

export function sanitizeWallpaperUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
    return '';
  }
  return '';
}

function escapeCssUrl(url: string): string {
  return url.replace(/["\\()\r\n]/g, (ch) => encodeURIComponent(ch));
}

export function getThemeScheme(themeId: string, customThemes: readonly CustomTheme[]): ThemeScheme {
  const builtin = APP_THEMES.find((t) => t.id === themeId);
  if (builtin) return builtin.scheme;
  const custom = customThemes.find((t) => t.id === themeId);
  if (custom) return custom.scheme;
  return 'dark';
}

function isValidThemeId(themeId: string, customThemes: readonly CustomTheme[]): themeId is AppThemeId {
  return APP_THEMES.some((t) => t.id === themeId) || customThemes.some((t) => t.id === themeId);
}

function getSystemColorScheme(): ThemeScheme {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return 'dark';
  try {
    return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}

export function resolveActiveThemeId(
  mode: ThemeMode,
  preferredDark: AppThemeId,
  preferredLight: AppThemeId,
  customThemes: readonly CustomTheme[],
): AppThemeId {
  const effectiveScheme: ThemeScheme = mode === 'system' ? getSystemColorScheme() : mode;
  const candidate = effectiveScheme === 'light' ? preferredLight : preferredDark;
  if (isValidThemeId(candidate, customThemes)) return candidate;
  return effectiveScheme === 'light' ? 'light-clean' : 'aether';
}

function readStoredCustomThemes(): CustomTheme[] {
  try {
    const raw = localStorage.getItem(CUSTOM_THEMES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const valid: CustomTheme[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue;
      const obj = item as Partial<CustomTheme>;
      if (typeof obj.id !== 'string' || !obj.id.startsWith('custom:')) continue;
      const scheme: ThemeScheme = obj.scheme === 'light' ? 'light' : 'dark';
      const isLight = scheme === 'light';
      valid.push({
        id: obj.id as `custom:${string}`,
        name: typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim().slice(0, 40) : 'Custom',
        scheme,
        bgBase: normalizeHexColor(obj.bgBase ?? '', isLight ? '#e8ebf1' : '#0b0b10'),
        bgSurface: normalizeHexColor(obj.bgSurface ?? '', isLight ? '#f3f5f9' : '#1a1a23'),
        bgChat: normalizeHexColor(obj.bgChat ?? '', isLight ? '#ffffff' : '#13131a'),
        accentPrimary: normalizeHexColor(obj.accentPrimary ?? '', isLight ? '#5b50e6' : '#7c6cf6'),
        textPrimary: normalizeHexColor(obj.textPrimary ?? '', isLight ? '#161924' : '#efefef'),
      });
    }
    return valid;
  } catch {
    return [];
  }
}

export function readStoredWallpaper(): WallpaperConfig {
  try {
    const raw = localStorage.getItem(WALLPAPER_STORAGE_KEY);
    if (!raw) return DEFAULT_WALLPAPER_CONFIG;
    const parsed = JSON.parse(raw) as Partial<WallpaperConfig>;
    const sourceType: WallpaperConfig['sourceType'] =
      parsed.sourceType === 'upload' || parsed.sourceType === 'url' ? parsed.sourceType : 'none';
    const fit: WallpaperFit =
      parsed.fit === 'contain' || parsed.fit === 'zoom' ? parsed.fit : 'cover';

    const storedVersion = localStorage.getItem(WALLPAPER_VERSION_STORAGE_KEY);
    const isUncustomizedLegacyDefaults =
      storedVersion !== WALLPAPER_SCHEMA_VERSION
      && parsed.dimPercent === LEGACY_DEFAULT_WALLPAPER_SCRIM.dimPercent
      && parsed.panelsOpacityPercent === LEGACY_DEFAULT_WALLPAPER_SCRIM.panelsOpacityPercent
      && parsed.chatOpacityPercent === LEGACY_DEFAULT_WALLPAPER_SCRIM.chatOpacityPercent;

    const rawDim = isUncustomizedLegacyDefaults
      ? DEFAULT_WALLPAPER_CONFIG.dimPercent
      : (parsed.dimPercent ?? DEFAULT_WALLPAPER_CONFIG.dimPercent);
    const rawPanelsOpacity = isUncustomizedLegacyDefaults
      ? DEFAULT_WALLPAPER_CONFIG.panelsOpacityPercent
      : (parsed.panelsOpacityPercent ?? DEFAULT_WALLPAPER_CONFIG.panelsOpacityPercent);
    const rawChatOpacity = isUncustomizedLegacyDefaults
      ? DEFAULT_WALLPAPER_CONFIG.chatOpacityPercent
      : (parsed.chatOpacityPercent ?? DEFAULT_WALLPAPER_CONFIG.chatOpacityPercent);

    return {
      enabled: typeof parsed.enabled === 'boolean' ? parsed.enabled : false,
      sourceType,
      imageUrl: typeof parsed.imageUrl === 'string' ? sanitizeWallpaperUrl(parsed.imageUrl) : '',
      fit,
      zoomPercent: Math.round(clamp(parsed.zoomPercent ?? DEFAULT_WALLPAPER_CONFIG.zoomPercent, 50, 250)),
      posX: Math.round(clamp(parsed.posX ?? DEFAULT_WALLPAPER_CONFIG.posX, 0, 100)),
      posY: Math.round(clamp(parsed.posY ?? DEFAULT_WALLPAPER_CONFIG.posY, 0, 100)),
      blurPx: Math.round(clamp(parsed.blurPx ?? DEFAULT_WALLPAPER_CONFIG.blurPx, 0, 40)),
      dimPercent: Math.round(clamp(rawDim, 0, 90)),
      panelsOpacityPercent: Math.round(clamp(rawPanelsOpacity, 15, 100)),
      panelsBlurPx: Math.round(clamp(parsed.panelsBlurPx ?? DEFAULT_WALLPAPER_CONFIG.panelsBlurPx, 0, 32)),
      chatOpacityPercent: Math.round(clamp(rawChatOpacity, 0, 100)),
      chatBlurPx: Math.round(clamp(parsed.chatBlurPx ?? DEFAULT_WALLPAPER_CONFIG.chatBlurPx, 0, 24)),
    };
  } catch {
    return DEFAULT_WALLPAPER_CONFIG;
  }
}

function readStoredLowPower(): boolean {
  try {
    return localStorage.getItem(LOW_POWER_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

function readStoredAutoLowPowerInGame(): boolean {
  try {
    return localStorage.getItem(AUTO_LOW_POWER_IN_GAME_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

export function isEffectiveLowPower(state: {
  lowPowerMode: boolean;
  autoLowPowerInGame: boolean;
  inGameLowPowerActive: boolean;
}): boolean {
  return state.lowPowerMode || (state.autoLowPowerInGame && state.inGameLowPowerActive);
}

function readInitialThemePreferences(customThemes: readonly CustomTheme[]): {
  themeMode: ThemeMode;
  preferredDarkThemeId: AppThemeId;
  preferredLightThemeId: AppThemeId;
  theme: AppThemeId;
} {
  let legacyTheme: AppThemeId | null = null;
  let storedMode: ThemeMode | null = null;
  let storedDark: AppThemeId | null = null;
  let storedLight: AppThemeId | null = null;

  try {
    const rawLegacy = localStorage.getItem(THEME_STORAGE_KEY);
    if (rawLegacy && isValidThemeId(rawLegacy, customThemes)) {
      legacyTheme = rawLegacy;
    }
    const rawMode = localStorage.getItem(THEME_MODE_STORAGE_KEY);
    if (rawMode === 'dark' || rawMode === 'light' || rawMode === 'system') {
      storedMode = rawMode;
    }
    const rawDark = localStorage.getItem(PREFERRED_DARK_STORAGE_KEY);
    if (rawDark && isValidThemeId(rawDark, customThemes) && getThemeScheme(rawDark, customThemes) === 'dark') {
      storedDark = rawDark;
    }
    const rawLight = localStorage.getItem(PREFERRED_LIGHT_STORAGE_KEY);
    if (rawLight && isValidThemeId(rawLight, customThemes) && getThemeScheme(rawLight, customThemes) === 'light') {
      storedLight = rawLight;
    }
  } catch {
    // ignore storage errors
  }

  const preferredDarkThemeId: AppThemeId =
    storedDark
    ?? (legacyTheme && getThemeScheme(legacyTheme, customThemes) === 'dark' ? legacyTheme : 'aether');
  const preferredLightThemeId: AppThemeId =
    storedLight
    ?? (legacyTheme && getThemeScheme(legacyTheme, customThemes) === 'light' ? legacyTheme : 'light-clean');

  const themeMode: ThemeMode =
    storedMode
    ?? (legacyTheme ? getThemeScheme(legacyTheme, customThemes) : 'dark');

  const theme = resolveActiveThemeId(themeMode, preferredDarkThemeId, preferredLightThemeId, customThemes);
  return { themeMode, preferredDarkThemeId, preferredLightThemeId, theme };
}

function clearCustomThemeVariables(root: HTMLElement): void {
  for (const key of CUSTOM_CSS_VAR_KEYS) {
    root.style.removeProperty(key);
  }
  root.style.removeProperty('color-scheme');
}

function applyCustomThemeVariables(root: HTMLElement, custom: CustomTheme): void {
  const isLight = custom.scheme === 'light';
  const baseRgb = hexToRgbTuple(custom.bgBase);
  const surfaceRgb = hexToRgbTuple(custom.bgSurface);
  const chatRgb = hexToRgbTuple(custom.bgChat);
  const accentRgb = hexToRgbTuple(custom.accentPrimary);
  const textRgb = hexToRgbTuple(custom.textPrimary);
  const white: [number, number, number] = [255, 255, 255];
  const black: [number, number, number] = [0, 0, 0];

  const elevatedRgb = mixRgb(surfaceRgb, isLight ? black : white, isLight ? 0.06 : 0.08);
  const inputRgb = mixRgb(chatRgb, baseRgb, 0.5);
  const borderHardRgb = mixRgb(surfaceRgb, textRgb, isLight ? 0.16 : 0.12);
  const borderSoftRgb = mixRgb(surfaceRgb, textRgb, isLight ? 0.1 : 0.18);
  const accentHoverRgb = mixRgb(accentRgb, isLight ? black : black, 0.12);
  const accentActiveRgb = mixRgb(accentRgb, black, 0.22);
  const textMessageRgb = mixRgb(textRgb, surfaceRgb, 0.1);
  const textSecondaryRgb = mixRgb(textRgb, surfaceRgb, 0.34);
  const textTertiaryRgb = mixRgb(textRgb, surfaceRgb, 0.56);
  const textCategoryRgb = mixRgb(textRgb, surfaceRgb, 0.48);
  const interactiveMutedRgb = mixRgb(surfaceRgb, textRgb, 0.3);

  root.style.setProperty('color-scheme', isLight ? 'light' : 'dark');
  root.style.setProperty('--bg-base', rgbToChannels(baseRgb));
  root.style.setProperty('--bg-channel', rgbToChannels(surfaceRgb));
  root.style.setProperty('--bg-chat', rgbToChannels(chatRgb));
  root.style.setProperty('--bg-members', rgbToChannels(surfaceRgb));
  root.style.setProperty('--bg-elevated', rgbToChannels(elevatedRgb));
  root.style.setProperty('--bg-input', rgbToChannels(inputRgb));
  root.style.setProperty('--bg-overlay', isLight ? 'rgba(15, 23, 42, 0.45)' : 'rgba(0, 0, 0, 0.85)');
  root.style.setProperty('--border-hard', rgbToChannels(borderHardRgb));
  root.style.setProperty('--border-soft', rgbToChannels(borderSoftRgb));
  root.style.setProperty('--accent-primary', rgbToChannels(accentRgb));
  root.style.setProperty('--accent-primary-hover', rgbToChannels(accentHoverRgb));
  root.style.setProperty('--accent-primary-active', rgbToChannels(accentActiveRgb));
  root.style.setProperty('--text-primary', rgbToChannels(textRgb));
  root.style.setProperty('--text-secondary', rgbToChannels(textSecondaryRgb));
  root.style.setProperty('--text-tertiary', rgbToChannels(textTertiaryRgb));
  root.style.setProperty('--text-category', rgbToChannels(textCategoryRgb));
  root.style.setProperty('--text-message', rgbToChannels(textMessageRgb));
  root.style.setProperty('--text-link', rgbToChannels(accentRgb));
  root.style.setProperty(
    '--interactive-hover',
    isLight ? 'rgba(15, 23, 42, 0.06)' : 'rgba(255, 255, 255, 0.06)',
  );
  root.style.setProperty(
    '--interactive-active',
    isLight ? 'rgba(15, 23, 42, 0.11)' : 'rgba(255, 255, 255, 0.12)',
  );
  root.style.setProperty(
    '--interactive-selected',
    `rgba(${Math.round(accentRgb[0])}, ${Math.round(accentRgb[1])}, ${Math.round(accentRgb[2])}, 0.16)`,
  );
  root.style.setProperty('--interactive-muted', rgbToChannels(interactiveMutedRgb));
  root.style.setProperty(
    '--glass-bg',
    `rgba(${Math.round(surfaceRgb[0])}, ${Math.round(surfaceRgb[1])}, ${Math.round(surfaceRgb[2])}, ${isLight ? 0.84 : 0.62})`,
  );
  root.style.setProperty(
    '--glass-modal-bg',
    `rgba(${Math.round(surfaceRgb[0])}, ${Math.round(surfaceRgb[1])}, ${Math.round(surfaceRgb[2])}, ${isLight ? 0.96 : 0.88})`,
  );
  root.style.setProperty(
    '--glass-border',
    isLight ? 'rgba(15, 23, 42, 0.10)' : 'rgba(255, 255, 255, 0.08)',
  );
  root.style.setProperty(
    '--glass-highlight',
    isLight ? 'rgba(255, 255, 255, 0.70)' : 'rgba(255, 255, 255, 0.05)',
  );
}

function applyWallpaperToDocument(
  root: HTMLElement,
  wallpaper: WallpaperConfig,
  resolvedImageUrl: string | null,
  lowPowerMode: boolean,
): void {
  const activeUrl =
    !lowPowerMode && wallpaper.enabled && resolvedImageUrl && resolvedImageUrl.trim().length > 0
      ? resolvedImageUrl.trim()
      : null;

  if (!activeUrl) {
    delete root.dataset.hasWallpaper;
    delete root.dataset.wallpaperPanelsBlur;
    delete root.dataset.wallpaperChatBlur;
    for (const key of WALLPAPER_CSS_VAR_KEYS) {
      root.style.removeProperty(key);
    }
    return;
  }

  root.dataset.hasWallpaper = 'true';
  if (wallpaper.panelsBlurPx > 0) {
    root.dataset.wallpaperPanelsBlur = 'true';
  } else {
    delete root.dataset.wallpaperPanelsBlur;
  }
  if (wallpaper.chatBlurPx > 0) {
    root.dataset.wallpaperChatBlur = 'true';
  } else {
    delete root.dataset.wallpaperChatBlur;
  }

  const sizeValue =
    wallpaper.fit === 'zoom'
      ? `${clamp(wallpaper.zoomPercent, 50, 250)}% auto`
      : wallpaper.fit;
  const bleedScale = wallpaper.blurPx > 0 ? (1 + Math.min(0.14, wallpaper.blurPx * 0.0035)).toFixed(3) : '1';

  root.style.setProperty('--wallpaper-image', `url("${escapeCssUrl(activeUrl)}")`);
  root.style.setProperty('--wallpaper-size', sizeValue);
  root.style.setProperty('--wallpaper-pos-x', `${clamp(wallpaper.posX, 0, 100)}%`);
  root.style.setProperty('--wallpaper-pos-y', `${clamp(wallpaper.posY, 0, 100)}%`);
  root.style.setProperty('--wallpaper-blur', `${clamp(wallpaper.blurPx, 0, 40)}px`);
  root.style.setProperty('--wallpaper-bleed-scale', bleedScale);
  root.style.setProperty('--wallpaper-dim', (clamp(wallpaper.dimPercent, 0, 90) / 100).toFixed(2));
  root.style.setProperty(
    '--wallpaper-panels-opacity',
    (clamp(wallpaper.panelsOpacityPercent, 15, 100) / 100).toFixed(2),
  );
  root.style.setProperty('--wallpaper-panels-blur', `${clamp(wallpaper.panelsBlurPx, 0, 32)}px`);
  root.style.setProperty(
    '--wallpaper-chat-opacity',
    (clamp(wallpaper.chatOpacityPercent, 0, 100) / 100).toFixed(2),
  );
  root.style.setProperty('--wallpaper-chat-blur', `${clamp(wallpaper.chatBlurPx, 0, 24)}px`);
}

export function applyAppearanceToDocument(
  theme: AppThemeId,
  lowPowerMode: boolean,
  customThemes: readonly CustomTheme[] = [],
  wallpaper: WallpaperConfig = DEFAULT_WALLPAPER_CONFIG,
  resolvedWallpaperUrl: string | null = null,
): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  const custom = customThemes.find((t) => t.id === theme);
  if (custom) {
    root.dataset.theme = custom.id;
    applyCustomThemeVariables(root, custom);
  } else {
    clearCustomThemeVariables(root);
    if (theme === 'aether') {
      delete root.dataset.theme;
    } else {
      root.dataset.theme = theme;
    }
  }

  if (lowPowerMode) {
    root.dataset.lowPower = 'true';
  } else {
    delete root.dataset.lowPower;
  }

  applyWallpaperToDocument(root, wallpaper, resolvedWallpaperUrl, lowPowerMode);

  if (typeof window !== 'undefined') {
    window.backspace?.setLowPowerMode?.(lowPowerMode);
  }
}

interface ThemeState {
  theme: AppThemeId;
  themeMode: ThemeMode;
  preferredDarkThemeId: AppThemeId;
  preferredLightThemeId: AppThemeId;
  customThemes: CustomTheme[];
  lowPowerMode: boolean;
  autoLowPowerInGame: boolean;
  inGameLowPowerActive: boolean;
  wallpaper: WallpaperConfig;
  wallpaperPreviewUrl: string | null;
  setTheme: (theme: AppThemeId) => void;
  setThemeMode: (mode: ThemeMode) => void;
  setPreferredDarkTheme: (theme: AppThemeId) => void;
  setPreferredLightTheme: (theme: AppThemeId) => void;
  saveCustomTheme: (theme: Omit<CustomTheme, 'id'> & { id?: `custom:${string}` }) => CustomTheme;
  deleteCustomTheme: (themeId: `custom:${string}`) => void;
  setLowPowerMode: (enabled: boolean) => void;
  setAutoLowPowerInGame: (enabled: boolean) => void;
  setInGameLowPowerActive: (active: boolean) => void;
  setWallpaper: (patch: Partial<WallpaperConfig>) => void;
  uploadWallpaperFile: (file: Blob) => Promise<void>;
  clearWallpaper: () => Promise<void>;
  resetWallpaperAdjustments: () => void;
}

const initialCustomThemes = readStoredCustomThemes();
const initialPrefs = readInitialThemePreferences(initialCustomThemes);
const initialLowPower = readStoredLowPower();
const initialAutoLowPowerInGame = readStoredAutoLowPowerInGame();
const initialWallpaper = readStoredWallpaper();
const initialWallpaperPreviewUrl =
  initialWallpaper.sourceType === 'url' && initialWallpaper.imageUrl ? initialWallpaper.imageUrl : null;

function persistThemePreferences(state: {
  theme: AppThemeId;
  themeMode: ThemeMode;
  preferredDarkThemeId: AppThemeId;
  preferredLightThemeId: AppThemeId;
  customThemes: readonly CustomTheme[];
  wallpaper: WallpaperConfig;
}): void {
  try {
    localStorage.setItem(THEME_STORAGE_KEY, state.theme);
    localStorage.setItem(THEME_MODE_STORAGE_KEY, state.themeMode);
    localStorage.setItem(PREFERRED_DARK_STORAGE_KEY, state.preferredDarkThemeId);
    localStorage.setItem(PREFERRED_LIGHT_STORAGE_KEY, state.preferredLightThemeId);
    localStorage.setItem(CUSTOM_THEMES_STORAGE_KEY, JSON.stringify(state.customThemes));
    localStorage.setItem(WALLPAPER_STORAGE_KEY, JSON.stringify(state.wallpaper));
    localStorage.setItem(WALLPAPER_VERSION_STORAGE_KEY, WALLPAPER_SCHEMA_VERSION);
  } catch {
    // ignore storage quota errors
  }
}

function getEffectiveWallpaperUrl(wallpaper: WallpaperConfig, uploadedObjectUrl: string | null): string | null {
  if (!wallpaper.enabled) return null;
  if (wallpaper.sourceType === 'upload') return uploadedObjectUrl;
  if (wallpaper.sourceType === 'url') return sanitizeWallpaperUrl(wallpaper.imageUrl) || null;
  return null;
}

export const useThemeStore = create<ThemeState>((set, get) => ({
  theme: initialPrefs.theme,
  themeMode: initialPrefs.themeMode,
  preferredDarkThemeId: initialPrefs.preferredDarkThemeId,
  preferredLightThemeId: initialPrefs.preferredLightThemeId,
  customThemes: initialCustomThemes,
  lowPowerMode: initialLowPower,
  autoLowPowerInGame: initialAutoLowPowerInGame,
  inGameLowPowerActive: false,
  wallpaper: initialWallpaper,
  wallpaperPreviewUrl: initialWallpaperPreviewUrl,

  setTheme: (theme) => {
    const state = get();
    if (!isValidThemeId(theme, state.customThemes)) return;
    const scheme = getThemeScheme(theme, state.customThemes);
    const preferredDarkThemeId = scheme === 'dark' ? theme : state.preferredDarkThemeId;
    const preferredLightThemeId = scheme === 'light' ? theme : state.preferredLightThemeId;
    const themeMode: ThemeMode = state.themeMode === 'system' ? scheme : scheme;
    const nextTheme = resolveActiveThemeId(
      themeMode,
      preferredDarkThemeId,
      preferredLightThemeId,
      state.customThemes,
    );
    const nextState = {
      theme: nextTheme,
      themeMode,
      preferredDarkThemeId,
      preferredLightThemeId,
      customThemes: state.customThemes,
      wallpaper: state.wallpaper,
    };
    persistThemePreferences(nextState);
    applyAppearanceToDocument(
      nextTheme,
      isEffectiveLowPower(state),
      state.customThemes,
      state.wallpaper,
      getEffectiveWallpaperUrl(state.wallpaper, state.wallpaperPreviewUrl),
    );
    set({
      theme: nextTheme,
      themeMode,
      preferredDarkThemeId,
      preferredLightThemeId,
    });
  },

  setThemeMode: (themeMode) => {
    const state = get();
    const nextTheme = resolveActiveThemeId(
      themeMode,
      state.preferredDarkThemeId,
      state.preferredLightThemeId,
      state.customThemes,
    );
    persistThemePreferences({
      theme: nextTheme,
      themeMode,
      preferredDarkThemeId: state.preferredDarkThemeId,
      preferredLightThemeId: state.preferredLightThemeId,
      customThemes: state.customThemes,
      wallpaper: state.wallpaper,
    });
    applyAppearanceToDocument(
      nextTheme,
      isEffectiveLowPower(state),
      state.customThemes,
      state.wallpaper,
      getEffectiveWallpaperUrl(state.wallpaper, state.wallpaperPreviewUrl),
    );
    set({ themeMode, theme: nextTheme });
  },

  setPreferredDarkTheme: (themeId) => {
    const state = get();
    if (!isValidThemeId(themeId, state.customThemes) || getThemeScheme(themeId, state.customThemes) !== 'dark') {
      return;
    }
    const nextTheme = resolveActiveThemeId(
      state.themeMode,
      themeId,
      state.preferredLightThemeId,
      state.customThemes,
    );
    persistThemePreferences({
      theme: nextTheme,
      themeMode: state.themeMode,
      preferredDarkThemeId: themeId,
      preferredLightThemeId: state.preferredLightThemeId,
      customThemes: state.customThemes,
      wallpaper: state.wallpaper,
    });
    applyAppearanceToDocument(
      nextTheme,
      isEffectiveLowPower(state),
      state.customThemes,
      state.wallpaper,
      getEffectiveWallpaperUrl(state.wallpaper, state.wallpaperPreviewUrl),
    );
    set({ preferredDarkThemeId: themeId, theme: nextTheme });
  },

  setPreferredLightTheme: (themeId) => {
    const state = get();
    if (!isValidThemeId(themeId, state.customThemes) || getThemeScheme(themeId, state.customThemes) !== 'light') {
      return;
    }
    const nextTheme = resolveActiveThemeId(
      state.themeMode,
      state.preferredDarkThemeId,
      themeId,
      state.customThemes,
    );
    persistThemePreferences({
      theme: nextTheme,
      themeMode: state.themeMode,
      preferredDarkThemeId: state.preferredDarkThemeId,
      preferredLightThemeId: themeId,
      customThemes: state.customThemes,
      wallpaper: state.wallpaper,
    });
    applyAppearanceToDocument(
      nextTheme,
      isEffectiveLowPower(state),
      state.customThemes,
      state.wallpaper,
      getEffectiveWallpaperUrl(state.wallpaper, state.wallpaperPreviewUrl),
    );
    set({ preferredLightThemeId: themeId, theme: nextTheme });
  },

  saveCustomTheme: (input) => {
    const state = get();
    const isLight = input.scheme === 'light';
    const id: `custom:${string}` =
      input.id && input.id.startsWith('custom:')
        ? input.id
        : `custom:${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const normalized: CustomTheme = {
      id,
      name: input.name.trim().slice(0, 40) || 'Custom',
      scheme: isLight ? 'light' : 'dark',
      bgBase: normalizeHexColor(input.bgBase, isLight ? '#e8ebf1' : '#0b0b10'),
      bgSurface: normalizeHexColor(input.bgSurface, isLight ? '#f3f5f9' : '#1a1a23'),
      bgChat: normalizeHexColor(input.bgChat, isLight ? '#ffffff' : '#13131a'),
      accentPrimary: normalizeHexColor(input.accentPrimary, isLight ? '#5b50e6' : '#7c6cf6'),
      textPrimary: normalizeHexColor(input.textPrimary, isLight ? '#161924' : '#efefef'),
    };

    const existingIdx = state.customThemes.findIndex((t) => t.id === id);
    const customThemes =
      existingIdx >= 0
        ? state.customThemes.map((t, i) => (i === existingIdx ? normalized : t))
        : [...state.customThemes, normalized];

    const preferredDarkThemeId =
      normalized.scheme === 'dark' ? normalized.id : state.preferredDarkThemeId;
    const preferredLightThemeId =
      normalized.scheme === 'light' ? normalized.id : state.preferredLightThemeId;
    const nextTheme = resolveActiveThemeId(
      state.themeMode,
      preferredDarkThemeId,
      preferredLightThemeId,
      customThemes,
    );

    persistThemePreferences({
      theme: nextTheme,
      themeMode: state.themeMode,
      preferredDarkThemeId,
      preferredLightThemeId,
      customThemes,
      wallpaper: state.wallpaper,
    });
    applyAppearanceToDocument(
      nextTheme,
      isEffectiveLowPower(state),
      customThemes,
      state.wallpaper,
      getEffectiveWallpaperUrl(state.wallpaper, state.wallpaperPreviewUrl),
    );
    set({
      customThemes,
      preferredDarkThemeId,
      preferredLightThemeId,
      theme: nextTheme,
    });
    return normalized;
  },

  deleteCustomTheme: (themeId) => {
    const state = get();
    const customThemes = state.customThemes.filter((t) => t.id !== themeId);
    const preferredDarkThemeId: AppThemeId =
      state.preferredDarkThemeId === themeId ? 'aether' : state.preferredDarkThemeId;
    const preferredLightThemeId: AppThemeId =
      state.preferredLightThemeId === themeId ? 'light-clean' : state.preferredLightThemeId;
    const nextTheme = resolveActiveThemeId(
      state.themeMode,
      preferredDarkThemeId,
      preferredLightThemeId,
      customThemes,
    );

    persistThemePreferences({
      theme: nextTheme,
      themeMode: state.themeMode,
      preferredDarkThemeId,
      preferredLightThemeId,
      customThemes,
      wallpaper: state.wallpaper,
    });
    applyAppearanceToDocument(
      nextTheme,
      isEffectiveLowPower(state),
      customThemes,
      state.wallpaper,
      getEffectiveWallpaperUrl(state.wallpaper, state.wallpaperPreviewUrl),
    );
    set({
      customThemes,
      preferredDarkThemeId,
      preferredLightThemeId,
      theme: nextTheme,
    });
  },

  setLowPowerMode: (enabled) => {
    const state = get();
    try {
      localStorage.setItem(LOW_POWER_STORAGE_KEY, enabled ? 'true' : 'false');
    } catch {
      // ignore storage errors
    }
    const effective = isEffectiveLowPower({
      lowPowerMode: enabled,
      autoLowPowerInGame: state.autoLowPowerInGame,
      inGameLowPowerActive: state.inGameLowPowerActive,
    });
    applyAppearanceToDocument(
      state.theme,
      effective,
      state.customThemes,
      state.wallpaper,
      getEffectiveWallpaperUrl(state.wallpaper, state.wallpaperPreviewUrl),
    );
    set({ lowPowerMode: enabled });
  },

  setAutoLowPowerInGame: (enabled) => {
    const state = get();
    try {
      localStorage.setItem(AUTO_LOW_POWER_IN_GAME_STORAGE_KEY, enabled ? 'true' : 'false');
    } catch {
      // ignore storage errors
    }
    const effective = isEffectiveLowPower({
      lowPowerMode: state.lowPowerMode,
      autoLowPowerInGame: enabled,
      inGameLowPowerActive: state.inGameLowPowerActive,
    });
    applyAppearanceToDocument(
      state.theme,
      effective,
      state.customThemes,
      state.wallpaper,
      getEffectiveWallpaperUrl(state.wallpaper, state.wallpaperPreviewUrl),
    );
    set({ autoLowPowerInGame: enabled });
  },

  setInGameLowPowerActive: (active) => {
    const state = get();
    if (state.inGameLowPowerActive === active) return;
    const effective = isEffectiveLowPower({
      lowPowerMode: state.lowPowerMode,
      autoLowPowerInGame: state.autoLowPowerInGame,
      inGameLowPowerActive: active,
    });
    applyAppearanceToDocument(
      state.theme,
      effective,
      state.customThemes,
      state.wallpaper,
      getEffectiveWallpaperUrl(state.wallpaper, state.wallpaperPreviewUrl),
    );
    set({ inGameLowPowerActive: active });
  },

  setWallpaper: (patch) => {
    const state = get();
    const nextImageUrl =
      patch.imageUrl !== undefined ? sanitizeWallpaperUrl(patch.imageUrl) : state.wallpaper.imageUrl;
    const nextWallpaper: WallpaperConfig = {
      ...state.wallpaper,
      ...patch,
      imageUrl: nextImageUrl,
      zoomPercent: Math.round(clamp(patch.zoomPercent ?? state.wallpaper.zoomPercent, 50, 250)),
      posX: Math.round(clamp(patch.posX ?? state.wallpaper.posX, 0, 100)),
      posY: Math.round(clamp(patch.posY ?? state.wallpaper.posY, 0, 100)),
      blurPx: Math.round(clamp(patch.blurPx ?? state.wallpaper.blurPx, 0, 40)),
      dimPercent: Math.round(clamp(patch.dimPercent ?? state.wallpaper.dimPercent, 0, 90)),
      panelsOpacityPercent: Math.round(
        clamp(patch.panelsOpacityPercent ?? state.wallpaper.panelsOpacityPercent, 15, 100),
      ),
      panelsBlurPx: Math.round(clamp(patch.panelsBlurPx ?? state.wallpaper.panelsBlurPx, 0, 32)),
      chatOpacityPercent: Math.round(
        clamp(patch.chatOpacityPercent ?? state.wallpaper.chatOpacityPercent, 0, 100),
      ),
      chatBlurPx: Math.round(clamp(patch.chatBlurPx ?? state.wallpaper.chatBlurPx, 0, 24)),
    };

    const nextPreview =
      nextWallpaper.sourceType === 'url'
        ? (nextWallpaper.imageUrl || null)
        : nextWallpaper.sourceType === 'upload'
          ? state.wallpaperPreviewUrl
          : null;

    persistThemePreferences({
      theme: state.theme,
      themeMode: state.themeMode,
      preferredDarkThemeId: state.preferredDarkThemeId,
      preferredLightThemeId: state.preferredLightThemeId,
      customThemes: state.customThemes,
      wallpaper: nextWallpaper,
    });
    applyAppearanceToDocument(
      state.theme,
      isEffectiveLowPower(state),
      state.customThemes,
      nextWallpaper,
      getEffectiveWallpaperUrl(nextWallpaper, nextPreview),
    );
    set({ wallpaper: nextWallpaper, wallpaperPreviewUrl: nextPreview });
  },

  uploadWallpaperFile: async (file) => {
    await saveWallpaperBlob(file);
    if (activeWallpaperObjectUrl && typeof URL.revokeObjectURL === 'function') {
      URL.revokeObjectURL(activeWallpaperObjectUrl);
    }
    const objectUrl =
      typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function'
        ? URL.createObjectURL(file)
        : '';
    activeWallpaperObjectUrl = objectUrl || null;

    const state = get();
    const nextWallpaper: WallpaperConfig = {
      ...state.wallpaper,
      enabled: true,
      sourceType: 'upload',
      imageUrl: '',
    };

    persistThemePreferences({
      theme: state.theme,
      themeMode: state.themeMode,
      preferredDarkThemeId: state.preferredDarkThemeId,
      preferredLightThemeId: state.preferredLightThemeId,
      customThemes: state.customThemes,
      wallpaper: nextWallpaper,
    });
    applyAppearanceToDocument(
      state.theme,
      isEffectiveLowPower(state),
      state.customThemes,
      nextWallpaper,
      activeWallpaperObjectUrl,
    );
    set({ wallpaper: nextWallpaper, wallpaperPreviewUrl: activeWallpaperObjectUrl });
  },

  clearWallpaper: async () => {
    await clearWallpaperBlob();
    if (activeWallpaperObjectUrl && typeof URL.revokeObjectURL === 'function') {
      URL.revokeObjectURL(activeWallpaperObjectUrl);
    }
    activeWallpaperObjectUrl = null;

    const state = get();
    const nextWallpaper: WallpaperConfig = {
      ...DEFAULT_WALLPAPER_CONFIG,
      enabled: false,
      sourceType: 'none',
      imageUrl: '',
    };
    persistThemePreferences({
      theme: state.theme,
      themeMode: state.themeMode,
      preferredDarkThemeId: state.preferredDarkThemeId,
      preferredLightThemeId: state.preferredLightThemeId,
      customThemes: state.customThemes,
      wallpaper: nextWallpaper,
    });
    applyAppearanceToDocument(state.theme, isEffectiveLowPower(state), state.customThemes, nextWallpaper, null);
    set({ wallpaper: nextWallpaper, wallpaperPreviewUrl: null });
  },

  resetWallpaperAdjustments: () => {
    const state = get();
    get().setWallpaper({
      fit: DEFAULT_WALLPAPER_CONFIG.fit,
      zoomPercent: DEFAULT_WALLPAPER_CONFIG.zoomPercent,
      posX: DEFAULT_WALLPAPER_CONFIG.posX,
      posY: DEFAULT_WALLPAPER_CONFIG.posY,
      blurPx: DEFAULT_WALLPAPER_CONFIG.blurPx,
      dimPercent: DEFAULT_WALLPAPER_CONFIG.dimPercent,
      panelsOpacityPercent: DEFAULT_WALLPAPER_CONFIG.panelsOpacityPercent,
      panelsBlurPx: DEFAULT_WALLPAPER_CONFIG.panelsBlurPx,
      chatOpacityPercent: DEFAULT_WALLPAPER_CONFIG.chatOpacityPercent,
      chatBlurPx: DEFAULT_WALLPAPER_CONFIG.chatBlurPx,
      enabled: state.wallpaper.enabled,
    });
  },
}));

export function initAppearancePreferences(): void {
  const state = useThemeStore.getState();
  const resolved = resolveActiveThemeId(
    state.themeMode,
    state.preferredDarkThemeId,
    state.preferredLightThemeId,
    state.customThemes,
  );
  if (resolved !== state.theme) {
    useThemeStore.setState({ theme: resolved });
  }
  applyAppearanceToDocument(
    resolved,
    isEffectiveLowPower(state),
    state.customThemes,
    state.wallpaper,
    getEffectiveWallpaperUrl(state.wallpaper, state.wallpaperPreviewUrl),
  );

  if (state.wallpaper.sourceType === 'upload') {
    void loadWallpaperBlob().then((blob) => {
      if (!blob) return;
      if (activeWallpaperObjectUrl && typeof URL.revokeObjectURL === 'function') {
        URL.revokeObjectURL(activeWallpaperObjectUrl);
      }
      const objectUrl =
        typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function'
          ? URL.createObjectURL(blob)
          : null;
      activeWallpaperObjectUrl = objectUrl;
      const latest = useThemeStore.getState();
      useThemeStore.setState({ wallpaperPreviewUrl: objectUrl });
      applyAppearanceToDocument(
        latest.theme,
        isEffectiveLowPower(latest),
        latest.customThemes,
        latest.wallpaper,
        getEffectiveWallpaperUrl(latest.wallpaper, objectUrl),
      );
    });
  }

  if (!systemSchemeListenerInstalled && typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    systemSchemeListenerInstalled = true;
    try {
      const mql = window.matchMedia('(prefers-color-scheme: light)');
      const onChange = () => {
        const latest = useThemeStore.getState();
        if (latest.themeMode !== 'system') return;
        const nextTheme = resolveActiveThemeId(
          'system',
          latest.preferredDarkThemeId,
          latest.preferredLightThemeId,
          latest.customThemes,
        );
        applyAppearanceToDocument(
          nextTheme,
          isEffectiveLowPower(latest),
          latest.customThemes,
          latest.wallpaper,
          getEffectiveWallpaperUrl(latest.wallpaper, latest.wallpaperPreviewUrl),
        );
        useThemeStore.setState({ theme: nextTheme });
      };
      if (typeof mql.addEventListener === 'function') {
        mql.addEventListener('change', onChange);
      }
    } catch {
      // ignore unsupported matchMedia implementations
    }
  }
}
