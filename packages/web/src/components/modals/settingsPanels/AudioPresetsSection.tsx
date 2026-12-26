import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  BUILTIN_AUDIO_PRESETS,
  useAudioPresetStore,
  type AudioPreset,
} from '../../../stores/audioPresetStore';
import { SectionShell } from './_shared/SettingsPickerPrimitives';

export function AudioPresetsSection() {
  const { t } = useTranslation(['settings', 'common']);
  const customPresets = useAudioPresetStore((s) => s.customPresets);
  const activePresetId = useAudioPresetStore((s) => s.activePresetId);
  const hideBuiltInPresets = useAudioPresetStore((s) => s.hideBuiltInPresets);
  const setHideBuiltInPresets = useAudioPresetStore((s) => s.setHideBuiltInPresets);
  const applyPreset = useAudioPresetStore((s) => s.applyPreset);
  const saveCurrentAsPreset = useAudioPresetStore((s) => s.saveCurrentAsPreset);
  const overwriteCustomPreset = useAudioPresetStore((s) => s.overwriteCustomPreset);
  const deleteCustomPreset = useAudioPresetStore((s) => s.deleteCustomPreset);

  const [creating, setCreating] = useState(false);
  const [presetName, setPresetName] = useState('');
  const [overwrittenId, setOverwrittenId] = useState<string | null>(null);

  const handleOverwrite = (id: string) => {
    if (overwriteCustomPreset(id)) {
      setOverwrittenId(id);
      window.setTimeout(() => {
        setOverwrittenId((cur) => (cur === id ? null : cur));
      }, 1800);
    }
  };

  const handleSave = () => {
    const created = saveCurrentAsPreset(presetName);
    if (created) {
      setPresetName('');
      setCreating(false);
    }
  };

  const renderPresetSummary = (preset: AudioPreset) => {
    const parts: string[] = [];
    if (preset.inputDeviceLabel) parts.push(preset.inputDeviceLabel);
    if (preset.outputDeviceLabel) parts.push(preset.outputDeviceLabel);
    parts.push(`${t('settings:voice.presets.inShort')} ${preset.inputVolume}%`);
    parts.push(`${t('settings:voice.presets.outShort')} ${preset.outputVolume}%`);
    if (preset.rnnoiseEnabled) parts.push(t('settings:voice.presets.rnnoiseTag'));
    return parts.join(' · ');
  };

  return (
    <SectionShell title={t('settings:voice.presets.sectionTitle')}>
      <div className="space-y-3">
        <div className="flex items-start justify-between gap-3">
          <p className="text-xs text-txt-tertiary leading-relaxed">
            {t('settings:voice.presets.description')}
          </p>
          <div className="flex items-center gap-1.5 flex-shrink-0">
            <button
              type="button"
              onClick={() => setHideBuiltInPresets(!hideBuiltInPresets)}
              className="px-2.5 py-1.5 rounded-md bg-surface-base hover:bg-interactive-hover text-txt-secondary hover:text-txt-primary text-xs font-medium transition-colors"
            >
              {hideBuiltInPresets
                ? t('settings:voice.presets.showBuiltIn')
                : t('settings:voice.presets.hideBuiltIn')}
            </button>
            {!creating && (
              <button
                type="button"
                onClick={() => setCreating(true)}
                className="px-2.5 py-1.5 rounded-md bg-accent-primary/15 hover:bg-accent-primary/25 text-accent-primary text-xs font-medium transition-colors"
              >
                {t('settings:voice.presets.saveCurrent')}
              </button>
            )}
          </div>
        </div>

        {creating && (
          <div className="flex items-center gap-2 p-2 rounded-md bg-surface-base border border-border-soft">
            <input
              type="text"
              value={presetName}
              onChange={(e) => setPresetName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleSave();
                if (e.key === 'Escape') {
                  setCreating(false);
                  setPresetName('');
                }
              }}
              placeholder={t('settings:voice.presets.namePlaceholder')}
              maxLength={32}
              autoFocus
              className="flex-1 min-w-0 bg-transparent text-xs text-txt-primary placeholder:text-txt-tertiary focus:outline-none px-1.5 py-1"
            />
            <button
              type="button"
              onClick={handleSave}
              disabled={!presetName.trim()}
              className="px-2.5 py-1 rounded bg-accent-primary hover:bg-accent-primary-hover text-white text-xs font-medium disabled:opacity-40 transition-colors"
            >
              {t('common:actions.save')}
            </button>
            <button
              type="button"
              onClick={() => {
                setCreating(false);
                setPresetName('');
              }}
              className="px-2 py-1 rounded bg-interactive-muted hover:bg-interactive-hover text-txt-secondary text-xs transition-colors"
            >
              {t('common:actions.cancel')}
            </button>
          </div>
        )}

        {!hideBuiltInPresets && (
          <div className="grid grid-cols-1 desktop:grid-cols-2 gap-2">
            {BUILTIN_AUDIO_PRESETS.map((preset) => {
              const active = activePresetId === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => applyPreset(preset)}
                  aria-pressed={active}
                  className={`text-left p-2.5 rounded-lg border transition-colors ${
                    active
                      ? 'bg-accent-primary/15 border-accent-primary/60 text-txt-primary'
                      : 'bg-surface-base/70 border-white/[0.05] hover:bg-interactive-hover text-txt-primary'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[13px] font-medium truncate">
                      {preset.builtInKey
                        ? t(`settings:voice.presets.builtin.${preset.builtInKey}.name`)
                        : preset.name}
                    </span>
                    {active && (
                      <span className="text-[10px] font-semibold uppercase tracking-wide px-1.5 py-0.5 rounded bg-accent-primary text-white">
                        {t('settings:voice.presets.active')}
                      </span>
                    )}
                  </div>
                  {preset.builtInKey && (
                    <div className="text-[11px] text-txt-tertiary mt-0.5 line-clamp-2">
                      {t(`settings:voice.presets.builtin.${preset.builtInKey}.description`)}
                    </div>
                  )}
                </button>
              );
            })}
          </div>
        )}

        {customPresets.length > 0 && (
          <div className="pt-2 border-t border-white/[0.05] space-y-1.5">
            <div className="text-[11px] font-semibold text-txt-tertiary uppercase tracking-wider">
              {t('settings:voice.presets.customTitle')}
            </div>
            <div className="space-y-1.5">
              {customPresets.map((preset) => {
                const active = activePresetId === preset.id;
                return (
                  <div
                    key={preset.id}
                    className={`flex items-center justify-between gap-2 p-2 rounded-lg border transition-colors ${
                      active
                        ? 'bg-accent-primary/15 border-accent-primary/60'
                        : 'bg-surface-base/70 border-white/[0.05]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => applyPreset(preset)}
                      className="flex-1 min-w-0 text-left"
                    >
                      <div className="flex items-center gap-2">
                        <span className="text-[13px] font-medium text-txt-primary truncate">
                          {preset.name}
                        </span>
                        {active && (
                          <span className="text-[10px] font-semibold uppercase px-1.5 py-0.5 rounded bg-accent-primary text-white">
                            {t('settings:voice.presets.active')}
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-txt-tertiary truncate mt-0.5">
                        {renderPresetSummary(preset)}
                      </div>
                    </button>
                    <div className="flex items-center gap-1 flex-shrink-0">
                      <button
                        type="button"
                        onClick={() => handleOverwrite(preset.id)}
                        title={t('settings:voice.presets.overwrite')}
                        aria-label={t('settings:voice.presets.overwrite')}
                        className={`px-2 py-1 rounded text-[11px] font-medium transition-colors ${
                          overwrittenId === preset.id
                            ? 'bg-status-online/20 text-status-online'
                            : 'bg-surface-channel hover:bg-interactive-hover text-txt-secondary hover:text-txt-primary border border-white/[0.06]'
                        }`}
                      >
                        {overwrittenId === preset.id
                          ? t('settings:voice.presets.overwritten')
                          : t('settings:voice.presets.overwrite')}
                      </button>
                      <button
                        type="button"
                        onClick={() => deleteCustomPreset(preset.id)}
                        title={t('settings:voice.presets.delete')}
                        aria-label={t('settings:voice.presets.delete')}
                        className="p-1.5 rounded text-txt-tertiary hover:text-accent-rose hover:bg-accent-rose/10 transition-colors"
                      >
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                          <path d="M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z" />
                        </svg>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </SectionShell>
  );
}
