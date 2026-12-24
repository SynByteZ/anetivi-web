import express from 'express';
import * as cheerio from 'cheerio';
import { chromium } from 'playwright-core';
import { Readable } from 'stream';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  createUser,
  authenticateUser,
  createSession,
  getSessionUser,
  deleteSession,
  getUserData,
  saveUserData,
} from './db.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');
const DIST_DIR = path.join(ROOT_DIR, 'dist');

const ANIKOTO = 'https://anikoto.cz';
const UA = 'Anipek/1.0 (Web catalogue reader)';
const FILTERS = new Set([
  'keyword', 'genre[]', 'season[]', 'year[]', 'term_type[]',
  'status[]', 'language[]', 'rating[]', 'sort', 'source[]',
  'ep_min', 'ep_max', 'page'
]);

const app = express();
app.use(express.json({ limit: '2mb' }));

function parseCookies(req) {
  const out = {};
  const raw = req.headers.cookie || '';
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0) {
      out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return out;
}

function setSessionCookie(res, token) {
  res.setHeader(
    'Set-Cookie',
    `anetivi_sid=${encodeURIComponent(token)}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${30 * 24 * 60 * 60}`
  );
}

function clearSessionCookie(res) {
  res.setHeader('Set-Cookie', 'anetivi_sid=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0');
}

function currentUser(req) {
  return getSessionUser(parseCookies(req).anetivi_sid);
}

app.post('/api/auth/register', (req, res) => {
  try {
    const user = createUser(req.body?.email, req.body?.password, req.body?.name);
    const { token } = createSession(user.id);
    if (req.body?.initialData && typeof req.body.initialData === 'object') {
      saveUserData(user.id, req.body.initialData);
    }
    setSessionCookie(res, token);
    const stored = getUserData(user.id);
    res.json({ user, data: stored.data, updatedAt: stored.updatedAt });
  } catch (err) {
    res.status(400).json({ error: err.message || 'Registration failed' });
  }
});

app.post('/api/auth/login', (req, res) => {
  try {
    const user = authenticateUser(req.body?.email, req.body?.password);
    const { token } = createSession(user.id);
    setSessionCookie(res, token);
    const stored = getUserData(user.id);
    res.json({ user, data: stored.data, updatedAt: stored.updatedAt });
  } catch (err) {
    res.status(401).json({ error: err.message || 'Sign in failed' });
  }
});

app.post('/api/auth/logout', (req, res) => {
  deleteSession(parseCookies(req).anetivi_sid);
  clearSessionCookie(res);
  res.json({ ok: true });
});

app.get('/api/auth/me', (req, res) => {
  const user = currentUser(req);
  if (!user) return res.json({ user: null });
  const stored = getUserData(user.id);
  res.json({ user, data: stored.data, updatedAt: stored.updatedAt });
});

app.put('/api/user/sync', (req, res) => {
  const user = currentUser(req);
  if (!user) return res.status(401).json({ error: 'Not signed in' });
  try {
    const result = saveUserData(user.id, req.body?.data || {});
    res.json({ ok: true, updatedAt: result.updatedAt });
  } catch (err) {
    res.status(400).json({ error: err.message || 'Sync failed' });
  }
});

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(path.join(PUBLIC_DIR, file), 'utf8'));
  } catch {
    return [];
  }
}

function slug(link = '') {
  const m = link.match(/\/watch\/([a-zA-Z0-9_-]+)/);
  return m ? m[1] : '';
}

function absUrl(url = '') {
  if (!url) return '';
  if (url.startsWith('http://') || url.startsWith('https://')) return url;
  if (url.startsWith('//')) return 'https:' + url;
  return new URL(url, ANIKOTO).toString();
}

function tx($el, css) {
  return $el.find(css).first().text().trim();
}

function count($el, css) {
  const n = parseInt(tx($el, css), 10);
  return Number.isFinite(n) ? n : 0;
}

function cards($, query) {
  const result = [];
  const seen = new Set();
  $(query).each((_, el) => {
    const $el = $(el);
    const isA = $el.is('a');
    const $a = isA ? $el : $el.find('a.name').first();
    const $img = $el.find('img').first();
    if (!$a.length) return;
    const id = slug($a.attr('href') || '');
    if (!id || seen.has(id)) return;
    seen.add(id);
    const genres = $el.find('.genre a').map((__, g) => $(g).text().trim()).get().join(' · ');
    result.push({
      id,
      name: isA ? tx($el, '.name') : $a.text().trim(),
      origin: 'Anikoto',
      img: absUrl($img.attr('src') || ''),
      format: tx($el, '.poster .right, .meta .dot'),
      sub: count($el, '.ep-status.sub'),
      dub: count($el, '.ep-status.dub'),
      total: count($el, '.ep-status.total'),
      genre: genres,
    });
  });
  return result;
}

function seriesName(title = '') {
  return title
    .replace(/\s+(?:season\s+\d+|\d+(?:st|nd|rd|th)\s+season)(?:\s*[:–-].*)?$/i, '')
    .trim();
}

async function fetchHtml(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 14000);
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': UA, Accept: 'text/html,application/xhtml+xml' },
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

const homeCache = { data: null, at: 0, promise: null };
const searchCache = new Map();
const detailCache = new Map();
const metaCache = new Map();
const COMMENTS_FILE = path.join(__dirname, 'comments.json');

function readComments() {
  try {
    if (!fs.existsSync(COMMENTS_FILE)) return {};
    return JSON.parse(fs.readFileSync(COMMENTS_FILE, 'utf8'));
  } catch {
    return {};
  }
}

