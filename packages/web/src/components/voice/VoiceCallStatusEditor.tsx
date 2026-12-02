import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { getApiForOrigin, getChannelOrigin, useSpaceStore } from '../../stores/spaceStore';
import { useUIStore } from '../../stores/uiStore';
import { hasPermissionBit, PermissionBits } from '../../utils/permissions';

interface VoiceCallStatusEditorProps {
  channelId: string;
  topic?: string | null;
}

/**
 * Displays the voice channel's call status message directly beneath the voice
 * channel title (Discord-style) and lets participants edit or clear it inline.
 */
export function VoiceCallStatusEditor({ channelId, topic }: VoiceCallStatusEditorProps) {
  const { t } = useTranslation(['voice', 'common']);
  const addToast = useUIStore((s) => s.addToast);
  const channelPerms = useSpaceStore((s) => s.channelPermissions.get(channelId));
  const canEdit =
    hasPermissionBit(channelPerms, PermissionBits.SET_VOICE_STATUS)
    || hasPermissionBit(channelPerms, PermissionBits.MANAGE_CHANNELS);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(topic ?? '');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setDraft(topic ?? '');
    setEditing(false);
  }, [channelId, topic]);

  const handleSave = async () => {
    setSaving(true);
    try {
      const origin = getChannelOrigin(channelId);
      const client = getApiForOrigin(origin);
      await client.channels.updateVoiceStatus(channelId, draft.trim() || null);
      setEditing(false);
    } catch {
      addToast(t('voice:callStatus.saveFailed'), 'warning');
    } finally {
      setSaving(false);
    }
  };

  if (editing && canEdit) {
    return (
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void handleSave();
        }}
        className="flex items-center gap-1.5 mt-0.5"
      >
        <input
          type="text"
          maxLength={120}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              setDraft(topic ?? '');
              setEditing(false);
            }
          }}
          placeholder={t('voice:callStatus.placeholder')}
          className="px-2 py-0.5 rounded bg-surface-elevated border border-border-soft text-[11px] text-txt-primary focus:outline-none focus:border-accent-primary w-56"
          autoFocus
        />
        <button
          type="submit"
          disabled={saving}
          className="px-2 py-0.5 rounded bg-accent-primary hover:bg-accent-primary-hover text-white text-[10px] font-semibold transition-colors disabled:opacity-40"
        >
          {t('common:actions.save')}
        </button>
        <button
          type="button"
          onClick={() => {
            setDraft(topic ?? '');
            setEditing(false);
          }}
          className="px-1.5 py-0.5 rounded text-[10px] text-txt-tertiary hover:text-txt-primary transition-colors"
        >
          {t('common:actions.cancel')}
        </button>
      </form>
    );
  }

  if (!canEdit) {
    if (!topic?.trim()) return null;
    return (
      <span className="inline-flex items-center text-[11px] text-txt-tertiary truncate max-w-[320px]">
        {topic}
      </span>
    );
  }

  return (
    <button
      type="button"
      onClick={() => setEditing(true)}
      title={t('voice:callStatus.editHint')}
      className="group/status inline-flex items-center gap-1 text-[11px] text-txt-tertiary hover:text-txt-secondary transition-colors truncate max-w-[320px]"
    >
      <span className="truncate">
        {topic?.trim() ? topic : t('voice:callStatus.addPrompt')}
      </span>
      <svg
        width="10"
        height="10"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        className="shrink-0 opacity-60 group-hover/status:opacity-100"
        aria-hidden="true"
      >
        <path strokeLinecap="round" strokeLinejoin="round" d="M12 20h9M16.5 3.5a2.121 2.121 0 1 1 3 3L7 19l-4 1 1-4L16.5 3.5z" />
      </svg>
    </button>
  );
}
