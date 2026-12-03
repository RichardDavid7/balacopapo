import { useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { create } from 'zustand';
import type { ReportReason, ReportTargetType } from '@backspace/shared';
import { api } from '../../api/client';
import { useUIStore } from '../../stores/uiStore';

export interface ReportModalTarget {
  targetType: ReportTargetType;
  targetUserId?: string;
  targetUserLabel?: string;
  targetMessageId?: string;
  channelId?: string;
  spaceId?: string;
  messageSnapshot?: string;
}

interface ReportModalStore {
  target: ReportModalTarget | null;
  open: (target: ReportModalTarget) => void;
  close: () => void;
}

export const useReportModalStore = create<ReportModalStore>((set) => ({
  target: null,
  open: (target) => set({ target }),
  close: () => set({ target: null }),
}));

export function openReportModal(target: ReportModalTarget): void {
  useReportModalStore.getState().open(target);
}

export function GlobalReportModal() {
  const target = useReportModalStore((s) => s.target);
  const close = useReportModalStore((s) => s.close);
  return <ReportModal target={target} onClose={close} />;
}

interface ReportModalProps {
  target: ReportModalTarget | null;
  onClose: () => void;
}

const REASONS: readonly ReportReason[] = [
  'spam',
  'harassment',
  'hate_speech',
  'nsfw',
  'impersonation',
  'foi_paia',
  'trava_zap',
  'other',
];

export function ReportModal({ target, onClose }: ReportModalProps) {
  const { t } = useTranslation(['common']);
  const addToast = useUIStore((s) => s.addToast);
  const [reason, setReason] = useState<ReportReason>('spam');
  const [details, setDetails] = useState('');
  const [submitting, setSubmitting] = useState(false);

  if (!target) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      await api.reports.create({
        targetType: target.targetType,
        targetUserId: target.targetUserId,
        targetMessageId: target.targetMessageId,
        channelId: target.channelId,
        spaceId: target.spaceId,
        reason,
        details: details.trim() || undefined,
        messageSnapshot: target.messageSnapshot,
      });
      addToast(t('common:reports.submitted'), 'success');
      setDetails('');
      setReason('spam');
      onClose();
    } catch {
      addToast(t('common:reports.submitFailed'), 'warning');
    } finally {
      setSubmitting(false);
    }
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[270] flex items-center justify-center p-4 bg-black/65 backdrop-blur-sm animate-fade-in"
      onClick={onClose}
    >
      <form
        onSubmit={(e) => { void handleSubmit(e); }}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md glass-modal rounded-xl border border-border-soft p-5 space-y-4 shadow-2xl"
      >
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-txt-primary">
            {target.targetType === 'message'
              ? t('common:reports.titleMessage')
              : t('common:reports.titleUser', { name: target.targetUserLabel ?? '' })}
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('common:actions.close')}
            className="p-1 rounded-md text-txt-tertiary hover:text-txt-primary hover:bg-interactive-hover transition-colors"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        <p className="text-xs text-txt-tertiary">{t('common:reports.description')}</p>

        {target.messageSnapshot && (
          <div className="rounded-lg bg-white/[0.03] border border-white/[0.06] px-3 py-2 text-xs text-txt-secondary line-clamp-3 break-words">
            {target.messageSnapshot}
          </div>
        )}

        <div className="space-y-1.5">
          <label htmlFor="report-reason" className="block text-[11px] font-semibold uppercase tracking-wider text-txt-tertiary">
            {t('common:reports.reasonLabel')}
          </label>
          <select
            id="report-reason"
            value={reason}
            onChange={(e) => setReason(e.target.value as ReportReason)}
            className="input-standard w-full appearance-none text-xs"
          >
            {REASONS.map((r) => (
              <option key={r} value={r}>
                {t(`common:reports.reasons.${r}`)}
              </option>
            ))}
          </select>
        </div>

        <div className="space-y-1.5">
          <label htmlFor="report-details" className="block text-[11px] font-semibold uppercase tracking-wider text-txt-tertiary">
            {t('common:reports.detailsLabel')}
          </label>
          <textarea
            id="report-details"
            rows={3}
            maxLength={1000}
            value={details}
            onChange={(e) => setDetails(e.target.value)}
            placeholder={t('common:reports.detailsPlaceholder')}
            className="input-standard w-full text-xs resize-none"
          />
        </div>

        <div className="flex items-center justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 rounded-md bg-white/[0.06] hover:bg-white/[0.10] text-txt-secondary text-xs font-medium transition-colors"
          >
            {t('common:actions.cancel')}
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="px-4 py-1.5 rounded-md bg-accent-rose hover:bg-accent-rose/85 text-white text-xs font-semibold transition-colors disabled:opacity-40"
          >
            {submitting ? t('common:states.loading') : t('common:reports.submit')}
          </button>
        </div>
      </form>
    </div>,
    document.body,
  );
}
