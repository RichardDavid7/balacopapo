import React, { useState, useRef, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { useFloatingPosition } from '../../hooks/useFloatingPosition';
import { usePortalContainer } from '../../hooks/usePortalContainer';
import { useUIStore } from '../../stores/uiStore';
import { useDismissOnEscape } from '../../hooks/useDismissOnEscape';

// Shared document-level Escape listener for tooltips waiting out their hover delay.
// Keeps hovering across icons 100% free of React setState / re-renders until the
// delay actually elapses, while preserving WCAG 1.4.13 Escape cancellation.
const pendingTooltipCancels = new Set<() => void>();
let pendingEscapeAttached = false;

function handlePendingTooltipKeyDown(e: KeyboardEvent): void {
  if (e.key !== 'Escape') return;
  for (const cancel of Array.from(pendingTooltipCancels)) {
    cancel();
  }
}

function registerPendingCancel(cancel: () => void): void {
  pendingTooltipCancels.add(cancel);
  if (!pendingEscapeAttached && typeof document !== 'undefined') {
    document.addEventListener('keydown', handlePendingTooltipKeyDown);
    pendingEscapeAttached = true;
  }
}

function unregisterPendingCancel(cancel: () => void): void {
  pendingTooltipCancels.delete(cancel);
  if (pendingTooltipCancels.size === 0 && pendingEscapeAttached && typeof document !== 'undefined') {
    document.removeEventListener('keydown', handlePendingTooltipKeyDown);
    pendingEscapeAttached = false;
  }
}

interface TooltipProps {
  content: string;
  children: React.ReactNode;
  position?: 'top' | 'right' | 'bottom' | 'left';
  delay?: number;
}

export function Tooltip({ content, children, position = 'right', delay = 200 }: TooltipProps) {
  const isMobile = useUIStore((s) => s.isMobile);

  const [isVisible, setIsVisible] = useState(false);
  const visibleRef = useRef(false);
  const timeoutRef = useRef<ReturnType<typeof setTimeout>>();
  const anchorRef = useRef<HTMLDivElement>(null);
  const floatingRef = useRef<HTMLDivElement>(null);
  const portalContainer = usePortalContainer();

  const { style } = useFloatingPosition(anchorRef, floatingRef, {
    placement: position,
    offset: 8,
    enabled: isVisible,
  });

  const cancelPendingRef = useRef<() => void>(() => {});
  cancelPendingRef.current = () => {
    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current);
      timeoutRef.current = undefined;
    }
    unregisterPendingCancel(cancelPending);
  };
  const cancelPending = useCallback(() => {
    cancelPendingRef.current();
  }, []);

  const show = () => {
    cancelPending();
    registerPendingCancel(cancelPending);
    timeoutRef.current = setTimeout(() => {
      timeoutRef.current = undefined;
      unregisterPendingCancel(cancelPending);
      visibleRef.current = true;
      setIsVisible(true);
    }, delay);
  };

  const hide = useCallback(() => {
    cancelPending();
    if (visibleRef.current) {
      visibleRef.current = false;
      setIsVisible(false);
    }
  }, [cancelPending]);

  // Escape closes an open tooltip (pending tooltips are cancelled without re-rendering
  // via the shared pendingTooltipCancels listener above).
  useDismissOnEscape(!isMobile && isVisible, hide);

  useEffect(() => {
    return () => {
      cancelPending();
    };
  }, [cancelPending]);

  // No tooltips on touch devices: render the children unwrapped. This has to
  // sit below every hook call, because isMobile flips when the viewport
  // crosses the mobile breakpoint, and an early return above the hooks would
  // change the hook count between two renders of the same component.
  if (isMobile) return <>{children}</>;

  return (
    <div ref={anchorRef} className="relative inline-flex" onMouseEnter={show} onMouseLeave={hide}>
      {children}
      {isVisible && createPortal(
        <div
          ref={floatingRef}
          role="tooltip"
          style={style}
          className="px-3 py-1.5 text-sm font-medium text-txt-primary glass rounded-md whitespace-nowrap pointer-events-none"
        >
          {content}
        </div>,
        portalContainer,
      )}
    </div>
  );
}
