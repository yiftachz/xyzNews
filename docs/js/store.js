// Everything about the user lives here, in localStorage only. Nothing is ever sent anywhere.
const PREFS_KEY = 'xyznews.prefs.v1';

export function defaultPrefs() {
  return {
    version: 1,
    onboarded: false,
    mediaTypes: [],
    topics: [],
    // Choices the user has already been shown, so new ones can be marked "new".
    knownMediaTypes: [],
    knownTopics: [],
  };
}

export function loadPrefs() {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    return raw ? { ...defaultPrefs(), ...JSON.parse(raw) } : defaultPrefs();
  } catch {
    return defaultPrefs();
  }
}

export function savePrefs(prefs) {
  localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
}
