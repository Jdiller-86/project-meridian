import { restoreGameState, type GameState } from '@meridian/sim-core';

import type { HistoryEntry } from '../ui/eventHistory.js';

export interface CampaignSave { state: GameState; history: HistoryEntry[]; tutorial?: string }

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
    req.onsuccess = () => {
      req.result.onversionchange = () => req.result.close();
      resolve(req.result);
    };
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
    const stream = new Blob([val as BlobPart])
      .stream()
      .pipeThrough(new DecompressionStream('gzip'));
    return await new Response(stream).text();
  }
  return null;
}

export async function saveGameState(slot: 'autosave' | 'manual', state: GameState, history: HistoryEntry[] = [], tutorial?: string): Promise<void> {
  const payload = await compressString(JSON.stringify({ ...state, eventHistory: history, tutorial }));
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error ?? new Error('Save interrupted'));
      tx.objectStore(STORE_NAME).put(payload, slot);
    });
  } finally {
    db.close();
  }
}

export async function loadCampaign(slot: 'autosave' | 'manual'): Promise<CampaignSave | null> {
  const db = await openDb();
  try {
    const raw = await new Promise<unknown>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(slot);
      tx.oncomplete = () => resolve(req.result);
      tx.onabort = () => reject(tx.error ?? new Error('Load interrupted'));
    });
    if (raw === undefined) return null;
    const json = await decompressValue(raw);
    if (!json) throw new Error('Unreadable save format');
    const { eventHistory, tutorial, ...rawState } = JSON.parse(json);
    const game = restoreGameState(rawState);
    if (game.civs.filter((c) => c.isHuman && c.templateId !== 'barbarians').length !== 1)
      throw new Error('No playable civilization');
    const history: HistoryEntry[] = Array.isArray(eventHistory) ? eventHistory.filter(entry =>
      Number.isInteger(entry?.turn) && typeof entry.title === 'string' && typeof entry.body === 'string') : [];
    return { state: game, history, tutorial: typeof tutorial === 'string' ? tutorial : undefined };
  } finally {
    db.close();
  }
}

export async function loadGameState(slot: 'autosave' | 'manual'): Promise<GameState | null> {
  return (await loadCampaign(slot))?.state ?? null;
}
