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

    return json({ error: 'Endpoint not available on static edge deployment' }, 404);
  } catch (err) {
    return json({ error: err?.message || 'Server error' }, 500);
  }
}
