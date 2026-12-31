import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  APP_THEMES,
  sanitizeWallpaperUrl,
  useThemeStore,
  type AppThemeId,
  type CustomTheme,
  type ThemeMode,
  type ThemeScheme,
  type WallpaperFit,
} from '../../../stores/themeStore';
import { useFormatters } from '../../../i18n/formatters';
import { Toggle } from '../../ui/Toggle';

interface CustomDraft {
  id?: `custom:${string}`;
  name: string;
  scheme: ThemeScheme;
  bgBase: string;
  bgSurface: string;
  bgChat: string;
  accentPrimary: string;
  textPrimary: string;
}

const DEFAULT_DARK_DRAFT: CustomDraft = {
  name: '',
  scheme: 'dark',
  bgBase: '#0b0b10',
  bgSurface: '#1a1a23',
  bgChat: '#13131a',
  accentPrimary: '#7c6cf6',
  textPrimary: '#efefef',
};

const DEFAULT_LIGHT_DRAFT: CustomDraft = {
  name: '',
  scheme: 'light',
  bgBase: '#e8ebf1',
  bgSurface: '#f3f5f9',
  bgChat: '#ffffff',
  accentPrimary: '#5b50e6',
  textPrimary: '#161924',
};

const ANCHOR_PRESETS = [
  { id: 'tl', x: 0, y: 0, labelKey: 'settings:appearance.wallpaper.positions.topLeft' },
  { id: 'tc', x: 50, y: 0, labelKey: 'settings:appearance.wallpaper.positions.top' },
  { id: 'tr', x: 100, y: 0, labelKey: 'settings:appearance.wallpaper.positions.topRight' },
  { id: 'cl', x: 0, y: 50, labelKey: 'settings:appearance.wallpaper.positions.left' },
  { id: 'cc', x: 50, y: 50, labelKey: 'settings:appearance.wallpaper.positions.center' },
  { id: 'cr', x: 100, y: 50, labelKey: 'settings:appearance.wallpaper.positions.right' },
  { id: 'bl', x: 0, y: 100, labelKey: 'settings:appearance.wallpaper.positions.bottomLeft' },
  { id: 'bc', x: 50, y: 100, labelKey: 'settings:appearance.wallpaper.positions.bottom' },
  { id: 'br', x: 100, y: 100, labelKey: 'settings:appearance.wallpaper.positions.bottomRight' },
] as const;

