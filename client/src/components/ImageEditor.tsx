import { useEffect, useRef, useState } from 'react';
import {
  Check,
  CopyPlus,
  Crop,
  FlipHorizontal,
  FlipVertical,
  Paintbrush,
  RotateCcw,
  RotateCw,
  Square,
  Undo2,
  Users,
} from 'lucide-react';
import { getSocket } from '../lib/socket';
import type { RoomItem } from '../types';

interface ImageEditorProps {
  item: RoomItem;
  roomCode: string;
  memberName: string;
  readOnly?: boolean;
  saving: boolean;
  onSaveReplace: (blob: Blob, filename: string) => void;
  onSaveCopy: (blob: Blob, filename: string) => void;
}

type ToolMode = 'view' | 'pen' | 'rect' | 'crop';

interface Stroke {
  kind: 'pen' | 'rect';
  color: string;
  size: number;
  points: Array<{ x: number; y: number }>;
}

interface RemoteCursor {
  socketId: string;
  x: number; // normalized 0..1
  y: number;
  memberName: string;
  color: string;
}

export function ImageEditor({
  item,
  roomCode,
  memberName,
  readOnly = false,
  saving,
  onSaveReplace,
  onSaveCopy,
}: ImageEditorProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);

  const [loaded, setLoaded] = useState(false);
  const [rotation, setRotation] = useState(0);
  const [flipH, setFlipH] = useState(false);
  const [flipV, setFlipV] = useState(false);
  const [brightness, setBrightness] = useState(100);
  const [contrast, setContrast] = useState(100);
  const [saturate, setSaturate] = useState(100);
  const [grayscale, setGrayscale] = useState(0);

  const [tool, setTool] = useState<ToolMode>('view');
  const [color, setColor] = useState('#ef4444');
  const [brushSize, setBrushSize] = useState(5);
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const [remoteActiveStrokes, setRemoteActiveStrokes] = useState<Record<string, Stroke>>({});
  const [remoteCursors, setRemoteCursors] = useState<Record<string, RemoteCursor>>({});
  const [cropRect, setCropRect] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const [appliedCrop, setAppliedCrop] = useState<{ x: number; y: number; w: number; h: number } | null>(null);

  const drawingRef = useRef(false);
  const activeStrokeRef = useRef<Stroke | null>(null);
  const cropStartRef = useRef<{ x: number; y: number } | null>(null);
  const lastCursorEmitRef = useRef(0);
  const lastStrokeEmitRef = useRef(0);

  useEffect(() => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      imgRef.current = img;
      setLoaded(true);
    };
    img.src = `${item.url}?v=${item.updated_at}`;
  }, [item.url, item.updated_at]);

  // Live collaborative cursors & strokes via Socket.IO
  useEffect(() => {
    const socket = getSocket();
    socket.emit('collab:join', { roomCode, itemId: item.id });

    const onCursor = (payload: RemoteCursor) => {
      setRemoteCursors((prev) => ({ ...prev, [payload.socketId]: payload }));
    };
    const onCursorLeave = ({ socketId }: { socketId: string }) => {
      setRemoteCursors((prev) => {
        const next = { ...prev };
        delete next[socketId];
        return next;
      });
      setRemoteActiveStrokes((prev) => {
        if (!prev[socketId]) return prev;
        const next = { ...prev };
        delete next[socketId];
        return next;
      });
    };
    const onRemoteStrokeProgress = ({ socketId, stroke }: { socketId: string; stroke: Stroke }) => {
      setRemoteActiveStrokes((prev) => ({ ...prev, [socketId]: stroke }));
    };
    const onRemoteStroke = ({ socketId, stroke }: { socketId: string; stroke: Stroke }) => {
      setRemoteActiveStrokes((prev) => {
        if (!prev[socketId]) return prev;
        const next = { ...prev };
        delete next[socketId];
        return next;
      });
      setStrokes((prev) => [...prev, stroke]);
    };

    socket.on('collab:cursor', onCursor);
    socket.on('collab:cursor_leave', onCursorLeave);
    socket.on('collab:stroke_progress', onRemoteStrokeProgress);
    socket.on('collab:stroke', onRemoteStroke);

    return () => {
      socket.emit('collab:leave', { roomCode, itemId: item.id });
      socket.off('collab:cursor', onCursor);
      socket.off('collab:cursor_leave', onCursorLeave);
      socket.off('collab:stroke_progress', onRemoteStrokeProgress);
      socket.off('collab:stroke', onRemoteStroke);
    };
  }, [roomCode, item.id]);

  function renderCanvas() {
    const canvas = canvasRef.current;
    const img = imgRef.current;
    if (!canvas || !img) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const srcX = appliedCrop ? appliedCrop.x : 0;
    const srcY = appliedCrop ? appliedCrop.y : 0;
    const srcW = appliedCrop ? appliedCrop.w : img.naturalWidth;
    const srcH = appliedCrop ? appliedCrop.h : img.naturalHeight;

    const rotated90 = Math.abs(rotation % 180) === 90;
    const targetW = rotated90 ? srcH : srcW;
    const targetH = rotated90 ? srcW : srcH;

    canvas.width = targetW;
    canvas.height = targetH;

    ctx.save();
    ctx.clearRect(0, 0, targetW, targetH);
    ctx.filter = `brightness(${brightness}%) contrast(${contrast}%) saturate(${saturate}%) grayscale(${grayscale}%)`;
    ctx.translate(targetW / 2, targetH / 2);
    ctx.rotate((rotation * Math.PI) / 180);
    ctx.scale(flipH ? -1 : 1, flipV ? -1 : 1);
    ctx.drawImage(img, srcX, srcY, srcW, srcH, -srcW / 2, -srcH / 2, srcW, srcH);
    ctx.restore();

    const remoteInProgress = Object.values(remoteActiveStrokes);
    const allStrokes = [
      ...strokes,
      ...remoteInProgress,
      ...(activeStrokeRef.current ? [activeStrokeRef.current] : []),
    ];
    for (const s of allStrokes) {
      if (s.points.length === 0) continue;
      ctx.save();
      ctx.strokeStyle = s.color;
      ctx.lineWidth = s.size;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      if (s.kind === 'pen') {
        ctx.beginPath();
        ctx.moveTo(s.points[0].x, s.points[0].y);
        for (let i = 1; i < s.points.length; i++) {
          ctx.lineTo(s.points[i].x, s.points[i].y);
        }
        ctx.stroke();
      } else if (s.kind === 'rect' && s.points.length >= 2) {
        const p0 = s.points[0];
        const p1 = s.points[s.points.length - 1];
        ctx.strokeRect(p0.x, p0.y, p1.x - p0.x, p1.y - p0.y);
      }
      ctx.restore();
    }

    if (tool === 'crop' && cropRect && Math.abs(cropRect.w) > 4 && Math.abs(cropRect.h) > 4) {
      ctx.save();
      ctx.strokeStyle = '#6366f1';
      ctx.lineWidth = Math.max(2, targetW / 300);
      ctx.setLineDash([8, 6]);
      ctx.strokeRect(cropRect.x, cropRect.y, cropRect.w, cropRect.h);
      ctx.restore();
    }
  }

  useEffect(() => {
    if (loaded) renderCanvas();
  }, [
    loaded,
    rotation,
    flipH,
    flipV,
    brightness,
    contrast,
    saturate,
    grayscale,
    strokes,
    remoteActiveStrokes,
    tool,
    cropRect,
    appliedCrop,
  ]);

  function getCanvasCoords(e: React.PointerEvent<HTMLCanvasElement>) {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * canvas.width,
      y: ((e.clientY - rect.top) / rect.height) * canvas.height,
      normX: (e.clientX - rect.left) / rect.width,
      normY: (e.clientY - rect.top) / rect.height,
    };
  }

  function handlePointerDown(e: React.PointerEvent<HTMLCanvasElement>) {
    if (readOnly || tool === 'view') return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const pt = getCanvasCoords(e);
    drawingRef.current = true;

    if (tool === 'crop') {
      cropStartRef.current = { x: pt.x, y: pt.y };
      setCropRect({ x: pt.x, y: pt.y, w: 0, h: 0 });
    } else {
      activeStrokeRef.current = {
        kind: tool,
        color,
        size: Math.max(2, (brushSize * (canvasRef.current?.width || 800)) / 700),
        points: [{ x: pt.x, y: pt.y }],
      };
      renderCanvas();
    }
  }

  function handlePointerMove(e: React.PointerEvent<HTMLCanvasElement>) {
    const pt = getCanvasCoords(e);

    // Broadcast live collaborative cursor at ~60fps (volatile on server)
    const now = Date.now();
    if (now - lastCursorEmitRef.current > 16) {
      lastCursorEmitRef.current = now;
      getSocket().emit('collab:cursor', {
        roomCode,
        itemId: item.id,
        x: pt.normX,
        y: pt.normY,
        memberName,
        color,
      });
    }

    if (!drawingRef.current || readOnly) return;

    if (tool === 'crop' && cropStartRef.current) {
      setCropRect({
        x: cropStartRef.current.x,
        y: cropStartRef.current.y,
        w: pt.x - cropStartRef.current.x,
        h: pt.y - cropStartRef.current.y,
      });
    } else if (activeStrokeRef.current) {
      activeStrokeRef.current.points.push({ x: pt.x, y: pt.y });
      renderCanvas();
      if (now - lastStrokeEmitRef.current > 24) {
        lastStrokeEmitRef.current = now;
        getSocket().emit('collab:stroke_progress', {
          roomCode,
          itemId: item.id,
          stroke: activeStrokeRef.current,
        });
      }
    }
  }

  function handlePointerUp() {
    if (!drawingRef.current) return;
    drawingRef.current = false;

    if (tool !== 'crop' && activeStrokeRef.current) {
      const finished = activeStrokeRef.current;
      activeStrokeRef.current = null;
      setStrokes((prev) => [...prev, finished]);
      getSocket().emit('collab:stroke', {
        roomCode,
        itemId: item.id,
        stroke: finished,
        memberName,
      });
    }
  }

  function applyCropSelection() {
    if (!cropRect || !imgRef.current) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const nx = Math.max(0, Math.min(cropRect.x, cropRect.x + cropRect.w));
    const ny = Math.max(0, Math.min(cropRect.y, cropRect.y + cropRect.h));
    const nw = Math.min(canvas.width - nx, Math.abs(cropRect.w));
    const nh = Math.min(canvas.height - ny, Math.abs(cropRect.h));
    if (nw < 20 || nh < 20) return;

    const snapshot = new Image();
    snapshot.onload = () => {
      imgRef.current = snapshot;
      setAppliedCrop({ x: nx, y: ny, w: nw, h: nh });
      setRotation(0);
      setFlipH(false);
      setFlipV(false);
      setBrightness(100);
      setContrast(100);
      setSaturate(100);
      setGrayscale(0);
      setStrokes([]);
      setCropRect(null);
      setTool('view');
    };
    snapshot.src = canvas.toDataURL('image/png');
  }

  function exportBlob(cb: (blob: Blob) => void) {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.toBlob(
      (blob) => {
        if (blob) cb(blob);
      },
      'image/png',
      0.95
    );
  }

  const cursorList = Object.values(remoteCursors);

  return (
    <div className="editor-stage">
      <div className="canvas-wrap">
        <div style={{ position: 'relative', display: 'inline-flex', maxWidth: '100%', maxHeight: '58vh' }}>
          <canvas
            ref={canvasRef}
            style={{ cursor: readOnly || tool === 'view' ? 'default' : 'crosshair', touchAction: 'none' }}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
          />
          {cursorList.map((c) => (
            <div
              key={c.socketId}
              style={{
                position: 'absolute',
                left: `${Math.max(0, Math.min(1, c.x)) * 100}%`,
                top: `${Math.max(0, Math.min(1, c.y)) * 100}%`,
                transform: 'translate(-2px, -2px)',
                pointerEvents: 'none',
                zIndex: 5,
              }}
            >
              <div
                style={{
                  width: 10,
                  height: 10,
                  borderRadius: '50%',
                  background: c.color || '#22c55e',
                  border: '2px solid #fff',
                }}
              />
              <span
                style={{
                  display: 'inline-block',
                  marginTop: 2,
                  padding: '1px 6px',
                  borderRadius: 6,
                  background: c.color || '#22c55e',
                  color: '#fff',
                  fontSize: '0.68rem',
                  fontWeight: 600,
                  whiteSpace: 'nowrap',
                }}
              >
                {c.memberName}
              </span>
            </div>
          ))}
        </div>
      </div>

      {cursorList.length > 0 && (
        <div style={{ fontSize: '0.78rem', color: '#86efac', display: 'flex', alignItems: 'center', gap: 6 }}>
          <Users size={13} />
          Co-editing live with: {cursorList.map((c) => c.memberName).join(', ')}
        </div>
      )}

      {!readOnly && (
        <>
          <div className="editor-controls">
            <button type="button" className="btn btn-sm" onClick={() => setRotation((r) => (r - 90) % 360)} title="Rotate Left">
              <RotateCcw size={14} /> -90°
            </button>
            <button type="button" className="btn btn-sm" onClick={() => setRotation((r) => (r + 90) % 360)} title="Rotate Right">
              <RotateCw size={14} /> +90°
            </button>
            <button type="button" className="btn btn-sm" onClick={() => setFlipH((v) => !v)} title="Flip Horizontal">
              <FlipHorizontal size={14} />
            </button>
            <button type="button" className="btn btn-sm" onClick={() => setFlipV((v) => !v)} title="Flip Vertical">
              <FlipVertical size={14} />
            </button>

            <span style={{ width: 1, height: 20, background: 'var(--border)' }} />

            <button
              type="button"
              className={`btn btn-sm ${tool === 'pen' ? 'btn-primary' : ''}`}
              onClick={() => setTool(tool === 'pen' ? 'view' : 'pen')}
            >
              <Paintbrush size={14} /> Draw
            </button>
            <button
              type="button"
              className={`btn btn-sm ${tool === 'rect' ? 'btn-primary' : ''}`}
              onClick={() => setTool(tool === 'rect' ? 'view' : 'rect')}
            >
              <Square size={14} /> Box
            </button>
            <button
              type="button"
              className={`btn btn-sm ${tool === 'crop' ? 'btn-primary' : ''}`}
              onClick={() => {
                setCropRect(null);
                setTool(tool === 'crop' ? 'view' : 'crop');
              }}
            >
              <Crop size={14} /> Crop
            </button>

            {tool === 'crop' && cropRect && Math.abs(cropRect.w) > 20 && (
              <button type="button" className="btn btn-sm btn-primary" onClick={applyCropSelection}>
                <Check size={14} /> Apply Crop
              </button>
            )}

            {(tool === 'pen' || tool === 'rect') && (
              <>
                <input
                  type="color"
                  value={color}
                  onChange={(e) => setColor(e.target.value)}
                  title="Annotation color"
                  style={{ width: 28, height: 28, border: 'none', background: 'transparent', padding: 0 }}
                />
                <input
                  type="range"
                  min={2}
                  max={18}
                  value={brushSize}
                  onChange={(e) => setBrushSize(Number(e.target.value))}
                  title="Brush size"
                  style={{ width: 70 }}
                />
              </>
            )}

            {strokes.length > 0 && (
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setStrokes((s) => s.slice(0, -1))}
                title="Undo annotation"
              >
                <Undo2 size={14} /> Undo
              </button>
            )}
          </div>

          <div className="editor-controls" style={{ justifyContent: 'space-between' }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center', fontSize: '0.78rem' }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                Bright
                <input type="range" min={50} max={160} value={brightness} onChange={(e) => setBrightness(Number(e.target.value))} style={{ width: 70 }} />
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                Contrast
                <input type="range" min={50} max={160} value={contrast} onChange={(e) => setContrast(Number(e.target.value))} style={{ width: 70 }} />
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                Sat
                <input type="range" min={0} max={200} value={saturate} onChange={(e) => setSaturate(Number(e.target.value))} style={{ width: 70 }} />
              </label>
              <button
                type="button"
                className={`btn btn-sm ${grayscale === 100 ? 'btn-primary' : ''}`}
                onClick={() => setGrayscale((g) => (g === 100 ? 0 : 100))}
              >
                B&amp;W
              </button>
            </div>

            <div style={{ display: 'flex', gap: 8 }}>
              <button
                type="button"
                className="btn btn-sm"
                disabled={saving}
                onClick={() => exportBlob((blob) => onSaveCopy(blob, `${item.title.replace(/\.[^.]+$/, '')}-edited.png`))}
              >
                <CopyPlus size={14} /> Save Copy
              </button>
              <button
                type="button"
                className="btn btn-sm btn-primary"
                disabled={saving}
                onClick={() => exportBlob((blob) => onSaveReplace(blob, `${item.title.replace(/\.[^.]+$/, '')}.png`))}
              >
                <Check size={14} /> {saving ? 'Saving...' : 'Save to Room'}
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
