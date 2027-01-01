import { useRef, useState } from 'react';
import { Minus, Plus, Trash2, X } from 'lucide-react';
import { PILL_STICKERS, STICKER_EMOJIS } from '../lib/constants';
import { generateId } from '../lib/media';

export interface StickerItem {
  id: string;
  kind: 'emoji' | 'pill';
  content: string;
  bg?: string;
  color?: string;
  x: number; // 0..100 %
  y: number; // 0..100 %
  scale: number; // 0.6..2.4
}

export function createEmojiSticker(emoji: string): StickerItem {
  return {
    id: generateId(),
    kind: 'emoji',
    content: emoji,
    x: 35 + Math.random() * 30,
    y: 28 + Math.random() * 28,
    scale: 1,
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
    y: 24 + Math.random() * 20,
    scale: 1,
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
    ctx.save();
    ctx.translate(cx, cy);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    if (s.kind === 'emoji') {
      const size = Math.round(outW * 0.14 * s.scale);
      ctx.font = `${size}px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif`;
      ctx.shadowColor = 'rgba(0,0,0,0.35)';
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

interface DraggableStickerProps {
  sticker: StickerItem;
  selected: boolean;
  stageRef: React.RefObject<HTMLDivElement | null>;
  onSelect: () => void;
  onChange: (patch: Partial<StickerItem>) => void;
  onRemove: () => void;
}

export function DraggableSticker({
  sticker,
  selected,
  stageRef,
  onSelect,
  onChange,
  onRemove,
}: DraggableStickerProps) {
  const dragRef = useRef<{ dx: number; dy: number } | null>(null);

  return (
    <div
      style={{
        left: `${sticker.x}%`,
        top: `${sticker.y}%`,
        transform: `translate(-50%, -50%) scale(${sticker.scale})`,
      }}
      onPointerDown={(e) => {
        e.stopPropagation();
        onSelect();
        const rect = stageRef.current?.getBoundingClientRect();
        if (!rect) return;
        const px = ((e.clientX - rect.left) / rect.width) * 100;
        const py = ((e.clientY - rect.top) / rect.height) * 100;
        dragRef.current = { dx: sticker.x - px, dy: sticker.y - py };
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        if (!dragRef.current) return;
        e.stopPropagation();
        const rect = stageRef.current?.getBoundingClientRect();
        if (!rect) return;
        const px = ((e.clientX - rect.left) / rect.width) * 100;
        const py = ((e.clientY - rect.top) / rect.height) * 100;
        onChange({
          x: Math.max(8, Math.min(92, px + dragRef.current.dx)),
          y: Math.max(8, Math.min(88, py + dragRef.current.dy)),
        });
      }}
      onPointerUp={(e) => {
        e.stopPropagation();
        dragRef.current = null;
      }}
      onPointerCancel={() => {
        dragRef.current = null;
      }}
      className={`absolute select-none touch-none cursor-grab active:cursor-grabbing z-15 ${
        selected ? 'ring-2 ring-[#FFFC00] rounded-2xl' : ''
      }`}
    >
      {sticker.kind === 'emoji' ? (
        <span className="block text-5xl leading-none drop-shadow-lg px-1 py-0.5">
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

      {selected && (
        <div
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
          className="absolute -top-9 left-1/2 -translate-x-1/2 flex items-center gap-1 bg-zinc-950/90 border border-white/20 rounded-full px-1.5 py-1 shadow-xl"
        >
          <button
            type="button"
            onClick={() => onChange({ scale: Math.max(0.6, Number((sticker.scale - 0.15).toFixed(2))) })}
            className="w-5 h-5 rounded-full bg-white/15 flex items-center justify-center text-white"
            aria-label="Shrink sticker"
          >
            <Minus className="w-3 h-3" />
          </button>
          <button
            type="button"
            onClick={() => onChange({ scale: Math.min(2.4, Number((sticker.scale + 0.15).toFixed(2))) })}
            className="w-5 h-5 rounded-full bg-white/15 flex items-center justify-center text-white"
            aria-label="Enlarge sticker"
          >
            <Plus className="w-3 h-3" />
          </button>
          <button
            type="button"
            onClick={onRemove}
            className="w-5 h-5 rounded-full bg-red-600 flex items-center justify-center text-white"
            aria-label="Remove sticker"
          >
            <Trash2 className="w-3 h-3" />
          </button>
        </div>
      )}
    </div>
  );
}

interface StickerPickerDrawerProps {
  mode: 'canvas' | 'caption-emoji';
  onPickEmoji: (emoji: string) => void;
  onPickPill?: (label: string, bg: string, color: string) => void;
  onClose: () => void;
}

export function StickerPickerDrawer({
  mode,
  onPickEmoji,
  onPickPill,
  onClose,
}: StickerPickerDrawerProps) {
  const [tab, setTab] = useState<'emoji' | 'pills'>('emoji');
  const nowTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const nowDate = new Date().toLocaleDateString([], { month: 'short', day: 'numeric' });

  const dynamicPills = [
    { id: 'time', label: `🕐 ${nowTime}`, bg: '#FFFFFF', color: '#000000' },
    { id: 'date', label: `📅 ${nowDate}`, bg: '#075E54', color: '#FFFFFF' },
    ...PILL_STICKERS,
  ];

  return (
    <div
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      className="absolute inset-x-3 bottom-3 z-35 bg-zinc-950/95 border border-white/15 backdrop-blur-lg rounded-3xl p-3 shadow-2xl animate-pop-in"
    >
      <div className="flex items-center justify-between mb-2.5 px-1">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setTab('emoji')}
            className={`px-3 py-1 rounded-full text-xs font-extrabold transition ${
              tab === 'emoji' ? 'bg-[#FFFC00] text-black' : 'bg-zinc-900 text-zinc-300'
            }`}
          >
            Stickers
          </button>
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

      {mode === 'caption-emoji' && (
        <p className="text-[10px] text-zinc-400 px-1 mb-2">
          Tap an emoji to add it to your caption (keeps GIF / video animated).
        </p>
      )}

      {tab === 'emoji' || mode === 'caption-emoji' ? (
        <div className="grid grid-cols-8 gap-1.5 max-h-44 overflow-y-auto no-scrollbar">
          {STICKER_EMOJIS.map((emoji) => (
            <button
              key={emoji}
              type="button"
              onClick={() => onPickEmoji(emoji)}
              className="aspect-square rounded-xl bg-zinc-900/70 hover:bg-zinc-800 flex items-center justify-center text-2xl active:scale-90 transition"
            >
              {emoji}
            </button>
          ))}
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
