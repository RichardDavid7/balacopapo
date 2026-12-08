import { useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { getApiForOrigin, getChannelOrigin } from '../../stores/spaceStore';
import { useChatStore } from '../../stores/chatStore';
import { useUIStore } from '../../stores/uiStore';
import { Toggle } from '../ui/Toggle';

interface CreatePollModalProps {
  open: boolean;
  channelId: string;
  onClose: () => void;
}

const DURATION_OPTIONS = [
  { value: 0, key: 'none', fallback: 'No limit' },
  { value: 1, key: '1h', fallback: '1 hour' },
  { value: 6, key: '6h', fallback: '6 hours' },
  { value: 24, key: '24h', fallback: '24 hours' },
  { value: 72, key: '3d', fallback: '3 days' },
  { value: 168, key: '7d', fallback: '7 days' },
  { value: 360, key: '15d', fallback: '15 days' },
  { value: 720, key: '30d', fallback: '1 month' },
] as const;

export function CreatePollModal({ open, channelId, onClose }: CreatePollModalProps) {
  const { t } = useTranslation(['chat', 'common']);
  const sendMessage = useChatStore((s) => s.sendMessage);
  const addToast = useUIStore((s) => s.addToast);

  const [question, setQuestion] = useState('');
  const [options, setOptions] = useState<string[]>(['', '']);
  const [isAnonymous, setIsAnonymous] = useState(false);
  const [hideResultsUntilClosed, setHideResultsUntilClosed] = useState(false);
  const [maxSelectionsInput, setMaxSelectionsInput] = useState('1');
  const [durationHours, setDurationHours] = useState<number>(24);
  const [submitting, setSubmitting] = useState(false);

  if (!open) return null;

  const nonEmptyOptions = options.map((o) => o.trim()).filter(Boolean);
  const optionCeiling = Math.max(2, nonEmptyOptions.length || options.length);
  const parsedMax = Number.parseInt(maxSelectionsInput, 10);
  const effectiveMax = Number.isNaN(parsedMax) || parsedMax <= 0
    ? 0
    : Math.min(optionCeiling, parsedMax);
  const canSubmit = question.trim().length > 0 && nonEmptyOptions.length >= 2 && !submitting;

  const handleOptionChange = (idx: number, val: string) => {
    setOptions((prev) => prev.map((item, i) => (i === idx ? val : item)));
  };

  const handleAddOption = () => {
    if (options.length >= 10) return;
    setOptions((prev) => [...prev, '']);
  };

  const handleRemoveOption = (idx: number) => {
    if (options.length <= 2) return;
    setOptions((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleResetAndClose = () => {
    setQuestion('');
    setOptions(['', '']);
    setIsAnonymous(false);
    setHideResultsUntilClosed(false);
    setMaxSelectionsInput('1');
    setDurationHours(24);
    onClose();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;
    setSubmitting(true);
    try {
      const origin = getChannelOrigin(channelId);
      const client = getApiForOrigin(origin);
      const created = await client.polls.create({
        channelId,
        question: question.trim(),
        options: nonEmptyOptions,
        isAnonymous,
        hideResultsUntilClosed,
        maxSelections: effectiveMax,
        durationHours: durationHours > 0 ? durationHours : null,
      });
      await sendMessage(channelId, `[poll:${created.id}]`);
      handleResetAndClose();
    } catch {
      addToast(t('chat:polls.createFailed'), 'warning');
    } finally {
      setSubmitting(false);
    }
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[260] flex items-center justify-center p-4 bg-black/65 backdrop-blur-sm animate-fade-in"
      onClick={handleResetAndClose}
    >
      <form
        onSubmit={(e) => { void handleSubmit(e); }}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md glass-modal rounded-xl border border-border-soft p-5 space-y-4 shadow-2xl max-h-[calc(90*var(--app-vh))] overflow-y-auto scrollbar-thin"
      >
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-txt-primary">{t('chat:polls.createTitle')}</h3>
          <button
            type="button"
            onClick={handleResetAndClose}
            aria-label={t('common:actions.close')}
            className="p-1 rounded-md text-txt-tertiary hover:text-txt-primary hover:bg-interactive-hover transition-colors"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        <div className="space-y-1.5">
          <label htmlFor="poll-question-input" className="block text-[11px] font-semibold uppercase tracking-wider text-txt-tertiary">
            {t('chat:polls.questionLabel')}
          </label>
          <input
            id="poll-question-input"
            type="text"
            maxLength={300}
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder={t('chat:polls.questionPlaceholder')}
            className="input-standard w-full text-sm"
            autoFocus
          />
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-txt-tertiary">
              {t('chat:polls.optionsLabel')}
            </span>
            {options.length < 10 && (
              <button
                type="button"
                onClick={handleAddOption}
                className="text-xs font-medium text-accent-primary hover:underline"
              >
                {t('chat:polls.addOption')}
              </button>
            )}
          </div>
          <div className="space-y-1.5">
            {options.map((opt, idx) => (
              <div key={idx} className="flex items-center gap-1.5">
                <input
                  type="text"
                  maxLength={120}
                  value={opt}
                  onChange={(e) => handleOptionChange(idx, e.target.value)}
                  placeholder={t('chat:polls.optionPlaceholder', { index: idx + 1 })}
                  className="input-standard flex-1 text-xs"
                />
                {options.length > 2 && (
                  <button
                    type="button"
                    onClick={() => handleRemoveOption(idx)}
                    aria-label={t('chat:polls.removeOption')}
                    className="p-1.5 rounded-md text-txt-tertiary hover:text-txt-danger hover:bg-accent-rose/10 transition-colors"
                  >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                    </svg>
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 desktop:grid-cols-2 gap-3 pt-1">
          <div className="space-y-1">
            <label htmlFor="poll-max-selections" className="block text-[11px] font-medium text-txt-secondary">
              {t('chat:polls.maxSelectionsLabel')}
            </label>
            <input
              id="poll-max-selections"
              type="number"
              min={0}
              max={optionCeiling}
              value={maxSelectionsInput}
              onChange={(e) => {
                const raw = e.target.value;
                if (raw === '') {
                  setMaxSelectionsInput('');
                  return;
                }
                const num = Number.parseInt(raw, 10);
                if (Number.isNaN(num)) return;
                const clamped = Math.max(0, Math.min(optionCeiling, num));
                setMaxSelectionsInput(String(clamped));
              }}
              onBlur={() => {
                if (maxSelectionsInput === '') setMaxSelectionsInput('0');
              }}
              className="input-standard w-full text-xs tabular-nums"
            />
            <div className="text-[10px] text-txt-tertiary">
              {t('chat:polls.maxSelectionsHint', { max: optionCeiling })}
            </div>
          </div>

          <div className="space-y-1">
            <label htmlFor="poll-duration" className="block text-[11px] font-medium text-txt-secondary">
              {t('chat:polls.durationLabel')}
            </label>
            <select
              id="poll-duration"
              value={durationHours}
              onChange={(e) => setDurationHours(Number(e.target.value))}
              className="input-standard w-full appearance-none text-xs"
            >
              {DURATION_OPTIONS.map((d) => (
                <option key={d.value} value={d.value}>
                  {t(`chat:polls.durations.${d.key}`, d.fallback)}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex items-center justify-between gap-3 rounded-lg bg-white/[0.03] border border-white/[0.06] px-3 py-2.5">
          <div className="min-w-0">
            <div className="text-xs font-medium text-txt-primary">{t('chat:polls.anonymousLabel')}</div>
            <div className="text-[11px] text-txt-tertiary">{t('chat:polls.anonymousHint')}</div>
          </div>
          <Toggle
            enabled={isAnonymous}
            onChange={setIsAnonymous}
            ariaLabel={t('chat:polls.anonymousLabel')}
          />
        </div>

        <div className="flex items-center justify-between gap-3 rounded-lg bg-white/[0.03] border border-white/[0.06] px-3 py-2.5">
          <div className="min-w-0">
            <div className="text-xs font-medium text-txt-primary">
              {t('chat:polls.hideResultsLabel', 'Show votes only after poll ends')}
            </div>
            <div className="text-[11px] text-txt-tertiary">
              {t('chat:polls.hideResultsHint', 'Hides counts and percentages until voting closes')}
            </div>
          </div>
          <Toggle
            enabled={hideResultsUntilClosed}
            onChange={setHideResultsUntilClosed}
            ariaLabel={t('chat:polls.hideResultsLabel', 'Show votes only after poll ends')}
          />
        </div>

        <div className="flex items-center justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={handleResetAndClose}
            className="px-3 py-1.5 rounded-md bg-white/[0.06] hover:bg-white/[0.10] text-txt-secondary text-xs font-medium transition-colors"
          >
            {t('common:actions.cancel')}
          </button>
          <button
            type="submit"
            disabled={!canSubmit}
            className="px-4 py-1.5 rounded-md bg-accent-primary hover:bg-accent-primary-hover text-white text-xs font-semibold transition-colors disabled:opacity-40"
          >
            {submitting ? t('common:states.loading') : t('chat:polls.submit')}
          </button>
        </div>
      </form>
    </div>,
    document.body,
  );
}
