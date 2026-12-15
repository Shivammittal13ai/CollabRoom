import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dataDir = path.join(__dirname, 'data');
fs.mkdirSync(dataDir, { recursive: true });

export const db = new DatabaseSync(path.join(dataDir, 'picsroom.db'));

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS rooms (
    code TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    passcode_hash TEXT,
    created_by TEXT NOT NULL,
    require_approval INTEGER NOT NULL DEFAULT 0,
    default_role TEXT NOT NULL DEFAULT 'editor',
    storage_mode TEXT NOT NULL DEFAULT 'local',
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS room_members (
    room_code TEXT NOT NULL REFERENCES rooms(code) ON DELETE CASCADE,
    member_name TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'editor',
    joined_at INTEGER NOT NULL,
    PRIMARY KEY (room_code, member_name)
  );

  CREATE TABLE IF NOT EXISTS invites (
    token TEXT PRIMARY KEY,
    room_code TEXT NOT NULL REFERENCES rooms(code) ON DELETE CASCADE,
    role TEXT NOT NULL DEFAULT 'editor',
    created_by TEXT NOT NULL,
    expires_at INTEGER,
    max_uses INTEGER,
    uses INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS folders (
    id TEXT PRIMARY KEY,
    room_code TEXT NOT NULL REFERENCES rooms(code) ON DELETE CASCADE,
    name TEXT NOT NULL,
    created_by TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS items (
    id TEXT PRIMARY KEY,
    room_code TEXT NOT NULL REFERENCES rooms(code) ON DELETE CASCADE,
    folder_id TEXT REFERENCES folders(id) ON DELETE SET NULL,
    title TEXT NOT NULL,
    original_name TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    kind TEXT NOT NULL,
    size INTEGER NOT NULL,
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
    trim_start REAL NOT NULL DEFAULT 0,
    trim_end REAL NOT NULL DEFAULT 0,
    reactions TEXT NOT NULL DEFAULT '{}',
    uploaded_by TEXT NOT NULL,
    updated_by TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS item_versions (
    id TEXT PRIMARY KEY,
    item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    room_code TEXT NOT NULL REFERENCES rooms(code) ON DELETE CASCADE,
    file_path TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    size INTEGER NOT NULL,
    edited_by TEXT NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS comments (
    id TEXT PRIMARY KEY,
    item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    room_code TEXT NOT NULL REFERENCES rooms(code) ON DELETE CASCADE,
    author TEXT NOT NULL,
    body TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS activities (
    id TEXT PRIMARY KEY,
    room_code TEXT NOT NULL REFERENCES rooms(code) ON DELETE CASCADE,
    actor TEXT NOT NULL,
    action TEXT NOT NULL,
    target_title TEXT NOT NULL DEFAULT '',
    details TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS messages (
    id TEXT PRIMARY KEY,
    room_code TEXT NOT NULL REFERENCES rooms(code) ON DELETE CASCADE,
    sender TEXT NOT NULL,
    recipient TEXT,
    body TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_folders_room ON folders(room_code);
  CREATE INDEX IF NOT EXISTS idx_items_room ON items(room_code);
  CREATE INDEX IF NOT EXISTS idx_versions_item ON item_versions(item_id);
  CREATE INDEX IF NOT EXISTS idx_comments_item ON comments(item_id);
  CREATE INDEX IF NOT EXISTS idx_invites_room ON invites(room_code);
  CREATE INDEX IF NOT EXISTS idx_activities_room ON activities(room_code);
  CREATE INDEX IF NOT EXISTS idx_messages_room ON messages(room_code);
`);

const safeAlter = (sql) => {
  try { db.exec(sql); } catch {}
};
safeAlter(`ALTER TABLE rooms ADD COLUMN require_approval INTEGER NOT NULL DEFAULT 0`);
safeAlter(`ALTER TABLE rooms ADD COLUMN default_role TEXT NOT NULL DEFAULT 'editor'`);
safeAlter(`ALTER TABLE rooms ADD COLUMN storage_mode TEXT NOT NULL DEFAULT 'local'`);
safeAlter(`ALTER TABLE items ADD COLUMN thumb_path TEXT`);
safeAlter(`ALTER TABLE items ADD COLUMN storage_provider TEXT NOT NULL DEFAULT 'local'`);
safeAlter(`ALTER TABLE items ADD COLUMN file_hash TEXT`);
safeAlter(`ALTER TABLE items ADD COLUMN phash TEXT`);
safeAlter(`ALTER TABLE items ADD COLUMN duplicate_of TEXT`);
safeAlter(`ALTER TABLE items ADD COLUMN exif_json TEXT NOT NULL DEFAULT '{}'`);
safeAlter(`ALTER TABLE items ADD COLUMN status TEXT NOT NULL DEFAULT 'approved'`);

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
    url: row.storage_provider === 's3' && row.file_path.startsWith('http')
      ? row.file_path
      : `/uploads/${row.file_path}`,
    thumbUrl: row.thumb_path ? `/uploads/${row.thumb_path}` : null,
  };
}
