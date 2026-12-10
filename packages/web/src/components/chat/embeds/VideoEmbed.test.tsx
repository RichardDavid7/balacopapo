import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { Embed } from '@backspace/shared';
import { VideoEmbed } from './VideoEmbed';

describe('VideoEmbed', () => {
  it('sends strict-origin-when-cross-origin on YouTube iframe to prevent Error 153 while keeping thumbnail no-referrer', () => {
    const embed: Embed = {
      url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      type: 'video',
      provider: 'youtube',
      title: 'Test Video',
      image: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg',
      embedUrl: 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ',
    };

    const { container } = render(<VideoEmbed embed={embed} />);

    // Preview thumbnail keeps no-referrer privacy before playback.
    const thumb = container.querySelector('img');
    expect(thumb).not.toBeNull();
    expect(thumb).toHaveAttribute('referrerpolicy', 'no-referrer');
    expect(container.querySelector('iframe')).toBeNull();

    // Clicking play mounts the YouTube iframe with a valid Referrer-Policy (avoids YouTube Error 153).
    fireEvent.click(screen.getByRole('button', { name: /Test Video/i }));

    const iframe = container.querySelector('iframe');
    expect(iframe).not.toBeNull();
    expect(iframe).toHaveAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
    const src = new URL(iframe!.getAttribute('src')!);
    expect(src.origin).toBe('https://www.youtube-nocookie.com');
    expect(src.pathname).toBe('/embed/dQw4w9WgXcQ');
    expect(src.searchParams.get('autoplay')).toBe('1');
    expect(src.searchParams.get('origin')).toBe(window.location.origin);
  });

  it('rejects untrusted iframe hosts', () => {
    const embed: Embed = {
      url: 'https://evil.example/video',
      type: 'video',
      provider: 'youtube',
      title: 'Untrusted',
      embedUrl: 'https://evil.example/embed/123',
    };

    const { container } = render(<VideoEmbed embed={embed} />);
    expect(container.firstChild).toBeNull();
  });
});
