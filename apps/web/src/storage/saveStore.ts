import { restoreGameState, type GameState } from '@meridian/sim-core';

const DB_NAME = 'project-meridian-db';
const STORE_NAME = 'saves';
const DB_VERSION = 1;

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function compressString(input: string): Promise<Uint8Array | string> {
  if (typeof CompressionStream === 'undefined') return input;
  try {
    const stream = new Blob([input]).stream().pipeThrough(new CompressionStream('gzip'));
    const buf = await new Response(stream).arrayBuffer();
    return new Uint8Array(buf);
  } catch {
    return input;
  }
}

async function decompressValue(val: unknown): Promise<string | null> {
  if (typeof val === 'string') return val;
  if (val instanceof Uint8Array && typeof DecompressionStream !== 'undefined') {
    const stream = new Blob([val as BlobPart]).stream().pipeThrough(new DecompressionStream('gzip'));
    return await new Response(stream).text();
  }
  return null;
}

export async function saveGameState(
  slot: 'autosave' | 'manual',
  state: GameState,
): Promise<void> {
  const db = await openDb();
  const payload = await compressString(JSON.stringify(state));
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(payload, slot);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

export async function loadGameState(
  slot: 'autosave' | 'manual',
): Promise<GameState | null> {
  const db = await openDb();
  const raw = await new Promise<unknown>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).get(slot);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  db.close();
  if (!raw) return null;
  const json = await decompressValue(raw);
  if (!json) return null;
  return restoreGameState(JSON.parse(json) as GameState);
}

export async function clearSaves(): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}
