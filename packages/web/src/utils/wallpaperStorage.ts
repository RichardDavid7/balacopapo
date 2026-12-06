const DB_NAME = 'balacopapo-appearance';
const STORE_NAME = 'assets';
const WALLPAPER_KEY = 'wallpaper-blob';

let memoryFallbackBlob: Blob | null = null;

function openAppearanceDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function saveWallpaperBlob(blob: Blob): Promise<void> {
  memoryFallbackBlob = blob;
  const db = await openAppearanceDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(blob, WALLPAPER_KEY);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

export async function loadWallpaperBlob(): Promise<Blob | null> {
  const db = await openAppearanceDb();
  if (!db) return memoryFallbackBlob;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(WALLPAPER_KEY);
      req.onsuccess = () => {
        const result = req.result;
        db.close();
        if (result instanceof Blob) {
          memoryFallbackBlob = result;
          resolve(result);
        } else {
          resolve(memoryFallbackBlob);
        }
      };
      req.onerror = () => {
        db.close();
        resolve(memoryFallbackBlob);
      };
    } catch {
      db.close();
      resolve(memoryFallbackBlob);
    }
  });
}

export async function clearWallpaperBlob(): Promise<void> {
  memoryFallbackBlob = null;
  const db = await openAppearanceDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(WALLPAPER_KEY);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}
