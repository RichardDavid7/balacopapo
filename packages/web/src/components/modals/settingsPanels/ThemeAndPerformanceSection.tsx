import { useTranslation } from 'react-i18next';
import { APP_THEMES, useThemeStore } from '../../../stores/themeStore';

export function ThemeAndPerformanceSection() {
  const { t } = useTranslation(['settings']);
  const theme = useThemeStore((s) => s.theme);
  const setTheme = useThemeStore((s) => s.setTheme);
  const lowPowerMode = useThemeStore((s) => s.lowPowerMode);
  const setLowPowerMode = useThemeStore((s) => s.setLowPowerMode);

  return (
    <>
      <div className="bg-surface-channel rounded-[10px] p-4 space-y-3 border border-border-soft">
        <div>
          <h3 className="text-sm font-semibold text-txt-primary">
            {t('settings:appearance.theme.title')}
          </h3>
          <p className="text-xs text-txt-tertiary mt-0.5">
            {t('settings:appearance.theme.description')}
          </p>
        </div>

        <div className="grid grid-cols-2 desktop:grid-cols-3 gap-2">
          {APP_THEMES.map((option) => {
            const active = theme === option.id;
            return (
              <button
                key={option.id}
                type="button"
                onClick={() => setTheme(option.id)}
                aria-pressed={active}
                className={`flex items-center gap-2.5 p-2.5 rounded-lg border text-left transition-colors ${
                  active
                    ? 'border-accent-primary bg-accent-primary/10'
                    : 'border-border-soft bg-surface-base/60 hover:bg-interactive-hover'
                }`}
              >
                <span
                  className="w-7 h-7 rounded-md shrink-0 border border-white/15 flex items-end justify-end p-1"
                  style={{ backgroundColor: option.previewBg }}
                  aria-hidden="true"
                >
                  <span
                    className="w-3 h-3 rounded-full"
                    style={{ backgroundColor: option.previewAccent }}
                  />
                </span>
                <span className="text-xs font-medium text-txt-primary truncate">
                  {t(`settings:appearance.theme.options.${option.id}`)}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="bg-surface-channel rounded-[10px] p-4 border border-border-soft flex items-center justify-between gap-4">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold text-txt-primary">
            {t('settings:appearance.lowPower.title')}
          </h3>
          <p className="text-xs text-txt-tertiary mt-0.5">
            {t('settings:appearance.lowPower.description')}
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={lowPowerMode}
          aria-label={t('settings:appearance.lowPower.title')}
          onClick={() => setLowPowerMode(!lowPowerMode)}
          className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full transition-colors ${
            lowPowerMode ? 'bg-accent-primary' : 'bg-surface-elevated border border-border-soft'
          }`}
        >
          <span
            className={`pointer-events-none inline-block h-5 w-5 rounded-full bg-white shadow transform transition-transform mt-0.5 ${
              lowPowerMode ? 'translate-x-5' : 'translate-x-0.5'
            }`}
          />
        </button>
      </div>
    </>
  );
}
