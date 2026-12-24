const ANIKOTO = 'https://anikoto.cz';
const UA = 'Anipek/1.0 (Web catalogue reader)';
const FILTERS = new Set([
  'keyword', 'genre[]', 'season[]', 'year[]', 'term_type[]',
  'status[]', 'language[]', 'rating[]', 'sort', 'source[]',
  'ep_min', 'ep_max', 'page',
]);

const FALLBACK_GIPHY = [
  { id: 'hype', label: 'Hype', url: 'https://media.giphy.com/media/v1.Y2lkPTc5MGI3NjExaXJqdzR1cDFlcXB0OHp2cG5qOWJ4dHJpOTNiaTZrOTk1NW56ZzE2diZlcD12MV9naWZzX3NlYXJjaCZjdD1n/naiatn5LxTOsU/giphy.gif' },
  { id: 'clap', label: 'Clap', url: 'https://media.giphy.com/media/v1.Y2lkPTc5MGI3NjExaDl1Yzh6dWJrdDhlZ3lrcnM3NHBqOW1oYWV6YnE0NXd6bDZpMThzOCZlcD12MV9naWZzX3NlYXJjaCZjdD1n/Diym3aZO1dHzO/giphy.gif' },
  { id: 'shock', label: 'Shocked', url: 'https://media.giphy.com/media/v1.Y2lkPTc5MGI3NjExZ3B2ZTF6ejhucTV5ZGxqdGZvdnQ4bDZqODFjcHVjM2J1eTdpbjB5dCZlcD12MV9naWZzX3NlYXJjaCZjdD1n/1L5YuA6wpFcO4/giphy.gif' },
  { id: 'laugh', label: 'Laugh', url: 'https://media.giphy.com/media/v1.Y2lkPTc5MGI3NjExcjV0dHVwM3M5eDZrY215YjE0NXF0bnAydXVrZ2s3YnQ5dmM0czV6bSZlcD12MV9naWZzX3NlYXJjaCZjdD1n/lszAB3TzFtRaU/giphy.gif' },
  { id: 'cry', label: 'Crying', url: 'https://media.giphy.com/media/v1.Y2lkPTc5MGI3NjExcm94NTF4M2c2M2Z6bmJzOGs5dDVuNzVscHN1bnR4bDdkNWN1ajM5NyZlcD12MV9naWZzX3NlYXJjaCZjdD1n/L95W4wv8nnb9K/giphy.gif' },
  { id: 'respect', label: 'Respect', url: 'https://media.giphy.com/media/v1.Y2lkPTc5MGI3NjExMnV2ajB1OHM0bTV1N3c1OXM3ZjI0OTd6cG5sOW43ZG1tNGZ6cXV5biZlcD12MV9naWZzX3NlYXJjaCZjdD1n/1000WjcUQeqOaY/giphy.gif' },
];

function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', ...extraHeaders },
  });
}

function toHex(buf) {
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function randomHex(bytes = 16) {
  const arr = new Uint8Array(bytes);
  crypto.getRandomValues(arr);
  return toHex(arr);
}

async function hashPassword(password, salt) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: enc.encode(salt), iterations: 100000, hash: 'SHA-256' },
    key,
    256
  );
  return toHex(bits);
}

function parseCookies(req) {
  const out = {};
  const raw = req.headers.get('cookie') || '';
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0) out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return out;
}

function sessionCookie(token) {
  return `anetivi_sid=${encodeURIComponent(token)}; HttpOnly; Secure; Path=/; SameSite=Lax; Max-Age=${30 * 24 * 60 * 60}`;
}

async function getSessionUser(db, req) {
  const token = parseCookies(req).anetivi_sid;
  if (!token) return null;
  const row = await db
    .prepare(
      `SELECT u.id, u.email, u.name, u.created_at, s.expires_at
       FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token = ?`
    )
    .bind(token)
    .first();
  if (!row) return null;
  if (row.expires_at < Date.now()) {
    await db.prepare('DELETE FROM sessions WHERE token = ?').bind(token).run();
    return null;
  }
  return { id: row.id, email: row.email, name: row.name, createdAt: row.created_at };
}

async function loadComments(db, animeId) {
  const { results: comments } = await db
    .prepare('SELECT * FROM comments WHERE anime_id = ? ORDER BY at DESC LIMIT 100')
    .bind(animeId)
    .all();
  if (!comments.length) return [];
  const items = [];
  for (const c of comments) {
    const { results: replies } = await db
      .prepare('SELECT * FROM comment_replies WHERE comment_id = ? ORDER BY at ASC LIMIT 100')
      .bind(c.id)
      .all();
    items.push({
      id: c.id,
      author: c.author,
      text: c.text,
      sticker: c.sticker || '',
      gif: c.gif || '',
      likes: c.likes || 0,
      at: c.at,
      replies: (replies || []).map((r) => ({
        id: r.id,
        author: r.author,
        text: r.text,
        sticker: r.sticker || '',
        gif: r.gif || '',
        at: r.at,
      })),
    });
  }
  return items;
}

