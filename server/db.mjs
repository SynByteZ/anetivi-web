import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DB_PATH = path.join(__dirname, 'anetivi.db');

export const db = new DatabaseSync(DB_PATH);

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    email TEXT UNIQUE NOT NULL,
    name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    password_salt TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS user_data (
    user_id TEXT PRIMARY KEY,
    payload_json TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );
`);

export function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return { hash, salt };
}

export function verifyPassword(password, hash, salt) {
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(hash, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export function createUser(email, password, name) {
  const normalizedEmail = String(email || '').trim().toLowerCase();
  const displayName = String(name || normalizedEmail.split('@')[0] || 'Viewer').trim().slice(0, 30);
  if (!normalizedEmail || !normalizedEmail.includes('@')) throw new Error('Enter a valid email address');
  if (!password || String(password).length < 6) throw new Error('Password must be at least 6 characters');

  const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(normalizedEmail);
  if (existing) throw new Error('An account with this email already exists');

  const id = crypto.randomUUID();
  const { hash, salt } = hashPassword(password);
  const now = Date.now();
  db.prepare(
    'INSERT INTO users (id, email, name, password_hash, password_salt, created_at) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(id, normalizedEmail, displayName, hash, salt, now);

  const emptyPayload = JSON.stringify({});
  db.prepare(
    'INSERT INTO user_data (user_id, payload_json, updated_at) VALUES (?, ?, ?)'
  ).run(id, emptyPayload, now);

  return { id, email: normalizedEmail, name: displayName, createdAt: now };
}

export function authenticateUser(email, password) {
  const normalizedEmail = String(email || '').trim().toLowerCase();
  const row = db.prepare('SELECT * FROM users WHERE email = ?').get(normalizedEmail);
  if (!row || !verifyPassword(String(password || ''), row.password_hash, row.password_salt)) {
    throw new Error('Invalid email or password');
  }
  return { id: row.id, email: row.email, name: row.name, createdAt: row.created_at };
}

export function createSession(userId) {
  const token = crypto.randomBytes(32).toString('hex');
  const expiresAt = Date.now() + 30 * 24 * 60 * 60 * 1000; // 30 days
  db.prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)').run(token, userId, expiresAt);
  return { token, expiresAt };
}

export function getSessionUser(token) {
  if (!token) return null;
  const row = db
    .prepare(
      `SELECT u.id, u.email, u.name, u.created_at, s.expires_at
       FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token = ?`
    )
    .get(token);
  if (!row) return null;
  if (row.expires_at < Date.now()) {
    db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
    return null;
  }
  return { id: row.id, email: row.email, name: row.name, createdAt: row.created_at };
}

export function deleteSession(token) {
  if (!token) return;
  db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
}

export function getUserData(userId) {
  const row = db.prepare('SELECT payload_json, updated_at FROM user_data WHERE user_id = ?').get(userId);
  if (!row) return { data: null, updatedAt: 0 };
  try {
    return { data: JSON.parse(row.payload_json), updatedAt: row.updated_at };
  } catch {
    return { data: null, updatedAt: 0 };
  }
}

export function saveUserData(userId, payload) {
  const now = Date.now();
  const serialized = JSON.stringify(payload || {});
  if (serialized.length > 2000000) throw new Error('User data exceeds size limit');
  db.prepare(
    `INSERT INTO user_data (user_id, payload_json, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET payload_json = excluded.payload_json, updated_at = excluded.updated_at`
  ).run(userId, serialized, now);
  if (payload?.name) {
    db.prepare('UPDATE users SET name = ? WHERE id = ?').run(String(payload.name).slice(0, 30), userId);
  }
  return { updatedAt: now };
}
