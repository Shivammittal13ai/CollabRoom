import express from 'express';
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import cors from 'cors';
import multer from 'multer';
import archiver from 'archiver';
import ffmpegPath from 'ffmpeg-static';
import { Server } from 'socket.io';
import { db, initDb, parseItemRow } from './db.js';
import {
  analyzeImageSmart,
  computeFileSha256,
  extractExifMetadata,
  hammingDistance,
} from './smart.js';
import {
  deleteFromStorage,
  getCloudConfigStatus,
  getFromCloud,
  updateCloudConfig,
  uploadToCloudIfEnabled,
} from './storage.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const envPath = path.join(__dirname, '.env');
if (fs.existsSync(envPath) && typeof process.loadEnvFile === 'function') {
  process.loadEnvFile(envPath);
}
const uploadsRoot = path.join(__dirname, 'uploads');
fs.mkdirSync(uploadsRoot, { recursive: true });

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*', methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE'] },
  maxHttpBufferSize: 50 * 1024 * 1024,
});

app.use(cors());
app.use(express.json({ limit: '10mb' }));
app.use('/uploads', express.static(uploadsRoot));

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, uptime: process.uptime() });
});

app.get('/api/s3-file/:itemId', async (req, res) => {
  try {
    const item = await db.get('SELECT * FROM items WHERE id = ?', req.params.itemId);
    if (!item || item.storage_provider !== 's3') {
      return res.status(404).json({ error: 'Cloud file not found' });
    }
    const obj = await getFromCloud(item.file_path);
    res.setHeader('Content-Type', obj.ContentType || item.mime_type || 'application/octet-stream');
    res.setHeader('Cache-Control', 'public, max-age=31536000');
    if (obj.Body && typeof obj.Body.pipe === 'function') {
      obj.Body.pipe(res);
    } else if (obj.Body && typeof obj.Body.transformToByteArray === 'function') {
      const bytes = await obj.Body.transformToByteArray();
      res.send(Buffer.from(bytes));
    } else {
      res.status(500).end('Empty stream');
    }
  } catch (err) {
    res.status(502).json({ error: err instanceof Error ? err.message : 'Failed to fetch from S3' });
  }
});

app.get('/api/s3-chat-file/:roomCode/:filename', async (req, res) => {
  try {
    const key = `${req.params.roomCode}/${req.params.filename}`;
    const obj = await getFromCloud(key);
    res.setHeader('Content-Type', obj.ContentType || 'application/octet-stream');
    res.setHeader('Cache-Control', 'public, max-age=31536000');
    if (obj.Body && typeof obj.Body.pipe === 'function') {
      obj.Body.pipe(res);
    } else if (obj.Body && typeof obj.Body.transformToByteArray === 'function') {
      const bytes = await obj.Body.transformToByteArray();
      res.send(Buffer.from(bytes));
    } else {
      res.status(500).end('Empty stream');
    }
  } catch (err) {
    res.status(502).json({ error: err instanceof Error ? err.message : 'Failed to fetch attachment' });
  }
});

const ROLE_RANK = { viewer: 1, editor: 2, admin: 3 };

async function logActivity(roomCode, actor, action, targetTitle = '', details = '') {
  const entry = {
    id: crypto.randomUUID(),
    room_code: roomCode,
    actor: (actor || 'Member').trim(),
    action,
    target_title: targetTitle,
    details,
    created_at: Date.now(),
  };
  await db.run(
    'INSERT INTO activities (id, room_code, actor, action, target_title, details, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    entry.id,
    entry.room_code,
    entry.actor,
    entry.action,
    entry.target_title,
    entry.details,
    entry.created_at
  );
  const excluded = await getActiveHeldUserRooms(roomCode, 'group', actor);
  if (excluded.length > 0) {
    io.to(roomCode).except(excluded).emit('activity:added', entry);
  } else {
    io.to(roomCode).emit('activity:added', entry);
  }
  return entry;
}

async function expireStaleHolds(roomCode) {
  const now = Date.now();
  await db.run(
    `UPDATE member_holds
     SET status = 'ended', ended_at = COALESCE(hold_until, ?), ended_by = 'system'
     WHERE room_code = ? AND status = 'active' AND hold_until IS NOT NULL AND hold_until <= ?`,
    now,
    roomCode,
    now
  );
}

async function getMemberHoldsForUser(roomCode, memberName) {
  await expireStaleHolds(roomCode);
  return db.all(
    `SELECT * FROM member_holds
     WHERE room_code = ? AND lower(member_name) = lower(?) AND status IN ('active', 'ended')`,
    roomCode,
    memberName
  );
}

async function getActiveHeldUserRooms(roomCode, channel, excludeName = null) {
  await expireStaleHolds(roomCode);
  const rows = await db.all(
    `SELECT member_name FROM member_holds WHERE room_code = ? AND channel = ? AND status = 'active'`,
    roomCode,
    channel
  );
  const ex = excludeName ? String(excludeName).trim().toLowerCase() : null;
  const excluded = [];
  for (const r of rows) {
    const lower = String(r.member_name || '').trim().toLowerCase();
    if (!lower || (ex && lower === ex)) continue;
    excluded.push(`user:${roomCode}:${lower}`);
  }
  return excluded;
}

function isHiddenByHolds(holds, channel, ts, kind, actorOrSender, viewerName) {
  const viewerLower = String(viewerName || '').trim().toLowerCase();
  const actorLower = String(actorOrSender || '').trim().toLowerCase();
  if (actorLower && actorLower === viewerLower) return false;
  const timestamp = Number(ts) || 0;
  for (const h of holds) {
    if (h.channel !== channel) continue;
    if (kind === 'chat' && Number(h.share_chat_after)) continue;
    if (kind === 'media' && Number(h.share_media_after)) continue;
    const start = Number(h.hold_start) || 0;
    const endBound =
      h.status === 'active'
        ? h.hold_until
          ? Number(h.hold_until)
          : null
        : h.ended_at
          ? Number(h.ended_at)
          : h.hold_until
            ? Number(h.hold_until)
            : null;
    if (timestamp >= start && (endBound === null || timestamp <= endBound)) {
      return true;
    }
  }
  return false;
}

async function emitRoomItemsAdded(roomCode, items, uploaderName) {
  const excluded = await getActiveHeldUserRooms(roomCode, 'group', uploaderName);
  if (excluded.length > 0) {
    io.to(roomCode).except(excluded).emit('items:added', items);
  } else {
    io.to(roomCode).emit('items:added', items);
  }
}

async function canManageChannelHolds(roomCode, channel, memberName, memberRole) {
  if (memberRole === 'admin') return true;
  if (channel && channel.startsWith('group:')) {
    const groupId = channel.slice(6);
    const group = await db.get('SELECT created_by FROM chat_groups WHERE id = ? AND room_code = ?', groupId, roomCode);
    if (group && String(group.created_by || '').toLowerCase() === String(memberName || '').toLowerCase()) {
      return true;
    }
  }
  return false;
}

async function getChannelManagerUserRooms(roomCode, channel) {
  const set = new Set();
  const admins = await db.all(
    `SELECT member_name FROM room_members WHERE room_code = ? AND role = 'admin'`,
    roomCode
  );
  for (const a of admins) {
    if (a.member_name) set.add(`user:${roomCode}:${String(a.member_name).trim().toLowerCase()}`);
  }
  const room = await db.get('SELECT created_by FROM rooms WHERE code = ?', roomCode);
  if (room?.created_by) set.add(`user:${roomCode}:${String(room.created_by).trim().toLowerCase()}`);
  if (channel && channel.startsWith('group:')) {
    const groupId = channel.slice(6);
    const group = await db.get('SELECT created_by FROM chat_groups WHERE id = ? AND room_code = ?', groupId, roomCode);
    if (group?.created_by) set.add(`user:${roomCode}:${String(group.created_by).trim().toLowerCase()}`);
  }
  return [...set];
}

function hashPasscode(passcode) {
  if (!passcode || !passcode.trim()) return null;
  return crypto.createHash('sha256').update(passcode.trim()).digest('hex');
}

function generateRoomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let part1 = '';
  let part2 = '';
  for (let i = 0; i < 4; i++) {
    part1 += chars[crypto.randomInt(chars.length)];
    part2 += chars[crypto.randomInt(chars.length)];
  }
  return `${part1}-${part2}`;
}

function classifyMime(mime = '', filename = '') {
  if (mime.startsWith('image/')) return 'image';
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('audio/')) return 'audio';
  const ext = path.extname(filename).toLowerCase();
  if (['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.bmp', '.avif'].includes(ext)) return 'image';
  if (['.mp4', '.webm', '.mov', '.mkv', '.avi', '.m4v'].includes(ext)) return 'video';
  if (['.mp3', '.wav', '.ogg', '.m4a', '.flac', '.aac', '.wma', '.opus'].includes(ext)) return 'audio';
  return 'file';
}

function generateSmartFileTags(kind, filename = '', mime = '') {
  const ext = path.extname(filename).replace('.', '').toLowerCase();
  const lowerName = filename.toLowerCase();
  const tags = [];
  if (kind === 'video') {
    tags.push('video');
    if (ext) tags.push(ext);
  } else if (kind === 'audio') {
    tags.push('audio');
    if (ext) tags.push(ext);
  } else if (ext === 'pdf' || mime === 'application/pdf') {
    tags.push('pdf', 'document');
  } else if (['doc', 'docx', 'odt', 'rtf'].includes(ext) || mime.includes('wordprocessing') || mime.includes('msword')) {
    tags.push('word', ext || 'docx', 'document');
  } else if (['xls', 'xlsx', 'csv', 'ods'].includes(ext) || mime.includes('spreadsheet') || mime.includes('excel')) {
    tags.push('excel', ext || 'xlsx', 'spreadsheet');
  } else if (['ppt', 'pptx', 'odp'].includes(ext) || mime.includes('presentation') || mime.includes('powerpoint')) {
    tags.push('ppt', 'slides', 'presentation');
  } else if (['md', 'mdx'].includes(ext) || mime === 'text/markdown') {
    tags.push('markdown', 'md', 'docs');
  } else if (['zip', 'rar', '7z', 'tar', 'gz'].includes(ext) || mime.includes('zip')) {
    tags.push('archive', ext || 'zip');
  } else if (['json', 'js', 'ts', 'tsx', 'jsx', 'py', 'html', 'css', 'sql', 'xml', 'yml', 'yaml'].includes(ext)) {
    tags.push('code', ext);
  } else if (ext === 'txt' || ext === 'log' || mime.startsWith('text/')) {
    tags.push('text', ext || 'txt');
  } else {
    tags.push(ext || 'file');
  }
  for (const kw of ['report', 'invoice', 'receipt', 'invitation', 'resume', 'notes', 'readme', 'tracker', 'bug', 'music']) {
    if (lowerName.includes(kw) && !tags.includes(kw)) {
      tags.push(kw);
      break;
    }
  }
  return Array.from(new Set(tags)).slice(0, 4);
}

function runFfmpeg(args) {
  return new Promise((resolve, reject) => {
    if (!ffmpegPath) return reject(new Error('ffmpeg binary not available'));
    const proc = spawn(ffmpegPath, args, { windowsHide: true });
    let stderr = '';
    proc.stderr.on('data', (d) => { stderr += d.toString(); });
    proc.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`ffmpeg exited with code ${code}: ${stderr.slice(-400)}`));
    });
    proc.on('error', reject);
  });
}

async function tryGenerateVideoThumbnail(roomCode, videoRelPath) {
  try {
    const inputFull = path.join(uploadsRoot, videoRelPath);
    const thumbFilename = `thumb-${Date.now()}-${crypto.randomUUID().slice(0, 6)}.jpg`;
    const thumbRel = `${roomCode}/${thumbFilename}`;
    const thumbFull = path.join(uploadsRoot, thumbRel);
    await runFfmpeg(['-y', '-ss', '0.5', '-i', inputFull, '-vframes', '1', '-q:v', '5', thumbFull]);
    if (fs.existsSync(thumbFull)) return thumbRel;
  } catch {}
  return null;
}

async function getMemberRole(roomCode, memberName, room) {
  if (!memberName) return 'viewer';
  if (room && room.created_by.toLowerCase() === memberName.trim().toLowerCase()) return 'admin';
  const row = await db.get(
    'SELECT role FROM room_members WHERE room_code = ? AND lower(member_name) = lower(?)',
    roomCode,
    memberName.trim()
  );
  return row?.role || room?.default_role || 'editor';
}

async function verifyRoomAccess(req, res, next) {
  try {
    const code = (req.params.code || '').toUpperCase().trim();
    const room = await db.get('SELECT * FROM rooms WHERE code = ?', code);
    if (!room) return res.status(404).json({ error: 'Room not found' });

    if (room.passcode_hash) {
      const provided = req.headers['x-room-passcode'] || req.body?.passcode || req.query?.passcode || '';
      if (hashPasscode(String(provided)) !== room.passcode_hash) {
        return res.status(403).json({ error: 'Invalid room passcode', requiresPasscode: true });
      }
    }
    const memberName = String(
      req.headers['x-member-name'] || req.body?.memberName || req.body?.updatedBy || req.body?.uploadedBy || ''
    ).trim();
    req.room = room;
    req.memberName = memberName;
    req.memberRole = await getMemberRole(code, memberName, room);
    if (Boolean(room.is_sleeping) && req.memberRole !== 'admin' && req.method !== 'GET') {
      return res.status(423).json({
        error: 'Room is in Sleep Mode. Waiting for Admin to wake the room.',
        isSleeping: true,
      });
    }
    next();
  } catch (err) {
    next(err);
  }
}

function requireRole(minRole) {
  return (req, res, next) => {
    if ((ROLE_RANK[req.memberRole] || 0) < (ROLE_RANK[minRole] || 0)) {
      return res.status(403).json({
        error: `Permission denied. Requires "${minRole}" role (you are "${req.memberRole}").`,
      });
    }
    next();
  };
}

const storage = multer.diskStorage({
  destination(req, _file, cb) {
    const code = (req.params.code || 'misc').toUpperCase().trim();
    const dir = path.join(uploadsRoot, code);
    fs.mkdirSync(dir, { recursive: true });
    cb(null, dir);
  },
  filename(_req, file, cb) {
    const ext = path.extname(file.originalname) || '';
    const safeName = `${Date.now()}-${crypto.randomUUID().slice(0, 8)}${ext}`;
    cb(null, safeName);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 250 * 1024 * 1024 },
});