function writeComments(data) {
  try {
    fs.writeFileSync(COMMENTS_FILE, JSON.stringify(data, null, 2), 'utf8');
  } catch {
    // Ignore write errors
  }
}

function cleanSearchTitle(raw = '') {
  return raw
    .replace(/\s+(?:season\s+\d+|\d+(?:st|nd|rd|th)\s+season)(?:\s*[:–-].*)?$/i, '')
    .replace(/\s*\([^)]*\)\s*/g, ' ')
    .trim();
}

async function fetchAniListMeta(rawTitle) {
  const key = rawTitle.toLowerCase().trim();
  if (!key) return null;
  const cached = metaCache.get(key);
  if (cached && Date.now() - cached.at < 3600000) return cached.data;

  try {
    const query = `query($search: String) {
      Media(search: $search, type: ANIME) {
        id
        title { english romaji native }
        description(asHtml: false)
        bannerImage
        genres
        seasonYear
        trailer { id site }
      }
    }`;
    const r = await fetch('https://graphql.anilist.co', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query, variables: { search: cleanSearchTitle(rawTitle) || rawTitle } }),
    });
    if (!r.ok) return null;
    const json = await r.json();
    const m = json?.data?.Media;
    if (!m) return null;
    const data = {
      titleEnglish: m.title?.english || m.title?.romaji || rawTitle,
      titleJapanese: m.title?.native || m.title?.romaji || rawTitle,
      titleRomaji: m.title?.romaji || rawTitle,
      aniDesc: (m.description || '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim(),
      bannerImage: m.bannerImage || '',
      seasonYear: m.seasonYear || null,
      trailerId: m.trailer?.site === 'youtube' ? m.trailer.id : '',
      trailerSite: m.trailer?.site || '',
    };
    metaCache.set(key, { at: Date.now(), data });
    return data;
  } catch {
    return null;
  }
}

async function fetchHomeLive() {
  const html = await fetchHtml(`${ANIKOTO}/home`);
  const $ = cheerio.load(html);
  const rows = cards($, '#recent-update .item');
  const ranked = cards($, '#top-anime a.item');
  const titles = new Map();
  for (const group of [ranked, rows]) {
    for (const item of group) titles.set(item.id, item);
  }
  const featured = [];
  const seen = new Set();
  $('#hotest .swiper-slide').each((_, slide) => {
    const $slide = $(slide);
    const $link = $slide.find('a[href*="/watch/"]').first();
    const $art = $slide.find('.cover img').first();
    if (!$link.length || !$art.length) return;
    const id = slug($link.attr('href') || '');
    if (!id || seen.has(id)) return;
    seen.add(id);
    let t = titles.get(id);
    if (!t) {
      const title = tx($slide, '.ak-title');
      t = {
        id,
        name: title || $art.attr('alt') || id,
        format: tx($slide, '.ak-detail .it'),
        img: absUrl($art.attr('src') || ''),
        desc: tx($slide, '.ak-desc'),
      };
    }
    t = { ...t, banner: absUrl($art.attr('src') || '') };
    featured.push(t);
  });
  if (!rows.length) throw new Error('Empty catalogue');
  const data = {
    items: rows,
    featured,
    ranked,
    upcoming: cards($, '#upcoming-anime .item'),
    offline: false,
  };
  homeCache.data = data;
  homeCache.at = Date.now();
  return data;
}

app.get('/api/home', async (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  // Serve fresh in-memory cache immediately (<5ms) and refresh in background if >25s old
  if (homeCache.data) {
    if (Date.now() - homeCache.at > 25000 && !homeCache.promise) {
      homeCache.promise = fetchHomeLive().catch(() => null).finally(() => { homeCache.promise = null; });
    }
    return res.json(homeCache.data);
  }
  try {
    if (!homeCache.promise) {
      homeCache.promise = fetchHomeLive().finally(() => { homeCache.promise = null; });
    }
    const data = await homeCache.promise;
    return res.json(data);
  } catch (err) {
    const featured = readJson('featured.json');
    const seed = readJson('seed.json');
    const cat1 = readJson('catalogue1.json');
    return res.json({
      items: seed.length ? seed : cat1,
      featured,
      ranked: cat1.slice(0, 12),
      upcoming: [],
      offline: true,
      error: err.message,
    });
  }
});

app.get('/api/search', async (req, res) => {
  const cacheKey = req.originalUrl;
  const cached = searchCache.get(cacheKey);
  if (cached && Date.now() - cached.at < 60000) {
    return res.json(cached.data);
  }
  try {
    const u = new URL(`${ANIKOTO}/filter`);
    for (const [k, v] of Object.entries(req.query)) {
      if (!FILTERS.has(k)) continue;
      if (Array.isArray(v)) {
        for (const item of v.slice(0, 60)) {
          if (item) u.searchParams.append(k, String(item));
        }
      } else if (v) {
        u.searchParams.append(k, String(v));
      }
    }
    const html = await fetchHtml(u.toString());
    const $ = cheerio.load(html);
    if (!$('form.filters').length) throw new Error('Unexpected search page');
    const next = $('a[rel=next], .pagination .next:not(.disabled) a, .pagination a[aria-label=Next]').length > 0;
    const data = { items: cards($, '#list-items .item'), next, offline: false };
    searchCache.set(cacheKey, { at: Date.now(), data });
    res.json(data);
  } catch {
    const page = Math.max(1, parseInt(String(req.query.page || '1'), 10) || 1);
    const keyword = String(req.query.keyword || '').toLowerCase();
    const lang = String(req.query['language[]'] || '');
    const termType = String(req.query['term_type[]'] || '').toLowerCase();
    const all = [
      ...readJson('catalogue1.json'),
      ...readJson('catalogue2.json'),
      ...readJson('catalogue3.json'),
      ...readJson('seed.json'),
      ...readJson('featured.json'),
    ];
    const map = new Map();
    for (const item of all) {
      if (item?.id && !map.has(item.id)) map.set(item.id, item);
    }
    let items = Array.from(map.values());
    if (keyword) {
      items = items.filter((t) => (t.name || '').toLowerCase().includes(keyword));
    }
    if (lang === 'sub') items = items.filter((t) => (t.sub || 0) > 0);
    if (lang === 'dub') items = items.filter((t) => (t.dub || 0) > 0);
    if (termType) {
      items = items.filter((t) => (t.format || '').toLowerCase().includes(termType));
    }
    const pageSize = 24;
    const slice = items.slice((page - 1) * pageSize, page * pageSize);
    res.json({ items: slice, next: page * pageSize < items.length, offline: true });
  }
});

