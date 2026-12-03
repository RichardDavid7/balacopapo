import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { InstanceReport, InstanceReportUserSummary, ReportStatus, User } from '@backspace/shared';
import { api } from '../../../api/client';
import { useUIStore } from '../../../stores/uiStore';
import { useFormatters } from '../../../i18n/formatters';
import { layoutRect } from '../../../platform/interfaceScale';

interface ReportsPanelProps {
  onOpenCountChange?: (count: number) => void;
}

const FILTER_OPTIONS: ReadonlyArray<ReportStatus | 'all'> = ['open', 'resolved', 'dismissed', 'all'];

export function ReportsPanel({ onOpenCountChange }: ReportsPanelProps) {
  const { t } = useTranslation(['settings', 'common']);
  const f = useFormatters();
  const addToast = useUIStore((s) => s.addToast);
  const openUserProfile = useUIStore((s) => s.openUserProfile);

  const handleOpenUser = (summary: InstanceReportUserSummary | null, fallbackId: string, el: HTMLElement) => {
    const rect = layoutRect(el.getBoundingClientRect());
    const userId = summary?.id ?? fallbackId;
    const fallbackUser = {
      id: userId,
      username: summary?.username ?? fallbackId,
      displayName: summary?.displayName ?? summary?.username ?? fallbackId,
      avatar: summary?.avatar ?? null,
      avatarColor: (summary?.avatarColor ?? null) as User['avatarColor'],
      banner: null,
      accentColor: null,
      bio: null,
      customStatus: null,
      status: 'offline',
      createdAt: 0,
    } as User;
    void api.users.get(userId)
      .then((fullUser) => openUserProfile(fullUser, '', rect, 'right'))
      .catch(() => openUserProfile(fallbackUser, '', rect, 'right'));
  };

  const [filter, setFilter] = useState<ReportStatus | 'all'>('open');
  const [reports, setReports] = useState<InstanceReport[]>([]);
  const [loading, setLoading] = useState(true);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);

  const loadReports = useCallback(async () => {
    setLoading(true);
    try {
      const data = await api.admin.reports.list(filter);
      setReports(data.reports);
      onOpenCountChange?.(data.openCount);
    } catch {
      addToast(t('settings:instance.reports.loadFailed'), 'warning');
    } finally {
      setLoading(false);
    }
  }, [filter, onOpenCountChange, addToast, t]);

  useEffect(() => {
    void loadReports();
  }, [loadReports]);

  const handleUpdateStatus = async (report: InstanceReport, status: ReportStatus) => {
    setBusyId(report.id);
    try {
      const resolutionNote = notes[report.id] ?? report.resolutionNote ?? null;
      await api.admin.reports.update(report.id, { status, resolutionNote });
      addToast(t('settings:instance.reports.updated'), 'success');
      await loadReports();
    } catch {
      addToast(t('settings:instance.reports.updateFailed'), 'warning');
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (id: string) => {
    setBusyId(id);
    try {
      await api.admin.reports.delete(id);
      addToast(t('settings:instance.reports.deleted'), 'success');
      await loadReports();
    } catch {
      addToast(t('settings:instance.reports.updateFailed'), 'warning');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col desktop:flex-row desktop:items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-semibold text-txt-primary">{t('settings:instance.reports.title')}</h3>
          <p className="text-xs text-txt-tertiary mt-0.5">{t('settings:instance.reports.description')}</p>
        </div>
        <div className="flex items-center gap-1.5 flex-wrap">
          {FILTER_OPTIONS.map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setFilter(st)}
              className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${
                filter === st
                  ? 'bg-accent-primary text-white'
                  : 'bg-white/[0.04] text-txt-secondary hover:bg-white/[0.08]'
              }`}
            >
              {t(`settings:instance.reports.filters.${st}`)}
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <div className="text-xs text-txt-tertiary py-6 text-center">{t('common:states.loading')}</div>
      ) : reports.length === 0 ? (
        <div className="rounded-xl bg-white/[0.02] border border-white/[0.06] p-6 text-center text-xs text-txt-tertiary">
          {t('settings:instance.reports.empty')}
        </div>
      ) : (
        <div className="space-y-3">
          {reports.map((report) => {
            const noteVal = notes[report.id] ?? report.resolutionNote ?? '';
            const isBusy = busyId === report.id;
            return (
              <div
                key={report.id}
                className="rounded-xl bg-white/[0.03] border border-white/[0.06] p-4 space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase tracking-wide ${
                        report.status === 'open'
                          ? 'bg-accent-rose/20 text-accent-rose'
                          : report.status === 'resolved'
                            ? 'bg-accent-mint/20 text-accent-mint'
                            : 'bg-white/[0.08] text-txt-tertiary'
                      }`}
                    >
                      {t(`settings:instance.reports.filters.${report.status}`)}
                    </span>
                    <span className="text-xs font-semibold text-txt-primary">
                      {t(`common:reports.reasons.${report.reason}`, { defaultValue: report.reason })}
                    </span>
                    <span className="text-[11px] text-txt-tertiary">
                      {report.targetType === 'message'
                        ? t('settings:instance.reports.typeMessage')
                        : t('settings:instance.reports.typeUser')}
                    </span>
                  </div>
                  <span className="text-[11px] text-txt-tertiary">
                    {f.formatDateTime(report.createdAt)}
                  </span>
                </div>

                <div className="grid grid-cols-1 desktop:grid-cols-2 gap-2 text-xs">
                  <div className="text-txt-secondary">
                    <span className="text-txt-tertiary">{t('settings:instance.reports.reporterLabel')}: </span>
                    <button
                      type="button"
                      onClick={(e) => handleOpenUser(report.reporter ?? null, report.reporterId, e.currentTarget)}
                      className="font-medium text-txt-link hover:underline cursor-pointer"
                    >
                      {report.reporter ? (report.reporter.displayName ?? report.reporter.username) : report.reporterId}
                    </button>
                  </div>
                  {(report.targetUser || report.targetUserId) && (
                    <div className="text-txt-secondary">
                      <span className="text-txt-tertiary">{t('settings:instance.reports.targetLabel')}: </span>
                      <button
                        type="button"
                        onClick={(e) => handleOpenUser(report.targetUser ?? null, report.targetUserId ?? '', e.currentTarget)}
                        className="font-medium text-txt-link hover:underline cursor-pointer"
                      >
                        {report.targetUser ? (report.targetUser.displayName ?? report.targetUser.username) : report.targetUserId}
                      </button>
                    </div>
                  )}
                </div>

                {report.messageSnapshot && (
                  <div className="rounded-lg bg-surface-base/70 border border-white/[0.06] px-3 py-2 text-xs text-txt-primary whitespace-pre-wrap break-words">
                    {report.messageSnapshot}
                  </div>
                )}

                {report.details && (
                  <div className="text-xs text-txt-secondary">
                    <span className="text-txt-tertiary">{t('settings:instance.reports.detailsLabel')}: </span>
                    {report.details}
                  </div>
                )}

                <div className="space-y-2 pt-1 border-t border-white/[0.06]">
                  <input
                    type="text"
                    value={noteVal}
                    onChange={(e) => setNotes((prev) => ({ ...prev, [report.id]: e.target.value }))}
                    placeholder={t('settings:instance.reports.notePlaceholder')}
                    className="input-standard w-full text-xs"
                  />
                  <div className="flex flex-wrap items-center gap-2">
                    {report.status !== 'resolved' && (
                      <button
                        type="button"
                        disabled={isBusy}
                        title={t('settings:instance.reports.resolveHint')}
                        onClick={() => { void handleUpdateStatus(report, 'resolved'); }}
                        className="px-3 py-1 rounded-md bg-accent-mint/20 hover:bg-accent-mint/30 text-accent-mint text-xs font-semibold transition-colors disabled:opacity-40"
                      >
                        {t('settings:instance.reports.resolve')}
                      </button>
                    )}
                    {report.status !== 'dismissed' && (
                      <button
                        type="button"
                        disabled={isBusy}
                        title={t('settings:instance.reports.dismissHint')}
                        onClick={() => { void handleUpdateStatus(report, 'dismissed'); }}
                        className="px-3 py-1 rounded-md bg-white/[0.06] hover:bg-white/[0.10] text-txt-secondary text-xs font-medium transition-colors disabled:opacity-40"
                      >
                        {t('settings:instance.reports.dismiss')}
                      </button>
                    )}
                    {report.status !== 'open' && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => { void handleUpdateStatus(report, 'open'); }}
                        className="px-3 py-1 rounded-md bg-white/[0.06] hover:bg-white/[0.10] text-txt-secondary text-xs font-medium transition-colors disabled:opacity-40"
                      >
                        {t('settings:instance.reports.reopen')}
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => { void handleDelete(report.id); }}
                      className="ml-auto px-2.5 py-1 rounded-md text-txt-danger hover:bg-accent-rose/10 text-xs font-medium transition-colors disabled:opacity-40"
                    >
                      {t('common:actions.delete')}
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
