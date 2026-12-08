import type { Activity, ActivityParty, ActivityType } from './types.js';

export const ACTIVITY_LIMITS = {
  MAX_ACTIVITIES_PER_USER: 5,
  MAX_NAME_LENGTH: 128,
  MAX_DETAILS_LENGTH: 128,
  MAX_STATE_LENGTH: 128,
  MAX_ASSET_TEXT_LENGTH: 128,
  MAX_PARTY_ID_LENGTH: 128,
  MAX_PARTY_SIZE: 1_000_000,
  MAX_URL_LENGTH: 512,
} as const;

export const ACTIVITY_PRIORITY: Record<ActivityType, number> = {
  streaming: 6,
  playing: 5,
  looking_to_play: 4,
  listening: 3,
  watching: 2,
  custom: 1,
};

export function getPrimaryActivity(activities: Activity[]): Activity | null {
  if (!activities.length) return null;
  return activities.reduce((best, current) =>
    ACTIVITY_PRIORITY[current.type] > ACTIVITY_PRIORITY[best.type] ? current : best
  );
}

function clampByCodepoints(value: string, maxCodepoints: number): string {
  const codepoints = Array.from(value);
  if (codepoints.length <= maxCodepoints) return value;
  return codepoints.slice(0, maxCodepoints).join('');
}

export function normalizeActivityParty(raw: unknown): ActivityParty | undefined {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    return undefined;
  }
  const proto = Object.getPrototypeOf(raw);
  if (proto !== Object.prototype && proto !== null) {
    return undefined;
  }

  const obj = raw as Record<string, unknown>;
  let id: string | undefined;
  if (typeof obj.id === 'string') {
    const trimmed = obj.id.trim();
    if (trimmed.length > 0) {
      id = clampByCodepoints(trimmed, ACTIVITY_LIMITS.MAX_PARTY_ID_LENGTH);
    }
  }

  let size: [number, number] | undefined;
  if (Array.isArray(obj.size) && obj.size.length === 2) {
    const current = obj.size[0];
    const max = obj.size[1];
    if (
      typeof current === 'number' &&
      typeof max === 'number' &&
      Number.isInteger(current) &&
      Number.isInteger(max) &&
      1 <= current &&
      current <= max &&
      max <= ACTIVITY_LIMITS.MAX_PARTY_SIZE
    ) {
      size = [current, max];
    }
  }

  if (id === undefined && size === undefined) {
    return undefined;
  }

  const result: ActivityParty = {};
  if (id !== undefined) result.id = id;
  if (size !== undefined) result.size = size;
  return result;
}

export function stripActivityDetails(activity: Activity): Activity {
  const stripped: Activity = {
    type: activity.type,
    name: activity.name,
  };
  const largeImage = activity.assets?.largeImage;
  if (typeof largeImage === 'string' && largeImage.length > 0) {
    stripped.assets = { largeImage };
  }
  return stripped;
}

export function stripActivitiesDetails(activities: readonly Activity[]): Activity[] {
  return activities.map(stripActivityDetails);
}