app.get('/api/detail/:id', async (req, res) => {
  const { id } = req.params;
  if (!/^[A-Za-z0-9_-]{1,180}$/.test(id)) {
    return res.status(400).json({ error: 'Invalid title ID' });
  }
  const cached = detailCache.get(id);
  if (cached && Date.now() - cached.at < 300000) {
    return res.json(cached.data);
  }
  try {
    const html = await fetchHtml(`${ANIKOTO}/watch/${id}`);
    const $ = cheerio.load(html);
    const h1 = $('#w-info h1').first();
    if (!h1.length) throw new Error('Title information unavailable');
    const name = h1.text().trim();
    const result = {
      id,
      name,
      desc: tx($('#w-info'), '.synopsis .content'),
      genre: $('#w-info a[href*="/genre/"]').map((_, el) => $(el).text().trim()).get().join(' · '),
      status: tx($('#w-info'), 'a[href*="/status/"]'),
      premiere: tx($('#w-info'), 'a[href*="/filter?season"]'),
      img: absUrl($('#w-info img').first().attr('src') || ''),
      seasons: [],
    };
    const base = seriesName(name);
    try {
      const u = new URL(`${ANIKOTO}/filter`);
      u.searchParams.set('keyword', base);
      const sHtml = await fetchHtml(u.toString());
      const $s = cheerio.load(sHtml);
      const found = cards($s, '#list-items .item');
      result.seasons = found.filter((s) => seriesName(s.name).toLowerCase() === base.toLowerCase());
    } catch {
      // Ignore season lookup errors
    }

    const meta = await fetchAniListMeta(name);
    if (meta) {
      result.titleEnglish = meta.titleEnglish;
      result.titleJapanese = meta.titleJapanese;
      result.titleRomaji = meta.titleRomaji;
      if (meta.bannerImage) result.banner = meta.bannerImage;
      if (meta.trailerId) {
        result.trailerId = meta.trailerId;
        result.trailerSite = meta.trailerSite;
      }
      if ((!result.desc || result.desc.length < 80) && meta.aniDesc) {
        result.desc = meta.aniDesc;
      }
      if (!result.premiere && meta.seasonYear) {
        result.premiere = String(meta.seasonYear);
      }
    }

    detailCache.set(id, { at: Date.now(), data: result });
    res.json(result);
  } catch (err) {
    res.status(502).json({ error: err.message || 'Detail unavailable' });
  }
});

app.get('/api/meta', async (req, res) => {
  const title = String(req.query.title || '').trim();
  if (!title) return res.json(null);
  const meta = await fetchAniListMeta(title);
  res.json(meta);
});

const FALLBACK_GIPHY = [
  { id: 'hype', label: 'Hype', url: 'https://media.giphy.com/media/v1.Y2lkPTc5MGI3NjExaXJqdzR1cDFlcXB0OHp2cG5qOWJ4dHJpOTNiaTZrOTk1NW56ZzE2diZlcD12MV9naWZzX3NlYXJjaCZjdD1n/naiatn5LxTOsU/giphy.gif' },
  { id: 'clap', label: 'Clap', url: 'https://media.giphy.com/media/v1.Y2lkPTc5MGI3NjExaDl1Yzh6dWJrdDhlZ3lrcnM3NHBqOW1oYWV6YnE0NXd6bDZpMThzOCZlcD12MV9naWZzX3NlYXJjaCZjdD1n/Diym3aZO1dHzO/giphy.gif' },
  { id: 'shock', label: 'Shocked', url: 'https://media.giphy.com/media/v1.Y2lkPTc5MGI3NjExZ3B2ZTF6ejhucTV5ZGxqdGZvdnQ4bDZqODFjcHVjM2J1eTdpbjB5dCZlcD12MV9naWZzX3NlYXJjaCZjdD1n/1L5YuA6wpFcO4/giphy.gif' },
  { id: 'laugh', label: 'Laugh', url: 'https://media.giphy.com/media/v1.Y2lkPTc5MGI3NjExcjV0dHVwM3M5eDZrY215YjE0NXF0bnAydXVrZ2s3YnQ5dmM0czV6bSZlcD12MV9naWZzX3NlYXJjaCZjdD1n/lszAB3TzFtRaU/giphy.gif' },
  { id: 'cry', label: 'Crying', url: 'https://media.giphy.com/media/v1.Y2lkPTc5MGI3NjExcm94NTF4M2c2M2Z6bmJzOGs5dDVuNzVscHN1bnR4bDdkNWN1ajM5NyZlcD12MV9naWZzX3NlYXJjaCZjdD1n/L95W4wv8nnb9K/giphy.gif' },
  { id: 'respect', label: 'Respect', url: 'https://media.giphy.com/media/v1.Y2lkPTc5MGI3NjExMnV2ajB1OHM0bTV1N3c1OXM3ZjI0OTd6cG5sOW43ZG1tNGZ6cXV5biZlcD12MV9naWZzX3NlYXJjaCZjdD1n/1000WjcUQeqOaY/giphy.gif' },
];

