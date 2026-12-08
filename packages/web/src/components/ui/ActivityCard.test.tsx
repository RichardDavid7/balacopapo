import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Activity } from '@backspace/shared';
import { setLanguage } from '../../i18n';
import { ActivityCard } from './ActivityCard';

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-09-04T12:00:00Z'));
});

afterEach(async () => {
  cleanup();
  await setLanguage('en');
  vi.useRealTimers();
});

describe('ActivityCard', () => {
  it('localizes the elapsed activity time', async () => {
    await setLanguage('ru');
    const activity: Activity = {
      type: 'playing',
      name: 'Escape from Tarkov',
      timestamps: { start: Date.now() - 32 * 60 * 1000 },
    };

    render(<ActivityCard activities={[activity]} />);

    expect(screen.getByText('Escape from Tarkov')).toBeInTheDocument();
    expect(screen.getByText('Прошло 32 мин.')).toBeInTheDocument();
  });

  it('renders emoji shortcodes in a custom status (issue #252)', () => {
    render(<ActivityCard activities={[{ type: 'custom', name: 'on call :pager:' }]} />);
    expect(screen.getByText('on call 📟')).toBeInTheDocument();
  });

  it('renders emoji shortcodes in the fallback custom status', () => {
    render(<ActivityCard activities={[]} fallbackCustomStatus="on call :pager:" />);
    expect(screen.getByText('on call 📟')).toBeInTheDocument();
  });

  it('renders game icon resolved against federated origin and falls back to emoji on image error', () => {
    const activity: Activity = {
      type: 'playing',
      name: 'Counter-Strike 2',
      assets: {
        largeImage: '/api/uploads/game-icon-730.webp',
      },
    };

    const { container } = render(<ActivityCard activities={[activity]} origin="https://remote.example" />);
    const img = container.querySelector('img');
    expect(img).not.toBeNull();
    expect(img?.getAttribute('src')).toBe('https://remote.example/api/uploads/game-icon-730.webp');

    fireEvent.error(img!);
    expect(container.querySelector('img')).toBeNull();
    expect(screen.getByText('🎮')).toBeInTheDocument();
  });

  it('renders compact rich details, state, and party size, and falls back cleanly when only name is present', () => {
    const rich: Activity = {
      type: 'playing',
      name: 'Counter-Strike 2',
      details: 'Competitive Mirage',
      state: '9 : 7',
      party: { size: [2, 5] },
    };

    const { rerender } = render(<ActivityCard activities={[rich]} />);
    expect(screen.getByText('Counter-Strike 2')).toBeInTheDocument();
    expect(screen.getByText('Competitive Mirage · 9 : 7 · (2/5)')).toBeInTheDocument();

    rerender(<ActivityCard activities={[{ type: 'playing', name: 'Factorio' }]} />);
    expect(screen.getByText('Factorio')).toBeInTheDocument();
    expect(screen.queryByText(/Competitive Mirage/)).not.toBeInTheDocument();
    expect(screen.queryByText(/·/)).not.toBeInTheDocument();
  });
});
