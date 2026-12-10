import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import type { User, UserOidcStatusResponse, SyncOidcAvatarResponse } from '@backspace/shared';

let currentUser: User | null = null;
const noop = vi.fn();
const addToastMock = vi.fn();
const setUserMock = vi.fn();
const getOidcStatusMock = vi.fn<() => Promise<UserOidcStatusResponse>>();
const updateUserMock = vi.fn();
const syncOidcAvatarMock = vi.fn<() => Promise<SyncOidcAvatarResponse>>();

interface AuthState {
  user: User | null;
  updateProfile: (...args: unknown[]) => unknown;
  changePassword: (...args: unknown[]) => unknown;
  setUser: (user: User) => void;
}

vi.mock('../../../stores/authStore', async () => {
  const { myChosenStatus } = await vi.importActual<typeof import('../../../utils/selfStatus')>('../../../utils/selfStatus');
  return {
    selectMyChosenStatus: (s: { user: User | null }) => myChosenStatus(s.user, null),
    useAuthStore: Object.assign(
      (selector: (s: AuthState) => unknown) =>
        selector({ user: currentUser, updateProfile: noop, changePassword: noop, setUser: setUserMock }),
      {
        getState: (): AuthState => ({ user: currentUser, updateProfile: noop, changePassword: noop, setUser: setUserMock }),
        setState: vi.fn(),
        subscribe: vi.fn(),
      },
    ),
  };
});

vi.mock('../../../stores/uiStore', () => ({
  useUIStore: Object.assign(
    (selector: (s: { addToast: (...args: unknown[]) => void }) => unknown) =>
      selector({ addToast: addToastMock }),
    { getState: () => ({ addToast: addToastMock }), setState: vi.fn(), subscribe: vi.fn() },
  ),
}));

vi.mock('../../../stores/instanceStore', () => ({
  useInstanceStore: Object.assign(
    (selector: (s: { instances: unknown[] }) => unknown) => selector({ instances: [] }),
    { getState: () => ({ instances: [] }), setState: vi.fn(), subscribe: vi.fn() },
  ),
}));

vi.mock('../../../stores/transferStore', () => ({
  useTransferStore: Object.assign(
    (selector: (s: unknown) => unknown) => selector({}),
    { getState: () => ({ startUpload: noop, transfers: new Map() }), setState: vi.fn(), subscribe: vi.fn() },
  ),
}));

vi.mock('../../../stores/spaceStore', () => ({
  useSpaceStore: Object.assign(
    (selector: (s: unknown) => unknown) => selector({ reloadDmsForOrigin: noop }),
    { getState: () => ({ reloadDmsForOrigin: noop }), setState: vi.fn(), subscribe: vi.fn() },
  ),
}));

vi.mock('../../../api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../api/client')>();
  return {
    ...actual,
    api: {
      ...actual.api,
      users: {
        ...actual.api.users,
        getOidcStatus: () => getOidcStatusMock(),
        update: (data: unknown) => updateUserMock(data),
        syncOidcAvatar: () => syncOidcAvatarMock(),
      },
    },
  };
});

import { AccountPanel } from './AccountPanel';

function makeUser(overrides: Partial<User> = {}): User {
  return {
    id: 'user-1',
    username: 'alice',
    displayName: 'Alice',
    avatar: 'custom-avatar.webp',
    banner: null,
    accentColor: null,
    avatarColor: 'mint',
    bio: null,
    status: 'online',
    customStatus: null,
    isAdmin: false,
    createdAt: 1_700_000_000_000,
    homeInstance: null,
    homeUserId: null,
    replicatedInstances: [],
    oidcAvatarSyncEnabled: true,
    ...overrides,
  };
}

describe('AccountPanel OIDC avatar sync controls', () => {
  beforeEach(() => {
    cleanup();
    vi.clearAllMocks();
    currentUser = makeUser();
  });

  it('hides OIDC avatar sync controls when account is not linked to OIDC', async () => {
    getOidcStatusMock.mockResolvedValue({
      oidcEnabled: true,
      providerName: 'Pocket ID',
      serverSyncEnabled: true,
      linked: false,
      hasAvatarSource: false,
      syncAvatarEnabled: true,
    });

    render(<AccountPanel />);

    await waitFor(() => {
      expect(getOidcStatusMock).toHaveBeenCalledTimes(1);
    });
    expect(screen.queryByRole('switch', { name: /Pocket ID/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /Sync now/i })).toBeNull();
  });

  it('renders toggle and manual sync button next to avatar upload when linked, and calls APIs', async () => {
    getOidcStatusMock.mockResolvedValue({
      oidcEnabled: true,
      providerName: 'Pocket ID',
      serverSyncEnabled: true,
      linked: true,
      hasAvatarSource: true,
      syncAvatarEnabled: true,
    });
    const updatedAfterToggle = makeUser({ oidcAvatarSyncEnabled: false });
    updateUserMock.mockResolvedValue(updatedAfterToggle);

    const updatedAfterSync = makeUser({ avatar: 'oidc-avatar-user-1-abc123.webp' });
    syncOidcAvatarMock.mockResolvedValue({
      synced: true,
      updated: true,
      user: updatedAfterSync,
    });

    render(<AccountPanel />);

    const toggle = await screen.findByRole('switch', { name: /Sync photo \(Pocket ID\)/i });
    expect(toggle).toHaveAttribute('aria-checked', 'true');

    fireEvent.click(toggle);
    await waitFor(() => {
      expect(updateUserMock).toHaveBeenCalledWith({ oidcAvatarSyncEnabled: false });
    });
    expect(setUserMock).toHaveBeenCalledWith(updatedAfterToggle);
    expect(toggle).toHaveAttribute('aria-checked', 'false');

    const syncButton = screen.getByRole('button', { name: /Sync now/i });
    fireEvent.click(syncButton);
    await waitFor(() => {
      expect(syncOidcAvatarMock).toHaveBeenCalledTimes(1);
    });
    expect(setUserMock).toHaveBeenCalledWith(updatedAfterSync);
    expect(addToastMock).toHaveBeenCalledWith('Avatar synced from Pocket ID', 'success', 2400);
  });
});