async function fetchHtml(targetUrl) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 14000);
  try {
    const res = await fetch(targetUrl, {
      headers: {
        'User-Agent': UA,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      },
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

function decodeEntities(str = '') {
  return str
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&#x27;|&apos;/gi, "'")
    .replace(/&nbsp;?/gi, ' ')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, n) => String.fromCharCode(parseInt(n, 16)))
    .replace(/\u00a0/g, ' ');
}

function stripTags(html = '') {
  return decodeEntities(html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim());
}

function slug(link = '') {
  const m = link.match(/\/watch\/([a-zA-Z0-9_-]+)/);
  return m ? m[1] : '';
}

function absUrl(raw = '') {
  if (!raw) return '';
  const u = decodeEntities(raw).trim();
  if (u.startsWith('http://') || u.startsWith('https://')) return u;
  if (u.startsWith('//')) return 'https:' + u;
  try {
    return new URL(u, ANIKOTO).toString();
  } catch {
    return u;
  }
}

function seriesName(title = '') {
  return title
    .replace(/\s+(?:season\s+\d+|\d+(?:st|nd|rd|th)\s+season)(?:\s*[:–-].*)?$/i, '')
    .trim();
}

function cleanSearchTitle(raw = '') {
  return raw
    .replace(/\s+(?:season\s+\d+|\d+(?:st|nd|rd|th)\s+season)(?:\s*[:–-].*)?$/i, '')
    .replace(/\s*\([^)]*\)\s*/g, ' ')
    .trim();
}

function extractNum(html, cls) {
  const m = html.match(new RegExp(`class="[^"]*ep-status\\s+${cls}[^"]*"[^>]*>([\\s\\S]*?)<\\/span>\\s*<\\/span>`, 'i'))
    || html.match(new RegExp(`class="[^"]*ep-status\\s+${cls}[^"]*"[^>]*>([\\s\\S]*?)<\\/span>`, 'i'));
  if (!m) return 0;
  const n = parseInt(stripTags(m[1]), 10);
  return Number.isFinite(n) ? n : 0;
}

function sliceBetween(html, startMarker, endMarkers = []) {
  const s = html.indexOf(startMarker);
  if (s < 0) return '';
  let end = html.length;
  for (const marker of endMarkers) {
    const idx = html.indexOf(marker, s + startMarker.length);
    if (idx > s && idx < end) end = idx;
  }
  return html.slice(s, end);
}

function parseItemCards(sectionHtml) {
  if (!sectionHtml) return [];
  const result = [];
  const seen = new Set();
  const blocks = sectionHtml.split(/<div\s+class="item\b[^"]*"[^>]*>/i).slice(1);
  for (const block of blocks) {
    const nameLink = block.match(/<a\b[^>]*class="[^"]*\bname\b[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i)
      || block.match(/<a\b[^>]*href="([^"]+)"[^>]*class="[^"]*\bname\b[^"]*"[^>]*>([\s\S]*?)<\/a>/i);
    const anyWatch = nameLink || block.match(/<a\b[^>]*href="([^"]*\/watch\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/i);
    if (!anyWatch) continue;
    const id = slug(anyWatch[1]);
    if (!id || seen.has(id)) continue;
    seen.add(id);

    const imgMatch = block.match(/<img\b[^>]*src="([^"]+)"[^>]*>/i);
    const rightMatch = block.match(/class="right"[^>]*>([\s\S]*?)<\/div>/i);
    const genreSection = block.match(/class="genre"[^>]*>([\s\S]*?)<\/div>/i);
    const genres = [];
    if (genreSection) {
      const gRe = /<a\b[^>]*>([\s\S]*?)<\/a>/gi;
      let gm;
      while ((gm = gRe.exec(genreSection[1])) !== null) {
        const g = stripTags(gm[1]);
        if (g) genres.push(g);
      }
    }
    const name = nameLink ? stripTags(nameLink[2]) : '';
    const altMatch = block.match(/<img\b[^>]*alt="([^"]*)"/i);
    result.push({
      id,
      name: name || (altMatch ? decodeEntities(altMatch[1]).trim() : id),
      origin: 'Anikoto',
      img: absUrl(imgMatch ? imgMatch[1] : ''),
      format: rightMatch ? stripTags(rightMatch[1]) : '',
      sub: extractNum(block, 'sub'),
      dub: extractNum(block, 'dub'),
      total: extractNum(block, 'total'),
      genre: genres.join(' · '),
    });
  }
  return result;
}

