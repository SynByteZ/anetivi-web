import type { AnimeTitle, CommentItem, EpisodeServerOption, FilterOptions, ScheduleItem } from './types';

export interface HomeResponse {
  items: AnimeTitle[];
  featured: AnimeTitle[];
  ranked: AnimeTitle[];
  upcoming: AnimeTitle[];
  offline?: boolean;
}

export interface SearchResponse {
  items: AnimeTitle[];
  next: boolean;
  offline?: boolean;
}

export interface SubtitleTrack {
  file: string;
  label: string;
  kind?: string;
  default?: boolean;
}

export interface EpisodePreview {
  spriteUrl: string;
  frames: { x: number; y: number; w: number; h: number }[];
}

export interface EpisodeResponse {
  options: EpisodeServerOption[];
  selectedIndex?: number;
  streamUrl?: string;
  embedUrl?: string;
  headers?: { referer?: string; origin?: string };
  tracks?: SubtitleTrack[];
  episodeCount?: number;
  preview?: EpisodePreview | null;
  error?: string;
}

export interface AniMeta {
  titleEnglish?: string;
  titleJapanese?: string;
  titleRomaji?: string;
  aniDesc?: string;
  bannerImage?: string;
  seasonYear?: number | null;
  trailerId?: string;
  trailerSite?: string;
}

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json() as Promise<T>;
}

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  createdAt?: number;
}

export interface AuthResponse {
  user: AuthUser | null;
  data?: Record<string, unknown> | null;
  updatedAt?: number;
}

async function postJson<T>(url: string, body: unknown, method = 'POST'): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((json as { error?: string }).error || `HTTP ${res.status}`);
  return json as T;
}

const episodeMemCache = new Map<string, { at: number; data: EpisodeResponse }>();
const metaMemCache = new Map<string, AniMeta | null>();

async function fetchAniListDirect(title: string): Promise<AniMeta | null> {
  const cleaned = title
    .replace(/\s+(?:season\s+\d+|\d+(?:st|nd|rd|th)\s+season)(?:\s*[:–-].*)?$/i, '')
    .replace(/\s*\([^)]*\)\s*/g, ' ')
    .trim() || title;
  try {
    const res = await fetch('https://graphql.anilist.co', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        query: `query($search: String) {
          Media(search: $search, type: ANIME) {
            title { english romaji native }
            bannerImage
            seasonYear
            trailer { id site }
          }
        }`,
        variables: { search: cleaned },
      }),
    });
    if (!res.ok) return null;
    const json = await res.json();
    const m = json?.data?.Media;
    if (!m) return null;
    return {
      titleEnglish: m.title?.english || m.title?.romaji || title,
      titleJapanese: m.title?.native || m.title?.romaji || title,
      titleRomaji: m.title?.romaji || title,
      bannerImage: m.bannerImage || '',
      seasonYear: m.seasonYear || null,
      trailerId: m.trailer?.site === 'youtube' ? m.trailer.id : '',
      trailerSite: m.trailer?.site || '',
    };
  } catch {
    return null;
  }
}

export const api = {
  me: () => fetch('/api/auth/me', { credentials: 'same-origin' }).then((r) => r.json() as Promise<AuthResponse>),
  register: (payload: { email: string; password: string; name?: string; initialData?: unknown }) =>
    postJson<AuthResponse>('/api/auth/register', payload),
  login: (payload: { email: string; password: string }) =>
    postJson<AuthResponse>('/api/auth/login', payload),
  logout: () => postJson<{ ok: boolean }>('/api/auth/logout', {}),
  syncUser: (data: unknown) => postJson<{ ok: boolean; updatedAt: number }>('/api/user/sync', { data }, 'PUT'),
  home: () => getJson<HomeResponse>('/api/home'),
  search: (params: Record<string, string | number | undefined>) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== '') q.set(k, String(v));
    }
    return getJson<SearchResponse>(`/api/search?${q.toString()}`);
  },
  detail: (id: string) => getJson<AnimeTitle>(`/api/detail/${encodeURIComponent(id)}`),
  meta: async (title: string): Promise<AniMeta | null> => {
    const key = (title || '').trim().toLowerCase();
    if (!key) return null;
    if (metaMemCache.has(key)) return metaMemCache.get(key) || null;
    let data: AniMeta | null = null;
    try {
      data = await getJson<AniMeta | null>(`/api/meta?title=${encodeURIComponent(title)}`);
    } catch {
      data = null;
    }
    if (!data?.trailerId) {
      const direct = await fetchAniListDirect(title);
      if (direct) data = { ...(data || {}), ...direct };
    }
    metaMemCache.set(key, data);
    return data;
  },
  schedule: (from: number, until: number) =>
    getJson<{ items: ScheduleItem[] }>(`/api/schedule?from=${Math.floor(from)}&until=${Math.floor(until)}`),
  episode: async (id: string, ep: number, version?: string, server?: string): Promise<EpisodeResponse> => {
    const key = `${id}:${ep}:${version || ''}:${server || ''}`;
    const hit = episodeMemCache.get(key);
    if (hit && Date.now() - hit.at < 300000 && (hit.data.streamUrl || hit.data.embedUrl)) {
      return hit.data;
    }
    const q = new URLSearchParams();
    if (version) q.set('version', version);
    if (server) q.set('server', server);
    const qs = q.toString();
    const data = await getJson<EpisodeResponse>(`/api/episode/${encodeURIComponent(id)}/${ep}${qs ? `?${qs}` : ''}`);
    if (data.streamUrl || data.embedUrl) {
      episodeMemCache.set(key, { at: Date.now(), data });
    }
    return data;
  },
  preload: (id: string, ep: number) => {
    fetch(`/api/preload/${encodeURIComponent(id)}/${ep}`).catch(() => {});
  },
  preloadBatch: (items: { id: string; ep: number }[]) => {
    if (!items.length) return;
    fetch('/api/preload-batch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items }),
    }).catch(() => {});
  },
  comments: (id: string) =>
    getJson<{ items: CommentItem[] }>(`/api/comments/${encodeURIComponent(id)}`),
  gifs: (q = '') =>
    getJson<{ items: { id: string; label: string; url: string }[]; provider: string; configured: boolean }>(
      `/api/gifs?q=${encodeURIComponent(q)}`
    ),
  postComment: async (id: string, payload: { author: string; text?: string; sticker?: string; gif?: string }) => {
    const res = await fetch(`/api/comments/${encodeURIComponent(id)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json() as Promise<{ item: CommentItem; items: CommentItem[] }>;
  },
  postReply: async (id: string, cid: string, payload: { author: string; text?: string; sticker?: string; gif?: string }) => {
    const res = await fetch(`/api/comments/${encodeURIComponent(id)}/${encodeURIComponent(cid)}/reply`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json() as Promise<{ items: CommentItem[] }>;
  },
  likeComment: async (id: string, cid: string) => {
    const res = await fetch(`/api/comments/${encodeURIComponent(id)}/${encodeURIComponent(cid)}/like`, {
      method: 'POST',
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json() as Promise<{ items: CommentItem[] }>;
  },
  filters: () => getJson<FilterOptions>('/filters.json'),
  featuredSeed: () => getJson<AnimeTitle[]>('/featured.json'),
  seed: () => getJson<AnimeTitle[]>('/seed.json'),
};
