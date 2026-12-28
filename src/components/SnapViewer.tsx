import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Bookmark, Camera, Check, RotateCcw, X } from 'lucide-react';
import type { Message, Profile } from '../types';
import { resolveMediaUrl } from '../lib/backend';
import { formatTimeShort, playUiSound } from '../lib/media';
import { Avatar } from './Avatar';

interface SnapViewerProps {
  message: Message;
  sender: Profile | null;
  isReplay: boolean;
  soundEnabled: boolean;
  onClose: (finished: boolean) => void;
  onSaveToMemories?: (msg: Message) => Promise<void>;
  onScreenshotAlert: (msg: Message) => void;
  onSnapBack?: () => void;
}

export function SnapViewer({
  message,
  sender,
  isReplay,
  soundEnabled,
  onClose,
  onSaveToMemories,
  onScreenshotAlert,
  onSnapBack,
}: SnapViewerProps) {
  const [url, setUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [paused, setPaused] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [screenshotNotice, setScreenshotNotice] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedNow, setSavedNow] = useState(false);
  const [dragY, setDragY] = useState(0);
  const dragStartYRef = useRef<number | null>(null);

  const closedRef = useRef(false);
  const noticeTimerRef = useRef<number | null>(null);
  const isVideo = message.kind === 'snap_video';
  const totalSec = message.snap_timer === 0 ? 0 : message.snap_timer || (isVideo ? message.media_duration || 10 : 5);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    resolveMediaUrl(message.media_path)
      .then((resolved) => {
        if (alive) {
          setUrl(resolved);
          setLoading(false);
        }
      })
      .catch(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [message.media_path]);

  // Timer countdown for timed snaps
  useEffect(() => {
    if (loading || !url || totalSec === 0 || paused) return;
    closedRef.current = false;
    const interval = window.setInterval(() => {
      setElapsed((prev) => Math.min(totalSec, prev + 0.1));
    }, 100);
    return () => window.clearInterval(interval);
  }, [loading, paused, totalSec, url]);

  // Close outside setState updater to avoid React StrictMode warnings/double-close
  useEffect(() => {
    if (loading || !url || totalSec === 0 || closedRef.current) return;
    if (elapsed >= totalSec) {
      closedRef.current = true;
      onClose(true);
    }
  }, [elapsed, loading, onClose, totalSec, url]);

  // Best-effort screenshot alert (PrintScreen, Mac screenshot shortcuts, or sudden window hide)
  useEffect(() => {
    const triggerAlert = () => {
      setScreenshotNotice(true);
      playUiSound('alert', soundEnabled);
      onScreenshotAlert(message);
      if (noticeTimerRef.current) window.clearTimeout(noticeTimerRef.current);
      noticeTimerRef.current = window.setTimeout(() => setScreenshotNotice(false), 2600);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.key === 'PrintScreen' ||
        (e.metaKey && e.shiftKey && ['3', '4', '5', 's', 'S'].includes(e.key)) ||
        (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 's')
      ) {
        triggerAlert();
      }
    };
    const onVis = () => {
      if (document.visibilityState === 'hidden') {
        setPaused(true);
      } else {
        setPaused(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('visibilitychange', onVis);
      if (noticeTimerRef.current) {
        window.clearTimeout(noticeTimerRef.current);
        noticeTimerRef.current = null;
      }
    };
  }, [message, onScreenshotAlert, soundEnabled]);

  const progress = totalSec > 0 ? Math.min(100, (elapsed / totalSec) * 100) : 0;
  const remaining = totalSec > 0 ? Math.max(0, Math.ceil(totalSec - elapsed)) : 0;

  return (
    <div
      className="absolute inset-0 z-50 bg-black flex flex-col overflow-hidden animate-pop-in touch-none"
      style={{
        transform: dragY > 0 ? `translateY(${dragY}px)` : undefined,
        opacity: dragY > 0 ? Math.max(0.35, 1 - dragY / 320) : 1,
        transition: dragY === 0 ? 'transform 0.2s ease, opacity 0.2s ease' : 'none',
      }}
      onPointerDown={(e) => {
        setPaused(true);
        dragStartYRef.current = e.clientY;
      }}
      onPointerMove={(e) => {
        if (dragStartYRef.current === null) return;
        const delta = e.clientY - dragStartYRef.current;
        if (delta > 0) setDragY(delta);
      }}
      onPointerUp={() => {
        setPaused(false);
        if (dragY > 110) {
          onClose(true);
        } else {
          setDragY(0);
        }
        dragStartYRef.current = null;
      }}
      onPointerCancel={() => {
        setPaused(false);
        setDragY(0);
        dragStartYRef.current = null;
      }}
    >
      {/* Top Countdown Bar */}
      <div className="absolute top-0 inset-x-0 pt-[calc(var(--safe-top)+10px)] px-3.5 z-20 bg-gradient-to-b from-black/75 to-transparent pb-8">
        {totalSec > 0 && (
          <div className="h-1 w-full bg-white/25 rounded-full overflow-hidden mb-3">
            <div
              className="h-full bg-[#FFFC00] transition-[width] duration-100 ease-linear"
              style={{ width: `${100 - progress}%` }}
            />
          </div>
        )}
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <Avatar profile={sender} size="sm" />
            <div>
              <p className="text-sm font-extrabold text-white leading-tight flex items-center gap-1.5">
                {sender?.display_name || 'Snap'}
                {isReplay && (
                  <span className="inline-flex items-center gap-0.5 text-[10px] font-bold px-1.5 py-0.5 rounded bg-white/15 text-[#FFFC00]">
                    <RotateCcw className="w-2.5 h-2.5" /> Replay
                  </span>
                )}
              </p>
              <p className="text-[11px] text-white/75">{formatTimeShort(message.created_at)}</p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {onSaveToMemories && url && (
              <button
                type="button"
                disabled={saving || savedNow}
                onClick={async (e) => {
                  e.stopPropagation();
                  setSaving(true);
                  try {
                    await onSaveToMemories(message);
                    setSavedNow(true);
                  } finally {
                    setSaving(false);
                  }
                }}
                className="w-9 h-9 rounded-full bg-black/50 flex items-center justify-center text-white active:scale-90 transition"
                aria-label="Save to Memories"
                title="Save to Memories"
              >
                {savedNow ? (
                  <Check className="w-4 h-4 text-emerald-400" />
                ) : (
                  <Bookmark className="w-4 h-4 text-[#FFFC00]" />
                )}
              </button>
            )}
            {totalSec > 0 && (
              <div className="w-9 h-9 rounded-full bg-black/55 border-2 border-[#FFFC00] flex items-center justify-center text-xs font-black text-[#FFFC00]">
                {remaining}
              </div>
            )}
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onClose(true);
              }}
              className="w-9 h-9 rounded-full bg-black/50 flex items-center justify-center text-white"
              aria-label="Close snap"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>
      </div>

      {/* Media Content */}
      <div className="flex-1 flex items-center justify-center bg-black">
        {loading ? (
          <div className="w-8 h-8 border-3 border-[#FFFC00] border-t-transparent rounded-full animate-spin" />
        ) : !url ? (
          <div className="text-center px-6">
            <p className="text-sm font-bold text-white mb-1">Snap expired</p>
            <p className="text-xs text-zinc-400">This disappearing snap is no longer available.</p>
          </div>
        ) : isVideo ? (
          <video
            src={url}
            autoPlay
            playsInline
            controls={false}
            onEnded={() => onClose(true)}
            className="w-full h-full object-contain"
          />
        ) : (
          <img src={url} alt="snap" className="w-full h-full object-contain select-none" />
        )}
      </div>

      {/* Video caption (photo captions are baked into the image) */}
      {isVideo && message.caption && (
        <div className="absolute bottom-20 inset-x-0 bg-black/60 py-2.5 px-4 text-center text-sm font-semibold text-white">
          {message.caption}
        </div>
      )}

      {/* Screenshot Alert Banner */}
      {screenshotNotice && (
        <div className="absolute bottom-8 left-1/2 -translate-x-1/2 px-4 py-2.5 rounded-full bg-red-600 text-white text-xs font-extrabold flex items-center gap-2 shadow-xl z-30 animate-pop-in">
          <AlertTriangle className="w-4 h-4" />
          Screenshot detected! Alert sent to chat.
        </div>
      )}

      <div className="absolute bottom-4 inset-x-0 px-5 flex items-center justify-between gap-3">
        <span className="text-[10px] font-semibold text-white/55 tracking-wide pointer-events-none">
          {paused ? 'Paused' : 'Hold to pause · Swipe down to close'}
        </span>
        {onSnapBack && (
          <button
            type="button"
            onPointerDown={(e) => e.stopPropagation()}
            onPointerUp={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              onSnapBack();
            }}
            className="px-3.5 py-2 rounded-full bg-[#FFFC00] text-black text-xs font-extrabold flex items-center gap-1.5 shadow-lg active:scale-95 transition"
          >
            <Camera className="w-3.5 h-3.5" />
            Snap Back
          </button>
        )}
      </div>
    </div>
  );
}
