import Database from 'better-sqlite3';
import { mkdirSync, existsSync } from 'fs';
import { dirname } from 'path';

const DB_PATH = process.env.DB_PATH || './data/memory.sqlite';

let db = null;

/**
 * Initialize the database and create tables if they don't exist
 */
export function initDb() {
  const dir = dirname(DB_PATH);
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true });
  }

  db = new Database(DB_PATH);

  db.exec(`
    CREATE TABLE IF NOT EXISTS recent_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      channel_id TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('user', 'assistant')),
      user_id TEXT,
      content TEXT NOT NULL,
      created_at INTEGER DEFAULT (strftime('%s', 'now'))
    );

    CREATE INDEX IF NOT EXISTS idx_recent_messages_channel ON recent_messages(channel_id);
    CREATE INDEX IF NOT EXISTS idx_recent_messages_channel_created ON recent_messages(channel_id, created_at);

    CREATE TABLE IF NOT EXISTS long_term_memories (
      key TEXT PRIMARY KEY,
      user_id TEXT,
      value TEXT NOT NULL,
      scope TEXT,
      created_at INTEGER DEFAULT (strftime('%s', 'now')),
      updated_at INTEGER DEFAULT (strftime('%s', 'now'))
    );

    CREATE INDEX IF NOT EXISTS idx_long_term_memories_user_id ON long_term_memories(user_id);
  `);

  // Migration: add user_id if table existed without it
  try {
    const tableInfo = db.prepare("PRAGMA table_info(long_term_memories)").all();
    const hasUserId = tableInfo.some((col) => col.name === 'user_id');
    if (!hasUserId) {
      db.exec('ALTER TABLE long_term_memories ADD COLUMN user_id TEXT');
      db.exec('CREATE INDEX IF NOT EXISTS idx_long_term_memories_user_id ON long_term_memories(user_id)');
    }
  } catch (_) {}

  return db;
}

/**
 * Add a message to the recent messages rolling window
 * @param {string} channelId - Discord channel ID
 * @param {string|null} userId - Discord user ID (null for assistant messages)
 * @param {string} content - Message content
 * @param {'user'|'assistant'} [role='user'] - Message role
 */
export function addRecentMessage(channelId, userId, content, role = 'user') {
  if (!db) initDb();

  const stmt = db.prepare(
    'INSERT INTO recent_messages (channel_id, role, user_id, content) VALUES (?, ?, ?, ?)'
  );
  stmt.run(channelId, role, userId, content);

  // Keep only the last 5 messages per channel
  const keepLimit = 5;
  db.prepare(`
    DELETE FROM recent_messages
    WHERE channel_id = ? AND id NOT IN (
      SELECT id FROM recent_messages
      WHERE channel_id = ?
      ORDER BY created_at DESC
      LIMIT ?
    )
  `).run(channelId, channelId, keepLimit);
}

/**
 * Get recent messages for a channel (for short-term context)
 * @param {string} channelId - Discord channel ID
 * @param {number} [limit=5] - Max number of messages to return
 * @returns {Array<{role: string, content: string, userId?: string|null}>}
 */
export function getRecentMessages(channelId, limit = 5) {
  if (!db) initDb();

  const rows = db.prepare(`
    SELECT role, content, user_id
    FROM recent_messages
    WHERE channel_id = ?
    ORDER BY created_at ASC
    LIMIT ?
  `).all(channelId, limit);

  return rows.map((r) => ({ role: r.role, content: r.content, userId: r.user_id ?? null }));
}

/**
 * Update the content (and role) of the most recent messages in a channel.
 * Used after the memory manager returns pruned vital-only messages.
 * @param {string} channelId - Discord channel ID
 * @param {Array<{role: string, content: string}>} messages - New content for each message, oldest to newest
 */
export function updateRecentMessagesContent(channelId, messages) {
  if (!db) initDb();
  if (!messages || messages.length === 0) return;

  const ids = db.prepare(`
    SELECT id FROM recent_messages
    WHERE channel_id = ?
    ORDER BY created_at ASC
    LIMIT ?
  `).all(channelId, messages.length);

  const updateStmt = db.prepare('UPDATE recent_messages SET role = ?, content = ? WHERE id = ?');
  for (let i = 0; i < ids.length && i < messages.length; i++) {
    updateStmt.run(messages[i].role, messages[i].content, ids[i].id);
  }
}

/**
 * Store a long-term memory (generic key; use setLongTermForUser for user-scoped memories)
 * @param {string} key - Memory key (e.g. 'user:123:critical')
 * @param {string} value - Memory value
 * @param {string} [scope] - Optional scope
 */
export function setLongTerm(key, value, scope = null) {
  if (!db) initDb();

  const userId = key.startsWith('user:') ? key.split(':')[1] || null : null;
  db.prepare(`
    INSERT INTO long_term_memories (key, user_id, value, scope, updated_at)
    VALUES (?, ?, ?, ?, strftime('%s', 'now'))
    ON CONFLICT(key) DO UPDATE SET
      user_id = COALESCE(excluded.user_id, user_id),
      value = excluded.value,
      scope = COALESCE(excluded.scope, scope),
      updated_at = strftime('%s', 'now')
  `).run(key, userId, value, scope);
}

/**
 * Store a long-term memory for a specific user (indexed by user for retrieval)
 * @param {string} userId - Discord user ID
 * @param {string} keySuffix - Key suffix (e.g. 'critical')
 * @param {string} value - Memory value
 * @param {string} [scope] - Optional scope
 * @param {boolean} [append=false] - If true, append to existing value; otherwise replace
 * @param {number} [maxLength=4000] - When appending, trim total length to this (keeps tail)
 */
export function setLongTermForUser(userId, keySuffix, value, scope = null, append = false, maxLength = 4000) {
  if (!db) initDb();

  const key = `user:${userId}:${keySuffix}`;
  let finalValue = value;
  if (append) {
    const existing = getLongTerm(key);
    if (existing && value) {
      finalValue = `${existing}\n${value}`.trim();
    } else if (existing) {
      finalValue = existing;
    }
    if (finalValue.length > maxLength) {
      finalValue = finalValue.slice(-maxLength);
    }
  }

  db.prepare(`
    INSERT INTO long_term_memories (key, user_id, value, scope, updated_at)
    VALUES (?, ?, ?, ?, strftime('%s', 'now'))
    ON CONFLICT(key) DO UPDATE SET
      user_id = excluded.user_id,
      value = excluded.value,
      scope = COALESCE(excluded.scope, scope),
      updated_at = strftime('%s', 'now')
  `).run(key, userId, finalValue, scope);
}

/**
 * Get all long-term memories for a user (for prompt context).
 * Returns a single string of combined memory values, or null if none.
 * @param {string} userId - Discord user ID
 * @returns {string|null} - Combined memory text or null
 */
export function getLongTermMemoriesForUser(userId) {
  if (!db) initDb();

  const rows = db.prepare(`
    SELECT value FROM long_term_memories
    WHERE user_id = ?
    ORDER BY key ASC
  `).all(userId);

  if (!rows.length) return null;
  return rows.map((r) => r.value).filter(Boolean).join('\n\n').trim() || null;
}

/**
 * Retrieve a long-term memory by full key
 * @param {string} key - Memory key (e.g. 'user:123:critical')
 * @returns {string|null} - Memory value or null if not found
 */
export function getLongTerm(key) {
  if (!db) initDb();

  const row = db.prepare('SELECT value FROM long_term_memories WHERE key = ?').get(key);
  return row ? row.value : null;
}
