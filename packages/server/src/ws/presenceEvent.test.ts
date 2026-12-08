import { describe, it, expect } from 'vitest';
import {
  ACTIVITY_LIMITS,
  normalizeActivityParty,
  stripActivitiesDetails,
  stripActivityDetails,
} from '@backspace/shared/src/activities.js';
import type { Activity } from '@backspace/shared';
import { validateActivities } from './presenceEvent.js';

describe('@backspace/shared activity contracts', () => {
  it('normalizeActivityParty accepts valid party id and size tuple', () => {
    expect(normalizeActivityParty({ id: '  lobby-1  ', size: [2, 5] })).toEqual({
      id: 'lobby-1',
      size: [2, 5],
    });
  });

  it('normalizeActivityParty rejects non-objects, out-of-range sizes, and non-integers', () => {
    expect(normalizeActivityParty(null)).toBeUndefined();
    expect(normalizeActivityParty([])).toBeUndefined();
    expect(normalizeActivityParty({ size: [6, 5] })).toBeUndefined();
    expect(normalizeActivityParty({ size: [0, 5] })).toBeUndefined();
    expect(normalizeActivityParty({ size: [1.5, 5] })).toBeUndefined();
    expect(normalizeActivityParty({ size: [1, ACTIVITY_LIMITS.MAX_PARTY_SIZE + 1] })).toBeUndefined();
    expect(normalizeActivityParty({ id: '   ' })).toBeUndefined();
  });

  it('normalizeActivityParty clamps id by codepoints without splitting emoji', () => {
    const rawId = '🔥'.repeat(ACTIVITY_LIMITS.MAX_PARTY_ID_LENGTH + 10);
    const party = normalizeActivityParty({ id: rawId });
    expect(Array.from(party?.id ?? '').length).toBe(ACTIVITY_LIMITS.MAX_PARTY_ID_LENGTH);
  });

  it('stripActivityDetails keeps only type, name, and assets.largeImage without mutating input', () => {
    const full: Activity = {
      type: 'playing',
      name: 'Counter-Strike 2',
      details: 'Competitive Mirage',
      state: '9 : 7',
      timestamps: { start: 1_700_000_000_000, end: 1_700_003_600_000 },
      playback: { positionMs: 12000, durationMs: 60000 },
      party: { id: 'p-1', size: [2, 5] },
      url: 'https://example.com/match',
      assets: {
        largeImage: '/api/uploads/game-icon-730.webp',
        largeText: 'Mirage',
        smallImage: 'https://cdn.example.com/rank.png',
        smallText: 'Global Elite',
      },
    };
    const snapshot = structuredClone(full);

    expect(stripActivityDetails(full)).toEqual({
      type: 'playing',
      name: 'Counter-Strike 2',
      assets: { largeImage: '/api/uploads/game-icon-730.webp' },
    });
    expect(full).toEqual(snapshot);

    expect(
      stripActivitiesDetails([
        {
          type: 'playing',
          name: 'Factorio',
          details: 'Building rocket',
          assets: { largeText: 'Only tooltip' },
        },
      ]),
    ).toEqual([{ type: 'playing', name: 'Factorio' }]);
  });
});

// One rule for a local client's activity_update and a peer's relayed
// presence: an activity the sender accepts must be one every receiver accepts.
describe('validateActivities', () => {
  it('accepts a named activity and trims its name', () => {
    expect(validateActivities([{ type: 'playing', name: '  Factorio ' }])).toEqual([{ type: 'playing', name: 'Factorio' }]);
  });

  it('refuses a name that is only whitespace', () => {
    expect(validateActivities([{ type: 'playing', name: '   ' }])).toBeNull();
  });

  it('refuses an empty name', () => {
    expect(validateActivities([{ type: 'playing', name: '' }])).toBeNull();
  });

  it('accepts valid party metadata and omits empty-after-trim details/state/asset texts', () => {
    const validated = validateActivities([
      {
        type: 'playing',
        name: 'Counter-Strike 2',
        details: '  Competitive Mirage  ',
        state: '   ',
        party: { id: '  lobby-1  ', size: [2, 5] },
        assets: {
          largeImage: '/api/uploads/game-icon-730.webp',
          largeText: '  Mirage ',
          smallImage: 'https://cdn.example.com/rank.png',
          smallText: '   ',
        },
      },
    ]);

    expect(validated).toEqual([
      {
        type: 'playing',
        name: 'Counter-Strike 2',
        details: 'Competitive Mirage',
        party: { id: 'lobby-1', size: [2, 5] },
        assets: {
          largeImage: '/api/uploads/game-icon-730.webp',
          largeText: 'Mirage',
          smallImage: 'https://cdn.example.com/rank.png',
        },
      },
    ]);
  });

  it('drops invalid party.size tuples such as [6, 5], [0, 5], or non-integers', () => {
    const validated = validateActivities([
      { type: 'playing', name: 'Game A', party: { size: [6, 5] } },
      { type: 'playing', name: 'Game B', party: { size: [0, 5] } },
      { type: 'playing', name: 'Game C', party: { size: [1.5, 5] } },
    ]);

    expect(validated).toEqual([
      { type: 'playing', name: 'Game A' },
      { type: 'playing', name: 'Game B' },
      { type: 'playing', name: 'Game C' },
    ]);
  });

  it('rejects unsafe asset image URLs (javascript:, data:, embedded credentials, query/fragment/traversal in /api/uploads/)', () => {
    const validated = validateActivities([
      {
        type: 'playing',
        name: 'Counter-Strike 2',
        assets: {
          largeImage: 'javascript:alert(1)',
          smallImage: 'data:image/png;base64,AAAA',
        },
      },
      {
        type: 'playing',
        name: 'Dota 2',
        assets: {
          largeImage: 'https://user:pass@cdn.example.com/a.png',
          smallImage: '/api/uploads/icon.webp?token=1',
        },
      },
      {
        type: 'playing',
        name: 'TF2',
        assets: {
          largeImage: '/api/uploads/icon.webp#frag',
          smallImage: '/api/uploads/../secret.webp',
        },
      },
      {
        type: 'playing',
        name: 'Portal 2',
        assets: {
          largeImage: 'game-icon-620.webp',
        },
      },
    ]);

    expect(validated).toEqual([
      { type: 'playing', name: 'Counter-Strike 2' },
      { type: 'playing', name: 'Dota 2' },
      { type: 'playing', name: 'TF2' },
      { type: 'playing', name: 'Portal 2', assets: { largeImage: 'game-icon-620.webp' } },
    ]);
  });
});
