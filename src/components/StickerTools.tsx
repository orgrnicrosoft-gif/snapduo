import { useEffect, useRef, useState } from 'react';
import { Plus, Search, Trash2, X } from 'lucide-react';
import { PILL_STICKERS } from '../lib/constants';
import { generateId, triggerHaptic, validateMediaFileSize } from '../lib/media';

const KLIPY_API_KEY = (import.meta.env.VITE_KLIPY_API_KEY as string | undefined)?.trim() || '';
const GIPHY_API_KEY = (import.meta.env.VITE_GIPHY_API_KEY as string | undefined)?.trim() || '';
const GIF_PROVIDER: 'klipy' | 'giphy' | null = KLIPY_API_KEY
  ? 'klipy'
  : GIPHY_API_KEY
  ? 'giphy'
  : null;

interface GifSearchItem {
  id: string;
  title: string;
  previewUrl: string;
  fullUrl: string;
}

interface KlipyMediaVariant {
  url?: string;
}

interface KlipyApiResponse {
  result?: boolean;
  data?:
    | {
        data?: Array<{
          id?: string | number;
          title?: string;
          file?: {
            xs?: { gif?: KlipyMediaVariant; webp?: KlipyMediaVariant };
            sm?: { gif?: KlipyMediaVariant; webp?: KlipyMediaVariant };
            md?: { gif?: KlipyMediaVariant; webp?: KlipyMediaVariant };
            hd?: { gif?: KlipyMediaVariant; webp?: KlipyMediaVariant };
          };
        }>;
      }
    | Array<{
        id?: string | number;
        title?: string;
        file?: {
          xs?: { gif?: KlipyMediaVariant; webp?: KlipyMediaVariant };
          sm?: { gif?: KlipyMediaVariant; webp?: KlipyMediaVariant };
          md?: { gif?: KlipyMediaVariant; webp?: KlipyMediaVariant };
          hd?: { gif?: KlipyMediaVariant; webp?: KlipyMediaVariant };
        };
      }>;
  message?: string;
}

interface GiphyApiResponse {
  data?: Array<{
    id?: string;
    title?: string;
    images?: {
      fixed_width_small?: { url?: string };
      fixed_height_small?: { url?: string };
      fixed_width?: { url?: string };
      downsized?: { url?: string };
      original?: { url?: string };
    };
  }>;
  meta?: { status?: number; msg?: string };
}

let cachedTrendingGifs: GifSearchItem[] | null = null;

export interface StickerItem {
  id: string;
  kind: 'emoji' | 'pill';
  content: string;
  bg?: string;
  color?: string;
  x: number; // 0..100 %
  y: number; // 0..100 %
  scale: number; // 0.35..5.0
  rotation: number; // degrees
}

export const MIN_STICKER_SCALE = 0.35;
export const MAX_STICKER_SCALE = 5.0;
export const TRASH_ZONE_Y_PERCENT = 83;

const RECENT_STICKERS_KEY = 'duosnap_recent_stickers_v1';

export function loadRecentStickers(): string[] {
  try {
    const raw = localStorage.getItem(RECENT_STICKERS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x) => typeof x === 'string' && x.trim()).slice(0, 12) : [];
  } catch {
    return [];
  }
}

export function saveRecentSticker(content: string): void {
  const clean = content.trim();
  if (!clean) return;
  try {
    const next = [clean, ...loadRecentStickers().filter((x) => x !== clean)].slice(0, 12);
    localStorage.setItem(RECENT_STICKERS_KEY, JSON.stringify(next));
  } catch {
    // ignore storage errors
  }
}

export function createEmojiSticker(content: string): StickerItem {
  return {
    id: generateId(),
    kind: 'emoji',
    content: content.trim(),
    x: 42 + Math.random() * 16,
    y: 34 + Math.random() * 16,
    scale: 1,
    rotation: 0,
  };
}

export function createPillSticker(label: string, bg: string, color: string): StickerItem {
  return {
    id: generateId(),
    kind: 'pill',
    content: label,
    bg,
    color,
    x: 50,
    y: 26 + Math.random() * 14,
    scale: 1,
    rotation: 0,
  };
}

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