// Check which rooms still exist AND belong to the user (creator or member)
app.post('/api/rooms/check', async (req, res) => {
  const rawSessions = Array.isArray(req.body?.sessions) ? req.body.sessions : [];
  if (rawSessions.length > 0) {
    const validSessions = [];
    for (const s of rawSessions.slice(0, 30)) {
      const code = String(s?.code || '').toUpperCase().trim();
      const memberName = String(s?.memberName || '').trim();
      if (!code || !memberName) continue;
      const room = await db.get('SELECT code, name, created_by FROM rooms WHERE code = ?', code);
      if (!room) continue;
      const isCreator = room.created_by.toLowerCase() === memberName.toLowerCase();
      const memberRow = isCreator
        ? true
        : await db.get(
            'SELECT 1 FROM room_members WHERE room_code = ? AND lower(member_name) = lower(?)',
            code,
            memberName
          );
      if (memberRow) {
        validSessions.push({ code, memberName, name: room.name });
      }
    }
    return res.json({
      existingCodes: [...new Set(validSessions.map((v) => v.code))],
      validSessions,
    });
  }

  const rawCodes = Array.isArray(req.body?.codes) ? req.body.codes : [];
  const cleanCodes = [...new Set(rawCodes.map((c) => String(c || '').toUpperCase().trim()).filter(Boolean))].slice(0, 30);
  if (cleanCodes.length === 0) return res.json({ existingCodes: [], validSessions: [] });
  const placeholders = cleanCodes.map(() => '?').join(', ');
  const rows = await db.all(`SELECT code FROM rooms WHERE code IN (${placeholders})`, ...cleanCodes);
  res.json({ existingCodes: rows.map((r) => r.code), validSessions: [] });
});

// Room creation
app.post('/api/rooms', async (req, res) => {
  const { name, createdBy, passcode, roomAvatar = null, memberAvatar = null } = req.body || {};
  if (!name?.trim() || !createdBy?.trim()) {
    return res.status(400).json({ error: 'Room name and your display name are required.' });
  }

  let code = generateRoomCode();
  while (await db.get('SELECT 1 FROM rooms WHERE code = ?', code)) {
    code = generateRoomCode();
  }

  const now = Date.now();
  const passcodeHash = hashPasscode(passcode);
  const creator = createdBy.trim();
  const defaultStorageMode = getCloudConfigStatus().configured ? 's3' : 'local';

  await db.run(
    'INSERT INTO rooms (code, name, passcode_hash, created_by, require_approval, default_role, storage_mode, avatar_url, created_at) VALUES (?, ?, ?, ?, 0, ?, ?, ?, ?)',
    code,
    name.trim(),
    passcodeHash,
    creator,
    'editor',
    defaultStorageMode,
    roomAvatar || null,
    now
  );

  await db.run(
    `INSERT INTO room_members (room_code, member_name, role, avatar_url, joined_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT (room_code, member_name) DO UPDATE SET role = excluded.role, avatar_url = COALESCE(excluded.avatar_url, room_members.avatar_url), joined_at = excluded.joined_at`,
    code,
    creator,
    'admin',
    memberAvatar || null,
    now
  );

  await logActivity(code, creator, 'created_room', name.trim());

  res.status(201).json({
    code,
    name: name.trim(),
    hasPasscode: Boolean(passcodeHash),
    createdBy: creator,
    requireApproval: false,
    defaultRole: 'editor',
    storageMode: defaultStorageMode,
    avatarUrl: roomAvatar || null,
    role: 'admin',
    createdAt: now,
  });
});

// Join / verify room
app.post('/api/rooms/:code/join', async (req, res) => {
  const code = (req.params.code || '').toUpperCase().trim();
  const room = await db.get('SELECT * FROM rooms WHERE code = ?', code);
  if (!room) return res.status(404).json({ error: 'Room not found. Check the room code.' });

  const { passcode, memberName, inviteToken, memberAvatar = null } = req.body || {};
  const cleanMember = (memberName || 'Member').trim();
  let assignedRole = null;

  if (inviteToken) {
    const invite = await db.get(
      'SELECT * FROM invites WHERE token = ? AND room_code = ?',
      String(inviteToken).trim(),
      code
    );
    if (!invite) return res.status(403).json({ error: 'Invalid invite token.' });
    if (invite.expires_at && Date.now() > invite.expires_at) {
      return res.status(403).json({ error: 'This invite link has expired.' });
    }
    if (invite.max_uses && invite.uses >= invite.max_uses) {
      return res.status(403).json({ error: 'This invite link has reached its maximum uses.' });
    }
    await db.run('UPDATE invites SET uses = uses + 1 WHERE token = ?', invite.token);
    assignedRole = invite.role;
  } else if (room.passcode_hash) {
    if (!passcode) return res.status(403).json({ error: 'Passcode required', requiresPasscode: true });
    if (hashPasscode(String(passcode)) !== room.passcode_hash) {
      return res.status(403).json({ error: 'Incorrect passcode', requiresPasscode: true });
    }
  }

  const existingMember = await db.get(
    'SELECT * FROM room_members WHERE room_code = ? AND lower(member_name) = lower(?)',
    code,
    cleanMember
  );

  let finalRole = existingMember?.role || assignedRole || room.default_role || 'editor';
  if (room.created_by.toLowerCase() === cleanMember.toLowerCase()) finalRole = 'admin';
  else if (assignedRole) finalRole = assignedRole;

  const joinedAt = existingMember?.joined_at || Date.now();
  await db.run(
    `INSERT INTO room_members (room_code, member_name, role, avatar_url, joined_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT (room_code, member_name) DO UPDATE SET role = excluded.role, avatar_url = COALESCE(excluded.avatar_url, room_members.avatar_url), joined_at = excluded.joined_at`,
    code,
    existingMember?.member_name || cleanMember,
    finalRole,
    memberAvatar || existingMember?.avatar_url || null,
    joinedAt
  );

  if (!existingMember && finalRole !== 'admin') {
    await upsertHistoryAccess(code, 'group', cleanMember, joinedAt, null, false);
  }

  const members = await db.all('SELECT * FROM room_members WHERE room_code = ? ORDER BY joined_at ASC', code);
  io.to(code).emit('members:updated', members);

  res.json({
    code: room.code,
    name: room.name,
    hasPasscode: Boolean(room.passcode_hash),
    createdBy: room.created_by,
    requireApproval: Boolean(room.require_approval),
    defaultRole: room.default_role,
    storageMode: room.storage_mode || 'local',
    isSleeping: Boolean(room.is_sleeping),
    avatarUrl: room.avatar_url || null,
    role: finalRole,
    createdAt: room.created_at,
  });
});

// Get full room state
app.get('/api/rooms/:code', verifyRoomAccess, async (req, res) => {
  const { code, name, passcode_hash, created_by, require_approval, default_role, storage_mode, is_sleeping, avatar_url, created_at } = req.room;
  const folders = await db.all('SELECT * FROM folders WHERE room_code = ? ORDER BY created_at ASC', code);
  const rawItems = await db.all('SELECT * FROM items WHERE room_code = ? ORDER BY updated_at DESC', code);
  const allItems = rawItems.map(parseItemRow);

  const userHolds = req.memberRole !== 'admin' ? await getMemberHoldsForUser(code, req.memberName) : [];

  const visibleItems = allItems.filter((it) => {
    if (req.memberRole !== 'admin' && isHiddenByHolds(userHolds, 'group', it.created_at, 'media', it.uploaded_by, req.memberName)) {
      return false;
    }
    if (it.status === 'approved') return true;
    if (req.memberRole === 'admin') return true;
    return it.uploaded_by.toLowerCase() === req.memberName.toLowerCase();
  });

  const members = await db.all('SELECT * FROM room_members WHERE room_code = ? ORDER BY joined_at ASC', code);
  const rawActivities = await db.all('SELECT * FROM activities WHERE room_code = ? ORDER BY created_at DESC LIMIT 60', code);
  const activities =
    req.memberRole !== 'admin'
      ? rawActivities.filter((a) => !isHiddenByHolds(userHolds, 'group', a.created_at, 'media', a.actor, req.memberName))
      : rawActivities;

    const roomEditRequests =
      req.memberRole === 'admin'
        ? await db.all(
            "SELECT * FROM room_edit_requests WHERE room_code = ? AND status = 'pending' ORDER BY created_at DESC",
            code
          )
        : [];

    res.json({
      room: {
        code,
        name,
        hasPasscode: Boolean(passcode_hash),
        createdBy: created_by,
        requireApproval: Boolean(require_approval),
        defaultRole: default_role,
        storageMode: storage_mode || 'local',
        isSleeping: Boolean(is_sleeping),
        avatarUrl: avatar_url || null,
        createdAt: created_at,
      },
      myRole: req.memberRole,
      members,
      folders,
      items: visibleItems,
      activities,
      roomEditRequests,
      cloudStatus: getCloudConfigStatus(),
    });
  });

// Update room name / photo (Admin applies immediately; Members submit for Admin approval)
app.post('/api/rooms/:code/profile', verifyRoomAccess, async (req, res) => {
  const code = req.room.code;
  const cleanName = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
  const hasAvatar = req.body?.avatarUrl !== undefined;
  const nextAvatar = hasAvatar ? (req.body.avatarUrl ? String(req.body.avatarUrl) : null) : req.room.avatar_url;

  if (!cleanName && !hasAvatar) {
    return res.status(400).json({ error: 'Provide a new room name or photo.' });
  }

  if (req.memberRole === 'admin') {
    const finalName = cleanName || req.room.name;
    await db.run('UPDATE rooms SET name = ?, avatar_url = ? WHERE code = ?', finalName, nextAvatar, code);
    const updated = { name: finalName, avatarUrl: nextAvatar || null };
    io.to(code).emit('room:updated', updated);
    await logActivity(code, req.memberName || 'Admin', 'updated_room_profile', finalName);
    return res.json({ applied: true, pending: false, room: updated });
  }

  const editReq = {
    id: crypto.randomUUID(),
    room_code: code,
    requested_by: req.memberName || 'Member',
    new_name: cleanName && cleanName !== req.room.name ? cleanName : null,
    new_avatar_url: hasAvatar ? nextAvatar : null,
    status: 'pending',
    created_at: Date.now(),
  };

  if (!editReq.new_name && !hasAvatar) {
    return res.status(400).json({ error: 'No changes detected.' });
  }

  await db.run(
    `INSERT INTO room_edit_requests (id, room_code, requested_by, new_name, new_avatar_url, status, created_at)
     VALUES (?, ?, ?, ?, ?, 'pending', ?)`,
    editReq.id,
    editReq.room_code,
    editReq.requested_by,
    editReq.new_name,
    editReq.new_avatar_url,
    editReq.created_at
  );

  const pendingList = await db.all(
    "SELECT * FROM room_edit_requests WHERE room_code = ? AND status = 'pending' ORDER BY created_at DESC",
    code
  );
  io.to(code).emit('room:edit_requests_updated', pendingList);
  await logActivity(code, editReq.requested_by, 'requested_room_update', editReq.new_name || req.room.name);
  res.status(202).json({ applied: false, pending: true, request: editReq });
});

app.post('/api/rooms/:code/edit-requests/:reqId/approve', verifyRoomAccess, requireRole('admin'), async (req, res) => {
  const code = req.room.code;
  const editReq = await db.get(
    "SELECT * FROM room_edit_requests WHERE id = ? AND room_code = ? AND status = 'pending'",
    req.params.reqId,
    code
  );
  if (!editReq) return res.status(404).json({ error: 'Request not found or already handled.' });

  const finalName = editReq.new_name || req.room.name;
  const finalAvatar = editReq.new_avatar_url !== null ? editReq.new_avatar_url : req.room.avatar_url;

  await db.run('UPDATE rooms SET name = ?, avatar_url = ? WHERE code = ?', finalName, finalAvatar, code);
  await db.run("UPDATE room_edit_requests SET status = 'approved' WHERE id = ?", editReq.id);

  const pendingList = await db.all(
    "SELECT * FROM room_edit_requests WHERE room_code = ? AND status = 'pending' ORDER BY created_at DESC",
    code
  );
  io.to(code).emit('room:updated', { name: finalName, avatarUrl: finalAvatar || null });
  io.to(code).emit('room:edit_requests_updated', pendingList);
  await logActivity(code, req.memberName, 'approved_room_update', finalName);
  res.json({ ok: true, room: { name: finalName, avatarUrl: finalAvatar || null }, pendingList });
});

app.post('/api/rooms/:code/edit-requests/:reqId/reject', verifyRoomAccess, requireRole('admin'), async (req, res) => {
  const code = req.room.code;
  await db.run(
    "UPDATE room_edit_requests SET status = 'rejected' WHERE id = ? AND room_code = ?",
    req.params.reqId,
    code
  );
  const pendingList = await db.all(
    "SELECT * FROM room_edit_requests WHERE room_code = ? AND status = 'pending' ORDER BY created_at DESC",
    code
  );
  io.to(code).emit('room:edit_requests_updated', pendingList);
  await logActivity(code, req.memberName, 'rejected_room_update', req.room.name);
  res.json({ ok: true, pendingList });
});

// Delete Room (Admin / Creator only)
app.delete('/api/rooms/:code', verifyRoomAccess, requireRole('admin'), async (req, res) => {
  const code = req.room.code;
  const items = await db.all('SELECT file_path, thumb_path, storage_provider FROM items WHERE room_code = ?', code);
  const versions = await db.all('SELECT file_path FROM item_versions WHERE room_code = ?', code);

  await db.run('DELETE FROM rooms WHERE code = ?', code);

  for (const item of items) {
    await deleteFromStorage(uploadsRoot, item.storage_provider, item.file_path).catch(() => {});
    if (item.thumb_path) fs.unlink(path.join(uploadsRoot, item.thumb_path), () => {});
  }
  for (const v of versions) {
    if (v.file_path) fs.unlink(path.join(uploadsRoot, v.file_path), () => {});
  }

  io.to(code).emit('room:deleted', { code, deletedBy: req.memberName });
  res.json({ deleted: code });
});

// Room settings & Cloud Storage config (Admin only)
app.patch('/api/rooms/:code/settings', verifyRoomAccess, requireRole('admin'), async (req, res) => {
  const { requireApproval, defaultRole, storageMode, isSleeping, cloudConfig } = req.body || {};
  if (cloudConfig && typeof cloudConfig === 'object') {
    updateCloudConfig(cloudConfig);
  }
  const nextApproval = requireApproval !== undefined ? (requireApproval ? 1 : 0) : req.room.require_approval;
  const nextDefaultRole = ['editor', 'viewer'].includes(defaultRole) ? defaultRole : req.room.default_role;
  const nextStorageMode = ['local', 's3'].includes(storageMode) ? storageMode : (req.room.storage_mode || 'local');
  const nextSleeping = isSleeping !== undefined ? (isSleeping ? 1 : 0) : (req.room.is_sleeping || 0);

  await db.run(
    'UPDATE rooms SET require_approval = ?, default_role = ?, storage_mode = ?, is_sleeping = ? WHERE code = ?',
    nextApproval,
    nextDefaultRole,
    nextStorageMode,
    nextSleeping,
    req.room.code
  );

  const updated = {
    requireApproval: Boolean(nextApproval),
    defaultRole: nextDefaultRole,
    storageMode: nextStorageMode,
    isSleeping: Boolean(nextSleeping),
    cloudStatus: getCloudConfigStatus(),
  };
  io.to(req.room.code).emit('room:settings', updated);
  if (isSleeping !== undefined) {
    io.to(req.room.code).emit('room:sleep_changed', { isSleeping: Boolean(nextSleeping) });
    await logActivity(
      req.room.code,
      req.memberName,
      nextSleeping ? 'enabled_sleep_mode' : 'disabled_sleep_mode',
      req.room.name
    );
  }
  res.json(updated);
});

