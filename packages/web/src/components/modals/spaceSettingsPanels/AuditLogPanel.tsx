import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { AuditLogCategory, SpaceAuditLogEntry } from '@backspace/shared';
import { getApiForOrigin } from '../../../utils/crossStoreResolvers';
import { useSpaceStore } from '../../../stores/spaceStore';
import { useUIStore } from '../../../stores/uiStore';
import { useFormatters } from '../../../i18n/formatters';
import { Avatar } from '../../ui/Avatar';

interface AuditLogPanelProps {
  spaceId: string;
  origin: string;
}

const CATEGORIES: ReadonlyArray<AuditLogCategory | 'all'> = [
  'all',
  'message',
  'channel',
  'voice',
  'space',
  'member',
  'profile',
];

function resolveUploadPreviewUrl(raw: unknown, origin: string): string | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  if (raw.startsWith('http://') || raw.startsWith('https://') || raw.startsWith('data:')) {
    return raw;
  }
  const pathPart = raw.startsWith('/api/uploads/') ? raw : `/api/uploads/${raw}`;
  return origin ? `${origin}${pathPart}` : pathPart;
}

function categoryBadgeClass(category: AuditLogCategory): string {
  switch (category) {
    case 'message':
      return 'bg-accent-rose/15 text-accent-rose';
    case 'channel':
      return 'bg-accent-primary/15 text-accent-primary';
    case 'voice':
      return 'bg-accent-mint/15 text-accent-mint';
    case 'member':
      return 'bg-accent-amber/15 text-accent-amber';
    case 'profile':
      return 'bg-sky-500/15 text-sky-400';
    default:
      return 'bg-white/[0.08] text-txt-secondary';
  }
}

