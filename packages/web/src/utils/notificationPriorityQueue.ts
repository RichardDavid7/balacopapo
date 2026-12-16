export type DeferredAlertKind = 'os' | 'sound';

interface DeferredAlertEntry {
  kind: DeferredAlertKind;
  origin: string;
  channelId: string;
  messageId: string;
  timer: ReturnType<typeof setTimeout>;
  onFire: () => void;
}

const pendingAlerts = new Map<string, DeferredAlertEntry>();

function entryKey(kind: DeferredAlertKind, channelId: string): string {
  return `${kind}:${channelId}`;
}

/**
 * Compares two message IDs (snowflake decimal strings when numeric, otherwise
 * equality). Returns true when `candidateId` is at least as new as `targetId`.
 */
export function isMessageIdAtLeast(candidateId: string | undefined, targetId: string): boolean {
  if (!candidateId) return false;
  if (candidateId === targetId) return true;
  if (/^\d+$/.test(candidateId) && /^\d+$/.test(targetId)) {
    try {
      return BigInt(candidateId) >= BigInt(targetId);
    } catch {
      return false;
    }
  }
  return false;
}

export interface ScheduleDeferredAlertParams {
  kind: DeferredAlertKind;
  origin: string;
  channelId: string;
  messageId: string;
  delayMs: number;
  onFire: () => void;
}

/**
 * Schedules a deferred notification/sound for a channel when another device
 * of this user is currently active.
 *
 * If an alert of the same kind is already pending for `channelId`, its latest
 * `messageId` and `onFire` callback are updated without resetting the countdown
 * so continuous bursts in a busy channel do not postpone escalation forever.
 */
export function scheduleDeferredAlert({
  kind,
  origin,
  channelId,
  messageId,
  delayMs,
  onFire,
}: ScheduleDeferredAlertParams): void {
  if (delayMs <= 0) {
    onFire();
    return;
  }

  const key = entryKey(kind, channelId);
  const existing = pendingAlerts.get(key);
  if (existing) {
    existing.origin = origin;
    existing.messageId = isMessageIdAtLeast(messageId, existing.messageId)
      ? messageId
      : existing.messageId;
    existing.onFire = onFire;
    return;
  }

  const timer = setTimeout(() => {
    const entry = pendingAlerts.get(key);
    if (!entry || entry.timer !== timer) return;
    pendingAlerts.delete(key);
    entry.onFire();
  }, delayMs);

  pendingAlerts.set(key, {
    kind,
    origin,
    channelId,
    messageId,
    timer,
    onFire,
  });
}

/**
 * Cancels deferred alerts for `channelId`. When `upToMessageId` is provided
 * (e.g. from a cross-device `channel_ack`), cancels only entries whose message
 * has been read (`upToMessageId >= entry.messageId`). When omitted (e.g. user
 * opened the channel on this device), cancels unconditionally.
 */
export function cancelDeferredAlertsForChannel(channelId: string, upToMessageId?: string): void {
  for (const kind of ['os', 'sound'] as const) {
    const key = entryKey(kind, channelId);
    const entry = pendingAlerts.get(key);
    if (!entry) continue;
    if (upToMessageId !== undefined && !isMessageIdAtLeast(upToMessageId, entry.messageId)) {
      continue;
    }
    clearTimeout(entry.timer);
    pendingAlerts.delete(key);
  }
}

/** Cancels deferred alerts for a specific deleted message when it was the pending alert. */
export function cancelDeferredAlertForMessage(channelId: string, messageId: string): void {
  for (const kind of ['os', 'sound'] as const) {
    const key = entryKey(kind, channelId);
    const entry = pendingAlerts.get(key);
    if (!entry || entry.messageId !== messageId) continue;
    clearTimeout(entry.timer);
    pendingAlerts.delete(key);
  }
}

/** Immediately fires any deferred alerts waiting for `origin` (e.g. active device went idle/offline). */
export function flushDeferredAlertsForOrigin(origin: string): void {
  const toFire: DeferredAlertEntry[] = [];
  for (const [key, entry] of pendingAlerts) {
    if (entry.origin === origin) {
      clearTimeout(entry.timer);
      pendingAlerts.delete(key);
      toFire.push(entry);
    }
  }
  for (const entry of toFire) {
    entry.onFire();
  }
}

export function clearAllDeferredAlerts(): void {
  for (const entry of pendingAlerts.values()) {
    clearTimeout(entry.timer);
  }
  pendingAlerts.clear();
}

export function getPendingDeferredAlertCount(): number {
  return pendingAlerts.size;
}
