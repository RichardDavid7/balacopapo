import { describe, it, expect } from 'vitest';
import { shouldGrantDesktopPermission, type PermissionDecisionInput } from './permissionPolicy';

function baseInput(overrides: Partial<PermissionDecisionInput> = {}): PermissionDecisionInput {
  return {
    permission: 'media',
    requestingOrigin: 'https://chat.example.com',
    knownInstanceOrigins: new Set(['https://chat.example.com']),
    savedInstanceUrl: 'https://chat.example.com',
    mainWindowUrl: 'https://chat.example.com/channels/1',
    webContentsUrl: 'https://chat.example.com/channels/1',
    isMainWindow: true,
    isBrowserProcessCheck: false,
    ...overrides,
  };
}

describe('shouldGrantDesktopPermission', () => {
  it('grants media, speaker-selection, display-capture and unknown for trusted instance origin', () => {
    for (const permission of ['media', 'speaker-selection', 'display-capture', 'notifications', 'unknown']) {
      expect(shouldGrantDesktopPermission(baseInput({ permission }))).toBe(true);
    }
  });

  it('denies sensitive hardware/location permissions even on trusted origin', () => {
    for (const permission of ['geolocation', 'hid', 'serial', 'usb', 'midi', 'midiSysex', 'openExternal']) {
      expect(shouldGrantDesktopPermission(baseInput({ permission }))).toBe(false);
    }
  });

  it('grants media checks when Electron passes empty, "null", or "about:blank" requestingOrigin', () => {
    expect(
      shouldGrantDesktopPermission(
        baseInput({
          permission: 'media',
          requestingOrigin: 'about:blank',
          securityOrigin: 'https://chat.example.com/',
        }),
      ),
    ).toBe(true);

    expect(
      shouldGrantDesktopPermission(
        baseInput({
          permission: 'media',
          requestingOrigin: 'null',
          securityOrigin: 'https://chat.example.com/',
        }),
      ),
    ).toBe(true);

    expect(
      shouldGrantDesktopPermission(
        baseInput({
          permission: 'media',
          requestingOrigin: '',
          securityOrigin: '',
          requestingUrl: '',
          webContentsUrl: '',
          isMainWindow: false,
          isBrowserProcessCheck: true,
        }),
      ),
    ).toBe(true);

    expect(
      shouldGrantDesktopPermission(
        baseInput({
          permission: 'media',
          requestingOrigin: 'null',
          securityOrigin: null,
          requestingUrl: null,
          webContentsUrl: null,
          isMainWindow: true,
        }),
      ),
    ).toBe(true);
  });

  it('does not fail when savedInstanceUrl is malformed', () => {
    expect(
      shouldGrantDesktopPermission(
        baseInput({
          permission: 'media',
          knownInstanceOrigins: new Set(),
          savedInstanceUrl: 'not-a-valid-url',
          mainWindowUrl: 'https://chat.example.com/app',
        }),
      ),
    ).toBe(true);
  });

  it('grants main window origin after redirect before knownInstanceOrigins syncs', () => {
    expect(
      shouldGrantDesktopPermission(
        baseInput({
          permission: 'speaker-selection',
          requestingOrigin: 'https://app.balacopapo.net',
          knownInstanceOrigins: new Set(),
          savedInstanceUrl: 'http://balacopapo.net',
          mainWindowUrl: '',
          webContentsUrl: 'https://app.balacopapo.net/',
          isMainWindow: true,
        }),
      ),
    ).toBe(true);
  });

  it('grants file:// origins for built-in local pages', () => {
    expect(
      shouldGrantDesktopPermission(
        baseInput({
          permission: 'media',
          requestingOrigin: 'file:///opt/balacopapo/resources/instance-picker.html',
          knownInstanceOrigins: new Set(),
          savedInstanceUrl: null,
          mainWindowUrl: null,
        }),
      ),
    ).toBe(true);
  });

  it('denies untrusted third-party cross-origin frames', () => {
    expect(
      shouldGrantDesktopPermission(
        baseInput({
          permission: 'media',
          requestingOrigin: 'https://evil.example.org',
          securityOrigin: 'https://evil.example.org',
          requestingUrl: 'https://evil.example.org/embed',
          webContentsUrl: 'https://chat.example.com/channels/1',
          isMainWindow: true,
        }),
      ),
    ).toBe(false);
  });

  it('denies non-http(s)/file schemes such as javascript: or data:', () => {
    expect(
      shouldGrantDesktopPermission(
        baseInput({
          permission: 'media',
          requestingOrigin: 'data:text/html,<script></script>',
        }),
      ),
    ).toBe(false);
  });
});
