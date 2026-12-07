import { create } from 'zustand';
import type { MusicPlayerState } from '@backspace/shared';

interface MusicStoreState {
  byChannel: Record<string, MusicPlayerState>;
  setChannelState: (state: MusicPlayerState) => void;
  setSpaceStates: (states: MusicPlayerState[], channelIdsInSpace?: string[]) => void;
  clearChannel: (channelId: string) => void;
  reset: () => void;
}

export const useMusicStore = create<MusicStoreState>((set) => ({
  byChannel: {},
  setChannelState: (state) =>
    set((s) => ({
      byChannel: { ...s.byChannel, [state.channelId]: state },
    })),
  setSpaceStates: (states, channelIdsInSpace) =>
    set((s) => {
      const next = { ...s.byChannel };
      if (channelIdsInSpace) {
        const activeSet = new Set(states.map((st) => st.channelId));
        for (const cid of channelIdsInSpace) {
          if (!activeSet.has(cid)) {
            delete next[cid];
          }
        }
      }
      for (const st of states) {
        next[st.channelId] = st;
      }
      return { byChannel: next };
    }),
  clearChannel: (channelId) =>
    set((s) => {
      const next = { ...s.byChannel };
      delete next[channelId];
      return { byChannel: next };
    }),
  reset: () => set({ byChannel: {} }),
}));
