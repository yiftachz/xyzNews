// Everything about the user lives here, in localStorage only. Nothing is ever sent anywhere
// (the only network call involving user data is the optional GitHub token, sent only to api.github.com).
import { emptyModel } from './rank.js';

const KEYS = {
  prefs: 'xyznews.prefs.v1',
  model: 'xyznews.model.v1',
  history: 'xyznews.history.v1',
  token: 'xyznews.githubToken', // kept apart so it can never end up in an export
};
const HISTORY_DAYS = 10; // feed keeps 7 days; remember a little longer

export function defaultPrefs() {
  return {
    version: 1,
    onboarded: false,
    mediaTypes: [],
    topics: [],
    exploreRate: 0.25,
    showImages: true,
    blockedSources: [],
    // Choices the user has already been shown, so new ones can be marked "new".
    knownMediaTypes: [],
    knownTopics: [],
  };
}

// seen: id -> time first seen; hidden: id -> time hidden (thumbs down); votes: id -> 'up' | 'down'
export function emptyHistory() {
  return { seen: {}, hidden: {}, votes: {} };
}

function read(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? { ...fallback, ...JSON.parse(raw) } : fallback;
  } catch {
    return fallback;
  }
}

export const loadPrefs = () => read(KEYS.prefs, defaultPrefs());
export const savePrefs = (p) => localStorage.setItem(KEYS.prefs, JSON.stringify(p));
export const loadModel = () => read(KEYS.model, emptyModel());
export const saveModel = (m) => localStorage.setItem(KEYS.model, JSON.stringify(m));

export function loadHistory(now = Date.now()) {
  const h = read(KEYS.history, emptyHistory());
  const cutoff = now - HISTORY_DAYS * 864e5;
  for (const map of [h.seen, h.hidden]) for (const [id, t] of Object.entries(map)) if (t < cutoff) delete map[id];
  for (const id of Object.keys(h.votes)) if (!h.seen[id] && !h.hidden[id]) delete h.votes[id];
  return h;
}
export const saveHistory = (h) => localStorage.setItem(KEYS.history, JSON.stringify(h));

export const loadToken = () => localStorage.getItem(KEYS.token) || '';
export const saveToken = (t) => (t ? localStorage.setItem(KEYS.token, t) : localStorage.removeItem(KEYS.token));

// ---------- export / import (never includes the token) ----------

export function exportData({ prefs, model, history }) {
  return { app: 'xyzNews', kind: 'preferences', version: 1, exported_at: new Date().toISOString(), prefs, model, history };
}

// Returns { prefs, model, history } or throws with a readable message.
export function parseImport(json) {
  let data;
  try { data = JSON.parse(json); } catch { throw new Error('That file is not valid JSON.'); }
  if (data?.app !== 'xyzNews' || data.kind !== 'preferences') throw new Error('That file is not an xyzNews preferences export.');
  if (typeof data.prefs !== 'object' || typeof data.model !== 'object') throw new Error('The file is missing preferences or learning data.');
  const prefs = { ...defaultPrefs(), ...data.prefs };
  delete prefs.token; // belt and braces: tokens never travel in files
  return {
    prefs,
    model: { ...emptyModel(), ...data.model },
    history: { ...emptyHistory(), ...(data.history || {}) },
  };
}
