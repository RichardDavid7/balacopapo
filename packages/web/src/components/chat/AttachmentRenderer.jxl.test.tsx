import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { Attachment } from '@backspace/shared';
import { useUIStore } from '../../stores/uiStore';
import { useTransferStore } from '../../stores/transferStore';
import { saveImage, copyImageToClipboard } from '../../utils/imageActions';
import { AttachmentRenderer } from './AttachmentRenderer';
import { ImagePreview } from './ImagePreview';

vi.mock('../../utils/imageActions', () => ({
  saveImage: vi.fn(),
  copyImageToClipboard: vi.fn(),
}));

function makeJxlAttachment(overrides: Partial<Attachment> = {}): Attachment {
  return {
    id: 'att-jxl-1',
    messageId: 'msg-1',
    filename: '123456789.jxl',
    originalName: 'landscape.jxl',
    mimetype: 'image/jxl',
    size: 42_000,
    thumbnailFilename: '123456789_thumb.webp',
    width: 1920,
    height: 1080,
    createdAt: 1_700_000_000_000,
    ...overrides,
  };
}

describe('AttachmentRenderer JXL progressive rendering', () => {
  const startDownloadMock = vi.fn().mockResolvedValue('transfer-1');

  beforeEach(() => {
    vi.clearAllMocks();
    useUIStore.setState({ activeModal: null, imagePreviewUrl: null });
    useTransferStore.setState({ startDownload: startDownloadMock });
  });

  afterEach(() => {
    cleanup();
    useUIStore.setState({ activeModal: null, imagePreviewUrl: null });
  });

  it('renders a <picture> with image/jxl <source> and _thumb.webp fallback <img>', () => {
    const attachment = makeJxlAttachment();
    const { container } = render(<AttachmentRenderer attachment={attachment} />);

    const picture = container.querySelector('picture');
    expect(picture).not.toBeNull();

    const source = picture?.querySelector('source');
    expect(source).not.toBeNull();
    expect(source).toHaveAttribute('type', 'image/jxl');
    expect(source).toHaveAttribute('srcset', '/api/uploads/123456789.jxl');

    const img = screen.getByAltText('landscape.jxl');
    expect(img).toHaveAttribute('src', '/api/uploads/123456789_thumb.webp');
    expect(img).toHaveAttribute('data-sticker-source', '/api/uploads/123456789_thumb.webp');

    fireEvent.click(img);
    expect(useUIStore.getState().imagePreviewUrl).toBe('/api/uploads/123456789.jxl');
  });

  it('degrades cleanly to the generic-file download button when JXL decoding fails', () => {
    const attachment = makeJxlAttachment({
      filename: '987654321.jxl',
      originalName: 'no-thumb.jxl',
      thumbnailFilename: undefined,
    });
    const { container, rerender } = render(<AttachmentRenderer attachment={attachment} />);

    const img = screen.getByAltText('no-thumb.jxl');
    expect(img).toHaveAttribute('src', '/api/uploads/987654321.jxl');
    expect(container.querySelector('picture')).not.toBeNull();

    fireEvent.error(img);

    expect(container.querySelector('picture')).toBeNull();
    expect(screen.queryByAltText('no-thumb.jxl')).not.toBeInTheDocument();

    const downloadBtn = screen.getByRole('button', { name: /no-thumb\.jxl/i });
    fireEvent.click(downloadBtn);
    expect(startDownloadMock).toHaveBeenCalledWith('/api/uploads/987654321.jxl', {
      filename: 'no-thumb.jxl',
      size: 42_000,
      mimetype: 'image/jxl',
      tray: true,
    });

    // Switching to another attachment resets decode-failure state
    rerender(<AttachmentRenderer attachment={makeJxlAttachment({ filename: 'next.jxl', originalName: 'next.jxl' })} />);
    expect(container.querySelector('picture')).not.toBeNull();
    expect(screen.getByAltText('next.jxl')).toHaveAttribute('src', '/api/uploads/123456789_thumb.webp');
  });
});

describe('ImagePreview JXL lightbox fallback', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useUIStore.setState({
      activeModal: 'imagePreview',
      imagePreviewUrl: '/api/uploads/123456789.jxl',
    });
  });

  afterEach(() => {
    cleanup();
    useUIStore.setState({ activeModal: null, imagePreviewUrl: null });
  });

  it('falls back to _thumb.webp on decode error while keeping original .jxl for save', () => {
    render(<ImagePreview />);

    const img = screen.getByAltText('Image preview');
    expect(img).toHaveAttribute('src', '/api/uploads/123456789.jxl');

    fireEvent.error(img);
    expect(img).toHaveAttribute('src', '/api/uploads/123456789_thumb.webp');

    fireEvent.click(screen.getByRole('button', { name: 'Save image' }));
    expect(saveImage).toHaveBeenCalledWith('/api/uploads/123456789.jxl');

    fireEvent.click(screen.getByRole('button', { name: 'Copy image' }));
    expect(copyImageToClipboard).toHaveBeenCalledWith('/api/uploads/123456789_thumb.webp');
  });
});