export function drawStickersOnCanvas(
  ctx: CanvasRenderingContext2D,
  stickers: StickerItem[],
  outW: number,
  outH: number
) {
  for (const s of stickers) {
    const cx = (s.x / 100) * outW;
    const cy = (s.y / 100) * outH;
    const rotRad = ((s.rotation || 0) * Math.PI) / 180;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(rotRad);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    if (s.kind === 'emoji') {
      const size = Math.round(outW * 0.16 * s.scale);
      ctx.font = `${size}px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif`;
      ctx.shadowColor = 'rgba(0,0,0,0.32)';
      ctx.shadowBlur = Math.max(4, outW * 0.01);
      ctx.fillText(s.content, 0, 0);
    } else {
      const fontSize = Math.round(outW * 0.044 * s.scale);
      ctx.font = `800 ${fontSize}px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
      const metrics = ctx.measureText(s.content);
      const padX = Math.round(fontSize * 0.72);
      const padY = Math.round(fontSize * 0.42);
      const w = metrics.width + padX * 2;
      const h = fontSize + padY * 2;

      ctx.shadowColor = 'rgba(0,0,0,0.35)';
      ctx.shadowBlur = Math.max(6, outW * 0.014);
      ctx.fillStyle = s.bg || '#FFFC00';
      roundRectPath(ctx, -w / 2, -h / 2, w, h, h / 2);
      ctx.fill();

      ctx.shadowBlur = 0;
      ctx.fillStyle = s.color || '#000000';
      ctx.fillText(s.content, 0, 1);
    }

    ctx.restore();
  }
}

function getTouchMetrics(t1: React.Touch | Touch, t2: React.Touch | Touch) {
  const dx = t2.clientX - t1.clientX;
  const dy = t2.clientY - t1.clientY;
  return {
    dist: Math.hypot(dx, dy) || 1,
    angle: (Math.atan2(dy, dx) * 180) / Math.PI,
    midX: (t1.clientX + t2.clientX) / 2,
    midY: (t1.clientY + t2.clientY) / 2,
  };
}

function isInTrashZone(yPercent: number, xPercent: number): boolean {
  return yPercent >= TRASH_ZONE_Y_PERCENT && xPercent >= 32 && xPercent <= 68;
}

/**
 * Shared stage-level gesture handler so two-finger pinch-to-zoom & rotate works
 * effortlessly even when fingers land around (not strictly inside) a small sticker.
 */
export function useStageStickerPinch(
  stageRef: React.RefObject<HTMLDivElement | null>,
  stickers: StickerItem[],
  activeStickerId: string | null,
  enabled: boolean,
  onUpdate: (id: string, patch: Partial<StickerItem>) => void,
  onSelect: (id: string) => void
) {
  const pinchRef = useRef<{
    id: string;
    startDist: number;
    startAngle: number;
    startScale: number;
    startRotation: number;
    startMidX: number;
    startMidY: number;
    startX: number;
    startY: number;
  } | null>(null);

  const onStageTouchStart = (e: React.TouchEvent) => {
    if (!enabled || e.touches.length !== 2 || stickers.length === 0) return;
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect) return;

    const target =
      (activeStickerId ? stickers.find((s) => s.id === activeStickerId) : null) ||
      stickers[stickers.length - 1];
    if (!target) return;

    const m = getTouchMetrics(e.touches[0], e.touches[1]);
    pinchRef.current = {
      id: target.id,
      startDist: m.dist,
      startAngle: m.angle,
      startScale: target.scale,
      startRotation: target.rotation || 0,
      startMidX: m.midX,
      startMidY: m.midY,
      startX: target.x,
      startY: target.y,
    };
    onSelect(target.id);
  };

  const onStageTouchMove = (e: React.TouchEvent) => {
    const p = pinchRef.current;
    if (!enabled || !p || e.touches.length !== 2) return;
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect) return;

    e.preventDefault();
    const m = getTouchMetrics(e.touches[0], e.touches[1]);
    const scaleRatio = m.dist / p.startDist;
    const nextScale = Math.max(
      MIN_STICKER_SCALE,
      Math.min(MAX_STICKER_SCALE, Number((p.startScale * scaleRatio).toFixed(3)))
    );
    const deltaAngle = m.angle - p.startAngle;
    const nextRotation = Number((p.startRotation + deltaAngle).toFixed(1));
    const dxPct = ((m.midX - p.startMidX) / rect.width) * 100;
    const dyPct = ((m.midY - p.startMidY) / rect.height) * 100;

    onUpdate(p.id, {
      scale: nextScale,
      rotation: nextRotation,
      x: Math.max(4, Math.min(96, p.startX + dxPct)),
      y: Math.max(4, Math.min(96, p.startY + dyPct)),
    });
  };

  const onStageTouchEnd = (e: React.TouchEvent) => {
    if (e.touches.length < 2) {
      pinchRef.current = null;
    }
  };

  return {
    onStageTouchStart,
    onStageTouchMove,
    onStageTouchEnd,
    isPinching: () => pinchRef.current !== null,
  };
}

interface DraggableStickerProps {
  sticker: StickerItem;
  showDelete: boolean;
  stageRef: React.RefObject<HTMLDivElement | null>;
  onTapToggle: () => void;
  onDragStateChange: (dragging: boolean, overTrash: boolean) => void;
  onChange: (patch: Partial<StickerItem>) => void;
  onRemove: () => void;
}

export function DraggableSticker({
  sticker,
  showDelete,
  stageRef,
  onTapToggle,
  onDragStateChange,
  onChange,
  onRemove,
}: DraggableStickerProps) {
  const dragRef = useRef<{
    pointerId: number;
    dx: number;
    dy: number;
    startClientX: number;
    startClientY: number;
    moved: boolean;
    wasOverTrash: boolean;
  } | null>(null);
  const activeTouchesRef = useRef(0);

  return (
    <div
      style={{
        left: `${sticker.x}%`,
        top: `${sticker.y}%`,
        transform: `translate(-50%, -50%) rotate(${sticker.rotation || 0}deg) scale(${sticker.scale})`,
      }}
      onTouchStart={(e) => {
        activeTouchesRef.current = e.touches.length;
        // Let two-finger pinch bubble cleanly to stage pinch handler
        if (e.touches.length >= 2) {
          dragRef.current = null;
          onDragStateChange(false, false);
        }
      }}
      onTouchEnd={(e) => {
        activeTouchesRef.current = e.touches.length;
      }}
      onPointerDown={(e) => {
        if (e.pointerType === 'touch' && activeTouchesRef.current >= 2) return;
        e.stopPropagation();
        const rect = stageRef.current?.getBoundingClientRect();
        if (!rect) return;
        const px = ((e.clientX - rect.left) / rect.width) * 100;
        const py = ((e.clientY - rect.top) / rect.height) * 100;
        dragRef.current = {
          pointerId: e.pointerId,
          dx: sticker.x - px,
          dy: sticker.y - py,
          startClientX: e.clientX,
          startClientY: e.clientY,
          moved: false,
          wasOverTrash: false,
        };
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // ignore
        }
      }}
      onPointerMove={(e) => {
        const d = dragRef.current;
        if (!d || d.pointerId !== e.pointerId) return;
        if (e.pointerType === 'touch' && activeTouchesRef.current >= 2) {
          dragRef.current = null;
          onDragStateChange(false, false);
          return;
        }
        e.stopPropagation();
        const distMoved = Math.hypot(e.clientX - d.startClientX, e.clientY - d.startClientY);
        if (!d.moved && distMoved > 5) {
          d.moved = true;
        }
        if (!d.moved) return;

        const rect = stageRef.current?.getBoundingClientRect();
        if (!rect) return;
        const px = ((e.clientX - rect.left) / rect.width) * 100;
        const py = ((e.clientY - rect.top) / rect.height) * 100;
        const nx = Math.max(4, Math.min(96, px + d.dx));
        const ny = Math.max(4, Math.min(96, py + d.dy));
        const overTrash = isInTrashZone(ny, nx);

        if (overTrash !== d.wasOverTrash) {
          d.wasOverTrash = overTrash;
          if (overTrash) triggerHaptic(14);
        }

        onDragStateChange(true, overTrash);
        onChange({ x: nx, y: ny });
      }}
      onPointerUp={(e) => {
        const d = dragRef.current;
        if (!d || d.pointerId !== e.pointerId) return;
        e.stopPropagation();
        dragRef.current = null;
        onDragStateChange(false, false);
        if (d.moved && d.wasOverTrash) {
          triggerHaptic([12, 24]);
          onRemove();
          return;
        }
        if (!d.moved) {
          onTapToggle();
        }
      }}
      onPointerCancel={() => {
        dragRef.current = null;
        onDragStateChange(false, false);
      }}
      onWheel={(e) => {
        e.stopPropagation();
        const factor = e.deltaY < 0 ? 1.08 : 0.92;
        onChange({
          scale: Math.max(
            MIN_STICKER_SCALE,
            Math.min(MAX_STICKER_SCALE, Number((sticker.scale * factor).toFixed(3)))
          ),
        });
      }}
      className="absolute select-none touch-none cursor-grab active:cursor-grabbing z-15"
    >
      {sticker.kind === 'emoji' ? (
        <span
          className="block text-5xl leading-none drop-shadow-lg whitespace-nowrap"
          style={{
            fontFamily: '"Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif',
          }}
        >
          {sticker.content}
        </span>
      ) : (
        <span
          className="inline-block px-3.5 py-1.5 rounded-full text-sm font-extrabold whitespace-nowrap shadow-xl"
          style={{ backgroundColor: sticker.bg || '#FFFC00', color: sticker.color || '#000000' }}
        >
          {sticker.content}
        </span>
      )}

      {/* Clean small floating X button only when tapped — no selection ring or +/- buttons */}
      {showDelete && (
        <button
          type="button"
          onPointerDown={(e) => e.stopPropagation()}
          onTouchStart={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            triggerHaptic(10);
            onRemove();
          }}
          style={{
            transform: `translate(-50%, 0) rotate(${-(sticker.rotation || 0)}deg) scale(${1 / Math.max(0.7, sticker.scale)})`,
          }}
          className="absolute -top-8 left-1/2 w-7 h-7 rounded-full bg-red-600 text-white border border-white/60 shadow-xl flex items-center justify-center active:scale-90 transition"
          aria-label="Delete sticker"
        >
          <X className="w-4 h-4 stroke-[2.5]" />
        </button>
      )}
    </div>
  );
}

export function StickerTrashZone({ visible, active }: { visible: boolean; active: boolean }) {
  if (!visible) return null;
  return (
    <div
      className={`pointer-events-none absolute bottom-5 left-1/2 -translate-x-1/2 z-30 flex flex-col items-center gap-1 transition-all duration-150 ${
        active ? 'scale-115' : 'scale-100'
      }`}
    >
      <div
        className={`w-14 h-14 rounded-full flex items-center justify-center border-2 shadow-2xl backdrop-blur-md transition-colors ${
          active
            ? 'bg-red-600 border-white text-white'
            : 'bg-black/65 border-white/40 text-white/90'
        }`}
      >
        <Trash2 className="w-6 h-6" />
      </div>
      <span className={`text-[10px] font-extrabold drop-shadow ${active ? 'text-red-300' : 'text-white/80'}`}>
        {active ? 'Release to delete' : 'Drag here to remove'}
      </span>
    </div>
  );
}

interface StickerPickerDrawerProps {
  mode: 'canvas' | 'caption-emoji';
  onPickEmoji: (emoji: string) => void;
  onPickPill?: (label: string, bg: string, color: string) => void;
  onPickGif?: (file: File) => void;
  onClose: () => void;
}

export function StickerPickerDrawer({
  mode,
  onPickEmoji,
  onPickPill,
  onPickGif,
  onClose,
}: StickerPickerDrawerProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const gifSearchRef = useRef<HTMLInputElement | null>(null);
  const showGifsTab = Boolean(onPickGif);
  const [tab, setTab] = useState<'emoji' | 'gifs' | 'pills'>('emoji');
  const [emojiText, setEmojiText] = useState('');
  const [recent, setRecent] = useState<string[]>(() => loadRecentStickers());
  const [gifQuery, setGifQuery] = useState('');
  const [gifs, setGifs] = useState<GifSearchItem[]>(() => cachedTrendingGifs || []);
  const [gifLoading, setGifLoading] = useState(false);
  const [gifPickingId, setGifPickingId] = useState<string | null>(null);
  const [gifError, setGifError] = useState<string | null>(null);

  useEffect(() => {
    if (tab === 'emoji') {
      const t = window.setTimeout(() => inputRef.current?.focus(), 60);
      return () => window.clearTimeout(t);
    }
    if (tab === 'gifs') {
      const t = window.setTimeout(() => gifSearchRef.current?.focus(), 60);
      return () => window.clearTimeout(t);
    }
  }, [tab]);

  useEffect(() => {
    if (tab !== 'gifs' || !showGifsTab) return;
    if (!GIF_PROVIDER) {
      setGifError('GIF API key missing. Add VITE_KLIPY_API_KEY in GitHub Secrets and re-run deploy.');
      return;
    }
    const q = gifQuery.trim();
    if (!q && cachedTrendingGifs && cachedTrendingGifs.length > 0) {
      setGifs(cachedTrendingGifs);
      setGifError(null);
      return;
    }

    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setGifLoading(true);
      setGifError(null);
      try {
        let items: GifSearchItem[] = [];

        if (GIF_PROVIDER === 'klipy') {
          const endpoint = q
            ? `https://api.klipy.com/api/v1/${encodeURIComponent(KLIPY_API_KEY)}/gifs/search?q=${encodeURIComponent(q)}&per_page=18`
            : `https://api.klipy.com/api/v1/${encodeURIComponent(KLIPY_API_KEY)}/gifs/trending?per_page=18`;
          const res = await fetch(endpoint);
          const json = (await res.json()) as KlipyApiResponse;
          if (cancelled) return;
          if (!res.ok || json.result === false) {
            if (res.status === 429) throw new Error('KLIPY rate limit reached. Try again in a minute.');
            if (res.status === 401 || res.status === 403) throw new Error('Invalid KLIPY API key.');
            throw new Error(json.message || `KLIPY error (${res.status})`);
          }
          const rawArr = Array.isArray(json.data)
            ? json.data
            : Array.isArray(json.data?.data)
            ? json.data.data
            : [];
          items = rawArr
            .map((g) => {
              const previewUrl =
                g.file?.sm?.gif?.url ||
                g.file?.xs?.gif?.url ||
                g.file?.sm?.webp?.url ||
                g.file?.md?.gif?.url ||
                '';
              const fullUrl =
                g.file?.md?.gif?.url ||
                g.file?.hd?.gif?.url ||
                g.file?.sm?.gif?.url ||
                previewUrl;
              return g.id !== undefined && previewUrl && fullUrl
                ? { id: String(g.id), title: g.title || 'GIF', previewUrl, fullUrl }
                : null;
            })
            .filter((x): x is GifSearchItem => Boolean(x));
        } else {
          const endpoint = q
            ? `https://api.giphy.com/v1/gifs/search?api_key=${encodeURIComponent(GIPHY_API_KEY)}&q=${encodeURIComponent(q)}&limit=18&rating=pg-13`
            : `https://api.giphy.com/v1/gifs/trending?api_key=${encodeURIComponent(GIPHY_API_KEY)}&limit=18&rating=pg-13`;
          const res = await fetch(endpoint);
          const json = (await res.json()) as GiphyApiResponse;
          if (cancelled) return;
          if (!res.ok) {
            if (res.status === 429) throw new Error('GIPHY rate limit reached. Try again in a minute.');
            if (res.status === 401 || res.status === 403) throw new Error('Invalid GIPHY API key.');
            throw new Error(json.meta?.msg || `GIPHY error (${res.status})`);
          }
          items = (json.data || [])
            .map((g) => {
              const previewUrl =
                g.images?.fixed_width_small?.url ||
                g.images?.fixed_height_small?.url ||
                g.images?.fixed_width?.url ||
                '';
              const fullUrl =
                g.images?.downsized?.url ||
                g.images?.fixed_width?.url ||
                g.images?.original?.url ||
                previewUrl;
              return g.id && previewUrl && fullUrl
                ? { id: g.id, title: g.title || 'GIF', previewUrl, fullUrl }
                : null;
            })
            .filter((x): x is GifSearchItem => Boolean(x));
        }

        if (!q) cachedTrendingGifs = items;
        setGifs(items);
      } catch (err) {
        if (!cancelled) {
          setGifError(err instanceof Error ? err.message : 'Could not load GIFs');
        }
      } finally {
        if (!cancelled) setGifLoading(false);
      }
    }, q ? 400 : 0);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [tab, gifQuery, showGifsTab]);

  const selectGif = async (item: GifSearchItem) => {
    if (!onPickGif || gifPickingId) return;
    setGifPickingId(item.id);
    setGifError(null);
    try {
      const res = await fetch(item.fullUrl);
      if (!res.ok) throw new Error(`Could not download GIF (${res.status})`);
      const blob = await res.blob();
      const sizeErr = validateMediaFileSize(blob);
      if (sizeErr) throw new Error(sizeErr);
      const file = new File([blob], `${GIF_PROVIDER || 'gif'}-${item.id}.gif`, { type: 'image/gif' });
      triggerHaptic(8);
      onPickGif(file);
    } catch (err) {
      setGifError(err instanceof Error ? err.message : 'Could not attach GIF');
    } finally {
      setGifPickingId(null);
    }
  };

  const nowTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const nowDate = new Date().toLocaleDateString([], { month: 'short', day: 'numeric' });

  const dynamicPills = [
    { id: 'time', label: `🕐 ${nowTime}`, bg: '#FFFFFF', color: '#000000' },
    { id: 'date', label: `📅 ${nowDate}`, bg: '#075E54', color: '#FFFFFF' },
    ...PILL_STICKERS,
  ];

  const submitEmoji = (value?: string) => {
    const clean = (value ?? emojiText).trim();
    if (!clean) return;
    saveRecentSticker(clean);
    setRecent(loadRecentStickers());
    setEmojiText('');
    onPickEmoji(clean);
  };

  return (
    <div
      onPointerDown={(e) => e.stopPropagation()}
      onTouchStart={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      className="absolute inset-x-3 bottom-3 z-35 bg-zinc-950/95 border border-white/15 backdrop-blur-lg rounded-3xl p-3.5 shadow-2xl animate-pop-in"
    >
      <div className="flex items-center justify-between mb-3 px-0.5">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setTab('emoji')}
            className={`px-3 py-1 rounded-full text-xs font-extrabold transition ${
              tab === 'emoji' ? 'bg-[#FFFC00] text-black' : 'bg-zinc-900 text-zinc-300'
            }`}
          >
            Emoji
          </button>
          {showGifsTab && (
            <button
              type="button"
              onClick={() => setTab('gifs')}
              className={`px-3 py-1 rounded-full text-xs font-extrabold transition ${
                tab === 'gifs' ? 'bg-[#FFFC00] text-black' : 'bg-zinc-900 text-zinc-300'
              }`}
            >
              GIFs
            </button>
          )}
          {mode === 'canvas' && onPickPill && (
            <button
              type="button"
              onClick={() => setTab('pills')}
              className={`px-3 py-1 rounded-full text-xs font-extrabold transition ${
                tab === 'pills' ? 'bg-[#FFFC00] text-black' : 'bg-zinc-900 text-zinc-300'
              }`}
            >
              Tags
            </button>
          )}
        </div>
        <button
          type="button"
          onClick={onClose}
          className="w-7 h-7 rounded-full bg-zinc-900 flex items-center justify-center text-zinc-300"
          aria-label="Close stickers"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {tab === 'gifs' && showGifsTab ? (
        <div className="space-y-2.5">
          <div className="flex items-center gap-2 bg-zinc-900 border border-zinc-700 focus-within:border-[#FFFC00] rounded-2xl px-3 py-2">
            <Search className="w-4 h-4 text-zinc-400 shrink-0" />
            <input
              ref={gifSearchRef}
              type="text"
              value={gifQuery}
              onChange={(e) => setGifQuery(e.target.value)}
              placeholder={GIF_PROVIDER === 'klipy' ? 'Search KLIPY GIFs...' : 'Search GIFs...'}
              className="w-full bg-transparent text-xs text-white placeholder:text-zinc-500 outline-none"
            />
            {gifQuery && (
              <button
                type="button"
                onClick={() => setGifQuery('')}
                className="text-zinc-500 hover:text-white"
                aria-label="Clear GIF search"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {gifError && (
            <p className="text-[11px] font-bold text-red-400 px-1">{gifError}</p>
          )}

          {gifLoading ? (
            <div className="h-44 flex items-center justify-center">
              <div className="w-6 h-6 border-2 border-[#FFFC00] border-t-transparent rounded-full animate-spin" />
            </div>
          ) : gifs.length === 0 ? (
            <div className="h-32 flex items-center justify-center text-xs text-zinc-400">
              {gifError ? 'Unable to load GIFs' : 'No GIFs found'}
            </div>
          ) : (
            <div className="grid grid-cols-3 gap-1.5 max-h-48 overflow-y-auto no-scrollbar">
              {gifs.map((g) => (
                <button
                  key={g.id}
                  type="button"
                  disabled={gifPickingId !== null}
                  onClick={() => selectGif(g)}
                  className="relative aspect-square rounded-xl overflow-hidden bg-zinc-900 active:scale-95 transition disabled:opacity-60"
                  title={g.title}
                >
                  <img
                    src={g.previewUrl}
                    alt={g.title}
                    loading="lazy"
                    className="w-full h-full object-cover"
                  />
                  {gifPickingId === g.id && (
                    <div className="absolute inset-0 bg-black/60 flex items-center justify-center">
                      <div className="w-5 h-5 border-2 border-[#FFFC00] border-t-transparent rounded-full animate-spin" />
                    </div>
                  )}
                </button>
              ))}
            </div>
          )}

          <p className="text-[9px] font-bold tracking-wider uppercase text-zinc-500 text-right px-1">
            {GIF_PROVIDER === 'giphy' ? 'Powered by GIPHY' : 'Powered by KLIPY'}
          </p>
        </div>
      ) : tab === 'emoji' || mode === 'caption-emoji' ? (
        <div className="space-y-3">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              submitEmoji();
            }}
            className="flex items-center gap-2"
          >
            <input
              ref={inputRef}
              type="text"
              value={emojiText}
              onChange={(e) => setEmojiText(e.target.value)}
              placeholder="Open 😊 on your keyboard..."
              maxLength={24}
              autoComplete="off"
              className="flex-1 bg-zinc-900 border border-zinc-700 focus:border-[#FFFC00] rounded-2xl px-3.5 py-2.5 text-2xl text-white placeholder:text-xs placeholder:text-zinc-500 outline-none"
              style={{
                fontFamily: '"Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif',
              }}
            />
            <button
              type="submit"
              disabled={!emojiText.trim()}
              className="h-12 px-4 rounded-2xl bg-[#FFFC00] text-black text-xs font-extrabold flex items-center gap-1 active:scale-95 transition disabled:opacity-40 shrink-0"
            >
              <Plus className="w-4 h-4 stroke-[2.5]" />
              Add
            </button>
          </form>

          <p className="text-[11px] text-zinc-400 px-1 leading-snug">
            {mode === 'caption-emoji'
              ? 'Use Google Keyboard (Gboard) to add any emoji to your caption — keeps GIF / video animated.'
              : 'Pick any emoji from Google Keyboard (Gboard), tap Add, then drag & pinch with 2 fingers to zoom or rotate.'}
          </p>

          {recent.length > 0 && (
            <div>
              <p className="text-[10px] font-bold uppercase tracking-wider text-zinc-500 px-1 mb-1.5">
                Recent
              </p>
              <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto no-scrollbar">
                {recent.map((em) => (
                  <button
                    key={em}
                    type="button"
                    onClick={() => submitEmoji(em)}
                    className="min-w-10 h-10 px-2 rounded-xl bg-zinc-900 border border-zinc-800 hover:bg-zinc-800 flex items-center justify-center text-2xl active:scale-90 transition"
                    style={{
                      fontFamily: '"Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif',
                    }}
                  >
                    {em}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="flex flex-wrap gap-2 max-h-44 overflow-y-auto no-scrollbar py-1">
          {dynamicPills.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => onPickPill?.(p.label, p.bg, p.color)}
              className="px-3.5 py-1.5 rounded-full text-xs font-extrabold shadow active:scale-95 transition"
              style={{ backgroundColor: p.bg, color: p.color }}
            >
              {p.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
