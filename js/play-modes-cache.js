/**
 * Last-known /config feature flags for the 选择玩法 sheet.
 * Used only to paint the list immediately; the next /config response overwrites it.
 * Prices and rules are not stored here.
 */

export const PLAY_MODES_CACHE_KEY = 'stockgame.playModes.v1';

export function normalizePlayModesFeatures(features) {
  if (!features || typeof features !== 'object') return null;
  const out = {};
  for (const [k, v] of Object.entries(features)) {
    if (typeof v === 'boolean') out[k] = v;
  }
  return Object.keys(out).length ? out : null;
}

export function serializePlayModesCache(features) {
  const normalized = normalizePlayModesFeatures(features);
  if (!normalized) return null;
  return JSON.stringify({ v: 1, features: normalized });
}

export function parsePlayModesCache(raw) {
  try {
    const data = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!data || data.v !== 1) return null;
    return normalizePlayModesFeatures(data.features);
  } catch {
    return null;
  }
}

export function readPlayModesCache(storage = globalThis.localStorage) {
  if (!storage) return null;
  try {
    return parsePlayModesCache(storage.getItem(PLAY_MODES_CACHE_KEY));
  } catch {
    return null;
  }
}

export function writePlayModesCache(features, storage = globalThis.localStorage) {
  const payload = serializePlayModesCache(features);
  if (!payload || !storage) return false;
  try {
    storage.setItem(PLAY_MODES_CACHE_KEY, payload);
    return true;
  } catch {
    return false;
  }
}
