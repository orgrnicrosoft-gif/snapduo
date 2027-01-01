import { useRef, useState } from 'react';
import {
  Clock,
  Link2,
  Palette,
  Send,
  SmilePlus,
  Sparkles,
  Type,
  X,
} from 'lucide-react';
import type { Profile } from '../types';
import { MAX_CAPTION_LENGTH, SNAP_TIMERS, STATUS_BACKGROUNDS } from '../lib/constants';
import { hasClickableUrl, validateMediaFileSize } from '../lib/media';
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

const FONT_STYLES = [
  { id: 'bold', label: 'Bold', className: 'font-extrabold tracking-tight' },
  { id: 'classic', label: 'Classic', className: 'font-serif font-semibold' },
  { id: 'mono', label: 'Mono', className: 'font-mono font-bold' },
  { id: 'light', label: 'Clean', className: 'font-medium tracking-wide' },
];

interface TextStatusComposerProps {
  partner: Profile | null;
  defaultTarget?: 'snap' | 'story';
  onClose: () => void;
  onAttachMedia?: (file: File, caption: string) => void;
  onSendSnap: (blob: Blob, timer: number, caption: string) => Promise<void>;
  onPostStory: (blob: Blob, caption: string) => Promise<void>;
}

export function TextStatusComposer({
  partner,
  defaultTarget = 'story',
  onClose,
  onAttachMedia,
  onSendSnap,
  onPostStory,
}: TextStatusComposerProps) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const gifInputRef = useRef<HTMLInputElement | null>(null);
  const [text, setText] = useState('');
  const [bgIndex, setBgIndex] = useState(0);
  const [fontIndex, setFontIndex] = useState(0);
  const [stickers, setStickers] = useState<StickerItem[]>([]);
  const [activeStickerId, setActiveStickerId] = useState<string | null>(null);
  const [showDeleteId, setShowDeleteId] = useState<string | null>(null);
  const [dragTrashState, setDragTrashState] = useState<{ dragging: boolean; overTrash: boolean }>({
    dragging: false,
    overTrash: false,
  });
  const [showStickers, setShowStickers] = useState(false);
  const [timer, setTimer] = useState(7);
  const [showTimers, setShowTimers] = useState(false);
  const [busy, setBusy] = useState<'send' | 'story' | null>(null);
  const [toast, setToast] = useState<string | null>(null);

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
    true,
    updateSticker,
    setActiveStickerId
  );

  const bg = STATUS_BACKGROUNDS[bgIndex];
  const fontStyle = FONT_STYLES[fontIndex];
  const hasLink = hasClickableUrl(text);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 1800);
  };

  /**
   * Renders a crisp 1080x1920 gradient background + subtle glow + baked stickers.
   * The actual text is stored in `caption` so URLs stay clickable and text never duplicates!
   */
  const renderBackgroundBlob = async (): Promise<Blob> => {
    const outW = 1080;
    const outH = 1920;
    const canvas = document.createElement('canvas');
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext('2d')!;

    const grad = ctx.createLinearGradient(0, 0, outW, outH);
    grad.addColorStop(0, bg.stops[0]);
    grad.addColorStop(1, bg.stops[1]);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, outW, outH);

    // Subtle radial light sheen for WhatsApp-status depth
    const sheen = ctx.createRadialGradient(outW * 0.25, outH * 0.2, 60, outW * 0.5, outH * 0.4, outW * 0.9);
    sheen.addColorStop(0, 'rgba(255,255,255,0.16)');
    sheen.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = sheen;
    ctx.fillRect(0, 0, outW, outH);

    // Subtle decorative corner glow
    const glow = ctx.createRadialGradient(outW * 0.85, outH * 0.8, 40, outW * 0.85, outH * 0.8, outW * 0.55);
    glow.addColorStop(0, 'rgba(0,0,0,0.18)');
    glow.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, outW, outH);

    if (stickers.length > 0) {
      drawStickersOnCanvas(ctx, stickers, outW, outH);
    }

    return new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('Could not create status image'))),
        'image/jpeg',
        0.92
      );
    });
  };

  const handleMediaFile = (file: File | null | undefined) => {
    if (!file || !onAttachMedia) return;
    const sizeErr = validateMediaFileSize(file);
    if (sizeErr) {
      showToast(sizeErr);
      return;
    }
    onAttachMedia(file, text);
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    if (!onAttachMedia) return;
    const items = e.clipboardData?.items;
    if (!items) return;
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (item.kind === 'file' && item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) {
          e.preventDefault();
          handleMediaFile(file);
          return;
        }
      }
    }
  };

  const handleAction = async (kind: 'send' | 'story') => {
    const trimmed = text.trim();
    if (!trimmed) {
      showToast('Type something first!');
      return;
    }
    setBusy(kind);
    try {
      const blob = await renderBackgroundBlob();
      if (kind === 'send') {
        await onSendSnap(blob, timer, trimmed);
      } else {
        await onPostStory(blob, trimmed);
      }
      onClose();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to post');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div
      ref={stageRef}
      style={{ background: bg.css }}
      onPointerDown={() => setShowDeleteId(null)}
      onTouchStart={pinch.onStageTouchStart}
      onTouchMove={pinch.onStageTouchMove}
      onTouchEnd={pinch.onStageTouchEnd}
      onTouchCancel={pinch.onStageTouchEnd}
      className="absolute inset-0 z-45 flex flex-col overflow-hidden transition-[background] duration-300"
    >
      {/* Top Toolbar */}
      <div className="shrink-0 pt-[calc(var(--safe-top)+12px)] px-4 flex items-center justify-between z-20">
        <button
          type="button"
          onClick={onClose}
          className="w-10 h-10 rounded-full bg-black/25 backdrop-blur-md flex items-center justify-center text-white active:scale-90 transition"
          aria-label="Close"
        >
          <X className="w-6 h-6" />
        </button>

        <div className="flex items-center gap-2">
          {onAttachMedia && (
            <button
              type="button"
              onClick={() => gifInputRef.current?.click()}
              className="h-10 px-2.5 rounded-full bg-black/35 border border-[#FFFC00]/50 backdrop-blur-md flex items-center justify-center text-[#FFFC00] text-[11px] font-black tracking-wider active:scale-90 transition"
              aria-label="Upload GIF"
              title="Upload GIF"
            >
              GIF
            </button>
          )}
          <button
            type="button"
            onClick={() => setFontIndex((i) => (i + 1) % FONT_STYLES.length)}
            className="h-10 px-3 rounded-full bg-black/25 backdrop-blur-md flex items-center gap-1 text-white text-xs font-extrabold active:scale-90 transition"
            title={`Font: ${fontStyle.label}`}
          >
            <Type className="w-4 h-4" />
            <span>{fontStyle.label}</span>
          </button>
          <button
            type="button"
            onClick={() => setShowStickers((v) => !v)}
            className={`w-10 h-10 rounded-full backdrop-blur-md flex items-center justify-center text-white active:scale-90 transition ${
              showStickers ? 'bg-[#FFFC00] text-black' : 'bg-black/25'
            }`}
            aria-label="Add sticker"
          >
            <SmilePlus className="w-5 h-5" />
          </button>
          <button
            type="button"
            onClick={() => setBgIndex((i) => (i + 1) % STATUS_BACKGROUNDS.length)}
            className="w-10 h-10 rounded-full bg-black/25 backdrop-blur-md flex items-center justify-center text-white active:scale-90 transition"
            title={`Background: ${bg.name}`}
            aria-label="Change background color"
          >
            <Palette className="w-5 h-5" />
          </button>
          <button
            type="button"
            onClick={() => setShowTimers((v) => !v)}
            className="h-10 px-2.5 rounded-full bg-black/25 backdrop-blur-md flex items-center gap-1 text-white text-xs font-black active:scale-90 transition"
            aria-label="Snap timer"
          >
            <Clock className="w-4 h-4" />
            <span>{timer === 0 ? '∞' : `${timer}s`}</span>
          </button>
        </div>
      </div>

      {/* Stickers Overlay */}
      {stickers.map((s) => (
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

      <StickerTrashZone visible={dragTrashState.dragging} active={dragTrashState.overTrash} />

      {/* Main Centered Status Text Editor */}
      <div className="relative flex-1 flex flex-col items-center justify-center px-6 z-10">
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value.slice(0, MAX_CAPTION_LENGTH))}
          onPaste={handlePaste}
          maxLength={MAX_CAPTION_LENGTH}
          placeholder="Type a status or paste a link..."
          autoFocus
          rows={6}
          style={{ color: bg.textColor }}
          className={`w-full bg-transparent text-center leading-snug placeholder:opacity-55 outline-none resize-none max-h-[60%] overflow-y-auto no-scrollbar ${fontStyle.className} ${
            text.length > 350 ? 'text-lg' : text.length > 140 ? 'text-xl' : 'text-2xl'
          }`}
        />

        <div className="mt-4 flex items-center gap-2 flex-wrap justify-center">
          <span className="px-2.5 py-1 rounded-full bg-black/25 backdrop-blur-xs text-[11px] font-bold text-white/90">
            {text.length}/{MAX_CAPTION_LENGTH}
          </span>
          {hasLink && (
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-black/35 backdrop-blur-xs text-[11px] font-extrabold text-[#FFFC00]">
              <Link2 className="w-3 h-3" /> Link will be clickable
            </span>
          )}
        </div>
      </div>

      {/* Timer Selector */}
      {showTimers && (
        <div
          onPointerDown={(e) => e.stopPropagation()}
          className="absolute bottom-24 left-1/2 -translate-x-1/2 bg-zinc-950/92 border border-white/15 backdrop-blur-md px-3 py-2 rounded-2xl flex items-center gap-2 z-30 animate-pop-in"
        >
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
      {showStickers && (
        <StickerPickerDrawer
          mode="canvas"
          onPickEmoji={(emoji) => {
            const st = createEmojiSticker(emoji);
            setStickers((prev) => [...prev, st]);
            setActiveStickerId(st.id);
            setShowDeleteId(null);
            setShowStickers(false);
          }}
          onPickPill={(label, pillBg, pillColor) => {
            const st = createPillSticker(label, pillBg, pillColor);
            setStickers((prev) => [...prev, st]);
            setActiveStickerId(st.id);
            setShowDeleteId(null);
            setShowStickers(false);
          }}
          onClose={() => setShowStickers(false)}
        />
      )}

      {toast && (
        <div className="absolute top-20 left-1/2 -translate-x-1/2 px-4 py-2 rounded-full bg-black/85 border border-white/15 text-xs font-bold text-[#FFFC00] z-40 animate-pop-in">
          {toast}
        </div>
      )}

      <input
        ref={gifInputRef}
        type="file"
        accept="image/gif,image/webp,.gif"
        className="hidden"
        onChange={(e) => {
          handleMediaFile(e.target.files?.[0]);
          e.target.value = '';
        }}
      />

      {/* Bottom Action Bar */}
      <div className="shrink-0 bg-black/30 backdrop-blur-md px-4 pt-3 pb-[calc(var(--safe-bottom)+14px)] flex items-center justify-between gap-2.5 border-t border-white/15 z-20">
        {defaultTarget === 'story' ? (
          <>
            <button
              type="button"
              onClick={() => handleAction('send')}
              disabled={busy !== null || !partner || !text.trim()}
              className="flex flex-col items-center gap-0.5 px-3 py-1.5 rounded-xl bg-black/40 text-[#FFFC00] active:scale-95 transition disabled:opacity-45"
            >
              <Send className="w-5 h-5" />
              <span className="text-[10px] font-bold">{busy === 'send' ? 'Sending' : 'Snap'}</span>
            </button>

            <button
              type="button"
              onClick={() => handleAction('story')}
              disabled={busy !== null || !text.trim()}
              className="flex-1 flex items-center justify-center gap-2 py-3 rounded-full bg-[#FFFC00] text-black font-extrabold text-sm shadow-lg active:scale-[0.98] transition disabled:opacity-45"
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
              disabled={busy !== null || !text.trim()}
              className="flex flex-col items-center gap-0.5 px-3 py-1.5 rounded-xl bg-black/40 text-[#FFFC00] active:scale-95 transition disabled:opacity-45"
            >
              <Sparkles className="w-5 h-5" />
              <span className="text-[10px] font-bold">{busy === 'story' ? 'Posting' : 'Story'}</span>
            </button>

            <button
              type="button"
              onClick={() => handleAction('send')}
              disabled={busy !== null || !partner || !text.trim()}
              className="flex-1 flex items-center justify-center gap-2 py-3 rounded-full bg-[#FFFC00] text-black font-extrabold text-sm shadow-lg active:scale-[0.98] transition disabled:opacity-45"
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