export function AuditLogPanel({ spaceId, origin }: AuditLogPanelProps) {
  const { t } = useTranslation(['spaces', 'common']);
  const f = useFormatters();
  const addToast = useUIStore((s) => s.addToast);
  const members = useSpaceStore((s) => s.members);

  const [category, setCategory] = useState<AuditLogCategory | 'all'>('all');
  const [actorId, setActorId] = useState('');
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [logs, setLogs] = useState<SpaceAuditLogEntry[]>([]);
  const [retentionDays, setRetentionDays] = useState(15);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search.trim()), 250);
    return () => clearTimeout(timer);
  }, [search]);

  const fetchLogs = useCallback(async (before?: number) => {
    const isMore = before !== undefined;
    if (isMore) setLoadingMore(true);
    else setLoading(true);
    try {
      const client = getApiForOrigin(origin);
      const data = await client.auditLogs.list(spaceId, {
        category,
        actorId: actorId || undefined,
        search: debouncedSearch || undefined,
        limit: 40,
        before,
      });
      setRetentionDays(data.retentionDays);
      setHasMore(data.hasMore);
      setLogs((prev) => (isMore ? [...prev, ...data.logs] : data.logs));
    } catch {
      addToast(t('spaces:settings.auditLog.loadFailed'), 'warning');
    } finally {
      setLoading(false);
      setLoadingMore(false);
    }
  }, [origin, spaceId, category, actorId, debouncedSearch, addToast, t]);

  useEffect(() => {
    void fetchLogs();
  }, [fetchLogs]);

  const handleLoadMore = () => {
    const last = logs[logs.length - 1];
    if (!last || loadingMore) return;
    void fetchLogs(last.createdAt);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col desktop:flex-row desktop:items-center justify-between gap-2">
        <div>
          <h3 className="text-base font-semibold text-txt-primary">{t('spaces:settings.auditLog.title')}</h3>
          <p className="text-xs text-txt-tertiary mt-0.5">
            {t('spaces:settings.auditLog.description', { n: retentionDays })}
          </p>
        </div>
        <button
          type="button"
          onClick={() => { void fetchLogs(); }}
          className="self-start desktop:self-auto px-3 py-1.5 rounded-md bg-white/[0.05] hover:bg-white/[0.10] text-xs font-medium text-txt-secondary transition-colors"
        >
          {t('spaces:settings.auditLog.refresh')}
        </button>
      </div>

      {/* Category pills */}
      <div className="flex items-center gap-1.5 flex-wrap">
        {CATEGORIES.map((cat) => (
          <button
            key={cat}
            type="button"
            onClick={() => setCategory(cat)}
            className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${
              category === cat
                ? 'bg-accent-primary text-white'
                : 'bg-white/[0.04] text-txt-secondary hover:bg-white/[0.08]'
            }`}
          >
            {t(`spaces:settings.auditLog.categories.${cat}`)}
          </button>
        ))}
      </div>

      {/* Search & Actor filters */}
      <div className="grid grid-cols-1 desktop:grid-cols-3 gap-2">
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={t('spaces:settings.auditLog.searchPlaceholder')}
          className="input-standard desktop:col-span-2 text-xs"
        />
        <select
          value={actorId}
          onChange={(e) => setActorId(e.target.value)}
          aria-label={t('spaces:settings.auditLog.actorFilterLabel')}
          className="input-standard appearance-none text-xs"
        >
          <option value="">{t('spaces:settings.auditLog.allActors')}</option>
          {members.map((m) => (
            <option key={m.userId} value={m.userId}>
              {m.nickname || m.user.displayName || m.user.username}
            </option>
          ))}
        </select>
      </div>

      {/* Log entries */}
      {loading ? (
        <div className="text-xs text-txt-tertiary py-8 text-center">{t('common:states.loading')}</div>
      ) : logs.length === 0 ? (
        <div className="rounded-xl bg-white/[0.02] border border-white/[0.06] p-6 text-center text-xs text-txt-tertiary">
          {t('spaces:settings.auditLog.empty')}
        </div>
      ) : (
        <div className="space-y-2.5">
          {logs.map((entry) => {
            const meta = entry.metadata ?? {};
            const actorName = entry.actor
              ? (entry.actor.displayName ?? entry.actor.username)
              : t('spaces:settings.auditLog.systemActor');
            const oldAvatarUrl = resolveUploadPreviewUrl(meta.oldAvatar, origin);
            const newAvatarUrl = resolveUploadPreviewUrl(meta.newAvatar, origin);
            const oldBannerUrl = resolveUploadPreviewUrl(meta.oldBanner, origin);
            const newBannerUrl = resolveUploadPreviewUrl(meta.newBanner, origin);
            const hasAvatarDiff = 'oldAvatar' in meta || 'newAvatar' in meta;
            const hasBannerDiff = 'oldBanner' in meta || 'newBanner' in meta;

            return (
              <div
                key={entry.id}
                className="rounded-xl bg-white/[0.03] border border-white/[0.06] p-3.5 space-y-2"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <Avatar
                      src={entry.actor?.avatar ?? null}
                      name={actorName}
                      size={24}
                      userId={entry.actor?.id ?? entry.actorId ?? 'system'}
                      avatarColor={entry.actor?.avatarColor ?? null}
                    />
                    <div className="min-w-0 flex flex-wrap items-center gap-1.5">
                      <span className="text-xs font-semibold text-txt-primary truncate">{actorName}</span>
                      <span className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${categoryBadgeClass(entry.category)}`}>
                        {t(`spaces:settings.auditLog.actions.${entry.action}`, { defaultValue: entry.action })}
                      </span>
                      {entry.targetLabel && (
                        <span className="text-xs text-txt-secondary font-medium truncate">
                          {entry.targetLabel}
                        </span>
                      )}
                    </div>
                  </div>
                  <span className="text-[10px] text-txt-tertiary shrink-0 tabular-nums">
                    {f.formatDateTime(entry.createdAt)}
                  </span>
                </div>

                {/* Message edit before -> after */}
                {entry.action === 'message_edit' && typeof meta.before === 'string' && typeof meta.after === 'string' && (
                  <div className="space-y-1 text-xs pl-8">
                    <div className="rounded bg-accent-rose/10 border border-accent-rose/20 px-2.5 py-1.5 text-txt-secondary whitespace-pre-wrap break-words">
                      <span className="text-[10px] font-semibold text-accent-rose uppercase mr-1.5">
                        {t('spaces:settings.auditLog.beforeLabel')}:
                      </span>
                      {meta.before}
                    </div>
                    <div className="rounded bg-accent-mint/10 border border-accent-mint/20 px-2.5 py-1.5 text-txt-primary whitespace-pre-wrap break-words">
                      <span className="text-[10px] font-semibold text-accent-mint uppercase mr-1.5">
                        {t('spaces:settings.auditLog.afterLabel')}:
                      </span>
                      {meta.after}
                    </div>
                  </div>
                )}

                {/* Deleted message / ban reason / call status summary */}
                {entry.action !== 'message_edit' && entry.summary && (
                  <div className="pl-8">
                    <div className="rounded bg-surface-base/70 border border-white/[0.06] px-2.5 py-1.5 text-xs text-txt-primary whitespace-pre-wrap break-words">
                      {entry.summary}
                    </div>
                  </div>
                )}

                {/* Voice move details */}
                {entry.action === 'voice_move' && (
                  <div className="pl-8 text-[11px] text-txt-secondary">
                    {String(meta.fromChannelName ?? '')} {'→'} {String(meta.toChannelName ?? '')}
                  </div>
                )}

                {/* Voice space mute / deafen state */}
                {entry.action === 'voice_space_mute' && typeof meta.muted === 'boolean' && (
                  <div className="pl-8 text-[11px] text-txt-secondary">
                    {meta.muted ? t('spaces:settings.auditLog.applied') : t('spaces:settings.auditLog.removed')}
                  </div>
                )}
                {entry.action === 'voice_space_deafen' && typeof meta.deafened === 'boolean' && (
                  <div className="pl-8 text-[11px] text-txt-secondary">
                    {meta.deafened ? t('spaces:settings.auditLog.applied') : t('spaces:settings.auditLog.removed')}
                  </div>
                )}

                {/* Text diffs for profile/space/channel */}
                {('oldDisplayName' in meta || 'oldName' in meta || 'oldBio' in meta || 'oldCustomStatus' in meta) && (
                  <div className="pl-8 space-y-1 text-[11px] text-txt-secondary">
                    {'oldDisplayName' in meta && (
                      <div>
                        <span className="text-txt-tertiary">{t('spaces:settings.auditLog.fieldName')}: </span>
                        {String(meta.oldDisplayName ?? '—')} {'→'} {String(meta.newDisplayName ?? '—')}
                      </div>
                    )}
                    {'oldName' in meta && (
                      <div>
                        <span className="text-txt-tertiary">{t('spaces:settings.auditLog.fieldName')}: </span>
                        {String(meta.oldName ?? '—')} {'→'} {String(meta.newName ?? '—')}
                      </div>
                    )}
                    {'oldBio' in meta && (
                      <div>
                        <span className="text-txt-tertiary">{t('spaces:settings.auditLog.fieldBio')}: </span>
                        {String(meta.oldBio ?? '—')} {'→'} {String(meta.newBio ?? '—')}
                      </div>
                    )}
                    {'oldCustomStatus' in meta && (
                      <div>
                        <span className="text-txt-tertiary">{t('spaces:settings.auditLog.fieldStatus')}: </span>
                        {String(meta.oldCustomStatus ?? '—')} {'→'} {String(meta.newCustomStatus ?? '—')}
                      </div>
                    )}
                  </div>
                )}

                {/* Avatar before -> after thumbnails */}
                {hasAvatarDiff && (
                  <div className="pl-8 flex items-center gap-3 pt-1">
                    <div className="flex flex-col items-center gap-1">
                      <span className="text-[10px] text-txt-tertiary">{t('spaces:settings.auditLog.beforeLabel')}</span>
                      {oldAvatarUrl ? (
                        <img
                          src={oldAvatarUrl}
                          alt={t('spaces:settings.auditLog.beforeLabel')}
                          className="w-10 h-10 rounded-full object-cover border border-white/10"
                        />
                      ) : (
                        <div className="w-10 h-10 rounded-full bg-white/[0.06] border border-white/10 flex items-center justify-center text-[10px] text-txt-tertiary">
                          —
                        </div>
                      )}
                    </div>
                    <span className="text-txt-tertiary text-xs">{'→'}</span>
                    <div className="flex flex-col items-center gap-1">
                      <span className="text-[10px] text-txt-tertiary">{t('spaces:settings.auditLog.afterLabel')}</span>
                      {newAvatarUrl ? (
                        <img
                          src={newAvatarUrl}
                          alt={t('spaces:settings.auditLog.afterLabel')}
                          className="w-10 h-10 rounded-full object-cover border border-white/10"
                        />
                      ) : (
                        <div className="w-10 h-10 rounded-full bg-white/[0.06] border border-white/10 flex items-center justify-center text-[10px] text-txt-tertiary">
                          —
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* Banner before -> after thumbnails */}
                {hasBannerDiff && (
                  <div className="pl-8 flex items-center gap-3 pt-1">
                    <div className="flex flex-col items-start gap-1">
                      <span className="text-[10px] text-txt-tertiary">{t('spaces:settings.auditLog.beforeLabel')}</span>
                      {oldBannerUrl ? (
                        <img
                          src={oldBannerUrl}
                          alt={t('spaces:settings.auditLog.beforeLabel')}
                          className="w-24 h-10 rounded object-cover border border-white/10"
                        />
                      ) : (
                        <div className="w-24 h-10 rounded bg-white/[0.06] border border-white/10 flex items-center justify-center text-[10px] text-txt-tertiary">
                          —
                        </div>
                      )}
                    </div>
                    <span className="text-txt-tertiary text-xs">{'→'}</span>
                    <div className="flex flex-col items-start gap-1">
                      <span className="text-[10px] text-txt-tertiary">{t('spaces:settings.auditLog.afterLabel')}</span>
                      {newBannerUrl ? (
                        <img
                          src={newBannerUrl}
                          alt={t('spaces:settings.auditLog.afterLabel')}
                          className="w-24 h-10 rounded object-cover border border-white/10"
                        />
                      ) : (
                        <div className="w-24 h-10 rounded bg-white/[0.06] border border-white/10 flex items-center justify-center text-[10px] text-txt-tertiary">
                          —
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })}

          {hasMore && (
            <div className="pt-2 text-center">
              <button
                type="button"
                disabled={loadingMore}
                onClick={handleLoadMore}
                className="px-4 py-1.5 rounded-md bg-white/[0.06] hover:bg-white/[0.10] text-xs font-medium text-txt-primary transition-colors disabled:opacity-40"
              >
                {loadingMore ? t('common:states.loading') : t('spaces:settings.auditLog.loadMore')}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
