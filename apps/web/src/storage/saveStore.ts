import { scenarioById, CIVS_BY_ID } from '@meridian/content';
import { restoreGameState, type GameState } from '@meridian/sim-core';

import { restoreHistory, type HistoryEntry } from '../ui/eventHistory.js';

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

export interface SaveInfo {
  id: string;
  campaignId: string;
  name: string;
  civilization: string;
  turn: number;
  seed?: number;
  scenarioName?: string;
  updated: number;
}

export function newSlot(kind: 'campaign' | 'save') {
  return kind + '-' + Array.from(crypto.getRandomValues(new Uint32Array(4)), n => n.toString(16).padStart(8, '0')).join('');
}

export function civilizationName(state: GameState) {
  const human = state.civs.find(c => c.isHuman)!;
  return CIVS_BY_ID[human.templateId]?.name ?? human.templateId;
}

function summary(id: string, campaignId: string, state: GameState, name?: string): SaveInfo {
  const civilization = civilizationName(state);
  const scenarioName = state.scenarioId && scenarioById(state.scenarioId)?.name;
  return {id, campaignId, civilization, ...(scenarioName && {scenarioName}), turn: state.turn, seed: state.seed, updated: Date.now(),
    name: name ?? (id === campaignId ? scenarioName ?? civilization + ' campaign' : 'Manual save')};
}

function serialize({state, history, tutorial}: CampaignSave) {
  return {...state, eventHistory: history, tutorial};
}

function decode(data: GameState & {eventHistory?: unknown; tutorial?: unknown}): CampaignSave {
  const { eventHistory, tutorial, ...rawState } = data;
  const game = restoreGameState(rawState);
  if (game.civs.filter(c => c.isHuman && c.templateId !== 'barbarians').length !== 1)
    throw new Error('No playable civilization');
  const history = restoreHistory(eventHistory, game);
  return {state: game, history, tutorial: typeof tutorial === 'string' ? tutorial : undefined};
}

async function transaction<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => () => T): Promise<T> {
  const db = await openDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, mode);
      tx.onabort = () => reject(tx.error ?? new Error('Save operation interrupted'));
      try {
        const result = action(tx.objectStore(STORE_NAME));
        tx.oncomplete = () => resolve(result());
      } catch (error) {
        tx.abort();
        reject(error);
      }
    });
  } finally {
    db.close();
  }
}

export async function saveGameState(id: string, state: GameState, history: HistoryEntry[] = [], tutorial?: string,
  campaignId = id === 'manual' ? 'legacy-manual-campaign' : id, name?: string, previous?: SaveInfo) {
  const info = summary(id, campaignId, state, name);
  if (previous) info.updated = Math.max(info.updated, previous.updated + 1);
  const payload = await compressString(JSON.stringify(serialize({state, history, tutorial})));
  await transaction('readwrite', store => {
    const put = () => {
      store.put(payload, id);
      store.put(info, 'info/' + id);
    };
    if (previous) ifUnchanged(store, previous, put);
    else put();
    return () => undefined;
  });
}

export async function loadCampaign(id: string): Promise<CampaignSave | null> {
  const raw = await transaction('readonly', store => {
    const req = store.get(id);
    return () => req.result;
  });
  if (raw === undefined) return null;
  const json = await decompressValue(raw);
  if (!json) throw new Error('Unreadable save format');
  return decode(JSON.parse(json));
}

export async function listSaves(): Promise<SaveInfo[]> {
  const {items, legacy} = await transaction('readonly', store => {
    const info = store.getAll(IDBKeyRange.bound('info/', 'info0', false, true));
    const keys = ['autosave', 'manual'].map(id => store.getKey(id));
    return () => ({items: info.result as SaveInfo[], legacy: keys.map(k => k.result)});
  });
  // Old builds stored just the two payloads. Leave them untouched until explicitly saved.
  for (const id of legacy) {
    if (typeof id !== 'string' || items.some(item => item.id === id)) continue;
    const campaignId = id === 'autosave' ? id : 'legacy-manual-campaign';
    const old = await loadCampaign(id).catch(() => null);
    const info = old ? summary(id, campaignId, old.state) :
      {id, campaignId, name: 'Previous ' + id + ' save', civilization: '', turn: 0, updated: 0};
    items.push({...info, updated: 0});
  }
  return items.sort((a,b) => b.updated - a.updated || a.name.localeCompare(b.name));
}

// A confirmation in one tab must not replace a newer save from a second tab.
function ifUnchanged(store: IDBObjectStore, info: SaveInfo, change: () => void) {
  const req = store.get('info/' + info.id);
  req.onsuccess = () => {
    if (req.result?.updated === info.updated) change();
    else if (!req.result && info.updated === 0) {
      const legacy = store.getKey(info.id);
      legacy.onsuccess = () => { if (legacy.result) change(); else store.transaction.abort(); };
    } else store.transaction.abort();
  };
}

export async function deleteSave(info: SaveInfo) {
  await transaction('readwrite', store => {
    ifUnchanged(store, info, () => {
      store.delete(info.id);
      store.delete('info/' + info.id);
    });
    return () => undefined;
  });
}

export async function saveCompressedJson(key: string, value: unknown): Promise<void> {
  const payload = await compressString(JSON.stringify(value));
  await transaction('readwrite', store => {
    store.put(payload, 'table/' + key);
    return () => undefined;
  });
}

export async function loadCompressedJson<T>(key: string): Promise<T | null> {
  const raw = await transaction('readonly', store => {
    const req = store.get('table/' + key);
    return () => req.result;
  });
  if (raw === undefined) return null;
  const json = await decompressValue(raw);
  if (!json) return null;
  try {
    return JSON.parse(json) as T;
  } catch {
    return null;
  }
}

export async function deleteCompressedJson(key: string): Promise<void> {
  await transaction('readwrite', store => {
    store.delete('table/' + key);
    return () => undefined;
  });
}

export async function loadGameState(id: string): Promise<GameState | null> {
  return (await loadCampaign(id))?.state ?? null;
}

export function saveFile(info: SaveInfo, game: CampaignSave) {
  return new Blob([JSON.stringify({format: 'project-meridian', version: 1, name: info.name,
    campaign: serialize(game)})], {type: 'application/json'});
}

export async function importSaveFile(file: File) {
  const data = JSON.parse(await file.text());
  if (data?.format !== 'project-meridian' || data.version !== 1 || !data.campaign)
    throw new Error('Unsupported save file');
  const game = decode(data.campaign);
  const name = (typeof data.name === 'string' && data.name.trim().slice(0, 80)) || civilizationName(game.state);
  await saveGameState(newSlot('save'), game.state, game.history, game.tutorial, newSlot('campaign'), name);
}