app.get('/api/gifs', async (req, res) => {
  const q = String(req.query.q || '').trim();
  const apiKey = process.env.GIPHY_API_KEY || '';
  if (apiKey) {
    try {
      const endpoint = q
        ? `https://api.giphy.com/v1/gifs/search?api_key=${encodeURIComponent(apiKey)}&q=${encodeURIComponent(q)}&limit=12&rating=pg-13`
        : `https://api.giphy.com/v1/gifs/trending?api_key=${encodeURIComponent(apiKey)}&limit=12&rating=pg-13`;
      const r = await fetch(endpoint);
      if (r.ok) {
        const json = await r.json();
        const items = (json.data || [])
          .map((g) => ({
            id: g.id,
            label: g.title || 'GIF',
            url: g.images?.fixed_height_small?.url || g.images?.fixed_height?.url || g.images?.original?.url || '',
          }))
          .filter((g) => g.url);
        return res.json({ items, provider: 'GIPHY', configured: true });
      }
    } catch {
      // Fall back to curated GIPHY list
    }
  }
  const filtered = q
    ? FALLBACK_GIPHY.filter((g) => g.label.toLowerCase().includes(q.toLowerCase()))
    : FALLBACK_GIPHY;
  res.json({ items: filtered.length ? filtered : FALLBACK_GIPHY, provider: 'GIPHY', configured: false });
});

app.get('/api/comments/:id', (req, res) => {
  const { id } = req.params;
  if (!/^[A-Za-z0-9_-]{1,180}$/.test(id)) return res.status(400).json({ error: 'Invalid ID' });
  const all = readComments();
  res.json({ items: all[id] || [] });
});

app.post('/api/comments/:id', (req, res) => {
  const { id } = req.params;
  if (!/^[A-Za-z0-9_-]{1,180}$/.test(id)) return res.status(400).json({ error: 'Invalid ID' });
  const author = String(req.body?.author || 'Guest').trim().slice(0, 32) || 'Guest';
  const text = String(req.body?.text || '').trim().slice(0, 800);
  const sticker = String(req.body?.sticker || '').trim().slice(0, 40);
  const gif = String(req.body?.gif || '').trim();
  const safeGif = gif.startsWith('https://') ? gif.slice(0, 500) : '';
  if (!text && !sticker && !safeGif) return res.status(400).json({ error: 'Empty comment' });

  const all = readComments();
  const list = all[id] || [];
  const item = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    author,
    text,
    sticker,
    gif: safeGif,
    likes: 0,
    at: Date.now(),
    replies: [],
  };
  all[id] = [item, ...list].slice(0, 200);
  writeComments(all);
  res.json({ item, items: all[id] });
});

app.post('/api/comments/:id/:cid/reply', (req, res) => {
  const { id, cid } = req.params;
  if (!/^[A-Za-z0-9_-]{1,180}$/.test(id)) return res.status(400).json({ error: 'Invalid ID' });
  const author = String(req.body?.author || 'Guest').trim().slice(0, 32) || 'Guest';
  const text = String(req.body?.text || '').trim().slice(0, 600);
  const sticker = String(req.body?.sticker || '').trim().slice(0, 40);
  const gif = String(req.body?.gif || '').trim();
  const safeGif = gif.startsWith('https://') ? gif.slice(0, 500) : '';
  if (!text && !sticker && !safeGif) return res.status(400).json({ error: 'Empty reply' });

  const all = readComments();
  const list = all[id] || [];
  const target = list.find((c) => c.id === cid);
  if (!target) return res.status(404).json({ error: 'Comment not found' });
  target.replies = target.replies || [];
  target.replies.push({
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    author,
    text,
    sticker,
    gif: safeGif,
    at: Date.now(),
  });
  writeComments(all);
  res.json({ items: list });
});

app.post('/api/comments/:id/:cid/like', (req, res) => {
  const { id, cid } = req.params;
  if (!/^[A-Za-z0-9_-]{1,180}$/.test(id)) return res.status(400).json({ error: 'Invalid ID' });
  const all = readComments();
  const list = all[id] || [];
  const target = list.find((c) => c.id === cid);
  if (!target) return res.status(404).json({ error: 'Comment not found' });
  target.likes = (target.likes || 0) + 1;
  writeComments(all);
  res.json({ items: list });
});

// Real-time Watch Together rooms (SSE + REST, zero extra dependencies)
const watchRooms = new Map();

function makeRoomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < 6; i++) out += chars[Math.floor(Math.random() * chars.length)];
  return out;
}

function publicRoom(room) {
  return {
    code: room.code,
    animeId: room.animeId,
    animeTitle: room.animeTitle,
    episode: room.episode,
    host: room.host,
    playing: room.playing,
    currentTime: room.currentTime,
    updatedAt: room.updatedAt,
    participants: Array.from(room.participants),
    messages: room.messages.slice(-60),
  };
}

function broadcastRoom(room, eventObj) {
  const line = `data: ${JSON.stringify(eventObj)}\n\n`;
  for (const client of room.clients) {
    try {
      client.write(line);
    } catch {
      room.clients.delete(client);
    }
  }
}

