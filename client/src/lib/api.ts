import type {
  ActivityEntry,
  ChatGroup,
  ChatMessage,
  CloudStatus,
  Comment,
  Folder,
  InviteLink,
  ItemVersion,
  MemberHold,
  MemberRole,
  Room,
  RoomEditRequest,
  RoomItem,
  RoomMember,
  StorageMode,
} from '../types';

export interface AuthContext {
  memberName: string;
  passcode?: string;
}

async function request<T>(url: string, options: RequestInit = {}, auth?: AuthContext): Promise<T> {
  const headers = new Headers(options.headers || {});
  if (auth?.passcode) headers.set('x-room-passcode', auth.passcode);
  if (auth?.memberName) headers.set('x-member-name', auth.memberName);

  const res = await fetch(url, { ...options, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `Request failed (${res.status})`) as Error & {
      requiresPasscode?: boolean;
      status?: number;
    };
    err.requiresPasscode = data.requiresPasscode;
    err.status = res.status;
    throw err;
  }
  return data as T;
}

export const api = {
  createRoom(
    name: string,
    createdBy: string,
    passcode?: string,
    roomAvatar?: string,
    memberAvatar?: string
  ) {
    return request<Room>('/api/rooms', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, createdBy, passcode, roomAvatar, memberAvatar }),
    });
  },

  joinRoom(
    code: string,
    memberName: string,
    passcode?: string,
    inviteToken?: string,
    memberAvatar?: string
  ) {
    return request<Room>(`/api/rooms/${encodeURIComponent(code)}/join`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ memberName, passcode, inviteToken, memberAvatar }),
    });
  },

  checkRoomsExist(sessions: Array<{ code: string; memberName: string }>) {
    return request<{ existingCodes: string[]; validSessions: Array<{ code: string; memberName: string; name?: string }> }>(
      '/api/rooms/check',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessions }),
      }
    );
  },

  getRoomState(code: string, auth: AuthContext) {
    return request<{
      room: Room;
      myRole: MemberRole;
      members: RoomMember[];
      folders: Folder[];
      items: RoomItem[];
      activities: ActivityEntry[];
      roomEditRequests?: RoomEditRequest[];
      cloudStatus: CloudStatus;
    }>(`/api/rooms/${encodeURIComponent(code)}`, {}, auth);
  },

  updateRoomProfile(
    code: string,
    payload: { name?: string; avatarUrl?: string | null },
    auth: AuthContext
  ) {
    return request<{ applied: boolean; pending: boolean; room?: { name: string; avatarUrl: string | null } }>(
      `/api/rooms/${encodeURIComponent(code)}/profile`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      },
      auth
    );
  },

  approveRoomEditRequest(code: string, reqId: string, auth: AuthContext) {
    return request<{ ok: boolean; room: { name: string; avatarUrl: string | null }; pendingList: RoomEditRequest[] }>(
      `/api/rooms/${encodeURIComponent(code)}/edit-requests/${encodeURIComponent(reqId)}/approve`,
      { method: 'POST' },
      auth
    );
  },

  rejectRoomEditRequest(code: string, reqId: string, auth: AuthContext) {
    return request<{ ok: boolean; pendingList: RoomEditRequest[] }>(
      `/api/rooms/${encodeURIComponent(code)}/edit-requests/${encodeURIComponent(reqId)}/reject`,
      { method: 'POST' },
      auth
    );
  },

  deleteRoom(code: string, auth: AuthContext) {
    return request<{ deleted: string }>(
      `/api/rooms/${encodeURIComponent(code)}`,
      { method: 'DELETE' },
      auth
    );
  },

  updateRoomSettings(
    code: string,
    settings: {
      requireApproval?: boolean;
      defaultRole?: 'editor' | 'viewer';
      storageMode?: StorageMode;
      isSleeping?: boolean;
      cloudConfig?: {
        endpoint?: string;
        region?: string;
        bucket?: string;
        accessKeyId?: string;
        secretAccessKey?: string;
        publicBaseUrl?: string;
      };
    },
    auth: AuthContext
  ) {
    return request<{
      requireApproval: boolean;
      defaultRole: 'editor' | 'viewer';
      storageMode: StorageMode;
      isSleeping?: boolean;
      cloudStatus: CloudStatus;
    }>(
      `/api/rooms/${encodeURIComponent(code)}/settings`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(settings),
      },
      auth
    );
  },

  updateMemberRole(code: string, targetMember: string, role: MemberRole, auth: AuthContext) {
    return request<RoomMember[]>(
      `/api/rooms/${encodeURIComponent(code)}/members/${encodeURIComponent(targetMember)}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ role }),
      },
      auth
    );
  },

  getInvites(code: string, auth: AuthContext) {
    return request<InviteLink[]>(`/api/rooms/${encodeURIComponent(code)}/invites`, {}, auth);
  },

  createInvite(
    code: string,
    payload: { role: 'editor' | 'viewer'; expiresInHours: number | null; maxUses: number | null },
    auth: AuthContext
  ) {
    return request<InviteLink>(
      `/api/rooms/${encodeURIComponent(code)}/invites`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      },
      auth
    );
  },

  deleteInvite(code: string, token: string, auth: AuthContext) {
    return request<{ deleted: string }>(
      `/api/rooms/${encodeURIComponent(code)}/invites/${encodeURIComponent(token)}`,
      { method: 'DELETE' },
      auth
    );
  },

  createFolder(code: string, name: string, auth: AuthContext) {
    return request<Folder>(
      `/api/rooms/${encodeURIComponent(code)}/folders`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, createdBy: auth.memberName }),
      },
      auth
    );
  },

  deleteFolder(code: string, folderId: string, auth: AuthContext) {
    return request<{ deleted: string }>(
      `/api/rooms/${encodeURIComponent(code)}/folders/${folderId}`,
      { method: 'DELETE' },
      auth
    );
  },

  uploadFiles(code: string, files: File[], folderId: string | null, auth: AuthContext) {
    const formData = new FormData();
    formData.append('uploadedBy', auth.memberName);
    if (folderId) formData.append('folderId', folderId);
    for (const file of files) formData.append('files', file);

    return request<RoomItem[]>(
      `/api/rooms/${encodeURIComponent(code)}/items`,
      { method: 'POST', body: formData },
      auth
    );
  },

  uploadFileWithProgress(
    code: string,
    file: File,
    folderId: string | null,
    auth: AuthContext,
    onProgress: (percent: number) => void
  ): Promise<RoomItem[]> {
    return new Promise((resolve, reject) => {
      const formData = new FormData();
      formData.append('uploadedBy', auth.memberName);
      if (folderId) formData.append('folderId', folderId);
      formData.append('files', file);

      const xhr = new XMLHttpRequest();
      xhr.open('POST', `/api/rooms/${encodeURIComponent(code)}/items`);
      if (auth.passcode) xhr.setRequestHeader('x-room-passcode', auth.passcode);
      if (auth.memberName) xhr.setRequestHeader('x-member-name', auth.memberName);

      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable && e.total > 0) {
          onProgress(Math.min(99, Math.round((e.loaded / e.total) * 100)));
        }
      };

      xhr.onload = () => {
        try {
          const data = JSON.parse(xhr.responseText || '[]');
          if (xhr.status >= 200 && xhr.status < 300) {
            onProgress(100);
            resolve(Array.isArray(data) ? data : [data]);
          } else {
            reject(new Error(data?.error || `Upload failed (${xhr.status})`));
          }
        } catch {
          reject(new Error(`Upload failed (${xhr.status})`));
        }
      };

      xhr.onerror = () => reject(new Error('Network error while uploading'));
      xhr.send(formData);
    });
  },

  cleanDuplicates(code: string, auth: AuthContext) {
    return request<{ removed: number }>(
      `/api/rooms/${encodeURIComponent(code)}/duplicates/clean`,
      { method: 'POST' },
      auth
    );
  },

  approveItem(code: string, itemId: string, auth: AuthContext) {
    return request<RoomItem>(
      `/api/rooms/${encodeURIComponent(code)}/items/${itemId}/approve`,
      { method: 'POST' },
      auth
    );
  },

  rejectItem(code: string, itemId: string, auth: AuthContext) {
    return request<{ deleted: string }>(
      `/api/rooms/${encodeURIComponent(code)}/items/${itemId}/reject`,
      { method: 'POST' },
      auth
    );
  },

  updateItem(
    code: string,
    itemId: string,
    patch: {
      title?: string;
      caption?: string;
      tags?: string[];
      folder_id?: string | null;
      trim_start?: number;
      trim_end?: number;
    },
    auth: AuthContext
  ) {
    return request<RoomItem>(
      `/api/rooms/${encodeURIComponent(code)}/items/${itemId}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...patch, updatedBy: auth.memberName }),
      },
      auth
    );
  },

  replaceItemFile(code: string, itemId: string, blob: Blob, filename: string, auth: AuthContext) {
    const formData = new FormData();
    formData.append('file', blob, filename);
    formData.append('updatedBy', auth.memberName);
    return request<RoomItem>(
      `/api/rooms/${encodeURIComponent(code)}/items/${itemId}/file`,
      { method: 'PUT', body: formData },
      auth
    );
  },

  saveItemAsCopy(
    code: string,
    itemId: string,
    blob: Blob,
    filename: string,
    title: string,
    auth: AuthContext
  ) {
    const formData = new FormData();
    formData.append('file', blob, filename);
    formData.append('title', title);
    formData.append('updatedBy', auth.memberName);
    return request<RoomItem>(
      `/api/rooms/${encodeURIComponent(code)}/items/${itemId}/copy`,
      { method: 'POST', body: formData },
      auth
    );
  },

  trimVideoServer(
    code: string,
    itemId: string,
    payload: { trimStart: number; trimEnd: number; mode: 'replace' | 'copy'; compress: boolean },
    auth: AuthContext
  ) {
    return request<RoomItem>(
      `/api/rooms/${encodeURIComponent(code)}/items/${itemId}/trim`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...payload, updatedBy: auth.memberName }),
      },
      auth
    );
  },

  getVersions(code: string, itemId: string, auth: AuthContext) {
    return request<ItemVersion[]>(
      `/api/rooms/${encodeURIComponent(code)}/items/${itemId}/versions`,
      {},
      auth
    );
  },

  revertVersion(code: string, itemId: string, versionId: string, auth: AuthContext) {
    return request<RoomItem>(
      `/api/rooms/${encodeURIComponent(code)}/items/${itemId}/versions/${versionId}/revert`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ updatedBy: auth.memberName }),
      },
      auth
    );
  },

  deleteItem(code: string, itemId: string, auth: AuthContext) {
    return request<{ deleted: string }>(
      `/api/rooms/${encodeURIComponent(code)}/items/${itemId}`,
      { method: 'DELETE' },
      auth
    );
  },

  getComments(code: string, itemId: string, auth: AuthContext) {
    return request<Comment[]>(
      `/api/rooms/${encodeURIComponent(code)}/items/${itemId}/comments`,
      {},
      auth
    );
  },

  addComment(code: string, itemId: string, body: string, auth: AuthContext) {
    return request<Comment>(
      `/api/rooms/${encodeURIComponent(code)}/items/${itemId}/comments`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ author: auth.memberName, body }),
      },
      auth
    );
  },

  toggleReaction(code: string, itemId: string, emoji: string, auth: AuthContext) {
    return request<RoomItem>(
      `/api/rooms/${encodeURIComponent(code)}/items/${itemId}/reactions`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ emoji, member: auth.memberName }),
      },
      auth
    );
  },

  getZipDownloadUrl(code: string, folderId: string, passcode?: string, itemIds?: string[]) {
    const params = new URLSearchParams();
    if (itemIds && itemIds.length > 0) params.set('itemIds', itemIds.join(','));
    else if (folderId) params.set('folderId', folderId);
    if (passcode) params.set('passcode', passcode);
    return `/api/rooms/${encodeURIComponent(code)}/download-zip?${params.toString()}`;
  },

  getMessages(code: string, auth: AuthContext) {
    return request<ChatMessage[]>(`/api/rooms/${encodeURIComponent(code)}/messages`, {}, auth);
  },

  sendMessage(
    code: string,
    body: string,
    recipient: string | null,
    auth: AuthContext,
    options?: {
      msgType?: 'text' | 'gif' | 'sticker' | 'image' | 'video' | 'file' | 'audio' | 'call' | 'system';
      mediaUrl?: string;
      replyTo?: { id: string; sender: string; body: string } | null;
      refItem?:
        | { id: string; title: string; kind: 'image' | 'video' | 'audio' | 'file'; url: string; thumbUrl?: string | null }
        | Array<{ id: string; title: string; kind: 'image' | 'video' | 'audio' | 'file'; url: string; thumbUrl?: string | null }>
        | null;
    }
  ) {
    return request<ChatMessage>(
      `/api/rooms/${encodeURIComponent(code)}/messages`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sender: auth.memberName,
          body,
          recipient,
          msgType: options?.msgType || 'text',
          mediaUrl: options?.mediaUrl || null,
          replyToId: options?.replyTo?.id || null,
          replyToSender: options?.replyTo?.sender || null,
          replyToBody: options?.replyTo?.body || null,
          refItem: options?.refItem || null,
        }),
      },
      auth
    );
  },

  reactToMessage(code: string, msgId: string, emoji: string, auth: AuthContext) {
    return request<ChatMessage>(
      `/api/rooms/${encodeURIComponent(code)}/messages/${msgId}/react`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ emoji, member: auth.memberName }),
      },
      auth
    );
  },

  togglePinMessage(code: string, msgId: string, auth: AuthContext) {
    return request<ChatMessage>(
      `/api/rooms/${encodeURIComponent(code)}/messages/${msgId}/pin`,
      { method: 'POST' },
      auth
    );
  },

  toggleStarMessage(code: string, msgId: string, auth: AuthContext) {
    return request<ChatMessage>(
      `/api/rooms/${encodeURIComponent(code)}/messages/${msgId}/star`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ member: auth.memberName }),
      },
      auth
    );
  },

  deleteMessage(code: string, msgId: string, auth: AuthContext) {
    return request<{ deleted: string }>(
      `/api/rooms/${encodeURIComponent(code)}/messages/${msgId}`,
      { method: 'DELETE' },
      auth
    );
  },

  getChatGroups(code: string, auth: AuthContext) {
    return request<ChatGroup[]>(
      `/api/rooms/${encodeURIComponent(code)}/chat-groups`,
      {},
      auth
    );
  },

  createChatGroup(code: string, name: string, members: string[], auth: AuthContext) {
    return request<ChatGroup>(
      `/api/rooms/${encodeURIComponent(code)}/chat-groups`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, members }),
      },
      auth
    );
  },

  deleteChatGroup(code: string, groupId: string, auth: AuthContext) {
    return request<{ deleted: string }>(
      `/api/rooms/${encodeURIComponent(code)}/chat-groups/${encodeURIComponent(groupId)}`,
      { method: 'DELETE' },
      auth
    );
  },

  addChatGroupMembers(
    code: string,
    groupId: string,
    members: string[],
    auth: AuthContext,
    historyFrom?: number | null,
    rangeLabel?: string
  ) {
    return request<ChatGroup>(
      `/api/rooms/${encodeURIComponent(code)}/chat-groups/${encodeURIComponent(groupId)}/members`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          members,
          historyFrom: historyFrom === undefined ? null : historyFrom,
          rangeLabel,
        }),
      },
      auth
    );
  },

  removeChatGroupMember(code: string, groupId: string, memberName: string, auth: AuthContext) {
    return request<ChatGroup>(
      `/api/rooms/${encodeURIComponent(code)}/chat-groups/${encodeURIComponent(groupId)}/members/${encodeURIComponent(memberName)}`,
      { method: 'DELETE' },
      auth
    );
  },

  shareChatHistory(
    code: string,
    channel: string,
    targetMembers: string[],
    historyFrom: number,
    auth: AuthContext,
    rangeLabel?: string
  ) {
    return request<{ ok: boolean; channel: string; historyFrom: number; targetMembers: string[] }>(
      `/api/rooms/${encodeURIComponent(code)}/chat-history/share`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ channel, targetMembers, historyFrom, rangeLabel }),
      },
      auth
    );
  },

  getHolds(code: string, auth: AuthContext) {
    return request<MemberHold[]>(`/api/rooms/${encodeURIComponent(code)}/holds`, {}, auth);
  },

  createHold(
    code: string,
    payload: {
      channel: string;
      memberName: string;
      durationMs?: number | null;
      holdUntil?: number | null;
      notifyMember?: boolean;
    },
    auth: AuthContext
  ) {
    return request<MemberHold>(
      `/api/rooms/${encodeURIComponent(code)}/holds`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      },
      auth
    );
  },

  approveHold(code: string, holdId: string, auth: AuthContext) {
    return request<MemberHold>(
      `/api/rooms/${encodeURIComponent(code)}/holds/${encodeURIComponent(holdId)}/approve`,
      { method: 'POST' },
      auth
    );
  },

  rejectHold(code: string, holdId: string, auth: AuthContext) {
    return request<MemberHold>(
      `/api/rooms/${encodeURIComponent(code)}/holds/${encodeURIComponent(holdId)}/reject`,
      { method: 'POST' },
      auth
    );
  },

  unholdMember(
    code: string,
    holdId: string,
    options: { shareChat?: boolean; shareMedia?: boolean },
    auth: AuthContext
  ) {
    return request<MemberHold>(
      `/api/rooms/${encodeURIComponent(code)}/holds/${encodeURIComponent(holdId)}/unhold`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(options),
      },
      auth
    );
  },

  shareHoldHistory(
    code: string,
    holdId: string,
    options: { shareChat?: boolean; shareMedia?: boolean },
    auth: AuthContext
  ) {
    return request<MemberHold>(
      `/api/rooms/${encodeURIComponent(code)}/holds/${encodeURIComponent(holdId)}/share`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(options),
      },
      auth
    );
  },

  sendAttachment(
    code: string,
    file: File,
    recipient: string | null,
    auth: AuthContext,
    options?: { msgType?: 'audio'; caption?: string }
  ) {
    const formData = new FormData();
    formData.append('file', file);
    formData.append('sender', auth.memberName);
    if (recipient) formData.append('recipient', recipient);
    if (options?.msgType) formData.append('msgType', options.msgType);
    if (options?.caption) formData.append('caption', options.caption);
    return request<ChatMessage>(
      `/api/rooms/${encodeURIComponent(code)}/messages/attachment`,
      { method: 'POST', body: formData },
      auth
    );
  },

  searchGifs(query: string) {
    return request<Array<{ id: string; title: string; url: string }>>(
      `/api/gifs?q=${encodeURIComponent(query)}`
    );
  },
};
