import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
let usePostgres = false;
let sqliteDb = null;
let pgPool = null;

function convertPlaceholders(sql) {
  let i = 0;
  return sql.replace(/\?/g, () => `$${++i}`);
}

const SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS rooms (
    code TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    passcode_hash TEXT,
    created_by TEXT NOT NULL,
    require_approval INTEGER NOT NULL DEFAULT 0,
    default_role TEXT NOT NULL DEFAULT 'editor',
    storage_mode TEXT NOT NULL DEFAULT 'local',
    is_sleeping INTEGER NOT NULL DEFAULT 0,
    avatar_url TEXT,
    created_at BIGINT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS room_members (
    room_code TEXT NOT NULL REFERENCES rooms(code) ON DELETE CASCADE,
    member_name TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'editor',
    avatar_url TEXT,
    joined_at BIGINT NOT NULL,
    PRIMARY KEY (room_code, member_name)
  );

  CREATE TABLE IF NOT EXISTS invites (
    token TEXT PRIMARY KEY,
    room_code TEXT NOT NULL REFERENCES rooms(code) ON DELETE CASCADE,
    role TEXT NOT NULL DEFAULT 'editor',
    created_by TEXT NOT NULL,
    expires_at BIGINT,
    max_uses INTEGER,
    uses INTEGER NOT NULL DEFAULT 0,
    created_at BIGINT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS folders (
    id TEXT PRIMARY KEY,
    room_code TEXT NOT NULL REFERENCES rooms(code) ON DELETE CASCADE,
    name TEXT NOT NULL,
    created_by TEXT NOT NULL,
    created_at BIGINT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS items (
    id TEXT PRIMARY KEY,
    room_code TEXT NOT NULL REFERENCES rooms(code) ON DELETE CASCADE,
    folder_id TEXT REFERENCES folders(id) ON DELETE SET NULL,
    title TEXT NOT NULL,
    original_name TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    kind TEXT NOT NULL,
    size BIGINT NOT NULL,
    file_path TEXT NOT NULL,
    thumb_path TEXT,
    storage_provider TEXT NOT NULL DEFAULT 'local',
    file_hash TEXT,
    phash TEXT,
    duplicate_of TEXT,
    exif_json TEXT NOT NULL DEFAULT '{}',
    status TEXT NOT NULL DEFAULT 'approved',
    caption TEXT NOT NULL DEFAULT '',
    tags TEXT NOT NULL DEFAULT '[]',
    trim_start DOUBLE PRECISION NOT NULL DEFAULT 0,
    trim_end DOUBLE PRECISION NOT NULL DEFAULT 0,
    reactions TEXT NOT NULL DEFAULT '{}',
    uploaded_by TEXT NOT NULL,
    updated_by TEXT NOT NULL,
    created_at BIGINT NOT NULL,
    updated_at BIGINT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS item_versions (
    id TEXT PRIMARY KEY,
    item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    room_code TEXT NOT NULL REFERENCES rooms(code) ON DELETE CASCADE,
    file_path TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    size BIGINT NOT NULL,
    edited_by TEXT NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    created_at BIGINT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS comments (
    id TEXT PRIMARY KEY,
    item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    room_code TEXT NOT NULL REFERENCES rooms(code) ON DELETE CASCADE,
    author TEXT NOT NULL,
    body TEXT NOT NULL,
    created_at BIGINT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS activities (
    id TEXT PRIMARY KEY,
    room_code TEXT NOT NULL REFERENCES rooms(code) ON DELETE CASCADE,
    actor TEXT NOT NULL,
    action TEXT NOT NULL,
    target_title TEXT NOT NULL DEFAULT '',
    details TEXT NOT NULL DEFAULT '',
    created_at BIGINT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS messages (
    id TEXT PRIMARY KEY,
    room_code TEXT NOT NULL REFERENCES rooms(code) ON DELETE CASCADE,
    sender TEXT NOT NULL,
    recipient TEXT,
    msg_type TEXT NOT NULL DEFAULT 'text',
    media_url TEXT,
    body TEXT NOT NULL DEFAULT '',
    delivered_to TEXT NOT NULL DEFAULT '[]',
    read_by TEXT NOT NULL DEFAULT '[]',
    read_timestamps TEXT NOT NULL DEFAULT '{}',
    reactions TEXT NOT NULL DEFAULT '{}',
    reply_to_id TEXT,
    reply_to_sender TEXT,
    reply_to_body TEXT,
    pinned INTEGER NOT NULL DEFAULT 0,
    starred_by TEXT NOT NULL DEFAULT '[]',
    ref_item TEXT,
    created_at BIGINT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_folders_room ON folders(room_code);
  CREATE INDEX IF NOT EXISTS idx_items_room ON items(room_code);
  CREATE INDEX IF NOT EXISTS idx_versions_item ON item_versions(item_id);
  CREATE INDEX IF NOT EXISTS idx_comments_item ON comments(item_id);
  CREATE INDEX IF NOT EXISTS idx_invites_room ON invites(room_code);
  CREATE INDEX IF NOT EXISTS idx_activities_room ON activities(room_code);
  CREATE INDEX IF NOT EXISTS idx_messages_room ON messages(room_code);

  CREATE TABLE IF NOT EXISTS room_edit_requests (
    id TEXT PRIMARY KEY,
    room_code TEXT NOT NULL REFERENCES rooms(code) ON DELETE CASCADE,
    requested_by TEXT NOT NULL,
    new_name TEXT,
    new_avatar_url TEXT,
    status TEXT NOT NULL DEFAULT 'pending',
    created_at BIGINT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_room_edit_req_room ON room_edit_requests(room_code);

  CREATE TABLE IF NOT EXISTS chat_groups (
    id TEXT PRIMARY KEY,
    room_code TEXT NOT NULL REFERENCES rooms(code) ON DELETE CASCADE,
    name TEXT NOT NULL,
    created_by TEXT NOT NULL,
    members TEXT NOT NULL DEFAULT '[]',
    created_at BIGINT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_chat_groups_room ON chat_groups(room_code);

  CREATE TABLE IF NOT EXISTS chat_history_access (
    id TEXT PRIMARY KEY,
    room_code TEXT NOT NULL REFERENCES rooms(code) ON DELETE CASCADE,
    channel TEXT NOT NULL,
    member_name TEXT NOT NULL,
    history_from BIGINT NOT NULL DEFAULT 0,
    shared_by TEXT,
    shared_at BIGINT,
    UNIQUE(room_code, channel, member_name)
  );
  CREATE INDEX IF NOT EXISTS idx_chat_history_access_room ON chat_history_access(room_code);

  CREATE TABLE IF NOT EXISTS member_holds (
    id TEXT PRIMARY KEY,
    room_code TEXT NOT NULL REFERENCES rooms(code) ON DELETE CASCADE,
    channel TEXT NOT NULL,
    member_name TEXT NOT NULL,
    placed_by TEXT NOT NULL,
    notify_member INTEGER NOT NULL DEFAULT 0,
    hold_start BIGINT NOT NULL,
    hold_until BIGINT,
    duration_ms BIGINT,
    status TEXT NOT NULL DEFAULT 'active',
    share_chat_after INTEGER NOT NULL DEFAULT 0,
    share_media_after INTEGER NOT NULL DEFAULT 0,
    ended_at BIGINT,
    ended_by TEXT,
    created_at BIGINT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_member_holds_room ON member_holds(room_code);
`;

export async function initDb() {
  usePostgres = Boolean(process.env.DATABASE_URL);
  if (usePostgres) {
    pgPool = new pg.Pool({
      connectionString: process.env.DATABASE_URL,
      ssl: { rejectUnauthorized: false },
    });
    await pgPool.query(SCHEMA_SQL);
    await pgPool.query(`ALTER TABLE rooms ADD COLUMN IF NOT EXISTS avatar_url TEXT`);
    await pgPool.query(`ALTER TABLE rooms ADD COLUMN IF NOT EXISTS is_sleeping INTEGER NOT NULL DEFAULT 0`);
    await pgPool.query(`ALTER TABLE room_members ADD COLUMN IF NOT EXISTS avatar_url TEXT`);
    await pgPool.query(`ALTER TABLE messages ADD COLUMN IF NOT EXISTS msg_type TEXT NOT NULL DEFAULT 'text'`);
    await pgPool.query(`ALTER TABLE messages ADD COLUMN IF NOT EXISTS media_url TEXT`);
    await pgPool.query(`ALTER TABLE messages ADD COLUMN IF NOT EXISTS delivered_to TEXT NOT NULL DEFAULT '[]'`);
    await pgPool.query(`ALTER TABLE messages ADD COLUMN IF NOT EXISTS read_by TEXT NOT NULL DEFAULT '[]'`);
    await pgPool.query(`ALTER TABLE messages ADD COLUMN IF NOT EXISTS read_timestamps TEXT NOT NULL DEFAULT '{}'`);
    await pgPool.query(`ALTER TABLE messages ADD COLUMN IF NOT EXISTS reactions TEXT NOT NULL DEFAULT '{}'`);
    await pgPool.query(`ALTER TABLE messages ADD COLUMN IF NOT EXISTS reply_to_id TEXT`);
    await pgPool.query(`ALTER TABLE messages ADD COLUMN IF NOT EXISTS reply_to_sender TEXT`);
    await pgPool.query(`ALTER TABLE messages ADD COLUMN IF NOT EXISTS reply_to_body TEXT`);
    await pgPool.query(`ALTER TABLE messages ADD COLUMN IF NOT EXISTS pinned INTEGER NOT NULL DEFAULT 0`);
    await pgPool.query(`ALTER TABLE messages ADD COLUMN IF NOT EXISTS starred_by TEXT NOT NULL DEFAULT '[]'`);
    await pgPool.query(`ALTER TABLE messages ADD COLUMN IF NOT EXISTS ref_item TEXT`);
    console.log('Connected to PostgreSQL database');
  } else {
    const dataDir = path.join(__dirname, 'data');
    fs.mkdirSync(dataDir, { recursive: true });
    sqliteDb = new DatabaseSync(path.join(dataDir, 'picsroom.db'));
    sqliteDb.exec(`PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;`);
    sqliteDb.exec(SCHEMA_SQL);

    const safeAlter = (sql) => {
      try { sqliteDb.exec(sql); } catch {}
    };
    safeAlter(`ALTER TABLE rooms ADD COLUMN require_approval INTEGER NOT NULL DEFAULT 0`);
    safeAlter(`ALTER TABLE rooms ADD COLUMN default_role TEXT NOT NULL DEFAULT 'editor'`);
    safeAlter(`ALTER TABLE rooms ADD COLUMN storage_mode TEXT NOT NULL DEFAULT 'local'`);
    safeAlter(`ALTER TABLE rooms ADD COLUMN avatar_url TEXT`);
    safeAlter(`ALTER TABLE rooms ADD COLUMN is_sleeping INTEGER NOT NULL DEFAULT 0`);
    safeAlter(`ALTER TABLE room_members ADD COLUMN avatar_url TEXT`);
    safeAlter(`ALTER TABLE items ADD COLUMN thumb_path TEXT`);
    safeAlter(`ALTER TABLE items ADD COLUMN storage_provider TEXT NOT NULL DEFAULT 'local'`);
    safeAlter(`ALTER TABLE items ADD COLUMN file_hash TEXT`);
    safeAlter(`ALTER TABLE items ADD COLUMN phash TEXT`);
    safeAlter(`ALTER TABLE items ADD COLUMN duplicate_of TEXT`);
    safeAlter(`ALTER TABLE items ADD COLUMN exif_json TEXT NOT NULL DEFAULT '{}'`);
    safeAlter(`ALTER TABLE items ADD COLUMN status TEXT NOT NULL DEFAULT 'approved'`);
    safeAlter(`ALTER TABLE messages ADD COLUMN msg_type TEXT NOT NULL DEFAULT 'text'`);
    safeAlter(`ALTER TABLE messages ADD COLUMN media_url TEXT`);
    safeAlter(`ALTER TABLE messages ADD COLUMN delivered_to TEXT NOT NULL DEFAULT '[]'`);
    safeAlter(`ALTER TABLE messages ADD COLUMN read_by TEXT NOT NULL DEFAULT '[]'`);
    safeAlter(`ALTER TABLE messages ADD COLUMN read_timestamps TEXT NOT NULL DEFAULT '{}'`);
    safeAlter(`ALTER TABLE messages ADD COLUMN reactions TEXT NOT NULL DEFAULT '{}'`);
    safeAlter(`ALTER TABLE messages ADD COLUMN reply_to_id TEXT`);
    safeAlter(`ALTER TABLE messages ADD COLUMN reply_to_sender TEXT`);
    safeAlter(`ALTER TABLE messages ADD COLUMN reply_to_body TEXT`);
    safeAlter(`ALTER TABLE messages ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0`);
    safeAlter(`ALTER TABLE messages ADD COLUMN starred_by TEXT NOT NULL DEFAULT '[]'`);
    safeAlter(`ALTER TABLE messages ADD COLUMN ref_item TEXT`);
    console.log('Connected to local SQLite database');
  }
}

function normalizeRowNumbers(row) {
  if (!row) return null;
  // pg returns BIGINT as string; convert numeric timestamp/size fields to Number
  const numFields = ['created_at', 'updated_at', 'joined_at', 'expires_at', 'size'];
  const out = { ...row };
  for (const f of numFields) {
    if (out[f] !== undefined && out[f] !== null) {
      out[f] = Number(out[f]);
    }
  }
  return out;
}

export const db = {
  async get(sql, ...params) {
    if (usePostgres) {
      const res = await pgPool.query(convertPlaceholders(sql), params);
      return normalizeRowNumbers(res.rows[0] || null);
    }
    return sqliteDb.prepare(sql).get(...params) || null;
  },

  async all(sql, ...params) {
    if (usePostgres) {
      const res = await pgPool.query(convertPlaceholders(sql), params);
      return res.rows.map(normalizeRowNumbers);
    }
    return sqliteDb.prepare(sql).all(...params);
  },

  async run(sql, ...params) {
    if (usePostgres) {
      return await pgPool.query(convertPlaceholders(sql), params);
    }
    return sqliteDb.prepare(sql).run(...params);
  },
};

export function parseItemRow(row) {
  if (!row) return null;
  let tags = [];
  let reactions = {};
  let exif = {};
  try { tags = JSON.parse(row.tags || '[]'); } catch {}
  try { reactions = JSON.parse(row.reactions || '{}'); } catch {}
  try { exif = JSON.parse(row.exif_json || '{}'); } catch {}
  return {
    ...row,
    tags,
    reactions,
    exif,
    url: row.storage_provider === 's3'
      ? `/api/s3-file/${row.id}`
      : `/uploads/${row.file_path}`,
    thumbUrl: row.thumb_path ? `/uploads/${row.thumb_path}` : null,
  };
}