app.post('/api/room', (req, res) => {
  let code = makeRoomCode();
  while (watchRooms.has(code)) code = makeRoomCode();
  const room = {
    code,
    animeId: String(req.body?.animeId || ''),
    animeTitle: String(req.body?.animeTitle || ''),
    episode: Number(req.body?.episode || 1),
    host: String(req.body?.host || 'Guest').slice(0, 32),
    playing: false,
    currentTime: Number(req.body?.currentTime || 0),
    updatedAt: Date.now(),
    participants: new Set(),
    messages: [],
    clients: new Set(),
  };
  watchRooms.set(code, room);
  res.json({ code, room: publicRoom(room) });
});

app.get('/api/room/:code', (req, res) => {
  const room = watchRooms.get(String(req.params.code || '').toUpperCase());
  if (!room) return res.status(404).json({ error: 'Room not found' });
  res.json({ room: publicRoom(room) });
});

app.get('/api/room/:code/events', (req, res) => {
  const code = String(req.params.code || '').toUpperCase();
  const room = watchRooms.get(code);
  if (!room) return res.status(404).end();

  const user = String(req.query.user || 'Guest').slice(0, 32) || 'Guest';
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  room.clients.add(res);
  room.participants.add(user);
  res.write(`data: ${JSON.stringify({ type: 'state', room: publicRoom(room) })}\n\n`);
  broadcastRoom(room, { type: 'presence', participants: Array.from(room.participants) });

  const ping = setInterval(() => {
    try { res.write(': ping\n\n'); } catch { clearInterval(ping); }
  }, 20000);

  req.on('close', () => {
    clearInterval(ping);
    room.clients.delete(res);
    if (room.clients.size === 0) {
      room.participants.delete(user);
      setTimeout(() => {
        if (room.clients.size === 0) watchRooms.delete(code);
      }, 120000);
    } else {
      broadcastRoom(room, { type: 'presence', participants: Array.from(room.participants) });
    }
  });
});

app.post('/api/room/:code/sync', (req, res) => {
  const room = watchRooms.get(String(req.params.code || '').toUpperCase());
  if (!room) return res.status(404).json({ error: 'Room not found' });

  const action = String(req.body?.action || '');
  const sender = String(req.body?.sender || 'Guest').slice(0, 32);
  const clientId = String(req.body?.clientId || '').slice(0, 40);
  if (typeof req.body?.currentTime === 'number' && Number.isFinite(req.body.currentTime)) {
    room.currentTime = Math.max(0, req.body.currentTime);
  }
  if (action === 'play') room.playing = true;
  if (action === 'pause') room.playing = false;
  if (action === 'episode') {
    room.episode = Number(req.body?.episode || room.episode);
    if (req.body?.animeId) room.animeId = String(req.body.animeId);
    if (req.body?.animeTitle) room.animeTitle = String(req.body.animeTitle);
    room.currentTime = 0;
  }
  room.updatedAt = Date.now();
  broadcastRoom(room, {
    type: 'sync',
    action,
    sender,
    clientId,
    playing: room.playing,
    currentTime: room.currentTime,
    episode: room.episode,
    animeId: room.animeId,
    animeTitle: room.animeTitle,
  });
  res.json({ ok: true });
});

app.post('/api/room/:code/chat', (req, res) => {
  const room = watchRooms.get(String(req.params.code || '').toUpperCase());
  if (!room) return res.status(404).json({ error: 'Room not found' });

  const sender = String(req.body?.sender || 'Guest').slice(0, 32);
  const text = String(req.body?.text || '').trim().slice(0, 400);
  if (!text) return res.status(400).json({ error: 'Empty message' });

  const msg = { id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, sender, text, at: Date.now() };
  room.messages.push(msg);
  if (room.messages.length > 100) room.messages.shift();
  broadcastRoom(room, { type: 'chat', message: msg });
  res.json({ message: msg });
});

app.get('/api/schedule', async (req, res) => {
  const from = Number(req.query.from);
  const until = Number(req.query.until);
  if (!Number.isFinite(from) || !Number.isFinite(until) || until <= from || until - from > 90000) {
    return res.status(400).json({ error: 'Invalid date range' });
  }
  try {
    const result = [];
    for (let page = 1; page <= 5; page++) {
      const query = `query($a:Int!,$b:Int!,$p:Int!){Page(page:$p,perPage:50){pageInfo{hasNextPage} airingSchedules(airingAt_greater:$a,airingAt_lesser:$b,sort:TIME){airingAt episode media{isAdult title{english romaji} coverImage{medium}}}}}`;
      const r = await fetch('https://graphql.anilist.co', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query, variables: { a: Math.floor(from) - 1, b: Math.floor(until), p: page } }),
      });
      if (!r.ok) throw new Error(`AniList HTTP ${r.status}`);
      const json = await r.json();
      const pageData = json?.data?.Page;
      const rows = pageData?.airingSchedules || [];
      for (const s of rows) {
        if (s.media?.isAdult) continue;
        result.push({
          time: s.airingAt,
          ep: s.episode,
          name: s.media?.title?.english || s.media?.title?.romaji || '',
          img: s.media?.coverImage?.medium || '',
        });
      }
      if (!pageData?.pageInfo?.hasNextPage) break;
    }
    res.json({ items: result });
  } catch (err) {
    res.status(502).json({ error: err.message || 'Schedule unavailable' });
  }
});

let sharedBrowser = null;
const episodeCache = new Map();
const episodeInflight = new Map();
const playlistCache = new Map();
const STREAM_CACHE_FILE = path.join(__dirname, 'stream_cache.json');

