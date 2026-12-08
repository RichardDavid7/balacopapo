import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { User } from '@backspace/shared';
import { useAuthStore } from '../../../stores/authStore';
import { useActivityStore } from '../../../stores/activityStore';
import { useManualPresenceStore } from '../../../stores/manualPresenceStore';

const updateUserMock = vi.hoisted(() => vi.fn());

vi.mock('../../../api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../api/client')>();
  return {
    ...actual,
    api: {
      ...actual.api,
      users: {
        ...actual.api.users,
        update: updateUserMock,
      },
    },
  };
});

import { PrivacyPanel } from './PrivacyPanel';

function makeSelfUser(overrides: Partial<User> = {}): User {
  return {
    id: 'self-1',
    username: 'alice',
    displayName: 'Alice',
    avatar: null,
    banner: null,
    accentColor: null,
    avatarColor: null,
    bio: null,
    status: 'online',
    customStatus: null,
    isAdmin: false,
    discoverable: true,
    showActivity: true,
    showActivityDetails: true,
    createdAt: 0,
    homeInstance: null,
    homeUserId: null,
    replicatedInstances: [],
    ...overrides,
  };
}

beforeEach(() => {
  updateUserMock.mockReset();
  useActivityStore.getState().reset();
  useManualPresenceStore.setState({
    detectedActivities: [],
    detectedActivity: null,
    manual: null,
    lastfmActivity: null,
    gameOrder: [],
    hiddenGameNames: [],
    gameAliases: {},
    manualBindings: [],
  });
  useAuthStore.setState({ user: makeSelfUser() });
});

afterEach(() => {
  cleanup();
  useActivityStore.getState().reset();
  useAuthStore.setState({ user: null });
});

describe('PrivacyPanel', () => {
  it('renders Share Activity Status and Show extra match & activity details toggles and hides extra details toggle when showActivity is off', () => {
    render(<PrivacyPanel />);

    expect(screen.getByText('Share Activity Status')).toBeInTheDocument();
    expect(screen.getByText('Show extra match & activity details')).toBeInTheDocument();

    const switches = screen.getAllByRole('switch');
    // Discovery, Share Activity Status, Show extra match & activity details
    expect(switches).toHaveLength(3);
    expect(switches[1]).toHaveAttribute('aria-checked', 'true');
    expect(switches[2]).toHaveAttribute('aria-checked', 'true');

    act(() => {
      useActivityStore.setState({ showActivity: false });
    });
    cleanup();
    render(<PrivacyPanel />);
    expect(screen.queryByText('Show extra match & activity details')).not.toBeInTheDocument();
  });

  it('toggling Show extra match & activity details OFF calls api.users.update and updates activityStore & authStore', async () => {
    const updatedUser = makeSelfUser({ showActivityDetails: false });
    updateUserMock.mockResolvedValueOnce(updatedUser);

    render(<PrivacyPanel />);
    const switches = screen.getAllByRole('switch');
    const detailsSwitch = switches[2]!;

    fireEvent.click(detailsSwitch);

    await waitFor(() => {
      expect(updateUserMock).toHaveBeenCalledWith({ showActivityDetails: false });
    });
    expect(useActivityStore.getState().showActivityDetails).toBe(false);
    expect(useAuthStore.getState().user?.showActivityDetails).toBe(false);
  });

  it('rolls back showActivityDetails when api.users.update fails', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    updateUserMock.mockRejectedValueOnce(new Error('network error'));

    render(<PrivacyPanel />);
    const switches = screen.getAllByRole('switch');
    fireEvent.click(switches[2]!);

    await waitFor(() => {
      expect(updateUserMock).toHaveBeenCalledWith({ showActivityDetails: false });
    });
    expect(useActivityStore.getState().showActivityDetails).toBe(true);
    errSpy.mockRestore();
  });
});
