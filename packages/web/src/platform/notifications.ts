import { isElectron } from './platform';

export interface NotificationOptions {
  channelId?: string;
  spaceId?: string;
  userId?: string;
}

export type AppVoiceIndicator = 'none' | 'muted' | 'deafened';

const clicks = new EventTarget();

/** One subscription per mounted controller, including older desktop bridges. */
export function onNotificationClick(callback: (options: NotificationOptions) => void): () => void {
  const handler = (event: Event) => callback((event as CustomEvent<NotificationOptions>).detail);
  clicks.addEventListener('click', handler);
  const unsubscribe = window.backspace?.onNotificationClick?.(callback);
  return () => {
    clicks.removeEventListener('click', handler);
    unsubscribe?.();
  };
}

export function sendNotification(title: string, body: string, options?: NotificationOptions): void {
  if (isElectron()) {
    window.backspace!.showNotification(title, body, options);
  } else if ('Notification' in window && Notification.permission === 'granted') {
    const notification = new Notification(title, { body, icon: '/icons/icon-192.png' });
    notification.onclick = () => {
      window.focus();
      notification.close();
      if (options) clicks.dispatchEvent(new CustomEvent('click', { detail: options }));
    };
  }
}

export function requestNotificationPermission(): Promise<boolean> {
  if (isElectron()) return Promise.resolve(true);
  if (!('Notification' in window)) return Promise.resolve(false);
  return Notification.requestPermission().then((p) => p === 'granted');
}

// ─── Browser Tab Favicon Indicator Dots (non-Electron fallback) ─────────────

let browserUnreadCount = 0;
let browserVoiceState: AppVoiceIndicator = 'none';
let baseFaviconImage: HTMLImageElement | null = null;
let baseFaviconLoading = false;
let originalFaviconHrefs: Map<HTMLLinkElement, string> | null = null;

function captureOriginalFavicons(): HTMLLinkElement[] {
  if (typeof document === 'undefined') return [];
  const links = Array.from(document.querySelectorAll<HTMLLinkElement>('link[rel="icon"]'));
  if (!originalFaviconHrefs && links.length > 0) {
    originalFaviconHrefs = new Map(links.map((el) => [el, el.getAttribute('href') ?? '/icons/favicon-32.png']));
  }
  return links;
}

function drawCanvasDot(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
  fill: string,
  drawMinusBar: boolean,
): void {
  ctx.beginPath();
  ctx.arc(cx, cy, r + 1.8, 0, Math.PI * 2);
  ctx.fillStyle = '#0b0b10';
  ctx.fill();

  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = fill;
  ctx.fill();

  if (drawMinusBar) {
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = Math.max(1.8, r * 0.34);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(cx - r * 0.5, cy);
    ctx.lineTo(cx + r * 0.5, cy);
    ctx.stroke();
  }
}

function renderBrowserFavicon(): void {
  if (typeof document === 'undefined' || isElectron()) return;
  const links = captureOriginalFavicons();
  if (links.length === 0) return;

  const hasUnread = browserUnreadCount > 0;
  const hasVoice = browserVoiceState !== 'none';
  if (!hasUnread && !hasVoice) {
    for (const link of links) {
      const orig = originalFaviconHrefs?.get(link);
      if (orig) link.href = orig;
    }
    return;
  }

  const paint = (img: HTMLImageElement) => {
    try {
      const canvas = document.createElement('canvas');
      canvas.width = 32;
      canvas.height = 32;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.clearRect(0, 0, 32, 32);
      ctx.drawImage(img, 0, 0, 32, 32);

      const r = 5.6;
      const inset = r + 0.8;
      if (hasUnread) {
        drawCanvasDot(ctx, 32 - inset, inset, r, '#38bdf8', false);
      }
      if (browserVoiceState === 'muted') {
        drawCanvasDot(ctx, 32 - inset, 32 - inset, r, '#fbbf24', false);
      } else if (browserVoiceState === 'deafened') {
        drawCanvasDot(ctx, 32 - inset, 32 - inset, r, '#f97316', true);
      }

      const dataUrl = canvas.toDataURL('image/png');
      if (dataUrl && dataUrl.startsWith('data:image/png')) {
        for (const link of links) {
          link.href = dataUrl;
        }
      }
    } catch {
      // Ignore canvas/toDataURL limitations in headless/jsdom environments
    }
  };

  if (baseFaviconImage && baseFaviconImage.complete && baseFaviconImage.naturalWidth > 0) {
    paint(baseFaviconImage);
    return;
  }
  if (baseFaviconLoading || typeof Image === 'undefined') return;
  baseFaviconLoading = true;
  const img = new Image();
  img.onload = () => {
    baseFaviconImage = img;
    baseFaviconLoading = false;
    renderBrowserFavicon();
  };
  img.onerror = () => {
    baseFaviconLoading = false;
  };
  img.src = '/icons/favicon-32.png';
}

export function updateBadgeCount(count: number): void {
  const normalized = Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 0;
  browserUnreadCount = normalized;
  if (isElectron()) {
    window.backspace!.setBadgeCount(normalized);
  } else {
    renderBrowserFavicon();
  }
}

export function updateVoiceIndicator(voiceState: AppVoiceIndicator): void {
  browserVoiceState = voiceState;
  if (isElectron()) {
    window.backspace?.setTrayVoiceState?.(voiceState);
  } else {
    renderBrowserFavicon();
  }
}
