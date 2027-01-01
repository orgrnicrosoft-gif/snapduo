import { useRef, useState } from 'react';
import {
  Clock,
  Link2,
  Pencil,
  RotateCcw,
  Send,
  SmilePlus,
  Sparkles,
  Trash2,
  Type,
  Undo2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { CapturedDraft, Profile } from '../types';
import { DRAW_COLORS, MAX_CAPTION_LENGTH, SNAP_TIMERS } from '../lib/constants';
import { hasClickableUrl, isGifMedia, validateMediaFileSize } from '../lib/media';
import {
  DraggableSticker,
  StickerPickerDrawer,
  StickerTrashZone,
  createEmojiSticker,
  createPillSticker,
  drawStickersOnCanvas,
  useStageStickerPinch,
  type StickerItem,
} from './StickerTools';

interface Stroke {
  color: string;
  points: { x: number; y: number }[];
}

interface SnapEditorProps {
  draft: CapturedDraft;
  partner: Profile | null;
  defaultTarget?: 'snap' | 'story';
  initialCaption?: string;
  onReplaceDraft?: (file: File, caption: string) => void;
  onDiscard: () => void;
  onSendSnap: (blob: Blob, timer: number, caption: string) => Promise<void>;
  onPostStory: (blob: Blob, caption: string) => Promise<void>;
}

export function SnapEditor({
  draft,
  partner,
  defaultTarget = 'snap',
  initialCaption = '',
  onReplaceDraft,
  onDiscard,
  onSendSnap,
  onPostStory,
}: SnapEditorProps) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const captionInputRef = useRef<HTMLTextAreaElement | null>(null);
  const gifInputRef = useRef<HTMLInputElement | null>(null);

  const isGif = isGifMedia(draft.blob);
  const canBakeCanvas = draft.mediaType === 'photo' && !isGif;

  const [tool, setTool] = useState<'none' | 'draw' | 'caption' | 'stickers'>('none');
  const [drawColor, setDrawColor] = useState(DRAW_COLORS[2]);
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const [currentStroke, setCurrentStroke] = useState<Stroke | null>(null);
  const [stickers, setStickers] = useState<StickerItem[]>([]);
  const [activeStickerId, setActiveStickerId] = useState<string | null>(null);
  const [showDeleteId, setShowDeleteId] = useState<string | null>(null);
  const [dragTrashState, setDragTrashState] = useState<{ dragging: boolean; overTrash: boolean }>({
    dragging: false,
    overTrash: false,
  });
  const [caption, setCaption] = useState(initialCaption);
  const [muted, setMuted] = useState(true);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [mediaAspect, setMediaAspect] = useState<number>(draft.source === 'gallery' ? 1 : 9 / 16);
  const [timer, setTimer] = useState(5);
  const [showTimers, setShowTimers] = useState(false);
  const [busy, setBusy] = useState<'send' | 'story' | null>(null);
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

  const updateSticker = (id: string, patch: Partial<StickerItem>) => {
    setStickers((prev) => prev.map((it) => (it.id === id ? { ...it, ...patch } : it)));
  };

  const removeSticker = (id: string) => {
    setStickers((prev) => prev.filter((it) => it.id !== id));
    setActiveStickerId((cur) => (cur === id ? null : cur));
    setShowDeleteId((cur) => (cur === id ? null : cur));
    setDragTrashState({ dragging: false, overTrash: false });
  };

  const pinch = useStageStickerPinch(
    stageRef,
    stickers,
    activeStickerId,
    canBakeCanvas && tool !== 'draw',
    updateSticker,
    setActiveStickerId
  );

  const handlePointerDown = (e: React.PointerEvent) => {
    setShowDeleteId(null);
    if (tool !== 'draw' || !canBakeCanvas) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const pt = getRelPoint(e.clientX, e.clientY);
    setCurrentStroke({ color: drawColor, points: [pt] });
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (tool === 'draw' && currentStroke && canBakeCanvas) {
      const pt = getRelPoint(e.clientX, e.clientY);
      setCurrentStroke((prev) => (prev ? { ...prev, points: [...prev.points, pt] } : null));
    }
  };

  const handlePointerUp = () => {
    if (currentStroke && currentStroke.points.length > 0) {
      setStrokes((prev) => [...prev, currentStroke]);
    }
    setCurrentStroke(null);
  };

  const hasEdits = strokes.length > 0 || stickers.length > 0 || caption.trim().length > 0;
  const hasLink = hasClickableUrl(caption);

  const clearEdits = () => {
    setStrokes([]);
    setStickers([]);
    setActiveStickerId(null);
    setShowDeleteId(null);
    setDragTrashState({ dragging: false, overTrash: false });
    setCaption('');
    setTool('none');
    showToast('Edits cleared');
  };

  /**
   * Bakes freehand drawings and stickers onto static photo images.
   * - Videos & animated GIFs return their original blob untouched to preserve animation/playback.
   * - Captions are NEVER baked into image pixels so hyperlinks stay clickable on all viewers!
   */
  const bakeFinalBlob = async (): Promise<Blob> => {
    if (!canBakeCanvas) {
      return draft.blob;
    }

    // If no drawings or stickers were added, preserve original static image bytes (PNG/WebP/JPG)
    if (strokes.length === 0 && stickers.length === 0) {
      return draft.blob;
    }

    const img = new Image();
    img.src = draft.previewUrl;
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('Image load failed'));
    });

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

    // Draw emoji & pill stickers
    if (stickers.length > 0) {
      drawStickersOnCanvas(ctx, stickers, outW, outH);
    }

    return new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('Could not export snap'))),
        'image/jpeg',
        0.92
      );
    });
  };

  const handleAction = async (kind: 'send' | 'story') => {
    setBusy(kind);
    try {
      const blob = await bakeFinalBlob();
      if (kind === 'send') {
        await onSendSnap(blob, timer, caption.trim());
      } else {
        await onPostStory(blob, caption.trim());
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Action failed');
    } finally {
      setBusy(null);
    }
  };

  const toPolyline = (pts: { x: number; y: number }[]) => pts.map((p) => `${p.x},${p.y}`).join(' ');

  const handleGifFile = (file: File | null | undefined) => {
    if (!file || !onReplaceDraft) return;
    const sizeErr = validateMediaFileSize(file);
    if (sizeErr) {
      showToast(sizeErr);
      return;
    }
    onReplaceDraft(file, caption);
  };

  const handleCaptionPaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    if (!onReplaceDraft) return;
    const items = e.clipboardData?.items;
    if (!items) return;
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (item.kind === 'file' && item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) {
          e.preventDefault();
          handleGifFile(file);
          return;
        }
      }
    }
  };

  const openCaptionTool = () => {
    setTool('caption');
    window.setTimeout(() => captionInputRef.current?.focus(), 40);
  };

  return (
    <div className="relative flex-1 bg-black flex flex-col overflow-hidden">
      {/* Stage */}
      <div className="relative flex-1 bg-black flex items-center justify-center overflow-hidden [container-type:size]">
        <div
          ref={stageRef}
          className={`relative overflow-hidden ${tool === 'draw' && canBakeCanvas ? 'touch-none cursor-crosshair' : ''}`}
          style={{
            width: `min(100cqw, calc(100cqh * ${mediaAspect}))`,
            height: `min(100cqh, calc(100cqw / ${mediaAspect}))`,
          }}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onTouchStart={pinch.onStageTouchStart}
          onTouchMove={pinch.onStageTouchMove}
          onTouchEnd={pinch.onStageTouchEnd}
          onTouchCancel={pinch.onStageTouchEnd}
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

          {/* Freehand SVG overlay (static photos only) */}
          {canBakeCanvas && (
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
          )}

          {/* Draggable / pinch-zoom / rotate stickers (static photos only) */}
          {canBakeCanvas &&
            stickers.map((s) => (
              <DraggableSticker
                key={s.id}
                sticker={s}
                showDelete={showDeleteId === s.id}
                stageRef={stageRef}
                onTapToggle={() => {
                  setActiveStickerId(s.id);
                  setShowDeleteId((cur) => (cur === s.id ? null : s.id));
                }}
                onDragStateChange={(dragging, overTrash) => {
                  if (dragging) {
                    setActiveStickerId(s.id);
                    setShowDeleteId(null);
                  }
                  setDragTrashState({ dragging, overTrash });
                }}
                onChange={(patch) => updateSticker(s.id, patch)}
                onRemove={() => removeSticker(s.id)}
              />
            ))}

          {/* Drag-to-trash zone while moving a sticker */}
          {canBakeCanvas && (
            <StickerTrashZone visible={dragTrashState.dragging} active={dragTrashState.overTrash} />
          )}
        </div>

        {/* GIF badge */}
        {isGif && (
          <div className="absolute top-[calc(var(--safe-top)+66px)] left-4 px-2.5 py-1 rounded-full bg-black/70 border border-[#FFFC00]/50 text-[#FFFC00] text-[10px] font-black tracking-wider z-20 pointer-events-none">
            ANIMATED GIF
          </div>
        )}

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
              onClick={() => (tool === 'caption' ? setTool('none') : openCaptionTool())}
              className={`flex flex-col items-center ${tool === 'caption' ? 'text-[#FFFC00]' : 'text-white'}`}
              aria-label="Add caption"
            >
              <Type className="w-5 h-5" />
              <span className="text-[9px] font-bold leading-none mt-0.5">Text</span>
            </button>
            <button
              type="button"
              onClick={() => setTool(tool === 'stickers' ? 'none' : 'stickers')}
              className={`flex flex-col items-center ${tool === 'stickers' ? 'text-[#FFFC00]' : 'text-white'}`}
              aria-label="Stickers"
            >
              <SmilePlus className="w-5 h-5" />
              <span className="text-[9px] font-bold leading-none mt-0.5">Sticker</span>
            </button>
            {canBakeCanvas && (
              <button
                type="button"
                onClick={() => setTool(tool === 'draw' ? 'none' : 'draw')}
                className={`flex flex-col items-center ${tool === 'draw' ? 'text-[#FFFC00]' : 'text-white'}`}
                aria-label="Draw"
              >
                <Pencil className="w-5 h-5" />
              </button>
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
                className="text-red-400 active:scale-90 transition flex flex-col items-center"
                aria-label="Clear edits"
                title="Clear edits"
              >
                <RotateCcw className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        {/* Draw Color Palette */}
        {tool === 'draw' && canBakeCanvas && (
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

        {/* Sticker Picker Drawer */}
        {tool === 'stickers' && (
          <StickerPickerDrawer
            mode={canBakeCanvas ? 'canvas' : 'caption-emoji'}
            onPickEmoji={(emoji) => {
              if (canBakeCanvas) {
                const st = createEmojiSticker(emoji);
                setStickers((prev) => [...prev, st]);
                setActiveStickerId(st.id);
                setShowDeleteId(null);
                setTool('none');
              } else {
                setCaption((prev) => (prev + emoji).slice(0, MAX_CAPTION_LENGTH));
              }
            }}
            onPickPill={
              canBakeCanvas
                ? (label, bg, color) => {
                    const st = createPillSticker(label, bg, color);
                    setStickers((prev) => [...prev, st]);
                    setActiveStickerId(st.id);
                    setShowDeleteId(null);
                    setTool('none');
                  }
                : undefined
            }
            onClose={() => setTool('none')}
          />
        )}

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

        {/* Discard confirmation modal */}
        {confirmDiscard && (
          <div className="absolute inset-0 bg-black/65 backdrop-blur-xs flex items-center justify-center p-6 z-40 animate-pop-in">
            <div className="w-full max-w-[280px] bg-zinc-950 border border-zinc-800 rounded-3xl p-5 text-center shadow-2xl">
              <p className="text-base font-black text-white">Discard snap?</p>
              <p className="text-xs text-zinc-400 mt-1">Your text, stickers, and drawings will be lost.</p>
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

      {/* WhatsApp-Status-style Live Caption Bar (700 chars + clickable links) */}
      <div className="shrink-0 bg-zinc-950/95 border-t border-white/10 px-3 pt-2 pb-1.5">
        <div className="flex items-end gap-2 bg-zinc-900 border border-zinc-800 rounded-2xl px-3 py-1.5">
          <textarea
            ref={captionInputRef}
            rows={1}
            placeholder="Add a caption or paste a link..."
            value={caption}
            onChange={(e) => {
              setCaption(e.target.value.slice(0, MAX_CAPTION_LENGTH));
              e.target.style.height = 'auto';
              e.target.style.height = `${Math.min(e.target.scrollHeight, 120)}px`;
            }}
            onPaste={handleCaptionPaste}
            onFocus={(e) => {
              setTool('caption');
              e.target.style.height = 'auto';
              e.target.style.height = `${Math.min(e.target.scrollHeight, 120)}px`;
            }}
            onBlur={() => {
              if (tool === 'caption') setTool('none');
            }}
            maxLength={MAX_CAPTION_LENGTH}
            className="flex-1 bg-transparent text-white text-sm leading-snug placeholder:text-zinc-500 outline-none resize-none max-h-[120px] overflow-y-auto no-scrollbar py-1"
          />
          {onReplaceDraft && (
            <button
              type="button"
              onPointerDown={(e) => e.preventDefault()}
              onClick={() => gifInputRef.current?.click()}
              className="px-2 py-1 rounded-lg bg-zinc-800 border border-[#FFFC00]/45 text-[#FFFC00] text-[10px] font-black tracking-wider shrink-0 active:scale-90 transition mb-0.5"
              aria-label="Upload GIF"
              title="Upload GIF directly"
            >
              GIF
            </button>
          )}
          {caption && (
            <button
              type="button"
              onPointerDown={(e) => e.preventDefault()}
              onClick={() => {
                setCaption('');
                if (captionInputRef.current) captionInputRef.current.style.height = 'auto';
              }}
              className="text-zinc-500 hover:text-white p-1 shrink-0"
              aria-label="Clear caption"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          )}
        </div>
        {(caption.length > 0 || tool === 'caption') && (
          <div className="flex items-center justify-between px-1.5 pt-1 text-[10px]">
            <span className="inline-flex items-center gap-1 font-bold text-[#FFFC00]">
              {hasLink ? (
                <>
                  <Link2 className="w-3 h-3" /> Link will be clickable when viewed
                </>
              ) : (
                <span className="text-zinc-500 font-medium">Paste a URL to make it clickable</span>
              )}
            </span>
            <span
              className={`font-bold ${
                caption.length >= 680 ? 'text-red-400' : 'text-zinc-500'
              }`}
            >
              {caption.length}/{MAX_CAPTION_LENGTH}
            </span>
          </div>
        )}
        <input
          ref={gifInputRef}
          type="file"
          accept="image/gif,image/webp,.gif"
          className="hidden"
          onChange={(e) => {
            handleGifFile(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
      </div>

      {/* Bottom Action Bar */}
      <div className="shrink-0 bg-zinc-950 px-4 pt-2 pb-[calc(var(--safe-bottom)+14px)] flex items-center justify-between gap-2.5">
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
