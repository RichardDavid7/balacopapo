import { create } from 'zustand';

export interface PinnedTileEntry {
  /** Unique key, e.g. `${identity}:stream` or `${identity}:camera` */
  key: string;
  kind: 'stream' | 'camera';
  identity: string;
  userId: string;
  title: string;
}

const CALL_POPOUT_FRAME = 'balacopapo-call-popout';

/** Module-level registry of live child popup Window handles (not serializable in Zustand). */
const popoutWindows = new Map<string, Window>();

export function getPopoutWindow(frameName: string): Window | null {
  const win = popoutWindows.get(frameName);
  if (!win || win.closed) {
    popoutWindows.delete(frameName);
    return null;
  }
  return win;
}

export function syncStylesToPopout(childWin: Window, title: string): HTMLElement {
  const doc = childWin.document;
  doc.title = title;
  doc.documentElement.className = document.documentElement.className;
  doc.documentElement.style.cssText = document.documentElement.style.cssText;
  doc.documentElement.style.width = '100%';
  doc.documentElement.style.height = '100%';
  doc.body.className = 'bg-surface-base text-txt-primary overflow-hidden m-0 p-0 select-none';
  doc.body.style.margin = '0';
  doc.body.style.width = '100%';
  doc.body.style.height = '100%';
  doc.body.style.overflow = 'hidden';

  // Copy stylesheets & inline styles once (or refresh if empty)
  if (!doc.head.querySelector('[data-popout-styles-synced]')) {
    const marker = doc.createElement('meta');
    marker.setAttribute('data-popout-styles-synced', '1');
    doc.head.appendChild(marker);
    for (const node of Array.from(document.head.querySelectorAll('style, link[rel="stylesheet"]'))) {
      doc.head.appendChild(node.cloneNode(true));
    }
  }

  let mount = doc.getElementById('popout-root');
  if (!mount) {
    mount = doc.createElement('div');
    mount.id = 'popout-root';
    mount.style.width = '100%';
    mount.style.height = '100%';
    mount.style.display = 'flex';
    mount.style.flexDirection = 'column';
    doc.body.appendChild(mount);
  }
  return mount;
}

function openNamedPopout(frameName: string, features: string, title: string): Window | null {
  const existing = getPopoutWindow(frameName);
  if (existing) {
    try { existing.focus(); } catch { /* ignore */ }
    return existing;
  }
  const win = window.open('', frameName, features);
  if (!win) return null;
  popoutWindows.set(frameName, win);
  try {
    syncStylesToPopout(win, title);
  } catch {
    // Ignore cross-origin edge cases
  }
  return win;
}

function closeNamedPopout(frameName: string): void {
  const win = popoutWindows.get(frameName);
  popoutWindows.delete(frameName);
  if (win && !win.closed) {
    try { win.close(); } catch { /* ignore */ }
  }
}

export function pinFrameName(key: string): string {
  return `balacopapo-pin-${key.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
}

export interface VoicePopoutState {
  callPopoutOpen: boolean;
  pinnedTiles: PinnedTileEntry[];
  openCallPopout: (title: string) => boolean;
  closeCallPopout: () => void;
  markCallPopoutClosed: () => void;
  pinTile: (entry: PinnedTileEntry) => boolean;
  unpinTile: (key: string) => void;
  markTileUnpinned: (key: string) => void;
  closeAllPopouts: () => void;
}

export const useVoicePopoutStore = create<VoicePopoutState>((set, get) => ({
  callPopoutOpen: false,
  pinnedTiles: [],

  openCallPopout: (title: string) => {
    const win = openNamedPopout(
      CALL_POPOUT_FRAME,
      'width=1120,height=680,resizable=yes,menubar=no,toolbar=no,location=no,status=no',
      title,
    );
    if (!win) return false;
    set({ callPopoutOpen: true });
    return true;
  },

  closeCallPopout: () => {
    closeNamedPopout(CALL_POPOUT_FRAME);
    set({ callPopoutOpen: false });
  },

  markCallPopoutClosed: () => {
    popoutWindows.delete(CALL_POPOUT_FRAME);
    set({ callPopoutOpen: false });
  },

  pinTile: (entry: PinnedTileEntry) => {
    const frame = pinFrameName(entry.key);
    const offset = (get().pinnedTiles.length % 6) * 32;
    const win = openNamedPopout(
      frame,
      `width=480,height=290,left=${120 + offset},top=${120 + offset},resizable=yes,menubar=no,toolbar=no,location=no,status=no`,
      entry.title,
    );
    if (!win) return false;
    set((state) => {
      if (state.pinnedTiles.some((t) => t.key === entry.key)) return state;
      return { pinnedTiles: [...state.pinnedTiles, entry] };
    });
    return true;
  },

  unpinTile: (key: string) => {
    closeNamedPopout(pinFrameName(key));
    set((state) => ({
      pinnedTiles: state.pinnedTiles.filter((t) => t.key !== key),
    }));
  },

  markTileUnpinned: (key: string) => {
    popoutWindows.delete(pinFrameName(key));
    set((state) => ({
      pinnedTiles: state.pinnedTiles.filter((t) => t.key !== key),
    }));
  },

  closeAllPopouts: () => {
    closeNamedPopout(CALL_POPOUT_FRAME);
    for (const tile of get().pinnedTiles) {
      closeNamedPopout(pinFrameName(tile.key));
    }
    set({ callPopoutOpen: false, pinnedTiles: [] });
  },
}));

export const CALL_POPOUT_FRAME_NAME = CALL_POPOUT_FRAME;