function readStreamCache() {
  try {
    if (!fs.existsSync(STREAM_CACHE_FILE)) return {};
    return JSON.parse(fs.readFileSync(STREAM_CACHE_FILE, 'utf8'));
  } catch {
    return {};
  }
}

function writeStreamCache(data) {
  try {
    fs.writeFileSync(STREAM_CACHE_FILE, JSON.stringify(data, null, 2), 'utf8');
  } catch {
    // Ignore write errors
  }
}

const persistentStreamCache = readStreamCache();

async function fetchFromMegaplay(megaplayId, headers = {}) {
  const referer = headers.referer || 'https://megaplay.buzz/';
  const origin = headers.origin || 'https://megaplay.buzz';
  const r = await fetch(
    `https://megaplay.buzz/stream/getSources?id=${encodeURIComponent(megaplayId)}&platform=OTHER&st=other`,
    {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        Referer: referer,
        Origin: origin,
        'X-Requested-With': 'XMLHttpRequest',
      },
    }
  );
  if (!r.ok) return null;
  const json = await r.json();
  const file = json?.sources?.[0]?.file || json?.sources?.file || '';
  if (!file || !file.startsWith('https://')) return null;
  return {
    streamUrl: file,
    headers: { referer, origin },
    tracks: Array.isArray(json?.tracks) ? json.tracks : [],
  };
}

async function getBrowser() {
  if (sharedBrowser && sharedBrowser.isConnected()) return sharedBrowser;
  const candidates = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  ];
  const executablePath = candidates.find((p) => fs.existsSync(p));
  sharedBrowser = await chromium.launch({
    ...(executablePath ? { executablePath } : {}),
    headless: true,
    args: ['--no-sandbox', '--disable-gpu', '--disable-blink-features=AutomationControlled'],
  });
  return sharedBrowser;
}