// Update member role (Admin only)
app.patch('/api/rooms/:code/members/:memberName', verifyRoomAccess, requireRole('admin'), async (req, res) => {
  const target = decodeURIComponent(req.params.memberName);
  const { role } = req.body || {};
  if (!['admin', 'editor', 'viewer'].includes(role)) return res.status(400).json({ error: 'Invalid role.' });
  if (target.toLowerCase() === req.room.created_by.toLowerCase()) {
    return res.status(400).json({ error: 'Cannot change room creator role.' });
  }

  await db.run(
    'UPDATE room_members SET role = ? WHERE room_code = ? AND lower(member_name) = lower(?)',
    role,
    req.room.code,
    target
  );

  const members = await db.all('SELECT * FROM room_members WHERE room_code = ? ORDER BY joined_at ASC', req.room.code);
  io.to(req.room.code).emit('members:updated', members);
  await logActivity(req.room.code, req.memberName, 'changed_role', target, `to ${role}`);
  res.json(members);
});

// Invites (Admin only)
app.get('/api/rooms/:code/invites', verifyRoomAccess, requireRole('admin'), async (req, res) => {
  res.json(await db.all('SELECT * FROM invites WHERE room_code = ? ORDER BY created_at DESC', req.room.code));
});

app.post('/api/rooms/:code/invites', verifyRoomAccess, requireRole('admin'), async (req, res) => {
  const { role = 'editor', expiresInHours = 24, maxUses = null } = req.body || {};
  if (!['editor', 'viewer'].includes(role)) return res.status(400).json({ error: 'Invite role must be editor or viewer.' });
  const token = crypto.randomBytes(6).toString('hex').toUpperCase();
  const now = Date.now();
  const invite = {
    token,
    room_code: req.room.code,
    role,
    created_by: req.memberName || req.room.created_by,
    expires_at: expiresInHours ? now + Number(expiresInHours) * 3600 * 1000 : null,
    max_uses: maxUses ? Number(maxUses) : null,
    uses: 0,
    created_at: now,
  };
  await db.run(
    'INSERT INTO invites (token, room_code, role, created_by, expires_at, max_uses, uses, created_at) VALUES (?, ?, ?, ?, ?, ?, 0, ?)',
    invite.token,
    invite.room_code,
    invite.role,
    invite.created_by,
    invite.expires_at,
    invite.max_uses,
    invite.created_at
  );
  res.status(201).json(invite);
});

app.delete('/api/rooms/:code/invites/:token', verifyRoomAccess, requireRole('admin'), async (req, res) => {
  await db.run('DELETE FROM invites WHERE token = ? AND room_code = ?', req.params.token, req.room.code);
  res.json({ deleted: req.params.token });
});

// Folders
app.post('/api/rooms/:code/folders', verifyRoomAccess, requireRole('editor'), async (req, res) => {
  const { name, createdBy } = req.body || {};
  if (!name?.trim()) return res.status(400).json({ error: 'Folder name is required.' });
  const folder = {
    id: crypto.randomUUID(),
    room_code: req.room.code,
    name: name.trim(),
    created_by: (createdBy || req.memberName || 'Member').trim(),
    created_at: Date.now(),
  };
  await db.run(
    'INSERT INTO folders (id, room_code, name, created_by, created_at) VALUES (?, ?, ?, ?, ?)',
    folder.id,
    folder.room_code,
    folder.name,
    folder.created_by,
    folder.created_at
  );
  io.to(req.room.code).emit('folder:created', folder);
  await logActivity(req.room.code, folder.created_by, 'created_folder', folder.name);
  res.status(201).json(folder);
});

app.delete('/api/rooms/:code/folders/:folderId', verifyRoomAccess, requireRole('admin'), async (req, res) => {
  const { folderId } = req.params;
  const existing = await db.get('SELECT * FROM folders WHERE id = ? AND room_code = ?', folderId, req.room.code);
  if (!existing) return res.status(404).json({ error: 'Folder not found' });
  await db.run('UPDATE items SET folder_id = NULL WHERE folder_id = ? AND room_code = ?', folderId, req.room.code);
  await db.run('DELETE FROM folders WHERE id = ?', folderId);
  io.to(req.room.code).emit('folder:deleted', { id: folderId });
  await logActivity(req.room.code, req.memberName, 'deleted_folder', existing.name);
  res.json({ deleted: folderId });
});

// Upload files with EXIF, Smart Auto-Tagging, Duplicate Detection, and Local/S3 Storage
app.post('/api/rooms/:code/items', verifyRoomAccess, requireRole('editor'), upload.array('files', 30), async (req, res) => {
  const files = req.files || [];
  if (!files.length) return res.status(400).json({ error: 'No files uploaded.' });

  const uploadedBy = (req.body.uploadedBy || req.memberName || 'Member').trim();
  const folderId = req.body.folderId || null;
  const now = Date.now();
  const needsApproval = Boolean(req.room.require_approval) && req.memberRole !== 'admin';
  const status = needsApproval ? 'pending' : 'approved';
  const existingItems = await db.all('SELECT id, title, file_hash, phash FROM items WHERE room_code = ?', req.room.code);

  const createdItems = [];

  for (const file of files) {
    const id = crypto.randomUUID();
    const kind = classifyMime(file.mimetype, file.originalname);
    const relPath = `${req.room.code}/${file.filename}`;
    const fullPath = file.path;

    const fileHash = computeFileSha256(fullPath);
    let exif = {};
    let autoTags = [];
    let phash = null;
    let thumbPath = null;

    if (kind === 'image') {
      exif = await extractExifMetadata(fullPath);
      const smart = await analyzeImageSmart(fullPath, file.originalname, exif);
      autoTags = smart.tags;
      phash = smart.phash;
      exif = smart.exif;
    } else if (kind === 'video') {
      thumbPath = await tryGenerateVideoThumbnail(req.room.code, relPath);
      autoTags = generateSmartFileTags(kind, file.originalname, file.mimetype);
    } else {
      autoTags = generateSmartFileTags(kind, file.originalname, file.mimetype);
    }

    let duplicateOf = null;
    for (const ex of existingItems) {
      if (ex.file_hash && ex.file_hash === fileHash) {
        duplicateOf = ex.id;
        break;
      }
      if (phash && ex.phash && hammingDistance(phash, ex.phash) <= 6) {
        duplicateOf = ex.id;
        break;
      }
    }

    let stored;
    try {
      stored = await uploadToCloudIfEnabled(req.room.storage_mode, fullPath, relPath, file.mimetype);
    } catch (cloudErr) {
      fs.unlink(fullPath, () => {});
      if (thumbPath) fs.unlink(path.join(uploadsRoot, thumbPath), () => {});
      const errMsg = cloudErr?.message || 'Cloud storage upload failed';
      const isTooLarge = /too large|entity.*large|413|exceeded|maximum/i.test(errMsg);
      return res.status(isTooLarge ? 413 : 502).json({
        error: isTooLarge
          ? 'File exceeds cloud storage size limit (max 50 MB on Supabase Free tier).'
          : `Cloud upload failed: ${errMsg}`,
      });
    }

    await db.run(
      `INSERT INTO items (
        id, room_code, folder_id, title, original_name, mime_type, kind, size,
        file_path, thumb_path, storage_provider, file_hash, phash, duplicate_of, exif_json,
        status, caption, tags, trim_start, trim_end, reactions,
        uploaded_by, updated_by, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, 0, 0, '{}', ?, ?, ?, ?)`,
      id,
      req.room.code,
      folderId,
      file.originalname,
      file.originalname,
      file.mimetype || 'application/octet-stream',
      kind,
      file.size,
      stored.filePath,
      thumbPath,
      stored.provider,
      fileHash,
      phash,
      duplicateOf,
      JSON.stringify(exif),
      status,
      JSON.stringify(autoTags),
      uploadedBy,
      uploadedBy,
      now,
      now
    );

    existingItems.push({ id, title: file.originalname, file_hash: fileHash, phash });
    const parsed = parseItemRow(await db.get('SELECT * FROM items WHERE id = ?', id));
    createdItems.push(parsed);
    await logActivity(
      req.room.code,
      uploadedBy,
      'uploaded',
      file.originalname,
      duplicateOf ? 'Possible duplicate detected' : `${kind} (${autoTags.join(', ')})`
    );
  }

  await emitRoomItemsAdded(req.room.code, createdItems, uploadedBy);
  res.status(201).json(createdItems);
});

// Clean duplicates (Editor+)
app.post('/api/rooms/:code/duplicates/clean', verifyRoomAccess, requireRole('editor'), async (req, res) => {
  const dupes = await db.all('SELECT * FROM items WHERE room_code = ? AND duplicate_of IS NOT NULL', req.room.code);
  for (const d of dupes) {
    await db.run('DELETE FROM items WHERE id = ?', d.id);
    await deleteFromStorage(uploadsRoot, d.storage_provider, d.file_path);
    if (d.thumb_path) fs.unlink(path.join(uploadsRoot, d.thumb_path), () => {});
    io.to(req.room.code).emit('item:deleted', { id: d.id });
  }
  if (dupes.length > 0) {
    await logActivity(req.room.code, req.memberName, 'cleaned_duplicates', `${dupes.length} duplicate(s)`);
  }
  res.json({ removed: dupes.length });
});

// Moderation approve / reject (Admin only)
app.post('/api/rooms/:code/items/:itemId/approve', verifyRoomAccess, requireRole('admin'), async (req, res) => {
  const { itemId } = req.params;
  const existing = await db.get('SELECT * FROM items WHERE id = ? AND room_code = ?', itemId, req.room.code);
  if (!existing) return res.status(404).json({ error: 'Item not found' });

  await db.run('UPDATE items SET status = ?, updated_at = ? WHERE id = ?', 'approved', Date.now(), itemId);
  const updated = parseItemRow(await db.get('SELECT * FROM items WHERE id = ?', itemId));
  io.to(req.room.code).emit('item:updated', updated);
  await logActivity(req.room.code, req.memberName, 'approved', existing.title);
  res.json(updated);
});

app.post('/api/rooms/:code/items/:itemId/reject', verifyRoomAccess, requireRole('admin'), async (req, res) => {
  const { itemId } = req.params;
  const existing = await db.get('SELECT * FROM items WHERE id = ? AND room_code = ?', itemId, req.room.code);
  if (!existing) return res.status(404).json({ error: 'Item not found' });

  await db.run('DELETE FROM items WHERE id = ?', itemId);
  await deleteFromStorage(uploadsRoot, existing.storage_provider, existing.file_path);
  if (existing.thumb_path) fs.unlink(path.join(uploadsRoot, existing.thumb_path), () => {});
  io.to(req.room.code).emit('item:deleted', { id: itemId });
  await logActivity(req.room.code, req.memberName, 'rejected', existing.title);
  res.json({ deleted: itemId });
});

// Update item metadata (Editor+)
app.patch('/api/rooms/:code/items/:itemId', verifyRoomAccess, requireRole('editor'), async (req, res) => {
  const { itemId } = req.params;
  const existing = await db.get('SELECT * FROM items WHERE id = ? AND room_code = ?', itemId, req.room.code);
  if (!existing) return res.status(404).json({ error: 'Item not found' });

  const { title, caption, tags, folder_id, trim_start, trim_end, updatedBy } = req.body || {};
  const nextTitle = title !== undefined ? String(title).trim() || existing.title : existing.title;
  const nextCaption = caption !== undefined ? String(caption) : existing.caption;
  const nextTags = Array.isArray(tags) ? JSON.stringify(tags) : existing.tags;
  const nextFolder = folder_id !== undefined ? folder_id || null : existing.folder_id;
  const nextTrimStart = typeof trim_start === 'number' ? trim_start : existing.trim_start;
  const nextTrimEnd = typeof trim_end === 'number' ? trim_end : existing.trim_end;
  const nextUpdater = (updatedBy || req.memberName || 'Member').trim();

  await db.run(
    `UPDATE items
     SET title = ?, caption = ?, tags = ?, folder_id = ?, trim_start = ?, trim_end = ?, updated_by = ?, updated_at = ?
     WHERE id = ?`,
    nextTitle,
    nextCaption,
    nextTags,
    nextFolder,
    nextTrimStart,
    nextTrimEnd,
    nextUpdater,
    Date.now(),
    itemId
  );

  const updated = parseItemRow(await db.get('SELECT * FROM items WHERE id = ?', itemId));
  io.to(req.room.code).emit('item:updated', updated);
  await logActivity(req.room.code, nextUpdater, 'updated_details', nextTitle);
  res.json(updated);
});

