# CollabRoom

**CollabRoom** is a private, real-time collaborative media, file-sharing, and communication web application. Users can create or join private rooms with passcodes or expiring invite links, upload and preview photos, videos, audio, and office documents, co-edit media, chat in group or private channels, and start WebRTC voice/video calls with screen sharing.

Live Demo: `https://collabroom-gxa2.onrender.com`

---

## Features

### 1. Private Rooms, Roles & Access Control
- **Create & Join Rooms**: Optional passcode protection, custom user profile picture, and room photo.
- **Role-Based Permissions**: `Admin` (creator), `Editor`, and `Viewer` roles enforced on both server and UI.
- **Expiring & Usage-Limited Invite Links**: Admins can generate invite URLs with custom role, expiration hours, and max uses.
- **Moderation Queue**: Optional Admin approval before uploaded items become visible to the room.
- **Room Rename & Photo Approval**: Any member can propose a room rename or photo update; non-admin changes require Admin approval.
- **Room Sleep Mode & Waiting Lobby**: Admins can pause a room with **Sleep Mode** (blocking all non-admin actions and holding joiners in a live Waiting Lobby); when the Admin wakes the room, waiting members automatically enter.
- **Members Ledger**: Sidebar **Members** popup showing all room members with live Online (green) / Offline (grey) status, roles, and one-click Private DM.
- **Admin-Only Room Deletion**: Only the room Admin/Creator can permanently delete a room, automatically removing it for all members.

### 2. Rich File Previews & Media Management
- **Instant Upload Progress**: Google Drive-style live gallery cards with local previews and real-time upload percentage (`0%–100%`).
- **Original Document & Media Previews**:
  - **Images**: Live canvas editor (draw, text, crop, filters, live collaborative cursors) & version history with revert.
  - **Videos**: Browser preview, playback speed (`0.5x–2x`), loop, and server-side FFmpeg trimming/compression + thumbnails.
  - **Audio**: Custom glassmorphism audio player with seek bar, `-10s/+10s`, speed (`0.75x–2x`), loop, and dedicated **Audio** filter tab.
  - **PDF**: Page-1 gallery thumbnail (`pdfjs-dist`) and embedded viewer.
  - **Word (`.docx`)**: Original page layout rendering (`docx-preview`).
  - **PowerPoint (`.pptx`)**: Original slide rendering (`pptx-preview`).
  - **Excel / CSV (`.xlsx`, `.csv`)**: Live scrollable spreadsheet grid preview (`read-excel-file`).
  - **Markdown (`.md`) & Code/Text**: VS Code-style rendered Markdown (`react-markdown` + `remark-gfm`) and syntax previews.
- **Smart Organization**: Folders/albums, smart media-specific tags (`#pdf`, `#word`, `#ppt`, `#excel`, `#audio`, `#video`, etc.), EXIF metadata, duplicate detection, and smart search.
- **Slideshow & Bulk ZIP**: Fullscreen slideshow with smart video auto-advance, speed (`3s/5s/8s`), shuffle, keyboard shortcuts, and filmstrip; ZIP download for all items, current folder, or selected items.

### 3. Real-Time Chat & WebRTC Voice/Video Calls
- **Group Chat & Private DMs**: Real-time Socket.IO messaging with typing indicators, single/double/blue read receipts, and Message Info (`Sent by` & `Read By` timestamps).
- **Rich Messaging**: Emoji picker, sticker packs, GIF search, voice messages, file/room-item attachments, `@mentions`, reactions, reply, forward, pin banner, star, and delete.
- **Floating Mini Chat & Media References**: Left-click any media card (or select multiple items) to open a compact bottom-right Mini Chat window with clickable media reference cards and a **Back to Chat** flow.
- **WebRTC Voice & Video Calls**:
  - 1-on-1 DM and multi-member mesh Group Voice/Video calls.
  - Live **Screen Sharing** with per-participant visibility toggles (`All` / `None` / individual chips).
  - Tap-to-swap main/PiP video tiles, Full/Mini screen mode, draggable & minimizable call overlay, and automatic call duration/missed logs in chat.

### 4. Storage, Themes & PWA
- **Dual Database Support**: Works with local SQLite (`node:sqlite`) out of the box or PostgreSQL (`DATABASE_URL`, e.g., Supabase Postgres) for persistent production state.
- **Dual File Storage**: Local disk (`server/uploads`) or S3-compatible cloud storage (Supabase Storage, Cloudflare R2, AWS S3) configurable from the Admin modal or environment variables.
- **PWA & Offline Queue**: Installable app (`manifest.webmanifest`) that queues uploads while offline and syncs when back online.
- **Multi-Theme UI**: Switchable themes including Studio Dark and light/custom themes.

---

## Tech Stack

- **Frontend**: React 19, TypeScript, Vite, Lucide Icons, Socket.IO Client, `pdfjs-dist`, `docx-preview`, `pptx-preview`, `read-excel-file`, `react-markdown`, `emoji-picker-react`
- **Backend**: Node.js, Express, Socket.IO, Multer, `archiver`, `exifr`, `jimp`, `ffmpeg-static`, `@aws-sdk/client-s3`, `pg` / `node:sqlite`

---

## Project Structure

```text
PicsRoom/
├── client/                  # React + Vite + TypeScript frontend
│   ├── public/              # PWA manifest and icons
│   └── src/
│       ├── components/      # Lobby, RoomWorkspace, ChatModal, MiniChatWidget, VoiceCallOverlay, FileThumbnail, etc.
│       └── lib/             # API client, Socket.IO client, smartTags, avatar, offlineQueue, theme
├── server/                  # Express + Socket.IO backend
│   ├── index.js             # REST API, Socket.IO signaling & room sync
│   ├── db.js                # SQLite & PostgreSQL schema + migrations
│   ├── storage.js           # Local & S3/R2/Supabase cloud storage adapter
│   └── smart.js             # Image/EXIF analysis & perceptual hashing
└── package.json             # Root scripts
```

---

## Local Development

### Prerequisites
- Node.js `v22+` (uses built-in `node:sqlite` when `DATABASE_URL` is not set)
- npm

### 1. Install Dependencies
```bash
npm install
npm --prefix client install
npm --prefix server install
```

### 2. Environment Variables (Optional for Local)
Create `server/.env` if you want PostgreSQL, S3 cloud storage, or Gemini auto-tagging:
```env
PORT=3001
DATABASE_URL=postgresql://user:password@host:5432/postgres
S3_ENDPOINT=https://<project-ref>.supabase.co/storage/v1/s3
S3_BUCKET=collabroom
S3_REGION=eu-west-1
S3_ACCESS_KEY_ID=your-access-key
S3_SECRET_ACCESS_KEY=your-secret-key
GEMINI_API_KEY=your-gemini-api-key
```
Without `DATABASE_URL` or `S3_*`, the app runs locally using SQLite (`server/data/picsroom.db`) and local disk (`server/uploads`).

### 3. Run Locally
```bash
# Build frontend & start server
npm --prefix client run build
npm --prefix server start
```
Or run client and server dev servers separately:
```bash
npm --prefix server run dev
npm --prefix client run dev
```

---

## Deployment (Render + Supabase)

1. Push the repository to GitHub.
2. Create a **Web Service** on Render:
   - **Build Command**: `npm install && npm --prefix client install && npm --prefix server install && npm --prefix client run build`
   - **Start Command**: `npm --prefix server start`
3. Add environment variables (`DATABASE_URL`, `S3_ENDPOINT`, `S3_BUCKET`, `S3_REGION`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `GEMINI_API_KEY`) in Render.
4. Enable Auto-Deploy on `main`.