async function resolveEpisodeStream(id, epNum, wantedVersion = '', wantedServer = '') {
  const cacheKey = `${id}:${epNum}:${wantedVersion}:${wantedServer}`;
  const cached = episodeCache.get(cacheKey);
  if (cached && Date.now() - cached.at < 600000) {
    return cached.data;
  }
  if (episodeInflight.has(cacheKey)) {
    return episodeInflight.get(cacheKey);
  }

  // Fast path: return persistently cached streamUrl if fresh (< 45 min) -> <5ms even after server restarts!
  const saved = persistentStreamCache[cacheKey];
  if (saved?.streamUrl && saved.at && Date.now() - saved.at < 2700000) {
    const payload = {
      options: saved.options || [],
      selectedIndex: saved.selectedIndex || 0,
      episodeCount: saved.episodeCount || 0,
      streamUrl: saved.streamUrl,
      headers: saved.headers || {},
      tracks: saved.tracks || [],
    };
    episodeCache.set(cacheKey, { at: Date.now(), data: payload });
    return payload;
  }

  const job = (async () => {
    const pageUrl = `${ANIKOTO}/watch/${id}/ep-${epNum}`;
    let context = null;
    try {
      const browser = await getBrowser();
      context = await browser.newContext({
        userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      });
      const page = await context.newPage();

      // Skip outer site's heavy thumbnails, backgrounds, and social widgets (matching EpisodeResolver.java)
      await page.route('**/*', (route) => {
        const u = route.request().url();
        if (
          u.includes('cdn.anipixcdn.co/thumbnail/') ||
          u.includes('cdn.anipixcdn.co/background/') ||
          u.includes('/comment.js') ||
          u.includes('/notifications-bell.js') ||
          u.includes('/friends.min.js') ||
          u.includes('sharethis.com') ||
          u.includes('google.com/recaptcha')
        ) {
          return route.abort();
        }
        return route.continue();
      });

      let streamUrl = '';
      let headers = {};
      let megaplayId = '';
      let tracks = [];
      let readyToCapture = !wantedVersion && !wantedServer;

      // Track pending getSources response so we don't close before reading subtitle tracks!
      let getSourcesPromise = null;
      page.on('response', (response) => {
        if (!readyToCapture) return;
        const u = response.url();
        if (u.includes('/stream/getSources')) {
          getSourcesPromise = (async () => {
            try {
              const parsed = new URL(u);
              const mid = parsed.searchParams.get('id') || '';
              const json = await response.json();
              if (mid) megaplayId = mid;
              if (Array.isArray(json?.tracks) && json.tracks.length) {
                tracks = json.tracks.filter((t) => t?.file && String(t.file).startsWith('https://'));
              }
              const file = json?.sources?.[0]?.file || json?.sources?.file || '';
              if (!streamUrl && file && file.startsWith('https://')) {
                streamUrl = file;
                headers = {
                  referer: 'https://megaplay.buzz/',
                  origin: 'https://megaplay.buzz',
                };
              }
            } catch {
              // Ignore JSON parse errors
            }
          })();
        }
      });

      // Fallback: also listen for direct .m3u8 requests from any embed host
      page.on('request', (request) => {
        if (!readyToCapture) return;
        const u = request.url();
        if (!streamUrl && u.startsWith('https://') && u.toLowerCase().includes('.m3u8')) {
          streamUrl = u;
          const h = request.headers();
          headers = {
            referer: h.referer || '',
            origin: h.origin || '',
          };
        }
        if (u.startsWith('https://') && u.toLowerCase().includes('.vtt') && !tracks.some((t) => t.file === u)) {
          tracks.push({
            file: u,
            label: u.toLowerCase().includes('eng') ? 'English' : `Subtitle ${tracks.length + 1}`,
            kind: 'captions',
            default: tracks.length === 0,
          });
        }
      });

      await page.goto(pageUrl, { waitUntil: 'domcontentloaded', timeout: 15000 });

      let options = [];
      let selectedIndex = 0;
      let episodeCount = 0;
      let clickedServer = false;

      for (let i = 0; i < 100; i++) {
        await page.waitForTimeout(100);
        const state = await page.evaluate(
          ({ wVer, wSrv, alreadyClicked }) => {
            const groupRoot = document.querySelector('#w-servers');
            const player = document.querySelector('#player');
            if (!groupRoot || !player) return null;

            const opts = [];
            const btns = [];
            for (const group of groupRoot.querySelectorAll('.type')) {
              const label = group.textContent?.trim().match(/^(?:soft\s*)?(sub|dub)\b/i);
              const firstLine = (group.innerText || '').trim().split('\n')[0] || '';
              const version = label ? label[1].toUpperCase() : /dub/i.test(firstLine) ? 'DUB' : /sub/i.test(firstLine) ? 'SUB' : '';
              if (!version) continue;
              for (const btn of group.querySelectorAll('li')) {
                const name = (btn.innerText || btn.textContent || '').trim().slice(0, 48);
                if (!name || btn.hidden || getComputedStyle(btn).display === 'none') continue;
                btns.push(btn);
                const server = /^vidstream[\s_–—-]*1$/i.test(name) ? 'Vidstream-1' : name;
                opts.push({ version, server });
              }
            }
            if (!btns.length) return null;

            const currentIdx = btns.findIndex((b) => b.classList.contains('active'));
            let targetIdx = -1;
            if (wVer && wSrv) {
              targetIdx = opts.findIndex((o) => o.version === wVer && o.server === wSrv);
            } else {
              // Prefer Vidstream-1 in the active version, or fall back to the active server
              const defVer = opts[Math.max(0, currentIdx)]?.version || 'SUB';
              targetIdx = opts.findIndex((o) => o.version === defVer && o.server === 'Vidstream-1');
              if (targetIdx < 0) targetIdx = Math.max(0, currentIdx);
            }

            if (!alreadyClicked && targetIdx >= 0) {
              if (targetIdx !== currentIdx) {
                btns[targetIdx].click();
              }
            }

            const play = player.querySelector('.play');
            if (play && !player.querySelector('iframe, video')) {
              play.click();
            }

            const isTargetActive = targetIdx >= 0 && btns[targetIdx]?.classList.contains('active');
            const epLinks = document.querySelectorAll('#w-episodes a[data-num], #w-episodes .ep-range a');
            const uniqueNums = new Set();
            epLinks.forEach((a) => {
              const n = a.getAttribute('data-num') || a.textContent?.trim();
              if (n && /^\d+$/.test(n)) uniqueNums.add(Number(n));
            });
            const epCount = uniqueNums.size || document.querySelectorAll('#w-episodes li').length || 0;
            return { opts, targetIdx: Math.max(0, targetIdx), epCount, isTargetActive };
          },
          { wVer: wantedVersion, wSrv: wantedServer, alreadyClicked: clickedServer }
        );

        if (state) {
          options = state.opts;
          selectedIndex = state.targetIdx;
          if (state.epCount > episodeCount) episodeCount = state.epCount;
          if (!clickedServer) {
            clickedServer = true;
            if (wantedVersion || wantedServer) {
              streamUrl = '';
              tracks = [];
              megaplayId = '';
              getSourcesPromise = null;
            }
          }
          if (state.isTargetActive) {
            readyToCapture = true;
          }
        }
        if (streamUrl) break;
      }

      if (getSourcesPromise) {
        await Promise.race([getSourcesPromise, new Promise((r) => setTimeout(r, 2000))]);
      }

      const payload = { options, selectedIndex, streamUrl, headers, episodeCount, tracks };
      if (streamUrl) {
        episodeCache.set(cacheKey, { at: Date.now(), data: payload });
        // Always persist; only skip overwriting if we somehow have empty tracks for a SUB lookup when cached had tracks
        const prev = persistentStreamCache[cacheKey];
        if (tracks.length > 0 || !prev?.tracks?.length || wantedVersion === 'DUB') {
          persistentStreamCache[cacheKey] = {
            megaplayId,
            streamUrl,
            options,
            selectedIndex,
            episodeCount,
            headers,
            tracks,
            at: Date.now(),
          };
          writeStreamCache(persistentStreamCache);
        }
      }
      return payload;
    } finally {
      if (context) await context.close().catch(() => {});
    }
  })().finally(() => {
    episodeInflight.delete(cacheKey);
  });

  episodeInflight.set(cacheKey, job);
  return job;
}

const preloadQueue = [];
let preloadWorkerRunning = false;

function enqueuePreload(id, epNum) {
  const key = `${id}:${epNum}::`;
  if (episodeCache.has(key) || episodeInflight.has(key)) return;
  if (preloadQueue.some((j) => j.id === id && j.epNum === epNum)) return;
  if (preloadQueue.length >= 12) return;
  preloadQueue.push({ id, epNum });
  runPreloadQueue();
}

async function runPreloadQueue() {
  if (preloadWorkerRunning) return;
  preloadWorkerRunning = true;
  try {
    while (preloadQueue.length > 0) {
      // Yield to user-triggered lookups first
      if (episodeInflight.size > 0) {
        await new Promise((r) => setTimeout(r, 400));
        continue;
      }
      const job = preloadQueue.shift();
      if (!job) break;
      await resolveEpisodeStream(job.id, job.epNum).catch(() => {});
    }
  } finally {
    preloadWorkerRunning = false;
  }
}

