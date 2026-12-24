import type { AnimeTitle, AppState, PlaybackProgress } from './types';

const STORAGE_KEY = 'anetivi_web_v1';

export const MOODS: [string, string, string][] = [
  ['😄', 'Happy', 'Comedy'],
  ['🔥', 'Excited', 'Action'],
  ['🥹', 'Emotional', 'Drama'],
  ['😍', 'Romantic', 'Romance'],
  ['😱', 'Scared', 'Horror'],
  ['🕵️', 'Curious', 'Mystery'],
  ['🌙', 'Dreamy', 'Fantasy'],
  ['🌿', 'Relaxed', 'Slice of Life'],
];

export const DEFAULT_STATE: AppState = {
  name: 'Guest',
  theme: 'dark',
  titleLang: 'english',
  quality: '720',
  defaultAudio: 'SUB',
  autoNext: true,
  autoTrailer: true,
  autoCaptions: true,
  heroIntervalSec: 2,
  saved: [],
  recent: {},
  progress: {},
  sources: {},
  reactions: {},
  notes: {},
  noteStars: {},
  terms: [],
  titles: {},
};

export function loadState(): AppState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_STATE };
    return { ...DEFAULT_STATE, ...JSON.parse(raw) };
  } catch {
    return { ...DEFAULT_STATE };
  }
}

export function saveState(state: AppState): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore quota errors
  }
}

export function epKey(id: string, ep: number): string {
  return `${id}:${ep}`;
}

export function displayTitle(t?: Partial<AnimeTitle> | null, lang: 'english' | 'japanese' = 'english'): string {
  if (!t) return '';
  if (lang === 'japanese') {
    return t.titleJapanese || t.titleRomaji || t.name || '';
  }
  return t.titleEnglish || t.name || t.titleRomaji || '';
}

export function imgSrc(t?: Partial<AnimeTitle> | null, preferBanner = false): string {
  if (!t) return '';
  if (preferBanner) {
    return t.cachedBanner || t.banner || t.cachedImg || t.img || '';
  }
  return t.cachedImg || t.img || '';
}

export function historyRows(
  state: AppState,
  catalog: Map<string, AnimeTitle>
): { t: AnimeTitle; ep: number; p: PlaybackProgress }[] {
  const log: Record<string, PlaybackProgress> = { ...state.progress };
  for (const [id, r] of Object.entries(state.recent)) {
    const k = epKey(id, r.ep);
    if (!log[k]) log[k] = { pos: 0, duration: 0, opened: true, at: r.at };
  }
  return Object.keys(log)
    .sort((a, b) => (log[b].at || 0) - (log[a].at || 0))
    .map((k) => {
      const [id, ep] = k.split(':');
      const t = catalog.get(id) || state.titles[id];
      return { t: t as AnimeTitle, ep: Number(ep) || 1, p: log[k] };
    })
    .filter((r) => Boolean(r.t));
}

export function firstEpisode(
  t: AnimeTitle,
  state: AppState,
  catalog: Map<string, AnimeTitle>
): number {
  const recent = historyRows(state, catalog).find((row) => row.t.id === t.id && !row.p.done);
  return recent ? recent.ep : 1;
}

export function buildSuggestions(
  state: AppState,
  catalog: Map<string, AnimeTitle>,
  trendRows: AnimeTitle[],
  latest: AnimeTitle[],
  featured: AnimeTitle[]
): AnimeTitle[] {
  const watched = historyRows(state, catalog).map((r) => r.t);
  const saved = state.saved.map((id) => catalog.get(id) || state.titles[id]).filter(Boolean) as AnimeTitle[];
  const known = new Set([...watched, ...saved].map((x) => x.id));
  const genres = (t: AnimeTitle) => (t.genre || '').split(' · ').filter(Boolean);
  const likes = new Set([...watched.slice(0, 12), ...saved].flatMap(genres));
  const score = (t: AnimeTitle) => genres(t).filter((g) => likes.has(g)).length;
  const pool = new Map<string, AnimeTitle>();
  for (const t of [...trendRows, ...latest]) {
    if (!known.has(t.id) && !featured.some((x) => x.id === t.id)) {
      pool.set(t.id, t);
    }
  }
  return Array.from(pool.values()).sort((a, b) => score(b) - score(a));
}

export function groupPage(items: AnimeTitle[], pageNum: number): { label: string; items: AnimeTitle[] }[] {
  const left = items.slice();
  const groups: { label: string; items: AnimeTitle[] }[] = [];
  const used = new Set<string>();
  while (left.length) {
    const genres = new Map<string, number>();
    for (const x of left) {
      for (const g of (x.genre || '').split(' · ')) {
        if (g && !used.has(g)) genres.set(g, (genres.get(g) || 0) + 1);
      }
    }
    const top = Array.from(genres).sort((a, b) => b[1] - a[1])[0];
    let label: string;
    let chunk: AnimeTitle[];
    if (top && top[1] >= 5 && left.length > 8) {
      const g = top[0];
      used.add(g);
      label = g;
      chunk = left.filter((t) => (t.genre || '').split(' · ').includes(g)).slice(0, 10);
      for (const item of chunk) {
        const idx = left.indexOf(item);
        if (idx >= 0) left.splice(idx, 1);
      }
    } else {
      chunk = left.splice(0, left.length > 12 ? 9 : 12);
      label = pageNum === 1 && !groups.length ? 'Recommendations' : 'More to explore';
    }
    if (chunk.length < 3 && groups.length) {
      groups[groups.length - 1].items.push(...chunk);
    } else {
      groups.push({ label, items: chunk });
    }
  }
  return groups;
}
