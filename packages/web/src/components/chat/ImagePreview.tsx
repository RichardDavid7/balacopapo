import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { useUIStore } from '../../stores/uiStore';
import { saveImage, copyImageToClipboard } from '../../utils/imageActions';
import { isElectron } from '../../platform/platform';
import { usePortalContainer } from '../../hooks/usePortalContainer';

const MIN_SCALE = 1;
const MAX_SCALE = 4;
const SCALE_STEP = 0.25;

export function ImagePreview() {
  const { t } = useTranslation(['chat', 'common']);
  const imageUrl = useUIStore((s) => s.imagePreviewUrl);
  const closeImagePreview = useUIStore((s) => s.closeImagePreview);
  const portalContainer = usePortalContainer() ?? (typeof document !== 'undefined' ? document.body : null);

  const [scale, setScale] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const [useFallbackPreview, setUseFallbackPreview] = useState(false);

  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
    moved: boolean;
  } | null>(null);
  const suppressNextClickRef = useRef(false);

  const resetZoom = useCallback(() => {
    setScale(MIN_SCALE);
    setOffset({ x: 0, y: 0 });
    setIsDragging(false);
    dragRef.current = null;
    suppressNextClickRef.current = false;
  }, []);

  const applyScale = useCallback((updater: number | ((prev: number) => number)) => {
    setScale((prev) => {
      const raw = typeof updater === 'function' ? updater(prev) : updater;
      const clamped = Math.min(MAX_SCALE, Math.max(MIN_SCALE, Math.round(raw * 100) / 100));
      if (clamped <= MIN_SCALE) {
        setOffset({ x: 0, y: 0 });
      }
      return clamped;
    });
  }, []);

  useEffect(() => {
    resetZoom();
    setUseFallbackPreview(false);
  }, [imageUrl, resetZoom]);

  useEffect(() => {
    if (!imageUrl) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation?.();
        resetZoom();
        closeImagePreview();
      }
    };
    document.addEventListener('keydown', handleKeyDown, true);
    return () => document.removeEventListener('keydown', handleKeyDown, true);
  }, [imageUrl, closeImagePreview, resetZoom]);

  if (!imageUrl) return null;

  const isJxlUrl = /\.jxl(?:[?#]|$)/i.test(imageUrl);
  const jxlPreviewFallbackUrl = isJxlUrl
    ? imageUrl.replace(/\.jxl(?=[?#]|$)/i, '_thumb.webp')
    : null;
  const displaySrc = useFallbackPreview && jxlPreviewFallbackUrl ? jxlPreviewFallbackUrl : imageUrl;

  // Fixed positioning escapes App's 32px title bar and 1px divider. Keep the
  // preview below that native-control area without changing browser layout.
  const topInsetClass = isElectron() ? 'top-[var(--titlebar-inset)]' : 'top-0';
  const zoomPercent = Math.round(scale * 100);

  const handleClose = () => {
    resetZoom();
    closeImagePreview();
  };

  const handleWheel = (e: React.WheelEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const delta = e.deltaY < 0 ? SCALE_STEP : -SCALE_STEP;
    applyScale((prev) => prev + delta);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLImageElement>) => {
    if (scale <= MIN_SCALE || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture?.(e.pointerId);
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      originX: offset.x,
      originY: offset.y,
      moved: false,
    };
    setIsDragging(true);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLImageElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    if (Math.abs(dx) > 3 || Math.abs(dy) > 3) {
      drag.moved = true;
    }
    const maxPanX = Math.max(200, ((typeof window !== 'undefined' ? window.innerWidth : 1000) * (scale - 1)) * 0.6);
    const maxPanY = Math.max(200, ((typeof window !== 'undefined' ? window.innerHeight : 800) * (scale - 1)) * 0.6);
    const nextX = Math.min(maxPanX, Math.max(-maxPanX, drag.originX + dx));
    const nextY = Math.min(maxPanY, Math.max(-maxPanY, drag.originY + dy));
    setOffset({ x: nextX, y: nextY });
  };

  const handlePointerEnd = (e: React.PointerEvent<HTMLImageElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    if (drag.moved) {
      suppressNextClickRef.current = true;
    }
    if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    dragRef.current = null;
    setIsDragging(false);
  };

  const handleImageClick = (e: React.MouseEvent<HTMLImageElement>) => {
    e.stopPropagation();
    if (suppressNextClickRef.current) {
      suppressNextClickRef.current = false;
      return;
    }
    applyScale((prev) => (prev > MIN_SCALE ? MIN_SCALE : 2));
  };

  const handleImageDoubleClick = (e: React.MouseEvent<HTMLImageElement>) => {
    e.stopPropagation();
    if (e.detail === 0) {
      applyScale((prev) => (prev > MIN_SCALE ? MIN_SCALE : 2));
    }
  };

  const overlay = (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t('chat:preview.alt')}
      className={`fixed inset-x-0 bottom-0 z-[210] flex items-center justify-center bg-surface-overlay animate-fade-in cursor-pointer overflow-hidden ${topInsetClass}`}
      onClick={handleClose}
      onWheel={handleWheel}
    >
      {/* Toolbar: zoom out, reset/percentage, zoom in, download, copy, close */}
      <div
        className="absolute top-4 right-4 flex items-center gap-1.5 z-10 rounded-lg bg-black/50 backdrop-blur-sm px-2 py-1.5 border border-white/10"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          className="p-1 text-white/70 hover:text-white disabled:opacity-40 disabled:pointer-events-none transition-colors"
          onClick={(e) => {
            e.stopPropagation();
            applyScale((prev) => prev - SCALE_STEP);
          }}
          disabled={scale <= MIN_SCALE}
          aria-label={t('common:imagePreview.zoomOut')}
          title={t('common:imagePreview.zoomOut')}
        >
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <circle cx="11" cy="11" r="7" />
            <path strokeLinecap="round" d="M21 21l-4.35-4.35M8 11h6" />
          </svg>
        </button>
        <button
          type="button"
          className="px-1.5 py-0.5 text-xs font-medium tabular-nums text-white/80 hover:text-white disabled:opacity-60 transition-colors min-w-[3rem] text-center"
          onClick={(e) => {
            e.stopPropagation();
            resetZoom();
          }}
          disabled={scale === MIN_SCALE}
          aria-label={t('common:imagePreview.resetZoom')}
          title={t('common:imagePreview.resetZoom')}
        >
          {t('common:units.percent', { value: zoomPercent })}
        </button>
        <button
          type="button"
          className="p-1 text-white/70 hover:text-white disabled:opacity-40 disabled:pointer-events-none transition-colors"
          onClick={(e) => {
            e.stopPropagation();
            applyScale((prev) => prev + SCALE_STEP);
          }}
          disabled={scale >= MAX_SCALE}
          aria-label={t('common:imagePreview.zoomIn')}
          title={t('common:imagePreview.zoomIn')}
        >
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <circle cx="11" cy="11" r="7" />
            <path strokeLinecap="round" d="M21 21l-4.35-4.35M11 8v6M8 11h6" />
          </svg>
        </button>
        <div className="w-px h-4 bg-white/15 mx-0.5" aria-hidden="true" />
        <button
          type="button"
          className="p-1 text-white/70 hover:text-white transition-colors"
          onClick={(e) => {
            e.stopPropagation();
            saveImage(imageUrl);
          }}
          aria-label={t('chat:preview.save')}
          title={t('chat:preview.save')}
        >
          <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d="M19 9h-4V3H9v6H5l7 7 7-7zM5 18v2h14v-2H5z" />
          </svg>
        </button>
        <button
          type="button"
          className="p-1 text-white/70 hover:text-white transition-colors"
          onClick={(e) => {
            e.stopPropagation();
            copyImageToClipboard(displaySrc);
          }}
          aria-label={t('chat:preview.copy')}
          title={t('chat:preview.copy')}
        >
          <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d="M21 9v10c0 1.1-.9 2-2 2H8c-1.1 0-2-.9-2-2V5c0-1.1.9-2 2-2h7l6 6zm-2 1h-5V4H8v15h11V10zM3 15V3c0-1.1.9-2 2-2h9v2H5v12H3z" />
          </svg>
        </button>
        <button
          type="button"
          className="p-1 text-white/70 hover:text-white transition-colors"
          onClick={(e) => {
            e.stopPropagation();
            handleClose();
          }}
          aria-label={t('common:imagePreview.close')}
          title={t('common:imagePreview.close')}
        >
          <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d="M18.4 4L12 10.4L5.6 4L4 5.6L10.4 12L4 18.4L5.6 20L12 13.6L18.4 20L20 18.4L13.6 12L20 5.6L18.4 4Z" />
          </svg>
        </button>
      </div>
      <img
        src={displaySrc}
        alt={t('chat:preview.alt')}
        draggable={false}
        className={`max-w-[calc(90*var(--app-vw))] max-h-[calc(90*var(--app-vh))] object-contain rounded shadow-elevation-high select-none touch-none ${
          scale > MIN_SCALE ? (isDragging ? 'cursor-grabbing' : 'cursor-grab') : 'cursor-zoom-in'
        }`}
        style={{
          transform: `translate3d(${offset.x}px, ${offset.y}px, 0) scale(${scale})`,
          transition: isDragging ? 'none' : 'transform 120ms ease-out',
        }}
        onError={() => {
          if (!useFallbackPreview && jxlPreviewFallbackUrl) {
            setUseFallbackPreview(true);
          }
        }}
        onClick={handleImageClick}
        onDoubleClick={handleImageDoubleClick}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerEnd}
        onPointerCancel={handlePointerEnd}
      />
    </div>
  );

  return portalContainer ? createPortal(overlay, portalContainer) : overlay;
}
