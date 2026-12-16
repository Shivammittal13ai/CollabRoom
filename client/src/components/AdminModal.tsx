import { useEffect, useState, type FormEvent } from 'react';
import { Check, Cloud, Copy, Plus, Shield, Ticket, Trash2, Users, X } from 'lucide-react';
import { api, type AuthContext } from '../lib/api';
import type { CloudStatus, InviteLink, MemberRole, Room, RoomEditRequest, RoomMember, StorageMode } from '../types';
import { Modal } from './Modal';

interface AdminModalProps {
  open: boolean;
  onClose: () => void;
  room: Room;
  members: RoomMember[];
  roomEditRequests: RoomEditRequest[];
  cloudStatus: CloudStatus | null;
  auth: AuthContext;
  onSettingsUpdated: (settings: {
    requireApproval: boolean;
    defaultRole: 'editor' | 'viewer';
    storageMode: StorageMode;
    isSleeping?: boolean;
    cloudStatus: CloudStatus;
  }) => void;
  onMembersUpdated: (members: RoomMember[]) => void;
  onEditRequestsUpdated: (list: RoomEditRequest[]) => void;
  onRoomProfileUpdated: (profile: { name: string; avatarUrl: string | null }) => void;
  onRoomDeleted: () => void;
}

export function AdminModal({
  open,
  onClose,
  room,
  members,
  roomEditRequests,
  cloudStatus,
  auth,
  onSettingsUpdated,
  onMembersUpdated,
  onEditRequestsUpdated,
  onRoomProfileUpdated,
  onRoomDeleted,
}: AdminModalProps) {
  const [invites, setInvites] = useState<InviteLink[]>([]);
  const [inviteRole, setInviteRole] = useState<'editor' | 'viewer'>('editor');
  const [expiresHours, setExpiresHours] = useState<string>('24');
  const [maxUses, setMaxUses] = useState<string>('');
  const [copiedToken, setCopiedToken] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [confirmDeleteRoom, setConfirmDeleteRoom] = useState(false);
  const [deletingRoom, setDeletingRoom] = useState(false);

  // Cloud S3 / R2 config state
  const [endpoint, setEndpoint] = useState(cloudStatus?.endpoint || '');
  const [region, setRegion] = useState(cloudStatus?.region || 'auto');
  const [bucket, setBucket] = useState(cloudStatus?.bucket || '');
  const [accessKeyId, setAccessKeyId] = useState('');
  const [secretAccessKey, setSecretAccessKey] = useState('');
  const [publicBaseUrl, setPublicBaseUrl] = useState(cloudStatus?.publicBaseUrl || '');

  useEffect(() => {
    if (!open) return;
    api.getInvites(room.code, auth).then(setInvites).catch(() => {});
  }, [open, room.code, auth.memberName, auth.passcode]);

  async function handleToggleApproval() {
    setError('');
    try {
      const updated = await api.updateRoomSettings(
        room.code,
        { requireApproval: !room.requireApproval },
        auth
      );
      onSettingsUpdated(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update settings');
    }
  }

  async function handleDefaultRoleChange(defaultRole: 'editor' | 'viewer') {
    setError('');
    try {
      const updated = await api.updateRoomSettings(room.code, { defaultRole }, auth);
      onSettingsUpdated(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update default role');
    }
  }

  async function handleStorageSave(mode: StorageMode) {
    setError('');
    try {
      const payload: Parameters<typeof api.updateRoomSettings>[1] = { storageMode: mode };
      if (mode === 's3' && bucket && accessKeyId && secretAccessKey) {
        payload.cloudConfig = {
          endpoint: endpoint.trim(),
          region: region.trim() || 'auto',
          bucket: bucket.trim(),
          accessKeyId: accessKeyId.trim(),
          secretAccessKey: secretAccessKey.trim(),
          publicBaseUrl: publicBaseUrl.trim(),
        };
      }
      const updated = await api.updateRoomSettings(room.code, payload, auth);
      onSettingsUpdated(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update storage settings');
    }
  }

  async function handleRoleChange(memberName: string, role: MemberRole) {
    setError('');
    try {
      const updated = await api.updateMemberRole(room.code, memberName, role, auth);
      onMembersUpdated(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to change role');
    }
  }

  async function handleCreateInvite(e: FormEvent) {
    e.preventDefault();
    setError('');
    try {
      const created = await api.createInvite(
        room.code,
        {
          role: inviteRole,
          expiresInHours: expiresHours ? Number(expiresHours) : null,
          maxUses: maxUses ? Number(maxUses) : null,
        },
        auth
      );
      setInvites((prev) => [created, ...prev]);
      setMaxUses('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create invite');
    }
  }

  async function handleDeleteInvite(token: string) {
    await api.deleteInvite(room.code, token, auth);
    setInvites((prev) => prev.filter((i) => i.token !== token));
  }

  function copyInviteUrl(token: string) {
    const url = `${window.location.origin}/?room=${room.code}&invite=${token}`;
    navigator.clipboard.writeText(url);
    setCopiedToken(token);
    setTimeout(() => setCopiedToken(null), 2000);
  }

  return (
    <Modal open={open} onClose={onClose} labelledBy="admin-modal-title">
      <div className="modal-shell">
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Shield size={18} color="var(--accent)" />
            <h1 id="admin-modal-title" style={{ margin: 0, fontSize: '1.05rem' }}>
              Room Admin, Roles, Cloud Storage &amp; Security
            </h1>
          </div>
          <button type="button" className="btn btn-sm" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>

        <div className="modal-body" style={{ gridTemplateColumns: '1fr 1fr' }}>
          {error && (
            <div className="error-banner" style={{ gridColumn: '1 / -1', marginBottom: 0 }}>
              {error}
            </div>
          )}

          {/* Left: Moderation, Roles, Cloud Storage */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            {roomEditRequests.length > 0 && (
              <div
                className="editor-controls"
                style={{
                  flexDirection: 'column',
                  alignItems: 'stretch',
                  gap: 8,
                  borderColor: 'var(--accent)',
                  background: 'rgba(99, 102, 241, 0.08)',
                }}
              >
                <div style={{ fontWeight: 700, fontSize: '0.88rem', color: 'var(--accent-text)' }}>
                  Pending Room Name / Photo Requests ({roomEditRequests.length})
                </div>
                {roomEditRequests.map((req) => (
                  <div
                    key={req.id}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 10,
                      padding: '8px 10px',
                      borderRadius: 10,
                      background: 'var(--bg-card)',
                      border: '1px solid var(--border)',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                      {req.new_avatar_url && (
                        <img
                          src={req.new_avatar_url}
                          alt="Proposed room"
                          style={{ width: 32, height: 32, borderRadius: 8, objectFit: 'cover', flexShrink: 0 }}
                        />
                      )}
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontSize: '0.8rem', fontWeight: 600 }}>
                          {req.requested_by}
                        </div>
                        <div style={{ fontSize: '0.74rem', color: 'var(--text-muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {req.new_name ? `Rename → "${req.new_name}"` : 'New room photo'}
                          {req.new_name && req.new_avatar_url ? ' + photo' : ''}
                        </div>
                      </div>
                    </div>
                    <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
                      <button
                        type="button"
                        className="btn btn-sm btn-primary"
                        style={{ padding: '4px 8px' }}
                        onClick={async () => {
                          setError('');
                          try {
                            const res = await api.approveRoomEditRequest(room.code, req.id, auth);
                            onRoomProfileUpdated(res.room);
                            onEditRequestsUpdated(res.pendingList);
                          } catch (err) {
                            setError(err instanceof Error ? err.message : 'Failed to approve');
                          }
                        }}
                        title="Approve"
                      >
                        <Check size={13} /> Approve
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-danger"
                        style={{ padding: '4px 8px' }}
                        onClick={async () => {
                          setError('');
                          try {
                            const res = await api.rejectRoomEditRequest(room.code, req.id, auth);
                            onEditRequestsUpdated(res.pendingList);
                          } catch (err) {
                            setError(err instanceof Error ? err.message : 'Failed to reject');
                          }
                        }}
                        title="Reject"
                      >
                        <X size={13} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="editor-controls" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 10 }}>
              <div style={{ fontWeight: 600, fontSize: '0.9rem' }}>Moderation &amp; Defaults</div>
              <label style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: '0.85rem', cursor: 'pointer' }}>
                <span>Require Admin Approval for new uploads</span>
                <input
                  type="checkbox"
                  checked={room.requireApproval}
                  onChange={handleToggleApproval}
                />
              </label>
              <label style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: '0.85rem', cursor: 'pointer' }}>
                <span>Room Sleep Mode (hold members in waiting lobby)</span>
                <input
                  type="checkbox"
                  checked={Boolean(room.isSleeping)}
                  onChange={async () => {
                    setError('');
                    try {
                      const updated = await api.updateRoomSettings(room.code, { isSleeping: !room.isSleeping }, auth);
                      onSettingsUpdated(updated);
                    } catch (err) {
                      setError(err instanceof Error ? err.message : 'Failed to toggle sleep mode');
                    }
                  }}
                />
              </label>
              <label style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: '0.85rem' }}>
                <span>Default Role for new joiners</span>
                <select
                  className="input"
                  style={{ width: 130, padding: '6px 8px' }}
                  value={room.defaultRole}
                  onChange={(e) => handleDefaultRoleChange(e.target.value as 'editor' | 'viewer')}
                >
                  <option value="editor">Editor</option>
                  <option value="viewer">Viewer</option>
                </select>
              </label>
            </div>

            <div className="editor-controls" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 8 }}>
              <div style={{ fontWeight: 600, fontSize: '0.9rem', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Cloud size={15} /> Storage Backend
                </span>
                <span className="count-pill">{room.storageMode === 's3' ? 'Cloud S3/R2' : 'Local Disk'}</span>
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  type="button"
                  className={`btn btn-sm ${room.storageMode === 'local' ? 'btn-primary' : ''}`}
                  onClick={() => handleStorageSave('local')}
                >
                  Local Disk
                </button>
                <button
                  type="button"
                  className={`btn btn-sm ${room.storageMode === 's3' ? 'btn-primary' : ''}`}
                  onClick={() => handleStorageSave('s3')}
                >
                  S3 / Cloudflare R2
                </button>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
                <input className="input" style={{ padding: '6px 8px', fontSize: '0.78rem' }} placeholder="Bucket name" value={bucket} onChange={(e) => setBucket(e.target.value)} />
                <input className="input" style={{ padding: '6px 8px', fontSize: '0.78rem' }} placeholder="Region (auto)" value={region} onChange={(e) => setRegion(e.target.value)} />
                <input className="input" style={{ padding: '6px 8px', fontSize: '0.78rem' }} placeholder="Endpoint (R2/MinIO)" value={endpoint} onChange={(e) => setEndpoint(e.target.value)} />
                <input className="input" style={{ padding: '6px 8px', fontSize: '0.78rem' }} placeholder="Public Base URL" value={publicBaseUrl} onChange={(e) => setPublicBaseUrl(e.target.value)} />
                <input className="input" style={{ padding: '6px 8px', fontSize: '0.78rem' }} placeholder="Access Key ID" value={accessKeyId} onChange={(e) => setAccessKeyId(e.target.value)} />
                <input className="input" type="password" style={{ padding: '6px 8px', fontSize: '0.78rem' }} placeholder="Secret Access Key" value={secretAccessKey} onChange={(e) => setSecretAccessKey(e.target.value)} />
              </div>
              <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
                {cloudStatus?.configured
                  ? `S3/R2 configured (${cloudStatus.bucket})`
                  : 'Enter S3/R2 credentials or set S3_* env vars, then click S3 / Cloudflare R2.'}
              </div>
            </div>

            <div className="editor-controls" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 8 }}>
              <div style={{ fontWeight: 600, fontSize: '0.9rem', display: 'flex', alignItems: 'center', gap: 6 }}>
                <Users size={15} /> Members ({members.length})
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 170, overflowY: 'auto' }}>
                {members.map((m) => {
                  const isCreator = m.member_name.toLowerCase() === room.createdBy.toLowerCase();
                  return (
                    <div
                      key={m.member_name}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        padding: '6px 10px',
                        borderRadius: 8,
                        background: 'rgba(11, 14, 20, 0.55)',
                        border: '1px solid var(--border)',
                      }}
                    >
                      <span style={{ fontSize: '0.84rem', fontWeight: 500 }}>
                        {m.member_name} {isCreator ? '(Owner)' : ''}
                      </span>
                      {isCreator ? (
                        <span className="count-pill">admin</span>
                      ) : (
                        <select
                          className="input"
                          style={{ width: 110, padding: '4px 8px', fontSize: '0.78rem' }}
                          value={m.role}
                          onChange={(e) => handleRoleChange(m.member_name, e.target.value as MemberRole)}
                        >
                          <option value="admin">Admin</option>
                          <option value="editor">Editor</option>
                          <option value="viewer">Viewer</option>
                        </select>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Right: Expiring & One-Time Invite Links */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <form
              onSubmit={handleCreateInvite}
              className="editor-controls"
              style={{ flexDirection: 'column', alignItems: 'stretch', gap: 10 }}
            >
              <div style={{ fontWeight: 600, fontSize: '0.9rem', display: 'flex', alignItems: 'center', gap: 6 }}>
                <Ticket size={15} /> Generate Expiring / One-Time Invite
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 8 }}>
                <label style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>
                  Role
                  <select
                    className="input"
                    style={{ marginTop: 4, padding: '6px 8px' }}
                    value={inviteRole}
                    onChange={(e) => setInviteRole(e.target.value as 'editor' | 'viewer')}
                  >
                    <option value="editor">Editor</option>
                    <option value="viewer">Viewer</option>
                  </select>
                </label>
                <label style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>
                  Expires (hrs)
                  <input
                    type="number"
                    min={1}
                    className="input"
                    style={{ marginTop: 4, padding: '6px 8px' }}
                    placeholder="Never"
                    value={expiresHours}
                    onChange={(e) => setExpiresHours(e.target.value)}
                  />
                </label>
                <label style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>
                  Max Uses
                  <input
                    type="number"
                    min={1}
                    className="input"
                    style={{ marginTop: 4, padding: '6px 8px' }}
                    placeholder="Unlimited"
                    value={maxUses}
                    onChange={(e) => setMaxUses(e.target.value)}
                  />
                </label>
              </div>
              <button type="submit" className="btn btn-primary btn-sm">
                <Plus size={14} /> Create Invite Link
              </button>
            </form>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxHeight: 310, overflowY: 'auto' }}>
              {invites.length === 0 && (
                <div style={{ fontSize: '0.82rem', color: 'var(--text-muted)' }}>
                  No custom invite links yet.
                </div>
              )}
              {invites.map((inv) => {
                const expired = Boolean(inv.expires_at && Date.now() > inv.expires_at);
                const exhausted = Boolean(inv.max_uses && inv.uses >= inv.max_uses);
                return (
                  <div
                    key={inv.token}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                      padding: '8px 10px',
                      borderRadius: 10,
                      background: 'var(--bg-card)',
                      border: '1px solid var(--border)',
                      opacity: expired || exhausted ? 0.55 : 1,
                    }}
                  >
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontSize: '0.82rem', fontWeight: 600, fontFamily: 'monospace' }}>
                        {inv.token} · <span style={{ color: '#c7d2fe' }}>{inv.role}</span>
                      </div>
                      <div style={{ fontSize: '0.74rem', color: 'var(--text-muted)' }}>
                        Uses: {inv.uses}
                        {inv.max_uses ? `/${inv.max_uses}` : ''} ·{' '}
                        {inv.expires_at
                          ? expired
                            ? 'Expired'
                            : `Expires ${new Date(inv.expires_at).toLocaleString()}`
                          : 'No expiry'}
                      </div>
                    </div>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => copyInviteUrl(inv.token)}
                        title="Copy invite URL"
                      >
                        {copiedToken === inv.token ? <Check size={13} color="var(--success)" /> : <Copy size={13} />}
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-danger"
                        onClick={() => handleDeleteInvite(inv.token)}
                        title="Revoke invite"
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Danger Zone: Delete Room */}
          <div
            style={{
              padding: 14,
              borderRadius: 12,
              background: 'rgba(239, 68, 68, 0.08)',
              border: '1px solid rgba(239, 68, 68, 0.3)',
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
              <div>
                <div style={{ fontWeight: 700, fontSize: '0.88rem', color: '#fca5a5' }}>Delete This Room</div>
                <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>
                  Permanently deletes this room, all files, folders, and chat history for everyone.
                </div>
              </div>
              {!confirmDeleteRoom ? (
                <button
                  type="button"
                  className="btn btn-sm btn-danger"
                  onClick={() => setConfirmDeleteRoom(true)}
                >
                  <Trash2 size={14} /> Delete Room
                </button>
              ) : (
                <div style={{ display: 'flex', gap: 8 }}>
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={deletingRoom}
                    onClick={() => setConfirmDeleteRoom(false)}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-danger"
                    disabled={deletingRoom}
                    onClick={async () => {
                      setDeletingRoom(true);
                      setError('');
                      try {
                        await api.deleteRoom(room.code, auth);
                        onClose();
                        onRoomDeleted();
                      } catch (err) {
                        setError(err instanceof Error ? err.message : 'Failed to delete room');
                        setDeletingRoom(false);
                      }
                    }}
                  >
                    <Trash2 size={14} /> {deletingRoom ? 'Deleting...' : 'Confirm Delete'}
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </Modal>
  );
}
