export interface QueuedUpload {
  id: string;
  roomCode: string;
  folderId: string | null;
  memberName: string;
  passcode?: string;
  fileName: string;
  mimeType: string;
  blob: Blob;
  createdAt: number;
}

const DB_NAME = 'picsroom_offline_db';
const STORE_NAME = 'upload_queue';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE_NAME)) {
        req.result.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function enqueueOfflineUpload(entry: Omit<QueuedUpload, 'id' | 'createdAt'>): Promise<QueuedUpload> {
  const db = await openDb();
  const full: QueuedUpload = {
    ...entry,
    id: crypto.randomUUID(),
    createdAt: Date.now(),
  };
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(full);
    tx.oncomplete = () => resolve(full);
    tx.onerror = () => reject(tx.error);
  });
}

export async function getOfflineQueue(roomCode: string): Promise<QueuedUpload[]> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).getAll();
    req.onsuccess = () => {
      const all = (req.result as QueuedUpload[]) || [];
      resolve(all.filter((x) => x.roomCode === roomCode));
    };
    req.onerror = () => reject(req.error);
  });
}

export async function removeOfflineUpload(id: string): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

