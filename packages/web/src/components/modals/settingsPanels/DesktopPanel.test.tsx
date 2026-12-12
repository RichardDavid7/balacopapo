import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { DesktopPanel } from './DesktopPanel';

const store = vi.hoisted(() => ({
  initialize: vi.fn(),
  snapshot: {
    capability: 'external' as 'auto' | 'manual' | 'external',
    dismissedVersion: null as string | null,
    channel: 'stable' as 'stable' | 'alpha' | undefined,
    status: { phase: 'idle' as const },
  },
  currentVersion: '1.0.5',
  checkNow: vi.fn(),
  install: vi.fn(),
  openDownloadPage: vi.fn(),
  setChannel: vi.fn(),
}));

vi.mock('../../../stores/updateStore', () => ({
  useUpdateStore: (selector: (state: typeof store) => unknown) => selector(store),
}));

function installHost(sandboxed: boolean) {
  const isSandboxed = vi.fn().mockResolvedValue(sandboxed);
  const getAutoLaunchSettings = vi.fn().mockResolvedValue({
    openAtLogin: false,
    startMinimized: true,
  });
  Object.defineProperty(window, 'backspace', {
    configurable: true,
    writable: true,
    value: {
      isSandboxed,
      getAutoLaunchSettings,
      setAutoLaunchSettings: vi.fn(),
      clearInstanceUrl: vi.fn(),
    },
  });
  return { isSandboxed, getAutoLaunchSettings };
}

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  Reflect.deleteProperty(window as unknown as Record<string, unknown>, 'backspace');
});

describe('DesktopPanel auto-launch capability', () => {
  it('hides auto-launch controls inside a package sandbox', async () => {
    const host = installHost(true);
    render(<DesktopPanel />);

    await waitFor(() => expect(host.isSandboxed).toHaveBeenCalledOnce());
    expect(screen.queryByText('Start at boot')).not.toBeInTheDocument();
    expect(host.getAutoLaunchSettings).not.toHaveBeenCalled();
  });

  it('shows auto-launch controls when external updates are not caused by a sandbox', async () => {
    const host = installHost(false);
    render(<DesktopPanel />);

    expect(await screen.findByText('Start at boot')).toBeInTheDocument();
    expect(host.getAutoLaunchSettings).toHaveBeenCalledOnce();
  });

  it('switches between stable and alpha update channels and shows stream join/leave overlay option', async () => {
    store.snapshot = {
      capability: 'auto',
      dismissedVersion: null,
      channel: 'stable',
      status: { phase: 'idle' },
    };
    const host = installHost(false);
    (window.backspace as unknown as Record<string, unknown>).setUpdateChannel = vi.fn();

    render(<DesktopPanel />);
    await waitFor(() => expect(host.isSandboxed).toHaveBeenCalledOnce());

    expect(screen.getByText('Show stream viewer join & leave')).toBeInTheDocument();
    expect(screen.getByText('Show playing soundboard effects')).toBeInTheDocument();
    expect(screen.getByText('Compact mode')).toBeInTheDocument();
    expect(screen.getByText('Visual style')).toBeInTheDocument();
    const alphaBtn = screen.getByRole('button', { name: 'Alpha (Early access)' });
    alphaBtn.click();
    expect(store.setChannel).toHaveBeenCalledWith('alpha');

    store.snapshot = {
      capability: 'external',
      dismissedVersion: null,
      channel: 'stable',
      status: { phase: 'idle' },
    };
  });

  it('renders virtual gamepad helper card, launches verified ViGEmBus installer, and rechecks driver status', async () => {
    const getRemoteInputCapability = vi.fn()
      .mockResolvedValueOnce({
        available: true,
        backend: 'win32_sendinput',
        gamepadAvailable: false,
        gamepadBackend: 'none',
        helperBinaryFound: true,
        platform: 'win32',
      })
      .mockResolvedValueOnce({
        available: true,
        backend: 'win32_sendinput',
        gamepadAvailable: true,
        gamepadBackend: 'win32_vigem',
        helperBinaryFound: true,
        platform: 'win32',
      });
    const installVirtualGamepadDriver = vi.fn().mockResolvedValue({ ok: true, launched: true, version: '1.22.0' });
    const openVirtualGamepadDriverPage = vi.fn().mockResolvedValue(undefined);

    installHost(false);
    Object.assign(window.backspace as unknown as Record<string, unknown>, {
      getRemoteInputCapability,
      installVirtualGamepadDriver,
      openVirtualGamepadDriverPage,
    });

    render(<DesktopPanel />);

    expect(await screen.findByText('Remote Control & Virtual Gamepads')).toBeInTheDocument();
    expect(await screen.findByText('Driver required')).toBeInTheDocument();

    const installBtn = screen.getByRole('button', { name: 'Download & install ViGEmBus 1.22.0' });
    installBtn.click();

    await waitFor(() => expect(installVirtualGamepadDriver).toHaveBeenCalledOnce());
    expect(await screen.findByText(/Official installer opened/i)).toBeInTheDocument();

    const recheckBtn = screen.getByRole('button', { name: 'Check again' });
    recheckBtn.click();

    await waitFor(() => expect(getRemoteInputCapability).toHaveBeenCalledWith({ forceRefresh: true }));
    expect(await screen.findByText('Active driver: ViGEmBus')).toBeInTheDocument();
  });
});
