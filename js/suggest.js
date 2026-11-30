// suggest.js — Phantom_Zero613 video suggestion engine.
//
// Dependency-free ES module. Works in the browser (import from a
// <script type="module">) and in plain Node (used by test.mjs).
// No Node-only APIs are used anywhere in this file.
//
// Scoring model (deliberately simple and explainable):
//   +3 for each shared character  (same singer = strongest signal)
//   +2 for the same series
//   +1 for each shared vibe/energy tag
// The entry itself is excluded, zero-score entries are excluded,
// and ties break deterministically by title (A-Z).

export const WEIGHTS = {
  character: 3,
  series: 2,
  tag: 1,
};

function sharedItems(a, b) {
  const setB = new Set(b ?? []);
  return (a ?? []).filter((item) => setB.has(item));
}

/**
 * Score one candidate against the entry being watched.
 * Returns 0 when there is no overlap at all.
 */
export function scoreFor(entry, candidate) {
  let score = 0;

  score += WEIGHTS.character * sharedItems(entry.characters, candidate.characters).length;

  if (entry.series && candidate.series && entry.series === candidate.series) {
    score += WEIGHTS.series;
  }

  score += WEIGHTS.tag * sharedItems(entry.tags, candidate.tags).length;

  return score;
}

/**
 * Suggest up to `n` other catalog entries related to `entry`.
 *
 * @param {object} entry   The catalog entry the visitor is watching.
 * @param {Array}  catalog Array of catalog entries (e.g. catalog.json's "entries").
 * @param {number} n       Max number of suggestions (default 5).
 * @returns {Array<{entry: object, score: number}>} Best first;
 *          score ties break by title A-Z so results are deterministic.
 */
export function suggestFor(entry, catalog, n = 5) {
  if (!entry || !Array.isArray(catalog)) return [];

  return catalog
    .filter((candidate) => candidate !== entry && candidate.title !== entry.title)
    .map((candidate) => ({ entry: candidate, score: scoreFor(entry, candidate) }))
    .filter((result) => result.score > 0)
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return a.entry.title.localeCompare(b.entry.title);
    })
    .slice(0, Math.max(0, n));
}

// ---------------------------------------------------------------------------
// Personal layer — suggestPersonal(profile, catalog, n)
//
// The profile describes ONE visitor:
//   { history:   [titles watched, most recent LAST],
//     favorites: [character names the visitor ❤️'d] }
//
// The profile lives ONLY in the visitor's own browser storage on their
// own device (see README). Nothing here sends it anywhere.
//
// Instead of scoring a candidate against a single watched entry, we
// first build a TASTE VECTOR from the whole profile — weighted counts
// of the characters / series / tags the visitor has shown they like:
//
//   - Each history entry adds its characters, series, and tags to the
//     vector. RECENCY: entries are weighted on a ramp from 1.0 (oldest
//     in history) up to RECENCY_MAX (most recent), so what they watched
//     lately counts a bit more than what they watched first. A history
//     of one entry is just weight 1.0.
//   - Each favorite character adds FAVORITE_WEIGHT to that character's
//     count — a deliberate ❤️ counts like having watched that singer
//     FAVORITE_WEIGHT times over. This is the strongest single signal.
//
// Candidates are then scored against the vector with the same unit
// weights as suggestFor (+3 character, +2 series, +1 tag), multiplied
// by the vector counts:
//
//   score = 3 * sum(taste[character] for candidate's characters)
//         + 2 * taste[candidate.series]        (if the series was seen)
//         + 1 * sum(taste[tag] for candidate's tags)
//
// Anything already in the visitor's history is excluded (no point
// suggesting what they just watched), zero-score entries are excluded,
// and ties break by title A–Z, same as suggestFor.
// ---------------------------------------------------------------------------

export const PERSONAL_WEIGHTS = {
  recencyMax: 1.5, // weight of the most recent history entry (oldest = 1.0)
  favorite: 2, // taste-vector count added per favorite character
};

/**
 * A fresh, empty visitor profile.
 * @returns {{history: string[], favorites: string[]}}
 */
export function emptyProfile() {
  return { history: [], favorites: [] };
}

function buildTasteVector(profile, catalog) {
  const byTitle = new Map((catalog ?? []).map((e) => [e.title, e]));
  const taste = { characters: new Map(), series: new Map(), tags: new Map() };
  const bump = (map, key, amount) => {
    if (key) map.set(key, (map.get(key) ?? 0) + amount);
  };

  const history = Array.isArray(profile?.history) ? profile.history : [];
  history.forEach((title, i) => {
    const entry = byTitle.get(title);
    if (!entry) return; // title not in catalog (anymore) — skip it
    // Recency ramp: oldest entry weighs 1.0, newest weighs RECENCY_MAX.
    const weight =
      history.length > 1
        ? 1 + (PERSONAL_WEIGHTS.recencyMax - 1) * (i / (history.length - 1))
        : 1;
    for (const c of entry.characters ?? []) bump(taste.characters, c, weight);
    bump(taste.series, entry.series, weight);
    for (const t of entry.tags ?? []) bump(taste.tags, t, weight);
  });

  const favorites = Array.isArray(profile?.favorites) ? profile.favorites : [];
  for (const c of favorites) bump(taste.characters, c, PERSONAL_WEIGHTS.favorite);

  return taste;
}

function scoreAgainstTaste(taste, candidate) {
  let score = 0;
  for (const c of candidate.characters ?? []) {
    score += WEIGHTS.character * (taste.characters.get(c) ?? 0);
  }
  if (candidate.series) {
    score += WEIGHTS.series * (taste.series.get(candidate.series) ?? 0);
  }
  for (const t of candidate.tags ?? []) {
    score += WEIGHTS.tag * (taste.tags.get(t) ?? 0);
  }
  return score;
}

/**
 * Suggest up to `n` catalog entries for one visitor, based on their
 * watch history and favorite characters.
 *
 * @param {object} profile { history: string[], favorites: string[] }
 * @param {Array}  catalog Array of catalog entries.
 * @param {number} n       Max number of suggestions (default 5).
 * @returns {Array<{entry: object, score: number}>} Best first;
 *          score ties break by title A–Z so results are deterministic.
 */
export function suggestPersonal(profile, catalog, n = 5) {
  if (!profile || !Array.isArray(catalog)) return [];

  const watched = new Set(Array.isArray(profile.history) ? profile.history : []);
  const taste = buildTasteVector(profile, catalog);

  return catalog
    .filter((candidate) => !watched.has(candidate.title))
    .map((candidate) => ({ entry: candidate, score: scoreAgainstTaste(taste, candidate) }))
    .filter((result) => result.score > 0)
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return a.entry.title.localeCompare(b.entry.title);
    })
    .slice(0, Math.max(0, n));
}

export default suggestFor;