function parseRankedCards(sectionHtml) {
  if (!sectionHtml) return [];
  const result = [];
  const seen = new Set();
  const re = /<a\b[^>]*class="item\b[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = re.exec(sectionHtml)) !== null) {
    const id = slug(m[1]);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const block = m[2];
    const nameMatch = block.match(/class="name\b[^"]*"[^>]*>([\s\S]*?)<\/div>/i);
    const imgMatch = block.match(/<img\b[^>]*src="([^"]+)"[^>]*>/i);
    const dotMatch = block.match(/class="dot"[^>]*>([\s\S]*?)<\/span>/i);
    result.push({
      id,
      name: nameMatch ? stripTags(nameMatch[1]) : id,
      origin: 'Anikoto',
      img: absUrl(imgMatch ? imgMatch[1] : ''),
      format: dotMatch ? stripTags(dotMatch[1]) : '',
      sub: extractNum(block, 'sub'),
      dub: extractNum(block, 'dub'),
      total: extractNum(block, 'total'),
      genre: '',
    });
  }
  return result;
}

function parseFeaturedSlides(sectionHtml, titleMap) {
  if (!sectionHtml) return [];
  const featured = [];
  const seen = new Set();
  const slides = sectionHtml.split(/<div\s+class="swiper-slide"[^>]*>/i).slice(1);
  for (const slide of slides) {
    const linkMatch = slide.match(/<a\b[^>]*href="([^"]*\/watch\/[^"]+)"/i);
    const coverMatch = slide.match(/class="cover"[\s\S]*?<img\b[^>]*src="([^"]+)"(?:[^>]*alt="([^"]*)")?/i);
    if (!linkMatch || !coverMatch) continue;
    const id = slug(linkMatch[1]);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const banner = absUrl(coverMatch[1]);
    let item = titleMap.get(id);
    if (!item) {
      const titleMatch = slide.match(/class="ak-title\b[^"]*"[^>]*>([\s\S]*?)<\/h2>/i);
      const formatMatch = slide.match(/class="it"[^>]*>([\s\S]*?)<\/span>/i);
      const descMatch = slide.match(/class="ak-desc"[^>]*>([\s\S]*?)<\/div>/i);
      item = {
        id,
        name: titleMatch ? stripTags(titleMatch[1]) : decodeEntities(coverMatch[2] || id).trim(),
        format: formatMatch ? stripTags(formatMatch[1]) : '',
        img: banner,
        desc: descMatch ? stripTags(descMatch[1]) : '',
      };
    }
    featured.push({ ...item, banner });
  }
  return featured;
}

function parseDetailHtml(id, html) {
  const wInfo = sliceBetween(html, 'id="w-info"', ['id="w-episodes"', 'id="w-comments"', '<footer']);
  if (!wInfo) throw new Error('Title information unavailable');
  const h1Match = wInfo.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i);
  if (!h1Match) throw new Error('Title information unavailable');
  const name = stripTags(h1Match[1]);
  const descMatch = wInfo.match(/class="synopsis[\s\S]*?class="content"[^>]*>([\s\S]*?)<\/div>/i);
  const statusMatch = wInfo.match(/<a\b[^>]*href="[^"]*\/status\/[^"]*"[^>]*>([\s\S]*?)<\/a>/i);
  const premMatch = wInfo.match(/<a\b[^>]*href="[^"]*\/filter\?season[^"]*"[^>]*>([\s\S]*?)<\/a>/i);
  const imgMatch = wInfo.match(/<img\b[^>]*src="([^"]+)"/i);
  const genres = [];
  const gRe = /<a\b[^>]*href="[^"]*\/genre\/[^"]*"[^>]*>([\s\S]*?)<\/a>/gi;
  let gm;
  while ((gm = gRe.exec(wInfo)) !== null) {
    const g = stripTags(gm[1]);
    if (g) genres.push(g);
  }
  return {
    id,
    name,
    desc: descMatch ? stripTags(descMatch[1]) : '',
    genre: genres.join(' · '),
    status: statusMatch ? stripTags(statusMatch[1]) : '',
    premiere: premMatch ? stripTags(premMatch[1]) : '',
    img: absUrl(imgMatch ? imgMatch[1] : ''),
    seasons: [],
  };
}

async function fetchAniListMeta(rawTitle) {
  const search = cleanSearchTitle(rawTitle) || rawTitle;
  if (!search) return null;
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
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'User-Agent': UA,
      },
      body: JSON.stringify({ query, variables: { search } }),
    });
    if (!r.ok) return null;
    const data = await r.json();
    const m = data?.data?.Media;
    if (!m) return null;
    return {
      titleEnglish: m.title?.english || m.title?.romaji || rawTitle,
      titleJapanese: m.title?.native || m.title?.romaji || rawTitle,
      titleRomaji: m.title?.romaji || rawTitle,
      aniDesc: (m.description || '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim(),
      bannerImage: m.bannerImage || '',
      seasonYear: m.seasonYear || null,
      trailerId: m.trailer?.site === 'youtube' ? m.trailer.id : '',
      trailerSite: m.trailer?.site || '',
    };
  } catch {
    return null;
  }
}

async function readAssetJson(env, request, file) {
  try {
    if (!env.ASSETS) return [];
    const r = await env.ASSETS.fetch(new URL(`/${file}`, request.url));
    if (!r.ok) return [];
    return await r.json();
  } catch {
    return [];
  }
}

