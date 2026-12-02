import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { usePollStore } from '../../stores/pollStore';
import { useAuthStore } from '../../stores/authStore';
import { useUIStore } from '../../stores/uiStore';
import { getChannelOrigin } from '../../stores/spaceStore';
import { useFormatters } from '../../i18n/formatters';
import { Avatar } from '../ui/Avatar';

const POLL_MARKER_RE = /^\[poll:([0-9a-fA-F-]{8,64})\]$/;

export function extractPollIdFromContent(content: string): string | null {
  const match = content.trim().match(POLL_MARKER_RE);
  return match?.[1] ?? null;
}

interface PollCardProps {
  pollId: string;
  channelId: string;
}

export function PollCard({ pollId, channelId }: PollCardProps) {
  const { t } = useTranslation(['chat', 'common']);
  const f = useFormatters();
  const poll = usePollStore((s) => s.polls.get(pollId));
  const fetchPoll = usePollStore((s) => s.fetchPoll);
  const vote = usePollStore((s) => s.vote);
  const closePoll = usePollStore((s) => s.closePoll);
  const currentUser = useAuthStore((s) => s.user);
  const addToast = useUIStore((s) => s.addToast);

  const [busy, setBusy] = useState(false);
  const [expandedVotersOpt, setExpandedVotersOpt] = useState<string | null>(null);

  const origin = getChannelOrigin(channelId);

  useEffect(() => {
    if (!poll) {
      void fetchPoll(pollId, origin);
    }
  }, [poll, pollId, origin, fetchPoll]);

  if (!poll) {
    return (
      <div className="mt-1 max-w-md rounded-xl bg-surface-elevated/70 border border-border-soft p-3 text-xs text-txt-tertiary">
        {t('common:states.loading')}
      </div>
    );
  }

  const myIds = new Set(poll.myOptionIds ?? []);
  const canClose = !poll.isClosed && currentUser && (currentUser.id === poll.creatorId || currentUser.isAdmin);

  const handleToggleOption = async (optionId: string) => {
    if (poll.isClosed || busy) return;
    const next = new Set(myIds);
    if (next.has(optionId)) {
      next.delete(optionId);
    } else if (poll.maxSelections === 1) {
      next.clear();
      next.add(optionId);
    } else {
      if (poll.maxSelections > 0 && next.size >= poll.maxSelections) {
        addToast(t('chat:polls.maxReached', { n: poll.maxSelections }), 'warning');
        return;
      }
      next.add(optionId);
    }
    setBusy(true);
    try {
      await vote(poll.id, Array.from(next), origin);
    } catch {
      addToast(t('chat:polls.voteFailed'), 'warning');
    } finally {
      setBusy(false);
    }
  };

  const handleClose = async () => {
    if (!canClose || busy) return;
    setBusy(true);
    try {
      await closePoll(poll.id, origin);
    } catch {
      addToast(t('chat:polls.closeFailed'), 'warning');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-1.5 max-w-md rounded-xl bg-surface-elevated/80 border border-border-soft p-3.5 space-y-3 shadow-sm">
      <div className="space-y-1">
        <div className="flex items-start justify-between gap-2">
          <h4 className="text-sm font-semibold text-txt-primary leading-snug break-words">
            {poll.question}
          </h4>
          {poll.isClosed && (
            <span className="shrink-0 px-2 py-0.5 rounded-full bg-white/[0.08] text-[10px] font-semibold uppercase tracking-wide text-txt-tertiary">
              {t('chat:polls.closedBadge')}
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-txt-tertiary">
          <span>
            {poll.maxSelections === 0
              ? t('chat:polls.unlimitedChoices')
              : poll.maxSelections === 1
                ? t('chat:polls.singleChoice')
                : t('chat:polls.upToChoices', { n: poll.maxSelections })}
          </span>
          {poll.isAnonymous && (
            <span className="px-1.5 py-0.5 rounded bg-accent-primary/15 text-accent-primary font-medium">
              {t('chat:polls.anonymousBadge')}
            </span>
          )}
          {poll.closesAt && !poll.isClosed && (
            <span>
              {t('chat:polls.endsAt', { time: f.formatDateTime(poll.closesAt) })}
            </span>
          )}
        </div>
      </div>

      <div className="space-y-1.5">
        {poll.options.map((opt) => {
          const selected = myIds.has(opt.id);
          const pct = poll.totalVotes > 0 ? Math.round((opt.voteCount / poll.totalVotes) * 100) : 0;
          const showVoters = !poll.isAnonymous && expandedVotersOpt === opt.id && opt.voters.length > 0;
          return (
            <div key={opt.id} className="space-y-1">
              <button
                type="button"
                disabled={poll.isClosed || busy}
                onClick={() => { void handleToggleOption(opt.id); }}
                className={`relative w-full overflow-hidden rounded-lg border px-3 py-2 text-left transition-colors ${
                  selected
                    ? 'border-accent-primary bg-accent-primary/10'
                    : 'border-white/[0.08] bg-white/[0.02] hover:bg-white/[0.05]'
                } ${poll.isClosed ? 'cursor-default' : 'cursor-pointer'}`}
              >
                <div
                  className={`absolute inset-y-0 left-0 transition-all duration-300 ${
                    selected ? 'bg-accent-primary/25' : 'bg-white/[0.06]'
                  }`}
                  style={{ width: `${pct}%` }}
                />
                <div className="relative flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className={`w-4 h-4 shrink-0 rounded-${poll.maxSelections === 1 ? 'full' : 'sm'} border flex items-center justify-center ${
                        selected
                          ? 'border-accent-primary bg-accent-primary text-white'
                          : 'border-txt-tertiary/50'
                      }`}
                    >
                      {selected && (
                        <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3">
                          <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                        </svg>
                      )}
                    </span>
                    <span className="text-xs font-medium text-txt-primary break-words">{opt.label}</span>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0 text-[11px] tabular-nums text-txt-secondary">
                    <span>{opt.voteCount}</span>
                    <span className="text-txt-tertiary">{f.formatPercent(pct)}</span>
                  </div>
                </div>
              </button>

              {!poll.isAnonymous && opt.voters.length > 0 && (
                <div className="flex items-center gap-1.5 px-1">
                  <button
                    type="button"
                    onClick={() => setExpandedVotersOpt((prev) => (prev === opt.id ? null : opt.id))}
                    className="text-[10px] text-txt-tertiary hover:text-txt-secondary transition-colors"
                  >
                    {showVoters ? t('chat:polls.hideVoters') : t('chat:polls.showVoters', { n: opt.voters.length })}
                  </button>
                </div>
              )}

              {showVoters && (
                <div className="flex flex-wrap gap-1.5 px-1 pb-1">
                  {opt.voters.map((v) => (
                    <span
                      key={v.id}
                      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-white/[0.04] border border-white/[0.06] text-[10px] text-txt-secondary"
                    >
                      <Avatar
                        src={v.avatar}
                        name={v.displayName ?? v.username}
                        size={14}
                        userId={v.id}
                        avatarColor={v.avatarColor}
                      />
                      <span className="truncate max-w-[110px]">{v.displayName ?? v.username}</span>
                    </span>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>

      <div className="flex items-center justify-between pt-1 border-t border-white/[0.06] text-[11px] text-txt-tertiary">
        <span>{t('chat:polls.votersCount', { n: poll.totalVoters })}</span>
        {canClose && (
          <button
            type="button"
            disabled={busy}
            onClick={() => { void handleClose(); }}
            className="text-txt-danger hover:underline font-medium"
          >
            {t('chat:polls.closePoll')}
          </button>
        )}
      </div>
    </div>
  );
}
