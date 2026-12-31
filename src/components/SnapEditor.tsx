import { useRef, useState } from 'react';
import {
  Bookmark,
  Clock,
  GripHorizontal,
  Maximize2,
  Minimize2,
  Pencil,
  RotateCcw,
  Send,
  Smile,
  Sparkles,
  Trash2,
  Type,
  Undo2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { CapturedDraft, Profile } from '../types';
import { DRAW_COLORS, SNAP_TIMERS, STICKER_EMOJIS } from '../lib/constants';

interface StickerItem {
  id: string;
  emoji: string;
  x: number; // percent 0-100
  y: number;
}

interface Stroke {
  color: string;
  points: { x: number; y: number }[];
}

interface SnapEditorProps {
  draft: CapturedDraft;
  partner: Profile | null;
  defaultTarget?: 'snap' | 'story';
  onDiscard: () => void;
  onSendSnap: (blob: Blob, timer: number, caption: string) => Promise<void>;
  onPostStory: (blob: Blob, caption: string) => Promise<void>;
  onSaveMemory: (blob: Blob, caption: string) => Promise<void>;
}

export function SnapEditor({
  draft,
  partner,
  defaultTarget = 'snap',
  onDiscard,
  onSendSnap,
  onPostStory,
  onSaveMemory,
}: SnapEditorProps) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);

  const [tool, setTool] = useState<'none' | 'draw' | 'caption' | 'stickers'>('none');
  const [drawColor, setDrawColor] = useState(DRAW_COLORS[2]);
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const [currentStroke, setCurrentStroke] = useState<Stroke | null>(null);
  const [caption, setCaption] = useState('');
  const [captionY, setCaptionY] = useState(62);
  const [stickers, setStickers] = useState<StickerItem[]>([]);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [draggingCaption, setDraggingCaption] = useState(false);
  const [fitMode, setFitMode] = useState<'contain' | 'cover'>('contain');
  const [muted, setMuted] = useState(true);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [mediaAspect, setMediaAspect] = useState<number>(draft.source === 'gallery' ? 1 : 9 / 16);
  const [timer, setTimer] = useState(5);
  const [showTimers, setShowTimers] = useState(false);
  const [busy, setBusy] = useState<'send' | 'story' | 'save' | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 1800);
  };

  const getRelPoint = (clientX: number, clientY: number) => {
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect) return { x: 50, y: 50 };
    return {
      x: Math.max(0, Math.min(100, ((clientX - rect.left) / rect.width) * 100)),
      y: Math.max(0, Math.min(100, ((clientY - rect.top) / rect.height) * 100)),
    };
  };

  const handlePointerDown = (e: React.PointerEvent) => {
    if (tool !== 'draw') return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const pt = getRelPoint(e.clientX, e.clientY);
    setCurrentStroke({ color: drawColor, points: [pt] });
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (tool === 'draw' && currentStroke) {
      const pt = getRelPoint(e.clientX, e.clientY);
      setCurrentStroke((prev) => (prev ? { ...prev, points: [...prev.points, pt] } : null));
    } else if (draggingId) {
      const pt = getRelPoint(e.clientX, e.clientY);
      setStickers((prev) =>
        prev.map((s) => (s.id === draggingId ? { ...s, x: pt.x, y: pt.y } : s))
      );
    } else if (draggingCaption) {
      const pt = getRelPoint(e.clientX, e.clientY);
      setCaptionY(Math.max(16, Math.min(82, pt.y)));
    }
  };

  const handlePointerUp = () => {
    if (currentStroke && currentStroke.points.length > 0) {
      setStrokes((prev) => [...prev, currentStroke]);
    }
    setCurrentStroke(null);
    setDraggingId(null);
    setDraggingCaption(false);
  };

  const hasEdits = strokes.length > 0 || stickers.length > 0 || caption.trim().length > 0;

  const clearEdits = () => {
    setStrokes([]);
    setStickers([]);
    setCaption('');
    setTool('none');
    showToast('Edits cleared');
  };

  const addSticker = (emoji: string) => {
    setStickers((prev) => [
      ...prev,
      { id: `${Date.now()}-${Math.random()}`, emoji, x: 40 + Math.random() * 20, y: 38 + Math.random() * 20 },
    ]);
    setTool('none');
  };

  const bakeFinalBlob = async (): Promise<Blob> => {
    if (draft.mediaType === 'video') {
      // Video keeps raw blob + caption metadata
      return draft.blob;
    }

    const img = new Image();
    img.src = draft.previewUrl;
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('Image load failed'));
    });

    const stageRect = stageRef.current?.getBoundingClientRect();
    const outW = img.naturalWidth || 1080;
    const outH = img.naturalHeight || 1920;
    const canvas = document.createElement('canvas');
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(img, 0, 0, outW, outH);

    // Draw freehand strokes
    for (const stroke of strokes) {
      if (stroke.points.length < 2) continue;
      ctx.beginPath();
      ctx.strokeStyle = stroke.color;
      ctx.lineWidth = Math.max(6, outW * 0.012);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      stroke.points.forEach((p, idx) => {
        const px = (p.x / 100) * outW;
        const py = (p.y / 100) * outH;
        if (idx === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.stroke();
    }

    // Draw emoji stickers
    const stickerPx = Math.round(outW * 0.14);
    ctx.font = `${stickerPx}px serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const s of stickers) {
      ctx.fillText(s.emoji, (s.x / 100) * outW, (s.y / 100) * outH);
    }

    // Draw classic Snapchat translucent caption bar with newline + word wrapping so long text never clips
    if (caption.trim()) {
      let fontSize = Math.max(24, Math.round((stageRect ? 18 / stageRect.height : 0.025) * outH));
      const maxWidth = outW * 0.88;
      const maxBlockH = outH * 0.72;

      const wrapText = (size: number) => {
        ctx.font = `600 ${size}px -apple-system, BlinkMacSystemFont, sans-serif`;
        const wrapped: string[] = [];
        for (const paragraph of caption.trim().split(/\r?\n/)) {
          const words = paragraph.split(/\s+/).filter(Boolean);
          if (words.length === 0) {
            wrapped.push('');
            continue;
          }
          let line = '';
          for (const word of words) {
            const test = line ? `${line} ${word}` : word;
            if (ctx.measureText(test).width > maxWidth && line) {
              wrapped.push(line);
              line = word;
            } else {
              line = test;
            }
          }
          if (line) wrapped.push(line);
        }
        return wrapped;
      };

      let lines = wrapText(fontSize);
      while (fontSize > 16 && lines.length * fontSize * 1.3 + Math.max(18, fontSize * 0.55) * 2 > maxBlockH) {
        fontSize -= 2;
        lines = wrapText(fontSize);
      }

      const lineHeight = fontSize * 1.3;
      const padY = Math.max(18, fontSize * 0.55);
      const barH = Math.max(54, lines.length * lineHeight + padY * 2);
      const rawCy = (captionY / 100) * outH;
      const cy = Math.max(barH / 2 + 12, Math.min(outH - barH / 2 - 12, rawCy));
      ctx.fillStyle = 'rgba(0,0,0,0.58)';
      ctx.fillRect(0, cy - barH / 2, outW, barH);
      ctx.fillStyle = '#FFFFFF';
      ctx.font = `600 ${fontSize}px -apple-system, BlinkMacSystemFont, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const startY = cy - ((lines.length - 1) * lineHeight) / 2;
      lines.forEach((l, i) => {
        ctx.fillText(l, outW / 2, startY + i * lineHeight, maxWidth);
      });
    }

    return new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('Could not export snap'))),
        'image/jpeg',
        0.9
      );
    });
  };

  const handleAction = async (kind: 'send' | 'story' | 'save') => {
    setBusy(kind);
    try {
      const blob = await bakeFinalBlob();
      if (kind === 'send') {
        await onSendSnap(blob, timer, caption.trim());
      } else if (kind === 'story') {
        await onPostStory(blob, caption.trim());
      } else {
        await onSaveMemory(blob, caption.trim());
        showToast('Saved to Memories!');
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Action failed');
    } finally {
      setBusy(null);
    }
  };

  const toPolyline = (pts: { x: number; y: number }[]) => pts.map((p) => `${p.x},${p.y}`).join(' ');

  return (
    <div className="relative flex-1 bg-black flex flex-col overflow-hidden">
      {/* Stage */}
      <div className="relative flex-1 bg-black flex items-center justify-center overflow-hidden [container-type:size]">
        {/* Snug media frame: exact 9:16 for camera snaps, exact original aspect ratio for gallery uploads */}
        <div
          ref={stageRef}
          className={`relative overflow-hidden ${tool === 'draw' ? 'touch-none cursor-crosshair' : ''}`}
          style={{
            width:
              fitMode === 'cover'
                ? '100%'
                : `min(100cqw, calc(100cqh * ${mediaAspect}))`,
            height:
              fitMode === 'cover'
                ? '100%'
                : `min(100cqh, calc(100cqw / ${mediaAspect}))`,
          }}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
        >
          {draft.mediaType === 'video' ? (
            <video
              src={draft.previewUrl}
              autoPlay
              loop
              playsInline
              muted={muted}
              onLoadedMetadata={(e) => {
                const v = e.currentTarget;
                if (v.videoWidth && v.videoHeight) {
                  setMediaAspect(v.videoWidth / v.videoHeight);
                }
              }}
              className="w-full h-full object-cover"
            />
          ) : (
            <img
              src={draft.previewUrl}
              alt="snap preview"
              onLoad={(e) => {
                const im = e.currentTarget;
                if (im.naturalWidth && im.naturalHeight) {
                  setMediaAspect(im.naturalWidth / im.naturalHeight);
                }
              }}
              className="w-full h-full object-cover pointer-events-none"
            />
          )}

          {/* Freehand SVG overlay */}
          <svg
            ref={svgRef}
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            className="absolute inset-0 w-full h-full pointer-events-none"
          >
            {[...strokes, ...(currentStroke ? [currentStroke] : [])].map((s, idx) => (
              <polyline
                key={idx}
                fill="none"
                stroke={s.color}
                strokeWidth="1.2"
                strokeLinecap="round"
                strokeLinejoin="round"
                points={toPolyline(s.points)}
              />
            ))}
          </svg>

          {/* Draggable Stickers */}
          {stickers.map((s) => (
            <button
              key={s.id}
              type="button"
              onPointerDown={(e) => {
                if (tool === 'draw') return;
                e.stopPropagation();
                setDraggingId(s.id);
              }}
              onDoubleClick={() => setStickers((prev) => prev.filter((item) => item.id !== s.id))}
              className="absolute -translate-x-1/2 -translate-y-1/2 text-5xl drop-shadow-xl touch-none select-none"
              style={{ left: `${s.x}%`, top: `${s.y}%` }}
              title="Drag to move · Double-tap to remove"
            >
              {s.emoji}
            </button>
          ))}

          {/* Classic Translucent Caption Bar (drag grip to reposition) */}
          {(caption || tool === 'caption') && (
            <div
              className="absolute inset-x-0 -translate-y-1/2 bg-black/60 backdrop-blur-xs py-2 px-3 flex items-center gap-2 z-10"
              style={{ top: `${captionY}%` }}
            >
              <button
                type="button"
                onPointerDown={(e) => {
                  if (tool === 'draw') return;
                  e.stopPropagation();
                  setDraggingCaption(true);
                }}
                className="text-white/60 touch-none cursor-grab active:cursor-grabbing shrink-0 p-1"
                aria-label="Drag caption position"
                title="Drag up or down"
              >
                <GripHorizontal className="w-4 h-4" />
              </button>
              <div className="w-full min-w-0 flex flex-col items-center">
                <textarea
                  rows={1}
                  placeholder="Add text to your snap..."
                  value={caption}
                  onChange={(e) => {
                    setCaption(e.target.value);
                    e.target.style.height = 'auto';
                    e.target.style.height = `${Math.min(e.target.scrollHeight, 220)}px`;
                  }}
                  onFocus={(e) => {
                    e.target.style.height = 'auto';
                    e.target.style.height = `${Math.min(e.target.scrollHeight, 220)}px`;
                  }}
                  onBlur={() => {
                    if (tool === 'caption') setTool('none');
                  }}
                  autoFocus={tool === 'caption'}
                  maxLength={700}
                  className="w-full bg-transparent text-white text-center text-base leading-snug font-semibold placeholder:text-white/50 outline-none resize-none max-h-[220px] overflow-y-auto no-scrollbar"
                />
                {(tool === 'caption' || caption.length > 550) && (
                  <span
                    className={`text-[10px] font-bold mt-0.5 ${
                      caption.length >= 680 ? 'text-red-400' : 'text-white/55'
                    }`}
                  >
                    {caption.length}/700
                  </span>
                )}
              </div>
              {caption && (
                <button
                  type="button"
                  onPointerDown={(e) => e.preventDefault()}
                  onClick={() => setCaption('')}
                  className="text-white/60 shrink-0 p-1"
                  aria-label="Clear caption"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              )}
            </div>
          )}
        </div>

        {/* Top Bar */}
        <div className="absolute top-0 inset-x-0 pt-[calc(var(--safe-top)+12px)] px-4 flex items-start justify-between z-20">
          <button
            type="button"
            onClick={() => {
              if (hasEdits) setConfirmDiscard(true);
              else onDiscard();
            }}
            className="w-10 h-10 rounded-full bg-black/45 backdrop-blur-md flex items-center justify-center text-white active:scale-90 transition"
            aria-label="Discard"
          >
            <X className="w-6 h-6" />
          </button>

          <div className="flex flex-col gap-2.5 bg-black/40 backdrop-blur-md p-2 rounded-full">
            <button
              type="button"
              onClick={() => setTool(tool === 'caption' ? 'none' : 'caption')}
              className={`flex flex-col items-center ${tool === 'caption' ? 'text-[#FFFC00]' : 'text-white'}`}
              aria-label="Add text"
            >
              <Type className="w-5 h-5" />
              <span className="text-[9px] font-bold leading-none mt-0.5">Text</span>
            </button>
            {draft.mediaType === 'photo' && (
              <>
                <button
                  type="button"
                  onClick={() => setTool(tool === 'draw' ? 'none' : 'draw')}
                  className={tool === 'draw' ? 'text-[#FFFC00]' : 'text-white'}
                  aria-label="Draw"
                >
                  <Pencil className="w-5 h-5" />
                </button>
                <button
                  type="button"
                  onClick={() => setTool(tool === 'stickers' ? 'none' : 'stickers')}
                  className={tool === 'stickers' ? 'text-[#FFFC00]' : 'text-white'}
                  aria-label="Stickers"
                >
                  <Smile className="w-5 h-5" />
                </button>
              </>
            )}
            {draft.mediaType === 'video' && (
              <button
                type="button"
                onClick={() => setMuted((m) => !m)}
                className={muted ? 'text-zinc-300' : 'text-[#FFFC00]'}
                aria-label={muted ? 'Unmute preview' : 'Mute preview'}
              >
                {muted ? <VolumeX className="w-5 h-5" /> : <Volume2 className="w-5 h-5" />}
              </button>
            )}
            <button
              type="button"
              onClick={() => setFitMode((m) => (m === 'contain' ? 'cover' : 'contain'))}
              className="text-white"
              aria-label={fitMode === 'cover' ? 'Fit full frame' : 'Fill screen'}
              title={fitMode === 'cover' ? 'Fit full frame' : 'Fill screen'}
            >
              {fitMode === 'cover' ? <Minimize2 className="w-5 h-5" /> : <Maximize2 className="w-5 h-5" />}
            </button>
            <button
              type="button"
              onClick={() => setShowTimers((v) => !v)}
              className="relative text-white flex flex-col items-center"
              aria-label="Snap timer"
            >
              <Clock className="w-5 h-5" />
              <span className="text-[9px] font-black text-[#FFFC00] leading-none mt-0.5">
                {timer === 0 ? '∞' : `${timer}s`}
              </span>
            </button>
            {hasEdits && (
              <button
                type="button"
                onClick={clearEdits}
                className="text-red-400 active:scale-90 transition"
                aria-label="Clear edits"
                title="Clear edits"
              >
                <RotateCcw className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        {/* Draw Color Palette */}
        {tool === 'draw' && (
          <div className="absolute top-[calc(var(--safe-top)+68px)] left-4 flex flex-col gap-2 bg-black/50 backdrop-blur-md p-2 rounded-full z-20">
            {DRAW_COLORS.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setDrawColor(c)}
                className={`w-6 h-6 rounded-full border-2 transition ${
                  drawColor === c ? 'border-white scale-115' : 'border-transparent'
                }`}
                style={{ backgroundColor: c }}
              />
            ))}
            {strokes.length > 0 && (
              <button
                type="button"
                onClick={() => setStrokes((prev) => prev.slice(0, -1))}
                className="w-6 h-6 rounded-full bg-white/15 flex items-center justify-center text-white"
                aria-label="Undo"
              >
                <Undo2 className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        )}

        {/* Removed rotated range slider; caption bar is now directly draggable */}

        {/* Timer Selector Popover */}
        {showTimers && (
          <div className="absolute bottom-4 left-1/2 -translate-x-1/2 bg-zinc-950/92 border border-white/15 backdrop-blur-md px-3 py-2 rounded-2xl flex items-center gap-2 z-30 animate-pop-in">
            {SNAP_TIMERS.map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => {
                  setTimer(t);
                  setShowTimers(false);
                }}
                className={`w-9 h-9 rounded-full text-xs font-extrabold transition ${
                  timer === t ? 'bg-[#FFFC00] text-black' : 'bg-white/10 text-white'
                }`}
              >
                {t === 0 ? '∞' : `${t}s`}
              </button>
            ))}
          </div>
        )}

        {/* Sticker Picker Drawer */}
        {tool === 'stickers' && (
          <div className="absolute inset-x-0 bottom-0 bg-zinc-950/92 backdrop-blur-xl rounded-t-3xl p-4 border-t border-white/10 z-30 animate-slide-up">
            <div className="flex items-center justify-between mb-3">
              <span className="text-xs font-bold uppercase tracking-wider text-zinc-400">Stickers</span>
              <button type="button" onClick={() => setTool('none')} className="text-zinc-400">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="grid grid-cols-8 gap-2 max-h-48 overflow-y-auto no-scrollbar">
              {STICKER_EMOJIS.map((em) => (
                <button
                  key={em}
                  type="button"
                  onClick={() => addSticker(em)}
                  className="text-2xl p-1 rounded-lg hover:bg-white/10 active:scale-90 transition"
                >
                  {em}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Discard confirmation modal */}
        {confirmDiscard && (
          <div className="absolute inset-0 bg-black/65 backdrop-blur-xs flex items-center justify-center p-6 z-40 animate-pop-in">
            <div className="w-full max-w-[280px] bg-zinc-950 border border-zinc-800 rounded-3xl p-5 text-center shadow-2xl">
              <p className="text-base font-black text-white">Discard snap?</p>
              <p className="text-xs text-zinc-400 mt-1">Your text, drawings, and stickers will be lost.</p>
              <div className="flex gap-2 mt-4">
                <button
                  type="button"
                  onClick={() => setConfirmDiscard(false)}
                  className="flex-1 py-2.5 rounded-full bg-zinc-900 border border-zinc-800 text-xs font-bold text-white active:scale-95 transition"
                >
                  Keep editing
                </button>
                <button
                  type="button"
                  onClick={onDiscard}
                  className="flex-1 py-2.5 rounded-full bg-red-600 text-xs font-extrabold text-white active:scale-95 transition"
                >
                  Discard
                </button>
              </div>
            </div>
          </div>
        )}

        {toast && (
          <div className="absolute top-20 left-1/2 -translate-x-1/2 px-4 py-2 rounded-full bg-black/85 border border-white/15 text-xs font-bold text-[#FFFC00] z-40 animate-pop-in">
            {toast}
          </div>
        )}
      </div>

      {/* Bottom Action Bar */}
      <div className="shrink-0 bg-zinc-950 px-4 pt-3 pb-[calc(var(--safe-bottom)+14px)] flex items-center justify-between gap-2.5 border-t border-white/10">
        <button
          type="button"
          onClick={() => handleAction('save')}
          disabled={busy !== null}
          className="flex flex-col items-center gap-0.5 px-3 py-1.5 rounded-xl bg-zinc-900 text-white active:scale-95 transition disabled:opacity-50"
        >
          <Bookmark className="w-5 h-5" />
          <span className="text-[10px] font-bold">{busy === 'save' ? 'Saving' : 'Save'}</span>
        </button>

        {defaultTarget === 'story' ? (
          <>
            <button
              type="button"
              onClick={() => handleAction('send')}
              disabled={busy !== null || !partner}
              className="flex flex-col items-center gap-0.5 px-3 py-1.5 rounded-xl bg-zinc-900 text-[#FFFC00] active:scale-95 transition disabled:opacity-50"
            >
              <Send className="w-5 h-5" />
              <span className="text-[10px] font-bold">{busy === 'send' ? 'Sending' : 'Snap'}</span>
            </button>

            <button
              type="button"
              onClick={() => handleAction('story')}
              disabled={busy !== null}
              className="flex-1 flex items-center justify-center gap-2 py-3 rounded-full bg-[#9B51E0] text-white font-extrabold text-sm shadow-lg active:scale-[0.98] transition disabled:opacity-50"
            >
              <Sparkles className="w-4 h-4" />
              {busy === 'story' ? 'Posting Story...' : 'Post to My Story'}
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              onClick={() => handleAction('story')}
              disabled={busy !== null}
              className="flex flex-col items-center gap-0.5 px-3 py-1.5 rounded-xl bg-zinc-900 text-[#9B51E0] active:scale-95 transition disabled:opacity-50"
            >
              <Sparkles className="w-5 h-5" />
              <span className="text-[10px] font-bold">{busy === 'story' ? 'Posting' : 'Story'}</span>
            </button>

            <button
              type="button"
              onClick={() => handleAction('send')}
              disabled={busy !== null || !partner}
              className="flex-1 flex items-center justify-center gap-2 py-3 rounded-full bg-[#FFFC00] text-black font-extrabold text-sm shadow-lg active:scale-[0.98] transition disabled:opacity-50"
            >
              <Send className="w-4 h-4 fill-black" />
              {busy === 'send'
                ? 'Sending...'
                : partner
                ? `Send to ${partner.display_name}`
                : 'Waiting for sister'}
            </button>
          </>
        )}
      </div>
    </div>
  );
}