export async function onRequest(context) {
  const { request, env, params } = context;
  const db = env.DB;
  const url = new URL(request.url);
  const pathParts = Array.isArray(params.path) ? params.path : [params.path].filter(Boolean);
  const route = pathParts.join('/');
  const method = request.method;

  try {
    // --- Auth & User Data (Cloudflare D1) ---
    if (route === 'auth/register' && method === 'POST') {
      const body = await request.json().catch(() => ({}));
      const email = String(body.email || '').trim().toLowerCase();
      const password = String(body.password || '');
      const name = String(body.name || email.split('@')[0] || 'Viewer').trim().slice(0, 30);
      if (!email || !email.includes('@')) return json({ error: 'Enter a valid email address' }, 400);
      if (password.length < 6) return json({ error: 'Password must be at least 6 characters' }, 400);

      const exists = await db.prepare('SELECT id FROM users WHERE email = ?').bind(email).first();
      if (exists) return json({ error: 'An account with this email already exists' }, 400);

      const id = crypto.randomUUID();
      const salt = randomHex(16);
      const hash = await hashPassword(password, salt);
      const now = Date.now();
      await db
        .prepare('INSERT INTO users (id, email, name, password_hash, password_salt, created_at) VALUES (?, ?, ?, ?, ?, ?)')
        .bind(id, email, name, hash, salt, now)
        .run();
      await db
        .prepare('INSERT INTO user_data (user_id, payload_json, updated_at) VALUES (?, ?, ?)')
        .bind(id, '{}', now)
        .run();

      const token = randomHex(32);
      await db
        .prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)')
        .bind(token, id, now + 30 * 24 * 60 * 60 * 1000)
        .run();

      return json({ user: { id, email, name, createdAt: now }, data: {}, updatedAt: now }, 200, {
        'Set-Cookie': sessionCookie(token),
      });
    }

    if (route === 'auth/login' && method === 'POST') {
      const body = await request.json().catch(() => ({}));
      const email = String(body.email || '').trim().toLowerCase();
      const password = String(body.password || '');
      const row = await db.prepare('SELECT * FROM users WHERE email = ?').bind(email).first();
      if (!row) return json({ error: 'Invalid email or password' }, 401);
      const hash = await hashPassword(password, row.password_salt);
      if (hash !== row.password_hash) return json({ error: 'Invalid email or password' }, 401);

      const token = randomHex(32);
      await db
        .prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)')
        .bind(token, row.id, Date.now() + 30 * 24 * 60 * 60 * 1000)
        .run();

      const stored = await db.prepare('SELECT payload_json, updated_at FROM user_data WHERE user_id = ?').bind(row.id).first();
      let data = {};
      try { data = stored ? JSON.parse(stored.payload_json) : {}; } catch {}

      return json(
        { user: { id: row.id, email: row.email, name: row.name, createdAt: row.created_at }, data, updatedAt: stored?.updated_at || 0 },
        200,
        { 'Set-Cookie': sessionCookie(token) }
      );
    }

    if (route === 'auth/logout' && method === 'POST') {
      const token = parseCookies(request).anetivi_sid;
      if (token) await db.prepare('DELETE FROM sessions WHERE token = ?').bind(token).run();
      return json({ ok: true }, 200, {
        'Set-Cookie': 'anetivi_sid=; HttpOnly; Secure; Path=/; SameSite=Lax; Max-Age=0',
      });
    }

    if (route === 'auth/me' && method === 'GET') {
      const user = await getSessionUser(db, request);
      if (!user) return json({ user: null });
      const stored = await db.prepare('SELECT payload_json, updated_at FROM user_data WHERE user_id = ?').bind(user.id).first();
      let data = {};
      try { data = stored ? JSON.parse(stored.payload_json) : {}; } catch {}
      return json({ user, data, updatedAt: stored?.updated_at || 0 });
    }

    if (route === 'user/sync' && method === 'PUT') {
      const user = await getSessionUser(db, request);
      if (!user) return json({ error: 'Not signed in' }, 401);
      const body = await request.json().catch(() => ({}));
      const payload = body.data || {};
      const serialized = JSON.stringify(payload);
      if (serialized.length > 1500000) return json({ error: 'User data exceeds size limit' }, 400);
      const now = Date.now();
      await db
        .prepare(
          `INSERT INTO user_data (user_id, payload_json, updated_at) VALUES (?, ?, ?)
           ON CONFLICT(user_id) DO UPDATE SET payload_json = excluded.payload_json, updated_at = excluded.updated_at`
        )
        .bind(user.id, serialized, now)
        .run();
      if (payload.name) {
        await db.prepare('UPDATE users SET name = ? WHERE id = ?').bind(String(payload.name).slice(0, 30), user.id).run();
      }
      return json({ ok: true, updatedAt: now });
    }

    // --- Comments (Cloudflare D1) ---
    if (pathParts[0] === 'comments' && pathParts[1]) {
      const animeId = pathParts[1];
      if (!/^[A-Za-z0-9_-]{1,180}$/.test(animeId)) return json({ error: 'Invalid ID' }, 400);

      if (pathParts.length === 2 && method === 'GET') {
        return json({ items: await loadComments(db, animeId) });
      }
      if (pathParts.length === 2 && method === 'POST') {
        const body = await request.json().catch(() => ({}));
        const author = String(body.author || 'Guest').trim().slice(0, 32) || 'Guest';
        const text = String(body.text || '').trim().slice(0, 800);
        const sticker = String(body.sticker || '').trim().slice(0, 40);
        const gif = String(body.gif || '').trim();
        const safeGif = gif.startsWith('https://') ? gif.slice(0, 500) : '';
        if (!text && !sticker && !safeGif) return json({ error: 'Empty comment' }, 400);
        const id = `${Date.now()}-${randomHex(4)}`;
        const now = Date.now();
        await db
          .prepare('INSERT INTO comments (id, anime_id, author, text, sticker, gif, likes, at) VALUES (?, ?, ?, ?, ?, ?, 0, ?)')
          .bind(id, animeId, author, text, sticker, safeGif, now)
          .run();
        return json({ item: { id, author, text, sticker, gif: safeGif, likes: 0, at: now, replies: [] }, items: await loadComments(db, animeId) });
      }
      if (pathParts.length === 4 && pathParts[3] === 'reply' && method === 'POST') {
        const cid = pathParts[2];
        const body = await request.json().catch(() => ({}));
        const author = String(body.author || 'Guest').trim().slice(0, 32) || 'Guest';
        const text = String(body.text || '').trim().slice(0, 600);
        const sticker = String(body.sticker || '').trim().slice(0, 40);
        const gif = String(body.gif || '').trim();
        const safeGif = gif.startsWith('https://') ? gif.slice(0, 500) : '';
        if (!text && !sticker && !safeGif) return json({ error: 'Empty reply' }, 400);
        const id = `${Date.now()}-${randomHex(4)}`;
        await db
          .prepare('INSERT INTO comment_replies (id, comment_id, author, text, sticker, gif, at) VALUES (?, ?, ?, ?, ?, ?, ?)')
          .bind(id, cid, author, text, sticker, safeGif, Date.now())
          .run();
        return json({ items: await loadComments(db, animeId) });
      }
      if (pathParts.length === 4 && pathParts[3] === 'like' && method === 'POST') {
        const cid = pathParts[2];
        await db.prepare('UPDATE comments SET likes = likes + 1 WHERE id = ? AND anime_id = ?').bind(cid, animeId).run();
        return json({ items: await loadComments(db, animeId) });
      }
    }

    // --- GIFs (GIPHY proxy with curated fallback) ---
    if (route === 'gifs' && method === 'GET') {
      const q = (url.searchParams.get('q') || '').trim();
      const apiKey = env.GIPHY_API_KEY || '';
      if (apiKey) {
        const endpoint = q
          ? `https://api.giphy.com/v1/gifs/search?api_key=${encodeURIComponent(apiKey)}&q=${encodeURIComponent(q)}&limit=12&rating=pg-13`
          : `https://api.giphy.com/v1/gifs/trending?api_key=${encodeURIComponent(apiKey)}&limit=12&rating=pg-13`;
        const r = await fetch(endpoint);
        if (r.ok) {
          const data = await r.json();
          const items = (data.data || [])
            .map((g) => ({
              id: g.id,
              label: g.title || 'GIF',
              url: g.images?.fixed_height_small?.url || g.images?.fixed_height?.url || g.images?.original?.url || '',
            }))
            .filter((g) => g.url);
          return json({ items, provider: 'GIPHY', configured: true });
        }
      }
      const filtered = q ? FALLBACK_GIPHY.filter((g) => g.label.toLowerCase().includes(q.toLowerCase())) : FALLBACK_GIPHY;
      return json({ items: filtered.length ? filtered : FALLBACK_GIPHY, provider: 'GIPHY', configured: false });
    }

    // --- AniList Schedule (direct from Cloudflare edge!) ---
    if (route === 'schedule' && method === 'GET') {
      const from = Number(url.searchParams.get('from'));
      const until = Number(url.searchParams.get('until'));
      if (!Number.isFinite(from) || !Number.isFinite(until) || until <= from || until - from > 90000) {
        return json({ error: 'Invalid date range' }, 400);
      }
      const query = `query($a:Int!,$b:Int!){Page(page:1,perPage:50){airingSchedules(airingAt_greater:$a,airingAt_lesser:$b,sort:TIME){airingAt episode media{isAdult title{english romaji} coverImage{medium}}}}}`;
      const r = await fetch('https://graphql.anilist.co', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query, variables: { a: Math.floor(from) - 1, b: Math.floor(until) } }),
      });
      const data = await r.json();
      const rows = (data?.data?.Page?.airingSchedules || [])
        .filter((s) => !s.media?.isAdult)
        .map((s) => ({
          time: s.airingAt,
          ep: s.episode,
          name: s.media?.title?.english || s.media?.title?.romaji || '',
          img: s.media?.coverImage?.medium || '',
        }));
      return json({ items: rows });
    }

    // --- Live Catalogue (/home, /search, /detail/:id, /meta) ---
    if (route === 'home' && method === 'GET') {
      try {
        const html = await fetchHtml(`${ANIKOTO}/home`);
        const recentSec = sliceBetween(html, 'id="recent-update"', ['id="upcoming-anime"', 'id="top-anime"', '<aside', '<footer']);
        const upcomingSec = sliceBetween(html, 'id="upcoming-anime"', ['id="top-anime"', '<aside', '<footer']);
        const topSec = sliceBetween(html, 'id="top-anime"', ['class="tab-content" data-name="week"', 'class="tab-content" data-name="month"', '<footer']);
        const hotSec = sliceBetween(html, 'id="hotest"', ['id="recent-update"', '<main', '<div class="container"']);

        const rows = parseItemCards(recentSec);
        const ranked = parseRankedCards(topSec);
        const titleMap = new Map();
        for (const group of [ranked, rows]) {
          for (const item of group) titleMap.set(item.id, item);
        }
        const featured = parseFeaturedSlides(hotSec, titleMap);
        const upcoming = parseItemCards(upcomingSec);

        if (!rows.length) throw new Error('Empty catalogue');
        return json({ items: rows, featured, ranked, upcoming, offline: false }, 200, {
          'Cache-Control': 'no-store',
        });
      } catch (err) {
        const [featured, seed, cat1] = await Promise.all([
          readAssetJson(env, request, 'featured.json'),
          readAssetJson(env, request, 'seed.json'),
          readAssetJson(env, request, 'catalogue1.json'),
        ]);
        return json({
          items: seed.length ? seed : cat1,
          featured,
          ranked: cat1.slice(0, 12),
          upcoming: [],
          offline: true,
          error: err?.message || 'Catalogue fetch failed',
        }, 200, { 'Cache-Control': 'no-store' });
      }
    }

    if (route === 'search' && method === 'GET') {
      try {
        const u = new URL(`${ANIKOTO}/filter`);
        for (const [k, v] of url.searchParams.entries()) {
          if (!FILTERS.has(k) || !v) continue;
          u.searchParams.append(k, v);
        }
        const html = await fetchHtml(u.toString());
        if (!html.includes('form class="filters"')) throw new Error('Unexpected search page');
        const listSec = sliceBetween(html, 'id="list-items"', ['class="pre-pagination"', '<nav class="navigation"', '<aside', '<footer']);
        const items = parseItemCards(listSec);
        const next = /rel="next"|class="next"[^>]*>\s*<a|aria-label="Next"/i.test(html)
          || /class="page-item active"[\s\S]*?<\/li>\s*<li class="page-item">\s*<a[^>]*href="/i.test(html);
        return json({ items, next, offline: false }, 200, {
          'Cache-Control': 'public, max-age=60',
        });
      } catch {
        const page = Math.max(1, parseInt(url.searchParams.get('page') || '1', 10) || 1);
        const keyword = (url.searchParams.get('keyword') || '').toLowerCase();
        const lang = url.searchParams.get('language[]') || '';
        const termType = (url.searchParams.get('term_type[]') || '').toLowerCase();
        const [cat1, cat2, cat3, seed, featured] = await Promise.all([
          readAssetJson(env, request, 'catalogue1.json'),
          readAssetJson(env, request, 'catalogue2.json'),
          readAssetJson(env, request, 'catalogue3.json'),
          readAssetJson(env, request, 'seed.json'),
          readAssetJson(env, request, 'featured.json'),
        ]);
        const map = new Map();
        for (const item of [...cat1, ...cat2, ...cat3, ...seed, ...featured]) {
          if (item?.id && !map.has(item.id)) map.set(item.id, item);
        }
        let items = Array.from(map.values());
        if (keyword) items = items.filter((t) => (t.name || '').toLowerCase().includes(keyword));
        if (lang === 'sub') items = items.filter((t) => (t.sub || 0) > 0);
        if (lang === 'dub') items = items.filter((t) => (t.dub || 0) > 0);
        if (termType) items = items.filter((t) => (t.format || '').toLowerCase().includes(termType));
        const pageSize = 24;
        return json({
          items: items.slice((page - 1) * pageSize, page * pageSize),
          next: page * pageSize < items.length,
          offline: true,
        });
      }
    }

    if (pathParts[0] === 'detail' && pathParts[1] && method === 'GET') {
      const id = pathParts[1];
      if (!/^[A-Za-z0-9_-]{1,180}$/.test(id)) return json({ error: 'Invalid title ID' }, 400);
      try {
        const html = await fetchHtml(`${ANIKOTO}/watch/${id}`);
        const result = parseDetailHtml(id, html);
        const base = seriesName(result.name);
        const [seasonsRes, meta] = await Promise.all([
          (async () => {
            try {
              const sHtml = await fetchHtml(`${ANIKOTO}/filter?keyword=${encodeURIComponent(base)}`);
              const listSec = sliceBetween(sHtml, 'id="list-items"', ['class="pre-pagination"', '<nav class="navigation"', '<aside', '<footer']);
              return parseItemCards(listSec).filter((s) => seriesName(s.name).toLowerCase() === base.toLowerCase());
            } catch {
              return [];
            }
          })(),
          fetchAniListMeta(result.name),
        ]);
        result.seasons = seasonsRes;
        if (meta) {
          result.titleEnglish = meta.titleEnglish;
          result.titleJapanese = meta.titleJapanese;
          result.titleRomaji = meta.titleRomaji;
          if (meta.bannerImage) result.banner = meta.bannerImage;
          if (meta.trailerId) {
            result.trailerId = meta.trailerId;
            result.trailerSite = meta.trailerSite;
          }
          if ((!result.desc || result.desc.length < 80) && meta.aniDesc) result.desc = meta.aniDesc;
          if (!result.premiere && meta.seasonYear) result.premiere = String(meta.seasonYear);
        }
        return json(result, 200, { 'Cache-Control': 'public, max-age=300' });
      } catch (err) {
        return json({ error: err?.message || 'Detail unavailable' }, 502);
      }
    }

    if (route === 'meta' && method === 'GET') {
      const title = (url.searchParams.get('title') || '').trim();
      if (!title) return json(null);
      return json(await fetchAniListMeta(title), 200, { 'Cache-Control': 'public, max-age=3600' });
    }

    // --- Episode Server Resolver (pure HTTP AJAX, no Playwright needed) ---
    if (pathParts[0] === 'episode' && pathParts[1] && pathParts[2] && method === 'GET') {
      const id = pathParts[1];
      const ep = Math.max(1, parseInt(pathParts[2], 10) || 1);
      if (!/^[A-Za-z0-9_-]{1,180}$/.test(id)) return json({ error: 'Invalid title ID' }, 400);
      const reqVersion = (url.searchParams.get('version') || '').toUpperCase();
      const reqServer = (url.searchParams.get('server') || '').toLowerCase();
      const ajaxHeaders = {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        'X-Requested-With': 'XMLHttpRequest',
        Referer: `${ANIKOTO}/watch/${id}/ep-${ep}`,
      };
      try {
        const watchHtml = await fetchHtml(`${ANIKOTO}/watch/${id}/ep-${ep}`);
        const showIdMatch = watchHtml.match(/id="w-main"[^>]*data-id="(\d+)"/i)
          || watchHtml.match(/data-id="(\d+)"/i);
        if (!showIdMatch) return json({ error: 'Show ID not found', options: [] }, 404);
        const showId = showIdMatch[1];

        const epListRes = await fetch(`${ANIKOTO}/ajax/episode/list/${encodeURIComponent(showId)}`, { headers: ajaxHeaders });
        if (!epListRes.ok) throw new Error(`Episode list HTTP ${epListRes.status}`);
        const epListJson = await epListRes.json();
        const epListHtml = epListJson?.result || '';

        // Count unique episode numbers accurately
        const epNums = new Set();
        const numRe = /data-num="(\d+)"/gi;
        let nm;
        while ((nm = numRe.exec(epListHtml)) !== null) {
          epNums.add(parseInt(nm[1], 10));
        }
        const episodeCount = epNums.size || 0;

        // Find data-ids for the requested episode
        const epRegex = new RegExp(`data-num="${ep}"[^>]*data-ids="([^"]+)"`, 'i');
        const epMatch = epListHtml.match(epRegex)
          || epListHtml.match(new RegExp(`data-ids="([^"]+)"[^>]*data-num="${ep}"`, 'i'));
        if (!epMatch) {
          return json({ options: [], episodeCount, error: `Episode ${ep} not available` }, 404);
        }
        const dataIds = decodeEntities(epMatch[1]);

        const srvListRes = await fetch(`${ANIKOTO}/ajax/server/list?servers=${encodeURIComponent(dataIds)}`, { headers: ajaxHeaders });
        if (!srvListRes.ok) throw new Error(`Server list HTTP ${srvListRes.status}`);
        const srvListJson = await srvListRes.json();
        const srvHtml = srvListJson?.result || '';

        // Parse SUB and DUB server options
        const options = [];
        const typeBlocks = srvHtml.split(/<div\s+class="type"\s+data-type="/i).slice(1);
        for (const block of typeBlocks) {
          const ver = block.slice(0, block.indexOf('"')).toUpperCase() === 'DUB' ? 'DUB' : 'SUB';
          const liRe = /<li\b[^>]*data-link-id="([^"]+)"[^>]*>([\s\S]*?)<\/li>/gi;
          let lm;
          while ((lm = liRe.exec(block)) !== null) {
            options.push({
              version: ver,
              server: stripTags(lm[2]),
              linkId: decodeEntities(lm[1]),
              active: false,
            });
          }
        }
        if (!options.length) {
          return json({ options: [], episodeCount, error: 'No servers found for this episode' }, 404);
        }

        let selectedIndex = -1;
        if (reqVersion && reqServer) {
          selectedIndex = options.findIndex(
            (o) => o.version === reqVersion && o.server.toLowerCase() === reqServer
          );
        }
        if (selectedIndex < 0 && reqVersion) {
          selectedIndex = options.findIndex((o) => o.version === reqVersion);
        }
        if (selectedIndex < 0) selectedIndex = 0;
        options[selectedIndex].active = true;

        const chosen = options[selectedIndex];
        const srvGetRes = await fetch(`${ANIKOTO}/ajax/server?get=${encodeURIComponent(chosen.linkId)}`, { headers: ajaxHeaders });
        if (!srvGetRes.ok) throw new Error(`Server resolve HTTP ${srvGetRes.status}`);
        const srvGetJson = await srvGetRes.json();
        const embedUrl = srvGetJson?.result?.url || '';
        const publicOptions = options.map(({ version, server, active }) => ({ version, server, active }));

        // Fetch instant, zero-chrome episode storyboard sprite sheet (no YouTube UI/logos)
        let preview = null;
        if (embedUrl && embedUrl.includes('megaplay.buzz')) {
          try {
            const mpHeaders = {
              'User-Agent': ajaxHeaders['User-Agent'],
              Referer: `${ANIKOTO}/`,
            };
            const mpRes = await fetch(embedUrl, { headers: mpHeaders });
            if (mpRes.ok) {
              const mpHtml = await mpRes.text();
              const realId = mpHtml.match(/data-id="([^"]+)"/)?.[1];
              if (realId) {
                const gsRes = await fetch(`https://megaplay.buzz/stream/getSources?id=${encodeURIComponent(realId)}`, {
                  headers: { ...mpHeaders, 'X-Requested-With': 'XMLHttpRequest', Referer: embedUrl },
                });
                if (gsRes.ok) {
                  const gs = await gsRes.json();
                  const thumbTrack = (gs.tracks || []).find((t) => t.kind === 'thumbnails' && t.file);
                  if (thumbTrack?.file) {
                    const vttRes = await fetch(thumbTrack.file, { headers: { Referer: 'https://megaplay.buzz/' } });
                    if (vttRes.ok) {
                      const vtt = await vttRes.text();
                      const base = thumbTrack.file.slice(0, thumbTrack.file.lastIndexOf('/') + 1);
                      const frames = [];
                      const fRe = /([^\s#]+\.(?:webp|jpg|jpeg|png))#xywh=(\d+),(\d+),(\d+),(\d+)/gi;
                      let fm;
                      let firstFile = '';
                      while ((fm = fRe.exec(vtt)) !== null && frames.length < 48) {
                        if (!firstFile) firstFile = fm[1];
                        if (fm[1] !== firstFile) break;
                        frames.push({
                          x: parseInt(fm[2], 10),
                          y: parseInt(fm[3], 10),
                          w: parseInt(fm[4], 10),
                          h: parseInt(fm[5], 10),
                        });
                      }
                      if (firstFile && frames.length >= 2) {
                        const rawSprite = new URL(firstFile, base).toString();
                        preview = {
                          spriteUrl: `/api/img-proxy?url=${encodeURIComponent(rawSprite)}`,
                          frames,
                        };
                      }
                    }
                  }
                }
              }
            }
          } catch {
            // Optional preview — never block episode playback
          }
        }

        return json(
          {
            options: publicOptions,
            selectedIndex,
            embedUrl,
            episodeCount,
            skipData: srvGetJson?.result?.skip_data || null,
            preview,
          },
          200,
          { 'Cache-Control': 'public, max-age=180' }
        );
      } catch (err) {
        return json({ error: err?.message || 'Episode resolver failed', options: [] }, 502);
      }
    }

    // --- Cached Image Proxy for Episode Sprite Previews ---
    if (route === 'img-proxy' && method === 'GET') {
      const target = (url.searchParams.get('url') || '').trim();
      if (!target.startsWith('https://')) return json({ error: 'Invalid URL' }, 400);
      try {
        const up = await fetch(target, {
          headers: {
            'User-Agent': UA,
            Referer: 'https://megaplay.buzz/',
          },
        });
        if (!up.ok) return new Response('Upstream error', { status: up.status });
        const ct = up.headers.get('content-type') || '';
        if (!ct.startsWith('image/')) return new Response('Not an image', { status: 400 });
        return new Response(up.body, {
          status: 200,
          headers: {
            'Content-Type': ct,
            'Cache-Control': 'public, max-age=86400, immutable',
            'Access-Control-Allow-Origin': '*',
          },
        });
      } catch {
        return new Response('Proxy error', { status: 502 });
      }
    }

    return json({ error: 'Endpoint not available on static edge deployment' }, 404);
  } catch (err) {
    return json({ error: err?.message || 'Server error' }, 500);
  }
}
