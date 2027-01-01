import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Bookmark, Camera, Check, CheckCheck, RotateCcw, Volume2, VolumeX, X } from 'lucide-react';
import type { MemoryItem, Message, Profile } from '../types';
import { resolveMediaUrl } from '../lib/backend';
import { formatClock, formatTimeShort, isGifMedia, playUiSound, triggerHaptic } from '../lib/media';
import { Avatar } from './Avatar';
import { StatusCaptionBar } from './StatusCaptionBar';

interface SnapViewerProps {
  message: Message;
  sender: Profile | null;
  isMine?: boolean;
  partnerName?: string;
  isReplay: boolean;
  soundEnabled: boolean;
  queueIndex?: number;
  queueTotal?: number;
  savedMemory?: MemoryItem | null;
  onPrev?: () => void;
  onNext: () => void;
  onClose: (finished: boolean) => void;
  onSaveToMemories?: (msg: Message) => Promise<{ memory: MemoryItem; duplicate: boolean } | null>;
  onRemoveFromMemories?: (memory: MemoryItem, msg: Message) => Promise<void>;
  onScreenshotAlert: (msg: Message) => void;
  onSnapBack?: () => void;
}

export function SnapViewer({
  message,
  sender,
  isMine = false,
  partnerName,
  isReplay,
  soundEnabled,
  queueIndex = 0,
  queueTotal = 1,
  savedMemory = null,
  onPrev,
  onNext,
  onClose,
  onSaveToMemories,
  onRemoveFromMemories,
  onScreenshotAlert,
  onSnapBack,
}: SnapViewerProps) {
  const [url, setUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [paused, setPaused] = useState(false);
  const [captionExpanded, setCaptionExpanded] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [screenshotNotice, setScreenshotNotice] = useState(false);
  const [busyMemory, setBusyMemory] = useState(false);
  const [localMemory, setLocalMemory] = useState<MemoryItem | null | undefined>(undefined);
  const [muted, setMuted] = useState(false);
  const [dragY, setDragY] = useState(0);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const dragStartYRef = useRef<number | null>(null);
  const pressStartTsRef = useRef<number>(0);

  const closedRef = useRef(false);
  const noticeTimerRef = useRef<number | null>(null);
  const isVideo = message.kind === 'snap_video';
  const isGif = !isVideo && isGifMedia(message.media_path);
  const isPaused = paused || captionExpanded;
  const totalSec = message.snap_timer === 0 ? 0 : message.snap_timer || (isVideo ? message.media_duration || 10 : 5);
  const currentMemory = localMemory !== undefined ? localMemory : (savedMemory ?? null);

  useEffect(() => {
    setLocalMemory(undefined);
  }, [message.id, savedMemory?.id]);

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

  // Keep video playback synced with hold-to-pause
  useEffect(() => {
    const vid = videoRef.current;
    if (!vid) return;
    if (isPaused) vid.pause();
    else vid.play().catch(() => {});
  }, [isPaused, url]);

  // Timer countdown for timed snaps
  useEffect(() => {
    if (loading || !url || totalSec === 0 || isPaused) return;
    closedRef.current = false;
    const interval = window.setInterval(() => {
      setElapsed((prev) => Math.min(totalSec, prev + 0.1));
    }, 100);
    return () => window.clearInterval(interval);
  }, [loading, isPaused, totalSec, url]);

  // Advance to next snap (or close if last) outside setState updater
  useEffect(() => {
    if (loading || !url || totalSec === 0 || closedRef.current) return;
    if (elapsed >= totalSec) {
      closedRef.current = true;
      onNext();
    }
  }, [elapsed, loading, onNext, totalSec, url]);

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
        pressStartTsRef.current = Date.now();
      }}
      onPointerMove={(e) => {
        if (dragStartYRef.current === null) return;
        const delta = e.clientY - dragStartYRef.current;
        if (delta > 0) setDragY(delta);
      }}
      onPointerUp={(e) => {
        const heldMs = Date.now() - pressStartTsRef.current;
        const finalDrag = dragY;
        setPaused(false);
        dragStartYRef.current = null;
        if (finalDrag > 110) {
          onClose(true);
        } else {
          setDragY(0);
          // Quick tap navigates multi-snap queues (left = prev, right = next) or advances/closes
          if (heldMs < 260 && finalDrag < 14 && !loading && !closedRef.current) {
            triggerHaptic(6);
            const rect = e.currentTarget.getBoundingClientRect();
            const tappedLeft = e.clientX < rect.left + rect.width * 0.33;
            if (tappedLeft && queueTotal > 1 && queueIndex > 0 && onPrev) {
              onPrev();
            } else {
              closedRef.current = true;
              onNext();
            }
          }
        }
      }}
      onPointerCancel={() => {
        setPaused(false);
        setDragY(0);
        dragStartYRef.current = null;
      }}
    >
      {/* Top Segmented Progress Bars */}
      <div className="absolute top-0 inset-x-0 pt-[calc(var(--safe-top)+10px)] px-3.5 z-20 bg-gradient-to-b from-black/75 to-transparent pb-8">
        {(queueTotal > 1 || totalSec > 0) && (
          <div className="flex gap-1 mb-3">
            {Array.from({ length: Math.max(1, queueTotal) }).map((_, idx) => {
              const width =
                idx < queueIndex
                  ? '100%'
                  : idx === queueIndex
                  ? totalSec > 0
                    ? `${Math.max(0, Math.min(100, progress))}%`
                    : '100%'
                  : '0%';
              return (
                <div key={idx} className="flex-1 h-1 bg-white/25 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-[#FFFC00] transition-[width] duration-100 ease-linear"
                    style={{ width }}
                  />
                </div>
              );
            })}
          </div>
        )}
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <Avatar profile={sender} size="sm" />
            <div>
              <p className="text-sm font-extrabold text-white leading-tight flex items-center gap-1.5">
                {sender?.display_name || 'Snap'}
                {queueTotal > 1 && (
                  <span className="text-[10px] font-black px-1.5 py-0.5 rounded bg-[#FFFC00] text-black">
                    {queueIndex + 1}/{queueTotal}
                  </span>
                )}
                {isReplay && (
                  <span className="inline-flex items-center gap-0.5 text-[10px] font-bold px-1.5 py-0.5 rounded bg-white/15 text-[#FFFC00]">
                    <RotateCcw className="w-2.5 h-2.5" /> Replay
                  </span>
                )}
              </p>
              <p className="text-[11px] text-white/75 flex items-center gap-1">
                <span>{formatTimeShort(message.created_at)}</span>
                {isMine && (
                  <>
                    <span>·</span>
                    {message.opened_at ? (
                      <span className="text-emerald-400 font-bold inline-flex items-center gap-0.5">
                        <CheckCheck className="w-3 h-3" />
                        Opened{partnerName ? ` by ${partnerName}` : ''} at {formatClock(message.opened_at)}
                      </span>
                    ) : (
                      <span className="text-amber-300 font-bold inline-flex items-center gap-0.5">
                        <Check className="w-3 h-3" />
                        Not opened yet
                      </span>
                    )}
                  </>
                )}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {isVideo && url && (
              <button
                type="button"
                onPointerDown={(e) => e.stopPropagation()}
                onPointerUp={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  setMuted((m) => !m);
                }}
                className="w-9 h-9 rounded-full bg-black/50 flex items-center justify-center text-white active:scale-90 transition"
                aria-label={muted ? 'Unmute video' : 'Mute video'}
              >
                {muted ? <VolumeX className="w-4 h-4 text-zinc-300" /> : <Volume2 className="w-4 h-4 text-[#FFFC00]" />}
              </button>
            )}
            {url && (currentMemory ? Boolean(onRemoveFromMemories) : Boolean(onSaveToMemories)) && (
              <button
                type="button"
                disabled={busyMemory}
                onPointerDown={(e) => e.stopPropagation()}
                onPointerUp={(e) => e.stopPropagation()}
                onClick={async (e) => {
                  e.stopPropagation();
                  if (busyMemory) return;
                  setBusyMemory(true);
                  try {
                    if (currentMemory && onRemoveFromMemories) {
                      await onRemoveFromMemories(currentMemory, message);
                      setLocalMemory(null);
                    } else if (onSaveToMemories) {
                      const result = await onSaveToMemories(message);
                      if (result?.memory) {
                        setLocalMemory(result.memory);
                      }
                    }
                  } finally {
                    setBusyMemory(false);
                  }
                }}
                className={`w-9 h-9 rounded-full flex items-center justify-center text-white active:scale-90 transition disabled:opacity-60 ${
                  currentMemory ? 'bg-[#FFFC00]/20 border border-[#FFFC00]/60' : 'bg-black/50'
                }`}
                aria-label={currentMemory ? 'Remove from Memories' : 'Save to Memories'}
                title={currentMemory ? 'Saved in Memories — tap to remove' : 'Save to Memories'}
              >
                <Bookmark
                  className={`w-4 h-4 text-[#FFFC00] ${currentMemory ? 'fill-[#FFFC00]' : ''}`}
                />
              </button>
            )}
            {totalSec > 0 && (
              <div className="w-9 h-9 rounded-full bg-black/55 border-2 border-[#FFFC00] flex items-center justify-center text-xs font-black text-[#FFFC00]">
                {remaining}
              </div>
            )}
            <button
              type="button"
              onPointerDown={(e) => e.stopPropagation()}
              onPointerUp={(e) => e.stopPropagation()}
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
            ref={videoRef}
            src={url}
            autoPlay
            playsInline
            muted={muted}
            controls={false}
            onEnded={() => {
              if (!closedRef.current) {
                closedRef.current = true;
                onNext();
              }
            }}
            className="w-full h-full object-contain"
          />
        ) : (
          <img src={url} alt="snap" className="w-full h-full object-contain select-none" />
        )}
      </div>

      {/* GIF badge */}
      {isGif && url && (
        <div className="absolute top-[calc(var(--safe-top)+66px)] left-3.5 px-2 py-0.5 rounded bg-black/65 border border-white/20 text-[9px] font-black text-[#FFFC00] tracking-wider z-20 pointer-events-none">
          GIF
        </div>
      )}

      {/* Live caption overlay with clickable hyperlinks (photos, GIFs & videos) */}
      {message.caption && (
        <StatusCaptionBar
          caption={message.caption}
          onExpandChange={setCaptionExpanded}
          className="absolute bottom-14 inset-x-0 z-25"
        />
      )}

      {/* Screenshot Alert Banner */}
      {screenshotNotice && (
        <div className="absolute bottom-8 left-1/2 -translate-x-1/2 px-4 py-2.5 rounded-full bg-red-600 text-white text-xs font-extrabold flex items-center gap-2 shadow-xl z-30 animate-pop-in">
          <AlertTriangle className="w-4 h-4" />
          Screenshot detected! Alert added to Snaps.
        </div>
      )}

      <div className="absolute bottom-4 inset-x-0 px-5 flex items-center justify-between gap-3">
        <span className="text-[10px] font-semibold text-white/55 tracking-wide pointer-events-none">
          {paused
            ? 'Paused'
            : queueTotal > 1
            ? `Tap left/right (${queueIndex + 1}/${queueTotal}) · Hold to pause`
            : 'Tap to close · Hold to pause'}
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
