import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { UpdateUserRequest } from '@backspace/shared';
import { api } from '../../../api/client';
import { useAuthStore } from '../../../stores/authStore';
import { useUIStore } from '../../../stores/uiStore';
import { describeError } from '../../../i18n/errors';
import { Toggle } from '../../ui/Toggle';
import { LastFmStatus } from '../../profile/LastFmStatus';

const LASTFM_API_DOCS_URL = 'https://www.last.fm/api/account/create';
const LASTFM_API_DOCS_LABEL = 'last.fm/api/account/create';
const LASTFM_API_KEY_RE = /^[a-fA-F0-9]{32}$/;
const LASTFM_API_SECRET_RE = /^[^\s\x00-\x1f]{16,128}$/;

export function LastFmUserSection() {
  const { t } = useTranslation(['settings', 'common']);
  const user = useAuthStore((s) => s.user);
  const setUser = useAuthStore((s) => s.setUser);
  const addToast = useUIStore((s) => s.addToast);

  const [username, setUsername] = useState(user?.lastfmUsername ?? '');
  const [showNowPlaying, setShowNowPlaying] = useState(user?.lastfmShowNowPlaying ?? true);
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [apiSecretInput, setApiSecretInput] = useState('');
  const [apiKeyTouched, setApiKeyTouched] = useState(false);
  const [apiSecretTouched, setApiSecretTouched] = useState(false);
  const [showApiKey, setShowApiKey] = useState(false);
  const [showApiSecret, setShowApiSecret] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    setUsername(user?.lastfmUsername ?? '');
    setShowNowPlaying(user?.lastfmShowNowPlaying ?? true);
  }, [user?.lastfmUsername, user?.lastfmShowNowPlaying]);

  if (!user) return null;

  const trimmedUsername = username.trim();
  const hasSavedCredentials = Boolean(user.lastfmHasApiKey || user.lastfmHasApiSecret);
  const hasChanges =
    trimmedUsername !== (user.lastfmUsername ?? '')
    || showNowPlaying !== (user.lastfmShowNowPlaying ?? true)
    || apiKeyTouched
    || apiSecretTouched;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    const trimmedKey = apiKeyInput.trim();
    if (apiKeyTouched && !LASTFM_API_KEY_RE.test(trimmedKey)) {
      setError(t('settings:connections.lastfm.invalidApiKey'));
      return;
    }

    const trimmedSecret = apiSecretInput.trim();
    if (apiSecretTouched && !LASTFM_API_SECRET_RE.test(trimmedSecret)) {
      setError(t('settings:connections.lastfm.invalidApiSecret'));
      return;
    }

    const payload: UpdateUserRequest = {
      lastfmUsername: trimmedUsername || null,
      lastfmShowNowPlaying: showNowPlaying,
    };
    if (apiKeyTouched) {
      payload.lastfmApiKey = trimmedKey;
    }
    if (apiSecretTouched) {
      payload.lastfmApiSecret = trimmedSecret;
    }

    setSaving(true);
    try {
      const updated = await api.users.update(payload);
      setUser(updated);
      setApiKeyInput('');
      setApiSecretInput('');
      setApiKeyTouched(false);
      setApiSecretTouched(false);
      addToast(t('settings:connections.lastfm.saved'), 'success');
    } catch (err) {
      setError(describeError(err));
    } finally {
      setSaving(false);
    }
  };

  const handleClearCredentials = async () => {
    setSaving(true);
    setError('');
    try {
      const updated = await api.users.update({
        lastfmApiKey: null,
        lastfmApiSecret: null,
      });
      setUser(updated);
      setApiKeyInput('');
      setApiSecretInput('');
      setApiKeyTouched(false);
      setApiSecretTouched(false);
      addToast(t('settings:connections.lastfm.credentialsCleared'), 'success');
    } catch (err) {
      setError(describeError(err));
    } finally {
      setSaving(false);
    }
  };

  const handleDisconnect = async () => {
    setSaving(true);
    setError('');
    try {
      const updated = await api.users.update({ lastfmUsername: null });
      setUser(updated);
      setUsername('');
      addToast(t('settings:connections.lastfm.disconnected'), 'success');
    } catch (err) {
      setError(describeError(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-3">
      <div className="text-[11px] font-semibold text-txt-tertiary uppercase tracking-wider">
        {t('settings:connections.lastfm.heading')}
      </div>

      <form onSubmit={(e) => { void handleSave(e); }} className="rounded-lg bg-white/[0.03] border border-white/[0.06] p-4 space-y-4">
        <p className="text-xs text-txt-tertiary">{t('settings:connections.lastfm.description')}</p>

        {error && (
          <div className="rounded-md border border-accent-rose/30 bg-accent-rose/10 px-3 py-2 text-xs text-accent-rose">
            {error}
          </div>
        )}

        <div className="space-y-1.5">
          <label htmlFor="user-lastfm-username" className="block text-xs font-medium text-txt-secondary">
            {t('settings:connections.lastfm.usernameLabel')}
          </label>
          <input
            id="user-lastfm-username"
            type="text"
            maxLength={120}
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder={t('settings:connections.lastfm.usernamePlaceholder')}
            className="input-standard w-full"
          />
        </div>

        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-xs font-medium text-txt-primary">
              {t('settings:connections.lastfm.showNowPlayingLabel')}
            </div>
            <div className="text-[11px] text-txt-tertiary">
              {t('settings:connections.lastfm.showNowPlayingHint')}
            </div>
          </div>
          <Toggle
            enabled={showNowPlaying}
            onChange={setShowNowPlaying}
            ariaLabel={t('settings:connections.lastfm.showNowPlayingLabel')}
          />
        </div>

        {/* Personal API Key */}
        <div className="space-y-1.5 pt-2 border-t border-white/[0.06]">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="user-lastfm-api-key" className="block text-xs font-medium text-txt-secondary">
              {t('settings:connections.lastfm.apiKeyLabel')}
            </label>
            {user.lastfmHasApiKey && user.lastfmApiKeyPreview && (
              <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-accent-mint/15 text-accent-mint">
                {t('settings:connections.lastfm.apiKeySavedBadge', { preview: user.lastfmApiKeyPreview })}
              </span>
            )}
          </div>
          <div className="relative">
            <input
              id="user-lastfm-api-key"
              type={showApiKey ? 'text' : 'password'}
              autoComplete="off"
              maxLength={64}
              value={apiKeyInput}
              onChange={(e) => {
                setApiKeyInput(e.target.value);
                setApiKeyTouched(e.target.value.length > 0);
              }}
              placeholder={
                user.lastfmHasApiKey && user.lastfmApiKeyPreview
                  ? t('settings:connections.lastfm.apiKeySavedPlaceholder', { preview: user.lastfmApiKeyPreview })
                  : t('settings:connections.lastfm.apiKeyPlaceholder')
              }
              className="input-standard w-full pr-10 font-mono"
            />
            <button
              type="button"
              onClick={() => setShowApiKey((v) => !v)}
              aria-label={showApiKey ? t('settings:connections.lastfm.hideApiKey') : t('settings:connections.lastfm.showApiKey')}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-txt-tertiary hover:text-txt-secondary transition-colors"
            >
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                {showApiKey ? (
                  <path strokeLinecap="round" strokeLinejoin="round" d="M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.878 9.878L3 3m6.878 6.878L21 21" />
                ) : (
                  <>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                    <path strokeLinecap="round" strokeLinejoin="round" d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
                  </>
                )}
              </svg>
            </button>
          </div>
          <p className="text-[11px] text-txt-tertiary">{t('settings:connections.lastfm.apiKeyHint')}</p>
        </div>

        {/* Personal API Secret */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="user-lastfm-api-secret" className="block text-xs font-medium text-txt-secondary">
              {t('settings:connections.lastfm.apiSecretLabel')}
            </label>
            {user.lastfmHasApiSecret && (
              <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-accent-mint/15 text-accent-mint">
                {t('settings:connections.lastfm.apiSecretSavedBadge')}
              </span>
            )}
          </div>
          <div className="relative">
            <input
              id="user-lastfm-api-secret"
              type={showApiSecret ? 'text' : 'password'}
              autoComplete="off"
              maxLength={160}
              value={apiSecretInput}
              onChange={(e) => {
                setApiSecretInput(e.target.value);
                setApiSecretTouched(e.target.value.length > 0);
              }}
              placeholder={
                user.lastfmHasApiSecret
                  ? t('settings:connections.lastfm.apiSecretSavedPlaceholder')
                  : t('settings:connections.lastfm.apiSecretPlaceholder')
              }
              className="input-standard w-full pr-10 font-mono"
            />
            <button
              type="button"
              onClick={() => setShowApiSecret((v) => !v)}
              aria-label={showApiSecret ? t('settings:connections.lastfm.hideApiSecret') : t('settings:connections.lastfm.showApiSecret')}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-txt-tertiary hover:text-txt-secondary transition-colors"
            >
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                {showApiSecret ? (
                  <path strokeLinecap="round" strokeLinejoin="round" d="M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.878 9.878L3 3m6.878 6.878L21 21" />
                ) : (
                  <>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                    <path strokeLinecap="round" strokeLinejoin="round" d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
                  </>
                )}
              </svg>
            </button>
          </div>
          <p className="text-[11px] text-txt-tertiary">{t('settings:connections.lastfm.apiSecretHint')}</p>
          <p className="text-[11px] text-txt-tertiary">
            {t('settings:connections.lastfm.helpText')}{' '}
            <a
              href={LASTFM_API_DOCS_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="text-accent-primary hover:underline"
            >
              {LASTFM_API_DOCS_LABEL}
            </a>
          </p>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2">
          {hasSavedCredentials && (
            <button
              type="button"
              disabled={saving}
              onClick={() => { void handleClearCredentials(); }}
              className="px-3 py-1.5 rounded-md bg-accent-rose/15 hover:bg-accent-rose/25 text-accent-rose text-xs font-semibold transition-colors disabled:opacity-40"
            >
              {t('settings:connections.lastfm.clearCredentials')}
            </button>
          )}
          {user.lastfmUsername && (
            <button
              type="button"
              disabled={saving}
              onClick={() => { void handleDisconnect(); }}
              className="px-3 py-1.5 rounded-md bg-accent-rose/15 hover:bg-accent-rose/25 text-accent-rose text-xs font-semibold transition-colors disabled:opacity-40"
            >
              {t('settings:connections.lastfm.disconnect')}
            </button>
          )}
          <button
            type="submit"
            disabled={saving || !hasChanges}
            className="px-4 py-1.5 rounded-md bg-accent-primary hover:bg-accent-primary-hover text-white text-xs font-semibold transition-colors disabled:opacity-40"
          >
            {saving ? t('common:states.loading') : t('settings:connections.lastfm.save')}
          </button>
        </div>

        {user.lastfmUsername && (
          <div className="pt-2 border-t border-white/[0.06]">
            <LastFmStatus
              userId={user.id}
              username={user.lastfmUsername}
              showNowPlaying={user.lastfmShowNowPlaying !== false}
              showDiagnostics
            />
          </div>
        )}
      </form>
    </div>
  );
}
