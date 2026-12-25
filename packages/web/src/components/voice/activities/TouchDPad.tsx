import { useCallback } from 'react';

interface TouchDPadProps {
  showAction?: boolean;
  actionLabel?: string;
}

function fireKey(type: 'keydown' | 'keyup', key: string) {
  window.dispatchEvent(new KeyboardEvent(type, { key, bubbles: true }));
}

export function TouchDPad({ showAction = false, actionLabel = '●' }: TouchDPadProps) {
  const bind = useCallback((key: string) => ({
    onPointerDown: (e: React.PointerEvent) => {
      e.preventDefault();
      fireKey('keydown', key);
    },
    onPointerUp: (e: React.PointerEvent) => {
      e.preventDefault();
      fireKey('keyup', key);
    },
    onPointerLeave: () => fireKey('keyup', key),
    onPointerCancel: () => fireKey('keyup', key),
  }), []);

  const btnCls =
    'w-11 h-11 rounded-xl bg-surface-base/90 active:bg-accent-primary/30 border border-white/10 text-txt-primary text-base font-bold flex items-center justify-center select-none touch-none';

  return (
    <div className="flex items-center justify-center gap-6 pt-1 select-none desktop:hidden">
      <div className="grid grid-cols-3 gap-1.5">
        <div />
        <button type="button" className={btnCls} {...bind('ArrowUp')}>
          {/* i18n-check: allow-literal directional arrow */}
          ▲
        </button>
        <div />
        <button type="button" className={btnCls} {...bind('ArrowLeft')}>
          {/* i18n-check: allow-literal directional arrow */}
          ◀
        </button>
        <button type="button" className={btnCls} {...bind('ArrowDown')}>
          {/* i18n-check: allow-literal directional arrow */}
          ▼
        </button>
        <button type="button" className={btnCls} {...bind('ArrowRight')}>
          {/* i18n-check: allow-literal directional arrow */}
          ▶
        </button>
      </div>
      {showAction && (
        <button
          type="button"
          className="w-14 h-14 rounded-full bg-accent-primary/25 active:bg-accent-primary/50 border border-accent-primary/50 text-accent-primary text-lg font-bold flex items-center justify-center select-none touch-none"
          {...bind(' ')}
        >
          {actionLabel}
        </button>
      )}
    </div>
  );
}