export function ThemeAndPerformanceSection() {
  const { t } = useTranslation(['settings']);
  const formatters = useFormatters();
  const theme = useThemeStore((s) => s.theme);
  const themeMode = useThemeStore((s) => s.themeMode);
  const preferredDarkThemeId = useThemeStore((s) => s.preferredDarkThemeId);
  const preferredLightThemeId = useThemeStore((s) => s.preferredLightThemeId);
  const customThemes = useThemeStore((s) => s.customThemes);
  const lowPowerMode = useThemeStore((s) => s.lowPowerMode);
  const autoLowPowerInGame = useThemeStore((s) => s.autoLowPowerInGame);
  const inGameLowPowerActive = useThemeStore((s) => s.inGameLowPowerActive);
  const effectiveLowPower = lowPowerMode || (autoLowPowerInGame && inGameLowPowerActive);
  const wallpaper = useThemeStore((s) => s.wallpaper);
  const wallpaperPreviewUrl = useThemeStore((s) => s.wallpaperPreviewUrl);

  const setThemeMode = useThemeStore((s) => s.setThemeMode);
  const setPreferredDarkTheme = useThemeStore((s) => s.setPreferredDarkTheme);
  const setPreferredLightTheme = useThemeStore((s) => s.setPreferredLightTheme);
  const saveCustomTheme = useThemeStore((s) => s.saveCustomTheme);
  const deleteCustomTheme = useThemeStore((s) => s.deleteCustomTheme);
  const setLowPowerMode = useThemeStore((s) => s.setLowPowerMode);
  const setAutoLowPowerInGame = useThemeStore((s) => s.setAutoLowPowerInGame);
  const setWallpaper = useThemeStore((s) => s.setWallpaper);
  const uploadWallpaperFile = useThemeStore((s) => s.uploadWallpaperFile);
  const clearWallpaper = useThemeStore((s) => s.clearWallpaper);
  const resetWallpaperAdjustments = useThemeStore((s) => s.resetWallpaperAdjustments);

  const [editorOpen, setEditorOpen] = useState(false);
  const [draft, setDraft] = useState<CustomDraft>(DEFAULT_DARK_DRAFT);
  const [urlInput, setUrlInput] = useState(wallpaper.imageUrl);
  const [urlError, setUrlError] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const darkBuiltins = APP_THEMES.filter((o) => o.scheme === 'dark');
  const lightBuiltins = APP_THEMES.filter((o) => o.scheme === 'light');
  const darkCustoms = customThemes.filter((c) => c.scheme === 'dark');
  const lightCustoms = customThemes.filter((c) => c.scheme === 'light');

  const modes = [
    { id: 'dark' as ThemeMode, labelKey: 'settings:appearance.theme.mode.dark' },
    { id: 'light' as ThemeMode, labelKey: 'settings:appearance.theme.mode.light' },
    { id: 'system' as ThemeMode, labelKey: 'settings:appearance.theme.mode.system' },
  ] as const;

  const fitOptions = [
    { id: 'cover' as WallpaperFit, labelKey: 'settings:appearance.wallpaper.fit.cover' },
    { id: 'contain' as WallpaperFit, labelKey: 'settings:appearance.wallpaper.fit.contain' },
    { id: 'zoom' as WallpaperFit, labelKey: 'settings:appearance.wallpaper.fit.zoom' },
  ] as const;

  const openCreateEditor = (scheme: ThemeScheme) => {
    setDraft(scheme === 'light' ? { ...DEFAULT_LIGHT_DRAFT } : { ...DEFAULT_DARK_DRAFT });
    setEditorOpen(true);
  };

  const openEditCustom = (custom: CustomTheme) => {
    setDraft({
      id: custom.id,
      name: custom.name,
      scheme: custom.scheme,
      bgBase: custom.bgBase,
      bgSurface: custom.bgSurface,
      bgChat: custom.bgChat,
      accentPrimary: custom.accentPrimary,
      textPrimary: custom.textPrimary,
    });
    setEditorOpen(true);
  };

  const handleSaveCustom = () => {
    const fallbackName =
      draft.scheme === 'light'
        ? t('settings:appearance.theme.custom.defaultLightName')
        : t('settings:appearance.theme.custom.defaultDarkName');
    saveCustomTheme({
      ...draft,
      name: draft.name.trim() || fallbackName,
    });
    setEditorOpen(false);
  };

  const handleApplyUrl = () => {
    const safe = sanitizeWallpaperUrl(urlInput);
    if (!safe) {
      setUrlError(true);
      return;
    }
    setUrlError(false);
    setWallpaper({ enabled: true, sourceType: 'url', imageUrl: safe });
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    void uploadWallpaperFile(file);
    e.target.value = '';
  };

  const renderThemeCard = (opts: {
    id: AppThemeId;
    label: string;
    previewBg: string;
    previewAccent: string;
    selected: boolean;
    activeNow: boolean;
    onSelect: () => void;
    custom?: CustomTheme;
  }) => (
    <div
      key={opts.id}
      className={`flex items-center gap-2 p-2 rounded-lg border transition-colors ${
        opts.selected
          ? 'border-accent-primary bg-accent-primary/10'
          : 'border-border-soft bg-surface-base/60 hover:bg-interactive-hover'
      }`}
    >
      <button
        type="button"
        onClick={opts.onSelect}
        aria-pressed={opts.selected}
        className="flex items-center gap-2.5 flex-1 min-w-0 text-left"
      >
        <span
          className="w-7 h-7 rounded-md shrink-0 border border-white/15 flex items-end justify-end p-1"
          style={{ backgroundColor: opts.previewBg }}
          aria-hidden="true"
        >
          <span
            className="w-3 h-3 rounded-full"
            style={{ backgroundColor: opts.previewAccent }}
          />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-xs font-medium text-txt-primary truncate">{opts.label}</span>
          {opts.activeNow && (
            <span className="block text-[10px] text-accent-primary">
              {t('settings:appearance.theme.activeBadge')}
            </span>
          )}
        </span>
      </button>
      {opts.custom && (
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => openEditCustom(opts.custom!)}
            aria-label={t('settings:appearance.theme.custom.edit')}
            title={t('settings:appearance.theme.custom.edit')}
            className="px-1.5 py-1 text-[11px] rounded bg-white/[0.04] hover:bg-white/[0.1] text-txt-secondary hover:text-txt-primary transition-colors"
          >
            ✎
          </button>
          <button
            type="button"
            onClick={() => deleteCustomTheme(opts.custom!.id)}
            aria-label={t('settings:appearance.theme.custom.delete')}
            title={t('settings:appearance.theme.custom.delete')}
            className="px-1.5 py-1 text-[11px] rounded bg-white/[0.04] hover:bg-accent-rose/20 text-txt-secondary hover:text-txt-danger transition-colors"
          >
            ✕
          </button>
        </div>
      )}
    </div>
  );

  const hasWallpaperSource =
    (wallpaper.sourceType === 'upload' && Boolean(wallpaperPreviewUrl))
    || (wallpaper.sourceType === 'url' && Boolean(wallpaper.imageUrl));

  return (
    <>
      <div className="bg-surface-channel rounded-[10px] p-4 space-y-4 border border-border-soft">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-txt-primary">
              {t('settings:appearance.theme.title')}
            </h3>
            <p className="text-xs text-txt-tertiary mt-0.5">
              {t('settings:appearance.theme.description')}
            </p>
          </div>
          <button
            type="button"
            onClick={() => openCreateEditor(themeMode === 'light' ? 'light' : 'dark')}
            className="px-3 py-1.5 text-xs font-medium rounded-lg bg-accent-primary/20 hover:bg-accent-primary/30 text-txt-primary border border-accent-primary/40 transition-colors shrink-0"
          >
            {t('settings:appearance.theme.custom.createButton')}
          </button>
        </div>

        {/* Color scheme mode: Dark / Light / System Auto */}
        <div className="space-y-1.5">
          <div className="text-xs font-medium text-txt-secondary">
            {t('settings:appearance.theme.mode.label')}
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            {modes.map((m) => {
              const active = themeMode === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setThemeMode(m.id)}
                  className={`px-2.5 py-1.5 text-xs rounded-lg border transition-colors ${
                    active
                      ? 'bg-accent-primary/20 border-accent-primary text-txt-primary font-medium'
                      : 'bg-surface-base/60 border-border-soft text-txt-secondary hover:bg-interactive-hover'
                  }`}
                >
                  {t(m.labelKey)}
                </button>
              );
            })}
          </div>
          <p className="text-[11px] text-txt-tertiary">
            {t('settings:appearance.theme.mode.hint')}
          </p>
        </div>

        {/* Custom Theme Creator / Editor */}
        {editorOpen && (
          <div className="rounded-lg border border-accent-primary/40 bg-surface-base/70 p-3.5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs font-semibold text-txt-primary">
                {draft.id
                  ? t('settings:appearance.theme.custom.editTitle')
                  : t('settings:appearance.theme.custom.createTitle')}
              </div>
              <div className="flex items-center gap-1.5">
                {(['dark', 'light'] as const).map((scheme) => (
                  <button
                    key={scheme}
                    type="button"
                    aria-pressed={draft.scheme === scheme}
                    onClick={() =>
                      setDraft((prev) => ({
                        ...(scheme === 'light' ? DEFAULT_LIGHT_DRAFT : DEFAULT_DARK_DRAFT),
                        id: prev.id,
                        name: prev.name,
                        scheme,
                      }))
                    }
                    className={`px-2 py-1 text-[11px] rounded border transition-colors ${
                      draft.scheme === scheme
                        ? 'bg-accent-primary/20 border-accent-primary text-txt-primary font-medium'
                        : 'bg-surface-channel border-border-soft text-txt-secondary'
                    }`}
                  >
                    {scheme === 'dark'
                      ? t('settings:appearance.theme.mode.dark')
                      : t('settings:appearance.theme.mode.light')}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1">
              <label htmlFor="custom-theme-name" className="block text-xs text-txt-secondary">
                {t('settings:appearance.theme.custom.nameLabel')}
              </label>
              <input
                id="custom-theme-name"
                type="text"
                maxLength={40}
                value={draft.name}
                placeholder={t('settings:appearance.theme.custom.namePlaceholder')}
                onChange={(e) => setDraft((prev) => ({ ...prev, name: e.target.value }))}
                className="w-full input-standard text-xs"
              />
            </div>

            <div className="grid grid-cols-2 desktop:grid-cols-5 gap-2">
              {(
                [
                  ['bgBase', 'settings:appearance.theme.custom.colors.base'],
                  ['bgSurface', 'settings:appearance.theme.custom.colors.surface'],
                  ['bgChat', 'settings:appearance.theme.custom.colors.chat'],
                  ['accentPrimary', 'settings:appearance.theme.custom.colors.accent'],
                  ['textPrimary', 'settings:appearance.theme.custom.colors.text'],
                ] as const
              ).map(([field, labelKey]) => (
                <label
                  key={field}
                  className="flex flex-col gap-1 p-2 rounded-md border border-border-soft bg-surface-channel/60 text-[11px] text-txt-secondary cursor-pointer"
                >
                  <span className="truncate">{t(labelKey)}</span>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="color"
                      value={draft[field]}
                      onChange={(e) => setDraft((prev) => ({ ...prev, [field]: e.target.value }))}
                      className="w-6 h-6 rounded cursor-pointer bg-transparent"
                    />
                    <span className="text-[10px] text-txt-tertiary uppercase tabular-nums">
                      {draft[field]}
                    </span>
                  </div>
                </label>
              ))}
            </div>

            {/* Live mini preview */}
            <div
              className="rounded-lg p-2.5 border border-white/10 flex items-center gap-2"
              style={{ backgroundColor: draft.bgBase }}
            >
              <div
                className="w-16 h-10 rounded-md p-1.5 flex flex-col justify-between"
                style={{ backgroundColor: draft.bgSurface }}
              >
                <span className="h-1.5 w-8 rounded-full" style={{ backgroundColor: draft.accentPrimary }} />
                <span className="h-1.5 w-10 rounded-full opacity-40" style={{ backgroundColor: draft.textPrimary }} />
              </div>
              <div
                className="flex-1 h-10 rounded-md px-2.5 flex items-center justify-between"
                style={{ backgroundColor: draft.bgChat }}
              >
                <span className="text-xs font-medium truncate" style={{ color: draft.textPrimary }}>
                  {draft.name.trim() || t('settings:appearance.theme.custom.previewSample')}
                </span>
                <span
                  className="px-2 py-0.5 rounded text-[10px] font-medium"
                  style={{ backgroundColor: draft.accentPrimary, color: '#ffffff' }}
                >
                  {t('settings:appearance.theme.custom.previewButton')}
                </span>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditorOpen(false)}
                className="px-3 py-1.5 text-xs rounded-lg bg-white/[0.04] hover:bg-white/[0.08] text-txt-secondary transition-colors"
              >
                {t('settings:appearance.theme.custom.cancel')}
              </button>
              <button
                type="button"
                onClick={handleSaveCustom}
                className="px-3 py-1.5 text-xs font-medium rounded-lg bg-accent-primary hover:bg-accent-primary-hover text-white transition-colors"
              >
                {t('settings:appearance.theme.custom.save')}
              </button>
            </div>
          </div>
        )}

        {/* Dark theme picker */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <div className="text-xs font-medium text-txt-secondary">
              {t('settings:appearance.theme.darkPickerTitle')}
            </div>
            <button
              type="button"
              onClick={() => openCreateEditor('dark')}
              className="text-[11px] text-accent-primary hover:underline"
            >
              {t('settings:appearance.theme.custom.newDark')}
            </button>
          </div>
          <div className="grid grid-cols-2 desktop:grid-cols-3 gap-2">
            {darkBuiltins.map((option) =>
              renderThemeCard({
                id: option.id,
                label: t(`settings:appearance.theme.options.${option.id}`),
                previewBg: option.previewBg,
                previewAccent: option.previewAccent,
                selected: preferredDarkThemeId === option.id,
                activeNow: theme === option.id,
                onSelect: () => {
                  setPreferredDarkTheme(option.id);
                  if (themeMode === 'light') setThemeMode('dark');
                },
              }),
            )}
            {darkCustoms.map((custom) =>
              renderThemeCard({
                id: custom.id,
                label: custom.name,
                previewBg: custom.bgBase,
                previewAccent: custom.accentPrimary,
                selected: preferredDarkThemeId === custom.id,
                activeNow: theme === custom.id,
                onSelect: () => {
                  setPreferredDarkTheme(custom.id);
                  if (themeMode === 'light') setThemeMode('dark');
                },
                custom,
              }),
            )}
          </div>
        </div>

        {/* Light theme picker */}
        <div className="space-y-2 pt-2 border-t border-border-soft">
          <div className="flex items-center justify-between">
            <div className="text-xs font-medium text-txt-secondary">
              {t('settings:appearance.theme.lightPickerTitle')}
            </div>
            <button
              type="button"
              onClick={() => openCreateEditor('light')}
              className="text-[11px] text-accent-primary hover:underline"
            >
              {t('settings:appearance.theme.custom.newLight')}
            </button>
          </div>
          <div className="grid grid-cols-2 desktop:grid-cols-3 gap-2">
            {lightBuiltins.map((option) =>
              renderThemeCard({
                id: option.id,
                label: t(`settings:appearance.theme.options.${option.id}`),
                previewBg: option.previewBg,
                previewAccent: option.previewAccent,
                selected: preferredLightThemeId === option.id,
                activeNow: theme === option.id,
                onSelect: () => {
                  setPreferredLightTheme(option.id);
                  if (themeMode === 'dark') setThemeMode('light');
                },
              }),
            )}
            {lightCustoms.map((custom) =>
              renderThemeCard({
                id: custom.id,
                label: custom.name,
                previewBg: custom.bgBase,
                previewAccent: custom.accentPrimary,
                selected: preferredLightThemeId === custom.id,
                activeNow: theme === custom.id,
                onSelect: () => {
                  setPreferredLightTheme(custom.id);
                  if (themeMode === 'dark') setThemeMode('light');
                },
                custom,
              }),
            )}
          </div>
        </div>
      </div>

      {/* Custom Wallpaper / Photo Background */}
      <div className="bg-surface-channel rounded-[10px] p-4 space-y-4 border border-border-soft">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-txt-primary">
              {t('settings:appearance.wallpaper.title')}
            </h3>
            <p className="text-xs text-txt-tertiary mt-0.5">
              {t('settings:appearance.wallpaper.description')}
            </p>
          </div>
          {hasWallpaperSource && (
            <Toggle
              enabled={wallpaper.enabled}
              onChange={(enabled) => setWallpaper({ enabled })}
              ariaLabel={t('settings:appearance.wallpaper.title')}
            />
          )}
        </div>

        {effectiveLowPower && wallpaper.enabled && (
          <p className="text-xs text-txt-warning">
            {t('settings:appearance.wallpaper.lowPowerPaused')}
          </p>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            onChange={handleFileChange}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="px-3 py-1.5 text-xs font-medium rounded-lg bg-accent-primary/20 hover:bg-accent-primary/30 text-txt-primary border border-accent-primary/40 transition-colors"
          >
            {t('settings:appearance.wallpaper.uploadButton')}
          </button>
          {hasWallpaperSource && (
            <>
              <button
                type="button"
                onClick={resetWallpaperAdjustments}
                className="px-3 py-1.5 text-xs rounded-lg bg-white/[0.04] hover:bg-white/[0.08] text-txt-secondary transition-colors"
              >
                {t('settings:appearance.wallpaper.resetAdjustments')}
              </button>
              <button
                type="button"
                onClick={() => {
                  setUrlInput('');
                  setUrlError(false);
                  void clearWallpaper();
                }}
                className="px-3 py-1.5 text-xs rounded-lg bg-accent-rose/15 hover:bg-accent-rose/25 text-txt-danger transition-colors"
              >
                {t('settings:appearance.wallpaper.removeButton')}
              </button>
            </>
          )}
        </div>

        <div className="flex gap-2">
          <input
            type="url"
            value={urlInput}
            onChange={(e) => {
              setUrlInput(e.target.value);
              if (urlError) setUrlError(false);
            }}
            placeholder={t('settings:appearance.wallpaper.urlPlaceholder')}
            className="flex-1 input-standard text-xs"
          />
          <button
            type="button"
            onClick={handleApplyUrl}
            className="px-3 py-1.5 text-xs font-medium rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-txt-primary transition-colors shrink-0"
          >
            {t('settings:appearance.wallpaper.applyUrl')}
          </button>
        </div>
        {urlError && (
          <p className="text-xs text-txt-danger">{t('settings:appearance.wallpaper.invalidUrl')}</p>
        )}

        {hasWallpaperSource && (
          <div className="space-y-4 pt-2 border-t border-border-soft">
            {/* Visual preview with real blur, dimming & focal position */}
            {wallpaperPreviewUrl && (
              <div className="relative h-28 rounded-lg overflow-hidden border border-border-soft bg-surface-base">
                <div
                  className="absolute inset-0 bg-no-repeat"
                  style={{
                    backgroundImage: `url("${wallpaperPreviewUrl}")`,
                    backgroundSize:
                      wallpaper.fit === 'zoom' ? `${wallpaper.zoomPercent}% auto` : wallpaper.fit,
                    backgroundPosition: `${wallpaper.posX}% ${wallpaper.posY}%`,
                    filter: `blur(${wallpaper.blurPx}px)`,
                    transform: wallpaper.blurPx > 0 ? 'scale(1.06)' : undefined,
                  }}
                />
                <div
                  className="absolute inset-0"
                  style={{ backgroundColor: `rgba(0, 0, 0, ${wallpaper.dimPercent / 100})` }}
                />
                <div className="relative h-full flex">
                  <div
                    className="w-1/3 h-full border-r border-white/10 p-2 flex flex-col justify-end"
                    style={{
                      backgroundColor: `rgb(var(--bg-channel) / ${wallpaper.panelsOpacityPercent / 100})`,
                      WebkitBackdropFilter:
                        wallpaper.panelsBlurPx > 0 ? `blur(${wallpaper.panelsBlurPx}px)` : undefined,
                      backdropFilter:
                        wallpaper.panelsBlurPx > 0 ? `blur(${wallpaper.panelsBlurPx}px)` : undefined,
                    }}
                  >
                    <span className="text-[10px] text-txt-primary font-medium truncate">
                      {t('settings:appearance.wallpaper.previewPanels')}
                    </span>
                  </div>
                  <div
                    className="flex-1 h-full p-2 flex flex-col justify-end"
                    style={{
                      backgroundColor: `rgb(var(--bg-chat) / ${wallpaper.chatOpacityPercent / 100})`,
                      WebkitBackdropFilter:
                        wallpaper.chatBlurPx > 0 ? `blur(${wallpaper.chatBlurPx}px)` : undefined,
                      backdropFilter:
                        wallpaper.chatBlurPx > 0 ? `blur(${wallpaper.chatBlurPx}px)` : undefined,
                    }}
                  >
                    <span className="text-[10px] text-txt-primary font-medium truncate">
                      {t('settings:appearance.wallpaper.previewChat')}
                    </span>
                  </div>
                </div>
              </div>
            )}

            {/* Fit mode + Zoom */}
            <div className="space-y-2">
              <div className="text-xs font-medium text-txt-secondary">
                {t('settings:appearance.wallpaper.fitLabel')}
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {fitOptions.map((opt) => {
                  const active = wallpaper.fit === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setWallpaper({ fit: opt.id })}
                      className={`px-2.5 py-1.5 text-xs rounded-lg border transition-colors ${
                        active
                          ? 'bg-accent-primary/20 border-accent-primary text-txt-primary font-medium'
                          : 'bg-surface-base/60 border-border-soft text-txt-secondary hover:bg-interactive-hover'
                      }`}
                    >
                      {t(opt.labelKey)}
                    </button>
                  );
                })}
              </div>
              {wallpaper.fit === 'zoom' && (
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-txt-secondary">
                      {t('settings:appearance.wallpaper.zoomLabel')}
                    </span>
                    <span className="text-txt-secondary tabular-nums">
                      {formatters.formatPercent(wallpaper.zoomPercent)}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={50}
                    max={250}
                    step={5}
                    value={wallpaper.zoomPercent}
                    onChange={(e) => setWallpaper({ zoomPercent: Number(e.target.value) })}
                    className="w-full accent-accent-primary h-1"
                  />
                </div>
              )}
            </div>

            {/* Centering / Position presets + fine X/Y sliders */}
            <div className="space-y-2">
              <div className="text-xs font-medium text-txt-secondary">
                {t('settings:appearance.wallpaper.positionLabel')}
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {ANCHOR_PRESETS.map((preset) => {
                  const active = wallpaper.posX === preset.x && wallpaper.posY === preset.y;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setWallpaper({ posX: preset.x, posY: preset.y })}
                      className={`px-2 py-1 text-[11px] rounded-md border transition-colors truncate ${
                        active
                          ? 'bg-accent-primary/20 border-accent-primary text-txt-primary font-medium'
                          : 'bg-surface-base/60 border-border-soft text-txt-secondary hover:bg-interactive-hover'
                      }`}
                    >
                      {t(preset.labelKey)}
                    </button>
                  );
                })}
              </div>
              <div className="grid grid-cols-1 desktop:grid-cols-2 gap-3 pt-1">
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-txt-secondary">
                      {t('settings:appearance.wallpaper.posXLabel')}
                    </span>
                    <span className="text-txt-secondary tabular-nums">
                      {formatters.formatPercent(wallpaper.posX)}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={1}
                    value={wallpaper.posX}
                    onChange={(e) => setWallpaper({ posX: Number(e.target.value) })}
                    className="w-full accent-accent-primary h-1"
                  />
                </div>
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-txt-secondary">
                      {t('settings:appearance.wallpaper.posYLabel')}
                    </span>
                    <span className="text-txt-secondary tabular-nums">
                      {formatters.formatPercent(wallpaper.posY)}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={1}
                    value={wallpaper.posY}
                    onChange={(e) => setWallpaper({ posY: Number(e.target.value) })}
                    className="w-full accent-accent-primary h-1"
                  />
                </div>
              </div>
            </div>

            {/* Photo blur & dimming */}
            <div className="grid grid-cols-1 desktop:grid-cols-2 gap-3 pt-1 border-t border-border-soft">
              <div className="space-y-1">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-txt-secondary">
                    {t('settings:appearance.wallpaper.photoBlurLabel')}
                  </span>
                  <span className="text-txt-secondary tabular-nums">
                    {t('settings:appearance.wallpaper.pxValue', {
                      value: formatters.formatNumber(wallpaper.blurPx),
                    })}
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={40}
                  step={1}
                  value={wallpaper.blurPx}
                  onChange={(e) => setWallpaper({ blurPx: Number(e.target.value) })}
                  className="w-full accent-accent-primary h-1"
                />
              </div>
              <div className="space-y-1">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-txt-secondary">
                    {t('settings:appearance.wallpaper.photoDimLabel')}
                  </span>
                  <span className="text-txt-secondary tabular-nums">
                    {formatters.formatPercent(wallpaper.dimPercent)}
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={90}
                  step={1}
                  value={wallpaper.dimPercent}
                  onChange={(e) => setWallpaper({ dimPercent: Number(e.target.value) })}
                  className="w-full accent-accent-primary h-1"
                />
              </div>
            </div>

            {/* Secondary areas (sidebars / panels) opacity & blur */}
            <div className="grid grid-cols-1 desktop:grid-cols-2 gap-3 pt-1 border-t border-border-soft">
              <div className="space-y-1">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-txt-secondary">
                    {t('settings:appearance.wallpaper.panelsDimLabel')}
                  </span>
                  <span className="text-txt-secondary tabular-nums">
                    {formatters.formatPercent(wallpaper.panelsOpacityPercent)}
                  </span>
                </div>
                <input
                  type="range"
                  min={15}
                  max={100}
                  step={1}
                  value={wallpaper.panelsOpacityPercent}
                  onChange={(e) => setWallpaper({ panelsOpacityPercent: Number(e.target.value) })}
                  className="w-full accent-accent-primary h-1"
                />
              </div>
              <div className="space-y-1">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-txt-secondary">
                    {t('settings:appearance.wallpaper.panelsBlurLabel')}
                  </span>
                  <span className="text-txt-secondary tabular-nums">
                    {t('settings:appearance.wallpaper.pxValue', {
                      value: formatters.formatNumber(wallpaper.panelsBlurPx),
                    })}
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={32}
                  step={1}
                  value={wallpaper.panelsBlurPx}
                  onChange={(e) => setWallpaper({ panelsBlurPx: Number(e.target.value) })}
                  className="w-full accent-accent-primary h-1"
                />
              </div>
            </div>

            {/* Main chat area opacity & blur */}
            <div className="grid grid-cols-1 desktop:grid-cols-2 gap-3 pt-1 border-t border-border-soft">
              <div className="space-y-1">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-txt-secondary">
                    {t('settings:appearance.wallpaper.chatDimLabel')}
                  </span>
                  <span className="text-txt-secondary tabular-nums">
                    {formatters.formatPercent(wallpaper.chatOpacityPercent)}
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={1}
                  value={wallpaper.chatOpacityPercent}
                  onChange={(e) => setWallpaper({ chatOpacityPercent: Number(e.target.value) })}
                  className="w-full accent-accent-primary h-1"
                />
              </div>
              <div className="space-y-1">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-txt-secondary">
                    {t('settings:appearance.wallpaper.chatBlurLabel')}
                  </span>
                  <span className="text-txt-secondary tabular-nums">
                    {t('settings:appearance.wallpaper.pxValue', {
                      value: formatters.formatNumber(wallpaper.chatBlurPx),
                    })}
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={24}
                  step={1}
                  value={wallpaper.chatBlurPx}
                  onChange={(e) => setWallpaper({ chatBlurPx: Number(e.target.value) })}
                  className="w-full accent-accent-primary h-1"
                />
              </div>
            </div>
          </div>
        )}
      </div>

      <div className="bg-surface-channel rounded-[10px] p-4 border border-border-soft space-y-3">
        <div className="flex items-center justify-between gap-4">
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-txt-primary">
              {t('settings:appearance.lowPower.title')}
            </h3>
            <p className="text-xs text-txt-tertiary mt-0.5">
              {t('settings:appearance.lowPower.description')}
            </p>
          </div>
          <Toggle
            enabled={lowPowerMode}
            onChange={setLowPowerMode}
            ariaLabel={t('settings:appearance.lowPower.title')}
          />
        </div>

        <div className="flex items-center justify-between gap-4 pt-3 border-t border-border-soft">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h4 className="text-sm font-medium text-txt-primary">
                {t('settings:appearance.lowPower.autoInGameTitle')}
              </h4>
              {autoLowPowerInGame && inGameLowPowerActive && !lowPowerMode && (
                <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-accent-primary/15 text-accent-primary border border-accent-primary/30">
                  {t('settings:appearance.lowPower.autoInGameActive')}
                </span>
              )}
            </div>
            <p className="text-xs text-txt-tertiary mt-0.5">
              {t('settings:appearance.lowPower.autoInGameDescription')}
            </p>
          </div>
          <Toggle
            enabled={autoLowPowerInGame}
            onChange={setAutoLowPowerInGame}
            ariaLabel={t('settings:appearance.lowPower.autoInGameTitle')}
          />
        </div>
      </div>
    </>
  );
}
