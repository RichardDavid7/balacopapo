import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import type { MessageWithUser } from '@backspace/shared';
import { useFloatingPosition } from '../../hooks/useFloatingPosition';
import { usePortalContainer } from '../../hooks/usePortalContainer';
import { getApiForOrigin, getChannelOrigin, useSpaceStore } from '../../stores/spaceStore';
import { useChatStore } from '../../stores/chatStore';
import { useUIStore } from '../../stores/uiStore';
import { hasPermissionBit, PermissionBits } from '../../utils/permissions';
import { Avatar } from '../ui/Avatar';
import { useFormatters } from '../../i18n/formatters';

interface PinnedMessagesPopoverProps {
  open: boolean;
  onClose: () => void;
  anchorRef: React.RefObject<HTMLElement | null>;
  channelId: string;
  onJumpToMessage: (messageId: string) => void;
}

export function PinnedMessagesPopover({
  open,
  onClose,
  anchorRef,
  channelId,
  onJumpToMessage,
}: PinnedMessagesPopoverProps) {
  const { t } = useTranslation(['chat', 'common']);
  const f = useFormatters();
  const popoverRef = useRef<HTMLDivElement>(null);
  const portalContainer = usePortalContainer();
  const [loading, setLoading] = useState(false);
  const [pins, setPins] = useState<MessageWithUser[]>([]);
  const [unpinningId, setUnpinningId] = useState<string | null>(null);

  const channelPerms = useSpaceStore((s) => s.channelPermissions.get(channelId));
  const canManageMessages = hasPermissionBit(channelPerms, PermissionBits.MANAGE_MESSAGES);

  const { style } = useFloatingPosition(anchorRef, popoverRef, {
    placement: 'bottom',
    offset: 8,
    enabled: open,
  });

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    const origin = getChannelOrigin(channelId);
    void getApiForOrigin(origin).messages.getPins(channelId)
      .then((res) => {
        if (!cancelled) setPins(res.messages ?? []);
      })
      .catch(() => {
        if (!cancelled) setPins([]);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => { cancelled = true; };
  }, [open, channelId]);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node;
      if (anchorRef.current?.contains(target)) return;
      if (popoverRef.current?.contains(target)) return;
      onClose();
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('touchstart', handlePointerDown, { passive: true });
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('touchstart', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open, anchorRef, onClose]);

  const handleUnpin = async (msg: MessageWithUser) => {
    setUnpinningId(msg.id);
    try {
      const origin = getChannelOrigin(channelId);
      const updated = await getApiForOrigin(origin).messages.setPinned(msg.id, false);
      useChatStore.getState().updateMessage(updated);
      setPins((prev) => prev.filter((m) => m.id !== msg.id));
    } catch {
      useUIStore.getState().addToast(t('common:states.saveFailed'), 'warning');
    } finally {
      setUnpinningId(null);
    }
  };

  if (!open) return null;

  return createPortal(
    <div
      ref={popoverRef}
      style={style}
      className="z-[200] w-[380px] max-w-[calc(100*var(--app-vw)-24px)] max-h-[460px] flex flex-col glass shadow-2xl rounded-xl border border-border-soft overflow-hidden"
    >
      <div className="px-3.5 py-2.5 border-b border-border-soft flex items-center justify-between">
        <div className="flex items-center gap-2">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" className="text-txt-secondary" aria-hidden="true">
            <path d="M16 12V4h1V2H7v2h1v8l-2 2v2h5.2v6h1.6v-6H18v-2l-2-2z" />
          </svg>
          <span className="text-sm font-semibold text-txt-primary">{t('chat:pins.title')}</span>
        </div>
        <span className="text-xs text-txt-tertiary tabular-nums">{pins.length}</span>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto scrollbar-thin p-2.5 space-y-2">
        {loading ? (
          <div className="py-8 text-center text-xs text-txt-tertiary">{t('common:states.loading')}</div>
        ) : pins.length === 0 ? (
          <div className="py-8 text-center text-xs text-txt-tertiary">{t('chat:pins.empty')}</div>
        ) : (
          pins.map((msg) => {
            const authorName = msg.user?.displayName || msg.user?.username || t('common:states.unknown');
            return (
              <div
                key={msg.id}
                className="rounded-lg bg-surface-elevated/80 border border-border-soft p-2.5 space-y-1.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <Avatar src={msg.user?.avatar} name={authorName} size={22} user={msg.user} />
                    <span className="text-xs font-semibold text-txt-primary truncate">{authorName}</span>
                    <span className="text-[11px] text-txt-tertiary shrink-0">
                      {f.formatShortDate(msg.createdAt)}
                    </span>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => onJumpToMessage(msg.id)}
                      className="px-2 py-0.5 rounded text-[11px] font-medium bg-white/[0.06] hover:bg-white/[0.12] text-txt-secondary hover:text-txt-primary transition-colors"
                    >
                      {t('chat:pins.jump')}
                    </button>
                    {canManageMessages && (
                      <button
                        type="button"
                        disabled={unpinningId === msg.id}
                        onClick={() => void handleUnpin(msg)}
                        className="px-2 py-0.5 rounded text-[11px] font-medium bg-accent-rose/10 hover:bg-accent-rose/20 text-accent-rose transition-colors disabled:opacity-50"
                        title={t('chat:menu.unpinMessage')}
                      >
                        {t('chat:pins.unpin')}
                      </button>
                    )}
                  </div>
                </div>
                {msg.content && (
                  <p className="text-xs text-txt-secondary whitespace-pre-wrap break-words line-clamp-4">
                    {msg.content}
                  </p>
                )}
                {msg.attachments && msg.attachments.length > 0 && (
                  <div className="text-[11px] text-txt-tertiary">
                    {t('chat:pins.attachmentsCount', { count: msg.attachments.length })}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>,
    portalContainer,
  );
}
