import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export type TimeFormatPreference = 'auto' | '12h' | '24h';
export type DateFormatPreference = 'auto' | 'dmy' | 'mdy' | 'ymd' | 'shortMonth' | 'longMonth';
export type NumberFormatPreference = 'auto' | 'comma-decimal' | 'dot-decimal';

export const VALID_TIME_FORMATS: readonly TimeFormatPreference[] = ['auto', '12h', '24h'];
export const VALID_DATE_FORMATS: readonly DateFormatPreference[] = [
  'auto',
  'dmy',
  'mdy',
  'ymd',
  'shortMonth',
  'longMonth',
];
export const VALID_NUMBER_FORMATS: readonly NumberFormatPreference[] = [
  'auto',
  'comma-decimal',
  'dot-decimal',
];

function isValidTimeFormat(value: unknown): value is TimeFormatPreference {
  return typeof value === 'string' && (VALID_TIME_FORMATS as readonly string[]).includes(value);
}

function isValidDateFormat(value: unknown): value is DateFormatPreference {
  return typeof value === 'string' && (VALID_DATE_FORMATS as readonly string[]).includes(value);
}

function isValidNumberFormat(value: unknown): value is NumberFormatPreference {
  return typeof value === 'string' && (VALID_NUMBER_FORMATS as readonly string[]).includes(value);
}

export interface RegionalPreferences {
  timeFormat: TimeFormatPreference;
  dateFormat: DateFormatPreference;
  numberFormat: NumberFormatPreference;
}

interface RegionalState extends RegionalPreferences {
  setTimeFormat: (timeFormat: TimeFormatPreference) => void;
  setDateFormat: (dateFormat: DateFormatPreference) => void;
  setNumberFormat: (numberFormat: NumberFormatPreference) => void;
  resetRegional: () => void;
}

export const DEFAULT_REGIONAL_PREFS: RegionalPreferences = {
  timeFormat: 'auto',
  dateFormat: 'auto',
  numberFormat: 'auto',
};

export const useRegionalStore = create<RegionalState>()(
  persist(
    (set) => ({
      ...DEFAULT_REGIONAL_PREFS,
      setTimeFormat: (timeFormat) =>
        set({ timeFormat: isValidTimeFormat(timeFormat) ? timeFormat : DEFAULT_REGIONAL_PREFS.timeFormat }),
      setDateFormat: (dateFormat) =>
        set({ dateFormat: isValidDateFormat(dateFormat) ? dateFormat : DEFAULT_REGIONAL_PREFS.dateFormat }),
      setNumberFormat: (numberFormat) =>
        set({ numberFormat: isValidNumberFormat(numberFormat) ? numberFormat : DEFAULT_REGIONAL_PREFS.numberFormat }),
      resetRegional: () => set({ ...DEFAULT_REGIONAL_PREFS }),
    }),
    {
      name: 'balacopapo-regional-prefs',
      partialize: (state) => ({
        timeFormat: state.timeFormat,
        dateFormat: state.dateFormat,
        numberFormat: state.numberFormat,
      }),
      merge: (persistedState, currentState) => {
        const persisted = (persistedState ?? {}) as Partial<RegionalPreferences>;
        return {
          ...currentState,
          timeFormat: isValidTimeFormat(persisted.timeFormat)
            ? persisted.timeFormat
            : currentState.timeFormat,
          dateFormat: isValidDateFormat(persisted.dateFormat)
            ? persisted.dateFormat
            : currentState.dateFormat,
          numberFormat: isValidNumberFormat(persisted.numberFormat)
            ? persisted.numberFormat
            : currentState.numberFormat,
        };
      },
    },
  ),
);
