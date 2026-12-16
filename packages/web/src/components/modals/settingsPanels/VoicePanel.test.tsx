import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { User } from '@backspace/shared';
import { VoicePanel } from './VoicePanel';
import { useUIStore } from '../../../stores/uiStore';
import { useVoiceStore } from '../../../stores/voiceStore';
import { useAuthStore } from '../../../stores/authStore';
import { useNotificationPriorityStore } from '../../../stores/notificationPriorityStore';
import { api } from '../../../api/client';

// The device sections drive AudioManager and the media devices, which jsdom
// lacks. They are not what these tests are about.
vi.mock('../../../audio/AudioManager', () => ({
  AudioManager: { getInstance: () => ({}) },
}));
vi.mock('./AudioInputSection', () => ({ AudioInputSection: () => null }));
vi.mock('./AudioOutputSection', () => ({ AudioOutputSection: () => null }));
vi.mock('./VideoSection', () => ({ VideoSection: () => null }));

const PIP_LABEL = 'Show floating window during calls';

beforeEach(() => {
  useVoiceStore.setState({ pipEnabled: true });
});

afterEach(() => {
  cleanup();
  useUIStore.setState({ isMobile: false });
  useNotificationPriorityStore.getState().reset();
  useAuthStore.setState({ user: null });
  vi.restoreAllMocks();
});

describe('VoicePanel floating window setting', () => {
  // The floating window is mounted only by the desktop layout. The mobile
  // Voice settings screen renders this same panel, so the switch would do
  // nothing there.
  it('shows the section on the desktop layout', () => {
    useUIStore.setState({ isMobile: false });
    render(<VoicePanel />);

    expect(screen.getByText('Floating Window')).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: PIP_LABEL })).toBeInTheDocument();
  });

  it('leaves the section out on the mobile layout', () => {
    useUIStore.setState({ isMobile: true });
    render(<VoicePanel />);

    expect(screen.queryByText('Floating Window')).not.toBeInTheDocument();
    expect(screen.queryByRole('switch', { name: PIP_LABEL })).not.toBeInTheDocument();
  });

  it('flips the stored preference when the switch is clicked', () => {
    render(<VoicePanel />);
    const toggle = screen.getByRole('switch', { name: PIP_LABEL });
    expect(toggle).toHaveAttribute('aria-checked', 'true');

    fireEvent.click(toggle);
    expect(useVoiceStore.getState().pipEnabled).toBe(false);
    expect(toggle).toHaveAttribute('aria-checked', 'false');

    fireEvent.click(toggle);
    expect(useVoiceStore.getState().pipEnabled).toBe(true);
  });
});

describe('VoicePanel cross-device notification priority setting', () => {
  it('saves selected notification priority delay via api.users.update and shows active-device status', async () => {
    const baseUser = {
      id: 'me',
      username: 'me',
      displayName: 'Me',
      avatar: null,
      banner: null,
      accentColor: null,
      avatarColor: null,
      bio: null,
      status: 'online',
      customStatus: null,
      isAdmin: false,
      createdAt: 0,
      homeInstance: null,
      homeUserId: null,
      replicatedInstances: [],
      notificationPriorityDelaySeconds: 60,
    } as User;

    useAuthStore.setState({ user: baseUser });
    useNotificationPriorityStore.getState().setPriority('', {
      isPrimary: false,
      delayMs: 60_000,
      primaryClient: 'desktop',
      activeSessions: 2,
    });

    const updateSpy = vi
      .spyOn(api.users, 'update')
      .mockResolvedValue({ ...baseUser, notificationPriorityDelaySeconds: 120 });

    render(<VoicePanel />);

    expect(screen.getByText('Notification Priority')).toBeInTheDocument();
    expect(screen.getByText(/Another device \(Desktop\) is active/)).toBeInTheDocument();

    const radio2m = screen.getByRole('radio', { name: '2 min' });
    fireEvent.click(radio2m);

    await waitFor(() => {
      expect(updateSpy).toHaveBeenCalledWith({ notificationPriorityDelaySeconds: 120 });
    });
    expect(useAuthStore.getState().user?.notificationPriorityDelaySeconds).toBe(120);
  });
});
