import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { Activity } from '@backspace/shared';

export type ManualPresenceKind = 'playing' | 'looking_to_play' | 'watching' | 'listening';

export interface ManualPresenceConfig {
  type: ManualPresenceKind;
  name: string;
  details?: string;
}

export interface ManualGameBinding {
  name: string;
  process: string;
}

interface ManualPresenceState {
  /** Automatic game/app activities detected by the Desktop scanner + Discord IPC. */
  detectedActivities: Activity[];
  /** Legacy single-activity accessor kept in sync with detectedActivities[0]. */
  detectedActivity: Activity | null;
  /** Optional manual activity set from the Status Picker (Looking to play / Watching / etc.). */
  manual: ManualPresenceConfig | null;
  /** Automatic Last.fm "Now Playing" activity. */
  lastfmActivity: Activity | null;
  /** Ordered list of known game names (first = highest priority in member lists). */
  gameOrder: string[];
  /** Lowercased or original game/app names the user chose to hide from automatic Rich Presence. */
  hiddenGameNames: string[];
  /** Custom display-name overrides keyed by lowercased detected game name. */
  gameAliases: Record<string, string>;
  /** User-created process -> game name bindings synced to the Desktop scanner. */
  manualBindings: ManualGameBinding[];

  setDetectedActivities: (activities: Activity[]) => void;
  setDetectedActivity: (activity: Activity | null) => void;
  setManual: (manual: ManualPresenceConfig | null) => void;
  setLastfmActivity: (lastfmActivity: Activity | null) => void;
  hideGame: (name: string) => void;
  unhideGame: (name: string) => void;
  moveGame: (name: string, direction: -1 | 1) => void;
  setGameAlias: (detectedName: string, alias: string) => void;
  addManualBinding: (binding: ManualGameBinding) => void;
  updateManualBinding: (processName: string, nextName: string) => void;
  removeManualBinding: (processName: string) => void;
}

function syncBindingsToDesktop(bindings: ManualGameBinding[]): void {
  if (typeof window !== 'undefined') {
    void window.backspace?.setManualBindings?.(bindings).catch(() => {});
  }
}

export const useManualPresenceStore = create<ManualPresenceState>()(
  persist(
    (set, get) => ({
      detectedActivities: [],
      detectedActivity: null,
      manual: null,
      lastfmActivity: null,
      gameOrder: [],
      hiddenGameNames: [],
      gameAliases: {},
      manualBindings: [],

      setDetectedActivities: (activities) =>
        set((state) => {
          const sameActivities =
            state.detectedActivities.length === activities.length
            && JSON.stringify(state.detectedActivities) === JSON.stringify(activities);
          let nextOrder: string[] | null = null;
          for (const act of activities) {
            const lower = act.name.trim().toLowerCase();
            if (lower && !(nextOrder ?? state.gameOrder).some((g) => g.toLowerCase() === lower)) {
              nextOrder ??= [...state.gameOrder];
              nextOrder.push(act.name.trim());
            }
          }
          if (sameActivities && !nextOrder) return state;
          return {
            detectedActivities: activities,
            detectedActivity: activities[0] ?? null,
            ...(nextOrder ? { gameOrder: nextOrder } : {}),
          };
        }),

      setDetectedActivity: (activity) => {
        get().setDetectedActivities(activity ? [activity] : []);
      },

      setManual: (manual) => set({ manual }),
      setLastfmActivity: (lastfmActivity) =>
        set((state) => {
          if (state.lastfmActivity === lastfmActivity) return state;
          if (
            state.lastfmActivity !== null
            && lastfmActivity !== null
            && JSON.stringify(state.lastfmActivity) === JSON.stringify(lastfmActivity)
          ) {
            return state;
          }
          return { lastfmActivity };
        }),

      hideGame: (name) => {
        const trimmed = name.trim();
        if (!trimmed) return;
        const lower = trimmed.toLowerCase();
        set((state) => (
          state.hiddenGameNames.some((g) => g.toLowerCase() === lower)
            ? state
            : { hiddenGameNames: [...state.hiddenGameNames, trimmed] }
        ));
      },

      unhideGame: (name) => {
        const lower = name.trim().toLowerCase();
        set((state) => ({
          hiddenGameNames: state.hiddenGameNames.filter((g) => g.toLowerCase() !== lower),
        }));
      },

      moveGame: (name, direction) => {
        const lower = name.trim().toLowerCase();
        set((state) => {
          const order = [...state.gameOrder];
          const idx = order.findIndex((g) => g.toLowerCase() === lower);
          if (idx < 0) return state;
          const target = idx + direction;
          if (target < 0 || target >= order.length) return state;
          const [item] = order.splice(idx, 1);
          if (item) order.splice(target, 0, item);
          return { gameOrder: order };
        });
      },

      setGameAlias: (detectedName, alias) => {
        const key = detectedName.trim().toLowerCase();
        if (!key) return;
        const cleanAlias = alias.trim();
        set((state) => {
          const next = { ...state.gameAliases };
          if (!cleanAlias) delete next[key];
          else next[key] = cleanAlias;
          return { gameAliases: next };
        });
      },

      addManualBinding: (binding) => {
        const cleanName = binding.name.trim();
        const cleanProc = binding.process.trim();
        if (!cleanName || !cleanProc) return;
        set((state) => {
          const procLower = cleanProc.toLowerCase();
          const filtered = state.manualBindings.filter((b) => b.process.toLowerCase() !== procLower);
          const next = [...filtered, { name: cleanName, process: cleanProc }];
          const nextOrder = state.gameOrder.some((g) => g.toLowerCase() === cleanName.toLowerCase())
            ? state.gameOrder
            : [...state.gameOrder, cleanName];
          syncBindingsToDesktop(next);
          return { manualBindings: next, gameOrder: nextOrder };
        });
      },

      updateManualBinding: (processName, nextName) => {
        const cleanName = nextName.trim();
        if (!cleanName) return;
        set((state) => {
          const procLower = processName.toLowerCase();
          const next = state.manualBindings.map((b) =>
            b.process.toLowerCase() === procLower ? { ...b, name: cleanName } : b,
          );
          syncBindingsToDesktop(next);
          return { manualBindings: next };
        });
      },

      removeManualBinding: (processName) => {
        set((state) => {
          const procLower = processName.toLowerCase();
          const next = state.manualBindings.filter((b) => b.process.toLowerCase() !== procLower);
          syncBindingsToDesktop(next);
          return { manualBindings: next };
        });
      },
    }),
    {
      name: 'balacopapo-manual-presence',
      partialize: (state) => ({
        manual: state.manual,
        gameOrder: state.gameOrder,
        hiddenGameNames: state.hiddenGameNames,
        gameAliases: state.gameAliases,
        manualBindings: state.manualBindings,
      }),
    },
  ),
);
