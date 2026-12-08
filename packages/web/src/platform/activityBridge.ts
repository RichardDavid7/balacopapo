import type { Activity } from '@backspace/shared';
import { api } from '../api/client';
import { useManualPresenceStore } from '../stores/manualPresenceStore';

let unsubscribe: (() => void) | null = null;
const uploadedIconCache = new Map<string, string>();
const nullIconRetryAt = new Map<string, number>();
const inflightIconUploads = new Map<string, Promise<string | null>>();
const NULL_ICON_RETRY_COOLDOWN_MS = 10_000;

async function resolveAndUploadIcon(gameName: string): Promise<string | null> {
  const key = gameName.trim().toLowerCase();
  if (!key) return null;
  const cached = uploadedIconCache.get(key);
  if (cached) return cached;
  const retryAt = nullIconRetryAt.get(key);
  if (retryAt !== undefined && Date.now() < retryAt) return null;
  const inflight = inflightIconUploads.get(key);
  if (inflight) return inflight;

  const task = (async (): Promise<string | null> => {
    try {
      const icon = await window.backspace?.getGameIcon?.(gameName);
      if (!icon?.mime || !icon?.base64) {
        nullIconRetryAt.set(key, Date.now() + NULL_ICON_RETRY_COOLDOWN_MS);
        return null;
      }
      const { url } = await api.users.uploadGameIcon(icon.mime, icon.base64);
      nullIconRetryAt.delete(key);
      uploadedIconCache.set(key, url);
      return url;
    } catch {
      return null;
    } finally {
      inflightIconUploads.delete(key);
    }
  })();

  inflightIconUploads.set(key, task);
  return task;
}

async function applyDetectedList(rawList: unknown[]): Promise<void> {
  const activities = rawList.filter((item): item is Activity => Boolean(item && typeof item === 'object' && 'name' in item));
  // Publish immediately so elapsed timer / presence updates without waiting for icon upload
  const enrichedNow = activities.map((act) => {
    if (act.assets?.largeImage) return act;
    const cached = uploadedIconCache.get(act.name.trim().toLowerCase());
    if (!cached) return act;
    return { ...act, assets: { ...(act.assets ?? {}), largeImage: cached } };
  });
  useManualPresenceStore.getState().setDetectedActivities(enrichedNow);

  // Resolve and upload any missing local game icons in the background
  const missing = enrichedNow.filter((act) => !act.assets?.largeImage);
  if (missing.length === 0) return;

  const resolved = await Promise.all(
    missing.map(async (act) => ({ name: act.name, url: await resolveAndUploadIcon(act.name) })),
  );
  const resolvedMap = new Map<string, string>();
  for (const r of resolved) {
    if (r.url) resolvedMap.set(r.name.trim().toLowerCase(), r.url);
  }
  if (resolvedMap.size === 0) return;

  const latest = useManualPresenceStore.getState().detectedActivities;
  let changed = false;
  const patched = latest.map((act) => {
    if (act.assets?.largeImage) return act;
    const url = resolvedMap.get(act.name.trim().toLowerCase());
    if (!url) return act;
    changed = true;
    return { ...act, assets: { ...(act.assets ?? {}), largeImage: url } };
  });
  if (changed) {
    useManualPresenceStore.getState().setDetectedActivities(patched);
  }
}

export function initActivityBridge(): void {
  if (unsubscribe) return; // already initialized
  if (!window.backspace?.onActivityDetected && !window.backspace?.onActivitiesDetected) return;

  // Push persisted manual game bindings to the Desktop process scanner right away
  const savedBindings = useManualPresenceStore.getState().manualBindings;
  if (savedBindings.length > 0) {
    void window.backspace.setManualBindings?.(savedBindings).catch(() => {});
  }

  if (window.backspace.onActivitiesDetected) {
    unsubscribe = window.backspace.onActivitiesDetected((list) => {
      void applyDetectedList(list);
    });
    window.backspace.getCurrentActivities?.().then((list) => {
      void applyDetectedList(Array.isArray(list) ? list : []);
    }).catch(() => {});
  } else {
    unsubscribe = window.backspace.onActivityDetected((activity) => {
      void applyDetectedList(activity ? [activity] : []);
    });
    window.backspace.getCurrentActivity?.().then((activity: unknown) => {
      void applyDetectedList(activity ? [activity] : []);
    }).catch(() => {});
  }
}

export function teardownActivityBridge(): void {
  unsubscribe?.();
  unsubscribe = null;
}
