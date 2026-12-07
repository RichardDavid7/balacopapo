import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { useUIStore } from '../../stores/uiStore';
import { isElectron } from '../../platform/platform';
import { ImagePreview } from './ImagePreview';

vi.mock('../../platform/platform', () => ({
  isElectron: vi.fn(),
}));

vi.mock('../../utils/imageActions', () => ({
  saveImage: vi.fn(),
  copyImageToClipboard: vi.fn(),
}));

describe('ImagePreview', () => {
  beforeEach(() => {
    vi.mocked(isElectron).mockReturnValue(false);
    useUIStore.setState({
      activeModal: 'imagePreview',
      imagePreviewUrl: '/test-image.png',
    });
  });

  afterEach(() => {
    Reflect.deleteProperty(document, 'fullscreenElement');
    useUIStore.setState({ activeModal: null, imagePreviewUrl: null });
  });

  it('covers the complete browser viewport and portals into document.body at z-[210]', () => {
    render(<ImagePreview />);

    const dialog = screen.getByRole('dialog');
    expect(dialog.parentElement).toBe(document.body);
    expect(dialog).toHaveClass('top-0', 'z-[210]');
    expect(dialog).not.toHaveClass('top-[var(--titlebar-inset)]');
  });

  it('stays below the native window controls in Electron', () => {
    vi.mocked(isElectron).mockReturnValue(true);

    render(<ImagePreview />);

    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveClass('top-[var(--titlebar-inset)]');
    expect(dialog).not.toHaveClass('top-0');
  });

  it('renders into the active fullscreenElement when present', () => {
    const stage = document.createElement('div');
    document.body.appendChild(stage);
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => stage });
    try {
      render(<ImagePreview />);
      expect(screen.getByRole('dialog').parentElement).toBe(stage);
    } finally {
      stage.remove();
    }
  });

  it('supports zoom in, zoom out, reset, click toggle, and wheel zoom clamped to [1, 4]', () => {
    render(<ImagePreview />);

    const img = screen.getByAltText('Image preview') as HTMLImageElement;
    const zoomIn = screen.getByRole('button', { name: 'Zoom in' });
    const zoomOut = screen.getByRole('button', { name: 'Zoom out' });
    const resetZoom = screen.getByRole('button', { name: 'Reset zoom (100%)' });

    expect(resetZoom).toHaveTextContent('100%');
    expect(zoomOut).toBeDisabled();

    fireEvent.click(zoomIn);
    expect(resetZoom).toHaveTextContent('125%');
    expect(img.style.transform).toContain('scale(1.25)');
    expect(zoomOut).toBeEnabled();

    fireEvent.click(zoomOut);
    expect(resetZoom).toHaveTextContent('100%');
    expect(img.style.transform).toContain('scale(1)');

    // Click image toggles 1x <-> 2x
    fireEvent.click(img);
    expect(resetZoom).toHaveTextContent('200%');
    expect(img.style.transform).toContain('scale(2)');

    fireEvent.click(resetZoom);
    expect(resetZoom).toHaveTextContent('100%');
    expect(img.style.transform).toContain('scale(1)');

    // Wheel zoom in & clamping at 4x (400%)
    const dialog = screen.getByRole('dialog');
    for (let i = 0; i < 20; i++) {
      fireEvent.wheel(dialog, { deltaY: -100 });
    }
    expect(resetZoom).toHaveTextContent('400%');
    expect(zoomIn).toBeDisabled();

    // Wheel zoom out back to 100%
    for (let i = 0; i < 20; i++) {
      fireEvent.wheel(dialog, { deltaY: 100 });
    }
    expect(resetZoom).toHaveTextContent('100%');
  });

  it('closes on Escape without clearing activeModal when opened over userProfile', () => {
    useUIStore.setState({
      activeModal: 'userProfile',
      imagePreviewUrl: '/avatar.png',
    });

    render(<ImagePreview />);
    expect(screen.getByRole('dialog')).toBeInTheDocument();

    fireEvent.keyDown(document, { key: 'Escape' });

    expect(useUIStore.getState().imagePreviewUrl).toBeNull();
    expect(useUIStore.getState().activeModal).toBe('userProfile');
  });
});