app.get('/api/preload/:id/:ep', (req, res) => {
  const { id, ep } = req.params;
  const epNum = Number(ep);
  if (/^[a-zA-Z0-9_-]{1,180}$/.test(id) && Number.isInteger(epNum) && epNum >= 1 && epNum <= 100000) {
    resolveEpisodeStream(id, epNum).catch(() => {});
  }
  res.json({ ok: true });
});

app.post('/api/preload-batch', (req, res) => {
  const items = Array.isArray(req.body?.items) ? req.body.items.slice(0, 10) : [];
  for (const item of items) {
    const id = String(item?.id || '');
    const epNum = Number(item?.ep || 1);
    if (/^[a-zA-Z0-9_-]{1,180}$/.test(id) && Number.isInteger(epNum) && epNum >= 1 && epNum <= 100000) {
      enqueuePreload(id, epNum);
    }
  }
  res.json({ queued: preloadQueue.length });
});

app.get('/api/episode/:id/:ep', async (req, res) => {
  const { id, ep } = req.params;
  const epNum = Number(ep);
  if (!/^[a-zA-Z0-9_-]{1,180}$/.test(id) || !Number.isInteger(epNum) || epNum < 1 || epNum > 100000) {
    return res.status(400).json({ error: 'Invalid episode' });
  }
  const wantedVersion = String(req.query.version || '').toUpperCase();
  const wantedServer = String(req.query.server || '');
  try {
    const payload = await resolveEpisodeStream(id, epNum, wantedVersion, wantedServer);
    res.json(payload);
  } catch (err) {
    res.json({ options: [], selectedIndex: 0, streamUrl: '', headers: {}, error: err.message });
  }
});

// Proxy HLS playlists and segments or MP4 streams to bypass browser CORS when playing external HTTPS streams
app.get('/api/proxy', async (req, res) => {
  const target = String(req.query.url || '');
  let parsed;
  try {
    parsed = new URL(target);
    if (parsed.protocol !== 'https:') throw new Error('HTTPS only');
  } catch {
    return res.status(400).send('Invalid URL');
  }
  try {
    const headers = {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    };
    if (req.query.referer) headers['Referer'] = String(req.query.referer);
    if (req.query.origin) headers['Origin'] = String(req.query.origin);
    if (req.headers.range) headers['Range'] = req.headers.range;

    const upstream = await fetch(parsed.toString(), { headers });
    const contentType = upstream.headers.get('content-type') || 'application/octet-stream';

    const makeProxyUrl = (raw) => {
      const abs = new URL(raw, parsed).toString();
      const p = new URLSearchParams({ url: abs });
      if (req.query.referer) p.set('referer', String(req.query.referer));
      if (req.query.origin) p.set('origin', String(req.query.origin));
      return `/api/proxy?${p.toString()}`;
    };

    if (parsed.pathname.toLowerCase().endsWith('.m3u8') || contentType.includes('mpegurl')) {
      const m3u8Key = `${parsed.toString()}|${req.query.referer || ''}|${req.query.origin || ''}`;
      const cachedM3u8 = playlistCache.get(m3u8Key);
      if (cachedM3u8 && Date.now() - cachedM3u8.at < 60000) {
        res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
        res.setHeader('Access-Control-Allow-Origin', '*');
        return res.send(cachedM3u8.text);
      }
      const text = await upstream.text();
      const rewritten = text.split(/\r?\n/).map((line) => {
        const trimmed = line.trim();
        if (!trimmed) return line;
        if (trimmed.startsWith('#')) {
          return line.replace(/URI="([^"]+)"/g, (_, uri) => `URI="${makeProxyUrl(uri)}"`);
        }
        try {
          return makeProxyUrl(trimmed);
        } catch {
          return line;
        }
      }).join('\n');
      playlistCache.set(m3u8Key, { at: Date.now(), text: rewritten });
      res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
      res.setHeader('Access-Control-Allow-Origin', '*');
      return res.send(rewritten);
    }

    res.status(upstream.status);
    res.setHeader('Content-Type', contentType);
    res.setHeader('Access-Control-Allow-Origin', '*');
    if (/\.(ts|m4s|mp4|vtt)(\?|$)/i.test(parsed.pathname)) {
      res.setHeader('Cache-Control', 'public, max-age=300');
    }
    const contentLength = upstream.headers.get('content-length');
    if (contentLength) res.setHeader('Content-Length', contentLength);
    const acceptRanges = upstream.headers.get('accept-ranges');
    if (acceptRanges) res.setHeader('Accept-Ranges', acceptRanges);
    if (upstream.body) {
      const stream = Readable.fromWeb(upstream.body);
      req.on('close', () => stream.destroy());
      return stream.pipe(res);
    }
    return res.end();
  } catch (err) {
    return res.status(502).send(err.message || 'Proxy error');
  }
});

if (fs.existsSync(DIST_DIR)) {
  app.use(express.static(DIST_DIR));
  app.get('/{*path}', (_req, res) => {
    res.sendFile(path.join(DIST_DIR, 'index.html'));
  });
}

const PORT = Number(process.env.PORT) || 3001;
app.listen(PORT, () => {
  console.log(`AneTIVI web API listening on http://localhost:${PORT}`);
  // Pre-warm home cache, browser, and queue top featured titles (1 at a time, yields to user clicks)
  getBrowser().catch(() => {});
  fetchHomeLive()
    .then((data) => {
      const top = [...(data.featured || []), ...(data.ranked || []).slice(0, 4)].slice(0, 8);
      for (const item of top) {
        if (item?.id) enqueuePreload(item.id, 1);
      }
    })
    .catch(() => {});
});
