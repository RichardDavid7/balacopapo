import { useState, useEffect, useRef, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { selectMyChosenStatus, useAuthStore } from '../../../stores/authStore';
import { useUIStore } from '../../../stores/uiStore';
import { useInstanceStore } from '../../../stores/instanceStore';
import { useSpaceStore } from '../../../stores/spaceStore';
import { Avatar } from '../../ui/Avatar';
import { Toggle } from '../../ui/Toggle';
import { ImageCropModal } from '../../ui/ImageCropModal';
import { DeleteAccountModal } from '../DeleteAccountModal';
import { api } from '../../../api/client';
import { useTransferStore } from '../../../stores/transferStore';
import { waitForTransferAttachment } from '../../../utils/waitForTransfer';
import {
  PROFILE_IMAGE_ACCEPT,
  detectDirectProfileMedia,
  normalizeProfileUploadFile,
  fileFromProfileBlob,
} from '../../../utils/profileMedia';
import { getAvatarGradient, adjustColor, mutedGradient, AVATAR_GRADIENT_MAP, BANNER_COLOR_PRESETS } from '../../../utils/gradients';
import { AVATAR_COLORS, detachedHomeOf } from '@backspace/shared';
import { PASSWORD_MIN_LENGTH } from '@backspace/shared/src/constants';
import type { User, ChosenUserStatus, AvatarColor, UserOidcStatusResponse } from '@backspace/shared';
import { describeError } from '../../../i18n/errors';
import { sanitizeImageSrc } from '../../../utils/safeUrl';

const BIO_MAX_LENGTH = 190;

export function AccountPanel() {
  const { t } = useTranslation(['settings', 'common']);
  const user = useAuthStore((s) => s.user);
  // The chosen status lives on the account that owns it, which is not this
  // page's account when it is a replicated row (utils/selfStatus.ts).
  const savedStatus: ChosenUserStatus = useAuthStore(selectMyChosenStatus) ?? 'online';
  const updateProfile = useAuthStore((s) => s.updateProfile);
  const setUser = useAuthStore((s) => s.setUser);

  const [username, setUsername] = useState(user?.username ?? '');
  const [displayName, setDisplayName] = useState(user?.displayName ?? '');
  const [customStatus, setCustomStatus] = useState(user?.customStatus ?? '');
  const [status, setStatus] = useState<ChosenUserStatus>(savedStatus);
  const [bio, setBio] = useState(user?.bio ?? '');
  const [accentColor, setAccentColor] = useState<string | null>(user?.accentColor ?? null);
  const [avatarColorState, setAvatarColorState] = useState<AvatarColor | null>(user?.avatarColor ?? null);
  const [customHex, setCustomHex] = useState(user?.accentColor ?? '');

  // Avatar upload state
  const [avatarPreview, setAvatarPreview] = useState<string | null>(null);
  const [avatarFilename, setAvatarFilename] = useState<string | null>(null);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [avatarCropSrc, setAvatarCropSrc] = useState<string | null>(null);
  const avatarInputRef = useRef<HTMLInputElement>(null);

  // OIDC avatar sync state
  const [oidcStatus, setOidcStatus] = useState<UserOidcStatusResponse | null>(null);
  const [savingOidcSync, setSavingOidcSync] = useState(false);
  const [syncingOidcAvatar, setSyncingOidcAvatar] = useState(false);

  // Banner upload state
  const [bannerPreview, setBannerPreview] = useState<string | null>(null);
  const [bannerFilename, setBannerFilename] = useState<string | null>(null);
  const [uploadingBanner, setUploadingBanner] = useState(false);
  const [bannerCropSrc, setBannerCropSrc] = useState<string | null>(null);
  const bannerInputRef = useRef<HTMLInputElement>(null);

  const addToast = useUIStore((s) => s.addToast);
  const [error, setError] = useState('');
  const [isLoading, setIsLoading] = useState(false);

  useEffect(() => {
    if (user) {
      setUsername(user.username ?? '');
      setDisplayName(user.displayName ?? '');
      setCustomStatus(user.customStatus ?? '');
      setStatus(savedStatus);
      setBio(user.bio ?? '');
      setAccentColor(user.accentColor ?? null);
      setAvatarColorState(user.avatarColor ?? null);
      setCustomHex(user.accentColor ?? '');
      // Reset upload state
      if (avatarPreview?.startsWith('blob:')) URL.revokeObjectURL(avatarPreview);
      if (bannerPreview?.startsWith('blob:')) URL.revokeObjectURL(bannerPreview);
      setAvatarPreview(null);
      setAvatarFilename(null);
      setBannerPreview(null);
      setBannerFilename(null);
    }
  }, [user?.username, user?.displayName, user?.customStatus, savedStatus, user?.bio, user?.accentColor, user?.avatarColor, user?.avatar, user?.banner]);

  useEffect(() => {
    if (!user?.id || typeof api.users.getOidcStatus !== 'function') return;
    let cancelled = false;
    void api.users.getOidcStatus()
      .then((statusData) => {
        if (!cancelled) setOidcStatus(statusData);
      })
      .catch(() => {
        if (!cancelled) setOidcStatus(null);
      });
    return () => {
      cancelled = true;
    };
  }, [user?.id]);

  // Password change state
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [passwordError, setPasswordError] = useState('');
  const [passwordLoading, setPasswordLoading] = useState(false);
  const [showCurrentPassword, setShowCurrentPassword] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);

  // Delete account state
  const [showDeleteModal, setShowDeleteModal] = useState(false);

  const instances = useInstanceStore((s) => s.instances);
  const changePassword = useAuthStore((s) => s.changePassword);

  // ── Detached-account re-attach (fallback path, re-attach spec §3.4) ──
  // Explicit action shown only when this client also holds an active connection
  // to the account's home domain. Two-step armed confirm names both identities
  // before minting the proof. The primary/automatic path lives in instanceStore.
  const [reattachArmed, setReattachArmed] = useState(false);
  const [reattaching, setReattaching] = useState(false);
  const [reattachError, setReattachError] = useState<string | null>(null);

  // The home a detached account was federated from. A detached account is
  // homed on this instance, so `homeInstance` is null and only this names it.
  const formerHome = user ? detachedHomeOf(user) : null;

  const homeConnection = useMemo(() => {
    if (!formerHome) return null;
    const homeDomain = formerHome.replace(/^https?:\/\//, '').replace(/\/+$/, '').toLowerCase();
    return instances.find(
      (i) => i.status === 'connected'
        // Portless hostname — must agree with the server's extractDomain
        // (new URL(origin).hostname) so a ported home instance still matches.
        && new URL(i.origin).hostname.toLowerCase() === homeDomain,
    ) ?? null;
  }, [instances, formerHome]);

  const handleReattach = async () => {
    if (!homeConnection) return;
    if (!reattachArmed) {
      setReattachArmed(true);
      return;
    }
    setReattaching(true);
    setReattachError(null);
    try {
      // Target domain = THIS instance (where the detached account lives).
      // Portless hostname to match the server's extractDomain contract.
      const { token } = await homeConnection.api.auth.attachProof(window.location.hostname);
      const res = await api.users.reattach({ token });
      useAuthStore.getState().setUser(res.user);
      // Re-attach reconciled this (home) account's 1-on-1 DM federatedIds on the
      // server; refetch the home DM list so the split conversation collapses
      // without a reload.
      try { await useSpaceStore.getState().reloadDmsForOrigin(''); } catch { /* non-fatal */ }
      addToast(t('settings:account.detached.reattached', { username: homeConnection.username }), 'success', 3000);
    } catch (err) {
      setReattachError(err instanceof Error ? describeError(err) : t('settings:account.detached.reattachFailed'));
    } finally {
      setReattaching(false);
      setReattachArmed(false);
    }
  };

  if (!user) return null;

  const canEditUsername = !user.homeInstance;
  const normalizedUsername = username.trim().toLowerCase();
  const effectiveDisplayName = displayName.trim() || normalizedUsername || user.username;
  const effectiveAccent = accentColor;
  const effectiveAvatarColor = avatarColorState;

  // Change detection
  const hasChanges =
    (canEditUsername && normalizedUsername !== user.username) ||
    displayName !== (user.displayName ?? '') ||
    customStatus !== (user.customStatus ?? '') ||
    status !== savedStatus ||
    bio !== (user.bio ?? '') ||
    accentColor !== (user.accentColor ?? null) ||
    avatarColorState !== (user.avatarColor ?? null) ||
    avatarFilename !== null ||
    bannerFilename !== null;

  // Compute banner display
  const currentBannerUrl = user.banner
    ? (user.banner.startsWith('http') ? user.banner : api.uploads.url(user.banner))
    : null;
  const displayBannerSrc = sanitizeImageSrc(bannerPreview ?? (bannerFilename === '' ? null : currentBannerUrl)) ?? null;

  // Compute avatar display
  const currentAvatarSrc = user.avatar
    ? (user.avatar.startsWith('http') ? user.avatar : api.uploads.url(user.avatar))
    : null;
  const displayAvatarSrc = sanitizeImageSrc(avatarPreview ?? (avatarFilename === '' ? null : currentAvatarSrc)) ?? null;

  // Banner fallback: accent gradient or avatar gradient (alpha baked into gradient colors)
  const bannerFallback = effectiveAccent
    ? mutedGradient(effectiveAccent, adjustColor(effectiveAccent, -40))
    : (() => {
        const g = getAvatarGradient(user.homeUserId ?? user.id, effectiveDisplayName, effectiveAvatarColor);
        return mutedGradient(g.from, g.to);
      })();

  // ── File selection handlers ──
  const handleAvatarSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (avatarInputRef.current) avatarInputRef.current.value = '';
    if (!file) return;
    const directKind = await detectDirectProfileMedia(file);
    if (directKind) {
      await handleAvatarCropComplete(normalizeProfileUploadFile(file, directKind), directKind === 'jxl');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => setAvatarCropSrc(reader.result as string);
    reader.readAsDataURL(file);
  };

  const handleBannerSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (bannerInputRef.current) bannerInputRef.current.value = '';
    if (!file) return;
    const directKind = await detectDirectProfileMedia(file);
    if (directKind) {
      await handleBannerCropComplete(normalizeProfileUploadFile(file, directKind), directKind === 'jxl');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => setBannerCropSrc(reader.result as string);
    reader.readAsDataURL(file);
  };

  // ── Crop complete handlers ──
  const handleAvatarCropComplete = async (blob: Blob, switchPreviewToServerUrl = false) => {
    if (avatarPreview?.startsWith('blob:')) URL.revokeObjectURL(avatarPreview);
    const previewUrl = URL.createObjectURL(blob);
    setAvatarPreview(previewUrl);
    setAvatarCropSrc(null);
    const file = fileFromProfileBlob(blob, 'avatar');
    setUploadingAvatar(true);
    try {
      const tid = await useTransferStore.getState().startUpload(file, { tray: false });
      const { filename } = await waitForTransferAttachment(tid);
      setAvatarFilename(filename);
      if (switchPreviewToServerUrl) {
        URL.revokeObjectURL(previewUrl);
        setAvatarPreview(api.uploads.url(filename));
      }
    } catch {
      setError(t('settings:account.profile.avatar.uploadFailed'));
      setAvatarPreview(null);
      URL.revokeObjectURL(previewUrl);
    } finally {
      setUploadingAvatar(false);
    }
  };

  const handleBannerCropComplete = async (blob: Blob, switchPreviewToServerUrl = false) => {
    if (bannerPreview?.startsWith('blob:')) URL.revokeObjectURL(bannerPreview);
    const previewUrl = URL.createObjectURL(blob);
    setBannerPreview(previewUrl);
    setBannerCropSrc(null);
    const file = fileFromProfileBlob(blob, 'banner');
    setUploadingBanner(true);
    try {
      const tid = await useTransferStore.getState().startUpload(file, { tray: false });
      const { filename } = await waitForTransferAttachment(tid);
      setBannerFilename(filename);
      if (switchPreviewToServerUrl) {
        URL.revokeObjectURL(previewUrl);
        setBannerPreview(api.uploads.url(filename));
      }
    } catch {
      setError(t('settings:account.profile.banner.uploadFailed'));
      setBannerPreview(null);
      URL.revokeObjectURL(previewUrl);
    } finally {
      setUploadingBanner(false);
    }
  };

  const handleRemoveAvatar = () => {
    if (avatarPreview?.startsWith('blob:')) URL.revokeObjectURL(avatarPreview);
    setAvatarPreview(null);
    setAvatarFilename('');
  };

  const handleToggleOidcAvatarSync = async (enabled: boolean) => {
    if (!oidcStatus || savingOidcSync) return;
    const prev = oidcStatus.syncAvatarEnabled;
    setOidcStatus({ ...oidcStatus, syncAvatarEnabled: enabled });
    setSavingOidcSync(true);
    try {
      const updated = await api.users.update({ oidcAvatarSyncEnabled: enabled });
      setUser(updated);
      addToast(
        t(
          enabled
            ? 'settings:account.profile.avatar.oidcSync.enabledToast'
            : 'settings:account.profile.avatar.oidcSync.disabledToast',
          { provider: oidcStatus.providerName },
        ),
        'success',
        2200,
      );
    } catch (err) {
      setOidcStatus((cur) => (cur ? { ...cur, syncAvatarEnabled: prev } : cur));
      addToast(
        err instanceof Error
          ? describeError(err)
          : t('settings:account.save.failed'),
        'warning',
        3000,
      );
    } finally {
      setSavingOidcSync(false);
    }
  };

  const handleSyncOidcAvatarNow = async () => {
    if (!oidcStatus || syncingOidcAvatar) return;
    setSyncingOidcAvatar(true);
    try {
      const res = await api.users.syncOidcAvatar();
      if (res.user) {
        setUser(res.user);
      }
      if (res.updated) {
        if (avatarPreview?.startsWith('blob:')) URL.revokeObjectURL(avatarPreview);
        setAvatarPreview(null);
        setAvatarFilename(null);
        addToast(
          t('settings:account.profile.avatar.oidcSync.updated', { provider: oidcStatus.providerName }),
          'success',
          2400,
        );
      } else if (res.synced && res.reason === 'unchanged') {
        addToast(
          t('settings:account.profile.avatar.oidcSync.unchanged', { provider: oidcStatus.providerName }),
          'info',
          2400,
        );
      } else if (res.reason === 'auth_required') {
        addToast(
          t('settings:account.profile.avatar.oidcSync.reauthRequired', { provider: oidcStatus.providerName }),
          'warning',
          3600,
        );
      } else if (res.reason === 'no_source') {
        addToast(
          t('settings:account.profile.avatar.oidcSync.noSource', { provider: oidcStatus.providerName }),
          'warning',
          3000,
        );
      } else {
        addToast(
          t('settings:account.profile.avatar.oidcSync.failed', { provider: oidcStatus.providerName }),
          'warning',
          3000,
        );
      }
    } catch (err) {
      addToast(
        err instanceof Error
          ? describeError(err)
          : t('settings:account.profile.avatar.oidcSync.failed', { provider: oidcStatus.providerName }),
        'warning',
        3000,
      );
    } finally {
      setSyncingOidcAvatar(false);
    }
  };

  const handleRemoveBanner = () => {
    if (bannerPreview?.startsWith('blob:')) URL.revokeObjectURL(bannerPreview);
    setBannerPreview(null);
    setBannerFilename('');
  };

  const handleSave = async () => {
    setError('');
    setIsLoading(true);
    try {
      const updates: Record<string, string | undefined> = {};
      if (canEditUsername && normalizedUsername !== user.username) updates.username = normalizedUsername;
      if (displayName !== (user.displayName ?? '')) updates.displayName = displayName.trim();
      if (customStatus !== (user.customStatus ?? '')) updates.customStatus = customStatus.trim();
      if (status !== savedStatus) updates.status = status;
      if (bio !== (user.bio ?? '')) updates.bio = bio.trim();
      if (accentColor !== (user.accentColor ?? null)) updates.accentColor = accentColor ?? '';
      if (avatarColorState !== (user.avatarColor ?? null)) updates.avatarColor = avatarColorState ?? '';
      if (avatarFilename !== null) updates.avatar = avatarFilename;
      if (bannerFilename !== null) updates.banner = bannerFilename;

      await updateProfile(updates as Parameters<typeof updateProfile>[0]);
      addToast(t('settings:account.save.updated'), 'success', 2000);
    } catch (err) {
      setError(err instanceof Error ? describeError(err) : t('settings:account.save.failed'));
    } finally {
      setIsLoading(false);
    }
  };

  const handleChangePassword = async () => {
    setPasswordError('');

    if (newPassword.length < PASSWORD_MIN_LENGTH) {
      setPasswordError(t('settings:account.password.tooShort', { min: PASSWORD_MIN_LENGTH }));
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setPasswordError(t('settings:account.password.mismatch'));
      return;
    }

    setPasswordLoading(true);
    try {
      await changePassword(currentPassword, newPassword);
      addToast(t('settings:account.password.changed'), 'success', 2000);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmNewPassword('');
    } catch (err) {
      setPasswordError(err instanceof Error ? describeError(err) : t('settings:account.password.changeFailed'));
    } finally {
      setPasswordLoading(false);
    }
  };

  const handleReset = () => {
    setUsername(user.username ?? '');
    setDisplayName(user.displayName ?? '');
    setCustomStatus(user.customStatus ?? '');
    setStatus(savedStatus);
    setBio(user.bio ?? '');
    setAccentColor(user.accentColor ?? null);
    setAvatarColorState(user.avatarColor ?? null);
    setCustomHex(user.accentColor ?? '');
    if (avatarPreview?.startsWith('blob:')) URL.revokeObjectURL(avatarPreview);
    if (bannerPreview?.startsWith('blob:')) URL.revokeObjectURL(bannerPreview);
    setAvatarPreview(null);
    setAvatarFilename(null);
    setBannerPreview(null);
    setBannerFilename(null);
    setError('');
  };

  return (
    <div className="space-y-5">
      <h2 className="text-lg font-semibold text-txt-primary mb-6">{t('settings:account.title')}</h2>
      {formerHome && (
        <div className="rounded-lg bg-accent-amber/10 border border-accent-amber/25 px-3.5 py-3 text-xs text-txt-secondary leading-relaxed mb-4">
          <span className="font-medium text-txt-primary">{t('settings:account.detached.notice')}</span>{' '}
          {t('settings:account.detached.explanation', { homeInstance: formerHome })}
          {homeConnection && (
            <>
              {' '}{t('settings:account.detached.reattachHint', { username: homeConnection.username, homeInstance: formerHome })}
              <button
                type="button"
                onClick={handleReattach}
                disabled={reattaching}
                className="mt-2 block rounded-md bg-accent-amber/20 hover:bg-accent-amber/30 disabled:opacity-50 text-txt-primary px-3 py-1.5 text-xs font-medium transition-colors"
              >
                {reattaching
                  ? t('settings:account.detached.reattaching')
                  : reattachArmed
                    ? t('settings:account.detached.reattachConfirm', { username: homeConnection.username })
                    : t('settings:account.detached.reattachButton', { homeInstance: formerHome })}
              </button>
              {reattachError && <div className="mt-1.5 text-accent-rose">{reattachError}</div>}
            </>
          )}
        </div>
      )}
      {/* ── Profile Customization ── */}
      <div>
        <div className="text-[11px] font-semibold text-txt-tertiary uppercase tracking-wider mb-1.5">
          {t('settings:account.profile.sectionTitle')}
        </div>

        {/* Live Preview Card */}
        <div className="rounded-lg overflow-hidden border border-white/[0.06] mb-4 bg-surface-channel">
          {/* Banner area */}
          <div
            className="h-[80px]"
            style={displayBannerSrc
              ? { backgroundImage: `url("${displayBannerSrc}")`, backgroundSize: 'cover', backgroundPosition: 'center' }
              : { background: bannerFallback }
            }
          />
          {/* Avatar + info */}
          <div className="px-4 pb-3">
            <Avatar
              src={displayAvatarSrc}
              name={effectiveDisplayName}
              size={56}
              userId={user.homeUserId ?? user.id}
              user={{ ...user, avatarColor: effectiveAvatarColor } as User}
              ring={{ width: 4, color: 'var(--color-surface-channel, #1e1e2a)' }}
              className="mt-[-32px] mb-2"
            />
            <div
              className="font-semibold text-[15px] leading-tight text-txt-primary"
            >
              {effectiveDisplayName}
            </div>
            <div className="text-[12px] text-txt-tertiary">@{normalizedUsername || user.username}</div>
            {bio.trim() && (
              <div className="text-[12px] text-txt-secondary mt-1.5 whitespace-pre-wrap break-words line-clamp-3">
                {bio.trim()}
              </div>
            )}
          </div>
        </div>

        {/* Upload controls */}
        <div className="rounded-lg bg-white/[0.03] border border-white/[0.04] p-3.5 space-y-4">
          {/* Avatar upload */}
          <div>
            <label className="block text-xs text-txt-secondary mb-1.5">{t('settings:account.profile.avatar.label')}</label>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => avatarInputRef.current?.click()}
                  disabled={uploadingAvatar}
                  className="relative group"
                >
                  <div className="w-[64px] h-[64px] rounded-full overflow-hidden">
                    {displayAvatarSrc ? (
                      <img src={displayAvatarSrc} alt={t('settings:account.profile.avatar.alt')} className="w-full h-full object-cover" />
                    ) : (
                      <Avatar
                        src={null}
                        name={effectiveDisplayName}
                        size={64}
                        userId={user.homeUserId ?? user.id}
                        user={{ ...user, avatarColor: effectiveAvatarColor } as User}
                      />
                    )}
                  </div>
                  <div className="absolute inset-0 rounded-full bg-black/50 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
                    <svg className="w-5 h-5 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M3 9a2 2 0 012-2h.93a2 2 0 001.664-.89l.812-1.22A2 2 0 0110.07 4h3.86a2 2 0 011.664.89l.812 1.22A2 2 0 0018.07 7H19a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V9z" />
                      <path strokeLinecap="round" strokeLinejoin="round" d="M15 13a3 3 0 11-6 0 3 3 0 016 0z" />
                    </svg>
                  </div>
                  {uploadingAvatar && (
                    <div className="absolute inset-0 rounded-full bg-black/60 flex items-center justify-center">
                      <svg className="animate-spin w-5 h-5 text-white" viewBox="0 0 24 24" fill="none">
                        <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                        <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                      </svg>
                    </div>
                  )}
                </button>
                <div className="flex flex-col gap-1">
                  <button
                    type="button"
                    onClick={() => avatarInputRef.current?.click()}
                    disabled={uploadingAvatar}
                    className="text-xs text-accent-primary hover:underline text-left"
                  >
                    {t('settings:account.profile.avatar.change')}
                  </button>
                  {(displayAvatarSrc || user.avatar) && avatarFilename !== '' && (
                    <button
                      type="button"
                      onClick={handleRemoveAvatar}
                      className="text-xs text-txt-danger hover:underline text-left"
                    >
                      {t('common:actions.remove')}
                    </button>
                  )}
                </div>
              </div>

              {oidcStatus?.linked && (
                <div className="flex flex-wrap items-center gap-3 rounded-lg bg-white/[0.03] border border-white/[0.06] px-3 py-2">
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-txt-primary">
                      {t('settings:account.profile.avatar.oidcSync.label', { provider: oidcStatus.providerName })}
                    </div>
                    <div className="text-[11px] text-txt-tertiary">
                      {oidcStatus.syncAvatarEnabled
                        ? t('settings:account.profile.avatar.oidcSync.enabledHint')
                        : t('settings:account.profile.avatar.oidcSync.disabledHint')}
                    </div>
                  </div>
                  <Toggle
                    enabled={oidcStatus.syncAvatarEnabled}
                    disabled={savingOidcSync || syncingOidcAvatar}
                    ariaLabel={t('settings:account.profile.avatar.oidcSync.label', { provider: oidcStatus.providerName })}
                    onChange={(enabled) => void handleToggleOidcAvatarSync(enabled)}
                  />
                  <button
                    type="button"
                    onClick={() => void handleSyncOidcAvatarNow()}
                    disabled={syncingOidcAvatar || uploadingAvatar}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium bg-surface-elevated hover:bg-interactive-hover border border-border-soft text-txt-primary disabled:opacity-50 transition-colors shrink-0 cursor-pointer"
                  >
                    <svg
                      className={`w-3.5 h-3.5 ${syncingOidcAvatar ? 'animate-spin' : ''}`}
                      fill="none"
                      viewBox="0 0 24 24"
                      stroke="currentColor"
                      strokeWidth={2}
                      aria-hidden="true"
                    >
                      <path strokeLinecap="round" strokeLinejoin="round" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                    </svg>
                    {syncingOidcAvatar
                      ? t('settings:account.profile.avatar.oidcSync.syncing')
                      : t('settings:account.profile.avatar.oidcSync.syncNow')}
                  </button>
                </div>
              )}
            </div>
            <input
              ref={avatarInputRef}
              type="file"
              accept={PROFILE_IMAGE_ACCEPT}
              onChange={handleAvatarSelect}
              className="hidden"
            />
          </div>

          {/* Banner upload */}
          <div>
            <label className="block text-xs text-txt-secondary mb-1.5">{t('settings:account.profile.banner.label')}</label>
            <button
              type="button"
              onClick={() => bannerInputRef.current?.click()}
              disabled={uploadingBanner}
              className="relative group w-full h-[72px] rounded-lg overflow-hidden border border-white/[0.06]"
            >
              <div
                className="w-full h-full"
                style={displayBannerSrc
                  ? { backgroundImage: `url("${displayBannerSrc}")`, backgroundSize: 'cover', backgroundPosition: 'center' }
                  : { background: mutedGradient(
                      effectiveAccent ?? getAvatarGradient(user.homeUserId ?? user.id, effectiveDisplayName, effectiveAvatarColor).from,
                      effectiveAccent ? adjustColor(effectiveAccent, -40) : getAvatarGradient(user.homeUserId ?? user.id, effectiveDisplayName, effectiveAvatarColor).to,
                      0.5
                    ) }
                }
              />
              <div className="absolute inset-0 bg-black/40 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
                <svg className="w-5 h-5 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M3 9a2 2 0 012-2h.93a2 2 0 001.664-.89l.812-1.22A2 2 0 0110.07 4h3.86a2 2 0 011.664.89l.812 1.22A2 2 0 0018.07 7H19a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V9z" />
                  <path strokeLinecap="round" strokeLinejoin="round" d="M15 13a3 3 0 11-6 0 3 3 0 016 0z" />
                </svg>
              </div>
              {uploadingBanner && (
                <div className="absolute inset-0 bg-black/60 flex items-center justify-center">
                  <svg className="animate-spin w-5 h-5 text-white" viewBox="0 0 24 24" fill="none">
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                  </svg>
                </div>
              )}
            </button>
            <div className="flex gap-2 mt-1">
              <button
                type="button"
                onClick={() => bannerInputRef.current?.click()}
                disabled={uploadingBanner}
                className="text-xs text-accent-primary hover:underline"
              >
                {t('settings:account.profile.banner.change')}
              </button>
              {(displayBannerSrc || user.banner) && bannerFilename !== '' && (
                <button
                  type="button"
                  onClick={handleRemoveBanner}
                  className="text-xs text-txt-danger hover:underline"
                >
                  {t('common:actions.remove')}
                </button>
              )}
            </div>
            <input
              ref={bannerInputRef}
              type="file"
              accept={PROFILE_IMAGE_ACCEPT}
              onChange={handleBannerSelect}
              className="hidden"
            />
          </div>

          {/* Avatar Color */}
          <div>
            <label className="block text-xs text-txt-secondary mb-1.5">{t('settings:account.profile.avatarColor.label')}</label>
            <div className="flex gap-2">
              {AVATAR_COLORS.map((key) => {
                const entry = AVATAR_GRADIENT_MAP[key];
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setAvatarColorState(key)}
                    className="w-7 h-7 rounded-full border-2 transition-all hover:scale-110"
                    style={{
                      background: entry.gradient,
                      borderColor: avatarColorState === key ? 'white' : 'transparent',
                      boxShadow: avatarColorState === key ? `0 0 0 2px ${entry.glow}40` : 'none',
                    }}
                    title={t(`common:colors.${key}`)}
                    aria-label={t(`common:colors.${key}`)}
                  />
                );
              })}
            </div>
          </div>

          {/* Banner Color */}
          <div>
            <label className="block text-xs text-txt-secondary mb-1.5">{t('settings:account.profile.bannerColor.label')}</label>
            <div className="grid grid-cols-7 gap-1.5 mb-2">
              {[0, 1, 2].map((row) =>
                BANNER_COLOR_PRESETS.map((family) => {
                  const color = family[row]!;
                  return (
                    <button
                      key={color}
                      type="button"
                      onClick={() => { setAccentColor(color); setCustomHex(color); }}
                      className="w-7 h-7 rounded-full border-2 transition-all hover:scale-110"
                      style={{
                        backgroundColor: color,
                        borderColor: accentColor === color ? 'white' : 'transparent',
                        boxShadow: accentColor === color ? `0 0 0 2px ${color}40` : 'none',
                      }}
                      title={color}
                    />
                  );
                })
              )}
            </div>
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={customHex}
                onChange={(e) => {
                  const val = e.target.value;
                  setCustomHex(val);
                  if (/^#[0-9a-fA-F]{6}$/.test(val)) {
                    setAccentColor(val);
                  }
                }}
                placeholder={t('settings:account.profile.bannerColor.hexPlaceholder')}
                className="input-standard w-24 px-2 py-1.5 text-xs font-mono"
                maxLength={7}
              />
              {accentColor && (
                <div
                  className="w-6 h-6 rounded-full border border-white/10 flex-shrink-0"
                  style={{ backgroundColor: accentColor }}
                />
              )}
              {accentColor && (
                <button
                  type="button"
                  onClick={() => { setAccentColor(null); setCustomHex(''); }}
                  className="text-xs text-txt-tertiary hover:text-txt-secondary transition-colors"
                >
                  {t('common:actions.clear')}
                </button>
              )}
            </div>
          </div>

          {/* Bio */}
          <div>
            <label className="block text-xs text-txt-secondary mb-1.5">{t('settings:account.profile.bio.label')}</label>
            <div className="relative">
              <textarea
                value={bio}
                onChange={(e) => {
                  if (e.target.value.length <= BIO_MAX_LENGTH) setBio(e.target.value);
                }}
                rows={3}
                placeholder={t('settings:account.profile.bio.placeholder')}
                className="input-standard w-full resize-none"
                maxLength={BIO_MAX_LENGTH}
              />
              <span className="absolute bottom-2 right-2 text-[10px] text-txt-tertiary">
                {t('settings:account.profile.bio.counter', { used: bio.length, max: BIO_MAX_LENGTH })}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* ── Account ── */}
      <div>
        <div className="text-[11px] font-semibold text-txt-tertiary uppercase tracking-wider mb-1.5">{t('settings:account.details.sectionTitle')}</div>
        <div className="rounded-lg bg-white/[0.03] border border-white/[0.04] p-3.5 space-y-4">
          <div>
            <label className="block text-xs text-txt-secondary mb-1.5">{t('settings:account.details.status.label')}</label>
            <select
              value={status}
              onChange={(e) => setStatus(e.target.value as ChosenUserStatus)}
              className="input-standard w-full appearance-none"
            >
              <option value="online">{t('common:states.online')}</option>
              <option value="idle">{t('common:states.idle')}</option>
              <option value="dnd">{t('common:states.doNotDisturb')}</option>
            </select>
          </div>

          {canEditUsername && (
            <div>
              <label className="block text-xs text-txt-secondary mb-1.5">{t('common:labels.username')}</label>
              <div className="relative">
                <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-xs text-txt-tertiary">@</span>
                <input
                  type="text"
                  value={username}
                  onChange={(e) => setUsername(e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, ''))}
                  maxLength={32}
                  autoComplete="username"
                  className="input-standard w-full pl-7"
                />
              </div>
              <p className="mt-1 text-[11px] text-txt-tertiary">
                {t('settings:account.details.username.hint')}
              </p>
            </div>
          )}

          <div>
            <label className="block text-xs text-txt-secondary mb-1.5">{t('common:labels.displayName')}</label>
            <input
              type="text"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              className="input-standard w-full"
            />
          </div>

          <div>
            <label className="block text-xs text-txt-secondary mb-1.5">{t('settings:account.details.customStatus.label')}</label>
            <input
              type="text"
              value={customStatus}
              onChange={(e) => setCustomStatus(e.target.value)}
              className="input-standard w-full"
              placeholder={t('settings:account.details.customStatus.placeholder')}
            />
          </div>
        </div>
      </div>

      {/* ── Password ── */}
      <div>
        <div className="text-[11px] font-semibold text-txt-tertiary uppercase tracking-wider mb-1.5">{t('common:labels.password')}</div>
        <form onSubmit={(e) => { e.preventDefault(); handleChangePassword(); }} className="rounded-lg bg-white/[0.03] border border-white/[0.04] p-3.5 space-y-3">
          <input type="text" autoComplete="username" value={user.username} readOnly tabIndex={-1} className="sr-only" />
          <div>
            <label className="block text-xs text-txt-secondary mb-1.5">{t('settings:account.password.current.label')}</label>
            <div className="relative">
              <input
                type={showCurrentPassword ? 'text' : 'password'}
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                className="input-standard w-full pr-10"
                placeholder={t('settings:account.password.current.placeholder')}
                autoComplete="current-password"
              />
              <button
                type="button"
                onClick={() => setShowCurrentPassword(!showCurrentPassword)}
                aria-label={showCurrentPassword ? t('settings:account.password.hide') : t('settings:account.password.show')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-txt-tertiary hover:text-txt-secondary transition-colors"
              >
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  {showCurrentPassword ? (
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
          </div>
          <div>
            <label className="block text-xs text-txt-secondary mb-1.5">{t('settings:account.password.new.label')}</label>
            <div className="relative">
              <input
                type={showNewPassword ? 'text' : 'password'}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="input-standard w-full pr-10"
                placeholder={t('settings:account.password.new.placeholder', { min: PASSWORD_MIN_LENGTH })}
                autoComplete="new-password"
              />
              <button
                type="button"
                onClick={() => setShowNewPassword(!showNewPassword)}
                aria-label={showNewPassword ? t('settings:account.password.hide') : t('settings:account.password.show')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-txt-tertiary hover:text-txt-secondary transition-colors"
              >
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  {showNewPassword ? (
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
          </div>
          <div>
            <label className="block text-xs text-txt-secondary mb-1.5">{t('settings:account.password.confirm.label')}</label>
            <input
              type="password"
              value={confirmNewPassword}
              onChange={(e) => setConfirmNewPassword(e.target.value)}
              className="input-standard w-full"
              placeholder={t('settings:account.password.confirm.placeholder')}
              autoComplete="new-password"
            />
          </div>

          {passwordError && (
            <div className="p-2 bg-accent-rose/10 border border-accent-rose/30 rounded text-txt-danger text-xs">{passwordError}</div>
          )}
          <button
            type="submit"
            disabled={passwordLoading || !currentPassword || !newPassword || !confirmNewPassword}
            className="px-4 py-2 bg-accent-primary hover:bg-accent-primary/80 text-white text-sm font-medium rounded-lg transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {passwordLoading ? t('settings:account.password.submitting') : t('settings:account.password.submit')}
          </button>
        </form>
      </div>

      {/* ── Danger Zone ── */}
      <div>
        <div className="text-[11px] font-semibold text-txt-tertiary uppercase tracking-wider mb-1.5">{t('common:labels.dangerZone')}</div>
        <div className="rounded-lg bg-accent-rose/5 border border-accent-rose/20 p-3.5">
          <p className="text-sm text-txt-secondary mb-3">
            {t('settings:account.danger.description')}
          </p>
          <button
            onClick={() => setShowDeleteModal(true)}
            className="px-4 py-2 bg-accent-rose hover:bg-accent-rose/80 text-white text-sm font-medium rounded-lg transition-colors"
          >
            {t('settings:account.danger.deleteButton')}
          </button>
        </div>
      </div>

      {error && (
        <div className="p-2 bg-accent-rose/10 border border-accent-rose/30 rounded text-txt-danger text-sm">{error}</div>
      )}

      {hasChanges && (
        <div className="sticky bottom-0 z-10 pointer-events-none">
          <div className="flex justify-center pt-3 pb-1">
            <div className="glass-bubble rounded-full px-4 py-2 flex items-center gap-2 animate-slide-up pointer-events-auto">
              <button
                onClick={handleReset}
                className="px-3 py-1 text-sm text-txt-tertiary hover:text-txt-secondary transition-colors"
              >
                {t('common:actions.reset')}
              </button>
              <button
                onClick={handleSave}
                disabled={isLoading || uploadingAvatar || uploadingBanner}
                className="px-3 py-1.5 bg-accent-primary hover:bg-accent-primary/80 text-white text-sm font-medium rounded-full transition-colors disabled:opacity-50"
              >
                {isLoading ? t('common:states.saving') : t('common:actions.save')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Crop Modals */}
      <ImageCropModal
        isOpen={avatarCropSrc !== null}
        onClose={() => setAvatarCropSrc(null)}
        imageSrc={avatarCropSrc ?? ''}
        onCropComplete={(blob) => void handleAvatarCropComplete(blob)}
        title={t('settings:account.profile.avatar.cropTitle')}
        cropShape="round"
        aspectRatio={1}
        maxOutputDimension={1024}
      />
      <ImageCropModal
        isOpen={bannerCropSrc !== null}
        onClose={() => setBannerCropSrc(null)}
        imageSrc={bannerCropSrc ?? ''}
        onCropComplete={(blob) => void handleBannerCropComplete(blob)}
        title={t('settings:account.profile.banner.cropTitle')}
        cropShape="rect"
        aspectRatio={3}
        maxOutputDimension={1920}
      />

      <DeleteAccountModal
        isOpen={showDeleteModal}
        onClose={() => setShowDeleteModal(false)}
      />
    </div>
  );
}
