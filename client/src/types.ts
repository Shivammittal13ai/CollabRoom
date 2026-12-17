export type MediaKind = 'image' | 'video' | 'audio' | 'file';
export type MemberRole = 'admin' | 'editor' | 'viewer';
export type StorageMode = 'local' | 's3';

export interface CloudStatus {
  configured: boolean;
  bucket: string;
  region: string;
  endpoint: string;
  publicBaseUrl: string;
}

export interface Room {
  code: string;
  name: string;
  hasPasscode: boolean;
  createdBy: string;
  requireApproval: boolean;
  defaultRole: 'editor' | 'viewer';
  storageMode: StorageMode;
  isSleeping?: boolean;
  avatarUrl?: string | null;
  role?: MemberRole;
  createdAt: number;
}

export interface RoomEditRequest {
  id: string;
  room_code: string;
  requested_by: string;
  new_name: string | null;
  new_avatar_url: string | null;
  status: 'pending' | 'approved' | 'rejected';
  created_at: number;
}

export interface RoomMember {
  room_code: string;
  member_name: string;
  role: MemberRole;
  avatar_url?: string | null;
  joined_at: number;
}

export interface InviteLink {
  token: string;
  room_code: string;
  role: 'editor' | 'viewer';
  created_by: string;
  expires_at: number | null;
  max_uses: number | null;
  uses: number;
  created_at: number;
}

export interface Folder {
  id: string;
  room_code: string;
  name: string;
  created_by: string;
  created_at: number;
}

export interface ExifMetadata {
  camera?: string;
  dateTaken?: string;
  resolution?: string;
  aperture?: string;
  iso?: string;
  shutter?: string;
  gps?: string;
}

export interface RoomItem {
  id: string;
  room_code: string;
  folder_id: string | null;
  title: string;
  original_name: string;
  mime_type: string;
  kind: MediaKind;
  size: number;
  file_path: string;
  url: string;
  thumbUrl: string | null;
  storage_provider: StorageMode;
  duplicate_of: string | null;
  exif: ExifMetadata;
  status: 'approved' | 'pending';
  caption: string;
  tags: string[];
  trim_start: number;
  trim_end: number;
  reactions: Record<string, string[]>;
  uploaded_by: string;
  updated_by: string;
  created_at: number;
  updated_at: number;
}

export interface ItemVersion {
  id: string;
  item_id: string;
  room_code: string;
  file_path: string;
  url: string;
  mime_type: string;
  size: number;
  edited_by: string;
  note: string;
  created_at: number;
}

export interface Comment {
  id: string;
  item_id: string;
  room_code: string;
  author: string;
  body: string;
  created_at: number;
}

export interface ActivityEntry {
  id: string;
  room_code: string;
  actor: string;
  action: string;
  target_title: string;
  details: string;
  created_at: number;
}

export interface ChatRefItem {
  id: string;
  title: string;
  kind: MediaKind;
  url: string;
  thumbUrl?: string | null;
}

export interface ChatMessage {
  id: string;
  room_code: string;
  sender: string;
  recipient: string | null;
  msg_type?: 'text' | 'gif' | 'sticker' | 'image' | 'video' | 'file' | 'audio' | 'call' | 'system';
  media_url?: string | null;
  body: string;
  delivered_to?: string | string[];
  read_by?: string | string[];
  read_timestamps?: string | Record<string, number>;
  reactions?: string | Record<string, string[]>;
  reply_to_id?: string | null;
  reply_to_sender?: string | null;
  reply_to_body?: string | null;
  pinned?: number | boolean;
  starred_by?: string | string[];
  ref_item?: string | ChatRefItem | ChatRefItem[] | null;
  created_at: number;
}

export interface ChatGroup {
  id: string;
  room_code: string;
  name: string;
  created_by: string;
  members: string[];
  created_at: number;
}

export interface MemberHold {
  id: string;
  room_code: string;
  channel: string;
  member_name: string;
  placed_by: string;
  notify_member: number | boolean;
  hold_start: number;
  hold_until: number | null;
  duration_ms: number | null;
  status: 'active' | 'pending' | 'ended' | 'rejected';
  share_chat_after: number | boolean;
  share_media_after: number | boolean;
  ended_at: number | null;
  ended_by: string | null;
  created_at: number;
}

export interface PresenceMember {
  id: string;
  name: string;
  joinedAt: number;
}

export interface SavedSession {
  code: string;
  name: string;
  memberName: string;
  memberAvatar?: string;
  passcode?: string;
  inviteToken?: string;
}