async function archiveCurrentVersion(existing, editedBy, note) {
  await db.run(
    `INSERT INTO item_versions (id, item_id, room_code, file_path, mime_type, size, edited_by, note, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    crypto.randomUUID(),
    existing.id,
    existing.room_code,
    existing.file_path,
    existing.mime_type,
    existing.size,
    editedBy,
    note,
    existing.updated_at || Date.now()
  );
}

// Replace edited file + keep version history (Editor+)
app.put('/api/rooms/:code/items/:itemId/file', verifyRoomAccess, requireRole('editor'), upload.single('file'), async (req, res) => {
  const { itemId } = req.params;
  const existing = await db.get('SELECT * FROM items WHERE id = ? AND room_code = ?', itemId, req.room.code);
  if (!existing) return res.status(404).json({ error: 'Item not found' });
  if (!req.file) return res.status(400).json({ error: 'Edited file is required.' });

  const updatedBy = (req.body.updatedBy || req.memberName || 'Member').trim();
  await archiveCurrentVersion(existing, existing.updated_by, 'Previous version');

  const relPath = `${req.room.code}/${req.file.filename}`;
  const stored = await uploadToCloudIfEnabled(req.room.storage_mode, req.file.path, relPath, req.file.mimetype);

  await db.run(
    `UPDATE items
     SET file_path = ?, mime_type = ?, size = ?, storage_provider = ?, trim_start = 0, trim_end = 0, updated_by = ?, updated_at = ?
     WHERE id = ?`,
    stored.filePath,
    req.file.mimetype || existing.mime_type,
    req.file.size,
    stored.provider,
    updatedBy,
    Date.now(),
    itemId
  );

  const updated = parseItemRow(await db.get('SELECT * FROM items WHERE id = ?', itemId));
  io.to(req.room.code).emit('item:updated', updated);
  await logActivity(req.room.code, updatedBy, 'edited_media', existing.title);
  res.json(updated);
});

// Save edited file as a new copy (Editor+)
app.post('/api/rooms/:code/items/:itemId/copy', verifyRoomAccess, requireRole('editor'), upload.single('file'), async (req, res) => {
  const { itemId } = req.params;
  const existing = await db.get('SELECT * FROM items WHERE id = ? AND room_code = ?', itemId, req.room.code);
  if (!existing) return res.status(404).json({ error: 'Item not found' });
  if (!req.file) return res.status(400).json({ error: 'File is required.' });

  const id = crypto.randomUUID();
  const now = Date.now();
  const uploadedBy = (req.body.updatedBy || req.memberName || 'Member').trim();
  const newTitle = req.body.title?.trim() || `${existing.title} (edited)`;
  const relPath = `${req.room.code}/${req.file.filename}`;
  const kind = classifyMime(req.file.mimetype, req.file.originalname);
  const stored = await uploadToCloudIfEnabled(req.room.storage_mode, req.file.path, relPath, req.file.mimetype);

  await db.run(
    `INSERT INTO items (
      id, room_code, folder_id, title, original_name, mime_type, kind, size,
      file_path, thumb_path, storage_provider, exif_json, status, caption, tags, trim_start, trim_end, reactions,
      uploaded_by, updated_by, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, 'approved', ?, ?, 0, 0, '{}', ?, ?, ?, ?)`,
    id,
    req.room.code,
    existing.folder_id,
    newTitle,
    req.file.originalname,
    req.file.mimetype || existing.mime_type,
    kind,
    req.file.size,
    stored.filePath,
    stored.provider,
    existing.exif_json,
    existing.caption,
    existing.tags,
    uploadedBy,
    uploadedBy,
    now,
    now
  );

  const created = parseItemRow(await db.get('SELECT * FROM items WHERE id = ?', id));
  await emitRoomItemsAdded(req.room.code, [created], uploadedBy);
  await logActivity(req.room.code, uploadedBy, 'saved_copy', newTitle);
  res.status(201).json(created);
});

// Server-side FFmpeg Video Trim & Compression (Editor+)
app.post('/api/rooms/:code/items/:itemId/trim', verifyRoomAccess, requireRole('editor'), async (req, res) => {
  const { itemId } = req.params;
  const existing = await db.get('SELECT * FROM items WHERE id = ? AND room_code = ?', itemId, req.room.code);
  if (!existing || existing.kind !== 'video') return res.status(404).json({ error: 'Video item not found' });
  if (existing.storage_provider === 's3') {
    return res.status(400).json({ error: 'FFmpeg server trim is only supported for locally stored videos.' });
  }

  const { trimStart = 0, trimEnd = 0, mode = 'copy', compress = true, updatedBy } = req.body || {};
  const startSec = Math.max(0, Number(trimStart) || 0);
  const endSec = Number(trimEnd) || 0;
  if (endSec > 0 && endSec <= startSec) return res.status(400).json({ error: 'End time must be greater than start time.' });

  const inputFull = path.join(uploadsRoot, existing.file_path);
  const outFilename = `${Date.now()}-${crypto.randomUUID().slice(0, 8)}.mp4`;
  const outRel = `${req.room.code}/${outFilename}`;
  const outFull = path.join(uploadsRoot, outRel);

  const args = ['-y', '-ss', String(startSec), '-i', inputFull];
  if (endSec > startSec) args.push('-t', String(endSec - startSec));
  if (compress) args.push('-c:v', 'libx264', '-preset', 'fast', '-crf', '24', '-c:a', 'aac', '-movflags', '+faststart');
  else args.push('-c', 'copy', '-movflags', '+faststart');
  args.push(outFull);

  try {
    await runFfmpeg(args);
    const stat = fs.statSync(outFull);
    const thumbPath = await tryGenerateVideoThumbnail(req.room.code, outRel);
    const actor = (updatedBy || req.memberName || 'Member').trim();
    const now = Date.now();

    if (mode === 'replace') {
      await archiveCurrentVersion(existing, existing.updated_by, 'Before FFmpeg trim');
      await db.run(
        `UPDATE items
         SET file_path = ?, thumb_path = ?, mime_type = 'video/mp4', size = ?, trim_start = 0, trim_end = 0, updated_by = ?, updated_at = ?
         WHERE id = ?`,
        outRel,
        thumbPath,
        stat.size,
        actor,
        now,
        itemId
      );
      const updated = parseItemRow(await db.get('SELECT * FROM items WHERE id = ?', itemId));
      io.to(req.room.code).emit('item:updated', updated);
      await logActivity(req.room.code, actor, 'trimmed_video', existing.title);
      return res.json(updated);
    } else {
      const id = crypto.randomUUID();
      const baseTitle = existing.title.replace(/\.[^.]+$/, '');
      await db.run(
        `INSERT INTO items (
          id, room_code, folder_id, title, original_name, mime_type, kind, size,
          file_path, thumb_path, storage_provider, exif_json, status, caption, tags, trim_start, trim_end, reactions,
          uploaded_by, updated_by, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, 'video/mp4', 'video', ?, ?, ?, 'local', '{}', 'approved', ?, ?, 0, 0, '{}', ?, ?, ?, ?)`,
        id,
        req.room.code,
        existing.folder_id,
        `${baseTitle} (trimmed).mp4`,
        `${baseTitle}-trimmed.mp4`,
        stat.size,
        outRel,
        thumbPath,
        existing.caption,
        existing.tags,
        actor,
        actor,
        now,
        now
      );
      const created = parseItemRow(await db.get('SELECT * FROM items WHERE id = ?', id));
      await emitRoomItemsAdded(req.room.code, [created], actor);
      await logActivity(req.room.code, actor, 'trimmed_video', created.title);
      return res.status(201).json(created);
    }
  } catch (err) {
    fs.unlink(outFull, () => {});
    return res.status(500).json({ error: err instanceof Error ? err.message : 'FFmpeg trim failed' });
  }
});

// Version history
app.get('/api/rooms/:code/items/:itemId/versions', verifyRoomAccess, async (req, res) => {
  const rows = await db.all(
    'SELECT * FROM item_versions WHERE item_id = ? AND room_code = ? ORDER BY created_at DESC',
    req.params.itemId,
    req.room.code
  );
  res.json(
    rows.map((v) => ({ ...v, url: v.file_path.startsWith('http') ? v.file_path : `/uploads/${v.file_path}` }))
  );
});

app.post('/api/rooms/:code/items/:itemId/versions/:versionId/revert', verifyRoomAccess, requireRole('editor'), async (req, res) => {
  const { itemId, versionId } = req.params;
  const existing = await db.get('SELECT * FROM items WHERE id = ? AND room_code = ?', itemId, req.room.code);
  const version = await db.get('SELECT * FROM item_versions WHERE id = ? AND item_id = ?', versionId, itemId);
  if (!existing || !version) return res.status(404).json({ error: 'Version not found' });

  const actor = (req.body?.updatedBy || req.memberName || 'Member').trim();
  await archiveCurrentVersion(existing, existing.updated_by, 'Before revert');

  await db.run(
    'UPDATE items SET file_path = ?, mime_type = ?, size = ?, updated_by = ?, updated_at = ? WHERE id = ?',
    version.file_path,
    version.mime_type,
    version.size,
    actor,
    Date.now(),
    itemId
  );

  const updated = parseItemRow(await db.get('SELECT * FROM items WHERE id = ?', itemId));
  io.to(req.room.code).emit('item:updated', updated);
  await logActivity(req.room.code, actor, 'reverted_version', existing.title);
  res.json(updated);
});

// Bulk ZIP Download
app.get('/api/rooms/:code/download-zip', verifyRoomAccess, async (req, res) => {
  const folderId = req.query.folderId ? String(req.query.folderId) : null;
  const itemIdsParam = req.query.itemIds ? String(req.query.itemIds) : null;
  let rows = await db.all("SELECT * FROM items WHERE room_code = ? AND status = 'approved'", req.room.code);
  if (itemIdsParam) {
    const idSet = new Set(itemIdsParam.split(',').map((s) => s.trim()).filter(Boolean));
    rows = rows.filter((r) => idSet.has(r.id));
  } else if (folderId === 'unfiled') {
    rows = rows.filter((r) => !r.folder_id);
  } else if (folderId && folderId !== 'all') {
    rows = rows.filter((r) => r.folder_id === folderId);
  }
  if (!rows.length) return res.status(404).json({ error: 'No files to download in this selection.' });

  const safeRoomName = req.room.name.replace(/[^a-zA-Z0-9_-]+/g, '_');
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', `attachment; filename="${safeRoomName}-${req.room.code}.zip"`);

  const archive = archiver('zip', { zlib: { level: 6 } });
  archive.on('error', (err) => res.status(500).end(err.message));
  archive.pipe(res);

  const usedNames = new Set();
  for (const row of rows) {
    let entryName = row.title || row.original_name;
    if (usedNames.has(entryName)) {
      const ext = path.extname(entryName);
      const base = entryName.slice(0, entryName.length - ext.length);
      entryName = `${base}-${row.id.slice(0, 4)}${ext}`;
    }
    usedNames.add(entryName);

    if (row.storage_provider === 's3') {
      try {
        const obj = await getFromCloud(row.file_path);
        if (obj.Body) {
          const bytes = await obj.Body.transformToByteArray();
          archive.append(Buffer.from(bytes), { name: entryName });
        }
      } catch {}
      continue;
    }

    const fullPath = path.join(uploadsRoot, row.file_path);
    if (fs.existsSync(fullPath)) {
      archive.file(fullPath, { name: entryName });
    }
  }
  archive.finalize();
});

// Delete item
app.delete('/api/rooms/:code/items/:itemId', verifyRoomAccess, requireRole('editor'), async (req, res) => {
  const { itemId } = req.params;
  const existing = await db.get('SELECT * FROM items WHERE id = ? AND room_code = ?', itemId, req.room.code);
  if (!existing) return res.status(404).json({ error: 'Item not found' });

  if (req.memberRole !== 'admin' && existing.uploaded_by.toLowerCase() !== req.memberName.toLowerCase()) {
    return res.status(403).json({ error: 'Only Admins or the original uploader can delete this item.' });
  }

  const versions = await db.all('SELECT file_path FROM item_versions WHERE item_id = ?', itemId);
  await db.run('DELETE FROM items WHERE id = ?', itemId);
  await deleteFromStorage(uploadsRoot, existing.storage_provider, existing.file_path);
  if (existing.thumb_path) fs.unlink(path.join(uploadsRoot, existing.thumb_path), () => {});
  for (const v of versions) fs.unlink(path.join(uploadsRoot, v.file_path), () => {});

  io.to(req.room.code).emit('item:deleted', { id: itemId });
  await logActivity(req.room.code, req.memberName, 'deleted', existing.title);
  res.json({ deleted: itemId });
});

// Comments & Reactions
app.get('/api/rooms/:code/items/:itemId/comments', verifyRoomAccess, async (req, res) => {
  res.json(
    await db.all(
      'SELECT * FROM comments WHERE item_id = ? AND room_code = ? ORDER BY created_at ASC',
      req.params.itemId,
      req.room.code
    )
  );
});

app.post('/api/rooms/:code/items/:itemId/comments', verifyRoomAccess, async (req, res) => {
  const { author, body } = req.body || {};
  if (!body?.trim()) return res.status(400).json({ error: 'Comment cannot be empty.' });
  const item = await db.get('SELECT title FROM items WHERE id = ?', req.params.itemId);
  const comment = {
    id: crypto.randomUUID(),
    item_id: req.params.itemId,
    room_code: req.room.code,
    author: (author || req.memberName || 'Member').trim(),
    body: body.trim(),
    created_at: Date.now(),
  };
  await db.run(
    'INSERT INTO comments (id, item_id, room_code, author, body, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    comment.id,
    comment.item_id,
    comment.room_code,
    comment.author,
    comment.body,
    comment.created_at
  );
  io.to(req.room.code).emit('comment:added', comment);
  await logActivity(req.room.code, comment.author, 'commented', item?.title || 'item', comment.body.slice(0, 60));
  res.status(201).json(comment);
});

app.post('/api/rooms/:code/items/:itemId/reactions', verifyRoomAccess, async (req, res) => {
  const { itemId } = req.params;
  const { emoji, member } = req.body || {};
  if (!emoji || !member) return res.status(400).json({ error: 'Emoji and member are required.' });
  const existing = await db.get('SELECT * FROM items WHERE id = ? AND room_code = ?', itemId, req.room.code);
  if (!existing) return res.status(404).json({ error: 'Item not found' });

  let reactions = {};
  try { reactions = JSON.parse(existing.reactions || '{}'); } catch {}
  const list = Array.isArray(reactions[emoji]) ? reactions[emoji] : [];
  if (list.includes(member)) {
    reactions[emoji] = list.filter((m) => m !== member);
    if (reactions[emoji].length === 0) delete reactions[emoji];
  } else {
    reactions[emoji] = [...list, member];
  }
  await db.run('UPDATE items SET reactions = ? WHERE id = ?', JSON.stringify(reactions), itemId);
  const updated = parseItemRow(await db.get('SELECT * FROM items WHERE id = ?', itemId));
  io.to(req.room.code).emit('item:updated', updated);
  res.json(updated);
});

// Real-time Chat (Group + Private DMs)
async function upsertHistoryAccess(roomCode, channel, memberName, historyFrom, sharedBy = null, onlyIfEarlier = false) {
  const cleanMember = String(memberName || '').trim().toLowerCase();
  if (!cleanMember) return;
  const existing = await db.get(
    'SELECT * FROM chat_history_access WHERE room_code = ? AND channel = ? AND lower(member_name) = ?',
    roomCode,
    channel,
    cleanMember
  );
  const nextFrom = Math.max(0, Number(historyFrom) || 0);
  if (existing) {
    const currentFrom = Number(existing.history_from) || 0;
    if (onlyIfEarlier && nextFrom >= currentFrom) return;
    await db.run(
      'UPDATE chat_history_access SET history_from = ?, shared_by = ?, shared_at = ? WHERE id = ?',
      nextFrom,
      sharedBy,
      sharedBy ? Date.now() : existing.shared_at,
      existing.id
    );
  } else {
    if (onlyIfEarlier) return; // No restriction row means user already has full history (0)
    await db.run(
      'INSERT INTO chat_history_access (id, room_code, channel, member_name, history_from, shared_by, shared_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      crypto.randomUUID(),
      roomCode,
      channel,
      cleanMember,
      nextFrom,
      sharedBy,
      sharedBy ? Date.now() : null
    );
  }
}

async function emitSystemChatNotice(roomCode, channel, senderName, body) {
  const msg = {
    id: crypto.randomUUID(),
    room_code: roomCode,
    sender: senderName,
    recipient: channel === 'group' ? null : channel,
    msg_type: 'system',
    media_url: null,
    body,
    delivered_to: '[]',
    read_by: '[]',
    read_timestamps: '{}',
    reactions: '{}',
    reply_to_id: null,
    reply_to_sender: null,
    reply_to_body: null,
    pinned: 0,
    starred_by: '[]',
    ref_item: null,
    created_at: Date.now(),
  };
  await db.run(
    `INSERT INTO messages (
      id, room_code, sender, recipient, msg_type, media_url, body,
      delivered_to, read_by, read_timestamps, reactions, reply_to_id, reply_to_sender, reply_to_body, pinned, starred_by, ref_item, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    msg.id,
    msg.room_code,
    msg.sender,
    msg.recipient,
    msg.msg_type,
    msg.media_url,
    msg.body,
    msg.delivered_to,
    msg.read_by,
    msg.read_timestamps,
    msg.reactions,
    msg.reply_to_id,
    msg.reply_to_sender,
    msg.reply_to_body,
    msg.pinned,
    msg.starred_by,
    msg.ref_item,
    msg.created_at
  );
  await emitToMessageTargets(roomCode, msg, 'chat:message', msg);
  return msg;
}

function parseGroupMembers(group) {
  try {
    const arr = typeof group?.members === 'string' ? JSON.parse(group.members) : group?.members;
    return Array.isArray(arr) ? arr.filter((m) => typeof m === 'string' && m.trim()) : [];
  } catch {
    return [];
  }
}

function canAccessChatGroup(group, memberName, memberRole) {
  if (!group) return false;
  if (memberRole === 'admin') return true;
  const me = String(memberName || '').trim().toLowerCase();
  if (!me) return false;
  if (String(group.created_by || '').trim().toLowerCase() === me) return true;
  return parseGroupMembers(group).some((m) => m.trim().toLowerCase() === me);
}

async function getChatGroupTargetNames(roomCode, group) {
  const targets = new Set();
  for (const m of parseGroupMembers(group)) {
    targets.add(m.trim().toLowerCase());
  }
  if (group?.created_by) targets.add(String(group.created_by).trim().toLowerCase());
  const admins = await db.all(
    `SELECT member_name FROM room_members WHERE room_code = ? AND role = 'admin'`,
    roomCode
  );
  for (const a of admins) {
    if (a.member_name) targets.add(String(a.member_name).trim().toLowerCase());
  }
  const room = await db.get('SELECT created_by FROM rooms WHERE code = ?', roomCode);
  if (room?.created_by) targets.add(String(room.created_by).trim().toLowerCase());
  return [...targets];
}

async function emitToMessageTargets(roomCode, msg, eventName, payload) {
  if (msg.recipient && msg.recipient.startsWith('group:')) {
    const groupId = msg.recipient.slice(6);
    const group = await db.get('SELECT * FROM chat_groups WHERE id = ? AND room_code = ?', groupId, roomCode);
    if (!group) return;
    const targets = await getChatGroupTargetNames(roomCode, group);
    const heldRooms = new Set(await getActiveHeldUserRooms(roomCode, msg.recipient, msg.sender));
    let emitter = io;
    let count = 0;
    for (const t of targets) {
      const roomKey = `user:${roomCode}:${t}`;
      if (heldRooms.has(roomKey)) continue;
      emitter = emitter.to(roomKey);
      count++;
    }
    if (count > 0) emitter.emit(eventName, payload);
  } else if (msg.recipient) {
    io.to(`user:${roomCode}:${msg.sender.toLowerCase()}`)
      .to(`user:${roomCode}:${msg.recipient.toLowerCase()}`)
      .emit(eventName, payload);
  } else {
    const excluded = await getActiveHeldUserRooms(roomCode, 'group', msg.sender);
    if (excluded.length > 0) {
      io.to(roomCode).except(excluded).emit(eventName, payload);
    } else {
      io.to(roomCode).emit(eventName, payload);
    }
  }
}

app.get('/api/rooms/:code/chat-groups', verifyRoomAccess, async (req, res) => {
  const rows = await db.all(
    'SELECT * FROM chat_groups WHERE room_code = ? ORDER BY created_at ASC',
    req.room.code
  );
  const visible = rows
    .filter((g) => canAccessChatGroup(g, req.memberName, req.memberRole))
    .map((g) => ({ ...g, members: parseGroupMembers(g) }));
  res.json(visible);
});

app.post('/api/rooms/:code/chat-groups', verifyRoomAccess, async (req, res) => {
  const cleanName = String(req.body?.name || '').trim();
  if (!cleanName) return res.status(400).json({ error: 'Group name is required.' });
  const rawMembers = Array.isArray(req.body?.members) ? req.body.members : [];
  const seen = new Set();
  const memberList = [];
  const addMember = (m) => {
    const trimmed = String(m || '').trim();
    if (!trimmed) return;
    const lower = trimmed.toLowerCase();
    if (seen.has(lower)) return;
    seen.add(lower);
    memberList.push(trimmed);
  };
  addMember(req.memberName);
  for (const m of rawMembers) addMember(m);

  if (memberList.length < 2) {
    return res.status(400).json({ error: 'Select at least one other member for a private group.' });
  }

  const group = {
    id: crypto.randomUUID(),
    room_code: req.room.code,
    name: cleanName.slice(0, 60),
    created_by: req.memberName,
    members: JSON.stringify(memberList),
    created_at: Date.now(),
  };

  await db.run(
    'INSERT INTO chat_groups (id, room_code, name, created_by, members, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    group.id,
    group.room_code,
    group.name,
    group.created_by,
    group.members,
    group.created_at
  );

  const payload = { ...group, members: memberList };
  const targets = await getChatGroupTargetNames(req.room.code, payload);
  let emitter = io;
  for (const t of targets) {
    emitter = emitter.to(`user:${req.room.code}:${t}`);
  }
  if (targets.length > 0) emitter.emit('chat_group:created', payload);

  res.status(201).json(payload);
});

app.delete('/api/rooms/:code/chat-groups/:groupId', verifyRoomAccess, async (req, res) => {
  const group = await db.get(
    'SELECT * FROM chat_groups WHERE id = ? AND room_code = ?',
    req.params.groupId,
    req.room.code
  );
  if (!group) return res.status(404).json({ error: 'Private group not found.' });
  const isCreator = String(group.created_by || '').toLowerCase() === String(req.memberName || '').toLowerCase();
  if (req.memberRole !== 'admin' && !isCreator) {
    return res.status(403).json({ error: 'Only the group creator or Room Admin can delete this group.' });
  }

  const targets = await getChatGroupTargetNames(req.room.code, group);
  await db.run('DELETE FROM messages WHERE room_code = ? AND recipient = ?', req.room.code, `group:${group.id}`);
  await db.run('DELETE FROM chat_groups WHERE id = ? AND room_code = ?', group.id, req.room.code);

  let emitter = io;
  for (const t of targets) {
    emitter = emitter.to(`user:${req.room.code}:${t}`);
  }
  if (targets.length > 0) emitter.emit('chat_group:deleted', { id: group.id });

  res.json({ deleted: group.id });
});

app.post('/api/rooms/:code/chat-groups/:groupId/members', verifyRoomAccess, async (req, res) => {
  const group = await db.get(
    'SELECT * FROM chat_groups WHERE id = ? AND room_code = ?',
    req.params.groupId,
    req.room.code
  );
  if (!group) return res.status(404).json({ error: 'Private group not found.' });
  if (!canAccessChatGroup(group, req.memberName, req.memberRole)) {
    return res.status(403).json({ error: 'You do not have access to this private group.' });
  }

  const incoming = Array.isArray(req.body?.members) ? req.body.members : [];
  const rawHistoryFrom = req.body?.historyFrom;
  const rangeLabel = typeof req.body?.rangeLabel === 'string' ? req.body.rangeLabel.trim() : '';
  const existing = parseGroupMembers(group);
  const seen = new Set(existing.map((m) => m.trim().toLowerCase()));
  const merged = [...existing];
  const newlyAdded = [];
  for (const m of incoming) {
    const trimmed = String(m || '').trim();
    if (!trimmed) continue;
    const lower = trimmed.toLowerCase();
    if (seen.has(lower)) continue;
    seen.add(lower);
    merged.push(trimmed);
    newlyAdded.push(trimmed);
  }

  if (newlyAdded.length === 0) {
    return res.status(400).json({ error: 'Select at least one new member to add.' });
  }

  await db.run(
    'UPDATE chat_groups SET members = ? WHERE id = ? AND room_code = ?',
    JSON.stringify(merged),
    group.id,
    req.room.code
  );

  const channelKey = `group:${group.id}`;
  const now = Date.now();
  const hasSharedHistory = rawHistoryFrom !== null && rawHistoryFrom !== undefined && Number.isFinite(Number(rawHistoryFrom));
  const effectiveFrom = hasSharedHistory ? Math.max(0, Number(rawHistoryFrom)) : now;
  for (const m of newlyAdded) {
    await upsertHistoryAccess(
      req.room.code,
      channelKey,
      m,
      effectiveFrom,
      hasSharedHistory ? req.memberName : null,
      false
    );
  }

  const payload = { ...group, members: merged };
  const targets = await getChatGroupTargetNames(req.room.code, payload);
  let emitter = io;
  for (const t of targets) {
    emitter = emitter.to(`user:${req.room.code}:${t}`);
  }
  if (targets.length > 0) emitter.emit('chat_group:updated', payload);

  if (hasSharedHistory) {
    const label = rangeLabel || (effectiveFrom === 0 ? 'from beginning' : `from ${new Date(effectiveFrom).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}`);
    await emitSystemChatNotice(
      req.room.code,
      channelKey,
      req.memberName,
      `${req.memberName} added ${newlyAdded.join(', ')} and shared group history (${label})`
    );
  }

  res.json(payload);
});

app.delete('/api/rooms/:code/chat-groups/:groupId/members/:memberName', verifyRoomAccess, async (req, res) => {
  const group = await db.get(
    'SELECT * FROM chat_groups WHERE id = ? AND room_code = ?',
    req.params.groupId,
    req.room.code
  );
  if (!group) return res.status(404).json({ error: 'Private group not found.' });
  const isCreator = String(group.created_by || '').toLowerCase() === String(req.memberName || '').toLowerCase();
  if (req.memberRole !== 'admin' && !isCreator) {
    return res.status(403).json({ error: 'Only the group creator or Room Admin can remove members.' });
  }

  const targetName = decodeURIComponent(String(req.params.memberName || '')).trim();
  const targetLower = targetName.toLowerCase();
  if (!targetLower) return res.status(400).json({ error: 'Member name is required.' });
  if (targetLower === String(group.created_by || '').trim().toLowerCase()) {
    return res.status(400).json({ error: 'The group creator cannot be removed.' });
  }

  const existing = parseGroupMembers(group);
  const removedActual = existing.find((m) => m.trim().toLowerCase() === targetLower);
  if (!removedActual) {
    return res.status(404).json({ error: 'Member is not in this private group.' });
  }

  const updatedMembers = existing.filter((m) => m.trim().toLowerCase() !== targetLower);
  await db.run(
    'UPDATE chat_groups SET members = ? WHERE id = ? AND room_code = ?',
    JSON.stringify(updatedMembers),
    group.id,
    req.room.code
  );
  await db.run(
    'DELETE FROM chat_history_access WHERE room_code = ? AND channel = ? AND lower(member_name) = ?',
    req.room.code,
    `group:${group.id}`,
    targetLower
  );

  const payload = { ...group, members: updatedMembers };
  const remainingTargets = await getChatGroupTargetNames(req.room.code, payload);
  let emitter = io;
  for (const t of remainingTargets) {
    emitter = emitter.to(`user:${req.room.code}:${t}`);
  }
  if (remainingTargets.length > 0) emitter.emit('chat_group:updated', payload);

  // If the removed member is not a Room Admin, remove the group from their sidebar in real time
  if (!remainingTargets.includes(targetLower)) {
    io.to(`user:${req.room.code}:${targetLower}`).emit('chat_group:deleted', { id: group.id });
  }

  await emitSystemChatNotice(
    req.room.code,
    `group:${group.id}`,
    req.memberName,
    `${req.memberName} removed ${removedActual} from the group`
  );

  res.json(payload);
});

app.post('/api/rooms/:code/chat-history/share', verifyRoomAccess, async (req, res) => {
  const channel = String(req.body?.channel || 'group').trim();
  const targetMembers = Array.isArray(req.body?.targetMembers)
    ? req.body.targetMembers.map((m) => String(m || '').trim()).filter(Boolean)
    : [];
  const rawFrom = Number(req.body?.historyFrom);
  const historyFrom = Number.isFinite(rawFrom) ? Math.max(0, rawFrom) : 0;
  const rangeLabel = typeof req.body?.rangeLabel === 'string' ? req.body.rangeLabel.trim() : '';

  if (targetMembers.length === 0) {
    return res.status(400).json({ error: 'Select at least one member to share history with.' });
  }

  if (channel.startsWith('group:')) {
    const groupId = channel.slice(6);
    const group = await db.get('SELECT * FROM chat_groups WHERE id = ? AND room_code = ?', groupId, req.room.code);
    if (!group || !canAccessChatGroup(group, req.memberName, req.memberRole)) {
      return res.status(403).json({ error: 'You do not have access to this private group.' });
    }
  } else if (channel !== 'group') {
    return res.status(400).json({ error: 'Group history sharing is only available for Group Chat and Private Groups.' });
  }

  for (const member of targetMembers) {
    await upsertHistoryAccess(req.room.code, channel, member, historyFrom, req.memberName, true);
    io.to(`user:${req.room.code}:${member.toLowerCase()}`).emit('chat:history_shared', {
      channel,
      historyFrom,
      sharedBy: req.memberName,
    });
  }

  const label =
    rangeLabel ||
    (historyFrom === 0
      ? 'from beginning'
      : `from ${new Date(historyFrom).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}`);
  await emitSystemChatNotice(
    req.room.code,
    channel,
    req.memberName,
    `${req.memberName} shared group history with ${targetMembers.join(', ')} (${label})`
  );

  res.json({ ok: true, channel, historyFrom, targetMembers });
});

// Member Hold Endpoints (Common & Private Groups)
app.get('/api/rooms/:code/holds', verifyRoomAccess, async (req, res) => {
  await expireStaleHolds(req.room.code);
  const rows = await db.all(
    'SELECT * FROM member_holds WHERE room_code = ? ORDER BY created_at DESC',
    req.room.code
  );
  const meLower = req.memberName.toLowerCase();
  const visible = [];
  for (const h of rows) {
    const isManager = await canManageChannelHolds(req.room.code, h.channel, req.memberName, req.memberRole);
    if (isManager) {
      visible.push(h);
    } else if (String(h.placed_by || '').toLowerCase() === meLower && h.status === 'pending') {
      visible.push(h);
    } else if (
      String(h.member_name || '').toLowerCase() === meLower &&
      h.status === 'active' &&
      Number(h.notify_member) === 1
    ) {
      visible.push(h);
    }
  }
  res.json(visible);
});

app.post('/api/rooms/:code/holds', verifyRoomAccess, async (req, res) => {
  const channel = String(req.body?.channel || 'group').trim();
  const targetMember = String(req.body?.memberName || '').trim();
  const notifyMember = req.body?.notifyMember ? 1 : 0;
  const durationMsRaw = req.body?.durationMs;
  const holdUntilRaw = req.body?.holdUntil;

  if (!targetMember) return res.status(400).json({ error: 'Select a member to put on hold.' });
  if (targetMember.toLowerCase() === req.memberName.toLowerCase()) {
    return res.status(400).json({ error: 'You cannot put yourself on hold.' });
  }
  if (targetMember.toLowerCase() === String(req.room.created_by || '').toLowerCase()) {
    return res.status(400).json({ error: 'Room Admin cannot be put on hold.' });
  }

  if (channel.startsWith('group:')) {
    const groupId = channel.slice(6);
    const group = await db.get('SELECT * FROM chat_groups WHERE id = ? AND room_code = ?', groupId, req.room.code);
    if (!group || !canAccessChatGroup(group, req.memberName, req.memberRole)) {
      return res.status(403).json({ error: 'You do not have access to this private group.' });
    }
    if (
      req.memberRole !== 'admin' &&
      targetMember.toLowerCase() === String(group.created_by || '').toLowerCase()
    ) {
      return res.status(400).json({ error: 'The group creator cannot be put on hold.' });
    }
  } else if (channel !== 'group') {
    return res.status(400).json({ error: 'Member Hold is only supported in Group Chat and Private Groups.' });
  }

  const existingActive = await db.get(
    `SELECT id FROM member_holds WHERE room_code = ? AND channel = ? AND lower(member_name) = lower(?) AND status = 'active'`,
    req.room.code,
    channel,
    targetMember
  );
  if (existingActive) {
    return res.status(400).json({ error: `${targetMember} is already on hold in this group.` });
  }

  const now = Date.now();
  const durationMs =
    durationMsRaw !== null && durationMsRaw !== undefined && Number.isFinite(Number(durationMsRaw)) && Number(durationMsRaw) > 0
      ? Number(durationMsRaw)
      : null;
  let holdUntil =
    holdUntilRaw !== null && holdUntilRaw !== undefined && Number.isFinite(Number(holdUntilRaw)) && Number(holdUntilRaw) > now
      ? Number(holdUntilRaw)
      : durationMs
        ? now + durationMs
        : null;

  const isManager = await canManageChannelHolds(req.room.code, channel, req.memberName, req.memberRole);
  const hold = {
    id: crypto.randomUUID(),
    room_code: req.room.code,
    channel,
    member_name: targetMember,
    placed_by: req.memberName,
    notify_member: notifyMember,
    hold_start: now,
    hold_until: holdUntil,
    duration_ms: durationMs || (holdUntil ? holdUntil - now : null),
    status: isManager ? 'active' : 'pending',
    share_chat_after: 0,
    share_media_after: 0,
    ended_at: null,
    ended_by: null,
    created_at: now,
  };

  await db.run(
    `INSERT INTO member_holds (
      id, room_code, channel, member_name, placed_by, notify_member,
      hold_start, hold_until, duration_ms, status, share_chat_after, share_media_after,
      ended_at, ended_by, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    hold.id,
    hold.room_code,
    hold.channel,
    hold.member_name,
    hold.placed_by,
    hold.notify_member,
    hold.hold_start,
    hold.hold_until,
    hold.duration_ms,
    hold.status,
    hold.share_chat_after,
    hold.share_media_after,
    hold.ended_at,
    hold.ended_by,
    hold.created_at
  );

  const managerRooms = await getChannelManagerUserRooms(req.room.code, channel);
  if (isManager) {
    let emitter = io;
    for (const r of managerRooms) emitter = emitter.to(r);
    if (notifyMember) {
      emitter = emitter.to(`user:${req.room.code}:${targetMember.toLowerCase()}`);
    }
    emitter.emit('hold:updated', hold);
  } else {
    let emitter = io.to(`user:${req.room.code}:${req.memberName.toLowerCase()}`);
    for (const r of managerRooms) emitter = emitter.to(r);
    emitter.emit('hold:updated', hold);
    for (const r of managerRooms) {
      io.to(r).emit('hold:request', hold);
    }
  }

  res.status(201).json(hold);
});

app.post('/api/rooms/:code/holds/:holdId/approve', verifyRoomAccess, async (req, res) => {
  const hold = await db.get(
    'SELECT * FROM member_holds WHERE id = ? AND room_code = ?',
    req.params.holdId,
    req.room.code
  );
  if (!hold) return res.status(404).json({ error: 'Hold request not found.' });
  const isManager = await canManageChannelHolds(req.room.code, hold.channel, req.memberName, req.memberRole);
  if (!isManager) {
    return res.status(403).json({ error: 'Only Room Admin or Group Creator can approve hold requests.' });
  }
  if (hold.status !== 'pending') {
    return res.status(400).json({ error: 'Hold request is no longer pending.' });
  }

  const now = Date.now();
  const nextUntil = hold.duration_ms ? now + Number(hold.duration_ms) : hold.hold_until;
  await db.run(
    `UPDATE member_holds SET status = 'active', hold_start = ?, hold_until = ? WHERE id = ?`,
    now,
    nextUntil,
    hold.id
  );
  const updated = await db.get('SELECT * FROM member_holds WHERE id = ?', hold.id);

  const managerRooms = await getChannelManagerUserRooms(req.room.code, hold.channel);
  let emitter = io.to(`user:${req.room.code}:${String(hold.placed_by).toLowerCase()}`);
  for (const r of managerRooms) emitter = emitter.to(r);
  if (Number(hold.notify_member) === 1) {
    emitter = emitter.to(`user:${req.room.code}:${String(hold.member_name).toLowerCase()}`);
  }
  emitter.emit('hold:updated', updated);

  res.json(updated);
});

app.post('/api/rooms/:code/holds/:holdId/reject', verifyRoomAccess, async (req, res) => {
  const hold = await db.get(
    'SELECT * FROM member_holds WHERE id = ? AND room_code = ?',
    req.params.holdId,
    req.room.code
  );
  if (!hold) return res.status(404).json({ error: 'Hold request not found.' });
  const isManager = await canManageChannelHolds(req.room.code, hold.channel, req.memberName, req.memberRole);
  if (!isManager) {
    return res.status(403).json({ error: 'Only Room Admin or Group Creator can reject hold requests.' });
  }
  const now = Date.now();
  await db.run(
    `UPDATE member_holds SET status = 'rejected', ended_at = ?, ended_by = ? WHERE id = ?`,
    now,
    req.memberName,
    hold.id
  );
  const updated = await db.get('SELECT * FROM member_holds WHERE id = ?', hold.id);

  const managerRooms = await getChannelManagerUserRooms(req.room.code, hold.channel);
  let emitter = io.to(`user:${req.room.code}:${String(hold.placed_by).toLowerCase()}`);
  for (const r of managerRooms) emitter = emitter.to(r);
  emitter.emit('hold:updated', updated);

  res.json(updated);
});

app.post('/api/rooms/:code/holds/:holdId/unhold', verifyRoomAccess, async (req, res) => {
  const hold = await db.get(
    'SELECT * FROM member_holds WHERE id = ? AND room_code = ?',
    req.params.holdId,
    req.room.code
  );
  if (!hold) return res.status(404).json({ error: 'Hold record not found.' });
  const isManager = await canManageChannelHolds(req.room.code, hold.channel, req.memberName, req.memberRole);
  if (!isManager) {
    return res.status(403).json({ error: 'Only Room Admin or Group Creator can unhold members.' });
  }

  const shareChat = req.body?.shareChat ? 1 : 0;
  const shareMedia = req.body?.shareMedia ? 1 : 0;
  const now = Date.now();

  await db.run(
    `UPDATE member_holds
     SET status = 'ended', ended_at = ?, ended_by = ?, share_chat_after = ?, share_media_after = ?
     WHERE id = ?`,
    now,
    req.memberName,
    shareChat,
    shareMedia,
    hold.id
  );
  const updated = await db.get('SELECT * FROM member_holds WHERE id = ?', hold.id);

  const managerRooms = await getChannelManagerUserRooms(req.room.code, hold.channel);
  let emitter = io;
  for (const r of managerRooms) emitter = emitter.to(r);
  if (Number(hold.notify_member) === 1) {
    emitter = emitter.to(`user:${req.room.code}:${String(hold.member_name).toLowerCase()}`);
  }
  emitter.emit('hold:updated', updated);

  if (shareChat || shareMedia) {
    io.to(`user:${req.room.code}:${String(hold.member_name).toLowerCase()}`).emit('hold:history_unlocked', {
      channel: hold.channel,
      shareChat: Boolean(shareChat),
      shareMedia: Boolean(shareMedia),
      by: req.memberName,
    });
  }

  res.json(updated);
});

app.post('/api/rooms/:code/holds/:holdId/share', verifyRoomAccess, async (req, res) => {
  const hold = await db.get(
    'SELECT * FROM member_holds WHERE id = ? AND room_code = ?',
    req.params.holdId,
    req.room.code
  );
  if (!hold) return res.status(404).json({ error: 'Hold record not found.' });
  const isManager = await canManageChannelHolds(req.room.code, hold.channel, req.memberName, req.memberRole);
  if (!isManager) {
    return res.status(403).json({ error: 'Only Room Admin or Group Creator can share hold history.' });
  }

  const shareChat = req.body?.shareChat ? 1 : Number(hold.share_chat_after) || 0;
  const shareMedia = req.body?.shareMedia ? 1 : Number(hold.share_media_after) || 0;

  await db.run(
    `UPDATE member_holds SET share_chat_after = ?, share_media_after = ? WHERE id = ?`,
    shareChat,
    shareMedia,
    hold.id
  );
  const updated = await db.get('SELECT * FROM member_holds WHERE id = ?', hold.id);

  const managerRooms = await getChannelManagerUserRooms(req.room.code, hold.channel);
  let emitter = io;
  for (const r of managerRooms) emitter = emitter.to(r);
  emitter.emit('hold:updated', updated);

  io.to(`user:${req.room.code}:${String(hold.member_name).toLowerCase()}`).emit('hold:history_unlocked', {
    channel: hold.channel,
    shareChat: Boolean(req.body?.shareChat),
    shareMedia: Boolean(req.body?.shareMedia),
    by: req.memberName,
  });

  res.json(updated);
});

app.get('/api/rooms/:code/messages', verifyRoomAccess, async (req, res) => {
  const me = req.memberName.toLowerCase();
  const groups = await db.all('SELECT * FROM chat_groups WHERE room_code = ?', req.room.code);
  const allowedGroupRecipients = new Set(
    groups
      .filter((g) => canAccessChatGroup(g, req.memberName, req.memberRole))
      .map((g) => `group:${g.id}`)
  );

  const historyMap = new Map();
  let userHolds = [];
  if (req.memberRole !== 'admin') {
    const accessRows = await db.all(
      'SELECT channel, history_from FROM chat_history_access WHERE room_code = ? AND lower(member_name) = ?',
      req.room.code,
      me
    );
    for (const row of accessRows) {
      historyMap.set(row.channel, Number(row.history_from) || 0);
    }
    userHolds = await getMemberHoldsForUser(req.room.code, req.memberName);
  }

  const rows = await db.all(
    `SELECT * FROM messages
     WHERE room_code = ?
       AND (recipient IS NULL OR recipient LIKE 'group:%' OR lower(sender) = ? OR lower(recipient) = ?)
     ORDER BY created_at ASC
     LIMIT 300`,
    req.room.code,
    me,
    me
  );
  const filtered = rows.filter((r) => {
    if (r.recipient && r.recipient.startsWith('group:')) {
      if (!allowedGroupRecipients.has(r.recipient)) return false;
      if (req.memberRole !== 'admin') {
        const minTs = historyMap.get(r.recipient) ?? 0;
        if (Number(r.created_at) < minTs) return false;
        if (isHiddenByHolds(userHolds, r.recipient, r.created_at, 'chat', r.sender, req.memberName)) return false;
      }
      return true;
    }
    if (!r.recipient && req.memberRole !== 'admin') {
      const minTs = historyMap.get('group') ?? 0;
      if (Number(r.created_at) < minTs) return false;
      if (isHiddenByHolds(userHolds, 'group', r.created_at, 'chat', r.sender, req.memberName)) return false;
    }
    return true;
  });
  res.json(filtered);
});

app.post('/api/rooms/:code/messages', verifyRoomAccess, async (req, res) => {
  const {
    body,
    recipient,
    sender,
    msgType = 'text',
    mediaUrl = null,
    replyToId = null,
    replyToSender = null,
    replyToBody = null,
    refItem = null,
  } = req.body || {};
  const validType = ['text', 'gif', 'sticker', 'image', 'video', 'file', 'audio', 'call'].includes(msgType) ? msgType : 'text';
  if (validType === 'text' && !body?.trim()) {
    return res.status(400).json({ error: 'Message cannot be empty.' });
  }
  if (validType !== 'text' && !mediaUrl && !body?.trim()) {
    return res.status(400).json({ error: 'Media or sticker content is required.' });
  }

  const cleanSender = (sender || req.memberName || 'Member').trim();
  const cleanRecipient = recipient?.trim() ? recipient.trim() : null;

  let groupTargetSet = null;
  if (cleanRecipient && cleanRecipient.startsWith('group:')) {
    const groupId = cleanRecipient.slice(6);
    const group = await db.get('SELECT * FROM chat_groups WHERE id = ? AND room_code = ?', groupId, req.room.code);
    if (!group || !canAccessChatGroup(group, cleanSender, req.memberRole)) {
      return res.status(403).json({ error: 'You do not have access to this private group.' });
    }
    groupTargetSet = new Set(await getChatGroupTargetNames(req.room.code, group));
  }

  // Determine which recipients are currently online for immediate double-tick delivery
  const deliveredList = [];
  const onlineMap = roomMembers.get(req.room.code);
  if (onlineMap) {
    const seen = new Set();
    for (const m of onlineMap.values()) {
      const lower = m.name.toLowerCase();
      if (lower === cleanSender.toLowerCase() || seen.has(lower)) continue;
      if (groupTargetSet) {
        if (groupTargetSet.has(lower)) {
          seen.add(lower);
          deliveredList.push(m.name);
        }
      } else if (!cleanRecipient || lower === cleanRecipient.toLowerCase()) {
        seen.add(lower);
        deliveredList.push(m.name);
      }
    }
  }

  const msg = {
    id: crypto.randomUUID(),
    room_code: req.room.code,
    sender: cleanSender,
    recipient: cleanRecipient,
    msg_type: validType,
    media_url: mediaUrl ? String(mediaUrl) : null,
    body: body ? String(body).trim() : '',
    delivered_to: JSON.stringify(deliveredList),
    read_by: '[]',
    read_timestamps: '{}',
    reactions: '{}',
    reply_to_id: replyToId || null,
    reply_to_sender: replyToSender || null,
    reply_to_body: replyToBody ? String(replyToBody).slice(0, 120) : null,
    pinned: 0,
    starred_by: '[]',
    ref_item: refItem ? JSON.stringify(refItem) : null,
    created_at: Date.now(),
  };

  await db.run(
    `INSERT INTO messages (
      id, room_code, sender, recipient, msg_type, media_url, body,
      delivered_to, read_by, read_timestamps, reactions, reply_to_id, reply_to_sender, reply_to_body, pinned, starred_by, ref_item, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    msg.id,
    msg.room_code,
    msg.sender,
    msg.recipient,
    msg.msg_type,
    msg.media_url,
    msg.body,
    msg.delivered_to,
    msg.read_by,
    msg.read_timestamps,
    msg.reactions,
    msg.reply_to_id,
    msg.reply_to_sender,
    msg.reply_to_body,
    msg.pinned,
    msg.starred_by,
    msg.ref_item,
    msg.created_at
  );

  await emitToMessageTargets(req.room.code, msg, 'chat:message', msg);
  res.status(201).json(msg);
});

async function emitChatUpdate(roomCode, msg) {
  await emitToMessageTargets(roomCode, msg, 'chat:message_updated', msg);
}

app.post('/api/rooms/:code/messages/:msgId/react', verifyRoomAccess, async (req, res) => {
  const { emoji, member } = req.body || {};
  const msg = await db.get('SELECT * FROM messages WHERE id = ? AND room_code = ?', req.params.msgId, req.room.code);
  if (!msg) return res.status(404).json({ error: 'Message not found' });
  const actor = (member || req.memberName || 'Member').trim();
  let reactions = {};
  try { reactions = JSON.parse(msg.reactions || '{}'); } catch {}
  const list = Array.isArray(reactions[emoji]) ? reactions[emoji] : [];
  if (list.includes(actor)) {
    reactions[emoji] = list.filter((m) => m !== actor);
    if (reactions[emoji].length === 0) delete reactions[emoji];
  } else {
    reactions[emoji] = [...list, actor];
  }
  const json = JSON.stringify(reactions);
  await db.run('UPDATE messages SET reactions = ? WHERE id = ?', json, msg.id);
  const updated = { ...msg, reactions: json };
  emitChatUpdate(req.room.code, updated);
  res.json(updated);
});

app.post('/api/rooms/:code/messages/:msgId/pin', verifyRoomAccess, async (req, res) => {
  const msg = await db.get('SELECT * FROM messages WHERE id = ? AND room_code = ?', req.params.msgId, req.room.code);
  if (!msg) return res.status(404).json({ error: 'Message not found' });
  const nextPinned = msg.pinned ? 0 : 1;
  await db.run('UPDATE messages SET pinned = ? WHERE id = ?', nextPinned, msg.id);
  const updated = { ...msg, pinned: nextPinned };
  emitChatUpdate(req.room.code, updated);
  res.json(updated);
});

app.post('/api/rooms/:code/messages/:msgId/star', verifyRoomAccess, async (req, res) => {
  const msg = await db.get('SELECT * FROM messages WHERE id = ? AND room_code = ?', req.params.msgId, req.room.code);
  if (!msg) return res.status(404).json({ error: 'Message not found' });
  const actor = (req.body?.member || req.memberName || 'Member').trim();
  const list = parseListField(msg.starred_by);
  const next = list.includes(actor) ? list.filter((m) => m !== actor) : [...list, actor];
  const json = JSON.stringify(next);
  await db.run('UPDATE messages SET starred_by = ? WHERE id = ?', json, msg.id);
  const updated = { ...msg, starred_by: json };
  emitChatUpdate(req.room.code, updated);
  res.json(updated);
});

app.delete('/api/rooms/:code/messages/:msgId', verifyRoomAccess, async (req, res) => {
  const msg = await db.get('SELECT * FROM messages WHERE id = ? AND room_code = ?', req.params.msgId, req.room.code);
  if (!msg) return res.status(404).json({ error: 'Message not found' });
  if (req.memberRole !== 'admin' && msg.sender.toLowerCase() !== req.memberName.toLowerCase()) {
    return res.status(403).json({ error: 'Only the sender or an Admin can delete this message.' });
  }
  await db.run('DELETE FROM messages WHERE id = ?', msg.id);
  await emitToMessageTargets(req.room.code, msg, 'chat:message_deleted', { id: msg.id });
  res.json({ deleted: msg.id });
});

app.post('/api/rooms/:code/messages/attachment', verifyRoomAccess, upload.single('file'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Attachment file is required.' });
  const cleanSender = (req.body.sender || req.memberName || 'Member').trim();
  const cleanRecipient = req.body.recipient?.trim() ? req.body.recipient.trim() : null;

  let groupTargetSet = null;
  if (cleanRecipient && cleanRecipient.startsWith('group:')) {
    const groupId = cleanRecipient.slice(6);
    const group = await db.get('SELECT * FROM chat_groups WHERE id = ? AND room_code = ?', groupId, req.room.code);
    if (!group || !canAccessChatGroup(group, cleanSender, req.memberRole)) {
      return res.status(403).json({ error: 'You do not have access to this private group.' });
    }
    groupTargetSet = new Set(await getChatGroupTargetNames(req.room.code, group));
  }

  const refItem = req.body.refItem || null;
  const isAudio = req.body.msgType === 'audio' || (req.file.mimetype || '').startsWith('audio/');
  const kind = isAudio ? 'audio' : classifyMime(req.file.mimetype, req.file.originalname);
  const relPath = `${req.room.code}/${req.file.filename}`;
  const stored = await uploadToCloudIfEnabled(req.room.storage_mode, req.file.path, relPath, req.file.mimetype);
  const mediaUrl =
    stored.provider === 's3'
      ? `/api/s3-chat-file/${req.room.code}/${req.file.filename}`
      : `/uploads/${relPath}`;

  const deliveredList = [];
  const onlineMap = roomMembers.get(req.room.code);
  if (onlineMap) {
    const seen = new Set();
    for (const m of onlineMap.values()) {
      const lower = m.name.toLowerCase();
      if (lower === cleanSender.toLowerCase() || seen.has(lower)) continue;
      if (groupTargetSet) {
        if (groupTargetSet.has(lower)) {
          seen.add(lower);
          deliveredList.push(m.name);
        }
      } else if (!cleanRecipient || lower === cleanRecipient.toLowerCase()) {
        seen.add(lower);
        deliveredList.push(m.name);
      }
    }
  }

  const msg = {
    id: crypto.randomUUID(),
    room_code: req.room.code,
    sender: cleanSender,
    recipient: cleanRecipient,
    msg_type: kind,
    media_url: mediaUrl,
    body: req.body.caption?.trim() || req.file.originalname,
    delivered_to: JSON.stringify(deliveredList),
    read_by: '[]',
    read_timestamps: '{}',
    reactions: '{}',
    reply_to_id: null,
    reply_to_sender: null,
    reply_to_body: null,
    pinned: 0,
    starred_by: '[]',
    ref_item: refItem ? JSON.stringify(refItem) : null,
    created_at: Date.now(),
  };

  await db.run(
    `INSERT INTO messages (
      id, room_code, sender, recipient, msg_type, media_url, body,
      delivered_to, read_by, read_timestamps, reactions, reply_to_id, reply_to_sender, reply_to_body, pinned, starred_by, ref_item, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    msg.id,
    msg.room_code,
    msg.sender,
    msg.recipient,
    msg.msg_type,
    msg.media_url,
    msg.body,
    msg.delivered_to,
    msg.read_by,
    msg.read_timestamps,
    msg.reactions,
    msg.reply_to_id,
    msg.reply_to_sender,
    msg.reply_to_body,
    msg.pinned,
    msg.starred_by,
    msg.ref_item,
    msg.created_at
  );

  await emitToMessageTargets(req.room.code, msg, 'chat:message', msg);
  res.status(201).json(msg);
});

const CURATED_GIFS = [
  { id: 'hi', title: 'Hello Hi Wave', url: 'https://media.giphy.com/media/Cmr1OMJ2FN0B2/giphy.gif' },
  { id: 'party', title: 'Party Celebration Confetti', url: 'https://media.giphy.com/media/26tOZ42Mg6pbTUPHW/giphy.gif' },
  { id: 'clap', title: 'Clapping Applause Bravo', url: 'https://media.giphy.com/media/l3q2XhfQ8oCkm1Ts4/giphy.gif' },
  { id: 'fire', title: 'Fire Lit Awesome', url: 'https://media.giphy.com/media/3o7abKhOpu0NwenH3O/giphy.gif' },
  { id: 'laugh', title: 'Laughing LOL Haha', url: 'https://media.giphy.com/media/10JhviFuU2gWD6/giphy.gif' },
  { id: 'rofl', title: 'Funny Laughing Tears', url: 'https://media.giphy.com/media/ZqlvCTNHpqrio/giphy.gif' },
  { id: 'love', title: 'Heart Love Kiss', url: 'https://media.giphy.com/media/l4pTdcifPZLpDjL1e/giphy.gif' },
  { id: 'hug', title: 'Warm Hug Love', url: 'https://media.giphy.com/media/3M4NpbLCTxBqU/giphy.gif' },
  { id: 'thumbs', title: 'Thumbs Up Yes Nice', url: 'https://media.giphy.com/media/111ebonMs90YLu/giphy.gif' },
  { id: 'yes', title: 'Yes Agreed Nod', url: 'https://media.giphy.com/media/3ohzdIuqJoo8QdKlnW/giphy.gif' },
  { id: 'no', title: 'No Nope Shake', url: 'https://media.giphy.com/media/vyTnNTrs3wqQ0UIvwE/giphy.gif' },
  { id: 'wow', title: 'Mind Blown Wow Shocked', url: 'https://media.giphy.com/media/xT0xeJpnrWC4XWblEk/giphy.gif' },
  { id: 'omg', title: 'OMG Surprised Wow', url: 'https://media.giphy.com/media/5VKbvrjxpVJCM/giphy.gif' },
  { id: 'dance', title: 'Happy Dance Excited', url: 'https://media.giphy.com/media/blSTtZehjAZ8I/giphy.gif' },
  { id: 'cat', title: 'Cute Cat Typing Work', url: 'https://media.giphy.com/media/JIX9t2j0ZTN9S/giphy.gif' },
  { id: 'travel', title: 'Road Trip Vacation Car', url: 'https://media.giphy.com/media/3o6Zt481isNVuQI1l6/giphy.gif' },
  { id: 'cool', title: 'Deal With It Cool Sunglasses', url: 'https://media.giphy.com/media/62PP2yEIAZF6g/giphy.gif' },
  { id: 'bye', title: 'Wave Goodbye See Ya', url: 'https://media.giphy.com/media/l0MYAs5E2oIDCq9So/giphy.gif' },
  { id: 'thanks', title: 'Thank You Grateful', url: 'https://media.giphy.com/media/3oEdva9BUHPIs2SkGk/giphy.gif' },
  { id: 'sad', title: 'Sad Crying Please', url: 'https://media.giphy.com/media/OPU6wzx8JrHna/giphy.gif' },
  { id: 'popcorn', title: 'Watching Popcorn Drama', url: 'https://media.giphy.com/media/NipFetnQOuKhW/giphy.gif' },
  { id: 'cheers', title: 'Cheers Toast Celebrate', url: 'https://media.giphy.com/media/g9582DNuQppxC/giphy.gif' },
  { id: 'think', title: 'Thinking Hmm', url: 'https://media.giphy.com/media/a5viI92PAF89q/giphy.gif' },
  { id: 'gm', title: 'Good Morning Coffee', url: 'https://media.giphy.com/media/3o6vXWzHtGfMR3XoXu/giphy.gif' },
];

app.get('/api/gifs', async (req, res) => {
  const q = String(req.query.q || '').trim();
  if (process.env.TENOR_API_KEY) {
    try {
      const endpoint = q
        ? `https://tenor.googleapis.com/v2/search?key=${process.env.TENOR_API_KEY}&q=${encodeURIComponent(q)}&limit=20&media_filter=tinygif`
        : `https://tenor.googleapis.com/v2/featured?key=${process.env.TENOR_API_KEY}&limit=20&media_filter=tinygif`;
      const r = await fetch(endpoint);
      if (r.ok) {
        const json = await r.json();
        const mapped = (json.results || []).map((g) => ({
          id: g.id,
          title: g.content_description || 'GIF',
          url: g.media_formats?.tinygif?.url || g.media_formats?.gif?.url,
        })).filter((g) => Boolean(g.url));
        if (mapped.length > 0) return res.json(mapped);
      }
    } catch {}
  }

  if (process.env.GIPHY_API_KEY) {
    try {
      const endpoint = q
        ? `https://api.giphy.com/v1/gifs/search?api_key=${process.env.GIPHY_API_KEY}&q=${encodeURIComponent(q)}&limit=20&rating=pg`
        : `https://api.giphy.com/v1/gifs/trending?api_key=${process.env.GIPHY_API_KEY}&limit=20&rating=pg`;
      const r = await fetch(endpoint);
      if (r.ok) {
        const json = await r.json();
        const mapped = (json.data || []).map((g) => ({
          id: g.id,
          title: g.title || 'GIF',
          url: g.images?.fixed_height?.url || g.images?.original?.url,
        })).filter((g) => Boolean(g.url));
        if (mapped.length > 0) return res.json(mapped);
      }
    } catch {}
  }

  if (!q) return res.json(CURATED_GIFS);
  const lower = q.toLowerCase();
  const filtered = CURATED_GIFS.filter((g) => g.title.toLowerCase().includes(lower) || g.id.includes(lower));
  res.json(filtered.length > 0 ? filtered : CURATED_GIFS);
});

// Socket.IO presence + collaborative co-editing
const roomMembers = new Map();
const pendingLeaveTimers = new Map();

function isMemberOnline(roomCode, memberName) {
  const map = roomMembers.get(roomCode);
  if (!map) return false;
  const target = memberName.toLowerCase();
  for (const m of map.values()) {
    if (m.name.toLowerCase() === target) return true;
  }
  return false;
}

function broadcastPresence(roomCode) {
  const membersMap = roomMembers.get(roomCode);
  io.to(roomCode).emit('room:presence', membersMap ? Array.from(membersMap.values()) : []);
}

function parseListField(val) {
  if (Array.isArray(val)) return val;
  try { return JSON.parse(val || '[]'); } catch { return []; }
}

function parseObjectField(val) {
  if (val && typeof val === 'object' && !Array.isArray(val)) return val;
  try { return JSON.parse(val || '{}'); } catch { return {}; }
}

async function markMessagesDelivered(roomCode, memberName) {
  try {
    const rows = await db.all(
      `SELECT id, sender, recipient, delivered_to, read_by, read_timestamps FROM messages
       WHERE room_code = ? AND lower(sender) != lower(?)
         AND (recipient IS NULL OR lower(recipient) = lower(?))`,
      roomCode,
      memberName,
      memberName
    );
    const updated = [];
    for (const row of rows) {
      const deliv = parseListField(row.delivered_to);
      if (!deliv.some((n) => n.toLowerCase() === memberName.toLowerCase())) {
        const nextDeliv = [...deliv, memberName];
        await db.run('UPDATE messages SET delivered_to = ? WHERE id = ?', JSON.stringify(nextDeliv), row.id);
        updated.push({
          id: row.id,
          delivered_to: nextDeliv,
          read_by: parseListField(row.read_by),
          read_timestamps: parseObjectField(row.read_timestamps),
        });
      }
    }
    if (updated.length > 0) {
      io.to(roomCode).emit('chat:receipts_updated', updated);
    }
  } catch {}
}

io.on('connection', (socket) => {
  socket.on('room:join', ({ roomCode, memberName }) => {
    const code = (roomCode || '').toUpperCase().trim();
    if (!code) return;
    const cleanName = (memberName || 'Member').trim();
    const key = `${code}:${cleanName.toLowerCase()}`;

    const pendingTimer = pendingLeaveTimers.get(key);
    if (pendingTimer) {
      clearTimeout(pendingTimer);
      pendingLeaveTimers.delete(key);
    }

    const wasOnline = isMemberOnline(code, cleanName);

    socket.join(code);
    socket.data.roomCode = code;
    socket.data.memberName = cleanName;
    socket.join(`user:${code}:${cleanName.toLowerCase()}`);
    if (!roomMembers.has(code)) roomMembers.set(code, new Map());
    roomMembers.get(code).set(socket.id, { id: socket.id, name: cleanName, joinedAt: Date.now() });
    broadcastPresence(code);
    markMessagesDelivered(code, cleanName);

    if (!wasOnline && !pendingTimer) {
      socket.to(code).emit('room:member_event', { type: 'joined', memberName: cleanName, timestamp: Date.now() });
    }
  });

  socket.on('chat:mark_read', async ({ roomCode, reader, channel }) => {
    try {
      const code = (roomCode || '').toUpperCase().trim();
      const cleanReader = (reader || '').trim();
      if (!code || !cleanReader) return;

      const isGroup = !channel || channel === 'group';
      const isPrivateGroup = Boolean(channel && channel.startsWith('group:'));
      const rows = isGroup
        ? await db.all(
            `SELECT id, delivered_to, read_by, read_timestamps FROM messages
             WHERE room_code = ? AND recipient IS NULL AND lower(sender) != lower(?)`,
            code,
            cleanReader
          )
        : isPrivateGroup
          ? await db.all(
              `SELECT id, delivered_to, read_by, read_timestamps FROM messages
               WHERE room_code = ? AND recipient = ? AND lower(sender) != lower(?)`,
              code,
              channel,
              cleanReader
            )
          : await db.all(
              `SELECT id, delivered_to, read_by, read_timestamps FROM messages
               WHERE room_code = ? AND lower(sender) = lower(?) AND lower(recipient) = lower(?)`,
              code,
              channel,
              cleanReader
            );

      const updated = [];
      for (const row of rows) {
        const deliv = parseListField(row.delivered_to);
        const reads = parseListField(row.read_by);
        const readTimestamps = parseObjectField(row.read_timestamps);
        let changed = false;
        if (!deliv.some((n) => n.toLowerCase() === cleanReader.toLowerCase())) {
          deliv.push(cleanReader);
          changed = true;
        }
        if (!reads.some((n) => n.toLowerCase() === cleanReader.toLowerCase())) {
          reads.push(cleanReader);
          readTimestamps[cleanReader] = Date.now();
          changed = true;
        }
        if (changed) {
          await db.run(
            'UPDATE messages SET delivered_to = ?, read_by = ?, read_timestamps = ? WHERE id = ?',
            JSON.stringify(deliv),
            JSON.stringify(reads),
            JSON.stringify(readTimestamps),
            row.id
          );
          updated.push({
            id: row.id,
            delivered_to: deliv,
            read_by: reads,
            read_timestamps: readTimestamps,
          });
        }
      }
      if (updated.length > 0) {
        io.to(code).emit('chat:receipts_updated', updated);
      }
    } catch {}
  });

  socket.on('room:leave', ({ roomCode, memberName }) => {
    const code = (roomCode || socket.data.roomCode || '').toUpperCase().trim();
    const cleanName = (memberName || socket.data.memberName || '').trim();
    if (!code || !cleanName) return;
    socket.leave(code);
    if (roomMembers.has(code)) {
      roomMembers.get(code).delete(socket.id);
      if (roomMembers.get(code).size === 0) roomMembers.delete(code);
      broadcastPresence(code);
    }
    socket.data.roomCode = null;
    if (!isMemberOnline(code, cleanName)) {
      socket.to(code).emit('room:member_event', { type: 'left', memberName: cleanName, timestamp: Date.now() });
    }
  });

  socket.on('chat:typing', ({ roomCode, sender, recipient }) => {
    const code = (roomCode || '').toUpperCase().trim();
    if (!code || !sender) return;
    if (recipient) {
      socket.to(`user:${code}:${String(recipient).toLowerCase()}`).volatile.emit('chat:typing', {
        sender,
        recipient,
      });
    } else {
      socket.to(code).volatile.emit('chat:typing', { sender, recipient: null });
    }
  });

  socket.on('collab:join', ({ roomCode, itemId }) => {
    const channel = `collab:${roomCode}:${itemId}`;
    socket.join(channel);
    socket.data.collabChannel = channel;
  });

  socket.on('collab:leave', ({ roomCode, itemId }) => {
    const channel = `collab:${roomCode}:${itemId}`;
    socket.leave(channel);
    socket.to(channel).emit('collab:cursor_leave', { socketId: socket.id });
    if (socket.data.collabChannel === channel) socket.data.collabChannel = null;
  });

  socket.on('collab:cursor', ({ roomCode, itemId, x, y, memberName, color }) => {
    socket.to(`collab:${roomCode}:${itemId}`).volatile.emit('collab:cursor', {
      socketId: socket.id,
      x,
      y,
      memberName,
      color,
    });
  });

  socket.on('collab:stroke_progress', ({ roomCode, itemId, stroke }) => {
    socket.to(`collab:${roomCode}:${itemId}`).volatile.emit('collab:stroke_progress', {
      socketId: socket.id,
      stroke,
    });
  });

  socket.on('collab:stroke', ({ roomCode, itemId, stroke, memberName }) => {
    socket.to(`collab:${roomCode}:${itemId}`).emit('collab:stroke', { socketId: socket.id, stroke, memberName });
  });

  // WebRTC Voice Call Signaling (1-on-1 DM, Group & Private Group Calls)
  async function emitToPrivateGroupCallTargets(code, groupId, excludeName, eventName, payload) {
    const rawId = String(groupId).startsWith('group:') ? String(groupId).slice(6) : String(groupId);
    const group = await db.get('SELECT * FROM chat_groups WHERE id = ? AND room_code = ?', rawId, code);
    if (!group) return;
    const targets = await getChatGroupTargetNames(code, group);
    const ex = String(excludeName || '').trim().toLowerCase();
    for (const t of targets) {
      if (ex && t === ex) continue;
      io.to(`user:${code}:${t}`).emit(eventName, payload);
    }
  }

  socket.on('call:invite', async ({ roomCode, target, caller, mode, callType = 'audio', groupId = null, groupName = null }) => {
    const code = (roomCode || '').toUpperCase().trim();
    if (!code || !caller) return;
    socket.data.inCall = true;
    socket.data.callMode = mode;
    socket.data.callType = callType === 'video' ? 'video' : 'audio';
    socket.data.callTarget = target || null;
    socket.data.callGroupId = groupId || null;
    if (mode === 'group' && groupId) {
      await emitToPrivateGroupCallTargets(code, groupId, caller, 'call:incoming', {
        caller,
        mode: 'group',
        target: null,
        callType: socket.data.callType,
        groupId,
        groupName: groupName || 'Private Group',
      });
    } else if (mode === 'group') {
      socket.to(code).emit('call:incoming', { caller, mode: 'group', target: null, callType: socket.data.callType });
    } else if (target) {
      io.to(`user:${code}:${String(target).toLowerCase()}`).emit('call:incoming', {
        caller,
        mode: 'dm',
        target,
        callType: socket.data.callType,
      });
    }
  });

  socket.on('call:accept', async ({ roomCode, target, acceptor, mode, callType = 'audio', groupId = null }) => {
    const code = (roomCode || '').toUpperCase().trim();
    if (!code || !target || !acceptor) return;
    socket.data.inCall = true;
    socket.data.callMode = mode;
    socket.data.callType = callType === 'video' ? 'video' : 'audio';
    socket.data.callTarget = target;
    socket.data.callGroupId = groupId || null;
    if (mode === 'group' && groupId) {
      await emitToPrivateGroupCallTargets(code, groupId, acceptor, 'call:accepted', {
        acceptor,
        mode,
        callType: socket.data.callType,
      });
    } else if (mode === 'group') {
      socket.to(code).emit('call:accepted', {
        acceptor,
        mode,
        callType: socket.data.callType,
      });
    } else {
      io.to(`user:${code}:${String(target).toLowerCase()}`).emit('call:accepted', {
        acceptor,
        mode,
        callType: socket.data.callType,
      });
    }
  });

  socket.on('call:decline', ({ roomCode, target, decliner }) => {
    const code = (roomCode || '').toUpperCase().trim();
    if (!code || !target) return;
    socket.data.inCall = false;
    io.to(`user:${code}:${String(target).toLowerCase()}`).emit('call:declined', { decliner });
  });

  socket.on('call:offer', ({ roomCode, target, sender, sdp }) => {
    const code = (roomCode || '').toUpperCase().trim();
    if (!code || !target) return;
    io.to(`user:${code}:${String(target).toLowerCase()}`).emit('call:offer', { sender, sdp });
  });

  socket.on('call:answer', ({ roomCode, target, sender, sdp }) => {
    const code = (roomCode || '').toUpperCase().trim();
    if (!code || !target) return;
    io.to(`user:${code}:${String(target).toLowerCase()}`).emit('call:answer', { sender, sdp });
  });

  socket.on('call:ice', ({ roomCode, target, sender, candidate }) => {
    const code = (roomCode || '').toUpperCase().trim();
    if (!code || !target) return;
    io.to(`user:${code}:${String(target).toLowerCase()}`).emit('call:ice', { sender, candidate });
  });

  socket.on('call:end', async ({ roomCode, target, sender, mode, groupId = null }) => {
    const code = (roomCode || '').toUpperCase().trim();
    socket.data.inCall = false;
    const gId = groupId || socket.data.callGroupId || null;
    socket.data.callGroupId = null;
    if (!code) return;
    if (mode === 'group' && gId) {
      await emitToPrivateGroupCallTargets(code, gId, sender, 'call:ended', { sender, mode: 'group' });
    } else if (mode === 'group') {
      socket.to(code).emit('call:ended', { sender, mode: 'group' });
    } else if (target) {
      io.to(`user:${code}:${String(target).toLowerCase()}`).emit('call:ended', { sender, mode: 'dm' });
    }
  });

  socket.on('disconnect', async () => {
    const code = socket.data.roomCode;
    const memberName = socket.data.memberName;
    if (code && socket.data.inCall && memberName) {
      socket.data.inCall = false;
      const gId = socket.data.callGroupId || null;
      socket.data.callGroupId = null;
      if (socket.data.callMode === 'dm' && socket.data.callTarget) {
        io.to(`user:${code}:${String(socket.data.callTarget).toLowerCase()}`).emit('call:ended', {
          sender: memberName,
          mode: 'dm',
          reason: 'disconnect',
        });
      } else if (gId) {
        await emitToPrivateGroupCallTargets(code, gId, memberName, 'call:ended', {
          sender: memberName,
          mode: 'group',
          reason: 'disconnect',
        });
      } else {
        socket.to(code).emit('call:ended', { sender: memberName, mode: 'group', reason: 'disconnect' });
      }
    }
    if (code && roomMembers.has(code)) {
      roomMembers.get(code).delete(socket.id);
      if (roomMembers.get(code).size === 0) roomMembers.delete(code);
      broadcastPresence(code);

      if (memberName && !isMemberOnline(code, memberName)) {
        const key = `${code}:${memberName.toLowerCase()}`;
        const timer = setTimeout(() => {
          pendingLeaveTimers.delete(key);
          if (!isMemberOnline(code, memberName)) {
            io.to(code).emit('room:member_event', { type: 'left', memberName, timestamp: Date.now() });
          }
        }, 2000);
        pendingLeaveTimers.set(key, timer);
      }
    }
    if (socket.data.collabChannel) {
      socket.to(socket.data.collabChannel).emit('collab:cursor_leave', { socketId: socket.id });
    }
  });
});

app.use((err, _req, res, next) => {
  if (err && err.code === 'LIMIT_FILE_SIZE') {
    return res.status(413).json({ error: 'File too large. Maximum allowed upload size is 250 MB.' });
  }
  if (err) {
    return res.status(err.status || 500).json({ error: err.message || 'Server error' });
  }
  next();
});

const clientDist = path.join(__dirname, '..', 'client', 'dist');
if (fs.existsSync(clientDist)) {
  app.use(express.static(clientDist));
  app.get('*', (_req, res) => {
    res.sendFile(path.join(clientDist, 'index.html'));
  });
}

const PORT = process.env.PORT || 3001;
await initDb();
server.listen(PORT, () => {
  console.log(`CollabRoom server listening on http://localhost:${PORT}`);
});
